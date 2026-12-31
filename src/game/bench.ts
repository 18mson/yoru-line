import { GPUTimer, type WebGPURenderer } from 'three/webgpu';
import type { Pose } from '../physics/sim';
import { Ablation, type AblationStep } from '../render/ablation';
import { motionBlurSpeedFactor } from '../render/effectsMath';
import type { AoStage, GraphicsPreset, ScenePipeline } from '../render/pipeline';
import type { ActiveBackend } from '../render/renderer';
import type { ReflectionMode, Slice31World } from '../render/slice31';
import type { DebugOverlay } from '../ui/debug';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const AO_STAGES: AoStage[] = ['off', 'prepass', 'noblur', 'full'];
const AO_FRAMES_PER_STAGE = 24;
const WARMUP = 12;
const SAMPLES = 24;

interface BenchStep34 {
  name: string;
  stage: 'off' | 'full';
  ibl: boolean;
  spot: boolean;
  pt: boolean;
  fog: boolean;
  pr: number;
}

interface AoBenchState {
  idx: number;
  frames: number;
  sums: Record<AoStage, number>;
  counts: Record<AoStage, number>;
}

interface Bench34State {
  idx: number;
  frameInStep: number;
  samples: number[][];
  frozenPose: Pose | null;
}

interface PairBenchState {
  idx: number;
  frameInStep: number;
  samples: [number[], number[]];
  drawCalls: [number, number];
}

export interface BenchContext {
  renderer: WebGPURenderer;
  debug: DebugOverlay;
  world: Slice31World;
  pipeline: ScenePipeline;
  backend: ActiveBackend;
  /** Nyalakan/matikan sorotan lampu utama pemain (SpotLight + uniform material). */
  setHeadlight(enabled: boolean): void;
  applyPixelRatioAndSize(): void;
  activeReflMode(): ReflectionMode;
  getLightingEnabled(): boolean;
}

export interface BenchFrameState {
  aoEnabled: boolean;
  preset: GraphicsPreset;
  layer31Mesh: boolean;
  layer33Materials: boolean;
  layer34Lighting: boolean;
  layer35Reflection: boolean;
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  rain: boolean;
  grade: boolean;
}

export interface BenchFlags {
  stage: AoStage;
  reflectionMode: ReflectionMode;
  mirrorActive: boolean;
  motionBlurOn: boolean;
  taaOn: boolean;
  bloomOn: boolean;
  rainOn: boolean;
  gradeOn: boolean;
  /** rainOn yang sudah dimatikan bila ablation sedang menguji langkah 'rain'. */
  weatherRain: boolean;
  skip: AblationStep | null | undefined;
  b35Idx: number;
  b35Frame: number;
  b36Idx: number;
  b36Frame: number;
  b37Idx: number;
  b37Frame: number;
}

export interface DebugGpuRecord {
  aoEnabled: boolean;
  lightingEnabled: boolean;
  reflectionOn: boolean;
  motionBlurOn: boolean;
  finalOn: boolean;
}

/** Semua benchmark GPU (AO, 3.4, 3.5, 3.6, 3.7) + mode ablation tombol B. */
export class Benchmarks {
  private aoBench: AoBenchState | null = null;
  private bench34: Bench34State | null = null;
  private bench35: PairBenchState | null = null;
  private bench36: PairBenchState | null = null;
  private bench37: PairBenchState | null = null;
  private ablationRun: Ablation | null = null;
  private origPR: number;
  private bench34Steps: BenchStep34[];
  private readonly gpuTimer: GPUTimer;

  constructor(private readonly ctx: BenchContext) {
    this.gpuTimer = new GPUTimer(ctx.renderer);
    this.origPR = this.ctx.renderer.getPixelRatio();
    this.bench34Steps = [
      { name: 'full', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: this.origPR },
      { name: 'noIbl', stage: 'full', ibl: false, spot: true, pt: true, fog: true, pr: this.origPR },
      { name: 'noSpot', stage: 'full', ibl: true, spot: false, pt: true, fog: true, pr: this.origPR },
      { name: 'noPt', stage: 'full', ibl: true, spot: true, pt: false, fog: true, pr: this.origPR },
      { name: 'noFog', stage: 'full', ibl: true, spot: true, pt: true, fog: false, pr: this.origPR },
      { name: 'off', stage: 'off', ibl: false, spot: false, pt: false, fog: true, pr: this.origPR },
      { name: 'pr1.25', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: 1.25 },
      { name: 'pr1.00', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: 1.0 },
    ];
  }

  private anyTimedBench(): boolean {
    return !!(this.aoBench || this.bench34 || this.bench35 || this.bench36 || this.bench37);
  }

