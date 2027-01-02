import { quatAxisAngle, quatMul, type QuatTuple } from '../render/wheelPose';

/**
 * Matematika murni setir + genggaman tangan (tanpa three/DOM).
 *
 * Ruang lokal node `steer_wheel` di car_player.glb (meter):
 *   +X = kiri mobil, +Y = bawah bidang setir, +Z = ke arah pengemudi.
 * Sumbu putar = Z lokal; sudut + = putar ke kiri (kiri turun, kanan naik).
 * Rim berbentuk elips karena bodi mobil diregangkan sepanjang X (xScale).
 */
export type Vec3 = readonly [number, number, number];

export const STEER_WHEEL_NODE = 'steer_wheel';
/** Rasio visual sudut roda depan fisika → putaran setir. */
export const STEER_WHEEL_RATIO = 3.6;
/** Batas putaran setir ±2,3 rad (±132°). */
export const STEER_WHEEL_MAX_ANGLE = 2.3;

/** Sudut putar node setir (rad, + = kiri) dari sudut steer roda depan fisika (rad). */
export function steeringWheelAngle(steer: number): number {
  const angle = steer * STEER_WHEEL_RATIO;
  return Math.max(-STEER_WHEEL_MAX_ANGLE, Math.min(STEER_WHEEL_MAX_ANGLE, angle));
}

/** Pose node setir = quaternion dasar (tilt kolom) * putaran pada sumbu Z lokal. */
export function composeSteerWheelPose(base: QuatTuple, angle: number): [number, number, number, number] {
  return quatMul(base, quatAxisAngle(0, 0, 1, angle));
}

/**
 * Geometri rim di lingkaran ternormalisasi (sebelum regangan X bodi):
 * radius lingkaran tengah tabung 0,156 m, tebal tabung ±0,022 radial × ±0,0175 aksial.
 * Genggaman kiri/kanan simetris di ≈ 9:20 & 2:40 (10° di atas garis tengah, tepat di
 * lekukan thumb-rest di atas palang horizontal) agar tampak natural dan tidak menutupi
 * pandangan ke panel speedometer di jendela atas setir.
 * faceX=+1 menghadapkan telapak ke dalam lingkar rim sehingga jari membungkus
 * rim dari luar ke sisi dalam; beta=-35° memiringkan genggaman agar lengan
 * tetap menjangkau rim sampai batas putar ±124° (steer 0,6 × 3,6).
 */
export const STEER_RING = {
  radius: 0.156,
  xScale: 1.0887063,
  z: -0.001,
  leftDeg: -10,
  rightDeg: -170,
  betaDeg: -35,
  faceX: 1,
} as const;

/**
 * Pusat lingkaran genggam di ruang lokal bone Hand (cm native rig pengemudi):
 * sumbu +Y Hand = pergelangan → jari, +X = sumbu lingkaran genggam.
 */
export const STEER_GRIP_CENTER_CM: Vec3 = [0, 10.115, 2.077];

export type GripSide = 'Left' | 'Right';

export interface SteerGrip {
  /** Titik pusat rim yang digenggam, di ruang lokal node steer_wheel (m). */
  anchor: Vec3;
  /** Orientasi bone Hand agar lingkaran genggam pas di rim, ruang lokal node (x,y,z,w). */
  quat: QuatTuple;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 => {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
};

/** Quaternion (x,y,z,w) dari matriks rotasi berkolom x,y,z ortonormal tangan kanan. */
function quatFromBasis(x: Vec3, y: Vec3, z: Vec3): QuatTuple {
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const trace = m00 + m11 + m22;
  let qx: number, qy: number, qz: number, qw: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    qw = 0.25 * s;
    qx = (m21 - m12) / s;
    qy = (m02 - m20) / s;
    qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  return [qx / len, qy / len, qz / len, qw / len];
}

function computeGrip(thetaDeg: number): SteerGrip {
  const { radius, xScale: a, z, betaDeg, faceX } = STEER_RING;
  const th = (thetaDeg * Math.PI) / 180;
  const beta = (betaDeg * Math.PI) / 180;
  const sinT = Math.sin(th);
  const cosT = Math.cos(th);
  // Titik di elips rim + tangent berlawanan arah jarum jam (di bidang XY lokal).
  const anchor: Vec3 = [a * radius * cosT, radius * sinT, z];
  const tangent = normalize([-a * sinT, cosT, 0]);
  const radialRaw: Vec3 = [a * cosT, sinT, 0];
  const radial = normalize(sub(radialRaw, mul(tangent, dot(radialRaw, tangent))));
  // +Y Hand (pergelangan → jari) masuk ke bidang setir dan sedikit radial keluar.
  // faceX=+1: +X Hand mengikuti tangent (bukan dibalik) sehingga +Z Hand (telapak)
  // menghadap ke dalam lingkar rim — jari membungkus rim ke sisi dalam.
  const normal: Vec3 = [0, 0, 1];
  const xAxis = mul(tangent, faceX);
  let yAxis = normalize(add(mul(normal, -Math.cos(beta)), mul(radial, -Math.sin(beta))));
  const zAxis = normalize(cross(xAxis, yAxis));
  yAxis = normalize(cross(zAxis, xAxis));
  return { anchor, quat: quatFromBasis(xAxis, yAxis, zAxis) };
}

export const STEER_GRIPS: Record<GripSide, SteerGrip> = {
  Left: computeGrip(STEER_RING.leftDeg),
  Right: computeGrip(STEER_RING.rightDeg),
};

/**
 * Sudut dorong bahu tambahan (rad, mengelilingi sumbu +Y mobil) saat setir diputar jauh
 * agar bahu ikut condong maju ketika tangan menyilang melintasi setir (0 saat lurus).
 * Tanda negatif mendorong LeftShoulder maju; tanda positif mendorong RightShoulder maju.
 */
export function shoulderFollowYaw(wheelAngle: number, side: GripSide): number {
  const norm = Math.max(-1, Math.min(1, wheelAngle / STEER_WHEEL_MAX_ANGLE));
  const crossAmount = side === 'Left' ? Math.max(0, -norm) : Math.max(0, norm);
  const dropAmount = side === 'Left' ? Math.max(0, norm) : Math.max(0, -norm);
  const protract = 0.26 * crossAmount + 0.1 * dropAmount;
  if (protract === 0) return 0;
  return side === 'Left' ? -protract : protract;
}
