import { describe, expect, it } from 'vitest';
import { clampLoadingProgress, loadingPercent } from './loadingMath';

describe('progres layar pemuatan', () => {
  it('menjepit nilai ke 0..1 dan menolak nilai non-finit', () => {
    expect(clampLoadingProgress(-1)).toBe(0);
    expect(clampLoadingProgress(0.4)).toBe(0.4);
    expect(clampLoadingProgress(2)).toBe(1);
    expect(clampLoadingProgress(Number.NaN)).toBe(0);
    expect(clampLoadingProgress(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('persentase bulat mengikuti progres', () => {
    expect(loadingPercent(0)).toBe(0);
    expect(loadingPercent(0.356)).toBe(36);
    expect(loadingPercent(0.996)).toBe(100);
    expect(loadingPercent(5)).toBe(100);
    expect(loadingPercent(-5)).toBe(0);
  });
});
