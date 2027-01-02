import { MANIFEST, type AssetId } from '../assets/manifest.data';
import { clamp } from '../physics/car';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';
import {
  BLINKER_TIME_S,
  HORN_BLINKER_TIME_S,
  LANE_CHANGE_CONFIG,
} from './blinker';
import {
  LANE_KINEMATICS,
  emptyLaneKinematics,
  isTruckModelId,
  laneCenterDAtProgress,
  laneChangeLengthFor,
  laneKinematicsFor,
} from './laneKinematics';
import { MAX_NPC_DENTS, emptyDent, writeDent, type Dent } from './dentDamage';
import {
  TRAFFIC_CONFIG,
  TrafficDirector,
  scaleSectorDensity,
  type DirectorPhase,
  type TrafficSector,
} from './director';

const [, , PLAYER_LENGTH] = MANIFEST['car.player'].size;
const [PLAYER_WIDTH] = MANIFEST['car.player'].size;
const PLAYER_HALF_L = PLAYER_LENGTH * 0.5;
const PLAYER_HALF_W = PLAYER_WIDTH * 0.5;

/** Jarak bersih minimal ke pemain saat berhenti (meter, bemper ke bemper). */
const PLAYER_STANDSTILL_GAP = 3.8;
/** Kecepatan maksimum NPC (km/jam -> m/s); dipakai saat mengejar leader agar jarak fase tidak melebar. */
const TRAFFIC_MAX_SPEED_MS = 120 / 3.6;
/** Waktu reaksi + deselerasi nyaman untuk kurva pengereman kinematis NPC. */
const FOLLOW_REACTION_S = 0.45;
const FOLLOW_COMFORT_DECEL = 4.8;
const FOLLOW_EMERGENCY_DECEL = 12.5;
/** Lebar koridor samping saat mendeteksi pemain (meter, di luar setengah lebar kedua mobil). */
const PLAYER_LAT_MARGIN = 0.45;
const PLAYER_LATERAL_HORIZON_S = 0.9;
const PLAYER_LONG_HORIZON_S = 3.0;
/** Klakson pemain: NPC searah di lajur pemain sampai jarak ini di depan bereaksi. */
export const HORN_RANGE_M = 40;
export const HORN_LATERAL_M = 2.2;
/** Jeda reaksi NPC setelah klakson (dtk). */
export const HORN_REACTION_MIN_S = 0.3;
export const HORN_REACTION_MAX_S = 0.6;
/** Cooldown reaksi per NPC (dtk). */
export const HORN_COOLDOWN_S = 3;
/** Sebagian NPC cuek terhadap klakson. */
export const HORN_IGNORE_CHANCE = 0.2;
/** Tambahan kecepatan halus saat tidak ada lajur aman untuk minggir (m/s). */
export const HORN_BOOST_MS = 3.0;
export const HORN_BOOST_DECAY_MS2 = 1.5;
export const HORN_ACCEL_MS2 = 1.4;
/** Truk/van berat: akselerasi & tambahan kecepatan jauh lebih kecil agar tidak melonjak. */
export const HORN_TRUCK_BOOST_MS = 1.0;
export const HORN_TRUCK_DECAY_MS2 = 0.4;
export const HORN_TRUCK_ACCEL_MS2 = 0.5;
/** Model berat/truk (tanpa model truk khusus, minivan & pickup mewakili kendaraan besar). */
export function isTruckModel(id: AssetId): boolean {
  return isTruckModelId(id);
}

/** Sifat cuek deterministik per NPC (~20% dari id). */
export function isHornDeaf(id: number): boolean {
  let h = Math.imul(id + 1, 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 3266489917) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296 < HORN_IGNORE_CHANCE;
}

/** Mundur menjauh saat terhalang pemain yang berhenti. */
const REVERSE_TRIGGER_GAP = 5.0;
const REVERSE_TARGET_GAP = 8.5;
const REVERSE_SPEED = 2.2;
const REVERSE_TIME_S = 2.4;
const REVERSE_REAR_MARGIN = 2.5;
const REVERSE_REAR_COOLDOWN = 0.8;
/** Fase 6.5: dinamika NPC terpental (wreck): rem, gesek lateral, redaman putaran & pembatas jalan. */
export const WRECK_BRAKE_DECEL = 7.5;
export const WRECK_LATERAL_DECEL = 6.5;
export const WRECK_YAW_DAMP = 2.2;
export const WRECK_BARRIER_RESTITUTION = 0.28;
/** Batas dalam lateral dari sumbu median agar bodi tidak menembus pembatas tengah. */
const WRECK_MEDIAN_LIMIT = HIGHWAY.medianHalfW + 0.2;

interface CarAiState {
  reverseTimer: number;
  reverseCooldown: number;
  laneChangeCooldown: number;
  /** Sisa cooldown reaksi klakson per NPC (dtk). */
  hornCooldown: number;
  /** Hitung mundur jeda reaksi klakson; 0 = tidak ada reaksi tertunda. */
  hornDelay: number;
  /** Tambahan kecepatan halus aktif (m/s), meluruh linear. */
  hornBoost: number;
  hornBoostDecay: number;
  /** Durasi manuver pindah lajur aktif (dtk); ditetapkan saat mulai. */
  laneChangeDurationS: number;
}

function newAiState(): CarAiState {
  return {
    reverseTimer: 0,
    reverseCooldown: 0,
    laneChangeCooldown: 0,
    hornCooldown: 0,
    hornDelay: 0,
    hornBoost: 0,
    hornBoostDecay: 0,
    laneChangeDurationS: LANE_CHANGE_CONFIG.laneChangeS,
  };
}

export const TRAFFIC_MODEL_IDS: readonly AssetId[] = [
  'car.compact',
  'car.coupe',
  'car.hatchback',
  'car.minivan',
  'car.offroad',
  'car.pickup',
  'car.sedan',
  'car.sport',
  'car.suv',
  'car.wagon',
] as const;

/** Batas relS yang benar-benar dirender pemain (sama dengan cull TrafficRenderer). */
export const TRAFFIC_VISIBLE_BACK = TRAFFIC_CONFIG.visible.back;
export const TRAFFIC_VISIBLE_FRONT = TRAFFIC_CONFIG.visible.front;

/**
 * Zona spawn/despawn seluruhnya di luar rentang terlihat: depan > 480 m
 * (di balik fog far 460-480), belakang < -60 m. Tidak ada spawn/despawn yang terlihat.
 */
export const TRAFFIC_ZONE = TRAFFIC_CONFIG.zone;

/** Margin longitudinal tambahan agar celah antarlajur tetap lega dilewati pemain (m). */
export const PASSAGE_GAP_MARGIN = 2.0;
const SPAWN_INTERVAL_SAME_S = TRAFFIC_CONFIG.spawnIntervalSameS;
const SPAWN_INTERVAL_OPP_S = TRAFFIC_CONFIG.spawnIntervalOppS;
const SPAWN_RETRY_S = TRAFFIC_CONFIG.spawnRetryS;

export interface TrafficConfig {
  seed?: number;
  /** Jumlah NPC maksimum di jalur searah pemain (default 36, dibatasi config.maxSameDir). */
  sameDirCount?: number;
  /** Jumlah NPC maksimum di jalur lawan arah (default 4). */
  oppDirCount?: number;
  /** Penentu sektor jalan pada posisi s; default kota (kepadatan penuh). */
  sectorAt?: (s: number) => TrafficSector;
}

export interface TrafficCar {
  id: number;
  modelId: AssetId;
  halfW: number;
  halfL: number;
  /** 1 = searah pemain (+s), -1 = lawan arah (-s). */
  dir: 1 | -1;
  lane: 0 | 1 | 2;
  targetLane: 0 | 1 | 2;
  s: number;
  d: number;
  /** Kecepatan longitudinal bertanda sepanjang +s (m/s). */
  v: number;
  /** Kecepatan jelajah target (m/s, selalu positif). */
  targetSpeed: number;
  /** -1 = sein kanan, 0 = mati, 1 = sein kiri (relatif arah hadap mobil). */
  blinker: -1 | 0 | 1;
  blinkerTimer: number;
  laneChangeProgress: number;
  /** Panjang lintasan manuver pindah lajur aktif (m); 0 saat tidak manuver. */
  laneChangeLength: number;
  fromD: number;
  toD: number;
  /** Sudut hidung relatif arah jalan saat pindah lajur (rad, + kiri). */
  laneYaw: number;
  braking: boolean;
  /** Fase 6.5: NPC terpental setelah benturan (state wreck datar agar packing & reuse tanpa alokasi). */
  wrecked: boolean;
  /** Kecepatan lateral +d akibat benturan (m/s). */
  wreckVd: number;
  /** Offset yaw lokal dari arah jalan (rad); positif = berputar ke kiri (+X lokal). */
  wreckYaw: number;
  /** Kecepatan sudut yaw tambahan (rad/s). */
  wreckYawRate: number;
  /** Fase 6.6: bitmask lampu rusak per sudut (lihat lampDamage.ts). */
  lampBroken: number;
  /** Fase 6.6: penyok bodi visual (maks MAX_NPC_DENTS; lihat dentDamage.ts). */
  dents: Dent[];
}

/** Setengah bentang lateral OBB NPC setelah memperhitungkan yaw wreck (m). */
export function trafficLateralHalf(c: TrafficCar): number {
  const yaw = c.wrecked ? c.wreckYaw : 0;
  return Math.abs(Math.cos(yaw)) * c.halfW + Math.abs(Math.sin(yaw)) * c.halfL;
}

/** Setengah bentang longitudinal OBB NPC setelah memperhitungkan yaw wreck (m). */
export function trafficLongitudinalHalf(c: TrafficCar): number {
  const yaw = c.wrecked ? c.wreckYaw : 0;
  return Math.abs(Math.cos(yaw)) * c.halfL + Math.abs(Math.sin(yaw)) * c.halfW;
}

