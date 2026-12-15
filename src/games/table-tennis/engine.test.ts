import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import { AI_CONFIGS, AiController, predictAcrossAt, type AiInput } from './ai';
import {
  AI_PADDLE_ALONG,
  BALL_RADIUS,
  BASE_BALL_SPEED,
  COURT_LENGTH,
  COURT_WIDTH,
  DEFAULT_DIFFICULTY,
  DEFAULT_WINNING_SCORE,
  DIFFICULTIES,
  MAX_BALL_SPEED,
  MAX_BOUNCE_ANGLE,
  MAX_UPDATE_MS,
  PADDLE_HALF_LENGTH,
  PADDLE_INSET,
  PLAYER_PADDLE_ALONG,
  PLAYER_PADDLE_SPEED,
  SERVE_COUNTDOWN_MS,
  SPEED_PER_HIT,
  TableTennisEngine,
  isDifficulty,
  type Difficulty,
  type GameEvent,
  type PlayerSide,
} from './engine';
import { DEFAULT_STATS, recordMatchResult, sanitizeStats, updateLongestRally } from './stats';

/** 0.5 gives centred random values (no AI error, straight serve) for deterministic tests. */
function makeEngine(
  options: { difficulty?: Difficulty; winningScore?: number; random?: () => number } = {},
): TableTennisEngine {
  return new TableTennisEngine({ random: () => 0.5, ...options });
}

function forcePlaying(engine: TableTennisEngine): void {
  engine.status = 'playing';
  engine.serveTimerMs = 0;
  engine.drainEvents();
}

function advance(engine: TableTennisEngine, ms: number, step = 4): void {
  let remaining = ms;
  while (remaining > 0) {
    const dt = Math.min(step, remaining);
    engine.update(dt);
    remaining -= dt;
  }
}

/** Plays a full match with a paddle that tracks every incoming ball and angles returns away from the AI. */
function playPerfectMatch(difficulty: Difficulty, seed: number): TableTennisEngine {
  const engine = new TableTennisEngine({ random: mulberry32(seed), difficulty });
  let elapsed = 0;
  while (engine.status !== 'gameover' && elapsed < 180000) {
    if (engine.ball.vAlong < 0) {
      // Track the incoming ball with a slight edge bias to angle returns away from the AI.
      const offset = engine.ball.across > COURT_WIDTH / 2 ? -50 : 50;
      engine.setPlayerAcross(engine.ball.across + offset);
    }
    engine.update(16);
    elapsed += 16;
  }
  return engine;
}

/** Plays a match with a speed-limited player that reacts to the ball 110ms late. */
function playLaggedMatch(difficulty: Difficulty, seed: number): TableTennisEngine {
  const engine = new TableTennisEngine({ random: mulberry32(seed), difficulty });
  let elapsed = 0;
  const queue: Array<{ t: number; across: number }> = [];
  let paddle = COURT_WIDTH / 2;
  while (engine.status !== 'gameover' && elapsed < 180000) {
    const ball = engine.ball;
    queue.push({ t: elapsed, across: ball.across + (ball.across > COURT_WIDTH / 2 ? -50 : 50) });
    while (queue.length > 0 && queue[0]!.t < elapsed - 110) queue.shift();
    if (ball.vAlong < 0) {
      const diff = queue[0]!.across - paddle;
      const step = PLAYER_PADDLE_SPEED * 0.016;
      paddle += Math.sign(diff) * Math.min(Math.abs(diff), step);
      engine.setPlayerAcross(paddle);
    }
    engine.update(16);
    elapsed += 16;
  }
  return engine;
}

function hitPlayerPaddle(
  engine: TableTennisEngine,
  acrossOffset = 0,
  speed = BASE_BALL_SPEED,
): GameEvent[] {
  engine.status = 'playing';
  engine.playerAcross = COURT_WIDTH / 2;
  engine.aiAcross = COURT_WIDTH / 2;
  engine.ball.along = 160;
  engine.ball.across = COURT_WIDTH / 2 + acrossOffset;
  engine.ball.vAlong = -speed;
  engine.ball.vAcross = 0;
  engine.drainEvents();
  for (let i = 0; i < 120 && engine.ball.vAlong < 0 && engine.status === 'playing'; i += 1) {
    engine.update(4);
  }
  return engine.drainEvents();
}

