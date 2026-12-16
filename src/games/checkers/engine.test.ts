import { describe, expect, it } from 'vitest';
import {
  DRAW_IDLE_PLIES,
  EMPTY,
  PIECES_PER_SIDE,
  RED,
  RED_KING,
  RED_MAN,
  SQUARE_COUNT,
  WHITE,
  WHITE_KING,
  WHITE_MAN,
  CheckersEngine,
  boardFromRows,
  countKings,
  countPieces,
  createEmptyBoard,
  createInitialBoard,
  generateMoves,
  isPlayableSquare,
  moveKey,
  moveTo,
  piecePlayer,
  squareIndex,
  type Cell,
} from './engine';

/** Builds a board from `"row,col"` keys, e.g. `{ '4,3': RED_MAN }`. */
function boardWith(pieces: Record<string, Cell>): Cell[] {
  const board = createEmptyBoard();
  for (const [key, cell] of Object.entries(pieces)) {
    const [row, col] = key.split(',').map(Number);
    board[squareIndex(row!, col!)] = cell;
  }
  return board;
}

function firstMoveFrom(engine: CheckersEngine, square: number) {
  const move = engine.movesFrom(square)[0];
  expect(move).toBeDefined();
  return move!;
}

function moveFromTo(engine: CheckersEngine, from: number, to: number) {
  const move = engine.movesFrom(from).find((candidate) => moveTo(candidate) === to);
  expect(move).toBeDefined();
  return move!;
}

describe('board setup', () => {
  it('builds a full 8×8 board with 12 pieces per side', () => {
    const board = createInitialBoard();
    expect(board).toHaveLength(SQUARE_COUNT);
    expect(countPieces(board, RED)).toBe(PIECES_PER_SIDE);
    expect(countPieces(board, WHITE)).toBe(PIECES_PER_SIDE);
    expect(countKings(board, RED)).toBe(0);
    expect(countKings(board, WHITE)).toBe(0);
    for (let square = 0; square < SQUARE_COUNT; square += 1) {
      expect(piecePlayer(board[square]!)).toBe(
        isPlayableSquare(square) ? piecePlayer(board[square]!) : null,
      );
      if (!isPlayableSquare(square)) expect(board[square]).toBe(EMPTY);
    }
    // White occupies the top three rows, red the bottom three.
    expect(board.slice(0, 24).filter((cell) => cell === WHITE_MAN)).toHaveLength(12);
    expect(board.slice(40).filter((cell) => cell === RED_MAN)).toHaveLength(12);
  });

  it('parses text rows and ignores light squares', () => {
    const board = boardFromRows([
      '........',
      '..w.....',
      '........',
      '....r...',
      '........',
      '........',
      '........',
      '........',
    ]);
    expect(board[squareIndex(1, 2)]).toBe(WHITE_MAN);
    expect(board[squareIndex(3, 4)]).toBe(RED_MAN);
    expect(board[squareIndex(1, 1)]).toBe(EMPTY);
    expect(piecePlayer(board[squareIndex(3, 4)]!)).toBe(RED);
  });

  it('exposes seven legal opening moves for both sides', () => {
    const board = createInitialBoard();
    const redMoves = generateMoves(board, RED);
    const whiteMoves = generateMoves(board, WHITE);
    expect(redMoves).toHaveLength(7);
    expect(whiteMoves).toHaveLength(7);
    for (const move of redMoves) {
      expect(move.captured).toEqual([]);
      expect(move.path).toHaveLength(1);
      expect(moveTo(move)).toBeLessThan(move.from);
    }
    expect(redMoves[0]).toEqual({ from: 40, path: [33], captured: [] });
  });
});

describe('movement rules', () => {
  it('moves men diagonally forward only', () => {
    const board = boardWith({ '4,3': RED_MAN, '1,2': WHITE_MAN });
    const redMoves = generateMoves(board, RED);
    expect(redMoves.map((move) => moveTo(move)).sort((a, b) => a - b)).toEqual([26, 28]);
    const whiteMoves = generateMoves(board, WHITE);
    expect(whiteMoves.map((move) => moveTo(move)).sort((a, b) => a - b)).toEqual([17, 19]);
  });

  it('lets kings move backwards', () => {
    const board = boardWith({ '4,3': RED_KING });
    const targets = generateMoves(board, RED)
      .map((move) => moveTo(move))
      .sort((a, b) => a - b);
    expect(targets).toEqual([26, 28, 42, 44]);
  });

  it('never returns light-square destinations', () => {
    const board = createInitialBoard();
    for (const player of [RED, WHITE] as const) {
      for (const move of generateMoves(board, player)) {
        for (const square of [move.from, ...move.path]) expect(isPlayableSquare(square)).toBe(true);
      }
    }
  });
});

