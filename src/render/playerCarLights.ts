/**
 * Intensitas lampu mobil pemain (tanpa three, murni untuk diuji).
 * Nilai mengikuti peran material `playerCarMaterials.ts`:
 * - tail: lampu belakang putaran LED (mode normal)
 * - brake: lampu belakang yang sama saat rem (lebih terang)
 * - tailLensGain: pendar samar lensa merah penutup (porsi dari intensitas tail/brake)
 * - reverse: lampu mundur putih hanya saat gigi mundur
 * - rearSignal/reflector: sein & reflektor bukan lampu aktif (0)
 */
export const PLAYER_LAMP = {
  headlight: 2.4,
  tail: 1.8,
  brake: 4.8,
  tailLensGain: 0.08,
  reverse: 3.2,
  rearSignal: 0,
  reflector: 0,
} as const;

export function playerTailIntensity(braking: boolean): number {
  return braking ? PLAYER_LAMP.brake : PLAYER_LAMP.tail;
}

export function playerReverseIntensity(reversing: boolean): number {
  return reversing ? PLAYER_LAMP.reverse : 0;
}
