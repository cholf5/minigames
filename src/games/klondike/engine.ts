/**
 * Pure Klondike solitaire rules engine (no DOM, no sound, no storage).
 *
 * Foundations are fixed per suit in `SUITS` order, which is equivalent to "any ace starts a
 * foundation" because every suit needs exactly one pile. The stock top is the end of
 * `stock`; the waste top is the end of `waste`.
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

export const DRAW_MODES = [1, 3] as const;
export type DrawMode = (typeof DRAW_MODES)[number];

/** How many undo snapshots are kept; auto-collect alone can add up to 52 steps. */
export const MAX_UNDO_STEPS = 240;

export function isDrawMode(value: unknown): value is DrawMode {
  return value === 1 || value === 3;
}

export function rankLabel(rank: Rank): string {
  return RANK_LABELS[rank];
}

export function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export function cardLabel(card: Card): string {
  return `${SUIT_LABELS[card.suit]}${rankLabel(card.rank)}`;
}

export interface Card {
  readonly id: string;
  readonly suit: Suit;
  readonly rank: Rank;
  readonly faceUp: boolean;
}

export interface KlondikeSnapshot {
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  /** One pile per suit, in `SUITS` order. */
  readonly foundations: readonly (readonly Card[])[];
  readonly tableau: readonly (readonly Card[])[];
  readonly moves: number;
  readonly passes: number;
  readonly won: boolean;
}

export interface KlondikeEngineOptions {
  readonly drawMode?: DrawMode;
  readonly random?: () => number;
  /** Deterministic starting position used by tests (the UI always deals a fresh game). */
  readonly state?: KlondikeSnapshot;
}

export type CardSource = { zone: 'waste' } | { zone: 'tableau'; column: number; index: number };

export type InvalidMoveReason =
  'empty-source' | 'out-of-range' | 'face-down' | 'not-a-run' | 'same-column' | 'no-fit';

export type MoveOutcome =
  | {
      kind: 'move';
      from: 'waste' | 'tableau';
      toColumn: number;
      count: number;
      flipped: boolean;
      won: boolean;
    }
  | { kind: 'invalid'; reason: InvalidMoveReason }
  | { kind: 'ignored' };

export type InvalidFoundationReason =
  'empty-source' | 'out-of-range' | 'face-down' | 'not-top' | 'bad-fit';

export type FoundationOutcome =
  | {
      kind: 'foundation';
      suit: Suit;
      rank: Rank;
      source: 'waste' | 'tableau';
      completedSuit: boolean;
      flipped: boolean;
      won: boolean;
    }
  | { kind: 'invalid'; reason: InvalidFoundationReason }
  | { kind: 'ignored' };

export type DrawOutcome =
  | { kind: 'draw'; count: number; remaining: number }
  | { kind: 'recycle'; count: number }
  | { kind: 'empty' }
  | { kind: 'ignored' };

export interface AutoCollectStep {
  readonly card: Card;
  readonly source: CardSource;
  readonly won: boolean;
  readonly completedSuit: boolean;
}

interface MutableState {
  stock: Card[];
  waste: Card[];
  foundations: Card[][];
  tableau: Card[][];
  moves: number;
  passes: number;
  won: boolean;
}

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: `${suit}-${rank}`, suit, rank, faceUp: false });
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

/** Deals 7 tableau columns (1–7 cards, last one face up) and 24 stock cards. */
export function dealGame(random: () => number = Math.random): KlondikeSnapshot {
  const deck = shuffleDeck(createDeck(), random);
  const tableau: Card[][] = [];
  let cursor = 0;
  for (let column = 0; column < 7; column += 1) {
    const cards: Card[] = [];
    for (let row = 0; row <= column; row += 1) {
      const card = deck[cursor]!;
      cursor += 1;
      cards.push({ ...card, faceUp: row === column });
    }
    tableau.push(cards);
  }
  const stock = deck.slice(cursor).map((card) => ({ ...card, faceUp: false }));
  return {
    stock,
    waste: [],
    foundations: SUITS.map(() => []),
    tableau,
    moves: 0,
    passes: 0,
    won: false,
  };
}

export function topCard(cards: readonly Card[]): Card | null {
  return cards.length > 0 ? cards[cards.length - 1]! : null;
}

/** A card may land on a tableau card one rank higher with the opposite colour. */
export function canStackOnTableau(card: Card, target: Card | null): boolean {
  if (!target) return card.rank === 13;
  if (!target.faceUp) return false;
  if (target.rank !== card.rank + 1) return false;
  return isRedSuit(card.suit) !== isRedSuit(target.suit);
}

