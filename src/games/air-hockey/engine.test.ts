import { describe, expect, it } from 'vitest';
import { AI_CONFIGS, predictAcrossAt } from './ai';
import {
  AirHockeyEngine,
  DEFAULT_WINNING_SCORE,
  GOAL_PAUSE_MS,
  MAX_PUCK_SPEED,
  MIN_HIT_SPEED,
  PADDLE_RADIUS,
  PLAYER_HOME_ALONG,
  PUCK_IDLE_RESET_MS,
  PUCK_RADIUS,
  SERVE_COUNTDOWN_MS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  type GameEvent,
} from './engine';

/** Constant random source: direction -1, zero serve angle, zero AI error. */
const fixedRandom = () => 0.2;

function makeEngine(
  options: { difficulty?: 'easy' | 'normal' | 'hard'; winningScore?: number } = {},
) {
  return new AirHockeyEngine({ random: fixedRandom, ...options });
}

function advance(engine: AirHockeyEngine, ms: number, step = 16): GameEvent[] {
  const events: GameEvent[] = [];
  let remaining = ms;
  while (remaining > 0) {
    const chunk = Math.min(step, remaining);
    engine.update(chunk);
    events.push(...engine.drainEvents());
    remaining -= chunk;
  }
  return events;
}

/** Advances past the opening countdown and returns the now-playing engine. */
function startPlaying(engine: AirHockeyEngine): AirHockeyEngine {
  engine.setPlayerPaddle(PLAYER_HOME_ALONG, TABLE_WIDTH / 2);
  advance(engine, SERVE_COUNTDOWN_MS + 32);
  engine.drainEvents();
  expect(engine.status).toBe('playing');
  return engine;
}

function placePuck(
  engine: AirHockeyEngine,
  along: number,
  across: number,
  vAlong: number,
  vAcross: number,
) {
  engine.puck.along = along;
  engine.puck.across = across;
  engine.puck.vAlong = vAlong;
  engine.puck.vAcross = vAcross;
}

describe('AirHockeyEngine setup', () => {
  it('starts a match on the serve countdown with centred paddles', () => {
    const engine = makeEngine();
    expect(engine.status).toBe('serve');
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.winner).toBeNull();
    expect(engine.winningScore).toBe(DEFAULT_WINNING_SCORE);
    expect(engine.serveTimerMs).toBe(SERVE_COUNTDOWN_MS);
    expect(engine.playerPaddle).toEqual({ along: PLAYER_HOME_ALONG, across: TABLE_WIDTH / 2 });
    expect(engine.aiPaddle.along).toBeGreaterThan(TABLE_LENGTH / 2);
    expect(engine.puck.vAlong).toBe(0);
    expect(engine.puck.vAcross).toBe(0);
    // fixedRandom() = 0.2 < 0.5, so the puck is served from the AI half toward the player.
    expect(engine.puck.along).toBeCloseTo(TABLE_LENGTH * 0.68, 5);
  });

  it('launches the serve after the countdown', () => {
    const engine = makeEngine();
    const events = advance(engine, SERVE_COUNTDOWN_MS + 32);
    expect(engine.status).toBe('playing');
    expect(events.some((event) => event.type === 'serve-launch')).toBe(true);
    expect(engine.puck.vAlong).toBeLessThan(0);
    expect(engine.puckSpeed).toBeGreaterThan(0);
  });

  it('honours a custom winning score', () => {
    expect(makeEngine({ winningScore: 5 }).winningScore).toBe(5);
    expect(makeEngine({ winningScore: 3.9 }).winningScore).toBe(3);
    expect(makeEngine({ winningScore: Number.NaN }).winningScore).toBe(DEFAULT_WINNING_SCORE);
  });

  it('resets the full match state', () => {
    const engine = makeEngine();
    startPlaying(engine);
    engine.score = { player: 4, ai: 2 };
    engine.reset();
    expect(engine.status).toBe('serve');
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.puckSpeed).toBe(0);
    expect(engine.playerPaddle).toEqual({ along: PLAYER_HOME_ALONG, across: TABLE_WIDTH / 2 });
  });
});

