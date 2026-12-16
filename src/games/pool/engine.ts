/**
 * Pure rules for Pool (台球挑战).
 *
 * The table is 1000 × 500 logical units with six pockets: four corners and the middle of
 * each long rail. The cue ball starts on the break spot and nine numbered object balls are
 * racked in a diamond. Each shot is a cue-ball impulse; balls then roll with exponential
 * friction, exchange momentum in equal-mass elastic collisions and bounce off the cushions.
 *
 * The engine is deterministic, DOM-free and time-driven through `advance(dt)`, which returns
 * a list of events (cushions, ball contacts, pockets, fouls, clear) so the UI layer can add
 * sound and particles without the rules knowing anything about rendering.
 */

export const TABLE_WIDTH = 1000;
export const TABLE_HEIGHT = 500;
export const BALL_RADIUS = 11;
export const POCKET_RADIUS = 23;

export const CUE_BALL_ID = 0;
export const TARGET_BALL_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const BREAK_SPOT = { x: 250, y: TABLE_HEIGHT / 2 } as const;
export const RACK_APEX = { x: 690, y: TABLE_HEIGHT / 2 } as const;

/** Shot speed in table units per second at full power. */
export const MAX_SHOT_SPEED = 1850;
/** A deliberately soft tap is still a real shot. */
export const MIN_SHOT_SPEED = 260;
/** Fraction of velocity kept after one second of rolling friction. */
export const FRICTION_PER_SECOND = 0.28;
/** Balls below this speed come to rest. */
export const STOP_SPEED = 8;
export const BALL_RESTITUTION = 0.95;
export const CUSHION_RESTITUTION = 0.82;
/** Physics sub-step: at max speed a ball moves < 8 units, well under its diameter. */
export const PHYSICS_STEP = 1 / 240;
export const MAX_SUBSTEPS = 48;

export interface Point {
  x: number;
  y: number;
}

export type PoolStatus = 'idle' | 'aiming' | 'shooting' | 'finished';

export interface Ball {
  /** 0 = cue ball, 1–9 = object balls. */
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pocketed: boolean;
}

export interface Pocket {
  id: number;
  x: number;
  y: number;
  corner: boolean;
}

export const POCKETS: readonly Pocket[] = [
  { id: 0, x: 0, y: 0, corner: true },
  { id: 1, x: TABLE_WIDTH / 2, y: 0, corner: false },
  { id: 2, x: TABLE_WIDTH, y: 0, corner: true },
  { id: 3, x: 0, y: TABLE_HEIGHT, corner: true },
  { id: 4, x: TABLE_WIDTH / 2, y: TABLE_HEIGHT, corner: false },
  { id: 5, x: TABLE_WIDTH, y: TABLE_HEIGHT, corner: true },
];

export type PoolEvent =
  | { type: 'cushion'; x: number; y: number; speed: number }
  | { type: 'ball'; x: number; y: number; speed: number }
  | { type: 'pocket'; ballId: number; x: number; y: number }
  | { type: 'foul'; x: number; y: number }
  | { type: 'clear'; strokes: number; fouls: number };

export interface PoolOptions {
  /** Injected source for the tiny rack jitter; omit for a perfectly fixed rack. */
  random?: () => number;
}

export interface AimPreview {
  from: Point;
  end: Point;
  hitBallId: number | null;
  hitPoint: Point | null;
  bounce: { from: Point; to: Point } | null;
}

/** Minimum speed change that is worth a sound / spark. */
const MIN_EVENT_SPEED = 26;

const RACK_GAP = 23.6;
const RACK_ROW_STEP = (RACK_GAP * Math.sqrt(3)) / 2;
const RACK_JITTER = 0.7;
const RACK_NUMBERS: readonly (readonly number[])[] = [
  [1],
  [2, 3],
  [4, 9, 5],
  [6, 7],
  [8],
];

const CUE_RESET_MARGIN = BALL_RADIUS + 2;
const CUE_RESET_MIN_DISTANCE = BALL_RADIUS * 2 + 1;
const CUE_RESET_RING = 16;
const CUE_RESET_RINGS = 14;
const CUE_RESET_MAX_X = 360;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Standard nine-ball diamond rack; the apex points at the cue ball. */
export function rackPositions(random?: () => number): Ball[] {
  const balls: Ball[] = [];
  const jitter = random ? (): number => (safeNumber(random(), 0.5) - 0.5) * RACK_JITTER : () => 0;
  RACK_NUMBERS.forEach((row, rowIndex) => {
    const offset = (row.length - 1) / 2;
    row.forEach((id, index) => {
      balls.push({
        id,
        x: RACK_APEX.x + rowIndex * RACK_ROW_STEP + jitter(),
        y: RACK_APEX.y + (index - offset) * RACK_GAP + jitter(),
        vx: 0,
        vy: 0,
        pocketed: false,
      });
    });
  });
  return balls.sort((left, right) => left.id - right.id);
}

