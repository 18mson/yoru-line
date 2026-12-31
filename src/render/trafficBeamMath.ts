/**
 * Matematika murni kolam cahaya lampu depan NPC (tanpa three).
 * Kolam dibentuk sebagai strip yang mengikuti permukaan jalan (elevasi + tikungan)
 * dengan ketinggian sangat rendah di atas aspal, supaya bidangnya tidak memotong
 * bodi/roda mobil lain (sebelumnya bidang datar diangkat 0,14 m dan memotong
 * separuh bawah roda saat disinari dari belakang).
 */
export const BEAM_SEGMENTS = 12;
/** Tinggi strip di atas permukaan jalan; harus di bawah lantai bodi & tapak ban. */
export const BEAM_LIFT = 0.02;
export const BEAM_VERTS_PER_CAR = (BEAM_SEGMENTS + 1) * 2;
export const BEAM_INDICES_PER_CAR = BEAM_SEGMENTS * 6;

export interface BeamRoadSample {
  x: number;
  z: number;
  y: number;
  nx: number;
  nz: number;
}
export type BeamRoadSampler = (s: number) => BeamRoadSample;

/** Tulis posisi strip satu mobil ke buffer; `sample` null = jalan lurus datar (x = lateral, z = s). */
export function fillBeamStrip(
  out: Float32Array,
  beamIndex: number,
  s0: number,
  s1: number,
  lateral: number,
  width: number,
  sample: BeamRoadSampler | null,
  lift = BEAM_LIFT,
): void {
  const base = beamIndex * BEAM_VERTS_PER_CAR * 3;
  const half = width * 0.5;
  for (let j = 0; j <= BEAM_SEGMENTS; j++) {
    const t = j / BEAM_SEGMENTS;
    const s = s0 + (s1 - s0) * t;
    let cx = 0;
    let cz = s;
    let y = 0;
    let nx = 1;
    let nz = 0;
    if (sample) {
      const sp = sample(s);
      cx = sp.x;
      cz = sp.z;
      y = sp.y;
      nx = sp.nx;
      nz = sp.nz;
    }
    const dl = lateral - half;
    const dr = lateral + half;
    const o = base + j * 6;
    out[o] = cx + dl * nx;
    out[o + 1] = y + lift;
    out[o + 2] = cz + dl * nz;
    out[o + 3] = cx + dr * nx;
    out[o + 4] = y + lift;
    out[o + 5] = cz + dr * nz;
  }
}

/** UV statis untuk semua slot beam: u 0/1 kiri-kanan, v 1 di ujung dekat → 0 di ujung jauh. */
export function fillBeamUvs(out: Float32Array, maxCars: number): void {
  const verts = BEAM_VERTS_PER_CAR;
  for (let b = 0; b < maxCars; b++) {
    for (let j = 0; j <= BEAM_SEGMENTS; j++) {
      const v = 1 - j / BEAM_SEGMENTS;
      const o = (b * verts + j * 2) * 2;
      out[o] = 0;
      out[o + 1] = v;
      out[o + 2] = 1;
      out[o + 3] = v;
    }
  }
}

/** Indeks statis untuk semua slot beam (2 segitiga per segmen). */
export function fillBeamIndices(out: Uint16Array, maxCars: number): void {
  let k = 0;
  for (let b = 0; b < maxCars; b++) {
    const base = b * BEAM_VERTS_PER_CAR;
    for (let j = 0; j < BEAM_SEGMENTS; j++) {
      const a = base + j * 2;
      const c = a + 2;
      out[k++] = a;
      out[k++] = c;
      out[k++] = a + 1;
      out[k++] = a + 1;
      out[k++] = c;
      out[k++] = c + 1;
    }
  }
}
