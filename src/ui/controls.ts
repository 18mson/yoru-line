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

function bindCheckbox(id: string, onChange: () => void): HTMLInputElement {
  const el = $<HTMLInputElement>(id);
  el.addEventListener('change', () => {
    el.blur();
    onChange();
  });
  return el;
}

function bindToggle(id: string, key: 'cameraShake' | 'cameraFlash' | 'soundEnabled' | 'layer31Mesh' | 'layer32ContactShadow' | 'layer32AO' | 'layer33Materials' | 'playerDrops' | 'layer34Lighting' | 'layer35Reflection' | 'layer36MotionBlur' | 'layer37TAA' | 'layer37Bloom' | 'layer37Rain' | 'layer37Grade' | 'trafficHeadlights' | 'collisionDebris'): HTMLInputElement {
  const el = $<HTMLInputElement>(id);
  el.checked = uiStore.getState()[key];
  return bindCheckbox(id, () => uiStore.getState()[key === 'cameraShake' ? 'toggleCameraShake'
    : key === 'cameraFlash' ? 'toggleCameraFlash'
    : key === 'soundEnabled' ? 'toggleSound'
    : key === 'layer31Mesh' ? 'toggleLayer31'
    : key === 'layer32ContactShadow' ? 'toggleContactShadow'
    : key === 'layer32AO' ? 'toggleAO'
    : key === 'layer33Materials' ? 'toggleLayer33'
    : key === 'playerDrops' ? 'togglePlayerDrops'
    : key === 'layer34Lighting' ? 'toggleLayer34'
    : key === 'layer35Reflection' ? 'toggleLayer35'
    : key === 'layer36MotionBlur' ? 'toggleLayer36'
    : key === 'layer37TAA' ? 'toggleLayer37TAA'
    : key === 'layer37Bloom' ? 'toggleLayer37Bloom'
    : key === 'layer37Rain' ? 'toggleLayer37Rain'
    : key === 'layer37Grade' ? 'toggleLayer37Grade'
    : key === 'trafficHeadlights' ? 'toggleTrafficHeadlights'
    : 'toggleCollisionDebris']());
}

/** Ikat seluruh kontrol panel Tuning/opsi ke uiStore. */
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
  for (const [id, key] of [['abs', 'abs'], ['tc', 'tc'], ['auto', 'auto']] as const) {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('change', () => {
      el.blur();
      uiStore.getState().setTuning({ [key]: el.checked });
    });
  }

  const cameraShakeEl = bindToggle('cameraShake', 'cameraShake');
  const cameraFlashEl = bindToggle('cameraFlash', 'cameraFlash');
  const collisionDebrisEl = bindToggle('collisionDebris', 'collisionDebris');
  const soundEnabledEl = bindToggle('soundEnabled', 'soundEnabled');

  const soundVolEl = $<HTMLInputElement>('soundVol');
  const soundVolValEl = $<HTMLElement>('soundVolVal');
  soundVolEl.value = String(Math.round(state.soundVolume * 100));
  soundVolValEl.textContent = soundVolEl.value;
  soundVolEl.addEventListener('input', () => {
    soundVolValEl.textContent = soundVolEl.value;
    uiStore.getState().setSoundVolume(+soundVolEl.value / 100);
  });

  bindToggle('layer31', 'layer31Mesh');
  bindToggle('layer32Shd', 'layer32ContactShadow');
  const layer32AoEl = bindToggle('layer32Ao', 'layer32AO');
  bindToggle('layer33', 'layer33Materials');
  bindToggle('playerDrops', 'playerDrops');
  bindToggle('layer34', 'layer34Lighting');
  const trafficHeadlightsEl = bindToggle('trafficHeadlights', 'trafficHeadlights');
  bindToggle('layer35', 'layer35Reflection');
  const layer36El = bindToggle('layer36', 'layer36MotionBlur');
  const layer37TaaEl = bindToggle('layer37TAA', 'layer37TAA');
  const layer37BloomEl = bindToggle('layer37Bloom', 'layer37Bloom');
  const layer37RainEl = bindToggle('layer37Rain', 'layer37Rain');
  const layer37GradeEl = bindToggle('layer37Grade', 'layer37Grade');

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
      setChecked(layer32AoEl, s.layer32AO);
      setChecked(trafficHeadlightsEl, s.trafficHeadlights);
      setChecked(layer36El, s.layer36MotionBlur);
      setChecked(layer37TaaEl, s.layer37TAA);
      setChecked(layer37BloomEl, s.layer37Bloom);
      setChecked(layer37RainEl, s.layer37Rain);
      setChecked(layer37GradeEl, s.layer37Grade);
      setChecked(npcPassThroughEl, s.npcPassThrough);
      setChecked(npcWreckEl, s.npcWreck);
      setChecked(collisionDamageEl, s.collisionDamage);
      setChecked(expCamStreakEl, s.expCamStreak);
      setChecked(roadSplineEl, s.roadSpline);
      setChecked(roadStraightEl, s.roadStraight);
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
