/**
 * 24 点（twenty-four）纯规则引擎。
 *
 * 只负责分数运算、求解、题目生成、逐步合并状态机、提示、计分与持久化数据清洗；
 * 不触碰 DOM、存储与音频。所有数值都用精确分数表示，避免浮点误差。
 */

export const TARGET = 24;

/* ------------------------------------------------------------------ *
 * 分数
 * ------------------------------------------------------------------ */

/** 既约分数（d > 0）。 */
export interface Fraction {
  readonly n: number;
  readonly d: number;
}

function gcd(a: number, b: number): number {
  let left = Math.abs(a);
  let right = Math.abs(b);
  while (right !== 0) {
    const next = left % right;
    left = right;
    right = next;
  }
  return left === 0 ? 1 : left;
}

/** 构造既约分数；分母为 0 或非整数输入时抛错。 */
export function fraction(n: number, d = 1): Fraction {
  if (!Number.isInteger(n) || !Number.isInteger(d)) {
    throw new Error(`fraction expects integers, got ${n}/${d}`);
  }
  if (d === 0) throw new Error('fraction denominator cannot be zero');
  const sign = d < 0 ? -1 : 1;
  const num = n * sign;
  const den = d * sign;
  const divisor = gcd(num, den);
  return { n: num / divisor, d: den / divisor };
}

export function addFractions(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function subtractFractions(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function multiplyFractions(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.n, a.d * b.d);
}

/** 除以零返回 null，调用方据此提示“不能除以零”。 */
export function divideFractions(a: Fraction, b: Fraction): Fraction | null {
  if (b.n === 0) return null;
  return fraction(a.n * b.d, a.d * b.n);
}

export function equalsFraction(a: Fraction, b: Fraction): boolean {
  return a.n === b.n && a.d === b.d;
}

export function isIntegerFraction(value: Fraction): boolean {
  return value.d === 1;
}

export function fractionToNumber(value: Fraction): number {
  return value.n / value.d;
}

/** 整数显示为 "24"，非整数显示为 "3/4" 或 "-3/4"。 */
export function formatFraction(value: Fraction): string {
  return value.d === 1 ? String(value.n) : `${value.n}/${value.d}`;
}

export type Operator = '+' | '-' | '*' | '/';

export const OPERATORS: readonly Operator[] = ['+', '-', '*', '/'];

/** 界面展示用的运算符号。 */
export const OPERATOR_SYMBOLS: Readonly<Record<Operator, string>> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
};

/** 键盘按键 → 运算符。 */
export const OPERATOR_FROM_KEY: Readonly<Record<string, Operator>> = {
  '+': '+',
  '-': '-',
  '−': '-',
  '*': '*',
  x: '*',
  X: '*',
  '×': '*',
  '/': '/',
  '÷': '/',
};

