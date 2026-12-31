import { describe, expect, it } from 'vitest';
import { MANIFEST } from '../assets/manifest.data';
import { DEFAULT_SPEC, DEFAULT_TUNING, createState, stepCar } from '../physics/car';
import {
  HIGHWAY, OUTER_BARRIER_X, SLICE_START, carCornerXs, collideSlice500, emptyWallContact, leftLaneCenterX, rightLaneCenterX,
} from './slice500';

const DT = 1 / 240;
const RAD = Math.PI / 180;
const EPS = 1e-6;

function assertCornersInside(x: number, psi: number): void {
  for (const cx of carCornerXs(x, psi)) {
    expect(cx).toBeGreaterThanOrEqual(HIGHWAY.medianHalfW - EPS);
    expect(cx).toBeLessThanOrEqual(OUTER_BARRIER_X + EPS);
  }
}

describe('road/slice500', () => {
  it('posisi awal berada di jalur kiri (X > 0) dan simetris dengan arah seberang', () => {
    expect(SLICE_START.x).toBeGreaterThan(HIGHWAY.medianHalfW);
    expect(SLICE_START.x).toBeLessThan(OUTER_BARRIER_X);
    expect(rightLaneCenterX(1)).toBeCloseTo(-leftLaneCenterX(1), 6);
  });

  for (const wall of ['median', 'guardrail'] as const) {
    for (const kmh of [30, 200]) {
      for (const deg of [5, 15, 30, 45, 60, 75, 90]) {
        it(`tabrakan ${wall} sudut ${deg}° pada ${kmh} km/jam: 4 sudut tetap di dalam batas`, () => {
          const psi0 = (wall === 'median' ? -deg : deg) * RAD;
          const x0 = wall === 'median' ? 3.2 : OUTER_BARRIER_X - 3.0;
          const S = createState(x0, 50, psi0);
          S.u = kmh / 3.6;
          S.gear = kmh >= 120 ? 6 : 2;
          const steer = wall === 'median' ? -0.3 : 0.3;

          for (let i = 0; i < 240 * 2.5; i++) {
            stepCar(S, DT, { thr: 0.5, brk: 0, steer, hand: 0 }, DEFAULT_TUNING, DEFAULT_SPEC);
            collideSlice500(S);
            expect(Number.isFinite(S.x + S.z + S.psi + S.u + S.v + S.r)).toBe(true);
            assertCornersInside(S.x, S.psi);
          }

          // Untuk sudut menyerong 15–45°, impuls titik kontak memutar mobil mendekati sejajar dinding
          if (deg >= 15 && deg <= 45) {
            expect(Math.abs(Math.sin(S.psi))).toBeLessThan(Math.abs(Math.sin(psi0)));
          }
        });
      }
    }
  }

  it('collideSlice500 mengisi out-param kontak tembok (normal ke dalam, impact & geser)', () => {
    const contact = emptyWallContact();
    const halfL = MANIFEST['car.player'].size[2] * 0.5;
    const S = createState(OUTER_BARRIER_X - halfL + 0.05, 50, Math.PI / 2);
    S.u = 20;
    collideSlice500(S, DEFAULT_SPEC, contact);
    expect(contact.hit).toBe(true);
    expect(contact.nx).toBeCloseTo(-1, 6);
    expect(contact.nz).toBeCloseTo(0, 6);
    expect(contact.impactKmh).toBeCloseTo(72, 3);
    expect(contact.slideKmh).toBeGreaterThanOrEqual(0);
    expect(contact.x).toBeCloseTo(OUTER_BARRIER_X + 0.05, 3);
    expect(Number.isFinite(contact.z)).toBe(true);

    // Tanpa kontak, out-param di-reset (tidak membawa sisa langkah sebelumnya).
    const clear = createState(6.325, 50, 0);
    collideSlice500(clear, DEFAULT_SPEC, contact);
    expect(contact.hit).toBe(false);
    expect(contact.impactKmh).toBe(0);
  });

  it('mundur dan berputar di dekat median & guardrail tidak menembus batas', () => {
    for (const wall of ['median', 'guardrail'] as const) {
      const S = createState(wall === 'median' ? 2.5 : OUTER_BARRIER_X - 2.5, 50, 0.25);
      S.gear = -1;
      for (let i = 0; i < 240 * 4; i++) {
        const steer = wall === 'median' ? 1 : -1;
        stepCar(S, DT, { thr: 0.8, brk: 0, steer, hand: 0 }, DEFAULT_TUNING, DEFAULT_SPEC);
        collideSlice500(S);
        expect(Number.isFinite(S.x + S.z + S.psi)).toBe(true);
        assertCornersInside(S.x, S.psi);
      }
    }
  });
});
