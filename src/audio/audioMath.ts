import type { CollisionKind } from '../physics/protocol';

/** Parameter mesin yang diturunkan dari rpm & bukaan gas (tanpa Web Audio, mudah diuji). */
export interface EngineTone {
  /** playbackRate loop mesin (0,55 idle .. 2,50 redline) */
  rate: number;
  gain: number;
  /** cutoff lowpass mesin (Hz) */
  cutoff: number;
  subGain: number;
  subFreq: number;
  exhaustGain: number;
  exhaustFreq: number;
}

export interface NoiseBed {
  gain: number;
  cutoff: number;
}

export interface TireSquealInput {
  speedMs: number;
  slipFront: number;
  slipRear: number;
  slipRatio: number;
  handbrake: number;
}

export interface CollisionSoundMix {
  impact: number;
  crash: number;
  scrape: number;
}

export const AUDIO_RPM_IDLE = 1000;
export const AUDIO_RPM_REDLINE = 7800;

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** Redaman eksponensial; dt = 0 mempertahankan nilai sekarang. */
export function damp(current: number, target: number, dt: number, tau: number): number {
  if (!(dt > 0)) return current;
  if (!(tau > 0)) return target;
  return target + (current - target) * Math.exp(-dt / tau);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Karakter mesin: pitch naik seiring rpm, timbre terbuka & menguat saat gas ditekan. */
export function engineTone(rpm: number, throttle: number): EngineTone {
  const r = clamp01((rpm - 900) / (AUDIO_RPM_REDLINE - 900));
  const load = clamp01(throttle);
  const rate = 0.55 + 1.95 * Math.pow(r, 0.85);
  return {
    rate,
    gain: 0.3 + 0.16 * r + load * (0.26 + 0.3 * r),
    cutoff: 620 + 700 * r + load * (2600 * (0.35 + 0.65 * r)),
    subGain: 0.09 + 0.09 * r + 0.08 * load,
    subFreq: 35 * rate,
    exhaustGain: 0.022 + load * (0.045 + 0.09 * r),
    exhaustFreq: 260 + 420 * r + 900 * load * r,
  };
}

/** Desir ban di aspal naik dengan kecepatan; 0 saat diam. */
export function roadNoise(speedMs: number): NoiseBed {
  const kmh = Math.abs(speedMs) * 3.6;
  const v = clamp01((kmh - 5) / 185);
  return { gain: 0.19 * Math.pow(v, 1.15), cutoff: 360 + 1050 * v };
}

/** Angin di atas ~60 km/jam, tumbuh kuadratik. */
export function windNoise(speedMs: number): NoiseBed {
  const kmh = Math.abs(speedMs) * 3.6;
  const v = clamp01((kmh - 60) / 160);
  return { gain: 0.16 * v * v, cutoff: 800 + 1700 * v };
}

/** 0..1 intensitas decit ban: sudut slip samping, selip roda, atau rem tangan saat melaju. */
export function tireSquealAmount(s: TireSquealInput): number {
  const speed = Math.abs(s.speedMs);
  const speedGate = smoothstep(2.5, 7, speed);
  if (speed < 2.5) return 0;
  const lateralSlip = Math.max(Math.abs(s.slipFront), Math.abs(s.slipRear));
  const lat = smoothstep(0.13, 0.42, lateralSlip);
  const spin = smoothstep(0.14, 0.5, Math.abs(s.slipRatio));
  const hand = clamp01(s.handbrake) * smoothstep(3, 9, speed) * 0.85;
  return clamp01(Math.max(lat, spin, hand)) * speedGate;
}

/** Kekuatan lapisan suara per jenis tabrakan (0..1). */
export function collisionSound(kind: CollisionKind, impactKmh: number, slideKmh: number): CollisionSoundMix {
  const impact = clamp01(impactKmh / 90);
  const slide = clamp01(slideKmh / 60);
  if (kind === 'crash') {
    return { impact: 0.55 + 0.4 * impact, crash: 0.72 + 0.28 * impact, scrape: 0.25 * slide };
  }
  if (kind === 'hit') {
    return { impact: 0.22 + 0.46 * impact, crash: 0, scrape: 0.18 * slide };
  }
  return { impact: 0, crash: 0, scrape: 0.15 + 0.45 * slide + 0.2 * impact };
}

/** Kurva master volume (persepsi kasar) supaya slider 0..1 terasa merata. */
export function volumeGain(volume: number): number {
  return Math.pow(clamp01(volume), 1.5) * 1.05;
}

/** Ambang RPM untuk letupan knalpot kecil saat naik gigi. */
export const SHIFT_POP_RPM = 5600;

/** 0..1 kekuatan letupan knalpot: hanya naik gigi di RPM tinggi, 0 selain itu. */
export function shiftPopAmount(up: boolean, rpm: number): number {
  if (!up) return 0;
  return clamp01((rpm - SHIFT_POP_RPM) / (AUDIO_RPM_REDLINE - SHIFT_POP_RPM));
}
