import type { Difficulty } from './engine';

/** Tunable parameters for a computer-controlled paddle. */
export interface AiConfig {
  /** How often (ms) the AI refreshes its target; larger means slower reactions. */
  reactionMs: number;
  /** Maximum paddle travel speed in logical units per second. */
  maxSpeed: number;
  /** Maximum random aim error (logical units) added to each prediction. */
  errorRange: number;
  /** Whether the AI simulates wall bounces to predict the intercept point. */
  prediction: boolean;
  /** Ignore target differences smaller than this (logical units). */
  deadZone: number;
}

export const AI_CONFIGS: Record<Difficulty, AiConfig> = {
  easy: { reactionMs: 330, maxSpeed: 310, errorRange: 200, prediction: false, deadZone: 14 },
  normal: { reactionMs: 160, maxSpeed: 470, errorRange: 150, prediction: true, deadZone: 8 },
  hard: { reactionMs: 60, maxSpeed: 700, errorRange: 110, prediction: true, deadZone: 4 },
};

export interface AiBallState {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  radius: number;
}

export interface AiInput {
  /** Current paddle centre on the cross axis. */
  paddleAcross: number;
  /** Along-axis coordinate where the ball reaches the paddle's collision plane. */
  interceptAlong: number;
  /** Half of the paddle's across-axis length. */
  paddleHalfLength: number;
  courtWidth: number;
  ball: AiBallState;
  /** During the pre-serve countdown the AI simply returns to the middle. */
  serving: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Predicts where the ball will cross `targetAlong` on the across axis, mirroring off the
 * two side walls as many times as needed. Returns the current across position when the
 * ball is not travelling toward the target.
 */
export function predictAcrossAt(
  ball: AiBallState,
  targetAlong: number,
  courtWidth: number,
): number {
  if (Math.abs(ball.vAlong) < 1e-9) return ball.across;
  const time = (targetAlong - ball.along) / ball.vAlong;
  if (time <= 0) return ball.across;
  const raw = ball.across + ball.vAcross * time;
  const min = ball.radius;
  const max = courtWidth - ball.radius;
  const span = max - min;
  if (span <= 0) return courtWidth / 2;
  const period = span * 2;
  let rel = (raw - min) % period;
  if (rel < 0) rel += period;
  if (rel > span) rel = period - rel;
  return min + rel;
}

/** Stateful AI paddle controller. Randomness is injected so tests can stay deterministic. */
export class AiController {
  private config: AiConfig;
  private target: number;
  private reactionTimer = 0;
  /** Aim error committed for the current incoming shot; resampled on the next approach. */
  private shotError: number | null = null;
  private readonly random: () => number;

  constructor(difficulty: Difficulty, random: () => number, courtWidth = 600) {
    this.config = AI_CONFIGS[difficulty];
    this.random = random;
    this.target = courtWidth / 2;
  }

  setDifficulty(difficulty: Difficulty): void {
    this.config = AI_CONFIGS[difficulty];
    this.reactionTimer = 0;
    this.shotError = null;
  }

  reset(centreAcross: number): void {
    this.target = centreAcross;
    this.reactionTimer = 0;
    this.shotError = null;
  }

  getTarget(): number {
    return this.target;
  }

  /**
   * Advances the AI paddle by `dtMs` and returns its new across position.
   * The controller only refreshes its target every `reactionMs`, so slower difficulties
   * lag behind the ball while faster ones keep up with wide angles.
   */
  update(dtMs: number, input: AiInput): number {
    const dt = Math.max(0, dtMs) / 1000;
    const min = input.paddleHalfLength;
    const max = Math.max(min, input.courtWidth - input.paddleHalfLength);

    if (input.serving) {
      this.target = input.courtWidth / 2;
      this.reactionTimer = 0;
    } else {
      this.reactionTimer -= dtMs;
      if (this.reactionTimer <= 0) {
        this.target = this.chooseTarget(input, min, max);
        this.reactionTimer = this.config.reactionMs;
      }
    }

    let next = input.paddleAcross;
    const diff = this.target - next;
    if (Math.abs(diff) > this.config.deadZone) {
      const step = this.config.maxSpeed * dt;
      next += Math.sign(diff) * Math.min(Math.abs(diff), step);
    }
    return clamp(next, min, max);
  }

  private chooseTarget(input: AiInput, min: number, max: number): number {
    const { ball, courtWidth, interceptAlong, serving } = input;
    if (serving) {
      this.shotError = null;
      return courtWidth / 2;
    }
    const approaching = ball.vAlong > 0 && ball.along <= interceptAlong;
    if (!approaching) {
      // Ball is heading away (or already behind): drift back toward the middle, shadowing it slightly,
      // and wait for the next incoming shot to commit a fresh aim error.
      this.shotError = null;
      const base = courtWidth / 2 + (ball.across - courtWidth / 2) * 0.2;
      const error = (this.random() * 2 - 1) * this.config.errorRange;
      return clamp(base + error, min, max);
    }
    if (this.shotError === null) {
      this.shotError = (this.random() * 2 - 1) * this.config.errorRange;
    }
    const base = this.config.prediction
      ? predictAcrossAt(ball, interceptAlong, courtWidth)
      : ball.across + ball.vAcross * 0.05;
    return clamp(base + this.shotError, min, max);
  }
}
