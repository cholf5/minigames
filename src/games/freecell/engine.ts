/**
 * Pure FreeCell rules engine (no DOM, no sound, no storage).
 *
 * Board: 8 tableau columns, 4 free cells, 4 foundations (one per suit, in `SUITS` order).
 * Every dealt card is face up. A column may hold a descending, colour-alternating run;
 * an empty column accepts any card. Foundations build A → K in a single suit.
 *
 * Multi-card moves: a run may move as one gesture only when there is enough temporary
 * space. The standard FreeCell capacity is
 *
 *     (free cells + 1) × 2 ^ empty columns
 *
 * counting the currently empty columns. When the destination column is itself empty it
 * cannot act as a staging area, so the exponent uses `empty columns − 1`.
 */

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
export type Rank = (typeof RANKS)[number];

export const FREE_CELL_COUNT = 4;
export const COLUMN_COUNT = 8;
/** Auto-collect alone can add up to 52 snapshots; keep generous undo depth. */
export const MAX_UNDO_STEPS = 260;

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

export function rankLabel(rank: Rank): string {
  return RANK_LABELS[rank];
}

export function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export interface Card {
  readonly id: string;
  readonly suit: Suit;
  readonly rank: Rank;
}

export function cardLabel(card: Card): string {
  return `${SUIT_LABELS[card.suit]}${rankLabel(card.rank)}`;
}

export function foundationIndexForSuit(suit: Suit): number {
  return SUITS.indexOf(suit);
}

export interface FreeCellSnapshot {
  /** Four slots; `null` means the cell is empty. */
  readonly freeCells: readonly (Card | null)[];
  /** One foundation per suit, in `SUITS` order (A → K). */
  readonly foundations: readonly (readonly Card[])[];
  /** Eight tableau columns; the last card of each array is the top card. */
  readonly columns: readonly (readonly Card[])[];
  readonly moves: number;
  readonly won: boolean;
}

export interface FreeCellEngineOptions {
  readonly random?: () => number;
  /** Deterministic starting position used by tests (the UI always deals a fresh game). */
  readonly state?: FreeCellSnapshot;
}

export type CardSource =
  | { readonly zone: 'column'; readonly column: number; readonly index: number }
  | { readonly zone: 'freecell'; readonly cell: number };

export type CardTarget =
  | { readonly zone: 'column'; readonly column: number }
  | { readonly zone: 'freecell'; readonly cell: number }
  | { readonly zone: 'foundation'; readonly index: number };

export type InvalidMoveReason =
  | 'empty-source'
  | 'out-of-range'
  | 'not-a-run'
  | 'not-top'
  | 'same-column'
  | 'no-fit'
  | 'cell-occupied'
  | 'not-single'
  | 'sequence-too-long'
  | 'bad-foundation';

export interface MoveResult {
  readonly kind: 'move';
  readonly from: CardSource;
  readonly to: CardTarget;
  /** How many cards travelled together. */
  readonly count: number;
  /** True when the destination foundation now holds all thirteen cards. */
  readonly completedSuit: boolean;
  readonly won: boolean;
}

export type MoveOutcome =
  | MoveResult
  | { readonly kind: 'invalid'; readonly reason: InvalidMoveReason }
  | { readonly kind: 'ignored' };

export interface AutoCollectStep {
  readonly card: Card;
  readonly source: CardSource;
  readonly completedSuit: boolean;
  readonly won: boolean;
}

interface MutableState {
  freeCells: (Card | null)[];
  foundations: Card[][];
  columns: Card[][];
  moves: number;
  won: boolean;
}

interface RunValidation {
  readonly run: readonly Card[];
}

interface ValidationError {
  readonly error: InvalidMoveReason;
}

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: `${suit}-${rank}`, suit, rank });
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
 * Deals 52 cards round-robin: columns 0–3 receive 7 cards, columns 4–7 receive 6.
 * Free cells start empty and all foundations start empty.
 */
export function dealGame(random: () => number = Math.random): FreeCellSnapshot {
  const deck = shuffleDeck(createDeck(), random);
  const columns: Card[][] = Array.from({ length: COLUMN_COUNT }, () => []);
  deck.forEach((card, index) => {
    columns[index % COLUMN_COUNT]!.push({ ...card });
  });
  return {
    freeCells: Array.from({ length: FREE_CELL_COUNT }, () => null),
    foundations: SUITS.map(() => []),
    columns,
    moves: 0,
    won: false,
  };
}

export function topCard(cards: readonly Card[]): Card | null {
  return cards.length > 0 ? cards[cards.length - 1]! : null;
}

