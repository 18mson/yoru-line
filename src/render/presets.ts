/** Preset grafik dan fitur 3.6/3.7 yang menyertainya (tanpa dependensi three, mudah diuji). */

export type GraphicsPreset = 'low' | 'medium' | 'high';

export interface FinalImagePresetFlags {
  ao: boolean;
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  rain: boolean;
  grade: boolean;
}

/**
 * Low: hanya grading + tone mapping (tanpa AO, TAA, bloom, hujan).
 * Medium: bloom + hujan + grading (tanpa AO & TAA).
 * High: AO + TAA + bloom + hujan + grading + motion blur.
 */
export function presetFeatures(preset: GraphicsPreset): FinalImagePresetFlags {
  return {
    ao: preset === 'high',
    motionBlur: preset === 'high',
    taa: preset === 'high',
    bloom: preset !== 'low',
    rain: preset !== 'low',
    grade: true,
  };
}
