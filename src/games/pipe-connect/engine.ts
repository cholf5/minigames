/**
 * Pure Pipe Connect rules engine — no DOM, sound, storage or achievements.
 *
 * Model:
 * - The board is a rectangular grid of pipe tiles. Each tile has an opening set drawn from
 *   the four cardinal directions; rotating a tile turns its openings by 90°.
 * - A water source and a drain sit on two cells. Two adjacent pipes are connected when both
 *   open toward each other. Water floods every cell reachable from the source through those
 *   connections; the level is solved when the flood reaches the drain.
 * - Sources, drains, crosses and empty sockets are fixed. Straight, elbow and tee pipes
 *   rotate on every tap.
 *
 * Levels are authored from their solved orientation (see levels.ts), then deterministically
 * scrambled with an injectable seed. The stored solution rotation of every tile powers the
 * hint system and guarantees that every built-in level is solvable.
 */

import { LEVEL_SOURCES, type LevelEndpoint, type LevelSource } from './levels';

export type Direction = 0 | 1 | 2 | 3;
export type Rotation = 0 | 1 | 2 | 3;

export const DIR_UP: Direction = 0;
export const DIR_RIGHT: Direction = 1;
export const DIR_DOWN: Direction = 2;
export const DIR_LEFT: Direction = 3;

export const DIRECTION_LABELS: readonly string[] = ['上', '右', '下', '左'];

export const DIRECTION_DELTAS: Readonly<Record<Direction, { dr: number; dc: number }>> = {
  0: { dr: -1, dc: 0 },
  1: { dr: 0, dc: 1 },
  2: { dr: 1, dc: 0 },
  3: { dr: 0, dc: -1 },
};

export function oppositeDirection(direction: Direction): Direction {
  return ((direction + 2) % 4) as Direction;
}

export function rotateDirection(direction: Direction, steps: number): Direction {
  return ((((direction + steps) % 4) + 4) % 4) as Direction;
}

export function normalizeRotation(value: number): Rotation {
  if (!Number.isFinite(value)) return 0;
  return (((Math.trunc(value) % 4) + 4) % 4) as Rotation;
}

export type PipeType = 'straight' | 'elbow' | 'tee' | 'cross' | 'source' | 'sink' | 'empty';

/** Opening directions at rotation 0, before any rotation is applied. */
export const PIPE_OPENINGS: Readonly<Record<PipeType, readonly Direction[]>> = {
  straight: [DIR_UP, DIR_DOWN],
  elbow: [DIR_UP, DIR_RIGHT],
  tee: [DIR_UP, DIR_RIGHT, DIR_DOWN],
  cross: [DIR_UP, DIR_RIGHT, DIR_DOWN, DIR_LEFT],
  source: [],
  sink: [],
  empty: [],
};

export interface Tile {
  row: number;
  col: number;
  type: PipeType;
  /** Rotation of the authored solution (0 for fixed tiles). */
  solutionRotation: Rotation;
  /** Fixed tiles never rotate: source, sink, cross and empty sockets. */
  locked: boolean;
  /** Connector directions of fixed tiles (only source / sink use this). */
  fixedOpenings: readonly Direction[];
}

export interface PipeLevel {
  id: string;
  name: string;
  rows: number;
  cols: number;
  tiles: readonly Tile[];
  /** Rotation that solves the level, one entry per cell. */
  solution: readonly Rotation[];
  /** Deterministically scrambled starting rotations, one entry per cell. */
  initial: readonly Rotation[];
  source: LevelEndpoint;
  sink: LevelEndpoint;
  sourceIndex: number;
  sinkIndex: number;
  /** Cell indices from source to drain in the authored solution. */
  solutionPath: readonly number[];
}

interface TileCharSpec {
  type: PipeType;
  rotation: Rotation;
}

/** Authored solved-layout characters. See levels.ts for the legend. */
export const TILE_CHARS: Readonly<Record<string, TileCharSpec>> = {
  '|': { type: 'straight', rotation: 0 },
  '-': { type: 'straight', rotation: 1 },
  '└': { type: 'elbow', rotation: 0 },
  '┌': { type: 'elbow', rotation: 1 },
  '┐': { type: 'elbow', rotation: 2 },
  '┘': { type: 'elbow', rotation: 3 },
  '├': { type: 'tee', rotation: 0 },
  '┬': { type: 'tee', rotation: 1 },
  '┤': { type: 'tee', rotation: 2 },
  '┴': { type: 'tee', rotation: 3 },
  '+': { type: 'cross', rotation: 0 },
};