export function applyOperator(op: Operator, a: Fraction, b: Fraction): Fraction | null {
  switch (op) {
    case '+':
      return addFractions(a, b);
    case '-':
      return subtractFractions(a, b);
    case '*':
      return multiplyFractions(a, b);
    case '/':
      return divideFractions(a, b);
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * 表达式
 * ------------------------------------------------------------------ */

export type ExpressionNode =
  | { readonly kind: 'value'; readonly value: Fraction }
  | {
      readonly kind: 'operator';
      readonly op: Operator;
      readonly left: ExpressionNode;
      readonly right: ExpressionNode;
    };

export function valueNode(value: Fraction): ExpressionNode {
  return { kind: 'value', value };
}

const PRECEDENCE: Readonly<Record<Operator, number>> = { '+': 1, '-': 1, '*': 2, '/': 2 };

function renderNode(node: ExpressionNode, parentOp?: Operator, isRightChild = false): string {
  if (node.kind === 'value') return formatFraction(node.value);
  const own = PRECEDENCE[node.op];
  const parent = parentOp ? PRECEDENCE[parentOp] : 0;
  const text = `${renderNode(node.left, node.op, false)} ${OPERATOR_SYMBOLS[node.op]} ${renderNode(
    node.right,
    node.op,
    true,
  )}`;
  const needsParens =
    parentOp !== undefined &&
    (own < parent || (own === parent && isRightChild && (parentOp === '-' || parentOp === '/')));
  return needsParens ? `(${text})` : text;
}

/** 中缀表达式，按优先级省略多余括号。 */
export function expressionToString(node: ExpressionNode): string {
  return renderNode(node);
}

/** 把可交换、可结合的加法 / 乘法项排序，用于判定“同一个解”。 */
function signatureOf(node: ExpressionNode): string {
  if (node.kind === 'value') return `v${node.value.n}/${node.value.d}`;
  if (node.op === '+' || node.op === '*') {
    const terms: string[] = [];
    const collect = (child: ExpressionNode): void => {
      if (child.kind === 'operator' && child.op === node.op) {
        collect(child.left);
        collect(child.right);
      } else {
        terms.push(signatureOf(child));
      }
    };
    collect(node.left);
    collect(node.right);
    terms.sort();
    return `${node.op}(${terms.join(',')})`;
  }
  return `${node.op}(${signatureOf(node.left)},${signatureOf(node.right)})`;
}

/** 表达式中所有叶子值（每个数字恰好出现一次）。 */
export function expressionLeaves(node: ExpressionNode): Fraction[] {
  if (node.kind === 'value') return [node.value];
  return [...expressionLeaves(node.left), ...expressionLeaves(node.right)];
}

export function expressionUsesDivision(node: ExpressionNode): boolean {
  if (node.kind === 'value') return false;
  if (node.op === '/') return true;
  return expressionUsesDivision(node.left) || expressionUsesDivision(node.right);
}

export function evaluateExpression(node: ExpressionNode): Fraction {
  if (node.kind === 'value') return node.value;
  const left = evaluateExpression(node.left);
  const right = evaluateExpression(node.right);
  const result = applyOperator(node.op, left, right);
  if (!result) throw new Error('expression divides by zero');
  return result;
}

/* ------------------------------------------------------------------ *
 * 求解
 * ------------------------------------------------------------------ */

export interface Solution {
  readonly node: ExpressionNode;
  readonly value: Fraction;
  /** 带括号的中缀表达式。 */
  readonly expression: string;
  /** 解中是否出现除法。 */
  readonly usesDivision: boolean;
}

interface SearchItem {
  readonly value: Fraction;
  readonly node: ExpressionNode;
}

const TARGET_VALUE = fraction(TARGET);
const DEFAULT_SOLUTION_LIMIT = 240;

function search(items: SearchItem[], found: Map<string, Solution>, limit: number): void {
  if (found.size >= limit) return;
  if (items.length === 1) {
    const only = items[0]!;
    if (!equalsFraction(only.value, TARGET_VALUE)) return;
    const signature = signatureOf(only.node);
    if (found.has(signature)) return;
    found.set(signature, {
      node: only.node,
      value: only.value,
      expression: expressionToString(only.node),
      usesDivision: expressionUsesDivision(only.node),
    });
    return;
  }

  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]!;
      const b = items[j]!;
      const rest = items.filter((_, index) => index !== i && index !== j);

      for (const op of OPERATORS) {
        const pairs: readonly (readonly [SearchItem, SearchItem])[] =
          op === '+' || op === '*'
            ? [[a, b]]
            : [
                [a, b],
                [b, a],
              ];
        for (const [left, right] of pairs) {
          const value = applyOperator(op, left.value, right.value);
          if (!value) continue;
          search(
            [
              ...rest,
              { value, node: { kind: 'operator', op, left: left.node, right: right.node } },
            ],
            found,
            limit,
          );
          if (found.size >= limit) return;
        }
      }
    }
  }
}

/**
 * 用给定值（每个恰好一次，+ − × ÷ 与任意括号）求解 24。
 *
 * 结果按“独立解”去重：交换律（a+b / b+a）、结合律（(a+b)+c / a+(b+c)）
 * 视为同一个解；最多返回 `limit` 个。
 */
export function solveFractions(
  values: readonly Fraction[],
  limit = DEFAULT_SOLUTION_LIMIT,
): Solution[] {
  if (values.length === 0 || values.length > 6) return [];
  const items: SearchItem[] = values.map((value) => ({
    value,
    node: { kind: 'value', value },
  }));
  const found = new Map<string, Solution>();
  search(items, found, Math.max(1, limit));
  return [...found.values()];
}

