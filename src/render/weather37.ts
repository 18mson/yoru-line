import * as THREE from 'three/webgpu';
import { attribute, float, mod, uniform, vec3 } from 'three/tsl';
import { sprayEmissionRate, sprayStrength, rainStreakVector, rainFallVector } from './effectsMath';

const RAIN_DROPS = 700;
const SPRAY_COUNT = 72;
const RAIN_BOX_H = 16;
/** Pengali tetap efek cipratan air. */
const SPRAY_INTENSITY = 0.1;

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSoftDisc(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRainLines(): {
  mesh: THREE.LineSegments;
  uTime: THREE.UniformNode<'float', number>;
  uCamPos: THREE.UniformNode<'vec3', THREE.Vector3>;
  uStreak: THREE.UniformNode<'vec3', THREE.Vector3>;
  uFall: THREE.UniformNode<'vec3', THREE.Vector3>;
  uOpacity: THREE.UniformNode<'float', number>;
} {
  const rnd = mulberry32(3706);
  const base = new Float32Array(RAIN_DROPS * 2 * 3);
  const speed = new Float32Array(RAIN_DROPS * 2);
  const end = new Float32Array(RAIN_DROPS * 2);
  for (let i = 0; i < RAIN_DROPS; i++) {
    const bx = rnd() * 44 - 22;
    const by = rnd() * RAIN_BOX_H;
    // Kamera menghadap +Z (depan mobil), jadi mayoritas kotak hujan harus di depan kamera.
    const bz = rnd() * 50 - 10;
    const sp = 0.7 + rnd() * 0.6;
    for (let k = 0; k < 2; k++) {
      const v = i * 2 + k;
      base[v * 3] = bx;
      base[v * 3 + 1] = by;
      base[v * 3 + 2] = bz;
      speed[v] = sp;
      end[v] = k;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));

  const uTime = uniform(0);
  const uCamPos = uniform(new THREE.Vector3());
  const uStreak = uniform(new THREE.Vector3(0, 0.38, 0));
  const uFall = uniform(new THREE.Vector3(0, -18, 0));
  const uOpacity = uniform(0.34);

  const mat = new THREE.LineBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const aSpeed = attribute('aSpeed', 'float');
  const aEnd = attribute('aEnd', 'float');
  // Posisi dasar tiap tetesan diambil dari atribut position, lalu dijatuhkan berulang di dalam kotak
  // mengikuti vektor hujan relatif kamera (turun + terdorong ke belakang seiring laju mobil).
  const basePos = attribute('position', 'vec3');
  const fall = basePos.add(uFall.mul(uTime).mul(aSpeed));
  // Wrap per sumbu ke ukuran kotak hujan; mod WGSL bisa negatif, jadi dibungkus sekali lagi.
  const x = mod(mod(fall.x.add(float(22.0)), float(44.0)).add(float(44.0)), float(44.0)).sub(float(22.0));
  const y = mod(mod(fall.y, float(RAIN_BOX_H)).add(float(RAIN_BOX_H)), float(RAIN_BOX_H)).sub(float(4.0));
  const z = mod(mod(fall.z.add(float(10.0)), float(50.0)).add(float(50.0)), float(50.0)).sub(float(10.0));
  const head = uCamPos.add(vec3(x, y, z));
  mat.positionNode = head.add(uStreak.mul(aSpeed).mul(aEnd));
  mat.colorNode = vec3(0.52, 0.66, 0.88);
  mat.opacityNode = uOpacity;

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.matrixAutoUpdate = false;
  return { mesh, uTime, uCamPos, uStreak, uFall, uOpacity };
}

interface SprayParticle {
  alive: boolean;
  age: number;
  life: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number;
}

function createSpray(car: THREE.Object3D): {
  mesh: THREE.InstancedMesh;
  particles: SprayParticle[];
  rnd: () => number;
} {
  const rnd = mulberry32(3707);
  const geo = new THREE.PlaneGeometry(1, 1);
  const tex = makeSoftDisc();
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    color: 0xffffff,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, SPRAY_COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 11;
  mesh.matrixAutoUpdate = false;
  const black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < SPRAY_COUNT; i++) mesh.setColorAt(i, black);
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const particles: SprayParticle[] = [];
  for (let i = 0; i < SPRAY_COUNT; i++) {
    particles.push({ alive: false, age: 0, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.5 });
  }
  car.add(mesh);
  return { mesh, particles, rnd };
}

export interface WeatherUpdate {
  /** detik */
  dt: number;
  /** detik waktu animasi */
  timeSec: number;
  /** kecepatan maju mobil (m/s, bisa negatif saat mundur) */
  speed: number;
  /** yaw mobil (rad) untuk arah streak hujan di dunia */
  yaw: number;
  camera: THREE.PerspectiveCamera;
  car: THREE.Object3D;
  /** 0 = luar, 1 = dalam terowongan (hujan/cipratan diredam). */
  tunnelBlend?: number;
}

export class Weather37 {
  readonly rain: THREE.LineSegments;
  readonly spray: THREE.InstancedMesh;
  private uTime: THREE.UniformNode<'float', number>;
  private uCamPos: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uStreak: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uFall: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uOpacity: THREE.UniformNode<'float', number>;
  private particles: SprayParticle[];
  private rnd: () => number;
  private emitAcc = 0;
  private rainOn = true;
  private frame = 0;

