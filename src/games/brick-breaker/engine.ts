/**
 * Pure rules for Brick Breaker (打砖块).
 *
 * The playfield is a fixed logical 800×600 rectangle; the Phaser scene scales and
 * letterboxes it uniformly so rendering adapts to any container size without stretching.
 * No DOM or Phaser APIs are used here, so everything is unit-testable in Node.
 */

export const WORLD_WIDTH = 800;
export const WORLD_HEIGHT = 600;

export const BRICK_COLS = 11;
export const BRICK_MARGIN_X = 16;
export const BRICK_TOP = 62;
export const BRICK_HEIGHT = 28;
export const BRICK_GAP = 6;
export const MAX_BRICK_HP = 3;

export const PADDLE_WIDTH = 118;
export const PADDLE_HEIGHT = 14;
export const PADDLE_Y = WORLD_HEIGHT - 38;
export const PADDLE_SPEED = 780;

export const BALL_RADIUS = 9;
export const BASE_BALL_SPEED = 470;
/** Each level multiplies ball speed by 1 + LEVEL_SPEED_STEP * levelIndex. */
export const LEVEL_SPEED_STEP = 0.13;
/** Maximum angle (radians) away from vertical when the ball leaves the paddle. */
export const MAX_BOUNCE_ANGLE = Math.PI / 3;
/** Initial launch angle away from vertical (radians). */
export const LAUNCH_ANGLE = 0.45;

export const START_LIVES = 3;
export const HIT_SCORE = 10;
/** Extra points awarded when a brick breaks, per point of its initial HP. */
export const DESTROY_BONUS_PER_HP = 20;
/** Frame delta is clamped to this many seconds to prevent tunnelling after lag or resume. */
export const MAX_FRAME_DT = 0.05;

export type BrickBreakerStatus = 'ready' | 'playing' | 'level-clear' | 'victory' | 'game-over';

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface Paddle {
  /** Center x. */
  x: number;
  /** Center y. */
  y: number;
  width: number;
  height: number;
}

