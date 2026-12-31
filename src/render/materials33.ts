import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, clamp, dot, exp, float, floor, fract, fwidth, instanceIndex, length, max, min, mix, mod, normalMap, normalWorld, positionGeometry, positionLocal, positionWorld, pow, sin, smoothstep, sqrt, step, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { OUTER_BARRIER_X } from '../road/slice500';

/** Setelan default geometri cermin & specular aspal PJU. */
export const MIRROR_STRETCH_Y = 0.55;
const MIRROR_INTENSITY = 1.55;
const MIRROR_TL_INTENSITY = 0.5;
const MIRROR_TL_SOFTNESS = 1.0;
const ROAD_SPEC_INTENSITY = 0.34;
const ROAD_SPEC_ROUGH_SCALE = 1.8;

/** 1 = lampu depan NPC menyala, 0 = mati (dipakai material optics NPC, glow, dan kolam cahaya). */
export const trafficHeadlightIntensity = uniform(1.0);
/** Rentang kolam cahaya aspal NPC dari moncong mobil (m); dipakai juga oleh trafficRender. */
export const NPC_BEAM_NEAR = 2.0;
export const NPC_BEAM_FAR = 52;

function makeCanvas(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  return c;
}

function setupTex(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.colorSpace = colorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8; // diklem otomatis ke batas hardware oleh renderer
  t.needsUpdate = true;
  return t;
}

function hash2d(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

// Hash TSL portabel (WebGPU WGSL & WebGL2 GLSL)
const hash21 = (p: THREE.Node<'vec2'>) =>
  fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));

function createBuildingMaterial(
  baseHex: number,
  litDensity: number,
  roughness: number,
  worldOriginWin: THREE.UniformNode<'float', number>,
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: baseHex,
    roughness,
    metalness: 0.2,
  });

  const isWall = step(0.5, float(1).sub(abs(normalWorld.y)));
  const uM = positionWorld.x.add(positionWorld.z).add(worldOriginWin);
  const vM = positionWorld.y;

  // Tiap jendela berukuran konsisten 2.6 m (lebar) × 3.4 m (tinggi lantai), dengan anti-alias fwidth
  const cell = vec2(uM.div(2.6), vM.div(3.4));
  const f = fract(cell);
  const fw = max(fwidth(cell.x), fwidth(cell.y));
  const aaFade = smoothstep(0.65, 0.18, fw);
  const inPane = smoothstep(0.21, 0.27, f.x)
    .mul(smoothstep(0.79, 0.73, f.x))
    .mul(smoothstep(0.23, 0.29, f.y))
    .mul(smoothstep(0.77, 0.71, f.y))
    .mul(aaFade);

  // Kelompok ruang kantor (3 jendela bersebelahan × 1 lantai) + variasi kecerahan & pola antar gedung
  const bSeed = float(instanceIndex).mul(13.37);
  const cluster = floor(vec2(uM.div(7.8), vM.div(3.4)));
  const suiteSeed = cluster.add(vec2(bSeed, bSeed.mul(0.71)));
  const suiteOn = step(1.0 - litDensity, hash21(suiteSeed));
  const paneOn = step(0.28, hash21(floor(cell).add(vec2(bSeed, 1.9))));
  const suiteBright = float(0.32).add(hash21(suiteSeed.add(vec2(9.2, 4.1))).mul(0.55));

  const warmA = vec3(1.0, 0.72, 0.36);
  const warmB = vec3(0.92, 0.58, 0.26);
  const cool = vec3(0.62, 0.78, 0.96);
  const tone = hash21(suiteSeed.add(vec2(3.1, 7.7)));
  const winColor = mix(mix(warmA, warmB, step(0.45, tone)), cool, step(0.88, tone));

  mat.emissiveNode = winColor.mul(inPane.mul(suiteOn).mul(paneOn).mul(isWall).mul(suiteBright).mul(0.52));
  return mat;
}

/**
 * Faktor fade pantulan geometri cermin:
 * - memotong tepat di tepi permukaan jalan (OUTER_BARRIER_X)
 * - Fresnel menurut sudut pandang (lebih kuat di sudut landai)
 * - memudar halus menurut jarak di permukaan jalan & kedalaman di bawah Y=0
 * - pecah halus dengan noise aspal non-berkedip yang memudar menurut jarak
 */
