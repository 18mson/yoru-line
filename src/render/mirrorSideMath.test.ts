import { describe, expect, it } from 'vitest';
import {
  MIRROR_SIDE_QUAD_WIDTH,
  MIRROR_SIDE_RESPONSE,
  MIRROR_SIDE_SHIFT_X,
  MIRROR_SIDE_STREAK_LENGTH,
  MIRROR_SIDE_STREAK_WIDTH,
  mirrorSideQuad,
  mirrorSideTarget,
  mirrorSideTransform,
  smoothMirrorSide,
} from './mirrorSideMath';

describe('refleksi lampu belakang dinamis POV samping', () => {
  it('kamera belakang = dua refleksi, kamera samping = satu sisi dekat', () => {
    expect(mirrorSideTarget(0, -6.2, 0)).toBeCloseTo(0, 6);
    const left = mirrorSideTarget(5.2, 0, 0);
    expect(left).toBeGreaterThan(0.95);
    const right = mirrorSideTarget(-5.2, 0, 0);
    expect(right).toBeLessThan(-0.95);
  });

  it('nilai sisi mengikuti yaw mobil', () => {
    // Kamera tetap di -Z dunia; mobil berputar 90° sehingga kamera ada di samping.
    // psi +90° membuat sumbu +X lokal = -Z dunia, jadi kamera berada di sisi +X mobil.
    expect(mirrorSideTarget(0, -5.2, Math.PI / 2)).toBeGreaterThan(0.95);
    expect(mirrorSideTarget(0, -5.2, -Math.PI / 2)).toBeLessThan(-0.95);
  });

  it('transisi halus dan monoton tanpa lonjakan', () => {
    let v = 0;
    const target = 1;
    let prev = 0;
    for (let i = 0; i < 120; i++) {
      v = smoothMirrorSide(v, target, 1 / 60);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v - prev).toBeLessThan(0.3);
      prev = v;
    }
    expect(v).toBe(1);
    expect(MIRROR_SIDE_RESPONSE).toBeGreaterThan(0);
  });

  it('sisi samping menipiskan refleksi, menggeser ke lampu dekat, dan memudarkan sisi jauh', () => {
    const rear = mirrorSideTransform(0);
    expect(rear.widthScale).toBe(1);
    expect(rear.lengthScale).toBe(1);
    expect(rear.farKeep).toBe(1);
    expect(rear.shiftX).toBe(0);
    const left = mirrorSideTransform(1);
    expect(left.widthScale).toBeCloseTo(MIRROR_SIDE_STREAK_WIDTH, 6);
    expect(left.widthScale).toBeLessThan(0.5);
    expect(left.lengthScale).toBeCloseTo(MIRROR_SIDE_STREAK_LENGTH, 6);
    expect(left.lengthScale).toBeLessThan(0.5);
    expect(left.farKeep).toBe(0);
    expect(left.shiftX).toBeCloseTo(MIRROR_SIDE_SHIFT_X, 6);
    const right = mirrorSideTransform(-1);
    expect(right.shiftX).toBeCloseTo(-MIRROR_SIDE_SHIFT_X, 6);
    const quad = mirrorSideQuad(1);
    expect(quad.widthScale).toBeCloseTo(MIRROR_SIDE_QUAD_WIDTH, 6);
    expect(quad.farKeep).toBe(0);
    const mid = mirrorSideTransform(0.5);
    expect(mid.farKeep).toBeGreaterThan(0);
    expect(mid.widthScale).toBeGreaterThan(MIRROR_SIDE_STREAK_WIDTH);
    expect(mid.lengthScale).toBeGreaterThan(MIRROR_SIDE_STREAK_LENGTH);
  });
});
