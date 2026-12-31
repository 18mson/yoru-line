import { describe, expect, it } from 'vitest';
import { LAMP_HEIGHT } from './lampStreaksMath';
import { PJU_HEAD_Y, PJU_PHASE, PJU_SPACING, pjuFirstIndexAtOrAfter, pjuPosS } from './pjuConfig';

describe('konfigurasi PJU', () => {
  it('jarak antar tiang 35 m dan kisi berlanjut melewati batas chunk 250 m', () => {
    expect(PJU_SPACING).toBe(35);
    expect(PJU_PHASE).toBe(17.5);
    const ks = [0, 1, 6, 7, 8].map((k) => pjuPosS(k));
    expect(ks).toEqual([17.5, 52.5, 227.5, 262.5, 297.5]);
    expect(ks[1] - ks[0]).toBeCloseTo(35, 9);
    expect(ks[3] - ks[2]).toBeCloseTo(35, 9);
    expect(ks[4] - ks[3]).toBeCloseTo(35, 9);
    expect(pjuPosS(pjuFirstIndexAtOrAfter(250))).toBe(262.5);
    expect(pjuPosS(pjuFirstIndexAtOrAfter(17.5))).toBe(17.5);
  });

  it('tinggi lampu untuk pantulan sama dengan tinggi kepala lampu fisik', () => {
    expect(LAMP_HEIGHT).toBe(PJU_HEAD_Y);
    expect(LAMP_HEIGHT).toBe(10.85);
  });
});
