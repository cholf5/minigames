/**
 * Persistence helpers for dominoes: per-difficulty win/loss/draw records, streaks and
 * settings sanitizers. Pure and Node-testable; `Storage` stays in the UI layer.
 */

import { DIFFICULTY_IDS, isDifficulty, type Difficulty } from './ai';
import type { GameState } from './engine';

export interface DifficultyRecord {
  wins: number;
  losses: number;
  draws: number;
  /** Total finished games at this difficulty (wins + losses + draws). */
  games: number;
  /** Current consecutive-win streak. */
  streak: number;
  bestStreak: number;
}

export interface DominoesStats {
  byDifficulty: Record<Difficulty, DifficultyRecord>;
}

export interface DominoesSettings {
  difficulty: Difficulty;
  hints: boolean;
}

export type GameResult = 'win' | 'loss' | 'draw';

export function emptyRecord(): DifficultyRecord {
  return { wins: 0, losses: 0, draws: 0, games: 0, streak: 0, bestStreak: 0 };
}

export function defaultStats(): DominoesStats {
  return {
    byDifficulty: {
      easy: emptyRecord(),
      normal: emptyRecord(),
      hard: emptyRecord(),
    },
  };
}

export const DEFAULT_SETTINGS: DominoesSettings = {
  difficulty: 'normal',
  hints: true,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeRecord(value: unknown): DifficultyRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyRecord();
  const record = value as Record<string, unknown>;
  const wins = sanitizeCount(record.wins);
  const losses = sanitizeCount(record.losses);
  const draws = sanitizeCount(record.draws);
  const streak = Math.min(sanitizeCount(record.streak), wins);
  const bestStreak = Math.min(Math.max(sanitizeCount(record.bestStreak), streak), wins);
  return {
    wins,
    losses,
    draws,
    games: wins + losses + draws,
    streak,
    bestStreak,
  };
}

export function sanitizeStats(value: unknown): DominoesStats {
  const stats = defaultStats();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return stats;
  const byDifficulty = (value as Record<string, unknown>).byDifficulty;
  if (!byDifficulty || typeof byDifficulty !== 'object' || Array.isArray(byDifficulty)) {
    return stats;
  }
  const record = byDifficulty as Record<string, unknown>;
  for (const difficulty of DIFFICULTY_IDS) {
    stats.byDifficulty[difficulty] = sanitizeRecord(record[difficulty]);
  }
  return stats;
}

export function sanitizeSettings(value: unknown): DominoesSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    hints: typeof record.hints === 'boolean' ? record.hints : DEFAULT_SETTINGS.hints,
  };
}

/** Records a finished game for one difficulty without mutating the input. */
export function recordResult(
  stats: DominoesStats,
  difficulty: Difficulty,
  result: GameResult,
): DominoesStats {
  const current = stats.byDifficulty[difficulty];
  let next: DifficultyRecord;
  if (result === 'win') {
    const streak = current.streak + 1;
    next = {
      ...current,
      wins: current.wins + 1,
      streak,
      bestStreak: Math.max(current.bestStreak, streak),
    };
  } else if (result === 'loss') {
    next = { ...current, losses: current.losses + 1, streak: 0 };
  } else {
    next = { ...current, draws: current.draws + 1, streak: 0 };
  }
  next = { ...next, games: next.wins + next.losses + next.draws };
  return { byDifficulty: { ...stats.byDifficulty, [difficulty]: next } };
}

/** Maps a finished game to a human result; null while the round is still running. */
export function classifyResult(
  state: GameState,
  human: 'player' | 'ai' = 'player',
): GameResult | null {
  if (state.status === 'playing') return null;
  if (state.winner === null) return 'draw';
  return state.winner === human ? 'win' : 'loss';
}

export function totalGames(stats: DominoesStats): number {
  let total = 0;
  for (const difficulty of DIFFICULTY_IDS) total += stats.byDifficulty[difficulty].games;
  return total;
}
