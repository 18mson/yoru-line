import * as THREE from 'three/webgpu';
import {
  clamp, float, min, mix, positionGeometry, smoothstep, step, texture, uniform, vec2, vec3,
} from 'three/tsl';

export const REAR_MIRROR_WIDTH = 1024;
export const REAR_MIRROR_HEIGHT = 512;
export const REAR_MIRROR_FOV_DEG = 40;
export const REAR_MIRROR_ASPECT = REAR_MIRROR_WIDTH / REAR_MIRROR_HEIGHT;

const TAN_HALF_Y = Math.tan((REAR_MIRROR_FOV_DEG * Math.PI) / 360);
const TAN_HALF_X = TAN_HALF_Y * REAR_MIRROR_ASPECT;

/** Posisi kamera belakang di ruang lokal mobil (setinggi spion, di belakang bodi, bebas pilar/wing). */
export const REAR_MIRROR_LOCAL_POS: readonly [number, number, number] = [0, 1.02, -1.72];

export type MirrorSide = 'left' | 'right' | 'center';

/**
 * Kotak bidang kaca tiap spion di ruang geometri `car_player.glb` (+X kiri, +Y atas, +Z depan)
 * beserta sudut pandang yang dipantulkan ke layar cermin. Azimut positif = ke kiri belakang,
 * elevasi positif = ke bawah horizon (derajat).
 */
export interface MirrorFace {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  azimuthMinDeg: number;
  azimuthMaxDeg: number;
  elevationMinDeg: number;
  elevationMaxDeg: number;
}

export const MIRROR_FACES: Record<MirrorSide, MirrorFace> = {
  left: {
    xMin: 0.8210, xMax: 0.9736, yMin: 0.6933, yMax: 0.8053,
    azimuthMinDeg: 6, azimuthMaxDeg: 26,
    elevationMinDeg: -4, elevationMaxDeg: 11,
  },
  right: {
    xMin: -0.9536, xMax: -0.8166, yMin: 0.6929, yMax: 0.8050,
    azimuthMinDeg: -26, azimuthMaxDeg: -6,
    elevationMinDeg: -4, elevationMaxDeg: 11,
  },
  center: {
    xMin: -0.0977, xMax: 0.1220, yMin: 0.9151, yMax: 0.9695,
    azimuthMinDeg: -18, azimuthMaxDeg: 18,
    elevationMinDeg: -3, elevationMaxDeg: 6,
  },
};

export interface MirrorUvBounds {
  uMin: number;
  uMax: number;
  vTop: number;
  vBottom: number;
}

/** Proyeksikan arah pandang (azimut kiri, elevasi ke bawah) ke UV tekstur kamera belakang. */
export function rearProjectionUv(azimuthDeg: number, elevationDownDeg: number): [number, number] {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDownDeg * Math.PI) / 180;
  const u = 0.5 + 0.5 * (Math.tan(az) / TAN_HALF_X);
  const v = 0.5 + 0.5 * (Math.tan(el) / TAN_HALF_Y);
  return [u, v];
}

export function mirrorUvBounds(face: MirrorFace): MirrorUvBounds {
  return {
    uMin: rearProjectionUv(face.azimuthMinDeg, 0)[0],
    uMax: rearProjectionUv(face.azimuthMaxDeg, 0)[0],
    vTop: rearProjectionUv(0, face.elevationMinDeg)[1],
    vBottom: rearProjectionUv(0, face.elevationMaxDeg)[1],
  };
}

/** Petakan titik kaca spion (ruang lokal GLB) ke UV tekstur belakang; murni untuk unit test. */
export function mirrorRearUv(side: MirrorSide, x: number, y: number): [number, number] {
  const face = MIRROR_FACES[side];
  const b = mirrorUvBounds(face);
  const tx = Math.min(1, Math.max(0, (x - face.xMin) / (face.xMax - face.xMin)));
  const ty = Math.min(1, Math.max(0, (face.yMax - y) / (face.yMax - face.yMin)));
  return [
    b.uMin + (b.uMax - b.uMin) * tx,
    b.vTop + (b.vBottom - b.vTop) * ty,
  ];
}

let sharedRearTarget: THREE.RenderTarget | null = null;