/** Forces a point without touching the paddles by placing the ball past the last paddle. */
function scoreFor(engine: TableTennisEngine, scorer: PlayerSide): void {
  engine.status = 'playing';
  engine.playerAcross = PADDLE_HALF_LENGTH;
  engine.aiAcross = COURT_WIDTH / 2;
  engine.ball.radius = BALL_RADIUS;
  engine.ball.vAcross = 0;
  if (scorer === 'player') {
    engine.ball.along = 985;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = 800;
  } else {
    engine.ball.along = 15;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = -800;
  }
  for (let i = 0; i < 40 && engine.status === 'playing'; i += 1) {
    engine.update(4);
  }
}

describe('table tennis court setup', () => {
  it('defines a symmetric court with player and AI paddles on opposite ends', () => {
    expect(AI_PADDLE_ALONG).toBe(COURT_LENGTH - PADDLE_INSET);
    expect(PLAYER_PADDLE_ALONG).toBe(PADDLE_INSET);
    expect(PLAYER_PADDLE_ALONG).toBeLessThan(AI_PADDLE_ALONG);
    expect(COURT_WIDTH).toBeGreaterThan(PADDLE_HALF_LENGTH * 2);
    expect(PLAYER_PADDLE_SPEED).toBeGreaterThan(0);
  });

  it('exposes three difficulties with labels and validation', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['简单', '普通', '困难']);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(isDifficulty('easy')).toBe(true);
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('insane')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
  });

  it('starts in serve state with a countdown, centred paddles and ball at rest', () => {
    const engine = makeEngine();
    expect(engine.status).toBe('serve');
    expect(engine.winner).toBeNull();
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.playerAcross).toBe(COURT_WIDTH / 2);
    expect(engine.aiAcross).toBe(COURT_WIDTH / 2);
    expect(engine.ball).toEqual({
      along: COURT_LENGTH / 2,
      across: COURT_WIDTH / 2,
      vAlong: 0,
      vAcross: 0,
      radius: BALL_RADIUS,
    });
    expect(engine.serveTimerMs).toBe(SERVE_COUNTDOWN_MS);
    expect(engine.rally).toBe(0);
    expect(engine.matchLongestRally).toBe(0);
    expect(engine.winningScore).toBe(DEFAULT_WINNING_SCORE);
    expect(engine.difficulty).toBe('normal');
    expect(engine.drainEvents()).toEqual([]);
  });

  it('sanitises custom winning score and keeps difficulty across resets', () => {
    expect(makeEngine({ winningScore: 11 }).winningScore).toBe(11);
    expect(makeEngine({ winningScore: 0 }).winningScore).toBe(DEFAULT_WINNING_SCORE);
    expect(makeEngine({ winningScore: Number.NaN }).winningScore).toBe(DEFAULT_WINNING_SCORE);
    expect(makeEngine({ winningScore: 4.9 }).winningScore).toBe(4);

    const engine = makeEngine({ difficulty: 'hard', winningScore: 5 });
    engine.setDifficulty('easy');
    expect(engine.difficulty).toBe('easy');
    scoreFor(engine, 'player');
    engine.reset();
    expect(engine.difficulty).toBe('easy');
    expect(engine.winningScore).toBe(5);
    expect(engine.score).toEqual({ player: 0, ai: 0 });
  });
});

