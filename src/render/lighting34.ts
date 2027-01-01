import * as THREE from 'three/webgpu';
import { clamp, float, mix, normalize, positionLocal, pow, vec3 } from 'three/tsl';
import { TUNNEL_LIGHT_LATERAL, tunnelCeilingHeight, type RoadSpline } from '../road/spline';
import { PJU_LIGHT_LATERAL, PJU_LIGHT_Y, PJU_PHASE, PJU_SPACING } from './pjuConfig';

/** Langit malam gelap di zenith dengan glow kota redup di horizon (TSL, memakai arah lokal skybox). */
export function createNightBackgroundNode(): THREE.Node<'vec3'> {
  // Background.mesh adalah bola unit yang tidak ikut bergeser dengan kamera,
  // jadi arah sinar langit yang benar adalah normalize(positionLocal) (bukan positionWorld - cameraPosition).
  const dir = normalize(positionLocal);
  const h = clamp(dir.y, 0.0, 1.0);
  // Nilai linear (mengingat sRGB OETF + exposure 1.5 membuat 0.03 linear tampak abu terang)
  const zenith = vec3(0.0004, 0.0006, 0.0015);
  const horizonCool = vec3(0.006, 0.011, 0.024);
  const horizonWarm = vec3(0.016, 0.008, 0.004);

  const skyBand = pow(float(1).sub(h), 7.5);
  const cityGlow = pow(float(1).sub(h), 16.0);
  return mix(zenith, horizonCool, skyBand).add(horizonWarm.mul(cityGlow));
}

