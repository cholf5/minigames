/**
 * Persistence helpers for Tower Defense (晶核守卫) records.
 * Pure functions so corrupt stored data can be sanitised and unit-tested without storage.
 */

export interface TowerDefenseResult {
  /** Highest wave reached in the finished run (1-based). */
  wave: number;
  score: number;
  won: boolean;
}

export interface TowerDefenseStats {
  /** Finished runs (wins + losses). */
  games: number;
  wins: number;
  bestWave: number;
  bestScore: number;
}

export const DEFAULT_STATS: TowerDefenseStats = {
  games: 0,
  wins: 0,
  bestWave: 0,
  bestScore: 0,
};

function nonNegativeInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

export function sanitizeStats(raw: unknown): TowerDefenseStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  const wins = nonNegativeInteger(record.wins);
  return {
    games: Math.max(nonNegativeInteger(record.games), wins),
    wins,
    bestWave: Math.min(nonNegativeInteger(record.bestWave), 10),
    bestScore: nonNegativeInteger(record.bestScore),
  };
}

export interface RecordedStats {
  stats: TowerDefenseStats;
  newBestWave: boolean;
  newBestScore: boolean;
  firstWin: boolean;
}

/** Adds one finished run and reports which records improved. */
export function recordResult(
  current: TowerDefenseStats,
  result: TowerDefenseResult,
): RecordedStats {
  const base = sanitizeStats(current);
  const wave = Math.max(0, Math.floor(result.wave));
  const score = Math.max(0, Math.floor(result.score));
  const newBestWave = wave > base.bestWave;
  const newBestScore = score > base.bestScore;
  const firstWin = result.won && base.wins === 0;
  return {
    stats: {
      games: base.games + 1,
      wins: base.wins + (result.won ? 1 : 0),
      bestWave: Math.max(base.bestWave, wave),
      bestScore: Math.max(base.bestScore, score),
    },
    newBestWave,
    newBestScore,
    firstWin,
  };
}
