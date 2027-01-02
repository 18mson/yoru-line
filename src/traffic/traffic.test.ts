import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import { OUTER_BARRIER_X } from '../road/slice500';
import { BLINKER_PERIOD_S, BLINKER_TIME_S, blinkerOnAt } from './blinker';
import { obbOverlap, trafficObb } from './collision';
import {
  TRAFFIC_MODEL_IDS, TRAFFIC_PACK_STRIDE, TRAFFIC_ZONE, TrafficManager, WRECK_BRAKE_DECEL,
  WRECK_LATERAL_DECEL, extrapolateTrafficCars, laneCenterD, packTrafficCars, stepWreckCar,
  trafficLateralHalf, unpackTrafficCars, type TrafficCar,
} from './traffic';

const [PLAYER_W, , PLAYER_L] = MANIFEST['car.player'].size;

/** Jarak bersih pemain–NPC pada koridor lateral yang sama; Infinity bila tidak sejajar. */
function playerGap(c: TrafficCar, playerS: number, playerD: number): number {
  const lat = Math.abs(c.d - playerD) - (c.halfW + PLAYER_W * 0.5);
  if (lat >= 0) return Infinity;
  const lon = Math.abs(c.s - playerS) - (c.halfL + PLAYER_L * 0.5);
  return Math.max(lon, 0);
}

