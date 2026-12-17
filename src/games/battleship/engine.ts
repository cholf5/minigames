/**
 * 海战棋（battleship）纯规则引擎。
 *
 * 包含：8×8 棋盘与五艘舰船的布阵校验、随机布阵、开炮 / 命中 / 击沉 / 胜负判定、
 * 三档 AI 选格策略，以及战绩与布阵偏好的清洗和结算。
 * 不触碰 DOM、计时器或平台模块；所有随机性都来自可注入的 rng，因此完全确定性、可单测。
 */

export const BOARD_SIZE = 8;
export const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export type Orientation = 'h' | 'v';
export type PlayerId = 'player' | 'ai';
export type GamePhase = 'placing' | 'playing' | 'over';

export interface Coord {
  row: number;
  col: number;
}

export interface ShipSpec {
  id: string;
  name: string;
  size: number;
}

/** 五艘舰船：4 / 3 / 3 / 2 / 2，共占 14 格。布置顺序即船坞顺序。 */
export const FLEET: readonly ShipSpec[] = [
  { id: 'battleship', name: '战列舰', size: 4 },
  { id: 'cruiser', name: '巡洋舰', size: 3 },
  { id: 'destroyer', name: '驱逐舰', size: 3 },
  { id: 'submarine', name: '潜艇', size: 2 },
  { id: 'torpedo', name: '鱼雷艇', size: 2 },
];

export const FLEET_SIZE = FLEET.length;
export const TOTAL_SHIP_CELLS = FLEET.reduce((sum, spec) => sum + spec.size, 0);
export const MAX_SHIP_SIZE = FLEET.reduce((max, spec) => Math.max(max, spec.size), 0);

/* ------------------------------------------------------------------ *
 * 坐标与几何
 * ------------------------------------------------------------------ */

export function inBounds(row: number, col: number, size = BOARD_SIZE): boolean {
  return (
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    col >= 0 &&
    row < size &&
    col < size
  );
}

export function cellIndex(row: number, col: number, size = BOARD_SIZE): number {
  return row * size + col;
}

export function coordKey(row: number, col: number): string {
  return `${row},${col}`;
}

/** 把坐标转成玩家可读的航海标注，如 (0, 0) → "A1"。 */
export function coordLabel(coord: Coord): string {
  const letter = coord.col >= 0 && coord.col < 26 ? String.fromCharCode(65 + coord.col) : '?';
  return `${letter}${coord.row + 1}`;
}

export function isOrientation(value: unknown): value is Orientation {
  return value === 'h' || value === 'v';
}

export function flipOrientation(orientation: Orientation): Orientation {
  return orientation === 'h' ? 'v' : 'h';
}

/** 从起点沿方向展开 size 格；方向非法时返回空数组（不存在斜放）。 */
export function shipCells(
  row: number,
  col: number,
  size: number,
  orientation: Orientation,
): Coord[] {
  if (!isOrientation(orientation) || !Number.isInteger(size) || size <= 0) return [];
  const cells: Coord[] = [];
  for (let offset = 0; offset < size; offset += 1) {
    cells.push(orientation === 'h' ? { row, col: col + offset } : { row: row + offset, col });
  }
  return cells;
}

/* ------------------------------------------------------------------ *
 * 舰船与布阵校验
 * ------------------------------------------------------------------ */

export interface ShipPlacement {
  shipId: string;
  name: string;
  size: number;
  row: number;
  col: number;
  orientation: Orientation;
  cells: Coord[];
}

/** 放置一艘舰船所需的最小信息（UI 选格、测试与校验都接受它）。 */
export interface PlacementRequest {
  shipId: string;
  row: number;
  col: number;
  orientation: Orientation;
}

export type PlacementError =
  | 'unknown-ship'
  | 'invalid-orientation'
  | 'out-of-bounds'
  | 'overlap'
  | 'duplicate-ship'
  | 'missing-ship'
  | 'fleet-size'
  | 'invalid-phase';

export type PlacementCheck = { ok: true; cells: Coord[] } | { ok: false; reason: PlacementError };

export type FleetCheck = { ok: true } | { ok: false; reason: PlacementError };

export const PLACEMENT_ERROR_TEXT: Record<PlacementError, string> = {
  'unknown-ship': '未知的舰船',
  'invalid-orientation': '舰船只能横放或竖放，不能斜放',
  'out-of-bounds': '超出海域边界，这里放不下这艘船',
  overlap: '与其它舰船重叠了',
  'duplicate-ship': '同一艘舰船被重复放置',
  'missing-ship': '还有舰船没有放置',
  'fleet-size': '舰船数量不正确',
  'invalid-phase': '当前阶段不能调整布阵',
};

