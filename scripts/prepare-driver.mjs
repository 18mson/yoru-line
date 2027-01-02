#!/usr/bin/env node
/**
 * Siapkan pengemudi berhelm untuk mobil pemain dari Mixamo "Racer" (Ch20) +
 * animasi "Driving" (satu FBX berisi karakter, rig 52 bone, klip 5 dtk 30 fps):
 * - pisahkan mesh menjadi driver_body dan driver_head (kepala + helm, bobot Head > 0,5)
 *   agar helm bisa disembunyikan untuk kamera kokpit;
 * - terapkan postur bersandar ke sandaran + tangan menggenggam rim setir ke tiap key
 *   animasi (anchor & orientasi Hand sama dengan src/game/steeringWheel.ts), lalu
 *   panggang ke track rotasi (runtime AnimationMixer + IK setir di DriverRig);
 * - normalkan akar ke meter dengan origin di Hips (t=0), menghadap +Z;
 * - weld + sederhanakan dengan meshoptimizer, material PBR dengan 2 tekstur KTX2
 *   (diffuse ETC1S, normal UASTC).
 *
 * Postur (skala, offset Hips, sandaran, tangan) cocok dengan DRIVER di
 * src/assets/manifest.data.ts dan interior public/models/car_player.glb.
 * Sumber mentah (tidak di-commit): src/assets/raw/mixamo/Driving.fbx
 * Jalankan: npm run assets:driver
 */
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const RAW_PATH = 'src/assets/raw/mixamo/Driving.fbx';
const OUT_PATH = 'public/models/driver/racer.glb';
const TEX_SIZE = 1024;
const SIMPLIFY = { ratio: 0.45, error: 0.002 };

/**
 * Kecocokan dengan kursi/setir car_player.glb (ruang model mobil, meter, +Z depan):
 * Hips H = (0.36; 0.355; -0.19), skala 0.78. Sandaran kursi miring ~17°; torso clip
 * Driving ~9°, jadi punggung dimiringkan 16° lagi dan bahu didorong maju 50° agar
 * punggung menempel sandaran sementara tangan tetap di rim setir.
 * recline negatif = bersandar ke belakang.
 */
const FIT = {
  scale: 0.78,
  offset: [0.36, 0.355, -0.19],
  reclineDeg: -16,
  protractDeg: 50,
  gripLeftDeg: -10,
  gripRightDeg: -170,
  gripBetaDeg: -35,
  gripFaceX: 1,
  // Posisi pergelangan kaki di ruang model mobil (meter); sol menapak lantai
  // footwell (y≈0.07) dengan lutut tertekuk, kaki kanan sedikit di depan.
  leftAnkle: [0.41, 0.175, 0.38],
  rightAnkle: [0.285, 0.19, 0.405],
};

/**
 * Node steer_wheel di car_player.glb (ruang model mobil, meter): pivot pusat setir dan
 * orientasi dasar. Harus cocok dengan STEER_RING/STEER_GRIPS di src/game/steeringWheel.ts.
 * +X kiri mobil, +Y bawah bidang setir, +Z ke pengemudi; sumbu putar Z lokal.
 */
const STEER_NODE = {
  center: new THREE.Vector3(0.3524054389499961, 0.6213045721930458, 0.17755999031949848),
  quat: new THREE.Quaternion(0.9874771906712401, -0.0000011559674776812685, 0.000007235536327880083, -0.15776183901801516),
};
const STEER_RING = {
  radius: 0.156,
  xScale: 1.0887063,
  z: -0.001,
  betaDeg: FIT.gripBetaDeg,
  faceX: FIT.gripFaceX,
};
/** Pusat lingkaran genggam di ruang lokal bone Hand (cm native). */
const GRIP_CENTER_NATIVE = new THREE.Vector3(0, 10.115, 2.077);
/** Puncak helm di ruang model mobil (plafon zona pengemudi y≈0.97); dicatat di extras. */
const HELMET_TOP_Y = 0.965;

/** Bone yang track rotasinya ditimpa hasil postur. */
const POSTURE_BONES = [
  'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'RightShoulder',
  'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
];

