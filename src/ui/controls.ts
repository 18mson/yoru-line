import { DEFAULT_TUNING } from '../physics/car';
import type { GraphicsPreset } from '../render/presets';
import type { BackendMode } from '../render/renderer';
import { uiStore, type UiState } from './store';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Callback dari panel DOM ke sistem render/fisika (bukan state UI murni). */
export interface PanelHooks {
  setStreetLightIntensity(value: number): void;
  setBloom(strength: number, threshold: number): void;
  setBodyEnv(value: number): void;
  initialBodyEnv: number;
  loadModelFile(file: File): void;
}

export interface Panel {
  /** Tampilkan nilai bloom awal di slider + label. */
  setBloomDisplay(strength: number, threshold: number): void;
  /** Selaraskan checkbox/select DOM ketika store berubah dari luar panel. */
  sync(state: UiState): void;
}

type ToggleKey =
  | 'cameraShake' | 'cameraFlash' | 'soundEnabled' | 'motionBlur' | 'bloom' | 'rain'
  | 'trafficHeadlights' | 'collisionDebris' | 'playerDrops';

type ToggleAction =
  | 'toggleCameraShake' | 'toggleCameraFlash' | 'toggleSound' | 'toggleMotionBlur'
  | 'toggleBloom' | 'toggleRain' | 'toggleTrafficHeadlights' | 'toggleCollisionDebris'
  | 'togglePlayerDrops';

const TOGGLE_ACTION: Record<ToggleKey, ToggleAction> = {
  cameraShake: 'toggleCameraShake',
  cameraFlash: 'toggleCameraFlash',
  soundEnabled: 'toggleSound',
  motionBlur: 'toggleMotionBlur',
  bloom: 'toggleBloom',
  rain: 'toggleRain',
  trafficHeadlights: 'toggleTrafficHeadlights',
  collisionDebris: 'toggleCollisionDebris',
  playerDrops: 'togglePlayerDrops',
};

function bindCheckbox(id: string, onChange: () => void): HTMLInputElement {
  const el = $<HTMLInputElement>(id);
  el.addEventListener('change', () => {
    el.blur();
    onChange();
  });
  return el;
}

function bindToggle(id: string, key: ToggleKey): HTMLInputElement {
  const el = $<HTMLInputElement>(id);
  el.checked = uiStore.getState()[key];
  return bindCheckbox(id, () => uiStore.getState()[TOGGLE_ACTION[key]]());
}

