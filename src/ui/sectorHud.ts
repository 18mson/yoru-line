import type { TrafficSector } from '../traffic/director';

export const SECTOR_LABELS: Record<TrafficSector, string> = {
  kota: 'KOTA',
  terowongan: 'TEROWONGAN',
  teluk: 'TELUK',
  'distrik-lama': 'DISTRIK LAMA',
};

export function sectorLabel(sector: TrafficSector): string {
  return SECTOR_LABELS[sector] ?? sector.toUpperCase();
}

export function formatSectorRemaining(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${km.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  }
  return `${Math.round(meters)} m`;
}

export interface SectorHudText {
  name: string;
  dist: string;
}

export function formatSectorHud(
  sector: TrafficSector,
  remainingM: number,
  nextSector: TrafficSector,
): SectorHudText {
  return {
    name: sectorLabel(sector),
    dist: `${formatSectorRemaining(remainingM)} ke ${sectorLabel(nextSector)}`,
  };
}
