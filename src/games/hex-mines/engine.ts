/**
 * 六角扫雷（hex-mines）—— 纯规则引擎。
 *
 * 棋盘是一块轴向坐标（axial q/r）构成的六边形蜂窝：
 * |q| ≤ R、|r| ≤ R、|q + r| ≤ R。邻居为六个轴向方向，
 * 因此边缘格自然只有 3–4 个邻居。
 *
 * 本文件不触碰 DOM、平台存储或音频，所有函数都是可测试的纯函数。
 */

export type DifficultyId = 'small' | 'medium' | 'large';

export interface Difficulty {
  id: DifficultyId;
  /** 中文短标签，用于难度切换按钮。 */
  label: string;
  /** 完整名称，用于结算与提示。 */
  name: string;
  /** 蜂窝半径：边长为 R 的六边形棋盘。 */
  radius: number;
  mines: number;
}

export const DIFFICULTIES: readonly Difficulty[] = [
  { id: 'small', label: '小型', name: '小型蜂巢', radius: 2, mines: 3 },
  { id: 'medium', label: '中型', name: '中型蜂巢', radius: 3, mines: 7 },
  { id: 'large', label: '大型', name: '大型蜂巢', radius: 4, mines: 13 },
];

export const DEFAULT_DIFFICULTY: DifficultyId = 'small';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return value === 'small' || value === 'medium' || value === 'large';
}

export function getDifficulty(id: DifficultyId): Difficulty {
  return DIFFICULTIES.find((difficulty) => difficulty.id === id) ?? DIFFICULTIES[0]!;
}

export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

export type HexCellState = 'hidden' | 'revealed' | 'flagged';
export type HexGameStatus = 'ready' | 'playing' | 'won' | 'lost';

export interface HexCell {
  /** 轴向坐标。 */
  q: number;
  r: number;
  /** 在 cells 数组中的位置。 */
  index: number;
  mine: boolean;
  /** 周围六个邻居中的地雷数。 */
  adjacent: number;
  state: HexCellState;
  exploded: boolean;
  wrongFlag: boolean;
}

export interface HexMinesState {
  difficulty: DifficultyId;
  radius: number;
  mines: number;
  cells: HexCell[];
  minesPlaced: boolean;
  status: HexGameStatus;
  revealedCount: number;
  flags: number;
  startedAt: number | null;
  endedAt: number | null;
  /** 暂停开始时的墙钟时间；null 表示正在计时。 */
  pausedAt: number | null;
  /** 累计已暂停时长，用于冻结计时。 */
  pausedTotalMs: number;
}

export interface AxialCell {
  q: number;
  r: number;
}

export interface HexLayoutCell extends AxialCell {
  index: number;
  /** 相对棋盘左上角的偏移，单位为一个六边形尺寸（外接圆半径）。 */
  left: number;
  top: number;
}

export interface HexBoardLayout {
  /** 棋盘宽度（尺寸单位）。 */
  width: number;
  /** 棋盘高度（尺寸单位）。 */
  height: number;
  cells: HexLayoutCell[];
}

/** 六个轴向邻居方向。 */
export const AXIAL_NEIGHBORS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

const SQRT3 = Math.sqrt(3);

function normalizeRadius(radius: number): number {
  return Number.isFinite(radius) ? Math.max(0, Math.floor(radius)) : 0;
}

/** 六边形蜂窝半径 R 的格子数：3R(R + 1) + 1。 */
export function cellCount(radius: number): number {
  const r = normalizeRadius(radius);
  return 3 * r * (r + 1) + 1;
}

/** 按 q 从 -R 到 R、再按 r 递增，生成蜂窝内的全部轴向坐标。 */
export function axialCells(radius: number): AxialCell[] {
  const r = normalizeRadius(radius);
  const result: AxialCell[] = [];
  for (let q = -r; q <= r; q += 1) {
    const rMin = Math.max(-r, -q - r);
    const rMax = Math.min(r, -q + r);
    for (let row = rMin; row <= rMax; row += 1) result.push({ q, r: row });
  }
  return result;
}

export function buildHexCells(radius: number): HexCell[] {
  return axialCells(radius).map((cell, index) => ({
    q: cell.q,
    r: cell.r,
    index,
    mine: false,
    adjacent: 0,
    state: 'hidden',
    exploded: false,
    wrongFlag: false,
  }));
}

/**
 * 单位尺寸下的棋盘布局：平顶六边形，中心 x = 1.5q，y = √3(r + q/2)。
 * left/top 是格子矩形框相对棋盘左上角的偏移，直接乘以实际尺寸即可渲染。
 */
