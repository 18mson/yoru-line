import { describe, expect, it } from 'vitest';
import { playerCarMaterialRole } from './playerCarMaterials';

describe('playerCarMaterialRole', () => {
  it('memetakan sepuluh material mobil pemain ke peran eksplisit', () => {
    expect(playerCarMaterialRole('Body')).toBe('body');
    expect(playerCarMaterialRole('BodyTrim')).toBe('bodyTrim');
    expect(playerCarMaterialRole('Glass')).toBe('glass');
    expect(playerCarMaterialRole('Headlight')).toBe('headlight');
    expect(playerCarMaterialRole('Brakelight')).toBe('brakelight');
    expect(playerCarMaterialRole('Signallight')).toBe('signal');
    expect(playerCarMaterialRole('Chrome')).toBe('chrome');
    expect(playerCarMaterialRole('Interior')).toBe('interior');
    expect(playerCarMaterialRole('Tires')).toBe('tires');
    expect(playerCarMaterialRole('Rim')).toBe('rim');
  });

  it('tidak cocok untuk material pack lama, NPC, maupun nama kosong', () => {
    for (const oldName of ['Body_6', 'Glass_6', 'Optics_6', 'Wheel_5', 'body_pbr', '', 'BodyPaint']) {
      expect(playerCarMaterialRole(oldName)).toBeNull();
    }
  });

  it('abaikan spasi dan besar-kecil huruf', () => {
    expect(playerCarMaterialRole('  bOdYtRiM ')).toBe('bodyTrim');
  });
});