function createMirrorFadeNode(
  farDist: number,
  strength: number,
  roughTex: THREE.Texture,
  isSplineRoad: THREE.UniformNode<'float', number>,
  worldOriginNoise: THREE.UniformNode<'vec2', THREE.Vector2>,
  roadPlane: THREE.UniformNode<'vec4', THREE.Vector4>,
): THREE.Node<'float'> {
  // Bidang singgung lokal jalan di sekitar mobil: y = sx*x + sz*z + k.
  // roadPlane = (sx, sz, k, roadElevation); untuk jalan datar sx = sz = k = 0.
  const sx = roadPlane.x;
  const sz = roadPlane.y;
  const planeK = roadPlane.z;
  const num = planeK.sub(cameraPosition.y).add(sx.mul(cameraPosition.x)).add(sz.mul(cameraPosition.z));
  const den = positionWorld.y.sub(cameraPosition.y)
    .sub(sx.mul(positionWorld.x.sub(cameraPosition.x)))
    .sub(sz.mul(positionWorld.z.sub(cameraPosition.z)));
  const t = clamp(num.div(min(den, float(-0.0001))), 0.0, 1.0);
  const hitX = cameraPosition.x.add(t.mul(positionWorld.x.sub(cameraPosition.x)));
  const hitY = cameraPosition.y.add(t.mul(positionWorld.y.sub(cameraPosition.y)));
  const hitZ = cameraPosition.z.add(t.mul(positionWorld.z.sub(cameraPosition.z)));

  // Di jalan lurus pakai batas hitX; di jalan spline andalkan stencil dek jalan (supaya tikungan tidak terpotong)
  const roadEdge = mix(
    smoothstep(OUTER_BARRIER_X + 0.15, OUTER_BARRIER_X - 0.35, abs(hitX)),
    float(1.0),
    isSplineRoad,
  );
  const hitPos = vec3(hitX, hitY, hitZ);
  const toCam = cameraPosition.sub(hitPos);
  const hitDist = length(toCam);
  const cosTheta = clamp(toCam.y.div(max(hitDist, float(0.001))), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(cosTheta), 2.2);
  const angleFade = mix(float(0.18), float(0.92), fresnel);

  const nearFade = smoothstep(3.0, 12.0, hitDist).mul(0.65).add(0.35);
  const farFade = smoothstep(farDist, farDist * 0.42, hitDist);
  const localPlaneY = planeK.add(sx.mul(positionWorld.x)).add(sz.mul(positionWorld.z));
  const depthFade = smoothstep(140.0, 10.0, abs(positionWorld.y.sub(localPlaneY)));

  // Noise aspal frekuensi rendah memanjang di Z (mipmap aktif), memudar menuju 1.0 di kejauhan agar nol kedipan
  const noiseSample = texture(roughTex, vec2(hitX.mul(0.22), hitZ.mul(0.035)).add(worldOriginNoise)).r;
  const noiseNorm = clamp(noiseSample.sub(0.16).div(0.14), 0.0, 1.0);
  const noiseDistFade = smoothstep(65.0, 10.0, hitDist);
  const noiseMod = mix(float(1.0), float(0.45).add(noiseNorm.mul(0.55)), noiseDistFade);

  return roadEdge.mul(angleFade).mul(nearFade).mul(farFade).mul(depthFade).mul(noiseMod).mul(strength * MIRROR_INTENSITY);
}

/** Falloff Gaussian lembut tanpa inti tegas untuk streak cermin lampu belakang. */
function createSoftGaussianFalloffNode(softness: THREE.Node<'float'>): THREE.Node<'float'> {
  const dx = uv().x.sub(0.5).mul(2.0);
  const dy = uv().y.sub(0.5).mul(2.0);
  const r2 = dx.mul(dx).add(dy.mul(dy));
  const gauss = exp(r2.negate().mul(float(2.8).div(max(softness, float(0.15)))));
  const edgeX = smoothstep(1.0, 0.15, abs(dx));
  const edgeY = smoothstep(1.0, 0.1, abs(dy));
  return gauss.mul(edgeX).mul(edgeY);
}

function makeMirrorEmissiveMat(
  colorNode: THREE.Node<'vec3'>,
  side: THREE.Side = THREE.BackSide,
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side,
    fog: false,
    stencilWrite: true,
    stencilFunc: THREE.EqualStencilFunc,
    stencilRef: 1,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
  });
  mat.colorNode = colorNode;
  return mat;
}

