import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPEC, DEFAULT_TUNING, createState, shift, stepCar, type CarState, type Input,
} from './car';

const DT = 1 / 240;
const IDLE: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };

function run(S: CarState, seconds: number, inp: Input | ((t: number) => Input)): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) stepCar(S, DT, typeof inp === 'function' ? inp(i * DT) : inp, DEFAULT_TUNING);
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

  it('shift: ke gigi mundur hanya saat hampir berhenti', () => {
    const S = createState();
    shift(S, -1);
    expect(S.gear).toBe(-1);
    shift(S, 1);
    expect(S.gear).toBe(1);
    S.u = 10;
    shift(S, -1);
    expect(S.gear).toBe(1);
  });

  it('meluncur mundur di gigi maju: rpm idle, auto paksa gigi 1, dan gas mendorong maju', () => {
    const S = createState();
    const v = 80 / 3.6;
    S.u = -v; S.gear = 3;
    S.w = [-v, -v, -v, -v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
    stepCar(S, DT, IDLE, DEFAULT_TUNING);
    expect(S.gear).toBe(1);
    expect(S.rpm).toBe(1000);

    const u0 = S.u;
    let prev = u0;
    for (let i = 0; i < 240; i++) {
      stepCar(S, DT, { ...IDLE, thr: 1 }, DEFAULT_TUNING);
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
    stepCar(S, DT, { ...IDLE, thr: 1 }, DEFAULT_TUNING);
    expect(S.gear).toBe(1);
    expect(finite(S)).toBe(true);
  });

  it('tanpa gas, engine braking melawan luncuran mundur di gigi maju sampai berhenti', () => {
    const S = createState();
    const v = 5;
    S.u = -v; S.gear = 3;
    S.w = [-v, -v, -v, -v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
    stepCar(S, DT, IDLE, DEFAULT_TUNING);
    expect(S.gear).toBe(1);
    expect(S.rpm).toBe(1000);
    run(S, 8, IDLE);
    expect(Math.abs(S.u)).toBeLessThan(0.5);
    expect(finite(S)).toBe(true);
  });

  it('gigi mundur: gas menggerakkan mundur, dan engine braking melawan gerak maju', () => {
    const S = createState();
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
