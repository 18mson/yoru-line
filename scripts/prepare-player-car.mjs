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
 * Geser kaca cermin tengah ke arah pengemudi (-Z) agar berada di depan panel Interior
 * yang menutupi tepi atasnya; tanpa ini pantulan cermin tampak terpotong diagonal.
 */
const CENTER_MIRROR_OFFSET_M = 0.003;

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
  RK_chrome_OUTER: { ratio: 0.25, error: 0.002, weld: 'position' },
  RK_chrome_INNER: { ratio: 0.08, error: 0.015, weld: 'position' },
  INTERIOR_LOD0: { ratio: 0.12, error: 0.01 },
  // Setir dipecah dari interior sebelum decimation: rim tipis butuh budget lebih besar dari kabin.
  STEER_RING: { ratio: 0.42, error: 0.001 },
  STEER_HUB: { ratio: 0.14, error: 0.004 },
  plastic2: { ratio: 0.2, error: 0.005 },
  NODAMAGE_LOD0: { ratio: 0.22, error: 0.003 },
  LIGHTS_lod0: { ratio: 0.24, error: 0.02 },
  BRAKES_DISC: { ratio: 0.65, error: 0.003, weld: 'position' },
  BRAKES_CALIPER: { ratio: 0.05, error: 0.08 },
  'rim.002': { ratio: 0.32, error: 0.005, weld: 'position' },
  'plastic.002': { ratio: 0.27, error: 0.02 },
  'rubber_trim.002': { ratio: 0.1, error: 0.1 },
  chrome: { ratio: 0.42, error: 0.02 },
  metal2: { ratio: 0.15, error: 0.05 },
  black: { ratio: 0.3, error: 0.03 },
  'chrome.002': { ratio: 0.42, error: 0.02 },
  undercarriage: { ratio: 0.2, error: 0.08 },
  'Material.002': { ratio: 0.15, error: 0.04 },
  redglass: { ratio: 0.35, error: 0.02 },
  'glass2.001': { ratio: 0.45, error: 0.02 },
  'window.001': { ratio: 0.55, error: 0.02 },
  black_glass: { ratio: 0.5, error: 0.02 },
  'inner_rim.001': { ratio: 0.35, error: 0.01, weld: 'position' },
  'Material.003': { ratio: 0.25, error: 0.02 },
  'Material.000': { ratio: 0.5, error: 0.02 },
  wood: { ratio: 0.4, error: 0.02 },
  detail_glass_red: { ratio: 0.55, error: 0.02 },
  RK_rubber_black: { ratio: 0.05, error: 0.04 },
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
  mirror: 'Mirror',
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
  { name: 'Mirror', base: [0.85, 0.88, 0.93, 1], metal: 1, rough: 0.04, doubleSided: true },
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

/**
 * Geser komponen cermin tengah (komponen Mirror di dekat sumbu tengah bodi) sejauh
 * `offsetMeters` ke arah pengemudi (-Z) di ruang final. Komponen spion kiri/kanan tetap.
 */
