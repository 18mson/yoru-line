import * as THREE from 'three/webgpu';
import type { SplineSample } from '../road/spline';

const _ux = new THREE.Vector3();
const _uy = new THREE.Vector3();
const _uz = new THREE.Vector3();
const _basis = new THREE.Matrix4();

/** Vektor normal atas bidang jalan 3D (termasuk kemiringan slope). */
export function roadUp3(nx: number, nz: number, slope: number, out = new THREE.Vector3()): THREE.Vector3 {
  const inv = 1 / Math.hypot(1, slope);
  return out.set(slope * nz * inv, inv, -slope * nx * inv);
}

/** Vektor maju 3D sepanjang spline (termasuk elevasi). */
export function roadForward3(
  tx: number,
  tz: number,
  slope: number,
  dir = 1,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const inv = 1 / Math.hypot(1, slope);
  return out.set(tx * dir * inv, slope * dir * inv, tz * dir * inv);
}

/**
 * Quaternion kerangka jalan 3D: lokal +Z = arah maju (dir = +1 searah s, -1 berlawanan),
 * lokal +Y = normal atas jalan, lokal +X = samping kiri jalan.
 */
export function setRoadFrameQuaternion(
  out: THREE.Quaternion,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  slope: number,
  dir = 1,
): THREE.Quaternion {
  roadForward3(tx, tz, slope, dir, _uz);
  roadUp3(nx, nz, slope, _uy);
  _ux.crossVectors(_uy, _uz).normalize();
  _basis.makeBasis(_ux, _uy, _uz);
  return out.setFromRotationMatrix(_basis);
}

/**
 * Quaternion untuk bidang datar di atas permukaan jalan (dekal/cermin garis) yang
 * menghadap ke arah (towardX, towardZ) dalam bidang singgung jalan.
 */
export function setRoadSurfaceQuaternion(
  out: THREE.Quaternion,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  slope: number,
  towardX: number,
  towardZ: number,
): THREE.Quaternion {
  roadUp3(nx, nz, slope, _uy);
  const len = Math.hypot(towardX, towardZ);
  if (len < 1e-4) {
    roadForward3(tx, tz, slope, 1, _uz);
  } else {
    let dx = towardX / len;
    let dz = towardZ / len;
    // Proyeksikan ke bidang singgung (buang komponen sepanjang normal jalan)
    const d = dx * _uy.x + dz * _uy.z;
    dx -= _uy.x * d;
    dz -= _uy.z * d;
    const dy = -_uy.y * d;
    const l2 = Math.hypot(dx, dy, dz);
    if (l2 < 1e-4) {
      roadForward3(tx, tz, slope, 1, _uz);
    } else {
      _uz.set(dx / l2, dy / l2, dz / l2);
    }
  }
  _ux.crossVectors(_uy, _uz).normalize();
  _basis.makeBasis(_ux, _uy, _uz);
  return out.setFromRotationMatrix(_basis);
}

/** Ambil frame sampel spline; null jika jalur lurus slice500 (datar). */
export function flatRoadSample(): Pick<SplineSample, 'x' | 'z' | 'y' | 'slope' | 'yaw' | 'tx' | 'tz' | 'nx' | 'nz'> {
  return { x: 0, z: 0, y: 0, slope: 0, yaw: 0, tx: 0, tz: 1, nx: 1, nz: 0 };
}
