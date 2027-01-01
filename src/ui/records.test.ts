import { describe, expect, it } from 'vitest';
import {
  addRunToBoard, loadRecordBoard, MAX_BOARD_RUNS, parseRecordBoard, RECORDS_STORAGE_KEY,
  saveRecordBoard, serializeRecordBoard, type RecordBoard, type RunRecord, type RecordStorage,
} from './records';

const run = (score: number, at = 1): RunRecord => ({ score, distanceKm: 1.5, rank: 'C', at });

function memoryStorage(initial: Record<string, string> = {}): RecordStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

describe('ui/records — papan rekor lokal', () => {
  it('parse data rusak/kosong kembali ke papan kosong', () => {
    expect(parseRecordBoard(null)).toEqual({ best: 0, runs: [] });
    expect(parseRecordBoard('{')).toEqual({ best: 0, runs: [] });
    expect(parseRecordBoard('[]')).toEqual({ best: 0, runs: [] });
    expect(parseRecordBoard(JSON.stringify({ best: -5, runs: [{ score: 'x' }, { score: 100, rank: 'X' }] })))
      .toEqual({ best: 100, runs: [{ score: 100, distanceKm: 0, rank: 'D', at: 0 }] });
  });

  it('run pertama > 0 selalu jadi rekor baru; skor 0 tidak mencatat rekor', () => {
    const empty: RecordBoard = { best: 0, runs: [] };
    const a = addRunToBoard(empty, run(1200, 10));
    expect(a.newRecord).toBe(true);
    expect(a.delta).toBe(1200);
    expect(a.board.best).toBe(1200);
    expect(empty).toEqual({ best: 0, runs: [] });

    const zero = addRunToBoard(empty, run(0, 10));
    expect(zero.newRecord).toBe(false);
    expect(zero.board.runs).toEqual([]);
  });

  it('rekor baru hanya jika skor melebihi rekor sebelumnya', () => {
    const board = addRunToBoard({ best: 0, runs: [] }, run(1000, 1)).board;
    const tie = addRunToBoard(board, run(1000, 2));
    expect(tie.newRecord).toBe(false);
    expect(tie.delta).toBe(0);
    expect(tie.board.best).toBe(1000);
    const better = addRunToBoard(board, run(1750, 3));
    expect(better.newRecord).toBe(true);
    expect(better.delta).toBe(750);
    expect(better.board.best).toBe(1750);
  });

  it('papan menyimpan 5 run terbaik terurut menurun', () => {
    let board: RecordBoard = { best: 0, runs: [] };
    for (const [i, s] of [100, 900, 300, 700, 500, 1200, 200].entries()) {
      board = addRunToBoard(board, run(s, i)).board;
    }
    expect(board.runs).toHaveLength(MAX_BOARD_RUNS);
    expect(board.runs.map((r) => r.score)).toEqual([1200, 900, 700, 500, 300]);
    expect(board.best).toBe(1200);
  });

  it('load/save memakai localStorage dengan aman', () => {
    const storage = memoryStorage();
    expect(loadRecordBoard(storage)).toEqual({ best: 0, runs: [] });
    const board: RecordBoard = { best: 4200, runs: [run(4200, 99)] };
    saveRecordBoard(board, storage);
    expect(loadRecordBoard(storage)).toEqual(board);
    expect(parseRecordBoard(serializeRecordBoard(board))).toEqual(board);
    expect(storage.getItem(RECORDS_STORAGE_KEY)).toBeTruthy();
    expect(loadRecordBoard(null)).toEqual({ best: 0, runs: [] });
  });
});
