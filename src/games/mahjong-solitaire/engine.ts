/**
 * Pure rules for Mahjong Solitaire (麻将纸牌).
 *
 * Tiles sit on a layered half-unit grid. A tile can be picked when nothing covers it from
 * above and at least one of its two long sides is free — the classic mahjong-solitaire
 * "free tile" rule. Two free tiles with the same face are removed together; clearing the
 * whole board wins.
 *
 * Boards are dealt backwards: tiles are paired off while simulating removals, so every
 * deal is guaranteed to have a winning order. The leftover tiles can be re-shuffled with
 * the same guarantee. Everything in this module is DOM-free and runs in Node.
 */

import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_IDS,
  buildSlots,
  sanitizeDifficulty,
  type DifficultyId,
  type Slot,
} from './layouts';
import { BONUS_SYMBOL_IDS, MAIN_SYMBOL_IDS } from './symbols';

export const TILE_SIZE = 2;
export const HINTS_PER_ROUND = 3;
export const MANUAL_SHUFFLES_PER_ROUND = 3;
const DEAL_ATTEMPTS = 40;

export interface PositionedTile extends Slot {
  readonly id: number;
}

export interface Tile extends PositionedTile {
  readonly symbol: string;
}

export interface TilePair {
  readonly a: Tile;
  readonly b: Tile;
}

/** True when no remaining tile covers `tile` from above and one long side is open. */
export function isTileFree(tile: PositionedTile, tiles: readonly PositionedTile[]): boolean {
  let leftBlocked = false;
  let rightBlocked = false;
  for (const other of tiles) {
    if (other.id === tile.id) continue;
    if (Math.abs(other.y - tile.y) >= TILE_SIZE) continue;
    if (other.z > tile.z) {
      if (Math.abs(other.x - tile.x) < TILE_SIZE) return false;
      continue;
    }
    if (other.z !== tile.z) continue;
    const offset = other.x - tile.x;
    if (offset === -TILE_SIZE) leftBlocked = true;
    else if (offset === TILE_SIZE) rightBlocked = true;
  }
  return !(leftBlocked && rightBlocked);
}

/** All currently selectable tiles, ordered by slot id. */
export function freeTiles(tiles: readonly Tile[]): readonly Tile[] {
  return tiles.filter((tile) => isTileFree(tile, tiles));
}

function randomIndex(length: number, random: () => number): number {
  if (length <= 1) return 0;
  const value = random();
  const clamped = Number.isFinite(value) ? Math.min(0.999999, Math.max(0, value)) : 0;
  return Math.floor(clamped * length);
}

function shuffleArray<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = randomIndex(index + 1, random);
    const value = result[index]!;
    result[index] = result[swap]!;
    result[swap] = value;
  }
  return result;
}

function pickTwo(
  pool: readonly PositionedTile[],
  random: () => number,
): readonly [PositionedTile, PositionedTile] {
  const firstIndex = randomIndex(pool.length, random);
  const first = pool[firstIndex]!;
  const rest = pool.filter((_, index) => index !== firstIndex);
  return [first, rest[randomIndex(rest.length, random)]!];
}

/**
 * Pair symbols for a deal: every standard kind is worth two pairs (four copies, like a
 * real set), every flower / season one pair. Only as many pairs as the layout needs are
 * kept, and their order is shuffled.
 */
export function buildPairUnits(pairCount: number, random: () => number = Math.random): string[] {
  const units: string[] = [];
  for (const id of MAIN_SYMBOL_IDS) {
    units.push(id, id);
  }
  for (const id of BONUS_SYMBOL_IDS) {
    units.push(id);
  }
  const shuffled = shuffleArray(units, random);
  const picked = shuffled.slice(0, Math.max(0, pairCount));
  let cursor = 0;
  while (picked.length < pairCount) {
    picked.push(MAIN_SYMBOL_IDS[cursor % MAIN_SYMBOL_IDS.length]!);
    cursor += 1;
  }
  return picked;
}

