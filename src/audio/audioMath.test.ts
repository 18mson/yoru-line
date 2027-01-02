import { describe, expect, it } from 'vitest';
import {
  AUDIO_RPM_IDLE,
  AUDIO_RPM_REDLINE,
  SHIFT_POP_RPM,
  clamp01,
  collisionSound,
  damp,
  engineTone,
  roadNoise,
  shiftPopAmount,
  tireSquealAmount,
  volumeGain,
  windNoise,
} from './audioMath';

describe('audio/audioMath', () => {
  it('clamp01 dan damp membatasi serta meluruh secara monoton', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.3)).toBeCloseTo(0.3, 9);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(damp(1, 0, 0, 0.1)).toBe(1);
    expect(damp(1, 0, 0.1, 0.1)).toBeCloseTo(Math.exp(-1), 9);
    expect(damp(1, 0, 0.1, 0)).toBe(0);
    // Mendekati target tanpa melewatinya.
    let v = 0;
    for (let i = 0; i < 40; i++) v = damp(v, 1, 1 / 60, 0.05);
    expect(v).toBeGreaterThan(0.99);
    expect(v).toBeLessThanOrEqual(1);
  });

  it('engineTone: pitch, gain, dan cutoff naik dari idle ke redline; gas membuka timbre', () => {
    const idle = engineTone(AUDIO_RPM_IDLE, 0);
    const rev = engineTone(AUDIO_RPM_REDLINE, 0);
    const full = engineTone(AUDIO_RPM_REDLINE, 1);
    expect(idle.rate).toBeCloseTo(0.55 + 1.95 * Math.pow(100 / 6900, 0.85), 6);
    expect(rev.rate).toBeCloseTo(2.5, 6);
    expect(rev.gain).toBeGreaterThan(idle.gain);
    expect(rev.cutoff).toBeGreaterThan(idle.cutoff);
    expect(full.gain).toBeGreaterThan(rev.gain);
    expect(full.cutoff).toBeGreaterThan(rev.cutoff);
    expect(full.subFreq).toBeCloseTo(35 * full.rate, 6);
    expect(full.exhaustGain).toBeGreaterThan(idle.exhaustGain);
    // Di luar rentang tetap terbatas.
    const low = engineTone(-500, -2);
    const high = engineTone(20000, 3);
    expect(low.rate).toBeGreaterThan(0.5);
    expect(high.rate).toBe(2.5);
    expect(high.gain).toBeLessThanOrEqual(1.02 + 1e-9);
  });

  it('roadNoise dan windNoise: nol saat diam, naik dengan kecepatan', () => {
    expect(roadNoise(0).gain).toBe(0);
    expect(windNoise(0).gain).toBe(0);
    expect(roadNoise(1).gain).toBe(0);
    const r100 = roadNoise(100 / 3.6);
    const r200 = roadNoise(200 / 3.6);
    expect(r100.gain).toBeGreaterThan(0);
    expect(r200.gain).toBeGreaterThan(r100.gain);
    expect(r200.cutoff).toBeGreaterThan(r100.cutoff);
    expect(windNoise(80 / 3.6).gain).toBeGreaterThan(0);
    expect(windNoise(200 / 3.6).gain).toBeGreaterThan(windNoise(120 / 3.6).gain);
    // Kecepatan negatif (mundur) memakai besar kecepatan.
    expect(roadNoise(-30).gain).toBeCloseTo(roadNoise(30).gain, 9);
  });

  it('tireSquealAmount: butuh kecepatan + slip; rem tangan melaju memicu decit', () => {
    const base = { speedMs: 20, slipFront: 0, slipRear: 0, slipRatio: 0, handbrake: 0 };
    expect(tireSquealAmount({ ...base, speedMs: 0 })).toBe(0);
    expect(tireSquealAmount({ ...base, speedMs: 2 })).toBe(0);
    expect(tireSquealAmount(base)).toBe(0);
    const drift = tireSquealAmount({ ...base, slipRear: 0.45 });
    expect(drift).toBeGreaterThan(0.8);
    const spin = tireSquealAmount({ ...base, slipRatio: 0.55 });
    expect(spin).toBeGreaterThan(0.8);
    const hand = tireSquealAmount({ ...base, handbrake: 1 });
    expect(hand).toBeGreaterThan(0.5);
    expect(tireSquealAmount({ ...base, slipFront: 9, slipRear: 9, slipRatio: 9, handbrake: 5 })).toBeLessThanOrEqual(1);
    // Slip kecil saat kecepatan rendah tidak langsung decit penuh.
    expect(tireSquealAmount({ ...base, slipRear: 0.18 })).toBeLessThan(drift);
  });

  it('collisionSound: scrape < hit < crash dan jenis sesuai', () => {
    const scrape = collisionSound('scrape', 5, 30);
    expect(scrape.impact).toBe(0);
    expect(scrape.crash).toBe(0);
    expect(scrape.scrape).toBeGreaterThan(0.2);
    const hit = collisionSound('hit', 20, 5);
    expect(hit.impact).toBeGreaterThan(0.2);
    expect(hit.crash).toBe(0);
    const lightCrash = collisionSound('crash', 40, 0);
    const bigCrash = collisionSound('crash', 150, 30);
    expect(bigCrash.impact).toBeGreaterThanOrEqual(lightCrash.impact);
    expect(bigCrash.crash).toBeGreaterThanOrEqual(lightCrash.crash);
    expect(bigCrash.crash).toBeLessThanOrEqual(1);
    expect(bigCrash.impact).toBeLessThanOrEqual(1);
    expect(bigCrash.impact).toBeGreaterThan(hit.impact);
    expect(bigCrash.scrape).toBeGreaterThan(0);
    // Klasifikasi batas tidak pernah melewati 0..1.
    for (const k of ['scrape', 'hit', 'crash'] as const) {
      const m = collisionSound(k, -10, 999);
      expect(m.impact).toBeGreaterThanOrEqual(0);
      expect(m.impact).toBeLessThanOrEqual(1);
      expect(m.crash).toBeGreaterThanOrEqual(0);
      expect(m.crash).toBeLessThanOrEqual(1);
      expect(m.scrape).toBeGreaterThanOrEqual(0);
      expect(m.scrape).toBeLessThanOrEqual(1);
    }
  });

  it('volumeGain: 0 di nol, monoton, puncak ~1 pada volume 1', () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(0.5)).toBeGreaterThan(0);
    expect(volumeGain(0.8)).toBeGreaterThan(volumeGain(0.5));
    expect(volumeGain(1)).toBeCloseTo(1.05, 9);
    expect(volumeGain(5)).toBeCloseTo(1.05, 9);
  });

  it('shiftPopAmount: letupan knalpot hanya saat naik gigi di RPM tinggi', () => {
    expect(shiftPopAmount(false, 7800)).toBe(0);
    expect(shiftPopAmount(true, SHIFT_POP_RPM - 500)).toBe(0);
    expect(shiftPopAmount(true, SHIFT_POP_RPM)).toBe(0);
    const mid = shiftPopAmount(true, (SHIFT_POP_RPM + AUDIO_RPM_REDLINE) / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(shiftPopAmount(true, AUDIO_RPM_REDLINE)).toBeCloseTo(1, 9);
    expect(shiftPopAmount(true, 99999)).toBeCloseTo(1, 9);
  });
});
