import { clamp } from '../physics/car';
import type { RunStatus } from '../physics/protocol';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const fmtInt = (n: number) => Math.floor(n).toLocaleString('id-ID');
const fmtKm = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Popup Akhir Run menunggu mobil tenang: kecepatan total & yaw rate rendah selama sesaat.
const END_SETTLE_KMH = 2;
const END_SETTLE_YAW = 0.15;
const END_SETTLE_SECONDS = 0.35;
const END_MAX_WAIT_SECONDS = 15;

export interface DriveHudInput {
  speedKmh: number;
  gear: number;
  rpm: number;
}

export interface RunHudInput {
  dt: number;
  run: RunStatus;
  /** Kecepatan total (termasuk slip samping), km/jam. */
  totalSpeedKmh: number;
  /** |yaw rate| rad/s. */
  yawRate: number;
}

/** Seluruh DOM HUD: speedometer, skor/multiplier/kombo, toast near miss, dan layar Akhir Run. */
export class RunHud {
  private readonly runEndEl = $('runEnd');
  private readonly runEndWhyEl = $('runEndWhy');
  private readonly endScoreEl = $('endScore');
  private readonly endDistEl = $('endDist');
  private readonly endPeakEl = $('endPeak');
  private readonly endNmCountEl = $('endNmCount');
  private readonly endNmClosestEl = $('endNmClosest');
  private readonly scoreEl = $('score');
  private readonly multEl = $('mult');
  private readonly comboFillEl = $('comboFill');
  private readonly distEl = $('dist');
  private readonly peakEl = $('peak');
  private readonly nearToastEl = $('nearToast');
  private readonly toastGapEl = $('toastGap');
  private readonly toastSubEl = $('toastSub');

  private toastTimer = 0;
  private runEndShown = false;
  private crashPending = false;
  private crashElapsed = 0;
  private crashSettleTime = 0;
  private lastImpactShown = -1;
  private lastNearSeq = 0;
  private hudScore = '';
  private hudMult = '';
  private hudCombo = -1;
  private hudDist = '';
  private hudPeak = '';
  private lastSpeed = '';
  private lastGear = '';
  private lastRpm = '';

  constructor(onRestart: () => void) {
    $<HTMLButtonElement>('runAgain').onclick = () => {
      onRestart();
      $<HTMLButtonElement>('runAgain').blur();
    };
  }

  /** Reset tampilan akhir run & toast (dipanggil saat reset / ganti jalan). */
  reset(): void {
    this.runEndEl.hidden = true;
    this.runEndShown = false;
    this.crashPending = false;
    this.crashElapsed = 0;
    this.crashSettleTime = 0;
    this.lastImpactShown = -1;
    this.nearToastEl.classList.remove('show');
    if (this.toastTimer) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = 0;
    }
    this.lastNearSeq = 0;
  }

  updateDrive(input: DriveHudInput): void {
    const speedText = String(Math.round(input.speedKmh));
    if (speedText !== this.lastSpeed) {
      $('spd').textContent = speedText;
      this.lastSpeed = speedText;
    }
    const gearText = input.gear < 0 ? 'R' : String(input.gear);
    if (gearText !== this.lastGear) {
      $('gear').textContent = gearText;
      this.lastGear = gearText;
    }
    const rpmWidth = clamp(input.rpm / 78, 0, 100) + '%';
    if (rpmWidth !== this.lastRpm) {
      $('rpm').style.width = rpmWidth;
      this.lastRpm = rpmWidth;
    }
  }

  updateRun(input: RunHudInput): void {
    const { dt, run } = input;
    const scoreText = fmtInt(run.score);
    if (scoreText !== this.hudScore) {
      this.scoreEl.textContent = scoreText;
      this.hudScore = scoreText;
    }
    const multText = `×${run.multiplier.toFixed(1)}`;
    if (multText !== this.hudMult) {
      this.multEl.textContent = multText;
      this.hudMult = multText;
    }
    const comboPct = run.comboDuration > 0
      ? Math.round(Math.max(0, Math.min(1, run.comboRemaining / run.comboDuration)) * 100)
      : 0;
    if (comboPct !== this.hudCombo) {
      this.comboFillEl.style.width = comboPct + '%';
      this.hudCombo = comboPct;
    }
    const distText = `${fmtKm.format(run.distanceM / 1000)} km`;
    if (distText !== this.hudDist) {
      this.distEl.textContent = distText;
      this.hudDist = distText;
    }
    const peakText = `${Math.round(run.peakSpeedKmh)} km/jam puncak`;
    if (peakText !== this.hudPeak) {
      this.peakEl.textContent = peakText;
      this.hudPeak = peakText;
    }

    if (run.nearMissSeq !== this.lastNearSeq) {
      this.lastNearSeq = run.nearMissSeq;
      const ev = run.lastNearMiss;
      if (ev) {
        this.toastGapEl.textContent = `${ev.gapCm} cm`;
        this.toastSubEl.textContent = `+${fmtInt(ev.bonus)} · ×${ev.multiplier.toFixed(1)}`;
        this.nearToastEl.classList.add('show');
        if (this.toastTimer) window.clearTimeout(this.toastTimer);
        this.toastTimer = window.setTimeout(() => {
          this.nearToastEl.classList.remove('show');
          this.toastTimer = 0;
        }, 2000);
      }
    }

    if (!run.crashed) {
      if (this.runEndShown || this.crashPending) {
        this.runEndShown = false;
        this.crashPending = false;
        this.crashElapsed = 0;
        this.crashSettleTime = 0;
        this.runEndEl.hidden = true;
      }
    } else if (!this.runEndShown) {
      if (!this.crashPending) {
        this.crashPending = true;
        this.crashElapsed = 0;
        this.crashSettleTime = 0;
      }
      this.crashElapsed += dt;
      if (input.totalSpeedKmh <= END_SETTLE_KMH && input.yawRate <= END_SETTLE_YAW) {
        this.crashSettleTime += dt;
      } else {
        this.crashSettleTime = 0;
      }
      if (this.crashSettleTime >= END_SETTLE_SECONDS || this.crashElapsed >= END_MAX_WAIT_SECONDS) {
        this.crashPending = false;
        this.runEndShown = true;
        this.runEndEl.hidden = false;
      }
    }

    if (this.runEndShown) {
      const impact = Math.round(run.lastImpactKmh ?? 0);
      if (impact !== this.lastImpactShown) {
        this.lastImpactShown = impact;
        this.runEndWhyEl.textContent = `Tabrakan keras ${impact} km/jam`;
      }
      this.endScoreEl.textContent = scoreText;
      this.endDistEl.textContent = distText;
      this.endPeakEl.textContent = `${Math.round(run.peakSpeedKmh)} km/jam`;
      this.endNmCountEl.textContent = String(run.nearMisses);
      this.endNmClosestEl.textContent = run.closestNearMissCm === null ? '—' : `${run.closestNearMissCm} cm`;
    } else {
      this.lastImpactShown = -1;
    }
  }
}
