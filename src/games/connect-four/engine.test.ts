import { describe, expect, it } from 'vitest';
import {
  COLS,
  ConnectFourEngine,
  EMPTY,
  RED,
  ROWS,
  YELLOW,
  createEmptyBoard,
  dropRow,
  findWinLine,
  getOpponent,
  isBoardFull,
  undoCountFor,
  type Board,
  type Move,
  type Player,
} from './engine';

function playColumns(engine: ConnectFourEngine, columns: number[]): void {
  for (const col of columns) {
    expect(engine.drop(col)).not.toBeNull();
  }
}

/** Full board pattern (top row 0) with no four in any direction; the top-left cell is RED. */
function drawPattern(row: number, col: number): Player {
  return (row + 2 * col) % 4 < 2 ? RED : YELLOW;
}

describe('Connect Four pure rules', () => {
  it('creates an empty 7×6 board', () => {
    const board = createEmptyBoard();
    expect(board).toHaveLength(ROWS);
    expect(board.every((row) => row.length === COLS)).toBe(true);
    expect(board.flat().every((value) => value === EMPTY)).toBe(true);
    expect(isBoardFull(board)).toBe(false);
  });

  it('stacks discs under gravity and rejects illegal drops', () => {
    const engine = new ConnectFourEngine();
    expect(engine.current).toBe(RED);
    expect(engine.drop(3)?.move).toEqual({ row: 5, col: 3, player: RED });
    expect(engine.drop(3)?.move).toEqual({ row: 4, col: 3, player: YELLOW });
    expect(engine.drop(3)?.move).toEqual({ row: 3, col: 3, player: RED });
    expect(engine.board[3]![3]).toBe(RED);
    expect(engine.board[4]![3]).toBe(YELLOW);

    // Out of bounds.
    expect(engine.drop(-1)).toBeNull();
    expect(engine.drop(COLS)).toBeNull();
    expect(engine.drop(1.5)).toBeNull();

    // Fill the column, then the next drop is illegal.
    playColumns(engine, [3, 3, 3]);
    expect(dropRow(engine.board, 3)).toBe(-1);
    expect(engine.drop(3)).toBeNull();
    expect(engine.history).toHaveLength(6);
  });

  it('alternates turns and supports a custom starting player', () => {
    const engine = new ConnectFourEngine();
    engine.drop(0);
    expect(engine.current).toBe(YELLOW);
    engine.drop(1);
    expect(engine.current).toBe(RED);

    const yellowFirst = new ConnectFourEngine(YELLOW);
    expect(yellowFirst.drop(0)?.move.player).toBe(YELLOW);
    expect(yellowFirst.current).toBe(RED);
    yellowFirst.reset();
    expect(yellowFirst.current).toBe(YELLOW);
    expect(yellowFirst.board.flat().every((cell) => cell === EMPTY)).toBe(true);
  });

  it('detects a horizontal four and returns its cells', () => {
    const engine = new ConnectFourEngine();
    playColumns(engine, [0, 6, 1, 6, 2, 6]);
    const outcome = engine.drop(3);
    expect(outcome?.status).toBe('won');
    expect(outcome?.winner).toBe(RED);
    expect(outcome?.winLine).toEqual([
      { row: 5, col: 0 },
      { row: 5, col: 1 },
      { row: 5, col: 2 },
      { row: 5, col: 3 },
    ]);
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(RED);
    expect(engine.drop(0)).toBeNull();
  });

  it('detects a vertical four', () => {
    const engine = new ConnectFourEngine();
    playColumns(engine, [3, 0, 3, 0, 3, 0]);
    const outcome = engine.drop(3);
    expect(outcome?.status).toBe('won');
    expect(outcome?.winner).toBe(RED);
    expect(outcome?.winLine.map((cell) => cell.row)).toEqual([2, 3, 4, 5]);
    expect(outcome?.winLine.every((cell) => cell.col === 3)).toBe(true);
  });

  it('detects both diagonal directions', () => {
    const board: Board = createEmptyBoard();
    board[2]![0] = RED;
    board[3]![1] = RED;
    board[4]![2] = RED;
    board[5]![3] = RED;
    const downRight = findWinLine(board, 4, 2, RED);
    expect(downRight).toEqual([
      { row: 2, col: 0 },
      { row: 3, col: 1 },
      { row: 4, col: 2 },
      { row: 5, col: 3 },
    ]);

    const anti: Board = createEmptyBoard();
    anti[2]![6] = YELLOW;
    anti[3]![5] = YELLOW;
    anti[4]![4] = YELLOW;
    anti[5]![3] = YELLOW;
    expect(findWinLine(anti, 5, 3, YELLOW)).toEqual([
      { row: 2, col: 6 },
      { row: 3, col: 5 },
      { row: 4, col: 4 },
      { row: 5, col: 3 },
    ]);
    expect(findWinLine(anti, 5, 3, RED)).toBeNull();
  });

  it('does not declare a win for three in a row or a gapped line', () => {
    const board: Board = createEmptyBoard();
    board[5]![0] = RED;
    board[5]![1] = RED;
    board[5]![2] = RED;
    expect(findWinLine(board, 5, 1, RED)).toBeNull();

    board[5]![3] = YELLOW;
    board[5]![4] = RED;
    expect(findWinLine(board, 5, 4, RED)).toBeNull();
  });

  it('ends in a draw when the board fills without a four', () => {
    const engine = new ConnectFourEngine();
    const board: Board = createEmptyBoard();
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        if (row === 0 && col === 0) continue;
        board[row]![col] = drawPattern(row, col);
      }
    }
    engine.board = board;
    const outcome = engine.drop(0);
    expect(outcome?.status).toBe('draw');
    expect(outcome?.winner).toBeNull();
    expect(outcome?.winLine).toEqual([]);
    expect(isBoardFull(engine.board)).toBe(true);
    expect(engine.status).toBe('draw');
    expect(engine.drop(1)).toBeNull();
  });
});