/** A card stacks on a tableau card one rank higher with the opposite colour; empty columns take any card. */
export function canStackOnColumn(card: Card, target: Card | null): boolean {
  if (!target) return true;
  if (target.rank !== card.rank + 1) return false;
  return isRedSuit(card.suit) !== isRedSuit(target.suit);
}

export function canPlaceOnFoundation(card: Card, pile: readonly Card[]): boolean {
  const top = topCard(pile);
  if (!top) return card.rank === 1;
  return top.suit === card.suit && card.rank === top.rank + 1;
}

/** Cards in array order (bottom → top) form a descending, colour-alternating run. */
export function isValidRun(cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  for (let index = 1; index < cards.length; index += 1) {
    if (!canStackOnColumn(cards[index]!, cards[index - 1]!)) return false;
  }
  return true;
}

export function isCompleteFoundations(foundations: readonly (readonly Card[])[]): boolean {
  return (
    foundations.length === SUITS.length && foundations.every((pile) => pile.length === RANKS.length)
  );
}

/** Standard supermove capacity. `emptyColumns` is already adjusted for an empty destination. */
export function maxMoveCount(freeCells: number, emptyColumns: number): number {
  const free = Number.isFinite(freeCells) ? Math.max(0, Math.floor(freeCells)) : 0;
  const empty = Number.isFinite(emptyColumns) ? Math.max(0, Math.floor(emptyColumns)) : 0;
  return Math.max(1, (free + 1) * 2 ** empty);
}

/**
 * Safe-to-autoplay rule: a card may go home automatically when both opposite-colour
 * foundations have reached at least `rank − 1`, so it can never be needed as a base.
 */
export function isSafeFoundationCard(
  card: Card,
  foundations: readonly (readonly Card[])[],
): boolean {
  let lowestOpposite = Infinity;
  for (const suit of SUITS) {
    if (suit === card.suit || isRedSuit(suit) === isRedSuit(card.suit)) continue;
    const pile = foundations[foundationIndexForSuit(suit)] ?? [];
    lowestOpposite = Math.min(lowestOpposite, topCard(pile)?.rank ?? 0);
  }
  if (!Number.isFinite(lowestOpposite)) return true;
  return card.rank <= lowestOpposite + 1;
}

function cloneState(snapshot: FreeCellSnapshot): MutableState {
  return {
    freeCells: Array.from({ length: FREE_CELL_COUNT }, (_, index) => {
      const card = snapshot.freeCells[index];
      return card ? { ...card } : null;
    }),
    foundations: SUITS.map((_, index) =>
      (snapshot.foundations[index] ?? []).map((c) => ({ ...c })),
    ),
    columns: Array.from({ length: COLUMN_COUNT }, (_, index) =>
      (snapshot.columns[index] ?? []).map((card) => ({ ...card })),
    ),
    moves: snapshot.moves,
    won: snapshot.won,
  };
}

function snapshotOf(state: MutableState): FreeCellSnapshot {
  return {
    freeCells: state.freeCells.map((card) => (card ? { ...card } : null)),
    foundations: state.foundations.map((pile) => pile.map((card) => ({ ...card }))),
    columns: state.columns.map((column) => column.map((card) => ({ ...card }))),
    moves: state.moves,
    won: state.won,
  };
}

export class FreeCellEngine {
  private state: MutableState;
  private history: FreeCellSnapshot[] = [];
  private readonly random: () => number;

  constructor(options: FreeCellEngineOptions = {}) {
    this.random = options.random ?? Math.random;
    this.state = cloneState(options.state ?? dealGame(this.random));
    this.state.won = isCompleteFoundations(this.state.foundations);
  }

  get freeCells(): readonly (Card | null)[] {
    return this.state.freeCells;
  }

  get foundations(): readonly (readonly Card[])[] {
    return this.state.foundations;
  }

