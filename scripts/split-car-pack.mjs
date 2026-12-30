#!/usr/bin/env node
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, getBounds } from '@gltf-transform/functions';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import path from 'node:path';
import fs from 'node:fs';

const RAW_PATH = 'src/assets/raw/generic_passenger_car_pack.glb';
const OUT_DIR = 'public/models';

const CAR_SLUGS = {
  'Compact Body': 'compact',
  'Coupe Body': 'coupe',
  'Hatchback Body': 'hatchback',
  'minivan body': 'minivan',
  'Offroad Body': 'offroad',
  'Pickup Body': 'pickup',
  'Sedan Body': 'sedan',
  'Sport body': 'sport',
  'SUV Body': 'suv',
  'Wagon Body': 'wagon',
};

/** Transform posisi (mat4 column-major) */
function xformPos(m, v) {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
  ];
}

/** Transform normal menggunakan bagian 3x3 (asumsi skala seragam atau ortogonal) */
function xformDir(m, v) {
  const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2];
  const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
  const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/** Rotasi di sekitar sumbu Y sebesar theta (radian). */
function rotY(v, cosT, sinT) {
  return [v[0] * cosT + v[2] * sinT, v[1], -v[0] * sinT + v[2] * cosT];
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const srcDoc = await io.read(RAW_PATH);
  const srcRoot = srcDoc.getRoot();
  const rootNode = srcRoot.listNodes().find((n) => n.getName() === 'RootNode');
  if (!rootNode) throw new Error('RootNode tidak ditemukan');

  const allChildren = rootNode.listChildren();
  const bodyNodes = allChildren.filter((n) => CAR_SLUGS[n.getName()]);
  const wheelNodes = allChildren.filter((n) => n.getName().toLowerCase().includes('wheel'));

  if (bodyNodes.length !== 10) {
    throw new Error(`Diharapkan 10 bodi, ditemukan ${bodyNodes.length}`);
  }

  // Cache encoding KTX2 agar tekstur yang sama antar/dalam mobil hanya diencode sekali
  const srcTextures = srcRoot.listTextures();
  const ktxCache = new Map();
  async function encodeTex(srcTex, isLinearData) {
    const idx = srcTextures.indexOf(srcTex);
    const key = `${idx}:${isLinearData ? 'uastc' : 'etc1s'}`;
    if (ktxCache.has(key)) return ktxCache.get(key);
    const img = sharp(srcTex.getImage())
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha();
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    const ktx2 = await encodeToKTX2(new Uint8Array(data), {
      isUASTC: isLinearData,
      enableDebug: false,
      qualityLevel: isLinearData ? 160 : 128,
      generateMipmap: true,
      needSupercompression: true,
      imageDecoder: async () => ({ width: info.width, height: info.height, data: new Uint8Array(data) }),
    });
    const out = new Uint8Array(ktx2);
    ktxCache.set(key, out);
    return out;
  }

  const centerXZ = (node) => {
    const b = getBounds(node);
    return [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2];
  };

  const usedWheels = new Set();

  for (const bodyNode of bodyNodes) {
    const slug = CAR_SLUGS[bodyNode.getName()];
    const [bx, bz] = centerXZ(bodyNode);

    // 1. Cocokkan 4 roda terdekat berdasarkan posisi XZ (bukan nama)
    const matched = wheelNodes
      .filter((w) => !usedWheels.has(w))
      .map((w) => {
        const [wx, wz] = centerXZ(w);
        return { node: w, wx, wz, d: Math.hypot(wx - bx, wz - bz) };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);

    if (matched.length !== 4 || Math.max(...matched.map((m) => m.d)) > 2.5) {
      throw new Error(`Gagal mencocokkan 4 roda untuk ${bodyNode.getName()}`);
    }
    matched.forEach((m) => usedWheels.add(m.node));

    // 2. Hitung arah hadap (semua mobil menghadap ke pusat (0,0,0)), lalu luruskan ke +Z
    const inwardLen = Math.hypot(bx, bz) || 1;
    const inX = -bx / inwardLen, inZ = -bz / inwardLen;
    const sortedByFwd = [...matched].sort(
      (a, b) => ((b.wx - bx) * inX + (b.wz - bz) * inZ) - ((a.wx - bx) * inX + (a.wz - bz) * inZ),
    );
    const frontPair = sortedByFwd.slice(0, 2);
    const rearPair = sortedByFwd.slice(2, 4);
    const fx = (frontPair[0].wx + frontPair[1].wx) / 2;
    const fz = (frontPair[0].wz + frontPair[1].wz) / 2;
    const rx = (rearPair[0].wx + rearPair[1].wx) / 2;
    const rz = (rearPair[0].wz + rearPair[1].wz) / 2;
    const yaw = Math.atan2(fx - rx, fz - rz); // rotasi -yaw agar depan mengarah ke +Z
    const cosT = Math.cos(-yaw), sinT = Math.sin(-yaw);

    // Kumpulkan semua mesh primitif dari satu node beserta matriks dunianya
    function collectMeshes(root) {
      const items = [];
      root.traverse((n) => {
        const mesh = n.getMesh();
        if (!mesh) return;
        const wm = n.getWorldMatrix();
        for (const prim of mesh.listPrimitives()) {
          items.push({ name: n.getName(), prim, wm });
        }
      });
      return items;
    }

    const bodyItems = collectMeshes(bodyNode);
    const wheelGroups = matched.map((m) => ({
      items: collectMeshes(m.node),
    }));

    // 3. Transform semua posisi ke ruang lurus (+Z depan, +Y atas) untuk mencari origin tengah bawah
    const alignPos = (wm, v) => rotY(xformPos(wm, v), cosT, sinT);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const item of [...bodyItems, ...wheelGroups.flatMap((g) => g.items)]) {
      const posAcc = item.prim.getAttribute('POSITION');
      for (let i = 0; i < posAcc.getCount(); i++) {
        const p = alignPos(item.wm, posAcc.getElement(i, []));
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
      }
    }
    const offX = -(minX + maxX) / 2;
    const offY = -minY;
    const offZ = -(minZ + maxZ) / 2;

    // 4. Bangun dokumen glTF baru yang bersih untuk mobil ini
    const dstDoc = new Document();
    dstDoc.createExtension(KHRTextureBasisu).setRequired(true);
    const buffer = dstDoc.createBuffer();
    const scene = dstDoc.createScene(slug);
    const carNode = dstDoc.createNode(`car_${slug}`);
    scene.addChild(carNode);

    const matMap = new Map();
    const texMap = new Map();

    async function copyTex(srcTex, isLinearData) {
      if (!srcTex) return null;
      const idx = srcTextures.indexOf(srcTex);
      const key = `${idx}:${isLinearData ? 'uastc' : 'etc1s'}`;
      if (texMap.has(key)) return texMap.get(key);
      const ktxBytes = await encodeTex(srcTex, isLinearData);
      const dstTex = dstDoc.createTexture(srcTex.getName() || `tex_${idx}`)
        .setImage(ktxBytes)
        .setMimeType('image/ktx2');
      texMap.set(key, dstTex);
      return dstTex;
    }

    async function copyMat(srcMat) {
      if (!srcMat) return null;
      if (matMap.has(srcMat)) return matMap.get(srcMat);
      const m = dstDoc.createMaterial(srcMat.getName())
        .setBaseColorFactor(srcMat.getBaseColorFactor())
        .setMetallicFactor(srcMat.getMetallicFactor())
        .setRoughnessFactor(srcMat.getRoughnessFactor())
        .setEmissiveFactor(srcMat.getEmissiveFactor())
        .setAlphaMode(srcMat.getAlphaMode())
        .setAlphaCutoff(srcMat.getAlphaCutoff())
        .setDoubleSided(srcMat.getDoubleSided());
      m.setBaseColorTexture(await copyTex(srcMat.getBaseColorTexture(), false));
      m.setMetallicRoughnessTexture(await copyTex(srcMat.getMetallicRoughnessTexture(), true));
      m.setNormalTexture(await copyTex(srcMat.getNormalTexture(), true));
      m.setOcclusionTexture(await copyTex(srcMat.getOcclusionTexture(), true));
      m.setEmissiveTexture(await copyTex(srcMat.getEmissiveTexture(), false));
      matMap.set(srcMat, m);
      return m;
    }

    async function buildMesh(items, pivot = [0, 0, 0]) {
      const mesh = dstDoc.createMesh();
      for (const { prim, wm } of items) {
        const dstPrim = dstDoc.createPrimitive();
        const srcPos = prim.getAttribute('POSITION');
        const newPos = new Float32Array(srcPos.getCount() * 3);
        for (let i = 0; i < srcPos.getCount(); i++) {
          const p = alignPos(wm, srcPos.getElement(i, []));
          newPos[i * 3] = p[0] + offX - pivot[0];
          newPos[i * 3 + 1] = p[1] + offY - pivot[1];
          newPos[i * 3 + 2] = p[2] + offZ - pivot[2];
        }
        dstPrim.setAttribute('POSITION', dstDoc.createAccessor().setType('VEC3').setArray(newPos).setBuffer(buffer));

        const srcNorm = prim.getAttribute('NORMAL');
        if (srcNorm) {
          const newNorm = new Float32Array(srcNorm.getCount() * 3);
          for (let i = 0; i < srcNorm.getCount(); i++) {
            const n = rotY(xformDir(wm, srcNorm.getElement(i, [])), cosT, sinT);
            newNorm[i * 3] = n[0]; newNorm[i * 3 + 1] = n[1]; newNorm[i * 3 + 2] = n[2];
          }
          dstPrim.setAttribute('NORMAL', dstDoc.createAccessor().setType('VEC3').setArray(newNorm).setBuffer(buffer));
        }

        const srcUv = prim.getAttribute('TEXCOORD_0');
        if (srcUv) {
          dstPrim.setAttribute('TEXCOORD_0', dstDoc.createAccessor().setType('VEC2').setArray(new Float32Array(srcUv.getArray())).setBuffer(buffer));
        }

        const srcIdx = prim.getIndices();
        if (srcIdx) {
          const arr = srcIdx.getArray();
          const idxArr = arr.length > 65535 || srcPos.getCount() > 65535 ? new Uint32Array(arr) : new Uint16Array(arr);
          dstPrim.setIndices(dstDoc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer));
        }

        dstPrim.setMaterial(await copyMat(prim.getMaterial()));
        mesh.addPrimitive(dstPrim);
      }
      return mesh;
    }

    // Bodi mobil (pivot di origin mobil [0,0,0])
    const bodyOut = dstDoc.createNode('body').setMesh(await buildMesh(bodyItems, [0, 0, 0]));
    carNode.addChild(bodyOut);

    // 4 roda: hitung pusat masing-masing di ruang mobil lalu beri nama wheel_fl/fr/rl/rr
    const wheelEntries = [];
    for (const wg of wheelGroups) {
      let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity, wMinZ = Infinity, wMaxZ = -Infinity;
      for (const item of wg.items) {
        const posAcc = item.prim.getAttribute('POSITION');
        for (let i = 0; i < posAcc.getCount(); i++) {
          const p = alignPos(item.wm, posAcc.getElement(i, []));
          const x = p[0] + offX, y = p[1] + offY, z = p[2] + offZ;
          if (x < wMinX) wMinX = x; if (x > wMaxX) wMaxX = x;
          if (y < wMinY) wMinY = y; if (y > wMaxY) wMaxY = y;
          if (z < wMinZ) wMinZ = z; if (z > wMaxZ) wMaxZ = z;
        }
      }
      const cx = (wMinX + wMaxX) / 2, cy = (wMinY + wMaxY) / 2, cz = (wMinZ + wMaxZ) / 2;
      wheelEntries.push({ wg, pivot: [cx, cy, cz] });
    }

    // Urutkan: 2 depan (z > 0), lalu kiri (+X) vs kanan (-X)
    wheelEntries.sort((a, b) => b.pivot[2] - a.pivot[2]);
    const fronts = wheelEntries.slice(0, 2).sort((a, b) => b.pivot[0] - a.pivot[0]);
    const rears = wheelEntries.slice(2, 4).sort((a, b) => b.pivot[0] - a.pivot[0]);
    const namedWheels = [
      ['wheel_fl', fronts[0]],
      ['wheel_fr', fronts[1]],
      ['wheel_rl', rears[0]],
      ['wheel_rr', rears[1]],
    ];

    for (const [wName, entry] of namedWheels) {
      const wNode = dstDoc.createNode(wName)
        .setTranslation(entry.pivot)
        .setMesh(await buildMesh(entry.wg.items, entry.pivot));
      carNode.addChild(wNode);
    }

    await dstDoc.transform(dedup());
    const outPath = path.join(OUT_DIR, `car_${slug}.glb`);
    await io.write(outPath, dstDoc);
    const stat = fs.statSync(outPath);
    const sz = [(maxX - minX).toFixed(2), (maxY - minY).toFixed(2), (maxZ - minZ).toFixed(2)];
    console.log(`${outPath.padEnd(28)} ${sz.join('×')} m | ${(stat.size / 1024).toFixed(0).padStart(4)} KB`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
