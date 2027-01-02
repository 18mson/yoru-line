import * as THREE from 'three/webgpu';
import { initAssetLoader } from './assets/loader';
import { bodySlip, shiftBlipAmount, shiftDriveFactor, type Input } from './physics/car';
import { CameraRig, type CameraFrameResult } from './game/cameraRig';
import type { CockpitPose } from './game/cockpitCamera';
import { CollisionFx } from './game/collisionFx';
import { FrameRenderer } from './game/frameRenderer';
import { InputController } from './game/input';
import { PlayerRig } from './game/playerRig';
import { PhysicsClient } from './game/physicsClient';
import {
  DEFAULT_BODY_ENV_INTENSITY, playerDropsClear, playerDropsSpeed, playerDropsStrength, playerDropsTime,
} from './render/carMaterials';
import { CockpitMirrorRenderer } from './render/cockpitMirrors';
import { smokeDensityForPreset } from './render/debrisMath';
import { brokenLampCount } from './traffic/lampDamage';
import { createScenePipeline } from './render/pipeline';
import {
  advanceDropletTime, playerDropletClearThreshold, playerDropletSpeedNorm, playerDropletStrength,
} from './render/rainDroplets';
import { presetFeatures } from './render/presets';
import { computePixelRatio, createRenderer } from './render/renderer';
import { buildSlice31World, type ReflectionMode } from './render/slice31';
import { OUTER_BARRIER_X } from './road/slice500';
import { Weather37, type TrafficSpraySource } from './render/weather37';
import { DebugOverlay } from './ui/debug';
import { bindPanel, showBackend } from './ui/controls';
import { RunHud } from './ui/hud';
import { LoadingScreen, waitForNextPaint } from './ui/loading';
import { MenuScreen } from './ui/menu';
import { addRunToBoard, loadRecordBoard, saveRecordBoard } from './ui/records';
import { rankForScore } from './ui/rankConfig';
import { UiFx, type ResultData, type UiSoundPort } from './ui/uiFx';
import { uiStore } from './ui/store';
import { TutorialMachine } from './tutorial/tutorialMachine';
import { TutorialOverlay } from './tutorial/tutorialOverlay';
import { isTutorialCompleted, setTutorialCompleted } from './tutorial/tutorialStorage';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const BLOOM = { strength: 0.35, threshold: 0.9 };
const ZERO_INPUT: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };
type Screen = 'boot' | 'menu' | 'countdown' | 'playing' | 'tutorial' | 'result';

const loading = new LoadingScreen();

