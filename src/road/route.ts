import type { TrafficSector } from '../traffic/director';

/**
 * Tabel rute tetap Tahap A: 48 chunk x 250 m = 12 km, berulang tanpa akhir.
 * Setiap chunk ditulis eksplisit: radius kelengkungan (m, 0 = lurus), arah belok
 * (+1 = kiri/kelengkungan positif, -1 = kanan), gradien puncak bertanda, flag
 * terowongan, dan sektor. Kelengkungan/gradien memakai profil raised-cosine per chunk
 * sehingga nol di kedua ujung chunk; sambungan ulang 12 km kontinu.
 */
export const ROUTE_CHUNK_LEN = 250;
export const ROUTE_CHUNK_COUNT = 48;
export const ROUTE_LENGTH = ROUTE_CHUNK_COUNT * ROUTE_CHUNK_LEN;

export interface RouteChunk {
  readonly sector: TrafficSector;
  /** Radius kelengkungan puncak (m); 0 = lurus. */
  readonly radius: number;
  /** Arah belok: +1 kiri, -1 kanan, 0 lurus. */
  readonly direction: -1 | 0 | 1;
  /** Gradien elevasi puncak bertanda (dy/ds); 0 = datar. */
  readonly grade: number;
  readonly tunnel: boolean;
}

export const ROUTE_TABLE: readonly RouteChunk[] = [
  // Kota 3 km (chunk 0..11): S-bend atau lurus, gedung rapat, neon.
  { sector: 'kota', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'kota', radius: 720, direction: 1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 680, direction: -1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 650, direction: 1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 700, direction: -1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 720, direction: 1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 660, direction: -1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 740, direction: 1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 700, direction: -1, grade: 0, tunnel: false },
  { sector: 'kota', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'kota', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'kota', radius: 0, direction: 0, grade: 0, tunnel: false },

  // Terowongan 2 km (chunk 12..19): satu tikungan tajam R = 500 m (dua chunk).
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 500, direction: 1, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 500, direction: 1, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },
  { sector: 'terowongan', radius: 0, direction: 0, grade: 0, tunnel: true },

  // Teluk 4 km (chunk 20..35): lurus, terbuka, jembatan.
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },
  { sector: 'teluk', radius: 0, direction: 0, grade: 0, tunnel: false },

  // Distrik lama 3 km (chunk 36..47): naik-turun dan tikungan beruntun.
  { sector: 'distrik-lama', radius: 760, direction: 1, grade: 0.03, tunnel: false },
  { sector: 'distrik-lama', radius: 700, direction: 1, grade: 0.035, tunnel: false },
  { sector: 'distrik-lama', radius: 660, direction: -1, grade: 0.02, tunnel: false },
  { sector: 'distrik-lama', radius: 720, direction: -1, grade: 0, tunnel: false },
  { sector: 'distrik-lama', radius: 700, direction: -1, grade: -0.02, tunnel: false },
  { sector: 'distrik-lama', radius: 680, direction: 1, grade: -0.035, tunnel: false },
  { sector: 'distrik-lama', radius: 740, direction: 1, grade: -0.03, tunnel: false },
  { sector: 'distrik-lama', radius: 680, direction: -1, grade: 0, tunnel: false },
  { sector: 'distrik-lama', radius: 760, direction: -1, grade: 0.025, tunnel: false },
  { sector: 'distrik-lama', radius: 700, direction: 1, grade: 0.03, tunnel: false },
  { sector: 'distrik-lama', radius: 660, direction: 1, grade: -0.025, tunnel: false },
  { sector: 'distrik-lama', radius: 720, direction: -1, grade: -0.03, tunnel: false },
];

/** Indeks chunk tabel (0..47) untuk jarak s; rute berulang setiap 12 km. */
export function routeChunkIndexAtS(s: number): number {
  const idx = Math.floor(Math.max(0, s) / ROUTE_CHUNK_LEN);
  return idx % ROUTE_CHUNK_COUNT;
}

export function routeChunkAtS(s: number): RouteChunk {
  return ROUTE_TABLE[routeChunkIndexAtS(s)];
}

export function routeSectorAtS(s: number): TrafficSector {
  return routeChunkAtS(s).sector;
}

export interface RouteSectorSpan {
  readonly sector: TrafficSector;
  readonly nextSector: TrafficSector;
  /** Sisa jarak (m) sampai batas sektor berikutnya. */
  readonly remainingM: number;
}

/** Sektor aktif dan sisa jarak ke batas berikutnya pada rute tetap berulang. */
export function routeSectorSpanAtS(s: number): RouteSectorSpan {
  const sMod = ((Math.max(0, s) % ROUTE_LENGTH) + ROUTE_LENGTH) % ROUTE_LENGTH;
  const idx = Math.min(ROUTE_CHUNK_COUNT - 1, Math.floor(sMod / ROUTE_CHUNK_LEN));
  const sector = ROUTE_TABLE[idx].sector;
  let nextIdx = idx + 1;
  while (nextIdx < ROUTE_CHUNK_COUNT && ROUTE_TABLE[nextIdx].sector === sector) nextIdx++;
  const endS = nextIdx < ROUTE_CHUNK_COUNT ? nextIdx * ROUTE_CHUNK_LEN : ROUTE_LENGTH;
  const nextSector = nextIdx < ROUTE_CHUNK_COUNT ? ROUTE_TABLE[nextIdx].sector : ROUTE_TABLE[0].sector;
  return { sector, nextSector, remainingM: Math.max(0, endS - sMod) };
}
