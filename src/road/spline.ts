import { DEFAULT_SPEC, clamp, type CarSpec, type CarState } from '../physics/car';
import type { TrafficSector } from '../traffic/director';
import { ROUTE_CHUNK_COUNT, ROUTE_TABLE } from './route';
import { HIGHWAY, OUTER_BARRIER_X, carCornerXs, resetWallContact, type WallContact } from './slice500';

/**
 * Generator & evaluator spline jalan tol ber-elevasi halus (Langkah 4.1 + 4.5, murni tanpa three.js).
 *
 * Konvensi koordinat (sama dengan slice500.ts):
 * - s = jarak busur sepanjang garis tengah jalan (m), dimulai dari s = 0 di (0, 0) arah +Z (yaw = 0).
 * - T(s) = (sin(yaw), cos(yaw)) arah maju, N(s) = (cos(yaw), -sin(yaw)) arah kiri (+X saat yaw = 0).
 * - Titik dunia P(s, d) = (x(s) + d * nx(s), z(s) + d * nz(s)).
 *
 * Radius minimum tikungan di 200 km/jam (55,56 m/s):
 * - Dengan DEFAULT_TUNING.grip = 1,1 (a_lat_max ~ 11,57 m/s^2 termasuk downforce),
 *   batas fisik ban R_grip = v^2 / a_lat_max ~ 267 m.
 * - Dengan margin aman jalan tol (a_lat <= 0,63 g ~ 6,17 m/s^2, steer ~ 19% di 200 km/jam),
 *   dipilih MIN_CURVE_RADIUS = 500 m (rentang generator 500..950 m).
 */
export const MIN_CURVE_RADIUS = 500;
export const MAX_CURVE_RADIUS = 950;
export const CHUNK_LEN = 250;
export const SAMPLE_STEP = 2.0;
/** Gradien elevasi maksimum (4%) dan minimum saat chunk ber-elevasi. */
export const MAX_GRADE = 0.04;
export const MIN_GRADE = 0.02;

/** Penanda terowongan berkala: chunk 4, 10, 16, ... (satu chunk 250 m tiap 6 chunk). */
export const TUNNEL_FIRST_CHUNK = 4;
export const TUNNEL_CHUNK_PERIOD = 6;
/** Lebar setengah ruang dalam terowongan (sedikit di dalam tepi dek agar tanpa celah/z-fight). */
export const TUNNEL_HALF_WIDTH = OUTER_BARRIER_X + 0.69;
export const TUNNEL_WALL_HEIGHT = 4.2;
export const TUNNEL_ARCH_RISE = 3.4;
/** Offset lateral lampu strip atap internal (m). */
export const TUNNEL_LIGHT_LATERAL = 5.8;
/** Jarak transisi fog/cahaya di sekitar mulut terowongan (m). */
export const TUNNEL_BLEND_FADE = 20;

export type SegmentKind = 'straight' | 'curve';

/** Siklus sektor dev untuk generator acak (hanya ?dev=1); rute tetap memakai tabel eksplisit. */
const DEV_SECTOR_CYCLE: readonly TrafficSector[] = ['kota', 'distrik-lama', 'teluk', 'kota'];

export interface SplineSegment {
  index: number;
  kind: SegmentKind;
  s0: number;
  s1: number;
  /** Kelengkungan puncak bertanda (1/R, rad/m); >0 belok kanan/kiri sesuai konvensi yaw. */
  peakCurvature: number;
  /** Gradien elevasi puncak bertanda (dy/ds, tanpa dimensi); 0 = chunk datar. */
  peakGrade: number;
  /** True bila chunk ini dibungkus dinding + atap terowongan. */
  tunnel: boolean;
  /** Sektor rute tetap (atau sektor siklus dev untuk generator acak). */
  sector: TrafficSector;
}

/** Tinggi langit-langit melengkung terowongan pada offset lateral d (m di atas permukaan jalan). */
export function tunnelCeilingHeight(d: number): number {
  const q = Math.min(1, Math.abs(d) / TUNNEL_HALF_WIDTH);
  return TUNNEL_WALL_HEIGHT + TUNNEL_ARCH_RISE * Math.sqrt(Math.max(0, 1 - q * q));
}

