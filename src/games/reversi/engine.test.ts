import { describe, expect, it } from 'vitest';
import {
  BLACK,
  BOARD_SIZE,
  EMPTY,
  ReversiEngine,
  WHITE,
  boardAfterMove,
  boardFromCells,
  compareScores,
  countDiscs,
  createEmptyBoard,
  createInitialBoard,
  flattenBoard,
  flipsFor,
  getOpponent,
  isLegalMove,
  legalMoves,
  undoCountFor,
  type Board,
  type Move,
  type Player,
} from './engine';

function boardWith(stones: Array<[number, number, Player]>): Board {
  const board = createEmptyBoard();
  for (const [row, col, player] of stones) board[row]![col] = player;
  return board;
}

/**
 * A crafted position where black's move at (0,2) leaves white with no legal move while
 * black can still play (7,2). The second move then ends the game 60–0.
 */
function passPosition(): Board {
  const board = createEmptyBoard();
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) board[row]![col] = BLACK;
  }
  for (const row of [0, BOARD_SIZE - 1]) {
    board[row]![0] = EMPTY;
    board[row]![1] = EMPTY;
    board[row]![2] = EMPTY;
    board[row]![3] = WHITE;
  }
  return board;
}

function expectSameBoard(actual: Board, expected: Board): void {
  expect(actual).toEqual(expected);
}

describe('Reversi board helpers', () => {
  it('sets up the standard four-disc opening', () => {
    const board = createInitialBoard();
    expect(board).toHaveLength(8);
    expect(board[3]![3]).toBe(WHITE);
    expect(board[3]![4]).toBe(BLACK);
    expect(board[4]![3]).toBe(BLACK);
    expect(board[4]![4]).toBe(WHITE);
    expect(countDiscs(board)).toEqual({ black: 2, white: 2 });
    expect(board.flat().filter((cell) => cell === EMPTY)).toHaveLength(60);
  });

  it('finds the four legal opening moves for black', () => {
    const board = createInitialBoard();
    const moves = legalMoves(board, BLACK);
    expect(moves.map(({ row, col }) => [row, col])).toEqual([
      [2, 3],
      [3, 2],
      [4, 5],
      [5, 4],
    ]);
    for (const move of moves) expect(move.flips).toHaveLength(1);
    expect(legalMoves(board, WHITE).map(({ row, col }) => [row, col])).toEqual([
      [2, 4],
      [3, 5],
      [4, 2],
      [5, 3],
    ]);
  });

  it('captures along all eight directions', () => {
    const board = createEmptyBoard();
    const directions: Array<[number, number]> = [
      [-1, -1],
      [-1, 0],
      [-1, 1],
      [0, -1],
      [0, 1],
      [1, -1],
      [1, 0],
      [1, 1],
    ];
    for (const [dr, dc] of directions) board[4 + dr]![4 + dc] = WHITE;
    for (const [dr, dc] of directions) board[4 + dr * 2]![4 + dc * 2] = BLACK;

    const flips = flipsFor(board, 4, 4, BLACK);
    expect(flips).toHaveLength(8);
    for (const [dr, dc] of directions) {
      expect(flips).toContainEqual({ row: 4 + dr, col: 4 + dc });
    }
    expect(isLegalMove(board, 4, 4, BLACK)).toBe(true);
    expect(flipsFor(board, 4, 4, WHITE)).toHaveLength(0);
    expect(flipsFor(board, 0, 0, BLACK)).toHaveLength(0);
    expect(flipsFor(board, -1, 4, BLACK)).toHaveLength(0);
    expect(flipsFor(board, 8, 4, BLACK)).toHaveLength(0);
  });

  it('only supports moves that capture at least one disc', () => {
    const board = createInitialBoard();
    expect(flipsFor(board, 0, 0, BLACK)).toEqual([]);
    expect(isLegalMove(board, 0, 0, BLACK)).toBe(false);
    expect(isLegalMove(board, 3, 3, BLACK)).toBe(false);
    expect(isLegalMove(board, 2, 3, BLACK)).toBe(true);
    expect(boardAfterMove(board, 0, 0, BLACK)).toBeNull();
  });

  it('returns a new board after a legal move without mutating the input', () => {
    const board = createInitialBoard();
    const snapshot = JSON.stringify(board);
    const next = boardAfterMove(board, 2, 3, BLACK);
    expect(next).not.toBeNull();
    expect(JSON.stringify(board)).toBe(snapshot);
    expect(next![2]![3]).toBe(BLACK);
    expect(next![3]![3]).toBe(BLACK);
    expect(countDiscs(next!)).toEqual({ black: 4, white: 1 });
  });

  it('counts discs and compares scores including draws', () => {
    const board = boardWith([
      [0, 0, BLACK],
      [0, 1, BLACK],
      [1, 0, WHITE],
      [1, 1, WHITE],
    ]);
    expect(countDiscs(board)).toEqual({ black: 2, white: 2 });
    expect(compareScores({ black: 2, white: 2 })).toBe('draw');
    expect(compareScores({ black: 33, white: 31 })).toBe(BLACK);
    expect(compareScores({ black: 10, white: 54 })).toBe(WHITE);
    expect(getOpponent(BLACK)).toBe(WHITE);
    expect(getOpponent(WHITE)).toBe(BLACK);
  });

  it('round-trips flat boards and ignores malformed values', () => {
    const board = createInitialBoard();
    const cells = flattenBoard(board);
    expect(cells).toHaveLength(64);
    expect(boardFromCells(cells)).toEqual(board);

    const malformed = boardFromCells([1, 9, 2, -3]);
    expect(malformed[0]![0]).toBe(BLACK);
    expect(malformed[0]![1]).toBe(EMPTY);
    expect(malformed[0]![2]).toBe(WHITE);
    expect(malformed[0]![3]).toBe(EMPTY);
    expect(malformed[7]![7]).toBe(EMPTY);
  });
});

