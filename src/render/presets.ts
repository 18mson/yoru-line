/** Preset grafik dan fitur 3.6/3.7 yang menyertainya (tanpa dependensi three, mudah diuji). */

export type GraphicsPreset = 'low' | 'medium' | 'high';

export interface FinalImagePresetFlags {
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  rain: boolean;
  grade: boolean;
}

/**
 * Low: hanya grading + tone mapping (tanpa TAA, bloom, hujan).
 * Medium: bloom + hujan + grading (tanpa TAA).
 * High: TAA + bloom + hujan + grading.
 * Motion blur (3.6) default off di semua preset; nyalakan manual lewat checkbox.
 */
export function presetFeatures(preset: GraphicsPreset): FinalImagePresetFlags {
  return {
    motionBlur: false,
    taa: preset === 'high',
    bloom: preset !== 'low',
    rain: preset !== 'low',
    grade: true,
  };
}
