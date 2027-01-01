#!/usr/bin/env node
/**
 * Siapkan model mobil pemain "Car" oleh Tech developers (CC BY 4.0, Sketchfab
 * https://sketchfab.com/3d-models/car-2f00a5cb6263445cbee828fabd7e0632):
 * - kumpulkan 38 object / 35 material menjadi peran material eksplisit (body, detail,
 *   glass, lens, trim, chrome, interior, headlight, taillight, tire, rim, brake),
 * - pisahkan 4 roda (tire, rim, brake disc) sebagai node wheel_fl/fr/rl/rr ber-pivot poros;
 *   caliper & suspensi yang tidak ikut berputar tetap di body sebagai trim,
 * - sederhanakan 268.478 segitiga -> ~60 ribu dengan meshoptimizer per material,
 * - konversi 4 tekstur yang dipakai (detail, interior, lampu, rem) ke KTX2 maks 1024 px,
 * - skala panjang ke 3,91 m dan lebar bodi ke 1,77 m agar cocok dengan OBB fisika.
 *
 * Sumber mentah (tidak di-commit): src/assets/raw/player_car_hd.glb
 * Jalankan: npm run assets:player
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';

const RAW_PATH = 'src/assets/raw/player_car_hd.glb';
const OUT_PATH = 'public/models/car_player.glb';

/** Dimensi target setelah loader fit (panjang) dan lebar bodi tanpa spion (OBB). */
const TARGET_LENGTH = 3.91;
const TARGET_BODY_WIDTH = 1.77;

/**
 * Profil ban: sumber sangat low-profile (~46 mm dinding samping, 17% radius luar).
 * Tebalkan dinding samping ke 25% radius luar (~67 mm) tanpa mengubah diameter luar
 * ban maupun lebar tapak: pelek + bead ban ditarik radial ke dalam, tapak dibiarkan.
 */
const TIRE_SIDEWALL_RATIO = 0.25;
const TIRE_SHOULDER_RATIO = 0.93;

/** Material sumber yang seluruhnya milik roda (diputar bersama node roda). */
const WHEEL_MATS = new Set([
  'RK_chrome', 'RK_rubber_black', 'rim.002', 'inner_rim.001',
  'emzone_padanga', 'Material.002', 'Material.003',
]);

/** Rasio & batas error decimation per material sumber; material kecil tidak disentuh. */
const SIMPLIFY = {
  body: { ratio: 0.25, error: 0.02 },
  RK_chrome: { ratio: 0.12, error: 0.02 },
  INTERIOR_LOD0: { ratio: 0.07, error: 0.2 },
  plastic2: { ratio: 0.15, error: 0.05 },
  NODAMAGE_LOD0: { ratio: 0.15, error: 0.1 },
  LIGHTS_lod0: { ratio: 0.24, error: 0.02 },
  BRAKES_DISC: { ratio: 0.3, error: 0.005 },
  BRAKES_CALIPER: { ratio: 0.05, error: 0.08 },
  'rim.002': { ratio: 0.18, error: 0.02 },
  'plastic.002': { ratio: 0.27, error: 0.02 },
  'rubber_trim.002': { ratio: 0.1, error: 0.1 },
  chrome: { ratio: 0.42, error: 0.02 },
  metal2: { ratio: 0.15, error: 0.05 },
  black: { ratio: 0.3, error: 0.03 },
  'chrome.002': { ratio: 0.42, error: 0.02 },
  undercarriage: { ratio: 0.2, error: 0.08 },
  'Material.002': { ratio: 0.25, error: 0.03 },
  redglass: { ratio: 0.35, error: 0.02 },
  'glass2.001': { ratio: 0.45, error: 0.02 },
  'window.001': { ratio: 0.55, error: 0.02 },
  black_glass: { ratio: 0.5, error: 0.02 },
  'inner_rim.001': { ratio: 0.3, error: 0.03 },
  'Material.003': { ratio: 0.2, error: 0.03 },
  'Material.000': { ratio: 0.5, error: 0.02 },
  wood: { ratio: 0.4, error: 0.02 },
  detail_glass_red: { ratio: 0.55, error: 0.02 },
  RK_rubber_black: { ratio: 0.05, error: 0.02 },
};

/** Peta material sumber (body, non-roda) -> material tujuan. */
const BODY_TARGET = {
  body: 'Body',
  NODAMAGE_LOD0: 'Detail',
  'window.001': 'Glass',
  black_glass: 'Glass',
  'glass2.001': 'Lens',
  plastic2: 'Trim',
  'plastic.002': 'Trim',
  black: 'Trim',
  grille: 'Trim',
  rubber: 'Trim',
  'rubber_trim.002': 'Trim',
  metal2: 'Trim',
  'Material.000': 'Trim',
  undercarriage: 'Trim',
  bottom: 'Trim',
  wood: 'Trim',
  leather: 'Trim',
  digital_gauge: 'Trim',
  INTERIOR_LOD0: 'Interior',
  chrome: 'Chrome',
  'chrome.002': 'Chrome',
  mirror: 'Chrome',
  redglass: 'TaillightRed',
  detail_glass_red: 'TaillightRed',
  reflector: 'Reflector',
  reverse_light_lod0: 'ReverseLight',
};

