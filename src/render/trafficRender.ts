import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadCar } from '../assets/loader';
import { MANIFEST, type AssetId } from '../assets/manifest';
import type { RoadSpline } from '../road/spline';
import {
  TRAFFIC_MODEL_IDS,
  TRAFFIC_VISIBLE_BACK,
  TRAFFIC_VISIBLE_FRONT,
  type TrafficCar,
} from '../traffic/traffic';
import {
  LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT, lampWorks, workingFrontLamps,
} from '../traffic/lampDamage';
import { MAX_NPC_DENTS } from '../traffic/dentDamage';
import { blinkerOnAt } from '../traffic/blinker';
import { computeTrafficPose, emptyTrafficPose, type TrafficPose } from '../traffic/laneKinematics';
import { createContactShadowMesh } from './contactShadow';
import { CONTACT_SHADOW_RENDER_ORDER } from './contactShadowMath';
import { NPC_LAMPS, upgradeCarMaterials } from './carMaterials';
import { createTrafficTaillightMirrorGeometry, MIRROR_STRETCH_Y, NPC_BEAM_FAR, NPC_BEAM_NEAR, type PbrMaterialSet } from './pbrMaterials';
import { setRoadFrameQuaternion, setRoadSurfaceQuaternion } from './roadFrame';
import {
  BEAM_INDICES_PER_CAR,
  BEAM_VERTS_PER_CAR,
  fillBeamIndices,
  fillBeamStrip,
  fillBeamUvs,
} from './trafficBeamMath';

const MAX_TRAFFIC = 64;
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** Posisi lampu belakang (relatif origin model) untuk ke-10 model GLB. */
export const TAILLIGHT_OFFSETS: Record<AssetId, { x: number; y: number; z: number }> = {
  'car.player': { x: 0.44, y: 0.58, z: -1.88 },
  'car.compact': { x: 0.37, y: 0.67, z: -1.52 },
  'car.coupe': { x: 0.45, y: 0.64, z: -2.02 },
  'car.hatchback': { x: 0.42, y: 0.72, z: -1.86 },
  'car.minivan': { x: 0.48, y: 0.93, z: -2.17 },
  'car.offroad': { x: 0.48, y: 0.85, z: -1.88 },
  'car.pickup': { x: 0.47, y: 0.78, z: -2.48 },
  'car.sedan': { x: 0.44, y: 0.58, z: -2.15 },
  'car.sport': { x: 0.44, y: 0.58, z: -1.88 },
  'car.suv': { x: 0.48, y: 0.95, z: -2.22 },
  'car.wagon': { x: 0.46, y: 0.72, z: -2.08 },
};

/** Posisi tiap lampu depan (x = jarak dari tengah, +Z depan) untuk ke-10 model NPC. */
export const HEADLIGHT_OFFSETS: Record<AssetId, { x: number; y: number; z: number }> = {
  'car.player': { x: 0.5, y: 0.54, z: 1.63 },
  'car.compact': { x: 0.51, y: 0.67, z: 1.38 },
  'car.coupe': { x: 0.49, y: 0.63, z: 1.93 },
  'car.hatchback': { x: 0.58, y: 0.72, z: 1.83 },
  'car.minivan': { x: 0.68, y: 0.74, z: 2.2 },
  'car.offroad': { x: 0.52, y: 0.8, z: 1.72 },
  'car.pickup': { x: 0.67, y: 0.88, z: 2.45 },
  'car.sedan': { x: 0.62, y: 0.62, z: 2.05 },
  'car.sport': { x: 0.5, y: 0.54, z: 1.63 },
  'car.suv': { x: 0.67, y: 0.86, z: 2.17 },
  'car.wagon': { x: 0.62, y: 0.62, z: 2.06 },
};

/** Jarak kolam cahaya NPC dari moncong mobil mengikuti NPC_BEAM_NEAR/FAR (m); tinggi strip di trafficBeamMath. */
const BEAM_NEAR = NPC_BEAM_NEAR;
const BEAM_FAR = NPC_BEAM_FAR;

