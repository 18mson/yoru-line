import { describe, expect, it } from 'vitest';
import {
  CAST_SHADOW_MAX_OPACITY,
  computeDynamicShadowTarget,
  smoothDynamicShadow,
} from './dynamicShadowMath';

describe('bayangan dinamis mengikuti cahaya PJU & NPC', () => {
  it('mengarah menjauhi PJU di kanan depan -> bayangan bergeser ke kiri belakang', () => {
    const s = computeDynamicShadowTarget(
      0, 0, 0, 0,
      [{ x: 5.8, y: 6.8, z: 8, intensity: 70 }],
      [],
      true,
      true,
    );
    expect(s.localX).toBeLessThan(-0.3);
    expect(s.localZ).toBeLessThan(-0.4);
    expect(s.opacity).toBeGreaterThan(0.1);
    expect(s.opacity).toBeLessThanOrEqual(CAST_SHADOW_MAX_OPACITY);
  });

  it('mengikuti heading mobil (yaw)', () => {
    // Mobil menghadap +X (psi = pi/2), PJU di +X (depan mobil): bayangan ke belakang lokal (-Z).
    const s = computeDynamicShadowTarget(
      0, 0, 0, Math.PI / 2,
      [{ x: 10, y: 6.8, z: 0, intensity: 70 }],
      [],
      true,
      true,
    );
    expect(s.localZ).toBeLessThan(-0.5);
    expect(Math.abs(s.localX)).toBeLessThan(0.1);
  });

  it('lampu depan NPC di belakang mendorong bayangan pemain ke depan', () => {
    const s = computeDynamicShadowTarget(
      0, 0, 0, 0,
      [],
      [{ x: 0, z: -12, yaw: 0 }],
      true,
      true,
    );
    expect(s.localZ).toBeGreaterThan(0.8);
    expect(Math.abs(s.localX)).toBeLessThan(0.05);
    expect(s.opacity).toBeGreaterThan(0.2);
  });

  it('NPC di depan atau lampu mati tidak menghasilkan bayangan sorotan', () => {
    const ahead = computeDynamicShadowTarget(
      0, 0, 0, 0,
      [],
      [{ x: 0, z: 12, yaw: 0 }],
      true,
      true,
    );
    expect(ahead.opacity).toBe(0);

    const off = computeDynamicShadowTarget(
      0, 0, 0, 0,
      [{ x: 5.8, y: 6.8, z: 4, intensity: 70 }],
      [{ x: 0, z: -10, yaw: 0 }],
      true,
      false,
    );
    expect(off.opacity).toBe(0);
  });

  it('transisi halus tanpa lonjakan antar frame', () => {
    let cur = computeDynamicShadowTarget(0, 0, 0, 0, [], [], true, true);
    const target = computeDynamicShadowTarget(
      0, 0, 0, 0,
      [{ x: 5.8, y: 6.8, z: 6, intensity: 70 }],
      [],
      true,
      true,
    );
    for (let i = 0; i < 60; i++) {
      const next = smoothDynamicShadow(cur, target, 1 / 60);
      expect(Math.abs(next.localX - cur.localX)).toBeLessThan(0.3);
      cur = next;
    }
    expect(cur.localX).toBeCloseTo(target.localX, 2);
  });
});
