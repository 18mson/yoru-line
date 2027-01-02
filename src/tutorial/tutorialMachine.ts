import type { Input } from '../physics/car';
import { DRIVE_CONFIG } from '../physics/driveConfig';
import {
  TUTORIAL_STEP_THRESHOLDS,
  TUTORIAL_STEPS,
  type ScriptedNpcSpec,
  type TutorialInputDevice,
  type TutorialKeyRole,
  type TutorialStepDef,
} from './tutorialSteps';

export type TutorialPhase =
  | 'inactive'
  | 'card'
  | 'approach'
  | 'enteringFreeze'
  | 'waitAction'
  | 'active'
  | 'confirmSkip'
  | 'done';

export interface TutorialSnapshot {
  dt: number;
  speedKmh: number;
  /** Posisi S pemain sepanjang jalan (m). */
  playerS: number;
  /** Posisi lateral D pemain (m). */
  playerD: number;
  /** Jarak longitudinal bersih ke NPC skrip pertama di depan (null jika tidak ada). */
  leadNpcGapM: number | null;
  /** True jika NPC skrip mulai minggir akibat klakson. */
  hornNpcMoved: boolean;
  /** True bila semua NPC tutorial sudah terlewati bersih ke belakang kamera. */
  tutorialNpcsCleared: boolean;
  gear: number;
  rpm: number;
  nearMisses: number;
  horn: boolean;
  autoMode: boolean;
  input: Input;
  device: TutorialInputDevice;
}

export interface TutorialCommands {
  freeze: boolean;
  timeScale: number;
  /** Skenario traffic skrip yang perlu dipasang ke worker pada frame ini (jika berubah). */
  spawnTraffic: readonly ScriptedNpcSpec[] | null;
  /** True saat mulai/retry agar traffic dibersihkan; false saat lanjut langkah agar NPC tetap lewat alami. */
  resetTraffic: boolean;
  /** Reset pose pemain ke awal langkah saat gagal/tabrakan (kecepatan m/s). */
  retrySpeedMs: number | null;
  /** Input yang diteruskan ke fisika (tombol lain diabaikan saat freeze/waitAction). */
  effectiveInput: Input;
  /** Status klakson yang diteruskan ke worker/audio. */
  effectiveHorn: boolean;
}

export interface TutorialUiView {
  visible: boolean;
  phase: TutorialPhase;
  stepNumber: number;
  totalSteps: number;
  completedSteps: number;
  tag: string;
  title: string;
  body: string;
  headline: string;
  subText: string;
  highlightKey: TutorialKeyRole | null;
  showHoldBar: boolean;
  progress: number;
  device: TutorialInputDevice;
  /** True saat prompt instruksi aksi harus tampil (hilang begitu tombol ditekan). */
  showActionPrompt: boolean;
  /** True saat kartu penjelasan standar tampil (bukan kartu opsional transmisi). */
  showCard: boolean;
  /** True saat kartu opsional pilihan transmisi tampil. */
  showTransmissionCard: boolean;
  /** True saat dialog konfirmasi lewati tampil. */
  showConfirmSkip: boolean;
  /** Status mode transmisi saat ini (untuk sorotan kartu opsional). */
  transmissionAuto: boolean;
  /** Tombol lanjut kartu / lewati menyesuaikan keyboard atau gamepad. */
  cardButtonLabel: string;
  skipButtonLabel: string;
  /** Pesan singkat saat ulang langkah setelah tabrakan/gagal. */
  retryNotice: boolean;
}

const ZERO_INPUT: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/**
 * State machine murni tutorial interaktif (tanpa DOM/three).
 * Mengatur transisi langkah 1–7 + kartu opsional transmisi, jeda kartu/tunggu aksi,
 * slow-motion pra-freeze, ulang langkah saat gagal, dan konfirmasi lewati.
 */
export class TutorialMachine {
  private stepIdx = 0;
  private phase: TutorialPhase = 'inactive';
  private phaseBeforeSkip: TutorialPhase = 'active';
  private device: TutorialInputDevice = 'keyboard';
  private autoMode = false;
  private slowmoRemaining = 0;
  private pendingFreezePhase: 'card' | 'waitAction' = 'waitAction';
  private pendingTraffic: readonly ScriptedNpcSpec[] | null = null;
  private pendingResetTraffic = false;
  private pendingRetrySpeedMs: number | null = null;

