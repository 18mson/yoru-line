import { describe, expect, it } from 'vitest';
import { composeWheelPose, quatAxisAngle, quatMul, rotateVec3 } from './wheelPose';

describe('composeWheelPose', () => {
  // Camber asli roda Car ~5,46° di sekitar Z, lalu geometri sudah diluruskan ke X lokal.
  const base = quatAxisAngle(0, 0, 1, (5.46 * Math.PI) / 180);

  it('poros roda (X lokal) tidak berubah saat roda berputar penuh', () => {
    const expected = rotateVec3(base, [1, 0, 0]);
    for (let k = 0; k < 8; k++) {
      const q = composeWheelPose(0, base, (k * Math.PI) / 4);
      const axis = rotateVec3(q, [1, 0, 0]);
      expect(axis[0]).toBeCloseTo(expected[0], 12);
      expect(axis[1]).toBeCloseTo(expected[1], 12);
      expect(axis[2]).toBeCloseTo(expected[2], 12);
    }
  });

  it('titik tapak berputar di lingkaran radius konstan tanpa goyang', () => {
    const point: [number, number, number] = [0, 0.27, 0];
    let prevAngle: number | null = null;
    for (let k = 0; k < 24; k++) {
      const q = composeWheelPose(0, base, (k * Math.PI) / 12);
      const p = rotateVec3(q, point);
      // Jarak ke bidang tegak lurus poros harus konstan (radius 0,27 m).
      const axis = rotateVec3(base, [1, 0, 0]);
      const proj = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
      const r = Math.hypot(p[0] - proj * axis[0], p[1] - proj * axis[1], p[2] - proj * axis[2]);
      expect(r).toBeCloseTo(0.27, 10);
      // Sumbu putar sejajar poros: komponen sepanjang poros tetap 0.
      expect(proj).toBeCloseTo(0, 10);
      prevAngle = k;
    }
    expect(prevAngle).toBe(23);
  });

  it('urutan salah (spin sebelum base) jelas membuat poros bergoyang', () => {
    // Dokumentasi regresi: compose spin * base membuat poros ikut berputar mengelilingi
    // sumbu X bodi, sehingga arah poros berubah sebesar ±sin(camber) ke arah Z.
    const spin = Math.PI / 2;
    const wrong = quatMul(quatAxisAngle(1, 0, 0, spin), base);
    const axis = rotateVec3(wrong, [1, 0, 0]);
    const expected = rotateVec3(base, [1, 0, 0]);
    expect(Math.hypot(axis[1] - expected[1], axis[2] - expected[2])).toBeGreaterThan(0.1);
  });
});