describe('player paddle control', () => {
  it('clamps the pointer target to the player half and the rails', () => {
    const engine = makeEngine();
    const low = engine.setPlayerPaddle(-999, 9999);
    expect(low.along).toBe(PADDLE_RADIUS + 10);
    expect(low.across).toBe(TABLE_WIDTH - PADDLE_RADIUS - 6);

    const high = engine.setPlayerPaddle(9999, -999);
    expect(high.along).toBe(TABLE_LENGTH / 2 - PADDLE_RADIUS - 4);
    expect(high.across).toBe(PADDLE_RADIUS + 6);
  });

  it('moves the paddle with keyboard direction at a fixed speed and stops at the boundary', () => {
    const engine = makeEngine();
    engine.setPlayerPaddle(PLAYER_HOME_ALONG, TABLE_WIDTH / 2);
    engine.movePlayer(1, 0, 100);
    expect(engine.playerPaddle.along).toBeCloseTo(PLAYER_HOME_ALONG + 115, 5);
    for (let i = 0; i < 20; i += 1) engine.movePlayer(1, 0, 100);
    expect(engine.playerPaddle.along).toBe(TABLE_LENGTH / 2 - PADDLE_RADIUS - 4);
  });

  it('ignores control once the match is over', () => {
    const engine = makeEngine({ winningScore: 1 });
    startPlaying(engine);
    placePuck(engine, TABLE_LENGTH - PUCK_RADIUS - 1, TABLE_WIDTH / 2, 800, 0);
    advance(engine, 64);
    expect(engine.status).toBe('gameover');
    const before = { ...engine.playerPaddle };
    engine.setPlayerPaddle(200, 200);
    engine.movePlayer(1, 1, 100);
    expect(engine.playerPaddle).toEqual(before);
  });
});

describe('puck physics', () => {
  it('bounces off the side rails', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, TABLE_LENGTH * 0.5, PUCK_RADIUS + 1, 0, -400);
    const events = advance(engine, 32);
    expect(engine.puck.across).toBeGreaterThanOrEqual(PUCK_RADIUS);
    expect(engine.puck.vAcross).toBeGreaterThan(0);
    expect(events.some((event) => event.type === 'wall-bounce' && event.axis === 'side')).toBe(
      true,
    );
  });

  it('bounces off the end wall outside the goal mouth without scoring', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, PUCK_RADIUS + 2, 60, -400, 0);
    const events = advance(engine, 48);
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.puck.along).toBeGreaterThanOrEqual(PUCK_RADIUS);
    expect(engine.puck.vAlong).toBeGreaterThan(0);
    expect(events.some((event) => event.type === 'wall-bounce' && event.axis === 'end')).toBe(true);
  });

  it('returns the puck away from the player paddle with at least the minimum hit speed', () => {
    const engine = makeEngine();
    engine.setPlayerPaddle(300, TABLE_WIDTH / 2);
    advance(engine, SERVE_COUNTDOWN_MS + 32);
    engine.drainEvents();
    placePuck(engine, 365, TABLE_WIDTH / 2, -400, 0);
    const events = advance(engine, 16);
    expect(engine.puck.vAlong).toBeGreaterThan(0);
    expect(engine.puckSpeed).toBeGreaterThanOrEqual(MIN_HIT_SPEED);
    const hit = events.find((event) => event.type === 'paddle-hit');
    expect(hit).toBeDefined();
    expect(hit && hit.type === 'paddle-hit' ? hit.side : null).toBe('player');
  });

  it('transfers paddle speed into the puck', () => {
    const stationary = makeEngine();
    stationary.setPlayerPaddle(250, TABLE_WIDTH / 2);
    advance(stationary, SERVE_COUNTDOWN_MS + 32);
    stationary.drainEvents();
    placePuck(stationary, 250 + PADDLE_RADIUS + PUCK_RADIUS - 2, TABLE_WIDTH / 2, -120, 0);
    advance(stationary, 16);
    const stationarySpeed = stationary.puckSpeed;

    const moving = makeEngine();
    moving.setPlayerPaddle(250, TABLE_WIDTH / 2);
    advance(moving, SERVE_COUNTDOWN_MS + 32);
    moving.drainEvents();
    // Teleport the paddle forward in one frame: the engine clamps the derived velocity,
    // and that momentum is transferred to the puck on contact.
    moving.setPlayerPaddle(330, TABLE_WIDTH / 2);
    placePuck(moving, 330 + PADDLE_RADIUS + PUCK_RADIUS - 2, TABLE_WIDTH / 2, -120, 0);
    advance(moving, 16);
    expect(moving.puck.vAlong).toBeGreaterThan(0);
    expect(moving.puckSpeed).toBeGreaterThan(stationarySpeed + 200);
    expect(moving.puckSpeed).toBeLessThanOrEqual(MAX_PUCK_SPEED + 1e-6);
  });

  it('does not tunnel through a paddle at high speed', () => {
    const engine = makeEngine({ difficulty: 'easy' });
    engine.setPlayerPaddle(400, TABLE_WIDTH / 2);
    advance(engine, SERVE_COUNTDOWN_MS + 32);
    engine.drainEvents();
    placePuck(engine, 820, TABLE_WIDTH / 2, -1500, 0);
    const events = advance(engine, 500);
    const hits = events.filter((event) => event.type === 'paddle-hit');
    expect(hits.length).toBeGreaterThan(0);
    expect(engine.puck.vAlong).toBeGreaterThan(0);
  });

  it('caps the puck speed', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, TABLE_LENGTH / 2, TABLE_WIDTH / 2, MAX_PUCK_SPEED * 5, 0);
    advance(engine, 16);
    expect(engine.puckSpeed).toBeLessThanOrEqual(MAX_PUCK_SPEED + 1e-6);
  });

  it('never leaves the table or produces non-finite values during a long simulation', () => {
    const engine = startPlaying(makeEngine({ difficulty: 'hard' }));
    for (let frame = 0; frame < 1800; frame += 1) {
      const phase = frame / 60;
      engine.setPlayerPaddle(
        TABLE_LENGTH * 0.3 + Math.sin(phase) * 150,
        TABLE_WIDTH / 2 + Math.cos(phase * 1.7) * 180,
      );
      engine.update(16);
      engine.drainEvents();
      const { puck } = engine;
      expect(Number.isFinite(puck.along)).toBe(true);
      expect(Number.isFinite(puck.across)).toBe(true);
      expect(Number.isFinite(puck.vAlong)).toBe(true);
      expect(puck.across).toBeGreaterThanOrEqual(PUCK_RADIUS - 1e-6);
      expect(puck.across).toBeLessThanOrEqual(TABLE_WIDTH - PUCK_RADIUS + 1e-6);
      expect(puck.along).toBeGreaterThanOrEqual(-PUCK_RADIUS * 0.7);
      expect(puck.along).toBeLessThanOrEqual(TABLE_LENGTH + PUCK_RADIUS * 0.7);
      expect(['serve', 'playing', 'goal', 'gameover']).toContain(engine.status);
    }
  });
});

