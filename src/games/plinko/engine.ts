/**
 * Pure rules for Plinko (落球挑战).
 *
 * The board is a fixed logical 720×920 rectangle. A triangular peg lattice (6 rows,
 * 1→6 pegs) splits falling balls left or right; seven buckets at the bottom pay
 * 500 / 100 / 50 / 10 / 50 / 100 / 500 points. Every random decision goes through an
 * injectable RNG and all timing is fed in as clamped delta seconds, so the whole
 * simulation is deterministic and unit-testable in Node — no DOM, timers or audio here.
 *
 * Round rules:
 * - A round is ten balls. The player aims within a narrow top lane and drops a ball;
 *   more balls may be dropped while earlier ones are still falling.
 * - A ball that lands in the same bucket as the previous ball builds a same-bucket
 *   streak: ×1, ×2, then ×3 (capped) on the paid value.
 * - The round ends once all ten balls have landed. The best round and best single
 *   ball are persisted by the game layer through `mergeRecords`.
 */

export const BOARD_WIDTH = 720;
export const BOARD_HEIGHT = 920;
/** Board width divided by height; the renderer keeps this aspect ratio. */
export const BOARD_ASPECT = BOARD_WIDTH / BOARD_HEIGHT;

export const BALL_RADIUS = 9;
export const PEG_RADIUS = 10;
export const PEG_ROWS = 6;
export const PEG_PITCH = 96;
export const PEG_TOP_Y = 212;
export const PEG_ROW_GAP = 96;

export interface Peg {
  id: number;
  row: number;
  x: number;
  y: number;
}

/** Builds the triangular lattice: row `r` holds `r + 1` pegs centred on the board. */
export function buildPegs(): readonly Peg[] {
  const pegs: Peg[] = [];
  let id = 0;
  for (let row = 0; row < PEG_ROWS; row += 1) {
    const count = row + 1;
    for (let index = 0; index < count; index += 1) {
      pegs.push({
        id,
        row,
        x: BOARD_WIDTH / 2 + (index - row / 2) * PEG_PITCH,
        y: PEG_TOP_Y + row * PEG_ROW_GAP,
      });
      id += 1;
    }
  }
  return pegs;
}

export const PEGS: readonly Peg[] = buildPegs();
export const PEG_COUNT = PEGS.length;

export const SPAWN_Y = 118;
export const BUCKET_TOP = 806;
export const BUCKET_BOTTOM = BOARD_HEIGHT;
export const BUCKET_COUNT = 7;
/** Symmetric payouts: the middle is common and cheap, the edges are rare and rich. */
export const BUCKET_VALUES: readonly number[] = [500, 100, 50, 10, 50, 100, 500];
export const BUCKET_WIDTH = BOARD_WIDTH / BUCKET_COUNT;
export const HIGH_BUCKET_VALUE = 100;

export const BALLS_PER_ROUND = 10;
export const COMBO_MAX = 3;

export const AIM_CENTER = BOARD_WIDTH / 2;
export const AIM_HALF_RANGE = 72;
export const AIM_MIN = AIM_CENTER - AIM_HALF_RANGE;
export const AIM_MAX = AIM_CENTER + AIM_HALF_RANGE;

export const GRAVITY = 1500;
export const MAX_FALL_SPEED = 1180;
export const MAX_HORIZONTAL_SPEED = 520;
/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics sub-step; keeps a fast ball from tunnelling through a peg. */
export const MAX_SUBSTEP = 1 / 240;
export const PEG_RESTITUTION = 0.5;
export const WALL_RESTITUTION = 0.55;
export const KICK_MIN = 96;
export const KICK_MAX = 178;
export const MIN_HORIZONTAL_KICK = 55;
export const FALLBACK_HORIZONTAL_KICK = 95;
export const IMPACT_SOUND_THRESHOLD = 60;
/** A ball older than this is forced to the bucket mouth so a round can never stall. */
export const MAX_BALL_AGE = 9;
export const STUCK_WINDOW = 0.45;
export const STUCK_KICK = 150;

export type PlinkoStatus = 'idle' | 'aiming' | 'dropping' | 'paused' | 'finished';

export interface Ball {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  /** Seconds spent almost motionless on a peg. */
  stuck: number;
}

