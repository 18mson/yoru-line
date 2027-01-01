import * as THREE from 'three/webgpu';
import type { CollisionEvent } from '../physics/protocol';
import { contactTangent } from './sparksMath';
import {
  DEBRIS_COUNT, SMOKE_COUNT, debrisBurstCounts, debrisKindAt, smokeFadeAt, smokeSizeAt, stepDebrisPart,
  stepSmokePuff, type DebrisKind, type DebrisPart, type SmokePuff,
} from './debrisMath';

/** Fase 6.4: pool 40 pecahan (kaca/plastik) + 24 sprite asap/uap, dibuat saat startup dengan skala 0. */

interface DebrisSlot extends DebrisPart {
  alive: boolean;
  kind: DebrisKind;
  sx: number;
  sy: number;
  sz: number;
}

interface SmokeSlot extends SmokePuff {
  alive: boolean;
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

function makeSmokeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.24)');
  grad.addColorStop(0.78, 'rgba(255,255,255,0.07)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class CollisionDebris {
  readonly debrisMesh: THREE.InstancedMesh;
  readonly smokeMesh: THREE.InstancedMesh;

  private readonly debris: DebrisSlot[] = [];
  private readonly smoke: SmokeSlot[] = [];
  private readonly rnd = mulberry32(6401);
  private debrisCursor = 0;
  private smokeCursor = 0;
  private spawnSeq = 0;
  private enabled = true;
  private smokeEnabled = true;
  private debrisAlive = 0;
  private smokeAlive = 0;

  constructor(scene: THREE.Scene) {
    const shardGeo = new THREE.BoxGeometry(1, 1, 1);
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.18,
      envMapIntensity: 1.2,
      emissive: new THREE.Color(0x0a0d12),
      emissiveIntensity: 0.6,
    });
    this.debrisMesh = new THREE.InstancedMesh(shardGeo, shardMat, DEBRIS_COUNT);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.renderOrder = 11;
    this.debrisMesh.matrixAutoUpdate = false;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeTex = makeSmokeTexture();
    const smokeMat = new THREE.MeshBasicMaterial({
      map: smokeTex,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      color: 0xffffff,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 10;
    this.smokeMesh.matrixAutoUpdate = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const dark = new THREE.Color(0, 0, 0);
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      this.debrisMesh.setMatrixAt(i, zero);
      this.debrisMesh.setColorAt(i, dark);
      this.debris.push({
        alive: false, kind: 'glass',
        x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, ground: 0, age: 0, life: 1,
        ax: 0, ay: 0, az: 0, avx: 0, avy: 0, avz: 0,
        sx: 0.05, sy: 0.03, sz: 0.012,
      });
    }
    for (let i = 0; i < SMOKE_COUNT; i++) {
      this.smokeMesh.setMatrixAt(i, zero);
      this.smokeMesh.setColorAt(i, dark);
      this.smoke.push({
        alive: false, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, ground: 0, age: 0, life: 1,
        size0: 0.3, size1: 1.2, rot: 0, rotSpeed: 0,
      });
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;

    scene.add(this.smokeMesh, this.debrisMesh);
    this.applyVisibility();
  }

  get activeDebris(): number {
    return this.debrisAlive;
  }

  get activeSmoke(): number {
    return this.smokeAlive;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyVisibility();
  }

  /** Preset Low mematikan asap/uap (pecahan tetap ada). */
  setSmokeEnabled(enabled: boolean): void {
    this.smokeEnabled = enabled;
    if (!enabled) this.clearSmoke();
    this.applyVisibility();
  }

  private applyVisibility(): void {
    this.debrisMesh.visible = this.enabled;
    this.smokeMesh.visible = this.enabled && this.smokeEnabled;
  }

  private clearSmoke(): void {
    if (this.smokeAlive === 0) return;
    const zero = tmpM.makeScale(0, 0, 0);
    for (let i = 0; i < SMOKE_COUNT; i++) {
      if (!this.smoke[i].alive) continue;
      this.smoke[i].alive = false;
      this.smokeMesh.setMatrixAt(i, zero);
    }
    this.smokeAlive = 0;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
  }

  private pickDebrisSlot(): DebrisSlot {
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const idx = (this.debrisCursor + i) % DEBRIS_COUNT;
      if (!this.debris[idx].alive) {
        this.debrisCursor = (idx + 1) % DEBRIS_COUNT;
        return this.debris[idx];
      }
    }
    let oldest = this.debris[0];
    for (const p of this.debris) if (p.age > oldest.age) oldest = p;
    return oldest;
  }

  private pickSmokeSlot(): SmokeSlot {
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const idx = (this.smokeCursor + i) % SMOKE_COUNT;
      if (!this.smoke[idx].alive) {
        this.smokeCursor = (idx + 1) % SMOKE_COUNT;
        return this.smoke[idx];
      }
    }
    let oldest = this.smoke[0];
    for (const p of this.smoke) if (p.age > oldest.age) oldest = p;
    return oldest;
  }

  /** Proses satu event tabrakan: pecahan kaca/plastik + asap/uap di titik kontak. */
  onCollision(ev: CollisionEvent, groundY: number, carVx: number, carVz: number): void {
    const counts = debrisBurstCounts(ev.kind, ev.impactKmh);
    const nlen = Math.hypot(ev.nx, ev.nz) || 1;
    const nx = ev.nx / nlen;
    const nz = ev.nz / nlen;
    const { tx, tz } = contactTangent(nx, nz);
    const dot = carVx * tx + carVz * tz;
    const sign = Math.abs(dot) > 0.25 ? Math.sign(dot) : (this.rnd() < 0.5 ? -1 : 1);
    const slideMs = Math.abs(ev.slideKmh) / 3.6;
    const impact = Math.abs(ev.impactKmh);
    const speedBase = 0.45 + slideMs * 0.45 + impact * 0.05;

    if (this.enabled) {
      for (let i = 0; i < counts.debris; i++) {
        const p = this.pickDebrisSlot();
        const kind = debrisKindAt(this.spawnSeq++);
        p.alive = true;
        p.kind = kind;
        p.age = 0;
        p.life = 0.85 + this.rnd() * 0.95;
        p.ground = groundY;
        p.x = ev.x + nx * (0.03 + this.rnd() * 0.14) + (this.rnd() - 0.5) * 0.22;
        p.y = groundY + 0.35 + this.rnd() * 0.45;
        p.z = ev.z + nz * (0.03 + this.rnd() * 0.14) + (this.rnd() - 0.5) * 0.22;
        const along = (0.35 + this.rnd() * 1.35) * speedBase * sign;
        const away = (0.25 + this.rnd() * 1.05) * (0.45 + impact * 0.035);
        p.vx = tx * along + nx * away;
        p.vz = tz * along + nz * away;
        p.vy = 1.1 + this.rnd() * 2.8 + impact * 0.018;
        p.ax = this.rnd() * 6.28;
        p.ay = this.rnd() * 6.28;
        p.az = this.rnd() * 6.28;
        p.avx = (this.rnd() - 0.5) * 18;
        p.avy = (this.rnd() - 0.5) * 18;
        p.avz = (this.rnd() - 0.5) * 18;
        if (kind === 'glass') {
          const s = 0.045 + this.rnd() * 0.035;
          p.sx = s * (0.8 + this.rnd() * 0.8);
          p.sy = s * 0.5;
          p.sz = 0.008 + this.rnd() * 0.006;
        } else {
          const s = 0.045 + this.rnd() * 0.045;
          p.sx = s;
          p.sy = s * 0.65;
          p.sz = s * 0.55;
        }
      }
    }

    if (!this.enabled || !this.smokeEnabled) return;
    for (let i = 0; i < counts.smoke; i++) {
      const p = this.pickSmokeSlot();
      p.alive = true;
      p.age = 0;
      p.life = 0.65 + this.rnd() * 0.85;
      p.ground = groundY;
      p.x = ev.x + nx * (0.05 + this.rnd() * 0.2) + (this.rnd() - 0.5) * 0.35;
      p.y = groundY + 0.18 + this.rnd() * 0.3;
      p.z = ev.z + nz * (0.05 + this.rnd() * 0.2) + (this.rnd() - 0.5) * 0.35;
      const along = (0.15 + this.rnd() * 0.55) * speedBase * sign;
      const away = (0.1 + this.rnd() * 0.35) * (0.5 + impact * 0.025);
      p.vx = tx * along + nx * away + (this.rnd() - 0.5) * 0.3;
      p.vz = tz * along + nz * away + (this.rnd() - 0.5) * 0.3;
      p.vy = 0.55 + this.rnd() * 1.15 + impact * 0.008;
      p.size0 = 0.22 + this.rnd() * 0.2;
      p.size1 = 0.95 + this.rnd() * 0.85;
      p.rot = this.rnd() * 6.28;
      p.rotSpeed = (this.rnd() - 0.5) * 1.8;
    }
  }

  update(dt: number, camPos: THREE.Vector3, camQuat: THREE.Quaternion): void {
    void camPos;
    const d = Math.min(0.05, Math.max(0, dt));

    // Pecahan
    let debrisAlive = 0;
    let debrisDirty = false;
    const euler = tmpEuler;
    const pos = tmpPos;
    const scale = tmpScale;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const p = this.debris[i];
      if (p.alive) {
        stepDebrisPart(p, d);
        if (p.age >= p.life) p.alive = false;
      }
      if (!p.alive) {
        if (d > 0 || debrisAlive === 0) {
          tmpM.makeScale(0, 0, 0);
          this.debrisMesh.setMatrixAt(i, tmpM);
        }
        continue;
      }
      debrisAlive++;
      debrisDirty = true;
      pos.set(p.x, p.y, p.z);
      scale.set(p.sx, p.sy, p.sz);
      tmpQuat.setFromEuler(euler.set(p.ax, p.ay, p.az, 'XYZ'));
      tmpM.compose(pos, tmpQuat, scale);
      this.debrisMesh.setMatrixAt(i, tmpM);
      if (p.kind === 'glass') tmpColor.setRGB(0.62, 0.82, 0.95);
      else tmpColor.setRGB(0.11, 0.12, 0.14);
      this.debrisMesh.setColorAt(i, tmpColor);
    }
    this.debrisAlive = debrisAlive;
    if (debrisDirty || d > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    }

    // Asap/uap (billboard menghadap kamera)
    let smokeAlive = 0;
    let smokeDirty = false;
    const roll = tmpRollQuat;
    const axisZ = AXIS_Z;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const p = this.smoke[i];
      if (p.alive) {
        stepSmokePuff(p, d);
        if (p.age >= p.life) p.alive = false;
      }
      if (!p.alive) {
        if (d > 0 || smokeAlive === 0) {
          tmpM.makeScale(0, 0, 0);
          this.smokeMesh.setMatrixAt(i, tmpM);
        }
        continue;
      }
      smokeAlive++;
      smokeDirty = true;
      const size = Math.max(0.01, smokeSizeAt(p));
      tmpQuat.copy(camQuat).multiply(roll.setFromAxisAngle(axisZ, p.rot));
      pos.set(p.x, p.y, p.z);
      scale.set(size, size, 1);
      tmpM.compose(pos, tmpQuat, scale);
      this.smokeMesh.setMatrixAt(i, tmpM);
      const fade = smokeFadeAt(p);
      tmpColor.setRGB(0.72 * fade, 0.74 * fade, 0.78 * fade);
      this.smokeMesh.setColorAt(i, tmpColor);
    }
    this.smokeAlive = smokeAlive;
    if (smokeDirty || d > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }
  }

  reset(): void {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      this.debris[i].alive = false;
      this.debrisMesh.setMatrixAt(i, zero);
    }
    for (let i = 0; i < SMOKE_COUNT; i++) {
      this.smoke[i].alive = false;
      this.smokeMesh.setMatrixAt(i, zero);
    }
    this.debrisAlive = 0;
    this.smokeAlive = 0;
    this.debrisCursor = 0;
    this.smokeCursor = 0;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.debrisMesh.geometry.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
    this.debrisMesh.dispose();
    this.smokeMesh.geometry.dispose();
    const sm = this.smokeMesh.material as THREE.MeshBasicMaterial;
    sm.map?.dispose();
    sm.dispose();
    this.smokeMesh.dispose();
  }
}

const tmpM = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpRollQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const tmpColor = new THREE.Color();
const AXIS_Z = new THREE.Vector3(0, 0, 1);
