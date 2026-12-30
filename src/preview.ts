import * as THREE from 'three/webgpu';
import { initAssetLoader, loadCar, type LoadedCar } from './assets/loader';
import { MANIFEST, type AssetId } from './assets/manifest';
import { createRenderer } from './render/renderer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const CAR_IDS = (Object.keys(MANIFEST) as AssetId[]).filter((id) => id !== 'car.player');

async function main(): Promise<void> {
  const { renderer, backend } = await createRenderer();
  initAssetLoader(renderer);
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c1420);

  const cam = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  scene.add(new THREE.HemisphereLight(0xaec8ff, 0x1e2228, 2.2));
  const key = new THREE.DirectionalLight(0xfff4e0, 2.6);
  key.position.set(5, 8, 6);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x6699ff, 1.2);
  rim.position.set(-5, 4, -6);
  scene.add(rim);

  scene.add(new THREE.GridHelper(10, 10, 0x33475b, 0x1a2633));
  scene.add(new THREE.AxesHelper(1.2));
  // Panah arah +Z (depan mobil)
  scene.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.02, 0), 3.4, 0x44ee88, 0.45, 0.28));

  const holder = new THREE.Group();
  scene.add(holder);

  let current: LoadedCar | null = null;
  let wheelBase: THREE.Quaternion[] = [];

  async function selectCar(id: AssetId): Promise<void> {
    document.querySelectorAll('#cars button').forEach((b) => b.classList.toggle('active', b.getAttribute('data-id') === id));
    $('meta').textContent = `Memuat ${id}...`;
    const loaded = await loadCar(id);
    if (current) holder.remove(current.root);
    current = loaded;
    holder.add(loaded.root);
    wheelBase = loaded.wheels.map((w) => w.quaternion.clone());
    const wheelInfo = loaded.wheels
      .map((w) => `${w.name}: (${w.position.x.toFixed(2)}, ${w.position.y.toFixed(2)}, ${w.position.z.toFixed(2)})`)
      .join('\n');
    $('meta').textContent = `${id} [${backend}]\n${loaded.message}\n${wheelInfo}`;
  }

  const list = $('cars');
  for (const id of CAR_IDS) {
    const btn = document.createElement('button');
    btn.textContent = id.replace('car.', '');
    btn.setAttribute('data-id', id);
    btn.onclick = () => void selectCar(id);
    list.appendChild(btn);
  }

  void selectCar('car.sport');

  const qs = new THREE.Quaternion(), qy = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);
  let last = performance.now(), spinAngle = 0, orbitAngle = 0.65;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if ($<HTMLInputElement>('orbit').checked) orbitAngle += dt * 0.45;
    cam.position.set(Math.sin(orbitAngle) * 6.5, 2.3, Math.cos(orbitAngle) * 6.5);
    cam.lookAt(0, 0.7, 0);

    if (current) {
      if ($<HTMLInputElement>('spin').checked) spinAngle += dt * 5;
      const steerAngle = $<HTMLInputElement>('steer').checked ? Math.sin(now * 0.002) * 0.35 : 0;
      current.wheels.forEach((w, i) => {
        qs.setFromAxisAngle(AX, spinAngle);
        qy.setFromAxisAngle(AY, i < 2 ? steerAngle : 0);
        w.quaternion.copy(qy).multiply(qs).multiply(wheelBase[i]);
      });
    }

    renderer.render(scene, cam);
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  $('meta').textContent = String(err);
});
