import * as THREE from 'three/webgpu';
import { float, floor, instanceIndex, mod, texture, uv, vec2 } from 'three/tsl';

/** Jenis signage: 0/1 = neon vertikal, 2/3 = billboard horizontal. */
export type NeonKind = 0 | 1 | 2 | 3;

export interface NeonSignItem {
  x: number;
  y: number;
  z: number;
  yaw: number;
  w: number;
  h: number;
  kind: NeonKind;
}

/**
 * Atlas signage 512×512, grid 2×2 (sel UV: 0 kiri-bawah, 1 kanan-bawah,
 * 2 kiri-atas, 3 kanan-atas; canvas di-flipY oleh three).
 * Desain digambar terdistorsi terbalik dari peregangan instansi
 * (neon vertikal direntangkan vertikal, billboard direntangkan horizontal).
 */
function makeAtlasTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  // Sel canvas: kiri-bawah (0,256) neon pink, kanan-bawah (256,256) neon cyan,
  // kiri-atas (0,0) billboard hotel, kanan-atas (256,0) billboard ramen.
  const drawVertical = (ox: number, oy: number, chars: string[], color: string, sub: string) => {
    g.save();
    g.beginPath();
    g.rect(ox, oy, 256, 256);
    g.clip();
    g.fillStyle = '#07070e';
    g.fillRect(ox, oy, 256, 256);
    g.strokeStyle = color;
    g.lineWidth = 5;
    g.shadowColor = color;
    g.shadowBlur = 14;
    g.strokeRect(ox + 16, oy + 10, 224, 236);
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // Kompresi vertikal 0.45 mengimbangi peregangan instansi neon (1.5 × 6.5 m).
    g.translate(ox + 128, oy + 128);
    g.scale(1, 0.45);
    g.font = 'bold 96px sans-serif';
    chars.forEach((ch, i) => {
      g.fillText(ch, 0, -150 + i * 150);
    });
    g.scale(1, 1 / 0.45);
    g.shadowBlur = 8;
    g.font = 'bold 26px sans-serif';
    g.fillText(sub, 0, 108);
    g.restore();
  };
  const drawBillboard = (ox: number, oy: number, title: string, sub: string, bgA: string, bgB: string, fg: string) => {
    g.save();
    g.beginPath();
    g.rect(ox, oy, 256, 256);
    g.clip();
    const grad = g.createLinearGradient(ox, oy, ox + 256, oy + 256);
    grad.addColorStop(0, bgA);
    grad.addColorStop(1, bgB);
    g.fillStyle = grad;
    g.fillRect(ox, oy, 256, 256);
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 4;
    g.strokeRect(ox + 10, oy + 62, 236, 132);
    // Kompresi horizontal 0.55 mengimbangi peregangan instansi billboard (7 × 2.6 m).
    g.translate(ox + 128, oy + 128);
    g.scale(0.55, 1);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = fg;
    g.shadowBlur = 12;
    g.font = 'bold 64px sans-serif';
    g.fillText(title, 0, -18);
    g.shadowBlur = 6;
    g.font = 'bold 34px sans-serif';
    g.fillText(sub, 0, 42);
    g.restore();
  };
  drawVertical(0, 256, ['夜', '空', '宿'], '#ff5da2', '24H');
  drawVertical(256, 256, ['月', '光', '酒', '場'], '#53e9ff', 'BAR');
  drawBillboard(0, 0, 'HOTEL YORU', '空の部屋', '#31135e', '#7a1e5e', '#ffd9ec');
  drawBillboard(256, 0, 'RAMEN 24H', '麺 夜市', '#5e1503', '#a83c06', '#ffe9c9');

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let materialCache: THREE.MeshBasicNodeMaterial | null = null;

function signMaterial(): THREE.MeshBasicNodeMaterial {
  if (!materialCache) {
    const mat = new THREE.MeshBasicNodeMaterial();
    const cellIdx = mod(float(instanceIndex), 4.0);
    const cellX = mod(cellIdx, 2.0);
    const cellY = floor(cellIdx.div(2.0));
    const cellUv = uv().mul(0.5).add(vec2(cellX.mul(0.5), cellY.mul(0.5)));
    mat.colorNode = texture(makeAtlasTexture(), cellUv).rgb.mul(1.35);
    materialCache = mat;
  }
  return materialCache;
}

/**
 * Bangun satu InstancedMesh signage. Urutan instance diatur agar
 * `instanceIndex % 4 === kind` (celah urutan diisi instance skala nol),
 * sehingga shader memilih sel atlas yang benar dengan 1 draw call.
 */
export function buildNeonSigns(items: readonly NeonSignItem[]): THREE.Group {
  const g = new THREE.Group();
  if (!items.length) return g;
  const counters = [0, 0, 0, 0];
  const sequenced = items.map((it) => {
    const seq = counters[it.kind] * 4 + it.kind;
    counters[it.kind]++;
    return { it, seq };
  });
  sequenced.sort((a, b) => a.seq - b.seq);
  const maxSeq = sequenced[sequenced.length - 1].seq;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), signMaterial(), maxSeq + 1);
  mesh.userData.isNeonSign = true;
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  dummy.scale.set(0, 0, 0);
  dummy.updateMatrix();
  sequenced.forEach(({ it, seq }) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.yaw, 0);
    dummy.scale.set(it.w, it.h, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(seq, dummy.matrix);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
  });
  // Isi celah yang belum terisi dengan skala nol.
  for (let s = 0; s <= maxSeq; s++) {
    const filled = sequenced.some((e) => e.seq === s);
    if (!filled) mesh.setMatrixAt(s, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  g.add(mesh);
  return g;
}
