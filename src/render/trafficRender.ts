import * as THREE from 'three/webgpu';
import { loadCar } from '../assets/loader';
import { MANIFEST, type AssetId } from '../assets/manifest';
import type { RoadSpline } from '../road/spline';
import { TRAFFIC_MODEL_IDS, type TrafficCar } from '../traffic/traffic';
import { createContactShadowMesh } from './contactShadow';
import { upgradeCarMaterials, type PbrMaterialSet } from './materials33';

const MAX_TRAFFIC = 64;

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

interface PrimitiveInstancer {
  mesh: THREE.InstancedMesh;
  relMatrix: THREE.Matrix4;
  origMaterial: THREE.Material | THREE.Material[];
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
  private readonly mirrorOccMesh: THREE.InstancedMesh;
  private readonly mirrorTlMesh: THREE.InstancedMesh;

  private readonly brakeMat: THREE.MeshStandardMaterial;
  private readonly blinkerMat: THREE.MeshStandardMaterial;
  private readonly clayMat: THREE.Material;
  private readonly dummy = new THREE.Object3D();
  private readonly carMat = new THREE.Matrix4();
  private readonly instMat = new THREE.Matrix4();

  private usePbr = true;
  private mirrorStencil = false;
  private contactShadowVisible = true;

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
    this.shadowMesh.count = 0;
    this.group.add(this.shadowMesh);

    const tlGeo = new THREE.BoxGeometry(0.24, 0.065, 0.03);
    this.tlMesh = new THREE.InstancedMesh(tlGeo, pbr.trafficTaillight, MAX_TRAFFIC * 2);
    this.tlMesh.frustumCulled = false;
    this.tlMesh.count = 0;

    this.brakeMesh = new THREE.InstancedMesh(tlGeo, this.brakeMat, MAX_TRAFFIC * 2);
    this.brakeMesh.frustumCulled = false;
    this.brakeMesh.count = 0;

    const blGeo = new THREE.BoxGeometry(0.14, 0.065, 0.035);
    this.blinkerMesh = new THREE.InstancedMesh(blGeo, this.blinkerMat, MAX_TRAFFIC);
    this.blinkerMesh.frustumCulled = false;
    this.blinkerMesh.count = 0;

    this.group.add(this.tlMesh, this.brakeMesh, this.blinkerMesh);

