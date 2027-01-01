import { MANIFEST, type AssetId } from '../assets/manifest.data';
import { DEFAULT_SPEC, clamp, type CarSpec, type CarState } from '../physics/car';
import type { RoadSpline } from '../road/spline';
import { HIT_MIN_KMH } from './collisionEvents';
import { MAX_NPC_DENTS, addDent, makeContactDent } from './dentDamage';
import { LAMP_BREAK_MIN_KMH, applyLampDamage, worldOffsetToLocal } from './lampDamage';
import type { TrafficCar } from './traffic';

/** Ambang benturan keras: kecepatan relatif normal >= 35 km/jam memicu akhir run. */
export const HARD_CRASH_KMH = 35;
/** Broad-phase: hanya NPC dengan |s_npc - s_pemain| < 12 m yang diuji SAT. */
export const COLLISION_BROADPHASE_S = 12;

/** Massa perkiraan tiap model (kg) untuk impuls dan pembagian koreksi penetrasi. */
export const TRAFFIC_MASS_KG: Record<AssetId, number> = {
  'car.player': 1300,
  'car.compact': 1100,
  'car.coupe': 1400,
  'car.hatchback': 1200,
  'car.minivan': 1850,
  'car.offroad': 2050,
  'car.pickup': 2150,
  'car.sedan': 1450,
  'car.sport': 1350,
  'car.suv': 1900,
  'car.wagon': 1550,
};

export interface Obb2D {
  x: number;
  z: number;
  halfW: number;
  halfL: number;
  yaw: number;
}

export interface ObbHit {
  /** Normal satuan dari OBB a menuju OBB b. */
  nx: number;
  nz: number;
  /** Kedalaman penetrasi minimum (m). */
  penetration: number;
  /** Titik kontak perkiraan di bidang (x, z). */
  contactX: number;
  contactZ: number;
}

export interface TrafficCollisionContext {
  /** Posisi busur pemain saat langkah fisika ini (m). */
  playerS: number;
  /** Spline aktif; undefined = potongan lurus slice500 (x = d, z = s). */
  spline?: RoadSpline;
  playerSpec?: CarSpec;
  playerHalfW?: number;
  playerHalfL?: number;
  hardCrashKmh?: number;
  /** Fase 6.5: aktifkan reaksi wreck NPC (default true). */
  wreckEnabled?: boolean;
  /** Fase 6.6: aktifkan lampu NPC pecah saat benturan (default true). */
  damageEnabled?: boolean;
}

export interface TrafficContact {
  carId: number;
  /** Titik kontak dunia (x, z). */
  x: number;
  z: number;
  /** Normal satuan yang mendorong pemain menjauh dari NPC. */
  nx: number;
  nz: number;
  impactKmh: number;
  /** Kecepatan relatif tangensial (geser) saat kontak, km/jam. */
  slideKmh: number;
  hard: boolean;
}

export interface TrafficCollisionResult {
  hit: boolean;
  hard: boolean;
  /** Kecepatan relatif normal benturan terbesar pada langkah ini (km/jam). */
  impactKmh: number;
  /** ID mobil NPC yang bertabrakan (bila ada). */
  carId: number | null;
  /** Semua kontak pada langkah ini (bisa lebih dari satu NPC). */
  contacts: TrafficContact[];
}

interface BodyPose {
  obb: Obb2D;
  /** Kecepatan dunia pusat (m/s). */
  vx: number;
  vz: number;
  yawRate: number;
  /** Arah tangent +s dan kelengkungan lokal untuk mengubah impuls NPC ke c.v. */
  tx: number;
  tz: number;
  /** Normal lateral +d untuk dorongan lateral wreck. */
  nx: number;
  nz: number;
}

function forwardAxis(yaw: number): readonly [number, number] {
  return [Math.sin(yaw), Math.cos(yaw)];
}

function leftAxis(yaw: number): readonly [number, number] {
  return [Math.cos(yaw), -Math.sin(yaw)];
}

