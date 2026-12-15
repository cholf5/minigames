/**
 * Pure rules for Table Tennis (乒乓球).
 *
 * The court is orientation-agnostic: `along` runs between the two paddles (0 = player goal,
 * COURT_LENGTH = AI goal) and `across` runs along the paddles (0 .. COURT_WIDTH). The canvas
 * renderer maps these logical coordinates onto either a horizontal or a vertical court, so
 * all gameplay logic lives in one coordinate system and stays fully unit-testable in Node.
 */

import { AiController } from './ai';

export const COURT_LENGTH = 1000;
export const COURT_WIDTH = 600;

/** Distance from each goal line to the centre of the paddle on that side. */
export const PADDLE_INSET = 80;
export const PLAYER_PADDLE_ALONG = PADDLE_INSET;
export const AI_PADDLE_ALONG = COURT_LENGTH - PADDLE_INSET;
export const PADDLE_THICKNESS = 18;
export const PADDLE_LENGTH = 140;
export const PADDLE_HALF_LENGTH = PADDLE_LENGTH / 2;

export const BALL_RADIUS = 12;
/** Speed of the serve, in logical units per second. */
export const BASE_BALL_SPEED = 520;
/** Speed gained by the ball after every successful paddle hit. */
export const SPEED_PER_HIT = 42;
export const MAX_BALL_SPEED = 1040;
/** Maximum deflection angle away from the paddle normal (55°). */
export const MAX_BOUNCE_ANGLE = (55 * Math.PI) / 180;
/** Random serve angle range around the straight-ahead direction. */
export const SERVE_ANGLE_RANGE = (16 * Math.PI) / 180;
/** Player paddle travel speed in logical units per second. */
export const PLAYER_PADDLE_SPEED = 900;
/** Pre-serve countdown duration in milliseconds. */
export const SERVE_COUNTDOWN_MS = 1500;
export const DEFAULT_WINNING_SCORE = 7;
/** Largest delta accepted by one `update` call, in milliseconds. */
export const MAX_UPDATE_MS = 100;
/** Physics sub-step; caps ball travel per step well below the ball radius to prevent tunnelling. */
export const SUBSTEP_MS = 4;

export type Difficulty = 'easy' | 'normal' | 'hard';
export type PlayerSide = 'player' | 'ai';
export type GameStatus = 'serve' | 'playing' | 'gameover';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '反应较慢、移动慢，预判误差大' },
  { id: 'normal', label: '普通', hint: '预判来球路线，速度适中' },
  { id: 'hard', label: '困难', hint: '反应迅速、预判精准，移动很快' },
];

export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface Ball {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  radius: number;
}

export type GameEvent =
  | {
      type: 'paddle-hit';
      side: PlayerSide;
      along: number;
      across: number;
      speed: number;
      rally: number;
    }
  | { type: 'wall-bounce'; along: number; across: number }
  | {
      type: 'score';
      scorer: PlayerSide;
      score: { player: number; ai: number };
      rally: number;
      matchLongestRally: number;
      across: number;
    }
  | { type: 'serve-launch'; direction: 1 | -1 }
  | {
      type: 'game-over';
      winner: PlayerSide;
      score: { player: number; ai: number };
      matchLongestRally: number;
    };

export interface EngineOptions {
  difficulty?: Difficulty;
  winningScore?: number;
  /** Injectable random source in [0, 1); defaults to Math.random. */
  random?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampAcross(across: number): number {
  return clamp(across, PADDLE_HALF_LENGTH, COURT_WIDTH - PADDLE_HALF_LENGTH);
}

const PLAYER_FACE = PLAYER_PADDLE_ALONG + PADDLE_THICKNESS / 2;
const AI_FACE = AI_PADDLE_ALONG - PADDLE_THICKNESS / 2;
/** Collision plane for a ball centre approaching the AI paddle. */
const AI_INTERCEPT_ALONG = AI_FACE - BALL_RADIUS;

export class TableTennisEngine {
  readonly winningScore: number;
  difficulty: Difficulty;
  status: GameStatus = 'serve';
  winner: PlayerSide | null = null;
  score: { player: number; ai: number } = { player: 0, ai: 0 };
  playerAcross = COURT_WIDTH / 2;
  aiAcross = COURT_WIDTH / 2;
  ball: Ball = {
    along: COURT_LENGTH / 2,
    across: COURT_WIDTH / 2,
    vAlong: 0,
    vAcross: 0,
    radius: BALL_RADIUS,
  };
  /** Paddle hits in the current point (the rally length). */
  rally = 0;
  /** Longest completed or ongoing rally of the current match. */
  matchLongestRally = 0;
  /** Milliseconds left before the next serve launches. */
  serveTimerMs = SERVE_COUNTDOWN_MS;
  serveDirection: 1 | -1 = 1;

