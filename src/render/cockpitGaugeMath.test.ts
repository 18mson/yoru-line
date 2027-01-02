import { describe, expect, it } from 'vitest';
import {
  formatGaugeGear,
  GAUGE_MAX_RPM,
  GAUGE_MAX_SPEED_KMH,
  gaugeQuantizeKey,
  resolveShiftLightState,
  SPEEDO_START_RAD,
  SPEEDO_SWEEP_RAD,
  speedoNeedleAngleRad,
  TACH_START_RAD,
  TACH_SWEEP_RAD,
  tachNeedleAngleRad,
} from './cockpitGaugeMath';

describe('cockpitGaugeMath', () => {
  it('sudut jarum takometer dan speedometer diklem pada rentang dial', () => {
    expect(tachNeedleAngleRad(0)).toBeCloseTo(TACH_START_RAD, 6);
    expect(tachNeedleAngleRad(-500)).toBeCloseTo(TACH_START_RAD, 6);
    expect(tachNeedleAngleRad(GAUGE_MAX_RPM)).toBeCloseTo(TACH_START_RAD + TACH_SWEEP_RAD, 6);
    expect(tachNeedleAngleRad(12000)).toBeCloseTo(TACH_START_RAD + TACH_SWEEP_RAD, 6);

    expect(speedoNeedleAngleRad(0)).toBeCloseTo(SPEEDO_START_RAD, 6);
    expect(speedoNeedleAngleRad(GAUGE_MAX_SPEED_KMH * 0.5)).toBeCloseTo(
      SPEEDO_START_RAD + SPEEDO_SWEEP_RAD * 0.5,
      6,
    );
    expect(speedoNeedleAngleRad(400)).toBeCloseTo(SPEEDO_START_RAD + SPEEDO_SWEEP_RAD, 6);
  });

  it('format gigi dan status shift light sesuai transmisi', () => {
    expect(formatGaugeGear(-1)).toBe('R');
    expect(formatGaugeGear(0)).toBe('N');
    expect(formatGaugeGear(3)).toBe('3');

    expect(resolveShiftLightState(4500, 3, false)).toBe('off');
    expect(resolveShiftLightState(7000, 3, false)).toBe('warn');
    expect(resolveShiftLightState(7750, 3, false)).toBe('red');
    expect(resolveShiftLightState(7500, 0, false)).toBe('off');
    expect(resolveShiftLightState(3000, 2, true)).toBe('reject');
  });

  it('gaugeQuantizeKey stabil untuk fluktuasi sub-piksel kecil tetapi berubah saat gigi/kecepatan naik', () => {
    const k1 = gaugeQuantizeKey({ speedKmh: 120.1, rpm: 5002, gear: 4, auto: false, rejectBlinkOn: false });
    const k2 = gaugeQuantizeKey({ speedKmh: 120.2, rpm: 5008, gear: 4, auto: false, rejectBlinkOn: false });
    const k3 = gaugeQuantizeKey({ speedKmh: 121.0, rpm: 5008, gear: 4, auto: false, rejectBlinkOn: false });
    expect(k1).toBe(k2);
    expect(k3).not.toBe(k1);
  });
});