  get columns(): readonly (readonly Card[])[] {
    return this.state.columns;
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

  get snapshot(): FreeCellSnapshot {
    return snapshotOf(this.state);
  }

  get emptyFreeCellCount(): number {
    return this.state.freeCells.filter((card) => card === null).length;
  }

  get emptyColumnCount(): number {
    return this.state.columns.filter((column) => column.length === 0).length;
  }

  canSelect(source: CardSource): boolean {
    if (this.state.won) return false;
    return !('error' in this.runFor(source));
  }

  canMove(source: CardSource, target: CardTarget): boolean {
    if (this.state.won) return false;
    return !('error' in this.validate(source, target));
  }

  move(source: CardSource, target: CardTarget): MoveOutcome {
    if (this.state.won) return { kind: 'ignored' };
    const validation = this.validate(source, target);
    if ('error' in validation) return { kind: 'invalid', reason: validation.error };

    const run = validation.run;
    this.pushHistory();

    if (source.zone === 'freecell') {
      this.state.freeCells[source.cell] = null;
    } else {
      this.state.columns[source.column]!.splice(source.index, run.length);
    }

    let completedSuit = false;
    if (target.zone === 'column') {
      this.state.columns[target.column]!.push(...run);
    } else if (target.zone === 'freecell') {
      this.state.freeCells[target.cell] = run[0]!;
    } else {
      const pile = this.state.foundations[target.index]!;
      pile.push(run[0]!);
      completedSuit = pile.length === RANKS.length;
    }

    this.state.moves += 1;
    this.state.won = isCompleteFoundations(this.state.foundations);
    return {
      kind: 'move',
      from: source,
      to: target,
      count: run.length,
      completedSuit,
      won: this.state.won,
    };
  }

  canSendToFoundation(source: CardSource): boolean {
    if (this.state.won) return false;
    const target = this.foundationTargetFor(source);
    if (target === null) return false;
    return this.canMove(source, target);
  }

  sendToFoundation(source: CardSource): MoveOutcome {
    if (this.state.won) return { kind: 'ignored' };
    if (source.zone === 'column') {
      const column = this.state.columns[source.column];
      if (!column || !Number.isInteger(source.index) || source.index < 0) {
        return { kind: 'invalid', reason: 'out-of-range' };
      }
      if (source.index >= column.length) return { kind: 'invalid', reason: 'out-of-range' };
      if (source.index !== column.length - 1) return { kind: 'invalid', reason: 'not-top' };
    }
    const target = this.foundationTargetFor(source);
    if (target === null) {
      const result = this.runFor(source);
      if ('error' in result) return { kind: 'invalid', reason: result.error };
      return { kind: 'invalid', reason: 'not-single' };
    }
    return this.move(source, target);
  }

  /** Number of cards that may travel together to a given target right now. */
  moveCapacity(target: CardTarget): number {
    if (target.zone !== 'column') return 1;
    let emptyColumns = this.emptyColumnCount;
    if ((this.state.columns[target.column]?.length ?? 0) === 0) emptyColumns -= 1;
    return maxMoveCount(this.emptyFreeCellCount, emptyColumns);
  }

  get canAutoCollect(): boolean {
    return !this.state.won && this.findAutoSource() !== null;
  }

  /** Sends at most one safe card home so the UI can animate the finish. */
  autoCollectStep(): AutoCollectStep | null {
    if (this.state.won) return null;
    const source = this.findAutoSource();
    if (!source) return null;
    const card = this.cardAt(source);
    if (!card) return null;
    const outcome = this.sendToFoundation(source);
    if (outcome.kind !== 'move') return null;
    return {
      card,
      source,
      completedSuit: outcome.completedSuit,
      won: outcome.won,
    };
  }

  undo(): boolean {
    if (this.state.won) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    this.state = cloneState(previous);
    return true;
  }

  /** Starts a fresh deal; pass a seeded `random` for deterministic testing. */
  restart(random: () => number = Math.random): void {
    this.state = cloneState(dealGame(random));
    this.history = [];
  }

  private validate(source: CardSource, target: CardTarget): RunValidation | ValidationError {
    const result = this.runFor(source);
    if ('error' in result) return result;
    const run = result.run;

    if (target.zone === 'column') {
      const column = this.state.columns[target.column];
      if (!column) return { error: 'out-of-range' };
      if (source.zone === 'column' && source.column === target.column) {
        return { error: 'same-column' };
      }
      if (!canStackOnColumn(run[0]!, topCard(column))) return { error: 'no-fit' };
      if (run.length > this.moveCapacity(target)) return { error: 'sequence-too-long' };
      return { run };
    }

    if (target.zone === 'freecell') {
      if (!Number.isInteger(target.cell) || target.cell < 0 || target.cell >= FREE_CELL_COUNT) {
        return { error: 'out-of-range' };
      }
      if (run.length !== 1) return { error: 'not-single' };
      if (this.state.freeCells[target.cell] !== null) return { error: 'cell-occupied' };
      return { run };
    }

    if (!Number.isInteger(target.index) || target.index < 0 || target.index >= SUITS.length) {
      return { error: 'out-of-range' };
    }
    if (run.length !== 1) return { error: 'not-single' };
    if (target.index !== foundationIndexForSuit(run[0]!.suit)) return { error: 'bad-foundation' };
    if (!canPlaceOnFoundation(run[0]!, this.state.foundations[target.index]!)) {
      return { error: 'bad-foundation' };
    }
    return { run };
  }

  private runFor(source: CardSource): RunValidation | ValidationError {
    if (source.zone === 'freecell') {
      if (!Number.isInteger(source.cell) || source.cell < 0 || source.cell >= FREE_CELL_COUNT) {
        return { error: 'out-of-range' };
      }
      const card = this.state.freeCells[source.cell];
      return card ? { run: [card] } : { error: 'empty-source' };
    }

    const column = this.state.columns[source.column];
    if (!column || !Number.isInteger(source.column)) return { error: 'out-of-range' };
    if (!Number.isInteger(source.index) || source.index < 0 || source.index >= column.length) {
      return { error: 'out-of-range' };
    }
    const run = column.slice(source.index);
    if (!isValidRun(run)) return { error: 'not-a-run' };
    return { run };
  }

  private foundationTargetFor(source: CardSource): CardTarget | null {
    const result = this.runFor(source);
    if ('error' in result || result.run.length !== 1) return null;
    if (source.zone === 'column') {
      const column = this.state.columns[source.column]!;
      if (source.index !== column.length - 1) return null;
    }
    return { zone: 'foundation', index: foundationIndexForSuit(result.run[0]!.suit) };
  }

  private cardAt(source: CardSource): Card | null {
    if (source.zone === 'freecell') return this.state.freeCells[source.cell] ?? null;
    return this.state.columns[source.column]?.[source.index] ?? null;
  }

  private findAutoSource(): CardSource | null {
    let best: CardSource | null = null;
    let bestRank = Infinity;

    for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
      const card = this.state.freeCells[cell];
      if (!card) continue;
      if (!isSafeFoundationCard(card, this.state.foundations)) continue;
      const source: CardSource = { zone: 'freecell', cell };
      if (!this.canSendToFoundation(source)) continue;
      if (card.rank < bestRank) {
        best = source;
        bestRank = card.rank;
      }
    }

    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      const pile = this.state.columns[column]!;
      const card = topCard(pile);
      if (!card) continue;
      if (!isSafeFoundationCard(card, this.state.foundations)) continue;
      const source: CardSource = { zone: 'column', column, index: pile.length - 1 };
      if (!this.canSendToFoundation(source)) continue;
      if (card.rank < bestRank) {
        best = source;
        bestRank = card.rank;
      }
    }

