export type TetrominoType = 'I' | 'J' | 'L' | 'O' | 'S' | 'T' | 'Z';
export type BoardCell = TetrominoType | null;

export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;
export const LOCK_DELAY_MS = 500;
export const MAX_LOCK_RESETS = 15;
export const LINES_PER_LEVEL = 10;

export type GameStatus = 'playing' | 'over';

export interface ActivePiece {
  type: TetrominoType;
  /** 0 = spawn, 1 = clockwise, 2 = 180°, 3 = counter-clockwise. */
  rotation: number;
  /** Column of the piece matrix's top-left corner. */
  x: number;
  /** Row of the piece matrix's top-left corner. */
  y: number;
}

export interface TetrisState {
  board: BoardCell[][];
  active: ActivePiece | null;
  queue: TetrominoType[];
  score: number;
  lines: number;
  level: number;
  status: GameStatus;
}

export interface PieceCell {
  x: number;
  y: number;
  type: TetrominoType;
}

/** Spawn-orientation matrices (row-major). Rotation states are derived clockwise. */
export const SPAWN_SHAPES: Record<TetrominoType, number[][]> = {
  I: [
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

export const PIECE_TYPES: readonly TetrominoType[] = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];

function rotateMatrix(matrix: number[][]): number[][] {
  const n = matrix.length;
  const result: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      result[r]![c] = matrix[n - 1 - c]![r];
    }
  }
  return result;
}

export const ROTATIONS: Record<TetrominoType, number[][][]> = (() => {
  const result = {} as Record<TetrominoType, number[][][]>;
  for (const type of PIECE_TYPES) {
    const states: number[][][] = [];
    let current = SPAWN_SHAPES[type];
    for (let i = 0; i < 4; i += 1) {
      states.push(current);
      current = rotateMatrix(current);
    }
    result[type] = states;
  }
  return result;
})();

/**
 * Super Rotation System wall-kick offsets.
 * Stored in SRS coordinates (x right, y up); grid offsets use dy = -y.
 */
type KickTable = Record<string, ReadonlyArray<readonly [number, number]>>;

const KICKS_JLSTZ: KickTable = {
  '0>1': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '1>0': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
  '1>2': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
  '2>1': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '2>3': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '3>2': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '3>0': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '0>3': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
};

const KICKS_I: KickTable = {
  '0>1': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, -1],
    [1, 2],
  ],
  '1>0': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, 1],
    [-1, -2],
  ],
  '1>2': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, 2],
    [2, -1],
  ],
  '2>1': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, -2],
    [-2, 1],
  ],
  '2>3': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, 1],
    [-1, -2],
  ],
  '3>2': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, -1],
    [1, 2],
  ],
  '3>0': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, -2],
    [-2, 1],
  ],
  '0>3': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, 2],
    [2, -1],
  ],
};

const DROP_INTERVALS_MS = [
  800, 720, 630, 550, 470, 380, 300, 220, 150, 110, 80, 65, 55, 45, 38, 32, 28, 24, 20, 16,
];

const LINE_CLEAR_SCORES = [0, 100, 300, 500, 800];

export function createEmptyBoard(): BoardCell[][] {
  return Array.from({ length: BOARD_ROWS }, () => Array<BoardCell>(BOARD_COLS).fill(null));
}

/** Board cells occupied by a piece at the given position. */
export function getPieceCells(piece: ActivePiece): PieceCell[] {
  const matrix = ROTATIONS[piece.type][piece.rotation]!;
  const cells: PieceCell[] = [];
  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix.length; c += 1) {
      if (matrix[r]![c]) cells.push({ x: piece.x + c, y: piece.y + r, type: piece.type });
    }
  }
  return cells;
}

export interface TetrisEngineOptions {
  rng?: () => number;
}

/** Pure modern Tetris rules: 7-bag randomizer, SRS rotation + wall kicks, lock delay, scoring. */
export class TetrisEngine {
  board: BoardCell[][] = createEmptyBoard();
  active: ActivePiece | null = null;
  queue: TetrominoType[] = [];
  score = 0;
  lines = 0;
  level = 1;
  status: GameStatus = 'playing';

  private readonly rng: () => number;
  private bag: TetrominoType[] = [];
  private gravityAccumulator = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private grounded = false;

  constructor(options: TetrisEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.reset();
  }

  reset(): void {
    this.board = createEmptyBoard();
    this.active = null;
    this.queue = [];
    this.bag = [];
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.status = 'playing';
    this.gravityAccumulator = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.grounded = false;
    this.refillQueue();
    this.spawn();
  }

  /** Milliseconds between gravity steps at the current level. */
  dropInterval(): number {
    const index = Math.min(Math.max(this.level - 1, 0), DROP_INTERVALS_MS.length - 1);
    return DROP_INTERVALS_MS[index]!;
  }

  collides(piece: ActivePiece): boolean {
    for (const cell of getPieceCells(piece)) {
      if (cell.x < 0 || cell.x >= BOARD_COLS || cell.y >= BOARD_ROWS) return true;
      if (cell.y >= 0 && this.board[cell.y]![cell.x] !== null) return true;
    }
    return false;
  }

  move(dx: number): boolean {
    if (this.status !== 'playing' || !this.active) return false;
    const next: ActivePiece = { ...this.active, x: this.active.x + dx };
    if (this.collides(next)) return false;
    this.active = next;
    this.afterMove();
    return true;
  }

  moveLeft(): boolean {
    return this.move(-1);
  }

  moveRight(): boolean {
    return this.move(1);
  }

