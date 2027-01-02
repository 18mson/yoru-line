import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import { DEFAULT_TUNING, createState, stepCar, type CarState } from '../physics/car';
import { RoadSpline } from '../road/spline';
import {
  HARD_CRASH_KMH, TRAFFIC_MASS_KG, collideTraffic, obbGap, obbOverlap, playerObb, trafficObb,
  type Obb2D,
} from './collision';
import { collisionKindFor } from './collisionEvents';
import { LAMP_FRONT_LEFT, LAMP_REAR_LEFT, brokenLampCount } from './lampDamage';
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
    s: 50,
    d: 6.325,
    v: 0,
    targetSpeed: 25,
    blinker: 0,
    blinkerTimer: 0,
    laneChangeProgress: 0,
    laneChangeLength: 0,
    fromD: 6.325,
    toD: 6.325,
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

function finiteState(S: CarState): boolean {
  return [S.x, S.z, S.psi, S.u, S.v, S.r, S.rpm].every(Number.isFinite);
}

describe('traffic/collision — OBB SAT 2D', () => {
  it('kotak sejajar terpisah menghasilkan null; beririsan memberi normal + penetrasi', () => {
    const a: Obb2D = { x: 0, z: 0, halfW: 1, halfL: 2, yaw: 0 };
    const far: Obb2D = { x: 2.1, z: 0, halfW: 1, halfL: 2, yaw: 0 };
    expect(obbOverlap(a, far)).toBeNull();

    const b: Obb2D = { x: 1.5, z: 0, halfW: 1, halfL: 2, yaw: 0 };
    const hit = obbOverlap(a, b);
    expect(hit).not.toBeNull();
    expect(hit!.penetration).toBeCloseTo(0.5, 6);
    expect(hit!.nx).toBeCloseTo(1, 6);
    expect(hit!.nz).toBeCloseTo(0, 6);
    expect(hit!.contactX).toBeGreaterThan(0);
  });

  it('normal berbalik arah saat urutan OBB ditukar', () => {
    const a: Obb2D = { x: 0, z: 0, halfW: 1, halfL: 2, yaw: 0 };
    const b: Obb2D = { x: 1.5, z: 0.4, halfW: 1, halfL: 2, yaw: 0.2 };
    const ab = obbOverlap(a, b)!;
    const ba = obbOverlap(b, a)!;
    expect(ab).not.toBeNull();
    expect(ba).not.toBeNull();
    expect(ab.nx).toBeCloseTo(-ba.nx, 6);
    expect(ab.nz).toBeCloseTo(-ba.nz, 6);
    expect(ab.penetration).toBeCloseTo(ba.penetration, 6);
  });

  it('memperhitungkan yaw: dua mobil panjang menyilang 90° pada jarak yang sama', () => {
    const sideBySide: Obb2D = { x: 0, z: 0, halfW: 0.5, halfL: 3, yaw: 0 };
    const rotatedFar: Obb2D = { x: 3.9, z: 0, halfW: 0.5, halfL: 3, yaw: Math.PI / 2 };
    // Pada yaw 0 bentang X hanya 0,5; pada yaw 90° bentang X menjadi 3 sehingga total 3,5 < 3,9.
    expect(obbOverlap(sideBySide, rotatedFar)).toBeNull();

    const rotatedClose: Obb2D = { ...rotatedFar, x: 3.0 };
    const hit = obbOverlap(sideBySide, rotatedClose);
    expect(hit).not.toBeNull();
    expect(hit!.penetration).toBeGreaterThan(0.4);
  });

  it('obbGap: jarak Euclidean akurat (lateral, diagonal, sudut miring) dan 0 saat beririsan', () => {
    const a: Obb2D = { x: 0, z: 0, halfW: 1, halfL: 1, yaw: 0 };
    const side: Obb2D = { x: 0, z: 2.5, halfW: 1, halfL: 1, yaw: 0 };
    expect(obbGap(a, side)).toBeCloseTo(0.5, 6);
    const overlap: Obb2D = { x: 1.5, z: 0, halfW: 1, halfL: 1, yaw: 0 };
    expect(obbGap(a, overlap)).toBe(0);
    // Sudut ke sudut: gap SAT per sumbu = 1, tetapi jarak Euclidenya √2.
    const diag: Obb2D = { x: 3, z: 3, halfW: 1, halfL: 1, yaw: 0 };
    expect(obbGap(a, diag)).toBeCloseTo(Math.SQRT2, 6);
    // Dua kotak sejajar dengan yaw 0,3 rad, terpisah 0,25 m sepanjang sumbu lateralnya.
    const yaw = 0.3;
    const lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const aligned: Obb2D = { x: 0, z: 0, halfW: 1, halfL: 1, yaw };
    const shifted: Obb2D = { x: lx * 2.25, z: lz * 2.25, halfW: 1, halfL: 1, yaw };
    expect(obbGap(aligned, shifted)).toBeCloseTo(0.25, 6);
  });

  it('komponen transversal dari yaw memisahkan OBB yang bertumpuk di sumbu Z', () => {
    const a: Obb2D = { x: 0, z: 0, halfW: 1, halfL: 2, yaw: Math.PI / 4 };
    const b: Obb2D = { x: 0, z: 4.12, halfW: 1, halfL: 2, yaw: -Math.PI / 4 };
    // Tanpa yaw bentang Z masing-masing 2 sehingga total 4 < 4,12 (terpisah).
    const noYawA: Obb2D = { ...a, yaw: 0 };
    const noYawB: Obb2D = { ...b, yaw: 0 };
    expect(obbOverlap(noYawA, noYawB)).toBeNull();
    // Dengan yaw ±45° bentang Z tiap kotak menjadi 2,12 sehingga beririsan.
    expect(obbOverlap(a, b)).not.toBeNull();
  });
});

