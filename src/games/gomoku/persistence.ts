import { BLACK, WHITE, type GameStatus, type Player } from './engine';
import { isDifficulty, type Difficulty } from './ai';

export type GameMode = 'ai' | 'pvp';

export interface GomokuStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface GomokuSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human stone colour in AI mode; black moves first. */
  humanColor: Player;
}

export const DEFAULT_STATS: GomokuStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: GomokuSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanColor: BLACK,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): GomokuStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): GomokuSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanColor: record.humanColor === WHITE ? WHITE : BLACK,
  };
}

export type GameResult = 'win' | 'loss' | 'draw';

export function recordResult(stats: GomokuStats, result: GameResult): GomokuStats {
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
