import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, dot, float, floor, fract, length, max, min, mix, mod, normalLocal, normalWorld, positionGeometry, positionLocal, positionWorld, pow, smoothstep, sqrt, step, texture, transformNormalToView, uniform, uv, vec3,
} from 'three/tsl';
import { PJU_LIGHT_Y, PJU_PHASE, PJU_SPACING } from './pjuConfig';
import { playerCarMaterialRole } from './playerCarMaterials';
import { buildDropletNormalMap, DROPLET_TEXTURE_SIZE, DROPLET_TILE_METERS } from './rainDroplets';
import {
  playerHeadlightIntensity, playerLampFL, playerLampFR, playerLampRL, playerLampRR, trafficHeadlightIntensity,
} from './materialUniforms';

export const DEFAULT_BODY_ENV_INTENSITY = 1.55;

/** Posisi s mobil (meter) & offset lateral ke lampu PJU; dipakai kubah IBL bodi per-fragmen. */
export const bodyPjuPhase = uniform(0);
export const bodyPjuLateral = uniform(0.525);
export const bodyPjuCenterZ = uniform(0);
export const bodyPjuZScale = uniform(1);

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
 * Perturbasi normal view-space dari normal map tetesan air, diproyeksikan triplanar
 * di ruang lokal mobil sehingga tidak butuh atribut UV pada bodi/kaca.
 */
function createDropletNormalNode(strengthScale: number): THREE.Node<'vec3'> {
  const tex = getDropletNormalTexture();
  const p = positionLocal.div(DROPLET_TILE_METERS);
  const n = normalLocal;
  const wx = pow(abs(n.x), float(4));
  const wy = pow(abs(n.y), float(4));
  const wz = pow(abs(n.z), float(4));
  const wSum = max(wx.add(wy).add(wz), float(1e-4));
  const sx = texture(tex, p.zy).xy.mul(2.0).sub(1.0);
  const sy = texture(tex, p.xz).xy.mul(2.0).sub(1.0);
  const sz = texture(tex, p.xy).xy.mul(2.0).sub(1.0);
  const perturb = vec3(
    sy.x.mul(wy).add(sz.x.mul(wz)),
    sx.y.mul(wx).add(sz.y.mul(wz)),
    sx.x.mul(wx).add(sy.y.mul(wy)),
  ).div(wSum).mul(playerDropsStrength).mul(strengthScale);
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
      bodyMat.colorNode = vec3(0.016, 0.058, 0.24);
      bodyMat.metalness = 0.72;
      bodyMat.roughness = 0.27;
      bodyMat.clearcoat = 1.0;
      bodyMat.userData.playerBodyEnv = true;
      bodyMat.aoNode = createBodyPjuAoNode().mul(createNpcIblBoostNode());
      bodyMat.clearcoatNormalNode = createDropletNormalNode(DROPLET_PAINT_SCALE);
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
        envMapIntensity: 1.2,
        ior: 1.5,
      });
      glassMat.color.setHex(0x05080d);
      glassMat.metalness = 0.05;
      glassMat.roughness = 0.08;
      glassMat.clearcoat = 0.0;
      glassMat.transparent = true;
      glassMat.opacity = 0.62;
      glassMat.depthWrite = true;
      glassMat.normalNode = createDropletNormalNode(DROPLET_GLASS_SCALE);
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
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0x0b0d12, metalness: 0.35, roughness: 0.46,
        clearcoat: 0.35, clearcoatRoughness: 0.18, envMapIntensity: 0.8,
      });
    } else if (role === 'chrome') {
      // Lis krom, cermin spion, aksen logam: pantulan lingkungan tajam.
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0xd7dde6, metalness: 1.0, roughness: 0.1,
        clearcoat: 0.55, clearcoatRoughness: 0.05, envMapIntensity: 1.35,
      });
    } else if (role === 'interior') {
      const intMat = new THREE.MeshStandardNodeMaterial({
        roughness: 0.85, metalness: 0.05, envMapIntensity: 0.35,
      });
      if (mat.map) intMat.colorNode = texture(mat.map, uv()).rgb;
      else intMat.color.setHex(0x15171b);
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
        roughness: 0.08,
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
        bodyMat.emissiveNode = createNpcLampNode(albedo);
        const metalBase = mix(mix(float(0.80), float(0.0), isDarkMatte), float(0.95), effChrome);
        const roughBase = mix(mix(float(0.28), float(0.78), isDarkMatte), float(0.18), effChrome);
        const clearBase = mix(mix(float(1.0), float(0.0), isDarkMatte), float(0.3), effChrome);
        bodyMat.metalnessNode = mix(metalBase, float(0.0), isPlate);
        bodyMat.roughnessNode = mix(roughBase, float(0.85), isPlate);
        bodyMat.clearcoatNode = mix(clearBase, float(0.0), isPlate);
      } else {
        bodyMat.color.setHex(0x0c2e82);
        bodyMat.emissiveNode = createNpcLampNode(vec3(0.004, 0.027, 0.223));
        bodyMat.metalness = 0.80;
        bodyMat.roughness = 0.28;
        bodyMat.clearcoat = 1.0;
      }
      mesh.material = bodyMat;
    }
  });
}
