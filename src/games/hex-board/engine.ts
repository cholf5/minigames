/**
 * Pure rules engine for Hex (六角棋). No DOM, storage or audio access.
 *
 * Coordinates are axial (q, r) on a rhombus board with q, r in [0, size - 1]:
 *   index = r * size + q
 * Neighbours: (+1, 0), (+1, -1), (0, -1), (-1, 0), (-1, +1), (0, +1).
 *
 * FIRST_PLAYER (1, 星蓝) connects the left edge (q = 0) to the right edge (q = size - 1).
 * SECOND_PLAYER (2, 霞金) connects the top edge (r = 0) to the bottom edge (r = size - 1).
 * Hex never ends in a draw: a full board always contains a connection for exactly one side.
 */

export const EMPTY = 0;
export const FIRST_PLAYER = 1;
export const SECOND_PLAYER = 2;

export type Player = 1 | 2;
export type Cell = 0 | 1 | 2;
export type Board = Cell[];

export const BOARD_SIZES = [7, 9, 11] as const;
export type BoardSize = (typeof BOARD_SIZES)[number];
export const DEFAULT_BOARD_SIZE: BoardSize = 9;

export function isBoardSize(value: unknown): value is BoardSize {
  return value === 7 || value === 9 || value === 11;
}

export type EdgeId = 'left' | 'right' | 'top' | 'bottom';

export interface PlayerGoal {
  readonly player: Player;
  readonly start: EdgeId;
  readonly end: EdgeId;
  /** Short Chinese label for the starting edge. */
  readonly startLabel: string;
  /** Short Chinese label for the target edge. */
  readonly endLabel: string;
}

export const PLAYER_GOALS: Record<Player, PlayerGoal> = {
  1: { player: 1, start: 'left', end: 'right', startLabel: '左', endLabel: '右' },
  2: { player: 2, start: 'top', end: 'bottom', startLabel: '上', endLabel: '下' },
};

/** The six axial neighbour offsets, ordered clockwise from east. */
export const NEIGHBOR_OFFSETS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export interface Axial {
  q: number;
  r: number;
}

function assertSize(size: number): void {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`Invalid Hex board size: ${size}`);
  }
}

export function inBounds(q: number, r: number, size: number): boolean {
  return q >= 0 && q < size && r >= 0 && r < size;
}

/** Linear index for axial coordinates, or -1 when out of bounds. */
export function indexOf(q: number, r: number, size: number): number {
  if (!inBounds(q, r, size)) return -1;
  return r * size + q;
}

export function coordsOf(index: number, size: number): Axial {
  if (!Number.isInteger(index) || index < 0 || index >= size * size) return { q: -1, r: -1 };
  const r = Math.floor(index / size);
  return { q: index - r * size, r };
}

/** Human-readable coordinate: column letter by q, row number by r (e.g. "E5"). */
export function cellName(index: number, size: number): string {
  const { q, r } = coordsOf(index, size);
  if (q < 0 || r < 0) return '—';
  return `${String.fromCharCode(65 + q)}${r + 1}`;
}

export function oppositePlayer(player: Player): Player {
  return player === FIRST_PLAYER ? SECOND_PLAYER : FIRST_PLAYER;
}

/** Player 1 moves on even plies, player 2 on odd plies. */
export function playerForTurn(ply: number): Player {
  return ply % 2 === 0 ? FIRST_PLAYER : SECOND_PLAYER;
}

export function createBoard(size: number): Board {
  assertSize(size);
  return Array<Cell>(size * size).fill(EMPTY);
}

export function cloneBoard(board: readonly Cell[]): Board {
  return board.slice() as Board;
}

export function isOnEdge(index: number, size: number, edge: EdgeId): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= size * size) return false;
  const r = Math.floor(index / size);
  const q = index - r * size;
  if (edge === 'left') return q === 0;
  if (edge === 'right') return q === size - 1;
  if (edge === 'top') return r === 0;
  return r === size - 1;
}

