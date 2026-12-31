import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';
import {
  CHUNK_LEN,
  RoadSpline,
  TUNNEL_ARCH_RISE,
  TUNNEL_HALF_WIDTH,
  TUNNEL_LIGHT_LATERAL,
  TUNNEL_WALL_HEIGHT,
  tunnelCeilingHeight,
  type SplineSample,
} from '../road/spline';
import type { PbrMaterialSet } from './materials33';
import { MIRROR_STRETCH_Y } from './materials33';
import { CLAY_MATERIALS } from './slice31';
import { ROAD_MASK_LAYER } from './pipeline';
import { PJU_ARM_LENGTH, PJU_ARM_Y, PJU_HEAD_LATERAL, PJU_HEAD_Y, PJU_POLE_HEIGHT, pjuFirstIndexAtOrAfter, pjuPosS } from './pjuConfig';
import { buildNeonSigns, type NeonSignItem } from './neonSigns';

const EXTRUDE_STEPS = 50; // 5 m per segmen di dalam chunk 250 m
const TUNNEL_ARCH_SEGS = 10;
const TUNNEL_PORTAL_THICK = 0.9;
const TUNNEL_LIGHT_HALF_W = 0.18;

const TUNNEL_PROFILE: { d: number; y: number }[] = (() => {
  const pts: { d: number; y: number }[] = [];
  pts.push({ d: TUNNEL_HALF_WIDTH, y: -0.1 });
  pts.push({ d: TUNNEL_HALF_WIDTH, y: TUNNEL_WALL_HEIGHT });
  for (let k = 1; k < TUNNEL_ARCH_SEGS; k++) {
    const a = (k / TUNNEL_ARCH_SEGS) * Math.PI;
    pts.push({
      d: TUNNEL_HALF_WIDTH * Math.cos(a),
      y: TUNNEL_WALL_HEIGHT + TUNNEL_ARCH_RISE * Math.sin(a),
    });
  }
  pts.push({ d: -TUNNEL_HALF_WIDTH, y: TUNNEL_WALL_HEIGHT });
  pts.push({ d: -TUNNEL_HALF_WIDTH, y: -0.1 });
  return pts;
})();

const TUNNEL_PROFILE_OUTER: { d: number; y: number }[] = (() => {
  const src = TUNNEL_PROFILE;
  return src.map((p, i) => {
    const a = src[Math.max(0, i - 1)];
    const b = src[Math.min(src.length - 1, i + 1)];
    const tx = b.d - a.d;
    const ty = b.y - a.y;
    const len = Math.hypot(tx, ty) || 1;
    return { d: p.d + (ty / len) * TUNNEL_PORTAL_THICK, y: p.y + (-tx / len) * TUNNEL_PORTAL_THICK };
  });
})();

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ProfileRect {
  dMin: number;
  dMax: number;
  yMin: number;
  yMax: number;
}

/**
 * Ekstrusi satu atau lebih penampang persegi panjang (dalam frame lokal spline d, y)
 * di sepanjang sampel kurva s0..s1 menjadi satu BufferGeometry kontinu (0 celah antar chunk).
 */
