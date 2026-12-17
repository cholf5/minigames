/**
 * 方块拼图（block-fit）纯规则引擎。
 *
 * 模型：
 * - 棋盘是一个 width × height 的矩形格阵，每格要么是目标格（'o'）要么是障碍块（'#'）。
 * - 每关给出若干块互不相同的多连方块（polyomino）。方块只能整体平移、顺时针旋转 90°
 *   与镜像翻转（先左右翻转再旋转，归一化到左上角 (0,0) 后以锚点 x/y 落位）。
 * - 一次落子合法 ⇔ 所有格子都在棋盘内、都落在目标格上、且不与其它已放置方块重叠。
 *   每关方块总面积恰好等于目标格总数，所以「全部方块合法放好」就等价于「恰好铺满」。
 * - 计时、步数、提示、撤销历史、当前残局、解锁进度与最佳纪录的清洗都在这里完成。
 *
 * 本文件是确定性的纯函数集合：不触碰 DOM、不播放音效、不读写存储、不依赖当前时间
 * （所有与时间有关的操作都要求调用方显式传入 `now`）。
 */
import { LEVELS, LEVEL_BY_ID, type LevelDefinition, type PieceSpec } from './levels';
import { SHAPES, isShapeKey, type ShapeKey } from './shapes';

export type Rotation = 0 | 1 | 2 | 3;
export type PieceId = string;

export interface Cell {
  x: number;
  y: number;
}

/** 方块的朝向：rot = 顺时针 90° 的次数，flip = 是否镜像翻转。 */
export interface Orientation {
  rot: Rotation;
  flip: boolean;
}

/** 方块在棋盘上的摆放：朝向 + 包围盒左上角锚点。 */
export interface Placement extends Orientation {
  x: number;
  y: number;
}

/** 某个朝向归一化后的格坐标（左上角为 (0,0)，按行优先排序）。 */
export interface OrientationCells {
  cells: readonly Cell[];
  width: number;
  height: number;
  signature: string;
}

export const DEFAULT_ORIENTATION: Readonly<Orientation> = { rot: 0, flip: false };
export const TONE_COUNT = 8;
export const MAX_HISTORY = 80;
export const MAX_TIME_MS = 99 * 60 * 60 * 1000;
export const MAX_MOVES = 99999;
const MAX_SOLVER_NODES = 2_000_000;
const MAX_ANCHOR = 64;

/* ------------------------------------------------------------------ */
/* 朝向、旋转、翻转                                                    */
/* ------------------------------------------------------------------ */

function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

function normalizeCells(raw: readonly Cell[]): OrientationCells {
  let minX = Infinity;
  let minY = Infinity;
  for (const cell of raw) {
    if (cell.x < minX) minX = cell.x;
    if (cell.y < minY) minY = cell.y;
  }
  const cells = raw
    .map((cell) => ({ x: cell.x - minX, y: cell.y - minY }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  let width = 0;
  let height = 0;
  for (const cell of cells) {
    if (cell.x + 1 > width) width = cell.x + 1;
    if (cell.y + 1 > height) height = cell.y + 1;
  }
  const signature = cells.map((cell) => `${cell.x},${cell.y}`).join(';');
  return { cells, width, height, signature };
}

/**
 * 计算某个形状在给定朝向下的格坐标。
 * 变换顺序：先按 flip 做左右镜像（x → -x），再顺时针旋转 rot 次（(x, y) → (-y, x)），
 * 最后平移到左上角为 (0,0)。这样「顺时针旋转」永远让画面顺时针转 90°，与是否翻转无关。
 */
function computeOrientation(shape: ShapeKey, rot: Rotation, flip: boolean): OrientationCells {
  const base = SHAPES[shape].cells;
  let points: Cell[] = base.map(([x, y]) => ({ x, y }));
  if (flip) points = points.map((point) => ({ x: -point.x, y: point.y }));
  for (let step = 0; step < rot; step += 1) {
    points = points.map((point) => ({ x: -point.y, y: point.x }));
  }
  return normalizeCells(points);
}

const ORIENTATION_TABLE: Readonly<Record<ShapeKey, readonly OrientationCells[][]>> = (() => {
  const table = {} as Record<ShapeKey, OrientationCells[][]>;
  for (const key of Object.keys(SHAPES) as ShapeKey[]) {
    const byRot: OrientationCells[][] = [];
    for (let rot = 0; rot < 4; rot += 1) {
      byRot.push([
        computeOrientation(key, rot as Rotation, false),
        computeOrientation(key, rot as Rotation, true),
      ]);
    }
    table[key] = byRot;
  }
  return table;
})();

/** 取形状在给定朝向下的归一化格坐标（结果缓存，返回只读对象）。 */
export function orientationCells(shape: ShapeKey, rot: Rotation, flip: boolean): OrientationCells {
  return ORIENTATION_TABLE[shape][rot][flip ? 1 : 0];
}

/** 某个朝向是否与旋转前外观一致（例如正方形、长条转 180°）。 */
export function isOrientationUnchanged(
  shape: ShapeKey,
  from: Orientation,
  to: Orientation,
): boolean {
  return (
    orientationCells(shape, from.rot, from.flip).signature ===
    orientationCells(shape, to.rot, to.flip).signature
  );
}

/** 把形状摆到锚点 (x, y) 后覆盖的所有棋盘格（可能越界）。 */
export function placementCells(shape: ShapeKey, placement: Placement): Cell[] {
  const oc = orientationCells(shape, placement.rot, placement.flip);
  return oc.cells.map((cell) => ({ x: cell.x + placement.x, y: cell.y + placement.y }));
}

/**
 * 以连续棋盘坐标（格为单位，棋盘左/上边界为 0，第 i 格中心为 i + 0.5）为方块中心，
 * 求让方块包围盒居中的锚点。拖动、悬停、点格放置与键盘光标都用同一套换算。
 */
export function anchorForPoint(oc: OrientationCells, fx: number, fy: number): Cell {
  return {
    x: Math.round(fx - oc.width / 2),
    y: Math.round(fy - oc.height / 2),
  };
}

/** 用连续棋盘坐标生成候选摆放（保持当前朝向）。 */
export function placementAtPoint(
  shape: ShapeKey,
  orient: Orientation,
  fx: number,
  fy: number,
): Placement {
  const oc = orientationCells(shape, orient.rot, orient.flip);
  const anchor = anchorForPoint(oc, fx, fy);
  return { x: anchor.x, y: anchor.y, rot: orient.rot, flip: orient.flip };
}

/** 以某个棋盘格的中心为方块中心，生成候选摆放（点格 / 键盘光标使用）。 */
export function placementAtCell(shape: ShapeKey, orient: Orientation, cell: Cell): Placement {
  return placementAtPoint(shape, orient, cell.x + 0.5, cell.y + 0.5);
}

/* ------------------------------------------------------------------ */
/* 关卡与方块查询                                                      */
/* ------------------------------------------------------------------ */

export function getLevels(): readonly LevelDefinition[] {
  return LEVELS;
}

export function isLevelId(value: unknown): value is string {
  return typeof value === 'string' && LEVEL_BY_ID.has(value);
}

/** 取关卡定义；未知 id 回退到第一关，保证 UI 永远有可渲染的棋盘。 */
export function getLevel(levelId: string): LevelDefinition {
  return LEVEL_BY_ID.get(levelId) ?? LEVELS[0];
}

export function levelIndex(levelId: string): number {
  return LEVELS.findIndex((level) => level.id === levelId);
}

export function findPiece(level: LevelDefinition, pieceId: string): PieceSpec | undefined {
  return level.pieces.find((piece) => piece.id === pieceId);
}

export function pieceIndex(level: LevelDefinition, pieceId: string): number {
  return level.pieces.findIndex((piece) => piece.id === pieceId);
}

export function pieceTone(level: LevelDefinition, pieceId: string): number {
  const index = pieceIndex(level, pieceId);
  return index < 0 ? 0 : index % TONE_COUNT;
}

export function pieceName(level: LevelDefinition, pieceId: string): string {
  const spec = findPiece(level, pieceId);
  return spec ? SHAPES[spec.shape].name : '方块';
}

export function shapeName(shape: ShapeKey): string {
  return SHAPES[shape].name;
}

/** 目标格（'o'）列表，按行优先顺序。 */
export function targetCells(level: LevelDefinition): Cell[] {
  const cells: Cell[] = [];
  for (let y = 0; y < level.height; y += 1) {
    const row = level.rows[y] ?? '';
    for (let x = 0; x < level.width; x += 1) {
      if (row[x] === 'o') cells.push({ x, y });
    }
  }
  return cells;
}

export function targetCount(level: LevelDefinition): number {
  return targetCells(level).length;
}

export function isTargetCell(level: LevelDefinition, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= level.width || y >= level.height) return false;
  return level.rows[y]?.[x] === 'o';
}

export function isObstacleCell(level: LevelDefinition, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= level.width || y >= level.height) return false;
  return level.rows[y]?.[x] === '#';
}

