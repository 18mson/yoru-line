import { describe, expect, it } from 'vitest';
import {
  CONTACT_SHADOW_CORNER,
  CONTACT_SHADOW_FEATHER,
  CONTACT_SHADOW_HALF_L,
  CONTACT_SHADOW_HALF_W,
  CONTACT_SHADOW_LENGTH_SCALE,
  CONTACT_SHADOW_RENDER_ORDER,
  CONTACT_SHADOW_WIDTH_SCALE,
  contactShadowAlpha,
  contactShadowSdf,
} from './contactShadowMath';

describe('contactShadowMath', () => {
  it('inti bayangan menutup tapak keempat ban pemain (1,77 × 3,91 m)', () => {
    const halfW = (1.77 * CONTACT_SHADOW_WIDTH_SCALE) / 2;
    const halfL = (3.91 * CONTACT_SHADOW_LENGTH_SCALE) / 2;
    // Pusat ban pemain: |x| ≈ 0,732 m, |z| ≈ 1,20 m; lebar ban ±0,17 m, radius ±0,27 m.
    for (const wx of [0.732 - 0.17, 0.732, 0.732 + 0.17]) {
      for (const wz of [1.20 - 0.27, 1.20, 1.20 + 0.27]) {
        expect(contactShadowAlpha(wx / halfW, wz / halfL)).toBe(1);
      }
    }
    // Garis tengah, tepi side skirt, dan sudut OBB bodi juga masih di dalam inti gelap
    // sehingga pita jalan di bawah pintu tidak diterangi refleksi PJU.
    expect(contactShadowAlpha(0, 0)).toBe(1);
    expect(contactShadowAlpha(0.885 / halfW, 0)).toBe(1);
    expect(contactShadowAlpha(0.885 / halfW, 0.6 / halfL)).toBe(1);
    expect(contactShadowAlpha(0.885 / halfW, 1.955 / halfL)).toBe(1);
    expect(CONTACT_SHADOW_RENDER_ORDER).toBeGreaterThan(3);
  });

  it('meluruh halus ke 0 di luar inti dan simetris di keempat kuadran', () => {
    expect(contactShadowSdf(0, 0)).toBe(-CONTACT_SHADOW_CORNER);
    expect(contactShadowSdf(CONTACT_SHADOW_HALF_W + CONTACT_SHADOW_CORNER + 10, 0)).toBeGreaterThan(9);
    expect(contactShadowAlpha(0.95, 0.95)).toBeLessThan(1);
    expect(contactShadowAlpha(1, 1)).toBe(0);
    expect(contactShadowAlpha(1.2, 0)).toBe(0);
    expect(contactShadowAlpha(0.5, 0.8)).toBeCloseTo(contactShadowAlpha(-0.5, 0.8), 10);
    expect(contactShadowAlpha(0.5, 0.8)).toBeCloseTo(contactShadowAlpha(0.5, -0.8), 10);
    expect(contactShadowAlpha(0.5, 0.8)).toBeCloseTo(contactShadowAlpha(-0.5, -0.8), 10);
  });

  it('pita pudar tidak lebih lebar dari margin bidang dekal', () => {
    const outerX = CONTACT_SHADOW_HALF_W + CONTACT_SHADOW_CORNER + CONTACT_SHADOW_FEATHER;
    const outerY = CONTACT_SHADOW_HALF_L + CONTACT_SHADOW_CORNER + CONTACT_SHADOW_FEATHER;
    expect(outerX).toBeLessThan(1);
    expect(outerY).toBeLessThan(1);
  });
});
