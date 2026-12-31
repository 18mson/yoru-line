/** Geometri pantulan lampu di jalan datar basah (tanpa three, mudah diuji). */
import { PJU_HEAD_Y } from './pjuConfig';

export const LAMP_HEIGHT = PJU_HEAD_Y;

/** Titik pantul berada di pecahan t dari kamera ke lampu (hukum pantul). */
export function reflectionPoint(camS: number, camD: number, camH: number, lampS: number, lampD: number) {
  const t = camH / (camH + LAMP_HEIGHT);
  return { s: camS + (lampS - camS) * t, d: camD + (lampD - camD) * t };
}

/** 0..1: pudar saat pantulan sangat dekat kamera dan saat lampu jauh.
 * Fade-out jauh diperketat (85–165 m) agar pantulan PJU di kejauhan tidak
 * terlihat sama kuatnya dengan yang dekat. */
export function streakFade(ahead: number): number {
  const ramp = (a: number, b: number) => Math.max(0, Math.min(1, (ahead - a) / (b - a)));
  // Skala penuh di 35 m (satu jarak tiang) agar selalu ada pantulan penuh dari tiang
  // berikutnya; potong dekat 9 m setara ~1 m di depan kamera pada tinggi tiang 10,85 m.
  return ramp(9, 35) * (1 - ramp(85, 165));
}
