import { describe, expect, it } from 'vitest';
import {
  SPARK_FRICTION,
  SPARK_GRAVITY,
  SPARK_RESTITUTION,
  contactTangent,
  stepSpark,
  type SparkBody,
} from './sparksMath';

function body(over: Partial<SparkBody> = {}): SparkBody {
  return { x: 0, y: 1, z: 0, vx: 3, vy: 2, vz: -1, ground: 0, age: 0, life: 1, ...over };
}

describe('render/sparksMath', () => {
  it('gravitasi mengurangi vy dan memajukan posisi', () => {
    const p = body();
    stepSpark(p, 0.1);
    expect(p.age).toBeCloseTo(0.1, 9);
    expect(p.vy).toBeCloseTo(2 - SPARK_GRAVITY * 0.1, 9);
    expect(p.x).toBeCloseTo(0.3, 9);
    expect(p.y).toBeGreaterThan(1);
    expect(p.z).toBeCloseTo(-0.1, 9);
  });

  it('memantul di aspal: kecepatan vertikal berbalik melemah dan geseran meredup', () => {
    const p = body({ y: 0.1, vy: -5, vx: 4, vz: -2, ground: 0.5 });
    stepSpark(p, 0.2);
    expect(p.y).toBeCloseTo(0.52, 9);
    expect(p.vy).toBeCloseTo((5 + SPARK_GRAVITY * 0.2) * SPARK_RESTITUTION, 9);
    expect(p.vx).toBeCloseTo(4 * SPARK_FRICTION, 9);
    expect(p.vz).toBeCloseTo(-2 * SPARK_FRICTION, 9);
  });

  it('tidak memantul saat bergerak naik atau dt nol', () => {
    const up = body({ y: 0.1, vy: 2, ground: 0 });
    stepSpark(up, 0.01);
    expect(up.vy).toBeGreaterThan(0);
    const before = body();
    stepSpark(before, 0);
    expect(before).toEqual(body());
  });

  it('tangen kontak tegak lurus normal satuan', () => {
    const t = contactTangent(0, 1);
    expect(t.tx).toBeCloseTo(-1, 9);
    expect(t.tz).toBeCloseTo(0, 9);
    const t2 = contactTangent(3, 4);
    expect(Math.hypot(t2.tx, t2.tz)).toBeCloseTo(1, 9);
    expect(t2.tx * 3 + t2.tz * 4).toBeCloseTo(0, 9);
    expect(contactTangent(0, 0)).toEqual({ tx: 1, tz: 0 });
  });
});
