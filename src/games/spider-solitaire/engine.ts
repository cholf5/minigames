/**
 * Pure Spider Solitaire rules engine (no DOM, no sound, no storage).
 *
 * Rules implemented (standard Spider Solitaire):
 * - 104 cards from two decks, 10 tableau columns. The first 4 columns receive 6 cards,
 *   the remaining 6 columns receive 5; only the bottom card of each column is face up.
 * - The stock holds the remaining 50 cards and deals 10 cards at a time (one per column,
 *   face up). A deal is refused while any column is empty (standard rule).
 * - A card may be placed on any face-up card exactly one rank higher, regardless of suit.
 * - Multiple cards can only travel as a group when they form a face-up, descending,
 *   same-suit sequence ending at the bottom of a column. A single card can always move.
 * - Empty columns accept any card or packed sequence.
 * - A face-up K→A same-suit sequence at the bottom of a column is removed automatically
 *   and counts toward the 8 completed sets needed to win.
 *
 * The engine is stateful for the UI, but every rule helper is exported as a pure function
 * so the test suite can exercise it without a browser.
 */

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
export type Rank = (typeof RANKS)[number];

export const SUIT_SYMBOLS: Record<Suit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export const SUIT_LABELS: Record<Suit, string> = {
  spades: '黑桃',
  hearts: '红桃',
  diamonds: '方块',
  clubs: '梅花',
};

const RANK_LABELS: Record<Rank, string> = {
  1: 'A',
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
};

export const COLUMN_COUNT = 10;
export const SET_SIZE = 13;
export const TOTAL_SETS = 8;
export const STOCK_DEAL_SIZE = 10;
/** Cards dealt face up before the first stock deal: 4×6 + 6×5. */
export const INITIAL_TABLEAU_CARDS = 54;
export const MAX_UNDO_STEPS = 200;

export function rankLabel(rank: Rank): string {
  return RANK_LABELS[rank];
}

export function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export function cardLabel(card: Card): string {
  return `${SUIT_LABELS[card.suit]}${rankLabel(card.rank)}`;
}

export interface DifficultyInfo {
  readonly id: DifficultyId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly suits: readonly Suit[];
  readonly copies: number;
}

export type DifficultyId = 'one-suit' | 'two-suit' | 'four-suit';
export const DEFAULT_DIFFICULTY: DifficultyId = 'one-suit';

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  {
    id: 'one-suit',
    label: '1 花色',
    shortLabel: '单色',
    description: '全部黑桃，最适合熟悉规则',
    suits: ['spades'],
    copies: 8,
  },
  {
    id: 'two-suit',
    label: '2 花色',
    shortLabel: '双色',
    description: '黑桃与红桃，进阶挑战',
    suits: ['spades', 'hearts'],
    copies: 4,
  },
  {
    id: 'four-suit',
    label: '4 花色',
    shortLabel: '四色',
    description: '四种花色，经典完整难度',
    suits: SUITS,
    copies: 2,
  },
];

const DIFFICULTY_MAP: ReadonlyMap<DifficultyId, DifficultyInfo> = new Map(
  DIFFICULTIES.map((info) => [info.id, info]),
);

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_MAP.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyInfo {
  return DIFFICULTY_MAP.get(id) ?? DIFFICULTIES[0]!;
}

export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

export interface Card {
  readonly id: string;
  readonly suit: Suit;
  readonly rank: Rank;
  readonly faceUp: boolean;
}

export interface RemovedSet {
  readonly column: number;
  readonly cards: readonly Card[];
}

export interface SpiderSnapshot {
  readonly columns: readonly (readonly Card[])[];
  readonly stock: readonly Card[];
  readonly completedSets: number;
  readonly moves: number;
  readonly won: boolean;
}

export interface SpiderEngineOptions {
  readonly difficulty?: DifficultyId;
  readonly random?: () => number;
  /** Deterministic starting position used by tests (the UI always deals a fresh game). */
  readonly state?: SpiderSnapshot;
}

export type RunError = 'out-of-range' | 'face-down' | 'not-packed';
export type RunResult = { readonly run: readonly Card[] } | { readonly error: RunError };

