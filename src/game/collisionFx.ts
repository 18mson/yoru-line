import type * as THREE from 'three/webgpu';
import { CarAudio, type DriveAudioState } from '../audio/carAudio';
import type { CollisionEvent, CollisionKind } from '../physics/protocol';
import type { SplineProjection } from '../road/spline';
import { CollisionDebris } from '../render/collisionDebris';
import { CollisionSparks } from '../render/collisionSparks';
import { CollisionFeedback, rumbleFor, type CollisionFeedbackSample, type RumblePulse } from './collisionFeedback';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface CollisionEventContext {
  originX: number;
  originZ: number;
  roadY: number;
  carVx: number;
  carVz: number;
  cameraShake: boolean;
  projectSpline: (x: number, z: number) => SplineProjection | null;
}

/** Efek tabrakan 6.1–6.3: umpan balik kamera, percikan, suara, getaran gamepad, dan kilatan layar. */
export class CollisionFx {
  readonly feedback = new CollisionFeedback();
  readonly sparks: CollisionSparks;
  readonly debris: CollisionDebris;
  readonly audio = new CarAudio();
  private readonly impactFlashEl = $<HTMLElement>('impactFlash');
  private lastCollisionSeq = 0;
  private lastCollisionKind: CollisionKind | '-' = '-';
  private lastFlashOpacity = -1;
  private lastRumbleAt = -1000;

  constructor(scene: THREE.Scene) {
    this.sparks = new CollisionSparks(scene);
    this.debris = new CollisionDebris(scene);
  }

  get activeKind(): CollisionKind | '-' {
    return this.lastCollisionKind;
  }

  get activeSparks(): number {
    return this.sparks.activeCount;
  }

  get activeDebris(): number {
    return this.debris.activeDebris;
  }

  get activeSmoke(): number {
    return this.debris.activeSmoke;
  }

  private playRumble(pulse: RumblePulse): void {
    const nowMs = performance.now();
    if (nowMs - this.lastRumbleAt < 140) return;
    this.lastRumbleAt = nowMs;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      const actuator = pad?.vibrationActuator;
      if (!pad || !actuator || typeof actuator.playEffect !== 'function') continue;
      try {
        const p = actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: pulse.durationMs,
          weakMagnitude: pulse.weak,
          strongMagnitude: pulse.strong,
        });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Gamepad tanpa dukungan dual-rumble.
      }
    }
  }

  /** Proses event tabrakan baru dari worker (urutan seq). */
  onEvents(events: readonly CollisionEvent[], ctx: CollisionEventContext): void {
    for (const ev of events) {
      if (ev.seq <= this.lastCollisionSeq) continue;
      this.lastCollisionSeq = ev.seq;
      this.lastCollisionKind = ev.kind;
      const evx = ev.x + ev.originX - ctx.originX;
      const evz = ev.z + ev.originZ - ctx.originZ;
      const evProj = ctx.projectSpline(evx, evz);
      const evGround = evProj ? evProj.sample.y : ctx.roadY;
      this.sparks.onCollision({ ...ev, x: evx, z: evz }, evGround, ctx.carVx, ctx.carVz);
      this.debris.onCollision({ ...ev, x: evx, z: evz }, evGround, ctx.carVx, ctx.carVz);
      this.feedback.trigger(ev.kind, ev.impactKmh, ev.slideKmh);
      this.audio.onCollision(ev.kind, ev.impactKmh, ev.slideKmh);
      if (ctx.cameraShake) {
        const pulse = rumbleFor(ev.kind, ev.impactKmh);
        if (pulse) this.playRumble(pulse);
      }
    }
  }

  /** Majukan umpan balik & suara; kembalikan sampel shake/FOV/flash untuk frame ini. */
  update(dt: number, audioState: DriveAudioState, cameraFlash: boolean): CollisionFeedbackSample {
    const sample = this.feedback.update(dt);
    this.audio.update(dt, audioState);
    const flashOpacity = Math.round((cameraFlash ? sample.flash : 0) * 1000) / 1000;
    if (flashOpacity !== this.lastFlashOpacity) {
      this.lastFlashOpacity = flashOpacity;
      this.impactFlashEl.style.opacity = String(flashOpacity);
    }
    return sample;
  }

  /** Reset setelah reset run / ganti jalan. */
  reset(camPosition: THREE.Vector3): void {
    this.feedback.reset();
    this.sparks.reset();
    this.sparks.update(0, camPosition);
    this.debris.reset();
    this.audio.reset();
    this.lastFlashOpacity = 0;
    this.impactFlashEl.style.opacity = '0';
    this.lastRumbleAt = -1000;
    this.lastCollisionKind = '-';
  }
}
