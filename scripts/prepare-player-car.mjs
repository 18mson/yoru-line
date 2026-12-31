#!/usr/bin/env node
/**
 * Siapkan model mobil pemain dari glTF CarConcept (CC BY 4.0, Khronos glTF-Sample-Assets):
 * - weld + simplify meshopt ke ~90 ribu segitiga (target 50-100 ribu),
 * - konsolidasi 29 material menjadi 10 material bernama jelas (Body, Glass, Headlight, ...),
 * - pisahkan 4 roda dengan pivot poros bernama wheel_fl/fr/rl/rr,
 * - buang logo/plat Khronos, sisakan tekstur ban KTX2.
 *
 * Sumber mentah (tidak di-commit): src/assets/raw/player_coupe.glb
 * Jalankan: npm run assets:player
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';

const RAW_PATH = 'src/assets/raw/player_coupe.glb';
const OUT_PATH = 'public/models/car_player.glb';
const SIMPLIFY_RATIO = 0.35;
const SIMPLIFY_ERROR = 0.02;
/** Lebar bodi mentah 2,54 m; dipadatkan agar lebar visual akhir mengikuti OBB fisika 1,77 m. */
const X_SCALE = 0.78;

const WHEEL_SOURCES = {
  WheelFrontL: 'wheel_fl',
  WheelFrontR: 'wheel_fr',
  WheelRearL: 'wheel_rl',
  WheelRearR: 'wheel_rr',
};

/** Material sumber -> material tujuan yang dikonsolidasikan. */
const SOURCE_TO_TARGET = {
  'Paint 1 Carmine': 'Body',
  'Paint 1 Pearl': 'Body',
  'Paint 1 Graphite': 'BodyTrim',
  'Paint 2 Carmine': 'BodyTrim',
  'Paint 2 Pearl': 'BodyTrim',
  'Paint 2 Graphite': 'BodyTrim',
  Glass: 'Glass',
  Headlight: 'Headlight',
  Brakelight: 'Brakelight',
  Signallight: 'Signallight',
  License: 'BodyTrim',
  Mirror: 'Chrome',
  Hardware: 'Chrome',
  Mechanical: 'Interior',
  Floormat: 'Interior',
  Dashboard: 'Interior',
  'Panel Sides': 'Interior',
  'Interior 1': 'Interior',
  'Interior 2': 'Interior',
  'Interior 3 Carmine': 'Interior',
  'Interior 3 Pearl': 'Interior',
  'Interior 3 Graphite': 'Interior',
  '': 'Interior',
  Tireside: 'Tires',
  Tiretread: 'Tires',
  Rim1: 'Rim',
  Rim2: 'Rim',
  Brake: 'Rim',
  Disc: 'Rim',
};

/** Faktor PBR material tujuan (warna biru Yoru Express di-override lagi di materials33). */
const TARGET_MATERIALS = {
  Body: { base: [0.02, 0.065, 0.3, 1], metal: 0.72, rough: 0.28, doubleSided: true },
  BodyTrim: { base: [0.02, 0.022, 0.028, 1], metal: 0.65, rough: 0.35, doubleSided: true },
  Glass: { base: [0.03, 0.05, 0.08, 1], metal: 0.05, rough: 0.08, doubleSided: true },
  Headlight: { base: [0.72, 0.8, 0.9, 1], metal: 0.35, rough: 0.12 },
  Brakelight: { base: [0.45, 0.01, 0.005, 1], metal: 0.2, rough: 0.18, emissive: [0.9, 0.006, 0.003] },
  Signallight: { base: [0.65, 0.28, 0.02, 1], metal: 0.15, rough: 0.22, emissive: [0.4, 0.14, 0] },
  Chrome: { base: [0.78, 0.8, 0.84, 1], metal: 0.95, rough: 0.18 },
  Interior: { base: [0.035, 0.035, 0.04, 1], metal: 0.05, rough: 0.65 },
  Tires: { base: [1, 1, 1, 1], metal: 0.05, rough: 0.78, doubleSided: true, textures: true },
  Rim: { base: [0.32, 0.33, 0.36, 1], metal: 0.9, rough: 0.28 },
};

function xformPos(m, v) {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
  ];
}

