import { Simulation } from './sim';
import { SLICE_START, collideSlice500 } from '../road/slice500';
import { RoadSpline, collideSpline } from '../road/spline';
import type { FromWorker, ToWorker } from './protocol';

let roadEnabled = false;
let spline = new RoadSpline({ seed: 2026, straightOnly: false, initialChunks: 8 });
let hintS: number = SLICE_START.z;

const sim = new Simulation(SLICE_START, (S) => {
  if (!roadEnabled) {
    collideSlice500(S);
    return;
  }
  while (hintS + 750 > spline.totalLength) spline.appendChunk();
  hintS = collideSpline(S, spline, hintS);
});
let last = performance.now();

// tsconfig memakai lib DOM; tipe worker dipersempit di sini agar tidak bentrok.
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(m: FromWorker, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'input') sim.input = m.input;
  else if (m.type === 'tuning') sim.tuning = m.tuning;
  else if (m.type === 'shift') sim.shift(m.d);
  else if (m.type === 'reset') {
    hintS = SLICE_START.z;
    sim.reset();
  } else if (m.type === 'road') {
    if (m.seed !== spline.seed || m.straightOnly !== spline.straightOnly) {
      spline = new RoadSpline({ seed: m.seed, straightOnly: m.straightOnly, initialChunks: 8 });
    }
    roadEnabled = m.enabled;
    hintS = SLICE_START.z;
    sim.reset();
  }
};

// Jam sendiri di worker: fisika tetap jalan walau thread utama sibuk merender.
setInterval(() => {
  const now = performance.now();
  sim.advance((now - last) / 1000);
  last = now;
  const data = sim.snapshot(performance.timeOrigin + now);
  const msg: FromWorker = { type: 'snapshot', data, steps: sim.steps };
  ctx.postMessage(msg, [data.buffer]);
}, 4);