export type InvalidMoveReason =
  'out-of-range' | 'same-column' | 'face-down' | 'not-packed' | 'no-fit';

export interface MoveOutcome {
  readonly kind: 'move';
  readonly fromColumn: number;
  readonly toColumn: number;
  readonly count: number;
  readonly flipped: boolean;
  readonly removed: readonly RemovedSet[];
  readonly completedSets: number;
  readonly won: boolean;
}

export type MoveResult =
  | MoveOutcome
  | { readonly kind: 'invalid'; readonly reason: InvalidMoveReason }
  | { readonly kind: 'ignored' };

export type InvalidDealReason = 'empty-stock' | 'empty-column';

export interface DealOutcome {
  readonly kind: 'deal';
  readonly count: number;
  readonly remaining: number;
  readonly dealt: readonly { readonly column: number; readonly card: Card }[];
  readonly removed: readonly RemovedSet[];
  readonly completedSets: number;
  readonly won: boolean;
}

export type DealResult =
  | DealOutcome
  | { readonly kind: 'invalid'; readonly reason: InvalidDealReason }
  | { readonly kind: 'ignored' };

export type HintMove =
  | {
      readonly kind: 'move';
      readonly fromColumn: number;
      readonly index: number;
      readonly toColumn: number;
    }
  | { readonly kind: 'deal' };

export interface BestRecord {
  readonly timeMs: number;
  readonly moves: number;
}

export type BestRecords = Readonly<Partial<Record<DifficultyId, BestRecord>>>;

export interface BestEvaluation {
  readonly best: BestRecords;
  readonly record: BestRecord;
  readonly newBestTime: boolean;
  readonly newBestMoves: boolean;
}

interface MutableState {
  columns: Card[][];
  stock: Card[];
  completedSets: number;
  moves: number;
  won: boolean;
}

/** Builds the 104-card deck for a difficulty: N suits × copies × A–K. */
export function createDeck(difficulty: DifficultyId = DEFAULT_DIFFICULTY): Card[] {
  const info = getDifficulty(difficulty);
  const deck: Card[] = [];
  for (const suit of info.suits) {
    for (let copy = 0; copy < info.copies; copy += 1) {
      for (const rank of RANKS) {
        deck.push({ id: `${suit}-${rank}-${copy}`, suit, rank, faceUp: false });
      }
    }
  }
  return deck;
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return value >= 1 ? 0.999999999 : value;
}

/** Uniform Fisher–Yates shuffle; the injected `random` keeps tests deterministic. */
export function shuffleDeck(deck: readonly Card[], random: () => number = Math.random): Card[] {
  const shuffled = deck.map((card) => ({ ...card }));
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(clampRandom(random()) * (index + 1));
    const current = shuffled[index]!;
    shuffled[index] = shuffled[swapIndex]!;
    shuffled[swapIndex] = current;
  }
  return shuffled;
}

/**
 * Deals the standard opening position: rows are dealt left to right so the first four
 * columns end up with six cards and the last six columns with five. Only the last card
 * of each column is face up. The remaining 50 cards become the stock.
 */
export function dealGame(
  difficulty: DifficultyId = DEFAULT_DIFFICULTY,
  random: () => number = Math.random,
): SpiderSnapshot {
  const deck = shuffleDeck(createDeck(difficulty), random);
  const columns: Card[][] = Array.from({ length: COLUMN_COUNT }, () => []);
  let cursor = 0;
  for (let row = 0; row < 6; row += 1) {
    const count = row === 5 ? 4 : COLUMN_COUNT;
    for (let column = 0; column < count; column += 1) {
      const card = deck[cursor]!;
      cursor += 1;
      const lastRow = column < 4 ? 5 : 4;
      columns[column]!.push({ ...card, faceUp: row === lastRow });
    }
  }
  const stock = deck.slice(cursor).map((card) => ({ ...card, faceUp: false }));
  return {
    columns,
    stock,
    completedSets: 0,
    moves: 0,
    won: false,
  };
}

export function topCard(cards: readonly Card[]): Card | null {
  return cards.length > 0 ? cards[cards.length - 1]! : null;
}

