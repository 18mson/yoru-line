import * as THREE from 'three/webgpu';
import { MANIFEST } from '../assets/manifest';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';
import type { TrafficCar } from '../traffic/traffic';
import { createNightBackgroundNode, createNightIBL, RollingStreetLights, wrapPjuPhase } from './lighting34';
import {
  bodyPlayerD, bodyPjuLateral, bodyPjuPhase, bodyPjuStripStrength, bodyPjuTunnel,
  bodyRoadCarX, bodyRoadCarZ, bodyRoadNx, bodyRoadNz, bodyRoadTx, bodyRoadTz, bodyRoadY,
  setPlayerBodyEnvMap,
} from './carMaterials';
import { playerLampRL, playerLampRR, trafficHeadlightIntensity } from './materialUniforms';
import { createPbrMaterials, createQuadTaillightMirrorGeometry, MIRROR_STRETCH_Y, type PbrMaterialSet } from './pbrMaterials';
import { mirrorSideQuad, mirrorSideTarget, mirrorSideTransform, smoothMirrorSide, type MirrorSideState } from './mirrorSideMath';
import { computeDynamicShadowTarget, type DynamicShadowState, type ShadowNpcSource } from './dynamicShadowMath';
import type { SplineProjection } from '../road/spline';
import { SplineRoadManager } from './splineRoad';
import { LampStreaks } from './lampStreaks';
import { LampHalos } from './lampHalos';
import { buildNeonSigns, type NeonSignItem } from './neonSigns';
import { PJU_ARM_LENGTH, PJU_ARM_Y, PJU_HEAD_LATERAL, PJU_HEAD_Y, PJU_LIGHT_LATERAL, PJU_PHASE, PJU_POLE_HEIGHT, PJU_SPACING } from './pjuConfig';
import { PUDDLE_SCALE } from './puddleMask';
import { TrafficRenderer } from './trafficRender';
import type { TrafficSpraySource } from './weather37';
import { setRoadSurfaceQuaternion } from './roadFrame';
import { ROAD_MASK_LAYER } from './pipeline';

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
  tunnel: new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.88, metalness: 0.05, side: THREE.DoubleSide }),
  tunnelStrip: new THREE.MeshStandardMaterial({ color: 0xd0d8e2, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa1aa, roughness: 0.65, metalness: 0.2 }),
  bayWater: new THREE.MeshStandardMaterial({ color: 0x7e8e9e, roughness: 0.35, metalness: 0.15 }),
  landmarkSteel: new THREE.MeshStandardMaterial({ color: 0x6a737e, roughness: 0.82, metalness: 0.12 }),
  landmarkGlow: new THREE.MeshStandardMaterial({ color: 0xc9beaa, roughness: 0.6, metalness: 0.05 }),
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
  skylineB: TransformItem[];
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
  const skylineB: TransformItem[] = [];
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
    // Fase 2.3: lapis skyline jauh di belakang farB.
    for (let z = 10; z < SLICE_LEN; z += 47) pushBuilding(skylineB, side, 250, 370, 45, 130, z + rnd() * 10);
  }
  return { barrierOccluders, postOccluders, nearB, midB, farB, skylineB };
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
  deck.layers.enable(ROAD_MASK_LAYER);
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

  // 5. Lampu jalan di median tiap 35 m
  const lampPoles: { x: number; y: number; z: number }[] = [];
  const lampArms: { x: number; y: number; z: number }[] = [];
  const lampHeads: { x: number; y: number; z: number }[] = [];
  for (let z = PJU_PHASE; z < SLICE_LEN; z += PJU_SPACING) {
    lampPoles.push({ x: 0, y: PJU_POLE_HEIGHT / 2, z });
    lampArms.push({ x: 0, y: PJU_ARM_Y, z });
    lampHeads.push({ x: PJU_HEAD_LATERAL, y: PJU_HEAD_Y, z }, { x: -PJU_HEAD_LATERAL, y: PJU_HEAD_Y, z });
  }
  addInstanced(g, new THREE.CylinderGeometry(0.1, 0.16, PJU_POLE_HEIGHT, 8), CLAY_MATERIALS.metal, pbr.metal, usePbr, lampPoles);
  addInstanced(g, new THREE.BoxGeometry(PJU_ARM_LENGTH, 0.14, 0.14), CLAY_MATERIALS.metal, pbr.metal, usePbr, lampArms);
  const headsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.15, 0.24, 0.42), usePbr ? pbr.lampHead : CLAY_MATERIALS.metal, lampHeads.length);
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
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, pbr.buildingFar, usePbr, [...layout.farB, ...layout.skylineB]);
  g.children[g.children.length - 1].userData.isBuilding = true;

  // Fase 2.4: reflektor amber di median (sepanjang jalan) & guardrail terbuka.
  const reflItems: TransformItem[] = [];
  for (let z = 5; z < SLICE_LEN; z += 10) {
    reflItems.push({ x: HIGHWAY.medianHalfW + 0.02, y: 0.68, z }, { x: -HIGHWAY.medianHalfW - 0.02, y: 0.68, z });
  }
  for (const [z0, z1] of grSegs) {
    for (let z = z0 + 5; z < z1; z += 10) {
      reflItems.push({ x: OUTER_BARRIER_X - 0.03, y: 0.62, z }, { x: -OUTER_BARRIER_X + 0.03, y: 0.62, z });
    }
  }
  const reflMesh = addInstanced(g, new THREE.BoxGeometry(0.06, 0.14, 0.22), CLAY_MATERIALS.metal, pbr.reflector, usePbr, reflItems);
  if (reflMesh) reflMesh.userData.isReflector = true;

  // Fase 2.2: signage neon/billboard di fasad gedung dekat yang menghadap jalan.
  const signItems: NeonSignItem[] = [];
  layout.nearB.forEach((b, i) => {
    const side = Math.sign(b.x) || 1;
    const faceX = b.x - side * ((b.sx ?? 12) / 2 + 0.15);
    const yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    if (i % 2 === 0) {
      signItems.push({
        x: faceX, y: 6.5 + (i % 3) * 1.5, z: b.z, yaw,
        w: 1.5, h: 6.5, kind: ((i / 2) % 2 === 0 ? 0 : 1) as NeonSignItem['kind'],
      });
    }
    if (i % 6 === 0) {
      signItems.push({
        x: faceX, y: 13 + (i % 2) * 3, z: b.z, yaw,
        w: 7, h: 2.6, kind: (((i / 6) | 0) % 2 === 0 ? 2 : 3) as NeonSignItem['kind'],
      });
    }
  });
  if (signItems.length) g.add(buildNeonSigns(signItems));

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
  taillightIntensity: THREE.UniformNode<'float', number>;
  brakeLightIntensity: THREE.UniformNode<'float', number>;
  updateLoop: (z: number, x?: number, dt?: number, playerV?: number, timeSec?: number, camX?: number, camZ?: number) => void;
  updatePlayerMirror: (x: number, z: number, psi: number, pitch: number, roll: number, camX?: number, camZ?: number, dt?: number) => MirrorSideState;
  setMaterialsEnabled: (usePbr: boolean, playerModel?: THREE.Object3D | null) => void;
  updateLampStreaks: (cam: THREE.Vector3) => void;
  updateLampHalos: (cam: THREE.Vector3) => void;
  setReflectionMode: (mode: ReflectionMode) => void;
  setSplineRoad: (
    enabled: boolean,
    seed: number,
    straightOnly: boolean,
    startS?: number,
    random?: boolean,
  ) => void;
  /** State traffic terbaru dari worker (dipakai render instancing). */
  setTrafficCars: (cars: readonly TrafficCar[]) => void;
  setExpStreak: (enabled: boolean, lengthM: number, intensity: number) => void;
  setWorldOrigin: (originX: number, originZ: number) => void;
  projectSpline: (x: number, z: number) => SplineProjection | null;
  setBraking: (braking: boolean) => void;
  setStreetLightIntensity: (val: number) => void;
  setTrafficHeadlightsEnabled: (enabled: boolean) => void;
  setMirrorDepthMask: (maskNode: THREE.Node<'float'>) => void;
  setMirrorDepthOcclusion: (enabled: boolean) => void;
  /** 0 = luar, 1 = dalam terowongan (dipakai untuk meredam hujan di dalam). */
  getTunnelBlend: () => number;
  /** Tiga lampu jalan bergulir (untuk penerangan tetesan hujan di shader cuaca). */
  getStreetLights: () => readonly THREE.PointLight[];
  getDynamicShadowTarget: (
    x: number,
    y: number,
    z: number,
    psi: number,
    trafficHeadlightsOn: boolean,
    lightingEnabled: boolean,
  ) => DynamicShadowState;
  /** Isi ulang daftar sumber cipratan ban NPC dalam koordinat dunia. */
  getTrafficSpraySources: (out: TrafficSpraySource[]) => void;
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
  // Fase 2.3: fog malam sedikit kebiruan (bukan hitam) agar siluet skyline terlihat.
  const nightFog = new THREE.Fog(0x0e1a2e, 120, 460);
  const nightFogColor = nightFog.color.clone();
  const neutralFogColor = neutralFog.color.clone();
  const tunnelFogColor = new THREE.Color(0x12151c);
  const NIGHT_FOG = { near: 120, far: 460 };
  const NEUTRAL_FOG = { near: 140, far: 480 };
  const TUNNEL_FOG = { near: 45, far: 330 };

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
  let lightingStage: 'off' | 'full' = initialUseLighting ? 'full' : 'off';
  let reflMode: ReflectionMode = initialReflMode;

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
  let splineRandom = false;
  let currentTraffic: readonly TrafficCar[] = [];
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

  const lampStreaks = new LampStreaks();
  scene.add(lampStreaks.mesh);

  // Halo sprite di kepala lampu PJU.
  const lampHalos = new LampHalos();
  scene.add(lampHalos.mesh);
  let lastPlayerZ = 0;

  const trafficRenderer = new TrafficRenderer(pbr, CLAY_MATERIALS.car);
  scene.add(trafficRenderer.group);
  mirrorScene.add(trafficRenderer.mirrorGroup);

  const mirrorPlayerCar = new THREE.Group();
  mirrorPlayerCar.rotation.order = 'YXZ';
  const mirrorPlayerBody = new THREE.Group();
  mirrorPlayerCar.add(mirrorPlayerBody);
  const [mpw, mph, mpl] = MANIFEST['car.player'].size;
  const mirrorPlayerOcc = new THREE.Mesh(new THREE.BoxGeometry(mpw, mph, Math.max(0.5, mpl - 0.3)), pbr.mirrorOccluder);
  mirrorPlayerOcc.position.set(0, -(mph / 2), 0.2);
  mirrorPlayerOcc.scale.set(1, -1, 1);
  mirrorPlayerOcc.renderOrder = 0;
  const quadMirrorGeo = createQuadTaillightMirrorGeometry();
  const mirrorPlayerQuads = ([-0.595, 0.595] as const).map((lx) => {
    const m = new THREE.Mesh(quadMirrorGeo, pbr.mirrorTaillight);
    m.position.set(lx, 0, 0);
    m.scale.set(1, -2.2, 1);
    m.renderOrder = 1;
    mirrorPlayerBody.add(m);
    return { lx, mesh: m };
  });

  const playerStreakGeo = new THREE.PlaneGeometry(0.42, 1.0);
  playerStreakGeo.rotateX(-Math.PI / 2);
  playerStreakGeo.translate(0, 0, 0.5);
  const mirrorPlayerStreaks = ([-0.595, 0.595] as const).map((lx) => {
    const m = new THREE.Mesh(playerStreakGeo, pbr.mirrorPlayerStreak);
    m.position.set(lx, -0.02 / MIRROR_STRETCH_Y, -1.84);
    m.scale.set(1, 1, 8);
    m.renderOrder = 1;
    m.visible = false;
    mirrorScene.add(m);
    return { lx, mesh: m };
  });

  mirrorPlayerBody.add(mirrorPlayerOcc);
  mirrorScene.add(mirrorPlayerCar);
  let expPlayerStreakOn = true;
  let mirrorSideBlend = 0;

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
  let iblPjuLevel = 1;
  const PJU_IBL_MIN = 0.15;

  function applyLightingState(): void {
    const isSky = lightingStage !== 'off';
    const isPool = lightingStage === 'full';
    const iblOn = isSky;
    if (isSky) {
      scene.background = null;
      scene.backgroundNode = nightBgNode;
      scene.environment = iblOn ? nightIBL : null;
      scene.fog = nightFog;
      hemi.color.setHex(0x3a527a);
      hemi.groundColor.setHex(0x0c0e14);
      hemi.intensity = 0.35;
      key.color.setHex(0x88a8dc);
      key.intensity = 0.12;
      fill.intensity = 0.08;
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
    pbr.roadPlayerIntensity.value = pbrActive && isPool ? 1.0 : 0.0;

    const mirrorStencil = reflMode === 'mirror' && pbrActive && isSky;
    setStencil(pbr.road, mirrorStencil, 1);
    for (const occMat of [
      pbr.concrete, pbr.tunnel, pbr.tunnelStrip, pbr.metal, pbr.buildingNear, pbr.buildingMid, pbr.buildingFar,
      pbr.sign, pbr.lampHead, pbr.trafficTaillight, pbr.taillight,
      pbr.bayWater, pbr.landmarkSteel, pbr.landmarkGlow,
    ]) {
      setStencil(occMat, mirrorStencil, 0);
    }
    trafficRenderer.setState(pbrActive, mirrorStencil, true);
    if (playerRootRef) {
      applyOccluderStencil(playerRootRef, mirrorStencil);
      setPlayerBodyEnvMap(playerRootRef, iblOn ? nightIBL : null);
    }
    scene.environmentIntensity = iblPjuLevel;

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
      if (o.userData.isNeonSign || o.userData.isReflector) {
        o.visible = pbrActive && isSky;
      }
    });
    splineRoad.setMaterialState(pbrActive, isSky, mirrorStencil);
  }
  applyLightingState();

  let expPlayerStreakLen = 8;
  let tunnelBlend = 0;
  const streakQuat = new THREE.Quaternion();

  return {
    scene,
    mirrorScene,
    sliceGroup,
    splineGroup: splineRoad.group,
    trafficGroup: trafficRenderer.group,
    taillightMat: pbr.taillight,
    taillightIntensity: pbr.mirrorTaillightIntensity,
    brakeLightIntensity: pbr.brakeLightIntensity,
    updateLoop(z: number, x = 0, _dt = 0, _playerV = 0, timeSec = 0, camX = x, camZ = z - 6.2) {
      void _dt;
      void _playerV;
      const base = Math.floor(z / SLICE_LEN) * SLICE_LEN;
      chunk0.position.z = base;
      // Jendela cakupan selalu 2 potongan (1000 m). Perpindahan hanya saat potongan depan
      // berjarak >= SLICE_LEN - BACK_MARGIN = 470 m di depan (>= fog far 460 m) dan
      // potongan belakang tersisa >= BACK_MARGIN di belakang mobil (di luar pandangan kamera).
      chunk1.position.z = z - base < BACK_MARGIN ? base - SLICE_LEN : base + SLICE_LEN;
      let playerS = z;
      let playerD = x;
      if (splineEnabled) {
        splineRoad.update(x, z);
        const proj = splineRoad.project(x, z);
        playerS = proj.s;
        playerD = proj.d;
        const smp = proj.sample;
        const sx = smp.slope * smp.tx;
        const sz = smp.slope * smp.tz;
        pbr.roadPlane.value.set(sx, sz, smp.y - sx * smp.x - sz * smp.z, smp.y);
        bodyRoadY.value = smp.y;
        bodyRoadTx.value = smp.tx;
        bodyRoadTz.value = smp.tz;
        bodyRoadNx.value = smp.nx;
        bodyRoadNz.value = smp.nz;
      } else {
        pbr.roadPlane.value.set(0, 0, 0, 0);
        bodyRoadY.value = 0;
        bodyRoadTx.value = 0;
        bodyRoadTz.value = 1;
        bodyRoadNx.value = 1;
        bodyRoadNz.value = 0;
      }
      tunnelBlend = splineEnabled ? splineRoad.currentSpline.tunnelBlendAt(playerS) : 0;
      lastPlayerZ = z;
      pbr.tunnelBlend.value = tunnelBlend;
      const isSkyNow = lightingStage !== 'off';
      const fog = isSkyNow ? nightFog : neutralFog;
      const baseFogC = isSkyNow ? nightFogColor : neutralFogColor;
      const baseFog = isSkyNow ? NIGHT_FOG : NEUTRAL_FOG;
      fog.color.copy(baseFogC).lerp(tunnelFogColor, tunnelBlend);
      fog.near = baseFog.near + (TUNNEL_FOG.near - baseFog.near) * tunnelBlend;
      fog.far = baseFog.far + (TUNNEL_FOG.far - baseFog.far) * tunnelBlend;
      // Suasana dalam terowongan: redam ambient langit, kompensasi kolam lampu strip yang lebih terang.
      hemi.intensity = (isSkyNow ? 0.35 : 1.8) * (1 - 0.35 * tunnelBlend);
      key.intensity = (isSkyNow ? 0.12 : 2.0) * (1 - 0.65 * tunnelBlend);
      fill.intensity = (isSkyNow ? 0.08 : 0.9) * (1 - 0.6 * tunnelBlend);
      const isPoolNow = lightingStage === 'full';
      const poolBase = reflMode === 'off' ? 0.28 : 0.12;
      pbr.roadPoolIntensity.value = pbrActive && isPoolNow
        ? poolBase * (1 + 1.9 * tunnelBlend)
        : 0;
      trafficRenderer.update(currentTraffic, playerS, timeSec, camX, camZ, splineEnabled ? splineRoad.currentSpline : undefined);
      mirrorChunk0.position.z = chunk0.position.z;
      mirrorChunk1.position.z = chunk1.position.z;
      rollingLights.update(
        z,
        lightingStage === 'full',
        splineEnabled ? splineRoad.currentSpline : undefined,
        splineEnabled ? splineRoad.currentS : undefined,
        playerD,
        tunnelBlend,
      );
      // Fase modulo agar presisi tetap baik di s besar; playerS spline tidak terpengaruh floating origin.
      bodyPjuPhase.value = wrapPjuPhase(playerS);
      bodyPjuLateral.value = Math.abs(playerD - PJU_LIGHT_LATERAL);
      bodyPjuTunnel.value = tunnelBlend;
      bodyPjuStripStrength.value = lightingStage === 'full' ? 1 : 0;
      bodyRoadCarX.value = x;
      bodyRoadCarZ.value = z;
      bodyPlayerD.value = playerD;
      // IBL malam untuk material lain mengikuti terang-redup cahaya PJU di mobil
      const pjuDriven = lightingStage === 'full';
      const baseIblLevel = pjuDriven ? PJU_IBL_MIN + (1 - PJU_IBL_MIN) * rollingLights.level : 1;
      const nextIblLevel = baseIblLevel * (1 - 0.4 * tunnelBlend);
      if (Math.abs(nextIblLevel - iblPjuLevel) > 0.0005) {
        iblPjuLevel = nextIblLevel;
        scene.environmentIntensity = iblPjuLevel;
      }
    },
    updatePlayerMirror(x: number, z: number, psi: number, pitch: number, roll: number, camX = x, camZ = z - 6.2, dt = 1 / 60) {
      pbr.roadPlayerPos.value.set(x, 0, z);
      pbr.roadPlayerFwd.value.set(Math.sin(psi), Math.cos(psi));
      const proj = splineEnabled ? splineRoad.project(x, z) : null;
      const sample = proj ? proj.sample : null;
      const roadY = sample ? sample.y : 0;
      const slopeAlong = sample ? sample.slope * Math.cos(psi - sample.yaw) : 0;
      // Posisi pre-scale mirrorScene: permukaan jalan berada di roadY / MIRROR_STRETCH_Y.
      // Geometri cermin sudah dibalik di sumbu Y lokal, jadi frame mengikuti arah jalan;
      // slope dibagi MIRROR_STRETCH_Y agar kemiringan setelah scale.y = 0.55 tetap sama.
      mirrorPlayerCar.position.set(x, roadY / MIRROR_STRETCH_Y, z);
      mirrorPlayerCar.rotation.set(-Math.atan(slopeAlong / MIRROR_STRETCH_Y), psi, 0);
      mirrorPlayerBody.rotation.set(-pitch, 0, -roll);
      // POV samping: refleksi sisi jauh memudar dan sisi dekat menipis/bergeser halus.
      const sideTarget = mirrorSideTarget(camX - x, camZ - z, psi);
      mirrorSideBlend = smoothMirrorSide(mirrorSideBlend, sideTarget, dt);
      const sideState = mirrorSideTransform(mirrorSideBlend);
      const quadState = mirrorSideQuad(mirrorSideBlend);
      const sn = Math.sin(psi);
      const cs = Math.cos(psi);
      const lz = -1.84;
      for (const s of mirrorPlayerStreaks) {
        const lampOn = s.lx > 0 ? playerLampRL.value > 0.5 : playerLampRR.value > 0.5;
        const isNear = (s.lx < 0 ? -1 : 1) === sideState.nearSign;
        const widthScale = isNear ? sideState.widthScale : sideState.widthScale * sideState.farKeep;
        const shiftX = isNear ? sideState.shiftX : 0;
        const localX = s.lx + shiftX;
        const sx = x + localX * cs + lz * sn;
        const sz = z - localX * sn + lz * cs;
        const sProj = splineEnabled ? splineRoad.project(sx, sz) : null;
        const ss = sProj ? sProj.sample : null;
        const sY = ss ? ss.y : 0;
        const dxCam = camX - sx;
        const dzCam = camZ - sz;
        const distCam = Math.hypot(dxCam, dzCam);
        const effLen = Math.min(expPlayerStreakLen, Math.max(0.5, distCam - 0.35)) * sideState.lengthScale;
        setRoadSurfaceQuaternion(
          streakQuat,
          ss ? ss.tx : 0,
          ss ? ss.tz : 1,
          ss ? ss.nx : 1,
          ss ? ss.nz : 0,
          ss ? ss.slope / MIRROR_STRETCH_Y : 0,
          dxCam,
          dzCam,
        );
        s.mesh.position.set(sx, (sY - 0.02) / MIRROR_STRETCH_Y, sz);
        s.mesh.quaternion.copy(streakQuat);
        s.mesh.scale.set(Math.max(0.0001, widthScale), 1, effLen);
        s.mesh.visible = lampOn && expPlayerStreakOn && widthScale > 0.002;
      }
      for (const q of mirrorPlayerQuads) {
        const lampOn = q.lx > 0 ? playerLampRL.value > 0.5 : playerLampRR.value > 0.5;
        const isNear = (q.lx < 0 ? -1 : 1) === quadState.nearSign;
        const widthScale = isNear ? quadState.widthScale : quadState.widthScale * quadState.farKeep;
        q.mesh.position.x = q.lx + (isNear ? quadState.shiftX : 0);
        q.mesh.scale.set(Math.max(0.0001, widthScale), -2.2, 1);
        q.mesh.visible = lampOn && !expPlayerStreakOn && widthScale > 0.002;
      }
      return sideState;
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
      if (playerModel) applyClayOverride(playerModel, !usePbr);
      applyLightingState();
    },
    updateLampStreaks(cam: THREE.Vector3) {
      const show = splineEnabled && pbrActive && lightingStage !== 'off' && reflMode !== 'off' && splineRoad.group.visible;
      lampStreaks.mesh.visible = show;
      if (show) lampStreaks.update(splineRoad.currentSpline, splineRoad.currentS, cam);
    },
    updateLampHalos(cam: THREE.Vector3) {
      const show = pbrActive && lightingStage !== 'off'
        && (splineEnabled ? splineRoad.group.visible : sliceGroup.visible);
      lampHalos.mesh.visible = show;
      if (show) {
        if (splineEnabled) lampHalos.updateSpline(splineRoad.currentSpline, splineRoad.currentS, cam);
        else lampHalos.updateStraight(lastPlayerZ, cam);
      }
    },
    setReflectionMode(mode: ReflectionMode) {
      reflMode = mode;
      applyLightingState();
    },
    setSplineRoad(enabled: boolean, seed: number, straightOnly: boolean, startS = 0, random = false) {
      splineEnabled = enabled;
      pbr.isSplineRoad.value = enabled ? 1.0 : 0.0;
      if (
        seed !== splineSeed ||
        straightOnly !== splineStraight ||
        startS !== splineStartS ||
        random !== splineRandom
      ) {
        splineSeed = seed;
        splineStraight = straightOnly;
        splineStartS = startS;
        splineRandom = random;
        curOriginX = 0;
        curOriginZ = 0;
        pbr.worldOriginWin.value = 0;
        pbr.worldOriginNoise.value.set(0, 0);
        pbr.worldOriginPuddleNoise.value.set(0, 0);
        splineRoad.rebuild(seed, straightOnly, startS, random ? 'random' : 'fixed');
        trafficRenderer.update([], 0, 0, 0, 0, splineEnabled ? splineRoad.currentSpline : undefined);
      }
      sliceGroup.visible = !enabled;
      splineRoad.group.visible = enabled;
      mirrorChunk0.visible = !enabled;
      mirrorChunk1.visible = !enabled;
      splineRoad.mirrorGroup.visible = enabled;
    },
    setTrafficCars(cars: readonly TrafficCar[]) {
      currentTraffic = cars;
    },
    getStreetLights(): readonly THREE.PointLight[] {
      return rollingLights.lights;
    },
    getDynamicShadowTarget(
      x: number,
      y: number,
      z: number,
      psi: number,
      trafficHeadlightsOn: boolean,
      lightingEnabled: boolean,
    ): DynamicShadowState {
      const spline = splineEnabled ? splineRoad.currentSpline : undefined;
      const npcs: ShadowNpcSource[] = [];
      if (trafficHeadlightsOn) {
        for (const c of currentTraffic) {
          const sp = spline ? spline.sampleAt(Math.max(0, c.s)) : null;
          const yawFlat = c.dir === 1 ? 0 : Math.PI;
          const wx = sp ? sp.x + c.d * sp.nx : c.d;
          const wz = sp ? sp.z + c.d * sp.nz : c.s;
          const yaw = (sp ? sp.yaw + (c.dir === 1 ? 0 : Math.PI) : yawFlat)
            + (c.wrecked ? c.wreckYaw : 0);
          npcs.push({ x: wx, z: wz, yaw });
        }
      }
      return computeDynamicShadowTarget(
        x,
        y,
        z,
        psi,
        rollingLights.lights.map((l) => ({ x: l.position.x, y: l.position.y, z: l.position.z, intensity: l.intensity })),
        npcs,
        trafficHeadlightsOn,
        lightingEnabled,
      );
    },
    getTrafficSpraySources(out: TrafficSpraySource[]): void {
      out.length = 0;
      const spline = splineEnabled ? splineRoad.currentSpline : undefined;
      for (const c of currentTraffic) {
        const speed = Math.abs(c.v);
        if (speed < 4) continue;
        let x: number;
        let y: number;
        let z: number;
        let fx: number;
        let fz: number;
        if (spline) {
          const sp = spline.sampleAt(Math.max(0, c.s));
          x = sp.x + c.d * sp.nx;
          y = sp.y;
          z = sp.z + c.d * sp.nz;
          fx = sp.tx * c.dir;
          fz = sp.tz * c.dir;
        } else {
          x = c.d;
          y = 0;
          z = c.s;
          fx = 0;
          fz = c.dir === 1 ? 1 : -1;
        }
        out.push({ id: c.id, x, y, z, fx, fz, speed });
      }
    },
    setExpStreak(enabled: boolean, lengthM: number, intensity: number) {
      expPlayerStreakLen = lengthM;
      expPlayerStreakOn = enabled;
      for (const s of mirrorPlayerStreaks) {
        s.mesh.visible = enabled;
        s.mesh.scale.z = lengthM;
      }
      for (const q of mirrorPlayerQuads) q.mesh.visible = !enabled;
      pbr.expStreakIntensity.value = intensity;
      trafficRenderer.setExpStreak(enabled, lengthM);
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
      pbr.worldOriginPuddleNoise.value.set(
        ((originX * PUDDLE_SCALE) % 1 + 1) % 1,
        ((originZ * PUDDLE_SCALE) % 1 + 1) % 1,
      );
      splineRoad.setOrigin(originX, originZ);
    },
    projectSpline(x: number, z: number) {
      return splineEnabled ? splineRoad.project(x, z) : null;
    },
    setBraking(braking: boolean) {
      const val = braking ? 6.2 : 2.2;
      pbr.taillight.emissiveIntensity = val;
      pbr.mirrorTaillightIntensity.value = val;
      pbr.brakeLightIntensity.value = braking ? 7.5 : 0.0;
    },
    setStreetLightIntensity(val: number) {
      rollingLights.maxIntensity = val;
    },
    setTrafficHeadlightsEnabled(enabled: boolean) {
      trafficHeadlightIntensity.value = enabled ? 1 : 0;
      trafficRenderer.setHeadlightsEnabled(enabled);
    },
    setMirrorDepthMask(maskNode: THREE.Node<'float'>) {
      pbr.setMirrorDepthMask(maskNode);
    },
    setMirrorDepthOcclusion(enabled: boolean) {
      pbr.mirrorDepthOcclusion.value = enabled ? 1.0 : 0.0;
    },
    getTunnelBlend() {
      return tunnelBlend;
    },
  };
}
