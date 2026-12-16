/**
 * Pure rules for Pinball (弹珠台).
 *
 * The cabinet is a fixed logical 460×820 table with y pointing down. Walls, bumpers,
 * target lights, kick pads, both flippers, gravity, scoring and the three-ball state
 * machine all live here so the whole simulation is deterministic (given an injected RNG)
 * and unit-testable in Node. The Canvas renderer only maps logical coordinates to the
 * screen; the game layer owns input, sound and storage.
 *
 * Table layout (logical units):
 *
 *      ┌──────────── rounded top ────────────┐
 *      │            bumpers / targets        │  ← launch lane at the right edge
 *      │                 ○                   │
 *      │      ○          ○          ○        │
 *      │          ●          ●               │
 *      │              kick pads              │
 *      │      ╱            right flipper     │
 *      │  left flipper                       │
 *      └──────────── drain ──────────────────┘
 */

export const TABLE_WIDTH = 460;
export const TABLE_HEIGHT = 820;
export const TABLE_ASPECT = TABLE_WIDTH / TABLE_HEIGHT;

export const BALL_RADIUS = 12;
/** Downward acceleration in logical units per second squared. */
export const GRAVITY = 1150;
/** Exponential air drag applied to the ball each second. */
export const AIR_DRAG = 0.22;
export const MAX_BALL_SPEED = 1800;
/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics sub-step; keeps the fastest ball well below one radius per step. */
export const MAX_SUBSTEP = 1 / 240;

export const WALL_RESTITUTION = 0.62;
export const WALL_LEFT = 24;
export const WALL_RIGHT = 436;
export const WALL_TOP = 56;
export const WALL_BOTTOM = 780;
export const CORNER_RADIUS = 80;
export const TOP_WALL_START = 104;
export const TOP_WALL_END = 356;

export const LANE_WALL_X = 380;
export const LANE_TOP_Y = 280;
export const LANE_BOTTOM_Y = 780;
export const LAUNCH_X = 408;
export const LAUNCH_Y = 752;
/** A ball falling back into the lane below this line is returned to the plunger. */
export const LANE_RETURN_Y = 764;
export const LAUNCH_MIN_SPEED = 1350;
export const LAUNCH_MAX_SPEED = 1750;
export const LAUNCH_SPREAD = 26;
/** Seconds of holding the launch button to reach full power. */
export const CHARGE_TIME = 0.9;

export const FLIPPER_LENGTH = 80;
export const FLIPPER_RADIUS = 11;
/** Left flipper angles; the right flipper is mirrored around π. */
export const FLIPPER_REST_ANGLE = 0.55;
export const FLIPPER_ACTIVE_ANGLE = -0.55;
export const FLIPPER_SPEED = 15;
export const FLIPPER_RESTITUTION = 0.42;
export const FLIPPER_KICK = 600;

export const BUMPER_RADIUS = 24;
export const BUMPER_RESTITUTION = 0.72;
export const BUMPER_KICK = 330;
export const BUMPER_POINTS = 100;
export const BUMPER_COOLDOWN = 0.12;

export const TARGET_RADIUS = 13;
export const TARGET_RESTITUTION = 0.6;
export const TARGET_KICK = 150;
export const TARGET_POINTS = 300;
export const LIT_TARGET_POINTS = 100;
export const TARGET_BONUS = 2000;
export const TARGET_COOLDOWN = 0.15;

export const PAD_RADIUS = 22;
export const PAD_RESTITUTION = 0.55;
export const PAD_KICK = 430;
export const PAD_POINTS = 60;
export const PAD_COOLDOWN = 0.15;

export const BALLS_PER_GAME = 3;
/** A ball whose centre passes this line below the flippers is lost. */
export const DRAIN_Y = 800;
export const STUCK_SPEED = 26;
export const STUCK_TIME = 2.2;
export const STUCK_KICK_X = 170;
export const STUCK_KICK_Y = -320;

export const BEST_MAX = 99_999_999;

