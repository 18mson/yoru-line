import { MANIFEST, type AssetId } from '../assets/manifest.data';
import { clamp } from '../physics/car';
import { leftLaneCenterX, rightLaneCenterX } from '../road/slice500';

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

/**
 * Pengelola pool & AI traffic pada koordinat spline (s, d), murni tanpa three.js.
 * Mendukung kepadatan terpisah searah vs lawan arah, jaga jarak, pindah lajur dengan sein,
 * serta spawn depan/belakang di luar pandangan menurut kecepatan relatif.
 */
export class TrafficManager {
  readonly cars: TrafficCar[] = [];
  sameDirCount: number;
  oppDirCount: number;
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
    };
  }

  private isSlotFree(carIdx: number, s: number, d: number, halfL: number): boolean {
    for (let j = 0; j < this.cars.length; j++) {
      if (j === carIdx) continue;
      const other = this.cars[j];
      if (Math.abs(other.d - d) > 2.2) continue;
      const minDist = halfL + other.halfL + 8.0;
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
      if (this.isSlotFree(carIdx, tryS, tryD, c.halfL)) {
        chosenS = tryS;
        chosenLane = tryLane;
        placed = true;
      }
    }

    if (!placed) {
      // Fallback: dorong lebih jauh di luar pandangan agar tidak pernah tumpang tindih
      const tryD = laneCenterD(c.dir, startLane);
      let step = 1;
      while (!this.isSlotFree(carIdx, chosenS, tryD, c.halfL) && step < 12) {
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
  }

  /**
   * Majukan AI traffic sebesar `dt` detik.
   * `playerS` = posisi busur pemain, `playerD` = offset lateral pemain, `playerV` = kecepatan maju pemain (m/s).
   */
  update(dt: number, playerS: number, playerD: number, playerV: number): void {
    const stepDt = Math.min(0.05, Math.max(0, dt));
    if (stepDt <= 0) return;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];

      // 1. Cek daur ulang di luar jarak pandang [-125 m .. +525 m]
      const relS = c.s - playerS;
      if (relS < TRAFFIC_ZONE.backDespawn || relS > TRAFFIC_ZONE.frontDespawn) {
        this.respawnCar(i, playerS, playerV);
        continue;
      }

      // 2. Cari kendaraan terdekat di depan (car-following / jaga jarak)
      let minGap = Infinity;
      let leadSpeed = c.targetSpeed;
      for (let j = 0; j < this.cars.length; j++) {
        if (i === j) continue;
        const o = this.cars[j];
        if (o.dir !== c.dir) continue;
        const samePath = Math.abs(o.d - c.d) < 2.2 || o.targetLane === c.targetLane;
        if (!samePath) continue;
        const forwardDist = c.dir === 1 ? o.s - c.s : c.s - o.s;
        if (forwardDist <= 0) continue;
        const netGap = forwardDist - (c.halfL + o.halfL);
        if (netGap < minGap) {
          minGap = netGap;
          leadSpeed = Math.abs(o.v);
        }
      }

      // Perhitungkan mobil pemain di depan pada jalur searah agar NPC ikut mengerem
      if (c.dir === 1 && Math.abs(playerD - c.d) < 2.2) {
        const forwardPlayer = playerS - c.s;
        if (forwardPlayer > 0) {
          const netGap = forwardPlayer - (c.halfL + 2.0);
          if (netGap < minGap) {
            minGap = netGap;
            leadSpeed = Math.max(0, playerV);
          }
        }
      }

      // 3. Kontrol akselerasi & lampu rem
      const curSpeed = Math.abs(c.v);
      const safeDist = 7.5 + curSpeed * 1.25;
      let desiredSpeed = c.targetSpeed;
      if (minGap < safeDist) {
        const ratio = clamp((minGap - 3.5) / Math.max(1, safeDist - 3.5), 0, 1);
        desiredSpeed = Math.min(c.targetSpeed, leadSpeed * ratio + Math.max(0, ratio - 0.5) * 4);
      }

      const maxAccel = desiredSpeed < curSpeed ? 8.5 : 3.2;
      const dv = clamp(desiredSpeed - curSpeed, -maxAccel * stepDt, maxAccel * stepDt);
      const nextSpeed = Math.max(0, curSpeed + dv);
      c.braking = desiredSpeed < curSpeed - 0.8 || (minGap < safeDist * 0.72 && curSpeed > 2);
      c.v = c.dir * nextSpeed;

      // 4. Pindah lajur dengan sein jika terhambat mobil lebih lambat di depan
      if (c.lane === c.targetLane && c.blinker === 0 && desiredSpeed < c.targetSpeed * 0.88 && minGap < safeDist) {
        const candidates: (0 | 1 | 2)[] = c.lane === 0 ? [1] : c.lane === 2 ? [1] : [0, 2];
        for (const nextLane of candidates) {
          const nextD = laneCenterD(c.dir, nextLane);
          let clear = true;
          for (let j = 0; j < this.cars.length; j++) {
            if (i === j) continue;
            const o = this.cars[j];
            if (Math.abs(o.d - nextD) < 2.2 || (o.dir === c.dir && o.targetLane === nextLane)) {
              const ds = o.s - c.s;
              if (ds > -(c.halfL + o.halfL + 14) && ds < c.halfL + o.halfL + 22) {
                clear = false;
                break;
              }
            }
          }
          if (clear && c.dir === 1 && Math.abs(playerD - nextD) < 2.4 && Math.abs(playerS - c.s) < 20) {
            clear = false;
          }
          if (clear) {
            c.targetLane = nextLane;
            // Untuk searah (dir=1), lane 0->1->2 bergerak ke +d (kiri); untuk lawan arah (dir=-1), kebalikannya
            c.blinker = ((nextLane - c.lane) * c.dir > 0 ? 1 : -1) as -1 | 1;
            c.blinkerTimer = 1.1; // nyalakan sein 1.1 dtk sebelum bergeser
            c.laneChangeProgress = 0;
            c.fromD = c.d;
            c.toD = nextD;
            break;
          }
        }
      }

      // 5. Eksekusi fase sein -> geser lateral halus
      if (c.lane !== c.targetLane) {
        if (c.blinkerTimer > 0) {
          c.blinkerTimer = Math.max(0, c.blinkerTimer - stepDt);
        } else {
          c.laneChangeProgress = Math.min(1, c.laneChangeProgress + stepDt / 1.6);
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

      c.s += c.v * stepDt;
    }
  }
}
