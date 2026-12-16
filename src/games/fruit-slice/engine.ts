/**
 * Pure rules for Fruit Slice (果切达人).
 *
 * A 60-second fruit-cutting run. Whole fruits and the occasional bomb are launched
 * from below the board and follow gravity arcs. The player sweeps a blade (a segment
 * between two pointer samples) across them: every fruit the blade crosses scores,
 * several fruits in one sweep earn a stroke bonus, and a continuous streak raises the
 * combo multiplier. Missed fruit and sliced bombs each cost one of three lives.
 *
 * The module is DOM-free: no document, window, audio or storage. The game layer owns
 * visuals, sound and persistence. Coordinates are board pixels (the board is the
 * Canvas CSS box), so the same rules work on any viewport; gravity and fruit size
 * scale with the board height. A seeded `random` source keeps spawns repeatable in
 * tests.
 */

export type FruitKind = 'watermelon' | 'orange' | 'apple' | 'lemon' | 'peach';
export type EntityKind = FruitKind | 'bomb';
export type RunStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type EndReason = 'time' | 'lives';

export interface FieldSize {
  width: number;
  height: number;
}

/** A launched fruit or bomb. Sliced entities are removed and reported as events. */
export interface Entity {
  id: number;
  kind: EntityKind;
  radius: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Visual spin in radians. */
  rotation: number;
  /** Radians per second. */
  spin: number;
}

export interface SliceEvent {
  type: 'slice';
  kind: FruitKind;
  x: number;
  y: number;
  radius: number;
  /** Blade direction in radians (used for the cut angle). */
  angle: number;
  points: number;
  combo: number;
  /** Fruits cut so far in this continuous stroke, including this one. */
  strokeCount: number;
}

export interface MissEvent {
  type: 'miss';
  kind: FruitKind;
  x: number;
  y: number;
}

export interface BombEvent {
  type: 'bomb';
  x: number;
  y: number;
  lives: number;
}

export interface RunSummary {
  score: number;
  bestCombo: number;
  sliced: number;
  missed: number;
  bombsHit: number;
  livesLeft: number;
  timeLeft: number;
  reason: EndReason;
}

export interface GameOverEvent {
  type: 'game-over';
  summary: RunSummary;
}

export type FruitSliceEvent = SliceEvent | MissEvent | BombEvent | GameOverEvent;

export interface FruitSliceOptions {
  /** Deterministic source in [0, 1); defaults to Math.random. */
  random?: () => number;
  /** Round length in seconds (default 60, clamped to 1..600). */
  roundSeconds?: number;
  /** Starting lives (default 3, clamped to 1..9). */
  lives?: number;
  /** Fixed bomb probability per spawned item; omit to ramp from 6% to 16%. */
  bombChance?: number;
  /** Seconds between spawn waves at the start (default 1.25, clamped to 0.35..5). */
  spawnIntervalSeconds?: number;
}

export const DEFAULT_ROUND_SECONDS = 60;
export const DEFAULT_LIVES = 3;
export const COMBO_WINDOW_SECONDS = 1.5;
/** A continuous drag keeps its multi-cut count only while it keeps cutting fruit. */
export const STROKE_IDLE_RESET_SECONDS = 0.6;
export const MAX_COMBO_BONUS = 20;
export const COMBO_BONUS_STEP = 0.1;
export const STROKE_BONUS_STEP = 0.5;
export const MAX_BEST = 9_999_999;
export const BEST_KEY = 'best';

/** Base points before combo and multi-cut bonuses. */
export const FRUIT_POINTS: Readonly<Record<FruitKind, number>> = {
  watermelon: 16,
  orange: 12,
  apple: 10,
  lemon: 14,
  peach: 18,
};

const FRUIT_RADII: Readonly<Record<FruitKind, number>> = {
  watermelon: 42,
  orange: 32,
  apple: 33,
  lemon: 31,
  peach: 35,
};

const BOMB_RADIUS = 31;
const REFERENCE_HEIGHT = 720;
const GRAVITY_PER_HEIGHT = 2.1;
const MAX_FRAME_SECONDS = 0.05;
const MAX_ENTITIES = 12;
const BOMB_GRACE_SECONDS = 2;
const FIRST_WAVE_SECONDS = 0;
const KIND_WEIGHTS: ReadonlyArray<readonly [FruitKind, number]> = [
  ['watermelon', 1.1],
  ['orange', 3],
  ['apple', 2.8],
  ['lemon', 2.2],
  ['peach', 1.4],
];
const KIND_WEIGHT_TOTAL = KIND_WEIGHTS.reduce((total, entry) => total + entry[1], 0);
const MAX_BOMB_CHANCE = 1;
const MAX_STEP_SPAWN_WAVES = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampOption(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return clamp(value, min, max);
}

