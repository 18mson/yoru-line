import * as THREE from 'three/webgpu';
import { loadCar, parseGlb, type LoadedCar } from '../assets/loader';
import { MANIFEST } from '../assets/manifest';
import type { CarState } from '../physics/car';
import { CockpitGaugeCluster } from '../render/cockpitGauge';
import { CONTACT_SHADOW_Y, createContactShadowMesh, createDynamicCastShadowMesh } from '../render/contactShadow';
import { smoothDynamicShadow, type DynamicShadowState } from '../render/dynamicShadowMath';
import { DEFAULT_BODY_ENV_INTENSITY, setPlayerBodyEnvIntensity, setPlayerDentUniforms, upgradeCarMaterials } from '../render/carMaterials';
import { playerHeadlightIntensity, setPlayerLampMask } from '../render/materialUniforms';
import type { Dent } from '../traffic/dentDamage';
import { LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT, lampWorks } from '../traffic/lampDamage';
import type { Slice31World } from '../render/slice31';
import { composeWheelPose } from '../render/wheelPose';
import { uiStore } from '../ui/store';
import { COCKPIT_EYE, type CockpitPose } from './cockpitCamera';
import { DriverRig } from './driverRig';
import { composeSteerWheelPose, steeringWheelAngle } from './steeringWheel';

export const PLAYER_HEADLIGHT_INTENSITY = 46;

export interface PlayerPoseInput {
  x: number;
  z: number;
  psi: number;
  roadY: number;
  dt: number;
  state: CarState;
}

