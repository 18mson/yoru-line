import type { RoadSpline } from '../road/spline';
import type { CarState } from '../physics/car';
import type { NearMissEvent, RunStatus } from '../physics/protocol';
import { obbGap, playerObb, trafficObb } from './collision';
import type { TrafficCar } from './traffic';

export const SCORE_MIN_KMH = 80;
/** Poin per detik = (km/jam − 80) × 0,8 × multiplier selama di atas 80 km/jam. */
export const SCORE_RATE_PER_KMH = 0.8;
export const COMBO_DURATION_S = 5;
export const MULTIPLIER_START = 1;
export const MULTIPLIER_STEP = 0.5;
export const MULTIPLIER_MAX = 10;
export const NEAR_MISS_MAX_CM = 120;
export const NEAR_MISS_MIN_REL_KMH = 15;
/** Histeresis selesai pass (cm) dan jarak aman untuk mengisi ulang pemicu per mobil. */
export const NEAR_MISS_RELEASE_CM = 140;
export const NEAR_MISS_REARM_CM = 250;

export const NEAR_MISS_TIERS: readonly { maxCm: number; bonus: number }[] = [
  { maxCm: 30, bonus: 500 },
  { maxCm: 70, bonus: 250 },
  { maxCm: 120, bonus: 100 },
];

/** Poin per detik pada kecepatan (km/jam) sebelum multiplier. 0 di ≤ 80 km/jam. */
export function scoreRatePerSec(kmh: number): number {
  if (!Number.isFinite(kmh) || kmh <= SCORE_MIN_KMH) return 0;
  return (kmh - SCORE_MIN_KMH) * SCORE_RATE_PER_KMH;
}

/** Bonus dasar near miss menurut jarak OBB (cm); 0 bila di luar ambang. */
export function nearMissBaseBonus(gapCm: number): number {
  for (const tier of NEAR_MISS_TIERS) {
    if (gapCm <= tier.maxCm) return tier.bonus;
  }
  return 0;
}

export function emptyRunStatus(): RunStatus {
  return {
    crashed: false,
    collisions: 0,
    lastType: 'none',
    lastImpactKmh: 0,
    lastCarId: -1,
    score: 0,
    distanceM: 0,
    peakSpeedKmh: 0,
    multiplier: MULTIPLIER_START,
    peakMultiplier: MULTIPLIER_START,
    comboRemaining: 0,
    comboDuration: COMBO_DURATION_S,
    nearMisses: 0,
    closestNearMissCm: null,
    nearMissSeq: 0,
    lastNearMiss: null,
  };
}

interface CarNearState {
  minGapM: number;
  relKmh: number;
  close: boolean;
  armed: boolean;
  blocked: boolean;
  seen: boolean;
}

function newCarState(): CarNearState {
  return { minGapM: Infinity, relKmh: 0, close: false, armed: true, blocked: false, seen: false };
}

export interface RunUpdateContext {
  spline?: RoadSpline;
}

/**
 * Pelacak skor, jarak, kecepatan puncak, multiplier/kombo, dan near miss.
 * Murni tanpa three.js; dipanggil worker tiap langkah fisika 240 Hz.
 */
export class RunTracker {
  private st: RunStatus = emptyRunStatus();
  private near = new Map<number, CarNearState>();

  get crashed(): boolean { return this.st.crashed; }

  reset(): void {
    this.st = emptyRunStatus();
    this.near.clear();
  }

  snapshot(): RunStatus {
    const nm = this.st.lastNearMiss;
    return { ...this.st, lastNearMiss: nm ? { ...nm } : null };
  }

  /** Tandai kontak fisik dengan NPC: batalkan kandidat near miss mobil itu. */
  markContact(carId: number | null): void {
    if (carId === null) return;
    let s = this.near.get(carId);
    if (!s) { s = newCarState(); this.near.set(carId, s); }
    s.close = false;
    s.minGapM = Infinity;
    s.blocked = true;
  }

  /** Catat kontak baru (dipanggil setelah cooldown lolos). */
  recordCollision(hard: boolean, impactKmh: number, carId: number): void {
    if (this.st.crashed) return;
    this.st.collisions++;
    this.st.lastType = hard ? 'crash' : 'scrape';
    this.st.lastImpactKmh = impactKmh;
    this.st.lastCarId = carId;
    this.markContact(carId);
    if (hard) {
      this.st.crashed = true;
      this.st.comboRemaining = 0;
    } else {
      // Senggolan mereset multiplier & kombo, tapi run tetap jalan.
      this.st.multiplier = MULTIPLIER_START;
      this.st.comboRemaining = 0;
    }
  }

