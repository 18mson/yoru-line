import { describe, expect, it } from 'vitest';
import { haloFade } from './lampHalosMath';

describe('haloFade', () => {
  it('nol di dekat kamera dan di kejauhan, penuh di rentang tengah', () => {
    expect(haloFade(0)).toBe(0);
    expect(haloFade(14)).toBe(0);
    expect(haloFade(45)).toBe(1);
    expect(haloFade(100)).toBe(1);
    expect(haloFade(150)).toBe(1);
    expect(haloFade(260)).toBe(0);
    expect(haloFade(500)).toBe(0);
  });

  it('transisi halus di tengah rentang masuk', () => {
    expect(haloFade(29.5)).toBeCloseTo(0.5, 9);
  });
});