/** Keempat sudut OBB di dunia: [depan-kiri, depan-kanan, belakang-kiri, belakang-kanan]. */
export function obbCorners(o: Obb2D): [number, number][] {
  const s = Math.sin(o.yaw);
  const c = Math.cos(o.yaw);
  const out: [number, number][] = [];
  for (const [lx, lz] of [
    [o.halfW, o.halfL],
    [-o.halfW, o.halfL],
    [o.halfW, -o.halfL],
    [-o.halfW, -o.halfL],
  ] as const) {
    out.push([o.x + lz * s + lx * c, o.z + lz * c - lx * s]);
  }
  return out;
}

function projectRadius(o: Obb2D, ax: number, az: number): number {
  const [fx, fz] = forwardAxis(o.yaw);
  const [lx, lz] = leftAxis(o.yaw);
  return o.halfL * Math.abs(fx * ax + fz * az) + o.halfW * Math.abs(lx * ax + lz * az);
}

function pointInsideObb(px: number, pz: number, o: Obb2D, eps = 1e-5): boolean {
  const [lx, lz] = leftAxis(o.yaw);
  const [fx, fz] = forwardAxis(o.yaw);
  const dx = px - o.x;
  const dz = pz - o.z;
  const localW = dx * lx + dz * lz;
  const localL = dx * fx + dz * fz;
  return Math.abs(localW) <= o.halfW + eps && Math.abs(localL) <= o.halfL + eps;
}

function supportPoint(o: Obb2D, dx: number, dz: number): [number, number] {
  const [fx, fz] = forwardAxis(o.yaw);
  const [lx, lz] = leftAxis(o.yaw);
  const sf = fx * dx + fz * dz >= 0 ? 1 : -1;
  const sl = lx * dx + lz * dz >= 0 ? 1 : -1;
  return [
    o.x + sf * o.halfL * fx + sl * o.halfW * lx,
    o.z + sf * o.halfL * fz + sl * o.halfW * lz,
  ];
}

/**
 * Deteksi tabrakan OBB-vs-OBB 2D dengan Separating Axis Theorem (4 sumbu: depan & samping tiap mobil).
 * Mengembalikan normal dari a ke b, kedalaman penetrasi, dan titik kontak perkiraan.
 */
export function obbOverlap(a: Obb2D, b: Obb2D): ObbHit | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const [fax, faz] = forwardAxis(a.yaw);
  const [lax, laz] = leftAxis(a.yaw);
  const [fbx, fbz] = forwardAxis(b.yaw);
  const [lbx, lbz] = leftAxis(b.yaw);

  let minOverlap = Infinity;
  let nx = 0;
  let nz = 0;
  const axes: readonly (readonly [number, number])[] = [
    [fax, faz], [lax, laz], [fbx, fbz], [lbx, lbz],
  ];
  for (const [ax, az] of axes) {
    const rA = projectRadius(a, ax, az);
    const rB = projectRadius(b, ax, az);
    const dist = dx * ax + dz * az;
    const overlap = rA + rB - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = dist < 0 ? -1 : 1;
      nx = ax * sign;
      nz = az * sign;
    }
  }

  // Titik kontak: rata-rata sudut yang berada di dalam OBB lawan.
  const va = obbCorners(a);
  const vb = obbCorners(b);
  let cx = 0;
  let cz = 0;
  let count = 0;
  for (const [px, pz] of va) {
    if (pointInsideObb(px, pz, b)) { cx += px; cz += pz; count++; }
  }
  for (const [px, pz] of vb) {
    if (pointInsideObb(px, pz, a)) { cx += px; cz += pz; count++; }
  }
  if (count === 0) {
    // Fallback (mis. persilangan murni tanpa sudut di dalam): tengah dua titik support.
    const [sax, saz] = supportPoint(a, nx, nz);
    const [sbx, sbz] = supportPoint(b, -nx, -nz);
    cx = (sax + sbx) * 0.5;
    cz = (saz + sbz) * 0.5;
    count = 1;
  }

  return {
    nx,
    nz,
    penetration: minOverlap,
    contactX: cx / count,
    contactZ: cz / count,
  };
}