/** Fresh rack plus the cue ball on the break spot. */
export function createBalls(random?: () => number): Ball[] {
  const cue: Ball = {
    id: CUE_BALL_ID,
    x: BREAK_SPOT.x,
    y: BREAK_SPOT.y,
    vx: 0,
    vy: 0,
    pocketed: false,
  };
  return [cue, ...rackPositions(random)];
}

/** True when the point is a legal, unoccupied home for the cue ball. */
function isCueSpotFree(balls: readonly Ball[], x: number, y: number): boolean {
  if (
    x < CUE_RESET_MARGIN ||
    x > CUE_RESET_MAX_X ||
    y < CUE_RESET_MARGIN ||
    y > TABLE_HEIGHT - CUE_RESET_MARGIN
  ) {
    return false;
  }
  return balls.every(
    (ball) =>
      ball.pocketed ||
      ball.id === CUE_BALL_ID ||
      Math.hypot(x - ball.x, y - ball.y) >= CUE_RESET_MIN_DISTANCE,
  );
}

/**
 * Finds the break spot, or the nearest free ring around it, for the cue ball after a foul.
 * The search stays inside the break area so the reset never drops the cue ball into traffic.
 */
export function findCueSpot(balls: readonly Ball[]): Point {
  if (isCueSpotFree(balls, BREAK_SPOT.x, BREAK_SPOT.y)) {
    return { x: BREAK_SPOT.x, y: BREAK_SPOT.y };
  }
  for (let ring = 1; ring <= CUE_RESET_RINGS; ring += 1) {
    const distance = ring * CUE_RESET_RING;
    const samples = ring * 8;
    for (let index = 0; index < samples; index += 1) {
      const angle = (index / samples) * Math.PI * 2;
      const x = BREAK_SPOT.x + Math.cos(angle) * distance;
      const y = BREAK_SPOT.y + Math.sin(angle) * distance;
      if (isCueSpotFree(balls, x, y)) return { x, y };
    }
  }
  return { x: BREAK_SPOT.x, y: clamp(BREAK_SPOT.y, CUE_RESET_MARGIN, TABLE_HEIGHT - CUE_RESET_MARGIN) };
}

/** Distance along `(dx, dy)` from `(x, y)` to the nearest cushion, ball radius included. */
export function castCushion(x: number, y: number, dx: number, dy: number): number {
  const limit = BALL_RADIUS;
  let distance = Number.POSITIVE_INFINITY;
  if (dx > 1e-9) distance = Math.min(distance, (TABLE_WIDTH - limit - x) / dx);
  else if (dx < -1e-9) distance = Math.min(distance, (limit - x) / dx);
  if (dy > 1e-9) distance = Math.min(distance, (TABLE_HEIGHT - limit - y) / dy);
  else if (dy < -1e-9) distance = Math.min(distance, (limit - y) / dy);
  if (!Number.isFinite(distance) || distance < 0) return 0;
  return distance;
}

/** First ball the aim ray would touch, as a distance from the cue-ball centre. */
function castBall(
  balls: readonly Ball[],
  x: number,
  y: number,
  dx: number,
  dy: number,
): { distance: number; id: number; point: Point } | null {
  let best: { distance: number; id: number; point: Point } | null = null;
  const radius = BALL_RADIUS * 2;
  for (const ball of balls) {
    if (ball.id === CUE_BALL_ID || ball.pocketed) continue;
    const ox = ball.x - x;
    const oy = ball.y - y;
    const projection = ox * dx + oy * dy;
    const discriminant = projection * projection - (ox * ox + oy * oy - radius * radius);
    if (discriminant < 0) continue;
    const distance = projection - Math.sqrt(discriminant);
    if (distance <= 1e-6) continue;
    if (best && distance >= best.distance) continue;
    best = {
      distance,
      id: ball.id,
      point: { x: x + dx * distance, y: y + dy * distance },
    };
  }
  return best;
}

/**
 * Aim guide: a straight line to the first cushion or object ball, plus one reflected
 * cushion segment when the cushion is hit first. Returns null when the cue ball is gone.
 */
