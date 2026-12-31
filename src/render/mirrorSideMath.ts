/** Geometri & transisi refleksi lampu belakang pemain saat kamera berpindah ke samping. */
export const MIRROR_CLUSTER_HALF_X = 0.595;
export const MIRROR_SIDE_START = 0.22;
export const MIRROR_SIDE_END = 0.78;
export const MIRROR_SIDE_RESPONSE = 12;
export const MIRROR_SIDE_QUAD_WIDTH = 0.30;
export const MIRROR_SIDE_STREAK_WIDTH = 0.30;
export const MIRROR_SIDE_STREAK_LENGTH = 0.38;
export const MIRROR_SIDE_SHIFT_X = 0.05;

export interface MirrorSideState {
  /** -1..1: negatif kamera di sisi -X lokal, positif di sisi +X lokal, 0 = tepat di belakang. */
  signed: number;
  amount: number;
  nearSign: 1 | -1;
  /** Sisi berlawanan yang harus memudar (1 saat rear penuh). */
  farKeep: number;
  widthScale: number;
  lengthScale: number;
  shiftX: number;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Sudut kamera relatif terhadap sumbu mobil: makin ke samping, makin dekat ke 1.
 * `camDx/camDz` = posisi kamera dikurangi posisi mobil.
 */
export function mirrorSideTarget(camDx: number, camDz: number, psi: number): number {
  const c = Math.cos(psi);
  const s = Math.sin(psi);
  const localX = camDx * c - camDz * s;
  const behind = -(camDx * s + camDz * c);
  const ratio = Math.abs(localX) / (Math.abs(localX) + Math.max(0, behind) + 1e-6);
  const amt = smoothstep(MIRROR_SIDE_START, MIRROR_SIDE_END, ratio);
  return amt * Math.sign(localX);
}

export function smoothMirrorSide(current: number, target: number, dt: number): number {
  const step = Math.min(1, Math.max(0, dt));
  const next = current + (target - current) * (1 - Math.exp(-MIRROR_SIDE_RESPONSE * step));
  return Math.abs(next - target) < 0.001 ? target : next;
}

/** Hitung transformasi dinamis tiap blok/streak dari nilai sisi tersmooth. */
export function mirrorSideTransform(signed: number): MirrorSideState {
  const clamped = Math.max(-1, Math.min(1, signed));
  const amount = Math.abs(clamped);
  const nearSign: 1 | -1 = clamped >= 0 ? 1 : -1;
  return {
    signed: clamped,
    amount,
    nearSign,
    farKeep: 1 - amount,
    widthScale: 1 - amount * (1 - MIRROR_SIDE_STREAK_WIDTH),
    lengthScale: 1 - amount * (1 - MIRROR_SIDE_STREAK_LENGTH),
    shiftX: nearSign * amount * MIRROR_SIDE_SHIFT_X,
  };
}

/** Untuk quad mirror (bukan streak): lebar dan posisi khusus POV samping. */
export function mirrorSideQuad(signed: number): { nearSign: 1 | -1; widthScale: number; shiftX: number; farKeep: number } {
  const clamped = Math.max(-1, Math.min(1, signed));
  const amount = Math.abs(clamped);
  const nearSign: 1 | -1 = clamped >= 0 ? 1 : -1;
  return {
    nearSign,
    widthScale: 1 - amount * (1 - MIRROR_SIDE_QUAD_WIDTH),
    shiftX: nearSign * amount * MIRROR_SIDE_SHIFT_X,
    farKeep: 1 - amount,
  };
}