  constructor(scene: THREE.Scene, car: THREE.Object3D) {
    const rain = createRainLines();
    this.rain = rain.mesh;
    this.uTime = rain.uTime;
    this.uCamPos = rain.uCamPos;
    this.uStreak = rain.uStreak;
    this.uFall = rain.uFall;
    this.uOpacity = rain.uOpacity;
    scene.add(this.rain);

    const spray = createSpray(car);
    this.spray = spray.mesh;
    this.particles = spray.particles;
    this.rnd = spray.rnd;
  }

  setRainEnabled(enabled: boolean): void {
    this.rainOn = enabled;
    this.rain.visible = enabled;
    if (!enabled) {
      this.spray.visible = false;
      for (const p of this.particles) p.alive = false;
    }
  }

  update(o: WeatherUpdate): void {
    const kmh = Math.abs(o.speed) * 3.6;
    const indoor = Math.max(0, Math.min(1, o.tunnelBlend ?? 0));
    const rainVis = 1 - indoor;
    const sprayBase = sprayStrength(kmh) * rainVis;
    const spray = sprayBase * SPRAY_INTENSITY;
    this.rain.visible = this.rainOn && rainVis > 0.001;
    this.spray.visible = this.rainOn && spray > 0.01;
    if (!this.rainOn) return;

    this.uTime.value = o.timeSec;
    this.uCamPos.value.copy(o.camera.position);
    // Streak miring ke belakang (berlawanan arah laju) + jatuh ke bawah:
    // ujung atas (aEnd=1) bergeser ke depan relatif terhadap ujung bawah, jadi dari samping terlihat "/" saat melaju.
    // Lintasan jatuh memakai arah yang sama (turun + ke belakang) agar gerakan dan bentuk tetesan konsisten.
    const s = rainStreakVector(o.yaw, o.speed);
    this.uStreak.value.set(s.x, s.y, s.z);
    const f = rainFallVector(o.yaw, o.speed);
    this.uFall.value.set(f.x, f.y, f.z);
    const fwdSpeed = Math.max(0, o.speed);
    this.uOpacity.value = (0.28 + Math.min(0.12, kmh / 1600)) * rainVis;

    if (!this.spray.visible) {
      for (const p of this.particles) p.alive = false;
      this.emitAcc = 0;
      return;
    }

    const dt = Math.min(0.05, Math.max(0, o.dt));
    // Emit partikel cipratan dari roda belakang (kiri/kanan bergantian).
    this.emitAcc += dt * sprayEmissionRate(kmh, SPRAY_INTENSITY);
    this.frame++;
    let emitGuard = 0;
    while (this.emitAcc >= 1 && emitGuard++ < 16) {
      this.emitAcc -= 1;
      const slot = this.particles.find((p) => !p.alive);
      if (!slot) break;
      const side = this.frame % 2 === 0 ? -1 : 1;
      slot.alive = true;
      slot.age = 0;
      slot.life = 0.22 + this.rnd() * 0.2;
      slot.x = side * (0.68 + this.rnd() * 0.16);
      slot.y = 0.07 + this.rnd() * 0.1;
      slot.z = -1.42 + this.rnd() * 0.3;
      slot.vx = side * (0.5 + this.rnd() * 1.1) + (this.rnd() - 0.5) * 0.5;
      slot.vy = 0.5 + this.rnd() * 1.6;
      slot.vz = -(fwdSpeed * 0.1 + 0.8 + this.rnd() * 1.6);
      slot.size = 0.18 + this.rnd() * 0.16;
    }

    const qLocal = tmpQ.copy(o.car.quaternion).invert().multiply(o.camera.quaternion);
    const pos = tmpV;
    const scale = tmpS;
    const col = tmpC;
    const baseCol = tmpC2.setRGB(0.46, 0.58, 0.76);
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.alive) {
        p.age += dt;
        if (p.age >= p.life) {
          p.alive = false;
        } else {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          p.vy -= 0.9 * dt;
          p.vz += 1.4 * dt; // seret udara menarik cipratan kembali mendekati laju mobil
        }
      }
      if (!p.alive) {
        pos.set(0, -100, 0);
        scale.setScalar(0);
        tmpM.compose(pos, qLocal, scale);
        this.spray.setMatrixAt(i, tmpM);
        this.spray.setColorAt(i, col.setRGB(0, 0, 0));
        continue;
      }
      const t = p.age / p.life;
      const nearCam = Math.max(0, Math.min(1, (p.z + 3) / 0.8));
      const fade = Math.min(1, Math.pow(1 - t, 1.5) * spray) * nearCam;
      const s = p.size * (1 + t * 1.4);
      pos.set(p.x, p.y + t * 0.25, p.z);
      scale.setScalar(s);
      tmpM.compose(pos, qLocal, scale);
      this.spray.setMatrixAt(i, tmpM);
      this.spray.setColorAt(i, col.copy(baseCol).multiplyScalar(fade));
    }
    this.spray.instanceMatrix.needsUpdate = true;
    if (this.spray.instanceColor) this.spray.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.rain.geometry.dispose();
    (this.rain.material as THREE.Material).dispose();
    this.spray.geometry.dispose();
    const m = this.spray.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
    this.spray.dispose();
  }
}

const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const tmpM = new THREE.Matrix4();
