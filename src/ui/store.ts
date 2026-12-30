import { createStore } from 'zustand/vanilla';
import { DEFAULT_TUNING, type Tuning } from '../physics/car';
import type { GraphicsPreset } from '../render/pipeline';

export interface UiState {
  tuning: Tuning;
  cameraMode: 0 | 1;
  cameraShake: boolean;
  debugVisible: boolean;
  preset: GraphicsPreset;
  layer31Mesh: boolean;
  layer32ContactShadow: boolean;
  layer32AO: boolean;
  layer33Materials: boolean;
  layer34Lighting: boolean;
  layer35Reflection: boolean;
  roadSpline: boolean;
  roadSeed: number;
  roadStraight: boolean;
  roadStartS: number;
  trafficSame: number;
  trafficOpp: number;
  assetInfo: string;
  setTuning: (patch: Partial<Tuning>) => void;
  toggleCamera: () => void;
  toggleCameraShake: () => void;
  toggleDebug: () => void;
  setPreset: (preset: GraphicsPreset) => void;
  toggleLayer31: () => void;
  toggleContactShadow: () => void;
  toggleAO: () => void;
  toggleLayer33: () => void;
  toggleLayer34: () => void;
  toggleLayer35: () => void;
  setRoadOpts: (patch: { roadSpline?: boolean; roadSeed?: number; roadStraight?: boolean; roadStartS?: number }) => void;
  setTrafficDensity: (patch: { trafficSame?: number; trafficOpp?: number }) => void;
  setAssetInfo: (s: string) => void;
}

export const uiStore = createStore<UiState>((set) => ({
  tuning: { ...DEFAULT_TUNING },
  cameraMode: 0,
  cameraShake: true,
  debugVisible: true,
  preset: 'high',
  layer31Mesh: true,
  layer32ContactShadow: true,
  layer32AO: false, // default mati di semua preset; evaluasi ulang setelah 3.7
  layer33Materials: true,
  layer34Lighting: true,
  layer35Reflection: true,
  roadSpline: true,
  roadSeed: 2026,
  roadStraight: false,
  roadStartS: 0,
  trafficSame: 14,
  trafficOpp: 4,
  assetInfo: '',
  setTuning: (patch) => set((s) => ({ tuning: { ...s.tuning, ...patch } })),
  toggleCamera: () => set((s) => ({ cameraMode: s.cameraMode ? 0 : 1 })),
  toggleCameraShake: () => set((s) => ({ cameraShake: !s.cameraShake })),
  toggleDebug: () => set((s) => ({ debugVisible: !s.debugVisible })),
  setPreset: (preset) => set({ preset }),
  toggleLayer31: () => set((s) => ({ layer31Mesh: !s.layer31Mesh })),
  toggleContactShadow: () => set((s) => ({ layer32ContactShadow: !s.layer32ContactShadow })),
  toggleAO: () => set((s) => ({ layer32AO: !s.layer32AO })),
  toggleLayer33: () => set((s) => ({ layer33Materials: !s.layer33Materials })),
  toggleLayer34: () => set((s) => ({ layer34Lighting: !s.layer34Lighting })),
  toggleLayer35: () => set((s) => ({ layer35Reflection: !s.layer35Reflection })),
  setRoadOpts: (patch) => set(patch),
  setTrafficDensity: (patch) => set(patch),
  setAssetInfo: (assetInfo) => set({ assetInfo }),
}));
