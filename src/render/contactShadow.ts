import * as THREE from 'three/webgpu';
import {
  CONTACT_SHADOW_LENGTH_SCALE,
  CONTACT_SHADOW_OPACITY,
  CONTACT_SHADOW_RENDER_ORDER,
  CONTACT_SHADOW_WIDTH_SCALE,
  contactShadowAlpha,
} from './contactShadowMath';

let sharedTex: THREE.CanvasTexture | null = null;
let sharedMat: THREE.MeshBasicMaterial | null = null;

/** Tekstur bayangan kotak-bulat lembut agar mengikuti siluet mobil (bukan bulat). */
function getShadowMaterial(): THREE.MeshBasicMaterial {
  if (sharedMat) return sharedMat;

  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const d = img.data;

  // Inti gelap menutup seluruh siluet + tapak ban, memudar lembut di luar siluet.
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const alpha = Math.round(contactShadowAlpha(nx, ny) * 255);
      const idx = (y * size + x) * 4;
      d[idx] = 0;
      d[idx + 1] = 0;
      d[idx + 2] = 0;
      d[idx + 3] = alpha;
    }
  }
  g.putImageData(img, 0, 0);

  sharedTex = new THREE.CanvasTexture(c);
  sharedTex.colorSpace = THREE.SRGBColorSpace;
  sharedMat = new THREE.MeshBasicMaterial({
    map: sharedTex,
    transparent: true,
    opacity: CONTACT_SHADOW_OPACITY,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  return sharedMat;
}

export const CONTACT_SHADOW_Y = 0.022;

/** Dekal bayangan kontak yang mengikuti ukuran [lebar, panjang] mobil tanpa z-fighting. */
export function createContactShadowMesh(width: number, length: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width * CONTACT_SHADOW_WIDTH_SCALE, length * CONTACT_SHADOW_LENGTH_SCALE);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, getShadowMaterial());
  mesh.position.y = CONTACT_SHADOW_Y;
  mesh.renderOrder = CONTACT_SHADOW_RENDER_ORDER;
  return mesh;
}

/** Dekal bayangan dinamis terpisah (material independen) untuk proyeksi arah cahaya PJU & NPC. */
export function createDynamicCastShadowMesh(width: number, length: number): THREE.Mesh {
  getShadowMaterial();
  const geo = new THREE.PlaneGeometry(width * CONTACT_SHADOW_WIDTH_SCALE, length * CONTACT_SHADOW_LENGTH_SCALE);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: sharedTex!,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = CONTACT_SHADOW_Y - 0.002;
  mesh.renderOrder = CONTACT_SHADOW_RENDER_ORDER;
  return mesh;
}
