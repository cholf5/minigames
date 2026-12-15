/**
 * Pure Sokoban rules engine (no DOM, no sound, no storage access at module scope).
 *
 * Map legend:
 *   `#` wall      ` ` floor      `.` target      `$` box
 *   `*` box on target             `@` player     `+` player on target
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

export const DIRECTION_DELTAS: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

export interface Position {
  x: number;
  y: number;
}

export interface ParsedLevel {
  width: number;
  height: number;
  /** Flat row-major wall map. */
  walls: readonly boolean[];
  /** Flat row-major target map. */
  goals: readonly boolean[];
  /** Floor cells reachable from the player (used to hide void padding when rendering). */
  interior: readonly boolean[];
  boxes: readonly Position[];
  player: Position;
}

export type SokobanStatus = 'playing' | 'won';

export type MoveOutcome =
  | { kind: 'move' }
  | { kind: 'push'; placed: boolean; won: boolean }
  | { kind: 'blocked'; reason: 'wall' | 'box' }
  | { kind: 'ignored' };

const KNOWN_CHARS = new Set(['#', ' ', '.', '$', '*', '@', '+', '-', '_']);

function isGoalChar(ch: string): boolean {
  return ch === '.' || ch === '*' || ch === '+';
}

function isBoxChar(ch: string): boolean {
  return ch === '$' || ch === '*';
}

function isPlayerChar(ch: string): boolean {
  return ch === '@' || ch === '+';
}

function isWallChar(ch: string): boolean {
  return ch === '#';
}

interface ParsedGrid {
  width: number;
  height: number;
  walls: boolean[];
  goals: boolean[];
  boxes: Position[];
  player: Position | null;
  errors: string[];
}

function parseGrid(raw: string): ParsedGrid {
  const errors: string[] = [];
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && lines[0]!.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();

  if (lines.length === 0) {
    return {
      width: 0,
      height: 0,
      walls: [],
      goals: [],
      boxes: [],
      player: null,
      errors: ['关卡为空'],
    };
  }

  const width = Math.max(...lines.map((line) => line.length));
  const height = lines.length;
  const walls: boolean[] = [];
  const goals: boolean[] = [];
  const boxes: Position[] = [];
  let player: Position | null = null;
  const badChars = new Set<string>();

  for (let y = 0; y < height; y += 1) {
    const line = lines[y]!;
    for (let x = 0; x < width; x += 1) {
      const ch = x < line.length ? line[x]! : ' ';
      if (!KNOWN_CHARS.has(ch)) badChars.add(ch);
      const index = y * width + x;
      walls[index] = isWallChar(ch);
      goals[index] = isGoalChar(ch);
      if (isBoxChar(ch)) boxes.push({ x, y });
      if (isPlayerChar(ch)) {
        if (player) errors.push('关卡中只能有一个玩家');
        else player = { x, y };
      }
    }
  }

  if (badChars.size > 0) {
    errors.push(`包含无法识别的字符：${[...badChars].map((ch) => JSON.stringify(ch)).join('、')}`);
  }
  if (!player) errors.push('关卡缺少玩家起点');

  const goalCount = goals.filter(Boolean).length;
  if (boxes.length === 0) errors.push('关卡至少需要一个箱子');
  if (goalCount === 0) errors.push('关卡至少需要一个目标点');
  if (boxes.length !== goalCount) {
    errors.push(`箱子数量（${boxes.length}）与目标点数量（${goalCount}）不一致`);
  }

  return { width, height, walls, goals, boxes, player, errors };
}

/** Returns a list of human-readable validation problems; an empty list means the map is valid. */
export function validateLevel(raw: string): string[] {
  const grid = parseGrid(raw);
  const errors = [...grid.errors];
  if (!grid.player || grid.width === 0 || grid.height === 0) return errors;

  const { width, height, walls, goals, boxes, player } = grid;
  const total = width * height;
  const reachable = new Array<boolean>(total).fill(false);
  const queue: number[] = [];
  const start = player.y * width + player.x;
  reachable[start] = true;
  queue.push(start);
  let leaked = false;

  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head]!;
    const x = index % width;
    const y = Math.floor(index / width);
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) leaked = true;
    for (const delta of Object.values(DIRECTION_DELTAS)) {
      const nx = x + delta.dx;
      const ny = y + delta.dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        leaked = true;
        continue;
      }
      const next = ny * width + nx;
      if (walls[next] || reachable[next]) continue;
      reachable[next] = true;
      queue.push(next);
    }
  }

  if (leaked) errors.push('关卡没有被围墙完全封闭');
  for (const box of boxes) {
    if (!reachable[box.y * width + box.x]) {
      errors.push(`箱子 (${box.x}, ${box.y}) 不在玩家可到达的区域内`);
      break;
    }
  }
  for (let y = 0; y < height; y += 1) {
    let reported = false;
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (goals[index] && !reachable[index]) {
        errors.push(`目标点 (${x}, ${y}) 不在玩家可到达的区域内`);
        reported = true;
        break;
      }
    }
    if (reported) break;
  }

  return errors;
}

