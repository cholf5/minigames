/**
 * Pure rules for Slingshot (弹弓打靶).
 *
 * A side-on meadow: a wooden slingshot stands at `x = 3` on flat ground and round
 * targets hang to the right. The player pulls the pouch back and lets go; the ball
 * launches opposite to the pull. Gravity, a light aerodynamic drag and an optional
 * steady wind bend the flight, and the ball can bounce off the ground and off targets.
 *
 * Targets are circles with hit points: wooden discs break in one hit, bubbles pop in
 * one hit, iron discs need two. Each level grants a limited number of balls. Clearing
 * every target finishes the level with a bonus for unused balls; running out of balls
 * while targets remain fails the attempt. Everything here is DOM-free, deterministic
 * (unless a random source is injected for the optional wind jitter) and Node-testable.
 */

import { LEVELS as DEFAULT_LEVELS } from './levels';

export type SlingshotStatus = 'idle' | 'aiming' | 'shooting' | 'paused' | 'finished';

export type TargetKind = 'wood' | 'iron' | 'bubble';

export interface Vec2 {
  x: number;
  y: number;
}

export interface TargetSpec {
  /** Centre in world units (x right, y up from the ground). */
  x: number;
  y: number;
  /** Collision radius in world units. */
  r: number;
  kind: TargetKind;
  /** Overrides the default hit points for the kind. */
  hp?: number;
}

export interface LevelSpec {
  name: string;
  /** Balls granted for the level. */
  balls: number;
  /** Steady horizontal wind acceleration in world units per second squared. */
  wind: number;
  targets: TargetSpec[];
}

export interface TargetState {
  id: number;
  x: number;
  y: number;
  r: number;
  kind: TargetKind;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface LevelResult {
  levelIndex: number;
  levelName: string;
  cleared: boolean;
  ballsUsed: number;
  ballsTotal: number;
  /** Points from destroyed targets during this attempt. */
  targetPoints: number;
  /** Bonus for balls left over when the level was cleared. */
  bonus: number;
  /** Run score after this attempt. */
  score: number;
}

export interface ShotInfo {
  pullX: number;
  pullY: number;
  power: number;
  speed: number;
  vx: number;
  vy: number;
}

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  timeMs: number;
  bounces: number;
  grounded: boolean;
  /** Sampled path, newest last, for the renderer's trail. */
  trail: Vec2[];
}

export type SlingshotEvent =
  | {
      type: 'level-start';
      levelIndex: number;
      name: string;
      balls: number;
      wind: number;
      targets: number;
    }
  | { type: 'shoot'; shot: ShotInfo }
  | {
      type: 'hit';
      targetId: number;
      kind: TargetKind;
      destroyed: boolean;
      points: number;
      x: number;
      y: number;
    }
  | { type: 'bounce'; x: number; y: number }
  | { type: 'shot-end'; ballsRemaining: number }
  | { type: 'clear'; result: LevelResult }
  | { type: 'fail'; result: LevelResult };

export interface SlingshotOptions {
  /** Level catalogue. Defaults to the ten built-in levels. */
  levels?: LevelSpec[];
  /** Injectable random source in [0, 1); used only for the optional wind jitter. */
  random?: () => number;
  /** Relative wind variation at level start (0 = deterministic). */
  windJitter?: number;
}

/** Playfield bounds in world units. Targets must stay inside. */
export const WORLD_WIDTH = 30;
export const WORLD_HEIGHT = 12.5;
export const WORLD_VIEW_BELOW_GROUND = 2;

export const SLING_ANCHOR_X = 3;
export const SLING_ANCHOR_Y = 3;

export const BALL_RADIUS = 0.28;
export const GRAVITY = 9.8;
/** Exponential-ish linear air drag applied every step. */
export const AIR_DRAG = 0.019;

export const MAX_PULL = 3;
export const MIN_PULL = 0.16;
export const MAX_SPEED = 32;
/** Speed grows slightly slower than the pull for finer low-power control. */
export const SPEED_CURVE = 1.12;

export const GROUND_RESTITUTION = 0.46;
export const GROUND_FRICTION = 0.7;
export const GROUND_ROLL_DRAG = 2.4;
export const MIN_BOUNCE_SPEED = 1.2;
export const BALL_STOP_SPEED = 0.8;