export function cellIndex(cols: number, row: number, col: number): number {
  return row * cols + col;
}

/** Openings of one tile at a given rotation. Locked tiles always report their fixed set. */
export function openingsOf(tile: Tile, rotation: number): readonly Direction[] {
  if (tile.locked) return tile.fixedOpenings;
  const steps = normalizeRotation(rotation);
  return PIPE_OPENINGS[tile.type].map((direction) => rotateDirection(direction, steps));
}

export function sameOpenings(left: readonly Direction[], right: readonly Direction[]): boolean {
  if (left.length !== right.length) return false;
  const set = new Set<number>(left);
  return right.every((direction) => set.has(direction));
}

export interface ConnectionState {
  /** Water reached this cell from the source. */
  reachable: readonly boolean[];
  sinkReached: boolean;
  /** Cell indices from source to drain; empty while the drain is dry. */
  path: readonly number[];
  /** cell * 4 + direction — true when that arm carries water. */
  wetArms: readonly boolean[];
  wetCells: number;
}

/**
 * Floods the pipe network from the source. Water only crosses an edge when both touching
 * tiles open toward each other; loops and dead ends are both handled naturally.
 */
export function computeConnections(
  level: PipeLevel,
  rotations: readonly number[],
): ConnectionState {
  const count = level.tiles.length;
  const openings = level.tiles.map((tile, cell) => openingsOf(tile, rotations[cell] ?? 0));
  const reachable = new Array<boolean>(count).fill(false);
  const parent = new Array<number>(count).fill(-1);
  const queue: number[] = [];

  const start = level.sourceIndex;
  reachable[start] = true;
  queue.push(start);

  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head]!;
    const row = Math.floor(cell / level.cols);
    const col = cell % level.cols;
    for (const direction of openings[cell]!) {
      const delta = DIRECTION_DELTAS[direction];
      const nextRow = row + delta.dr;
      const nextCol = col + delta.dc;
      if (nextRow < 0 || nextRow >= level.rows || nextCol < 0 || nextCol >= level.cols) continue;
      const neighbour = cellIndex(level.cols, nextRow, nextCol);
      if (!openings[neighbour]!.includes(oppositeDirection(direction))) continue;
      if (reachable[neighbour]) continue;
      reachable[neighbour] = true;
      parent[neighbour] = cell;
      queue.push(neighbour);
    }
  }

  const sinkReached = reachable[level.sinkIndex] ?? false;
  const path: number[] = [];
  if (sinkReached) {
    let cursor = level.sinkIndex;
    while (cursor !== -1) {
      path.push(cursor);
      cursor = parent[cursor] ?? -1;
    }
    path.reverse();
  }

  const wetArms = new Array<boolean>(count * 4).fill(false);
  let wetCells = 0;
  for (let cell = 0; cell < count; cell += 1) {
    if (!reachable[cell]) continue;
    wetCells += 1;
    const row = Math.floor(cell / level.cols);
    const col = cell % level.cols;
    for (const direction of openings[cell]!) {
      const delta = DIRECTION_DELTAS[direction];
      const nextRow = row + delta.dr;
      const nextCol = col + delta.dc;
      if (nextRow < 0 || nextRow >= level.rows || nextCol < 0 || nextCol >= level.cols) continue;
      const neighbour = cellIndex(level.cols, nextRow, nextCol);
      if (!reachable[neighbour]) continue;
      if (!openings[neighbour]!.includes(oppositeDirection(direction))) continue;
      wetArms[cell * 4 + direction] = true;
    }
  }

  return { reachable, sinkReached, path, wetArms, wetCells };
}

// ---------------------------------------------------------------------------
// Level parsing & deterministic scrambling
// ---------------------------------------------------------------------------

