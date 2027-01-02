import * as THREE from 'three/webgpu';
import {
  BRDF_GGX, BRDF_Lambert, F_Schlick, abs, attribute, cameraPosition, clamp, clearcoatNormalView,
  clearcoatRoughness, cos, diffuseContribution, dot, exp, float, floor, fract, length, luminance, max, min,
  mix, mod, normalLocal, normalView, normalWorld, normalize, positionGeometry, positionLocal,
  positionViewDirection, positionWorld, pow, reflect, roughness, sin, smoothstep, specularColor,
  specularColorBlended, specularF90, sqrt, step, texture, transformNormalToView, uniform, uv, vec2, vec3,
} from 'three/tsl';
import {
  PJU_HEAD_LATERAL, PJU_HEAD_Y, PJU_LIGHT_Y, PJU_PHASE, PJU_SPACING,
} from './pjuConfig';
import { PJU_LIGHT_TAG } from './lighting34';
import { MAX_NPC_DENTS, MAX_PLAYER_DENTS, type Dent } from '../traffic/dentDamage';
import {
  cockpitMirrorActive, createCockpitMirrorEmissiveNode,
} from './cockpitMirrors';
import { playerCarMaterialRole } from './playerCarMaterials';
import { buildDropletNormalMap, DROPLET_TEXTURE_SIZE, DROPLET_TILE_METERS } from './rainDroplets';
import {
  playerHeadlightIntensity, playerLampFL, playerLampFR, playerLampRL, playerLampRR, trafficHeadlightIntensity,
} from './materialUniforms';

export const DEFAULT_BODY_ENV_INTENSITY = 1.55;

/** Batas minimum roughness agar kilau specular tidak menjadi titik bloom saat malam. */
export const BODY_MIN_ROUGHNESS = 0.3;
export const GLASS_MIN_ROUGHNESS = 0.1;
export const CHROME_MIN_ROUGHNESS = 0.16;
/** Batas luminansi specular langsung bodi (lokal material, sebelum output/bloom). */
export const MAX_BODY_SPECULAR_LUMINANCE = 1.0;
/** Kekuatan strip refleksi analitik pengganti specular PJU pada bodi. */
export const BODY_PJU_STRIP_INTENSITY = 1.15;
/** Setengah lebar Gaussian tiap garis lampu di bidang pantul (meter). */
const BODY_STRIP_SIGMA = 1.4;

/** Posisi s mobil (meter) & offset lateral ke lampu PJU; dipakai kubah IBL bodi per-fragmen. */
export const bodyPjuPhase = uniform(0);
export const bodyPjuLateral = uniform(0.525);
export const bodyPjuCenterZ = uniform(0);
export const bodyPjuZScale = uniform(1);
/** 0 di luar terowongan, 1 di dalam (warna strip PJU hangat -> putih dingin). */
export const bodyPjuTunnel = uniform(0);
/** 0 saat lampu jalan mati/clay, 1 saat lampu PJU aktif. */
export const bodyPjuStripStrength = uniform(1);

/** Kerangka jalan dekat mobil untuk menghitung titik potong sinar pantul ke bidang PJU (bebas floating origin). */
export const bodyRoadCarX = uniform(0);
export const bodyRoadCarZ = uniform(0);
export const bodyRoadY = uniform(0);
export const bodyRoadTx = uniform(0);
export const bodyRoadTz = uniform(1);
export const bodyRoadNx = uniform(1);
export const bodyRoadNz = uniform(0);
/** Koordinat lateral mobil bertanda pada kerangka jalan (meter; + = kiri). */
export const bodyPlayerD = uniform(0);

/**
 * Faktor IBL 0.15..1 per titik bodi: setiap fragmen memakai posisi z lokalnya sendiri,
 * sehingga saat melaju ke depan bagian depan naik lebih dulu lalu redup lebih dulu.
 */
function createBodyPjuAoNode(): THREE.Node<'float'> {
  const s = bodyPjuPhase.add(positionLocal.z.sub(bodyPjuCenterZ).mul(bodyPjuZScale));
  const lateral = bodyPjuLateral;
  const baseDelta = PJU_LIGHT_Y - 1.3;
  const halfSpacing = PJU_SPACING * 0.5;
  const base2 = lateral.mul(lateral).add(float(baseDelta * baseDelta));
  const distAt = (dz: THREE.Node<'float'>) => sqrt(base2.add(dz.mul(dz)));
  const fadeAt = (d: THREE.Node<'float'>) => {
    const t = clamp(d.sub(18).div(18), 0, 1);
    return float(1).sub(t.mul(t).mul(float(3).sub(t.mul(2))));
  };
  const attAt = (d: THREE.Node<'float'>) => {
    const df = float(1).div(max(pow(d, float(1.4)), float(0.01)));
    const w = max(float(0), float(1).sub(pow(d.div(26), float(4))));
    return df.mul(w).mul(w);
  };
  const p = fract(s.sub(PJU_PHASE).div(PJU_SPACING)).mul(PJU_SPACING).sub(PJU_PHASE);
  const a = abs(p);
  const d0 = distAt(a);
  const d1 = distAt(float(PJU_SPACING).sub(a));
  const d2 = distAt(float(PJU_SPACING).add(a));
  const raw = fadeAt(a).mul(attAt(d0))
    .add(fadeAt(float(PJU_SPACING).sub(a)).mul(attAt(d1)))
    .add(fadeAt(float(PJU_SPACING).add(a)).mul(attAt(d2)));
  const maxRaw = attAt(sqrt(base2))
    .add(fadeAt(float(PJU_SPACING)).mul(float(2)).mul(attAt(sqrt(base2.add(float(PJU_SPACING * PJU_SPACING))))));
  const minRaw = attAt(sqrt(base2.add(float(halfSpacing * halfSpacing)))).mul(float(2));
  const level = clamp(raw.sub(minRaw).div(maxRaw.sub(minRaw)), 0, 1);
  return mix(float(0.4), float(1.0), level);
}

/**
 * Strip refleksi analitik PJU pada bodi (pengganti specular PointLight PJU yang dihapus).
 * Untuk tiap fragmen: sinar pantul R = reflect(-V, N) dipotong ke bidang lampu PJU
 * (y = roadY + PJU_HEAD_Y). Titik potong Q diproyeksikan ke kerangka jalan relatif
 * terhadap mobil, lalu dicocokkan dengan dua garis lampu memanjang di d = ±2.8 m
 * (Gaussian lateral + modulasi periodik 35 m di sepanjang jalan). Karena memakai selisih
 * Q - posisi mobil dan fase s modulo, hasilnya tidak meloncat saat floating origin bergeser.
 */
