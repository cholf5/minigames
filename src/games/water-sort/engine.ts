/**
 * 彩液分类（Water Sort）的纯规则引擎。
 *
 * 这里只允许纯 TypeScript：不访问 DOM、不播放音效、不读写存储。
 * 试管用「底部 → 顶部」的颜色索引数组表示，空试管就是空数组。
 */

/** 每支试管的容量（层数）。 */
export const TUBE_CAPACITY = 4;
/** 内置关卡数量。 */
export const LEVEL_COUNT = 30;
/** 关卡中出现的最多颜色数。 */
export const MAX_COLOR_COUNT = 10;
/** 关卡中出现的最少颜色数。 */
export const MIN_COLOR_COUNT = 3;

export type Tube = number[];

export interface Move {
  from: number;
  to: number;
}

export interface PourPlan extends Move {
  color: number;
  amount: number;
}

export type PourFailure =
  'invalid-tube' | 'same-tube' | 'empty-source' | 'full-target' | 'color-mismatch' | 'finished';

export type PourCheck = { ok: true; plan: PourPlan } | { ok: false; reason: PourFailure };

export interface LevelDefinition {
  level: number;
  colors: number;
  emptyTubes: number;
  capacity: number;
  /** 生成关卡时希望达到的最少步数，用于控制难度曲线。 */
  minMoves: number;
}

export interface WaterSortProgress {
  /** 已通关的最高关卡（连续推进）。 */
  cleared: number;
  /** 上次游玩的关卡，刷新后从这里继续。 */
  currentLevel: number;
}

export interface WaterSortSnapshot {
  level: number;
  colors: number;
  capacity: number;
  tubes: Tube[];
  initialTubes: Tube[];
  moves: number;
  won: boolean;
  canUndo: boolean;
  complete: boolean[];
}

export interface PourResult {
  kind: 'poured';
  from: number;
  to: number;
  color: number;
  amount: number;
  completed: number[];
  won: boolean;
  moves: number;
}

export type PourOutcome = PourResult | { kind: 'invalid'; reason: PourFailure };

interface LevelTuning {
  colors: number;
  emptyTubes: number;
}

/** 难度表：颜色数逐步增加，中途穿插空管更多的「休息关」。 */
const LEVEL_TABLE: readonly LevelTuning[] = [
  { colors: 3, emptyTubes: 2 },
  { colors: 3, emptyTubes: 2 },
  { colors: 4, emptyTubes: 2 },
  { colors: 4, emptyTubes: 2 },
  { colors: 4, emptyTubes: 3 },
  { colors: 5, emptyTubes: 2 },
  { colors: 5, emptyTubes: 2 },
  { colors: 5, emptyTubes: 2 },
  { colors: 6, emptyTubes: 2 },
  { colors: 6, emptyTubes: 2 },
  { colors: 6, emptyTubes: 2 },
  { colors: 6, emptyTubes: 3 },
  { colors: 7, emptyTubes: 2 },
  { colors: 7, emptyTubes: 2 },
  { colors: 7, emptyTubes: 2 },
  { colors: 7, emptyTubes: 3 },
  { colors: 8, emptyTubes: 2 },
  { colors: 8, emptyTubes: 2 },
  { colors: 8, emptyTubes: 2 },
  { colors: 8, emptyTubes: 3 },
  { colors: 9, emptyTubes: 2 },
  { colors: 9, emptyTubes: 2 },
  { colors: 9, emptyTubes: 2 },
  { colors: 9, emptyTubes: 2 },
  { colors: 9, emptyTubes: 3 },
  { colors: 10, emptyTubes: 2 },
  { colors: 10, emptyTubes: 2 },
  { colors: 10, emptyTubes: 2 },
  { colors: 10, emptyTubes: 2 },
  { colors: 10, emptyTubes: 2 },
];

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.min(LEVEL_COUNT, Math.max(1, Math.floor(level)));
}