describe('serve countdown and launch', () => {
  it('waits for the countdown before launching the ball at base speed', () => {
    const engine = makeEngine();
    expect(engine.serveDirection).toBe(1);

    advance(engine, 500);
    expect(engine.status).toBe('serve');
    expect(engine.serveTimerMs).toBeCloseTo(SERVE_COUNTDOWN_MS - 500, 0);
    expect(engine.ball.vAlong).toBe(0);

    advance(engine, 900);
    expect(engine.status).toBe('serve');
    expect(engine.serveTimerMs).toBeGreaterThan(0);
    expect(engine.ballSpeed).toBe(0);

    advance(engine, 200);
    expect(engine.status).toBe('playing');
    expect(engine.serveTimerMs).toBe(0);
    expect(engine.ball.vAlong).toBeGreaterThan(0);
    expect(engine.ballSpeed).toBeCloseTo(BASE_BALL_SPEED, 4);
    const events = engine.drainEvents();
    expect(events.some((event) => event.type === 'serve-launch' && event.direction === 1)).toBe(
      true,
    );
  });

  it('serves toward the player when the initial direction is negative', () => {
    const engine = makeEngine({ random: () => 0.1 });
    expect(engine.status).toBe('serve');
    // 0.1 → direction -1 at reset; the AI random calls only occur during updates.
    expect(engine.serveDirection).toBe(-1);
    advance(engine, SERVE_COUNTDOWN_MS + 8);
    expect(engine.status).toBe('playing');
    expect(engine.ball.vAlong).toBeLessThan(0);
    expect(engine.drainEvents().some((event) => event.type === 'serve-launch')).toBe(true);
  });

  it('lets the player move during the countdown and clamps to the court', () => {
    const engine = makeEngine();
    engine.movePlayer(1, 100);
    expect(engine.playerAcross).toBeCloseTo(COURT_WIDTH / 2 + PLAYER_PADDLE_SPEED * 0.1, 5);
    engine.movePlayer(-1, 100);
    expect(engine.playerAcross).toBeCloseTo(COURT_WIDTH / 2, 5);

    for (let i = 0; i < 20; i += 1) engine.movePlayer(1, MAX_UPDATE_MS);
    expect(engine.playerAcross).toBe(COURT_WIDTH - PADDLE_HALF_LENGTH);
    for (let i = 0; i < 20; i += 1) engine.movePlayer(-1, MAX_UPDATE_MS);
    expect(engine.playerAcross).toBe(PADDLE_HALF_LENGTH);

    engine.setPlayerAcross(-500);
    expect(engine.playerAcross).toBe(PADDLE_HALF_LENGTH);
    engine.setPlayerAcross(9999);
    expect(engine.playerAcross).toBe(COURT_WIDTH - PADDLE_HALF_LENGTH);
    engine.setPlayerAcross(Number.NaN);
    expect(Number.isFinite(engine.playerAcross)).toBe(true);
  });

  it('keeps the AI paddle centred during the serve countdown', () => {
    const engine = makeEngine();
    engine.aiAcross = PADDLE_HALF_LENGTH;
    advance(engine, 200);
    expect(engine.status).toBe('serve');
    expect(engine.aiAcross).toBeGreaterThan(PADDLE_HALF_LENGTH);
    expect(engine.aiAcross).toBeLessThanOrEqual(COURT_WIDTH / 2);
  });
});

