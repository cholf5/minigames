/**
 * Pure rules for Air Hockey (桌上冰球).
 *
 * The table is described in an orientation-agnostic coordinate system: `along` runs from the
 * player's goal line (0) to the AI's goal line (TABLE_LENGTH), and `across` runs between the
 * side rails (0 .. TABLE_WIDTH). The Phaser scene maps this space onto a vertical or
 * horizontal table, so the same rules power every screen orientation.
 *
 * Everything here is DOM/Phaser-free and unit-testable in Node.
 */

import { AiController, type Difficulty } from './ai';

export { AI_CONFIGS, type Difficulty } from './ai';

export const TABLE_LENGTH = 1040;
export const TABLE_WIDTH = 620;

export const PUCK_RADIUS = 21;
export const PADDLE_RADIUS = 56;
/** Width of each goal mouth (measured along the across axis). */
export const GOAL_WIDTH = 224;

/** Distance from each goal line to the resting centre of that side's paddle. */
export const PLAYER_HOME_ALONG = 150;
export const AI_HOME_ALONG = TABLE_LENGTH - PLAYER_HOME_ALONG;

/** The puck leaves a paddle at no less than this speed (logical units/second). */
export const MIN_HIT_SPEED = 250;
export const MAX_PUCK_SPEED = 1600;
export const BASE_SERVE_SPEED = 560;
/** Serve angle range around the straight-ahead direction. */
export const SERVE_ANGLE_RANGE = (11 * Math.PI) / 180;

export const PLAYER_PADDLE_SPEED = 1150;
/** Player paddle velocity is capped so a fast pointer flick cannot add absurd energy. */
export const MAX_PLAYER_PADDLE_SPEED = 1900;

export const WALL_RESTITUTION = 0.94;
export const PADDLE_RESTITUTION = 0.9;
/** Fraction of the paddle's tangential velocity transferred to the puck. */
const PADDLE_TANGENT_TRANSFER = 0.22;
/** Air-hockey tables are almost frictionless; a tiny drag keeps the puck from running forever. */
const PUCK_DRAG = 0.18;

export const DEFAULT_WINNING_SCORE = 7;
export const SERVE_COUNTDOWN_MS = 1800;
export const GOAL_PAUSE_MS = 1000;
/** A puck below this speed is considered stationary, in logical units/second. */
export const PUCK_IDLE_SPEED = 40;
/** A puck left stationary for this long is re-served from the side where it stopped. */
export const PUCK_IDLE_RESET_MS = 4000;
/** Largest delta accepted by one `update` call, in milliseconds. */
export const MAX_UPDATE_MS = 100;
/** Physics sub-step; keeps puck travel per step well below its radius to prevent tunnelling. */
export const SUBSTEP_MS = 4;
/** Frame delta clamp for the render loop, in seconds. */
export const MAX_FRAME_DT = 0.05;

const EDGE_MARGIN = 6;
const PADDLE_EDGE_GAP = 10;
const PLAYER_MIN_ALONG = PADDLE_RADIUS + PADDLE_EDGE_GAP;
const PLAYER_MAX_ALONG = TABLE_LENGTH / 2 - PADDLE_RADIUS - 4;
const PADDLE_MIN_ACROSS = PADDLE_RADIUS + EDGE_MARGIN;
const PADDLE_MAX_ACROSS = TABLE_WIDTH - PADDLE_RADIUS - EDGE_MARGIN;

export type PlayerSide = 'player' | 'ai';
export type GameStatus = 'serve' | 'playing' | 'goal' | 'gameover';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '反应慢、移动慢，预判误差大' },
  { id: 'normal', label: '普通', hint: '会预判来球路线，速度适中' },
  { id: 'hard', label: '困难', hint: '反应迅速、预判精准，主动抢攻' },
];

export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface Puck {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  radius: number;
}

export interface Paddle {
  along: number;
  across: number;
}

