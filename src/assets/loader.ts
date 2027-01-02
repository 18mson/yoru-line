import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { DRIVER, MANIFEST, type AssetEntry, type AssetId } from './manifest';
import { buildPlaceholderCar } from './placeholders';

export interface LoadedCar {
  id: AssetId;
  root: THREE.Object3D;
  /** Node gltf.scene asli (sudah di-fitCar); koordinat lokalnya = ruang glb-world. */
  model: THREE.Object3D;
  /** urutan: FL, FR, RL, RR. Kosong jika model tidak punya keempat node roda. */
  wheels: THREE.Object3D[];
  /** Node steer_wheel (pivot di pusat setir, sumbu putar Z lokal); null jika tak ada. */
  steerWheel: THREE.Object3D | null;
  source: 'glb' | 'placeholder';
  triangles: number;
  size: THREE.Vector3;
  message: string;
}

export interface LoadedDriver {
  root: THREE.Group;
  clips: THREE.AnimationClip[];
  triangles: number;
}

let sharedKtx2: KTX2Loader | null = null;

/** Siapkan KTX2Loader sekali setelah renderer.init() selesai. */
export function initAssetLoader(renderer: THREE.WebGPURenderer): void {
  if (!sharedKtx2) {
    sharedKtx2 = new KTX2Loader().setTranscoderPath('/basis/');
  }
  sharedKtx2.detectSupport(renderer);
}

function makeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  if (sharedKtx2) loader.setKTX2Loader(sharedKtx2);
  return loader;
}

function countTriangles(root: THREE.Object3D): number {
  let tri = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) tri += (m.geometry.index ?? m.geometry.attributes.position).count / 3;
  });
  return Math.round(tri);
}

/** Skala ke panjang target, tengah-bawah di origin, lalu cari node roda. */
function fitCar(id: AssetId, entry: AssetEntry, model: THREE.Object3D, source: 'glb' | 'placeholder'): LoadedCar {
  const holder = new THREE.Group();
  holder.add(model);
  model.rotation.y = entry.rotationY;
  if (source === 'glb') {
    let size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    model.scale.multiplyScalar((entry.size[2] / size.z) * entry.scale);
    const bb = new THREE.Box3().setFromObject(model);
    const c = bb.getCenter(new THREE.Vector3());
    model.position.set(-c.x + entry.offset[0], -bb.min.y + entry.offset[1], -c.z + entry.offset[2]);
  }
  holder.updateMatrixWorld(true);
  const found = entry.wheelNodes.map((n) => model.getObjectByName(n)).filter((n): n is THREE.Object3D => !!n);
  const wheels = found.length === 4 ? found : [];
  const steerWheel = model.getObjectByName('steer_wheel') ?? null;
  const size = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
  const tri = countTriangles(holder);
  const message = `${source}: ${tri} segitiga, ${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m, roda ${found.length}/4`;
  return { id, root: holder, model, wheels, steerWheel, source, triangles: tri, size, message };
}

export function loadPlaceholder(id: AssetId): LoadedCar {
  const entry: AssetEntry = MANIFEST[id];
  return fitCar(id, entry, buildPlaceholderCar(entry), 'placeholder');
}

/** Parse GLB dari buffer (unggahan manual atau hasil fetch). */
export function parseGlb(id: AssetId, data: ArrayBuffer): Promise<LoadedCar> {
  const entry: AssetEntry = MANIFEST[id];
  return new Promise((resolve, reject) => {
    makeGltfLoader().parse(data, '', (gltf) => resolve(fitCar(id, entry, gltf.scene, 'glb')), reject);
  });
}

/**
 * Muat aset lewat ID manifest. url null atau gagal dimuat = placeholder dari kode.
 * Kegagalan dicatat di `message`, tidak melempar error.
 */
export async function loadCar(id: AssetId): Promise<LoadedCar> {
  const entry: AssetEntry = MANIFEST[id];
  if (!entry.url) return loadPlaceholder(id);
  try {
    const res = await fetch(entry.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await parseGlb(id, await res.arrayBuffer());
  } catch (err) {
    const fallback = loadPlaceholder(id);
    fallback.message = `GAGAL memuat ${entry.url} (${String(err)}). Pakai placeholder. ${fallback.message}`;
    return fallback;
  }
}

/** Parse GLB pengemudi (meter, origin di Hips t=0, menghadap +Z). */
export function parseDriverGlb(data: ArrayBuffer): Promise<LoadedDriver> {
  return new Promise((resolve, reject) => {
    makeGltfLoader().parse(
      data,
      '',
      (gltf) => resolve({ root: gltf.scene, clips: gltf.animations, triangles: countTriangles(gltf.scene) }),
      reject,
    );
  });
}

/** Muat pengemudi dari manifest; melempar error agar pemanggil bisa memilih tanpa pengemudi. */
export async function loadDriver(): Promise<LoadedDriver> {
  const res = await fetch(DRIVER.url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseDriverGlb(await res.arrayBuffer());
}