/** 当前局面里每个被占格 → 方块 id 的映射（key 为 "x,y"）。 */
export function getOccupancy(state: GameState): Record<string, string> {
  const level = getLevel(state.levelId);
  const occupancy: Record<string, string> = {};
  for (const piece of level.pieces) {
    const anchor = state.placed[piece.id];
    if (!anchor) continue;
    const orient = state.orient[piece.id] ?? DEFAULT_ORIENTATION;
    for (const cell of placementCells(piece.shape, { ...orient, ...anchor })) {
      occupancy[cellKey(cell.x, cell.y)] = piece.id;
    }
  }
  return occupancy;
}

/* ------------------------------------------------------------------ */
/* 状态                                                                */
/* ------------------------------------------------------------------ */

export interface HistoryEntry {
  orient: Readonly<Record<string, Orientation>>;
  placed: Readonly<Record<string, Cell>>;
  moves: number;
  hintsUsed: number;
}

export interface GameState {
  levelId: string;
  /** 每块方块当前的朝向（已放置与托盘中未放置的都保留）。 */
  orient: Readonly<Record<string, Orientation>>;
  /** 已放置方块在棋盘上的锚点；未放置的方块不在此表中。 */
  placed: Readonly<Record<string, Cell>>;
  selected: string | null;
  moves: number;
  hintsUsed: number;
  /** 撤销栈（仅记录改变棋盘的操作）。 */
  history: readonly HistoryEntry[];
  started: boolean;
  paused: boolean;
  elapsedMs: number;
  lastResumeAt: number | null;
  solved: boolean;
  solvedTimeMs: number | null;
}

function initialOrientations(level: LevelDefinition): Record<string, Orientation> {
  const orient: Record<string, Orientation> = {};
  for (const piece of level.pieces) orient[piece.id] = { ...DEFAULT_ORIENTATION };
  return orient;
}

export function createFreshState(levelId: string): GameState {
  const level = getLevel(levelId);
  return {
    levelId: level.id,
    orient: initialOrientations(level),
    placed: {},
    selected: null,
    moves: 0,
    hintsUsed: 0,
    history: [],
    started: false,
    paused: false,
    elapsedMs: 0,
    lastResumeAt: null,
    solved: false,
    solvedTimeMs: null,
  };
}

export function resetLevel(state: GameState): GameState {
  return createFreshState(state.levelId);
}

/* ------------------------------------------------------------------ */
/* 计时                                                                */
/* ------------------------------------------------------------------ */

export function getElapsedMs(state: GameState, now: number): number {
  if (state.solved && state.solvedTimeMs !== null) return state.solvedTimeMs;
  if (state.lastResumeAt === null) return state.elapsedMs;
  return state.elapsedMs + Math.max(0, now - state.lastResumeAt);
}

/** 把正在走的计时结算到 now（不改变运行 / 暂停状态）。 */
export function tickClock(state: GameState, now: number): GameState {
  if (state.lastResumeAt === null) return state;
  const delta = Math.max(0, now - state.lastResumeAt);
  if (delta === 0) return state;
  return { ...state, elapsedMs: state.elapsedMs + delta, lastResumeAt: now };
}

export function pauseClock(state: GameState, now: number, paused = true): GameState {
  const ticked = tickClock(state, now);
  if (paused) return { ...ticked, paused: true, lastResumeAt: null };
  return { ...ticked, paused: false };
}

