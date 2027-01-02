// Physics mobil. Tidak boleh mengimpor three.js. Satuan SI, sumbu mobil: u = maju, v = samping kiri.
import { DRIVE_CONFIG } from './driveConfig';

const TR = DRIVE_CONFIG.transmission;

export interface CarSpec {
  wheelbase: number;
  track: number;
  wheelRadius: number;
  /** jarak sumbu depan ke titik berat */
  a: number;
  mass: number;
  yawInertia: number;
  finalDrive: number;
  gears: Record<number, number>;
}

export interface Tuning {
  grip: number;
  power: number;
  brakeBias: number;
  abs: boolean;
  tc: boolean;
  auto: boolean;
}

export interface Input {
  thr: number;
  brk: number;
  steer: number;
  hand: number;
}

export interface CarState {
  x: number;
  z: number;
  psi: number;
  u: number;
  v: number;
  r: number;
  gear: number;
  rpm: number;
  steer: number;
  pitch: number;
  dp: number;
  roll: number;
  dr: number;
  cool: number;
  /** metrik debug, dihitung ulang tiap langkah */
  slipFront: number;
  slipRear: number;
  slipRatio: number;
  /** faktor pemotongan: 1 = tidak aktif, <1 = ABS (rem terkecil di antara roda) / TC (gas) memotong */
  absCut: number;
  tcCut: number;
  /** kecepatan sudut roda [FL, FR, RL, RR] */
  w: [number, number, number, number];
  /** sisa jeda pindah gigi (dtk); >0 = kopling terbuka & tenaga diputus */
  shiftTimer: number;
  /** arah pindah terakhir: +1 naik, -1 turun, 0 tidak ada */
  shiftDir: number;
  /** ramp tenaga setelah jeda pindah (0..1, smoothstep saat dipakai) */
  shiftRamp: number;
  /** 1 saat rev limiter memutus tenaga di redline, 0 saat normal */
  revCut: number;
  /** timer siklus putus-nyambung rev limiter (dtk) */
  revTimer: number;
  /** nomor urut penolakan pindah gigi (turun gigi lewat redline / R saat melaju) */
  shiftRejectSeq: number;
}

export const DEFAULT_SPEC: CarSpec = {
  wheelbase: 2.6,
  track: 1.55,
  wheelRadius: 0.33,
  a: 1.2,
  mass: 1300,
  yawInertia: 2000,
  finalDrive: 3.9,
  gears: { '-1': -3.2, 1: 3.4, 2: 2.2, 3: 1.6, 4: 1.25, 5: 1, 6: 0.82 },
};

export const DEFAULT_TUNING: Tuning = {
  grip: 1.1,
  power: 1,
  brakeBias: 0.62,
  abs: true,
  tc: true,
  auto: TR.defaultAuto,
};

/** Skala kecepatan pengurang sudut roda depan: 0,6 rad / (1 + (v/V0)^2). Prototipe: 0,6/(1+v/22), terlalu besar di 200 km/jam. */
export const STEER_V0 = 12;

/** Torsi rem total (Nm) dibagi bias depan/belakang. Prototipe: 4800, jauh di atas batas kunci roda (~1,2 kNm per roda) sehingga ABS kewalahan. */
export const BRAKE_TORQUE = 3000;

/** Jeda pindah gigi (detik): tenaga diputus penuh sebelum masuk kembali. */
export const SHIFT_DELAY_S = TR.shiftDelayS;
/** Waktu ramp tenaga setelah jeda pindah agar masuk halus. */
export const SHIFT_ENGAGE_S = TR.shiftEngageS;
/** Tambahan putaran mesin untuk blip gas saat turun gigi (rpm). */
export const SHIFT_BLIP_RPM = TR.shiftBlipRpm;

export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

export function createState(x = 0, z = 0, psi = 0): CarState {
  return {
    x, z, psi, u: 0, v: 0, r: 0, gear: 1, rpm: TR.idleRpm, steer: 0,
    pitch: 0, dp: 0, roll: 0, dr: 0, cool: 0, slipFront: 0, slipRear: 0, slipRatio: 0, absCut: 1, tcCut: 1, w: [0, 0, 0, 0],
    shiftTimer: 0, shiftDir: 0, shiftRamp: 1, revCut: 0, revTimer: 0, shiftRejectSeq: 0,
  };
}

/** Mulai perpindahan ke `target` dengan jeda kopling; abaikan jika gigi sama. */
function shiftTo(s: CarState, target: number, cool: number): void {
  if (target === s.gear) return;
  const dir = target > s.gear ? 1 : -1;
  s.gear = target;
  s.shiftTimer = SHIFT_DELAY_S;
  s.shiftDir = dir;
  s.shiftRamp = 0;
  s.cool = cool;
}

