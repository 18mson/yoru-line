import { describe, expect, it } from 'vitest';
import {
  COCKPIT_BASE_FOV,
  COCKPIT_EYE,
  COCKPIT_LOOK_AHEAD,
  COCKPIT_LOOK_DOWN,
} from '../game/cockpitCamera';
import {
  MIRROR_FACES, REAR_MIRROR_FOV_DEG, mirrorRearUv, rearProjectionUv, type MirrorSide,
} from './cockpitMirrors';

describe('mirrorRearUv', () => {
  const sides: MirrorSide[] = ['left', 'right', 'center'];

  it('lurus ke belakang tepat di tengah tekstur kamera belakang', () => {
    const [u, v] = rearProjectionUv(0, 0);
    expect(u).toBeCloseTo(0.5, 6);
    expect(v).toBeCloseTo(0.5, 6);
  });

  it('spion kiri memantulkan sisi kiri belakang (U > 0.5), kanan sisi kanan (U < 0.5), tengah di tengah', () => {
    const l = mirrorRearUv('left', 0.897, 0.75);
    const r = mirrorRearUv('right', -0.885, 0.75);
    const c = mirrorRearUv('center', 0.012, 0.94);
    expect(l[0]).toBeGreaterThan(0.55);
    expect(l[0]).toBeLessThan(0.9);
    expect(r[0]).toBeLessThan(0.45);
    expect(r[0]).toBeGreaterThan(0.1);
    expect(c[0]).toBeCloseTo(0.5, 1);
    expect(c[0]).toBeGreaterThan(0.3);
    expect(c[0]).toBeLessThan(0.7);
  });

  it('horizon berada di sepertiga atas cermin, atas=cakrawala dan bawah=jalan belakang (tidak menunduk)', () => {
    for (const side of sides) {
      const f = MIRROR_FACES[side];
      const xMid = (f.xMin + f.xMax) / 2;
      const [uTop, vTop] = mirrorRearUv(side, xMid, f.yMax);
      const [uBottom, vBottom] = mirrorRearUv(side, xMid, f.yMin);
      expect(uTop).toBeCloseTo(uBottom, 6);
      expect(vTop).toBeLessThan(0.5);
      expect(vBottom).toBeGreaterThan(0.5);
      const horizonFraction = (0.5 - vTop) / (vBottom - vTop);
      expect(horizonFraction, `${side} horizon`).toBeGreaterThan(0.2);
      expect(horizonFraction, `${side} horizon`).toBeLessThan(0.42);
    }
  });

  it('tepi luar spion kiri memandang lebih ke kiri (U lebih besar) daripada tepi dalam', () => {
    const f = MIRROR_FACES.left;
    const yMid = (f.yMin + f.yMax) / 2;
    const inner = mirrorRearUv('left', f.xMin, yMid);
    const outer = mirrorRearUv('left', f.xMax, yMid);
    expect(outer[0]).toBeGreaterThan(inner[0]);
    expect(outer[1]).toBeCloseTo(inner[1], 6);
  });

  it('tepi luar spion kanan memandang lebih ke kanan (U lebih kecil) daripada tepi dalam', () => {
    const f = MIRROR_FACES.right;
    const yMid = (f.yMin + f.yMax) / 2;
    const outer = mirrorRearUv('right', f.xMin, yMid);
    const inner = mirrorRearUv('right', f.xMax, yMid);
    expect(outer[0]).toBeLessThan(inner[0]);
    expect(outer[1]).toBeCloseTo(inner[1], 6);
  });

  it('semua sudut cermin berada di dalam tekstur 0..1', () => {
    for (const side of sides) {
      const f = MIRROR_FACES[side];
      for (const x of [f.xMin, f.xMax]) {
        for (const y of [f.yMin, f.yMax]) {
          const [u, v] = mirrorRearUv(side, x, y);
          expect(u).toBeGreaterThanOrEqual(0);
          expect(u).toBeLessThanOrEqual(1);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('FOV kamera belakang cukup lebar untuk menjangkau semua spion', () => {
    expect(REAR_MIRROR_FOV_DEG).toBeGreaterThan(30);
    expect(REAR_MIRROR_FOV_DEG).toBeLessThan(60);
  });

  it('cermin tengah tampil utuh di bingkai POV kokpit (tidak terpotong tepi layar)', () => {
    const eye = COCKPIT_EYE;
    const fy = -COCKPIT_LOOK_DOWN;
    const fz = COCKPIT_LOOK_AHEAD;
    const len = Math.hypot(fy, fz);
    const fwdY = fy / len;
    const fwdZ = fz / len;
    // Vektor kanan kamera = fwd × up; up = (0,1,0) → kanan = (-fwdZ, 0, 0) saat mobil lurus.
    const focal = 1 / Math.tan((COCKPIT_BASE_FOV * Math.PI) / 360);
    const c = MIRROR_FACES.center;
    const corners: Array<[number, number, number]> = [];
    for (const x of [c.xMin, c.xMax]) {
      for (const y of [c.yMin, c.yMax]) {
        for (const z of [0.111, 0.178]) corners.push([x, y, z]);
      }
    }
    for (const aspect of [1.425, 16 / 9, 4 / 3]) {
      for (const [x, y, z] of corners) {
        const vx = eye[0] - x; // komponen sepanjang sisi kanan (-X)
        const vy = y - eye[1];
        const vz = z - eye[2];
        const depth = vz * fwdZ + vy * fwdY;
        const nx = (vx / depth) * (focal / aspect);
        const ny = ((vy * fwdZ - vz * fwdY) / depth) * focal;
        expect(Math.abs(nx), `nx aspect ${aspect}`).toBeLessThan(0.95);
        expect(Math.abs(ny), `ny aspect ${aspect}`).toBeLessThan(0.95);
      }
    }
  });
});
