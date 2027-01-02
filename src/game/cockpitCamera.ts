/** Konstanta & matematika murni untuk kamera POV kokpit (tanpa three/DOM, mudah diuji). */

/**
 * Posisi mata pengemudi di ruang model mobil (`car_player.glb`, meter): +X kiri, +Y atas, +Z depan.
 * Berpangkal dari bone Head pengemudi (0,367; 0,765; −0,303), lalu ditarik sedikit ke tengah &
 * belakang agar cermin tengah dan spion kiri tampil utuh di dalam bingkai POV kokpit.
 */
export const COCKPIT_EYE: readonly [number, number, number] = [0.34, 0.858, -0.33];

/** FOV vertikal dasar POV kokpit; 78° membuat cermin tengah tidak terpotong tepi layar. */
export const COCKPIT_BASE_FOV = 78;
export const COCKPIT_SPEED_FOV = 10;
export const COCKPIT_FOV_PER_SPEED = 0.15;
/** Titik pandang di depan mata (m) dan turunnya pandangan (m) agar setir ikut terlihat. */
export const COCKPIT_LOOK_AHEAD = 12;
export const COCKPIT_LOOK_DOWN = 0.75;

/** Pose kamera kokpit di dunia, diisi PlayerRig tiap frame (mengikuti yaw, pitch jalan, roll bodi). */
export interface CockpitPose {
  x: number;
  y: number;
  z: number;
  /** Arah depan mobil (unit). */
  fx: number;
  fy: number;
  fz: number;
  /** Vektor atas kamera (unit, ikut roll bodi). */
  ux: number;
  uy: number;
  uz: number;
}

export function cockpitFov(speedMs: number, fovKick: number): number {
  return COCKPIT_BASE_FOV
    + Math.min(COCKPIT_SPEED_FOV, Math.max(0, speedMs) * COCKPIT_FOV_PER_SPEED)
    + fovKick;
}