/** 0..1 intensitas blip gas saat turun gigi (puncak di tengah jeda). */
export function shiftBlipAmount(s: CarState): number {
  if (!(s.shiftDir < 0 && s.shiftTimer > 0 && s.gear > 0)) return 0;
  const p = 1 - clamp(s.shiftTimer / SHIFT_DELAY_S, 0, 1);
  return Math.sin(Math.PI * p);
}

/** 0..1 faktor tenaga dorong: 0 selama jeda pindah, lalu ramp smoothstep setelahnya. */
export function shiftDriveFactor(s: CarState): number {
  if (s.shiftTimer > 0) return 0;
  const r = clamp(s.shiftRamp, 0, 1);
  return r * r * (3 - 2 * r);
}

export function shift(s: CarState, d: number, spec: CarSpec = DEFAULT_SPEC): void {
  if (s.shiftTimer > 0 || d === 0) return;
  if (d > 0) {
    if (s.gear === -1) shiftTo(s, 0, TR.shiftCooldownS);
    else if (s.gear === 0) shiftTo(s, 1, TR.shiftCooldownS);
    else shiftTo(s, clamp(s.gear + 1, 1, 6), TR.shiftCooldownS);
    return;
  }
  if (s.gear === -1) return;
  if (s.gear === 0) {
    if (Math.abs(s.u) <= TR.reverseMaxSpeedMs) {
      shiftTo(s, -1, TR.shiftCooldownS);
    } else {
      s.shiftRejectSeq++;
    }
    return;
  }
  if (s.gear === 1) {
    shiftTo(s, 0, TR.shiftCooldownS);
    return;
  }
  const target = s.gear - 1;
  const rear = (s.w[2] + s.w[3]) / 2;
  const projectedRpm = rear * (spec.gears[target] ?? 0) * spec.finalDrive * 9.549;
  if (projectedRpm > TR.redlineRpm) {
    s.shiftRejectSeq++;
    return;
  }
  shiftTo(s, target, TR.shiftCooldownS);
}

/** Posisi roda relatif titik berat: [depan, kiri] */
export function wheelPositions(spec: CarSpec): [number, number][] {
  const A = spec.a, B = spec.wheelbase - A, HT = spec.track / 2;
  return [[A, HT], [A, -HT], [-B, HT], [-B, -HT]];
}

