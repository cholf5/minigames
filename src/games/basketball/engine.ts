/**
 * Pure rules for Basketball (投篮挑战).
 *
 * A 60-second street shootout on a side-view court. The player launches the ball from
 * one of three floor spots toward the hoop; gravity shapes the parabola, the rim and
 * backboard reflect the ball, and only a downward pass through the rim scores. A shot
 * that touches neither the rim nor the board is a swish and earns a bonus.
 *
 * The module is DOM-free. Physics constants scale with the court so the same rules work
 * on a phone and a desktop. A seeded `random` source makes the shooting-spot sequence
 * repeatable for tests.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** One of the floor spots the ball is placed on before a shot. */
export interface CourtSpot {
  index: number;
  x: number;
  y: number;
  /** True when this spot is behind the three-point line. */
  three: boolean;
}

/** Side-view hoop geometry. The backboard sits to the right of the rim. */
export interface HoopGeometry {
  /** Rim centre x. */
  x: number;
  /** Rim height (ball centre crossing height). */
  y: number;
  /** Distance between the two rim ends. */
  rimWidth: number;
  /** Collision radius of each rim end. */
  edgeRadius: number;
  /** Left face of the backboard, touching the right rim end. */
  boardX: number;
  boardTop: number;
  boardBottom: number;
  boardThickness: number;
  netLength: number;
}

export interface Court {
  width: number;
  height: number;
  floorY: number;
  ballRadius: number;
  gravity: number;
  minSpeed: number;
  maxSpeed: number;
  spots: readonly CourtSpot[];
  hoop: HoopGeometry;
  /** Horizontal distance from the hoop that marks the three-point line. */
  threePointDistance: number;
  /** Layout scale used for line weights and typography. */
  unit: number;
}

export type EnginePhase = 'idle' | 'aiming' | 'shooting' | 'paused' | 'finished';

export type BasketballEvent =
  | { type: 'launch'; speed: number; three: boolean }
  | { type: 'rim'; x: number; y: number }
  | { type: 'board'; x: number; y: number }
  | { type: 'floor'; x: number; y: number }
  | {
      type: 'basket';
      points: number;
      base: number;
      swish: boolean;
      combo: number;
      three: boolean;
      x: number;
      y: number;
    }
  | { type: 'miss'; x: number; y: number }
  | { type: 'reset'; spot: number }
  | { type: 'finish'; score: number; bestCombo: number; made: number; taken: number };

export interface BasketballOptions {
  /** Deterministic source for the next shooting spot; defaults to Math.random. */
  random?: () => number;
  /** Round length in seconds (default 60, clamped to 1..300). */
  roundSeconds?: number;
}

export const DEFAULT_ROUND_SECONDS = 60;

/** Scoring: 2 or 3 base points, +1 swish, and a capped combo bonus. */
export const SWISH_BONUS = 1;
export const MAX_COMBO_BONUS = 4;
export const COMBO_BONUS_PER_MAKE = 1;

const PHYSICS = {
  gravityPerUnit: 1750,
  ballRadiusPerUnit: 20,
  rimWidthPerUnit: 92,
  rimEdgePerUnit: 5,
  boardHeightPerUnit: 150,
  boardDropPerUnit: 26,
  boardThicknessPerUnit: 10,
  netLengthPerUnit: 74,
  minSpeedPerUnit: 560,
  maxSpeedPerUnit: 1900,
} as const;

const RIM_Y_FRACTION = 0.36;
const FLOOR_Y_FRACTION = 0.94;
const BALL_Y_FRACTION = 0.72;
const HOOP_X_FRACTION = 0.79;
const THREE_POINT_FRACTION = 0.46;
const SPOT_X_FRACTIONS: readonly number[] = [0.52, 0.36, 0.12];

const SUBSTEP_SECONDS = 1 / 240;
const SHOT_TIMEOUT_SECONDS = 3.4;
const MAKE_DELAY_SECONDS = 0.8;
const MISS_DELAY_SECONDS = 0.55;
const MAX_FRAME_SECONDS = 0.05;
const RIM_EVENT_COOLDOWN = 0.12;
const BOARD_EVENT_COOLDOWN = 0.12;
const FLOOR_EVENT_COOLDOWN = 0.15;