  /** Rotate clockwise (1) or counter-clockwise (-1), applying SRS wall kicks. */
  rotate(direction: 1 | -1): boolean {
    if (this.status !== 'playing' || !this.active) return false;
    const piece = this.active;
    const from = piece.rotation;
    const to = (from + direction + 4) % 4;
    if (piece.type === 'O') return false;

    const table = piece.type === 'I' ? KICKS_I : KICKS_JLSTZ;
    const kicks = table[`${from}>${to}`] ?? [[0, 0] as const];
    for (const [kx, ky] of kicks) {
      const candidate: ActivePiece = {
        ...piece,
        rotation: to,
        x: piece.x + kx,
        y: piece.y - ky,
      };
      if (!this.collides(candidate)) {
        this.active = candidate;
        this.afterMove();
        return true;
      }
    }
    return false;
  }

  /** Moves down one cell. Adds 1 point when the piece actually moves. */
  softDrop(): boolean {
    if (this.status !== 'playing' || !this.active) return false;
    const next: ActivePiece = { ...this.active, y: this.active.y + 1 };
    if (this.collides(next)) return false;
    this.active = next;
    this.score += 1;
    this.gravityAccumulator = 0;
    this.afterMove();
    return true;
  }

  /** Drops the piece to the floor and locks it immediately. Adds 2 points per cell. */
  hardDrop(): number {
    if (this.status !== 'playing' || !this.active) return 0;
    let distance = 0;
    while (!this.collides({ ...this.active, y: this.active.y + distance + 1 })) {
      distance += 1;
    }
    if (distance > 0) {
      this.active = { ...this.active, y: this.active.y + distance };
      this.score += distance * 2;
    }
    this.lockPiece();
    return distance;
  }

  /** Row the active piece would land on if dropped straight down. */
  ghostY(): number {
    if (!this.active) return 0;
    let y = this.active.y;
    while (!this.collides({ ...this.active, y: y + 1 })) y += 1;
    return y;
  }

  /** Advances gravity and lock delay. `dtMs` is elapsed time since the previous call. */
  update(dtMs: number): void {
    if (this.status !== 'playing' || !this.active) return;
    const dt = Math.max(0, Math.min(dtMs, 250));

    const resting = this.collides({ ...this.active, y: this.active.y + 1 });
    if (resting) {
      if (!this.grounded) {
        this.grounded = true;
        this.lockTimer = 0;
        this.lockResets = 0;
      }
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY_MS) this.lockPiece();
      return;
    }

    this.grounded = false;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.gravityAccumulator += dt;

    const interval = this.dropInterval();
    while (this.gravityAccumulator >= interval) {
      this.gravityAccumulator -= interval;
      const next: ActivePiece = { ...this.active, y: this.active.y + 1 };
      if (this.collides(next)) break;
      this.active = next;
      if (this.collides({ ...this.active, y: this.active.y + 1 })) {
        this.grounded = true;
        this.lockTimer = 0;
        this.lockResets = 0;
        this.gravityAccumulator = 0;
        break;
      }
    }
  }

  private afterMove(): void {
    if (!this.active) return;
    const resting = this.collides({ ...this.active, y: this.active.y + 1 });
    if (!resting) {
      this.grounded = false;
      this.lockTimer = 0;
      this.lockResets = 0;
      return;
    }
    if (!this.grounded) {
      this.grounded = true;
      this.lockTimer = 0;
      this.lockResets = 0;
    } else if (this.lockResets < MAX_LOCK_RESETS) {
      this.lockResets += 1;
      this.lockTimer = 0;
    }
  }

  private lockPiece(): void {
    const piece = this.active;
    if (!piece) return;
    let lockedOut = false;
    for (const cell of getPieceCells(piece)) {
      if (cell.y < 0) {
        lockedOut = true;
        continue;
      }
      this.board[cell.y]![cell.x] = cell.type;
    }
    this.active = null;
    this.grounded = false;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.gravityAccumulator = 0;

    if (lockedOut) {
      this.status = 'over';
      return;
    }

    const fullRows: number[] = [];
    for (let r = 0; r < BOARD_ROWS; r += 1) {
      if (this.board[r]!.every((cell) => cell !== null)) fullRows.push(r);
    }
    if (fullRows.length > 0) {
      const remaining = this.board.filter((_, r) => !fullRows.includes(r));
      while (remaining.length < BOARD_ROWS) {
        remaining.unshift(Array<BoardCell>(BOARD_COLS).fill(null));
      }
      this.board = remaining;
      const count = fullRows.length;
      this.score += (LINE_CLEAR_SCORES[count] ?? 800) * this.level;
      this.lines += count;
      this.level = Math.floor(this.lines / LINES_PER_LEVEL) + 1;
    }
    this.spawn();
  }

  private refillQueue(): void {
    while (this.queue.length < 5) {
      if (this.bag.length === 0) this.bag = this.shuffledBag();
      this.queue.push(this.bag.shift()!);
    }
  }

  private shuffledBag(): TetrominoType[] {
    const bag = [...PIECE_TYPES];
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = bag[i]!;
      bag[i] = bag[j]!;
      bag[j] = tmp;
    }
    return bag;
  }

  private spawn(): void {
    this.refillQueue();
    const type = this.queue.shift()!;
    this.refillQueue();
    const width = SPAWN_SHAPES[type].length;
    const piece: ActivePiece = {
      type,
      rotation: 0,
      x: Math.floor((BOARD_COLS - width) / 2),
      y: 0,
    };
    this.active = piece;
    this.gravityAccumulator = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.grounded = false;
    if (this.collides(piece)) {
      this.status = 'over';
    }
  }
}