export function previewAim(
  balls: readonly Ball[],
  angle: number,
  bounceLength = 240,
): AimPreview | null {
  const cue = balls.find((ball) => ball.id === CUE_BALL_ID && !ball.pocketed);
  if (!cue) return null;
  const safeAngle = safeNumber(angle, 0);
  const dx = Math.cos(safeAngle);
  const dy = Math.sin(safeAngle);
  const from = { x: cue.x, y: cue.y };
  const wallDistance = castCushion(cue.x, cue.y, dx, dy);
  const ballHit = castBall(balls, cue.x, cue.y, dx, dy);

  if (ballHit && ballHit.distance < wallDistance - 1e-6) {
    return {
      from,
      end: ballHit.point,
      hitBallId: ballHit.id,
      hitPoint: ballHit.point,
      bounce: null,
    };
  }

  const end = { x: cue.x + dx * wallDistance, y: cue.y + dy * wallDistance };
  let rx = dx;
  let ry = dy;
  if (end.x <= BALL_RADIUS + 0.01 || end.x >= TABLE_WIDTH - BALL_RADIUS - 0.01) rx = -rx;
  if (end.y <= BALL_RADIUS + 0.01 || end.y >= TABLE_HEIGHT - BALL_RADIUS - 0.01) ry = -ry;
  const secondDistance = Math.min(castCushion(end.x + rx * 0.01, end.y + ry * 0.01, rx, ry), bounceLength);
  return {
    from,
    end,
    hitBallId: null,
    hitPoint: null,
    bounce: {
      from: end,
      to: { x: end.x + rx * secondDistance, y: end.y + ry * secondDistance },
    },
  };
}

/** Mutable pool simulation. Create, call `start()`, then drive it with `advance(dt)`. */
export class PoolEngine {
  status: PoolStatus = 'idle';
  balls: Ball[] = [];
  strokes = 0;
  fouls = 0;

  private readonly random: () => number;

  constructor(options: PoolOptions = {}) {
    this.random = options.random ?? (() => 0.5);
  }

  get cueBall(): Ball | undefined {
    return this.balls.find((ball) => ball.id === CUE_BALL_ID);
  }

  get remaining(): number {
    return this.balls.filter((ball) => ball.id !== CUE_BALL_ID && !ball.pocketed).length;
  }

  get nextTargetId(): number | null {
    let best: number | null = null;
    for (const ball of this.balls) {
      if (ball.id === CUE_BALL_ID || ball.pocketed) continue;
      if (best === null || ball.id < best) best = ball.id;
    }
    return best;
  }

  get allStopped(): boolean {
    return this.balls.every((ball) => ball.pocketed || (ball.vx === 0 && ball.vy === 0));
  }

  start(): void {
    this.balls = createBalls(this.random);
    this.strokes = 0;
    this.fouls = 0;
    this.status = 'aiming';
  }

  /** Fires the cue ball. Returns false when it is not the player's turn to shoot. */
  shoot(angle: number, power: number): boolean {
    if (this.status !== 'aiming') return false;
    const cue = this.cueBall;
    if (!cue || cue.pocketed) return false;
    const safeAngle = safeNumber(angle, 0);
    const safePower = clamp(safeNumber(power, 0), 0, 1);
    const speed = MIN_SHOT_SPEED + (MAX_SHOT_SPEED - MIN_SHOT_SPEED) * safePower;
    cue.vx = Math.cos(safeAngle) * speed;
    cue.vy = Math.sin(safeAngle) * speed;
    this.strokes += 1;
    this.status = 'shooting';
    return true;
  }

  /**
   * Advances the simulation by `dt` seconds and reports everything that happened.
   * When the table settles the status returns to `aiming` (or `finished` after a clear).
   */
  advance(dt: number): PoolEvent[] {
    const events: PoolEvent[] = [];
    if (this.status !== 'shooting') return events;
    const seconds = safeNumber(dt, 0);
    if (seconds <= 0) return events;
    const steps = clamp(Math.ceil(seconds / PHYSICS_STEP), 1, MAX_SUBSTEPS);
    const step = seconds / steps;
    for (let index = 0; index < steps; index += 1) this.simulate(step, events);

    if (!this.allStopped) return events;

    if (this.cueBall?.pocketed) {
      this.fouls += 1;
      this.strokes += 1;
      this.resetCueBall();
      events.push({ type: 'foul', x: BREAK_SPOT.x, y: BREAK_SPOT.y });
    }
    if (this.remaining === 0) {
      this.status = 'finished';
      events.push({ type: 'clear', strokes: this.strokes, fouls: this.fouls });
    } else {
      this.status = 'aiming';
    }
    return events;
  }