/** Fase 6.6: lampu depan/kanan hidup? side +1 = kiri (+X lokal), -1 = kanan. */
function frontLampWorks(mask: number, side: number): boolean {
  return lampWorks(mask, side > 0 ? LAMP_FRONT_LEFT : LAMP_FRONT_RIGHT);
}
function rearLampWorks(mask: number, side: number): boolean {
  return lampWorks(mask, side > 0 ? LAMP_REAR_LEFT : LAMP_REAR_RIGHT);
}

interface PrimitiveInstancer {
  mesh: THREE.InstancedMesh;
  relMatrix: THREE.Matrix4;
  origMaterial: THREE.Material | THREE.Material[];
  /** Fase 6.6: atribut per instance untuk mematikan pendar optics sudut yang rusak. */
  opticsAttr?: THREE.InstancedBufferAttribute;
  /** Fase 6.6: atribut per instance penyok bodi di ruang world (pasangan center+radius, offset). */
  dentCenters?: THREE.InstancedBufferAttribute[];
  dentOffsets?: THREE.InstancedBufferAttribute[];
  /** Mesh roda depan yang ikut berbelok sesuai sudut setir kinematika. */
  frontWheel: boolean;
}

interface ModelInstancer {
  primitives: PrimitiveInstancer[];
  count: number;
}

/**
 * Pengelola visual pool traffic dengan InstancedMesh per (modelId, primitif):
 * draw call tetap rendah & konstan berapapun kepadatan mobilnya.
 */
export class TrafficRenderer {
  readonly group = new THREE.Group();
  readonly mirrorGroup = new THREE.Group();

  private readonly models = new Map<AssetId, ModelInstancer>();
  private readonly shadowMesh: THREE.InstancedMesh;
  private readonly tlMesh: THREE.InstancedMesh;
  private readonly brakeMesh: THREE.InstancedMesh;
  private readonly blinkerMesh: THREE.InstancedMesh;
  private readonly hlGlowMesh: THREE.InstancedMesh;
  private readonly hlBeamMesh: THREE.Mesh;
  private readonly beamPositions: Float32Array;
  private readonly mirrorOccMesh: THREE.InstancedMesh;
  private readonly mirrorTlMesh: THREE.InstancedMesh;
  private readonly mirrorStreakMesh: THREE.InstancedMesh;

  private readonly brakeMat: THREE.MeshStandardMaterial;
  private readonly blinkerMat: THREE.MeshStandardMaterial;
  private readonly clayMat: THREE.Material;
  private readonly carMat = new THREE.Matrix4();
  private readonly mirrorMat = new THREE.Matrix4();
  private readonly instMat = new THREE.Matrix4();
  private readonly localMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpPos2 = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly mirrorQuat = new THREE.Quaternion();
  private readonly wreckQuat = new THREE.Quaternion();
  private readonly steerQuat = new THREE.Quaternion();
  private readonly surfaceQuat = new THREE.Quaternion();
  private readonly tmpT = new THREE.Matrix4();
  private readonly tmpS = new THREE.Matrix4();
  private readonly steerMat = new THREE.Matrix4();
  private readonly pose: TrafficPose = emptyTrafficPose();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly one = new THREE.Vector3(1, 1, 1);

  private usePbr = true;
  private mirrorStencil = false;
  private contactShadowVisible = true;
  private headlightsEnabled = true;
  private readonly lampRelS = [-Infinity, -Infinity, -Infinity];
  private expStreakEnabled = false;
  private expStreakLen = 8;