/** 返回某一关的配置；非法关卡号会被夹到 1..LEVEL_COUNT。 */
export function getLevelDefinition(level: number): LevelDefinition {
  const clamped = clampLevel(level);
  const tuning = LEVEL_TABLE[clamped - 1]!;
  return {
    level: clamped,
    colors: tuning.colors,
    emptyTubes: tuning.emptyTubes,
    capacity: TUBE_CAPACITY,
    minMoves: Math.max(6, Math.round(tuning.colors * 2.2 + clamped * 0.35)),
  };
}

/** 该关是否已经解锁：只能玩已通关关卡和下一关。 */
export function isLevelUnlocked(level: number, progress: WaterSortProgress): boolean {
  return clampLevel(level) <= Math.min(LEVEL_COUNT, progress.cleared + 1);
}

/** 清洗持久化进度：忽略损坏数据，并把关卡夹到合法范围。 */
export function sanitizeProgress(raw: unknown, levelCount = LEVEL_COUNT): WaterSortProgress {
  const max = Math.min(LEVEL_COUNT, Math.max(1, Math.floor(levelCount)));
  const fallback: WaterSortProgress = { cleared: 0, currentLevel: 1 };
  if (!raw || typeof raw !== 'object') return fallback;
  const record = raw as Record<string, unknown>;
  const clearedRaw = record.cleared;
  const cleared =
    typeof clearedRaw === 'number' && Number.isFinite(clearedRaw)
      ? Math.min(max, Math.max(0, Math.floor(clearedRaw)))
      : 0;
  const unlocked = Math.min(max, cleared + 1);
  const levelRaw = record.currentLevel ?? record.level;
  const currentLevel =
    typeof levelRaw === 'number' && Number.isFinite(levelRaw)
      ? Math.min(unlocked, Math.max(1, Math.floor(levelRaw)))
      : unlocked;
  return { cleared, currentLevel };
}

/** 通关后推进进度：记录最高通关数，并把下次进入的关卡指向下一关。 */
export function advanceProgress(
  progress: WaterSortProgress,
  level: number,
  levelCount = LEVEL_COUNT,
): WaterSortProgress {
  const max = Math.min(LEVEL_COUNT, Math.max(1, Math.floor(levelCount)));
  const cleared = Math.min(max, Math.max(progress.cleared, clampLevel(level)));
  return {
    cleared,
    currentLevel: cleared >= max ? max : Math.min(max, cleared + 1),
  };
}

export function topColor(tube: readonly number[]): number | null {
  return tube.length > 0 ? tube[tube.length - 1]! : null;
}

/** 顶部连续同色液体的层数。 */
export function topRunLength(tube: readonly number[]): number {
  if (tube.length === 0) return 0;
  const color = tube[tube.length - 1]!;
  let run = 1;
  for (let index = tube.length - 2; index >= 0; index -= 1) {
    if (tube[index] !== color) break;
    run += 1;
  }
  return run;
}

export function isUniformTube(tube: readonly number[]): boolean {
  return tube.every((color) => color === tube[0]);
}

/** 一支试管是否已经完成：为空，或装满且全是同色。 */
export function isCompleteTube(tube: readonly number[], capacity: number): boolean {
  return tube.length === 0 || (tube.length === capacity && isUniformTube(tube));
}

export function isSolvedTubes(tubes: readonly (readonly number[])[], capacity: number): boolean {
  return tubes.every((tube) => isCompleteTube(tube, capacity));
}

/** 判断一次倒液是否合法，并计算实际倒出的层数。 */
export function canPour(
  tubes: readonly (readonly number[])[],
  capacity: number,
  from: number,
  to: number,
): PourCheck {
  const source = tubes[from];
  const target = tubes[to];
  if (!source || !target) return { ok: false, reason: 'invalid-tube' };
  if (from === to) return { ok: false, reason: 'same-tube' };
  if (source.length === 0) return { ok: false, reason: 'empty-source' };
  if (target.length >= capacity) return { ok: false, reason: 'full-target' };
  const color = topColor(source)!;
  if (target.length > 0 && topColor(target) !== color) {
    return { ok: false, reason: 'color-mismatch' };
  }
  const amount = Math.min(topRunLength(source), capacity - target.length);
  return { ok: true, plan: { from, to, color, amount } };
}