function buildExtrudedBoxes(
  samples: SplineSample[],
  rects: ProfileRect[],
  uvScaleX = 1,
  uvScaleS = 1,
  yMap?: (sp: SplineSample, localY: number) => number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (const r of rects) {
    const baseVertexOffset = pos.length / 3;
    const w = r.dMax - r.dMin;
    const h = r.yMax - r.yMin;
    // 4 sisi memanjang: atas (+Y), kiri (+N), kanan (-N) -> 6 vertex per step (flat normals per sisi)
    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i];
      const uS = sp.s * uvScaleS;
      const xL = sp.x + r.dMax * sp.nx;
      const zL = sp.z + r.dMax * sp.nz;
      const xR = sp.x + r.dMin * sp.nx;
      const zR = sp.z + r.dMin * sp.nz;
      const yTop = yMap ? yMap(sp, r.yMax) : sp.y + r.yMax;
      const yBot = yMap ? yMap(sp, r.yMin) : sp.y + r.yMin;
      // Normal atas miring mengikuti gradien jalan: normalize(T3D × N)
      const inv = 1 / Math.hypot(1, sp.slope);
      const upX = sp.slope * sp.nz * inv;
      const upY = inv;
      const upZ = -sp.slope * sp.nx * inv;

      // 0,1: atas (L, R)
      pos.push(xL, yTop, zL, xR, yTop, zR);
      norm.push(upX, upY, upZ, upX, upY, upZ);
      uvs.push(w * uvScaleX, uS, 0, uS);

      // 2,3: sisi kiri (+N: top, bot)
      pos.push(xL, yTop, zL, xL, yBot, zL);
      norm.push(sp.nx, 0, sp.nz, sp.nx, 0, sp.nz);
      uvs.push(h * uvScaleX, uS, 0, uS);

      // 4,5: sisi kanan (-N: bot, top)
      pos.push(xR, yBot, zR, xR, yTop, zR);
      norm.push(-sp.nx, 0, -sp.nz, -sp.nx, 0, -sp.nz);
      uvs.push(0, uS, h * uvScaleX, uS);
    }

    for (let i = 0; i < samples.length - 1; i++) {
      const a = baseVertexOffset + i * 6;
      const b = a + 6;
      // atas: (a+0, a+1, b+1, b+0) — menghadap +Y
      idx.push(a, a + 1, b + 1, a, b + 1, b);
      // sisi kiri: (a+2, b+2, b+3, a+3)
      idx.push(a + 2, b + 2, b + 3, a + 2, b + 3, a + 3);
      // sisi kanan: (a+4, b+4, b+5, a+5)
      idx.push(a + 4, b + 4, b + 5, a + 4, b + 5, a + 5);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Cangkang terowongan: dinding vertikal + atap lengkung + ring mulut portal (satu mesh). */
function buildTunnelShell(samples: SplineSample[]): THREE.BufferGeometry {
  const P = TUNNEL_PROFILE.length;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const sp = samples[i];
    for (let j = 0; j < P; j++) {
      const q = TUNNEL_PROFILE[j];
      pos.push(sp.x + q.d * sp.nx, sp.y + q.y, sp.z + q.d * sp.nz);
      uvs.push(q.d * 0.25, sp.s * 0.25);
    }
  }
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = 0; j < P - 1; j++) {
      const a = i * P + j;
      const b = (i + 1) * P + j;
      const c = a + 1;
      const d = b + 1;
      idx.push(a, b, c, c, b, d);
    }
  }
  // Ring portal tebal di kedua ujung agar mulut terowongan tidak tampak setipis kertas.
  for (const i of [0, samples.length - 1]) {
    const sp = samples[i];
    const base = pos.length / 3;
    for (let j = 0; j < P; j++) {
      const qi = TUNNEL_PROFILE[j];
      const qo = TUNNEL_PROFILE_OUTER[j];
      pos.push(sp.x + qi.d * sp.nx, sp.y + qi.y, sp.z + qi.d * sp.nz);
      uvs.push(qi.d * 0.25, sp.s * 0.25);
      pos.push(sp.x + qo.d * sp.nx, sp.y + qo.y, sp.z + qo.d * sp.nz);
      uvs.push(qo.d * 0.25, sp.s * 0.25);
    }
    for (let j = 0; j < P - 1; j++) {
      const a = base + j * 2;
      const b = a + 1;
      const c = a + 2;
      const d = b + 2;
      idx.push(a, b, c, c, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Dua strip lampu LED memanjang di atap terowongan (satu mesh emissive, 2 segitiga per sampel). */
function buildTunnelLightStrips(samples: SplineSample[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const dc = side * TUNNEL_LIGHT_LATERAL;
    const base = pos.length / 3;
    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i];
      for (const sgn of [1, -1]) {
        const d = dc + sgn * TUNNEL_LIGHT_HALF_W;
        const yy = sp.y + tunnelCeilingHeight(d) - 0.09;
        pos.push(sp.x + d * sp.nx, yy, sp.z + d * sp.nz);
        uvs.push(sgn < 0 ? 0 : 1, sp.s * 0.2);
      }
    }
    for (let i = 0; i < samples.length - 1; i++) {
      const a = base + i * 2;
      const b = a + 2;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Ekstrusi strip datar (marka jalan) di sepanjang sampel kurva sA..sB. */
function appendFlatStrip(
  samples: SplineSample[],
  dMin: number,
  dMax: number,
  y: number,
  pos: number[],
  norm: number[],
  uvs: number[],
  idx: number[],
): void {
  const base = pos.length / 3;
  for (let i = 0; i < samples.length; i++) {
    const sp = samples[i];
    const xL = sp.x + dMax * sp.nx;
    const zL = sp.z + dMax * sp.nz;
    const xR = sp.x + dMin * sp.nx;
    const zR = sp.z + dMin * sp.nz;
    const inv = 1 / Math.hypot(1, sp.slope);
    const upX = sp.slope * sp.nz * inv;
    const upY = inv;
    const upZ = -sp.slope * sp.nx * inv;
    const yW = sp.y + y;
    pos.push(xL, yW, zL, xR, yW, zR);
    norm.push(upX, upY, upZ, upX, upY, upZ);
    uvs.push(1, sp.s * 0.25, 0, sp.s * 0.25);
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = base + i * 2;
    const b = a + 2;
    idx.push(a, a + 1, b + 1, a, b + 1, b);
  }
}

function addSplineInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  clay: THREE.Material,
  pbr: THREE.Material,
  usePbr: boolean,
  transforms: { x: number; y: number; z: number; yaw: number; sx?: number; sy?: number; sz?: number }[],
): THREE.InstancedMesh | null {
  if (transforms.length === 0) return null;
  const m = new THREE.InstancedMesh(geo, usePbr ? pbr : clay, transforms.length);
  m.userData.matPair = { clay, pbr };
  const d = new THREE.Object3D();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    d.position.set(t.x, t.y, t.z);
    d.rotation.set(0, t.yaw, 0);
    d.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    d.updateMatrix();
    m.setMatrixAt(i, d.matrix);
  }
  parent.add(m);
  return m;
}

interface SplineTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

/** Gabungkan beberapa geometry + transform menjadi satu BufferGeometry (satu draw call per material). */
function mergeSplineParts(parts: { geo: THREE.BufferGeometry; transforms: SplineTransform[] }[]): THREE.BufferGeometry {
  const list: THREE.BufferGeometry[] = [];
  const d = new THREE.Object3D();
  for (const part of parts) {
    for (const t of part.transforms) {
      d.position.set(t.x, t.y, t.z);
      d.rotation.set(0, t.yaw, 0);
      d.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
      d.updateMatrix();
      const g = part.geo.clone();
      g.applyMatrix4(d.matrix);
      list.push(g);
    }
    part.geo.dispose();
  }
  const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
  if (merged && list.length > 1) {
    for (const g of list) g.dispose();
  }
  if (!merged) throw new Error('mergeSplineParts: mergeGeometries gagal');
  merged.computeBoundingSphere();
  return merged;
}

function disposeGroupGeometries(group: THREE.Group): void {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) m.geometry.dispose();
  });
}