export function getShipSpec(shipId: string): ShipSpec | undefined {
  return FLEET.find((spec) => spec.id === shipId);
}

function fleetIndex(shipId: string): number {
  const index = FLEET.findIndex((spec) => spec.id === shipId);
  return index === -1 ? FLEET.length : index;
}

export function createPlacement(
  spec: ShipSpec,
  row: number,
  col: number,
  orientation: Orientation,
): ShipPlacement {
  return {
    shipId: spec.id,
    name: spec.name,
    size: spec.size,
    row,
    col,
    orientation,
    cells: shipCells(row, col, spec.size, orientation),
  };
}

/** 校验单艘舰船能否放入：未知舰船、斜放、越界、重叠都会被拒绝。 */
export function checkShipPlacement(
  existing: readonly ShipPlacement[],
  request: PlacementRequest,
  ignoreShipId?: string,
): PlacementCheck {
  const spec = getShipSpec(request.shipId);
  if (!spec) return { ok: false, reason: 'unknown-ship' };
  if (!isOrientation(request.orientation)) {
    return { ok: false, reason: 'invalid-orientation' };
  }
  if (!Number.isInteger(request.row) || !Number.isInteger(request.col)) {
    return { ok: false, reason: 'out-of-bounds' };
  }
  const cells = shipCells(request.row, request.col, spec.size, request.orientation);
  if (cells.length === 0 || !cells.every((cell) => inBounds(cell.row, cell.col))) {
    return { ok: false, reason: 'out-of-bounds' };
  }
  const occupied = new Set<string>();
  for (const ship of existing) {
    if (ship.shipId === ignoreShipId) continue;
    for (const cell of ship.cells) occupied.add(coordKey(cell.row, cell.col));
  }
  if (cells.some((cell) => occupied.has(coordKey(cell.row, cell.col)))) {
    return { ok: false, reason: 'overlap' };
  }
  return { ok: true, cells };
}

/** 校验完整舰队：恰好五艘、不重不漏、每艘都在界内且互不重叠。 */
export function validateFleet(ships: readonly PlacementRequest[]): FleetCheck {
  if (ships.length > FLEET.length) return { ok: false, reason: 'fleet-size' };
  const placed: ShipPlacement[] = [];
  const seen = new Set<string>();
  for (const ship of ships) {
    const spec = getShipSpec(ship.shipId);
    if (!spec) return { ok: false, reason: 'unknown-ship' };
    if (seen.has(ship.shipId)) return { ok: false, reason: 'duplicate-ship' };
    seen.add(ship.shipId);
    const check = checkShipPlacement(placed, {
      shipId: ship.shipId,
      row: ship.row,
      col: ship.col,
      orientation: ship.orientation,
    });
    if (!check.ok) return check;
    placed.push({
      shipId: spec.id,
      name: spec.name,
      size: spec.size,
      row: ship.row,
      col: ship.col,
      orientation: ship.orientation,
      cells: check.cells,
    });
  }
  if (seen.size !== FLEET.length) return { ok: false, reason: 'missing-ship' };
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 随机布阵
 * ------------------------------------------------------------------ */

function clampUnit(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(0.999999999, Math.max(0, raw));
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const target = Math.floor(clampUnit(rng()) * (index + 1));
    const temp = items[index]!;
    items[index] = items[target]!;
    items[target] = temp;
  }
  return items;
}

function candidatePlacements(spec: ShipSpec, size: number): PlacementRequest[] {
  const list: PlacementRequest[] = [];
  for (const orientation of ['h', 'v'] as const) {
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const cells = shipCells(row, col, spec.size, orientation);
        if (cells.every((cell) => inBounds(cell.row, cell.col, size))) {
          list.push({ shipId: spec.id, row, col, orientation });
        }
      }
    }
  }
  return list;
}

/**
 * 随机生成一套合法的五艘舰船布阵。
 * 采用「洗牌 + 回溯」：同一随机源总是得到相同布阵，且一定完整合法。
 */