/** Anchor rim + orientasi Hand di ruang lokal node steer_wheel (sama dengan steeringWheel.ts). */
function gripLocal(thetaDeg) {
  const th = (thetaDeg * Math.PI) / 180;
  const beta = (STEER_RING.betaDeg * Math.PI) / 180;
  const { radius, xScale: a, z, faceX } = STEER_RING;
  const anchor = new THREE.Vector3(a * radius * Math.cos(th), radius * Math.sin(th), z);
  const tangent = new THREE.Vector3(-a * Math.sin(th), Math.cos(th), 0).normalize();
  const radialRaw = new THREE.Vector3(a * Math.cos(th), Math.sin(th), 0);
  const radial = radialRaw.addScaledVector(tangent, -radialRaw.dot(tangent)).normalize();
  const normal = new THREE.Vector3(0, 0, 1);
  const xAxis = tangent.clone().multiplyScalar(faceX);
  let yAxis = normal
    .clone()
    .multiplyScalar(-Math.cos(beta))
    .addScaledVector(radial, -Math.sin(beta))
    .normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  const quat = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis),
  );
  return { anchor, quat };
}

/** Target genggaman per sisi di ruang model mobil. */
function steerTarget(thetaDeg) {
  const local = gripLocal(thetaDeg);
  const anchorCar = local.anchor.clone().applyQuaternion(STEER_NODE.quat).add(STEER_NODE.center);
  const handQCar = STEER_NODE.quat.clone().multiply(local.quat);
  return { anchorCar, handQCar };
}

// ---------------------------------------------------------------------------
// Stub DOM/Blob untuk FBXLoader + GLTFExporter di Node.
// ---------------------------------------------------------------------------
const blobs = [];
URL.createObjectURL = (blob) => {
  blobs.push(blob);
  return `blob:driver-tex-${blobs.length - 1}`;
};
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, set src(_) {}, width: 0, height: 0 }),
};
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = b;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = `data:application/octet-stream;base64,${Buffer.from(b).toString('base64')}`;
      this.onloadend?.();
    });
  }
};

await MeshoptSimplifier.ready;

// ---------------------------------------------------------------------------
// 1. Muat FBX.
// ---------------------------------------------------------------------------
const fbxBuf = fs.readFileSync(RAW_PATH);
const obj = new FBXLoader().parse(
  fbxBuf.buffer.slice(fbxBuf.byteOffset, fbxBuf.byteOffset + fbxBuf.byteLength),
  '',
);
let srcMesh = null;
obj.traverse((o) => {
  if (o.isSkinnedMesh) srcMesh = o;
});
if (!srcMesh) throw new Error('SkinnedMesh tidak ditemukan di FBX');
const clip = obj.animations.find((a) => a.tracks.length > 0);
if (!clip || !clip.duration) throw new Error('Klip animasi tidak ditemukan di FBX');
clip.name = 'Driving';

// Tex: blob 0 = diffuse, 1 = specular, 2 = glossiness, 3 = normal (urutan parse FBX).
if (blobs.length < 4) throw new Error(`Tekstur FBX tidak lengkap (${blobs.length})`);
const [diffuseBlob, , , normalBlob] = blobs;

// ---------------------------------------------------------------------------
// 2. Rapikan nama bone dan track.
// ---------------------------------------------------------------------------
const PREFIX = 'mixamorig6';
const bones = {};
obj.traverse((o) => {
  if (!o.isBone) return;
  if (o.name.startsWith(PREFIX)) o.name = o.name.slice(PREFIX.length);
  bones[o.name] = o;
});
for (const tr of clip.tracks) tr.name = tr.name.replace(/^mixamorig6/, '');
const hips = bones.Hips;
if (!hips) throw new Error('Bone Hips tidak ditemukan');

// Posisi Hips native (meter) pada t=0.
const mixer = new THREE.AnimationMixer(obj);
const action = mixer.clipAction(clip);
action.play();
mixer.setTime(0);
obj.updateMatrixWorld(true);
const NH_TMP = new THREE.Vector3();
hips.getWorldPosition(NH_TMP);
const NH = { x: NH_TMP.x / 100, y: NH_TMP.y / 100, z: NH_TMP.z / 100 };

// ---------------------------------------------------------------------------
// 3. Panggang postur duduk + IK tangan ke tiap key animasi.
// ---------------------------------------------------------------------------
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
function rotBoneWorld(bone, axis, angle) {
  if (Math.abs(angle) < 1e-7) return;
  const qP = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(qP);
  const R = new THREE.Quaternion().setFromAxisAngle(axis, angle);
  const dQ = qP.clone().invert().multiply(R).multiply(qP);
  bone.quaternion.premultiply(dQ);
  bone.updateMatrixWorld(true);
}
function toNative(car) {
  const { scale: s, offset: o } = FIT;
  return new THREE.Vector3(
    (NH.x + (car.x - o[0]) / s) * 100,
    (NH.y + (car.y - o[1]) / s) * 100,
    (NH.z + (car.z - o[2]) / s) * 100,
  );
}