function getRearMirrorTarget(): THREE.RenderTarget {
  if (!sharedRearTarget) {
    sharedRearTarget = new THREE.RenderTarget(REAR_MIRROR_WIDTH, REAR_MIRROR_HEIGHT, {
      type: THREE.HalfFloatType,
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    sharedRearTarget.texture.generateMipmaps = false;
  }
  return sharedRearTarget;
}

/** 1 saat kamera POV kokpit aktif, 0 di kamera luar/menu. */
export const cockpitMirrorActive = uniform(0.0);

function mirrorUvNode(face: MirrorFace): THREE.Node<'vec2'> {
  const b = mirrorUvBounds(face);
  const tx = clamp(positionGeometry.x.sub(face.xMin).div(face.xMax - face.xMin), 0.0, 1.0);
  const ty = clamp(float(face.yMax).sub(positionGeometry.y).div(face.yMax - face.yMin), 0.0, 1.0);
  return vec2(
    mix(float(b.uMin), float(b.uMax), tx),
    mix(float(b.vTop), float(b.vBottom), ty),
  );
}

/** Warna bingkai bezel & kilau kaca cermin tengah saat malam (linear HDR). */
const CENTER_FRAME_COLOR = vec3(0.22, 0.235, 0.26);
const CENTER_FRAME_HIGHLIGHT = vec3(0.55, 0.58, 0.64);
const CENTER_GLASS_AMBIENT = vec3(0.012, 0.016, 0.026);
const CENTER_FRAME_METERS = 0.0038;

/** Node warna pantulan HDR kamera belakang untuk material `Mirror` mobil pemain. */
export function createCockpitMirrorEmissiveNode(): THREE.Node<'vec3'> {
  const rt = getRearMirrorTarget();
  const uvLeft = mirrorUvNode(MIRROR_FACES.left);
  const uvRight = mirrorUvNode(MIRROR_FACES.right);
  const uvCenter = mirrorUvNode(MIRROR_FACES.center);
  const isLeft = step(0.5, positionGeometry.x);
  const isRight = step(0.5, positionGeometry.x.negate());
  const uvSide = uvCenter.mul(float(1).sub(isRight)).add(uvRight.mul(isRight));
  const uvMirror = uvSide.mul(float(1).sub(isLeft)).add(uvLeft.mul(isLeft));
  // Sedikit tint anti-silau kebiruan khas cermin kabin malam hari.
  const sampled = texture(rt.texture, uvMirror).rgb.mul(vec3(0.90, 0.94, 1.0));

  // Cermin tengah saja: beri bezel logam + kilau kaca tipis supaya bentuk persegi panjangnya
  // tetap terbaca utuh di malam hari (langit gelap tidak lagi menyatu dengan latar belakang).
  const cf = MIRROR_FACES.center;
  const isCenter = float(1).sub(isLeft).mul(float(1).sub(isRight));
  const edgeX = min(positionGeometry.x.sub(cf.xMin), float(cf.xMax).sub(positionGeometry.x));
  const edgeY = min(positionGeometry.y.sub(cf.yMin), float(cf.yMax).sub(positionGeometry.y));
  const edgeMm = min(edgeX, edgeY);
  const glassMask = smoothstep(CENTER_FRAME_METERS * 0.72, CENTER_FRAME_METERS, edgeMm);
  const tyCenter = clamp(float(cf.yMax).sub(positionGeometry.y).div(cf.yMax - cf.yMin), 0.0, 1.0);
  const frameColor = mix(CENTER_FRAME_HIGHLIGHT, CENTER_FRAME_COLOR, tyCenter);
  const centerColor = mix(frameColor, sampled.add(CENTER_GLASS_AMBIENT), glassMask);
  const color = mix(sampled, centerColor, isCenter);
  return color.mul(cockpitMirrorActive);
}

/**
 * Sistem render satu pass kamera belakang ringan (1024×512) yang dipakai bersama
 * oleh spion kiri, spion kanan, dan cermin tengah saat mode kokpit aktif.
 */
export class CockpitMirrorRenderer {
  private readonly rearCam = new THREE.PerspectiveCamera(
    REAR_MIRROR_FOV_DEG,
    REAR_MIRROR_ASPECT,
    0.25,
    360,
  );
  private readonly localPos = new THREE.Vector3(
    REAR_MIRROR_LOCAL_POS[0],
    REAR_MIRROR_LOCAL_POS[1],
    REAR_MIRROR_LOCAL_POS[2],
  );
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  setActive(active: boolean): void {
    cockpitMirrorActive.value = active ? 1 : 0;
  }

  /** Render pandangan belakang ke RenderTarget bersama; dipanggil hanya bila kokpit aktif. */
  render(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    carBody: THREE.Object3D,
  ): void {
    const rt = getRearMirrorTarget();
    carBody.updateWorldMatrix(true, false);
    const m = carBody.matrixWorld;

    this.tmpPos.copy(this.localPos).applyMatrix4(m);
    this.tmpFwd.set(0, 0, -1).transformDirection(m).normalize();
    this.tmpUp.set(0, 1, 0).transformDirection(m).normalize();

    this.rearCam.position.copy(this.tmpPos);
    this.rearCam.up.copy(this.tmpUp);
    this.tmpLook.copy(this.tmpPos).addScaledVector(this.tmpFwd, 20);
    this.rearCam.lookAt(this.tmpLook);
    this.rearCam.updateMatrixWorld(true);

    cockpitMirrorActive.value = 1;

    const prevBodyVis = carBody.visible;
    const prevTarget = renderer.getRenderTarget();
    const prevTone = renderer.toneMapping;
    carBody.visible = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt);
    renderer.render(scene, this.rearCam);
    renderer.setRenderTarget(prevTarget);
    renderer.toneMapping = prevTone;
    carBody.visible = prevBodyVis;
  }
}
