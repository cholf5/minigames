/**
 * Persisted record helpers for Basketball (投篮挑战).
 *
 * `best` holds the all-time high score (a plain integer). `stats` keeps career counters
 * and the best combo. Both sanitizers accept untrusted storage data and never throw.
 */

export interface BasketballStats {
  gamesPlayed: number;
  totalMakes: number;
  totalShots: number;
  bestCombo: number;
}

export interface FinishedRound {
  score: number;
  made: number;
  taken: number;
  bestCombo: number;
}

export const DEFAULT_STATS: BasketballStats = {
  gamesPlayed: 0,
  totalMakes: 0,
  totalShots: 0,
  bestCombo: 0,
};

const MAX_BEST = 999_999;
const MAX_COUNT = 1_000_000;

function toCount(value: unknown, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces a stored best score into a non-negative integer. */
export function sanitizeBest(raw: unknown): number {
  return toCount(raw, MAX_BEST);
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeStats(raw: unknown): BasketballStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    totalMakes: toCount(record.totalMakes),
    totalShots: toCount(record.totalShots),
    bestCombo: toCount(record.bestCombo),
  };
}

/** Adds a finished round to the career record without mutating the input. */
export function recordGame(stats: BasketballStats, round: FinishedRound): BasketballStats {
  return {
    gamesPlayed: Math.min(MAX_COUNT, stats.gamesPlayed + 1),
    totalMakes: Math.min(MAX_COUNT, stats.totalMakes + toCount(round.made)),
    totalShots: Math.min(MAX_COUNT, stats.totalShots + toCount(round.taken)),
    bestCombo: Math.max(stats.bestCombo, toCount(round.bestCombo)),
  };
}
