import * as THREE from 'three/webgpu';
import type { CollisionEvent } from '../physics/protocol';
import type { SplineSample } from '../road/spline';
import { contactTangent } from './sparksMath';
import { setRoadSurfaceQuaternion } from './roadFrame';
import { SCRATCH_DECAL_COUNT, scratchCountFor, scratchLengthM, scratchWidthM } from './scratchMath';

/** Fase 6.6: decal goresan di aspal pada titik kontak, pool 64 instance dengan daur ulang. */

export type ScratchRoadFrame = Pick<SplineSample, 'tx' | 'tz' | 'nx' | 'nz' | 'slope'>;

interface ScratchSlot {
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

function makeScratchTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 256);
  // Sapuan tipis abu-abu + garis gores terang sejajar arah geser.
  const rnd = mulberry32(6606);
  for (let i = 0; i < 14; i++) {
    const x = 8 + rnd() * 48;
    const y0 = 18 + rnd() * 90;
    const y1 = 150 + rnd() * 88;
    const w = 0.6 + rnd() * 1.8;
    const a = 0.18 + rnd() * 0.45;
    g.strokeStyle = `rgba(235,240,247,${a.toFixed(3)})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x + (rnd() - 0.5) * 6, y1);
    g.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const x = 20 + rnd() * 24;
    g.strokeStyle = `rgba(170,178,188,${(0.12 + rnd() * 0.18).toFixed(3)})`;
    g.lineWidth = 2 + rnd() * 3;
    g.beginPath();
    g.moveTo(x, 30 + rnd() * 40);
    g.lineTo(x + (rnd() - 0.5) * 8, 180 + rnd() * 40);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const FLAT_FRAME: ScratchRoadFrame = { tx: 0, tz: 1, nx: 1, nz: 0, slope: 0 };

export class CollisionScratches {
  readonly mesh: THREE.InstancedMesh;

  private readonly slots: ScratchSlot[] = [];
  private readonly rnd = mulberry32(66061);
  private cursor = 0;
  private aliveCount = 0;
  private enabled = true;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const tex = makeScratchTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0x9aa2ad,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, SCRATCH_DECAL_COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SCRATCH_DECAL_COUNT; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.slots.push({ alive: false });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mesh);
  }

  get activeCount(): number {
    return this.aliveCount;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.mesh.visible = enabled;
    if (!enabled) this.clear();
  }

  clear(): void {
    if (this.aliveCount === 0 && this.cursor === 0) return;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SCRATCH_DECAL_COUNT; i++) {
      this.slots[i].alive = false;
      this.mesh.setMatrixAt(i, zero);
    }
    this.cursor = 0;
    this.aliveCount = 0;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.clear();
  }

  onCollision(ev: CollisionEvent, groundY: number, frame?: ScratchRoadFrame | null): void {
    if (!this.enabled) return;
    const nlen = Math.hypot(ev.nx, ev.nz) || 1;
    const nx = ev.nx / nlen;
    const nz = ev.nz / nlen;
    const { tx, tz } = contactTangent(nx, nz);
    const rf = frame ?? FLAT_FRAME;
    const count = scratchCountFor(ev.kind, ev.impactKmh, ev.slideKmh);
    const baseLen = scratchLengthM(ev.kind, ev.impactKmh, ev.slideKmh);
    const baseW = scratchWidthM(ev.kind);
    for (let i = 0; i < count; i++) {
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % SCRATCH_DECAL_COUNT;
      const len = baseLen * (0.65 + this.rnd() * 0.65);
      const width = baseW * (0.7 + this.rnd() * 0.6);
      const along = (this.rnd() - 0.5) * baseLen * 0.9 + (i - (count - 1) * 0.5) * baseLen * 0.28;
      const lateral = (this.rnd() - 0.5) * 0.34;
      const px = ev.x + tx * along + nx * lateral;
      const pz = ev.z + tz * along + nz * lateral;
      // Sedikit miring agar tiap goresan tidak identik.
      const skew = (this.rnd() - 0.5) * 0.42;
      const cs = Math.cos(skew);
      const sn = Math.sin(skew);
      const dirX = tx * cs + tz * sn;
      const dirZ = tz * cs - tx * sn;
      setRoadSurfaceQuaternion(tmpQuat, rf.tx, rf.tz, rf.nx, rf.nz, rf.slope, dirX, dirZ);
      tmpPos.set(px, groundY + 0.012, pz);
      tmpScale.set(width, 1, len);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      this.mesh.setMatrixAt(slot, tmpMat);
      if (!this.slots[slot].alive) {
        this.slots[slot].alive = true;
        this.aliveCount++;
      }
    }
    this.mesh.count = this.aliveCount;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
    this.mesh.dispose();
  }
}

const tmpQuat = new THREE.Quaternion();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const tmpMat = new THREE.Matrix4();
