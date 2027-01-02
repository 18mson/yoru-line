import type { TutorialUiView } from './tutorialMachine';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface TutorialOverlayHandlers {
  onConfirmCard: () => void;
  onSelectTransmission: (auto: boolean) => void;
  onContinueTransmission: () => void;
  onRequestSkip: () => void;
  onConfirmSkip: () => void;
  onCancelSkip: () => void;
}

/**
 * Mengelola DOM overlay tutorial (progress, kartu penjelasan, kartu transmisi opsional,
 * prompt aksi, bar tahan, konfirmasi lewati).
 */
export class TutorialOverlay {
  private readonly root = $('tutorialOverlay');
  private readonly segments: HTMLElement[];
  private readonly skipBtn = $<HTMLButtonElement>('tutSkip');
  private readonly retryEl = $('tutRetryNotice');
  private readonly actionWrap = $('tutActionWrap');
  private readonly headlineEl = $('tutHeadline');
  private readonly subEl = $('tutSub');
  private readonly keyClusterEl = $('tutKeyCluster');
  private readonly keyEls: Map<string, HTMLElement>;
  private readonly padBadgeEl = $('tutPadBadge');
  private readonly padKeyEl = $('tutPadKey');
  private readonly extraKeyEl = $('tutExtraKey');
  private readonly holdWrapEl = $('tutHoldWrap');
  private readonly holdFillEl = $('tutHoldFill');

  private readonly cardWrap = $('tutCardWrap');
  private readonly cardTagEl = $('tutCardTag');
  private readonly cardTitleEl = $('tutCardTitle');
  private readonly cardBodyEl = $('tutCardBody');
  private readonly cardBtn = $<HTMLButtonElement>('tutCardBtn');

  private readonly transWrap = $('tutTransWrap');
  private readonly transAutoBtn = $<HTMLButtonElement>('tutTransAuto');
  private readonly transManualBtn = $<HTMLButtonElement>('tutTransManual');
  private readonly transContinueBtn = $<HTMLButtonElement>('tutTransContinue');

  private readonly skipModal = $('tutSkipModal');
  private readonly skipCancelBtn = $<HTMLButtonElement>('tutSkipCancel');
  private readonly skipConfirmBtn = $<HTMLButtonElement>('tutSkipConfirm');

  private lastVisible = false;
  private lastStep = -1;
  private lastShowCard = false;
  private lastShowTrans = false;
  private lastShowSkip = false;
  private lastTransAuto: boolean | null = null;
  private lastRetry = false;
  private lastHeadline = '';
  private lastSub = '';
  private lastKey = '';
  private lastDevice = '';
  private lastHoldVisible = false;
  private lastProgressPct = -1;
  private lastCardBtn = '';
  private lastSkipBtn = '';

  constructor(handlers: TutorialOverlayHandlers) {
    this.segments = Array.from(this.root.querySelectorAll<HTMLElement>('#tutProgress i'));
    this.keyEls = new Map(
      Array.from(this.root.querySelectorAll<HTMLElement>('[data-tut-key]')).map((el) => [
        el.dataset.tutKey ?? '',
        el,
      ]),
    );
    this.cardBtn.addEventListener('click', () => {
      this.cardBtn.blur();
      handlers.onConfirmCard();
    });
    this.transAutoBtn.addEventListener('click', () => {
      this.transAutoBtn.blur();
      handlers.onSelectTransmission(true);
    });
    this.transManualBtn.addEventListener('click', () => {
      this.transManualBtn.blur();
      handlers.onSelectTransmission(false);
    });
    this.transContinueBtn.addEventListener('click', () => {
      this.transContinueBtn.blur();
      handlers.onContinueTransmission();
    });
    this.skipBtn.addEventListener('click', () => {
      this.skipBtn.blur();
      handlers.onRequestSkip();
    });
    this.skipCancelBtn.addEventListener('click', () => {
      this.skipCancelBtn.blur();
      handlers.onCancelSkip();
    });
    this.skipConfirmBtn.addEventListener('click', () => {
      this.skipConfirmBtn.blur();
      handlers.onConfirmSkip();
    });
  }

