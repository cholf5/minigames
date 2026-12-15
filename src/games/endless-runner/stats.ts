/** Persisted record helpers for Endless Runner (星尘快跑). */

/** Storage keys inside the `mini-games:endless-runner:` namespace. */
export const HIGH_SCORE_KEY = 'high-score';
export const STATS_KEY = 'stats';

export const MAX_HIGH_SCORE = 99_999_999;
export const MAX_DISTANCE = 99_999_999;

export interface RunnerStats {
  /** Furthest distance in whole metres. */
  bestDistance: number;
  /** Finished runs. */
  runs: number;
  /** Coins collected across every run. */
  totalCoins: number;
}

export const EMPTY_STATS: RunnerStats = { bestDistance: 0, runs: 0, totalCoins: 0 };

function clampInt(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

/** Coerces untrusted storage data into a safe, non-negative integer score. */
export function sanitizeHighScore(raw: unknown): number {
  if (typeof raw === 'number') return clampInt(raw, MAX_HIGH_SCORE);
  if (typeof raw === 'string' && raw.trim() !== '') return clampInt(Number(raw), MAX_HIGH_SCORE);
  return 0;
}

/** Coerces untrusted stats data into safe integers, backfilling missing fields. */
export function sanitizeStats(raw: unknown): RunnerStats {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STATS };
  const record = raw as Record<string, unknown>;
  const read = (key: keyof RunnerStats, max: number): number => {
    const value = record[key];
    if (typeof value === 'number') return clampInt(value, max);
    if (typeof value === 'string' && value.trim() !== '') return clampInt(Number(value), max);
    return 0;
  };
  return {
    bestDistance: read('bestDistance', MAX_DISTANCE),
    runs: read('runs', MAX_HIGH_SCORE),
    totalCoins: read('totalCoins', MAX_HIGH_SCORE),
  };
}

/** A run only beats the record when it scores at all and exceeds the stored best. */
export function isNewRecord(score: number, highScore: number): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(highScore)) return false;
  return score > 0 && score > highScore;
}

/** Merges a finished run into the platform stats without mutating the input. */
export function mergeRunStats(
  stats: RunnerStats,
  run: { distance: number; coins: number },
): RunnerStats {
  const distance = clampInt(run.distance, MAX_DISTANCE);
  const coins = clampInt(run.coins, MAX_HIGH_SCORE);
  return {
    bestDistance: Math.max(stats.bestDistance, distance),
    runs: clampInt(stats.runs + 1, MAX_HIGH_SCORE),
    totalCoins: clampInt(stats.totalCoins + coins, MAX_HIGH_SCORE),
  };
}
