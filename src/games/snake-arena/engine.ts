/**
 * Pure rules for Snake Arena (霓虹蛇王).
 *
 * The arena is a fixed logical 720×720 square with wrap-around borders: leaving one
 * edge brings the snake back on the opposite side. The renderer scales and centres the
 * arena uniformly, so desktop, portrait phone and landscape phone layouts never stretch
 * the field.
 *
 * The snake moves continuously (not cell by cell): the head advances along its heading
 * and turns at a limited rate, while every body segment is pulled towards the segment
 * in front of it, keeping a fixed spacing. All distance checks use toroidal deltas, so
 * a body crossing the border stays connected.
 *
 * Rules:
 * - Eat coral fruit (+10, +3 length) to grow; golden fruit (+50, +5 length, brief speed
 *   surge) appears after some fruit; shield pickups (+25) absorb one fatal collision.
 * - Static hazard blocks appear as more fruit is eaten and never spawn on the snake,
 *   in front of the head or on top of pickups.
 * - Touching your own body or a hazard ends the run; a shield is consumed instead and
 *   grants brief invulnerability (the hazard block is destroyed).
 * - Speed grows with the number of fruit eaten (capped).
 *
 * No DOM, timer or platform APIs are used here. Every random decision goes through an
 * injectable RNG, and frames advance by clamped delta time with fixed sub-steps, so the
 * whole rule set is unit-testable in Node.
 */

export const FIELD_SIZE = 720;

export const BODY_SPACING = 12;
export const INITIAL_BODY = 10;
export const MAX_BODY = 120;
export const HEAD_RADIUS = 9.5;
export const BODY_RADIUS = 7.5;
export const FOOD_RADIUS = 9;
export const GOLD_RADIUS = 10.5;
export const POWERUP_RADIUS = 11;
export const OBSTACLE_SIZE = 26;

export const BASE_SPEED = 170;
export const MAX_SPEED = 340;
export const SPEED_PER_FOOD = 6;
export const TURN_RATE = 3.6;
/** Steering input that would turn back more than this (radians) is ignored. */
export const MAX_TURN_INPUT = 2;

export const SURGE_MULTIPLIER = 1.42;
export const SURGE_TIME = 3;
export const GOLD_LIFETIME = 9;
export const POWERUP_LIFETIME = 12;
export const SHIELD_INVULNERABLE = 1.4;

export const FOOD_SCORE = 10;
export const GOLD_SCORE = 50;
export const POWERUP_SCORE = 25;
export const GROW_NORMAL = 3;
export const GROW_GOLD = 5;

export const GOLD_CHANCE = 0.24;
export const POWERUP_CHANCE = 0.16;

export const MAX_OBSTACLES = 24;
/** One more hazard block for every this many fruit eaten. */
export const OBSTACLE_EVERY_FOODS = 2;

export const SELF_COLLISION_SKIP = 5;
export const SELF_COLLISION_DISTANCE = 14;
export const OBSTACLE_HEAD_CLEARANCE = 150;
export const OBSTACLE_AHEAD_CLEARANCE = 120;

/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Movement sub-step; keeps the head from tunnelling through hazards. */
export const MAX_SUBSTEP = 1 / 120;

const FOOD_MARGIN = 26;
const OBSTACLE_MARGIN = 24;

export type SnakeStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type FoodKind = 'normal' | 'gold';
export type PowerupKind = 'shield';
export type DeathCause = 'self' | 'obstacle';

export interface Vec {
  x: number;
  y: number;
}

export interface Food extends Vec {
  kind: FoodKind;
  /** Remaining lifetime in seconds; normal fruit never expires. */
  life: number;
  maxLife: number;
}

export interface Powerup extends Vec {
  kind: PowerupKind;
  life: number;
  maxLife: number;
}

export interface Obstacle extends Vec {
  id: number;
  size: number;
}

export interface RunSummary {
  score: number;
  length: number;
  foods: number;
  golds: number;
  shields: number;
  shieldAbsorbs: number;
  time: number;
}