export function resumeClock(state: GameState, now: number): GameState {
  if (!state.paused) return state;
  const resumed: GameState = { ...state, paused: false };
  if (resumed.started && !resumed.solved && resumed.lastResumeAt === null) {
    return { ...resumed, lastResumeAt: now };
  }
  return resumed;
}

/** 首次改变棋盘时启动计时（暂停状态下不会走到这里）。 */
function withActionClock(state: GameState, now: number): GameState {
  const ticked = tickClock(state, now);
  if (ticked.started) return ticked;
  return { ...ticked, started: true, lastResumeAt: now };
}

/* ------------------------------------------------------------------ */
/* 合法性评估                                                          */
/* ------------------------------------------------------------------ */

export type RejectReason = 'out-of-bounds' | 'obstacle' | 'overlap';

export interface PlacementEvaluation {
  pieceId: string;
  shape: ShapeKey;
  placement: Placement;
  /** 候选摆放覆盖的绝对坐标格（可能越界）。 */
  cells: Cell[];
  inBounds: boolean;
  /** 所有格子都落在目标格（不是障碍块）上。 */
  onTarget: boolean;
  outOfBoundsCells: Cell[];
  obstacleCells: Cell[];
  overlapCells: Cell[];
  /** 与候选摆放重叠的已放置方块 id（按关卡中的顺序）。 */
  overlaps: string[];
  valid: boolean;
}

function isPlacementInput(value: unknown): value is Placement {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!isRotation(record.rot)) return false;
  if (typeof record.flip !== 'boolean') return false;
  if (typeof record.x !== 'number' || !Number.isInteger(record.x)) return false;
  if (typeof record.y !== 'number' || !Number.isInteger(record.y)) return false;
  return true;
}

function lockedOutcome(state: GameState): ActionOutcome | null {
  if (state.paused) return { kind: 'noop', state, reason: 'paused' };
  if (state.solved) return { kind: 'noop', state, reason: 'solved' };
  return null;
}

export function primaryRejectReason(evaluation: PlacementEvaluation): RejectReason {
  if (!evaluation.inBounds) return 'out-of-bounds';
  if (!evaluation.onTarget) return 'obstacle';
  return 'overlap';
}

/**
 * 评估把 pieceId 以 placement 放到棋盘上的结果。评估时忽略该方块自身原来的位置，
 * 所以「移动已放置的方块」可以直接复用同一套判定。未知方块或非法摆放输入返回 null。
 */
export function evaluatePlacement(
  state: GameState,
  pieceId: string,
  placement: Placement,
): PlacementEvaluation | null {
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId);
  if (!spec || !isPlacementInput(placement)) return null;
  const canonical: Placement = {
    x: placement.x,
    y: placement.y,
    rot: placement.rot,
    flip: placement.flip,
  };
  const oc = orientationCells(spec.shape, canonical.rot, canonical.flip);
  const cells = oc.cells.map((cell) => ({ x: cell.x + canonical.x, y: cell.y + canonical.y }));

  const occupied = new Map<string, string>();
  for (const other of level.pieces) {
    if (other.id === pieceId) continue;
    const anchor = state.placed[other.id];
    if (!anchor) continue;
    const orient = state.orient[other.id] ?? DEFAULT_ORIENTATION;
    for (const cell of placementCells(other.shape, { ...orient, ...anchor })) {
      occupied.set(cellKey(cell.x, cell.y), other.id);
    }
  }

  const outOfBoundsCells: Cell[] = [];
  const obstacleCells: Cell[] = [];
  const overlapCells: Cell[] = [];
  const overlaps: string[] = [];
  for (const cell of cells) {
    if (cell.x < 0 || cell.y < 0 || cell.x >= level.width || cell.y >= level.height) {
      outOfBoundsCells.push(cell);
      continue;
    }
    if (!isTargetCell(level, cell.x, cell.y)) {
      obstacleCells.push(cell);
      continue;
    }
    const hit = occupied.get(cellKey(cell.x, cell.y));
    if (hit && !overlaps.includes(hit)) {
      overlaps.push(hit);
      overlapCells.push(cell);
    } else if (hit) {
      overlapCells.push(cell);
    }
  }
  const order = new Map(level.pieces.map((piece, index) => [piece.id, index]));
  overlaps.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));

  const inBounds = outOfBoundsCells.length === 0;
  const onTarget = obstacleCells.length === 0;
  return {
    pieceId,
    shape: spec.shape,
    placement: canonical,
    cells,
    inBounds,
    onTarget,
    outOfBoundsCells,
    obstacleCells,
    overlapCells,
    overlaps,
    valid: inBounds && onTarget && overlaps.length === 0,
  };
}

export interface BoardEvaluation {
  targetCount: number;
  /** 被至少一块已放置方块覆盖的目标格数（去重）。 */
  coveredCount: number;
  placedCount: number;
  pieceCount: number;
  /** 被两块及以上方块同时覆盖的格数（正常局面恒为 0）。 */
  conflictCount: number;
  /** 已放置方块压在障碍块上的格数。 */
  obstacleHits: number;
  /** 已放置方块越出棋盘的格数。 */
  outOfBoundsHits: number;
  uncovered: Cell[];
  solved: boolean;
}

