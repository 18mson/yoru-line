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
  debrisAlive?: number;
  smokeAlive?: number;
  npcWrecked?: number;
  scratchesAlive?: number;
  brokenLamps?: number;
  collisionShake?: number;
  lastCollisionKind?: string;
  audioStatus?: string;
}

const DEG = 180 / Math.PI;
const zero = (): Metrics => ({
  yawRate: 0, beta: 0, slipFront: 0, slipRear: 0, slipRatio: 0,
  layer31Ms: null, contactShadow: true, aoEnabled: false, materialsEnabled: true, lightingEnabled: true, reflectionMode: 'mirror', motionBlur: false, taa: false, bloom: false, rain: false, grade: false, preset: 'high', pixelRatio: 1,
});

/** Rata-rata bergerak eksponensial (faktor 0.92 per sampel) untuk GPU ms on/off. */
class Ema {
  private sum = 0;
  private count = 0;

  push(ms: number): void {
    this.sum = this.sum * 0.92 + ms;
    this.count = this.count * 0.92 + 1;
  }

  text(gpuSupported: boolean | null): string {
    if (this.count > 0.1) return (this.sum / this.count).toFixed(2);
    return gpuSupported === false ? 'n/a' : '-';
  }
}

interface EmaPair { on: Ema; off: Ema }
const pair = (): EmaPair => ({ on: new Ema(), off: new Ema() });

/** Overlay debug F3: backend, fps, waktu frame/CPU/GPU, draw call, segitiga, slip, skor, suara. */
export class DebugOverlay {
  private frames = 0;
  private acc = 0;
  private worst = 0;
  private cpuSum = 0;
  private cpuWorst = 0;
  private gpuSum = 0;
  private gpuCount = 0;
  private gpuWorst = 0;
  private readonly ao = pair();
  private readonly l34 = pair();
  private readonly l35 = pair();
  private readonly l36 = pair();
  private readonly l37 = pair();
  private readonly breakdowns = { ao: '', l34: '', l35: '', l36: '', l37: '' };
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
  setAoBreakdown(text: string): void { this.breakdowns.ao = text; }
  set34Breakdown(text: string): void { this.breakdowns.l34 = text; }
  set35Breakdown(text: string): void { this.breakdowns.l35 = text; }
  set36Breakdown(text: string): void { this.breakdowns.l36 = text; }
  set37Breakdown(text: string): void { this.breakdowns.l37 = text; }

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
    const entries: [EmaPair, boolean][] = [
      [this.ao, aoEnabled], [this.l34, lightingEnabled], [this.l35, reflOn],
      [this.l36, motionBlurOn], [this.l37, finalOn],
    ];
    for (const [p, on] of entries) (on ? p.on : p.off).push(ms);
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
    const pairText = (e: EmaPair) => `off ${e.off.text(this.gpuSupported)} | on ${e.on.text(this.gpuSupported)}`;
    const drawCalls = i.render.drawCalls ?? i.render.calls;
    const f = (v: number, d = 1) => v.toFixed(d).padStart(7);
    const b = this.breakdowns;
    const text = [
      `backend      ${this.backend} (dpr ${c.pixelRatio.toFixed(2)})`,
      `fps          ${fps.toFixed(0)}`,
      `frame ms     ${ms.toFixed(1)} (maks ${this.worst.toFixed(1)})`,
      `cpu ms       ${cpu.toFixed(2)} (maks ${this.cpuWorst.toFixed(2)})`,
      `gpu ms       ${gpuStr}`,
      `gpu AO ms    ${pairText(this.ao)}`,
      `gpu 3.4 ms   ${pairText(this.l34)}`,
      `gpu 3.5 ms   ${pairText(this.l35)}`,
      `gpu 3.6 ms   ${pairText(this.l36)}`,
      `gpu 3.7 ms   ${pairText(this.l37)}`,
      ...(b.ao ? [`AO pecahan   ${b.ao}`] : []),
      ...(b.l34 ? [`3.4 ukur\n${b.l34}`] : []),
      ...(b.l35 ? [`3.5 ukur\n${b.l35}`] : []),
      ...(b.l36 ? [`3.6 ukur\n${b.l36}`] : []),
      ...(b.l37 ? [`3.7 ukur\n${b.l37}`] : []),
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
      `6.2 efek     shake ${(c.collisionShake ?? 0).toFixed(2)} | kontak ${c.lastCollisionKind ?? '-'} | percikan ${c.sparksAlive ?? 0} | serpihan ${c.debrisAlive ?? 0} | asap ${c.smokeAlive ?? 0} | terpental ${c.npcWrecked ?? 0} | gores ${c.scratchesAlive ?? 0} | lampu pecah ${c.brokenLamps ?? 0}`,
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