export interface SnakeState {
  status: SnakeStatus;
  /** Head first, tail last; every point already wrapped into the arena. */
  body: Vec[];
  heading: number;
  targetHeading: number;
  score: number;
  foodsEaten: number;
  goldsEaten: number;
  shieldsTaken: number;
  shieldAbsorbs: number;
  /** Current logical units per second, including the golden surge. */
  speed: number;
  /** Remaining golden-surge time in seconds. */
  surge: number;
  /** True while a shield charge is available. */
  shield: boolean;
  /** Remaining invulnerability time in seconds. */
  invulnerable: number;
  elapsed: number;
  food: Food;
  bonus: Food | null;
  powerup: Powerup | null;
  obstacles: Obstacle[];
  nextObstacleId: number;
  deathCause: DeathCause | null;
}

export type SnakeEvent =
  | { type: 'eat'; kind: FoodKind; x: number; y: number; points: number; length: number }
  | { type: 'powerup'; kind: PowerupKind; x: number; y: number; points: number }
  | { type: 'shield-absorb'; x: number; y: number; cause: DeathCause }
  | { type: 'game-over'; cause: DeathCause; x: number; y: number; summary: RunSummary };

export interface SnakeEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Wraps a coordinate into [0, size). */
export function wrapPosition(value: number, size = FIELD_SIZE): number {
  if (!Number.isFinite(value)) return 0;
  const wrapped = value % size;
  return wrapped < 0 ? wrapped + size : wrapped;
}

/** Shortest signed delta from `from` to `to` on a wrapping axis. */
export function toroidalDelta(from: number, to: number, size = FIELD_SIZE): number {
  let delta = to - from;
  if (delta > size / 2) delta -= size;
  else if (delta < -size / 2) delta += size;
  return delta;
}

/** Shortest distance between two points on the wrapping arena. */
export function toroidalDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(toroidalDelta(ax, bx), toroidalDelta(ay, by));
}

/** Normalises an angle into (-π, π]. */
export function normalizeAngle(angle: number): number {
  const turn = Math.PI * 2;
  let value = angle % turn;
  if (value <= -Math.PI) value += turn;
  if (value > Math.PI) value -= turn;
  return value;
}

/** Snake speed for a number of fruit eaten, capped at MAX_SPEED. */
export function speedForFoods(foods: number): number {
  const safe = Number.isFinite(foods) ? Math.max(0, Math.floor(foods)) : 0;
  return Math.min(MAX_SPEED, BASE_SPEED + safe * SPEED_PER_FOOD);
}

/** Current speed including the golden-fruit surge. */
export function currentSpeed(state: SnakeState): number {
  const base = speedForFoods(state.foodsEaten);
  return state.surge > 0 ? base * SURGE_MULTIPLIER : base;
}

function distanceToBody(state: SnakeState, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const point of state.body) {
    const distance = toroidalDistance(x, y, point.x, point.y);
    if (distance < best) best = distance;
  }
  return best;
}

function distanceToObstacles(state: SnakeState, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const obstacle of state.obstacles) {
    const distance = toroidalDistance(x, y, obstacle.x, obstacle.y);
    if (distance < best) best = distance;
  }
  return best;
}

function distanceToPickups(state: SnakeState, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  const candidates: Vec[] = [state.food];
  if (state.bonus) candidates.push(state.bonus);
  if (state.powerup) candidates.push(state.powerup);
  for (const pickup of candidates) {
    const distance = toroidalDistance(x, y, pickup.x, pickup.y);
    if (distance < best) best = distance;
  }
  return best;
}

/** True when a fruit may be placed at this point without touching snake or hazards. */
export function isFoodSpotSafe(state: SnakeState, x: number, y: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < FOOD_MARGIN || x > FIELD_SIZE - FOOD_MARGIN) return false;
  if (y < FOOD_MARGIN || y > FIELD_SIZE - FOOD_MARGIN) return false;
  const head = state.body[0];
  if (!head) return false;
  if (toroidalDistance(head.x, head.y, x, y) < 80) return false;
  if (distanceToBody(state, x, y) < 46) return false;
  if (distanceToObstacles(state, x, y) < OBSTACLE_SIZE / 2 + 24) return false;
  if (distanceToPickups(state, x, y) < 42) return false;
  return true;
}

/**
 * True when a hazard block may be placed at this point: away from the snake, the food,
 * the other pickups, the other blocks, and out of the head's immediate path.
 */
