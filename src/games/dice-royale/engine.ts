/**
 * 骰子王（dice-royale）纯规则引擎。
 *
 * 经典 13 轮骰子计分：每轮 5 颗六面骰，最多摇 3 次（首次摇骰 + 2 次重摇），
 * 期间可锁定/解锁任意骰子；摇完后必须选一个尚未使用的计分格记分。
 * 13 格用完后结算总分与评级。
 *
 * 本文件不触碰 DOM、计时器、音频或平台模块：所有动作都是纯函数，
 * 随机源可注入（默认 Math.random），因此规则完全确定、可单测。
 *
 * 本作采用的房规（均会在游戏内规则面板说明）：
 * - 葫芦必须是严格的「3 颗同点 + 2 颗同点」，五同不算葫芦。
 * - 五同格得到 50 分后，之后每个回合若最终骰面为五同，无论选择哪一格都额外 +100 分。
 * - 上区 6 格总分达到 63 分即获得 +35 奖励（无需等到 6 格全部填满）。
 */

export type Rng = () => number;

export const DIE_COUNT = 5;
export const MAX_ROLLS = 3;
export const MAX_TURNS = 13;
export const UPPER_BONUS_THRESHOLD = 63;
export const UPPER_BONUS = 35;
export const FIVE_KIND_BONUS = 100;

export type DieValue = 1 | 2 | 3 | 4 | 5 | 6;
export const DIE_VALUES: readonly DieValue[] = [1, 2, 3, 4, 5, 6];

export type CategoryId =
  | 'ones'
  | 'twos'
  | 'threes'
  | 'fours'
  | 'fives'
  | 'sixes'
  | 'three-of-a-kind'
  | 'four-of-a-kind'
  | 'full-house'
  | 'small-straight'
  | 'large-straight'
  | 'five-of-a-kind'
  | 'chance';

export type CategorySection = 'upper' | 'lower';

export interface CategoryDef {
  readonly id: CategoryId;
  readonly label: string;
  readonly section: CategorySection;
  /** Upper categories score the given face; lower categories use null. */
  readonly face: DieValue | null;
  /** Short rule hint shown in the scorecard. */
  readonly hint: string;
}

export const CATEGORIES: readonly CategoryDef[] = [
  { id: 'ones', label: '一点', section: 'upper', face: 1, hint: '只计 1 点骰' },
  { id: 'twos', label: '二点', section: 'upper', face: 2, hint: '只计 2 点骰' },
  { id: 'threes', label: '三点', section: 'upper', face: 3, hint: '只计 3 点骰' },
  { id: 'fours', label: '四点', section: 'upper', face: 4, hint: '只计 4 点骰' },
  { id: 'fives', label: '五点', section: 'upper', face: 5, hint: '只计 5 点骰' },
  { id: 'sixes', label: '六点', section: 'upper', face: 6, hint: '只计 6 点骰' },
  {
    id: 'three-of-a-kind',
    label: '三条',
    section: 'lower',
    face: null,
    hint: '至少 3 颗同点，计全部点数',
  },
  {
    id: 'four-of-a-kind',
    label: '四条',
    section: 'lower',
    face: null,
    hint: '至少 4 颗同点，计全部点数',
  },
  { id: 'full-house', label: '葫芦', section: 'lower', face: null, hint: '3 同 + 2 同，25 分' },
  { id: 'small-straight', label: '小顺', section: 'lower', face: null, hint: '任意 4 连，30 分' },
  { id: 'large-straight', label: '大顺', section: 'lower', face: null, hint: '5 颗连号，40 分' },
  { id: 'five-of-a-kind', label: '五同', section: 'lower', face: null, hint: '5 颗同点，50 分' },
  { id: 'chance', label: '任意', section: 'lower', face: null, hint: '全部点数之和' },
];

export const CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.map((category) => category.id);
export const UPPER_CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.filter(
  (category) => category.section === 'upper',
).map((category) => category.id);
export const LOWER_CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.filter(
  (category) => category.section === 'lower',
).map((category) => category.id);

