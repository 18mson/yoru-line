import { createStore } from 'zustand/vanilla';
import { DEFAULT_TUNING, type Tuning } from '../physics/car';

export interface UiState {
  tuning: Tuning;
  cameraMode: 0 | 1;
  debugVisible: boolean;
  layer31Mesh: boolean;
  assetInfo: string;
  setTuning: (patch: Partial<Tuning>) => void;
  toggleCamera: () => void;
  toggleDebug: () => void;
  toggleLayer31: () => void;
  setAssetInfo: (s: string) => void;
}

export const uiStore = createStore<UiState>((set) => ({
  tuning: { ...DEFAULT_TUNING },
  cameraMode: 0,
  debugVisible: true,
  layer31Mesh: true,
  assetInfo: '',
  setTuning: (patch) => set((s) => ({ tuning: { ...s.tuning, ...patch } })),
  toggleCamera: () => set((s) => ({ cameraMode: s.cameraMode ? 0 : 1 })),
  toggleDebug: () => set((s) => ({ debugVisible: !s.debugVisible })),
  toggleLayer31: () => set((s) => ({ layer31Mesh: !s.layer31Mesh })),
  setAssetInfo: (assetInfo) => set({ assetInfo }),
}));
