import { describe, expect, it } from 'vitest';
import { Ablation } from './ablation';

describe('Ablation', () => {
  it('menghitung biaya efek sebagai selisih dari baseline', () => {
    const a = new Ablation();
    while (!a.done) a.push(a.step === 'baseline' ? 9 : 7);
    expect(a.report()[1]).toEqual({ step: 'ao', medianMs: 7, costMs: 2 });
  });
});