/** 返回倒液后的新试管数组，不修改入参。 */
export function pourTubes(tubes: readonly (readonly number[])[], plan: PourPlan): Tube[] {
  return tubes.map((tube, index) => {
    if (index === plan.from) return tube.slice(0, tube.length - plan.amount);
    if (index === plan.to) return [...tube, ...Array<number>(plan.amount).fill(plan.color)];
    return tube.slice();
  });
}

/** 找出倒液后新完成（装满且同色）的试管；倒空试管不算「完成一管」。 */
export function newlyCompleteTubes(
  before: readonly (readonly number[])[],
  after: readonly (readonly number[])[],
  capacity: number,
): number[] {
  const completed: number[] = [];
  after.forEach((tube, index) => {
    if (
      tube.length > 0 &&
      isCompleteTube(tube, capacity) &&
      !isCompleteTube(before[index] ?? [], capacity)
    ) {
      completed.push(index);
    }
  });
  return completed;
}

export interface SolveOptions {
  /** 搜索节点上限，避免在复杂局面上卡死。 */
  maxNodes?: number;
  /** 搜索深度上限。 */
  maxDepth?: number;
}

export interface SolveResult {
  solved: boolean;
  moves: Move[];
  nodes: number;
  /** 是否因为节点 / 深度上限而提前停止。 */
  limited: boolean;
}

function moveScore(
  tubes: readonly (readonly number[])[],
  capacity: number,
  plan: PourPlan,
): number {
  const source = tubes[plan.from]!;
  const target = tubes[plan.to]!;
  const targetSize = target.length + plan.amount;
  let score = plan.amount * 3;
  if (targetSize === capacity && target.every((color) => color === plan.color)) score += 1000;
  if (target.length > 0) score += 100;
  if (plan.amount === source.length) score += 60;
  if (target.length === 0) score -= 40;
  return score;
}

/**
 * 枚举所有值得尝试的倒液：跳过已完成试管、整管同色倒进空管等无意义操作，
 * 空管目标只保留一次，并按「能完成一管 > 同色合并 > 倒出更多层」排序。
 */
export function rankedMoves(tubes: readonly (readonly number[])[], capacity: number): PourPlan[] {
  const plans: PourPlan[] = [];
  for (let from = 0; from < tubes.length; from += 1) {
    const source = tubes[from]!;
    if (source.length === 0 || isCompleteTube(source, capacity)) continue;
    const sourceUniform = isUniformTube(source);
    let emptyTargetUsed = false;
    for (let to = 0; to < tubes.length; to += 1) {
      if (to === from) continue;
      const target = tubes[to]!;
      if (target.length >= capacity) continue;
      const check = canPour(tubes, capacity, from, to);
      if (!check.ok) continue;
      if (target.length === 0) {
        if (emptyTargetUsed) continue;
        emptyTargetUsed = true;
        // 把整管同色液体搬到另一支空管只是换个位置，不会带来进展。
        if (sourceUniform) continue;
      }
      plans.push(check.plan);
    }
  }
  plans.sort((left, right) => moveScore(tubes, capacity, right) - moveScore(tubes, capacity, left));
  return plans;
}

/**
 * 用深度优先搜索求解一个局面。
 * 访问过的局面会把试管顺序规范化后再比较，因此等价局面只搜索一次。
 */
