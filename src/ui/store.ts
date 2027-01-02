import { createStore } from 'zustand/vanilla';
import { DEFAULT_TUNING, type Tuning } from '../physics/car';
import type { GraphicsPreset } from '../render/presets';
import {
  applyPresetFeatures,
  parsePlayerSettings,
  serializePlayerSettings,
  SETTINGS_STORAGE_KEY,
  type PlayerSettings,
} from './settings';

type BoolToggleKey =
  | 'cameraShake' | 'cameraFlash' | 'soundEnabled' | 'debugVisible'
  | 'motionBlur' | 'bloom' | 'rain'
  | 'playerDrops' | 'trafficHeadlights' | 'collisionDebris';

export interface UiState {
  tuning: Tuning;
  autoConfigured: boolean;
  /** 0 = chase normal, 1 = chase dekat, 2 = POV kokpit (siklus tombol C). */
  cameraMode: 0 | 1 | 2;
  cameraShake: boolean;
  cameraFlash: boolean;
  /** Suara mesin & efek (default nyala; AudioContext aktif setelah gestur pertama). */
  soundEnabled: boolean;
  /** Volume master 0..1. */
  soundVolume: number;
  debugVisible: boolean;
  preset: GraphicsPreset;
  motionBlur: boolean;
  bloom: boolean;
  rain: boolean;
  manualOverrides: { motionBlur: boolean; bloom: boolean; rain: boolean };
  /** Fase 5.3: tetesan air (normal map) di cat & kaca mobil pemain. */
  playerDrops: boolean;
  roadSpline: boolean;
  roadSeed: number;
  roadStraight: boolean;
  roadStartS: number;
  /** Generator jalan acak ?dev=1; default tabel rute tetap 12 km. */
  roadRandom: boolean;
  trafficSame: number;
  trafficOpp: number;
  /** true = pemain bisa menembus NPC tanpa tabrakan (default false = solid). */
  npcPassThrough: boolean;
  /** Fase 6.5: NPC terpental, berputar, mengerem & menyalakan hazard saat ditabrak. */
  npcWreck: boolean;
  /** Fase 6.6: lampu pecah per sudut & decal goresan di titik kontak. */
  collisionDamage: boolean;
  trafficHeadlights: boolean;
  /** Fase 6.4: serpihan kaca/plastik + asap/uap tabrakan (asap mati di preset Low). */
  collisionDebris: boolean;
  expCamStreak: boolean;
  expCamDist: number;
  expCamHeight: number;
  expCamFov: number;
  expStreakLen: number;
  expStreakInt: number;
  assetInfo: string;
  setTuning: (patch: Partial<Tuning>) => void;
  toggleCamera: () => void;
  toggleCameraShake: () => void;
  toggleCameraFlash: () => void;
  toggleSound: () => void;
  setSoundVolume: (volume: number) => void;
  toggleDebug: () => void;
  setPreset: (preset: GraphicsPreset) => void;
  toggleMotionBlur: () => void;
  toggleBloom: () => void;
  toggleRain: () => void;
  togglePlayerDrops: () => void;
  toggleTrafficHeadlights: () => void;
  toggleCollisionDebris: () => void;
  setNpcPassThrough: (enabled: boolean) => void;
  setNpcWreck: (enabled: boolean) => void;
  setCollisionDamage: (enabled: boolean) => void;
  setRoadOpts: (patch: { roadSpline?: boolean; roadSeed?: number; roadStraight?: boolean; roadStartS?: number; roadRandom?: boolean }) => void;
  setTrafficDensity: (patch: { trafficSame?: number; trafficOpp?: number }) => void;
  setExpOpts: (patch: { expCamStreak?: boolean; expCamDist?: number; expCamHeight?: number; expCamFov?: number; expStreakLen?: number; expStreakInt?: number }) => void;
  setAssetInfo: (s: string) => void;
}

function loadPlayerSettings(): PlayerSettings {
  try {
    if (typeof localStorage === 'undefined') return parsePlayerSettings(null);
    return parsePlayerSettings(localStorage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return parsePlayerSettings(null);
  }
}

function extractPlayerSettings(s: UiState): PlayerSettings {
  return {
    preset: s.preset,
    motionBlur: s.motionBlur,
    bloom: s.bloom,
    rain: s.rain,
    cameraShake: s.cameraShake,
    soundEnabled: s.soundEnabled,
    soundVolume: s.soundVolume,
    auto: s.tuning.auto,
    autoConfigured: s.autoConfigured,
    trafficSame: s.trafficSame,
    trafficOpp: s.trafficOpp,
    manualOverrides: { ...s.manualOverrides },
  };
}

function savePlayerSettings(settings: PlayerSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SETTINGS_STORAGE_KEY, serializePlayerSettings(settings));
  } catch {
    // localStorage tidak tersedia / kuota penuh: pengaturan tetap jalan di sesi ini.
  }
}