export const TARGET_RESTITUTION = 0.5;
export const TARGET_FRICTION = 0.86;

export const TARGET_HP: Record<TargetKind, number> = {
  wood: 1,
  iron: 2,
  bubble: 1,
};

export const TARGET_POINTS: Record<TargetKind, number> = {
  wood: 100,
  iron: 250,
  bubble: 150,
};

export const CLEAR_BONUS_PER_BALL = 100;
export const MAX_LEVEL_BALLS = 8;
export const MAX_WIND = 1.4;

export const MAX_UPDATE_MS = 50;
export const MAX_FLIGHT_MS = 8000;
export const FLIGHT_STEP_S = 1 / 240;

const TRAIL_POINT_GAP = 0.12;
const TRAIL_LIMIT = 120;
const TARGET_SEPARATION = 0.01;
const WIND_JITTER_LIMIT = 0.4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function unitRandom(random: () => number): number {
  return clamp(finiteOr(random(), 0.5), 0, 0.999999);
}

/** Clamps a pull vector: finite, at most `MAX_PULL` long and never pointing up. */
export function clampPull(pullX: number, pullY: number): Vec2 {
  let x = finiteOr(pullX, 0);
  let y = Math.min(0, finiteOr(pullY, 0));
  const length = Math.hypot(x, y);
  if (length > MAX_PULL) {
    const scale = MAX_PULL / length;
    x *= scale;
    y *= scale;
  }
  return { x, y };
}

export function pullPower(pullX: number, pullY: number): number {
  const pull = clampPull(pullX, pullY);
  return clamp(Math.hypot(pull.x, pull.y) / MAX_PULL, 0, 1);
}

/** Launch speed for a given pull distance. */
export function speedForPull(length: number): number {
  const amount = clamp(finiteOr(length, 0), 0, MAX_PULL) / MAX_PULL;
  return MAX_SPEED * Math.pow(amount, SPEED_CURVE);
}

/**
 * Maps a pull vector onto a launch velocity. The ball flies opposite to the pull,
 * so pulling left and down launches it right and up.
 */
export function launchFromPull(pullX: number, pullY: number): ShotInfo {
  const pull = clampPull(pullX, pullY);
  const length = Math.hypot(pull.x, pull.y);
  const speed = speedForPull(length);
  if (length < 1e-6) {
    return { pullX: 0, pullY: 0, power: 0, speed: 0, vx: 0, vy: 0 };
  }
  return {
    pullX: pull.x,
    pullY: pull.y,
    power: length / MAX_PULL,
    speed,
    vx: -(pull.x / length) * speed,
    vy: -(pull.y / length) * speed,
  };
}

/** Applies the optional level-to-level wind variation. Zero wind stays zero. */
export function jitterWind(base: number, jitter: number, random: () => number): number {
  const wind = finiteOr(base, 0);
  const amount = clamp(finiteOr(jitter, 0), 0, WIND_JITTER_LIMIT);
  if (wind === 0 || amount === 0) return wind;
  return wind * (1 + (unitRandom(random) * 2 - 1) * amount);
}

/** Advances a ball by one physics step. Ground contact is handled by the caller. */
function integrateBall(
  ball: { x: number; y: number; vx: number; vy: number },
  dt: number,
  wind: number,
): void {
  ball.vx += wind * dt;
  ball.vy -= GRAVITY * dt;
  const drag = Math.max(0, 1 - AIR_DRAG * dt);
  ball.vx *= drag;
  ball.vy *= drag;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
}

export interface SimulatedFlight {
  points: Vec2[];
  /** True when the preview stopped on the ground. */
  landed: boolean;
  /** True when the preview ran out of time or left the playfield. */
  truncated: boolean;
  timeMs: number;
}

/**
 * Integrates one shot until it first touches the ground (or leaves the field / runs
 * out of time). The renderer uses this for the dotted aiming preview; tests use it to
 * verify gravity, drag and wind.
 */
