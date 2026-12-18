// 汉诺塔（hanoi）纯规则引擎：初始局面、合法移动、撤销、最优解与提示、计时、评分与记录清洗。
// 只包含确定性纯函数与状态机，不触碰 DOM / 平台 API，可直接单测。

export type PegIndex = 0 | 1 | 2;
export type GameStatus = 'playing' | 'won';

export const PEG_COUNT = 3;
export const START_PEG: PegIndex = 0;
export const GOAL_PEG: PegIndex = 2;
export const MIN_DISCS = 3;
export const MAX_DISCS = 8;
export const DEFAULT_DISCS = 3;
export const DISC_OPTIONS: readonly number[] = [3, 4, 5, 6, 7, 8];
export const MAX_UNDO = 512;

export type TierId = 'starter' | 'standard' | 'challenge';

export interface DiscTier {
  id: TierId;
  label: string;
  discs: readonly number[];
  blurb: string;
}

export const DISC_TIERS: readonly DiscTier[] = [
  { id: 'starter', label: '入门', discs: [3, 4], blurb: '熟悉规则与递归节奏' },
  { id: 'standard', label: '标准', discs: [5, 6], blurb: '31 / 63 步的完整推演' },
  { id: 'challenge', label: '挑战', discs: [7, 8], blurb: '127 / 255 步的耐心试炼' },
];

export function isValidDiscs(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= MIN_DISCS && value <= MAX_DISCS
  );
}

export function sanitizeDiscs(value: unknown): number {
  return isValidDiscs(value) ? value : DEFAULT_DISCS;
}

export function tierForDiscs(discs: number): DiscTier {
  const safe = sanitizeDiscs(discs);
  for (const tier of DISC_TIERS) {
    if (tier.discs.includes(safe)) return tier;
  }
  return DISC_TIERS[0]!;
}

