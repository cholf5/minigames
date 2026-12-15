import { describe, expect, it } from 'vitest';
import {
  BLACK,
  BOARD_SIZE,
  EMPTY,
  GomokuEngine,
  WHITE,
  createEmptyBoard,
  findWinLine,
  getOpponent,
  isBoardFull,
  undoCountFor,
  type Board,
  type Move,
  type Player,
} from './engine';

function playLine(engine: GomokuEngine, cells: Array<[number, number]>): void {
  for (const [row, col] of cells) {
    const outcome = engine.place(row, col);
    expect(outcome).not.toBeNull();
  }
}

function patternColor(row: number, col: number): Player {
  return (col + 2 * row) % 4 < 2 ? BLACK : WHITE;
}

/** Fills the board with a 2×2-block checker pattern that never contains five in a row. */
function fillDrawBoard(engine: GomokuEngine, lastMoves: Array<[number, number]>): void {
  const blacks: Array<[number, number]> = [];
  const whites: Array<[number, number]> = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (patternColor(row, col) === BLACK) blacks.push([row, col]);
      else whites.push([row, col]);
    }
  }
  expect(blacks.length).toBe(113);
  expect(whites.length).toBe(112);
  for (let i = 0; i < whites.length; i += 1) {
    playLine(engine, [blacks[i]!, whites[i]!]);
  }
  lastMoves.push(blacks[blacks.length - 1]!);
}

describe('Gomoku pure rules', () => {
  it('creates an empty 15×15 board', () => {
    const board = createEmptyBoard();
    expect(board).toHaveLength(BOARD_SIZE);
    expect(board.every((row) => row.length === BOARD_SIZE)).toBe(true);
    expect(board.flat().every((value) => value === EMPTY)).toBe(true);
    expect(isBoardFull(board)).toBe(false);
  });

  it('alternates turns starting with black and rejects illegal moves', () => {
    const engine = new GomokuEngine();
    expect(engine.current).toBe(BLACK);
    const first = engine.place(7, 7);
    expect(first?.move).toEqual({ row: 7, col: 7, player: BLACK });
    expect(engine.board[7]![7]).toBe(BLACK);
    expect(engine.current).toBe(WHITE);
    expect(engine.lastMove).toEqual({ row: 7, col: 7, player: BLACK });

    // Occupied cell.
    expect(engine.place(7, 7)).toBeNull();
    // Out of bounds.
    expect(engine.place(-1, 0)).toBeNull();
    expect(engine.place(0, BOARD_SIZE)).toBeNull();
    expect(engine.history).toHaveLength(1);

    const second = engine.place(0, 0);
    expect(second?.move.player).toBe(WHITE);
    expect(engine.current).toBe(BLACK);
  });

  it('supports custom starting player', () => {
    const engine = new GomokuEngine(WHITE);
    expect(engine.current).toBe(WHITE);
    engine.place(7, 7);
    expect(engine.board[7]![7]).toBe(WHITE);
    expect(engine.current).toBe(BLACK);
    engine.reset();
    expect(engine.current).toBe(WHITE);
  });

  it('detects horizontal five and returns the winning cells', () => {
    const engine = new GomokuEngine();
    playLine(engine, [
      [7, 3],
      [0, 0],
      [7, 4],
      [0, 1],
      [7, 5],
      [0, 2],
      [7, 6],
      [0, 3],
    ]);
    const outcome = engine.place(7, 7);
    expect(outcome?.status).toBe('won');
    expect(outcome?.winner).toBe(BLACK);
    expect(outcome?.winLine).toHaveLength(5);
    expect(outcome?.winLine.map((p) => p.col)).toEqual([3, 4, 5, 6, 7]);
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(BLACK);
    // Moves are rejected after the game ends.
    expect(engine.place(10, 10)).toBeNull();
  });

  it('detects vertical and diagonal fives', () => {
    const vertical = new GomokuEngine();
    playLine(vertical, [
      [2, 5],
      [0, 0],
      [3, 5],
      [0, 1],
      [4, 5],
      [0, 2],
      [5, 5],
      [0, 3],
    ]);
    expect(vertical.place(6, 5)?.status).toBe('won');

    const diag = new GomokuEngine();
    playLine(diag, [
      [3, 3],
      [0, 2],
      [4, 4],
      [0, 3],
      [5, 5],
      [0, 4],
      [6, 6],
      [0, 5],
    ]);
    const outcome = diag.place(7, 7);
    expect(outcome?.status).toBe('won');
    expect(outcome?.winLine).toEqual([
      { row: 3, col: 3 },
      { row: 4, col: 4 },
      { row: 5, col: 5 },
      { row: 6, col: 6 },
      { row: 7, col: 7 },
    ]);

    const anti = new GomokuEngine();
    playLine(anti, [
      [2, 10],
      [0, 2],
      [3, 9],
      [0, 3],
      [4, 8],
      [0, 4],
      [5, 7],
      [0, 5],
    ]);
    const antiOutcome = anti.place(6, 6);
    expect(antiOutcome?.status).toBe('won');
    expect(antiOutcome?.winner).toBe(BLACK);
    expect(antiOutcome?.winLine).toHaveLength(5);
  });

  it('counts overlines (six or more) as a win and highlights the full run', () => {
    const overline = new GomokuEngine();
    // Build 1 1 1 0 1 1 1 then fill the gap for six.
    playLine(overline, [
      [4, 4],
      [0, 0],
      [4, 5],
      [0, 1],
      [4, 6],
      [0, 2],
      [4, 8],
      [0, 3],
      [4, 9],
      [0, 5],
      [4, 10],
      [0, 6],
    ]);
    expect(overline.status).toBe('playing');
    const outcome = overline.place(4, 7);
    expect(outcome?.status).toBe('won');
    expect(outcome?.winLine).toHaveLength(7);
    expect(outcome?.winLine.map((p) => p.col)).toEqual([4, 5, 6, 7, 8, 9, 10]);
  });

  it('does not declare a win for four in a row or a blocked/gapped line', () => {
    const engine = new GomokuEngine();
    playLine(engine, [
      [5, 1],
      [0, 0],
      [5, 2],
      [0, 1],
      [5, 3],
      [0, 2],
      [5, 4],
      [0, 3],
    ]);
    expect(engine.status).toBe('playing');
    // White plays at the open end to block.
    engine.place(5, 5);
    expect(engine.place(5, 0)?.status).not.toBe('won');
    const board = createEmptyBoard();
    board[8]![2] = BLACK;
    board[8]![3] = BLACK;
    board[8]![5] = BLACK;
    board[8]![6] = BLACK;
    board[8]![7] = BLACK;
    expect(findWinLine(board, 8, 3, BLACK)).toBeNull();
  });

  it('ignores lines that are not through the played stone', () => {
    const board: Board = createEmptyBoard();
    for (let col = 0; col < 5; col += 1) board[0]![col] = BLACK;
    expect(findWinLine(board, 5, 5, BLACK)).toBeNull();
    board[0]![5] = BLACK;
    expect(findWinLine(board, 0, 5, BLACK)).toHaveLength(6);
    expect(findWinLine(board, 0, 5, WHITE)).toBeNull();
  });

  it('ends in a draw when the board fills without five in a row', () => {
    const engine = new GomokuEngine();
    const last: Array<[number, number]> = [];
    fillDrawBoard(engine, last);
    expect(engine.history).toHaveLength(224);
    expect(engine.status).toBe('playing');
    const outcome = engine.place(last[0]![0], last[0]![1]);
    expect(outcome?.status).toBe('draw');
    expect(outcome?.winner).toBeNull();
    expect(outcome?.winLine).toEqual([]);
    expect(engine.status).toBe('draw');
    expect(isBoardFull(engine.board)).toBe(true);
    expect(engine.place(0, 0)).toBeNull();
  });
});