export interface Point {
  x: number;
  y: number;
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface BumperDef extends Point {
  id: number;
  radius: number;
}

export interface TargetDef extends Point {
  id: number;
  radius: number;
}

export interface PadDef extends Point {
  id: number;
  radius: number;
}

function arcSegments(
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
  steps: number,
): WallSegment[] {
  const segments: WallSegment[] = [];
  let prevX = cx + Math.cos(from) * radius;
  let prevY = cy + Math.sin(from) * radius;
  for (let index = 1; index <= steps; index += 1) {
    const angle = from + ((to - from) * index) / steps;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    segments.push({ x1: prevX, y1: prevY, x2: x, y2: y });
    prevX = x;
    prevY = y;
  }
  return segments;
}

const LEFT_ARC = arcSegments(
  TOP_WALL_START,
  WALL_TOP + CORNER_RADIUS,
  CORNER_RADIUS,
  Math.PI,
  Math.PI * 1.5,
  10,
);
const RIGHT_ARC = arcSegments(
  TOP_WALL_END,
  WALL_TOP + CORNER_RADIUS,
  CORNER_RADIUS,
  Math.PI * 1.5,
  Math.PI * 2,
  10,
);

/** Static boundary, including the right launch lane and its closed bottom. */
export const TABLE_WALLS: readonly WallSegment[] = Object.freeze([
  ...LEFT_ARC,
  { x1: TOP_WALL_START, y1: WALL_TOP, x2: TOP_WALL_END, y2: WALL_TOP },
  ...RIGHT_ARC,
  { x1: WALL_LEFT, y1: WALL_TOP + CORNER_RADIUS, x2: WALL_LEFT, y2: WALL_BOTTOM },
  { x1: WALL_RIGHT, y1: WALL_TOP + CORNER_RADIUS, x2: WALL_RIGHT, y2: LANE_BOTTOM_Y },
  { x1: LANE_WALL_X, y1: LANE_TOP_Y, x2: LANE_WALL_X, y2: LANE_BOTTOM_Y },
  { x1: LANE_WALL_X, y1: LANE_BOTTOM_Y, x2: WALL_RIGHT, y2: LANE_BOTTOM_Y },
]);

export const BUMPERS: readonly BumperDef[] = Object.freeze([
  { id: 0, x: 150, y: 252, radius: BUMPER_RADIUS },
  { id: 1, x: 230, y: 198, radius: BUMPER_RADIUS },
  { id: 2, x: 310, y: 252, radius: BUMPER_RADIUS },
]);

export const TARGETS: readonly TargetDef[] = Object.freeze([
  { id: 0, x: 104, y: 372, radius: TARGET_RADIUS },
  { id: 1, x: 230, y: 398, radius: TARGET_RADIUS },
  { id: 2, x: 356, y: 372, radius: TARGET_RADIUS },
]);

export const KICK_PADS: readonly PadDef[] = Object.freeze([
  { id: 0, x: 92, y: 598, radius: PAD_RADIUS },
  { id: 1, x: 344, y: 598, radius: PAD_RADIUS },
]);

export const LEFT_FLIPPER_PIVOT: Point = Object.freeze({ x: 140, y: 690 });
export const RIGHT_FLIPPER_PIVOT: Point = Object.freeze({ x: 320, y: 690 });

export type FlipperSide = 'left' | 'right';
export type PinballStatus = 'ready' | 'launch' | 'playing' | 'gameover';

export interface Ball extends Point {
  vx: number;
  vy: number;
}

export interface Flipper {
  side: FlipperSide;
  pivotX: number;
  pivotY: number;
  angle: number;
  pressed: boolean;
  angularVelocity: number;
}

export interface PinballState {
  status: PinballStatus;
  score: number;
  ballsLeft: number;
  /** 1-based index of the ball currently in play (or waiting at the plunger). */
  ballNumber: number;
  ball: Ball | null;
  flippers: { left: Flipper; right: Flipper };
  litTargets: boolean[];
  /** True while the launch button / space bar is held. */
  charging: boolean;
  /** Current charge in [0, 1]. */
  launchPower: number;
  /** Simulated seconds inside the current game. */
  time: number;
}

export type PinballEvent =
  | { type: 'serve'; ballNumber: number; ballsLeft: number }
  | { type: 'launch'; power: number; speed: number }
  | { type: 'wall-bounce'; x: number; y: number; impact: number }
  | { type: 'bumper-hit'; id: number; x: number; y: number; points: number; score: number }
  | {
      type: 'target-hit';
      id: number;
      x: number;
      y: number;
      points: number;
      bonus: number;
      score: number;
      lit: boolean;
    }
  | { type: 'pad-hit'; id: number; x: number; y: number; points: number; score: number }
  | { type: 'flipper-hit'; side: FlipperSide; x: number; y: number; speed: number }
  | { type: 'lane-return'; ballsLeft: number }
  | { type: 'drain'; ballNumber: number; ballsLeft: number }
  | { type: 'game-over'; score: number; ballsPlayed: number }
  | { type: 'nudge'; x: number; y: number };

export interface PinballOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export interface Collision {
  hit: boolean;
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** Speed of the ball towards the surface before the bounce. */
  impact: number;
}

const NO_HIT: Collision = { hit: false, x: 0, y: 0, nx: 0, ny: 0, impact: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampPower(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

/** Launch speed for a charge level in [0, 1]. */
export function launchSpeed(power: number): number {
  return LAUNCH_MIN_SPEED + (LAUNCH_MAX_SPEED - LAUNCH_MIN_SPEED) * clampPower(power);
}

export function flipperRestAngle(side: FlipperSide): number {
  return side === 'left' ? FLIPPER_REST_ANGLE : Math.PI - FLIPPER_REST_ANGLE;
}

export function flipperActiveAngle(side: FlipperSide): number {
  return side === 'left' ? FLIPPER_ACTIVE_ANGLE : Math.PI - FLIPPER_ACTIVE_ANGLE;
}

export function flipperTip(flipper: Flipper): Point {
  return {
    x: flipper.pivotX + Math.cos(flipper.angle) * FLIPPER_LENGTH,
    y: flipper.pivotY + Math.sin(flipper.angle) * FLIPPER_LENGTH,
  };
}

export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): Point {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;
  if (lengthSq <= 1e-9) return { x: ax, y: ay };
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lengthSq, 0, 1);
  return { x: ax + abx * t, y: ay + aby * t };
}

/** Resolves a ball against a thin wall segment in place. */
export function collideSegment(
  ball: Ball,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  restitution: number = WALL_RESTITUTION,
): Collision {
  const closest = closestPointOnSegment(ball.x, ball.y, ax, ay, bx, by);
  const dx = ball.x - closest.x;
  const dy = ball.y - closest.y;
  let distance = Math.hypot(dx, dy);
  if (distance >= BALL_RADIUS) return NO_HIT;

  let nx: number;
  let ny: number;
  if (distance < 1e-6) {
    const length = Math.hypot(bx - ax, by - ay);
    if (length > 1e-6) {
      nx = -(by - ay) / length;
      ny = (bx - ax) / length;
    } else {
      nx = 0;
      ny = -1;
    }
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > 1e-6 && nx * ball.vx + ny * ball.vy > 0) {
      nx = -nx;
      ny = -ny;
    } else {
      const towardCenterX = TABLE_WIDTH / 2 - closest.x;
      const towardCenterY = TABLE_HEIGHT / 2 - closest.y;
      const centerLength = Math.hypot(towardCenterX, towardCenterY) || 1;
      nx = towardCenterX / centerLength;
      ny = towardCenterY / centerLength;
    }
    distance = 0;
  } else {
    nx = dx / distance;
    ny = dy / distance;
  }

