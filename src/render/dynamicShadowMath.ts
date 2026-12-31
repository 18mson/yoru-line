/**
 * Matematika murni bayangan dinamis mobil pemain yang mengikuti arah cahaya PJU dan lampu mobil NPC.
 * Tanpa impor three agar mudah diuji unit.
 */
export interface ShadowLightSource {
  x: number;
  y: number;
  z: number;
  intensity: number;
}

export interface ShadowNpcSource {
  x: number;
  z: number;
  yaw: number;
}

export interface DynamicShadowState {
  localX: number;
  localZ: number;
  scaleX: number;
  scaleZ: number;
  opacity: number;
}

export const CAST_SHADOW_MAX_OPACITY = 0.68;
export const CAST_SHADOW_MAX_OFFSET = 2.2;
export const CAST_SHADOW_RESPONSE = 10;
const PJU_MAX_RANGE = 28;
const PJU_REF_INTENSITY = 70;
const CAR_SHADOW_HEIGHT = 1.15;
const NPC_MAX_RANGE = 32;
const NPC_HEADLIGHT_OFFSET = 1.9;

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Hitung target offset lokal (X/Z mobil), skala, dan opasitas bayangan dinamis
 * dari gabungan lampu PJU dan lampu depan mobil NPC.
 */
export function computeDynamicShadowTarget(
  carX: number,
  carY: number,
  carZ: number,
  carPsi: number,
  streetLights: readonly ShadowLightSource[],
  npcCars: readonly ShadowNpcSource[],
  trafficHeadlightsOn: boolean,
  lightingEnabled: boolean,
): DynamicShadowState {
  if (!lightingEnabled) {
    return { localX: 0, localZ: 0, scaleX: 1, scaleZ: 1, opacity: 0 };
  }

  let sumWx = 0;
  let sumWz = 0;
  let sumW = 0;
  let maxW = 0;

  // 1. Kontribusi PJU (lampu jalan di atas & samping jalur)
  for (const l of streetLights) {
    if (l.intensity <= 0.01) continue;
    const dx = carX - l.x;
    const dy = Math.max(1.2, l.y - carY);
    const dz = carZ - l.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= PJU_MAX_RANGE) continue;
    const att = Math.pow(1 - dist / PJU_MAX_RANGE, 1.4) * Math.min(1.3, l.intensity / PJU_REF_INTENSITY);
    if (att <= 0.005) continue;
    const proj = CAR_SHADOW_HEIGHT / dy;
    let ox = dx * proj;
    let oz = dz * proj;
    const mag = Math.hypot(ox, oz);
    if (mag > 1.8) {
      const s = 1.8 / mag;
      ox *= s;
      oz *= s;
    }
    sumWx += att * ox;
    sumWz += att * oz;
    sumW += att;
    if (att > maxW) maxW = att;
  }

  // 2. Kontribusi sorotan lampu depan NPC di belakang/samping mobil pemain
  if (trafficHeadlightsOn) {
    for (const npc of npcCars) {
      const fx = Math.sin(npc.yaw);
      const fz = Math.cos(npc.yaw);
      const hx = npc.x + fx * NPC_HEADLIGHT_OFFSET;
      const hz = npc.z + fz * NPC_HEADLIGHT_OFFSET;
      const dx = carX - hx;
      const dz = carZ - hz;
      const dist = Math.hypot(dx, dz);
      if (dist <= 2.0 || dist >= NPC_MAX_RANGE) continue;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const cosCone = dirX * fx + dirZ * fz;
      const cone = smoothstep(0.65, 0.94, cosCone);
      if (cone <= 0.005) continue;
      const distFade = Math.pow(1 - dist / NPC_MAX_RANGE, 1.4);
      const w = cone * distFade * 1.15;
      const castLen = 1.3 + 0.9 * distFade;
      sumWx += w * dirX * castLen;
      sumWz += w * dirZ * castLen;
      sumW += w;
      if (w > maxW) maxW = w;
    }
  }

  if (sumW <= 1e-4) {
    return { localX: 0, localZ: 0, scaleX: 1, scaleZ: 1, opacity: 0 };
  }

  let worldOffX = sumWx / sumW;
  let worldOffZ = sumWz / sumW;
  const offMag = Math.hypot(worldOffX, worldOffZ);
  if (offMag > CAST_SHADOW_MAX_OFFSET) {
    const s = CAST_SHADOW_MAX_OFFSET / offMag;
    worldOffX *= s;
    worldOffZ *= s;
  }

  const cs = Math.cos(carPsi);
  const sn = Math.sin(carPsi);
  const localX = worldOffX * cs - worldOffZ * sn;
  const localZ = worldOffX * sn + worldOffZ * cs;
  const strength = Math.min(1, maxW);

  return {
    localX,
    localZ,
    scaleX: 1 + Math.abs(localX) * 0.22,
    scaleZ: 1 + Math.abs(localZ) * 0.16,
    opacity: strength * CAST_SHADOW_MAX_OPACITY,
  };
}

/** Haluskan transisi bayangan dinamis antar frame tanpa lonjakan. */
export function smoothDynamicShadow(
  current: DynamicShadowState,
  target: DynamicShadowState,
  dt: number,
): DynamicShadowState {
  const step = Math.min(1, Math.max(0, dt));
  const k = 1 - Math.exp(-CAST_SHADOW_RESPONSE * step);
  const lerp = (a: number, b: number) => a + (b - a) * k;
  return {
    localX: lerp(current.localX, target.localX),
    localZ: lerp(current.localZ, target.localZ),
    scaleX: lerp(current.scaleX, target.scaleX),
    scaleZ: lerp(current.scaleZ, target.scaleZ),
    opacity: lerp(current.opacity, target.opacity),
  };
}
