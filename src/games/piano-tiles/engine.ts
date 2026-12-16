/**
 * Pure rules for 节奏点击 (Piano Tiles).
 *
 * Four lanes rain neon tiles toward a judgment line. The player taps a lane while its
 * tile is inside the timing window. The engine owns no timers and touches no DOM: the UI
 * feeds elapsed milliseconds through `advance()` and forwards taps through `tap()`, so
 * spawning, falling, judgment, combo scoring, lives, pausing and finishing are all
 * deterministic and unit testable.
 *
 * Coordinates are time based: every tile stores the moment (`hitAt`) its bottom edge
 * reaches the line plus the travel time it was spawned with, so rendering can derive a
 * progress value for any clock time without storing pixel state.
 */

export const LANE_COUNT = 4;
export const MAX_LIVES = 3;
export const PERFECT_WINDOW_MS = 60;
export const GOOD_WINDOW_MS = 150;
/** Upper bound for a single clock step; protects against a backgrounded tab jumping ahead. */
export const MAX_ADVANCE_MS = 1000;

export const FIRST_TILE_DELAY_MS = 2000;
/** How far ahead tiles are generated, so a tile always exists before it becomes visible. */
export const LOOKAHEAD_MS = 2600;
const MAX_BEATS_PER_ADVANCE = 200;

export const BASE_TRAVEL_MS = 1600;
export const MIN_TRAVEL_MS = 760;
export const TRAVEL_STEP_MS = 16;

export const BASE_INTERVAL_MS = 900;
export const MIN_INTERVAL_MS = 400;
export const INTERVAL_STEP_MS = 13;

export const DOUBLE_TILE_START = 18;
export const DOUBLE_TILE_STEP = 0.012;
export const DOUBLE_TILE_MAX = 0.32;

export const PERFECT_POINTS = 120;
export const GOOD_POINTS = 80;
export const MULTIPLIER_STEP = 10;
export const MAX_MULTIPLIER = 5;
export const LEVEL_TILE_STEP = 12;

export type Judgment = 'perfect' | 'good';
export type Phase = 'idle' | 'playing' | 'paused' | 'finished';
export type TileState = 'pending' | 'hit' | 'missed';

export interface Tile {
  id: number;
  lane: number;
  /** Clock time when the tile's bottom edge reaches the judgment line. */
  hitAt: number;
  /** Clock time when the tile enters the top of the track. */
  spawnAt: number;
  /** Travel time from top edge to the line, frozen when the tile is generated. */
  travelMs: number;
  state: TileState;
  judgment: Judgment | null;
}

export interface AdvanceResult {
  /** Tiles generated during this step. */
  spawned: number;
  /** Tiles whose window closed without a tap. */
  missed: Tile[];
  /** True when this step ended the run. */
  finished: boolean;
}

export type TapResult =
  | { kind: 'ignored'; reason: 'not-playing' | 'invalid-lane' }
  | {
      kind: 'hit';
      lane: number;
      judgment: Judgment;
      gained: number;
      multiplier: number;
      combo: number;
      score: number;
    }
  | {
      kind: 'wrong';
      lane: number;
      reason: 'empty' | 'early';
      lives: number;
      combo: number;
      finished: boolean;
    }
  | {
      kind: 'miss';
      lane: number;
      reason: 'late';
      lives: number;
      combo: number;
      finished: boolean;
    };

export interface PianoTilesEngineOptions {
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/** Tiles generated per beat interval, in milliseconds. Shrinks with every spawned tile. */
export function tileIntervalMs(serial: number): number {
  const step = Number.isFinite(serial) ? Math.max(0, Math.floor(serial)) : 0;
  return Math.max(MIN_INTERVAL_MS, BASE_INTERVAL_MS - step * INTERVAL_STEP_MS);
}

/** Fall duration at a given spawned-tile index. Later tiles fall faster. */
export function tileTravelMs(serial: number): number {
  const step = Number.isFinite(serial) ? Math.max(0, Math.floor(serial)) : 0;
  return Math.max(MIN_TRAVEL_MS, BASE_TRAVEL_MS - step * TRAVEL_STEP_MS);
}

/** Chance that a beat also spawns a second tile in another lane, ramping with difficulty. */
export function tileDoubleChance(serial: number): number {
  const step = Number.isFinite(serial) ? Math.max(0, Math.floor(serial)) : 0;
  if (step < DOUBLE_TILE_START) return 0;
  return Math.min(DOUBLE_TILE_MAX, (step - DOUBLE_TILE_START + 1) * DOUBLE_TILE_STEP);
}

/** Score multiplier earned by the current combo (1×–5×). */
export function comboMultiplier(combo: number): number {
  const value = Number.isFinite(combo) ? Math.max(0, Math.floor(combo)) : 0;
  return 1 + Math.min(MAX_MULTIPLIER - 1, Math.floor(value / MULTIPLIER_STEP));
}

/** Clamped 0–1 progress from spawn (0) to the judgment line (1). */
export function tileProgress(tile: Pick<Tile, 'spawnAt' | 'hitAt'>, nowMs: number): number {
  if (!Number.isFinite(nowMs)) return 0;
  const travel = tile.hitAt - tile.spawnAt;
  if (!Number.isFinite(travel) || travel <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - tile.spawnAt) / travel));
}

