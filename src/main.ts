import * as THREE from 'three/webgpu';
import { initAssetLoader, loadCar, parseGlb, type LoadedCar } from './assets/loader';
import { MANIFEST } from './assets/manifest';
import { DEFAULT_TUNING, bodySlip, clamp } from './physics/car';
import { CONTACT_SHADOW_Y, createContactShadowMesh, createDynamicCastShadowMesh } from './render/contactShadow';
import { smoothDynamicShadow, type DynamicShadowState } from './render/dynamicShadowMath';
import { composeWheelPose } from './render/wheelPose';
import { createScenePipeline, type AoStage, type GraphicsPreset } from './render/pipeline';
import { motionBlurSpeedFactor } from './render/effectsMath';
import { Weather37, type TrafficSpraySource } from './render/weather37';
import { computePixelRatio, createRenderer } from './render/renderer';
import { OUTER_BARRIER_X } from './road/slice500';
import { applyClayOverride, buildSlice31World, type ReflectionMode } from './render/slice31';
import { DEFAULT_BODY_ENV_INTENSITY, playerDropsStrength, playerHeadlightIntensity, setPlayerBodyEnvIntensity, upgradeCarMaterials } from './render/materials33';
import { playerDropletStrength } from './render/rainDroplets';
import { PhysicsClient } from './game/physicsClient';
import { CollisionFeedback, rumbleFor, type RumblePulse } from './game/collisionFeedback';
import { CollisionSparks } from './render/collisionSparks';
import { CarAudio } from './audio/carAudio';
import { InputController } from './game/input';
import { SIDE_CAM_HEIGHT, sideCamOffset, smoothSideBlend } from './game/sideCamera';
import { Ablation } from './render/ablation';
import { DebugOverlay } from './ui/debug';
import { uiStore } from './ui/store';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main(): Promise<void> {
  const { renderer, mode, backend } = await createRenderer(location.search, uiStore.getState().preset);
  initAssetLoader(renderer);
  document.body.prepend(renderer.domElement);

  $('backendName').textContent = backend;
  const toggleBtn = $<HTMLButtonElement>('toggleBackend');
  toggleBtn.textContent = mode === 'webgl' ? 'Pakai WebGPU' : 'Paksa WebGL 2';
  toggleBtn.onclick = () => {
    const url = new URL(location.href);
    if (mode === 'webgl') { url.searchParams.delete('backend'); url.searchParams.delete('forceWebGL'); }
    else url.searchParams.set('backend', 'webgl');
    location.href = url.toString();
  };

  const PLAYER_HEADLIGHT_INTENSITY = 46;
  const cam = new THREE.PerspectiveCamera(65, 1, 0.1, 1500);
  const activeReflMode = (): ReflectionMode => {
    const st = uiStore.getState();
    if (!st.layer35Reflection) return 'off';
    return st.preset === 'high' ? 'mirror' : 'analytic';
  };
  const world = buildSlice31World(
    renderer,
    uiStore.getState().layer33Materials,
    uiStore.getState().layer34Lighting,
    activeReflMode(),
  );
  const { scene } = world;
  function applyPixelRatioAndSize(): void {
    renderer.setPixelRatio(computePixelRatio(uiStore.getState().preset, backend, devicePixelRatio));
    renderer.setSize(innerWidth, innerHeight);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  }
  addEventListener('resize', applyPixelRatioAndSize);
  applyPixelRatioAndSize();
  if (innerWidth < 600) ($('tune') as HTMLDetailsElement).open = ($('help') as HTMLDetailsElement).open = false;

  // mobil: car (posisi, yaw) > body (pitch, roll) > model dari manifest
  const car = new THREE.Group();
  car.rotation.order = 'YXZ';
  const body = new THREE.Group();
  car.add(body);
  const [pw, , pl] = MANIFEST['car.player'].size;
  const playerShadow = createContactShadowMesh(pw, pl);
  // Perkecil bayangan kontak statis agar hanya menutup kolong & tapak ban (~seukuran bodi),
  // sehingga tidak melebar keluar ke sisi terang dan bertumpuk dengan playerCastShadow.
  playerShadow.scale.set(0.76, 1, 0.78);
  const playerCastShadow = createDynamicCastShadowMesh(pw, pl);
  let dynShadowState: DynamicShadowState = { localX: 0, localZ: 0, scaleX: 1, scaleZ: 1, opacity: 0 };
  car.add(playerCastShadow, playerShadow);
  scene.add(car);
  const weather = new Weather37(scene, car);
  const splashGroundHeight = (gx: number, gz: number): number | null => {
    const proj = world.projectSpline(gx, gz);
    if (proj) {
      const ad = Math.abs(proj.d);
      if (ad < 0.7 || ad > OUTER_BARRIER_X - 0.4) return null;
      return proj.sample.y;
    }
    return Math.abs(gx) < OUTER_BARRIER_X - 0.4 ? 0 : null;
  };
  const collisionSparks = new CollisionSparks(scene);
  const carAudio = new CarAudio();
  const collisionFeedback = new CollisionFeedback();
  const impactFlashEl = $<HTMLElement>('impactFlash');
  let lastCollisionSeq = 0;
  let lastCollisionKind = '-';
  let lastFlashOpacity = -1;
  let lastRumbleAt = -1000;
  const playRumble = (pulse: RumblePulse): void => {
    const nowMs = performance.now();
    if (nowMs - lastRumbleAt < 140) return;
    lastRumbleAt = nowMs;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      const actuator = pad?.vibrationActuator;
      if (!pad || !actuator || typeof actuator.playEffect !== 'function') continue;
      try {
        const p = actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: pulse.durationMs,
          weakMagnitude: pulse.weak,
          strongMagnitude: pulse.strong,
        });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Gamepad tanpa dukungan dual-rumble.
      }
    }
  };
  function resetCollisionFx(): void {
    collisionFeedback.reset();
    collisionSparks.reset();
    collisionSparks.update(0, cam.position);
    carAudio.reset();
    lastFlashOpacity = 0;
    impactFlashEl.style.opacity = '0';
    lastRumbleAt = -1000;
    lastCollisionKind = '-';
  }
  const trafficSpraySources: TrafficSpraySource[] = [];
  const head = new THREE.SpotLight(0xfff2dc, uiStore.getState().layer34Lighting ? PLAYER_HEADLIGHT_INTENSITY : 0, 95, 0.34, 0.5, 1.3);
  head.position.set(0, 0.5, 1.72);
  head.target.position.set(0, -1.25, 14);
  const rearBounceL = new THREE.PointLight(0xff1a0a, uiStore.getState().layer34Lighting ? 0.5 : 0, 3.5, 2.0);
  rearBounceL.position.set(-0.60, 0.62, -1.90);
  const rearBounceR = new THREE.PointLight(0xff1a0a, uiStore.getState().layer34Lighting ? 0.5 : 0, 3.5, 2.0);
  rearBounceR.position.set(0.60, 0.62, -1.90);
  playerHeadlightIntensity.value = uiStore.getState().layer34Lighting ? 1 : 0;
  car.add(head, head.target, rearBounceL, rearBounceR);

  let model: LoadedCar | null = null;
  let bodyEnvIntensity = DEFAULT_BODY_ENV_INTENSITY;
  const wheelBase: THREE.Quaternion[] = [];
  function setModel(m: LoadedCar): void {
    if (model) body.remove(model.root);
    model = m;
    upgradeCarMaterials(m.root, true, world.taillightIntensity, bodyEnvIntensity, world.brakeLightIntensity);
    applyClayOverride(m.root, !uiStore.getState().layer33Materials);
    body.add(m.root);
    world.setMaterialsEnabled(uiStore.getState().layer33Materials, m.root);
    wheelBase.length = 0;
    m.wheels.forEach((w) => wheelBase.push(w.quaternion.clone()));
    uiStore.getState().setAssetInfo(m.message);
  }
  loadCar('car.player').then(setModel);

  $<HTMLInputElement>('file').onchange = async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    input.blur();
    try {
      setModel(await parseGlb('car.player', await f.arrayBuffer()));
    } catch {
      uiStore.getState().setAssetInfo('Model gagal dibaca. Ekspor ulang sebagai GLB tanpa kompresi.');
    }
  };

  // panel tuning ke store
  const bindRange = (id: 'grip' | 'power', key: 'grip' | 'power') => {
    const el = $<HTMLInputElement>(id);
    el.value = String(DEFAULT_TUNING[key]);
    el.addEventListener('input', () => uiStore.getState().setTuning({ [key]: +el.value }));
  };
  bindRange('grip', 'grip');
  bindRange('power', 'power');
  const bias = $<HTMLInputElement>('bias');
  bias.value = String(DEFAULT_TUNING.brakeBias);
  bias.addEventListener('input', () => uiStore.getState().setTuning({ brakeBias: +bias.value }));
  for (const [id, key] of [['abs', 'abs'], ['tc', 'tc'], ['auto', 'auto']] as const) {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('change', () => { el.blur(); uiStore.getState().setTuning({ [key]: el.checked }); });
  }
  const cameraShakeEl = $<HTMLInputElement>('cameraShake');
  cameraShakeEl.checked = uiStore.getState().cameraShake;
  cameraShakeEl.addEventListener('change', () => {
    cameraShakeEl.blur();
    uiStore.getState().toggleCameraShake();
  });
  const cameraFlashEl = $<HTMLInputElement>('cameraFlash');
  cameraFlashEl.checked = uiStore.getState().cameraFlash;
  cameraFlashEl.addEventListener('change', () => {
    cameraFlashEl.blur();
    uiStore.getState().toggleCameraFlash();
  });
  const soundEnabledEl = $<HTMLInputElement>('soundEnabled');
  soundEnabledEl.checked = uiStore.getState().soundEnabled;
  soundEnabledEl.addEventListener('change', () => {
    soundEnabledEl.blur();
    uiStore.getState().toggleSound();
  });
  const soundVolEl = $<HTMLInputElement>('soundVol');
  const soundVolValEl = $<HTMLElement>('soundVolVal');
  soundVolEl.value = String(Math.round(uiStore.getState().soundVolume * 100));
  soundVolValEl.textContent = soundVolEl.value;
  soundVolEl.addEventListener('input', () => {
    soundVolValEl.textContent = soundVolEl.value;
    uiStore.getState().setSoundVolume(+soundVolEl.value / 100);
  });

  const layer31El = $<HTMLInputElement>('layer31');
  layer31El.checked = uiStore.getState().layer31Mesh;
  layer31El.addEventListener('change', () => {
    layer31El.blur();
    uiStore.getState().toggleLayer31();
  });
  const layer32ShdEl = $<HTMLInputElement>('layer32Shd');
  layer32ShdEl.checked = uiStore.getState().layer32ContactShadow;
  layer32ShdEl.addEventListener('change', () => { layer32ShdEl.blur(); uiStore.getState().toggleContactShadow(); });

  const layer32AoEl = $<HTMLInputElement>('layer32Ao');
  layer32AoEl.checked = uiStore.getState().layer32AO;
  layer32AoEl.addEventListener('change', () => { layer32AoEl.blur(); uiStore.getState().toggleAO(); });

  const layer33El = $<HTMLInputElement>('layer33');
  layer33El.checked = uiStore.getState().layer33Materials;
  layer33El.addEventListener('change', () => { layer33El.blur(); uiStore.getState().toggleLayer33(); });
  const playerDropsEl = $<HTMLInputElement>('playerDrops');
  playerDropsEl.checked = uiStore.getState().playerDrops;
  playerDropsEl.addEventListener('change', () => { playerDropsEl.blur(); uiStore.getState().togglePlayerDrops(); });

  const layer34El = $<HTMLInputElement>('layer34');
  layer34El.checked = uiStore.getState().layer34Lighting;
  layer34El.addEventListener('change', () => { layer34El.blur(); uiStore.getState().toggleLayer34(); });

  const trafficHeadlightsEl = $<HTMLInputElement>('trafficHeadlights');
  trafficHeadlightsEl.checked = uiStore.getState().trafficHeadlights;
  trafficHeadlightsEl.addEventListener('change', () => {
    trafficHeadlightsEl.blur();
    uiStore.getState().toggleTrafficHeadlights();
  });

  const pjuIntEl = $<HTMLInputElement>('pjuInt');
  const bloomStrEl = $<HTMLInputElement>('bloomStr');
  const bloomThrEl = $<HTMLInputElement>('bloomThr');
  const syncLightSliders = () => {
    const pju = parseFloat(pjuIntEl.value);
    const bStr = parseFloat(bloomStrEl.value);
    const bThr = parseFloat(bloomThrEl.value);
    $('pjuIntVal').textContent = String(pju);
    $('bloomStrVal').textContent = bStr.toFixed(2);
    $('bloomThrVal').textContent = bThr.toFixed(1);
    world.setStreetLightIntensity(pju);
    pipeline.setBloom(bStr, bThr);
  };
  pjuIntEl.addEventListener('input', syncLightSliders);
  bloomStrEl.addEventListener('input', syncLightSliders);
  bloomThrEl.addEventListener('input', syncLightSliders);

  const bodyEnvEl = $<HTMLInputElement>('bodyEnv');
  const bodyEnvValEl = $<HTMLElement>('bodyEnvVal');
  bodyEnvEl.value = String(bodyEnvIntensity);
  bodyEnvValEl.textContent = bodyEnvIntensity.toFixed(2);
  bodyEnvEl.addEventListener('input', () => {
    bodyEnvIntensity = +bodyEnvEl.value;
    bodyEnvValEl.textContent = bodyEnvIntensity.toFixed(2);
    if (model) setPlayerBodyEnvIntensity(model.root, bodyEnvIntensity);
  });

  const layer35El = $<HTMLInputElement>('layer35');
  layer35El.checked = uiStore.getState().layer35Reflection;
  layer35El.addEventListener('change', () => { layer35El.blur(); uiStore.getState().toggleLayer35(); });

  const layer36El = $<HTMLInputElement>('layer36');
  layer36El.checked = uiStore.getState().layer36MotionBlur;
  layer36El.addEventListener('change', () => { layer36El.blur(); uiStore.getState().toggleLayer36(); });

  const layer37TaaEl = $<HTMLInputElement>('layer37TAA');
  layer37TaaEl.checked = uiStore.getState().layer37TAA;
  layer37TaaEl.addEventListener('change', () => { layer37TaaEl.blur(); uiStore.getState().toggleLayer37TAA(); });
  const layer37BloomEl = $<HTMLInputElement>('layer37Bloom');
  layer37BloomEl.checked = uiStore.getState().layer37Bloom;
  layer37BloomEl.addEventListener('change', () => { layer37BloomEl.blur(); uiStore.getState().toggleLayer37Bloom(); });
  const layer37RainEl = $<HTMLInputElement>('layer37Rain');
  layer37RainEl.checked = uiStore.getState().layer37Rain;
  layer37RainEl.addEventListener('change', () => { layer37RainEl.blur(); uiStore.getState().toggleLayer37Rain(); });
  const layer37GradeEl = $<HTMLInputElement>('layer37Grade');
  layer37GradeEl.checked = uiStore.getState().layer37Grade;
  layer37GradeEl.addEventListener('change', () => { layer37GradeEl.blur(); uiStore.getState().toggleLayer37Grade(); });

  const roadSplineEl = $<HTMLInputElement>('roadSpline');
  roadSplineEl.checked = uiStore.getState().roadSpline;
  roadSplineEl.addEventListener('change', () => {
    roadSplineEl.blur();
    uiStore.getState().setRoadOpts({ roadSpline: roadSplineEl.checked });
  });

  const roadSeedEl = $<HTMLInputElement>('roadSeed');
  roadSeedEl.value = String(uiStore.getState().roadSeed);
  roadSeedEl.addEventListener('change', () => {
    const v = parseInt(roadSeedEl.value, 10);
    if (Number.isFinite(v)) uiStore.getState().setRoadOpts({ roadSeed: v });
    roadSeedEl.blur();
  });

  const roadStraightEl = $<HTMLInputElement>('roadStraight');
  roadStraightEl.checked = uiStore.getState().roadStraight;
  roadStraightEl.addEventListener('change', () => {
    roadStraightEl.blur();
    uiStore.getState().setRoadOpts({ roadStraight: roadStraightEl.checked });
  });

  const roadStartSEl = $<HTMLInputElement>('roadStartS');
  roadStartSEl.value = String(uiStore.getState().roadStartS);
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

  // Mendukung ?startS=20000 lewat URL untuk uji jarak jauh langsung
  const urlStartS = parseInt(new URLSearchParams(location.search).get('startS') ?? '', 10);
  if (Number.isFinite(urlStartS) && urlStartS > 0) {
    roadStartSEl.value = String(urlStartS);
    roadSplineEl.checked = true;
    uiStore.getState().setRoadOpts({ roadSpline: true, roadStartS: urlStartS });
  }

  const trafficSameEl = $<HTMLInputElement>('trafficSame');
  const trafficSameVal = $<HTMLElement>('trafficSameVal');
  trafficSameEl.value = String(uiStore.getState().trafficSame);
  trafficSameVal.textContent = trafficSameEl.value;
  trafficSameEl.addEventListener('input', () => {
    trafficSameVal.textContent = trafficSameEl.value;
    uiStore.getState().setTrafficDensity({ trafficSame: +trafficSameEl.value });
  });

  const trafficOppEl = $<HTMLInputElement>('trafficOpp');
  const trafficOppVal = $<HTMLElement>('trafficOppVal');
  trafficOppEl.value = String(uiStore.getState().trafficOpp);
  trafficOppVal.textContent = trafficOppEl.value;
  trafficOppEl.addEventListener('input', () => {
    trafficOppVal.textContent = trafficOppEl.value;
    uiStore.getState().setTrafficDensity({ trafficOpp: +trafficOppEl.value });
  });

  const npcPassThroughEl = $<HTMLInputElement>('npcPassThrough');
  npcPassThroughEl.checked = uiStore.getState().npcPassThrough;
  npcPassThroughEl.addEventListener('change', () => {
    npcPassThroughEl.blur();
    uiStore.getState().setNpcPassThrough(npcPassThroughEl.checked);
  });

  const expCamStreakEl = $<HTMLInputElement>('expCamStreak');
  expCamStreakEl.checked = uiStore.getState().expCamStreak;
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
    el.value = String(uiStore.getState()[key]);
    el.addEventListener('input', () => uiStore.getState().setExpOpts({ [key]: +el.value }));
  }

  const presetEl = $<HTMLSelectElement>('preset');
  presetEl.value = uiStore.getState().preset;
  presetEl.addEventListener('change', () => {
    presetEl.blur();
    uiStore.getState().setPreset(presetEl.value as GraphicsPreset);
  });

  const pipeline = createScenePipeline(renderer, scene, cam, world.mirrorScene, world.setMirrorDepthMask);
  pipeline.setPreset(uiStore.getState().preset);
  // Terapkan bloom sejak startup; sebelumnya nilai baru berlaku setelah slider digeser.
  const BLOOM = { strength: 0.35, threshold: 0.9 };
  pipeline.setBloom(BLOOM.strength, BLOOM.threshold);
  bloomStrEl.value = String(BLOOM.strength);
  bloomThrEl.value = String(BLOOM.threshold);
  $('bloomStrVal').textContent = BLOOM.strength.toFixed(2);
  $('bloomThrVal').textContent = BLOOM.threshold.toFixed(1);
  // ?off=pt,spot mematikan sumber cahaya untuk mencari penyebab sisi terang/gelap.
  const lightsOff = new URLSearchParams(location.search).get('off')?.split(',') ?? [];
  if (lightsOff.includes('pt')) world.setBenchOverrides({ ibl: true, pt: false, fog: true });
  let ablation: Ablation | null = null;
  $('info').textContent = '';

  const benchStages: AoStage[] = ['off', 'prepass', 'noblur', 'full'];
  let bench: { idx: number; frames: number; sums: Record<AoStage, number>; counts: Record<AoStage, number> } | null = null;
  $<HTMLButtonElement>('benchAo').onclick = () => {
    if (bench || bench34) return;
    bench = {
      idx: 0,
      frames: 0,
      sums: { off: 0, prepass: 0, noblur: 0, full: 0 },
      counts: { off: 0, prepass: 0, noblur: 0, full: 0 },
    };
    debug.setAoBreakdown('mengukur...');
  };

  type BenchStep = {
    name: string;
    stage: 'off' | 'full';
    ibl: boolean;
    spot: boolean;
    pt: boolean;
    fog: boolean;
    pr: number;
  };
  const origPR = computePixelRatio(uiStore.getState().preset, backend, devicePixelRatio);
  let bench35: { idx: number; frameInStep: number; samples: [number[], number[]]; drawCalls: [number, number] } | null = null;
  $<HTMLButtonElement>('bench35').onclick = () => {
    if (bench || bench34 || bench35 || bench36 || bench37) return;
    bench35 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
    debug.set35Breakdown('mengukur off / on...');
  };
  let bench36: { idx: number; frameInStep: number; samples: [number[], number[]]; drawCalls: [number, number] } | null = null;
  $<HTMLButtonElement>('bench36').onclick = () => {
    if (bench || bench34 || bench35 || bench36 || bench37) return;
    bench36 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
    debug.set36Breakdown('mengukur off / on...');
  };
  let bench37: { idx: number; frameInStep: number; samples: [number[], number[]]; drawCalls: [number, number] } | null = null;
  $<HTMLButtonElement>('bench37').onclick = () => {
    if (bench || bench34 || bench35 || bench36 || bench37) return;
    bench37 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
    debug.set37Breakdown('mengukur off / on...');
  };
  const bench34Steps: BenchStep[] = [
    { name: 'full', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: origPR },
    { name: 'noIbl', stage: 'full', ibl: false, spot: true, pt: true, fog: true, pr: origPR },
    { name: 'noSpot', stage: 'full', ibl: true, spot: false, pt: true, fog: true, pr: origPR },
    { name: 'noPt', stage: 'full', ibl: true, spot: true, pt: false, fog: true, pr: origPR },
    { name: 'noFog', stage: 'full', ibl: true, spot: true, pt: true, fog: false, pr: origPR },
    { name: 'off', stage: 'off', ibl: false, spot: false, pt: false, fog: true, pr: origPR },
    { name: 'pr1.25', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: 1.25 },
    { name: 'pr1.00', stage: 'full', ibl: true, spot: true, pt: true, fog: true, pr: 1.0 },
  ];
  const WARMUP = 12;
  const SAMPLES = 24;
  let bench34: {
    idx: number;
    frameInStep: number;
    samples: number[][];
    frozenPose: { x: number; z: number; psi: number } | null;
  } | null = null;
  $<HTMLButtonElement>('bench34').onclick = () => {
    if (bench || bench34 || bench35 || bench36 || bench37) return;
    bench34 = { idx: 0, frameInStep: 0, samples: bench34Steps.map(() => []), frozenPose: null };
    debug.set34Breakdown(`mengukur (dpr=${renderer.getPixelRatio().toFixed(2)})...`);
  };

  const debug = new DebugOverlay($('debug'), renderer, backend);
  const physics = new PhysicsClient();
  physics.setTuning(uiStore.getState().tuning);
  const initSt = uiStore.getState();
  if (initSt.roadSpline) {
    world.setSplineRoad(initSt.roadSpline, initSt.roadSeed, initSt.roadStraight, initSt.roadStartS);
    physics.setRoad(initSt.roadSpline, initSt.roadSeed, initSt.roadStraight, initSt.roadStartS);
    world.sliceGroup.visible = false;
    world.splineGroup.visible = initSt.layer31Mesh;
  }
  physics.setTrafficDensity(initSt.trafficSame, initSt.trafficOpp);
  physics.setNpcPassThrough(initSt.npcPassThrough);
  physics.setSlowmo(initSt.preset !== 'low');
  carAudio.setVolume(initSt.soundVolume);
  if (!initSt.soundEnabled) carAudio.setEnabled(false);
  collisionSparks.setDensity(initSt.preset === 'low' ? 0.5 : 1);
  const S = physics.state;
  world.setExpStreak(initSt.expCamStreak, initSt.expStreakLen, initSt.expStreakInt);

  uiStore.subscribe((s, prevState) => {
    $('info').textContent = s.assetInfo;
    debug.setVisible(s.debugVisible);
    if (s.tuning !== prevState.tuning) physics.setTuning(s.tuning);
    if (s.layer31Mesh !== prevState.layer31Mesh) {
      world.sliceGroup.visible = s.layer31Mesh && !s.roadSpline;
      world.splineGroup.visible = s.layer31Mesh && s.roadSpline;
      world.trafficGroup.visible = s.layer31Mesh;
    }
    if (s.trafficHeadlights !== prevState.trafficHeadlights) {
      trafficHeadlightsEl.checked = s.trafficHeadlights;
      world.setTrafficHeadlightsEnabled(s.trafficHeadlights);
    }
    if (
      s.roadSpline !== prevState.roadSpline ||
      s.roadSeed !== prevState.roadSeed ||
      s.roadStraight !== prevState.roadStraight ||
      s.roadStartS !== prevState.roadStartS
    ) {
      world.setSplineRoad(s.roadSpline, s.roadSeed, s.roadStraight, s.roadStartS);
      physics.setRoad(s.roadSpline, s.roadSeed, s.roadStraight, s.roadStartS);
      look = 0;
      world.sliceGroup.visible = s.layer31Mesh && !s.roadSpline;
      world.splineGroup.visible = s.layer31Mesh && s.roadSpline;
      resetCollisionFx();
    }
    if (s.layer33Materials !== prevState.layer33Materials) {
      world.setMaterialsEnabled(s.layer33Materials, model?.root);
    }
    if (s.layer34Lighting !== prevState.layer34Lighting) {
      world.setLightingEnabled(s.layer34Lighting);
      head.intensity = s.layer34Lighting ? PLAYER_HEADLIGHT_INTENSITY : 0;
      playerHeadlightIntensity.value = s.layer34Lighting ? 1 : 0;
    }
    if (s.layer32ContactShadow !== prevState.layer32ContactShadow) {
      playerShadow.visible = s.layer32ContactShadow;
      playerCastShadow.visible = s.layer32ContactShadow && dynShadowState.opacity > 0.005;
      world.setContactShadowVisible(s.layer32ContactShadow);
    }
    if (s.layer32AO !== prevState.layer32AO) {
      layer32AoEl.checked = s.layer32AO;
    }
    if (s.layer36MotionBlur !== prevState.layer36MotionBlur) layer36El.checked = s.layer36MotionBlur;
    if (s.layer37TAA !== prevState.layer37TAA) layer37TaaEl.checked = s.layer37TAA;
    if (s.layer37Bloom !== prevState.layer37Bloom) layer37BloomEl.checked = s.layer37Bloom;
    if (s.layer37Rain !== prevState.layer37Rain) layer37RainEl.checked = s.layer37Rain;
    if (s.layer37Grade !== prevState.layer37Grade) layer37GradeEl.checked = s.layer37Grade;
    if (s.layer35Reflection !== prevState.layer35Reflection || s.preset !== prevState.preset) {
      world.setReflectionMode(activeReflMode());
    }
    if (s.trafficSame !== prevState.trafficSame || s.trafficOpp !== prevState.trafficOpp) {
      physics.setTrafficDensity(s.trafficSame, s.trafficOpp);
    }
    if (s.npcPassThrough !== prevState.npcPassThrough) {
      npcPassThroughEl.checked = s.npcPassThrough;
      physics.setNpcPassThrough(s.npcPassThrough);
    }
    if (
      s.expCamStreak !== prevState.expCamStreak ||
      s.expStreakLen !== prevState.expStreakLen ||
      s.expStreakInt !== prevState.expStreakInt
    ) {
      world.setExpStreak(s.expCamStreak, s.expStreakLen, s.expStreakInt);
    }
    if (s.preset !== prevState.preset) {
      presetEl.value = s.preset;
      pipeline.setPreset(s.preset);
      applyPixelRatioAndSize();
      physics.setSlowmo(s.preset !== 'low');
      collisionSparks.setDensity(s.preset === 'low' ? 0.5 : 1);
    }
    if (s.soundEnabled !== prevState.soundEnabled) {
      soundEnabledEl.checked = s.soundEnabled;
      carAudio.setEnabled(s.soundEnabled);
    }
    if (s.soundVolume !== prevState.soundVolume) {
      carAudio.setVolume(s.soundVolume);
    }
  });

  // Browser mengizinkan AudioContext setelah gestur pengguna pertama (klik / tombol).
  const unlockAudio = (): void => {
    if (uiStore.getState().soundEnabled) carAudio.unlock();
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const input = new InputController();
  input.onShift = (d) => physics.shift(d);
  input.onCamera = () => uiStore.getState().toggleCamera();
  input.onReset = () => { physics.reset(); resetEndOverlay(); resetCollisionFx(); };
  input.onDebug = () => uiStore.getState().toggleDebug();
  input.onLampRefl = () => world.toggleLampStreaks();
  input.onHideUi = () => {
    for (const id of ['help', 'tune']) $(id).style.display = $(id).style.display ? '' : 'none';
  };
  input.onAblation = () => {
    if (bench || bench34 || bench35 || bench36 || bench37 || ablation) return;
    ablation = new Ablation();
    console.log('[ablation] mulai, jangan sentuh apa pun sekitar 20 detik');
    document.getElementById('ablationBox')?.remove();
  };

  const fmtInt = (n: number) => Math.floor(n).toLocaleString('id-ID');
  const fmtKm = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const runEndEl = $('runEnd');
  const runEndWhyEl = $('runEndWhy');
  const runAgainBtn = $<HTMLButtonElement>('runAgain');
  const endScoreEl = $('endScore');
  const endDistEl = $('endDist');
  const endPeakEl = $('endPeak');
  const endNmCountEl = $('endNmCount');
  const endNmClosestEl = $('endNmClosest');
  const scoreEl = $('score');
  const multEl = $('mult');
  const comboFillEl = $('comboFill');
  const distEl = $('dist');
  const peakEl = $('peak');
  const nearToastEl = $('nearToast');
  const toastGapEl = $('toastGap');
  const toastSubEl = $('toastSub');
  let toastTimer = 0;
  let runEndShown = false;
  let crashPending = false;
  let crashElapsed = 0;
  let crashSettleTime = 0;
  let lastImpactShown = -1;
  let lastNearSeq = physics.run.nearMissSeq;
  let hudScore = '', hudMult = '', hudCombo = -1, hudDist = '', hudPeak = '';

  // Popup Akhir Run menunggu mobil tenang: kecepatan total & yaw rate rendah selama sesaat.
  const END_SETTLE_KMH = 2;
  const END_SETTLE_YAW = 0.15;
  const END_SETTLE_SECONDS = 0.35;
  const END_MAX_WAIT_SECONDS = 15;

  function resetEndOverlay(): void {
    runEndEl.hidden = true;
    runEndShown = false;
    crashPending = false;
    crashElapsed = 0;
    crashSettleTime = 0;
    lastImpactShown = -1;
    nearToastEl.classList.remove('show');
    if (toastTimer) { window.clearTimeout(toastTimer); toastTimer = 0; }
    lastNearSeq = 0;
  }
  runAgainBtn.onclick = () => { physics.reset(); resetEndOverlay(); resetCollisionFx(); runAgainBtn.blur(); };

  renderer.info.autoReset = false;
  const gpuTimer = new THREE.GPUTimer(renderer);
  const spin = [0, 0, 0, 0];
  let last = performance.now(), look = 0, sideBlend = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const cpuStart = performance.now();
    const rawDt = now - last;
    const el = Math.min(0.05, rawDt / 1000);
    last = now;
    const inp = input.read();
    physics.setInput(inp);
    const braking = inp.brk > 0.05 || inp.hand > 0.5 || physics.run.crashed;
    world.setBraking(braking);
    const rearInt = uiStore.getState().layer34Lighting ? (braking ? 1.45 : 0.5) : 0;
    rearBounceL.intensity = rearInt;
    rearBounceR.intensity = rearInt;
    const renderMs = performance.timeOrigin + now;
    const rawPose = physics.poseAt(renderMs);
    if (bench34 && !bench34.frozenPose) bench34.frozenPose = { ...rawPose };
    const { x, z, psi, originX, originZ } = bench34?.frozenPose
      ? { ...bench34.frozenPose, originX: rawPose.originX, originZ: rawPose.originZ }
      : rawPose;
    const meshStart = performance.now();
    const t = now * 0.001;
    world.setWorldOrigin(originX, originZ);
    const carProj = world.projectSpline(x, z);
    const carSample = carProj ? carProj.sample : null;
    const roadY = carSample ? carSample.y : 0;
    const slopeAlong = carSample ? carSample.slope * Math.cos(psi - carSample.yaw) : 0;
    car.position.set(x, roadY, z);
    car.rotation.set(-Math.atan(slopeAlong), psi, 0);
    body.rotation.set(-S.pitch * 0.004, 0, S.roll * 0.005);

    if (model) {
      model.wheels.forEach((w, i) => {
        spin[i] += S.w[i] * el;
        const b = wheelBase[i];
        // steer (Y) * camber asli (Z) * spin (X lokal): putar di poros roda, bukan sumbu X bodi.
        const q = composeWheelPose(i < 2 ? S.steer : 0, [b.x, b.y, b.z, b.w], spin[i]);
        w.quaternion.set(q[0], q[1], q[2], q[3]);
      });
    }

    const camState = uiStore.getState();
    playerDropsStrength.value = playerDropletStrength(Math.hypot(S.u, S.v), world.getTunnelBlend(), camState.playerDrops);
    // Fase 6.1–6.3: event tabrakan dari worker → getaran/FOV/flash/rumble + percikan.
    const carVx = S.u * Math.sin(psi) + S.v * Math.cos(psi);
    const carVz = S.u * Math.cos(psi) - S.v * Math.sin(psi);
    for (const ev of physics.collisions) {
      if (ev.seq <= lastCollisionSeq) continue;
      lastCollisionSeq = ev.seq;
      lastCollisionKind = ev.kind;
      const evx = ev.x + ev.originX - originX;
      const evz = ev.z + ev.originZ - originZ;
      const evProj = world.projectSpline(evx, evz);
      const evGround = evProj ? evProj.sample.y : roadY;
      collisionSparks.onCollision({ ...ev, x: evx, z: evz }, evGround, carVx, carVz);
      collisionFeedback.trigger(ev.kind, ev.impactKmh, ev.slideKmh);
      carAudio.onCollision(ev.kind, ev.impactKmh, ev.slideKmh);
      if (camState.cameraShake) {
        const pulse = rumbleFor(ev.kind, ev.impactKmh);
        if (pulse) playRumble(pulse);
      }
    }
    const feedback = collisionFeedback.update(el);
    carAudio.update(el, {
      rpm: S.rpm,
      throttle: physics.run.crashed ? 0 : inp.thr,
      brake: physics.run.crashed ? 0 : inp.brk,
      handbrake: physics.run.crashed ? 0 : inp.hand,
      speedMs: Math.hypot(S.u, S.v),
      slipFront: S.slipFront,
      slipRear: S.slipRear,
      slipRatio: S.slipRatio,
    });
    const camMode = camState.cameraMode;
    const speed = Math.abs(S.u);
    const sh = camState.cameraShake ? Math.max(0, speed - 30) * 0.0004 : 0;
    const collisionShake = camState.cameraShake ? feedback.shake : 0;
    // Noise halus berbasis waktu (bukan acak per frame) agar getaran tidak memicu crawl texel refleksi.
    const shakeX = (Math.sin(t * 7.3) + Math.sin(t * 13.7 + 1.3) + Math.sin(t * 23.1 + 4.1)) / 3;
    const shakeY = (Math.sin(t * 9.1 + 2.2) + Math.sin(t * 17.3 + 0.7) + Math.sin(t * 27.9 + 5.0)) / 3;
    const shakeZ = (Math.sin(t * 8.7 + 0.6) + Math.sin(t * 15.9 + 2.8) + Math.sin(t * 25.3 + 3.7)) / 3;
    const deltaPsi = Math.atan2(Math.sin(psi - look), Math.cos(psi - look));
    // Bekukan arah kamera saat berhenti: jitter mikro pose pemain saat idle tidak boleh
    // menggeser pandang; fitur jauh subpiksel (kepala lampu) akan berkedip karenanya.
    if (speed > 0.3) look += deltaPsi * Math.min(1, el * 7);
    sideBlend = smoothSideBlend(sideBlend, input.sideView(), el);
    const expOn = camState.expCamStreak && !camMode;
    const h = camMode ? psi : look, fx = Math.sin(h), fz = Math.cos(h);
    const back = camMode ? -0.3 : expOn ? -camState.expCamDist : -6.2;
    const baseCamX = x + fx * back;
    const baseCamZ = z + fz * back;
    const baseCamHeight = camMode ? 1.45 : expOn ? camState.expCamHeight : 2.2;
    const side = sideCamOffset(sideBlend, h);
    let camX = baseCamX + (x + side.x - baseCamX) * side.weight + shakeX * 0.5 * sh;
    const camHeight = baseCamHeight + (SIDE_CAM_HEIGHT - baseCamHeight) * side.weight;
    let camZ = baseCamZ + (z + side.z - baseCamZ) * side.weight;
    if (!camMode) {
      const camProj = world.projectSpline(camX, camZ);
      const maxCamD = OUTER_BARRIER_X - 0.6;
      if (camProj && Math.abs(camProj.d) > maxCamD) {
        const clampedD = Math.sign(camProj.d) * maxCamD;
        camX = camProj.sample.x + clampedD * camProj.sample.nx;
        camZ = camProj.sample.z + clampedD * camProj.sample.nz;
      }
    }
    const camProjFinal = world.projectSpline(camX, camZ);
    const camGroundY = camProjFinal ? camProjFinal.sample.y : roadY;
    cam.position.set(camX, camGroundY + camHeight + shakeY * 0.5 * sh, camZ);
    if (collisionShake > 0) {
      cam.position.x += shakeX * 0.28 * collisionShake;
      cam.position.y += shakeY * 0.18 * collisionShake;
      cam.position.z += shakeZ * 0.24 * collisionShake;
    }
    const baseLookX = x + fx * 12;
    const baseLookZ = z + fz * 12;
    const lookX = baseLookX + (x + fx * 0.4 - baseLookX) * side.weight;
    const lookZ = baseLookZ + (z + fz * 0.4 - baseLookZ) * side.weight;
    const lookProj = world.projectSpline(baseLookX, baseLookZ);
    const lookGroundY = lookProj ? lookProj.sample.y : roadY;
    const baseLookY = lookGroundY + (camMode ? 1.2 : expOn ? 0.75 : 0.9);
    const lookY = baseLookY + (roadY + 0.85 - baseLookY) * side.weight;
    cam.lookAt(lookX, lookY, lookZ);
    const fovKick = camState.cameraShake ? feedback.fovKick : 0;
    cam.fov = (expOn ? camState.expCamFov : 65) + Math.min(22, speed * 0.3) + fovKick;
    cam.updateProjectionMatrix();
    const flashOpacity = Math.round((camState.cameraFlash ? feedback.flash : 0) * 1000) / 1000;
    if (flashOpacity !== lastFlashOpacity) {
      lastFlashOpacity = flashOpacity;
      impactFlashEl.style.opacity = String(flashOpacity);
    }

    if (lightsOff.includes('spot')) head.intensity = 0;
    world.setTrafficCars(physics.trafficAt(renderMs));
    world.updateLoop(z, x, bench34 ? 0 : el, S.u, t, camX, camZ);
    const dynTarget = world.getDynamicShadowTarget(
      x,
      roadY,
      z,
      psi,
      !lightsOff.includes('traffic'),
      uiStore.getState().layer34Lighting,
    );
    dynShadowState = smoothDynamicShadow(dynShadowState, dynTarget, el);
    playerCastShadow.position.set(dynShadowState.localX, CONTACT_SHADOW_Y - 0.002, dynShadowState.localZ);
    playerCastShadow.scale.set(dynShadowState.scaleX, 1, dynShadowState.scaleZ);
    (playerCastShadow.material as THREE.MeshBasicMaterial).opacity = dynShadowState.opacity;
    playerCastShadow.visible = uiStore.getState().layer32ContactShadow && dynShadowState.opacity > 0.005;
    world.updateLampStreaks(cam.position);
    world.updateLampHalos(cam.position);
    const mirrorSide = world.updatePlayerMirror(x, z, psi, -S.pitch * 0.004, S.roll * 0.005, camX, camZ, el);
    // PointLight pantulan belakang (z=-1.90, y=0.62) memantul spekular di aspal basah tepat di bawah roda belakang
    // saat POV samping, terpisah dari streak cermin (z=-1.84). Redupkan keduanya saat POV samping agar hanya 1 refleksi.
    rearBounceL.intensity = rearInt * mirrorSide.farKeep;
    rearBounceR.intensity = rearInt * mirrorSide.farKeep;

    $('spd').textContent = String(Math.round(speed * 3.6));
    $('gear').textContent = S.gear < 0 ? 'R' : String(S.gear);
    $('rpm').style.width = clamp(S.rpm / 78, 0, 100) + '%';
    const run = physics.run;
    const scoreText = fmtInt(run.score);
    if (scoreText !== hudScore) { scoreEl.textContent = scoreText; hudScore = scoreText; }
    const multText = `×${run.multiplier.toFixed(1)}`;
    if (multText !== hudMult) { multEl.textContent = multText; hudMult = multText; }
    const comboPct = run.comboDuration > 0
      ? Math.round(clamp(run.comboRemaining / run.comboDuration, 0, 1) * 100)
      : 0;
    if (comboPct !== hudCombo) { comboFillEl.style.width = comboPct + '%'; hudCombo = comboPct; }
    const distText = `${fmtKm.format(run.distanceM / 1000)} km`;
    if (distText !== hudDist) { distEl.textContent = distText; hudDist = distText; }
    const peakText = `${Math.round(run.peakSpeedKmh)} km/jam puncak`;
    if (peakText !== hudPeak) { peakEl.textContent = peakText; hudPeak = peakText; }

    if (run.nearMissSeq !== lastNearSeq) {
      lastNearSeq = run.nearMissSeq;
      const ev = run.lastNearMiss;
      if (ev) {
        toastGapEl.textContent = `${ev.gapCm} cm`;
        toastSubEl.textContent = `+${fmtInt(ev.bonus)} · ×${ev.multiplier.toFixed(1)}`;
        nearToastEl.classList.add('show');
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
          nearToastEl.classList.remove('show');
          toastTimer = 0;
        }, 2000);
      }
    }

    if (!run.crashed) {
      if (runEndShown || crashPending) {
        runEndShown = false;
        crashPending = false;
        crashElapsed = 0;
        crashSettleTime = 0;
        runEndEl.hidden = true;
      }
    } else if (!runEndShown) {
      if (!crashPending) {
        crashPending = true;
        crashElapsed = 0;
        crashSettleTime = 0;
      }
      crashElapsed += el;
      const speedKmh = Math.hypot(S.u, S.v) * 3.6;
      const yawRate = Math.abs(S.r);
      if (speedKmh <= END_SETTLE_KMH && yawRate <= END_SETTLE_YAW) crashSettleTime += el;
      else crashSettleTime = 0;
      if (crashSettleTime >= END_SETTLE_SECONDS || crashElapsed >= END_MAX_WAIT_SECONDS) {
        crashPending = false;
        runEndShown = true;
        runEndEl.hidden = false;
      }
    }
    if (runEndShown) {
      const impact = Math.round(run.lastImpactKmh ?? 0);
      if (impact !== lastImpactShown) {
        lastImpactShown = impact;
        runEndWhyEl.textContent = `Tabrakan keras ${impact} km/jam`;
      }
      endScoreEl.textContent = scoreText;
      endDistEl.textContent = distText;
      endPeakEl.textContent = `${Math.round(run.peakSpeedKmh)} km/jam`;
      endNmCountEl.textContent = String(run.nearMisses);
      endNmClosestEl.textContent = run.closestNearMissCm === null ? '—' : `${run.closestNearMissCm} cm`;
    } else {
      lastImpactShown = -1;
    }

    const st = uiStore.getState();
    const aoEnabled = st.layer32AO;
    const stage: AoStage = bench ? benchStages[bench.idx] : (aoEnabled && ablation?.step !== 'ao' ? 'full' : 'off');
    const bStep = bench34 ? bench34Steps[bench34.idx] : null;
    const bIdx = bench34 ? bench34.idx : -1;
    const bFrame = bench34 ? bench34.frameInStep : -1;
    if (bStep) {
      if (bFrame === 0) {
        if (renderer.getPixelRatio() !== bStep.pr) {
          renderer.setPixelRatio(bStep.pr);
          renderer.setSize(innerWidth, innerHeight);
        }
        world.setLightingStage(bStep.stage);
        world.setBenchOverrides({ ibl: bStep.ibl, pt: bStep.pt, fog: bStep.fog });
        head.intensity = bStep.spot ? PLAYER_HEADLIGHT_INTENSITY : 0;
        playerHeadlightIntensity.value = bStep.spot ? 1 : 0;
      }
      world.updateLoop(z);
    }
    const b35Idx = bench35 ? bench35.idx : -1;
    const b35Frame = bench35 ? bench35.frameInStep : -1;
    const currentReflMode: ReflectionMode = bench35
      ? (b35Idx === 0 ? 'off' : (st.preset === 'high' ? 'mirror' : 'analytic'))
      : activeReflMode();
    if (bench35 && b35Frame === 0) {
      world.setReflectionMode(currentReflMode);
    }
    const mirrorActive = currentReflMode === 'mirror' && st.layer34Lighting && st.layer33Materials && st.layer31Mesh;
    // Mask depth hanya untuk pass RenderPipeline (AO penuh/no-blur); jalur off memakai stencil langsung.
    world.setMirrorDepthOcclusion(mirrorActive && (stage === 'full' || stage === 'noblur'));
    const b36Idx = bench36 ? bench36.idx : -1;
    const b36Frame = bench36 ? bench36.frameInStep : -1;
    const b37Idx = bench37 ? bench37.idx : -1;
    const b37Frame = bench37 ? bench37.frameInStep : -1;
    const motionBlurOn = bench36 ? bench36.idx === 1 : st.layer36MotionBlur;
    const taaOn = bench37 ? bench37.idx === 1 : st.layer37TAA;
    const bloomOn = bench37 ? bench37.idx === 1 : st.layer37Bloom;
    const rainOn = bench37 ? bench37.idx === 1 : st.layer37Rain;
    const gradeOn = bench37 ? bench37.idx === 1 : st.layer37Grade;
    const skip = ablation?.step;
    weather.setRainEnabled(rainOn && skip !== 'rain');
    world.getTrafficSpraySources(trafficSpraySources);
    weather.update({
      dt: bench ? 0 : el,
      timeSec: t,
      speed: S.u,
      yaw: psi,
      camera: cam,
      car,
      tunnelBlend: world.getTunnelBlend(),
      npcs: trafficSpraySources,
      lights: world.getStreetLights(),
      groundHeight: splashGroundHeight,
    });
    if (!bench) collisionSparks.update(el, cam.position);
    const motionBlurStrength = motionBlurSpeedFactor(Math.abs(S.u) * 3.6) * 0.35;
    world.mirrorScene.visible = skip !== 'mirror';
    // Pisahkan biaya okluder (depth-only) dari emitor cahaya di pass cermin.
    world.mirrorScene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat) mat.visible = skip !== (mat.colorWrite ? 'mirrorGlow' : 'mirrorOcc');
    });
    renderer.info.reset();
    gpuTimer.begin();
    pipeline.render({
      stage,
      mirrorActive,
      motionBlur: motionBlurOn,
      taa: taaOn && skip !== 'taa',
      bloom: bloomOn && skip !== 'bloom',
      grade: gradeOn && skip !== 'grade',
      motionBlurStrength,
    });
    if (bench35 && b35Frame >= WARMUP) {
      bench35.drawCalls[b35Idx] = renderer.info.render.drawCalls ?? renderer.info.render.calls;
    }
    if (bench36 && b36Frame >= WARMUP) {
      bench36.drawCalls[b36Idx] = renderer.info.render.drawCalls ?? renderer.info.render.calls;
    }
    if (bench37 && b37Frame >= WARMUP) {
      bench37.drawCalls[b37Idx] = renderer.info.render.drawCalls ?? renderer.info.render.calls;
    }
    void gpuTimer.end().then((r) => {
      const ms = r ? r.delta : null;
      if (ablation) {
        ablation.push(ms);
        if (ablation.done) {
          console.table(ablation.report());
          const f = (n: number | null) => (n === null ? '-' : n.toFixed(2)).padStart(9);
          const box = document.getElementById('ablationBox') ?? document.body.appendChild(document.createElement('pre'));
          box.id = 'ablationBox';
          box.style.cssText = 'position:fixed;left:16px;top:240px;z-index:20;padding:12px;border-radius:8px;background:#0c141ee6;color:#fff;font:13px monospace';
          box.textContent = 'efek       median ms    biaya\n' + ablation.report()
            .map((r) => r.step.padEnd(10) + f(r.medianMs) + f(r.costMs)).join('\n') + '\n(klik untuk tutup)';
          box.onclick = () => box.remove();
          ablation = null;
        }
      } else if (bench) {
        if (ms !== null && Number.isFinite(ms)) {
          bench.sums[stage] += ms;
          bench.counts[stage]++;
        }
        bench.frames++;
        if (bench.frames >= 24) {
          bench.idx++;
          bench.frames = 0;
          if (bench.idx >= benchStages.length) {
            const avg = (k: AoStage) => (bench!.counts[k] ? bench!.sums[k] / bench!.counts[k] : null);
            const o = avg('off'), p = avg('prepass'), n = avg('noblur'), f = avg('full');
            if (o !== null && p !== null && n !== null && f !== null) {
              debug.setAoBreakdown(
                `pre ${(p - o).toFixed(2)} | ssao ${(n - p).toFixed(2)} | blur ${(f - n).toFixed(2)} | tot ${(f - o).toFixed(2)} ms`,
              );
            } else {
              debug.setAoBreakdown('timer GPU tidak tersedia');
            }
            bench = null;
          }
        }
      } else if (bench34 && bStep) {
        if (bFrame >= WARMUP && ms !== null && Number.isFinite(ms)) {
          bench34.samples[bIdx].push(ms);
        }
        bench34.frameInStep++;
        if (bench34.frameInStep >= WARMUP + SAMPLES) {
          bench34.idx++;
          bench34.frameInStep = 0;
          if (bench34.idx >= bench34Steps.length) {
            const med = (arr: number[]) => {
              if (!arr.length) return null;
              const s = [...arr].sort((a, b) => a - b);
              return s[Math.floor(s.length / 2)];
            };
            const vals = bench34Steps.map((_, i) => med(bench34!.samples[i]));
            if (vals.every((v) => v !== null)) {
              const v = vals as number[];
              const lines = [
                `  dpr=${origPR.toFixed(2)} full=${v[0].toFixed(2)} off=${v[5].toFixed(2)}`,
                `  noIbl=${v[1].toFixed(2)} noSpot=${v[2].toFixed(2)} noPt=${v[3].toFixed(2)} noFog=${v[4].toFixed(2)}`,
                `  pr1.25=${v[6].toFixed(2)} pr1.00=${v[7].toFixed(2)}`,
              ].join('\n');
              debug.set34Breakdown(lines);
              console.log('[3.4 bench median ms]\n' + lines);
            } else {
              debug.set34Breakdown('timer GPU tidak tersedia');
            }
            bench34 = null;
            applyPixelRatioAndSize();
            world.setBenchOverrides(null);
            world.setLightingEnabled(uiStore.getState().layer34Lighting);
            head.intensity = uiStore.getState().layer34Lighting ? PLAYER_HEADLIGHT_INTENSITY : 0;
            playerHeadlightIntensity.value = uiStore.getState().layer34Lighting ? 1 : 0;
          }
        }
      } else if (bench35) {
        if (b35Frame >= WARMUP && ms !== null && Number.isFinite(ms)) {
          bench35.samples[b35Idx].push(ms);
        }
        bench35.frameInStep++;
        if (bench35.frameInStep >= WARMUP + SAMPLES) {
          bench35.idx++;
          bench35.frameInStep = 0;
          if (bench35.idx >= 2) {
            const med = (arr: number[]) => {
              if (!arr.length) return null;
              const s = [...arr].sort((a, b) => a - b);
              return s[Math.floor(s.length / 2)];
            };
            const offMs = med(bench35.samples[0]);
            const onMs = med(bench35.samples[1]);
            const dc = bench35.drawCalls;
            if (offMs !== null && onMs !== null) {
              const text = `  off=${offMs.toFixed(2)}ms (${dc[0]} dc) | on=${onMs.toFixed(2)}ms (+${(onMs - offMs).toFixed(2)}, ${dc[1]} dc)`;
              debug.set35Breakdown(text);
              console.log('[3.5 bench median]\n' + text);
            } else {
              debug.set35Breakdown(`dc: off=${dc[0]} on=${dc[1]} (GPU timer n/a)`);
            }
            bench35 = null;
            world.setReflectionMode(activeReflMode());
          }
        }
      } else if (bench36) {
        if (b36Frame >= WARMUP && ms !== null && Number.isFinite(ms)) {
          bench36.samples[b36Idx].push(ms);
        }
        bench36.frameInStep++;
        if (bench36.frameInStep >= WARMUP + SAMPLES) {
          bench36.idx++;
          bench36.frameInStep = 0;
          if (bench36.idx >= 2) {
            const med = (arr: number[]) => {
              if (!arr.length) return null;
              const s = [...arr].sort((a, b) => a - b);
              return s[Math.floor(s.length / 2)];
            };
            const offMs = med(bench36.samples[0]);
            const onMs = med(bench36.samples[1]);
            const dc = bench36.drawCalls;
            if (offMs !== null && onMs !== null) {
              const text = `  off=${offMs.toFixed(2)}ms (${dc[0]} dc) | on=${onMs.toFixed(2)}ms (+${(onMs - offMs).toFixed(2)}, ${dc[1]} dc)`;
              debug.set36Breakdown(text);
              console.log('[3.6 bench median]\n' + text);
            } else {
              debug.set36Breakdown(`dc: off=${dc[0]} on=${dc[1]} (GPU timer n/a)`);
            }
            bench36 = null;
          }
        }
      } else if (bench37) {
        if (b37Frame >= WARMUP && ms !== null && Number.isFinite(ms)) {
          bench37.samples[b37Idx].push(ms);
        }
        bench37.frameInStep++;
        if (bench37.frameInStep >= WARMUP + SAMPLES) {
          bench37.idx++;
          bench37.frameInStep = 0;
          if (bench37.idx >= 2) {
            const med = (arr: number[]) => {
              if (!arr.length) return null;
              const s = [...arr].sort((a, b) => a - b);
              return s[Math.floor(s.length / 2)];
            };
            const offMs = med(bench37.samples[0]);
            const onMs = med(bench37.samples[1]);
            const dc = bench37.drawCalls;
            if (offMs !== null && onMs !== null) {
              const text = `  off=${offMs.toFixed(2)}ms (${dc[0]} dc) | on=${onMs.toFixed(2)}ms (+${(onMs - offMs).toFixed(2)}, ${dc[1]} dc)`;
              debug.set37Breakdown(text);
              console.log('[3.7 bench median]\n' + text);
            } else {
              debug.set37Breakdown(`dc: off=${dc[0]} on=${dc[1]} (GPU timer n/a)`);
            }
            bench37 = null;
          }
        }
      } else {
        debug.recordGpu(ms, aoEnabled, st.layer34Lighting, st.layer35Reflection, st.layer36MotionBlur,
          st.layer37TAA || st.layer37Bloom || st.layer37Rain || st.layer37Grade);
      }
    });

    const nowEnd = performance.now();
    const cpuMs = nowEnd - cpuStart;
    const layer31Ms = st.layer31Mesh ? nowEnd - meshStart : null;
    debug.tick(rawDt, cpuMs, {
      yawRate: S.r, beta: bodySlip(S), slipFront: S.slipFront, slipRear: S.slipRear, slipRatio: S.slipRatio,
      layer31Ms, contactShadow: st.layer32ContactShadow, aoEnabled, materialsEnabled: st.layer33Materials, lightingEnabled: st.layer34Lighting, reflectionMode: activeReflMode(), motionBlur: motionBlurOn, taa: taaOn, bloom: bloomOn, rain: rainOn, grade: gradeOn, preset: st.preset, pixelRatio: renderer.getPixelRatio(), originX, originZ, tunnelBlend: world.getTunnelBlend(),
      runCrashed: physics.run.crashed, runCollisions: physics.run.collisions, runLastType: physics.run.lastType, runLastImpactKmh: physics.run.lastImpactKmh,
      runScore: physics.run.score, runMultiplier: physics.run.multiplier, runNearMisses: physics.run.nearMisses,
      runClosestNearMissCm: physics.run.closestNearMissCm, runDistanceM: physics.run.distanceM, runPeakSpeedKmh: physics.run.peakSpeedKmh,
      sparksAlive: collisionSparks.activeCount, collisionShake, lastCollisionKind,
      audioStatus: carAudio.statusText(),
    });
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  $('backendName').textContent = 'Gagal init';
});
