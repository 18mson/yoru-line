import { describe, expect, it } from 'vitest';
import { OVAL, OVAL_LEN, collideOval, ovalPath } from './oval';
import { createState } from '../physics/car';

describe('road/oval', () => {
  it('path menutup (s=0 dan s=LEN sama)', () => {
    const a = ovalPath(0, 0), b = ovalPath(OVAL_LEN, 0);
    expect(b[0]).toBeCloseTo(a[0], 6);
    expect(b[1]).toBeCloseTo(a[1], 6);
  });

  it('titik kontinu di sambungan segmen', () => {
    const joints = [2 * OVAL.L, 2 * OVAL.L + Math.PI * OVAL.R, 4 * OVAL.L + Math.PI * OVAL.R];
    for (const s of joints) {
      const p = ovalPath(s - 1e-6, 0), q = ovalPath(s + 1e-6, 0);
      expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThan(1e-3);
    }
  });

  it('pembatas mendorong mobil kembali ke jalan', () => {
    const S = createState(OVAL.R + 20, 0, 0);
    collideOval(S);
    expect(S.x).toBeCloseTo(OVAL.R + OVAL.W / 2 - 1, 6);
  });
});