function buildSplineChunkGroup(
  spline: RoadSpline,
  chunkIdx: number,
  pbr: PbrMaterialSet,
  usePbr: boolean,
  isNight: boolean,
  mirrorStencil: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const s0 = chunkIdx * CHUNK_LEN;
  const s1 = s0 + CHUNK_LEN;
  const isTunnel = spline.segments[chunkIdx]?.tunnel ?? false;
  const ds = CHUNK_LEN / EXTRUDE_STEPS;
  const samples: SplineSample[] = [];
  for (let i = 0; i <= EXTRUDE_STEPS; i++) {
    samples.push(spline.sampleAt(s0 + i * ds));
  }

  // 1. Dek jalan (1 draw call); uv.x = 0..1 melintangi deckW, uv.y = s/500 agar tiling & kolam cahaya pas
  const deckW = OUTER_BARRIER_X * 2 + 1.4;
  const deckGeo = buildExtrudedBoxes(
    samples,
    [{ dMin: -deckW / 2, dMax: deckW / 2, yMin: -HIGHWAY.deckThickness, yMax: 0 }],
    1 / deckW,
    1 / HIGHWAY.sliceLen,
  );
  const deck = new THREE.Mesh(deckGeo, usePbr ? pbr.road : CLAY_MATERIALS.road);
  deck.userData.matPair = { clay: CLAY_MATERIALS.road, pbr: pbr.road };
  deck.userData.isRoadDeck = true;
  deck.layers.enable(ROAD_MASK_LAYER);
  deck.renderOrder = mirrorStencil ? -1 : 0;
  g.add(deck);

  if (isTunnel) {
    const shell = new THREE.Mesh(buildTunnelShell(samples), usePbr ? pbr.tunnel : CLAY_MATERIALS.tunnel);
    shell.userData.matPair = { clay: CLAY_MATERIALS.tunnel, pbr: pbr.tunnel };
    shell.userData.isTunnelShell = true;
    g.add(shell);
    const strip = new THREE.Mesh(
      buildTunnelLightStrips(samples),
      usePbr ? (isNight ? pbr.tunnelStrip : pbr.metal) : CLAY_MATERIALS.tunnelStrip,
    );
    strip.userData.matPair = { clay: CLAY_MATERIALS.tunnelStrip, pbr: pbr.tunnelStrip };
    strip.userData.isTunnelStrip = true;
    g.add(strip);
  }

  // 2. Marka lajur: tepi solid + garis putus-putus mengikuti kurva (1 draw call)
  const mPos: number[] = [];
  const mNorm: number[] = [];
  const mUv: number[] = [];
  const mIdx: number[] = [];
  const edgeD = [
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder,
    OUTER_BARRIER_X - HIGHWAY.outerShoulder,
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder),
    -(OUTER_BARRIER_X - HIGHWAY.outerShoulder),
  ];
  for (const d of edgeD) {
    appendFlatStrip(samples, d - 0.08, d + 0.08, 0.015, mPos, mNorm, mUv, mIdx);
  }
  const dashD = [
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth,
    HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth * 2,
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth),
    -(HIGHWAY.medianHalfW + HIGHWAY.innerShoulder + HIGHWAY.laneWidth * 2),
  ];
  for (let s = s0 + 3; s < s1 - 1; s += 10) {
    const a = spline.sampleAt(s);
    const b = spline.sampleAt(Math.min(s1, s + 4));
    for (const d of dashD) {
      appendFlatStrip([a, b], d - 0.07, d + 0.07, 0.015, mPos, mNorm, mUv, mIdx);
    }
  }
  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  markGeo.setAttribute('normal', new THREE.Float32BufferAttribute(mNorm, 3));
  markGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mUv, 2));
  markGeo.setIndex(mIdx);
  markGeo.computeBoundingSphere();
  const markMesh = new THREE.Mesh(markGeo, usePbr ? pbr.marking : CLAY_MATERIALS.marking);
  markMesh.userData.matPair = { clay: CLAY_MATERIALS.marking, pbr: pbr.marking };
  g.add(markMesh);

  // 3. Sambungan ekspansi (instanced) & pilar bawah dek
  const joints: SplineTransform[] = [];
  const piers: SplineTransform[] = [];
  for (let s = s0 + 12.5; s < s1; s += 25) {
    const sp = spline.sampleAt(s);
    joints.push({ x: sp.x, y: sp.y + 0.006, z: sp.z, yaw: sp.yaw });
    piers.push(
      { x: sp.x + 6.5 * sp.nx, y: sp.y - HIGHWAY.deckThickness - 9, z: sp.z + 6.5 * sp.nz, yaw: sp.yaw },
      { x: sp.x - 6.5 * sp.nx, y: sp.y - HIGHWAY.deckThickness - 9, z: sp.z - 6.5 * sp.nz, yaw: sp.yaw },
    );
  }
  addSplineInstanced(g, new THREE.BoxGeometry(OUTER_BARRIER_X * 2, 0.01, 0.11), CLAY_MATERIALS.concrete, pbr.joint, usePbr, joints);

  // 4. Pembatas tengah, peredam suara, & pilar (satu mesh beton per chunk)
  const concreteRects: ProfileRect[] = [
    { dMin: -HIGHWAY.medianHalfW, dMax: HIGHWAY.medianHalfW, yMin: 0, yMax: 0.25 },
    { dMin: -0.14, dMax: 0.14, yMin: 0.25, yMax: HIGHWAY.medianH },
  ];
  const hasSoundWall = !isTunnel && chunkIdx % 2 === 1;
  if (hasSoundWall) {
    concreteRects.push(
      { dMin: OUTER_BARRIER_X + 0.07, dMax: OUTER_BARRIER_X + 0.25, yMin: 0, yMax: HIGHWAY.soundBarrierH },
      { dMin: -(OUTER_BARRIER_X + 0.25), dMax: -(OUTER_BARRIER_X + 0.07), yMin: 0, yMax: HIGHWAY.soundBarrierH },
    );
  }
  const concreteMesh = new THREE.Mesh(
    mergeSplineParts([
      { geo: buildExtrudedBoxes(samples, concreteRects, 0.2, 0.1), transforms: [{ x: 0, y: 0, z: 0, yaw: 0 }] },
      { geo: new THREE.BoxGeometry(2.2, 18, 2.2), transforms: piers },
    ]),
    usePbr ? pbr.concrete : CLAY_MATERIALS.concrete,
  );
  concreteMesh.userData.matPair = { clay: CLAY_MATERIALS.concrete, pbr: pbr.concrete };
  g.add(concreteMesh);

  // 5-7. Semua elemen logam (guardrail/tiang, tiang+arm lampu, gantry) digabung jadi satu mesh per chunk
  const metalParts: { geo: THREE.BufferGeometry; transforms: SplineTransform[] }[] = [];
  const metalPosts: SplineTransform[] = [];
  if (!hasSoundWall) {
    metalParts.push({
      geo: buildExtrudedBoxes(samples, [
        { dMin: OUTER_BARRIER_X, dMax: OUTER_BARRIER_X + 0.14, yMin: 0.44, yMax: 0.72 },
        { dMin: -(OUTER_BARRIER_X + 0.14), dMax: -OUTER_BARRIER_X, yMin: 0.44, yMax: 0.72 },
      ], 0.2, 0.1),
      transforms: [{ x: 0, y: 0, z: 0, yaw: 0 }],
    });
    for (let s = s0 + 1.25; s < s1; s += 2.5) {
      const sp = spline.sampleAt(s);
      for (const side of [1, -1]) {
        const d = side * (OUTER_BARRIER_X + 0.12);
        metalPosts.push({ x: sp.x + d * sp.nx, y: sp.y + HIGHWAY.guardrailH / 2, z: sp.z + d * sp.nz, yaw: sp.yaw, sy: HIGHWAY.guardrailH });
      }
    }
  } else {
    for (let s = s0; s < s1; s += 5) {
      const sp = spline.sampleAt(s);
      for (const side of [1, -1]) {
        const d = side * (OUTER_BARRIER_X + 0.28);
        metalPosts.push({ x: sp.x + d * sp.nx, y: sp.y + HIGHWAY.soundBarrierH / 2, z: sp.z + d * sp.nz, yaw: sp.yaw, sy: HIGHWAY.soundBarrierH + 0.1 });
      }
    }
  }
  metalParts.push({ geo: new THREE.BoxGeometry(0.14, 1, 0.18), transforms: metalPosts });

  // 6. Lampu jalan di median tiap 35 m (tidak ada di dalam terowongan; pakai strip atap)
  const lampPoles: SplineTransform[] = [];
  const lampArms: SplineTransform[] = [];
  const lampHeads: SplineTransform[] = [];
  if (!isTunnel) {
    // Kisi global agar jarak antar chunk tetap 35 m (250 m tidak habis dibagi 35).
    for (let k = pjuFirstIndexAtOrAfter(s0), s = pjuPosS(k); s < s1; k++, s = pjuPosS(k)) {
      const sp = spline.sampleAt(s);
      lampPoles.push({ x: sp.x, y: sp.y + PJU_POLE_HEIGHT / 2, z: sp.z, yaw: sp.yaw });
      lampArms.push({ x: sp.x, y: sp.y + PJU_ARM_Y, z: sp.z, yaw: sp.yaw });
      lampHeads.push(
        { x: sp.x + PJU_HEAD_LATERAL * sp.nx, y: sp.y + PJU_HEAD_Y, z: sp.z + PJU_HEAD_LATERAL * sp.nz, yaw: sp.yaw },
        { x: sp.x - PJU_HEAD_LATERAL * sp.nx, y: sp.y + PJU_HEAD_Y, z: sp.z - PJU_HEAD_LATERAL * sp.nz, yaw: sp.yaw },
      );
    }
    metalParts.push({ geo: new THREE.CylinderGeometry(0.1, 0.16, PJU_POLE_HEIGHT, 8), transforms: lampPoles });
    metalParts.push({ geo: new THREE.BoxGeometry(PJU_ARM_LENGTH, 0.14, 0.14), transforms: lampArms });
    const headsMesh = addSplineInstanced(
      g,
      new THREE.BoxGeometry(1.15, 0.24, 0.42),
      CLAY_MATERIALS.metal,
      isNight ? pbr.lampHead : pbr.metal,
      usePbr,
      lampHeads,
    );
    if (headsMesh) {
      headsMesh.userData.matPair = { clay: CLAY_MATERIALS.metal, pbr: pbr.metal };
      headsMesh.userData.isLampHead = true;
    }
  }

  // 7. Gantry di tengah chunk (s0 + 160), dilewati di dalam terowongan
  if (!isTunnel) {
    const gS = s0 + 160;
    const gSp = spline.sampleAt(gS);
    const spanX = OUTER_BARRIER_X * 2 + 1.6;
    metalParts.push({
      geo: new THREE.CylinderGeometry(0.22, 0.25, 6.8, 8),
      transforms: [
        { x: gSp.x + (OUTER_BARRIER_X + 0.7) * gSp.nx, y: gSp.y + 3.4, z: gSp.z + (OUTER_BARRIER_X + 0.7) * gSp.nz, yaw: gSp.yaw },
        { x: gSp.x - (OUTER_BARRIER_X + 0.7) * gSp.nx, y: gSp.y + 3.4, z: gSp.z - (OUTER_BARRIER_X + 0.7) * gSp.nz, yaw: gSp.yaw },
      ],
    });
    metalParts.push({
      geo: new THREE.BoxGeometry(spanX, 0.8, 0.55),
      transforms: [{ x: gSp.x, y: gSp.y + HIGHWAY.gantryClearance + 0.5, z: gSp.z, yaw: gSp.yaw }],
    });
  }
  const metalMesh = new THREE.Mesh(
    mergeSplineParts(metalParts),
    usePbr ? pbr.metal : CLAY_MATERIALS.metal,
  );
  metalMesh.userData.matPair = { clay: CLAY_MATERIALS.metal, pbr: pbr.metal };
  g.add(metalMesh);
  if (!isTunnel) {
    const gSp = spline.sampleAt(s0 + 160);
    addSplineInstanced(g, new THREE.BoxGeometry(1, 1, 0.12), CLAY_MATERIALS.concrete, pbr.sign, usePbr, [
      {
        x: gSp.x + leftLaneCenterX(1) * gSp.nx - 0.35 * gSp.tx,
        y: gSp.y + HIGHWAY.gantryClearance + 0.85,
        z: gSp.z + leftLaneCenterX(1) * gSp.nz - 0.35 * gSp.tz,
        yaw: gSp.yaw,
        sx: 6.2,
        sy: 1.9,
      },
      {
        x: gSp.x + rightLaneCenterX(1) * gSp.nx + 0.35 * gSp.tx,
        y: gSp.y + HIGHWAY.gantryClearance + 0.85,
        z: gSp.z + rightLaneCenterX(1) * gSp.nz + 0.35 * gSp.tz,
        yaw: gSp.yaw,
        sx: 6.2,
        sy: 1.9,
      },
    ]);
  }

  // 8. Gedung kota 3 lapis jarak: cek proyeksi terhadap spline agar tidak masuk badan jalan di sisi dalam tikungan
  const rnd = mulberry32((spline.seed ^ Math.imul(chunkIdx + 1, 0x85ebca6b)) >>> 0);
  const nearB: { x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }[] = [];
  const midB: typeof nearB = [];
  const farB: typeof nearB = [];
  const neonItems: NeonSignItem[] = [];
  let neonSignCount = 0;
  let boardCount = 0;
  const pushBuilding = (
    arr: typeof nearB, side: number, minX: number, maxX: number, minH: number, maxH: number, sBase: number,
  ) => {
    const w = 12 + rnd() * 14;
    const d = 14 + rnd() * 18;
    const h = minH + rnd() * (maxH - minH);
    const dist = minX + rnd() * (maxX - minX) + w * 0.5;
    const sp = spline.sampleAt(Math.min(s1 - 1, sBase));
    const bx = sp.x + side * dist * sp.nx;
    const bz = sp.z + side * dist * sp.nz;
    const minClear = OUTER_BARRIER_X + 0.5 * Math.hypot(w, d) + 3.0;
    // Pastikan gedung tidak menyentuh jalan di sekitar tikungan (cek lokal & tetangga)
    const projLocal = spline.project(bx, bz, sp.s);
    if (Math.abs(projLocal.d) < minClear) return;
    for (const probeS of [sp.s - 150, sp.s + 150]) {
      if (probeS < 0 || probeS > spline.totalLength) continue;
      const pProbe = spline.project(bx, bz, probeS);
      if (Math.abs(pProbe.d) < minClear) return;
    }
    arr.push({ x: bx, y: sp.y + h / 2 - 10, z: bz, yaw: sp.yaw, sx: w, sy: h, sz: d });
    // Fase 2.2: signage di fasad gedung dekat yang menghadap jalan.
    if (arr === nearB && !isTunnel) {
      const faceD = dist - w / 2 - 0.15;
      const fx = sp.x + side * faceD * sp.nx;
      const fz = sp.z + side * faceD * sp.nz;
      const signYaw = sp.yaw - (side * Math.PI) / 2;
      if (neonSignCount % 2 === 0) {
        neonItems.push({
          x: fx, y: sp.y + 7.5 + rnd() * 2, z: fz, yaw: signYaw,
          w: 1.5, h: 6.5, kind: ((neonSignCount / 2) % 2 === 0 ? 0 : 1) as NeonSignItem['kind'],
        });
      }
      neonSignCount++;
      if (boardCount % 3 === 0) {
        neonItems.push({
          x: fx, y: sp.y + 14 + rnd() * 3, z: fz, yaw: signYaw,
          w: 7, h: 2.6, kind: ((boardCount / 3) % 2 === 0 ? 2 : 3) as NeonSignItem['kind'],
        });
      }
      boardCount++;
    }
  };

  for (const side of [1, -1]) {
    for (let s = s0 + 15; s < s1; s += 25) pushBuilding(nearB, side, 22, 34, 20, 48, s + rnd() * 6);
    for (let s = s0 + 20; s < s1; s += 31.25) pushBuilding(midB, side, 48, 88, 38, 88, s + rnd() * 8);
    for (let s = s0 + 25; s < s1; s += 41.6) pushBuilding(farB, side, 108, 185, 65, 145, s + rnd() * 12);
    // Fase 2.3: lapis skyline jauh (material sama dengan farB, digabung ke farB).
    for (let s = s0 + 10; s < s1; s += 47) pushBuilding(farB, side, 250, 370, 45, 130, s + rnd() * 10);
  }
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingNear, pbr.buildingNear, usePbr, nearB);
  addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingMid, pbr.buildingMid, usePbr, midB);
  addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, pbr.buildingFar, usePbr, farB);

  if (neonItems.length) g.add(buildNeonSigns(neonItems));

  // Fase 2.4: reflektor amber di median (selalu ada) & guardrail luar (chunk tanpa peredam suara).
  const reflItems: SplineTransform[] = [];
  for (let s = s0 + 5; s < s1; s += 10) {
    const sp = spline.sampleAt(s);
    for (const side of [1, -1]) {
      reflItems.push({ x: sp.x + side * (HIGHWAY.medianHalfW + 0.02) * sp.nx, y: sp.y + 0.68, z: sp.z + side * (HIGHWAY.medianHalfW + 0.02) * sp.nz, yaw: sp.yaw });
    }
    if (!hasSoundWall && !isTunnel) {
      for (const side of [1, -1]) {
        reflItems.push({ x: sp.x + side * (OUTER_BARRIER_X - 0.03) * sp.nx, y: sp.y + 0.62, z: sp.z + side * (OUTER_BARRIER_X - 0.03) * sp.nz, yaw: sp.yaw });
      }
    }
  }
  const reflMesh = addSplineInstanced(g, new THREE.BoxGeometry(0.06, 0.14, 0.22), CLAY_MATERIALS.metal, pbr.reflector, usePbr, reflItems);
  if (reflMesh) reflMesh.userData.isReflector = true;

  return g;
}