  constructor(
    pbr: PbrMaterialSet,
    clayCarMat: THREE.Material,
  ) {
    this.clayMat = clayCarMat;
    this.brakeMat = new THREE.MeshStandardMaterial({
      color: 0x660000,
      emissive: new THREE.Color(0xff1414),
      emissiveIntensity: 3.8,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.blinkerMat = new THREE.MeshStandardMaterial({
      color: 0x553300,
      emissive: new THREE.Color(0xffaa10),
      emissiveIntensity: 3.2,
      roughness: 0.25,
      metalness: 0.1,
    });

    const shdBase = createContactShadowMesh(1, 1);
    this.shadowMesh = new THREE.InstancedMesh(shdBase.geometry, shdBase.material, MAX_TRAFFIC);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.renderOrder = CONTACT_SHADOW_RENDER_ORDER;
    this.shadowMesh.count = 0;
    this.group.add(this.shadowMesh);

    const tlGeo = new THREE.BoxGeometry(0.24, 0.065, 0.03);
    this.tlMesh = new THREE.InstancedMesh(tlGeo, pbr.trafficTaillight, MAX_TRAFFIC * 2);
    this.tlMesh.frustumCulled = false;
    this.tlMesh.count = 0;

    this.brakeMesh = new THREE.InstancedMesh(tlGeo, this.brakeMat, MAX_TRAFFIC * 2);
    this.brakeMesh.frustumCulled = false;
    this.brakeMesh.count = 0;

    // Sedikit lebih besar & menonjol keluar dari bodi belakang agar sein terbaca sebelum NPC bergeser.
    const blGeo = new THREE.BoxGeometry(0.17, 0.085, 0.055);
    // Fase 6.5: NPC wreck menyalakan hazard dua sisi (kiri+kanan sekaligus).
    this.blinkerMesh = new THREE.InstancedMesh(blGeo, this.blinkerMat, MAX_TRAFFIC * 2);
    this.blinkerMesh.frustumCulled = false;
    this.blinkerMesh.count = 0;

    this.group.add(this.tlMesh, this.brakeMesh, this.blinkerMesh);

    // Titik glow lampu depan (2 per mobil) + kolam cahaya jauh di aspal (1 per mobil)
    this.hlGlowMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.11, 8, 6),
      pbr.trafficHeadlightGlow,
      MAX_TRAFFIC * 2,
    );
    this.hlGlowMesh.frustumCulled = false;
    this.hlGlowMesh.count = 0;

    // Kolam cahaya mengikuti elevasi/tikungan jalan per segmen agar tidak memotong bodi mobil.
    const hlBeamGeo = new THREE.BufferGeometry();
    this.beamPositions = new Float32Array(MAX_TRAFFIC * BEAM_VERTS_PER_CAR * 3);
    const beamUvs = new Float32Array(MAX_TRAFFIC * BEAM_VERTS_PER_CAR * 2);
    fillBeamUvs(beamUvs, MAX_TRAFFIC);
    const beamIdx = new Uint16Array(MAX_TRAFFIC * BEAM_INDICES_PER_CAR);
    fillBeamIndices(beamIdx, MAX_TRAFFIC);
    const beamPosAttr = new THREE.BufferAttribute(this.beamPositions, 3);
    beamPosAttr.setUsage(THREE.DynamicDrawUsage);
    hlBeamGeo.setAttribute('position', beamPosAttr);
    hlBeamGeo.setAttribute('uv', new THREE.BufferAttribute(beamUvs, 2));
    hlBeamGeo.setIndex(new THREE.BufferAttribute(beamIdx, 1));
    hlBeamGeo.setDrawRange(0, 0);
    this.hlBeamMesh = new THREE.Mesh(hlBeamGeo, pbr.trafficHeadlightBeam);
    this.hlBeamMesh.frustumCulled = false;
    this.hlBeamMesh.renderOrder = 2;

    this.group.add(this.hlGlowMesh, this.hlBeamMesh);

    this.mirrorOccMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pbr.mirrorOccluder, MAX_TRAFFIC);
    this.mirrorOccMesh.frustumCulled = false;
    this.mirrorOccMesh.renderOrder = 0;
    this.mirrorOccMesh.count = 0;

    this.mirrorTlMesh = new THREE.InstancedMesh(
      createTrafficTaillightMirrorGeometry(),
      pbr.mirrorTrafficTaillight,
      MAX_TRAFFIC * 2,
    );
    this.mirrorTlMesh.frustumCulled = false;
    this.mirrorTlMesh.renderOrder = 1;
    this.mirrorTlMesh.count = 0;

    const streakGeo = new THREE.PlaneGeometry(0.46, 1.0);
    streakGeo.rotateX(-Math.PI / 2);
    streakGeo.translate(0, 0, 0.5);
    this.mirrorStreakMesh = new THREE.InstancedMesh(streakGeo, pbr.mirrorTrafficStreak, MAX_TRAFFIC * 2);
    this.mirrorStreakMesh.frustumCulled = false;
    this.mirrorStreakMesh.renderOrder = 1;
    this.mirrorStreakMesh.count = 0;
    this.mirrorStreakMesh.visible = false;