  // State per langkah
  private steerLeftDone = false;
  private sawScriptedNpc = false;
  private entrySpeedKmh = 65;
  private brakeTargetKmh = 40;
  private overtakeLaneEntered = false;
  private baselineNearMisses: number | null = null;
  private nearMissEarned = false;
  private hornPressed = false;
  private hornSuccessSeen = false;
  private manualUpDone = false;
  private manualGearAfterUp = 2;
  private manualDownRejected = false;
  private progress = 0;
  private actionAcknowledged = false;
  private retryNoticeTimer = 0;
  private retryCount = 0;

  get isActive(): boolean {
    return this.phase !== 'inactive' && this.phase !== 'done';
  }

  get currentPhase(): TutorialPhase {
    return this.phase;
  }

  get currentStep(): TutorialStepDef {
    return TUTORIAL_STEPS[Math.min(this.stepIdx, TUTORIAL_STEPS.length - 1)];
  }

  get retries(): number {
    return this.retryCount;
  }

  start(autoMode = false): void {
    this.stepIdx = 0;
    this.retryCount = 0;
    this.retryNoticeTimer = 0;
    this.autoMode = autoMode;
    this.enterStep(0, false, 0, true);
  }

  stop(): void {
    this.phase = 'inactive';
    this.pendingTraffic = null;
    this.pendingResetTraffic = false;
    this.pendingRetrySpeedMs = null;
    this.slowmoRemaining = 0;
    this.retryNoticeTimer = 0;
  }

  private enterStep(idx: number, isRetry: boolean, currentSpeedKmh: number, resetTraffic = isRetry): void {
    let targetIdx = idx;
    while (
      targetIdx < TUTORIAL_STEPS.length
      && TUTORIAL_STEPS[targetIdx].skipIfAuto
      && this.autoMode
    ) {
      targetIdx++;
    }
    if (targetIdx >= TUTORIAL_STEPS.length) {
      this.phase = 'done';
      this.pendingTraffic = [];
      this.pendingResetTraffic = resetTraffic;
      return;
    }

    this.stepIdx = targetIdx;
    const step = TUTORIAL_STEPS[targetIdx];
    this.steerLeftDone = false;
    this.sawScriptedNpc = false;
    this.entrySpeedKmh = Math.max(45, currentSpeedKmh);
    this.brakeTargetKmh = Math.max(step.brakeMinTargetKmh ?? 24, this.entrySpeedKmh - (step.brakeDropKmh ?? 24));
    this.overtakeLaneEntered = false;
    this.baselineNearMisses = null;
    this.nearMissEarned = false;
    this.hornPressed = false;
    this.hornSuccessSeen = false;
    this.manualUpDone = false;
    this.manualGearAfterUp = 2;
    this.manualDownRejected = false;
    this.progress = 0;
    this.actionAcknowledged = false;
    this.slowmoRemaining = 0;
    this.pendingTraffic = step.traffic;
    this.pendingResetTraffic = resetTraffic;
    this.pendingRetrySpeedMs = isRetry ? step.retrySpeedMs : null;

    if (step.pauseKind === 'card') {
      if (!isRetry && step.slowmoEntryS > 0 && currentSpeedKmh > 10) {
        this.pendingFreezePhase = 'card';
        this.phase = 'enteringFreeze';
        this.slowmoRemaining = step.slowmoEntryS;
      } else {
        this.phase = 'card';
      }
    } else if (step.trigger.kind === 'npcGap' || step.trigger.kind === 'shiftLight') {
      this.phase = 'approach';
    } else {
      this.phase = 'active';
    }
  }

  /** Enter / klik A / klik tombol kartu saat fase kartu penjelasan atau opsional. */
  confirmCard(): boolean {
    if (this.phase !== 'card') return false;
    if (this.currentStep.isTransmissionCard) {
      this.enterStep(this.stepIdx + 1, false, 0);
      return true;
    }
    this.actionAcknowledged = false;
    this.phase = 'active';
    return true;
  }

  /** Terima input pindah gigi (d = +1/-1) di langkah gigi manual; kembalikan true jika boleh diteruskan ke fisika. */
  handleShiftInput(d: number, currentGear: number): boolean {
    if (!this.isActive || this.phase === 'card' || this.phase === 'confirmSkip') return false;
    if (this.phase === 'waitAction') {
      if (this.currentStep.id === 'manualGear' && d > 0 && !this.manualUpDone) {
        this.manualUpDone = true;
        this.manualGearAfterUp = Math.min(6, Math.max(1, currentGear) + 1);
        this.progress = 0.5;
        this.actionAcknowledged = false;
        this.phase = 'active';
        return true;
      }
      return false;
    }
    if (this.currentStep.id === 'manualGear' && this.manualUpDone && d < 0) {
      this.actionAcknowledged = true;
    }
    return true;
  }

