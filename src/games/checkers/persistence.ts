/**
 * Persistence helpers for checkers: sanitizers for stored stats/settings, result
 * classification and the undo policy. Pure and Node-testable; `Storage` stays in the UI.
 */

import { RED, WHITE, type GameStatus, type Player } from './engine';
import { isDifficulty, type Difficulty } from './ai';

export type GameMode = 'ai' | 'pvp';

export interface CheckersStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface CheckersSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human side in AI mode; red always moves first. */
  humanSide: Player;
  /** Show a suggested move when it is the human's turn. */
  hints: boolean;
}

export const DEFAULT_STATS: CheckersStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: CheckersSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanSide: RED,
  hints: true,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): CheckersStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): CheckersSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanSide: record.humanSide === WHITE ? WHITE : RED,
    hints: typeof record.hints === 'boolean' ? record.hints : DEFAULT_SETTINGS.hints,
  };
}

export type GameResult = 'win' | 'loss' | 'draw';

export function recordResult(stats: CheckersStats, result: GameResult): CheckersStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  if (result === 'loss') return { ...stats, losses: stats.losses + 1 };
  return { ...stats, draws: stats.draws + 1 };
}

/** Maps a finished human-vs-AI game to a stat counter; null while it is still playing. */
export function classifyAiResult(
  status: GameStatus,
  winner: Player | null,
  humanSide: Player,
): GameResult | null {
  if (status === 'playing') return null;
  if (status === 'draw') return 'draw';
  return winner === humanSide ? 'win' : 'loss';
}

interface MovesByPlayer {
  player: Player;
}

/**
 * How many recent moves an undo should remove so it is the human's turn again.
 * - AI mode: back to just before the human's latest move.
 * - Local two-player: one full round (two moves) when possible.
 */
export function undoCountFor(
  history: readonly MovesByPlayer[],
  mode: GameMode,
  humanSide: Player,
): number {
  if (history.length === 0) return 0;
  if (mode === 'pvp') return Math.min(2, history.length);
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.player === humanSide) return history.length - index;
  }
  return 0;
}
