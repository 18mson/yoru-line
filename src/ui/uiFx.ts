import { DRIVE_CONFIG } from '../physics/driveConfig';
import type { CollisionKind, NearMissEvent } from '../physics/protocol';
import type { TrafficSector } from '../traffic/director';
import { NEAR_MISS_TIERS } from '../traffic/runScore';
import type { Rank } from './rankConfig';
import { formatSectorHud } from './sectorHud';

/**
 * Satu-satunya sumber durasi/easing animasi UI (game feel).
 * Semua animasi hanya mengubah transform/opacity (dan teks saat nilai berubah),
 * dijalankan lewat requestAnimationFrame oleh `UiFx.tick()`.
 */
export const UI_FX = {
  // Menu
  menuEnterMs: 380,
  menuStaggerMs: 60,
  menuEnterOffsetPx: 60,
  menuFocusShiftPx: 12,
  menuFocusMs: 160,
  menuSheenMs: 250,
  menuSelectMs: 220,
  wipeMs: 350,
  // Countdown start
  countdownDigitMs: 700,
  countdownGoMs: 800,
  // HUD
  scoreCountUpMs: 300,
  scoreBumpMs: 260,
  nearMissPopMs: 450,
  nearMissHoldMs: 1250,
  nearMissOutMs: 220,
  nearMissLinesMs: 400,
  nearMissFloatMs: 450,
  nearMissEdgeMs: 280,
  comboBounceMs: 280,
  comboShardMs: 360,
  comboBlinkSec: 1.5,
  tachoDampSec: 0.045,
  tachoMinRpm: DRIVE_CONFIG.transmission.idleRpm,
  tachoMaxRpm: DRIVE_CONFIG.transmission.redlineRpm,
  redlineRpm: DRIVE_CONFIG.transmission.shiftLightRpm,
  gearBounceMs: 240,
  // Benturan
  hitstopMs: 80,
  hudShakeMs: 320,
  hitFlashMs: 180,
  // Hasil
  resultTotalMs: 1200,
  resultRowStartMs: 120,
  resultRowStaggerMs: 110,
  resultRowEnterMs: 300,
  resultRowCountMs: 400,
  resultGradeAtMs: 1000,
  resultGradeMs: 420,
  resultRecordAtMs: 1400,
  resultRecordMs: 380,
  resultDoneMs: 1800,
  resultShakeMs: 260,
  resultTickMinMs: 45,
} as const;

/** Hit stop benturan (ms) dipakai juga oleh physics worker. */
export const HITSTOP_MS = UI_FX.hitstopMs;

export type NearMissTier = 'normal' | 'great' | 'insane';

export function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  const inv = 1 - x;
  return 1 - inv * inv * inv;
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Overshoot standar (s = 1.70158); nilai > 1 sesaat sebelum kembali ke 1. */
export function easeOutBack(t: number, s = 1.70158): number {
  const x = clamp01(t);
  const c3 = s + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
}

/** Konversi skor tampilan count-up ease-out. */
export function countUpValue(target: number, elapsedMs: number, durationMs: number): number {
  if (!(durationMs > 0)) return target;
  return target * easeOutCubic(elapsedMs / durationMs);
}

/** Eksponensial halus untuk jarum takometer. */
export function damp(current: number, target: number, dtSec: number, tauSec: number): number {
  if (!(dtSec > 0) || !(tauSec > 0)) return target;
  return current + (target - current) * (1 - Math.exp(-dtSec / tauSec));
}

/** Tingkat near miss menurut jarak OBB (cm), diturunkan dari ambang bonus runScore. */
export function nearMissTierForGap(gapCm: number): NearMissTier {
  if (gapCm <= NEAR_MISS_TIERS[0].maxCm) return 'insane';
  if (gapCm <= NEAR_MISS_TIERS[1].maxCm) return 'great';
  return 'normal';
}