const trackByNode = new Map();
for (const tr of clip.tracks) trackByNode.set(tr.name.split('.')[0], tr);
const hipsTrack = trackByNode.get('Hips');
if (!hipsTrack) throw new Error('Track Hips tidak ditemukan');
const keyTimes = Array.from(hipsTrack.times);
for (const name of POSTURE_BONES) {
  const tr = trackByNode.get(name);
  if (!tr || !tr.name.endsWith('.quaternion')) throw new Error(`Track rotasi ${name} tidak ditemukan`);
  if (tr.times.length !== keyTimes.length) throw new Error(`Jumlah key ${name} berbeda`);
}

const gripTargets = {
  Left: steerTarget(FIT.gripLeftDeg),
  Right: steerTarget(FIT.gripRightDeg),
};
const targets = {};
const handWorldQ = {};
for (const side of ['Left', 'Right']) {
  const { anchorCar, handQCar } = gripTargets[side];
  // Pergelangan = anchor − rotasi(handQ, pusat genggam Hand) dalam cm native.
  targets[side] = toNative(anchorCar).sub(GRIP_CENTER_NATIVE.clone().applyQuaternion(handQCar));
  handWorldQ[side] = handQCar;
}
const ankleTargets = {
  Left: toNative(new THREE.Vector3(...FIT.leftAnkle)),
  Right: toNative(new THREE.Vector3(...FIT.rightAnkle)),
};
const recorded = new Map(POSTURE_BONES.map((n) => [n, new Float32Array(keyTimes.length * 4)]));
const footWorldQ = { Left: new THREE.Quaternion(), Right: new THREE.Quaternion() };
const qParent = new THREE.Quaternion();
const reclineRad = (FIT.reclineDeg * Math.PI) / 180;
const protractRad = (FIT.protractDeg * Math.PI) / 180;
const bp = new THREE.Vector3();
const hp = new THREE.Vector3();
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const axis = new THREE.Vector3();
const maxIkErr = { Left: 0, Right: 0 };

for (let k = 0; k < keyTimes.length; k++) {
  mixer.setTime(keyTimes[k]);
  obj.updateMatrixWorld(true);

  rotBoneWorld(bones.Spine, X_AXIS, reclineRad * 0.28);
  rotBoneWorld(bones.Spine1, X_AXIS, reclineRad * 0.36);
  rotBoneWorld(bones.Spine2, X_AXIS, reclineRad * 0.36);
  rotBoneWorld(bones.Neck, X_AXIS, -reclineRad * 0.45);
  rotBoneWorld(bones.Head, X_AXIS, -reclineRad * 0.55);
  rotBoneWorld(bones.LeftShoulder, Y_AXIS, -protractRad);
  rotBoneWorld(bones.RightShoulder, Y_AXIS, protractRad);

  for (const side of ['Left', 'Right']) {
    const arm = bones[`${side}Arm`];
    const fore = bones[`${side}ForeArm`];
    const hand = bones[`${side}Hand`];
    const target = targets[side];
    for (let it = 0; it < 48; it++) {
      for (const bone of [fore, arm]) {
        bone.getWorldPosition(bp);
        hand.getWorldPosition(hp);
        v1.copy(hp).sub(bp);
        v2.copy(target).sub(bp);
        const l1 = v1.length();
        const l2 = v2.length();
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        v1.divideScalar(l1);
        v2.divideScalar(l2);
        axis.crossVectors(v1, v2);
        const sn = axis.length();
        if (sn < 1e-6) continue;
        axis.divideScalar(sn);
        const ang = Math.atan2(sn, v1.dot(v2));
        if (Math.abs(ang) < 1e-5) continue;
        rotBoneWorld(bone, axis, ang);
      }
    }
    hand.getWorldPosition(hp);
    const err = hp.distanceTo(target) * 0.01 * FIT.scale;
    if (err > maxIkErr[side]) maxIkErr[side] = err;
    // Orientasi Hand mengikuti lingkaran genggam rim setir.
    hand.parent.getWorldQuaternion(qParent);
    hand.quaternion.copy(qParent.invert().multiply(handWorldQ[side])).normalize();
    hand.updateMatrixWorld(true);
  }

  // Kaki: tanam pergelangan kaki di target lalu pulihkan orientasi kaki semula
  // agar sol tetap rata dengan lantai.
  for (const side of ['Left', 'Right']) {
    const foot = bones[`${side}Foot`];
    foot.getWorldQuaternion(footWorldQ[side]);
  }
  for (const side of ['Left', 'Right']) {
    const up = bones[`${side}UpLeg`];
    const leg = bones[`${side}Leg`];
    const foot = bones[`${side}Foot`];
    const target = ankleTargets[side];
    for (let it = 0; it < 64; it++) {
      for (const bone of [leg, up]) {
        bone.getWorldPosition(bp);
        foot.getWorldPosition(hp);
        v1.copy(hp).sub(bp);
        v2.copy(target).sub(bp);
        const l1 = v1.length();
        const l2 = v2.length();
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        v1.divideScalar(l1);
        v2.divideScalar(l2);
        axis.crossVectors(v1, v2);
        const sn = axis.length();
        if (sn < 1e-6) continue;
        axis.divideScalar(sn);
        const ang = Math.atan2(sn, v1.dot(v2));
        if (Math.abs(ang) < 1e-5) continue;
        rotBoneWorld(bone, axis, ang);
      }
    }
    foot.parent.getWorldQuaternion(qParent);
    foot.quaternion.copy(qParent.invert().multiply(footWorldQ[side])).normalize();
    foot.updateMatrixWorld(true);
    foot.getWorldPosition(hp);
    const err = hp.distanceTo(target) * 0.01 * FIT.scale;
    if (err > maxIkErr[side]) maxIkErr[side] = err;
  }

  for (const name of POSTURE_BONES) {
    const q = bones[name].quaternion.clone().normalize();
    q.toArray(recorded.get(name), k * 4);
  }
}
for (const name of POSTURE_BONES) trackByNode.get(name).values = recorded.get(name);
console.log(
  `postur: ${keyTimes.length} key | error IK maks kiri ${(maxIkErr.Left * 1000).toFixed(1)} mm, kanan ${(maxIkErr.Right * 1000).toFixed(1)} mm`,
);

