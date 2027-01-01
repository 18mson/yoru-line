import { haltonSequence } from 'three/examples/jsm/math/Halton.js';

/** Panjang siklus jitter TAA (sama dengan TRAANode three). */
export const TAA_JITTER_LENGTH = 32;

const offsets = haltonSequence(2, 3, TAA_JITTER_LENGTH);

/**
 * Offset NDC premultiply untuk indeks jitter TAA, identik dengan
 * `TRAANode.setViewOffset` agar kamera bayangan (mask) selaras subpiksel.
 */
export function taaJitterTranslation(index: number, width: number, height: number): [number, number] {
  const i = ((index % TAA_JITTER_LENGTH) + TAA_JITTER_LENGTH) % TAA_JITTER_LENGTH;
  const o = offsets[i] as [number, number];
  return [(-2 * (o[0] - 0.5)) / width, (2 * (o[1] - 0.5)) / height];
}

/** Offset UV (0..1) sampel subpiksel untuk indeks tertentu; berguna untuk pengujian. */
export function taaJitterOffset(index: number): readonly [number, number] {
  return offsets[((index % TAA_JITTER_LENGTH) + TAA_JITTER_LENGTH) % TAA_JITTER_LENGTH] as [number, number];
}