export function simulatePull(
  pullX: number,
  pullY: number,
  wind = 0,
  sampleMs = 60,
  maxMs = 4000,
): SimulatedFlight {
  const shot = launchFromPull(pullX, pullY);
  const points: Vec2[] = [];
  if (shot.speed <= 0) return { points, landed: false, truncated: false, timeMs: 0 };

  const ball = {
    x: SLING_ANCHOR_X + shot.pullX,
    y: SLING_ANCHOR_Y + shot.pullY,
    vx: shot.vx,
    vy: shot.vy,
  };
  points.push({ x: ball.x, y: ball.y });
  const w = finiteOr(wind, 0);
  const sample = Math.max(16, finiteOr(sampleMs, 60)) / 1000;
  const limit = Math.max(200, finiteOr(maxMs, 4000)) / 1000;
  let elapsed = 0;
  let nextSample = sample;
  let landed = false;
  let truncated = false;
  const maxSteps = Math.ceil(limit / FLIGHT_STEP_S);

  for (let step = 0; step < maxSteps; step += 1) {
    integrateBall(ball, FLIGHT_STEP_S, w);
    elapsed += FLIGHT_STEP_S;
    if (ball.y <= BALL_RADIUS) {
      ball.y = BALL_RADIUS;
      points.push({ x: ball.x, y: ball.y });
      landed = true;
      break;
    }
    if (ball.x > WORLD_WIDTH + 3 || ball.x < -5) {
      points.push({ x: ball.x, y: ball.y });
      truncated = true;
      break;
    }
    if (elapsed >= nextSample) {
      nextSample += sample;
      points.push({ x: ball.x, y: ball.y });
    }
  }
  if (!landed && !truncated) truncated = true;
  return { points, landed, truncated, timeMs: elapsed * 1000 };
}

/** Convenience wrapper: pull vector + wind → sampled preview path. */
export function predictTrajectory(pullX: number, pullY: number, wind = 0): Vec2[] {
  return simulatePull(pullX, pullY, wind).points;
}

/** Maps a landing point onto a simple accuracy label used by the preview marker. */
export function aimLabel(pullX: number, pullY: number): string {
  const shot = launchFromPull(pullX, pullY);
  if (shot.speed <= 0) return '未拉弓';
  const angle = (Math.atan2(shot.vy, shot.vx) * 180) / Math.PI;
  return `${Math.round(angle)}° · ${Math.round(shot.power * 100)}%`;
}

export class SlingshotEngine {
  readonly levels: readonly LevelSpec[];
  readonly random: () => number;

  status: SlingshotStatus = 'idle';
  levelIndex = 0;
  targets: TargetState[] = [];
  score = 0;
  ballsUsed = 0;
  wind = 0;
  pullX = 0;
  pullY = 0;
  ball: BallState | null = null;
  result: LevelResult | null = null;

  private readonly windJitter: number;
  private levelStartScore = 0;
  private levelPoints = 0;
  private resumeStatus: 'aiming' | 'shooting' = 'aiming';
  private events: SlingshotEvent[] = [];

  constructor(options: SlingshotOptions = {}) {
    const levels = options.levels && options.levels.length > 0 ? options.levels : DEFAULT_LEVELS;
    this.levels = levels;
    this.random = options.random ?? Math.random;
    this.windJitter = clamp(finiteOr(options.windJitter ?? 0, 0), 0, WIND_JITTER_LIMIT);
  }

  get level(): LevelSpec {
    return this.levels[this.levelIndex];
  }

  get levelCount(): number {
    return this.levels.length;
  }

  get ballsTotal(): number {
    return this.level ? this.level.balls : 0;
  }

  get ballsRemaining(): number {
    return Math.max(0, this.ballsTotal - this.ballsUsed);
  }

  get targetsLeft(): number {
    return this.targets.reduce((count, target) => count + (target.alive ? 1 : 0), 0);
  }

  get targetsTotal(): number {
    return this.targets.length;
  }

  get power(): number {
    return pullPower(this.pullX, this.pullY);
  }

  get isLastLevel(): boolean {
    return this.levelIndex >= this.levels.length - 1;
  }

  drainEvents(): SlingshotEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Starts a fresh run at the given level (score reset to zero). */
  startRun(levelIndex: number): void {
    this.score = 0;
    this.levelStartScore = 0;
    this.loadLevel(levelIndex);
  }

