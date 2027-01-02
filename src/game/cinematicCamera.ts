/**
 * Matematika kamera sinematik untuk latar Menu Utama (tanpa three, mudah diuji).
 * Mengorbit halus di sisi kanan-kiri depan/samping/belakang mobil pemain, menggeser titik
 * pandang agar mobil berada di sisi kanan layar (bebas dari teks menu di kiri).
 */
export interface CinematicPoseInput {
  carX: number;
  carY: number;
  carZ: number;
  carPsi: number;
  timeSec: number;
}

export interface CinematicPoseOutput {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
  fov: number;
}

const TAU = Math.PI * 2;

/**
 * Hitung posisi kamera sinematik & titik lookAt pada waktu `timeSec`.
 * Sudut menyapu lembut antara 3/4 depan-kiri -> rolling samping -> 3/4 belakang-kiri
 * agar selalu berada di dalam sisi jalan pemain (+X) tanpa menabrak pembatas.
 */
export function computeCinematicMenuCamera(input: CinematicPoseInput): CinematicPoseOutput {
  const { carX, carY, carZ, carPsi, timeSec } = input;
  // Sapuan lambat periodik ~28 detik: sudut relatif terhadap arah belakang (-Z lokal),
  // 0.42 rad (~24° belakang-kiri) hingga 2.42 rad (~138°, yaitu 3/4 depan-kiri).
  const phase = 0.5 - 0.5 * Math.cos((timeSec / 28) * TAU);
  const angleFromRear = 0.42 + phase * 2.0;

  // Jarak & tinggi bervariasi lembut: lebih dekat & rendah saat di 3/4 depan/samping.
  const dist = 4.65 - 0.45 * Math.sin(phase * Math.PI);
  const height = 0.92 + 0.34 * (1 - Math.sin(phase * Math.PI));

  // Koordinat lokal mobil (+Z depan, +X kiri)
  const localCamX = Math.sin(angleFromRear) * dist;
  const localCamZ = -Math.cos(angleFromRear) * dist;

  const sp = Math.sin(carPsi);
  const cp = Math.cos(carPsi);
  const camX = carX + localCamX * cp + localCamZ * sp;
  const camZ = carZ - localCamX * sp + localCamZ * cp;
  const camY = carY + height;

  // Pusat bodi mobil sebagai jangkar, lalu geser lookAt ke kiri layar agar mobil
  // tampil di sepertiga kanan layar (tidak tertutup panel menu di kiri).
  const anchorX = carX + sp * 0.15;
  const anchorZ = carZ + cp * 0.15;
  const anchorY = carY + 0.62;

  const toCarX = anchorX - camX;
  const toCarZ = anchorZ - camZ;
  const len = Math.hypot(toCarX, toCarZ) || 1;
  const fx = toCarX / len;
  const fz = toCarZ / len;
  // Screen right = forward x (0, 1, 0) = (-fz, 0, fx)
  const rightX = -fz;
  const rightZ = fx;
  const frameOffsetLeft = -0.95;

  return {
    camX,
    camY,
    camZ,
    lookX: anchorX + rightX * frameOffsetLeft,
    lookY: anchorY,
    lookZ: anchorZ + rightZ * frameOffsetLeft,
    fov: 48 + 4 * (1 - Math.sin(phase * Math.PI)),
  };
}