  private readonly random: () => number;
  private readonly ai: AiController;
  private events: GameEvent[] = [];

  constructor(options: EngineOptions = {}) {
    this.random = options.random ?? Math.random;
    this.difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
    const target = options.winningScore ?? DEFAULT_WINNING_SCORE;
    this.winningScore =
      Number.isFinite(target) && target >= 1 ? Math.floor(target) : DEFAULT_WINNING_SCORE;
    this.ai = new AiController(this.difficulty, this.random, COURT_WIDTH);
    this.reset();
  }

  /** Current ball speed in logical units per second. */
  get ballSpeed(): number {
    return Math.hypot(this.ball.vAlong, this.ball.vAcross);
  }

  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
    this.ai.setDifficulty(difficulty);
  }

  /** Returns and clears queued gameplay events (for particles, score flashes and audio hooks). */
  drainEvents(): GameEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Starts a fresh match, keeping difficulty and winning score. */
  reset(): void {
    this.status = 'serve';
    this.winner = null;
    this.score = { player: 0, ai: 0 };
    this.playerAcross = COURT_WIDTH / 2;
    this.aiAcross = COURT_WIDTH / 2;
    this.ball.along = COURT_LENGTH / 2;
    this.ball.across = COURT_WIDTH / 2;
    this.ball.vAlong = 0;
    this.ball.vAcross = 0;
    this.ball.radius = BALL_RADIUS;
    this.rally = 0;
    this.matchLongestRally = 0;
    this.serveTimerMs = SERVE_COUNTDOWN_MS;
    this.serveDirection = this.random() < 0.5 ? -1 : 1;
    this.ai.reset(COURT_WIDTH / 2);
    this.events = [];
  }

  /** Moves the player's paddle along the across axis; `direction` is -1, 0 or +1. */
  movePlayer(direction: -1 | 0 | 1, dtMs: number): void {
    if (this.status === 'gameover' || direction === 0) return;
    const dt = clamp(dtMs, 0, MAX_UPDATE_MS) / 1000;
    this.playerAcross = clampAcross(this.playerAcross + direction * PLAYER_PADDLE_SPEED * dt);
  }

  /** Directly positions the player's paddle (pointer / touch control). */
  setPlayerAcross(across: number): void {
    if (!Number.isFinite(across)) return;
    if (this.status === 'gameover') return;
    this.playerAcross = clampAcross(across);
  }

  /**
   * Advances the simulation by `dtMs` milliseconds. Large deltas are clamped and split into
   * small sub-steps so the fast ball can never tunnel through a paddle or wall.
   */
  update(dtMs: number): void {
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    let remaining = Math.min(dtMs, MAX_UPDATE_MS);
    while (remaining > 0) {
      const step = Math.min(remaining, SUBSTEP_MS);
      this.step(step);
      remaining -= step;
    }
  }

  private step(dtMs: number): void {
    if (this.status === 'gameover') return;
    const dt = dtMs / 1000;

    if (this.status === 'serve') {
      this.serveTimerMs -= dtMs;
      this.aiAcross = this.ai.update(dtMs, this.aiInput(true));
      if (this.serveTimerMs <= 0) {
        this.serveTimerMs = 0;
        this.launchServe();
      }
      return;
    }

    const prevAlong = this.ball.along;
    this.ball.along += this.ball.vAlong * dt;
    this.ball.across += this.ball.vAcross * dt;

    this.handleWalls();
    this.handlePaddles(prevAlong);
    this.aiAcross = this.ai.update(dtMs, this.aiInput(false));

    if (this.ball.along < 0) {
      this.awardPoint('ai');
    } else if (this.ball.along > COURT_LENGTH) {
      this.awardPoint('player');
    }
  }

  private launchServe(): void {
    const speed = BASE_BALL_SPEED;
    const angle = (this.random() * 2 - 1) * SERVE_ANGLE_RANGE;
    this.ball.along = COURT_LENGTH / 2;
    this.ball.across = COURT_WIDTH / 2;
    this.ball.vAlong = this.serveDirection * speed * Math.cos(angle);
    this.ball.vAcross = speed * Math.sin(angle);
    this.status = 'playing';
    this.events.push({ type: 'serve-launch', direction: this.serveDirection });
  }

