/** Persisted records for Lane Racer. */

/** Storage key inside the `mini-games:lane-racer:` namespace. */
export const BEST_KEY = 'best';
export const MAX_BEST_SCORE = 99_999_999;
export const MAX_BEST_DISTANCE = 9_999_999;

export interface BestRecord {
  /** Best score = metres + graze bonuses. */
  score: number;
  /** Farthest run in displayed metres. */
  distance: number;
  /** Total finished runs. */
  runs: number;
}

export const EMPTY_BEST: BestRecord = { score: 0, distance: 0, runs: 0 };

function toSafeInt(raw: unknown, max: number): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

/** Coerces untrusted storage data into a safe best-record object. */
export function sanitizeBest(raw: unknown): BestRecord {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_BEST };
  const record = raw as Record<string, unknown>;
  return {
    score: toSafeInt(record.score, MAX_BEST_SCORE),
    distance: toSafeInt(record.distance, MAX_BEST_DISTANCE),
    runs: toSafeInt(record.runs, MAX_BEST_SCORE),
  };
}

/** A finished run beats the stored record when it scores or travels farther. */
export function isNewRecord(score: number, distance: number, best: BestRecord): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(distance)) return false;
  return (score > 0 && score > best.score) || (distance > 0 && distance > best.distance);
}

/** Returns the record after a finished run, counting the run even when nothing improves. */
export function mergeBest(best: BestRecord, run: { score: number; distance: number }): BestRecord {
  return {
    score: Math.min(MAX_BEST_SCORE, Math.max(best.score, Math.floor(run.score))),
    distance: Math.min(MAX_BEST_DISTANCE, Math.max(best.distance, Math.floor(run.distance))),
    runs: Math.min(MAX_BEST_SCORE, best.runs + 1),
  };
}