/** A card may land on an empty column or on any face-up card exactly one rank higher. */
export function canStackOnColumn(card: Card, target: Card | null): boolean {
  if (!target) return true;
  return target.faceUp && target.rank === card.rank + 1;
}

/**
 * Returns the run starting at `index` when every card from there to the bottom of the
 * column is face up, same suit, and strictly descending by one rank. Single face-up
 * cards are always valid runs.
 */
export function packedRun(column: readonly Card[], index: number): RunResult {
  if (!Number.isInteger(index) || index < 0 || index >= column.length) {
    return { error: 'out-of-range' };
  }
  const run = column.slice(index);
  if (run.some((card) => !card.faceUp)) return { error: 'face-down' };
  for (let offset = 1; offset < run.length; offset += 1) {
    const previous = run[offset - 1]!;
    const current = run[offset]!;
    if (current.suit !== previous.suit || current.rank !== previous.rank - 1) {
      return { error: 'not-packed' };
    }
  }
  return { run };
}

/** True when the last 13 cards form a face-up K→A sequence of one suit. */
export function isCompleteSet(cards: readonly Card[]): boolean {
  if (cards.length !== SET_SIZE) return false;
  const first = cards[0]!;
  if (!first.faceUp || first.rank !== 13) return false;
  for (let offset = 1; offset < cards.length; offset += 1) {
    const card = cards[offset]!;
    if (!card.faceUp) return false;
    if (card.suit !== first.suit || card.rank !== first.rank - offset) return false;
  }
  return true;
}

/**
 * Removes every complete K→A sequence from the bottom of each column and returns how
 * many sets were cleared plus the removed cards (used by the UI's fly-out animation).
 * Mutates the supplied column arrays.
 */
export function settleColumns(columns: Card[][]): {
  sets: number;
  removed: RemovedSet[];
} {
  let sets = 0;
  const removed: RemovedSet[] = [];
  for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
    const column = columns[columnIndex]!;
    while (column.length >= SET_SIZE) {
      const tail = column.slice(column.length - SET_SIZE);
      if (!isCompleteSet(tail)) break;
      column.splice(column.length - SET_SIZE, SET_SIZE);
      sets += 1;
      removed.push({ column: columnIndex, cards: tail });
    }
  }
  return { sets, removed };
}

function cloneCard(card: Card): Card {
  return { ...card };
}

function cloneSnapshot(snapshot: SpiderSnapshot): MutableState {
  const columns: Card[][] = Array.from({ length: COLUMN_COUNT }, (_, index) =>
    (snapshot.columns[index] ?? []).map(cloneCard),
  );
  return {
    columns,
    stock: snapshot.stock.map(cloneCard),
    completedSets: snapshot.completedSets,
    moves: snapshot.moves,
    won: snapshot.won,
  };
}

function snapshotOf(state: MutableState): SpiderSnapshot {
  return {
    columns: state.columns.map((column) => column.slice()),
    stock: state.stock.slice(),
    completedSets: state.completedSets,
    moves: state.moves,
    won: state.won,
  };
}

function toCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Drops corrupt or legacy best-record payloads while keeping every valid difficulty. */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const best: Partial<Record<DifficultyId, BestRecord>> = {};
  if (!isRecord(value)) return best;
  for (const info of DIFFICULTIES) {
    const entry = value[info.id];
    if (!isRecord(entry)) continue;
    const timeMs = toCount(entry.timeMs);
    const moves = toCount(entry.moves);
    if (timeMs === null || moves === null) continue;
    best[info.id] = { timeMs, moves };
  }
  return best;
}

/**
 * Compares a finished game with the saved record. Time and moves are tracked
 * independently, so a single record may combine the fastest time and the fewest moves
 * from different games.
 */