  private handleWalls(): void {
    const radius = this.ball.radius;
    if (this.ball.across - radius < 0) {
      this.ball.across = radius;
      this.ball.vAcross = Math.abs(this.ball.vAcross);
      this.events.push({
        type: 'wall-bounce',
        along: this.ball.along,
        across: this.ball.across,
      });
    } else if (this.ball.across + radius > COURT_WIDTH) {
      this.ball.across = COURT_WIDTH - radius;
      this.ball.vAcross = -Math.abs(this.ball.vAcross);
      this.events.push({
        type: 'wall-bounce',
        along: this.ball.along,
        across: this.ball.across,
      });
    }
  }

  private handlePaddles(prevAlong: number): void {
    const ball = this.ball;
    const radius = ball.radius;
    const reach = PADDLE_HALF_LENGTH + radius;

    if (ball.vAlong < 0) {
      const crossed =
        prevAlong - radius >= PLAYER_FACE - 1e-6 && ball.along - radius <= PLAYER_FACE;
      if (crossed && Math.abs(ball.across - this.playerAcross) <= reach) {
        ball.along = PLAYER_FACE + radius;
        this.bounceOffPaddle('player', this.playerAcross);
      }
    } else if (ball.vAlong > 0) {
      const crossed = prevAlong + radius <= AI_FACE + 1e-6 && ball.along + radius >= AI_FACE;
      if (crossed && Math.abs(ball.across - this.aiAcross) <= reach) {
        ball.along = AI_FACE - radius;
        this.bounceOffPaddle('ai', this.aiAcross);
      }
    }
  }

  private bounceOffPaddle(side: PlayerSide, paddleAcross: number): void {
    const ball = this.ball;
    const offset = clamp((ball.across - paddleAcross) / PADDLE_HALF_LENGTH, -1, 1);
    this.rally += 1;
    this.matchLongestRally = Math.max(this.matchLongestRally, this.rally);
    const speed = Math.min(BASE_BALL_SPEED + this.rally * SPEED_PER_HIT, MAX_BALL_SPEED);
    const angle = offset * MAX_BOUNCE_ANGLE;
    const direction = side === 'player' ? 1 : -1;
    ball.vAlong = direction * speed * Math.cos(angle);
    ball.vAcross = speed * Math.sin(angle);
    this.events.push({
      type: 'paddle-hit',
      side,
      along: ball.along,
      across: ball.across,
      speed,
      rally: this.rally,
    });
  }

  private awardPoint(scorer: PlayerSide): void {
    const rally = this.rally;
    this.matchLongestRally = Math.max(this.matchLongestRally, rally);
    const exitAcross = clamp(this.ball.across, 0, COURT_WIDTH);
    this.score[scorer] += 1;
    this.events.push({
      type: 'score',
      scorer,
      score: { ...this.score },
      rally,
      matchLongestRally: this.matchLongestRally,
      across: exitAcross,
    });

    this.ball.along = COURT_LENGTH / 2;
    this.ball.across = COURT_WIDTH / 2;
    this.ball.vAlong = 0;
    this.ball.vAcross = 0;

    if (this.score[scorer] >= this.winningScore) {
      this.status = 'gameover';
      this.winner = scorer;
      this.serveTimerMs = 0;
      this.events.push({
        type: 'game-over',
        winner: scorer,
        score: { ...this.score },
        matchLongestRally: this.matchLongestRally,
      });
      return;
    }

    this.status = 'serve';
    this.serveTimerMs = SERVE_COUNTDOWN_MS;
    // Serve toward the side that just conceded the point.
    this.serveDirection = scorer === 'player' ? 1 : -1;
    this.rally = 0;
    this.ai.reset(COURT_WIDTH / 2);
  }

  private aiInput(serving: boolean): {
    paddleAcross: number;
    interceptAlong: number;
    paddleHalfLength: number;
    courtWidth: number;
    ball: Ball;
    serving: boolean;
  } {
    return {
      paddleAcross: this.aiAcross,
      interceptAlong: AI_INTERCEPT_ALONG,
      paddleHalfLength: PADDLE_HALF_LENGTH,
      courtWidth: COURT_WIDTH,
      ball: this.ball,
      serving,
    };
  }
}
