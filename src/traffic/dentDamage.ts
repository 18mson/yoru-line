/**
 * Penyok/deformasi bodi visual (Fase 6.6 lanjutan), murni tanpa three.js.
 * Koordinat lokal mobil mengikuti lampDamage.ts: +X = kiri, +Y = atas, +Z = depan.
 * Kerusakan hanya visual (tidak menyentuh fisika/tuning).
 */
export const DENT_MIN_KMH = 8;
export const DENT_FULL_KMH = 70;
export const DENT_RADIUS = 0.62;
export const DENT_MIN_DEPTH = 0.045;
export const DENT_MAX_DEPTH = 0.2;
export const DENT_MERGE_DIST = 0.35;
export const DENT_HIT_Y = 0.55;
export const MAX_PLAYER_DENTS = 6;
export const MAX_NPC_DENTS = 2;

export interface Dent {
  x: number;
  y: number;
  z: number;
  /** Arah dorong ke dalam bodi (satuan, ruang lokal mobil). */
  nx: number;
  ny: number;
  nz: number;
  radius: number;
  depth: number;
}

export function emptyDent(): Dent {
  return { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, radius: DENT_RADIUS, depth: 0 };
}

export function writeDent(dst: Dent, src: Dent): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.nx = src.nx;
  dst.ny = src.ny;
  dst.nz = src.nz;
  dst.radius = src.radius;
  dst.depth = src.depth;
}

/** Kedalaman penyok dari kecepatan relatif normal (km/jam); 0 di bawah ambang. */
export function dentDepthForImpact(impactKmh: number): number {
  const v = Math.abs(impactKmh);
  if (v < DENT_MIN_KMH) return 0;
  const t = Math.min(1, (v - DENT_MIN_KMH) / (DENT_FULL_KMH - DENT_MIN_KMH));
  return DENT_MAX_DEPTH * (0.25 + 0.75 * Math.sqrt(t));
}

/** Buat penyok dari titik kontak & arah dorong lokal (horizontal). Null bila terlalu pelan. */
export function makeContactDent(
  localX: number,
  localZ: number,
  dirLocalX: number,
  dirLocalZ: number,
  impactKmh: number,
  height = DENT_HIT_Y,
  radius = DENT_RADIUS,
): Dent | null {
  const depth = dentDepthForImpact(impactKmh);
  if (depth <= 0) return null;
  const len = Math.hypot(dirLocalX, dirLocalZ);
  if (!(len > 1e-6)) return null;
  return {
    x: localX,
    y: height,
    z: localZ,
    nx: dirLocalX / len,
    ny: 0,
    nz: dirLocalZ / len,
    radius: Math.max(0.1, radius),
    depth,
  };
}

/** Bobot permukaan (0..1) pada titik lokal terhadap satu penyok; smoothstep radial 3D. */
export function dentFalloff(dent: Dent, x: number, y: number, z: number): number {
  const dx = x - dent.x;
  const dy = y - dent.y;
  const dz = z - dent.z;
  const dist = Math.hypot(dx, dy, dz);
  const radius = Math.max(1e-4, dent.radius);
  const t = Math.max(0, Math.min(1, 1 - dist / radius));
  return t * t * (3 - 2 * t);
}

/** Vektor perpindahan visual (meter) pada titik lokal akibat satu penyok. */
export function dentDisplacement(dent: Dent, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const w = dentFalloff(dent, x, y, z) * dent.depth;
  return { x: dent.nx * w, y: dent.ny * w, z: dent.nz * w };
}

/**
 * Tambahkan penyok ke daftar (in-place): gabungkan bila berdekatan & searah,
 * batasi jumlah slot; bila penuh ganti penyok terdangkal hanya jika yang baru lebih dalam.
 */
export function addDent(dents: Dent[], incoming: Dent, maxCount: number): void {
  if (!(incoming.depth > 0) || maxCount <= 0) return;
  let nearest: Dent | null = null;
  let nearestDist = Infinity;
  for (const d of dents) {
    const dist = Math.hypot(d.x - incoming.x, d.z - incoming.z);
    const dot = d.nx * incoming.nx + d.ny * incoming.ny + d.nz * incoming.nz;
    if (dist <= DENT_MERGE_DIST && dot >= 0.25 && dist < nearestDist) {
      nearest = d;
      nearestDist = dist;
    }
  }
  if (nearest) {
    const wOld = Math.max(1e-4, nearest.depth);
    const wNew = Math.max(1e-4, incoming.depth);
    const total = wOld + wNew;
    nearest.x = (nearest.x * wOld + incoming.x * wNew) / total;
    nearest.y = (nearest.y * wOld + incoming.y * wNew) / total;
    nearest.z = (nearest.z * wOld + incoming.z * wNew) / total;
    let nx = nearest.nx * wOld + incoming.nx * wNew;
    let ny = nearest.ny * wOld + incoming.ny * wNew;
    let nz = nearest.nz * wOld + incoming.nz * wNew;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      nx /= len; ny /= len; nz /= len;
      nearest.nx = nx;
      nearest.ny = ny;
      nearest.nz = nz;
    }
    nearest.depth = Math.min(DENT_MAX_DEPTH, nearest.depth + incoming.depth * 0.6);
    nearest.radius = Math.max(nearest.radius, incoming.radius);
    return;
  }
  if (dents.length < maxCount) {
    dents.push({ ...incoming });
    return;
  }
  let weakestIdx = 0;
  for (let i = 1; i < dents.length; i++) {
    if (dents[i].depth < dents[weakestIdx].depth) weakestIdx = i;
  }
  if (incoming.depth > dents[weakestIdx].depth) {
    writeDent(dents[weakestIdx], incoming);
  }
}
