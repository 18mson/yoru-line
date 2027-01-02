import { PHYSICS_DT, SNAP, Simulation } from './sim';
import { PLAYER_HALF_L, SLICE_START, collideSlice500, emptyWallContact, leftLaneCenterX } from '../road/slice500';
import { CHUNK_LEN, RoadSpline, collideSpline } from '../road/spline';
import { routeSectorAtS, routeSectorSpanAtS, type RouteSectorSpan } from '../road/route';
import { TrafficManager, packTrafficCars, resetWreck } from '../traffic/traffic';
import { TRAFFIC_CONFIG, type TrafficSector } from '../traffic/director';
import { collideTraffic } from '../traffic/collision';
import { collisionKindFor, pushCollisionEvent, snapshotCollisionRing } from '../traffic/collisionEvents';
import { RunTracker } from '../traffic/runScore';
import type { CollisionEvent, CollisionKind, FromWorker, ToWorker } from './protocol';
import type { ScriptedNpcSpec } from '../tutorial/tutorialSteps';
import { HITSTOP_MS } from '../ui/uiFx';

const ORIGIN_THRESHOLD = 2000;
/** Jeda hit stop benturan (dtk) yang sama dengan durasi UI. */
const HITSTOP_S = HITSTOP_MS / 1000;
const HITSTOP_COOLDOWN_S = 0.14;
/** Fase 6.2: slow-motion hanya untuk crash, diterapkan di worker agar fisika & render sinkron. */
const SLOWMO_DURATION_S = 0.6;
const SLOWMO_SCALE = 0.35;
const SCRAPE_EVENT_INTERVAL_S = 0.12;
const IMPACT_EVENT_INTERVAL_S = 0.3;
let slowmoRemaining = 0;
let slowmoEnabled = true;
let hitstopRemaining = 0;
let hitstopCooldown = 0;
let collisionSeq = 0;
const collisionRing: CollisionEvent[] = [];
const wallContact = emptyWallContact();
let wallEventTimer = 0;
const carEventTimers = new Map<number, number>();

function emitCollision(
  kind: CollisionKind,
  target: 'car' | 'wall',
  x: number,
  z: number,
  nx: number,
  nz: number,
  impactKmh: number,
  slideKmh: number,
  carId: number,
  triggerSlowmo: boolean,
): void {
  pushCollisionEvent(collisionRing, {
    seq: ++collisionSeq,
    kind,
    target,
    x,
    z,
    nx,
    nz,
    impactKmh,
    slideKmh,
    carId,
    originX: sim.originX,
    originZ: sim.originZ,
  });
  if (triggerSlowmo && slowmoEnabled) slowmoRemaining = SLOWMO_DURATION_S;
  // Game feel: benturan keras (bukan gesekan) membekukan simulasi sejenak.
  if (kind !== 'scrape' && hitstopCooldown <= 0) {
    hitstopRemaining = HITSTOP_S;
    hitstopCooldown = HITSTOP_COOLDOWN_S;
  }
}
// Setelah crash, input pemain dikunci dan mobil direm otomatis (tanpa setir) sampai berhenti;
// popup Akhir Run di main thread baru muncul setelah mobil tenang.
const CRASH_INPUT = { thr: 0, brk: 1, steer: 0, hand: 0 };
let roadEnabled = false;
let startS = 0;
let spline = new RoadSpline({ seed: 2026, straightOnly: false, initialChunks: 8, route: 'fixed' });
let hintS: number = SLICE_START.z;
let resetSeq = 0;
let trafficSame: number = TRAFFIC_CONFIG.defaultSameDir;
let trafficOpp: number = TRAFFIC_CONFIG.defaultOppDir;
let npcPassThrough = false;
let npcWreck = true;
let collisionDamage = true;
let playerTuningAuto = false;
let attractEnabled = false;
let frozen = false;
let tutorialEnabled = false;
let tutorialTimeScale = 1;

// Sektor traffic: rute tetap memakai tabel eksplisit; generator acak ?dev=1 memakai
// siklus sementara lama agar kepadatan sektor tetap terdefinisi saat menguji seed.
const DEV_SECTOR_CYCLE: readonly TrafficSector[] = ['kota', 'distrik-lama', 'teluk', 'kota'];
function sectorAtS(s: number): TrafficSector {
  if (!roadEnabled) return 'kota';
  if (spline.routeMode === 'fixed') return routeSectorAtS(s);
  const sClamped = Math.max(0, s);
  const seg = spline.segments[Math.min(spline.segments.length - 1, Math.floor(sClamped / CHUNK_LEN))];
  if (seg?.tunnel) return 'terowongan';
  return DEV_SECTOR_CYCLE[Math.floor(sClamped / (CHUNK_LEN * 3)) % DEV_SECTOR_CYCLE.length];
}