  /** Tandai penolakan turun gigi di langkah gigi manual agar petunjuk menyarankan rem sedikit. */
  notifyShiftRejected(): void {
    if (this.isActive && this.currentStep.id === 'manualGear' && this.manualUpDone) {
      this.manualDownRejected = true;
      this.actionAcknowledged = false;
    }
  }

  /** Esc / klik "Lewati tutorial": buka konfirmasi dan bekukan simulasi. */
  requestSkip(): boolean {
    if (!this.isActive || this.phase === 'confirmSkip') return false;
    this.phaseBeforeSkip = this.phase;
    this.phase = 'confirmSkip';
    return true;
  }

  /** Batalkan lewati (Esc di dialog konfirmasi): kembali ke fase sebelumnya. */
  cancelSkip(): boolean {
    if (this.phase !== 'confirmSkip') return false;
    this.phase = this.phaseBeforeSkip;
    return true;
  }

  /** Konfirmasi lewati tutorial (Enter di dialog konfirmasi). */
  confirmSkip(): boolean {
    if (this.phase !== 'confirmSkip') return false;
    this.phase = 'done';
    this.pendingTraffic = [];
    return true;
  }

  /** Gagal atau menabrak: putar ulang langkah saat ini tanpa game over. */
  failAndRetry(): void {
    if (!this.isActive) return;
    this.retryCount++;
    this.retryNoticeTimer = 1.6;
    this.enterStep(this.stepIdx, true, this.currentStep.retrySpeedMs * 3.6);
  }

