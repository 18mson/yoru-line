/**
 * IK dua tulang (bahu → siku → pergelangan) murni tanpa three/DOM.
 * Semua vektor di ruang dunia; delta berupa rotasi dunia yang dikalikan di kiri
 * quaternion dunia bone saat ini. Versi runtime menulis ke `out` agar nol alokasi.
 */
export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
type MutVec3 = [number, number, number];
type MutQuat = [number, number, number, number];

export interface ArmIkResult {
  /** Rotasi dunia untuk bone lengan atas (Arm). */
  armDelta: MutQuat;
  /** Rotasi dunia untuk bone lengan bawah (ForeArm), diterapkan setelah armDelta. */
  foreDelta: MutQuat;
  elbow: MutVec3;
  wrist: MutVec3;
  target: MutVec3;
  reachable: boolean;
}

export function createArmIkResult(): ArmIkResult {
  return {
    armDelta: [0, 0, 0, 1],
    foreDelta: [0, 0, 0, 1],
    elbow: [0, 0, 0],
    wrist: [0, 0, 0],
    target: [0, 0, 0],
    reachable: false,
  };
}

const EPS = 1e-4;

/** Rotasikan vektor oleh quaternion (x,y,z,w), menulis ke `out`. */
export function rotateVecInto(
  q: Quat,
  x: number,
  y: number,
  z: number,
  out: MutVec3,
): void {
  const [qx, qy, qz, qw] = q;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  out[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

/** Rotasikan vektor oleh quaternion (x,y,z,w). */
export function rotateVec(q: Quat, v: Vec3): Vec3 {
  const out: MutVec3 = [0, 0, 0];
  rotateVecInto(q, v[0], v[1], v[2], out);
  return out;
}

/** Tulis quaternion rotasi terpendek dari arah a ke arah b ke `out`. */
function quatFromToInto(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  out: MutQuat,
): void {
  const la = Math.hypot(ax, ay, az) || 1;
  const lb = Math.hypot(bx, by, bz) || 1;
  const ux = ax / la, uy = ay / la, uz = az / la;
  const vx = bx / lb, vy = by / lb, vz = bz / lb;
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  const w = 1 + ux * vx + uy * vy + uz * vz;
  if (w < 1e-6) {
    // Berlawanan arah: pilih sumbu tegak lurus sembarang.
    let px: number, py: number, pz: number;
    if (Math.abs(ux) < 0.9) {
      px = 0; py = -uz; pz = uy;
    } else {
      px = -uz; py = 0; pz = ux;
    }
    const lp = Math.hypot(px, py, pz) || 1;
    out[0] = px / lp; out[1] = py / lp; out[2] = pz / lp; out[3] = 0;
    return;
  }
  const l = Math.hypot(cx, cy, cz, w) || 1;
  out[0] = cx / l; out[1] = cy / l; out[2] = cz / l; out[3] = w / l;
}

/** Quaternion rotasi terpendek dari arah a ke arah b. */
export function quatFromTo(a: Vec3, b: Vec3): Quat {
  const out: MutQuat = [0, 0, 0, 1];
  quatFromToInto(a[0], a[1], a[2], b[0], b[1], b[2], out);
  return out;
}

/**
 * Selesaikan IK dua tulang. `poleDir` = arah dorong siku di ruang dunia
 * (tidak harus tegak lurus sumbu bahu→target).
 */
export function solveArmIk(
  shoulder: Vec3,
  elbow: Vec3,
  wrist: Vec3,
  target: Vec3,
  poleDir: Vec3,
  out: ArmIkResult = createArmIkResult(),
): ArmIkResult {
  const sx = shoulder[0], sy = shoulder[1], sz = shoulder[2];
  const ux = elbow[0] - sx, uy = elbow[1] - sy, uz = elbow[2] - sz;
  const fx = wrist[0] - elbow[0], fy = wrist[1] - elbow[1], fz = wrist[2] - elbow[2];
  const l1 = Math.hypot(ux, uy, uz);
  const l2 = Math.hypot(fx, fy, fz);
  const tx = target[0] - sx, ty = target[1] - sy, tz = target[2] - sz;
  const dRaw = Math.hypot(tx, ty, tz);
  const dMin = Math.abs(l1 - l2) + EPS;
  const dMax = l1 + l2 - EPS;
  const d = Math.max(dMin, Math.min(dMax, dRaw));
  out.reachable = dRaw <= dMax && dRaw >= dMin;

  let axisX: number, axisY: number, axisZ: number;
  let cx: number, cy: number, cz: number;
  if (dRaw > 1e-9) {
    axisX = tx / dRaw; axisY = ty / dRaw; axisZ = tz / dRaw;
    const k = d / dRaw;
    cx = sx + tx * k; cy = sy + ty * k; cz = sz + tz * k;
  } else {
    axisX = 0; axisY = 0; axisZ = 1;
    cx = sx; cy = sy; cz = sz;
  }
  out.target[0] = cx; out.target[1] = cy; out.target[2] = cz;

  // Pole diproyeksikan tegak lurus sumbu bahu→target.
  const pDot = poleDir[0] * axisX + poleDir[1] * axisY + poleDir[2] * axisZ;
  let px = poleDir[0] - axisX * pDot;
  let py = poleDir[1] - axisY * pDot;
  let pz = poleDir[2] - axisZ * pDot;
  if (Math.hypot(px, py, pz) < 1e-6) {
    px = -axisZ; py = 0; pz = axisX;
    if (Math.hypot(px, py, pz) < 1e-6) { px = 0; py = -axisZ; pz = axisY; }
    const pp = px * axisX + py * axisY + pz * axisZ;
    px -= axisX * pp; py -= axisY * pp; pz -= axisZ * pp;
  }
  const pl = Math.hypot(px, py, pz) || 1;
  px /= pl; py /= pl; pz /= pl;

  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const ex = sx + axisX * along + px * h;
  const ey = sy + axisY * along + py * h;
  const ez = sz + axisZ * along + pz * h;
  out.elbow[0] = ex; out.elbow[1] = ey; out.elbow[2] = ez;

  quatFromToInto(ux, uy, uz, ex - sx, ey - sy, ez - sz, out.armDelta);

  // Arah lengan bawah setelah armDelta, lalu diputar ke target.
  const fa: MutVec3 = [0, 0, 0];
  rotateVecInto(out.armDelta, fx, fy, fz, fa);
  const dfx = cx - ex, dfy = cy - ey, dfz = cz - ez;
  quatFromToInto(fa[0], fa[1], fa[2], dfx, dfy, dfz, out.foreDelta);
  const dl = Math.hypot(dfx, dfy, dfz) || 1;
  out.wrist[0] = ex + (dfx / dl) * l2;
  out.wrist[1] = ey + (dfy / dl) * l2;
  out.wrist[2] = ez + (dfz / dl) * l2;
  return out;
}