describe('walls, paddles and ball physics', () => {
  it('bounces off the side walls and emits wall-bounce events', () => {
    const engine = makeEngine();
    forcePlaying(engine);
    engine.ball.along = COURT_LENGTH / 2;
    engine.ball.across = 20;
    engine.ball.vAlong = 0;
    engine.ball.vAcross = -400;

    for (let i = 0; i < 40 && engine.ball.vAcross < 0; i += 1) engine.update(4);
    expect(engine.ball.vAcross).toBeGreaterThan(0);
    expect(engine.ball.across).toBeCloseTo(BALL_RADIUS, 5);
    expect(engine.drainEvents().some((event) => event.type === 'wall-bounce')).toBe(true);

    engine.ball.across = COURT_WIDTH - 20;
    engine.ball.vAlong = 0;
    engine.ball.vAcross = 400;
    engine.drainEvents();
    for (let i = 0; i < 40 && engine.ball.vAcross > 0; i += 1) engine.update(4);
    expect(engine.ball.vAcross).toBeLessThan(0);
    expect(engine.ball.across).toBeCloseTo(COURT_WIDTH - BALL_RADIUS, 5);
    expect(engine.drainEvents().some((event) => event.type === 'wall-bounce')).toBe(true);
  });

  it('bounces straight back on a centre hit and speeds up the ball', () => {
    const engine = makeEngine();
    engine.rally = 0;
    const events = hitPlayerPaddle(engine, 0);
    expect(engine.status).toBe('playing');
    expect(engine.ball.vAlong).toBeGreaterThan(0);
    expect(engine.ball.vAlong).toBeCloseTo(BASE_BALL_SPEED + SPEED_PER_HIT, 4);
    expect(engine.ball.vAcross).toBeCloseTo(0, 5);
    expect(engine.ball.along).toBeGreaterThan(89);
    expect(engine.rally).toBe(1);
    expect(engine.matchLongestRally).toBe(1);

    const hit = events.find((event) => event.type === 'paddle-hit');
    expect(hit).toMatchObject({
      type: 'paddle-hit',
      side: 'player',
      rally: 1,
      speed: BASE_BALL_SPEED + SPEED_PER_HIT,
    });
  });

  it('deflects the ball according to where it strikes the paddle', () => {
    const engine = makeEngine();
    const left = hitPlayerPaddle(engine, -PADDLE_HALF_LENGTH / 2);
    expect(engine.ball.vAcross).toBeLessThan(0);
    expect(Math.abs(Math.atan2(engine.ball.vAcross, engine.ball.vAlong))).toBeCloseTo(
      MAX_BOUNCE_ANGLE / 2,
      4,
    );
    expect(left.some((event) => event.type === 'paddle-hit')).toBe(true);

    const engine2 = makeEngine();
    hitPlayerPaddle(engine2, PADDLE_HALF_LENGTH / 2);
    expect(engine2.ball.vAcross).toBeGreaterThan(0);
    expect(Math.abs(Math.atan2(engine2.ball.vAcross, engine2.ball.vAlong))).toBeCloseTo(
      MAX_BOUNCE_ANGLE / 2,
      4,
    );

    const engine3 = makeEngine();
    hitPlayerPaddle(engine3, PADDLE_HALF_LENGTH + 8);
    expect(engine3.ball.vAcross).not.toBe(0);
    expect(Math.abs(Math.atan2(engine3.ball.vAcross, engine3.ball.vAlong))).toBeCloseTo(
      MAX_BOUNCE_ANGLE,
      4,
    );
  });

  it('misses when the ball is beyond the paddle end', () => {
    const engine = makeEngine();
    engine.status = 'playing';
    engine.playerAcross = COURT_WIDTH / 2;
    engine.ball.along = 160;
    engine.ball.across = BALL_RADIUS;
    engine.ball.vAlong = -BASE_BALL_SPEED;
    engine.ball.vAcross = 0;
    advance(engine, 400);
    expect(engine.status).toBe('serve');
    expect(engine.rally).toBe(0);
    expect(engine.score.ai).toBe(1);
  });

  it('bounces off the AI paddle and emits an ai paddle-hit event', () => {
    const engine = makeEngine();
    forcePlaying(engine);
    engine.aiAcross = COURT_WIDTH / 2;
    engine.playerAcross = COURT_WIDTH / 2;
    engine.ball.along = 820;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = BASE_BALL_SPEED;
    engine.ball.vAcross = 0;
    for (let i = 0; i < 120 && engine.ball.vAlong > 0 && engine.status === 'playing'; i += 1) {
      engine.update(4);
    }
    expect(engine.ball.vAlong).toBeLessThan(0);
    expect(engine.rally).toBe(1);
    expect(engine.ballSpeed).toBeCloseTo(BASE_BALL_SPEED + SPEED_PER_HIT, 4);
    const events = engine.drainEvents();
    const hit = events.find((event) => event.type === 'paddle-hit');
    expect(hit).toMatchObject({ type: 'paddle-hit', side: 'ai', rally: 1 });
  });

  it('increases speed after every rally hit and caps it at the maximum', () => {
    const engine = makeEngine();
    engine.status = 'playing';
    engine.playerAcross = COURT_WIDTH / 2;
    engine.aiAcross = COURT_WIDTH / 2;
    engine.ball.vAcross = 0;
    for (let hitIndex = 1; hitIndex <= 18; hitIndex += 1) {
      engine.ball.along = 160;
      engine.ball.across = COURT_WIDTH / 2;
      engine.ball.vAlong = -700;
      engine.drainEvents();
      for (let i = 0; i < 60 && engine.ball.vAlong < 0 && engine.status === 'playing'; i += 1) {
        engine.update(4);
      }
      expect(engine.rally).toBe(hitIndex);
      expect(engine.ballSpeed).toBeCloseTo(
        Math.min(BASE_BALL_SPEED + hitIndex * SPEED_PER_HIT, MAX_BALL_SPEED),
        3,
      );
    }
    expect(engine.ballSpeed).toBe(MAX_BALL_SPEED);
    expect(engine.matchLongestRally).toBe(18);
  });

  it('prevents tunnelling with physics sub-steps even at extreme frame deltas', () => {
    const engine = makeEngine();
    forcePlaying(engine);
    engine.playerAcross = COURT_WIDTH / 2;
    engine.ball.along = 160;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = -2200;
    engine.ball.vAcross = 0;
    engine.update(MAX_UPDATE_MS);
    expect(engine.status).toBe('playing');
    expect(engine.rally).toBe(1);
    expect(engine.ball.vAlong).toBeGreaterThan(0);
    expect(engine.score.player).toBe(0);

    const engine2 = makeEngine();
    forcePlaying(engine2);
    engine2.aiAcross = COURT_WIDTH / 2;
    engine2.ball.along = 840;
    engine2.ball.across = COURT_WIDTH / 2;
    engine2.ball.vAlong = 2200;
    engine2.ball.vAcross = 0;
    engine2.update(MAX_UPDATE_MS);
    expect(engine2.status).toBe('playing');
    expect(engine2.rally).toBe(1);
    expect(engine2.ball.vAlong).toBeLessThan(0);
    expect(engine2.score.ai).toBe(0);
  });

  it('clamps a huge update delta to MAX_UPDATE_MS', () => {
    const engine = makeEngine();
    forcePlaying(engine);
    engine.ball.along = 500;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = 100;
    engine.ball.vAcross = 0;
    engine.update(1000);
    expect(engine.ball.along).toBeCloseTo(500 + 100 * (MAX_UPDATE_MS / 1000), 3);
    expect(engine.update(0)).toBeUndefined();
    expect(engine.update(Number.NaN)).toBeUndefined();
  });
});

