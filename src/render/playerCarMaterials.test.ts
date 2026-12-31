import { describe, expect, it } from 'vitest';
import { playerCarMaterialRole } from './playerCarMaterials';

describe('playerCarMaterialRole', () => {
  it('memetakan enam material sedan pemain ke peran eksplisit', () => {
    expect(playerCarMaterialRole('Body')).toBe('body');
    expect(playerCarMaterialRole('Glass')).toBe('glass');
    expect(playerCarMaterialRole('Trim')).toBe('trim');
    expect(playerCarMaterialRole('Tires')).toBe('tires');
    expect(playerCarMaterialRole('Rim')).toBe('rim');
    expect(playerCarMaterialRole('Hubcap')).toBe('hubcap');
  });

  it('tidak cocok untuk material pack lama, NPC, maupun nama kosong', () => {
    for (const oldName of ['Body_6', 'Glass_6', 'Optics_6', 'Wheel_5', 'body_pbr', '', 'BodyPaint', 'BodyTrim']) {
      expect(playerCarMaterialRole(oldName)).toBeNull();
    }
  });

  it('abaikan spasi dan besar-kecil huruf', () => {
    expect(playerCarMaterialRole('  hUbCaP ')).toBe('hubcap');
  });
});