/** Aturan deterministik segmen terowongan berkala; jalan straightOnly tetap bebas terowongan. */
export function isTunnelChunk(index: number, straightOnly: boolean): boolean {
  if (straightOnly || index < TUNNEL_FIRST_CHUNK) return false;
  return (index - TUNNEL_FIRST_CHUNK) % TUNNEL_CHUNK_PERIOD === 0;
}

export interface SplineSample {
  s: number;
  x: number;
  z: number;
  /** Elevasi permukaan jalan di s (m). */
  y: number;
  /** Kemiringan dy/ds (tanpa dimensi). */
  slope: number;
  /** Sudut pitch jalan atan(slope) (rad). */
  pitch: number;
  yaw: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  curvature: number;
}

export interface SplineProjection {
  s: number;
  d: number;
  sample: SplineSample;
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Kurva kelengkungan raised-cosine: 0 di awal/akhir segmen (C2-kontinu antar segmen),
 * mencapai peakCurvature di tengah segmen.
 */
export function segmentCurvatureAt(seg: SplineSegment, s: number): number {
  if (seg.kind === 'straight' || seg.peakCurvature === 0) return 0;
  const len = seg.s1 - seg.s0;
  if (len <= 0) return 0;
  const t = Math.max(0, Math.min(1, (s - seg.s0) / len));
  return seg.peakCurvature * 0.5 * (1 - Math.cos(2 * Math.PI * t));
}

/** Gradien elevasi raised-cosine: 0 di batas chunk (C1 kontinu), puncak di tengah. */
export function segmentGradeAt(seg: SplineSegment, s: number): number {
  if (seg.peakGrade === 0) return 0;
  const len = seg.s1 - seg.s0;
  if (len <= 0) return 0;
  const t = Math.max(0, Math.min(1, (s - seg.s0) / len));
  return seg.peakGrade * 0.5 * (1 - Math.cos(2 * Math.PI * t));
}

export type RoadRouteMode = 'fixed' | 'random';

export interface RoadSplineOptions {
  seed?: number;
  /** Jika true, seluruh segmen memiliki kelengkungan 0 (ekuivalen jalan lurus slice500). */
  straightOnly?: boolean;
  /** Profil elevasi Y(s) (Langkah 4.5); default true, false = jalan datar Y = 0. */
  elevation?: boolean;
  /** Jumlah chunk awal yang di-generate (masing-masing CHUNK_LEN = 250 m). */
  initialChunks?: number;
  /** 'fixed' (default) = tabel rute 12 km berulang; 'random' = generator acak ?dev=1. */
  route?: RoadRouteMode;
}

/**
 * Rangkaian segmen spline deterministik berbasis seed, mendukung penambahan chunk ke depan
 * dengan jaminan kontinuitas posisi, yaw, dan kelengkungan (k = 0 di setiap batas chunk).
 */
export class RoadSpline {
  readonly seed: number;
  readonly straightOnly: boolean;
  readonly elevation: boolean;
  readonly routeMode: RoadRouteMode;
  readonly segments: SplineSegment[] = [];
  private readonly samples: SplineSample[] = [];
  private curX = 0;
  private curZ = 0;
  private curY = 0;
  private curYaw = 0;
  private curS = 0;
  private lastDir = 1;
  originX = 0;
  originZ = 0;

  constructor(opts: RoadSplineOptions = {}) {
    this.seed = opts.seed ?? 2026;
    this.straightOnly = opts.straightOnly ?? false;
    this.elevation = opts.elevation ?? true;
    this.routeMode = opts.route ?? 'fixed';
    this.samples.push({
      s: 0, x: 0, z: 0, y: 0, slope: 0, pitch: 0, yaw: 0, tx: 0, tz: 1, nx: 1, nz: 0, curvature: 0,
    });
    const count = opts.initialChunks ?? 8;
    for (let i = 0; i < count; i++) this.appendChunk();
  }

