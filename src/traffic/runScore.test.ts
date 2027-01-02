import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import { createState, type CarState } from '../physics/car';
import {
  COMBO_DURATION_S, MULTIPLIER_MAX, NEAR_MISS_MAX_CM, RunTracker, emptyRunStatus,
  nearMissBaseBonus, scoreRatePerSec,
} from './runScore';
import type { TrafficCar } from './traffic';

const DT = 1 / 240;

function makeCar(over: Partial<TrafficCar> = {}): TrafficCar {
  const modelId = over.modelId ?? 'car.sedan';
  const [w, , l] = MANIFEST[modelId].size;
  return {
    id: 1,
    modelId,
    halfW: w * 0.5,
    halfL: l * 0.5,
    dir: 1,
    lane: 1,
    targetLane: 1,
    s: 0,
    d: 0,
    v: 0,
    targetSpeed: 25,
    blinker: 0,
    blinkerTimer: 0,
    laneChangeProgress: 0,
    laneChangeLength: 0,
    fromD: 0,
    toD: 0,
    laneYaw: 0,
    braking: false,
    wrecked: false,
    wreckVd: 0,
    wreckYaw: 0,
    wreckYawRate: 0,
    lampBroken: 0,
    dents: [],
    ...over,
  };
}

function playerAt(x: number, z: number, psi = 0): CarState {
  return createState(x, z, psi);
}

/** Jalankan pemain melewati NPC di jalur lurus dengan jarak lateral `gapM` (meter). */
function runPass(
  tracker: RunTracker,
  car: TrafficCar,
  gapM: number,
  speed = 10,
  fromZ = -8,
  toZ = 8,
): CarState {
  const pW = MANIFEST['car.player'].size[0];
  const S = playerAt(0, fromZ, 0);
  S.u = speed;
  car.d = pW * 0.5 + car.halfW + gapM;
  car.s = 0;
  car.v = 0;
  const steps = Math.ceil((toZ - fromZ) / (speed * DT));
  for (let i = 0; i < steps; i++) {
    S.z += speed * DT;
    tracker.update(DT, S, [car]);
  }
  return S;
}

describe('traffic/runScore — skor, multiplier, kombo', () => {
  it('rate skor 0 di ≤ 80 km/jam dan naik linear di atasnya', () => {
    expect(scoreRatePerSec(0)).toBe(0);
    expect(scoreRatePerSec(80)).toBe(0);
    expect(scoreRatePerSec(108)).toBeCloseTo(22.4, 6);
    expect(scoreRatePerSec(200)).toBeGreaterThan(scoreRatePerSec(120));
  });

  it('skor berjalan hanya di atas 80 km/jam; jarak & puncak tercatat', () => {
    const tracker = new RunTracker();
    const S = playerAt(0, 0);
    S.u = 20; // 72 km/jam
    for (let i = 0; i < 240; i++) tracker.update(DT, S, []);
    expect(tracker.snapshot().score).toBe(0);
    expect(tracker.snapshot().distanceM).toBeCloseTo(20, 4);
    expect(tracker.snapshot().peakSpeedKmh).toBeCloseTo(72, 4);

    S.u = 30; // 108 km/jam, rate 22,4 poin/dtk
    for (let i = 0; i < 240; i++) tracker.update(DT, S, []);
    const st = tracker.snapshot();
    expect(st.score).toBeCloseTo(22.4, 3);
    expect(st.distanceM).toBeCloseTo(50, 4);
    expect(st.peakSpeedKmh).toBeCloseTo(108, 4);
  });

  it('emptyRunStatus konsisten dengan nilai awal', () => {
    const st = emptyRunStatus();
    expect(st.multiplier).toBe(1);
    expect(st.peakMultiplier).toBe(1);
    expect(st.comboDuration).toBe(COMBO_DURATION_S);
    expect(st.nearMisses).toBe(0);
    expect(st.closestNearMissCm).toBeNull();
  });
});