function sectorSpanAtS(s: number): RouteSectorSpan {
  if (!roadEnabled) return { sector: 'kota', nextSector: 'kota', remainingM: 0 };
  if (spline.routeMode === 'fixed') return routeSectorSpanAtS(s);
  const cur = sectorAtS(s);
  const sClamped = Math.max(0, s);
  const chunk = Math.floor(sClamped / CHUNK_LEN);
  for (let k = 1; k <= 12; k++) {
    const boundaryS = (chunk + k) * CHUNK_LEN;
    const next = sectorAtS(boundaryS);
    if (next !== cur) return { sector: cur, nextSector: next, remainingM: boundaryS - sClamped };
  }
  return { sector: cur, nextSector: cur, remainingM: Math.max(0, (chunk + 1) * CHUNK_LEN - sClamped) };
}

let trafficMgr = new TrafficManager({
  seed: 2026, sameDirCount: trafficSame, oppDirCount: trafficOpp, sectorAt: sectorAtS,
}, SLICE_START.z);
trafficMgr.wreckEnabled = npcWreck;
let currentPlayerS: number = SLICE_START.z;
const tracker = new RunTracker();
const contactCooldown = new Map<number, number>();

function resetTraffic(playerS: number): void {
  trafficMgr = new TrafficManager(
    {
      seed: spline.seed,
      sameDirCount: tutorialEnabled ? 0 : trafficSame,
      oppDirCount: tutorialEnabled ? 0 : trafficOpp,
      sectorAt: sectorAtS,
    },
    playerS,
  );
  trafficMgr.scriptedOnly = tutorialEnabled;
  if (tutorialEnabled) trafficMgr.clearCars();
  trafficMgr.wreckEnabled = npcWreck;
  trafficMgr.setHorn(false);
  currentPlayerS = playerS;
  tracker.reset();
  contactCooldown.clear();
  collisionRing.length = 0;
  wallEventTimer = 0;
  carEventTimers.clear();
  slowmoRemaining = 0;
  hitstopRemaining = 0;
  hitstopCooldown = 0;
}

const sim = new Simulation(SLICE_START, (S) => {
  let playerS: number;
  let playerD: number;
  let splineSample: { tx: number; tz: number; nx: number; nz: number } | null = null;
  if (!roadEnabled) {
    collideSlice500(S, undefined, wallContact);
    playerS = S.z;
    playerD = S.x;
  } else {
    while (hintS + 750 > spline.totalLength) spline.appendChunk();
    hintS = collideSpline(S, spline, hintS, undefined, wallContact);
    const proj = spline.project(S.x, S.z, hintS);
    hintS = proj.s;
    playerS = proj.s;
    playerD = proj.d;
    splineSample = proj.sample;
  }
  currentPlayerS = playerS;

  wallEventTimer = Math.max(0, wallEventTimer - PHYSICS_DT);
  if (wallContact.hit && !attractEnabled) {
    const kind = collisionKindFor(wallContact.impactKmh);
    if (wallEventTimer <= 0) {
      wallEventTimer = kind === 'scrape' ? SCRAPE_EVENT_INTERVAL_S : IMPACT_EVENT_INTERVAL_S;
      const crashedBefore = tracker.crashed;
      if (kind === 'crash' && !crashedBefore) tracker.recordCollision(true, wallContact.impactKmh, -1);
      emitCollision(
        kind,
        'wall',
        wallContact.x,
        wallContact.z,
        wallContact.nx,
        wallContact.nz,
        wallContact.impactKmh,
        wallContact.slideKmh,
        -1,
        kind === 'crash' && !crashedBefore,
      );
    }
  }
  // Kecepatan pemain dalam koordinat jalan: sepanjang +s dan lateral +d.
  const psi = S.psi;
  const pvx = S.u * Math.sin(psi) + S.v * Math.cos(psi);
  const pvz = S.u * Math.cos(psi) - S.v * Math.sin(psi);
  const playerVs = splineSample ? pvx * splineSample.tx + pvz * splineSample.tz : pvz;
  const playerVd = splineSample ? pvx * splineSample.nx + pvz * splineSample.nz : pvx;
  trafficMgr.update(
    PHYSICS_DT,
    playerS,
    playerD,
    playerVs,
    playerVd,
    roadEnabled ? (s) => spline.sampleAt(Math.max(0, s)).curvature : undefined,
  );

  for (const [id, t] of contactCooldown) {
    const next = t - PHYSICS_DT;
    if (next <= 0) contactCooldown.delete(id);
    else contactCooldown.set(id, next);
  }
  for (const [id, t] of carEventTimers) {
    const next = t - PHYSICS_DT;
    if (next <= 0) carEventTimers.delete(id);
    else carEventTimers.set(id, next);
  }

  // Tabrakan fisik tetap dihitung walau run sudah berakhir, supaya mobil yang masih
  // meluncur tidak menembus NPC. Status run hanya dicatat sampai crash pertama.
  // Mode tembus NPC melewati seluruh respons tabrakan & pencatatan kontak.
  // Mode attract (latar Home) tidak mencatat kontak/tabrakan agar mobil tetap melaju pelan.
  if (!npcPassThrough && !attractEnabled) {
    const res = collideTraffic(S, trafficMgr.cars, {
      playerS,
      spline: roadEnabled ? spline : undefined,
      wreckEnabled: trafficMgr.wreckEnabled,
      damageEnabled: collisionDamage,
    });
    if (res.hit) tracker.markContact(res.carId);
    const crashedBefore = tracker.crashed;
    const newContact = res.hit && res.carId !== null && !contactCooldown.has(res.carId);
    if (newContact) {
      contactCooldown.set(res.carId!, 0.35);
      tracker.recordCollision(res.hard, res.impactKmh, res.carId!);
    }
    const crashTriggered = newContact && !crashedBefore && tracker.crashed;
    for (const ct of res.contacts) {
      const kind = collisionKindFor(ct.impactKmh);
      const timer = carEventTimers.get(ct.carId) ?? 0;
      if (timer > 0) continue;
      carEventTimers.set(ct.carId, kind === 'scrape' ? SCRAPE_EVENT_INTERVAL_S : IMPACT_EVENT_INTERVAL_S);
      const newCrash = crashTriggered && ct.hard;
      emitCollision(
        kind,
        'car',
        ct.x,
        ct.z,
        ct.nx,
        ct.nz,
        ct.impactKmh,
        ct.slideKmh,
        ct.carId,
        newCrash,
      );
    }
  }
  if (!attractEnabled) {
    tracker.update(PHYSICS_DT, S, trafficMgr.cars, {
      spline: roadEnabled ? spline : undefined,
    });
  }
});
let last = performance.now();

