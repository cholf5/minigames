/**
 * 迷雾迷宫（maze-escape）—— 纯规则引擎。
 *
 * 负责：可注入随机源的完美迷宫生成（递归回溯）、网格移动与撞墙判定、
 * 星星布置、迷雾探索（BFS 照明 + 已探索记忆）、计时/步数/过关结算、
 * 每关最佳记录与进度序列化。
 *
 * 不触碰 DOM、不播放音效、不读写存储；所有随机性都来自构造时注入的 RNG，
 * 因此可以在 Node 环境中完整地单元测试。
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

export type MazeStatus = 'idle' | 'playing' | 'paused' | 'finished';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const WALL = 0;
export const FLOOR = 1;

export const DIRECTIONS: readonly Direction[] = ['up', 'right', 'down', 'left'];

export const DIRECTION_DELTAS: Readonly<Record<Direction, Point>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export interface LevelConfig {
  /** 1-based level number. */
  level: number;
  /** Odd grid width; height matches. */
  columns: number;
  rows: number;
  /** BFS corridor steps the lantern reaches. */
  visionRadius: number;
  /** Upper bound on collectible stars. */
  starLimit: number;
}

export interface MazeLevel {
  level: number;
  columns: number;
  rows: number;
  /** Row-major grid, `columns * rows` entries, WALL or FLOOR. */
  cells: Uint8Array;
  entrance: Point;
  exit: Point;
  stars: Point[];
  visionRadius: number;
}

export interface LevelRecord {
  timeMs: number;
  steps: number;
}

export interface MazeProgress {
  /** Highest level reached; a fresh session resumes here. */
  level: number;
  best: Record<string, LevelRecord>;
}

export interface LevelResult {
  level: number;
  timeMs: number;
  steps: number;
  stars: number;
  totalStars: number;
  isBest: boolean;
  bestTimeMs: number;
  bestSteps: number;
}

export type MazeEvent =
  | { type: 'move'; from: Point; to: Point; direction: Direction }
  | { type: 'blocked'; at: Point; direction: Direction }
  | { type: 'star'; at: Point; index: number; collected: number; total: number }
  | ({ type: 'level-complete' } & LevelResult);

export interface MazeEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
  /** Persisted progress; sanitized before use. */
  progress?: unknown;
}

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 999;
const MAX_GRID = 21;
const MAX_FRAME_MS = 1000;

