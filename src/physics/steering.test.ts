import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPEC, DEFAULT_TUNING, createState, stepCar, type CarState, type Input,
} from './car';
import { PHYSICS_DT, SNAP, Simulation, poseAt } from './sim';

/**
 * Regresi: "mobil bergetar saat setir mentok".
 * Penyebab terukur: snapshot worker basi dengan umur berubah-ubah (1-5 ms) yang dipakai apa adanya
 * oleh render, bukan physics. Test ini menjaga (1) jalur render tidak menambah getaran, dan
 * (2) physics tidak punya getaran sampel-ke-sampel yang terlihat di bodi.
 */

const DEG = 180 / Math.PI;
const SPEEDS = [30, 60, 120, 200];
const MODES = ['gas', 'lepas', 'rem'] as const;
type Mode = (typeof MODES)[number];

const inputFor = (mode: Mode): Input => ({ thr: mode === 'gas' ? 1 : 0, brk: mode === 'rem' ? 1 : 0, steer: 1, hand: 0 });

function startAt(kmh: number): CarState {
  const S = createState();
  const v = kmh / 3.6;
  S.u = v;
  for (const g of [1, 2, 3, 4, 5, 6]) {
    S.gear = g;
    if ((v / DEFAULT_SPEC.wheelRadius) * DEFAULT_SPEC.gears[g] * DEFAULT_SPEC.finalDrive * 9.549 < 5500) break;
  }
  S.w = [v, v, v, v].map((x) => x / DEFAULT_SPEC.wheelRadius) as CarState['w'];
  return S;
}

const rms = (x: number[]) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);
function ma(x: number[], win: number): number[] {
  const out: number[] = []; const q: number[] = []; let sum = 0;
  for (const v of x) { q.push(v); sum += v; if (q.length > win) sum -= q.shift()!; out.push(sum / q.length); }
  return out;
}
/** Komponen cepat: sinyal dikurangi rata-rata 6 sampel (240 Hz), yaitu getaran di atas sekitar 25 Hz. */
const fast = (x: number[]) => { const m = ma(x, 6); return x.map((v, i) => v - m[i]); };
const d2rms = (x: number[], dt: number) => {
  const o: number[] = [];
  for (let i = 2; i < x.length; i++) o.push((x[i] - 2 * x[i - 1] + x[i - 2]) / (dt * dt));
  return rms(o);
};
function flipFraction(x: number[]): number {
  let c = 0, n = 0;
  for (let i = 2; i < x.length; i++) {
    const a = x[i - 1] - x[i - 2], b = x[i] - x[i - 1];
    if (Math.abs(a) > 1e-12 && Math.abs(b) > 1e-12) { n++; if (a * b < 0) c++; }
  }
  return n ? c / n : 0;
}

describe('physics: tidak ada getaran terlihat saat full steer', () => {
  for (const kmh of SPEEDS) {
    for (const mode of MODES) {
      it(`${kmh} km/jam, ${mode}`, () => {
        const S = startAt(kmh);
        const inp = inputFor(mode);
        const yaw: number[] = [], roll: number[] = [], pitch: number[] = [];
        for (let i = 0; i < 6 * 240; i++) {
          stepCar(S, PHYSICS_DT, inp, DEFAULT_TUNING, DEFAULT_SPEC);
          expect([S.u, S.v, S.r, S.x, S.z].every(Number.isFinite)).toBe(true);
          if (i >= 90) {
            if (S.u <= 8) break; // ukur hanya segmen menerus; berhenti saat melambat atau berputar balik
            yaw.push(S.r * DEG);
            roll.push(S.roll * 5);   // mrad pada bodi di render (roll * 0,005)
            pitch.push(S.pitch * 4); // mrad pada bodi di render (pitch * 0,004)
          }
        }
        if (yaw.length < 100) return; // berhenti sebelum 8 m/s: tak ada yang diukur
        // amplitudo getaran cepat harus di bawah ambang terlihat
        expect(rms(fast(yaw))).toBeLessThan(1);     // derajat per detik
        expect(rms(fast(roll))).toBeLessThan(1);    // mrad = 0,06 derajat
        expect(rms(fast(pitch))).toBeLessThan(1);
        // tanpa rem, tidak boleh ada pola bolak-balik tiap sampel pada yaw rate
        if (mode !== 'rem') expect(flipFraction(yaw)).toBeLessThan(0.02);
      });
    }
  }
});

