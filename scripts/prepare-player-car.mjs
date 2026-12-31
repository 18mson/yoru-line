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
  emzone_padanga: { ratio: 0.3, error: 0.05, weld: 'position' },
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
  reflector: 'TaillightRed',
  reverse_light_lod0: 'TaillightRed',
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
  { name: 'TaillightRed', base: [0.36, 0.01, 0.01, 1], metal: 0, rough: 0.2, doubleSided: true },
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
 * atau posisi saja untuk ban) digabung lebih dulu, lalu atribut yang masih terpakai dikompaksi.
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

  // Sederhanakan lalu kelompokkan segitiga ke bucket "body:<Mat>" / "wheel_xx:<Mat>".
  const buckets = new Map();
  const addTri = (bucket, item, t) => {
    let g = buckets.get(bucket);
    if (!g) { g = { pos: [], nrm: [], uv: [], idx: [], verts: new Map() }; buckets.set(bucket, g); }
    for (let k = 0; k < 3; k++) {
      const v = item.idx[t * 3 + k];
      const p = finalPos(item.pos[v * 3], item.pos[v * 3 + 1], item.pos[v * 3 + 2]);
      const nx = item.nrm[v * 3] / XS, ny = item.nrm[v * 3 + 1], nz = item.nrm[v * 3 + 2];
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
        const wheel = wheelKeyFor(item.pos[v * 3], item.pos[v * 3 + 2]);
        addTri(`${wheel}:${role}`, item, t);
      }
    } else if (matName === 'BRAKES_DISC') {
      for (const comp of componentsOf(item)) {
        const cx = (comp.minX + comp.maxX) / 2;
        const cz = (comp.minZ + comp.maxZ) / 2;
        const wheel = wheelKeyFor(cx, cz);
        for (const t of comp.tris) addTri(`${wheel}:Brake`, item, t);
      }
    } else if (matName === 'BRAKES_CALIPER') {
      for (let t = 0; t < triCount; t++) addTri('body:Trim', item, t);
    } else if (matName === 'LIGHTS_lod0') {
      for (let t = 0; t < triCount; t++) {
        const a = item.idx[t * 3], b = item.idx[t * 3 + 1], c = item.idx[t * 3 + 2];
        const cz = (item.pos[a * 3 + 2] + item.pos[b * 3 + 2] + item.pos[c * 3 + 2]) / 3;
        addTri(cz > 0 ? 'body:Headlight' : 'body:Taillight', item, t);
      }
    } else {
      const target = BODY_TARGET[matName];
      if (!target) throw new Error(`Material sumber tidak dipetakan: "${matName}"`);
      for (let t = 0; t < triCount; t++) addTri(`body:${target}`, item, t);
    }
  }

  // Pivot roda = tengah bbox semua geometri roda (tire + rim + brake disc).
  const wheelPivot = new Map();
  for (const wheel of WHEELS) {
    let b = null;
    for (const [bucket, g] of buckets) {
      if (!bucket.startsWith(`${wheel}:`)) continue;
      const bb = bboxOf(g.pos);
      if (!b) b = { ...bb };
      else {
        b.minX = Math.min(b.minX, bb.minX); b.maxX = Math.max(b.maxX, bb.maxX);
        b.minY = Math.min(b.minY, bb.minY); b.maxY = Math.max(b.maxY, bb.maxY);
        b.minZ = Math.min(b.minZ, bb.minZ); b.maxZ = Math.max(b.maxZ, bb.maxZ);
      }
    }
    if (!b) throw new Error(`Roda ${wheel} tidak punya geometri`);
    wheelPivot.set(wheel, [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2]);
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
      if (spec.name === 'Headlight' || spec.name === 'Taillight') m.setEmissiveFactor([1, 0.05, 0.02]);
      if (spec.tex !== undefined) {
        const tex = await encodeTexture(srcTexs[spec.tex], spec.texMax);
        m.setBaseColorTexture(tex);
      }
      dstMats.set(spec.name, m);
    }
  }
  await buildMaterials(BODY_SPECS);
  await buildMaterials(WHEEL_SPECS);

  function buildPrimitive(bucket, spec, pivot) {
    const g = buckets.get(bucket);
    const positions = new Float32Array(g.pos.length);
    for (let i = 0; i < g.pos.length; i += 3) {
      positions[i] = g.pos[i] - pivot[0];
      positions[i + 1] = g.pos[i + 1] - pivot[1];
      positions[i + 2] = g.pos[i + 2] - pivot[2];
    }
    const prim = dstDoc.createPrimitive();
    prim.setAttribute('POSITION', dstDoc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
    prim.setAttribute('NORMAL', dstDoc.createAccessor().setType('VEC3').setArray(new Float32Array(g.nrm)).setBuffer(buffer));
    prim.setAttribute('TEXCOORD_0', dstDoc.createAccessor().setType('VEC2').setArray(new Float32Array(g.uv)).setBuffer(buffer));
    const idxArr = g.idx.length && g.pos.length / 3 > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx);
    prim.setIndices(dstDoc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer));
    prim.setMaterial(dstMats.get(spec.name));
    return prim;
  }

  function buildNode(name, specs, prefix, pivot) {
    const mesh = dstDoc.createMesh(`${name}_mesh`);
    for (const spec of specs) {
      const bucket = `${prefix}:${spec.name}`;
      if (!buckets.has(bucket)) continue;
      mesh.addPrimitive(buildPrimitive(bucket, spec, pivot));
    }
    const node = dstDoc.createNode(name);
    if (pivot[0] || pivot[1] || pivot[2]) node.setTranslation(pivot);
    node.setMesh(mesh);
    return node;
  }

  carNode.addChild(buildNode('body', BODY_SPECS, 'body', [0, 0, 0]));
  for (const wheel of WHEELS) {
    const pivot = wheelPivot.get(wheel);
    carNode.addChild(buildNode(wheel, WHEEL_SPECS, wheel, pivot));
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