/** Material tujuan Body (urutan = urutan primitive). */
const BODY_SPECS = [
  { name: 'Body', base: [0.02, 0.07, 0.25, 1], metal: 0.75, rough: 0.27 },
  { name: 'Detail', base: [1, 1, 1, 1], metal: 0, rough: 0.5, tex: 3, texMax: 1024, doubleSided: true },
  { name: 'Glass', base: [0.01, 0.02, 0.035, 0.65], metal: 0, rough: 0.06, alphaMode: 'BLEND', doubleSided: true },
  { name: 'Lens', base: [0.5, 0.62, 0.72, 0.4], metal: 0, rough: 0.05, alphaMode: 'BLEND', doubleSided: true },
  { name: 'Trim', base: [0.035, 0.04, 0.05, 1], metal: 0.1, rough: 0.55 },
  { name: 'Chrome', base: [0.85, 0.88, 0.93, 1], metal: 1, rough: 0.1, doubleSided: true },
  { name: 'Interior', base: [1, 1, 1, 1], metal: 0, rough: 0.85, tex: 1, texMax: 512, doubleSided: true },
  { name: 'Headlight', base: [0.85, 0.85, 0.85, 1], metal: 0, rough: 0.3, tex: 2, texMax: 1024, doubleSided: true },
  { name: 'Taillight', base: [0.85, 0.8, 0.8, 1], metal: 0, rough: 0.25, tex: 2, texMax: 1024, doubleSided: true },
  { name: 'BrakeLight', base: [0.85, 0.8, 0.8, 1], metal: 0, rough: 0.25, tex: 2, texMax: 1024, doubleSided: true },
  { name: 'TaillightRed', base: [0.36, 0.01, 0.01, 0.45], metal: 0, rough: 0.12, alphaMode: 'BLEND', doubleSided: true },
  { name: 'Reflector', base: [0.36, 0.01, 0.01, 1], metal: 0, rough: 0.2, doubleSided: true },
  { name: 'ReverseLight', base: [0.78, 0.82, 0.86, 1], metal: 0.1, rough: 0.18, doubleSided: true },
];

/** Material tujuan tiap roda (urutan = urutan primitive). */
const WHEEL_SPECS = [
  { name: 'Tire', base: [0.02, 0.02, 0.022, 1], metal: 0, rough: 0.88, doubleSided: true },
  { name: 'Rim', base: [0.78, 0.81, 0.86, 1], metal: 1, rough: 0.18, doubleSided: true },
  { name: 'Brake', base: [1, 1, 1, 1], metal: 0.35, rough: 0.55, tex: 0, texMax: 512, doubleSided: true },
];

const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
const WHEEL_LABEL = { wheel_fl: 'depan-kiri', wheel_fr: 'depan-kanan', wheel_rl: 'belakang-kiri', wheel_rr: 'belakang-kanan' };

function xformPos(m, v) {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
  ];
}

function xformDir(m, v) {
  const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2];
  const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
  const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function wheelKeyFor(x, z) {
  return (z > 0 ? 'wheel_f' : 'wheel_r') + (x > 0 ? 'l' : 'r');
}

function bboxOf(arr) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Sederhanakan satu primitive dengan meshoptimizer. Vertex yang identik (posisi + normal + UV;
 * atau posisi saja bila weldMode='position') digabung lebih dulu, lalu atribut yang masih
 * terpakai dikompaksi.
 */
function simplifyItem(item, ratio, error, weldMode) {
  if (!ratio || ratio >= 1) return item;
  const srcN = item.pos.length / 3;
  const nrm = item.nrm;
  const uv = item.uv;
  const keyToId = new Map();
  const remap = new Uint32Array(srcN);
  for (let i = 0; i < srcN; i++) {
    let key = `${item.pos[i * 3].toFixed(4)},${item.pos[i * 3 + 1].toFixed(4)},${item.pos[i * 3 + 2].toFixed(4)}`;
    if (weldMode !== 'position') {
      key += `|${nrm[i * 3].toFixed(3)},${nrm[i * 3 + 1].toFixed(3)},${nrm[i * 3 + 2].toFixed(3)}`;
      key += `|${uv[i * 2].toFixed(4)},${uv[i * 2 + 1].toFixed(4)}`;
    }
    let id = keyToId.get(key);
    if (id === undefined) { id = keyToId.size; keyToId.set(key, id); }
    remap[i] = id;
  }
  const wN = keyToId.size;
  const wPos = new Float32Array(wN * 3);
  const wNrm = new Float32Array(wN * 3);
  const wUv = new Float32Array(wN * 2);
  const seen = new Uint8Array(wN);
  for (let i = 0; i < srcN; i++) {
    const j = remap[i];
    if (seen[j]) continue;
    seen[j] = 1;
    wPos[j * 3] = item.pos[i * 3]; wPos[j * 3 + 1] = item.pos[i * 3 + 1]; wPos[j * 3 + 2] = item.pos[i * 3 + 2];
    wNrm[j * 3] = nrm[i * 3]; wNrm[j * 3 + 1] = nrm[i * 3 + 1]; wNrm[j * 3 + 2] = nrm[i * 3 + 2];
    wUv[j * 2] = uv[i * 2]; wUv[j * 2 + 1] = uv[i * 2 + 1];
  }
  const wIdx = new Uint32Array(item.idx.length);
  for (let i = 0; i < item.idx.length; i++) wIdx[i] = remap[item.idx[i]];
  const target = Math.max(3, Math.floor((ratio * item.idx.length) / 3) * 3);
  const [newIdx] = MeshoptSimplifier.simplify(wIdx, wPos, 3, target, error, []);

  // Kompaksi vertex yang masih dirujuk.
  const outRemap = new Int32Array(wN).fill(-1);
  const order = [];
  for (let i = 0; i < newIdx.length; i++) {
    const v = newIdx[i];
    if (outRemap[v] < 0) { outRemap[v] = order.length; order.push(v); }
  }
  const pos = new Float32Array(order.length * 3);
  const outNrm = new Float32Array(order.length * 3);
  const outUv = new Float32Array(order.length * 2);
  for (let n = 0; n < order.length; n++) {
    const v = order[n];
    pos[n * 3] = wPos[v * 3]; pos[n * 3 + 1] = wPos[v * 3 + 1]; pos[n * 3 + 2] = wPos[v * 3 + 2];
    outNrm[n * 3] = wNrm[v * 3]; outNrm[n * 3 + 1] = wNrm[v * 3 + 1]; outNrm[n * 3 + 2] = wNrm[v * 3 + 2];
    outUv[n * 2] = wUv[v * 2]; outUv[n * 2 + 1] = wUv[v * 2 + 1];
  }
  const idx = new Uint32Array(newIdx.length);
  for (let i = 0; i < newIdx.length; i++) idx[i] = outRemap[newIdx[i]];
  return { ...item, pos, nrm: outNrm, uv: outUv, idx };
}