function minPlayerGap(tm: TrafficManager, playerS: number, playerD: number): number {
  let best = Infinity;
  for (const c of tm.cars) best = Math.min(best, playerGap(c, playerS, playerD));
  return best;
}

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
    expect(follower.blinkerTimer).toBeCloseTo(BLINKER_TIME_S - 0.05, 6);
    expect(BLINKER_TIME_S).toBeGreaterThanOrEqual(1.0);

    // Selama fase sein (26 langkah lagi = total 1,35 dtk) mobil belum bergeser sama sekali.
    for (let k = 0; k < 26; k++) {
      tm.update(0.05, 0, laneCenterD(1, 2), 20);
      expect(follower.d).toBeCloseTo(laneCenterD(1, 0), 6);
      expect(follower.blinker).not.toBe(0);
    }

    // Setelah sein selesai (1,4 dtk), baru mulai bergeser; sein tetap menyala selama pindah.
    for (let k = 0; k < 10; k++) {
      tm.update(0.05, 0, laneCenterD(1, 2), 20);
      expect(follower.blinker).not.toBe(0);
    }
    expect(follower.d).toBeGreaterThan(laneCenterD(1, 0) + 0.5);

    // Setelah selesai pindah lajur baru sein mati
    for (let k = 0; k < 40; k++) tm.update(0.05, 0, laneCenterD(1, 2), 20);
    expect(follower.lane).toBe(1);
    expect(follower.blinker).toBe(0);
  });

  it('sein NPC berkedip minimal 2 kali sebelum bergeser untuk semua fase waktu', () => {
    // 2 kedip penuh butuh 4/3 dtk; BLINKER_TIME_S = 1,4 dtk aman di fase global mana pun.
    expect(BLINKER_TIME_S).toBeGreaterThanOrEqual(BLINKER_PERIOD_S * 2);
    for (let phase = 0; phase < BLINKER_PERIOD_S; phase += BLINKER_PERIOD_S / 12) {
      let flashes = 0;
      let prev = false;
      for (let t = 0; t < BLINKER_TIME_S - 1e-9; t += 1 / 240) {
        const on = blinkerOnAt(phase + t);
        if (on && !prev) flashes++;
        prev = on;
      }
      expect(flashes).toBeGreaterThanOrEqual(2);
    }

    // Simulasi nyata: hitung tepi naik sein selama fase sein sebelum d mulai bergeser.
    const tm = new TrafficManager({ seed: 1, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.lane = 1; c.targetLane = 1; c.d = laneCenterD(1, 1); c.fromD = c.d; c.toD = c.d;
    c.s = 100; c.v = 25; c.targetSpeed = 25;
    const playerS = 160;
    const playerD = laneCenterD(1, 1);
    const dt = 1 / 120;
    let signalStart = -1;
    let moveStart = -1;
    let flashes = 0;
    let prevOn = false;
    for (let step = 0; step < 600 && moveStart < 0; step++) {
      tm.update(dt, playerS, playerD, 0);
      const t = step * dt;
      if (signalStart < 0 && c.blinker !== 0) signalStart = t;
      if (signalStart >= 0 && moveStart < 0) {
        const on = c.blinker !== 0 && blinkerOnAt(t);
        if (on && !prevOn) flashes++;
        prevOn = on;
      }
      if (Math.abs(c.d - laneCenterD(1, 1)) > 1e-4) moveStart = t;
    }
    expect(signalStart).toBeGreaterThanOrEqual(0);
    expect(moveStart).toBeGreaterThanOrEqual(0);
    expect(moveStart - signalStart).toBeGreaterThanOrEqual(1.0);
    expect(flashes).toBeGreaterThanOrEqual(2);
  });

  it('celah lajur tujuan diperiksa ulang tepat sebelum bergeser; batal jika tertutup', () => {
    const tm = new TrafficManager({ seed: 2, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.lane = 0; c.targetLane = 1;
    c.d = laneCenterD(1, 0); c.fromD = c.d; c.toD = laneCenterD(1, 1);
    c.blinker = 1; c.blinkerTimer = 0.05; c.laneChangeProgress = 0;
    c.s = 100; c.v = 25; c.targetSpeed = 25;
    const playerS = 130;
    // Awalnya pemain di lajur 0 (bukan tujuan), lalu masuk ke lajur tujuan tepat sebelum bergeser.
    tm.update(0.05, playerS, laneCenterD(1, 0), 0);
    const playerD = laneCenterD(1, 1);
    expect(c.blinkerTimer).toBe(0);
    expect(c.blinker).toBe(1);
    expect(c.d).toBeCloseTo(laneCenterD(1, 0), 9);

    // Pada langkah pertama yang akan menggeser, pemain menghalangi lajur tujuan → batal total.
    tm.update(0.05, playerS, playerD, 0);
    expect(c.targetLane).toBe(0);
    expect(c.lane).toBe(0);
    expect(c.blinker).toBe(0);
    expect(c.laneChangeProgress).toBe(0);
    expect(c.d).toBeCloseTo(laneCenterD(1, 0), 9);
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

  it('pack/unpack state traffic bolak-balik dan memakai ulang objek tujuan', () => {
    const tm = new TrafficManager({ seed: 77, sameDirCount: 5, oppDirCount: 2 }, 40);
    tm.cars[0].braking = true;
    tm.cars[1].blinker = -1;
    tm.cars[2].laneChangeProgress = 0.4;
    tm.cars[3].wrecked = true;
    tm.cars[3].wreckVd = -1.5;
    tm.cars[3].wreckYaw = 0.7;
    tm.cars[3].wreckYawRate = 2.1;
    tm.cars[3].lampBroken = 9;
    tm.cars[3].dents = [
      { x: 0.82, y: 0.55, z: -1.4, nx: -1, ny: 0, nz: 0.2, radius: 0.62, depth: 0.11 },
    ];
    const buf = packTrafficCars(tm.cars);
    expect(buf.length).toBe(tm.cars.length * TRAFFIC_PACK_STRIDE);

    const out: TrafficCar[] = [];
    unpackTrafficCars(buf, out);
    expect(out).toEqual(tm.cars);

    const first = out[0];
    const tm2 = new TrafficManager({ seed: 77, sameDirCount: 3, oppDirCount: 1 }, 40);
    const buf2 = packTrafficCars(tm2.cars);
    unpackTrafficCars(buf2, out);
    expect(out.length).toBe(tm2.cars.length);
    expect(out[0]).toBe(first);
    expect(out).toEqual(tm2.cars);
  });

  it('ekstrapolasi traffic ke waktu render menggeser s sesuai arah & kecepatan, objek dipakai ulang', () => {
    const tm = new TrafficManager({ seed: 11, sameDirCount: 2, oppDirCount: 1 }, 40);
    const same = tm.cars[0];
    const opp = tm.cars.find((c) => c.dir === -1)!;
    same.s = 100; same.v = 25; same.braking = true;
    opp.s = 200; opp.v = -20; opp.blinker = 1;

    const out: TrafficCar[] = [];
    extrapolateTrafficCars(tm.cars, out, 0.012);
    expect(out.length).toBe(tm.cars.length);
    expect(out[0].s).toBeCloseTo(100 + 25 * 0.012, 9);
    expect(out[0].braking).toBe(true);
    expect(out[0].d).toBe(same.d);
    const oppOut = out.find((c) => c.id === opp.id)!;
    expect(oppOut.s).toBeCloseTo(200 - 20 * 0.012, 9);
    expect(oppOut.blinker).toBe(1);

    const first = out[0];
    extrapolateTrafficCars(tm.cars, out, 0.016);
    expect(out[0]).toBe(first);
    expect(out[0].s).toBeCloseTo(100 + 25 * 0.016, 9);

    extrapolateTrafficCars([], out, 0.016);
    expect(out.length).toBe(0);
  });

  it('ekstrapolasi state wreck menggeser d, yaw, dan mempertahankan bidang lain', () => {
    const tm = new TrafficManager({ seed: 13, sameDirCount: 1, oppDirCount: 0 }, 40);
    const c = tm.cars[0];
    c.s = 100;
    c.d = 6.325;
    c.v = 10;
    c.wrecked = true;
    c.wreckVd = 2;
    c.wreckYaw = 0.3;
    c.wreckYawRate = 1.5;
    const out: TrafficCar[] = [];
    extrapolateTrafficCars(tm.cars, out, 0.05);
    expect(out[0].s).toBeCloseTo(100.5, 9);
    expect(out[0].d).toBeCloseTo(6.425, 9);
    expect(out[0].wrecked).toBe(true);
    expect(out[0].wreckVd).toBe(2);
    expect(out[0].wreckYaw).toBeCloseTo(0.375, 9);
    expect(out[0].wreckYawRate).toBe(1.5);
    expect(out[0].lampBroken).toBe(0);
  });

  it('stepWreckCar: meluncur lateral, berputar, mengerem lalu berhenti; yaw/offset & batas jalan', () => {
    const tm = new TrafficManager({ seed: 1, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.s = 100;
    c.d = laneCenterD(1, 1);
    c.v = 20;
    c.targetSpeed = 20;
    c.wrecked = true;
    c.wreckVd = 4;
    c.wreckYaw = 0.1;
    c.wreckYawRate = 2;

    stepWreckCar(c, 0.1);
    expect(c.v).toBeCloseTo(20 - WRECK_BRAKE_DECEL * 0.1, 6);
    expect(c.wreckVd).toBeCloseTo(4 - WRECK_LATERAL_DECEL * 0.1, 6);
    expect(c.d).toBeGreaterThan(laneCenterD(1, 1));
    expect(c.wreckYaw).toBeGreaterThan(0.25);
    expect(Math.abs(c.wreckYawRate)).toBeLessThan(2);
    expect(c.braking).toBe(true);
    expect(c.blinker).toBe(0);
    expect(c.fromD).toBeCloseTo(c.d, 9);

    for (let i = 0; i < 100; i++) stepWreckCar(c, 0.1);
    expect(c.v).toBe(0);
    expect(c.wreckVd).toBe(0);
    expect(Math.abs(c.wreckYawRate)).toBeLessThan(0.01);
    expect(c.braking).toBe(false);

    // Terdorong ke pembatas luar: dijepit dan memantul pelan ke dalam.
    const edge = tm.cars[0];
    edge.d = OUTER_BARRIER_X - edge.halfW - 0.1;
    edge.v = 0;
    edge.wrecked = true;
    edge.wreckYaw = 0;
    edge.wreckYawRate = 0;
    edge.wreckVd = 5;
    stepWreckCar(edge, 0.1);
    expect(edge.d).toBeLessThanOrEqual(OUTER_BARRIER_X - edge.halfW - 0.04);
    expect(edge.wreckVd).toBeLessThan(0);
    expect(trafficLateralHalf(edge)).toBeCloseTo(edge.halfW, 6);
  });

  it('TrafficManager: NPC wreck mengerem/menghindar sendiri dan toggle memulihkan AI', () => {
    const tm = new TrafficManager({ seed: 4, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.s = 100;
    c.d = laneCenterD(1, 1);
    c.fromD = c.d;
    c.toD = c.d;
    c.v = 20;
    c.targetSpeed = 25;
    c.wrecked = true;
    c.wreckVd = 2;
    c.wreckYawRate = 1.5;

    tm.update(0.05, 0, laneCenterD(1, 2), 0);
    expect(c.wrecked).toBe(true);
    expect(c.wreckVd).toBeLessThan(2);
    expect(c.d).toBeGreaterThan(laneCenterD(1, 1));
    expect(c.wreckYawRate).toBeLessThan(1.5);

    tm.wreckEnabled = false;
    tm.update(0.05, 0, laneCenterD(1, 2), 0);
    expect(c.wrecked).toBe(false);
    expect(c.wreckVd).toBe(0);
    expect(c.wreckYaw).toBe(0);
    expect(c.wreckYawRate).toBe(0);
  });

  it('NPC menghindari mobil wreck di lajurnya: mengerem, pindah lajur, tanpa tumpang tindih', () => {
    const tm = new TrafficManager({ seed: 21, sameDirCount: 2, oppDirCount: 0 }, 0);
    const [wreck, follower] = tm.cars;
    for (const car of [wreck, follower]) {
      car.lane = 1;
      car.targetLane = 1;
      car.d = laneCenterD(1, 1);
      car.fromD = car.d;
      car.toD = car.d;
    }
    wreck.s = 120;
    wreck.v = 0;
    wreck.targetSpeed = 0;
    wreck.wrecked = true;
    wreck.wreckYaw = 0.25;
    follower.s = 80;
    follower.v = 28;
    follower.targetSpeed = 28;

    const playerS = 0;
    const playerD = laneCenterD(1, 2);
    let braked = false;
    let switched = false;
    let overlapped = false;
    for (let i = 0; i < 240; i++) {
      tm.update(0.05, playerS, playerD, 0);
      if (follower.braking) braked = true;
      if (follower.lane !== 1) switched = true;
      if (obbOverlap(trafficObb(follower), trafficObb(wreck))) overlapped = true;
      expect(wreck.wrecked).toBe(true);
    }
    expect(braked).toBe(true);
    expect(switched).toBe(true);
    expect(overlapped).toBe(false);
  });

  it('NPC menghindari pemain yang berhenti: melambat, menyalakan sein dulu, lalu pindah lajur tanpa menabrak', () => {
    const tm = new TrafficManager({ seed: 1, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.lane = 1; c.targetLane = 1; c.d = laneCenterD(1, 1); c.fromD = c.d; c.toD = c.d;
    c.s = 100; c.v = 25; c.targetSpeed = 25;
    const playerS = 160;
    const playerD = laneCenterD(1, 1);
    let minGap = Infinity;
    let brakeStep = -1;
    let blinkStep = -1;
    let moveStep = -1;
    for (let step = 0; step < 200; step++) {
      tm.update(0.05, playerS, playerD, 0);
      minGap = Math.min(minGap, minPlayerGap(tm, playerS, playerD));
      if (brakeStep < 0 && c.braking) brakeStep = step;
      if (blinkStep < 0 && c.blinker !== 0) blinkStep = step;
      if (moveStep < 0 && Math.abs(c.d - laneCenterD(1, 1)) > 0.05) moveStep = step;
    }
    expect(minGap).toBeGreaterThan(1);
    expect(brakeStep).toBeGreaterThanOrEqual(0);
    expect(blinkStep).toBeGreaterThanOrEqual(0);
    expect(brakeStep).toBeLessThanOrEqual(blinkStep);
    // Sein menyala ±1,1 dtk sebelum mulai bergeser lateral.
    expect(moveStep - blinkStep).toBeGreaterThan(18);
    expect(c.lane).not.toBe(1);
    expect(c.s).toBeGreaterThan(playerS);
  });

  it('pemain berhenti mendadak: NPC mengerem keras dan/atau menghindar tanpa menabrak', () => {
    const tm = new TrafficManager({ seed: 5, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.lane = 1; c.targetLane = 1; c.d = laneCenterD(1, 1); c.fromD = c.d; c.toD = c.d;
    c.s = 100; c.v = 25; c.targetSpeed = 25;
    let playerS = 100 + 40 + c.halfL + PLAYER_L * 0.5;
    const playerD = laneCenterD(1, 1);
    let minGap = Infinity;
    let brakingSteps = 0;
    let maxDecel = 0;
    for (let step = 0; step < 240; step++) {
      const playerV = step < 40 ? 25 : 0;
      playerS += playerV * 0.05;
      const before = c.v;
      tm.update(0.05, playerS, playerD, playerV);
      minGap = Math.min(minGap, playerGap(c, playerS, playerD));
      if (c.braking) brakingSteps++;
      maxDecel = Math.max(maxDecel, (before - c.v) / 0.05);
    }
    expect(minGap).toBeGreaterThan(2);
    expect(brakingSteps).toBeGreaterThan(5);
    expect(maxDecel).toBeGreaterThan(4);
  });

  it('NPC terjepit di belakang pemain yang berhenti 2 m di depan: mundur dulu menjauh lalu berhenti aman', () => {
    const tm = new TrafficManager({ seed: 3, sameDirCount: 3, oppDirCount: 0 }, 0);
    const [moving, left, right] = tm.cars;
    for (const [car, lane, s] of [[left, 0, 96], [right, 2, 96], [moving, 1, 100]] as const) {
      car.lane = lane; car.targetLane = lane;
      car.d = laneCenterD(1, lane); car.fromD = car.d; car.toD = car.d;
      car.s = s; car.v = 0; car.targetSpeed = 0;
    }
    const playerS = 100 + PLAYER_L * 0.5 + 2 + moving.halfL;
    const playerD = laneCenterD(1, 1);
    const startGap = playerGap(moving, playerS, playerD);
    expect(startGap).toBeCloseTo(2, 5);
    let sawReverse = false;
    let minGap = Infinity;
    let maxGap = 0;
    for (let step = 0; step < 140; step++) {
      tm.update(0.05, playerS, playerD, 0);
      const gap = playerGap(moving, playerS, playerD);
      minGap = Math.min(minGap, gap);
      maxGap = Math.max(maxGap, gap);
      if (moving.v < -0.1) sawReverse = true;
    }
    expect(sawReverse).toBe(true);
    expect(minGap).toBeGreaterThanOrEqual(1.9);
    expect(maxGap).toBeGreaterThan(startGap + 3);
    expect(moving.s).toBeLessThan(100);
  });

  it('NPC tidak memulai pindah lajur ke lajur pemain diam ~20 m di depan walau tertahan leader', () => {
    const tm = new TrafficManager({ seed: 1, sameDirCount: 2, oppDirCount: 0 }, 0);
    const [car, leader] = tm.cars;
    const playerS = 200;
    const playerD = laneCenterD(1, 1);
    // Mobil di lajur tepi 0, pemain diam di lajur tengah 1 sekitar 20 m di depan,
    // leader berhenti di lajur 0 memaksa keinginan menyalip.
    for (const c of [car, leader]) {
      c.lane = 0; c.targetLane = 0;
      c.d = laneCenterD(1, 0); c.fromD = c.d; c.toD = c.d;
    }
    car.s = playerS - 20; car.v = 0; car.targetSpeed = 25;
    leader.s = car.s + car.halfL + leader.halfL + 7; leader.v = 0; leader.targetSpeed = 0;

    let minGap = Infinity;
    let enteredPlayerLane = false;
    for (let step = 0; step < 200; step++) {
      tm.update(0.05, playerS, playerD, 0);
      minGap = Math.min(minGap, minPlayerGap(tm, playerS, playerD));
      if (car.lane === 1 || car.targetLane === 1) enteredPlayerLane = true;
    }
    expect(enteredPlayerLane).toBe(false);
    expect(car.lane).toBe(0);
    expect(car.targetLane).toBe(0);
    expect(minGap).toBeGreaterThan(1);
  });

  it('pemain diam tidak pernah ditabrak NPC di beberapa seed (5 × 60 dtk)', () => {
    for (const seed of [2026, 99, 7, 123, 555]) {
      const tm = new TrafficManager({ seed, sameDirCount: 14, oppDirCount: 4 }, 40);
      const playerS = 40;
      const playerD = laneCenterD(1, 1);
      let minGap = Infinity;
      for (let step = 0; step < 1200; step++) {
        tm.update(0.05, playerS, playerD, 0);
        assertNoOverlap(tm);
        minGap = Math.min(minGap, minPlayerGap(tm, playerS, playerD));
      }
      expect(minGap).toBeGreaterThan(1);
    }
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
