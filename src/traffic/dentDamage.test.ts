import { describe, expect, it } from 'vitest';
import {
  DENT_FULL_KMH,
  DENT_MAX_DEPTH,
  DENT_MERGE_DIST,
  DENT_MIN_DEPTH,
  DENT_MIN_KMH,
  DENT_RADIUS,
  MAX_NPC_DENTS,
  addDent,
  dentDepthForImpact,
  dentDisplacement,
  dentFalloff,
  emptyDent,
  makeContactDent,
  writeDent,
  type Dent,
} from './dentDamage';

function makeDent(over: Partial<Dent> = {}): Dent {
  return {
    x: 0,
    y: 0.55,
    z: 1.5,
    nx: 0,
    ny: 0,
    nz: -1,
    radius: DENT_RADIUS,
    depth: 0.1,
    ...over,
  };
}

describe('dentDepthForImpact', () => {
  it('nol di bawah ambang dan negatif diperlakukan sebagai besaran', () => {
    expect(dentDepthForImpact(0)).toBe(0);
    expect(dentDepthForImpact(DENT_MIN_KMH - 0.01)).toBe(0);
    expect(dentDepthForImpact(-DENT_MIN_KMH * 2)).toBeGreaterThan(0);
  });

  it('bertambah monoton hingga batas maksimum', () => {
    const a = dentDepthForImpact(DENT_MIN_KMH);
    const b = dentDepthForImpact(30);
    const c = dentDepthForImpact(DENT_FULL_KMH);
    expect(a).toBeGreaterThanOrEqual(DENT_MIN_DEPTH);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(c).toBeCloseTo(DENT_MAX_DEPTH, 9);
    expect(dentDepthForImpact(300)).toBeCloseTo(DENT_MAX_DEPTH, 9);
  });
});

describe('makeContactDent', () => {
  it('null bila terlalu pelan atau arah nol', () => {
    expect(makeContactDent(0.8, 1.9, 0, -1, 0)).toBeNull();
    expect(makeContactDent(0.8, 1.9, 0, -1, DENT_MIN_KMH - 1)).toBeNull();
    expect(makeContactDent(0.8, 1.9, 0, 0, 40)).toBeNull();
  });

  it('menormalkan arah horizontal dan memakai tinggi/radius default', () => {
    const d = makeContactDent(0.7, 1.8, 3, -4, 40)!;
    expect(d).not.toBeNull();
    expect(d.x).toBe(0.7);
    expect(d.z).toBe(1.8);
    expect(d.nx).toBeCloseTo(0.6, 9);
    expect(d.ny).toBe(0);
    expect(d.nz).toBeCloseTo(-0.8, 9);
    expect(d.radius).toBe(DENT_RADIUS);
    expect(d.y).toBeGreaterThan(0);
    expect(d.depth).toBeCloseTo(dentDepthForImpact(40), 9);
  });

  it('menjaga radius minimum masuk akal', () => {
    const d = makeContactDent(0, 0, 1, 0, 30, 0.4, 0)!;
    expect(d!.radius).toBeGreaterThanOrEqual(0.1);
  });
});

