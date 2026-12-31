import { describe, expect, it } from 'vitest';
import {
  PUDDLE_ASPHALT_GAIN, PUDDLE_EDGE, PUDDLE_FAR_MEAN, PUDDLE_FW_END, PUDDLE_FW_START, PUDDLE_GAIN, PUDDLE_THRESHOLD,
  puddleFadeFromFootprint, puddleGain, puddleMaskFar, puddleMaskFromNoise,
} from './puddleMask';

describe('mask genangan', () => {
  it('nol di bawah ambang dan satu di atas tepi genangan', () => {
    expect(puddleMaskFromNoise(0)).toBe(0);
    expect(puddleMaskFromNoise(PUDDLE_THRESHOLD)).toBe(0);
    expect(puddleMaskFromNoise(PUDDLE_THRESHOLD + PUDDLE_EDGE)).toBe(1);
    expect(puddleMaskFromNoise(1)).toBe(1);
  });

  it('transisi halus dan monoton di sekitar ambang', () => {
    const mid = puddleMaskFromNoise(PUDDLE_THRESHOLD + PUDDLE_EDGE / 2);
    expect(mid).toBeCloseTo(0.5, 9);
    let prev = -1;
    for (let n = 0; n <= 1.001; n += 0.05) {
      const m = puddleMaskFromNoise(n);
      expect(m).toBeGreaterThanOrEqual(prev);
      prev = m;
    }
  });

  it('streak redup di aspal dan terang di genangan', () => {
    expect(puddleGain(0)).toBe(PUDDLE_ASPHALT_GAIN);
    expect(puddleGain(1)).toBe(PUDDLE_GAIN);
    expect(puddleGain(0.5)).toBeCloseTo((PUDDLE_ASPHALT_GAIN + PUDDLE_GAIN) / 2, 9);
    expect(puddleGain(2)).toBe(PUDDLE_GAIN);
  });

  it('fade jarak menuju rata-rata genangan', () => {
    expect(puddleMaskFar(1, 0)).toBe(1);
    expect(puddleMaskFar(1, 1)).toBe(PUDDLE_FAR_MEAN);
    expect(puddleMaskFar(0, 1)).toBe(PUDDLE_FAR_MEAN);
    expect(puddleMaskFar(1, 2)).toBe(PUDDLE_FAR_MEAN);
  });

  it('fade footprint (Fase 3.3): utuh di piksel kecil, hilang di piksel besar', () => {
    expect(puddleFadeFromFootprint(0)).toBe(0);
    expect(puddleFadeFromFootprint(PUDDLE_FW_START)).toBe(0);
    expect(puddleFadeFromFootprint((PUDDLE_FW_START + PUDDLE_FW_END) / 2)).toBeCloseTo(0.5, 9);
    expect(puddleFadeFromFootprint(PUDDLE_FW_END)).toBe(1);
    expect(puddleFadeFromFootprint(1)).toBe(1);
  });
});