describe('captures', () => {
  it('jumps over an enemy into the empty square behind it', () => {
    const board = boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN });
    const moves = generateMoves(board, RED);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toEqual({ from: 35, path: [17], captured: [26] });
  });

  it('makes captures mandatory', () => {
    const board = boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN, '5,4': RED_MAN });
    const moves = generateMoves(board, RED);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((move) => move.captured.length > 0)).toBe(true);
  });

  it('cannot jump a piece when the landing square is occupied', () => {
    const board = boardWith({
      '4,3': RED_MAN,
      '3,2': WHITE_MAN,
      '2,1': WHITE_MAN,
    });
    const moves = generateMoves(board, RED);
    expect(moves.some((move) => move.captured.length > 0)).toBe(false);
    expect(moves.map((move) => moveTo(move)).sort((a, b) => a - b)).toEqual([28]);
  });

  it('collects a forced multi-jump chain as one move', () => {
    const board = boardWith({
      '7,4': RED_MAN,
      '6,3': WHITE_MAN,
      '4,3': WHITE_MAN,
    });
    const moves = generateMoves(board, RED);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toEqual({ from: 60, path: [42, 28], captured: [51, 35] });
  });

  it('applies a whole chain, removing every captured piece', () => {
    const engine = new CheckersEngine({
      board: boardWith({
        '7,4': RED_MAN,
        '6,3': WHITE_MAN,
        '4,3': WHITE_MAN,
        '0,1': WHITE_KING,
      }),
    });
    const outcome = engine.applyMove({ from: 60, path: [42, 28], captured: [51, 35] });
    expect(outcome).not.toBeNull();
    expect(outcome!.captures).toBe(2);
    expect(engine.board[60]).toBe(EMPTY);
    expect(engine.board[51]).toBe(EMPTY);
    expect(engine.board[35]).toBe(EMPTY);
    expect(engine.board[28]).toBe(RED_MAN);
    expect(engine.current).toBe(WHITE);
    expect(engine.history).toHaveLength(1);
  });

  it('lets kings capture in every diagonal direction', () => {
    const board = boardWith({ '4,3': RED_KING, '3,4': WHITE_MAN, '5,2': WHITE_MAN });
    const moves = generateMoves(board, RED);
    expect(moves).toHaveLength(2);
    expect(moves.map((move) => moveTo(move)).sort((a, b) => a - b)).toEqual([21, 49]);
  });

  it('rejects moves that are not in the legal list', () => {
    const engine = new CheckersEngine();
    const before = [...engine.board];
    expect(engine.applyMove({ from: 40, path: [41], captured: [] })).toBeNull();
    expect(engine.applyMove({ from: 7, path: [16], captured: [] })).toBeNull();
    expect(engine.board).toEqual(before);
    expect(engine.history).toHaveLength(0);
    expect(engine.current).toBe(RED);
  });
});

describe('promotion', () => {
  it('crowns a man that steps onto the far row', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '1,2': RED_MAN, '6,7': WHITE_KING }),
    });
    const move = moveFromTo(engine, squareIndex(1, 2), squareIndex(0, 3));
    expect(moveTo(move)).toBe(squareIndex(0, 3));
    const outcome = engine.applyMove(move);
    expect(outcome!.promoted).toBe(true);
    expect(engine.board[squareIndex(0, 3)]).toBe(RED_KING);
    expect(engine.history[0]!.promoted).toBe(true);
  });

  it('crowns white men on the opposite far row', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '6,7': WHITE_MAN, '1,0': RED_KING }),
      current: WHITE,
    });
    const move = firstMoveFrom(engine, squareIndex(6, 7));
    expect(moveTo(move)).toBe(squareIndex(7, 6));
    engine.applyMove(move);
    expect(engine.board[squareIndex(7, 6)]).toBe(WHITE_KING);
  });

  it('ends a jump chain on the promotion row, even if a king could jump again', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '2,1': RED_MAN, '1,2': WHITE_MAN, '1,4': WHITE_MAN }),
    });
    const moves = engine.legalMoves;
    expect(moves).toHaveLength(1);
    expect(moves[0]!.path).toEqual([3]);
    expect(moves[0]!.captured).toEqual([10]);
    const outcome = engine.applyMove(moves[0]!);
    expect(outcome!.promoted).toBe(true);
    expect(engine.board[3]).toBe(RED_KING);
    expect(engine.board[12]).toBe(WHITE_MAN);
  });
});