export interface PlinkoState {
  status: PlinkoStatus;
  aimX: number;
  ballsLeft: number;
  balls: Ball[];
  roundScore: number;
  bestBall: number;
  /** Consecutive landings in the same bucket, including the current one. */
  streak: number;
  lastBucket: number | null;
  drops: number;
  highHits: number;
  bestBucket: number;
  maxStreak: number;
  nextBallId: number;
  /** Total simulated seconds for the current round. */
  time: number;
}

export interface RoundSummary {
  /** Points earned this round. */
  score: number;
  /** Best single-ball payout (already includes the same-bucket multiplier). */
  bestBall: number;
  drops: number;
  /** Landings in buckets worth at least 100 points. */
  highHits: number;
  maxStreak: number;
  /** Highest bucket base value reached this round. */
  bestBucket: number;
}

export type PlinkoEvent =
  | { type: 'peg-hit'; x: number; y: number; pegId: number; impact: number }
  | {
      type: 'land';
      ballId: number;
      bucket: number;
      base: number;
      combo: number;
      points: number;
      score: number;
    }
  | { type: 'round-over'; summary: RoundSummary };

export interface PlinkoOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export interface PlinkoRecords {
  bestRound: number;
  bestBall: number;
  rounds: number;
}

export const RECORDS_MAX = 99_999_999;
export const ROUNDS_MAX = 9_999_999;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampAim(x: number): number {
  if (!Number.isFinite(x)) return AIM_CENTER;
  return clamp(x, AIM_MIN, AIM_MAX);
}

/** Bucket under a horizontal board position; edges clamp to the outer buckets. */
export function bucketIndexAt(x: number): number {
  if (!Number.isFinite(x)) return Math.floor(BUCKET_COUNT / 2);
  const safe = clamp(x, 0, BOARD_WIDTH - 0.0001);
  return Math.min(BUCKET_COUNT - 1, Math.floor(safe / BUCKET_WIDTH));
}

export function bucketValue(bucket: number): number {
  const index = clamp(Math.floor(Number.isFinite(bucket) ? bucket : 0), 0, BUCKET_COUNT - 1);
  return BUCKET_VALUES[index] ?? 0;
}

export function isHighBucket(bucket: number): boolean {
  return bucketValue(bucket) >= HIGH_BUCKET_VALUE;
}

/** Same-bucket streak and its capped payout multiplier. */
export function resolveCombo(
  previousBucket: number | null,
  previousStreak: number,
  bucket: number,
): { streak: number; combo: number } {
  const streak = previousBucket === bucket ? Math.max(1, previousStreak) + 1 : 1;
  return { streak, combo: Math.min(COMBO_MAX, streak) };
}

/**
 * Resolves a ball against one peg in place, returning the impact speed (0 when the
 * shapes do not touch). The ball is pushed out of the peg, its normal velocity is
 * reflected, and a random tangential kick supplies the left/right split.
 */
export function collideWithPeg(ball: Ball, peg: Peg, rng: () => number): number {
  const dx = ball.x - peg.x;
  const dy = ball.y - peg.y;
  const minDistance = BALL_RADIUS + PEG_RADIUS;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq > minDistance * minDistance) return 0;

  const distance = Math.sqrt(distanceSq);
  const nx = distance > 1e-6 ? dx / distance : 0;
  const ny = distance > 1e-6 ? dy / distance : -1;

  ball.x = peg.x + nx * (minDistance + 0.01);
  ball.y = peg.y + ny * (minDistance + 0.01);

  const normalVelocity = ball.vx * nx + ball.vy * ny;
  if (normalVelocity > 0) return 0;
  const impact = -normalVelocity;

  ball.vx -= (1 + PEG_RESTITUTION) * normalVelocity * nx;
  ball.vy -= (1 + PEG_RESTITUTION) * normalVelocity * ny;

  const direction = rng() < 0.5 ? -1 : 1;
  const tangentX = -ny;
  const tangentY = nx;
  const kick = KICK_MIN + rng() * (KICK_MAX - KICK_MIN);
  ball.vx += tangentX * direction * kick;
  ball.vy += tangentY * direction * kick;

  if (Math.abs(ball.vx) < MIN_HORIZONTAL_KICK) ball.vx = direction * FALLBACK_HORIZONTAL_KICK;
  if (ball.vy < 25) ball.vy = 25 + rng() * 45;
  ball.vx = clamp(ball.vx, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
  ball.vy = Math.min(ball.vy, MAX_FALL_SPEED);

  return impact;
}

