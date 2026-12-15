import { RED, YELLOW, type GameStatus, type Player } from './engine';
import { isDifficulty, type Difficulty } from './ai';

export type GameMode = 'ai' | 'pvp';

export interface ConnectFourStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface ConnectFourSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human disc colour in AI mode; red moves first. */
  humanColor: Player;
}

export const DEFAULT_STATS: ConnectFourStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: ConnectFourSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanColor: RED,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): ConnectFourStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): ConnectFourSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanColor: record.humanColor === YELLOW ? YELLOW : RED,
  };
}

export type GameResult = 'win' | 'loss' | 'draw';

export function recordResult(stats: ConnectFourStats, result: GameResult): ConnectFourStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  if (result === 'loss') return { ...stats, losses: stats.losses + 1 };
  return { ...stats, draws: stats.draws + 1 };
}

/** Maps a finished human-vs-AI game to a stat counter result; null while still playing. */
export function classifyAiResult(
  status: GameStatus,
  winner: Player | null,
  humanColor: Player,
): GameResult | null {
  if (status === 'playing') return null;
  if (status === 'draw') return 'draw';
  return winner === humanColor ? 'win' : 'loss';
}
