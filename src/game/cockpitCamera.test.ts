import { describe, expect, it } from 'vitest';
import {
  COCKPIT_BASE_FOV,
  COCKPIT_EYE,
  COCKPIT_FOV_PER_SPEED,
  COCKPIT_SPEED_FOV,
  cockpitFov,
} from './cockpitCamera';

describe('kamera POV kokpit', () => {
  it('mata berada di sisi pengemudi dalam kabin (kiri, setinggi mata, sedikit di belakang setir)', () => {
    expect(COCKPIT_EYE[0]).toBeGreaterThan(0.25);
    expect(COCKPIT_EYE[0]).toBeLessThan(0.5);
    expect(COCKPIT_EYE[1]).toBeGreaterThan(0.75);
    expect(COCKPIT_EYE[1]).toBeLessThan(0.95);
    expect(COCKPIT_EYE[2]).toBeGreaterThan(-0.35);
    expect(COCKPIT_EYE[2]).toBeLessThan(0);
  });

  it('FOV melebar terbatas mengikuti kecepatan dan menerima tendangan tabrakan', () => {
    expect(cockpitFov(0, 0)).toBe(COCKPIT_BASE_FOV);
    expect(cockpitFov(20, 0)).toBeCloseTo(COCKPIT_BASE_FOV + 20 * COCKPIT_FOV_PER_SPEED, 6);
    expect(cockpitFov(200, 0)).toBe(COCKPIT_BASE_FOV + COCKPIT_SPEED_FOV);
    expect(cockpitFov(-5, 0)).toBe(COCKPIT_BASE_FOV);
    expect(cockpitFov(10, 2.5)).toBeCloseTo(COCKPIT_BASE_FOV + 10 * COCKPIT_FOV_PER_SPEED + 2.5, 6);
  });
});
