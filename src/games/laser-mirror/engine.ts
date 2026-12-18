/**
 * 光路折射（laser-mirror）纯规则引擎。
 *
 * 规则模型：
 * - 棋盘是 cols × rows 的矩形网格，坐标 x 向右、y 向下；光束线段坐标为「格单位」，
 *   格子 (x, y) 的中心是 (x + 0.5, y + 0.5)，边界中点是 (x, y + 0.5) 等。
 * - 方向只有上 / 右 / 下 / 左四种。镜子只有两种朝向：'/' 与 '\'，点击即旋转 90°（两种状态互换），
 *   反射遵循反射定律且可逆：'/' 把 右→上、上→右、左→下、下→左；
 *   '\' 把 右→下、下→右、左→上、上→左。
 * - 每台发射器从所在格中心沿其方向射出一束激光，逐格前进：
 *   · 空格、靶点格、发射器格：直行通过（经过靶点格会点亮该靶点）；
 *   · 镜子格：在格中心按当前朝向转向并记录反射点；
 *   · 墙壁格或越出网格：停在当前格朝向那一侧的边界中点；
 *   · 暗晶格：被吸收并记录命中，光束终止。
 * - 循环防护：每个状态 (所在格, 出射方向) 至多出现一次。若光束回到已出现过的状态，
 *   判定为 loop 并终止（光束可能回到发射器格且方向与初始状态相同）；另有硬步数上限作为兜底。
 * - 过关：本关至少有一个靶点，所有靶点都被至少一束光点亮，且没有任何暗晶被命中。
 *   多台发射器的光束互不阻挡，可以正交穿过同一空格。
 *
 * 本文件不触碰 DOM、不播放音效、不读写存储；所有函数对相同输入返回相同结果（时间由调用方以 now 传入）。
 * 关卡数据与类型定义在 ./levels。
 */
import {
  FIRST_LEVEL_ID,
  LEVELS,
  LEVEL_BY_ID,
  LEVEL_COUNT,
  type CellPos,
  type Direction,
  type EmitterDef,
  type HazardDef,
  type LevelDefinition,
  type MirrorDef,
  type MirrorOrientation,
  type TargetDef,
} from './levels';

export { FIRST_LEVEL_ID, LEVELS, LEVEL_BY_ID, LEVEL_COUNT };
export type {
  CellPos,
  Direction,
  EmitterDef,
  HazardDef,
  LevelDefinition,
  MirrorDef,
  MirrorOrientation,
  TargetDef,
};

/* ------------------------------------------------------------------ */
/* 常量与小工具                                                         */
/* ------------------------------------------------------------------ */

export const DIRECTIONS: readonly Direction[] = ['up', 'right', 'down', 'left'];

const DIRECTION_INDEX: Readonly<Record<Direction, number>> = {
  up: 0,
  right: 1,
  down: 2,
  left: 3,
};

const DIRECTION_VECTORS: Readonly<Record<Direction, Point>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

const REFLECT_SLASH: Readonly<Record<Direction, Direction>> = {
  right: 'up',
  up: 'right',
  left: 'down',
  down: 'left',
};

const REFLECT_BACKSLASH: Readonly<Record<Direction, Direction>> = {
  right: 'down',
  down: 'right',
  left: 'up',
  up: 'left',
};

/** 光束线段端点坐标（格单位，格子中心在 +0.5 处）。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 当前所有可旋转镜的朝向；固定镜不需要出现在其中。 */
export type Orientations = Readonly<Record<string, MirrorOrientation>>;

/** 计时上限 99:59:59，避免损坏数据产生天文数字。 */
export const MAX_TIME_MS = 359_999_000;
/** 步数上限，用于清洗损坏数据。 */
export const MAX_STEPS = 99_999;

export function isDirection(value: unknown): value is Direction {
  return value === 'up' || value === 'right' || value === 'down' || value === 'left';
}