function pickFruitKind(roll: number): FruitKind {
  let remaining = clamp(roll, 0, 0.999_999) * KIND_WEIGHT_TOTAL;
  for (const [kind, weight] of KIND_WEIGHTS) {
    remaining -= weight;
    if (remaining < 0) return kind;
  }
  return 'apple';
}

/**
 * Score for one sliced fruit.
 * - Multi-cut: each extra fruit in the same sweep adds +50% to every fruit.
 * - Combo: +10% per consecutive fruit, capped at +200% (x3).
 */
export function slicePoints(base: number, strokeCount: number, combo: number): number {
  const safeBase = Number.isFinite(base) ? Math.max(0, base) : 0;
  const stroke = Math.max(
    1,
    Math.min(8, Math.floor(Number.isFinite(strokeCount) ? strokeCount : 1)),
  );
  const streak = Math.max(1, Math.floor(Number.isFinite(combo) ? combo : 1));
  const strokeMultiplier = 1 + STROKE_BONUS_STEP * (stroke - 1);
  const comboMultiplier = 1 + COMBO_BONUS_STEP * Math.min(streak - 1, MAX_COMBO_BONUS);
  return Math.round(safeBase * strokeMultiplier * comboMultiplier);
}

/** True when the segment AB comes within `radius` of the circle centre (touching counts). */
export function segmentIntersectsCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  let t = 0;
  if (lengthSq > 0) {
    t = ((cx - ax) * dx + (cy - ay) * dy) / lengthSq;
    t = clamp(t, 0, 1);
  }
  const px = ax + dx * t;
  const py = ay + dy * t;
  const r = Math.max(0, radius);
  return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= r * r;
}

/** Coerces untrusted storage data into a safe, non-negative integer score. */
export function sanitizeBest(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_BEST, Math.max(0, Math.floor(value)));
}

/** A run beats the record only when it scores at all and exceeds the stored best. */
export function isNewRecord(score: number, best: number): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(best)) return false;
  return score > 0 && score > best;
}

export class FruitSliceEngine {
  readonly random: () => number;
  readonly roundSeconds: number;
  readonly maxLives: number;
  readonly field: FieldSize = { width: 900, height: 600 };

  status: RunStatus = 'idle';
  endReason: EndReason | null = null;
  score = 0;
  combo = 0;
  bestCombo = 0;
  lives: number;
  timeLeft: number;
  elapsed = 0;
  sliced = 0;
  missed = 0;
  bombsHit = 0;
  entities: Entity[] = [];

  private comboTimer = 0;
  private strokeActive = false;
  private strokeFruits = 0;
  private strokeIdle = 0;
  private spawnTimer = FIRST_WAVE_SECONDS;
  private nextId = 1;
  private fieldReady = false;
  private readonly baseSpawnInterval: number;
  private readonly bombChanceOverride: number | null;

  constructor(options: FruitSliceOptions = {}) {
    this.random = options.random ?? Math.random;
    this.roundSeconds = clampOption(options.roundSeconds, DEFAULT_ROUND_SECONDS, 1, 600);
    this.maxLives = Math.floor(clampOption(options.lives, DEFAULT_LIVES, 1, 9));
    this.baseSpawnInterval = clampOption(options.spawnIntervalSeconds, 1.25, 0.35, 5);
    this.bombChanceOverride =
      options.bombChance === undefined || !Number.isFinite(options.bombChance)
        ? null
        : clamp(options.bombChance, 0, MAX_BOMB_CHANCE);
    this.lives = this.maxLives;
    this.timeLeft = this.roundSeconds;
  }

  /** Resizes the board; entities already in flight are scaled with it. */
  setField(width: number, height: number): void {
    const nextWidth = Number.isFinite(width) ? Math.max(1, width) : 1;
    const nextHeight = Number.isFinite(height) ? Math.max(1, height) : 1;
    if (!this.fieldReady) {
      this.field.width = nextWidth;
      this.field.height = nextHeight;
      this.fieldReady = true;
      return;
    }
    if (this.field.width === nextWidth && this.field.height === nextHeight) return;
    const sx = nextWidth / this.field.width;
    const sy = nextHeight / this.field.height;
    const sr = Math.sqrt(sx * sy);
    for (const entity of this.entities) {
      entity.x *= sx;
      entity.y *= sy;
      entity.vx *= sx;
      entity.vy *= sy;
      entity.radius *= sr;
    }
    this.field.width = nextWidth;
    this.field.height = nextHeight;
  }