describe('traffic/runScore — near miss OBB', () => {
  it('bonus berjenjang: <=30 cm 500, <=70 cm 250, <=120 cm 100, di luar itu 0', () => {
    expect(nearMissBaseBonus(12)).toBe(500);
    expect(nearMissBaseBonus(30)).toBe(500);
    expect(nearMissBaseBonus(31)).toBe(250);
    expect(nearMissBaseBonus(70)).toBe(250);
    expect(nearMissBaseBonus(71)).toBe(100);
    expect(nearMissBaseBonus(120)).toBe(100);
    expect(nearMissBaseBonus(121)).toBe(0);
    expect(NEAR_MISS_MAX_CM).toBe(120);
  });

  it('pass mepet 20 cm memicu bonus, menaikkan multiplier +0,5, dan mengisi timer kombo', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 3 });
    runPass(tracker, car, 0.2);
    const st = tracker.snapshot();
    expect(st.nearMisses).toBe(1);
    expect(st.lastNearMiss).not.toBeNull();
    expect(st.lastNearMiss!.carId).toBe(3);
    expect(st.lastNearMiss!.gapCm).toBe(20);
    expect(st.lastNearMiss!.baseBonus).toBe(500);
    expect(st.lastNearMiss!.bonus).toBe(500);
    expect(st.score).toBe(500);
    expect(st.multiplier).toBeCloseTo(1.5, 6);
    expect(st.peakMultiplier).toBeCloseTo(1.5, 6);
    // Timer diisi 5 dtk saat bonus diberikan, lalu terus berjalan sampai pass selesai.
    expect(st.comboRemaining).toBeGreaterThan(4);
    expect(st.comboRemaining).toBeLessThanOrEqual(COMBO_DURATION_S);
    expect(st.closestNearMissCm).toBe(20);
    expect(st.nearMissSeq).toBe(1);
  });

  it('tier jarak 30/50/100 cm dan ambang >120 cm tidak memberi bonus', () => {
    for (const [gapM, base] of [[0.2, 500], [0.5, 250], [1.0, 100], [1.3, 0]] as const) {
      const tracker = new RunTracker();
      runPass(tracker, makeCar({ id: 1 }), gapM);
      const st = tracker.snapshot();
      expect(st.nearMisses).toBe(base > 0 ? 1 : 0);
      expect(st.score).toBe(base);
    }
  });

  it('kecepatan relatif < 15 km/jam tidak dihitung near miss', () => {
    const tracker = new RunTracker();
    runPass(tracker, makeCar({ id: 1 }), 0.2, 4); // 14,4 km/jam
    expect(tracker.snapshot().nearMisses).toBe(0);
    expect(tracker.snapshot().multiplier).toBe(1);
  });

  it('1× pemicu per lintasan per mobil, dan siap lagi setelah menjauh > 250 cm', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 7 });
    const S = runPass(tracker, car, 0.2);
    expect(tracker.snapshot().nearMisses).toBe(1);

    // Setelah pass selesai, tetap 1× selama mobil menjauh di lintasan yang sama.
    for (let i = 0; i < 30; i++) tracker.update(DT, S, [car]);
    expect(tracker.snapshot().nearMisses).toBe(1);

    // Lintasan kedua setelah menjauh/mendekat lagi: bonus kedua diberikan.
    runPass(tracker, car, 0.2);
    expect(tracker.snapshot().nearMisses).toBe(2);
  });

  it('bonus kedua dikalikan multiplier saat ini (base × multiplier), lalu multiplier naik', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 2 });
    runPass(tracker, car, 0.2); // +500 → ×1,5
    runPass(tracker, car, 0.5); // +250 × 1,5 = 375 → ×2,0
    const st = tracker.snapshot();
    expect(st.nearMisses).toBe(2);
    expect(st.score).toBe(875);
    expect(st.lastNearMiss!.baseBonus).toBe(250);
    expect(st.lastNearMiss!.bonus).toBe(375);
    expect(st.multiplier).toBeCloseTo(2, 6);
  });

  it('multiplier dibatasi 10×', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 1 });
    for (let i = 0; i < 30; i++) runPass(tracker, car, 0.2);
    expect(tracker.snapshot().multiplier).toBe(MULTIPLIER_MAX);
  });

  it('kombo habis setelah 5 dtk tanpa near miss: multiplier kembali 1×', () => {
    const tracker = new RunTracker();
    runPass(tracker, makeCar({ id: 1 }), 0.2);
    const afterPass = tracker.snapshot();
    expect(afterPass.multiplier).toBeCloseTo(1.5, 6);
    expect(afterPass.comboRemaining).toBeGreaterThan(4);
    const S = playerAt(0, 0);
    S.u = 0;
    const almostExpired = Math.round((afterPass.comboRemaining - 0.2) / DT);
    for (let i = 0; i < almostExpired; i++) tracker.update(DT, S, []);
    expect(tracker.snapshot().multiplier).toBeCloseTo(1.5, 6);
    expect(tracker.snapshot().comboRemaining).toBeGreaterThan(0);
    for (let i = 0; i < Math.round(0.4 / DT); i++) tracker.update(DT, S, []);
    expect(tracker.snapshot().comboRemaining).toBe(0);
    expect(tracker.snapshot().multiplier).toBe(1);
    // Puncak multiplier run tetap tercatat untuk layar hasil.
    expect(tracker.snapshot().peakMultiplier).toBeCloseTo(1.5, 6);
  });

  it('skor memakai multiplier aktif', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 1 });
    runPass(tracker, car, 0.2); // ×1,5, skor 500
    const S = playerAt(0, 100);
    S.u = 30; // 108 km/jam
    for (let i = 0; i < 240; i++) tracker.update(DT, S, []);
    expect(tracker.snapshot().score).toBeCloseTo(500 + 22.4 * 1.5, 3);
  });
});