  private busyForAblation(): boolean {
    return this.anyTimedBench() || !!this.ablationRun;
  }

  attachButtons(): void {
    $<HTMLButtonElement>('benchAo').onclick = () => {
      if (this.aoBench || this.bench34) return;
      this.aoBench = {
        idx: 0,
        frames: 0,
        sums: { off: 0, prepass: 0, noblur: 0, full: 0 },
        counts: { off: 0, prepass: 0, noblur: 0, full: 0 },
      };
      this.ctx.debug.setAoBreakdown('mengukur...');
    };
    $<HTMLButtonElement>('bench34').onclick = () => {
      if (this.anyTimedBench()) return;
      this.bench34 = { idx: 0, frameInStep: 0, samples: this.bench34Steps.map(() => []), frozenPose: null };
      this.ctx.debug.set34Breakdown(`mengukur (dpr=${this.ctx.renderer.getPixelRatio().toFixed(2)})...`);
    };
    $<HTMLButtonElement>('bench35').onclick = () => {
      if (this.anyTimedBench()) return;
      this.bench35 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
      this.ctx.debug.set35Breakdown('mengukur off / on...');
    };
    $<HTMLButtonElement>('bench36').onclick = () => {
      if (this.anyTimedBench()) return;
      this.bench36 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
      this.ctx.debug.set36Breakdown('mengukur off / on...');
    };
    $<HTMLButtonElement>('bench37').onclick = () => {
      if (this.anyTimedBench()) return;
      this.bench37 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
      this.ctx.debug.set37Breakdown('mengukur off / on...');
    };
  }

  /** Tombol B: mulai ablation 9 tahap (tidak jalan bila ada bench lain). */
  startAblation(): void {
    if (this.busyForAblation()) return;
    this.ablationRun = new Ablation();
    console.log('[ablation] mulai, jangan sentuh apa pun sekitar 20 detik');
    document.getElementById('ablationBox')?.remove();
  }

  /** Bekukan pose saat benchmark 3.4 berjalan agar waktu frame konsisten. */
  fixPose(rawPose: Pose): Pose {
    if (this.bench34 && !this.bench34.frozenPose) this.bench34.frozenPose = { ...rawPose };
    const frozen = this.bench34?.frozenPose;
    return frozen ? { ...frozen, originX: rawPose.originX, originZ: rawPose.originZ } : rawPose;
  }

  worldDt(el: number): number {
    return this.bench34 ? 0 : el;
  }

  weatherDt(el: number): number {
    return this.aoBench ? 0 : el;
  }

  sparksEnabled(): boolean {
    return !this.aoBench;
  }

  /** Hitung flag render frame ini dan terapkan override awal langkah bench. */
  prepareFrame(state: BenchFrameState, z: number): BenchFlags {
    const { ctx } = this;
    const ablation = this.ablationRun;
    const stage: AoStage = this.aoBench
      ? AO_STAGES[this.aoBench.idx]
      : (state.aoEnabled && ablation?.step !== 'ao' ? 'full' : 'off');

    const bStep = this.bench34 ? this.bench34Steps[this.bench34.idx] : null;
    const bFrame = this.bench34 ? this.bench34.frameInStep : -1;
    if (bStep) {
      if (bFrame === 0) {
        if (ctx.renderer.getPixelRatio() !== bStep.pr) {
          ctx.renderer.setPixelRatio(bStep.pr);
          ctx.renderer.setSize(innerWidth, innerHeight);
        }
        ctx.world.setLightingStage(bStep.stage);
        ctx.world.setBenchOverrides({ ibl: bStep.ibl, pt: bStep.pt, fog: bStep.fog });
        ctx.setHeadlight(bStep.spot);
      }
      ctx.world.updateLoop(z);
    }

    const b35Idx = this.bench35 ? this.bench35.idx : -1;
    const b35Frame = this.bench35 ? this.bench35.frameInStep : -1;
    const currentReflMode: ReflectionMode = this.bench35
      ? (b35Idx === 0 ? 'off' : (state.preset === 'high' ? 'mirror' : 'analytic'))
      : ctx.activeReflMode();
    if (this.bench35 && b35Frame === 0) ctx.world.setReflectionMode(currentReflMode);
    const mirrorActive = currentReflMode === 'mirror' && state.layer34Lighting && state.layer33Materials && state.layer31Mesh;
    // Mask depth hanya untuk pass RenderPipeline (AO penuh/no-blur); jalur off memakai stencil langsung.
    ctx.world.setMirrorDepthOcclusion(mirrorActive && (stage === 'full' || stage === 'noblur'));

    const b36Idx = this.bench36 ? this.bench36.idx : -1;
    const b36Frame = this.bench36 ? this.bench36.frameInStep : -1;
    const b37Idx = this.bench37 ? this.bench37.idx : -1;
    const b37Frame = this.bench37 ? this.bench37.frameInStep : -1;
    const motionBlurOn = this.bench36 ? this.bench36.idx === 1 : state.motionBlur;
    const taaOn = this.bench37 ? this.bench37.idx === 1 : state.taa;
    const bloomOn = this.bench37 ? this.bench37.idx === 1 : state.bloom;
    const rainOn = this.bench37 ? this.bench37.idx === 1 : state.rain;
    const gradeOn = this.bench37 ? this.bench37.idx === 1 : state.grade;
    const skip = ablation?.step;

    return {
      stage,
      reflectionMode: currentReflMode,
      mirrorActive,
      motionBlurOn,
      taaOn,
      bloomOn,
      rainOn,
      gradeOn,
      weatherRain: rainOn && skip !== 'rain',
      skip,
      b35Idx,
      b35Frame,
      b36Idx,
      b36Frame,
      b37Idx,
      b37Frame,
    };
  }