  ball.x = closest.x + nx * (BALL_RADIUS + 0.01);
  ball.y = closest.y + ny * (BALL_RADIUS + 0.01);

  const normalSpeed = ball.vx * nx + ball.vy * ny;
  if (normalSpeed >= 0) {
    return { hit: true, x: closest.x, y: closest.y, nx, ny, impact: 0 };
  }
  const impact = -normalSpeed;
  const impulse = -(1 + restitution) * normalSpeed;
  ball.vx += impulse * nx;
  ball.vy += impulse * ny;
  return { hit: true, x: closest.x, y: closest.y, nx, ny, impact };
}

/** Resolves a ball against a static circular post, optionally kicking it outwards. */
export function collideCircle(
  ball: Ball,
  cx: number,
  cy: number,
  radius: number,
  restitution: number,
  kick = 0,
): Collision {
  const minDistance = BALL_RADIUS + radius;
  const dx = ball.x - cx;
  const dy = ball.y - cy;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq >= minDistance * minDistance) return NO_HIT;

  let distance = Math.sqrt(distanceSq);
  let nx: number;
  let ny: number;
  if (distance < 1e-6) {
    nx = 0;
    ny = -1;
    distance = 0;
  } else {
    nx = dx / distance;
    ny = dy / distance;
  }

  ball.x = cx + nx * (minDistance + 0.01);
  ball.y = cy + ny * (minDistance + 0.01);

  const normalSpeed = ball.vx * nx + ball.vy * ny;
  let impact = 0;
  if (normalSpeed < 0) {
    impact = -normalSpeed;
    const impulse = -(1 + restitution) * normalSpeed;
    ball.vx += impulse * nx;
    ball.vy += impulse * ny;
  }

  if (kick > 0) {
    const outward = ball.vx * nx + ball.vy * ny;
    if (outward < kick) {
      ball.vx += (kick - outward) * nx;
      ball.vy += (kick - outward) * ny;
    }
  }

  return { hit: true, x: cx, y: cy, nx, ny, impact };
}