  /**
   * Starts the next level of the current run, keeping the accumulated score.
   * Returns false when there is no next level or the current level is not cleared.
   */
  nextLevel(): boolean {
    if (!this.result?.cleared || this.isLastLevel) return false;
    this.loadLevel(this.levelIndex + 1);
    return true;
  }

  /** Restarts the current level, refunding its score and keeping earlier levels. */
  retryLevel(): boolean {
    if (this.status === 'idle' || this.levels.length === 0) return false;
    this.score = this.levelStartScore;
    this.loadLevel(this.levelIndex);
    return true;
  }

  /** Returns to the idle menu; the current level background is kept for flavour. */
  toMenu(): void {
    this.status = 'idle';
    this.ball = null;
    this.pullX = 0;
    this.pullY = 0;
    this.result = null;
    this.score = 0;
    this.levelStartScore = 0;
    this.levelPoints = 0;
  }

  pause(): void {
    if (this.status !== 'aiming' && this.status !== 'shooting') return;
    this.resumeStatus = this.status;
    this.status = 'paused';
    this.pullX = 0;
    this.pullY = 0;
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.status = this.resumeStatus;
  }

  setPull(pullX: number, pullY: number): void {
    if (this.status !== 'aiming') return;
    const pull = clampPull(pullX, pullY);
    this.pullX = pull.x;
    this.pullY = pull.y;
  }

  cancelPull(): void {
    this.pullX = 0;
    this.pullY = 0;
  }

  /** Releases the pouch. Returns the launched shot, or null when the pull is too weak. */
  release(): ShotInfo | null {
    if (this.status !== 'aiming') return null;
    const shot = launchFromPull(this.pullX, this.pullY);
    if (Math.hypot(shot.pullX, shot.pullY) < MIN_PULL) {
      this.cancelPull();
      return null;
    }
    const spawnX = SLING_ANCHOR_X + shot.pullX;
    const spawnY = SLING_ANCHOR_Y + shot.pullY;
    this.ball = {
      x: spawnX,
      y: spawnY,
      vx: shot.vx,
      vy: shot.vy,
      timeMs: 0,
      bounces: 0,
      grounded: false,
      trail: [{ x: spawnX, y: spawnY }],
    };
    this.ballsUsed += 1;
    this.status = 'shooting';
    this.resumeStatus = 'shooting';
    this.pullX = 0;
    this.pullY = 0;
    this.events.push({ type: 'shoot', shot });
    return shot;
  }

  update(dtMs: number): void {
    if (this.status !== 'aiming' && this.status !== 'shooting') return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    if (this.status !== 'shooting' || !this.ball) return;
    const dt = Math.min(dtMs, MAX_UPDATE_MS) / 1000;
    let remaining = dt;
    while (remaining > 1e-9 && this.ball && this.status === 'shooting') {
      const step = Math.min(remaining, FLIGHT_STEP_S);
      remaining -= step;
      this.stepBall(step);
    }
  }

  getSummaryScore(): number {
    return this.levelStartScore + this.levelPoints;
  }

  private loadLevel(levelIndex: number): void {
    const index = clamp(
      Math.floor(finiteOr(levelIndex, 0)),
      0,
      Math.max(0, this.levels.length - 1),
    );
    this.levelIndex = index;
    const spec = this.levels[index];
    this.targets = spec.targets.map((target, id) => {
      const maxHp = Math.max(1, Math.floor(finiteOr(target.hp ?? TARGET_HP[target.kind], 1)));
      return {
        id,
        x: target.x,
        y: target.y,
        r: target.r,
        kind: target.kind,
        hp: maxHp,
        maxHp,
        alive: true,
      };
    });
    this.ballsUsed = 0;
    this.levelPoints = 0;
    this.pullX = 0;
    this.pullY = 0;
    this.ball = null;
    this.result = null;
    this.levelStartScore = this.score;
    this.status = 'aiming';
    this.resumeStatus = 'aiming';
    this.wind = jitterWind(spec.wind, this.windJitter, this.random);
    this.events.push({
      type: 'level-start',
      levelIndex: this.levelIndex,
      name: spec.name,
      balls: spec.balls,
      wind: this.wind,
      targets: this.targets.length,
    });
  }