function pointSegDist2(
  px: number, pz: number,
  ax: number, az: number, bx: number, bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1) : 0;
  const qx = ax + dx * t - px;
  const qz = az + dz * t - pz;
  return qx * qx + qz * qz;
}

function segSegDist2(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): number {
  return Math.min(
    pointSegDist2(ax, az, cx, cz, dx, dz),
    pointSegDist2(bx, bz, cx, cz, dx, dz),
    pointSegDist2(cx, cz, ax, az, bx, bz),
    pointSegDist2(dx, dz, ax, az, bx, bz),
  );
}

/**
 * Jarak Euclidean minimum antar dua OBB di bidang (x, z), dalam meter.
 * Mengembalikan 0 bila beririsan/menempel. Dipakai deteksi near miss (cm).
 */
export function obbGap(a: Obb2D, b: Obb2D): number {
  if (obbOverlap(a, b)) return 0;
  const ca = obbCorners(a);
  const cb = obbCorners(b);
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const a0 = ca[i];
    const a1 = ca[(i + 1) % 4];
    for (let j = 0; j < 4; j++) {
      const b0 = cb[j];
      const b1 = cb[(j + 1) % 4];
      const d2 = segSegDist2(a0[0], a0[1], a1[0], a1[1], b0[0], b0[1], b1[0], b1[1]);
      if (d2 < best) best = d2;
    }
  }
  return Math.sqrt(best);
}

/** OBB pemain di dunia; ukuran default dari MANIFEST['car.player'].size. */
export function playerObb(S: CarState, halfW?: number, halfL?: number): Obb2D {
  const [w, , l] = MANIFEST['car.player'].size;
  return {
    x: S.x,
    z: S.z,
    halfW: halfW ?? w * 0.5,
    halfL: halfL ?? l * 0.5,
    yaw: S.psi,
  };
}

/** OBB NPC di dunia dari koordinat spline (s, d) atau garis lurus (x = d, z = s). */
export function trafficObb(car: TrafficCar, spline?: RoadSpline): Obb2D {
  const wreckYaw = car.wrecked ? car.wreckYaw : 0;
  if (spline) {
    const sp = spline.sampleAt(Math.max(0, car.s));
    return {
      x: sp.x + car.d * sp.nx,
      z: sp.z + car.d * sp.nz,
      halfW: car.halfW,
      halfL: car.halfL,
      yaw: sp.yaw + (car.dir === -1 ? Math.PI : 0) + wreckYaw,
    };
  }
  return {
    x: car.d,
    z: car.s,
    halfW: car.halfW,
    halfL: car.halfL,
    yaw: (car.dir === -1 ? Math.PI : 0) + wreckYaw,
  };
}

function trafficPose(car: TrafficCar, spline?: RoadSpline): BodyPose {
  const wreckYaw = car.wrecked ? car.wreckYaw : 0;
  if (spline) {
    const sp = spline.sampleAt(Math.max(0, car.s));
    return {
      obb: {
        x: sp.x + car.d * sp.nx,
        z: sp.z + car.d * sp.nz,
        halfW: car.halfW,
        halfL: car.halfL,
        yaw: sp.yaw + (car.dir === -1 ? Math.PI : 0) + wreckYaw,
      },
      vx: sp.tx * car.v + sp.nx * car.wreckVd,
      vz: sp.tz * car.v + sp.nz * car.wreckVd,
      yawRate: sp.curvature * car.v + car.wreckYawRate,
      tx: sp.tx,
      tz: sp.tz,
      nx: sp.nx,
      nz: sp.nz,
    };
  }
  const yaw = (car.dir === -1 ? Math.PI : 0) + wreckYaw;
  return {
    obb: { x: car.d, z: car.s, halfW: car.halfW, halfL: car.halfL, yaw },
    vx: car.wreckVd,
    vz: car.v,
    yawRate: car.wreckYawRate,
    tx: 0,
    tz: 1,
    nx: 1,
    nz: 0,
  };
}

