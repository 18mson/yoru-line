import * as THREE from 'three/webgpu';
import { reflector } from 'three/tsl';
import { loadCar } from '../assets/loader';
import { MANIFEST, type AssetId } from '../assets/manifest';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';
import { createContactShadowMesh } from './contactShadow';
import { createNightBackgroundNode, createNightIBL, RollingStreetLights } from './lighting34';
import { createPbrMaterials, upgradeCarMaterials, type PbrMaterialSet } from './materials33';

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

function addInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  clay: THREE.Material,
  pbr: THREE.Material,
  usePbr: boolean,
  transforms: { x: number; y: number; z: number; sx?: number; sy?: number; sz?: number; ry?: number }[],
): void {
  if (transforms.length === 0) return;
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
}

/** Layer render khusus jalan/marka/contact shadow agar dilewati oleh pass refleksi planar. */
export const ROAD_ONLY_LAYER = 2;

/** Bangun satu potongan jalan tol 500 m (z = 0..500) beserta pembatas, lampu, gantry, dan gedung. */
function buildSliceChunk(pbr: PbrMaterialSet, usePbr: boolean, usePlanarRefl: boolean): THREE.Group {
  const g = new THREE.Group();
  const rnd = mulberry32(2026);
  const deckW = OUTER_BARRIER_X * 2 + 1.4; // 28.05 m

  // 1. Dek jalan layang (layer 2 -> dilewati pass refleksi)
  const deck = tagMat(
    new THREE.Mesh(new THREE.BoxGeometry(deckW, HIGHWAY.deckThickness, SLICE_LEN), CLAY_MATERIALS.road),
    CLAY_MATERIALS.road,
    usePlanarRefl ? pbr.roadRefl : pbr.road,
    usePbr,
  );
  deck.position.set(0, -HIGHWAY.deckThickness / 2, SLICE_LEN / 2);
  deck.layers.set(ROAD_ONLY_LAYER);
  deck.userData.isRoadDeck = true;
  g.add(deck);

  // Sambungan ekspansi jembatan tiap 25 m (tipis, layer 2)
  const joints: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) joints.push({ x: 0, y: 0.006, z });
  addInstanced(g, new THREE.BoxGeometry(OUTER_BARRIER_X * 2, 0.01, 0.11), CLAY_MATERIALS.concrete, pbr.joint, usePbr, joints);
  g.children[g.children.length - 1].layers.set(ROAD_ONLY_LAYER);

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
    line.layers.set(ROAD_ONLY_LAYER);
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
  g.children[g.children.length - 1].layers.set(ROAD_ONLY_LAYER);

  // Pilar beton di bawah dek tiap 25 m (layer 2)
  const piers: { x: number; y: number; z: number }[] = [];
  for (let z = 12.5; z < SLICE_LEN; z += 25) {
    piers.push({ x: 6.5, y: -HIGHWAY.deckThickness - 9, z });
    piers.push({ x: -6.5, y: -HIGHWAY.deckThickness - 9, z });
  }
  addInstanced(g, new THREE.BoxGeometry(2.2, 18, 2.2), CLAY_MATERIALS.concrete, pbr.concrete, usePbr, piers);
  g.children[g.children.length - 1].layers.set(ROAD_ONLY_LAYER);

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

  // 7. Gedung kota 3 lapis jarak (material dipakai bersama antar seluruh gedung tiap lapis)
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
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingNear, pbr.buildingNear, usePbr, nearB);
  g.children[g.children.length - 1].userData.isBuilding = true;
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingMid, pbr.buildingMid, usePbr, midB);
  g.children[g.children.length - 1].userData.isBuilding = true;
  addInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, pbr.buildingFar, usePbr, farB);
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

export type ReflectionMode = 'off' | 'planar' | 'analytic';

export interface Slice31World {
  scene: THREE.Scene;
  sliceGroup: THREE.Group;
  trafficGroup: THREE.Group;
  taillightMat: THREE.MeshStandardMaterial;
  reflRawNode: THREE.TextureNode;
  reflBlurredNode: THREE.TextureNode | null;
  updateLoop: (z: number) => void;
  setMaterialsEnabled: (usePbr: boolean, playerModel?: THREE.Object3D | null) => void;
  setLightingEnabled: (enabled: boolean) => void;
  setLightingStage: (stage: 'off' | 'sky' | 'pool' | 'full') => void;
  setBenchOverrides: (opts: { ibl: boolean; pt: boolean; fog: boolean } | null) => void;
  setReflectionMode: (mode: ReflectionMode) => void;
  setReflectionDebug: (opts: { noNormal: boolean; constRough: boolean; noWindows: boolean }) => void;
  setContactShadowVisible: (visible: boolean) => void;
  setBraking: (braking: boolean) => void;
}

