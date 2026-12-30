import * as THREE from 'three/webgpu';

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

  // Signed distance rounded-box di ruang [-1, 1]^2
  const halfW = 0.56;
  const halfL = 0.64;
  const r = 0.22;
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const qx = Math.max(Math.abs(nx) - halfW, 0);
      const qy = Math.max(Math.abs(ny) - halfL, 0);
      const dist = Math.hypot(qx, qy) - r;
      // Smooth falloff dari inti gelap di bawah sasis ke 0 di tepi
      const t = Math.max(0, Math.min(1, 1 - (dist + 0.12) / 0.34));
      const alpha = Math.round(t * t * (3 - 2 * t) * 255);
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
    opacity: 0.78,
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
  const geo = new THREE.PlaneGeometry(width * 1.16, length * 1.08);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, getShadowMaterial());
  mesh.position.y = CONTACT_SHADOW_Y;
  mesh.renderOrder = 2;
  return mesh;
}
