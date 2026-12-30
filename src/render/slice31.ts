import * as THREE from 'three/webgpu';
import { loadCar } from '../assets/loader';
import type { AssetId } from '../assets/manifest';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';

const SLICE_LEN = HIGHWAY.sliceLen;

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Material clay netral untuk verifikasi proporsi & skala di lapisan 3.1. */
export const CLAY_MATERIALS = {
  road: new THREE.MeshStandardMaterial({ color: 0x6c727a, roughness: 0.9, metalness: 0.05 }),
  marking: new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.85, metalness: 0.02 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0x868c94, roughness: 0.88, metalness: 0.05 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa1aa, roughness: 0.65, metalness: 0.2 }),
  buildingNear: new THREE.MeshStandardMaterial({ color: 0x5c636c, roughness: 0.92, metalness: 0.05 }),
  buildingMid: new THREE.MeshStandardMaterial({ color: 0x4b525a, roughness: 0.94, metalness: 0.04 }),
  buildingFar: new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.95, metalness: 0.02 }),
  car: new THREE.MeshStandardMaterial({ color: 0xa2a9b2, roughness: 0.55, metalness: 0.15 }),
} as const;

function addInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  transforms: { x: number; y: number; z: number; sx?: number; sy?: number; sz?: number; ry?: number }[],
): void {
  if (transforms.length === 0) return;
  const m = new THREE.InstancedMesh(geo, mat, transforms.length);
  const d = new THREE.Object3D();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    d.position.set(t.x, t.y, t.z);
    d.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    d.rotation.set(0, t.ry ?? 0, 0);
    d.updateMatrix();
    m.setMatrixAt(i, d.matrix);
  }
  parent.add(m);
}

