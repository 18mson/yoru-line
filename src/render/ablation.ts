/** Ukur biaya GPU tiap efek: median frame penuh dikurangi median saat efek itu dimatikan. */
export const ABLATION_STEPS = ['baseline', 'ao', 'mirror', 'mirrorOcc', 'mirrorGlow', 'taa', 'bloom', 'grade', 'rain'] as const;
export type AblationStep = (typeof ABLATION_STEPS)[number];
const WARMUP = 40;
const SAMPLES = 60;

export class Ablation {
  private idx = 0;
  private frames = 0;
  private samples: number[][] = ABLATION_STEPS.map(() => []);

  get done(): boolean { return this.idx >= ABLATION_STEPS.length; }
  get step(): AblationStep | null { return ABLATION_STEPS[this.idx] ?? null; }

  /** Panggil sekali per hasil timer GPU. */
  push(ms: number | null): void {
    if (this.done) return;
    if (this.frames >= WARMUP && ms !== null && Number.isFinite(ms)) this.samples[this.idx].push(ms);
    if (++this.frames >= WARMUP + SAMPLES) { this.idx++; this.frames = 0; }
  }

  report(): { step: AblationStep; medianMs: number | null; costMs: number | null }[] {
    const med = this.samples.map((a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null));
    return ABLATION_STEPS.map((step, i) => ({
      step,
      medianMs: med[i],
      costMs: i && med[0] !== null && med[i] !== null ? med[0] - med[i]! : null,
    }));
  }
}
