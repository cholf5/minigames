/**
 * Persisted record helpers for Archery (射箭挑战).
 *
 * `best` is the all-time high total (0..100 for a standard 10-arrow round) and `career`
 * keeps lifetime counters. Both sanitizers accept untrusted storage data and never
 * throw, so a corrupted or legacy entry simply falls back to an empty record.
 */

import type { RunSummary } from './engine';

export interface ArcheryCareer {
  gamesPlayed: number;
  totalHits: number;
  bullseyes: number;
  bestArrow: number;
}

export const DEFAULT_CAREER: ArcheryCareer = {
  gamesPlayed: 0,
  totalHits: 0,
  bullseyes: 0,
  bestArrow: 0,
};

const MAX_BEST = 9_999;
const MAX_COUNT = 1_000_000;
const MAX_ARROW = 10;

function toCount(value: unknown, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces a stored best total into a non-negative integer. */
export function sanitizeBest(raw: unknown): number {
  return toCount(raw, MAX_BEST);
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeCareer(raw: unknown): ArcheryCareer {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CAREER };
  const record = raw as Record<string, unknown>;
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    totalHits: toCount(record.totalHits),
    bullseyes: toCount(record.bullseyes),
    bestArrow: toCount(record.bestArrow, MAX_ARROW),
  };
}

/** Adds a finished round to the career record without mutating the input. */
export function recordGame(career: ArcheryCareer, summary: RunSummary): ArcheryCareer {
  return {
    gamesPlayed: Math.min(MAX_COUNT, career.gamesPlayed + 1),
    totalHits: Math.min(MAX_COUNT, career.totalHits + toCount(summary.hits)),
    bullseyes: Math.min(MAX_COUNT, career.bullseyes + toCount(summary.bullseyes)),
    bestArrow: Math.max(career.bestArrow, toCount(summary.bestArrow, MAX_ARROW)),
  };
}
