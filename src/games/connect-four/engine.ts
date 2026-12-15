export const COLS = 7;
export const ROWS = 6;
export const WIN_LENGTH = 4;
export const EMPTY = 0;
/** Red always moves first. */
export const RED = 1;
export const YELLOW = 2;

export type Cell = 0 | 1 | 2;
export type Player = 1 | 2;
export type Board = Cell[][];

export interface Position {
  row: number;
  col: number;
}

export interface Move extends Position {
  player: Player;
}

export type GameStatus = 'playing' | 'won' | 'draw';

export interface MoveOutcome {
  move: Move;
  status: GameStatus;
  winner: Player | null;
  winLine: Position[];
}

/** Horizontal, vertical and both diagonals. */
export const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

/** Rows are stored top (0) to bottom (ROWS - 1); discs pile up from the bottom. */
export function createEmptyBoard(): Board {
  return Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(EMPTY));
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

export function inBounds(row: number, col: number): boolean {
  return row >= 0 && row < ROWS && col >= 0 && col < COLS;
}

export function getOpponent(player: Player): Player {
  return player === RED ? YELLOW : RED;
}

/** Lowest empty row in `col` (the landing row), or -1 when the column is full/invalid. */
export function dropRow(board: Board, col: number): number {
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return -1;
  for (let row = ROWS - 1; row >= 0; row -= 1) {
    if (board[row]![col] === EMPTY) return row;
  }
  return -1;
}

export function columnFull(board: Board, col: number): boolean {
  return dropRow(board, col) === -1;
}

export function canDrop(board: Board, col: number): boolean {
  return dropRow(board, col) !== -1;
}

export function availableColumns(board: Board): number[] {
  const columns: number[] = [];
  for (let col = 0; col < COLS; col += 1) {
    if (board[0]![col] === EMPTY) columns.push(col);
  }
  return columns;
}

export function isBoardFull(board: Board): boolean {
  for (let col = 0; col < COLS; col += 1) {
    if (board[0]![col] === EMPTY) return false;
  }
  return true;
}

/**
 * Returns the contiguous run through (row, col) when it has at least four stones.
 * Runs longer than four (possible in Connect Four) are highlighted in full.
 */
export function findWinLine(
  board: Board,
  row: number,
  col: number,
  player: Player,
): Position[] | null {
  if (!inBounds(row, col) || board[row]![col] !== player) return null;
  let best: Position[] | null = null;
  for (const [dr, dc] of DIRECTIONS) {
    const cells: Position[] = [{ row, col }];
    for (const sign of [1, -1] as const) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (inBounds(r, c) && board[r]![c] === player) {
        cells.push({ row: r, col: c });
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (cells.length >= WIN_LENGTH && (best === null || cells.length > best.length)) {
      cells.sort((a, b) => a.row - b.row || a.col - b.col);
      best = cells;
    }
  }
  return best;
}

/**
 * Number of trailing moves an undo should remove.
 * - AI mode: remove every move up to and including the human's latest move, so it is the
 *   human's turn again. Returns 0 when the human has not moved yet.
 * - Local two-player mode: remove up to two moves (one full round).
 */
export function undoCountFor(
  history: readonly Move[],
  mode: 'ai' | 'pvp',
  humanColor: Player,
): number {
  if (history.length === 0) return 0;
  if (mode === 'pvp') return Math.min(2, history.length);
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.player === humanColor) return history.length - index;
  }
  return 0;
}

/** Pure Connect Four state machine: red moves first, gravity applies to every drop. */
export class ConnectFourEngine {
  board: Board = createEmptyBoard();
  current: Player = RED;
  startingPlayer: Player = RED;
  status: GameStatus = 'playing';
  winner: Player | null = null;
  winLine: Position[] = [];
  history: Move[] = [];
  lastMove: Move | null = null;

  constructor(startingPlayer: Player = RED) {
    this.reset(startingPlayer);
  }

  reset(startingPlayer: Player = this.startingPlayer): void {
    this.startingPlayer = startingPlayer;
    this.board = createEmptyBoard();
    this.current = startingPlayer;
    this.status = 'playing';
    this.winner = null;
    this.winLine = [];
    this.history = [];
    this.lastMove = null;
  }

  drop(col: number): MoveOutcome | null {
    if (this.status !== 'playing') return null;
    const row = dropRow(this.board, col);
    if (row < 0) return null;

    const player = this.current;
    const move: Move = { row, col, player };
    this.board[row]![col] = player;
    this.history.push(move);
    this.lastMove = move;

    const winLine = findWinLine(this.board, row, col, player);
    if (winLine) {
      this.status = 'won';
      this.winner = player;
      this.winLine = winLine;
    } else if (isBoardFull(this.board)) {
      this.status = 'draw';
    } else {
      this.current = getOpponent(player);
    }

    return {
      move,
      status: this.status,
      winner: this.winner,
      winLine: this.winLine.map((cell) => ({ ...cell })),
    };
  }

  /** Removes up to `steps` most recent moves and restores the playing state. */
  undo(steps = 1): Move[] {
    const removed: Move[] = [];
    for (let i = 0; i < steps && this.history.length > 0; i += 1) {
      const move = this.history.pop()!;
      this.board[move.row]![move.col] = EMPTY;
      removed.push(move);
    }
    if (removed.length === 0) return removed;
    this.status = 'playing';
    this.winner = null;
    this.winLine = [];
    this.lastMove = this.history[this.history.length - 1] ?? null;
    this.current = this.lastMove ? getOpponent(this.lastMove.player) : this.startingPlayer;
    return removed;
  }
}
