import type * as THREE from 'three/webgpu';
import type { SplineProjection } from '../road/spline';
import { OUTER_BARRIER_X } from '../road/slice500';
import {
  COCKPIT_LOOK_AHEAD, COCKPIT_LOOK_DOWN, cockpitFov, type CockpitPose,
} from './cockpitCamera';
import { SIDE_CAM_HEIGHT, sideCamOffset, smoothSideBlend } from './sideCamera';
import { computeCinematicMenuCamera } from './cinematicCamera';

export interface CameraState {
  cameraMode: 0 | 1 | 2;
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
  cinematic?: boolean;
  /** Pose mata pengemudi di dunia; dipakai saat state.cameraMode === 2. */
  cockpit?: CockpitPose;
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

/** Kamera chase/eksperimental/samping/sinematik + getaran halus berbasis waktu. */
export class CameraRig {
  private look = 0;
  private sideBlend = 0;
  private cinematicBlend = 0;

  /** Bekukan arah pandang saat ganti jalan/reset. */
  resetLook(cinematic = false): void {
    this.look = 0;
    this.cinematicBlend = cinematic ? 1 : 0;
  }

  update(cam: THREE.PerspectiveCamera, frame: CameraFrameInput, out: CameraFrameResult): CameraFrameResult {
    const { x, z, psi, roadY, speedMs, dt, timeSec: t, state, projectSpline } = frame;
    const camMode = state.cameraMode;
    const cockpitOn = camMode === 2 && !frame.cinematic && !!frame.cockpit;
    const speed = speedMs;
    const sh = state.cameraShake ? Math.max(0, speed - 30) * 0.0004 : 0;
    const collisionShake = state.cameraShake ? frame.feedbackShake : 0;
    const fovKick = state.cameraShake ? frame.feedbackFovKick : 0;
    // Noise halus berbasis waktu (bukan acak per frame) agar getaran tidak memicu crawl texel refleksi.
    const shakeX = (Math.sin(t * 7.3) + Math.sin(t * 13.7 + 1.3) + Math.sin(t * 23.1 + 4.1)) / 3;
    const shakeY = (Math.sin(t * 9.1 + 2.2) + Math.sin(t * 17.3 + 0.7) + Math.sin(t * 27.9 + 5.0)) / 3;
    const shakeZ = (Math.sin(t * 8.7 + 0.6) + Math.sin(t * 15.9 + 2.8) + Math.sin(t * 25.3 + 3.7)) / 3;
    const deltaPsi = Math.atan2(Math.sin(psi - this.look), Math.cos(psi - this.look));
    // Bekukan arah kamera saat berhenti: jitter mikro pose pemain saat idle tidak boleh
    // menggeser pandang; fitur jauh subpiksel (kepala lampu) akan berkedip karenanya.
    if (speed > 0.3) this.look += deltaPsi * Math.min(1, dt * 7);
    this.sideBlend = smoothSideBlend(this.sideBlend, cockpitOn ? 0 : frame.sideInput, dt);
    const expOn = state.expCamStreak && !camMode;
    const h = camMode === 1 ? psi : this.look;
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const back = camMode === 1 ? -0.3 : expOn ? -state.expCamDist : -6.2;
    const baseCamX = x + fx * back;
    const baseCamZ = z + fz * back;
    const baseCamHeight = camMode === 1 ? 1.45 : expOn ? state.expCamHeight : 2.2;
    const side = sideCamOffset(this.sideBlend, h);
    let camX = baseCamX + (x + side.x - baseCamX) * side.weight + shakeX * 0.5 * sh;
    const camHeight = baseCamHeight + (SIDE_CAM_HEIGHT - baseCamHeight) * side.weight;
    let camZ = baseCamZ + (z + side.z - baseCamZ) * side.weight;
    if (!cockpitOn) {
      const camProj = projectSpline(camX, camZ);
      const maxCamD = OUTER_BARRIER_X - 0.6;
      if (camProj && Math.abs(camProj.d) > maxCamD) {
        const clampedD = Math.sign(camProj.d) * maxCamD;
        camX = camProj.sample.x + clampedD * camProj.sample.nx;
        camZ = camProj.sample.z + clampedD * camProj.sample.nz;
      }
    }
    let camY: number;
    let lookX: number;
    let lookY: number;
    let lookZ: number;
    let finalFov: number;
    let upX = 0;
    let upY = 1;
    let upZ = 0;
    const cockpit = cockpitOn ? frame.cockpit! : null;
    if (cockpit) {
      // Kamera menempel kaku di mata pengemudi: ikut yaw, elevasi jalan, pitch & roll bodi.
      camX = cockpit.x + shakeX * 0.2 * sh;
      camY = cockpit.y + shakeY * 0.2 * sh;
      camZ = cockpit.z + shakeZ * 0.2 * sh;
      upX = cockpit.ux;
      upY = cockpit.uy;
      upZ = cockpit.uz;
      lookX = cockpit.x + cockpit.fx * COCKPIT_LOOK_AHEAD;
      lookY = cockpit.y + cockpit.fy * COCKPIT_LOOK_AHEAD - COCKPIT_LOOK_DOWN;
      lookZ = cockpit.z + cockpit.fz * COCKPIT_LOOK_AHEAD;
      finalFov = cockpitFov(speed, fovKick);
    } else {
      const camProjFinal = projectSpline(camX, camZ);
      const camGroundY = camProjFinal ? camProjFinal.sample.y : roadY;
      camY = camGroundY + camHeight + shakeY * 0.5 * sh;
      const baseLookX = x + fx * 12;
      const baseLookZ = z + fz * 12;
      lookX = baseLookX + (x + fx * 0.4 - baseLookX) * side.weight;
      lookZ = baseLookZ + (z + fz * 0.4 - baseLookZ) * side.weight;
      const lookProj = projectSpline(baseLookX, baseLookZ);
      const lookGroundY = lookProj ? lookProj.sample.y : roadY;
      const baseLookY = lookGroundY + (camMode === 1 ? 1.2 : expOn ? 0.75 : 0.9);
      lookY = baseLookY + (roadY + 0.85 - baseLookY) * side.weight;
      finalFov = (expOn ? state.expCamFov : 65) + Math.min(22, speed * 0.3) + fovKick;
    }
    cam.position.set(camX, camY, camZ);
    if (collisionShake > 0) {
      const amp = cockpit ? 0.35 : 1;
      cam.position.x += shakeX * 0.28 * collisionShake * amp;
      cam.position.y += shakeY * 0.18 * collisionShake * amp;
      cam.position.z += shakeZ * 0.24 * collisionShake * amp;
    }

    const cinTarget = frame.cinematic ? 1 : 0;
    const step = Math.min(1, Math.max(0, dt));
    this.cinematicBlend += (cinTarget - this.cinematicBlend) * (1 - Math.exp(-4.5 * step));
    if (Math.abs(this.cinematicBlend - cinTarget) < 0.001) this.cinematicBlend = cinTarget;

    if (this.cinematicBlend > 0.001) {
      const cin = computeCinematicMenuCamera({
        carX: x,
        carY: roadY,
        carZ: z,
        carPsi: psi,
        timeSec: t,
      });
      let cx = cin.camX;
      let cz = cin.camZ;
      const cinProj = projectSpline(cx, cz);
      const maxD = OUTER_BARRIER_X - 0.6;
      if (cinProj && Math.abs(cinProj.d) > maxD) {
        const clampedD = Math.sign(cinProj.d) * maxD;
        cx = cinProj.sample.x + clampedD * cinProj.sample.nx;
        cz = cinProj.sample.z + clampedD * cinProj.sample.nz;
      }
      const cinProjFinal = projectSpline(cx, cz);
      const cy = (cinProjFinal ? cinProjFinal.sample.y - roadY : 0) + cin.camY;
      const w = this.cinematicBlend;
      const eased = w * w * (3 - 2 * w);
      const baseCamY = cam.position.y;
      camX = camX + (cx - camX) * eased;
      const blendedY = baseCamY + (cy - baseCamY) * eased;
      camZ = camZ + (cz - camZ) * eased;
      cam.position.set(camX, blendedY, camZ);
      lookX = lookX + (cin.lookX - lookX) * eased;
      lookY = lookY + (cin.lookY - lookY) * eased;
      lookZ = lookZ + (cin.lookZ - lookZ) * eased;
      finalFov = finalFov + (cin.fov - finalFov) * eased;
    }

    cam.up.set(upX, upY, upZ);
    cam.lookAt(lookX, lookY, lookZ);
    cam.fov = finalFov;
    cam.updateProjectionMatrix();
    out.camX = camX;
    out.camZ = camZ;
    out.collisionShake = collisionShake;
    out.expOn = expOn;
    return out;
  }
}