function shiftCenterMirror(item, offsetMeters, bodyCenterX, scaleS, scaleXS) {
  const pos = item.pos.slice();
  const dz = offsetMeters / scaleS;
  for (const comp of componentsOf(item)) {
    const cxFinal = (((comp.minX + comp.maxX) / 2) - bodyCenterX) * scaleS * scaleXS;
    if (Math.abs(cxFinal) > 0.3) continue;
    const verts = new Set();
    for (const t of comp.tris) {
      for (let k = 0; k < 3; k++) verts.add(item.idx[t * 3 + k]);
    }
    for (const v of verts) pos[v * 3 + 2] -= dz;
  }
  return { ...item, pos };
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
 * Komponen terhubung dengan welding posisi (abaikan normal/UV), dipakai untuk memilah
 * bagian setir dari material Interior yang memiliki banyak seam atribut.
 */
function weldedComponentsOf(item, quant = 1e-3) {
  const n = item.pos.length / 3;
  const keyToId = new Map();
  const weldOf = new Int32Array(n);
  const rep = [];
  for (let i = 0; i < n; i++) {
    const x = item.pos[i * 3], y = item.pos[i * 3 + 1], z = item.pos[i * 3 + 2];
    const key = `${Math.round(x / quant)},${Math.round(y / quant)},${Math.round(z / quant)}`;
    let id = keyToId.get(key);
    if (id === undefined) {
      id = rep.length;
      keyToId.set(key, id);
      rep.push([x, y, z]);
    }
    weldOf[i] = id;
  }
  const parent = new Int32Array(rep.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const triCount = item.idx.length / 3;
  for (let t = 0; t < triCount; t++) {
    union(weldOf[item.idx[t * 3]], weldOf[item.idx[t * 3 + 1]]);
    union(weldOf[item.idx[t * 3 + 1]], weldOf[item.idx[t * 3 + 2]]);
  }
  const map = new Map();
  for (let t = 0; t < triCount; t++) {
    const root = find(weldOf[item.idx[t * 3]]);
    let c = map.get(root);
    if (!c) {
      c = { tris: [], ids: new Set(), minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
      map.set(root, c);
    }
    c.tris.push(t);
    for (let k = 0; k < 3; k++) {
      const id = weldOf[item.idx[t * 3 + k]];
      if (c.ids.has(id)) continue;
      c.ids.add(id);
      const p = rep[id];
      if (p[0] < c.minX) c.minX = p[0]; if (p[0] > c.maxX) c.maxX = p[0];
      if (p[1] < c.minY) c.minY = p[1]; if (p[1] > c.maxY) c.maxY = p[1];
      if (p[2] < c.minZ) c.minZ = p[2]; if (p[2] > c.maxZ) c.maxZ = p[2];
    }
  }
  return { comps: [...map.values()], rep };
}

function solve3(m, rhs) {
  const a = m.map((row, i) => [...row, rhs[i]]);
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(a[r][i]) > Math.abs(a[piv][i])) piv = r;
    [a[i], a[piv]] = [a[piv], a[i]];
    for (let r = i + 1; r < 3; r++) {
      const f = a[r][i] / a[i][i];
      for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c];
    }
  }
  const out = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let sum = a[i][3];
    for (let j = i + 1; j < 3; j++) sum -= a[i][j] * out[j];
    out[i] = sum / a[i][i];
  }
  return out;
}

function pcaNormal(points) {
  const n = points.length;
  const mean = [0, 0, 0];
  for (const p of points) for (let j = 0; j < 3; j++) mean[j] += p[j] / n;
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = [p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += (d[a] * d[b]) / n;
  }
  let axis = minEigenvector3(cov);
  if (axis[2] < 0) axis = axis.map((v) => -v);
  return { mean, normal: axis };
}

/**
 * Pasang bidang & pusat setir dari cincin (rim + palang) di ruang final:
 * pusat lingkaran rim, normal bidang (menghadap depan-atas), serta basis ortogonal.
 */
function fitSteerRing(pts, roughCenter) {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  let center = roughCenter.slice();
  let outer = pts.filter((p) => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]) > 0.12);
  let N = pcaNormal(outer).normal;
  let U = norm(sub([1, 0, 0], mul(N, N[0])));
  let V = norm(cross(N, U));
  let radius = 0;
  for (let it = 0; it < 6; it++) {
    const uv = pts.map((p) => { const d = sub(p, center); return [dot(d, U), dot(d, V)]; });
    const ring = uv.filter((q) => Math.hypot(q[0], q[1]) > 0.12);
    let Su = 0, Sv = 0, Suu = 0, Svv = 0, Suv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
    for (const [u, v] of ring) {
      Su += u; Sv += v; Suu += u * u; Svv += v * v; Suv += u * v;
      Suuu += u * u * u; Svvv += v * v * v; Suvv += u * v * v; Svuu += v * u * u;
    }
    const [A, B, C] = solve3(
      [[Suu, Suv, Su], [Suv, Svv, Sv], [Su, Sv, ring.length]],
      [Suuu + Suvv, Svvv + Svuu, Suu + Svv],
    );
    const cx = A / 2, cy = B / 2;
    radius = Math.sqrt(Math.max(0, C + cx * cx + cy * cy));
    center = add(center, add(mul(U, cx), mul(V, cy)));
    const ringPts = pts.filter((p) => {
      const d = sub(p, center);
      return Math.hypot(dot(d, U), dot(d, V)) > 0.12;
    });
    N = pcaNormal(ringPts).normal;
    U = norm(sub([1, 0, 0], mul(N, N[0])));
    V = norm(cross(N, U));
  }
  // Sumbu lokal node: X = U (kiri mobil), Y = -V (bawah bidang), Z = -N (menghadap pengemudi).
  // Rotasi positif terhadap Z lokal = setir berputar ke kiri (berlawanan jarum jam dari kokpit).
  const Z = mul(N, -1);
  const Y = mul(V, -1);
  return { center, normal: N, radius, xAxis: U, yAxis: Y, zAxis: Z };
}

