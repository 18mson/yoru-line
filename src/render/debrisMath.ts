/** Fisika murni untuk serpihan (kaca/plastik) & asap/uap tabrakan (Fase 6.4, tanpa three). */

export type DebrisKind = 'glass' | 'plastic';
export type DebrisCollisionKind = 'scrape' | 'hit' | 'crash';

export const DEBRIS_COUNT = 40;
export const SMOKE_COUNT = 24;
export const DEBRIS_GRAVITY = 9.8;
export const DEBRIS_RESTITUTION = 0.28;
export const DEBRIS_FRICTION = 0.58;
export const DEBRIS_GROUND_SKIN = 0.015;
export const SMOKE_DRAG = 1.8;
export const SMOKE_RISE = 0.55;

export interface DebrisPart {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: number;
  age: number;
  life: number;
  /** Sudut Euler lokal untuk tumbling serpihan. */
  ax: number;
  ay: number;
  az: number;
  avx: number;
  avy: number;
  avz: number;
}

export interface SmokePuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: number;
  age: number;
  life: number;
  size0: number;
  size1: number;
  rot: number;
  rotSpeed: number;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** 20 kaca + 20 plastik untuk pool 40 pecahan (bergantian per indeks spawn). */
export function debrisKindAt(spawnIndex: number): DebrisKind {
  return spawnIndex % 2 === 0 ? 'glass' : 'plastic';
}

export interface DebrisBurstCounts {
  debris: number;
  smoke: number;
}

/** Jumlah pecahan dan asap per jenis kontak; impactKmh memperbesar senggolan/hit. */
export function debrisBurstCounts(kind: DebrisCollisionKind, impactKmh: number): DebrisBurstCounts {
  const v = Math.abs(impactKmh);
  if (kind === 'crash') return { debris: DEBRIS_COUNT, smoke: SMOKE_COUNT };
  if (kind === 'hit') {
    return {
      debris: clamp(Math.round(8 + v * 0.45), 6, 28),
      smoke: clamp(Math.round(4 + v * 0.2), 3, 14),
    };
  }
  return { debris: 0, smoke: 1 };
}

/** Asap/uap dimatikan di preset Low; pecahan tetap boleh muncul. */
export function smokeDensityForPreset(preset: 'low' | 'medium' | 'high'): number {
  return preset === 'low' ? 0 : 1;
}

export function debrisDensityForPreset(_preset: 'low' | 'medium' | 'high'): number {
  return 1;
}

/** Majukan satu serpihan: gravitasi, pantul aspal dengan restitusi & gesekan, putaran melambat. */
export function stepDebrisPart(p: DebrisPart, dt: number): void {
  if (!(dt > 0)) return;
  p.age += dt;
  const floor = p.ground + DEBRIS_GROUND_SKIN;
  const resting = p.y <= floor + 0.002 && Math.abs(p.vy) < 0.5;
  if (!resting) p.vy -= DEBRIS_GRAVITY * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  p.ax += p.avx * dt;
  p.ay += p.avy * dt;
  p.az += p.avz * dt;
  if (p.y < floor && p.vy < 0) {
    p.y = floor;
    const impact = -p.vy;
    if (impact < 0.55) {
      p.vy = 0;
    } else {
      p.vy = impact * DEBRIS_RESTITUTION;
    }
    p.vx *= DEBRIS_FRICTION;
    p.vz *= DEBRIS_FRICTION;
    p.avx *= 0.55;
    p.avy *= 0.55;
    p.avz *= 0.55;
  }
  if (p.y <= floor + 0.002) {
    const damp = Math.exp(-2.4 * dt);
    p.vx *= damp;
    p.vz *= damp;
    p.avx *= Math.exp(-3.0 * dt);
    p.avy *= Math.exp(-3.0 * dt);
    p.avz *= Math.exp(-3.0 * dt);
    if (Math.abs(p.vy) < 0.55) p.vy = 0;
  }
}

/** Majukan satu kepulan asap/uap: hambat udara, sedikit naik, memuai & berputar. */
export function stepSmokePuff(p: SmokePuff, dt: number): void {
  if (!(dt > 0)) return;
  p.age += dt;
  const drag = Math.exp(-SMOKE_DRAG * dt);
  p.vx *= drag;
  p.vz *= drag;
  p.vy = p.vy * drag + SMOKE_RISE * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  const floor = p.ground + 0.06;
  if (p.y < floor) p.y = floor;
  p.rot += p.rotSpeed * dt;
}

/** Ukuran kepulan membesar cepat lalu melambat (smoothstep). */
export function smokeSizeAt(p: SmokePuff): number {
  const t = clamp01(p.age / Math.max(1e-4, p.life));
  return p.size0 + (p.size1 - p.size0) * (1 - (1 - t) * (1 - t));
}

/** Opasitas asap 0..1: masuk cepat 12% awal lalu memudar. */
export function smokeFadeAt(p: SmokePuff): number {
  const t = clamp01(p.age / Math.max(1e-4, p.life));
  const fadeIn = t < 0.12 ? t / 0.12 : 1;
  return Math.pow(1 - t, 1.35) * fadeIn;
}