function validateEndpoint(
  endpoint: LevelEndpoint,
  rows: number,
  cols: number,
  label: string,
): void {
  if (!Number.isInteger(endpoint.row) || !Number.isInteger(endpoint.col)) {
    throw new Error(`${label} position must be integers`);
  }
  if (endpoint.row < 0 || endpoint.row >= rows || endpoint.col < 0 || endpoint.col >= cols) {
    throw new Error(`${label} is outside the board`);
  }
  if (![0, 1, 2, 3].includes(endpoint.dir)) {
    throw new Error(`${label} has an invalid direction`);
  }
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Small deterministic PRNG so every scramble can be reproduced (tests, saved games). */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Validates one authored level, derives its tile grid and scrambles every rotatable pipe
 * into a solved-but-misaligned starting position.
 */
export function createLevel(source: LevelSource, seed = 1): PipeLevel {
  if (!source.id.trim()) throw new Error('Level is missing an id');
  if (!source.name.trim()) throw new Error(`Level ${source.id} is missing a name`);
  if (source.rows.length === 0) throw new Error(`Level ${source.id} has no rows`);

  const rows = source.rows.length;
  const cols = source.rows[0]!.length;
  if (cols === 0) throw new Error(`Level ${source.id} has an empty row`);
  if (rows > 9 || cols > 9) throw new Error(`Level ${source.id} is too large`);

  const sourceCharPositions: number[] = [];
  const sinkCharPositions: number[] = [];
  const tiles: Tile[] = [];
  const solution: Rotation[] = [];

  source.rows.forEach((line, row) => {
    if (line.length !== cols) {
      throw new Error(`Level ${source.id} row ${row + 1} has the wrong width`);
    }
    for (let col = 0; col < cols; col += 1) {
      const char = line[col]!;
      const cell = cellIndex(cols, row, col);
      const isSource = row === source.source.row && col === source.source.col;
      const isSink = row === source.sink.row && col === source.sink.col;

      if (isSource) {
        if (char !== 'S') throw new Error(`Level ${source.id} source cell must use "S"`);
        sourceCharPositions.push(cell);
        tiles.push({
          row,
          col,
          type: 'source',
          solutionRotation: 0,
          locked: true,
          fixedOpenings: [source.source.dir],
        });
        solution.push(0);
        continue;
      }
      if (isSink) {
        if (char !== 'T') throw new Error(`Level ${source.id} sink cell must use "T"`);
        sinkCharPositions.push(cell);
        tiles.push({
          row,
          col,
          type: 'sink',
          solutionRotation: 0,
          locked: true,
          fixedOpenings: [source.sink.dir],
        });
        solution.push(0);
        continue;
      }
      if (char === 'S') throw new Error(`Level ${source.id} has an unexpected source`);
      if (char === 'T') throw new Error(`Level ${source.id} has an unexpected sink`);
      if (char === '.') {
        tiles.push({
          row,
          col,
          type: 'empty',
          solutionRotation: 0,
          locked: true,
          fixedOpenings: [],
        });
        solution.push(0);
        continue;
      }
      const spec = TILE_CHARS[char];
      if (!spec) throw new Error(`Level ${source.id} has an invalid tile "${char}"`);
      tiles.push({
        row,
        col,
        type: spec.type,
        solutionRotation: spec.rotation,
        locked: spec.type === 'cross',
        fixedOpenings: spec.type === 'cross' ? PIPE_OPENINGS.cross : [],
      });
      solution.push(spec.rotation);
    }
  });

  if (sourceCharPositions.length !== 1) {
    throw new Error(`Level ${source.id} must contain exactly one source`);
  }
  if (sinkCharPositions.length !== 1) {
    throw new Error(`Level ${source.id} must contain exactly one sink`);
  }
  validateEndpoint(source.source, rows, cols, 'Source');
  validateEndpoint(source.sink, rows, cols, 'Sink');
  if (source.source.row === source.sink.row && source.source.col === source.sink.col) {
    throw new Error(`Level ${source.id} source and sink share a cell`);
  }

  const sourceIndex = cellIndex(cols, source.source.row, source.source.col);
  const sinkIndex = cellIndex(cols, source.sink.row, source.sink.col);

  const draft: PipeLevel = {
    id: source.id,
    name: source.name,
    rows,
    cols,
    tiles,
    solution,
    initial: solution.slice(),
    source: source.source,
    sink: source.sink,
    sourceIndex,
    sinkIndex,
    solutionPath: [],
  };

  const solvedConnections = computeConnections(draft, solution);
  if (!solvedConnections.sinkReached) {
    throw new Error(`Level ${source.id} solution does not connect source to sink`);
  }

  const level: PipeLevel = { ...draft, solutionPath: solvedConnections.path };

  // Deterministically rotate every movable pipe away from its solution orientation.
  const rng = createRng(hashSeed(`${source.id}:${seed}`));
  const initial = solution.slice();
  const movable: number[] = [];
  for (let cell = 0; cell < tiles.length; cell += 1) {
    const tile = tiles[cell]!;
    if (tile.locked) continue;
    movable.push(cell);
    const candidates: Rotation[] = [];
    for (const delta of [1, 2, 3] as const) {
      const candidate = normalizeRotation(solution[cell]! + delta);
      if (!sameOpenings(openingsOf(tile, candidate), openingsOf(tile, solution[cell]!))) {
        candidates.push(candidate);
      }
    }
    if (candidates.length === 0) continue;
    initial[cell] = candidates[Math.floor(rng() * candidates.length)]!;
  }

  if (movable.length === 0) {
    throw new Error(`Level ${source.id} has no rotatable pipes`);
  }

  let guard = 0;
  while (computeConnections(level, initial).sinkReached && guard <= movable.length) {
    const cell = movable[Math.floor(rng() * movable.length)]!;
    initial[cell] = normalizeRotation(initial[cell]! + 1);
    guard += 1;
  }
  if (computeConnections(level, initial).sinkReached) {
    throw new Error(`Level ${source.id} could not be scrambled into an unsolved state`);
  }

  return { ...level, initial };
}

export const BUILT_IN_LEVELS: readonly PipeLevel[] = LEVEL_SOURCES.map((source) =>
  createLevel(source, 1),
);

export function getLevel(id: string): PipeLevel | undefined {
  return BUILT_IN_LEVELS.find((level) => level.id === id);
}

export function isLevelId(value: unknown): value is string {
  return typeof value === 'string' && BUILT_IN_LEVELS.some((level) => level.id === value);
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

export const HINT_LIMIT = 3;

export type GameStatus = 'playing' | 'won';

export interface RotateResult {
  cell: number;
  rotation: Rotation;
  locked: boolean;
  won: boolean;
  sinkReached: boolean;
  wetCells: number;
  /** How many newly flooded cells this rotation produced (0 when nothing changed). */
  newlyWet: number;
}

export interface HintResult {
  cell: number;
  rotation: Rotation;
  hintsUsed: number;
  won: boolean;
}

/**
 * One Pipe Connect round.
 *
 * - The clock starts on the first tap and freezes while paused; it stops on a win.
 * - Locked tiles reject rotation without touching the clock or move count.
 * - Hints spend a limited budget to snap one wrong pipe into its solution orientation.
 */
export class PipeConnectEngine {
  readonly level: PipeLevel;

  rotations: Rotation[];
  hinted: boolean[];
  moves = 0;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;

  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private cachedConnections: ConnectionState | null = null;

  constructor(level: PipeLevel) {
    this.level = level;
    this.rotations = level.initial.slice() as Rotation[];
    this.hinted = new Array<boolean>(level.tiles.length).fill(false);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get hintsLeft(): number {
    return Math.max(0, HINT_LIMIT - this.hintsUsed);
  }

  rotationAt(cell: number): Rotation {
    if (!Number.isInteger(cell) || cell < 0 || cell >= this.level.tiles.length) return 0;
    return this.rotations[cell] ?? 0;
  }

  /** Openings of a cell with its current rotation. */
  openingsAt(cell: number): readonly Direction[] {
    const tile = this.level.tiles[cell];
    if (!tile) return [];
    return openingsOf(tile, this.rotations[cell] ?? 0);
  }

  connection(): ConnectionState {
    if (!this.cachedConnections) {
      this.cachedConnections = computeConnections(this.level, this.rotations);
    }
    return this.cachedConnections;
  }

  isSolved(): boolean {
    return this.connection().sinkReached;
  }

  /** Rotates one tile 90° clockwise. Returns null while paused, finished or out of range. */
  rotate(cell: number, now: number): RotateResult | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    if (!Number.isInteger(cell) || cell < 0 || cell >= this.level.tiles.length) return null;
    const tile = this.level.tiles[cell]!;

    if (tile.locked) {
      const current = this.connection();
      return {
        cell,
        rotation: this.rotations[cell]!,
        locked: true,
        won: false,
        sinkReached: current.sinkReached,
        wetCells: current.wetCells,
        newlyWet: 0,
      };
    }

    this.ensureClock(now);
    const before = this.connection();
    this.rotations[cell] = normalizeRotation(this.rotations[cell]! + 1);
    this.hinted[cell] = false;
    this.moves += 1;
    this.cachedConnections = null;
    const after = this.connection();
    const won = after.sinkReached ? this.finish(now) : false;

    return {
      cell,
      rotation: this.rotations[cell]!,
      locked: false,
      won,
      sinkReached: after.sinkReached,
      wetCells: after.wetCells,
      newlyWet: Math.max(0, after.wetCells - before.wetCells),
    };
  }

  /**
   * Snaps one functionally misaligned pipe into its solution orientation.
   * Prefers pipes on the authored solution path; returns null when the budget is spent.
   */
  hint(now: number): HintResult | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    if (this.hintsUsed >= HINT_LIMIT) return null;

    const target = this.findHintTarget();
    if (target === null) return null;

    this.ensureClock(now);
    this.rotations[target] = this.level.tiles[target]!.solutionRotation;
    this.hinted[target] = true;
    this.hintsUsed += 1;
    this.cachedConnections = null;
    const after = this.connection();
    const won = after.sinkReached ? this.finish(now) : false;

    return { cell: target, rotation: this.rotations[target]!, hintsUsed: this.hintsUsed, won };
  }

  /** Restores the scrambled starting board and clears the clock and counters. */
  reset(): void {
    this.rotations = this.level.initial.slice() as Rotation[];
    this.hinted = new Array<boolean>(this.level.tiles.length).fill(false);
    this.moves = 0;
    this.hintsUsed = 0;
    this.status = 'playing';
    this.startedAt = null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.cachedConnections = null;
  }

  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  private ensureClock(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }

  private needsRotation(cell: number): boolean {
    const tile = this.level.tiles[cell]!;
    if (tile.locked) return false;
    return !sameOpenings(
      openingsOf(tile, this.rotations[cell]!),
      openingsOf(tile, tile.solutionRotation),
    );
  }

  private findHintTarget(): number | null {
    for (const cell of this.level.solutionPath) {
      if (this.needsRotation(cell)) return cell;
    }
    for (let cell = 0; cell < this.level.tiles.length; cell += 1) {
      if (this.needsRotation(cell)) return cell;
    }
    return null;
  }

  private finish(now: number): boolean {
    if (this.status === 'won') return true;
    this.status = 'won';
    this.endedAt = now;
    this.pausedAt = null;
    return true;
  }
}

// ---------------------------------------------------------------------------
// Progress & best-time persistence helpers
// ---------------------------------------------------------------------------

export interface PipeProgress {
  lastLevelId: string | null;
  best: Record<string, number>;
}

export function emptyProgress(): PipeProgress {
  return { lastLevelId: null, best: {} };
}

/** Cleans arbitrary stored JSON into a valid progress record. */
export function sanitizeProgress(value: unknown): PipeProgress {
  const result = emptyProgress();
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;

  if (isLevelId(record.lastLevelId)) result.lastLevelId = record.lastLevelId;

  const best = record.best;
  if (best && typeof best === 'object') {
    for (const [id, raw] of Object.entries(best as Record<string, unknown>)) {
      if (!isLevelId(id)) continue;
      if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        result.best[id] = Math.floor(raw);
      }
    }
  }
  return result;
}

export interface BestEvaluation {
  progress: PipeProgress;
  newBest: boolean;
  previousMs: number | null;
  bestMs: number;
}

/** Compares a finished run against the stored best time for its level. */
export function evaluateBest(
  previous: PipeProgress,
  levelId: string,
  timeMs: number,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const previousMs = previous.best[levelId] ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const progress: PipeProgress = {
    lastLevelId: levelId,
    best: newBest ? { ...previous.best, [levelId]: safeTime } : { ...previous.best },
  };
  return {
    progress,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

/** Records the level the player last opened, keeping best times. */
export function rememberLevel(previous: PipeProgress, levelId: string): PipeProgress {
  if (!isLevelId(levelId)) return previous;
  return { lastLevelId: levelId, best: { ...previous.best } };
}

export function resolveStartIndex(progress: PipeProgress): number {
  const index = BUILT_IN_LEVELS.findIndex((level) => level.id === progress.lastLevelId);
  return index >= 0 ? index : 0;
}

export function formatTime(ms: number): string {
  const safeMs = Number.isFinite(ms) ? ms : 0;
  const totalSeconds = Math.max(0, Math.floor(safeMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