export function evaluateBoard(state: GameState): BoardEvaluation {
  const level = getLevel(state.levelId);
  const targets = targetCells(level);
  const targetSet = new Set(targets.map((cell) => cellKey(cell.x, cell.y)));
  const counts = new Map<string, number>();
  let obstacleHits = 0;
  let outOfBoundsHits = 0;
  let placedCount = 0;
  for (const piece of level.pieces) {
    const anchor = state.placed[piece.id];
    if (!anchor) continue;
    placedCount += 1;
    const orient = state.orient[piece.id] ?? DEFAULT_ORIENTATION;
    for (const cell of placementCells(piece.shape, { ...orient, ...anchor })) {
      if (cell.x < 0 || cell.y < 0 || cell.x >= level.width || cell.y >= level.height) {
        outOfBoundsHits += 1;
        continue;
      }
      if (!targetSet.has(cellKey(cell.x, cell.y))) {
        obstacleHits += 1;
        continue;
      }
      const key = cellKey(cell.x, cell.y);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let conflictCount = 0;
  for (const count of counts.values()) if (count > 1) conflictCount += 1;
  const uncovered: Cell[] = [];
  let coveredCount = 0;
  for (const cell of targets) {
    if (counts.has(cellKey(cell.x, cell.y))) coveredCount += 1;
    else uncovered.push(cell);
  }
  const solved =
    targets.length > 0 &&
    placedCount === level.pieces.length &&
    conflictCount === 0 &&
    obstacleHits === 0 &&
    outOfBoundsHits === 0 &&
    coveredCount === targets.length;
  return {
    targetCount: targets.length,
    coveredCount,
    placedCount,
    pieceCount: level.pieces.length,
    conflictCount,
    obstacleHits,
    outOfBoundsHits,
    uncovered,
    solved,
  };
}

/* ------------------------------------------------------------------ */
/* 操作（纯函数，返回新状态）                                           */
/* ------------------------------------------------------------------ */

export type ActionName = 'place' | 'lift' | 'clear' | 'rotate' | 'flip' | 'undo';

export type ActionNoopReason =
  | 'paused'
  | 'solved'
  | 'unknown-piece'
  | 'unchanged'
  | 'not-placed'
  | 'empty'
  | 'no-selection'
  | 'no-history'
  | 'invalid-placement';

export type ActionOutcome =
  | {
      kind: 'ok';
      state: GameState;
      action: ActionName;
      pieceId: string | null;
      solvedNow: boolean;
    }
  | {
      kind: 'rejected';
      state: GameState;
      pieceId: string;
      reason: RejectReason;
      overlaps: string[];
      evaluation: PlacementEvaluation;
    }
  | { kind: 'noop'; state: GameState; reason: ActionNoopReason };

function snapshotOf(state: GameState): HistoryEntry {
  return {
    orient: state.orient,
    placed: state.placed,
    moves: state.moves,
    hintsUsed: state.hintsUsed,
  };
}

function pushHistory(
  history: readonly HistoryEntry[],
  entry: HistoryEntry,
): readonly HistoryEntry[] {
  const next = [...history, entry];
  if (next.length > MAX_HISTORY) next.splice(0, next.length - MAX_HISTORY);
  return next;
}

function finalizeSolve(state: GameState, now: number): { state: GameState; solvedNow: boolean } {
  if (state.solved) return { state, solvedNow: false };
  if (!evaluateBoard(state).solved) return { state, solvedNow: false };
  const ticked = tickClock(state, now);
  const finalElapsed = ticked.elapsedMs;
  return {
    state: {
      ...ticked,
      solved: true,
      solvedTimeMs: finalElapsed,
      elapsedMs: finalElapsed,
      lastResumeAt: null,
    },
    solvedNow: true,
  };
}

/** 两块摆放渲染出来的格子是否完全一致（忽略 rot/flip 的对称等价）。 */
function sameRenderedPlacement(shape: ShapeKey, left: Placement, right: Placement): boolean {
  if (left.x !== right.x || left.y !== right.y) return false;
  return (
    orientationCells(shape, left.rot, left.flip).signature ===
    orientationCells(shape, right.rot, right.flip).signature
  );
}

function currentPlacement(state: GameState, pieceId: string): Placement | null {
  const anchor = state.placed[pieceId];
  if (!anchor) return null;
  const orient = state.orient[pieceId] ?? DEFAULT_ORIENTATION;
  return { x: anchor.x, y: anchor.y, rot: orient.rot, flip: orient.flip };
}

function commitPlacement(
  state: GameState,
  pieceId: string,
  placement: Placement,
  now: number,
  hintsUsedDelta = 0,
): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId);
  if (!spec) return { kind: 'noop', state, reason: 'unknown-piece' };
  if (!isPlacementInput(placement)) return { kind: 'noop', state, reason: 'invalid-placement' };
  const candidate: Placement = {
    x: placement.x,
    y: placement.y,
    rot: placement.rot,
    flip: placement.flip,
  };
  const existing = currentPlacement(state, pieceId);
  if (existing && sameRenderedPlacement(spec.shape, existing, candidate)) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  const evaluation = evaluatePlacement(state, pieceId, candidate);
  if (!evaluation) return { kind: 'noop', state, reason: 'unknown-piece' };
  if (!evaluation.valid) {
    return {
      kind: 'rejected',
      state,
      pieceId,
      reason: primaryRejectReason(evaluation),
      overlaps: evaluation.overlaps,
      evaluation,
    };
  }
  const clocked = withActionClock(state, now);
  const next: GameState = {
    ...clocked,
    orient: {
      ...clocked.orient,
      [pieceId]: { rot: candidate.rot, flip: candidate.flip },
    },
    placed: {
      ...clocked.placed,
      [pieceId]: { x: candidate.x, y: candidate.y },
    },
    selected: pieceId,
    moves: clocked.moves + 1,
    hintsUsed: clocked.hintsUsed + hintsUsedDelta,
    history: pushHistory(state.history, snapshotOf(state)),
  };
  const finalized = finalizeSolve(next, now);
  return {
    kind: 'ok',
    state: finalized.state,
    action: 'place',
    pieceId,
    solvedNow: finalized.solvedNow,
  };
}

/** 把一块方块（新的，或从棋盘另一处移动过来的）放到 placement；非法则拒绝且不改局面。 */
export function tryPlace(
  state: GameState,
  pieceId: string,
  placement: Placement,
  now: number,
): ActionOutcome {
  return commitPlacement(state, pieceId, placement, now);
}

/** 把已放置的方块拿回托盘（保留当前朝向）。 */
export function liftPiece(state: GameState, pieceId: string, now: number): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  const level = getLevel(state.levelId);
  if (!findPiece(level, pieceId)) return { kind: 'noop', state, reason: 'unknown-piece' };
  if (!state.placed[pieceId]) return { kind: 'noop', state, reason: 'not-placed' };
  const clocked = withActionClock(state, now);
  const nextPlaced: Record<string, Cell> = { ...clocked.placed };
  delete nextPlaced[pieceId];
  const next: GameState = {
    ...clocked,
    placed: nextPlaced,
    selected: pieceId,
    moves: clocked.moves + 1,
    history: pushHistory(state.history, snapshotOf(state)),
  };
  return { kind: 'ok', state: next, action: 'lift', pieceId, solvedNow: false };
}