    return best;
  }

  private pushHistory(): void {
    this.history.push(snapshotOf(this.state));
    if (this.history.length > MAX_UNDO_STEPS) this.history.shift();
  }
}

/* ------------------------------------------------------------------ */
/* Persistence helpers                                                 */
/* ------------------------------------------------------------------ */

export interface FreeCellStats {
  readonly wins: number;
  readonly bestMoves: number | null;
  readonly bestTimeSeconds: number | null;
}

export interface WinResult {
  readonly stats: FreeCellStats;
  readonly firstWin: boolean;
  readonly newBestMoves: boolean;
  readonly newBestTime: boolean;
}

export const EMPTY_STATS: FreeCellStats = {
  wins: 0,
  bestMoves: null,
  bestTimeSeconds: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function toPositiveInt(value: unknown): number | null {
  const count = toCount(value);
  return count > 0 ? count : null;
}

/** Accepts unknown stored data (corrupt JSON, legacy shapes) and always returns a valid record. */
export function sanitizeStats(value: unknown): FreeCellStats {
  if (!isRecord(value)) return EMPTY_STATS;
  return {
    wins: toCount(value.wins),
    bestMoves: toPositiveInt(value.bestMoves),
    bestTimeSeconds: toPositiveInt(value.bestTimeSeconds),
  };
}

/** Records a win, keeping the best move count and best time. */
export function recordWin(stats: FreeCellStats, moves: number, seconds: number): WinResult {
  const previous = sanitizeStats(stats);
  const safeMoves = Math.max(1, Math.floor(moves));
  const safeSeconds = Math.max(1, Math.round(seconds));
  const newBestMoves = previous.bestMoves === null || safeMoves < previous.bestMoves;
  const newBestTime = previous.bestTimeSeconds === null || safeSeconds < previous.bestTimeSeconds;
  return {
    stats: {
      wins: previous.wins + 1,
      bestMoves: newBestMoves ? safeMoves : previous.bestMoves,
      bestTimeSeconds: newBestTime ? safeSeconds : previous.bestTimeSeconds,
    },
    firstWin: previous.wins === 0,
    newBestMoves,
    newBestTime,
  };
}

/** `m:ss`, or `h:mm:ss` past an hour; invalid input degrades to `0:00`. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const padded = String(secs).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${padded}`;
  return `${minutes}:${padded}`;
}
