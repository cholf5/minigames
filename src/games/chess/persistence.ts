/**
 * Persistence helpers for chess: sanitizers for stored stats/settings, result
 * classification and the undo policy. Pure and Node-testable; `Storage` stays in the UI.
 */

import { BLACK, WHITE, type Color, type GameStatus } from './engine';
import { isDifficulty, type Difficulty } from './ai';

export type GameMode = 'ai' | 'pvp';

export interface ChessStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface ChessSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human side in AI mode; White always moves first. */
  humanSide: Color;
  /** Show a suggested move when it is the human's turn. */
  hints: boolean;
}

export const DEFAULT_STATS: ChessStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: ChessSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanSide: WHITE,
  hints: false,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): ChessStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): ChessSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanSide: record.humanSide === BLACK ? BLACK : WHITE,
    hints: typeof record.hints === 'boolean' ? record.hints : DEFAULT_SETTINGS.hints,
  };
}

export type GameResult = 'win' | 'loss' | 'draw';

export function recordResult(stats: ChessStats, result: GameResult): ChessStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  if (result === 'loss') return { ...stats, losses: stats.losses + 1 };
  return { ...stats, draws: stats.draws + 1 };
}

/** Maps a finished human-vs-AI game to a stat counter; null while it is still playing. */
export function classifyAiResult(
  status: GameStatus,
  winner: Color | null,
  humanSide: Color,
): GameResult | null {
  if (status === 'playing') return null;
  if (status === 'draw') return 'draw';
  return winner === humanSide ? 'win' : 'loss';
}

interface PlayedMove {
  player: Color;
}

/**
 * How many recent moves an undo should remove so it is the human's turn again.
 * - AI mode: back to just before the human's latest move (usually two plies).
 * - Local two-player: one ply.
 */
export function undoCountFor(
  history: readonly PlayedMove[],
  mode: GameMode,
  humanSide: Color,
): number {
  if (history.length === 0) return 0;
  if (mode === 'pvp') return 1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.player === humanSide) return history.length - index;
  }
  return 0;
}
