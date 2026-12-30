import * as THREE from 'three/webgpu';
import { loadCar } from '../assets/loader';
import { MANIFEST, type AssetId } from '../assets/manifest';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';
import { createContactShadowMesh } from './contactShadow';
import { createNightBackgroundNode, createNightIBL, RollingStreetLights } from './lighting34';
import { createCurvedTaillightBarGeometry, createPbrMaterials, MIRROR_STRETCH_Y, upgradeCarMaterials, type PbrMaterialSet } from './materials33';
import { SplineRoadManager } from './splineRoad';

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

function tagMat(mesh: THREE.Mesh, clay: THREE.Material, pbr: THREE.Material, usePbr: boolean): THREE.Mesh {
  mesh.userData.matPair = { clay, pbr };
  mesh.material = usePbr ? pbr : clay;
  return mesh;
}

interface TransformItem {
  x: number;
  y: number;
  z: number;
  sx?: number;
  sy?: number;
  sz?: number;
  ry?: number;
}

function addInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  clay: THREE.Material,
  pbr: THREE.Material,
  usePbr: boolean,
  transforms: TransformItem[],
): THREE.InstancedMesh | null {
  if (transforms.length === 0) return null;
  const m = new THREE.InstancedMesh(geo, usePbr ? pbr : clay, transforms.length);
  m.userData.matPair = { clay, pbr };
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
  return m;
}

function addMirrorInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  transforms: TransformItem[],
  renderOrder: number,
): THREE.InstancedMesh | null {
  if (transforms.length === 0) return null;
  const m = new THREE.InstancedMesh(geo, mat, transforms.length);
  m.renderOrder = renderOrder;
  const d = new THREE.Object3D();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    d.position.set(t.x, -t.y, t.z);
    d.scale.set(t.sx ?? 1, -(t.sy ?? 1), t.sz ?? 1);
    d.rotation.set(0, t.ry ?? 0, 0);
    d.updateMatrix();
    m.setMatrixAt(i, d.matrix);
  }
  parent.add(m);
  return m;
}

/** Jarak minimum cakupan di belakang mobil (m); cakupan depan selalu >= 500 - BACK_MARGIN = 470 m. */
const BACK_MARGIN = 30;

interface SliceLayout {
  barrierOccluders: TransformItem[];
  postOccluders: TransformItem[];
  nearB: TransformItem[];
  midB: TransformItem[];
  farB: TransformItem[];
}