async function main(): Promise<void> {
  const devMode = new URLSearchParams(location.search).get('dev') === '1';
  $('dev').hidden = !devMode;
  document.body.dataset.preset = uiStore.getState().preset;
  loading.set(0.04, 'Menyiapkan renderer…');
  await waitForNextPaint();
  const { renderer, mode, backend } = await createRenderer(location.search, uiStore.getState().preset);
  initAssetLoader(renderer);
  document.body.prepend(renderer.domElement);
  showBackend(mode, backend);
  loading.set(0.18, 'Membangun jalan & kota…');
  await waitForNextPaint();

  const cam = new THREE.PerspectiveCamera(65, 1, 0.1, 1500);
  const activeReflMode = (): ReflectionMode => (uiStore.getState().preset === 'high' ? 'mirror' : 'analytic');
  const world = buildSlice31World(renderer, true, true, activeReflMode());
  const { scene } = world;
  const applyUiScale = (): void => {
    const scale = Math.min(innerWidth / 1440, innerHeight / 810);
    document.documentElement.style.setProperty('--ui-scale', String(scale));
  };
  const applyPixelRatioAndSize = (): void => {
    renderer.setPixelRatio(computePixelRatio(uiStore.getState().preset, backend, devicePixelRatio));
    renderer.setSize(innerWidth, innerHeight);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
    applyUiScale();
  };
  addEventListener('resize', applyPixelRatioAndSize);
  applyPixelRatioAndSize();

  const rig = new PlayerRig(scene, world);
  const weather = new Weather37(scene, rig.car);
  const splashGroundHeight = (gx: number, gz: number): number | null => {
    const proj = world.projectSpline(gx, gz);
    if (proj) {
      const ad = Math.abs(proj.d);
      if (ad < 0.7 || ad > OUTER_BARRIER_X - 0.4) return null;
      return proj.sample.y;
    }
    return Math.abs(gx) < OUTER_BARRIER_X - 0.4 ? 0 : null;
  };
  const collisionFx = new CollisionFx(scene);
  loading.set(0.36, 'Memuat model mobil…');
  await rig.loadInitialModel();
  loading.set(0.72, 'Memuat audio…');
  await collisionFx.audio.preload((done, total) => {
    loading.set(0.72 + 0.18 * (done / total), 'Memuat audio…');
  });
  loading.set(0.91, 'Menyiapkan grafis…');
  await waitForNextPaint();

  const pipeline = createScenePipeline(renderer, scene, cam, world.mirrorScene, world.setMirrorDepthMask);
  // Terapkan bloom sejak startup; sebelumnya nilai baru berlaku setelah slider digeser.
  pipeline.setBloom(BLOOM.strength, BLOOM.threshold);

  const panel = bindPanel({
    setStreetLightIntensity: (v) => world.setStreetLightIntensity(v),
    setBloom: (s, t) => pipeline.setBloom(s, t),
    setBodyEnv: (v) => rig.setBodyEnvIntensity(v),
    initialBodyEnv: DEFAULT_BODY_ENV_INTENSITY,
    loadModelFile: (file) => { void rig.loadModelFile(file); },
  });
  panel.setBloomDisplay(BLOOM.strength, BLOOM.threshold);
  $('info').textContent = '';

  const debug = new DebugOverlay($('debug'), renderer, backend, devMode);
  debug.setVisible(uiStore.getState().debugVisible);
  const frameRenderer = new FrameRenderer({
    renderer,
    debug,
    world,
    pipeline,
    activeReflMode,
  });

  const physics = new PhysicsClient();
  physics.setTuning(uiStore.getState().tuning);
  const initSt = uiStore.getState();
  if (initSt.roadSpline) {
    world.setSplineRoad(
      initSt.roadSpline,
      initSt.roadSeed,
      initSt.roadStraight,
      initSt.roadStartS,
      initSt.roadRandom,
    );
    physics.setRoad(
      initSt.roadSpline,
      initSt.roadSeed,
      initSt.roadStraight,
      initSt.roadStartS,
      initSt.roadRandom,
    );
    world.sliceGroup.visible = false;
    world.splineGroup.visible = true;
  }
  physics.setTrafficDensity(initSt.trafficSame, initSt.trafficOpp);
  physics.setNpcPassThrough(initSt.npcPassThrough);
  physics.setNpcWreck(initSt.npcWreck);
  physics.setCollisionDamage(initSt.collisionDamage);
  physics.setSlowmo(initSt.preset !== 'low');
  collisionFx.audio.setVolume(initSt.soundVolume);
  if (!initSt.soundEnabled) collisionFx.audio.setEnabled(false);
  collisionFx.sparks.setDensity(initSt.preset === 'low' ? 0.5 : 1);
  collisionFx.debris.setEnabled(initSt.collisionDebris);
  collisionFx.debris.setSmokeEnabled(smokeDensityForPreset(initSt.preset) > 0);
  collisionFx.setDamageEnabled(initSt.collisionDamage);
  const S = physics.state;
  world.setExpStreak(initSt.expCamStreak, initSt.expStreakLen, initSt.expStreakInt);
  const cameraRig = new CameraRig();
  const cameraOut: CameraFrameResult = { camX: 0, camZ: 0, collisionShake: 0, expOn: false };
  const cockpitPose: CockpitPose = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 };
  const cockpitMirrors = new CockpitMirrorRenderer();
  let lastCockpitActive = false;

  const soundPort: UiSoundPort = {
    tick: () => collisionFx.audio.uiTick(),
    countdown: (v) => collisionFx.audio.uiCountdown(v === 'go' ? 'go' : (String(v) as '3' | '2' | '1')),
    nearMiss: (tier) => collisionFx.audio.uiNearMiss(tier),
    comboBreak: () => collisionFx.audio.uiComboBreak(),
    menuMove: () => collisionFx.audio.uiMenuMove(),
    menuSelect: () => collisionFx.audio.uiMenuSelect(),
    stamp: () => collisionFx.audio.uiStamp(),
    record: () => collisionFx.audio.uiRecord(),
  };
  const fx = new UiFx({
    sound: soundPort,
    onInsaneNearMiss: () => {
      if (uiStore.getState().cameraShake) collisionFx.feedback.triggerImpulse(0.16);
    },
  });
  fx.setShakeAllowed(initSt.cameraShake);
  fx.setFlashAllowed(initSt.cameraFlash);

  let screen: Screen = 'boot';
  let lastGear = 1;
  let lastRpm = 1000;
  let lastResetSeq = 0;
  let lastShiftRejectSeq = 0;
  let sessionBest = loadRecordBoard().best;
  fx.setBestScore(sessionBest);

  const tutorial = new TutorialMachine();
  let lastTutFreeze = false;
  let lastTutScale = 1;
  let tutorialBaselineCollisions = 0;
  let tutorialOverlay!: TutorialOverlay;

  const resultBtns = [$<HTMLButtonElement>('runAgain'), $<HTMLButtonElement>('runHome')];
  let resultFocus = 0;
  const clearResultFocus = (): void => {
    for (const btn of resultBtns) fx.setMenuFocus(btn, false);
  };
  const moveResultFocus = (direction: number): void => {
    if (screen !== 'result' || fx.isMenuSelecting) return;
    const next = (resultFocus + direction + resultBtns.length) % resultBtns.length;
    if (next === resultFocus) return;
    fx.setMenuFocus(resultBtns[resultFocus], false);
    resultFocus = next;
    fx.setMenuFocus(resultBtns[resultFocus], true);
    fx.menuMoveSound();
  };

  const showMenu = (): void => {
    if (screen !== 'boot' && screen !== 'result') return;
    screen = 'menu';
    document.body.dataset.screen = 'menu';
    clearResultFocus();
    physics.setFreeze(false);
    physics.setAttract(true);
    physics.reset();
    cameraRig.resetLook(true);
    collisionFx.reset(cam.position);
    hud.reset();
    sessionBest = loadRecordBoard().best;
    fx.setBestScore(sessionBest);
    menu.show();
  };

  const beginCountdown = (): void => {
    if (screen === 'boot' || screen === 'countdown' || screen === 'playing' || screen === 'tutorial') return;
    clearResultFocus();
    menu.hide();
    physics.setAttract(false);
    physics.setTutorial(false);
    physics.setTimeScale(1);
    physics.setFreeze(false);
    collisionFx.audio.setDrivePaused(false);
    physics.reset();
    collisionFx.reset(cam.position);
    hud.reset();
    screen = 'countdown';
    document.body.dataset.screen = 'countdown';
    fx.startCountdown(() => {
      if (screen !== 'countdown') return;
      screen = 'playing';
      document.body.dataset.screen = 'playing';
    });
  };

  const applyStoreRoad = (): void => {
    const st = uiStore.getState();
    world.setSplineRoad(st.roadSpline, st.roadSeed, st.roadStraight, st.roadStartS, st.roadRandom);
    physics.setRoad(st.roadSpline, st.roadSeed, st.roadStraight, st.roadStartS, st.roadRandom);
    cameraRig.resetLook();
    world.sliceGroup.visible = !st.roadSpline;
    world.splineGroup.visible = st.roadSpline;
  };

  const startTutorial = (): void => {
    if (screen === 'boot' || screen === 'countdown' || screen === 'playing' || screen === 'tutorial') return;
    const st = uiStore.getState();
    clearResultFocus();
    menu.hide();
    // Pakai konfigurasi jalan tol utama mulai s = 0 agar setelah tutorial selesai,
    // tikungan, elevasi, dan terowongan berlanjut mulus tanpa reset jalan.
    world.setSplineRoad(st.roadSpline, st.roadSeed, st.roadStraight, 0, st.roadRandom);
    physics.setRoad(st.roadSpline, st.roadSeed, st.roadStraight, 0, st.roadRandom);
    cameraRig.resetLook();
    world.sliceGroup.visible = !st.roadSpline;
    world.splineGroup.visible = st.roadSpline;
    physics.setAttract(false);
    physics.setTutorial(true);
    physics.setTimeScale(1);
    physics.setFreeze(false);
    physics.reset();
    collisionFx.reset(cam.position);
    hud.reset();
    lastTutFreeze = false;
    lastTutScale = 1;
    tutorialBaselineCollisions = 0;
    tutorial.start(uiStore.getState().tuning.auto);
    screen = 'tutorial';
    document.body.dataset.screen = 'playing';
    document.body.dataset.tutorial = '1';
    tutorialOverlay.render(tutorial.getView());
  };

  const finishTutorialIntoRun = (): void => {
    if (screen !== 'tutorial') return;
    setTutorialCompleted(true);
    tutorial.stop();
    tutorialOverlay.render(tutorial.getView());
    delete document.body.dataset.tutorial;
    physics.setTutorial(false);
    physics.setTimeScale(1);
    physics.setFreeze(false);
    collisionFx.audio.setDrivePaused(false);
    lastTutFreeze = false;
    lastTutScale = 1;
    tutorialBaselineCollisions = 0;
    hud.reset();
    screen = 'playing';
    document.body.dataset.screen = 'playing';
  };

  const exitTutorial = (markDone: boolean): void => {
    if (screen !== 'tutorial') return;
    if (markDone) setTutorialCompleted(true);
    tutorial.stop();
    tutorialOverlay.render(tutorial.getView());
    delete document.body.dataset.tutorial;
    physics.setTutorial(false);
    physics.setTimeScale(1);
    physics.setFreeze(false);
    collisionFx.audio.setDrivePaused(false);
    lastTutFreeze = false;
    lastTutScale = 1;
    applyStoreRoad();
    screen = 'menu';
    document.body.dataset.screen = 'menu';
    physics.setAttract(true);
    physics.reset();
    cameraRig.resetLook(true);
    collisionFx.reset(cam.position);
    hud.reset();
    sessionBest = loadRecordBoard().best;
    fx.setBestScore(sessionBest);
    menu.show();
  };

  const restartFromResult = (): void => {
    if (screen !== 'result' || fx.isMenuSelecting) return;
    fx.selectMenuButton(resultBtns[0], () => beginCountdown());
  };

  const goHomeFromResult = (): void => {
    if (screen !== 'result' || fx.isMenuSelecting) return;
    fx.selectMenuButton(resultBtns[1], () => {
      if (screen !== 'result') return;
      screen = 'menu';
      document.body.dataset.screen = 'menu';
      clearResultFocus();
      hud.reset();
      physics.setFreeze(false);
      physics.setAttract(true);
      physics.reset();
      cameraRig.resetLook(true);
      collisionFx.reset(cam.position);
      sessionBest = loadRecordBoard().best;
      fx.setBestScore(sessionBest);
      menu.show();
    });
  };

  const confirmResultFocus = (): void => {
    if (screen !== 'result' || fx.isMenuSelecting) return;
    if (resultFocus === 0) restartFromResult();
    else goHomeFromResult();
  };

  const quickRestart = (): void => {
    physics.reset();
    collisionFx.reset(cam.position);
    hud.reset();
  };

  const showResultScreen = (): void => {
    if (screen !== 'playing') return;
    screen = 'result';
    document.body.dataset.screen = 'result';
    physics.setFreeze(true);
    const run = physics.run;
    const score = Math.floor(run.score);
    const grade = rankForScore(score);
    const added = addRunToBoard(loadRecordBoard(), {
      score,
      distanceKm: run.distanceM / 1000,
      rank: grade,
      at: Date.now(),
    });
    saveRecordBoard(added.board);
    sessionBest = added.board.best;
    fx.setBestScore(sessionBest);
    const data: ResultData = {
      score,
      distanceM: run.distanceM,
      peakSpeedKmh: run.peakSpeedKmh,
      nearMisses: run.nearMisses,
      closestNearMissCm: run.closestNearMissCm,
      peakMultiplier: run.peakMultiplier,
      impactKmh: run.lastImpactKmh ?? 0,
      grade,
      newRecord: added.newRecord,
      recordDelta: added.delta,
    };
    hud.showResult(data);
    resultFocus = 0;
    fx.setMenuFocus(resultBtns[0], true);
  };

  let hud!: RunHud;
  let menu!: MenuScreen;
  hud = new RunHud(fx, restartFromResult, goHomeFromResult);
  tutorialOverlay = new TutorialOverlay({
    onConfirmCard: () => {
      if (screen === 'tutorial' && tutorial.confirmCard()) collisionFx.audio.uiMenuSelect();
    },
    onSelectTransmission: (auto) => {
      if (screen !== 'tutorial') return;
      uiStore.getState().setTuning({ auto });
      collisionFx.audio.uiMenuMove();
      tutorialOverlay.render({ ...tutorial.getView(), transmissionAuto: auto });
    },
    onContinueTransmission: () => {
      if (screen === 'tutorial' && tutorial.confirmCard()) {
        collisionFx.audio.uiMenuSelect();
        if (!tutorial.isActive) finishTutorialIntoRun();
      }
    },
    onRequestSkip: () => {
      if (screen === 'tutorial' && tutorial.requestSkip()) collisionFx.audio.uiMenuMove();
    },
    onConfirmSkip: () => {
      if (screen === 'tutorial' && tutorial.confirmSkip()) {
        collisionFx.audio.uiMenuSelect();
        exitTutorial(true);
      }
    },
    onCancelSkip: () => {
      if (screen === 'tutorial' && tutorial.cancelSkip()) collisionFx.audio.uiMenuMove();
    },
  });
  menu = new MenuScreen(fx, {
    onStart: () => {
      if (!isTutorialCompleted()) startTutorial();
      else beginCountdown();
    },
    onTutorial: () => startTutorial(),
  });
  resultBtns.forEach((btn, i) => {
    btn.addEventListener('pointerenter', () => {
      if (screen !== 'result' || fx.isMenuSelecting || i === resultFocus) return;
      fx.setMenuFocus(resultBtns[resultFocus], false);
      resultFocus = i;
      fx.setMenuFocus(btn, true);
    });
  });
  collisionFx.onImpact = (kind, impactKmh) => {
    if (screen === 'playing') fx.triggerCollision(kind, impactKmh);
  };

  let lastPlayerLampMask = 0;
  let lastDentRevision = collisionFx.dentRevision;
  const resetCollisionFx = (): void => {
    collisionFx.reset(cam.position);
    lastPlayerLampMask = 0;
    rig.setLampBroken(0);
    lastDentRevision = collisionFx.dentRevision;
    rig.setDents(collisionFx.playerDents);
  };

  uiStore.subscribe((s, prevState) => {
    panel.sync(s);
    $('info').textContent = s.assetInfo;
    debug.setVisible(s.debugVisible);
    if (s.tuning !== prevState.tuning) physics.setTuning(s.tuning);
    if (s.trafficHeadlights !== prevState.trafficHeadlights) {
      world.setTrafficHeadlightsEnabled(s.trafficHeadlights);
    }
    if (s.collisionDebris !== prevState.collisionDebris) {
      collisionFx.debris.setEnabled(s.collisionDebris);
    }
    if (
      s.roadSpline !== prevState.roadSpline ||
      s.roadSeed !== prevState.roadSeed ||
      s.roadStraight !== prevState.roadStraight ||
      s.roadStartS !== prevState.roadStartS ||
      s.roadRandom !== prevState.roadRandom
    ) {
      world.setSplineRoad(
        s.roadSpline,
        s.roadSeed,
        s.roadStraight,
        s.roadStartS,
        s.roadRandom,
      );
      physics.setRoad(
        s.roadSpline,
        s.roadSeed,
        s.roadStraight,
        s.roadStartS,
        s.roadRandom,
      );
      cameraRig.resetLook();
      world.sliceGroup.visible = !s.roadSpline;
      world.splineGroup.visible = s.roadSpline;
      resetCollisionFx();
    }
    if (s.trafficSame !== prevState.trafficSame || s.trafficOpp !== prevState.trafficOpp) {
      physics.setTrafficDensity(s.trafficSame, s.trafficOpp);
    }
    if (s.npcPassThrough !== prevState.npcPassThrough) {
      physics.setNpcPassThrough(s.npcPassThrough);
    }
    if (s.npcWreck !== prevState.npcWreck) {
      physics.setNpcWreck(s.npcWreck);
    }
    if (s.collisionDamage !== prevState.collisionDamage) {
      physics.setCollisionDamage(s.collisionDamage);
      collisionFx.setDamageEnabled(s.collisionDamage);
    }
    if (
      s.expCamStreak !== prevState.expCamStreak ||
      s.expStreakLen !== prevState.expStreakLen ||
      s.expStreakInt !== prevState.expStreakInt
    ) {
      world.setExpStreak(s.expCamStreak, s.expStreakLen, s.expStreakInt);
    }
    if (s.preset !== prevState.preset) {
      document.body.dataset.preset = s.preset;
      world.setReflectionMode(activeReflMode());
      applyPixelRatioAndSize();
      physics.setSlowmo(s.preset !== 'low');
      collisionFx.sparks.setDensity(s.preset === 'low' ? 0.5 : 1);
      collisionFx.debris.setSmokeEnabled(smokeDensityForPreset(s.preset) > 0);
    }
    if (s.soundEnabled !== prevState.soundEnabled) {
      collisionFx.audio.setEnabled(s.soundEnabled);
    }
    if (s.soundVolume !== prevState.soundVolume) {
      collisionFx.audio.setVolume(s.soundVolume);
    }
    if (s.cameraShake !== prevState.cameraShake) fx.setShakeAllowed(s.cameraShake);
    if (s.cameraFlash !== prevState.cameraFlash) fx.setFlashAllowed(s.cameraFlash);
  });

  // Browser mengizinkan AudioContext setelah gestur pengguna pertama (klik / tombol).
  const unlockAudio = (): void => {
    if (uiStore.getState().soundEnabled) collisionFx.audio.unlock();
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const input = new InputController();
  input.onShift = (d) => {
    if (screen === 'playing') physics.shift(d);
    else if (screen === 'tutorial' && tutorial.handleShiftInput(d, S.gear)) {
      physics.shift(d);
    }
  };
  input.onCamera = () => uiStore.getState().toggleCamera();
  input.onReset = () => {
    if (screen === 'playing') quickRestart();
    else if (screen === 'tutorial') tutorial.failAndRetry();
    else if (screen === 'result') restartFromResult();
  };
  input.onDebug = () => uiStore.getState().toggleDebug();
  input.onHideUi = () => {
    const el = $('panels');
    el.style.display = el.style.display === 'none' ? '' : 'none';
  };
  input.onToggleSound = () => {
    const wasEnabled = uiStore.getState().soundEnabled;
    uiStore.getState().toggleSound();
    if (!wasEnabled) collisionFx.audio.unlock();
  };
  input.onConfirm = () => {
    if (screen === 'menu') menu.confirm();
    else if (screen === 'tutorial') {
      if (tutorial.currentPhase === 'card' && tutorial.confirmCard()) {
        collisionFx.audio.uiMenuSelect();
        if (!tutorial.isActive) finishTutorialIntoRun();
      } else if (tutorial.currentPhase === 'confirmSkip' && tutorial.confirmSkip()) {
        collisionFx.audio.uiMenuSelect();
        exitTutorial(true);
      }
    } else if (screen === 'result') {
      if (!fx.isResultDone) fx.skipResult();
      else confirmResultFocus();
    }
  };
  input.onBack = () => {
    if (screen === 'menu') menu.back();
    else if (screen === 'tutorial') {
      if (tutorial.currentPhase === 'confirmSkip') {
        if (tutorial.cancelSkip()) collisionFx.audio.uiMenuMove();
      } else if (tutorial.requestSkip()) {
        collisionFx.audio.uiMenuMove();
      }
    } else if (screen === 'result') goHomeFromResult();
  };
  input.onNav = (d) => {
    if (screen === 'menu') menu.move(d);
    else if (screen === 'result') moveResultFocus(d);
  };
  input.onNavX = (d) => {
    if (screen === 'menu') menu.moveX(d);
    else if (screen === 'tutorial' && tutorial.currentPhase === 'card' && tutorial.currentStep.isTransmissionCard) {
      const auto = d < 0;
      uiStore.getState().setTuning({ auto });
      collisionFx.audio.uiMenuMove();
      tutorialOverlay.render({ ...tutorial.getView(), transmissionAuto: auto });
    } else if (screen === 'result') moveResultFocus(d);
  };
  input.onReplay = () => {
    if (screen === 'result') restartFromResult();
  };

  const trafficSpraySources: TrafficSpraySource[] = [];
  renderer.info.autoReset = false;
  let last = performance.now();
  let sceneTime = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const cpuStart = performance.now();
    const rawDt = now - last;
    const el = Math.min(0.05, rawDt / 1000);
    last = now;
    input.poll(now);
    const renderMs = performance.timeOrigin + now;
    const { x, z, psi, originX, originZ } = physics.poseAt(renderMs);
    const meshStart = performance.now();
    world.setWorldOrigin(originX, originZ);
    const carProj = world.projectSpline(x, z);
    const carSample = carProj ? carProj.sample : null;
    const roadY = carSample ? carSample.y : 0;

    let inp = screen === 'playing' ? input.read() : ZERO_INPUT;
    let sceneDt = screen === 'result' ? 0 : el;
    let tutHorn = false;
    if (screen === 'tutorial') {
      const rawInp = input.read();
      if (physics.run.crashed || physics.run.collisions > tutorialBaselineCollisions) {
        tutorialBaselineCollisions = physics.run.collisions;
        tutorial.failAndRetry();
      }
      const cmd = tutorial.tick({
        dt: el,
        speedKmh: Math.abs(S.u) * 3.6,
        playerS: carProj ? carProj.s : z,
        playerD: carProj ? carProj.d : x,
        leadNpcGapM: physics.leadNpcGapM,
        hornNpcMoved: physics.hornNpcMoved,
        tutorialNpcsCleared: physics.tutorialNpcsCleared,
        gear: S.gear,
        rpm: S.rpm,
        nearMisses: physics.run.nearMisses,
        horn: input.hornDown(),
        autoMode: uiStore.getState().tuning.auto,
        input: rawInp,
        device: input.device,
      });
      if (cmd.retrySpeedMs !== null) {
        physics.tutorialRetry(cmd.retrySpeedMs);
        resetCollisionFx();
        tutorialBaselineCollisions = physics.run.collisions;
      }
      if (cmd.spawnTraffic !== null) {
        physics.setTutorialScenario(cmd.spawnTraffic, cmd.resetTraffic);
      }
      if (cmd.freeze !== lastTutFreeze) {
        lastTutFreeze = cmd.freeze;
        physics.setFreeze(cmd.freeze);
        collisionFx.audio.setDrivePaused(cmd.freeze);
      }
      if (cmd.timeScale !== lastTutScale) {
        lastTutScale = cmd.timeScale;
        physics.setTimeScale(cmd.timeScale);
      }
      inp = cmd.effectiveInput;
      tutHorn = cmd.effectiveHorn;
      sceneDt = cmd.freeze ? 0 : el * cmd.timeScale;
      tutorialOverlay.render(tutorial.getView());
      if (!tutorial.isActive) {
        finishTutorialIntoRun();
      }
    }
    sceneTime += sceneDt;
    physics.setInput(inp);
    const hornOn = screen === 'playing'
      ? !physics.run.crashed && input.hornDown()
      : screen === 'tutorial'
        ? tutHorn
        : false;
    physics.setHorn(hornOn);
    collisionFx.audio.setHorn(hornOn);
    const braking = inp.brk > 0.05 || inp.hand > 0.5 || physics.run.crashed;
    world.setBraking(braking);
    const rearInt = braking ? 1.45 : 0.5;
    const t = sceneTime;
    rig.applyPose({ x, z, psi, roadY, dt: sceneDt, state: S });

    const camState = uiStore.getState();
    const carSpeed = Math.hypot(S.u, S.v);
    const tunnelBlend = world.getTunnelBlend();
    playerDropsStrength.value = playerDropletStrength(carSpeed, tunnelBlend, camState.playerDrops);
    playerDropsTime.value = advanceDropletTime(playerDropsTime.value, carSpeed, sceneDt);
    playerDropsSpeed.value = playerDropletSpeedNorm(carSpeed);
    playerDropsClear.value = playerDropletClearThreshold(carSpeed, tunnelBlend);
    // Fase 6.1–6.3: event tabrakan dari worker → getaran/FOV/flash/rumble + percikan.
    const carVx = S.u * Math.sin(psi) + S.v * Math.cos(psi);
    const carVz = S.u * Math.cos(psi) - S.v * Math.sin(psi);
    collisionFx.onEvents(physics.collisions, {
      originX,
      originZ,
      roadY,
      carVx,
      carVz,
      playerX: x,
      playerZ: z,
      playerPsi: psi,
      cameraShake: camState.cameraShake,
      projectSpline: world.projectSpline,
    });
    if (collisionFx.playerLampBroken !== lastPlayerLampMask) {
      lastPlayerLampMask = collisionFx.playerLampBroken;
      rig.setLampBroken(lastPlayerLampMask);
    }
    if (collisionFx.dentRevision !== lastDentRevision) {
      lastDentRevision = collisionFx.dentRevision;
      rig.setDents(collisionFx.playerDents);
    }
    if (physics.resetSeq !== lastResetSeq) {
      // Snapshot pertama setelah reset/ganti jalan: jangan anggap perubahan gigi sebagai shift.
      lastResetSeq = physics.resetSeq;
      lastGear = S.gear;
      lastShiftRejectSeq = S.shiftRejectSeq;
    } else if (S.gear !== lastGear) {
      if ((screen === 'playing' || screen === 'tutorial') && !physics.run.crashed) {
        const up = S.gear > lastGear;
        collisionFx.audio.onShift(up, lastRpm);
        if (camState.cameraShake) {
          collisionFx.feedback.triggerImpulse(up ? 0.035 : 0.028);
        }
      }
      lastGear = S.gear;
    }
    if (S.shiftRejectSeq !== lastShiftRejectSeq) {
      if ((screen === 'playing' || screen === 'tutorial') && !physics.run.crashed) {
        collisionFx.audio.onShiftReject();
        hud.flashShiftReject();
        rig.flashShiftReject();
        if (screen === 'tutorial') tutorial.notifyShiftRejected();
      }
      lastShiftRejectSeq = S.shiftRejectSeq;
    }
    lastRpm = S.rpm;
    const feedback = collisionFx.update(sceneDt, {
      rpm: S.rpm,
      throttle: physics.run.crashed ? 0 : inp.thr,
      brake: physics.run.crashed ? 0 : inp.brk,
      handbrake: physics.run.crashed ? 0 : inp.hand,
      speedMs: Math.hypot(S.u, S.v),
      slipFront: S.slipFront,
      slipRear: S.slipRear,
      slipRatio: S.slipRatio,
      shiftCut: 1 - shiftDriveFactor(S),
      blip: shiftBlipAmount(S),
      revCut: S.revCut,
    }, camState.cameraFlash);
    const cockpitActive = camState.cameraMode === 2 && screen !== 'menu';
    if (cockpitActive !== lastCockpitActive) {
      lastCockpitActive = cockpitActive;
      if (cockpitActive) document.body.dataset.cockpit = '1';
      else delete document.body.dataset.cockpit;
    }
    rig.setDriverHeadVisible(!cockpitActive);
    if (cockpitActive) rig.getCockpitPose(cockpitPose);
    cameraRig.update(cam, {
      x,
      z,
      psi,
      roadY,
      speedMs: Math.abs(S.u),
      dt: sceneDt,
      timeSec: t,
      sideInput: screen === 'menu' ? 0 : input.sideView(),
      cinematic: screen === 'menu',
      cockpit: cockpitPose,
      state: camState,
      feedbackShake: feedback.shake,
      feedbackFovKick: feedback.fovKick,
      projectSpline: world.projectSpline,
    }, cameraOut);
    const { camX, camZ, collisionShake } = cameraOut;

    const trafficNow = physics.trafficAt(renderMs);
    world.setTrafficCars(trafficNow);
    let wreckedCount = 0;
    let brokenNpcLamps = 0;
    for (const c of trafficNow) {
      if (c.wrecked) wreckedCount++;
      brokenNpcLamps += brokenLampCount(c.lampBroken);
    }
    world.updateLoop(z, x, sceneDt, S.u, t, camX, camZ);
    rig.updateDynamicShadow(sceneDt, x, roadY, z, psi);
    world.updateLampStreaks(cam.position);
    world.updateLampHalos(cam.position);
    const mirrorSide = world.updatePlayerMirror(x, z, psi, -S.pitch * 0.004, S.roll * 0.005, camX, camZ, sceneDt);
    // PointLight pantulan belakang (z=-1.90, y=0.62) memantul spekular di aspal basah tepat di bawah roda belakang
    // saat POV samping, terpisah dari streak cermin (z=-1.84). Redupkan keduanya saat POV samping agar hanya 1 refleksi.
    rig.setRearBounceIntensity(rearInt * mirrorSide.farKeep);

    const speed = Math.abs(S.u);
    const autoGear = uiStore.getState().tuning.auto;
    if (screen === 'countdown' || screen === 'playing' || screen === 'tutorial') {
      hud.updateDrive({ speedKmh: speed * 3.6, gear: S.gear, rpm: S.rpm, dt: el, auto: autoGear });
    }
    rig.updateCockpitGauge(el, speed * 3.6, S.rpm, S.gear, autoGear, cockpitActive);
    if (screen === 'playing') {
      const ended = hud.updateRun({
        dt: el,
        run: physics.run,
        totalSpeedKmh: Math.hypot(S.u, S.v) * 3.6,
        yawRate: Math.abs(S.r),
        bestScore: sessionBest,
        sector: physics.sector,
        sectorNext: physics.sectorNext,
        sectorRemainingM: physics.sectorRemainingM,
      });
      if (ended) showResultScreen();
    }
    fx.tick();

    const st = uiStore.getState();
    const features = presetFeatures(st.preset);
    const flags = frameRenderer.prepareFrame({
      ao: features.ao,
      motionBlur: st.motionBlur,
      taa: features.taa,
      bloom: st.bloom,
      rain: st.rain,
      grade: features.grade,
    });
    weather.setRainEnabled(flags.rainOn);
    world.getTrafficSpraySources(trafficSpraySources);
    weather.update({
      dt: sceneDt,
      timeSec: t,
      speed: S.u,
      yaw: psi,
      camera: cam,
      car: rig.car,
      tunnelBlend: world.getTunnelBlend(),
      npcs: trafficSpraySources,
      lights: world.getStreetLights(),
      groundHeight: splashGroundHeight,
    });
    collisionFx.sparks.update(sceneDt, cam.position);
    collisionFx.debris.update(sceneDt, cam.position, cam.quaternion);
    if (!cockpitActive) cockpitMirrors.setActive(false);
    frameRenderer.renderFrame(
      flags,
      screen === 'result' ? 0 : S.u,
      cockpitActive ? () => cockpitMirrors.render(renderer, scene, rig.body) : undefined,
    );

    const nowEnd = performance.now();
    debug.tick(rawDt, nowEnd - cpuStart, {
      yawRate: S.r, beta: bodySlip(S), slipFront: S.slipFront, slipRear: S.slipRear, slipRatio: S.slipRatio,
      meshMs: nowEnd - meshStart,
      preset: st.preset, pixelRatio: renderer.getPixelRatio(), originX, originZ, tunnelBlend: world.getTunnelBlend(),
      runCrashed: physics.run.crashed, runCollisions: physics.run.collisions, runLastType: physics.run.lastType,
      runLastImpactKmh: physics.run.lastImpactKmh, runScore: physics.run.score, runMultiplier: physics.run.multiplier,
      runNearMisses: physics.run.nearMisses, runClosestNearMissCm: physics.run.closestNearMissCm,
      runDistanceM: physics.run.distanceM, runPeakSpeedKmh: physics.run.peakSpeedKmh,
      sparksAlive: collisionFx.activeSparks, debrisAlive: collisionFx.activeDebris,
      smokeAlive: collisionFx.activeSmoke, npcWrecked: wreckedCount,
      scratchesAlive: collisionFx.activeScratches,
      brokenLamps: brokenNpcLamps + brokenLampCount(lastPlayerLampMask),
      collisionShake, lastCollisionKind: collisionFx.activeKind,
      audioStatus: collisionFx.audio.statusText(),
      trafficPhase: physics.trafficPhase, trafficAhead: physics.trafficAhead,
    });
  }
  requestAnimationFrame(frame);
  await waitForNextPaint();
  loading.finish();
  window.setTimeout(() => {
    if (screen === 'boot') showMenu();
  }, 280);
}

main().catch((err) => {
  console.error(err);
  loading.fail('Gagal memuat game. Periksa konsol lalu muat ulang.');
  $('backendName').textContent = 'Gagal init';
});