/** 整数版求解器。 */
export function solveNumbers(
  numbers: readonly number[],
  limit = DEFAULT_SOLUTION_LIMIT,
): Solution[] {
  if (numbers.some((value) => !Number.isInteger(value))) return [];
  return solveFractions(
    numbers.map((value) => fraction(value)),
    limit,
  );
}

export interface PlannedMerge {
  readonly left: Fraction;
  readonly right: Fraction;
  readonly op: Operator;
  readonly result: Fraction;
}

/**
 * 解的执行顺序里最先发生的一步合并（两个叶子直接运算）。
 * 提示「下一步」时使用。
 */
export function firstMergeOf(node: ExpressionNode): PlannedMerge | null {
  if (node.kind === 'value') return null;
  const fromLeft = firstMergeOf(node.left);
  if (fromLeft) return fromLeft;
  const fromRight = firstMergeOf(node.right);
  if (fromRight) return fromRight;
  if (node.left.kind === 'value' && node.right.kind === 'value') {
    const result = applyOperator(node.op, node.left.value, node.right.value);
    if (!result) return null;
    return { left: node.left.value, right: node.right.value, op: node.op, result };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 题目生成
 * ------------------------------------------------------------------ */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  readonly id: DifficultyId;
  readonly label: string;
  /** 每张牌的最小 / 最大值（含）。 */
  readonly min: number;
  readonly max: number;
  /** 至少存在一个不使用除法的解。 */
  readonly divisionFree?: boolean;
  /** 所有解都必须使用除法。 */
  readonly requireDivision?: boolean;
  /** 恰好只有一个独立解。 */
  readonly unique?: boolean;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', min: 1, max: 6, divisionFree: true },
  { id: 'normal', label: '普通', min: 1, max: 10 },
  { id: 'hard', label: '困难', min: 1, max: 13, requireDivision: true },
];

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((item) => [item.id, item]),
);

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

export interface Puzzle {
  readonly numbers: readonly number[];
  readonly difficulty: DifficultyId;
  /** 全部独立解（生成时最多收集 240 个）。 */
  readonly solutions: readonly Solution[];
}

const CARD_COUNT = 4;

function matchesDifficulty(solutions: readonly Solution[], def: DifficultyDef): boolean {
  if (solutions.length === 0) return false;
  if (def.divisionFree && !solutions.some((solution) => !solution.usesDivision)) return false;
  if (def.requireDivision && !solutions.every((solution) => solution.usesDivision)) return false;
  if (def.unique && solutions.length !== 1) return false;
  return true;
}

/** 每个难度的兜底题目：已人工验证可解，且符合该难度约束。 */
const FALLBACK_NUMBERS: Readonly<Record<DifficultyId, readonly (readonly number[])[]>> = {
  easy: [
    [1, 2, 3, 4],
    [2, 3, 4, 5],
    [1, 3, 4, 5],
  ],
  normal: [
    [3, 4, 6, 8],
    [1, 5, 5, 5],
    [2, 3, 4, 6],
  ],
  hard: [
    [3, 3, 8, 8],
    [1, 3, 4, 6],
  ],
};

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 0.9999999999) return 0.9999999999;
  return value;
}

function randomValue(min: number, max: number, rng: () => number): number {
  return min + Math.floor(clampUnit(rng()) * (max - min + 1));
}

function buildPuzzle(numbers: readonly number[], difficulty: DifficultyId): Puzzle {
  const solutions = solveNumbers(numbers, DEFAULT_SOLUTION_LIMIT);
  return { numbers: [...numbers], difficulty, solutions };
}

export interface GeneratePuzzleOptions {
  difficulty?: DifficultyId;
  /** 随机源 [0, 1)，默认 Math.random；测试可注入。 */
  rng?: () => number;
  /** 最多尝试多少次随机抽样，默认 900。 */
  attempts?: number;
}

/**
 * 生成一道保证有解的 24 点题目。
 *
 * - 简单：1–6，存在不使用除法的解；
 * - 普通：1–10，任意运算；
 * - 困难：1–13，所有解都必须使用除法。
 *
 * 随机尝试耗尽后回退到预先验证过的题目，因此永远返回可解题目。
 */