  start(): void {
    this.status = 'playing';
    this.endReason = null;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lives = this.maxLives;
    this.timeLeft = this.roundSeconds;
    this.elapsed = 0;
    this.sliced = 0;
    this.missed = 0;
    this.bombsHit = 0;
    this.entities = [];
    this.comboTimer = 0;
    this.strokeActive = false;
    this.strokeFruits = 0;
    this.strokeIdle = 0;
    this.spawnTimer = FIRST_WAVE_SECONDS;
  }

  restart(): void {
    this.start();
  }

  /** Starts counting fruits for the multi-cut bonus of one continuous drag. */
  beginStroke(): void {
    this.strokeActive = true;
    this.strokeFruits = 0;
    this.strokeIdle = 0;
  }

  /** Ends the current drag; the next drag starts the multi-cut count again. */
  endStroke(): void {
    this.strokeActive = false;
    this.strokeFruits = 0;
    this.strokeIdle = 0;
  }

  pause(): void {
    if (this.status === 'playing') this.status = 'paused';
    this.endStroke();
  }

  resume(): void {
    if (this.status === 'paused') this.status = 'playing';
  }

  /** Advances physics, spawning, the timer and miss detection. */
  update(dtSeconds: number): FruitSliceEvent[] {
    const events: FruitSliceEvent[] = [];
    if (this.status !== 'playing') return events;
    const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0, MAX_FRAME_SECONDS);
    if (dt <= 0) return events;

