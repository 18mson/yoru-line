import { describe, expect, it } from 'vitest';
import {
  LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT, applyLampDamage,
  brokenLampCount, contactLampBit, isLampBroken, lampBitAt, lampWorks, workingFrontLamps,
  workingRearLamps, worldOffsetToLocal,
} from './lampDamage';

describe('traffic/lampDamage — sudut lampu per sisi (Fase 6.6)', () => {
  it('memetakan koordinat lokal ke bit sudut (+X kiri, +Z depan)', () => {
    expect(lampBitAt(0.8, 1.5)).toBe(LAMP_FRONT_LEFT);
    expect(lampBitAt(-0.8, 1.5)).toBe(LAMP_FRONT_RIGHT);
    expect(lampBitAt(0.8, -1.5)).toBe(LAMP_REAR_LEFT);
    expect(lampBitAt(-0.8, -1.5)).toBe(LAMP_REAR_RIGHT);
    // Tepat di sumbu memakai sisi positif (kiri/depan) secara deterministik.
    expect(lampBitAt(0, 0)).toBe(LAMP_FRONT_LEFT);
  });

  it('worldOffsetToLocal mengikuti yaw mobil', () => {
    const loc0 = worldOffsetToLocal(2, 0, 0);
    expect(loc0.lx).toBeCloseTo(2, 9);
    expect(loc0.lz).toBeCloseTo(0, 9);
    // Yaw 90° (mobil menghadap +X): offset dunia +X = depan.
    const loc90 = worldOffsetToLocal(2, 0, Math.PI / 2);
    expect(loc90.lx).toBeCloseTo(0, 9);
    expect(loc90.lz).toBeCloseTo(2, 9);
  });

  it('menumpuk kerusakan tanpa menghapus sudut yang sudah pecah', () => {
    let mask = 0;
    mask = applyLampDamage(mask, 1, 1);
    expect(mask).toBe(LAMP_FRONT_LEFT);
    mask = applyLampDamage(mask, -1, -1);
    expect(mask).toBe(LAMP_FRONT_LEFT | LAMP_REAR_RIGHT);
    mask = applyLampDamage(mask, 1, 1);
    expect(mask).toBe(LAMP_FRONT_LEFT | LAMP_REAR_RIGHT);
    expect(brokenLampCount(mask)).toBe(2);
    expect(isLampBroken(mask, LAMP_FRONT_LEFT)).toBe(true);
    expect(lampWorks(mask, LAMP_FRONT_RIGHT)).toBe(true);
    expect(workingFrontLamps(mask)).toBe(1);
    expect(workingRearLamps(mask)).toBe(1);
  });

  it('contactLampBit memakai pusat & yaw mobil (sisi kanan-depan saat yaw 0)', () => {
    expect(contactLampBit(0, 0, 0, -0.8, 1.2)).toBe(LAMP_FRONT_RIGHT);
    expect(contactLampBit(0, 0, 0, 0.8, -1.2)).toBe(LAMP_REAR_LEFT);
    // Mobil menghadap +X (yaw 90°): kontak di +X (depan) & +Z dunia = kanan lokal (karena kiri lokal = -Z).
    expect(contactLampBit(0, 0, Math.PI / 2, 1.5, 0.7)).toBe(LAMP_FRONT_RIGHT);
  });
});