function createBodyPjuStripNode(mask?: THREE.Node<'float'>): THREE.Node<'vec3'> {
  const n = normalize(normalWorld);
  const view = normalize(cameraPosition.sub(positionWorld));
  const r = reflect(view.negate(), n);
  const planeY = bodyRoadY.add(float(PJU_HEAD_Y));
  // t = (planeY - P.y) / R.y; R.y <= 0 berarti pantulan ke bawah (tanpa garis lampu).
  const rayT = planeY.sub(positionWorld.y).div(max(r.y, float(0.05)));
  const relX = positionWorld.x.add(r.x.mul(rayT)).sub(bodyRoadCarX);
  const relZ = positionWorld.z.add(r.z.mul(rayT)).sub(bodyRoadCarZ);
  const sOff = relX.mul(bodyRoadTx).add(relZ.mul(bodyRoadTz));
  const dOff = relX.mul(bodyRoadNx).add(relZ.mul(bodyRoadNz));
  const sQ = bodyPjuPhase.add(sOff);
  const dQ = bodyPlayerD.add(dOff);

  const lineAt = (lateral: number): THREE.Node<'float'> => {
    const dd = dQ.sub(float(lateral)).div(float(BODY_STRIP_SIGMA));
    return exp(dd.mul(dd).negate());
  };
  const lines = lineAt(PJU_HEAD_LATERAL).add(lineAt(-PJU_HEAD_LATERAL));

  // Modulasi memanjang periodik mengikuti jarak tempuh; baseline > 0 agar garis tak pernah hilang.
  const phase = sQ.sub(float(PJU_PHASE)).div(float(PJU_SPACING)).mul(float(Math.PI * 2));
  const along = float(0.42).add(float(0.58).mul(cos(phase).mul(0.5).add(0.5)));

  const gate = smoothstep(0.0, 0.12, r.y);
  const ndotv = clamp(dot(n, view), 0.0, 1.0);
  const fresnel = float(0.04).add(float(0.96).mul(pow(float(1).sub(ndotv), 5.0)));

  const warm = vec3(1.0, 0.63, 0.30);
  const cool = vec3(0.80, 0.88, 1.0);
  const color = mix(warm, cool, bodyPjuTunnel);

  let result = color
    .mul(lines)
    .mul(along)
    .mul(gate)
    .mul(fresnel)
    .mul(BODY_PJU_STRIP_INTENSITY)
    .mul(bodyPjuStripStrength);
  if (mask) result = result.mul(mask);
  return result;
}

/** Clamp luminansi kontribusi specular langsung (lokal material bodi, sebelum output/bloom). */
function clampSpecularLuminance(spec: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const lum = max(luminance(spec), float(1e-4));
  const scale = min(float(1.0), float(MAX_BODY_SPECULAR_LUMINANCE).div(lum));
  return spec.mul(scale);
}

/**
 * Lighting model physical khusus material bodi:
 * - lampu ber-tag `PJU_LIGHT_TAG` hanya memberi difusi (specular langsung & clearcoat dilewati);
 * - specular langsung dari lampu lain (key/fill/spot/rem) dibatasi luminansinya.
 * Material lain (aspal, lampu belakang, kaca, krom) tetap memakai model physical standar.
 */
class BodyPhysicalLightingModel extends THREE.PhysicalLightingModel {
  private readonly matteMask: THREE.Node<'float'> | null;

  /** `matteMask` = 1 pada fragmen yang seluruh spekular (langsung, lingkungan, clearcoat) dibuang. */
  constructor(matteMask: THREE.Node<'float'> | null = null) {
    super(true);
    this.matteMask = matteMask;
  }

  override direct(lightData: THREE.LightingModelDirectInput, _builder: THREE.NodeBuilder): void {
    type V3 = THREE.Node<'vec3'>;
    type F = THREE.Node<'float'>;
    const lightDirection = lightData.lightDirection as V3;
    const lightColor = lightData.lightColor as V3;
    const directDiffuse = lightData.reflectedLight.directDiffuse as V3;
    const directSpecular = lightData.reflectedLight.directSpecular as V3;
    const light = (lightData.lightNode as unknown as {
      light?: { userData?: Record<string, unknown> } | null;
    }).light;
    const isPju = light?.userData?.[PJU_LIGHT_TAG] === true;

    const dotNL = normalView.dot(lightDirection).clamp() as F;
    const irradiance = dotNL.mul(lightColor) as V3;
    const halfDir = lightDirection.add(positionViewDirection).normalize() as V3;
    const dotVH = positionViewDirection.dot(halfDir).clamp() as F;
    const fresnel = F_Schlick({ f0: specularColor, f90: specularF90, dotVH }) as unknown as V3;
    const diffuseBRDF = BRDF_Lambert({ diffuseColor: diffuseContribution }) as unknown as V3;
    directDiffuse.addAssign(irradiance.mul(diffuseBRDF).mul(float(1.0).sub(fresnel)) as V3);

    if (isPju) return;

    if (this.clearcoatSpecularDirect !== null) {
      const dotNLcc = clearcoatNormalView.dot(lightDirection).clamp() as F;
      const ccIrradiance = dotNLcc.mul(lightColor) as V3;
      // normalView pada clearcoat perlu diteruskan; tipe deklarasi three belum memuatnya.
      const ccBRDF = BRDF_GGX({
        lightDirection,
        f0: vec3(0.04),
        f90: float(1.0),
        roughness: clearcoatRoughness,
        normalView: clearcoatNormalView,
      } as Parameters<typeof BRDF_GGX>[0]) as unknown as V3;
      const ccSpec = ccIrradiance.mul(ccBRDF) as V3;
      (this.clearcoatSpecularDirect as V3).addAssign(clampSpecularLuminance(ccSpec));
    }

    const specularBRDF = BRDF_GGX({
      lightDirection,
      f0: specularColorBlended,
      f90: specularF90,
      roughness,
    }) as unknown as V3;
    const specular = irradiance
      .mul(specularBRDF)
      .mul((this.multiScatteringCompensation ?? float(1.0)) as V3) as V3;
    directSpecular.addAssign(clampSpecularLuminance(specular));
  }

  override finish(builder: THREE.NodeBuilder): void {
    const { outgoingLight, reflectedLight } = builder.context as {
      outgoingLight: THREE.Node<'vec3'>;
      reflectedLight: { directSpecular: THREE.Node<'vec3'>; indirectSpecular: THREE.Node<'vec3'> };
    };
    const keepSpecular = this.matteMask ? float(1).sub(this.matteMask) : float(1);
    const specular = reflectedLight.directSpecular.add(reflectedLight.indirectSpecular);
    outgoingLight.assign(
      outgoingLight.sub(specular).add(clampSpecularLuminance(specular).mul(keepSpecular)),
    );
    if (this.clearcoatSpecularDirect && this.clearcoatSpecularIndirect) {
      const direct = this.clearcoatSpecularDirect as THREE.Node<'vec3'>;
      const indirect = this.clearcoatSpecularIndirect as THREE.Node<'vec3'>;
      direct.assign(clampSpecularLuminance(direct.add(indirect)).mul(keepSpecular));
      indirect.assign(vec3(0));
    }
    super.finish(builder);
  }
}