export function stepCar(
  S: CarState, dt: number, inp: Input, t: Tuning, spec: CarSpec = DEFAULT_SPEC,
): void {
  const { wheelbase, track, wheelRadius: RW, mass: M, yawInertia: IZ, a: A } = spec;
  const B = wheelbase - A;
  const POS = wheelPositions(spec);
  const speed = Math.hypot(S.u, S.v);

  const sv = speed / STEER_V0;
  const target = (inp.steer * 0.6) / (1 + sv * sv);
  S.steer += clamp(target - S.steer, -1.8 * dt, 1.8 * dt);

  const ratio = (spec.gears[S.gear] ?? 0) * spec.finalDrive;
  const rear = (S.w[2] + S.w[3]) / 2;
  // Putaran mesin hanya mengikuti roda saat roda berputar searah gigi terpilih. Jika roda
  // berputar berlawanan (mis. meluncur mundur di gigi maju setelah tergelincir), kopling slip
  // dan mesin jatuh ke idle; mesin tidak boleh "ikut mundur" lalu mendorong mobil mundur.
  const wheelRpm = rear * ratio * 9.549;
  if (S.gear !== 0) {
    S.rpm = clamp(wheelRpm, TR.idleRpm, TR.redlineRpm);
  }
  S.cool -= dt;
  if (S.shiftTimer > 0) {
    S.shiftTimer = Math.max(0, S.shiftTimer - dt);
  } else if (S.shiftRamp < 1) {
    S.shiftRamp = Math.min(1, S.shiftRamp + dt / SHIFT_ENGAGE_S);
  }
  // Meluncur mundur di gigi maju: paksa gigi 1 segera agar gas memulihkan arah maju dan
  // indikator tidak pernah menunjukkan gigi 2-3 saat mobil bergerak mundur.
  if (t.auto && S.gear === 0 && (inp.thr > 0.05 || S.u > 0.5)) shiftTo(S, 1, 0.3);
  if (t.auto && S.gear > 1 && S.u < -0.5) shiftTo(S, 1, 0.3);
  if (t.auto && S.gear > 0 && S.cool < 0) {
    if (wheelRpm > TR.autoUpshiftRpm && S.gear < 6) shiftTo(S, S.gear + 1, TR.autoCooldownS);
    else if (wheelRpm < TR.autoDownshiftRpm && S.gear > 1) shiftTo(S, S.gear - 1, TR.autoCooldownS);
  }
  // RPM visual mengikuti gigi baru segera; perhitungan roda memakai rasio awal langkah.
  if (S.gear === 0) {
    if (inp.thr > 0.05 && S.revCut === 0) {
      S.rpm = clamp(S.rpm + TR.neutralRevUpPerSec * inp.thr * dt, TR.idleRpm, TR.redlineRpm);
    } else {
      S.rpm = clamp(S.rpm - TR.neutralRevDownPerSec * dt, TR.idleRpm, TR.redlineRpm);
    }
  } else {
    const newWheelRpm = rear * (spec.gears[S.gear] ?? 0) * spec.finalDrive * 9.549;
    S.rpm = clamp(newWheelRpm + shiftBlipAmount(S) * SHIFT_BLIP_RPM, TR.idleRpm, TR.redlineRpm);
  }

  const limiterPeriod = TR.revLimiterCutS + TR.revLimiterOnS;
  if (S.rpm >= TR.revLimiterTriggerRpm && inp.thr > 0.05) {
    S.revTimer = (S.revTimer + dt) % limiterPeriod;
    S.revCut = S.revTimer < TR.revLimiterCutS ? 1 : 0;
  } else {
    S.revTimer = 0;
    S.revCut = 0;
  }

  // Tenaga dorong diputus penuh selama jeda pindah (dan masuk halus lewat smoothstep).
  // Engine braking tetap bekerja saat melepas gas agar pengereman/ABS tidak berubah.
  const engage = shiftDriveFactor(S);

  let thr = inp.thr;
  let tcCut = 1, absCut = 1;
  if (t.tc && S.gear !== 0) {
    const slip = ((rear * RW - S.u) * Math.sign(ratio)) / Math.max(Math.abs(S.u), 3);
    if (slip > 0.12) { tcCut = clamp(1 - (slip - 0.12) * 8, 0.1, 1); thr *= tcCut; }
  }
  const x = (S.rpm - 4800) / 4200;
  const torque = (340 - 150 * x * x) * t.power;
  let drive = S.gear === 0 ? 0 : (thr * torque * ratio * 0.9) / 2;
  if (S.rpm >= TR.redlineRpm || S.revCut > 0) drive = 0;
  if (!inp.thr && S.gear !== 0) {
    if (wheelRpm < -1) {
      // Roda berputar berlawanan arah gigi (mis. meluncur mundur di gigi maju): mesin
      // terseret mundur. Seret kompresi diperkuat dan tetap bekerja sampai kecepatan rendah
      // agar mobil tidak meluncur mundur lama di gigi maju.
      const brakeRpm = clamp(-wheelRpm, TR.idleRpm, TR.redlineRpm);
      drive = (-Math.sign(rear) * brakeRpm * TR.engineBrakeReverseMult * TR.engineBrakeCoef * Math.abs(ratio)) / 2;
    } else if (wheelRpm > TR.engineBrakeMinRpm) {
      // Engine braking normal searah gigi: melawan putaran roda.
      drive = (-Math.sign(rear) * clamp(wheelRpm, TR.idleRpm, TR.redlineRpm) * TR.engineBrakeCoef * Math.abs(ratio)) / 2;
    }
  }
  if (inp.thr) drive *= engage;

  const down = 0.3 * S.u * S.u;
  const hL = (M * S.pitch * 0.5) / wheelbase;
  const hT = (M * S.roll * 0.5) / track;
  let Fu = 0, Fv = 0, Mz = 0;
  let slipFront = 0, slipRear = 0, slipRatio = 0;

  for (let i = 0; i < 4; i++) {
    const [lx, ly] = POS[i];
    const front = i < 2;
    const d = front ? S.steer : 0;
    const cs = Math.cos(d), sn = Math.sin(d);
    const Fz = Math.max(
      100,
      (M * 9.81 * (front ? B : A)) / wheelbase / 2 + down / 4 + (front ? -hL : hL) / 2
        + (ly > 0 ? -1 : 1) * hT * (front ? 0.55 : 0.45),
    );
    const uw = S.u - S.r * ly, vw = S.v + S.r * lx;
    const wx = uw * cs + vw * sn, wy = -uw * sn + vw * cs;
    const den = Math.max(Math.abs(wx), 3);
    const k = (S.w[i] * RW - wx) / den;
    const al = Math.atan(wy / den);
    if (front) slipFront = Math.max(slipFront, Math.abs(al)); else slipRear = Math.max(slipRear, Math.abs(al));
    if (Math.abs(k) > Math.abs(slipRatio)) slipRatio = k;
    const sk = k / 0.1, sa = al / 0.14;
    const s = Math.hypot(sk, sa) || 1e-6;
    const mu = t.grip * (1 - 0.00002 * (Fz - 3200)) * (!front && inp.hand ? 0.75 : 1);
    const F = mu * Fz * Math.sin(1.4 * Math.atan(2.07 * s));
    const Fx = (F * sk) / s, Fy = (-F * sa) / s;

    // integrasi roda semi-implisit agar stabil
    const I = front ? 1.3 : 1.3 + (0.08 * ratio * ratio) / 2;
    const stiff = (mu * Fz * 2.9) / 0.1 / den;
    let T = -Fx * RW;
    if (!front) T += drive - 60 * (S.w[i] - rear);
    const w = S.w[i] + (dt * T) / (I + dt * stiff * RW * RW);
    let brake = inp.brk * BRAKE_TORQUE * (front ? t.brakeBias : 1 - t.brakeBias);
    if (t.abs) {
      // lepas rem makin penuh antara slip -0,06 (penuh) dan -0,12 (nol). Versi prototipe
      // hanya memotong ke 25%, sehingga roda depan terkunci saat beban turun.
      // di kecepatan rendah slip berubah cepat per langkah, jadi ABS melepas lebih awal
      const ks = k * Math.sign(wx) * clamp(6 / den, 1, 1.5);
      if (ks < -0.06) {
        const f = clamp((0.12 + ks) / 0.06, 0, 1);
        brake *= f;
        if (brake > 0) absCut = Math.min(absCut, f);
      }
    }
    if (inp.hand && !front) brake += 2500;
    S.w[i] = Math.sign(w) * Math.max(0, Math.abs(w) - (brake * dt) / I);

    const fu = Fx * cs - Fy * sn, fv = Fx * sn + Fy * cs;
    Fu += fu; Fv += fv; Mz += lx * fv - ly * fu;
  }

  S.absCut = absCut; S.tcCut = tcCut;
  S.slipFront = slipFront; S.slipRear = slipRear; S.slipRatio = slipRatio;
  const du = 0.42 * S.u * speed + Math.sign(S.u) * Math.min(Math.abs(S.u) * 400, 190);
  const dv = 1.5 * S.v * speed;
  const ax = (Fu - du) / M, ay = (Fv - dv) / M;
  S.u += (ax + S.r * S.v) * dt;
  S.v += (ay - S.r * S.u) * dt;
  S.r += (Mz / IZ) * dt;
  S.psi += S.r * dt;

  // suspensi: pitch dan roll sebagai pegas-peredam
  S.dp += (120 * (ax - S.pitch) - 16 * S.dp) * dt; S.pitch += S.dp * dt;
  S.dr += (120 * (ay - S.roll) - 16 * S.dr) * dt; S.roll += S.dr * dt;

  const sp = Math.sin(S.psi), cp = Math.cos(S.psi);
  S.x += (S.u * sp + S.v * cp) * dt;
  S.z += (S.u * cp - S.v * sp) * dt;
}

