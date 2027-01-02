import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPEC, DEFAULT_TUNING, SHIFT_BLIP_RPM, SHIFT_DELAY_S, SHIFT_ENGAGE_S,
  createState, shift, shiftBlipAmount, stepCar, type CarState, type Input, type Tuning,
} from './car';

const DT = 1 / 240;
const IDLE: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };
const MANUAL: Tuning = { ...DEFAULT_TUNING, auto: false };
const AUTO: Tuning = { ...DEFAULT_TUNING, auto: true };

function movingAt(S: CarState, u: number, gear: number): void {
  S.u = u;
  S.gear = gear;
  const w = u / DEFAULT_SPEC.wheelRadius;
  S.w = [w, w, w, w];
}

function rpmFromWheels(S: CarState): number {
  const ratio = DEFAULT_SPEC.gears[S.gear] * DEFAULT_SPEC.finalDrive;
  return Math.max(1000, Math.min(7800, ((S.w[2] + S.w[3]) / 2) * ratio * 9.549));
}

function run(S: CarState, seconds: number, inp: Input | ((t: number) => Input), tuning: Tuning = DEFAULT_TUNING): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) stepCar(S, DT, typeof inp === 'function' ? inp(i * DT) : inp, tuning);
}

function finite(S: CarState): boolean {
  return Object.values(S).every((v) => (Array.isArray(v) ? v.every(Number.isFinite) : Number.isFinite(v)));
}

