import type * as THREE from 'three/webgpu';
import type { GraphicsPreset } from '../render/presets';
import type { ActiveBackend } from '../render/renderer';

export interface Metrics {
  /** rad/s */ yawRate: number;
  /** rad */ beta: number;
  /** rad */ slipFront: number;
  /** rad */ slipRear: number;
  slipRatio: number;
  meshMs: number;
  preset: GraphicsPreset;
  pixelRatio: number;
  originX?: number;
  originZ?: number;
  tunnelBlend?: number;
  runCrashed?: boolean;
  runCollisions?: number;
  runLastType?: 'none' | 'scrape' | 'crash';
  runLastImpactKmh?: number;
  runScore?: number;
  runMultiplier?: number;
  runNearMisses?: number;
  runClosestNearMissCm?: number | null;
  runDistanceM?: number;
  runPeakSpeedKmh?: number;
  sparksAlive?: number;
  debrisAlive?: number;
  smokeAlive?: number;
  npcWrecked?: number;
  scratchesAlive?: number;
  brokenLamps?: number;
  collisionShake?: number;
  lastCollisionKind?: string;
  audioStatus?: string;
  trafficPhase?: 'platoon' | 'gap';
  trafficAhead?: number;
}

const DEG = 180 / Math.PI;
const zero = (): Metrics => ({
  yawRate: 0, beta: 0, slipFront: 0, slipRear: 0, slipRatio: 0,
  meshMs: 0, preset: 'high', pixelRatio: 1,
});

/** Overlay debug F3: 8 baris inti untuk pemain, diagnostik tambahan hanya dengan ?dev=1. */
export class DebugOverlay {
  private frames = 0;
  private acc = 0;
  private worst = 0;
  private cpuSum = 0;
  private cpuWorst = 0;
  private gpuSum = 0;
  private gpuCount = 0;
  private gpuWorst = 0;
  private gpuSupported: boolean | null = null;
  private lastText = '';
  private cur = zero();
  private peak = zero();

  constructor(
    private el: HTMLElement,
    private renderer: THREE.WebGPURenderer,
    private backend: ActiveBackend,
    private readonly dev = false,
  ) {}

  setVisible(v: boolean): void { this.el.style.display = v ? '' : 'none'; }

  recordGpu(ms: number | null): void {
    if (ms === null) {
      if (this.gpuSupported === null) this.gpuSupported = false;
      return;
    }
    if (!Number.isFinite(ms) || ms < 0) return;
    this.gpuSupported = true;
    this.gpuSum += ms;
    this.gpuCount++;
    this.gpuWorst = Math.max(this.gpuWorst, ms);
  }

  /** dtMs = waktu antar frame sebenarnya, cpuMs = waktu eksekusi CPU di main thread. */
  tick(dtMs: number, cpuMs: number, m: Metrics): void {
    this.frames++; this.acc += dtMs; this.worst = Math.max(this.worst, dtMs);
    this.cpuSum += cpuMs; this.cpuWorst = Math.max(this.cpuWorst, cpuMs);
    this.cur = m;
    const p = this.peak;
    p.yawRate = Math.max(p.yawRate, Math.abs(m.yawRate));
    p.beta = Math.max(p.beta, Math.abs(m.beta));
    p.slipFront = Math.max(p.slipFront, m.slipFront);
    p.slipRear = Math.max(p.slipRear, m.slipRear);
    if (Math.abs(m.slipRatio) > Math.abs(p.slipRatio)) p.slipRatio = m.slipRatio;
    if (this.acc < 500) return;

    const i = this.renderer.info, c = this.cur;
    const fps = (this.frames * 1000) / this.acc;
    const ms = this.acc / this.frames;
    const cpu = this.cpuSum / this.frames;
    const gpuStr = this.gpuCount > 0
      ? `${(this.gpuSum / this.gpuCount).toFixed(2)} (maks ${this.gpuWorst.toFixed(2)})`
      : this.gpuSupported === false ? 'tidak tersedia' : 'mengukur...';
    const drawCalls = i.render.drawCalls ?? i.render.calls;
    const f = (v: number, d = 1) => v.toFixed(d).padStart(7);
    const lines = [
      `backend      ${this.backend}${this.dev ? ` (dpr ${c.pixelRatio.toFixed(2)})` : ''}`,
      `fps          ${fps.toFixed(0)}`,
      `frame ms     ${ms.toFixed(1)} (maks ${this.worst.toFixed(1)})`,
      `cpu ms       ${cpu.toFixed(2)} (maks ${this.cpuWorst.toFixed(2)})`,
      `gpu ms       ${gpuStr}`,
      `draw calls   ${drawCalls}`,
      `segitiga     ${i.render.triangles}`,
      `preset       ${c.preset}`,
    ];
    if (this.dev) {
      lines.push(
        `mesh ms      ${c.meshMs.toFixed(2)}`,
        `4.6 tunnel   ${(c.tunnelBlend ?? 0) > 0.5 ? 'dalam' : (c.tunnelBlend ?? 0) > 0.01 ? 'transisi' : 'luar'} (${(c.tunnelBlend ?? 0).toFixed(2)})`,
        `5.3 tabrak   ${c.runCrashed ? 'AKHIR RUN (crash)' : c.runLastType === 'scrape' ? 'senggol' : 'aman'} (${(c.runLastImpactKmh ?? 0).toFixed(1)} km/j, ${c.runCollisions ?? 0}x)`,
        `5.4 skor     ${Math.floor(c.runScore ?? 0).toLocaleString('id-ID')} (×${(c.runMultiplier ?? 1).toFixed(1)}, ${c.runNearMisses ?? 0} nm, min ${c.runClosestNearMissCm ?? '-'} cm)`,
        `5.4 jarak    ${((c.runDistanceM ?? 0) / 1000).toFixed(2)} km, puncak ${(c.runPeakSpeedKmh ?? 0).toFixed(0)} km/j`,
        `6.2 efek     shake ${(c.collisionShake ?? 0).toFixed(2)} | kontak ${c.lastCollisionKind ?? '-'} | percikan ${c.sparksAlive ?? 0} | serpihan ${c.debrisAlive ?? 0} | asap ${c.smokeAlive ?? 0} | terpental ${c.npcWrecked ?? 0} | gores ${c.scratchesAlive ?? 0} | lampu pecah ${c.brokenLamps ?? 0}`,
        `6.7 suara    ${c.audioStatus ?? '-'}`,
        `traffic      ${c.trafficPhase ?? '-'} | ${c.trafficAhead ?? 0} searah / 250 m`,
        `origin m     ${Math.round(c.originX ?? 0)}, ${Math.round(c.originZ ?? 0)}`,
        `                 kini  puncak`,
        `yaw rate °/s ${f(c.yawRate * DEG)} ${f(p.yawRate * DEG)}`,
        `slip bodi °  ${f(c.beta * DEG)} ${f(p.beta * DEG)}`,
        `slip ban dpn ${f(c.slipFront * DEG)} ${f(p.slipFront * DEG)}`,
        `slip ban blk ${f(c.slipRear * DEG)} ${f(p.slipRear * DEG)}`,
        `slip ratio   ${f(c.slipRatio, 2)} ${f(p.slipRatio, 2)}`,
      );
    }
    const text = lines.join('\n');
    if (text !== this.lastText) { this.el.textContent = text; this.lastText = text; }
    this.frames = 0; this.acc = 0; this.worst = 0;
    this.cpuSum = 0; this.cpuWorst = 0;
    this.gpuSum = 0; this.gpuCount = 0; this.gpuWorst = 0;
    this.peak = zero();
  }
}