export function isPegIndex(value: unknown): value is PegIndex {
  return value === 0 || value === 1 || value === 2;
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 局面与移动规则
// ---------------------------------------------------------------------------

export interface Move {
  from: PegIndex;
  to: PegIndex;
  disc: number;
}

export type MoveRejection = 'invalid-peg' | 'same-peg' | 'empty-source' | 'larger-on-smaller';

export type MoveCheck = { ok: true; disc: number } | { ok: false; reason: MoveRejection };

/** 柱子用数组表示，索引 0 为底部、末尾为顶部；圆盘编号 1 最小，n 最大。 */
export type Pegs = number[][];

export function createInitialPegs(discs: number = DEFAULT_DISCS): Pegs {
  const n = sanitizeDiscs(discs);
  const first: number[] = [];
  for (let disc = n; disc >= 1; disc -= 1) first.push(disc);
  return [first, [], []];
}

export function clonePegs(pegs: readonly (readonly number[])[]): Pegs {
  return pegs.map((peg) => peg.slice());
}

/** 经典三柱汉诺塔的最优步数：2^n - 1。 */
export function optimalMoves(discs: number): number {
  if (typeof discs !== 'number' || !Number.isInteger(discs) || discs < 0) return 0;
  if (discs > 30) return Number.MAX_SAFE_INTEGER;
  return Math.pow(2, discs) - 1;
}

export function pegOfDisc(pegs: readonly (readonly number[])[], disc: number): PegIndex | null {
  for (let peg = 0; peg < PEG_COUNT; peg += 1) {
    const stack = pegs[peg];
    if (stack && stack.includes(disc)) return peg as PegIndex;
  }
  return null;
}

/** 判断从 from 柱顶移到 to 柱顶是否合法，不修改输入。 */
export function canMove(pegs: readonly (readonly number[])[], from: number, to: number): MoveCheck {
  if (!isPegIndex(from) || !isPegIndex(to)) return { ok: false, reason: 'invalid-peg' };
  if (from === to) return { ok: false, reason: 'same-peg' };
  const source = pegs[from];
  const target = pegs[to];
  if (!source || source.length === 0) return { ok: false, reason: 'empty-source' };
  const disc = source[source.length - 1]!;
  const targetTop = target && target.length > 0 ? target[target.length - 1] : undefined;
  if (targetTop !== undefined && targetTop < disc)
    return { ok: false, reason: 'larger-on-smaller' };
  return { ok: true, disc };
}

/** 返回执行移动后的新柱子数组（纯函数）；非法移动会抛错。 */
export function applyMove(pegs: readonly (readonly number[])[], from: number, to: number): Pegs {
  const check = canMove(pegs, from, to);
  if (!check.ok) throw new Error(`Illegal move: ${check.reason}`);
  const next = clonePegs(pegs);
  const disc = next[from as PegIndex]!.pop()!;
  next[to as PegIndex]!.push(disc);
  return next;
}

/** 所有圆盘都按合法顺序叠在终点柱（默认最右柱）上即过关。 */
export function isSolved(pegs: readonly (readonly number[])[], discs: number): boolean {
  if (!isValidDiscs(discs)) return false;
  if (!Array.isArray(pegs) || pegs.length !== PEG_COUNT) return false;
  const start = pegs[START_PEG];
  const middle = pegs[1];
  const goal = pegs[GOAL_PEG];
  if (!start || !middle || !goal) return false;
  if (start.length !== 0 || middle.length !== 0 || goal.length !== discs) return false;
  for (let index = 0; index < goal.length - 1; index += 1) {
    if (!(goal[index]! > goal[index + 1]!)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 最优解与提示
// ---------------------------------------------------------------------------

/** 从初始局面把 n 个圆盘从 from 移到 to 的完整最优移动序列（长度 2^n - 1）。 */
export function optimalSolution(
  discs: number,
  from: PegIndex = START_PEG,
  to: PegIndex = GOAL_PEG,
): Move[] {
  if (!isValidDiscs(discs)) return [];
  const moves: Move[] = [];
  const aux = (3 - from - to) as PegIndex;
  const build = (count: number, a: PegIndex, b: PegIndex, c: PegIndex) => {
    if (count <= 0) return;
    build(count - 1, a, c, b);
    moves.push({ from: a, to: b, disc: count });
    build(count - 1, c, b, a);
  };
  build(discs, from, to, aux);
  return moves;
}

/**
 * 任意合法局面下，朝目标柱（默认最右柱）前进的最优下一步。
 * 从初始局面出发，连续执行返回值恰好走完 2^n - 1 步的最优解；
 * 从任意局面出发，连续执行也能以最短剩余步数到达终点。
 */
export function optimalNextMove(
  pegs: readonly (readonly number[])[],
  discs: number,
  target: PegIndex = GOAL_PEG,
): Move | null {
  if (!isValidDiscs(discs) || !isPegIndex(target)) return null;
  if (!Array.isArray(pegs) || pegs.length !== PEG_COUNT) return null;

  const solve = (count: number, goal: PegIndex): Move | null => {
    if (count <= 0) return null;
    const current = pegOfDisc(pegs, count);
    if (current === null) return null;
    if (current === goal) return solve(count - 1, goal);
    const aux = (3 - current - goal) as PegIndex;
    let allOnAux = true;
    for (let disc = 1; disc < count; disc += 1) {
      if (pegOfDisc(pegs, disc) !== aux) {
        allOnAux = false;
        break;
      }
    }
    if (allOnAux) return { from: current, to: goal, disc: count };
    return solve(count - 1, aux);
  };

  return solve(discs, target);
}

/** 当前局面到终点柱的最短剩余步数（用于状态栏提示）。 */
export function optimalRemainingMoves(
  pegs: readonly (readonly number[])[],
  discs: number,
  target: PegIndex = GOAL_PEG,
): number {
  if (!isValidDiscs(discs) || !isPegIndex(target)) return 0;
  if (!Array.isArray(pegs) || pegs.length !== PEG_COUNT) return 0;

  const distance = (count: number, goal: PegIndex): number => {
    if (count <= 0) return 0;
    const current = pegOfDisc(pegs, count);
    if (current === null) return 0;
    if (current === goal) return distance(count - 1, goal);
    const aux = (3 - current - goal) as PegIndex;
    return distance(count - 1, aux) + 1 + optimalMoves(count - 1);
  };

  return distance(discs, target);
}

// ---------------------------------------------------------------------------
// 评分与记录
// ---------------------------------------------------------------------------

export type Stars = 1 | 2 | 3;

/**
 * 步数评分：恰好最优 3 星；不超过最优步数 1.25 倍（向上取整）2 星；其余 1 星。
 * 例：3 盘最优 7 步 → 7 步 3 星，8–9 步 2 星，10 步起 1 星。
 */
export function rateRun(discs: number, moves: number): Stars {
  const optimal = optimalMoves(discs);
  const safeMoves = Number.isFinite(moves)
    ? Math.max(0, Math.floor(moves))
    : Number.POSITIVE_INFINITY;
  if (safeMoves <= optimal) return 3;
  if (safeMoves <= Math.ceil(optimal * 1.25)) return 2;
  return 1;
}

export interface DiscRecord {
  bestMoves: number;
  bestTimeMs: number;
}

export type BestRecords = Partial<Record<number, DiscRecord>>;

const MAX_STORED_MOVES = 10_000_000;
const MAX_STORED_TIME_MS = 1_000_000_000;

/** 清洗持久化的各盘数最佳记录：丢弃非法盘数、低于最优的步数与非数值。 */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: BestRecords = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const discs of DISC_OPTIONS) {
    const raw = record[String(discs)];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const moves = item.bestMoves;
    const time = item.bestTimeMs;
    const optimal = optimalMoves(discs);
    if (
      typeof moves !== 'number' ||
      !Number.isInteger(moves) ||
      moves < optimal ||
      moves > MAX_STORED_MOVES
    ) {
      continue;
    }
    if (
      typeof time !== 'number' ||
      !Number.isFinite(time) ||
      time < 0 ||
      time > MAX_STORED_TIME_MS
    ) {
      continue;
    }
    result[discs] = { bestMoves: moves, bestTimeMs: Math.floor(time) };
  }
  return result;
}

export interface RecordEvaluation {
  records: BestRecords;
  record: DiscRecord;
  newMoves: boolean;
  newTime: boolean;
  isNew: boolean;
  previous: DiscRecord | null;
}

/** 比较一次通关与历史最佳：最少步数、最快用时分别刷新并合并保存。 */
export function evaluateRecord(
  previous: BestRecords,
  discs: number,
  moves: number,
  timeMs: number,
): RecordEvaluation {
  const safeDiscs = sanitizeDiscs(discs);
  const optimal = optimalMoves(safeDiscs);
  const safeMoves = Math.max(optimal, Math.floor(Number.isFinite(moves) ? moves : optimal));
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const clean = sanitizeBestRecords(previous);
  const prev = clean[safeDiscs] ?? null;
  const newMoves = prev === null || safeMoves < prev.bestMoves;
  const newTime = prev === null || safeTime < prev.bestTimeMs;
  const record: DiscRecord = {
    bestMoves: prev === null ? safeMoves : Math.min(prev.bestMoves, safeMoves),
    bestTimeMs: prev === null ? safeTime : Math.min(prev.bestTimeMs, safeTime),
  };
  return {
    records: { ...clean, [safeDiscs]: record },
    record,
    newMoves,
    newTime,
    isNew: newMoves || newTime,
    previous: prev,
  };
}

/** 清洗已通关盘数列表：仅保留 3–8 的整数，去重并升序。 */
export function sanitizeCleared(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const set = new Set<number>();
  for (const item of value) {
    if (isValidDiscs(item)) set.add(item);
  }
  return [...set].sort((a, b) => a - b);
}

export function addCleared(cleared: readonly number[], discs: number): number[] {
  if (!isValidDiscs(discs)) return sanitizeCleared(cleared);
  return sanitizeCleared([...cleared, discs]);
}

// ---------------------------------------------------------------------------
// 设置
// ---------------------------------------------------------------------------

export interface HanoiSettings {
  showNumbers: boolean;
  highlightLegal: boolean;
}

export const DEFAULT_SETTINGS: HanoiSettings = {
  showNumbers: true,
  highlightLegal: true,
};

export function sanitizeSettings(value: unknown): HanoiSettings {
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    showNumbers:
      typeof record.showNumbers === 'boolean' ? record.showNumbers : DEFAULT_SETTINGS.showNumbers,
    highlightLegal:
      typeof record.highlightLegal === 'boolean'
        ? record.highlightLegal
        : DEFAULT_SETTINGS.highlightLegal,
  };
}

// ---------------------------------------------------------------------------
// 状态机
// ---------------------------------------------------------------------------

interface UndoEntry {
  pegs: Pegs;
  moves: number;
  hintsUsed: number;
}

export type TapOutcome =
  | { kind: 'ignored' }
  | { kind: 'selected'; peg: PegIndex; disc: number }
  | { kind: 'deselected'; peg: PegIndex }
  | { kind: 'empty'; peg: PegIndex }
  | { kind: 'moved'; from: PegIndex; to: PegIndex; disc: number; won: boolean }
  | { kind: 'illegal'; from: PegIndex; to: PegIndex; reason: MoveRejection };

export type MoveOutcome =
  | { kind: 'ignored' }
  | { kind: 'moved'; from: PegIndex; to: PegIndex; disc: number; won: boolean }
  | { kind: 'illegal'; from: PegIndex; to: PegIndex; reason: MoveRejection };

/**
 * 汉诺塔单局状态机：柱子选择、移动、撤销、提示计数、首次移动起表与暂停冻结。
 * 所有会改变局面的入口都返回明确结果，非法操作不改变状态。
 */
export class HanoiEngine {
  readonly discs: number;
  pegs: Pegs;
  moves = 0;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  selected: PegIndex | null = null;

  private undoStack: UndoEntry[] = [];
  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private hasStarted = false;
  private pausedFlag = false;

  constructor(discs: number = DEFAULT_DISCS) {
    this.discs = sanitizeDiscs(discs);
    this.pegs = createInitialPegs(this.discs);
  }

  get optimal(): number {
    return optimalMoves(this.discs);
  }

  get canUndo(): boolean {
    return this.status === 'playing' && this.undoStack.length > 0;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get started(): boolean {
    return this.hasStarted;
  }

  reset(): void {
    this.pegs = createInitialPegs(this.discs);
    this.moves = 0;
    this.hintsUsed = 0;
    this.status = 'playing';
    this.selected = null;
    this.undoStack = [];
    this.accumulatedMs = 0;
    this.runningSince = null;
    this.hasStarted = false;
  }

  elapsed(now: number): number {
    const safeNow = Number.isFinite(now) ? now : 0;
    let ms = this.accumulatedMs;
    if (this.runningSince !== null) ms += Math.max(0, safeNow - this.runningSince);
    return Math.max(0, Math.floor(ms));
  }

  pause(now: number): void {
    if (this.pausedFlag) return;
    if (this.runningSince !== null) {
      const safeNow = Number.isFinite(now) ? now : 0;
      this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
      this.runningSince = null;
    }
    this.pausedFlag = true;
  }

  resume(now: number): void {
    if (!this.pausedFlag) return;
    this.pausedFlag = false;
    if (this.status === 'playing' && this.hasStarted && this.runningSince === null) {
      this.runningSince = Number.isFinite(now) ? now : 0;
    }
  }

  deselect(): boolean {
    if (this.selected === null) return false;
    this.selected = null;
    return true;
  }

  /** 点击/轻点某根柱子：选中、取消选中或移动已选柱子的顶盘。 */
  tapPeg(peg: number, now: number): TapOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!isPegIndex(peg)) return { kind: 'ignored' };
    if (this.selected === null) {
      const source = this.pegs[peg]!;
      if (source.length === 0) return { kind: 'empty', peg };
      this.selected = peg;
      return { kind: 'selected', peg, disc: source[source.length - 1]! };
    }
    if (this.selected === peg) {
      this.selected = null;
      return { kind: 'deselected', peg };
    }
    const from = this.selected;
    return this.move(from, peg, now);
  }

  /** 直接移动 from 柱顶盘到 to 柱（键盘、提示与演示使用）。 */
  move(from: number, to: number, now: number): MoveOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!isPegIndex(from) || !isPegIndex(to)) return { kind: 'ignored' };
    const check = canMove(this.pegs, from, to);
    if (!check.ok) return { kind: 'illegal', from, to, reason: check.reason };

    this.undoStack.push({
      pegs: clonePegs(this.pegs),
      moves: this.moves,
      hintsUsed: this.hintsUsed,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();

    const disc = this.pegs[from]!.pop()!;
    this.pegs[to]!.push(disc);
    this.moves += 1;
    this.selected = null;

    const safeNow = Number.isFinite(now) ? now : 0;
    if (!this.hasStarted) {
      this.hasStarted = true;
      this.accumulatedMs = 0;
      this.runningSince = safeNow;
    } else if (this.runningSince === null) {
      this.runningSince = safeNow;
    }

    let won = false;
    if (isSolved(this.pegs, this.discs)) {
      won = true;
      if (this.runningSince !== null) {
        this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
        this.runningSince = null;
      }
      this.status = 'won';
      this.selected = null;
    }

    return { kind: 'moved', from, to, disc, won };
  }

  undo(): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.pegs = entry.pegs;
    this.moves = entry.moves;
    this.hintsUsed = entry.hintsUsed;
    this.selected = null;
    return true;
  }

  /** 返回朝终点的最优下一步并累计提示次数；非进行中返回 null。 */
  hint(): Move | null {
    if (this.status !== 'playing' || this.pausedFlag) return null;
    const move = optimalNextMove(this.pegs, this.discs, GOAL_PEG);
    if (!move) return null;
    this.hintsUsed += 1;
    return move;
  }

  remainingOptimal(): number {
    return optimalRemainingMoves(this.pegs, this.discs, GOAL_PEG);
  }
}
