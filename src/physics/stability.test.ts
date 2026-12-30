import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPEC, DEFAULT_TUNING, bodySlip, createState, stepCar, type CarState, type Input,
} from './car';

const DT = 1 / 240;
const G = 9.81;
const V200 = 200 / 3.6;
const DEG = 180 / Math.PI;
const IDLE: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };

function at200(): CarState {
  holdI = 0;
  const S = createState();
  S.u = V200; S.gear = 6;
  S.w = [V200 / DEFAULT_SPEC.wheelRadius, V200 / DEFAULT_SPEC.wheelRadius, V200 / DEFAULT_SPEC.wheelRadius, V200 / DEFAULT_SPEC.wheelRadius];
  return S;
}

/** Gas P-controller yang menahan kecepatan target. */
let holdI = 0;
const hold = (S: CarState, target = V200): number => {
  holdI = Math.min(1, Math.max(-1, holdI + (target - S.u) * 0.05 * DT));
  return Math.min(1, Math.max(0, 0.3 + (target - S.u) * 0.2 + holdI));
};

interface Trace {
  maxYaw: number; maxBeta: number; maxLat: number; maxSlipRatioNeg: number;
  peakDecel: number; avgDecel: number; stopTime: number; finite: boolean;
  samples: { t: number; yaw: number; beta: number; u: number }[];
}

function sim(S: CarState, seconds: number, inputAt: (t: number, S: CarState) => Input, from = 0): Trace {
  const tr: Trace = {
    maxYaw: 0, maxBeta: 0, maxLat: 0, maxSlipRatioNeg: 0, peakDecel: 0, avgDecel: 0,
    stopTime: NaN, finite: true, samples: [],
  };
  const u0 = S.u;
  const win = Math.round(0.1 / DT);
  const uHist: number[] = [];
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const t = i * DT;
    stepCar(S, DT, inputAt(t, S), DEFAULT_TUNING, DEFAULT_SPEC);
    if (![S.u, S.v, S.r, S.x, S.z, S.psi].every(Number.isFinite)) { tr.finite = false; break; }
    uHist.push(S.u);
    if (uHist.length > win) {
      tr.peakDecel = Math.max(tr.peakDecel, (uHist[uHist.length - 1 - win] - S.u) / (win * DT) / G);
    }
    if (t >= from) {
      tr.maxYaw = Math.max(tr.maxYaw, Math.abs(S.r));
      if (S.u > 5) tr.maxBeta = Math.max(tr.maxBeta, Math.abs(bodySlip(S)));
    }
    tr.maxLat = Math.max(tr.maxLat, Math.abs(S.x));
    if (S.u > 5) tr.maxSlipRatioNeg = Math.min(tr.maxSlipRatioNeg, S.slipRatio);
    if (i % 24 === 0) tr.samples.push({ t, yaw: S.r, beta: bodySlip(S), u: S.u });
    if (Number.isNaN(tr.stopTime) && S.u < 0.5 && u0 > 5) { tr.stopTime = t; }
  }
  tr.avgDecel = tr.stopTime > 0 ? (u0 / tr.stopTime) / G : 0;
  return tr;
}

const fmt = (t: Trace) =>
  `yaw=${t.maxYaw.toFixed(4)} rad/s beta=${(t.maxBeta * DEG).toFixed(2)}° lat=${t.maxLat.toFixed(2)} m peak=${t.peakDecel.toFixed(2)} g avg=${t.avgDecel.toFixed(2)} g slipRatioMin=${t.maxSlipRatioNeg.toFixed(3)}`;

describe('stabilitas 200 km/jam', () => {
  it('lurus: gas menahan 200 km/jam, 20 detik', () => {
    const S = at200();
    const tr = sim(S, 20, (_t, s) => ({ ...IDLE, thr: hold(s) }));
    console.log('lurus', fmt(tr), 'u akhir', (S.u * 3.6).toFixed(1));
    expect(tr.finite).toBe(true);
    expect(tr.maxYaw).toBeLessThan(0.01);
    expect(tr.maxBeta * DEG).toBeLessThan(0.5);
    expect(tr.maxLat).toBeLessThan(0.5);
  });

  it('belok halus: steer 10% selama 3 detik lalu lurus', () => {
    const S = at200();
    const tr = sim(S, 3, (_t, s) => ({ ...IDLE, thr: hold(s), steer: 0.1 }));
    console.log('belok (saat steer)', fmt(tr));
    expect(tr.finite).toBe(true);
    expect(tr.maxBeta * DEG).toBeLessThan(5);
    // lepas steer: harus stabil dalam 3 detik, lalu tetap stabil 3 detik berikutnya
    sim(S, 3, (_t, s) => ({ ...IDLE, thr: hold(s) }));
    const after = sim(S, 3, (_t, s) => ({ ...IDLE, thr: hold(s) }));
    console.log('belok (setelah lepas)', fmt(after));
    expect(after.finite).toBe(true);
    expect(after.maxYaw).toBeLessThan(0.01);
    expect(after.maxBeta * DEG).toBeLessThan(0.5);
  });

  it('rem keras lurus dengan ABS', () => {
    const S = at200();
    const tr = sim(S, 15, () => ({ ...IDLE, brk: 1 }));
    console.log('rem', fmt(tr), 'berhenti', tr.stopTime.toFixed(2), 's');
    expect(tr.finite).toBe(true);
    expect(Number.isNaN(tr.stopTime)).toBe(false);
    expect(tr.peakDecel).toBeLessThanOrEqual(1.3);
    expect(tr.avgDecel).toBeGreaterThanOrEqual(0.8);
    expect(tr.maxBeta * DEG).toBeLessThan(2);
    expect(tr.maxSlipRatioNeg).toBeGreaterThanOrEqual(-0.25);
  });

  it('rem keras + belok halus tidak berputar', () => {
    const S = at200();
    const tr = sim(S, 15, () => ({ ...IDLE, brk: 1, steer: 0.1 }));
    console.log('rem+belok', fmt(tr));
    expect(tr.finite).toBe(true);
    expect(tr.maxBeta * DEG).toBeLessThan(10);
  });
});
