import { clampLoadingProgress, loadingPercent } from './loadingMath';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Tunggu satu frame browser agar teks/progres layar pemuatan sempat tergambar. */
export function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Layar pemuatan awal: wordmark, status tahap, dan bar progres. */
export class LoadingScreen {
  private readonly root = $('loading');
  private readonly label = $('loadingLabel');
  private readonly pct = $('loadingPct');
  private readonly bar = $('loadingBar');
  private readonly barWrap = $('loadingBarWrap');
  private hideTimer = 0;

  set(progress: number, label?: string): void {
    const p = clampLoadingProgress(progress);
    const percent = loadingPercent(p);
    this.bar.style.width = `${percent}%`;
    this.pct.textContent = `${percent}%`;
    this.barWrap.setAttribute('aria-valuenow', String(percent));
    if (label) this.label.textContent = label;
  }

  finish(): void {
    this.set(1, 'Siap. Selamat berkendara.');
    this.root.setAttribute('aria-busy', 'false');
    this.root.classList.add('done');
    window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.root.hidden = true;
    }, 520);
  }

  fail(message: string): void {
    this.root.classList.add('failed');
    this.root.setAttribute('aria-busy', 'false');
    this.label.textContent = message;
  }
}