  /** Render frame + ukur GPU; hasil timer diteruskan ke bench aktif atau overlay debug. */
  renderFrame(flags: BenchFlags, speedMs: number, record: DebugGpuRecord): void {
    const { ctx } = this;
    const motionBlurStrength = motionBlurSpeedFactor(Math.abs(speedMs) * 3.6) * 0.35;
    ctx.world.mirrorScene.visible = flags.skip !== 'mirror';
    // Pisahkan biaya okluder (depth-only) dari emitor cahaya di pass cermin.
    ctx.world.mirrorScene.traverse((o) => {
      const mat = (o as { material?: { colorWrite?: boolean; visible?: boolean } }).material;
      if (mat) mat.visible = flags.skip !== (mat.colorWrite ? 'mirrorGlow' : 'mirrorOcc');
    });
    ctx.renderer.info.reset();
    this.gpuTimer.begin();
    ctx.pipeline.render({
      stage: flags.stage,
      mirrorActive: flags.mirrorActive,
      motionBlur: flags.motionBlurOn,
      taa: flags.taaOn && flags.skip !== 'taa',
      bloom: flags.bloomOn && flags.skip !== 'bloom',
      grade: flags.gradeOn && flags.skip !== 'grade',
      motionBlurStrength,
    });
    const drawCalls = () => ctx.renderer.info.render.drawCalls ?? ctx.renderer.info.render.calls;
    if (this.bench35 && flags.b35Frame >= WARMUP) this.bench35.drawCalls[flags.b35Idx] = drawCalls();
    if (this.bench36 && flags.b36Frame >= WARMUP) this.bench36.drawCalls[flags.b36Idx] = drawCalls();
    if (this.bench37 && flags.b37Frame >= WARMUP) this.bench37.drawCalls[flags.b37Idx] = drawCalls();

    const bStep = this.bench34 ? this.bench34Steps[this.bench34.idx] : null;
    void this.gpuTimer.end().then((r) => {
      const ms = r ? r.delta : null;
      this.onGpuResult(ms, flags, bStep, record);
    });
  }