export interface Brick {
  id: number;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface BrickHitEvent {
  brick: Brick;
  destroyed: boolean;
  points: number;
}

export interface UpdateResult {
  hits: BrickHitEvent[];
  paddleHit: boolean;
  wallHit: boolean;
  lostBall: boolean;
  levelCleared: boolean;
  won: boolean;
  gameOver: boolean;
}

export interface BrickBreakerState {
  status: BrickBreakerStatus;
  score: number;
  lives: number;
  /** 0-based index into LEVEL_LAYOUTS. */
  levelIndex: number;
  bricks: Brick[];
  bricksRemaining: number;
  ball: Ball;
  paddle: Paddle;
}

export interface LevelDefinition {
  name: string;
  rows: readonly string[];
}

/**
 * Three original layouts. Each character is a brick:
 * '.' empty, '1' one hit, '2' two hits, '3' three hits.
 */
export const LEVELS: readonly LevelDefinition[] = [
  {
    name: '星门',
    rows: [
      '....1.1....',
      '...11111...',
      '..1122211..',
      '.112333211.',
      '11222222211',
      '11111111111',
    ],
  },
  {
    name: '双翼',
    rows: [
      '2.........2',
      '22.......22',
      '.221...122.',
      '..2211122..',
      '...22322...',
      '....121....',
    ],
  },
  {
    name: '熔核',
    rows: [
      '11111111111',
      '1.........1',
      '1..33333..1',
      '1..32223..1',
      '1..33333..1',
      '11111111111',
    ],
  },
];

export const LEVEL_COUNT = LEVELS.length;

export const BRICK_WIDTH =
  (WORLD_WIDTH - BRICK_MARGIN_X * 2 - (BRICK_COLS - 1) * BRICK_GAP) / BRICK_COLS;

export function speedForLevel(levelIndex: number): number {
  return BASE_BALL_SPEED * (1 + LEVEL_SPEED_STEP * Math.max(0, levelIndex));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function emptyResult(): UpdateResult {
  return {
    hits: [],
    paddleHit: false,
    wallHit: false,
    lostBall: false,
    levelCleared: false,
    won: false,
    gameOver: false,
  };
}

function buildBricks(rows: readonly string[]): Brick[] {
  const bricks: Brick[] = [];
  let id = 0;
  for (let row = 0; row < rows.length; row += 1) {
    const line = rows[row]!;
    for (let col = 0; col < BRICK_COLS && col < line.length; col += 1) {
      const char = line[col]!;
      if (char === '.') continue;
      const hp = Math.min(MAX_BRICK_HP, Math.max(1, Number.parseInt(char, 10) || 1));
      bricks.push({
        id,
        col,
        row,
        x: BRICK_MARGIN_X + col * (BRICK_WIDTH + BRICK_GAP),
        y: BRICK_TOP + row * (BRICK_HEIGHT + BRICK_GAP),
        width: BRICK_WIDTH,
        height: BRICK_HEIGHT,
        hp,
        maxHp: hp,
        alive: true,
      });
      id += 1;
    }
  }
  return bricks;
}

/**
 * Pure Brick Breaker state machine: paddle movement, ball motion with sub-stepped
 * collision detection, brick damage/scoring, lives and level progression.
 */
export class BrickBreakerEngine {
  state: BrickBreakerState;

  constructor() {
    this.state = this.createInitialState();
  }

  reset(): void {
    this.state = this.createInitialState();
  }

  /** Current ball speed magnitude. */
  get ballSpeed(): number {
    return Math.hypot(this.state.ball.vx, this.state.ball.vy);
  }

  /** Moves the paddle center to `x`, clamped to the playfield. */
  setPaddleX(x: number): number {
    const { paddle, status } = this.state;
    const half = paddle.width / 2;
    paddle.x = clamp(x, half, WORLD_WIDTH - half);
    if (status === 'ready') this.syncBallToPaddle();
    return paddle.x;
  }

  /** Moves the paddle horizontally by direction * PADDLE_SPEED * dt. */
  movePaddle(direction: -1 | 0 | 1, dt: number): void {
    const { status } = this.state;
    if (direction === 0 || dt <= 0) return;
    if (status !== 'ready' && status !== 'playing') return;
    const step = direction * PADDLE_SPEED * Math.min(dt, MAX_FRAME_DT);
    this.setPaddleX(this.state.paddle.x + step);
  }

  /** Launches the ball from the paddle when waiting in the ready state. */
  launch(): boolean {
    const { state } = this;
    if (state.status !== 'ready') return false;
    const speed = speedForLevel(state.levelIndex);
    // Launch slightly toward the side with more room.
    const direction = state.paddle.x > WORLD_WIDTH * 0.62 ? -1 : 1;
    const angle = LAUNCH_ANGLE * direction;
    state.ball.vx = Math.sin(angle) * speed;
    state.ball.vy = -Math.cos(angle) * speed;
    state.status = 'playing';
    return true;
  }

  /** Advances to the next level after a cleared board. */
  nextLevel(): boolean {
    const { state } = this;
    if (state.status !== 'level-clear') return false;
    state.levelIndex += 1;
    this.loadLevel(state.levelIndex);
    this.resetBall();
    state.status = 'ready';
    return true;
  }

  /**
   * Advances the simulation by `dt` seconds. Large deltas are clamped and the ball is
   * moved in sub-steps no longer than half its radius to avoid tunnelling through bricks.
   */
  update(dt: number): UpdateResult {
    const result = emptyResult();
    const { state } = this;
    if (state.status === 'ready') {
      this.syncBallToPaddle();
      return result;
    }
    if (state.status !== 'playing') return result;

    const clamped = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_FRAME_DT);
    if (clamped <= 0) return result;

    const speed = Math.hypot(state.ball.vx, state.ball.vy);
    const maxStepDistance = Math.max(1, state.ball.radius * 0.5);
    const steps = Math.min(64, Math.max(1, Math.ceil((speed * clamped) / maxStepDistance)));
    const h = clamped / steps;
    for (let i = 0; i < steps; i += 1) {
      if (state.status !== 'playing') break;
      this.substep(h, result);
    }
    return result;
  }

  private createInitialState(): BrickBreakerState {
    const state: BrickBreakerState = {
      status: 'ready',
      score: 0,
      lives: START_LIVES,
      levelIndex: 0,
      bricks: [],
      bricksRemaining: 0,
      ball: {
        x: WORLD_WIDTH / 2,
        y: PADDLE_Y - PADDLE_HEIGHT / 2 - BALL_RADIUS,
        vx: 0,
        vy: 0,
        radius: BALL_RADIUS,
      },
      paddle: {
        x: WORLD_WIDTH / 2,
        y: PADDLE_Y,
        width: PADDLE_WIDTH,
        height: PADDLE_HEIGHT,
      },
    };
    state.bricks = buildBricks(LEVELS[0]!.rows);
    state.bricksRemaining = state.bricks.length;
    return state;
  }

  private loadLevel(levelIndex: number): void {
    const level = LEVELS[levelIndex]!;
    this.state.bricks = buildBricks(level.rows);
    this.state.bricksRemaining = this.state.bricks.length;
  }

  private resetBall(): void {
    const { state } = this;
    state.paddle.x = WORLD_WIDTH / 2;
    state.paddle.y = PADDLE_Y;
    state.ball.vx = 0;
    state.ball.vy = 0;
    this.syncBallToPaddle();
  }

  private syncBallToPaddle(): void {
    const { ball, paddle } = this.state;
    ball.x = paddle.x;
    ball.y = paddle.y - paddle.height / 2 - ball.radius;
  }

  private substep(h: number, result: UpdateResult): void {
    const { state } = this;
    const { ball, paddle } = state;

    ball.x += ball.vx * h;
    ball.y += ball.vy * h;

    // Walls (top, left, right).
    if (ball.x - ball.radius < 0) {
      ball.x = ball.radius;
      ball.vx = Math.abs(ball.vx);
      result.wallHit = true;
    } else if (ball.x + ball.radius > WORLD_WIDTH) {
      ball.x = WORLD_WIDTH - ball.radius;
      ball.vx = -Math.abs(ball.vx);
      result.wallHit = true;
    }
    if (ball.y - ball.radius < 0) {
      ball.y = ball.radius;
      ball.vy = Math.abs(ball.vy);
      result.wallHit = true;
    }

    // Paddle: bounce angle depends on where the ball strikes the paddle.
    if (ball.vy > 0) {
      const dx = Math.abs(ball.x - paddle.x);
      const overlapX = paddle.width / 2 + ball.radius - dx;
      const overlapY = paddle.height / 2 + ball.radius - Math.abs(ball.y - paddle.y);
      if (overlapX > 0 && overlapY > 0) {
        ball.y = paddle.y - paddle.height / 2 - ball.radius;
        const offset = clamp((ball.x - paddle.x) / (paddle.width / 2), -1, 1);
        const angle = offset * MAX_BOUNCE_ANGLE;
        const speed = Math.max(1, Math.hypot(ball.vx, ball.vy));
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        result.paddleHit = true;
      }
    }

    // Bricks: resolve at most one brick per sub-step so reflections stay predictable.
    for (const brick of state.bricks) {
      if (!brick.alive) continue;
      const dx = ball.x - (brick.x + brick.width / 2);
      const dy = ball.y - (brick.y + brick.height / 2);
      const overlapX = brick.width / 2 + ball.radius - Math.abs(dx);
      const overlapY = brick.height / 2 + ball.radius - Math.abs(dy);
      if (overlapX <= 0 || overlapY <= 0) continue;

      if (overlapX < overlapY) {
        const sign = dx === 0 ? -Math.sign(ball.vx) || 1 : Math.sign(dx);
        ball.x += sign * overlapX;
        ball.vx = sign * Math.abs(ball.vx);
      } else {
        const sign = dy === 0 ? -Math.sign(ball.vy) || 1 : Math.sign(dy);
        ball.y += sign * overlapY;
        ball.vy = sign * Math.abs(ball.vy);
      }

      this.hitBrick(brick, result);
      break;
    }

    // Bottom: ball lost.
    if (ball.y - ball.radius > WORLD_HEIGHT) {
      result.lostBall = true;
      state.lives -= 1;
      if (state.lives <= 0) {
        state.lives = 0;
        state.status = 'game-over';
        result.gameOver = true;
        ball.vx = 0;
        ball.vy = 0;
      } else {
        state.status = 'ready';
        this.resetBall();
      }
    }
  }

  private hitBrick(brick: Brick, result: UpdateResult): void {
    const { state } = this;
    brick.hp -= 1;
    let points = HIT_SCORE;
    let destroyed = false;
    if (brick.hp <= 0) {
      brick.hp = 0;
      destroyed = true;
      points += DESTROY_BONUS_PER_HP * brick.maxHp;
      brick.alive = false;
      state.bricksRemaining -= 1;
    }
    state.score += points;
    result.hits.push({ brick: { ...brick }, destroyed, points });

    if (state.bricksRemaining <= 0) {
      const lastLevel = state.levelIndex >= LEVEL_COUNT - 1;
      state.status = lastLevel ? 'victory' : 'level-clear';
      result.levelCleared = true;
      result.won = lastLevel;
      state.ball.vx = 0;
      state.ball.vy = 0;
    }
  }
}
