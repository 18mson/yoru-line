import * as THREE from 'three/webgpu';
import { builtinAOContext, float, mix, mrt, normalView, pass, screenUV, step, vec2, vec4 } from 'three/tsl';
import { ssao } from 'three/examples/jsm/tsl/display/SSAONode.js';

export type GraphicsPreset = 'low' | 'medium' | 'high';
export type AoStage = 'off' | 'prepass' | 'noblur' | 'full';
export type ReflDebugView = 'off' | 'raw' | 'blurred';

export interface ScenePipeline {
  render: (stage: AoStage, reflDebugView?: ReflDebugView) => void;
  setPreset: (preset: GraphicsPreset) => void;
  dispose: () => void;
}

/**
 * Pipeline render berbasis RenderPipeline + SSAONode (three r188).
 * Mendukung overlay debug render-target refleksi (sebelum/sesudah blur).
 */
export function createScenePipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  reflRawNode?: THREE.TextureNode,
  reflBlurredNode?: THREE.TextureNode | null,
): ScenePipeline {
  const prePass = pass(scene, camera);
  prePass.transparent = false;
  prePass.setMRT(mrt({ output: normalView }));

  const prePassNormal = prePass.getTextureNode();
  const prePassDepth = prePass.getTextureNode('depth');

  const scenePass = pass(scene, camera);
  const aoPass = ssao(prePassDepth, prePassNormal, camera);
  aoPass.radius.value = 0.45;
  aoPass.intensity.value = 1.15;
  aoPass.bias.value = 0.035;
  aoPass.blurEnabled = true;
  aoPass.blurSharpness.value = 4.0;
  aoPass.resolutionScale = 0.5;
  aoPass.samples.value = 8;

  const aoOutput = aoPass.getTextureNode();
  scenePass.contextNode = builtinAOContext(aoOutput.sample(screenUV).r);

  const pipelineFull = new THREE.RenderPipeline(renderer, scenePass);

  // Pipeline khusus untuk mengukur biaya pre-pass saja tanpa SSAO
  const scenePassPreOnly = pass(scene, camera);
  const pipelinePreOnly = new THREE.RenderPipeline(
    renderer,
    scenePassPreOnly.add(prePassNormal.mul(0)),
  );

  // Pipeline debug render-target refleksi (inset di kiri tengah layar)
  const makeDebugPipeline = (texNode?: THREE.TextureNode | null) => {
    if (!texNode) return null;
    const dbgPass = pass(scene, camera);
    const inBox = step(0.02, screenUV.x)
      .mul(step(screenUV.x, 0.42))
      .mul(step(0.32, screenUV.y))
      .mul(step(screenUV.y, 0.72));
    const insetUv = vec2(
      screenUV.x.sub(0.02).div(0.40),
      screenUV.y.sub(0.32).div(0.40),
    );
    const insetCol = vec4(texNode.sample(insetUv).rgb, float(1.0));
    return new THREE.RenderPipeline(renderer, mix(dbgPass, insetCol, inBox));
  };
  const pipelineReflRaw = makeDebugPipeline(reflRawNode);
  const pipelineReflBlurred = makeDebugPipeline(reflBlurredNode);

  return {
    render(stage: AoStage, reflDebugView: ReflDebugView = 'off') {
      if (reflDebugView === 'raw' && pipelineReflRaw) {
        pipelineReflRaw.render();
      } else if (reflDebugView === 'blurred' && pipelineReflBlurred) {
        pipelineReflBlurred.render();
      } else if (stage === 'off') {
        renderer.render(scene, camera);
      } else if (stage === 'prepass') {
        pipelinePreOnly.render();
      } else {
        aoPass.blurEnabled = stage === 'full';
        pipelineFull.render();
      }
    },
    setPreset(preset: GraphicsPreset) {
      if (preset === 'high') {
        aoPass.resolutionScale = 0.5;
        aoPass.samples.value = 8;
      }
    },
    dispose() {
      pipelineFull.dispose();
      pipelinePreOnly.dispose();
      pipelineReflRaw?.dispose();
      pipelineReflBlurred?.dispose();
    },
  };
}