/**
 * Pisahkan material Interior menjadi setir (ring+palang, hub depan) dan interior diam.
 * Komponen cincin & hub diukur di ruang final agar ambang sama dengan hasil generator.
 */
function splitInteriorSteer(item, finalPos) {
  const { comps, rep } = weldedComponentsOf(item);
  const info = comps.map((c) => {
    const lo = finalPos(c.minX, c.minY, c.minZ);
    const hi = finalPos(c.maxX, c.maxY, c.maxZ);
    return {
      comp: c,
      tris: c.tris.length,
      min: lo,
      max: hi,
      span: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
      center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
    };
  });
  const ringInfo = info
    .filter((c) => c.center[0] > 0.25 && c.center[0] < 0.45 && c.center[1] > 0.5 && c.center[1] < 0.72
      && c.span[0] > 0.3 && c.span[2] < 0.16 && c.tris > 500)
    .sort((a, b) => b.tris - a.tris)[0];
  const hubColInfo = info
    .filter((c) => c !== ringInfo && c.center[0] > 0.28 && c.center[0] < 0.42 && c.center[1] > 0.5 && c.center[1] < 0.72
      && c.span[0] < 0.25 && c.span[2] > 0.25 && c.tris > 500)
    .sort((a, b) => b.tris - a.tris)[0];
  if (!ringInfo || !hubColInfo) throw new Error('Komponen setir (rim/hub) tidak ditemukan di Interior');

  const ringPts = [...ringInfo.comp.ids].map((id) => finalPos(rep[id][0], rep[id][1], rep[id][2]));
  const rough = [
    (ringInfo.min[0] + ringInfo.max[0]) / 2,
    (ringInfo.min[1] + ringInfo.max[1]) / 2,
    (ringInfo.min[2] + ringInfo.max[2]) / 2,
  ];
  const fit = fitSteerRing(ringPts, rough);

  // Hub + palang + batang kemudi ikut berputar bersama setir: batang simetris terhadap
  // sumbu putar dan sebagian besar tersembunyi di dashboard, sedangkan memotongnya dari
  // hub meninggalkan tepi terbuka yang ikut berputar relatif terhadap bodi.
  const hubTris = hubColInfo.comp.tris;

  const used = new Set([...ringInfo.comp.tris, ...hubColInfo.comp.tris]);
  const restTris = [];
  for (let t = 0; t < item.idx.length / 3; t++) if (!used.has(t)) restTris.push(t);

  const ringItem = { ...subsetItem(item, ringInfo.comp.tris), matName: 'STEER_RING', steerPart: true };
  const hubItem = { ...subsetItem(item, hubTris), matName: 'STEER_HUB', steerPart: true };
  const restItem = { ...subsetItem(item, restTris), matName: 'INTERIOR_LOD0' };
  console.log(`setir: ring ${ringInfo.tris} tris, hub+palang+batang ${hubTris.length}; pusat [${fit.center.map((v) => v.toFixed(4)).join(', ')}], sumbu [${fit.zAxis.map((v) => v.toFixed(4)).join(', ')}], jari ${fit.radius.toFixed(4)} m`);
  return { items: [ringItem, hubItem, restItem], align: fit };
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

  const uniPos = (x, y, z) => [
    (x - bodyCenterX) * S,
    (y - allMinY) * S,
    (z - centerZ) * S,
  ];

  const finalPos = (x, y, z) => [
    (x - bodyCenterX) * S * XS,
    (y - allMinY) * S,
    (z - centerZ) * S,
  ];

  // Pisahkan cakram rem (berputar) dari kaliper (diam di body) sebelum pengukuran & decimation.
  // Material Interior juga dipecah: cincin+palang & hub setir menjadi node steer_wheel,
  // batang kemudi dan kabin tetap di body.
  const preSplitItems = [];
  let steerAlign = null;
  for (const it of items) {
    if (it.matName === 'INTERIOR_LOD0' && !steerAlign) {
      const split = splitInteriorSteer(it, finalPos);
      steerAlign = split.align;
      preSplitItems.push(...split.items);
      continue;
    }
    if (it.matName !== 'BRAKES') { preSplitItems.push(it); continue; }
    const discTris = [], caliperTris = [];
    for (const comp of componentsOf(it)) {
      const isDisc = Math.max(comp.maxY - comp.minY, comp.maxZ - comp.minZ) >= 0.85;
      (isDisc ? discTris : caliperTris).push(...comp.tris);
    }
    preSplitItems.push({ ...subsetItem(it, discTris), matName: 'BRAKES_DISC' });
    preSplitItems.push({ ...subsetItem(it, caliperTris), matName: 'BRAKES_CALIPER' });
  }
  if (!steerAlign) throw new Error('Material INTERIOR_LOD0 tidak ditemukan');

  // Roda sumber punya camber tepat ±5,00° sehingga sumbu roda tidak sejajar sumbu X mobil.
  // Ukur poros silinder roda dari barrel velg krom (`RK_chrome`) di ruang skala seragam (`uniPos`)
  // SEBELUM regangan lebar bodi `XS`, agar penampang lingkaran tidak terdistorsi menjadi elips.
  // Pusatkan juga Tire, Rim, dan Brake secara konsentris ke sumbu putar yang sama.
  const WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
  const wheelAlign = new Map();
  const uniRim = new Map(WHEEL_NAMES.map((w) => [w, []]));
  const uniTire = new Map(WHEEL_NAMES.map((w) => [w, []]));
  const uniDisc = new Map(WHEEL_NAMES.map((w) => [w, []]));
  for (const it of preSplitItems) {
    const dest = it.matName === 'RK_chrome'
      ? uniRim
      : it.matName === 'emzone_padanga'
        ? uniTire
        : it.matName === 'BRAKES_DISC'
          ? uniDisc
          : null;
    if (!dest) continue;
    for (let i = 0; i < it.pos.length; i += 3) {
      const u = uniPos(it.pos[i], it.pos[i + 1], it.pos[i + 2]);
      dest.get(wheelKeyFor(u[0], u[2])).push(u[0], u[1], u[2]);
    }
  }

  const rotateArr = (rot, arr) => {
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      out[i] = rot[0] * x + rot[1] * y + rot[2] * z;
      out[i + 1] = rot[3] * x + rot[4] * y + rot[5] * z;
      out[i + 2] = rot[6] * x + rot[7] * y + rot[8] * z;
    }
    return out;
  };

  for (const wheel of WHEEL_NAMES) {
    const rimPts = uniRim.get(wheel);
    const tirePts = uniTire.get(wheel);
    const discPts = uniDisc.get(wheel);
    if (rimPts.length < 9 || tirePts.length < 9) {
      throw new Error(`Geometri roda ${wheel} tidak lengkap`);
    }
    const nr = rimPts.length / 3;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < rimPts.length; i += 3) {
      cx += rimPts[i]; cy += rimPts[i + 1]; cz += rimPts[i + 2];
    }
    cx /= nr; cy /= nr; cz /= nr;
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < rimPts.length; i += 3) {
      const d = [rimPts[i] - cx, rimPts[i + 1] - cy, rimPts[i + 2] - cz];
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += (d[a] * d[b]) / nr;
    }
    let axleUni = minEigenvector3(cov);
    if (axleUni[0] < 0) axleUni = [-axleUni[0], -axleUni[1], -axleUni[2]];
    const rot = rotationBetween(axleUni, [1, 0, 0]);

    const tireBox = bboxOf(rotateArr(rot, tirePts));
    const rimBox = bboxOf(rotateArr(rot, rimPts));
    const tireCenter = [
      (tireBox.minX + tireBox.maxX) / 2,
      (tireBox.minY + tireBox.maxY) / 2,
      (tireBox.minZ + tireBox.maxZ) / 2,
    ];
    const rimCenterYZ = [(rimBox.minY + rimBox.maxY) / 2, (rimBox.minZ + rimBox.maxZ) / 2];
    const discCenterYZ = discPts.length >= 9
      ? (() => {
          const db = bboxOf(rotateArr(rot, discPts));
          return [(db.minY + db.maxY) / 2, (db.minZ + db.maxZ) / 2];
        })()
      : rimCenterYZ;

    // Kembalikan pusat ban ke ruang mobil seragam, lalu geser posisi X dengan faktor track XS.
    const worldUni = [
      rot[0] * tireCenter[0] + rot[3] * tireCenter[1] + rot[6] * tireCenter[2],
      rot[1] * tireCenter[0] + rot[4] * tireCenter[1] + rot[7] * tireCenter[2],
      rot[2] * tireCenter[0] + rot[5] * tireCenter[1] + rot[8] * tireCenter[2],
    ];
    const center = [worldUni[0] * XS, worldUni[1], worldUni[2]];

    // Kemiringan camber node di ruang mobil yang sudah dilebarkan XS (selaras garis fender).
    const ax = axleUni[0] / XS, ay = axleUni[1], az = axleUni[2];
    const al = Math.hypot(ax, ay, az) || 1;
    const axleCar = [ax / al, ay / al, az / al];
    const rotCar = rotationBetween([1, 0, 0], axleCar);
    const tiltDeg = (Math.acos(Math.min(1, Math.abs(axleCar[0]))) * 180) / Math.PI;
    console.log(`${wheel} poros miring ${tiltDeg.toFixed(2)}° dari X; pusat ${center.map((v) => v.toFixed(3)).join(', ')}`);
    wheelAlign.set(wheel, {
      center,
      rot,
      tireCenterX: tireCenter[0],
      centerYZByRole: {
        Tire: [tireCenter[1], tireCenter[2]],
        Rim: rimCenterYZ,
        Brake: discCenterYZ,
      },
      quat: quatFromMat(rotCar),
    });
  }

  // Pecah material roda per-roda (dan pisahkan bibir luar vs barrel dalam RK_chrome)
  // SEBELUM decimation agar toleransi error meshoptimizer berlaku pada skala satu roda
  // (bukan bentang 4 roda) sehingga keliling bibir velg tetap bulat & simetris.
  const workItems = [];
  for (const it of preSplitItems) {
    if (WHEEL_MATS.has(it.matName) || it.matName === 'BRAKES_DISC') {
      const byWheel = new Map(WHEEL_NAMES.map((w) => [w, []]));
      const triCount = it.idx.length / 3;
      for (let t = 0; t < triCount; t++) {
        const v = it.idx[t * 3];
        const u = uniPos(it.pos[v * 3], it.pos[v * 3 + 1], it.pos[v * 3 + 2]);
        byWheel.get(wheelKeyFor(u[0], u[2])).push(t);
      }
      for (const [wheel, tris] of byWheel) {
        if (!tris.length) continue;
        const sub = subsetItem(it, tris);
        if (it.matName === 'RK_chrome') {
          const comps = componentsOf(sub);
          if (comps.length >= 2) {
            const absX = (c) => Math.abs((c.minX + c.maxX) / 2 - bodyCenterX);
            comps.sort((a, b) => absX(b) - absX(a));
            workItems.push({ ...subsetItem(sub, comps[0].tris), matName: 'RK_chrome_OUTER', wheel, role: 'Rim' });
            const innerTris = [];
            for (let ci = 1; ci < comps.length; ci++) innerTris.push(...comps[ci].tris);
            workItems.push({ ...subsetItem(sub, innerTris), matName: 'RK_chrome_INNER', wheel, role: 'Rim' });
            continue;
          }
        }
        const role = it.matName === 'emzone_padanga'
          ? 'Tire'
          : it.matName === 'BRAKES_DISC'
            ? 'Brake'
            : 'Rim';
        workItems.push({ ...sub, wheel, role });
      }
    } else {
      workItems.push(it);
    }
  }

  // Sederhanakan lalu kelompokkan segitiga ke bucket "body:<Mat>" / "wheel_xx:<Mat>".
  const buckets = new Map();
  const addTri = (bucket, item, t, align, role, steer) => {
    let g = buckets.get(bucket);
    if (!g) { g = { pos: [], nrm: [], uv: [], idx: [], verts: new Map() }; buckets.set(bucket, g); }
    for (let k = 0; k < 3; k++) {
      const v = item.idx[t * 3 + k];
      let p;
      let nx, ny, nz;
      if (steer) {
        // Koordinat lokal node steer_wheel: X=U (kiri), Y=-V (bawah), Z=-N (ke pengemudi).
        const fp = finalPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
        const d = [fp[0] - steer.center[0], fp[1] - steer.center[1], fp[2] - steer.center[2]];
        const axes = [steer.xAxis, steer.yAxis, steer.zAxis];
        const rnx = item.nrm[v * 3] / XS, rny = item.nrm[v * 3 + 1], rnz = item.nrm[v * 3 + 2];
        p = axes.map((ax) => d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]);
        nx = axes[0][0] * rnx + axes[0][1] * rny + axes[0][2] * rnz;
        ny = axes[1][0] * rnx + axes[1][1] * rny + axes[1][2] * rnz;
        nz = axes[2][0] * rnx + axes[2][1] * rny + axes[2][2] * rnz;
      } else if (align) {
        const u = uniPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
        const r = align.rot;
        const ux = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
        const uy = r[3] * u[0] + r[4] * u[1] + r[5] * u[2];
        const uz = r[6] * u[0] + r[7] * u[1] + r[8] * u[2];
        const cyz = align.centerYZByRole[role];
        p = [
          align.center[0] + (ux - align.tireCenterX) * XS,
          align.center[1] + (uy - cyz[0]),
          align.center[2] + (uz - cyz[1]),
        ];
        const rnx = item.nrm[v * 3], rny = item.nrm[v * 3 + 1], rnz = item.nrm[v * 3 + 2];
        nx = (r[0] * rnx + r[1] * rny + r[2] * rnz) / XS;
        ny = r[3] * rnx + r[4] * rny + r[5] * rnz;
        nz = r[6] * rnx + r[7] * rny + r[8] * rnz;
      } else {
        p = finalPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
        nx = item.nrm[v * 3] / XS;
        ny = item.nrm[v * 3 + 1];
        nz = item.nrm[v * 3 + 2];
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

  for (const rawItem of workItems) {
    const simp = SIMPLIFY[rawItem.matName];
    const item = simp ? simplifyItem(rawItem, simp.ratio, simp.error, simp.weld) : rawItem;
    const triCount = item.idx.length / 3;
    const matName = item.matName;

    if (rawItem.steerPart) {
      for (let t = 0; t < triCount; t++) addTri('steer_wheel:Interior', item, t, null, null, steerAlign);
    } else if (rawItem.wheel) {
      const align = wheelAlign.get(rawItem.wheel);
      for (let t = 0; t < triCount; t++) {
        addTri(`${rawItem.wheel}:${rawItem.role}`, item, t, align, rawItem.role);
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
    } else if (matName === 'mirror') {
      const shifted = shiftCenterMirror(item, CENTER_MIRROR_OFFSET_M, bodyCenterX, S, XS);
      for (let t = 0; t < triCount; t++) addTri('body:Mirror', shifted, t);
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
  // steer_wheel: geometri sudah dalam basis lokal (X=kiri, Y=bawah, Z=ke pengemudi);
  // node menyimpan translasi pusat setir + rotasi dasar, sehingga sumbu putar = Z lokal.
  const steerSpec = BODY_SPECS.find((sp) => sp.name === 'Interior');
  const steerNode = buildNode('steer_wheel', [steerSpec], 'steer_wheel', [0, 0, 0], null);
  steerNode.setTranslation(steerAlign.center);
  steerNode.setRotation(quatFromMat([
    steerAlign.xAxis[0], steerAlign.yAxis[0], steerAlign.zAxis[0],
    steerAlign.xAxis[1], steerAlign.yAxis[1], steerAlign.zAxis[1],
    steerAlign.xAxis[2], steerAlign.yAxis[2], steerAlign.zAxis[2],
  ]));
  carNode.addChild(steerNode);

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
  console.log(`steer_wheel pusat ${steerAlign.center.map((v) => +v.toFixed(4)).join(', ')} | Interior:${Math.round((buckets.get('steer_wheel:Interior')?.idx.length ?? 0) / 3)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