function tryAssignPairs(
  positioned: readonly PositionedTile[],
  pairSymbols: readonly string[],
  random: () => number,
): BoardGeneration | null {
  const remaining = [...positioned];
  const symbols = new Map<number, string>();
  const solution: [number, number][] = [];

  for (let pairIndex = 0; pairIndex < pairSymbols.length; pairIndex += 1) {
    const free = remaining.filter((tile) => isTileFree(tile, remaining));
    if (free.length < 2) return null;

    // Peel the highest layer first so supporting tiles are never stranded underneath.
    const highest = free.reduce((max, tile) => Math.max(max, tile.z), -1);
    const top = free.filter((tile) => tile.z === highest);
    let first: PositionedTile;
    let second: PositionedTile;
    if (top.length >= 2) {
      [first, second] = pickTwo(top, random);
    } else {
      first = top[0]!;
      const rest = free.filter((tile) => tile.id !== first.id);
      second = rest[randomIndex(rest.length, random)]!;
    }
    if (first.id === second.id) return null;

    const symbol = pairSymbols[pairIndex]!;
    symbols.set(first.id, symbol);
    symbols.set(second.id, symbol);
    solution.push([first.id, second.id]);

    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const id = remaining[index]!.id;
      if (id === first.id || id === second.id) remaining.splice(index, 1);
    }
  }

  const tiles: Tile[] = positioned.map((tile) => ({
    ...tile,
    symbol: symbols.get(tile.id) ?? pairSymbols[0]!,
  }));
  return { tiles, solution };
}

export interface BoardGeneration {
  readonly tiles: readonly Tile[];
  /** A guaranteed winning order: both ids of each pair are free when it is removed. */
  readonly solution: readonly (readonly [number, number])[];
}

/** Deals a fresh board whose symbols make every pair removable in some order. */
export function generateBoard(
  difficulty: DifficultyId = DEFAULT_DIFFICULTY,
  random: () => number = Math.random,
): BoardGeneration {
  const slots = buildSlots(difficulty);
  const pairCount = Math.floor(slots.length / 2);
  if (pairCount * 2 !== slots.length) {
    throw new Error('Mahjong layout tile count must be even');
  }
  const pairSymbols = buildPairUnits(pairCount, random);
  const positioned: PositionedTile[] = slots.map((slot, index) => ({ id: index, ...slot }));

  for (let attempt = 0; attempt < DEAL_ATTEMPTS; attempt += 1) {
    const board = tryAssignPairs(positioned, pairSymbols, random);
    if (board) return board;
  }

  // Defensive last resort (never hit by the built-in layouts): deal in slot order.
  const symbols = shuffleArray(
    pairSymbols.flatMap((symbol) => [symbol, symbol]),
    random,
  );
  const tiles = positioned.map((tile, index) => ({
    ...tile,
    symbol: symbols[index] ?? pairSymbols[0]!,
  }));
  return { tiles, solution: [] };
}

/** Re-deals the remaining symbols with the same "always solvable" guarantee. */
export function shuffleRemainingSymbols(
  tiles: readonly Tile[],
  random: () => number = Math.random,
): readonly Tile[] | null {
  if (tiles.length < 2) return null;
  const counts = new Map<string, number>();
  for (const tile of tiles) {
    counts.set(tile.symbol, (counts.get(tile.symbol) ?? 0) + 1);
  }
  const units: string[] = [];
  for (const [symbol, count] of counts) {
    if (count % 2 !== 0) return null;
    for (let index = 0; index < count / 2; index += 1) units.push(symbol);
  }
  const pairSymbols = shuffleArray(units, random);
  const positioned: PositionedTile[] = tiles.map(({ id, x, y, z }) => ({ id, x, y, z }));
  for (let attempt = 0; attempt < DEAL_ATTEMPTS; attempt += 1) {
    const board = tryAssignPairs(positioned, pairSymbols, random);
    if (board) return board.tiles;
  }
  return null;
}

/**
 * The first available pair among free tiles, or a random one when `random` is supplied.
 * Used by hints and by the dead-end check after a match.
 */
export function findAvailablePair(
  tiles: readonly Tile[],
  random: () => number = Math.random,
): TilePair | null {
  const free = tiles.filter((tile) => isTileFree(tile, tiles)).sort((a, b) => a.id - b.id);
  if (free.length < 2) return null;
  const bySymbol = new Map<string, Tile[]>();
  for (const tile of free) {
    const list = bySymbol.get(tile.symbol);
    if (list) list.push(tile);
    else bySymbol.set(tile.symbol, [tile]);
  }
  const pairs: TilePair[] = [];
  for (const list of bySymbol.values()) {
    for (let index = 0; index + 1 < list.length; index += 2) {
      pairs.push({ a: list[index]!, b: list[index + 1]! });
    }
  }
  if (pairs.length === 0) return null;
  return pairs[randomIndex(pairs.length, random)]!;
}