export function randomFleet(rng: () => number = Math.random, size = BOARD_SIZE): ShipPlacement[] {
  if (!Number.isInteger(size) || size < MAX_SHIP_SIZE) return [];
  const occupied = new Set<string>();
  const result: ShipPlacement[] = [];

  const place = (index: number): boolean => {
    if (index >= FLEET.length) return true;
    const spec = FLEET[index]!;
    const candidates = shuffle(candidatePlacements(spec, size), rng);
    for (const candidate of candidates) {
      const cells = shipCells(candidate.row, candidate.col, spec.size, candidate.orientation);
      if (cells.some((cell) => occupied.has(coordKey(cell.row, cell.col)))) continue;
      for (const cell of cells) occupied.add(coordKey(cell.row, cell.col));
      result.push({
        shipId: spec.id,
        name: spec.name,
        size: spec.size,
        row: candidate.row,
        col: candidate.col,
        orientation: candidate.orientation,
        cells,
      });
      if (place(index + 1)) return true;
      result.pop();
      for (const cell of cells) occupied.delete(coordKey(cell.row, cell.col));
    }
    return false;
  };

  if (!place(0)) return [];
  return result;
}

/* ------------------------------------------------------------------ *
 * 开炮、命中、击沉与胜负
 * ------------------------------------------------------------------ */

/** 棋盘落点标记：none 未探测；hit 命中但该船未沉；sunk 已随整艘船沉没；miss 落空。 */
export type ShotMark = 'none' | 'miss' | 'hit' | 'sunk';
export type ShotsGrid = readonly ShotMark[];

export function createEmptyShots(size = BOARD_SIZE): ShotMark[] {
  return Array.from({ length: size * size }, () => 'none' as const);
}

export type ShotKind = 'invalid' | 'miss' | 'hit' | 'sunk';

export interface FireOutcome {
  kind: ShotKind;
  row: number;
  col: number;
  /** 命中 / 击沉时给出所属舰船。 */
  shipId?: string;
  shipName?: string;
  shipSize?: number;
  /** 仅击沉时给出整艘船占据的全部格子，用于多格高亮。 */
  shipCells?: Coord[];
  sunk: boolean;
  /** 这一炮是否终结对局（目标舰队全部被击沉）。 */
  gameOver: boolean;
}

export interface ShotResolution {
  outcome: FireOutcome;
  shots: ShotsGrid;
}

function shipAtCell(
  fleet: readonly ShipPlacement[],
  row: number,
  col: number,
): ShipPlacement | undefined {
  return fleet.find((ship) => ship.cells.some((cell) => cell.row === row && cell.col === col));
}

/** 一艘船的所有格子都已被命中（或已标记沉没）即视为击沉。 */
export function isShipSunk(ship: ShipPlacement, shots: ShotsGrid, size = BOARD_SIZE): boolean {
  return ship.cells.every((cell) => {
    const mark = shots[cellIndex(cell.row, cell.col, size)];
    return mark === 'hit' || mark === 'sunk';
  });
}

export function isFleetDestroyed(
  fleet: readonly ShipPlacement[],
  shots: ShotsGrid,
  size = BOARD_SIZE,
): boolean {
  return fleet.length > 0 && fleet.every((ship) => isShipSunk(ship, shots, size));
}

export function remainingShipCount(
  fleet: readonly ShipPlacement[],
  shots: ShotsGrid,
  size = BOARD_SIZE,
): number {
  return fleet.filter((ship) => !isShipSunk(ship, shots, size)).length;
}

/**
 * 纯函数：对目标舰队开一炮。不修改传入的 shots，返回新的标记与结果。
 * 已打过的格子或越界坐标视为非法（invalid），不会改变棋盘。
 */
export function resolveShot(
  fleet: readonly ShipPlacement[],
  shots: ShotsGrid,
  row: number,
  col: number,
  size = BOARD_SIZE,
): ShotResolution {
  if (!inBounds(row, col, size)) {
    return { outcome: { kind: 'invalid', row, col, sunk: false, gameOver: false }, shots };
  }
  const index = cellIndex(row, col, size);
  if (shots[index] !== 'none') {
    return { outcome: { kind: 'invalid', row, col, sunk: false, gameOver: false }, shots };
  }
  const next = [...shots];
  const target = shipAtCell(fleet, row, col);
  if (!target) {
    next[index] = 'miss';
    return { outcome: { kind: 'miss', row, col, sunk: false, gameOver: false }, shots: next };
  }
  next[index] = 'hit';
  if (!isShipSunk(target, next, size)) {
    return {
      outcome: {
        kind: 'hit',
        row,
        col,
        shipId: target.shipId,
        shipName: target.name,
        shipSize: target.size,
        sunk: false,
        gameOver: false,
      },
      shots: next,
    };
  }
  for (const cell of target.cells) next[cellIndex(cell.row, cell.col, size)] = 'sunk';
  const gameOver = isFleetDestroyed(fleet, next, size);
  return {
    outcome: {
      kind: 'sunk',
      row,
      col,
      shipId: target.shipId,
      shipName: target.name,
      shipSize: target.size,
      shipCells: target.cells.map((cell) => ({ ...cell })),
      sunk: true,
      gameOver,
    },
    shots: next,
  };
}