function createSliceLayout(): SliceLayout {
  const rnd = mulberry32(2026);
  const barrierOccluders: TransformItem[] = [
    { x: 0, y: 0.125, z: SLICE_LEN / 2, sx: HIGHWAY.medianHalfW * 2, sy: 0.25, sz: SLICE_LEN },
    { x: 0, y: 0.25 + (HIGHWAY.medianH - 0.25) / 2, z: SLICE_LEN / 2, sx: 0.28, sy: HIGHWAY.medianH - 0.25, sz: SLICE_LEN },
  ];
  const postOccluders: TransformItem[] = [];
  const grSegs: [number, number][] = [[0, 125], [375, 500]];
  for (const [z0, z1] of grSegs) {
    const len = z1 - z0;
    const mid = (z0 + z1) / 2;
    for (const s of [1, -1]) {
      barrierOccluders.push({ x: s * (OUTER_BARRIER_X + 0.07), y: 0.58, z: mid, sx: 0.14, sy: 0.28, sz: len });
      for (let z = z0 + 1.25; z < z1; z += 2.5) {
        postOccluders.push({ x: s * (OUTER_BARRIER_X + 0.12), y: HIGHWAY.guardrailH / 2, z, sx: 0.12, sy: HIGHWAY.guardrailH, sz: 0.12 });
      }
    }
  }
  for (const s of [1, -1]) {
    barrierOccluders.push({ x: s * (OUTER_BARRIER_X + 0.16), y: HIGHWAY.soundBarrierH / 2, z: 250, sx: 0.18, sy: HIGHWAY.soundBarrierH, sz: 250 });
    for (let z = 125; z <= 375; z += 5) {
      postOccluders.push({ x: s * (OUTER_BARRIER_X + 0.28), y: HIGHWAY.soundBarrierH / 2, z, sx: 0.18, sy: HIGHWAY.soundBarrierH + 0.1, sz: 0.22 });
    }
  }
  const nearB: TransformItem[] = [];
  const midB: TransformItem[] = [];
  const farB: TransformItem[] = [];
  const pushBuilding = (
    arr: TransformItem[], side: number, minX: number, maxX: number, minH: number, maxH: number, z: number,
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
  return { barrierOccluders, postOccluders, nearB, midB, farB };
}

/** Bangun potongan cermin Y=0 (okluder depth-only; emitor lampu belakang ada di traffic & player). */
function buildMirrorChunk(layout: SliceLayout, pbr: PbrMaterialSet): THREE.Group {
  const g = new THREE.Group();
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  // Okluder cermin (renderOrder 0): pembatas tengah, guardrail, peredam suara
  addMirrorInstanced(g, unitBox, pbr.mirrorOccluder, layout.barrierOccluders, 0);
  addMirrorInstanced(g, unitBox, pbr.mirrorOccluder, layout.postOccluders, 0);

  return g;
}

/** Bangun satu potongan jalan tol 500 m (z = 0..500) beserta pembatas, lampu, gantry, dan gedung. */
function buildSliceChunk(
  layout: SliceLayout,
  pbr: PbrMaterialSet,
  usePbr: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const deckW = OUTER_BARRIER_X * 2 + 1.4; // 28.05 m

  // 1. Dek jalan layang
  const deck = tagMat(
    new THREE.Mesh(new THREE.BoxGeometry(deckW, HIGHWAY.deckThickness, SLICE_LEN), CLAY_MATERIALS.road),
    CLAY_MATERIALS.road,
    pbr.road,
    usePbr,
  );
  deck.position.set(0, -HIGHWAY.deckThickness / 2, SLICE_LEN / 2);
  deck.userData.isRoadDeck = true;
  g.add(deck);

  // Sambungan ekspansi jembatan tiap 25 m (tipis, layer 2)
  const joints: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) joints.push({ x: 0, y: 0.006, z });
  addInstanced(g, new THREE.BoxGeometry(OUTER_BARRIER_X * 2, 0.01, 0.11), CLAY_MATERIALS.concrete, pbr.joint, usePbr, joints);

  // Marka lajur (tepi solid + garis putus-putus, layer 2)
  const edgeX = [
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder,
    OUTER_BARRIER_X - HIGHWAY.outerShoulder,
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder),
    -(OUTER_BARRIER_X - HIGHWAY.outerShoulder),
  ];
  for (const x of edgeX) {
    const line = tagMat(
      new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.015, SLICE_LEN), CLAY_MATERIALS.marking),
      CLAY_MATERIALS.marking,
      pbr.marking,
      usePbr,
    );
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
  addInstanced(g, new THREE.BoxGeometry(0.14, 0.015, 4), CLAY_MATERIALS.marking, pbr.marking, usePbr, dashes);

  // Pilar beton di bawah dek tiap 25 m (layer 2)
  const piers: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) {
    piers.push({ x: 6.5, y: -HIGHWAY.deckThickness - 9, z });
    piers.push({ x: -6.5, y: -HIGHWAY.deckThickness - 9, z });
  }
  addInstanced(g, new THREE.BoxGeometry(2.2, 18, 2.2), CLAY_MATERIALS.concrete, pbr.concrete, usePbr, piers);

  // 2. Pembatas tengah (median barrier) di X = 0
  const medBase = tagMat(
    new THREE.Mesh(new THREE.BoxGeometry(HIGHWAY.medianHalfW * 2, 0.25, SLICE_LEN), CLAY_MATERIALS.concrete),
    CLAY_MATERIALS.concrete,
    pbr.concrete,
    usePbr,
  );
  medBase.position.set(0, 0.125, SLICE_LEN / 2);
  const medTop = tagMat(
    new THREE.Mesh(new THREE.BoxGeometry(0.28, HIGHWAY.medianH - 0.25, SLICE_LEN), CLAY_MATERIALS.concrete),
    CLAY_MATERIALS.concrete,
    pbr.concrete,
    usePbr,
  );
  medTop.position.set(0, 0.25 + (HIGHWAY.medianH - 0.25) / 2, SLICE_LEN / 2);
  g.add(medBase, medTop);

  // 3. Guardrail di segmen terbuka: [0..125) dan [375..500)
  const grPosts: { x: number; y: number; z: number }[] = [];
  const grSegs: [number, number][] = [[0, 125], [375, 500]];
  for (const [z0, z1] of grSegs) {
    const len = z1 - z0;
    const mid = (z0 + z1) / 2;
    for (const s of [1, -1]) {
      const rail = tagMat(
        new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, len), CLAY_MATERIALS.metal),
        CLAY_MATERIALS.metal,
        pbr.metal,
        usePbr,
      );
      rail.position.set(s * (OUTER_BARRIER_X + 0.07), 0.58, mid);
      g.add(rail);
      for (let z = z0 + 1.25; z < z1; z += 2.5) {
        grPosts.push({ x: s * (OUTER_BARRIER_X + 0.12), y: HIGHWAY.guardrailH / 2, z });
      }
    }
  }
  addInstanced(g, new THREE.BoxGeometry(0.12, HIGHWAY.guardrailH, 0.12), CLAY_MATERIALS.metal, pbr.metal, usePbr, grPosts);

  // 4. Peredam suara (sound barrier) di segmen [125..375)
  const sbPosts: { x: number; y: number; z: number }[] = [];
  for (const s of [1, -1]) {
    const wall = tagMat(
      new THREE.Mesh(new THREE.BoxGeometry(0.18, HIGHWAY.soundBarrierH, 250), CLAY_MATERIALS.concrete),
      CLAY_MATERIALS.concrete,
      pbr.concrete,
      usePbr,
    );
    wall.position.set(s * (OUTER_BARRIER_X + 0.16), HIGHWAY.soundBarrierH / 2, 250);
    g.add(wall);
    for (let z = 125; z <= 375; z += 5) {
      sbPosts.push({ x: s * (OUTER_BARRIER_X + 0.28), y: HIGHWAY.soundBarrierH / 2, z });
    }
  }
  addInstanced(g, new THREE.BoxGeometry(0.18, HIGHWAY.soundBarrierH + 0.1, 0.22), CLAY_MATERIALS.metal, pbr.metal, usePbr, sbPosts);

  // 5. Lampu jalan di median tiap 25 m
  const lampPoles: { x: number; y: number; z: number }[] = [];
  const lampArms: { x: number; y: number; z: number }[] = [];
  const lampHeads: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) {
    lampPoles.push({ x: 0, y: 4.75, z });
    lampArms.push({ x: 0, y: 9.45, z });
    lampHeads.push({ x: 2.8, y: 9.35, z }, { x: -2.8, y: 9.35, z });
  }
  addInstanced(g, new THREE.CylinderGeometry(0.1, 0.16, 9.5, 8), CLAY_MATERIALS.metal, pbr.metal, usePbr, lampPoles);
  addInstanced(g, new THREE.BoxGeometry(6.0, 0.14, 0.14), CLAY_MATERIALS.metal, pbr.metal, usePbr, lampArms);
  const headsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.95, 0.16, 0.4), usePbr ? pbr.lampHead : CLAY_MATERIALS.metal, lampHeads.length);
  headsMesh.userData.matPair = { clay: CLAY_MATERIALS.metal, pbr: pbr.metal };
  headsMesh.userData.isLampHead = true;
  const hd = new THREE.Object3D();
  for (let i = 0; i < lampHeads.length; i++) {
    hd.position.set(lampHeads[i].x, lampHeads[i].y, lampHeads[i].z);
    hd.updateMatrix();
    headsMesh.setMatrixAt(i, hd.matrix);
  }
  g.add(headsMesh);

  // 6. Gantry di z = 160 dan z = 380
  const gantryCols: { x: number; y: number; z: number }[] = [];
  const gantryBeams: { x: number; y: number; z: number }[] = [];
  const gantrySigns: { x: number; y: number; z: number; sx: number; sy: number }[] = [];
  const spanX = OUTER_BARRIER_X * 2 + 1.6;
  for (const z of [160, 380]) {
    gantryCols.push({ x: OUTER_BARRIER_X + 0.7, y: 3.4, z }, { x: -(OUTER_BARRIER_X + 0.7), y: 3.4, z });
    gantryBeams.push({ x: 0, y: HIGHWAY.gantryClearance + 0.5, z });
    gantrySigns.push(
      { x: leftLaneCenterX(1), y: HIGHWAY.gantryClearance + 0.85, z: z - 0.35, sx: 6.2, sy: 1.9 },
      { x: rightLaneCenterX(1), y: HIGHWAY.gantryClearance + 0.85, z: z + 0.35, sx: 6.2, sy: 1.9 },
    );
  }
  addInstanced(g, new THREE.CylinderGeometry(0.22, 0.25, 6.8, 8), CLAY_MATERIALS.metal, pbr.metal, usePbr, gantryCols);
  addInstanced(g, new THREE.BoxGeometry(spanX, 0.8, 0.55), CLAY_MATERIALS.metal, pbr.metal, usePbr, gantryBeams);
  addInstanced(g, new THREE.BoxGeometry(1, 1, 0.12), CLAY_MATERIALS.concrete, pbr.sign, usePbr, gantrySigns);

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingNear, pbr.buildingNear, usePbr, layout.nearB);
  g.children[g.children.length - 1].userData.isBuilding = true;
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingMid, pbr.buildingMid, usePbr, layout.midB);
  g.children[g.children.length - 1].userData.isBuilding = true;
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, pbr.buildingFar, usePbr, layout.farB);
  g.children[g.children.length - 1].userData.isBuilding = true;

  return g;
}