/** Bangun satu potongan jalan tol 500 m (z = 0..500) beserta pembatas, lampu, gantry, dan gedung. */
function buildSliceChunk(): THREE.Group {
  const g = new THREE.Group();
  const rnd = mulberry32(2026);
  const deckW = OUTER_BARRIER_X * 2 + 1.4; // 28.05 m

  // 1. Dek jalan layang
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(deckW, HIGHWAY.deckThickness, SLICE_LEN),
    CLAY_MATERIALS.road,
  );
  deck.position.set(0, -HIGHWAY.deckThickness / 2, SLICE_LEN / 2);
  g.add(deck);

  // Sambungan ekspansi jembatan tiap 25 m
  const joints: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) joints.push({ x: 0, y: 0.01, z });
  addInstanced(g, new THREE.BoxGeometry(OUTER_BARRIER_X * 2, 0.02, 0.25), CLAY_MATERIALS.concrete, joints);

  // Marka lajur abu-abu muda (tepi solid + garis putus-putus antar 3 lajur tiap arah)
  const edgeX = [
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder,
    OUTER_BARRIER_X - HIGHWAY.outerShoulder,
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder),
    -(OUTER_BARRIER_X - HIGHWAY.outerShoulder),
  ];
  for (const x of edgeX) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.015, SLICE_LEN), CLAY_MATERIALS.marking);
    line.position.set(x, 0.008, SLICE_LEN / 2);
    g.add(line);
  }
  const dashX = [
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth,
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth * 2,
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth),
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth * 2),
  ];
  const dashes: { x: number; y: number; z: number }[] = [];
  for (let z = 5; z < SLICE_LEN; z += 10) {
    for (const x of dashX) dashes.push({ x, y: 0.008, z });
  }
  addInstanced(g, new THREE.BoxGeometry(0.14, 0.015, 4), CLAY_MATERIALS.marking, dashes);

  // Pilar beton di bawah dek tiap 25 m
  const piers: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) {
    piers.push({ x: 6.5, y: -HIGHWAY.deckThickness - 9, z });
    piers.push({ x: -6.5, y: -HIGHWAY.deckThickness - 9, z });
  }
  addInstanced(g, new THREE.BoxGeometry(2.2, 18, 2.2), CLAY_MATERIALS.concrete, piers);

  // 2. Pembatas tengah (median barrier) di X = 0
  const medBase = new THREE.Mesh(
    new THREE.BoxGeometry(HIGHWAY.medianHalfW * 2, 0.25, SLICE_LEN),
    CLAY_MATERIALS.concrete,
  );
  medBase.position.set(0, 0.125, SLICE_LEN / 2);
  const medTop = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, HIGHWAY.medianH - 0.25, SLICE_LEN),
    CLAY_MATERIALS.concrete,
  );
  medTop.position.set(0, 0.25 + (HIGHWAY.medianH - 0.25) / 2, SLICE_LEN / 2);
  g.add(medBase, medTop);

  // 3. Guardrail di segmen terbuka: [0..125) dan [375..500) (tersambung mulus saat chunk berulang)
  const grPosts: { x: number; y: number; z: number }[] = [];
  const grSegs: [number, number][] = [[0, 125], [375, 500]];
  for (const [z0, z1] of grSegs) {
    const len = z1 - z0;
    const mid = (z0 + z1) / 2;
    for (const s of [1, -1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, len), CLAY_MATERIALS.metal);
      // Sisi dalam rel tepat di s * OUTER_BARRIER_X (tebal rel 0,14 -> pusat geser 0,07 m ke luar)
      rail.position.set(s * (OUTER_BARRIER_X + 0.07), 0.58, mid);
      g.add(rail);
      for (let z = z0 + 1.25; z < z1; z += 2.5) {
        grPosts.push({ x: s * (OUTER_BARRIER_X + 0.12), y: HIGHWAY.guardrailH / 2, z });
      }
    }
  }
  addInstanced(g, new THREE.BoxGeometry(0.12, HIGHWAY.guardrailH, 0.12), CLAY_MATERIALS.metal, grPosts);

  // 4. Peredam suara (sound barrier) di segmen [125..375)
  const sbPosts: { x: number; y: number; z: number }[] = [];
  for (const s of [1, -1]) {
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, HIGHWAY.soundBarrierH, 250),
      CLAY_MATERIALS.concrete,
    );
    wall.position.set(s * (OUTER_BARRIER_X + 0.16), HIGHWAY.soundBarrierH / 2, 250);
    g.add(wall);
    for (let z = 125; z <= 375; z += 5) {
      sbPosts.push({ x: s * (OUTER_BARRIER_X + 0.28), y: HIGHWAY.soundBarrierH / 2, z });
    }
  }
  addInstanced(g, new THREE.BoxGeometry(0.18, HIGHWAY.soundBarrierH + 0.1, 0.22), CLAY_MATERIALS.metal, sbPosts);

  // 5. Lampu jalan di median tiap 25 m (tiang + 2 lengan L + housing lampu)
  const lampPoles: { x: number; y: number; z: number }[] = [];
  const lampArms: { x: number; y: number; z: number }[] = [];
  const lampHeads: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) {
    lampPoles.push({ x: 0, y: 4.75, z });
    lampArms.push({ x: 0, y: 9.45, z });
    lampHeads.push({ x: 2.8, y: 9.35, z }, { x: -2.8, y: 9.35, z });
  }
  addInstanced(g, new THREE.CylinderGeometry(0.1, 0.16, 9.5, 8), CLAY_MATERIALS.metal, lampPoles);
  addInstanced(g, new THREE.BoxGeometry(6.0, 0.14, 0.14), CLAY_MATERIALS.metal, lampArms);
  addInstanced(g, new THREE.BoxGeometry(0.95, 0.16, 0.4), CLAY_MATERIALS.metal, lampHeads);

  // 6. Gantry di z = 160 dan z = 380 (ruang bebas >= 5,8 m agar tidak menutup kamera)
  const gantryCols: { x: number; y: number; z: number }[] = [];
  const gantryBeams: { x: number; y: number; z: number }[] = [];
  const gantrySigns: { x: number; y: number; z: number; sx: number; sy: number }[] = [];
  const spanX = OUTER_BARRIER_X * 2 + 1.6;
  for (const z of [160, 380]) {
    gantryCols.push({ x: OUTER_BARRIER_X + 0.7, y: 3.4, z }, { x: -(OUTER_BARRIER_X + 0.7), y: 3.4, z });
    gantryBeams.push({ x: 0, y: HIGHWAY.gantryClearance + 0.5, z });
    // Papan rambu di atas kedua arah
    gantrySigns.push(
      { x: leftLaneCenterX(1), y: HIGHWAY.gantryClearance + 0.85, z: z - 0.35, sx: 6.2, sy: 1.9 },
      { x: rightLaneCenterX(1), y: HIGHWAY.gantryClearance + 0.85, z: z + 0.35, sx: 6.2, sy: 1.9 },
    );
  }
  addInstanced(g, new THREE.CylinderGeometry(0.22, 0.25, 6.8, 8), CLAY_MATERIALS.metal, gantryCols);
  addInstanced(g, new THREE.BoxGeometry(spanX, 0.8, 0.55), CLAY_MATERIALS.metal, gantryBeams);
  addInstanced(g, new THREE.BoxGeometry(1, 1, 0.12), CLAY_MATERIALS.concrete, gantrySigns);

  // 7. Gedung kota 3 lapis jarak di kiri (+X) dan kanan (-X) jalan tol
  const nearB: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const midB: typeof nearB = [];
  const farB: typeof nearB = [];
  const pushBuilding = (
    arr: typeof nearB, side: number, minX: number, maxX: number, minH: number, maxH: number, z: number,
  ) => {
    const w = 12 + rnd() * 14;
    const d = 14 + rnd() * 18;
    const h = minH + rnd() * (maxH - minH);
    const dist = minX + rnd() * (maxX - minX) + w * 0.5;
    arr.push({ x: side * dist, y: h / 2 - 10, z, sx: w, sy: h, sz: d });
  };
  for (const side of [1, -1]) {
    for (let z = 15; z < SLICE_LEN; z += 25) pushBuilding(nearB, side, 22, 34, 20, 48, z + rnd() * 6);
    for (let z = 20; z < SLICE_LEN; z += 31.25) pushBuilding(midB, side, 48, 88, 38, 88, z + rnd() * 8);
    for (let z = 25; z < SLICE_LEN; z += 41.6) pushBuilding(farB, side, 108, 185, 65, 145, z + rnd() * 12);
  }
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingNear, nearB);
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingMid, midB);
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, farB);

  return g;
}

