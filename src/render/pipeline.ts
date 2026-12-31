import * as THREE from 'three/webgpu';
import {
  abs, builtinAOContext, cameraFar, cameraNear, convertToTexture, dot, float, int, length, max, min, mix, mrt, normalView,
  output, pass, perspectiveDepthToViewZ, screenUV, smoothstep, uniform, uv, vec2, vec3, vec4, velocity,
} from 'three/tsl';
import { ssao } from 'three/examples/jsm/tsl/display/SSAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { motionBlur } from 'three/examples/jsm/tsl/display/MotionBlur.js';
import { traa } from 'three/examples/jsm/tsl/display/TRAANode.js';
import type { GraphicsPreset } from './presets';

export type { GraphicsPreset } from './presets';

export const ROAD_MASK_LAYER = 5;

export type AoStage = 'off' | 'prepass' | 'noblur' | 'full';

export interface RenderOptions {
  stage: AoStage;
  mirrorActive: boolean;
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  grade: boolean;
  /** 0..1, hasil motionBlurSpeedFactor(km/jam). */
  motionBlurStrength: number;
}

export interface ScenePipeline {
  render: (opts: RenderOptions) => void;
  setPreset: (preset: GraphicsPreset) => void;
  setBloom: (strength: number, threshold: number) => void;
  dispose: () => void;
}

/** Grading linear HDR sebelum tone mapping ACES (bayangan dingin, highlight hangat, vignette lembut). */
function createGradeNode(color: THREE.Node<'vec4'>): THREE.Node<'vec4'> {
  const rgb = color.rgb;
  const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  const saturated = mix(vec3(luma), rgb, 1.06);
  const contrast = saturated.sub(0.18).mul(1.04).add(0.18);
  const shadows = smoothstep(0.02, 0.42, luma).oneMinus();
  const highlights = smoothstep(0.35, 1.25, luma);
  const toned = contrast
    .add(vec3(-0.004, 0.0, 0.010).mul(shadows))
    .add(vec3(0.014, 0.006, -0.002).mul(highlights));
  const d = uv().sub(0.5).mul(vec2(1.15, 1.0));
  const vig = smoothstep(0.28, 0.88, length(d)).oneMinus();
  const out = max(toned, vec3(0)).mul(mix(float(0.80), float(1.0), vig));
  return vec4(out, color.a);
}