export type EngineStatus = 'playing' | 'won';

export type SelectOutcome =
  | { readonly kind: 'ignored' }
  | { readonly kind: 'blocked'; readonly tile: Tile }
  | { readonly kind: 'first'; readonly tile: Tile }
  | { readonly kind: 'deselect'; readonly tile: Tile }
  | { readonly kind: 'mismatch'; readonly first: Tile; readonly second: Tile }
  | {
      readonly kind: 'match';
      readonly first: Tile;
      readonly second: Tile;
      readonly symbol: string;
      readonly remaining: number;
      readonly won: boolean;
      readonly autoShuffled: boolean;
      readonly elapsedMs: number;
    };

export interface MahjongEngineOptions {
  readonly difficulty?: DifficultyId;
  readonly random?: () => number;
  /** Injected starting board, used by tests and restores. Generated when omitted. */
  readonly tiles?: readonly Tile[];
}

export class MahjongEngine {
  private difficultyId: DifficultyId;
  private readonly random: () => number;
  private board: Tile[];
  private totalCount: number;
  private selectedId: number | null = null;
  private hintsLeft = HINTS_PER_ROUND;
  private shufflesLeft = MANUAL_SHUFFLES_PER_ROUND;
  private statusValue: EngineStatus = 'playing';
  private moves = 0;
  private startedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private endedAt: number | null = null;

  constructor(options: MahjongEngineOptions = {}) {
    this.difficultyId = sanitizeDifficulty(options.difficulty);
    this.random = options.random ?? Math.random;
    if (options.tiles && options.tiles.length > 0) {
      this.board = options.tiles.map((tile) => ({ ...tile }));
    } else {
      const board = generateBoard(this.difficultyId, this.random);
      this.board = [...board.tiles];
    }
    this.totalCount = this.board.length;
  }

  get difficulty(): DifficultyId {
    return this.difficultyId;
  }

  get tiles(): readonly Tile[] {
    return this.board;
  }

  get totalTiles(): number {
    return this.totalCount;
  }

  get remainingCount(): number {
    return this.board.length;
  }

  get selected(): Tile | null {
    if (this.selectedId === null) return null;
    return this.board.find((tile) => tile.id === this.selectedId) ?? null;
  }

  get hintsRemaining(): number {
    return this.hintsLeft;
  }

  get shufflesRemaining(): number {
    return this.shufflesLeft;
  }

  get movesMade(): number {
    return this.moves;
  }

  get status(): EngineStatus {
    return this.statusValue;
  }

  get won(): boolean {
    return this.statusValue === 'won';
  }

  /** Number of tiles that are selectable right now (useful for tests and HUD hints). */
  get freeCount(): number {
    return freeTiles(this.board).length;
  }

  hasAvailablePair(): boolean {
    return findAvailablePair(this.board) !== null;
  }

  /** Starts the clock on the first meaningful action; later calls keep the start time. */
  begin(now: number): void {
    if (this.startedAt === null && this.statusValue === 'playing') this.startedAt = now;
  }

  pause(now: number): void {
    if (this.startedAt === null || this.statusValue !== 'playing' || this.pausedAt !== null) return;
    this.pausedAt = now;
  }

  resume(now: number): void {
    if (this.pausedAt === null) return;
    this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    this.pausedAt = null;
  }

  /** Freezes the clock on the winning pair. */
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

