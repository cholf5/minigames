/** Persisted best-score helpers for Street Hopper. */

/** Storage key inside the `mini-games:street-hopper:` namespace. */
export const BEST_SCORE_KEY = 'best';
export const MAX_BEST_SCORE = 9_999_999;

/** Coerces untrusted storage data into a safe, non-negative integer score. */
export function sanitizeBestScore(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_BEST_SCORE, Math.max(0, Math.floor(value)));
}

/** A run only beats the record when it scores at all and exceeds the stored best. */
export function isNewBest(score: number, best: number): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(best)) return false;
  return score > 0 && score > best;
}