export function buildNeighborTable(size: number): number[][] {
  assertSize(size);
  const table: number[][] = [];
  for (let index = 0; index < size * size; index += 1) {
    const r = Math.floor(index / size);
    const q = index - r * size;
    const list: number[] = [];
    for (const [dq, dr] of NEIGHBOR_OFFSETS) {
      const nq = q + dq;
      const nr = r + dr;
      if (inBounds(nq, nr, size)) list.push(nr * size + nq);
    }
    table.push(list);
  }
  return table;
}

const neighborCache = new Map<number, readonly (readonly number[])[]>();

/** Cached adjacency table for the 7×7 / 9×9 / 11×11 boards. Never mutate the result. */
export function getNeighborTable(size: number): readonly (readonly number[])[] {
  let table = neighborCache.get(size);
  if (!table) {
    table = buildNeighborTable(size);
    neighborCache.set(size, table);
  }
  return table;
}

export function getNeighbors(index: number, size: number): readonly number[] {
  if (!Number.isInteger(index) || index < 0 || index >= size * size) return [];
  return getNeighborTable(size)[index] ?? [];
}

export function getEmptyCells(board: readonly Cell[], size: number): number[] {
  const total = size * size;
  const result: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (board[index] === EMPTY) result.push(index);
  }
  return result;
}

export function countStones(board: readonly Cell[], size: number): number {
  const total = size * size;
  let count = 0;
  for (let index = 0; index < total; index += 1) {
    if (board[index] !== EMPTY) count += 1;
  }
  return count;
}

export function emptyCellCount(board: readonly Cell[], size: number): number {
  return size * size - countStones(board, size);
}

export function isBoardFull(board: readonly Cell[], size: number): boolean {
  const total = size * size;
  for (let index = 0; index < total; index += 1) {
    if (board[index] !== FIRST_PLAYER && board[index] !== SECOND_PLAYER) return false;
  }
  return true;
}

/** True when `index` is an in-bounds empty cell on a board of the given size. */
export function isLegalMove(board: readonly Cell[], index: number, size: number): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= size * size) return false;
  return board[index] === EMPTY;
}

/**
 * Shortest winning connection for `player` as an ordered list of cell indices from the
 * player's starting edge to the target edge, or null when the player is not connected.
 */
export function findWinningPath(
  board: readonly Cell[],
  size: number,
  player: Player,
): number[] | null {
  const total = size * size;
  const goal = PLAYER_GOALS[player];
  const neighbors = getNeighborTable(size);
  const parent = new Int32Array(total).fill(-1);
  const seen = new Uint8Array(total);
  const queue: number[] = [];

  for (let index = 0; index < total; index += 1) {
    if (board[index] === player && isOnEdge(index, size, goal.start)) {
      seen[index] = 1;
      queue.push(index);
    }
  }

  let target = -1;
  let head = 0;
  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    if (isOnEdge(current, size, goal.end)) {
      target = current;
      break;
    }
    const adjacent = neighbors[current] ?? [];
    for (const next of adjacent) {
      if (seen[next] || board[next] !== player) continue;
      seen[next] = 1;
      parent[next] = current;
      queue.push(next);
    }
  }

  if (target === -1) return null;
  const path: number[] = [];
  let cursor = target;
  while (cursor !== -1) {
    path.push(cursor);
    cursor = parent[cursor] ?? -1;
  }
  path.reverse();
  return path;
}

export interface WinResult {
  winner: Player;
  path: number[];
}

/** Finds a winner on any board (used for full-board checks and tests). */
export function findWinner(board: readonly Cell[], size: number): WinResult | null {
  const first = findWinningPath(board, size, FIRST_PLAYER);
  if (first) return { winner: FIRST_PLAYER, path: first };
  const second = findWinningPath(board, size, SECOND_PLAYER);
  if (second) return { winner: SECOND_PLAYER, path: second };
  return null;
}

/**
 * True when placing `player` on the empty cell `index` would connect the player's goals.
 * Faster than copying the board and running a full search: it only explores the newly
 * formed connected component.
 */
