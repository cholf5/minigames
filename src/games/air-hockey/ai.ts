/**
 * Computer paddle for Air Hockey.
 *
 * Pure logic: no DOM, no Phaser, no platform imports. The controller receives a snapshot of
 * the puck and its own paddle each frame and returns the next paddle centre. Randomness is
 * injected so tests (and the game) can stay deterministic.
 */

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface AiConfig {
  /** How often (ms) the AI refreshes its target; larger means slower reactions. */
  reactionMs: number;
  /** Maximum paddle travel speed in logical units per second. */
  maxSpeed: number;
  /** Maximum random aim error (logical units) applied to predictions and strikes. */
  errorRange: number;
  /** Whether the AI mirrors side-wall bounces when predicting the intercept point. */
  prediction: boolean;
  /** Chance (0..1) to chase and strike a puck that is not heading toward its goal. */
  aggression: number;
  /** Ignore target differences smaller than this (logical units). */
  deadZone: number;
}

export const AI_CONFIGS: Record<Difficulty, AiConfig> = {
  easy: {
    reactionMs: 340,
    maxSpeed: 560,
    errorRange: 92,
    prediction: false,
    aggression: 0.18,
    deadZone: 6,
  },
  normal: {
    reactionMs: 180,
    maxSpeed: 820,
    errorRange: 46,
    prediction: true,
    aggression: 0.5,
    deadZone: 4,
  },
  hard: {
    reactionMs: 80,
    maxSpeed: 1120,
    errorRange: 16,
    prediction: true,
    aggression: 0.85,
    deadZone: 2,
  },
};

export interface AiBall {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  radius: number;
}

export interface AiPaddle {
  along: number;
  across: number;
}

export interface AiGeometry {
  tableLength: number;
  tableWidth: number;
  paddleRadius: number;
}

export interface AiInput {
  ball: AiBall;
  paddle: AiPaddle;
  /** During the pre-serve countdown and goal pause the AI simply returns home. */
  serving: boolean;
}

/** Distance between the AI goal line and the defensive plane it guards. */
export const AI_DEFEND_DEPTH = 84;
/** The AI only chases a puck whose speed is below this value (logical units/second). */
export const AI_ATTACK_SPEED_LIMIT = 900;
const EDGE_MARGIN = 6;
/** Aim the strike target inside the puck so the paddle drives through it instead of stopping short. */
const STRIKE_REACH = 0.5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Predicts where the ball crosses `targetAlong` on the across axis, mirroring off the two
 * side walls as many times as needed. Returns the current across position when the ball is
 * not travelling toward the target.
 */
export function predictAcrossAt(ball: AiBall, targetAlong: number, tableWidth: number): number {
  if (Math.abs(ball.vAlong) < 1e-9) return ball.across;
  const time = (targetAlong - ball.along) / ball.vAlong;
  if (time <= 0) return ball.across;
  const raw = ball.across + ball.vAcross * time;
  const min = ball.radius;
  const max = tableWidth - ball.radius;
  const span = max - min;
  if (span <= 0) return tableWidth / 2;
  const period = span * 2;
  let relative = (raw - min) % period;
  if (relative < 0) relative += period;
  if (relative > span) relative = period - relative;
  return min + relative;
}

/** Stateful AI paddle controller. */
export class AiController {
  private config: AiConfig;
  private target: AiPaddle;
  private reactionTimer = 0;
  /** Aim error committed for the current incoming shot; resampled on each new approach. */
  private shotError: number | null = null;
  private readonly random: () => number;
  private readonly geometry: AiGeometry;

  constructor(difficulty: Difficulty, random: () => number, geometry: AiGeometry) {
    this.config = AI_CONFIGS[difficulty];
    this.random = random;
    this.geometry = geometry;
    this.target = this.homeTarget();
  }

  setDifficulty(difficulty: Difficulty): void {
    this.config = AI_CONFIGS[difficulty];
    this.reactionTimer = 0;
    this.shotError = null;
  }