  select(id: number, now: number): SelectOutcome {
    if (this.statusValue !== 'playing') return { kind: 'ignored' };
    const tile = this.board.find((item) => item.id === id);
    if (!tile) return { kind: 'ignored' };
    if (!isTileFree(tile, this.board)) return { kind: 'blocked', tile };

    this.begin(now);

    if (this.selectedId === null) {
      this.selectedId = tile.id;
      return { kind: 'first', tile };
    }
    if (this.selectedId === tile.id) {
      this.selectedId = null;
      return { kind: 'deselect', tile };
    }

    const first = this.board.find((item) => item.id === this.selectedId) ?? null;
    this.selectedId = null;
    if (first === null) {
      this.selectedId = tile.id;
      return { kind: 'first', tile };
    }
    if (first.symbol !== tile.symbol) {
      return { kind: 'mismatch', first, second: tile };
    }

    this.board = this.board.filter((item) => item.id !== first.id && item.id !== tile.id);
    this.moves += 1;
    const remaining = this.board.length;
    const won = remaining === 0;
    let autoShuffled = false;
    if (won) {
      this.statusValue = 'won';
      this.finish(now);
    } else if (findAvailablePair(this.board) === null) {
      autoShuffled = this.reshuffle();
    }

    return {
      kind: 'match',
      first,
      second: tile,
      symbol: first.symbol,
      remaining,
      won,
      autoShuffled,
      elapsedMs: this.elapsed(now),
    };
  }

  /** Highlights a matching free pair and spends one hint. */
  hint(now: number): TilePair | null {
    if (this.statusValue !== 'playing' || this.hintsLeft <= 0) return null;
    const pair = findAvailablePair(this.board, this.random);
    if (!pair) return null;
    this.hintsLeft -= 1;
    this.begin(now);
    return pair;
  }

  /** Re-deals the remaining tiles; returns false when no shuffle was possible. */
  shuffle(now: number): boolean {
    if (this.statusValue !== 'playing' || this.shufflesLeft <= 0 || this.board.length < 2) {
      return false;
    }
    if (!this.reshuffle()) return false;
    this.shufflesLeft -= 1;
    this.begin(now);
    return true;
  }

  /** Starts over with a fresh deal, keeping (or replacing) the difficulty. */
  restart(difficulty: DifficultyId = this.difficultyId): void {
    const next = sanitizeDifficulty(difficulty);
    const board = generateBoard(next, this.random);
    this.difficultyId = next;
    this.board = [...board.tiles];
    this.totalCount = this.board.length;
    this.selectedId = null;
    this.hintsLeft = HINTS_PER_ROUND;
    this.shufflesLeft = MANUAL_SHUFFLES_PER_ROUND;
    this.statusValue = 'playing';
    this.moves = 0;
    this.startedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.endedAt = null;
  }

  setDifficulty(difficulty: DifficultyId): void {
    this.restart(difficulty);
  }

  private reshuffle(): boolean {
    const next = shuffleRemainingSymbols(this.board, this.random);
    if (!next) return false;
    this.board = [...next].sort((a, b) => a.id - b.id);
    this.selectedId = null;
    return true;
  }
}

export interface BestRecord {
  readonly bestMs: number;
  readonly wins: number;
}

export type BestRecords = Readonly<Partial<Record<DifficultyId, BestRecord>>>;

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

/** Drops corrupt or legacy saved records while keeping every valid difficulty. */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: Partial<Record<DifficultyId, BestRecord>> = {};
  if (!isRecordObject(value)) return result;
  for (const id of DIFFICULTY_IDS) {
    const entry = value[id];
    if (!isRecordObject(entry)) continue;
    const bestMs = toCount(entry.bestMs);
    const wins = toCount(entry.wins);
    if (bestMs === null || wins === null) continue;
    result[id] = { bestMs, wins };
  }
  return result;
}

export interface BestEvaluation {
  readonly records: BestRecords;
  readonly record: BestRecord;
  readonly isNewBest: boolean;
}

/** Adds a win and keeps the fastest time for one difficulty. */
export function evaluateBestResult(
  records: BestRecords,
  difficulty: DifficultyId,
  elapsedMs: number,
): BestEvaluation {
  const time = toCount(elapsedMs) ?? 0;
  const current = records[difficulty];
  const isNewBest = current === undefined || time < current.bestMs;
  const record: BestRecord = {
    bestMs: current === undefined ? time : Math.min(current.bestMs, time),
    wins: (current?.wins ?? 0) + 1,
  };
  return { records: { ...records, [difficulty]: record }, record, isNewBest };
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

export {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  LAYOUTS,
  buildSlots,
  difficultyBounds,
  getLayout,
  isDifficultyId,
  layoutBounds,
  sanitizeDifficulty,
} from './layouts';
export type { DifficultyId, LayoutBounds, LayoutDef, Slot } from './layouts';
