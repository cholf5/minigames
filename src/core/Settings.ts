import { storage as defaultStorage, type Storage } from './Storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export interface AppSettings {
  theme: ThemePreference;
}

export const SETTINGS_KEY = 'settings';
/** Key used by versions before the settings center existed. */
export const LEGACY_THEME_KEY = 'theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];
export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({ theme: 'system' });

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** Validates stored settings, falling back to defaults for missing or invalid fields. */
export function sanitizeSettings(raw: unknown): AppSettings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SETTINGS };
  const { theme } = raw as Record<string, unknown>;
  return { theme: isThemePreference(theme) ? theme : DEFAULT_SETTINGS.theme };
}

/** Resolves the effective light/dark theme, following the OS when preference is "system". */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

/** App settings stored under `mini-games:settings`. Never throws on corrupt/unavailable storage. */
export class SettingsStore {
  private readonly storage: Storage;

  constructor(storage: Storage = defaultStorage) {
    this.storage = storage;
  }

  get(): AppSettings {
    const raw = this.storage.read<unknown>(SETTINGS_KEY, undefined);
    if (raw !== undefined) return sanitizeSettings(raw);
    // Migrate the single light/dark preference saved by earlier versions.
    const legacy = this.storage.read<unknown>(LEGACY_THEME_KEY, null);
    if (legacy === 'light' || legacy === 'dark') return { theme: legacy };
    return { ...DEFAULT_SETTINGS };
  }

  setTheme(theme: ThemePreference): AppSettings {
    const next: AppSettings = {
      ...this.get(),
      theme: isThemePreference(theme) ? theme : DEFAULT_SETTINGS.theme,
    };
    this.storage.write(SETTINGS_KEY, next);
    return next;
  }

  reset(): void {
    this.storage.remove(SETTINGS_KEY);
    this.storage.remove(LEGACY_THEME_KEY);
  }
}

export const settings = new SettingsStore();