describe('scoring, serves and game over', () => {
  it('awards a point when the ball passes the player goal and serves toward the conceder', () => {
    const engine = makeEngine();
    engine.playerAcross = PADDLE_HALF_LENGTH;
    engine.ball.along = 15;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = -800;
    engine.ball.vAcross = 0;
    forcePlaying(engine);
    engine.drainEvents();
    for (let i = 0; i < 40 && engine.status === 'playing'; i += 1) engine.update(4);

    expect(engine.score).toEqual({ player: 0, ai: 1 });
    expect(engine.status).toBe('serve');
    expect(engine.serveTimerMs).toBe(SERVE_COUNTDOWN_MS);
    expect(engine.serveDirection).toBe(-1);
    expect(engine.ball).toMatchObject({
      along: COURT_LENGTH / 2,
      across: COURT_WIDTH / 2,
      vAlong: 0,
      vAcross: 0,
    });
    expect(engine.rally).toBe(0);

    const events = engine.drainEvents();
    expect(events).toContainEqual({
      type: 'score',
      scorer: 'ai',
      score: { player: 0, ai: 1 },
      rally: 0,
      matchLongestRally: 0,
      across: COURT_WIDTH / 2,
    });
  });

  it('awards the player when the ball passes the AI goal and tracks the longest rally', () => {
    const engine = makeEngine();
    hitPlayerPaddle(engine, 0);
    expect(engine.rally).toBe(1);

    // Send the ball past the AI paddle so the player scores the point.
    engine.status = 'playing';
    engine.ball.along = 985;
    engine.ball.across = COURT_WIDTH / 2;
    engine.ball.vAlong = 800;
    engine.ball.vAcross = 0;
    engine.drainEvents();
    for (let i = 0; i < 40 && engine.status === 'playing'; i += 1) engine.update(4);

    expect(engine.score).toEqual({ player: 1, ai: 0 });
    expect(engine.status).toBe('serve');
    expect(engine.serveDirection).toBe(1);
    expect(engine.rally).toBe(0);
    expect(engine.matchLongestRally).toBe(1);
    const scoreEvent = engine
      .drainEvents()
      .find((event): event is Extract<GameEvent, { type: 'score' }> => event.type === 'score');
    expect(scoreEvent).toMatchObject({
      scorer: 'player',
      rally: 1,
      matchLongestRally: 1,
      score: { player: 1, ai: 0 },
    });

    // Next serve launches toward the AI.
    advance(engine, SERVE_COUNTDOWN_MS + 8);
    expect(engine.status).toBe('playing');
    expect(engine.ball.vAlong).toBeGreaterThan(0);
  });

  it('ends the match once a side reaches the winning score and freezes play', () => {
    const engine = makeEngine({ winningScore: 3 });
    scoreFor(engine, 'player');
    expect(engine.status).toBe('serve');
    expect(engine.score).toEqual({ player: 1, ai: 0 });
    scoreFor(engine, 'player');
    expect(engine.status).toBe('serve');
    expect(engine.score).toEqual({ player: 2, ai: 0 });
    engine.drainEvents();
    scoreFor(engine, 'player');

    expect(engine.status).toBe('gameover');
    expect(engine.winner).toBe('player');
    expect(engine.score).toEqual({ player: 3, ai: 0 });
    const events = engine.drainEvents();
    expect(events.some((event) => event.type === 'game-over')).toBe(true);
    const over = events.find(
      (event): event is Extract<GameEvent, { type: 'game-over' }> => event.type === 'game-over',
    );
    expect(over).toMatchObject({ winner: 'player', score: { player: 3, ai: 0 } });

    // Frozen while game over.
    const snapshot = { ...engine.ball };
    const playerAcross = engine.playerAcross;
    advance(engine, 500);
    expect(engine.ball).toEqual(snapshot);
    expect(engine.status).toBe('gameover');
    engine.movePlayer(1, 100);
    engine.setPlayerAcross(100);
    expect(engine.playerAcross).toBe(playerAcross);
    expect(engine.drainEvents()).toEqual([]);

    engine.reset();
    expect(engine.status).toBe('serve');
    expect(engine.winner).toBeNull();
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.matchLongestRally).toBe(0);
    expect(engine.serveTimerMs).toBe(SERVE_COUNTDOWN_MS);
  });

  it('supports the AI winning the match', () => {
    const engine = makeEngine({ winningScore: 2 });
    scoreFor(engine, 'ai');
    scoreFor(engine, 'ai');
    expect(engine.status).toBe('gameover');
    expect(engine.winner).toBe('ai');
    expect(engine.score).toEqual({ player: 0, ai: 2 });
  });

  it('is deterministic with a seeded random source', () => {
    const make = () => new TableTennisEngine({ random: mulberry32(42), difficulty: 'normal' });
    const a = make();
    const b = make();
    for (let i = 0; i < 120; i += 1) {
      a.update(16);
      b.update(16);
    }
    expect(a.status).toBe(b.status);
    expect(a.score).toEqual(b.score);
    expect(a.ball).toEqual(b.ball);
    expect(a.aiAcross).toBe(b.aiAcross);
    expect(a.playerAcross).toBe(b.playerAcross);
  });

  it('can play a complete match to a winner with a perfect player on every difficulty', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const engine = playPerfectMatch(difficulty, 7);
      expect(engine.status, difficulty).toBe('gameover');
      expect(engine.winner, difficulty).toBe('player');
      expect(engine.score.player, difficulty).toBe(engine.winningScore);
      expect(engine.matchLongestRally, difficulty).toBeGreaterThan(0);
    }
  });

  it('returns more balls on harder difficulties while remaining beatable by a perfect player', () => {
    const averageLongest = (difficulty: Difficulty): number => {
      let total = 0;
      for (let seed = 1; seed <= 5; seed += 1) {
        total += playPerfectMatch(difficulty, seed).matchLongestRally;
      }
      return total / 5;
    };
    const easy = averageLongest('easy');
    const normal = averageLongest('normal');
    const hard = averageLongest('hard');
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
    expect(hard).toBeGreaterThan(3);
  });

  it('keeps all difficulties beatable by a lagging player with player win rate dropping on hard', () => {
    const wins = (difficulty: Difficulty): number => {
      let total = 0;
      for (let seed = 1; seed <= 10; seed += 1) {
        if (playLaggedMatch(difficulty, seed).winner === 'player') total += 1;
      }
      return total;
    };
    const easy = wins('easy');
    const normal = wins('normal');
    const hard = wins('hard');
    expect(easy).toBe(10);
    expect(normal).toBeGreaterThanOrEqual(8);
    expect(hard).toBeGreaterThan(0);
    expect(normal - hard).toBeGreaterThanOrEqual(3);
  });
});

