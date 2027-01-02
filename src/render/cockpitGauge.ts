import * as THREE from 'three/webgpu';
import { texture, uv } from 'three/tsl';
import {
  formatGaugeGear,
  GAUGE_MAX_RPM,
  GAUGE_MAX_SPEED_KMH,
  GAUGE_REDLINE_START_RPM,
  gaugeQuantizeKey,
  resolveShiftLightState,
  SPEEDO_START_RAD,
  SPEEDO_SWEEP_RAD,
  speedoNeedleAngleRad,
  TACH_START_RAD,
  TACH_SWEEP_RAD,
  tachNeedleAngleRad,
  type CockpitGaugeState,
} from './cockpitGaugeMath';

const TEX_W = 512;
const TEX_H = 256;

/** Posisi & orientasi bidang kluster 3-dial di dalam cekungan binnacle `car_player.glb` (m). */
const CLUSTER_POS: readonly [number, number, number] = [0.3531, 0.6535, 0.3965];
const CLUSTER_W = 0.244;
const CLUSTER_H = 0.106;
const CLUSTER_TILT_X = -0.2085; // -11,95°, menghadap lurus ke mata pengemudi

/**
 * Kluster instrumen 3-dial aktif (Speedometer analog kiri, Takometer sport + LCD digital
 * kecepatan & gigi tengah, Fuel/Temp kanan) yang dipasang langsung di binnacle dashboard.
 */
export class CockpitGaugeCluster {
  readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture | null;
  private smoothRpm = 1000;
  private smoothSpeed = 0;
  private rejectTimer = 0;
  private bgAccum = 0;
  private lastKey = '';

