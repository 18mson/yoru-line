import * as THREE from 'three/webgpu';
import { attribute, float, max, mod, uniform, vec3 } from 'three/tsl';
import {
  RAIN_LIGHT_RADIUS,
  sprayEmissionRate,
  sprayStrength,
  rainStreakVector,
  rainFallVector,
  splashFade,
  splashOffset,
} from './effectsMath';

/** Fase 4.1: 2500 tetesan dalam kotak yang lebih rapat di sekitar kamera. */
const RAIN_DROPS = 2500;
const RAIN_BOX_X = 14;
const RAIN_BOX_Z_MIN = -6;
const RAIN_BOX_Z_LEN = 32;
const RAIN_BOX_H = 14;
const RAIN_BOX_Y_MIN = -3;
const SPRAY_COUNT = 140;
/** Fase 4.2: pool cipratan NPC (dunia) terpisah dari cipratan pemain. */
const SPRAY_NPC_COUNT = 320;
/** Fase 4.3: percikan hujan kecil di aspal dekat kamera (dunia, bukan menempel kamera). */
const SPLASH_COUNT = 72;
const SPLASH_RATE = 160;
/** Pengali tetap kecerahan cipratan air. */
const SPRAY_INTENSITY = 0.1;
/** Pengali terpisah untuk laju pancaran agar lebih tebal di kecepatan tinggi tanpa membuat tiap partikel lebih terang. */
const SPRAY_RATE = 0.6;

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

