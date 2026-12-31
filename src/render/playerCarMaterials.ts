/**
 * Peran material mobil pemain sedan 1990-an (Grab3D) berdasarkan nama material hasil
 * `scripts/prepare-player-car.mjs`. Murni tanpa three agar mudah diuji.
 */
export type PlayerCarMaterialRole =
  | 'body'
  | 'glass'
  | 'trim'
  | 'tires'
  | 'rim'
  | 'hubcap';

const ROLES: Record<string, PlayerCarMaterialRole> = {
  body: 'body',
  glass: 'glass',
  trim: 'trim',
  tires: 'tires',
  rim: 'rim',
  hubcap: 'hubcap',
};

/** Nama material pack lama/NPC mengembalikan null sehingga jalur lama tetap dipakai. */
export function playerCarMaterialRole(name: string): PlayerCarMaterialRole | null {
  const key = name.trim().toLowerCase();
  return ROLES[key] ?? null;
}
