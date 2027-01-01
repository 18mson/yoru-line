import { describe, expect, it } from 'vitest';
import {
  RAIN_FALL_SPEED,
  RAIN_LIGHT_RADIUS,
  SPLASH_FWD_MIN,
  SPLASH_FWD_RANGE,
  SPLASH_LATERAL_HALF,
  clamp01,
  clampSprayIntensity,
  motionBlurSpeedFactor,
  rainFallVector,
  rainLightFactor,
  rainStreakVector,
  smoothstepRange,
  splashFade,
  splashOffset,
  sprayEmissionRate,
  sprayStrength,
  wrapRainAxis,
} from './effectsMath';

describe('render/effectsMath', () => {
  it('clamp01 dan smoothstepRange membatasi 0..1', () => {
    expect(clamp01(-2)).toBe(0);
    expect(clamp01(0.4)).toBeCloseTo(0.4);
    expect(clamp01(3)).toBe(1);
    expect(smoothstepRange(0, 10, 20)).toBe(0);
    expect(smoothstepRange(30, 10, 20)).toBe(1);
    expect(smoothstepRange(15, 10, 20)).toBeCloseTo(0.5);
  });

  it('motionBlurSpeedFactor: 0 di <=30 km/jam, 1 di >=200 km/jam, monoton', () => {
    expect(motionBlurSpeedFactor(0)).toBe(0);
    expect(motionBlurSpeedFactor(30)).toBe(0);
    expect(motionBlurSpeedFactor(200)).toBe(1);
    expect(motionBlurSpeedFactor(300)).toBe(1);
    let prev = -1;
    for (let kmh = 0; kmh <= 220; kmh += 10) {
      const v = motionBlurSpeedFactor(kmh);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('sprayStrength: mulai 20 km/jam, penuh 140 km/jam', () => {
    expect(sprayStrength(0)).toBe(0);
    expect(sprayStrength(20)).toBe(0);
    expect(sprayStrength(140)).toBe(1);
    expect(sprayStrength(80)).toBeCloseTo(0.5, 5);
  });

  it('clampSprayIntensity: 0..2, nilai tidak valid kembali ke 1', () => {
    expect(clampSprayIntensity(-1)).toBe(0);
    expect(clampSprayIntensity(0.5)).toBe(0.5);
    expect(clampSprayIntensity(3)).toBe(2);
    expect(clampSprayIntensity(Number.NaN)).toBe(1);
    expect(clampSprayIntensity(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('sprayEmissionRate: mengikuti kecepatan dan pengali slider', () => {
    expect(sprayEmissionRate(140, 0)).toBe(0);
    expect(sprayEmissionRate(140, 1)).toBe(136);
    expect(sprayEmissionRate(140, 2)).toBe(272);
    expect(sprayEmissionRate(140, 1)).toBeGreaterThan(sprayEmissionRate(0, 1));
    expect(sprayEmissionRate(80, 0.5)).toBeCloseTo(sprayEmissionRate(80, 1) * 0.5, 6);
  });

  it('rainStreakVector: ujung atas di depan (+forward) dan di atas, bukan terbalik', () => {
    const s = rainStreakVector(0, 40);
    expect(s.z).toBeGreaterThan(0);
    expect(s.y).toBeGreaterThan(0.38);
    expect(s.x).toBeCloseTo(0, 6);
    const turned = rainStreakVector(Math.PI / 2, 40);
    expect(turned.x).toBeGreaterThan(0);
    expect(turned.z).toBeCloseTo(0, 6);
    const reverse = rainStreakVector(0, -10);
    expect(reverse.z).toBe(0);
    expect(reverse.y).toBeCloseTo(0.38, 6);
  });

  it('rainFallVector: turun ke bawah dan ke belakang, sejajar streak dan semakin miring saat cepat', () => {
    const still = rainFallVector(0, 0);
    expect(still.x).toBeCloseTo(0, 6);
    expect(still.y).toBe(-RAIN_FALL_SPEED);
    expect(still.z).toBeCloseTo(0, 6);

    const slow = rainFallVector(0, 10);
    const fast = rainFallVector(0, 50);
    expect(slow.y).toBe(-RAIN_FALL_SPEED);
    expect(fast.y).toBe(-RAIN_FALL_SPEED);
    expect(slow.z).toBeLessThan(0);
    expect(fast.z).toBeLessThan(slow.z);
    expect(Math.abs(fast.z / fast.y)).toBeGreaterThan(Math.abs(slow.z / slow.y));

    // Arah jatuh harus anti-paralel dengan vektor streak (bentuk tetesan = lintasan gerak).
    const streak = rainStreakVector(0, 40);
    const fall = rainFallVector(0, 40);
    expect(fall.z / streak.z).toBeCloseTo(fall.y / streak.y, 6);
    expect(streak.z * fall.y - streak.y * fall.z).toBeCloseTo(0, 6);

    const turned = rainFallVector(Math.PI / 2, 40);
    expect(turned.x).toBeLessThan(0);
    expect(turned.z).toBeCloseTo(0, 6);
    expect(Math.abs(turned.x)).toBeGreaterThan(0.5);
  });

  it('splashOffset: selalu di depan kamera (bukan tepat di lensa) dengan lateral simetris', () => {
    const min = splashOffset(0, 0);
    const max = splashOffset(1, 1);
    const mid = splashOffset(0.5, 0.5);
    expect(min.forward).toBe(SPLASH_FWD_MIN);
    expect(max.forward).toBeCloseTo(SPLASH_FWD_MIN + SPLASH_FWD_RANGE, 9);
    expect(mid.forward).toBeCloseTo(SPLASH_FWD_MIN + SPLASH_FWD_RANGE * 0.5, 9);
    expect(min.lateral).toBe(-SPLASH_LATERAL_HALF);
    expect(max.lateral).toBe(SPLASH_LATERAL_HALF);
    expect(mid.lateral).toBeCloseTo(0, 9);
    // Nilai acak di luar 0..1 tetap dijepit.
    expect(splashOffset(-1, 2).forward).toBe(SPLASH_FWD_MIN);
    expect(splashOffset(-1, 2).lateral).toBe(SPLASH_LATERAL_HALF);
  });

  it('splashFade: meredup cepat, nol setelah umur habis, mengikuti redaman terowongan', () => {
    expect(splashFade(0)).toBeCloseTo(0.34, 9);
    expect(splashFade(0.5)).toBeCloseTo(0.34 / 8, 9);
    expect(splashFade(1)).toBe(0);
    expect(splashFade(2)).toBe(0);
    expect(splashFade(-0.1)).toBe(0);
    expect(splashFade(0, 0.5)).toBeCloseTo(0.17, 9);
    expect(splashFade(0.2, 0)).toBe(0);
  });

  it('rainLightFactor: 0 di luar radius, 1 di lampu, menurun kuadratik', () => {
    expect(rainLightFactor(0)).toBe(1);
    expect(rainLightFactor(RAIN_LIGHT_RADIUS)).toBe(0);
    expect(rainLightFactor(RAIN_LIGHT_RADIUS + 5)).toBe(0);
    expect(rainLightFactor(RAIN_LIGHT_RADIUS / 2)).toBeCloseTo(0.25, 6);
    expect(rainLightFactor(2)).toBeGreaterThan(rainLightFactor(5));
  });

  it('wrapRainAxis: memetakan nilai negatif/positif ke [min, min+length)', () => {
    expect(wrapRainAxis(0, -6, 32)).toBe(0);
    expect(wrapRainAxis(-6, -6, 32)).toBe(-6);
    expect(wrapRainAxis(-7, -6, 32)).toBeCloseTo(25, 9);
    expect(wrapRainAxis(26, -6, 32)).toBeCloseTo(-6, 9);
    expect(wrapRainAxis(1000.5, -14, 28)).toBeCloseTo(-14 + (((1000.5 + 14) % 28)), 9);
    expect(wrapRainAxis(-3, 0, 14)).toBeCloseTo(11, 9);
    expect(wrapRainAxis(5, -1, 0)).toBe(-1);
  });
});