describe('ConnectFourEngine undo', () => {
  it('removes moves, restores gravity and clears a finished state', () => {
    const engine = new ConnectFourEngine();
    playColumns(engine, [0, 0, 1]);
    const removed = engine.undo(2);
    expect(removed).toEqual([
      { row: 5, col: 1, player: RED },
      { row: 4, col: 0, player: YELLOW },
    ]);
    expect(engine.board[5]![1]).toBe(EMPTY);
    expect(engine.board[4]![0]).toBe(EMPTY);
    expect(engine.board[5]![0]).toBe(RED);
    expect(engine.current).toBe(YELLOW);
    expect(engine.lastMove).toEqual({ row: 5, col: 0, player: RED });

    engine.undo(1);
    expect(engine.history).toHaveLength(0);
    expect(engine.current).toBe(RED);
    expect(engine.lastMove).toBeNull();
    expect(engine.undo(1)).toEqual([]);
  });

  it('undoes a won game back to play', () => {
    const engine = new ConnectFourEngine();
    playColumns(engine, [0, 6, 1, 6, 2, 6, 3]);
    expect(engine.status).toBe('won');
    engine.undo(1);
    expect(engine.status).toBe('playing');
    expect(engine.winner).toBeNull();
    expect(engine.winLine).toEqual([]);
    expect(engine.current).toBe(RED);
    expect(engine.board[5]![3]).toBe(EMPTY);
  });

  it('undoes a drawn board back to play', () => {
    const engine = new ConnectFourEngine();
    const board: Board = createEmptyBoard();
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        if (row === 0 && col === 0) continue;
        board[row]![col] = drawPattern(row, col);
      }
    }
    engine.board = board;
    engine.drop(0);
    expect(engine.status).toBe('draw');
    engine.undo(1);
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(RED);
    expect(engine.board[0]![0]).toBe(EMPTY);
    expect(engine.drop(0)?.status).toBe('draw');
  });
});

describe('undoCountFor', () => {
  const move = (player: Player): Move => ({ row: 0, col: 0, player });

  it('rewinds to the human turn in AI mode', () => {
    const history: Move[] = [move(RED), move(YELLOW), move(RED), move(YELLOW)];
    expect(undoCountFor(history.slice(0, 2), 'ai', RED)).toBe(2);
    expect(undoCountFor(history.slice(0, 1), 'ai', RED)).toBe(1);
    expect(undoCountFor(history.slice(0, 1), 'ai', YELLOW)).toBe(0);
    expect(undoCountFor(history.slice(0, 2), 'ai', YELLOW)).toBe(1);
    expect(undoCountFor(history.slice(0, 3), 'ai', YELLOW)).toBe(2);
    expect(undoCountFor([], 'ai', RED)).toBe(0);
  });

  it('rewinds up to two moves in local two-player mode', () => {
    const history: Move[] = [move(RED), move(YELLOW), move(RED)];
    expect(undoCountFor(history, 'pvp', RED)).toBe(2);
    expect(undoCountFor(history.slice(0, 1), 'pvp', RED)).toBe(1);
    expect(undoCountFor([], 'pvp', RED)).toBe(0);
  });

  it('returns the opponent colour', () => {
    expect(getOpponent(RED)).toBe(YELLOW);
    expect(getOpponent(YELLOW)).toBe(RED);
  });
});