describe('traffic/runScore — tabrakan & akhir run', () => {
  it('senggolan mereset multiplier & kombo; kontak membatalkan kandidat near miss', () => {
    const tracker = new RunTracker();
    const car = makeCar({ id: 4 });
    runPass(tracker, car, 0.2);
    expect(tracker.snapshot().multiplier).toBeCloseTo(1.5, 6);

    tracker.recordCollision(false, 12, 4);
    const st = tracker.snapshot();
    expect(st.collisions).toBe(1);
    expect(st.lastType).toBe('scrape');
    expect(st.lastImpactKmh).toBe(12);
    expect(st.crashed).toBe(false);
    expect(st.multiplier).toBe(1);
    expect(st.comboRemaining).toBe(0);
    expect(st.peakMultiplier).toBeCloseTo(1.5, 6);

    // Tepat setelah kontak, masih dekat: kandidat near miss diblokir.
    const pW = MANIFEST['car.player'].size[0];
    const S = playerAt(0, 0);
    S.u = 10;
    car.d = pW * 0.5 + car.halfW + 0.2;
    car.s = 0;
    tracker.markContact(4);
    for (let i = 0; i < 60; i++) {
      S.z += 10 * DT;
      tracker.update(DT, S, [car]);
    }
    expect(tracker.snapshot().nearMisses).toBe(1);
  });

  it('crash keras mengakhiri run dan membekukan skor/jarak', () => {
    const tracker = new RunTracker();
    const S = playerAt(0, 0);
    S.u = 30;
    for (let i = 0; i < 120; i++) tracker.update(DT, S, []);
    const before = tracker.snapshot();
    expect(before.score).toBeGreaterThan(0);

    tracker.recordCollision(true, 55, 9);
    const crashedSnap = tracker.snapshot();
    expect(crashedSnap.crashed).toBe(true);
    expect(tracker.crashed).toBe(true);
    expect(crashedSnap.lastType).toBe('crash');
    expect(crashedSnap.lastImpactKmh).toBe(55);

    for (let i = 0; i < 240; i++) tracker.update(DT, S, []);
    const after = tracker.snapshot();
    expect(after.score).toBe(crashedSnap.score);
    expect(after.distanceM).toBe(crashedSnap.distanceM);
    // Kontak setelah crash tidak menambah statistik.
    tracker.recordCollision(false, 10, 2);
    expect(tracker.snapshot().collisions).toBe(crashedSnap.collisions);
  });

  it('reset mengosongkan seluruh status run', () => {
    const tracker = new RunTracker();
    runPass(tracker, makeCar({ id: 1 }), 0.2);
    tracker.recordCollision(true, 40, 1);
    tracker.reset();
    const st = tracker.snapshot();
    expect(st).toEqual(emptyRunStatus());
    expect(tracker.crashed).toBe(false);
  });
});
