import { storage as defaultStorage, type Storage } from './Storage';

export const FAVORITES_KEY = 'favorites';

function sanitize(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const favorites: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || seen.has(item)) continue;
    seen.add(item);
    favorites.push(item);
  }
  return favorites;
}

/** Tracks favorited games, newest first. Stored under `mini-games:favorites`. */
export class Favorites {
  private readonly storage: Storage;
  private readonly listeners = new Set<() => void>();

  constructor(storage: Storage = defaultStorage) {
    this.storage = storage;
  }

  list(): string[] {
    return sanitize(this.storage.read<unknown>(FAVORITES_KEY, []));
  }

  has(gameId: string): boolean {
    return this.list().includes(gameId);
  }

  /** Toggles a game and returns the updated favorite ids (newest first). */
  toggle(gameId: string): string[] {
    if (!gameId) return this.list();
    const current = this.list();
    const next = current.includes(gameId)
      ? current.filter((id) => id !== gameId)
      : [gameId, ...current];
    this.storage.write(FAVORITES_KEY, next);
    this.emit();
    return next;
  }

  clear(): void {
    this.storage.remove(FAVORITES_KEY);
    this.emit();
  }

  /** Subscribes to changes made through this instance. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const favorites = new Favorites();
