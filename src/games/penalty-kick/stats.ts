/**
 * Persisted record helpers for Penalty Kick (点球大战).
 *
 * The career record tracks shootouts played, wins/losses, the current and best
 * winning streak, all-time goals for/against, penalties taken and saved, and the
 * biggest winning margin. Every sanitizer accepts untrusted storage data and never
 * throws; the recorder never mutates its input.
 */

export interface PenaltyKickStats {
  gamesPlayed: number;
  wins: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  shots: number;
  saves: number;
  faced: number;
  /** Consecutive wins, reset by a loss. */
  currentStreak: number;
  /** All-time consecutive wins. */
  bestStreak: number;
  /** Largest goal difference in a win. */
  bestMargin: number;
  suddenDeathGames: number;
}

export interface FinishedShootout {
  result: 'win' | 'lose';
  playerScore: number;
  aiScore: number;
  shots: number;
  saves: number;
  faced: number;
  suddenDeath: boolean;
}

export const DEFAULT_STATS: PenaltyKickStats = {
  gamesPlayed: 0,
  wins: 0,
  losses: 0,
  goalsFor: 0,
  goalsAgainst: 0,
  shots: 0,
  saves: 0,
  faced: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestMargin: 0,
  suddenDeathGames: 0,
};

const MAX_COUNT = 1_000_000;
const MAX_MARGIN = 99;

function toCount(value: unknown, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

/** Coerces untrusted storage data into a valid career record. */
export function sanitizeStats(raw: unknown): PenaltyKickStats {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATS };
  const record = raw as Record<string, unknown>;
  const currentStreak = toCount(record.currentStreak);
  const bestStreak = Math.max(toCount(record.bestStreak), currentStreak);
  return {
    gamesPlayed: toCount(record.gamesPlayed),
    wins: toCount(record.wins),
    losses: toCount(record.losses),
    goalsFor: toCount(record.goalsFor),
    goalsAgainst: toCount(record.goalsAgainst),
    shots: toCount(record.shots),
    saves: toCount(record.saves),
    faced: toCount(record.faced),
    currentStreak,
    bestStreak,
    bestMargin: toCount(record.bestMargin, MAX_MARGIN),
    suddenDeathGames: toCount(record.suddenDeathGames),
  };
}

/** Adds a finished shootout to the career record without mutating the input. */
export function recordShootout(
  stats: PenaltyKickStats,
  shootout: FinishedShootout,
): PenaltyKickStats {
  const won = shootout.result === 'win';
  const currentStreak = won ? Math.min(MAX_COUNT, stats.currentStreak + 1) : 0;
  const margin = won ? Math.max(0, toCount(shootout.playerScore) - toCount(shootout.aiScore)) : 0;
  return {
    gamesPlayed: Math.min(MAX_COUNT, stats.gamesPlayed + 1),
    wins: Math.min(MAX_COUNT, stats.wins + (won ? 1 : 0)),
    losses: Math.min(MAX_COUNT, stats.losses + (won ? 0 : 1)),
    goalsFor: Math.min(MAX_COUNT, stats.goalsFor + toCount(shootout.playerScore)),
    goalsAgainst: Math.min(MAX_COUNT, stats.goalsAgainst + toCount(shootout.aiScore)),
    shots: Math.min(MAX_COUNT, stats.shots + toCount(shootout.shots)),
    saves: Math.min(MAX_COUNT, stats.saves + toCount(shootout.saves)),
    faced: Math.min(MAX_COUNT, stats.faced + toCount(shootout.faced)),
    currentStreak,
    bestStreak: Math.max(stats.bestStreak, currentStreak),
    bestMargin: Math.max(stats.bestMargin, Math.min(MAX_MARGIN, margin)),
    suddenDeathGames: Math.min(MAX_COUNT, stats.suddenDeathGames + (shootout.suddenDeath ? 1 : 0)),
  };
}
