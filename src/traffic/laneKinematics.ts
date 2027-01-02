import type { AssetId } from '../assets/manifest.data';

/**
 * Kinematika sepeda (bicycle model) untuk mobil NPC, murni tanpa three.js.
 *
 * Poros belakang mengikuti jalur lateral berbentuk kuintik terhadap jarak tempuh.
 * Arah bodi adalah garis singgung jalur di poros belakang; pusat mobil berada
 * setengah wheelbase di depan poros belakang. Sudut setir roda depan mengikuti
 * atan(wheelbase * kelengkungan lintasan) dan body roll dibatasi 2° (mobil) / 3° (truk).
 */
export const WHEELBASE_M: Record<AssetId, number> = {
  'car.player': 2.3474,
  'car.compact': 2.0829,
  'car.coupe': 2.4127,
  'car.hatchback': 2.4036,
  'car.minivan': 2.8402,
  'car.offroad': 2.3207,
  'car.pickup': 3.1942,
  'car.sedan': 2.6151,
  'car.sport': 2.4519,
  'car.suv': 2.7306,
  'car.wagon': 2.6335,
};

/** Model berat/truk yang memakai batas roll lebih besar (3°). */
export const TRUCK_MODEL_IDS: readonly AssetId[] = ['car.minivan', 'car.pickup'];

export const LANE_KINEMATICS = {
  /** Panjang lintasan minimum (m) agar pindah lajur tetap mulus saat kecepatan rendah. */
  minLengthM: 18,
  /** Batas waktu penyelesaian manuver (dtk) agar mobil yang merayap/berhenti tidak macet di tengah lajur. */
  maxManeuverS: 4.5,
  /** Sudut roll maksimum mobil biasa (rad). */
  maxRollCarRad: (2 * Math.PI) / 180,
  /** Sudut roll maksimum truk/kendaraan berat (rad). */
  maxRollTruckRad: (3 * Math.PI) / 180,
  /** Gain percepatan lateral (rad per m/s²); kecil agar roll tetap halus. */
  rollGainRadPerMS2: 0.006,
} as const;

export function wheelbaseFor(modelId: AssetId): number {
  return WHEELBASE_M[modelId] ?? 2.6;
}

export function isTruckModelId(modelId: AssetId): boolean {
  return TRUCK_MODEL_IDS.includes(modelId);
}

