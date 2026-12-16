/**
 * Pure rules for Mini Golf (迷你高尔夫).
 *
 * A nine-hole course lives in one flat world space (`WORLD_WIDTH × WORLD_HEIGHT`).
 * The ball is a rolling circle with friction, wall/pillar bounces, sand that bites the
 * speed and water that costs a penalty stroke. The player pulls a slingshot behind the
 * ball; the pull direction and length become the putt direction and speed.
 *
 * Everything here is DOM-free, deterministic and time-driven through `update(dtMs)`,
 * so the physics, the nine-hole flow and the scorecard can be tested in Node.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export type EngineStatus = 'idle' | 'aiming' | 'rolling' | 'paused' | 'finished';

export interface RectObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CircleObstacle {
  x: number;
  y: number;
  r: number;
}

/** A circular hazard / surface patch (water ponds, sand traps). */
export interface CircleZone {
  kind: 'circle';
  x: number;
  y: number;
  r: number;
}

/** A rectangular hazard / surface patch; `radius` is only used for rounded drawing. */
export interface RectZone {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
}

export type Zone = CircleZone | RectZone;

export interface HoleDefinition {
  /** 1-based hole number. */
  id: number;
  name: string;
  par: number;
  tee: Vec2;
  cup: Vec2;
  walls: readonly RectObstacle[];
  pillars: readonly CircleObstacle[];
  sand: readonly Zone[];
  water: readonly Zone[];
}

export const WORLD_WIDTH = 1000;
export const WORLD_HEIGHT = 620;
export const BALL_RADIUS = 10;
export const CUP_RADIUS = 17;

/** Speed lost to grass friction each second (world units / s²). */
export const GRASS_DECELERATION = 430;
/** Sand is much stickier than grass. */
export const SAND_DECELERATION = 1420;
/** Fraction of speed returned by a wall. */
export const WALL_RESTITUTION = 0.8;
/** A ball slower than this comes to rest. */
export const STOP_SPEED = 7;

/** Putt speed range. */
export const MIN_PUTT_SPEED = 175;
export const MAX_PUTT_SPEED = 1000;
/** A putt below this power is treated as a cancelled drag. */
export const MIN_PUTT_POWER = 0.055;
/** Default world distance the pointer has to travel for a full-power putt. */
export const MAX_PULL = 180;
/** Fastest ball the cup can swallow; quicker balls roll over the lip. */
export const CUP_CAPTURE_SPEED = 460;

export const FIXED_STEP_MS = 1000 / 240;
export const MAX_UPDATE_MS = 50;
export const MAX_TRAIL_POINTS = 28;
export const TRAIL_SPACING = 14;

function circle(x: number, y: number, r: number): CircleZone {
  return { kind: 'circle', x, y, r };
}

function roundRect(x: number, y: number, w: number, h: number, radius = 18): RectZone {
  return { kind: 'rect', x, y, w, h, radius };
}

function wall(x: number, y: number, w: number, h: number): RectObstacle {
  return { x, y, w, h };
}

function pillar(x: number, y: number, r: number): CircleObstacle {
  return { x, y, r };
}

/**
 * Nine original holes, easiest first. Walls are thick stone slabs, pillars are round
 * boulders; water punishes a stroke, sand only slows the ball down.
 */