/** IBL malam HDR (dibuat sekali saat startup) untuk pantulan tajam cat clearcoat & rim light. */
export function createNightIBL(renderer: THREE.WebGPURenderer): THREE.Texture {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x040710);

  const geo = new THREE.PlaneGeometry(3.2, 0.75);
  for (let i = 0; i < 16; i++) {
    const isSodium = i % 3 !== 0;
    const col = new THREE.Color(isSodium ? 0xffa852 : 0xb8d4ff).multiplyScalar(isSodium ? 1.55 : 1.25);
    const mat = new THREE.MeshBasicMaterial({
      color: col,
      side: THREE.DoubleSide,
    });
    const p = new THREE.Mesh(geo, mat);
    const a = (i / 16) * Math.PI * 2;
    p.position.set(Math.cos(a) * 11, 2.6 + (i % 4) * 0.9, Math.sin(a) * 11);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  // Lantai pantul gelap-terang agar sisi bawah bodi & diffuser punya kontras aspal malam
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshBasicMaterial({ color: 0x0b0f17 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2;
  env.add(floor);
  const floorCenter = new THREE.Mesh(
    new THREE.PlaneGeometry(5.5, 24),
    new THREE.MeshBasicMaterial({ color: 0x1e1711 }),
  );
  floorCenter.rotation.x = -Math.PI / 2;
  floorCenter.position.y = -1.98;
  env.add(floorCenter);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.04).texture;
  pmrem.dispose();
  geo.dispose();
  return tex;
}

const POLE_SPACING = PJU_SPACING;
const FADE_NEAR = 18;
const FADE_FAR = 36;
const CAR_TOP_Y = 1.3;

function pjuPoleFade(dist: number): number {
  const t = Math.max(0, Math.min(1, (dist - FADE_NEAR) / (FADE_FAR - FADE_NEAR)));
  return 1 - t * t * (3 - 2 * t);
}

/** Attenuasi PointLight yang sama dengan shader Three (decay + cutoff window). */
function pjuAttenuation(dist: number, cutoff: number, decay: number): number {
  const distanceFalloff = 1 / Math.max(Math.pow(dist, decay), 0.01);
  if (cutoff <= 0) return distanceFalloff;
  const w = Math.max(0, 1 - Math.pow(dist / cutoff, 4));
  return distanceFalloff * w * w;
}

export const PJU_LIGHT_TAG = 'rollingStreetLight';

/** Bungkus posisi s ke [0, spacing) agar fase PJU tetap presisi & kontinu (termasuk s negatif). */
export function wrapPjuPhase(s: number, spacing = PJU_SPACING): number {
  const m = s % spacing;
  if (m < 0) return m + spacing;
  return m === 0 ? 0 : m;
}

/** Level terang-redup cahaya PJU di bodi mobil pada posisi s tertentu (0..1). */
function pjuCarLevelAt(s: number, lateral: number, cutoff: number, decay: number): number {
  const base = PJU_LIGHT_Y - CAR_TOP_Y;
  const maxRaw = pjuAttenuation(Math.hypot(lateral, base), cutoff, decay);
  const minRaw = 2 * pjuAttenuation(Math.hypot(lateral, base, POLE_SPACING * 0.5), cutoff, decay);
  if (maxRaw <= minRaw + 1e-9) return 0;
  const centerPole = Math.round((s - PJU_PHASE) / POLE_SPACING);
  let raw = 0;
  for (const offset of [-1, 0, 1]) {
    const poleS = (centerPole + offset) * POLE_SPACING + PJU_PHASE;
    const fade = pjuPoleFade(Math.abs(poleS - s));
    if (fade <= 0) continue;
    raw += fade * pjuAttenuation(Math.hypot(lateral, base, poleS - s), cutoff, decay);
  }
  return Math.max(0, Math.min(1, (raw - minRaw) / (maxRaw - minRaw)));
}

/**
 * 3 PointLight bergulir (jumlah tetap, selalu ada di scene agar tidak pernah compile shader ulang).
 * Intensitas memudar halus dengan jarak sehingga transisi antar tiang 35 m bebas kedipan.
 */
export class RollingStreetLights {
  readonly lights: THREE.PointLight[] = [];
  // Ditempatkan di X = 5.8 m pada Y = 6.8 m (tinggi efektif, bukan tinggi geometri tiang);
  // intensitas dinaikkan agar sapuan highlight jelas mengalir dari kap depan -> atap -> spatbor belakang tiap melewati tiang 35 m.
  maxIntensity = 70;
  /** 0 saat cahaya PJU paling redup di mobil, 1 saat paling terang; mengatur terang-redup IBL. */
  level = 0;
  private readonly streetColor = new THREE.Color(0xffb466);
  private readonly tunnelColor = new THREE.Color(0xcfe0ff);
  private readonly tunnelLightY = tunnelCeilingHeight(TUNNEL_LIGHT_LATERAL) - 0.65;

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb466, 0, 26, 1.4);
      l.position.set(PJU_LIGHT_LATERAL, PJU_LIGHT_Y, PJU_PHASE + i * POLE_SPACING);
      // Tandai lampu bergulir agar lighting model bodi bisa melewati specular PJU saja.
      l.userData[PJU_LIGHT_TAG] = true;
      scene.add(l);
      this.lights.push(l);
    }
  }

  update(playerZ: number, enabled: boolean, spline?: RoadSpline, playerS?: number, playerD = 0, tunnelBlend = 0): void {
    if (!enabled) {
      for (const l of this.lights) l.intensity = 0;
      this.level = 0;
      return;
    }
    const sPos = spline && playerS !== undefined ? playerS : playerZ;
    const centerPole = Math.round((sPos - PJU_PHASE) / POLE_SPACING);
    const lateral = Math.abs(playerD - PJU_LIGHT_LATERAL);
    const lightY = PJU_LIGHT_Y + (this.tunnelLightY - PJU_LIGHT_Y) * tunnelBlend;
    for (const offset of [-1, 0, 1]) {
      const poleIdx = centerPole + offset;
      const slot = ((poleIdx % 3) + 3) % 3;
      const poleS = poleIdx * POLE_SPACING + PJU_PHASE;
      const dist = Math.abs(poleS - sPos);
      const fade = pjuPoleFade(dist);
      const l = this.lights[slot];
      if (spline && poleS >= 0) {
        const sp = spline.sampleAt(poleS);
        l.position.set(
          sp.x + TUNNEL_LIGHT_LATERAL * sp.nx,
          sp.y + lightY,
          sp.z + TUNNEL_LIGHT_LATERAL * sp.nz,
        );
      } else {
        l.position.set(TUNNEL_LIGHT_LATERAL, lightY, poleS);
      }
      l.intensity = this.maxIntensity * fade * (1 + 0.7 * tunnelBlend);
      l.color.copy(this.streetColor).lerp(this.tunnelColor, tunnelBlend);
    }
    const ref = this.lights[0];
    this.level = pjuCarLevelAt(sPos, lateral, ref.distance, ref.decay);
  }
}