const CATEGORY_MAP: ReadonlyMap<string, CategoryDef> = new Map(
  CATEGORIES.map((category) => [category.id, category]),
);

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && CATEGORY_MAP.has(value);
}

export function getCategory(id: CategoryId): CategoryDef {
  const category = CATEGORY_MAP.get(id);
  if (!category) throw new Error(`Unknown category: ${id}`);
  return category;
}

export type Scorecard = Readonly<Record<CategoryId, number | null>>;
export type GamePhase = 'playing' | 'finished';

export interface GameState {
  /** Current dice faces (placeholder faces before the first roll of a turn). */
  readonly dice: readonly DieValue[];
  /** Which dice stay fixed on the next reroll. */
  readonly held: readonly boolean[];
  /** Rolls remaining in this turn: 3 = not rolled yet, 0 = must score now. */
  readonly rollsLeft: number;
  readonly scorecard: Scorecard;
  /** Number of +100 repeat five-of-a-kind bonuses already earned. */
  readonly bonusFiveKinds: number;
  /** Current turn (1–13); stays 13 once finished. */
  readonly turn: number;
  readonly phase: GamePhase;
}

const PLACEHOLDER_DICE: readonly DieValue[] = [1, 1, 1, 1, 1];
const EMPTY_HELD: readonly boolean[] = [false, false, false, false, false];

export function emptyScorecard(): Record<CategoryId, number | null> {
  return {
    ones: null,
    twos: null,
    threes: null,
    fours: null,
    fives: null,
    sixes: null,
    'three-of-a-kind': null,
    'four-of-a-kind': null,
    'full-house': null,
    'small-straight': null,
    'large-straight': null,
    'five-of-a-kind': null,
    chance: null,
  };
}

export function createGame(): GameState {
  return {
    dice: PLACEHOLDER_DICE,
    held: EMPTY_HELD,
    rollsLeft: MAX_ROLLS,
    scorecard: emptyScorecard(),
    bonusFiveKinds: 0,
    turn: 1,
    phase: 'playing',
  };
}

/* ------------------------------------------------------------------ */
/* Random dice                                                         */
/* ------------------------------------------------------------------ */

/** Clamps an injected random unit value into [0, 1) without throwing on bad input. */
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 0.999999999999;
  return value;
}

/** Draws one uniform byte (0–255) from a random source. */
function drawByte(rng: Rng): number {
  return Math.floor(clampUnit(rng()) * 256);
}

/** Draws two bytes and combines them into a uniform 16-bit integer (0–65535). */
function draw16(rng: Rng): number {
  const high = drawByte(rng);
  const low = drawByte(rng);
  return high * 256 + low;
}

/** Largest multiple of 6 within 16 bits; values above it are rejected to avoid modulo bias. */
const REJECTION_LIMIT = 65536 - (65536 % 6); // 65532
const MAX_REJECTION_ATTEMPTS = 64;

/**
 * Rolls a single fair six-sided die using two random draws per attempt and rejection
 * sampling, so every face has exactly the same probability (no modulo bias).
 */
export function rollDie(rng: Rng = Math.random): DieValue {
  for (let attempt = 0; attempt < MAX_REJECTION_ATTEMPTS; attempt += 1) {
    const value = draw16(rng);
    if (value < REJECTION_LIMIT) return ((value % 6) + 1) as DieValue;
  }
  // Adversarial / stuck random sources (e.g. always returning 1) would reject forever;
  // fall back to a bounded mapping so the engine can never hang.
  return ((draw16(rng) % 6) + 1) as DieValue;
}

/* ------------------------------------------------------------------ */
/* State queries                                                       */
/* ------------------------------------------------------------------ */

/** True once at least one roll has happened this turn. */
export function hasRolled(state: GameState): boolean {
  return state.rollsLeft < MAX_ROLLS;
}

export function filledCount(scorecard: Scorecard): number {
  let count = 0;
  for (const id of CATEGORY_IDS) {
    if (scorecard[id] !== null) count += 1;
  }
  return count;
}

export function canRoll(state: GameState): boolean {
  return state.phase === 'playing' && state.rollsLeft > 0;
}