/** Terapkan atau kembalikan material clay pada objek model (mobil). */
export function applyClayOverride(root: THREE.Object3D, enable: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData.isContactShadow) return;
    if (mesh.userData.isTaillightBar) {
      mesh.visible = !enable;
      return;
    }
    if (enable) {
      if (!mesh.userData.origMaterial) mesh.userData.origMaterial = mesh.material;
      mesh.material = CLAY_MATERIALS.car;
    } else if (mesh.userData.origMaterial) {
      mesh.material = mesh.userData.origMaterial as THREE.Material | THREE.Material[];
    }
  });
}

export type ReflectionMode = 'off' | 'mirror' | 'analytic';

export interface Slice31World {
  scene: THREE.Scene;
  mirrorScene: THREE.Scene;
  sliceGroup: THREE.Group;
  splineGroup: THREE.Group;
  trafficGroup: THREE.Group;
  taillightMat: THREE.MeshStandardMaterial;
  updateLoop: (z: number, x?: number) => void;
  updatePlayerMirror: (x: number, z: number, psi: number, pitch: number, roll: number) => void;
  setMaterialsEnabled: (usePbr: boolean, playerModel?: THREE.Object3D | null) => void;
  setLightingEnabled: (enabled: boolean) => void;
  setLightingStage: (stage: 'off' | 'sky' | 'pool' | 'full') => void;
  setBenchOverrides: (opts: { ibl: boolean; pt: boolean; fog: boolean } | null) => void;
  setReflectionMode: (mode: ReflectionMode) => void;
  setSplineRoad: (enabled: boolean, seed: number, straightOnly: boolean, startS?: number) => void;
  setWorldOrigin: (originX: number, originZ: number) => void;
  projectSpline: (x: number, z: number) => { s: number; d: number; sample: { x: number; z: number; nx: number; nz: number } } | null;
  setContactShadowVisible: (visible: boolean) => void;
  setBraking: (braking: boolean) => void;
}

