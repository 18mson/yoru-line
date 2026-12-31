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
    expect(totalTris).toBe(64597);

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
      expect(tire).toBeTruthy();
      expect(rim).toBeTruthy();
      // Ban sumber utuh (dinding samping + seluruh tapak), bukan sisa decimation.
      expect(tire!.getIndices()!.getCount() / 3).toBe(2400);
      const arr = tire!.getAttribute('POSITION')!.getArray()!;
      let minX = Infinity, maxX = -Infinity;
      for (let i = 0; i < arr.length; i += 3) {
        minX = Math.min(minX, arr[i]);
        maxX = Math.max(maxX, arr[i]);
      }
      widths.push(maxX - minX);

      // Dinding samping dipertebal dari 46 mm (sumber low-profile) ke ~67 mm tanpa
      // mengubah diameter luar ban; bibir pelek tetap menutup bead ban.
      const tireRad = radialRange(tire!);
      const rimRad = radialRange(rim!);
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

  it('ukuran OBB manifest mobil pemain tidak berubah', async () => {
    const { MANIFEST } = await import('./manifest');
    expect(MANIFEST['car.player'].size).toEqual([1.77, 1.04, 3.91]);
  });
});