/** Geometri cermin untuk 4 bulatan lampu belakang car_sport.glb (2 kiri [-0.60..-0.42], 2 kanan [0.42..0.60]). */
export function createQuadTaillightMirrorGeometry(): THREE.BufferGeometry {
  const clusters: [number, number][] = [[-0.60, -0.42], [0.42, 0.60]];
  const yCenter = 0.496;
  const halfH = 0.052;
  const zBack = -1.85;
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  let base = 0;

  for (const [x0, x1] of clusters) {
    pos.push(
      x0, yCenter - halfH, zBack,
      x0, yCenter + halfH, zBack,
      x1, yCenter + halfH, zBack,
      x1, yCenter - halfH, zBack,
    );
    norm.push(0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1);
    uvs.push(0, 0, 0, 1, 1, 1, 1, 0);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/** Geometri cermin lampu belakang NPC: vertikal memanjang ke bawah dan menyempit di ujung. */
export function createTrafficTaillightMirrorGeometry(): THREE.BufferGeometry {
  const height = 1.8;
  const topW = 0.30;
  const tipW = 0.035;
  // y = 0 di posisi lampu (atas), memanjang ke -height (ujung bawah); uv.y 1 -> 0
  const pos = [
    -topW / 2, 0, 0,
    topW / 2, 0, 0,
    tipW / 2, -height, 0,
    -tipW / 2, -height, 0,
  ];
  const uvs = [
    0, 1,
    1, 1,
    1, 0,
    0, 0,
  ];
  const norm = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export interface PbrMaterialSet {
  road: THREE.MeshPhysicalNodeMaterial;
  /** Satu parameter intensitas kolam cahaya di aspal (diredam saat 3.5 aktif). */
  roadPoolIntensity: THREE.UniformNode<'float', number>;
  /** Intensitas pantulan analitik murah (Medium/Low). */
  roadAnalyticIntensity: THREE.UniformNode<'float', number>;
  /** 1.0 saat mode jalan spline aktif, 0.0 saat jalan lurus slice500. */
  isSplineRoad: THREE.UniformNode<'float', number>;
  /** Bidang singgung lokal jalan: (slope*tx, slope*tz, y0-slope*(tx*x0+tz*z0), y0). */
  roadPlane: THREE.UniformNode<'vec4', THREE.Vector4>;
  /** Kolam lampu depan pemain yang digambar langsung di permukaan aspal (di atas albedo). */
  roadPlayerPos: THREE.UniformNode<'vec3', THREE.Vector3>;
  roadPlayerFwd: THREE.UniformNode<'vec2', THREE.Vector2>;
  roadPlayerIntensity: THREE.UniformNode<'float', number>;
  /** 0 = luar, 1 = dalam terowongan (menggeser warna kolam lampu ke putih dingin). */
  tunnelBlend: THREE.UniformNode<'float', number>;
  /** Offset floating origin untuk jendela gedung (mod 7.8) & noise aspal (mod 1.0). */
  worldOriginWin: THREE.UniformNode<'float', number>;
  worldOriginNoise: THREE.UniformNode<'vec2', THREE.Vector2>;
  joint: THREE.MeshStandardMaterial;
  marking: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  /** Dinding + atap terowongan beton (dua sisi agar terlihat dari dalam maupun luar). */
  tunnel: THREE.MeshStandardMaterial;
  /** Strip lampu atap terowongan (emissive). */
  tunnelStrip: THREE.Material;
  metal: THREE.MeshStandardMaterial;
  sign: THREE.MeshStandardMaterial;
  buildingNear: THREE.Material;
  buildingMid: THREE.Material;
  buildingFar: THREE.Material;
  taillight: THREE.MeshStandardMaterial;
  trafficTaillight: THREE.MeshStandardMaterial;
  trafficHeadlightGlow: THREE.MeshBasicNodeMaterial;
  trafficHeadlightBeam: THREE.MeshBasicNodeMaterial;
  lampHead: THREE.Material;
  mirrorOccluder: THREE.MeshBasicMaterial;
  mirrorTaillight: THREE.MeshBasicNodeMaterial;
  mirrorTrafficTaillight: THREE.MeshBasicNodeMaterial;
  mirrorPlayerStreak: THREE.MeshBasicNodeMaterial;
  mirrorTrafficStreak: THREE.MeshBasicNodeMaterial;
  mirrorTaillightIntensity: THREE.UniformNode<'float', number>;
  expStreakIntensity: THREE.UniformNode<'float', number>;
  /** 1.0 saat mask depth pass utama dipakai (jalur RenderPipeline/AO), 0.0 saat stencil langsung. */
  mirrorDepthOcclusion: THREE.UniformNode<'float', number>;
  /** Pasang node mask visibilitas jalan dari depth pass utama ke semua material cermin. */
  setMirrorDepthMask: (maskNode: THREE.Node<'float'>) => void;
}

/**
 * Seluruh material PBR & emissive lapisan 3.3 dibuat prosedural (tanpa aset eksternal)
 * dan dipakai bersama antar InstancedMesh agar draw call tetap rendah.
 */
export function createPbrMaterials(): PbrMaterialSet {
  // 1. Aspal basah: rata, gelap, kontras butiran rendah, variasi roughness halus
  const sz = 256;
  const hField = new Float32Array(sz * sz);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      hField[y * sz + x] = hash2d(x, y) * 0.5 + hash2d(x >> 1, y >> 1) * 0.5;
    }
  }

  const albedoCanvas = makeCanvas(sz, sz, (g) => {
    const img = g.createImageData(sz, sz);
    const d = img.data;
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const n = hField[y * sz + x];
        const v = Math.round(8 + n * 5); // sangat gelap & rata saat basah malam hari
        const i = (y * sz + x) * 4;
        d[i] = v;
        d[i + 1] = v + 1;
        d[i + 2] = v + 3;
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  });

  const roughCanvas = makeCanvas(sz, sz, (g) => {
    const img = g.createImageData(sz, sz);
    const d = img.data;
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const n = hField[y * sz + x];
        // Variasi roughness halus (0.18..0.30) tanpa belang kasar
        const trackWave = 0.5 + 0.5 * Math.sin((x / sz) * Math.PI * 6);
        const r = Math.round(46 + trackWave * 18 + n * 12);
        const i = (y * sz + x) * 4;
        d[i] = r;
        d[i + 1] = r;
        d[i + 2] = r;
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  });

  const normalCanvas = makeCanvas(sz, sz, (g) => {
    const img = g.createImageData(sz, sz);
    const d = img.data;
    const str = 0.45;
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const xm = hField[y * sz + ((x - 1 + sz) % sz)];
        const xp = hField[y * sz + ((x + 1) % sz)];
        const ym = hField[((y - 1 + sz) % sz) * sz + x];
        const yp = hField[((y + 1) % sz) * sz + x];
        const dx = (xm - xp) * str;
        const dy = (ym - yp) * str;
        const len = Math.hypot(dx, dy, 1);
        const i = (y * sz + x) * 4;
        d[i] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
        d[i + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
        d[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  });

  const roadMap = setupTex(albedoCanvas, THREE.SRGBColorSpace, 6, 100);
  const roadRough = setupTex(roughCanvas, THREE.NoColorSpace, 6, 100);
  const roadNorm = setupTex(normalCanvas, THREE.NoColorSpace, 12, 200);
  roadMap.anisotropy = 16;
  roadRough.anisotropy = 16;
  roadNorm.anisotropy = 16;

  // 2. Marka jalan sedikit aus
  const markCanvas = makeCanvas(64, 128, (g) => {
    g.fillStyle = '#d4d8df';
    g.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 600; i++) {
      g.fillStyle = `rgba(30,34,40,${0.08 + hash2d(i, 7) * 0.2})`;
      g.fillRect(hash2d(i, 1) * 64, hash2d(i, 2) * 128, 3, 4);
    }
  });
  const markMap = setupTex(markCanvas, THREE.SRGBColorSpace, 1, 8);

  // 3. Papan rambu tol hijau Jepang (prosedural, tanpa merek)
  const signCanvas = makeCanvas(512, 192, (g) => {
    g.fillStyle = '#0a5e38';
    g.fillRect(0, 0, 512, 192);
    g.strokeStyle = '#eef3f0';
    g.lineWidth = 8;
    g.strokeRect(10, 10, 492, 172);
    g.fillStyle = '#eef3f0';
    g.fillRect(46, 44, 160, 24);
    g.fillRect(46, 82, 110, 16);
    g.fillRect(280, 44, 180, 24);
    g.fillRect(280, 82, 130, 16);
    for (const ax of [120, 256, 392]) {
      g.fillRect(ax - 5, 132, 10, 30);
      g.beginPath();
      g.moveTo(ax, 118);
      g.lineTo(ax - 16, 136);
      g.lineTo(ax + 16, 136);
      g.closePath();
      g.fill();
    }
  });
  const signMap = setupTex(signCanvas, THREE.SRGBColorSpace, 1, 1);

  const roadPoolIntensity = uniform(0.28);
  const roadAnalyticIntensity = uniform(0.0);
  const isSplineRoad = uniform(0.0);
  const roadPlane = uniform(new THREE.Vector4(0, 0, 0, 0));
  const roadPlayerPos = uniform(new THREE.Vector3(0, 0, 0));
  const roadPlayerFwd = uniform(new THREE.Vector2(0, 1));
  const roadPlayerIntensity = uniform(0.0);
  const tunnelBlend = uniform(0.0);
  const worldOriginWin = uniform(0.0);
  const worldOriginNoise = uniform(new THREE.Vector2(0, 0));

  const deckW = OUTER_BARRIER_X * 2 + 1.4;
  const poolLat = mix(abs(positionWorld.x), abs(uv().x.sub(0.5).mul(deckW)), isSplineRoad);
  const poolArc = mix(positionWorld.z, uv().y.mul(500.0), isSplineRoad);
  const dxPool = poolLat.sub(5.8).div(4.7);
  const dzPool = mod(poolArc, 25.0).sub(12.5).div(9.0);
  const rPool = length(vec2(dxPool, dzPool));
  const radialPool = pow(clamp(float(1).sub(rPool), 0.0, 1.0), 2.2);
  const poolDist = mix(abs(positionWorld.z.sub(cameraPosition.z)), length(positionWorld.sub(cameraPosition)), isSplineRoad);
  const distFadePool = smoothstep(380.0, 150.0, poolDist);
  const poolColor = mix(vec3(1.0, 0.72, 0.40), vec3(0.74, 0.85, 1.0), tunnelBlend);
  const poolEmissive = poolColor.mul(radialPool).mul(distFadePool).mul(roadPoolIntensity);

  // Fresnel aspal basah (lebih kuat di sudut pandang jauh ke depan)
  const viewDir = positionWorld.sub(cameraPosition).normalize();
  const fresnel = pow(clamp(float(1).sub(abs(viewDir.y)), 0.0, 1.0), 2.2);
  const roughSample = texture(roadRough, uv().mul(vec2(6.0, 100.0))).r;
  const normSample = texture(roadNorm, uv().mul(vec2(12.0, 200.0)));
  const wetness = clamp(float(1.15).sub(roughSample), 0.25, 1.0);

  // Sparkle aspal di kejauhan: redam normal & variasi roughness menurut jarak, kasarkan permukaan jauh.
  // Dekat (<15 m) tidak berubah supaya aspal tetap terlihat basah.
  const camDistRoad = length(positionWorld.sub(cameraPosition));
  const farFade = smoothstep(15.0, 60.0, camDistRoad);
  const roadNormalNode = normalMap(normSample, vec2(float(0.10).mul(float(1).sub(farFade))));
  const roadMirrorRoughnessNode = mix(
    clamp(roughSample.mul(ROAD_SPEC_ROUGH_SCALE), 0.14, 0.85),
    float(0.72),
    farFade,
  );

  // Kilap basah analitik di horizon untuk Medium/Low
  const analyticSheen = vec3(0.18, 0.14, 0.12)
    .mul(fresnel)
    .mul(wetness)
    .mul(roadAnalyticIntensity);

  // Sorotan lampu depan pemain di aspal: kipas melebar linear, dua hotspot lampu kiri/kanan
  // yang menyatu di kejauhan, falloff ~1/along^1.8 seperti iluminasi lampu di permukaan datar,
  // dan cutoff jauh lembut khas lampu dekat (low beam).
  const phDx = positionWorld.x.sub(roadPlayerPos.x);
  const phDz = positionWorld.z.sub(roadPlayerPos.z);
  const phAlong = phDx.mul(roadPlayerFwd.x).add(phDz.mul(roadPlayerFwd.y));
  const phLat = phDx.mul(roadPlayerFwd.y).sub(phDz.mul(roadPlayerFwd.x));
  const phWidthT = pow(clamp(phAlong.div(44.0), 0.0, 1.0), 1.25);
  const phHalf = mix(float(0.7), float(6.4), phWidthT);
  const phWide = exp(phLat.div(phHalf).mul(phLat.div(phHalf)).negate().mul(1.25));
  const phLobeW = mix(float(0.45), float(3.2), smoothstep(2.0, 40.0, phAlong));
  const phLampL = phLat.add(0.55).div(phLobeW);
  const phLampR = phLat.sub(0.55).div(phLobeW);
  const phLobes = exp(phLampL.mul(phLampL).negate()).add(exp(phLampR.mul(phLampR).negate())).mul(0.5);
  const phLateral = phWide.mul(0.5).add(phLobes.mul(0.72));
  const phLong = smoothstep(1.8, 3.2, phAlong).mul(smoothstep(54.0, 32.0, phAlong));
  const phFalloff = float(1.0).div(float(1.0).add(pow(phAlong.div(7.5), 2.0)));
  // Variasi halus mengikuti kelembapan/tekstur aspal agar tidak terlihat seperti stiker rata.
  const phWetVar = mix(float(0.88), float(1.1), clamp(roughSample.mul(3.0), 0.0, 1.0));
  const playerHeadlight = vec3(1.0, 0.9, 0.74)
    .mul(0.95)
    .mul(phLateral)
    .mul(phLong)
    .mul(phFalloff)
    .mul(phWetVar)
    .mul(roadPlayerIntensity);

  const road = new THREE.MeshPhysicalNodeMaterial({
    map: roadMap,
    roughness: 1.0,
    metalness: 0.08,
  });
  road.roughnessNode = roadMirrorRoughnessNode;
  road.specularIntensityNode = mix(float(ROAD_SPEC_INTENSITY), float(1.0), farFade);
  road.normalNode = roadNormalNode;
  road.emissiveNode = poolEmissive.add(analyticSheen).add(playerHeadlight);

  // Lampu depan NPC yang terlihat dari samping/belakang: titik glow di tiap lampu
  // + kolam cahaya hangat di aspal depan mobil (aditif, 1 draw call per mesh).
  const trafficHeadlightGlow = new THREE.MeshBasicNodeMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  trafficHeadlightGlow.colorNode = vec3(1.0, 0.9, 0.72).mul(2.4).mul(trafficHeadlightIntensity);

  const beamU = uv().x.sub(0.5).mul(2.0);
  const beamT = float(1.0).sub(uv().y); // 0 di ujung dekat mobil, 1 di ujung jauh
  // Bentuk sama dengan beam pemain: kipas melebar linear, dua hotspot lampu kiri/kanan
  // yang menyatu di kejauhan, falloff ~1/along^2, dan cutoff jauh low-beam yang lembut.
  const beamDist = beamT.mul(NPC_BEAM_FAR - NPC_BEAM_NEAR).add(NPC_BEAM_NEAR + 1.6);
  const beamProg = clamp(beamDist.div(44.0), 0.0, 1.0);
  // Quad NPC kini lebih lebar (w * 7), jadi nilai ternormalisasi ujung dekat diperkecil
  // agar apex tetap sempit dan baru melebar di kejauhan.
  const beamHalf = mix(float(0.048), float(0.62), beamProg);
  const beamWide = exp(beamU.div(beamHalf).mul(beamU.div(beamHalf)).negate().mul(1.25));
  const beamLobeW = mix(float(0.031), float(0.34), smoothstep(2.0, 40.0, beamDist));
  const beamLobeOff = mix(float(0.042), float(0.077), beamProg);
  const beamLampL = beamU.add(beamLobeOff).div(beamLobeW);
  const beamLampR = beamU.sub(beamLobeOff).div(beamLobeW);
  const beamLobes = exp(beamLampL.mul(beamLampL).negate()).add(exp(beamLampR.mul(beamLampR).negate())).mul(0.5);
  const beamLat = beamWide.mul(0.5).add(beamLobes.mul(0.72));
  const beamLong = smoothstep(0.0, 0.025, beamT).mul(smoothstep(54.0, 32.0, beamDist));
  // Pudaran lebih tajam dari pemain: makin jauh makin cepat redup.
  const beamFalloff = float(1.0).div(float(1.0).add(pow(beamDist.div(6.5), 2.2)));
  const trafficHeadlightBeam = new THREE.MeshBasicNodeMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    // Kabut pada blending aditif menambah warna kabut ke seluruh bidang dekal.
    fog: false,
  });
  trafficHeadlightBeam.colorNode = vec3(1.0, 0.9, 0.74).mul(0.9).mul(beamLat).mul(beamLong).mul(beamFalloff).mul(trafficHeadlightIntensity);

  const mirrorTaillightIntensity = uniform(1.4);
  const expStreakIntensity = uniform(1.1);
  const tlAaFade = smoothstep(0.85, 0.22, max(fwidth(uv().x), fwidth(uv().y)));
  const tlFalloff = createSoftGaussianFalloffNode(float(MIRROR_TL_SOFTNESS)).mul(tlAaFade);

  // Falloff lampu belakang NPC: menyempit ke samping (Gaussian), memudar ke bawah (uv.y 1 -> 0)
  const trafficTlU = uv().x.sub(0.5).mul(2.0);
  const trafficTlV = uv().y;
  const trafficTlLat = exp(trafficTlU.mul(trafficTlU).negate().mul(3.0)).mul(
    smoothstep(1.0, 0.25, abs(trafficTlU)),
  );
  const trafficTlVert = exp(float(1.0).sub(trafficTlV).mul(-2.0))
    .mul(smoothstep(0.0, 0.45, trafficTlV))
    .mul(smoothstep(1.0, 0.95, trafficTlV));
  const trafficTlFalloff = trafficTlLat.mul(trafficTlVert).mul(tlAaFade);

  // Falloff garis merah panjang di permukaan jalan (uv.y = 1 dekat mobil -> 0 ke arah kamera)
  const streakLat = exp(uv().x.sub(0.5).mul(2.0).pow(2).negate().mul(3.2)).mul(
    smoothstep(1.0, 0.2, abs(uv().x.sub(0.5).mul(2.0))),
  );
  const streakLong = smoothstep(0.0, 0.85, uv().y).mul(smoothstep(1.0, 0.97, uv().y));
  const streakFalloff = streakLat.mul(streakLong).mul(tlAaFade);
  const mirrorOccluder = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.BackSide,
    stencilWrite: true,
    stencilFunc: THREE.EqualStencilFunc,
    stencilRef: 1,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
  });

  // Mask oklusi berbasis depth pass utama untuk jalur RenderPipeline (pass terpisah tanpa stencil).
  // Nilai 1 berarti permukaan scene utama di piksel itu adalah dek jalan (Y = 0), sehingga
  // bodi mobil, pembatas, atau objek lain di atasnya otomatis menutup cermin.
  const mirrorDepthOcclusion = uniform(0.0);
  const mirrorBaseNodes: { mat: THREE.MeshBasicNodeMaterial; base: THREE.Node<'vec3'> }[] = [];

  const mirrorTaillightBase = vec3(1.0, 0.08, 0.08)
    .mul(mirrorTaillightIntensity)
    .mul(1.65 * MIRROR_TL_INTENSITY)
    .mul(tlFalloff)
    .mul(createMirrorFadeNode(220, 1.0, roadRough, isSplineRoad, worldOriginNoise, roadPlane));
  const mirrorTrafficTaillightBase = vec3(1.0, 0.08, 0.08)
    .mul(1.25 * MIRROR_TL_INTENSITY)
    .mul(trafficTlFalloff)
    .mul(createMirrorFadeNode(220, 1.0, roadRough, isSplineRoad, worldOriginNoise, roadPlane));
  const mirrorPlayerStreakBase = vec3(1.0, 0.07, 0.07)
    .mul(mirrorTaillightIntensity)
    .mul(0.85)
    .mul(expStreakIntensity)
    .mul(streakFalloff)
    .mul(createMirrorFadeNode(240, 1.0, roadRough, isSplineRoad, worldOriginNoise, roadPlane));
  const mirrorTrafficStreakBase = vec3(1.0, 0.07, 0.07)
    .mul(0.65)
    .mul(expStreakIntensity)
    .mul(streakFalloff)
    .mul(createMirrorFadeNode(240, 1.0, roadRough, isSplineRoad, worldOriginNoise, roadPlane));

  const mirrorTaillight = makeMirrorEmissiveMat(mirrorTaillightBase);
  const mirrorTrafficTaillight = makeMirrorEmissiveMat(mirrorTrafficTaillightBase, THREE.DoubleSide);
  const mirrorPlayerStreak = makeMirrorEmissiveMat(mirrorPlayerStreakBase, THREE.FrontSide);
  const mirrorTrafficStreak = makeMirrorEmissiveMat(mirrorTrafficStreakBase, THREE.FrontSide);
  mirrorBaseNodes.push(
    { mat: mirrorTaillight, base: mirrorTaillightBase },
    { mat: mirrorTrafficTaillight, base: mirrorTrafficTaillightBase },
    { mat: mirrorPlayerStreak, base: mirrorPlayerStreakBase },
    { mat: mirrorTrafficStreak, base: mirrorTrafficStreakBase },
  );
  const setMirrorDepthMask = (maskNode: THREE.Node<'float'>): void => {
    const mask = mix(float(1.0), maskNode, mirrorDepthOcclusion);
    for (const { mat, base } of mirrorBaseNodes) {
      mat.colorNode = base.mul(mask);
      mat.needsUpdate = true;
    }
  };

  return {
    road,
    roadPoolIntensity,
    roadAnalyticIntensity,
    isSplineRoad,
    roadPlane,
    roadPlayerPos,
    roadPlayerFwd,
    roadPlayerIntensity,
    tunnelBlend,
    worldOriginWin,
    worldOriginNoise,
    joint: new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.55, metalness: 0.35 }),
    marking: new THREE.MeshStandardMaterial({ map: markMap, roughness: 0.78, metalness: 0.02 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x525760, roughness: 0.9, metalness: 0.04 }),
    tunnel: new THREE.MeshStandardMaterial({
      color: 0x6b727d,
      roughness: 0.84,
      metalness: 0.04,
      emissive: new THREE.Color(0x303845),
      emissiveIntensity: 0.75,
      side: THREE.DoubleSide,
    }),
    tunnelStrip: new THREE.MeshStandardMaterial({
      color: 0xe4ecf8,
      emissive: new THREE.Color(0xd6e4ff),
      emissiveIntensity: 4.5,
      roughness: 0.3,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }),
    metal: new THREE.MeshStandardMaterial({ color: 0x7c848f, roughness: 0.38, metalness: 0.82 }),
    sign: new THREE.MeshStandardMaterial({
      map: signMap,
      emissiveMap: signMap,
      emissive: new THREE.Color(0x285a42),
      emissiveIntensity: 0.45,
      roughness: 0.45,
      metalness: 0.1,
    }),
    buildingNear: createBuildingMaterial(0x303848, 0.22, 0.65, worldOriginWin),
    buildingMid: createBuildingMaterial(0x28303e, 0.16, 0.75, worldOriginWin),
    buildingFar: createBuildingMaterial(0x212834, 0.11, 0.85, worldOriginWin),
    taillight: new THREE.MeshStandardMaterial({
      color: 0x3a0000,
      emissive: new THREE.Color(0xff1e08),
      emissiveIntensity: 2.4,
      roughness: 0.2,
      metalness: 0.1,
    }),
    trafficTaillight: new THREE.MeshStandardMaterial({
      color: 0x550000,
      emissive: new THREE.Color(0xff1414),
      emissiveIntensity: 1.6,
      roughness: 0.25,
      metalness: 0.1,
    }),
    trafficHeadlightGlow,
    trafficHeadlightBeam,
    lampHead: new THREE.MeshStandardMaterial({
      color: 0x80786e,
      emissive: new THREE.Color(0xffbc6b),
      emissiveIntensity: 2.2,
      roughness: 0.35,
      metalness: 0.4,
    }),
    mirrorOccluder,
    mirrorTaillight,
    mirrorTrafficTaillight,
    mirrorPlayerStreak,
    mirrorTrafficStreak,
    mirrorTaillightIntensity,
    expStreakIntensity,
    mirrorDepthOcclusion,
    setMirrorDepthMask,
  };
}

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
  const base2 = lateral.mul(lateral).add(float(5.5 * 5.5));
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
  const p = fract(s.sub(12.5).div(25)).mul(25).sub(12.5);
  const a = abs(p);
  const d0 = distAt(a);
  const d1 = distAt(float(25).sub(a));
  const d2 = distAt(float(25).add(a));
  const raw = fadeAt(a).mul(attAt(d0))
    .add(fadeAt(float(25).sub(a)).mul(attAt(d1)))
    .add(fadeAt(float(25).add(a)).mul(attAt(d2)));
  const maxRaw = attAt(sqrt(base2))
    .add(fadeAt(float(25)).mul(float(2)).mul(attAt(sqrt(base2.add(float(625))))));
  const minRaw = attAt(sqrt(base2.add(float(156.25)))).mul(float(2));
  const level = clamp(raw.sub(minRaw).div(maxRaw.sub(minRaw)), 0, 1);
  return mix(float(0.15), float(1.0), level);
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