describe('AI paddle decision making', () => {
  const baseInput = (overrides: Partial<AiInput> = {}): AiInput => ({
    paddleAcross: COURT_WIDTH / 2,
    interceptAlong: AI_PADDLE_ALONG - 9 - BALL_RADIUS,
    paddleHalfLength: PADDLE_HALF_LENGTH,
    courtWidth: COURT_WIDTH,
    ball: {
      along: 400,
      across: 300,
      vAlong: 520,
      vAcross: 0,
      radius: BALL_RADIUS,
    },
    serving: false,
    ...overrides,
  });

  it('exposes difficulty parameters ordered from easy to hard', () => {
    expect(AI_CONFIGS.easy.reactionMs).toBeGreaterThan(AI_CONFIGS.normal.reactionMs);
    expect(AI_CONFIGS.normal.reactionMs).toBeGreaterThan(AI_CONFIGS.hard.reactionMs);
    expect(AI_CONFIGS.easy.maxSpeed).toBeLessThan(AI_CONFIGS.normal.maxSpeed);
    expect(AI_CONFIGS.normal.maxSpeed).toBeLessThan(AI_CONFIGS.hard.maxSpeed);
    expect(AI_CONFIGS.easy.errorRange).toBeGreaterThan(AI_CONFIGS.normal.errorRange);
    expect(AI_CONFIGS.normal.errorRange).toBeGreaterThan(AI_CONFIGS.hard.errorRange);
    expect(AI_CONFIGS.easy.prediction).toBe(false);
    expect(AI_CONFIGS.normal.prediction).toBe(true);
    expect(AI_CONFIGS.hard.prediction).toBe(true);
  });

  it('predicts intercepts including wall reflections', () => {
    const ball = { along: 500, across: 300, vAlong: 500, vAcross: 0, radius: BALL_RADIUS };
    expect(predictAcrossAt(ball, 900, COURT_WIDTH)).toBeCloseTo(300, 5);

    expect(predictAcrossAt({ ...ball, vAcross: 200 }, 900, COURT_WIDTH)).toBeCloseTo(
      300 + 200 * (400 / 500),
      5,
    );

    // Reflects off the right wall (across 588).
    expect(predictAcrossAt({ ...ball, across: 500, vAcross: 400 }, 900, COURT_WIDTH)).toBeCloseTo(
      356,
      5,
    );

    // Reflects off the left wall (across 12).
    expect(predictAcrossAt({ ...ball, across: 50, vAcross: -400 }, 900, COURT_WIDTH)).toBeCloseTo(
      294,
      5,
    );

    // Moving away: keeps the current position.
    expect(
      predictAcrossAt({ ...ball, along: 500, vAlong: -500, vAcross: 200 }, 900, COURT_WIDTH),
    ).toBeCloseTo(300, 5);
    expect(predictAcrossAt({ ...ball, vAlong: 0 }, 900, COURT_WIDTH)).toBeCloseTo(300, 5);
  });

  it('applies prediction error scaled by difficulty with the injected random source', () => {
    const targetFor = (difficulty: Difficulty, value: number): number => {
      const controller = new AiController(difficulty, () => value, COURT_WIDTH);
      controller.update(1, baseInput());
      return controller.getTarget();
    };
    // Error = (rng * 2 - 1) * errorRange, centred prediction is 300.
    expect(targetFor('easy', 0)).toBeCloseTo(300 - AI_CONFIGS.easy.errorRange, 5);
    expect(targetFor('normal', 0)).toBeCloseTo(300 - AI_CONFIGS.normal.errorRange, 5);
    expect(targetFor('hard', 0)).toBeCloseTo(300 - AI_CONFIGS.hard.errorRange, 5);
    expect(targetFor('easy', 1)).toBeCloseTo(300 + AI_CONFIGS.easy.errorRange, 5);
    expect(targetFor('hard', 1)).toBeCloseTo(300 + AI_CONFIGS.hard.errorRange, 5);
    expect(targetFor('easy', 1) - 300).toBeGreaterThan(targetFor('hard', 1) - 300);
  });

  it('commits one aim error per incoming shot and resamples on the next approach', () => {
    const values = [0, 1, 1];
    let calls = 0;
    const controller = new AiController('hard', () => values[calls++]!, COURT_WIDTH);
    const incoming = baseInput();
    const step = AI_CONFIGS.hard.reactionMs + 1;
    controller.update(step, incoming);
    expect(calls).toBe(1);
    expect(controller.getTarget()).toBeCloseTo(300 - AI_CONFIGS.hard.errorRange, 5);
    // Further target refreshes during the same approach keep the committed error.
    controller.update(step, incoming);
    expect(calls).toBe(1);
    expect(controller.getTarget()).toBeCloseTo(300 - AI_CONFIGS.hard.errorRange, 5);
    // Ball heads away: the shot ends and the next approach draws a fresh error.
    const away = baseInput({ ball: { ...baseInput().ball, vAlong: -520 } });
    controller.update(step, away);
    expect(calls).toBe(2);
    controller.update(step, incoming);
    expect(calls).toBe(3);
    expect(controller.getTarget()).toBeCloseTo(300 + AI_CONFIGS.hard.errorRange, 5);
  });

  it('moves faster on harder difficulties', () => {
    const distanceAfterServe = (difficulty: Difficulty): number => {
      const controller = new AiController(difficulty, () => 0.5, COURT_WIDTH);
      let across = PADDLE_HALF_LENGTH;
      for (let elapsed = 0; elapsed < 200; elapsed += 4) {
        across = controller.update(4, baseInput({ paddleAcross: across, serving: true }));
      }
      return across - PADDLE_HALF_LENGTH;
    };
    const easy = distanceAfterServe('easy');
    const normal = distanceAfterServe('normal');
    const hard = distanceAfterServe('hard');
    expect(easy).toBeCloseTo(AI_CONFIGS.easy.maxSpeed * 0.2, 4);
    expect(normal).toBeCloseTo(AI_CONFIGS.normal.maxSpeed * 0.2, 4);
    expect(hard).toBeCloseTo(AI_CONFIGS.hard.maxSpeed * 0.2, 4);
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
  });

  it('reacts to a sudden ball switch faster on harder difficulties', () => {
    const acrossAfterSwitch = (difficulty: Difficulty): number => {
      const controller = new AiController(difficulty, () => 0.5, COURT_WIDTH);
      let across = COURT_WIDTH / 2;
      const leftBall = { ...baseInput().ball, across: 100, vAcross: 0 };
      across = controller.update(4, baseInput({ paddleAcross: across, ball: leftBall }));
      const rightBall = { ...baseInput().ball, across: 500, vAcross: 0 };
      for (let elapsed = 0; elapsed < 200; elapsed += 4) {
        across = controller.update(4, baseInput({ paddleAcross: across, ball: rightBall }));
      }
      return across;
    };
    const easy = acrossAfterSwitch('easy');
    const normal = acrossAfterSwitch('normal');
    const hard = acrossAfterSwitch('hard');
    expect(easy).toBeLessThan(COURT_WIDTH / 2);
    expect(normal).toBeLessThan(COURT_WIDTH / 2);
    expect(hard).toBeGreaterThan(COURT_WIDTH / 2);
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
  });

  it('clamps its motion to the paddle bounds and returns to centre during serves', () => {
    const controller = new AiController('hard', () => 1, COURT_WIDTH);
    let across = PADDLE_HALF_LENGTH;
    const farBall = { ...baseInput().ball, across: 590, vAcross: 500 };
    for (let elapsed = 0; elapsed < 2000; elapsed += 8) {
      across = controller.update(8, baseInput({ paddleAcross: across, ball: farBall }));
      expect(across).toBeGreaterThanOrEqual(PADDLE_HALF_LENGTH);
      expect(across).toBeLessThanOrEqual(COURT_WIDTH - PADDLE_HALF_LENGTH);
    }
    for (let elapsed = 0; elapsed < 2000; elapsed += 8) {
      across = controller.update(8, baseInput({ paddleAcross: across, serving: true }));
    }
    expect(Math.abs(across - COURT_WIDTH / 2)).toBeLessThanOrEqual(AI_CONFIGS.hard.deadZone);
  });

  it('uses AI difficulty inside the engine', () => {
    const run = (difficulty: Difficulty): number => {
      const engine = makeEngine({ difficulty });
      engine.aiAcross = PADDLE_HALF_LENGTH;
      // Stay in serve countdown while the AI moves back toward the centre.
      advance(engine, 200);
      return engine.aiAcross;
    };
    const easy = run('easy');
    const normal = run('normal');
    const hard = run('hard');
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
  });
});