export function hexBoardLayout(radius: number): HexBoardLayout {
  const axial = axialCells(radius);
  const raw = axial.map((cell, index) => ({
    index,
    q: cell.q,
    r: cell.r,
    x: cell.q * 1.5,
    y: SQRT3 * (cell.r + cell.q / 2),
  }));
  const minX = Math.min(...raw.map((cell) => cell.x));
  const maxX = Math.max(...raw.map((cell) => cell.x));
  const minY = Math.min(...raw.map((cell) => cell.y));
  const maxY = Math.max(...raw.map((cell) => cell.y));
  return {
    width: maxX - minX + 2,
    height: maxY - minY + SQRT3,
    cells: raw.map((cell) => ({
      index: cell.index,
      q: cell.q,
      r: cell.r,
      left: cell.x - minX,
      top: cell.y - minY,
    })),
  };
}

function buildNeighborTable(cells: readonly HexCell[]): number[][] {
  const indexByKey = new Map<string, number>();
  cells.forEach((cell, position) => indexByKey.set(`${cell.q},${cell.r}`, position));
  return cells.map((cell) => {
    const neighbors: number[] = [];
    for (const [dq, dr] of AXIAL_NEIGHBORS) {
      const index = indexByKey.get(`${cell.q + dq},${cell.r + dr}`);
      if (index !== undefined) neighbors.push(index);
    }
    return neighbors;
  });
}

/** 返回某格六个方向中真实存在于棋盘上的邻居索引。 */
export function getNeighbors(cells: readonly HexCell[], index: number): number[] {
  if (index < 0 || index >= cells.length) return [];
  return buildNeighborTable(cells)[index] ?? [];
}

/** 基于当前地雷分布重算每格数字；返回新数组，不修改入参。 */
export function computeAdjacency(cells: readonly HexCell[]): HexCell[] {
  const table = buildNeighborTable(cells);
  return cells.map((cell, index) => ({
    ...cell,
    adjacent: table[index]!.filter((neighbor) => cells[neighbor]!.mine).length,
  }));
}

export function createBoard(difficultyId: DifficultyId): HexMinesState {
  const difficulty = getDifficulty(difficultyId);
  return {
    difficulty: difficulty.id,
    radius: difficulty.radius,
    mines: difficulty.mines,
    cells: buildHexCells(difficulty.radius),
    minesPlaced: false,
    status: 'ready',
    revealedCount: 0,
    flags: 0,
    startedAt: null,
    endedAt: null,
    pausedAt: null,
    pausedTotalMs: 0,
  };
}

function cloneState(state: HexMinesState): HexMinesState {
  return { ...state, cells: state.cells.map((cell) => ({ ...cell })) };
}

export function isFinished(state: HexMinesState): boolean {
  return state.status === 'won' || state.status === 'lost';
}

export function isPaused(state: HexMinesState): boolean {
  return state.pausedAt !== null;
}

function placeMines(
  draft: HexMinesState,
  safeIndex: number,
  table: readonly number[][],
  rng: () => number,
): void {
  const forbidden = new Set<number>([safeIndex, ...(table[safeIndex] ?? [])]);
  let candidates: number[] = [];
  for (let i = 0; i < draft.cells.length; i += 1) {
    if (!forbidden.has(i)) candidates.push(i);
  }
  // 极小的自定义棋盘可能放不下「首点 + 周围一圈」全安全，退化为只保证首点安全。
  if (candidates.length < draft.mines) {
    candidates = [];
    for (let i = 0; i < draft.cells.length; i += 1) {
      if (i !== safeIndex) candidates.push(i);
    }
  }
  for (let i = 0; i < draft.mines && i < candidates.length; i += 1) {
    const j = i + Math.floor(rng() * (candidates.length - i));
    const picked = candidates[j]!;
    candidates[j] = candidates[i]!;
    candidates[i] = picked;
    draft.cells[picked]!.mine = true;
  }
  for (let i = 0; i < draft.cells.length; i += 1) {
    const cell = draft.cells[i]!;
    if (cell.mine) continue;
    cell.adjacent = table[i]!.filter((neighbor) => draft.cells[neighbor]!.mine).length;
  }
  draft.minesPlaced = true;
  draft.status = 'playing';
}

function revealFlood(draft: HexMinesState, startIndex: number, table: readonly number[][]): void {
  const stack = [startIndex];
  while (stack.length > 0) {
    const index = stack.pop()!;
    const cell = draft.cells[index]!;
    if (cell.state !== 'hidden' || cell.mine) continue;
    cell.state = 'revealed';
    draft.revealedCount += 1;
    if (cell.adjacent === 0) {
      for (const neighbor of table[index] ?? []) {
        const next = draft.cells[neighbor]!;
        if (next.state === 'hidden' && !next.mine) stack.push(neighbor);
      }
    }
  }
}

function lose(draft: HexMinesState, explodedIndex: number, now: number): void {
  draft.status = 'lost';
  draft.endedAt = now;
  draft.pausedAt = null;
  draft.cells[explodedIndex]!.exploded = true;
  for (const cell of draft.cells) {
    // 失败时亮出所有地雷，包括已插旗的，确保玩家能看到完整雷区。
    if (cell.mine) cell.state = 'revealed';
    else if (cell.state === 'flagged') cell.wrongFlag = true;
  }
}