describe('goals, serving and match end', () => {
  it('awards the AI a point when the puck crosses the player goal line', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, PUCK_RADIUS + 2, TABLE_WIDTH / 2, -500, 0);
    const events = advance(engine, 64);
    expect(engine.score).toEqual({ player: 0, ai: 1 });
    expect(engine.status).toBe('goal');
    expect(engine.goalTimerMs).toBeGreaterThan(0);
    const score = events.find((event) => event.type === 'score');
    expect(score && score.type === 'score' ? score.scorer : null).toBe('ai');
    expect(engine.puck.along).toBeLessThan(0);
  });

  it('awards the player a point at the AI goal, then serves from the AI half', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, TABLE_LENGTH - PUCK_RADIUS - 2, TABLE_WIDTH / 2, 500, 0);
    advance(engine, 80);
    expect(engine.score).toEqual({ player: 1, ai: 0 });
    expect(engine.status).toBe('goal');

    advance(engine, GOAL_PAUSE_MS + 16);
    expect(engine.status).toBe('serve');
    expect(engine.serveDirection).toBe(-1);
    expect(engine.puck.along).toBeCloseTo(TABLE_LENGTH * 0.68, 5);
    expect(engine.serveTimerMs).toBeGreaterThan(0);
  });

  it('restarts play after a goal and alternates the serving side', () => {
    const engine = startPlaying(makeEngine());
    placePuck(engine, PUCK_RADIUS + 2, TABLE_WIDTH / 2, -500, 0);
    advance(engine, 64);
    advance(engine, GOAL_PAUSE_MS + 16);
    expect(engine.status).toBe('serve');
    expect(engine.serveDirection).toBe(1);
    advance(engine, SERVE_COUNTDOWN_MS + 32);
    expect(engine.status).toBe('playing');
    expect(engine.puck.vAlong).toBeGreaterThan(0);
  });

  it('plays a complete match when the player leaves the goal open', () => {
    let state = 20260716;
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
    const engine = new AirHockeyEngine({ difficulty: 'hard', winningScore: 2, random });
    engine.setPlayerPaddle(66, 62);
    advance(engine, 60000);
    expect(engine.status).toBe('gameover');
    expect(engine.winner).toBe('ai');
    expect(engine.score.ai).toBeGreaterThanOrEqual(2);
    expect(engine.score.ai).toBeGreaterThan(engine.score.player);
  });

  it('re-serves a puck that is left motionless', () => {
    const engine = startPlaying(makeEngine({ difficulty: 'easy' }));
    placePuck(engine, 700, TABLE_WIDTH / 2, 0, 0);
    advance(engine, PUCK_IDLE_RESET_MS - 200);
    expect(engine.status).toBe('playing');
    advance(engine, 400);
    expect(engine.status).toBe('serve');
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.serveDirection).toBe(-1);
  });

  it('re-serves a puck stranded deep in the AI half', () => {
    const engine = startPlaying(makeEngine({ difficulty: 'easy' }));
    placePuck(engine, TABLE_LENGTH - 20, TABLE_WIDTH / 2, 0, 0);
    advance(engine, PUCK_IDLE_RESET_MS + 400);
    expect(engine.score).toEqual({ player: 0, ai: 0 });
    expect(engine.status).toBe('serve');
  });

  it('ends the match as soon as a side reaches the winning score', () => {
    const engine = makeEngine({ winningScore: 2 });
    startPlaying(engine);
    engine.score = { player: 1, ai: 0 };
    placePuck(engine, TABLE_LENGTH - PUCK_RADIUS - 2, TABLE_WIDTH / 2, 700, 0);
    const events = advance(engine, 64);
    expect(engine.status).toBe('gameover');
    expect(engine.winner).toBe('player');
    expect(engine.score).toEqual({ player: 2, ai: 0 });
    const over = events.find((event) => event.type === 'game-over');
    expect(over && over.type === 'game-over' ? over.winner : null).toBe('player');
    // Physics is frozen after the match.
    advance(engine, 200);
    expect(engine.score).toEqual({ player: 2, ai: 0 });
  });
});