/** 把棋盘上所有方块收回托盘（保留各自朝向）。 */
export function clearBoard(state: GameState, now: number): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  if (Object.keys(state.placed).length === 0) return { kind: 'noop', state, reason: 'empty' };
  const clocked = withActionClock(state, now);
  const next: GameState = {
    ...clocked,
    placed: {},
    moves: clocked.moves + 1,
    history: pushHistory(state.history, snapshotOf(state)),
  };
  return { kind: 'ok', state: next, action: 'clear', pieceId: null, solvedNow: false };
}

/** 撤销上一次改变棋盘的操作（放置 / 移动 / 拿起 / 清空 / 提示放置）。 */
export function undo(state: GameState, now: number): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  if (state.history.length === 0) return { kind: 'noop', state, reason: 'no-history' };
  const entry = state.history[state.history.length - 1];
  const ticked = tickClock(state, now);
  const next: GameState = {
    ...ticked,
    orient: entry.orient,
    placed: entry.placed,
    moves: entry.moves,
    hintsUsed: entry.hintsUsed,
    history: state.history.slice(0, -1),
  };
  return { kind: 'ok', state: next, action: 'undo', pieceId: null, solvedNow: false };
}

export function selectPiece(state: GameState, pieceId: string | null): GameState {
  if (pieceId === null) return state.selected === null ? state : { ...state, selected: null };
  const level = getLevel(state.levelId);
  if (!findPiece(level, pieceId)) return state;
  if (state.selected === pieceId) return state;
  return { ...state, selected: pieceId };
}

/** 按关卡顺序循环切换选中的方块（Tab / Shift+Tab）。 */
export function cycleSelection(state: GameState, dir: 1 | -1): GameState {
  const level = getLevel(state.levelId);
  const ids = level.pieces.map((piece) => piece.id);
  if (ids.length === 0) return state;
  const index = state.selected === null ? -1 : ids.indexOf(state.selected);
  let nextIndex: number;
  if (index < 0) nextIndex = dir > 0 ? 0 : ids.length - 1;
  else nextIndex = (index + dir + ids.length) % ids.length;
  const nextId = ids[nextIndex];
  return nextId === state.selected ? state : { ...state, selected: nextId };
}

function applyOrientationChange(
  state: GameState,
  spec: PieceSpec,
  nextOrient: Orientation,
  action: 'rotate' | 'flip',
  now: number,
): ActionOutcome {
  const id = spec.id;
  const currentOrient = state.orient[id] ?? DEFAULT_ORIENTATION;
  const anchor = state.placed[id];
  if (anchor) {
    const before: Placement = { ...currentOrient, ...anchor };
    const after: Placement = { ...nextOrient, ...anchor };
    if (sameRenderedPlacement(spec.shape, before, after)) {
      return { kind: 'noop', state, reason: 'unchanged' };
    }
    const evaluation = evaluatePlacement(state, id, after);
    if (!evaluation) return { kind: 'noop', state, reason: 'unknown-piece' };
    if (!evaluation.valid) {
      return {
        kind: 'rejected',
        state,
        pieceId: id,
        reason: primaryRejectReason(evaluation),
        overlaps: evaluation.overlaps,
        evaluation,
      };
    }
    const clocked = withActionClock(state, now);
    const next: GameState = {
      ...clocked,
      orient: { ...clocked.orient, [id]: nextOrient },
      selected: id,
      moves: clocked.moves + 1,
      history: pushHistory(state.history, snapshotOf(state)),
    };
    const finalized = finalizeSolve(next, now);
    return {
      kind: 'ok',
      state: finalized.state,
      action,
      pieceId: id,
      solvedNow: finalized.solvedNow,
    };
  }
  if (isOrientationUnchanged(spec.shape, currentOrient, nextOrient)) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  return {
    kind: 'ok',
    state: { ...state, orient: { ...state.orient, [id]: nextOrient }, selected: id },
    action,
    pieceId: id,
    solvedNow: false,
  };
}

/** 旋转方块（dir = 1 顺时针 90°，dir = -1 逆时针 90°）。已放置的方块原地旋转，非法则拒绝。 */
export function rotatePiece(
  state: GameState,
  pieceId: string,
  dir: 1 | -1,
  now: number,
): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId);
  if (!spec) return { kind: 'noop', state, reason: 'unknown-piece' };
  const current = state.orient[pieceId] ?? DEFAULT_ORIENTATION;
  const rot = (((current.rot + dir) % 4) + 4) % 4;
  return applyOrientationChange(
    state,
    spec,
    { rot: rot as Rotation, flip: current.flip },
    'rotate',
    now,
  );
}

/** 翻转方块（左右镜像）。已放置的方块原地翻转，非法则拒绝。 */
export function flipPiece(state: GameState, pieceId: string, now: number): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId);
  if (!spec) return { kind: 'noop', state, reason: 'unknown-piece' };
  const current = state.orient[pieceId] ?? DEFAULT_ORIENTATION;
  return applyOrientationChange(
    state,
    spec,
    { rot: current.rot, flip: !current.flip },
    'flip',
    now,
  );
}

export type HintResult =
  | {
      kind: 'placed';
      state: GameState;
      pieceId: string;
      placement: Placement;
      solvedNow: boolean;
    }
  | {
      kind: 'blocked';
      state: GameState;
      pieceId: string;
      placement: Placement;
      reason: RejectReason;
      blockedBy: string[];
      evaluation: PlacementEvaluation;
    }
  | { kind: 'none'; state: GameState; reason: 'paused' | 'solved' | 'nothing-to-hint' };

/**
 * 提示：优先把第一块「参考解位置当前可用」的未放置方块自动放到参考位置并计入步数与提示数；
 * 如果所有未放置方块的参考位置都被玩家已放置的方块挡住，则返回第一块未放置方块的阻挡信息。
 */
