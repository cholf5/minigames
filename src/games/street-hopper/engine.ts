/**
 * Pure rules for Street Hopper (街道穿越).
 *
 * The field is a 13 × 13 grid, row 0 at the top:
 *   row 0        goal bank — five home slots at columns 0, 3, 6, 9, 12
 *   rows 1..5    river — the player must stand on a drifting log
 *   row 6        median — safe grass
 *   rows 7..11   road — vehicles move back and forth
 *   row 12       start bank — safe grass
 *
 * The player's `x` is a continuous column coordinate measured in cells
 * (0.5 = centre of column 0, 12.5 = centre of column 12), so logs can carry
 * the player off the grid. All randomness arrives through an injectable rng,
 * which keeps the engine deterministic and fully unit-testable in Node.
 */

export type GameStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type Direction = 'up' | 'down' | 'left' | 'right';
export type LaneKind = 'road' | 'river';

export const COLS = 13;
export const ROWS = 13;
export const GOAL_ROW = 0;
export const MEDIAN_ROW = 6;
export const START_ROW = 12;
export const HOME_COLS = [0, 3, 6, 9, 12] as const;
export const HOME_COUNT = HOME_COLS.length;
/** Centre of the middle column. */
export const START_X = 6.5;

/** Extra track length on both sides so entities slide in and out off-screen. */
export const LANE_MARGIN = 3;
export const LANE_LOOP = COLS + LANE_MARGIN * 2;

export const START_LIVES = 3;
/** Half of the player's collision box, in cells. */
export const PLAYER_HALF_WIDTH = 0.3;
/** Minimum gap between two hops, in seconds. */
export const HOP_COOLDOWN = 0.075;
/** Largest simulation step accepted by `update`, in seconds. */
export const MAX_STEP_SECONDS = 0.1;
/** The player drifts out of the field and drowns beyond these margins. */
export const RIVER_DROWN_MARGIN = 0.2;

export const FORWARD_POINTS = 10;
export const HOME_POINTS = 50;
export const LEVEL_CLEAR_BASE = 100;
export const LEVEL_TIME_BONUS = 2;
export const BASE_TIME_LIMIT = 40;
export const MIN_TIME_LIMIT = 20;
export const TIME_LIMIT_STEP = 2;
export const SPEED_STEP = 0.13;
export const MAX_SPEED_MULTIPLIER = 2.2;

export interface PlayerState {
  /** Continuous column position in cells. */
  x: number;
  row: number;
}

export interface RideRef {
  row: number;
  index: number;
  /** Player x minus log left edge, preserved while riding. */
  offset: number;
}

export interface LaneEntity {
  index: number;
  x: number;
  length: number;
}

export interface Lane {
  row: number;
  kind: LaneKind;
  direction: 1 | -1;
  /** Cells per second, already scaled for the level. */
  speed: number;
  /** Length of the wrapped track, in cells. */
  loop: number;
  /** Nominal distance between entities, in cells. */
  period: number;
  bases: number[];
  lengths: number[];
  /** Accumulated distance travelled by this lane. */
  offset: number;
}

export type GameEvent =
  | { type: 'hop'; direction: Direction }
  | { type: 'hit'; lives: number }
  | { type: 'drown'; lives: number }
  | { type: 'timeout'; lives: number }
  | { type: 'home'; slot: number; filled: number }
  | { type: 'level-complete'; level: number; bonus: number; timeLeft: number }
  | { type: 'game-over'; score: number; level: number };

export interface EngineOptions {
  rng?: () => number;
}

interface LaneSpec {
  row: number;
  direction: 1 | -1;
  baseSpeed: number;
  baseLength: number;
  baseCount: number;
}

