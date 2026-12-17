/**
 * Persisted record helpers for Baseball (棒球打击).
 *
 * `best` is the all-time high score for a round, `longest` is the longest home run in
 * metres and `career` keeps lifetime counters. All sanitizers accept untrusted storage
 * data and never throw, so a corrupted or legacy entry falls back to an empty record.
 */

import type { RunSummary } from './engine';

export interface BaseballCareer {
  gamesPlayed: number;
  hits: number;
  homeRuns: number;
  perfects: number;
  longestHit: number;
}

export const DEFAULT_CAREER: BaseballCareer = {
  gamesPlayed: 0,
  hits: 0,
  homeRuns: 0,
  perfects: 0,
  longestHit: 0,
};

const MAX_BEST = 9_999;
const MAX_COUNT = 1_000_000;
const MAX_DISTANCE = 400;

function toCount(value: unknown, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function toDistance(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(MAX_DISTANCE, value)) * 10) / 10;
}

/** Coerces a stored best score into a non-negative integer. */
export function sanitizeBestScore(raw: unknown): number {
  return toCount(raw, MAX_BEST);
}

/** Coerces a stored longest home run into a non-negative distance in metres. */
export function sanitizeLongestHit(raw: unknown): number {
  return toDistance(raw);
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeCareer(raw: unknown): BaseballCareer {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CAREER };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    hits: toCount(record.hits),
    homeRuns: toCount(record.homeRuns),
    perfects: toCount(record.perfects),
    longestHit: toDistance(record.longestHit),
  };
}

/** Adds a finished round to the career record without mutating the input. */
export function recordRun(career: BaseballCareer, summary: RunSummary): BaseballCareer {
  return {
    gamesPlayed: Math.min(MAX_COUNT, career.gamesPlayed + 1),
    hits: Math.min(MAX_COUNT, career.hits + toCount(summary.hits)),
    homeRuns: Math.min(MAX_COUNT, career.homeRuns + toCount(summary.homeRuns)),
    perfects: Math.min(MAX_COUNT, career.perfects + toCount(summary.perfects)),
    longestHit: Math.max(career.longestHit, toDistance(summary.longestHit)),
  };
}