export function buildSlice31World(
  renderer: THREE.WebGPURenderer,
  camera: THREE.PerspectiveCamera,
  initialUsePbr = true,
  initialUseLighting = true,
  initialReflMode: ReflectionMode = 'planar',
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

  // Reflektor planar bidang datar Y=0 (Opsi B): resolusi 0.3x, tanpa bounces; blur diurus GaussianBlurNode
  const refl = reflector({ resolutionScale: 0.3, bounces: false, generateMipmaps: false });
  refl.target.rotation.x = -Math.PI / 2;
  scene.add(refl.target);
  const vCam = refl.reflector.getVirtualCamera(camera);
  vCam.layers.disable(ROAD_ONLY_LAYER);

  const pbr = createPbrMaterials(refl);
  let pbrActive = initialUsePbr;
  let lightingStage: 'off' | 'sky' | 'pool' | 'full' = initialUseLighting ? 'full' : 'off';
  let reflMode: ReflectionMode = initialReflMode;
  let reflNoWindows = true;
  let benchOv: { ibl: boolean; pt: boolean; fog: boolean } | null = null;

  const sliceGroup = new THREE.Group();
  const chunk0 = buildSliceChunk(pbr, pbrActive, reflMode === 'planar');
  const chunk1 = buildSliceChunk(pbr, pbrActive, reflMode === 'planar');
  sliceGroup.add(chunk0, chunk1);
  scene.add(sliceGroup);

  // Mask jendela ditetapkan per gedung tepat sebelum gedung digambar, bukan di level scene:
  // pass refleksi berjalan di tengah pass utama, jadi callback scene-level akan bocor ke objek sesudahnya.
  sliceGroup.traverse((o) => {
    if (!o.userData.isBuilding) return;
    o.onBeforeRender = (_r, _s, cam) => {
      const inRefl = cam === vCam;
      pbr.isReflPass.value = inRefl ? 1.0 : 0.0;
      pbr.winReflMask.value = inRefl && reflNoWindows ? 0.0 : 1.0;
    };
  });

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

  const loadedTraffic: THREE.Object3D[] = [];
  for (const s of samples) {
    const [w, , l] = MANIFEST[s.id].size;
    const shd = createContactShadowMesh(w, l);
    shd.userData.isContactShadow = true;
    shd.layers.set(ROAD_ONLY_LAYER);
    shd.position.set(s.x, shd.position.y, s.z);
    shd.rotation.y = s.ry;
    shadowGroup.add(shd);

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
      trafficGroup.add(loaded.root);
      loadedTraffic.push(loaded.root);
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
    sliceGroup.traverse((o) => {
      if (o.userData.isRoadDeck) {
        const m = o as THREE.Mesh;
        const pbrRoad = reflMode === 'planar' && isSky ? pbr.roadRefl : pbr.road;
        m.userData.matPair = { clay: CLAY_MATERIALS.road, pbr: pbrRoad };
        m.material = pbrActive ? pbrRoad : CLAY_MATERIALS.road;
      }
      if (o.userData.isLampHead) {
        (o as THREE.Mesh).material = pbrActive
          ? (isSky ? pbr.lampHead : pbr.metal)
          : CLAY_MATERIALS.metal;
      }
    });
  }
  applyLightingState();

  return {
    scene,
    sliceGroup,
    trafficGroup,
    taillightMat: pbr.taillight,
    reflRawNode: refl,
    reflBlurredNode: pbr.reflBlurredNode,
    updateLoop(z: number) {
      const base = Math.floor(z / SLICE_LEN) * SLICE_LEN;
      chunk0.position.z = base;
      chunk1.position.z = z - base < SLICE_LEN / 2 ? base - SLICE_LEN : base + SLICE_LEN;
      trafficGroup.position.z = base;
      rollingLights.update(z, lightingStage === 'full' && (!benchOv || benchOv.pt));
    },
    setMaterialsEnabled(usePbr: boolean, playerModel?: THREE.Object3D | null) {
      pbrActive = usePbr;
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
    setReflectionDebug(opts: { noNormal: boolean; constRough: boolean; noWindows: boolean }) {
      pbr.reflNormDistort.value = opts.noNormal ? 0.0 : 1.0;
      pbr.reflConstRough.value = opts.constRough ? 1.0 : 0.0;
      reflNoWindows = opts.noWindows;
    },
    setContactShadowVisible(visible: boolean) {
      shadowGroup.visible = visible;
    },
    setBraking(braking: boolean) {
      pbr.taillight.emissiveIntensity = braking ? 4.5 : 1.4;
    },
  };
}
