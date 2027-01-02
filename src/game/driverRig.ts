import * as THREE from 'three/webgpu';
import { loadDriver, type LoadedDriver } from '../assets/loader';
import { DRIVER } from '../assets/manifest';
import { solveArmIk, type ArmIkResult } from './armIk';
import {
  shoulderFollowYaw, STEER_GRIP_CENTER_CM, STEER_GRIPS, type GripSide,
} from './steeringWheel';

/** Arah dorong siku di ruang model mobil (+X kiri, +Y atas, +Z depan). */
const ARM_POLE_LOCAL: Record<GripSide, readonly [number, number, number]> = {
  Left: [0.45, -1, -0.25],
  Right: [-0.45, -1, -0.25],
};

interface ArmChain {
  side: GripSide;
  shoulder: THREE.Object3D | null;
  arm: THREE.Object3D;
  foreArm: THREE.Object3D;
  hand: THREE.Object3D;
  /** Anchor rim di ruang lokal node steer_wheel. */
  anchor: THREE.Vector3;
  /** Orientasi Hand di ruang lokal node steer_wheel. */
  gripQuat: THREE.Quaternion;
  poleLocal: THREE.Vector3;
  ikShoulder: [number, number, number];
  ikElbow: [number, number, number];
  ikWrist: [number, number, number];
  ikTarget: [number, number, number];
  ikPole: [number, number, number];
  ikOut: ArmIkResult;
}

/**
 * Pengemudi berhelm di mobil pemain. GLB sudah dalam meter dengan origin di Hips (t=0);
 * postur bersandar, tangan di rim setir, dan kaki di footwell dipanggang ke klip
 * Driving terhadap interior car_player.glb. Saat runtime, lengan atas/bawah/tangan
 * di-override IK ke anchor rim yang ikut berputar bersama node steer_wheel.
 */
export class DriverRig {
  private loaded: LoadedDriver | null = null;
  private loading: Promise<void> | null = null;
  private holder: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private head: THREE.Object3D | null = null;
  private headVisible = true;
  private steerWheel: THREE.Object3D | null = null;
  private chains: ArmChain[] = [];

  private readonly gripCenter = new THREE.Vector3(
    STEER_GRIP_CENTER_CM[0],
    STEER_GRIP_CENTER_CM[1],
    STEER_GRIP_CENTER_CM[2],
  );
  private readonly tmpWheelQ = new THREE.Quaternion();
  private readonly tmpFrameQ = new THREE.Quaternion();
  private readonly tmpHandQ = new THREE.Quaternion();
  private readonly tmpOldQ = new THREE.Quaternion();
  private readonly tmpDeltaQ = new THREE.Quaternion();
  private readonly tmpParentQ = new THREE.Quaternion();
  private readonly tmpAnchor = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpPoint = new THREE.Vector3();
  private readonly tmpUpAxis = new THREE.Vector3();
  private readonly tmpShoulderQ = new THREE.Quaternion();

  /** Muat GLB sekali; kegagalan dicatat dan tidak menghentikan game (tanpa pengemudi). */
  load(): Promise<void> {
    if (!this.loading) {
      this.loading = loadDriver()
        .then((data) => {
          this.loaded = data;
        })
        .catch((err) => {
          console.warn(`Pengemudi gagal dimuat (${DRIVER.url}):`, err);
        });
    }
    return this.loading;
  }

  /** Pasang ke node gltf.scene mobil agar koordinat lokal = ruang glb-world car_player. */
  attach(carModel: THREE.Object3D, steerWheel: THREE.Object3D | null = null): void {
    this.detach();
    const data = this.loaded;
    if (!data) return;
    const holder = new THREE.Group();
    holder.name = 'driver_holder';
    holder.position.set(DRIVER.offset[0], DRIVER.offset[1], DRIVER.offset[2]);
    holder.scale.setScalar(DRIVER.scale);
    holder.add(data.root);
    carModel.add(holder);
    this.holder = holder;
    this.head = data.root.getObjectByName(DRIVER.headNode) ?? null;
    const mixer = new THREE.AnimationMixer(data.root);
    const clip = data.clips.find((c) => c.name === DRIVER.clip) ?? data.clips[0];
    if (clip) {
      mixer.clipAction(clip).play();
      mixer.setTime(0);
    }
    this.mixer = mixer;
    this.steerWheel = steerWheel;
    this.chains = [];
    if (steerWheel) {
      for (const side of ['Left', 'Right'] as const) {
        const shoulder = data.root.getObjectByName(`${side}Shoulder`) ?? null;
        const arm = data.root.getObjectByName(`${side}Arm`);
        const foreArm = data.root.getObjectByName(`${side}ForeArm`);
        const hand = data.root.getObjectByName(`${side}Hand`);
        if (!arm || !foreArm || !hand) continue;
        const grip = STEER_GRIPS[side];
        const pole = ARM_POLE_LOCAL[side];
        this.chains.push({
          side,
          shoulder,
          arm,
          foreArm,
          hand,
          anchor: new THREE.Vector3(grip.anchor[0], grip.anchor[1], grip.anchor[2]),
          gripQuat: new THREE.Quaternion(grip.quat[0], grip.quat[1], grip.quat[2], grip.quat[3]),
          poleLocal: new THREE.Vector3(pole[0], pole[1], pole[2]),
          ikShoulder: [0, 0, 0],
          ikElbow: [0, 0, 0],
          ikWrist: [0, 0, 0],
          ikTarget: [0, 0, 0],
          ikPole: [0, 0, 0],
          ikOut: {
            armDelta: [0, 0, 0, 1],
            foreDelta: [0, 0, 0, 1],
            elbow: [0, 0, 0],
            wrist: [0, 0, 0],
            target: [0, 0, 0],
            reachable: false,
          },
        });
      }
    }
    this.applyHeadVisibility();
  }