// ---------------------------------------------------------------------------
// 4. Pisah mesh: driver_body + driver_head (bobot Head > 0,5).
// ---------------------------------------------------------------------------
const srcGeo = srcMesh.geometry;
const posA = srcGeo.attributes.position;
const nrmA = srcGeo.attributes.normal;
const uvA = srcGeo.attributes.uv;
const siA = srcGeo.attributes.skinIndex;
const swA = srcGeo.attributes.skinWeight;
const headBoneIndex = srcMesh.skeleton.bones.findIndex((b) => b.name === 'Head');
if (headBoneIndex < 0) throw new Error('Bone Head tidak ada di skeleton');
const cornerCount = posA.count;
const headWeight = new Float32Array(cornerCount);
for (let i = 0; i < cornerCount; i++) {
  let w = 0;
  for (let k = 0; k < 4; k++) {
    if (siA.getComponent(i, k) === headBoneIndex) w += swA.getComponent(i, k);
  }
  headWeight[i] = w;
}
const triCount = cornerCount / 3;
const triIsHead = (ti) => headWeight[ti * 3] > 0.5 && headWeight[ti * 3 + 1] > 0.5 && headWeight[ti * 3 + 2] > 0.5;

function makeGeometry(wantHead) {
  const tris = [];
  for (let ti = 0; ti < triCount; ti++) {
    if (triIsHead(ti) === wantHead) tris.push(ti);
  }
  const n = tris.length * 3;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  let o = 0;
  for (const ti of tris) {
    for (let k = 0; k < 3; k++) {
      const v = ti * 3 + k;
      pos[o * 3] = posA.getX(v);
      pos[o * 3 + 1] = posA.getY(v);
      pos[o * 3 + 2] = posA.getZ(v);
      nrm[o * 3] = nrmA.getX(v);
      nrm[o * 3 + 1] = nrmA.getY(v);
      nrm[o * 3 + 2] = nrmA.getZ(v);
      uv[o * 2] = uvA.getX(v);
      uv[o * 2 + 1] = uvA.getY(v);
      for (let j = 0; j < 4; j++) {
        si[o * 4 + j] = siA.getComponent(v, j);
        sw[o * 4 + j] = swA.getComponent(v, j);
      }
      o++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return { geometry: g, tris: tris.length };
}

const bodyPart = makeGeometry(false);
const headPart = makeGeometry(true);
console.log(
  `mesh sumber: ${cornerCount / 3} segitiga → body ${bodyPart.tris}, head+helm ${headPart.tris}`,
);

// ---------------------------------------------------------------------------
// 5. Ekspor glTF (skeleton + skin + klip) lalu optimasi + tekstur.
// ---------------------------------------------------------------------------
const material = new THREE.MeshStandardMaterial({ name: 'Driver', color: 0xffffff, roughness: 0.7, metalness: 0 });
const skinned = [];
for (const [name, part] of [['driver_body', bodyPart], ['driver_head', headPart]]) {
  const m = new THREE.SkinnedMesh(part.geometry, material);
  m.name = name;
  m.bind(srcMesh.skeleton, new THREE.Matrix4());
  skinned.push(m);
}
// Grup asli FBX berisi mesh + Hips; ganti mesh lama dengan dua mesh hasil pisah.
const armature = srcMesh.parent;
armature.remove(srcMesh);
armature.name = 'armature';
for (const m of skinned) armature.add(m);
const root = new THREE.Group();
root.name = 'driver';
root.scale.setScalar(0.01);
root.position.set(-NH.x, -NH.y, -NH.z);
root.add(armature);

const exporter = new GLTFExporter();
const exported = await exporter.parseAsync(root, { binary: true, animations: [clip] });
let doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(new Uint8Array(exported));

await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: SIMPLIFY.ratio, error: SIMPLIFY.error }),
);

