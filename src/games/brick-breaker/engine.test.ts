import { describe, expect, it } from 'vitest';
import {
  BASE_BALL_SPEED,
  BRICK_COLS,
  DESTROY_BONUS_PER_HP,
  HIT_SCORE,
  LEVELS,
  LEVEL_COUNT,
  LEVEL_SPEED_STEP,
  MAX_BOUNCE_ANGLE,
  MAX_FRAME_DT,
  PADDLE_SPEED,
  PADDLE_WIDTH,
  START_LIVES,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  BrickBreakerEngine,
  speedForLevel,
  type Brick,
} from './engine';

/** Places the ball so it will hit `brick` from directly below on the next update. */
function aimAtBrickFromBelow(engine: BrickBreakerEngine, brick: Brick, speed = 300): void {
  const { state } = engine;
  state.status = 'playing';
  state.ball.x = brick.x + brick.width / 2;
  state.ball.y = brick.y + brick.height + state.ball.radius + 1;
  state.ball.vx = 0;
  state.ball.vy = -speed;
}

function hitBrickFromBelow(
  engine: BrickBreakerEngine,
  brick: Brick,
): ReturnType<typeof engine.update> {
  aimAtBrickFromBelow(engine, brick);
  return engine.update(0.02);
}

describe('Brick Breaker engine — setup and controls', () => {
  it('starts ready with full lives, zero score and level 1 bricks', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    expect(state.status).toBe('ready');
    expect(state.score).toBe(0);
    expect(state.lives).toBe(START_LIVES);
    expect(state.levelIndex).toBe(0);
    expect(state.bricks.length).toBeGreaterThan(30);
    expect(state.bricksRemaining).toBe(state.bricks.length);
    expect(state.ball.x).toBe(state.paddle.x);
    expect(state.ball.y).toBe(state.paddle.y - state.paddle.height / 2 - state.ball.radius);
  });

  it('defines three valid original layouts of equal width', () => {
    expect(LEVEL_COUNT).toBe(LEVELS.length);
    expect(LEVEL_COUNT).toBeGreaterThanOrEqual(3);
    for (const level of LEVELS) {
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(level.rows.length).toBeGreaterThanOrEqual(4);
      for (const row of level.rows) {
        expect(row.length).toBe(BRICK_COLS);
        expect(row).toMatch(/^[.123]+$/);
      }
    }
    const first = new BrickBreakerEngine().state.bricks;
    const hps = new Set(first.map((brick) => brick.maxHp));
    expect(hps.has(1)).toBe(true);
    expect(hps.has(2)).toBe(true);
    expect(hps.has(3)).toBe(true);
  });

  it('clamps the paddle inside the playfield and keeps the ball attached while ready', () => {
    const engine = new BrickBreakerEngine();
    const half = PADDLE_WIDTH / 2;
    expect(engine.setPaddleX(-500)).toBe(half);
    expect(engine.state.ball.x).toBe(half);
    expect(engine.setPaddleX(5000)).toBe(WORLD_WIDTH - half);
    expect(engine.state.ball.x).toBe(WORLD_WIDTH - half);
  });

  it('moves the paddle with keyboard input and clamps the delta', () => {
    const engine = new BrickBreakerEngine();
    const start = engine.state.paddle.x;
    engine.movePaddle(-1, 0.01);
    expect(engine.state.paddle.x).toBeCloseTo(start - PADDLE_SPEED * 0.01, 6);
    const before = engine.state.paddle.x;
    engine.movePaddle(1, 5);
    expect(engine.state.paddle.x).toBeCloseTo(before + PADDLE_SPEED * MAX_FRAME_DT, 6);
    expect(engine.state.ball.x).toBe(engine.state.paddle.x);
  });

  it('launches only from ready and ignores input after game over', () => {
    const engine = new BrickBreakerEngine();
    expect(engine.launch()).toBe(true);
    expect(engine.state.status).toBe('playing');
    expect(engine.state.ball.vy).toBeLessThan(0);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(speedForLevel(0), 5);
    expect(engine.launch()).toBe(false);
  });
});