export function canToggleHold(state: GameState, index: number): boolean {
  return (
    state.phase === 'playing' &&
    hasRolled(state) &&
    state.rollsLeft > 0 &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < DIE_COUNT
  );
}

export function canSelectCategory(state: GameState, category: CategoryId): boolean {
  return state.phase === 'playing' && hasRolled(state) && state.scorecard[category] === null;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

/**
 * Rolls every unheld die (or all dice on the first roll of a turn).
 * Returns the same state when rolling is not allowed.
 */
export function rollDice(state: GameState, rng: Rng = Math.random): GameState {
  if (!canRoll(state)) return state;
  const firstRoll = state.rollsLeft === MAX_ROLLS;
  const nextDice: DieValue[] = [];
  const nextHeld: boolean[] = [];
  for (let index = 0; index < DIE_COUNT; index += 1) {
    const keep = !firstRoll && state.held[index] === true;
    nextDice.push(keep ? state.dice[index]! : rollDie(rng));
    nextHeld.push(keep);
  }
  return {
    ...state,
    dice: nextDice,
    held: nextHeld,
    rollsLeft: state.rollsLeft - 1,
  };
}

/** Locks or unlocks one die. Returns the same state when toggling is not allowed. */
export function toggleHold(state: GameState, index: number): GameState {
  if (!canToggleHold(state, index)) return state;
  const nextHeld = state.held.map((held, position) => (position === index ? !held : held));
  return { ...state, held: nextHeld };
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

/** Returns counts indexed by face value: counts[1]..counts[6]. */
export function countFaces(dice: readonly DieValue[]): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const die of dice) {
    if (die >= 1 && die <= 6) counts[die] += 1;
  }
  return counts;
}

export function sumDice(dice: readonly DieValue[]): number {
  let total = 0;
  for (const die of dice) total += die;
  return total;
}

export function isFiveOfAKind(dice: readonly DieValue[]): boolean {
  return countFaces(dice).some((count) => count === DIE_COUNT);
}

function isFullHouse(dice: readonly DieValue[]): boolean {
  const counts = countFaces(dice);
  let hasThree = false;
  let hasTwo = false;
  for (let face = 1; face <= 6; face += 1) {
    if (counts[face] === 3) hasThree = true;
    else if (counts[face] === 2) hasTwo = true;
  }
  return hasThree && hasTwo;
}

function isSmallStraight(dice: readonly DieValue[]): boolean {
  const counts = countFaces(dice);
  for (let start = 1; start <= 3; start += 1) {
    if (
      counts[start]! > 0 &&
      counts[start + 1]! > 0 &&
      counts[start + 2]! > 0 &&
      counts[start + 3]! > 0
    ) {
      return true;
    }
  }
  return false;
}

function isLargeStraight(dice: readonly DieValue[]): boolean {
  const counts = countFaces(dice);
  const low = [1, 2, 3, 4, 5].every((face) => counts[face]! > 0);
  const high = [2, 3, 4, 5, 6].every((face) => counts[face]! > 0);
  return low || high;
}

/** Scores one category for the given dice faces (ignores the scorecard). */
export function scoreForCategory(dice: readonly DieValue[], category: CategoryId): number {
  const def = getCategory(category);
  if (def.section === 'upper' && def.face !== null) {
    let total = 0;
    for (const die of dice) {
      if (die === def.face) total += def.face;
    }
    return total;
  }
  const counts = countFaces(dice);
  const maxCount = Math.max(...counts);
  switch (category) {
    case 'three-of-a-kind':
      return maxCount >= 3 ? sumDice(dice) : 0;
    case 'four-of-a-kind':
      return maxCount >= 4 ? sumDice(dice) : 0;
    case 'full-house':
      return isFullHouse(dice) ? 25 : 0;
    case 'small-straight':
      return isSmallStraight(dice) ? 30 : 0;
    case 'large-straight':
      return isLargeStraight(dice) ? 40 : 0;
    case 'five-of-a-kind':
      return maxCount === DIE_COUNT ? 50 : 0;
    case 'chance':
      return sumDice(dice);
    default:
      return 0;
  }
}

