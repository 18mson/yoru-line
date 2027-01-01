import { describe, expect, it } from 'vitest';
import { RANK_THRESHOLDS, rankForScore } from './rankConfig';

describe('ui/rankConfig — ambang peringkat', () => {
  it('ambang menurun dari S ke D dengan D di 0', () => {
    const scores = RANK_THRESHOLDS.map((t) => t.minScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(RANK_THRESHOLDS[RANK_THRESHOLDS.length - 1]).toEqual({ rank: 'D', minScore: 0 });
    expect(RANK_THRESHOLDS.map((t) => t.rank)).toEqual(['S', 'A', 'B', 'C', 'D']);
  });

  it('batas bawah tiap peringkat inklusif', () => {
    expect(rankForScore(RANK_THRESHOLDS[0].minScore)).toBe('S');
    expect(rankForScore(RANK_THRESHOLDS[0].minScore - 1)).toBe('A');
    expect(rankForScore(RANK_THRESHOLDS[1].minScore)).toBe('A');
    expect(rankForScore(RANK_THRESHOLDS[1].minScore - 1)).toBe('B');
    expect(rankForScore(RANK_THRESHOLDS[2].minScore)).toBe('B');
    expect(rankForScore(RANK_THRESHOLDS[2].minScore - 1)).toBe('C');
    expect(rankForScore(RANK_THRESHOLDS[3].minScore)).toBe('C');
    expect(rankForScore(RANK_THRESHOLDS[3].minScore - 1)).toBe('D');
  });

  it('skor nol, negatif, dan non-finite jatuh ke D', () => {
    expect(rankForScore(0)).toBe('D');
    expect(rankForScore(-500)).toBe('D');
    expect(rankForScore(NaN)).toBe('D');
    expect(rankForScore(Infinity)).toBe('D');
  });
});
