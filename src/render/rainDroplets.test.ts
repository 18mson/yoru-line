import { describe, expect, it } from 'vitest';
import {
  advanceDropletTime, buildDropletNormalMap, playerDropletClearThreshold, playerDropletSpeedNorm, playerDropletStrength,
} from './rainDroplets';

describe('buildDropletNormalMap', () => {
  const size = 64;
  const data = buildDropletNormalMap(size);

  it('menghasilkan RGBA8 deterministik dengan normal satuan menghadap +Z dan tinggi di kanal Alpha', () => {
    expect(data.length).toBe(size * size * 4);
    expect(data).toEqual(buildDropletNormalMap(size));
    let maxTilt = 0;
    let minA = 255;
    let maxA = 0;
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      expect(data[o + 3]).toBeGreaterThanOrEqual(0);
      expect(data[o + 3]).toBeLessThanOrEqual(255);
      minA = Math.min(minA, data[o + 3]);
      maxA = Math.max(maxA, data[o + 3]);
      const nx = (data[o] / 255) * 2 - 1;
      const ny = (data[o + 1] / 255) * 2 - 1;
      const nz = (data[o + 2] / 255) * 2 - 1;
      expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.02);
      expect(nz).toBeGreaterThan(0.3);
      maxTilt = Math.max(maxTilt, Math.hypot(nx, ny));
    }
    expect(maxTilt).toBeGreaterThan(0.15);
    expect(minA).toBe(0);
    expect(maxA).toBeGreaterThan(180);
  });

  it('tileable: tepi kiri-kanan dan atas-bawah tidak membentuk garis normal', () => {
    const colDiff = (xa: number, xb: number) => {
      let sum = 0;
      for (let y = 0; y < size; y++) {
        const a = (y * size + xa) * 4;
        const b = (y * size + xb) * 4;
        sum += Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]);
      }
      return sum / size;
    };
    const seam = colDiff(0, size - 1);
    const interior = (colDiff(10, 11) + colDiff(20, 21) + colDiff(40, 41)) / 3;
    expect(seam).toBeLessThanOrEqual(interior * 2 + 2);
  });
});

describe('playerDropletStrength', () => {
  it('0 saat toggle mati', () => {
    expect(playerDropletStrength(0, 0, false)).toBe(0);
    expect(playerDropletStrength(40, 1, false)).toBe(0);
  });

  it('penuh saat diam di luar terowongan, turun di terowongan dan kecepatan tinggi', () => {
    expect(playerDropletStrength(0, 0, true)).toBeCloseTo(1, 5);
    expect(playerDropletStrength(0, 1, true)).toBeCloseTo(0.2, 5);
    expect(playerDropletStrength(45, 0, true)).toBeCloseTo(0.7, 5);
    expect(playerDropletStrength(22.5, 1, true)).toBeLessThan(playerDropletStrength(22.5, 0, true));
  });

  it('diklem untuk input di luar rentang', () => {
    expect(playerDropletStrength(-10, -1, true)).toBeCloseTo(1, 5);
    expect(playerDropletStrength(999, 2, true)).toBeCloseTo(0.14, 5);
  });
});

describe('aliran & siklus hidup tetesan air per-sel', () => {
  it('speedNorm diklem 0..1 sesuai kecepatan mobil', () => {
    expect(playerDropletSpeedNorm(-5)).toBe(0);
    expect(playerDropletSpeedNorm(22.5)).toBeCloseTo(0.5, 5);
    expect(playerDropletSpeedNorm(90)).toBe(1);
  });

  it('clear threshold naik saat ngebut dan saat masuk terowongan', () => {
    const idle = playerDropletClearThreshold(0, 0);
    const fast = playerDropletClearThreshold(50, 0);
    const tunnel = playerDropletClearThreshold(20, 1);
    expect(idle).toBeCloseTo(0.04, 5);
    expect(fast).toBeGreaterThan(idle);
    expect(tunnel).toBeGreaterThan(fast);
    expect(playerDropletClearThreshold(999, 2)).toBeLessThanOrEqual(0.9);
  });

  it('advanceDropletTime maju perlahan saat diam, lebih cepat saat melaju, dan membungkus periodik', () => {
    const idleStep = advanceDropletTime(0, 0, 1);
    const fastStep = advanceDropletTime(0, 45, 1);
    expect(idleStep).toBeCloseTo(0.25, 5);
    expect(fastStep).toBeCloseTo(1.4, 5);
    expect(fastStep).toBeGreaterThan(idleStep);
    expect(advanceDropletTime(1023.8, 45, 1)).toBeLessThan(1024);
  });
});
