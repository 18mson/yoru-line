import * as THREE from 'three/webgpu';
import { initAssetLoader, loadCar, parseGlb, type LoadedCar } from './assets/loader';
import { MANIFEST } from './assets/manifest';
import { DEFAULT_TUNING, bodySlip, clamp } from './physics/car';
import { createContactShadowMesh } from './render/contactShadow';
import { createScenePipeline, type AoStage, type GraphicsPreset } from './render/pipeline';
import { computePixelRatio, createRenderer } from './render/renderer';
import { OUTER_BARRIER_X } from './road/slice500';
import { applyClayOverride, buildSlice31World, type ReflectionMode } from './render/slice31';
import { createCurvedTaillightBarGeometry, upgradeCarMaterials } from './render/materials33';
import { PhysicsClient } from './game/physicsClient';
import { InputController } from './game/input';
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
  const body = new THREE.Group();
  car.add(body);
  const [pw, , pl] = MANIFEST['car.player'].size;
  const playerShadow = createContactShadowMesh(pw, pl);
  car.add(playerShadow);
  scene.add(car);
  const head = new THREE.SpotLight(0xfff2dc, uiStore.getState().layer34Lighting ? 65 : 0, 95, 0.52, 0.65, 1.3);
  head.position.set(0, 0.72, 1.9);
  head.target.position.set(0, 0, 24);
  car.add(head, head.target);

  let model: LoadedCar | null = null;
  const wheelBase: THREE.Quaternion[] = [];
  function setModel(m: LoadedCar): void {
    if (model) body.remove(model.root);
    model = m;
    upgradeCarMaterials(m.root, true);
    // Garis lampu belakang tipis mengikuti lengkung & lebar bodi car_sport.glb
    const bar = new THREE.Mesh(createCurvedTaillightBarGeometry(), world.taillightMat);
    bar.userData.isTaillightBar = true;
    m.root.add(bar);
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

  const layer34El = $<HTMLInputElement>('layer34');
  layer34El.checked = uiStore.getState().layer34Lighting;
  layer34El.addEventListener('change', () => { layer34El.blur(); uiStore.getState().toggleLayer34(); });

  const layer35El = $<HTMLInputElement>('layer35');
  layer35El.checked = uiStore.getState().layer35Reflection;
  layer35El.addEventListener('change', () => { layer35El.blur(); uiStore.getState().toggleLayer35(); });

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

  const presetEl = $<HTMLSelectElement>('preset');
  presetEl.value = uiStore.getState().preset;
  presetEl.addEventListener('change', () => {
    presetEl.blur();
    uiStore.getState().setPreset(presetEl.value as GraphicsPreset);
  });

  const pipeline = createScenePipeline(renderer, scene, cam);
  pipeline.setPreset(uiStore.getState().preset);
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
    if (bench || bench34 || bench35) return;
    bench35 = { idx: 0, frameInStep: 0, samples: [[], []], drawCalls: [0, 0] };
    debug.set35Breakdown('mengukur off / on...');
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
    if (bench || bench34) return;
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
  const S = physics.state;

  uiStore.subscribe((s, prevState) => {
    $('info').textContent = s.assetInfo;
    debug.setVisible(s.debugVisible);
    if (s.tuning !== prevState.tuning) physics.setTuning(s.tuning);
    if (s.layer31Mesh !== prevState.layer31Mesh) {
      world.sliceGroup.visible = s.layer31Mesh && !s.roadSpline;
      world.splineGroup.visible = s.layer31Mesh && s.roadSpline;
      world.trafficGroup.visible = s.layer31Mesh;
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
    }
    if (s.layer33Materials !== prevState.layer33Materials) {
      world.setMaterialsEnabled(s.layer33Materials, model?.root);
    }
    if (s.layer34Lighting !== prevState.layer34Lighting) {
      world.setLightingEnabled(s.layer34Lighting);
      head.intensity = s.layer34Lighting ? 65 : 0;
    }
    if (s.layer32ContactShadow !== prevState.layer32ContactShadow) {
      playerShadow.visible = s.layer32ContactShadow;
      world.setContactShadowVisible(s.layer32ContactShadow);
    }
    if (s.layer32AO !== prevState.layer32AO) {
      layer32AoEl.checked = s.layer32AO;
    }
    if (s.layer35Reflection !== prevState.layer35Reflection || s.preset !== prevState.preset) {
      world.setReflectionMode(activeReflMode());
    }
    if (s.trafficSame !== prevState.trafficSame || s.trafficOpp !== prevState.trafficOpp) {
      world.setTrafficDensity(s.trafficSame, s.trafficOpp);
    }
    if (s.preset !== prevState.preset) {
      presetEl.value = s.preset;
      pipeline.setPreset(s.preset);
      applyPixelRatioAndSize();
    }
  });

  const input = new InputController();
  input.onShift = (d) => physics.shift(d);
  input.onCamera = () => uiStore.getState().toggleCamera();
  input.onReset = () => physics.reset();
  input.onDebug = () => uiStore.getState().toggleDebug();

  renderer.info.autoReset = false;
  const gpuTimer = new THREE.GPUTimer(renderer);
  const qs = new THREE.Quaternion(), qy = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);
  const spin = [0, 0, 0, 0];
  let last = performance.now(), look = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const cpuStart = performance.now();
    const rawDt = now - last;
    const el = Math.min(0.05, rawDt / 1000);
    last = now;
    const inp = input.read();
    physics.setInput(inp);
    world.setBraking(inp.brk > 0.05 || inp.hand > 0.5);
    const rawPose = physics.poseAt(performance.timeOrigin + now);
    if (bench34 && !bench34.frozenPose) bench34.frozenPose = { ...rawPose };
    const { x, z, psi, originX, originZ } = bench34?.frozenPose
      ? { ...bench34.frozenPose, originX: rawPose.originX, originZ: rawPose.originZ }
      : rawPose;
    const meshStart = performance.now();
    const t = now * 0.001;
    world.setWorldOrigin(originX, originZ);
    world.updateLoop(z, x, bench34 ? 0 : el, S.u, t);
    car.position.set(x, 0, z);
    car.rotation.y = psi;
    body.rotation.set(-S.pitch * 0.004, 0, S.roll * 0.005);
    world.updatePlayerMirror(x, z, psi, -S.pitch * 0.004, S.roll * 0.005);

    if (model) {
      model.wheels.forEach((w, i) => {
        spin[i] += S.w[i] * el;
        qs.setFromAxisAngle(AX, spin[i]);
        qy.setFromAxisAngle(AY, i < 2 ? S.steer : 0);
        w.quaternion.copy(qy).multiply(qs).multiply(wheelBase[i]);
      });
    }

    const camState = uiStore.getState();
    const camMode = camState.cameraMode;
    const speed = Math.abs(S.u);
    const sh = camState.cameraShake ? Math.max(0, speed - 30) * 0.0004 : 0;
    // Noise halus berbasis waktu (bukan acak per frame) agar getaran tidak memicu crawl texel refleksi.
    const shakeX = (Math.sin(t * 7.3) + Math.sin(t * 13.7 + 1.3) + Math.sin(t * 23.1 + 4.1)) / 3;
    const shakeY = (Math.sin(t * 9.1 + 2.2) + Math.sin(t * 17.3 + 0.7) + Math.sin(t * 27.9 + 5.0)) / 3;
    const deltaPsi = Math.atan2(Math.sin(psi - look), Math.cos(psi - look));
    look += deltaPsi * Math.min(1, el * 7);
    const h = camMode ? psi : look, fx = Math.sin(h), fz = Math.cos(h), back = camMode ? -0.3 : -6.2;
    let camX = x + fx * back + shakeX * 0.5 * sh;
    const camY = (camMode ? 1.45 : 2.2) + shakeY * 0.5 * sh;
    let camZ = z + fz * back;
    if (!camMode) {
      const camProj = world.projectSpline(camX, camZ);
      const maxCamD = OUTER_BARRIER_X - 0.6;
      if (camProj && Math.abs(camProj.d) > maxCamD) {
        const clampedD = Math.sign(camProj.d) * maxCamD;
        camX = camProj.sample.x + clampedD * camProj.sample.nx;
        camZ = camProj.sample.z + clampedD * camProj.sample.nz;
      }
    }
    cam.position.set(camX, camY, camZ);
    cam.lookAt(x + fx * 12, camMode ? 1.2 : 0.9, z + fz * 12);
    cam.fov = 65 + Math.min(22, speed * 0.3);
    cam.updateProjectionMatrix();

    $('spd').textContent = String(Math.round(speed * 3.6));
    $('gear').textContent = S.gear < 0 ? 'R' : String(S.gear);
    $('rpm').style.width = clamp(S.rpm / 78, 0, 100) + '%';

    const st = uiStore.getState();
    const aoEnabled = st.layer32AO;
    const stage: AoStage = bench ? benchStages[bench.idx] : (aoEnabled ? 'full' : 'off');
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
        head.intensity = bStep.spot ? 65 : 0;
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
    renderer.info.reset();
    gpuTimer.begin();
    pipeline.render(stage);
    if (currentReflMode === 'mirror' && st.layer34Lighting && st.layer33Materials && st.layer31Mesh && stage === 'off') {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(world.mirrorScene, cam);
      renderer.autoClear = true;
    }
    if (bench35 && b35Frame >= WARMUP) {
      bench35.drawCalls[b35Idx] = renderer.info.render.drawCalls ?? renderer.info.render.calls;
    }
    void gpuTimer.end().then((r) => {
      const ms = r ? r.delta : null;
      if (bench) {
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
            head.intensity = uiStore.getState().layer34Lighting ? 65 : 0;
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
      } else {
        debug.recordGpu(ms, aoEnabled, st.layer34Lighting, st.layer35Reflection);
      }
    });

    const nowEnd = performance.now();
    const cpuMs = nowEnd - cpuStart;
    const layer31Ms = st.layer31Mesh ? nowEnd - meshStart : null;
    debug.tick(rawDt, cpuMs, {
      yawRate: S.r, beta: bodySlip(S), slipFront: S.slipFront, slipRear: S.slipRear, slipRatio: S.slipRatio,
      layer31Ms, contactShadow: st.layer32ContactShadow, aoEnabled, materialsEnabled: st.layer33Materials, lightingEnabled: st.layer34Lighting, reflectionMode: activeReflMode(), preset: st.preset, pixelRatio: renderer.getPixelRatio(), originX, originZ,
    });
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  $('backendName').textContent = 'Gagal init';
});
