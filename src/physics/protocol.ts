import type { Input, Tuning } from './car';

export type ToWorker =
  | { type: 'input'; input: Input }
  | { type: 'tuning'; tuning: Tuning }
  | { type: 'shift'; d: number }
  | { type: 'reset' };

export type FromWorker = { type: 'snapshot'; data: Float64Array; steps: number };
