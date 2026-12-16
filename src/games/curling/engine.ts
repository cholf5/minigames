/**
 * Pure rules for Curling (冰壶挑战).
 *
 * The sheet is 900 × 1700 logical units. A stone is thrown from the hack at the bottom
 * toward the house near the top. Stones slide with exponential friction; a chosen spin
 * adds a small perpendicular acceleration (the curl), and sweeping temporarily reduces
 * both friction and curl while the player holds the brush.
 *
 * Scoring is positional: whenever a stone comes to rest, the running total is the sum of
 * ring points for every stone still on the sheet (button 4 / 4-foot 3 / 8-foot 2 /
 * 12-foot 1). Knocking an earlier stone out of the house therefore costs points, which
 * makes takeouts and guards meaningful even in a solo round.
 *
 * The engine is deterministic, DOM-free and time-driven through `advance(dt)`. It returns
 * events (collisions, stones leaving the sheet, rest results, the final score) so the UI
 * layer can add sound and particles without the rules knowing about rendering.
 */

export const SHEET_WIDTH = 900;
export const SHEET_LENGTH = 1700;
export const STONE_RADIUS = 26;

/** Thrower's hack at the near end of the sheet. */
export const HACK = { x: SHEET_WIDTH / 2, y: 1620 } as const;
/** Centre of the house (the target rings). */
export const HOUSE = { x: SHEET_WIDTH / 2, y: 330 } as const;

export const RING_BUTTON = 46;
export const RING_FOUR = 92;
export const RING_EIGHT = 150;
export const RING_TWELVE = 210;

export const STONE_LIMIT = 8;
export const MAX_RING_POINTS = 4;
export const MAX_TOTAL_SCORE = STONE_LIMIT * MAX_RING_POINTS;

/** Aim range in radians either side of straight up the sheet. */
export const AIM_LIMIT = 0.32;
export const MAX_THROW_SPEED = 2900;
export const MIN_THROW_SPEED = 380;
/** Fraction of speed kept after one second of sliding friction. */
export const FRICTION_PER_SECOND = 0.22;
/** Sweeping keeps more speed. */
export const SWEEP_FRICTION_PER_SECOND = 0.36;
/** Sweeping also straightens the stone. */
export const SWEEP_CURL_FACTOR = 0.35;
/** Lateral acceleration at full spin and full speed, in units / s². */
export const CURL_ACCEL = 500;
/** Below this speed a stone is considered at rest. */
export const STOP_SPEED = 8;
export const STONE_RESTITUTION = 0.9;
export const PHYSICS_STEP = 1 / 240;
export const MAX_SUBSTEPS = 60;
/** Total sweeping time available for each throw. */
export const SWEEP_FUEL_MS = 2000;

export interface Point {
  x: number;
  y: number;
}

export type CurlingStatus = 'idle' | 'aiming' | 'sliding' | 'sweeping' | 'paused' | 'finished';

export interface Stone {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** −1 = curls left, 0 = straight, +1 = curls right. */
  spin: number;
  /** Stones that left the sheet stay in the list for reference but never score. */
  out: boolean;
}

export interface ThrowParams {
  /** Aim offset in [−1, 1]; 0 is straight up the sheet. */
  aim: number;
  /** Pull force in [0, 1]. */
  power: number;
  /** Curl in [−1, 1]. */
  spin: number;
}

export interface ThrowPreview {
  points: Point[];
  rest: Point;
  /** Distance from the house centre at rest. */
  distance: number;
  out: boolean;
}

export type CurlingEvent =
  | { type: 'collision'; x: number; y: number; speed: number }
  | { type: 'out'; stoneId: number; x: number; y: number }
  | {
      type: 'rest';
      stoneId: number;
      x: number;
      y: number;
      out: boolean;
      distance: number;
      ring: number;
      points: number;
      total: number;
    }
  | { type: 'finish'; total: number; stones: number };

const MIN_EVENT_SPEED = 28;
const PREVIEW_SAMPLE_STEPS = 12;
const PREVIEW_MAX_SECONDS = 10;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Ring points for a stone whose centre is `distance` from the house centre. */
export function ringForDistance(distance: number): number {
  const value = safeNumber(distance, Number.POSITIVE_INFINITY);
  if (value <= RING_BUTTON) return 4;
  if (value <= RING_FOUR) return 3;
  if (value <= RING_EIGHT) return 2;
  if (value <= RING_TWELVE) return 1;
  return 0;
}

export function distanceToHouse(x: number, y: number): number {
  return Math.hypot(x - HOUSE.x, y - HOUSE.y);
}

/** True when a stone centre has fully left the playable sheet. */
export function isOutOfPlay(x: number, y: number): boolean {
  return !(x >= 0 && x <= SHEET_WIDTH && y >= 0 && y <= SHEET_LENGTH);
}

/** Sums the ring points of every stone that is still on the sheet. */
export function scoreStones(stones: readonly Stone[]): number {
  let total = 0;
  for (const stone of stones) {
    if (stone.out) continue;
    total += ringForDistance(distanceToHouse(stone.x, stone.y));
  }
  return total;
}

