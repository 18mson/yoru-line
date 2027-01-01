import type * as THREE from 'three/webgpu';
import { CarAudio, type DriveAudioState } from '../audio/carAudio';
import type { CollisionEvent, CollisionKind } from '../physics/protocol';
import type { SplineProjection } from '../road/spline';
import { CollisionDebris } from '../render/collisionDebris';
import { CollisionSparks } from '../render/collisionSparks';
import { CollisionScratches } from '../render/scratchDecals';
import { MAX_PLAYER_DENTS, addDent, makeContactDent, type Dent } from '../traffic/dentDamage';
import { applyLampDamage, worldOffsetToLocal } from '../traffic/lampDamage';
import { CollisionFeedback, rumbleFor, type CollisionFeedbackSample, type RumblePulse } from './collisionFeedback';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface CollisionEventContext {
  originX: number;
  originZ: number;
  roadY: number;
  carVx: number;
  carVz: number;
  /** Posisi & yaw pemain (koordinat lokal yang sama dengan event) untuk sudut lampu pecah. */
  playerX: number;
  playerZ: number;
  playerPsi: number;
  cameraShake: boolean;
  projectSpline: (x: number, z: number) => SplineProjection | null;
}

/** Efek tabrakan 6.1–6.3: umpan balik kamera, percikan, suara, getaran gamepad, dan kilatan layar. */
export class CollisionFx {
  readonly feedback = new CollisionFeedback();
  readonly sparks: CollisionSparks;
  readonly debris: CollisionDebris;
  readonly scratches: CollisionScratches;
  readonly audio = new CarAudio();
  /** Dipanggil untuk tiap event tabrakan baru (game feel HUD: shake/flash/hitstop). */
  onImpact: (kind: CollisionKind, impactKmh: number) => void = () => {};
  private readonly impactFlashEl = $<HTMLElement>('impactFlash');
  private damageEnabled = true;
  private playerLampBrokenMask = 0;
  private readonly playerDentList: Dent[] = [];
  private playerDentRevision = 0;
  private lastCollisionSeq = 0;
  private lastCollisionKind: CollisionKind | '-' = '-';
  private lastFlashOpacity = -1;
  private lastRumbleAt = -1000;

  constructor(scene: THREE.Scene) {
    this.sparks = new CollisionSparks(scene);
    this.debris = new CollisionDebris(scene);
    this.scratches = new CollisionScratches(scene);
  }

  /** Bitmask lampu pemain yang pecah (lihat lampDamage.ts); 0 setelah reset. */
  get playerLampBroken(): number {
    return this.playerLampBrokenMask;
  }

  get activeScratches(): number {
    return this.scratches.activeCount;
  }

  /** Penyok bodi pemain (ruang lokal mobil); kosong setelah reset/toggle off. */
  get playerDents(): readonly Dent[] {
    return this.playerDentList;
  }

  /** Naik setiap daftar penyok berubah (termasuk clear) agar main bisa sinkron ke rig. */
  get dentRevision(): number {
    return this.playerDentRevision;
  }

  /** Fase 6.6: toggle lampu pecah & decal gores. */
  setDamageEnabled(enabled: boolean): void {
    this.damageEnabled = enabled;
    this.scratches.setEnabled(enabled);
    if (!enabled) {
      this.playerLampBrokenMask = 0;
      if (this.playerDentList.length > 0) {
        this.playerDentList.length = 0;
        this.playerDentRevision++;
      }
    }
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
      const localEv = { ...ev, x: evx, z: evz };
      this.sparks.onCollision(localEv, evGround, ctx.carVx, ctx.carVz);
      this.debris.onCollision(localEv, evGround, ctx.carVx, ctx.carVz);
      this.scratches.onCollision(localEv, evGround, evProj ? evProj.sample : null);
      if (this.damageEnabled && ev.kind !== 'scrape') {
        const loc = worldOffsetToLocal(evx - ctx.playerX, evz - ctx.playerZ, ctx.playerPsi);
        this.playerLampBrokenMask = applyLampDamage(this.playerLampBrokenMask, loc.lx, loc.lz);
        // Normal event mendorong pemain menjauh dari tabrakan, yaitu dari permukaan
        // kontak masuk ke dalam bodi; jadi arah penyok = +normal event.
        const dir = worldOffsetToLocal(ev.nx, ev.nz, ctx.playerPsi);
        const dent = makeContactDent(loc.lx, loc.lz, dir.lx, dir.lz, ev.impactKmh);
        if (dent) {
          addDent(this.playerDentList, dent, MAX_PLAYER_DENTS);
          this.playerDentRevision++;
        }
      }
      this.feedback.trigger(ev.kind, ev.impactKmh, ev.slideKmh);
      this.audio.onCollision(ev.kind, ev.impactKmh, ev.slideKmh);
      this.onImpact(ev.kind, ev.impactKmh);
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
    this.scratches.reset();
    this.playerLampBrokenMask = 0;
    if (this.playerDentList.length > 0) {
      this.playerDentList.length = 0;
      this.playerDentRevision++;
    }
    this.audio.reset();
    this.lastFlashOpacity = 0;
    this.impactFlashEl.style.opacity = '0';
    this.lastRumbleAt = -1000;
    this.lastCollisionKind = '-';
  }
}