export function isMirrorOrientation(value: unknown): value is MirrorOrientation {
  return value === '/' || value === '\\';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampTime(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(MAX_TIME_MS, Math.floor(value));
}

function cellKey(cols: number, x: number, y: number): number {
  return y * cols + x;
}

/* ------------------------------------------------------------------ */
/* 反射与方向                                                           */
/* ------------------------------------------------------------------ */

/** 一根水平/竖直光束遇到朝向为 orientation 的镜子后的出射方向。 */
export function reflectDirection(direction: Direction, orientation: MirrorOrientation): Direction {
  return orientation === '/' ? REFLECT_SLASH[direction] : REFLECT_BACKSLASH[direction];
}

/** 镜子旋转 90°：'/' 与 '\' 互换。 */
export function flipOrientation(orientation: MirrorOrientation): MirrorOrientation {
  return orientation === '/' ? '\\' : '/';
}

export function directionVector(direction: Direction): Point {
  return DIRECTION_VECTORS[direction];
}

/* ------------------------------------------------------------------ */
/* 关卡索引                                                             */
/* ------------------------------------------------------------------ */

export type LevelCell =
  | { readonly kind: 'wall' }
  | { readonly kind: 'emitter'; readonly emitter: EmitterDef }
  | { readonly kind: 'mirror'; readonly mirror: MirrorDef }
  | { readonly kind: 'target'; readonly target: TargetDef }
  | { readonly kind: 'hazard'; readonly hazard: HazardDef };

export interface LevelIndex {
  readonly level: LevelDefinition;
  /** 以 y * cols + x 为键的格子索引。 */
  readonly cells: ReadonlyMap<number, LevelCell>;
  readonly mirrorsById: ReadonlyMap<string, MirrorDef>;
  readonly rotatableMirrors: readonly MirrorDef[];
}

const INDEX_CACHE = new WeakMap<LevelDefinition, LevelIndex>();

/** 建立（并缓存）关卡的格子索引；同一关卡对象只构建一次。 */
export function getLevelIndex(level: LevelDefinition): LevelIndex {
  const cached = INDEX_CACHE.get(level);
  if (cached) return cached;
  const cells = new Map<number, LevelCell>();
  for (const wall of level.walls) {
    cells.set(cellKey(level.cols, wall.x, wall.y), { kind: 'wall' });
  }
  for (const emitter of level.emitters) {
    cells.set(cellKey(level.cols, emitter.x, emitter.y), { kind: 'emitter', emitter });
  }
  for (const mirror of level.mirrors) {
    cells.set(cellKey(level.cols, mirror.x, mirror.y), { kind: 'mirror', mirror });
  }
  for (const target of level.targets) {
    cells.set(cellKey(level.cols, target.x, target.y), { kind: 'target', target });
  }
  for (const hazard of level.hazards) {
    cells.set(cellKey(level.cols, hazard.x, hazard.y), { kind: 'hazard', hazard });
  }
  const index: LevelIndex = {
    level,
    cells,
    mirrorsById: new Map(level.mirrors.map((mirror) => [mirror.id, mirror])),
    rotatableMirrors: level.mirrors.filter((mirror) => mirror.rotatable),
  };
  INDEX_CACHE.set(level, index);
  return index;
}

/** 读取某格的元素；空格返回 undefined。 */
export function cellAt(level: LevelDefinition, x: number, y: number): LevelCell | undefined {
  if (x < 0 || y < 0 || x >= level.cols || y >= level.rows) return undefined;
  return getLevelIndex(level).cells.get(cellKey(level.cols, x, y));
}

export function getLevel(levelId: string): LevelDefinition | undefined {
  return LEVEL_BY_ID.get(levelId);
}

export function isLevelId(value: unknown): value is string {
  return typeof value === 'string' && LEVEL_BY_ID.has(value);
}

export function getLevelIndexById(levelId: string): number {
  return LEVELS.findIndex((level) => level.id === levelId);
}

export type LevelTier = 'starter' | 'advanced' | 'expert';

export const TIER_LABELS: Readonly<Record<LevelTier, string>> = {
  starter: '入门',
  advanced: '进阶',
  expert: '挑战',
};

/** 每 4 关一档：1–4 入门、5–8 进阶、9–12 挑战。 */
export function getLevelTier(levelId: string): LevelTier {
  const index = getLevelIndexById(levelId);
  if (index < 0 || index < 4) return 'starter';
  if (index < 8) return 'advanced';
  return 'expert';
}

/* ------------------------------------------------------------------ */
/* 朝向集合                                                             */
/* ------------------------------------------------------------------ */

/** 某面镜子在当前朝向集合下的有效朝向（缺省或非法值回退到初始朝向）。 */
export function effectiveOrientation(
  mirror: MirrorDef,
  orientations: Orientations,
): MirrorOrientation {
  if (!mirror.rotatable) return mirror.orientation;
  const value: unknown = orientations[mirror.id];
  return isMirrorOrientation(value) ? value : mirror.orientation;
}

/** 初始朝向集合：所有可旋转镜都处于关卡定义的初始朝向。 */
export function createInitialOrientations(
  level: LevelDefinition,
): Record<string, MirrorOrientation> {
  const result: Record<string, MirrorOrientation> = {};
  for (const mirror of level.mirrors) {
    if (mirror.rotatable) result[mirror.id] = mirror.orientation;
  }
  return result;
}

/** 参考解朝向集合：可旋转镜取 level.solution，缺失时回退到初始朝向。 */
export function createSolutionOrientations(
  level: LevelDefinition,
): Record<string, MirrorOrientation> {
  const result = createInitialOrientations(level);
  for (const mirror of level.mirrors) {
    if (!mirror.rotatable) continue;
    const value: unknown = level.solution[mirror.id];
    if (isMirrorOrientation(value)) result[mirror.id] = value;
  }
  return result;
}

/** 清洗朝向记录：只保留本关可旋转镜的合法朝向，缺失/非法值回退到初始朝向。 */
export function sanitizeOrientations(
  level: LevelDefinition,
  raw: unknown,
): Record<string, MirrorOrientation> {
  const result = createInitialOrientations(level);
  if (!isRecord(raw)) return result;
  for (const mirror of level.mirrors) {
    if (!mirror.rotatable) continue;
    const value = raw[mirror.id];
    if (isMirrorOrientation(value)) result[mirror.id] = value;
  }
  return result;
}

/**
 * 旋转一面可旋转镜（朝向在 '/' 与 '\' 间切换），返回新的朝向集合。
 * 镜子不存在或为固定镜时返回 null，不修改输入。
 */
export function toggleMirrorOrientation(
  level: LevelDefinition,
  orientations: Orientations,
  mirrorId: string,
): Record<string, MirrorOrientation> | null {
  const mirror = getLevelIndex(level).mirrorsById.get(mirrorId);
  if (!mirror || !mirror.rotatable) return null;
  return {
    ...orientations,
    [mirrorId]: flipOrientation(effectiveOrientation(mirror, orientations)),
  };
}

/* ------------------------------------------------------------------ */
/* 射线追踪与关卡评估                                                   */
/* ------------------------------------------------------------------ */

export type StopReason = 'edge' | 'wall' | 'hazard' | 'loop' | 'limit';

export interface ReflectionPoint {
  /** 镜子所在格坐标。 */
  readonly x: number;
  readonly y: number;
  readonly mirrorId: string;
  readonly incoming: Direction;
  readonly outgoing: Direction;
  readonly fixed: boolean;
}

export interface BeamTrace {
  readonly emitterId: string;
  /** 折线顶点：从发射器格中心出发，经过反射点/途经格中心，止于终点。 */
  readonly path: readonly Point[];
  readonly reflections: readonly ReflectionPoint[];
  readonly litTargetIds: readonly string[];
  readonly hitHazardIds: readonly string[];
  readonly stop: StopReason;
  readonly looped: boolean;
  /** 实际迭代步数（受上限约束）。 */
  readonly steps: number;
}

function centerOf(x: number, y: number): Point {
  return { x: x + 0.5, y: y + 0.5 };
}

function edgePoint(x: number, y: number, direction: Direction): Point {
  switch (direction) {
    case 'up':
      return { x: x + 0.5, y };
    case 'down':
      return { x: x + 0.5, y: y + 1 };
    case 'left':
      return { x, y: y + 0.5 };
    case 'right':
      return { x: x + 1, y: y + 0.5 };
  }
}

/** 单束光的硬步数上限：状态空间大小为 cols*rows*4，留出余量。 */
export function maxTraceSteps(level: LevelDefinition): number {
  return level.cols * level.rows * 4 + 8;
}

/** 追踪一台发射器的光束。 */
export function traceBeam(
  level: LevelDefinition,
  emitter: EmitterDef,
  orientations: Orientations,
): BeamTrace {
  const index = getLevelIndex(level);
  const path: Point[] = [centerOf(emitter.x, emitter.y)];
  const reflections: ReflectionPoint[] = [];
  const litTargetIds: string[] = [];
  const hitHazardIds: string[] = [];
  const seen = new Set<number>();
  const limit = maxTraceSteps(level);
  let x = emitter.x;
  let y = emitter.y;
  let direction = emitter.dir;
  seen.add(cellKey(level.cols, x, y) * 4 + DIRECTION_INDEX[direction]);
  let stop: StopReason = 'limit';
  let looped = false;
  let steps = 0;

  for (;;) {
    steps += 1;
    if (steps > limit) {
      stop = 'limit';
      break;
    }
    const vector = DIRECTION_VECTORS[direction];
    const nx = x + vector.x;
    const ny = y + vector.y;
    if (nx < 0 || ny < 0 || nx >= level.cols || ny >= level.rows) {
      path.push(edgePoint(x, y, direction));
      stop = 'edge';
      break;
    }
    const cell = index.cells.get(cellKey(level.cols, nx, ny));
    if (cell && cell.kind === 'wall') {
      path.push(edgePoint(x, y, direction));
      stop = 'wall';
      break;
    }
    x = nx;
    y = ny;
    path.push(centerOf(x, y));
    if (cell) {
      if (cell.kind === 'hazard') {
        hitHazardIds.push(cell.hazard.id);
        stop = 'hazard';
        break;
      }
      if (cell.kind === 'mirror') {
        const orientation = effectiveOrientation(cell.mirror, orientations);
        const outgoing = reflectDirection(direction, orientation);
        reflections.push({
          x,
          y,
          mirrorId: cell.mirror.id,
          incoming: direction,
          outgoing,
          fixed: !cell.mirror.rotatable,
        });
        direction = outgoing;
      } else if (cell.kind === 'target') {
        litTargetIds.push(cell.target.id);
      }
    }
    const key = cellKey(level.cols, x, y) * 4 + DIRECTION_INDEX[direction];
    if (seen.has(key)) {
      stop = 'loop';
      looped = true;
      break;
    }
    seen.add(key);
  }

  return {
    emitterId: emitter.id,
    path,
    reflections,
    litTargetIds,
    hitHazardIds,
    stop,
    looped,
    steps,
  };
}

export interface LevelEvaluation {
  readonly beams: readonly BeamTrace[];
  /** 按关卡目标顺序排列的已点亮靶点。 */
  readonly litTargets: readonly string[];
  /** 按关卡目标顺序排列的未点亮靶点。 */
  readonly unlitTargets: readonly string[];
  /** 按关卡暗晶顺序排列的已命中暗晶。 */
  readonly hitHazards: readonly string[];
  readonly allTargetsLit: boolean;
  readonly hazardFree: boolean;
  readonly solved: boolean;
}

/** 按给定镜子朝向评估整关：追踪所有发射器并汇总靶点与暗晶。 */
export function evaluateOrientations(
  level: LevelDefinition,
  orientations: Orientations,
): LevelEvaluation {
  const beams = level.emitters.map((emitter) => traceBeam(level, emitter, orientations));
  const litSet = new Set<string>();
  const hazardSet = new Set<string>();
  for (const beam of beams) {
    for (const id of beam.litTargetIds) litSet.add(id);
    for (const id of beam.hitHazardIds) hazardSet.add(id);
  }
  const litTargets = level.targets
    .filter((target) => litSet.has(target.id))
    .map((target) => target.id);
  const unlitTargets = level.targets
    .filter((target) => !litSet.has(target.id))
    .map((target) => target.id);
  const hitHazards = level.hazards
    .filter((hazard) => hazardSet.has(hazard.id))
    .map((hazard) => hazard.id);
  const allTargetsLit = level.targets.length > 0 && unlitTargets.length === 0;
  const hazardFree = hitHazards.length === 0;
  return {
    beams,
    litTargets,
    unlitTargets,
    hitHazards,
    allTargetsLit,
    hazardFree,
    solved: allTargetsLit && hazardFree,
  };
}

/* ------------------------------------------------------------------ */
/* 对局状态、计时与旋转                                                 */
/* ------------------------------------------------------------------ */

export interface GameState {
  readonly levelId: string;
  readonly orientations: Record<string, MirrorOrientation>;
  readonly steps: number;
  /** 已累计的运行时间（毫秒），不含 runningSince 之后尚未结算的部分。 */
  readonly elapsedMs: number;
  /** 正在计时时的起点时间戳；暂停或过关后为 null。 */
  readonly runningSince: number | null;
  readonly solved: boolean;
  /** 过关瞬间冻结的用时（毫秒）。 */
  readonly solvedTimeMs: number | null;
}

/** 当前用时：未过关时累计已运行时间，过关后返回冻结的完成用时。 */
export function getElapsedMs(state: GameState, now: number): number {
  if (state.solved) return state.solvedTimeMs ?? state.elapsedMs;
  if (state.runningSince === null) return Math.min(MAX_TIME_MS, state.elapsedMs);
  const delta = Number.isFinite(now) ? Math.max(0, now - state.runningSince) : 0;
  return Math.min(MAX_TIME_MS, state.elapsedMs + Math.floor(delta));
}

/** 创建某关的初始对局状态。running 为 false 时计时从暂停状态开始。 */
export function createLevelState(level: LevelDefinition, now: number, running: boolean): GameState {
  return {
    levelId: level.id,
    orientations: createInitialOrientations(level),
    steps: 0,
    elapsedMs: 0,
    runningSince: running ? now : null,
    solved: false,
    solvedTimeMs: null,
  };
}

/** 暂停计时：把已经运行的时间结算进 elapsedMs 并清空 runningSince。 */
export function pauseClock(state: GameState, now: number): GameState {
  if (state.runningSince === null) return state;
  return { ...state, elapsedMs: getElapsedMs(state, now), runningSince: null };
}

/** 恢复计时：从 now 重新开始累计；已过关或已在计时中则原样返回。 */
export function resumeClock(state: GameState, now: number): GameState {
  if (state.solved || state.runningSince !== null) return state;
  return { ...state, runningSince: now };
}

export type RotateFailure = 'level-mismatch' | 'unknown-mirror' | 'fixed-mirror' | 'already-solved';

export interface RotateOutcome {
  readonly state: GameState;
  readonly changed: boolean;
  readonly reason: RotateFailure | null;
  /** 本次操作之后的整关评估（未变化时为当前状态的评估）。 */
  readonly evaluation: LevelEvaluation;
  readonly newlyLitTargetIds: readonly string[];
  readonly solvedNow: boolean;
}

/**
 * 旋转一面可旋转镜并推进计步/过关判定（纯函数，返回新状态）。
 * 过关时冻结用时并把 solved 置为 true；此后的旋转会被拒绝（reason: 'already-solved'）。
 */
export function rotateMirror(
  level: LevelDefinition,
  state: GameState,
  mirrorId: string,
  now: number,
): RotateOutcome {
  const before = evaluateOrientations(level, state.orientations);
  const reject = (reason: RotateFailure): RotateOutcome => ({
    state,
    changed: false,
    reason,
    evaluation: before,
    newlyLitTargetIds: [],
    solvedNow: false,
  });
  if (state.levelId !== level.id) return reject('level-mismatch');
  const mirror = getLevelIndex(level).mirrorsById.get(mirrorId);
  if (!mirror) return reject('unknown-mirror');
  if (!mirror.rotatable) return reject('fixed-mirror');
  if (state.solved) return reject('already-solved');

  const orientations: Record<string, MirrorOrientation> = {
    ...state.orientations,
    [mirrorId]: flipOrientation(effectiveOrientation(mirror, state.orientations)),
  };
  const evaluation = evaluateOrientations(level, orientations);
  const solvedNow = evaluation.solved;
  const elapsed = getElapsedMs(state, now);
  const nextState: GameState = {
    levelId: state.levelId,
    orientations,
    steps: state.steps + 1,
    elapsedMs: solvedNow ? elapsed : state.elapsedMs,
    runningSince: solvedNow ? null : state.runningSince,
    solved: solvedNow,
    solvedTimeMs: solvedNow ? elapsed : null,
  };
  const beforeLit = new Set(before.litTargets);
  return {
    state: nextState,
    changed: true,
    reason: null,
    evaluation,
    newlyLitTargetIds: evaluation.litTargets.filter((id) => !beforeLit.has(id)),
    solvedNow,
  };
}

/* ------------------------------------------------------------------ */
/* 进度、解锁与最佳记录                                                 */
/* ------------------------------------------------------------------ */

export interface LevelRecord {
  readonly bestSteps: number;
  readonly bestTimeMs: number;
}

export interface Progress {
  /** 已完成的关卡 id，始终是 LEVELS 的前缀。 */
  readonly completed: readonly string[];
  readonly best: Readonly<Record<string, LevelRecord>>;
  readonly lastLevelId: string;
}

export function createDefaultProgress(): Progress {
  return { completed: [], best: {}, lastLevelId: FIRST_LEVEL_ID };
}

/** 某关是否已解锁：第 1 关始终解锁；其余关卡需要上一关（或本关）已完成。 */
export function isLevelUnlocked(progress: Progress, levelId: string): boolean {
  const index = getLevelIndexById(levelId);
  if (index < 0) return false;
  if (index === 0) return true;
  if (progress.completed.includes(levelId)) return true;
  return progress.completed.includes(LEVELS[index - 1].id);
}

export function isLevelCompleted(progress: Progress, levelId: string): boolean {
  return progress.completed.includes(levelId);
}

/** 记录玩家当前停留的关卡（仅当该关已解锁）。 */
export function selectProgressLevel(progress: Progress, levelId: string): Progress {
  if (!isLevelUnlocked(progress, levelId)) return progress;
  if (progress.lastLevelId === levelId) return progress;
  return { ...progress, lastLevelId: levelId };
}

export interface SolveRecordResult {
  readonly progress: Progress;
  readonly newBestSteps: boolean;
  readonly newBestTime: boolean;
  /** 本次通关首次解锁的下一关（没有则 null）。 */
  readonly unlockedLevelId: string | null;
  /** 下一关 id（无论是否已解锁；最后一关为 null）。 */
  readonly nextLevelId: string | null;
}

/** 记录一次通关：更新完成列表与最佳步数/用时，并把 lastLevelId 指向下一关（若有）。 */
export function recordSolve(
  progress: Progress,
  levelId: string,
  steps: number,
  timeMs: number,
): SolveRecordResult {
  const index = getLevelIndexById(levelId);
  if (index < 0) {
    return {
      progress,
      newBestSteps: false,
      newBestTime: false,
      unlockedLevelId: null,
      nextLevelId: null,
    };
  }
  const safeSteps = clampInt(steps, 1, MAX_STEPS);
  const safeTime = clampTime(timeMs);
  const wasCompleted = progress.completed.includes(levelId);
  const previous = progress.best[levelId];
  const newBestSteps = previous === undefined || safeSteps < previous.bestSteps;
  const newBestTime = previous === undefined || safeTime < previous.bestTimeMs;
  const completedSet = new Set(progress.completed);
  completedSet.add(levelId);
  // 只保留 LEVELS 前缀内的已完成关卡，避免损坏数据造成跳关。
  const completed: string[] = [];
  for (const level of LEVELS) {
    if (!completedSet.has(level.id)) break;
    completed.push(level.id);
  }
  const best: Record<string, LevelRecord> = {};
  for (const id of completed) {
    if (id === levelId) {
      best[id] = {
        bestSteps: newBestSteps ? safeSteps : previous!.bestSteps,
        bestTimeMs: newBestTime ? safeTime : previous!.bestTimeMs,
      };
    } else if (progress.best[id]) {
      best[id] = progress.best[id];
    }
  }
  const next = LEVELS[index + 1] ?? null;
  return {
    progress: {
      completed,
      best,
      lastLevelId: next ? next.id : levelId,
    },
    newBestSteps,
    newBestTime,
    unlockedLevelId: !wasCompleted && next ? next.id : null,
    nextLevelId: next ? next.id : null,
  };
}

/** 清洗持久化进度：丢弃未知关卡、乱序/跳关的完成记录、非法最佳成绩与锁定的 lastLevelId。 */
export function sanitizeProgress(raw: unknown): Progress {
  const fallback = createDefaultProgress();
  if (!isRecord(raw)) return fallback;

  const rawCompleted = new Set<string>();
  if (Array.isArray(raw.completed)) {
    for (const item of raw.completed) {
      if (isLevelId(item)) rawCompleted.add(item);
    }
  }
  const completed: string[] = [];
  for (const level of LEVELS) {
    if (!rawCompleted.has(level.id)) break;
    completed.push(level.id);
  }

  const rawBest = isRecord(raw.best) ? raw.best : {};
  const best: Record<string, LevelRecord> = {};
  for (const id of completed) {
    const entry = rawBest[id];
    if (!isRecord(entry)) continue;
    const steps = entry.bestSteps;
    const timeMs = entry.bestTimeMs;
    if (
      typeof steps === 'number' &&
      Number.isInteger(steps) &&
      steps >= 1 &&
      steps <= MAX_STEPS &&
      typeof timeMs === 'number' &&
      Number.isFinite(timeMs) &&
      timeMs >= 0
    ) {
      best[id] = { bestSteps: steps, bestTimeMs: clampTime(timeMs) };
    }
  }

  const cleaned: Progress = { completed, best, lastLevelId: fallback.lastLevelId };
  let lastLevelId = fallback.lastLevelId;
  if (isLevelId(raw.lastLevelId) && isLevelUnlocked(cleaned, raw.lastLevelId)) {
    lastLevelId = raw.lastLevelId;
  } else {
    // 默认停在下一个待挑战的关卡；全部完成后停在最后一关。
    const nextIndex = Math.min(completed.length, LEVELS.length - 1);
    lastLevelId = LEVELS[nextIndex].id;
  }
  return { completed, best, lastLevelId };
}

/* ------------------------------------------------------------------ */
/* 对局会话持久化                                                       */
/* ------------------------------------------------------------------ */

export interface SerializedSession {
  readonly levelId: string;
  readonly orientations: Record<string, MirrorOrientation>;
  readonly steps: number;
  readonly elapsedMs: number;
}

/** 把未过关的对局状态序列化为可存储的普通对象；已过关返回 null。 */
export function serializeSession(state: GameState, now: number): SerializedSession | null {
  if (state.solved) return null;
  return {
    levelId: state.levelId,
    orientations: sanitizeOrientations(
      LEVEL_BY_ID.get(state.levelId) ?? LEVELS[0],
      state.orientations,
    ),
    steps: clampInt(state.steps, 0, MAX_STEPS),
    elapsedMs: getElapsedMs(state, now),
  };
}

/** 清洗持久化的对局会话；损坏或未知关卡返回 null。 */
export function sanitizeSession(raw: unknown): SerializedSession | null {
  if (!isRecord(raw)) return null;
  if (!isLevelId(raw.levelId)) return null;
  const level = LEVEL_BY_ID.get(raw.levelId)!;
  const steps = raw.steps;
  if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 0 || steps > MAX_STEPS) {
    return null;
  }
  const elapsed = raw.elapsedMs;
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0) return null;
  return {
    levelId: raw.levelId,
    orientations: sanitizeOrientations(level, raw.orientations),
    steps,
    elapsedMs: clampTime(elapsed),
  };
}