/** Coerces a stored best score into 0…MAX_TOTAL_SCORE (0 means "no record yet"). */
export function sanitizeBest(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return clamp(Math.floor(raw), 0, MAX_TOTAL_SCORE);
}

/** A better score is strictly higher; 0 is never a record. */
export function isNewBest(previous: number, total: number): boolean {
  return sanitizeBest(total) > sanitizeBest(previous) && sanitizeBest(total) > 0;
}

export interface ScoreRecord {
  best: number;
  newRecord: boolean;
}

/** Resolves the stored best and whether this round improved it. */
export function recordScore(previous: unknown, total: number): ScoreRecord {
  const current = sanitizeBest(previous);
  const score = sanitizeBest(total);
  if (score > current) return { best: score, newRecord: score > 0 };
  return { best: current, newRecord: false };
}

function normalizeThrow(params: ThrowParams): { aim: number; power: number; spin: number } {
  return {
    aim: clamp(safeNumber(params.aim, 0), -1, 1),
    power: clamp(safeNumber(params.power, 0), 0, 1),
    spin: clamp(safeNumber(params.spin, 0), -1, 1),
  };
}

function launchStone(id: number, params: ThrowParams): Stone {
  const { aim, power, spin } = normalizeThrow(params);
  const angle = aim * AIM_LIMIT;
  const speed = MIN_THROW_SPEED + (MAX_THROW_SPEED - MIN_THROW_SPEED) * power;
  return {
    id,
    x: HACK.x,
    y: HACK.y,
    vx: Math.sin(angle) * speed,
    vy: -Math.cos(angle) * speed,
    spin,
    out: false,
  };
}

/** One friction + curl integration step shared by the engine and the aim preview. */
function stepStone(stone: Stone, dt: number, sweeping: boolean): void {
  stone.x += stone.vx * dt;
  stone.y += stone.vy * dt;
  const damping = Math.pow(sweeping ? SWEEP_FRICTION_PER_SECOND : FRICTION_PER_SECOND, dt);
  stone.vx *= damping;
  stone.vy *= damping;
  const speed = Math.hypot(stone.vx, stone.vy);
  if (speed < STOP_SPEED) {
    stone.vx = 0;
    stone.vy = 0;
    return;
  }
  if (stone.spin !== 0) {
    const factor = sweeping ? SWEEP_CURL_FACTOR : 1;
    const perpX = -stone.vy / speed;
    const perpY = stone.vx / speed;
    const push = stone.spin * CURL_ACCEL * (speed / MAX_THROW_SPEED) * factor * dt;
    stone.vx += perpX * push;
    stone.vy += perpY * push;
  }
}

/** Free path of a throw, ignoring collisions and any sweeping. Used by the aim guide. */
export function predictThrow(params: ThrowParams): ThrowPreview {
  const normalized = normalizeThrow(params);
  const stone = launchStone(0, { ...normalized, power: Math.max(normalized.power, 0.02) });
  const points: Point[] = [{ x: stone.x, y: stone.y }];
  const dt = PHYSICS_STEP;
  const maxSteps = Math.ceil(PREVIEW_MAX_SECONDS / dt);
  for (let step = 0; step < maxSteps; step += 1) {
    stepStone(stone, dt, false);
    if (step % PREVIEW_SAMPLE_STEPS === 0) points.push({ x: stone.x, y: stone.y });
    if (stone.vx === 0 && stone.vy === 0) break;
    if (isOutOfPlay(stone.x, stone.y)) break;
  }
  points.push({ x: stone.x, y: stone.y });
  const out = isOutOfPlay(stone.x, stone.y);
  return {
    points,
    rest: { x: stone.x, y: stone.y },
    distance: out ? Number.POSITIVE_INFINITY : distanceToHouse(stone.x, stone.y),
    out,
  };
}

/** Mutable curling simulation. Create, call `start()`, then drive it with `advance(dt)`. */
export class CurlingEngine {
  status: CurlingStatus = 'idle';
  stones: Stone[] = [];
  stonesThrown = 0;
  total = 0;
  sweeping = false;
  sweepFuelMs = SWEEP_FUEL_MS;

  private resumeStatus: CurlingStatus = 'aiming';
  private nextId = 1;

  get lastStone(): Stone | undefined {
    return this.stones[this.stones.length - 1];
  }

  get remainingStones(): number {
    return Math.max(0, STONE_LIMIT - this.stonesThrown);
  }

  get canThrow(): boolean {
    return this.status === 'aiming' && this.stonesThrown < STONE_LIMIT;
  }

  get isMoving(): boolean {
    return this.stones.some((stone) => !stone.out && (stone.vx !== 0 || stone.vy !== 0));
  }