export function generatePuzzle(options: GeneratePuzzleOptions = {}): Puzzle {
  const def = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
  const rng = options.rng ?? Math.random;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 900));

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const numbers: number[] = [];
    for (let index = 0; index < CARD_COUNT; index += 1) {
      numbers.push(randomValue(def.min, def.max, rng));
    }
    const puzzle = buildPuzzle(numbers, def.id);
    if (matchesDifficulty(puzzle.solutions, def)) return puzzle;
  }

  const presets = FALLBACK_NUMBERS[def.id];
  const preset = presets[Math.floor(clampUnit(rng()) * presets.length) % presets.length]!;
  return buildPuzzle(preset, def.id);
}

/* ------------------------------------------------------------------ *
 * 逐步合并状态机
 * ------------------------------------------------------------------ */

export interface Card {
  readonly id: number;
  readonly value: Fraction;
  readonly node: ExpressionNode;
  /** 初始牌为 null；合并出的牌显示其算式。 */
  readonly expression: string | null;
}

export type RoundStatus = 'playing' | 'won' | 'stuck';

export type MergeNoopReason =
  'paused' | 'finished' | 'invalid-card' | 'same-card' | 'divide-by-zero';

export interface MergeSuccess {
  readonly kind: 'merged';
  readonly card: Card;
  readonly left: Card;
  readonly right: Card;
  readonly op: Operator;
  readonly moves: number;
  readonly won: boolean;
  readonly stuck: boolean;
  readonly elapsedMs: number;
}

export type MergeResult =
  MergeSuccess | { readonly kind: 'noop'; readonly reason: MergeNoopReason };

export type OperatorOutcome =
  | { readonly kind: 'selected'; readonly op: Operator }
  | { readonly kind: 'deselected'; readonly op: Operator }
  | { readonly kind: 'noop'; readonly reason: 'paused' | 'finished' | 'no-card-selected' };

export type TapOutcome =
  | { readonly kind: 'selected'; readonly cardId: number }
  | { readonly kind: 'deselected'; readonly cardId: number }
  | { readonly kind: 'merged'; readonly merge: MergeSuccess }
  | { readonly kind: 'noop'; readonly reason: MergeNoopReason | 'noop' };

interface Snapshot {
  readonly cards: readonly Card[];
  readonly moves: number;
}

export interface TwentyFourEngineOptions {
  difficulty?: DifficultyId;
  rng?: () => number;
  /** 指定初始四张牌（测试 / 复盘用），必须可解。 */
  numbers?: readonly number[];
}

function validateNumbers(numbers: readonly number[]): number[] {
  if (numbers.length !== CARD_COUNT) {
    throw new Error(`twenty-four needs exactly ${CARD_COUNT} numbers`);
  }
  for (const value of numbers) {
    if (!Number.isInteger(value) || value < 1 || value > 99) {
      throw new Error(`invalid card value: ${value}`);
    }
  }
  return [...numbers];
}

/**
 * 24 点合并状态机。
 *
 * 交互顺序：点一张牌 → 点运算符 → 点另一张牌，两张牌合并成一张显示精确结果的新牌。
 * 4 张牌合成 1 张且值为 24 即过关；合成 1 张但不是 24 则为死局。
 * 计时从第一次合并开始，`pause(now)` / `resume(now)` 冻结计时并拒绝操作。
 */
export class TwentyFourEngine {
  difficulty: DifficultyDef;
  puzzle: Puzzle;
  cards: Card[];
  status: RoundStatus = 'playing';
  moves = 0;
  hintsUsed = 0;
  selectedCardId: number | null = null;
  selectedOp: Operator | null = null;
  /** 每次开新题 +1，供 UI 重置入场动画。 */
  round = 0;
  startedAt: number | null = null;
  endedAt: number | null = null;

  private readonly rng: () => number;
  private readonly history: Snapshot[] = [];
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private cardSeq = 0;