export function applyHint(state: GameState, now: number): HintResult {
  if (state.paused) return { kind: 'none', state, reason: 'paused' };
  if (state.solved) return { kind: 'none', state, reason: 'solved' };
  const level = getLevel(state.levelId);
  const unplaced = level.pieces.filter((piece) => !state.placed[piece.id]);
  if (unplaced.length === 0) return { kind: 'none', state, reason: 'nothing-to-hint' };
  let fallback: { pieceId: string; placement: Placement; evaluation: PlacementEvaluation } | null =
    null;
  for (const piece of unplaced) {
    const reference = level.reference[piece.id];
    if (!reference) continue;
    const evaluation = evaluatePlacement(state, piece.id, reference);
    if (!evaluation) continue;
    if (evaluation.valid) {
      const outcome = commitPlacement(state, piece.id, reference, now, 1);
      if (outcome.kind === 'ok') {
        return {
          kind: 'placed',
          state: outcome.state,
          pieceId: piece.id,
          placement: reference,
          solvedNow: outcome.solvedNow,
        };
      }
      continue;
    }
    if (fallback === null) {
      fallback = { pieceId: piece.id, placement: reference, evaluation };
    }
  }
  if (fallback) {
    return {
      kind: 'blocked',
      state,
      pieceId: fallback.pieceId,
      placement: fallback.placement,
      reason: primaryRejectReason(fallback.evaluation),
      blockedBy: fallback.evaluation.overlaps,
      evaluation: fallback.evaluation,
    };
  }
  return { kind: 'none', state, reason: 'nothing-to-hint' };
}

/* ------------------------------------------------------------------ */
/* 关卡校验与求解（测试 / 编辑器辅助）                                   */
/* ------------------------------------------------------------------ */

export interface LevelValidationOptions {
  /** 是否跳过参考解校验（仅检查棋盘与方块本身）。 */
  skipReference?: boolean;
}

/** 校验关卡定义是否自洽，返回问题列表（空数组表示合法）。 */
export function validateLevel(
  level: LevelDefinition,
  options: LevelValidationOptions = {},
): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(level.width) || level.width < 2 || level.width > 12) {
    problems.push(`width 非法：${level.width}`);
  }
  if (!Number.isInteger(level.height) || level.height < 2 || level.height > 12) {
    problems.push(`height 非法：${level.height}`);
  }
  if (level.rows.length !== level.height) {
    problems.push(`rows 数量 ${level.rows.length} 与 height ${level.height} 不一致`);
  }
  level.rows.forEach((row, y) => {
    if (row.length !== level.width) problems.push(`第 ${y} 行长度 ${row.length} 与 width 不一致`);
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      if (ch !== 'o' && ch !== '#') problems.push(`第 ${y} 行第 ${x} 列字符非法：${ch}`);
    }
  });
  const ids = new Set<string>();
  const shapes = new Set<ShapeKey>();
  let area = 0;
  for (const piece of level.pieces) {
    if (!piece.id || ids.has(piece.id)) problems.push(`方块 id 缺失或重复：${piece.id}`);
    ids.add(piece.id);
    if (!isShapeKey(piece.shape)) {
      problems.push(`未知形状：${String(piece.shape)}`);
      continue;
    }
    if (shapes.has(piece.shape)) problems.push(`同一关内形状重复：${piece.shape}`);
    shapes.add(piece.shape);
    area += SHAPES[piece.shape].area;
  }
  const targets = targetCells(level);
  const targetSet = new Set(targets.map((cell) => cellKey(cell.x, cell.y)));
  if (targets.length === 0) problems.push('棋盘没有目标格');
  if (area !== targets.length) {
    problems.push(`方块总面积 ${area} 与目标格数 ${targets.length} 不一致`);
  }
  if (options.skipReference) return problems;

  const coveredBy = new Map<string, string>();
  for (const piece of level.pieces) {
    const reference = level.reference[piece.id];
    if (!reference) {
      problems.push(`缺少参考解：${piece.id}`);
      continue;
    }
    if (!isPlacementInput(reference)) {
      problems.push(`参考解格式非法：${piece.id}`);
      continue;
    }
    if (!isShapeKey(piece.shape)) continue;
    for (const cell of placementCells(piece.shape, reference)) {
      const key = cellKey(cell.x, cell.y);
      if (!targetSet.has(key)) {
        problems.push(`参考解 ${piece.id} 落在棋盘外或障碍上：(${cell.x},${cell.y})`);
        continue;
      }
      const other = coveredBy.get(key);
      if (other) {
        problems.push(`参考解 ${piece.id} 与 ${other} 在 (${cell.x},${cell.y}) 重叠`);
      } else {
        coveredBy.set(key, piece.id);
      }
    }
  }
  if (coveredBy.size !== targets.length) {
    problems.push(`参考解只覆盖了 ${coveredBy.size}/${targets.length} 个目标格`);
  }
  return problems;
}

export interface SolutionCount {
  count: number;
  /** 搜索节点超过上限时为 true（此时 count 只是下界）。 */
  capped: boolean;
}

/**
 * 用精确覆盖回溯统计关卡的不同铺满方案数（最多数到 limit 个）。
 * 只用于单测 / 验证关卡质量：每关至少有 1 个解（参考解），本作 12 关均为唯一解。
 */