  private stepBall(dt: number): void {
    const ball = this.ball;
    if (!ball) return;
    integrateBall(ball, dt, this.wind);
    ball.timeMs += dt * 1000;

    this.resolveGround(ball, dt);
    if (!this.ball) return;
    this.resolveTargets();
    if (!this.ball) return;

    const last = ball.trail[ball.trail.length - 1];
    if (!last || Math.hypot(ball.x - last.x, ball.y - last.y) >= TRAIL_POINT_GAP) {
      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > TRAIL_LIMIT) ball.trail.shift();
    }

    if (ball.x > WORLD_WIDTH + 3 || ball.x < -5 || ball.timeMs >= MAX_FLIGHT_MS) {
      this.endShot();
      return;
    }
    if (
      this.status === 'shooting' &&
      ball.grounded &&
      Math.abs(ball.vx) < BALL_STOP_SPEED &&
      ball.y <= BALL_RADIUS + 0.001
    ) {
      this.endShot();
    }
  }

  private resolveGround(ball: BallState, dt: number): void {
    if (ball.y > BALL_RADIUS) {
      ball.grounded = false;
      return;
    }
    ball.y = BALL_RADIUS;
    if (ball.grounded) {
      ball.vy = 0;
      ball.vx *= Math.max(0, 1 - GROUND_ROLL_DRAG * dt);
      return;
    }
    if (ball.vy >= 0) return;
    const bounce = -ball.vy * GROUND_RESTITUTION;
    ball.vx *= GROUND_FRICTION;
    ball.bounces += 1;
    this.events.push({ type: 'bounce', x: ball.x, y: 0 });
    if (bounce < MIN_BOUNCE_SPEED) {
      ball.vy = 0;
      ball.grounded = true;
    } else {
      ball.vy = bounce;
    }
  }

  private resolveTargets(): void {
    const ball = this.ball;
    if (!ball) return;
    for (const target of this.targets) {
      if (!target.alive) continue;
      const dx = ball.x - target.x;
      const dy = ball.y - target.y;
      const sum = target.r + BALL_RADIUS;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq >= sum * sum) continue;

      const distance = Math.sqrt(distanceSq);
      const nx = distance > 1e-6 ? dx / distance : 1;
      const ny = distance > 1e-6 ? dy / distance : 0;
      ball.x = target.x + nx * (sum + TARGET_SEPARATION);
      ball.y = target.y + ny * (sum + TARGET_SEPARATION);

      const normalSpeed = ball.vx * nx + ball.vy * ny;
      if (normalSpeed < 0) {
        const impulse = -(1 + TARGET_RESTITUTION) * normalSpeed;
        ball.vx = (ball.vx + impulse * nx) * TARGET_FRICTION;
        ball.vy = (ball.vy + impulse * ny) * TARGET_FRICTION;
      } else {
        ball.vx *= TARGET_FRICTION;
        ball.vy *= TARGET_FRICTION;
      }

      target.hp -= 1;
      if (target.hp <= 0) {
        target.hp = 0;
        target.alive = false;
        const points = TARGET_POINTS[target.kind];
        this.levelPoints += points;
        this.events.push({
          type: 'hit',
          targetId: target.id,
          kind: target.kind,
          destroyed: true,
          points,
          x: target.x,
          y: target.y,
        });
        if (this.targets.every((candidate) => !candidate.alive)) {
          this.finishClear();
          return;
        }
      } else {
        this.events.push({
          type: 'hit',
          targetId: target.id,
          kind: target.kind,
          destroyed: false,
          points: 0,
          x: target.x,
          y: target.y,
        });
      }
    }
  }

  private endShot(): void {
    if (this.status !== 'shooting') return;
    this.ball = null;
    if (this.targets.every((target) => !target.alive)) {
      this.finishClear();
      return;
    }
    if (this.ballsRemaining <= 0) {
      this.finishFail();
      return;
    }
    this.status = 'aiming';
    this.resumeStatus = 'aiming';
    this.pullX = 0;
    this.pullY = 0;
    this.events.push({ type: 'shot-end', ballsRemaining: this.ballsRemaining });
  }

  private finishClear(): void {
    const bonus = this.ballsRemaining * CLEAR_BONUS_PER_BALL;
    this.levelPoints += bonus;
    this.score = this.levelStartScore + this.levelPoints;
    this.status = 'finished';
    this.ball = null;
    this.pullX = 0;
    this.pullY = 0;
    this.result = {
      levelIndex: this.levelIndex,
      levelName: this.level.name,
      cleared: true,
      ballsUsed: this.ballsUsed,
      ballsTotal: this.ballsTotal,
      targetPoints: this.levelPoints - bonus,
      bonus,
      score: this.score,
    };
    this.events.push({ type: 'clear', result: this.result });
  }

  private finishFail(): void {
    this.status = 'finished';
    this.ball = null;
    this.pullX = 0;
    this.pullY = 0;
    this.score = this.levelStartScore + this.levelPoints;
    this.result = {
      levelIndex: this.levelIndex,
      levelName: this.level.name,
      cleared: false,
      ballsUsed: this.ballsUsed,
      ballsTotal: this.ballsTotal,
      targetPoints: this.levelPoints,
      bonus: 0,
      score: this.score,
    };
    this.events.push({ type: 'fail', result: this.result });
  }
}