/* ------------------------------------------------------------------ *
 * 难度与 AI 选格
 * ------------------------------------------------------------------ */

export type DifficultyId = 'easy' | 'normal' | 'hard';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  blurb: string;
  hint: string;
}

export const DIFFICULTY_IDS: readonly DifficultyId[] = ['easy', 'normal', 'hard'];

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', blurb: '随机为主', hint: '随机炮击为主，偶尔追踪命中点' },
  { id: 'normal', label: '普通', blurb: '命中追踪', hint: '命中后优先炮击相邻格' },
  {
    id: 'hard',
    label: '困难',
    blurb: '方向 + 奇偶',
    hint: '命中后锁定方向追击，搜索时按奇偶格覆盖',
  },
];

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const found = DIFFICULTIES.find((def) => def.id === id);
  if (!found) throw new Error(`Unknown difficulty: ${String(id)}`);
  return found;
}

/** 简单 AI 命中后追一下相邻格的概率。 */
export const EASY_TRACK_CHANCE = 0.3;

const ORTHOGONAL: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

function randomOf<T>(items: readonly T[], rng: () => number): T {
  const index = Math.min(items.length - 1, Math.floor(clampUnit(rng()) * items.length));
  return items[index]!;
}

function unknownCellsOf(shots: ShotsGrid, size: number): Coord[] {
  const cells: Coord[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (shots[cellIndex(row, col, size)] === 'none') cells.push({ row, col });
    }
  }
  return cells;
}

function unresolvedHitsOf(shots: ShotsGrid, size: number): Coord[] {
  const cells: Coord[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (shots[cellIndex(row, col, size)] === 'hit') cells.push({ row, col });
    }
  }
  return cells;
}

/** 所有「未解决命中点」四周尚未打过的正交相邻格（去重，按行优先顺序）。 */
function unknownNeighborsOf(shots: ShotsGrid, hits: readonly Coord[], size: number): Coord[] {
  const seen = new Set<string>();
  const out: Coord[] = [];
  for (const hit of hits) {
    for (const [dr, dc] of ORTHOGONAL) {
      const row = hit.row + dr;
      const col = hit.col + dc;
      if (!inBounds(row, col, size)) continue;
      if (shots[cellIndex(row, col, size)] !== 'none') continue;
      const key = coordKey(row, col);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ row, col });
    }
  }
  return out;
}

/** 困难 AI：同一直线上两发未解决命中之间、且跨度不超过最长舰船的未知空格。 */
function gapCandidates(
  shots: ShotsGrid,
  hits: readonly Coord[],
  size: number,
  maxShipSize: number,
): Coord[] {
  const seen = new Set<string>();
  const out: Coord[] = [];
  const push = (row: number, col: number) => {
    const key = coordKey(row, col);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ row, col });
  };
  for (let i = 0; i < hits.length; i += 1) {
    for (let j = i + 1; j < hits.length; j += 1) {
      const a = hits[i]!;
      const b = hits[j]!;
      if (a.row === b.row) {
        const start = Math.min(a.col, b.col);
        const end = Math.max(a.col, b.col);
        if (end - start < 2 || end - start + 1 > maxShipSize) continue;
        const gaps: Coord[] = [];
        let allUnknown = true;
        for (let col = start + 1; col < end; col += 1) {
          if (shots[cellIndex(a.row, col, size)] !== 'none') {
            allUnknown = false;
            break;
          }
          gaps.push({ row: a.row, col });
        }
        if (!allUnknown) continue;
        for (const gap of gaps) push(gap.row, gap.col);
      } else if (a.col === b.col) {
        const start = Math.min(a.row, b.row);
        const end = Math.max(a.row, b.row);
        if (end - start < 2 || end - start + 1 > maxShipSize) continue;
        const gaps: Coord[] = [];
        let allUnknown = true;
        for (let row = start + 1; row < end; row += 1) {
          if (shots[cellIndex(row, a.col, size)] !== 'none') {
            allUnknown = false;
            break;
          }
          gaps.push({ row, col: a.col });
        }
        if (!allUnknown) continue;
        for (const gap of gaps) push(gap.row, gap.col);
      }
    }
  }
  return out;
}