    this.elapsed = Math.min(this.roundSeconds, this.elapsed + dt);
    this.timeLeft = Math.max(0, this.roundSeconds - this.elapsed);
    if (this.combo > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer <= 0) this.combo = 0;
    }

    if (this.strokeActive && this.strokeFruits > 0) {
      this.strokeIdle += dt;
      if (this.strokeIdle >= STROKE_IDLE_RESET_SECONDS) {
        this.strokeFruits = 0;
        this.strokeIdle = 0;
      }
    }

    this.spawnTimer -= dt;
    let waves = 0;
    while (this.spawnTimer <= 0 && waves < MAX_STEP_SPAWN_WAVES && this.status === 'playing') {
      this.spawnWave();
      this.spawnTimer += this.spawnInterval();
      waves += 1;
    }

    this.stepEntities(dt, events);

    if (this.status === 'playing' && this.timeLeft <= 0) this.finish('time', events);
    return events;
  }

  /**
   * Cuts every entity the blade segment crosses. Fruits are scored first, then bombs
   * cost a life. The multi-cut bonus counts fruit cut so far in the current drag, so a
   * slow swipe across several fruits keeps its bonus between frames.
   */
  slice(ax: number, ay: number, bx: number, by: number): FruitSliceEvent[] {
    const events: FruitSliceEvent[] = [];
    if (this.status !== 'playing') return events;
    if (![ax, ay, bx, by].every((value) => Number.isFinite(value))) return events;
    // A slice without beginStroke() still counts as a complete one-call stroke.
    const oneShot = !this.strokeActive;
    if (oneShot) this.strokeFruits = 0;

    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const hits: Array<{ entity: Entity; t: number }> = [];
    for (const entity of this.entities) {
      if (!segmentIntersectsCircle(ax, ay, bx, by, entity.x, entity.y, entity.radius)) continue;
      const t =
        lengthSq > 0 ? clamp(((entity.x - ax) * dx + (entity.y - ay) * dy) / lengthSq, 0, 1) : 0;
      hits.push({ entity, t });
    }
    if (hits.length === 0) return events;

    hits.sort((a, b) => a.t - b.t);
    const fruits: Entity[] = [];
    const bombs: Entity[] = [];
    for (const hit of hits) {
      if (hit.entity.kind === 'bomb') bombs.push(hit.entity);
      else fruits.push(hit.entity);
    }

    const angle = Math.atan2(dy, dx);
    const cutIds = new Set<number>();

    for (const entity of fruits) {
      if (entity.kind === 'bomb') continue;
      cutIds.add(entity.id);
      this.combo += 1;
      this.strokeFruits += 1;
      this.strokeIdle = 0;
      this.comboTimer = COMBO_WINDOW_SECONDS;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = slicePoints(FRUIT_POINTS[entity.kind], this.strokeFruits, this.combo);
      this.score += points;
      this.sliced += 1;
      events.push({
        type: 'slice',
        kind: entity.kind,
        x: entity.x,
        y: entity.y,
        radius: entity.radius,
        angle,
        points,
        combo: this.combo,
        strokeCount: this.strokeFruits,
      });
    }

    for (const entity of bombs) {
      cutIds.add(entity.id);
      this.lives = Math.max(0, this.lives - 1);
      this.bombsHit += 1;
      this.combo = 0;
      this.comboTimer = 0;
      events.push({ type: 'bomb', x: entity.x, y: entity.y, lives: this.lives });
    }

    if (cutIds.size > 0) {
      this.entities = this.entities.filter((entity) => !cutIds.has(entity.id));
    }
    if (this.status === 'playing' && this.lives <= 0) this.finish('lives', events);
    if (oneShot) this.strokeFruits = 0;
    return events;
  }

  private spawnInterval(): number {
    const progress = this.roundSeconds > 0 ? this.elapsed / this.roundSeconds : 1;
    return Math.max(0.35, this.baseSpawnInterval * (1 - 0.45 * progress));
  }

  private gravity(): number {
    return Math.max(240, this.field.height * GRAVITY_PER_HEIGHT);
  }

  private radiusScale(): number {
    return clamp(this.field.height / REFERENCE_HEIGHT, 0.6, 1.4);
  }

  private spawnWave(): void {
    const progress = this.roundSeconds > 0 ? this.elapsed / this.roundSeconds : 1;
    const maxCount = progress >= 0.5 ? 3 : 2;
    const count = 1 + Math.floor(this.random() * maxCount);
    const chance =
      this.bombChanceOverride ?? (this.elapsed < BOMB_GRACE_SECONDS ? 0 : 0.06 + 0.1 * progress);
    for (let index = 0; index < count; index += 1) {
      if (this.entities.length >= MAX_ENTITIES) return;
      // Items in one wave get their own horizontal band, so they never stack up.
      const slot = (index + 0.15 + this.random() * 0.7) / count;
      if (this.random() < chance) this.spawnEntity('bomb', slot);
      else this.spawnEntity(pickFruitKind(this.random()), slot);
    }
  }

  private spawnEntity(kind: EntityKind, slot: number): void {
    const { width, height } = this.field;
    const scale = this.radiusScale();
    const baseRadius = kind === 'bomb' ? BOMB_RADIUS : FRUIT_RADII[kind];
    const radius = baseRadius * scale;
    const margin = Math.min(width * 0.16, radius + 12);
    const span = Math.max(1, width - margin * 2);
    const x = margin + clamp(slot, 0, 1) * span;
    const y = height + radius + this.random() * height * 0.04;
    const gravity = this.gravity();
    const apex = height * (0.55 + this.random() * 0.24);
    const speed = Math.sqrt(2 * gravity * Math.max(apex, height * 0.2));
    const flight = (2 * speed) / gravity;
    const targetX = width * (0.12 + this.random() * 0.76);
    const vx = clamp((targetX - x) / Math.max(flight, 0.2), -width * 0.6, width * 0.6);
    this.entities.push({
      id: this.nextId,
      kind,
      radius,
      x,
      y,
      vx,
      vy: -speed,
      rotation: this.random() * Math.PI * 2,
      spin: (this.random() * 2 - 1) * 2.6,
    });
    this.nextId += 1;
  }

  private stepEntities(dt: number, events: FruitSliceEvent[]): void {
    const gravity = this.gravity();
    const { width, height } = this.field;
    const survivors: Entity[] = [];
    for (const entity of this.entities) {
      entity.vy += gravity * dt;
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.rotation += entity.spin * dt;

      // Spawned below the board, so only a downward-moving entity can "leave".
      const below = entity.y - entity.radius > height + 6;
      const side = entity.x + entity.radius < -12 || entity.x - entity.radius > width + 12;
      if (entity.vy <= 0 || (!below && !side)) {
        survivors.push(entity);
        continue;
      }
      if (entity.kind === 'bomb') continue;

      this.missed += 1;
      this.combo = 0;
      this.comboTimer = 0;
      this.lives = Math.max(0, this.lives - 1);
      events.push({
        type: 'miss',
        kind: entity.kind,
        x: clamp(entity.x, 0, width),
        y: height - entity.radius,
      });
      if (this.lives <= 0) {
        this.entities = survivors;
        this.finish('lives', events);
        return;
      }
    }
    this.entities = survivors;
  }

  private finish(reason: EndReason, events: FruitSliceEvent[]): void {
    if (this.status !== 'playing') return;
    const summary: RunSummary = {
      score: this.score,
      bestCombo: this.bestCombo,
      sliced: this.sliced,
      missed: this.missed,
      bombsHit: this.bombsHit,
      livesLeft: this.lives,
      timeLeft: this.timeLeft,
      reason,
    };
    this.status = 'finished';
    this.endReason = reason;
    this.entities = [];
    this.strokeActive = false;
    this.strokeFruits = 0;
    events.push({ type: 'game-over', summary });
  }
}
