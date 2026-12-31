import { describe, expect, it } from 'vitest';
import { LAMP_HEIGHT, reflectionPoint, streakFade } from './lampStreaksMath';

describe('pantulan lampu', () => {
  it('sudut datang sama dengan sudut pantul', () => {
    const p = reflectionPoint(0, 6, 1.5, 100, -2.8);
    expect(1.5 / p.s).toBeCloseTo(LAMP_HEIGHT / (100 - p.s));
  });
  it('hilang di dekat kamera dan di kejauhan, penuh mulai satu jarak tiang', () => {
    expect(streakFade(0)).toBe(0);
    expect(streakFade(9)).toBe(0);
    expect(streakFade(22)).toBeGreaterThan(0.3);
    expect(streakFade(35)).toBe(1);
    expect(streakFade(60)).toBe(1);
    // Fade-out jauh diperketat: separuh di 125 m, hilang penuh di 165 m.
    expect(streakFade(125)).toBeCloseTo(0.5, 9);
    expect(streakFade(165)).toBe(0);
    expect(streakFade(250)).toBe(0);
  });
});