/** Mulberry32: tiny deterministic PRNG so tests and replays can share seeds. */
export function makeRng(seed: number): () => number {
  let state = Math.trunc(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Level pacing: bigger mazes and a tighter lantern as the run deepens. */
export function levelConfig(level: number): LevelConfig {
  const safeLevel = Number.isFinite(level) ? Math.max(MIN_LEVEL, Math.trunc(level)) : MIN_LEVEL;
  const columns = Math.min(MAX_GRID, 11 + 2 * Math.min(safeLevel - 1, 5));
  return {
    level: safeLevel,
    columns,
    rows: columns,
    visionRadius: Math.max(2.5, 5.5 - (safeLevel - 1) * 0.55),
    starLimit: Math.min(5, 2 + Math.floor(safeLevel / 2)),
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createProgress(): MazeProgress {
  return { level: MIN_LEVEL, best: {} };
}

/** Defensive parser for data read back from storage. */
export function sanitizeProgress(raw: unknown): MazeProgress {
  if (!isRecord(raw)) return createProgress();
  const level = clampInt(raw.level, MIN_LEVEL, MAX_LEVEL, MIN_LEVEL);
  const best: Record<string, LevelRecord> = {};
  if (isRecord(raw.best)) {
    for (const [key, value] of Object.entries(raw.best)) {
      const levelNumber = Number(key);
      if (!Number.isInteger(levelNumber) || levelNumber < MIN_LEVEL || levelNumber > MAX_LEVEL) {
        continue;
      }
      if (!isRecord(value)) continue;
      const timeMs = value.timeMs;
      const steps = value.steps;
      if (typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs <= 0) continue;
      if (typeof steps !== 'number' || !Number.isFinite(steps) || steps < 0) continue;
      best[String(levelNumber)] = {
        timeMs: Math.round(timeMs),
        steps: Math.trunc(steps),
      };
    }
  }
  return { level, best };
}

/** Faster time wins; ties are broken by fewer steps. */
export function applyLevelResult(
  progress: MazeProgress,
  level: number,
  timeMs: number,
  steps: number,
): { progress: MazeProgress; isBest: boolean } {
  const key = String(level);
  const previous = progress.best[key];
  const time = Math.max(1, Math.round(timeMs));
  const stepCount = Math.max(0, Math.trunc(steps));
  const isBest =
    previous === undefined ||
    time < previous.timeMs ||
    (time === previous.timeMs && stepCount < previous.steps);
  if (!isBest) return { progress, isBest: false };
  return {
    progress: {
      level: Math.max(progress.level, level),
      best: { ...progress.best, [key]: { timeMs: time, steps: stepCount } },
    },
    isBest: true,
  };
}

function indexOf(maze: Pick<MazeLevel, 'columns'>, x: number, y: number): number {
  return y * maze.columns + x;
}

export function isFloor(maze: MazeLevel, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= maze.columns || y >= maze.rows) return false;
  return maze.cells[indexOf(maze, x, y)] === FLOOR;
}

/** Breadth-first distances over floor tiles; -1 for walls / unreachable. */
export function bfsDistances(maze: MazeLevel, start: Point): Int32Array {
  const total = maze.cells.length;
  const distances = new Int32Array(total).fill(-1);
  if (!isFloor(maze, start.x, start.y)) return distances;
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const startIndex = indexOf(maze, start.x, start.y);
  distances[startIndex] = 0;
  queue[tail] = startIndex;
  tail += 1;
  while (head < tail) {
    const current = queue[head];
    head += 1;
    const cx = current % maze.columns;
    const cy = (current - cx) / maze.columns;
    const nextDistance = distances[current] + 1;
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const nx = cx + delta.x;
      const ny = cy + delta.y;
      if (!isFloor(maze, nx, ny)) continue;
      const neighbour = indexOf(maze, nx, ny);
      if (distances[neighbour] !== -1) continue;
      distances[neighbour] = nextDistance;
      queue[tail] = neighbour;
      tail += 1;
    }
  }
  return distances;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const value = rng();
    const roll = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999) : 0;
    const swap = Math.floor(roll * (index + 1));
    const temp = items[index];
    items[index] = items[swap];
    items[swap] = temp;
  }
  return items;
}

/** Recursive-backtracker perfect maze (connected, acyclic) on a 2n+1 grid. */
export function generateMaze(level: number, rng: () => number = Math.random): MazeLevel {
  const config = levelConfig(level);
  const { columns, rows } = config;
  const cells = new Uint8Array(columns * rows);
  const cellColumns = (columns - 1) / 2;
  const cellRows = (rows - 1) / 2;
  const visited = new Uint8Array(cellColumns * cellRows);

  const carve = (x: number, y: number): void => {
    cells[indexOf({ columns }, x, y)] = FLOOR;
  };

  carve(1, 1);
  visited[0] = 1;
  const stack: { cx: number; cy: number }[] = [{ cx: 0, cy: 0 }];

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const candidates: { cx: number; cy: number }[] = [];
    const offsets: readonly Point[] = [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ];
    for (const offset of offsets) {
      const nx = current.cx + offset.x;
      const ny = current.cy + offset.y;
      if (nx < 0 || ny < 0 || nx >= cellColumns || ny >= cellRows) continue;
      if (visited[ny * cellColumns + nx] === 1) continue;
      candidates.push({ cx: nx, cy: ny });
    }
    if (candidates.length === 0) {
      stack.pop();
      continue;
    }
    const chosen = shuffle(candidates, rng)[0];
    const fromX = current.cx * 2 + 1;
    const fromY = current.cy * 2 + 1;
    const toX = chosen.cx * 2 + 1;
    const toY = chosen.cy * 2 + 1;
    carve((fromX + toX) / 2, (fromY + toY) / 2);
    carve(toX, toY);
    visited[chosen.cy * cellColumns + chosen.cx] = 1;
    stack.push(chosen);
  }

  const maze: MazeLevel = {
    level: config.level,
    columns,
    rows,
    cells,
    entrance: { x: 1, y: 1 },
    exit: { x: 1, y: 1 },
    stars: [],
    visionRadius: config.visionRadius,
  };

  const distances = bfsDistances(maze, maze.entrance);

  // Exit = the cell center farthest from the entrance (ties keep the earliest scan).
  let exit: Point = { x: 1, y: 1 };
  let farthest = -1;
  for (let y = 1; y < rows; y += 2) {
    for (let x = 1; x < columns; x += 2) {
      const distance = distances[indexOf(maze, x, y)];
      if (distance > farthest) {
        farthest = distance;
        exit = { x, y };
      }
    }
  }
  maze.exit = exit;

  // Stars sit in dead ends (excluding entrance / exit), then any spare corridor.
  const deadEnds: Point[] = [];
  const spare: Point[] = [];
  for (let y = 1; y < rows; y += 2) {
    for (let x = 1; x < columns; x += 2) {
      if ((x === maze.entrance.x && y === maze.entrance.y) || (x === exit.x && y === exit.y)) {
        continue;
      }
      if (distances[indexOf(maze, x, y)] < 2) continue;
      let degree = 0;
      for (const direction of DIRECTIONS) {
        const delta = DIRECTION_DELTAS[direction];
        if (isFloor(maze, x + delta.x, y + delta.y)) degree += 1;
      }
      if (degree === 1) deadEnds.push({ x, y });
      else spare.push({ x, y });
    }
  }
  const picks = shuffle(deadEnds, rng).slice(0, config.starLimit);
  if (picks.length < config.starLimit) {
    const chosen = new Set(picks.map((point) => `${point.x},${point.y}`));
    for (const point of shuffle(spare, rng)) {
      if (picks.length >= config.starLimit) break;
      if (chosen.has(`${point.x},${point.y}`)) continue;
      picks.push(point);
    }
  }
  maze.stars = picks;

  return maze;
}