describe('physics/car (port prototipe)', () => {
  it('diam tetap diam', () => {
    const S = createState();
    run(S, 2, IDLE);
    expect(Math.abs(S.u)).toBeLessThan(0.05);
    expect(finite(S)).toBe(true);
  });

  it('gas penuh menambah kecepatan maju lurus', () => {
    const S = createState();
    run(S, 8, { ...IDLE, thr: 1 });
    expect(S.u).toBeGreaterThan(20);
    expect(Math.abs(S.psi)).toBeLessThan(0.01);
    expect(finite(S)).toBe(true);
  });

  it('rem menghentikan mobil', () => {
    const S = createState();
    run(S, 8, { ...IDLE, thr: 1 });
    run(S, 10, { ...IDLE, brk: 1 });
    expect(S.u).toBeLessThan(0.5);
    expect(finite(S)).toBe(true);
  });

  it('belok kiri mengubah yaw (psi negatif mengikuti konvensi prototipe)', () => {
    const S = createState();
    run(S, 6, { ...IDLE, thr: 1 });
    const psi0 = S.psi;
    run(S, 1, { ...IDLE, thr: 0.3, steer: 1 });
    expect(Math.abs(S.psi - psi0)).toBeGreaterThan(0.02);
    expect(finite(S)).toBe(true);
  });

  it('tidak ada NaN dengan input acak selama 60 detik', () => {
    const S = createState();
    let seed = 42;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    let inp = IDLE;
    for (let i = 0; i < 60 * 240; i++) {
      if (i % 120 === 0) inp = { thr: rnd(), brk: rnd() < 0.3 ? 1 : 0, steer: rnd() * 2 - 1, hand: rnd() < 0.1 ? 1 : 0 };
      stepCar(S, DT, inp, DEFAULT_TUNING);
      if (!Number.isFinite(S.u + S.v + S.r + S.x + S.z)) throw new Error(`NaN pada langkah ${i}`);
    }
    expect(finite(S)).toBe(true);
  });

  it('shift: N di antara R dan 1, ke gigi mundur hanya saat hampir berhenti', () => {
    const S = createState();
    shift(S, -1);
    expect(S.gear).toBe(0);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    shift(S, -1);
    expect(S.gear).toBe(-1);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    shift(S, 1);
    expect(S.gear).toBe(0);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    shift(S, 1);
    expect(S.gear).toBe(1);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    S.u = 10;
    shift(S, -1);
    expect(S.gear).toBe(0);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    const rej0 = S.shiftRejectSeq;
    shift(S, -1);
    expect(S.gear).toBe(0);
    expect(S.shiftRejectSeq).toBe(rej0 + 1);
  });

  it('rev limiter: tenaga terputus berulang di redline saat gas ditahan', () => {
    const S = createState();
    movingAt(S, 16, 1);
    let cuts = 0;
    let resumes = 0;
    let prevCut = S.revCut;
    for (let i = 0; i < 120; i++) {
      stepCar(S, DT, { ...IDLE, thr: 1 }, MANUAL);
      if (S.revCut === 1 && prevCut === 0) cuts++;
      if (S.revCut === 0 && prevCut === 1) resumes++;
      prevCut = S.revCut;
    }
    expect(cuts).toBeGreaterThanOrEqual(2);
    expect(resumes).toBeGreaterThanOrEqual(2);
    expect(S.rpm).toBeLessThanOrEqual(7800);
  });

  it('penolakan turun gigi: ditolak jika gigi tujuan melewati redline', () => {
    const S = createState();
    movingAt(S, 32, 3);
    const rej0 = S.shiftRejectSeq;
    shift(S, -1);
    expect(S.gear).toBe(3);
    expect(S.shiftRejectSeq).toBe(rej0 + 1);
  });

  it('netral (N): tidak mendorong mobil dan RPM naik-turun bebas saat digas', () => {
    const S = createState();
    shift(S, -1);
    run(S, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    expect(S.gear).toBe(0);
    run(S, 0.4, { ...IDLE, thr: 1 }, MANUAL);
    expect(S.u).toBeCloseTo(0, 5);
    expect(S.rpm).toBeGreaterThan(4000);
  });

  it('manual: tidak ada pindah gigi otomatis di redline', () => {
    const S = createState();
    movingAt(S, 15, 1);
    run(S, 0.3, { ...IDLE, thr: 1 }, MANUAL);
    expect(S.gear).toBe(1);
  });

  it('jeda pindah gigi: tenaga diputus 0,15 dtk lalu masuk halus', () => {
    const S = createState();
    movingAt(S, 30, 4);
    stepCar(S, DT, { ...IDLE, thr: 1 }, MANUAL);
    shift(S, 1);
    expect(S.gear).toBe(5);
    expect(S.shiftDir).toBe(1);
    expect(S.shiftTimer).toBeCloseTo(SHIFT_DELAY_S, 9);
    expect(S.shiftRamp).toBe(0);
    expect(S.cool).toBeGreaterThan(0);

    const u0 = S.u;
    const thr: Input = { ...IDLE, thr: 1 };
    const delaySteps = Math.ceil(SHIFT_DELAY_S / DT) - 1;
    for (let i = 0; i < delaySteps; i++) stepCar(S, DT, thr, MANUAL);
    expect(S.shiftTimer).toBeGreaterThan(0);
    // Selama jeda kopling terbuka: penuh gas tidak menambah kecepatan.
    expect(S.u).toBeLessThan(u0);
    expect(S.shiftRamp).toBe(0);

    // Setelah jeda, ramp tenaga naik bertahap (bukan lonjakan).
    let rampSteps = 0;
    while (S.shiftTimer > 0 && rampSteps < 100) { stepCar(S, DT, thr, MANUAL); rampSteps++; }
    expect(S.shiftTimer).toBe(0);
    expect(S.shiftRamp).toBeLessThan(0.1);
    const uRampStart = S.u;
    const halfSteps = Math.round((SHIFT_ENGAGE_S * 0.5) / DT);
    for (let i = 0; i < halfSteps; i++) stepCar(S, DT, thr, MANUAL);
    const earlyGain = S.u - uRampStart;
    expect(S.shiftRamp).toBeGreaterThan(0.2);
    expect(S.shiftRamp).toBeLessThan(0.8);
    // Lanjutkan sampai ramp penuh; akselerasi setelahnya lebih besar dari awal ramp.
    while (S.shiftRamp < 1) stepCar(S, DT, thr, MANUAL);
    expect(S.shiftRamp).toBe(1);
    const uFull = S.u;
    const lateSteps = Math.round((SHIFT_ENGAGE_S * 0.5) / DT);
    for (let i = 0; i < lateSteps; i++) stepCar(S, DT, thr, MANUAL);
    expect(S.u - uFull).toBeGreaterThan(earlyGain + 0.05);
    // Saat masih dalam jeda, pindah gigi manual berikutnya diabaikan.
    shift(S, 1);
    const S2 = createState();
    movingAt(S2, 30, 3);
    shift(S2, 1);
    expect(S2.gear).toBe(4);
    const gearNow = S2.gear;
    shift(S2, 1);
    expect(S2.gear).toBe(gearNow);
  });

  it('gigi mundur memutus tenaga selama jeda dan masuk bertahap', () => {
    const powered = createState();
    const coasting = createState();
    shift(powered, -1);
    shift(coasting, -1);
    run(powered, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    run(coasting, SHIFT_DELAY_S + 0.02, IDLE, MANUAL);
    shift(powered, -1);
    shift(coasting, -1);
    for (let i = 0; i < 35; i++) {
      stepCar(powered, DT, { ...IDLE, thr: 1 }, MANUAL);
      stepCar(coasting, DT, IDLE, MANUAL);
      expect(powered.u).toBeCloseTo(coasting.u, 10);
    }
    expect(powered.shiftTimer).toBeGreaterThan(0);
    for (let i = 0; i < 48; i++) stepCar(powered, DT, { ...IDLE, thr: 1 }, MANUAL);
    expect(powered.shiftRamp).toBe(1);
    expect(powered.u).toBeLessThan(-0.1);
  });

  it('naik gigi: RPM turun cepat mengikuti rasio baru', () => {
    const S = createState();
    movingAt(S, 35, 3);
    stepCar(S, DT, { ...IDLE, thr: 1 }, MANUAL);
    const rpmBefore = S.rpm;
    expect(rpmBefore).toBeGreaterThan(6000);
    shift(S, 1);
    stepCar(S, DT, { ...IDLE, thr: 1 }, MANUAL);
    expect(S.gear).toBe(4);
    expect(S.rpm).toBeLessThan(rpmBefore - 1000);
    expect(Math.abs(S.rpm - rpmFromWheels(S))).toBeLessThan(50);
  });

  it('turun gigi: ada blip gas sesaat di dalam jeda', () => {
    const S = createState();
    movingAt(S, 20, 4);
    stepCar(S, DT, { ...IDLE, thr: 1 }, MANUAL);
    shift(S, -1);
    expect(S.gear).toBe(3);
    expect(S.shiftDir).toBe(-1);
    let maxExcess = 0;
    let maxBlip = 0;
    const steps = Math.ceil(SHIFT_DELAY_S / DT) + 2;
    for (let i = 0; i < steps; i++) {
      stepCar(S, DT, IDLE, MANUAL);
      const blip = shiftBlipAmount(S);
      maxBlip = Math.max(maxBlip, blip);
      maxExcess = Math.max(maxExcess, S.rpm - rpmFromWheels(S));
    }
    expect(maxBlip).toBeGreaterThan(0.7);
    expect(maxExcess).toBeGreaterThan(SHIFT_BLIP_RPM * 0.65);
    expect(S.shiftTimer).toBe(0);
    expect(shiftBlipAmount(S)).toBe(0);
    expect(Math.abs(S.rpm - rpmFromWheels(S))).toBeLessThan(50);
    expect(maxExcess).toBeLessThanOrEqual(SHIFT_BLIP_RPM + 5);
  });

  it('pindah gigi otomatis juga memakai jeda dan memutus tenaga', () => {
    const S = createState();
    movingAt(S, 40, 3);
    const thr: Input = { ...IDLE, thr: 1 };
    stepCar(S, DT, thr, AUTO);
    expect(S.gear).toBe(4);
    expect(S.shiftDir).toBe(1);
    expect(S.shiftTimer).toBeGreaterThan(0);
    expect(S.shiftTimer).toBeLessThanOrEqual(SHIFT_DELAY_S);
    const u0 = S.u;
    const rpmAfterShift = S.rpm;
    const delaySteps = Math.ceil(SHIFT_DELAY_S / DT) - 2;
    for (let i = 0; i < delaySteps; i++) stepCar(S, DT, thr, AUTO);
    expect(S.u).toBeLessThan(u0);
    expect(Math.abs(S.rpm - rpmFromWheels(S))).toBeLessThan(50);
    expect(rpmAfterShift).toBeLessThan(6200);
  });

  it('meluncur mundur di gigi maju: rpm idle, auto paksa gigi 1, dan gas mendorong maju', () => {
    const S = createState();
    const v = 80 / 3.6;
    S.u = -v; S.gear = 3;
    S.w = [-v, -v, -v, -v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
    stepCar(S, DT, IDLE, AUTO);
    expect(S.gear).toBe(1);
    expect(S.rpm).toBe(1000);

    const u0 = S.u;
    let prev = u0;
    for (let i = 0; i < 240; i++) {
      stepCar(S, DT, { ...IDLE, thr: 1 }, AUTO);
      expect(S.gear).toBe(1);
      expect(S.rpm).toBe(1000);
      // gas di gigi maju tidak boleh membuat mobil makin kencang mundur
      expect(S.u).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = S.u;
    }
    expect(S.u).toBeGreaterThan(u0 + 3);
    expect(finite(S)).toBe(true);
  });

  it('paksa gigi 1 saat mundur meski roda belakang berputar maju (wheelspin)', () => {
    const S = createState();
    S.u = -5; S.v = 0; S.gear = 3; S.cool = 0.4;
    S.w = [10, 10, 60, 60];
    stepCar(S, DT, { ...IDLE, thr: 1 }, AUTO);
    expect(S.gear).toBe(1);
    expect(finite(S)).toBe(true);
  });

  it('tanpa gas, engine braking melawan luncuran mundur di gigi maju sampai berhenti', () => {
    const S = createState();
    const v = 5;
    S.u = -v; S.gear = 3;
    S.w = [-v, -v, -v, -v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
    stepCar(S, DT, IDLE, AUTO);
    expect(S.gear).toBe(1);
    expect(S.rpm).toBe(1000);
    run(S, 8, IDLE, AUTO);
    expect(Math.abs(S.u)).toBeLessThan(0.5);
    expect(finite(S)).toBe(true);
  });

  it('gigi mundur: gas menggerakkan mundur, dan engine braking melawan gerak maju', () => {
    const S = createState();
    shift(S, -1);
    run(S, SHIFT_DELAY_S + 0.02, IDLE);
    shift(S, -1);
    run(S, 2, { ...IDLE, thr: 1 });
    expect(S.u).toBeLessThan(-3);
    expect(S.rpm).toBeGreaterThan(1000);
    expect(S.gear).toBe(-1);

    // Mobil meluncur maju di gigi mundur: rpm idle dan engine braking memperlambat.
    const v = 8;
    S.u = v;
    S.w = [v, v, v, v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
    stepCar(S, DT, IDLE, DEFAULT_TUNING);
    expect(S.rpm).toBe(1000);
    run(S, 1, IDLE);
    expect(S.u).toBeLessThan(v - 0.5);
    expect(finite(S)).toBe(true);
  });

  it('spec default konsisten', () => {
    expect(DEFAULT_SPEC.a).toBeLessThan(DEFAULT_SPEC.wheelbase);
  });
});
