export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Point {
  x: number;
  y: number;
}

export type SnakeStatus = 'running' | 'over' | 'won';

export interface SnakeState {
  readonly cols: number;
  readonly rows: number;
  /** Head first. */
  snake: Point[];
  direction: Direction;
  food: Point | null;
  score: number;
  status: SnakeStatus;
}

export const SNAKE_COLS = 20;
export const SNAKE_ROWS = 20;
export const FOOD_SCORE = 10;

const DELTAS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

export interface SnakeEngineOptions {
  cols?: number;
  rows?: number;
  rng?: () => number;
}

/**
 * Pure Snake rules: grid movement, wall/self collision, growth and food placement.
 * Rendering and timing live in the Phaser scene.
 */
export class SnakeEngine {
  readonly cols: number;
  readonly rows: number;
  state: SnakeState;
  private readonly rng: () => number;
  /** Direction queued for the next tick (prevents accidental 180° turns). */
  private pending: Direction = 'right';

  constructor(options: SnakeEngineOptions = {}) {
    this.cols = options.cols ?? SNAKE_COLS;
    this.rows = options.rows ?? SNAKE_ROWS;
    this.rng = options.rng ?? Math.random;
    this.state = this.createInitialState();
  }

  reset(): void {
    this.state = this.createInitialState();
    this.pending = 'right';
  }

  /** Queues a direction change. Returns false when the move is rejected. */
  setDirection(direction: Direction): boolean {
    if (this.state.status !== 'running') return false;
    if (direction === this.pending || direction === OPPOSITE[this.pending]) return false;
    this.pending = direction;
    return true;
  }

  /** Advances the snake by one cell. */
  step(): { ate: boolean; dead: boolean } {
    const { state } = this;
    if (state.status !== 'running') return { ate: false, dead: state.status === 'over' };

    state.direction = this.pending;
    const head = state.snake[0]!;
    const delta = DELTAS[state.direction];
    const next: Point = { x: head.x + delta.x, y: head.y + delta.y };

    const hitWall = next.x < 0 || next.x >= this.cols || next.y < 0 || next.y >= this.rows;
    const eating = state.food !== null && next.x === state.food.x && next.y === state.food.y;
    // The tail cell moves away this tick unless the snake grows, so it is not an obstacle then.
    const body = eating ? state.snake : state.snake.slice(0, -1);
    const hitSelf = body.some((segment) => segment.x === next.x && segment.y === next.y);

    if (hitWall || hitSelf) {
      state.status = 'over';
      return { ate: false, dead: true };
    }

    const snake = [next, ...state.snake];
    if (eating) {
      state.score += FOOD_SCORE;
    } else {
      snake.pop();
    }
    state.snake = snake;

    if (snake.length >= this.cols * this.rows) {
      state.food = null;
      state.status = 'won';
      return { ate: eating, dead: false };
    }
    if (eating) {
      state.food = this.spawnFood(snake);
    }
    return { ate: eating, dead: false };
  }

  private createInitialState(): SnakeState {
    const y = Math.floor(this.rows / 2);
    const x = Math.floor(this.cols / 4);
    const snake: Point[] = [
      { x: x + 2, y },
      { x: x + 1, y },
      { x, y },
    ];
    const state: SnakeState = {
      cols: this.cols,
      rows: this.rows,
      snake,
      direction: 'right',
      food: null,
      score: 0,
      status: 'running',
    };
    state.food = this.spawnFood(snake);
    return state;
  }

  private spawnFood(occupied: Point[]): Point | null {
    const taken = new Set(occupied.map((p) => `${p.x},${p.y}`));
    const free: Point[] = [];
    for (let y = 0; y < this.rows; y += 1) {
      for (let x = 0; x < this.cols; x += 1) {
        if (!taken.has(`${x},${y}`)) free.push({ x, y });
      }
    }
    if (free.length === 0) return null;
    const index = Math.min(free.length - 1, Math.floor(this.rng() * free.length));
    return free[index]!;
  }
}