describe('permukaan penyok', () => {
  it('falloff 1 di pusat, 0 di tepi/ luar, dan menurun secara monoton', () => {
    const d = makeDent({ radius: 0.5, depth: 0.1 });
    expect(dentFalloff(d, d.x, d.y, d.z)).toBeCloseTo(1, 9);
    expect(dentFalloff(d, d.x + 0.25, d.y, d.z)).toBeCloseTo(0.5, 9);
    expect(dentFalloff(d, d.x + 0.5, d.y, d.z)).toBe(0);
    expect(dentFalloff(d, d.x, d.y, d.z + 2)).toBe(0);
    expect(dentFalloff(d, d.x + 0.1, d.y, d.z)).toBeGreaterThan(dentFalloff(d, d.x + 0.2, d.y, d.z));
  });

  it('perpindahan mengikuti arah & kedalaman penyok di pusat', () => {
    const d = makeDent({ depth: 0.15, nx: 0.6, ny: 0, nz: -0.8 });
    const p = dentDisplacement(d, d.x, d.y, d.z);
    expect(p.x).toBeCloseTo(0.09, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(p.z).toBeCloseTo(-0.12, 9);
    const out = dentDisplacement(d, d.x + 5, d.y, d.z);
    expect(out.x).toBeCloseTo(0, 9);
    expect(out.y).toBeCloseTo(0, 9);
    expect(out.z).toBeCloseTo(0, 9);
  });
});

describe('addDent', () => {
  it('menambah penyok baru sampai batas maksimum', () => {
    const list: Dent[] = [];
    addDent(list, makeDent({ x: 0, z: 1.5 }), MAX_NPC_DENTS);
    addDent(list, makeDent({ x: 0.8, z: -1.5, nz: 1 }), MAX_NPC_DENTS);
    expect(list).toHaveLength(2);
    expect(list[1].x).toBe(0.8);
  });

  it('menggabungkan penyok berdekatan searah: titik rata-rata berbobot, dalam bertambah, radius maks', () => {
    const list: Dent[] = [makeDent({ x: 0, z: 1.5, depth: 0.05, radius: 0.5 })];
    const inc = makeDent({ x: 0.2, z: 1.5, depth: 0.1, radius: 0.7, nz: -1 });
    addDent(list, inc, MAX_NPC_DENTS);
    expect(list).toHaveLength(1);
    expect(list[0].x).toBeCloseTo((0 * 0.05 + 0.2 * 0.1) / 0.15, 9);
    expect(list[0].z).toBeCloseTo(1.5, 9);
    expect(list[0].depth).toBeCloseTo(0.05 + 0.1 * 0.6, 9);
    expect(list[0].radius).toBe(0.7);
  });

  it('tidak menggabungkan bila arah berlawanan atau terlalu jauh', () => {
    const list: Dent[] = [makeDent({ x: 0, z: 1.5, nx: 0, nz: -1 })];
    addDent(list, makeDent({ x: 0.1, z: 1.5, nx: 0, nz: 1 }), 4);
    addDent(list, makeDent({ x: DENT_MERGE_DIST + 0.1, z: 1.5 }), 4);
    expect(list).toHaveLength(3);
  });

  it('membatasi kedalaman hasil gabungan', () => {
    const list: Dent[] = [makeDent({ depth: DENT_MAX_DEPTH })];
    addDent(list, makeDent({ depth: DENT_MAX_DEPTH }), 4);
    expect(list[0].depth).toBe(DENT_MAX_DEPTH);
  });

  it('saat penuh mengganti penyok terdangkal hanya jika yang baru lebih dalam', () => {
    const list: Dent[] = [
      makeDent({ x: -1, z: 1, depth: 0.08 }),
      makeDent({ x: 1, z: -1, depth: 0.12, nz: 1 }),
    ];
    addDent(list, makeDent({ x: 0, z: 0, depth: 0.05 }), 2);
    expect(list.map((d) => d.x)).toEqual([-1, 1]);
    addDent(list, makeDent({ x: 0, z: 0, depth: 0.2 }), 2);
    expect(list).toHaveLength(2);
    expect(list[0].x).toBe(0);
    expect(list[0].depth).toBe(0.2);
  });

  it('mengabaikan kedalaman nol atau batas nol', () => {
    const list: Dent[] = [];
    addDent(list, makeDent({ depth: 0 }), 4);
    addDent(list, makeDent(), 0);
    expect(list).toHaveLength(0);
  });

  it('emptyDent & writeDent menyalin seluruh field tanpa alias', () => {
    const e = emptyDent();
    expect(e.depth).toBe(0);
    const src = makeDent({ x: 0.3, nx: 0.5, ny: 0, nz: -0.5 });
    writeDent(e, src);
    expect(e).toEqual(src);
    src.x = 9;
    expect(e.x).toBe(0.3);
  });
});
