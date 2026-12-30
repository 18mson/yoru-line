import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEC, DEFAULT_TUNING, createState, stepCar } from '../physics/car';
import {
  CHUNK_LEN,
  MIN_CURVE_RADIUS,
  RoadSpline,
  collideSpline,
  segmentCurvatureAt,
} from './spline';
import { SLICE_START, collideSlice500 } from './slice500';

describe('RoadSpline (Langkah 4.1)', () => {
  it('kelengkungan nol menghasilkan koordinat (s = z, d = x) identik dengan jalan lurus', () => {
    const spline = new RoadSpline({ straightOnly: true, initialChunks: 4 });
    expect(spline.totalLength).toBe(4 * CHUNK_LEN);

    for (const s of [0, 40, 125.5, 250, 500, 875.25]) {
      const p = spline.sampleAt(s);
      expect(p.x).toBeCloseTo(0, 10);
      expect(p.z).toBeCloseTo(s, 10);
      expect(p.yaw).toBeCloseTo(0, 10);
      expect(p.tx).toBeCloseTo(0, 10);
      expect(p.tz).toBeCloseTo(1, 10);
      expect(p.nx).toBeCloseTo(1, 10);
      expect(p.nz).toBeCloseTo(0, 10);
    }

    const proj = spline.project(6.325, 312.4, 300);
    expect(proj.s).toBeCloseTo(312.4, 6);
    expect(proj.d).toBeCloseTo(6.325, 6);
  });

  it('collideSpline pada kelengkungan nol identik dengan collideSlice500', () => {
    const spline = new RoadSpline({ straightOnly: true, initialChunks: 4 });
    const a = createState(13.1, 100, 0.28);
    a.u = 42;
    a.v = 1.5;
    a.r = 0.12;
    const b = { ...a, w: [...a.w] as [number, number, number, number] };

    collideSlice500(a);
    collideSpline(b, spline, 100);

    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.z).toBeCloseTo(a.z, 9);
    expect(b.u).toBeCloseTo(a.u, 9);
    expect(b.v).toBeCloseTo(a.v, 9);
    expect(b.r).toBeCloseTo(a.r, 9);
  });

  it('kontinuitas C2 kelengkungan dan sambungan posisi/yaw antar chunk berbasis seed', () => {
    const s1 = new RoadSpline({ seed: 2026, initialChunks: 8 });
    const s2 = new RoadSpline({ seed: 2026, initialChunks: 8 });
    expect(s1.segments.length).toBe(8);
    expect(s1.segments.some((seg) => seg.kind === 'curve')).toBe(true);

    for (const seg of s1.segments) {
      expect(segmentCurvatureAt(seg, seg.s0)).toBeCloseTo(0, 10);
      expect(segmentCurvatureAt(seg, seg.s1)).toBeCloseTo(0, 10);
      if (seg.kind === 'curve') {
        expect(Math.abs(seg.peakCurvature)).toBeLessThanOrEqual(1 / MIN_CURVE_RADIUS + 1e-12);
      }
      // Deterministik antar instance dengan seed sama
      const p1 = s1.sampleAt(seg.s1);
      const p2 = s2.sampleAt(seg.s1);
      expect(p1.x).toBeCloseTo(p2.x, 12);
      expect(p1.z).toBeCloseTo(p2.z, 12);
      expect(p1.yaw).toBeCloseTo(p2.yaw, 12);
    }
  });

  it('tikungan radius minimum (R = 500 m) dapat dilewati di 200 km/jam tanpa keluar jalur', () => {
    // Uji simulasi mobil menyusuri tikungan pada ~200 km/jam (55,56 m/s) dengan steer proporsional
    const curveSpline = new RoadSpline({ seed: 77, initialChunks: 4 });
    const targetSpeed = 200 / 3.6;
    const S = createState(SLICE_START.x, SLICE_START.z, 0);
    S.u = targetSpeed;
    S.gear = 6;
    S.w = [168, 168, 168, 168];

    const dt = 1 / 240;
    let hintS: number = SLICE_START.z;
    let maxLatOffset = 0;

    for (let step = 0; step < 240 * 10; step++) {
      const look = curveSpline.sampleAt(hintS + 18);
      const proj = curveSpline.project(S.x, S.z, hintS);
      hintS = proj.s;
      maxLatOffset = Math.max(maxLatOffset, Math.abs(proj.d - SLICE_START.x));

      const targetHeading = Math.atan2(
        look.x + SLICE_START.x * look.nx - S.x,
        look.z + SLICE_START.x * look.nz - S.z,
      );
      let err = targetHeading - S.psi;
      while (err > Math.PI) err -= 2 * Math.PI;
      while (err < -Math.PI) err += 2 * Math.PI;

      const steer = Math.max(-1, Math.min(1, err * 6));
      const thr = S.u < targetSpeed ? 0.6 : 0;
      stepCar(S, dt, { thr, brk: 0, steer, hand: 0 }, DEFAULT_TUNING, DEFAULT_SPEC);
      hintS = collideSpline(S, curveSpline, hintS);
    }

    expect(S.u).toBeGreaterThan(52);
    expect(maxLatOffset).toBeLessThan(2.5);
  });
});