  /** Proses satu tick frame dan kembalikan perintah untuk worker/input. */
  tick(snap: TutorialSnapshot): TutorialCommands {
    this.device = snap.device;
    this.autoMode = snap.autoMode;
    const dt = Math.max(0, Math.min(0.05, snap.dt));
    if (this.retryNoticeTimer > 0) this.retryNoticeTimer = Math.max(0, this.retryNoticeTimer - dt);

    const spawnTraffic = this.pendingTraffic;
    this.pendingTraffic = null;
    const resetTraffic = this.pendingResetTraffic;
    this.pendingResetTraffic = false;
    const retrySpeedMs = this.pendingRetrySpeedMs;
    this.pendingRetrySpeedMs = null;

    if (!this.isActive) {
      return {
        freeze: false,
        timeScale: 1,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: snap.input,
        effectiveHorn: snap.horn,
      };
    }

    const step = this.currentStep;

    if (this.phase === 'card' || this.phase === 'confirmSkip') {
      return {
        freeze: true,
        timeScale: 1,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: ZERO_INPUT,
        effectiveHorn: false,
      };
    }

    if (this.phase === 'enteringFreeze') {
      this.slowmoRemaining = Math.max(0, this.slowmoRemaining - dt);
      if (this.slowmoRemaining <= 0) {
        this.phase = this.pendingFreezePhase;
        return {
          freeze: true,
          timeScale: 1,
          spawnTraffic,
          resetTraffic,
          retrySpeedMs,
          effectiveInput: ZERO_INPUT,
          effectiveHorn: false,
        };
      }
      return {
        freeze: false,
        timeScale: TUTORIAL_STEP_THRESHOLDS.slowmoScale,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: snap.input,
        effectiveHorn: false,
      };
    }

    if (this.phase === 'waitAction') {
      // Tombol yang benar mencairkan game dan menyembunyikan instruksi; tombol lain diabaikan.
      if (this.isExpectedActionPressed(step, snap)) {
        this.phase = 'active';
        this.actionAcknowledged = true;
        if (step.id === 'horn') this.hornPressed = true;
        return {
          freeze: false,
          timeScale: 1,
          spawnTraffic,
          resetTraffic,
          retrySpeedMs,
          effectiveInput: snap.input,
          effectiveHorn: step.id === 'horn' ? snap.horn : false,
        };
      }
      return {
        freeze: true,
        timeScale: 1,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: ZERO_INPUT,
        effectiveHorn: false,
      };
    }

    if (this.phase === 'approach') {
      if (step.trigger.kind === 'npcGap') {
        if (snap.leadNpcGapM !== null) this.sawScriptedNpc = true;
        else if (this.sawScriptedNpc && snap.tutorialNpcsCleared) {
          this.failAndRetry();
          return this.flushPendingCmd(snap, false);
        }
        const gapThreshold = step.trigger.gapM ?? 34;
        if (snap.leadNpcGapM !== null && snap.leadNpcGapM > 0 && snap.leadNpcGapM <= gapThreshold) {
          this.entrySpeedKmh = Math.max(snap.speedKmh, 45);
          this.brakeTargetKmh = Math.max(step.brakeMinTargetKmh ?? 24, this.entrySpeedKmh - (step.brakeDropKmh ?? 24));
          return this.beginFreezeTransition(step, snap, spawnTraffic, resetTraffic, retrySpeedMs);
        }
      } else if (step.trigger.kind === 'shiftLight') {
        if (snap.input.thr >= TUTORIAL_STEP_THRESHOLDS.holdThreshold) {
          this.actionAcknowledged = true;
        }
        if (snap.rpm >= DRIVE_CONFIG.transmission.shiftLightRpm && snap.gear >= 1 && snap.gear < 6) {
          return this.beginFreezeTransition(step, snap, spawnTraffic, resetTraffic, retrySpeedMs);
        }
      }
      return {
        freeze: false,
        timeScale: 1,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: snap.input,
        effectiveHorn: snap.horn,
      };
    }

    // phase === 'active'
    if (step.traffic.length > 0 && snap.leadNpcGapM !== null) {
      this.sawScriptedNpc = true;
    }

    this.updateStepProgress(step, snap);
    if (
      step.traffic.length > 0
      && this.sawScriptedNpc
      && snap.tutorialNpcsCleared
      && this.progress < 1
      && (step.id === 'overtake' || step.id === 'nearmiss' || step.id === 'horn')
    ) {
      // Semua NPC skrip sudah terlewati hilang di belakang tanpa menyelesaikan syarat -> ulang langkah.
      this.failAndRetry();
      return this.flushPendingCmd(snap, false);
    }

    if (this.progress >= 1) {
      this.enterStep(this.stepIdx + 1, false, snap.speedKmh, false);
      const nextPhase = this.currentPhase;
      const nextSpawn = this.pendingTraffic;
      this.pendingTraffic = null;
      const nextReset = this.pendingResetTraffic;
      this.pendingResetTraffic = false;
      const nextFreeze = nextPhase === 'card' || nextPhase === 'waitAction';
      return {
        freeze: nextFreeze,
        timeScale: nextPhase === 'enteringFreeze' ? TUTORIAL_STEP_THRESHOLDS.slowmoScale : 1,
        spawnTraffic: nextSpawn ?? spawnTraffic,
        resetTraffic: nextSpawn ? nextReset : resetTraffic,
        retrySpeedMs,
        effectiveInput: nextFreeze ? ZERO_INPUT : snap.input,
        effectiveHorn: false,
      };
    }

    return {
      freeze: false,
      timeScale: 1,
      spawnTraffic,
      resetTraffic,
      retrySpeedMs,
      effectiveInput: snap.input,
      effectiveHorn: snap.horn,
    };
  }

  private beginFreezeTransition(
    step: TutorialStepDef,
    snap: TutorialSnapshot,
    spawnTraffic: readonly ScriptedNpcSpec[] | null,
    resetTraffic: boolean,
    retrySpeedMs: number | null,
  ): TutorialCommands {
    this.pendingFreezePhase = 'waitAction';
    this.actionAcknowledged = false;
    if (step.slowmoEntryS > 0 && snap.speedKmh > 10) {
      this.phase = 'enteringFreeze';
      this.slowmoRemaining = step.slowmoEntryS;
      return {
        freeze: false,
        timeScale: TUTORIAL_STEP_THRESHOLDS.slowmoScale,
        spawnTraffic,
        resetTraffic,
        retrySpeedMs,
        effectiveInput: snap.input,
        effectiveHorn: false,
      };
    }
    this.phase = 'waitAction';
    return {
      freeze: true,
      timeScale: 1,
      spawnTraffic,
      resetTraffic,
      retrySpeedMs,
      effectiveInput: ZERO_INPUT,
      effectiveHorn: false,
    };
  }

  private flushPendingCmd(snap: TutorialSnapshot, freeze: boolean): TutorialCommands {
    const spawnTraffic = this.pendingTraffic;
    this.pendingTraffic = null;
    const resetTraffic = this.pendingResetTraffic;
    this.pendingResetTraffic = false;
    const retrySpeedMs = this.pendingRetrySpeedMs;
    this.pendingRetrySpeedMs = null;
    return {
      freeze,
      timeScale: 1,
      spawnTraffic,
      resetTraffic,
      retrySpeedMs,
      effectiveInput: freeze ? ZERO_INPUT : snap.input,
      effectiveHorn: false,
    };
  }

