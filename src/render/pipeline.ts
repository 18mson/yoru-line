import * as THREE from 'three/webgpu';
import { builtinAOContext, mrt, normalView, pass, screenUV } from 'three/tsl';
import { ssao } from 'three/examples/jsm/tsl/display/SSAONode.js';

export type GraphicsPreset = 'low' | 'medium' | 'high';
export type AoStage = 'off' | 'prepass' | 'noblur' | 'full';

export interface ScenePipeline {
  render: (stage: AoStage) => void;
  setPreset: (preset: GraphicsPreset) => void;
  dispose: () => void;
}

/**
 * Pipeline render berbasis RenderPipeline + SSAONode (three r188).
 * Target High: resolutionScale 0.5, 8 sampel (<= 3 ms). Medium & Low: AO mati.
 */
export function createScenePipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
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

  return {
    render(stage: AoStage) {
      if (stage === 'off') {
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
    },
  };
}
