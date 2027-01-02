import type { Input, Tuning } from './car';
import type { TrafficSector } from '../traffic/director';
import type { ScriptedNpcSpec } from '../tutorial/tutorialSteps';

export type CollisionType = 'none' | 'scrape' | 'crash';

export type CollisionKind = 'scrape' | 'hit' | 'crash';

/** Event kontak tabrakan (Fase 6.1). Koordinat memakai origin floating saat kejadian. */
export interface CollisionEvent {
  seq: number;
  kind: CollisionKind;
  target: 'car' | 'wall';
  x: number;
  z: number;
  /** Normal satuan yang mendorong pemain menjauh dari kontak (bidang XZ). */
  nx: number;
  nz: number;
  /** Kecepatan relatif normal saat kontak (km/jam). */
  impactKmh: number;
  /** Kecepatan relatif tangensial/geser saat kontak (km/jam). */
  slideKmh: number;
  /** ID NPC; -1 untuk tembok. */
  carId: number;
  originX: number;
  originZ: number;
}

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
  /** Multiplier tertinggi yang pernah dicapai selama run (untuk layar hasil). */
  peakMultiplier: number;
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
  | { type: 'horn'; held: boolean }
  | { type: 'reset' }
  | { type: 'road'; enabled: boolean; seed: number; straightOnly: boolean; startS?: number; random?: boolean }
  | { type: 'trafficDensity'; sameDir: number; oppDir: number }
  | { type: 'npcPassThrough'; enabled: boolean }
  /** Fase 6.5: reaksi NPC terpental/berputar/hazard saat ditabrak. */
  | { type: 'npcWreck'; enabled: boolean }
  /** Fase 6.6: lampu NPC pecah per sudut & decal goresan saat benturan. */
  | { type: 'collisionDamage'; enabled: boolean }
  /** Fase 6.2: slow-motion crash 0,6 dtk; preset Low mematikannya. */
  | { type: 'slowmo'; enabled: boolean }
  /** Latar Home: mobil melaju pelan otomatis tanpa mencatat run/tabrakan. */
  | { type: 'attract'; enabled: boolean }
  /** Latar Hasil: bekukan simulasi pada pose terakhir. */
  | { type: 'freeze'; frozen: boolean }
  /** Mode tutorial interaktif: jalan lurus, traffic skrip tanpa director, tanpa rekor. */
  | { type: 'tutorial'; enabled: boolean }
  | { type: 'tutorialScenario'; cars: readonly ScriptedNpcSpec[]; reset?: boolean }
  | { type: 'tutorialRetry'; speedMs: number; laneX?: number }
  | { type: 'timeScale'; scale: number };

export type FromWorker = {
  type: 'snapshot';
  data: Float64Array;
  steps: number;
  /** State TrafficManager yang dipak dengan packTrafficCars. */
  traffic: Float64Array;
  /** Waktu epoch (ms) saat state traffic berada (akhir langkah fisika terakhir). */
  trafficTimeMs: number;
  /** Fase director (platoon/gap) di posisi pemain saat snapshot diambil. */
  trafficPhase: 'platoon' | 'gap';
  /** Jumlah mobil searah dalam 250 m di depan pemain saat snapshot diambil. */
  trafficAhead: number;
  /** Sektor rute aktif & sisa jarak ke batas sektor berikutnya (HUD). */
  sector: TrafficSector;
  sectorNext: TrafficSector;
  sectorRemainingM: number;
  /** Nomor urut reset (naik setiap reset/ganti jalan) agar main bisa mengabaikan event shift palsu. */
  resetSeq: number;
  run: RunStatus;
  /** Jarak bersih longitudinal ke NPC searah terdekat di depan pemain (m), atau null. */
  leadNpcGapM: number | null;
  /** True saat NPC skrip mulai minggir akibat klakson tutorial. */
  hornNpcMoved: boolean;
  /** True bila semua NPC tutorial sudah terlewati bersih ke belakang kamera. */
  tutorialNpcsCleared: boolean;
  /** Ring 8 event tabrakan terakhir agar burst antar-snapshot tidak hilang. */
  collisions: CollisionEvent[];
};
