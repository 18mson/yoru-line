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

  it('spec default konsisten', () => {
    expect(DEFAULT_SPEC.a).toBeLessThan(DEFAULT_SPEC.wheelbase);
  });
});
