/** Persisted record helpers for Neon Dodge. */

/** Storage key inside the `mini-games:neon-dodge:` namespace. */
export const HIGH_SCORE_KEY = 'high-score';
export const MAX_HIGH_SCORE = 99_999_999;

/** Coerces untrusted storage data into a safe, non-negative integer score. */
export function sanitizeHighScore(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_HIGH_SCORE, Math.max(0, Math.floor(value)));
}

/** A run only beats the record when it scores at all and exceeds the stored best. */
export function isNewRecord(score: number, highScore: number): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(highScore)) return false;
  return score > 0 && score > highScore;
}