const RESTITUTION = {
  wall: 0.55,
  floor: 0.5,
  floorFriction: 0.82,
  rim: 0.62,
  board: 0.55,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Builds a responsive side-view court. The hoop sits at 79% width / 36% height, the
 * floor at 94% height and the ball spots at 72% height, which keeps the arc natural in
 * both portrait and landscape while still fitting the whole shot on screen.
 */
export function createCourt(width: number, height: number): Court {
  const w = Math.max(280, finiteOr(width, 0) > 0 ? width : 360);
  const h = Math.max(300, finiteOr(height, 0) > 0 ? height : 560);
  const unit = clamp(Math.sqrt((w * h) / (1000 * 660)), 0.55, 1.15);

  const ballRadius = PHYSICS.ballRadiusPerUnit * unit;
  const rimWidth = PHYSICS.rimWidthPerUnit * unit;
  const hoopX = w * HOOP_X_FRACTION;
  const rimY = h * RIM_Y_FRACTION;
  const boardX = hoopX + rimWidth / 2;
  const boardTop = Math.max(unit * 8, rimY - PHYSICS.boardHeightPerUnit * unit);
  const boardBottom = rimY + PHYSICS.boardDropPerUnit * unit;
  const boardThickness = PHYSICS.boardThicknessPerUnit * unit;
  const floorY = h * FLOOR_Y_FRACTION;
  const spotY = h * BALL_Y_FRACTION;
  const threePointDistance = w * THREE_POINT_FRACTION;

  const spots: CourtSpot[] = SPOT_X_FRACTIONS.map((fraction, index) => {
    const x = w * fraction;
    return {
      index,
      x,
      y: spotY,
      three: hoopX - x >= threePointDistance,
    };
  });

  return {
    width: w,
    height: h,
    floorY,
    ballRadius,
    gravity: PHYSICS.gravityPerUnit * unit,
    minSpeed: PHYSICS.minSpeedPerUnit * unit,
    maxSpeed: PHYSICS.maxSpeedPerUnit * unit,
    spots,
    threePointDistance,
    unit,
    hoop: {
      x: hoopX,
      y: rimY,
      rimWidth,
      edgeRadius: PHYSICS.rimEdgePerUnit * unit,
      boardX,
      boardTop,
      boardBottom,
      boardThickness,
      netLength: PHYSICS.netLengthPerUnit * unit,
    },
  };
}

export interface TrajectoryOptions {
  maxSeconds?: number;
  stepSeconds?: number;
  maxPoints?: number;
}

/**
 * Samples the gravity-only parabola used for the aiming preview. It intentionally
 * ignores rim/board collisions — it is a direction and power guide, not a prediction
 * of bank shots — and stops at the floor or after `maxSeconds`.
 */
export function predictTrajectory(
  court: Court,
  start: Vec2,
  velocity: Vec2,
  options: TrajectoryOptions = {},
): Vec2[] {
  if (
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(velocity.x) ||
    !Number.isFinite(velocity.y)
  ) {
    return [];
  }

  const maxSeconds = clamp(options.maxSeconds ?? 2.4, 0.1, 5);
  const stepSeconds = clamp(options.stepSeconds ?? 1 / 36, 1 / 240, 0.25);
  const maxPoints = Math.floor(clamp(options.maxPoints ?? 84, 4, 300));
  const floorLimit = court.floorY - court.ballRadius;

  let x = start.x;
  let y = start.y;
  const vx = velocity.x;
  let vy = velocity.y;
  let elapsed = 0;
  const points: Vec2[] = [{ x, y }];

  while (elapsed < maxSeconds && points.length < maxPoints) {
    vy += court.gravity * stepSeconds;
    x += vx * stepSeconds;
    y += vy * stepSeconds;
    elapsed += stepSeconds;
    points.push({ x, y });
    if (y >= floorLimit) break;
    if (x < -court.width || x > court.width * 2) break;
  }

  return points;
}

/** Points awarded for a make at `combo` (the streak after this basket). */
export function scoreForMake(base: number, swish: boolean, combo: number): number {
  const swishBonus = swish ? SWISH_BONUS : 0;
  const comboBonus = Math.min(Math.max(combo - 1, 0) * COMBO_BONUS_PER_MAKE, MAX_COMBO_BONUS);
  return base + swishBonus + comboBonus;
}

interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface ShotState {
  three: boolean;
  contactRim: boolean;
  contactBoard: boolean;
  scored: boolean;
  resolved: boolean;
  elapsed: number;
  lastRimEvent: number;
  lastBoardEvent: number;
  lastFloorEvent: number;
}

export class BasketballEngine {
  private readonly random: () => number;
  private readonly duration: number;
  private courtState: Court;

  private state: EnginePhase = 'idle';
  private stateBeforePause: EnginePhase = 'aiming';
  private timeLeft: number;
  private scoreValue = 0;
  private comboValue = 0;
  private bestComboValue = 0;
  private madeValue = 0;
  private takenValue = 0;
  private spotIndex: number;
  private ballState: BallState;
  private shotState: ShotState | null = null;
  private resolveRemaining = 0;
  private pendingFinish = false;
  private events: BasketballEvent[] = [];

  constructor(court: Court, options: BasketballOptions = {}) {
    this.courtState = court;
    this.random = options.random ?? Math.random;
    this.duration = clamp(finiteOr(options.roundSeconds ?? DEFAULT_ROUND_SECONDS, 60), 1, 300);
    this.timeLeft = this.duration;
    this.spotIndex = court.spots.length > 1 ? 1 : 0;
    this.ballState = this.restingBall();
  }

  get phase(): EnginePhase {
    return this.state;
  }

  get timeRemaining(): number {
    return this.timeLeft;
  }

  get roundSeconds(): number {
    return this.duration;
  }

  get score(): number {
    return this.scoreValue;
  }

  get combo(): number {
    return this.comboValue;
  }

  get bestCombo(): number {
    return this.bestComboValue;
  }

  get shotsMade(): number {
    return this.madeValue;
  }

  get shotsTaken(): number {
    return this.takenValue;
  }

  get court(): Court {
    return this.courtState;
  }

  get currentSpot(): CourtSpot {
    return this.courtState.spots[this.spotIndex] ?? this.fallbackSpot();
  }

  get ballPosition(): Vec2 {
    return { x: this.ballState.x, y: this.ballState.y };
  }

  get ballVelocity(): Vec2 {
    return { x: this.ballState.vx, y: this.ballState.vy };
  }

  /** Replaces the court after a resize. A ball in flight keeps its motion. */
  setCourt(court: Court): void {
    this.courtState = court;
    this.spotIndex = clamp(Math.floor(this.spotIndex), 0, Math.max(0, court.spots.length - 1));
    const active = this.state === 'paused' ? this.stateBeforePause : this.state;
    if (active === 'shooting') {
      this.ballState.x = clamp(
        this.ballState.x,
        court.ballRadius,
        Math.max(court.ballRadius, court.width - court.ballRadius),
      );
      this.ballState.y = Math.min(this.ballState.y, court.floorY - court.ballRadius);
      this.ballState.vx = clamp(this.ballState.vx, -court.maxSpeed, court.maxSpeed);
      this.ballState.vy = clamp(this.ballState.vy, -court.maxSpeed, court.maxSpeed);
    } else {
      this.ballState = this.restingBall();
    }
  }

  /** Starts a fresh round. */
  start(): void {
    this.state = 'aiming';
    this.stateBeforePause = 'aiming';
    this.timeLeft = this.duration;
    this.scoreValue = 0;
    this.comboValue = 0;
    this.bestComboValue = 0;
    this.madeValue = 0;
    this.takenValue = 0;
    this.spotIndex = this.courtState.spots.length > 1 ? 1 : 0;
    this.shotState = null;
    this.resolveRemaining = 0;
    this.pendingFinish = false;
    this.events = [];
    this.ballState = this.restingBall();
  }

  pause(): void {
    if (this.state === 'paused' || this.state === 'idle' || this.state === 'finished') return;
    this.stateBeforePause = this.state;
    this.state = 'paused';
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.state = this.stateBeforePause;
  }

  /**
   * Launches the ball. Returns false when it is not an aiming moment, the velocity is
   * unusable, or the ball is not travelling upwards.
   */
  shoot(velocity: Vec2): boolean {
    if (this.state !== 'aiming' || !this.shotStateFree()) return false;
    const vx = velocity.x;
    const vy = velocity.y;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return false;
    if (vy >= -1) return false;
    const speed = Math.hypot(vx, vy);
    if (!Number.isFinite(speed) || speed < 1) return false;

    const limit = this.courtState.maxSpeed;
    const scale = speed > limit ? limit / speed : 1;
    const spot = this.currentSpot;
    this.ballState = { x: spot.x, y: spot.y, vx: vx * scale, vy: vy * scale };
    this.shotState = {
      three: spot.three,
      contactRim: false,
      contactBoard: false,
      scored: false,
      resolved: false,
      elapsed: 0,
      lastRimEvent: -1,
      lastBoardEvent: -1,
      lastFloorEvent: -1,
    };
    this.state = 'shooting';
    this.takenValue += 1;
    this.emit({ type: 'launch', speed: speed * scale, three: spot.three });
    return true;
  }

  /** Advances the simulation. `deltaMs` is clamped to a sane frame size. */
  update(deltaMs: number): void {
    if (this.state !== 'aiming' && this.state !== 'shooting') return;
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    const dt = Math.min(deltaMs, MAX_FRAME_SECONDS * 1000) / 1000;

    this.timeLeft = Math.max(0, this.timeLeft - dt);

    if (this.state === 'shooting') this.updateShot(dt);

    if (this.state === 'shooting' && this.timeLeft <= 0) this.pendingFinish = true;
    if (this.state === 'aiming' && this.timeLeft <= 0) {
      this.finish();
      return;
    }

    if (this.state === 'shooting' && this.shotState?.resolved) {
      this.resolveRemaining = Math.max(0, this.resolveRemaining - dt);
      if (this.resolveRemaining <= 0) this.resetShot();
    }
  }

  /** Returns and clears queued gameplay events. */
  drainEvents(): BasketballEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  private shotStateFree(): boolean {
    return this.shotState === null;
  }

  private updateShot(dt: number): void {
    const shot = this.shotState;
    if (!shot) return;
    const steps = Math.max(1, Math.ceil(dt / SUBSTEP_SECONDS));
    const step = dt / steps;

    for (let index = 0; index < steps; index += 1) {
      shot.elapsed += step;
      const prevX = this.ballState.x;
      const prevY = this.ballState.y;

      this.ballState.vy += this.courtState.gravity * step;
      this.ballState.x += this.ballState.vx * step;
      this.ballState.y += this.ballState.vy * step;

      this.collideWalls();
      if (!shot.scored) this.collideBoard(shot);
      if (!shot.scored) this.collideRim(shot);
      if (!shot.scored && !shot.resolved) this.checkBasket(shot, prevX, prevY);
      this.collideFloor(shot);

      if (!shot.resolved && shot.elapsed >= SHOT_TIMEOUT_SECONDS) this.resolveMiss(shot);
    }
  }

  private collideWalls(): void {
    const { width, ballRadius } = this.courtState;
    const ball = this.ballState;

    if (ball.x - ballRadius < 0) {
      ball.x = ballRadius;
      if (ball.vx < 0) ball.vx = -ball.vx * RESTITUTION.wall;
    } else if (ball.x + ballRadius > width) {
      ball.x = width - ballRadius;
      if (ball.vx > 0) ball.vx = -ball.vx * RESTITUTION.wall;
    }
  }

  private collideBoard(shot: ShotState): void {
    const hoop = this.courtState.hoop;
    const ball = this.ballState;
    const radius = this.courtState.ballRadius;
    const centreX = hoop.boardX + hoop.boardThickness / 2;
    const closestY = clamp(ball.y, hoop.boardTop, hoop.boardBottom);
    const minDistance = radius + hoop.boardThickness / 2;
    const dx = ball.x - centreX;
    const dy = ball.y - closestY;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq >= minDistance * minDistance) return;

    const distance = Math.sqrt(distanceSq) || 0.0001;
    const nx = dx / distance;
    const ny = dy / distance;
    ball.x = centreX + nx * minDistance;
    ball.y = closestY + ny * minDistance;

    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + RESTITUTION.board) * vn * nx;
      ball.vy -= (1 + RESTITUTION.board) * vn * ny;
    }

    shot.contactBoard = true;
    if (shot.elapsed - shot.lastBoardEvent >= BOARD_EVENT_COOLDOWN) {
      shot.lastBoardEvent = shot.elapsed;
      this.emit({ type: 'board', x: ball.x, y: ball.y });
    }
  }

  private collideRim(shot: ShotState): void {
    const hoop = this.courtState.hoop;
    const ball = this.ballState;
    const radius = this.courtState.ballRadius;
    const minDistance = radius + hoop.edgeRadius;
    const half = hoop.rimWidth / 2;

    for (const edgeX of [hoop.x - half, hoop.x + half]) {
      const dx = ball.x - edgeX;
      const dy = ball.y - hoop.y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq >= minDistance * minDistance) continue;

      const distance = Math.sqrt(distanceSq) || 0.0001;
      const nx = dx / distance;
      const ny = dy / distance;
      ball.x = edgeX + nx * minDistance;
      ball.y = hoop.y + ny * minDistance;

      const vn = ball.vx * nx + ball.vy * ny;
      if (vn < 0) {
        ball.vx -= (1 + RESTITUTION.rim) * vn * nx;
        ball.vy -= (1 + RESTITUTION.rim) * vn * ny;
      }

      shot.contactRim = true;
      if (shot.elapsed - shot.lastRimEvent >= RIM_EVENT_COOLDOWN) {
        shot.lastRimEvent = shot.elapsed;
        this.emit({ type: 'rim', x: ball.x, y: ball.y });
      }
    }
  }

  private checkBasket(shot: ShotState, prevX: number, prevY: number): void {
    if (shot.scored || shot.resolved) return;
    const hoop = this.courtState.hoop;
    if (this.ballState.vy <= 0) return;
    if (!(prevY <= hoop.y && this.ballState.y > hoop.y)) return;

    const dy = this.ballState.y - prevY;
    const t = dy > 1e-9 ? (hoop.y - prevY) / dy : 1;
    const crossX = prevX + (this.ballState.x - prevX) * t;
    const margin = this.courtState.ballRadius * 0.22;
    const half = hoop.rimWidth / 2;
    if (crossX <= hoop.x - half + margin || crossX >= hoop.x + half - margin) return;

    const swish = !shot.contactRim && !shot.contactBoard;
    shot.scored = true;
    shot.resolved = true;
    this.comboValue += 1;
    this.bestComboValue = Math.max(this.bestComboValue, this.comboValue);
    this.madeValue += 1;

    const base = shot.three ? 3 : 2;
    const points = scoreForMake(base, swish, this.comboValue);
    this.scoreValue += points;
    this.resolveRemaining = MAKE_DELAY_SECONDS;

    this.emit({
      type: 'basket',
      points,
      base,
      swish,
      combo: this.comboValue,
      three: shot.three,
      x: crossX,
      y: hoop.y,
    });
  }

  private collideFloor(shot: ShotState): void {
    const { floorY, ballRadius } = this.courtState;
    const ball = this.ballState;
    if (ball.y + ballRadius < floorY) return;

    ball.y = floorY - ballRadius;
    if (ball.vy <= 0) return;

    ball.vy = -ball.vy * RESTITUTION.floor;
    ball.vx *= RESTITUTION.floorFriction;
    if (Math.hypot(ball.vx, ball.vy) < 24) {
      ball.vx = 0;
      ball.vy = 0;
    }

    if (shot.elapsed - shot.lastFloorEvent >= FLOOR_EVENT_COOLDOWN) {
      shot.lastFloorEvent = shot.elapsed;
      this.emit({ type: 'floor', x: ball.x, y: floorY });
    }
    if (!shot.resolved) this.resolveMiss(shot);
  }

  private resolveMiss(shot: ShotState): void {
    if (shot.resolved) return;
    shot.resolved = true;
    shot.scored = false;
    this.comboValue = 0;
    this.resolveRemaining = MISS_DELAY_SECONDS;
    this.emit({ type: 'miss', x: this.ballState.x, y: this.ballState.y });
  }

  private resetShot(): void {
    this.shotState = null;
    this.resolveRemaining = 0;
    if (this.pendingFinish || this.timeLeft <= 0) {
      this.finish();
      return;
    }
    this.spotIndex = this.pickNextSpot();
    this.ballState = this.restingBall();
    this.state = 'aiming';
    this.emit({ type: 'reset', spot: this.spotIndex });
  }

  private finish(): void {
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.shotState = null;
    this.resolveRemaining = 0;
    this.pendingFinish = false;
    this.ballState = this.restingBall();
    this.emit({
      type: 'finish',
      score: this.scoreValue,
      bestCombo: this.bestComboValue,
      made: this.madeValue,
      taken: this.takenValue,
    });
  }

  private pickNextSpot(): number {
    const count = this.courtState.spots.length;
    if (count <= 1) return 0;
    const raw = this.random();
    const value = Number.isFinite(raw) ? clamp(raw, 0, 0.999999) : 0;
    let index = Math.floor(value * (count - 1));
    if (index >= this.spotIndex) index += 1;
    return Math.min(index, count - 1);
  }

  private restingBall(): BallState {
    const spot = this.courtState.spots[this.spotIndex] ?? this.fallbackSpot();
    return { x: spot.x, y: spot.y, vx: 0, vy: 0 };
  }

  private fallbackSpot(): CourtSpot {
    return {
      index: 0,
      x: this.courtState.width / 2,
      y: this.courtState.height * BALL_Y_FRACTION,
      three: false,
    };
  }

  private emit(event: BasketballEvent): void {
    this.events.push(event);
  }
}