function createState(): PlinkoState {
  return {
    status: 'idle',
    aimX: AIM_CENTER,
    ballsLeft: BALLS_PER_ROUND,
    balls: [],
    roundScore: 0,
    bestBall: 0,
    streak: 0,
    lastBucket: null,
    drops: 0,
    highHits: 0,
    bestBucket: 0,
    maxStreak: 0,
    nextBallId: 1,
    time: 0,
  };
}

function toScore(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') value = raw;
  else if (typeof raw === 'string' && raw.trim() !== '') value = Number(raw);
  else return 0;
  if (!Number.isFinite(value)) return 0;
  return clamp(Math.floor(value), 0, RECORDS_MAX);
}

/** Coerces untrusted storage data into a consistent records object. */
export function sanitizeRecords(raw: unknown): PlinkoRecords {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { bestRound: 0, bestBall: 0, rounds: 0 };
  }
  const record = raw as Record<string, unknown>;
  const bestRound = toScore(record.bestRound);
  const bestBall = Math.min(bestRound, toScore(record.bestBall));
  const rounds = clamp(
    Number.isFinite(Number(record.rounds)) ? Math.floor(Number(record.rounds)) : 0,
    0,
    ROUNDS_MAX,
  );
  return { bestRound, bestBall, rounds };
}

/** A round only beats the record when it scores at all and exceeds the stored best. */
export function isNewBest(score: number, records: PlinkoRecords): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(records.bestRound)) return false;
  return score > 0 && Math.floor(score) > records.bestRound;
}

/** Folds one finished round into the persisted records. */
export function mergeRecords(records: PlinkoRecords, summary: RoundSummary): PlinkoRecords {
  return {
    bestRound: Math.max(records.bestRound, Math.min(RECORDS_MAX, Math.max(0, summary.score))),
    bestBall: Math.max(records.bestBall, Math.min(RECORDS_MAX, Math.max(0, summary.bestBall))),
    rounds: Math.min(ROUNDS_MAX, records.rounds + 1),
  };
}

/** Plays one landing into the state and returns the scored event. */
function scoreLanding(state: PlinkoState, ball: Ball): PlinkoEvent {
  const bucket = bucketIndexAt(ball.x);
  const base = bucketValue(bucket);
  const { streak, combo } = resolveCombo(state.lastBucket, state.streak, bucket);
  const points = base * combo;

  state.streak = streak;
  state.lastBucket = bucket;
  state.maxStreak = Math.max(state.maxStreak, streak);
  state.bestBucket = Math.max(state.bestBucket, base);
  state.roundScore += points;
  state.bestBall = Math.max(state.bestBall, points);
  if (base >= HIGH_BUCKET_VALUE) state.highHits += 1;

  return {
    type: 'land',
    ballId: ball.id,
    bucket,
    base,
    combo,
    points,
    score: state.roundScore,
  };
}

export class PlinkoEngine {
  private readonly rng: () => number;
  readonly pegs: readonly Peg[] = PEGS;
  state: PlinkoState;
  private resumeStatus: 'aiming' | 'dropping' = 'aiming';

  constructor(options: PlinkoOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState();
  }

  get status(): PlinkoStatus {
    return this.state.status;
  }

  get canDrop(): boolean {
    return (
      (this.state.status === 'aiming' || this.state.status === 'dropping') &&
      this.state.ballsLeft > 0
    );
  }

  get comboMultiplier(): number {
    return Math.min(COMBO_MAX, Math.max(1, this.state.streak));
  }

  /** Returns to the idle screen (start overlay). */
  reset(): void {
    this.state = createState();
    this.resumeStatus = 'aiming';
  }

  /** Starts a fresh ten-ball round from idle, finished, or even mid-round. */
  start(): boolean {
    if (this.state.status === 'paused') return false;
    this.reset();
    this.state.status = 'aiming';
    return true;
  }

