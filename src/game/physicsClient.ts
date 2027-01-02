import { createState, unpackState, type CarState, type Input, type Tuning } from '../physics/car';
import { MAX_EXTRAPOLATE, SNAPSHOT_LENGTH, poseAt, type Pose } from '../physics/sim';
import type { CollisionEvent, FromWorker, RunStatus, ToWorker } from '../physics/protocol';
import type { ScriptedNpcSpec } from '../tutorial/tutorialSteps';
import type { TrafficSector } from '../traffic/director';
import { emptyRunStatus } from '../traffic/runScore';
import { extrapolateTrafficCars, unpackTrafficCars, type TrafficCar } from '../traffic/traffic';

/** Sisi thread utama dari physics worker. `state` adalah snapshot terbaru. */
export class PhysicsClient {
  readonly state: CarState = createState();
  run: RunStatus = emptyRunStatus();
  /** Ring 8 event tabrakan terakhir dari worker (Fase 6.1). */
  collisions: CollisionEvent[] = [];
  /** Info dev traffic: fase director & jumlah mobil searah dalam 250 m di depan pemain. */
  trafficPhase: 'platoon' | 'gap' = 'platoon';
  trafficAhead = 0;
  /** Sektor rute aktif & sisa jarak ke sektor berikutnya (HUD). */
  sector: TrafficSector = 'kota';
  sectorNext: TrafficSector = 'terowongan';
  sectorRemainingM = 3000;
  leadNpcGapM: number | null = null;
  hornNpcMoved = false;
  tutorialNpcsCleared = true;
  resetSeq = 0;
  private snap: Float64Array = new Float64Array(SNAPSHOT_LENGTH);
  private readonly latestTraffic: TrafficCar[] = [];
  private readonly renderTraffic: TrafficCar[] = [];
  private trafficTimeMs = 0;
  private frozen = false;
  steps = 0;
  private worker = new Worker(new URL('../physics/worker.ts', import.meta.url), { type: 'module' });

  constructor() {
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const { data, steps, traffic, trafficTimeMs, trafficPhase, trafficAhead, sector, sectorNext, sectorRemainingM, resetSeq, run, leadNpcGapM, hornNpcMoved, tutorialNpcsCleared, collisions } = e.data;
      unpackState(data, this.state);
      this.snap = data;
      this.steps = steps;
      unpackTrafficCars(traffic, this.latestTraffic);
      this.trafficTimeMs = trafficTimeMs;
      this.trafficPhase = trafficPhase;
      this.trafficAhead = trafficAhead;
      this.sector = sector;
      this.sectorNext = sectorNext;
      this.sectorRemainingM = sectorRemainingM;
      this.resetSeq = resetSeq;
      this.run = run;
      this.leadNpcGapM = leadNpcGapM ?? null;
      this.hornNpcMoved = hornNpcMoved ?? false;
      this.tutorialNpcsCleared = tutorialNpcsCleared ?? true;
      this.collisions = collisions ?? [];
    };
  }

  /** Pose di waktu render (rAF `now` + timeOrigin), diekstrapolasi dari snapshot terbaru. */
  poseAt(renderMs: number): Pose { return poseAt(this.snap, renderMs); }

  /** State traffic pada waktu render, diekstrapolasi linear dari state fisika terakhir. */
  trafficAt(renderMs: number): readonly TrafficCar[] {
    const dt = this.frozen ? 0 : Math.min(MAX_EXTRAPOLATE, Math.max(0, (renderMs - this.trafficTimeMs) / 1000));
    extrapolateTrafficCars(this.latestTraffic, this.renderTraffic, dt);
    return this.renderTraffic;
  }

  private post(m: ToWorker): void { this.worker.postMessage(m); }
  setInput(input: Input): void { this.post({ type: 'input', input }); }
  setTuning(tuning: Tuning): void { this.post({ type: 'tuning', tuning }); }
  shift(d: number): void { this.post({ type: 'shift', d }); }
  private hornHeld = false;
  setHorn(held: boolean): void {
    if (held === this.hornHeld) return;
    this.hornHeld = held;
    this.post({ type: 'horn', held });
  }
  reset(): void {
    this.hornHeld = false;
    this.post({ type: 'reset' });
  }
  setRoad(enabled: boolean, seed: number, straightOnly: boolean, startS = 0, random = false): void {
    this.post({ type: 'road', enabled, seed, straightOnly, startS, random });
  }
  setTrafficDensity(sameDir: number, oppDir: number): void {
    this.post({ type: 'trafficDensity', sameDir, oppDir });
  }
  setNpcPassThrough(enabled: boolean): void {
    this.post({ type: 'npcPassThrough', enabled });
  }
  setNpcWreck(enabled: boolean): void {
    this.post({ type: 'npcWreck', enabled });
  }
  setCollisionDamage(enabled: boolean): void {
    this.post({ type: 'collisionDamage', enabled });
  }
  setSlowmo(enabled: boolean): void {
    this.post({ type: 'slowmo', enabled });
  }
  setAttract(enabled: boolean): void {
    this.post({ type: 'attract', enabled });
  }
  setFreeze(frozen: boolean): void {
    this.frozen = frozen;
    this.post({ type: 'freeze', frozen });
  }
  setTutorial(enabled: boolean): void {
    this.post({ type: 'tutorial', enabled });
  }
  setTutorialScenario(cars: readonly ScriptedNpcSpec[], reset = true): void {
    this.post({ type: 'tutorialScenario', cars: [...cars], reset });
  }
  tutorialRetry(speedMs: number, laneX?: number): void {
    this.post({ type: 'tutorialRetry', speedMs, laneX });
  }
  setTimeScale(scale: number): void {
    this.post({ type: 'timeScale', scale });
  }
}