function resetToRoadStart(): void {
  resetSeq++;
  spline = new RoadSpline({
    seed: spline.seed,
    straightOnly: spline.straightOnly,
    route: spline.routeMode,
    initialChunks: 8,
  });
  if (!roadEnabled || startS <= 0) {
    hintS = SLICE_START.z;
    sim.setStart(SLICE_START);
    sim.reset(0, 0);
    resetTraffic(SLICE_START.z);
    return;
  }
  const spawnS = startS + SLICE_START.z;
  while (spawnS + 750 > spline.totalLength) spline.appendChunk();
  const sp = spline.sampleAt(spawnS);
  const ox = Math.round(sp.x);
  const oz = Math.round(sp.z);
  spline.shiftOrigin(ox, oz);
  const spLocal = spline.sampleAt(spawnS);
  sim.setStart({
    x: spLocal.x + SLICE_START.x * spLocal.nx,
    z: spLocal.z + SLICE_START.x * spLocal.nz,
    psi: spLocal.yaw,
  });
  sim.reset(ox, oz);
  hintS = spawnS;
  resetTraffic(spawnS);
}

// tsconfig memakai lib DOM; tipe worker dipersempit di sini agar tidak bentrok.
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(m: FromWorker, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'input') sim.input = (tracker.crashed && !tutorialEnabled) ? { ...CRASH_INPUT } : m.input;
  else if (m.type === 'tuning') {
    playerTuningAuto = m.tuning.auto;
    sim.tuning = attractEnabled ? { ...m.tuning, auto: true } : m.tuning;
  }
  else if (m.type === 'shift') sim.shift(m.d);
  else if (m.type === 'horn') trafficMgr.setHorn(m.held);
  else if (m.type === 'reset') resetToRoadStart();
  else if (m.type === 'road') {
    spline = new RoadSpline({
      seed: m.seed,
      straightOnly: m.straightOnly,
      route: m.random ? 'random' : 'fixed',
      initialChunks: 8,
    });
    roadEnabled = m.enabled;
    startS = Math.max(0, m.startS ?? 0);
    resetToRoadStart();
  } else if (m.type === 'trafficDensity') {
    trafficSame = Math.max(0, Math.floor(m.sameDir));
    trafficOpp = Math.max(0, Math.floor(m.oppDir));
    if (!tutorialEnabled) trafficMgr.setDensity(trafficSame, trafficOpp, currentPlayerS);
  } else if (m.type === 'npcPassThrough') {
    npcPassThrough = m.enabled;
  } else if (m.type === 'npcWreck') {
    npcWreck = m.enabled;
    trafficMgr.wreckEnabled = npcWreck;
    if (!npcWreck) {
      for (const c of trafficMgr.cars) resetWreck(c);
    }
  } else if (m.type === 'collisionDamage') {
    collisionDamage = m.enabled;
    if (!collisionDamage) {
      for (const c of trafficMgr.cars) {
        c.lampBroken = 0;
        c.dents.length = 0;
      }
    }
  } else if (m.type === 'slowmo') {
    slowmoEnabled = m.enabled;
    if (!slowmoEnabled) slowmoRemaining = 0;
  } else if (m.type === 'attract') {
    attractEnabled = m.enabled;
    sim.tuning = { ...sim.tuning, auto: attractEnabled ? true : playerTuningAuto };
    if (attractEnabled) {
      sim.input = { thr: 0, brk: 0, steer: 0, hand: 0 };
    }
  } else if (m.type === 'freeze') {
    frozen = m.frozen;
  } else if (m.type === 'tutorial') {
    tutorialEnabled = m.enabled;
    tutorialTimeScale = 1;
    frozen = false;
    slowmoRemaining = 0;
    trafficMgr.scriptedOnly = tutorialEnabled;
    if (tutorialEnabled) {
      attractEnabled = false;
      trafficMgr.clearCars();
      tracker.reset();
    } else {
      // Lanjutkan langsung sebagai run resmi dari posisi & kecepatan saat ini.
      tracker.reset();
    }
  } else if (m.type === 'tutorialScenario') {
    applyTutorialScenario(m.cars, m.reset ?? true);
  } else if (m.type === 'tutorialRetry') {
    retryTutorialStep(m.speedMs, m.laneX);
  } else if (m.type === 'timeScale') {
    tutorialTimeScale = Math.max(0.05, Math.min(1, m.scale));
  }
};

