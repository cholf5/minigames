import type { RunSummary } from './engine';

/** Persisted career record stored under `mini-games:darts:stats`. */
export interface DartsStats {
  gamesPlayed: number;
  bestDart: number;
  bullseyes: number;
}

export const DEFAULT_STATS: DartsStats = { gamesPlayed: 0, bestDart: 0, bullseyes: 0 };

function toCount(value: unknown, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces untrusted storage data into a valid stats record. */
export function sanitizeStats(raw: unknown): DartsStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    bestDart: toCount(record.bestDart, 180),
    bullseyes: toCount(record.bullseyes),
  };
}

/** Coerces a stored best score into a non-negative integer. */
export function sanitizeBest(raw: unknown): number {
  return toCount(raw, 10_000);
}

/** Adds a finished run to the career record. */
export function recordRun(stats: DartsStats, summary: RunSummary): DartsStats {
  return {
    gamesPlayed: stats.gamesPlayed + 1,
    bestDart: Math.max(stats.bestDart, toCount(summary.bestDart, 180)),
    bullseyes: stats.bullseyes + toCount(summary.bullseyes),
  };
}
