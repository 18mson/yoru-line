import { describe, expect, it } from 'vitest';
import { presetFeatures } from './presets';

describe('render/presets', () => {
  it('High menyalakan TAA, bloom, hujan, grading; motion blur tetap off default', () => {
    expect(presetFeatures('high')).toEqual({ motionBlur: false, taa: true, bloom: true, rain: true, grade: true });
  });

  it('Medium mematikan motion blur & TAA tapi tetap bloom/hujan/grading', () => {
    expect(presetFeatures('medium')).toEqual({ motionBlur: false, taa: false, bloom: true, rain: true, grade: true });
  });

  it('Low hanya menyisakan grading + tone mapping', () => {
    expect(presetFeatures('low')).toEqual({ motionBlur: false, taa: false, bloom: false, rain: false, grade: true });
  });
});
