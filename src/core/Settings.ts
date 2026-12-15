import { storage as defaultStorage, type Storage } from './Storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export interface AppSettings {
  theme: ThemePreference;
  soundEnabled: boolean;
  /** Master volume in the 0–1 range. */
  volume: number;
}

export const SETTINGS_KEY = 'settings';
/** Key used by versions before the settings center existed. */
export const LEGACY_THEME_KEY = 'theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];
export const MIN_VOLUME = 0;
export const MAX_VOLUME = 1;
export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({
  theme: 'system',
  soundEnabled: true,
  volume: 0.7,
});

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** Clamps a finite volume into 0–1; non-finite or non-numeric input falls back to the default. */
export function clampVolume(value: unknown, fallback: number = DEFAULT_SETTINGS.volume): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, value));
}

/** Validates stored settings, falling back to defaults for missing or invalid fields. */
export function sanitizeSettings(raw: unknown): AppSettings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const record = raw as Record<string, unknown>;
  return {
    theme: isThemePreference(record.theme) ? record.theme : DEFAULT_SETTINGS.theme,
    soundEnabled:
      typeof record.soundEnabled === 'boolean'
        ? record.soundEnabled
        : DEFAULT_SETTINGS.soundEnabled,
    volume:
      typeof record.volume === 'number' ? clampVolume(record.volume) : DEFAULT_SETTINGS.volume,
  };
}

/** Resolves the effective light/dark theme, following the OS when preference is "system". */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

/**
 * App settings stored under `mini-games:settings`. Never throws on corrupt/unavailable storage.
 * Supports a stable subscribe/getSnapshot pair for React's useSyncExternalStore.
 */
export class SettingsStore {
  private readonly storage: Storage;
  private readonly listeners = new Set<() => void>();
  private snapshot: AppSettings;

  constructor(storage: Storage = defaultStorage) {
    this.storage = storage;
    this.snapshot = this.read();
  }

  /** Stable snapshot of the current settings; reference only changes when settings change. */
  getSnapshot = (): AppSettings => this.snapshot;

  /** Subscribes to settings changes made through this store. Returns an unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(): AppSettings {
    return this.read();
  }

  setTheme(theme: ThemePreference): AppSettings {
    const next: AppSettings = {
      ...this.read(),
      theme: isThemePreference(theme) ? theme : DEFAULT_SETTINGS.theme,
    };
    return this.commit(next);
  }

  setSoundEnabled(soundEnabled: boolean): AppSettings {
    const next: AppSettings = {
      ...this.read(),
      soundEnabled:
        typeof soundEnabled === 'boolean' ? soundEnabled : DEFAULT_SETTINGS.soundEnabled,
    };
    return this.commit(next);
  }

  setVolume(volume: number): AppSettings {
    const next: AppSettings = {
      ...this.read(),
      volume: clampVolume(volume, DEFAULT_SETTINGS.volume),
    };
    return this.commit(next);
  }

  reset(): void {
    this.storage.remove(SETTINGS_KEY);
    this.storage.remove(LEGACY_THEME_KEY);
    this.publish({ ...DEFAULT_SETTINGS });
  }

  private read(): AppSettings {
    const raw = this.storage.read<unknown>(SETTINGS_KEY, undefined);
    if (raw !== undefined) return sanitizeSettings(raw);
    // Migrate the single light/dark preference saved by earlier versions.
    const legacy = this.storage.read<unknown>(LEGACY_THEME_KEY, null);
    if (legacy === 'light' || legacy === 'dark') {
      return { ...DEFAULT_SETTINGS, theme: legacy };
    }
    return { ...DEFAULT_SETTINGS };
  }

  private commit(next: AppSettings): AppSettings {
    this.storage.write(SETTINGS_KEY, next);
    // Re-read so the snapshot matches what is actually persisted (e.g. storage unavailable).
    const persisted = this.read();
    this.publish(persisted);
    return persisted;
  }

  private publish(next: AppSettings): void {
    this.snapshot = next;
    for (const listener of [...this.listeners]) listener();
  }
}

export const settings = new SettingsStore();
