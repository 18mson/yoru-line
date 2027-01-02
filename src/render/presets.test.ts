import { describe, expect, it } from 'vitest';
import { presetFeatures } from './presets';

describe('render/presets', () => {
  it('High menyalakan AO, TAA, bloom, hujan, grading, dan motion blur', () => {
    expect(presetFeatures('high')).toEqual({ ao: true, motionBlur: true, taa: true, bloom: true, rain: true, grade: true });
  });

  it('Medium mematikan AO, motion blur & TAA tapi tetap bloom/hujan/grading', () => {
    expect(presetFeatures('medium')).toEqual({ ao: false, motionBlur: false, taa: false, bloom: true, rain: true, grade: true });
  });

  it('Low hanya menyisakan grading + tone mapping', () => {
    expect(presetFeatures('low')).toEqual({ ao: false, motionBlur: false, taa: false, bloom: false, rain: false, grade: true });
  });
});