/** Terapkan atau kembalikan material clay pada objek model (mobil). */
export function applyClayOverride(root: THREE.Object3D, enable: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (enable) {
      if (!mesh.userData.origMaterial) mesh.userData.origMaterial = mesh.material;
      mesh.material = CLAY_MATERIALS.car;
    } else if (mesh.userData.origMaterial) {
      mesh.material = mesh.userData.origMaterial as THREE.Material | THREE.Material[];
    }
  });
}

export interface Slice31World {
  scene: THREE.Scene;
  sliceGroup: THREE.Group;
  trafficGroup: THREE.Group;
  /** Pindahkan dua chunk 500 m mengikuti posisi z agar pengulangan tanpa sambungan. */
  updateLoop: (z: number) => void;
  setClayMode: (enabled: boolean, playerModel?: THREE.Object3D | null) => void;
}

export function buildSlice31World(): Slice31World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1e24);
  scene.fog = new THREE.Fog(0x1a1e24, 140, 480);

  // Pencahayaan netral studio/clay agar semua bentuk jalan & gedung terbaca jelas di 3.1
  scene.add(new THREE.HemisphereLight(0xdce6f2, 0x2a2e34, 1.8));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(25, 45, 30);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xaec4e0, 0.9);
  fill.position.set(-30, 20, -25);
  scene.add(fill);

  // Dua chunk 500 m identik yang bergantian maju/mundur agar sambungan z=500 tak terasa
  const sliceGroup = new THREE.Group();
  const chunk0 = buildSliceChunk();
  const chunk1 = buildSliceChunk();
  sliceGroup.add(chunk0, chunk1);
  scene.add(sliceGroup);

  // 5 mobil traffic statis pembanding skala di jalur kiri (+Z) & arah seberang (-Z)
  const trafficGroup = new THREE.Group();
  scene.add(trafficGroup);
  const samples: { id: AssetId; x: number; z: number; ry: number }[] = [
    { id: 'car.sedan', x: leftLaneCenterX(0), z: 85, ry: 0 },
    { id: 'car.compact', x: leftLaneCenterX(2), z: 115, ry: 0 },
    { id: 'car.suv', x: leftLaneCenterX(1), z: 165, ry: 0 },
    { id: 'car.minivan', x: rightLaneCenterX(1), z: 130, ry: Math.PI },
    { id: 'car.pickup', x: rightLaneCenterX(2), z: 195, ry: Math.PI },
  ];
  let clayActive = true;
  for (const s of samples) {
    void loadCar(s.id).then((loaded) => {
      loaded.root.position.set(s.x, 0, s.z);
      loaded.root.rotation.y = s.ry;
      applyClayOverride(loaded.root, clayActive);
      trafficGroup.add(loaded.root);
    });
  }

  return {
    scene,
    sliceGroup,
    trafficGroup,
    updateLoop(z: number) {
      const base = Math.floor(z / SLICE_LEN) * SLICE_LEN;
      chunk0.position.z = base;
      chunk1.position.z = z - base < SLICE_LEN / 2 ? base - SLICE_LEN : base + SLICE_LEN;
      // Pindahkan contoh traffic mengikuti siklus 500 m agar tetap terlihat saat berulang
      trafficGroup.position.z = base;
    },
    setClayMode(enabled: boolean, playerModel?: THREE.Object3D | null) {
      clayActive = enabled;
      applyClayOverride(trafficGroup, enabled);
      if (playerModel) applyClayOverride(playerModel, enabled);
    },
  };
}