export const HOLES: readonly HoleDefinition[] = [
  {
    id: 1,
    name: '直道热身',
    par: 2,
    tee: { x: 150, y: 310 },
    cup: { x: 850, y: 310 },
    walls: [],
    pillars: [],
    sand: [],
    water: [],
  },
  {
    id: 2,
    name: '中央石墙',
    par: 2,
    tee: { x: 150, y: 310 },
    cup: { x: 850, y: 310 },
    walls: [wall(470, 190, 30, 240)],
    pillars: [],
    sand: [],
    water: [],
  },
  {
    id: 3,
    name: '折返弯',
    par: 3,
    tee: { x: 140, y: 480 },
    cup: { x: 860, y: 140 },
    walls: [wall(520, 330, 28, 290)],
    pillars: [pillar(700, 480, 30)],
    sand: [circle(810, 96, 54)],
    water: [],
  },
  {
    id: 4,
    name: '沙坑守卫',
    par: 3,
    tee: { x: 150, y: 310 },
    cup: { x: 850, y: 310 },
    walls: [wall(440, 120, 28, 190), wall(440, 430, 28, 190)],
    pillars: [],
    sand: [circle(780, 310, 100)],
    water: [],
  },
  {
    id: 5,
    name: '池塘绕行',
    par: 3,
    tee: { x: 150, y: 310 },
    cup: { x: 850, y: 310 },
    walls: [],
    pillars: [],
    sand: [],
    water: [circle(500, 310, 130)],
  },
  {
    id: 6,
    name: '双池走廊',
    par: 4,
    tee: { x: 150, y: 500 },
    cup: { x: 850, y: 120 },
    walls: [],
    pillars: [pillar(560, 470, 26)],
    sand: [],
    water: [circle(400, 380, 115), circle(650, 250, 115)],
  },
  {
    id: 7,
    name: 'S 形回廊',
    par: 4,
    tee: { x: 150, y: 310 },
    cup: { x: 850, y: 310 },
    walls: [wall(330, 0, 26, 430), wall(550, 190, 26, 430), wall(760, 0, 26, 420)],
    pillars: [],
    sand: [circle(900, 420, 55)],
    water: [],
  },
  {
    id: 8,
    name: '峡谷关隘',
    par: 4,
    tee: { x: 150, y: 500 },
    cup: { x: 850, y: 130 },
    walls: [wall(380, 0, 26, 470), wall(620, 150, 26, 470)],
    pillars: [],
    sand: [circle(790, 205, 58)],
    water: [roundRect(455, 250, 115, 90, 30)],
  },
  {
    id: 9,
    name: '大满贯',
    par: 5,
    tee: { x: 130, y: 310 },
    cup: { x: 870, y: 310 },
    walls: [wall(470, 0, 26, 130), wall(510, 490, 26, 130)],
    pillars: [pillar(350, 170, 26), pillar(650, 450, 26)],
    sand: [circle(750, 200, 75), circle(750, 420, 75)],
    water: [circle(500, 310, 100)],
  },
];

export const HOLE_COUNT = HOLES.length;
export const TOTAL_PAR = HOLES.reduce((sum, hole) => sum + hole.par, 0);

/** Lowest and highest believable 9-hole totals for stored records. */
export const MIN_TOTAL_STROKES = HOLE_COUNT;
export const MAX_TOTAL_STROKES = 999;

export type MiniGolfEvent =
  | { type: 'hole-start'; hole: number; par: number; name: string }
  | { type: 'bounce'; x: number; y: number; speed: number }
  | { type: 'stopped'; x: number; y: number }
  | { type: 'water'; x: number; y: number; penalty: number; strokes: number }
  | {
      type: 'sunk';
      x: number;
      y: number;
      hole: number;
      strokes: number;
      par: number;
      scores: readonly number[];
      total: number;
      last: boolean;
    }
  | { type: 'finished'; summary: MiniGolfSummary };

export interface MiniGolfSummary {
  total: number;
  totalPar: number;
  scores: readonly number[];
  holeCount: number;
  /** Positive = over par, negative = under par. */
  diff: number;
}

export interface PuttAim {
  /** Unit shot direction (from the pull point through the ball). */
  direction: Vec2;
  /** 0 = tap, 1 = full power. */
  power: number;
  /** World distance between the ball and the pointer. */
  pull: number;
}