export function isWinningMove(
  board: readonly Cell[],
  size: number,
  index: number,
  player: Player,
  neighbors: readonly (readonly number[])[] = getNeighborTable(size),
): boolean {
  const total = size * size;
  if (!Number.isInteger(index) || index < 0 || index >= total) return false;
  if (board[index] !== EMPTY) return false;

  const r = Math.floor(index / size);
  const q = index - r * size;
  let touchesStart = player === FIRST_PLAYER ? q === 0 : r === 0;
  let touchesEnd = player === FIRST_PLAYER ? q === size - 1 : r === size - 1;
  if (touchesStart && touchesEnd) return true;

  const seen = new Uint8Array(total);
  seen[index] = 1;
  const queue: number[] = [index];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    const adjacent = neighbors[current] ?? [];
    for (const next of adjacent) {
      if (seen[next] || board[next] !== player) continue;
      seen[next] = 1;
      const nr = Math.floor(next / size);
      const nq = next - nr * size;
      if (player === FIRST_PLAYER) {
        if (nq === 0) touchesStart = true;
        if (nq === size - 1) touchesEnd = true;
      } else {
        if (nr === 0) touchesStart = true;
        if (nr === size - 1) touchesEnd = true;
      }
      if (touchesStart && touchesEnd) return true;
      queue.push(next);
    }
  }
  return false;
}

export interface Move {
  index: number;
  player: Player;
}

export type GameStatus = 'playing' | 'won';

export interface MoveOutcome {
  move: Move;
  status: GameStatus;
  winner: Player | null;
  winPath: number[];
}

/** Number of trailing moves to remove so that it is `player`'s turn again before their last move. */
export function undoStepsForPlayer(history: readonly Move[], player: Player): number {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.player === player) return history.length - index;
  }
  return 0;
}

/** Pure Hex state machine: player 1 opens, players alternate, first connection wins. */
export class HexEngine {
  size: BoardSize = DEFAULT_BOARD_SIZE;
  board: Board = [];
  current: Player = FIRST_PLAYER;
  status: GameStatus = 'playing';
  winner: Player | null = null;
  winPath: number[] = [];
  history: Move[] = [];
  lastMove: Move | null = null;

  constructor(size: BoardSize = DEFAULT_BOARD_SIZE) {
    this.reset(size);
  }

  reset(size: BoardSize = this.size): void {
    this.size = size;
    this.board = createBoard(size);
    this.current = FIRST_PLAYER;
    this.status = 'playing';
    this.winner = null;
    this.winPath = [];
    this.history = [];
    this.lastMove = null;
  }

  place(index: number): MoveOutcome | null {
    if (this.status !== 'playing') return null;
    if (!isLegalMove(this.board, index, this.size)) return null;

    const player = this.current;
    const move: Move = { index, player };
    this.board[index] = player;
    this.history.push(move);
    this.lastMove = move;

    let winPath = findWinningPath(this.board, this.size, player);
    let winner: Player | null = winPath ? player : null;

    // Hex can never draw: if the board is full the last mover or the opponent must be connected.
    // The opponent branch is only a defensive fallback for impossible states.
    if (!winPath && isBoardFull(this.board, this.size)) {
      const other = oppositePlayer(player);
      winPath = findWinningPath(this.board, this.size, other);
      if (winPath) winner = other;
    }

    if (winPath && winner !== null) {
      this.status = 'won';
      this.winner = winner;
      this.winPath = winPath;
    } else {
      this.current = oppositePlayer(player);
    }

    return {
      move: { ...move },
      status: this.status,
      winner: this.winner,
      winPath: this.winPath.slice(),
    };
  }

  /** Undo is available while playing and after the player has placed at least one stone. */
  canUndoFor(player: Player): boolean {
    if (this.status !== 'playing') return false;
    return undoStepsForPlayer(this.history, player) > 0;
  }

  /**
   * Removes moves until the player's most recent stone is removed, so it is the player's
   * turn again in the position before that move. Returns the number of removed moves.
   */
  undoToBeforeLastMoveOf(player: Player): number {
    if (this.status !== 'playing') return 0;
    const steps = undoStepsForPlayer(this.history, player);
    if (steps <= 0) return 0;
    for (let count = 0; count < steps; count += 1) {
      const move = this.history.pop();
      if (!move) break;
      this.board[move.index] = EMPTY;
    }
    const last = this.history[this.history.length - 1] ?? null;
    this.lastMove = last;
    this.current = playerForTurn(this.history.length);
    this.status = 'playing';
    this.winner = null;
    this.winPath = [];
    return steps;
  }
}