  update(dt: number, S: CarState, cars: readonly TrafficCar[], ctx: RunUpdateContext = {}): void {
    if (this.st.crashed || dt <= 0) return;
    const st = this.st;
    const kmh = Math.abs(S.u) * 3.6;
    st.distanceM += Math.abs(S.u) * dt;
    if (kmh > st.peakSpeedKmh) st.peakSpeedKmh = kmh;

    if (st.comboRemaining > 0) {
      st.comboRemaining = Math.max(0, st.comboRemaining - dt);
      if (st.comboRemaining === 0) st.multiplier = MULTIPLIER_START;
    }
    const rate = scoreRatePerSec(S.u * 3.6);
    if (rate > 0) st.score += rate * st.multiplier * dt;

    // Kecepatan dunia pemain & NPC untuk syarat kecepatan relatif near miss.
    const sp = Math.sin(S.psi);
    const cp = Math.cos(S.psi);
    const pvx = S.u * sp + S.v * cp;
    const pvz = S.u * cp - S.v * sp;
    const player = playerObb(S);
    const spline = ctx.spline;

    for (const s of this.near.values()) s.seen = false;

    for (const car of cars) {
      let cs = this.near.get(car.id);
      if (!cs) { cs = newCarState(); this.near.set(car.id, cs); }
      cs.seen = true;

      let nvx: number;
      let nvz: number;
      if (spline) {
        const sample = spline.sampleAt(Math.max(0, car.s));
        nvx = sample.tx * car.v;
        nvz = sample.tz * car.v;
      } else {
        nvx = 0;
        nvz = car.v;
      }
      const relKmh = Math.hypot(pvx - nvx, pvz - nvz) * 3.6;
      const gap = obbGap(player, trafficObb(car, spline));

      if (gap <= 1e-6) {
        // Bersentuhan/menumpuk: bukan near miss.
        cs.close = false;
        cs.minGapM = Infinity;
        continue;
      }
      const gapCm = gap * 100;

      if (cs.blocked) {
        if (gapCm > NEAR_MISS_REARM_CM) cs.blocked = false;
        continue;
      }
      if (!cs.armed) {
        if (gapCm > NEAR_MISS_REARM_CM) {
          cs.armed = true;
          cs.close = false;
          cs.minGapM = Infinity;
        }
        continue;
      }

      if (!cs.close) {
        if (gapCm <= NEAR_MISS_MAX_CM && relKmh >= NEAR_MISS_MIN_REL_KMH) {
          cs.close = true;
          cs.minGapM = gap;
          cs.relKmh = relKmh;
        }
      } else {
        if (gap < cs.minGapM) {
          cs.minGapM = gap;
          cs.relKmh = relKmh;
        }
        if (gapCm > NEAR_MISS_RELEASE_CM) {
          this.awardNearMiss(car.id, cs.minGapM, cs.relKmh);
          cs.close = false;
          cs.armed = false;
          cs.minGapM = Infinity;
        }
      }
    }

    for (const [id, cs] of this.near) {
      if (cs.seen) continue;
      if (cs.close && cs.armed && !cs.blocked) {
        this.awardNearMiss(id, cs.minGapM, cs.relKmh);
      }
      this.near.delete(id);
    }
  }

  private awardNearMiss(carId: number, minGapM: number, relKmh: number): void {
    const rawCm = minGapM * 100;
    if (!(rawCm > 0) || rawCm > NEAR_MISS_MAX_CM) return;
    const baseBonus = nearMissBaseBonus(rawCm);
    if (baseBonus <= 0) return;
    const st = this.st;
    const bonus = Math.round(baseBonus * st.multiplier);
    st.score += bonus;
    st.nearMisses++;
    const gapCm = Math.max(1, Math.round(rawCm));
    if (st.closestNearMissCm === null || gapCm < st.closestNearMissCm) st.closestNearMissCm = gapCm;
    st.multiplier = Math.min(MULTIPLIER_MAX, st.multiplier + MULTIPLIER_STEP);
    if (st.multiplier > st.peakMultiplier) st.peakMultiplier = st.multiplier;
    st.comboRemaining = COMBO_DURATION_S;
    st.nearMissSeq++;
    const ev: NearMissEvent = {
      seq: st.nearMissSeq,
      carId,
      gapCm,
      baseBonus,
      bonus,
      multiplier: st.multiplier,
      relativeKmh: relKmh,
    };
    st.lastNearMiss = ev;
  }
}
