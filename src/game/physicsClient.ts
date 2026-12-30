import { createState, unpackState, type CarState, type Input, type Tuning } from '../physics/car';
import { SNAPSHOT_LENGTH, poseAt, type Pose } from '../physics/sim';
import type { FromWorker, ToWorker } from '../physics/protocol';

/** Sisi thread utama dari physics worker. `state` adalah snapshot terbaru. */
export class PhysicsClient {
  readonly state: CarState = createState();
  private snap: Float64Array = new Float64Array(SNAPSHOT_LENGTH);
  steps = 0;
  private worker = new Worker(new URL('../physics/worker.ts', import.meta.url), { type: 'module' });

  constructor() {
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const { data, steps } = e.data;
      unpackState(data, this.state);
      this.snap = data;
      this.steps = steps;
    };
  }

  /** Pose di waktu render (rAF `now` + timeOrigin), diekstrapolasi dari snapshot terbaru. */
  poseAt(renderMs: number): Pose { return poseAt(this.snap, renderMs); }

  private post(m: ToWorker): void { this.worker.postMessage(m); }
  setInput(input: Input): void { this.post({ type: 'input', input }); }
  setTuning(tuning: Tuning): void { this.post({ type: 'tuning', tuning }); }
  shift(d: number): void { this.post({ type: 'shift', d }); }
  reset(): void { this.post({ type: 'reset' }); }
  setRoad(enabled: boolean, seed: number, straightOnly: boolean, startS = 0): void {
    this.post({ type: 'road', enabled, seed, straightOnly, startS });
  }
}
