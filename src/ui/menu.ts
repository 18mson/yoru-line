import { formatDistanceKm, formatScore, type UiFx } from './uiFx';
import { loadRecordBoard } from './records';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface MenuHandlers {
  onStart: () => void;
  onSettings: (open: boolean) => void;
}

/** Menu utama (Home): fokus, navigasi keyboard, papan skor lokal, dan animasi lewat UiFx. */
export class MenuScreen {
  private readonly root = $('menu');
  private readonly buttons: HTMLButtonElement[];
  private readonly items: HTMLElement[];
  private readonly homeBestEl = $('homeBest');
  private readonly scoreboardEl = $('scoreboard');
  private readonly scoreboardListEl = $('scoreboardList');
  private readonly scoreboardEmptyEl = $('scoreboardEmpty');

  private focused = 0;
  private busy = false;
  private scoreboardOpen = false;
  private settingsOpen = false;

  constructor(private readonly fx: UiFx, private readonly handlers: MenuHandlers) {
    this.buttons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-menu-btn]'));
    this.items = Array.from(this.root.querySelectorAll<HTMLElement>('[data-menu-item]'));
    this.buttons.forEach((btn, i) => {
      btn.addEventListener('pointerenter', () => {
        if (!this.isOpen || this.busy || this.scoreboardOpen) return;
        this.setFocus(i);
      });
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); });
      btn.addEventListener('click', () => {
        if (!this.isOpen || this.busy) return;
        btn.blur();
        this.setFocus(i);
        this.confirm();
      });
    });
    $('scoreboardClose').addEventListener('click', () => this.closeScoreboard());
    $('scoreboard').addEventListener('click', (e) => {
      if (e.target === this.scoreboardEl) this.closeScoreboard();
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  get isScoreboardOpen(): boolean {
    return this.scoreboardOpen;
  }

  /** Tampilkan menu: judul lalu tombol meluncur dari kiri (jeda 60 ms per item). */
  show(): void {
    const board = loadRecordBoard();
    this.homeBestEl.textContent = formatScore(board.best);
    this.closeScoreboard();
    this.settingsOpen = false;
    this.busy = false;
    this.focused = 0;
    this.root.hidden = false;
    this.buttons.forEach((b) => b.classList.remove('focus'));
    this.fx.animateMenuIn(this.items);
    this.setFocus(0);
  }

  hide(): void {
    this.closeScoreboard();
    this.settingsOpen = false;
    this.root.hidden = true;
    this.busy = false;
  }

  move(direction: number): void {
    if (!this.isOpen || this.busy || this.scoreboardOpen || this.buttons.length === 0) return;
    const next = (this.focused + direction + this.buttons.length) % this.buttons.length;
    if (next === this.focused) return;
    this.setFocus(next);
    this.fx.menuMoveSound();
  }

  confirm(): void {
    if (!this.isOpen || this.busy) return;
    if (this.scoreboardOpen) {
      this.closeScoreboard();
      return;
    }
    const btn = this.buttons[this.focused];
    if (!btn) return;
    if (this.fx.isMenuSelecting) return;
    this.busy = true;
    const key = btn.dataset.menuBtn ?? '';
    const action = this.actionFor(key);
    this.fx.selectMenuButton(btn, action, () => { this.busy = false; });
  }

  back(): void {
    if (!this.isOpen) return;
    if (this.scoreboardOpen) {
      this.closeScoreboard();
    } else if (this.settingsOpen) {
      this.settingsOpen = false;
      this.handlers.onSettings(false);
    }
  }

  private setFocus(index: number): void {
    const prev = this.buttons[this.focused];
    if (prev && this.focused !== index) this.fx.setMenuFocus(prev, false);
    this.focused = index;
    const next = this.buttons[index];
    if (next) this.fx.setMenuFocus(next, true);
  }

  private actionFor(key: string): () => void {
    switch (key) {
      case 'start': return () => this.handlers.onStart();
      case 'settings': return () => {
        this.settingsOpen = !this.settingsOpen;
        this.handlers.onSettings(this.settingsOpen);
      };
      case 'scores': return () => this.openScoreboard();
      default: return () => {};
    }
  }

  private openScoreboard(): void {
    if (this.settingsOpen) {
      this.settingsOpen = false;
      this.handlers.onSettings(false);
    }
    const board = loadRecordBoard();
    this.scoreboardListEl.replaceChildren();
    const runs = board.runs;
    this.scoreboardEmptyEl.hidden = runs.length > 0;
    this.scoreboardListEl.hidden = runs.length === 0;
    runs.forEach((run, i) => {
      const row = document.createElement('li');
      row.className = 'scoreRow';
      const pos = document.createElement('span');
      pos.className = 'srPos';
      pos.textContent = `${i + 1}`;
      const rank = document.createElement('span');
      rank.className = 'srRank';
      rank.textContent = run.rank;
      const score = document.createElement('span');
      score.className = 'srScore';
      score.textContent = formatScore(run.score);
      const dist = document.createElement('span');
      dist.className = 'srDist';
      dist.textContent = formatDistanceKm(run.distanceKm);
      const date = document.createElement('span');
      date.className = 'srDate';
      date.textContent = run.at > 0
        ? new Date(run.at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })
        : '—';
      row.append(pos, rank, score, dist, date);
      this.scoreboardListEl.append(row);
    });
    this.scoreboardOpen = true;
    this.scoreboardEl.hidden = false;
  }

  private closeScoreboard(): void {
    this.scoreboardOpen = false;
    this.scoreboardEl.hidden = true;
  }
}
