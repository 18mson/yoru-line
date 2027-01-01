import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import {
  SECTOR_DENSITY,
  TRAFFIC_CONFIG,
  TrafficDirector,
  scaleSectorDensity,
  type DirectorPhase,
  type TrafficSector,
} from './director';
import {
  PASSAGE_GAP_MARGIN,
  TRAFFIC_VISIBLE_BACK,
  TRAFFIC_VISIBLE_FRONT,
  TRAFFIC_ZONE,
  TrafficManager,
  hasThreeLaneWall,
  laneCenterD,
  packTrafficCars,
} from './traffic';

const [PLAYER_W, , PLAYER_L] = MANIFEST['car.player'].size;
const SECTORS: readonly TrafficSector[] = ['kota', 'terowongan', 'teluk', 'distrik-lama'];
const SPEEDS_KMH = [80, 130, 250] as const;

function assertNoOverlap(tm: TrafficManager): void {
  for (let i = 0; i < tm.cars.length; i++) {
    for (let j = i + 1; j < tm.cars.length; j++) {
      const a = tm.cars[i];
      const b = tm.cars[j];
      if (Math.abs(a.d - b.d) < a.halfW + b.halfW - 0.05) {
        const gapS = Math.abs(a.s - b.s) - (a.halfL + b.halfL);
        expect(gapS).toBeGreaterThan(0.5);
      }
    }
  }
}

function assertNoWallAndNoOverlap(tm: TrafficManager): void {
  assertNoOverlap(tm);
  expect(hasThreeLaneWall(tm.cars, 1)).toBe(false);
  expect(hasThreeLaneWall(tm.cars, -1)).toBe(false);
}

function sectorCycle(block: number): (s: number) => TrafficSector {
  return (s) => SECTORS[Math.floor(Math.max(0, s) / block) % SECTORS.length];
}

function sameLaneCars(tm: TrafficManager, lane: 0 | 1 | 2) {
  const d = laneCenterD(1, lane);
  return tm.cars
    .filter((c) => c.dir === 1 && !c.wrecked && Math.abs(c.d - d) < TRAFFIC_CONFIG.laneCorridorM)
    .sort((a, b) => a.s - b.s);
}

