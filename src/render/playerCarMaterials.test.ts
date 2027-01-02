import { describe, expect, it } from 'vitest';
import { playerCarMaterialRole } from './playerCarMaterials';

describe('playerCarMaterialRole', () => {
  it('memetakan material mobil pemain ke peran eksplisit', () => {
    expect(playerCarMaterialRole('Body')).toBe('body');
    expect(playerCarMaterialRole('Detail')).toBe('detail');
    expect(playerCarMaterialRole('Glass')).toBe('glass');
    expect(playerCarMaterialRole('Lens')).toBe('lens');
    expect(playerCarMaterialRole('Trim')).toBe('trim');
    expect(playerCarMaterialRole('Chrome')).toBe('chrome');
    expect(playerCarMaterialRole('Mirror')).toBe('mirror');
    expect(playerCarMaterialRole('Interior')).toBe('interior');
    expect(playerCarMaterialRole('Headlight')).toBe('headlight');
    expect(playerCarMaterialRole('Taillight')).toBe('taillight');
    expect(playerCarMaterialRole('TaillightRed')).toBe('taillight_lens');
    expect(playerCarMaterialRole('BrakeLight')).toBe('brakelight');
    expect(playerCarMaterialRole('Reflector')).toBe('reflector');
    expect(playerCarMaterialRole('ReverseLight')).toBe('reverselight');
    expect(playerCarMaterialRole('Tire')).toBe('tire');
    expect(playerCarMaterialRole('Rim')).toBe('rim');
    expect(playerCarMaterialRole('Brake')).toBe('brake');
  });

  it('tidak cocok untuk material pack lama, NPC, maupun nama kosong', () => {
    for (const oldName of ['Body_6', 'Glass_6', 'Optics_6', 'Wheel_5', 'body_pbr', '', 'BodyPaint', 'BodyTrim', 'Hubcap', 'Tires']) {
      expect(playerCarMaterialRole(oldName)).toBeNull();
    }
  });

  it('abaikan spasi dan besar-kecil huruf', () => {
    expect(playerCarMaterialRole('  tAiLlIgHtReD ')).toBe('taillight_lens');
    expect(playerCarMaterialRole(' cHrOmE ')).toBe('chrome');
  });
});
