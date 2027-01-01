import { MANIFEST, type AssetId } from '../assets/manifest.data';
import { clamp } from '../physics/car';
import { HIGHWAY, OUTER_BARRIER_X, leftLaneCenterX, rightLaneCenterX } from '../road/slice500';

const [, , PLAYER_LENGTH] = MANIFEST['car.player'].size;
const [PLAYER_WIDTH] = MANIFEST['car.player'].size;
const PLAYER_HALF_L = PLAYER_LENGTH * 0.5;
const PLAYER_HALF_W = PLAYER_WIDTH * 0.5;

/** Jarak bersih minimal ke pemain saat berhenti (meter, bemper ke bemper). */
const PLAYER_STANDSTILL_GAP = 3.8;
/** Waktu reaksi + deselerasi nyaman untuk kurva pengereman kinematis NPC. */
const FOLLOW_REACTION_S = 0.45;
const FOLLOW_COMFORT_DECEL = 4.8;
const FOLLOW_EMERGENCY_DECEL = 12.5;
/** Lebar koridor samping saat mendeteksi pemain (meter, di luar setengah lebar kedua mobil). */
const PLAYER_LAT_MARGIN = 0.45;
const PLAYER_LATERAL_HORIZON_S = 0.9;
const PLAYER_LONG_HORIZON_S = 3.0;
const BLINKER_TIME_S = 1.1;
const LANE_CHANGE_TIME_S = 1.6;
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
}

