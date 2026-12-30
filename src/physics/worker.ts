import { Simulation } from './sim';
import { SLICE_START, collideSlice500 } from '../road/slice500';
import { RoadSpline, collideSpline } from '../road/spline';
import type { FromWorker, ToWorker } from './protocol';

const ORIGIN_THRESHOLD = 2000;
let roadEnabled = false;
let startS = 0;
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

function resetToRoadStart(): void {
  spline = new RoadSpline({ seed: spline.seed, straightOnly: spline.straightOnly, initialChunks: 8 });
  if (!roadEnabled || startS <= 0) {
    hintS = SLICE_START.z;
    sim.setStart(SLICE_START);
    sim.reset(0, 0);
    return;
  }
  const spawnS = startS + SLICE_START.z;
  while (spawnS + 750 > spline.totalLength) spline.appendChunk();
  const sp = spline.sampleAt(spawnS);
  const ox = Math.round(sp.x);
  const oz = Math.round(sp.z);
  spline.shiftOrigin(ox, oz);
  const spLocal = spline.sampleAt(spawnS);
  sim.setStart({
    x: spLocal.x + SLICE_START.x * spLocal.nx,
    z: spLocal.z + SLICE_START.x * spLocal.nz,
    psi: spLocal.yaw,
  });
  sim.reset(ox, oz);
  hintS = spawnS;
}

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
  else if (m.type === 'reset') resetToRoadStart();
  else if (m.type === 'road') {
    spline = new RoadSpline({ seed: m.seed, straightOnly: m.straightOnly, initialChunks: 8 });
    roadEnabled = m.enabled;
    startS = Math.max(0, m.startS ?? 0);
    resetToRoadStart();
  }
};

// Jam sendiri di worker: fisika tetap jalan walau thread utama sibuk merender.
setInterval(() => {
  const now = performance.now();
  sim.advance((now - last) / 1000);
  last = now;
  if (roadEnabled && Math.hypot(sim.state.x, sim.state.z) > ORIGIN_THRESHOLD) {
    const dx = Math.round(sim.state.x);
    const dz = Math.round(sim.state.z);
    sim.shiftOrigin(dx, dz);
    spline.shiftOrigin(dx, dz);
  }
  const data = sim.snapshot(performance.timeOrigin + now);
  const msg: FromWorker = { type: 'snapshot', data, steps: sim.steps };
  ctx.postMessage(msg, [data.buffer]);
}, 4);