/** Resolves a ball against a moving flipper capsule, including the swing impulse. */
export function collideFlipper(ball: Ball, flipper: Flipper): Collision {
  const tip = flipperTip(flipper);
  const closest = closestPointOnSegment(
    ball.x,
    ball.y,
    flipper.pivotX,
    flipper.pivotY,
    tip.x,
    tip.y,
  );
  const minDistance = BALL_RADIUS + FLIPPER_RADIUS;
  const dx = ball.x - closest.x;
  const dy = ball.y - closest.y;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq >= minDistance * minDistance) return NO_HIT;

  const distance = Math.sqrt(distanceSq);
  let nx: number;
  let ny: number;
  if (distance < 1e-6) {
    const length = Math.hypot(tip.x - flipper.pivotX, tip.y - flipper.pivotY) || 1;
    nx = -(tip.y - flipper.pivotY) / length;
    ny = (tip.x - flipper.pivotX) / length;
  } else {
    nx = dx / distance;
    ny = dy / distance;
  }

  ball.x = closest.x + nx * (minDistance + 0.01);
  ball.y = closest.y + ny * (minDistance + 0.01);

  const armX = closest.x - flipper.pivotX;
  const armY = closest.y - flipper.pivotY;
  const omega = flipper.angularVelocity;
  const surfaceVx = -omega * armY;
  const surfaceVy = omega * armX;
  const relativeX = ball.vx - surfaceVx;
  const relativeY = ball.vy - surfaceVy;
  const normalSpeed = relativeX * nx + relativeY * ny;
  const impact = normalSpeed < 0 ? -normalSpeed : 0;

  if (normalSpeed < 0) {
    const impulse = -(1 + FLIPPER_RESTITUTION) * normalSpeed;
    ball.vx += impulse * nx;
    ball.vy += impulse * ny;

    const surfaceAlongNormal = surfaceVx * nx + surfaceVy * ny;
    if (surfaceAlongNormal > 0) {
      const scale = Math.min(1, surfaceAlongNormal / (FLIPPER_SPEED * FLIPPER_LENGTH * 0.5));
      const boost = FLIPPER_KICK * scale;
      ball.vx += nx * boost;
      ball.vy += ny * boost;
    }
  }

  return { hit: true, x: closest.x, y: closest.y, nx, ny, impact };
}