describe('GomokuEngine undo', () => {
  it('undoes moves, restores the turn and clears a finished state', () => {
    const engine = new GomokuEngine();
    playLine(engine, [
      [7, 3],
      [0, 0],
      [7, 4],
      [0, 1],
      [7, 5],
      [0, 2],
      [7, 6],
      [0, 3],
      [7, 7],
    ]);
    expect(engine.status).toBe('won');
    const removed = engine.undo(1);
    expect(removed).toHaveLength(1);
    expect(removed[0]).toEqual({ row: 7, col: 7, player: BLACK });
    expect(engine.status).toBe('playing');
    expect(engine.winner).toBeNull();
    expect(engine.winLine).toEqual([]);
    expect(engine.board[7]![7]).toBe(EMPTY);
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove).toEqual({ row: 0, col: 3, player: WHITE });

    engine.undo(2);
    expect(engine.history).toHaveLength(6);
    expect(engine.board[7]![6]).toBe(EMPTY);
    expect(engine.board[0]![3]).toBe(EMPTY);
    expect(engine.current).toBe(BLACK);

    engine.undo(999);
    expect(engine.history).toHaveLength(0);
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove).toBeNull();
    expect(engine.undo(1)).toEqual([]);
  });

  it('undoes a draw back to a playable state', () => {
    const engine = new GomokuEngine();
    const last: Array<[number, number]> = [];
    fillDrawBoard(engine, last);
    engine.place(last[0]![0], last[0]![1]);
    expect(engine.status).toBe('draw');
    engine.undo(1);
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove?.player).toBe(WHITE);
    expect(engine.place(last[0]![0], last[0]![1])?.status).toBe('draw');
  });

  it('restores the starting player when the board is empty after undo', () => {
    const engine = new GomokuEngine(WHITE);
    engine.place(7, 7);
    engine.undo(1);
    expect(engine.current).toBe(WHITE);
    expect(engine.history).toHaveLength(0);
  });
});

describe('undoCountFor', () => {
  const move = (player: Player): Move => ({ row: 0, col: 0, player });

  it('rewinds to the human turn in AI mode', () => {
    const history: Move[] = [move(BLACK), move(WHITE), move(BLACK), move(WHITE)];
    // Human black: undo AI reply + human move.
    expect(undoCountFor(history.slice(0, 2), 'ai', BLACK)).toBe(2);
    // Human black right after placing (AI still thinking): undo one move.
    expect(undoCountFor(history.slice(0, 1), 'ai', BLACK)).toBe(1);
    // Human white after the AI's opening move has nothing to undo.
    expect(undoCountFor(history.slice(0, 1), 'ai', WHITE)).toBe(0);
    // Human white right after playing: undo the human move.
    expect(undoCountFor(history.slice(0, 2), 'ai', WHITE)).toBe(1);
    // Human white on their turn after AI replied: undo AI reply + human move.
    expect(undoCountFor(history.slice(0, 3), 'ai', WHITE)).toBe(2);
    // Empty history.
    expect(undoCountFor([], 'ai', BLACK)).toBe(0);
  });

  it('rewinds up to two moves in local two-player mode', () => {
    const history: Move[] = [move(BLACK), move(WHITE), move(BLACK)];
    expect(undoCountFor(history, 'pvp', BLACK)).toBe(2);
    expect(undoCountFor(history.slice(0, 1), 'pvp', BLACK)).toBe(1);
    expect(undoCountFor([], 'pvp', BLACK)).toBe(0);
  });

  it('returns the opponent colour', () => {
    expect(getOpponent(BLACK)).toBe(WHITE);
    expect(getOpponent(WHITE)).toBe(BLACK);
  });
});