export type GameEvent =
  | {
      type: 'paddle-hit';
      side: PlayerSide;
      along: number;
      across: number;
      speed: number;
    }
  | {
      type: 'wall-bounce';
      along: number;
      across: number;
      axis: 'side' | 'end';
    }
  | {
      type: 'score';
      scorer: PlayerSide;
      score: { player: number; ai: number };
      along: number;
      across: number;
    }
  | { type: 'serve-launch'; direction: 1 | -1 }
  | {
      type: 'game-over';
      winner: PlayerSide;
      score: { player: number; ai: number };
    };

export interface EngineOptions {
  difficulty?: Difficulty;
  /** Points needed to win. Defaults to 7. */
  winningScore?: number;
  /** Injectable random source in [0, 1); defaults to Math.random. */
  random?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampPaddleAcross(value: number): number {
  return clamp(value, PADDLE_MIN_ACROSS, PADDLE_MAX_ACROSS);
}

const AI_GEOMETRY = {
  tableLength: TABLE_LENGTH,
  tableWidth: TABLE_WIDTH,
  paddleRadius: PADDLE_RADIUS,
};

/**
 * Pure Air Hockey match: puck physics with sub-stepped circle collisions, walls, goals,
 * serve countdowns, scoring and the computer opponent.
 */
export class AirHockeyEngine {
  readonly winningScore: number;
  difficulty: Difficulty;
  status: GameStatus = 'serve';
  winner: PlayerSide | null = null;
  score: { player: number; ai: number } = { player: 0, ai: 0 };
  playerPaddle: Paddle = { along: PLAYER_HOME_ALONG, across: TABLE_WIDTH / 2 };
  aiPaddle: Paddle = { along: AI_HOME_ALONG, across: TABLE_WIDTH / 2 };
  puck: Puck = {
    along: TABLE_LENGTH / 2,
    across: TABLE_WIDTH / 2,
    vAlong: 0,
    vAcross: 0,
    radius: PUCK_RADIUS,
  };
  /** Milliseconds left before the next serve launches. */
  serveTimerMs = SERVE_COUNTDOWN_MS;
  /** Milliseconds left of the post-goal pause. */
  goalTimerMs = 0;
  serveDirection: 1 | -1 = 1;

  private readonly random: () => number;
  private readonly ai: AiController;
  private events: GameEvent[] = [];
  private previousPlayer: Paddle = { ...this.playerPaddle };
  private pendingServeDirection: 1 | -1 = 1;
  private idleMs = 0;

  constructor(options: EngineOptions = {}) {
    this.random = options.random ?? Math.random;
    this.difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
    const target = options.winningScore ?? DEFAULT_WINNING_SCORE;
    this.winningScore =
      Number.isFinite(target) && target >= 1 ? Math.floor(target) : DEFAULT_WINNING_SCORE;
    this.ai = new AiController(this.difficulty, this.random, AI_GEOMETRY);
    this.reset();
  }

  /** Current puck speed in logical units per second. */
  get puckSpeed(): number {
    return Math.hypot(this.puck.vAlong, this.puck.vAcross);
  }

  /** Returns and clears queued gameplay events (particles, flashes and audio hooks). */
  drainEvents(): GameEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
    this.ai.setDifficulty(difficulty);
  }

  /** Starts a fresh match, keeping difficulty and winning score. */
  reset(): void {
    this.status = 'serve';
    this.winner = null;
    this.score = { player: 0, ai: 0 };
    this.playerPaddle = { along: PLAYER_HOME_ALONG, across: TABLE_WIDTH / 2 };
    this.aiPaddle = { along: AI_HOME_ALONG, across: TABLE_WIDTH / 2 };
    this.events = [];
    this.ai.reset();
    this.previousPlayer = { ...this.playerPaddle };
    const direction: 1 | -1 = this.random() < 0.5 ? -1 : 1;
    this.startServe(direction);
  }

