import { describe, expect, it } from 'vitest';
import { TRAFFIC_MODEL_IDS, TRAFFIC_ZONE, TrafficManager, laneCenterD } from './traffic';

function assertNoOverlap(tm: TrafficManager): void {
  for (let i = 0; i < tm.cars.length; i++) {
    for (let j = i + 1; j < tm.cars.length; j++) {
      const a = tm.cars[i];
      const b = tm.cars[j];
      if (Math.abs(a.d - b.d) < a.halfW + b.halfW - 0.05) {
        const gapS = Math.abs(a.s - b.s) - (a.halfL + b.halfL);
        expect(gapS).toBeGreaterThan(0.5);
      }
    }
  }
}

describe('TrafficManager (Langkah 5.1)', () => {
  it('memakai parameter kepadatan (searah lebih padat) dan mencakup seluruh 10 model', () => {
    const tm = new TrafficManager({ seed: 2026, sameDirCount: 14, oppDirCount: 4 }, 40);
    const same = tm.cars.filter((c) => c.dir === 1);
    const opp = tm.cars.filter((c) => c.dir === -1);
    expect(same.length).toBe(14);
    expect(opp.length).toBe(4);

    const usedModels = new Set(tm.cars.map((c) => c.modelId));
    for (const id of TRAFFIC_MODEL_IDS) {
      expect(usedModels.has(id)).toBe(true);
    }
    assertNoOverlap(tm);
  });

  it('jaga jarak dan pindah lajur menyalakan sein terlebih dahulu sebelum bergeser', () => {
    const tm = new TrafficManager({ seed: 99, sameDirCount: 2, oppDirCount: 0 }, 0);
    const lead = tm.cars[0];
    const follower = tm.cars[1];
    // Tempatkan lead lambat di depan follower pada lajur 0
    lead.lane = 0;
    lead.targetLane = 0;
    lead.d = laneCenterD(1, 0);
    lead.s = 120;
    lead.targetSpeed = 18;
    lead.v = 18;

    follower.lane = 0;
    follower.targetLane = 0;
    follower.d = laneCenterD(1, 0);
    follower.s = 88;
    follower.targetSpeed = 33;
    follower.v = 33;

    // Langkah pertama: follower mulai mengerem & menyalakan sein tanpa langsung bergeser lateral
    tm.update(0.05, 0, laneCenterD(1, 2), 20);
    expect(follower.braking).toBe(true);
    expect(follower.blinker).not.toBe(0);
    expect(follower.targetLane).toBe(1);
    expect(follower.d).toBeCloseTo(laneCenterD(1, 0), 6);

    // Setelah > 1.1 detik sein menyala (30 * 0.05 = 1.5 detik), baru mulai bergeser ke lajur 1
    for (let k = 0; k < 30; k++) tm.update(0.05, 0, laneCenterD(1, 2), 20);
    expect(follower.d).toBeGreaterThan(laneCenterD(1, 0) + 0.5);

    // Setelah selesai pindah lajur, sein mati
    for (let k = 0; k < 40; k++) tm.update(0.05, 0, laneCenterD(1, 2), 20);
    expect(follower.lane).toBe(1);
    expect(follower.blinker).toBe(0);
  });

  it('skenario pemain diam (0 km/jam): NPC searah lebih cepat spawn dari belakang di luar pandangan & tanpa tumpang tindih', () => {
    const tm = new TrafficManager({ seed: 2026, sameDirCount: 14, oppDirCount: 4 }, 40);
    const playerS = 40;
    const playerD = laneCenterD(1, 1);

    // Simulasi 30 detik pemain diam di lajur tengah
    for (let step = 0; step < 300; step++) {
      tm.update(0.1, playerS, playerD, 0);
      assertNoOverlap(tm);
      for (const c of tm.cars) {
        const rel = c.s - playerS;
        expect(rel).toBeGreaterThanOrEqual(TRAFFIC_ZONE.backDespawn - 100);
        expect(rel).toBeLessThanOrEqual(TRAFFIC_ZONE.frontDespawn + 100);
      }
    }
    // Pastikan ada NPC searah yang sudah respawn dari belakang (relS < 0) dan menyalip
    const passedOrBehind = tm.cars.some((c) => c.dir === 1 && c.s < playerS);
    expect(passedOrBehind).toBe(true);
  });

  it('skenario pemain 80 km/jam dan 250 km/jam: spawn sesuai kecepatan relatif, di luar pandangan, & tanpa tumpang tindih', () => {
    for (const kmh of [80, 250]) {
      const playerV = kmh / 3.6;
      const tm = new TrafficManager({ seed: 2026, sameDirCount: 14, oppDirCount: 4 }, 40);
      let playerS = 40;
      const playerD = laneCenterD(1, 1);

      for (let step = 0; step < 300; step++) {
        playerS += playerV * 0.1;
        tm.update(0.1, playerS, playerD, playerV);
        assertNoOverlap(tm);
      }

      // Di 250 km/jam, seluruh NPC jauh lebih lambat dari pemain, jadi semua spawn dari depan (relS > 0 saat respawn)
      if (kmh === 250) {
        const inFrontCount = tm.cars.filter((c) => c.s > playerS).length;
        expect(inFrontCount).toBeGreaterThan(0);
      }
    }
  });
});
