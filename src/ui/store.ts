import { createStore } from 'zustand/vanilla';
import { DEFAULT_TUNING, type Tuning } from '../physics/car';
import { presetFeatures, type GraphicsPreset } from '../render/presets';

type BoolToggleKey =
  | 'cameraShake' | 'cameraFlash' | 'soundEnabled' | 'debugVisible'
  | 'layer31Mesh' | 'layer32ContactShadow' | 'layer32AO' | 'layer33Materials'
  | 'playerDrops' | 'layer34Lighting' | 'layer35Reflection' | 'layer36MotionBlur'
  | 'layer37TAA' | 'layer37Bloom' | 'layer37Rain' | 'layer37Grade'
  | 'trafficHeadlights' | 'collisionDebris';

export interface UiState {
  tuning: Tuning;
  cameraMode: 0 | 1;
  cameraShake: boolean;
  cameraFlash: boolean;
  /** Suara mesin & efek (default nyala; AudioContext aktif setelah gestur pertama). */
  soundEnabled: boolean;
  /** Volume master 0..1. */
  soundVolume: number;
  debugVisible: boolean;
  preset: GraphicsPreset;
  layer31Mesh: boolean;
  layer32ContactShadow: boolean;
  layer32AO: boolean;
  layer33Materials: boolean;
  /** Fase 5.3: tetesan air (normal map) di cat & kaca mobil pemain. */
  playerDrops: boolean;
  layer34Lighting: boolean;
  layer35Reflection: boolean;
  layer36MotionBlur: boolean;
  layer37TAA: boolean;
  layer37Bloom: boolean;
  layer37Rain: boolean;
  layer37Grade: boolean;
  roadSpline: boolean;
  roadSeed: number;
  roadStraight: boolean;
  roadStartS: number;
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
  toggleLayer31: () => void;
  toggleContactShadow: () => void;
  toggleAO: () => void;
  toggleLayer33: () => void;
  togglePlayerDrops: () => void;
  toggleLayer34: () => void;
  toggleLayer35: () => void;
  toggleLayer36: () => void;
  toggleLayer37TAA: () => void;
  toggleLayer37Bloom: () => void;
  toggleLayer37Rain: () => void;
  toggleLayer37Grade: () => void;
  toggleTrafficHeadlights: () => void;
  toggleCollisionDebris: () => void;
  setNpcPassThrough: (enabled: boolean) => void;
  setNpcWreck: (enabled: boolean) => void;
  setCollisionDamage: (enabled: boolean) => void;
  setRoadOpts: (patch: { roadSpline?: boolean; roadSeed?: number; roadStraight?: boolean; roadStartS?: number }) => void;
  setTrafficDensity: (patch: { trafficSame?: number; trafficOpp?: number }) => void;
  setExpOpts: (patch: { expCamStreak?: boolean; expCamDist?: number; expCamHeight?: number; expCamFov?: number; expStreakLen?: number; expStreakInt?: number }) => void;
  setAssetInfo: (s: string) => void;
}

export const uiStore = createStore<UiState>((set) => {
  const toggle = (key: BoolToggleKey) => (): void => {
    set((s) => {
      const patch: Partial<UiState> = {};
      patch[key] = !s[key];
      return patch;
    });
  };

  return {
    tuning: { ...DEFAULT_TUNING },
    cameraMode: 0,
    cameraShake: true,
    cameraFlash: true,
    soundEnabled: true,
    soundVolume: 0.7,
    debugVisible: false,
    preset: 'high',
    layer31Mesh: true,
    layer32ContactShadow: true,
    layer32AO: true,
    layer33Materials: true,
    playerDrops: true,
    layer34Lighting: true,
    layer35Reflection: true,
    layer36MotionBlur: true,
    layer37TAA: true,
    layer37Bloom: true,
    layer37Rain: true,
    layer37Grade: true,
    roadSpline: true,
    roadSeed: 2026,
    roadStraight: false,
    roadStartS: 0,
    trafficSame: 14,
    trafficOpp: 4,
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
    setTuning: (patch) => set((s) => ({ tuning: { ...s.tuning, ...patch } })),
    toggleCamera: () => set((s) => ({ cameraMode: s.cameraMode ? 0 : 1 })),
    toggleCameraShake: toggle('cameraShake'),
    toggleCameraFlash: toggle('cameraFlash'),
    toggleSound: toggle('soundEnabled'),
    setSoundVolume: (volume) => set({ soundVolume: Math.max(0, Math.min(1, volume)) }),
    toggleDebug: toggle('debugVisible'),
    setPreset: (preset) => {
      const f = presetFeatures(preset);
      set({
        preset,
        layer36MotionBlur: f.motionBlur,
        layer37TAA: f.taa,
        layer37Bloom: f.bloom,
        layer37Rain: f.rain,
        layer37Grade: f.grade,
      });
    },
    toggleLayer31: toggle('layer31Mesh'),
    toggleContactShadow: toggle('layer32ContactShadow'),
    toggleAO: toggle('layer32AO'),
    toggleLayer33: toggle('layer33Materials'),
    togglePlayerDrops: toggle('playerDrops'),
    toggleLayer34: toggle('layer34Lighting'),
    toggleLayer35: toggle('layer35Reflection'),
    toggleLayer36: toggle('layer36MotionBlur'),
    toggleLayer37TAA: toggle('layer37TAA'),
    toggleLayer37Bloom: toggle('layer37Bloom'),
    toggleLayer37Rain: toggle('layer37Rain'),
    toggleLayer37Grade: toggle('layer37Grade'),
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