function checkWin(draft: HexMinesState, now: number): void {
  if (draft.status !== 'playing') return;
  if (draft.revealedCount !== draft.cells.length - draft.mines) return;
  draft.status = 'won';
  draft.endedAt = now;
  draft.pausedAt = null;
  for (const cell of draft.cells) {
    if (cell.mine && cell.state !== 'flagged') cell.state = 'flagged';
  }
  draft.flags = draft.mines;
}

/** 左键 / 轻点：翻开一格。第一次翻开才布雷，且首点及其邻居必定安全。 */
export function revealCell(
  state: HexMinesState,
  index: number,
  now: number = Date.now(),
  rng: () => number = Math.random,
): HexMinesState {
  if (isFinished(state) || isPaused(state)) return state;
  const target = state.cells[index];
  if (!target || target.state !== 'hidden') return state;

  const draft = cloneState(state);
  const table = buildNeighborTable(draft.cells);
  if (!draft.minesPlaced) {
    placeMines(draft, index, table, rng);
    draft.startedAt = now;
    draft.endedAt = null;
  }
  if (draft.cells[index]!.mine) {
    draft.cells[index]!.state = 'revealed';
    lose(draft, index, now);
    return draft;
  }
  revealFlood(draft, index, table);
  checkWin(draft, now);
  return draft;
}

/** 右键 / 长按 / 插旗模式：在未翻开的格子上切换旗子。 */
export function toggleFlag(state: HexMinesState, index: number): HexMinesState {
  if (isFinished(state) || isPaused(state)) return state;
  const target = state.cells[index];
  if (!target || target.state === 'revealed') return state;

  const draft = cloneState(state);
  const cell = draft.cells[index]!;
  if (cell.state === 'flagged') {
    cell.state = 'hidden';
    draft.flags -= 1;
  } else {
    cell.state = 'flagged';
    draft.flags += 1;
  }
  return draft;
}

/**
 * 和弦：点击一个已翻开的数字，若周围旗数与数字相等，则翻开其余未标记的邻居。
 * 旗子插错时会踩雷判负。
 */
export function chordCell(
  state: HexMinesState,
  index: number,
  now: number = Date.now(),
): HexMinesState {
  if (state.status !== 'playing' || isPaused(state)) return state;
  const target = state.cells[index];
  if (!target || target.state !== 'revealed' || target.adjacent <= 0) return state;

  const table = buildNeighborTable(state.cells);
  const neighbors = table[index] ?? [];
  const flags = neighbors.filter((neighbor) => state.cells[neighbor]!.state === 'flagged').length;
  if (flags !== target.adjacent) return state;
  const hidden = neighbors.filter((neighbor) => state.cells[neighbor]!.state === 'hidden');
  if (hidden.length === 0) return state;

  const draft = cloneState(state);
  const draftTable = buildNeighborTable(draft.cells);
  const mine = hidden.find((neighbor) => draft.cells[neighbor]!.mine);
  if (mine !== undefined) {
    draft.cells[mine]!.state = 'revealed';
    lose(draft, mine, now);
    return draft;
  }
  for (const neighbor of hidden) revealFlood(draft, neighbor, draftTable);
  checkWin(draft, now);
  return draft;
}

/** 暂停计时；仅对正在进行的对局生效。 */
export function pauseClock(state: HexMinesState, now: number = Date.now()): HexMinesState {
  if (state.status !== 'playing' || state.pausedAt !== null || state.startedAt === null) {
    return state;
  }
  return { ...state, pausedAt: now };
}

/** 恢复计时，并累计暂停时长。 */
export function resumeClock(state: HexMinesState, now: number = Date.now()): HexMinesState {
  if (state.pausedAt === null) return state;
  return {
    ...state,
    pausedAt: null,
    pausedTotalMs: state.pausedTotalMs + Math.max(0, now - state.pausedAt),
  };
}

/** 已用时长（毫秒），暂停期间保持冻结。 */
export function elapsedMs(state: HexMinesState, now: number = Date.now()): number {
  if (state.startedAt === null) return 0;
  const end = state.endedAt ?? state.pausedAt ?? now;
  return Math.max(0, end - state.startedAt - state.pausedTotalMs);
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export type BestTimes = Partial<Record<DifficultyId, number>>;

/** 清洗持久化的最佳用时（秒），忽略非法值。 */
export function sanitizeBestTimes(raw: unknown): BestTimes {
  const result: BestTimes = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const difficulty of DIFFICULTIES) {
    const value = (raw as Record<string, unknown>)[difficulty.id];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[difficulty.id] = Math.floor(value);
    }
  }
  return result;
}

/** 返回更新后的最佳用时；只有更快（且合法）才写入。 */
export function recordBestTime(
  best: BestTimes,
  difficulty: DifficultyId,
  seconds: number,
): BestTimes {
  if (!Number.isFinite(seconds) || seconds < 0) return best;
  const rounded = Math.floor(seconds);
  const current = best[difficulty];
  if (current !== undefined && current <= rounded) return best;
  return { ...best, [difficulty]: rounded };
}