describe('AI paddle', () => {
  it('keeps difficulty profiles ordered by reaction and speed', () => {
    expect(AI_CONFIGS.easy.reactionMs).toBeGreaterThan(AI_CONFIGS.normal.reactionMs);
    expect(AI_CONFIGS.normal.reactionMs).toBeGreaterThan(AI_CONFIGS.hard.reactionMs);
    expect(AI_CONFIGS.easy.maxSpeed).toBeLessThan(AI_CONFIGS.normal.maxSpeed);
    expect(AI_CONFIGS.normal.maxSpeed).toBeLessThan(AI_CONFIGS.hard.maxSpeed);
    expect(AI_CONFIGS.easy.prediction).toBe(false);
    expect(AI_CONFIGS.hard.prediction).toBe(true);
  });

  it('reacts faster on hard than on easy', () => {
    const easy = new AirHockeyEngine({ random: () => 0.5, difficulty: 'easy' });
    const hard = new AirHockeyEngine({ random: () => 0.5, difficulty: 'hard' });
    startPlaying(easy);
    startPlaying(hard);
    placePuck(easy, 600, 470, 400, 0);
    placePuck(hard, 600, 470, 400, 0);
    advance(easy, 400);
    advance(hard, 400);
    expect(hard.aiPaddle.across).toBeGreaterThan(easy.aiPaddle.across + 40);
    expect(Number.isFinite(hard.aiPaddle.along)).toBe(true);
  });

  it('mirrors side-wall bounces when predicting the intercept point', () => {
    const predicted = predictAcrossAt(
      { along: 500, across: 500, vAlong: 300, vAcross: 900, radius: PUCK_RADIUS },
      900,
      TABLE_WIDTH,
    );
    expect(predicted).toBeGreaterThanOrEqual(PUCK_RADIUS);
    expect(predicted).toBeLessThanOrEqual(TABLE_WIDTH - PUCK_RADIUS);
  });

  it('does not stall against a stationary puck in its own half', () => {
    const engine = startPlaying(makeEngine({ difficulty: 'hard' }));
    placePuck(engine, 700, TABLE_WIDTH / 2, 0, 0);
    advance(engine, 2000);
    expect(engine.puckSpeed).toBeGreaterThan(120);
  });

  it('stays inside its own half and inside the rails', () => {
    const engine = startPlaying(makeEngine({ difficulty: 'hard' }));
    for (let frame = 0; frame < 600; frame += 1) {
      engine.setPlayerPaddle(
        TABLE_LENGTH * 0.4 + Math.sin(frame / 20) * 100,
        TABLE_WIDTH / 2 + Math.cos(frame / 13) * 200,
      );
      engine.update(16);
      engine.drainEvents();
      expect(engine.aiPaddle.along).toBeGreaterThan(TABLE_LENGTH / 2);
      expect(engine.aiPaddle.along).toBeLessThanOrEqual(TABLE_LENGTH - PADDLE_RADIUS);
      expect(engine.aiPaddle.across).toBeGreaterThanOrEqual(PADDLE_RADIUS);
      expect(engine.aiPaddle.across).toBeLessThanOrEqual(TABLE_WIDTH - PADDLE_RADIUS);
    }
  });
});
