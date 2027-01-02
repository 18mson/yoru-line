/**
 * Satu sumber angka untuk sein & manuver pindah lajur NPC.
 * Satuan waktu dalam detik, sudut dalam radian, jarak dalam meter.
 */
export const LANE_CHANGE_CONFIG = {
  /** Satu siklus kedipan (menyala + mati). */
  blinkerPeriodS: 0.7,
  /** Jumlah kedipan penuh sebelum mulai bergeser pada manuver biasa. */
  signalBlinks: 3,
  /** Jumlah kedipan penuh sebelum mulai bergeser saat bereaksi terhadap klakson. */
  hornSignalBlinks: 1,
  /** Lama pindah lajur mobil biasa. */
  laneChangeS: 2.2,
  /** Lama pindah lajur truk/kendaraan berat. */
  truckLaneChangeS: 2.7,
  /** Lama pindah lajur khusus reaksi klakson (tetap terasa berguna). */
  hornLaneChangeS: 1.4,
  /** Margin waktu saat menilai apakah pemain akan tiba di lajur tujuan sebelum manuver selesai. */
  playerArrivalMarginS: 0.25,
  /** Konstanta halus arah hidung mengikuti kecepatan samping. */
  laneYawTauS: 0.12,
  maxLaneYawRad: 0.45,
  minLaneYawSpeedMs: 2.5,
} as const;

/** Satu siklus kedip = LANE_CHANGE_CONFIG.blinkerPeriodS (1,5 Hz -> 0,7 dtk). */
export const BLINKER_PERIOD_S = LANE_CHANGE_CONFIG.blinkerPeriodS;

/** Lama sein wajib menyala sebelum NPC mulai bergeser lateral (3 kedipan penuh = 2,1 dtk). */
export const BLINKER_TIME_S = LANE_CHANGE_CONFIG.blinkerPeriodS * LANE_CHANGE_CONFIG.signalBlinks;

/** Lama sein reaksi klakson sebelum bergeser (1 kedipan penuh = 0,7 dtk). */
export const HORN_BLINKER_TIME_S =
  LANE_CHANGE_CONFIG.blinkerPeriodS * LANE_CHANGE_CONFIG.hornSignalBlinks;

/** Fase kedip global (dipakai sein NPC); true saat lampu sein sedang menyala. */
export function blinkerOnAt(timeSec: number): boolean {
  return Math.sin((timeSec * 2 * Math.PI) / BLINKER_PERIOD_S) > 0;
}

/** Kurva ease-in-out dengan kecepatan & percepatan samping nol di kedua ujung. */
export function easeLaneChange(p: number): number {
  const t = Math.max(0, Math.min(1, p));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
