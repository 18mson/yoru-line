/** Ambang peringkat S/A/B/C/D di satu tempat (skor total run). */
export type Rank = 'S' | 'A' | 'B' | 'C' | 'D';

export interface RankThreshold {
  rank: Rank;
  /** Skor minimum (inklusif) untuk peringkat ini. */
  minScore: number;
}

/** Urut dari ambang tertinggi ke terendah; D selalu cocok (minScore 0). */
export const RANK_THRESHOLDS: readonly RankThreshold[] = [
  { rank: 'S', minScore: 60000 },
  { rank: 'A', minScore: 35000 },
  { rank: 'B', minScore: 15000 },
  { rank: 'C', minScore: 5000 },
  { rank: 'D', minScore: 0 },
];

export function rankForScore(score: number): Rank {
  const s = Number.isFinite(score) ? Math.max(0, score) : 0;
  for (const t of RANK_THRESHOLDS) {
    if (s >= t.minScore) return t.rank;
  }
  return 'D';
}
