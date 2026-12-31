import type * as THREE from 'three/webgpu';
import type { SplineProjection } from '../road/spline';
import { OUTER_BARRIER_X } from '../road/slice500';
import { SIDE_CAM_HEIGHT, sideCamOffset, smoothSideBlend } from './sideCamera';

export interface CameraState {
  cameraMode: 0 | 1;
  cameraShake: boolean;
  expCamStreak: boolean;
  expCamDist: number;
  expCamHeight: number;
  expCamFov: number;
}

export interface CameraFrameInput {
  x: number;
  z: number;
  psi: number;
  roadY: number;
  speedMs: number;
  dt: number;
  timeSec: number;
  sideInput: number;
  state: CameraState;
  /** Getaran & tendangan FOV dari CollisionFeedback (sebelumnya dikali toggle cameraShake). */
  feedbackShake: number;
  feedbackFovKick: number;
  projectSpline: (x: number, z: number) => SplineProjection | null;
}

export interface CameraFrameResult {
  camX: number;
  camZ: number;
  collisionShake: number;
  expOn: boolean;
}

/** Kamera chase/eksperimental/samping + getaran halus berbasis waktu. */
export class CameraRig {
  private look = 0;
  private sideBlend = 0;

  /** Bekukan arah pandang saat ganti jalan/reset (sudah menjadi perilaku lama). */
  resetLook(): void {
    this.look = 0;
  }

  update(cam: THREE.PerspectiveCamera, frame: CameraFrameInput, out: CameraFrameResult): CameraFrameResult {
    const { x, z, psi, roadY, speedMs, dt, timeSec: t, state, projectSpline } = frame;
    const camMode = state.cameraMode;
    const speed = speedMs;
    const sh = state.cameraShake ? Math.max(0, speed - 30) * 0.0004 : 0;
    const collisionShake = state.cameraShake ? frame.feedbackShake : 0;
    // Noise halus berbasis waktu (bukan acak per frame) agar getaran tidak memicu crawl texel refleksi.
    const shakeX = (Math.sin(t * 7.3) + Math.sin(t * 13.7 + 1.3) + Math.sin(t * 23.1 + 4.1)) / 3;
    const shakeY = (Math.sin(t * 9.1 + 2.2) + Math.sin(t * 17.3 + 0.7) + Math.sin(t * 27.9 + 5.0)) / 3;
    const shakeZ = (Math.sin(t * 8.7 + 0.6) + Math.sin(t * 15.9 + 2.8) + Math.sin(t * 25.3 + 3.7)) / 3;
    const deltaPsi = Math.atan2(Math.sin(psi - this.look), Math.cos(psi - this.look));
    // Bekukan arah kamera saat berhenti: jitter mikro pose pemain saat idle tidak boleh
    // menggeser pandang; fitur jauh subpiksel (kepala lampu) akan berkedip karenanya.
    if (speed > 0.3) this.look += deltaPsi * Math.min(1, dt * 7);
    this.sideBlend = smoothSideBlend(this.sideBlend, frame.sideInput, dt);
    const expOn = state.expCamStreak && !camMode;
    const h = camMode ? psi : this.look;
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const back = camMode ? -0.3 : expOn ? -state.expCamDist : -6.2;
    const baseCamX = x + fx * back;
    const baseCamZ = z + fz * back;
    const baseCamHeight = camMode ? 1.45 : expOn ? state.expCamHeight : 2.2;
    const side = sideCamOffset(this.sideBlend, h);
    let camX = baseCamX + (x + side.x - baseCamX) * side.weight + shakeX * 0.5 * sh;
    const camHeight = baseCamHeight + (SIDE_CAM_HEIGHT - baseCamHeight) * side.weight;
    let camZ = baseCamZ + (z + side.z - baseCamZ) * side.weight;
    if (!camMode) {
      const camProj = projectSpline(camX, camZ);
      const maxCamD = OUTER_BARRIER_X - 0.6;
      if (camProj && Math.abs(camProj.d) > maxCamD) {
        const clampedD = Math.sign(camProj.d) * maxCamD;
        camX = camProj.sample.x + clampedD * camProj.sample.nx;
        camZ = camProj.sample.z + clampedD * camProj.sample.nz;
      }
    }
    const camProjFinal = projectSpline(camX, camZ);
    const camGroundY = camProjFinal ? camProjFinal.sample.y : roadY;
    cam.position.set(camX, camGroundY + camHeight + shakeY * 0.5 * sh, camZ);
    if (collisionShake > 0) {
      cam.position.x += shakeX * 0.28 * collisionShake;
      cam.position.y += shakeY * 0.18 * collisionShake;
      cam.position.z += shakeZ * 0.24 * collisionShake;
    }
    const baseLookX = x + fx * 12;
    const baseLookZ = z + fz * 12;
    const lookX = baseLookX + (x + fx * 0.4 - baseLookX) * side.weight;
    const lookZ = baseLookZ + (z + fz * 0.4 - baseLookZ) * side.weight;
    const lookProj = projectSpline(baseLookX, baseLookZ);
    const lookGroundY = lookProj ? lookProj.sample.y : roadY;
    const baseLookY = lookGroundY + (camMode ? 1.2 : expOn ? 0.75 : 0.9);
    const lookY = baseLookY + (roadY + 0.85 - baseLookY) * side.weight;
    cam.lookAt(lookX, lookY, lookZ);
    const fovKick = state.cameraShake ? frame.feedbackFovKick : 0;
    cam.fov = (expOn ? state.expCamFov : 65) + Math.min(22, speed * 0.3) + fovKick;
    cam.updateProjectionMatrix();
    out.camX = camX;
    out.camZ = camZ;
    out.collisionShake = collisionShake;
    out.expOn = expOn;
    return out;
  }
}