describe('TrafficDirector (reset jarak jalan)', () => {
  it('semua angka aturan berada di satu objek config', () => {
    expect(TRAFFIC_CONFIG.sectorDensity).toEqual({
      kota: 1.0,
      'distrik-lama': 0.9,
      terowongan: 0.85,
      teluk: 0.75,
    });
    expect(TRAFFIC_CONFIG.spacingM.platoon).toEqual({ min: 25, max: 45 });
    expect(TRAFFIC_CONFIG.spacingM.gap).toEqual({ min: 70, max: 110 });
    expect(TRAFFIC_CONFIG.aheadWindowM).toBe(250);
    expect(TRAFFIC_CONFIG.minSameAhead).toBe(3);
    expect(TRAFFIC_CONFIG.maxSameDir).toBe(36);
    expect(TRAFFIC_CONFIG.defaultSameDir).toBeLessThanOrEqual(TRAFFIC_CONFIG.maxSameDir);
  });

  it('fase platoon/gap berganti berdasarkan jarak s, deterministik per seed', () => {
    const a = new TrafficDirector(2026);
    const b = new TrafficDirector(2026);
    const other = new TrafficDirector(99);

    const origin = TRAFFIC_CONFIG.phaseOriginS;
    const segA = a.segmentAtS(origin);
    const segB = b.segmentAtS(origin);
    expect(segA.phase).toBe('platoon');
    expect(segB).toEqual(segA);

    const phases: DirectorPhase[] = [];
    const lengths: Array<{ phase: DirectorPhase; len: number }> = [];
    let prev = a.phaseAtS(origin);
    let start = origin;
    let different = false;
    for (let s = origin; s <= origin + 8000; s += 1) {
      const p = a.phaseAtS(s);
      expect(p).toBe(b.phaseAtS(s));
      if (a.spacingAtS(s) !== b.spacingAtS(s)) expect(a.spacingAtS(s)).toEqual(b.spacingAtS(s));
      if (p !== prev) {
        lengths.push({ phase: prev, len: s - start });
        phases.push(prev);
        prev = p;
        start = s;
      }
      if (p !== other.phaseAtS(s)) different = true;
      expect(a.spacingAtS(s)).toEqual(TRAFFIC_CONFIG.spacingM[p]);
    }
    expect(phases.length).toBeGreaterThan(10);
    expect(phases[0]).toBe('platoon');
    for (let i = 0; i < phases.length; i++) {
      expect(phases[i]).toBe(i % 2 === 0 ? 'platoon' : 'gap');
      const range = TRAFFIC_CONFIG.phaseLengthM[phases[i]];
      expect(lengths[i].len).toBeGreaterThanOrEqual(range.min - 1);
      expect(lengths[i].len).toBeLessThanOrEqual(range.max + 1);
    }
    expect(different).toBe(true);
    // Fase hanya fungsi posisi s: query berulang/acak tidak mengubah hasil.
    expect(a.phaseAtS(origin + 1234.5)).toBe(b.phaseAtS(origin + 1234.5));
    expect(new TrafficDirector(2026).phaseAtS(origin + 1234.5)).toBe(a.phaseAtS(origin + 1234.5));
  });

  it('kepadatan berbeda per sektor dan kota paling padat', () => {
    const defaults = SECTORS.map((sector) => scaleSectorDensity(36, 4, sector));
    expect(defaults.map((r) => r.same)).toEqual([36, 31, 27, 32]);
    const keys = new Set(SECTORS.map((s) => `${SECTOR_DENSITY[s].same}/${SECTOR_DENSITY[s].opp}`));
    expect(keys.size).toBe(4);
    expect(SECTOR_DENSITY.kota.same).toBe(1);
    expect(SECTOR_DENSITY['distrik-lama'].same).toBe(0.9);
    expect(SECTOR_DENSITY.terowongan.same).toBe(0.85);
    expect(SECTOR_DENSITY.teluk.same).toBe(0.75);
    for (let i = 1; i < SECTORS.length; i++) {
      expect(SECTOR_DENSITY[SECTORS[i]].same).toBeLessThanOrEqual(SECTOR_DENSITY[SECTORS[0]].same);
    }
    for (const sector of SECTORS) {
      const expected = scaleSectorDensity(36, 4, sector);
      const tm = new TrafficManager({
        seed: 7, sameDirCount: 36, oppDirCount: 4, sectorAt: () => sector,
      }, 40);
      expect(tm.cars.filter((c) => c.dir === 1).length).toBe(expected.same);
      expect(tm.cars.filter((c) => c.dir === -1).length).toBe(expected.opp);
      assertNoWallAndNoOverlap(tm);
    }
  });

  it('jarak antar-mobil searah per lajur mengikuti fase (platoon 25-45, gap 70-110), gap tetap berisi', () => {
    for (const seed of [2026, 17, 555]) {
      const tm = new TrafficManager({ seed, sameDirCount: 36, oppDirCount: 4 }, 40);
      let gapPairs = 0;
      let platoonPairs = 0;
      for (const lane of [0, 1, 2] as const) {
        const cars = sameLaneCars(tm, lane);
        for (let i = 1; i < cars.length; i++) {
          const prev = cars[i - 1];
          const cur = cars[i];
          const gap = cur.s - cur.halfL - (prev.s + prev.halfL);
          const range = tm.director.spacingAtS(prev.s);
          expect(gap).toBeGreaterThanOrEqual(range.min - 1e-6);
          expect(gap).toBeLessThanOrEqual(range.max + 1e-6);
          if (tm.director.phaseAtS(prev.s) === 'gap') gapPairs++;
          else platoonPairs++;
        }
      }
      expect(gapPairs).toBeGreaterThan(0);
      expect(platoonPairs).toBeGreaterThan(0);
      // Sektor kosong (gap) tidak pernah tanpa mobil: tiap segmen gap di koridor awal berisi mobil.
      const minS = 40 + TRAFFIC_CONFIG.initialStartAheadM;
      const maxS = 40 + TRAFFIC_ZONE.frontDespawn - 15;
      for (let s = minS; s < maxS; s += 50) {
        const seg = tm.director.segmentAtS(s);
        if (seg.phase !== 'gap') continue;
        const overlapLo = Math.max(minS, seg.startS);
        const overlapHi = Math.min(maxS, seg.endS);
        if (overlapHi - overlapLo < 110) continue;
        const inSeg = tm.cars.filter((c) =>
          c.dir === 1 && c.s >= Math.max(minS, seg.startS) && c.s <= Math.min(maxS, seg.endS));
        expect(inSeg.length).toBeGreaterThan(0);
      }
    }
  });

  it('minimal 3 mobil searah dalam 250 m di depan pemain sepanjang perjalanan (80/130/250 km/j)', () => {
    for (const kmh of SPEEDS_KMH) {
      for (const seed of [2026, 17]) {
        const tm = new TrafficManager({
          seed, sameDirCount: 36, oppDirCount: 4, sectorAt: sectorCycle(750),
        }, 40);
        const playerV = kmh / 3.6;
        const playerD = laneCenterD(1, 1);
        let playerS = 40;
        let minAhead = Infinity;
        for (let step = 0; step < 1200; step++) {
          playerS += playerV * 0.05;
          tm.update(0.05, playerS, playerD, playerV);
          const ahead = tm.aheadSameCount(playerS);
          minAhead = Math.min(minAhead, ahead);
          expect(ahead).toBeGreaterThanOrEqual(TRAFFIC_CONFIG.minSameAhead);
          expect(tm.cars.filter((c) => c.dir === 1).length).toBeLessThanOrEqual(TRAFFIC_CONFIG.maxSameDir);
          if (step % 20 === 0) assertNoWallAndNoOverlap(tm);
        }
        expect(minAhead).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('pool searah dibatasi maksimal 36 walau diminta lebih', () => {
    const tm = new TrafficManager({ seed: 3, sameDirCount: 100, oppDirCount: 100 }, 40);
    expect(tm.sameDirCount).toBe(36);
    expect(tm.oppDirCount).toBe(16);
    expect(tm.cars.filter((c) => c.dir === 1).length).toBeLessThanOrEqual(36);
    tm.setDensity(80, 80, 40);
    expect(tm.sameDirCount).toBe(36);
    expect(tm.oppDirCount).toBe(16);
    expect(new TrafficManager({ seed: 3 }, 40).sameDirCount).toBe(36);
  });

  it('tidak pernah membentuk tembok 3 lajur dan NPC tidak saling tumpang tindih', () => {
    for (const seed of [2026, 17, 555]) {
      const tm = new TrafficManager({
        seed, sameDirCount: 36, oppDirCount: 4, sectorAt: sectorCycle(750),
      }, 40);
      let playerS = 40;
      const playerV = 150 / 3.6;
      for (let step = 0; step < 1200; step++) {
        playerS += playerV * 0.05;
        tm.update(0.05, playerS, laneCenterD(1, 1), playerV);
        assertNoWallAndNoOverlap(tm);
      }
      expect(tm.cars.length).toBeGreaterThan(0);
    }
  });

  it('spawn dan despawn hanya terjadi di luar rentang terlihat pemain', () => {
    expect(TRAFFIC_ZONE.frontSpawnMin).toBeGreaterThan(TRAFFIC_VISIBLE_FRONT);
    expect(TRAFFIC_ZONE.backSpawnMax).toBeLessThan(TRAFFIC_VISIBLE_BACK);
    expect(TRAFFIC_ZONE.frontDespawn).toBeGreaterThanOrEqual(TRAFFIC_ZONE.frontSpawnMax);
    expect(TRAFFIC_ZONE.backDespawn).toBeLessThanOrEqual(TRAFFIC_ZONE.backSpawnMin);
    // Zona spawn depan harus melewati batas fog terjauh (480 m) + margin.
    expect(TRAFFIC_ZONE.frontSpawnMin - TRAFFIC_VISIBLE_FRONT).toBeGreaterThanOrEqual(20);

    const tm = new TrafficManager({
      seed: 31, sameDirCount: 36, oppDirCount: 4, sectorAt: sectorCycle(500),
    }, 40);
    let playerS = 40;
    const playerV = 130 / 3.6;
    const playerD = laneCenterD(1, 1);
    const prev = new Map<number, number>();
    for (const c of tm.cars) prev.set(c.id, c.s - playerS);
    let spawns = 0;
    let despawns = 0;
    for (let step = 0; step < 2400; step++) {
      playerS += playerV * 0.05;
      tm.update(0.05, playerS, playerD, playerV);
      const now = new Map<number, number>();
      for (const c of tm.cars) now.set(c.id, c.s - playerS);
      for (const [id, rel] of now) {
        if (prev.has(id)) continue;
        spawns++;
        expect(rel <= TRAFFIC_VISIBLE_BACK || rel >= TRAFFIC_VISIBLE_FRONT).toBe(true);
      }
      for (const [id, rel] of prev) {
        if (now.has(id)) continue;
        despawns++;
        expect(rel <= TRAFFIC_VISIBLE_BACK || rel >= TRAFFIC_VISIBLE_FRONT).toBe(true);
      }
      prev.clear();
      for (const [id, rel] of now) prev.set(id, rel);
      if (step % 4 === 0) assertNoWallAndNoOverlap(tm);
    }
    expect(spawns).toBeGreaterThan(0);
    expect(despawns).toBeGreaterThan(0);
  });

  it('fase saat ini mengikuti posisi pemain sepanjang jalan, termasuk saat gap tetap ada mobil', () => {
    const tm = new TrafficManager({ seed: 2026, sameDirCount: 36, oppDirCount: 4 }, 40);
    const playerD = laneCenterD(1, 1);
    let playerS = 40;
    let sawGap = false;
    let sawPlatoon = false;
    for (let step = 0; step < 900; step++) {
      const phase = tm.currentPhase(playerS);
      expect(phase).toBe(tm.director.phaseAtS(playerS));
      if (phase === 'gap') {
        sawGap = true;
        expect(tm.aheadSameCount(playerS)).toBeGreaterThanOrEqual(TRAFFIC_CONFIG.minSameAhead);
      } else {
        sawPlatoon = true;
      }
      playerS += (130 / 3.6) * 0.05;
      tm.update(0.05, playerS, playerD, 130 / 3.6);
    }
    expect(sawGap).toBe(true);
    expect(sawPlatoon).toBe(true);
  });

  it('hasil simulasi deterministik untuk seed yang sama', () => {
    const run = (seed: number): number[][] => {
      const tm = new TrafficManager({
        seed, sameDirCount: 36, oppDirCount: 4, sectorAt: sectorCycle(750),
      }, 40);
      let playerS = 40;
      const playerV = 120 / 3.6;
      const out: number[][] = [];
      for (let step = 0; step < 450; step++) {
        playerS += playerV * 0.05;
        tm.update(0.05, playerS, laneCenterD(1, 1), playerV);
        if (step % 150 === 0) out.push(Array.from(packTrafficCars(tm.cars)));
      }
      out.push(Array.from(packTrafficCars(tm.cars)));
      return out;
    };
    expect(run(1234)).toEqual(run(1234));
    expect(run(1234)).not.toEqual(run(4321));
  });

  it('konstanta pendukung jalur aman konsisten', () => {
    expect(PASSAGE_GAP_MARGIN).toBeGreaterThan(0);
    expect(PLAYER_W).toBeGreaterThan(0);
    expect(PLAYER_L).toBeGreaterThan(0);
  });
});