describe('jalur render: snapshot worker', () => {
  /** Model waktu worker: post tiap ~4 ms (jitter deterministik), tiba 1-2 ms kemudian; render 60 Hz. */
  function renderJitter(kmh: number, mode: Mode, extrapolate: boolean) {
    const pos = { x: 0, z: 0, psi: 0 };
    const sim = new Simulation(pos, () => {});
    const ref = new Simulation(pos, () => {});
    sim.state = startAt(kmh); ref.state = startAt(kmh);
    sim.input = ref.input = inputFor(mode);

    // riwayat acuan per langkah 240 Hz
    const hx: number[] = [], hz: number[] = [], hp: number[] = [];
    for (let i = 0; i < 6 * 240; i++) { ref.advance(PHYSICS_DT); hx.push(ref.state.x); hz.push(ref.state.z); hp.push(ref.state.psi); }
    const at = (a: number[], t: number) => {
      const f = t / PHYSICS_DT, i = Math.min(a.length - 2, Math.max(0, Math.floor(f)));
      return a[i] + (a[i + 1] - a[i]) * (f - i);
    };

    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const posts: { arrive: number; snap: Float64Array }[] = [];
    let t = 0;
    while (t < 6) {
      const step = 0.004 + (rnd() - 0.5) * 0.001;
      t += step;
      sim.advance(step);
      posts.push({ arrive: t + 0.001 + rnd() * 0.001, snap: sim.snapshot(t * 1000) });
    }

    const FR = 1 / 60;
    const heading: number[] = [], ahead: number[] = [], idealHeading: number[] = [], idealAhead: number[] = [];
    for (let f = 1.5; f < 5.9; f += FR) {
      const last = [...posts].reverse().find((p) => p.arrive <= f)!;
      // snapshot memberi pose; tanpa ekstrapolasi dipakai apa adanya (perilaku lama)
      const p = extrapolate
        ? poseAt(last.snap, f * 1000)
        : { x: last.snap[SNAP.x], z: last.snap[SNAP.z], psi: last.snap[SNAP.psi] };
      heading.push(p.psi * DEG); ahead.push(Math.hypot(p.x, p.z));
      // acuan: pose seharusnya pada waktu render yang sama, dikurangi satu langkah (cap waktu snapshot)
      const tt = f - PHYSICS_DT;
      idealHeading.push(at(hp, tt) * DEG); idealAhead.push(Math.hypot(at(hx, tt), at(hz, tt)));
    }
    return {
      heading: d2rms(heading, FR), ahead: d2rms(ahead, FR),
      idealHeading: d2rms(idealHeading, FR), idealAhead: d2rms(idealAhead, FR),
    };
  }

  for (const kmh of SPEEDS) {
    for (const mode of ['gas', 'lepas'] as const) {
      it(`ekstrapolasi menghilangkan jitter: ${kmh} km/jam, ${mode}`, () => {
        const old = renderJitter(kmh, mode, false);
        const fixed = renderJitter(kmh, mode, true);
        console.log(`render ${kmh} ${mode}: yaw d2 lama ${old.heading.toFixed(0)} baru ${fixed.heading.toFixed(0)} acuan ${fixed.idealHeading.toFixed(0)} °/s² | posisi lama ${old.ahead.toFixed(0)} baru ${fixed.ahead.toFixed(0)} acuan ${fixed.idealAhead.toFixed(0)} m/s²`);
        // perilaku lama jauh lebih berisik daripada acuan; yang baru harus dekat acuan
        expect(fixed.heading).toBeLessThan(old.heading / 4);
        expect(fixed.ahead).toBeLessThan(old.ahead / 4);
        expect(fixed.heading).toBeLessThan(fixed.idealHeading * 1.5 + 5);
        expect(fixed.ahead).toBeLessThan(fixed.idealAhead * 1.5 + 2);
      });
    }
  }
});
