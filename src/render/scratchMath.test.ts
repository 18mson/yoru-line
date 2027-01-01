import { describe, expect, it } from 'vitest';
import { SCRATCH_DECAL_COUNT, scratchCountFor, scratchLengthM, scratchWidthM } from './scratchMath';

describe('render/scratchMath — jumlah & ukuran decal gores (Fase 6.6)', () => {
  it('scrape pelan 1 goresan, geser kencang 2; hit/crash lebih banyak dengan batas 5', () => {
    expect(SCRATCH_DECAL_COUNT).toBe(64);
    expect(scratchCountFor('scrape', 3, 4)).toBe(1);
    expect(scratchCountFor('scrape', 4, 20)).toBe(2);
    expect(scratchCountFor('hit', 12, 0)).toBe(2);
    expect(scratchCountFor('hit', 90, 80)).toBe(5);
    expect(scratchCountFor('crash', 140, 60)).toBe(5);
  });

  it('panjang naik dengan impact/geser tetapi dijepit 0,55..3,4 m; lebar mengikuti jenis', () => {
    expect(scratchLengthM('scrape', 0, 0)).toBeCloseTo(0.8, 6);
    expect(scratchLengthM('hit', 40, 20)).toBeGreaterThan(scratchLengthM('scrape', 0, 0));
    expect(scratchLengthM('crash', 200, 200)).toBeLessThanOrEqual(3.4);
    expect(scratchLengthM('scrape', 0, 0)).toBeGreaterThanOrEqual(0.55);
    expect(scratchWidthM('crash')).toBeGreaterThan(scratchWidthM('hit'));
    expect(scratchWidthM('hit')).toBeGreaterThan(scratchWidthM('scrape'));
  });
});