/** Base scores for all 13 categories with the given dice. */
export function previewScores(dice: readonly DieValue[]): Record<CategoryId, number> {
  const scores = {} as Record<CategoryId, number>;
  for (const id of CATEGORY_IDS) scores[id] = scoreForCategory(dice, id);
  return scores;
}

export interface CategoryPreview {
  readonly base: number;
  readonly bonus: number;
  readonly total: number;
}

/**
 * True once the five-of-a-kind category has been scored for its 50 points, which unlocks
 * the +100 repeat bonus for any later five-of-a-kind dice.
 */
export function isFiveKindBonusUnlocked(scorecard: Scorecard): boolean {
  return scorecard['five-of-a-kind'] === 50;
}

/** Extra +100 earned if the current dice are a five-of-a-kind after the first one was scored. */
export function pendingFiveKindBonus(state: GameState): number {
  if (state.phase !== 'playing') return 0;
  if (!isFiveKindBonusUnlocked(state.scorecard)) return 0;
  return isFiveOfAKind(state.dice) ? FIVE_KIND_BONUS : 0;
}

/**
 * Live preview for every category: base score, applicable five-of-a-kind bonus and total.
 * Callers should only surface these values once `hasRolled(state)` is true.
 */
export function previewScorecard(state: GameState): Record<CategoryId, CategoryPreview> {
  const bases = previewScores(state.dice);
  const bonus = pendingFiveKindBonus(state);
  const previews = {} as Record<CategoryId, CategoryPreview>;
  for (const id of CATEGORY_IDS) {
    const base = bases[id];
    previews[id] = { base, bonus, total: base + bonus };
  }
  return previews;
}

export interface ScoreTotals {
  readonly upperSubtotal: number;
  readonly upperBonus: number;
  readonly upperTotal: number;
  readonly lowerSubtotal: number;
  readonly fiveKindBonus: number;
  readonly grandTotal: number;
  readonly filled: number;
  readonly upperFilled: number;
  readonly upperBonusProgress: number;
  readonly upperBonusReached: boolean;
}

/** Computes every subtotal, bonus and the grand total from a scorecard. */
export function computeTotals(scorecard: Scorecard, bonusFiveKinds = 0): ScoreTotals {
  let upperSubtotal = 0;
  let upperFilled = 0;
  for (const id of UPPER_CATEGORY_IDS) {
    const value = scorecard[id];
    if (value !== null && value !== undefined) {
      upperSubtotal += value;
      upperFilled += 1;
    }
  }
  let lowerSubtotal = 0;
  for (const id of LOWER_CATEGORY_IDS) {
    const value = scorecard[id];
    if (value !== null && value !== undefined) lowerSubtotal += value;
  }
  const safeBonusCount =
    Number.isFinite(bonusFiveKinds) && bonusFiveKinds > 0 ? Math.floor(bonusFiveKinds) : 0;
  const fiveKindBonus = safeBonusCount * FIVE_KIND_BONUS;
  const upperBonusReached = upperSubtotal >= UPPER_BONUS_THRESHOLD;
  const upperBonus = upperBonusReached ? UPPER_BONUS : 0;
  const upperTotal = upperSubtotal + upperBonus;
  const filled = filledCount(scorecard);
  return {
    upperSubtotal,
    upperBonus,
    upperTotal,
    lowerSubtotal,
    fiveKindBonus,
    grandTotal: upperTotal + lowerSubtotal + fiveKindBonus,
    filled,
    upperFilled,
    upperBonusProgress: Math.min(1, upperSubtotal / UPPER_BONUS_THRESHOLD),
    upperBonusReached,
  };
}

export function getTotals(state: GameState): ScoreTotals {
  return computeTotals(state.scorecard, state.bonusFiveKinds);
}

export function totalScore(state: GameState): number {
  return getTotals(state).grandTotal;
}

export interface ScoreOutcome {
  readonly state: GameState;
  readonly category: CategoryId;
  /** Points from the category itself. */
  readonly base: number;
  /** Repeat five-of-a-kind bonus earned this turn (0 or 100). */
  readonly bonus: number;
  /** base + bonus actually added by this selection. */
  readonly gained: number;
  /** True when this selection pushed the upper section to the +35 threshold. */
  readonly upperBonusUnlocked: boolean;
  readonly totals: ScoreTotals;
  readonly finished: boolean;
}