/**
 * Pengelola pool chunk jalan spline (4 chunk aktif = 1000 m, cakupan depan >= 500 m,
 * belakang >= 250 m -> nol pop-in pada 200+ km/jam).
 */
export class SplineRoadManager {
  readonly group = new THREE.Group();
  readonly mirrorGroup = new THREE.Group();
  private spline: RoadSpline;
  private readonly slots = new Map<number, THREE.Group>();
  private readonly mirrorSlots = new Map<number, THREE.Group>();
  private hintS = 0;
  private originX = 0;
  private originZ = 0;

  constructor(
    private readonly pbr: PbrMaterialSet,
    seed: number,
    straightOnly: boolean,
    private usePbr: boolean,
    private isNight: boolean,
    private mirrorStencil: boolean,
  ) {
    this.spline = new RoadSpline({ seed, straightOnly, initialChunks: 6, elevation: true });
    this.update(0, 0);
  }

  get currentSpline(): RoadSpline {
    return this.spline;
  }

  get currentS(): number {
    return this.hintS;
  }

  project(x: number, z: number) {
    return this.spline.project(x, z, this.hintS);
  }

  /** Sinkronkan origin floating dunia dari worker tanpa membangun ulang chunk aktif. */
  setOrigin(originX: number, originZ: number): void {
    const dx = originX - this.originX;
    const dz = originZ - this.originZ;
    if (dx === 0 && dz === 0) return;
    this.originX = originX;
    this.originZ = originZ;
    this.spline.shiftOrigin(dx, dz);
    for (const grp of this.slots.values()) {
      grp.position.x -= dx;
      grp.position.z -= dz;
    }
    for (const grp of this.mirrorSlots.values()) {
      grp.position.x -= dx;
      grp.position.z -= dz;
    }
  }