/** Kelompokkan segitiga menjadi komponen terhubung (lewat indeks vertex). */
function componentsOf(item) {
  const vCount = item.pos.length / 3;
  const parent = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const triCount = item.idx.length / 3;
  for (let t = 0; t < triCount; t++) {
    union(item.idx[t * 3], item.idx[t * 3 + 1]);
    union(item.idx[t * 3 + 1], item.idx[t * 3 + 2]);
  }
  const map = new Map();
  const comps = [];
  for (let t = 0; t < triCount; t++) {
    const root = find(item.idx[t * 3]);
    let c = map.get(root);
    if (!c) {
      c = { tris: [], minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
      map.set(root, c);
      comps.push(c);
    }
    c.tris.push(t);
    for (let k = 0; k < 3; k++) {
      const v = item.idx[t * 3 + k];
      const x = item.pos[v * 3], y = item.pos[v * 3 + 1], z = item.pos[v * 3 + 2];
      if (x < c.minX) c.minX = x; if (x > c.maxX) c.maxX = x;
      if (y < c.minY) c.minY = y; if (y > c.maxY) c.maxY = y;
      if (z < c.minZ) c.minZ = z; if (z > c.maxZ) c.maxZ = z;
    }
  }
  return comps;
}

/**
 * Hitung ulang normal per bucket setelah decimation (dan transformasi akhir) agar selaras
 * dengan geometri sederhana: vertex yang berbagi posisi disatukan, segitiga yang berbagi
 * sisi dengan sudut dihedral <= `thresholdDeg` digabung menjadi satu smoothing group,
 * lalu normal tiap corner = rata-rata normal muka berbobot sudut pada group tersebut.
 * Celah panel (edge batas) dan crease tajam tetap terpisah sehingga tidak ada seam palsu
 * pada permukaan halus, sementara tepi panel keras tetap tajam.
 */
function recomputeCreaseNormals(g, thresholdDeg = 35) {
  const triCount = g.idx.length / 3;
  const vertCount = g.pos.length / 3;
  if (triCount === 0) return;
  const WELD_TOL = 1e-5;
  const weldMap = new Map();
  const weldOf = new Int32Array(vertCount);
  for (let i = 0; i < vertCount; i++) {
    const key = `${Math.round(g.pos[i * 3] / WELD_TOL)},${Math.round(g.pos[i * 3 + 1] / WELD_TOL)},${Math.round(g.pos[i * 3 + 2] / WELD_TOL)}`;
    let id = weldMap.get(key);
    if (id === undefined) { id = weldMap.size; weldMap.set(key, id); }
    weldOf[i] = id;
  }
  const weldCount = weldMap.size;
  const wtri = new Uint32Array(g.idx.length);
  for (let i = 0; i < g.idx.length; i++) wtri[i] = weldOf[g.idx[i]];

  const faceN = new Float64Array(triCount * 3);
  const cornerAngle = new Float64Array(triCount * 3);
  const pos = g.pos;
  const angleBetween = (ux, uy, uz, vx, vy, vz) => {
    const l1 = Math.hypot(ux, uy, uz) || 1;
    const l2 = Math.hypot(vx, vy, vz) || 1;
    return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (l1 * l2))));
  };
  for (let t = 0; t < triCount; t++) {
    const a = g.idx[t * 3], b = g.idx[t * 3 + 1], c = g.idx[t * 3 + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;
    let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    faceN[t * 3] = nx / nl; faceN[t * 3 + 1] = ny / nl; faceN[t * 3 + 2] = nz / nl;
    cornerAngle[t * 3] = angleBetween(abx, aby, abz, acx, acy, acz);
    cornerAngle[t * 3 + 1] = angleBetween(-abx, -aby, -abz, bcx, bcy, bcz);
    cornerAngle[t * 3 + 2] = angleBetween(-acx, -acy, -acz, -bcx, -bcy, -bcz);
  }

  const edges = new Map();
  const addEdge = (u, v, t) => {
    if (u > v) { const s = u; u = v; v = s; }
    const k = u * weldCount + v;
    let l = edges.get(k);
    if (!l) { l = []; edges.set(k, l); }
    l.push(t);
  };
  for (let t = 0; t < triCount; t++) {
    addEdge(wtri[t * 3], wtri[t * 3 + 1], t);
    addEdge(wtri[t * 3 + 1], wtri[t * 3 + 2], t);
    addEdge(wtri[t * 3 + 2], wtri[t * 3], t);
  }
  const cosTh = Math.cos((thresholdDeg * Math.PI) / 180);
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (const l of edges.values()) {
    for (let i = 0; i < l.length; i++) {
      for (let j = i + 1; j < l.length; j++) {
        const a = l[i], b = l[j];
        if (faceN[a * 3] * faceN[b * 3] + faceN[a * 3 + 1] * faceN[b * 3 + 1] + faceN[a * 3 + 2] * faceN[b * 3 + 2] >= cosTh) {
          union(a, b);
        }
      }
    }
  }
  const roots = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) roots[i] = find(i);

  const acc = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = roots[t];
    for (let k = 0; k < 3; k++) {
      const key = r * weldCount + wtri[t * 3 + k];
      let a = acc.get(key);
      if (!a) { a = [0, 0, 0]; acc.set(key, a); }
      const w = cornerAngle[t * 3 + k];
      a[0] += faceN[t * 3] * w; a[1] += faceN[t * 3 + 1] * w; a[2] += faceN[t * 3 + 2] * w;
    }
  }

  const newPos = [], newNrm = [], newUv = [], newIdx = new Uint32Array(g.idx.length);
  const vertMap = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = roots[t];
    for (let k = 0; k < 3; k++) {
      const ov = g.idx[t * 3 + k];
      const a = acc.get(r * weldCount + wtri[t * 3 + k]);
      let nx = a[0], ny = a[1], nz = a[2];
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-12) { nx /= nl; ny /= nl; nz /= nl; } else { nx = faceN[t * 3]; ny = faceN[t * 3 + 1]; nz = faceN[t * 3 + 2]; }
      const key = `${ov}|${Math.round(nx * 1e5)},${Math.round(ny * 1e5)},${Math.round(nz * 1e5)}`;
      let nv = vertMap.get(key);
      if (nv === undefined) {
        nv = newPos.length / 3;
        vertMap.set(key, nv);
        newPos.push(pos[ov * 3], pos[ov * 3 + 1], pos[ov * 3 + 2]);
        newNrm.push(nx, ny, nz);
        newUv.push(g.uv[ov * 2], g.uv[ov * 2 + 1]);
      }
      newIdx[t * 3 + k] = nv;
    }
  }
  g.pos = newPos;
  g.nrm = newNrm;
  g.uv = newUv;
  g.idx = newIdx;
  g.verts = null;
}