function newAiState(): CarAiState {
  return { reverseTimer: 0, reverseCooldown: 0, laneChangeCooldown: 0 };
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

export const TRAFFIC_ZONE = {
  backDespawn: -125,
  frontDespawn: 525,
  backSpawnMin: -110,
  backSpawnMax: -72,
  frontSpawnMin: 470,
  frontSpawnMax: 515,
} as const;

export interface TrafficConfig {
  seed?: number;
  /** Jumlah NPC di jalur searah pemain (default lebih padat: 14). */
  sameDirCount?: number;
  /** Jumlah NPC di jalur lawan arah (default lebih sedikit: 4). */
  oppDirCount?: number;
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
  fromD: number;
  toD: number;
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
  c.blinker = 0;
  c.blinkerTimer = 0;
  c.laneChangeProgress = 0;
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

export const TRAFFIC_PACK_STRIDE = 22;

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
    fromD: 0,
    toD: 0,
    braking: false,
    wrecked: false,
    wreckVd: 0,
    wreckYaw: 0,
    wreckYawRate: 0,
    lampBroken: 0,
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
    c.fromD = s.fromD;
    c.toD = s.toD;
    c.braking = s.braking;
    c.wrecked = s.wrecked;
    c.wreckVd = s.wreckVd;
    c.wreckYaw = s.wreckYaw + (s.wrecked ? s.wreckYawRate * dtSec : 0);
    c.wreckYawRate = s.wreckYawRate;
    c.lampBroken = s.lampBroken;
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
  wreckEnabled = true;
  private nextId = 0;
  private readonly rnd: () => number;

  constructor(config: TrafficConfig = {}, initialPlayerS = 40) {
    this.rnd = mulberry32(config.seed ?? 2026);
    this.sameDirCount = config.sameDirCount ?? 14;
    this.oppDirCount = config.oppDirCount ?? 4;
    this.rebuild(this.sameDirCount, this.oppDirCount, initialPlayerS);
  }

  private rebuild(sameCount: number, oppCount: number, playerS: number): void {
    this.cars.length = 0;
    this.sameDirCount = sameCount;
    this.oppDirCount = oppCount;
    for (let i = 0; i < sameCount; i++) {
      this.cars.push(this.createCar(this.nextId++, 1, i, sameCount, playerS));
    }
    for (let i = 0; i < oppCount; i++) {
      this.cars.push(this.createCar(this.nextId++, -1, i, oppCount, playerS));
    }
  }

  /** Ubah kepadatan traffic secara langsung tanpa mengganggu posisi mobil yang sudah ada. */
  setDensity(sameCount: number, oppCount: number, playerS: number): void {
    const adjustDir = (dir: 1 | -1, target: number) => {
      const existing = this.cars.filter((c) => c.dir === dir);
      if (existing.length > target) {
        let toRemove = existing.length - target;
        for (let i = this.cars.length - 1; i >= 0 && toRemove > 0; i--) {
          if (this.cars[i].dir === dir) {
            this.cars.splice(i, 1);
            toRemove--;
          }
        }
      } else if (existing.length < target) {
        const needed = target - existing.length;
        for (let i = 0; i < needed; i++) {
          const car = this.createCar(this.nextId++, dir, existing.length + i, target, playerS);
          this.cars.push(car);
          this.respawnCar(this.cars.length - 1, playerS, 20);
        }
      }
    };
    adjustDir(1, Math.max(0, sameCount));
    adjustDir(-1, Math.max(0, oppCount));
    this.sameDirCount = Math.max(0, sameCount);
    this.oppDirCount = Math.max(0, oppCount);
  }

  private createCar(
    id: number,
    dir: 1 | -1,
    slotIdx: number,
    totalInDir: number,
    playerS: number,
  ): TrafficCar {
    const modelId = TRAFFIC_MODEL_IDS[id % TRAFFIC_MODEL_IDS.length];
    const [w, , l] = MANIFEST[modelId].size;
    const lane = (slotIdx % 3) as 0 | 1 | 2;
    const targetSpeed = dir === 1
      ? (75 + this.rnd() * 45) / 3.6
      : (75 + this.rnd() * 35) / 3.6;

    // Sebar awal dari +55 m sampai +490 m agar tidak menumpuk di sekitar pemain saat start
    const span = 435;
    const s = playerS + 55 + ((slotIdx + 0.3 + this.rnd() * 0.4) / Math.max(1, totalInDir)) * span;
    const d = laneCenterD(dir, lane);

    return {
      id,
      modelId,
      halfW: w * 0.5,
      halfL: l * 0.5,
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
      fromD: d,
      toD: d,
      braking: false,
      wrecked: false,
      wreckVd: 0,
      wreckYaw: 0,
      wreckYawRate: 0,
      lampBroken: 0,
    };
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

  private respawnCar(carIdx: number, playerS: number, playerV: number): void {
    const c = this.cars[carIdx];
    const modelId = TRAFFIC_MODEL_IDS[Math.floor(this.rnd() * TRAFFIC_MODEL_IDS.length)];
    const [w, , l] = MANIFEST[modelId].size;
    c.modelId = modelId;
    c.halfW = w * 0.5;
    c.halfL = l * 0.5;
    c.targetSpeed = c.dir === 1
      ? (75 + this.rnd() * 45) / 3.6
      : (75 + this.rnd() * 35) / 3.6;
    c.v = c.dir * c.targetSpeed;
    c.blinker = 0;
    c.blinkerTimer = 0;
    c.laneChangeProgress = 0;
    c.braking = false;
    c.lampBroken = 0;
    resetWreck(c);

    const vRel = c.v - playerV;
    const spawnBehind = vRel > 1.5;

    const startLane = Math.floor(this.rnd() * 3) as 0 | 1 | 2;
    let chosenS = playerS + (spawnBehind ? TRAFFIC_ZONE.backSpawnMin : TRAFFIC_ZONE.frontSpawnMin);
    let chosenLane = startLane;
    let placed = false;

    for (let attempt = 0; attempt < 9 && !placed; attempt++) {
      const tryLane = ((startLane + attempt) % 3) as 0 | 1 | 2;
      const tryD = laneCenterD(c.dir, tryLane);
      const baseOff = spawnBehind
        ? TRAFFIC_ZONE.backSpawnMin + this.rnd() * (TRAFFIC_ZONE.backSpawnMax - TRAFFIC_ZONE.backSpawnMin)
        : TRAFFIC_ZONE.frontSpawnMin + this.rnd() * (TRAFFIC_ZONE.frontSpawnMax - TRAFFIC_ZONE.frontSpawnMin);
      const extraShift = Math.floor(attempt / 3) * (spawnBehind ? -22 : 22);
      const tryS = playerS + baseOff + extraShift;
      if (this.isSlotFree(carIdx, tryS, tryD, c.halfL, c.halfW)) {
        chosenS = tryS;
        chosenLane = tryLane;
        placed = true;
      }
    }

    if (!placed) {
      // Fallback: dorong lebih jauh di luar pandangan agar tidak pernah tumpang tindih
      const tryD = laneCenterD(c.dir, startLane);
      let step = 1;
      while (!this.isSlotFree(carIdx, chosenS, tryD, c.halfL, c.halfW) && step < 12) {
        chosenS += spawnBehind ? -24 : 24;
        step++;
      }
      chosenLane = startLane;
    }

    c.lane = chosenLane;
    c.targetLane = chosenLane;
    c.s = chosenS;
    c.d = laneCenterD(c.dir, chosenLane);
    c.fromD = c.d;
    c.toD = c.d;

    // Batasi kecepatan awal bila ada mobil lain yang baru saja muncul tepat di depan,
    // supaya NPC yang spawn tidak langsung mengejar dengan selisih kecepatan terlalu besar.
    let aheadGap = Infinity;
    let aheadV = 0;
    for (let j = 0; j < this.cars.length; j++) {
      const o = this.cars[j];
      if (o === c) continue;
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
      const relFut = relNow + (playerV - c.v) * PLAYER_LONG_HORIZON_S;
      const lo = Math.min(relNow, relFut);
      const hi = Math.max(relNow, relFut);
      if (lo < margin && hi > -margin) return false;
    }
    return true;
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
  update(dt: number, playerS: number, playerD: number, playerV: number, playerVd = 0): void {
    const stepDt = Math.min(0.05, Math.max(0, dt));
    if (stepDt <= 0) return;
    const playerDfut = playerD + playerVd * PLAYER_LATERAL_HORIZON_S;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];

      // 1. Cek daur ulang di luar jarak pandang [-125 m .. +525 m]
      const relS = c.s - playerS;
      if (relS < TRAFFIC_ZONE.backDespawn || relS > TRAFFIC_ZONE.frontDespawn) {
        this.respawnCar(i, playerS, playerV);
        this.resetAi(c.id);
        continue;
      }

      // 1b. NPC yang terpental: meluncur/berputar/mengerem tanpa AI lajur (hazard dirender dari flag)
      if (c.wrecked) {
        if (!this.wreckEnabled) {
          resetWreck(c);
          c.fromD = c.d;
          c.toD = c.d;
          this.resetAi(c.id);
        } else {
          stepWreckCar(c, stepDt);
        }
        continue;
      }

      const ai = this.aiFor(c.id);
      if (ai.reverseCooldown > 0) ai.reverseCooldown = Math.max(0, ai.reverseCooldown - stepDt);
      if (ai.laneChangeCooldown > 0) ai.laneChangeCooldown = Math.max(0, ai.laneChangeCooldown - stepDt);
      const reverseActive = ai.reverseTimer > 0;
      if (ai.reverseTimer > 0) ai.reverseTimer = Math.max(0, ai.reverseTimer - stepDt);

      const curForward = c.v * c.dir;
      const curSpeed = Math.abs(curForward);
      const latLimit = c.halfW + PLAYER_HALF_W + PLAYER_LAT_MARGIN;

      // 2a. Cari kendaraan NPC terdekat di depan (car-following / jaga jarak)
      let minGap = Infinity;
      let leadSpeed = c.targetSpeed;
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
        playerAllowed = clamp(base + playerLeadV, 0, c.targetSpeed);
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
      let desiredSpeed = c.targetSpeed;
      if (minGap < 140) {
        const avail = Math.max(0, minGap - 3.5);
        const a = FOLLOW_COMFORT_DECEL;
        const T = FOLLOW_REACTION_S;
        const base = -a * T + Math.sqrt((a * T) * (a * T) + 2 * a * avail);
        desiredSpeed = Math.min(desiredSpeed, clamp(base + leadSpeed, 0, c.targetSpeed));
      }
      if (minGap < safeDist) {
        const ratio = clamp((minGap - 3.5) / Math.max(1, safeDist - 3.5), 0, 1);
        desiredSpeed = Math.min(desiredSpeed, leadSpeed * ratio + Math.max(0, ratio - 0.5) * 4);
      }
      if (playerAhead) desiredSpeed = Math.min(desiredSpeed, playerAllowed);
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
        for (const nextLane of candidates) {
          if (!this.isLaneClearFor(c, i, nextLane, playerS, playerD, playerDfut, playerV)) continue;
          c.targetLane = nextLane;
          // Untuk searah (dir=1), lane 0->1->2 bergerak ke +d (kiri); untuk lawan arah (dir=-1), kebalikannya
          c.blinker = ((nextLane - c.lane) * c.dir > 0 ? 1 : -1) as -1 | 1;
          c.blinkerTimer = BLINKER_TIME_S;
          c.laneChangeProgress = 0;
          c.fromD = c.d;
          c.toD = laneCenterD(c.dir, nextLane);
          break;
        }
      }

      // 5. Eksekusi fase sein -> geser lateral halus (batal jika lajur tujuan terhalang saat sein)
      if (c.lane !== c.targetLane) {
        if (c.blinkerTimer > 0) {
          if (!this.isLaneClearFor(c, i, c.targetLane, playerS, playerD, playerDfut, playerV)) {
            c.d = laneCenterD(c.dir, c.lane);
            c.targetLane = c.lane;
            c.blinker = 0;
            c.blinkerTimer = 0;
            c.laneChangeProgress = 0;
            c.fromD = c.d;
            c.toD = c.d;
            ai.laneChangeCooldown = 1.2;
          } else {
            c.blinkerTimer = Math.max(0, c.blinkerTimer - stepDt);
          }
        } else {
          c.laneChangeProgress = Math.min(1, c.laneChangeProgress + stepDt / LANE_CHANGE_TIME_S);
          const t = c.laneChangeProgress;
          const smooth = t * t * (3 - 2 * t);
          c.d = c.fromD + (c.toD - c.fromD) * smooth;
          if (c.laneChangeProgress >= 1) {
            c.lane = c.targetLane;
            c.d = c.toD;
            c.blinker = 0;
            c.laneChangeProgress = 0;
          }
        }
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
          nextForward = Math.max(0, curForward + clamp(targetForward - curForward, -brakeRate * stepDt, 3.2 * stepDt));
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

      c.braking = desiredSpeed < curSpeed - 0.8
        || (minGap < safeDist * 0.72 && curSpeed > 2)
        || hardBrake
        || reverseNow
        || nextForward < curForward - 0.05;
      c.v = c.dir * nextForward;
      c.s += c.v * stepDt;
    }
  }
}
