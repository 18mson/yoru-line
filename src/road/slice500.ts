import { MANIFEST } from '../assets/manifest.data';
import { DEFAULT_SPEC, clamp, type CarSpec, type CarState } from '../physics/car';

/**
 * Spesifikasi geometris potongan jalan tol Jepang 500 m (lapisan 3.1+).
 * Konvensi: +Z = arah maju pemain, +Y = atas, +X = kiri dari sudut pandang pengemudi.
 * Lalu lintas kiri: jalur pemain di X > 0, median di X = 0, arah seberang di X < 0.
 */
export const HIGHWAY = {
  sliceLen: 500,
  lanesPerSide: 3,
  laneWidth: 3.5,
  innerShoulder: 0.75,
  outerShoulder: 1.75,
  medianHalfW: 0.325,
  medianH: 0.9,
  guardrailH: 0.75,
  soundBarrierH: 3.2,
  gantryClearance: 5.8,
  deckThickness: 1.4,
} as const;

/** Jarak sisi dalam pembatas luar dari sumbu jalan (m), sama dengan muka dalam guardrail & sound barrier. */
export const OUTER_BARRIER_X =
  HIGHWAY.medianHalfW +
  HIGHWAY.innerShoulder +
  HIGHWAY.lanesPerSide * HIGHWAY.laneWidth +
  HIGHWAY.outerShoulder; // 13.325 m

const [PLAYER_W, , PLAYER_L] = MANIFEST['car.player'].size;
export const PLAYER_HALF_W = PLAYER_W / 2;
export const PLAYER_HALF_L = PLAYER_L / 2;

/** Pusat X tiap lajur di sisi kiri (jalur pemain, idx 0 = paling dekat median, 2 = paling kiri). */
export function leftLaneCenterX(laneIndex: 0 | 1 | 2): number {
  return (
    HIGHWAY.medianHalfW +
    HIGHWAY.innerShoulder +
    (laneIndex + 0.5) * HIGHWAY.laneWidth
  );
}

/** Pusat X tiap lajur di sisi kanan (arah seberang, X < 0). */
export function rightLaneCenterX(laneIndex: 0 | 1 | 2): number {
  return -leftLaneCenterX(laneIndex);
}

export const SLICE_START = {
  x: leftLaneCenterX(1), // lajur tengah di jalur kiri (X = 6.325 m)
  z: 40,
  psi: 0,
} as const;

const CORNERS: readonly [number, number][] = [
  [PLAYER_HALF_W, PLAYER_HALF_L],
  [-PLAYER_HALF_W, PLAYER_HALF_L],
  [PLAYER_HALF_W, -PLAYER_HALF_L],
  [-PLAYER_HALF_W, -PLAYER_HALF_L],
];

/** Koordinat X keempat sudut bodi mobil di dunia, memperhitungkan yaw `psi`. */
export function carCornerXs(x: number, psi: number, halfW = PLAYER_HALF_W, halfL = PLAYER_HALF_L): [number, number, number, number] {
  const sp = Math.sin(psi);
  const cp = Math.cos(psi);
  return [
    x + halfL * sp + halfW * cp,
    x + halfL * sp - halfW * cp,
    x - halfL * sp + halfW * cp,
    x - halfL * sp - halfW * cp,
  ];
}

/** Info kontak tembok pada satu langkah (Fase 6.1); normal mengarah ke dalam jalan. */
export interface WallContact {
  hit: boolean;
  /** Titik kontak dunia. */
  x: number;
  z: number;
  nx: number;
  nz: number;
  impactKmh: number;
  slideKmh: number;
}

export function emptyWallContact(): WallContact {
  return { hit: false, x: 0, z: 0, nx: 0, nz: 0, impactKmh: 0, slideKmh: 0 };
}

export function resetWallContact(out: WallContact | undefined): void {
  if (!out) return;
  out.hit = false;
  out.x = 0;
  out.z = 0;
  out.nx = 0;
  out.nz = 0;
  out.impactKmh = 0;
  out.slideKmh = 0;
}

/**
 * Tabrakan 4 sudut kotak mobil (ukuran dari manifest) terhadap median (±0.325 m)
 * dan pembatas luar (±13.325 m). Impuls diterapkan di titik kontak sehingga mobil
 * berputar sejajar dinding tanpa mental atau tersangkut.
 */
export function collideSlice500(S: CarState, spec: CarSpec = DEFAULT_SPEC, contact?: WallContact): void {
  resetWallContact(contact);
  const sp = Math.sin(S.psi);
  const cp = Math.cos(S.psi);
  const minX = S.x >= 0 ? HIGHWAY.medianHalfW : -OUTER_BARRIER_X;
  const maxX = S.x >= 0 ? OUTER_BARRIER_X : -HIGHWAY.medianHalfW;

  let wnx = 0; // normal dinding mengarah ke dalam jalan
  let penMax = 0;
  const hits: { rx: number; rz: number; pen: number }[] = [];

  for (const [lx, lz] of CORNERS) {
    const rx = lz * sp + lx * cp;
    const rz = lz * cp - lx * sp;
    const cx = S.x + rx;
    if (cx < minX) {
      const pen = minX - cx;
      hits.push({ rx, rz, pen });
      if (pen > penMax) { penMax = pen; wnx = 1; }
    } else if (cx > maxX) {
      const pen = cx - maxX;
      hits.push({ rx, rz, pen });
      if (pen > penMax) { penMax = pen; wnx = -1; }
    }
  }

  if (penMax <= 0) return;

  // Proyeksi posisi agar tidak ada satu pun sudut melewati dinding
  S.x += wnx * penMax;

  // Titik kontak = rata-rata sudut terdalam (menghindari torsi palsu saat sejajar dinding)
  let rx = 0;
  let rz = 0;
  let count = 0;
  for (const h of hits) {
    if (h.pen >= penMax - 0.02) {
      rx += h.rx;
      rz += h.rz;
      count++;
    }
  }
  rx /= count;
  rz /= count;
  const contactX = S.x - wnx * penMax + rx;
  const contactZ = S.z + rz;

  let vx = S.u * sp + S.v * cp;
  let vz = S.u * cp - S.v * sp;
  const vpx = vx + S.r * rz;
  const vpz = vz - S.r * rx;
  const vn = vpx * wnx;
  if (contact) {
    contact.hit = true;
    contact.x = contactX;
    contact.z = contactZ;
    contact.nx = wnx;
    contact.nz = 0;
    contact.impactKmh = Math.max(0, -vn) * 3.6;
    contact.slideKmh = Math.abs(vpz) * 3.6;
  }

  if (vn < 0) {
    const M = spec.mass;
    const IZ = spec.yawInertia;
    const e = 0.05; // restitusi rendah agar tidak mental keras
    const invMassN = 1 / M + (rz * rz) / IZ;
    const jn = (-(1 + e) * vn) / invMassN;

    const invMassT = 1 / M + (rx * rx) / IZ;
    const muWall = 0.15; // gesekan rendah agar meluncur sejajar tanpa tersangkut
    const jt = clamp(-vpz / invMassT, -muWall * jn, muWall * jn);

    vx += (jn * wnx) / M;
    vz += jt / M;
    S.r += (rz * (jn * wnx) - rx * jt) / IZ;

    S.u = vx * sp + vz * cp;
    S.v = vx * cp - vz * sp;
  }
}
