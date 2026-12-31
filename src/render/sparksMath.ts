/** Integrasi fisika partikel percikan tabrakan (murni, tanpa three). */
export interface SparkBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Ketinggian permukaan aspal lokal tempat partikel memantul. */
  ground: number;
  age: number;
  life: number;
}

export const SPARK_GRAVITY = 9.8;
export const SPARK_GROUND_SKIN = 0.02;
export const SPARK_RESTITUTION = 0.32;
export const SPARK_FRICTION = 0.55;

/** Majukan satu partikel: gravitasi, lalu pantul di aspal dengan restitusi & gesekan. */
export function stepSpark(p: SparkBody, dt: number): void {
  if (!(dt > 0)) return;
  p.age += dt;
  p.vy -= SPARK_GRAVITY * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  const floor = p.ground + SPARK_GROUND_SKIN;
  if (p.y < floor && p.vy < 0) {
    p.y = floor;
    p.vy = -p.vy * SPARK_RESTITUTION;
    p.vx *= SPARK_FRICTION;
    p.vz *= SPARK_FRICTION;
  }
}

/** Vektor tangen geser dari normal kontak (normal satuan bidang XZ). */
export function contactTangent(nx: number, nz: number): { tx: number; tz: number } {
  const len = Math.hypot(nx, nz);
  if (!(len > 1e-6)) return { tx: 1, tz: 0 };
  return { tx: -nz / len, tz: nx / len };
}