/** Cells reachable within the lantern radius (BFS steps), so walls block sight. */
export function computeVisible(maze: MazeLevel, origin: Point, radius: number): Uint8Array {
  const visible = new Uint8Array(maze.cells.length);
  const distances = bfsDistances(maze, origin);
  for (let index = 0; index < distances.length; index += 1) {
    const distance = distances[index];
    if (distance >= 0 && distance <= radius + 0.001) visible[index] = 1;
  }
  return visible;
}

/**
 * Turn-based maze run. The renderer reads the exposed level/player/fog state;
 * the game layer feeds key presses and frame deltas and plays sounds per event.
 */
export class MazeEngine {
  private readonly rng: () => number;
  private progressValue: MazeProgress;
  private mazeValue: MazeLevel;
  private playerValue: Point;
  private statusValue: MazeStatus = 'idle';
  private stepsValue = 0;
  private elapsedValue = 0;
  private collectedValue: boolean[];
  private exploredValue: Uint8Array;
  private visibleValue: Uint8Array;
  private lastResultValue: LevelResult | null = null;

  constructor(options: MazeEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.progressValue = sanitizeProgress(options.progress);
    this.mazeValue = generateMaze(this.progressValue.level, this.rng);
    this.playerValue = { ...this.mazeValue.entrance };
    this.collectedValue = this.mazeValue.stars.map(() => false);
    this.exploredValue = new Uint8Array(this.mazeValue.cells.length);
    this.visibleValue = new Uint8Array(this.mazeValue.cells.length);
    this.refreshVisibility();
  }

  get maze(): MazeLevel {
    return this.mazeValue;
  }

  get player(): Point {
    return this.playerValue;
  }

  get entrance(): Point {
    return this.mazeValue.entrance;
  }

  get exit(): Point {
    return this.mazeValue.exit;
  }

  get stars(): readonly Point[] {
    return this.mazeValue.stars;
  }

  get collected(): readonly boolean[] {
    return this.collectedValue;
  }

  get explored(): Uint8Array {
    return this.exploredValue;
  }

  get visible(): Uint8Array {
    return this.visibleValue;
  }

  get status(): MazeStatus {
    return this.statusValue;
  }

  get level(): number {
    return this.mazeValue.level;
  }

  get steps(): number {
    return this.stepsValue;
  }

  get elapsedMs(): number {
    return this.elapsedValue;
  }

  get progress(): MazeProgress {
    return this.progressValue;
  }

  get lastResult(): LevelResult | null {
    return this.lastResultValue;
  }

  get totalStars(): number {
    return this.mazeValue.stars.length;
  }

  get collectedStars(): number {
    let total = 0;
    for (const collected of this.collectedValue) if (collected) total += 1;
    return total;
  }

  get bestForCurrentLevel(): LevelRecord | null {
    return this.progressValue.best[String(this.mazeValue.level)] ?? null;
  }

