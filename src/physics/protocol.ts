import type { Input, Tuning } from './car';

export type CollisionType = 'none' | 'scrape' | 'crash';

export interface NearMissEvent {
  /** Nomor urut event sejak run dimulai (naik tiap near miss). */
  seq: number;
  carId: number;
  /** Jarak minimum OBB dalam cm (dibulatkan). */
  gapCm: number;
  /** Bonus dasar sebelum multiplier. */
  baseBonus: number;
  /** Poin yang benar-benar ditambahkan. */
  bonus: number;
  /** Multiplier setelah kenaikan near miss ini. */
  multiplier: number;
  relativeKmh: number;
}

export interface RunStatus {
  crashed: boolean;
  /** Jumlah kontak baru (dengan jeda cooldown) sejak run dimulai. */
  collisions: number;
  lastType: CollisionType;
  lastImpactKmh: number;
  lastCarId: number;
  score: number;
  distanceM: number;
  peakSpeedKmh: number;
  multiplier: number;
  /** Sisa waktu kombo (dtk); 0 saat tanpa kombo. */
  comboRemaining: number;
  comboDuration: number;
  nearMisses: number;
  closestNearMissCm: number | null;
  nearMissSeq: number;
  lastNearMiss: NearMissEvent | null;
}

export type ToWorker =
  | { type: 'input'; input: Input }
  | { type: 'tuning'; tuning: Tuning }
  | { type: 'shift'; d: number }
  | { type: 'reset' }
  | { type: 'road'; enabled: boolean; seed: number; straightOnly: boolean; startS?: number }
  | { type: 'trafficDensity'; sameDir: number; oppDir: number }
  | { type: 'npcPassThrough'; enabled: boolean };

export type FromWorker = {
  type: 'snapshot';
  data: Float64Array;
  steps: number;
  /** State TrafficManager yang dipak dengan packTrafficCars. */
  traffic: Float64Array;
  /** Waktu epoch (ms) saat state traffic berada (akhir langkah fisika terakhir). */
  trafficTimeMs: number;
  run: RunStatus;
};
