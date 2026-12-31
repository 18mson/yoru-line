import * as THREE from 'three/webgpu';
import type { CollisionEvent } from '../physics/protocol';
import { contactTangent, stepSpark, type SparkBody } from './sparksMath';

/** Fase 6.3: 128 streak percikan instanced, gravitasi + pantul di aspal. */
export const SPARK_COUNT = 128;

interface SparkParticle extends SparkBody {
  alive: boolean;
  width: number;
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

function makeStreakTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.35)');
  grad.addColorStop(0.5, 'rgba(255,255,255,1)');
  grad.addColorStop(0.78, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface ScrapeState {
  x: number;
  y: number;
  z: number;
  ground: number;
  nx: number;
  nz: number;
  carVx: number;
  carVz: number;
  slideKmh: number;
  impactKmh: number;
}

export class CollisionSparks {
  readonly mesh: THREE.InstancedMesh;
  private particles: SparkParticle[] = [];
  private rnd: () => number;
  private scrape: ScrapeState | null = null;
  private scrapeTime = 0;
  private scrapeAcc = 0;
  private cursor = 0;
  private aliveCount = 0;
  /** Pengali jumlah percikan per preset (Low = 0,5). */
  private density = 1;

  constructor(scene: THREE.Scene) {
    this.rnd = mulberry32(6301);
    const geo = new THREE.PlaneGeometry(1, 1);
    const tex = makeStreakTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      color: 0xffffff,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, SPARK_COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.mesh.matrixAutoUpdate = false;
    const black = new THREE.Color(0, 0, 0);
    for (let i = 0; i < SPARK_COUNT; i++) {
      this.mesh.setColorAt(i, black);
      this.mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, -100, 0));
      this.particles.push({
        alive: false,
        age: 0,
        life: 1,
        x: 0, y: -100, z: 0,
        vx: 0, vy: 0, vz: 0,
        ground: 0,
        width: 0.04,
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  get activeCount(): number {
    return this.aliveCount;
  }

  setDensity(mult: number): void {
    this.density = Math.max(0.25, Math.min(1, mult));
  }

  /** Proses satu event tabrakan (Fase 6.1) menjadi burst / emitter gesekan. */
  onCollision(ev: CollisionEvent, groundY: number, carVx: number, carVz: number): void {
    const nlen = Math.hypot(ev.nx, ev.nz) || 1;
    const nx = ev.nx / nlen;
    const nz = ev.nz / nlen;
    const ground = groundY;
    if (ev.kind === 'scrape') {
      const wasActive = this.scrapeTime > 0;
      this.scrape = {
        x: ev.x,
        y: ground + 0.06,
        z: ev.z,
        ground,
        nx,
        nz,
        carVx,
        carVz,
        slideKmh: ev.slideKmh,
        impactKmh: ev.impactKmh,
      };
      this.scrapeTime = 0.2;
      if (!wasActive) {
        this.burst(ev.x, ground + 0.06, ev.z, ground, nx, nz, carVx, carVz, Math.max(1, Math.round(3 * this.density)), ev.impactKmh, ev.slideKmh);
      }
      return;
    }
    const full = ev.kind === 'crash' ? 58 : Math.max(8, Math.min(30, Math.round(6 + ev.impactKmh * 0.8)));
    const count = Math.max(1, Math.round(full * this.density));
    this.burst(ev.x, ground + 0.06, ev.z, ground, nx, nz, carVx, carVz, count, ev.impactKmh, ev.slideKmh);
  }

  private spawnSpark(
    x: number, y: number, z: number, ground: number,
    vx: number, vy: number, vz: number,
    life: number, width: number,
  ): void {
    let slot: SparkParticle | null = null;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const idx = (this.cursor + i) % SPARK_COUNT;
      if (!this.particles[idx].alive) {
        slot = this.particles[idx];
        this.cursor = (idx + 1) % SPARK_COUNT;
        break;
      }
    }
    if (!slot) {
      // Pool penuh: timpa partikel tertua agar burst tetap terlihat.
      let oldest = this.particles[0];
      for (const p of this.particles) if (p.age > oldest.age) oldest = p;
      slot = oldest;
    }
    slot.alive = true;
    slot.age = 0;
    slot.life = life;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.ground = ground;
    slot.width = width;
  }

  private burst(
    x: number, y: number, z: number, ground: number,
    nx: number, nz: number, carVx: number, carVz: number,
    count: number, impactKmh: number, slideKmh: number,
  ): void {
    const { tx, tz } = contactTangent(nx, nz);
    const dot = carVx * tx + carVz * tz;
    const sign = Math.abs(dot) > 0.25 ? Math.sign(dot) : (this.rnd() < 0.5 ? -1 : 1);
    const slideMs = slideKmh / 3.6;
    const base = 0.8 + slideMs * 0.5 + Math.abs(impactKmh) * 0.04;
    for (let i = 0; i < count; i++) {
      const jx = (this.rnd() - 0.5) * 0.16;
      const jz = (this.rnd() - 0.5) * 0.16;
      const along = (0.35 + this.rnd() * 1.1) * base * sign;
      const nrm = (0.25 + this.rnd() * 0.9) * (0.5 + Math.abs(impactKmh) * 0.02);
      const up = 0.7 + this.rnd() * 2.6 + Math.abs(impactKmh) * 0.015;
      const jitterT = (this.rnd() - 0.5) * 1.4;
      this.spawnSpark(
        x + nx * (0.02 + this.rnd() * 0.08) + jx,
        y + this.rnd() * 0.06,
        z + nz * (0.02 + this.rnd() * 0.08) + jz,
        ground,
        tx * (along + jitterT) + nx * nrm,
        up,
        tz * (along + jitterT) + nz * nrm,
        0.24 + this.rnd() * 0.3,
        0.028 + this.rnd() * 0.026,
      );
    }
  }

  /** dt = detik sejak frame lalu; camPos = posisi kamera terkini. */
  update(dt: number, camPos: THREE.Vector3): void {
    const d = Math.min(0.05, Math.max(0, dt));
    if (this.scrapeTime > 0 && this.scrape) {
      this.scrapeTime -= d;
      const sc = this.scrape;
      const rate = (90 + Math.min(130, Math.abs(sc.slideKmh) * 2.4)) * this.density;
      this.scrapeAcc += d * rate;
      let guard = 0;
      while (this.scrapeAcc >= 1 && guard++ < 12) {
        this.scrapeAcc -= 1;
        const { tx, tz } = contactTangent(sc.nx, sc.nz);
        const dot = sc.carVx * tx + sc.carVz * tz;
        const sign = Math.abs(dot) > 0.25 ? Math.sign(dot) : (this.rnd() < 0.5 ? -1 : 1);
        const slideMs = sc.slideKmh / 3.6;
        const base = 0.7 + slideMs * 0.55;
        const along = (0.4 + this.rnd() * 0.9) * base * sign;
        const nrm = 0.2 + this.rnd() * 0.7;
        this.spawnSpark(
          sc.x + (this.rnd() - 0.5) * 0.18,
          sc.y + this.rnd() * 0.05,
          sc.z + (this.rnd() - 0.5) * 0.18,
          sc.ground,
          tx * along + sc.nx * nrm,
          0.6 + this.rnd() * 2.2,
          tz * along + sc.nz * nrm,
          0.2 + this.rnd() * 0.28,
          0.026 + this.rnd() * 0.024,
        );
      }
      if (this.scrapeTime <= 0) this.scrapeAcc = 0;
    }

    let alive = 0;
    const col = tmpC;
    const pos = tmpV;
    const fwd = tmpF;
    const right = tmpR;
    const nrmV = tmpN;
    const toCam = tmpT;
    const m = tmpM;
    const e = m.elements;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const p = this.particles[i];
      if (p.alive) {
        stepSpark(p, d);
        if (p.age >= p.life) p.alive = false;
      }
      if (!p.alive) {
        e.fill(0);
        e[0] = 0; e[5] = 0; e[10] = 0; e[15] = 1;
        e[12] = 0; e[13] = -100; e[14] = 0;
        this.mesh.setMatrixAt(i, m);
        this.mesh.setColorAt(i, col.setRGB(0, 0, 0));
        continue;
      }
      alive++;
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      if (speed > 1e-4) fwd.set(p.vx / speed, p.vy / speed, p.vz / speed);
      else fwd.set(0, 1, 0);
      pos.set(p.x, p.y, p.z);
      toCam.subVectors(camPos, pos);
      const camDist = toCam.length();
      if (camDist > 1e-4) toCam.multiplyScalar(1 / camDist);
      else toCam.set(0, 0, 1);
      right.crossVectors(fwd, toCam);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();
      nrmV.crossVectors(right, fwd).normalize();
      const t = p.age / p.life;
      const fade = Math.pow(1 - t, 1.25);
      const len = Math.min(0.62, 0.07 + speed * 0.045);
      const w = p.width * (0.75 + 0.5 * (1 - t));
      e[0] = right.x * w; e[1] = right.y * w; e[2] = right.z * w; e[3] = 0;
      e[4] = fwd.x * len; e[5] = fwd.y * len; e[6] = fwd.z * len; e[7] = 0;
      e[8] = nrmV.x; e[9] = nrmV.y; e[10] = nrmV.z; e[11] = 0;
      e[12] = p.x; e[13] = p.y; e[14] = p.z; e[15] = 1;
      this.mesh.setMatrixAt(i, m);
      const hot = 1 - t * 0.55;
      this.mesh.setColorAt(i, col.setRGB(1.25 * fade, 0.62 * hot * fade, 0.2 * hot * fade));
    }
    this.aliveCount = alive;
    this.mesh.visible = alive > 0;
    if (alive > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  reset(): void {
    for (const p of this.particles) p.alive = false;
    this.scrape = null;
    this.scrapeTime = 0;
    this.scrapeAcc = 0;
    this.aliveCount = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
    this.mesh.dispose();
  }
}

const tmpC = new THREE.Color();
const tmpV = new THREE.Vector3();
const tmpF = new THREE.Vector3();
const tmpR = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpT = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