export function countSolutions(level: LevelDefinition, limit = 2): SolutionCount {
  const targets = targetCells(level);
  const targetIndex = new Map<string, number>();
  targets.forEach((cell, index) => targetIndex.set(cellKey(cell.x, cell.y), index));
  const full = (1n << BigInt(targets.length)) - 1n;
  const byTarget: CandidatePlacement[][] = targets.map(() => []);

  level.pieces.forEach((piece, pieceIndexValue) => {
    if (!isShapeKey(piece.shape)) return;
    const seen = new Set<string>();
    for (let rot = 0; rot < 4; rot += 1) {
      for (const flip of [false, true]) {
        const oc = orientationCells(piece.shape, rot as Rotation, flip);
        if (seen.has(oc.signature)) continue;
        seen.add(oc.signature);
        for (let y = 0; y + oc.height <= level.height; y += 1) {
          for (let x = 0; x + oc.width <= level.width; x += 1) {
            let mask = 0n;
            let ok = true;
            const cells: Cell[] = [];
            for (const cell of oc.cells) {
              const index = targetIndex.get(cellKey(cell.x + x, cell.y + y));
              if (index === undefined) {
                ok = false;
                break;
              }
              mask |= 1n << BigInt(index);
              cells.push({ x: cell.x + x, y: cell.y + y });
            }
            if (!ok) continue;
            const candidate: CandidatePlacement = {
              pieceIndex: pieceIndexValue,
              mask,
            };
            for (const cell of cells)
              byTarget[targetIndex.get(cellKey(cell.x, cell.y))!].push(candidate);
          }
        }
      }
    }
  });

  let count = 0;
  let capped = false;
  let nodes = 0;
  const used = new Array<boolean>(level.pieces.length).fill(false);

  const search = (covered: bigint): void => {
    if (count >= limit || capped) return;
    if (covered === full) {
      count += 1;
      return;
    }
    nodes += 1;
    if (nodes > MAX_SOLVER_NODES) {
      capped = true;
      return;
    }
    let bestOptions: CandidatePlacement[] | null = null;
    for (let index = 0; index < targets.length; index += 1) {
      if ((covered & (1n << BigInt(index))) !== 0n) continue;
      const options = byTarget[index].filter(
        (candidate) => !used[candidate.pieceIndex] && (candidate.mask & covered) === 0n,
      );
      if (options.length === 0) return;
      if (bestOptions === null || options.length < bestOptions.length) {
        bestOptions = options;
        if (options.length === 1) break;
      }
    }
    if (!bestOptions) return;
    for (const option of bestOptions) {
      used[option.pieceIndex] = true;
      search(covered | option.mask);
      used[option.pieceIndex] = false;
      if (count >= limit || capped) return;
    }
  };
  search(0n);
  return { count, capped };
}

interface CandidatePlacement {
  pieceIndex: number;
  mask: bigint;
}

/* ------------------------------------------------------------------ */
/* 进度、偏好与存档清洗                                                */
/* ------------------------------------------------------------------ */

export interface LevelRecord {
  bestTimeMs: number;
  bestMoves: number;
}

export interface Progress {
  /** 已解锁的关卡数量（前 unlockedCount 关可玩）。 */
  unlockedCount: number;
  completed: Record<string, LevelRecord>;
  lastLevelId: string;
}

export interface Prefs {
  /** 是否在棋盘上淡淡显示参考解底色（可选辅助）。 */
  showReference: boolean;
}

export function isLevelUnlocked(progress: Progress, levelId: string): boolean {
  const index = levelIndex(levelId);
  if (index < 0) return false;
  return index < progress.unlockedCount;
}

export function createDefaultProgress(): Progress {
  return { unlockedCount: 1, completed: {}, lastLevelId: LEVELS[0].id };
}

export function sanitizeProgress(raw: unknown): Progress {
  const fallback = createDefaultProgress();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const record = raw as Record<string, unknown>;
  let unlockedCount = 1;
  if (typeof record.unlockedCount === 'number' && Number.isFinite(record.unlockedCount)) {
    unlockedCount = Math.min(LEVELS.length, Math.max(1, Math.floor(record.unlockedCount)));
  }
  const completed: Record<string, LevelRecord> = {};
  const rawCompleted = record.completed;
  if (typeof rawCompleted === 'object' && rawCompleted !== null && !Array.isArray(rawCompleted)) {
    for (const [levelId, value] of Object.entries(rawCompleted as Record<string, unknown>)) {
      if (!LEVEL_BY_ID.has(levelId)) continue;
      if (typeof value !== 'object' || value === null) continue;
      const entry = value as Record<string, unknown>;
      const time = entry.bestTimeMs;
      const moves = entry.bestMoves;
      if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > MAX_TIME_MS) {
        continue;
      }
      if (typeof moves !== 'number' || !Number.isFinite(moves) || moves < 1) continue;
      completed[levelId] = {
        bestTimeMs: Math.round(time),
        bestMoves: Math.min(MAX_MOVES, Math.max(1, Math.round(moves))),
      };
    }
  }
  // 已完成关卡至少解锁其后一关，避免数据不一致把玩家锁在已通关的进度里。
  let maxUnlocked = 1;
  for (const levelId of Object.keys(completed)) {
    const index = levelIndex(levelId);
    if (index >= 0) maxUnlocked = Math.max(maxUnlocked, Math.min(LEVELS.length, index + 2));
  }
  unlockedCount = Math.min(LEVELS.length, Math.max(unlockedCount, maxUnlocked));
  let lastLevelId = fallback.lastLevelId;
  if (isLevelId(record.lastLevelId)) {
    const index = levelIndex(record.lastLevelId);
    if (index >= 0 && index < unlockedCount) lastLevelId = record.lastLevelId;
  }
  return { unlockedCount, completed, lastLevelId };
}

export function recordSolve(
  progress: Progress,
  levelId: string,
  timeMs: number,
  moves: number,
): {
  progress: Progress;
  newBestTime: boolean;
  newBestMoves: boolean;
  unlockedNext: boolean;
  unlockedLevelId: string | null;
} {
  const index = levelIndex(levelId);
  if (index < 0) {
    return {
      progress,
      newBestTime: false,
      newBestMoves: false,
      unlockedNext: false,
      unlockedLevelId: null,
    };
  }
  const safeTime = Math.min(MAX_TIME_MS, Math.max(0, Math.round(timeMs)));
  const safeMoves = Math.min(MAX_MOVES, Math.max(1, Math.round(moves)));
  const previous = progress.completed[levelId];
  const newBestTime = !previous || safeTime < previous.bestTimeMs;
  const newBestMoves = !previous || safeMoves < previous.bestMoves;
  const record: LevelRecord = {
    bestTimeMs: newBestTime ? safeTime : previous.bestTimeMs,
    bestMoves: newBestMoves ? safeMoves : previous.bestMoves,
  };
  const nextUnlocked = Math.min(LEVELS.length, index + 2);
  const unlockedNext = nextUnlocked > progress.unlockedCount && index + 1 < LEVELS.length;
  const unlockedLevelId = unlockedNext ? LEVELS[index + 1].id : null;
  return {
    progress: {
      unlockedCount: Math.max(progress.unlockedCount, nextUnlocked),
      completed: { ...progress.completed, [levelId]: record },
      lastLevelId: levelId,
    },
    newBestTime,
    newBestMoves,
    unlockedNext,
    unlockedLevelId,
  };
}