/** Pipeline render berbasis RenderPipeline (three r188): AO opsional, mirror, motion blur, TRAA, bloom, grading. */
export function createScenePipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  mirrorScene: THREE.Scene,
  setMirrorDepthMask?: (maskNode: THREE.Node<'float'>) => void,
): ScenePipeline {
  let bloomStrength = 0.02;
  let bloomThreshold = 1.0;
  let active: CacheEntry | null = null;
  const cache = new Map<string, CacheEntry>();
  const MAX_CACHE = 4;

  // Pipeline khusus untuk mengukur biaya pre-pass saja tanpa SSAO (dipertahankan dari 3.2).
  const prePass = pass(scene, camera);
  prePass.transparent = false;
  prePass.setMRT(mrt({ output: normalView }));
  const prePassNormal = prePass.getTextureNode();
  const scenePassPreOnly = pass(scene, camera);
  const pipelinePreOnly = new THREE.RenderPipeline(
    renderer,
    scenePassPreOnly.add(prePassNormal.mul(0)),
  );

  interface CacheEntry {
    key: string;
    pipeline: THREE.RenderPipeline;
    aoPass: ReturnType<typeof ssao> | null;
    bloomPass: ReturnType<typeof bloom> | null;
    taaNode: ReturnType<typeof traa> | null;
    mirrorWeight: THREE.UniformNode<'float', number>;
    blurStrength: THREE.UniformNode<'float', number> | null;
    maskCamera: THREE.PerspectiveCamera | null;
    applyMask: () => void;
    dispose: () => void;
  }

  interface BuildConfig {
    ao: boolean;
    motionBlur: boolean;
    taa: boolean;
    bloom: boolean;
    grade: boolean;
  }

  function buildEntry(cfg: BuildConfig): CacheEntry {
    const disposeList: (() => void)[] = [];
    const passOptions = cfg.taa ? { samples: 0 } : undefined;

    const scenePass = pass(scene, camera, passOptions);
    disposeList.push(() => scenePass.renderTarget.dispose());

    let aoPass: ReturnType<typeof ssao> | null = null;
    let prePassNode: ReturnType<typeof pass> | null = null;
    if (cfg.ao) {
      prePassNode = pass(scene, camera, passOptions);
      prePassNode.transparent = false;
      prePassNode.setMRT(mrt({ output: normalView }));
      const prePassNormalNode = prePassNode.getTextureNode();
      const prePassDepthNode = prePassNode.getTextureNode('depth');
      aoPass = ssao(prePassDepthNode, prePassNormalNode, camera);
      aoPass.radius.value = 0.55;
      aoPass.intensity.value = 1.45;
      aoPass.bias.value = 0.025;
      aoPass.blurEnabled = true;
      aoPass.blurSharpness.value = 4.0;
      aoPass.resolutionScale = 0.5;
      aoPass.samples.value = 8;
      const prePassRef = prePassNode;
      const aoRef = aoPass;
      disposeList.push(() => {
        prePassRef.renderTarget.dispose();
        aoRef.dispose();
      });
      const aoOutput = aoPass.getTextureNode();
      scenePass.contextNode = builtinAOContext(aoOutput.sample(screenUV).r);
    }

    const needsVelocity = cfg.motionBlur || cfg.taa;
    if (needsVelocity) {
      // Daftarkan tekstur velocity lebih dulu supaya MRTNode menemukan tekstur bernama 'velocity'.
      scenePass.getTextureNode('velocity');
      scenePass.setMRT(mrt({ output, velocity }));
    }
    const scenePassColor = scenePass.getTextureNode('output');
    const scenePassDepth = scenePass.getTextureNode('depth');
    const velocityTex = needsVelocity ? scenePass.getTextureNode('velocity') : null;

    // Pass depth khusus dek jalan (layer ROAD_MASK_LAYER) untuk oklusi cermin di jalur AO.
    let maskCamera: THREE.PerspectiveCamera | null = null;
    let applyMask: () => void = () => {};
    if (cfg.ao && setMirrorDepthMask) {
      const mc = camera.clone();
      mc.layers.set(ROAD_MASK_LAYER);
      maskCamera = mc;
      const maskPass = pass(scene, mc, passOptions);
      const maskMat = new THREE.MeshBasicMaterial({ colorWrite: false });
      maskPass.overrideMaterial = maskMat;
      disposeList.push(() => {
        maskPass.renderTarget.dispose();
        maskMat.dispose();
      });
      const sceneDepth = scenePass.getTextureNode('depth').sample(screenUV).r;
      const maskDepth = maskPass.getTextureNode('depth').sample(screenUV).r;
      const sceneViewZ = perspectiveDepthToViewZ(sceneDepth, cameraNear, cameraFar);
      const maskViewZ = perspectiveDepthToViewZ(maskDepth, cameraNear, cameraFar);
      const roadMask = smoothstep(0.18, 0.05, abs(sceneViewZ.sub(maskViewZ)))
        .mul(smoothstep(cameraFar.mul(0.98), cameraFar.mul(0.85), abs(maskViewZ)));
      applyMask = () => setMirrorDepthMask(roadMask);
    }

    const mirrorPass = pass(mirrorScene, camera, passOptions);
    disposeList.push(() => mirrorPass.renderTarget.dispose());
    const mirrorWeight = uniform(1.0);
    const scenePassRGB = scenePassColor.rgb;
    const mirrorPassColor = mirrorPass.getTextureNode('output');
    const combinedColor = vec4(scenePassRGB.add(mirrorPassColor.rgb.mul(mirrorWeight)), scenePassColor.a);

    let color: THREE.Node<'vec4'> = combinedColor;

    let taaNode: ReturnType<typeof traa> | null = null;
    if (cfg.taa && velocityTex) {
      taaNode = traa(color, scenePassDepth, velocityTex, camera);
      const taaOutput = taaNode as unknown as { getTextureNode: () => THREE.Node<'vec4'>; dispose: () => void; beautyNode?: { dispose?: () => void } };
      color = taaOutput.getTextureNode();
      disposeList.push(() => {
        taaOutput.beautyNode?.dispose?.();
        taaOutput.dispose();
      });
    }

    let blurStrength: THREE.UniformNode<'float', number> | null = null;
    if (cfg.motionBlur && velocityTex) {
      blurStrength = uniform(0.0);
      // velocity MRT = selisih NDC (Y ke atas) -> offset UV layar memakai (0.5, -0.5).
      const velUv = velocityTex.sample(uv()).xy.mul(vec2(0.5, -0.5));
      const edgeDist = length(uv().sub(0.5));
      const edgeWeight = mix(float(1.0), float(1.65), smoothstep(0.28, 0.62, edgeDist));
      const scaled = velUv.mul(blurStrength).mul(edgeWeight);
      const vLen = length(scaled);
      const capped = scaled.mul(min(float(1.0), float(0.055).div(max(vLen, float(1e-5)))));
      // motionBlur memanggil inputNode.sample(uv): tanpa TAA, bungkus warna gabungan jadi tekstur RTT dulu.
      let blurInput = color;
      if (!cfg.taa) {
        const rtt = convertToTexture(color);
        blurInput = rtt;
        disposeList.push(() => rtt.dispose());
      }
      color = motionBlur(blurInput, capped, int(8));
    }

    let bloomPass: ReturnType<typeof bloom> | null = null;
    if (cfg.bloom) {
      bloomPass = bloom(color, bloomStrength, 0.4, bloomThreshold);
      // Transisi lembut di sekitar ambang agar glint spekular yang bergerak tidak
      // menyalakan/mematikan bloom secara mendadak (berkedip); bawaannya hanya 0.01.
      bloomPass.smoothWidth.value = 0.4;
      const bloomRef = bloomPass;
      disposeList.push(() => bloomRef.dispose());
      color = color.add(bloomPass);
    }

    if (cfg.grade) color = createGradeNode(color);

    const pipeline = new THREE.RenderPipeline(renderer, color);
    disposeList.push(() => pipeline.dispose());

    const entry: CacheEntry = {
      key: '',
      pipeline,
      aoPass,
      bloomPass,
      taaNode,
      mirrorWeight,
      blurStrength,
      maskCamera,
      applyMask,
      dispose: () => {
        for (const fn of disposeList) fn();
      },
    };
    if (setMirrorDepthMask && cfg.ao) applyMask();
    return entry;
  }

  function evict(key: string): void {
    const e = cache.get(key);
    if (!e) return;
    cache.delete(key);
    if (active === e) active = null;
    e.dispose();
  }

  return {
    render(opts: RenderOptions) {
      if (opts.stage === 'prepass') {
        pipelinePreOnly.render();
        return;
      }
      const ao = opts.stage === 'full' || opts.stage === 'noblur';
      const postAny = opts.motionBlur || opts.taa || opts.bloom || opts.grade;

      // Jalur paling murah: tanpa AO dan tanpa efek 3.6/3.7 -> render langsung + cermin stencil.
      if (!ao && !postAny) {
        renderer.render(scene, camera);
        if (opts.mirrorActive) {
          renderer.autoClear = false;
          renderer.clearDepth();
          renderer.render(mirrorScene, camera);
          renderer.autoClear = true;
        }
        return;
      }

      const key = `${ao ? 1 : 0}${opts.motionBlur ? 1 : 0}${opts.taa ? 1 : 0}${opts.bloom ? 1 : 0}${opts.grade ? 1 : 0}`;
      let entry = cache.get(key);
      if (!entry) {
        while (cache.size >= MAX_CACHE) {
          const oldest = cache.keys().next().value as string | undefined;
          if (oldest === undefined) break;
          evict(oldest);
        }
        entry = buildEntry({
          ao,
          motionBlur: opts.motionBlur,
          taa: opts.taa,
          bloom: opts.bloom,
          grade: opts.grade,
        });
        entry.key = key;
        cache.set(key, entry);
      }

      if (active !== entry) {
        active = entry;
        if (ao && setMirrorDepthMask) entry.applyMask();
      }
      if (entry.aoPass) entry.aoPass.blurEnabled = opts.stage === 'full';
      entry.mirrorWeight.value = opts.mirrorActive ? 1.0 : 0.0;
      if (entry.bloomPass) {
        entry.bloomPass.strength.value = bloomStrength;
        entry.bloomPass.threshold.value = bloomThreshold;
      }
      if (entry.blurStrength) entry.blurStrength.value = opts.motionBlurStrength;
      if (entry.maskCamera) {
        entry.maskCamera.position.copy(camera.position);
        entry.maskCamera.quaternion.copy(camera.quaternion);
        entry.maskCamera.near = camera.near;
        entry.maskCamera.far = camera.far;
        entry.maskCamera.projectionMatrix.copy(camera.projectionMatrix);
        entry.maskCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
        entry.maskCamera.updateMatrixWorld();
      }
      entry.pipeline.render();
    },
    setPreset(_preset: GraphicsPreset) {
      for (const entry of cache.values()) {
        if (entry.aoPass) {
          entry.aoPass.resolutionScale = 0.5;
          entry.aoPass.samples.value = 8;
        }
      }
    },
    setBloom(strength: number, threshold: number) {
      bloomStrength = strength;
      bloomThreshold = threshold;
      for (const entry of cache.values()) {
        if (entry.bloomPass) {
          entry.bloomPass.strength.value = strength;
          entry.bloomPass.threshold.value = threshold;
        }
      }
    },
    dispose() {
      for (const key of [...cache.keys()]) evict(key);
      pipelinePreOnly.dispose();
      prePass.renderTarget.dispose();
      scenePassPreOnly.renderTarget.dispose();
    },
  };
}
