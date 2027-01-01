import { describe, expect, it } from 'vitest';
import {
  DEBRIS_COUNT, DEBRIS_GRAVITY, DEBRIS_RESTITUTION, SMOKE_COUNT, debrisBurstCounts, debrisDensityForPreset,
  debrisKindAt, smokeDensityForPreset, smokeFadeAt, smokeSizeAt, stepDebrisPart, stepSmokePuff,
  type DebrisPart, type SmokePuff,
} from './debrisMath';

function makeDebris(over: Partial<DebrisPart> = {}): DebrisPart {
  return {
    x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, ground: 0, age: 0, life: 2,
    ax: 0, ay: 0, az: 0, avx: 0, avy: 0, avz: 0, ...over,
  };
}

function makeSmoke(over: Partial<SmokePuff> = {}): SmokePuff {
  return {
    x: 0, y: 0.2, z: 0, vx: 0, vy: 0, vz: 0, ground: 0, age: 0, life: 1,
    size0: 0.3, size1: 1.2, rot: 0, rotSpeed: 0, ...over,
  };
}

describe('debrisMath — Fase 6.4', () => {
  it('pool 40 pecahan terbagi rata 20 kaca / 20 plastik dan burst crash memakai seluruh pool', () => {
    const kinds = Array.from({ length: DEBRIS_COUNT }, (_, i) => debrisKindAt(i));
    expect(kinds.filter((k) => k === 'glass').length).toBe(20);
    expect(kinds.filter((k) => k === 'plastic').length).toBe(20);
    expect(SMOKE_COUNT).toBe(24);
    expect(debrisBurstCounts('crash', 120)).toEqual({ debris: DEBRIS_COUNT, smoke: SMOKE_COUNT });
  });

  it('hit berskala dengan impact, scrape hanya asap kecil, preset Low tanpa asap', () => {
    const small = debrisBurstCounts('hit', 10);
    const big = debrisBurstCounts('hit', 30);
    expect(big.debris).toBeGreaterThan(small.debris);
    expect(big.smoke).toBeGreaterThan(small.smoke);
    expect(debrisBurstCounts('scrape', 0).debris).toBe(0);
    expect(debrisBurstCounts('scrape', 0).smoke).toBe(1);
    expect(smokeDensityForPreset('low')).toBe(0);
    expect(smokeDensityForPreset('high')).toBe(1);
    expect(debrisDensityForPreset('low')).toBe(1);
  });

  it('serpihan jatuh karena gravitasi, memantul di aspal, lalu berhenti', () => {
    const p = makeDebris({ y: 2, vy: 0, vx: 2 });
    const vy0 = p.vy;
    stepDebrisPart(p, 0.05);
    expect(p.vy).toBeCloseTo(vy0 - DEBRIS_GRAVITY * 0.05, 6);
    expect(p.x).toBeGreaterThan(0);
    expect(p.age).toBeCloseTo(0.05, 6);

    p.y = 0.01;
    p.vy = -4;
    p.vx = 3;
    stepDebrisPart(p, 0.01);
    expect(p.y).toBeCloseTo(0.015, 9);
    expect(p.vy).toBeCloseTo((4 + DEBRIS_GRAVITY * 0.01) * DEBRIS_RESTITUTION, 5);
    expect(p.vx).toBeLessThan(3);
  });

  it('serpihan berputar mengikuti kecepatan sudut dan berhenti meluncur di tanah', () => {
    const p = makeDebris({ y: 0.015, vx: 4, vy: 0, vz: 1, avx: 5, avy: -2 });
    stepDebrisPart(p, 0.1);
    expect(p.ax).toBeGreaterThan(0);
    expect(p.ay).toBeLessThan(0);
    const vx1 = p.vx;
    for (let i = 0; i < 10; i++) stepDebrisPart(p, 0.1);
    expect(Math.abs(p.vx)).toBeLessThan(Math.abs(vx1));
    expect(Math.abs(p.vy)).toBeLessThan(1e-6);
  });

  it('asap naik, melambat karena hambat udara, memuai, lalu memudar sampai nol', () => {
    const p = makeSmoke({ y: 0.5, vy: 2, vx: 1 });
    stepSmokePuff(p, 0.1);
    expect(p.x).toBeGreaterThan(0);
    expect(p.x).toBeLessThan(0.1);
    expect(p.y).toBeGreaterThan(0.5);
    expect(p.vy).toBeLessThan(2);
    expect(p.age).toBeCloseTo(0.1, 6);

    p.age = 0;
    expect(smokeSizeAt(p)).toBeCloseTo(0.3, 6);
    expect(smokeFadeAt(p)).toBe(0);
    p.age = 0.4;
    const mid = smokeSizeAt(p);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(1.2);
    expect(smokeFadeAt(p)).toBeGreaterThan(0);
    p.age = p.life;
    expect(smokeSizeAt(p)).toBeCloseTo(1.2, 6);
    expect(smokeFadeAt(p)).toBeCloseTo(0, 6);
  });

  it('dt <= 0 tidak mengubah state', () => {
    const d = makeDebris({ y: 1 });
    stepDebrisPart(d, 0);
    expect(d.age).toBe(0);
    expect(d.y).toBe(1);
    const s = makeSmoke();
    stepSmokePuff(s, -1);
    expect(s.age).toBe(0);
  });
});