  private resetCueBall(): void {
    const cue = this.cueBall;
    if (!cue) return;
    const spot = findCueSpot(this.balls);
    cue.x = spot.x;
    cue.y = spot.y;
    cue.vx = 0;
    cue.vy = 0;
    cue.pocketed = false;
  }

  private simulate(dt: number, events: PoolEvent[]): void {
    const balls = this.balls;

    for (const ball of balls) {
      if (ball.pocketed || (ball.vx === 0 && ball.vy === 0)) continue;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      const damping = Math.pow(FRICTION_PER_SECOND, dt);
      ball.vx *= damping;
      ball.vy *= damping;
      if (Math.hypot(ball.vx, ball.vy) < STOP_SPEED) {
        ball.vx = 0;
        ball.vy = 0;
      }
    }

    for (const ball of balls) {
      if (ball.pocketed) continue;
      this.capturePocket(ball, events);
    }

    for (const ball of balls) {
      if (ball.pocketed) continue;
      this.bounceCushions(ball, events);
    }

    for (let left = 0; left < balls.length; left += 1) {
      const a = balls[left];
      if (!a || a.pocketed) continue;
      for (let right = left + 1; right < balls.length; right += 1) {
        const b = balls[right];
        if (!b || b.pocketed) continue;
        this.collideBalls(a, b, events);
      }
    }
  }

  private capturePocket(ball: Ball, events: PoolEvent[]): void {
    for (const pocket of POCKETS) {
      if (Math.hypot(ball.x - pocket.x, ball.y - pocket.y) > POCKET_RADIUS) continue;
      ball.pocketed = true;
      ball.vx = 0;
      ball.vy = 0;
      events.push({ type: 'pocket', ballId: ball.id, x: pocket.x, y: pocket.y });
      return;
    }
  }

  private bounceCushions(ball: Ball, events: PoolEvent[]): void {
    if (ball.x < BALL_RADIUS) {
      ball.x = BALL_RADIUS;
      if (ball.vx < 0) {
        const speed = Math.abs(ball.vx);
        ball.vx = speed * CUSHION_RESTITUTION;
        this.pushCushion(events, ball, speed);
      }
    } else if (ball.x > TABLE_WIDTH - BALL_RADIUS) {
      ball.x = TABLE_WIDTH - BALL_RADIUS;
      if (ball.vx > 0) {
        const speed = Math.abs(ball.vx);
        ball.vx = -speed * CUSHION_RESTITUTION;
        this.pushCushion(events, ball, speed);
      }
    }
    if (ball.y < BALL_RADIUS) {
      ball.y = BALL_RADIUS;
      if (ball.vy < 0) {
        const speed = Math.abs(ball.vy);
        ball.vy = speed * CUSHION_RESTITUTION;
        this.pushCushion(events, ball, speed);
      }
    } else if (ball.y > TABLE_HEIGHT - BALL_RADIUS) {
      ball.y = TABLE_HEIGHT - BALL_RADIUS;
      if (ball.vy > 0) {
        const speed = Math.abs(ball.vy);
        ball.vy = -speed * CUSHION_RESTITUTION;
        this.pushCushion(events, ball, speed);
      }
    }
  }

  private pushCushion(events: PoolEvent[], ball: Ball, speed: number): void {
    if (speed < MIN_EVENT_SPEED) return;
    events.push({ type: 'cushion', x: ball.x, y: ball.y, speed });
  }

  private collideBalls(a: Ball, b: Ball, events: PoolEvent[]): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const minimum = BALL_RADIUS * 2;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq >= minimum * minimum || distanceSq <= 1e-12) return;

    const distance = Math.sqrt(distanceSq);
    const nx = dx / distance;
    const ny = dy / distance;
    const overlap = minimum - distance;
    a.x -= (nx * overlap) / 2;
    a.y -= (ny * overlap) / 2;
    b.x += (nx * overlap) / 2;
    b.y += (ny * overlap) / 2;

    const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (relative >= 0) return;
    const impulse = (-(1 + BALL_RESTITUTION) * relative) / 2;
    a.vx -= impulse * nx;
    a.vy -= impulse * ny;
    b.vx += impulse * nx;
    b.vy += impulse * ny;

    if (-relative >= MIN_EVENT_SPEED) {
      events.push({
        type: 'ball',
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        speed: -relative,
      });
    }
  }
}