const ROAD_SPECS: readonly LaneSpec[] = [
  { row: 11, direction: -1, baseSpeed: 1.8, baseLength: 1.35, baseCount: 3 },
  { row: 10, direction: 1, baseSpeed: 2.3, baseLength: 2.1, baseCount: 3 },
  { row: 9, direction: -1, baseSpeed: 2.7, baseLength: 1.1, baseCount: 4 },
  { row: 8, direction: 1, baseSpeed: 2.0, baseLength: 1.6, baseCount: 3 },
  { row: 7, direction: -1, baseSpeed: 2.5, baseLength: 1.2, baseCount: 4 },
];

const RIVER_SPECS: readonly LaneSpec[] = [
  { row: 5, direction: 1, baseSpeed: 1.1, baseLength: 3.4, baseCount: 3 },
  { row: 4, direction: -1, baseSpeed: 1.4, baseLength: 2.8, baseCount: 3 },
  { row: 3, direction: 1, baseSpeed: 1.0, baseLength: 3.8, baseCount: 3 },
  { row: 2, direction: -1, baseSpeed: 1.3, baseLength: 3.0, baseCount: 3 },
  { row: 1, direction: 1, baseSpeed: 1.2, baseLength: 3.2, baseCount: 3 },
];

const HOP_STEPS: Record<Direction, { row: number; x: number }> = {
  up: { row: -1, x: 0 },
  down: { row: 1, x: 0 },
  left: { row: 0, x: -1 },
  right: { row: 0, x: 1 },
};

/** Positive modulo, safe for negative accumulated movement. */
export function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}

export function isRiverRow(row: number): boolean {
  return row >= 1 && row <= 5;
}

export function isRoadRow(row: number): boolean {
  return row >= 7 && row <= 11;
}

/** Returns the home slot index at a given x, or -1 when the player is over the bank. */
export function homeSlotAt(x: number): number {
  for (let index = 0; index < HOME_COLS.length; index += 1) {
    if (Math.abs(x - (HOME_COLS[index] + 0.5)) <= 0.5) return index;
  }
  return -1;
}

/** Per-life time limit: 40 s at level 1, shrinking by 2 s per level down to 20 s. */
export function timeLimitForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(Number.isFinite(level) ? level : 1));
  return Math.max(MIN_TIME_LIMIT, BASE_TIME_LIMIT - (safeLevel - 1) * TIME_LIMIT_STEP);
}

/** Speed multiplier: +13 % per level, capped at 2.2×. */
export function speedMultiplierForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(Number.isFinite(level) ? level : 1));
  return Math.min(MAX_SPEED_MULTIPLIER, 1 + (safeLevel - 1) * SPEED_STEP);
}

/** Deterministic lane layout for a level; vehicles grow denser from level 4 on. */
export function buildLanes(level: number, rng: () => number): Lane[] {
  const safeLevel = Math.max(1, Math.floor(Number.isFinite(level) ? level : 1));
  const speedScale = speedMultiplierForLevel(safeLevel);
  const extraVehicles = safeLevel >= 4 ? 1 : 0;
  const lanes: Lane[] = [];

  for (const spec of ROAD_SPECS) {
    const count = Math.min(4, spec.baseCount + extraVehicles);
    const loop = LANE_LOOP;
    const period = loop / count;
    lanes.push({
      row: spec.row,
      kind: 'road',
      direction: spec.direction,
      speed: spec.baseSpeed * speedScale,
      loop,
      period,
      bases: Array.from({ length: count }, (_, index) => index * period),
      // Alternate a slightly longer van so traffic does not look copy-pasted.
      lengths: Array.from(
        { length: count },
        (_, index) => spec.baseLength * (index % 2 === 1 ? 1.16 : 1),
      ),
      offset: wrap(rng(), 1) * loop,
    });
  }

  const logScale = Math.max(0.7, 1 - 0.05 * (safeLevel - 1));
  for (const spec of RIVER_SPECS) {
    const count = spec.baseCount;
    const loop = LANE_LOOP;
    const period = loop / count;
    lanes.push({
      row: spec.row,
      kind: 'river',
      direction: spec.direction,
      speed: spec.baseSpeed * speedScale,
      loop,
      period,
      bases: Array.from({ length: count }, (_, index) => index * period),
      lengths: Array.from({ length: count }, () => spec.baseLength * logScale),
      offset: wrap(rng(), 1) * loop,
    });
  }

  return lanes.sort((a, b) => a.row - b.row);
}

