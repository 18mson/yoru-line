import type { CarState } from '../physics/car';
import { clamp } from '../physics/car';

/** Lintasan oval uji dari prototipe. Akan diganti generator spline di fase 4. */
export const OVAL = { R: 160, L: 350, W: 18 } as const;
export const OVAL_LEN = 4 * OVAL.L + 2 * Math.PI * OVAL.R;

/** Titik pada garis tengah: s sepanjang oval, off = geser ke luar. Hasil [x, z, yaw]. */
export function ovalPath(s: number, off: number): [number, number, number] {
  const { R, L } = OVAL;
  s = ((s % OVAL_LEN) + OVAL_LEN) % OVAL_LEN;
  const r = R + off, A = Math.PI * R;
  if (s < 2 * L) return [r, -L + s, 0];
  if (s < 2 * L + A) {
    const a = (s - 2 * L) / R;
    return [r * Math.cos(a), L + r * Math.sin(a), -a];
  }
  if (s < 4 * L + A) return [-r, L - (s - 2 * L - A), Math.PI];
  const a = Math.PI + (s - 4 * L - A) / R;
  return [r * Math.cos(a), -L + r * Math.sin(a), -a];
}

export const OVAL_START = { x: OVAL.R, z: -OVAL.L + 20, psi: 0 } as const;

/** Pembatas tepi jalan. Mengubah posisi dan kecepatan mobil jika menembus. */
export function collideOval(S: CarState): void {
  const { R, L, W } = OVAL;
  const cz = clamp(S.z, -L, L);
  const dx = S.x, dz = S.z - cz;
  const dist = Math.hypot(dx, dz) || 1;
  const off = dist - R, lim = W / 2 - 1;
  if (Math.abs(off) <= lim) return;
  const sg = Math.sign(off);
  const nx = (dx / dist) * sg, nz = (dz / dist) * sg;
  const pen = Math.abs(off) - lim;
  S.x -= nx * pen;
  S.z -= nz * pen;
  const sp = Math.sin(S.psi), cp = Math.cos(S.psi);
  let vx = S.u * sp + S.v * cp, vz = S.u * cp - S.v * sp;
  const vn = vx * nx + vz * nz;
  if (vn > 0) {
    const k = 1 - Math.min(0.3, vn * 0.02);
    vx = (vx - 1.3 * vn * nx) * k;
    vz = (vz - 1.3 * vn * nz) * k;
    S.u = vx * sp + vz * cp;
    S.v = vx * cp - vz * sp;
    S.r *= 0.9;
  }
}