/** Cincin tipis untuk percikan hujan yang mengenai aspal. */
function makeSplashRing(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.36, 'rgba(255,255,255,0.03)');
  grad.addColorStop(0.64, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 48, 48);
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
  uLights: THREE.UniformNode<'vec3', THREE.Vector3>[];
  uLightW: THREE.UniformNode<'vec3', THREE.Vector3>;
} {
  const rnd = mulberry32(3706);
  const base = new Float32Array(RAIN_DROPS * 2 * 3);
  const speed = new Float32Array(RAIN_DROPS * 2);
  const end = new Float32Array(RAIN_DROPS * 2);
  for (let i = 0; i < RAIN_DROPS; i++) {
    const bx = rnd() * RAIN_BOX_X * 2 - RAIN_BOX_X;
    const by = rnd() * RAIN_BOX_H;
    // Kamera menghadap +Z (depan mobil), kotak rapat di sekitar kamera dan condong ke depan.
    const bz = RAIN_BOX_Z_MIN + rnd() * RAIN_BOX_Z_LEN;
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
  const uOpacity = uniform(0.26);
  // Fase 4.1: 3 lampu jalan (posisi + bobot intensitas) agar tetesan di dekat lampu lebih terang.
  const uLights = [uniform(new THREE.Vector3(0, -999, 0)), uniform(new THREE.Vector3(0, -999, 0)), uniform(new THREE.Vector3(0, -999, 0))];
  const uLightW = uniform(new THREE.Vector3(0, 0, 0));

  const mat = new THREE.LineBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const aSpeed = attribute('aSpeed', 'float');
  const aEnd = attribute('aEnd', 'float');
  // Medan tetesan berjangkar dunia di sekitar kamera: posisi dunia = basePos + jatuh, lalu
  // direlatifkan ke kamera dan di-wrap ke kotak. Saat kamera bergerak, tetesan tertinggal
  // di dunia (parallax) alih-alih ikut menempel pada kamera.
  const basePos = attribute('position', 'vec3');
  const worldPos = basePos.add(uFall.mul(uTime).mul(aSpeed));
  const rel = worldPos.sub(uCamPos);
  // Wrap per sumbu ke ukuran kotak hujan; mod WGSL bisa negatif, jadi dibungkus sekali lagi.
  const x = mod(mod(rel.x.add(float(RAIN_BOX_X)), float(RAIN_BOX_X * 2)).add(float(RAIN_BOX_X * 2)), float(RAIN_BOX_X * 2)).sub(float(RAIN_BOX_X));
  const y = mod(mod(rel.y, float(RAIN_BOX_H)).add(float(RAIN_BOX_H)), float(RAIN_BOX_H)).add(float(RAIN_BOX_Y_MIN));
  const z = mod(mod(rel.z.sub(float(RAIN_BOX_Z_MIN)), float(RAIN_BOX_Z_LEN)).add(float(RAIN_BOX_Z_LEN)), float(RAIN_BOX_Z_LEN)).add(float(RAIN_BOX_Z_MIN));
  const head = uCamPos.add(vec3(x, y, z));

  const lightTerm = (lp: THREE.UniformNode<'vec3', THREE.Vector3>, w: number) => {
    const d = head.sub(lp).length().div(float(RAIN_LIGHT_RADIUS));
    const f = max(float(0), float(1).sub(d));
    const weight = w === 0 ? uLightW.x : (w === 1 ? uLightW.y : uLightW.z);
    return f.mul(f).mul(weight);
  };
  const boost = float(1).add(lightTerm(uLights[0], 0).add(lightTerm(uLights[1], 1)).add(lightTerm(uLights[2], 2)).mul(2.6));

  mat.positionNode = head.add(uStreak.mul(aSpeed).mul(aEnd));
  mat.colorNode = vec3(0.52, 0.66, 0.88).mul(boost);
  mat.opacityNode = uOpacity;

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.matrixAutoUpdate = false;
  return { mesh, uTime, uCamPos, uStreak, uFall, uOpacity, uLights, uLightW };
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

function createNpcSpray(scene: THREE.Scene): {
  mesh: THREE.InstancedMesh;
  particles: SprayParticle[];
  rnd: () => number;
} {
  const rnd = mulberry32(3712);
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
  const mesh = new THREE.InstancedMesh(geo, mat, SPRAY_NPC_COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 11;
  mesh.matrixAutoUpdate = false;
  const black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < SPRAY_NPC_COUNT; i++) mesh.setColorAt(i, black);
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const particles: SprayParticle[] = [];
  for (let i = 0; i < SPRAY_NPC_COUNT; i++) {
    particles.push({ alive: false, age: 0, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.5 });
  }
  scene.add(mesh);
  return { mesh, particles, rnd };
}

interface SplashParticle {
  alive: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  size: number;
}

/** Percikan hujan berupa cincin pipih di aspal, dipaku di koordinat dunia agar tidak ikut kamera. */
function createSplash(scene: THREE.Scene): {
  mesh: THREE.InstancedMesh;
  particles: SplashParticle[];
  rnd: () => number;
} {
  const rnd = mulberry32(3713);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const tex = makeSplashRing();
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    color: 0xffffff,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, SPLASH_COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  mesh.matrixAutoUpdate = false;
  const black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < SPLASH_COUNT; i++) mesh.setColorAt(i, black);
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const particles: SplashParticle[] = [];
  for (let i = 0; i < SPLASH_COUNT; i++) {
    particles.push({ alive: false, age: 0, life: 1, x: 0, y: 0, z: 0, size: 0.2 });
  }
  scene.add(mesh);
  return { mesh, particles, rnd };
}

/** Sumber cipratan ban NPC (dihitung world dari traffic + spline, tanpa alokasi per frame). */
export interface TrafficSpraySource {
  id: number;
  x: number;
  y: number;
  z: number;
  /** arah hadap (unit, bidang XZ) */
  fx: number;
  fz: number;
  /** laju (m/s, selalu positif) */
  speed: number;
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
  /** NPC untuk cipratan ban (Fase 4.2). */
  npcs?: readonly TrafficSpraySource[];
  /** Lampu jalan aktif untuk menerangi tetesan hujan (Fase 4.1). */
  lights?: readonly THREE.PointLight[];
  /** Tinggi aspal di titik dunia (x, z); null = di luar jalan (tidak ada percikan). */
  groundHeight?: (x: number, z: number) => number | null;
}

export class Weather37 {
  readonly rain: THREE.LineSegments;
  readonly spray: THREE.InstancedMesh;
  readonly npcSpray: THREE.InstancedMesh;
  readonly splash: THREE.InstancedMesh;
  private uTime: THREE.UniformNode<'float', number>;
  private uCamPos: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uStreak: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uFall: THREE.UniformNode<'vec3', THREE.Vector3>;
  private uOpacity: THREE.UniformNode<'float', number>;
  private uLights: THREE.UniformNode<'vec3', THREE.Vector3>[];
  private uLightW: THREE.UniformNode<'vec3', THREE.Vector3>;
  private particles: SprayParticle[];
  private npcParticles: SprayParticle[];
  private splashParticles: SplashParticle[];
  private npcEmitAcc = new Map<number, number>();
  private splashAcc = 0;
  private rnd: () => number;
  private npcRnd: () => number;
  private splashRnd: () => number;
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
    this.uLights = rain.uLights;
    this.uLightW = rain.uLightW;
    scene.add(this.rain);

    const spray = createSpray(car);
    this.spray = spray.mesh;
    this.particles = spray.particles;
    this.rnd = spray.rnd;

    const npcSpray = createNpcSpray(scene);
    this.npcSpray = npcSpray.mesh;
    this.npcParticles = npcSpray.particles;
    this.npcRnd = npcSpray.rnd;

    const splash = createSplash(scene);
    this.splash = splash.mesh;
    this.splashParticles = splash.particles;
    this.splashRnd = splash.rnd;
  }

  setRainEnabled(enabled: boolean): void {
    this.rainOn = enabled;
    this.rain.visible = enabled;
    if (!enabled) {
      this.spray.visible = false;
      this.npcSpray.visible = false;
      this.splash.visible = false;
      for (const p of this.particles) p.alive = false;
      for (const p of this.npcParticles) p.alive = false;
      for (const p of this.splashParticles) p.alive = false;
      this.npcEmitAcc.clear();
    }
  }

  update(o: WeatherUpdate): void {
    const kmh = Math.abs(o.speed) * 3.6;
    const indoor = Math.max(0, Math.min(1, o.tunnelBlend ?? 0));
    const rainVis = 1 - indoor;
    this.rain.visible = this.rainOn && rainVis > 0.001;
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
    this.uOpacity.value = (0.24 + Math.min(0.12, kmh / 1600)) * rainVis;

    // Fase 4.1: teruskan posisi + bobot (intensitas ternormalisasi) lampu jalan ke shader hujan.
    for (let i = 0; i < 3; i++) {
      const l = o.lights?.[i];
      if (l) {
        this.uLights[i].value.copy(l.position);
        const w = Math.max(0, Math.min(1.2, l.intensity / 70)) * rainVis;
        if (i === 0) this.uLightW.value.x = w;
        else if (i === 1) this.uLightW.value.y = w;
        else this.uLightW.value.z = w;
      } else if (i === 0) this.uLightW.value.x = 0;
      else if (i === 1) this.uLightW.value.y = 0;
      else this.uLightW.value.z = 0;
    }

    const dt = Math.min(0.05, Math.max(0, o.dt));
    const fwdSpeed = Math.max(0, o.speed);

    const sprayBase = sprayStrength(kmh) * rainVis;
    const spray = sprayBase * SPRAY_INTENSITY;
    this.spray.visible = this.rainOn && spray > 0.01;
    if (this.spray.visible) {
      // Emit partikel cipratan dari roda belakang (kiri/kanan bergantian per partikel).
      this.emitAcc += dt * sprayEmissionRate(kmh, SPRAY_RATE);
      let emitGuard = 0;
      while (this.emitAcc >= 1 && emitGuard++ < 16) {
        this.emitAcc -= 1;
        const slot = this.particles.find((p) => !p.alive);
        if (!slot) break;
        const side = (this.frame++ & 1) === 0 ? -1 : 1;
        slot.alive = true;
        slot.age = 0;
        slot.life = 0.22 + this.rnd() * 0.2;
        slot.x = side * (0.68 + this.rnd() * 0.16);
        slot.y = 0.07 + this.rnd() * 0.1;
        slot.z = -1.42 + this.rnd() * 0.3;
        slot.vx = side * (0.5 + this.rnd() * 1.1) + (this.rnd() - 0.5) * 0.5;
        slot.vy = 0.5 + this.rnd() * 1.6;
        slot.vz = -(fwdSpeed * 0.1 + 0.8 + this.rnd() * 1.6);
        // Kecepatan tinggi: butiran sedikit lebih besar/tebal agar terasa lebih deras.
        slot.size = (0.18 + this.rnd() * 0.16) * (1 + 0.35 * sprayBase);
      }
    } else {
      this.emitAcc = 0;
      for (const p of this.particles) p.alive = false;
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
      const sc = p.size * (1 + t * 1.4);
      pos.set(p.x, p.y + t * 0.25, p.z);
      scale.setScalar(sc);
      tmpM.compose(pos, qLocal, scale);
      this.spray.setMatrixAt(i, tmpM);
      this.spray.setColorAt(i, col.copy(baseCol).multiplyScalar(fade));
    }
    this.spray.instanceMatrix.needsUpdate = true;
    if (this.spray.instanceColor) this.spray.instanceColor.needsUpdate = true;

    this.updateNpcSpray(o, dt, rainVis);
    this.updateSplash(dt, rainVis, o);
  }

  private updateNpcSpray(o: WeatherUpdate, dt: number, rainVis: number): void {
    const sources = o.npcs;
    const visible = this.rainOn && rainVis > 0.05 && !!sources && sources.length > 0;
    this.npcSpray.visible = visible;
    if (!visible || !sources) {
      for (const p of this.npcParticles) p.alive = false;
      this.npcEmitAcc.clear();
      return;
    }
    if (dt > 0) {
      let emitted = 0;
      for (const src of sources) {
        const dx = src.x - o.camera.position.x;
        const dz = src.z - o.camera.position.z;
        if (dx * dx + dz * dz > 95 * 95) continue;
        const kmh = src.speed * 3.6;
        const str = sprayStrength(kmh) * rainVis;
        if (str <= 0.02) continue;
        // Laju per NPC lebih tinggi saat cepat; total disaring lagi oleh kapasitas pool.
        const rate = (18 + 115 * str) * SPRAY_RATE * 2.2;
        let acc = (this.npcEmitAcc.get(src.id) ?? 0) + dt * rate;
        while (acc >= 1 && emitted < 28) {
          acc -= 1;
          emitted++;
          const slot = this.npcParticles.find((p) => !p.alive);
          if (!slot) break;
          const side = (emitted & 1) === 0 ? -1 : 1;
          const rx = src.fz;
          const rz = -src.fx;
          const rxOff = rx * side * (0.62 + this.npcRnd() * 0.2);
          const rzOff = rz * side * (0.62 + this.npcRnd() * 0.2);
          slot.alive = true;
          slot.age = 0;
          slot.life = 0.22 + this.npcRnd() * 0.24;
          slot.x = src.x - src.fx * (1.35 + this.npcRnd() * 0.35) + rxOff;
          slot.z = src.z - src.fz * (1.35 + this.npcRnd() * 0.35) + rzOff;
          slot.y = src.y + 0.07 + this.npcRnd() * 0.1;
          const back = 1.2 + this.npcRnd() * 2.2;
          const lat = side * (0.4 + this.npcRnd() * 1.0) + (this.npcRnd() - 0.5) * 0.4;
          slot.vx = src.fx * (src.speed * 0.8 - back) + rx * lat;
          slot.vz = src.fz * (src.speed * 0.8 - back) + rz * lat;
          slot.vy = 0.5 + this.npcRnd() * 1.7;
          slot.size = (0.18 + this.npcRnd() * 0.18) * (1 + 0.35 * str);
        }
        this.npcEmitAcc.set(src.id, acc);
      }
      this.frame++;
    }

    const qCam = o.camera.quaternion;
    const col = tmpC3;
    const base = tmpC4.setRGB(0.44, 0.56, 0.74);
    const pos = tmpV2;
    const scale = tmpS2;
    for (let i = 0; i < this.npcParticles.length; i++) {
      const p = this.npcParticles[i];
      if (p.alive) {
        p.age += dt;
        if (p.age >= p.life) {
          p.alive = false;
        } else {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          p.vy -= 0.9 * dt;
        }
      }
      if (!p.alive) {
        pos.set(0, -100, 0);
        scale.setScalar(0);
        tmpM.compose(pos, qCam, scale);
        this.npcSpray.setMatrixAt(i, tmpM);
        this.npcSpray.setColorAt(i, col.setRGB(0, 0, 0));
        continue;
      }
      const t = p.age / p.life;
      const fade = Math.min(1, Math.pow(1 - t, 1.5) * SPRAY_INTENSITY * rainVis * 1.6);
      const sc = p.size * (1 + t * 1.5);
      pos.set(p.x, p.y + t * 0.22, p.z);
      scale.setScalar(sc);
      tmpM.compose(pos, qCam, scale);
      this.npcSpray.setMatrixAt(i, tmpM);
      this.npcSpray.setColorAt(i, col.copy(base).multiplyScalar(fade));
    }
    this.npcSpray.instanceMatrix.needsUpdate = true;
    if (this.npcSpray.instanceColor) this.npcSpray.instanceColor.needsUpdate = true;
  }

  private updateSplash(dt: number, rainVis: number, o: WeatherUpdate): void {
    const visible = this.rainOn && rainVis > 0.05;
    this.splash.visible = visible;
    if (!visible) {
      this.splashAcc = 0;
      for (const p of this.splashParticles) p.alive = false;
      return;
    }
    if (dt > 0) {
      // Arah pandang kamera diproyeksikan ke bidang XZ; percikan lahir di depan kamera
      // lalu tetap di titik dunia itu saat kamera/mobil melaju, sehingga terlihat menempel aspal.
      const dir = tmpSplashDir;
      o.camera.getWorldDirection(dir);
      dir.y = 0;
      if (dir.lengthSq() < 1e-6) dir.set(Math.sin(o.yaw), 0, Math.cos(o.yaw));
      dir.normalize();
      const rx = dir.z;
      const rz = -dir.x;
      const camX = o.camera.position.x;
      const camZ = o.camera.position.z;
      this.splashAcc += dt * SPLASH_RATE * (0.55 + 0.45 * rainVis);
      let guard = 0;
      while (this.splashAcc >= 1 && guard++ < 24) {
        this.splashAcc -= 1;
        const slot = this.splashParticles.find((p) => !p.alive);
        if (!slot) break;
        const off = splashOffset(this.splashRnd(), this.splashRnd());
        const sx = camX + dir.x * off.forward + rx * off.lateral;
        const sz = camZ + dir.z * off.forward + rz * off.lateral;
        // Jangan lahir di bawah bodi mobil (mencegah cincin tembus dari kolong).
        const cdx = sx - o.car.position.x;
        const cdz = sz - o.car.position.z;
        if (cdx * cdx + cdz * cdz < 2.3 * 2.3) continue;
        const gy = o.groundHeight ? o.groundHeight(sx, sz) : o.car.position.y;
        if (gy === null) continue;
        slot.alive = true;
        slot.age = 0;
        slot.life = 0.11 + this.splashRnd() * 0.09;
        slot.x = sx;
        slot.y = gy;
        slot.z = sz;
        slot.size = 0.13 + this.splashRnd() * 0.13;
      }
    }
    const col = tmpC3;
    const base = tmpC4.setRGB(0.36, 0.46, 0.62);
    const pos = tmpV2;
    const scale = tmpS2;
    const qId = tmpQ2.identity();
    for (let i = 0; i < this.splashParticles.length; i++) {
      const p = this.splashParticles[i];
      if (p.alive) {
        p.age += dt;
        if (p.age >= p.life) p.alive = false;
      }
      if (!p.alive) {
        pos.set(0, -100, 0);
        scale.setScalar(0);
        tmpM.compose(pos, qId, scale);
        this.splash.setMatrixAt(i, tmpM);
        this.splash.setColorAt(i, col.setRGB(0, 0, 0));
        continue;
      }
      const t = p.age / p.life;
      const fade = splashFade(t, rainVis);
      const s = p.size * (0.55 + t * 1.35);
      pos.set(p.x, p.y + 0.025, p.z);
      scale.set(s, 1, s);
      tmpM.compose(pos, qId, scale);
      this.splash.setMatrixAt(i, tmpM);
      this.splash.setColorAt(i, col.copy(base).multiplyScalar(fade));
    }
    this.splash.instanceMatrix.needsUpdate = true;
    if (this.splash.instanceColor) this.splash.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.rain.geometry.dispose();
    (this.rain.material as THREE.Material).dispose();
    for (const mesh of [this.spray, this.npcSpray, this.splash]) {
      mesh.geometry.dispose();
      const m = mesh.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
      mesh.dispose();
    }
  }
}

const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpSplashDir = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpS2 = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const tmpC3 = new THREE.Color();
const tmpC4 = new THREE.Color();
const tmpM = new THREE.Matrix4();