function nearestPlayerLane(d: number): 0 | 1 | 2 {
  let best: 0 | 1 | 2 = 1;
  let bestDist = Infinity;
  for (const lane of [0, 1, 2] as const) {
    const dist = Math.abs(d - leftLaneCenterX(lane));
    if (dist < bestDist) { bestDist = dist; best = lane; }
  }
  return best;
}

function currentPlayerD(): number {
  if (!roadEnabled) return sim.state.x;
  return spline.project(sim.state.x, sim.state.z, hintS).d;
}

function applyTutorialScenario(specs: readonly ScriptedNpcSpec[], reset = true): void {
  const playerLane = nearestPlayerLane(currentPlayerD());
  const blockerLane: 0 | 1 | 2 = playerLane === 1 ? 2 : playerLane === 0 ? 2 : 0;
  trafficMgr.scriptedOnly = true;
  trafficMgr.setScriptedCars(specs.map((sp) => ({
    s: currentPlayerS + sp.sOffset,
    lane: sp.lane === 'player' ? playerLane : sp.lane === 'blocker' ? blockerLane : sp.lane,
    speedKmh: sp.speedKmh,
    braking: sp.braking,
  })), reset, currentPlayerS);
}

function retryTutorialStep(speedMs: number, laneX?: number): void {
  const targetD = laneX ?? SLICE_START.x;
  const targetS = Math.max(SLICE_START.z, currentPlayerS);
  const gear = speedMs > 16 ? 3 : speedMs > 15 ? 2 : 1;
  if (roadEnabled) {
    while (targetS + 750 > spline.totalLength) spline.appendChunk();
    const sp = spline.sampleAt(targetS);
    sim.placeAt(sp.x + targetD * sp.nx, sp.z + targetD * sp.nz, sp.yaw, speedMs, gear);
    hintS = targetS;
  } else {
    sim.placeAt(targetD, targetS, 0, speedMs, gear);
  }
  currentPlayerS = targetS;
  tracker.reset();
  contactCooldown.clear();
  collisionRing.length = 0;
  wallEventTimer = 0;
  carEventTimers.clear();
  slowmoRemaining = 0;
  hitstopRemaining = 0;
  hitstopCooldown = 0;
  sim.input = { thr: 0, brk: 0, steer: 0, hand: 0 };
}