/** Ikat seluruh kontrol panel Pengaturan/DEV ke uiStore. */
export function bindPanel(hooks: PanelHooks): Panel {
  const state = uiStore.getState();

  const bindTuningRange = (id: 'grip' | 'power' | 'bias', key: 'grip' | 'power' | 'brakeBias'): void => {
    const el = $<HTMLInputElement>(id);
    el.value = String(DEFAULT_TUNING[key]);
    el.addEventListener('input', () => uiStore.getState().setTuning({ [key]: +el.value }));
  };
  bindTuningRange('grip', 'grip');
  bindTuningRange('power', 'power');
  bindTuningRange('bias', 'brakeBias');
  let autoEl!: HTMLInputElement;
  for (const [id, key] of [['abs', 'abs'], ['tc', 'tc'], ['auto', 'auto']] as const) {
    const el = $<HTMLInputElement>(id);
    if (key === 'auto') {
      autoEl = el;
      el.checked = state.tuning.auto;
    }
    el.addEventListener('change', () => {
      el.blur();
      uiStore.getState().setTuning({ [key]: el.checked });
    });
  }

  const cameraShakeEl = bindToggle('cameraShake', 'cameraShake');
  const cameraFlashEl = bindToggle('cameraFlash', 'cameraFlash');
  const collisionDebrisEl = bindToggle('collisionDebris', 'collisionDebris');
  const soundEnabledEl = bindToggle('soundEnabled', 'soundEnabled');
  const motionBlurEl = bindToggle('motionBlur', 'motionBlur');
  const bloomEl = bindToggle('bloom', 'bloom');
  const rainEl = bindToggle('rain', 'rain');
  const trafficHeadlightsEl = bindToggle('trafficHeadlights', 'trafficHeadlights');
  const playerDropsEl = bindToggle('playerDrops', 'playerDrops');

  const soundVolEl = $<HTMLInputElement>('soundVol');
  const soundVolValEl = $<HTMLElement>('soundVolVal');
  soundVolEl.value = String(Math.round(state.soundVolume * 100));
  soundVolValEl.textContent = soundVolEl.value;
  soundVolEl.addEventListener('input', () => {
    soundVolValEl.textContent = soundVolEl.value;
    uiStore.getState().setSoundVolume(+soundVolEl.value / 100);
  });

  const pjuIntEl = $<HTMLInputElement>('pjuInt');
  const bloomStrEl = $<HTMLInputElement>('bloomStr');
  const bloomThrEl = $<HTMLInputElement>('bloomThr');
  const syncLightSliders = (): void => {
    const pju = parseFloat(pjuIntEl.value);
    const bStr = parseFloat(bloomStrEl.value);
    const bThr = parseFloat(bloomThrEl.value);
    $('pjuIntVal').textContent = String(pju);
    $('bloomStrVal').textContent = bStr.toFixed(2);
    $('bloomThrVal').textContent = bThr.toFixed(1);
    hooks.setStreetLightIntensity(pju);
    hooks.setBloom(bStr, bThr);
  };
  pjuIntEl.addEventListener('input', syncLightSliders);
  bloomStrEl.addEventListener('input', syncLightSliders);
  bloomThrEl.addEventListener('input', syncLightSliders);

  const bodyEnvEl = $<HTMLInputElement>('bodyEnv');
  const bodyEnvValEl = $<HTMLElement>('bodyEnvVal');
  const initialBodyEnv = hooks.initialBodyEnv;
  bodyEnvEl.value = String(initialBodyEnv);
  bodyEnvValEl.textContent = initialBodyEnv.toFixed(2);
  bodyEnvEl.addEventListener('input', () => {
    const v = +bodyEnvEl.value;
    bodyEnvValEl.textContent = v.toFixed(2);
    hooks.setBodyEnv(v);
  });

  const roadSplineEl = $<HTMLInputElement>('roadSpline');
  roadSplineEl.checked = state.roadSpline;
  roadSplineEl.addEventListener('change', () => {
    roadSplineEl.blur();
    uiStore.getState().setRoadOpts({ roadSpline: roadSplineEl.checked });
  });

  const roadSeedEl = $<HTMLInputElement>('roadSeed');
  roadSeedEl.value = String(state.roadSeed);
  roadSeedEl.addEventListener('change', () => {
    const v = parseInt(roadSeedEl.value, 10);
    if (Number.isFinite(v)) uiStore.getState().setRoadOpts({ roadSeed: v });
    roadSeedEl.blur();
  });

  const roadStraightEl = $<HTMLInputElement>('roadStraight');
  roadStraightEl.checked = state.roadStraight;
  roadStraightEl.addEventListener('change', () => {
    roadStraightEl.blur();
    uiStore.getState().setRoadOpts({ roadStraight: roadStraightEl.checked });
  });

  const roadRandomEl = $<HTMLInputElement>('roadRandom');
  roadRandomEl.checked = state.roadRandom;
  roadRandomEl.addEventListener('change', () => {
    roadRandomEl.blur();
    uiStore.getState().setRoadOpts({ roadRandom: roadRandomEl.checked });
  });

  const roadStartSEl = $<HTMLInputElement>('roadStartS');
  roadStartSEl.value = String(state.roadStartS);
  roadStartSEl.addEventListener('change', () => {
    const v = Math.max(0, parseInt(roadStartSEl.value, 10) || 0);
    roadStartSEl.value = String(v);
    uiStore.getState().setRoadOpts({ roadStartS: v });
    roadStartSEl.blur();
  });
  $<HTMLButtonElement>('roadJump20k').onclick = () => {
    roadStartSEl.value = '20000';
    roadSplineEl.checked = true;
    uiStore.getState().setRoadOpts({ roadSpline: true, roadStartS: 20000 });
  };

  // Mendukung ?startS=20000 lewat URL untuk uji jarak jauh langsung.
  const urlStartS = parseInt(new URLSearchParams(location.search).get('startS') ?? '', 10);
  if (Number.isFinite(urlStartS) && urlStartS > 0) {
    roadStartSEl.value = String(urlStartS);
    roadSplineEl.checked = true;
    uiStore.getState().setRoadOpts({ roadSpline: true, roadStartS: urlStartS });
  }

  const trafficSameEl = $<HTMLInputElement>('trafficSame');
  const trafficSameVal = $<HTMLElement>('trafficSameVal');
  trafficSameEl.value = String(state.trafficSame);
  trafficSameVal.textContent = trafficSameEl.value;
  trafficSameEl.addEventListener('input', () => {
    trafficSameVal.textContent = trafficSameEl.value;
    uiStore.getState().setTrafficDensity({ trafficSame: +trafficSameEl.value });
  });

  const trafficOppEl = $<HTMLInputElement>('trafficOpp');
  const trafficOppVal = $<HTMLElement>('trafficOppVal');
  trafficOppEl.value = String(state.trafficOpp);
  trafficOppVal.textContent = trafficOppEl.value;
  trafficOppEl.addEventListener('input', () => {
    trafficOppVal.textContent = trafficOppEl.value;
    uiStore.getState().setTrafficDensity({ trafficOpp: +trafficOppEl.value });
  });

  const npcPassThroughEl = $<HTMLInputElement>('npcPassThrough');
  npcPassThroughEl.checked = state.npcPassThrough;
  npcPassThroughEl.addEventListener('change', () => {
    npcPassThroughEl.blur();
    uiStore.getState().setNpcPassThrough(npcPassThroughEl.checked);
  });

  const npcWreckEl = $<HTMLInputElement>('npcWreck');
  npcWreckEl.checked = state.npcWreck;
  npcWreckEl.addEventListener('change', () => {
    npcWreckEl.blur();
    uiStore.getState().setNpcWreck(npcWreckEl.checked);
  });

  const collisionDamageEl = $<HTMLInputElement>('collisionDamage');
  collisionDamageEl.checked = state.collisionDamage;
  collisionDamageEl.addEventListener('change', () => {
    collisionDamageEl.blur();
    uiStore.getState().setCollisionDamage(collisionDamageEl.checked);
  });

  const expCamStreakEl = $<HTMLInputElement>('expCamStreak');
  expCamStreakEl.checked = state.expCamStreak;
  expCamStreakEl.addEventListener('change', () => {
    expCamStreakEl.blur();
    uiStore.getState().setExpOpts({ expCamStreak: expCamStreakEl.checked });
  });
  for (const [id, key] of [
    ['expCamDist', 'expCamDist'],
    ['expCamHeight', 'expCamHeight'],
    ['expCamFov', 'expCamFov'],
    ['expStreakLen', 'expStreakLen'],
    ['expStreakInt', 'expStreakInt'],
  ] as const) {
    const el = $<HTMLInputElement>(id);
    el.value = String(state[key]);
    el.addEventListener('input', () => uiStore.getState().setExpOpts({ [key]: +el.value }));
  }

  const presetEl = $<HTMLSelectElement>('preset');
  presetEl.value = state.preset;
  presetEl.addEventListener('change', () => {
    presetEl.blur();
    uiStore.getState().setPreset(presetEl.value as GraphicsPreset);
  });

  const fileEl = $<HTMLInputElement>('file');
  fileEl.onchange = (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.blur();
    hooks.loadModelFile(file);
  };

  const toggleBtn = $<HTMLButtonElement>('toggleBackend');
  toggleBtn.onclick = () => {
    const url = new URL(location.href);
    // mode aktif disimpan di dataset oleh bindBackend
    if (toggleBtn.dataset.mode === 'webgl') {
      url.searchParams.delete('backend');
      url.searchParams.delete('forceWebGL');
    } else url.searchParams.set('backend', 'webgl');
    location.href = url.toString();
  };

  const setChecked = (el: HTMLInputElement, v: boolean): void => {
    if (el.checked !== v) el.checked = v;
  };

  return {
    setBloomDisplay(strength, threshold) {
      bloomStrEl.value = String(strength);
      bloomThrEl.value = String(threshold);
      $('bloomStrVal').textContent = strength.toFixed(2);
      $('bloomThrVal').textContent = threshold.toFixed(1);
    },
    sync(s) {
      setChecked(cameraShakeEl, s.cameraShake);
      setChecked(cameraFlashEl, s.cameraFlash);
      setChecked(collisionDebrisEl, s.collisionDebris);
      setChecked(soundEnabledEl, s.soundEnabled);
      setChecked(motionBlurEl, s.motionBlur);
      setChecked(bloomEl, s.bloom);
      setChecked(rainEl, s.rain);
      setChecked(trafficHeadlightsEl, s.trafficHeadlights);
      setChecked(playerDropsEl, s.playerDrops);
      setChecked(npcPassThroughEl, s.npcPassThrough);
      setChecked(npcWreckEl, s.npcWreck);
      setChecked(collisionDamageEl, s.collisionDamage);
      setChecked(expCamStreakEl, s.expCamStreak);
      setChecked(roadSplineEl, s.roadSpline);
      setChecked(roadStraightEl, s.roadStraight);
      setChecked(roadRandomEl, s.roadRandom);
      setChecked(autoEl, s.tuning.auto);
      if (presetEl.value !== s.preset) presetEl.value = s.preset;
      if (roadStartSEl.value !== String(s.roadStartS)) roadStartSEl.value = String(s.roadStartS);
    },
  };
}

/** Isi label backend dan tombol ganti backend. */
export function showBackend(mode: BackendMode, backend: string): void {
  $('backendName').textContent = backend;
  const toggleBtn = $<HTMLButtonElement>('toggleBackend');
  toggleBtn.textContent = mode === 'webgl' ? 'Pakai WebGPU' : 'Paksa WebGL 2';
  toggleBtn.dataset.mode = mode;
}
