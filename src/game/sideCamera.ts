export const SIDE_CAM_DIST = 5.2;
export const SIDE_CAM_HEIGHT = 1.55;
export const SIDE_CAM_RESPONSE = 7.5;

/** Haluskan bobot kamera samping (-1 kiri/J, +1 kanan/L) menuju target tanpa lonjakan instan. */
export function smoothSideBlend(current: number, target: number, dt: number): number {
  const step = Math.min(1, Math.max(0, dt));
  const next = current + (target - current) * (1 - Math.exp(-SIDE_CAM_RESPONSE * step));
  return Math.abs(next - target) < 0.001 ? target : next;
}

/** Kekuatan transisi 0..1 (smoothstep) berdasarkan besar bobot kamera samping. */
export function sideCamEase(blend: number): number {
  const a = Math.min(1, Math.abs(blend));
  return a * a * (3 - 2 * a);
}

/** Offset dunia sisi samping mobil relatif heading `yaw`; bobot 0 = kembali ke kamera utama. */
export function sideCamOffset(blend: number, yaw: number): { x: number; z: number; weight: number } {
  const weight = sideCamEase(blend);
  // Blend negatif (J) = sisi kiri mobil; untuk yaw 0 kiri = +X.
  const sign = blend < 0 ? 1 : -1;
  return {
    x: Math.cos(yaw) * sign * SIDE_CAM_DIST,
    z: -Math.sin(yaw) * sign * SIDE_CAM_DIST,
    weight,
  };
}
