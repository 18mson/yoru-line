import { describe, expect, it } from 'vitest';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

/** Vektor eigen terkecil dari kovarians 3×3 simetris (Jacobi). */
function minEigenvector3(cov: number[][]): number[] {
  const A = cov.map((row) => row.slice());
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 40; it++) {
    let p = 0, q = 1, mx = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      if (Math.abs(A[i][j]) > mx) { mx = Math.abs(A[i][j]); p = i; q = j; }
    }
    if (mx < 1e-15) break;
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

function planeNormalTiltDeg(prim: Primitive, pred: (x: number) => boolean): number {
  const arr = prim.getAttribute('POSITION')!.getArray()!;
  let cx = 0, cy = 0, cz = 0, n = 0;
  for (let i = 0; i < arr.length; i += 3) {
    if (!pred(arr[i])) continue;
    cx += arr[i]; cy += arr[i + 1]; cz += arr[i + 2]; n++;
  }
  cx /= n; cy /= n; cz /= n;
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < arr.length; i += 3) {
    if (!pred(arr[i])) continue;
    const d = [arr[i] - cx, arr[i + 1] - cy, arr[i + 2] - cz];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += (d[a] * d[b]) / n;
  }
  const ax = minEigenvector3(cov);
  return (Math.acos(Math.min(1, Math.abs(ax[0]))) * 180) / Math.PI;
}

