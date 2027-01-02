import { describe, expect, it } from 'vitest';
import { MAX_CATCHUP, MAX_EXTRAPOLATE, PHYSICS_DT, SNAP, SNAPSHOT_LENGTH, Simulation, poseAt } from './sim';
import { STATE_LENGTH, createState, packState, unpackState } from './car';

const mk = () => new Simulation({ x: 0, z: 0, psi: 0 }, () => {});

describe('Simulation', () => {
  it('langkah tetap: jumlah langkah mengikuti waktu, sisanya diakumulasi', () => {
    const s = mk();
    expect(s.advance(PHYSICS_DT * 2.5)).toBe(2);
    expect(s.advance(PHYSICS_DT * 0.6)).toBe(1); // 0.5 + 0.6 = 1.1 langkah
  });

  it('waktu besar dibatasi MAX_CATCHUP', () => {
    const s = mk();
    expect(s.advance(10)).toBe(Math.floor(MAX_CATCHUP / PHYSICS_DT));
  });

  it('waktu negatif atau nol tidak menjalankan langkah', () => {
    const s = mk();
    expect(s.advance(-1)).toBe(0);
    expect(s.advance(0)).toBe(0);
  });

  it('deterministik: pola potongan waktu berbeda, jumlah langkah sama, hasil sama', () => {
    const a = mk(), b = mk();
    a.input = b.input = { thr: 1, brk: 0, steer: 0.2, hand: 0 };
    for (let i = 0; i < 60; i++) a.advance(PHYSICS_DT);
    for (let i = 0; i < 5; i++) b.advance(PHYSICS_DT * 12);
    expect(a.steps).toBe(60);
    expect(b.steps).toBe(60);
    expect(b.state.x).toBeCloseTo(a.state.x, 9);
    expect(b.state.psi).toBeCloseTo(a.state.psi, 9);
  });

  it('reset mengembalikan ke titik awal', () => {
    const s = mk();
    s.input = { thr: 1, brk: 0, steer: 0, hand: 0 };
    s.advance(0.05);
    expect(s.state.u).toBeGreaterThan(0);
    s.reset();
    expect(s.state.u).toBe(0);
    expect(s.state.gear).toBe(1);
  });

  it('snapshot: pack/unpack bolak-balik dan interpolasi di antara dua langkah', () => {
    const S = createState(1, 2, 0.3);
    S.u = 4; S.gear = 3; S.w = [1, 2, 3, 4]; S.slipRatio = -0.1;
    S.shiftTimer = 0.1; S.shiftDir = -1; S.shiftRamp = 0.4;
    const buf = new Float64Array(STATE_LENGTH);
    packState(S, buf);
    const T = createState();
    unpackState(buf, T);
    expect(T).toEqual(S);

    const s = mk();
    s.input = { thr: 1, brk: 0, steer: 0, hand: 0 };
    s.advance(PHYSICS_DT * 10 + PHYSICS_DT / 2);
    const snap = s.snapshot(1000);
    expect(snap).toHaveLength(SNAPSHOT_LENGTH);
    const px = snap[SNAP.z]; // z terinterpolasi
    expect(px).toBeLessThanOrEqual(s.state.z);
    expect(px).toBeGreaterThan(0);
  });

  it('poseAt: ekstrapolasi linear dari cap waktu, dibatasi MAX_EXTRAPOLATE, tidak mundur', () => {
    const s = mk();
    s.input = { thr: 1, brk: 0, steer: 0, hand: 0 };
    s.advance(0.05);
    const snap = s.snapshot(10_000);
    const t0 = snap[SNAP.timeMs];
    const p0 = poseAt(snap, t0);
    expect(p0.z).toBeCloseTo(snap[SNAP.z], 12);
    const p1 = poseAt(snap, t0 + 10);
    expect(p1.z - p0.z).toBeCloseTo(snap[SNAP.vz] * 0.01, 9);
    expect(poseAt(snap, t0 - 100).z).toBeCloseTo(snap[SNAP.z], 12);
    const far = poseAt(snap, t0 + 5000);
    expect(far.z - p0.z).toBeCloseTo(snap[SNAP.vz] * MAX_EXTRAPOLATE, 9);
  });
});