/** Current world rectangles of every entity on a lane. */
export function entitiesForLane(lane: Lane): LaneEntity[] {
  const phase = lane.offset * lane.direction;
  return lane.lengths.map((length, index) => ({
    index,
    x: wrap(lane.bases[index] + phase, lane.loop) - LANE_MARGIN,
    length,
  }));
}

/** Index of the first log whose deck covers x, or -1. */
export function findLogIndex(lane: Lane, x: number): number {
  const entities = entitiesForLane(lane);
  for (const entity of entities) {
    if (x >= entity.x && x <= entity.x + entity.length) return entity.index;
  }
  return -1;
}

export class StreetHopperEngine {
  status: GameStatus = 'idle';
  level = 1;
  score = 0;
  lives = START_LIVES;
  timeLimit = timeLimitForLevel(1);
  timeLeft = timeLimitForLevel(1);
  player: PlayerState = { x: START_X, row: START_ROW };
  ride: RideRef | null = null;
  lanes: Lane[] = [];
  homes: boolean[] = HOME_COLS.map(() => false);

  private readonly rng: () => number;
  private pendingEvents: GameEvent[] = [];
  private cooldown = 0;
  private bestRowThisLife = START_ROW;

  constructor(options: EngineOptions = {}) {
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
    this.resetRun();
    this.status = 'idle';
    this.pendingEvents = [];
  }

  start(): void {
    if (this.status === 'playing' || this.status === 'paused') return;
    this.resetRun();
    this.status = 'playing';
  }

  restart(): void {
    this.resetRun();
    this.status = 'playing';
  }

  pause(): void {
    if (this.status === 'playing') this.status = 'paused';
  }

  resume(): void {
    if (this.status === 'paused') this.status = 'playing';
  }

  drainEvents(): GameEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  laneAt(row: number): Lane | undefined {
    return this.lanes.find((lane) => lane.row === row);
  }

  /** Attempts a single grid hop. Returns true when the player actually moved. */
  tryHop(direction: Direction): boolean {
    if (this.status !== 'playing' || this.cooldown > 0) return false;
    const step = HOP_STEPS[direction];
    const targetRow = this.player.row + step.row;
    const targetX = this.player.x + step.x;

    if (targetRow < GOAL_ROW || targetRow > START_ROW) return false;
    if (targetX < 0.5 || targetX > COLS - 0.5) return false;

    if (targetRow === GOAL_ROW) {
      const slot = homeSlotAt(targetX);
      if (slot < 0 || this.homes[slot]) return false;
      this.cooldown = HOP_COOLDOWN;
      this.ride = null;
      this.player.row = GOAL_ROW;
      this.player.x = targetX;
      this.pendingEvents.push({ type: 'hop', direction });
      this.enterHome(slot);
      return true;
    }

    this.cooldown = HOP_COOLDOWN;
    this.ride = null;
    this.player.row = targetRow;
    this.player.x = targetX;
    this.pendingEvents.push({ type: 'hop', direction });

    if (targetRow < this.bestRowThisLife) {
      this.score += (this.bestRowThisLife - targetRow) * FORWARD_POINTS;
      this.bestRowThisLife = targetRow;
    }

    if (isRoadRow(targetRow)) {
      this.checkVehicleCollision();
    } else if (isRiverRow(targetRow)) {
      this.boardLog(targetRow);
    }
    return true;
  }