/** 困难 AI：连续两个及以上未解决命中组成的「船段」两端的未知格。 */
function runExtensionCandidates(shots: ShotsGrid, size: number): Coord[] {
  const seen = new Set<string>();
  const out: Coord[] = [];
  const add = (row: number, col: number) => {
    if (!inBounds(row, col, size)) return;
    if (shots[cellIndex(row, col, size)] !== 'none') return;
    const key = coordKey(row, col);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ row, col });
  };
  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (shots[cellIndex(row, col, size)] !== 'hit') {
        col += 1;
        continue;
      }
      let end = col;
      while (end + 1 < size && shots[cellIndex(row, end + 1, size)] === 'hit') end += 1;
      if (end > col) {
        add(row, col - 1);
        add(row, end + 1);
      }
      col = end + 1;
    }
  }
  for (let col = 0; col < size; col += 1) {
    let row = 0;
    while (row < size) {
      if (shots[cellIndex(row, col, size)] !== 'hit') {
        row += 1;
        continue;
      }
      let end = row;
      while (end + 1 < size && shots[cellIndex(end + 1, col, size)] === 'hit') end += 1;
      if (end > row) {
        add(row - 1, col);
        add(end + 1, col);
      }
      row = end + 1;
    }
  }
  return out;
}

export interface AiChoiceOptions {
  /** AI 已打过的落点（针对玩家舰队的棋盘标记）。 */
  shots: ShotsGrid;
  difficulty: DifficultyId;
  /** 可注入随机源；同一随机源 + 同一局面 → 同一选格。 */
  rng?: () => number;
  size?: number;
}

/**
 * 纯函数：根据 AI 已掌握的落点信息选择下一炮；没有可打的格子时返回 null。
 * 永远不会选择已打过（miss / hit / sunk）的格子。
 *
 * - easy：随机为主，小概率（EASY_TRACK_CHANCE）追踪某个未解决命中点的相邻格；
 * - normal：只要有未解决命中点，就只打它们四周的未知相邻格，否则随机；
 * - hard：优先填入同线两发命中之间的空格，其次沿连续命中段两端延伸，
 *   再次打命中点四周；搜索阶段按 (行 + 列) 偶数的奇偶格覆盖。
 */
export function chooseAiShot(options: AiChoiceOptions): Coord | null {
  const size = options.size ?? BOARD_SIZE;
  const rng = options.rng ?? Math.random;
  const { shots, difficulty } = options;
  const unknown = unknownCellsOf(shots, size);
  if (unknown.length === 0) return null;
  const hits = unresolvedHitsOf(shots, size);

  if (difficulty === 'easy') {
    if (hits.length > 0 && clampUnit(rng()) < EASY_TRACK_CHANCE) {
      const neighbors = unknownNeighborsOf(shots, hits, size);
      if (neighbors.length > 0) return randomOf(neighbors, rng);
    }
    return randomOf(unknown, rng);
  }

  if (difficulty === 'normal') {
    if (hits.length > 0) {
      const neighbors = unknownNeighborsOf(shots, hits, size);
      if (neighbors.length > 0) return randomOf(neighbors, rng);
    }
    return randomOf(unknown, rng);
  }

  if (hits.length > 0) {
    const gaps = gapCandidates(shots, hits, size, MAX_SHIP_SIZE);
    if (gaps.length > 0) return randomOf(gaps, rng);
    const extensions = runExtensionCandidates(shots, size);
    if (extensions.length > 0) return randomOf(extensions, rng);
    const neighbors = unknownNeighborsOf(shots, hits, size);
    if (neighbors.length > 0) return randomOf(neighbors, rng);
  }

  const parity = unknown.filter((cell) => (cell.row + cell.col) % 2 === 0);
  if (parity.length > 0) return randomOf(parity, rng);
  return randomOf(unknown, rng);
}

/* ------------------------------------------------------------------ *
 * 对局引擎
 * ------------------------------------------------------------------ */

export interface BattleshipEngineOptions {
  difficulty?: DifficultyId;
  rng?: () => number;
}