function clampSample(rng: () => number): number {
  const raw = rng();
  return Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
}

function isLane(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < LANE_COUNT;
}

/**
 * One run's state machine.
 *
 * - `idle` → `startRun()` → `playing`
 * - `playing` → `pause()` → `paused` → `resume()` → `playing`
 * - three mistakes (missed tile or wrong tap) → `finished`
 *
 * A tile's window is `[hitAt - GOOD_WINDOW_MS, hitAt + GOOD_WINDOW_MS]`; inside the
 * narrower perfect window the tap scores the perfect base. The multiplier is read from
 * the combo *before* the tap, so the 11th clean hit is the first one at 2×.
 */
export class PianoTilesEngine {
  phase: Phase = 'idle';
  nowMs = 0;
  lives = MAX_LIVES;
  score = 0;
  combo = 0;
  bestCombo = 0;
  hits = 0;
  perfects = 0;
  goods = 0;
  misses = 0;
  wrongTaps = 0;
  tilesSpawned = 0;
  doubleTiles = 0;
  tiles: Tile[] = [];

  private nextTileId = 1;
  private nextHitAt = 0;
  private lastLane: number | null = null;
  private readonly rng: () => number;

  constructor(options: PianoTilesEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
  }

  get currentMultiplier(): number {
    return comboMultiplier(this.combo);
  }

  get speedLevel(): number {
    return 1 + Math.floor(this.tilesSpawned / LEVEL_TILE_STEP);
  }

  get elapsedMs(): number {
    return this.nowMs;
  }

  get pendingTiles(): readonly Tile[] {
    return this.tiles;
  }

  /** Clears the run and returns to the start screen. */
  reset(): void {
    this.phase = 'idle';
    this.nowMs = 0;
    this.lives = MAX_LIVES;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.hits = 0;
    this.perfects = 0;
    this.goods = 0;
    this.misses = 0;
    this.wrongTaps = 0;
    this.tilesSpawned = 0;
    this.doubleTiles = 0;
    this.tiles = [];
    this.nextTileId = 1;
    this.nextHitAt = 0;
    this.lastLane = null;
  }

  /** Starts a fresh run and pre-generates the first tile. */
  startRun(): void {
    this.reset();
    this.phase = 'playing';
    this.nextHitAt = FIRST_TILE_DELAY_MS;
    this.spawnDue();
  }

  /**
   * Advances the clock and retires tiles whose window elapsed. A single step is clamped
   * to `MAX_ADVANCE_MS`; the UI additionally clamps its frame delta.
   */
  advance(deltaMs: number): AdvanceResult {
    if (this.phase !== 'playing') {
      return { spawned: 0, missed: [], finished: false };
    }

    const delta =
      typeof deltaMs === 'number' && Number.isFinite(deltaMs)
        ? Math.min(MAX_ADVANCE_MS, Math.max(0, deltaMs))
        : 0;
    this.nowMs += delta;
    const spawned = this.spawnDue();

    const missed: Tile[] = [];
    for (const tile of this.tiles) {
      if (this.nowMs > tile.hitAt + GOOD_WINDOW_MS) {
        tile.state = 'missed';
        missed.push(tile);
      }
    }

    if (missed.length > 0) {
      this.tiles = this.tiles.filter((tile) => tile.state === 'pending');
      this.combo = 0;
      this.misses += missed.length;
      this.lives = Math.max(0, this.lives - missed.length);
      if (this.lives === 0) this.finish();
    }

    return { spawned, missed, finished: this.lives === 0 };
  }

  /**
   * Registers a tap on one lane. A tile inside the window is consumed; a tap while the
   * nearest tile is still far away (or the lane is empty) costs one life.
   */
  tap(lane: number): TapResult {
    if (this.phase !== 'playing') return { kind: 'ignored', reason: 'not-playing' };
    if (!isLane(lane)) return { kind: 'ignored', reason: 'invalid-lane' };

    let candidate: Tile | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const tile of this.tiles) {
      if (tile.lane !== lane || tile.state !== 'pending') continue;
      const distance = Math.abs(tile.hitAt - this.nowMs);
      if (distance < bestDistance) {
        candidate = tile;
        bestDistance = distance;
      }
    }

    if (!candidate) return this.wrongTap(lane, 'empty');

    const delta = candidate.hitAt - this.nowMs;
    if (delta > GOOD_WINDOW_MS) return this.wrongTap(lane, 'early');

    if (delta < -GOOD_WINDOW_MS) {
      // Defensive: a tap that somehow lands after the window should count as a miss,
      // never as a fresh wrong tap on top of the miss.
      this.tiles = this.tiles.filter((tile) => tile !== candidate);
      candidate.state = 'missed';
      this.combo = 0;
      this.misses += 1;
      this.lives = Math.max(0, this.lives - 1);
      if (this.lives === 0) this.finish();
      return {
        kind: 'miss',
        lane,
        reason: 'late',
        lives: this.lives,
        combo: this.combo,
        finished: this.lives === 0,
      };
    }