/** Parses and validates an ASCII map. Throws with a readable message when the map is invalid. */
export function parseLevel(raw: string): ParsedLevel {
  const errors = validateLevel(raw);
  if (errors.length > 0) throw new Error(`无效的推箱子关卡：${errors.join('；')}`);
  const grid = parseGrid(raw);
  const player = grid.player!;
  const { width, height, walls, goals } = grid;

  const interior = new Array<boolean>(width * height).fill(false);
  const stack: number[] = [player.y * width + player.x];
  interior[stack[0]!] = true;
  while (stack.length > 0) {
    const index = stack.pop()!;
    const x = index % width;
    const y = Math.floor(index / width);
    for (const delta of Object.values(DIRECTION_DELTAS)) {
      const nx = x + delta.dx;
      const ny = y + delta.dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (walls[next] || interior[next]) continue;
      interior[next] = true;
      stack.push(next);
    }
  }

  return {
    width,
    height,
    walls,
    goals,
    interior,
    boxes: grid.boxes,
    player,
  };
}

interface Snapshot {
  player: Position;
  boxes: Position[];
  steps: number;
  pushes: number;
  status: SokobanStatus;
}

export class SokobanEngine {
  readonly level: ParsedLevel;
  private readonly initialPlayer: Position;
  private readonly initialBoxes: Position[];
  private readonly initialStatus: SokobanStatus;
  private playerPos: Position;
  private boxList: Position[];
  private history: Snapshot[] = [];
  private _steps = 0;
  private _pushes = 0;
  private _status: SokobanStatus;

  constructor(level: ParsedLevel | string) {
    this.level = typeof level === 'string' ? parseLevel(level) : level;
    this.initialPlayer = { ...this.level.player };
    this.initialBoxes = this.level.boxes.map((box) => ({ ...box }));
    this.playerPos = { ...this.initialPlayer };
    this.boxList = this.initialBoxes.map((box) => ({ ...box }));
    this._status = this.allBoxesPlaced() ? 'won' : 'playing';
    this.initialStatus = this._status;
  }

  get player(): Position {
    return { ...this.playerPos };
  }

  get boxes(): readonly Position[] {
    return this.boxList.map((box) => ({ ...box }));
  }

  get steps(): number {
    return this._steps;
  }

  get pushes(): number {
    return this._pushes;
  }

  get status(): SokobanStatus {
    return this._status;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get boxesOnGoals(): number {
    let count = 0;
    for (const box of this.boxList) {
      if (this.isGoal(box.x, box.y)) count += 1;
    }
    return count;
  }

  isWall(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.level.width || y >= this.level.height) return true;
    return Boolean(this.level.walls[y * this.level.width + x]);
  }

  isGoal(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.level.width || y >= this.level.height) return false;
    return Boolean(this.level.goals[y * this.level.width + x]);
  }

  isInterior(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.level.width || y >= this.level.height) return false;
    return Boolean(this.level.interior[y * this.level.width + x]);
  }

  boxAt(x: number, y: number): boolean {
    return this.boxList.some((box) => box.x === x && box.y === y);
  }

  move(direction: Direction): MoveOutcome {
    if (this._status === 'won') return { kind: 'ignored' };
    const delta = DIRECTION_DELTAS[direction];
    const targetX = this.playerPos.x + delta.dx;
    const targetY = this.playerPos.y + delta.dy;

    if (this.isWall(targetX, targetY)) {
      return { kind: 'blocked', reason: 'wall' };
    }

    const boxIndex = this.boxList.findIndex((box) => box.x === targetX && box.y === targetY);

    if (boxIndex === -1) {
      this.pushHistory();
      this.playerPos = { x: targetX, y: targetY };
      this._steps += 1;
      return { kind: 'move' };
    }

    const nextX = targetX + delta.dx;
    const nextY = targetY + delta.dy;
    if (this.isWall(nextX, nextY)) {
      return { kind: 'blocked', reason: 'wall' };
    }
    if (this.boxAt(nextX, nextY)) {
      return { kind: 'blocked', reason: 'box' };
    }

    this.pushHistory();
    this.playerPos = { x: targetX, y: targetY };
    this.boxList = this.boxList.map((box, index) =>
      index === boxIndex ? { x: nextX, y: nextY } : box,
    );
    this._steps += 1;
    this._pushes += 1;
    const placed = this.isGoal(nextX, nextY);
    const won = this.allBoxesPlaced();
    if (won) this._status = 'won';
    return { kind: 'push', placed, won };
  }

  undo(): boolean {
    const snapshot = this.history.pop();
    if (!snapshot) return false;
    this.playerPos = snapshot.player;
    this.boxList = snapshot.boxes;
    this._steps = snapshot.steps;
    this._pushes = snapshot.pushes;
    this._status = snapshot.status;
    return true;
  }

  reset(): void {
    this.playerPos = { ...this.initialPlayer };
    this.boxList = this.initialBoxes.map((box) => ({ ...box }));
    this._steps = 0;
    this._pushes = 0;
    this._status = this.initialStatus;
    this.history = [];
  }

  private allBoxesPlaced(): boolean {
    return this.boxList.every((box) => this.isGoal(box.x, box.y));
  }

  private pushHistory(): void {
    this.history.push({
      player: { ...this.playerPos },
      boxes: this.boxList.map((box) => ({ ...box })),
      steps: this._steps,
      pushes: this._pushes,
      status: this._status,
    });
  }
}