    this.mirrorGroup.add(this.mirrorOccMesh, this.mirrorTlMesh, this.mirrorStreakMesh);

    // Preload seluruh 10 model GLB. Primitive yang berbagi material di-merge menjadi satu
    // geometry agar tiap model hanya sedikit InstancedMesh (body/kaca/optics/roda), sedangkan
    // roda depan dipisah agar bisa berbelok mengikuti sudut setir kinematika.
    for (const id of TRAFFIC_MODEL_IDS) {
      void loadCar(id).then((loaded) => {
        loaded.root.updateMatrixWorld(true);
        const frontNodes = loaded.wheels.length === 4 ? [loaded.wheels[0], loaded.wheels[1]] : [];
        const frontMeshNode = new Map<THREE.Mesh, THREE.Object3D>();
        for (const node of frontNodes) {
          node.updateMatrixWorld(true);
          node.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) frontMeshNode.set(m, node);
          });
        }

        const rawByMat = new Map<THREE.Material, { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]>();
        const frontGroups = new Map<
          THREE.Object3D,
          Map<THREE.Material, { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]>
        >();
        loaded.root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || Array.isArray(m.material)) return;
          const frontNode = frontMeshNode.get(m);
          if (frontNode) {
            const localMatrix = new THREE.Matrix4()
              .copy(frontNode.matrixWorld)
              .invert()
              .multiply(m.matrixWorld);
            let byMat = frontGroups.get(frontNode);
            if (!byMat) {
              byMat = new Map();
              frontGroups.set(frontNode, byMat);
            }
            let arr = byMat.get(m.material);
            if (!arr) {
              arr = [];
              byMat.set(m.material, arr);
            }
            arr.push({ geo: m.geometry, matrix: localMatrix });
            return;
          }
          let arr = rawByMat.get(m.material);
          if (!arr) {
            arr = [];
            rawByMat.set(m.material, arr);
          }
          arr.push({ geo: m.geometry, matrix: m.matrixWorld.clone() });
        });

        const primitives: PrimitiveInstancer[] = [];
        const buildPrimitive = (
          srcMat: THREE.Material,
          entries: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[],
          relMatrix: THREE.Matrix4,
          frontWheel: boolean,
        ): void => {
          const srcName = (srcMat.name ?? '').toLowerCase();
          const isOptics = srcName.includes('optics');
          const transformed = entries.map(({ geo, matrix }) => {
            const g = geo.clone();
            g.applyMatrix4(matrix);
            return g;
          });
          const merged = transformed.length === 1 ? transformed[0] : mergeGeometries(transformed, false);
          if (merged && merged !== transformed[0]) {
            for (const g of transformed) g.dispose();
          }
          if (!merged) return;
          let opticsAttr: THREE.InstancedBufferAttribute | undefined;
          if (isOptics) {
            opticsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRAFFIC), 1);
            opticsAttr.setUsage(THREE.DynamicDrawUsage);
            merged.setAttribute('lampBroken', opticsAttr);
          }

          const probe = new THREE.Mesh(merged, srcMat);
          upgradeCarMaterials(probe, false);
          const origMat = probe.material;
          let dentCenters: THREE.InstancedBufferAttribute[] | undefined;
          let dentOffsets: THREE.InstancedBufferAttribute[] | undefined;
          if ((origMat as THREE.Material).userData?.dentBody === true) {
            dentCenters = [];
            dentOffsets = [];
            for (let j = 0; j < MAX_NPC_DENTS; j++) {
              const centerAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRAFFIC * 4), 4);
              const offsetAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRAFFIC * 4), 4);
              centerAttr.setUsage(THREE.DynamicDrawUsage);
              offsetAttr.setUsage(THREE.DynamicDrawUsage);
              for (let s = 0; s < MAX_TRAFFIC; s++) {
                centerAttr.array[s * 4 + 1] = -1000;
              }
              merged.setAttribute(`dent${j}Center`, centerAttr);
              merged.setAttribute(`dent${j}Offset`, offsetAttr);
              dentCenters.push(centerAttr);
              dentOffsets.push(offsetAttr);
            }
          }
          const activeMat = this.usePbr ? origMat : this.clayMat;
          const inst = new THREE.InstancedMesh(merged, activeMat, MAX_TRAFFIC);
          inst.frustumCulled = false;
          inst.count = 0;
          const mats = Array.isArray(activeMat) ? activeMat : [activeMat];
          for (const mat of mats) this.setMeshStencil(mat, this.mirrorStencil);
          this.group.add(inst);
          primitives.push({
            mesh: inst,
            relMatrix,
            origMaterial: origMat,
            opticsAttr,
            dentCenters,
            dentOffsets,
            frontWheel,
          });
        };

        for (const [srcMat, entries] of rawByMat) {
          buildPrimitive(srcMat, entries, new THREE.Matrix4(), false);
        }
        for (const [node, byMat] of frontGroups) {
          for (const [srcMat, entries] of byMat) {
            buildPrimitive(srcMat, entries, node.matrixWorld.clone(), true);
          }
        }
        this.models.set(id, { primitives, count: 0 });
      });
    }
  }

  private setMeshStencil(mat: THREE.Material, enable: boolean): void {
    mat.stencilWrite = enable;
    if (enable) {
      mat.stencilFunc = THREE.AlwaysStencilFunc;
      mat.stencilRef = 0;
      mat.stencilFail = THREE.KeepStencilOp;
      mat.stencilZFail = THREE.KeepStencilOp;
      mat.stencilZPass = THREE.ReplaceStencilOp;
    }
  }

  /** Simpan 3 NPC terdekat (relS terbesar) sebagai sumber cahaya pada bodi pemain. */
  private addPlayerLamp(relS: number, hl: { y: number; z: number }, lampMask: number): void {
    const active = workingFrontLamps(lampMask) / 2;
    if (active <= 0) return;
    let slot = 0;
    for (let i = 1; i < this.lampRelS.length; i++) {
      if (this.lampRelS[i] < this.lampRelS[slot]) slot = i;
    }
    if (relS <= this.lampRelS[slot]) return;
    this.lampRelS[slot] = relS;
    const lamp = NPC_LAMPS[slot];
    lamp.position.value.set(0, hl.y, hl.z).applyMatrix4(this.carMat);
    // Sedikit menunduk, seperti lampu dekat.
    lamp.direction.value.set(0, -0.04, 1).normalize().applyQuaternion(this.carQuat);
    lamp.active.value = active;
  }

  /**
   * Kolam cahaya lampu depan BEAM_NEAR..BEAM_FAR m di depan mobil. Kedua ujungnya diambil dari
   * spline, jadi dekal mengikuti tanjakan dan tikungan, tidak kaku mengikuti bodi mobil.
   */
  private writeBeam(index: number, c: TrafficCar, frontZ: number, width: number, spline?: RoadSpline): void {
    const s0 = c.s + c.dir * (frontZ + BEAM_NEAR);
    const s1 = c.s + c.dir * (frontZ + BEAM_FAR);
    const sample = spline ? (s: number) => spline.sampleAt(Math.max(0, s)) : null;
    fillBeamStrip(this.beamPositions, index, s0, s1, c.d, width, sample);
  }

  setExpStreak(enabled: boolean, lengthM: number): void {
    this.expStreakEnabled = enabled;
    this.expStreakLen = lengthM;
    this.mirrorTlMesh.visible = !enabled;
    this.mirrorStreakMesh.visible = enabled;
  }

  setHeadlightsEnabled(enabled: boolean): void {
    this.headlightsEnabled = enabled;
    this.hlGlowMesh.visible = this.usePbr && enabled;
    this.hlBeamMesh.visible = this.usePbr && enabled;
  }

  setState(usePbr: boolean, mirrorStencil: boolean, contactShadowVisible: boolean): void {
    this.usePbr = usePbr;
    this.mirrorStencil = mirrorStencil;
    this.contactShadowVisible = contactShadowVisible;
    this.shadowMesh.visible = contactShadowVisible;
    this.tlMesh.visible = usePbr;
    this.brakeMesh.visible = usePbr;
    this.blinkerMesh.visible = usePbr;
    this.hlGlowMesh.visible = usePbr && this.headlightsEnabled;
    this.hlBeamMesh.visible = usePbr && this.headlightsEnabled;

    for (const mat of [this.brakeMat, this.blinkerMat, this.shadowMesh.material as THREE.Material]) {
      this.setMeshStencil(mat, mirrorStencil);
    }
    for (const model of this.models.values()) {
      for (const p of model.primitives) {
        p.mesh.material = usePbr ? p.origMaterial : this.clayMat;
        const mats = Array.isArray(p.mesh.material) ? p.mesh.material : [p.mesh.material];
        for (const mat of mats) this.setMeshStencil(mat, mirrorStencil);
      }
    }
  }

  /** Set instance dari frame 3D (posisi + rotasi) dan offset lokal car; skala lokal T*S. */
  private setLocalInstance(
    mesh: THREE.InstancedMesh,
    index: number,
    frame: THREE.Matrix4,
    lx: number,
    ly: number,
    lz: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void {
    this.tmpT.makeTranslation(lx, ly, lz);
    this.tmpS.makeScale(sx, sy, sz);
    this.localMat.copy(frame).multiply(this.tmpT).multiply(this.tmpS);
    mesh.setMatrixAt(index, this.localMat);
  }

  update(
    cars: readonly TrafficCar[],
    playerS: number,
    timeSec: number,
    camX: number,
    camZ: number,
    spline?: RoadSpline,
  ): void {
    const blinkOn = blinkerOnAt(timeSec);
    const hazardOn = Math.sin(timeSec * Math.PI * 4.0) > 0;

    for (const model of this.models.values()) model.count = 0;
    for (const lamp of NPC_LAMPS) lamp.active.value = 0;
    this.lampRelS.fill(-Infinity);

    let shdCount = 0;
    let tlCount = 0;
    let brkCount = 0;
    let blCount = 0;
    let mOccCount = 0;
    let mTlCount = 0;
    let hlGlowCount = 0;
    let hlBeamCount = 0;

    for (let i = 0; i < cars.length && i < MAX_TRAFFIC; i++) {
      const c = cars[i];
      const relS = c.s - playerS;
      if (relS < TRAFFIC_VISIBLE_BACK || relS > TRAFFIC_VISIBLE_FRONT) continue;

      const sp = spline ? spline.sampleAt(Math.max(0, c.s)) : null;
      computeTrafficPose(c, sp, this.pose);
      const pose = this.pose;
      const tx = pose.tx;
      const tz = pose.tz;
      const nx = pose.nx;
      const nz = pose.nz;
      const slope = pose.slope;
      const roadY = pose.y;
      const wx = pose.x;
      const wz = pose.z;
      const yawOffset = pose.slip + (c.wrecked ? c.wreckYaw : 0);

      setRoadFrameQuaternion(this.carQuat, tx, tz, nx, nz, slope, c.dir);
      if (yawOffset !== 0) {
        this.carQuat.multiply(this.wreckQuat.setFromAxisAngle(AXIS_Y, yawOffset));
      }
      if (pose.roll !== 0) {
        this.carQuat.multiply(this.wreckQuat.setFromAxisAngle(AXIS_Z, pose.roll));
      }
      this.tmpPos.set(wx, roadY, wz);
      this.carMat.compose(this.tmpPos, this.carQuat, this.one);

      const model = this.models.get(c.modelId);
      if (model && model.count < MAX_TRAFFIC) {
        const slotIdx = model.count++;
        for (const p of model.primitives) {
          if (p.frontWheel) {
            this.steerQuat.setFromAxisAngle(AXIS_Y, pose.steer);
            this.steerMat.makeRotationFromQuaternion(this.steerQuat);
            this.instMat.multiplyMatrices(this.carMat, p.relMatrix).multiply(this.steerMat);
          } else {
            this.instMat.multiplyMatrices(this.carMat, p.relMatrix);
          }
          p.mesh.setMatrixAt(slotIdx, this.instMat);
          if (p.opticsAttr) p.opticsAttr.array[slotIdx] = c.lampBroken;
          if (p.dentCenters && p.dentOffsets) {
            const k = slotIdx * 4;
            for (let j = 0; j < MAX_NPC_DENTS; j++) {
              const d = c.dents[j];
              const ca = p.dentCenters[j].array as Float32Array;
              const da = p.dentOffsets[j].array as Float32Array;
              if (d && d.depth > 0) {
                // Atribut disimpan di ruang instans/world agar positionNode bisa memakai
                // positionLocal yang sudah ditransform instanceMatrix tanpa referensi manual.
                this.tmpPos.set(d.x, d.y, d.z).applyMatrix4(this.carMat);
                this.tmpDir.set(d.nx, d.ny, d.nz).transformDirection(this.carMat).multiplyScalar(d.depth);
                ca[k] = this.tmpPos.x;
                ca[k + 1] = this.tmpPos.y;
                ca[k + 2] = this.tmpPos.z;
                ca[k + 3] = d.radius;
                da[k] = this.tmpDir.x;
                da[k + 1] = this.tmpDir.y;
                da[k + 2] = this.tmpDir.z;
                da[k + 3] = 0;
              } else {
                ca[k] = 0;
                ca[k + 1] = -1000;
                ca[k + 2] = 0;
                ca[k + 3] = 0;
                da[k] = 0;
                da[k + 1] = 0;
                da[k + 2] = 0;
                da[k + 3] = 0;
              }
            }
          }
        }
      }

      const [w, h, l] = MANIFEST[c.modelId].size;
      const hl = HEADLIGHT_OFFSETS[c.modelId];
      // Hanya NPC searah di belakang/sejajar pemain yang sorotnya bisa mengenai mobil pemain.
      if (c.dir === 1 && relS > -35 && relS < 2) this.addPlayerLamp(relS, hl, c.lampBroken);

      // Glow 2 lampu depan (terlihat dari samping) + kolam cahaya di aspal depan mobil;
      // Fase 6.6: sudut lampu yang pecah tidak lagi memancar/ menyorot.
      let frontWorking = 0;
      for (const side of [-1, 1]) {
        if (!frontLampWorks(c.lampBroken, side)) continue;
        frontWorking++;
        this.setLocalInstance(this.hlGlowMesh, hlGlowCount++, this.carMat, side * hl.x, hl.y, hl.z);
      }
      if (!c.wrecked && frontWorking > 0) {
        this.writeBeam(hlBeamCount++, c, hl.z, w * 7 * (frontWorking / 2), spline);
      }

      if (this.contactShadowVisible) {
        this.setLocalInstance(this.shadowMesh, shdCount++, this.carMat, 0, 0.022, 0, w, 1, l);
      }

      const tl = TAILLIGHT_OFFSETS[c.modelId];
      // Frame cermin: geometri sudah dibalik di sumbu Y lokal, jadi pakai arah jalan.
      // slope dibagi MIRROR_STRETCH_Y untuk mengompensasi scale.y global mirrorScene.
      setRoadFrameQuaternion(this.mirrorQuat, tx, tz, nx, nz, slope / MIRROR_STRETCH_Y, c.dir);
      if (yawOffset !== 0) {
        this.mirrorQuat.multiply(this.wreckQuat.setFromAxisAngle(AXIS_Y, yawOffset));
      }
      if (pose.roll !== 0) {
        this.mirrorQuat.multiply(this.wreckQuat.setFromAxisAngle(AXIS_Z, -pose.roll));
      }
      this.tmpPos.set(wx, roadY / MIRROR_STRETCH_Y, wz);
      this.mirrorMat.compose(this.tmpPos, this.mirrorQuat, this.one);

      for (const side of [-1, 1]) {
        if (!rearLampWorks(c.lampBroken, side)) continue;
        const lx = side * tl.x;
        const lz = tl.z;
        if (c.braking) {
          this.setLocalInstance(this.brakeMesh, brkCount++, this.carMat, lx, tl.y, lz);
        } else {
          this.setLocalInstance(this.tlMesh, tlCount++, this.carMat, lx, tl.y, lz);
        }

        // Cermin lampu belakang (default) atau garis merah panjang mengarah ke kamera (percobaan)
        if (this.expStreakEnabled) {
          this.tmpPos.set(lx, tl.y, lz).applyMatrix4(this.carMat);
          const dxCam = camX - this.tmpPos.x;
          const dzCam = camZ - this.tmpPos.z;
          const distCam = Math.hypot(dxCam, dzCam);
          const effLen = Math.min(this.expStreakLen, Math.max(0.5, distCam - 0.35));
          setRoadSurfaceQuaternion(this.surfaceQuat, tx, tz, nx, nz, slope / MIRROR_STRETCH_Y, dxCam, dzCam);
          this.tmpPos2.set(this.tmpPos.x, (roadY - 0.02) / MIRROR_STRETCH_Y, this.tmpPos.z);
          this.tmpScale.set(1, 1, effLen);
          this.localMat.compose(this.tmpPos2, this.surfaceQuat, this.tmpScale);
          this.mirrorStreakMesh.setMatrixAt(mTlCount++, this.localMat);
        } else {
          this.setLocalInstance(this.mirrorTlMesh, mTlCount++, this.mirrorMat, lx, -tl.y, tl.z - 0.04);
        }
      }

      // Sein berkedip; NPC terpental menyalakan hazard dua sisi (sisi lampu pecah tidak ikut)
      if (c.wrecked) {
        if (hazardOn) {
          for (const side of [-1, 1]) {
            if (blCount >= MAX_TRAFFIC * 2) break;
            if (!rearLampWorks(c.lampBroken, side)) continue;
            this.setLocalInstance(this.blinkerMesh, blCount++, this.carMat, side * (tl.x + 0.19), tl.y, tl.z + 0.01);
          }
        }
      } else if (c.blinker !== 0 && blinkOn) {
        if (rearLampWorks(c.lampBroken, c.blinker)) {
          const lx = c.blinker * (tl.x + 0.19);
          // +Z = depan; geser ke -Z agar kotak sein menonjol di belakang bodi (bukan terkubur di bumper).
          this.setLocalInstance(this.blinkerMesh, blCount++, this.carMat, lx, tl.y, tl.z - 0.03);
        }
      }

      // Okluder bodi cermin
      this.setLocalInstance(
        this.mirrorOccMesh,
        mOccCount++,
        this.mirrorMat,
        0,
        -(h / 2),
        0.2,
        w,
        -h,
        Math.max(0.5, l - 0.3),
      );
    }

    for (const model of this.models.values()) {
      for (const p of model.primitives) {
        p.mesh.count = model.count;
        if (model.count > 0) p.mesh.instanceMatrix.needsUpdate = true;
        if (p.opticsAttr && model.count > 0) p.opticsAttr.needsUpdate = true;
        if (p.dentCenters && p.dentOffsets && model.count > 0) {
          for (let j = 0; j < MAX_NPC_DENTS; j++) {
            p.dentCenters[j].needsUpdate = true;
            p.dentOffsets[j].needsUpdate = true;
          }
        }
      }
    }

    this.shadowMesh.count = shdCount;
    this.tlMesh.count = tlCount;
    this.brakeMesh.count = brkCount;
    this.blinkerMesh.count = blCount;
    this.hlGlowMesh.count = hlGlowCount;
    this.mirrorOccMesh.count = mOccCount;
    this.mirrorTlMesh.count = this.expStreakEnabled ? 0 : mTlCount;
    this.mirrorStreakMesh.count = this.expStreakEnabled ? mTlCount : 0;

    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.tlMesh.instanceMatrix.needsUpdate = true;
    this.brakeMesh.instanceMatrix.needsUpdate = true;
    this.blinkerMesh.instanceMatrix.needsUpdate = true;
    this.hlGlowMesh.instanceMatrix.needsUpdate = true;
    this.hlBeamMesh.geometry.setDrawRange(0, hlBeamCount * BEAM_INDICES_PER_CAR);
    (this.hlBeamMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.mirrorOccMesh.instanceMatrix.needsUpdate = true;
    this.mirrorTlMesh.instanceMatrix.needsUpdate = true;
    this.mirrorStreakMesh.instanceMatrix.needsUpdate = true;
  }
}
