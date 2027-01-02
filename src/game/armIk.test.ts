import { describe, expect, it } from 'vitest';
import { quatFromTo, rotateVec, solveArmIk, type Quat, type Vec3 } from './armIk';

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function simulate(sol: ReturnType<typeof solveArmIk>, shoulder: Vec3, elbow: Vec3, wrist: Vec3) {
  const armL = sub(elbow, shoulder);
  const foreL = sub(wrist, elbow);
  const newElbow = add(shoulder, rotateVec(sol.armDelta, armL));
  const newWrist = add(newElbow, rotateVec(sol.foreDelta, rotateVec(sol.armDelta, foreL)));
  return { newElbow, newWrist };
}

describe('IK dua tulang lengan', () => {
  it('mencapai target yang terjangkau dengan panjang tulang tetap dan siku di arah pole', () => {
    const S: Vec3 = [0.47, 0.69, -0.23];
    const E: Vec3 = [0.41, 0.63, -0.03];
    const W: Vec3 = [0.50, 0.66, 0.12];
    const target: Vec3 = [0.48, 0.60, 0.15];
    const pole: Vec3 = [0.45, -1, -0.25];
    const l1 = dist(S, E), l2 = dist(E, W);
    const sol = solveArmIk(S, E, W, target, pole);
    expect(sol.reachable).toBe(true);
    expect(dist(sol.wrist, target)).toBeLessThan(1e-9);
    expect(dist(S, sol.elbow)).toBeCloseTo(l1, 9);
    expect(dist(sol.elbow, sol.wrist)).toBeCloseTo(l2, 9);
    // Siku terdorong ke sisi pole (tegak lurus sumbu bahu→target).
    const axis = sub(target, S);
    const axisN = mul(axis, 1 / Math.hypot(...axis));
    const perp = sub(pole, mul(axisN, dot(pole, axisN)));
    expect(dot(sub(sol.elbow, S), perp)).toBeGreaterThan(0);
    // Simulasi penerapan delta rotasi dunia ke dua tulang cocok dengan solusi.
    const sim = simulate(sol, S, E, W);
    expect(dist(sim.newElbow, sol.elbow)).toBeLessThan(1e-9);
    expect(dist(sim.newWrist, target)).toBeLessThan(1e-9);
  });

  it('target terlalu jauh dijepit ke panjang maksimum lengan (tidak NaN, reachable=false)', () => {
    const S: Vec3 = [0, 0, 0];
    const E: Vec3 = [0.3, 0, 0];
    const W: Vec3 = [0.5, 0, 0];
    const sol = solveArmIk(S, E, W, [0, 0, 2], [0, -1, 0]);
    expect(sol.reachable).toBe(false);
    expect(dist(S, sol.wrist)).toBeCloseTo(0.5 - 1e-4, 6);
    expect(Number.isFinite(sol.wrist[2])).toBe(true);
    expect(dist(S, sol.elbow)).toBeCloseTo(0.3, 9);
    expect(dist(sol.elbow, sol.wrist)).toBeCloseTo(0.2, 9);
    const sim = simulate(sol, S, E, W);
    expect(dist(sim.newWrist, sol.wrist)).toBeLessThan(1e-9);
  });

  it('target terlalu dekat dijepit ke |L1 − L2| dan pole sejajar sumbu tetap aman', () => {
    const S: Vec3 = [0, 0, 0];
    const E: Vec3 = [0.3, 0, 0];
    const W: Vec3 = [0.5, 0, 0];
    const sol = solveArmIk(S, E, W, [0, 0, 0.02], [0, 0, 1]);
    expect(sol.reachable).toBe(false);
    expect(dist(S, sol.wrist)).toBeGreaterThanOrEqual(0.1);
    expect(dist(S, sol.wrist)).toBeLessThan(0.1002);
    for (const v of [sol.armDelta, sol.foreDelta, sol.elbow, sol.wrist]) {
      for (const c of v) expect(Number.isFinite(c)).toBe(true);
    }
  });

  it('sudah di target dengan siku benar → delta mendekati identitas', () => {
    const S: Vec3 = [0, 0, 0];
    const E: Vec3 = [0, -0.3, 0.2];
    const W: Vec3 = [0, -0.1, 0.4];
    const sol = solveArmIk(S, E, W, W, [0, -1, 0]);
    expect(sol.reachable).toBe(true);
    expect(dist(sol.elbow, E)).toBeLessThan(1e-9);
    expect(Math.abs(sol.armDelta[3])).toBeCloseTo(1, 9);
    expect(Math.abs(sol.foreDelta[3])).toBeCloseTo(1, 9);
  });

  it('quatFromTo merotasi vektor a ke b, termasuk arah berlawanan', () => {
    const cases: Array<[Vec3, Vec3]> = [
      [[1, 0, 0], [0, 1, 0]],
      [[0.3, -0.5, 0.8], [-0.6, 0.1, 0.4]],
      [[1, 0, 0], [-1, 0, 0]],
      [[0, 1, 0], [0, -1, 0]],
    ];
    for (const [a, b] of cases) {
      const q: Quat = quatFromTo(a, b);
      const len = Math.hypot(...q);
      expect(len).toBeCloseTo(1, 9);
      const ra = rotateVec(q, a);
      const la = Math.hypot(...a), lb = Math.hypot(...b);
      for (let i = 0; i < 3; i++) expect(ra[i]).toBeCloseTo((b[i] / lb) * la, 9);
    }
  });
});