export function buildSlice31World(
  renderer: THREE.WebGPURenderer,
  initialUsePbr = true,
  initialUseLighting = true,
  initialReflMode: ReflectionMode = 'mirror',
): Slice31World {
  const scene = new THREE.Scene();
  const neutralBg = new THREE.Color(0x1a1e24);
  const neutralFog = new THREE.Fog(0x1a1e24, 140, 480);
  const nightBgNode = createNightBackgroundNode();
  const nightIBL = createNightIBL(renderer);
  const nightFog = new THREE.Fog(0x080c16, 120, 460);

  // Semua lampu dibuat sekali di startup; toggle 3.4 hanya mengubah intensitas (nol compile shader ulang)
  const hemi = new THREE.HemisphereLight(0xdce6f2, 0x2a2e34, 1.8);
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(25, 45, 30);
  const fill = new THREE.DirectionalLight(0xaec4e0, 0.9);
  fill.position.set(-30, 20, -25);
  scene.add(hemi, key, fill);

  const rollingLights = new RollingStreetLights(scene);

  const pbr = createPbrMaterials();
  let pbrActive = initialUsePbr;
  let lightingStage: 'off' | 'sky' | 'pool' | 'full' = initialUseLighting ? 'full' : 'off';
  let reflMode: ReflectionMode = initialReflMode;
  let benchOv: { ibl: boolean; pt: boolean; fog: boolean } | null = null;

  const layout = createSliceLayout();
  const sliceGroup = new THREE.Group();
  const chunk0 = buildSliceChunk(layout, pbr, pbrActive);
  const chunk1 = buildSliceChunk(layout, pbr, pbrActive);
  sliceGroup.add(chunk0, chunk1);
  scene.add(sliceGroup);

  const mirrorScene = new THREE.Scene();
  mirrorScene.scale.y = MIRROR_STRETCH_Y;
  const mirrorChunk0 = buildMirrorChunk(layout, pbr);
  const mirrorChunk1 = buildMirrorChunk(layout, pbr);
  mirrorScene.add(mirrorChunk0, mirrorChunk1);

  let splineEnabled = false;
  let splineSeed = 2026;
  let splineStraight = false;
  let splineStartS = 0;
  let curOriginX = 0;
  let curOriginZ = 0;
  const splineRoad = new SplineRoadManager(
    pbr,
    splineSeed,
    splineStraight,
    pbrActive,
    lightingStage !== 'off',
    reflMode === 'mirror' && pbrActive && lightingStage !== 'off',
  );
  splineRoad.group.visible = false;
  splineRoad.mirrorGroup.visible = false;
  scene.add(splineRoad.group);
  mirrorScene.add(splineRoad.mirrorGroup);

  const trafficGroup = new THREE.Group();
  scene.add(trafficGroup);
  const shadowGroup = new THREE.Group();
  trafficGroup.add(shadowGroup);

  const samples: {
    id: AssetId; x: number; z: number; ry: number;
    tl: { x: number; y: number; z: number };
  }[] = [
    { id: 'car.sedan', x: leftLaneCenterX(0), z: 85, ry: 0, tl: { x: 0.44, y: 0.58, z: -2.15 } },
    { id: 'car.compact', x: leftLaneCenterX(2), z: 115, ry: 0, tl: { x: 0.37, y: 0.67, z: -1.52 } },
    { id: 'car.suv', x: leftLaneCenterX(1), z: 165, ry: 0, tl: { x: 0.48, y: 0.95, z: -2.22 } },
    { id: 'car.minivan', x: rightLaneCenterX(1), z: 130, ry: Math.PI, tl: { x: 0.48, y: 0.93, z: -2.17 } },
    { id: 'car.pickup', x: rightLaneCenterX(2), z: 195, ry: Math.PI, tl: { x: 0.47, y: 0.78, z: -2.48 } },
  ];

  const mirrorTrafficGroup = new THREE.Group();
  mirrorScene.add(mirrorTrafficGroup);
  const mirrorTrafficOccTransforms: TransformItem[] = [];
  const mirrorTrafficTlTransforms: TransformItem[] = [];
  for (const s of samples) {
    const [w, h, l] = MANIFEST[s.id].size;
    const c = Math.cos(s.ry);
    const sn = Math.sin(s.ry);
    // Geser okluder bodi 0.2 m ke depan (+Z lokal) agar tidak menimpa / z-fighting dengan lampu belakang
    mirrorTrafficOccTransforms.push({
      x: s.x + 0.2 * sn,
      y: h / 2,
      z: s.z + 0.2 * c,
      sx: w,
      sy: h,
      sz: Math.max(0.5, l - 0.3),
      ry: s.ry,
    });
    for (const side of [-1, 1]) {
      const lx = side * s.tl.x;
      const lz = s.tl.z - 0.04;
      mirrorTrafficTlTransforms.push({
        x: s.x + lx * c + lz * sn,
        y: s.tl.y,
        z: s.z - lx * sn + lz * c,
        ry: s.ry,
      });
    }
  }
  const mirrorTrafficOccMesh = addMirrorInstanced(mirrorTrafficGroup, new THREE.BoxGeometry(1, 1, 1), pbr.mirrorOccluder, mirrorTrafficOccTransforms, 0)!;
  const mirrorTrafficTlMesh = addMirrorInstanced(mirrorTrafficGroup, new THREE.BoxGeometry(0.76, 0.36, 0.06), pbr.mirrorTrafficTaillight, mirrorTrafficTlTransforms, 1)!;

  const mirrorPlayerCar = new THREE.Group();
  const mirrorPlayerBody = new THREE.Group();
  mirrorPlayerCar.add(mirrorPlayerBody);
  const [mpw, mph, mpl] = MANIFEST['car.player'].size;
  const mirrorPlayerOcc = new THREE.Mesh(new THREE.BoxGeometry(mpw, mph, Math.max(0.5, mpl - 0.3)), pbr.mirrorOccluder);
  mirrorPlayerOcc.position.set(0, -(mph / 2), 0.2);
  mirrorPlayerOcc.scale.set(1, -1, 1);
  mirrorPlayerOcc.renderOrder = 0;
  const mirrorPlayerTl = new THREE.Mesh(createCurvedTaillightBarGeometry(), pbr.mirrorTaillight);
  mirrorPlayerTl.scale.set(1, -2.2, 1);
  mirrorPlayerTl.renderOrder = 1;
  mirrorPlayerBody.add(mirrorPlayerOcc, mirrorPlayerTl);
  mirrorScene.add(mirrorPlayerCar);

  const setStencil = (mat: THREE.Material, write: boolean, ref: number) => {
    mat.stencilWrite = write;
    if (write) {
      mat.stencilFunc = THREE.AlwaysStencilFunc;
      mat.stencilRef = ref;
      mat.stencilFail = THREE.KeepStencilOp;
      mat.stencilZFail = THREE.KeepStencilOp;
      mat.stencilZPass = THREE.ReplaceStencilOp;
    }
  };
  const applyOccluderStencil = (root: THREE.Object3D, enable: boolean) => {
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) setStencil(mat, enable, 0);
    });
  };

  let playerRootRef: THREE.Object3D | null = null;
  const loadedTraffic: THREE.Object3D[] = [];
  const trafficByIdx = new Map<number, THREE.Object3D>();
  const shadowByIdx: THREE.Mesh[] = [];
  let lastTrafficBaseS = -1;
  const tmpDummy = new THREE.Object3D();

  const syncTrafficPlacement = (baseS: number) => {
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const [w, h, l] = MANIFEST[s.id].size;
      let wx = s.x;
      let wz = s.z;
      let wyaw = s.ry;
      if (splineEnabled) {
        const targetS = baseS + s.z;
        while (targetS + 10 > splineRoad.currentSpline.totalLength) splineRoad.currentSpline.appendChunk();
        const sp = splineRoad.currentSpline.sampleAt(targetS);
        wx = sp.x + s.x * sp.nx;
        wz = sp.z + s.x * sp.nz;
        wyaw = sp.yaw + s.ry;
      }
      const shd = shadowByIdx[i];
      if (shd) {
        shd.position.set(wx, shd.position.y, wz);
        shd.rotation.y = wyaw;
      }
      const carObj = trafficByIdx.get(i);
      if (carObj) {
        carObj.position.set(wx, 0, wz);
        carObj.rotation.y = wyaw;
      }
      const c = Math.cos(wyaw);
      const sn = Math.sin(wyaw);
      tmpDummy.position.set(wx + 0.2 * sn, -(h / 2), wz + 0.2 * c);
      tmpDummy.scale.set(w, -h, Math.max(0.5, l - 0.3));
      tmpDummy.rotation.set(0, wyaw, 0);
      tmpDummy.updateMatrix();
      mirrorTrafficOccMesh.setMatrixAt(i, tmpDummy.matrix);
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1 : 1;
        const lx = side * s.tl.x;
        const lz = s.tl.z - 0.04;
        tmpDummy.position.set(wx + lx * c + lz * sn, -s.tl.y, wz - lx * sn + lz * c);
        tmpDummy.scale.set(1, -1, 1);
        tmpDummy.rotation.set(0, wyaw, 0);
        tmpDummy.updateMatrix();
        mirrorTrafficTlMesh.setMatrixAt(i * 2 + sideIdx, tmpDummy.matrix);
      }
    }
    mirrorTrafficOccMesh.instanceMatrix.needsUpdate = true;
    mirrorTrafficTlMesh.instanceMatrix.needsUpdate = true;
  };

  for (let idx = 0; idx < samples.length; idx++) {
    const s = samples[idx];
    const [w, , l] = MANIFEST[s.id].size;
    const shd = createContactShadowMesh(w, l);
    shd.userData.isContactShadow = true;
    shd.position.set(s.x, shd.position.y, s.z);
    shd.rotation.y = s.ry;
    shadowGroup.add(shd);
    shadowByIdx.push(shd);

    void loadCar(s.id).then((loaded) => {
      upgradeCarMaterials(loaded.root, false);
      // Sepasang lampu belakang merah menempel tepat di permukaan belakang tiap model
      for (const side of [-1, 1]) {
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.03), pbr.trafficTaillight);
        tl.position.set(side * s.tl.x, s.tl.y, s.tl.z);
        tl.userData.isTaillightBar = true;
        loaded.root.add(tl);
      }
      loaded.root.position.set(s.x, 0, s.z);
      loaded.root.rotation.y = s.ry;
      applyClayOverride(loaded.root, !pbrActive);
      applyOccluderStencil(loaded.root, reflMode === 'mirror' && pbrActive && lightingStage !== 'off');
      trafficGroup.add(loaded.root);
      loadedTraffic.push(loaded.root);
      trafficByIdx.set(idx, loaded.root);
      if (splineEnabled) syncTrafficPlacement(Math.max(0, lastTrafficBaseS));
    });
  }

  function applyLightingState(): void {
    const isSky = lightingStage !== 'off';
    const isPool = lightingStage === 'pool' || lightingStage === 'full';
    if (isSky) {
      scene.background = null;
      scene.backgroundNode = nightBgNode;
      scene.environment = benchOv && !benchOv.ibl ? null : nightIBL;
      scene.fog = benchOv && !benchOv.fog ? null : nightFog;
      hemi.color.setHex(0x4a6494);
      hemi.groundColor.setHex(0x12141a);
      hemi.intensity = 0.95;
      key.color.setHex(0x88a8dc);
      key.intensity = 0.45;
      fill.intensity = 0.2;
    } else {
      scene.backgroundNode = null;
      scene.background = neutralBg;
      scene.environment = null;
      scene.fog = neutralFog;
      hemi.color.setHex(0xdce6f2);
      hemi.groundColor.setHex(0x2a2e34);
      hemi.intensity = 1.8;
      key.color.setHex(0xffffff);
      key.intensity = 2.0;
      fill.intensity = 0.9;
    }
    // Redam kolam cahaya saat refleksi 3.5 aktif agar pantulan memanjang tidak tenggelam
    const poolBase = reflMode === 'off' ? 0.28 : 0.12;
    pbr.roadPoolIntensity.value = pbrActive && isPool ? poolBase : 0;
    pbr.roadAnalyticIntensity.value = pbrActive && isSky && reflMode === 'analytic' ? 1.0 : 0.0;

    const mirrorStencil = reflMode === 'mirror' && pbrActive && isSky;
    setStencil(pbr.road, mirrorStencil, 1);
    for (const occMat of [
      pbr.concrete, pbr.metal, pbr.buildingNear, pbr.buildingMid, pbr.buildingFar,
      pbr.sign, pbr.lampHead, pbr.trafficTaillight, pbr.taillight,
    ]) {
      setStencil(occMat, mirrorStencil, 0);
    }
    applyOccluderStencil(shadowGroup, mirrorStencil);
    for (const t of loadedTraffic) applyOccluderStencil(t, mirrorStencil);
    if (playerRootRef) applyOccluderStencil(playerRootRef, mirrorStencil);

    sliceGroup.traverse((o) => {
      if (o.userData.isRoadDeck) {
        const m = o as THREE.Mesh;
        m.renderOrder = mirrorStencil ? -1 : 0;
      }
      if (o.userData.isLampHead) {
        (o as THREE.Mesh).material = pbrActive
          ? (isSky ? pbr.lampHead : pbr.metal)
          : CLAY_MATERIALS.metal;
      }
    });
    splineRoad.setMaterialState(pbrActive, isSky, mirrorStencil);
  }
  applyLightingState();

  return {
    scene,
    mirrorScene,
    sliceGroup,
    splineGroup: splineRoad.group,
    trafficGroup,
    taillightMat: pbr.taillight,
    updateLoop(z: number, x = 0) {
      const base = Math.floor(z / SLICE_LEN) * SLICE_LEN;
      chunk0.position.z = base;
      // Jendela cakupan selalu 2 potongan (1000 m). Perpindahan hanya saat potongan depan
      // berjarak >= SLICE_LEN - BACK_MARGIN = 470 m di depan (>= fog far 460 m) dan
      // potongan belakang tersisa >= BACK_MARGIN di belakang mobil (di luar pandangan kamera).
      chunk1.position.z = z - base < BACK_MARGIN ? base - SLICE_LEN : base + SLICE_LEN;
      if (splineEnabled) {
        splineRoad.update(x, z);
        const baseS = Math.floor(splineRoad.currentS / SLICE_LEN) * SLICE_LEN;
        if (baseS !== lastTrafficBaseS) {
          lastTrafficBaseS = baseS;
          syncTrafficPlacement(baseS);
        }
        trafficGroup.position.set(0, 0, 0);
        mirrorTrafficGroup.position.set(0, 0, 0);
      } else {
        trafficGroup.position.z = base;
        mirrorTrafficGroup.position.z = base;
      }
      mirrorChunk0.position.z = chunk0.position.z;
      mirrorChunk1.position.z = chunk1.position.z;
      rollingLights.update(
        z,
        lightingStage === 'full' && (!benchOv || benchOv.pt),
        splineEnabled ? splineRoad.currentSpline : undefined,
        splineEnabled ? splineRoad.currentS : undefined,
      );
    },
    updatePlayerMirror(x: number, z: number, psi: number, pitch: number, roll: number) {
      mirrorPlayerCar.position.set(x, 0, z);
      mirrorPlayerCar.rotation.y = psi;
      mirrorPlayerBody.rotation.set(-pitch, 0, -roll);
    },
    setMaterialsEnabled(usePbr: boolean, playerModel?: THREE.Object3D | null) {
      pbrActive = usePbr;
      if (playerModel !== undefined) playerRootRef = playerModel;
      sliceGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.userData.isLampHead) {
          m.material = pbrActive ? (lightingStage !== 'off' ? pbr.lampHead : pbr.metal) : CLAY_MATERIALS.metal;
          return;
        }
        const pair = m.userData.matPair as { clay: THREE.Material; pbr: THREE.Material } | undefined;
        if (pair) m.material = usePbr ? pair.pbr : pair.clay;
      });
      for (const t of loadedTraffic) applyClayOverride(t, !usePbr);
      if (playerModel) applyClayOverride(playerModel, !usePbr);
      applyLightingState();
    },
    setLightingEnabled(enabled: boolean) {
      lightingStage = enabled ? 'full' : 'off';
      applyLightingState();
    },
    setLightingStage(stage: 'off' | 'sky' | 'pool' | 'full') {
      lightingStage = stage;
      applyLightingState();
    },
    setBenchOverrides(opts: { ibl: boolean; pt: boolean; fog: boolean } | null) {
      benchOv = opts;
      applyLightingState();
    },
    setReflectionMode(mode: ReflectionMode) {
      reflMode = mode;
      applyLightingState();
    },
    setSplineRoad(enabled: boolean, seed: number, straightOnly: boolean, startS = 0) {
      splineEnabled = enabled;
      pbr.isSplineRoad.value = enabled ? 1.0 : 0.0;
      if (seed !== splineSeed || straightOnly !== splineStraight || startS !== splineStartS) {
        splineSeed = seed;
        splineStraight = straightOnly;
        splineStartS = startS;
        curOriginX = 0;
        curOriginZ = 0;
        pbr.worldOriginWin.value = 0;
        pbr.worldOriginNoise.value.set(0, 0);
        splineRoad.rebuild(seed, straightOnly, startS);
      }
      sliceGroup.visible = !enabled;
      splineRoad.group.visible = enabled;
      mirrorChunk0.visible = !enabled;
      mirrorChunk1.visible = !enabled;
      splineRoad.mirrorGroup.visible = enabled;
      lastTrafficBaseS = -1;
      syncTrafficPlacement(0);
    },
    setWorldOrigin(originX: number, originZ: number) {
      if (originX === curOriginX && originZ === curOriginZ) return;
      curOriginX = originX;
      curOriginZ = originZ;
      pbr.worldOriginWin.value = ((originX + originZ) % 7.8 + 7.8) % 7.8;
      pbr.worldOriginNoise.value.set(
        ((originX * 0.22) % 1 + 1) % 1,
        ((originZ * 0.035) % 1 + 1) % 1,
      );
      splineRoad.setOrigin(originX, originZ);
      if (splineEnabled && lastTrafficBaseS >= 0) syncTrafficPlacement(lastTrafficBaseS);
    },
    projectSpline(x: number, z: number) {
      return splineEnabled ? splineRoad.project(x, z) : null;
    },
    setContactShadowVisible(visible: boolean) {
      shadowGroup.visible = visible;
    },
    setBraking(braking: boolean) {
      const val = braking ? 4.5 : 1.4;
      pbr.taillight.emissiveIntensity = val;
      pbr.mirrorTaillightIntensity.value = val;
    },
  };
}