  constructor(options: TwentyFourEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    if (options.numbers) {
      const numbers = validateNumbers(options.numbers);
      const solutions = solveNumbers(numbers, DEFAULT_SOLUTION_LIMIT);
      if (solutions.length === 0) throw new Error('initial numbers are not solvable');
      this.puzzle = { numbers, difficulty: this.difficulty.id, solutions };
    } else {
      this.puzzle = generatePuzzle({ difficulty: this.difficulty.id, rng: this.rng });
    }
    this.cards = this.createInitialCards(this.puzzle.numbers);
    this.cardSeq = this.cards.length;
  }

  private createInitialCards(numbers: readonly number[]): Card[] {
    return numbers.map((value) => {
      this.cardSeq += 1;
      const asFraction = fraction(value);
      return {
        id: this.cardSeq,
        value: asFraction,
        node: valueNode(asFraction),
        expression: null,
      };
    });
  }

  private nextCardId(): number {
    this.cardSeq += 1;
    return this.cardSeq;
  }

  get remaining(): number {
    return this.cards.length;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get canUndo(): boolean {
    return this.history.length > 0 && this.status !== 'won' && !this.paused;
  }

  get selectedCard(): Card | null {
    if (this.selectedCardId === null) return null;
    return this.cards.find((card) => card.id === this.selectedCardId) ?? null;
  }

  /** 当前牌面数值。 */
  currentValues(): Fraction[] {
    return this.cards.map((card) => card.value);
  }

  private blockedReason(): MergeNoopReason | null {
    if (this.pausedAt !== null) return 'paused';
    if (this.status !== 'playing') return 'finished';
    return null;
  }

  /** 点击一张牌：选中 / 取消选中 / 切换选中，已有运算符时直接合并。 */
  tapCard(cardId: number, now: number): TapOutcome {
    const blocked = this.blockedReason();
    if (blocked) return { kind: 'noop', reason: blocked };
    const card = this.cards.find((item) => item.id === cardId);
    if (!card) return { kind: 'noop', reason: 'invalid-card' };

    if (this.selectedCardId === null) {
      this.selectedCardId = cardId;
      this.selectedOp = null;
      return { kind: 'selected', cardId };
    }
    if (this.selectedCardId === cardId) {
      this.selectedCardId = null;
      this.selectedOp = null;
      return { kind: 'deselected', cardId };
    }
    if (this.selectedOp === null) {
      this.selectedCardId = cardId;
      return { kind: 'selected', cardId };
    }
    const merge = this.merge(this.selectedCardId, this.selectedOp, cardId, now);
    if (merge.kind === 'merged') return { kind: 'merged', merge };
    return { kind: 'noop', reason: merge.reason };
  }

  /** 选择运算符；再次点击同一个运算符会取消。 */
  chooseOperator(op: Operator): OperatorOutcome {
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'noop', reason: 'finished' };
    if (this.selectedCardId === null) return { kind: 'noop', reason: 'no-card-selected' };
    if (this.selectedOp === op) {
      this.selectedOp = null;
      return { kind: 'deselected', op };
    }
    this.selectedOp = op;
    return { kind: 'selected', op };
  }

  clearSelection(): void {
    this.selectedCardId = null;
    this.selectedOp = null;
  }

  /** 合并两张牌。 */
  merge(aId: number, op: Operator, bId: number, now: number): MergeResult {
    const blocked = this.blockedReason();
    if (blocked) return { kind: 'noop', reason: blocked };
    if (aId === bId) return { kind: 'noop', reason: 'same-card' };
    const left = this.cards.find((card) => card.id === aId);
    const right = this.cards.find((card) => card.id === bId);
    if (!left || !right) return { kind: 'noop', reason: 'invalid-card' };
    const value = applyOperator(op, left.value, right.value);
    if (!value) return { kind: 'noop', reason: 'divide-by-zero' };

    this.history.push({ cards: [...this.cards], moves: this.moves });
    if (this.history.length > 100) this.history.shift();

    if (this.startedAt === null) this.startedAt = now;

    const node: ExpressionNode = { kind: 'operator', op, left: left.node, right: right.node };
    const card: Card = {
      id: this.nextCardId(),
      value,
      node,
      expression: expressionToString(node),
    };

    // 新牌占用被合并两张牌中靠前的位置，视觉上更连续。
    const leftIndex = this.cards.findIndex((item) => item.id === aId);
    const rightIndex = this.cards.findIndex((item) => item.id === bId);
    const keepIndex = Math.min(leftIndex, rightIndex);
    const merged: Card[] = [];
    this.cards.forEach((item, index) => {
      if (index === keepIndex) merged.push(card);
      else if (item.id !== aId && item.id !== bId) merged.push(item);
    });
    this.cards = merged;
    this.moves += 1;
    this.selectedCardId = null;
    this.selectedOp = null;

    let won = false;
    let stuck = false;
    if (this.cards.length === 1) {
      this.endedAt = now;
      this.status = equalsFraction(value, TARGET_VALUE) ? 'won' : 'stuck';
      won = this.status === 'won';
      stuck = this.status === 'stuck';
    }

    return {
      kind: 'merged',
      card,
      left,
      right,
      op,
      moves: this.moves,
      won,
      stuck,
      elapsedMs: this.elapsed(now),
    };
  }

