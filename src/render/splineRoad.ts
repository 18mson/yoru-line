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
  type RoadRouteMode,
  type SplineSample,
} from '../road/spline';
import { ROUTE_CHUNK_COUNT } from '../road/route';
import { MIRROR_STRETCH_Y, type PbrMaterialSet } from './pbrMaterials';
import { CLAY_MATERIALS } from './slice31';
import { ROAD_MASK_LAYER } from './pipeline';
import { PJU_ARM_LENGTH, PJU_ARM_Y, PJU_HEAD_LATERAL, PJU_HEAD_Y, PJU_POLE_HEIGHT, pjuFirstIndexAtOrAfter, pjuPosS } from './pjuConfig';
import { buildNeonSigns, type NeonSignItem } from './neonSigns';

const EXTRUDE_STEPS = 50; // 5 m per segmen di dalam chunk 250 m
const TUNNEL_ARCH_SEGS = 10;
const TUNNEL_PORTAL_THICK = 0.9;
const TUNNEL_LIGHT_HALF_W = 0.18;
const BAY_WATER_DEPTH = 9.5;
const BAY_WATER_HALF_WIDTH = 650;
/** Rentang UV melintang agar ubin normal air ±40 m x 42 m (repeat tekstur 4 x 12). */
const BAY_WATER_UV_SPAN = (BAY_WATER_HALF_WIDTH * 2) / 160;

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
function buildTunnelShell(
  samples: SplineSample[],
  portalStart = true,
  portalEnd = true,
): THREE.BufferGeometry {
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
  // Ring portal tebal hanya di mulut awal/akhir rangkaian terowongan (bukan tiap 250 m).
  const portalEnds: number[] = [];
  if (portalStart) portalEnds.push(0);
  if (portalEnd) portalEnds.push(samples.length - 1);
  for (const i of portalEnds) {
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

interface SplinePart {
  geo: THREE.BufferGeometry;
  transforms: SplineTransform[];
}

interface LandmarkBuckets {
  concrete: SplinePart[];
  metal: SplinePart[];
  steel: SplinePart[];
  glow: SplinePart[];
  coolGlow: SplinePart[];
  reflectors: SplineTransform[];
}

/** Transform lokal di sekitar satu titik spline: lx = lateral (+N), lz = depan (+T), ly = tinggi dari permukaan jalan. */
function splineTransform(
  sp: SplineSample,
  dCenter: number,
  lx: number,
  ly: number,
  lz: number,
  opts: { yawOffset?: number; sx?: number; sy?: number; sz?: number } = {},
): SplineTransform {
  const d = dCenter + lx;
  return {
    x: sp.x + d * sp.nx + lz * sp.tx,
    y: sp.y + ly,
    z: sp.z + d * sp.nz + lz * sp.tz,
    yaw: sp.yaw + (opts.yawOffset ?? 0),
    sx: opts.sx,
    sy: opts.sy,
    sz: opts.sz,
  };
}

/** Permukaan air teluk tenang: satu strip lebar mengikuti spline, 2 segitiga per langkah sampel. */
function buildBayWaterStrip(samples: SplineSample[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const sp = samples[i];
    const xL = sp.x + BAY_WATER_HALF_WIDTH * sp.nx;
    const zL = sp.z + BAY_WATER_HALF_WIDTH * sp.nz;
    const xR = sp.x - BAY_WATER_HALF_WIDTH * sp.nx;
    const zR = sp.z - BAY_WATER_HALF_WIDTH * sp.nz;
    const yW = sp.y - BAY_WATER_DEPTH;
    pos.push(xL, yW, zL, xR, yW, zR);
    norm.push(0, 1, 0, 0, 1, 0);
    const v = sp.s / HIGHWAY.sliceLen;
    uvs.push(0, v, BAY_WATER_UV_SPAN, v);
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = i * 2;
    const b = a + 2;
    idx.push(a, a + 1, b + 1, a, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

interface CableSpec {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
}

/** Kabel jembatan sebagai prisma segi empat tipis (satu BufferGeometry untuk satu menara). */
function buildCableGeometry(cables: readonly CableSpec[], radius: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const sides = 4;
  const step = (Math.PI * 2) / sides;
  for (const c of cables) {
    const dx = c.bx - c.ax;
    const dy = c.by - c.ay;
    const dz = c.bz - c.az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) continue;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const refX = Math.abs(uy) > 0.9 ? 1 : 0;
    const refY = Math.abs(uy) > 0.9 ? 0 : 1;
    let p1x = uy * 0 - uz * refY;
    let p1y = uz * refX - ux * 0;
    let p1z = ux * refY - uy * refX;
    const p1l = Math.hypot(p1x, p1y, p1z) || 1;
    p1x /= p1l;
    p1y /= p1l;
    p1z /= p1l;
    const p2x = uy * p1z - uz * p1y;
    const p2y = uz * p1x - ux * p1z;
    const p2z = ux * p1y - uy * p1x;
    for (let j = 0; j < sides; j++) {
      const a0 = j * step;
      const a1 = (j + 1) * step;
      const am = (a0 + a1) * 0.5;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const n0x = c0 * p1x + s0 * p2x;
      const n0y = c0 * p1y + s0 * p2y;
      const n0z = c0 * p1z + s0 * p2z;
      const n1x = c1 * p1x + s1 * p2x;
      const n1y = c1 * p1y + s1 * p2y;
      const n1z = c1 * p1z + s1 * p2z;
      const nx = Math.cos(am) * p1x + Math.sin(am) * p2x;
      const ny = Math.cos(am) * p1y + Math.sin(am) * p2y;
      const nz = Math.cos(am) * p1z + Math.sin(am) * p2z;
      const base = pos.length / 3;
      pos.push(
        c.ax + n0x * radius, c.ay + n0y * radius, c.az + n0z * radius,
        c.ax + n1x * radius, c.ay + n1y * radius, c.az + n1z * radius,
        c.bx + n1x * radius, c.by + n1y * radius, c.bz + n1z * radius,
        c.bx + n0x * radius, c.by + n0y * radius, c.bz + n0z * radius,
      );
      norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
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

/** Menara observasi kota: poros meruncing, pod berkaca, cincin glow, dan suar malam. */
function addCityLandmark(sp: SplineSample, side: number, b: LandmarkBuckets): void {
  const cD = side * 104;
  b.concrete.push({
    geo: new THREE.BoxGeometry(1, 1, 1),
    transforms: [splineTransform(sp, cD, 0, -6, 0, { sx: 20, sy: 8, sz: 20 })],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(3.2, 5.4, 82, 8),
    transforms: [splineTransform(sp, cD, 0, 35, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(8.5, 9.6, 10, 16),
    transforms: [splineTransform(sp, cD, 0, 78, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(2.2, 9.0, 8, 16),
    transforms: [splineTransform(sp, cD, 0, 87, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(0.22, 1.1, 32, 6),
    transforms: [splineTransform(sp, cD, 0, 107, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(0.08, 0.22, 12, 5),
    transforms: [splineTransform(sp, cD, 0, 129, 0)],
  });
  const ring = (radius: number, y: number, h: number) => {
    b.glow.push({
      geo: new THREE.CylinderGeometry(radius, radius, h, 16),
      transforms: [splineTransform(sp, cD, 0, y, 0)],
    });
  };
  ring(9.28, 78, 2.2);
  ring(8.9, 82, 1.1);
  ring(4.86, 18, 1.4);
  ring(3.95, 52, 1.3);
  b.reflectors.push(splineTransform(sp, cD, 0, 135.6, 0, { sx: 16, sy: 10, sz: 8 }));
}

/** Pagoda distrik lama di atas bukit batu: lima tingkat atap, jendela hangat, dan spire. */
function addPagodaLandmark(sp: SplineSample, side: number, b: LandmarkBuckets): void {
  const cD = side * 68;
  b.steel.push({
    geo: new THREE.ConeGeometry(1, 1, 7),
    transforms: [
      splineTransform(sp, cD, 0, -5, 0, { sx: 34, sy: 18, sz: 30 }),
      splineTransform(sp, cD, 12, -8, -7, { sx: 17, sy: 12, sz: 15 }),
    ],
  });
  b.concrete.push({
    geo: new THREE.BoxGeometry(1, 1, 1),
    transforms: [splineTransform(sp, cD, 0, 5.5, 0, { sx: 22, sy: 3, sz: 22 })],
  });
  const tiers = 5;
  const bodyTransforms: SplineTransform[] = [];
  const roofTransforms: SplineTransform[] = [];
  const windowTransforms: SplineTransform[] = [];
  let y = 7;
  let topY = y;
  for (let i = 0; i < tiers; i++) {
    const bodyW = 15 - i * 2.0;
    const bodyH = 7.4 - i * 0.6;
    const roofR = bodyW * 0.82;
    const roofH = 2.9 - i * 0.2;
    bodyTransforms.push(splineTransform(sp, cD, 0, y + bodyH / 2, 0, { sx: bodyW, sy: bodyH, sz: bodyW }));
    const wy = y + bodyH * 0.48;
    const winW = bodyW * 0.34;
    const winH = bodyH * 0.42;
    const face = bodyW / 2 + 0.12;
    windowTransforms.push(
      splineTransform(sp, cD, 0, wy, face, { sx: winW, sy: winH, sz: 0.18 }),
      splineTransform(sp, cD, 0, wy, -face, { sx: winW, sy: winH, sz: 0.18 }),
      splineTransform(sp, cD, face, wy, 0, { sx: 0.18, sy: winH, sz: winW }),
      splineTransform(sp, cD, -face, wy, 0, { sx: 0.18, sy: winH, sz: winW }),
    );
    const roofBase = y + bodyH - 0.4;
    roofTransforms.push(
      splineTransform(sp, cD, 0, roofBase + roofH / 2, 0, { sx: roofR, sy: roofH, sz: roofR }),
    );
    topY = roofBase + roofH;
    y += bodyH + roofH - 1.8;
  }
  b.steel.push({ geo: new THREE.BoxGeometry(1, 1, 1), transforms: bodyTransforms });
  b.steel.push({ geo: new THREE.ConeGeometry(1, 1, 8), transforms: roofTransforms });
  b.glow.push({ geo: new THREE.BoxGeometry(1, 1, 1), transforms: windowTransforms });
  b.steel.push({
    geo: new THREE.CylinderGeometry(0.12, 0.55, 15, 6),
    transforms: [splineTransform(sp, cD, 0, topY + 6.5, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(1, 1, 1, 8),
    transforms: [
      splineTransform(sp, cD, 0, topY + 3.0, 0, { sx: 1.1, sy: 0.24, sz: 1.1 }),
      splineTransform(sp, cD, 0, topY + 5.4, 0, { sx: 0.85, sy: 0.22, sz: 0.85 }),
      splineTransform(sp, cD, 0, topY + 7.6, 0, { sx: 0.6, sy: 0.2, sz: 0.6 }),
    ],
  });
  b.reflectors.push(splineTransform(sp, cD, 0, topY + 14.5, 0, { sx: 12, sy: 8, sz: 6 }));
}

/** Mercusuar di pulau kecil teluk: batu, menara beton bergelang, lentera hangat, dan suar. */
function addLighthouseLandmark(sp: SplineSample, side: number, b: LandmarkBuckets): void {
  const cD = side * 96;
  b.steel.push({
    geo: new THREE.ConeGeometry(1, 1, 7),
    transforms: [
      splineTransform(sp, cD, 0, -10.5, 0, { sx: 20, sy: 15, sz: 18 }),
      splineTransform(sp, cD, 13, -9, -5, { sx: 10, sy: 9, sz: 9 }),
    ],
  });
  b.concrete.push({
    geo: new THREE.CylinderGeometry(1.8, 3.6, 36, 10),
    transforms: [splineTransform(sp, cD, 0, 5, 0)],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(1, 1, 1, 10),
    transforms: [
      splineTransform(sp, cD, 0, 4, 0, { sx: 2.96, sy: 3.2, sz: 2.96 }),
      splineTransform(sp, cD, 0, 13, 0, { sx: 2.5, sy: 3.2, sz: 2.5 }),
      splineTransform(sp, cD, 0, 23.45, 0, { sx: 3.1, sy: 0.9, sz: 3.1 }),
    ],
  });
  b.glow.push({
    geo: new THREE.CylinderGeometry(1, 1, 1, 10),
    transforms: [splineTransform(sp, cD, 0, 25.6, 0, { sx: 1.75, sy: 3.4, sz: 1.75 })],
  });
  b.steel.push({
    geo: new THREE.ConeGeometry(1, 1, 8),
    transforms: [splineTransform(sp, cD, 0, 28.6, 0, { sx: 2.5, sy: 2.6, sz: 2.5 })],
  });
  b.steel.push({
    geo: new THREE.CylinderGeometry(0.08, 0.16, 3.2, 5),
    transforms: [splineTransform(sp, cD, 0, 31.5, 0)],
  });
  b.reflectors.push(splineTransform(sp, cD, 0, 33.4, 0, { sx: 8, sy: 8, sz: 6 }));
}

/** Siluet pulau/headland jauh di teluk; murni bentuk gelap berlapis untuk kedalaman kabut. */
function addBayIslandsLandmark(sp: SplineSample, routeChunk: number, b: LandmarkBuckets): void {
  const cones: SplineTransform[] = [];
  if (routeChunk === 22) {
    cones.push(
      splineTransform(sp, 210, 0, -5, -40, { sx: 70, sy: 26, sz: 55 }),
      splineTransform(sp, 250, 0, 0, 60, { sx: 45, sy: 34, sz: 40 }),
      splineTransform(sp, -230, 0, -8, 20, { sx: 80, sy: 20, sz: 60 }),
    );
  } else {
    cones.push(
      splineTransform(sp, 190, 0, -9, 10, { sx: 60, sy: 18, sz: 50 }),
      splineTransform(sp, -210, 0, -5, -30, { sx: 90, sy: 28, sz: 65 }),
      splineTransform(sp, -255, 0, -11, 55, { sx: 46, sy: 22, sz: 42 }),
    );
  }
  b.steel.push({ geo: new THREE.ConeGeometry(1, 1, 7), transforms: cones });
}

/** Dua menara cable-stayed di teluk; pijakan & balok tajuk beton, kabel baja, lampu hangat, suar. */
function addBridgeLandmark(sp: SplineSample, b: LandmarkBuckets): void {
  const legD = OUTER_BARRIER_X + 2.9;
  // Pijakan dan kaki menara (beton) mencapai bawah permukaan air.
  b.concrete.push({
    geo: new THREE.CylinderGeometry(1.0, 1.55, 70, 8),
    transforms: [
      splineTransform(sp, 0, legD, 21, 0),
      splineTransform(sp, 0, -legD, 21, 0),
    ],
  });
  b.concrete.push({
    geo: new THREE.CylinderGeometry(1, 1, 1, 8),
    transforms: [
      splineTransform(sp, 0, legD, -9.5, 0, { sx: 4.6, sy: 9, sz: 4.6 }),
      splineTransform(sp, 0, -legD, -9.5, 0, { sx: 4.6, sy: 9, sz: 4.6 }),
    ],
  });
  b.concrete.push({
    geo: new THREE.BoxGeometry(1, 1, 1),
    transforms: [
      splineTransform(sp, 0, 0, -5, 0, { sx: 2 * legD + 2.2, sy: 2.2, sz: 2.4 }),
      splineTransform(sp, 0, 0, 39, 0, { sx: 2 * legD + 2.4, sy: 2.2, sz: 2.4 }),
      splineTransform(sp, 0, 0, 50.8, 0, { sx: 2 * legD + 2.0, sy: 1.8, sz: 2.0 }),
    ],
  });
  // Kipas kabel dua arah sepanjang chunk (menara berada di tengah chunk).
  const dists = [14, 28, 42, 56, 70, 84, 98, 112];
  const cables: CableSpec[] = [];
  for (const sgn of [1, -1]) {
    const deckX = sgn * (OUTER_BARRIER_X + 0.15);
    const towerX = sgn * (legD - 1.2);
    for (let k = 0; k < dists.length; k++) {
      const topY = 28 + k * 3.25;
      for (const dir of [1, -1]) {
        cables.push({ ax: towerX, ay: topY, az: 0, bx: deckX, by: 0.9, bz: dir * dists[k] });
      }
    }
  }
  b.metal.push({
    geo: buildCableGeometry(cables, 0.11),
    transforms: [splineTransform(sp, 0, 0, 0, 0)],
  });
  // Lampu hangat di sisi tajuk dan sepanjang kaki menara.
  const lights: SplineTransform[] = [];
  for (const zFace of [1.28, -1.28]) {
    for (const lx of [-8, 0, 8]) {
      lights.push(splineTransform(sp, 0, lx, 39, zFace, { sx: 1.4, sy: 0.5, sz: 0.14 }));
    }
  }
  for (const sgn of [1, -1]) {
    for (const ly of [10, 22, 34, 46]) {
      // Tempelkan strip lampu ke muka dalam kaki menara yang meruncing (radius 1,55 -> 1,0).
      const legR = 1.55 + (1.0 - 1.55) * ((ly + 14) / 70);
      const lx = sgn * (legD - legR - 0.04);
      lights.push(splineTransform(sp, 0, lx, ly, 0, { sx: 0.28, sy: 0.9, sz: 0.28 }));
    }
  }
  b.glow.push({ geo: new THREE.BoxGeometry(1, 1, 1), transforms: lights });
  for (const lx of [legD, -legD]) {
    b.reflectors.push(splineTransform(sp, 0, lx, 56.2, 0, { sx: 14, sy: 10, sz: 8 }));
  }
}

/** Gerbang mulut terowongan: dua pilar baja, balok atas, strip cahaya dingin, dan suar. */
function addTunnelPortalLandmark(sp: SplineSample, b: LandmarkBuckets): void {
  const pylonD = TUNNEL_HALF_WIDTH + 2.5;
  const beamW = pylonD * 2 + 2.6;
  b.steel.push({
    geo: new THREE.BoxGeometry(1, 1, 1),
    transforms: [
      splineTransform(sp, 0, pylonD, 4, 0, { sx: 1.6, sy: 20, sz: 1.6 }),
      splineTransform(sp, 0, -pylonD, 4, 0, { sx: 1.6, sy: 20, sz: 1.6 }),
      splineTransform(sp, 0, 0, 12, 0, { sx: beamW, sy: 2.0, sz: 1.8 }),
    ],
  });
  // Kaki beton di bawah tiang.
  b.concrete.push({
    geo: new THREE.BoxGeometry(1, 1, 1),
    transforms: [
      splineTransform(sp, 0, pylonD, -4.5, 0, { sx: 3.2, sy: 3.6, sz: 3.2 }),
      splineTransform(sp, 0, -pylonD, -4.5, 0, { sx: 3.2, sy: 3.6, sz: 3.2 }),
    ],
  });
  const strips: SplineTransform[] = [];
  for (const zFace of [0.96, -0.96]) {
    strips.push(splineTransform(sp, 0, 0, 12, zFace, { sx: beamW * 0.58, sy: 0.55, sz: 0.16 }));
  }
  for (const sgn of [1, -1]) {
    for (const zFace of [0.86, -0.86]) {
      strips.push(splineTransform(sp, 0, sgn * pylonD, 7, zFace, { sx: 0.34, sy: 11.5, sz: 0.14 }));
    }
  }
  b.coolGlow.push({ geo: new THREE.BoxGeometry(1, 1, 1), transforms: strips });
  for (const sgn of [1, -1]) {
    b.reflectors.push(splineTransform(sp, 0, sgn * pylonD, 14.35, 0, { sx: 10, sy: 8, sz: 8 }));
  }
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
  const segment = spline.segments[chunkIdx];
  const isTunnel = segment?.tunnel ?? false;
  const prevTunnel = spline.segments[chunkIdx - 1]?.tunnel ?? false;
  const nextTunnel = spline.segments[chunkIdx + 1]?.tunnel ?? false;
  const sector = segment?.sector ?? 'kota';
  const isFixedRoute = spline.routeMode === 'fixed';
  const routeChunk = chunkIdx % ROUTE_CHUNK_COUNT;
  const cityLandmark = isFixedRoute && sector === 'kota' && routeChunk === 10;
  const pagodaLandmark = isFixedRoute && sector === 'distrik-lama' && routeChunk === 43;
  const lighthouseLandmark = isFixedRoute && sector === 'teluk' && routeChunk === 24;
  const bridgeLandmark = isFixedRoute && sector === 'teluk' && (routeChunk === 27 || routeChunk === 28);
  const islandsLandmark = isFixedRoute && sector === 'teluk' && (routeChunk === 22 || routeChunk === 30);
  const hasBayWater = sector === 'teluk' && !isTunnel;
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
    const shell = new THREE.Mesh(
      buildTunnelShell(samples, !prevTunnel, !nextTunnel),
      usePbr ? pbr.tunnel : CLAY_MATERIALS.tunnel,
    );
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

  // 1b. Permukaan air teluk (satu strip lebar mengikuti spline, 1 draw call per chunk teluk).
  if (hasBayWater) {
    const water = new THREE.Mesh(
      buildBayWaterStrip(samples),
      usePbr ? pbr.bayWater : CLAY_MATERIALS.bayWater,
    );
    water.userData.matPair = { clay: CLAY_MATERIALS.bayWater, pbr: pbr.bayWater };
    water.userData.isBayWater = true;
    g.add(water);
  }

  // 1c. Landmark sektor rute tetap + gerbang portal terowongan. Semua bagian digabung per material
  // (baja, beton, kaca hangat) agar chunk biasa tetap tanpa draw call tambahan.
  const concreteParts: SplinePart[] = [];
  const metalParts: SplinePart[] = [];
  const steelParts: SplinePart[] = [];
  const glowParts: SplinePart[] = [];
  const coolGlowParts: SplinePart[] = [];
  const reflItems: SplineTransform[] = [];
  const landmarkBuckets: LandmarkBuckets = {
    concrete: concreteParts,
    metal: metalParts,
    steel: steelParts,
    glow: glowParts,
    coolGlow: coolGlowParts,
    reflectors: reflItems,
  };
  let landmarkCenter: { x: number; z: number; radius: number } | null = null;
  const centerSp = spline.sampleAt(s0 + CHUNK_LEN / 2);
  if (cityLandmark) {
    addCityLandmark(centerSp, 1, landmarkBuckets);
    landmarkCenter = {
      x: centerSp.x + 104 * centerSp.nx,
      z: centerSp.z + 104 * centerSp.nz,
      radius: 26,
    };
  } else if (pagodaLandmark) {
    addPagodaLandmark(centerSp, -1, landmarkBuckets);
    landmarkCenter = {
      x: centerSp.x - 68 * centerSp.nx,
      z: centerSp.z - 68 * centerSp.nz,
      radius: 34,
    };
  } else if (lighthouseLandmark) {
    addLighthouseLandmark(centerSp, 1, landmarkBuckets);
  } else if (bridgeLandmark) {
    addBridgeLandmark(centerSp, landmarkBuckets);
  } else if (islandsLandmark) {
    addBayIslandsLandmark(centerSp, routeChunk, landmarkBuckets);
  }
  if (isTunnel && !prevTunnel) addTunnelPortalLandmark(samples[0], landmarkBuckets);
  if (isTunnel && !nextTunnel) addTunnelPortalLandmark(samples[samples.length - 1], landmarkBuckets);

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
  // Teluk terbuka (jembatan) tanpa peredam suara agar panorama pesisir terlihat.
  const hasSoundWall = !isTunnel && sector !== 'teluk' && chunkIdx % 2 === 1;
  if (hasSoundWall) {
    concreteRects.push(
      { dMin: OUTER_BARRIER_X + 0.07, dMax: OUTER_BARRIER_X + 0.25, yMin: 0, yMax: HIGHWAY.soundBarrierH },
      { dMin: -(OUTER_BARRIER_X + 0.25), dMax: -(OUTER_BARRIER_X + 0.07), yMin: 0, yMax: HIGHWAY.soundBarrierH },
    );
  }
  // Teluk: gelagar tepi beton di bawah dek mempertegas siluet jembatan di atas air.
  if (hasBayWater) {
    concreteRects.push(
      { dMin: OUTER_BARRIER_X + 0.02, dMax: OUTER_BARRIER_X + 1.25, yMin: -2.8, yMax: -0.55 },
      { dMin: -(OUTER_BARRIER_X + 1.25), dMax: -(OUTER_BARRIER_X + 0.02), yMin: -2.8, yMax: -0.55 },
    );
  }
  const concreteMesh = new THREE.Mesh(
    mergeSplineParts([
      { geo: buildExtrudedBoxes(samples, concreteRects, 0.2, 0.1), transforms: [{ x: 0, y: 0, z: 0, yaw: 0 }] },
      { geo: new THREE.BoxGeometry(2.2, 18, 2.2), transforms: piers },
      ...concreteParts,
    ]),
    usePbr ? pbr.concrete : CLAY_MATERIALS.concrete,
  );
  concreteMesh.userData.matPair = { clay: CLAY_MATERIALS.concrete, pbr: pbr.concrete };
  g.add(concreteMesh);

  // 5-7. Semua elemen logam (guardrail/tiang, tiang+arm lampu, gantry, kabel jembatan) digabung satu mesh per chunk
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

  // Teluk: pagar baja khas jembatan (rel atas + baluster rapat) di atas guardrail standar.
  if (hasBayWater) {
    steelParts.push({
      geo: buildExtrudedBoxes(samples, [
        { dMin: OUTER_BARRIER_X - 0.02, dMax: OUTER_BARRIER_X + 0.16, yMin: 0.94, yMax: 1.04 },
        { dMin: -(OUTER_BARRIER_X + 0.16), dMax: -OUTER_BARRIER_X + 0.02, yMin: 0.94, yMax: 1.04 },
      ], 0.2, 0.1),
      transforms: [{ x: 0, y: 0, z: 0, yaw: 0 }],
    });
    const balusters: SplineTransform[] = [];
    for (let s = s0 + 0.625; s < s1; s += 1.25) {
      const sp = spline.sampleAt(s);
      for (const side of [1, -1]) {
        const d = side * (OUTER_BARRIER_X + 0.07);
        balusters.push({ x: sp.x + d * sp.nx, y: sp.y + 0.83, z: sp.z + d * sp.nz, yaw: sp.yaw });
      }
    }
    steelParts.push({ geo: new THREE.BoxGeometry(0.07, 0.26, 0.07), transforms: balusters });
  }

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

  if (steelParts.length) {
    const steelMesh = new THREE.Mesh(
      mergeSplineParts(steelParts),
      usePbr ? pbr.landmarkSteel : CLAY_MATERIALS.landmarkSteel,
    );
    steelMesh.userData.matPair = { clay: CLAY_MATERIALS.landmarkSteel, pbr: pbr.landmarkSteel };
    g.add(steelMesh);
  }
  if (glowParts.length) {
    const glowMesh = new THREE.Mesh(
      mergeSplineParts(glowParts),
      usePbr ? (isNight ? pbr.landmarkGlow : pbr.landmarkSteel) : CLAY_MATERIALS.landmarkGlow,
    );
    glowMesh.userData.matPair = { clay: CLAY_MATERIALS.landmarkGlow, pbr: pbr.landmarkGlow };
    glowMesh.userData.isLandmarkGlow = true;
    g.add(glowMesh);
  }
  if (coolGlowParts.length) {
    const coolMesh = new THREE.Mesh(
      mergeSplineParts(coolGlowParts),
      usePbr ? (isNight ? pbr.tunnelStrip : pbr.metal) : CLAY_MATERIALS.tunnelStrip,
    );
    coolMesh.userData.matPair = { clay: CLAY_MATERIALS.tunnelStrip, pbr: pbr.tunnelStrip };
    coolMesh.userData.isTunnelStrip = true;
    g.add(coolMesh);
  }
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

  // 8. Bangunan per sektor: kota rapat + neon, distrik lama lebih rendah tanpa neon,
  // terowongan & teluk terbuka tanpa gedung. 3 lapis jarak + skyline.
  const rnd = mulberry32((spline.seed ^ Math.imul(chunkIdx + 1, 0x85ebca6b)) >>> 0);
  const nearB: { x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }[] = [];
  const midB: typeof nearB = [];
  const farB: typeof nearB = [];
  const neonItems: NeonSignItem[] = [];
  let neonSignCount = 0;
  let boardCount = 0;
  const buildingLayout = isTunnel || sector === 'teluk'
    ? null
    : sector === 'kota'
      ? { nearStep: 22, midStep: 28, farStep: 38, skylineStep: 44, minHeightScale: 1.0, maxHeightScale: 1.0 }
      : { nearStep: 28, midStep: 36, farStep: 48, skylineStep: 56, minHeightScale: 0.55, maxHeightScale: 0.7 };
  const allowNeon = sector === 'kota';
  const pushBuilding = (
    arr: typeof nearB, side: number, minX: number, maxX: number, minH: number, maxH: number, sBase: number,
  ) => {
    const w = 12 + rnd() * 14;
    const d = 14 + rnd() * 18;
    const hScale = buildingLayout
      ? buildingLayout.minHeightScale + rnd() * (buildingLayout.maxHeightScale - buildingLayout.minHeightScale)
      : 1;
    const h = (minH + rnd() * (maxH - minH)) * hScale;
    const dist = minX + rnd() * (maxX - minX) + w * 0.5;
    const sp = spline.sampleAt(Math.min(s1 - 1, sBase));
    const bx = sp.x + side * dist * sp.nx;
    const bz = sp.z + side * dist * sp.nz;
    // Jangan menghalangi / menembus landmark sektor pada chunk yang sama.
    if (
      landmarkCenter
      && Math.hypot(bx - landmarkCenter.x, bz - landmarkCenter.z)
        < landmarkCenter.radius + 0.5 * Math.hypot(w, d)
    ) return;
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
    // Fase 2.2: signage di fasad gedung dekat yang menghadap jalan (kota).
    if (arr === nearB && allowNeon) {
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

  if (buildingLayout) {
    const layout = buildingLayout;
    for (const side of [1, -1]) {
      for (let s = s0 + 15; s < s1; s += layout.nearStep) pushBuilding(nearB, side, 22, 34, 20, 48, s + rnd() * 6);
      for (let s = s0 + 20; s < s1; s += layout.midStep) pushBuilding(midB, side, 48, 88, 38, 88, s + rnd() * 8);
      for (let s = s0 + 25; s < s1; s += layout.farStep) pushBuilding(farB, side, 108, 185, 65, 145, s + rnd() * 12);
      // Fase 2.3: lapis skyline jauh (material sama dengan farB, digabung ke farB).
      for (let s = s0 + 10; s < s1; s += layout.skylineStep) pushBuilding(farB, side, 250, 370, 45, 130, s + rnd() * 10);
    }
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingNear, pbr.buildingNear, usePbr, nearB);
    addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingMid, pbr.buildingMid, usePbr, midB);
    addSplineInstanced(g, unitBox, CLAY_MATERIALS.buildingFar, pbr.buildingFar, usePbr, farB);
  }

  if (neonItems.length) g.add(buildNeonSigns(neonItems));

  // Fase 2.4: reflektor amber di median (selalu ada) & guardrail luar (chunk tanpa peredam suara).
  // reflItems juga menampung suar malam landmark yang ditambahkan lebih awal.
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
    route: RoadRouteMode = 'fixed',
  ) {
    this.spline = new RoadSpline({ seed, straightOnly, initialChunks: 6, elevation: true, route });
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

  rebuild(seed: number, straightOnly: boolean, startS = 0, route: RoadRouteMode = 'fixed'): void {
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
    this.spline = new RoadSpline({ seed, straightOnly, initialChunks: 6, elevation: true, route });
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
      if (m.userData.isLandmarkGlow) {
        m.material = usePbr ? (isNight ? this.pbr.landmarkGlow : this.pbr.landmarkSteel) : CLAY_MATERIALS.landmarkGlow;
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
        const sector = this.spline.segments[idx]?.sector ?? 'kota';
        const hasSoundWall = !tunnel && sector !== 'teluk' && idx % 2 === 1;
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