export function sanitizePrefs(raw: unknown): Prefs {
  if (typeof raw !== 'object' || raw === null) return { showReference: false };
  const record = raw as Record<string, unknown>;
  return { showReference: record.showReference === true };
}

export interface SavedSession {
  levelId: string;
  orient: Record<string, Orientation>;
  placed: Record<string, Placement>;
  moves: number;
  hintsUsed: number;
  elapsedMs: number;
  started: boolean;
}

function readOrientation(raw: unknown): Orientation | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (!isRotation(record.rot) || typeof record.flip !== 'boolean') return null;
  return { rot: record.rot, flip: record.flip };
}

function readPlacement(raw: unknown): Placement | null {
  const orient = readOrientation(raw);
  if (!orient) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.x !== 'number' || !Number.isInteger(record.x)) return null;
  if (typeof record.y !== 'number' || !Number.isInteger(record.y)) return null;
  if (Math.abs(record.x) > MAX_ANCHOR || Math.abs(record.y) > MAX_ANCHOR) return null;
  return { x: record.x, y: record.y, rot: orient.rot, flip: orient.flip };
}

/**
 * 清洗持久化的当前残局。损坏的关卡 id 返回 null；单块损坏、越界、压障碍或与前面方块
 * 重叠的摆放会被丢弃，其余合法摆放保留；已完成（恰好铺满）的残局视为无效返回 null。
 */
export function sanitizeSession(raw: unknown): SavedSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (!isLevelId(record.levelId)) return null;
  const level = getLevel(record.levelId);
  const rawOrient =
    typeof record.orient === 'object' && record.orient !== null && !Array.isArray(record.orient)
      ? (record.orient as Record<string, unknown>)
      : {};
  const rawPlaced =
    typeof record.placed === 'object' && record.placed !== null && !Array.isArray(record.placed)
      ? (record.placed as Record<string, unknown>)
      : {};

  const orient: Record<string, Orientation> = {};
  for (const piece of level.pieces) {
    orient[piece.id] = readOrientation(rawOrient[piece.id]) ?? { ...DEFAULT_ORIENTATION };
  }

  const placed: Record<string, Placement> = {};
  for (const piece of level.pieces) {
    const parsed = readPlacement(rawPlaced[piece.id]);
    if (!parsed) continue;
    const probe: GameState = {
      ...createFreshState(level.id),
      orient,
      placed: Object.fromEntries(
        Object.entries(placed).map(([id, placement]) => [id, { x: placement.x, y: placement.y }]),
      ),
    };
    const evaluation = evaluatePlacement(probe, piece.id, parsed);
    if (!evaluation || !evaluation.valid) continue;
    placed[piece.id] = parsed;
    orient[piece.id] = { rot: parsed.rot, flip: parsed.flip };
  }

  let moves = 0;
  if (typeof record.moves === 'number' && Number.isFinite(record.moves) && record.moves >= 0) {
    moves = Math.min(MAX_MOVES, Math.floor(record.moves));
  }
  let hintsUsed = 0;
  if (
    typeof record.hintsUsed === 'number' &&
    Number.isFinite(record.hintsUsed) &&
    record.hintsUsed >= 0
  ) {
    hintsUsed = Math.min(moves, Math.floor(record.hintsUsed));
  }
  let elapsedMs = 0;
  if (
    typeof record.elapsedMs === 'number' &&
    Number.isFinite(record.elapsedMs) &&
    record.elapsedMs >= 0
  ) {
    elapsedMs = Math.min(MAX_TIME_MS, Math.round(record.elapsedMs));
  }
  const started = record.started === true || Object.keys(placed).length > 0;
  if (started && moves === 0) moves = Math.min(MAX_MOVES, Object.keys(placed).length);

  const restoredProbe: GameState = {
    ...createFreshState(level.id),
    orient,
    placed: Object.fromEntries(
      Object.entries(placed).map(([id, placement]) => [id, { x: placement.x, y: placement.y }]),
    ),
  };
  if (evaluateBoard(restoredProbe).solved) return null;

  return { levelId: level.id, orient, placed, moves, hintsUsed, elapsedMs, started };
}

/** 从持久化数据恢复当前局（计时从 now 起继续走；此前未开始计时则保持未开始）。 */
export function restoreSession(raw: unknown, now: number): GameState | null {
  const session = sanitizeSession(raw);
  if (!session) return null;
  const base = createFreshState(session.levelId);
  const placedAnchors: Record<string, Cell> = {};
  for (const [id, placement] of Object.entries(session.placed)) {
    placedAnchors[id] = { x: placement.x, y: placement.y };
  }
  return {
    ...base,
    orient: session.orient,
    placed: placedAnchors,
    moves: session.moves,
    hintsUsed: session.hintsUsed,
    elapsedMs: session.elapsedMs,
    started: session.started,
    lastResumeAt: session.started ? now : null,
  };
}

/** 序列化当前残局；已过关的局面不保存（返回 null）。 */
export function serializeSession(state: GameState, now: number): SavedSession | null {
  if (state.solved) return null;
  const level = getLevel(state.levelId);
  const orient: Record<string, Orientation> = {};
  const placed: Record<string, Placement> = {};
  for (const piece of level.pieces) {
    const o = state.orient[piece.id] ?? DEFAULT_ORIENTATION;
    orient[piece.id] = { rot: o.rot, flip: o.flip };
    const anchor = state.placed[piece.id];
    if (anchor) placed[piece.id] = { x: anchor.x, y: anchor.y, rot: o.rot, flip: o.flip };
  }
  const elapsed = getElapsedMs(state, now);
  return {
    levelId: state.levelId,
    orient,
    placed,
    moves: state.moves,
    hintsUsed: state.hintsUsed,
    elapsedMs: Math.min(MAX_TIME_MS, Math.max(0, Math.round(elapsed))),
    started: state.started,
  };
}

/* ------------------------------------------------------------------ */
/* 展示辅助                                                            */
/* ------------------------------------------------------------------ */

/** 把毫秒格式化为 mm:ss（≥1 小时为 h:mm:ss）。 */
export function formatDuration(ms: number): string {
  const safe = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const seconds = safe % 60;
  const minutes = Math.floor(safe / 60) % 60;
  const hours = Math.floor(safe / 3600);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}
