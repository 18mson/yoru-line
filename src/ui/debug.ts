import type * as THREE from 'three/webgpu';
import type { GraphicsPreset } from '../render/pipeline';
import type { ActiveBackend } from '../render/renderer';
import type { ReflectionMode } from '../render/slice31';

export interface Metrics {
  /** rad/s */ yawRate: number;
  /** rad */ beta: number;
  /** rad */ slipFront: number;
  /** rad */ slipRear: number;
  slipRatio: number;
  layer31Ms: number | null;
  contactShadow: boolean;
  aoEnabled: boolean;
  materialsEnabled: boolean;
  lightingEnabled: boolean;
  reflectionMode: ReflectionMode;
  motionBlur: boolean;
  taa: boolean;
  bloom: boolean;
  rain: boolean;
  grade: boolean;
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
  collisionShake?: number;
  lastCollisionKind?: string;
  audioStatus?: string;
}

const DEG = 180 / Math.PI;
const zero = (): Metrics => ({
  yawRate: 0, beta: 0, slipFront: 0, slipRear: 0, slipRatio: 0,
  layer31Ms: null, contactShadow: true, aoEnabled: false, materialsEnabled: true, lightingEnabled: true, reflectionMode: 'mirror', motionBlur: false, taa: false, bloom: false, rain: false, grade: false, preset: 'high', pixelRatio: 1,
});

/** Overlay debug: backend, fps, frame/cpu/gpu time (AO on/off), draw call, segitiga, slip dan yaw rate. Toggle F3. */
export class DebugOverlay {
  private frames = 0;
  private acc = 0;
  private worst = 0;
  private cpuSum = 0;
  private cpuWorst = 0;
  private gpuSum = 0;
  private gpuCount = 0;
  private gpuWorst = 0;
  private gpuAoOnSum = 0;
  private gpuAoOnCount = 0;
  private gpuAoOffSum = 0;
  private gpuAoOffCount = 0;
  private gpu34OnSum = 0;
  private gpu34OnCount = 0;
  private gpu34OffSum = 0;
  private gpu34OffCount = 0;
  private gpu35OnSum = 0;
  private gpu35OnCount = 0;
  private gpu35OffSum = 0;
  private gpu35OffCount = 0;
  private gpu36OnSum = 0;
  private gpu36OnCount = 0;
  private gpu36OffSum = 0;
  private gpu36OffCount = 0;
  private gpu37OnSum = 0;
  private gpu37OnCount = 0;
  private gpu37OffSum = 0;
  private gpu37OffCount = 0;
  private aoBreakdown = '';
  private l34Breakdown = '';
  private l35Breakdown = '';
  private l36Breakdown = '';
  private l37Breakdown = '';
  private gpuSupported: boolean | null = null;
  private lastText = '';
  private cur = zero();
  private peak = zero();

  constructor(
    private el: HTMLElement,
    private renderer: THREE.WebGPURenderer,
    private backend: ActiveBackend,
  ) {}

  setVisible(v: boolean): void { this.el.style.display = v ? '' : 'none'; }

  setAoBreakdown(text: string): void {
    this.aoBreakdown = text;
  }

  set34Breakdown(text: string): void {
    this.l34Breakdown = text;
  }

  set35Breakdown(text: string): void {
    this.l35Breakdown = text;
  }

  set36Breakdown(text: string): void {
    this.l36Breakdown = text;
  }

  set37Breakdown(text: string): void {
    this.l37Breakdown = text;
  }

