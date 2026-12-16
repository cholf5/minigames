import { MAX_SCORE, type GameSummary } from './engine';

/** Persisted career record stored under `mini-games:bowling:stats`. */
export interface BowlingStats {
  gamesPlayed: number;
  strikes: number;
  spares: number;
}

export const DEFAULT_STATS: BowlingStats = { gamesPlayed: 0, strikes: 0, spares: 0 };
export const MAX_STRIKES = 120;

function toCount(value: unknown, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeStats(raw: unknown): BowlingStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    strikes: toCount(record.strikes, MAX_STRIKES),
    spares: toCount(record.spares, MAX_STRIKES),
  };
}

/** Coerces a stored best game score into a valid bowling total. */
export function sanitizeBest(raw: unknown): number {
  return toCount(raw, MAX_SCORE);
}

/** Add a finished game to the career record. */
export function recordGame(stats: BowlingStats, summary: GameSummary): BowlingStats {
  return {
    gamesPlayed: stats.gamesPlayed + 1,
    strikes: stats.strikes + Math.max(0, Math.floor(summary.strikes)),
    spares: stats.spares + Math.max(0, Math.floor(summary.spares)),
  };
}