describe('Brick Breaker engine — ball physics', () => {
  it('bounces off the left, right and top walls', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    state.status = 'playing';

    state.ball.x = state.ball.radius + 1;
    state.ball.y = 420;
    state.ball.vx = -300;
    state.ball.vy = 0;
    let result = engine.update(0.02);
    expect(result.wallHit).toBe(true);
    expect(state.ball.vx).toBeGreaterThan(0);
    expect(state.ball.x).toBeGreaterThanOrEqual(state.ball.radius);

    state.ball.x = WORLD_WIDTH - state.ball.radius - 1;
    state.ball.y = 420;
    state.ball.vx = 300;
    state.ball.vy = 0;
    result = engine.update(0.02);
    expect(result.wallHit).toBe(true);
    expect(state.ball.vx).toBeLessThan(0);

    state.ball.x = 400;
    state.ball.y = state.ball.radius + 1;
    state.ball.vx = 0;
    state.ball.vy = -300;
    result = engine.update(0.02);
    expect(result.wallHit).toBe(true);
    expect(state.ball.vy).toBeGreaterThan(0);
  });

  it('changes the bounce angle based on where the ball hits the paddle', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const { paddle, ball } = state;

    const strike = (offsetRatio: number): { vx: number; vy: number } => {
      state.status = 'playing';
      ball.x = paddle.x + (paddle.width / 2) * offsetRatio;
      ball.y = paddle.y - paddle.height / 2 - ball.radius - 1;
      ball.vx = 0;
      ball.vy = 300;
      const result = engine.update(0.02);
      expect(result.paddleHit).toBe(true);
      expect(ball.vy).toBeLessThan(0);
      return { vx: ball.vx, vy: ball.vy };
    };

    const center = strike(0);
    expect(Math.abs(center.vx)).toBeLessThan(1e-6);

    const left = strike(-1);
    expect(left.vx).toBeLessThan(0);
    expect(left.vx).toBeCloseTo(-300 * Math.sin(MAX_BOUNCE_ANGLE), 4);
    expect(left.vy).toBeCloseTo(-300 * Math.cos(MAX_BOUNCE_ANGLE), 4);

    const right = strike(1);
    expect(right.vx).toBeGreaterThan(0);
    expect(right.vx).toBeCloseTo(300 * Math.sin(MAX_BOUNCE_ANGLE), 4);

    const mild = strike(0.4);
    expect(mild.vx).toBeGreaterThan(0);
    expect(mild.vx).toBeLessThan(right.vx);
  });

  it('does not bounce when the ball is moving away from the paddle', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    state.status = 'playing';
    state.ball.x = state.paddle.x;
    state.ball.y = state.paddle.y - state.paddle.height / 2 - state.ball.radius - 1;
    state.ball.vx = 0;
    state.ball.vy = -300;
    const result = engine.update(0.01);
    expect(result.paddleHit).toBe(false);
    expect(state.ball.vy).toBeLessThan(0);
  });

  it('clamps large frame deltas so the ball cannot teleport across the field', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    state.status = 'playing';
    state.ball.x = 400;
    state.ball.y = 430;
    state.ball.vx = 400;
    state.ball.vy = 0;
    engine.update(30);
    expect(state.ball.x - 400).toBeLessThanOrEqual(400 * MAX_FRAME_DT + 0.001);
    expect(state.ball.y).toBeCloseTo(430, 6);
  });

  it('uses sub-steps so a fast ball cannot tunnel through a brick', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const target = state.bricks.find((brick) => brick.row === state.bricks[0]!.row)!;
    state.bricks = [target];
    state.bricksRemaining = 5;
    aimAtBrickFromBelow(engine, target, 900);
    const result = engine.update(1); // clamped to MAX_FRAME_DT → 45px of travel
    expect(result.hits).toHaveLength(1);
    expect(state.ball.vy).toBeGreaterThan(0);
    expect(state.ball.y).toBeGreaterThanOrEqual(
      target.y + target.height + state.ball.radius - 0.01,
    );
  });
});

