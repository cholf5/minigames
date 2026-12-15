import { SYMBOLS } from './symbols';

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  cols: number;
  rows: number;
  /** Number of pairs on the board. Always cols * rows / 2. */
  pairs: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', cols: 4, rows: 3, pairs: 6 },
  { id: 'normal', label: '普通', cols: 4, rows: 4, pairs: 8 },
  { id: 'hard', label: '困难', cols: 6, rows: 6, pairs: 18 },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

/** Symbol ids in a fixed order; a deck takes the first `pairs` of them. */
export const SYMBOL_IDS: readonly string[] = SYMBOLS.map((symbol) => symbol.id);

export interface Card {
  /** Unique id of this physical card within a deck. */
  id: number;
  /** Symbol id shared by exactly two cards. */
  symbol: string;
}

/**
 * Builds a shuffled deck containing two copies of each of the first `pairs` symbols.
 * Uses Fisher–Yates so every permutation is equally likely when `rng` is uniform.
 */
export function buildDeck(
  pairs: number,
  rng: () => number = Math.random,
  symbols: readonly string[] = SYMBOL_IDS,
): Card[] {
  if (!Number.isInteger(pairs) || pairs < 1) {
    throw new Error(`pairs must be a positive integer, got ${pairs}`);
  }
  if (pairs > symbols.length) {
    throw new Error(`Not enough symbols: need ${pairs}, have ${symbols.length}`);
  }
  const deck: Card[] = [];
  for (let index = 0; index < pairs; index += 1) {
    const symbol = symbols[index]!;
    deck.push({ id: index * 2, symbol });
    deck.push({ id: index * 2 + 1, symbol });
  }
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const raw = Math.floor(rng() * (index + 1));
    const swapIndex = Math.max(0, Math.min(index, raw));
    const current = deck[index]!;
    deck[index] = deck[swapIndex]!;
    deck[swapIndex] = current;
  }
  return deck;
}

export type MemoryStatus = 'playing' | 'won';

export type FlipResult =
  | { kind: 'first'; index: number; symbol: string }
  | {
      kind: 'match';
      indices: [number, number];
      symbol: string;
      matchedPairs: number;
      totalPairs: number;
      won: boolean;
      elapsedMs: number;
    }
  | { kind: 'mismatch'; indices: [number, number]; first: string; second: string }
  | { kind: 'noop'; reason: 'paused' | 'won' | 'locked' | 'invalid' | 'already' };

export interface MemoryEngineOptions {
  difficulty?: DifficultyId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/**
 * Pure state machine for Memory Match.
 *
 * Rules:
 * - Two cards are flipped at a time. Equal symbols stay face up and count as a pair;
 *   unequal symbols stay visible until `hideMismatch()` is called, during which further
 *   flips are locked.
 * - `moves` counts pair attempts (incremented when the second card of a pair is flipped).
 * - The clock starts on the very first flip and stops when the last pair is matched.
 *   `pause(now)` / `resume(now)` freeze the clock and reject flips while paused.
 */
export class MemoryEngine {
  difficulty: DifficultyDef;
  cards: Card[] = [];
  moves = 0;
  status: MemoryStatus = 'playing';
  /** Incremented on every reset so the UI can remount cards without reverse animations. */
  round = 0;
  startedAt: number | null = null;
  endedAt: number | null = null;

  private readonly rng: () => number;
  private readonly matchedIndices = new Set<number>();
  private open: number[] = [];
  private mismatchPair: [number, number] | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: MemoryEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    this.reset();
  }

  get totalPairs(): number {
    return this.difficulty.pairs;
  }

  get matchedCount(): number {
    return this.matchedIndices.size;
  }

  get matchedPairs(): number {
    return this.matchedIndices.size / 2;
  }