  restart(): boolean {
    return this.start();
  }

  pause(): boolean {
    if (this.state.status !== 'aiming' && this.state.status !== 'dropping') return false;
    this.resumeStatus = this.state.status;
    this.state.status = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = this.resumeStatus;
    return true;
  }

  /** Sets the drop lane; only the horizontal position matters. */
  setAim(x: number): void {
    if (this.state.status === 'paused') return;
    this.state.aimX = clampAim(x);
  }

  nudgeAim(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this.setAim(this.state.aimX + delta);
  }

  /** Drops one ball into the board, or returns null when none can be dropped. */
  drop(): Ball | null {
    if (!this.canDrop) return null;
    const state = this.state;
    const x = clamp(state.aimX, BALL_RADIUS, BOARD_WIDTH - BALL_RADIUS);
    const ball: Ball = {
      id: state.nextBallId,
      x,
      y: SPAWN_Y,
      vx: (x - AIM_CENTER) * 0.22,
      vy: 90,
      age: 0,
      stuck: 0,
    };
    state.nextBallId += 1;
    state.balls.push(ball);
    state.ballsLeft -= 1;
    state.drops += 1;
    state.status = 'dropping';
    return ball;
  }

  /** Advances the simulation, returning the events of this frame. */
  update(delta: number): PlinkoEvent[] {
    const events: PlinkoEvent[] = [];
    const state = this.state;
    if (state.status !== 'aiming' && state.status !== 'dropping') return events;
    if (!Number.isFinite(delta)) return events;
    const dt = clamp(delta, 0, MAX_FRAME_DT);
    if (dt <= 0) return events;

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
      if ((state.status as PlinkoStatus) === 'finished') break;
    }
    return events;
  }

  private step(dt: number, events: PlinkoEvent[]): void {
    const state = this.state;
    if (state.status !== 'aiming' && state.status !== 'dropping') return;
    state.time += dt;

    for (let index = state.balls.length - 1; index >= 0; index -= 1) {
      const ball = state.balls[index];
      if (!ball) continue;
      ball.age += dt;
      ball.vy = Math.min(MAX_FALL_SPEED, ball.vy + GRAVITY * dt);
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;

      if (ball.x < BALL_RADIUS) {
        ball.x = BALL_RADIUS;
        ball.vx = Math.abs(ball.vx) * WALL_RESTITUTION;
      } else if (ball.x > BOARD_WIDTH - BALL_RADIUS) {
        ball.x = BOARD_WIDTH - BALL_RADIUS;
        ball.vx = -Math.abs(ball.vx) * WALL_RESTITUTION;
      }

      for (const peg of this.pegs) {
        const impact = collideWithPeg(ball, peg, this.rng);
        if (impact >= IMPACT_SOUND_THRESHOLD) {
          events.push({ type: 'peg-hit', x: peg.x, y: peg.y, pegId: peg.id, impact });
        }
      }

      ball.vx = clamp(ball.vx, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
      ball.vy = Math.min(ball.vy, MAX_FALL_SPEED);

      if (Math.abs(ball.vx) < 26 && ball.vy < 70) ball.stuck += dt;
      else ball.stuck = 0;
      if (ball.stuck > STUCK_WINDOW) {
        const direction = this.rng() < 0.5 ? -1 : 1;
        ball.vx = direction * STUCK_KICK;
        ball.vy = 120;
        ball.stuck = 0;
      }

      if (ball.age > MAX_BALL_AGE && ball.y < BUCKET_TOP) ball.y = BUCKET_TOP;

      if (ball.y >= BUCKET_TOP) {
        events.push(scoreLanding(state, ball));
        state.balls.splice(index, 1);
      }
    }

    if (state.ballsLeft === 0 && state.balls.length === 0) {
      state.status = 'finished';
      events.push({ type: 'round-over', summary: this.summary() });
    }
  }

  summary(): RoundSummary {
    const state = this.state;
    return {
      score: state.roundScore,
      bestBall: state.bestBall,
      drops: state.drops,
      highHits: state.highHits,
      maxStreak: state.maxStreak,
      bestBucket: state.bestBucket,
    };
  }
}