function applyPlayerBodyLighting(mat: THREE.MeshPhysicalNodeMaterial): void {
  mat.setupLightingModel = () => new BodyPhysicalLightingModel();
  mat.emissiveNode = createBodyPjuStripNode();
}

/**
 * Lampu depan NPC yang menyorot mobil pemain, diisi trafficRender tiap frame.
 * Dihitung di shader bodi pemain saja, bukan SpotLight, agar aspal tidak tersorot dobel.
 */
export const NPC_LAMPS = Array.from({ length: 3 }, () => ({
  position: uniform(new THREE.Vector3()),
  direction: uniform(new THREE.Vector3(0, 0, 1)),
  active: uniform(0),
}));
const NPC_LAMP_STRENGTH = 2.2;

/** Fase 6.6: sisi lampu pemain di kerangka lokal (+X = kiri). */
function playerFrontLampMask(): THREE.Node<'float'> {
  return mix(playerLampFR, playerLampFL, step(0.0, positionLocal.x));
}
function playerRearLampMask(): THREE.Node<'float'> {
  return mix(playerLampRR, playerLampRL, step(0.0, positionLocal.x));
}

function createNpcLampNode(albedo: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const view = cameraPosition.sub(positionWorld).normalize();
  let total: THREE.Node<'float'> = float(0);
  let shine: THREE.Node<'float'> = float(0);
  for (const lamp of NPC_LAMPS) {
    const toFrag = positionWorld.sub(lamp.position);
    const dist = max(length(toFrag), float(0.1));
    const ray = toFrag.div(dist);
    const cone = smoothstep(0.82, 0.96, dot(ray, lamp.direction));
    const falloff = float(1).div(float(1).add(dist.mul(dist).div(100))).mul(smoothstep(35.0, 18.0, dist));
    const light = cone.mul(falloff).mul(lamp.active);
    const facing = max(dot(normalWorld, ray.negate()), float(0));
    const half = view.sub(ray).normalize();
    total = total.add(light.mul(facing));
    shine = shine.add(light.mul(pow(max(dot(normalWorld, half), float(0)), float(40))));
  }
  return vec3(1.0, 0.86, 0.64)
    .mul(albedo.add(0.05).mul(total).add(shine.mul(0.35)))
    .mul(NPC_LAMP_STRENGTH)
    .mul(trafficHeadlightIntensity);
}

/**
 * Penguat IBL bodi saat terkena sorotan lampu depan NPC: menambah respons pantulan
 * lingkungan (kaca/cat/clearcoat) di fragmen yang masuk kerucut lampu NPC.
 */
function createNpcIblBoostNode(): THREE.Node<'float'> {
  let boost: THREE.Node<'float'> = float(0);
  for (const lamp of NPC_LAMPS) {
    const toFrag = positionWorld.sub(lamp.position);
    const dist = max(length(toFrag), float(0.1));
    const ray = toFrag.div(dist);
    const cone = smoothstep(0.82, 0.96, dot(ray, lamp.direction));
    const falloff = float(1).div(float(1).add(dist.mul(dist).div(100))).mul(smoothstep(35.0, 18.0, dist));
    const light = cone.mul(falloff).mul(lamp.active);
    const facing = max(dot(normalWorld, ray.negate()), float(0));
    boost = boost.add(light.mul(facing));
  }
  return float(1.0).add(boost.mul(1.3).mul(trafficHeadlightIntensity));
}

/** Ubah kekuatan pantulan IBL pada material bodi mobil pemain yang sudah di-upgrade. */
export function setPlayerBodyEnvIntensity(root: THREE.Object3D, intensity: number): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material | undefined;
    if (mat?.userData?.playerBodyEnv) {
      (mat as THREE.MeshPhysicalMaterial).envMapIntensity = intensity;
    }
  });
}

/**
 * Pasang/lepas envMap khusus bodi agar envMapIntensity per-material berlaku
 * (di three r188, material.envMapIntensity diabaikan bila material memakai scene.environment).
 */
export function setPlayerBodyEnvMap(root: THREE.Object3D, envMap: THREE.Texture | null): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material | undefined;
    if (mat?.userData?.playerBodyEnv) {
      const bodyMat = mat as THREE.MeshPhysicalMaterial;
      if (bodyMat.envMap !== envMap) {
        bodyMat.envMap = envMap;
        bodyMat.needsUpdate = true;
      }
    }
  });
}

/** Kekuatan tetesan air pada cat & kaca mobil pemain (0 = mati, diisi dari main tiap frame). */
export const playerDropsStrength = uniform(1.0);
/** Jam siklus hidup tetesan (menetap vs meluncur per sel, diisi dari main tiap frame). */
export const playerDropsTime = uniform(0.0);
/** Kecepatan aliran udara ternormalisasi 0..1 (mengatur rasio menetap vs tersapu). */
export const playerDropsSpeed = uniform(0.0);
/** Ambang penghapusan tetesan diam terhadap kanal Alpha (naik saat ngebut/terowongan). */
export const playerDropsClear = uniform(0.04);
const DROPLET_PAINT_SCALE = 0.55;
const DROPLET_GLASS_SCALE = 0.5;

let dropletNormalTexture: THREE.DataTexture | null = null;

function getDropletNormalTexture(): THREE.DataTexture {
  if (!dropletNormalTexture) {
    const size = DROPLET_TEXTURE_SIZE;
    const data = buildDropletNormalMap(size);
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    dropletNormalTexture = tex;
  }
  return dropletNormalTexture;
}

/**
 * Fase 6.6: penyok bodi visual. Medan perpindahan dihitung di ruang geometri mesh;
 * konstanta & falloff disamakan dengan src/traffic/dentDamage.ts (diuji di sana).
 */
export const playerDentCenters = Array.from({ length: MAX_PLAYER_DENTS }, () => uniform(new THREE.Vector3(0, 0, 0)));
export const playerDentDirs = Array.from({ length: MAX_PLAYER_DENTS }, () => uniform(new THREE.Vector3(0, 0, 1)));
export const playerDentRadii = Array.from({ length: MAX_PLAYER_DENTS }, () => uniform(0));
export const playerDentDepths = Array.from({ length: MAX_PLAYER_DENTS }, () => uniform(0));

