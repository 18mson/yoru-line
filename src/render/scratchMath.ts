/** Perhitungan murni decal goresan jalan (Fase 6.6), tanpa three. */

export type ScratchEventKind = 'scrape' | 'hit' | 'crash';

export const SCRATCH_DECAL_COUNT = 64;
export const SCRATCH_MIN_KMH = 8;

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Jumlah goresan yang ditempel di titik kontak per event tabrakan. */
export function scratchCountFor(kind: ScratchEventKind, impactKmh: number, slideKmh: number): number {
  const impact = Math.abs(impactKmh);
  const slide = Math.abs(slideKmh);
  if (kind === 'crash') return 5;
  if (kind === 'hit') return Math.round(clamp(2 + impact / 25 + slide / 60, 2, 5));
  return slide > 12 ? 2 : 1;
}

/** Panjang rata-rata satu goresan (m) mengikuti energi benturan/gesekan. */
export function scratchLengthM(kind: ScratchEventKind, impactKmh: number, slideKmh: number): number {
  const impact = Math.abs(impactKmh);
  const slide = Math.abs(slideKmh);
  const base = kind === 'crash' ? 2.0 : kind === 'hit' ? 1.35 : 0.8;
  return clamp(base + slide * 0.022 + impact * 0.012, 0.55, 3.4);
}

/** Lebar goresan (m). */
export function scratchWidthM(kind: ScratchEventKind): number {
  return kind === 'crash' ? 0.26 : kind === 'hit' ? 0.19 : 0.13;
}