export function isObstacleSpotSafe(state: SnakeState, x: number, y: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < OBSTACLE_MARGIN || x > FIELD_SIZE - OBSTACLE_MARGIN) return false;
  if (y < OBSTACLE_MARGIN || y > FIELD_SIZE - OBSTACLE_MARGIN) return false;
  const head = state.body[0];
  if (!head) return false;
  if (toroidalDistance(head.x, head.y, x, y) < OBSTACLE_HEAD_CLEARANCE) return false;
  const aheadX = wrapPosition(head.x + Math.cos(state.heading) * 160);
  const aheadY = wrapPosition(head.y + Math.sin(state.heading) * 160);
  if (toroidalDistance(aheadX, aheadY, x, y) < OBSTACLE_AHEAD_CLEARANCE) return false;
  if (distanceToBody(state, x, y) < 62) return false;
  if (distanceToObstacles(state, x, y) < OBSTACLE_SIZE + 28) return false;
  if (distanceToPickups(state, x, y) < OBSTACLE_SIZE / 2 + 32) return false;
  return true;
}

type SpotCheck = (state: SnakeState, x: number, y: number) => boolean;

function findSpot(
  state: SnakeState,
  rng: () => number,
  check: SpotCheck,
  margin: number,
): Vec | null {
  const span = FIELD_SIZE - margin * 2;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const x = margin + rng() * span;
    const y = margin + rng() * span;
    if (check(state, x, y)) return { x, y };
  }
  const step = 36;
  const offset = Math.floor(rng() * step);
  for (let y = margin + offset; y <= FIELD_SIZE - margin; y += step) {
    for (let x = margin + offset; x <= FIELD_SIZE - margin; x += step) {
      if (check(state, x, y)) return { x, y };
    }
  }
  return null;
}