  /** Directly positions the player's paddle (pointer / touch). Clamped to the player's half. */
  setPlayerPaddle(along: number, across: number): Paddle {
    if (this.status === 'gameover') return { ...this.playerPaddle };
    this.playerPaddle.along = clamp(along, PLAYER_MIN_ALONG, PLAYER_MAX_ALONG);
    this.playerPaddle.across = clampPaddleAcross(across);
    return { ...this.playerPaddle };
  }

  /** Moves the player's paddle with a direction vector (keyboard). */
  movePlayer(dAlong: number, dAcross: number, dtMs: number): void {
    if (this.status === 'gameover') return;
    const length = Math.hypot(dAlong, dAcross);
    if (length < 1e-6 || !Number.isFinite(dtMs)) return;
    const dt = clamp(dtMs, 0, MAX_UPDATE_MS) / 1000;
    const step = PLAYER_PADDLE_SPEED * dt;
    this.setPlayerPaddle(
      this.playerPaddle.along + (dAlong / length) * step,
      this.playerPaddle.across + (dAcross / length) * step,
    );
  }

  /**
   * Advances the simulation by `dtMs` milliseconds. Large deltas are clamped and split into
   * 4 ms sub-steps so the fast puck can never tunnel through a paddle or the rails.
   */
  update(dtMs: number): void {
    if (!Number.isFinite(dtMs) || this.status === 'gameover') return;
    const total = Math.min(Math.max(dtMs, 0), MAX_UPDATE_MS);
    if (total <= 0) return;

    const seconds = total / 1000;
    const playerVelocity = {
      along: clamp(
        (this.playerPaddle.along - this.previousPlayer.along) / seconds,
        -MAX_PLAYER_PADDLE_SPEED,
        MAX_PLAYER_PADDLE_SPEED,
      ),
      across: clamp(
        (this.playerPaddle.across - this.previousPlayer.across) / seconds,
        -MAX_PLAYER_PADDLE_SPEED,
        MAX_PLAYER_PADDLE_SPEED,
      ),
    };

    let remaining = total;
    while (remaining > 0) {
      const step = Math.min(remaining, SUBSTEP_MS);
      this.step(step, playerVelocity);
      remaining -= step;
    }

    this.previousPlayer.along = this.playerPaddle.along;
    this.previousPlayer.across = this.playerPaddle.across;
  }

  private step(dtMs: number, playerVelocity: Paddle): void {
    if (this.status === 'gameover') return;
    const dt = dtMs / 1000;
    if (this.status === 'goal') {
      this.goalTimerMs -= dtMs;
      this.moveAi(dtMs, true);
      if (this.goalTimerMs <= 0) this.startServe(this.pendingServeDirection);
      return;
    }

    if (this.status === 'serve') {
      this.moveAi(dtMs, true);
      this.serveTimerMs -= dtMs;
      if (this.serveTimerMs <= 0) {
        this.serveTimerMs = 0;
        this.launchServe();
      }
      return;
    }

    // Playing.
    const previousAi = { ...this.aiPaddle };
    this.moveAi(dtMs, false);
    const aiVelocity = {
      along: (this.aiPaddle.along - previousAi.along) / dt,
      across: (this.aiPaddle.across - previousAi.across) / dt,
    };

    this.puck.along += this.puck.vAlong * dt;
    this.puck.across += this.puck.vAcross * dt;

    this.bounceOffWalls();
    if (this.checkGoal()) return;

    this.resolvePaddleCollision(this.playerPaddle, playerVelocity, 'player');
    this.resolvePaddleCollision(this.aiPaddle, aiVelocity, 'ai');
    this.applyDragAndClampSpeed(dt);

    // A puck that dies in a spot neither paddle can reach (e.g. deep in a goal-mouth corner)
    // is re-served from the half where it stopped, so a match can never stall forever.
    if (this.puckSpeed < PUCK_IDLE_SPEED) {
      this.idleMs += dtMs;
      if (this.idleMs >= PUCK_IDLE_RESET_MS) {
        const direction: 1 | -1 = this.puck.along > TABLE_LENGTH / 2 ? -1 : 1;
        this.startServe(direction);
      }
    } else {
      this.idleMs = 0;
    }
  }