  get totalLength(): number {
    return this.curS;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  /** Geser seluruh koordinat spline secara lokal sebesar (-dx, -dz) untuk floating origin. */
  shiftOrigin(dx: number, dz: number): void {
    if (dx === 0 && dz === 0) return;
    this.originX += dx;
    this.originZ += dz;
    this.curX -= dx;
    this.curZ -= dz;
    for (let i = 0; i < this.samples.length; i++) {
      this.samples[i].x -= dx;
      this.samples[i].z -= dz;
    }
  }

  /** Tambah satu segmen/chunk sepanjang CHUNK_LEN dari ujung spline saat ini. */
  appendChunk(): SplineSegment {
    const index = this.segments.length;

    let kind: SegmentKind = 'straight';
    let peakCurvature = 0;
    let peakGrade = 0;
    let tunnel = false;
    let sector: TrafficSector;

    if (this.routeMode === 'fixed') {
      const chunk = ROUTE_TABLE[index % ROUTE_CHUNK_COUNT];
      sector = chunk.sector;
      if (!this.straightOnly && chunk.direction !== 0 && chunk.radius > 0) {
        kind = 'curve';
        peakCurvature = chunk.direction / chunk.radius;
      }
      if (this.elevation && !this.straightOnly) peakGrade = chunk.grade;
      tunnel = !this.straightOnly && chunk.tunnel;
    } else {
      const rnd = mulberry32((this.seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);
      // Chunk pertama (s = 0..250) selalu lurus agar spawn pemain bersih, setelahnya acak lurus/tikungan
      if (!this.straightOnly && index > 0 && rnd() < 0.65) {
        kind = 'curve';
        const radius = MIN_CURVE_RADIUS + rnd() * (MAX_CURVE_RADIUS - MIN_CURVE_RADIUS);
        const dir = rnd() < 0.7 ? -this.lastDir : this.lastDir;
        this.lastDir = dir;
        peakCurvature = dir / radius;
      }
      // Profil elevasi: chunk 0 datar (spawn bersih); setelahnya acak naik/turun landai.
      // Cenderung kembali ke 0 agar elevasi tidak melayang jauh setelah puluhan km.
      tunnel = isTunnelChunk(index, this.straightOnly);
      // Terowongan selalu datar agar tidak berada di transisi elevasi curam.
      if (this.elevation && !this.straightOnly && !tunnel && index > 0 && rnd() < 0.75) {
        const mag = MIN_GRADE + rnd() * (MAX_GRADE - MIN_GRADE);
        const sign = this.curY > 6 ? -1 : this.curY < -6 ? 1 : rnd() < 0.5 ? -1 : 1;
        peakGrade = sign * mag;
      }
      sector = tunnel ? 'terowongan' : DEV_SECTOR_CYCLE[Math.floor(index / 3) % DEV_SECTOR_CYCLE.length];
    }

    const seg: SplineSegment = {
      index,
      kind,
      s0: this.curS,
      s1: this.curS + CHUNK_LEN,
      peakCurvature,
      peakGrade,
      tunnel,
      sector,
    };
    this.segments.push(seg);

    // Integrasi RK4 tiap SAMPLE_STEP (2 m) supaya drift posisi/sudut sangat kecil
    const steps = Math.round(CHUNK_LEN / SAMPLE_STEP);
    const ds = CHUNK_LEN / steps;
    for (let i = 0; i < steps; i++) {
      const sA = seg.s0 + i * ds;
      const sM = sA + ds * 0.5;
      const sB = sA + ds;

      const k1 = segmentCurvatureAt(seg, sA);
      const k2 = segmentCurvatureAt(seg, sM);
      const k4 = segmentCurvatureAt(seg, sB);
      const g1 = segmentGradeAt(seg, sA);
      const g2 = segmentGradeAt(seg, sM);
      const g4 = segmentGradeAt(seg, sB);

      const y1 = this.curYaw;
      const y2 = y1 + 0.5 * ds * k1;
      const y3 = y1 + 0.5 * ds * k2;
      const y4 = y1 + ds * k2;

      this.curX += (ds / 6) * (Math.sin(y1) + 2 * Math.sin(y2) + 2 * Math.sin(y3) + Math.sin(y4));
      this.curZ += (ds / 6) * (Math.cos(y1) + 2 * Math.cos(y2) + 2 * Math.cos(y3) + Math.cos(y4));
      this.curYaw += (ds / 6) * (k1 + 4 * k2 + k4);
      this.curY += (ds / 6) * (g1 + 4 * g2 + g4);
      this.curS = sB;

      this.samples.push({
        s: this.curS,
        x: this.curX,
        z: this.curZ,
        y: this.curY,
        slope: g4,
        pitch: Math.atan(g4),
        yaw: this.curYaw,
        tx: Math.sin(this.curYaw),
        tz: Math.cos(this.curYaw),
        nx: Math.cos(this.curYaw),
        nz: -Math.sin(this.curYaw),
        curvature: k4,
      });
    }

    return seg;
  }

  /** Evaluasi posisi, tangent, dan normal jalan pada panjang busur s dalam O(1). */
  sampleAt(s: number): SplineSample {
    const clampedS = Math.max(0, Math.min(this.curS, s));
    const exactIdx = clampedS / SAMPLE_STEP;
    const i0 = Math.min(this.samples.length - 2, Math.floor(exactIdx));
    const t = exactIdx - i0;
    const a = this.samples[i0];
    const b = this.samples[i0 + 1];
    const yaw = a.yaw + (b.yaw - a.yaw) * t;
    // Hermite kubik untuk elevasi memakai slope ujung agar y(s) tetap C1.
    const t2 = t * t;
    const t3 = t2 * t;
    const h = SAMPLE_STEP;
    const y =
      (2 * t3 - 3 * t2 + 1) * a.y +
      (t3 - 2 * t2 + t) * h * a.slope +
      (-2 * t3 + 3 * t2) * b.y +
      (t3 - t2) * h * b.slope;
    const slope =
      ((6 * t2 - 6 * t) * a.y +
        (3 * t2 - 4 * t + 1) * h * a.slope +
        (-6 * t2 + 6 * t) * b.y +
        (3 * t2 - 2 * t) * h * b.slope) / h;
    return {
      s: clampedS,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      y,
      slope,
      pitch: Math.atan(slope),
      yaw,
      tx: Math.sin(yaw),
      tz: Math.cos(yaw),
      nx: Math.cos(yaw),
      nz: -Math.sin(yaw),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
    };
  }

  /**
   * Faktor interior terowongan pada posisi s: 0 di luar, 1 di dalam, dengan transisi
   * smoothstep selebar 2*fade di sekitar mulut masuk/keluar (0,5 tepat di bidang portal).
   */
  tunnelBlendAt(s: number, fade = TUNNEL_BLEND_FADE): number {
    if (fade <= 0) {
      for (const seg of this.segments) {
        if (seg.tunnel && s >= seg.s0 && s <= seg.s1) return 1;
      }
      return 0;
    }
    const smooth = (x: number) => {
      const t = Math.max(0, Math.min(1, x));
      return t * t * (3 - 2 * t);
    };
    let best = 0;
    let runStart = -1;
    let runEnd = -1;
    const evalRun = () => {
      const enter = smooth((s - runStart + fade) / (2 * fade));
      const exit = 1 - smooth((s - runEnd + fade) / (2 * fade));
      return enter * exit;
    };
    for (const seg of this.segments) {
      if (!seg.tunnel) continue;
      if (runStart < 0) {
        runStart = seg.s0;
        runEnd = seg.s1;
      } else if (seg.s0 <= runEnd + 1e-6) {
        runEnd = seg.s1;
      } else {
        best = Math.max(best, evalRun());
        runStart = seg.s0;
        runEnd = seg.s1;
      }
    }
    if (runStart >= 0) best = Math.max(best, evalRun());
    return best;
  }

  /**
   * Proyeksi titik dunia (x, z) ke koordinat lokal spline (s, d).
   * Menggunakan jendela pencarian lokal di sekitar hintS (O(1) saat berkendara normal).
   */
  project(x: number, z: number, hintS?: number): SplineProjection {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    const startIdx = hintS !== undefined
      ? Math.max(0, Math.floor(hintS / SAMPLE_STEP) - 25)
      : 0;
    const endIdx = hintS !== undefined
      ? Math.min(this.samples.length - 1, Math.ceil(hintS / SAMPLE_STEP) + 25)
      : this.samples.length - 1;

    for (let i = startIdx; i <= endIdx; i++) {
      const p = this.samples[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    const base = this.samples[bestIdx];
    const dx = x - base.x;
    const dz = z - base.z;
    const along = dx * base.tx + dz * base.tz;
    const s = Math.max(0, Math.min(this.curS, base.s + along));
    const sample = this.sampleAt(s);
    const rx = x - sample.x;
    const rz = z - sample.z;
    const d = rx * sample.nx + rz * sample.nz;
    return { s, d, sample };
  }
}

/**
 * Tabrakan 4 sudut OBB mobil terhadap median & pembatas luar di koordinat spline (s, d).
 * Pada kelengkungan 0, hasilnya identik dengan collideSlice500.
 */
export function collideSpline(
  S: CarState,
  spline: RoadSpline,
  hintS?: number,
  spec: CarSpec = DEFAULT_SPEC,
  contact?: WallContact,
): number {
  resetWallContact(contact);
  const proj = spline.project(S.x, S.z, hintS);
  const { sample, d } = proj;
  const minD = d >= 0 ? HIGHWAY.medianHalfW : -OUTER_BARRIER_X;
  const maxD = d >= 0 ? OUTER_BARRIER_X : -HIGHWAY.medianHalfW;

  const sp = Math.sin(S.psi);
  const cp = Math.cos(S.psi);
  const localPsi = S.psi - sample.yaw;
  const cornersD = carCornerXs(d, localPsi);

  const halfWVal = 1.77 / 2;
  const halfLVal = 3.91 / 2;
  const localCorners: readonly [number, number][] = [
    [halfWVal, halfLVal],
    [-halfWVal, halfLVal],
    [halfWVal, -halfLVal],
    [-halfWVal, -halfLVal],
  ];

  let wnd = 0; // normal dinding sepanjang N(s) (mengarah ke dalam lajur)
  let penMax = 0;
  const hits: { rx: number; rz: number; pen: number }[] = [];

  for (let i = 0; i < 4; i++) {
    const cd = cornersD[i];
    const [lx, lz] = localCorners[i];
    const rx = lz * sp + lx * cp;
    const rz = lz * cp - lx * sp;
    if (cd < minD) {
      const pen = minD - cd;
      hits.push({ rx, rz, pen });
      if (pen > penMax) { penMax = pen; wnd = 1; }
    } else if (cd > maxD) {
      const pen = cd - maxD;
      hits.push({ rx, rz, pen });
      if (pen > penMax) { penMax = pen; wnd = -1; }
    }
  }

  if (penMax <= 0) return proj.s;

  const wnx = wnd * sample.nx;
  const wnz = wnd * sample.nz;
  const wtx = sample.tx;
  const wtz = sample.tz;
  const prevX = S.x;
  const prevZ = S.z;
  S.x += wnx * penMax;
  S.z += wnz * penMax;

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

  let vx = S.u * sp + S.v * cp;
  let vz = S.u * cp - S.v * sp;
  const vpx = vx + S.r * rz;
  const vpz = vz - S.r * rx;
  const vn = vpx * wnx + vpz * wnz;
  if (contact) {
    contact.hit = true;
    contact.x = prevX + rx;
    contact.z = prevZ + rz;
    contact.nx = wnx;
    contact.nz = wnz;
    contact.impactKmh = Math.max(0, -vn) * 3.6;
    contact.slideKmh = Math.abs(vpx * wtx + vpz * wtz) * 3.6;
  }

  if (vn < 0) {
    const M = spec.mass;
    const IZ = spec.yawInertia;
    const e = 0.05;
    const rCrossN = rx * wnz - rz * wnx;
    const rCrossT = rx * wtz - rz * wtx;
    const invMassN = 1 / M + (rCrossN * rCrossN) / IZ;
    const jn = (-(1 + e) * vn) / invMassN;

    const vt = vpx * wtx + vpz * wtz;
    const invMassT = 1 / M + (rCrossT * rCrossT) / IZ;
    const muWall = 0.15;
    const jt = clamp(-vt / invMassT, -muWall * jn, muWall * jn);

    vx += (jn * wnx + jt * wtx) / M;
    vz += (jn * wnz + jt * wtz) / M;
    S.r += -(jn * rCrossN + jt * rCrossT) / IZ;

    S.u = vx * sp + vz * cp;
    S.v = vx * cp - vz * sp;
  }

  return proj.s;
}
