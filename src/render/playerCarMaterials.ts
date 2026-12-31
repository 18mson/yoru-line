/**
 * Peran material mobil pemain coupe (CarConcept) berdasarkan nama material hasil
 * `scripts/prepare-player-car.mjs`. Murni tanpa three agar mudah diuji.
 */
export type PlayerCarMaterialRole =
  | 'body'
  | 'bodyTrim'
  | 'glass'
  | 'headlight'
  | 'brakelight'
  | 'signal'
  | 'chrome'
  | 'interior'
  | 'tires'
  | 'rim';

const ROLES: Record<string, PlayerCarMaterialRole> = {
  body: 'body',
  bodytrim: 'bodyTrim',
  glass: 'glass',
  headlight: 'headlight',
  brakelight: 'brakelight',
  signallight: 'signal',
  chrome: 'chrome',
  interior: 'interior',
  tires: 'tires',
  rim: 'rim',
};

/** Nama material pack lama/NPC mengembalikan null sehingga jalur lama tetap dipakai. */
export function playerCarMaterialRole(name: string): PlayerCarMaterialRole | null {
  const key = name.trim().toLowerCase();
  return ROLES[key] ?? null;
}