describe('endings', () => {
  it('wins when every enemy piece is captured', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN }),
    });
    const outcome = engine.applyMove({ from: 35, path: [17], captured: [26] });
    expect(outcome!.status).toBe('won');
    expect(outcome!.winner).toBe(RED);
    expect(outcome!.endReason).toBe('no-pieces');
    expect(engine.current).toBe(RED);
    expect(engine.legalMoves).toEqual([]);
    expect(engine.applyMove({ from: 17, path: [8], captured: [] })).toBeNull();
  });

  it('wins when the opponent has no legal move', () => {
    const engine = new CheckersEngine({
      board: boardWith({
        '0,1': WHITE_MAN,
        '1,0': RED_MAN,
        '1,2': RED_MAN,
        '2,3': RED_MAN,
        '3,0': RED_KING,
      }),
    });
    const outcome = engine.applyMove({ from: 24, path: [17], captured: [] });
    expect(outcome).not.toBeNull();
    expect(outcome!.status).toBe('won');
    expect(outcome!.winner).toBe(RED);
    expect(outcome!.endReason).toBe('blocked');
    expect(countPieces(engine.board, WHITE)).toBe(1);
  });

  it('declares a draw after the idle limit and resets it on captures', () => {
    const quiet = new CheckersEngine({
      board: boardWith({ '3,0': RED_KING, '6,7': WHITE_KING }),
    });
    quiet.idlePlies = DRAW_IDLE_PLIES - 1;
    const quietMove = quiet.legalMoves.find((move) => move.captured.length === 0)!;
    const outcome = quiet.applyMove(quietMove);
    expect(outcome!.status).toBe('draw');
    expect(outcome!.endReason).toBe('idle');
    expect(quiet.winner).toBeNull();

    const capture = new CheckersEngine({
      board: boardWith({ '4,3': RED_KING, '3,2': WHITE_MAN, '0,1': WHITE_KING }),
    });
    capture.idlePlies = DRAW_IDLE_PLIES - 1;
    const captureMove = capture.legalMoves[0]!;
    expect(captureMove.captured).toHaveLength(1);
    const result = capture.applyMove(captureMove);
    expect(result!.status).toBe('playing');
    expect(capture.idlePlies).toBe(0);
  });

  it('never finishes while both sides still have moves', () => {
    const engine = new CheckersEngine();
    const outcome = engine.applyMove(engine.legalMoves[0]!);
    expect(outcome!.status).toBe('playing');
    expect(engine.current).toBe(WHITE);
    expect(engine.legalMoves.length).toBeGreaterThan(0);
  });
});

describe('undo and reset', () => {
  it('restores the exact state before a move', () => {
    const engine = new CheckersEngine();
    const before = [...engine.board];
    const move = engine.legalMoves[0]!;
    engine.applyMove(move);
    expect(engine.board).not.toEqual(before);

    const removed = engine.undo();
    expect(removed).toHaveLength(1);
    expect(moveKey(removed[0]!)).toBe(moveKey(move));
    expect(engine.board).toEqual(before);
    expect(engine.current).toBe(RED);
    expect(engine.history).toEqual([]);
    expect(engine.lastMove).toBeNull();
    expect(engine.legalMoves).toHaveLength(7);
  });

  it('undoes several moves and a promotion', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '1,2': RED_MAN, '6,7': WHITE_KING }),
    });
    engine.applyMove(moveFromTo(engine, squareIndex(1, 2), squareIndex(0, 3)));
    expect(engine.board[squareIndex(0, 3)]).toBe(RED_KING);
    engine.undo(1);
    expect(engine.board[squareIndex(1, 2)]).toBe(RED_MAN);
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(RED);
  });

  it('reopens a finished game when the last move is undone', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN }),
    });
    engine.applyMove({ from: 35, path: [17], captured: [26] });
    expect(engine.status).toBe('won');
    const removed = engine.undo(2);
    expect(removed).toHaveLength(1);
    expect(engine.status).toBe('playing');
    expect(engine.winner).toBeNull();
    expect(engine.endReason).toBeNull();
    expect(engine.board[squareIndex(4, 3)]).toBe(RED_MAN);
    expect(engine.board[squareIndex(3, 2)]).toBe(WHITE_MAN);
  });

  it('resets to a fresh board while keeping the requested starter', () => {
    const engine = new CheckersEngine();
    engine.applyMove(engine.legalMoves[0]!);
    engine.reset(WHITE);
    expect(engine.board).toEqual(createInitialBoard());
    expect(engine.current).toBe(WHITE);
    expect(engine.startingPlayer).toBe(WHITE);
    expect(engine.history).toEqual([]);
    expect(engine.status).toBe('playing');
    expect(engine.idlePlies).toBe(0);
    expect(engine.legalMoves.length).toBe(7);
  });

  it('supports a custom starting side and board through setup', () => {
    const engine = new CheckersEngine({
      board: boardWith({ '5,4': RED_MAN, '3,2': WHITE_MAN }),
      current: WHITE,
    });
    expect(engine.current).toBe(WHITE);
    expect(engine.startingPlayer).toBe(WHITE);
    expect(engine.legalMoves.every((move) => move.captured.length === 0)).toBe(true);
  });
});