/** Sudut slip bodi (rad): arah gerak terhadap arah hadap. */
export function bodySlip(S: CarState): number {
  return Math.atan2(S.v, Math.max(Math.abs(S.u), 0.1));
}

/** Urutan field untuk serialisasi state lintas worker (w diratakan jadi w0..w3). */
export const STATE_LENGTH = 29;

export function packState(S: CarState, out: Float64Array, offset = 0): void {
  const a = [
    S.x, S.z, S.psi, S.u, S.v, S.r, S.gear, S.rpm, S.steer, S.pitch, S.dp, S.roll, S.dr, S.cool,
    S.slipFront, S.slipRear, S.slipRatio, S.absCut, S.tcCut, S.w[0], S.w[1], S.w[2], S.w[3],
    S.shiftTimer, S.shiftDir, S.shiftRamp, S.revCut, S.revTimer, S.shiftRejectSeq,
  ];
  for (let i = 0; i < STATE_LENGTH; i++) out[offset + i] = a[i];
}

export function unpackState(a: ArrayLike<number>, S: CarState, offset = 0): void {
  const g = (i: number) => a[offset + i];
  S.x = g(0); S.z = g(1); S.psi = g(2); S.u = g(3); S.v = g(4); S.r = g(5); S.gear = g(6); S.rpm = g(7);
  S.steer = g(8); S.pitch = g(9); S.dp = g(10); S.roll = g(11); S.dr = g(12); S.cool = g(13);
  S.slipFront = g(14); S.slipRear = g(15); S.slipRatio = g(16);
  S.absCut = g(17); S.tcCut = g(18);
  S.w = [g(19), g(20), g(21), g(22)];
  S.shiftTimer = g(23); S.shiftDir = g(24); S.shiftRamp = g(25);
  S.revCut = g(26); S.revTimer = g(27); S.shiftRejectSeq = g(28);
}
