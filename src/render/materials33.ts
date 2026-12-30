import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, clamp, dot, exp, float, floor, fract, fwidth, instanceIndex, length, max, mix, mod, normalMap, normalWorld, positionWorld, pow, sin, smoothstep, step, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { OUTER_BARRIER_X } from '../road/slice500';

/** Setelan default geometri cermin & specular aspal PJU. */
export const MIRROR_STRETCH_Y = 0.55;
const MIRROR_INTENSITY = 1.55;
const MIRROR_TL_INTENSITY = 0.5;
const MIRROR_TL_SOFTNESS = 1.0;
const ROAD_SPEC_INTENSITY = 0.9;
const ROAD_SPEC_ROUGH_SCALE = 1.8;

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
): THREE.Node<'float'> {
  const denom = max(cameraPosition.y.sub(positionWorld.y), float(0.05));
  const t = clamp(cameraPosition.y.div(denom), 0.0, 1.0);
  const hitX = cameraPosition.x.add(t.mul(positionWorld.x.sub(cameraPosition.x)));
  const hitZ = cameraPosition.z.add(t.mul(positionWorld.z.sub(cameraPosition.z)));

  // Di jalan lurus pakai batas hitX; di jalan spline andalkan stencil dek jalan (supaya tikungan tidak terpotong)
  const roadEdge = mix(
    smoothstep(OUTER_BARRIER_X + 0.15, OUTER_BARRIER_X - 0.35, abs(hitX)),
    float(1.0),
    isSplineRoad,
  );
  const hitPos = vec3(hitX, float(0.0), hitZ);
  const toCam = cameraPosition.sub(hitPos);
  const hitDist = length(toCam);
  const cosTheta = clamp(toCam.y.div(max(hitDist, float(0.001))), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(cosTheta), 2.2);
  const angleFade = mix(float(0.18), float(0.92), fresnel);

  const nearFade = smoothstep(3.0, 12.0, hitDist).mul(0.65).add(0.35);
  const farFade = smoothstep(farDist, farDist * 0.42, hitDist);
  const depthFade = smoothstep(140.0, 10.0, abs(positionWorld.y));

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

function makeMirrorEmissiveMat(colorNode: THREE.Node<'vec3'>): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide, // skala Y negatif membalik orientasi segitiga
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

/** Geometri garis lampu belakang tipis mengikuti lengkung & lebar belakang car_sport.glb (±0.693 m). */
export function createCurvedTaillightBarGeometry(): THREE.BufferGeometry {
  const segs = 16;
  const halfW = 0.66;
  const halfH = 0.011; // tebal 2,2 cm
  const depth = 0.022;
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = -halfW + t * halfW * 2;
    // Diukur pada car_sport.glb: lebar ±0.693 m, z = -1.901 di tengah, -1.864 di tepi
    const zBack = -1.901 + 0.085 * x * x;
    const zFront = zBack + depth;

    // 4 titik per irisan: belakang-bawah, belakang-atas, depan-atas, depan-bawah
    pos.push(
      x, 0.575 - halfH, zBack,
      x, 0.575 + halfH, zBack,
      x, 0.575 + halfH, zFront,
      x, 0.575 - halfH, zFront,
    );
    norm.push(0, 0, -1, 0, 0, -1, 0, 1, 0, 0, -1, 0);
    uvs.push(t, 0, t, 1, t, 1, t, 0);

    if (i < segs) {
      const a = i * 4;
      const b = (i + 1) * 4;
      // sisi belakang (-Z)
      idx.push(a, a + 1, b + 1, a, b + 1, b);
      // sisi atas (+Y)
      idx.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
      // sisi bawah (-Y)
      idx.push(a + 3, a, b, a + 3, b, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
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
  /** Offset floating origin untuk jendela gedung (mod 7.8) & noise aspal (mod 1.0). */
  worldOriginWin: THREE.UniformNode<'float', number>;
  worldOriginNoise: THREE.UniformNode<'vec2', THREE.Vector2>;
  joint: THREE.MeshStandardMaterial;
  marking: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  sign: THREE.MeshStandardMaterial;
  buildingNear: THREE.Material;
  buildingMid: THREE.Material;
  buildingFar: THREE.Material;
  taillight: THREE.MeshStandardMaterial;
  trafficTaillight: THREE.MeshStandardMaterial;
  lampHead: THREE.Material;
  mirrorOccluder: THREE.MeshBasicMaterial;
  mirrorTaillight: THREE.MeshBasicNodeMaterial;
  mirrorTrafficTaillight: THREE.MeshBasicNodeMaterial;
  mirrorTaillightIntensity: THREE.UniformNode<'float', number>;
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
  const poolEmissive = vec3(1.0, 0.72, 0.40).mul(radialPool).mul(distFadePool).mul(roadPoolIntensity);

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

  const road = new THREE.MeshPhysicalNodeMaterial({
    map: roadMap,
    roughness: 1.0,
    metalness: 0.08,
  });
  road.roughnessNode = roadMirrorRoughnessNode;
  road.specularIntensityNode = mix(float(ROAD_SPEC_INTENSITY), float(1.0), farFade);
  road.normalNode = roadNormalNode;
  road.emissiveNode = poolEmissive.add(analyticSheen);

  const mirrorTaillightIntensity = uniform(1.4);
  const tlAaFade = smoothstep(0.85, 0.22, max(fwidth(uv().x), fwidth(uv().y)));
  const tlFalloff = createSoftGaussianFalloffNode(float(MIRROR_TL_SOFTNESS)).mul(tlAaFade);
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

  return {
    road,
    roadPoolIntensity,
    roadAnalyticIntensity,
    isSplineRoad,
    worldOriginWin,
    worldOriginNoise,
    joint: new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.55, metalness: 0.35 }),
    marking: new THREE.MeshStandardMaterial({ map: markMap, roughness: 0.78, metalness: 0.02 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x525760, roughness: 0.9, metalness: 0.04 }),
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
      color: 0x550000,
      emissive: new THREE.Color(0xff1010),
      emissiveIntensity: 1.4,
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
    lampHead: new THREE.MeshStandardMaterial({
      color: 0x80786e,
      emissive: new THREE.Color(0xffbc6b),
      emissiveIntensity: 2.2,
      roughness: 0.35,
      metalness: 0.4,
    }),
    mirrorOccluder,
    mirrorTaillight: makeMirrorEmissiveMat(
      vec3(1.0, 0.08, 0.08)
        .mul(mirrorTaillightIntensity)
        .mul(1.65 * MIRROR_TL_INTENSITY)
        .mul(tlFalloff)
        .mul(createMirrorFadeNode(220, 1.0, roadRough, isSplineRoad, worldOriginNoise)),
    ),
    mirrorTrafficTaillight: makeMirrorEmissiveMat(
      vec3(1.0, 0.08, 0.08)
        .mul(0.8 * MIRROR_TL_INTENSITY)
        .mul(tlFalloff)
        .mul(createMirrorFadeNode(220, 1.0, roadRough, isSplineRoad, worldOriginNoise)),
    ),
    mirrorTaillightIntensity,
  };
}

/** Upgrade material asli mobil (clearcoat cat biru untuk pemain, kaca reflektif). */
export function upgradeCarMaterials(root: THREE.Object3D, isPlayer: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat || !mat.name) return;
    const name = mat.name.toLowerCase();
    if (name.includes('glass')) {
      mat.color.setHex(0x090f16);
      mat.metalness = 0.9;
      mat.roughness = 0.06;
      mat.needsUpdate = true;
    } else if (isPlayer && name.includes('body')) {
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0x1a56d6,
        metalness: 0.25,
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 2.0,
      });
    }
  });
}
