import * as THREE from 'three/webgpu';
import { initAssetLoader } from './assets/loader';
import { bodySlip } from './physics/car';
import { Benchmarks } from './game/bench';
import { CameraRig, type CameraFrameResult } from './game/cameraRig';
import { CollisionFx } from './game/collisionFx';
import { InputController } from './game/input';
import { PLAYER_HEADLIGHT_INTENSITY, PlayerRig } from './game/playerRig';
import { PhysicsClient } from './game/physicsClient';
import { DEFAULT_BODY_ENV_INTENSITY, playerDropsStrength } from './render/carMaterials';
import { smokeDensityForPreset } from './render/debrisMath';
import { brokenLampCount } from './traffic/lampDamage';
import { playerHeadlightIntensity } from './render/materialUniforms';
import { createScenePipeline } from './render/pipeline';
import { playerDropletStrength } from './render/rainDroplets';
import { computePixelRatio, createRenderer } from './render/renderer';
import { buildSlice31World, type ReflectionMode } from './render/slice31';
import { OUTER_BARRIER_X } from './road/slice500';
import { Weather37, type TrafficSpraySource } from './render/weather37';
import { DebugOverlay } from './ui/debug';
import { bindPanel, showBackend } from './ui/controls';
import { RunHud } from './ui/hud';
import { LoadingScreen, waitForNextPaint } from './ui/loading';
import { uiStore } from './ui/store';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const BLOOM = { strength: 0.35, threshold: 0.9 };

const loading = new LoadingScreen();

