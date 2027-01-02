import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import { createState } from '../physics/car';
import { RoadSpline } from '../road/spline';
import { obbGap, obbOverlap, playerObb, trafficObb } from './collision';
import {
  LANE_KINEMATICS,
  computeTrafficPose,
  laneChangeLengthFor,
  laneKinematicsFor,
  maxBodyRollRad,
  quinticLane,
  quinticLaneCurvature,
  quinticLaneSlope,
  wheelbaseFor,
} from './laneKinematics';
import { RunTracker } from './runScore';
import type { TrafficCar } from './traffic';
import { TrafficManager, laneCenterD } from './traffic';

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

function activeLaneCar(over: Partial<TrafficCar> = {}): TrafficCar {
  const delta = (over.toD ?? 3.5) - (over.fromD ?? 0);
  return makeCar({
    s: 100,
    v: 20,
    fromD: 0,
    toD: 3.5,
    laneChangeProgress: 0.25,
    laneChangeLength: 40,
    d: delta * 0 + 0, // pusat dihitung ulang oleh kinematika dari poros belakang
    ...over,
  });
}

describe('traffic/laneKinematics — kuintik berbasis jarak', () => {
  it('kuintik 0..1 dengan kemiringan & kelengkungan nol di kedua ujung', () => {
    expect(quinticLane(0)).toBe(0);
    expect(quinticLane(1)).toBe(1);
    expect(quinticLane(-0.5)).toBe(0);
    expect(quinticLane(1.5)).toBe(1);
    expect(quinticLaneSlope(0)).toBe(0);
    expect(quinticLaneSlope(1)).toBe(0);
    expect(quinticLaneCurvature(0)).toBe(0);
    expect(quinticLaneCurvature(1)).toBe(0);
    // simetris di sekitar 0,5 dan monoton
    expect(quinticLane(0.25) + quinticLane(0.75)).toBeCloseTo(1, 12);
    let prev = 0;
    for (let i = 1; i <= 20; i++) {
      const v = quinticLane(i / 20);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });

  it('panjang lintasan minimum menjaga kecepatan rendah tetap halus', () => {
    const low = laneChangeLengthFor(3, 2.2);
    const mid = laneChangeLengthFor(6, 2.2);
    const fast = laneChangeLengthFor(25, 2.2);
    expect(low).toBe(LANE_KINEMATICS.minLengthM);
    expect(mid).toBe(LANE_KINEMATICS.minLengthM);
    expect(fast).toBeCloseTo(55, 9);
    expect(fast).toBeGreaterThan(low);

    // Pada lintasan minimum, sudut hidung puncak tetap terbatas (tidak berputar di tempat).
    const car = activeLaneCar({ v: 3, laneChangeLength: low, laneChangeProgress: 0.5 });
    const kin = laneKinematicsFor(car);
    const maxSlip = Math.atan((3.5 * 1.875) / low);
    expect(Math.abs(kin.slip)).toBeLessThanOrEqual(maxSlip + 1e-9);
    expect(Math.abs(kin.slip)).toBeLessThan(0.45);
  });

  it('pindah lajur kecepatan rendah memakai panjang minimum dan selesai lebih lama', () => {
    const tm = new TrafficManager({ seed: 7, sameDirCount: 1, oppDirCount: 0 }, 0);
    const c = tm.cars[0];
    c.id = 1;
    c.modelId = 'car.sedan';
    c.lane = 2; c.targetLane = 2;
    c.d = laneCenterD(1, 2); c.fromD = c.d; c.toD = c.d;
    c.s = 120; c.v = 5; c.targetSpeed = 5;
    const dt = 0.01;
    tm.setHorn(true);
    let moveAt = -1;
    let doneAt = -1;
    let seenLength = 0;
    for (let step = 0; step < 1200; step++) {
      tm.update(dt, 81, laneCenterD(1, 2), 0);
      if (step === 0) tm.setHorn(false);
      if (c.laneChangeLength > 0) seenLength = Math.max(seenLength, c.laneChangeLength);
      if (moveAt < 0 && c.laneChangeProgress > 0) moveAt = step * dt;
      if (moveAt >= 0 && (c.lane as number) === 1 && (c.targetLane as number) === 1 && c.blinker === 0) {
        doneAt = step * dt;
        break;
      }
    }
    expect(moveAt).toBeGreaterThanOrEqual(0);
    expect(doneAt).toBeGreaterThan(moveAt);
    expect(seenLength).toBeCloseTo(LANE_KINEMATICS.minLengthM, 6);
    // 18 m pada 5 m/s = 3,6 dtk, jauh lebih lama daripada durasi normal 2,2 dtk.
    expect(doneAt - moveAt).toBeGreaterThan(3.0);
    expect(doneAt - moveAt).toBeLessThan(LANE_KINEMATICS.maxManeuverS + 0.1);
  });

  it('geometri lateral tidak bergantung pada kecepatan pada progres jarak yang sama', () => {
    const slow = laneKinematicsFor(activeLaneCar({ v: 8, laneChangeProgress: 0.3 }));
    const fast = laneKinematicsFor(activeLaneCar({ v: 30, laneChangeProgress: 0.3 }));
    expect(fast.rearD).toBeCloseTo(slow.rearD, 12);
    expect(fast.centerD).toBeCloseTo(slow.centerD, 12);
    expect(fast.slip).toBeCloseTo(slow.slip, 12);
    expect(fast.curvature).toBeCloseTo(slow.curvature, 12);
    expect(fast.steer).toBeCloseTo(slow.steer, 12);
    // Roll bergantung percepatan lateral (v²) dan tetap dibatasi.
    expect(Math.abs(fast.roll)).toBeGreaterThan(Math.abs(slow.roll));
  });
});

describe('traffic/laneKinematics — model sepeda & wheelbase', () => {
  it('poros belakang mengikuti jalur; hidung bergeser lebih dulu dari ekor; pusat = poros + ½ wheelbase', () => {
    const car = activeLaneCar({ laneChangeProgress: 0.18 });
    const pose = computeTrafficPose(car, null);
    const wb = wheelbaseFor(car.modelId);
    const delta = car.toD - car.fromD;
    const q = quinticLane(0.18);
    const rear = car.fromD + delta * q;
    expect(pose.wheelbase).toBeCloseTo(wb, 9);
    expect(pose.rearD).toBeCloseTo(rear, 9);
    expect(pose.slip).toBeGreaterThan(0);
    expect(pose.centerD).toBeCloseTo(rear + (wb * 0.5) * Math.sin(pose.slip), 9);
    expect(pose.x).toBeCloseTo(pose.centerD, 9);
    expect(pose.yaw).toBeCloseTo(pose.slip, 9);

    // Titik hidung/ekor (½ wheelbase di depan/belakang pusat) pada arah bodi.
    const noseD = pose.centerD + car.halfL * Math.sin(pose.slip);
    const tailD = pose.centerD - car.halfL * Math.sin(pose.slip);
    expect(noseD).toBeGreaterThan(pose.centerD);
    expect(pose.centerD).toBeGreaterThan(rear);
    expect(rear).toBeGreaterThan(tailD);
    // Pergeseran hidung dari jalur awal lebih besar daripada pergeseran ekor.
    expect(Math.abs(noseD - car.fromD)).toBeGreaterThan(Math.abs(tailD - car.fromD));
    // Poros belakang di dunia = pusat - ½ wheelbase searah bodi.
    expect(pose.rearX).toBeCloseTo(pose.x - (wb * 0.5) * Math.sin(pose.yaw), 9);
    expect(pose.rearZ).toBeCloseTo(pose.z - (wb * 0.5) * Math.cos(pose.yaw), 9);
  });

  it('setelah pindah lajur heading & kelengkungan kembali sejajar jalan', () => {
    const car = activeLaneCar({ laneChangeProgress: 1, v: 20 });
    const pose = computeTrafficPose(car, null);
    expect(pose.slip).toBeCloseTo(0, 12);
    expect(pose.yaw).toBeCloseTo(0, 12);
    expect(pose.curvature).toBeCloseTo(0, 12);
    expect(pose.steer).toBeCloseTo(0, 12);
    expect(pose.roll).toBeCloseTo(0, 12);
    expect(pose.x).toBeCloseTo(car.toD, 9);

    // Lawan arah: heading dasar π dan kembali tepat ke arah jalan.
    const opp = activeLaneCar({ dir: -1, toD: -3.5, fromD: 0, laneChangeProgress: 1 });
    const oppPose = computeTrafficPose(opp, null);
    expect(oppPose.yaw).toBeCloseTo(Math.PI, 12);
    expect(oppPose.x).toBeCloseTo(-3.5, 9);
  });

  it('wheelbase berbeda per model dan batas roll truk 3° vs mobil 2°', () => {
    const sedan = wheelbaseFor('car.sedan');
    const sport = wheelbaseFor('car.sport');
    const pickup = wheelbaseFor('car.pickup');
    const minivan = wheelbaseFor('car.minivan');
    expect(new Set([sedan, sport, pickup]).size).toBe(3);
    expect(pickup).toBeGreaterThan(sedan);
    expect(sedan).toBeGreaterThan(sport);
    expect(minivan).toBeGreaterThan(sedan);
    expect(maxBodyRollRad('car.sedan')).toBeCloseTo((2 * Math.PI) / 180, 12);
    expect(maxBodyRollRad('car.pickup')).toBeCloseTo((3 * Math.PI) / 180, 12);
    expect(maxBodyRollRad('car.minivan')).toBeCloseTo((3 * Math.PI) / 180, 12);
  });

  it('sudut steer = atan(wheelbase × kelengkungan) dan roll keluar belokan dibatasi 2°/3°', () => {
    // lintasan minimum + kecepatan tinggi agar roll mencapai batas
    const left = activeLaneCar({ laneChangeProgress: 0.21, laneChangeLength: 18, v: 45 });
    const kinL = laneKinematicsFor(left);
    expect(kinL.curvature).toBeGreaterThan(0);
    expect(kinL.steer).toBeCloseTo(Math.atan(kinL.wheelbase * kinL.curvature), 12);
    expect(kinL.steer).toBeGreaterThan(0);
    expect(kinL.roll).toBeGreaterThan(0);
    expect(kinL.roll).toBeLessThanOrEqual(maxBodyRollRad('car.sedan') + 1e-12);
    expect(kinL.roll).toBeCloseTo(maxBodyRollRad('car.sedan'), 6);

    const right = activeLaneCar({
      fromD: 3.5, toD: 0, laneChangeProgress: 0.21, laneChangeLength: 18, v: 45,
    });
    const kinR = laneKinematicsFor(right);
    expect(kinR.curvature).toBeLessThan(0);
    expect(kinR.steer).toBeLessThan(0);
    expect(kinR.roll).toBeLessThan(0);
    expect(kinR.roll).toBeCloseTo(-maxBodyRollRad('car.sedan'), 6);

    const truck = activeLaneCar({
      modelId: 'car.pickup', laneChangeProgress: 0.21, laneChangeLength: 18, v: 45,
    });
    const kinT = laneKinematicsFor(truck);
    expect(kinT.wheelbase).toBeCloseTo(wheelbaseFor('car.pickup'), 9);
    expect(kinT.steer).toBeCloseTo(Math.atan(kinT.wheelbase * kinT.curvature), 12);
    expect(kinT.roll).toBeGreaterThan(kinL.roll);
    expect(kinT.roll).toBeCloseTo(maxBodyRollRad('car.pickup'), 6);
    expect(maxBodyRollRad('car.pickup')).toBeCloseTo((3 * Math.PI) / 180, 12);

    // Model sport punya steer berbeda dari sedan pada kelengkungan sama.
    const sportLeft = activeLaneCar({
      modelId: 'car.sport', laneChangeProgress: 0.21, laneChangeLength: 18, v: 45,
    });
    const kinS = laneKinematicsFor(sportLeft);
    expect(kinS.curvature).toBeCloseTo(kinL.curvature, 12);
    expect(kinS.steer).not.toBeCloseTo(kinL.steer, 5);
    expect(kinS.steer).toBeCloseTo(Math.atan(kinS.wheelbase * kinS.curvature), 12);
  });

  it('halus di tikungan: heading menyambung ke tangen jalan di awal/akhir dan pose tetap hingga', () => {
    const spline = new RoadSpline({ seed: 2026, straightOnly: false, elevation: false, initialChunks: 8 });
    let s = 100;
    for (let i = 0; i < 400; i++) {
      const sp = spline.sampleAt(s);
      if (Math.abs(sp.curvature) > 0.0005) break;
      s += 10;
    }
    const sp = spline.sampleAt(s);
    expect(Math.abs(sp.curvature)).toBeGreaterThan(1e-4);

    // Tanpa pindah lajur: heading tepat tangen jalan, steer mengikuti kelengkungan jalan.
    const cruise = makeCar({ s, d: sp.nx * 3 + sp.nz * 3, v: 22 });
    const c0 = computeTrafficPose(cruise, sp);
    expect(c0.slip).toBeCloseTo(0, 12);
    expect(c0.yaw).toBeCloseTo(sp.yaw, 9);
    expect(c0.curvature).toBeCloseTo(sp.curvature, 9);
    expect(c0.steer).toBeCloseTo(Math.atan(wheelbaseFor('car.sedan') * sp.curvature), 9);

    const fromD = 3.2;
    const toD = -3.2;
    const base = { s, v: 25, fromD, toD, laneChangeLength: 45, d: fromD };
    const p0 = computeTrafficPose(makeCar({ ...base, laneChangeProgress: 0 }), sp);
    expect(p0.yaw).toBeCloseTo(sp.yaw, 9);
    expect(p0.slip).toBeCloseTo(0, 9);
    const p1 = computeTrafficPose(makeCar({ ...base, laneChangeProgress: 1 }), sp);
    expect(p1.slip).toBeCloseTo(0, 9);
    expect(p1.yaw).toBeCloseTo(sp.yaw, 9);
    expect(p1.steer).toBeCloseTo(Math.atan(wheelbaseFor('car.sedan') * sp.curvature), 9);

    let maxStep = 0;
    let prevYaw = p0.yaw;
    for (let i = 1; i <= 20; i++) {
      const p = computeTrafficPose(makeCar({ ...base, laneChangeProgress: i / 20 }), sp);
      expect(Number.isFinite(p.yaw)).toBe(true);
      expect(Number.isFinite(p.steer)).toBe(true);
      expect(Math.abs(p.roll)).toBeLessThanOrEqual(maxBodyRollRad('car.sedan') + 1e-12);
      const step = Math.abs(p.yaw - prevYaw);
      if (i > 1) maxStep = Math.max(maxStep, step);
      expect(step).toBeLessThan(0.25);
      prevYaw = p.yaw;
    }
    expect(maxStep).toBeLessThan(0.15);
  });
});

describe('traffic/laneKinematics — OBB, near miss, dan render memakai pose yang sama', () => {
  it('trafficObb sama dengan pusat/yaw pose kinematika pada jalan lurus dan spline', () => {
    const car = activeLaneCar({ s: 100, laneChangeProgress: 0.4, laneChangeLength: 40 });
    const flatPose = computeTrafficPose(car, null);
    expect(Math.abs(flatPose.slip)).toBeGreaterThan(0.02);
    const flatObb = trafficObb(car);
    expect(flatObb.x).toBeCloseTo(flatPose.x, 12);
    expect(flatObb.z).toBeCloseTo(flatPose.z, 12);
    expect(flatObb.yaw).toBeCloseTo(flatPose.yaw, 12);
    expect(flatObb.halfW).toBe(car.halfW);
    expect(flatObb.halfL).toBe(car.halfL);

    const spline = new RoadSpline({ seed: 2026, straightOnly: false, elevation: false, initialChunks: 8 });
    const sp = spline.sampleAt(300);
    const spCar = { ...car, s: 300, fromD: laneCenterD(1, 1), toD: laneCenterD(1, 0) };
    const spPose = computeTrafficPose(spCar, sp);
    const spObb = trafficObb(spCar, spline);
    expect(spObb.x).toBeCloseTo(spPose.x, 9);
    expect(spObb.z).toBeCloseTo(spPose.z, 9);
    expect(spObb.yaw).toBeCloseTo(spPose.yaw, 9);
    expect(Math.abs(spObb.yaw - (sp.yaw + spPose.slip))).toBeLessThan(1e-9);
  });

  it('tabrakan memakai OBB pose miring saat pindah lajur', () => {
    const car = activeLaneCar({ id: 9, s: 100, laneChangeProgress: 0.4, laneChangeLength: 40, v: 20 });
    const pose = computeTrafficPose(car, null);
    const S = createState(pose.x, pose.z, 0);
    S.u = 20;
    S.v = 0;
    S.gear = 4;
    const obb = trafficObb(car);
    expect(obbOverlap(playerObb(S), obb)).not.toBeNull();
    // Sumbu-yaw murni (tanpa slip) akan berbeda posisi/rotasinya.
    const flatYawObb = { ...obb, yaw: 0 };
    expect(Math.abs(pose.yaw - 0)).toBeGreaterThan(0.03);
    expect(obbOverlap(playerObb(S), flatYawObb)?.penetration ?? 0)
      .not.toBeCloseTo(obbOverlap(playerObb(S), obb)!.penetration, 3);
  });

  it('near miss memakai OBB & kecepatan pose yang sama dengan render', () => {
    const car = activeLaneCar({
      id: 11,
      s: 0,
      v: 0,
      fromD: 0,
      toD: 3.5,
      laneChangeProgress: 0.5,
      laneChangeLength: 40,
    });
    car.d = laneCenterD(1, 1);
    const pose = computeTrafficPose(car, null);
    // Pemain lewat di samping dengan jarak bersih ~20 cm dari OBB pose miring.
    const playerHalfW = MANIFEST['car.player'].size[0] * 0.5;
    const poseExtentX = Math.abs(Math.cos(pose.yaw)) * car.halfW
      + Math.abs(Math.sin(pose.yaw)) * car.halfL;
    const gapTarget = 0.2;
    const lateralX = pose.x + playerHalfW + poseExtentX + gapTarget;
    const fromZ = -8;
    const toZ = 8;
    const speed = 10;
    const tracker = new RunTracker();
    const S = createState(lateralX, fromZ, 0);
    S.u = speed;
    const steps = Math.ceil((toZ - fromZ) / (speed * DT));
    let minGap = Infinity;
    for (let i = 0; i < steps; i++) {
      S.z += speed * DT;
      const g = obbGap(playerObb(S), trafficObb(car));
      if (g > 1e-6) minGap = Math.min(minGap, g);
      tracker.update(DT, S, [car]);
    }
    const st = tracker.snapshot();
    expect(st.nearMisses).toBe(1);
    expect(st.lastNearMiss?.carId).toBe(11);
    expect(st.lastNearMiss?.gapCm).toBe(Math.max(1, Math.round(minGap * 100)));

    // Pose miring (slip) benar-benar dipakai: OBB tanpa slip memberi jarak berbeda.
    const axisObb = { ...trafficObb(car), yaw: 0 };
    const S0 = createState(lateralX, 0, 0);
    const gapPose = obbGap(playerObb(S0), trafficObb(car));
    const gapAxis = obbGap(playerObb(S0), axisObb);
    expect(Math.abs(gapPose - gapAxis)).toBeGreaterThan(0.05);
  });
});