  start(): void {
    this.stones = [];
    this.stonesThrown = 0;
    this.total = 0;
    this.sweeping = false;
    this.sweepFuelMs = SWEEP_FUEL_MS;
    this.nextId = 1;
    this.resumeStatus = 'aiming';
    this.status = 'aiming';
  }

  /** Throws the next stone. Returns false when it is not the player's turn. */
  throwStone(params: ThrowParams): boolean {
    if (!this.canThrow) return false;
    const stone = launchStone(this.nextId, params);
    this.nextId += 1;
    this.stones.push(stone);
    this.stonesThrown += 1;
    this.sweeping = false;
    this.sweepFuelMs = SWEEP_FUEL_MS;
    this.status = 'sliding';
    return true;
  }

  /** Enables / disables the brush. Sweeping only works while the stone is moving. */
  setSweeping(active: boolean): void {
    const allowed = this.status === 'sliding' || this.status === 'sweeping';
    if (!allowed) return;
    if (active) {
      if (this.sweepFuelMs <= 0) return;
      this.sweeping = true;
      this.status = 'sweeping';
    } else {
      this.sweeping = false;
      if (this.status === 'sweeping') this.status = 'sliding';
    }
  }

  pause(): void {
    if (this.status === 'paused' || this.status === 'idle' || this.status === 'finished') return;
    this.resumeStatus = this.status;
    this.status = 'paused';
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.status = this.resumeStatus;
  }

  /**
   * Advances the simulation by `dt` seconds and reports what happened. When every stone
   * settles the status returns to `aiming` (or `finished` after the eighth stone).
   */
  advance(dt: number): CurlingEvent[] {
    const events: CurlingEvent[] = [];
    if (this.status !== 'sliding' && this.status !== 'sweeping') return events;
    const seconds = safeNumber(dt, 0);
    if (seconds <= 0) return events;

    if (this.sweeping) {
      this.sweepFuelMs = Math.max(0, this.sweepFuelMs - seconds * 1000);
      if (this.sweepFuelMs <= 0) {
        this.sweeping = false;
        if (this.status === 'sweeping') this.status = 'sliding';
      }
    }

    const steps = clamp(Math.ceil(seconds / PHYSICS_STEP), 1, MAX_SUBSTEPS);
    const step = seconds / steps;
    for (let index = 0; index < steps; index += 1) this.simulate(step, events);

    if (this.isMoving) return events;
    this.settle(events);
    return events;
  }

  private simulate(dt: number, events: CurlingEvent[]): void {
    const stones = this.stones;
    const sweeping = this.sweeping;

    for (const stone of stones) {
      if (stone.out || (stone.vx === 0 && stone.vy === 0)) continue;
      stepStone(stone, dt, sweeping);
    }

    for (const stone of stones) {
      if (stone.out) continue;
      if (isOutOfPlay(stone.x, stone.y)) {
        stone.out = true;
        stone.vx = 0;
        stone.vy = 0;
        events.push({ type: 'out', stoneId: stone.id, x: stone.x, y: stone.y });
        continue;
      }
      // Stones may not overlap after a slow nudge either.
    }

    for (let left = 0; left < stones.length; left += 1) {
      const a = stones[left];
      if (!a || a.out) continue;
      for (let right = left + 1; right < stones.length; right += 1) {
        const b = stones[right];
        if (!b || b.out) continue;
        this.collide(a, b, events);
      }
    }

    // A collision may push a stone over the edge in the same step.
    for (const stone of stones) {
      if (stone.out) continue;
      if (isOutOfPlay(stone.x, stone.y)) {
        stone.out = true;
        stone.vx = 0;
        stone.vy = 0;
        events.push({ type: 'out', stoneId: stone.id, x: stone.x, y: stone.y });
      }
    }
  }

  private collide(a: Stone, b: Stone, events: CurlingEvent[]): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const minimum = STONE_RADIUS * 2;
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
    const impulse = (-(1 + STONE_RESTITUTION) * relative) / 2;
    a.vx -= impulse * nx;
    a.vy -= impulse * ny;
    b.vx += impulse * nx;
    b.vy += impulse * ny;

    if (-relative >= MIN_EVENT_SPEED) {
      events.push({
        type: 'collision',
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        speed: -relative,
      });
    }
  }

  private settle(events: CurlingEvent[]): void {
    this.sweeping = false;
    if (this.status === 'sweeping') this.status = 'sliding';
    const last = this.lastStone;
    this.total = scoreStones(this.stones);
    if (last) {
      const distance = last.out ? Number.POSITIVE_INFINITY : distanceToHouse(last.x, last.y);
      const ring = last.out ? 0 : ringForDistance(distance);
      events.push({
        type: 'rest',
        stoneId: last.id,
        x: last.x,
        y: last.y,
        out: last.out,
        distance,
        ring,
        points: ring,
        total: this.total,
      });
    }
    if (this.stonesThrown >= STONE_LIMIT) {
      this.status = 'finished';
      events.push({ type: 'finish', total: this.total, stones: this.stonesThrown });
    } else {
      this.status = 'aiming';
    }
  }
}