  detach(): void {
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.holder?.removeFromParent();
    this.holder = null;
    this.head = null;
    this.steerWheel = null;
    this.chains = [];
  }

  /** Majukan animasi lalu tempelkan lengan + tangan ke rim setir yang sedang berputar. */
  update(dt: number, wheelAngle = 0): void {
    if (dt > 0) this.mixer?.update(dt);
    if (this.steerWheel && this.chains.length > 0 && this.holder) this.applyArmIk(wheelAngle);
  }

  private applyArmIk(wheelAngle: number): void {
    const steer = this.steerWheel!;
    const holder = this.holder!;
    steer.updateWorldMatrix(true, false);
    const wheelQ = steer.getWorldQuaternion(this.tmpWheelQ);
    const frameQ = holder.getWorldQuaternion(this.tmpFrameQ);
    this.tmpUpAxis.set(0, 1, 0).applyQuaternion(frameQ).normalize();
    for (const c of this.chains) {
      if (c.shoulder) {
        const yaw = shoulderFollowYaw(wheelAngle, c.side);
        if (Math.abs(yaw) > 1e-5) {
          this.tmpShoulderQ.setFromAxisAngle(this.tmpUpAxis, yaw);
          c.shoulder.getWorldQuaternion(this.tmpOldQ);
          this.tmpOldQ.premultiply(this.tmpShoulderQ);
          this.setBoneWorldQuat(c.shoulder, this.tmpOldQ);
        }
      }
      // Titik genggam di dunia mengikuti node setir; pergelangan = anchor − pusat genggam Hand.
      this.tmpAnchor.copy(c.anchor).applyMatrix4(steer.matrixWorld);
      this.tmpHandQ.copy(wheelQ).multiply(c.gripQuat);
      c.hand.getWorldScale(this.tmpScale);
      this.tmpOffset
        .copy(this.gripCenter)
        .multiplyScalar(this.tmpScale.x)
        .applyQuaternion(this.tmpHandQ);
      c.ikTarget[0] = this.tmpAnchor.x - this.tmpOffset.x;
      c.ikTarget[1] = this.tmpAnchor.y - this.tmpOffset.y;
      c.ikTarget[2] = this.tmpAnchor.z - this.tmpOffset.z;

      c.arm.getWorldPosition(this.tmpPoint);
      c.ikShoulder[0] = this.tmpPoint.x;
      c.ikShoulder[1] = this.tmpPoint.y;
      c.ikShoulder[2] = this.tmpPoint.z;
      c.foreArm.getWorldPosition(this.tmpPoint);
      c.ikElbow[0] = this.tmpPoint.x;
      c.ikElbow[1] = this.tmpPoint.y;
      c.ikElbow[2] = this.tmpPoint.z;
      c.hand.getWorldPosition(this.tmpPoint);
      c.ikWrist[0] = this.tmpPoint.x;
      c.ikWrist[1] = this.tmpPoint.y;
      c.ikWrist[2] = this.tmpPoint.z;

      this.tmpOffset.copy(c.poleLocal).applyQuaternion(frameQ);
      c.ikPole[0] = this.tmpOffset.x;
      c.ikPole[1] = this.tmpOffset.y;
      c.ikPole[2] = this.tmpOffset.z;

      const sol = solveArmIk(c.ikShoulder, c.ikElbow, c.ikWrist, c.ikTarget, c.ikPole, c.ikOut);
      this.rotateBoneWorld(c.arm, sol.armDelta);
      this.rotateBoneWorld(c.foreArm, sol.foreDelta);
      this.setBoneWorldQuat(c.hand, this.tmpHandQ);
    }
  }

  /** Kalikan quaternion dunia bone di kiri dengan delta (rotasi ruang dunia). */
  private rotateBoneWorld(bone: THREE.Object3D, delta: readonly number[]): void {
    bone.getWorldQuaternion(this.tmpOldQ);
    this.tmpDeltaQ.set(delta[0], delta[1], delta[2], delta[3]);
    this.tmpOldQ.premultiply(this.tmpDeltaQ);
    this.setBoneWorldQuat(bone, this.tmpOldQ);
  }

  private setBoneWorldQuat(bone: THREE.Object3D, worldQ: THREE.Quaternion): void {
    bone.parent!.getWorldQuaternion(this.tmpParentQ);
    this.tmpParentQ.invert();
    bone.quaternion.copy(this.tmpParentQ).multiply(worldQ).normalize();
    bone.updateMatrixWorld(true);
  }

  /** Kepala+helm (driver_head) bisa disembunyikan untuk kamera POV kokpit. */
  setHeadVisible(visible: boolean): void {
    this.headVisible = visible;
    this.applyHeadVisibility();
  }

  private applyHeadVisibility(): void {
    if (this.head) this.head.visible = this.headVisible;
  }
}
