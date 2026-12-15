/** Minimal subset of the Web Storage API used by the platform. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Per-game storage view. Keys are isolated under `mini-games:<gameId>:`. */
export interface GameStore {
  get<T>(key: string, fallback: T): T;
  set<T>(key: string, value: T): boolean;
  remove(key: string): void;
}

export const STORAGE_PREFIX = 'mini-games';

/** Returns window.localStorage when available and accessible, otherwise null. */
export function resolveLocalStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    // Accessing localStorage can throw (privacy mode, sandboxed iframes, disabled cookies).
    return null;
  }
}

/**
 * JSON-based storage wrapper.
 * - Missing values return the provided fallback.
 * - Corrupt JSON returns the fallback instead of throwing.
 * - Unavailable or throwing backends never crash the app.
 */
export class Storage {
  private readonly backend: StorageLike | null;
  private readonly prefix: string;

  constructor(
    backend: StorageLike | null = resolveLocalStorage(),
    prefix: string = STORAGE_PREFIX,
  ) {
    this.backend = backend;
    this.prefix = prefix;
  }

  /** Storage view scoped to one game id: `mini-games:<gameId>:<key>`. */
  game(gameId: string): GameStore {
    return {
      get: <T>(key: string, fallback: T): T => this.read(`${gameId}:${key}`, fallback),
      set: <T>(key: string, value: T): boolean => this.write(`${gameId}:${key}`, value),
      remove: (key: string): void => this.remove(`${gameId}:${key}`),
    };
  }

  read<T>(key: string, fallback: T): T {
    if (!this.backend) return fallback;
    let raw: string | null;
    try {
      raw = this.backend.getItem(this.fullKey(key));
    } catch {
      return fallback;
    }
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  write<T>(key: string, value: T): boolean {
    if (!this.backend) return false;
    try {
      this.backend.setItem(this.fullKey(key), JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  remove(key: string): void {
    if (!this.backend) return;
    try {
      this.backend.removeItem(this.fullKey(key));
    } catch {
      // Ignore storage errors — removing data is best effort.
    }
  }

  private fullKey(key: string): string {
    return `${this.prefix}:${key}`;
  }
}

/** App-wide storage instance. Games should use `storage.game('<gameId>')`. */
export const storage = new Storage();