describe('model mobil pemain (car_player.glb)', () => {
  it('roda punya ban utuh, poros lurus di ruang lokal, dan rotasi camber disimpan di node', async () => {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const doc = await io.read(new URL('../../public/models/car_player.glb', import.meta.url).pathname);
    const root = doc.getRoot();
    const wheels = root.listNodes().filter((n) => /^wheel_(fl|fr|rl|rr)$/.test(n.getName()));
    expect(wheels.map((w) => w.getName()).sort()).toEqual(['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']);

    const widths: number[] = [];
    let totalTris = 0;
    for (const mesh of root.listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        totalTris += prim.getIndices()!.getCount() / 3;
        const pos = prim.getAttribute('POSITION')!.getArray()!;
        for (let i = 0; i < pos.length; i++) expect(Number.isFinite(pos[i])).toBe(true);
      }
    }
    expect(totalTris).toBe(74440);
    const bodyNode = root.listNodes().find((n) => n.getName() === 'body')!;
    const mirrorPrim = bodyNode.getMesh()!.listPrimitives().find((p) => p.getMaterial()?.getName() === 'Mirror');
    expect(mirrorPrim, 'primitif Mirror (spion kiri/kanan + cermin tengah)').toBeTruthy();
    expect(mirrorPrim!.getIndices()!.getCount() / 3).toBe(146);

    const bboxCenterAndSizeYZ = (prim: Primitive) => {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      let minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        if (pos[i] < minX) minX = pos[i];
        if (pos[i] > maxX) maxX = pos[i];
        if (pos[i + 1] < minY) minY = pos[i + 1];
        if (pos[i + 1] > maxY) maxY = pos[i + 1];
        if (pos[i + 2] < minZ) minZ = pos[i + 2];
        if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
      }
      return {
        minX,
        maxX,
        cy: (minY + maxY) / 2,
        cz: (minZ + maxZ) / 2,
        sy: maxY - minY,
        sz: maxZ - minZ,
      };
    };

    const radialRange = (prim: Primitive) => {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      let min = Infinity, max = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        const r = Math.hypot(pos[i + 1], pos[i + 2]);
        min = Math.min(min, r);
        max = Math.max(max, r);
      }
      return { min, max };
    };
    for (const wheel of wheels) {
      const prims = wheel.getMesh()!.listPrimitives();
      const tire = prims.find((p) => p.getMaterial()!.getName() === 'Tire');
      const rim = prims.find((p) => p.getMaterial()!.getName() === 'Rim');
      const brake = prims.find((p) => p.getMaterial()!.getName() === 'Brake');
      expect(tire).toBeTruthy();
      expect(rim).toBeTruthy();
      expect(brake).toBeTruthy();
      // Ban sumber utuh (dinding samping + seluruh tapak), bukan sisa decimation.
      expect(tire!.getIndices()!.getCount() / 3).toBe(2400);
      const tireBox = bboxCenterAndSizeYZ(tire!);
      const rimBox = bboxCenterAndSizeYZ(rim!);
      const brakeBox = bboxCenterAndSizeYZ(brake!);
      const minX = tireBox.minX, maxX = tireBox.maxX;
      widths.push(maxX - minX);

      // Tire, Rim, dan Brake wajib konsentris tepat di pivot putar (0, 0) (< 0,05 mm)
      // dan velg tidak boleh terdistorsi oval oleh regangan lebar bodi XS.
      expect(Math.hypot(tireBox.cy, tireBox.cz)).toBeLessThan(0.00005);
      expect(Math.hypot(rimBox.cy, rimBox.cz)).toBeLessThan(0.00005);
      expect(Math.hypot(brakeBox.cy, brakeBox.cz)).toBeLessThan(0.00005);
      expect(Math.abs(rimBox.sy - rimBox.sz)).toBeLessThan(0.0001);

      // Bibir luar velg krom wajib bulat penuh 360° (selisih puncak 36 sektor < 0,1 mm)
      // dan tegak lurus sumbu putar lokal X (< 0,05°).
      const rimPos = rim!.getAttribute('POSITION')!.getArray()!;
      const rimRad = radialRange(rim!);
      const isLeft = wheel.getName().endsWith('l');
      const isOuterLip = (x: number, r: number) =>
        r >= rimRad.max * 0.96 && (isLeft ? x >= rimBox.maxX - 0.025 : x <= rimBox.minX + 0.025);
      const bins = Array.from({ length: 36 }, () => 0);
      for (let i = 0; i < rimPos.length; i += 3) {
        const x = rimPos[i], y = rimPos[i + 1], z = rimPos[i + 2];
        const r = Math.hypot(y, z);
        if (!isOuterLip(x, r)) continue;
        const b = Math.floor(((Math.atan2(z, y) + Math.PI) / (2 * Math.PI)) * 36) % 36;
        if (r > bins[b]) bins[b] = r;
      }
      expect(bins.every((r) => r > 0)).toBe(true);
      expect(Math.max(...bins) - Math.min(...bins)).toBeLessThan(0.0001);
      const rimOuterEdgePred = isLeft
        ? (x: number) => x >= rimBox.maxX - 0.002
        : (x: number) => x <= rimBox.minX + 0.002;
      expect(planeNormalTiltDeg(rim!, rimOuterEdgePred)).toBeLessThan(0.05);

      // Dinding samping dipertebal dari 46 mm (sumber low-profile) ke ~67 mm tanpa
      // mengubah diameter luar ban; bibir pelek tetap menutup bead ban.
      const tireRad = radialRange(tire!);
      expect(tireRad.max).toBeGreaterThan(0.266);
      expect(tireRad.max).toBeLessThan(0.272);
      const sidewall = tireRad.max - rimRad.max;
      expect(sidewall).toBeGreaterThan(0.062);
      expect(sidewall).toBeLessThan(0.072);
      expect(rimRad.max).toBeGreaterThan(tireRad.min);
      expect(rimRad.max - tireRad.min).toBeLessThan(0.012);
      // Dinding samping di kedua sisi ban harus tegak lurus sumbu putar lokal X.
      const innerTilt = planeNormalTiltDeg(tire!, (x) => x <= minX + 0.3 * (maxX - minX));
      const outerTilt = planeNormalTiltDeg(tire!, (x) => x >= maxX - 0.3 * (maxX - minX));
      expect(innerTilt).toBeLessThan(0.3);
      expect(outerTilt).toBeLessThan(0.3);

      // Rotasi node = camber asli mobil (~5,46°) di sekitar Z agar saat diam pose
      // sumber terjaga, sementara main.ts memutar roda di sumbu X lokal (tanpa goyang).
      const [qx, qy, qz, qw] = wheel.getRotation();
      expect(Math.hypot(qx, qy)).toBeLessThan(1e-6);
      const tilt = (2 * Math.atan2(Math.abs(qz), Math.abs(qw)) * 180) / Math.PI;
      expect(tilt).toBeGreaterThan(5.3);
      expect(tilt).toBeLessThan(5.6);
    }
    // Lebar ban keempat roda sama (decimation lama merusaknya 0,29–0,36 m).
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.002);
    expect(Math.min(...widths)).toBeGreaterThan(0.33);
  });

  it('normal dihitung ulang setelah decimation: tanpa seam di permukaan halus, crease hanya di celah panel', async () => {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const doc = await io.read(new URL('../../public/models/car_player.glb', import.meta.url).pathname);
    const root = doc.getRoot();
    const checks: Array<{ mat: string; node: string; prim: Primitive }> = [];
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      for (const prim of mesh.listPrimitives()) {
        const mat = prim.getMaterial()?.getName() ?? '';
        if (['Body', 'Detail', 'Trim', 'Chrome', 'Interior', 'Rim'].includes(mat)) {
          checks.push({ mat, node: node.getName(), prim });
        }
      }
    }
    expect(checks.length).toBeGreaterThan(5);

    const angleDeg = (a: number[], b: number[]): number => {
      const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
    };
    for (const { mat, node, prim } of checks) {
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      const nrm = prim.getAttribute('NORMAL')!.getArray()!;
      const idx = prim.getIndices()!.getArray()!;
      const triCount = idx.length / 3;
      let badCorners60 = 0, badCorners90 = 0;
      for (let i = 0; i < nrm.length; i += 3) {
        expect(Number.isFinite(nrm[i]) && Number.isFinite(nrm[i + 1]) && Number.isFinite(nrm[i + 2])).toBe(true);
        const len = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
        expect(Math.abs(len - 1)).toBeLessThan(1e-3);
      }
      const weldKey = (v: number): string => {
        const a = Math.round(pos[v * 3] * 1e5), b = Math.round(pos[v * 3 + 1] * 1e5), c = Math.round(pos[v * 3 + 2] * 1e5);
        return `${a},${b},${c}`;
      };
      const weldMap = new Map<string, number>();
      const weldId = (v: number): number => {
        const k = weldKey(v);
        let id = weldMap.get(k);
        if (id === undefined) { id = weldMap.size; weldMap.set(k, id); }
        return id;
      };
      const faceN: number[][] = [];
      const wtri: number[][] = [];
      for (let t = 0; t < triCount; t++) {
        const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
        const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
        const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
        let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        faceN.push([nx, ny, nz]);
        wtri.push([weldId(a), weldId(b), weldId(c)]);
        for (const v of [a, b, c]) {
          const ang = angleDeg([nx, ny, nz], [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]]);
          if (ang > 60) badCorners60++;
          if (ang > 90) badCorners90++;
        }
      }
      const edges = new Map<string, Array<{ t: number; a: number; b: number }>>();
      for (let t = 0; t < triCount; t++) {
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
          const u = wtri[t][a], v = wtri[t][b];
          const key = u < v ? `${u}:${v}` : `${v}:${u}`;
          let l = edges.get(key);
          if (!l) { l = []; edges.set(key, l); }
          l.push({ t, a, b });
        }
      }
      let smoothSeams = 0;
      for (const l of edges.values()) {
        if (l.length !== 2) continue;
        const e0 = l[0], e1 = l[1];
        const dihedral = angleDeg(faceN[e0.t], faceN[e1.t]);
        if (dihedral >= 25) continue;
        for (const k0 of [e0.a, e0.b]) {
          const w0 = wtri[e0.t][k0];
          const k1 = wtri[e1.t][e1.a] === w0 ? e1.a : (wtri[e1.t][e1.b] === w0 ? e1.b : -1);
          if (k1 < 0) continue;
          const v0 = idx[e0.t * 3 + k0], v1 = idx[e1.t * 3 + k1];
          if (v0 === v1) continue;
          const jump = angleDeg(
            [nrm[v0 * 3], nrm[v0 * 3 + 1], nrm[v0 * 3 + 2]],
            [nrm[v1 * 3], nrm[v1 * 3 + 1], nrm[v1 * 3 + 2]],
          );
          if (jump > 15) smoothSeams++;
        }
      }
      expect(smoothSeams, `${node}/${mat} masih punya seam normal di permukaan halus`).toBe(0);
      if (mat === 'Body') {
        expect(badCorners60 / (triCount * 3)).toBeLessThan(0.002);
        expect(badCorners90 / (triCount * 3)).toBeLessThan(0.0005);
      }
    }
  });

  it('setir punya node steer_wheel terpisah di pivot pusat, sumbu putar Z lokal, material Interior', async () => {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const doc = await io.read(new URL('../../public/models/car_player.glb', import.meta.url).pathname);
    const root = doc.getRoot();
    const node = root.listNodes().find((n) => n.getName() === 'steer_wheel');
    expect(node).toBeTruthy();
    expect(node!.getParentNode()?.getName()).toBe('car_player');
    // Pivot di pusat cincin setir (ruang model mobil: +X kiri, +Y atas, +Z depan).
    const t = node!.getTranslation();
    expect(t[0]).toBeCloseTo(0.3524, 3);
    expect(t[1]).toBeCloseTo(0.6213, 3);
    expect(t[2]).toBeCloseTo(0.1776, 3);
    // Rotasi dasar hanya tilt terhadap X (sumbu putar tetap Z lokal): X lokal = kiri mobil,
    // Z lokal menghadap pengemudi dan miring ~18,15° ke atas dari garis pandang ke belakang.
    const [qx, qy, qz, qw] = node!.getRotation();
    expect(Math.hypot(qy, qz)).toBeLessThan(1e-4);
    const rotX = (v: number[]): number[] => {
      const [x, y, z] = v;
      const ix = qw * x + qy * z - qz * y;
      const iy = qw * y + qz * x - qx * z;
      const iz = qw * z + qx * y - qy * x;
      const iw = -qx * x - qy * y - qz * z;
      return [
        ix * qw + iw * -qx + iy * -qz - iz * -qy,
        iy * qw + iw * -qy + iz * -qx - ix * -qz,
        iz * qw + iw * -qz + ix * -qy - iy * -qx,
      ];
    };
    const zAxis = rotX([0, 0, 1]);
    const tiltDeg = (Math.acos(Math.min(1, Math.max(-1, zAxis[2] * -1))) * 180) / Math.PI;
    expect(tiltDeg).toBeGreaterThan(18.0);
    expect(tiltDeg).toBeLessThan(18.3);
    expect(Math.abs(zAxis[0])).toBeLessThan(1e-3);
    expect(zAxis[1]).toBeCloseTo(Math.sin((tiltDeg * Math.PI) / 180), 4);
    expect(zAxis[2]).toBeLessThan(-0.94);
    const xAxis = rotX([1, 0, 0]);
    expect(xAxis[0]).toBeGreaterThan(0.999);

    const mesh = node!.getMesh();
    expect(mesh).toBeTruthy();
    const prims = mesh!.listPrimitives();
    expect(prims).toHaveLength(1);
    expect(prims[0].getMaterial()?.getName()).toBe('Interior');
    expect(prims[0].getIndices()!.getCount() / 3).toBe(3551);

    // Geometri lokal: cincin ±0,181 × ±0,167 (elips karena regangan X bodi) dan
    // batang kemudi memanjang ke depan (−Z lokal) hingga ~0,29 m.
    const pos = prims[0].getAttribute('POSITION')!.getArray()!;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity, ringR = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      if (z > -0.04) ringR = Math.max(ringR, Math.hypot(x, y));
    }
    expect(Math.abs(minX + maxX)).toBeLessThan(0.002);
    expect(maxX - minX).toBeGreaterThan(0.35);
    expect(maxX - minX).toBeLessThan(0.37);
    expect(minY).toBeLessThan(-0.16);
    expect(maxY).toBeGreaterThan(0.16);
    expect(ringR).toBeGreaterThan(0.175);
    expect(ringR).toBeLessThan(0.185);
    expect(minZ).toBeLessThan(-0.27);
    expect(minZ).toBeGreaterThan(-0.31);
    expect(maxZ).toBeGreaterThan(0.01);
    expect(maxZ).toBeLessThan(0.04);
  });

  it('ukuran OBB manifest mobil pemain tidak berubah', async () => {
    const { MANIFEST } = await import('./manifest');
    expect(MANIFEST['car.player'].size).toEqual([1.77, 1.04, 3.91]);
  });
});