/** Mobil pemain: grup model + roda, lampu utama/pantul, dan bayangan kontak/dinamis. */
export class PlayerRig {
  readonly car = new THREE.Group();
  readonly body = new THREE.Group();
  readonly head: THREE.SpotLight;
  readonly rearBounceL: THREE.PointLight;
  readonly rearBounceR: THREE.PointLight;
  private readonly contactShadow: THREE.Mesh;
  private readonly castShadow: THREE.Mesh;
  private dynShadowState: DynamicShadowState = { localX: 0, localZ: 0, scaleX: 1, scaleZ: 1, opacity: 0 };
  private model: LoadedCar | null = null;
  private readonly driver = new DriverRig();
  private readonly gauge = new CockpitGaugeCluster();
  private bodyEnvIntensity = DEFAULT_BODY_ENV_INTENSITY;
  private lampMask = 0;
  /** Transformasi balik ruang lokal mobil → ruang geometri mesh bodi (untuk penyok visual). */
  private dentMeshInverse: THREE.Matrix4 | null = null;
  private readonly dents: Dent[] = [];
  private readonly meshDents: Dent[] = [];
  private rearBounceBase = 0;
  private readonly wheelBase: THREE.Quaternion[] = [];
  private steerWheelBase: THREE.Quaternion | null = null;
  private readonly spin = [0, 0, 0, 0];
  private readonly cockpitEye = new THREE.Vector3(COCKPIT_EYE[0], COCKPIT_EYE[1], COCKPIT_EYE[2]);
  private readonly cockpitTmp = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly world: Slice31World) {
    // mobil: car (posisi, yaw) > body (pitch, roll) > model dari manifest
    this.car.rotation.order = 'YXZ';
    this.car.add(this.body);
    const [pw, , pl] = MANIFEST['car.player'].size;
    this.contactShadow = createContactShadowMesh(pw, pl);
    // Perkecil bayangan kontak statis agar hanya menutup kolong & tapak ban (~seukuran bodi),
    // sehingga tidak melebar keluar ke sisi terang dan bertumpuk dengan playerCastShadow.
    this.contactShadow.scale.set(0.76, 1, 0.78);
    this.castShadow = createDynamicCastShadowMesh(pw, pl);
    this.car.add(this.castShadow, this.contactShadow);
    scene.add(this.car);

    this.head = new THREE.SpotLight(0xfff2dc, PLAYER_HEADLIGHT_INTENSITY, 95, 0.34, 0.5, 1.3);
    this.head.position.set(0, 0.5, 1.72);
    this.head.target.position.set(0, -1.0, 16);
    this.rearBounceL = new THREE.PointLight(0xff1a0a, 0.5, 3.5, 2.0);
    this.rearBounceL.position.set(-0.60, 0.62, -1.90);
    this.rearBounceR = new THREE.PointLight(0xff1a0a, 0.5, 3.5, 2.0);
    this.rearBounceR.position.set(0.60, 0.62, -1.90);
    playerHeadlightIntensity.value = 1;
    this.car.add(this.head, this.head.target, this.rearBounceL, this.rearBounceR);
  }

  private setModel(m: LoadedCar): void {
    this.driver.detach();
    this.gauge.detach();
    if (this.model) this.body.remove(this.model.root);
    this.model = m;
    upgradeCarMaterials(m.root, true, this.world.taillightIntensity, this.bodyEnvIntensity, this.world.brakeLightIntensity);
    m.root.updateMatrixWorld(true);
    this.dentMeshInverse = null;
    m.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || this.dentMeshInverse) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat?.userData?.playerDentBody === true) {
        this.dentMeshInverse = mesh.matrixWorld.clone().invert();
      }
    });
    this.body.add(m.root);
    // Pengemudi & kluster instrumen 3D hanya cocok dengan interior car_player.glb (bukan placeholder/unggahan lain).
    if (m.id === 'car.player' && m.source === 'glb') {
      this.driver.attach(m.model, m.steerWheel);
      this.gauge.attach(m.model);
    }
    this.world.setMaterialsEnabled(true, m.root);
    this.wheelBase.length = 0;
    m.wheels.forEach((w) => this.wheelBase.push(w.quaternion.clone()));
    this.steerWheelBase = m.steerWheel ? m.steerWheel.quaternion.clone() : null;
    this.applyDentUniforms();
    uiStore.getState().setAssetInfo(m.message);
  }

  /** Fase 6.6: terapkan penyok bodi (ruang lokal mobil, +X kiri, +Z depan). */
  setDents(dents: readonly Dent[]): void {
    this.dents.length = 0;
    for (const d of dents) this.dents.push({ ...d });
    this.applyDentUniforms();
  }

  private applyDentUniforms(): void {
    this.meshDents.length = 0;
    const inv = this.dentMeshInverse;
    const invScale = inv ? inv.getMaxScaleOnAxis() : 1;
    const p = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const d of this.dents) {
      if (!inv) {
        this.meshDents.push({ ...d });
        continue;
      }
      p.set(d.x, d.y, d.z).applyMatrix4(inv);
      dir.set(d.nx, d.ny, d.nz).transformDirection(inv);
      this.meshDents.push({
        x: p.x,
        y: p.y,
        z: p.z,
        nx: dir.x,
        ny: dir.y,
        nz: dir.z,
        radius: d.radius * invScale,
        depth: d.depth * invScale,
      });
    }
    setPlayerDentUniforms(this.meshDents);
  }

  async loadInitialModel(): Promise<void> {
    const [car] = await Promise.all([loadCar('car.player'), this.driver.load()]);
    this.setModel(car);
  }

  async loadModelFile(file: File): Promise<void> {
    try {
      this.setModel(await parseGlb('car.player', await file.arrayBuffer()));
    } catch {
      uiStore.getState().setAssetInfo('Model gagal dibaca. Ekspor ulang sebagai GLB tanpa kompresi.');
    }
  }

  applyPose(input: PlayerPoseInput): void {
    const { x, z, psi, roadY, dt, state } = input;
    const carProj = this.world.projectSpline(x, z);
    const carSample = carProj ? carProj.sample : null;
    const slopeAlong = carSample ? carSample.slope * Math.cos(psi - carSample.yaw) : 0;
    this.car.position.set(x, roadY, z);
    this.car.rotation.set(-Math.atan(slopeAlong), psi, 0);
    this.body.rotation.set(-state.pitch * 0.004, 0, state.roll * 0.005);
    let wheelAngle = 0;
    if (this.model) {
      this.model.wheels.forEach((w, i) => {
        this.spin[i] += state.w[i] * dt;
        const b = this.wheelBase[i];
        // steer (Y) * camber asli (Z) * spin (X lokal): putar di poros roda, bukan sumbu X bodi.
        const q = composeWheelPose(i < 2 ? state.steer : 0, [b.x, b.y, b.z, b.w], this.spin[i]);
        w.quaternion.set(q[0], q[1], q[2], q[3]);
      });
      const steerWheel = this.model.steerWheel;
      if (steerWheel && this.steerWheelBase) {
        const b = this.steerWheelBase;
        wheelAngle = steeringWheelAngle(state.steer);
        const q = composeSteerWheelPose([b.x, b.y, b.z, b.w], wheelAngle);
        steerWheel.quaternion.set(q[0], q[1], q[2], q[3]);
      }
    }
    this.driver.update(dt, wheelAngle);
  }

  /** Sembunyikan kepala+helm pengemudi (untuk kamera POV kokpit). */
  setDriverHeadVisible(visible: boolean): void {
    this.driver.setHeadVisible(visible);
  }

  /** Kedipkan peringatan merah pada panel instrumen 3D saat turun gigi ditolak di redline. */
  flashShiftReject(): void {
    this.gauge.flashShiftReject();
  }

  /** Perbarui speedometer & takometer 3D di dashboard (hanya menggambar ulang saat kokpit aktif). */
  updateCockpitGauge(
    dt: number,
    speedKmh: number,
    rpm: number,
    gear: number,
    auto: boolean,
    cockpitActive: boolean,
  ): void {
    this.gauge.update(dt, speedKmh, rpm, gear, auto, cockpitActive);
  }

  /** Isi pose kamera POV kokpit di dunia dari node model mobil (koordinat lokal = glb-world). */
  getCockpitPose(out: CockpitPose): void {
    const anchor = this.model?.model ?? this.body;
    anchor.updateWorldMatrix(true, false);
    const m = anchor.matrixWorld;
    this.cockpitTmp.copy(this.cockpitEye).applyMatrix4(m);
    out.x = this.cockpitTmp.x;
    out.y = this.cockpitTmp.y;
    out.z = this.cockpitTmp.z;
    this.cockpitTmp.set(0, 0, 1).transformDirection(m).normalize();
    out.fx = this.cockpitTmp.x;
    out.fy = this.cockpitTmp.y;
    out.fz = this.cockpitTmp.z;
    this.cockpitTmp.set(0, 1, 0).transformDirection(m).normalize();
    out.ux = this.cockpitTmp.x;
    out.uy = this.cockpitTmp.y;
    out.uz = this.cockpitTmp.z;
  }

  updateDynamicShadow(
    dt: number,
    x: number,
    roadY: number,
    z: number,
    psi: number,
  ): void {
    const target = this.world.getDynamicShadowTarget(x, roadY, z, psi, true, true);
    this.dynShadowState = smoothDynamicShadow(this.dynShadowState, target, dt);
    this.castShadow.position.set(
      this.dynShadowState.localX,
      CONTACT_SHADOW_Y - 0.002,
      this.dynShadowState.localZ,
    );
    this.castShadow.scale.set(this.dynShadowState.scaleX, 1, this.dynShadowState.scaleZ);
    (this.castShadow.material as THREE.MeshBasicMaterial).opacity = this.dynShadowState.opacity;
    this.castShadow.visible = this.dynShadowState.opacity > 0.005;
  }

  /** Fase 6.6: matikan lampu per sudut yang pecah (bitmask sama dengan lampDamage.ts). */
  setLampBroken(mask: number): void {
    this.lampMask = mask;
    setPlayerLampMask(mask);
    this.applyLampState();
  }

  private applyLampState(): void {
    const front = (lampWorks(this.lampMask, LAMP_FRONT_LEFT) ? 1 : 0)
      + (lampWorks(this.lampMask, LAMP_FRONT_RIGHT) ? 1 : 0);
    this.head.intensity = PLAYER_HEADLIGHT_INTENSITY * (front / 2);
    // rearBounceL berada di x = -0.60 (sisi kanan lokal), rearBounceR di +0.60 (kiri).
    this.rearBounceL.intensity = this.rearBounceBase * (lampWorks(this.lampMask, LAMP_REAR_RIGHT) ? 1 : 0);
    this.rearBounceR.intensity = this.rearBounceBase * (lampWorks(this.lampMask, LAMP_REAR_LEFT) ? 1 : 0);
  }

  setBodyEnvIntensity(value: number): void {
    this.bodyEnvIntensity = value;
    if (this.model) setPlayerBodyEnvIntensity(this.model.root, value);
  }

  setRearBounceIntensity(intensity: number): void {
    this.rearBounceBase = intensity;
    this.applyLampState();
  }
}