/** Last-resort placement that stays inside the arena and as far from the snake as possible. */
function farthestSpot(state: SnakeState, margin: number): Vec {
  let best: Vec = { x: FIELD_SIZE / 2, y: margin };
  let bestScore = -1;
  for (let y = margin; y <= FIELD_SIZE - margin; y += 24) {
    for (let x = margin; x <= FIELD_SIZE - margin; x += 24) {
      const score =
        Math.min(distanceToBody(state, x, y), 200) +
        Math.min(distanceToObstacles(state, x, y), 120);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best;
}

function spawnFood(state: SnakeState, rng: () => number): Food {
  const point =
    findSpot(state, rng, isFoodSpotSafe, FOOD_MARGIN) ?? farthestSpot(state, FOOD_MARGIN);
  return {
    x: point.x,
    y: point.y,
    kind: 'normal',
    life: Number.POSITIVE_INFINITY,
    maxLife: Number.POSITIVE_INFINITY,
  };
}

function spawnGold(state: SnakeState, rng: () => number): Food | null {
  const point = findSpot(state, rng, isFoodSpotSafe, FOOD_MARGIN);
  if (!point) return null;
  return { x: point.x, y: point.y, kind: 'gold', life: GOLD_LIFETIME, maxLife: GOLD_LIFETIME };
}

function spawnPowerup(state: SnakeState, rng: () => number): Powerup | null {
  const point = findSpot(state, rng, isFoodSpotSafe, FOOD_MARGIN);
  if (!point) return null;
  return {
    x: point.x,
    y: point.y,
    kind: 'shield',
    life: POWERUP_LIFETIME,
    maxLife: POWERUP_LIFETIME,
  };
}

/** Builds the idle state: snake facing up at the arena centre, first fruit ahead of it. */
export function createInitialState(): SnakeState {
  const headX = FIELD_SIZE / 2;
  const headY = FIELD_SIZE / 2;
  const body: Vec[] = [];
  for (let index = 0; index < INITIAL_BODY; index += 1) {
    body.push({ x: headX, y: wrapPosition(headY + index * BODY_SPACING) });
  }
  const heading = -Math.PI / 2;
  return {
    status: 'idle',
    body,
    heading,
    targetHeading: heading,
    score: 0,
    foodsEaten: 0,
    goldsEaten: 0,
    shieldsTaken: 0,
    shieldAbsorbs: 0,
    speed: BASE_SPEED,
    surge: 0,
    shield: false,
    invulnerable: 0,
    elapsed: 0,
    food: {
      x: headX,
      y: headY - 150,
      kind: 'normal',
      life: Number.POSITIVE_INFINITY,
      maxLife: Number.POSITIVE_INFINITY,
    },
    bonus: null,
    powerup: null,
    obstacles: [],
    nextObstacleId: 1,
    deathCause: null,
  };
}

/** Pure Snake Arena engine. */
export class SnakeArenaEngine {
  state: SnakeState;
  private readonly rng: () => number;

  constructor(options: SnakeEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createInitialState();
  }

  get status(): SnakeStatus {
    return this.state.status;
  }

  get score(): number {
    return this.state.score;
  }

  get length(): number {
    return this.state.body.length;
  }

  get speed(): number {
    return currentSpeed(this.state);
  }

  /** Starts a fresh run from idle. Returns false when a run is already active. */
  start(): boolean {
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.state = { ...createInitialState(), status: 'playing' };
    return true;
  }

  /** Starts a fresh run no matter the current status. */
  restart(): void {
    this.state = { ...createInitialState(), status: 'playing' };
  }

  pause(): void {
    if (this.state.status === 'playing') this.state.status = 'paused';
  }

  resume(): void {
    if (this.state.status === 'paused') this.state.status = 'playing';
  }

  /**
   * Requests a new heading from a direction vector. Opposite-ish inputs are ignored so
   * the snake cannot flip straight into itself. Returns true when the request is kept.
   */
  steer(dx: number, dy: number): boolean {
    if (this.state.status !== 'playing') return false;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    if (dx === 0 && dy === 0) return false;
    const desired = Math.atan2(dy, dx);
    const difference = normalizeAngle(desired - this.state.heading);
    if (Math.abs(difference) > MAX_TURN_INPUT) return false;
    this.state.targetHeading = desired;
    return true;
  }

  /** Snapshot of the finished run, safe to hand to the renderer. */
  summary(): RunSummary {
    return {
      score: this.state.score,
      length: this.state.body.length,
      foods: this.state.foodsEaten,
      golds: this.state.goldsEaten,
      shields: this.state.shieldsTaken,
      shieldAbsorbs: this.state.shieldAbsorbs,
      time: this.state.elapsed,
    };
  }

  /** Advances the simulation by (clamped) delta seconds and returns this frame's events. */
  update(dt: number): SnakeEvent[] {
    const events: SnakeEvent[] = [];
    if (this.state.status !== 'playing') return events;
    if (!Number.isFinite(dt) || dt <= 0) return events;
    let remaining = Math.min(dt, MAX_FRAME_DT);
    while (remaining > 0 && this.state.status === 'playing') {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
    }
    return events;
  }

  private step(dt: number, events: SnakeEvent[]): void {
    const state = this.state;
    state.elapsed += dt;
    state.surge = Math.max(0, state.surge - dt);
    state.invulnerable = Math.max(0, state.invulnerable - dt);
    if (state.bonus) {
      state.bonus.life -= dt;
      if (state.bonus.life <= 0) state.bonus = null;
    }
    if (state.powerup) {
      state.powerup.life -= dt;
      if (state.powerup.life <= 0) state.powerup = null;
    }

    const difference = normalizeAngle(state.targetHeading - state.heading);
    const maxTurn = TURN_RATE * dt;
    state.heading = normalizeAngle(state.heading + clamp(difference, -maxTurn, maxTurn));

    const speed = currentSpeed(state);
    state.speed = speed;
    const head = state.body[0];
    if (!head) return;
    head.x = wrapPosition(head.x + Math.cos(state.heading) * speed * dt);
    head.y = wrapPosition(head.y + Math.sin(state.heading) * speed * dt);
    this.followBody();

    this.consumePickups(events);
    this.checkCollisions(events);
  }

  /** Pulls every segment towards the one in front of it, preserving BODY_SPACING. */
  private followBody(): void {
    const body = this.state.body;
    for (let index = 1; index < body.length; index += 1) {
      const previous = body[index - 1]!;
      const current = body[index]!;
      const dx = toroidalDelta(current.x, previous.x);
      const dy = toroidalDelta(current.y, previous.y);
      const distance = Math.hypot(dx, dy);
      if (distance <= BODY_SPACING) continue;
      const scale = (distance - BODY_SPACING) / distance;
      current.x = wrapPosition(current.x + dx * scale);
      current.y = wrapPosition(current.y + dy * scale);
    }
  }

  private grow(amount: number): void {
    const body = this.state.body;
    for (let index = 0; index < amount; index += 1) {
      if (body.length >= MAX_BODY) break;
      const tail = body[body.length - 1];
      if (!tail) break;
      body.push({ x: tail.x, y: tail.y });
    }
  }

  private consumePickups(events: SnakeEvent[]): void {
    const state = this.state;
    const head = state.body[0];
    if (!head) return;

    if (toroidalDistance(head.x, head.y, state.food.x, state.food.y) <= HEAD_RADIUS + FOOD_RADIUS) {
      const x = state.food.x;
      const y = state.food.y;
      state.score += FOOD_SCORE;
      state.foodsEaten += 1;
      this.grow(GROW_NORMAL);
      events.push({
        type: 'eat',
        kind: 'normal',
        x,
        y,
        points: FOOD_SCORE,
        length: state.body.length,
      });
      state.food = spawnFood(state, this.rng);
      if (!state.bonus && this.rng() < GOLD_CHANCE) {
        const gold = spawnGold(state, this.rng);
        if (gold) state.bonus = gold;
      }
      if (!state.powerup && this.rng() < POWERUP_CHANCE) {
        const powerup = spawnPowerup(state, this.rng);
        if (powerup) state.powerup = powerup;
      }
      this.ensureObstacles();
    }

    const bonus = state.bonus;
    if (bonus && toroidalDistance(head.x, head.y, bonus.x, bonus.y) <= HEAD_RADIUS + GOLD_RADIUS) {
      state.score += GOLD_SCORE;
      state.goldsEaten += 1;
      state.surge = SURGE_TIME;
      this.grow(GROW_GOLD);
      state.bonus = null;
      events.push({
        type: 'eat',
        kind: 'gold',
        x: bonus.x,
        y: bonus.y,
        points: GOLD_SCORE,
        length: state.body.length,
      });
    }

    const powerup = state.powerup;
    if (
      powerup &&
      toroidalDistance(head.x, head.y, powerup.x, powerup.y) <= HEAD_RADIUS + POWERUP_RADIUS
    ) {
      state.score += POWERUP_SCORE;
      state.shieldsTaken += 1;
      state.shield = true;
      state.powerup = null;
      events.push({
        type: 'powerup',
        kind: 'shield',
        x: powerup.x,
        y: powerup.y,
        points: POWERUP_SCORE,
      });
    }
  }

  private ensureObstacles(): void {
    const state = this.state;
    const target = Math.min(MAX_OBSTACLES, Math.floor(state.foodsEaten / OBSTACLE_EVERY_FOODS));
    while (state.obstacles.length < target) {
      const point = findSpot(state, this.rng, isObstacleSpotSafe, OBSTACLE_MARGIN);
      if (!point) break;
      state.obstacles.push({
        id: state.nextObstacleId,
        x: point.x,
        y: point.y,
        size: OBSTACLE_SIZE,
      });
      state.nextObstacleId += 1;
    }
  }

  private checkCollisions(events: SnakeEvent[]): void {
    const state = this.state;
    if (state.invulnerable > 0) return;
    const head = state.body[0];
    if (!head) return;

    for (let index = SELF_COLLISION_SKIP; index < state.body.length; index += 1) {
      const point = state.body[index]!;
      if (toroidalDistance(head.x, head.y, point.x, point.y) < SELF_COLLISION_DISTANCE) {
        this.handleHit('self', null, events);
        return;
      }
    }

    for (const obstacle of state.obstacles) {
      if (
        toroidalDistance(head.x, head.y, obstacle.x, obstacle.y) <
        HEAD_RADIUS + obstacle.size / 2
      ) {
        this.handleHit('obstacle', obstacle, events);
        return;
      }
    }
  }

  private handleHit(cause: DeathCause, obstacle: Obstacle | null, events: SnakeEvent[]): void {
    const state = this.state;
    const head = state.body[0];
    if (!head) return;
    if (state.shield) {
      state.shield = false;
      state.shieldAbsorbs += 1;
      state.invulnerable = SHIELD_INVULNERABLE;
      if (obstacle) {
        const index = state.obstacles.indexOf(obstacle);
        if (index >= 0) state.obstacles.splice(index, 1);
      }
      events.push({ type: 'shield-absorb', x: head.x, y: head.y, cause });
      return;
    }
    state.status = 'finished';
    state.deathCause = cause;
    events.push({ type: 'game-over', cause, x: head.x, y: head.y, summary: this.summary() });
  }
}