export function canPlaceOnFoundation(card: Card, pile: readonly Card[]): boolean {
  const top = topCard(pile);
  if (!top) return card.rank === 1;
  return top.suit === card.suit && card.rank === top.rank + 1;
}

/** Face-up cards in descending rank with alternating colours can move together. */
export function isValidRun(cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  if (cards.some((card) => !card.faceUp)) return false;
  for (let index = 1; index < cards.length; index += 1) {
    if (!canStackOnTableau(cards[index]!, cards[index - 1]!)) return false;
  }
  return true;
}

export function isCompleteFoundations(foundations: readonly (readonly Card[])[]): boolean {
  return foundations.length === SUITS.length && foundations.every((pile) => pile.length === 13);
}

function cloneState(snapshot: KlondikeSnapshot): MutableState {
  return {
    stock: snapshot.stock.slice(),
    waste: snapshot.waste.slice(),
    foundations: SUITS.map((_, index) => (snapshot.foundations[index] ?? []).slice()),
    tableau: snapshot.tableau.map((column) => column.slice()),
    moves: snapshot.moves,
    passes: snapshot.passes,
    won: snapshot.won,
  };
}

function snapshotOf(state: MutableState): KlondikeSnapshot {
  return {
    stock: state.stock.slice(),
    waste: state.waste.slice(),
    foundations: state.foundations.map((pile) => pile.slice()),
    tableau: state.tableau.map((column) => column.slice()),
    moves: state.moves,
    passes: state.passes,
    won: state.won,
  };
}

function isFoundationSourceError(
  value: { card: Card; pileIndex: number } | { error: InvalidFoundationReason },
): value is { error: InvalidFoundationReason } {
  return 'error' in value;
}

export class KlondikeEngine {
  private state: MutableState;
  private history: KlondikeSnapshot[] = [];
  private readonly random: () => number;
  private mode: DrawMode;

  constructor(options: KlondikeEngineOptions = {}) {
    this.mode = options.drawMode === 3 ? 3 : 1;
    this.random = options.random ?? Math.random;
    this.state = cloneState(options.state ?? dealGame(this.random));
    this.state.won = isCompleteFoundations(this.state.foundations);
  }

  get drawMode(): DrawMode {
    return this.mode;
  }

  setDrawMode(mode: DrawMode): void {
    this.mode = mode;
  }

  get stock(): readonly Card[] {
    return this.state.stock;
  }

  get waste(): readonly Card[] {
    return this.state.waste;
  }

  get foundations(): readonly (readonly Card[])[] {
    return this.state.foundations;
  }

  get tableau(): readonly (readonly Card[])[] {
    return this.state.tableau;
  }

  get moves(): number {
    return this.state.moves;
  }