  /** 撤销上一步合并；通关后不可撤销。 */
  undo(): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    const snapshot = this.history.pop();
    if (!snapshot) return false;
    this.cards = [...snapshot.cards];
    this.moves = snapshot.moves;
    this.status = 'playing';
    this.endedAt = null;
    this.selectedCardId = null;
    this.selectedOp = null;
    return true;
  }

  /** 恢复当前这道题的初始四张牌（同一道题重来）。 */
  resetRound(): void {
    this.cards = this.createInitialCards(this.puzzle.numbers);
    this.status = 'playing';
    this.moves = 0;
    this.hintsUsed = 0;
    this.selectedCardId = null;
    this.selectedOp = null;
    this.history.length = 0;
    this.startedAt = null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.round += 1;
  }

  /** 换一道题；可选同时切换难度。 */
  newPuzzle(difficulty?: DifficultyId): void {
    if (difficulty) this.difficulty = getDifficulty(difficulty);
    this.puzzle = generatePuzzle({ difficulty: this.difficulty.id, rng: this.rng });
    this.resetRound();
  }

  setDifficulty(id: DifficultyId): void {
    this.newPuzzle(id);
  }

  /** 解当前牌面的第一步合并；没有解法时返回 null。 */
  hintStep(): HintStep | null {
    if (this.cards.length < 2) return null;
    const solutions = solveFractions(this.currentValues());
    for (const solution of solutions) {
      const planned = firstMergeOf(solution.node);
      if (!planned) continue;
      const mapped = this.mapMergeToCards(planned);
      if (!mapped) continue;
      this.hintsUsed += 1;
      return {
        ...mapped,
        op: planned.op,
        result: planned.result,
        text: `先算 ${formatFraction(planned.left)} ${OPERATOR_SYMBOLS[planned.op]} ${formatFraction(
          planned.right,
        )} = ${formatFraction(planned.result)}`,
      };
    }
    return null;
  }

  /** 揭示当前牌面的一个完整解；没有解法时返回 null。 */
  revealSolution(): string | null {
    if (this.cards.length < 2) return null;
    const solutions = solveFractions(this.currentValues());
    if (solutions.length === 0) return null;
    const preferred =
      solutions.find((solution) => {
        const planned = firstMergeOf(solution.node);
        return planned !== null && this.mapMergeToCards(planned) !== null;
      }) ?? solutions[0]!;
    this.hintsUsed += 1;
    return `${preferred.expression} = ${TARGET}`;
  }

  private mapMergeToCards(
    planned: PlannedMerge,
  ): { aId: number; bId: number; a: Fraction; b: Fraction } | null {
    const aIndex = this.cards.findIndex((card) => equalsFraction(card.value, planned.left));
    if (aIndex < 0) return null;
    const bIndex = this.cards.findIndex(
      (card, index) => index !== aIndex && equalsFraction(card.value, planned.right),
    );
    if (bIndex < 0) return null;
    return {
      aId: this.cards[aIndex]!.id,
      bId: this.cards[bIndex]!.id,
      a: planned.left,
      b: planned.right,
    };
  }

  /** 冻结计时并锁定操作；已暂停或已结束时返回 false。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status !== 'playing') return false;
    this.pausedAt = now;
    return true;
  }

  /** 恢复计时，暂停区间不计入用时。 */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** 已用时长（毫秒），不含暂停区间；未开始时为 0。 */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }
}