/** Bersihkan state wreck (dipakai saat respawn atau toggle dimatikan). */
export function resetWreck(c: TrafficCar): void {
  c.wrecked = false;
  c.wreckVd = 0;
  c.wreckYaw = 0;
  c.wreckYawRate = 0;
}

/**
 * Majukan NPC yang terpental: meluncur lateral, berputar, mengerem hingga berhenti,
 * lalu dijepit pembatas median/tepi jalan. Murni tanpa three.js.
 */
export function stepWreckCar(c: TrafficCar, dt: number): void {
  if (!(dt > 0)) return;
  const decel = WRECK_BRAKE_DECEL * dt;
  if (Math.abs(c.v) <= decel) c.v = 0;
  else c.v -= Math.sign(c.v) * decel;

  const vdDecel = WRECK_LATERAL_DECEL * dt;
  if (Math.abs(c.wreckVd) <= vdDecel) c.wreckVd = 0;
  else c.wreckVd -= Math.sign(c.wreckVd) * vdDecel;

  c.wreckYaw += c.wreckYawRate * dt;
  c.wreckYawRate *= Math.exp(-WRECK_YAW_DAMP * dt);
  if (Math.abs(c.wreckYawRate) < 0.01) c.wreckYawRate = 0;
  if (c.wreckYaw > Math.PI) c.wreckYaw -= Math.PI * 2;
  else if (c.wreckYaw < -Math.PI) c.wreckYaw += Math.PI * 2;

  c.s += c.v * dt;
  c.d += c.wreckVd * dt;

  const latHalf = trafficLateralHalf(c);
  const outer = Math.max(0.5, OUTER_BARRIER_X - latHalf - 0.05);
  if (c.dir === 1) {
    if (c.d > outer) {
      c.d = outer;
      if (c.wreckVd > 0) c.wreckVd = -c.wreckVd * WRECK_BARRIER_RESTITUTION;
    }
    if (c.d < WRECK_MEDIAN_LIMIT) {
      c.d = WRECK_MEDIAN_LIMIT;
      if (c.wreckVd < 0) c.wreckVd = -c.wreckVd * WRECK_BARRIER_RESTITUTION;
    }
  } else {
    if (c.d < -outer) {
      c.d = -outer;
      if (c.wreckVd < 0) c.wreckVd = -c.wreckVd * WRECK_BARRIER_RESTITUTION;
    }
    if (c.d > -WRECK_MEDIAN_LIMIT) {
      c.d = -WRECK_MEDIAN_LIMIT;
      if (c.wreckVd > 0) c.wreckVd = -c.wreckVd * WRECK_BARRIER_RESTITUTION;
    }
  }
  c.fromD = c.d;
  c.toD = c.d;
  c.laneYaw = 0;
  c.blinker = 0;
  c.blinkerTimer = 0;
  c.laneChangeProgress = 0;
  c.laneChangeLength = 0;
  c.braking = Math.abs(c.v) > 0.3 || Math.abs(c.wreckVd) > 0.3 || Math.abs(c.wreckYawRate) > 0.1;
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function laneCenterD(dir: 1 | -1, lane: 0 | 1 | 2): number {
  return dir === 1 ? leftLaneCenterX(lane) : rightLaneCenterX(lane);
}

/** Apakah bodi mobil pada offset lateral d memblokir koridor lajur `lane`. */
function lateralBlocksLane(dir: 1 | -1, d: number, halfW: number, lane: 0 | 1 | 2): boolean {
  return Math.abs(d - laneCenterD(dir, lane)) <= halfW + PLAYER_HALF_W + 0.35;
}

/** Apakah koridor lajur `lane` terhalang mobil lain di posisi longitudinal s. */
export function laneBlockedBy(
  cars: readonly TrafficCar[],
  dir: 1 | -1,
  lane: 0 | 1 | 2,
  s: number,
  margin = PASSAGE_GAP_MARGIN,
): boolean {
  for (const c of cars) {
    if (c.dir !== dir) continue;
    if (!lateralBlocksLane(dir, c.d, c.halfW, lane)) continue;
    if (Math.abs(c.s - s) < c.halfL + PLAYER_HALF_L + margin) return true;
  }
  return false;
}

/**
 * True bila kandidat mobil (dir, d, s, halfW, halfL) membuat ketiga lajur
 * terhalang bersamaan di suatu titik longitudinal (tembok 3 lajur).
 * `cars[skipIdx]` diabaikan (posisi lama mobil yang sedang diuji).
 */
export function createsThreeLaneWall(
  cars: readonly TrafficCar[],
  skipIdx: number,
  dir: 1 | -1,
  d: number,
  s: number,
  halfW: number,
  halfL: number,
  margin = PASSAGE_GAP_MARGIN,
): boolean {
  const blocked: number[] = [];
  const free: number[] = [];
  for (let lane = 0; lane < 3; lane++) {
    if (lateralBlocksLane(dir, d, halfW, lane as 0 | 1 | 2)) blocked.push(lane);
    else free.push(lane);
  }
  if (blocked.length === 0) return false;
  if (free.length === 0) return true;

  const halfSpan = halfL + PLAYER_HALF_L + margin;
  const c0 = s - halfSpan;
  const c1 = s + halfSpan;

  if (blocked.length === 2) {
    const onlyFree = free[0];
    for (let i = 0; i < cars.length; i++) {
      if (i === skipIdx) continue;
      const o = cars[i];
      if (o.dir !== dir || !lateralBlocksLane(dir, o.d, o.halfW, onlyFree as 0 | 1 | 2)) continue;
      const half = o.halfL + PLAYER_HALF_L + margin;
      if (Math.max(c0, o.s - half) < Math.min(c1, o.s + half)) return true;
    }
    return false;
  }

  // Candidate hanya memblokir satu lajur: kedua lajur lain harus terhalang bersamaan.
  const laneA = free[0] as 0 | 1 | 2;
  const laneB = free[1] as 0 | 1 | 2;
  for (let i = 0; i < cars.length; i++) {
    if (i === skipIdx) continue;
    const a = cars[i];
    if (a.dir !== dir || !lateralBlocksLane(dir, a.d, a.halfW, laneA)) continue;
    const halfA = a.halfL + PLAYER_HALF_L + margin;
    const loA = Math.max(c0, a.s - halfA);
    const hiA = Math.min(c1, a.s + halfA);
    if (loA >= hiA) continue;
    for (let j = 0; j < cars.length; j++) {
      if (j === skipIdx) continue;
      const b = cars[j];
      if (b.dir !== dir || !lateralBlocksLane(dir, b.d, b.halfW, laneB)) continue;
      const halfB = b.halfL + PLAYER_HALF_L + margin;
      if (Math.max(loA, b.s - halfB) < Math.min(hiA, b.s + halfB)) return true;
    }
  }
  return false;
}

/** True bila saat ini ada tembok 3 lajur pada satu arah (dipakai test/invariant). */
export function hasThreeLaneWall(
  cars: readonly TrafficCar[],
  dir: 1 | -1,
  margin = PASSAGE_GAP_MARGIN,
): boolean {
  const spans: [number, number][][] = [[], [], []];
  for (const c of cars) {
    if (c.dir !== dir) continue;
    const half = c.halfL + PLAYER_HALF_L + margin;
    for (let lane = 0; lane < 3; lane++) {
      if (lateralBlocksLane(dir, c.d, c.halfW, lane as 0 | 1 | 2)) {
        spans[lane].push([c.s - half, c.s + half]);
      }
    }
  }
  const merged: [number, number][][] = spans.map((list) => {
    list.sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    for (const iv of list) {
      const last = out[out.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else out.push([iv[0], iv[1]]);
    }
    return out;
  });
  const idx = [0, 0, 0];
  while (idx[0] < merged[0].length && idx[1] < merged[1].length && idx[2] < merged[2].length) {
    const a = merged[0][idx[0]];
    const b = merged[1][idx[1]];
    const c = merged[2][idx[2]];
    const lo = Math.max(a[0], b[0], c[0]);
    const hi = Math.min(a[1], b[1], c[1]);
    if (lo < hi) return true;
    const end = Math.min(a[1], b[1], c[1]);
    if (a[1] === end) idx[0]++;
    else if (b[1] === end) idx[1]++;
    else idx[2]++;
  }
  return false;
}

export const TRAFFIC_PACK_STRIDE = 25 + MAX_NPC_DENTS * 8;

const laneScratch = emptyLaneKinematics();

/** Serialisasi state traffic ke buffer datar untuk dikirim worker → main thread. */
export function packTrafficCars(cars: readonly TrafficCar[]): Float64Array {
  const out = new Float64Array(cars.length * TRAFFIC_PACK_STRIDE);
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    const o = i * TRAFFIC_PACK_STRIDE;
    out[o] = c.id;
    out[o + 1] = Math.max(0, TRAFFIC_MODEL_IDS.indexOf(c.modelId));
    out[o + 2] = c.halfW;
    out[o + 3] = c.halfL;
    out[o + 4] = c.dir;
    out[o + 5] = c.lane;
    out[o + 6] = c.targetLane;
    out[o + 7] = c.s;
    out[o + 8] = c.d;
    out[o + 9] = c.v;
    out[o + 10] = c.targetSpeed;
    out[o + 11] = c.blinker;
    out[o + 12] = c.blinkerTimer;
    out[o + 13] = c.laneChangeProgress;
    out[o + 14] = c.fromD;
    out[o + 15] = c.toD;
    out[o + 16] = c.braking ? 1 : 0;
    out[o + 17] = c.wrecked ? 1 : 0;
    out[o + 18] = c.wreckVd;
    out[o + 19] = c.wreckYaw;
    out[o + 20] = c.wreckYawRate;
    out[o + 21] = c.lampBroken;
    out[o + 22] = c.laneYaw;
    out[o + 23] = c.laneChangeLength;
    out[o + 24] = c.dents.length;
    for (let j = 0; j < MAX_NPC_DENTS; j++) {
      const base = o + 25 + j * 8;
      const d = c.dents[j];
      if (d) {
        out[base] = d.x;
        out[base + 1] = d.y;
        out[base + 2] = d.z;
        out[base + 3] = d.nx;
        out[base + 4] = d.ny;
        out[base + 5] = d.nz;
        out[base + 6] = d.radius;
        out[base + 7] = d.depth;
      } else {
        out[base] = 0; out[base + 1] = 0; out[base + 2] = 0; out[base + 3] = 0;
        out[base + 4] = 0; out[base + 5] = 0; out[base + 6] = 0; out[base + 7] = 0;
      }
    }
  }
  return out;
}

function emptyTrafficCar(): TrafficCar {
  return {
    id: 0,
    modelId: TRAFFIC_MODEL_IDS[0],
    halfW: 0,
    halfL: 0,
    dir: 1,
    lane: 0,
    targetLane: 0,
    s: 0,
    d: 0,
    v: 0,
    targetSpeed: 0,
    blinker: 0,
    blinkerTimer: 0,
    laneChangeProgress: 0,
    laneChangeLength: 0,
    fromD: 0,
    toD: 0,
    laneYaw: 0,
    braking: false,
    wrecked: false,
    wreckVd: 0,
    wreckYaw: 0,
    wreckYawRate: 0,
    lampBroken: 0,
    dents: [],
  };
}

/** Isi ulang `out` dari buffer datar; objek dipakai ulang agar tidak alokasi tiap snapshot. */
export function unpackTrafficCars(data: ArrayLike<number>, out: TrafficCar[]): void {
  const count = Math.floor(data.length / TRAFFIC_PACK_STRIDE);
  while (out.length < count) out.push(emptyTrafficCar());
  out.length = count;
  for (let i = 0; i < count; i++) {
    const c = out[i];
    const o = i * TRAFFIC_PACK_STRIDE;
    c.id = data[o];
    c.modelId = TRAFFIC_MODEL_IDS[Math.floor(data[o + 1])] ?? TRAFFIC_MODEL_IDS[0];
    c.halfW = data[o + 2];
    c.halfL = data[o + 3];
    c.dir = data[o + 4] < 0 ? -1 : 1;
    c.lane = Math.max(0, Math.min(2, Math.floor(data[o + 5]))) as 0 | 1 | 2;
    c.targetLane = Math.max(0, Math.min(2, Math.floor(data[o + 6]))) as 0 | 1 | 2;
    c.s = data[o + 7];
    c.d = data[o + 8];
    c.v = data[o + 9];
    c.targetSpeed = data[o + 10];
    c.blinker = data[o + 11] < 0 ? -1 : data[o + 11] > 0 ? 1 : 0;
    c.blinkerTimer = data[o + 12];
    c.laneChangeProgress = data[o + 13];
    c.fromD = data[o + 14];
    c.toD = data[o + 15];
    c.braking = data[o + 16] > 0.5;
    c.wrecked = data[o + 17] > 0.5;
    c.wreckVd = data[o + 18];
    c.wreckYaw = data[o + 19];
    c.wreckYawRate = data[o + 20];
    c.lampBroken = data[o + 21] | 0;
    c.laneYaw = data[o + 22];
    c.laneChangeLength = data[o + 23];
    const dentCount = Math.max(0, Math.min(MAX_NPC_DENTS, Math.floor(data[o + 24])));
    while (c.dents.length < dentCount) c.dents.push(emptyDent());
    if (c.dents.length > dentCount) c.dents.length = dentCount;
    for (let j = 0; j < dentCount; j++) {
      const base = o + 25 + j * 8;
      const d = c.dents[j];
      d.x = data[base];
      d.y = data[base + 1];
      d.z = data[base + 2];
      d.nx = data[base + 3];
      d.ny = data[base + 4];
      d.nz = data[base + 5];
      d.radius = data[base + 6];
      d.depth = data[base + 7];
    }
  }
}

/**
 * Salin state traffic ke `out` lalu ekstrapolasi posisi longitudinal `s` sebesar
 * `v * dtSec` ke waktu render. Objek `out` dipakai ulang agar tidak alokasi tiap frame.
 */
export function extrapolateTrafficCars(
  src: readonly TrafficCar[],
  out: TrafficCar[],
  dtSec: number,
): void {
  const count = src.length;
  while (out.length < count) out.push(emptyTrafficCar());
  out.length = count;
  for (let i = 0; i < count; i++) {
    const s = src[i];
    const c = out[i];
    c.id = s.id;
    c.modelId = s.modelId;
    c.halfW = s.halfW;
    c.halfL = s.halfL;
    c.dir = s.dir;
    c.lane = s.lane;
    c.targetLane = s.targetLane;
    c.s = s.s + s.v * dtSec;
    c.d = s.d + (s.wrecked ? s.wreckVd * dtSec : 0);
    c.v = s.v;
    c.targetSpeed = s.targetSpeed;
    c.blinker = s.blinker;
    c.blinkerTimer = s.blinkerTimer;
    c.laneChangeProgress = s.laneChangeProgress;
    c.laneChangeLength = s.laneChangeLength;
    c.fromD = s.fromD;
    c.toD = s.toD;
    c.laneYaw = s.laneYaw;
    c.braking = s.braking;
    c.wrecked = s.wrecked;
    c.wreckVd = s.wreckVd;
    c.wreckYaw = s.wreckYaw + (s.wrecked ? s.wreckYawRate * dtSec : 0);
    c.wreckYawRate = s.wreckYawRate;
    c.lampBroken = s.lampBroken;
    if (!s.wrecked && s.laneChangeProgress > 0 && s.laneChangeLength > 0 && dtSec > 0) {
      const length = Math.max(s.laneChangeLength, LANE_KINEMATICS.minLengthM);
      const speed = Math.max(Math.abs(s.v), length / LANE_KINEMATICS.maxManeuverS);
      const nextP = Math.min(1, s.laneChangeProgress + (speed * dtSec) / length);
      c.laneChangeProgress = nextP;
      c.d = laneCenterDAtProgress(s, nextP, 0, laneScratch);
      laneKinematicsFor(c, 0, laneScratch);
      c.laneYaw = laneScratch.slip;
      if (nextP >= 1 - 1e-9) {
        c.lane = s.targetLane;
        c.d = s.toD;
        c.blinker = 0;
        c.laneYaw = 0;
        c.laneChangeProgress = 0;
        c.laneChangeLength = 0;
      }
    }
    const dentCount = Math.min(MAX_NPC_DENTS, s.dents.length);
    while (c.dents.length < dentCount) c.dents.push(emptyDent());
    if (c.dents.length > dentCount) c.dents.length = dentCount;
    for (let j = 0; j < dentCount; j++) writeDent(c.dents[j], s.dents[j]);
  }
}

/**
 * Pengelola pool & AI traffic pada koordinat spline (s, d), murni tanpa three.js.
 * Mendukung kepadatan terpisah searah vs lawan arah, jaga jarak, pindah lajur dengan sein,
 * serta spawn depan/belakang di luar pandangan menurut kecepatan relatif.
 */
export class TrafficManager {
  readonly cars: TrafficCar[] = [];
  sameDirCount: number;
  oppDirCount: number;
  /** Fase 6.5: aktifkan reaksi wreck (toggle UI). */
  /** Mode tutorial: matikan spawn director acak, hanya pakai mobil skrip. */
  scriptedOnly = false;
  wreckEnabled = true;
  readonly director: TrafficDirector;
  private readonly sectorAt: (s: number) => TrafficSector;
  private nextId = 0;
  private readonly rnd: () => number;
  private readonly pool: TrafficCar[] = [];
  private spawnTimerSame = 0;
  private spawnTimerOpp = 0;

  constructor(config: TrafficConfig = {}, initialPlayerS = 40) {
    const seed = config.seed ?? 2026;
    this.rnd = mulberry32(seed);
    this.director = new TrafficDirector(seed);
    this.sectorAt = config.sectorAt ?? (() => 'kota');
    this.sameDirCount = Math.min(
      TRAFFIC_CONFIG.maxSameDir,
      Math.max(0, Math.floor(config.sameDirCount ?? TRAFFIC_CONFIG.defaultSameDir)),
    );
    this.oppDirCount = Math.min(
      TRAFFIC_CONFIG.maxOppDir,
      Math.max(0, Math.floor(config.oppDirCount ?? TRAFFIC_CONFIG.defaultOppDir)),
    );
    this.rebuild(this.sameDirCount, this.oppDirCount, initialPlayerS);
  }

  /** Target jumlah aktif sekarang sesuai sektor jalan di posisi pemain. */
  targetCounts(playerS: number): { same: number; opp: number } {
    return scaleSectorDensity(this.sameDirCount, this.oppDirCount, this.sectorAt(playerS));
  }

  /** Jumlah mobil searah dalam jendela `windowM` di depan pemain. */
  aheadSameCount(playerS: number, windowM: number = TRAFFIC_CONFIG.aheadWindowM): number {
    let count = 0;
    for (const c of this.cars) {
      if (c.dir !== 1) continue;
      const rel = c.s - playerS;
      if (rel > 0 && rel <= windowM) count++;
    }
    return count;
  }

  /** Fase director saat ini di posisi pemain (ditentukan jarak sepanjang jalan). */
  currentPhase(playerS: number): DirectorPhase {
    return this.director.phaseAtS(playerS);
  }

  /** Bersihkan seluruh NPC (dipakai saat masuk/ganti langkah tutorial). */
  clearCars(): void {
    this.cars.length = 0;
    this.pool.length = 0;
    this.aiStates.clear();
    this.nextId = 0;
  }

  /** Tempatkan NPC deterministik untuk skenario tutorial. Bila reset=false, pertahankan NPC yang masih terlihat. */
  setScriptedCars(
    specs: readonly { s: number; lane: 0 | 1 | 2; speedKmh: number; braking?: boolean }[],
    reset = true,
    playerS = 0,
  ): void {
    if (reset) {
      this.clearCars();
    } else {
      for (let i = this.cars.length - 1; i >= 0; i--) {
        const c = this.cars[i];
        if (c.s + c.halfL < playerS - 35) {
          this.aiStates.delete(c.id);
          this.cars.splice(i, 1);
        } else if (c.braking) {
          c.braking = false;
          c.targetSpeed = Math.max(c.targetSpeed, 75 / 3.6);
        }
      }
    }
    for (const sp of specs) {
      let spawnS = sp.s;
      if (!reset) {
        let guard = 0;
        while (
          guard < 8
          && this.cars.some((c) => c.dir === 1 && (c.lane === sp.lane || c.targetLane === sp.lane) && Math.abs(c.s - spawnS) < 18)
        ) {
          spawnS += 20;
          guard++;
        }
      }
      const id = this.nextId++;
      const modelId = TRAFFIC_MODEL_IDS[id % TRAFFIC_MODEL_IDS.length];
      const [w, , l] = MANIFEST[modelId].size;
      const targetSpeed = Math.max(0, sp.speedKmh / 3.6);
      const car = this.spawnInitialCar(id, modelId, 1, sp.lane, spawnS, targetSpeed, w * 0.5, l * 0.5);
      if (sp.braking) {
        car.v = targetSpeed + 2.8;
        car.braking = true;
      }
      this.cars.push(car);
    }
  }

  private rebuild(sameCount: number, oppCount: number, playerS: number): void {
    this.cars.length = 0;
    this.pool.length = 0;
    this.aiStates.clear();
    this.nextId = 0;
    this.sameDirCount = sameCount;
    this.oppDirCount = oppCount;
    this.spawnTimerSame = 0;
    this.spawnTimerOpp = 0;
    const targets = this.targetCounts(playerS);
    this.placeInitialSame(targets.same, playerS);
    this.placeInitialOpp(targets.opp, playerS);
  }

  private spawnInitialCar(
    id: number,
    modelId: TrafficCar['modelId'],
    dir: 1 | -1,
    lane: 0 | 1 | 2,
    s: number,
    targetSpeed: number,
    halfW: number,
    halfL: number,
  ): TrafficCar {
    const d = laneCenterD(dir, lane);
    return {
      id,
      modelId,
      halfW,
      halfL,
      dir,
      lane,
      targetLane: lane,
      s,
      d,
      v: dir * targetSpeed,
      targetSpeed,
      blinker: 0,
      blinkerTimer: 0,
      laneChangeProgress: 0,
      laneChangeLength: 0,
      fromD: d,
      toD: d,
      laneYaw: 0,
      braking: false,
      wrecked: false,
      wreckVd: 0,
      wreckYaw: 0,
      wreckYawRate: 0,
      lampBroken: 0,
      dents: [],
    };
  }

  /**
   * Penempatan awal searah: rantai slot per lajur dengan jarak sesuai fase di posisi
   * mobil belakang (platoon 25-45 m, gap 70-110 m), tanpa tembok 3 lajur/tumpang tindih.
   */
  private placeInitialSame(count: number, playerS: number): void {
    if (count <= 0) return;
    const minS = playerS + TRAFFIC_CONFIG.initialStartAheadM;
    const maxS = playerS + TRAFFIC_ZONE.frontDespawn - 15;
    const stagger = TRAFFIC_CONFIG.initialLaneStaggerM;
    const lastByLane: (TrafficCar | null)[] = [null, null, null];
    const laneDone = [false, false, false];
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 10) {
      guard++;
      let bestLane: 0 | 1 | 2 = 0;
      let hasLane = false;
      let bestEst = Infinity;
      for (let lane = 0; lane < 3; lane++) {
        if (laneDone[lane]) continue;
        const last = lastByLane[lane];
        let est: number;
        if (!last) {
          est = minS + lane * stagger;
        } else {
          const range = this.director.spacingAtS(last.s);
          est = last.s + last.halfL + 2.25 + range.min;
        }
        if (est < bestEst) { bestEst = est; bestLane = lane as 0 | 1 | 2; hasLane = true; }
      }
      if (!hasLane || bestEst > maxS) break;

      const id = this.nextId++;
      const modelId = TRAFFIC_MODEL_IDS[id % TRAFFIC_MODEL_IDS.length];
      const [w, , l] = MANIFEST[modelId].size;
      const halfW = w * 0.5;
      const halfL = l * 0.5;
      const targetSpeed = (75 + this.rnd() * 45) / 3.6;
      const d = laneCenterD(1, bestLane);
      const last = lastByLane[bestLane];
      let chosenS: number | null = null;

      if (!last) {
        const s = minS + bestLane * stagger;
        if (s <= maxS
          && this.isSlotFree(-1, s, d, halfL, halfW)
          && !createsThreeLaneWall(this.cars, -1, 1, d, s, halfW, halfL)) {
          chosenS = s;
        }
      } else {
        const range = this.director.spacingAtS(last.s);
        const base = last.s + last.halfL + halfL;
        for (let attempt = 0; attempt < 24; attempt++) {
          const g = range.min + this.rnd() * (range.max - range.min);
          const s = base + g;
          if (s > maxS) break;
          if (!this.isSlotFree(-1, s, d, halfL, halfW)) continue;
          if (createsThreeLaneWall(this.cars, -1, 1, d, s, halfW, halfL)) continue;
          chosenS = s;
          break;
        }
      }
      if (chosenS === null) {
        laneDone[bestLane] = true;
        continue;
      }
      const car = this.spawnInitialCar(id, modelId, 1, bestLane, chosenS, targetSpeed, halfW, halfL);
      this.cars.push(car);
      lastByLane[bestLane] = car;
      placed++;
    }
  }

  /** Penempatan awal lawan arah (kepadatan dipisah, aturan lajur sama). */
  private placeInitialOpp(count: number, playerS: number): void {
    if (count <= 0) return;
    const startS = playerS + 55;
    const endS = playerS + 475;
    const span = endS - startS;
    for (let i = 0; i < count; i++) {
      const id = this.nextId++;
      const modelId = TRAFFIC_MODEL_IDS[id % TRAFFIC_MODEL_IDS.length];
      const [w, , l] = MANIFEST[modelId].size;
      const halfW = w * 0.5;
      const halfL = l * 0.5;
      const targetSpeed = (75 + this.rnd() * 35) / 3.6;
      const laneStart = (i % 3) as 0 | 1 | 2;
      const baseS = startS + ((i + 0.5) / count) * span;
      const spacing = span / count;
      let chosenS = baseS;
      let chosenLane = laneStart;
      let placed = false;
      for (let attempt = 0; attempt < 18 && !placed; attempt++) {
        const lane = ((laneStart + attempt) % 3) as 0 | 1 | 2;
        const group = Math.floor(attempt / 3);
        const sign = group % 2 === 0 ? 1 : -1;
        const shift = sign * Math.ceil(group / 2) * spacing * 0.35;
        const tryS = baseS + shift + (this.rnd() - 0.5) * spacing * 0.3;
        if (tryS < startS || tryS > endS) continue;
        const d = laneCenterD(-1, lane);
        if (!this.isSlotFree(-1, tryS, d, halfL, halfW)) continue;
        if (createsThreeLaneWall(this.cars, -1, -1, d, tryS, halfW, halfL)) continue;
        chosenS = tryS;
        chosenLane = lane;
        placed = true;
      }
      if (!placed) continue;
      this.cars.push(this.spawnInitialCar(id, modelId, -1, chosenLane, chosenS, targetSpeed, halfW, halfL));
    }
  }

  /**
   * Ubah kepadatan maksimum. Mobil yang berlebih tidak dihapus di tempat;
   * mereka keluar sendiri saat melewati batas pandang (tanpa despawn terlihat).
   */
  setDensity(sameCount: number, oppCount: number, _playerS: number): void {
    this.sameDirCount = Math.min(
      TRAFFIC_CONFIG.maxSameDir,
      Math.max(0, Math.floor(sameCount)),
    );
    this.oppDirCount = Math.min(
      TRAFFIC_CONFIG.maxOppDir,
      Math.max(0, Math.floor(oppCount)),
    );
  }

  private isSlotFree(carIdx: number, s: number, d: number, halfL: number, halfW: number): boolean {
    for (let j = 0; j < this.cars.length; j++) {
      if (j === carIdx) continue;
      const other = this.cars[j];
      const latLimit = Math.max(2.2, halfW + trafficLateralHalf(other) + 0.35);
      if (Math.abs(other.d - d) > latLimit) continue;
      const minDist = halfL + trafficLongitudinalHalf(other) + 8.0;
      if (Math.abs(other.s - s) < minDist) return false;
    }
    return true;
  }

  private createsWallAt(
    carIdx: number,
    dir: 1 | -1,
    d: number,
    s: number,
    halfW: number,
    halfL: number,
  ): boolean {
    return createsThreeLaneWall(this.cars, carIdx, dir, d, s, halfW, halfL);
  }

  private sameLaneCars(laneD: number): TrafficCar[] {
    const out: TrafficCar[] = [];
    for (const c of this.cars) {
      if (c.dir === 1 && Math.abs(c.d - laneD) < TRAFFIC_CONFIG.laneCorridorM) out.push(c);
    }
    out.sort((a, b) => a.s - b.s);
    return out;
  }

  /** Jarak bersih ke tetangga satu lajur memenuhi aturan fase (mobil belakang menentukan fase). */
  private spacingValidAt(s: number, halfL: number, laneD: number): boolean {
    for (const c of this.cars) {
      if (c.dir !== 1) continue;
      if (Math.abs(c.d - laneD) >= TRAFFIC_CONFIG.laneCorridorM) continue;
      if (c.s < s) {
        const range = this.director.spacingAtS(c.s);
        const gap = s - c.s - c.halfL - halfL;
        if (gap < range.min - 1e-6 || gap > range.max + 1e-6) return false;
      } else if (c.s > s) {
        const range = this.director.spacingAtS(s);
        const gap = c.s - s - c.halfL - halfL;
        if (gap < range.min - 1e-6 || gap > range.max + 1e-6) return false;
      }
    }
    return true;
  }

  /** Interval posisi s di zona spawn yang memenuhi jarak fase terhadap mobil satu lajur. */
  private sameSpawnIntervals(
    zoneMin: number,
    zoneMax: number,
    laneD: number,
    halfL: number,
  ): Array<[number, number]> {
    const cars = this.sameLaneCars(laneD);
    const intervals: Array<[number, number]> = [];
    for (let i = 0; i <= cars.length; i++) {
      const prev = i > 0 ? cars[i - 1] : null;
      const next = i < cars.length ? cars[i] : null;
      let lo = zoneMin;
      let hi = zoneMax;
      if (prev) {
        const pr = this.director.spacingAtS(prev.s);
        const base = prev.s + prev.halfL + halfL;
        lo = Math.max(lo, base + pr.min);
        hi = Math.min(hi, base + pr.max);
      }
      if (lo > hi) continue;
      if (!next) {
        if (hi > lo) intervals.push([lo, hi]);
        else if (hi === lo) intervals.push([lo, hi]);
        continue;
      }
      let cursor = lo;
      let guard = 0;
      while (cursor <= hi && guard < 16) {
        guard++;
        const seg = this.director.segmentAtS(cursor);
        const end = Math.min(hi, seg.endS - 1e-6);
        if (end < cursor) break;
        const nr = this.director.spacingAtS(cursor);
        const base = next.s - next.halfL - halfL;
        const l = Math.max(cursor, base - nr.max);
        const u = Math.min(end, base - nr.min);
        if (u >= l) intervals.push([l, u]);
        if (end >= hi) break;
        cursor = Math.max(end + 1e-4, cursor + 1e-4);
      }
    }
    return intervals;
  }

  private findSameSpawnS(
    zoneMin: number,
    zoneMax: number,
    laneD: number,
    halfL: number,
    halfW: number,
  ): number | null {
    const intervals = this.sameSpawnIntervals(zoneMin, zoneMax, laneD, halfL);
    if (intervals.length === 0) return null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const [lo, hi] = intervals[Math.floor(this.rnd() * intervals.length)];
      const s = hi > lo ? lo + this.rnd() * (hi - lo) : lo;
      if (!this.spacingValidAt(s, halfL, laneD)) continue;
      if (!this.isSlotFree(-1, s, laneD, halfL, halfW)) continue;
      if (this.createsWallAt(-1, 1, laneD, s, halfW, halfL)) continue;
      return s;
    }
    return null;
  }

  /**
   * Slot cadangan saat tidak ada slot yang persis memenuhi rentang fase (mis. setelah
   * lane change/transien): pilih posisi di zona spawn yang bebas tumpang tindih & tembok,
   * dengan penalti terkecil terhadap jarak fase tetangga satu lajur.
   */
  private findFallbackSameSpawnS(
    zoneMin: number,
    zoneMax: number,
    laneD: number,
    halfL: number,
    halfW: number,
  ): number | null {
    let bestS: number | null = null;
    let bestScore = Infinity;
    for (let attempt = 0; attempt < 24; attempt++) {
      const s = zoneMin + this.rnd() * (zoneMax - zoneMin);
      if (!this.isSlotFree(-1, s, laneD, halfL, halfW)) continue;
      if (this.createsWallAt(-1, 1, laneD, s, halfW, halfL)) continue;
      let nearest = Infinity;
      let score = 0;
      for (const c of this.cars) {
        if (c.dir !== 1) continue;
        if (Math.abs(c.d - laneD) >= TRAFFIC_CONFIG.laneCorridorM) continue;
        const gap = c.s < s
          ? s - c.s - c.halfL - halfL
          : c.s - s - c.halfL - halfL;
        nearest = Math.min(nearest, gap);
        const range = this.director.spacingAtS(c.s < s ? c.s : s);
        if (gap < range.min) score += (range.min - gap) * 4;
        else if (gap > range.max) score += gap - range.max;
      }
      if (nearest < 8) score += (8 - nearest) * 20;
      if (score < bestScore) {
        bestScore = score;
        bestS = s;
      }
    }
    return bestS;
  }

  private pushSpawnedCar(
    modelId: TrafficCar['modelId'],
    dir: 1 | -1,
    lane: 0 | 1 | 2,
    s: number,
    targetSpeed: number,
    halfW: number,
    halfL: number,
  ): void {
    const c = this.pool.pop() ?? emptyTrafficCar();
    resetWreck(c);
    c.id = this.nextId++;
    c.modelId = modelId;
    c.halfW = halfW;
    c.halfL = halfL;
    c.dir = dir;
    c.lane = lane;
    c.targetLane = lane;
    c.s = s;
    c.d = laneCenterD(dir, lane);
    c.fromD = c.d;
    c.toD = c.d;
    c.laneYaw = 0;
    c.laneChangeLength = 0;
    c.v = dir * targetSpeed;
    c.targetSpeed = targetSpeed;
    c.blinker = 0;
    c.blinkerTimer = 0;
    c.laneChangeProgress = 0;
    c.braking = false;
    c.lampBroken = 0;
    c.dents.length = 0;

    // Batasi kecepatan awal bila ada mobil lain yang baru saja muncul tepat di depan.
    let aheadGap = Infinity;
    let aheadV = 0;
    for (let j = 0; j < this.cars.length; j++) {
      const o = this.cars[j];
      if (Math.abs(o.d - c.d) >= c.halfW + trafficLateralHalf(o) + 0.5) continue;
      const forwardDist = (o.s - c.s) * c.dir;
      if (forwardDist <= 0) continue;
      const gap = forwardDist - (c.halfL + trafficLongitudinalHalf(o));
      if (gap < aheadGap) {
        aheadGap = gap;
        aheadV = Math.max(0, (o.wrecked ? 0 : o.v) * c.dir);
      }
    }
    if (aheadGap < 40) {
      const avail = Math.max(0, aheadGap - 3.5);
      const a = FOLLOW_COMFORT_DECEL;
      const T = FOLLOW_REACTION_S;
      const base = -a * T + Math.sqrt((a * T) * (a * T) + 2 * a * avail);
      c.v = c.dir * clamp(base + aheadV, 0, c.targetSpeed);
    }
    this.cars.push(c);
  }

  /** Spawn satu NPC searah dengan jarak sesuai fase di posisi slot spawn. */
  private spawnSameCar(playerS: number, playerV: number, _forceFront: boolean): boolean {
    const modelId = TRAFFIC_MODEL_IDS[Math.floor(this.rnd() * TRAFFIC_MODEL_IDS.length)];
    const [w, , l] = MANIFEST[modelId].size;
    const halfW = w * 0.5;
    const halfL = l * 0.5;
    const targetSpeed = (75 + this.rnd() * 45) / 3.6;
    const spawnBehind = targetSpeed - playerV > 1.5;
    // Mobil yang lebih cepat dari pemain muncul dari belakang lalu menyalip; memaksanya
    // muncul di depan saat pemain lambat/diam justru membuat antrean menumpuk di zona depan.
    const zones: ('front' | 'back')[] = spawnBehind ? ['back', 'front'] : ['front', 'back'];
    const startLane = Math.floor(this.rnd() * 3);
    for (const zone of zones) {
      const zoneMin = playerS + (zone === 'front' ? TRAFFIC_ZONE.frontSpawnMin : TRAFFIC_ZONE.backSpawnMin);
      const zoneMax = playerS + (zone === 'front' ? TRAFFIC_ZONE.frontSpawnMax : TRAFFIC_ZONE.backSpawnMax);
      for (let attempt = 0; attempt < 9; attempt++) {
        const lane = ((startLane + attempt) % 3) as 0 | 1 | 2;
        const d = laneCenterD(1, lane);
        const s = this.findSameSpawnS(zoneMin, zoneMax, d, halfL, halfW);
        if (s === null) continue;
        this.pushSpawnedCar(modelId, 1, lane, s, targetSpeed, halfW, halfL);
        return true;
      }
    }
    // Tidak ada slot yang persis sesuai fase: isi cadangan agar target kepadatan &
    // minimal 3 mobil di depan tetap terjaga (tetap bebas overlap/tembok/di luar pandang).
    for (const zone of zones) {
      const zoneMin = playerS + (zone === 'front' ? TRAFFIC_ZONE.frontSpawnMin : TRAFFIC_ZONE.backSpawnMin);
      const zoneMax = playerS + (zone === 'front' ? TRAFFIC_ZONE.frontSpawnMax : TRAFFIC_ZONE.backSpawnMax);
      for (let attempt = 0; attempt < 3; attempt++) {
        const lane = ((startLane + attempt) % 3) as 0 | 1 | 2;
        const d = laneCenterD(1, lane);
        const s = this.findFallbackSameSpawnS(zoneMin, zoneMax, d, halfL, halfW);
        if (s === null) continue;
        this.pushSpawnedCar(modelId, 1, lane, s, targetSpeed, halfW, halfL);
        return true;
      }
    }
    return false;
  }

  /** Spawn satu NPC lawan arah di luar pandangan. */
  private spawnOppCar(playerS: number): boolean {
    const modelId = TRAFFIC_MODEL_IDS[Math.floor(this.rnd() * TRAFFIC_MODEL_IDS.length)];
    const [w, , l] = MANIFEST[modelId].size;
    const halfW = w * 0.5;
    const halfL = l * 0.5;
    const targetSpeed = (75 + this.rnd() * 35) / 3.6;
    const startLane = Math.floor(this.rnd() * 3);
    for (let attempt = 0; attempt < 9; attempt++) {
      const lane = ((startLane + attempt) % 3) as 0 | 1 | 2;
      const d = laneCenterD(-1, lane);
      const s = playerS + TRAFFIC_ZONE.frontSpawnMin
        + this.rnd() * (TRAFFIC_ZONE.frontSpawnMax - TRAFFIC_ZONE.frontSpawnMin);
      if (!this.isSlotFree(-1, s, d, halfL, halfW)) continue;
      if (this.createsWallAt(-1, -1, d, s, halfW, halfL)) continue;
      this.pushSpawnedCar(modelId, -1, lane, s, targetSpeed, halfW, halfL);
      return true;
    }
    return false;
  }

  private removeCarAt(index: number): void {
    const c = this.cars.splice(index, 1)[0];
    this.aiStates.delete(c.id);
    resetWreck(c);
    c.dents.length = 0;
    this.pool.push(c);
  }

  /**
   * Jaring pengaman: pisahkan dua NPC satu arah yang sempat tumpang tindih
   * (mis. akibat perubahan lajur mendadak) sepanjang sumbu s dengan celah aman.
   */
  private separateSameDirOverlaps(): void {
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (a.dir !== b.dir) continue;
        const latHalf = trafficLateralHalf(a) + trafficLateralHalf(b);
        if (Math.abs(a.d - b.d) >= latHalf - 0.05) continue;
        const gap = Math.abs(a.s - b.s) - (trafficLongitudinalHalf(a) + trafficLongitudinalHalf(b));
        if (gap >= 0.5) continue;
        const aBehind = a.dir === 1 ? a.s <= b.s : a.s >= b.s;
        const behind = aBehind ? a : b;
        const ahead = aBehind ? b : a;
        const minGap = trafficLongitudinalHalf(behind) + trafficLongitudinalHalf(ahead) + 0.6;
        behind.s = ahead.s - behind.dir * minGap;
        const aheadForward = Math.max(0, ahead.v * ahead.dir);
        const behindForward = Math.abs(behind.v);
        if (behindForward > aheadForward) behind.v = behind.dir * aheadForward;
      }
    }
  }

  private updateSpawning(stepDt: number, playerS: number, playerV: number): void {
    this.spawnTimerSame = Math.max(0, this.spawnTimerSame - stepDt);
    this.spawnTimerOpp = Math.max(0, this.spawnTimerOpp - stepDt);

    const targets = this.targetCounts(playerS);
    let activeSame = 0;
    let activeOpp = 0;
    for (const c of this.cars) {
      if (c.dir === 1) activeSame++;
      else activeOpp++;
    }
    const aheadSame = this.aheadSameCount(playerS);
    const needAhead = playerV > 5 && aheadSame < TRAFFIC_CONFIG.minSameAhead;
    const sameTarget = Math.min(targets.same, TRAFFIC_CONFIG.maxSameDir);
    if (
      this.spawnTimerSame <= 0
      && activeSame < TRAFFIC_CONFIG.maxSameDir
      && (activeSame < sameTarget || needAhead)
    ) {
      this.spawnTimerSame = this.spawnSameCar(playerS, playerV, needAhead)
        ? SPAWN_INTERVAL_SAME_S
        : SPAWN_RETRY_S;
    }
    const oppTarget = Math.min(targets.opp, TRAFFIC_CONFIG.maxOppDir);
    if (activeOpp < oppTarget && this.spawnTimerOpp <= 0) {
      this.spawnTimerOpp = this.spawnOppCar(playerS)
        ? SPAWN_INTERVAL_OPP_S
        : SPAWN_RETRY_S;
    }
  }

  private readonly aiStates = new Map<number, CarAiState>();

  private aiFor(id: number): CarAiState {
    let s = this.aiStates.get(id);
    if (!s) {
      s = newAiState();
      this.aiStates.set(id, s);
    }
    return s;
  }

  private resetAi(id: number): void {
    const s = this.aiStates.get(id);
    if (s) {
      s.reverseTimer = 0;
      s.reverseCooldown = 0;
      s.laneChangeCooldown = 0;
      s.hornCooldown = 0;
      s.hornDelay = 0;
      s.hornBoost = 0;
      s.hornBoostDecay = 0;
      s.laneChangeDurationS = LANE_CHANGE_CONFIG.laneChangeS;
    }
  }

  /** Lama manuver pindah lajur normal untuk model ini (truk lebih lambat). */
  private laneChangeTimeFor(c: TrafficCar): number {
    return isTruckModel(c.modelId)
      ? LANE_CHANGE_CONFIG.truckLaneChangeS
      : LANE_CHANGE_CONFIG.laneChangeS;
  }

  private hornHeld = false;
  private hornPulse = false;

  /** Status klakson pemain (true selama ditekan); tepi tekan memicu reaksi NPC. */
  setHorn(held: boolean): void {
    if (held && !this.hornHeld) this.hornPulse = true;
    this.hornHeld = held;
  }

  /** Jadwalkan reaksi untuk NPC searah di lajur pemain sampai HORN_RANGE_M di depan. */
  private triggerHorn(playerS: number, playerD: number): void {
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.dir !== 1 || c.wrecked) continue;
      const ahead = c.s - playerS;
      if (ahead <= 0 || ahead > HORN_RANGE_M) continue;
      if (Math.abs(c.d - playerD) > HORN_LATERAL_M) continue;
      const ai = this.aiFor(c.id);
      if (ai.hornCooldown > 0 || ai.hornDelay > 0) continue;
      if (!this.scriptedOnly && isHornDeaf(c.id)) continue;
      ai.hornDelay = this.scriptedOnly
        ? 0.06
        : HORN_REACTION_MIN_S + this.rnd() * (HORN_REACTION_MAX_S - HORN_REACTION_MIN_S);
    }
  }

  /** Reaksi setelah jeda: minggir dengan sein bila lajur sebelah aman, jika tidak naik kecepatan halus. */
  private reactToHorn(
    c: TrafficCar,
    carIdx: number,
    ai: CarAiState,
    playerS: number,
    playerD: number,
    playerDfut: number,
    playerV: number,
  ): void {
    ai.hornCooldown = HORN_COOLDOWN_S;
    if (c.lane === c.targetLane && c.blinker === 0 && ai.laneChangeCooldown <= 0) {
      const candidates: (0 | 1 | 2)[] = c.lane === 0 ? [1] : c.lane === 2 ? [1] : [0, 2];
      for (const nextLane of candidates) {
        if (!this.isLaneClearFor(
          c, carIdx, nextLane, playerS, playerD, playerDfut, playerV,
          LANE_CHANGE_CONFIG.hornLaneChangeS,
        )) continue;
        if (this.createsWallAt(carIdx, c.dir, laneCenterD(c.dir, nextLane), c.s, c.halfW, c.halfL)) continue;
        c.targetLane = nextLane;
        c.blinker = ((nextLane - c.lane) * c.dir > 0 ? 1 : -1) as -1 | 1;
        c.blinkerTimer = HORN_BLINKER_TIME_S;
        ai.laneChangeDurationS = LANE_CHANGE_CONFIG.hornLaneChangeS;
        c.laneChangeProgress = 0;
        c.laneChangeLength = laneChangeLengthFor(Math.abs(c.v), LANE_CHANGE_CONFIG.hornLaneChangeS);
        c.fromD = c.d;
        c.toD = laneCenterD(c.dir, nextLane);
        return;
      }
    }
    const truck = isTruckModel(c.modelId);
    const boost = truck ? HORN_TRUCK_BOOST_MS : HORN_BOOST_MS;
    if (boost > ai.hornBoost) {
      ai.hornBoost = boost;
      ai.hornBoostDecay = truck ? HORN_TRUCK_DECAY_MS2 : HORN_BOOST_DECAY_MS2;
    }
  }

  /** Apakah lajur `nextLane` cukup aman untuk pindah lajur, termasuk lintasan pemain. */
  private isLaneClearFor(
    c: TrafficCar,
    carIdx: number,
    nextLane: 0 | 1 | 2,
    playerS: number,
    playerD: number,
    playerDfut: number,
    playerV: number,
    maneuverS: number,
  ): boolean {
    const nextD = laneCenterD(c.dir, nextLane);
    const margin = c.halfL + PLAYER_HALF_L + 6.0;

    for (let j = 0; j < this.cars.length; j++) {
      if (j === carIdx) continue;
      const o = this.cars[j];
      const oLatHalf = trafficLateralHalf(o);
      const oLongHalf = trafficLongitudinalHalf(o);
      const onNewPath = Math.abs(o.d - nextD) < c.halfW + oLatHalf + 0.4
        || (!o.wrecked && o.dir === c.dir && o.targetLane === nextLane);
      if (!onNewPath) continue;
      const carMargin = c.halfL + oLongHalf + 5.0;
      const relNow = o.s - c.s;
      const oV = o.wrecked ? 0 : o.v;
      const relFut = relNow + (oV - c.v) * PLAYER_LONG_HORIZON_S;
      const lo = Math.min(relNow, relFut);
      const hi = Math.max(relNow, relFut);
      if (lo < carMargin && hi > -carMargin) return false;
    }

    const latLimit = c.halfW + PLAYER_HALF_W + PLAYER_LAT_MARGIN;
    if (Math.abs(playerD - nextD) < latLimit || Math.abs(playerDfut - nextD) < latLimit) {
      const relNow = playerS - c.s;
      // Perhitungkan kecepatan jelajah (bukan hanya v saat ini): NPC yang tertahan pelan
      // di belakang leader tetap tidak boleh menyalip ke lajur berisi pemain diam ~20 m lagi
      // lalu berakselerasi di belakangnya.
      const closingSpeed = Math.max(c.v, c.targetSpeed);
      const relFut = relNow + (playerV - closingSpeed) * PLAYER_LONG_HORIZON_S;
      const lo = Math.min(relNow, relFut);
      const hi = Math.max(relNow, relFut);
      if (lo < margin && hi > -margin) return false;

      // Pemain di belakang yang lebih cepat: hitung waktu tiba di posisi mobil dari jarak
      // dan selisih kecepatan. Jangan mulai/melanjutkan bergeser jika ia akan sampai di
      // lajur tujuan sebelum manuver selesai.
      const closingByPlayer = playerV - c.v;
      if (c.dir === 1 && closingByPlayer > 0.05) {
        const bumperGap = c.s - playerS - (c.halfL + PLAYER_HALF_L);
        if (bumperGap > 0) {
          const arrivalS = bumperGap / closingByPlayer;
          if (arrivalS <= maneuverS + LANE_CHANGE_CONFIG.playerArrivalMarginS) return false;
        }
      }
    }
    return true;
  }

  /** Batalkan pindah lajur (sein mati) karena lajur tujuan tidak lagi aman. */
  private cancelLaneChange(c: TrafficCar, ai: CarAiState): void {
    c.d = laneCenterD(c.dir, c.lane);
    c.targetLane = c.lane;
    c.blinker = 0;
    c.blinkerTimer = 0;
    c.laneChangeProgress = 0;
    c.laneChangeLength = 0;
    c.fromD = c.d;
    c.toD = c.d;
    c.laneYaw = 0;
    ai.laneChangeDurationS = LANE_CHANGE_CONFIG.laneChangeS;
    ai.laneChangeCooldown = 1.2;
  }

  /** Langkah lateral ke `nextD` akan menyerempet mobil lain yang berdekatan longitudinal? */
  private lateralStepBlocked(c: TrafficCar, carIdx: number, nextD: number): boolean {
    for (let j = 0; j < this.cars.length; j++) {
      if (j === carIdx) continue;
      const o = this.cars[j];
      const lonLimit = c.halfL + trafficLongitudinalHalf(o) + 1.2;
      if (Math.abs(o.s - c.s) >= lonLimit) continue;
      const latLimit = c.halfW + trafficLateralHalf(o) + 0.35;
      if (Math.abs(o.d - nextD) < latLimit) return true;
    }
    return false;
  }

  /** Ruang di belakang mobil cukup untuk mundur menjauh tanpa menabrak NPC lain. */
  private isRearClear(c: TrafficCar, carIdx: number, extraMargin: number): boolean {
    for (let j = 0; j < this.cars.length; j++) {
      if (j === carIdx) continue;
      const o = this.cars[j];
      const latLimit = c.halfW + trafficLateralHalf(o) + 0.5;
      const pathOverlap = Math.abs(o.d - c.d) < latLimit
        || (!o.wrecked && (
          Math.abs(o.toD - c.d) < latLimit
          || (o.dir === c.dir && o.targetLane === c.targetLane)
        ));
      if (!pathOverlap) continue;
      const behindDist = (c.s - o.s) * c.dir;
      if (behindDist > 0 && behindDist < c.halfL + trafficLongitudinalHalf(o) + extraMargin) return false;
    }
    return true;
  }

  /**
   * Majukan AI traffic sebesar `dt` detik.
   * `playerS` = posisi busur pemain, `playerD` = offset lateral pemain,
   * `playerV` = kecepatan pemain sepanjang +s (m/s), `playerVd` = kecepatan lateral +d (m/s).
   */
  update(
    dt: number,
    playerS: number,
    playerD: number,
    playerV: number,
    playerVd = 0,
    roadCurvatureAt?: (s: number) => number,
  ): void {
    const stepDt = Math.min(0.05, Math.max(0, dt));
    if (stepDt <= 0) return;
    const playerDfut = playerD + playerVd * PLAYER_LATERAL_HORIZON_S;
    if (this.hornPulse) {
      this.hornPulse = false;
      this.triggerHorn(playerS, playerD);
    }

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];

      // 1. Buang di luar zona terlihat (despawn tidak pernah tampak pemain)
      const relS = c.s - playerS;
      if (relS < TRAFFIC_ZONE.backDespawn || relS > TRAFFIC_ZONE.frontDespawn) {
        this.removeCarAt(i);
        i--;
        continue;
      }

      // 1b. NPC yang terpental: meluncur/berputar/mengerem tanpa AI lajur (hazard dirender dari flag)
      if (c.wrecked) {
        if (!this.wreckEnabled) {
          resetWreck(c);
          c.fromD = c.d;
          c.toD = c.d;
          c.laneYaw = 0;
          c.laneChangeProgress = 0;
          c.laneChangeLength = 0;
          this.resetAi(c.id);
        } else {
          stepWreckCar(c, stepDt);
        }
        continue;
      }

      const ai = this.aiFor(c.id);
      if (ai.reverseCooldown > 0) ai.reverseCooldown = Math.max(0, ai.reverseCooldown - stepDt);
      if (ai.laneChangeCooldown > 0) ai.laneChangeCooldown = Math.max(0, ai.laneChangeCooldown - stepDt);
      if (ai.hornCooldown > 0) ai.hornCooldown = Math.max(0, ai.hornCooldown - stepDt);
      if (ai.hornBoost > 0) {
        ai.hornBoost = Math.max(0, ai.hornBoost - ai.hornBoostDecay * stepDt);
      }
      const reverseActive = ai.reverseTimer > 0;
      if (ai.reverseTimer > 0) ai.reverseTimer = Math.max(0, ai.reverseTimer - stepDt);
      if (ai.hornDelay > 0) {
        ai.hornDelay = Math.max(0, ai.hornDelay - stepDt);
        if (ai.hornDelay <= 0 && !reverseActive) {
          this.reactToHorn(c, i, ai, playerS, playerD, playerDfut, playerV);
        }
      }

      const curForward = c.v * c.dir;
      const curSpeed = Math.abs(curForward);
      const latLimit = c.halfW + PLAYER_HALF_W + PLAYER_LAT_MARGIN;
      const cruiseSpeed = c.targetSpeed + ai.hornBoost;

      // 2a. Cari kendaraan NPC terdekat di depan (car-following / jaga jarak)
      let minGap = Infinity;
      let leadSpeed = cruiseSpeed;
      let laneLeadGap = Infinity;
      let laneLeadSpeed = 0;
      for (let j = 0; j < this.cars.length; j++) {
        if (i === j) continue;
        const o = this.cars[j];
        if (o.dir !== c.dir && !o.wrecked) continue;
        const oLatHalf = trafficLateralHalf(o);
        const samePath = o.wrecked
          ? Math.abs(o.d - c.d) < c.halfW + oLatHalf + 0.35
          : Math.abs(o.d - c.d) < 2.2 || (o.dir === c.dir && o.targetLane === c.targetLane);
        if (!samePath) continue;
        const forwardDist = c.dir === 1 ? o.s - c.s : c.s - o.s;
        if (forwardDist <= 0) continue;
        const netGap = forwardDist - (c.halfL + trafficLongitudinalHalf(o));
        if (netGap < minGap) {
          minGap = netGap;
          leadSpeed = Math.max(0, (o.wrecked ? 0 : o.v) * c.dir);
        }
        if (
          c.dir === 1 && o.dir === 1 && !o.wrecked
          && Math.abs(o.d - c.d) < TRAFFIC_CONFIG.laneCorridorM
          && netGap < laneLeadGap
        ) {
          laneLeadGap = netGap;
          laneLeadSpeed = Math.max(0, o.v);
        }
      }

      // 2b. Deteksi pemain di koridor lajur ini (atau lajur tujuan saat sedang bergeser)
      const movingLateral = c.lane !== c.targetLane && c.laneChangeProgress > 0;
      const playerLatNow = Math.abs(playerD - c.d) < latLimit
        || Math.abs(playerDfut - c.d) < latLimit * 0.85;
      const playerLatTarget = movingLateral && (
        Math.abs(playerD - c.toD) < latLimit || Math.abs(playerDfut - c.toD) < latLimit * 0.85
      );
      const dsForward = (playerS - c.s) * c.dir;
      const playerGap = dsForward - (c.halfL + PLAYER_HALF_L);
      const playerLeadV = playerV * c.dir;
      const playerClosing = curForward - playerLeadV;
      let playerAhead = false;
      let playerHardBrake = false;
      let playerAllowed = Infinity;
      if ((playerLatNow || playerLatTarget) && playerGap > -0.5 && dsForward > -c.halfL - 1 && playerGap < 300) {
        playerAhead = true;
        const avail = Math.max(0, playerGap - PLAYER_STANDSTILL_GAP);
        const a = FOLLOW_COMFORT_DECEL;
        const T = FOLLOW_REACTION_S;
        const base = -a * T + Math.sqrt((a * T) * (a * T) + 2 * a * avail);
        playerAllowed = clamp(base + playerLeadV, 0, cruiseSpeed);
        const ttc = playerClosing > 0.2 ? playerGap / playerClosing : Infinity;
        playerHardBrake = playerGap < curSpeed * 0.45 + 1.8
          || ttc < 1.05
          || playerGap < PLAYER_STANDSTILL_GAP + 0.6;
        if (playerGap < minGap) {
          minGap = playerGap;
          leadSpeed = Math.max(0, playerLeadV);
        }
      }

      // 3. Kontrol kecepatan target: kurva pengereman kinematis (jarak berhenti + reaksi)
      const safeDist = 7.5 + curSpeed * 1.25;
      let desiredSpeed = cruiseSpeed;
      if (minGap < 140) {
        const avail = Math.max(0, minGap - 3.5);
        const a = FOLLOW_COMFORT_DECEL;
        const T = FOLLOW_REACTION_S;
        const base = -a * T + Math.sqrt((a * T) * (a * T) + 2 * a * avail);
        desiredSpeed = Math.min(desiredSpeed, clamp(base + leadSpeed, 0, cruiseSpeed));
      }
      if (minGap < safeDist) {
        const ratio = clamp((minGap - 3.5) / Math.max(1, safeDist - 3.5), 0, 1);
        desiredSpeed = Math.min(desiredSpeed, leadSpeed * ratio + Math.max(0, ratio - 0.5) * 4);
      }
      if (playerAhead) desiredSpeed = Math.min(desiredSpeed, playerAllowed);
      // 3b. Jarak searah per lajur tidak boleh melebar melewati batas fase: follower boleh
      // mengejar (melebihi targetSpeed) hingga kecepatan leader agar ritme platoon/gap utuh.
      if (c.dir === 1 && laneLeadGap < Infinity && laneLeadGap <= minGap + 1e-6) {
        const range = this.director.spacingAtS(c.s);
        if (laneLeadGap > range.max) {
          desiredSpeed = Math.max(
            desiredSpeed,
            Math.min(laneLeadSpeed + 3.0, TRAFFIC_MAX_SPEED_MS),
          );
        }
      }
      desiredSpeed = Math.min(desiredSpeed, TRAFFIC_MAX_SPEED_MS);
      const closing = curForward - leadSpeed;
      const ttc = closing > 0.2 ? minGap / closing : Infinity;
      const hardBrake = playerHardBrake
        || minGap < curSpeed * 0.45 + 1.8
        || ttc < 1.05
        || (minGap < 4.5 && curSpeed > 1);

      // 4. Pindah lajur dengan sein jika terhambat / menghindari pemain
      const wantsAvoidLeader = desiredSpeed < c.targetSpeed * 0.88 && minGap < safeDist;
      const wantsAvoidPlayer = playerAhead && (
        desiredSpeed < c.targetSpeed * 0.92
        || playerHardBrake
      ) && playerGap < Math.max(90, playerClosing * 4.5);
      const roomToSignal = !playerAhead || playerGap > Math.max(2.5, curSpeed * BLINKER_TIME_S + 1.0);
      if (
        c.lane === c.targetLane
        && c.blinker === 0
        && !reverseActive
        && ai.laneChangeCooldown <= 0
        && (wantsAvoidLeader || wantsAvoidPlayer)
        && roomToSignal
      ) {
        const candidates: (0 | 1 | 2)[] = c.lane === 0 ? [1] : c.lane === 2 ? [1] : [0, 2];
        const durationS = this.laneChangeTimeFor(c);
        for (const nextLane of candidates) {
          if (!this.isLaneClearFor(c, i, nextLane, playerS, playerD, playerDfut, playerV, durationS)) continue;
          if (this.createsWallAt(i, c.dir, laneCenterD(c.dir, nextLane), c.s, c.halfW, c.halfL)) continue;
          c.targetLane = nextLane;
          // Untuk searah (dir=1), lane 0->1->2 bergerak ke +d (kiri); untuk lawan arah (dir=-1), kebalikannya
          c.blinker = ((nextLane - c.lane) * c.dir > 0 ? 1 : -1) as -1 | 1;
          c.blinkerTimer = BLINKER_TIME_S;
          ai.laneChangeDurationS = durationS;
          c.laneChangeProgress = 0;
          c.laneChangeLength = laneChangeLengthFor(Math.abs(c.v), durationS);
          c.fromD = c.d;
          c.toD = laneCenterD(c.dir, nextLane);
          break;
        }
      }

      // 5. Eksekusi fase sein -> geser lateral halus (batal jika lajur tujuan terhalang saat sein,
      // dan celah diperiksa ulang tepat sebelum mulai bergeser)
      if (c.lane !== c.targetLane) {
        const durationS = Math.max(0.05, ai.laneChangeDurationS);
        if (c.blinkerTimer > 0) {
          if (!this.isLaneClearFor(c, i, c.targetLane, playerS, playerD, playerDfut, playerV, durationS)) {
            this.cancelLaneChange(c, ai);
          } else {
            c.blinkerTimer = Math.max(0, c.blinkerTimer - stepDt);
          }
        } else if (
          c.laneChangeProgress === 0
          && !this.isLaneClearFor(c, i, c.targetLane, playerS, playerD, playerDfut, playerV, durationS)
        ) {
          this.cancelLaneChange(c, ai);
        } else {
          // Panjang lintasan dikunci saat manuver dimulai; progres berbasis jarak tempuh.
          // Saat mobil hampir berhenti, batas waktu maksimum menjaga manuver tetap selesai.
          const length = Math.max(c.laneChangeLength, LANE_KINEMATICS.minLengthM);
          const progressSpeed = Math.max(Math.abs(c.v), length / LANE_KINEMATICS.maxManeuverS);
          const nextProgress = Math.min(1, c.laneChangeProgress + (progressSpeed * stepDt) / length);
          const roadCurvature = roadCurvatureAt ? roadCurvatureAt(c.s) : 0;
          const nextD = laneCenterDAtProgress(c, nextProgress, roadCurvature, laneScratch);
          const blockedByWall = this.createsWallAt(i, c.dir, nextD, c.s, c.halfW, c.halfL)
            && !this.createsWallAt(i, c.dir, c.d, c.s, c.halfW, c.halfL);
          const blockedByTraffic = this.lateralStepBlocked(c, i, nextD);
          if (!blockedByWall && !blockedByTraffic) {
            c.laneChangeProgress = nextProgress;
            c.d = nextD;
            if (c.laneChangeProgress >= 1 - 1e-9) {
              c.lane = c.targetLane;
              c.d = c.toD;
              c.blinker = 0;
              c.laneChangeProgress = 0;
              c.laneChangeLength = 0;
            }
          }
        }
      }
      // Arah hidung mengikuti garis singgung lintasan poros belakang (model sepeda).
      if (c.laneChangeProgress > 0 && c.laneChangeLength > 0) {
        const roadCurvature = roadCurvatureAt ? roadCurvatureAt(c.s) : 0;
        laneKinematicsFor(c, roadCurvature, laneScratch);
        c.laneYaw = laneScratch.slip;
      } else {
        c.laneYaw = 0;
      }

      // 6. Mundur menjauh dulu jika berhenti terlalu mepet di belakang pemain & lajur tidak bisa pindah
      let reverseNow = false;
      if (reverseActive) {
        const mustStop = !playerAhead
          || playerGap >= REVERSE_TARGET_GAP
          || ai.reverseTimer <= 0
          || !this.isRearClear(c, i, REVERSE_REAR_MARGIN);
        if (mustStop) {
          ai.reverseTimer = 0;
          ai.reverseCooldown = playerGap < REVERSE_TARGET_GAP ? REVERSE_REAR_COOLDOWN : 1.0;
        } else {
          reverseNow = true;
        }
      } else if (
        ai.reverseCooldown <= 0
        && c.lane === c.targetLane && c.blinker === 0
        && playerAhead
        && playerGap < REVERSE_TRIGGER_GAP
        && Math.abs(curForward) < 0.8
        && desiredSpeed < 0.6
        && Math.abs(playerLeadV) < 4
        && this.isRearClear(c, i, REVERSE_REAR_MARGIN)
      ) {
        ai.reverseTimer = REVERSE_TIME_S;
        reverseNow = true;
      }

      // 7. Terapkan akselerasi/pengereman; rem darurat saat pemain mendadak berhenti
      const targetForward = reverseNow ? -REVERSE_SPEED : desiredSpeed;
      let nextForward: number;
      if (targetForward >= 0) {
        if (curForward >= 0) {
          const brakeRate = hardBrake ? FOLLOW_EMERGENCY_DECEL : 8.5;
          const accelRate = ai.hornBoost > 0
            ? (isTruckModel(c.modelId) ? HORN_TRUCK_ACCEL_MS2 : HORN_ACCEL_MS2)
            : 3.2;
          nextForward = Math.max(0, curForward + clamp(targetForward - curForward, -brakeRate * stepDt, accelRate * stepDt));
        } else {
          // Selesai mundur: tahan laju mundur lalu maju perlahan
          nextForward = Math.min(targetForward, curForward + clamp(targetForward - curForward, -5.5 * stepDt, 4.2 * stepDt));
        }
      } else if (curForward > 0.02) {
        // Masih maju: rem penuh dulu sebelum mulai mundur
        nextForward = Math.max(0, curForward - FOLLOW_EMERGENCY_DECEL * stepDt);
      } else {
        nextForward = Math.max(targetForward, curForward + clamp(targetForward - curForward, -3.5 * stepDt, 3.5 * stepDt));
      }

      // 7b. Jaga celah: jangan biarkan gerak ini menutup lajur terakhir yang bisa dilewati.
      const proposedS = c.s + c.dir * nextForward * stepDt;
      if (
        this.createsWallAt(i, c.dir, c.d, proposedS, c.halfW, c.halfL)
        && !this.createsWallAt(i, c.dir, c.d, c.s, c.halfW, c.halfL)
      ) {
        let lo = 0;
        let hi = 1;
        for (let iter = 0; iter < 6; iter++) {
          const mid = (lo + hi) * 0.5;
          const midS = c.s + (proposedS - c.s) * mid;
          if (this.createsWallAt(i, c.dir, c.d, midS, c.halfW, c.halfL)) hi = mid;
          else lo = mid;
        }
        const safeDelta = (proposedS - c.s) * lo;
        nextForward = (safeDelta * c.dir) / stepDt;
      }

      c.braking = desiredSpeed < curSpeed - 0.8
        || (minGap < safeDist * 0.72 && curSpeed > 2)
        || hardBrake
        || reverseNow
        || nextForward < curForward - 0.05;
      c.v = c.dir * nextForward;
      c.s += c.v * stepDt;
    }
    this.separateSameDirOverlaps();
    if (!this.scriptedOnly) this.updateSpawning(stepDt, playerS, playerV);
  }
}