/** Isi uniform penyok pemain; koordinat sudah ditransform ke ruang geometri mesh bodi. */
export function setPlayerDentUniforms(dents: readonly Dent[]): void {
  for (let i = 0; i < MAX_PLAYER_DENTS; i++) {
    const d = dents[i];
    if (d && d.depth > 0) {
      playerDentCenters[i].value.set(d.x, d.y, d.z);
      playerDentDirs[i].value.set(d.nx, d.ny, d.nz);
      playerDentRadii[i].value = d.radius;
      playerDentDepths[i].value = d.depth;
    } else {
      playerDentCenters[i].value.set(0, 0, 0);
      playerDentDirs[i].value.set(0, 0, 1);
      playerDentRadii[i].value = 0;
      playerDentDepths[i].value = 0;
    }
  }
}

function dentWeightAt(
  pos: THREE.Node<'vec3'>,
  center: THREE.Node<'vec3'>,
  radius: THREE.Node<'float'>,
): THREE.Node<'float'> {
  const dist = length(pos.sub(center));
  const t = clamp(float(1).sub(dist.div(max(radius, float(1e-4)))), 0, 1);
  const active = step(float(1e-5), radius);
  return t.mul(t).mul(float(3).sub(t.mul(2))).mul(active);
}

function dentOffsetAt(
  pos: THREE.Node<'vec3'>,
  center: THREE.Node<'vec3'>,
  dir: THREE.Node<'vec3'>,
  radius: THREE.Node<'float'>,
  depth: THREE.Node<'float'>,
): THREE.Node<'vec3'> {
  return dir.mul(depth).mul(dentWeightAt(pos, center, radius));
}

function playerDentOffsetNode(pos: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  let total: THREE.Node<'vec3'> = vec3(0);
  for (let i = 0; i < MAX_PLAYER_DENTS; i++) {
    total = total.add(dentOffsetAt(pos, playerDentCenters[i], playerDentDirs[i], playerDentRadii[i], playerDentDepths[i]));
  }
  return total;
}

function playerDentWeightNode(pos: THREE.Node<'vec3'>): THREE.Node<'float'> {
  let weight: THREE.Node<'float'> = float(0);
  for (let i = 0; i < MAX_PLAYER_DENTS; i++) {
    weight = max(weight, dentWeightAt(pos, playerDentCenters[i], playerDentRadii[i]));
  }
  return weight;
}

function playerDentNormalNode(pos: THREE.Node<'vec3'>, nLocal: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  let g: THREE.Node<'vec3'> = vec3(0);
  for (let i = 0; i < MAX_PLAYER_DENTS; i++) {
    const r = max(playerDentRadii[i], float(1e-4));
    const delta = pos.sub(playerDentCenters[i]);
    const dist = max(length(delta), float(1e-4));
    const t = clamp(float(1).sub(dist.div(r)), 0, 1);
    const deriv = float(-6).mul(t).mul(float(1).sub(t)).div(r);
    const radial = delta.div(dist);
    const along = dot(nLocal, playerDentDirs[i]);
    g = g.add(radial.mul(playerDentDepths[i].mul(deriv).mul(along)));
  }
  const tangential = g.sub(nLocal.mul(dot(nLocal, g)));
  return normalize(nLocal.sub(tangential));
}

function npcDentOffsetNode(pos: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  let total: THREE.Node<'vec3'> = vec3(0);
  for (let i = 0; i < MAX_NPC_DENTS; i++) {
    const center = attribute(`dent${i}Center`, 'vec4');
    const offset = attribute(`dent${i}Offset`, 'vec4');
    total = total.add(offset.xyz.mul(dentWeightAt(pos, center.xyz, center.w)));
  }
  return total;
}

function npcDentWeightNode(pos: THREE.Node<'vec3'>): THREE.Node<'float'> {
  let weight: THREE.Node<'float'> = float(0);
  for (let i = 0; i < MAX_NPC_DENTS; i++) {
    const center = attribute(`dent${i}Center`, 'vec4');
    weight = max(weight, dentWeightAt(pos, center.xyz, center.w));
  }
  return weight;
}

/**
 * Lapisan tetesan meluncur (stick-slip) dan jejak air per-sel di satu bidang proyeksi.
 * `uvCoord.x` = melintang aliran, `uvCoord.y` = searah aliran udara.
 * Mengembalikan perturbasi normal 2D (across, alongFlow).
 */
function slidingTrailPlane(
  uvCoord: THREE.Node<'vec2'>,
  time: THREE.Node<'float'>,
  speedNorm: THREE.Node<'float'>,
): THREE.Node<'vec2'> {
  const cellUv = uvCoord.mul(vec2(5.2, 1.35));
  const id = floor(cellUv);
  const f = fract(cellUv);

  const h1 = fract(sin(dot(id, vec2(127.1, 311.7))).mul(43758.5453));
  const h2 = fract(sin(dot(id, vec2(269.5, 183.3))).mul(43758.5453));
  const h3 = fract(sin(dot(id, vec2(419.2, 371.9))).mul(43758.5453));

  // Tiap sel punya kecepatan & fase siklus sendiri agar tidak bergerak seragam seperti karpet.
  const rate = float(0.45).add(h2.mul(0.75));
  const t = fract(time.mul(rate).add(h1));

  // Saat pelan mayoritas tetesan menetap (holdFrac ~0.82); saat ngebut cepat lepas (~0.22).
  const holdFrac = clamp(
    mix(float(0.82), float(0.22), speedNorm).add(h3.sub(0.5).mul(0.14)),
    float(0.12),
    float(0.9),
  );
  const grow = smoothstep(float(0.0), holdFrac, t);
  const slideT = clamp(t.sub(holdFrac).div(max(float(1.0).sub(holdFrac), float(0.05))), 0, 1);
  // Akselerasi bertahap setelah tegangan permukaan lepas.
  const posT = pow(slideT, float(1.35));

  const v0 = float(0.12).add(h2.mul(0.14));
  const v1 = float(0.78).add(h3.mul(0.14));
  const vHead = mix(v0, v1, posT);
  const u0 = float(0.28).add(h1.mul(0.44));
  const wiggleAmp = float(0.06).mul(posT);
  const uHead = u0.add(sin(vHead.mul(14.0).add(h3.mul(6.283))).mul(wiggleAmp));

  // Kepala tetesan (aspek 3.8 karena sel memanjang di sumbu aliran; memanjang sedikit saat ngebut).
  const aspect = mix(float(3.85), float(2.9), speedNorm);
  const duHead = f.x.sub(uHead);
  const dvHead = f.y.sub(vHead).mul(aspect);
  const rHead = float(0.058).add(h2.mul(0.032)).mul(mix(float(0.35), float(1.0), grow));
  const endFade = smoothstep(float(1.0), float(0.82), slideT);
  const dHead = length(vec2(duHead, dvHead));
  const headMask = smoothstep(rHead, rHead.mul(0.22), dHead).mul(endFade);
  const headN = vec2(duHead, dvHead).div(max(dHead, float(1e-4))).mul(headMask).mul(0.95);

  // Jejak air (water trail) tipis di belakang kepala tetesan yang menipis dan memudar.
  const span = max(vHead.sub(v0), float(1e-3));
  const trailProg = clamp(f.y.sub(v0).div(span), 0, 1);
  const inTrail = step(v0, f.y).mul(step(f.y, vHead)).mul(step(float(0.01), slideT));
  const uTrail = u0.add(sin(f.y.mul(14.0).add(h3.mul(6.283))).mul(float(0.06).mul(trailProg)));
  const duTrail = f.x.sub(uTrail);
  const rTrail = rHead.mul(0.44).mul(mix(float(0.22), float(0.92), trailProg));
  const trailFade = smoothstep(float(1.0), float(0.68), slideT);
  const trailMask = inTrail
    .mul(smoothstep(rTrail, rTrail.mul(0.15), abs(duTrail)))
    .mul(pow(trailProg, float(0.75)))
    .mul(trailFade);
  const trailN = vec2(duTrail.div(max(rTrail, float(1e-4))).mul(0.55), float(-0.08)).mul(trailMask);

  // Sebagian sel tetap tenang agar distribusi air alami.
  const activeCell = smoothstep(float(0.2), float(0.35), h1);
  return headN.add(trailN).mul(activeCell);
}