export function solveTubes(
  input: readonly (readonly number[])[],
  capacity: number,
  options: SolveOptions = {},
): SolveResult {
  const maxNodes = options.maxNodes ?? 120_000;
  const maxDepth = options.maxDepth ?? 240;
  const tubes: Tube[] = input.map((tube) => tube.slice());
  if (isSolvedTubes(tubes, capacity)) {
    return { solved: true, moves: [], nodes: 0, limited: false };
  }
  const visited = new Set<string>();
  const path: Move[] = [];
  let nodes = 0;
  let limited = false;

  const stateKey = () =>
    tubes
      .map((tube) => tube.join(','))
      .sort()
      .join('|');

  const search = (depth: number): boolean => {
    if (isSolvedTubes(tubes, capacity)) return true;
    if (nodes >= maxNodes || depth >= maxDepth) {
      limited = true;
      return false;
    }
    const key = stateKey();
    if (visited.has(key)) return false;
    visited.add(key);
    nodes += 1;

    for (const plan of rankedMoves(tubes, capacity)) {
      const source = tubes[plan.from]!;
      const removed = source.splice(source.length - plan.amount, plan.amount);
      tubes[plan.to]!.push(...removed);
      path.push({ from: plan.from, to: plan.to });
      if (search(depth + 1)) return true;
      path.pop();
      const target = tubes[plan.to]!;
      target.splice(target.length - plan.amount, plan.amount);
      source.push(...removed);
    }
    return false;
  };

  const solved = search(0);
  return { solved, moves: solved ? path.map((move) => ({ ...move })) : [], nodes, limited };
}

/**
 * 提示：优先用求解器找出解法路径上的第一步；若当前局面已陷入死局或在
 * 搜索预算内无解，则退回到启发式的最佳合法操作。没有「有用」的合法操作时返回 null。
 */
export function findHint(
  tubes: readonly (readonly number[])[],
  capacity: number,
  options: SolveOptions = {},
): PourPlan | null {
  if (isSolvedTubes(tubes, capacity)) return null;
  const result = solveTubes(tubes, capacity, { maxNodes: 45_000, ...options });
  if (result.solved && result.moves.length > 0) {
    const first = result.moves[0]!;
    const check = canPour(tubes, capacity, first.from, first.to);
    if (check.ok) return check.plan;
  }
  return rankedMoves(tubes, capacity)[0] ?? null;
}

/** mulberry32 随机源，保证同一 seed 永远生成同一关卡。 */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** 每一关的默认随机种子，同一关每次打开都得到同一个局面。 */
export function levelSeed(level: number): number {
  return (Math.imul(clampLevel(level) + 17, 2_654_435_761) ^ 0x9e3779b9) >>> 0;
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.min(index, Math.max(0, Math.floor(rng() * (index + 1))));
    const current = items[index]!;
    items[index] = items[swapIndex]!;
    items[swapIndex] = current;
  }
}

/** 随机打散颜色：colors 支装满的试管 + emptyTubes 支空管。 */
function randomScramble(
  colors: number,
  emptyTubes: number,
  capacity: number,
  rng: () => number,
): Tube[] {
  const units: number[] = [];
  for (let color = 0; color < colors; color += 1) {
    for (let count = 0; count < capacity; count += 1) units.push(color);
  }
  shuffleInPlace(units, rng);
  const tubes: Tube[] = [];
  for (let index = 0; index < colors; index += 1) {
    tubes.push(units.slice(index * capacity, (index + 1) * capacity));
  }
  for (let index = 0; index < emptyTubes; index += 1) tubes.push([]);
  shuffleInPlace(tubes, rng);
  return tubes;
}

/** 打散后的局面是否足够「乱」：没有现成的完成管，每支满管至少两种颜色。 */
function isScrambledEnough(tubes: readonly (readonly number[])[], capacity: number): boolean {
  return tubes.every(
    (tube) => tube.length < capacity || (tube.length === capacity && !isUniformTube(tube)),
  );
}

export type LevelGenerator = 'solver' | 'reverse';

export interface GeneratedLevel {
  level: number;
  capacity: number;
  tubes: Tube[];
  /** 一条经过验证的解法（求解器结果或逆向生成的逆序操作）。 */
  solution: Move[];
  generator: LevelGenerator;
}

