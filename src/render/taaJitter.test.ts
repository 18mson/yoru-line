import { describe, expect, it } from 'vitest';
import { TAA_JITTER_LENGTH, taaJitterOffset, taaJitterTranslation } from './taaJitter';

describe('taaJitter', () => {
  it('memiliki 32 offset unik dalam rentang [0,1)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < TAA_JITTER_LENGTH; i++) {
      const [x, y] = taaJitterOffset(i);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(1);
      seen.add(`${x.toFixed(6)},${y.toFixed(6)}`);
    }
    expect(seen.size).toBe(TAA_JITTER_LENGTH);
  });

  it('translasi NDC mengikuti rumus TRAANode.setViewOffset', () => {
    const w = 1280;
    const h = 832;
    for (let i = 0; i < TAA_JITTER_LENGTH; i++) {
      const [ox, oy] = taaJitterOffset(i);
      const [tx, ty] = taaJitterTranslation(i, w, h);
      expect(tx).toBeCloseTo((-2 * (ox - 0.5)) / w, 12);
      expect(ty).toBeCloseTo((2 * (oy - 0.5)) / h, 12);
    }
  });

  it('mengulang siklus dan menangani indeks negatif', () => {
    const [x0, y0] = taaJitterTranslation(0, 1280, 832);
    const [x32, y32] = taaJitterTranslation(TAA_JITTER_LENGTH, 1280, 832);
    const [xn, yn] = taaJitterTranslation(-1, 1280, 832);
    const [x31, y31] = taaJitterTranslation(TAA_JITTER_LENGTH - 1, 1280, 832);
    expect([x32, y32]).toEqual([x0, y0]);
    expect([xn, yn]).toEqual([x31, y31]);
  });
});
