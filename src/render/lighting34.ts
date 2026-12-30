import * as THREE from 'three/webgpu';
import { clamp, float, mix, normalize, positionLocal, pow, vec3 } from 'three/tsl';
import type { RoadSpline } from '../road/spline';

/** Langit malam gelap di zenith dengan glow kota redup di horizon (TSL, memakai arah lokal skybox). */
export function createNightBackgroundNode(): THREE.Node<'vec3'> {
  // Background.mesh adalah bola unit yang tidak ikut bergeser dengan kamera,
  // jadi arah sinar langit yang benar adalah normalize(positionLocal) (bukan positionWorld - cameraPosition).
  const dir = normalize(positionLocal);
  const h = clamp(dir.y, 0.0, 1.0);
  // Nilai linear (mengingat sRGB OETF + exposure 1.5 membuat 0.03 linear tampak abu terang)
  const zenith = vec3(0.0004, 0.0006, 0.0015);
  const horizonCool = vec3(0.0045, 0.0075, 0.015);
  const horizonWarm = vec3(0.014, 0.0065, 0.003);

  const skyBand = pow(float(1).sub(h), 7.5);
  const cityGlow = pow(float(1).sub(h), 16.0);
  return mix(zenith, horizonCool, skyBand).add(horizonWarm.mul(cityGlow));
}

/** IBL malam (dibuat sekali saat startup) untuk pantulan cat clearcoat & metal. */
export function createNightIBL(renderer: THREE.WebGPURenderer): THREE.Texture {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x060a14);

  const geo = new THREE.PlaneGeometry(3.4, 0.9);
  for (let i = 0; i < 16; i++) {
    const isSodium = i % 3 !== 0;
    const mat = new THREE.MeshBasicMaterial({
      color: isSodium ? 0xffb86c : 0x7cb2ff,
      side: THREE.DoubleSide,
    });
    const p = new THREE.Mesh(geo, mat);
    const a = (i / 16) * Math.PI * 2;
    p.position.set(Math.cos(a) * 11, 2.5 + (i % 4) * 0.9, Math.sin(a) * 11);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  // Strip lampu sodium di atas (y = 8..10 m) agar atap dan kap mobil memantulkan sorot lampu jalan
  const overGeo = new THREE.PlaneGeometry(1.8, 6.0);
  for (const zOff of [-6, 0, 6]) {
    const p = new THREE.Mesh(overGeo, new THREE.MeshBasicMaterial({ color: 0xffc680, side: THREE.DoubleSide }));
    p.position.set(0, 9.5, zOff);
    p.rotation.x = Math.PI / 2;
    env.add(p);
  }
  // Lantai pantul lembut agar bagian bawah bodi tidak terlalu gelap
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshBasicMaterial({ color: 0x10141c }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2;
  env.add(floor);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.04).texture;
  pmrem.dispose();
  geo.dispose();
  return tex;
}

/**
 * 3 PointLight bergulir (jumlah tetap, selalu ada di scene agar tidak pernah compile shader ulang).
 * Intensitas memudar halus dengan jarak sehingga transisi antar tiang 25 m bebas kedipan.
 */
export class RollingStreetLights {
  readonly lights: THREE.PointLight[] = [];
  // Ditempatkan di X = 5.8 m (tepat di atas jalur pemain) pada Y = 6.8 m agar highlight hangat
  // jelas menyapu atap dan kap mobil, sementara aspal gelap tetap tidak terlalu terang.
  private readonly maxIntensity = 38;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb466, 0, 22, 1.7);
      l.position.set(5.8, 6.8, 12.5 + i * 25);
      scene.add(l);
      this.lights.push(l);
    }
  }

  update(playerZ: number, enabled: boolean, spline?: RoadSpline, playerS?: number): void {
    if (!enabled) {
      for (const l of this.lights) l.intensity = 0;
      return;
    }
    const sPos = spline && playerS !== undefined ? playerS : playerZ;
    const centerPole = Math.round((sPos - 12.5) / 25);
    for (const offset of [-1, 0, 1]) {
      const poleIdx = centerPole + offset;
      const slot = ((poleIdx % 3) + 3) % 3;
      const poleS = poleIdx * 25 + 12.5;
      const dist = Math.abs(poleS - sPos);
      // Smoothstep dari 18 m ke 36 m: tepat 0 sebelum slot berpindah di 37.5 m -> nol kedipan
      const t = Math.max(0, Math.min(1, (dist - 18) / 18));
      const fade = 1 - t * t * (3 - 2 * t);
      const l = this.lights[slot];
      if (spline && poleS >= 0) {
        const sp = spline.sampleAt(poleS);
        l.position.set(sp.x + 5.8 * sp.nx, 6.8, sp.z + 5.8 * sp.nz);
      } else {
        l.position.set(5.8, 6.8, poleS);
      }
      l.intensity = this.maxIntensity * fade;
    }
  }
}