/** Ambil subset segitiga menjadi item baru (vertex dikompaksi ulang). */
function subsetItem(item, triList) {
  const map = new Int32Array(item.pos.length / 3).fill(-1);
  const pos = [], nrm = [], uv = [], idx = [];
  for (const t of triList) {
    for (let k = 0; k < 3; k++) {
      const v = item.idx[t * 3 + k];
      let nv = map[v];
      if (nv < 0) {
        nv = map[v] = pos.length / 3;
        pos.push(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
        nrm.push(item.nrm[v * 3], item.nrm[v * 3 + 1], item.nrm[v * 3 + 2]);
        uv.push(item.uv[v * 2], item.uv[v * 2 + 1]);
      }
      idx.push(nv);
    }
  }
  return { ...item, pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
}

/** Vektor eigen terkecil (Jacobi) dari matriks kovarians simetris 3×3. */
function minEigenvector3(cov) {
  const A = cov.map((row) => row.slice());
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 40; it++) {
    let p = 0, q = 1, mx = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      if (Math.abs(A[i][j]) > mx) { mx = Math.abs(A[i][j]); p = i; q = j; }
    }
    if (mx < 1e-14) break;
    const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
    const c = Math.cos(th), s = Math.sin(th);
    const App = A[p][p], Aqq = A[q][q], Apq = A[p][q];
    A[p][p] = c * c * App - 2 * s * c * Apq + s * s * Aqq;
    A[q][q] = s * s * App + 2 * s * c * Apq + c * c * Aqq;
    A[p][q] = A[q][p] = 0;
    for (let k = 0; k < 3; k++) {
      if (k === p || k === q) continue;
      const Akp = A[k][p], Akq = A[k][q];
      A[k][p] = A[p][k] = c * Akp - s * Akq;
      A[k][q] = A[q][k] = s * Akp + c * Akq;
    }
    for (let k = 0; k < 3; k++) {
      const Vkp = V[k][p], Vkq = V[k][q];
      V[k][p] = c * Vkp - s * Vkq;
      V[k][q] = s * Vkp + c * Vkq;
    }
  }
  let mi = 0;
  if (A[1][1] < A[mi][mi]) mi = 1;
  if (A[2][2] < A[mi][mi]) mi = 2;
  return [V[0][mi], V[1][mi], V[2][mi]];
}

/** Matriks rotasi yang memetakan vektor satuan `from` ke `to` (Rodrigues). */
function rotationBetween(from, to) {
  const dot = Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2]));
  if (dot > 1 - 1e-9) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (dot < -1 + 1e-9) {
    // 180°: pilih sumbu tegak lurus `from`.
    const ax = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const kx = from[1] * ax[2] - from[2] * ax[1], ky = from[2] * ax[0] - from[0] * ax[2], kz = from[0] * ax[1] - from[1] * ax[0];
    const kl = Math.hypot(kx, ky, kz) || 1;
    const x = kx / kl, y = ky / kl, z = kz / kl;
    return [2 * x * x - 1, 2 * x * y, 2 * x * z, 2 * x * y, 2 * y * y - 1, 2 * y * z, 2 * x * z, 2 * y * z, 2 * z * z - 1];
  }
  const cx = from[1] * to[2] - from[2] * to[1];
  const cy = from[2] * to[0] - from[0] * to[2];
  const cz = from[0] * to[1] - from[1] * to[0];
  const s = Math.hypot(cx, cy, cz);
  const x = cx / s, y = cy / s, z = cz / s;
  const t = 1 - dot;
  return [
    t * x * x + dot, t * x * y - z * s, t * x * z + y * s,
    t * x * y + z * s, t * y * y + dot, t * y * z - x * s,
    t * x * z - y * s, t * y * z + x * s, t * z * z + dot,
  ];
}

function quatFromMat(r) {
  const m00 = r[0], m01 = r[1], m02 = r[2];
  const m10 = r[3], m11 = r[4], m12 = r[5];
  const m20 = r[6], m21 = r[7], m22 = r[8];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  return [x, y, z, w];
}