  private isExpectedActionPressed(step: TutorialStepDef, snap: TutorialSnapshot): boolean {
    if (step.id === 'brake') return snap.input.brk >= TUTORIAL_STEP_THRESHOLDS.holdThreshold;
    if (step.id === 'overtake') return snap.input.steer <= -TUTORIAL_STEP_THRESHOLDS.holdThreshold;
    if (step.id === 'horn') return snap.horn;
    if (step.id === 'gas') return snap.input.thr >= TUTORIAL_STEP_THRESHOLDS.holdThreshold;
    return false;
  }

  private updateStepProgress(step: TutorialStepDef, snap: TutorialSnapshot): void {
    if (step.id === 'gas') {
      if (snap.input.thr >= TUTORIAL_STEP_THRESHOLDS.holdThreshold) {
        this.actionAcknowledged = true;
      }
      const target = step.targetSpeedKmh ?? 60;
      this.progress = clamp01(snap.speedKmh / target);
      return;
    }

    if (step.id === 'steer') {
      const leftD = TUTORIAL_STEP_THRESHOLDS.steerLeftMinD;
      const rightD = TUTORIAL_STEP_THRESHOLDS.steerRightMaxD;
      if (!this.steerLeftDone) {
        if (snap.input.steer >= TUTORIAL_STEP_THRESHOLDS.holdThreshold) {
          this.actionAcknowledged = true;
        }
        if (snap.playerD >= leftD) {
          this.steerLeftDone = true;
          this.actionAcknowledged = false;
          this.progress = 0.5;
        } else {
          const frac = clamp01((snap.playerD - 6.325) / (leftD - 6.325));
          this.progress = Math.max(this.progress, frac * 0.5);
        }
      } else {
        if (snap.input.steer <= -TUTORIAL_STEP_THRESHOLDS.holdThreshold) {
          this.actionAcknowledged = true;
        }
        if (snap.playerD <= rightD) {
          this.progress = 1;
        } else {
          const frac = clamp01((leftD - snap.playerD) / (leftD - rightD));
          this.progress = 0.5 + frac * 0.5;
        }
      }
      return;
    }

    if (step.id === 'brake') {
      const span = Math.max(12, this.entrySpeedKmh - this.brakeTargetKmh);
      this.progress = clamp01((this.entrySpeedKmh - snap.speedKmh) / span);
      return;
    }

    if (step.id === 'overtake') {
      if (snap.playerD <= TUTORIAL_STEP_THRESHOLDS.overtakeRightMaxD) {
        this.overtakeLaneEntered = true;
      }
      if (this.overtakeLaneEntered && this.sawScriptedNpc && snap.tutorialNpcsCleared) {
        this.progress = 1;
      } else {
        this.progress = this.overtakeLaneEntered ? 0.5 : 0;
      }
      return;
    }

    if (step.id === 'nearmiss') {
      if (
        snap.input.thr >= TUTORIAL_STEP_THRESHOLDS.holdThreshold
        || Math.abs(snap.input.steer) >= TUTORIAL_STEP_THRESHOLDS.holdThreshold
      ) {
        this.actionAcknowledged = true;
      }
      if (this.baselineNearMisses === null) this.baselineNearMisses = snap.nearMisses;
      if (snap.nearMisses > this.baselineNearMisses) this.nearMissEarned = true;
      if (this.nearMissEarned && this.sawScriptedNpc && snap.tutorialNpcsCleared) {
        this.progress = 1;
      }
      return;
    }

    if (step.id === 'horn') {
      if (snap.horn) {
        this.hornPressed = true;
        this.actionAcknowledged = true;
      }
      if (this.hornPressed && snap.hornNpcMoved) this.hornSuccessSeen = true;
      if (this.hornSuccessSeen && this.sawScriptedNpc && snap.tutorialNpcsCleared) {
        this.progress = 1;
      }
      return;
    }

    if (step.id === 'manualGear') {
      if (this.manualUpDone && this.manualDownRejected && snap.input.brk >= TUTORIAL_STEP_THRESHOLDS.holdThreshold) {
        this.actionAcknowledged = true;
      }
      if (this.manualUpDone && snap.gear < this.manualGearAfterUp) {
        this.progress = 1;
      }
    }
  }

