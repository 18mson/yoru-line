/**
 * Peran material mobil pemain "Car" (Tech developers, CC BY 4.0) berdasarkan nama material hasil
 * `scripts/prepare-player-car.mjs`. Murni tanpa three agar mudah diuji.
 */
export type PlayerCarMaterialRole =
  | 'body'
  | 'detail'
  | 'glass'
  | 'lens'
  | 'trim'
  | 'chrome'
  | 'mirror'
  | 'interior'
  | 'headlight'
  | 'taillight'
  | 'taillight_lens'
  | 'brakelight'
  | 'reflector'
  | 'reverselight'
  | 'tire'
  | 'rim'
  | 'brake';

const ROLES: Record<string, PlayerCarMaterialRole> = {
  body: 'body',
  detail: 'detail',
  glass: 'glass',
  lens: 'lens',
  trim: 'trim',
  chrome: 'chrome',
  mirror: 'mirror',
  interior: 'interior',
  headlight: 'headlight',
  taillight: 'taillight',
  taillightred: 'taillight_lens',
  brakelight: 'brakelight',
  reflector: 'reflector',
  reverselight: 'reverselight',
  tire: 'tire',
  rim: 'rim',
  brake: 'brake',
};

/** Nama material pack lama/NPC mengembalikan null sehingga jalur lama tetap dipakai. */
export function playerCarMaterialRole(name: string): PlayerCarMaterialRole | null {
  const key = name.trim().toLowerCase();
  return ROLES[key] ?? null;
}