  private moveAi(dtMs: number, serving: boolean): void {
    this.aiPaddle = this.ai.update(dtMs, {
      ball: this.puck,
      paddle: this.aiPaddle,
      serving,
    });
  }

  private startServe(direction: 1 | -1): void {
    this.status = 'serve';
    this.winner = null;
    this.serveDirection = direction;
    this.serveTimerMs = SERVE_COUNTDOWN_MS;
    this.goalTimerMs = 0;
    this.idleMs = 0;
    this.puck.along = direction === 1 ? TABLE_LENGTH * 0.32 : TABLE_LENGTH * 0.68;
    this.puck.across = TABLE_WIDTH / 2;
    this.puck.vAlong = 0;
    this.puck.vAcross = 0;
  }

  private launchServe(): void {
    const angle = (this.random() * 2 - 1) * SERVE_ANGLE_RANGE;
    const speed = BASE_SERVE_SPEED;
    this.puck.vAlong = this.serveDirection * speed * Math.cos(angle);
    this.puck.vAcross = speed * Math.sin(angle);
    this.status = 'playing';
    this.events.push({ type: 'serve-launch', direction: this.serveDirection });
  }

  private inGoalMouth(across: number): boolean {
    return Math.abs(across - TABLE_WIDTH / 2) <= GOAL_WIDTH / 2 - this.puck.radius * 0.35;
  }

  private bounceOffWalls(): void {
    const puck = this.puck;
    const radius = puck.radius;

    if (puck.across - radius < 0) {
      puck.across = radius;
      puck.vAcross = Math.abs(puck.vAcross) * WALL_RESTITUTION;
      this.pushWallEvent('side');
    } else if (puck.across + radius > TABLE_WIDTH) {
      puck.across = TABLE_WIDTH - radius;
      puck.vAcross = -Math.abs(puck.vAcross) * WALL_RESTITUTION;
      this.pushWallEvent('side');
    }

    if (puck.along - radius < 0 && !this.inGoalMouth(puck.across)) {
      puck.along = radius;
      puck.vAlong = Math.abs(puck.vAlong) * WALL_RESTITUTION;
      this.pushWallEvent('end');
    } else if (puck.along + radius > TABLE_LENGTH && !this.inGoalMouth(puck.across)) {
      puck.along = TABLE_LENGTH - radius;
      puck.vAlong = -Math.abs(puck.vAlong) * WALL_RESTITUTION;
      this.pushWallEvent('end');
    }
  }

  private pushWallEvent(axis: 'side' | 'end'): void {
    this.events.push({
      type: 'wall-bounce',
      along: this.puck.along,
      across: this.puck.across,
      axis,
    });
  }

  private checkGoal(): boolean {
    const puck = this.puck;
    if (puck.along <= 0) {
      this.awardGoal('ai');
      return true;
    }
    if (puck.along >= TABLE_LENGTH) {
      this.awardGoal('player');
      return true;
    }
    return false;
  }

  private awardGoal(scorer: PlayerSide): void {
    const puck = this.puck;
    this.score[scorer] += 1;
    puck.vAlong = 0;
    puck.vAcross = 0;
    puck.along = scorer === 'player' ? TABLE_LENGTH + puck.radius * 0.6 : -puck.radius * 0.6;
    puck.across = clamp(
      puck.across,
      TABLE_WIDTH / 2 - GOAL_WIDTH / 2,
      TABLE_WIDTH / 2 + GOAL_WIDTH / 2,
    );

    this.events.push({
      type: 'score',
      scorer,
      score: { ...this.score },
      along: puck.along,
      across: puck.across,
    });

    // The side that conceded serves next, toward the side that scored.
    this.pendingServeDirection = scorer === 'player' ? -1 : 1;

    if (this.score[scorer] >= this.winningScore) {
      this.status = 'gameover';
      this.winner = scorer;
      this.goalTimerMs = 0;
      this.events.push({ type: 'game-over', winner: scorer, score: { ...this.score } });
      return;
    }

    this.status = 'goal';
    this.goalTimerMs = GOAL_PAUSE_MS;
  }

