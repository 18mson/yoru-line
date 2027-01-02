import { describe, expect, it } from 'vitest';
import { computeCinematicMenuCamera } from './cinematicCamera';

describe('computeCinematicMenuCamera', () => {
  it('menghasilkan posisi kamera terikat aman di sekitar mobil dan FOV sinematik', () => {
    for (let t = 0; t <= 30; t += 2) {
      const p = computeCinematicMenuCamera({
        carX: 6.325,
        carY: 0,
        carZ: 100,
        carPsi: 0,
        timeSec: t,
      });
      const dist = Math.hypot(p.camX - 6.325, p.camZ - 100);
      expect(dist).toBeGreaterThan(3.8);
      expect(dist).toBeLessThan(5.2);
      expect(p.camY).toBeGreaterThan(0.7);
      expect(p.camY).toBeLessThan(1.5);
      expect(p.fov).toBeGreaterThanOrEqual(47);
      expect(p.fov).toBeLessThanOrEqual(53);
      // Selalu berada di sisi +X mobil (di dalam dek jalan tol kiri)
      expect(p.camX).toBeGreaterThan(6.325);
      expect(p.camX).toBeLessThan(12.5);
    }
  });

  it('mengikuti heading mobil (yaw) saat di tikungan', () => {
    const straight = computeCinematicMenuCamera({ carX: 0, carY: 0, carZ: 0, carPsi: 0, timeSec: 7 });
    const turned = computeCinematicMenuCamera({ carX: 0, carY: 0, carZ: 0, carPsi: Math.PI / 2, timeSec: 7 });
    expect(turned.camX).toBeCloseTo(straight.camZ, 4);
    expect(turned.camZ).toBeCloseTo(-straight.camX, 4);
  });
});