  constructor() {
    const geo = new THREE.PlaneGeometry(CLUSTER_W, CLUSTER_H);
    let tex: THREE.CanvasTexture | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;

    if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = TEX_W;
      canvas.height = TEX_H;
      ctx = canvas.getContext('2d');
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
    }

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: false,
      alphaTest: 0.15,
      depthWrite: true,
      toneMapped: false,
    });
    if (tex) {
      const sample = texture(tex, uv());
      // Kompensasi tipis kaca penutup instrumen (opacity ~0,12) agar angka & jarum terang tajam tanpa bloom berlebih.
      mat.colorNode = sample.rgb.mul(1.15);
      mat.opacityNode = sample.a;
    }

    this.canvas = canvas;
    this.ctx = ctx;
    this.texture = tex;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'cockpit_gauge_cluster';
    this.mesh.position.set(CLUSTER_POS[0], CLUSTER_POS[1], CLUSTER_POS[2]);
    this.mesh.rotation.order = 'YXZ';
    this.mesh.rotation.set(CLUSTER_TILT_X, Math.PI, 0);

    this.redraw({
      speedKmh: 0,
      rpm: 1000,
      gear: 1,
      auto: false,
      rejectBlinkOn: false,
    });
  }

  attach(carModel: THREE.Object3D): void {
    carModel.add(this.mesh);
  }

  detach(): void {
    this.mesh.removeFromParent();
  }

  flashShiftReject(): void {
    this.rejectTimer = 0.42;
  }

  /** Perbarui jarum & layar digital; selalu menyala (60 Hz saat kokpit, 10 Hz di kamera luar). */
  update(
    dt: number,
    speedKmh: number,
    rpm: number,
    gear: number,
    auto: boolean,
    cockpitActive: boolean,
  ): void {
    if (this.rejectTimer > 0) this.rejectTimer = Math.max(0, this.rejectTimer - dt);
    if (!this.ctx || !this.texture) return;
    if (!cockpitActive) {
      this.bgAccum += dt;
      if (this.bgAccum < 0.1) return;
      this.bgAccum = 0;
    } else {
      this.bgAccum = 0;
    }

    const alpha = 1 - Math.exp(-Math.max(0, dt) / 0.042);
    this.smoothRpm += (rpm - this.smoothRpm) * alpha;
    this.smoothSpeed += (speedKmh - this.smoothSpeed) * alpha;

    const rejectBlinkOn = this.rejectTimer > 0 && Math.floor(this.rejectTimer * 18) % 2 === 0;
    const state: CockpitGaugeState = {
      speedKmh: this.smoothSpeed,
      rpm: this.smoothRpm,
      gear,
      auto,
      rejectBlinkOn,
    };
    const key = gaugeQuantizeKey(state);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.redraw(state);
  }

  private redraw(s: CockpitGaugeState): void {
    const ctx = this.ctx;
    const tex = this.texture;
    if (!ctx || !tex || !this.canvas) return;

    ctx.clearRect(0, 0, TEX_W, TEX_H);

    // 1. Dial kiri: Speedometer analog (0..260 km/jam)
    this.drawSideSpeedo(ctx, 92, 146, 81, s.speedKmh);

    // 2. Dial kanan: Temperatur air & Bahan bakar
    this.drawSideAux(ctx, 420, 146, 81);

    // 3. Dial tengah utama (menumpuk sedikit di atas tepi dial kiri & kanan seperti GT86 asli)
    this.drawCenterTach(ctx, 258, 118, 100, s);

    tex.needsUpdate = true;
  }

  private drawDialBase(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    innerTint: string,
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#07090f';
    ctx.fill();

    const grad = ctx.createRadialGradient(cx, cy - r * 0.15, r * 0.1, cx, cy, r);
    grad.addColorStop(0, innerTint);
    grad.addColorStop(0.82, '#090c14');
    grad.addColorStop(1, '#1b2130');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(210, 220, 236, 0.34)';
    ctx.stroke();
    ctx.restore();
  }

  private drawNeedle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angleRad: number,
    len: number,
    tail: number,
    width: number,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);

    ctx.shadowColor = 'rgba(255, 66, 52, 0.75)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.moveTo(-tail, -width * 0.55);
    ctx.lineTo(len, -width * 0.18);
    ctx.lineTo(len, width * 0.18);
    ctx.lineTo(-tail, width * 0.55);
    ctx.closePath();
    ctx.fillStyle = '#ff4638';
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, 0, width * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = '#181c26';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.stroke();
    ctx.restore();
  }

  private drawSideSpeedo(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    speedKmh: number,
  ): void {
    this.drawDialBase(ctx, cx, cy, r, '#101522');
    ctx.save();
    ctx.font = '600 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const steps = 13; // 0..260 tiap 20 km/jam
    for (let i = 0; i <= steps; i++) {
      const v = i * 20;
      const a = SPEEDO_START_RAD + (v / GAUGE_MAX_SPEED_KMH) * SPEEDO_SWEEP_RAD;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const major = i % 2 === 0;
      ctx.beginPath();
      ctx.moveTo(cx + cos * (r - (major ? 13 : 9)), cy + sin * (r - (major ? 13 : 9)));
      ctx.lineTo(cx + cos * (r - 4), cy + sin * (r - 4));
      ctx.strokeStyle = major ? '#e7e4dc' : 'rgba(231,228,220,0.45)';
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.stroke();

      if (major) {
        const tx = cx + cos * (r - 24);
        const ty = cy + sin * (r - 24);
        ctx.fillStyle = 'rgba(235, 232, 224, 0.86)';
        ctx.fillText(String(v), tx, ty);
      }
    }

    ctx.fillStyle = 'rgba(255, 185, 104, 0.72)';
    ctx.font = '600 8px system-ui, sans-serif';
    ctx.fillText('km/h', cx, cy + 25);
    ctx.restore();

    this.drawNeedle(ctx, cx, cy, speedoNeedleAngleRad(speedKmh), r - 11, 12, 3.2);
  }

  private drawSideAux(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    this.drawDialBase(ctx, cx, cy, r, '#101522');
    ctx.save();
    ctx.strokeStyle = 'rgba(231, 228, 220, 0.55)';
    ctx.lineWidth = 1.6;

    // Busur atas: Fuel (E..F), busur bawah: Temp (C..H)
    for (let i = 0; i <= 4; i++) {
      const aTop = (-145 + i * 24) * (Math.PI / 180);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(aTop) * (r - 13), cy + Math.sin(aTop) * (r - 13));
      ctx.lineTo(cx + Math.cos(aTop) * (r - 5), cy + Math.sin(aTop) * (r - 5));
      ctx.stroke();

      const aBot = (145 - i * 24) * (Math.PI / 180);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(aBot) * (r - 13), cy + Math.sin(aBot) * (r - 13));
      ctx.lineTo(cx + Math.cos(aBot) * (r - 5), cy + Math.sin(aBot) * (r - 5));
      ctx.stroke();
    }

    ctx.fillStyle = '#e7e4dc';
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('E', cx - 38, cy - 28);
    ctx.fillText('F', cx + 16, cy - 48);
    ctx.fillText('C', cx - 38, cy + 28);
    ctx.fillStyle = '#ff5244';
    ctx.fillText('H', cx + 16, cy + 48);

    ctx.fillStyle = 'rgba(255, 185, 104, 0.78)';
    ctx.font = '600 8px system-ui, sans-serif';
    ctx.fillText('FUEL / TEMP', cx + 10, cy);
    ctx.restore();

    // Jarum bensin (~75%) & suhu mesin normal (~48%)
    this.drawNeedle(ctx, cx, cy - 14, (-82 * Math.PI) / 180, r * 0.52, 7, 2.4);
    this.drawNeedle(ctx, cx, cy + 14, (98 * Math.PI) / 180, r * 0.52, 7, 2.4);
  }

  private drawCenterTach(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    s: CockpitGaugeState,
  ): void {
    const shiftState = resolveShiftLightState(s.rpm, s.gear, s.rejectBlinkOn);
    const innerTint = shiftState === 'red' || shiftState === 'reject'
      ? '#271116'
      : shiftState === 'warn'
        ? '#221a12'
        : '#141926';
    this.drawDialBase(ctx, cx, cy, r, innerTint);

    ctx.save();
    // Busur zona redline (7400..9000 RPM)
    const redStart = TACH_START_RAD + (GAUGE_REDLINE_START_RPM / GAUGE_MAX_RPM) * TACH_SWEEP_RAD;
    const redEnd = TACH_START_RAD + TACH_SWEEP_RAD;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 9, redStart, redEnd);
    ctx.strokeStyle = '#ff3d33';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Busur aktif amber tipis mengikuti RPM
    const curAngle = tachNeedleAngleRad(s.rpm);
    ctx.beginPath();
    ctx.arc(cx, cy, r - 4.5, TACH_START_RAD, curAngle);
    ctx.strokeStyle = s.rpm >= GAUGE_REDLINE_START_RPM ? '#ff4a3d' : '#ffb968';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Tanda skala 0..9 (×1000 RPM)
    ctx.font = '700 14px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 18; i++) {
      const rpmVal = i * 500;
      const a = TACH_START_RAD + (rpmVal / GAUGE_MAX_RPM) * TACH_SWEEP_RAD;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const major = i % 2 === 0;
      const inRed = rpmVal >= GAUGE_REDLINE_START_RPM;
      ctx.beginPath();
      ctx.moveTo(cx + cos * (r - (major ? 17 : 11)), cy + sin * (r - (major ? 17 : 11)));
      ctx.lineTo(cx + cos * (r - 5), cy + sin * (r - 5));
      ctx.strokeStyle = inRed ? '#ff5247' : major ? '#f5f2eb' : 'rgba(245,242,235,0.45)';
      ctx.lineWidth = major ? 2.4 : 1.3;
      ctx.stroke();

      if (major) {
        const digit = i / 2;
        const tx = cx + cos * (r - 30);
        const ty = cy + sin * (r - 30);
        ctx.fillStyle = inRed ? '#ff6459' : '#f5f2eb';
        ctx.fillText(String(digit), tx, ty);
      }
    }

    ctx.fillStyle = 'rgba(243, 241, 236, 0.55)';
    ctx.font = '600 8px system-ui, sans-serif';
    ctx.fillText('x1000 r/min', cx, cy - 26);

    // Lampu shift light bulat di kanan-atas poros takometer
    if (shiftState !== 'off') {
      const color = shiftState === 'warn' ? '#ffb968' : '#ff3b30';
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(cx + 26, cy - 18, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    // Layar LCD Digital Bawah-Kanan di dalam takometer: Gigi + Kecepatan besar + MT/AT
    const lcdX = cx - 44;
    const lcdY = cy + 20;
    const lcdW = 88;
    const lcdH = 48;
    ctx.fillStyle = s.rejectBlinkOn ? 'rgba(95, 16, 18, 0.92)' : 'rgba(10, 14, 22, 0.9)';
    ctx.strokeStyle = s.rejectBlinkOn ? '#ff4a3d' : 'rgba(255, 185, 104, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(lcdX, lcdY, lcdW, lcdH, 6);
    ctx.fill();
    ctx.stroke();

    // Kotak Gigi di sisi kiri LCD
    const gearBoxX = lcdX + 5;
    const gearBoxY = lcdY + 6;
    ctx.fillStyle = s.rejectBlinkOn ? 'rgba(255, 74, 61, 0.28)' : 'rgba(255, 185, 104, 0.14)';
    ctx.strokeStyle = s.rejectBlinkOn ? '#ff4a3d' : '#ffb968';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(gearBoxX, gearBoxY, 24, 26, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = s.rejectBlinkOn ? '#ff5c52' : '#ffb968';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatGaugeGear(s.gear), gearBoxX + 12, gearBoxY + 13.5);

    // Label MT / AT di bawah kotak gigi
    ctx.fillStyle = s.auto ? 'rgba(230, 232, 238, 0.72)' : '#ffb968';
    ctx.font = '700 8.5px system-ui, sans-serif';
    ctx.fillText(s.auto ? 'AT' : 'MT', gearBoxX + 12, lcdY + 40);

    // Angka kecepatan digital utama di sisi kanan LCD
    const spdStr = String(Math.round(Math.max(0, Math.abs(s.speedKmh))));
    ctx.fillStyle = '#f7f5ef';
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(spdStr, lcdX + lcdW - 7, lcdY + 29);

    ctx.fillStyle = 'rgba(243, 241, 236, 0.62)';
    ctx.font = '600 8.5px system-ui, sans-serif';
    ctx.fillText('km/jam', lcdX + lcdW - 7, lcdY + 41);
    ctx.restore();

    // Jarum takometer digambar paling atas agar melintas rapi di depan dial
    this.drawNeedle(ctx, cx, cy, curAngle, r - 12, 16, 3.6);
  }
}
