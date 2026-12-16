/** Persisted records for Pool (台球挑战). Key prefix: `mini-games:pool:`. */

export interface PoolStats {
  gamesPlayed: number;
  fouls: number;
}

export const DEFAULT_STATS: PoolStats = { gamesPlayed: 0, fouls: 0 };
export const MAX_STROKES = 9999;

function toCount(value: unknown, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces a stored best stroke count; 0 means "no record yet". */
export function sanitizeBest(raw: unknown): number {
  return toCount(raw, MAX_STROKES);
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeStats(raw: unknown): PoolStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    fouls: toCount(record.fouls, MAX_STROKES),
  };
}

/** A clear is always at least one stroke. */
export function isNewBest(best: number, strokes: number): boolean {
  const value = toCount(strokes, MAX_STROKES);
  if (value <= 0) return false;
  const previous = sanitizeBest(best);
  return previous === 0 || value < previous;
}

/** Adds one cleared table to the career record. */
export function recordGame(stats: PoolStats, fouls: number): PoolStats {
  return {
    gamesPlayed: stats.gamesPlayed + 1,
    fouls: stats.fouls + toCount(fouls, MAX_STROKES),
  };
}
