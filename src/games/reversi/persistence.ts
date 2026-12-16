/**
 * Persistence helpers for Reversi: sanitised stats/settings and result classification.
 * Kept pure so the shapes can be unit-tested without localStorage.
 */

import { BLACK, WHITE, type GameResult, type Player } from './engine';
import { isDifficulty, type Difficulty } from './ai';

export type GameMode = 'ai' | 'pvp';

export interface ReversiStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface ReversiSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human disc colour in AI mode; black moves first. */
  humanColor: Player;
  /** Show legal-move dots for the side to move. */
  hints: boolean;
}

export type ResultKind = 'win' | 'loss' | 'draw';

export const DEFAULT_STATS: ReversiStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: ReversiSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanColor: BLACK,
  hints: true,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): ReversiStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): ReversiSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanColor: record.humanColor === WHITE ? WHITE : BLACK,
    hints: typeof record.hints === 'boolean' ? record.hints : DEFAULT_SETTINGS.hints,
  };
}

export function recordResult(stats: ReversiStats, result: ResultKind): ReversiStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  if (result === 'loss') return { ...stats, losses: stats.losses + 1 };
  return { ...stats, draws: stats.draws + 1 };
}

/** Maps a finished human-vs-AI game to a counter result; null while still playing. */
export function classifyAiResult(winner: GameResult | null, humanColor: Player): ResultKind | null {
  if (winner === null) return null;
  if (winner === 'draw') return 'draw';
  return winner === humanColor ? 'win' : 'loss';
}