  render(view: TutorialUiView): void {
    if (view.visible !== this.lastVisible) {
      this.lastVisible = view.visible;
      this.root.hidden = !view.visible;
    }
    if (!view.visible) return;

    if (view.stepNumber !== this.lastStep) {
      this.lastStep = view.stepNumber;
      this.segments.forEach((seg, idx) => {
        seg.classList.toggle('active', idx < view.stepNumber);
      });
      if (this.cardTagEl.textContent !== view.tag) this.cardTagEl.textContent = view.tag;
      if (this.cardTitleEl.textContent !== view.title) this.cardTitleEl.textContent = view.title;
      if (this.cardBodyEl.textContent !== view.body) this.cardBodyEl.textContent = view.body;
    }

    if (view.showCard !== this.lastShowCard) {
      this.lastShowCard = view.showCard;
      this.cardWrap.hidden = !view.showCard;
    }
    if (view.showTransmissionCard !== this.lastShowTrans) {
      this.lastShowTrans = view.showTransmissionCard;
      this.transWrap.hidden = !view.showTransmissionCard;
    }
    if (view.showConfirmSkip !== this.lastShowSkip) {
      this.lastShowSkip = view.showConfirmSkip;
      this.skipModal.hidden = !view.showConfirmSkip;
    }
    if (view.transmissionAuto !== this.lastTransAuto) {
      this.lastTransAuto = view.transmissionAuto;
      this.transAutoBtn.classList.toggle('active', view.transmissionAuto);
      this.transManualBtn.classList.toggle('active', !view.transmissionAuto);
    }

    const showAction = !view.showCard && !view.showTransmissionCard && !view.showConfirmSkip;
    this.actionWrap.hidden = !showAction;

    if (view.retryNotice !== this.lastRetry) {
      this.lastRetry = view.retryNotice;
      this.retryEl.hidden = !view.retryNotice;
    }
    if (view.cardButtonLabel !== this.lastCardBtn) {
      this.lastCardBtn = view.cardButtonLabel;
      this.cardBtn.textContent = view.cardButtonLabel;
      this.transContinueBtn.textContent = view.cardButtonLabel;
    }
    if (view.skipButtonLabel !== this.lastSkipBtn) {
      this.lastSkipBtn = view.skipButtonLabel;
      this.skipBtn.textContent = view.skipButtonLabel;
    }

    if (!showAction) return;

    if (view.headline !== this.lastHeadline) {
      this.lastHeadline = view.headline;
      this.headlineEl.textContent = view.headline;
    }
    if (view.subText !== this.lastSub) {
      this.lastSub = view.subText;
      this.subEl.textContent = view.subText;
    }

    const key = view.highlightKey ?? '';
    const isExtraKey = key === 'horn' || key === 'shiftUp' || key === 'shiftDown';
    if (view.device !== this.lastDevice || key !== this.lastKey) {
      this.lastDevice = view.device;
      this.lastKey = key;
      const showCluster = view.device === 'keyboard' && !isExtraKey && key !== '';
      const showPad = view.device === 'gamepad' && key !== '';
      const showExtra = view.device === 'keyboard' && isExtraKey;
      this.keyClusterEl.hidden = !showCluster;
      this.padBadgeEl.hidden = !showPad;
      this.extraKeyEl.hidden = !showExtra;
      for (const [k, el] of this.keyEls) el.classList.toggle('active', k === key);
      if (showExtra) {
        const extraLabel = key === 'horn' ? 'F' : key === 'shiftUp' ? 'E' : 'Q';
        if (this.extraKeyEl.textContent !== extraLabel) this.extraKeyEl.textContent = extraLabel;
      }
      if (showPad) {
        const padLabel =
          key === 'gas' ? 'RT'
            : key === 'brake' ? 'LT'
              : key === 'left' ? 'STIK ←'
                : key === 'right' ? 'STIK →'
                  : key === 'horn' ? 'Y'
                    : key === 'shiftUp' ? 'RB'
                      : 'LB';
        if (this.padKeyEl.textContent !== padLabel) this.padKeyEl.textContent = padLabel;
        this.padBadgeEl.classList.toggle('active', true);
      }
    }

    const showHold = view.showHoldBar && key !== '';
    if (showHold !== this.lastHoldVisible) {
      this.lastHoldVisible = showHold;
      this.holdWrapEl.hidden = !showHold;
    }
    if (showHold) {
      const pct = Math.round(view.progress * 1000) / 1000;
      if (pct !== this.lastProgressPct) {
        this.lastProgressPct = pct;
        this.holdFillEl.style.transform = `scaleX(${pct})`;
      }
    }
  }
}
