import { describe, expect, it } from 'vitest';
import { PLAYER_LAMP, playerReverseIntensity, playerTailIntensity } from './playerCarLights';

describe('intensitas lampu mobil pemain', () => {
  it('lampu belakang menyala normal dan lebih terang saat rem', () => {
    expect(playerTailIntensity(false)).toBe(PLAYER_LAMP.tail);
    expect(playerTailIntensity(true)).toBe(PLAYER_LAMP.brake);
    expect(PLAYER_LAMP.brake).toBeGreaterThan(PLAYER_LAMP.tail * 2);
    expect(PLAYER_LAMP.tail).toBeGreaterThan(0);
  });

  it('lampu mundur hanya menyala putih saat gigi mundur', () => {
    expect(playerReverseIntensity(true)).toBe(PLAYER_LAMP.reverse);
    expect(playerReverseIntensity(false)).toBe(0);
    expect(PLAYER_LAMP.reverse).toBeGreaterThan(PLAYER_LAMP.tail);
  });

  it('lensa, sein, dan reflektor tidak menyala berlebihan', () => {
    expect(PLAYER_LAMP.headlight).toBeGreaterThan(PLAYER_LAMP.tail);
    expect(PLAYER_LAMP.tailLensGain).toBeGreaterThan(0);
    expect(PLAYER_LAMP.tailLensGain).toBeLessThan(0.2);
    expect(PLAYER_LAMP.rearSignal).toBe(0);
    expect(PLAYER_LAMP.reflector).toBe(0);
  });
});
