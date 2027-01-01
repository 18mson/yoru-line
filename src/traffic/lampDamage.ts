/**
 * Kerusakan lampu per sisi (Fase 6.6), murni tanpa three.
 * Bitmask 4 sudut memakai kerangka lokal mobil: +X = kiri, +Z = depan.
 * FL = depan-kiri, FR = depan-kanan, RL = belakang-kiri, RR = belakang-kanan.
 */
export const LAMP_FRONT_LEFT = 1;
export const LAMP_FRONT_RIGHT = 2;
export const LAMP_REAR_LEFT = 4;
export const LAMP_REAR_RIGHT = 8;
/** Benturan dengan komponen normal minimal ini (km/jam) memecahkan lampu di sudut kontak. */
export const LAMP_BREAK_MIN_KMH = 8;

export interface LocalOffset {
  lx: number;
  lz: number;
}

/** Ubah offset dunia (dx, dz) menjadi koordinat lokal mobil ber-yaw `yaw` (+X kiri, +Z depan). */
export function worldOffsetToLocal(dx: number, dz: number, yaw: number): LocalOffset {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    lx: dx * c - dz * s,
    lz: dx * s + dz * c,
  };
}

/** Bit lampu pada sudut kontak lokal (x >= 0 kiri, z >= 0 depan). */
export function lampBitAt(localX: number, localZ: number): number {
  const side = localX >= 0 ? LAMP_FRONT_LEFT : LAMP_FRONT_RIGHT;
  const corner = localZ >= 0 ? side : side === LAMP_FRONT_LEFT ? LAMP_REAR_LEFT : LAMP_REAR_RIGHT;
  return corner;
}

/** Tambahkan kerusakan lampu pada sudut kontak; bit yang sudah rusak tetap rusak. */
export function applyLampDamage(mask: number, localX: number, localZ: number): number {
  return (mask | lampBitAt(localX, localZ)) & 15;
}

/** Bit lampu dari titik kontak dunia relatif terhadap pusat & yaw mobil. */
export function contactLampBit(carX: number, carZ: number, carYaw: number, contactX: number, contactZ: number): number {
  const loc = worldOffsetToLocal(contactX - carX, contactZ - carZ, carYaw);
  return lampBitAt(loc.lx, loc.lz);
}

export function isLampBroken(mask: number, bit: number): boolean {
  return (mask & bit) !== 0;
}

export function lampWorks(mask: number, bit: number): boolean {
  return (mask & bit) === 0;
}

export function brokenLampCount(mask: number): number {
  let n = 0;
  for (const bit of [LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT]) {
    if ((mask & bit) !== 0) n++;
  }
  return n;
}

export function workingFrontLamps(mask: number): number {
  return (lampWorks(mask, LAMP_FRONT_LEFT) ? 1 : 0) + (lampWorks(mask, LAMP_FRONT_RIGHT) ? 1 : 0);
}

export function workingRearLamps(mask: number): number {
  return (lampWorks(mask, LAMP_REAR_LEFT) ? 1 : 0) + (lampWorks(mask, LAMP_REAR_RIGHT) ? 1 : 0);
}
