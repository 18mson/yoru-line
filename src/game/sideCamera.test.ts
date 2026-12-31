import { describe, expect, it } from 'vitest';
import { SIDE_CAM_DIST, SIDE_CAM_HEIGHT, sideCamEase, sideCamOffset, smoothSideBlend } from './sideCamera';

describe('kamera samping J/L', () => {
  it('pergeseran halus: tidak instan, monoton menuju target, lalu tiba', () => {
    let v = 0;
    const first = smoothSideBlend(v, 1, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.3);
    v = first;
    for (let i = 0; i < 120; i++) {
      const next = smoothSideBlend(v, 1, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(v);
      v = next;
    }
    expect(v).toBe(1);
    v = smoothSideBlend(v, 0, 1 / 60);
    expect(v).toBeLessThan(1);
    expect(v).toBeGreaterThan(0.7);
  });

  it('easing 0..1 simetris dan offset mengarah ke kiri untuk J, kanan untuk L', () => {
    expect(sideCamEase(0)).toBe(0);
    expect(sideCamEase(1)).toBe(1);
    expect(sideCamEase(-1)).toBe(1);
    expect(sideCamEase(0.5)).toBeCloseTo(0.5, 6);
    const left = sideCamOffset(-1, 0);
    expect(left.x).toBeCloseTo(SIDE_CAM_DIST, 6);
    expect(left.z).toBeCloseTo(0, 6);
    expect(left.weight).toBe(1);
    const right = sideCamOffset(1, 0);
    expect(right.x).toBeCloseTo(-SIDE_CAM_DIST, 6);
    expect(right.z).toBeCloseTo(0, 6);
    expect(right.weight).toBe(1);
    const yawLeft = sideCamOffset(-1, Math.PI / 2);
    expect(yawLeft.x).toBeCloseTo(0, 6);
    expect(yawLeft.z).toBeCloseTo(-SIDE_CAM_DIST, 6);
    expect(SIDE_CAM_HEIGHT).toBeGreaterThan(1);
    expect(sideCamOffset(0, 1.2).weight).toBe(0);
  });
});