  reset(): void {
    this.target = this.homeTarget();
    this.reactionTimer = 0;
    this.shotError = null;
  }

  /** Current target, exposed for debugging and tests. */
  getTarget(): AiPaddle {
    return { ...this.target };
  }

  /**
   * Advances the AI paddle by `dtMs` and returns its new centre. Only one target refresh
   * happens per `reactionMs`, so slower difficulties visibly lag behind the puck.
   */
  update(dtMs: number, input: AiInput): AiPaddle {
    const dt = Math.max(0, dtMs) / 1000;
    this.reactionTimer -= Math.max(0, dtMs);
    if (this.reactionTimer <= 0) {
      this.chooseTarget(input);
      this.reactionTimer = this.config.reactionMs;
    }

    const paddle = this.clampPaddle(input.paddle);
    const dx = this.target.along - paddle.along;
    const dy = this.target.across - paddle.across;
    const distance = Math.hypot(dx, dy);
    if (distance <= this.config.deadZone || distance < 1e-6) return paddle;
    const maxStep = this.config.maxSpeed * dt;
    if (maxStep <= 0) return paddle;
    if (maxStep >= distance) return { ...this.target };
    return {
      along: paddle.along + (dx / distance) * maxStep,
      across: paddle.across + (dy / distance) * maxStep,
    };
  }

  private chooseTarget(input: AiInput): void {
    const { ball, serving } = input;
    const geometry = this.geometry;
    if (serving) {
      this.target = this.homeTarget();
      this.shotError = null;
      return;
    }

    const movingTowardAi = ball.vAlong > 30;
    if (movingTowardAi) {
      if (this.shotError === null) {
        this.shotError = (this.random() * 2 - 1) * this.config.errorRange;
      }
    } else {
      this.shotError = null;
    }

    const speed = Math.hypot(ball.vAlong, ball.vAcross);
    const behindAlong = ball.along + (geometry.paddleRadius + ball.radius) * STRIKE_REACH;
    const canReachBehind = behindAlong <= this.maxAlong;
    const inAiHalf = ball.along > geometry.tableLength / 2;
    const canAttack =
      inAiHalf &&
      !movingTowardAi &&
      speed < AI_ATTACK_SPEED_LIMIT &&
      canReachBehind &&
      this.random() < this.config.aggression;

    if (canAttack) {
      const aim = (this.random() * 2 - 1) * this.config.errorRange * 0.45;
      this.target = this.clampPaddle({
        along: Math.min(behindAlong, this.maxAlong),
        across: ball.across + aim,
      });
      return;
    }

    if (inAiHalf || movingTowardAi) {
      const predicted =
        this.config.prediction && movingTowardAi
          ? predictAcrossAt(ball, this.defendAlong, geometry.tableWidth)
          : ball.across;
      this.target = this.clampPaddle({
        along: this.defendAlong,
        across: predicted + (this.shotError ?? 0),
      });
      return;
    }

    // The puck is on the far side and not coming back yet: hold a shadowing home position.
    this.target = this.clampPaddle({
      along: this.defendAlong,
      across: geometry.tableWidth / 2 + (ball.across - geometry.tableWidth / 2) * 0.28,
    });
  }

  private clampPaddle(point: AiPaddle): AiPaddle {
    return {
      along: clamp(point.along, this.minAlong, this.maxAlong),
      across: clamp(
        point.across,
        this.geometry.paddleRadius + EDGE_MARGIN,
        this.geometry.tableWidth - this.geometry.paddleRadius - EDGE_MARGIN,
      ),
    };
  }

  private homeTarget(): AiPaddle {
    return {
      along: this.defendAlong,
      across: this.geometry.tableWidth / 2,
    };
  }

  private get defendAlong(): number {
    return this.geometry.tableLength - this.geometry.paddleRadius - AI_DEFEND_DEPTH;
  }

  private get minAlong(): number {
    return this.geometry.tableLength / 2 + this.geometry.paddleRadius + 4;
  }

  private get maxAlong(): number {
    return this.geometry.tableLength - this.geometry.paddleRadius - 10;
  }
}