/** Offset getaran layar (px) yang meluruh; 0 di luar durasi. */
export function shakeOffset(ageMs: number, durationMs: number, ampPx: number): { x: number; y: number } {
  if (!(durationMs > 0) || ageMs < 0 || ageMs >= durationMs) return { x: 0, y: 0 };
  const decay = (1 - ageMs / durationMs) ** 2;
  const t = ageMs * 0.09;
  return {
    x: Math.sin(t * 1.7 + 0.3) * ampPx * decay,
    y: Math.sin(t * 2.3 + 1.1) * ampPx * decay,
  };
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const fmtInt = (n: number): string => Math.floor(Math.max(0, n)).toLocaleString('id-ID');
const fmt1 = (n: number): string => n.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtMult = (n: number): string => {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
};
export function formatScore(n: number): string { return fmtInt(n); }
export function formatDistanceKm(km: number): string { return `${fmt1(km)} km`; }
export function formatMultiplier(n: number): string { return `×${fmtMult(n)}`; }

export interface ResultData {
  score: number;
  distanceM: number;
  peakSpeedKmh: number;
  nearMisses: number;
  closestNearMissCm: number | null;
  peakMultiplier: number;
  impactKmh: number;
  grade: Rank;
  newRecord: boolean;
  recordDelta: number;
}

export interface UiSoundPort {
  tick(): void;
  countdown(value: 3 | 2 | 1 | 'go'): void;
  nearMiss(tier: NearMissTier): void;
  comboBreak(): void;
  menuMove(): void;
  menuSelect(): void;
  stamp(): void;
  record(): void;
}

export interface UiFxOptions {
  sound?: UiSoundPort;
  /** Dipanggil saat near miss INSANE untuk guncangan kamera kecil. */
  onInsaneNearMiss?: () => void;
}

interface Anim {
  start: number;
  dur: number;
  step: (p: number) => void;
  done?: () => void;
}

interface MenuItemState {
  enterX: number;
  focusX: number;
  scale: number;
  focusGen: number;
  scaleGen: number;
}

const MENU_START_X = -UI_FX.menuEnterOffsetPx;
const SHEEN_START_PX = -140;
const SHEEN_END_PX = 560;

const SPEED_LINES: readonly { deg: number; drift: number }[] = [
  { deg: -18, drift: -60 },
  { deg: -24, drift: -84 },
  { deg: 18, drift: 60 },
  { deg: -10, drift: -48 },
];

const SHARD_PATHS: readonly { x: number; y: number; rot: number }[] = [
  { x: -70, y: -42, rot: -110 },
  { x: -34, y: 48, rot: 80 },
  { x: -96, y: 8, rot: -60 },
  { x: 68, y: -40, rot: 120 },
  { x: 42, y: 50, rot: -85 },
  { x: 98, y: 6, rot: 65 },
];

export class UiFx {
  private readonly sound?: UiSoundPort;
  private readonly onInsaneNearMiss?: () => void;
  private reduced: boolean;
  private shakeAllowed = true;
  private flashAllowed = true;

  private readonly anims: Anim[] = [];

  // --- elemen HUD/kontrol ---
  private readonly hudShakeEl = $('hudShake');
  private readonly scoreEl = $('score');
  private readonly distEl = $('dist');
  private readonly peakEl = $('peak');
  private readonly sectorNameEl = $('sectorName');
  private readonly sectorDistEl = $('sectorDist');
  private readonly hudBestEl = $('hudBest');
  private readonly comboFxEl = $('comboFx');
  private readonly comboMainEl = $('comboMain');
  private readonly comboTextEl = $('comboText');
  private readonly comboFillEl = $('comboFill');
  private readonly comboShardEls: HTMLElement[];
  private readonly nearToastEl = $('nearToast');
  private readonly nearTierEl = $('nearTier');
  private readonly toastGapEl = $('toastGap');
  private readonly toastBonusEl = $('toastBonus');
  private readonly speedLineEls: HTMLElement[];
  private readonly floatEls: HTMLElement[];
  private readonly edgeFlashEl = $('edgeFlash');
  private readonly hitFlashEl = $('hitFlash');
  private readonly tachoEl = $('tacho');
  private readonly needleEl = $('needle');
  private readonly tachoRedEl = $('tachoRed');
  private readonly tachoRedGlowEl = $('tachoRedGlow');
  private readonly spdEl = $('spd');
  private readonly gearEl = $('gear');
  private readonly transModeEl = $('transMode');
  private readonly shiftLightEl = $('shiftLight');
  private readonly selectFlashEl = $('selectFlash');
  private readonly wipeEl = $('wipe');
  private readonly countdownEl = $('countdown');
  private readonly countdownNumEl = $('countdownNum');
  private readonly runEndEl = $('runEnd');
  private readonly resultShakeEl = $('resultShake');
  private readonly endScoreEl = $('endScore');
  private readonly runEndWhyEl = $('runEndWhy');
  private readonly newRecordEl = $('newRecord');
  private readonly recordDeltaEl = $('recordDelta');
  private readonly endGradeEl = $('endGrade');
  private readonly skipHintEl = $('resultSkipHint');
  private readonly resRowEls: HTMLElement[];
  private readonly resRowValueEls: HTMLElement[];

  // --- skor ---
  private scoreTarget = 0;
  private scoreShown = 0;
  private scoreAnim: { from: number; to: number; start: number } | null = null;
  private scoreText = '';

  // --- kombo ---
  private comboMultiplier = -1;
  private comboActive = false;
  private comboShardGen = 0;
  private comboBounceGen = 0;
  private comboBlinkOpacity = -1;

  // --- near miss ---
  private nearGen = 0;
  private lineGen = 0;
  private floatIdx = 0;
  private floatGen = 0;

  // --- getaran HUD ---
  private hudShakeStart = -1;
  private hudShakeDur = 0;
  private hudShakeAmp = 0;

  // --- takometer ---
  private smoothRpm = 1000;
  private needleAngle = -999;
  private speedText = '';
  private gearText = '';
  private gearGen = 0;
  private transModeText = '';
  private shiftLightState = '';
  private rejectGen = 0;
  private redOpacity = -1;
  private redGlowOpacity = -1;
  private redActive = false;

  // --- menu ---
  private readonly menuStates = new WeakMap<HTMLElement, MenuItemState>();
  private menuSelecting = false;

  // --- countdown ---
  private countdownActive = false;
  private countdownStart = 0;
  private countdownIndex = -1;
  private countdownDone: (() => void) | null = null;

  // --- hasil ---
  private resultData: ResultData | null = null;
  private resultStart = 0;
  private resultActive = false;
  private resultDone = true;
  private resultGen = 0;
  private resultTotalDone = false;
  private resultRowsDone = false;
  private stampFired = false;
  private recordStarted = false;
  private lastTickAt = -1e9;

  constructor(options: UiFxOptions = {}) {
    this.sound = options.sound;
    this.onInsaneNearMiss = options.onInsaneNearMiss;
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reduced = mq?.matches ?? false;
    mq?.addEventListener?.('change', (e) => { this.reduced = e.matches; });

    this.comboShardEls = Array.from($('comboShards').children) as HTMLElement[];
    this.speedLineEls = Array.from($('speedLines').children) as HTMLElement[];
    this.floatEls = Array.from($('scoreFloats').children) as HTMLElement[];
    this.resRowEls = Array.from(this.runEndEl.querySelectorAll<HTMLElement>('.resRow'));
    this.resRowValueEls = this.resRowEls.map((row) => row.querySelector<HTMLElement>('dd') ?? row);
  }

  get reducedMotion(): boolean { return this.reduced; }
  get isResultDone(): boolean { return this.resultDone; }
  get isMenuSelecting(): boolean { return this.menuSelecting; }
  now(): number { return performance.now(); }

  setShakeAllowed(allowed: boolean): void {
    this.shakeAllowed = allowed;
    if (!allowed && this.hudShakeStart >= 0) {
      this.hudShakeStart = -1;
      this.hudShakeEl.style.transform = '';
    }
  }
  setFlashAllowed(allowed: boolean): void { this.flashAllowed = allowed; }

  private addAnim(dur: number, step: (p: number) => void, done?: () => void, start = this.now()): void {
    this.anims.push({ start, dur: Math.max(1, dur), step, done });
  }

  /** Dipanggil sekali per frame dari loop utama. */
  tick(): void {
    const now = performance.now();
    this.tickAnims(now);
    this.tickScore(now);
    this.tickHudShake(now);
    this.tickCountdown(now);
    this.tickResult(now);
  }

  private tickAnims(now: number): void {
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      const p = clamp01((now - a.start) / a.dur);
      a.step(p);
      if (p >= 1) {
        this.anims.splice(i, 1);
        a.done?.();
      }
    }
  }

  // ===================== MENU =====================

  private menuState(el: HTMLElement): MenuItemState {
    let st = this.menuStates.get(el);
    if (!st) {
      st = { enterX: 0, focusX: 0, scale: 1, focusGen: 0, scaleGen: 0 };
      this.menuStates.set(el, st);
    }
    return st;
  }

  private applyMenuTransform(el: HTMLElement): void {
    const st = this.menuState(el);
    el.style.transform = `translateX(${(st.enterX + st.focusX).toFixed(2)}px) scale(${st.scale.toFixed(3)})`;
  }

  /** Judul lalu tombol meluncur dari kiri dengan jeda 60 ms per item. */
  animateMenuIn(items: readonly HTMLElement[]): void {
    const now = this.now();
    items.forEach((el, i) => {
      const st = this.menuState(el);
      st.enterX = this.reduced ? 0 : MENU_START_X;
      st.focusX = 0;
      st.scale = 1;
      st.focusGen++;
      st.scaleGen++;
      el.style.opacity = this.reduced ? '1' : '0';
      this.applyMenuTransform(el);
      if (this.reduced) return;
      this.addAnim(UI_FX.menuEnterMs, (p) => {
        const e = easeOutCubic(p);
        st.enterX = MENU_START_X * (1 - e);
        this.applyMenuTransform(el);
        el.style.opacity = e.toFixed(3);
      }, () => {
        st.enterX = 0;
        this.applyMenuTransform(el);
        el.style.opacity = '1';
      }, now + i * UI_FX.menuStaggerMs);
    });
  }

  menuMoveSound(): void { this.sound?.menuMove(); }

  /** Fokus: geser 12 px, jadi kuning (lewat class .focus), kilau menyapu 250 ms. */
  setMenuFocus(el: HTMLElement, focused: boolean): void {
    const st = this.menuState(el);
    el.classList.toggle('focus', focused);
    const gen = ++st.focusGen;
    const targetX = focused && !this.reduced ? UI_FX.menuFocusShiftPx : 0;
    if (this.reduced) {
      st.focusX = 0;
      this.applyMenuTransform(el);
      return;
    }
    const from = st.focusX;
    this.addAnim(UI_FX.menuFocusMs, (p) => {
      if (st.focusGen !== gen) return;
      st.focusX = from + (targetX - from) * easeOutCubic(p);
      this.applyMenuTransform(el);
    }, () => {
      if (st.focusGen !== gen) return;
      st.focusX = targetX;
      this.applyMenuTransform(el);
    });
    if (focused) this.playMenuSheen(el);
  }

  private playMenuSheen(el: HTMLElement): void {
    if (this.reduced) return;
    const sheen = el.querySelector<HTMLElement>('.sheen');
    if (!sheen) return;
    sheen.style.opacity = '1';
    this.addAnim(UI_FX.menuSheenMs, (p) => {
      const x = SHEEN_START_PX + (SHEEN_END_PX - SHEEN_START_PX) * easeOutCubic(p);
      sheen.style.transform = `translateX(${x.toFixed(1)}px) skewX(-18deg)`;
      sheen.style.opacity = (p < 0.85 ? 1 : (1 - p) / 0.15).toFixed(2);
    }, () => {
      sheen.style.opacity = '0';
      sheen.style.transform = `translateX(${SHEEN_START_PX}px) skewX(-18deg)`;
    });
  }

  /**
   * Pilih: tombol skala 0.95→1, flash putih, wipe miring 350 ms.
   * `action` dijalankan saat wipe menutup layar (titik tengah).
   */
  selectMenuButton(el: HTMLElement, action: () => void, done?: () => void): void {
    if (this.menuSelecting) return;
    this.menuSelecting = true;
    this.sound?.menuSelect();
    const finish = (): void => {
      this.menuSelecting = false;
      done?.();
    };
    if (this.reduced) {
      action();
      finish();
      return;
    }
    const st = this.menuState(el);
    const scaleGen = ++st.scaleGen;
    st.scale = 0.95;
    this.applyMenuTransform(el);
    this.addAnim(UI_FX.menuSelectMs, (p) => {
      if (st.scaleGen !== scaleGen) return;
      st.scale = 0.95 + 0.05 * easeOutCubic(p);
      this.applyMenuTransform(el);
    }, () => {
      if (st.scaleGen !== scaleGen) return;
      st.scale = 1;
      this.applyMenuTransform(el);
    });

    const flash = this.selectFlashEl;
    this.addAnim(UI_FX.menuSelectMs, (p) => {
      const o = p < 0.3 ? p / 0.3 : 1 - (p - 0.3) / 0.7;
      flash.style.opacity = (clamp01(o) * 0.85).toFixed(3);
    }, () => { flash.style.opacity = '0'; });

    const wipe = this.wipeEl;
    let fired = false;
    this.addAnim(UI_FX.wipeMs, (p) => {
      wipe.style.opacity = '1';
      wipe.style.transform = `translateX(${(-120 + 240 * p).toFixed(2)}vw)`;
      if (!fired && p >= 0.5) {
        fired = true;
        action();
      }
    }, () => {
      wipe.style.opacity = '0';
      wipe.style.transform = 'translateX(-120vw)';
      finish();
    });
  }

  // ===================== COUNTDOWN =====================

  startCountdown(onDone: () => void): void {
    this.countdownActive = true;
    this.countdownStart = this.now();
    this.countdownIndex = -1;
    this.countdownDone = onDone;
    this.countdownEl.hidden = false;
    this.updateCountdown(this.countdownStart);
  }

  cancelCountdown(): void {
    this.countdownActive = false;
    this.countdownDone = null;
    this.countdownEl.hidden = true;
  }

  private tickCountdown(now: number): void {
    if (!this.countdownActive) return;
    this.updateCountdown(now);
  }

  private updateCountdown(now: number): void {
    const elapsed = now - this.countdownStart;
    const digit = UI_FX.countdownDigitMs;
    const go = UI_FX.countdownGoMs;
    const total = digit * 3 + go;
    if (elapsed >= total) {
      this.countdownActive = false;
      this.countdownEl.hidden = true;
      const cb = this.countdownDone;
      this.countdownDone = null;
      cb?.();
      return;
    }
    const idx = elapsed < digit * 3 ? Math.floor(elapsed / digit) : 3;
    const local = elapsed - (idx < 3 ? idx * digit : digit * 3);
    const dur = idx < 3 ? digit : go;
    const p = clamp01(local / dur);
    if (idx !== this.countdownIndex) {
      this.countdownIndex = idx;
      this.countdownNumEl.textContent = idx < 3 ? String(3 - idx) : 'GO';
      this.countdownEl.dataset.go = idx === 3 ? '1' : '0';
      if (idx < 3) this.sound?.countdown((3 - idx) as 3 | 2 | 1);
      else this.sound?.countdown('go');
    }
    if (this.reduced) {
      this.countdownNumEl.style.transform = 'scale(1)';
      this.countdownNumEl.style.opacity = '1';
      return;
    }
    const fall = easeOutCubic(Math.min(1, p / 0.45));
    const scale = 2 - fall;
    const opacity = p < 0.08 ? p / 0.08 : p > 0.82 ? 1 - (p - 0.82) / 0.18 : 1;
    this.countdownNumEl.style.transform = `scale(${scale.toFixed(3)})`;
    this.countdownNumEl.style.opacity = clamp01(opacity).toFixed(3);
  }

  // ===================== HUD =====================

  setBestScore(best: number): void {
    const text = fmtInt(best);
    if (this.hudBestEl.textContent !== text) this.hudBestEl.textContent = text;
  }

  setDistanceAndPeak(distanceM: number, peakSpeedKmh: number): void {
    const dist = formatDistanceKm(distanceM / 1000);
    if (this.distEl.textContent !== dist) this.distEl.textContent = dist;
    const peak = `${Math.round(peakSpeedKmh)} km/jam`;
    if (this.peakEl.textContent !== peak) this.peakEl.textContent = peak;
  }

  setSector(sector: TrafficSector, remainingM: number, nextSector: TrafficSector): void {
    const { name, dist } = formatSectorHud(sector, remainingM, nextSector);
    if (this.sectorNameEl.textContent !== name) this.sectorNameEl.textContent = name;
    if (this.sectorDistEl.textContent !== dist) this.sectorDistEl.textContent = dist;
  }

  private writeScore(value: number): void {
    const text = fmtInt(value);
    if (text !== this.scoreText) {
      this.scoreText = text;
      this.scoreEl.textContent = text;
    }
  }

  setScoreTarget(target: number): void {
    if (!Number.isFinite(target)) return;
    const t = Math.max(0, target);
    if (t === this.scoreTarget) return;
    const now = this.now();
    if (t < this.scoreTarget || t === 0) {
      this.scoreTarget = t;
      this.scoreShown = t;
      this.scoreAnim = null;
      this.writeScore(t);
      return;
    }
    this.scoreTarget = t;
    this.scoreAnim = { from: this.scoreShown, to: t, start: now };
  }

  private tickScore(now: number): void {
    const anim = this.scoreAnim;
    if (!anim) return;
    const p = clamp01((now - anim.start) / UI_FX.scoreCountUpMs);
    this.scoreShown = anim.from + (anim.to - anim.from) * easeOutCubic(p);
    this.writeScore(this.scoreShown);
    if (p >= 1) {
      this.scoreShown = anim.to;
      this.scoreAnim = null;
      this.writeScore(this.scoreShown);
    }
  }

  private bumpScore(): void {
    if (this.reduced) return;
    const now = this.now();
    this.addAnim(UI_FX.scoreBumpMs, (p) => {
      const s = 1 + 0.18 * (1 - easeOutCubic(p));
      this.scoreEl.style.transform = `scale(${s.toFixed(3)})`;
    }, () => { this.scoreEl.style.transform = ''; }, now);
  }

  /** Update seluruh state kombo: teks, bar waktu, kedip 1,5 dtk terakhir, pecah saat habis. */
  updateCombo(multiplier: number, remaining: number, duration: number, crashed: boolean): void {
    const now = this.now();
    const active = !crashed && remaining > 0 && multiplier > 1.001;
    let raised = false;
    if (multiplier !== this.comboMultiplier) {
      raised = this.comboMultiplier >= 0 && multiplier > this.comboMultiplier + 0.001;
      this.comboMultiplier = multiplier;
      const text = formatMultiplier(multiplier);
      if (this.comboTextEl.textContent !== text) this.comboTextEl.textContent = text;
    }
    if (active && !this.comboActive) {
      this.comboActive = true;
      this.comboShardGen++;
      this.comboBounceGen++;
      this.comboFxEl.style.opacity = '1';
      this.comboMainEl.style.opacity = '1';
      this.comboMainEl.style.transform = '';
      this.comboFillEl.parentElement!.style.opacity = '1';
      for (const shard of this.comboShardEls) shard.style.opacity = '0';
    }
    if (raised && active) this.bounceCombo(now);
    if (active) {
      const frac = duration > 0 ? clamp01(remaining / duration) : 0;
      this.comboFillEl.style.transform = `scaleX(${frac.toFixed(3)})`;
      let blink = 1;
      if (!this.reduced && remaining <= UI_FX.comboBlinkSec) {
        blink = 0.55 + 0.45 * Math.abs(Math.sin(remaining * Math.PI * 3));
      }
      if (Math.abs(blink - this.comboBlinkOpacity) > 0.02) {
        this.comboBlinkOpacity = blink;
        this.comboMainEl.style.opacity = blink.toFixed(2);
        this.comboFillEl.parentElement!.style.opacity = blink.toFixed(2);
      }
    } else if (this.comboActive) {
      this.comboActive = false;
      this.shatterCombo(now);
    }
  }

  private bounceCombo(now: number): void {
    if (this.reduced || !this.comboActive) return;
    const gen = ++this.comboBounceGen;
    this.addAnim(UI_FX.comboBounceMs, (p) => {
      if (gen !== this.comboBounceGen) return;
      const s = 1 + 0.32 * (1 - easeOutBack(p));
      this.comboMainEl.style.transform = `scale(${s.toFixed(3)})`;
    }, () => {
      if (gen === this.comboBounceGen) this.comboMainEl.style.transform = '';
    }, now);
  }

  private shatterCombo(now: number): void {
    this.comboBounceGen++;
    const gen = ++this.comboShardGen;
    this.comboMainEl.style.transform = '';
    this.sound?.comboBreak();
    if (this.reduced) {
      this.comboMainEl.style.opacity = '0';
      this.comboFillEl.parentElement!.style.opacity = '0';
      this.comboFxEl.style.opacity = '0';
      return;
    }
    this.comboMainEl.style.opacity = '0';
    this.comboFillEl.parentElement!.style.opacity = '0';
    this.comboFxEl.style.opacity = '1';
    this.addAnim(UI_FX.comboShardMs, (p) => {
      if (gen !== this.comboShardGen) return;
      const e = easeOutCubic(p);
      for (let i = 0; i < this.comboShardEls.length; i++) {
        const path = SHARD_PATHS[i % SHARD_PATHS.length];
        const shard = this.comboShardEls[i];
        const x = path.x * e;
        const y = path.y * e + 40 * p * p;
        const rot = path.rot * e;
        shard.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scale(${(1 - 0.4 * p).toFixed(2)})`;
        shard.style.opacity = (1 - easeOutCubic(p)).toFixed(3);
      }
    }, () => {
      if (gen !== this.comboShardGen) return;
      for (const shard of this.comboShardEls) shard.style.opacity = '0';
      if (!this.comboActive) this.comboFxEl.style.opacity = '0';
    }, now);
  }

  // ===================== NEAR MISS =====================

  showNearMiss(ev: NearMissEvent): void {
    const now = this.now();
    const tier = nearMissTierForGap(ev.gapCm);
    const gen = ++this.nearGen;
    this.nearToastEl.dataset.tier = tier;
    this.nearTierEl.textContent = tier === 'insane' ? 'INSANE' : tier === 'great' ? 'GREAT' : '';
    this.nearTierEl.hidden = tier === 'normal';
    this.toastGapEl.textContent = `${ev.gapCm} cm`;
    this.toastBonusEl.textContent = `+${fmtInt(ev.bonus)}`;

    const pop = UI_FX.nearMissPopMs;
    const hold = UI_FX.nearMissHoldMs;
    const out = UI_FX.nearMissOutMs;
    const total = pop + hold + out;
    this.addAnim(total, (p) => {
      if (gen !== this.nearGen) return;
      const t = p * total;
      if (this.reduced) {
        this.nearToastEl.style.transform = 'translate(-50%, 0) scale(1)';
        this.nearToastEl.style.opacity = t < pop + hold + out ? '1' : '0';
        return;
      }
      let scale = 1;
      let opacity = 1;
      let ty = 0;
      if (t < pop) {
        const q = t / pop;
        if (!this.reduced) scale = 1 + 0.6 * (1 - easeOutBack(q));
        opacity = clamp01(q / 0.22);
      } else if (t > pop + hold) {
        const q = (t - pop - hold) / out;
        opacity = 1 - easeOutCubic(q);
        if (!this.reduced) ty = -6 * easeOutCubic(q);
      }
      this.nearToastEl.style.transform = `translate(-50%, ${ty.toFixed(2)}px) scale(${scale.toFixed(3)})`;
      this.nearToastEl.style.opacity = clamp01(opacity).toFixed(3);
    }, () => {
      if (gen !== this.nearGen) return;
      this.nearToastEl.style.opacity = '0';
      this.nearToastEl.style.transform = 'translate(-50%, -6px) scale(1)';
    }, now);

    this.flashSpeedLines(now, gen);
    this.spawnScoreFloat(ev, gen, now);
    if (tier === 'insane') {
      this.flashEdge(now);
      if (this.shakeAllowed && !this.reduced) this.shakeHud(7, UI_FX.hudShakeMs);
      this.onInsaneNearMiss?.();
    }
    this.sound?.nearMiss(tier);
  }

  private flashSpeedLines(now: number, nearGen: number): void {
    const gen = ++this.lineGen;
    const lines = this.speedLineEls;
    if (this.reduced) {
      for (const el of lines) el.style.opacity = '0';
      return;
    }
    this.addAnim(UI_FX.nearMissLinesMs, (p) => {
      if (gen !== this.lineGen || nearGen !== this.nearGen) return;
      const opacity = p < 0.15 ? p / 0.15 : 1 - easeOutCubic((p - 0.15) / 0.85);
      for (let i = 0; i < lines.length; i++) {
        const cfg = SPEED_LINES[i % SPEED_LINES.length];
        const e = easeOutCubic(p);
        const tx = cfg.drift * e;
        const sx = 0.25 + 1.15 * e;
        lines[i].style.transform = `rotate(${cfg.deg}deg) translateX(${tx.toFixed(1)}px) scaleX(${sx.toFixed(3)})`;
        lines[i].style.opacity = clamp01(opacity * 0.9).toFixed(3);
      }
    }, () => {
      if (gen !== this.lineGen) return;
      for (const el of lines) el.style.opacity = '0';
    }, now);
  }

  private flashEdge(now: number): void {
    if (this.reduced) return;
    const el = this.edgeFlashEl;
    this.addAnim(UI_FX.nearMissEdgeMs, (p) => {
      const o = p < 0.25 ? p / 0.25 : 1 - easeOutCubic((p - 0.25) / 0.75);
      el.style.opacity = (clamp01(o) * 0.9).toFixed(3);
    }, () => { el.style.opacity = '0'; }, now);
  }

  private spawnScoreFloat(ev: NearMissEvent, nearGen: number, now: number): void {
    if (this.reduced || this.floatEls.length === 0) return;
    const gen = ++this.floatGen;
    const toastRect = this.nearToastEl.getBoundingClientRect();
    const scoreRect = this.scoreEl.getBoundingClientRect();
    const sx = toastRect.left + toastRect.width / 2;
    const sy = toastRect.top + toastRect.height * 0.72;
    const ex = scoreRect.left + scoreRect.width / 2;
    const ey = scoreRect.top + scoreRect.height / 2;
    const el = this.floatEls[this.floatIdx++ % this.floatEls.length];
    el.textContent = `+${fmtInt(ev.bonus)}`;
    el.style.opacity = '1';
    let bumped = false;
    this.addAnim(UI_FX.nearMissFloatMs, (p) => {
      if (gen !== this.floatGen || nearGen !== this.nearGen) return;
      const e = easeInOutCubic(p);
      const x = sx + (ex - sx) * e;
      const y = sy + (ey - sy) * e;
      const scale = 1 - 0.35 * e;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      el.style.opacity = (p < 0.08 ? p / 0.08 : p > 0.85 ? (1 - p) / 0.15 : 1).toFixed(3);
      if (!bumped && p >= 0.92) {
        bumped = true;
        this.bumpScore();
      }
    }, () => {
      el.style.opacity = '0';
      if (!bumped && gen === this.floatGen) this.bumpScore();
    }, now);
  }

  // ===================== TAKOMETER =====================

  setDrive(input: { speedKmh: number; gear: number; rpm: number; dt: number; auto?: boolean }): void {
    const speedText = String(Math.round(input.speedKmh));
    if (speedText !== this.speedText) {
      this.speedText = speedText;
      this.spdEl.textContent = speedText;
    }
    const gearText = input.gear < 0 ? 'R' : input.gear === 0 ? 'N' : String(input.gear);
    if (gearText !== this.gearText) {
      const hadGear = this.gearText !== '';
      this.gearText = gearText;
      this.gearEl.textContent = gearText;
      if (hadGear) this.bounceGear();
    }
    if (input.auto !== undefined) {
      const modeText = input.auto ? 'AT' : 'MT';
      if (modeText !== this.transModeText) {
        this.transModeText = modeText;
        this.transModeEl.textContent = modeText;
        this.transModeEl.dataset.mode = modeText;
      }
    }
    const targetRpm = Math.max(UI_FX.tachoMinRpm, Math.min(UI_FX.tachoMaxRpm, input.rpm));
    this.smoothRpm = this.reduced
      ? targetRpm
      : damp(this.smoothRpm, targetRpm, Math.max(0, input.dt), UI_FX.tachoDampSec);
    const frac = clamp01((this.smoothRpm - UI_FX.tachoMinRpm) / (UI_FX.tachoMaxRpm - UI_FX.tachoMinRpm));
    const angle = Math.round((225 + 270 * frac) * 10) / 10;
    if (angle !== this.needleAngle) {
      this.needleAngle = angle;
      this.needleEl.style.transform = `rotate(${angle.toFixed(1)}deg)`;
    }
    const redActive = this.smoothRpm >= UI_FX.redlineRpm;
    if (redActive !== this.redActive) {
      this.redActive = redActive;
      this.tachoEl.classList.toggle('redline', redActive);
    }
    const now = this.now();
    const nearRedline = input.rpm >= DRIVE_CONFIG.transmission.revLimiterTriggerRpm;
    const blinkOn = Math.floor(now / 75) % 2 === 0;
    const nextLight = nearRedline ? (blinkOn ? 'red' : '') : redActive ? 'warn' : '';
    if (nextLight !== this.shiftLightState) {
      this.shiftLightState = nextLight;
      this.shiftLightEl.classList.toggle('warn', nextLight === 'warn');
      this.shiftLightEl.classList.toggle('red', nextLight === 'red');
    }
    const pulse = redActive && !this.reduced ? 0.5 + 0.5 * Math.abs(Math.sin(now * 0.009)) : 0;
    const redArc = redActive ? 1 : 0.35;
    const redGlow = redActive ? 0.45 + 0.55 * pulse : 0;
    if (Math.abs(redArc - this.redOpacity) > 0.02) {
      this.redOpacity = redArc;
      this.tachoRedEl.style.opacity = redArc.toFixed(2);
    }
    if (Math.abs(redGlow - this.redGlowOpacity) > 0.02) {
      this.redGlowOpacity = redGlow;
      this.tachoRedGlowEl.style.opacity = redGlow.toFixed(2);
    }
  }

  flashShiftReject(): void {
    const gen = ++this.rejectGen;
    const now = this.now();
    this.addAnim(320, (p) => {
      if (gen !== this.rejectGen) return;
      const blink = Math.floor(p * 4) % 2 === 0;
      this.gearEl.classList.toggle('reject', blink);
    }, () => {
      if (gen === this.rejectGen) this.gearEl.classList.remove('reject');
    }, now);
  }

  private bounceGear(): void {
    if (this.reduced) return;
    const gen = ++this.gearGen;
    const now = this.now();
    this.addAnim(UI_FX.gearBounceMs, (p) => {
      if (gen !== this.gearGen) return;
      const s = 1 + 0.38 * (1 - easeOutBack(p));
      this.gearEl.style.transform = `scale(${s.toFixed(3)})`;
    }, () => {
      if (gen === this.gearGen) this.gearEl.style.transform = '';
    }, now);
  }

  // ===================== BENTURAN =====================

  private shakeHud(ampPx: number, durationMs: number): void {
    const now = this.now();
    const current = this.hudShakeStart >= 0 ? this.hudShakeAmp * Math.max(0, 1 - (now - this.hudShakeStart) / this.hudShakeDur) : 0;
    this.hudShakeAmp = Math.max(ampPx, current);
    this.hudShakeDur = durationMs;
    this.hudShakeStart = now;
  }

  private tickHudShake(now: number): void {
    if (this.hudShakeStart < 0) return;
    const age = now - this.hudShakeStart;
    if (age >= this.hudShakeDur) {
      this.hudShakeStart = -1;
      this.hudShakeEl.style.transform = '';
      return;
    }
    const o = shakeOffset(age, this.hudShakeDur, this.hudShakeAmp);
    this.hudShakeEl.style.transform = `translate(${o.x.toFixed(2)}px, ${o.y.toFixed(2)}px)`;
  }

  triggerCollision(kind: CollisionKind, impactKmh: number): void {
    const now = this.now();
    if (kind === 'scrape') {
      if (this.shakeAllowed && !this.reduced) this.shakeHud(2.5, 160);
      return;
    }
    if (this.flashAllowed && !this.reduced) {
      const el = this.hitFlashEl;
      this.addAnim(UI_FX.hitFlashMs, (p) => {
        const o = p < 0.18 ? p / 0.18 : 1 - easeOutCubic((p - 0.18) / 0.82);
        el.style.opacity = (clamp01(o) * 0.8).toFixed(3);
      }, () => { el.style.opacity = '0'; }, now);
    }
    if (this.shakeAllowed && !this.reduced) {
      const k = clamp01(Math.abs(impactKmh) / 85);
      this.shakeHud(6 + 9 * k, UI_FX.hudShakeMs);
    }
  }

  // ===================== HASIL =====================

  private resultRowCount(i: number, d: ResultData, p: number): number {
    switch (i) {
      case 0: return d.distanceM / 1000 * p;
      case 1: return d.peakSpeedKmh * p;
      case 2: return d.nearMisses * p;
      case 3: return (d.closestNearMissCm ?? 0) * p;
      case 4: return d.peakMultiplier * p;
      default: return 0;
    }
  }

  private resultReason(d: ResultData): string {
    const kmh = Math.round(Math.max(0, d.impactKmh));
    return kmh > 0 ? `Tabrakan ${kmh} km/jam` : 'Tabrakan';
  }

  private writeResultRow(i: number, d: ResultData, p: number): void {
    const el = this.resRowValueEls[i];
    let text: string;
    switch (i) {
      case 0: text = formatDistanceKm(this.resultRowCount(0, d, p)); break;
      case 1: text = `${Math.round(this.resultRowCount(1, d, p))} km/jam`; break;
      case 2: text = `${Math.round(this.resultRowCount(2, d, p))}`; break;
      case 3: text = d.closestNearMissCm === null ? '—' : `${Math.round(this.resultRowCount(3, d, p))} cm`; break;
      case 4: text = formatMultiplier(this.resultRowCount(4, d, p)); break;
      default: text = this.resultReason(d); break;
    }
    if (el.textContent !== text) el.textContent = text;
  }

  private writeResultFinalRow(i: number, d: ResultData): void {
    const el = this.resRowValueEls[i];
    let text: string;
    switch (i) {
      case 0: text = formatDistanceKm(d.distanceM / 1000); break;
      case 1: text = `${Math.round(d.peakSpeedKmh)} km/jam`; break;
      case 2: text = `${d.nearMisses}`; break;
      case 3: text = d.closestNearMissCm === null ? '—' : `${d.closestNearMissCm} cm`; break;
      case 4: text = formatMultiplier(d.peakMultiplier); break;
      default: text = this.resultReason(d); break;
    }
    if (el.textContent !== text) el.textContent = text;
  }

  private writeResultScoreFinal(d: ResultData): void {
    const text = fmtInt(d.score);
    if (this.endScoreEl.textContent !== text) this.endScoreEl.textContent = text;
  }

  private maybeTick(now: number): void {
    if (!this.sound) return;
    if (now - this.lastTickAt < UI_FX.resultTickMinMs) return;
    this.lastTickAt = now;
    this.sound.tick();
  }

  showResult(data: ResultData): void {
    const now = this.now();
    const gen = ++this.resultGen;
    this.resultData = data;
    this.resultStart = now;
    this.resultActive = true;
    this.resultDone = false;
    this.resultTotalDone = false;
    this.resultRowsDone = false;
    this.stampFired = false;
    this.recordStarted = false;
    this.lastTickAt = now - UI_FX.resultTickMinMs;
    this.runEndEl.hidden = false;

    this.runEndWhyEl.textContent = `Tabrakan keras ${Math.round(data.impactKmh)} km/jam`;
    if (this.resRowValueEls[5]) this.resRowValueEls[5].textContent = this.resultReason(data);
    this.endGradeEl.textContent = data.grade;
    this.newRecordEl.hidden = true;
    this.recordDeltaEl.textContent = fmtInt(data.recordDelta);
    this.skipHintEl.style.opacity = '1';

    if (this.reduced) {
      this.finishResult(gen);
      return;
    }

    this.endScoreEl.textContent = '0';
    this.endScoreEl.style.transform = '';
    this.endGradeEl.style.opacity = '0';
    this.endGradeEl.style.transform = 'scale(3)';
    this.resultShakeEl.style.transform = '';
    for (let i = 0; i < this.resRowEls.length; i++) {
      this.resRowEls[i].style.transform = 'translateX(-40px)';
      this.resRowEls[i].style.opacity = '0';
      this.writeResultRow(i, data, 0);
    }
  }

  private finishResult(gen: number): void {
    if (gen !== this.resultGen || !this.resultData) return;
    const d = this.resultData;
    this.resultActive = false;
    this.resultDone = true;
    this.endScoreEl.textContent = fmtInt(d.score);
    this.endScoreEl.style.transform = '';
    this.endGradeEl.style.transform = 'scale(1)';
    this.endGradeEl.style.opacity = '1';
    for (let i = 0; i < this.resRowEls.length; i++) {
      this.resRowEls[i].style.transform = '';
      this.resRowEls[i].style.opacity = '1';
      this.writeResultFinalRow(i, d);
    }
    if (d.newRecord) {
      this.newRecordEl.hidden = false;
      this.newRecordEl.style.transform = '';
      this.newRecordEl.style.opacity = '1';
    } else {
      this.newRecordEl.hidden = true;
    }
    this.skipHintEl.style.opacity = '0';
    this.resultShakeEl.style.transform = '';
  }

  /** Enter saat layar hasil: lompat ke nilai akhir tanpa menunggu animasi. */
  skipResult(): void {
    if (!this.resultData || this.resultDone) return;
    const gen = ++this.resultGen;
    const d = this.resultData;
    this.finishResult(gen);
    this.writeResultScoreFinal(d);
  }

  hideResult(): void {
    this.resultGen++;
    this.resultActive = false;
    this.resultDone = true;
    this.resultData = null;
    this.runEndEl.hidden = true;
    this.resultShakeEl.style.transform = '';
    this.newRecordEl.hidden = true;
  }

  private triggerResultShake(now: number): void {
    if (!this.shakeAllowed || this.reduced) return;
    const gen = this.resultGen;
    this.addAnim(UI_FX.resultShakeMs, (p) => {
      if (gen !== this.resultGen) return;
      const o = shakeOffset(p * UI_FX.resultShakeMs, UI_FX.resultShakeMs, 10);
      this.resultShakeEl.style.transform = `translate(${o.x.toFixed(2)}px, ${o.y.toFixed(2)}px)`;
    }, () => {
      if (gen === this.resultGen) this.resultShakeEl.style.transform = '';
    }, now);
  }

  private tickResult(now: number): void {
    if (!this.resultActive || !this.resultData) return;
    const d = this.resultData;
    const gen = this.resultGen;
    const elapsed = now - this.resultStart;

    // Skor total: hitung 1,2 dtk ease-out.
    if (!this.resultTotalDone) {
      if (elapsed < UI_FX.resultTotalMs) {
        const v = countUpValue(d.score, elapsed, UI_FX.resultTotalMs);
        const text = fmtInt(v);
        if (this.endScoreEl.textContent !== text) {
          this.endScoreEl.textContent = text;
          this.maybeTick(now);
        }
      } else {
        this.resultTotalDone = true;
        this.writeResultScoreFinal(d);
        this.maybeTick(now);
      }
    }

    // Baris statistik masuk satu per satu, angkanya menghitung naik.
    let allRowsDone = true;
    for (let i = 0; i < this.resRowEls.length; i++) {
      const local = elapsed - (UI_FX.resultRowStartMs + i * UI_FX.resultRowStaggerMs);
      const row = this.resRowEls[i];
      if (local < 0) {
        allRowsDone = false;
        continue;
      }
      if (local < UI_FX.resultRowEnterMs) {
        const e = easeOutCubic(local / UI_FX.resultRowEnterMs);
        row.style.transform = `translateX(${(-40 * (1 - e)).toFixed(2)}px)`;
        row.style.opacity = e.toFixed(3);
        allRowsDone = false;
      } else if (row.style.opacity !== '1') {
        row.style.transform = '';
        row.style.opacity = '1';
      }
      if (i < 5) {
        if (local < UI_FX.resultRowCountMs) {
          this.writeResultRow(i, d, easeOutCubic(local / UI_FX.resultRowCountMs));
          this.maybeTick(now);
          allRowsDone = false;
        } else if (!this.resultRowsDone) {
          this.writeResultFinalRow(i, d);
        }
      }
    }
    if (allRowsDone && !this.resultRowsDone) {
      this.resultRowsDone = true;
      for (let i = 0; i < this.resRowEls.length; i++) {
        this.resRowEls[i].style.transform = '';
        this.resRowEls[i].style.opacity = '1';
        this.writeResultFinalRow(i, d);
      }
    }

    // Huruf peringkat dicap dari skala 3 + layar bergetar.
    if (elapsed >= UI_FX.resultGradeAtMs) {
      const p = clamp01((elapsed - UI_FX.resultGradeAtMs) / UI_FX.resultGradeMs);
      if (p < 1) {
        const scale = 1 + 2 * (1 - easeOutCubic(p));
        this.endGradeEl.style.transform = `scale(${scale.toFixed(3)})`;
        this.endGradeEl.style.opacity = clamp01(p * 5).toFixed(3);
      } else if (this.endGradeEl.style.transform !== 'scale(1)') {
        this.endGradeEl.style.transform = 'scale(1)';
        this.endGradeEl.style.opacity = '1';
      }
      if (!this.stampFired && p >= 0.3) {
        this.stampFired = true;
        this.sound?.stamp();
        this.triggerResultShake(now);
      }
    }

    // REKOR BARU hanya muncul terakhir & hanya bila benar-benar rekor.
    if (d.newRecord && !this.recordStarted && elapsed >= UI_FX.resultRecordAtMs) {
      this.startRecordBanner(gen, now);
    } else if (!d.newRecord && elapsed >= UI_FX.resultRecordAtMs) {
      this.recordStarted = true;
    }

    if (elapsed >= UI_FX.resultDoneMs) {
      this.finishResult(gen);
    }
  }

  private startRecordBanner(gen: number, now: number): void {
    this.recordStarted = true;
    const el = this.newRecordEl;
    el.hidden = false;
    el.style.opacity = '0';
    this.addAnim(UI_FX.resultRecordMs, (p) => {
      if (gen !== this.resultGen) return;
      const s = 1 + 0.6 * (1 - easeOutBack(p));
      el.style.transform = `scale(${s.toFixed(3)})`;
      el.style.opacity = clamp01(p / 0.2).toFixed(3);
    }, () => {
      if (gen !== this.resultGen) return;
      el.style.transform = '';
      el.style.opacity = '1';
    }, now);
    this.sound?.record();
  }

  // ===================== RESET =====================

  /** Reset animasi/angka HUD untuk run baru; tidak menyentuh skor rekor. */
  resetRun(): void {
    this.endGradeEl.style.transform = '';
    this.scoreTarget = 0;
    this.scoreShown = 0;
    this.scoreAnim = null;
    this.scoreText = '';
    this.writeScore(0);
    this.scoreEl.style.transform = '';

    this.comboMultiplier = -1;
    this.comboActive = false;
    this.comboShardGen++;
    this.comboBounceGen++;
    this.comboBlinkOpacity = -1;
    this.comboFxEl.style.opacity = '0';
    this.comboMainEl.style.opacity = '1';
    this.comboMainEl.style.transform = '';
    this.comboFillEl.parentElement!.style.opacity = '1';
    this.comboFillEl.style.transform = 'scaleX(0)';
    for (const shard of this.comboShardEls) shard.style.opacity = '0';

    this.nearGen++;
    this.lineGen++;
    this.floatGen++;
    this.nearToastEl.style.opacity = '0';
    this.nearToastEl.style.transform = 'translate(-50%, -6px) scale(1)';
    for (const el of this.speedLineEls) el.style.opacity = '0';
    for (const el of this.floatEls) el.style.opacity = '0';
    this.edgeFlashEl.style.opacity = '0';
    this.hitFlashEl.style.opacity = '0';
    this.hudShakeStart = -1;
    this.hudShakeEl.style.transform = '';
    this.distEl.textContent = formatDistanceKm(0);
    this.peakEl.textContent = '0 km/jam';
    const initialSector = formatSectorHud('kota', 3000, 'terowongan');
    this.sectorNameEl.textContent = initialSector.name;
    this.sectorDistEl.textContent = initialSector.dist;

    this.resultGen++;
    this.resultActive = false;
    this.resultDone = true;
    this.resultData = null;
    this.runEndEl.hidden = true;
    this.newRecordEl.hidden = true;
    this.resultShakeEl.style.transform = '';
    this.endGradeEl.style.opacity = '1';
    this.endGradeEl.style.transform = '';

    this.smoothRpm = UI_FX.tachoMinRpm;
    this.needleAngle = -999;
    this.redActive = false;
    this.redOpacity = -1;
    this.redGlowOpacity = -1;
    this.tachoEl.classList.remove('redline');
  }
}