/**
 * Perturbasi normal view-space dari 2 lapisan tetesan air triplanar di ruang lokal mobil:
 * 1) tekstur tetesan halus yang diam di tempat dan hilang per-tetesan,
 * 2) tetesan meluncur stick-slip + jejak air independen per sel.
 */
function createDropletNormalNode(strengthScale: number, baseNormal?: THREE.Node<'vec3'>): THREE.Node<'vec3'> {
  const tex = getDropletNormalTexture();
  const p = positionLocal.div(DROPLET_TILE_METERS);
  const n = baseNormal ?? normalLocal;
  const wx = pow(abs(n.x), float(4));
  const wy = pow(abs(n.y), float(4));
  const wz = pow(abs(n.z), float(4));
  const wSum = max(wx.add(wy).add(wz), float(1e-4));

  // Lapisan 1: tetesan diam (tidak digulir) dengan ambang hapus per-tetesan di kanal Alpha.
  const tx = texture(tex, p.zy);
  const ty = texture(tex, p.xz);
  const tz = texture(tex, p.xy);
  const sx = tx.xy.mul(2.0).sub(1.0);
  const sy = ty.xy.mul(2.0).sub(1.0);
  const sz = tz.xy.mul(2.0).sub(1.0);
  const dropHeight = tx.a.mul(wx).add(ty.a.mul(wy)).add(tz.a.mul(wz)).div(wSum);
  const staticMask = smoothstep(playerDropsClear, playerDropsClear.add(0.18), dropHeight);
  const staticPerturb = vec3(
    sy.x.mul(wy).add(sz.x.mul(wz)),
    sx.y.mul(wx).add(sz.y.mul(wz)),
    sx.x.mul(wx).add(sy.y.mul(wy)),
  ).mul(staticMask).mul(0.85);

  // Lapisan 2: tetesan stick-slip & jejak air searah aliran udara (-Z di atap/samping, +Y di kaca).
  const flowX = slidingTrailPlane(vec2(p.y, p.z.negate()), playerDropsTime, playerDropsSpeed);
  const flowY = slidingTrailPlane(vec2(p.x, p.z.negate()), playerDropsTime, playerDropsSpeed);
  const flowZ = slidingTrailPlane(vec2(p.x, p.y), playerDropsTime, playerDropsSpeed);
  const trailPerturb = vec3(
    flowY.x.mul(wy).add(flowZ.x.mul(wz)),
    flowX.x.mul(wx).add(flowZ.y.mul(wz)),
    flowX.y.negate().mul(wx).add(flowY.y.negate().mul(wy)),
  ).mul(0.75);

  const perturb = staticPerturb.add(trailPerturb).div(wSum).mul(playerDropsStrength).mul(strengthScale);
  return transformNormalToView(n.normalize().add(perturb).normalize());
}