/* ---------- Progress persistence helpers (pure) ---------- */

export interface SokobanProgress {
  /** Best (lowest) step count per completed level id. Presence means completed. */
  bestSteps: Record<string, number>;
  /** Last level the player selected; falls back to the first unlocked level when invalid. */
  lastLevelId: string;
}

export interface LevelClearResult {
  progress: SokobanProgress;
  firstClear: boolean;
  newBest: boolean;
}

/** Builds a safe progress object from untrusted storage data. */
export function sanitizeProgress(raw: unknown, validIds: readonly string[]): SokobanProgress {
  const ids = new Set(validIds);
  const progress: SokobanProgress = {
    bestSteps: {},
    lastLevelId: validIds[0] ?? '',
  };
  if (!raw || typeof raw !== 'object') return progress;
  const record = raw as Record<string, unknown>;
  const best = record.bestSteps;
  if (best && typeof best === 'object') {
    for (const [id, value] of Object.entries(best as Record<string, unknown>)) {
      if (ids.has(id) && typeof value === 'number' && Number.isInteger(value) && value > 0) {
        progress.bestSteps[id] = value;
      }
    }
  }
  if (typeof record.lastLevelId === 'string' && ids.has(record.lastLevelId)) {
    progress.lastLevelId = record.lastLevelId;
  }
  return progress;
}

export function isLevelCompleted(progress: SokobanProgress, levelId: string): boolean {
  return Object.prototype.hasOwnProperty.call(progress.bestSteps, levelId);
}

/** Levels unlock in order: the first is always available, later ones need the previous cleared. */
export function isLevelUnlocked(
  progress: SokobanProgress,
  levelIds: readonly string[],
  index: number,
): boolean {
  if (index < 0 || index >= levelIds.length) return false;
  if (index === 0) return true;
  const previous = levelIds[index - 1];
  return previous !== undefined && isLevelCompleted(progress, previous);
}

export function recordLevelClear(
  progress: SokobanProgress,
  levelId: string,
  steps: number,
): LevelClearResult {
  const safeSteps = Number.isFinite(steps) ? Math.max(1, Math.floor(steps)) : 1;
  const previous = progress.bestSteps[levelId];
  const firstClear = previous === undefined;
  const newBest = firstClear || safeSteps < previous;
  if (!newBest) return { progress, firstClear: false, newBest: false };
  return {
    progress: {
      ...progress,
      bestSteps: { ...progress.bestSteps, [levelId]: safeSteps },
    },
    firstClear,
    newBest,
  };
}

/** Highest level index currently unlocked (all earlier levels cleared). */
export function highestUnlockedIndex(
  progress: SokobanProgress,
  levelIds: readonly string[],
): number {
  let highest = 0;
  for (let index = 1; index < levelIds.length; index += 1) {
    if (isLevelCompleted(progress, levelIds[index - 1]!)) highest = index;
    else break;
  }
  return highest;
}

/** Chooses which level to open on mount, preferring the saved unlocked level. */
export function resolveStartLevelIndex(
  progress: SokobanProgress,
  levelIds: readonly string[],
): number {
  if (levelIds.length === 0) return 0;
  const highest = highestUnlockedIndex(progress, levelIds);
  const savedIndex = levelIds.indexOf(progress.lastLevelId);
  if (savedIndex >= 0 && savedIndex <= highest) return savedIndex;
  return highest;
}

/** Returns the next level id in order, or null after the final level. */
export function nextLevelId(levelIds: readonly string[], currentId: string): string | null {
  const index = levelIds.indexOf(currentId);
  if (index === -1 || index >= levelIds.length - 1) return null;
  return levelIds[index + 1] ?? null;
}
