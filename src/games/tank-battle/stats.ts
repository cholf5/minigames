/** Persisted best score stored under `mini-games:tank-battle:best`. */

export const BEST_KEY = 'best';
export const MAX_BEST = 9_999_999;

/** Coerces untrusted storage data into a valid best score. */
export function sanitizeBest(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(MAX_BEST, Math.floor(raw)));
}

/** True when a finished run beats the stored record. Zero scores never count. */
export function isNewRecord(score: number, best: number): boolean {
  if (!Number.isFinite(score) || score <= 0) return false;
  return Math.floor(score) > sanitizeBest(best);
}
