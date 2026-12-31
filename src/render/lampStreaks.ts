import * as THREE from 'three/webgpu';
import { abs, exp, smoothstep, uv, vec3 } from 'three/tsl';
import type { RoadSpline } from '../road/spline';
import { reflectionPoint, streakFade } from './lampStreaksMath';
import { PJU_HEAD_LATERAL, pjuFirstIndexAtOrAfter, pjuPosS } from './pjuConfig';

const POLES = 10;
const STRENGTH = 0.2;

/** Pantulan lembut lampu median: decal aditif di scene utama, 1 draw call. */
export class LampStreaks {
  readonly mesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicNodeMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const x = uv().x.sub(0.5).mul(2);
    const y = uv().y.sub(0.5).mul(2);
    const falloff = exp(x.mul(x).mul(-4).add(y.mul(y).mul(-3)))
      .mul(smoothstep(1, 0.6, abs(x))).mul(smoothstep(1, 0.6, abs(y)));
    mat.colorNode = vec3(1.0, 0.62, 0.28).mul(falloff).mul(STRENGTH);
    this.mesh = new THREE.InstancedMesh(geo, mat, POLES * 2);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    for (let i = 0; i < POLES * 2; i++) this.mesh.setColorAt(i, this.color);
    this.dummy.rotation.order = 'YXZ';
  }

  update(spline: RoadSpline, playerS: number, cam: THREE.Vector3): void {
    const ref = spline.sampleAt(Math.max(0, playerS));
    const dx = cam.x - ref.x, dz = cam.z - ref.z;
    const camS = playerS + dx * ref.tx + dz * ref.tz;
    const camD = dx * ref.nx + dz * ref.nz;
    const camH = Math.max(0.5, cam.y - ref.y);
    const first = pjuFirstIndexAtOrAfter(camS);
    let i = 0;
    for (let k = first; k < first + POLES; k++) {
      const lampS = pjuPosS(k);
      for (const lampD of [PJU_HEAD_LATERAL, -PJU_HEAD_LATERAL]) {
        const p = reflectionPoint(camS, camD, camH, lampS, lampD);
        const sp = spline.sampleAt(Math.max(0, p.s));
        const px = sp.x + p.d * sp.nx, pz = sp.z + p.d * sp.nz;
        const toCamX = cam.x - px, toCamZ = cam.z - pz;
        const dist = Math.hypot(toCamX, toCamZ);
        const yaw = Math.atan2(toCamX, toCamZ);
        this.dummy.position.set(px, sp.y + 0.02, pz);
        this.dummy.rotation.set(Math.atan(sp.slope * Math.cos(yaw - sp.yaw)) * -1, yaw, 0);
        // Dilihat landai, decal memipih sebesar camH/dist: panjang harus ikut jarak agar tampak tegak di layar.
        const width = 0.55;
        this.dummy.scale.set(width, 1, Math.max(3, Math.min(22, (2.5 * width * dist) / camH)));
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        const tunnel = spline.tunnelBlendAt(Math.max(0, lampS));
        this.mesh.setColorAt(i++, this.color.setScalar(streakFade(lampS - camS) * (1 - tunnel)));
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
