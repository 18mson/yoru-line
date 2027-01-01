import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEC, DEFAULT_TUNING, createState, stepCar } from '../physics/car';
import { Simulation } from '../physics/sim';
import {
  CHUNK_LEN,
  MAX_GRADE,
  MIN_CURVE_RADIUS,
  RoadSpline,
  TUNNEL_ARCH_RISE,
  TUNNEL_BLEND_FADE,
  TUNNEL_CHUNK_PERIOD,
  TUNNEL_FIRST_CHUNK,
  TUNNEL_HALF_WIDTH,
  TUNNEL_LIGHT_LATERAL,
  TUNNEL_WALL_HEIGHT,
  collideSpline,
  isTunnelChunk,
  segmentCurvatureAt,
  segmentGradeAt,
  tunnelCeilingHeight,
} from './spline';
import { HIGHWAY, OUTER_BARRIER_X, SLICE_START, carCornerXs, collideSlice500, emptyWallContact } from './slice500';

describe('RoadSpline terowongan (Langkah 4.6)', () => {
  it('aturan chunk terowongan berkala deterministik dan mati pada straightOnly', () => {
    expect(isTunnelChunk(0, false)).toBe(false);
    expect(isTunnelChunk(3, false)).toBe(false);
    expect(isTunnelChunk(TUNNEL_FIRST_CHUNK, false)).toBe(true);
    expect(isTunnelChunk(TUNNEL_FIRST_CHUNK + 1, false)).toBe(false);
    expect(isTunnelChunk(TUNNEL_FIRST_CHUNK + TUNNEL_CHUNK_PERIOD, false)).toBe(true);
    for (let i = 0; i < 30; i++) {
      expect(isTunnelChunk(i, true)).toBe(false);
    }
    const straight = new RoadSpline({ straightOnly: true, initialChunks: 12 });
    expect(straight.segments.some((seg) => seg.tunnel)).toBe(false);
  });

  it('segmen terowongan berkala 250 m dan selalu datar', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 18, route: 'random' });
    const tunnelSegs = spline.segments.filter((seg) => seg.tunnel);
    expect(tunnelSegs.map((seg) => seg.index)).toEqual([4, 10, 16]);
    for (const seg of tunnelSegs) {
      expect(seg.s1 - seg.s0).toBe(CHUNK_LEN);
      expect(seg.peakGrade).toBe(0);
      for (let s = seg.s0; s <= seg.s1; s += 10) {
        const sp = spline.sampleAt(s);
        expect(Math.abs(sp.slope)).toBeLessThan(1e-9);
      }
      expect(spline.sampleAt(seg.s0).y).toBeCloseTo(spline.sampleAt(seg.s1).y, 6);
    }
  });

  it('tunnelBlendAt halus dari 0 di luar ke 1 di dalam dengan 0,5 di bidang portal', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 8, route: 'random' });
    const seg = spline.segments[4];
    expect(seg.tunnel).toBe(true);
    const mid = (seg.s0 + seg.s1) / 2;
    expect(spline.tunnelBlendAt(mid)).toBe(1);
    expect(spline.tunnelBlendAt(seg.s0)).toBeCloseTo(0.5, 10);
    expect(spline.tunnelBlendAt(seg.s1)).toBeCloseTo(0.5, 10);
    expect(spline.tunnelBlendAt(seg.s0 - TUNNEL_BLEND_FADE)).toBe(0);
    expect(spline.tunnelBlendAt(seg.s1 + TUNNEL_BLEND_FADE)).toBe(0);
    expect(spline.tunnelBlendAt(seg.s0 - TUNNEL_BLEND_FADE * 3)).toBe(0);
    expect(spline.tunnelBlendAt(seg.s1 + TUNNEL_BLEND_FADE * 3)).toBe(0);
    let prev = -1;
    for (let s = seg.s0 - TUNNEL_BLEND_FADE - 10; s <= seg.s0 + TUNNEL_BLEND_FADE + 10; s += 0.5) {
      const b = spline.tunnelBlendAt(s);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      expect(b).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = b;
    }
    for (let s = seg.s1 - TUNNEL_BLEND_FADE - 10; s <= seg.s1 + TUNNEL_BLEND_FADE + 10; s += 0.5) {
      const b = spline.tunnelBlendAt(s);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(prev + 1e-9);
      prev = b;
    }
    // fade 0 = step function tepat di batas
    expect(spline.tunnelBlendAt(seg.s0 - 0.01, 0)).toBe(0);
    expect(spline.tunnelBlendAt(seg.s0 + 0.01, 0)).toBe(1);
  });

  it('profil langit-langit terowongan menutup jalan dan cukup tinggi untuk lampu strip', () => {
    expect(TUNNEL_HALF_WIDTH).toBeGreaterThan(OUTER_BARRIER_X);
    expect(tunnelCeilingHeight(0)).toBeCloseTo(TUNNEL_WALL_HEIGHT + TUNNEL_ARCH_RISE, 10);
    expect(tunnelCeilingHeight(TUNNEL_HALF_WIDTH)).toBeCloseTo(TUNNEL_WALL_HEIGHT, 10);
    expect(tunnelCeilingHeight(TUNNEL_LIGHT_LATERAL)).toBeGreaterThan(HIGHWAY.gantryClearance + 1);
    for (let d = 0; d < TUNNEL_HALF_WIDTH; d += 0.5) {
      expect(tunnelCeilingHeight(d + 0.5)).toBeLessThanOrEqual(tunnelCeilingHeight(d) + 1e-9);
    }
  });
});

