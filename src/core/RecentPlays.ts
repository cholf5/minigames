import { storage as defaultStorage, type Storage } from './Storage';

export interface RecentPlay {
  gameId: string;
  /** Epoch milliseconds of the last time the game was opened. */
  playedAt: number;
}

export const MAX_RECENT_PLAYS = 10;
const RECENT_KEY = 'recent-plays';

function sanitize(raw: unknown): RecentPlay[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const plays: RecentPlay[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { gameId, playedAt } = item as Record<string, unknown>;
    if (typeof gameId !== 'string' || gameId.length === 0 || seen.has(gameId)) continue;
    if (typeof playedAt !== 'number' || !Number.isFinite(playedAt)) continue;
    seen.add(gameId);
    plays.push({ gameId, playedAt });
  }
  return plays.sort((a, b) => b.playedAt - a.playedAt).slice(0, MAX_RECENT_PLAYS);
}

/** Tracks recently opened games, newest first, deduplicated and capped at 10. */
export class RecentPlays {
  private readonly storage: Storage;
  private readonly now: () => number;

  constructor(storage: Storage = defaultStorage, now: () => number = () => Date.now()) {
    this.storage = storage;
    this.now = now;
  }

  list(): RecentPlay[] {
    return sanitize(this.storage.read<unknown>(RECENT_KEY, []));
  }

  /** Records that a game was opened and returns the updated list. */
  record(gameId: string): RecentPlay[] {
    if (!gameId) return this.list();
    const rest = this.list().filter((play) => play.gameId !== gameId);
    const next = [{ gameId, playedAt: this.now() }, ...rest].slice(0, MAX_RECENT_PLAYS);
    this.storage.write(RECENT_KEY, next);
    return next;
  }

  clear(): void {
    this.storage.remove(RECENT_KEY);
  }
}

export const recentPlays = new RecentPlays();