  private resolvePaddleCollision(paddle: Paddle, paddleVelocity: Paddle, side: PlayerSide): void {
    const puck = this.puck;
    const dx = puck.along - paddle.along;
    const dy = puck.across - paddle.across;
    const distance = Math.hypot(dx, dy);
    const minDistance = puck.radius + PADDLE_RADIUS;
    if (distance >= minDistance) return;

    const nx = distance > 1e-6 ? dx / distance : side === 'player' ? 1 : -1;
    const ny = distance > 1e-6 ? dy / distance : 0;

    // Push the puck out along the contact normal so it never sits inside the paddle, then keep
    // it inside the rails so a squeeze between paddle and wall cannot punch through a wall.
    puck.along = paddle.along + nx * minDistance;
    puck.across = clamp(paddle.across + ny * minDistance, puck.radius, TABLE_WIDTH - puck.radius);
    if (!this.inGoalMouth(puck.across)) {
      puck.along = clamp(puck.along, puck.radius, TABLE_LENGTH - puck.radius);
    }

    const relativeAlong = puck.vAlong - paddleVelocity.along;
    const relativeAcross = puck.vAcross - paddleVelocity.across;
    const normalSpeed = relativeAlong * nx + relativeAcross * ny;

    if (normalSpeed < 0) {
      // Elastic response in the paddle's frame; a moving paddle adds energy.
      const impulse = -(1 + PADDLE_RESTITUTION) * normalSpeed;
      puck.vAlong += impulse * nx;
      puck.vAcross += impulse * ny;
    }

    // Blend a little of the paddle's tangential motion into the puck for spin-like angles.
    const tangentAlong = -ny;
    const tangentAcross = nx;
    const puckTangent = puck.vAlong * tangentAlong + puck.vAcross * tangentAcross;
    const paddleTangent =
      paddleVelocity.along * tangentAlong + paddleVelocity.across * tangentAcross;
    const targetTangent =
      puckTangent * (1 - PADDLE_TANGENT_TRANSFER) + paddleTangent * PADDLE_TANGENT_TRANSFER;
    const tangentDelta = targetTangent - puckTangent;
    puck.vAlong += tangentDelta * tangentAlong;
    puck.vAcross += tangentDelta * tangentAcross;

    // The puck must leave toward the opponent's half, never through the paddle.
    if (side === 'player' && puck.vAlong < 30) puck.vAlong = 30;
    if (side === 'ai' && puck.vAlong > -30) puck.vAlong = -30;

    let speed = Math.hypot(puck.vAlong, puck.vAcross);
    if (speed < MIN_HIT_SPEED) {
      puck.vAlong = nx * MIN_HIT_SPEED;
      puck.vAcross = ny * MIN_HIT_SPEED;
      if (side === 'player' && puck.vAlong < 30) puck.vAlong = 30;
      if (side === 'ai' && puck.vAlong > -30) puck.vAlong = -30;
      speed = Math.hypot(puck.vAlong, puck.vAcross);
    }
    if (speed > MAX_PUCK_SPEED) {
      const factor = MAX_PUCK_SPEED / speed;
      puck.vAlong *= factor;
      puck.vAcross *= factor;
      speed = MAX_PUCK_SPEED;
    }

    this.events.push({
      type: 'paddle-hit',
      side,
      along: puck.along,
      across: puck.across,
      speed,
    });
  }

  private applyDragAndClampSpeed(dt: number): void {
    const factor = Math.exp(-PUCK_DRAG * dt);
    this.puck.vAlong *= factor;
    this.puck.vAcross *= factor;
    const speed = Math.hypot(this.puck.vAlong, this.puck.vAcross);
    if (speed > MAX_PUCK_SPEED) {
      const scale = MAX_PUCK_SPEED / speed;
      this.puck.vAlong *= scale;
      this.puck.vAcross *= scale;
    }
  }
}