describe('RoadSpline elevasi (Langkah 4.5)', () => {
  it('jalan straightOnly tetap datar Y = 0', () => {
    const spline = new RoadSpline({ straightOnly: true, initialChunks: 4 });
    for (const s of [0, 37, 250, 500, 875]) {
      const sp = spline.sampleAt(s);
      expect(sp.y).toBeCloseTo(0, 12);
      expect(sp.slope).toBeCloseTo(0, 12);
      expect(sp.pitch).toBeCloseTo(0, 12);
    }
  });

  it('elevation:false memaksa jalan datar', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 4, elevation: false });
    expect(spline.segments.every((seg) => seg.peakGrade === 0)).toBe(true);
    expect(spline.sampleAt(875).y).toBe(0);
  });

  it('profil elevasi ber-seed memiliki gradien <= MAX_GRADE dan kontinu C1 antar chunk', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 8, route: 'random' });
    expect(spline.elevation).toBe(true);
    expect(spline.segments.some((seg) => seg.peakGrade !== 0)).toBe(true);
    for (const seg of spline.segments) {
      expect(Math.abs(seg.peakGrade)).toBeLessThanOrEqual(MAX_GRADE + 1e-12);
      expect(segmentGradeAt(seg, seg.s0)).toBeCloseTo(0, 10);
      expect(segmentGradeAt(seg, seg.s1)).toBeCloseTo(0, 10);
    }
    for (let s = 0; s <= spline.totalLength; s += 1.5) {
      const sp = spline.sampleAt(s);
      expect(Math.abs(sp.slope)).toBeLessThanOrEqual(MAX_GRADE + 1e-6);
      expect(sp.pitch).toBeCloseTo(Math.atan(sp.slope), 10);
      const eps = 1e-3;
      const a = spline.sampleAt(Math.max(0, s - eps));
      const b = spline.sampleAt(Math.min(spline.totalLength, s + eps));
      if (s > eps && s < spline.totalLength - eps) {
        const fd = (b.y - a.y) / (2 * eps);
        expect(fd).toBeCloseTo(sp.slope, 3);
        expect(Math.abs(b.y - a.y)).toBeLessThan(1e-3);
      }
    }
    // Sambungan chunk: posisi, elevasi, dan slope tidak melompat
    for (const seg of spline.segments.slice(1)) {
      const s = seg.s0;
      const l = spline.sampleAt(s - 1e-4);
      const r = spline.sampleAt(s + 1e-4);
      expect(r.y - l.y).toBeLessThan(1e-4);
      expect(r.slope - l.slope).toBeLessThan(1e-3);
      expect(r.x).toBeCloseTo(l.x, 3);
      expect(r.z).toBeCloseTo(l.z, 3);
    }
  });

  it('project mengembalikan elevasi sampel yang sama dengan sampleAt', () => {
    const spline = new RoadSpline({ seed: 99, initialChunks: 6, elevation: true });
    const sp = spline.sampleAt(612.5);
    const proj = spline.project(sp.x + 4 * sp.nx, sp.z + 4 * sp.nz, 600);
    expect(proj.s).toBeCloseTo(612.5, 2);
    expect(proj.sample.y).toBeCloseTo(sp.y, 2);
    expect(proj.sample.slope).toBeCloseTo(sp.slope, 3);
  });
});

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

  it('collideSpline mengisi out-param kontak tembok pada tikungan', () => {
    const spline = new RoadSpline({ seed: 2026, straightOnly: false, elevation: false, initialChunks: 8 });
    const curveSeg = spline.segments.find((seg) => seg.kind === 'curve')!;
    const s = (curveSeg.s0 + curveSeg.s1) * 0.5;
    const sp = spline.sampleAt(s);
    const contact = emptyWallContact();
    // Taruh mobil di luar pembatas luar dengan laju mengarah ke dinding.
    const outsideD = OUTER_BARRIER_X + 0.2;
    const S = createState(sp.x + outsideD * sp.nx, sp.z + outsideD * sp.nz, sp.yaw + 0.5);
    S.u = 15;
    const nextHint = collideSpline(S, spline, s, DEFAULT_SPEC, contact);
    expect(contact.hit).toBe(true);
    // Normal dorongan harus melawan arah keluar (berlawanan normal jalan lokal).
    expect(contact.nx * sp.nx + contact.nz * sp.nz).toBeLessThan(-0.5);
    expect(Math.hypot(contact.nx, contact.nz)).toBeCloseTo(1, 6);
    expect(contact.impactKmh).toBeGreaterThan(0);
    expect(Number.isFinite(contact.slideKmh)).toBe(true);
    expect(Number.isFinite(nextHint)).toBe(true);

    // Validasi keluar dari spline: kontak tembok bersih di tengah jalan.
    const mid = spline.sampleAt(s);
    const inside = createState(mid.x + 6.325 * mid.nx, mid.z + 6.325 * mid.nz, mid.yaw);
    collideSpline(inside, spline, s, DEFAULT_SPEC, contact);
    expect(contact.hit).toBe(false);
  });

  it('kontinuitas C2 kelengkungan dan sambungan posisi/yaw antar chunk berbasis seed', () => {
    const s1 = new RoadSpline({ seed: 2026, initialChunks: 8, route: 'random' });
    const s2 = new RoadSpline({ seed: 2026, initialChunks: 8, route: 'random' });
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

  it('tidak bisa menembus median atau guardrail di tikungan pada berbagai sudut dan kecepatan', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 6 });
    const curveSeg = spline.segments.find((seg) => seg.kind === 'curve');
    expect(curveSeg).toBeDefined();
    const midS = (curveSeg!.s0 + curveSeg!.s1) * 0.5;
    const sp = spline.sampleAt(midS);

    const speedsKmh = [60, 120, 200];
    const anglesDeg = [10, 30, 60];
    const dt = 1 / 240;

    for (const kmh of speedsKmh) {
      const v = kmh / 3.6;
      for (const deg of anglesDeg) {
        const rad = (deg * Math.PI) / 180;

        // 1. Tabrak guardrail luar (d > 0) di tikungan
        const dOuter = OUTER_BARRIER_X - 1.2;
        const sOuter = createState(sp.x + dOuter * sp.nx, sp.z + dOuter * sp.nz, sp.yaw - rad);
        sOuter.u = v;
        let hintOuter = midS;
        for (let step = 0; step < 60; step++) {
          stepCar(sOuter, dt, { thr: 0, brk: 0, steer: 0, hand: 0 }, DEFAULT_TUNING, DEFAULT_SPEC);
          hintOuter = collideSpline(sOuter, spline, hintOuter);
          const proj = spline.project(sOuter.x, sOuter.z, hintOuter);
          const corners = carCornerXs(proj.d, sOuter.psi - proj.sample.yaw);
          for (const c of corners) {
            expect(c).toBeLessThanOrEqual(OUTER_BARRIER_X + 1e-6);
            expect(c).toBeGreaterThanOrEqual(HIGHWAY.medianHalfW - 1e-6);
          }
          expect(Number.isFinite(sOuter.u)).toBe(true);
        }

        // 2. Tabrak median tengah (d > 0 menuju d = medianHalfW) di tikungan
        const dMed = HIGHWAY.medianHalfW + 1.2;
        const sMed = createState(sp.x + dMed * sp.nx, sp.z + dMed * sp.nz, sp.yaw + rad);
        sMed.u = v;
        let hintMed = midS;
        for (let step = 0; step < 60; step++) {
          stepCar(sMed, dt, { thr: 0, brk: 0, steer: 0, hand: 0 }, DEFAULT_TUNING, DEFAULT_SPEC);
          hintMed = collideSpline(sMed, spline, hintMed);
          const proj = spline.project(sMed.x, sMed.z, hintMed);
          const corners = carCornerXs(proj.d, sMed.psi - proj.sample.yaw);
          for (const c of corners) {
            expect(c).toBeGreaterThanOrEqual(HIGHWAY.medianHalfW - 1e-6);
            expect(c).toBeLessThanOrEqual(OUTER_BARRIER_X + 1e-6);
          }
          expect(Number.isFinite(sMed.u)).toBe(true);
        }
      }
    }
  });

  it('hasil physics dengan dan tanpa floating origin shift identik', () => {
    const splineA = new RoadSpline({ seed: 2026, initialChunks: 20 });
    const splineB = new RoadSpline({ seed: 2026, initialChunks: 20 });
    let hintA: number = SLICE_START.z;
    let hintB: number = SLICE_START.z;

    const simA = new Simulation(SLICE_START, (S) => {
      hintA = collideSpline(S, splineA, hintA);
    });
    const simB = new Simulation(SLICE_START, (S) => {
      hintB = collideSpline(S, splineB, hintB);
    });

    const inp = { thr: 0.9, brk: 0, steer: 0.04, hand: 0 };
    simA.state.u = 45;
    simB.state.u = 45;
    simA.state.gear = 4;
    simB.state.gear = 4;
    simA.state.w = [136, 136, 136, 136];
    simB.state.w = [136, 136, 136, 136];
    simA.input = inp;
    simB.input = inp;

    let shifts = 0;
    for (let i = 0; i < 600; i++) {
      simA.advance(1 / 60);
      simB.advance(1 / 60);
      if (Math.hypot(simB.state.x, simB.state.z) > 300) {
        const dx = Math.round(simB.state.x);
        const dz = Math.round(simB.state.z);
        simB.shiftOrigin(dx, dz);
        splineB.shiftOrigin(dx, dz);
        shifts++;
      }
    }

    expect(shifts).toBeGreaterThan(0);
    expect(simB.state.x + simB.originX).toBeCloseTo(simA.state.x, 8);
    expect(simB.state.z + simB.originZ).toBeCloseTo(simA.state.z, 8);
    expect(simB.state.psi).toBeCloseTo(simA.state.psi, 10);
    expect(simB.state.u).toBeCloseTo(simA.state.u, 10);
    expect(simB.state.v).toBeCloseTo(simA.state.v, 10);
    expect(simB.state.r).toBeCloseTo(simA.state.r, 10);
  });

  it('simulasi 50 km dengan floating origin tetap stabil dan presisi lokal terjaga', () => {
    const spline = new RoadSpline({ seed: 2026, initialChunks: 10 });
    let hintS: number = SLICE_START.z;
    const sim = new Simulation(SLICE_START, (S) => {
      while (hintS + 750 > spline.totalLength) spline.appendChunk();
      hintS = collideSpline(S, spline, hintS);
    });
    sim.state.u = 55.56;
    sim.state.gear = 6;
    sim.state.w = [168, 168, 168, 168];

    const dt = 1 / 240;
    let shifts = 0;
    let maxLocalDist = 0;

    // ~910 detik pada ~55,5 m/s -> > 50.000 m
    for (let step = 0; step < 240 * 910; step++) {
      const look = spline.sampleAt(hintS + 20);
      const targetHeading = Math.atan2(
        look.x + SLICE_START.x * look.nx - sim.state.x,
        look.z + SLICE_START.x * look.nz - sim.state.z,
      );
      let err = targetHeading - sim.state.psi;
      while (err > Math.PI) err -= 2 * Math.PI;
      while (err < -Math.PI) err += 2 * Math.PI;

      sim.input = {
        thr: sim.state.u < 55.56 ? 0.65 : 0,
        brk: 0,
        steer: Math.max(-1, Math.min(1, err * 6)),
        hand: 0,
      };
      sim.advance(dt);

      const localDist = Math.hypot(sim.state.x, sim.state.z);
      maxLocalDist = Math.max(maxLocalDist, localDist);
      if (localDist > 2000) {
        const dx = Math.round(sim.state.x);
        const dz = Math.round(sim.state.z);
        sim.shiftOrigin(dx, dz);
        spline.shiftOrigin(dx, dz);
        shifts++;
      }
      if (hintS >= 50000) break;
    }

    expect(hintS).toBeGreaterThanOrEqual(50000);
    expect(shifts).toBeGreaterThanOrEqual(15);
    expect(maxLocalDist).toBeLessThanOrEqual(2050);
    expect(Number.isFinite(sim.state.u)).toBe(true);
    const finalProj = spline.project(sim.state.x, sim.state.z, hintS);
    expect(Math.abs(finalProj.d)).toBeLessThanOrEqual(OUTER_BARRIER_X);
  });
});