function resolveHit(
  S: CarState,
  car: TrafficCar,
  pose: BodyPose,
  h: ObbHit,
  spec: CarSpec,
  spline: RoadSpline | undefined,
  hardCrashKmh: number,
  wreckEnabled: boolean,
  damageEnabled: boolean,
): { impactKmh: number; slideKmh: number } {
  const massA = spec.mass;
  const massB = TRAFFIC_MASS_KG[car.modelId] ?? 1400;
  const invMA = 1 / massA;
  const invMB = 1 / massB;
  const inertiaA = spec.yawInertia;
  const inertiaB = (massB * (car.halfL * car.halfL + car.halfW * car.halfW)) / 3;

  const sp = Math.sin(S.psi);
  const cp = Math.cos(S.psi);
  let vx = S.u * sp + S.v * cp;
  let vz = S.u * cp - S.v * sp;

  const rax = h.contactX - S.x;
  const raz = h.contactZ - S.z;
  const rbx = h.contactX - pose.obb.x;
  const rbz = h.contactZ - pose.obb.z;

  const vax = vx + S.r * raz;
  const vaz = vz - S.r * rax;
  const vbx = pose.vx + pose.yawRate * rbz;
  const vbz = pose.vz - pose.yawRate * rbx;
  const rvx = vax - vbx;
  const rvz = vaz - vbz;

  const { nx, nz, penetration } = h;
  const vn = rvx * nx + rvz * nz;
  const impactKmh = Math.max(0, vn) * 3.6;
  const slideKmh = Math.abs(rvx * -nz + rvz * nx) * 3.6;
  const hard = impactKmh >= hardCrashKmh;

  if (vn > 1e-6) {
    // Fase 6.5: benturan >= ambang hit membuat NPC terpental; energi ikut memutar NPC.
    const applyWreck = wreckEnabled && (car.wrecked || impactKmh >= HIT_MIN_KMH);
    const invIB = applyWreck ? 1 / inertiaB : 0;
    const e = hard ? 0.05 : 0.15;
    const rCrossN = rax * nz - raz * nx;
    const rCrossBN = rbx * nz - rbz * nx;
    const invMassN = invMA + invMB + (rCrossN * rCrossN) / inertiaA + (rCrossBN * rCrossBN) * invIB;
    const j = (-(1 + e) * vn) / invMassN;

    vx += j * nx * invMA;
    vz += j * nz * invMA;
    S.r += -(rCrossN * j) / inertiaA;

    // Gesekan Coulomb sepanjang tangent supaya senggolan mengurangi laju.
    const tx = -nz;
    const tz = nx;
    const vt = rvx * tx + rvz * tz;
    const rCrossT = rax * tz - raz * tx;
    const rCrossBT = rbx * tz - rbz * tx;
    const invMassT = invMA + invMB + (rCrossT * rCrossT) / inertiaA + (rCrossBT * rCrossBT) * invIB;
    const mu = hard ? 0.2 : 0.35;
    const jt = clamp(-vt / invMassT, -mu * Math.abs(j), mu * Math.abs(j));

    vx += jt * tx * invMA;
    vz += jt * tz * invMA;
    S.r += -(rCrossT * jt) / inertiaA;

    const dvbx = -(j * nx + jt * tx) * invMB;
    const dvbz = -(j * nz + jt * tz) * invMB;
    const dvAlongS = dvbx * pose.tx + dvbz * pose.tz;
    if (car.dir === 1) car.v = Math.max(0, car.v + dvAlongS);
    else car.v = Math.min(0, car.v + dvAlongS);

    if (damageEnabled && impactKmh >= LAMP_BREAK_MIN_KMH) {
      const loc = worldOffsetToLocal(rbx, rbz, pose.obb.yaw);
      car.lampBroken = applyLampDamage(car.lampBroken, loc.lx, loc.lz);
      // Penyok visual: arah dorong h.n masuk ke dalam bodi NPC (menjauhi pemain).
      const dir = worldOffsetToLocal(nx, nz, pose.obb.yaw);
      const dent = makeContactDent(loc.lx, loc.lz, dir.lx, dir.lz, impactKmh);
      if (dent) addDent(car.dents, dent, MAX_NPC_DENTS);
    }

    if (applyWreck) {
      if (!car.wrecked) {
        car.wrecked = true;
        car.blinker = 0;
        car.blinkerTimer = 0;
        car.laneChangeProgress = 0;
        car.targetLane = car.lane;
        car.fromD = car.d;
        car.toD = car.d;
      }
      const dvAlongD = dvbx * pose.nx + dvbz * pose.nz;
      car.wreckVd += dvAlongD;
      car.wreckYawRate += ((dvbx * rbz - dvbz * rbx) * massB) / inertiaB;
    }

    S.u = vx * sp + vz * cp;
    S.v = vx * cp - vz * sp;
  }

  // Pisahkan penetrasi sesuai massa relatif (inverse mass share).
  const invSum = invMA + invMB;
  const shareA = invMA / invSum;
  const shareB = invMB / invSum;
  S.x -= nx * penetration * shareA;
  S.z -= nz * penetration * shareA;
  const bdx = nx * penetration * shareB;
  const bdz = nz * penetration * shareB;
  if (spline) {
    const sample = spline.sampleAt(Math.max(0, car.s));
    car.s += bdx * sample.tx + bdz * sample.tz;
    const dd = bdx * sample.nx + bdz * sample.nz;
    car.d += dd;
    car.fromD += dd;
    car.toD += dd;
  } else {
    car.s += bdz;
    car.d += bdx;
    car.fromD += bdx;
    car.toD += bdx;
  }

  return { impactKmh, slideKmh };
}