export interface GenerateOptions {
  seed?: number;
  rng?: () => number;
  /** 随机打散并求解的尝试次数。 */
  attempts?: number;
}

/** 逆向生成兜底：从完成态出发执行随机「反向倒液」，得到的局面一定可解。 */
function reverseGenerate(
  definition: LevelDefinition,
  rng: () => number,
): { tubes: Tube[]; solution: Move[] } {
  const tubes: Tube[] = [];
  for (let color = 0; color < definition.colors; color += 1) {
    tubes.push(Array<number>(definition.capacity).fill(color));
  }
  for (let index = 0; index < definition.emptyTubes; index += 1) tubes.push([]);

  const reverseMoves: PourPlan[] = [];
  const steps = Math.max(24, definition.minMoves * 2);
  for (let step = 0; step < steps; step += 1) {
    const candidates: Array<{ from: number; to: number; max: number; color: number }> = [];
    for (let from = 0; from < tubes.length; from += 1) {
      const source = tubes[from]!;
      if (source.length === 0) continue;
      const color = topColor(source)!;
      const run = topRunLength(source);
      for (let to = 0; to < tubes.length; to += 1) {
        if (to === from) continue;
        const target = tubes[to]!;
        const free = definition.capacity - target.length;
        if (free <= 0) continue;
        const last = reverseMoves[reverseMoves.length - 1];
        // 不要立刻撤销上一步反向操作。
        if (last && last.from === to && last.to === from) continue;
        candidates.push({ from, to, max: Math.min(run, free), color });
      }
    }
    if (candidates.length === 0) break;
    const nonEmpty = candidates.filter((candidate) => tubes[candidate.to]!.length > 0);
    const pool = nonEmpty.length > 0 ? nonEmpty : candidates;
    const picked = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]!;
    const amount = 1 + Math.min(picked.max - 1, Math.floor(rng() * picked.max));
    const source = tubes[picked.from]!;
    const removed = source.splice(source.length - amount, amount);
    tubes[picked.to]!.push(...removed);
    reverseMoves.push({
      from: picked.from,
      to: picked.to,
      color: picked.color,
      amount,
    });
  }

  const solution: Move[] = reverseMoves
    .slice()
    .reverse()
    .map((move) => ({ from: move.to, to: move.from }));
  return { tubes: tubes.map((tube) => tube.slice()), solution };
}

/**
 * 生成一个保证可解的关卡。
 *
 * 主策略：随机打散 → 用求解器验证；只有真正找到解法的局面才会被采用。
 * 兜底策略：从完成态逆向随机倒液，得到天然可解的局面。
 */
export function generateLevel(level: number, options: GenerateOptions = {}): GeneratedLevel {
  const definition = getLevelDefinition(level);
  const rng = options.rng ?? createRng(options.seed ?? levelSeed(definition.level));
  const attempts = Math.max(1, Math.floor(options.attempts ?? 36));
  let fallback: { tubes: Tube[]; solution: Move[]; quality: number } | null = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const tubes = randomScramble(
      definition.colors,
      definition.emptyTubes,
      definition.capacity,
      rng,
    );
    if (!isScrambledEnough(tubes, definition.capacity)) continue;
    const result = solveTubes(tubes, definition.capacity, { maxNodes: 90_000 });
    if (!result.solved) continue;
    const quality = result.moves.length;
    if (quality >= definition.minMoves) {
      return {
        level: definition.level,
        capacity: definition.capacity,
        tubes,
        solution: result.moves,
        generator: 'solver',
      };
    }
    if (!fallback || quality > fallback.quality) {
      fallback = { tubes, solution: result.moves, quality };
    }
  }

  if (fallback) {
    return {
      level: definition.level,
      capacity: definition.capacity,
      tubes: fallback.tubes,
      solution: fallback.solution,
      generator: 'solver',
    };
  }

  const reverse = reverseGenerate(definition, rng);
  return {
    level: definition.level,
    capacity: definition.capacity,
    tubes: reverse.tubes,
    solution: reverse.solution,
    generator: 'reverse',
  };
}

