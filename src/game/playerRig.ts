import * as THREE from 'three/webgpu';
import { loadCar, parseGlb, type LoadedCar } from '../assets/loader';
import { MANIFEST } from '../assets/manifest';
import type { CarState } from '../physics/car';
import { CONTACT_SHADOW_Y, createContactShadowMesh, createDynamicCastShadowMesh } from '../render/contactShadow';
import { smoothDynamicShadow, type DynamicShadowState } from '../render/dynamicShadowMath';
import { DEFAULT_BODY_ENV_INTENSITY, setPlayerBodyEnvIntensity, upgradeCarMaterials } from '../render/carMaterials';
import { playerHeadlightIntensity, setPlayerLampMask } from '../render/materialUniforms';
import { LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT, lampWorks } from '../traffic/lampDamage';
import { applyClayOverride, type Slice31World } from '../render/slice31';
import { composeWheelPose } from '../render/wheelPose';
import { uiStore } from '../ui/store';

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
  private bodyEnvIntensity = DEFAULT_BODY_ENV_INTENSITY;
  private lightsOn = true;
  private lampMask = 0;
  private rearBounceBase = 0;
  private readonly wheelBase: THREE.Quaternion[] = [];
  private readonly spin = [0, 0, 0, 0];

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

    const initialLighting = uiStore.getState().layer34Lighting;
    this.lightsOn = initialLighting;
    this.head = new THREE.SpotLight(0xfff2dc, initialLighting ? PLAYER_HEADLIGHT_INTENSITY : 0, 95, 0.34, 0.5, 1.3);
    this.head.position.set(0, 0.5, 1.72);
    this.head.target.position.set(0, -1.25, 14);
    this.rearBounceL = new THREE.PointLight(0xff1a0a, initialLighting ? 0.5 : 0, 3.5, 2.0);
    this.rearBounceL.position.set(-0.60, 0.62, -1.90);
    this.rearBounceR = new THREE.PointLight(0xff1a0a, initialLighting ? 0.5 : 0, 3.5, 2.0);
    this.rearBounceR.position.set(0.60, 0.62, -1.90);
    playerHeadlightIntensity.value = initialLighting ? 1 : 0;
    this.car.add(this.head, this.head.target, this.rearBounceL, this.rearBounceR);
  }

  private setModel(m: LoadedCar): void {
    if (this.model) this.body.remove(this.model.root);
    this.model = m;
    upgradeCarMaterials(m.root, true, this.world.taillightIntensity, this.bodyEnvIntensity, this.world.brakeLightIntensity);
    applyClayOverride(m.root, !uiStore.getState().layer33Materials);
    this.body.add(m.root);
    this.world.setMaterialsEnabled(uiStore.getState().layer33Materials, m.root);
    this.wheelBase.length = 0;
    m.wheels.forEach((w) => this.wheelBase.push(w.quaternion.clone()));
    uiStore.getState().setAssetInfo(m.message);
  }

  async loadInitialModel(): Promise<void> {
    this.setModel(await loadCar('car.player'));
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
    if (this.model) {
      this.model.wheels.forEach((w, i) => {
        this.spin[i] += state.w[i] * dt;
        const b = this.wheelBase[i];
        // steer (Y) * camber asli (Z) * spin (X lokal): putar di poros roda, bukan sumbu X bodi.
        const q = composeWheelPose(i < 2 ? state.steer : 0, [b.x, b.y, b.z, b.w], this.spin[i]);
        w.quaternion.set(q[0], q[1], q[2], q[3]);
      });
    }
  }

  updateDynamicShadow(
    dt: number,
    x: number,
    roadY: number,
    z: number,
    psi: number,
    trafficHeadlightsOn: boolean,
    lightingEnabled: boolean,
    contactShadowVisible: boolean,
  ): void {
    const target = this.world.getDynamicShadowTarget(x, roadY, z, psi, trafficHeadlightsOn, lightingEnabled);
    this.dynShadowState = smoothDynamicShadow(this.dynShadowState, target, dt);
    this.castShadow.position.set(
      this.dynShadowState.localX,
      CONTACT_SHADOW_Y - 0.002,
      this.dynShadowState.localZ,
    );
    this.castShadow.scale.set(this.dynShadowState.scaleX, 1, this.dynShadowState.scaleZ);
    (this.castShadow.material as THREE.MeshBasicMaterial).opacity = this.dynShadowState.opacity;
    this.castShadow.visible = contactShadowVisible && this.dynShadowState.opacity > 0.005;
  }

  setContactShadowEnabled(visible: boolean): void {
    this.contactShadow.visible = visible;
    this.castShadow.visible = visible && this.dynShadowState.opacity > 0.005;
    this.world.setContactShadowVisible(visible);
  }

  setLightingEnabled(enabled: boolean): void {
    this.lightsOn = enabled;
    playerHeadlightIntensity.value = enabled ? 1 : 0;
    this.applyLampState();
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
    this.head.intensity = this.lightsOn ? PLAYER_HEADLIGHT_INTENSITY * (front / 2) : 0;
    // rearBounceL berada di x = -0.60 (sisi kanan lokal), rearBounceR di +0.60 (kiri).
    this.rearBounceL.intensity = this.rearBounceBase * (lampWorks(this.lampMask, LAMP_REAR_RIGHT) ? 1 : 0);
    this.rearBounceR.intensity = this.rearBounceBase * (lampWorks(this.lampMask, LAMP_REAR_LEFT) ? 1 : 0);
  }

  setMaterialsEnabled(usePbr: boolean): void {
    this.world.setMaterialsEnabled(usePbr, this.model?.root);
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
