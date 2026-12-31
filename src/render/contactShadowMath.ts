/**
 * Matematika murni dekal bayangan kontak (tanpa three) agar mudah diuji.
 * Koordinat ternormalisasi bidang dekal [-1, 1]^2: inti bayangan kotak-membulat
 * harus menutup seluruh tapak ban, lalu memudar lembut di luar siluet mobil.
 */
export const CONTACT_SHADOW_WIDTH_SCALE = 1.4;
export const CONTACT_SHADOW_LENGTH_SCALE = 1.3;
export const CONTACT_SHADOW_HALF_W = 0.66;
export const CONTACT_SHADOW_HALF_L = 0.67;
export const CONTACT_SHADOW_CORNER = 0.2;
/** Lebar pita pudar di luar inti (satuan koordinat ternormalisasi). */
export const CONTACT_SHADOW_FEATHER = 0.12;
/** Opasitas puncak; cukup gelap agar sorotan/cermin PJU di bawah mobil tidak menembus bayangan. */
export const CONTACT_SHADOW_OPACITY = 0.92;
/** Harus digambar setelah decal pantulan PJU (lampStreaks order 2) & halo (3), sebelum cipratan (9+). */
export const CONTACT_SHADOW_RENDER_ORDER = 4;

/** SDF kotak-membulat ternormalisasi; negatif di dalam inti bayangan. */
export function contactShadowSdf(nx: number, ny: number): number {
  const qx = Math.max(Math.abs(nx) - CONTACT_SHADOW_HALF_W, 0);
  const qy = Math.max(Math.abs(ny) - CONTACT_SHADOW_HALF_L, 0);
  return Math.hypot(qx, qy) - CONTACT_SHADOW_CORNER;
}

/** Cakupan bayangan 0..1: penuh (1) di seluruh inti termasuk area tapak ban, 0 di luar pita pudar. */
export function contactShadowAlpha(nx: number, ny: number): number {
  const dist = contactShadowSdf(nx, ny);
  if (dist <= 0) return 1;
  if (dist >= CONTACT_SHADOW_FEATHER) return 0;
  const t = 1 - dist / CONTACT_SHADOW_FEATHER;
  return t * t * (3 - 2 * t);
}
