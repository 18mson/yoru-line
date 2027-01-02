import {
  DEFAULT_SPEC, DEFAULT_TUNING, createState, shift, stepCar, packState,
  STATE_LENGTH, type CarSpec, type CarState, type Input, type Tuning,
} from './car';

export const PHYSICS_DT = 1 / 240;
/** Batas waktu yang dikejar sekali panggil. Mencegah spiral kematian setelah tab tidak aktif. */
export const MAX_CATCHUP = 0.05;

/** Simulasi langkah tetap. Dipakai worker dan test. Tidak tahu soal timer atau three.js. */
export class Simulation {
  state: CarState;
  private prev: { x: number; z: number; psi: number };
  private acc = 0;
  input: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };
  tuning: Tuning = { ...DEFAULT_TUNING };
  steps = 0;
  originX = 0;
  originZ = 0;

  constructor(
    private start: { x: number; z: number; psi: number },
    private collide: (S: CarState) => void,
    private spec: CarSpec = DEFAULT_SPEC,
  ) {
    this.state = createState(start.x, start.z, start.psi);
    this.prev = { x: start.x, z: start.z, psi: start.psi };
  }

  setStart(start: { x: number; z: number; psi: number }): void {
    this.start = { ...start };
  }

  shiftOrigin(dx: number, dz: number): void {
    if (dx === 0 && dz === 0) return;
    this.state.x -= dx;
    this.state.z -= dz;
    this.prev.x -= dx;
    this.prev.z -= dz;
    this.originX += dx;
    this.originZ += dz;
  }

  reset(originX = 0, originZ = 0): void {
    this.state = createState(this.start.x, this.start.z, this.start.psi);
    this.prev = { ...this.start };
    this.acc = 0;
    this.originX = originX;
    this.originZ = originZ;
  }

  /** Pindahkan mobil secara deterministik tanpa interpolasi lompat (untuk retry tutorial). */
  placeAt(x: number, z: number, psi: number, speedMs: number, gear: number): void {
    const rw = this.spec.wheelRadius;
    const w = speedMs / rw;
    const s = this.state;
    s.x = x;
    s.z = z;
    s.psi = psi;
    s.u = speedMs;
    s.v = 0;
    s.r = 0;
    s.steer = 0;
    s.pitch = 0;
    s.dp = 0;
    s.roll = 0;
    s.dr = 0;
    s.w = [w, w, w, w];
    s.gear = gear;
    s.shiftTimer = 0;
    s.shiftDir = 0;
    s.shiftRamp = 1;
    s.revCut = 0;
    s.revTimer = 0;
    this.prev = { x, z, psi };
    this.acc = 0;
  }

  shift(d: number): void { shift(this.state, d); }

  /**
   * Sisa waktu dinding yang belum dijalankan sebagai langkah fisika (detik).
   * State traffic terakhir berada pada waktu `now - pendingSeconds`.
   */
  get pendingSeconds(): number { return this.acc; }

  /** Majukan waktu `seconds` (waktu dinding). Mengembalikan jumlah langkah. */
  advance(seconds: number): number {
    this.acc += Math.min(MAX_CATCHUP, Math.max(0, seconds));
    let n = 0;
    while (this.acc >= PHYSICS_DT) {
      this.prev = { x: this.state.x, z: this.state.z, psi: this.state.psi };
      stepCar(this.state, PHYSICS_DT, this.input, this.tuning, this.spec);
      this.collide(this.state);
      this.acc -= PHYSICS_DT;
      n++;
    }
    this.steps += n;
    return n;
  }

  /** Posisi dan yaw terinterpolasi antara dua langkah terakhir. */
  interpolated(): { x: number; z: number; psi: number } {
    const a = this.acc / PHYSICS_DT, p = this.prev, s = this.state;
    return { x: p.x + (s.x - p.x) * a, z: p.z + (s.z - p.z) * a, psi: p.psi + (s.psi - p.psi) * a };
  }

  /**
   * Snapshot untuk thread utama. Pose terinterpolasi (x, z, psi) berlaku pada waktu
   * `nowMs - satu langkah`, karena interpolasi memakai dua langkah terakhir. Kecepatan
   * dunia dan yaw rate disertakan agar penerima bisa mengekstrapolasi ke waktu render.
   * `nowMs` = waktu epoch (performance.timeOrigin + performance.now()).
   */
  snapshot(nowMs: number, out: Float64Array = new Float64Array(SNAPSHOT_LENGTH)): Float64Array {
    packState(this.state, out, 0);
    const i = this.interpolated(), s = this.state;
    out[SNAP.x] = i.x; out[SNAP.z] = i.z; out[SNAP.psi] = i.psi;
    out[SNAP.timeMs] = nowMs - (PHYSICS_DT * 1000);
    out[SNAP.vx] = s.u * Math.sin(s.psi) + s.v * Math.cos(s.psi);
    out[SNAP.vz] = s.u * Math.cos(s.psi) - s.v * Math.sin(s.psi);
    out[SNAP.r] = s.r;
    out[SNAP.originX] = this.originX;
    out[SNAP.originZ] = this.originZ;
    return out;
  }
}

/** Indeks field tambahan setelah state di dalam snapshot. */
export const SNAP = {
  x: STATE_LENGTH, z: STATE_LENGTH + 1, psi: STATE_LENGTH + 2,
  timeMs: STATE_LENGTH + 3, vx: STATE_LENGTH + 4, vz: STATE_LENGTH + 5, r: STATE_LENGTH + 6,
  originX: STATE_LENGTH + 7, originZ: STATE_LENGTH + 8,
} as const;
export const SNAPSHOT_LENGTH = STATE_LENGTH + 9;

/** Batas ekstrapolasi (detik). Lebih dari ini berarti snapshot macet; jangan menebak jauh. */
export const MAX_EXTRAPOLATE = 0.05;

export interface Pose { x: number; z: number; psi: number; originX: number; originZ: number }

/** Pose pada waktu render `renderMs` dari snapshot (ekstrapolasi linear, dibatasi). */
export function poseAt(snap: ArrayLike<number>, renderMs: number): Pose {
  const dt = Math.min(MAX_EXTRAPOLATE, Math.max(0, (renderMs - snap[SNAP.timeMs]) / 1000));
  return {
    x: snap[SNAP.x] + snap[SNAP.vx] * dt,
    z: snap[SNAP.z] + snap[SNAP.vz] * dt,
    psi: snap[SNAP.psi] + snap[SNAP.r] * dt,
    originX: snap[SNAP.originX] || 0,
    originZ: snap[SNAP.originZ] || 0,
  };
}