  /** Starts the prepared level. Returns false when the run is already under way. */
  begin(): boolean {
    if (this.statusValue !== 'idle') return false;
    this.statusValue = 'playing';
    return true;
  }

  pause(): void {
    if (this.statusValue === 'playing') this.statusValue = 'paused';
  }

  resume(): void {
    if (this.statusValue === 'paused') this.statusValue = 'playing';
  }

  /** Advances the level clock; only meaningful while playing. */
  update(dtMs: number): void {
    if (this.statusValue !== 'playing') return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    this.elapsedValue += Math.min(dtMs, MAX_FRAME_MS);
  }

  /** Attempts one grid step. A blocked step does not count toward `steps`. */
  move(direction: Direction): MazeEvent[] {
    if (this.statusValue !== 'playing') return [];
    const delta = DIRECTION_DELTAS[direction];
    const target = {
      x: this.playerValue.x + delta.x,
      y: this.playerValue.y + delta.y,
    };
    if (!isFloor(this.mazeValue, target.x, target.y)) {
      return [
        {
          type: 'blocked',
          at: { ...this.playerValue },
          direction,
        },
      ];
    }
    const from = { ...this.playerValue };
    this.playerValue = target;
    this.stepsValue += 1;
    this.refreshVisibility();
    const events: MazeEvent[] = [{ type: 'move', from, to: { ...target }, direction }];
    const starIndex = this.mazeValue.stars.findIndex(
      (star) => star.x === target.x && star.y === target.y,
    );
    if (starIndex >= 0 && !this.collectedValue[starIndex]) {
      this.collectedValue[starIndex] = true;
      events.push({
        type: 'star',
        at: { ...target },
        index: starIndex,
        collected: this.collectedStars,
        total: this.totalStars,
      });
    }
    if (target.x === this.mazeValue.exit.x && target.y === this.mazeValue.exit.y) {
      events.push({ type: 'level-complete', ...this.completeLevel() });
    }
    return events;
  }

  /** Replays the current maze (same walls) from the entrance immediately (R). */
  restartLevel(): void {
    this.resetRuntime();
    this.statusValue = 'playing';
  }

  /** Advances to the next level after the completion overlay. */
  nextLevel(): boolean {
    if (this.statusValue !== 'finished') return false;
    this.loadLevel(this.mazeValue.level + 1);
    this.statusValue = 'playing';
    return true;
  }

  private completeLevel(): LevelResult {
    this.statusValue = 'finished';
    const timeMs = Math.max(1, Math.round(this.elapsedValue));
    const outcome = applyLevelResult(
      this.progressValue,
      this.mazeValue.level,
      timeMs,
      this.stepsValue,
    );
    this.progressValue = {
      level: Math.max(outcome.progress.level, this.mazeValue.level),
      best: outcome.progress.best,
    };
    const best = this.progressValue.best[String(this.mazeValue.level)];
    const result: LevelResult = {
      level: this.mazeValue.level,
      timeMs,
      steps: this.stepsValue,
      stars: this.collectedStars,
      totalStars: this.totalStars,
      isBest: outcome.isBest,
      bestTimeMs: best?.timeMs ?? timeMs,
      bestSteps: best?.steps ?? this.stepsValue,
    };
    this.lastResultValue = result;
    return result;
  }

  private loadLevel(level: number): void {
    const safeLevel = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, Math.trunc(level)));
    this.mazeValue = generateMaze(safeLevel, this.rng);
    this.progressValue = {
      level: Math.max(this.progressValue.level, safeLevel),
      best: this.progressValue.best,
    };
    this.resetRuntime();
  }

  /** Clears per-run state while keeping the current maze layout. */
  private resetRuntime(): void {
    this.playerValue = { ...this.mazeValue.entrance };
    this.stepsValue = 0;
    this.elapsedValue = 0;
    this.collectedValue = this.mazeValue.stars.map(() => false);
    this.exploredValue = new Uint8Array(this.mazeValue.cells.length);
    this.visibleValue = new Uint8Array(this.mazeValue.cells.length);
    this.lastResultValue = null;
    this.refreshVisibility();
  }

  private refreshVisibility(): void {
    this.visibleValue = computeVisible(
      this.mazeValue,
      this.playerValue,
      this.mazeValue.visionRadius,
    );
    for (let index = 0; index < this.exploredValue.length; index += 1) {
      if (this.visibleValue[index] === 1) this.exploredValue[index] = 1;
    }
  }
}