describe('Brick Breaker engine — bricks and scoring', () => {
  it('damages multi-hit bricks step by step and awards points only on destruction', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const target = state.bricks.find((brick) => brick.maxHp === 3)!;
    const others = state.bricks.length - 1;
    // Isolate the brick so the test ball does not touch neighbours below it.
    state.bricks = [target];

    const first = hitBrickFromBelow(engine, target);
    expect(first.hits).toHaveLength(1);
    expect(first.hits[0]).toMatchObject({ destroyed: false, points: HIT_SCORE });
    expect(target.hp).toBe(2);
    expect(target.alive).toBe(true);
    expect(state.score).toBe(HIT_SCORE);

    const second = hitBrickFromBelow(engine, target);
    expect(second.hits[0]).toMatchObject({ destroyed: false, points: HIT_SCORE });
    expect(target.hp).toBe(1);
    expect(target.alive).toBe(true);

    const third = hitBrickFromBelow(engine, target);
    const finalPoints = HIT_SCORE + DESTROY_BONUS_PER_HP * 3;
    expect(third.hits[0]).toMatchObject({ destroyed: true, points: finalPoints });
    expect(target.hp).toBe(0);
    expect(target.alive).toBe(false);
    expect(state.bricksRemaining).toBe(others);
    expect(state.score).toBe(HIT_SCORE * 2 + finalPoints);
  });

  it('gives different total value to bricks with different durability', () => {
    const engineA = new BrickBreakerEngine();
    const single = engineA.state.bricks.find((brick) => brick.maxHp === 1)!;
    const resultA = hitBrickFromBelow(engineA, single);
    expect(resultA.hits[0]).toMatchObject({
      destroyed: true,
      points: HIT_SCORE + DESTROY_BONUS_PER_HP,
    });

    const engineB = new BrickBreakerEngine();
    const double = engineB.state.bricks.find((brick) => brick.maxHp === 2)!;
    engineB.state.bricks = [double];
    const hit1 = hitBrickFromBelow(engineB, double);
    const hit2 = hitBrickFromBelow(engineB, double);
    const totalB = hit1.hits[0]!.points + hit2.hits[0]!.points;
    expect(totalB).toBe(HIT_SCORE * 2 + DESTROY_BONUS_PER_HP * 2);
    expect(totalB).toBeGreaterThan(resultA.hits[0]!.points);
  });

  it('reflects horizontally when hitting a brick from the side', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const target = state.bricks.find((brick) => brick.row === 0)!;
    state.status = 'playing';
    state.ball.x = target.x - state.ball.radius - 1;
    state.ball.y = target.y + target.height / 2;
    state.ball.vx = 300;
    state.ball.vy = 0;
    const result = engine.update(0.02);
    expect(result.hits).toHaveLength(1);
    expect(state.ball.vx).toBeLessThan(0);
    expect(state.ball.vy).toBe(0);
  });

  it('awards at most one brick per sub-step when a ball overlaps two', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const rowBricks = state.bricks.filter((brick) => brick.row === 5);
    expect(rowBricks.length).toBeGreaterThanOrEqual(2);
    const [a, b] = rowBricks as [Brick, Brick];
    state.bricks = [a, b];
    state.bricksRemaining = 2;
    // Straddle the gap between two bricks.
    const between = (a.x + a.width + b.x) / 2;
    state.status = 'playing';
    state.ball.x = between;
    state.ball.y = a.y + a.height + state.ball.radius + 1;
    state.ball.vx = 0;
    state.ball.vy = -300;
    const result = engine.update(0.01);
    expect(result.hits).toHaveLength(1);
    expect(state.bricksRemaining).toBe(1);
  });
});