export interface PlaceShipResult {
  ok: boolean;
  reason?: PlacementError;
}

/**
 * 一局海战棋的完整状态机（纯逻辑，无定时器）。
 * 阶段：placing（布阵）→ playing（交替开炮）→ over（结算）。
 * 开炮后由 UI 在延迟结束时调用 aiFire()，引擎自身不安排任何异步操作。
 */
export class BattleshipEngine {
  private readonly rng: () => number;
  private _difficulty: DifficultyId;
  private _phase: GamePhase = 'placing';
  private _turn: PlayerId = 'player';
  private _winner: PlayerId | null = null;
  private _playerFleet: ShipPlacement[] = [];
  private _aiFleet: ShipPlacement[] = [];
  /** 玩家打向敌方海域的落点标记（敌方棋盘）。 */
  private _playerShots: ShotMark[] = createEmptyShots();
  /** 敌方打向己方海域的落点标记（己方棋盘）。 */
  private _aiShots: ShotMark[] = createEmptyShots();
  private _round = 0;
  private _playerShotsFired = 0;
  private _aiShotsFired = 0;
  private _playerHits = 0;
  private _aiHits = 0;

  constructor(options: BattleshipEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this._difficulty = sanitizeDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
  }

  get phase(): GamePhase {
    return this._phase;
  }

  get turn(): PlayerId {
    return this._turn;
  }

  get winner(): PlayerId | null {
    return this._winner;
  }

  get difficulty(): DifficultyId {
    return this._difficulty;
  }

  /** 玩家已开炮的次数（每回合玩家开一炮，即当前回合数）。 */
  get round(): number {
    return this._round;
  }

  get playerShotsFired(): number {
    return this._playerShotsFired;
  }

  get aiShotsFired(): number {
    return this._aiShotsFired;
  }

  get playerHits(): number {
    return this._playerHits;
  }

  get aiHits(): number {
    return this._aiHits;
  }

  get playerFleet(): readonly ShipPlacement[] {
    return this._playerFleet;
  }

  get aiFleet(): readonly ShipPlacement[] {
    return this._aiFleet;
  }

  get playerShots(): ShotsGrid {
    return this._playerShots;
  }

  get aiShots(): ShotsGrid {
    return this._aiShots;
  }

  get fleetComplete(): boolean {
    return this._playerFleet.length === FLEET_SIZE;
  }

  /** 对局进行中禁止切换难度；布阵与结算阶段可以。 */
  setDifficulty(next: DifficultyId): boolean {
    if (this._phase === 'playing') return false;
    if (!isDifficultyId(next) || next === this._difficulty) return false;
    this._difficulty = next;
    return true;
  }

  placedShip(shipId: string): ShipPlacement | undefined {
    return this._playerFleet.find((ship) => ship.shipId === shipId);
  }

  shipAt(row: number, col: number): ShipPlacement | undefined {
    return this._playerFleet.find((ship) =>
      ship.cells.some((cell) => cell.row === row && cell.col === col),
    );
  }

  checkPlacement(request: PlacementRequest): PlacementCheck {
    if (this._phase !== 'placing') return { ok: false, reason: 'invalid-phase' };
    return checkShipPlacement(this._playerFleet, request, request.shipId);
  }

  placeShip(request: PlacementRequest): PlaceShipResult {
    if (this._phase !== 'placing') return { ok: false, reason: 'invalid-phase' };
    const spec = getShipSpec(request.shipId);
    if (!spec) return { ok: false, reason: 'unknown-ship' };
    const check = checkShipPlacement(this._playerFleet, request, request.shipId);
    if (!check.ok) return { ok: false, reason: check.reason };
    const placement: ShipPlacement = {
      shipId: spec.id,
      name: spec.name,
      size: spec.size,
      row: request.row,
      col: request.col,
      orientation: request.orientation,
      cells: check.cells,
    };
    const others = this._playerFleet.filter((ship) => ship.shipId !== request.shipId);
    others.push(placement);
    others.sort((a, b) => fleetIndex(a.shipId) - fleetIndex(b.shipId));
    this._playerFleet = others;
    return { ok: true };
  }

  removeShip(shipId: string): boolean {
    if (this._phase !== 'placing') return false;
    const before = this._playerFleet.length;
    this._playerFleet = this._playerFleet.filter((ship) => ship.shipId !== shipId);
    return this._playerFleet.length !== before;
  }