export function evaluateBest(
  records: BestRecords,
  difficulty: DifficultyId,
  timeMs: number,
  moves: number,
): BestEvaluation {
  const time = toCount(timeMs) ?? 0;
  const steps = toCount(moves) ?? 0;
  const current = records[difficulty];
  const newBestTime = current === undefined || time < current.timeMs;
  const newBestMoves = current === undefined || steps < current.moves;
  const record: BestRecord = {
    timeMs: current === undefined ? time : Math.min(current.timeMs, time),
    moves: current === undefined ? steps : Math.min(current.moves, steps),
  };
  return {
    best: { ...records, [difficulty]: record },
    record,
    newBestTime,
    newBestMoves,
  };
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export class SpiderEngine {
  private state: MutableState;
  private history: SpiderSnapshot[] = [];
  private readonly random: () => number;
  private difficultyId: DifficultyId;
  private startedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private endedAt: number | null = null;

  constructor(options: SpiderEngineOptions = {}) {
    this.difficultyId = options.difficulty ?? DEFAULT_DIFFICULTY;
    this.random = options.random ?? Math.random;
    this.state = cloneSnapshot(options.state ?? dealGame(this.difficultyId, this.random));
    this.state.won = this.state.completedSets >= TOTAL_SETS;
  }

  get difficulty(): DifficultyId {
    return this.difficultyId;
  }

  get columns(): readonly (readonly Card[])[] {
    return this.state.columns;
  }

  get stock(): readonly Card[] {
    return this.state.stock;
  }

  get completedSets(): number {
    return this.state.completedSets;
  }

  get moves(): number {
    return this.state.moves;
  }

  get won(): boolean {
    return this.state.won;
  }

  get canUndo(): boolean {
    return this.history.length > 0 && !this.state.won;
  }

  get undoDepth(): number {
    return this.history.length;
  }

  get snapshot(): SpiderSnapshot {
    return snapshotOf(this.state);
  }

  get started(): boolean {
    return this.startedAt !== null;
  }

  get stockDealsRemaining(): number {
    return Math.ceil(this.state.stock.length / STOCK_DEAL_SIZE);
  }

  get dealBlockedByEmptyColumn(): boolean {
    return this.state.columns.some((column) => column.length === 0);
  }

  /** Starts the game clock; repeated calls keep the original start time. */
  begin(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }

  /** Freezes the clock. Does nothing before the first move or after the win. */
  pause(now: number): void {
    if (this.startedAt === null || this.endedAt !== null || this.pausedAt !== null) return;
    this.pausedAt = now;
  }

  /** Resumes the clock and banks the paused interval. */
  resume(now: number): void {
    if (this.pausedAt === null) return;
    this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    this.pausedAt = null;
  }

  /** Stops the clock on the winning move. */
  finish(now: number): void {
    if (this.endedAt !== null) return;
    if (this.pausedAt !== null) this.resume(now);
    this.endedAt = now;
  }

  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.pausedAt ?? this.endedAt ?? now;
    return Math.max(0, end - this.startedAt - this.pausedTotalMs);
  }

  getRun(column: number, index: number): RunResult {
    const cards = this.state.columns[column];
    if (!cards) return { error: 'out-of-range' };
    return packedRun(cards, index);
  }

  canSelect(column: number, index: number): boolean {
    if (this.state.won) return false;
    return !('error' in this.getRun(column, index));
  }

  canMove(fromColumn: number, index: number, toColumn: number): boolean {
    if (this.state.won) return false;
    if (!this.isColumn(fromColumn) || !this.isColumn(toColumn)) return false;
    if (fromColumn === toColumn) return false;
    const result = this.getRun(fromColumn, index);
    if ('error' in result) return false;
    const target = topCard(this.state.columns[toColumn]!);
    return canStackOnColumn(result.run[0]!, target);
  }

  move(fromColumn: number, index: number, toColumn: number): MoveResult {
    if (this.state.won) return { kind: 'ignored' };
    if (!this.isColumn(fromColumn) || !this.isColumn(toColumn)) {
      return { kind: 'invalid', reason: 'out-of-range' };
    }
    if (fromColumn === toColumn) return { kind: 'invalid', reason: 'same-column' };
    const result = this.getRun(fromColumn, index);
    if ('error' in result) return { kind: 'invalid', reason: result.error };
    const targetColumn = this.state.columns[toColumn]!;
    const target = topCard(targetColumn);
    if (!canStackOnColumn(result.run[0]!, target)) {
      return { kind: 'invalid', reason: 'no-fit' };
    }

    this.pushHistory();
    const sourceColumn = this.state.columns[fromColumn]!;
    const run = sourceColumn.splice(index);
    const flipped = this.flipTop(sourceColumn);
    targetColumn.push(...run);
    const settled = settleColumns(this.state.columns);
    this.state.completedSets = Math.min(TOTAL_SETS, this.state.completedSets + settled.sets);
    this.state.moves += 1;
    this.state.won = this.state.completedSets >= TOTAL_SETS;
    return {
      kind: 'move',
      fromColumn,
      toColumn,
      count: run.length,
      flipped,
      removed: settled.removed,
      completedSets: this.state.completedSets,
      won: this.state.won,
    };
  }

  deal(): DealResult {
    if (this.state.won) return { kind: 'ignored' };
    if (this.state.stock.length === 0) return { kind: 'invalid', reason: 'empty-stock' };
    if (this.state.columns.some((column) => column.length === 0)) {
      return { kind: 'invalid', reason: 'empty-column' };
    }

    this.pushHistory();
    const dealt: { column: number; card: Card }[] = [];
    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      const card = this.state.stock.pop()!;
      const faceUp: Card = { ...card, faceUp: true };
      this.state.columns[column]!.push(faceUp);
      dealt.push({ column, card: faceUp });
    }
    const settled = settleColumns(this.state.columns);
    this.state.completedSets = Math.min(TOTAL_SETS, this.state.completedSets + settled.sets);
    this.state.moves += 1;
    this.state.won = this.state.completedSets >= TOTAL_SETS;
    return {
      kind: 'deal',
      count: dealt.length,
      remaining: this.state.stock.length,
      dealt,
      removed: settled.removed,
      completedSets: this.state.completedSets,
      won: this.state.won,
    };
  }

  /** Best-effort hint: prefers exposing face-down cards and packed same-suit targets. */
  hint(): HintMove | null {
    if (this.state.won) return null;
    let best: { score: number; hint: HintMove } | null = null;
    for (let fromColumn = 0; fromColumn < COLUMN_COUNT; fromColumn += 1) {
      const column = this.state.columns[fromColumn]!;
      for (let index = 0; index < column.length; index += 1) {
        const result = this.getRun(fromColumn, index);
        if ('error' in result) continue;
        const run = result.run;
        for (let toColumn = 0; toColumn < COLUMN_COUNT; toColumn += 1) {
          if (!this.canMove(fromColumn, index, toColumn)) continue;
          const target = topCard(this.state.columns[toColumn]!);
          const head = run[0]!;
          let score = 0;
          if (target) {
            if (target.suit === head.suit) score += 12;
            if (index === 0) score += 5;
          } else {
            score -= 14;
          }
          if (index > 0 && !column[index - 1]!.faceUp) score += 40;
          if (index > 0) {
            const above = column[index - 1]!;
            if (above.suit === head.suit && above.rank === head.rank + 1) score -= 6;
          }
          score += Math.min(run.length, 8) * 3;
          if (best === null || score > best.score) {
            best = {
              score,
              hint: { kind: 'move', fromColumn, index, toColumn },
            };
          }
        }
      }
    }
    if (best) return best.hint;
    if (this.state.stock.length > 0 && !this.dealBlockedByEmptyColumn) {
      return { kind: 'deal' };
    }
    return null;
  }

  undo(): boolean {
    if (this.state.won) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    this.state = cloneSnapshot(previous);
    return true;
  }

  restart(difficulty: DifficultyId = this.difficultyId, random: () => number = this.random): void {
    this.difficultyId = difficulty;
    this.state = cloneSnapshot(dealGame(difficulty, random));
    this.history = [];
    this.startedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.endedAt = null;
  }

  private isColumn(column: number): boolean {
    return Number.isInteger(column) && column >= 0 && column < this.state.columns.length;
  }

  private pushHistory(): void {
    this.history.push(snapshotOf(this.state));
    if (this.history.length > MAX_UNDO_STEPS) this.history.shift();
  }

  private flipTop(column: Card[]): boolean {
    const top = topCard(column);
    if (!top || top.faceUp) return false;
    column[column.length - 1] = { ...top, faceUp: true };
    return true;
  }
}