export interface HintStep {
  readonly aId: number;
  readonly bId: number;
  readonly a: Fraction;
  readonly b: Fraction;
  readonly op: Operator;
  readonly result: Fraction;
  readonly text: string;
}

/* ------------------------------------------------------------------ *
 * 计分
 * ------------------------------------------------------------------ */

export interface ScoreInput {
  timeMs: number;
  merges: number;
  hintsUsed: number;
  /** 本题完成后的连击数（含本题）。 */
  combo: number;
}

export interface ScoreBreakdown {
  readonly base: number;
  readonly timeBonus: number;
  readonly moveBonus: number;
  readonly hintPenalty: number;
  readonly multiplier: number;
  readonly total: number;
}

/**
 * 单题得分：基础分 + 速度奖励 + 少步数奖励 − 提示扣分，再乘连击倍率。
 * 四张牌的最少合并步数是 3。
 */
export function scoreCompletion(input: ScoreInput): ScoreBreakdown {
  const timeMs = Math.max(0, Math.floor(input.timeMs));
  const merges = Math.max(0, Math.floor(input.merges));
  const hintsUsed = Math.max(0, Math.floor(input.hintsUsed));
  const combo = Math.max(1, Math.floor(input.combo));

  const base = 100;
  const seconds = Math.floor(timeMs / 1000);
  const timeBonus = Math.max(0, 60 - seconds) * 2;
  const extraMoves = Math.max(0, merges - 3);
  const moveBonus = Math.max(0, 3 - extraMoves) * 15;
  const hintPenalty = Math.min(45, hintsUsed * 15);
  const multiplier = 1 + Math.min(4, combo - 1) * 0.25;
  const total = Math.max(10, Math.round((base + timeBonus + moveBonus - hintPenalty) * multiplier));

  return { base, timeBonus, moveBonus, hintPenalty, multiplier, total };
}

/* ------------------------------------------------------------------ *
 * 统计持久化辅助
 * ------------------------------------------------------------------ */

export interface TwentyFourStats {
  /** 历史最高累计得分（按一次会话内的累计得分计算）。 */
  highScore: number;
  /** 历史最高连击。 */
  bestCombo: number;
  /** 累计完成题数。 */
  solved: number;
  /** 最快完成用时（毫秒）。 */
  bestTimeMs: number | null;
}

export const EMPTY_STATS: TwentyFourStats = Object.freeze({
  highScore: 0,
  bestCombo: 0,
  solved: 0,
  bestTimeMs: null,
});

function nonNegativeInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** 把任意存储内容清洗成合法统计。 */
export function sanitizeStats(value: unknown): TwentyFourStats {
  if (!value || typeof value !== 'object') return { ...EMPTY_STATS };
  const record = value as Record<string, unknown>;
  const highScore = nonNegativeInteger(record.highScore) ?? 0;
  const bestCombo = nonNegativeInteger(record.bestCombo) ?? 0;
  const solved = nonNegativeInteger(record.solved) ?? 0;
  const rawTime = record.bestTimeMs;
  const bestTimeMs =
    typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime >= 0
      ? Math.floor(rawTime)
      : null;
  return { highScore, bestCombo, solved, bestTimeMs };
}

export interface CompletionRun {
  /** 本题结束时的累计得分。 */
  score: number;
  combo: number;
  timeMs: number;
}

/** 完成一题后更新持久化统计。 */
export function applyCompletion(previous: TwentyFourStats, run: CompletionRun): TwentyFourStats {
  const stats = sanitizeStats(previous);
  const score = Math.max(0, Math.floor(run.score));
  const combo = Math.max(0, Math.floor(run.combo));
  const timeMs = Math.max(0, Math.floor(run.timeMs));
  return {
    highScore: Math.max(stats.highScore, score),
    bestCombo: Math.max(stats.bestCombo, combo),
    solved: stats.solved + 1,
    bestTimeMs: stats.bestTimeMs === null ? timeMs : Math.min(stats.bestTimeMs, timeMs),
  };
}

/** 毫秒 → m:ss（超过一小时为 h:mm:ss）。 */
export function formatTime(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