export interface SlingshotProgress {
  /** Highest unlocked level index (0-based). */
  unlocked: number;
  /** Best run score across all levels. */
  bestScore: number;
  /** Fewest balls used per level; 0 means the level has not been cleared. */
  levelBests: number[];
}

export const MAX_BEST_SCORE = 9_999_999;

export function defaultProgress(levelCount: number): SlingshotProgress {
  const count = Math.max(0, Math.floor(levelCount));
  return { unlocked: 0, bestScore: 0, levelBests: new Array<number>(count).fill(0) };
}

function toNonNegativeInt(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces untrusted storage data into valid progress without throwing. */
export function sanitizeProgress(raw: unknown, levelCount: number): SlingshotProgress {
  const count = Math.max(0, Math.floor(levelCount));
  if (count === 0) return { unlocked: 0, bestScore: 0, levelBests: [] };
  let unlocked = 0;
  let bestScore = 0;
  let source: unknown[] = [];
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    unlocked = toNonNegativeInt(record.unlocked, count - 1);
    bestScore = toNonNegativeInt(record.bestScore, MAX_BEST_SCORE);
    if (Array.isArray(record.levelBests)) source = record.levelBests;
  }
  const levelBests = Array.from({ length: count }, (_unused, index) =>
    toNonNegativeInt(source[index], MAX_LEVEL_BALLS),
  );
  let highestCleared = -1;
  for (let index = 0; index < levelBests.length; index += 1) {
    if (levelBests[index] > 0) highestCleared = index;
  }
  unlocked = Math.min(count - 1, Math.max(unlocked, highestCleared + 1));
  return { unlocked, bestScore, levelBests };
}

export interface LevelClearUpdate {
  progress: SlingshotProgress;
  newBestScore: boolean;
  newLevelBest: boolean;
}

/** Records a cleared level: unlocks the next one and keeps the best score / ball usage. */
export function applyLevelClear(
  previous: SlingshotProgress,
  levelIndex: number,
  ballsUsed: number,
  runScore: number,
): LevelClearUpdate {
  const count = previous.levelBests.length;
  const levelBests = previous.levelBests.slice();
  const score = toNonNegativeInt(runScore, MAX_BEST_SCORE);
  if (count === 0) {
    return {
      progress: { unlocked: 0, bestScore: score, levelBests },
      newBestScore: score > previous.bestScore,
      newLevelBest: false,
    };
  }
  const index = clamp(Math.floor(finiteOr(levelIndex, 0)), 0, count - 1);
  const used = Math.max(1, toNonNegativeInt(ballsUsed, MAX_LEVEL_BALLS));
  const oldBest = levelBests[index];
  const newLevelBest = oldBest === 0 || used < oldBest;
  levelBests[index] = oldBest > 0 ? Math.min(oldBest, used) : used;
  const unlocked = Math.min(count - 1, Math.max(previous.unlocked, index + 1));
  const newBestScore = score > previous.bestScore;
  return {
    progress: {
      unlocked,
      bestScore: Math.max(previous.bestScore, score),
      levelBests,
    },
    newBestScore,
    newLevelBest,
  };
}

export function isLevelCleared(progress: SlingshotProgress, levelIndex: number): boolean {
  return (progress.levelBests[levelIndex] ?? 0) > 0;
}