/** 从存储数据恢复对局状态；running 为 true 时从 now 开始继续计时。 */
export function restoreSession(raw: unknown, now: number, running: boolean): GameState | null {
  const session = sanitizeSession(raw);
  if (!session) return null;
  return {
    levelId: session.levelId,
    orientations: session.orientations,
    steps: session.steps,
    elapsedMs: session.elapsedMs,
    runningSince: running ? now : null,
    solved: false,
    solvedTimeMs: null,
  };
}

/* ------------------------------------------------------------------ */
/* 本地设置与格式化                                                     */
/* ------------------------------------------------------------------ */

export interface LaserSettings {
  /** 是否播放光束流动动画（prefers-reduced-motion 下始终静止）。 */
  readonly beamFlow: boolean;
}

export const DEFAULT_SETTINGS: LaserSettings = { beamFlow: true };

export function sanitizeSettings(raw: unknown): LaserSettings {
  if (!isRecord(raw) || typeof raw.beamFlow !== 'boolean') return { ...DEFAULT_SETTINGS };
  return { beamFlow: raw.beamFlow };
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/** 把毫秒格式化为 mm:ss（超过一小时为 h:mm:ss）。 */
export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(clampTime(ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

/* ------------------------------------------------------------------ */
/* 关卡结构校验（用于测试与数据自检）                                     */
/* ------------------------------------------------------------------ */

/** 校验关卡定义是否自洽且可解；返回问题列表（空数组表示通过）。 */
export function validateLevelDefinition(level: LevelDefinition): string[] {
  const issues: string[] = [];
  if (!level.id) issues.push('缺少关卡 id');
  if (!level.name.trim()) issues.push('缺少关卡名称');
  if (!Number.isInteger(level.cols) || level.cols < 2 || level.cols > 12) {
    issues.push('cols 必须是 2–12 的整数');
  }
  if (!Number.isInteger(level.rows) || level.rows < 2 || level.rows > 12) {
    issues.push('rows 必须是 2–12 的整数');
  }
  if (level.emitters.length === 0) issues.push('至少需要一台发射器');
  if (level.targets.length === 0) issues.push('至少需要一个靶点');
  if (level.emitters.length > 4) issues.push('发射器过多');

  const occupied = new Map<string, string>();
  const ids = new Set<string>();
  const claim = (label: string, id: string, x: number, y: number) => {
    if (!id) issues.push(`${label}缺少 id`);
    else if (ids.has(id)) issues.push(`id 重复：${id}`);
    else ids.add(id);
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= level.cols ||
      y >= level.rows
    ) {
      issues.push(`${label} ${id} 坐标越界：(${x}, ${y})`);
      return;
    }
    const key = `${x},${y}`;
    const other = occupied.get(key);
    if (other) issues.push(`格子 (${x}, ${y}) 冲突：${other} 与 ${label} ${id}`);
    else occupied.set(key, `${label} ${id}`);
  };
  for (const wall of level.walls) {
    if (
      !Number.isInteger(wall.x) ||
      !Number.isInteger(wall.y) ||
      wall.x < 0 ||
      wall.y < 0 ||
      wall.x >= level.cols ||
      wall.y >= level.rows
    ) {
      issues.push(`墙壁坐标越界：(${wall.x}, ${wall.y})`);
      continue;
    }
    const key = `${wall.x},${wall.y}`;
    const other = occupied.get(key);
    if (other) issues.push(`格子 (${wall.x}, ${wall.y}) 冲突：${other} 与 墙壁`);
    else occupied.set(key, '墙壁');
  }
  for (const emitter of level.emitters) {
    claim('发射器', emitter.id, emitter.x, emitter.y);
    if (!isDirection(emitter.dir)) issues.push(`发射器 ${emitter.id} 方向非法`);
  }
  for (const mirror of level.mirrors) {
    claim(mirror.rotatable ? '可旋转镜' : '固定镜', mirror.id, mirror.x, mirror.y);
    if (!isMirrorOrientation(mirror.orientation)) issues.push(`镜子 ${mirror.id} 初始朝向非法`);
  }
  for (const target of level.targets) claim('靶点', target.id, target.x, target.y);
  for (const hazard of level.hazards) claim('暗晶', hazard.id, hazard.x, hazard.y);

  const rotatableIds = new Set<string>();
  for (const mirror of level.mirrors) {
    if (mirror.rotatable) rotatableIds.add(mirror.id);
  }
  let differing = 0;
  for (const mirror of level.mirrors) {
    if (!mirror.rotatable) continue;
    const solved = level.solution[mirror.id];
    if (!isMirrorOrientation(solved)) {
      issues.push(`参考解缺少可旋转镜 ${mirror.id} 的朝向`);
      continue;
    }
    if (solved !== mirror.orientation) differing += 1;
  }
  for (const key of Object.keys(level.solution)) {
    if (!rotatableIds.has(key)) issues.push(`参考解包含非可旋转镜的键：${key}`);
  }
  if (!Number.isInteger(level.par) || level.par !== differing) {
    issues.push(`par 应为 ${differing}，实际为 ${level.par}`);
  }
  if (issues.length > 0) return issues;

  if (evaluateOrientations(level, createSolutionOrientations(level)).solved !== true) {
    issues.push('参考解未能点亮全部靶点或触碰了暗晶');
  }
  if (evaluateOrientations(level, createInitialOrientations(level)).solved) {
    issues.push('初始朝向已经过关');
  }
  return issues;
}
