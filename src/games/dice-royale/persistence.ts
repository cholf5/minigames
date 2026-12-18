/**
 * 骰子王持久化辅助：本地最高分 / 最佳评级 / 游玩局数与设置的清洗与更新。
 * 纯函数、可在 Node 中单测；真正的 Storage 读写留在 UI 层。
 */

import { betterRating, isRatingId, type RatingId } from './engine';

export interface DiceRoyaleStats {
  readonly highScore: number;
  readonly bestRating: RatingId | null;
  readonly gamesPlayed: number;
}

export interface DiceRoyaleSettings {
  readonly suggestBest: boolean;
}

export const DEFAULT_STATS: DiceRoyaleStats = {
  highScore: 0,
  bestRating: null,
  gamesPlayed: 0,
};

export const DEFAULT_SETTINGS: DiceRoyaleSettings = {
  suggestBest: true,
};

/** Upper bound used when cleaning absurd stored counts (guards against corrupted data). */
const MAX_STORED_COUNT = 1_000_000;
const MAX_STORED_SCORE = 10_000;

function sanitizeCount(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), max);
}

/** Cleans unknown stored stats into a valid record; anything malformed falls back safely. */
export function sanitizeStats(value: unknown): DiceRoyaleStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  const highScore = sanitizeCount(record.highScore, MAX_STORED_SCORE);
  const gamesPlayed = sanitizeCount(record.gamesPlayed, MAX_STORED_COUNT);
  const bestRating = isRatingId(record.bestRating) ? record.bestRating : null;
  return { highScore, bestRating, gamesPlayed };
}

export function sanitizeSettings(value: unknown): DiceRoyaleSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    suggestBest:
      typeof record.suggestBest === 'boolean' ? record.suggestBest : DEFAULT_SETTINGS.suggestBest,
  };
}

/**
 * Records one completed 13-turn game without mutating the input.
 * The high score only rises; the best rating only improves.
 */
export function recordCompletedGame(
  stats: DiceRoyaleStats,
  score: number,
  rating: RatingId,
): DiceRoyaleStats {
  const safeScore = Number.isFinite(score) && score > 0 ? Math.floor(score) : 0;
  const safeRating = isRatingId(rating) ? rating : null;
  const current = sanitizeStats(stats);
  return {
    highScore: Math.max(current.highScore, safeScore),
    bestRating: betterRating(current.bestRating, safeRating),
    gamesPlayed: Math.min(current.gamesPlayed + 1, MAX_STORED_COUNT),
  };
}
