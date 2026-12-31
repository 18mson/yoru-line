import * as THREE from 'three/webgpu';
import type { RoadSpline } from '../road/spline';
import { PJU_HEAD_LATERAL, PJU_HEAD_Y, pjuFirstIndexAtOrAfter, pjuPosS } from './pjuConfig';
import { haloFade } from './lampHalosMath';

const POLES = 16;
const SIZE = 3.6;
const STRENGTH = 0.5;

function makeHaloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Halo sprite aditif di kepala lampu PJU (billboard CPU, 1 draw call). */
export class LampHalos {
  readonly mesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor() {
    const mat = new THREE.MeshBasicMaterial({
      map: makeHaloTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    mat.color.setRGB(1.4, 1.0, 0.55);
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, POLES * 2);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.dummy.rotation.order = 'YXZ';
    for (let i = 0; i < POLES * 2; i++) this.mesh.setColorAt(i, this.color.setScalar(0));
  }

  private writeInstance(i: number, x: number, y: number, z: number, cam: THREE.Vector3): void {
    this.dummy.position.set(x, y, z);
    this.dummy.lookAt(cam.x, cam.y, cam.z);
    this.dummy.scale.setScalar(SIZE);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    const dist = this.dummy.position.distanceTo(cam);
    this.mesh.setColorAt(i, this.color.setScalar(haloFade(dist) * STRENGTH));
  }

  private finish(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  updateSpline(spline: RoadSpline, playerS: number, cam: THREE.Vector3): void {
    const first = pjuFirstIndexAtOrAfter(playerS - 70);
    let i = 0;
    for (let k = first; k < first + POLES; k++) {
      const sp = spline.sampleAt(Math.max(0, pjuPosS(k)));
      for (const side of [1, -1]) {
        const d = side * PJU_HEAD_LATERAL;
        this.writeInstance(i++, sp.x + d * sp.nx, sp.y + PJU_HEAD_Y, sp.z + d * sp.nz, cam);
      }
    }
    this.finish();
  }

  updateStraight(playerZ: number, cam: THREE.Vector3): void {
    // Kepala lampu mode lurus berada pada grid lokal chunk 500 m (bukan grid global),
    // jadi halo diambil dari ketiga chunk yang mungkin terlihat lalu disaring rentangnya.
    const base = Math.floor(playerZ / 500) * 500;
    let i = 0;
    for (const chunkPos of [base - 500, base, base + 500]) {
      for (let k = 0; k < 20 && i < POLES * 2; k++) {
        const z = chunkPos + pjuPosS(k);
        if (z < playerZ - 70 || z > playerZ + 420) continue;
        for (const side of [1, -1]) {
          if (i >= POLES * 2) break;
          this.writeInstance(i++, side * PJU_HEAD_LATERAL, PJU_HEAD_Y, z, cam);
        }
      }
    }
    for (; i < POLES * 2; i++) {
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setScalar(0));
    }
    this.finish();
  }
}
