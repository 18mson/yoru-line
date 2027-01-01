import type { Rank } from './rankConfig';

export const RECORDS_STORAGE_KEY = 'yoru-line.records.v1';
export const MAX_BOARD_RUNS = 5;

export interface RunRecord {
  score: number;
  distanceKm: number;
  rank: Rank;
  /** Epoch ms saat run selesai. */
  at: number;
}

export interface RecordBoard {
  /** Skor terbaik sepanjang masa (0 = belum ada). */
  best: number;
  /** 5 run terbaik, terurut skor menurun. */
  runs: RunRecord[];
}

const emptyBoard = (): RecordBoard => ({ best: 0, runs: [] });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const finiteNonNeg = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const isRank = (v: unknown): v is Rank => v === 'S' || v === 'A' || v === 'B' || v === 'C' || v === 'D';

function parseRun(r: unknown): RunRecord | null {
  if (!isRecord(r)) return null;
  const score = Math.floor(finiteNonNeg(r.score));
  if (score <= 0) return null;
  return {
    score,
    distanceKm: finiteNonNeg(r.distanceKm),
    rank: isRank(r.rank) ? r.rank : 'D',
    at: finiteNonNeg(r.at),
  };
}

/** Baca papan rekor JSON dengan aman; data rusak/hilang kembali ke papan kosong. */
export function parseRecordBoard(raw: string | null): RecordBoard {
  if (!raw) return emptyBoard();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyBoard();
  }
  if (!isRecord(data)) return emptyBoard();
  const runs: RunRecord[] = [];
  if (Array.isArray(data.runs)) {
    for (const r of data.runs) {
      const parsed = parseRun(r);
      if (parsed) runs.push(parsed);
    }
  }
  runs.sort((a, b) => b.score - a.score || a.at - b.at);
  const trimmed = runs.slice(0, MAX_BOARD_RUNS);
  const best = Math.max(Math.floor(finiteNonNeg(data.best)), trimmed[0]?.score ?? 0);
  return { best, runs: trimmed };
}

export function serializeRecordBoard(board: RecordBoard): string {
  return JSON.stringify(board);
}

export interface AddRunResult {
  board: RecordBoard;
  /** true bila skor run ini mengalahkan rekor sebelumnya (dan > 0). */
  newRecord: boolean;
  /** Selisih terhadap rekor lama (0 bila bukan rekor baru). */
  delta: number;
}

/** Masukkan run ke papan rekor; tidak memutasi board masukan. */
export function addRunToBoard(board: RecordBoard, run: RunRecord): AddRunResult {
  const score = Math.floor(Math.max(0, Number.isFinite(run.score) ? run.score : 0));
  if (score <= 0) {
    return { board: { best: board.best, runs: [...board.runs] }, newRecord: false, delta: 0 };
  }
  const newRecord = score > board.best;
  const delta = newRecord ? score - board.best : 0;
  const entry: RunRecord = { ...run, score };
  const runs = [...board.runs, entry]
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, MAX_BOARD_RUNS);
  return {
    board: { best: Math.max(board.best, score), runs },
    newRecord,
    delta,
  };
}

export interface RecordStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): RecordStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadRecordBoard(storage: RecordStorage | null = defaultStorage()): RecordBoard {
  if (!storage) return emptyBoard();
  try {
    return parseRecordBoard(storage.getItem(RECORDS_STORAGE_KEY));
  } catch {
    return emptyBoard();
  }
}

export function saveRecordBoard(board: RecordBoard, storage: RecordStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(RECORDS_STORAGE_KEY, serializeRecordBoard(board));
  } catch {
    // localStorage penuh/tidak tersedia: rekor tetap jalan di sesi ini.
  }
}