  private onGpuResult(ms: number | null, flags: BenchFlags, bStep: BenchStep34 | null, record: DebugGpuRecord): void {
    const { ctx } = this;
    if (this.ablationRun) {
      this.ablationRun.push(ms);
      if (this.ablationRun.done) {
        const report = this.ablationRun.report();
        console.table(report);
        const f = (n: number | null) => (n === null ? '-' : n.toFixed(2)).padStart(9);
        const box = document.getElementById('ablationBox') ?? document.body.appendChild(document.createElement('pre'));
        box.id = 'ablationBox';
        box.style.cssText = 'position:fixed;left:16px;top:240px;z-index:20;padding:12px;border-radius:8px;background:#0c141ee6;color:#fff;font:13px monospace';
        box.textContent = 'efek       median ms    biaya\n' + report
          .map((r) => r.step.padEnd(10) + f(r.medianMs) + f(r.costMs)).join('\n') + '\n(klik untuk tutup)';
        box.onclick = () => box.remove();
        this.ablationRun = null;
      }
      return;
    }
    if (this.aoBench) {
      if (ms !== null && Number.isFinite(ms)) {
        this.aoBench.sums[flags.stage] += ms;
        this.aoBench.counts[flags.stage]++;
      }
      this.aoBench.frames++;
      if (this.aoBench.frames >= AO_FRAMES_PER_STAGE) {
        this.aoBench.idx++;
        this.aoBench.frames = 0;
        if (this.aoBench.idx >= AO_STAGES.length) {
          const b = this.aoBench;
          const avg = (k: AoStage) => (b.counts[k] ? b.sums[k] / b.counts[k] : null);
          const o = avg('off'), p = avg('prepass'), n = avg('noblur'), f = avg('full');
          if (o !== null && p !== null && n !== null && f !== null) {
            ctx.debug.setAoBreakdown(
              `pre ${(p - o).toFixed(2)} | ssao ${(n - p).toFixed(2)} | blur ${(f - n).toFixed(2)} | tot ${(f - o).toFixed(2)} ms`,
            );
          } else {
            ctx.debug.setAoBreakdown('timer GPU tidak tersedia');
          }
          this.aoBench = null;
        }
      }
      return;
    }
    if (this.bench34 && bStep) {
      if (this.bench34.frameInStep >= WARMUP && ms !== null && Number.isFinite(ms)) {
        this.bench34.samples[this.bench34.idx].push(ms);
      }
      this.bench34.frameInStep++;
      if (this.bench34.frameInStep >= WARMUP + SAMPLES) {
        this.bench34.idx++;
        this.bench34.frameInStep = 0;
        if (this.bench34.idx >= this.bench34Steps.length) {
          const vals = this.bench34Steps.map((_, i) => median(this.bench34!.samples[i]));
          if (vals.every((v) => v !== null)) {
            const v = vals as number[];
            const lines = [
              `  dpr=${this.origPR.toFixed(2)} full=${v[0].toFixed(2)} off=${v[5].toFixed(2)}`,
              `  noIbl=${v[1].toFixed(2)} noSpot=${v[2].toFixed(2)} noPt=${v[3].toFixed(2)} noFog=${v[4].toFixed(2)}`,
              `  pr1.25=${v[6].toFixed(2)} pr1.00=${v[7].toFixed(2)}`,
            ].join('\n');
            ctx.debug.set34Breakdown(lines);
            console.log('[3.4 bench median ms]\n' + lines);
          } else {
            ctx.debug.set34Breakdown('timer GPU tidak tersedia');
          }
          this.bench34 = null;
          ctx.applyPixelRatioAndSize();
          ctx.world.setBenchOverrides(null);
          const lighting = ctx.getLightingEnabled();
          ctx.world.setLightingEnabled(lighting);
          ctx.setHeadlight(lighting);
        }
      }
      return;
    }
    if (this.bench35) {
      this.completePair(this.bench35, flags.b35Idx, flags.b35Frame, ms, 35, () => {
        ctx.world.setReflectionMode(ctx.activeReflMode());
      });
      return;
    }
    if (this.bench36) {
      this.completePair(this.bench36, flags.b36Idx, flags.b36Frame, ms, 36);
      return;
    }
    if (this.bench37) {
      this.completePair(this.bench37, flags.b37Idx, flags.b37Frame, ms, 37);
      return;
    }
    ctx.debug.recordGpu(
      ms,
      record.aoEnabled,
      record.lightingEnabled,
      record.reflectionOn,
      record.motionBlurOn,
      record.finalOn,
    );
  }

  private completePair(
    bench: PairBenchState,
    idx: number,
    frame: number,
    ms: number | null,
    layer: 35 | 36 | 37,
    onDone?: () => void,
  ): void {
    const { ctx } = this;
    if (frame >= WARMUP && ms !== null && Number.isFinite(ms)) bench.samples[idx].push(ms);
    bench.frameInStep++;
    if (bench.frameInStep < WARMUP + SAMPLES) return;
    bench.idx++;
    bench.frameInStep = 0;
    if (bench.idx < 2) return;
    const offMs = median(bench.samples[0]);
    const onMs = median(bench.samples[1]);
    const dc = bench.drawCalls;
    const set = layer === 35
      ? (t: string) => ctx.debug.set35Breakdown(t)
      : layer === 36 ? (t: string) => ctx.debug.set36Breakdown(t) : (t: string) => ctx.debug.set37Breakdown(t);
    if (offMs !== null && onMs !== null) {
      const text = `  off=${offMs.toFixed(2)}ms (${dc[0]} dc) | on=${onMs.toFixed(2)}ms (+${(onMs - offMs).toFixed(2)}, ${dc[1]} dc)`;
      set(text);
      console.log(`[3.${layer} bench median]\n` + text);
    } else {
      set(`dc: off=${dc[0]} on=${dc[1]} (GPU timer n/a)`);
    }
    if (layer === 35) this.bench35 = null;
    else if (layer === 36) this.bench36 = null;
    else this.bench37 = null;
    onDone?.();
  }
}

function median(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