  /** View-model siap render untuk UI tutorial. */
  getView(): TutorialUiView {
    const step = this.currentStep;
    const gp = this.device === 'gamepad';
    let headline = step.actionHeadline;
    let subText = gp ? step.actionSub.gamepad : step.actionSub.keyboard;
    let highlightKey: TutorialKeyRole | null = null;
    let showHoldBar = false;

    if (step.id === 'gas') {
      highlightKey = 'gas';
      showHoldBar = this.phase === 'active';
    } else if (step.id === 'steer') {
      if (!this.steerLeftDone) {
        headline = 'Pindah ke lajur kiri';
        subText = gp ? 'Geser stik kiri ke kiri' : 'Tahan A untuk bergeser ke kiri';
        highlightKey = 'left';
      } else {
        headline = 'Sekarang pindah ke lajur kanan';
        subText = gp ? 'Geser stik kiri ke kanan' : 'Tahan D untuk bergeser ke kanan';
        highlightKey = 'right';
      }
      showHoldBar = true;
    } else if (step.id === 'brake') {
      if (this.phase === 'approach') {
        headline = 'Mobil pelan di depan';
        subText = gp ? 'Siap tekan LT untuk mengerem' : 'Siap tahan S untuk mengerem';
      } else {
        highlightKey = 'brake';
        showHoldBar = true;
      }
    } else if (step.id === 'overtake') {
      if (this.phase === 'approach') {
        headline = 'Dua lajur di depan terhalang';
        subText = gp ? 'Siap arahkan stik kiri ke kanan' : 'Siap belok ke celah kanan';
      } else {
        highlightKey = 'right';
        showHoldBar = true;
      }
    } else if (step.id === 'horn') {
      if (this.phase === 'approach') {
        headline = 'Lajur depan tertutup sebagian';
        subText = gp ? 'Siap tekan Y untuk membunyikan klakson' : 'Siap tekan F untuk membunyikan klakson';
      } else if (this.hornPressed) {
        headline = 'Klakson berbunyi!';
        subText = 'Tunggu mobil di depan minggir memberi jalan';
        highlightKey = 'horn';
      } else {
        highlightKey = 'horn';
      }
    } else if (step.id === 'manualGear') {
      if (this.phase === 'approach') {
        headline = 'Tancap gas sampai lampu shift menyala';
        subText = gp ? 'Tahan RT hingga indikator shift menyala' : 'Tahan W hingga indikator shift menyala';
        highlightKey = 'gas';
      } else if (!this.manualUpDone) {
        highlightKey = 'shiftUp';
      } else {
        headline = this.manualDownRejected
          ? 'Turun gigi ditolak di redline!'
          : 'Sekarang turunkan gigi';
        subText = this.manualDownRejected
          ? (gp ? 'Rem sedikit lalu tekan LB' : 'Rem sedikit lalu tekan Q')
          : (gp ? 'Tekan LB untuk turun gigi' : 'Tekan Q untuk turun gigi');
        highlightKey = 'shiftDown';
      }
    }

    const isTransCard = this.phase === 'card' && !!step.isTransmissionCard;
    const isNormalCard = this.phase === 'card' && !step.isTransmissionCard;
    const isConfirmSkip = this.phase === 'confirmSkip';
    const showActionPrompt =
      this.isActive
      && !isTransCard
      && !isNormalCard
      && !isConfirmSkip
      && this.phase !== 'enteringFreeze'
      && !this.actionAcknowledged;
    const completedSteps = step.isTransmissionCard
      ? step.totalSteps
      : step.stepNumber - (this.phase === 'done' ? 0 : 1);

    return {
      visible: this.isActive,
      phase: this.phase,
      stepNumber: step.stepNumber,
      totalSteps: step.totalSteps,
      completedSteps,
      tag: step.tag,
      title: step.title,
      body: step.body,
      headline,
      subText,
      highlightKey,
      showHoldBar,
      progress: this.progress,
      device: this.device,
      showActionPrompt,
      showCard: isNormalCard,
      showTransmissionCard: isTransCard,
      showConfirmSkip: isConfirmSkip,
      transmissionAuto: this.autoMode,
      cardButtonLabel: isTransCard
        ? (gp ? 'Lanjutkan (A)' : 'Lanjutkan (Enter)')
        : (gp ? 'Coba sekarang (A)' : 'Coba sekarang (Enter)'),
      skipButtonLabel: gp ? 'Lewati tutorial (B)' : 'Lewati tutorial (Esc)',
      retryNotice: this.retryNoticeTimer > 0,
    };
  }
}
