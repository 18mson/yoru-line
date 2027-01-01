/** Fade halo kepala lampu PJU menurut jarak kamera (murni, tanpa three). */

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** 0 di dekat kamera (<30 m), 1 pada 90–150 m, memudar ke 0 pada 260 m. */
export function haloFade(distM: number): number {
  const fadeIn = clamp01((distM - 30) / (90 - 30));
  const fadeOut = 1 - clamp01((distM - 150) / (260 - 150));
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return smooth(fadeIn) * smooth(fadeOut);
}
