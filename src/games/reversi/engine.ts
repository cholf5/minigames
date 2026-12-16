/**
 * Reversi (黑白棋) pure rules engine.
 *
 * This module is deliberately free of DOM, storage, sound and achievement calls so it can
 * run in Node unit tests. Board values: 0 = empty, 1 = black, 2 = white.
 */

export const BOARD_SIZE = 8;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export type Cell = 0 | 1 | 2;
export type Player = 1 | 2;
export type Board = Cell[][];
export type GameStatus = 'playing' | 'finished';
/** `'draw'` when both sides finish with the same number of discs. */
export type GameResult = Player | 'draw';

export interface Position {
  row: number;
  col: number;
}

export interface LegalMove extends Position {
  /** Discs that would be flipped, in direction order. */
  flips: Position[];
}

export interface Scores {
  black: number;
  white: number;
}

export interface Move extends LegalMove {
  player: Player;
  /** Opponent that had no legal reply after this move and was skipped. */
  skipped: Player | null;
}

export interface PlayOutcome {
  move: Move;
  scores: Scores;
  status: GameStatus;
  /** Winner once the game has finished, or null while playing. */
  winner: GameResult | null;
  /** Opponent skipped automatically after this move, if any. */
  skipped: Player | null;
}

/** The eight directions a move can capture along. */
export const DIRECTIONS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

export function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_SIZE }, () => Array<Cell>(BOARD_SIZE).fill(EMPTY));
}

/** Standard opening: two black and two white discs around the centre. */
export function createInitialBoard(): Board {
  const board = createEmptyBoard();
  board[3]![3] = WHITE;
  board[3]![4] = BLACK;
  board[4]![3] = BLACK;
  board[4]![4] = WHITE;
  return board;
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

export function inBounds(row: number, col: number): boolean {
  return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

export function getOpponent(player: Player): Player {
  return player === BLACK ? WHITE : BLACK;
}

export function isPlayer(value: unknown): value is Player {
  return value === BLACK || value === WHITE;
}

export function playerName(player: Player): string {
  return player === BLACK ? '黑棋' : '白棋';
}

export function countDiscs(board: Board): Scores {
  let black = 0;
  let white = 0;
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const value = line[col]!;
      if (value === BLACK) black += 1;
      else if (value === WHITE) white += 1;
    }
  }
  return { black, white };
}

export function compareScores(scores: Scores): GameResult {
  if (scores.black > scores.white) return BLACK;
  if (scores.white > scores.black) return WHITE;
  return 'draw';
}

/**
 * Returns every opponent disc that `player` would capture by playing at (row, col).
 * An empty result means the move is illegal.
 */
export function flipsFor(board: Board, row: number, col: number, player: Player): Position[] {
  if (!inBounds(row, col) || board[row]![col] !== EMPTY) return [];
  const opponent = getOpponent(player);
  const flips: Position[] = [];
  for (const [dr, dc] of DIRECTIONS) {
    const line: Position[] = [];
    let r = row + dr;
    let c = col + dc;
    while (inBounds(r, c) && board[r]![c] === opponent) {
      line.push({ row: r, col: c });
      r += dr;
      c += dc;
    }
    if (line.length > 0 && inBounds(r, c) && board[r]![c] === player) {
      for (const cell of line) flips.push(cell);
    }
  }
  return flips;
}

export function isLegalMove(board: Board, row: number, col: number, player: Player): boolean {
  return flipsFor(board, row, col, player).length > 0;
}

/** Every legal move for `player`, in row-major order. */
export function legalMoves(board: Board, player: Player): LegalMove[] {
  const moves: LegalMove[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (board[row]![col] !== EMPTY) continue;
      const flips = flipsFor(board, row, col, player);
      if (flips.length > 0) moves.push({ row, col, flips });
    }
  }
  return moves;
}

export function hasLegalMove(board: Board, player: Player): boolean {
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (board[row]![col] !== EMPTY) continue;
      if (flipsFor(board, row, col, player).length > 0) return true;
    }
  }
  return false;
}

/** Applies a legal move and returns a new board; returns null for illegal moves. */
export function boardAfterMove(
  board: Board,
  row: number,
  col: number,
  player: Player,
): Board | null {
  const flips = flipsFor(board, row, col, player);
  if (flips.length === 0) return null;
  const next = cloneBoard(board);
  next[row]![col] = player;
  for (const cell of flips) next[cell.row]![cell.col] = player;
  return next;
}

/** Row-major flat board used by the AI and its worker. */
export function flattenBoard(board: Board): Cell[] {
  const cells: Cell[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < BOARD_SIZE; col += 1) cells.push(line[col]!);
  }
  return cells;
}