describe('stats persistence helpers', () => {
  it('sanitises untrusted stats payloads', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats(undefined)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('oops')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats([1, 2, 3])).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ wins: -4, losses: Number.NaN, longestRally: '9' })).toEqual(
      DEFAULT_STATS,
    );
    expect(sanitizeStats({ wins: 3.8, losses: 2, longestRally: Number.POSITIVE_INFINITY })).toEqual(
      { wins: 3, losses: 2, longestRally: 0 },
    );
    expect(sanitizeStats({ wins: 1e9, losses: 0, longestRally: 12 })).toEqual({
      wins: 1_000_000,
      losses: 0,
      longestRally: 12,
    });
  });

  it('updates longest rally and match results without mutating the input', () => {
    const base = { wins: 1, losses: 2, longestRally: 5 };
    expect(updateLongestRally(base, 3)).toBe(base);
    const updated = updateLongestRally(base, 9);
    expect(updated).toEqual({ wins: 1, losses: 2, longestRally: 9 });
    expect(base.longestRally).toBe(5);

    const win = recordMatchResult(base, 'player');
    expect(win).toEqual({ wins: 2, losses: 2, longestRally: 5 });
    const loss = recordMatchResult(base, 'ai');
    expect(loss).toEqual({ wins: 1, losses: 3, longestRally: 5 });
    expect(base).toEqual({ wins: 1, losses: 2, longestRally: 5 });
  });
});
