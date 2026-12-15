import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import {
  DEFAULT_SETTINGS,
  LEGACY_THEME_KEY,
  SETTINGS_KEY,
  SettingsStore,
  isThemePreference,
  resolveTheme,
  sanitizeSettings,
} from './Settings';
import { Storage, STORAGE_PREFIX } from './Storage';

function makeSettings() {
  const backend = new MemoryStorage();
  const storage = new Storage(backend);
  return { backend, storage, settings: new SettingsStore(storage) };
}

describe('Settings', () => {
  it('uses defaults when nothing is stored', () => {
    const { settings } = makeSettings();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(settings.get().theme).toBe('system');
  });

  it('persists theme changes under mini-games:settings', () => {
    const { backend, settings } = makeSettings();
    expect(settings.setTheme('light')).toEqual({ theme: 'light' });
    expect(backend.getItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`)).toBe('{"theme":"light"}');
    expect(new SettingsStore(new Storage(backend)).get()).toEqual({ theme: 'light' });

    settings.setTheme('dark');
    expect(settings.get()).toEqual({ theme: 'dark' });
    settings.setTheme('system');
    expect(settings.get()).toEqual({ theme: 'system' });
  });

  it('sanitizes corrupt, invalid or partial stored data to defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('dark')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'neon' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'light', unknown: true })).toEqual({ theme: 'light' });
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);

    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, '{broken');
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, JSON.stringify({ theme: 123 }));
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('migrates the legacy light/dark theme key', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${LEGACY_THEME_KEY}`, JSON.stringify('light'));
    expect(new SettingsStore(storage).get()).toEqual({ theme: 'light' });

    backend.setItem(`${STORAGE_PREFIX}:${LEGACY_THEME_KEY}`, JSON.stringify('neon'));
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);

    // New settings win over the legacy key.
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, JSON.stringify({ theme: 'dark' }));
    expect(new SettingsStore(storage).get()).toEqual({ theme: 'dark' });
  });

  it('falls back to defaults when storage is unavailable or throws', () => {
    const unavailable = new SettingsStore(new Storage(null));
    expect(unavailable.get()).toEqual(DEFAULT_SETTINGS);
    expect(() => unavailable.setTheme('dark')).not.toThrow();
    expect(unavailable.get()).toEqual(DEFAULT_SETTINGS);

    const brokenBackend = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const broken = new SettingsStore(new Storage(brokenBackend));
    expect(broken.get()).toEqual(DEFAULT_SETTINGS);
    expect(() => broken.setTheme('light')).not.toThrow();
  });

  it('validates theme preferences and resolves the effective theme', () => {
    expect(isThemePreference('system')).toBe(true);
    expect(isThemePreference('light')).toBe(true);
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('auto')).toBe(false);
    expect(isThemePreference(null)).toBe(false);

    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('can be reset back to defaults', () => {
    const { backend, settings } = makeSettings();
    settings.setTheme('dark');
    settings.reset();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(backend.getItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`)).toBeNull();
  });
});
