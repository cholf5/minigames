/**
 * Persistence helpers for nine-morris: per-difficulty win/loss/draw records, total games,
 * current/best win streak and settings. Pure and Node-testable; the actual Storage reads
 * and writes stay in the UI layer.
 */

import { isDifficulty, type Difficulty } from './ai';
import type { GameStatus, Player } from './engine';

export type GameResult = 'win' | 'loss' | 'draw';

export interface DifficultyStats {
  wins: number;
  losses: number;
  draws: number;
}

export interface NineMorrisStats {
  byDifficulty: Record<Difficulty, DifficultyStats>;
  gamesPlayed: number;
  currentStreak: number;
  bestStreak: number;
}

export interface NineMorrisSettings {
  difficulty: Difficulty;
}

export const DIFFICULTY_IDS: readonly Difficulty[] = ['easy', 'normal', 'hard'];
const MAX_STORED_COUNT = 1_000_000;

export const DEFAULT_SETTINGS: NineMorrisSettings = {
  difficulty: 'normal',
};

function emptyDifficulty(): DifficultyStats {
  return { wins: 0, losses: 0, draws: 0 };
}

export function createDefaultStats(): NineMorrisStats {
  return {
    byDifficulty: {
      easy: emptyDifficulty(),
      normal: emptyDifficulty(),
      hard: emptyDifficulty(),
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

function sanitizeDifficultyStats(value: unknown): DifficultyStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyDifficulty();
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

/** Cleans unknown stored stats; anything malformed falls back to safe defaults. */
export function sanitizeStats(value: unknown): NineMorrisStats {
  const defaults = createDefaultStats();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const record = value as Record<string, unknown>;
  const source =
    record.byDifficulty &&
    typeof record.byDifficulty === 'object' &&
    !Array.isArray(record.byDifficulty)
      ? (record.byDifficulty as Record<string, unknown>)
      : {};

  const byDifficulty: Record<Difficulty, DifficultyStats> = {
    easy: sanitizeDifficultyStats(source.easy),
    normal: sanitizeDifficultyStats(source.normal),
    hard: sanitizeDifficultyStats(source.hard),
  };
  let recorded = 0;
  for (const id of DIFFICULTY_IDS) {
    const entry = byDifficulty[id];
    recorded += entry.wins + entry.losses + entry.draws;
  }
  recorded = Math.min(recorded, MAX_STORED_COUNT);

  const gamesPlayed = Math.max(sanitizeCount(record.gamesPlayed), recorded);
  const currentStreak = sanitizeCount(record.currentStreak);
  const bestStreak = Math.max(sanitizeCount(record.bestStreak), currentStreak);
  return { byDifficulty, gamesPlayed, currentStreak, bestStreak };
}

export function sanitizeSettings(value: unknown): NineMorrisSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
  };
}

/** Maps a finished human-vs-AI game to a stat counter; null while still playing. */
export function classifyHumanResult(
  status: GameStatus,
  winner: Player | null,
  humanSide: Player,
): GameResult | null {
  if (status === 'playing') return null;
  if (status === 'draw') return 'draw';
  return winner === humanSide ? 'win' : 'loss';
}

/**
 * Records one finished game for `difficulty` without mutating the input. A win extends
 * the current streak and may raise the best streak; a loss or draw resets the current
 * streak but keeps the best one.
 */
export function recordResult(
  stats: NineMorrisStats,
  difficulty: Difficulty,
  result: GameResult,
): NineMorrisStats {
  const base = sanitizeStats(stats);
  const current = base.byDifficulty[difficulty];
  const updated: DifficultyStats =
    result === 'win'
      ? { ...current, wins: Math.min(current.wins + 1, MAX_STORED_COUNT) }
      : result === 'loss'
        ? { ...current, losses: Math.min(current.losses + 1, MAX_STORED_COUNT) }
        : { ...current, draws: Math.min(current.draws + 1, MAX_STORED_COUNT) };

  const currentStreak = result === 'win' ? Math.min(base.currentStreak + 1, MAX_STORED_COUNT) : 0;
  const bestStreak = Math.max(base.bestStreak, currentStreak);
  return {
    byDifficulty: { ...base.byDifficulty, [difficulty]: updated },
    gamesPlayed: Math.min(base.gamesPlayed + 1, MAX_STORED_COUNT),
    currentStreak,
    bestStreak,
  };
}