export function maxBodyRollRad(modelId: AssetId): number {
  return isTruckModelId(modelId)
    ? LANE_KINEMATICS.maxRollTruckRad
    : LANE_KINEMATICS.maxRollCarRad;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Kurva kuintik halus 0..1: posisi, kemiringan, dan kelengkungan nol di kedua ujung. */
export function quinticLane(p: number): number {
  const u = clamp01(p);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/** Turunan pertama kuintik terhadap p (0 di ujung, puncak 1.875 di tengah). */
export function quinticLaneSlope(p: number): number {
  const u = clamp01(p);
  const a = 1 - u;
  return 30 * u * u * a * a;
}

/** Turunan kedua kuintik terhadap p (nol di ujung, ekstrem ±5.7735). */
export function quinticLaneCurvature(p: number): number {
  const u = clamp01(p);
  const v = 60 * u * (1 - u) * (1 - 2 * u);
  return v === 0 ? 0 : v;
}

/** Panjang lintasan pindah lajur dari jarak tempuh tempuh nominal, dengan batas minimum. */
export function laneChangeLengthFor(speedMs: number, durationS: number): number {
  const nominal = Math.abs(speedMs) * Math.max(0, durationS);
  return Math.max(LANE_KINEMATICS.minLengthM, nominal);
}

/**
 * State minimum yang dibutuhkan kinematika. TrafficCar memenuhi antarmuka ini secara struktural
 * sehingga helper yang sama dipakai fisika, tabrakan, near miss, dan render.
 */
export interface LaneKinematicsCar {
  modelId: AssetId;
  dir: 1 | -1;
  v: number;
  d: number;
  laneYaw: number;
  laneChangeProgress: number;
  laneChangeLength: number;
  fromD: number;
  toD: number;
  wrecked: boolean;
  wreckVd: number;
  wreckYaw: number;
  wreckYawRate: number;
}

export interface LaneKinematics {
  wheelbase: number;
  rearD: number;
  centerD: number;
  slip: number;
  slipDs: number;
  /** Kelengkungan lintasan dunia bertanda (+ = belok kiri) searah gerak maju. */
  curvature: number;
  steer: number;
  roll: number;
  /** Kecepatan lateral akibat manuver pindah lajur (m/s, +d). */
  laneLateralSpeed: number;
  yawRate: number;
}

export function emptyLaneKinematics(): LaneKinematics {
  return {
    wheelbase: 0,
    rearD: 0,
    centerD: 0,
    slip: 0,
    slipDs: 0,
    curvature: 0,
    steer: 0,
    roll: 0,
    laneLateralSpeed: 0,
    yawRate: 0,
  };
}

function fillLaneKinematics(
  out: LaneKinematics,
  car: LaneKinematicsCar,
  roadCurvature: number,
  progress = car.laneChangeProgress,
): void {
  const wb = wheelbaseFor(car.modelId);
  const dir = car.dir;
  const u = clamp01(progress);
  const length = car.laneChangeLength;
  let slip = 0;
  let slipDs = 0;
  let laneLateralSpeed = 0;
  let rearD = car.d;
  let centerD = car.d;

  if (length > 0 && progress > 0) {
    const delta = car.toD - car.fromD;
    const qd = quinticLaneSlope(u);
    const qdd = quinticLaneCurvature(u);
    const travelSlope = (delta * qd) / length;
    const ddDs = dir * travelSlope;
    const d2dDs2 = (delta * qdd) / (length * length);
    rearD = car.fromD + delta * quinticLane(u);
    const rawDen = 1 - roadCurvature * rearD;
    const den = Math.abs(rawDen) < 0.2 ? (rawDen >= 0 ? 0.2 : -0.2) : rawDen;
    slip = Math.atan2(ddDs, den);
    const denomSq = den * den + ddDs * ddDs;
    slipDs = (((den * d2dDs2) + roadCurvature * ddDs * ddDs) / denomSq);
    laneLateralSpeed = ddDs * car.v;
    centerD = rearD + dir * (wb * 0.5) * Math.sin(slip);
  } else if (length <= 0 && car.laneYaw !== 0) {
    // Kompatibilitas state lama/manual: laneYaw kosmetik tanpa lintasan jarak.
    slip = car.laneYaw;
  }

  const curvature = dir * (roadCurvature + slipDs);
  const steer = Math.atan(wb * curvature);
  const maxRoll = maxBodyRollRad(car.modelId);
  const rawRoll = car.v * car.v * curvature * LANE_KINEMATICS.rollGainRadPerMS2;
  const roll = Math.max(-maxRoll, Math.min(maxRoll, rawRoll));

  out.wheelbase = wb;
  out.rearD = rearD;
  out.centerD = centerD;
  out.slip = slip;
  out.slipDs = slipDs;
  out.curvature = curvature;
  out.steer = steer;
  out.roll = roll;
  out.laneLateralSpeed = laneLateralSpeed;
  out.yawRate = (roadCurvature + slipDs) * car.v + (car.wrecked ? car.wreckYawRate : 0);
}

export function laneKinematicsFor(
  car: LaneKinematicsCar,
  roadCurvature = 0,
  out: LaneKinematics = emptyLaneKinematics(),
): LaneKinematics {
  fillLaneKinematics(out, car, roadCurvature);
  return out;
}

/** Posisi lateral pusat mobil pada progres lintasan tertentu (dipakai saat update manuver). */
export function laneCenterDAtProgress(
  car: LaneKinematicsCar,
  progress: number,
  roadCurvature: number,
  out: LaneKinematics = emptyLaneKinematics(),
): number {
  fillLaneKinematics(out, car, roadCurvature, progress);
  return out.centerD;
}

/** Sampel jalan minimum yang dibutuhkan pose dunia; cocok dengan SplineSample. */
export interface RoadPoseSample {
  x: number;
  z: number;
  y: number;
  slope: number;
  yaw: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  curvature: number;
}

const FLAT_ROAD: RoadPoseSample = {
  x: 0,
  z: 0,
  y: 0,
  slope: 0,
  yaw: 0,
  tx: 0,
  tz: 1,
  nx: 1,
  nz: 0,
  curvature: 0,
};

export interface TrafficPose extends LaneKinematics {
  x: number;
  y: number;
  z: number;
  /** Yaw bodi dunia termasuk slip dan wreckYaw. */
  yaw: number;
  /** Posisi poros belakang di dunia. */
  rearX: number;
  rearZ: number;
  roadYaw: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  slope: number;
  vx: number;
  vz: number;
}

export function emptyTrafficPose(): TrafficPose {
  return {
    ...emptyLaneKinematics(),
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    rearX: 0,
    rearZ: 0,
    roadYaw: 0,
    tx: 0,
    tz: 1,
    nx: 1,
    nz: 0,
    slope: 0,
    vx: 0,
    vz: 0,
  };
}

/**
 * Pose dunia bersama untuk render, OBB tabrakan, dan near miss.
 * `sample` = sampel spline pada s mobil (atau null untuk jalan lurus slice500).
 */
export function computeTrafficPose(
  car: LaneKinematicsCar & { s: number },
  sample: RoadPoseSample | null | undefined,
  out: TrafficPose = emptyTrafficPose(),
): TrafficPose {
  const sp = sample ?? FLAT_ROAD;
  fillLaneKinematics(out, car, sp.curvature);
  out.roadYaw = sp.yaw;
  out.tx = sp.tx;
  out.tz = sp.tz;
  out.nx = sp.nx;
  out.nz = sp.nz;
  out.slope = sp.slope;
  // Untuk sampel spline, sp sudah berada di s mobil. Untuk jalan lurus (sample null),
  // posisi = (x=d, z=s) seperti konvensi slice500.
  const baseX = sample ? sp.x : sp.tx * car.s;
  const baseZ = sample ? sp.z : sp.tz * car.s;
  out.x = baseX + out.centerD * sp.nx;
  out.y = sp.y;
  out.z = baseZ + out.centerD * sp.nz;
  out.yaw = sp.yaw
    + (car.dir === -1 ? Math.PI : 0)
    + out.slip
    + (car.wrecked ? car.wreckYaw : 0);
  const halfWb = out.wheelbase * 0.5;
  out.rearX = out.x - halfWb * Math.sin(out.yaw);
  out.rearZ = out.z - halfWb * Math.cos(out.yaw);
  const latSpeed = out.laneLateralSpeed + (car.wrecked ? car.wreckVd : 0);
  out.vx = sp.tx * car.v + sp.nx * latSpeed;
  out.vz = sp.tz * car.v + sp.nz * latSpeed;
  return out;
}