  randomizePlayerFleet(): readonly ShipPlacement[] {
    if (this._phase !== 'placing') return this._playerFleet;
    const fleet = randomFleet(this.rng);
    if (validateFleet(fleet).ok) this._playerFleet = fleet;
    return this._playerFleet;
  }

  clearPlayerFleet(): void {
    if (this._phase !== 'placing') return;
    this._playerFleet = [];
  }

  /** 布阵完成且合法时进入对战：随机生成敌方舰队并清空落点。 */
  startBattle(): boolean {
    if (this._phase !== 'placing') return false;
    if (!validateFleet(this._playerFleet).ok) return false;
    const aiFleet = randomFleet(this.rng);
    if (!validateFleet(aiFleet).ok) return false;
    this._aiFleet = aiFleet;
    this.resetBoards();
    this._turn = 'player';
    this._phase = 'playing';
    return true;
  }

  /** 回到布阵阶段；keepPlayerFleet 为 true 且原布阵完整合法时保留上次布阵。 */
  reset(keepPlayerFleet = false): void {
    this._phase = 'placing';
    this._turn = 'player';
    this._winner = null;
    this._aiFleet = [];
    this.resetBoards();
    if (!keepPlayerFleet || !validateFleet(this._playerFleet).ok) this._playerFleet = [];
  }

  private resetBoards(): void {
    this._playerShots = createEmptyShots();
    this._aiShots = createEmptyShots();
    this._round = 0;
    this._playerShotsFired = 0;
    this._aiShotsFired = 0;
    this._playerHits = 0;
    this._aiHits = 0;
  }

  /** 某一方尚未沉没的舰船数。 */
  remainingShips(side: PlayerId): number {
    if (side === 'player') return remainingShipCount(this._playerFleet, this._aiShots);
    return remainingShipCount(this._aiFleet, this._playerShots);
  }

  isShipSunkFor(side: PlayerId, shipId: string): boolean {
    if (side === 'player') {
      const ship = this.placedShip(shipId);
      return ship ? isShipSunk(ship, this._aiShots) : false;
    }
    const ship = this._aiFleet.find((item) => item.shipId === shipId);
    return ship ? isShipSunk(ship, this._playerShots) : false;
  }

  /** 玩家开炮；成功后轮到敌方，命中不会获得追加射击。 */
  playerFire(row: number, col: number): FireOutcome {
    const invalid: FireOutcome = { kind: 'invalid', row, col, sunk: false, gameOver: false };
    if (this._phase !== 'playing' || this._turn !== 'player') return invalid;
    const { outcome, shots } = resolveShot(this._aiFleet, this._playerShots, row, col);
    if (outcome.kind === 'invalid') return outcome;
    this._playerShots = [...shots];
    this._playerShotsFired += 1;
    this._round += 1;
    if (outcome.kind === 'hit' || outcome.kind === 'sunk') this._playerHits += 1;
    if (outcome.gameOver) {
      this._phase = 'over';
      this._winner = 'player';
      this._turn = 'player';
    } else {
      this._turn = 'ai';
    }
    return outcome;
  }

  /** 纯查询：按当前难度与随机源，AI 下一炮会打在哪里。 */
  chooseAiShot(): Coord | null {
    return chooseAiShot({
      shots: this._aiShots,
      difficulty: this._difficulty,
      rng: this.rng,
    });
  }

  /** 敌方开炮；成功后把回合交还玩家，除非己方舰队全灭。 */
  aiFire(): FireOutcome {
    if (this._phase !== 'playing' || this._turn !== 'ai') {
      return { kind: 'invalid', row: -1, col: -1, sunk: false, gameOver: false };
    }
    const target = this.chooseAiShot();
    if (!target) {
      this._turn = 'player';
      return { kind: 'invalid', row: -1, col: -1, sunk: false, gameOver: false };
    }
    const { outcome, shots } = resolveShot(
      this._playerFleet,
      this._aiShots,
      target.row,
      target.col,
    );
    if (outcome.kind === 'invalid') return outcome;
    this._aiShots = [...shots];
    this._aiShotsFired += 1;
    if (outcome.kind === 'hit' || outcome.kind === 'sunk') this._aiHits += 1;
    if (outcome.gameOver) {
      this._phase = 'over';
      this._winner = 'ai';
      this._turn = 'ai';
    } else {
      this._turn = 'player';
    }
    return outcome;
  }
}