  update(dtSeconds: number): void {
    if (this.status !== 'playing') return;
    const dt = Math.min(Math.max(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0), MAX_STEP_SECONDS);
    if (dt <= 0) return;

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    for (const lane of this.lanes) lane.offset += lane.speed * dt;

    if (this.ride) {
      const lane = this.laneAt(this.ride.row);
      const log = lane ? entitiesForLane(lane)[this.ride.index] : undefined;
      if (!lane || !log) {
        this.ride = null;
        this.loseLife('drown');
        return;
      }
      this.player.x = log.x + this.ride.offset;
      if (this.player.x < RIVER_DROWN_MARGIN || this.player.x > COLS - RIVER_DROWN_MARGIN) {
        this.loseLife('drown');
        return;
      }
    } else if (isRiverRow(this.player.row)) {
      // Safety net: a player standing in the river without a ride drowns.
      this.boardLog(this.player.row);
      if (this.status !== 'playing') return;
    }

    if (isRoadRow(this.player.row)) {
      this.checkVehicleCollision();
      if (this.status !== 'playing') return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft <= 0) this.loseLife('timeout');
  }

  private resetRun(): void {
    this.level = 1;
    this.score = 0;
    this.lives = START_LIVES;
    this.lanes = buildLanes(1, this.rng);
    this.homes = HOME_COLS.map(() => false);
    this.timeLimit = timeLimitForLevel(1);
    this.timeLeft = this.timeLimit;
    this.cooldown = 0;
    this.pendingEvents = [];
    this.placeAtStart();
  }

  private placeAtStart(): void {
    this.player = { x: START_X, row: START_ROW };
    this.ride = null;
    this.bestRowThisLife = START_ROW;
    this.timeLimit = timeLimitForLevel(this.level);
    this.timeLeft = this.timeLimit;
    this.cooldown = 0;
  }

  private boardLog(row: number): void {
    const lane = this.laneAt(row);
    if (!lane) {
      this.loseLife('drown');
      return;
    }
    const index = findLogIndex(lane, this.player.x);
    if (index < 0) {
      this.loseLife('drown');
      return;
    }
    const log = entitiesForLane(lane)[index];
    this.ride = { row, index, offset: this.player.x - log.x };
    this.player.x = log.x + this.ride.offset;
  }

  private checkVehicleCollision(): void {
    const lane = this.laneAt(this.player.row);
    if (!lane || lane.kind !== 'road') return;
    const left = this.player.x - PLAYER_HALF_WIDTH;
    const right = this.player.x + PLAYER_HALF_WIDTH;
    const crashed = entitiesForLane(lane).some(
      (entity) => right > entity.x + 0.05 && left < entity.x + entity.length - 0.05,
    );
    if (crashed) this.loseLife('hit');
  }

  private enterHome(slot: number): void {
    this.homes[slot] = true;
    this.score += HOME_POINTS;
    const filled = this.homes.filter(Boolean).length;
    this.pendingEvents.push({ type: 'home', slot, filled });

    if (filled === HOME_COLS.length) {
      this.completeLevel();
      return;
    }

    this.placeAtStart();
  }

  private completeLevel(): void {
    const clearedLevel = this.level;
    const remaining = this.timeLeft;
    const bonus = LEVEL_CLEAR_BASE * clearedLevel + Math.round(remaining * LEVEL_TIME_BONUS);
    this.score += bonus;
    this.level = clearedLevel + 1;
    this.lanes = buildLanes(this.level, this.rng);
    this.homes = HOME_COLS.map(() => false);
    this.placeAtStart();
    this.pendingEvents.push({
      type: 'level-complete',
      level: clearedLevel,
      bonus,
      timeLeft: remaining,
    });
  }

  private loseLife(reason: 'hit' | 'drown' | 'timeout'): void {
    const lives = Math.max(0, this.lives - 1);
    this.lives = lives;
    this.ride = null;
    this.pendingEvents.push({ type: reason, lives });

    if (lives <= 0) {
      this.status = 'finished';
      this.pendingEvents.push({ type: 'game-over', score: this.score, level: this.level });
      return;
    }

    this.placeAtStart();
  }
}