/** Upgrade material asli mobil (clearcoat cat dual-layer, kaca tinted Fresnel, kontras diffuser/knalpot, 4 lampu belakang HDR). */
export function upgradeCarMaterials(
  root: THREE.Object3D,
  isPlayer: boolean,
  taillightIntensity?: THREE.UniformNode<'float', number>,
  bodyEnvIntensity = DEFAULT_BODY_ENV_INTENSITY,
  brakeLightIntensity?: THREE.UniformNode<'float', number>,
): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat || !mat.name) return;
    const name = mat.name.toLowerCase();
    const role = isPlayer ? playerCarMaterialRole(mat.name) : null;
    if (role === 'body') {
      // Cat metalik mobil pemain: clearcoat + AO PJU + env + tetesan air triplanar.
      const bodyMat = new THREE.MeshPhysicalNodeMaterial({
        clearcoatRoughness: 0.06,
        envMapIntensity: bodyEnvIntensity,
      });
      const dentedNormal = playerDentNormalNode(positionGeometry, normalLocal);
      const dentWeight = playerDentWeightNode(positionGeometry);
      bodyMat.colorNode = vec3(0.016, 0.058, 0.24).mul(float(1).sub(dentWeight.mul(0.35)));
      bodyMat.metalness = 0.72;
      bodyMat.roughnessNode = clamp(float(Math.max(0.27, BODY_MIN_ROUGHNESS)).add(dentWeight.mul(0.25)), 0, 1);
      bodyMat.clearcoat = 1.0;
      bodyMat.userData.playerBodyEnv = true;
      bodyMat.userData.playerDentBody = true;
      bodyMat.aoNode = createBodyPjuAoNode().mul(createNpcIblBoostNode());
      bodyMat.positionNode = positionGeometry.add(playerDentOffsetNode(positionGeometry));
      bodyMat.normalNode = transformNormalToView(dentedNormal);
      bodyMat.clearcoatNormalNode = createDropletNormalNode(DROPLET_PAINT_SCALE, dentedNormal);
      applyPlayerBodyLighting(bodyMat);
      mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb) {
        bodyPjuCenterZ.value = (bb.min.z + bb.max.z) * 0.5;
        const half = (bb.max.z - bb.min.z) * 0.5;
        bodyPjuZScale.value = half > 1e-4 ? 1.955 / half : 1;
      }
      mesh.material = bodyMat;
    } else if (role === 'detail') {
      // Lapisan detail GLB (emblem, pelat, kaca spion, wiper): terang = logam, gelap = matte.
      const detailMat = new THREE.MeshPhysicalNodeMaterial({
        clearcoat: 0.45,
        clearcoatRoughness: 0.14,
        envMapIntensity: 0.9,
      });
      if (mat.map) {
        const sample = texture(mat.map, uv()).rgb;
        const luma = dot(sample, vec3(0.299, 0.587, 0.114));
        const bright = smoothstep(0.18, 0.55, luma);
        detailMat.colorNode = sample;
        detailMat.metalnessNode = bright.mul(0.8);
        detailMat.roughnessNode = mix(float(0.62), float(0.16), bright);
      } else {
        detailMat.color.setHex(0x30343c);
        detailMat.metalness = 0.5;
        detailMat.roughness = 0.35;
      }
      mesh.material = detailMat;
    } else if (role === 'glass') {
      const glassMat = new THREE.MeshPhysicalNodeMaterial({
        envMapIntensity: 1.5,
        ior: 1.5,
      });
      glassMat.color.setHex(0x07101a);
      glassMat.metalness = 0.05;
      glassMat.roughness = Math.max(0.08, GLASS_MIN_ROUGHNESS);
      glassMat.clearcoat = 0.0;
      glassMat.transparent = true;
      glassMat.opacity = 0.42;
      glassMat.depthWrite = true;
      // Kaca penutup kluster instrumen di dalam kabin (x≈0,18..0,54, y≈0,58..0,74, z≈0,33..0,40)
      // tidak boleh kena tetesan hujan atau kilau PJU agar speedometer 3D selalu jernih.
      const inGaugeGlass = step(float(0.18), positionLocal.x)
        .mul(step(positionLocal.x, float(0.54)))
        .mul(step(float(0.58), positionLocal.y))
        .mul(step(positionLocal.y, float(0.74)))
        .mul(step(float(0.33), positionLocal.z))
        .mul(step(positionLocal.z, float(0.4)));
      const outsideGlass = float(1).sub(inGaugeGlass);
      // Kaca samping tetap gelap dan memantul di malam hari, tetapi cukup tembus saat dilihat
      // lurus dari samping agar pengemudi terbaca sebagai siluet; makin landai makin pekat.
      const extOpacity = mix(
        float(0.42),
        float(0.82),
        pow(float(1).sub(abs(dot(normalView.normalize(), positionViewDirection.normalize()))), float(3)),
      );
      glassMat.opacityNode = mix(extOpacity, float(0.12), inGaugeGlass);
      glassMat.normalNode = mix(
        transformNormalToView(normalLocal.normalize()),
        createDropletNormalNode(DROPLET_GLASS_SCALE),
        outsideGlass,
      ).normalize();
      // Hilangkan kilauan spekular langsung dari lampu PJU pada kaca kabin & penutup dashboard.
      glassMat.setupLightingModel = () => new BodyPhysicalLightingModel(inGaugeGlass);
      mesh.material = glassMat;
    } else if (role === 'lens') {
      // Kaca penutup lampu depan: bening kebiruan, sangat mengilap, berembun.
      const lensMat = new THREE.MeshPhysicalNodeMaterial({
        ior: 1.5,
        envMapIntensity: 1.5,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
      });
      lensMat.color.setHex(0xbfd2e2);
      lensMat.metalness = 0.05;
      lensMat.roughness = 0.04;
      lensMat.transparent = true;
      lensMat.opacity = 0.28;
      lensMat.depthWrite = false;
      lensMat.normalNode = createDropletNormalNode(DROPLET_GLASS_SCALE);
      mesh.material = lensMat;
    } else if (role === 'trim') {
      // Trim plastik hitam eksterior & lis dashboard: bebas kilauan langsung PJU; matte di area kabin.
      const inDashTrim = step(abs(positionLocal.x), float(0.74))
        .mul(step(float(0.48), positionLocal.y))
        .mul(step(positionLocal.y, float(0.88)))
        .mul(step(float(0.12), positionLocal.z))
        .mul(step(positionLocal.z, float(0.72)));
      const trimMat = new THREE.MeshPhysicalNodeMaterial({
        color: 0x0b0d12,
        envMapIntensity: 0.45,
        clearcoatRoughness: 0.22,
      });
      trimMat.metalnessNode = mix(float(0.3), float(0.02), inDashTrim);
      trimMat.roughnessNode = mix(float(0.5), float(0.95), inDashTrim);
      trimMat.clearcoatNode = mix(float(0.28), float(0.0), inDashTrim);
      trimMat.setupLightingModel = () => new BodyPhysicalLightingModel(inDashTrim);
      mesh.material = trimMat;
    } else if (role === 'chrome') {
      // Lis krom, aksen logam: pantulan lingkungan tajam.
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0xd7dde6, metalness: 1.0, roughness: Math.max(0.1, CHROME_MIN_ROUGHNESS),
        clearcoat: 0.55, clearcoatRoughness: 0.05, envMapIntensity: 1.35,
      });
    } else if (role === 'mirror') {
      // Kaca spion kiri/kanan & cermin tengah: krom reflektif dari luar, pantulan kamera belakang saat kokpit.
      const mirMat = new THREE.MeshPhysicalNodeMaterial({
        roughness: 0.06,
        clearcoat: 0.45,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.25,
      });
      mirMat.colorNode = mix(vec3(0.84, 0.87, 0.91), vec3(0.015, 0.02, 0.03), cockpitMirrorActive);
      mirMat.metalnessNode = float(1).sub(cockpitMirrorActive.mul(0.95));
      mirMat.emissiveNode = createCockpitMirrorEmissiveNode();
      mesh.material = mirMat;
    } else if (role === 'interior') {
      // Kabin & dashboard matte anti-silau: tanpa kilauan spekular langsung dari lampu PJU.
      const intMat = new THREE.MeshPhysicalNodeMaterial({
        roughness: 0.96,
        metalness: 0.0,
        clearcoat: 0.0,
        envMapIntensity: 0.12,
      });
      if (mat.map) intMat.colorNode = texture(mat.map, uv()).rgb;
      else intMat.color.setHex(0x15171b);
      // Kabin sepenuhnya matte: buang spekular langsung maupun pantulan lingkungan.
      intMat.setupLightingModel = () => new BodyPhysicalLightingModel(float(1));
      mesh.material = intMat;
    } else if (role === 'headlight') {
      // Rumah lampu depan (lampu utama + kabut): berpendar hangat mengikuti toggle 3.4.
      const hlMat = new THREE.MeshPhysicalNodeMaterial({
        metalness: 0.15, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.06, envMapIntensity: 1.2,
      });
      if (mat.map) hlMat.colorNode = texture(mat.map, uv()).rgb;
      else hlMat.color.setHex(0xd8d8d8);
      hlMat.emissiveNode = vec3(1.0, 0.86, 0.62).mul(2.4).mul(playerHeadlightIntensity).mul(playerFrontLampMask());
      mesh.material = hlMat;
    } else if (role === 'taillight' || role === 'brakelight') {
      // Lampu belakang (Taillight LED) & lampu rem ke-3 (BrakeLight): hanya piksel merah LED pada tekstur yang berpendar.
      const isTextured = !!mat.map;
      const tlMat = new THREE.MeshPhysicalNodeMaterial({
        metalness: isTextured ? 0.1 : 0.2,
        roughness: isTextured ? 0.24 : 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.1,
      });
      const tlInt = role === 'brakelight'
        ? (brakeLightIntensity ?? float(0.0))
        : (taillightIntensity ?? float(2.4));
      const rearMask = role === 'brakelight' ? max(playerLampRL, playerLampRR) : playerRearLampMask();
      if (mat.map) {
        const texRgb = texture(mat.map, uv()).rgb;
        tlMat.colorNode = texRgb;
        // Untuk BrakeLight (strip 4-LED abu/perak di kaca belakang), gunakan kecerahan kanal R;
        // untuk Taillight utama, isolasi elemen LED merah agar rumah hitam tidak ikut berpendar.
        const ledMask = role === 'brakelight'
          ? smoothstep(0.14, 0.42, texRgb.r)
          : smoothstep(0.18, 0.55, texRgb.r.sub(texRgb.g.mul(0.55)));
        tlMat.emissiveNode = vec3(1.0, 0.035, 0.02).mul(tlInt).mul(ledMask).mul(rearMask);
      } else {
        tlMat.color.setHex(0x3a0404);
        tlMat.emissiveNode = vec3(1.0, 0.035, 0.02).mul(tlInt).mul(0.5).mul(rearMask);
      }
      tlMat.clearcoatNormalNode = createDropletNormalNode(DROPLET_GLASS_SCALE * 0.8);
      mesh.material = tlMat;
    } else if (role === 'taillight_lens') {
      // Lensa merah luar (TaillightRed): transparan agar cincin LED di dalamnya terlihat jelas.
      const tlInt = taillightIntensity ?? float(2.4);
      const lensMat = new THREE.MeshPhysicalNodeMaterial({
        color: 0x420202,
        metalness: 0.05,
        roughness: 0.08,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.2,
        side: THREE.DoubleSide,
      });
      lensMat.emissiveNode = vec3(1.0, 0.03, 0.015).mul(tlInt).mul(0.08).mul(playerRearLampMask());
      lensMat.clearcoatNormalNode = createDropletNormalNode(DROPLET_GLASS_SCALE * 0.8);
      mesh.material = lensMat;
    } else if (role === 'reflector' || role === 'reverselight') {
      // Reflektor & lampu mundur di bemper bawah: tidak berpendar merah terus-menerus.
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: role === 'reflector' ? 0x420404 : 0xc6ccd4,
        metalness: 0.1,
        roughness: 0.2,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.1,
      });
    } else if (role === 'tire') {
      // Karet sedikit lebih terang dari sebelumnya agar dinding ban terbaca di malam hujan.
      mesh.material = new THREE.MeshStandardMaterial({
        color: 0x121316, metalness: 0.0, roughness: 0.84, envMapIntensity: 0.5,
      });
    } else if (role === 'rim') {
      // Pelek alloy: logam mengilap dengan clearcoat tipis.
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0xc2c7d0, metalness: 0.96, roughness: 0.16,
        clearcoat: 0.45, clearcoatRoughness: 0.08, envMapIntensity: 1.3,
      });
    } else if (role === 'brake') {
      const brakeMat = new THREE.MeshStandardNodeMaterial({
        metalness: 0.35, roughness: 0.55, envMapIntensity: 0.8,
      });
      if (mat.map) brakeMat.colorNode = texture(mat.map, uv()).rgb;
      else brakeMat.color.setHex(0x555a60);
      mesh.material = brakeMat;
    } else if (name.includes('glass')) {
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0x05080d,
        metalness: 0.05,
        roughness: Math.max(0.08, GLASS_MIN_ROUGHNESS),
        transparent: true,
        opacity: 0.65,
        ior: 1.5,
        reflectivity: 0.55,
        clearcoat: 0.0,
        envMapIntensity: 1.1,
        depthWrite: true,
      });
    } else if (name.includes('optics')) {
      const opticsMat = new THREE.MeshPhysicalNodeMaterial({
        // Lensa lampu pemain dibuat lebih matte agar kilau spekular PJU/glint tidak
        // berkedip di bloom; emissive merah tetap sama. NPC tetap mengilap.
        metalness: isPlayer ? 0.25 : 0.65,
        roughness: isPlayer ? 0.55 : 0.12,
        clearcoat: isPlayer ? 0.1 : 1.0,
        clearcoatRoughness: isPlayer ? 0.35 : 0.04,
        envMapIntensity: isPlayer ? 0.45 : 1.6,
      });
      if (mat.map) opticsMat.colorNode = texture(mat.map, uv()).rgb;
      else opticsMat.color.copy(mat.color);
      // positionGeometry, bukan positionLocal: pada InstancedMesh (NPC) positionLocal sudah
      // dikali matriks instance, sehingga depan/belakang ikut posisi mobil di dunia.
      const isRear = step(positionGeometry.z, float(0.0));
      if (isPlayer) {
        const tlInt = taillightIntensity ?? float(2.4);
        opticsMat.emissiveNode = vec3(1.0, 0.004, 0.0).mul(tlInt).mul(0.28).mul(isRear).mul(playerRearLampMask());
      } else {
        // NPC: lampu depan menyala hangat, lampu belakang merah; double-side agar lensa
        // sudut depan tetap terlihat saat mobil se arah dilihat dari samping.
        // Fase 6.6: bitmask lampu rusak per instance mematikan pendar sudut yang pecah.
        opticsMat.side = THREE.DoubleSide;
        const isFront = float(1.0).sub(isRear);
        const lampMask = attribute('lampBroken', 'float');
        const isLeftSide = step(0.0, positionGeometry.x);
        const frontBit = mix(float(2.0), float(1.0), isLeftSide);
        const rearBit = mix(float(8.0), float(4.0), isLeftSide);
        const frontWorks = float(1.0).sub(mod(floor(lampMask.div(frontBit)), 2.0));
        const rearWorks = float(1.0).sub(mod(floor(lampMask.div(rearBit)), 2.0));
        const frontGlow = vec3(1.0, 0.88, 0.68).mul(2.4).mul(isFront).mul(frontWorks).mul(trafficHeadlightIntensity);
        const rearGlow = vec3(1.0, 0.004, 0.0).mul(0.65).mul(isRear).mul(rearWorks);
        opticsMat.emissiveNode = frontGlow.add(rearGlow);
      }
      mesh.material = opticsMat;
    } else if (isPlayer && name.includes('body')) {
      const bodyMat = new THREE.MeshPhysicalNodeMaterial({
        clearcoatRoughness: 0.07,
        envMapIntensity: bodyEnvIntensity,
      });
      bodyMat.userData.playerBodyEnv = true;
      bodyMat.aoNode = createBodyPjuAoNode().mul(createNpcIblBoostNode());
      applyPlayerBodyLighting(bodyMat);
      mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb) {
        bodyPjuCenterZ.value = (bb.min.z + bb.max.z) * 0.5;
        const half = (bb.max.z - bb.min.z) * 0.5;
        bodyPjuZScale.value = half > 1e-4 ? 1.955 / half : 1;
      }
      if (mat.map) {
        const texSample = texture(mat.map, uv());
        const luma = dot(texSample.rgb, vec3(0.299, 0.587, 0.114));
        const chroma = max(texSample.r, max(texSample.g, texSample.b))
          .sub(min(texSample.r, min(texSample.g, texSample.b)));
        // Diffuser, grill, celah gelap -> plastik hitam matte
        const isDarkMatte = float(1.0).sub(smoothstep(0.08, 0.18, luma));
        // Ujung knalpot & trim netral terang -> krom/logam
        const isChrome = smoothstep(0.28, 0.42, luma)
          .mul(float(1.0).sub(smoothstep(0.06, 0.14, chroma)))
          .mul(float(1.0).sub(isDarkMatte));
        // Pelat & trim terang di pita belakang (di bawah spoiler) BUKAN krom: tempatkan
        // sebagai pelat matte agar sapuan IBL PJU tidak membentuk hotspot pekat di sana.
        // Ujung knalpot tetap krom karena berada di bawah pita ketinggian ini.
        const isRearBand = smoothstep(-1.30, -1.70, positionLocal.z)
          .mul(smoothstep(0.38, 0.52, positionLocal.y))
          .mul(float(1.0).sub(smoothstep(1.02, 1.18, positionLocal.y)));
        // Neutral (chroma rendah) & bukan diffuser gelap: pelat/trim, bukan cat biru.
        const isPlate = isRearBand
          .mul(smoothstep(0.12, 0.22, luma))
          .mul(float(1.0).sub(smoothstep(0.10, 0.22, chroma)));
        const effChrome = isChrome.mul(float(1.0).sub(isPlate));
        const paintShade = mix(0.45, 1.05, smoothstep(0.12, 0.55, luma));
        const paintColor = vec3(0.025, 0.09, 0.36).mul(paintShade);
        const matteColor = vec3(0.015, 0.017, 0.02);
        const chromeColor = vec3(0.78, 0.80, 0.85);
        const plateColor = vec3(0.42, 0.43, 0.45);

        const albedoChromeMix = mix(mix(paintColor, matteColor, isDarkMatte), chromeColor, effChrome);
        const albedo = mix(albedoChromeMix, plateColor, isPlate);
        bodyMat.colorNode = albedo;
        const bodyStrip = createBodyPjuStripNode(
          float(1.0).sub(isDarkMatte).mul(float(1.0).sub(effChrome)).mul(float(1.0).sub(isPlate)),
        );
        bodyMat.emissiveNode = createNpcLampNode(albedo).add(bodyStrip);
        const metalBase = mix(mix(float(0.80), float(0.0), isDarkMatte), float(0.95), effChrome);
        const roughBase = max(mix(mix(float(0.28), float(0.78), isDarkMatte), float(0.18), effChrome), float(BODY_MIN_ROUGHNESS));
        const clearBase = mix(mix(float(1.0), float(0.0), isDarkMatte), float(0.3), effChrome);
        bodyMat.metalnessNode = mix(metalBase, float(0.0), isPlate);
        bodyMat.roughnessNode = mix(roughBase, float(0.85), isPlate);
        bodyMat.clearcoatNode = mix(clearBase, float(0.0), isPlate);
      } else {
        bodyMat.color.setHex(0x0c2e82);
        bodyMat.emissiveNode = createNpcLampNode(vec3(0.004, 0.027, 0.223)).add(createBodyPjuStripNode());
        bodyMat.metalness = 0.80;
        bodyMat.roughness = Math.max(0.28, BODY_MIN_ROUGHNESS);
        bodyMat.clearcoat = 1.0;
      }
      const dentedNormal = playerDentNormalNode(positionGeometry, normalLocal);
      bodyMat.positionNode = positionGeometry.add(playerDentOffsetNode(positionGeometry));
      bodyMat.normalNode = transformNormalToView(dentedNormal);
      bodyMat.userData.playerDentBody = true;
      mesh.material = bodyMat;
    } else if (!isPlayer && name.includes('body')) {
      // NPC: pertahankan warna/rough/metal dari material GLB, tambah penyok per instance.
      const bodyMat = new THREE.MeshPhysicalNodeMaterial({
        envMapIntensity: 1.0,
        side: mat.side,
        transparent: mat.transparent,
        opacity: mat.opacity,
        alphaTest: mat.alphaTest,
        depthWrite: mat.depthWrite,
        depthTest: mat.depthTest,
      });
      const albedo = mat.map
        ? texture(mat.map, uv()).rgb.mul(vec3(mat.color.r, mat.color.g, mat.color.b))
        : vec3(mat.color.r, mat.color.g, mat.color.b);
      const roughBase = mat.roughnessMap
        ? texture(mat.roughnessMap, uv()).g.mul(mat.roughness)
        : float(mat.roughness);
      const metalBase = mat.metalnessMap
        ? texture(mat.metalnessMap, uv()).b.mul(mat.metalness)
        : float(mat.metalness);
      const dentWeight = npcDentWeightNode(positionLocal);
      bodyMat.positionNode = positionLocal.add(npcDentOffsetNode(positionLocal));
      bodyMat.colorNode = albedo.mul(float(1).sub(dentWeight.mul(0.35)));
      bodyMat.metalnessNode = metalBase.mul(float(1).sub(dentWeight.mul(0.25)));
      bodyMat.roughnessNode = clamp(roughBase.add(dentWeight.mul(0.22)), 0, 1);
      bodyMat.userData.dentBody = true;
      mesh.material = bodyMat;
    }
  });
}