/* ------------------------------------------------------------------ *
 * 战绩、结算与布阵偏好（清洗任意损坏输入）
 * ------------------------------------------------------------------ */

export interface DifficultyStats {
  wins: number;
  losses: number;
  currentStreak: number;
  bestStreak: number;
  /** 最快获胜所用的回合数（玩家开炮次数），尚未获胜为 null。 */
  bestRounds: number | null;
  /** 获胜时最少发炮数，尚未获胜为 null。 */
  bestShots: number | null;
}

export type BattleshipStats = Record<DifficultyId, DifficultyStats>;

export function emptyDifficultyStats(): DifficultyStats {
  return { wins: 0, losses: 0, currentStreak: 0, bestStreak: 0, bestRounds: null, bestShots: null };
}

export const EMPTY_DIFFICULTY_STATS: DifficultyStats = emptyDifficultyStats();

export function createEmptyStats(): BattleshipStats {
  return {
    easy: emptyDifficultyStats(),
    normal: emptyDifficultyStats(),
    hard: emptyDifficultyStats(),
  };
}

function readCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function readOptionalPositive(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
  return Math.floor(value);
}

export function sanitizeDifficultyStats(value: unknown): DifficultyStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyDifficultyStats();
  const record = value as Record<string, unknown>;
  const wins = readCount(record.wins);
  const losses = readCount(record.losses);
  const currentStreak = Math.min(readCount(record.currentStreak), wins);
  const bestStreak = Math.min(Math.max(readCount(record.bestStreak), currentStreak), wins);
  const bestRounds = wins > 0 ? readOptionalPositive(record.bestRounds) : null;
  const bestShots = wins > 0 ? readOptionalPositive(record.bestShots) : null;
  return { wins, losses, currentStreak, bestStreak, bestRounds, bestShots };
}

export function sanitizeStats(value: unknown): BattleshipStats {
  const result = createEmptyStats();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const id of DIFFICULTY_IDS) {
    result[id] = sanitizeDifficultyStats(record[id]);
  }
  return result;
}

export function getStatsFor(stats: BattleshipStats, difficulty: DifficultyId): DifficultyStats {
  return stats[difficulty] ?? emptyDifficultyStats();
}

export interface GameResultInput {
  won: boolean;
  rounds: number;
  shots: number;
}

export interface GameEvaluation {
  stats: DifficultyStats;
  newBestRounds: boolean;
  newBestShots: boolean;
  newBestStreak: boolean;
}

/** 把一局结果并入某难度的战绩：胜利更新连胜与最快 / 最少记录，失败清零当前连胜。 */
export function evaluateGame(
  previous: Readonly<DifficultyStats> | undefined,
  result: GameResultInput,
): GameEvaluation {
  const prev = previous ?? emptyDifficultyStats();
  if (!result.won) {
    return {
      stats: { ...prev, losses: prev.losses + 1, currentStreak: 0 },
      newBestRounds: false,
      newBestShots: false,
      newBestStreak: false,
    };
  }
  const rounds = Number.isFinite(result.rounds) ? Math.max(1, Math.floor(result.rounds)) : 1;
  const shots = Number.isFinite(result.shots) ? Math.max(1, Math.floor(result.shots)) : 1;
  const wins = prev.wins + 1;
  const currentStreak = prev.currentStreak + 1;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const newBestStreak = currentStreak > prev.bestStreak;
  const newBestRounds = prev.bestRounds === null || rounds < prev.bestRounds;
  const newBestShots = prev.bestShots === null || shots < prev.bestShots;
  const bestRounds = prev.bestRounds === null ? rounds : Math.min(prev.bestRounds, rounds);
  const bestShots = prev.bestShots === null ? shots : Math.min(prev.bestShots, shots);
  return {
    stats: {
      wins,
      losses: prev.losses,
      currentStreak,
      bestStreak,
      bestRounds,
      bestShots,
    },
    newBestRounds,
    newBestShots,
    newBestStreak,
  };
}

export interface PlacementPrefs {
  /** 上次布阵使用的朝向。 */
  orientation: Orientation;
}

export const DEFAULT_PREFS: PlacementPrefs = { orientation: 'h' };

export function sanitizePrefs(value: unknown): PlacementPrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_PREFS };
  const record = value as Record<string, unknown>;
  return {
    orientation: isOrientation(record.orientation) ? record.orientation : DEFAULT_PREFS.orientation,
  };
}