  get passes(): number {
    return this.state.passes;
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

  get snapshot(): KlondikeSnapshot {
    return snapshotOf(this.state);
  }

  canSelect(source: CardSource): boolean {
    if (this.state.won) return false;
    return !('error' in this.runFor(source));
  }

  canMove(source: CardSource, toColumn: number): boolean {
    if (this.state.won) return false;
    if (!this.isColumn(toColumn)) return false;
    if (source.zone === 'tableau' && source.column === toColumn) return false;
    const result = this.runFor(source);
    if ('error' in result) return false;
    const target = topCard(this.state.tableau[toColumn]!);
    return canStackOnTableau(result.run[0]!, target);
  }

  move(source: CardSource, toColumn: number): MoveOutcome {
    if (this.state.won) return { kind: 'ignored' };
    if (!this.isColumn(toColumn)) return { kind: 'invalid', reason: 'out-of-range' };
    if (source.zone === 'tableau' && source.column === toColumn) {
      return { kind: 'invalid', reason: 'same-column' };
    }
    const result = this.runFor(source);
    if ('error' in result) return { kind: 'invalid', reason: result.error };
    const run = result.run;
    const targetColumn = this.state.tableau[toColumn]!;
    const target = topCard(targetColumn);
    if (!canStackOnTableau(run[0]!, target)) {
      return { kind: 'invalid', reason: 'no-fit' };
    }

    this.pushHistory();
    let flipped = false;
    if (source.zone === 'waste') {
      this.state.waste.pop();
    } else {
      const sourceColumn = this.state.tableau[source.column]!;
      sourceColumn.splice(source.index, run.length);
      flipped = this.flipTop(sourceColumn);
    }
    targetColumn.push(...run);
    this.state.moves += 1;
    this.state.won = isCompleteFoundations(this.state.foundations);
    return {
      kind: 'move',
      from: source.zone,
      toColumn,
      count: run.length,
      flipped,
      won: this.state.won,
    };
  }

  canSendToFoundation(source: CardSource): boolean {
    if (this.state.won) return false;
    const found = this.foundationCardFor(source);
    if (isFoundationSourceError(found)) return false;
    return canPlaceOnFoundation(found.card, this.state.foundations[found.pileIndex]!);
  }

  sendToFoundation(source: CardSource): FoundationOutcome {
    if (this.state.won) return { kind: 'ignored' };
    const found = this.foundationCardFor(source);
    if (isFoundationSourceError(found)) return { kind: 'invalid', reason: found.error };
    const pile = this.state.foundations[found.pileIndex]!;
    if (!canPlaceOnFoundation(found.card, pile)) {
      return { kind: 'invalid', reason: 'bad-fit' };
    }

    this.pushHistory();
    let flipped = false;
    if (source.zone === 'waste') {
      this.state.waste.pop();
    } else {
      this.state.tableau[source.column]!.pop();
      flipped = this.flipTop(this.state.tableau[source.column]!);
    }
    pile.push(found.card);
    this.state.moves += 1;
    this.state.won = isCompleteFoundations(this.state.foundations);
    return {
      kind: 'foundation',
      suit: found.card.suit,
      rank: found.card.rank,
      source: source.zone,
      completedSuit: pile.length === 13,
      flipped,
      won: this.state.won,
    };
  }

  /** Draws one or three cards; an empty stock recycles the waste pile. */
  draw(): DrawOutcome {
    if (this.state.won) return { kind: 'ignored' };
    if (this.state.stock.length === 0) {
      if (this.state.waste.length === 0) return { kind: 'empty' };
      this.pushHistory();
      const recycled = this.state.waste.length;
      this.state.stock = this.state.waste
        .slice()
        .reverse()
        .map((card) => ({ ...card, faceUp: false }));
      this.state.waste = [];
      this.state.passes += 1;
      this.state.moves += 1;
      return { kind: 'recycle', count: recycled };
    }

    this.pushHistory();
    const count = Math.min(this.mode, this.state.stock.length);
    for (let index = 0; index < count; index += 1) {
      const card = this.state.stock.pop()!;
      this.state.waste.push({ ...card, faceUp: true });
    }
    this.state.moves += 1;
    return { kind: 'draw', count, remaining: this.state.stock.length };
  }

  get canAutoCollect(): boolean {
    if (this.state.won) return false;
    if (this.state.stock.length > 0) return false;
    if (!this.state.tableau.every((column) => column.every((card) => card.faceUp))) return false;
    return this.findAutoSource() !== null;
  }

  /** One card per call so the UI can animate the finish; each step counts as a move. */
  autoCollectStep(): AutoCollectStep | null {
    if (this.state.won) return null;
    if (this.state.stock.length > 0) return null;
    if (!this.state.tableau.every((column) => column.every((card) => card.faceUp))) return null;
    const source = this.findAutoSource();
    if (!source) return null;
    const card =
      source.zone === 'waste'
        ? topCard(this.state.waste)
        : topCard(this.state.tableau[source.column]!);
    if (!card) return null;
    const outcome = this.sendToFoundation(source);
    if (outcome.kind !== 'foundation') return null;
    return {
      card,
      source,
      won: outcome.won,
      completedSuit: outcome.completedSuit,
    };
  }

  undo(): boolean {
    if (this.state.won) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    this.state = cloneState(previous);
    return true;
  }

  restart(random: () => number = this.random): void {
    this.state = cloneState(dealGame(random));
    this.history = [];
  }

  private isColumn(column: number): boolean {
    return Number.isInteger(column) && column >= 0 && column < this.state.tableau.length;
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

  private runFor(source: CardSource): { run: Card[] } | { error: InvalidMoveReason } {
    if (source.zone === 'waste') {
      if (this.state.waste.length === 0) return { error: 'empty-source' };
      return { run: [this.state.waste[this.state.waste.length - 1]!] };
    }
    const column = this.state.tableau[source.column];
    if (!column) return { error: 'out-of-range' };
    if (source.index < 0 || source.index >= column.length) return { error: 'out-of-range' };
    const run = column.slice(source.index);
    if (run.some((card) => !card.faceUp)) return { error: 'face-down' };
    if (!isValidRun(run)) return { error: 'not-a-run' };
    return { run };
  }

  private foundationCardFor(
    source: CardSource,
  ): { card: Card; pileIndex: number } | { error: InvalidFoundationReason } {
    let card: Card | null = null;
    if (source.zone === 'waste') {
      card = topCard(this.state.waste);
      if (!card) return { error: 'empty-source' };
    } else {
      const column = this.state.tableau[source.column];
      if (!column) return { error: 'out-of-range' };
      if (source.index < 0 || source.index >= column.length) return { error: 'out-of-range' };
      if (source.index !== column.length - 1) return { error: 'not-top' };
      card = column[source.index]!;
      if (!card.faceUp) return { error: 'face-down' };
    }
    return { card, pileIndex: SUITS.indexOf(card.suit) };
  }

  private findAutoSource(): CardSource | null {
    if (this.state.waste.length > 0) {
      const source: CardSource = { zone: 'waste' };
      if (this.canSendToFoundation(source)) return source;
    }
    for (let column = 0; column < this.state.tableau.length; column += 1) {
      const pile = this.state.tableau[column]!;
      if (pile.length === 0) continue;
      const source: CardSource = { zone: 'tableau', column, index: pile.length - 1 };
      if (this.canSendToFoundation(source)) return source;
    }
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Persistence helpers                                                 */
/* ------------------------------------------------------------------ */

export interface ModeStats {
  readonly wins: number;
  readonly bestMoves: number | null;
  readonly bestTimeSeconds: number | null;
}

export interface KlondikeStats {
  readonly draw1: ModeStats;
  readonly draw3: ModeStats;
}

export interface WinResult {
  readonly stats: KlondikeStats;
  readonly modeStats: ModeStats;
  readonly firstWin: boolean;
  readonly newBestMoves: boolean;
  readonly newBestTime: boolean;
}

export interface KlondikeSettings {
  readonly drawMode: DrawMode;
}

export const DEFAULT_KLONDIKE_SETTINGS: KlondikeSettings = { drawMode: 1 };

export const EMPTY_MODE_STATS: ModeStats = {
  wins: 0,
  bestMoves: null,
  bestTimeSeconds: null,
};

export function createEmptyStats(): KlondikeStats {
  return { draw1: EMPTY_MODE_STATS, draw3: EMPTY_MODE_STATS };
}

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

function sanitizeModeStats(value: unknown): ModeStats {
  if (!isRecord(value)) return EMPTY_MODE_STATS;
  return {
    wins: toCount(value.wins),
    bestMoves: toPositiveInt(value.bestMoves),
    bestTimeSeconds: toPositiveInt(value.bestTimeSeconds),
  };
}

export function sanitizeStats(value: unknown): KlondikeStats {
  if (!isRecord(value)) return createEmptyStats();
  return {
    draw1: sanitizeModeStats(value.draw1),
    draw3: sanitizeModeStats(value.draw3),
  };
}

export function sanitizeSettings(value: unknown): KlondikeSettings {
  if (!isRecord(value)) return DEFAULT_KLONDIKE_SETTINGS;
  return {
    drawMode: isDrawMode(value.drawMode) ? value.drawMode : DEFAULT_KLONDIKE_SETTINGS.drawMode,
  };
}

export function statsForMode(stats: KlondikeStats, drawMode: DrawMode): ModeStats {
  return drawMode === 3 ? stats.draw3 : stats.draw1;
}

/** Records a win for the given draw mode, keeping the per-mode best moves and time. */
export function recordWin(
  stats: KlondikeStats,
  drawMode: DrawMode,
  moves: number,
  seconds: number,
): WinResult {
  const key: 'draw1' | 'draw3' = drawMode === 3 ? 'draw3' : 'draw1';
  const previous = stats[key];
  const safeMoves = Math.max(1, Math.floor(moves));
  const safeSeconds = Math.max(1, Math.round(seconds));
  const newBestMoves = previous.bestMoves === null || safeMoves < previous.bestMoves;
  const newBestTime = previous.bestTimeSeconds === null || safeSeconds < previous.bestTimeSeconds;
  const modeStats: ModeStats = {
    wins: previous.wins + 1,
    bestMoves: newBestMoves ? safeMoves : previous.bestMoves,
    bestTimeSeconds: newBestTime ? safeSeconds : previous.bestTimeSeconds,
  };
  return {
    stats: key === 'draw3' ? { ...stats, draw3: modeStats } : { ...stats, draw1: modeStats },
    modeStats,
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
