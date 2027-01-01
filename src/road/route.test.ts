import { describe, expect, it } from 'vitest';
import {
  CHUNK_LEN,
  MAX_GRADE,
  MIN_CURVE_RADIUS,
  RoadSpline,
  TUNNEL_BLEND_FADE,
  segmentCurvatureAt,
  segmentGradeAt,
} from './spline';
import {
  ROUTE_CHUNK_COUNT,
  ROUTE_CHUNK_LEN,
  ROUTE_LENGTH,
  ROUTE_TABLE,
  routeChunkAtS,
  routeChunkIndexAtS,
  routeSectorAtS,
  routeSectorSpanAtS,
} from './route';

describe('rute tetap Tahap A', () => {
  it('tabel 12 km berisi 48 chunk eksplisit dengan radius, arah, gradien, tunnel, sektor', () => {
    expect(ROUTE_CHUNK_LEN).toBe(CHUNK_LEN);
    expect(ROUTE_CHUNK_COUNT).toBe(48);
    expect(ROUTE_TABLE).toHaveLength(ROUTE_CHUNK_COUNT);
    expect(ROUTE_LENGTH).toBe(12000);
    for (const chunk of ROUTE_TABLE) {
      expect(Object.keys(chunk).sort()).toEqual(['direction', 'grade', 'radius', 'sector', 'tunnel']);
      expect(['kota', 'terowongan', 'teluk', 'distrik-lama']).toContain(chunk.sector);
      if (chunk.radius === 0) {
        expect(chunk.direction).toBe(0);
      } else {
        expect(Math.abs(chunk.direction)).toBe(1);
        expect(chunk.radius).toBeGreaterThanOrEqual(MIN_CURVE_RADIUS);
      }
      expect(Math.abs(chunk.grade)).toBeLessThanOrEqual(MAX_GRADE);
      expect(chunk.tunnel).toBe(chunk.sector === 'terowongan');
    }
  });

  it('panjang tiap sektor sesuai 3, 2, 4, 3 km berurutan dan berulang', () => {
    const runs: { sector: string; lengthM: number }[] = [];
    for (const chunk of ROUTE_TABLE) {
      const last = runs[runs.length - 1];
      if (last && last.sector === chunk.sector) last.lengthM += ROUTE_CHUNK_LEN;
      else runs.push({ sector: chunk.sector, lengthM: ROUTE_CHUNK_LEN });
    }
    expect(runs).toEqual([
      { sector: 'kota', lengthM: 3000 },
      { sector: 'terowongan', lengthM: 2000 },
      { sector: 'teluk', lengthM: 4000 },
      { sector: 'distrik-lama', lengthM: 3000 },
    ]);

    const boundaries: [number, string][] = [
      [0, 'kota'],
      [2999.9, 'kota'],
      [3000, 'terowongan'],
      [4999.9, 'terowongan'],
      [5000, 'teluk'],
      [8999.9, 'teluk'],
      [9000, 'distrik-lama'],
      [11999.9, 'distrik-lama'],
      [12000, 'kota'],
      [15000, 'terowongan'],
      [17000, 'teluk'],
      [21000, 'distrik-lama'],
    ];
    for (const [s, sector] of boundaries) {
      expect(routeSectorAtS(s)).toBe(sector);
    }
    expect(routeChunkIndexAtS(0)).toBe(0);
    expect(routeChunkIndexAtS(ROUTE_LENGTH)).toBe(0);
    expect(routeChunkAtS(ROUTE_LENGTH + 260)).toBe(ROUTE_TABLE[1]);
  });

  it('routeSectorSpanAtS memberi sektor, sektor berikut, dan sisa jarak melintasi batas & putaran', () => {
    expect(routeSectorSpanAtS(0)).toEqual({ sector: 'kota', nextSector: 'terowongan', remainingM: 3000 });
    expect(routeSectorSpanAtS(2999)).toEqual({ sector: 'kota', nextSector: 'terowongan', remainingM: 1 });
    expect(routeSectorSpanAtS(3000)).toEqual({ sector: 'terowongan', nextSector: 'teluk', remainingM: 2000 });
    expect(routeSectorSpanAtS(5000)).toEqual({ sector: 'teluk', nextSector: 'distrik-lama', remainingM: 4000 });
    expect(routeSectorSpanAtS(9000)).toEqual({ sector: 'distrik-lama', nextSector: 'kota', remainingM: 3000 });
    expect(routeSectorSpanAtS(11999)).toEqual({ sector: 'distrik-lama', nextSector: 'kota', remainingM: 1 });
    expect(routeSectorSpanAtS(12000)).toEqual({ sector: 'kota', nextSector: 'terowongan', remainingM: 3000 });
    expect(routeSectorSpanAtS(12500).remainingM).toBe(2500);
    expect(routeSectorSpanAtS(17450)).toEqual({ sector: 'teluk', nextSector: 'distrik-lama', remainingM: 3550 });
    expect(routeSectorSpanAtS(-500)).toEqual({ sector: 'kota', nextSector: 'terowongan', remainingM: 3000 });
  });

  it('memiliki ciri tiap sektor: S-bend kota, satu tikungan tajam terowongan, teluk lurus, distrik naik-turun', () => {
    const kota = ROUTE_TABLE.slice(0, 12);
    expect(kota.some((c) => c.direction > 0)).toBe(true);
    expect(kota.some((c) => c.direction < 0)).toBe(true);

    const tunnel = ROUTE_TABLE.slice(12, 20);
    expect(tunnel.every((c) => c.tunnel && c.grade === 0)).toBe(true);
    const sharp = tunnel.filter((c) => c.radius === MIN_CURVE_RADIUS);
    expect(sharp.length).toBeGreaterThan(0);
    expect(new Set(sharp.map((c) => c.direction)).size).toBe(1);

    const bay = ROUTE_TABLE.slice(20, 36);
    expect(bay.every((c) => c.radius === 0 && c.direction === 0 && c.grade === 0 && !c.tunnel)).toBe(true);

    const district = ROUTE_TABLE.slice(36, 48);
    expect(district.some((c) => c.grade > 0)).toBe(true);
    expect(district.some((c) => c.grade < 0)).toBe(true);
    expect(district.every((c) => c.radius > 0)).toBe(true);
    expect(Math.abs(district.reduce((sum, c) => sum + c.grade, 0))).toBeLessThan(1e-12);
  });

  it('rute deterministik tanpa terpengaruh seed dan mengulang tabel tiap 12 km', () => {
    const a = new RoadSpline({ seed: 1, initialChunks: ROUTE_CHUNK_COUNT + 2 });
    const b = new RoadSpline({ seed: 999, initialChunks: ROUTE_CHUNK_COUNT + 2 });
    for (let i = 0; i < a.segments.length; i++) {
      const expected = ROUTE_TABLE[i % ROUTE_CHUNK_COUNT];
      const seg = a.segments[i];
      expect(seg.sector).toBe(expected.sector);
      expect(seg.tunnel).toBe(expected.tunnel);
      expect(seg.peakGrade).toBeCloseTo(expected.grade, 12);
      expect(seg.peakCurvature).toBeCloseTo(expected.direction / (expected.radius || Infinity), 12);
      if (expected.radius === 0) expect(seg.peakCurvature).toBe(0);
    }
    expect(a.segments[ROUTE_CHUNK_COUNT].peakCurvature).toBe(a.segments[0].peakCurvature);
    expect(a.segments[ROUTE_CHUNK_COUNT].peakGrade).toBe(a.segments[0].peakGrade);
    expect(a.segments[ROUTE_CHUNK_COUNT].sector).toBe(a.segments[0].sector);

    for (const s of [0, 123.5, 3125, 6400, 10250, 11999, 12250, 12750]) {
      const sa = a.sampleAt(s);
      const sb = b.sampleAt(s);
      expect(sa.x).toBe(sb.x);
      expect(sa.z).toBe(sb.z);
      expect(sa.y).toBe(sb.y);
      expect(sa.yaw).toBe(sb.yaw);
      expect(sa.slope).toBe(sb.slope);
      expect(sa.curvature).toBe(sb.curvature);
    }
  });

  it('sambungan ulang 12 km mulus: posisi, yaw, kelengkungan, dan gradien kontinu', () => {
    const spline = new RoadSpline({ initialChunks: ROUTE_CHUNK_COUNT + 4 });
    const seam = ROUTE_LENGTH;
    const eps = 1e-4;
    const l = spline.sampleAt(seam - eps);
    const r = spline.sampleAt(seam + eps);
    expect(Math.hypot(r.x - l.x, r.z - l.z)).toBeLessThan(2.5 * eps);
    expect(Math.abs(r.yaw - l.yaw)).toBeLessThan(1e-5);
    expect(Math.abs(r.y - l.y)).toBeLessThan(1e-4);
    expect(Math.abs(r.slope - l.slope)).toBeLessThan(1e-4);
    expect(Math.abs(l.curvature)).toBeLessThan(1e-3);
    expect(Math.abs(r.curvature)).toBeLessThan(1e-3);

    // Setiap batas chunk (termasuk 12 km dan putaran berikutnya) kontinu dan k/g = 0.
    for (const seg of spline.segments.slice(1)) {
      const s = seg.s0;
      const prev = spline.sampleAt(s - eps);
      const next = spline.sampleAt(s + eps);
      expect(Math.hypot(next.x - prev.x, next.z - prev.z)).toBeLessThan(1e-3);
      expect(Math.abs(next.yaw - prev.yaw)).toBeLessThan(1e-5);
      expect(Math.abs(next.y - prev.y)).toBeLessThan(1e-4);
      expect(Math.abs(next.slope - prev.slope)).toBeLessThan(1e-4);
      expect(segmentCurvatureAt(seg, seg.s0)).toBeCloseTo(0, 10);
      expect(segmentCurvatureAt(seg, seg.s1)).toBeCloseTo(0, 10);
      expect(segmentGradeAt(seg, seg.s0)).toBeCloseTo(0, 10);
      expect(segmentGradeAt(seg, seg.s1)).toBeCloseTo(0, 10);
    }

    // Elevasi kembali ke awal setelah satu putaran 12 km (net gradien nol).
    expect(spline.sampleAt(ROUTE_LENGTH).y).toBeCloseTo(spline.sampleAt(0).y, 6);
    expect(spline.sampleAt(ROUTE_LENGTH * 2).y).toBeCloseTo(spline.sampleAt(0).y, 6);
  });

  it('terowongan 2 km memakai satu rangkaian blend tanpa jeda dan tepi mulut 0,5', () => {
    const spline = new RoadSpline({ initialChunks: ROUTE_CHUNK_COUNT });
    const start = 3000;
    const end = 5000;
    expect(spline.tunnelBlendAt(start - TUNNEL_BLEND_FADE - 1)).toBe(0);
    expect(spline.tunnelBlendAt(start)).toBeCloseTo(0.5, 10);
    expect(spline.tunnelBlendAt(end)).toBeCloseTo(0.5, 10);
    expect(spline.tunnelBlendAt(end + TUNNEL_BLEND_FADE + 1)).toBe(0);
    for (let s = start + TUNNEL_BLEND_FADE; s <= end - TUNNEL_BLEND_FADE; s += 100) {
      expect(spline.tunnelBlendAt(s)).toBe(1);
    }
  });

  it('floating origin tetap bekerja pada rute berulang', () => {
    const spline = new RoadSpline({ initialChunks: ROUTE_CHUNK_COUNT + 2 });
    const before = spline.sampleAt(12500);
    spline.shiftOrigin(120, -80);
    const after = spline.sampleAt(12500);
    expect(after.x).toBeCloseTo(before.x - 120, 9);
    expect(after.z).toBeCloseTo(before.z + 80, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(after.yaw).toBeCloseTo(before.yaw, 12);
  });
});