interface UndoFrame {
  tubes: Tube[];
  moves: number;
}

export interface WaterSortEngineOptions {
  /** 随机种子，默认由关卡号推导；测试可注入固定值。 */
  seed?: number;
  /** 直接指定随机源，优先于 seed。 */
  rng?: () => number;
  /** 跳过求解验证，直接使用指定局面（测试用）。 */
  tubes?: readonly (readonly number[])[];
  capacity?: number;
}

/**
 * 一局彩液分类的状态机。
 *
 * 规则：
 * - 只能从试管顶部连续同色的那一段倒出；目标必须为空或顶部同色，且未装满。
 * - 倒出的层数取「源试管顶部连续同色层数」和「目标剩余空间」的较小值。
 * - 每支试管为空，或装满且全同色时，关卡完成。
 * - 支持多步撤销与原地重来。
 */
export class WaterSortEngine {
  readonly definition: LevelDefinition;
  readonly capacity: number;
  readonly initialTubes: Tube[];
  tubes: Tube[];
  moves = 0;
  won = false;
  private readonly undoStack: UndoFrame[] = [];

  constructor(level = 1, options: WaterSortEngineOptions = {}) {
    this.definition = getLevelDefinition(level);
    const generated = options.tubes
      ? null
      : generateLevel(this.definition.level, {
          ...(options.seed !== undefined ? { seed: options.seed } : {}),
          ...(options.rng ? { rng: options.rng } : {}),
        });
    this.capacity = options.capacity ?? generated?.capacity ?? this.definition.capacity;
    this.tubes = options.tubes
      ? options.tubes.map((tube) => tube.slice())
      : generated!.tubes.map((tube) => tube.slice());
    this.initialTubes = this.tubes.map((tube) => tube.slice());
    this.won = isSolvedTubes(this.tubes, this.capacity);
  }

  get level(): number {
    return this.definition.level;
  }

  canPour(from: number, to: number): PourCheck {
    if (this.won) return { ok: false, reason: 'finished' };
    return canPour(this.tubes, this.capacity, from, to);
  }

  pour(from: number, to: number): PourOutcome {
    const check = this.canPour(from, to);
    if (!check.ok) return { kind: 'invalid', reason: check.reason };
    const before = this.tubes.map((tube) => tube.slice());
    const after = pourTubes(this.tubes, check.plan);
    const completed = newlyCompleteTubes(before, after, this.capacity);
    this.undoStack.push({ tubes: before, moves: this.moves });
    this.tubes = after;
    this.moves += 1;
    this.won = isSolvedTubes(this.tubes, this.capacity);
    return {
      kind: 'poured',
      from: check.plan.from,
      to: check.plan.to,
      color: check.plan.color,
      amount: check.plan.amount,
      completed,
      won: this.won,
      moves: this.moves,
    };
  }

  undo(): boolean {
    const frame = this.undoStack.pop();
    if (!frame) return false;
    this.tubes = frame.tubes.map((tube) => tube.slice());
    this.moves = frame.moves;
    this.won = isSolvedTubes(this.tubes, this.capacity);
    return true;
  }

  restart(): void {
    this.tubes = this.initialTubes.map((tube) => tube.slice());
    this.moves = 0;
    this.won = isSolvedTubes(this.tubes, this.capacity);
    this.undoStack.length = 0;
  }

  hint(): PourPlan | null {
    if (this.won) return null;
    return findHint(this.tubes, this.capacity);
  }

  getSnapshot(): WaterSortSnapshot {
    return {
      level: this.definition.level,
      colors: this.definition.colors,
      capacity: this.capacity,
      tubes: this.tubes.map((tube) => tube.slice()),
      initialTubes: this.initialTubes.map((tube) => tube.slice()),
      moves: this.moves,
      won: this.won,
      canUndo: this.undoStack.length > 0,
      complete: this.tubes.map((tube) => isCompleteTube(tube, this.capacity)),
    };
  }
}