/** Rebuilds a board from row-major values; malformed values become empty cells. */
export function boardFromCells(cells: readonly number[]): Board {
  const board = createEmptyBoard();
  for (let index = 0; index < Math.min(cells.length, BOARD_SIZE * BOARD_SIZE); index += 1) {
    const value = cells[index];
    board[Math.floor(index / BOARD_SIZE)]![index % BOARD_SIZE] =
      value === BLACK ? BLACK : value === WHITE ? WHITE : EMPTY;
  }
  return board;
}

/**
 * How many trailing moves an undo should remove.
 * - AI mode: rewind to the human's latest move so it is the human's turn again.
 * - Local two-player mode: remove up to one full round (two moves).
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

export interface EngineOptions {
  /** Custom starting board (tests); defaults to the standard opening. */
  board?: Board;
  /** Player to move first; defaults to black. */
  current?: Player;
}

/** Mutable Reversi game state machine with automatic passes and undo. */
export class ReversiEngine {
  board: Board;
  current: Player;
  status: GameStatus = 'playing';
  history: Move[] = [];
  lastMove: Move | null = null;

  private readonly startBoard: Board;
  private readonly startPlayer: Player;

  constructor(options: EngineOptions = {}) {
    this.startBoard = options.board ? cloneBoard(options.board) : createInitialBoard();
    this.startPlayer = options.current ?? BLACK;
    this.board = cloneBoard(this.startBoard);
    this.current = this.startPlayer;
  }

  reset(): void {
    this.board = cloneBoard(this.startBoard);
    this.current = this.startPlayer;
    this.status = 'playing';
    this.history = [];
    this.lastMove = null;
  }

  get scores(): Scores {
    return countDiscs(this.board);
  }

  get winner(): GameResult | null {
    return this.status === 'finished' ? compareScores(this.scores) : null;
  }

  /** Opponent skipped after the latest move, or null. */
  get skippedLast(): Player | null {
    return this.lastMove?.skipped ?? null;
  }

  legalMovesFor(player: Player = this.current): LegalMove[] {
    return legalMoves(this.board, player);
  }

  hasMove(player: Player = this.current): boolean {
    return hasLegalMove(this.board, player);
  }

  /**
   * Plays a move for the side to move. Returns null when the game is over or the move is
   * illegal. When the opponent has no legal reply it is skipped automatically; the side to
   * move keeps the turn. When neither side can move the game finishes.
   */
  play(row: number, col: number): PlayOutcome | null {
    if (this.status !== 'playing') return null;
    const player = this.current;
    const flips = flipsFor(this.board, row, col, player);
    if (flips.length === 0) return null;

    this.board[row]![col] = player;
    for (const cell of flips) this.board[cell.row]![cell.col] = player;

    const move: Move = { row, col, player, flips, skipped: null };
    const opponent = getOpponent(player);
    if (hasLegalMove(this.board, opponent)) {
      this.current = opponent;
    } else if (hasLegalMove(this.board, player)) {
      move.skipped = opponent;
      this.current = player;
    } else {
      this.status = 'finished';
      this.current = opponent;
    }

    this.history.push(move);
    this.lastMove = move;
    const scores = countDiscs(this.board);
    return {
      move,
      scores,
      status: this.status,
      winner: this.status === 'finished' ? compareScores(scores) : null,
      skipped: move.skipped,
    };
  }

  /**
   * Removes up to `steps` most recent moves and rebuilds the board by replaying the rest.
   * Returns the removed records (newest last). Safe to call when history is empty.
   */
  undo(steps = 1): Move[] {
    const count = Math.min(Math.max(0, Math.floor(steps)), this.history.length);
    if (count === 0) return [];
    const removed = this.history.slice(this.history.length - count);
    const kept = this.history.slice(0, this.history.length - count);
    this.board = cloneBoard(this.startBoard);
    this.current = this.startPlayer;
    this.status = 'playing';
    this.history = [];
    this.lastMove = null;
    for (const record of kept) this.replay(record);
    return removed;
  }

  private replay(record: Move): void {
    this.board[record.row]![record.col] = record.player;
    for (const cell of record.flips) this.board[cell.row]![cell.col] = record.player;
    record.skipped = null;

    const mover = record.player;
    const opponent = getOpponent(mover);
    if (hasLegalMove(this.board, opponent)) {
      this.current = opponent;
    } else if (hasLegalMove(this.board, mover)) {
      record.skipped = opponent;
      this.current = mover;
    } else {
      this.status = 'finished';
      this.current = opponent;
    }
    this.history.push(record);
    this.lastMove = record;
  }
}
