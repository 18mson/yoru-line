import { loadRecordBoard } from './records';
import type { UiFx } from './uiFx';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmtInt = new Intl.NumberFormat('id-ID');
const fmtKm = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtDate = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' });

/** Panel Papan Skor top-5 dari localStorage (`yoru-line.records.v1`). */
export class ScoresPanel {
  private readonly root = $('scoresPanel');
  private readonly listEl = $('scoresList');
  private readonly bestEl = $('scoresBest');
  private readonly closeBtn = $<HTMLButtonElement>('scoresClose');
  private openState = false;

  onClose: () => void = () => {};

  constructor(private readonly fx: UiFx) {
    this.closeBtn.addEventListener('click', () => {
      this.closeBtn.blur();
      this.requestClose();
    });
  }

  get isOpen(): boolean {
    return this.openState;
  }

  open(): void {
    this.openState = true;
    this.render();
    this.root.hidden = false;
    this.closeBtn.classList.add('focus');
  }

  close(): void {
    this.openState = false;
    this.root.hidden = true;
    this.closeBtn.classList.remove('focus');
  }

  requestClose(): void {
    if (!this.openState) return;
    this.fx.menuMoveSound();
    this.onClose();
  }

  private render(): void {
    const board = loadRecordBoard();
    this.bestEl.textContent = fmtInt.format(board.best);
    this.listEl.textContent = '';

    if (board.runs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'scoreEmpty';
      empty.textContent = 'Belum ada catatan run. Mulai berkendara untuk mencetak rekor pertamamu.';
      this.listEl.appendChild(empty);
      return;
    }

    board.runs.forEach((run, i) => {
      const row = document.createElement('div');
      row.className = 'scoreRow';

      const pos = document.createElement('span');
      pos.className = 'scorePos';
      pos.textContent = `#${i + 1}`;

      const rank = document.createElement('span');
      rank.className = 'scoreRank';
      rank.textContent = run.rank;

      const score = document.createElement('span');
      score.className = 'scoreVal';
      score.textContent = fmtInt.format(run.score);

      const meta = document.createElement('span');
      meta.className = 'scoreMeta';
      const dateStr = run.at > 0 ? ` · ${fmtDate.format(new Date(run.at))}` : '';
      meta.textContent = `${fmtKm.format(run.distanceKm)} km${dateStr}`;

      row.append(pos, rank, score, meta);
      this.listEl.appendChild(row);
    });
  }
}
