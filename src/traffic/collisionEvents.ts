import type { CollisionEvent, CollisionKind } from '../physics/protocol';

/** Ambang impact (km/jam) yang sudah terasa sebagai benturan, bukan sekadar gesekan. */
export const HIT_MIN_KMH = 8;
/** Jumlah event tabrakan terakhir yang dibawa tiap snapshot. */
export const COLLISION_RING_SIZE = 8;

/**
 * Kelas kontak dari kecepatan relatif normal:
 * - >= hardCrashKmh (35) → crash (slow-motion + akhir run)
 * - >= hitKmh (8) → hit
 * - di bawahnya → scrape (gesekan pelan)
 */
export function collisionKindFor(
  impactKmh: number,
  hardCrashKmh = 35,
  hitKmh = HIT_MIN_KMH,
): CollisionKind {
  const v = Math.abs(impactKmh);
  if (v >= hardCrashKmh) return 'crash';
  if (v >= hitKmh) return 'hit';
  return 'scrape';
}

/** Tambahkan event ke ring, buang yang paling lama bila melebihi kapasitas. */
export function pushCollisionEvent(
  ring: CollisionEvent[],
  ev: CollisionEvent,
  max = COLLISION_RING_SIZE,
): void {
  ring.push(ev);
  while (ring.length > max) ring.shift();
}

/** Salinan dangkal ring agar snapshot tidak berubah saat event baru masuk. */
export function snapshotCollisionRing(ring: readonly CollisionEvent[], max = COLLISION_RING_SIZE): CollisionEvent[] {
  return ring.slice(Math.max(0, ring.length - max));
}