  get busy(): boolean {
    return this.mismatchPair !== null;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  isMatched(index: number): boolean {
    return this.matchedIndices.has(index);
  }

  isMismatch(index: number): boolean {
    return this.mismatchPair !== null && this.mismatchPair.includes(index);
  }

  /** True while the card's face is shown (flipped, mismatched, or matched). */
  isFaceUp(index: number): boolean {
    if (this.matchedIndices.has(index)) return true;
    if (this.mismatchPair !== null && this.mismatchPair.includes(index)) return true;
    return this.open.includes(index);
  }

  /** Indices currently face up (one card while choosing, two on a mismatch). */
  faceUpIndices(): number[] {
    const indices = new Set<number>(this.matchedIndices);
    for (const index of this.open) indices.add(index);
    if (this.mismatchPair) {
      indices.add(this.mismatchPair[0]);
      indices.add(this.mismatchPair[1]);
    }
    return [...indices].sort((a, b) => a - b);
  }

  /** Re-deals the current difficulty, clearing moves, clock and pause state. */
  reset(): void {
    this.cards = buildDeck(this.difficulty.pairs, this.rng);
    this.moves = 0;
    this.status = 'playing';
    this.round += 1;
    this.startedAt = null;
    this.endedAt = null;
    this.matchedIndices.clear();
    this.open = [];
    this.mismatchPair = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
  }

  /** Switches to another difficulty and deals a fresh board. */
  setDifficulty(id: DifficultyId): void {
    this.difficulty = getDifficulty(id);
    this.reset();
  }

  /**
   * Flips the card at `index`. Returns what happened so the UI can react.
   * Ignores the flip while paused, finished, resolving a mismatch, or on an invalid card.
   */
  flip(index: number, now: number): FlipResult {
    if (!Number.isInteger(index) || index < 0 || index >= this.cards.length) {
      return { kind: 'noop', reason: 'invalid' };
    }
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status === 'won') return { kind: 'noop', reason: 'won' };
    if (this.mismatchPair !== null) return { kind: 'noop', reason: 'locked' };
    if (this.matchedIndices.has(index) || this.open.includes(index)) {
      return { kind: 'noop', reason: 'already' };
    }

    if (this.startedAt === null) this.startedAt = now;

    const first = this.open[0];
    if (first === undefined) {
      this.open = [index];
      return { kind: 'first', index, symbol: this.cards[index]!.symbol };
    }

    this.open = [first, index];
    this.moves += 1;
    const firstCard = this.cards[first]!;
    const secondCard = this.cards[index]!;

    if (firstCard.symbol === secondCard.symbol) {
      this.matchedIndices.add(first);
      this.matchedIndices.add(index);
      this.open = [];
      const won = this.matchedIndices.size === this.cards.length;
      if (won) {
        this.status = 'won';
        this.endedAt = now;
      }
      return {
        kind: 'match',
        indices: [first, index],
        symbol: firstCard.symbol,
        matchedPairs: this.matchedPairs,
        totalPairs: this.totalPairs,
        won,
        elapsedMs: this.elapsed(now),
      };
    }

    this.mismatchPair = [first, index];
    this.open = [];
    return {
      kind: 'mismatch',
      indices: [first, index],
      first: firstCard.symbol,
      second: secondCard.symbol,
    };
  }

  /** Flips a mismatched pair back face down and unlocks the board. */
  hideMismatch(): [number, number] | null {
    const pair = this.mismatchPair;
    this.mismatchPair = null;
    return pair;
  }

  /** Freezes the clock and blocks flips. Returns false when already paused or finished. */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  /** Resumes the clock without counting the paused interval as play time. */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    // Pausing before the first flip is free: the clock has not started yet.
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** Elapsed play time in milliseconds, excluding paused intervals. */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }
}

/** Best run for one difficulty. Each metric is tracked independently. */
export interface BestRecord {
  bestMoves: number | null;
  bestTimeMs: number | null;
}

export type BestScores = Partial<Record<DifficultyId, BestRecord>>;

export const EMPTY_BEST: BestRecord = Object.freeze({ bestMoves: null, bestTimeMs: null });

/** Validates arbitrary stored JSON into a clean BestScores map. */
export function sanitizeBestScores(value: unknown): BestScores {
  const result: BestScores = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const bestMoves =
      typeof entry.bestMoves === 'number' &&
      Number.isFinite(entry.bestMoves) &&
      entry.bestMoves >= 1
        ? Math.floor(entry.bestMoves)
        : null;
    const bestTimeMs =
      typeof entry.bestTimeMs === 'number' &&
      Number.isFinite(entry.bestTimeMs) &&
      entry.bestTimeMs >= 0
        ? Math.floor(entry.bestTimeMs)
        : null;
    if (bestMoves !== null || bestTimeMs !== null) {
      result[difficulty.id] = { bestMoves, bestTimeMs };
    }
  }
  return result;
}

export interface RunEvaluation {
  /** Updated record after taking the better of the previous record and this run. */
  record: BestRecord;
  newBestMoves: boolean;
  newBestTime: boolean;
}

/**
 * Compares a finished run with the previous best. Fewest moves and shortest time are
 * tracked separately, so a run can break one, both, or neither record.
 */
export function evaluateRun(
  previous: BestRecord | undefined,
  run: { moves: number; timeMs: number },
): RunEvaluation {
  const prev = previous ?? EMPTY_BEST;
  const moves = Math.max(0, Math.floor(run.moves));
  const timeMs = Math.max(0, Math.floor(run.timeMs));
  const newBestMoves = prev.bestMoves === null || moves < prev.bestMoves;
  const newBestTime = prev.bestTimeMs === null || timeMs < prev.bestTimeMs;
  return {
    record: {
      bestMoves: newBestMoves ? moves : prev.bestMoves,
      bestTimeMs: newBestTime ? timeMs : prev.bestTimeMs,
    },
    newBestMoves,
    newBestTime,
  };
}

/** Formats milliseconds as m:ss (or h:mm:ss for runs of an hour or more). */
export function formatTime(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
