/**
 * Mask genangan (puddle) dari noise world space, Fase 3.2 plan visual V2.
 * Konstanta dipakai bersama shader TSL di materials33.ts dan diuji di sini
 * (tanpa impor three).
 */

/** Skala sampling noise genangan per meter dunia (satu tile tekstur = 1/scale m). */
export const PUDDLE_SCALE = 0.09;
/** Ambang noise 0..1 mulai menjadi genangan. */
export const PUDDLE_THRESHOLD = 0.58;
/** Lebar transisi tepi genangan (smoothstep), dalam satuan noise. */
export const PUDDLE_EDGE = 0.14;
/** Pengali streak/kolam di aspal biasa (redup). */
export const PUDDLE_ASPHALT_GAIN = 0.45;
/** Pengali streak/kolam di dalam genangan (terang). */
export const PUDDLE_GAIN = 1.7;
/** Nilai mask rata-rata untuk fade jarak jauh (anti kedip, detail Fase 3.3). */
export const PUDDLE_FAR_MEAN = 0.25;
/** Footprint piksel (satuan tile UV) mulai meredam detail mask genangan. */
export const PUDDLE_FW_START = 0.03;
/** Footprint piksel (satuan tile UV) di mana detail mask genangan hilang penuh. */
export const PUDDLE_FW_END = 0.15;
/** Roughness aspal di dalam genangan (halus, specular PJU lebih tajam). */
export const PUDDLE_ROUGHNESS = 0.1;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Mask genangan 0..1 dari sampel noise 0..1 (smoothstep di sekitar ambang). */
export function puddleMaskFromNoise(noise: number): number {
  const t = clamp01((noise - PUDDLE_THRESHOLD) / PUDDLE_EDGE);
  return t * t * (3 - 2 * t);
}

/** Pengali pantulan dari mask: redup di aspal, terang di genangan. */
export function puddleGain(mask: number): number {
  return PUDDLE_ASPHALT_GAIN + (PUDDLE_GAIN - PUDDLE_ASPHALT_GAIN) * clamp01(mask);
}

/** Fade jarak: campur mask menuju rata-rata agar tidak berkedip di kejauhan. */
export function puddleMaskFar(mask: number, far01: number): number {
  return mask + (PUDDLE_FAR_MEAN - mask) * clamp01(far01);
}

/**
 * Fase 3.3: faktor fade 0..1 dari footprint piksel dalam satuan tile UV.
 * 0 = detail genangan utuh (piksel jauh lebih kecil dari blob), 1 = hilang penuh.
 * Dipakai bersama smoothstep/fwidth TSL di shader dengan konstanta yang sama.
 */
export function puddleFadeFromFootprint(footprintUv: number): number {
  const t = clamp01((footprintUv - PUDDLE_FW_START) / (PUDDLE_FW_END - PUDDLE_FW_START));
  return t * t * (3 - 2 * t);
}
