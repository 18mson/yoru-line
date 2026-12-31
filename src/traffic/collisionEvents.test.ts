import { describe, expect, it } from 'vitest';
import type { CollisionEvent } from '../physics/protocol';
import {
  COLLISION_RING_SIZE,
  HIT_MIN_KMH,
  collisionKindFor,
  pushCollisionEvent,
  snapshotCollisionRing,
} from './collisionEvents';

function ev(seq: number, over: Partial<CollisionEvent> = {}): CollisionEvent {
  return {
    seq,
    kind: 'scrape',
    target: 'car',
    x: 1,
    z: 2,
    nx: 0,
    nz: 1,
    impactKmh: 2,
    slideKmh: 10,
    carId: 3,
    originX: 0,
    originZ: 0,
    ...over,
  };
}

describe('traffic/collisionEvents', () => {
  it('klasifikasi jenis kontak: scrape < 8, hit 8..35, crash >= 35 km/jam', () => {
    expect(collisionKindFor(0)).toBe('scrape');
    expect(collisionKindFor(HIT_MIN_KMH - 0.01)).toBe('scrape');
    expect(collisionKindFor(HIT_MIN_KMH)).toBe('hit');
    expect(collisionKindFor(34.9)).toBe('hit');
    expect(collisionKindFor(35)).toBe('crash');
    expect(collisionKindFor(80)).toBe('crash');
    // Nilai negatif (arah menjauh) tetap dianggap scrape lembut.
    expect(collisionKindFor(-5)).toBe('scrape');
  });

  it('ring menyimpan hanya 8 event terakhir secara berurutan', () => {
    const ring: CollisionEvent[] = [];
    for (let i = 1; i <= 12; i++) pushCollisionEvent(ring, ev(i));
    expect(ring).toHaveLength(COLLISION_RING_SIZE);
    expect(ring.map((e) => e.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('snapshot ring tidak berubah saat event baru masuk setelahnya', () => {
    const ring: CollisionEvent[] = [];
    for (let i = 1; i <= 8; i++) pushCollisionEvent(ring, ev(i));
    const snap = snapshotCollisionRing(ring);
    pushCollisionEvent(ring, ev(9));
    expect(snap.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ring.map((e) => e.seq)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