function samePlayerSettings(a: PlayerSettings, b: PlayerSettings): boolean {
  return a.preset === b.preset
    && a.motionBlur === b.motionBlur
    && a.bloom === b.bloom
    && a.rain === b.rain
    && a.cameraShake === b.cameraShake
    && a.soundEnabled === b.soundEnabled
    && a.soundVolume === b.soundVolume
    && a.auto === b.auto
    && a.autoConfigured === b.autoConfigured
    && a.trafficSame === b.trafficSame
    && a.trafficOpp === b.trafficOpp
    && a.manualOverrides.motionBlur === b.manualOverrides.motionBlur
    && a.manualOverrides.bloom === b.manualOverrides.bloom
    && a.manualOverrides.rain === b.manualOverrides.rain;
}

export const uiStore = createStore<UiState>((set) => {
  const toggle = (key: BoolToggleKey) => (): void => {
    set((s) => {
      const patch: Partial<UiState> = {};
      patch[key] = !s[key];
      return patch;
    });
  };
  const stored = loadPlayerSettings();

  return {
    tuning: { ...DEFAULT_TUNING, auto: stored.auto },
    autoConfigured: stored.autoConfigured,
    cameraMode: 0,
    cameraShake: stored.cameraShake,
    cameraFlash: true,
    soundEnabled: stored.soundEnabled,
    soundVolume: stored.soundVolume,
    debugVisible: false,
    preset: stored.preset,
    motionBlur: stored.motionBlur,
    bloom: stored.bloom,
    rain: stored.rain,
    manualOverrides: { ...stored.manualOverrides },
    playerDrops: true,
    roadSpline: true,
    roadSeed: 2026,
    roadStraight: false,
    roadStartS: 0,
    roadRandom: false,
    trafficSame: stored.trafficSame,
    trafficOpp: stored.trafficOpp,
    npcPassThrough: false,
    npcWreck: true,
    collisionDamage: true,
    trafficHeadlights: true,
    collisionDebris: true,
    expCamStreak: true,
    expCamDist: 4.3,
    expCamHeight: 1.45,
    expCamFov: 75,
    expStreakLen: 4.5,
    expStreakInt: 0.55,
    assetInfo: '',
    setTuning: (patch) => set((s) => ({
      tuning: { ...s.tuning, ...patch },
      ...(patch.auto !== undefined ? { autoConfigured: true } : {}),
    })),
    toggleCamera: () => set((s) => ({ cameraMode: ((s.cameraMode + 1) % 3) as 0 | 1 | 2 })),
    toggleCameraShake: toggle('cameraShake'),
    toggleCameraFlash: toggle('cameraFlash'),
    toggleSound: toggle('soundEnabled'),
    setSoundVolume: (volume) => set({ soundVolume: Math.max(0, Math.min(1, volume)) }),
    toggleDebug: toggle('debugVisible'),
    setPreset: (preset) => set((s) => ({
      preset,
      ...applyPresetFeatures(preset, s, s.manualOverrides),
    })),
    toggleMotionBlur: () => set((s) => ({
      motionBlur: !s.motionBlur,
      manualOverrides: { ...s.manualOverrides, motionBlur: true },
    })),
    toggleBloom: () => set((s) => ({
      bloom: !s.bloom,
      manualOverrides: { ...s.manualOverrides, bloom: true },
    })),
    toggleRain: () => set((s) => ({
      rain: !s.rain,
      manualOverrides: { ...s.manualOverrides, rain: true },
    })),
    togglePlayerDrops: toggle('playerDrops'),
    toggleTrafficHeadlights: toggle('trafficHeadlights'),
    toggleCollisionDebris: toggle('collisionDebris'),
    setNpcPassThrough: (npcPassThrough) => set({ npcPassThrough }),
    setNpcWreck: (npcWreck) => set({ npcWreck }),
    setCollisionDamage: (collisionDamage) => set({ collisionDamage }),
    setRoadOpts: (patch) => set(patch),
    setTrafficDensity: (patch) => set(patch),
    setExpOpts: (patch) => set(patch),
    setAssetInfo: (assetInfo) => set({ assetInfo }),
  };
});

uiStore.subscribe((s, prev) => {
  const next = extractPlayerSettings(s);
  const before = extractPlayerSettings(prev);
  if (!samePlayerSettings(next, before)) savePlayerSettings(next);
});