function createFlipper(side: FlipperSide): Flipper {
  const pivot = side === 'left' ? LEFT_FLIPPER_PIVOT : RIGHT_FLIPPER_PIVOT;
  return {
    side,
    pivotX: pivot.x,
    pivotY: pivot.y,
    angle: flipperRestAngle(side),
    pressed: false,
    angularVelocity: 0,
  };
}

function createState(): PinballState {
  return {
    status: 'ready',
    score: 0,
    ballsLeft: BALLS_PER_GAME,
    ballNumber: 0,
    ball: null,
    flippers: { left: createFlipper('left'), right: createFlipper('right') },
    litTargets: TARGETS.map(() => false),
    charging: false,
    launchPower: 0,
    time: 0,
  };
}

function toScore(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') value = raw;
  else if (typeof raw === 'string' && raw.trim() !== '') value = Number(raw);
  else return 0;
  if (!Number.isFinite(value)) return 0;
  return clamp(Math.floor(value), 0, BEST_MAX);
}

/** Coerces untrusted storage data into a usable high score. */
export function sanitizeBest(raw: unknown): number {
  return toScore(raw);
}

export function isNewBest(score: number, best: number): boolean {
  if (!Number.isFinite(score)) return false;
  const floorScore = Math.floor(score);
  return floorScore > 0 && floorScore > toScore(best);
}

export function mergeBest(best: number, score: number): number {
  return Math.max(toScore(best), toScore(score));
}

export class PinballEngine {
  state: PinballState;
  private readonly rng: () => number;
  private events: PinballEvent[] = [];
  private readonly bumperCooldown: number[];
  private readonly targetCooldown: number[];
  private readonly padCooldown: number[];
  private stuckTime = 0;

  constructor(options: PinballOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.bumperCooldown = BUMPERS.map(() => 0);
    this.targetCooldown = TARGETS.map(() => 0);
    this.padCooldown = KICK_PADS.map(() => 0);
    this.state = createState();
  }

  get status(): PinballStatus {
    return this.state.status;
  }

  /** Resets to the idle start screen and clears pending events. */
  reset(): void {
    this.state = createState();
    this.events = [];
    this.bumperCooldown.fill(0);
    this.targetCooldown.fill(0);
    this.padCooldown.fill(0);
    this.stuckTime = 0;
  }

  /** Starts a fresh three-ball game and places the first ball at the plunger. */
  start(): void {
    this.reset();
    this.state.ballNumber = 1;
    this.state.status = 'launch';
    this.serve();
  }

  setFlipper(side: FlipperSide, pressed: boolean): void {
    const flipper = this.state.flippers[side];
    if (flipper.pressed === pressed) return;
    flipper.pressed = pressed;
  }

  /** Starts charging the launch spring while waiting at the plunger. */
  beginCharge(): void {
    if (this.state.status !== 'launch') return;
    this.state.charging = true;
    this.state.launchPower = 0;
  }

  /**
   * Releases the spring. A tap launches at minimum power; holding charges up to the
   * maximum. Returns false when the ball is not waiting at the plunger.
   */
  launch(power: number = this.state.launchPower): boolean {
    const state = this.state;
    if (state.status !== 'launch' || !state.ball) return false;
    const charge = clampPower(power);
    const speed = launchSpeed(charge);
    state.ball.vx = (this.rng() * 2 - 1) * LAUNCH_SPREAD;
    state.ball.vy = -speed;
    state.status = 'playing';
    state.charging = false;
    state.launchPower = 0;
    this.events.push({ type: 'launch', power: charge, speed });
    return true;
  }

  /** Advances the simulation and returns everything that happened. */
  update(delta: number): PinballEvent[] {
    if (!Number.isFinite(delta)) return this.drainEvents();
    const dt = clamp(delta, 0, MAX_FRAME_DT);
    const state = this.state;

    if (dt <= 0) return this.drainEvents();

    if (state.status === 'launch' && state.charging) {
      state.launchPower = Math.min(1, state.launchPower + dt / CHARGE_TIME);
    }
    if (state.status === 'ready' || state.status === 'gameover') {
      return this.drainEvents();
    }

    state.time += dt;
    this.decrementCooldowns(dt);

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.updateFlipper(state.flippers.left, step);
      this.updateFlipper(state.flippers.right, step);
      if (state.status === 'playing') {
        this.stepBall(step);
        if (state.status !== 'playing' && state.status !== 'launch') break;
      }
      remaining -= step;
    }