async function main() {
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const srcDoc = await io.read(RAW_PATH);
  const srcRoot = srcDoc.getRoot();
  const srcTexs = srcRoot.listTextures();

  // Kumpulkan semua primitif dalam ruang dunia (+Y atas, +Z depan, +X kiri).
  const items = [];
  const visit = (node) => {
    const mesh = node.getMesh();
    if (mesh) {
      const wm = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const posAcc = prim.getAttribute('POSITION');
        const nrmAcc = prim.getAttribute('NORMAL');
        const uvAcc = prim.getAttribute('TEXCOORD_0');
        const idxAcc = prim.getIndices();
        const n = posAcc.getCount();
        const pos = new Float32Array(n * 3);
        const nrm = new Float32Array(n * 3);
        const uv = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          const p = xformPos(wm, posAcc.getElement(i, []));
          pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
          const nn = nrmAcc ? xformDir(wm, nrmAcc.getElement(i, [])) : [0, 1, 0];
          nrm[i * 3] = nn[0]; nrm[i * 3 + 1] = nn[1]; nrm[i * 3 + 2] = nn[2];
          if (uvAcc) { const t = uvAcc.getElement(i, []); uv[i * 2] = t[0]; uv[i * 2 + 1] = t[1]; }
        }
        const idx = new Uint32Array(idxAcc ? idxAcc.getArray() : n);
        if (!idxAcc) for (let i = 0; i < n; i++) idx[i] = i;
        const matName = prim.getMaterial()?.getName() ?? '';
        const mat = prim.getMaterial();
        items.push({ matName, mat, pos, nrm, uv, idx, srcTris: idx.length / 3 });
      }
    }
    for (const child of node.listChildren()) visit(child);
  };
  for (const child of srcRoot.listScenes()[0].listChildren()) visit(child);

  const totalSrcTris = items.reduce((a, it) => a + it.srcTris, 0);
  console.log(`sumber: ${totalSrcTris} segitiga, ${srcRoot.listMaterials().length} material, ${srcTexs.length} tekstur`);

  // Batas skala: panjang total -> 3,91 m; lebar bodi utama (tanpa spion) -> 1,77 m.
  let allMinY = Infinity, allMaxY = -Infinity, allMinZ = Infinity, allMaxZ = -Infinity;
  let allMinX = Infinity, allMaxX = -Infinity;
  let mainBody = null;
  for (const it of items) {
    if (it.matName === 'body' && (!mainBody || it.idx.length > mainBody.idx.length)) mainBody = it;
  }
  for (const it of items) {
    const b = bboxOf(it.pos);
    if (b.minX < allMinX) allMinX = b.minX; if (b.maxX > allMaxX) allMaxX = b.maxX;
    if (b.minY < allMinY) allMinY = b.minY; if (b.maxY > allMaxY) allMaxY = b.maxY;
    if (b.minZ < allMinZ) allMinZ = b.minZ; if (b.maxZ > allMaxZ) allMaxZ = b.maxZ;
  }
  const mainBodyBox = bboxOf(mainBody.pos);
  const rawLength = allMaxZ - allMinZ;
  const rawBodyWidth = mainBodyBox.maxX - mainBodyBox.minX;
  const S = TARGET_LENGTH / rawLength;
  const XS = (TARGET_BODY_WIDTH / TARGET_LENGTH) / (rawBodyWidth / rawLength);
  const bodyCenterX = (mainBodyBox.minX + mainBodyBox.maxX) / 2;
  const centerZ = (allMinZ + allMaxZ) / 2;
  console.log(`skala S=${S.toFixed(5)} X=${XS.toFixed(5)} | bodi ${(rawBodyWidth * S * XS).toFixed(2)} × ${(rawLength * S).toFixed(2)} m, tinggi ${((allMaxY - allMinY) * S).toFixed(2)} m`);

  const finalPos = (x, y, z) => [
    (x - bodyCenterX) * S * XS,
    (y - allMinY) * S,
    (z - centerZ) * S,
  ];

  // Ban sumber punya camber (~5,5°) sehingga sumbu roda tidak sejajar sumbu X mobil.
  // Memutar roda seperti itu mengelilingi X membuat roda bergoyang (presesi). Cari
  // sumbu sebenarnya tiap roda dari normal bidang kedua dinding samping ban, luruskan
  // geometri ke sumbu X lokal, lalu simpan rotasi aslinya di node roda (wheelBase) agar
  // tampilan diam tetap sama sedangkan putaran terjadi tepat di poros roda.
  const WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
  const wheelAlign = new Map();
  // Arah poros diukur dari geometri ban sumber dalam ruang skala seragam (sebelum
  // regangan lebar bodi XS). Semua ban sumber punya kemiringan camber yang sama
  // (~5,5° dari X) dan simetris kiri-kanan.
  const rawTire = new Map(WHEEL_NAMES.map((w) => [w, []]));
  const finalTire = new Map(WHEEL_NAMES.map((w) => [w, []]));
  for (const it of items) {
    if (it.matName !== 'emzone_padanga') continue;
    for (let i = 0; i < it.pos.length; i += 3) {
      const rx = it.pos[i], ry = it.pos[i + 1], rz = it.pos[i + 2];
      const p = finalPos(rx, ry, rz);
      const wheel = wheelKeyFor(p[0], p[2]);
      rawTire.get(wheel).push(rx, ry, rz);
      finalTire.get(wheel).push(p[0], p[1], p[2]);
    }
  }
  for (const wheel of WHEEL_NAMES) {
    const raw = rawTire.get(wheel);
    const fin = finalTire.get(wheel);
    if (raw.length < 9) throw new Error(`Geometri ban ${wheel} tidak ditemukan`);
    const nr = raw.length / 3;
    // Dua dinding samping ban adalah cincin bidang tipis yang penuh 360°; normal
    // bidangnya = poros roda. Temukan batas dinding samping vs tapak dari dua celah
    // terbesar koordinat aksial (X), lalu rata-ratakan normal kedua dinding.
    const xs = new Float32Array(nr);
    for (let i = 0; i < nr; i++) xs[i] = raw[i * 3];
    xs.sort();
    let gap1 = -1, gap1i = 0, gap2 = -1, gap2i = 0;
    for (let i = 1; i < nr; i++) {
      const gap = xs[i] - xs[i - 1];
      if (gap > gap1) { gap2 = gap1; gap2i = gap1i; gap1 = gap; gap1i = i; }
      else if (gap > gap2) { gap2 = gap; gap2i = i; }
    }
    const splitLo = Math.min(gap1i, gap2i), splitHi = Math.max(gap1i, gap2i);
    const xInMax = (xs[splitLo - 1] + xs[splitLo]) / 2;
    const xOutMin = (xs[splitHi - 1] + xs[splitHi]) / 2;
    const plainCov = (pred) => {
      let cx = 0, cy = 0, cz = 0, n = 0;
      for (let i = 0; i < nr; i++) {
        if (!pred(raw[i * 3])) continue;
        cx += raw[i * 3]; cy += raw[i * 3 + 1]; cz += raw[i * 3 + 2]; n++;
      }
      if (n < 3) return null;
      cx /= n; cy /= n; cz /= n;
      const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < nr; i++) {
        if (!pred(raw[i * 3])) continue;
        const d = [raw[i * 3] - cx, raw[i * 3 + 1] - cy, raw[i * 3 + 2] - cz];
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += d[a] * d[b] / n;
      }
      let ax = minEigenvector3(cov);
      if (ax[0] < 0) ax = [-ax[0], -ax[1], -ax[2]];
      return ax;
    };
    const axIn = gap1 > 0 && gap2 > 0 ? plainCov((x) => x <= xInMax) : null;
    const axOut = gap1 > 0 && gap2 > 0 ? plainCov((x) => x >= xOutMin) : null;
    let axleRaw;
    if (axIn && axOut) {
      const l = Math.hypot(axIn[0] + axOut[0], axIn[1] + axOut[1], axIn[2] + axOut[2]) || 1;
      axleRaw = [(axIn[0] + axOut[0]) / l, (axIn[1] + axOut[1]) / l, (axIn[2] + axOut[2]) / l];
      if (axleRaw[0] < 0) axleRaw = [-axleRaw[0], -axleRaw[1], -axleRaw[2]];
    } else {
      axleRaw = plainCov(() => true);
    }
    // Regangan akhir mobil (sumbu X × XS) memetakan normal bidang roda sebagai D^-T n.
    const ax = axleRaw[0] / XS, ay = axleRaw[1], az = axleRaw[2];
    const al = Math.hypot(ax, ay, az) || 1;
    const axle = [ax / al, ay / al, az / al];
    const rot = rotationBetween(axle, [1, 0, 0]);
    // Pusat roda = titik tengah bbox seluruh ban dalam kerangka yang sudah diluruskan.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < fin.length; i += 3) {
      const dx = fin[i], dy = fin[i + 1], dz = fin[i + 2];
      const q0 = rot[0] * dx + rot[1] * dy + rot[2] * dz;
      const q1 = rot[3] * dx + rot[4] * dy + rot[5] * dz;
      const q2 = rot[6] * dx + rot[7] * dy + rot[8] * dz;
      if (q0 < minX) minX = q0; if (q0 > maxX) maxX = q0;
      if (q1 < minY) minY = q1; if (q1 > maxY) maxY = q1;
      if (q2 < minZ) minZ = q2; if (q2 > maxZ) maxZ = q2;
    }
    const localC = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
    // Kembalikan pusat ke kerangka dunia akhir (rot = matriks ortogonal, balik = transpos).
    const center = [
      rot[0] * localC[0] + rot[3] * localC[1] + rot[6] * localC[2],
      rot[1] * localC[0] + rot[4] * localC[1] + rot[7] * localC[2],
      rot[2] * localC[0] + rot[5] * localC[1] + rot[8] * localC[2],
    ];
    // Node roda menerapkan rotasi kebalikan (lokal -> pose asli di mobil).
    const inv = [rot[0], rot[3], rot[6], rot[1], rot[4], rot[7], rot[2], rot[5], rot[8]];
    const tiltDeg = (Math.acos(Math.min(1, Math.abs(axle[0]))) * 180) / Math.PI;
    console.log(`${wheel} poros miring ${tiltDeg.toFixed(2)}° dari X; pusat ${center.map((v) => v.toFixed(3)).join(', ')}`);
    wheelAlign.set(wheel, { center, rot, quat: quatFromMat(inv) });
    rawTire.get(wheel).length = 0;
    finalTire.get(wheel).length = 0;
  }

  // Sederhanakan lalu kelompokkan segitiga ke bucket "body:<Mat>" / "wheel_xx:<Mat>".
  const buckets = new Map();
  const addTri = (bucket, item, t, align) => {
    let g = buckets.get(bucket);
    if (!g) { g = { pos: [], nrm: [], uv: [], idx: [], verts: new Map() }; buckets.set(bucket, g); }
    for (let k = 0; k < 3; k++) {
      const v = item.idx[t * 3 + k];
      let p = finalPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
      let nx = item.nrm[v * 3] / XS, ny = item.nrm[v * 3 + 1], nz = item.nrm[v * 3 + 2];
      if (align) {
        const dx = p[0] - align.center[0], dy = p[1] - align.center[1], dz = p[2] - align.center[2];
        const r = align.rot;
        p = [
          r[0] * dx + r[1] * dy + r[2] * dz + align.center[0],
          r[3] * dx + r[4] * dy + r[5] * dz + align.center[1],
          r[6] * dx + r[7] * dy + r[8] * dz + align.center[2],
        ];
        const tx = r[0] * nx + r[1] * ny + r[2] * nz;
        const ty = r[3] * nx + r[4] * ny + r[5] * nz;
        const tz = r[6] * nx + r[7] * ny + r[8] * nz;
        nx = tx; ny = ty; nz = tz;
      }
      const nl = Math.hypot(nx, ny, nz) || 1;
      const n = [nx / nl, ny / nl, nz / nl];
      const u = item.uv[v * 2], vv = item.uv[v * 2 + 1];
      const key = `${p[0].toFixed(5)},${p[1].toFixed(5)},${p[2].toFixed(5)}|${n[0].toFixed(3)},${n[1].toFixed(3)},${n[2].toFixed(3)}|${u.toFixed(4)},${vv.toFixed(4)}`;
      let vi = g.verts.get(key);
      if (vi === undefined) {
        vi = g.pos.length / 3;
        g.verts.set(key, vi);
        g.pos.push(p[0], p[1], p[2]);
        g.nrm.push(n[0], n[1], n[2]);
        g.uv.push(u, vv);
      }
      g.idx.push(vi);
    }
  };

  // Pisahkan cakram rem (berputar) dari kaliper (diam di body) sebelum decimation.
  const workItems = [];
  for (const it of items) {
    if (it.matName !== 'BRAKES') { workItems.push(it); continue; }
    const discTris = [], caliperTris = [];
    for (const comp of componentsOf(it)) {
      const isDisc = Math.max(comp.maxY - comp.minY, comp.maxZ - comp.minZ) >= 0.85;
      (isDisc ? discTris : caliperTris).push(...comp.tris);
    }
    workItems.push({ ...subsetItem(it, discTris), matName: 'BRAKES_DISC' });
    workItems.push({ ...subsetItem(it, caliperTris), matName: 'BRAKES_CALIPER' });
  }

  for (const rawItem of workItems) {
    const simp = SIMPLIFY[rawItem.matName];
    const item = simp ? simplifyItem(rawItem, simp.ratio, simp.error, simp.weld) : rawItem;
    const triCount = item.idx.length / 3;
    const matName = item.matName;

    if (WHEEL_MATS.has(matName)) {
      const role = matName === 'emzone_padanga' ? 'Tire' : 'Rim';
      for (let t = 0; t < triCount; t++) {
        const v = item.idx[t * 3];
        // Kunci roda memakai koordinat sumber (sebelum rotasi penyelarasan).
        const p0 = finalPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
        const wheel = wheelKeyFor(p0[0], p0[2]);
        addTri(`${wheel}:${role}`, item, t, wheelAlign.get(wheel));
      }
    } else if (matName === 'BRAKES_DISC') {
      for (const comp of componentsOf(item)) {
        const cx = (comp.minX + comp.maxX) / 2;
        const cz = (comp.minZ + comp.maxZ) / 2;
        const wheel = wheelKeyFor(cx, cz);
        for (const t of comp.tris) addTri(`${wheel}:Brake`, item, t, wheelAlign.get(wheel));
      }
    } else if (matName === 'BRAKES_CALIPER') {
      for (let t = 0; t < triCount; t++) addTri('body:Trim', item, t);
    } else if (matName === 'LIGHTS_lod0') {
      for (let t = 0; t < triCount; t++) {
        const a = item.idx[t * 3], b = item.idx[t * 3 + 1], c = item.idx[t * 3 + 2];
        const cy = (item.pos[a * 3 + 1] + item.pos[b * 3 + 1] + item.pos[c * 3 + 1]) / 3;
        const cz = (item.pos[a * 3 + 2] + item.pos[b * 3 + 2] + item.pos[c * 3 + 2]) / 3;
        const role = cz > 0 ? 'body:Headlight' : cy > 3.2 ? 'body:BrakeLight' : 'body:Taillight';
        addTri(role, item, t);
      }
    } else {
      const target = BODY_TARGET[matName];
      if (!target) throw new Error(`Material sumber tidak dipetakan: "${matName}"`);
      for (let t = 0; t < triCount; t++) addTri(`body:${target}`, item, t);
    }
  }

  // Normal semua bucket dihitung ulang setelah decimation + transformasi akhir:
  // normal hasil simplifikasi tidak lagi cocok dengan geometri yang bergeser.
  for (const g of buckets.values()) recomputeCreaseNormals(g, 35);

  // Pivot roda = pusat lingkaran ban yang sudah diluruskan.
  const wheelPivot = new Map();
  for (const wheel of WHEELS) {
    wheelPivot.set(wheel, wheelAlign.get(wheel).center);
  }

  // Profil radial tiap roda (koordinat lokal terpusat pivot): tarik pelek & bead ban
  // ke dalam agar dinding samping lebih tebal, tanpa menggeser diameter luar ban.
  const wheelDeform = new Map();
  for (const wheel of WHEELS) {
    const pivot = wheelPivot.get(wheel);
    const radialRange = (role) => {
      const g = buckets.get(`${wheel}:${role}`);
      let min = Infinity, max = -Infinity;
      if (g) {
        for (let i = 0; i < g.pos.length; i += 3) {
          const r = Math.hypot(g.pos[i + 1] - pivot[1], g.pos[i + 2] - pivot[2]);
          if (r < min) min = r;
          if (r > max) max = r;
        }
      }
      return { min, max };
    };
    const tire = radialRange('Tire');
    const rim = radialRange('Rim');
    if (!Number.isFinite(tire.max) || !Number.isFinite(rim.max)) continue;
    const outerR = tire.max;
    const shoulderR = outerR * TIRE_SHOULDER_RATIO;
    const rimOuterR = outerR * (1 - TIRE_SIDEWALL_RATIO);
    const rimScale = rimOuterR / rim.max;
    // Pertahankan tumpang-tindih bibir pelek dengan bead ban seperti sumber (~7 mm).
    const tireInnerR = rimOuterR - (rim.max - tire.min);
    const tireK = (shoulderR - tireInnerR) / (shoulderR - tire.min);
    wheelDeform.set(wheel, { tireMinR: tire.min, shoulderR, tireK, rimScale });
    console.log(`${wheel} profil ban: dinding samping ${((outerR - rim.max) * 1000).toFixed(0)} -> ${((outerR - rimOuterR) * 1000).toFixed(0)} mm, pelek R ${(rim.max * 1000).toFixed(0)} -> ${(rimOuterR * 1000).toFixed(0)} mm`);
  }

  // Dokumen tujuan.
  const dstDoc = new Document();
  const dstRoot = dstDoc.getRoot();
  const buffer = dstDoc.createBuffer();
  const scene = dstDoc.createScene('player_car');
  const carNode = dstDoc.createNode('car_player');
  scene.addChild(carNode);

  let hasKtx2 = false;
  const texCache = new Map();
  async function encodeTexture(srcTex, maxSize) {
    const srcIndex = srcTexs.indexOf(srcTex);
    const key = `${srcIndex}:${maxSize}`;
    if (texCache.has(key)) return texCache.get(key);
    const { data, info } = await sharp(srcTex.getImage())
      .resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ktx2 = await encodeToKTX2(new Uint8Array(data), {
      isUASTC: false,
      enableDebug: false,
      qualityLevel: 128,
      generateMipmap: true,
      needSupercompression: true,
      imageDecoder: async () => ({ width: info.width, height: info.height, data: new Uint8Array(data) }),
    });
    if (!hasKtx2) {
      dstDoc.createExtension(KHRTextureBasisu).setRequired(true);
      hasKtx2 = true;
    }
    const tex = dstDoc.createTexture(`tex_${srcIndex}_${info.width}`).setImage(new Uint8Array(ktx2)).setMimeType('image/ktx2');
    texCache.set(key, tex);
    return tex;
  }

  const dstMats = new Map();
  async function buildMaterials(specs) {
    for (const spec of specs) {
      const m = dstDoc.createMaterial(spec.name)
        .setBaseColorFactor(spec.base)
        .setMetallicFactor(spec.metal)
        .setRoughnessFactor(spec.rough)
        .setDoubleSided(Boolean(spec.doubleSided));
      if (spec.alphaMode) m.setAlphaMode(spec.alphaMode);
      if (spec.name === 'Headlight' || spec.name === 'Taillight' || spec.name === 'BrakeLight') m.setEmissiveFactor([1, 0.05, 0.02]);
      if (spec.tex !== undefined) {
        const tex = await encodeTexture(srcTexs[spec.tex], spec.texMax);
        m.setBaseColorTexture(tex);
      }
      dstMats.set(spec.name, m);
    }
  }
  await buildMaterials(BODY_SPECS);
  await buildMaterials(WHEEL_SPECS);

  function buildPrimitive(bucket, spec, pivot, wheel) {
    const g = buckets.get(bucket);
    const positions = new Float32Array(g.pos.length);
    const normals = new Float32Array(g.nrm);
    const deform = wheel && (spec.name === 'Tire' || spec.name === 'Rim') ? wheelDeform.get(wheel) : null;
    for (let i = 0; i < g.pos.length; i += 3) {
      const lx = g.pos[i] - pivot[0];
      let ly = g.pos[i + 1] - pivot[1];
      let lz = g.pos[i + 2] - pivot[2];
      if (deform && spec.name === 'Rim') {
        // Skala radial isotropik di bidang YZ (sumbu putar X tidak berubah).
        ly *= deform.rimScale;
        lz *= deform.rimScale;
        normals[i + 1] /= deform.rimScale;
        normals[i + 2] /= deform.rimScale;
        const nl = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
        if (nl > 1e-8) {
          normals[i] /= nl; normals[i + 1] /= nl; normals[i + 2] /= nl;
        }
      } else if (deform && spec.name === 'Tire') {
        const r = Math.hypot(ly, lz);
        if (r > 1e-6 && r > deform.tireMinR && r < deform.shoulderR) {
          const k = deform.tireK;
          const rNew = deform.shoulderR - (deform.shoulderR - r) * k;
          const q = rNew / r;
          const ey = ly / r, ez = lz / r;
          const ny = normals[i + 1], nz = normals[i + 2];
          const nr = ny * ey + nz * ez;
          const ty = -ez, tz = ey;
          const nt = ny * ty + nz * tz;
          // Jacobian radial (k) dan tangensial (q) pada bidang YZ; normal = J^-T n.
          normals[i + 1] = (nr / k) * ey + (nt / q) * ty;
          normals[i + 2] = (nr / k) * ez + (nt / q) * tz;
          const nl = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
          if (nl > 1e-8) {
            normals[i] /= nl; normals[i + 1] /= nl; normals[i + 2] /= nl;
          }
          ly *= q;
          lz *= q;
        }
      }
      positions[i] = lx;
      positions[i + 1] = ly;
      positions[i + 2] = lz;
    }
    const prim = dstDoc.createPrimitive();
    prim.setAttribute('POSITION', dstDoc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
    prim.setAttribute('NORMAL', dstDoc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer));
    prim.setAttribute('TEXCOORD_0', dstDoc.createAccessor().setType('VEC2').setArray(new Float32Array(g.uv)).setBuffer(buffer));
    const idxArr = g.idx.length && g.pos.length / 3 > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx);
    prim.setIndices(dstDoc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer));
    prim.setMaterial(dstMats.get(spec.name));
    return prim;
  }

  function buildNode(name, specs, prefix, pivot, wheel) {
    const mesh = dstDoc.createMesh(`${name}_mesh`);
    for (const spec of specs) {
      const bucket = `${prefix}:${spec.name}`;
      if (!buckets.has(bucket)) continue;
      mesh.addPrimitive(buildPrimitive(bucket, spec, pivot, wheel));
    }
    const node = dstDoc.createNode(name);
    if (pivot[0] || pivot[1] || pivot[2]) node.setTranslation(pivot);
    if (wheelAlign.has(name)) node.setRotation(wheelAlign.get(name).quat);
    node.setMesh(mesh);
    return node;
  }

  carNode.addChild(buildNode('body', BODY_SPECS, 'body', [0, 0, 0], null));
  for (const wheel of WHEELS) {
    const pivot = wheelPivot.get(wheel);
    carNode.addChild(buildNode(wheel, WHEEL_SPECS, wheel, pivot, wheel));
  }

  await dstDoc.transform(prune());
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  await io.write(OUT_PATH, dstDoc);

  let outTris = 0;
  for (const mesh of dstRoot.listMeshes()) {
    for (const prim of mesh.listPrimitives()) outTris += prim.getIndices().getCount() / 3;
  }
  const stat = fs.statSync(OUT_PATH);
  const prims = dstRoot.listMeshes().reduce((a, m) => a + m.listPrimitives().length, 0);
  const mats = dstRoot.listMaterials().map((m) => m.getName());
  console.log(`${OUT_PATH} | ${outTris} segitiga | ${prims} primitif | ${mats.length} material (${mats.join(', ')}) | ${dstRoot.listTextures().length} tekstur KTX2`);
  console.log(`file ${(stat.size / 1024).toFixed(0)} KB | body prim: ${BODY_SPECS.map((s) => `${s.name}:${Math.round((buckets.get(`body:${s.name}`)?.idx.length ?? 0) / 3)}`).join(' ')}`);
  for (const wheel of WHEELS) {
    const p = wheelPivot.get(wheel).map((v) => +v.toFixed(3));
    const counts = WHEEL_SPECS.map((s) => `${s.name}:${Math.round((buckets.get(`${wheel}:${s.name}`)?.idx.length ?? 0) / 3)}`).join(' ');
    console.log(`${wheel} (${WHEEL_LABEL[wheel]}) pivot ${p.join(', ')} | ${counts}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
