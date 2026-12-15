import type { PlayerSide } from './engine';

/** Persisted player record stored under `mini-games:table-tennis:stats`. */
export interface GameStats {
  wins: number;
  losses: number;
  longestRally: number;
}

export const DEFAULT_STATS: GameStats = { wins: 0, losses: 0, longestRally: 0 };

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1_000_000, Math.floor(value)));
}

/** Coerces untrusted storage data into a valid stats record. */
export function sanitizeStats(raw: unknown): GameStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  return {
    wins: toCount(record.wins),
    losses: toCount(record.losses),
    longestRally: toCount(record.longestRally),
  };
}

export function updateLongestRally(stats: GameStats, rally: number): GameStats {
  const value = toCount(rally);
  if (value <= stats.longestRally) return stats;
  return { ...stats, longestRally: value };
}

export function recordMatchResult(stats: GameStats, winner: PlayerSide): GameStats {
  return winner === 'player'
    ? { ...stats, wins: stats.wins + 1 }
    : { ...stats, losses: stats.losses + 1 };
}
