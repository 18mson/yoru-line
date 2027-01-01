import type { CollisionKind } from '../physics/protocol';

/** Durasi redaman getaran kamera (detik) dan FOV kick (detik). */
export const SHAKE_DECAY_S = 0.4;
export const FOV_DECAY_S = 0.35;
/** Kilatan tipis layar (detik). */
export const FLASH_DURATION_S = 0.18;

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** Envelope kuadratik (1 - t/durasi)^2; 0 setelah durasi habis. */
export function feedbackEnvelope(age: number, duration: number): number {
  if (!(age >= 0) || !(duration > 0)) return age <= 0 && duration > 0 ? 1 : 0;
  const x = 1 - age / duration;
  return x > 0 ? x * x : 0;
}

/** Puncak getaran kamera 0..1 dari jenis kontak dan kekuatan impact. */
export function shakePeakFor(kind: CollisionKind, impactKmh: number, slideKmh = 0): number {
  const impact = Math.abs(impactKmh);
  const slide = Math.abs(slideKmh);
  if (kind === 'crash') return Math.min(1, 0.55 + 0.45 * clamp01((impact - 35) / 55));
  if (kind === 'hit') return 0.18 + 0.35 * clamp01((impact - 8) / 27);
  return 0.05 + 0.05 * clamp01(slide / 40);
}

/** Puncak tendangan FOV (derajat) saat tabrakan. */
export function fovKickPeakFor(kind: CollisionKind, impactKmh: number): number {
  const impact = Math.abs(impactKmh);
  if (kind === 'crash') return 2.5 + 4 * clamp01((impact - 35) / 55);
  if (kind === 'hit') return 0.8 + 1.2 * clamp01((impact - 8) / 27);
  return 0;
}

/** Puncak opacity kilatan layar (tipis). */
export function flashPeakFor(kind: CollisionKind, impactKmh: number): number {
  const impact = Math.abs(impactKmh);
  if (kind === 'crash') return 0.22 + 0.12 * clamp01((impact - 35) / 55);
  if (kind === 'hit') return 0.06 + 0.04 * clamp01((impact - 8) / 27);
  return 0;
}

export interface RumblePulse {
  strong: number;
  weak: number;
  durationMs: number;
}

/** Kekuatan getaran gamepad; null untuk gesekan pelan. */
export function rumbleFor(kind: CollisionKind, impactKmh: number): RumblePulse | null {
  const impact = Math.abs(impactKmh);
  if (kind === 'crash') {
    const k = clamp01((impact - 35) / 55);
    return { strong: 0.75 + 0.25 * k, weak: 0.4 + 0.3 * k, durationMs: 320 };
  }
  if (kind === 'hit') {
    const k = clamp01((impact - 8) / 27);
    return { strong: 0.25 + 0.35 * k, weak: 0.2 + 0.2 * k, durationMs: 160 };
  }
  return null;
}

export interface CollisionFeedbackSample {
  shake: number;
  fovKick: number;
  flash: number;
}

/** Akumulator umpan balik kamera layar (tanpa dependensi three/DOM, mudah diuji). */
export class CollisionFeedback {
  private shakePeak = 0;
  private shakeAge = Infinity;
  private fovPeak = 0;
  private fovAge = Infinity;
  private flashPeakValue = 0;
  private flashAge = Infinity;

  trigger(kind: CollisionKind, impactKmh: number, slideKmh = 0): void {
    const sp = shakePeakFor(kind, impactKmh, slideKmh);
    if (sp > this.shakePeak * feedbackEnvelope(this.shakeAge, SHAKE_DECAY_S)) {
      this.shakePeak = sp;
      this.shakeAge = 0;
    }
    const fp = fovKickPeakFor(kind, impactKmh);
    if (fp > this.fovPeak * feedbackEnvelope(this.fovAge, FOV_DECAY_S)) {
      this.fovPeak = fp;
      this.fovAge = 0;
    }
    const fl = flashPeakFor(kind, impactKmh);
    if (fl > this.flashPeakValue * feedbackEnvelope(this.flashAge, FLASH_DURATION_S)) {
      this.flashPeakValue = fl;
      this.flashAge = 0;
    }
  }

  /** Getaran kecil tanpa event tabrakan (mis. near miss INSANE). */
  triggerImpulse(peak: number): void {
    const p = Math.max(0, Math.min(1, peak));
    if (p > this.shakePeak * feedbackEnvelope(this.shakeAge, SHAKE_DECAY_S)) {
      this.shakePeak = p;
      this.shakeAge = 0;
    }
  }

  update(dt: number): CollisionFeedbackSample {
    const d = Math.max(0, dt);
    this.shakeAge += d;
    this.fovAge += d;
    this.flashAge += d;
    return {
      shake: this.shakePeak * feedbackEnvelope(this.shakeAge, SHAKE_DECAY_S),
      fovKick: this.fovPeak * feedbackEnvelope(this.fovAge, FOV_DECAY_S),
      flash: this.flashPeakValue * feedbackEnvelope(this.flashAge, FLASH_DURATION_S),
    };
  }

  reset(): void {
    this.shakePeak = 0;
    this.shakeAge = Infinity;
    this.fovPeak = 0;
    this.fovAge = Infinity;
    this.flashPeakValue = 0;
    this.flashAge = Infinity;
  }
}