/**
 * Respons tabrakan pemain terhadap seluruh NPC yang beririsan pada satu langkah fisika.
 * Mengubah `S` (posisi, kecepatan, yaw rate) dan `cars` (posisi s/d, kecepatan) secara in-place.
 */
export function collideTraffic(
  S: CarState,
  cars: readonly TrafficCar[],
  ctx: TrafficCollisionContext,
): TrafficCollisionResult {
  const spec = ctx.playerSpec ?? DEFAULT_SPEC;
  const [pw, , pl] = MANIFEST['car.player'].size;
  const halfW = ctx.playerHalfW ?? pw * 0.5;
  const halfL = ctx.playerHalfL ?? pl * 0.5;
  const hardCrashKmh = ctx.hardCrashKmh ?? HARD_CRASH_KMH;
  const spline = ctx.spline;
  const wreckEnabled = ctx.wreckEnabled ?? true;
  const damageEnabled = ctx.damageEnabled ?? true;

  let hit = false;
  let hard = false;
  let maxImpact = 0;
  let maxCarId: number | null = null;
  let hardCarId: number | null = null;
  const contacts: TrafficContact[] = [];

  for (const car of cars) {
    if (Math.abs(car.s - ctx.playerS) >= COLLISION_BROADPHASE_S) continue;
    const pose = trafficPose(car, spline);
    const a = playerObb(S, halfW, halfL);
    const h = obbOverlap(a, pose.obb);
    if (!h) continue;

    hit = true;
    const { impactKmh: impact, slideKmh } = resolveHit(S, car, pose, h, spec, spline, hardCrashKmh, wreckEnabled, damageEnabled);
    if (impact >= hardCrashKmh) {
      hard = true;
      hardCarId = car.id;
    }
    if (impact > maxImpact || maxCarId === null) {
      maxImpact = impact;
      maxCarId = car.id;
    }
    contacts.push({
      carId: car.id,
      x: h.contactX,
      z: h.contactZ,
      // h.nx/nz dari pemain ke NPC; dorongan terhadap pemain berlawanan arah.
      nx: -h.nx,
      nz: -h.nz,
      impactKmh: impact,
      slideKmh,
      hard: impact >= hardCrashKmh,
    });
  }

  return {
    hit,
    hard,
    impactKmh: maxImpact,
    carId: hardCarId ?? maxCarId,
    contacts,
  };
}
