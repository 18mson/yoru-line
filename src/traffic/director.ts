/**
 * Director lalu lintas: ritme platoon/gap ditentukan oleh jarak sepanjang jalan (meter),
 * bukan waktu spawn, sehingga ritmenya tetap utuh saat kendaraan sampai di depan pemain.
 * Jarak antar-mobil searah per lajur mengikuti fase di posisi mobil belakang.
 * Murni tanpa three.js/DOM; dipakai worker fisika, renderer, dan test.
 */
export type TrafficSector = 'kota' | 'terowongan' | 'teluk' | 'distrik-lama';
export type DirectorPhase = 'platoon' | 'gap';

export interface SpacingRange {
  /** Jarak bersih bemper-ke-bemper minimal (m). */
  min: number;
  /** Jarak bersih bemper-ke-bemper maksimal (m). */
  max: number;
}

/** Semua angka traffic director & pengelolaan traffic dalam satu objek config. */
export const TRAFFIC_CONFIG = {
  sectorDensity: {
    kota: 1.0,
    'distrik-lama': 0.9,
    terowongan: 0.85,
    teluk: 0.75,
  },
  spacingM: {
    platoon: { min: 25, max: 45 },
    gap: { min: 70, max: 110 },
  },
  /** Panjang tiap segmen fase sepanjang jalan (m). */
  phaseLengthM: {
    platoon: { min: 280, max: 380 },
    gap: { min: 380, max: 520 },
  },
  /** Titik awal jadwal fase spasial; cukup jauh di belakang start pemain. */
  phaseOriginS: -1000,
  aheadWindowM: 250,
  minSameAhead: 3,
  maxSameDir: 36,
  maxOppDir: 16,
  defaultSameDir: 36,
  defaultOppDir: 4,
  /** Jarak awal antar-lajur saat penempatan awal (m). */
  initialLaneStaggerM: 24,
  /** Mobil awal searah ditempatkan mulai jarak ini di depan pemain (m). */
  initialStartAheadM: 45,
  /** Jeda percobaan spawn (dtk). */
  spawnIntervalSameS: 0.22,
  spawnIntervalOppS: 0.35,
  spawnRetryS: 0.15,
  /** Koridor lateral yang dianggap satu lajur (m). */
  laneCorridorM: 2.2,
  /** Batas tampak pemain & zona spawn/despawn (relatif s pemain, m). */
  visible: { back: -60, front: 480 },
  zone: {
    backDespawn: -240,
    frontDespawn: 820,
    backSpawnMin: -225,
    backSpawnMax: -80,
    frontSpawnMin: 500,
    frontSpawnMax: 720,
  },
} as const;

export const SECTOR_DENSITY: Record<TrafficSector, { same: number; opp: number }> = {
  kota: { same: TRAFFIC_CONFIG.sectorDensity.kota, opp: TRAFFIC_CONFIG.sectorDensity.kota },
  'distrik-lama': {
    same: TRAFFIC_CONFIG.sectorDensity['distrik-lama'],
    opp: TRAFFIC_CONFIG.sectorDensity['distrik-lama'],
  },
  terowongan: {
    same: TRAFFIC_CONFIG.sectorDensity.terowongan,
    opp: TRAFFIC_CONFIG.sectorDensity.terowongan,
  },
  teluk: { same: TRAFFIC_CONFIG.sectorDensity.teluk, opp: TRAFFIC_CONFIG.sectorDensity.teluk },
};

export function scaleSectorDensity(
  baseSame: number,
  baseOpp: number,
  sector: TrafficSector,
): { same: number; opp: number } {
  const d = TRAFFIC_CONFIG.sectorDensity[sector];
  return {
    same: Math.max(0, Math.round(baseSame * d)),
    opp: Math.max(0, Math.round(baseOpp * d)),
  };
}

export function spacingRangeFor(phase: DirectorPhase): SpacingRange {
  return TRAFFIC_CONFIG.spacingM[phase];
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

export interface PhaseSegment {
  index: number;
  startS: number;
  endS: number;
  phase: DirectorPhase;
}

/**
 * Jadwal fase spasial deterministik per seed. Segmen dihasilkan berurutan dari
 * `phaseOriginS`; panjang tiap segmen diundi dalam rentang config.
 */
export class TrafficDirector {
  readonly seed: number;
  private readonly rnd: () => number;
  private readonly segments: PhaseSegment[] = [];
  private nextStartS: number = TRAFFIC_CONFIG.phaseOriginS;
  private nextIndex = 0;

  constructor(seed = 2026) {
    this.seed = seed;
    this.rnd = mulberry32((seed ^ 0x51f15e5) >>> 0);
  }

  private rollLength(phase: DirectorPhase): number {
    const r = TRAFFIC_CONFIG.phaseLengthM[phase];
    return r.min + this.rnd() * (r.max - r.min);
  }

  private extendTo(s: number): void {
    while (this.nextStartS <= s + 1e-6) {
      const phase: DirectorPhase = this.nextIndex % 2 === 0 ? 'platoon' : 'gap';
      const len = this.rollLength(phase);
      const seg: PhaseSegment = {
        index: this.nextIndex,
        startS: this.nextStartS,
        endS: this.nextStartS + len,
        phase,
      };
      this.segments.push(seg);
      this.nextStartS = seg.endS;
      this.nextIndex++;
    }
  }

  /** Segmen fase pada posisi s (meter sepanjang jalan). */
  segmentAtS(s: number): PhaseSegment {
    if (s < TRAFFIC_CONFIG.phaseOriginS) {
      // Di belakang origin jadwal: pakai segmen pertama agar tetap deterministik.
      this.extendTo(TRAFFIC_CONFIG.phaseOriginS);
      return this.segments[0];
    }
    this.extendTo(s);
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s < this.segments[mid].endS) hi = mid;
      else lo = mid + 1;
    }
    return this.segments[lo];
  }

  /** Fase (platoon/gap) pada jarak s sepanjang jalan. */
  phaseAtS(s: number): DirectorPhase {
    return this.segmentAtS(s).phase;
  }

  /** Rentang jarak bersih antar-mobil searah pada posisi s. */
  spacingAtS(s: number): SpacingRange {
    return spacingRangeFor(this.phaseAtS(s));
  }
}
