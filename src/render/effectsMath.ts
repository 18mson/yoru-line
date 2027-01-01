/** Utilitas matematika murni untuk efek 3.6 (motion blur) dan 3.7 (hujan/cipratan). */

export function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

export function smoothstepRange(x: number, edge0: number, edge1: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Faktor kekuatan motion blur 0..1: 0 di bawah 30 km/jam, penuh di 200 km/jam. */
export function motionBlurSpeedFactor(kmh: number): number {
  return smoothstepRange(kmh, 30, 200);
}

/** Kepekatan cipratan ban 0..1: mulai 20 km/jam, penuh di 140 km/jam (hanya berarti saat hujan). */
export function sprayStrength(kmh: number): number {
  return smoothstepRange(kmh, 20, 140);
}

export const SPRAY_INTENSITY_MIN = 0;
export const SPRAY_INTENSITY_MAX = 2;
export const SPRAY_INTENSITY_DEFAULT = 1;

/** Pengali efek cipratan dari slider UI: 0 = mati, 1 = default, 2 = dua kali lipat. */
export function clampSprayIntensity(intensity: number): number {
  if (!Number.isFinite(intensity)) return SPRAY_INTENSITY_DEFAULT;
  return Math.max(SPRAY_INTENSITY_MIN, Math.min(SPRAY_INTENSITY_MAX, intensity));
}

/** Laju pancaran partikel cipratan per detik (sebelum dibatasi kapasitas pool). */
export function sprayEmissionRate(kmh: number, intensity = SPRAY_INTENSITY_DEFAULT): number {
  return (26 + 110 * sprayStrength(kmh)) * clampSprayIntensity(intensity);
}

/** Area spawn percikan hujan di aspal di depan kamera (meter, bidang XZ). */
export const SPLASH_FWD_MIN = 2.6;
export const SPLASH_FWD_RANGE = 21.5;
export const SPLASH_LATERAL_HALF = 6.5;

/** Offset percikan dari kamera: maju searah pandang + geser kiri/kanan. */
export function splashOffset(u: number, v: number): { forward: number; lateral: number } {
  return {
    forward: SPLASH_FWD_MIN + clamp01(u) * SPLASH_FWD_RANGE,
    lateral: (clamp01(v) * 2 - 1) * SPLASH_LATERAL_HALF,
  };
}

/** Opasitas percikan aspal pada umur t = age/life (0..1); memudar cepat, nol di luar rentang. */
export function splashFade(t: number, rainVis = 1): number {
  if (!(t >= 0) || t >= 1) return 0;
  const inv = 1 - t;
  return inv * inv * inv * 0.34 * clamp01(rainVis);
}

/** Bungkus nilai ke rentang [min, min + length) untuk medan hujan berulang. */
export function wrapRainAxis(value: number, min: number, length: number): number {
  if (!(length > 0)) return min;
  const wrapped = (((value - min) % length) + length) % length;
  return min + wrapped;
}

/** Laju jatuh hujan (satuan dunia per detik) sebelum dikali variasi kecepatan tiap tetes. */
export const RAIN_FALL_SPEED = 18;

/** Radius (m) di sekitar kepala lampu jalan tempat tetesan hujan ikut tersinari. */
export const RAIN_LIGHT_RADIUS = 10;

/**
 * 0..1: seberapa terang tetesan hujan yang melintas di dekat lampu.
 * Kuadratik agar hanya tetes yang benar-benar dekat lampu yang menonjol.
 */
export function rainLightFactor(dist: number): number {
  if (!(dist < RAIN_LIGHT_RADIUS)) return 0;
  const t = Math.max(0, 1 - Math.max(0, dist) / RAIN_LIGHT_RADIUS);
  return t * t;
}

/**
 * Vektor streak hujan relatif kamera (dari ujung bawah ke ujung atas).
 * Ujung atas bergeser ke depan (+forward) dan ke atas, ujung bawah tertinggal di belakang:
 * saat melaju, tetesan miring "/" bila dilihat dari samping (atas di depan, bawah di belakang).
 */
export function rainStreakVector(yaw: number, speedMs: number): { x: number; y: number; z: number } {
  const fwd = Math.max(0, speedMs);
  return {
    x: Math.sin(yaw) * fwd * 0.012,
    y: 0.38 + fwd * 0.004,
    z: Math.cos(yaw) * fwd * 0.012,
  };
}

/**
 * Vektor kecepatan turun hujan relatif kamera (satuan dunia per detik), sejajar dengan
 * streak tetapi berlawanan arah: turun ke bawah dan terdorong ke belakang sebanding laju mobil.
 */
export function rainFallVector(
  yaw: number,
  speedMs: number,
  fallSpeed = RAIN_FALL_SPEED,
): { x: number; y: number; z: number } {
  const s = rainStreakVector(yaw, speedMs);
  return {
    x: -(s.x / s.y) * fallSpeed,
    y: -fallSpeed,
    z: -(s.z / s.y) * fallSpeed,
  };
}
