import { describe, expect, it } from 'vitest';
import { buildDropletNormalMap, playerDropletStrength } from './rainDroplets';

describe('buildDropletNormalMap', () => {
  const size = 64;
  const data = buildDropletNormalMap(size);

  it('menghasilkan RGBA8 deterministik dengan normal satuan menghadap +Z', () => {
    expect(data.length).toBe(size * size * 4);
    expect(data).toEqual(buildDropletNormalMap(size));
    let maxTilt = 0;
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      expect(data[o + 3]).toBe(255);
      const nx = (data[o] / 255) * 2 - 1;
      const ny = (data[o + 1] / 255) * 2 - 1;
      const nz = (data[o + 2] / 255) * 2 - 1;
      expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(0.02);
      expect(nz).toBeGreaterThan(0.3);
      maxTilt = Math.max(maxTilt, Math.hypot(nx, ny));
    }
    expect(maxTilt).toBeGreaterThan(0.15);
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