    return this.drainEvents();
  }

  drainEvents(): PinballEvent[] {
    if (this.events.length === 0) return [];
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Current speed of the ball in play, used by the UI for effects. */
  get ballSpeed(): number {
    const ball = this.state.ball;
    if (!ball) return 0;
    return Math.hypot(ball.vx, ball.vy);
  }

  private serve(): void {
    const state = this.state;
    state.ball = { x: LAUNCH_X, y: LAUNCH_Y, vx: 0, vy: 0 };
    state.status = 'launch';
    state.charging = false;
    state.launchPower = 0;
    this.stuckTime = 0;
    this.events.push({
      type: 'serve',
      ballNumber: state.ballNumber,
      ballsLeft: state.ballsLeft,
    });
  }

  private updateFlipper(flipper: Flipper, dt: number): void {
    const target = flipper.pressed
      ? flipperActiveAngle(flipper.side)
      : flipperRestAngle(flipper.side);
    const maxStep = FLIPPER_SPEED * dt;
    const delta = target - flipper.angle;
    if (Math.abs(delta) <= 1e-9) {
      flipper.angle = target;
      flipper.angularVelocity = 0;
      return;
    }
    const movement = Math.sign(delta) * Math.min(Math.abs(delta), maxStep);
    flipper.angle += movement;
    flipper.angularVelocity = movement / dt;
  }

  private decrementCooldowns(dt: number): void {
    for (let index = 0; index < this.bumperCooldown.length; index += 1) {
      this.bumperCooldown[index] = Math.max(0, (this.bumperCooldown[index] ?? 0) - dt);
    }
    for (let index = 0; index < this.targetCooldown.length; index += 1) {
      this.targetCooldown[index] = Math.max(0, (this.targetCooldown[index] ?? 0) - dt);
    }
    for (let index = 0; index < this.padCooldown.length; index += 1) {
      this.padCooldown[index] = Math.max(0, (this.padCooldown[index] ?? 0) - dt);
    }
  }

  private stepBall(dt: number): void {
    const state = this.state;
    const ball = state.ball;
    if (!ball) return;

    const drag = Math.exp(-AIR_DRAG * dt);
    ball.vy += GRAVITY * dt;
    ball.vx *= drag;
    ball.vy *= drag;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    for (const wall of TABLE_WALLS) {
      const collision = collideSegment(ball, wall.x1, wall.y1, wall.x2, wall.y2);
      if (collision.hit && collision.impact > 220) {
        this.events.push({
          type: 'wall-bounce',
          x: collision.x,
          y: collision.y,
          impact: collision.impact,
        });
      }
    }

    for (const bumper of BUMPERS) {
      const collision = collideCircle(
        ball,
        bumper.x,
        bumper.y,
        bumper.radius,
        BUMPER_RESTITUTION,
        BUMPER_KICK,
      );
      if (!collision.hit) continue;
      if ((this.bumperCooldown[bumper.id] ?? 0) > 0) continue;
      this.bumperCooldown[bumper.id] = BUMPER_COOLDOWN;
      state.score += BUMPER_POINTS;
      this.events.push({
        type: 'bumper-hit',
        id: bumper.id,
        x: bumper.x,
        y: bumper.y,
        points: BUMPER_POINTS,
        score: state.score,
      });
    }

    for (const target of TARGETS) {
      const collision = collideCircle(
        ball,
        target.x,
        target.y,
        target.radius,
        TARGET_RESTITUTION,
        TARGET_KICK,
      );
      if (!collision.hit) continue;
      if ((this.targetCooldown[target.id] ?? 0) > 0) continue;
      this.targetCooldown[target.id] = TARGET_COOLDOWN;
      this.hitTarget(target);
    }

    for (const pad of KICK_PADS) {
      const collision = collideCircle(ball, pad.x, pad.y, pad.radius, PAD_RESTITUTION, PAD_KICK);
      if (!collision.hit) continue;
      if ((this.padCooldown[pad.id] ?? 0) > 0) continue;
      this.padCooldown[pad.id] = PAD_COOLDOWN;
      state.score += PAD_POINTS;
      this.events.push({
        type: 'pad-hit',
        id: pad.id,
        x: pad.x,
        y: pad.y,
        points: PAD_POINTS,
        score: state.score,
      });
    }

    const leftHit = collideFlipper(ball, state.flippers.left);
    if (leftHit.hit && leftHit.impact > 90) {
      this.events.push({
        type: 'flipper-hit',
        side: 'left',
        x: leftHit.x,
        y: leftHit.y,
        speed: leftHit.impact,
      });
    }
    const rightHit = collideFlipper(ball, state.flippers.right);
    if (rightHit.hit && rightHit.impact > 90) {
      this.events.push({
        type: 'flipper-hit',
        side: 'right',
        x: rightHit.x,
        y: rightHit.y,
        speed: rightHit.impact,
      });
    }

    this.capSpeed(ball);
    if (!Number.isFinite(ball.x) || !Number.isFinite(ball.y)) {
      this.drainBall();
      return;
    }

    if (ball.x > LANE_WALL_X && ball.y > LANE_RETURN_Y && ball.vy > 0) {
      state.ball = { x: LAUNCH_X, y: LAUNCH_Y, vx: 0, vy: 0 };
      state.status = 'launch';
      state.charging = false;
      state.launchPower = 0;
      this.stuckTime = 0;
      this.events.push({ type: 'lane-return', ballsLeft: state.ballsLeft });
      return;
    }

    if (ball.y > DRAIN_Y || ball.x < -40 || ball.x > TABLE_WIDTH + 40) {
      this.drainBall();
      return;
    }

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed < STUCK_SPEED) {
      this.stuckTime += dt;
      if (this.stuckTime > STUCK_TIME) {
        ball.vx += (this.rng() * 2 - 1) * STUCK_KICK_X;
        ball.vy = STUCK_KICK_Y;
        this.stuckTime = 0;
        this.events.push({ type: 'nudge', x: ball.x, y: ball.y });
      }
    } else {
      this.stuckTime = 0;
    }
  }

  private hitTarget(target: TargetDef): void {
    const state = this.state;
    const wasLit = state.litTargets[target.id] ?? false;
    const points = wasLit ? LIT_TARGET_POINTS : TARGET_POINTS;
    state.score += points;
    state.litTargets[target.id] = true;

    let bonus = 0;
    if (!wasLit && state.litTargets.every(Boolean)) {
      bonus = TARGET_BONUS;
      state.score += bonus;
      state.litTargets.fill(false);
    }
    this.events.push({
      type: 'target-hit',
      id: target.id,
      x: target.x,
      y: target.y,
      points,
      bonus,
      score: state.score,
      lit: !wasLit,
    });
  }

  private drainBall(): void {
    const state = this.state;
    state.ball = null;
    state.charging = false;
    state.launchPower = 0;
    state.ballsLeft = Math.max(0, state.ballsLeft - 1);
    this.stuckTime = 0;
    this.events.push({
      type: 'drain',
      ballNumber: state.ballNumber,
      ballsLeft: state.ballsLeft,
    });

    if (state.ballsLeft > 0) {
      state.ballNumber += 1;
      this.serve();
    } else {
      state.status = 'gameover';
      const left = state.flippers.left;
      const right = state.flippers.right;
      left.pressed = false;
      right.pressed = false;
      left.angle = flipperRestAngle('left');
      right.angle = flipperRestAngle('right');
      left.angularVelocity = 0;
      right.angularVelocity = 0;
      this.events.push({
        type: 'game-over',
        score: state.score,
        ballsPlayed: BALLS_PER_GAME,
      });
    }
  }

  private capSpeed(ball: Ball): void {
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > MAX_BALL_SPEED) {
      const scale = MAX_BALL_SPEED / speed;
      ball.vx *= scale;
      ball.vy *= scale;
    }
  }
}