describe('ReversiEngine turns, passes and finishing', () => {
  it('alternates turns and flips captured discs', () => {
    const engine = new ReversiEngine();
    expect(engine.current).toBe(BLACK);
    expect(engine.status).toBe('playing');
    expect(engine.lastMove).toBeNull();

    const outcome = engine.play(2, 3);
    expect(outcome).not.toBeNull();
    expect(outcome!.move.player).toBe(BLACK);
    expect(outcome!.move.flips).toEqual([{ row: 3, col: 3 }]);
    expect(outcome!.scores).toEqual({ black: 4, white: 1 });
    expect(outcome!.skipped).toBeNull();
    expect(engine.current).toBe(WHITE);
    expect(engine.board[3]![3]).toBe(BLACK);
    expect(engine.board[2]![3]).toBe(BLACK);
    expect(engine.history).toHaveLength(1);
    expect(engine.lastMove).toBe(outcome!.move);

    const reply = engine.play(2, 4);
    expect(reply!.move.player).toBe(WHITE);
    expect(engine.current).toBe(BLACK);
    expect(engine.scores).toEqual({ black: 3, white: 3 });
  });

  it('rejects occupied, out-of-bounds and non-capturing moves', () => {
    const engine = new ReversiEngine();
    const before = JSON.stringify(engine.board);
    expect(engine.play(3, 3)).toBeNull();
    expect(engine.play(0, 0)).toBeNull();
    expect(engine.play(-1, 0)).toBeNull();
    expect(engine.play(8, 0)).toBeNull();
    expect(JSON.stringify(engine.board)).toBe(before);
    expect(engine.history).toHaveLength(0);
    expect(engine.current).toBe(BLACK);
  });

  it('automatically skips a side with no legal move and finishes when neither can move', () => {
    const engine = new ReversiEngine({ board: passPosition(), current: BLACK });
    expect(engine.legalMovesFor(BLACK).map(({ row, col }) => [row, col])).toEqual([
      [0, 2],
      [7, 2],
    ]);

    const first = engine.play(0, 2);
    expect(first!.skipped).toBe(WHITE);
    expect(first!.status).toBe('playing');
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove?.skipped).toBe(WHITE);
    expect(engine.skippedLast).toBe(WHITE);
    expect(engine.legalMovesFor(WHITE)).toHaveLength(0);

    const second = engine.play(7, 2);
    expect(second!.skipped).toBeNull();
    expect(second!.status).toBe('finished');
    expect(second!.winner).toBe(BLACK);
    expect(second!.scores).toEqual({ black: 60, white: 0 });
    expect(engine.status).toBe('finished');
    expect(engine.winner).toBe(BLACK);
    expect(engine.play(0, 0)).toBeNull();
  });

  it('resets to its starting board', () => {
    const engine = new ReversiEngine();
    engine.play(2, 3);
    engine.reset();
    expectSameBoard(engine.board, createInitialBoard());
    expect(engine.current).toBe(BLACK);
    expect(engine.status).toBe('playing');
    expect(engine.history).toEqual([]);
    expect(engine.lastMove).toBeNull();
  });
});

