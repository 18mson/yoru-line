import type { RunStatus } from '../physics/protocol';
import type { TrafficSector } from '../traffic/director';
import type { ResultData, UiFx } from './uiFx';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Popup Akhir Run menunggu mobil tenang: kecepatan total & yaw rate rendah selama sesaat.
const END_SETTLE_KMH = 2;
const END_SETTLE_YAW = 0.15;
const END_SETTLE_SECONDS = 0.35;
const END_MAX_WAIT_SECONDS = 15;

export interface DriveHudInput {
  speedKmh: number;
  gear: number;
  rpm: number;
  dt: number;
  auto?: boolean;
}

export interface RunHudInput {
  dt: number;
  run: RunStatus;
  /** Kecepatan total (termasuk slip samping), km/jam. */
  totalSpeedKmh: number;
  /** |yaw rate| rad/s. */
  yawRate: number;
  /** Rekor tersimpan sebelum run ini (agar HUD bisa menampilkan rekor berjalan). */
  bestScore: number;
  /** Sektor rute aktif & sisa jarak ke batas sektor berikutnya. */
  sector?: TrafficSector;
  sectorNext?: TrafficSector;
  sectorRemainingM?: number;
}

/**
 * Orkestrasi HUD: meneruskan state permainan ke UiFx (animasi) dan mendeteksi
 * kapan mobil sudah tenang setelah crash sehingga layar hasil boleh tampil.
 */
export class RunHud {
  private runEndShown = false;
  private crashPending = false;
  private crashElapsed = 0;
  private crashSettleTime = 0;
  private lastNearSeq = 0;

  constructor(
    private readonly fx: UiFx,
    onRestart: () => void,
    onHome: () => void,
  ) {
    $<HTMLButtonElement>('runAgain').onclick = () => {
      onRestart();
      $<HTMLButtonElement>('runAgain').blur();
    };
    $<HTMLButtonElement>('runHome').onclick = () => {
      onHome();
      $<HTMLButtonElement>('runHome').blur();
    };
  }

  /** Reset tampilan HUD/akhir run (dipanggil saat reset / mulai run baru). */
  reset(): void {
    this.runEndShown = false;
    this.crashPending = false;
    this.crashElapsed = 0;
    this.crashSettleTime = 0;
    this.lastNearSeq = 0;
    this.fx.resetRun();
  }

  updateDrive(input: DriveHudInput): void {
    this.fx.setDrive(input);
  }

  flashShiftReject(): void {
    this.fx.flashShiftReject();
  }

  /** Kembalikan true pada frame ketika layar hasil harus ditampilkan. */
  updateRun(input: RunHudInput): boolean {
    const { dt, run } = input;
    this.fx.setScoreTarget(run.score);
    this.fx.setBestScore(Math.max(input.bestScore, Math.floor(run.score)));
    this.fx.updateCombo(run.multiplier, run.comboRemaining, run.comboDuration, run.crashed);
    this.fx.setDistanceAndPeak(run.distanceM, run.peakSpeedKmh);
    if (input.sector && input.sectorNext) {
      this.fx.setSector(input.sector, input.sectorRemainingM ?? 0, input.sectorNext);
    }

    if (run.nearMissSeq !== this.lastNearSeq) {
      this.lastNearSeq = run.nearMissSeq;
      if (run.lastNearMiss) this.fx.showNearMiss(run.lastNearMiss);
    }

    if (!run.crashed) {
      this.runEndShown = false;
      this.crashPending = false;
      this.crashElapsed = 0;
      this.crashSettleTime = 0;
      return false;
    }
    if (this.runEndShown) return false;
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
      return true;
    }
    return false;
  }

  showResult(data: ResultData): void {
    this.fx.showResult(data);
  }
}
