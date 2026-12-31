/**
 * Geometri PJU (lampu jalan) bersama untuk render, fisika visual, dan pantulan.
 * Nilai dunia nyata: tiang tol umumnya 10–12 m, jarak 30–40 m.
 * Tanpa impor three agar aman dipakai modul matematika murni & test.
 */
export const PJU_SPACING = 35;
/** Fase tiang di sepanjang jalan; setengah jarak agar chunk/segmen simetris. */
export const PJU_PHASE = PJU_SPACING / 2;
export const PJU_POLE_HEIGHT = 11;
export const PJU_ARM_Y = PJU_POLE_HEIGHT - 0.05;
export const PJU_HEAD_Y = PJU_POLE_HEIGHT - 0.15;
export const PJU_HEAD_LATERAL = 2.8;
export const PJU_ARM_LENGTH = 6.0;
/** Tinggi titik cahaya efektif pada bodi mobil (bukan tinggi geometri tiang). */
export const PJU_LIGHT_LATERAL = 5.8;
export const PJU_LIGHT_Y = 6.8;

/** Indeks tiang PJU global pada atau setelah posisi s (meter sepanjang jalan). */
export function pjuFirstIndexAtOrAfter(s: number): number {
  return Math.ceil((s - PJU_PHASE) / PJU_SPACING);
}

/** Posisi s tiang PJU global ke-k. */
export function pjuPosS(k: number): number {
  return k * PJU_SPACING + PJU_PHASE;
}