export interface MiniGolfOptions {
  /** Custom course, mainly for tests. Defaults to `HOLES`. */
  holes?: readonly HoleDefinition[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Maps putt power (0..1) to launch speed in world units per second. */
export function puttSpeed(power: number): number {
  const p = clamp(finiteOr(power, 0), 0, 1);
  return MIN_PUTT_SPEED + (MAX_PUTT_SPEED - MIN_PUTT_SPEED) * p;
}

/**
 * Slingshot mapping: the pointer pulls away from the ball and the ball flies the
 * opposite way. A pull shorter than `deadZone` yields a zero vector / zero power.
 */
export function aimFromDrag(ball: Vec2, pointer: Vec2, maxPull = MAX_PULL): PuttAim {
  const dx = finiteOr(ball.x, 0) - finiteOr(pointer.x, 0);
  const dy = finiteOr(ball.y, 0) - finiteOr(pointer.y, 0);
  const pull = Math.hypot(dx, dy);
  const reach = clamp(finiteOr(maxPull, MAX_PULL), 20, 800);
  if (!(pull > 6)) return { direction: { x: 0, y: 0 }, power: 0, pull };
  return {
    direction: { x: dx / pull, y: dy / pull },
    power: clamp(pull / reach, 0, 1),
    pull,
  };
}

export function pointInZone(zone: Zone, x: number, y: number): boolean {
  if (zone.kind === 'circle') {
    return Math.hypot(x - zone.x, y - zone.y) <= zone.r;
  }
  return x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h;
}

/** True when the ball centre sits on a sand patch or in a pond on this hole. */
export function surfaceAt(hole: HoleDefinition, x: number, y: number): 'grass' | 'sand' | 'water' {
  if (hole.water.some((zone) => pointInZone(zone, x, y))) return 'water';
  if (hole.sand.some((zone) => pointInZone(zone, x, y))) return 'sand';
  return 'grass';
}

/** Coerces an untrusted stored best total into a valid 9-hole record (0 = none). */
export function sanitizeBest(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const value = Math.floor(raw);
  if (value < MIN_TOTAL_STROKES || value > MAX_TOTAL_STROKES) return 0;
  return value;
}

/** True when `total` beats (or sets) the stored best. */
export function isNewBest(total: number, best: number): boolean {
  if (!Number.isFinite(total) || total <= 0) return false;
  if (!Number.isFinite(best) || best <= 0) return true;
  return total < best;
}

/** Short label for a single hole score relative to par. */
export function holeScoreLabel(strokes: number, par: number): string {
  const score = Math.max(0, Math.floor(finiteOr(strokes, 0)));
  if (score === 1) return '一杆进洞！';
  const diff = score - par;
  if (diff <= -2) return '老鹰球';
  if (diff === -1) return '小鸟球';
  if (diff === 0) return '标准杆';
  if (diff === 1) return '柏忌';
  if (diff === 2) return '双柏忌';
  return `+${diff} 杆`;
}

/** `E` for even par, `+3` over, `-2` under. */
export function scoreToParLabel(diff: number): string {
  const value = Math.round(finiteOr(diff, 0));
  if (value === 0) return 'E';
  return value > 0 ? `+${value}` : `${value}`;
}

interface BallState extends Vec2 {
  vx: number;
  vy: number;
}

export class MiniGolfEngine {
  private readonly holes: readonly HoleDefinition[];
  private status: EngineStatus = 'idle';
  private resumeStatus: EngineStatus = 'aiming';
  private holeIndex = 0;
  private strokes = 0;
  private scores: number[] = [];
  private ball: BallState;
  private shotOrigin: Vec2;
  private trail: Vec2[] = [];
  private events: MiniGolfEvent[] = [];
  private accumulatorMs = 0;

  constructor(options: MiniGolfOptions = {}) {
    const holes = options.holes && options.holes.length > 0 ? options.holes : HOLES;
    this.holes = holes;
    this.ball = { ...holes[0]!.tee, vx: 0, vy: 0 };
    this.shotOrigin = { ...holes[0]!.tee };
  }

  get engineStatus(): EngineStatus {
    return this.status;
  }

  get holeCount(): number {
    return this.holes.length;
  }

  get holeIndexValue(): number {
    return this.holeIndex;
  }

  /** 1-based hole number. */
  get holeNumber(): number {
    return this.holeIndex + 1;
  }

  get hole(): HoleDefinition {
    return this.holes[this.holeIndex]!;
  }

  get par(): number {
    return this.hole.par;
  }

  get totalPar(): number {
    return this.holes.reduce((sum, hole) => sum + hole.par, 0);
  }

  /** Strokes taken on the current hole so far. */
  get strokeCount(): number {
    return this.strokes;
  }

  get totalStrokes(): number {
    return this.scores.reduce((sum, value) => sum + value, 0) + this.strokes;
  }

  get holeScores(): readonly number[] {
    return [...this.scores];
  }

  get ballPosition(): Vec2 {
    return { x: this.ball.x, y: this.ball.y };
  }

  get ballSpeed(): number {
    return Math.hypot(this.ball.vx, this.ball.vy);
  }

  get ballTrail(): readonly Vec2[] {
    return this.trail;
  }

  get shotStart(): Vec2 {
    return { ...this.shotOrigin };
  }

  get summary(): MiniGolfSummary {
    const total = this.totalStrokes;
    const totalPar = this.totalPar;
    return {
      total,
      totalPar,
      scores: [...this.scores],
      holeCount: this.holes.length,
      diff: total - totalPar,
    };
  }

  drainEvents(): MiniGolfEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  start(): void {
    this.status = 'aiming';
    this.resumeStatus = 'aiming';
    this.holeIndex = 0;
    this.strokes = 0;
    this.scores = [];
    this.events = [];
    this.accumulatorMs = 0;
    this.resetBall();
    this.events.push({
      type: 'hole-start',
      hole: 1,
      par: this.hole.par,
      name: this.hole.name,
    });
  }

  reset(): void {
    this.status = 'idle';
    this.resumeStatus = 'aiming';
    this.holeIndex = 0;
    this.strokes = 0;
    this.scores = [];
    this.events = [];
    this.accumulatorMs = 0;
    this.resetBall();
  }

  pause(): void {
    if (this.status === 'paused' || this.status === 'idle' || this.status === 'finished') return;
    this.resumeStatus = this.status;
    this.status = 'paused';
    this.accumulatorMs = 0;
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.status = this.resumeStatus;
  }

  /** Launches the ball toward `direction` with the given power. */
  putt(direction: Vec2, power: number): boolean {
    if (this.status !== 'aiming') return false;
    const dx = finiteOr(direction.x, 0);
    const dy = finiteOr(direction.y, 0);
    const length = Math.hypot(dx, dy);
    if (!(length > 1e-6)) return false;
    const p = clamp(finiteOr(power, 0), 0, 1);
    if (p < MIN_PUTT_POWER) return false;

    const speed = puttSpeed(p);
    this.strokes += 1;
    this.shotOrigin = { x: this.ball.x, y: this.ball.y };
    this.ball.vx = (dx / length) * speed;
    this.ball.vy = (dy / length) * speed;
    this.trail = [{ x: this.ball.x, y: this.ball.y }];
    this.status = 'rolling';
    this.accumulatorMs = 0;
    return true;
  }

  update(dtMs: number): void {
    if (this.status !== 'rolling') return;
    const dt = clamp(finiteOr(dtMs, 0), 0, MAX_UPDATE_MS);
    if (dt <= 0) return;
    this.accumulatorMs += dt;
    let guard = 0;
    while (this.status === 'rolling' && this.accumulatorMs >= FIXED_STEP_MS && guard < 64) {
      this.accumulatorMs -= FIXED_STEP_MS;
      this.step(FIXED_STEP_MS / 1000);
      guard += 1;
    }
    if (this.status !== 'rolling') this.accumulatorMs = 0;
  }

  private resetBall(): void {
    const tee = this.hole.tee;
    this.ball = { x: tee.x, y: tee.y, vx: 0, vy: 0 };
    this.shotOrigin = { x: tee.x, y: tee.y };
    this.trail = [];
  }

  private step(dt: number): void {
    const ball = this.ball;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    if (this.checkWater()) return;

    const impact = this.collide();
    if (impact > 24) {
      this.events.push({ type: 'bounce', x: ball.x, y: ball.y, speed: impact });
    }

    if (this.checkWater()) return;

    const distanceToCup = Math.hypot(ball.x - this.hole.cup.x, ball.y - this.hole.cup.y);
    const speed = Math.hypot(ball.vx, ball.vy);
    if (distanceToCup <= CUP_RADIUS && speed <= CUP_CAPTURE_SPEED) {
      this.sinkBall();
      return;
    }

    this.pushTrail();
    this.applyFriction(dt);
  }

  private checkWater(): boolean {
    if (!this.hole.water.some((zone) => pointInZone(zone, this.ball.x, this.ball.y))) {
      return false;
    }
    const x = this.ball.x;
    const y = this.ball.y;
    this.strokes += 1;
    this.ball = { x: this.shotOrigin.x, y: this.shotOrigin.y, vx: 0, vy: 0 };
    this.trail = [];
    this.status = 'aiming';
    this.accumulatorMs = 0;
    this.events.push({
      type: 'water',
      x,
      y,
      penalty: 1,
      strokes: this.strokes,
    });
    return true;
  }

  /** Resolves the field boundary and every obstacle; returns the strongest impact speed. */
  private collide(): number {
    let impact = this.resolveBounds();

    for (const rect of this.hole.walls) {
      impact = Math.max(impact, this.resolveRect(rect));
    }
    for (const stone of this.hole.pillars) {
      impact = Math.max(impact, this.resolveCircle(stone));
    }

    impact = Math.max(impact, this.resolveBounds());
    return impact;
  }

  private resolveBounds(): number {
    const ball = this.ball;
    const r = BALL_RADIUS;
    let impact = 0;

    if (ball.x < r) {
      ball.x = r;
      if (ball.vx < 0) {
        impact = Math.max(impact, -ball.vx);
        ball.vx = -ball.vx * WALL_RESTITUTION;
      }
    } else if (ball.x > WORLD_WIDTH - r) {
      ball.x = WORLD_WIDTH - r;
      if (ball.vx > 0) {
        impact = Math.max(impact, ball.vx);
        ball.vx = -ball.vx * WALL_RESTITUTION;
      }
    }

    if (ball.y < r) {
      ball.y = r;
      if (ball.vy < 0) {
        impact = Math.max(impact, -ball.vy);
        ball.vy = -ball.vy * WALL_RESTITUTION;
      }
    } else if (ball.y > WORLD_HEIGHT - r) {
      ball.y = WORLD_HEIGHT - r;
      if (ball.vy > 0) {
        impact = Math.max(impact, ball.vy);
        ball.vy = -ball.vy * WALL_RESTITUTION;
      }
    }
    return impact;
  }

  private resolveRect(rect: RectObstacle): number {
    const ball = this.ball;
    const r = BALL_RADIUS;
    const nearestX = clamp(ball.x, rect.x, rect.x + rect.w);
    const nearestY = clamp(ball.y, rect.y, rect.y + rect.h);
    const dx = ball.x - nearestX;
    const dy = ball.y - nearestY;
    const distance = Math.hypot(dx, dy);
    if (distance >= r) return 0;

    let nx: number;
    let ny: number;
    let push: number;
    if (distance > 1e-6) {
      nx = dx / distance;
      ny = dy / distance;
      push = r - distance;
    } else {
      // The centre is inside the slab: leave through the closest edge.
      const left = ball.x - rect.x;
      const right = rect.x + rect.w - ball.x;
      const top = ball.y - rect.y;
      const bottom = rect.y + rect.h - ball.y;
      const min = Math.min(left, right, top, bottom);
      if (min === left) {
        nx = -1;
        ny = 0;
        push = left + r;
      } else if (min === right) {
        nx = 1;
        ny = 0;
        push = right + r;
      } else if (min === top) {
        nx = 0;
        ny = -1;
        push = top + r;
      } else {
        nx = 0;
        ny = 1;
        push = bottom + r;
      }
    }

    ball.x += nx * push;
    ball.y += ny * push;
    const normalSpeed = ball.vx * nx + ball.vy * ny;
    if (normalSpeed < 0) {
      ball.vx -= (1 + WALL_RESTITUTION) * normalSpeed * nx;
      ball.vy -= (1 + WALL_RESTITUTION) * normalSpeed * ny;
      return -normalSpeed;
    }
    return 0;
  }

  private resolveCircle(stone: CircleObstacle): number {
    const ball = this.ball;
    const dx = ball.x - stone.x;
    const dy = ball.y - stone.y;
    const distance = Math.hypot(dx, dy);
    const minDistance = BALL_RADIUS + stone.r;
    if (distance >= minDistance) return 0;

    const nx = distance > 1e-6 ? dx / distance : 1;
    const ny = distance > 1e-6 ? dy / distance : 0;
    const push = minDistance - distance;
    ball.x += nx * push;
    ball.y += ny * push;
    const normalSpeed = ball.vx * nx + ball.vy * ny;
    if (normalSpeed < 0) {
      ball.vx -= (1 + WALL_RESTITUTION) * normalSpeed * nx;
      ball.vy -= (1 + WALL_RESTITUTION) * normalSpeed * ny;
      return -normalSpeed;
    }
    return 0;
  }

  private pushTrail(): void {
    const trail = this.trail;
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(this.ball.x - last.x, this.ball.y - last.y) >= TRAIL_SPACING) {
      trail.push({ x: this.ball.x, y: this.ball.y });
      if (trail.length > MAX_TRAIL_POINTS) trail.splice(0, trail.length - MAX_TRAIL_POINTS);
    }
  }

  private applyFriction(dt: number): void {
    const ball = this.ball;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed <= 0) {
      this.stopBall();
      return;
    }
    const onSand = this.hole.sand.some((zone) => pointInZone(zone, ball.x, ball.y));
    const decel = onSand ? SAND_DECELERATION : GRASS_DECELERATION;
    const next = speed - decel * dt;
    if (next <= STOP_SPEED) {
      this.stopBall();
      return;
    }
    const scale = next / speed;
    ball.vx *= scale;
    ball.vy *= scale;
  }

  private stopBall(): void {
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.status = 'aiming';
    this.accumulatorMs = 0;
    this.events.push({ type: 'stopped', x: this.ball.x, y: this.ball.y });
  }

  private sinkBall(): void {
    const hole = this.hole;
    const cup = hole.cup;
    const strokes = this.strokes;
    const scores = [...this.scores, strokes];
    const total = scores.reduce((sum, value) => sum + value, 0);
    const last = this.holeIndex >= this.holes.length - 1;

    this.scores = scores;
    this.ball = { x: cup.x, y: cup.y, vx: 0, vy: 0 };
    this.trail = [];
    this.strokes = 0;
    this.accumulatorMs = 0;
    this.events.push({
      type: 'sunk',
      x: cup.x,
      y: cup.y,
      hole: this.holeIndex + 1,
      strokes,
      par: hole.par,
      scores,
      total,
      last,
    });

    if (last) {
      this.status = 'finished';
      this.events.push({ type: 'finished', summary: this.summary });
      return;
    }

    this.holeIndex += 1;
    this.status = 'aiming';
    this.resetBall();
    this.events.push({
      type: 'hole-start',
      hole: this.holeNumber,
      par: this.hole.par,
      name: this.hole.name,
    });
  }
}
