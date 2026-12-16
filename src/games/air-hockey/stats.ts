import type { PlayerSide } from './engine';

/** Persisted player record, stored under `mini-games:air-hockey:stats`. */
export interface AirHockeyStats {
  wins: number;
  losses: number;
  /** Current winning streak (reset by a loss). */
  streak: number;
  /** Best winning streak ever reached. */
  bestStreak: number;
}

export const DEFAULT_STATS: AirHockeyStats = {
  wins: 0,
  losses: 0,
  streak: 0,
  bestStreak: 0,
};

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1_000_000, Math.floor(value)));
}

/** Coerces untrusted storage data into a valid stats record. */
export function sanitizeStats(raw: unknown): AirHockeyStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  const streak = toCount(record.streak);
  return {
    wins: toCount(record.wins),
    losses: toCount(record.losses),
    streak,
    bestStreak: Math.max(streak, toCount(record.bestStreak)),
  };
}

/** Applies one finished match: wins extend the streak, losses reset it. */
export function recordMatchResult(stats: AirHockeyStats, winner: PlayerSide): AirHockeyStats {
  if (winner !== 'player') {
    return { ...stats, losses: stats.losses + 1, streak: 0 };
  }
  const streak = stats.streak + 1;
  return {
    ...stats,
    wins: stats.wins + 1,
    streak,
    bestStreak: Math.max(stats.bestStreak, streak),
  };
}
