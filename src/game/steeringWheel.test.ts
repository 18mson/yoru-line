import { describe, expect, it } from 'vitest';
import { quatAxisAngle, quatMul, rotateVec3, type QuatTuple } from '../render/wheelPose';
import {
  composeSteerWheelPose,
  shoulderFollowYaw,
  STEER_GRIP_CENTER_CM,
  STEER_GRIPS,
  STEER_RING,
  STEER_WHEEL_MAX_ANGLE,
  STEER_WHEEL_RATIO,
  steeringWheelAngle,
} from './steeringWheel';

describe('setir pemain: sudut & genggaman tangan', () => {
  it('sudut setir = steer * 3.6 dijepit ±2.3 rad dan simetris kiri/kanan', () => {
    expect(steeringWheelAngle(0)).toBe(0);
    expect(steeringWheelAngle(0.3)).toBeCloseTo(0.3 * STEER_WHEEL_RATIO, 6);
    expect(steeringWheelAngle(-0.3)).toBeCloseTo(-0.3 * STEER_WHEEL_RATIO, 6);
    expect(steeringWheelAngle(0.6)).toBeCloseTo(0.6 * STEER_WHEEL_RATIO, 6);
    expect(steeringWheelAngle(1.5)).toBe(STEER_WHEEL_MAX_ANGLE);
    expect(steeringWheelAngle(-1.5)).toBe(-STEER_WHEEL_MAX_ANGLE);
    expect(steeringWheelAngle(0.1)).toBeGreaterThan(0);
  });

  it('pose node = rotasi dasar * putaran sumbu Z lokal (+ = kiri)', () => {
    const base: QuatTuple = [0.987477, 0, 0, -0.157762];
    const zero = composeSteerWheelPose(base, 0);
    for (let i = 0; i < 4; i++) expect(zero[i]).toBeCloseTo(base[i], 12);
    const angle = 0.75;
    const pose = composeSteerWheelPose(base, angle);
    const expectPose = quatMul(base, quatAxisAngle(0, 0, 1, angle));
    for (let i = 0; i < 4; i++) expect(pose[i]).toBeCloseTo(expectPose[i], 12);
    // Sumbu Z lokal sendiri tidak berubah oleh putaran di sekelilingnya.
    const z = rotateVec3(pose, [0, 0, 1]);
    const zBase = rotateVec3(base, [0, 0, 1]);
    for (let i = 0; i < 3; i++) expect(z[i]).toBeCloseTo(zBase[i], 10);
  });

  it('putaran + memindahkan genggaman kiri ke bawah dan kanan ke atas', () => {
    const q = quatAxisAngle(0, 0, 1, Math.PI / 2);
    const left = rotateVec3(q, STEER_GRIPS.Left.anchor);
    const right = rotateVec3(q, STEER_GRIPS.Right.anchor);
    // +Y lokal = bawah bidang setir.
    expect(left[1]).toBeGreaterThan(0.12);
    expect(right[1]).toBeLessThan(-0.12);
    // +X lokal = kiri mobil; setengah putaran menukar sisi kiri/kanan genggaman.
    const half = quatAxisAngle(0, 0, 1, Math.PI);
    const leftHalf = rotateVec3(half, STEER_GRIPS.Left.anchor);
    const rightHalf = rotateVec3(half, STEER_GRIPS.Right.anchor);
    expect(leftHalf[0]).toBeLessThan(-0.12);
    expect(rightHalf[0]).toBeGreaterThan(0.12);
  });

  it('anchor genggaman ada di lingkaran tengah elips rim, kanan = cermin kiri', () => {
    const { radius, xScale, z, leftDeg, rightDeg } = STEER_RING;
    for (const grip of [STEER_GRIPS.Left, STEER_GRIPS.Right]) {
      const [x, y, az] = grip.anchor;
      expect(az).toBeCloseTo(z, 10);
      expect((x / (xScale * radius)) ** 2 + (y / radius) ** 2).toBeCloseTo(1, 10);
    }
    // Kiri di thumb-rest (~9:20, x>0, 10° di atas garis tengah), kanan di ~2:40 (cermin).
    expect(STEER_GRIPS.Left.anchor[0]).toBeGreaterThan(0.16);
    expect(STEER_GRIPS.Right.anchor[0]).toBeCloseTo(-STEER_GRIPS.Left.anchor[0], 10);
    expect(STEER_GRIPS.Right.anchor[1]).toBeCloseTo(STEER_GRIPS.Left.anchor[1], 10);
    expect(STEER_GRIPS.Left.anchor[1]).toBeLessThan(-0.015);
    expect(STEER_GRIPS.Left.anchor[1]).toBeGreaterThan(-0.045);
    expect(leftDeg).toBeGreaterThan(rightDeg);
  });

  it('shoulderFollowYaw 0 saat lurus dan simetris mendorong bahu maju saat setir menyilang', () => {
    expect(shoulderFollowYaw(0, 'Left')).toBe(0);
    expect(shoulderFollowYaw(0, 'Right')).toBe(0);
    // Belok kanan (-angle): tangan kiri menyilang ke kanan-atas -> dorongan Left lebih besar dari Right.
    const leftCross = Math.abs(shoulderFollowYaw(-1.8, 'Left'));
    const rightDrop = Math.abs(shoulderFollowYaw(-1.8, 'Right'));
    expect(leftCross).toBeGreaterThan(rightDrop);
    // Simetri cermin kiri/kanan.
    expect(shoulderFollowYaw(1.8, 'Right')).toBeCloseTo(-shoulderFollowYaw(-1.8, 'Left'), 10);
    expect(shoulderFollowYaw(1.8, 'Left')).toBeCloseTo(-shoulderFollowYaw(-1.8, 'Right'), 10);
  });

  it('quaternion Hand ortonormal: +Y masuk bidang setir, +Z mengikuti +Y × X', () => {
    for (const side of ['Left', 'Right'] as const) {
      const q = STEER_GRIPS[side].quat;
      const norm = Math.hypot(q[0], q[1], q[2], q[3]);
      expect(norm).toBeCloseTo(1, 10);
      const xAxis = rotateVec3(q, [1, 0, 0]);
      const yAxis = rotateVec3(q, [0, 1, 0]);
      const zAxis = rotateVec3(q, [0, 0, 1]);
      const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(dot(xAxis, yAxis)).toBeCloseTo(0, 10);
      expect(dot(xAxis, zAxis)).toBeCloseTo(0, 10);
      expect(dot(yAxis, zAxis)).toBeCloseTo(0, 10);
      // Jari (+Y Hand) mengarah ke depan setir (menjauhi pengemudi) = -Z lokal.
      expect(yAxis[2]).toBeLessThan(-0.8);
      // Jempol ke sumbu X lokal; kiri dan kanan berlawanan.
      expect(Math.abs(xAxis[0])).toBeGreaterThan(0.1);
    }
    const lx = rotateVec3(STEER_GRIPS.Left.quat, [1, 0, 0]);
    const rx = rotateVec3(STEER_GRIPS.Right.quat, [1, 0, 0]);
    const ly = rotateVec3(STEER_GRIPS.Left.quat, [0, 1, 0]);
    const ry = rotateVec3(STEER_GRIPS.Right.quat, [0, 1, 0]);
    // Cermin kiri-kanan: Y kanan = cermin Y kiri; X kanan berlawanan tanda (+ cermin).
    expect(rx[0]).toBeCloseTo(lx[0], 10);
    expect(rx[1]).toBeCloseTo(-lx[1], 10);
    expect(rx[2]).toBeCloseTo(-lx[2], 10);
    expect(ry[0]).toBeCloseTo(-ly[0], 10);
    expect(ry[1]).toBeCloseTo(ly[1], 10);
    expect(ry[2]).toBeCloseTo(ly[2], 10);
  });

  it('pusat lingkaran genggam Hand di sumbu +Y (pergelangan → jari)', () => {
    expect(STEER_GRIP_CENTER_CM[0]).toBe(0);
    expect(STEER_GRIP_CENTER_CM[1]).toBeGreaterThan(9);
    expect(STEER_GRIP_CENTER_CM[1]).toBeLessThan(11);
    expect(STEER_GRIP_CENTER_CM[2]).toBeGreaterThan(1);
    expect(STEER_GRIP_CENTER_CM[2]).toBeLessThan(3);
  });
});