/**
 * Records the current dice in an unused category and advances to the next turn (or ends
 * the game after the 13th category). Returns null when the choice is not allowed.
 */
export function selectCategory(state: GameState, category: CategoryId): ScoreOutcome | null {
  if (!isCategoryId(category)) return null;
  if (!canSelectCategory(state, category)) return null;

  const base = scoreForCategory(state.dice, category);
  const bonus = pendingFiveKindBonus(state);
  const before = getTotals(state);
  const nextScorecard: Record<CategoryId, number | null> = {
    ...state.scorecard,
    [category]: base,
  };
  const nextBonusFiveKinds = state.bonusFiveKinds + (bonus > 0 ? 1 : 0);
  const after = computeTotals(nextScorecard, nextBonusFiveKinds);
  const finished = after.filled >= MAX_TURNS;

  const nextState: GameState = finished
    ? {
        ...state,
        dice: state.dice,
        held: EMPTY_HELD,
        rollsLeft: 0,
        scorecard: nextScorecard,
        bonusFiveKinds: nextBonusFiveKinds,
        turn: MAX_TURNS,
        phase: 'finished',
      }
    : {
        ...state,
        dice: PLACEHOLDER_DICE,
        held: EMPTY_HELD,
        rollsLeft: MAX_ROLLS,
        scorecard: nextScorecard,
        bonusFiveKinds: nextBonusFiveKinds,
        turn: Math.min(MAX_TURNS, state.turn + 1),
        phase: 'playing',
      };

  return {
    state: nextState,
    category,
    base,
    bonus,
    gained: base + bonus,
    upperBonusUnlocked: !before.upperBonusReached && after.upperBonusReached,
    totals: after,
    finished,
  };
}

/* ------------------------------------------------------------------ */
/* Ratings                                                             */
/* ------------------------------------------------------------------ */

export type RatingId = 'novice' | 'adept' | 'master' | 'king';

export interface RatingDef {
  readonly id: RatingId;
  readonly label: string;
  readonly minScore: number;
  readonly blurb: string;
  /** 1–4 crown count for display. */
  readonly crowns: number;
}

export const RATINGS: readonly RatingDef[] = [
  {
    id: 'novice',
    label: '新手',
    minScore: 0,
    blurb: '初登骰桌，熟悉组合与取舍，下一局会更好。',
    crowns: 1,
  },
  {
    id: 'adept',
    label: '好手',
    minScore: 150,
    blurb: '已经摸清计分节奏，离骰王更近一步。',
    crowns: 2,
  },
  {
    id: 'master',
    label: '高手',
    minScore: 220,
    blurb: '上区奖励与下区大牌都拿捏得恰到好处。',
    crowns: 3,
  },
  {
    id: 'king',
    label: '骰王',
    minScore: 300,
    blurb: '骰桌之上无人能敌，真正的骰子王！',
    crowns: 4,
  },
];

export function isRatingId(value: unknown): value is RatingId {
  return typeof value === 'string' && RATINGS.some((rating) => rating.id === value);
}

/** Returns the rating tier for a final score (negative / non-finite scores count as 0). */
export function ratingForScore(score: number): RatingDef {
  const safe = Number.isFinite(score) && score > 0 ? score : 0;
  let result = RATINGS[0]!;
  for (const rating of RATINGS) {
    if (safe >= rating.minScore) result = rating;
  }
  return result;
}

/** Higher is better; unknown ids rank -1. */
export function ratingRank(id: RatingId | null | undefined): number {
  if (!id) return -1;
  const index = RATINGS.findIndex((rating) => rating.id === id);
  return index;
}

/** Returns whichever rating is better; ties and nulls resolve sensibly. */
export function betterRating(
  left: RatingId | null | undefined,
  right: RatingId | null | undefined,
): RatingId | null {
  const leftRank = ratingRank(left);
  const rightRank = ratingRank(right);
  if (leftRank < 0 && rightRank < 0) return null;
  return leftRank >= rightRank ? (left as RatingId) : (right as RatingId);
}
