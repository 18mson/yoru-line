export type QuatTuple = readonly [number, number, number, number];

export function quatAxisAngle(ax: number, ay: number, az: number, angle: number): [number, number, number, number] {
  const h = angle * 0.5;
  const s = Math.sin(h);
  return [ax * s, ay * s, az * s, Math.cos(h)];
}

export function quatMul(
  a: QuatTuple,
  b: QuatTuple,
): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/**
 * Urutan rotasi node roda: steer (Y) * base (camber asli) * spin (X lokal).
 * Spin harus di paling kanan agar terjadi di poros roda yang sudah dicamber,
 * bukan di sumbu X bodi (yang membuat roda berpresesi/bergoyang).
 */
export function composeWheelPose(steer: number, base: QuatTuple, spin: number): [number, number, number, number] {
  return quatMul(quatMul(quatAxisAngle(0, 1, 0, steer), base), quatAxisAngle(1, 0, 0, spin));
}

/** Rotasikan vektor oleh quaternion (x,y,z,w). */
export function rotateVec3(q: QuatTuple, v: readonly [number, number, number]): [number, number, number] {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}
