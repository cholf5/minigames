/**
 * Persistence helpers for hex-board: records per difficulty and side, total games,
 * current/best win streak and settings. Pure and Node-testable; the actual Storage
 * reads and writes stay in the UI layer.
 */

import { isDifficulty, type Difficulty } from './ai';
import {
  DEFAULT_BOARD_SIZE,
  FIRST_PLAYER,
  SECOND_PLAYER,
  isBoardSize,
  type BoardSize,
  type GameStatus,
  type Player,
} from './engine';

/** Which side of the board the human chose: first = player 1 (星蓝, left-right). */
export type Side = 'first' | 'second';
export type GameResult = 'win' | 'loss';

export interface RecordStats {
  wins: number;
  losses: number;
}

export interface HexBoardStats {
  byDifficulty: Record<Difficulty, Record<Side, RecordStats>>;
  gamesPlayed: number;
  currentStreak: number;
  bestStreak: number;
}

export interface HexBoardSettings {
  difficulty: Difficulty;
  side: Side;
  size: BoardSize;
}

export const DIFFICULTY_IDS: readonly Difficulty[] = ['easy', 'normal', 'hard'];
export const SIDE_IDS: readonly Side[] = ['first', 'second'];
const MAX_STORED_COUNT = 1_000_000;

export const DEFAULT_SETTINGS: HexBoardSettings = {
  difficulty: 'normal',
  side: 'first',
  size: DEFAULT_BOARD_SIZE,
};

export function isSide(value: unknown): value is Side {
  return value === 'first' || value === 'second';
}

export function humanPlayerForSide(side: Side): Player {
  return side === 'first' ? FIRST_PLAYER : SECOND_PLAYER;
}

export function sideForPlayer(player: Player): Side {
  return player === FIRST_PLAYER ? 'first' : 'second';
}

function emptyRecord(): RecordStats {
  return { wins: 0, losses: 0 };
}

function emptySidePair(): Record<Side, RecordStats> {
  return { first: emptyRecord(), second: emptyRecord() };
}

export function createDefaultStats(): HexBoardStats {
  return {
    byDifficulty: {
      easy: emptySidePair(),
      normal: emptySidePair(),
      hard: emptySidePair(),
    },
    gamesPlayed: 0,
    currentStreak: 0,
    bestStreak: 0,
  };
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), MAX_STORED_COUNT);
}

function sanitizeRecord(value: unknown): RecordStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyRecord();
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/** Cleans unknown stored stats; anything malformed falls back to safe defaults. */
export function sanitizeStats(value: unknown): HexBoardStats {
  const defaults = createDefaultStats();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const record = value as Record<string, unknown>;
  const source = asRecord(record.byDifficulty);

  const byDifficulty: Record<Difficulty, Record<Side, RecordStats>> = {
    easy: emptySidePair(),
    normal: emptySidePair(),
    hard: emptySidePair(),
  };
  let recorded = 0;
  for (const difficulty of DIFFICULTY_IDS) {
    const pair = asRecord(source[difficulty]);
    for (const side of SIDE_IDS) {
      const entry = sanitizeRecord(pair[side]);
      byDifficulty[difficulty][side] = entry;
      recorded += entry.wins + entry.losses;
    }
  }
  recorded = Math.min(recorded, MAX_STORED_COUNT);

  const gamesPlayed = Math.max(sanitizeCount(record.gamesPlayed), recorded);
  const currentStreak = sanitizeCount(record.currentStreak);
  const bestStreak = Math.max(sanitizeCount(record.bestStreak), currentStreak);
  return { byDifficulty, gamesPlayed, currentStreak, bestStreak };
}

export function sanitizeSettings(value: unknown): HexBoardSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    side: isSide(record.side) ? record.side : DEFAULT_SETTINGS.side,
    size: isBoardSize(record.size) ? record.size : DEFAULT_SETTINGS.size,
  };
}

export function recordFor(stats: HexBoardStats, difficulty: Difficulty, side: Side): RecordStats {
  return stats.byDifficulty[difficulty][side];
}

/** Maps a finished game to a human result; null while still playing. Hex has no draws. */
export function classifyHumanResult(
  status: GameStatus,
  winner: Player | null,
  humanPlayer: Player,
): GameResult | null {
  if (status === 'playing') return null;
  return winner === humanPlayer ? 'win' : 'loss';
}

/**
 * Records one finished game for `difficulty` + `side` without mutating the input.
 * A win extends the current streak and may raise the best streak; a loss resets the
 * current streak but keeps the best one.
 */
export function recordResult(
  stats: HexBoardStats,
  difficulty: Difficulty,
  side: Side,
  result: GameResult,
): HexBoardStats {
  const base = sanitizeStats(stats);
  const current = base.byDifficulty[difficulty][side];
  const updated: RecordStats =
    result === 'win'
      ? { ...current, wins: Math.min(current.wins + 1, MAX_STORED_COUNT) }
      : { ...current, losses: Math.min(current.losses + 1, MAX_STORED_COUNT) };
  const currentStreak = result === 'win' ? Math.min(base.currentStreak + 1, MAX_STORED_COUNT) : 0;
  const bestStreak = Math.max(base.bestStreak, currentStreak);
  return {
    byDifficulty: {
      ...base.byDifficulty,
      [difficulty]: {
        ...base.byDifficulty[difficulty],
        [side]: updated,
      },
    },
    gamesPlayed: Math.min(base.gamesPlayed + 1, MAX_STORED_COUNT),
    currentStreak,
    bestStreak,
  };
}
