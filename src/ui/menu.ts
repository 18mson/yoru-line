import { formatScore, type UiFx } from './uiFx';
import { loadRecordBoard } from './records';
import { ScoresPanel } from './scoresPanel';
import { SettingsPanel } from './settingsPanel';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface MenuHandlers {
  onStart: () => void;
  onTutorial: () => void;
}

/** Menu utama (Home): fokus tombol aktif, navigasi keyboard/gamepad, dan panel Pengaturan bertab. */
export class MenuScreen {
  private readonly root = $('menu');
  private readonly buttons: HTMLButtonElement[];
  private readonly enabledButtons: HTMLButtonElement[];
  private readonly items: HTMLElement[];
  private readonly homeBestEl = $('homeBest');
  private readonly settingsPanel: SettingsPanel;
  private readonly scoresPanel: ScoresPanel;

  private focused = 0;
  private busy = false;
  private settingsOpen = false;
  private scoresOpen = false;

  constructor(private readonly fx: UiFx, private readonly handlers: MenuHandlers) {
    this.buttons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-menu-btn]'));
    this.enabledButtons = this.buttons.filter((b) => !b.disabled);
    this.items = Array.from(this.root.querySelectorAll<HTMLElement>('[data-menu-item]'));
    this.settingsPanel = new SettingsPanel(fx);
    this.settingsPanel.onClose = () => this.closeSettings();
    this.settingsPanel.onReplayTutorial = () => {
      this.closeSettings();
      this.handlers.onTutorial();
    };
    this.scoresPanel = new ScoresPanel(fx);
    this.scoresPanel.onClose = () => this.closeScores();

    this.buttons.forEach((btn) => {
      btn.addEventListener('pointerenter', () => {
        if (!this.isOpen || this.busy || this.settingsOpen || this.scoresOpen || btn.disabled) return;
        const i = this.enabledButtons.indexOf(btn);
        if (i >= 0) this.setFocus(i);
      });
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); });
      btn.addEventListener('click', () => {
        if (!this.isOpen || this.busy || this.settingsOpen || this.scoresOpen || btn.disabled) return;
        btn.blur();
        const i = this.enabledButtons.indexOf(btn);
        if (i >= 0) {
          this.setFocus(i);
          this.confirm();
        }
      });
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden && !this.settingsOpen && !this.scoresOpen;
  }

  /** Tampilkan menu: judul lalu tombol meluncur dari kiri (jeda 60 ms per item). */
  show(): void {
    const board = loadRecordBoard();
    this.homeBestEl.textContent = formatScore(board.best);
    this.closeSettings();
    this.closeScores();
    this.busy = false;
    this.focused = 0;
    this.root.hidden = false;
    this.buttons.forEach((b) => b.classList.remove('focus'));
    this.fx.animateMenuIn(this.items);
    this.setFocus(0);
  }

  hide(): void {
    this.closeSettings();
    this.closeScores();
    this.root.hidden = true;
    this.busy = false;
    this.buttons.forEach((b) => b.classList.remove('focus'));
  }

  move(direction: number): void {
    if (this.settingsOpen) {
      this.settingsPanel.moveY(direction);
      return;
    }
    if (this.scoresOpen) return;
    if (!this.isOpen || this.busy || this.enabledButtons.length === 0) return;
    const next = (this.focused + direction + this.enabledButtons.length) % this.enabledButtons.length;
    if (next === this.focused) return;
    this.setFocus(next);
    this.fx.menuMoveSound();
  }

  moveX(direction: number): void {
    if (this.settingsOpen) this.settingsPanel.moveX(direction);
    else if (!this.scoresOpen) this.move(direction);
  }

  confirm(): void {
    if (this.settingsOpen) {
      if (this.busy) return;
      this.settingsPanel.confirm();
      return;
    }
    if (this.scoresOpen) {
      if (!this.busy) this.closeScores();
      return;
    }
    if (!this.isOpen || this.busy) return;
    const btn = this.enabledButtons[this.focused];
    if (!btn) return;
    if (this.fx.isMenuSelecting) return;
    this.busy = true;
    const key = btn.dataset.menuBtn ?? '';
    const action = this.actionFor(key);
    this.fx.selectMenuButton(btn, action, () => { this.busy = false; });
  }

  back(): void {
    if (this.settingsOpen) {
      this.closeSettings();
      return;
    }
    if (this.scoresOpen) {
      this.closeScores();
      return;
    }
    if (!this.isOpen) return;
  }

  private setFocus(index: number): void {
    const prev = this.enabledButtons[this.focused];
    if (prev && this.focused !== index) this.fx.setMenuFocus(prev, false);
    this.focused = index;
    const next = this.enabledButtons[index];
    if (next) this.fx.setMenuFocus(next, true);
  }

  private actionFor(key: string): () => void {
    switch (key) {
      case 'start': return () => this.handlers.onStart();
      case 'tutorial': return () => this.handlers.onTutorial();
      case 'scores': return () => this.openScores();
      case 'settings': return () => this.openSettings();
      default: return () => {};
    }
  }

  private openScores(): void {
    const prev = this.enabledButtons[this.focused];
    if (prev) this.fx.setMenuFocus(prev, false);
    this.scoresOpen = true;
    this.root.hidden = true;
    this.scoresPanel.open();
  }

  private closeScores(): void {
    if (!this.scoresOpen) {
      this.scoresPanel.close();
      return;
    }
    this.scoresOpen = false;
    this.scoresPanel.close();
    this.root.hidden = false;
    const idx = this.enabledButtons.findIndex((b) => b.dataset.menuBtn === 'scores');
    this.focused = Math.max(0, idx);
    const btn = this.enabledButtons[this.focused];
    if (btn) this.fx.setMenuFocus(btn, true);
  }

  private openSettings(): void {
    const prev = this.enabledButtons[this.focused];
    if (prev) this.fx.setMenuFocus(prev, false);
    this.settingsOpen = true;
    this.root.hidden = true;
    this.settingsPanel.open();
  }

  private closeSettings(): void {
    if (!this.settingsOpen) {
      this.settingsPanel.close();
      return;
    }
    this.settingsOpen = false;
    this.settingsPanel.close();
    this.root.hidden = false;
    const settingsIndex = this.enabledButtons.findIndex((b) => b.dataset.menuBtn === 'settings');
    this.focused = Math.max(0, settingsIndex);
    const btn = this.enabledButtons[this.focused];
    if (btn) this.fx.setMenuFocus(btn, true);
  }
}