describe('Brick Breaker engine — lives and progression', () => {
  it('loses a life, resets the ball and ends the game after three misses', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;

    for (let remaining = START_LIVES - 1; remaining >= 0; remaining -= 1) {
      engine.launch();
      state.ball.x = 400;
      state.ball.y = WORLD_HEIGHT + 20;
      state.ball.vx = 0;
      state.ball.vy = 300;
      const result = engine.update(0.016);
      expect(result.lostBall).toBe(true);
      expect(state.lives).toBe(remaining);
      if (remaining > 0) {
        expect(state.status).toBe('ready');
        expect(result.gameOver).toBe(false);
        expect(state.ball.y).toBe(state.paddle.y - state.paddle.height / 2 - state.ball.radius);
      } else {
        expect(state.status).toBe('game-over');
        expect(result.gameOver).toBe(true);
        expect(state.ball.vx).toBe(0);
        expect(state.ball.vy).toBe(0);
      }
    }

    expect(engine.launch()).toBe(false);
    expect(engine.update(0.016)).toMatchObject({ lostBall: false, gameOver: false });
  });

  it('moves to the next level with a faster ball after clearing the board', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    const target = state.bricks.find((brick) => brick.maxHp === 1)!;
    for (const brick of state.bricks) {
      if (brick !== target) brick.alive = false;
    }
    state.bricksRemaining = 1;

    const result = hitBrickFromBelow(engine, target);
    expect(result.levelCleared).toBe(true);
    expect(result.won).toBe(false);
    expect(state.status).toBe('level-clear');
    expect(state.bricksRemaining).toBe(0);

    expect(engine.nextLevel()).toBe(true);
    expect(state.status).toBe('ready');
    expect(state.levelIndex).toBe(1);
    expect(state.score).toBe(HIT_SCORE + DESTROY_BONUS_PER_HP);
    expect(state.bricks.length).toBeGreaterThan(0);
    expect(state.bricks.every((brick) => brick.alive)).toBe(true);
    expect(state.ball.x).toBe(state.paddle.x);
    expect(engine.nextLevel()).toBe(false);

    expect(speedForLevel(1)).toBeCloseTo(BASE_BALL_SPEED * (1 + LEVEL_SPEED_STEP), 6);
    expect(speedForLevel(1)).toBeGreaterThan(speedForLevel(0));
    engine.launch();
    expect(Math.hypot(state.ball.vx, state.ball.vy)).toBeCloseTo(speedForLevel(1), 5);
  });

  it('shows victory instead of level-clear after the final layout', () => {
    const engine = new BrickBreakerEngine();
    const { state } = engine;
    for (let i = 0; i < LEVEL_COUNT - 1; i += 1) {
      const target = state.bricks.find((brick) => brick.maxHp === 1)!;
      for (const brick of state.bricks) {
        if (brick !== target) brick.alive = false;
      }
      state.bricksRemaining = 1;
      hitBrickFromBelow(engine, target);
      expect(engine.nextLevel()).toBe(true);
    }

    expect(state.levelIndex).toBe(LEVEL_COUNT - 1);
    const last = state.bricks.find((brick) => brick.maxHp === 1)!;
    for (const brick of state.bricks) {
      if (brick !== last) brick.alive = false;
    }
    state.bricksRemaining = 1;
    const result = hitBrickFromBelow(engine, last);
    expect(result.levelCleared).toBe(true);
    expect(result.won).toBe(true);
    expect(state.status).toBe('victory');
    expect(engine.nextLevel()).toBe(false);
  });

  it('reset restores the initial state', () => {
    const engine = new BrickBreakerEngine();
    engine.launch();
    engine.state.score = 500;
    engine.state.lives = 1;
    engine.state.levelIndex = 2;
    engine.reset();
    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.levelIndex).toBe(0);
    expect(engine.state.paddle.x).toBe(WORLD_WIDTH / 2);
    expect(engine.state.bricksRemaining).toBe(engine.state.bricks.length);
  });
});