    const judgment: Judgment = Math.abs(delta) <= PERFECT_WINDOW_MS ? 'perfect' : 'good';
    const multiplier = comboMultiplier(this.combo);
    const gained = (judgment === 'perfect' ? PERFECT_POINTS : GOOD_POINTS) * multiplier;

    this.tiles = this.tiles.filter((tile) => tile !== candidate);
    candidate.state = 'hit';
    candidate.judgment = judgment;
    this.score += gained;
    this.hits += 1;
    if (judgment === 'perfect') this.perfects += 1;
    else this.goods += 1;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);

    return {
      kind: 'hit',
      lane,
      judgment,
      gained,
      multiplier,
      combo: this.combo,
      score: this.score,
    };
  }

  pause(): boolean {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  private wrongTap(lane: number, reason: 'empty' | 'early'): TapResult {
    this.combo = 0;
    this.wrongTaps += 1;
    this.lives = Math.max(0, this.lives - 1);
    if (this.lives === 0) this.finish();
    return {
      kind: 'wrong',
      lane,
      reason,
      lives: this.lives,
      combo: this.combo,
      finished: this.phase === 'finished',
    };
  }

  private finish(): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.tiles = [];
  }

  private spawnDue(): number {
    let generated = 0;
    let beats = 0;
    while (this.nextHitAt <= this.nowMs + LOOKAHEAD_MS && beats < MAX_BEATS_PER_ADVANCE) {
      const serial = this.tilesSpawned;
      const travelMs = tileTravelMs(serial);
      const hitAt = this.nextHitAt;
      const lane = this.pickLane();
      this.pushTile(lane, hitAt, travelMs);
      generated += 1;

      const chance = tileDoubleChance(serial);
      if (chance > 0 && clampSample(this.rng) < chance) {
        this.pushTile(this.pickOtherLane(lane), hitAt, travelMs);
        this.doubleTiles += 1;
        generated += 1;
      }

      this.nextHitAt = hitAt + tileIntervalMs(serial);
      beats += 1;
    }
    return generated;
  }

  private pushTile(lane: number, hitAt: number, travelMs: number): void {
    this.tiles.push({
      id: this.nextTileId,
      lane,
      hitAt,
      spawnAt: hitAt - travelMs,
      travelMs,
      state: 'pending',
      judgment: null,
    });
    this.nextTileId += 1;
    this.tilesSpawned += 1;
    this.lastLane = lane;
  }

  /** Random lane, never repeating the previous lane twice in a row. */
  private pickLane(): number {
    const lane = Math.floor(clampSample(this.rng) * LANE_COUNT);
    if (this.lastLane !== null && lane === this.lastLane) {
      const offset = 1 + Math.floor(clampSample(this.rng) * (LANE_COUNT - 1));
      return (lane + offset) % LANE_COUNT;
    }
    return lane;
  }

  private pickOtherLane(lane: number): number {
    const offset = 1 + Math.floor(clampSample(this.rng) * (LANE_COUNT - 1));
    return (lane + offset) % LANE_COUNT;
  }
}

/** Best-run record persisted under `mini-games:piano-tiles:best`. */
export interface BestRecord {
  bestScore: number;
  bestCombo: number;
  runs: number;
  totalHits: number;
  totalPerfects: number;
}

export const EMPTY_BEST: BestRecord = {
  bestScore: 0,
  bestCombo: 0,
  runs: 0,
  totalHits: 0,
  totalPerfects: 0,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** Validates arbitrary stored JSON into a clean record; unknown fields are dropped. */
export function sanitizeBestRecord(value: unknown): BestRecord {
  if (!isRecord(value)) return { ...EMPTY_BEST };
  const totalHits = sanitizeCount(value.totalHits);
  return {
    bestScore: sanitizeCount(value.bestScore),
    bestCombo: sanitizeCount(value.bestCombo),
    runs: sanitizeCount(value.runs),
    totalHits,
    totalPerfects: Math.min(totalHits, sanitizeCount(value.totalPerfects)),
  };
}

export interface BestUpdate {
  record: BestRecord;
  newBestScore: boolean;
  newBestCombo: boolean;
}

/** Immutably folds one finished run into the stored record. */
export function mergeBestRecord(
  previous: unknown,
  run: { score: number; combo: number; hits: number; perfects: number },
): BestUpdate {
  const base = sanitizeBestRecord(previous);
  const score = sanitizeCount(run.score);
  const combo = sanitizeCount(run.combo);
  const hits = sanitizeCount(run.hits);
  const perfects = Math.min(hits, sanitizeCount(run.perfects));
  const newBestScore = score > base.bestScore;
  const newBestCombo = combo > base.bestCombo;

  return {
    record: {
      bestScore: Math.max(base.bestScore, score),
      bestCombo: Math.max(base.bestCombo, combo),
      runs: base.runs + 1,
      totalHits: base.totalHits + hits,
      totalPerfects: base.totalPerfects + perfects,
    },
    newBestScore,
    newBestCombo,
  };
}
