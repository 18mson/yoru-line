import { presetFeatures, type GraphicsPreset } from '../render/presets';
import { TRAFFIC_CONFIG } from '../traffic/director';

export const SETTINGS_STORAGE_KEY = 'yoru-line.settings.v1';

export interface ManualOverrides {
  motionBlur: boolean;
  bloom: boolean;
  rain: boolean;
}

/** Pengaturan pemain yang disimpan di localStorage. */
export interface PlayerSettings {
  preset: GraphicsPreset;
  motionBlur: boolean;
  bloom: boolean;
  rain: boolean;
  cameraShake: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  auto: boolean;
  autoConfigured: boolean;
  trafficSame: number;
  trafficOpp: number;
  manualOverrides: ManualOverrides;
}

const high = presetFeatures('high');

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  preset: 'high',
  motionBlur: high.motionBlur,
  bloom: high.bloom,
  rain: high.rain,
  cameraShake: true,
  soundEnabled: true,
  soundVolume: 0.7,
  auto: false,
  autoConfigured: false,
  trafficSame: TRAFFIC_CONFIG.defaultSameDir,
  trafficOpp: TRAFFIC_CONFIG.defaultOppDir,
  manualOverrides: { motionBlur: false, bloom: false, rain: false },
};

const cloneDefaults = (): PlayerSettings => ({
  ...DEFAULT_PLAYER_SETTINGS,
  manualOverrides: { ...DEFAULT_PLAYER_SETTINGS.manualOverrides },
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const num = (v: unknown, fallback: number, min: number, max: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback);

function parsePreset(v: unknown): GraphicsPreset {
  return v === 'low' || v === 'medium' || v === 'high' ? v : DEFAULT_PLAYER_SETTINGS.preset;
}

/** Baca JSON localStorage dengan aman; nilai rusak/hilang kembali ke default. */
export function parsePlayerSettings(raw: string | null): PlayerSettings {
  if (!raw) return cloneDefaults();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return cloneDefaults();
  }
  if (!isRecord(data)) return cloneDefaults();
  const manual = isRecord(data.manualOverrides) ? data.manualOverrides : {};
  const d = DEFAULT_PLAYER_SETTINGS;
  const autoConfigured = data.autoConfigured === true;
  return {
    preset: parsePreset(data.preset),
    motionBlur: bool(data.motionBlur, d.motionBlur),
    bloom: bool(data.bloom, d.bloom),
    rain: bool(data.rain, d.rain),
    cameraShake: bool(data.cameraShake, d.cameraShake),
    soundEnabled: bool(data.soundEnabled, d.soundEnabled),
    soundVolume: num(data.soundVolume, d.soundVolume, 0, 1),
    auto: autoConfigured ? bool(data.auto, d.auto) : d.auto,
    autoConfigured,
    trafficSame: Math.round(num(data.trafficSame, d.trafficSame, 0, TRAFFIC_CONFIG.maxSameDir)),
    trafficOpp: Math.round(num(data.trafficOpp, d.trafficOpp, 0, 16)),
    manualOverrides: {
      motionBlur: bool(manual.motionBlur, false),
      bloom: bool(manual.bloom, false),
      rain: bool(manual.rain, false),
    },
  };
}

export function serializePlayerSettings(s: PlayerSettings): string {
  return JSON.stringify(s);
}

/** Terapkan fitur preset tanpa menimpa pilihan manual pemain. */
export function applyPresetFeatures(
  preset: GraphicsPreset,
  current: Pick<PlayerSettings, 'motionBlur' | 'bloom' | 'rain'>,
  manual: ManualOverrides,
): Pick<PlayerSettings, 'motionBlur' | 'bloom' | 'rain'> {
  const f = presetFeatures(preset);
  return {
    motionBlur: manual.motionBlur ? current.motionBlur : f.motionBlur,
    bloom: manual.bloom ? current.bloom : f.bloom,
    rain: manual.rain ? current.rain : f.rain,
  };
}
