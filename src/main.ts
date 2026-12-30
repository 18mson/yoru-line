import * as THREE from 'three/webgpu';
import { initAssetLoader, loadCar, parseGlb, type LoadedCar } from './assets/loader';
import { DEFAULT_TUNING, bodySlip, clamp } from './physics/car';
import { createRenderer } from './render/renderer';
import { LIGHT_BASE } from './render/world';
import { applyClayOverride, buildSlice31World } from './render/slice31';
import { PhysicsClient } from './game/physicsClient';
import { InputController } from './game/input';
import { DebugOverlay } from './ui/debug';
import { uiStore } from './ui/store';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main(): Promise<void> {
  const { renderer, mode, backend } = await createRenderer();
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

  const world = buildSlice31World();
  const { scene } = world;
  const cam = new THREE.PerspectiveCamera(65, 1, 0.1, 1500);
  function resize(): void {
    renderer.setSize(innerWidth, innerHeight);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();
  if (innerWidth < 600) ($('tune') as HTMLDetailsElement).open = ($('help') as HTMLDetailsElement).open = false;

  // mobil: car (posisi, yaw) > body (pitch, roll) > model dari manifest
  const car = new THREE.Group();
  const body = new THREE.Group();
  car.add(body);
  scene.add(car);
  const head = new THREE.SpotLight(0xfff0d0, LIGHT_BASE.head, 90, 0.5, 0.6, 1);
  head.position.set(0, 0.8, 2);
  head.target.position.set(0, 0, 20);
  car.add(head, head.target);

  let model: LoadedCar | null = null;
  const wheelBase: THREE.Quaternion[] = [];
  function setModel(m: LoadedCar): void {
    if (model) body.remove(model.root);
    model = m;
    applyClayOverride(m.root, uiStore.getState().layer31Mesh);
    body.add(m.root);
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
  const layer31El = $<HTMLInputElement>('layer31');
  layer31El.checked = uiStore.getState().layer31Mesh;
  layer31El.addEventListener('change', () => {
    layer31El.blur();
    uiStore.getState().toggleLayer31();
  });
  $('info').textContent = '';

  const debug = new DebugOverlay($('debug'), renderer, backend);
  const physics = new PhysicsClient();
  physics.setTuning(uiStore.getState().tuning);
  const S = physics.state;

  uiStore.subscribe((s, prevState) => {
    $('info').textContent = s.assetInfo;
    debug.setVisible(s.debugVisible);
    if (s.tuning !== prevState.tuning) physics.setTuning(s.tuning);
    if (s.layer31Mesh !== prevState.layer31Mesh) {
      world.sliceGroup.visible = s.layer31Mesh;
      world.trafficGroup.visible = s.layer31Mesh;
      world.setClayMode(s.layer31Mesh, model?.root);
    }
  });

  const input = new InputController();
  input.onShift = (d) => physics.shift(d);
  input.onCamera = () => uiStore.getState().toggleCamera();
  input.onReset = () => physics.reset();
  input.onDebug = () => uiStore.getState().toggleDebug();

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
    physics.setInput(input.read());
    const { x, z, psi } = physics.poseAt(performance.timeOrigin + now);
    const meshStart = performance.now();
    world.updateLoop(z);
    car.position.set(x, 0, z);
    car.rotation.y = psi;
    body.rotation.set(-S.pitch * 0.004, 0, S.roll * 0.005);

    if (model) {
      model.wheels.forEach((w, i) => {
        spin[i] += S.w[i] * el;
        qs.setFromAxisAngle(AX, spin[i]);
        qy.setFromAxisAngle(AY, i < 2 ? S.steer : 0);
        w.quaternion.copy(qy).multiply(qs).multiply(wheelBase[i]);
      });
    }

    const camMode = uiStore.getState().cameraMode;
    const speed = Math.abs(S.u), sh = Math.max(0, speed - 30) * 0.0004;
    look += (psi - look) * Math.min(1, el * 7);
    const h = camMode ? psi : look, fx = Math.sin(h), fz = Math.cos(h), back = camMode ? -0.3 : -6.2;
    cam.position.set(
      x + fx * back + (Math.random() - 0.5) * sh,
      (camMode ? 1.45 : 2.2) + (Math.random() - 0.5) * sh,
      z + fz * back,
    );
    cam.lookAt(x + fx * 12, camMode ? 1.2 : 0.9, z + fz * 12);
    cam.fov = 65 + Math.min(22, speed * 0.3);
    cam.updateProjectionMatrix();

    $('spd').textContent = String(Math.round(speed * 3.6));
    $('gear').textContent = S.gear < 0 ? 'R' : String(S.gear);
    $('rpm').style.width = clamp(S.rpm / 78, 0, 100) + '%';

    gpuTimer.begin();
    renderer.render(scene, cam);
    void gpuTimer.end().then((r) => {
      if (r !== null) debug.recordGpu(r.delta);
    });

    const nowEnd = performance.now();
    const cpuMs = nowEnd - cpuStart;
    const layer31Ms = uiStore.getState().layer31Mesh ? nowEnd - meshStart : null;
    debug.tick(rawDt, cpuMs, {
      yawRate: S.r, beta: bodySlip(S), slipFront: S.slipFront, slipRear: S.slipRear, slipRatio: S.slipRatio, layer31Ms,
    });
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  $('backendName').textContent = 'Gagal init';
});