/** Upgrade material asli mobil (clearcoat cat dual-layer, kaca tinted Fresnel, kontras diffuser/knalpot, 4 lampu belakang HDR). */
export function upgradeCarMaterials(
  root: THREE.Object3D,
  isPlayer: boolean,
  taillightIntensity?: THREE.UniformNode<'float', number>,
  bodyEnvIntensity = DEFAULT_BODY_ENV_INTENSITY,
): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat || !mat.name) return;
    const name = mat.name.toLowerCase();
    if (name.includes('glass')) {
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
        metalness: 0.65,
        roughness: 0.12,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.6,
      });
      if (mat.map) opticsMat.colorNode = texture(mat.map, uv()).rgb;
      else opticsMat.color.copy(mat.color);
      // positionGeometry, bukan positionLocal: pada InstancedMesh (NPC) positionLocal sudah
      // dikali matriks instance, sehingga depan/belakang ikut posisi mobil di dunia.
      const isRear = step(positionGeometry.z, float(0.0));
      if (isPlayer) {
        const tlInt = taillightIntensity ?? float(2.4);
        opticsMat.emissiveNode = vec3(1.0, 0.08, 0.02).mul(tlInt).mul(isRear);
      } else {
        // NPC: lampu depan menyala hangat, lampu belakang merah; double-side agar lensa
        // sudut depan tetap terlihat saat mobil se arah dilihat dari samping.
        opticsMat.side = THREE.DoubleSide;
        const isFront = float(1.0).sub(isRear);
        const frontGlow = vec3(1.0, 0.88, 0.68).mul(2.4).mul(isFront).mul(trafficHeadlightIntensity);
        const rearGlow = vec3(1.0, 0.08, 0.02).mul(1.4).mul(isRear);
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
        const paintShade = mix(0.45, 1.05, smoothstep(0.12, 0.55, luma));
        const paintColor = vec3(0.025, 0.09, 0.36).mul(paintShade);
        const matteColor = vec3(0.015, 0.017, 0.02);
        const chromeColor = vec3(0.78, 0.80, 0.85);

        const albedo = mix(mix(paintColor, matteColor, isDarkMatte), chromeColor, isChrome);
        bodyMat.colorNode = albedo;
        bodyMat.emissiveNode = createNpcLampNode(albedo);
        bodyMat.metalnessNode = mix(mix(float(0.80), float(0.0), isDarkMatte), float(0.95), isChrome);
        bodyMat.roughnessNode = mix(mix(float(0.28), float(0.78), isDarkMatte), float(0.18), isChrome);
        bodyMat.clearcoatNode = mix(mix(float(1.0), float(0.0), isDarkMatte), float(0.3), isChrome);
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
