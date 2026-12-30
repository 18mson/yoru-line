import type * as THREE from 'three/webgpu';
import type { ActiveBackend } from '../render/renderer';

export interface Metrics {
  /** rad/s */ yawRate: number;
  /** rad */ beta: number;
  /** rad */ slipFront: number;
  /** rad */ slipRear: number;
  slipRatio: number;
  layer31Ms: number | null;
}

const DEG = 180 / Math.PI;
const zero = (): Metrics => ({ yawRate: 0, beta: 0, slipFront: 0, slipRear: 0, slipRatio: 0, layer31Ms: null });

/** Overlay debug: backend, fps, frame/cpu/gpu time, draw call, segitiga, slip dan yaw rate. Toggle F3. */
export class DebugOverlay {
  private frames = 0;
  private acc = 0;
  private worst = 0;
  private cpuSum = 0;
  private cpuWorst = 0;
  private gpuSum = 0;
  private gpuCount = 0;
  private gpuWorst = 0;
  private lastText = '';
  private cur = zero();
  private peak = zero();

  constructor(
    private el: HTMLElement,
    private renderer: THREE.WebGPURenderer,
    private backend: ActiveBackend,
  ) {}

  setVisible(v: boolean): void { this.el.style.display = v ? '' : 'none'; }

  recordGpu(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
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
      : 'n/a';
    const drawCalls = i.render.drawCalls ?? i.render.calls;
    const f = (v: number, d = 1) => v.toFixed(d).padStart(7);
    const text = [
      `backend      ${this.backend}`,
      `fps          ${fps.toFixed(0)}`,
      `frame ms     ${ms.toFixed(1)} (maks ${this.worst.toFixed(1)})`,
      `cpu ms       ${cpu.toFixed(2)} (maks ${this.cpuWorst.toFixed(2)})`,
      `gpu ms       ${gpuStr}`,
      `draw calls   ${drawCalls}`,
      `segitiga     ${i.render.triangles}`,
      `3.1 mesh ms  ${c.layer31Ms === null ? 'off' : c.layer31Ms.toFixed(2)}`,
      `                 kini  puncak`,
      `yaw rate °/s ${f(c.yawRate * DEG)} ${f(p.yawRate * DEG)}`,
      `slip bodi °  ${f(c.beta * DEG)} ${f(p.beta * DEG)}`,
      `slip ban dpn ${f(c.slipFront * DEG)} ${f(p.slipFront * DEG)}`,
      `slip ban blk ${f(c.slipRear * DEG)} ${f(p.slipRear * DEG)}`,
      `slip ratio   ${f(c.slipRatio, 2)} ${f(p.slipRatio, 2)}`,
    ].join('\n');
    if (text !== this.lastText) { this.el.textContent = text; this.lastText = text; }
    this.frames = 0; this.acc = 0; this.worst = 0;
    this.cpuSum = 0; this.cpuWorst = 0;
    this.gpuSum = 0; this.gpuCount = 0; this.gpuWorst = 0;
    this.peak = zero();
    this.peak.layer31Ms = null;
  }
}
