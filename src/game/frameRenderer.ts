import { GPUTimer, type WebGPURenderer } from 'three/webgpu';
import { motionBlurSpeedFactor } from '../render/effectsMath';
import type { ScenePipeline } from '../render/pipeline';
import type { ReflectionMode, Slice31World } from '../render/slice31';
import type { DebugOverlay } from '../ui/debug';

export interface FrameContext {
  renderer: WebGPURenderer;
  debug: DebugOverlay;
  world: Slice31World;
  pipeline: ScenePipeline;
  activeReflMode(): ReflectionMode;
}

export interface FrameSettings {
  ao: boolean;
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  rain: boolean;
  grade: boolean;
}

export interface FrameFlags {
  aoOn: boolean;
  mirrorActive: boolean;
  motionBlurOn: boolean;
  taaOn: boolean;
  bloomOn: boolean;
  rainOn: boolean;
  gradeOn: boolean;
}

/** Render frame + timer GPU untuk baris `gpu ms` di overlay F3. */
export class FrameRenderer {
  private readonly gpuTimer: GPUTimer;

  constructor(private readonly ctx: FrameContext) {
    this.gpuTimer = new GPUTimer(ctx.renderer);
  }

  prepareFrame(state: FrameSettings): FrameFlags {
    const mirrorActive = this.ctx.activeReflMode() === 'mirror';
    this.ctx.world.setMirrorDepthOcclusion(mirrorActive);
    return {
      aoOn: state.ao,
      mirrorActive,
      motionBlurOn: state.motionBlur,
      taaOn: state.taa,
      bloomOn: state.bloom,
      rainOn: state.rain,
      gradeOn: state.grade,
    };
  }

  renderFrame(flags: FrameFlags, speedMs: number, preRender?: () => void): void {
    const motionBlurStrength = motionBlurSpeedFactor(Math.abs(speedMs) * 3.6) * 0.35;
    this.ctx.renderer.info.reset();
    this.gpuTimer.begin();
    if (preRender) preRender();
    this.ctx.pipeline.render({
      ao: flags.aoOn,
      mirrorActive: flags.mirrorActive,
      motionBlur: flags.motionBlurOn,
      taa: flags.taaOn,
      bloom: flags.bloomOn,
      grade: flags.gradeOn,
      motionBlurStrength,
    });
    void this.gpuTimer.end().then((r) => {
      this.ctx.debug.recordGpu(r ? r.delta : null);
    });
  }
}