    this.mirrorOccMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pbr.mirrorOccluder, MAX_TRAFFIC);
    this.mirrorOccMesh.frustumCulled = false;
    this.mirrorOccMesh.renderOrder = 0;
    this.mirrorOccMesh.count = 0;

    this.mirrorTlMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.76, 0.36, 0.06),
      pbr.mirrorTrafficTaillight,
      MAX_TRAFFIC * 2,
    );
    this.mirrorTlMesh.frustumCulled = false;
    this.mirrorTlMesh.renderOrder = 1;
    this.mirrorTlMesh.count = 0;

    this.mirrorGroup.add(this.mirrorOccMesh, this.mirrorTlMesh);

    // Preload seluruh 10 model GLB dan bangun InstancedMesh per (modelId, primitif)
    for (const id of TRAFFIC_MODEL_IDS) {
      void loadCar(id).then((loaded) => {
        upgradeCarMaterials(loaded.root, false);
        loaded.root.updateMatrixWorld(true);
        const primitives: PrimitiveInstancer[] = [];
        loaded.root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const origMat = m.material;
          const activeMat = this.usePbr ? origMat : this.clayMat;
          const inst = new THREE.InstancedMesh(m.geometry, activeMat, MAX_TRAFFIC);
          inst.frustumCulled = false;
          inst.count = 0;
          const mats = Array.isArray(activeMat) ? activeMat : [activeMat];
          for (const mat of mats) this.setMeshStencil(mat, this.mirrorStencil);
          this.group.add(inst);
          primitives.push({
            mesh: inst,
            relMatrix: m.matrixWorld.clone(),
            origMaterial: origMat,
          });
        });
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

  setState(usePbr: boolean, mirrorStencil: boolean, contactShadowVisible: boolean): void {
    this.usePbr = usePbr;
    this.mirrorStencil = mirrorStencil;
    this.contactShadowVisible = contactShadowVisible;
    this.shadowMesh.visible = contactShadowVisible;
    this.tlMesh.visible = usePbr;
    this.brakeMesh.visible = usePbr;
    this.blinkerMesh.visible = usePbr;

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

  update(
    cars: readonly TrafficCar[],
    playerS: number,
    timeSec: number,
    spline?: RoadSpline,
  ): void {
    const blinkOn = Math.sin(timeSec * Math.PI * 3.0) > 0;

    for (const model of this.models.values()) model.count = 0;

    let shdCount = 0;
    let tlCount = 0;
    let brkCount = 0;
    let blCount = 0;
    let mOccCount = 0;
    let mTlCount = 0;

    for (let i = 0; i < cars.length && i < MAX_TRAFFIC; i++) {
      const c = cars[i];
      const relS = c.s - playerS;
      if (relS < -60 || relS > 480) continue;

      let wx = c.d;
      let wz = c.s;
      let wyaw = c.dir === 1 ? 0 : Math.PI;
      if (spline) {
        const sp = spline.sampleAt(Math.max(0, c.s));
        wx = sp.x + c.d * sp.nx;
        wz = sp.z + c.d * sp.nz;
        wyaw = sp.yaw + (c.dir === 1 ? 0 : Math.PI);
      }

      const model = this.models.get(c.modelId);
      if (model && model.count < MAX_TRAFFIC) {
        this.dummy.position.set(wx, 0, wz);
        this.dummy.rotation.set(0, wyaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.carMat.copy(this.dummy.matrix);
        const slotIdx = model.count++;
        for (const p of model.primitives) {
          this.instMat.multiplyMatrices(this.carMat, p.relMatrix);
          p.mesh.setMatrixAt(slotIdx, this.instMat);
        }
      }

      const [w, h, l] = MANIFEST[c.modelId].size;
      const sn = Math.sin(wyaw);
      const cs = Math.cos(wyaw);

      if (this.contactShadowVisible) {
        this.dummy.position.set(wx, 0.022, wz);
        this.dummy.rotation.set(0, wyaw, 0);
        this.dummy.scale.set(w, 1, l);
        this.dummy.updateMatrix();
        this.shadowMesh.setMatrixAt(shdCount++, this.dummy.matrix);
      }

      const tl = TAILLIGHT_OFFSETS[c.modelId];
      for (const side of [-1, 1]) {
        const lx = side * tl.x;
        const lz = tl.z;
        this.dummy.position.set(wx + lx * cs + lz * sn, tl.y, wz - lx * sn + lz * cs);
        this.dummy.rotation.set(0, wyaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        if (c.braking) {
          this.brakeMesh.setMatrixAt(brkCount++, this.dummy.matrix);
        } else {
          this.tlMesh.setMatrixAt(tlCount++, this.dummy.matrix);
        }

        // Cermin lampu belakang
        const mlz = tl.z - 0.04;
        this.dummy.position.set(wx + lx * cs + mlz * sn, -tl.y, wz - lx * sn + mlz * cs);
        this.dummy.scale.set(1, -1, 1);
        this.dummy.updateMatrix();
        this.mirrorTlMesh.setMatrixAt(mTlCount++, this.dummy.matrix);
      }

      // Sein berkedip
      if (c.blinker !== 0 && blinkOn) {
        const lx = c.blinker * (tl.x + 0.19);
        const lz = tl.z + 0.01;
        this.dummy.position.set(wx + lx * cs + lz * sn, tl.y, wz - lx * sn + lz * cs);
        this.dummy.rotation.set(0, wyaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.blinkerMesh.setMatrixAt(blCount++, this.dummy.matrix);
      }

      // Okluder bodi cermin
      this.dummy.position.set(wx + 0.2 * sn, -(h / 2), wz + 0.2 * cs);
      this.dummy.rotation.set(0, wyaw, 0);
      this.dummy.scale.set(w, -h, Math.max(0.5, l - 0.3));
      this.dummy.updateMatrix();
      this.mirrorOccMesh.setMatrixAt(mOccCount++, this.dummy.matrix);
    }

    for (const model of this.models.values()) {
      for (const p of model.primitives) {
        p.mesh.count = model.count;
        if (model.count > 0) p.mesh.instanceMatrix.needsUpdate = true;
      }
    }

    this.shadowMesh.count = shdCount;
    this.tlMesh.count = tlCount;
    this.brakeMesh.count = brkCount;
    this.blinkerMesh.count = blCount;
    this.mirrorOccMesh.count = mOccCount;
    this.mirrorTlMesh.count = mTlCount;

    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.tlMesh.instanceMatrix.needsUpdate = true;
    this.brakeMesh.instanceMatrix.needsUpdate = true;
    this.blinkerMesh.instanceMatrix.needsUpdate = true;
    this.mirrorOccMesh.instanceMatrix.needsUpdate = true;
    this.mirrorTlMesh.instanceMatrix.needsUpdate = true;
  }
}