async function main(): Promise<void> {
  loading.set(0.04, 'Menyiapkan renderer…');
  await waitForNextPaint();
  const { renderer, mode, backend } = await createRenderer(location.search, uiStore.getState().preset);
  initAssetLoader(renderer);
  document.body.prepend(renderer.domElement);
  showBackend(mode, backend);
  loading.set(0.18, 'Membangun jalan & kota…');
  await waitForNextPaint();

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
  const applyPixelRatioAndSize = (): void => {
    renderer.setPixelRatio(computePixelRatio(uiStore.getState().preset, backend, devicePixelRatio));
    renderer.setSize(innerWidth, innerHeight);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  };
  addEventListener('resize', applyPixelRatioAndSize);
  applyPixelRatioAndSize();
  if (innerWidth < 600) ($('tune') as HTMLDetailsElement).open = ($('help') as HTMLDetailsElement).open = false;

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
  pipeline.setPreset(uiStore.getState().preset);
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

  // ?off=pt,spot mematikan sumber cahaya untuk mencari penyebab sisi terang/gelap.
  const lightsOff = new URLSearchParams(location.search).get('off')?.split(',') ?? [];
  if (lightsOff.includes('pt')) world.setBenchOverrides({ ibl: true, pt: false, fog: true });
  $('info').textContent = '';

  const debug = new DebugOverlay($('debug'), renderer, backend);
  const bench = new Benchmarks({
    renderer,
    debug,
    world,
    pipeline,
    backend,
    setHeadlight: (enabled) => {
      rig.head.intensity = enabled ? PLAYER_HEADLIGHT_INTENSITY : 0;
      playerHeadlightIntensity.value = enabled ? 1 : 0;
    },
    applyPixelRatioAndSize,
    activeReflMode,
    getLightingEnabled: () => uiStore.getState().layer34Lighting,
  });
  bench.attachButtons();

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

  let hud!: RunHud;
  const restartRun = (): void => {
    physics.reset();
    hud.reset();
    collisionFx.reset(cam.position);
  };
  hud = new RunHud(restartRun);

  let lastPlayerLampMask = 0;
  const resetCollisionFx = (): void => {
    collisionFx.reset(cam.position);
    lastPlayerLampMask = 0;
    rig.setLampBroken(0);
  };

  uiStore.subscribe((s, prevState) => {
    panel.sync(s);
    $('info').textContent = s.assetInfo;
    debug.setVisible(s.debugVisible);
    if (s.tuning !== prevState.tuning) physics.setTuning(s.tuning);
    if (s.layer31Mesh !== prevState.layer31Mesh) {
      world.sliceGroup.visible = s.layer31Mesh && !s.roadSpline;
      world.splineGroup.visible = s.layer31Mesh && s.roadSpline;
      world.trafficGroup.visible = s.layer31Mesh;
    }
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
      s.roadStartS !== prevState.roadStartS
    ) {
      world.setSplineRoad(s.roadSpline, s.roadSeed, s.roadStraight, s.roadStartS);
      physics.setRoad(s.roadSpline, s.roadSeed, s.roadStraight, s.roadStartS);
      cameraRig.resetLook();
      world.sliceGroup.visible = s.layer31Mesh && !s.roadSpline;
      world.splineGroup.visible = s.layer31Mesh && s.roadSpline;
      resetCollisionFx();
    }
    if (s.layer33Materials !== prevState.layer33Materials) {
      rig.setMaterialsEnabled(s.layer33Materials);
    }
    if (s.layer34Lighting !== prevState.layer34Lighting) {
      world.setLightingEnabled(s.layer34Lighting);
      rig.setLightingEnabled(s.layer34Lighting);
    }
    if (s.layer32ContactShadow !== prevState.layer32ContactShadow) {
      rig.setContactShadowEnabled(s.layer32ContactShadow);
    }
    if (s.layer35Reflection !== prevState.layer35Reflection || s.preset !== prevState.preset) {
      world.setReflectionMode(activeReflMode());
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
      pipeline.setPreset(s.preset);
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
  });

  // Browser mengizinkan AudioContext setelah gestur pengguna pertama (klik / tombol).
  const unlockAudio = (): void => {
    if (uiStore.getState().soundEnabled) collisionFx.audio.unlock();
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const input = new InputController();
  input.onShift = (d) => physics.shift(d);
  input.onCamera = () => uiStore.getState().toggleCamera();
  input.onReset = () => restartRun();
  input.onDebug = () => uiStore.getState().toggleDebug();
  input.onLampRefl = () => world.toggleLampStreaks();
  input.onHideUi = () => {
    for (const id of ['help', 'tune']) $(id).style.display = $(id).style.display ? '' : 'none';
  };
  input.onAblation = () => bench.startAblation();

  const trafficSpraySources: TrafficSpraySource[] = [];
  renderer.info.autoReset = false;
  let last = performance.now();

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

    const renderMs = performance.timeOrigin + now;
    const rawPose = physics.poseAt(renderMs);
    const { x, z, psi, originX, originZ } = bench.fixPose(rawPose);
    const meshStart = performance.now();
    const t = now * 0.001;
    world.setWorldOrigin(originX, originZ);
    const carProj = world.projectSpline(x, z);
    const carSample = carProj ? carProj.sample : null;
    const roadY = carSample ? carSample.y : 0;
    rig.applyPose({ x, z, psi, roadY, dt: el, state: S });

    const camState = uiStore.getState();
    playerDropsStrength.value = playerDropletStrength(Math.hypot(S.u, S.v), world.getTunnelBlend(), camState.playerDrops);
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
    const feedback = collisionFx.update(el, {
      rpm: S.rpm,
      throttle: physics.run.crashed ? 0 : inp.thr,
      brake: physics.run.crashed ? 0 : inp.brk,
      handbrake: physics.run.crashed ? 0 : inp.hand,
      speedMs: Math.hypot(S.u, S.v),
      slipFront: S.slipFront,
      slipRear: S.slipRear,
      slipRatio: S.slipRatio,
    }, camState.cameraFlash);
    cameraRig.update(cam, {
      x,
      z,
      psi,
      roadY,
      speedMs: Math.abs(S.u),
      dt: el,
      timeSec: t,
      sideInput: input.sideView(),
      state: camState,
      feedbackShake: feedback.shake,
      feedbackFovKick: feedback.fovKick,
      projectSpline: world.projectSpline,
    }, cameraOut);
    const { camX, camZ, collisionShake } = cameraOut;

    if (lightsOff.includes('spot')) rig.head.intensity = 0;
    const trafficNow = physics.trafficAt(renderMs);
    world.setTrafficCars(trafficNow);
    let wreckedCount = 0;
    let brokenNpcLamps = 0;
    for (const c of trafficNow) {
      if (c.wrecked) wreckedCount++;
      brokenNpcLamps += brokenLampCount(c.lampBroken);
    }
    world.updateLoop(z, x, bench.worldDt(el), S.u, t, camX, camZ);
    rig.updateDynamicShadow(
      el,
      x,
      roadY,
      z,
      psi,
      !lightsOff.includes('traffic'),
      uiStore.getState().layer34Lighting,
      uiStore.getState().layer32ContactShadow,
    );
    world.updateLampStreaks(cam.position);
    world.updateLampHalos(cam.position);
    const mirrorSide = world.updatePlayerMirror(x, z, psi, -S.pitch * 0.004, S.roll * 0.005, camX, camZ, el);
    // PointLight pantulan belakang (z=-1.90, y=0.62) memantul spekular di aspal basah tepat di bawah roda belakang
    // saat POV samping, terpisah dari streak cermin (z=-1.84). Redupkan keduanya saat POV samping agar hanya 1 refleksi.
    rig.setRearBounceIntensity(rearInt * mirrorSide.farKeep);

    const speed = Math.abs(S.u);
    hud.updateDrive({ speedKmh: speed * 3.6, gear: S.gear, rpm: S.rpm });
    hud.updateRun({
      dt: el,
      run: physics.run,
      totalSpeedKmh: Math.hypot(S.u, S.v) * 3.6,
      yawRate: Math.abs(S.r),
    });

    const st = uiStore.getState();
    const flags = bench.prepareFrame({
      aoEnabled: st.layer32AO,
      preset: st.preset,
      layer31Mesh: st.layer31Mesh,
      layer33Materials: st.layer33Materials,
      layer34Lighting: st.layer34Lighting,
      layer35Reflection: st.layer35Reflection,
      motionBlur: st.layer36MotionBlur,
      taa: st.layer37TAA,
      bloom: st.layer37Bloom,
      rain: st.layer37Rain,
      grade: st.layer37Grade,
    }, z);
    weather.setRainEnabled(flags.weatherRain);
    world.getTrafficSpraySources(trafficSpraySources);
    weather.update({
      dt: bench.weatherDt(el),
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
    if (bench.sparksEnabled()) {
      collisionFx.sparks.update(el, cam.position);
      collisionFx.debris.update(el, cam.position, cam.quaternion);
    }
    bench.renderFrame(flags, S.u, {
      aoEnabled: st.layer32AO,
      lightingEnabled: st.layer34Lighting,
      reflectionOn: st.layer35Reflection,
      motionBlurOn: st.layer36MotionBlur,
      finalOn: st.layer37TAA || st.layer37Bloom || st.layer37Rain || st.layer37Grade,
    });

    const nowEnd = performance.now();
    debug.tick(rawDt, nowEnd - cpuStart, {
      yawRate: S.r, beta: bodySlip(S), slipFront: S.slipFront, slipRear: S.slipRear, slipRatio: S.slipRatio,
      layer31Ms: st.layer31Mesh ? nowEnd - meshStart : null,
      contactShadow: st.layer32ContactShadow, aoEnabled: st.layer32AO, materialsEnabled: st.layer33Materials,
      lightingEnabled: st.layer34Lighting, reflectionMode: activeReflMode(),
      motionBlur: flags.motionBlurOn, taa: flags.taaOn, bloom: flags.bloomOn, rain: flags.rainOn, grade: flags.gradeOn,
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
    });
  }
  requestAnimationFrame(frame);
  await waitForNextPaint();
  loading.finish();
}

main().catch((err) => {
  console.error(err);
  loading.fail('Gagal memuat game. Periksa konsol lalu muat ulang.');
  $('backendName').textContent = 'Gagal init';
});