function xformDir(m, v) {
  const x = (m[0] * v[0] + m[4] * v[1] + m[8] * v[2]) / X_SCALE;
  const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
  const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function countTriangles(doc) {
  let tri = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tri += idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0;
    }
  }
  return Math.round(tri);
}

async function main() {
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const srcDoc = await io.read(RAW_PATH);
  const srcRoot = srcDoc.getRoot();

  console.log(`sumber: ${countTriangles(srcDoc)} segitiga, ${srcRoot.listMaterials().length} material`);
  await srcDoc.transform(
    weld({ tolerance: 1e-4 }),
    simplify({ simplifier: MeshoptSimplifier, ratio: SIMPLIFY_RATIO, error: SIMPLIFY_ERROR }),
    dedup(),
    prune(),
  );
  console.log(`setelah simplify: ${countTriangles(srcDoc)} segitiga`);

  // Kumpulkan semua primitif beserta matriks dunia; klasifikasikan roda dari nama leluhur.
  const items = [];
  const visit = (node, wheel) => {
    const name = node.getName();
    const nextWheel = WHEEL_SOURCES[name] ?? wheel;
    const mesh = node.getMesh();
    if (mesh) {
      const wm = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        items.push({ prim, wm, nodeName: name, wheel: nextWheel });
      }
    }
    for (const child of node.listChildren()) visit(child, nextWheel);
  };
  for (const child of srcRoot.listScenes()[0].listChildren()) visit(child, null);

  // Batas keseluruhan untuk origin tengah-bawah kendaraan.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let trisTotal = 0;
  for (const item of items) {
    const posAcc = item.prim.getAttribute('POSITION');
    for (let i = 0; i < posAcc.getCount(); i++) {
      const p = xformPos(item.wm, posAcc.getElement(i, []));
      p[0] *= X_SCALE;
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    }
    const idx = item.prim.getIndices();
    trisTotal += idx ? idx.getCount() / 3 : posAcc.getCount() / 3;
  }
  const offX = -(minX + maxX) / 2;
  const offY = -minY;
  const offZ = -(minZ + maxZ) / 2;

  // Pivot roda di ruang mobil (tengah bbox tiap kelompok roda).
  const wheelItems = new Map(Object.values(WHEEL_SOURCES).map((n) => [n, []]));
  const bodyItems = [];
  for (const item of items) {
    if (item.wheel) wheelItems.get(item.wheel).push(item);
    else bodyItems.push(item);
  }
  const wheelPivots = new Map();
  for (const [wheelName, list] of wheelItems) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const item of list) {
      const posAcc = item.prim.getAttribute('POSITION');
      for (let i = 0; i < posAcc.getCount(); i++) {
        const p = xformPos(item.wm, posAcc.getElement(i, []));
        const x = p[0] * X_SCALE + offX, y = p[1] + offY, z = p[2] + offZ;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    wheelPivots.set(wheelName, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]);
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

  async function encodeTexture(srcTex, isLinear) {
    if (!srcTex) return null;
    const key = `${srcRoot.listTextures().indexOf(srcTex)}:${isLinear ? 'uastc' : 'etc1s'}`;
    if (texCache.has(key)) return texCache.get(key);
    const img = sharp(srcTex.getImage())
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha();
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    const ktx2 = await encodeToKTX2(new Uint8Array(data), {
      isUASTC: isLinear,
      enableDebug: false,
      qualityLevel: isLinear ? 160 : 128,
      generateMipmap: true,
      needSupercompression: true,
      imageDecoder: async () => ({ width: info.width, height: info.height, data: new Uint8Array(data) }),
    });
    if (!hasKtx2) {
      dstDoc.createExtension(KHRTextureBasisu).setRequired(true);
      hasKtx2 = true;
    }
    const tex = dstDoc.createTexture(srcTex.getName() || key).setImage(new Uint8Array(ktx2)).setMimeType('image/ktx2');
    texCache.set(key, tex);
    return tex;
  }

  // Material tujuan + tekstur ban.
  const srcTires = srcRoot.listMaterials().find((m) => m.getName() === 'Tireside');
  const dstMats = new Map();
  for (const [name, spec] of Object.entries(TARGET_MATERIALS)) {
    const m = dstDoc.createMaterial(name)
      .setBaseColorFactor(spec.base)
      .setMetallicFactor(spec.metal)
      .setRoughnessFactor(spec.rough)
      .setEmissiveFactor(spec.emissive ?? [0, 0, 0])
      .setDoubleSided(Boolean(spec.doubleSided));
    if (spec.textures && srcTires) {
      const base = await encodeTexture(srcTires.getBaseColorTexture(), false);
      const normal = await encodeTexture(srcTires.getNormalTexture(), true);
      if (base) m.setBaseColorTexture(base);
      if (normal) m.setNormalTexture(normal);
    }
    dstMats.set(name, m);
  }

  function targetMaterial(srcMat) {
    const srcName = srcMat?.getName() ?? '';
    const target = SOURCE_TO_TARGET[srcName];
    if (!target) throw new Error(`Material sumber tidak dikenal: "${srcName}"`);
    return dstMats.get(target);
  }

  /** Gabungkan primitif se-target material menjadi satu primitive (satu draw call per material). */
  function buildPrimitive(group, pivot) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    let base = 0;
    for (const item of group) {
      const srcPos = item.prim.getAttribute('POSITION');
      const srcNorm = item.prim.getAttribute('NORMAL');
      const srcUv = item.prim.getAttribute('TEXCOORD_0');
      const count = srcPos.getCount();
      for (let i = 0; i < count; i++) {
        const p = xformPos(item.wm, srcPos.getElement(i, []));
        positions.push(p[0] * X_SCALE + offX - pivot[0], p[1] + offY - pivot[1], p[2] + offZ - pivot[2]);
        const n = srcNorm ? xformDir(item.wm, srcNorm.getElement(i, [])) : [0, 1, 0];
        normals.push(n[0], n[1], n[2]);
        if (srcUv) {
          const uv = srcUv.getElement(i, []);
          uvs.push(uv[0], uv[1]);
        } else {
          uvs.push(0, 0);
        }
      }
      const srcIdx = item.prim.getIndices();
      if (srcIdx) {
        const arr = srcIdx.getArray();
        for (let i = 0; i < arr.length; i++) indices.push(arr[i] + base);
      } else {
        for (let i = 0; i < count; i++) indices.push(base + i);
      }
      base += count;
    }
    const prim = dstDoc.createPrimitive();
    prim.setAttribute('POSITION', dstDoc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer));
    prim.setAttribute('NORMAL', dstDoc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buffer));
    prim.setAttribute('TEXCOORD_0', dstDoc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buffer));
    const indicesArr = base > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    prim.setIndices(dstDoc.createAccessor().setType('SCALAR').setArray(indicesArr).setBuffer(buffer));
    prim.setMaterial(targetMaterial(group[0].prim.getMaterial()));
    return prim;
  }

  function groupByTarget(list) {
    const groups = new Map();
    for (const item of list) {
      const target = targetMaterial(item.prim.getMaterial());
      if (!groups.has(target)) groups.set(target, []);
      groups.get(target).push(item);
    }
    return groups;
  }

  function buildNode(name, list, pivot) {
    const mesh = dstDoc.createMesh(`${name}_mesh`);
    for (const group of groupByTarget(list).values()) mesh.addPrimitive(buildPrimitive(group, pivot));
    const node = dstDoc.createNode(name);
    if (pivot[0] || pivot[1] || pivot[2]) node.setTranslation(pivot);
    node.setMesh(mesh);
    return node;
  }

  carNode.addChild(buildNode('body', bodyItems, [0, 0, 0]));
  for (const [wheelName, list] of wheelItems) {
    carNode.addChild(buildNode(wheelName, list, wheelPivots.get(wheelName)));
  }

  await dstDoc.transform(prune());
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  await io.write(OUT_PATH, dstDoc);

  const stat = fs.statSync(OUT_PATH);
  const mats = dstRoot.listMaterials().map((m) => m.getName());
  const prims = dstRoot.listMeshes().reduce((a, m) => a + m.listPrimitives().length, 0);
  const size = [(maxX - minX).toFixed(2), (maxY - minY).toFixed(2), (maxZ - minZ).toFixed(2)];
  console.log(`${OUT_PATH} | ${countTriangles(dstDoc)} segitiga | ${prims} primitif | ${mats.length} material (${mats.join(', ')})`);
  console.log(`ukuran ${size.join(' × ')} m | ${(stat.size / 1024).toFixed(0)} KB | ${dstRoot.listTextures().length} tekstur KTX2`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
