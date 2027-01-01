import { describe, expect, it } from 'vitest';
import { formatSectorHud, formatSectorRemaining, sectorLabel, SECTOR_LABELS } from './sectorHud';

describe('HUD sektor', () => {
  it('menerjemahkan keempat sektor ke label tetap', () => {
    expect(Object.keys(SECTOR_LABELS).sort()).toEqual(['distrik-lama', 'kota', 'teluk', 'terowongan']);
    expect(sectorLabel('kota')).toBe('KOTA');
    expect(sectorLabel('terowongan')).toBe('TEROWONGAN');
    expect(sectorLabel('teluk')).toBe('TELUK');
    expect(sectorLabel('distrik-lama')).toBe('DISTRIK LAMA');
  });

  it('memformat sisa jarak dalam meter atau kilometer satu desimal', () => {
    expect(formatSectorRemaining(0)).toBe('0 m');
    expect(formatSectorRemaining(-10)).toBe('0 m');
    expect(formatSectorRemaining(Number.NaN)).toBe('0 m');
    expect(formatSectorRemaining(480)).toBe('480 m');
    expect(formatSectorRemaining(999.4)).toBe('999 m');
    expect(formatSectorRemaining(1000)).toBe('1,0 km');
    expect(formatSectorRemaining(2450)).toBe('2,5 km');
    expect(formatSectorRemaining(3000)).toBe('3,0 km');
  });

  it('menggabungkan nama sektor dan tujuan sektor berikutnya', () => {
    expect(formatSectorHud('kota', 1250, 'terowongan')).toEqual({
      name: 'KOTA',
      dist: '1,3 km ke TEROWONGAN',
    });
    expect(formatSectorHud('distrik-lama', 180, 'kota')).toEqual({
      name: 'DISTRIK LAMA',
      dist: '180 m ke KOTA',
    });
  });
});
