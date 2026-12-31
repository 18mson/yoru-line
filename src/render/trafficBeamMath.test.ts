import { describe, expect, it } from 'vitest';
import {
  BEAM_INDICES_PER_CAR,
  BEAM_LIFT,
  BEAM_SEGMENTS,
  BEAM_VERTS_PER_CAR,
  fillBeamIndices,
  fillBeamStrip,
  fillBeamUvs,
} from './trafficBeamMath';

describe('trafficBeamMath', () => {
  it('kolam cahaya tetap rendah di atas aspal sehingga tidak memotong bodi/roda', () => {
    expect(BEAM_LIFT).toBeLessThanOrEqual(0.03);
    const out = new Float32Array(BEAM_VERTS_PER_CAR * 3);
    fillBeamStrip(out, 0, 4, 54, 0, 12, null);
    let maxY = -Infinity;
    let minY = Infinity;
    for (let i = 1; i < out.length; i += 3) {
      maxY = Math.max(maxY, out[i]);
      minY = Math.min(minY, out[i]);
    }
    // Bidang sebelumnya di 0,14 m; sekarang harus hanya beberapa cm di bawah lantai bodi (0,14 m).
    expect(maxY).toBeLessThan(0.03);
    expect(minY).toBeCloseTo(BEAM_LIFT, 6);
  });

  it('mengikuti elevasi jalan di sepanjang strip, bukan sekadar garis lurus ujung ke ujung', () => {
    const out = new Float32Array(BEAM_VERTS_PER_CAR * 3);
    const sample = (s: number) => ({
      x: 2,
      z: s,
      y: 0.2 * Math.sin(s * 0.15),
      nx: 1,
      nz: 0,
    });
    fillBeamStrip(out, 0, 10, 60, 1.5, 8, sample);
    for (let j = 0; j <= BEAM_SEGMENTS; j++) {
      const s = 10 + (50 * j) / BEAM_SEGMENTS;
      const o = j * 6;
      expect(out[o]).toBeCloseTo(2 + 1.5 - 4, 4);
      expect(out[o + 1]).toBeCloseTo(sample(s).y + BEAM_LIFT, 4);
      expect(out[o + 2]).toBeCloseTo(s, 4);
      expect(out[o + 3]).toBeCloseTo(2 + 1.5 + 4, 4);
      expect(out[o + 4]).toBeCloseTo(sample(s).y + BEAM_LIFT, 4);
      expect(out[o + 5]).toBeCloseTo(s, 4);
    }
  });

  it('tikungan memutar lebar strip mengikuti normal jalan', () => {
    const out = new Float32Array(BEAM_VERTS_PER_CAR * 3);
    const sample = (s: number) => ({ x: 0, z: s, y: 0, nx: Math.SQRT1_2, nz: Math.SQRT1_2 });
    fillBeamStrip(out, 0, 0, 10, 0, 2, sample);
    const o = 0;
    expect(out[o]).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(out[o + 2]).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(out[o + 3]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(out[o + 5]).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('uv dan indeks semua slot membentuk BEAM_SEGMENTS kuad per mobil', () => {
    const maxCars = 3;
    const uvs = new Float32Array(maxCars * BEAM_VERTS_PER_CAR * 2);
    fillBeamUvs(uvs, maxCars);
    expect(uvs.length).toBe(maxCars * BEAM_VERTS_PER_CAR * 2);
    // Baris dekat (j=0) v=1, baris jauh (j=SEG) v=0; kolom kiri u=0, kanan u=1.
    expect(uvs[0]).toBe(0);
    expect(uvs[1]).toBe(1);
    expect(uvs[2]).toBe(1);
    expect(uvs[3]).toBe(1);
    const lastRow = (BEAM_SEGMENTS * 2) * 2;
    expect(uvs[lastRow + 1]).toBe(0);
    expect(uvs[lastRow + 3]).toBe(0);

    const idx = new Uint16Array(maxCars * BEAM_INDICES_PER_CAR);
    fillBeamIndices(idx, maxCars);
    expect(idx.length).toBe(maxCars * BEAM_SEGMENTS * 6);
    const maxIdx = Math.max(...idx);
    expect(maxIdx).toBe(maxCars * BEAM_VERTS_PER_CAR - 1);
    // Slot kedua dimulai dari vertex offset satu mobil.
    expect(idx[BEAM_INDICES_PER_CAR]).toBe(BEAM_VERTS_PER_CAR);
  });

  it('tidak menghasilkan NaN untuk input ekstrem', () => {
    const out = new Float32Array(BEAM_VERTS_PER_CAR * 3);
    fillBeamStrip(out, 0, -100000, 100000, -12.5, 14, null);
    expect(out.every(Number.isFinite)).toBe(true);
  });
});