describe('ReversiEngine undo', () => {
  it('restores flipped discs and the turn', () => {
    const engine = new ReversiEngine();
    engine.play(2, 3);
    engine.play(2, 4);
    expect(engine.history).toHaveLength(2);

    const removed = engine.undo(1);
    expect(removed).toHaveLength(1);
    expect(removed[0]!.player).toBe(WHITE);
    expect(engine.history).toHaveLength(1);
    expect(engine.current).toBe(WHITE);
    expect(engine.board[2]![4]).toBe(EMPTY);
    expect(engine.board[2]![3]).toBe(BLACK);
    expect(engine.board[3]![3]).toBe(BLACK);
    expect(engine.scores).toEqual({ black: 4, white: 1 });

    engine.undo(1);
    expectSameBoard(engine.board, createInitialBoard());
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove).toBeNull();
    expect(engine.undo(1)).toEqual([]);
  });

  it('replays passes when undoing a finished game', () => {
    const engine = new ReversiEngine({ board: passPosition(), current: BLACK });
    engine.play(0, 2);
    engine.play(7, 2);
    expect(engine.status).toBe('finished');

    engine.undo(1);
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(BLACK);
    expect(engine.lastMove?.row).toBe(0);
    expect(engine.lastMove?.skipped).toBe(WHITE);
    expect(engine.board[7]![2]).toBe(EMPTY);
    expect(engine.board[7]![3]).toBe(WHITE);
    expect(engine.scores).toEqual({ black: 58, white: 1 });

    engine.undo(5);
    expectSameBoard(engine.board, passPosition());
    expect(engine.history).toEqual([]);
    expect(engine.skippedLast).toBeNull();
  });
});

describe('undoCountFor', () => {
  const move = (player: Player): Move => ({
    row: 0,
    col: 0,
    player,
    flips: [],
    skipped: null,
  });

  it('rewinds to the human turn in AI mode', () => {
    expect(undoCountFor([], 'ai', BLACK)).toBe(0);
    expect(undoCountFor([move(BLACK)], 'ai', BLACK)).toBe(1);
    expect(undoCountFor([move(BLACK), move(WHITE)], 'ai', BLACK)).toBe(2);
    expect(undoCountFor([move(BLACK)], 'ai', WHITE)).toBe(0);
    expect(undoCountFor([move(BLACK), move(WHITE)], 'ai', WHITE)).toBe(1);
    expect(undoCountFor([move(BLACK), move(WHITE), move(BLACK)], 'ai', WHITE)).toBe(2);
  });

  it('rewinds one round in local two-player mode', () => {
    expect(undoCountFor([], 'pvp', BLACK)).toBe(0);
    expect(undoCountFor([move(BLACK)], 'pvp', BLACK)).toBe(1);
    expect(undoCountFor([move(BLACK), move(WHITE)], 'pvp', BLACK)).toBe(2);
    expect(undoCountFor([move(BLACK), move(WHITE), move(BLACK)], 'pvp', BLACK)).toBe(2);
  });
});