describe('traffic/collision — senggolan vs tabrakan keras', () => {
  it('senggolan samping (< 35 km/jam): dorong keluar, perlambat pemain, geser NPC, tidak keras', () => {
    const S = createState(6.325, 50, 0);
    S.u = 30;
    S.v = -2; // bergerak lateral ke -X menuju NPC
    S.gear = 5;
    const car = makeCar({ id: 7, modelId: 'car.sedan', d: 5.0, s: 50, v: 22 });

    const res = collideTraffic(S, [car], { playerS: 50 });

    expect(res.hit).toBe(true);
    expect(res.hard).toBe(false);
    expect(res.carId).toBe(7);
    expect(res.impactKmh).toBeCloseTo(7.2, 4);
    // Pemain terdorong menjauh (+X) dan melambat karena gesekan.
    expect(S.x).toBeGreaterThan(6.325);
    expect(S.u).toBeLessThan(30);
    // NPC terdorong ke -X dan mendapat sedikit momentum maju.
    expect(car.d).toBeLessThan(5.0);
    expect(car.v).toBeGreaterThan(22);
    expect(finiteState(S)).toBe(true);

    // Setelah satu langkah, kedua OBB sudah terpisah.
    expect(obbOverlap(playerObb(S), trafficObb(car))?.penetration ?? 0).toBeLessThan(1e-6);
  });

  it('ambang 35 km/jam: 30 km/jam senggol, 40 km/jam akhir run', () => {
    // Overlap tipis di sumbu Z (0,05 m) agar normal kontak sejajar lajur.
    const playerL = MANIFEST['car.player'].size[2];
    const npcL = MANIFEST['car.sedan'].size[2];
    const npcS = 50 + (playerL + npcL) * 0.5 - 0.05;
    const base = makeCar({ modelId: 'car.sedan', d: 6.325, s: npcS, v: 3.8889 });

    const soft = createState(6.325, 50, 0);
    soft.u = 3.8889 + 30 / 3.6;
    const rSoft = collideTraffic(soft, [{ ...base }], { playerS: 50 });
    expect(rSoft.hit).toBe(true);
    expect(rSoft.impactKmh).toBeCloseTo(30, 3);
    expect(rSoft.hard).toBe(false);
    expect(rSoft.impactKmh).toBeLessThan(HARD_CRASH_KMH);

    const hard = createState(6.325, 50, 0);
    hard.u = 3.8889 + 40 / 3.6;
    const carHard = { ...base };
    const rHard = collideTraffic(hard, [carHard], { playerS: 50 });
    expect(rHard.hit).toBe(true);
    expect(rHard.impactKmh).toBeCloseTo(40, 3);
    expect(rHard.hard).toBe(true);
    // Pemain kehilangan laju, NPC terdorong lebih cepat; posisi terpisah.
    expect(hard.u).toBeLessThan(40 / 3.6 + 3.8889);
    expect(carHard.v).toBeGreaterThan(3.8889);
    expect(finiteState(hard)).toBe(true);
    expect(obbOverlap(playerObb(hard), trafficObb(carHard))?.penetration ?? 0).toBeLessThan(1e-6);
  });

  it('kontak tabrakan membawa titik, normal dorong, impact & geser untuk scrape/hit/crash', () => {
    const playerL = MANIFEST['car.player'].size[2];
    const sedanL = MANIFEST['car.sedan'].size[2];
    const overlapS = (s: number) => s + (playerL + sedanL) * 0.5 - 0.05;
    const base = makeCar({ modelId: 'car.sedan', d: 6.325, s: overlapS(50), v: 10 });

    const run = (relKmh: number, lateralMs: number) => {
      const S = createState(6.325, 50, 0);
      S.u = 10 + relKmh / 3.6;
      S.v = lateralMs;
      const car = { ...base };
      return collideTraffic(S, [car], { playerS: 50 });
    };

    const soft = run(2, 5);
    expect(soft.contacts).toHaveLength(1);
    const scrape = soft.contacts[0];
    expect(scrape.carId).toBe(1);
    expect(scrape.impactKmh).toBeCloseTo(2, 3);
    expect(scrape.slideKmh).toBeCloseTo(5 * 3.6, 3);
    expect(scrape.nx).toBeCloseTo(0, 6);
    expect(scrape.nz).toBeCloseTo(-1, 6); // mendorong pemain menjauh (mundur)
    expect(scrape.hard).toBe(false);
    expect(collisionKindFor(scrape.impactKmh)).toBe('scrape');
    expect(Number.isFinite(scrape.x) && Number.isFinite(scrape.z)).toBe(true);
    expect(scrape.z).toBeGreaterThan(50);

    const mid = run(20, 0);
    expect(mid.contacts).toHaveLength(1);
    expect(mid.contacts[0].hard).toBe(false);
    expect(collisionKindFor(mid.contacts[0].impactKmh)).toBe('hit');
    expect(mid.contacts[0].slideKmh).toBeLessThan(1);

    const hard = run(45, 0);
    expect(hard.contacts).toHaveLength(1);
    expect(hard.contacts[0].hard).toBe(true);
    expect(collisionKindFor(hard.contacts[0].impactKmh)).toBe('crash');
  });

  it('hit >= ambang 8 km/jam membuat NPC terpental (wreck) dengan dorongan lateral & putaran', () => {
    const S = createState(6.325, 51.2, 0);
    S.u = 20;
    S.v = -4; // 14.4 km/jam ke arah NPC di d=5.0
    S.gear = 4;
    const car = makeCar({ id: 21, d: 5.0, s: 50.5, v: 22 });
    const res = collideTraffic(S, [car], { playerS: 51.2 });

    expect(res.hit).toBe(true);
    expect(res.impactKmh).toBeGreaterThanOrEqual(8);
    expect(car.wrecked).toBe(true);
    expect(car.wreckVd).toBeLessThan(0); // terdorong ke -d (menjauhi pemain di +X)
    expect(Number.isFinite(car.wreckYawRate)).toBe(true);
    expect(Math.abs(car.wreckYawRate)).toBeGreaterThan(0);
    expect(Number.isFinite(car.wreckYaw)).toBe(true);
    expect(trafficObb(car).yaw).toBeCloseTo(car.wreckYaw, 9);
    // Fase 6.6: benturan >= 8 km/jam memecahkan satu lampu di sisi kontak (pemain di kiri NPC).
    expect(brokenLampCount(car.lampBroken)).toBe(1);
    expect(car.lampBroken & (LAMP_FRONT_LEFT | LAMP_REAR_LEFT)).not.toBe(0);
    // Penyok bodi NPC tercatat di sisi kontak, mengarah ke dalam bodi (menjauhi pemain).
    expect(car.dents).toHaveLength(1);
    expect(car.dents[0].depth).toBeGreaterThan(0);
    expect(car.dents[0].nx).toBeLessThan(0);
    expect(car.dents[0].nz).toBeCloseTo(0, 6);

    // Toggle wreck dimatikan: NPC tetap solid tetapi tidak terpental/berputar.
    const S2 = createState(6.325, 51.2, 0);
    S2.u = 20;
    S2.v = -4;
    S2.gear = 4;
    const car2 = makeCar({ id: 22, d: 5.0, s: 50.5, v: 22 });
    collideTraffic(S2, [car2], { playerS: 51.2, wreckEnabled: false });
    expect(car2.wrecked).toBe(false);
    expect(car2.wreckVd).toBe(0);
    expect(car2.wreckYawRate).toBe(0);
    expect(brokenLampCount(car2.lampBroken)).toBe(1);
    expect(car2.dents).toHaveLength(1);

    // Toggle kerusakan (Fase 6.6) dimatikan: lampu & bodi NPC tidak rusak.
    const S3 = createState(6.325, 51.2, 0);
    S3.u = 20;
    S3.v = -4;
    S3.gear = 4;
    const car3 = makeCar({ id: 24, d: 5.0, s: 50.5, v: 22 });
    collideTraffic(S3, [car3], { playerS: 51.2, damageEnabled: false });
    expect(car3.wrecked).toBe(true);
    expect(car3.lampBroken).toBe(0);
    expect(car3.dents).toHaveLength(0);
  });

  it('senggolan < 8 km/jam tidak membuat NPC terpental', () => {
    const S = createState(6.325, 50, 0);
    S.u = 25;
    S.v = -2; // 7.2 km/jam
    S.gear = 5;
    const car = makeCar({ id: 23, d: 5.0, s: 50, v: 22 });
    const res = collideTraffic(S, [car], { playerS: 50 });
    expect(res.impactKmh).toBeLessThan(8);
    expect(car.wrecked).toBe(false);
    expect(car.wreckVd).toBe(0);
    expect(car.wreckYawRate).toBe(0);
    expect(car.lampBroken).toBe(0);
    expect(car.dents).toHaveLength(0);
  });

  it('trafficObb memakai yaw wreck untuk searah, lawan arah, dan spline', () => {
    const normal = makeCar({ dir: 1 });
    expect(trafficObb(normal).yaw).toBeCloseTo(0, 9);
    expect(trafficObb(makeCar({ dir: -1 })).yaw).toBeCloseTo(Math.PI, 9);

    const wrecked = makeCar({ dir: 1, wrecked: true, wreckYaw: 0.4 });
    expect(trafficObb(wrecked).yaw).toBeCloseTo(0.4, 9);
    const opp = makeCar({ dir: -1, wrecked: true, wreckYaw: 0.4 });
    expect(trafficObb(opp).yaw).toBeCloseTo(Math.PI + 0.4, 9);
    // Offset diabaikan bila NPC tidak terpental.
    expect(trafficObb(makeCar({ dir: 1, wrecked: false, wreckYaw: 0.4 })).yaw).toBeCloseTo(0, 9);

    const spline = new RoadSpline({ seed: 2026, straightOnly: false, elevation: false, initialChunks: 8 });
    const sp = spline.sampleAt(300);
    const spCar = makeCar({ s: 300, d: 6, v: 0, wrecked: true, wreckYaw: 0.4 });
    const obb = trafficObb(spCar, spline);
    expect(obb.yaw).toBeCloseTo(sp.yaw + 0.4, 6);
    expect(obb.x).toBeCloseTo(sp.x + 6 * sp.nx, 6);
    expect(obb.z).toBeCloseTo(sp.z + 6 * sp.nz, 6);
  });

  it('adu banteng lawan arah memicu keras dan membalik laju pemain', () => {
    const playerL = MANIFEST['car.player'].size[2];
    const coupeL = MANIFEST['car.coupe'].size[2];
    const S = createState(6.325, 50, 0);
    S.u = 15;
    S.gear = 4;
    const oncoming = makeCar({
      id: 9, dir: -1, modelId: 'car.coupe', d: 6.325,
      s: 50 + (playerL + coupeL) * 0.5 - 0.05, v: -15,
    });
    const res = collideTraffic(S, [oncoming], { playerS: 50 });

    expect(res.hit).toBe(true);
    expect(res.hard).toBe(true);
    expect(res.carId).toBe(9);
    expect(res.impactKmh).toBeGreaterThan(HARD_CRASH_KMH);
    expect(S.u).toBeLessThan(15);
    expect(oncoming.v).toBeGreaterThan(-15); // laju lawan arah berkurang (mendekati 0)
    expect(oncoming.v).toBeLessThanOrEqual(0);
    expect(finiteState(S)).toBe(true);
  });

  it('pembagian dorongan mengikuti massa relatif: NPC lebih berat bergeser lebih sedikit', () => {
    // Penetrasi lateral sama (0,4 m) untuk kedua model agar perbandingan adil.
    const playerHalfW = MANIFEST['car.player'].size[0] * 0.5;
    const lightD = 6.325 - (playerHalfW + MANIFEST['car.compact'].size[0] * 0.5 - 0.4);
    const light = createState(6.325, 50, 0);
    light.u = 20; light.v = -2;
    const lightCar = makeCar({ modelId: 'car.compact', d: lightD, s: 50, v: 20 });
    collideTraffic(light, [lightCar], { playerS: 50 });

    const heavy = createState(6.325, 50, 0);
    heavy.u = 20; heavy.v = -2;
    const heavyD = 6.325 - (playerHalfW + MANIFEST['car.pickup'].size[0] * 0.5 - 0.4);
    const heavyCar = makeCar({ modelId: 'car.pickup', d: heavyD, s: 50, v: 20 });
    collideTraffic(heavy, [heavyCar], { playerS: 50 });

    const lightShift = Math.abs(lightCar.d - lightD);
    const heavyShift = Math.abs(heavyCar.d - heavyD);
    expect(TRAFFIC_MASS_KG['car.pickup']).toBeGreaterThan(TRAFFIC_MASS_KG['car.compact']);
    expect(heavyShift).toBeGreaterThan(0);
    expect(heavyShift).toBeLessThan(lightShift);
    // Pemain (massa tetap) terdorong lebih jauh saat menabrak NPC yang lebih berat.
    expect(heavy.x - 6.325).toBeGreaterThan(light.x - 6.325);
  });

  it('tabrakan di tikungan memakai orientasi & posisi spline', () => {
    const spline = new RoadSpline({ seed: 2026, straightOnly: false, elevation: false, initialChunks: 8 });
    let s = 300;
    while (s < 1900 && Math.abs(Math.sin(spline.sampleAt(s).yaw)) < 0.08) s += 10;
    const sp = spline.sampleAt(s);
    expect(Math.abs(Math.sin(sp.yaw))).toBeGreaterThan(0.08);

    const d = 6.0;
    const car = makeCar({ id: 5, modelId: 'car.sedan', dir: 1, s, d, v: 0 });
    const obb = trafficObb(car, spline);
    expect(obb.x).toBeCloseTo(sp.x + d * sp.nx, 6);
    expect(obb.z).toBeCloseTo(sp.z + d * sp.nz, 6);
    expect(obb.yaw).toBeCloseTo(sp.yaw, 6);

    // Pemain di depan NPC sepanjang tangent, sejajar jalan dan beririsan ringan.
    const S = createState(obb.x + sp.tx * 0.8, obb.z + sp.tz * 0.8, sp.yaw);
    S.u = 0;
    const res = collideTraffic(S, [car], { playerS: s, spline });
    expect(res.hit).toBe(true);
    expect(finiteState(S)).toBe(true);
    expect(obbOverlap(playerObb(S), trafficObb(car, spline))?.penetration ?? 0).toBeLessThan(1e-4);
  });

  it('menyeruduk samping NPC terus-menerus tidak pernah menembus ke sisi lain', () => {
    const S = createState(6.325, 50, 0);
    S.u = 25;
    S.v = 6; // meluncur ke samping menuju NPC
    S.gear = 5;
    const car = makeCar({ id: 12, modelId: 'car.sedan', d: 8.6, s: 50, v: 25 });
    const startGapSign = Math.sign(S.x - car.d);
    expect(startGapSign).toBeLessThan(0);

    for (let i = 0; i < 480; i++) {
      stepCar(S, DT, { thr: 0.5, brk: 0, steer: 0, hand: 0 }, DEFAULT_TUNING);
      car.s += car.v * DT;
      collideTraffic(S, [car], { playerS: S.z });
      // Setiap langkah OBB harus sudah terpisah dan pemain tetap di sisi semula.
      expect(obbOverlap(playerObb(S), trafficObb(car))?.penetration ?? 0).toBeLessThan(1e-6);
      expect(S.x).toBeLessThan(car.d);
      if (!finiteState(S)) throw new Error(`NaN pada langkah ${i}`);
    }
  });

  it('broad-phase melewati NPC yang jauh (> 12 m) dan loop 240 Hz tetap stabil', () => {
    const S = createState(6.325, 50, 0);
    S.u = 30; S.v = -2;
    const farCar = makeCar({ id: 3, d: 5.0, s: 100, v: 20 });
    const farRes = collideTraffic(S, [farCar], { playerS: 50 });
    expect(farRes.hit).toBe(false);
    expect(farRes.carId).toBeNull();
    expect(S.x).toBe(6.325);
    expect(S.u).toBe(30);

    const S2 = createState(6.325, 50, 0);
    S2.u = 30; S2.v = -2; S2.gear = 5;
    const nearCar = makeCar({ id: 4, d: 5.0, s: 50, v: 22 });
    let hits = 0;
    for (let i = 0; i < 240; i++) {
      stepCar(S2, DT, { thr: 0, brk: 0, steer: 0, hand: 0 }, DEFAULT_TUNING);
      nearCar.s += nearCar.v * DT;
      const r = collideTraffic(S2, [nearCar], { playerS: S2.z });
      if (r.hit) hits++;
      if (!finiteState(S2)) throw new Error(`NaN pada langkah ${i}`);
    }
    expect(finiteState(S2)).toBe(true);
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(240);
    expect(obbOverlap(playerObb(S2), trafficObb(nearCar))?.penetration ?? 0).toBeLessThan(1e-6);
  });
});