  rebuild(seed: number, straightOnly: boolean, startS = 0): void {
    for (const grp of this.slots.values()) {
      this.group.remove(grp);
      disposeGroupGeometries(grp);
    }
    for (const grp of this.mirrorSlots.values()) {
      this.mirrorGroup.remove(grp);
      disposeGroupGeometries(grp);
    }
    this.slots.clear();
    this.mirrorSlots.clear();
    this.originX = 0;
    this.originZ = 0;
    this.hintS = startS;
    this.spline = new RoadSpline({ seed, straightOnly, initialChunks: 6, elevation: true });
    while (startS + 750 > this.spline.totalLength) this.spline.appendChunk();
    if (startS <= 0) this.update(0, 0);
  }

  setMaterialState(usePbr: boolean, isNight: boolean, mirrorStencil: boolean): void {
    this.usePbr = usePbr;
    this.isNight = isNight;
    this.mirrorStencil = mirrorStencil;
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.userData.isRoadDeck) m.renderOrder = mirrorStencil ? -1 : 0;
      if (m.userData.isLampHead) {
        m.material = usePbr ? (isNight ? this.pbr.lampHead : this.pbr.metal) : CLAY_MATERIALS.metal;
        return;
      }
      if (m.userData.isTunnelStrip) {
        m.material = usePbr ? (isNight ? this.pbr.tunnelStrip : this.pbr.metal) : CLAY_MATERIALS.tunnelStrip;
        return;
      }
      if (m.userData.isNeonSign || m.userData.isReflector) {
        m.visible = usePbr && isNight;
        return;
      }
      const pair = m.userData.matPair as { clay: THREE.Material; pbr: THREE.Material } | undefined;
      if (pair) m.material = usePbr ? pair.pbr : pair.clay;
    });
  }

  update(x: number, z: number): void {
    const proj = this.spline.project(x, z, this.hintS);
    this.hintS = proj.s;
    const curChunk = Math.floor(proj.s / CHUNK_LEN);
    const minChunk = Math.max(0, curChunk - 1);
    const maxChunk = curChunk + 2;

    while (this.spline.segments.length <= maxChunk + 1) {
      this.spline.appendChunk();
    }

    // Daur ulang chunk yang sudah jauh di belakang
    for (const [idx, grp] of this.slots.entries()) {
      if (idx < minChunk || idx > maxChunk) {
        this.group.remove(grp);
        disposeGroupGeometries(grp);
        this.slots.delete(idx);
      }
    }
    for (const [idx, grp] of this.mirrorSlots.entries()) {
      if (idx < minChunk || idx > maxChunk) {
        this.mirrorGroup.remove(grp);
        disposeGroupGeometries(grp);
        this.mirrorSlots.delete(idx);
      }
    }

    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (!this.slots.has(idx)) {
        const grp = buildSplineChunkGroup(
          this.spline,
          idx,
          this.pbr,
          this.usePbr,
          this.isNight,
          this.mirrorStencil,
        );
        this.slots.set(idx, grp);
        this.group.add(grp);

        const s0 = idx * CHUNK_LEN;
        const ds = CHUNK_LEN / EXTRUDE_STEPS;
        const samples: SplineSample[] = [];
        for (let i = 0; i <= EXTRUDE_STEPS; i++) samples.push(this.spline.sampleAt(s0 + i * ds));
        const tunnel = this.spline.segments[idx]?.tunnel ?? false;
        const hasSoundWall = !tunnel && idx % 2 === 1;
        const occRects: ProfileRect[] = [
          { dMin: -HIGHWAY.medianHalfW, dMax: HIGHWAY.medianHalfW, yMin: 0, yMax: HIGHWAY.medianH },
          ...(hasSoundWall
            ? [
                { dMin: OUTER_BARRIER_X + 0.07, dMax: OUTER_BARRIER_X + 0.25, yMin: 0, yMax: HIGHWAY.soundBarrierH },
                { dMin: -(OUTER_BARRIER_X + 0.25), dMax: -(OUTER_BARRIER_X + 0.07), yMin: 0, yMax: HIGHWAY.soundBarrierH },
              ]
            : [
                { dMin: OUTER_BARRIER_X, dMax: OUTER_BARRIER_X + 0.14, yMin: 0, yMax: HIGHWAY.guardrailH },
                { dMin: -(OUTER_BARRIER_X + 0.14), dMax: -OUTER_BARRIER_X, yMin: 0, yMax: HIGHWAY.guardrailH },
              ]),
          ...(tunnel
            ? [
                { dMin: TUNNEL_HALF_WIDTH - 0.12, dMax: TUNNEL_HALF_WIDTH + 0.12, yMin: 0, yMax: TUNNEL_WALL_HEIGHT + TUNNEL_ARCH_RISE },
                { dMin: -(TUNNEL_HALF_WIDTH + 0.12), dMax: -(TUNNEL_HALF_WIDTH - 0.12), yMin: 0, yMax: TUNNEL_WALL_HEIGHT + TUNNEL_ARCH_RISE },
              ]
            : []),
        ];
        const mGrp = new THREE.Group();
        // Okluder cermin: koordinat pre-scale mirrorScene (scene.scale.y = MIRROR_STRETCH_Y),
        // sehingga dunia cermin berada di sp.y - MIRROR_STRETCH_Y * localY.
        const mMesh = new THREE.Mesh(
          buildExtrudedBoxes(samples, occRects, 1, 1, (sp, localY) => sp.y / MIRROR_STRETCH_Y - localY),
          this.pbr.mirrorOccluder,
        );
        mMesh.renderOrder = 0;
        mGrp.add(mMesh);
        this.mirrorSlots.set(idx, mGrp);
        this.mirrorGroup.add(mGrp);
      }
    }
  }
}