const clampUnit = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Setir otomatis untuk latar Home: jaga lajur & kecepatan jelajah sinematik tanpa menabrak NPC. */
function attractInput(): { thr: number; brk: number; steer: number; hand: number } {
  const S = sim.state;
  let targetSpeed = 20.5;
  for (const c of trafficMgr.cars) {
    if (c.dir !== 1 || Math.abs(c.d - SLICE_START.x) > 2.3) continue;
    const ahead = c.s - currentPlayerS;
    if (ahead > 0 && ahead < 45) {
      targetSpeed = Math.min(targetSpeed, Math.max(8, c.v - 1.5));
    }
  }
  if (!roadEnabled) {
    const thr = S.u < targetSpeed ? 0.36 : 0;
    const brk = S.u > targetSpeed + 4 ? 0.14 : 0;
    return { thr, brk, steer: 0, hand: 0 };
  }
  while (hintS + 750 > spline.totalLength) spline.appendChunk();
  const proj = spline.project(S.x, S.z, hintS);
  const lookS = Math.min(proj.s + 16 + Math.abs(S.u) * 0.8, spline.totalLength - 1);
  const target = spline.sampleAt(lookS);
  const dTarget = SLICE_START.x;
  const tx = target.x + target.nx * dTarget;
  const tz = target.z + target.nz * dTarget;
  const desired = Math.atan2(tx - S.x, tz - S.z);
  let err = desired - S.psi;
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  const steer = clampUnit(err * 1.8, -0.75, 0.75);
  const thr = S.u < targetSpeed ? 0.38 : 0;
  const brk = S.u > targetSpeed + 4 ? 0.14 : 0;
  return { thr, brk, steer, hand: 0 };
}

// Jam sendiri di worker: fisika tetap jalan walau thread utama sibuk merender.
setInterval(() => {
  const now = performance.now();
  const realDt = Math.max(0, (now - last) / 1000);
  last = now;
  if (!frozen) {
    hitstopCooldown = Math.max(0, hitstopCooldown - realDt);
    let rawDt = realDt;
    if (hitstopRemaining > 0) {
      const used = Math.min(hitstopRemaining, rawDt);
      hitstopRemaining -= used;
      rawDt -= used;
      if (hitstopRemaining > 1e-6) rawDt = 0;
    }
    if (attractEnabled) sim.input = attractInput();
    else if (tracker.crashed && !tutorialEnabled) sim.input = { ...CRASH_INPUT };
    if (rawDt > 0) {
      const slowmo = slowmoRemaining > 0;
      if (slowmo) slowmoRemaining = Math.max(0, slowmoRemaining - rawDt);
      const scale = slowmo ? SLOWMO_SCALE : tutorialTimeScale;
      sim.advance(rawDt * scale);
    }
    if (roadEnabled && Math.hypot(sim.state.x, sim.state.z) > ORIGIN_THRESHOLD) {
      const dx = Math.round(sim.state.x);
      const dz = Math.round(sim.state.z);
      sim.shiftOrigin(dx, dz);
      spline.shiftOrigin(dx, dz);
    }
  }
  const data = sim.snapshot(performance.timeOrigin + now);
  if (frozen) {
    data[SNAP.vx] = 0;
    data[SNAP.vz] = 0;
    data[SNAP.r] = 0;
  }
  const traffic = packTrafficCars(trafficMgr.cars);
  let leadNpcGapM: number | null = null;
  let hornNpcMoved = false;
  let tutorialNpcsCleared = true;
  for (const c of trafficMgr.cars) {
    if (c.dir !== 1) continue;
    const gap = c.s - currentPlayerS - c.halfL - PLAYER_HALF_L;
    if (gap > 0 && (leadNpcGapM === null || gap < leadNpcGapM)) leadNpcGapM = gap;
    if (c.s + c.halfL >= currentPlayerS - 10) tutorialNpcsCleared = false;
    if (tutorialEnabled && (c.targetLane !== c.lane || c.laneChangeProgress > 0.2)) {
      hornNpcMoved = true;
    }
  }
  const span = sectorSpanAtS(currentPlayerS);
  const msg: FromWorker = {
    type: 'snapshot',
    data,
    steps: sim.steps,
    traffic,
    // State traffic berasal dari akhir langkah terakhir, bukan waktu dinding `now`.
    trafficTimeMs: performance.timeOrigin + now - sim.pendingSeconds * 1000,
    trafficPhase: trafficMgr.currentPhase(currentPlayerS),
    trafficAhead: trafficMgr.aheadSameCount(currentPlayerS),
    sector: span.sector,
    sectorNext: span.nextSector,
    sectorRemainingM: span.remainingM,
    resetSeq,
    run: tracker.snapshot(),
    leadNpcGapM,
    hornNpcMoved,
    tutorialNpcsCleared,
    collisions: snapshotCollisionRing(collisionRing),
  };
  ctx.postMessage(msg, [data.buffer, traffic.buffer]);
}, 4);
