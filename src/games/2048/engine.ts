export const SIZE = 4;
export const WIN_VALUE = 2048;
export const START_TILES = 2;
/** Probability that a newly spawned tile is a 4 instead of a 2. */
export const SPAWN_FOUR_PROBABILITY = 0.1;

export type Direction = 'up' | 'down' | 'left' | 'right';
/** 4×4 board stored row-major; 0 means empty. */
export type Board = number[][];
export type GameStatus = 'playing' | 'won' | 'lost';

export interface TilePosition {
  row: number;
  col: number;
  value: number;
}

export interface SlideLineResult {
  line: number[];
  /** Points earned by merges on this line. */
  gained: number;
  /** Indices (in the resulting line) whose tile was produced by a merge. */
  mergedAt: number[];
}

export interface MoveResult {
  board: Board;
  moved: boolean;
  gained: number;
  /** Cells whose tile was produced by a merge during this move. */
  merged: TilePosition[];
}

export interface SpawnResult {
  board: Board;
  tile: TilePosition;
}

export interface MoveOutcome {
  moved: true;
  gained: number;
  merged: TilePosition[];
  spawned: TilePosition;
  status: GameStatus;
}

export interface EngineOptions {
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export function createEmptyBoard(): Board {
  return Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0));
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

export function boardsEqual(a: Board, b: Board): boolean {
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (a[r]![c] !== b[r]![c]) return false;
    }
  }
  return true;
}

/**
 * Slides one line toward index 0.
 * Each tile merges at most once per slide: [2, 2, 2, 2] → [4, 4, 0, 0],
 * [2, 2, 4, 0] → [4, 4, 0, 0], [4, 4, 8, 8] → [8, 16, 0, 0].
 */
export function slideLine(line: readonly number[]): SlideLineResult {
  const tiles = line.filter((value) => value !== 0);
  const result: number[] = [];
  const mergedAt: number[] = [];
  let gained = 0;
  let index = 0;
  while (index < tiles.length) {
    const value = tiles[index]!;
    if (index + 1 < tiles.length && tiles[index + 1] === value) {
      const merged = value * 2;
      result.push(merged);
      mergedAt.push(result.length - 1);
      gained += merged;
      index += 2;
    } else {
      result.push(value);
      index += 1;
    }
  }
  while (result.length < line.length) result.push(0);
  return { line: result, gained, mergedAt };
}

function lineCoordinates(direction: Direction, lineIndex: number): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  for (let step = 0; step < SIZE; step += 1) {
    switch (direction) {
      case 'left':
        coords.push([lineIndex, step]);
        break;
      case 'right':
        coords.push([lineIndex, SIZE - 1 - step]);
        break;
      case 'up':
        coords.push([step, lineIndex]);
        break;
      case 'down':
        coords.push([SIZE - 1 - step, lineIndex]);
        break;
    }
  }
  return coords;
}

/** Pure move on a board: slides and merges all lines in the given direction. */
export function moveBoard(board: Board, direction: Direction): MoveResult {
  const next = createEmptyBoard();
  const merged: TilePosition[] = [];
  let gained = 0;

  for (let lineIndex = 0; lineIndex < SIZE; lineIndex += 1) {
    const coords = lineCoordinates(direction, lineIndex);
    const line = coords.map(([row, col]) => board[row]![col]!);
    const slid = slideLine(line);
    for (let step = 0; step < SIZE; step += 1) {
      const [row, col] = coords[step]!;
      next[row]![col] = slid.line[step]!;
    }
    for (const mergedIndex of slid.mergedAt) {
      const [row, col] = coords[mergedIndex]!;
      merged.push({ row, col, value: slid.line[mergedIndex]! });
    }
    gained += slid.gained;
  }

  return {
    board: next,
    moved: !boardsEqual(board, next),
    gained,
    merged,
  };
}

/** True when at least one slide would change the board. */
export function canMove(board: Board): boolean {
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      const value = board[r]![c]!;
      if (value === 0) return true;
      if (c + 1 < SIZE && board[r]![c + 1] === value) return true;
      if (r + 1 < SIZE && board[r + 1]![c] === value) return true;
    }
  }
  return false;
}

export function hasWinningTile(board: Board): boolean {
  return board.some((row) => row.some((value) => value >= WIN_VALUE));
}

/** Places a new 2 (90%) or 4 (10%) tile on a random empty cell. Returns null if full. */
export function spawnRandomTile(board: Board, rng: () => number): SpawnResult | null {
  const empty: Array<[number, number]> = [];
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r]![c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length === 0) return null;

  const cellIndex = Math.min(empty.length - 1, Math.floor(rng() * empty.length));
  const [row, col] = empty[Math.max(0, cellIndex)]!;
  const value = rng() < SPAWN_FOUR_PROBABILITY ? 4 : 2;
  const next = cloneBoard(board);
  next[row]![col] = value;
  return { board: next, tile: { row, col, value } };
}

/** Pure 2048 game state machine. The UI reads fields directly and calls `move`. */
export class Game2048Engine {
  board: Board = createEmptyBoard();
  score = 0;
  status: GameStatus = 'playing';
  /** True once a 2048 tile has been created in the current game. */
  reachedWin = false;
  moveCount = 0;

  private readonly rng: () => number;

  constructor(options: EngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.reset();
  }

  reset(): void {
    this.board = createEmptyBoard();
    this.score = 0;
    this.status = 'playing';
    this.reachedWin = false;
    this.moveCount = 0;
    this.spawnTile();
    this.spawnTile();
  }

  /**
   * Slides all tiles in a direction, merges equal neighbours, then spawns one new tile.
   * Returns null when the move is ignored (not playing or nothing changes).
   */
  move(direction: Direction): MoveOutcome | null {
    if (this.status !== 'playing') return null;
    const result = moveBoard(this.board, direction);
    if (!result.moved) return null;

    this.board = result.board;
    this.score += result.gained;
    this.moveCount += 1;

    const spawn = this.spawnTile();
    if (!spawn) {
      this.status = canMove(this.board) ? 'playing' : 'lost';
      return null;
    }

    if (!this.reachedWin && hasWinningTile(this.board)) {
      this.reachedWin = true;
      this.status = 'won';
    } else if (!canMove(this.board)) {
      this.status = 'lost';
    }

    return {
      moved: true,
      gained: result.gained,
      merged: result.merged,
      spawned: spawn.tile,
      status: this.status,
    };
  }

  /** Dismisses the win prompt and keeps playing on the same board. */
  continueGame(): void {
    if (this.status !== 'won') return;
    this.status = canMove(this.board) ? 'playing' : 'lost';
  }

  private spawnTile(): SpawnResult | null {
    const spawn = spawnRandomTile(this.board, this.rng);
    if (!spawn) return null;
    this.board = spawn.board;
    return spawn;
  }
}