  recordGpu(ms: number | null, aoEnabled: boolean, lightingEnabled = true, reflOn = true, motionBlurOn = true, finalOn = true): void {
    if (ms === null) {
      if (this.gpuSupported === null) this.gpuSupported = false;
      return;
    }
    if (!Number.isFinite(ms) || ms < 0) return;
    this.gpuSupported = true;
    this.gpuSum += ms;
    this.gpuCount++;
    this.gpuWorst = Math.max(this.gpuWorst, ms);
    if (aoEnabled) {
      this.gpuAoOnSum = this.gpuAoOnSum * 0.92 + ms;
      this.gpuAoOnCount = this.gpuAoOnCount * 0.92 + 1;
    } else {
      this.gpuAoOffSum = this.gpuAoOffSum * 0.92 + ms;
      this.gpuAoOffCount = this.gpuAoOffCount * 0.92 + 1;
    }
    if (lightingEnabled) {
      this.gpu34OnSum = this.gpu34OnSum * 0.92 + ms;
      this.gpu34OnCount = this.gpu34OnCount * 0.92 + 1;
    } else {
      this.gpu34OffSum = this.gpu34OffSum * 0.92 + ms;
      this.gpu34OffCount = this.gpu34OffCount * 0.92 + 1;
    }
    if (reflOn) {
      this.gpu35OnSum = this.gpu35OnSum * 0.92 + ms;
      this.gpu35OnCount = this.gpu35OnCount * 0.92 + 1;
    } else {
      this.gpu35OffSum = this.gpu35OffSum * 0.92 + ms;
      this.gpu35OffCount = this.gpu35OffCount * 0.92 + 1;
    }
    if (motionBlurOn) {
      this.gpu36OnSum = this.gpu36OnSum * 0.92 + ms;
      this.gpu36OnCount = this.gpu36OnCount * 0.92 + 1;
    } else {
      this.gpu36OffSum = this.gpu36OffSum * 0.92 + ms;
      this.gpu36OffCount = this.gpu36OffCount * 0.92 + 1;
    }
    if (finalOn) {
      this.gpu37OnSum = this.gpu37OnSum * 0.92 + ms;
      this.gpu37OnCount = this.gpu37OnCount * 0.92 + 1;
    } else {
      this.gpu37OffSum = this.gpu37OffSum * 0.92 + ms;
      this.gpu37OffCount = this.gpu37OffCount * 0.92 + 1;
    }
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
    const aoOffStr = this.gpuAoOffCount > 0.1 ? (this.gpuAoOffSum / this.gpuAoOffCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const aoOnStr = this.gpuAoOnCount > 0.1 ? (this.gpuAoOnSum / this.gpuAoOnCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l34OffStr = this.gpu34OffCount > 0.1 ? (this.gpu34OffSum / this.gpu34OffCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l34OnStr = this.gpu34OnCount > 0.1 ? (this.gpu34OnSum / this.gpu34OnCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l35OffStr = this.gpu35OffCount > 0.1 ? (this.gpu35OffSum / this.gpu35OffCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l35OnStr = this.gpu35OnCount > 0.1 ? (this.gpu35OnSum / this.gpu35OnCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l36OffStr = this.gpu36OffCount > 0.1 ? (this.gpu36OffSum / this.gpu36OffCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l36OnStr = this.gpu36OnCount > 0.1 ? (this.gpu36OnSum / this.gpu36OnCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l37OffStr = this.gpu37OffCount > 0.1 ? (this.gpu37OffSum / this.gpu37OffCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const l37OnStr = this.gpu37OnCount > 0.1 ? (this.gpu37OnSum / this.gpu37OnCount).toFixed(2) : (this.gpuSupported === false ? 'n/a' : '-');
    const drawCalls = i.render.drawCalls ?? i.render.calls;
    const f = (v: number, d = 1) => v.toFixed(d).padStart(7);
    const text = [
      `backend      ${this.backend} (dpr ${c.pixelRatio.toFixed(2)})`,
      `fps          ${fps.toFixed(0)}`,
      `frame ms     ${ms.toFixed(1)} (maks ${this.worst.toFixed(1)})`,
      `cpu ms       ${cpu.toFixed(2)} (maks ${this.cpuWorst.toFixed(2)})`,
      `gpu ms       ${gpuStr}`,
      `gpu AO ms    off ${aoOffStr} | on ${aoOnStr}`,
      `gpu 3.4 ms   off ${l34OffStr} | on ${l34OnStr}`,
      `gpu 3.5 ms   off ${l35OffStr} | on ${l35OnStr}`,
      `gpu 3.6 ms   off ${l36OffStr} | on ${l36OnStr}`,
      `gpu 3.7 ms   off ${l37OffStr} | on ${l37OnStr}`,
      ...(this.aoBreakdown ? [`AO pecahan   ${this.aoBreakdown}`] : []),
      ...(this.l34Breakdown ? [`3.4 ukur\n${this.l34Breakdown}`] : []),
      ...(this.l35Breakdown ? [`3.5 ukur\n${this.l35Breakdown}`] : []),
      ...(this.l36Breakdown ? [`3.6 ukur\n${this.l36Breakdown}`] : []),
      ...(this.l37Breakdown ? [`3.7 ukur\n${this.l37Breakdown}`] : []),
      `draw calls   ${drawCalls}`,
      `segitiga     ${i.render.triangles}`,
      `3.1 mesh ms  ${c.layer31Ms === null ? 'off' : c.layer31Ms.toFixed(2)}`,
      `3.2 shd/ao   ${c.contactShadow ? 'on' : 'off'}/${c.aoEnabled ? 'on' : 'off'} (${c.preset})`,
      `3.3 mat      ${c.materialsEnabled ? 'on (PBR)' : 'off (Clay)'}`,
      `3.4 light    ${c.lightingEnabled ? 'on (Malam)' : 'off (Netral)'}`,
      `3.5 refl     ${c.reflectionMode === 'off' ? 'off' : c.reflectionMode === 'mirror' ? 'on (Cermin)' : 'on (Analitik)'}`,
      `3.6 blur     ${c.motionBlur ? 'on' : 'off'}`,
      `3.7 taa      ${c.taa ? 'on' : 'off'}  bloom ${c.bloom ? 'on' : 'off'}`,
      `3.7 hujan    ${c.rain ? 'on' : 'off'}  grade ${c.grade ? 'on' : 'off'}`,
      `4.6 tunnel   ${(c.tunnelBlend ?? 0) > 0.5 ? 'dalam' : (c.tunnelBlend ?? 0) > 0.01 ? 'transisi' : 'luar'} (${(c.tunnelBlend ?? 0).toFixed(2)})`,
      `5.3 tabrak   ${c.runCrashed ? 'AKHIR RUN (crash)' : c.runLastType === 'scrape' ? 'senggol' : 'aman'} (${(c.runLastImpactKmh ?? 0).toFixed(1)} km/j, ${c.runCollisions ?? 0}x)`,
      `5.4 skor     ${Math.floor(c.runScore ?? 0).toLocaleString('id-ID')} (×${(c.runMultiplier ?? 1).toFixed(1)}, ${c.runNearMisses ?? 0} nm, min ${c.runClosestNearMissCm ?? '-'} cm)`,
      `5.4 jarak    ${((c.runDistanceM ?? 0) / 1000).toFixed(2)} km, puncak ${(c.runPeakSpeedKmh ?? 0).toFixed(0)} km/j`,
      `6.2 efek     shake ${(c.collisionShake ?? 0).toFixed(2)} | kontak ${c.lastCollisionKind ?? '-'} | percikan ${c.sparksAlive ?? 0}`,
      `6.7 suara    ${c.audioStatus ?? '-'}`,
      `origin m     ${Math.round(c.originX ?? 0)}, ${Math.round(c.originZ ?? 0)}`,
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
  }
}