const docRoot = doc.getRoot();
async function encodeKtx2(blob, { uastc, normalMap }) {
  const raw = await sharp(Buffer.from(await blob.arrayBuffer()))
    .resize(TEX_SIZE, TEX_SIZE, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ktx2 = await encodeToKTX2(new Uint8Array(raw.data), {
    isUASTC: uastc,
    enableDebug: false,
    qualityLevel: 128,
    generateMipmap: true,
    needSupercompression: true,
    isPerceptual: !normalMap,
    isSetKTX2SRGBTransferFunc: !normalMap,
    isNormalMap: normalMap,
    imageDecoder: async () => ({
      width: raw.info.width,
      height: raw.info.height,
      data: new Uint8Array(raw.data),
    }),
  });
  return { bytes: new Uint8Array(ktx2), size: raw.info.width };
}

doc.createExtension(KHRTextureBasisu).setRequired(true);

const [diffuseKtx, normalKtx] = await Promise.all([
  encodeKtx2(diffuseBlob, { uastc: false, normalMap: false }),
  encodeKtx2(normalBlob, { uastc: true, normalMap: true }),
]);
const diffuseTex = doc.createTexture('driver_diffuse')
  .setImage(diffuseKtx.bytes)
  .setMimeType('image/ktx2');
const normalTex = doc.createTexture('driver_normal')
  .setImage(normalKtx.bytes)
  .setMimeType('image/ktx2');

const mat = docRoot.listMaterials()[0];
if (!mat) throw new Error('Material hasil ekspor tidak ditemukan');
mat
  .setName('Driver')
  .setBaseColorFactor([1, 1, 1, 1])
  .setMetallicFactor(0)
  .setRoughnessFactor(0.7)
  .setDoubleSided(false)
  .setBaseColorTexture(diffuseTex)
  .setNormalTexture(normalTex);

docRoot.listScenes()[0].setExtras({
  driverFit: {
    scale: FIT.scale,
    offset: [...FIT.offset],
    reclineDeg: FIT.reclineDeg,
    protractDeg: FIT.protractDeg,
    gripLeftDeg: FIT.gripLeftDeg,
    gripRightDeg: FIT.gripRightDeg,
    gripBetaDeg: FIT.gripBetaDeg,
    gripFaceX: FIT.gripFaceX,
    leftAnkle: [...FIT.leftAnkle],
    rightAnkle: [...FIT.rightAnkle],
    helmetTopY: HELMET_TOP_Y,
  },
  hipsOriginM: [NH.x, NH.y, NH.z],
});

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(OUT_PATH, doc);

// ---------------------------------------------------------------------------
// 6. Ringkasan.
// ---------------------------------------------------------------------------
let totalTris = 0;
let totalVerts = 0;
for (const mesh of docRoot.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    totalTris += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION').getCount()) / 3;
    totalVerts += prim.getAttribute('POSITION').getCount();
  }
}
const nodeNames = docRoot.listNodes().filter((n) => /^driver_/.test(n.getName())).map((n) => n.getName());
const anim = docRoot.listAnimations()[0];
const sizeKB = (fs.statSync(OUT_PATH).size / 1024).toFixed(0);
console.log(
  `${OUT_PATH} | ${totalTris} segitiga | ${totalVerts} vertex | node ${nodeNames.join(', ')} | anim ${anim?.getName()} ${anim?.listChannels().length} kanal | KTX2 ${diffuseKtx.size}px+${normalKtx.size}px | ${sizeKB} KB`,
);
