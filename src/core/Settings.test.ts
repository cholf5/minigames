import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import {
  DEFAULT_SETTINGS,
  LEGACY_THEME_KEY,
  SETTINGS_KEY,
  SettingsStore,
  clampVolume,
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
    expect(settings.get()).toEqual({ theme: 'system', soundEnabled: true, volume: 0.7 });
    expect(settings.get().theme).toBe('system');
    expect(settings.get().soundEnabled).toBe(true);
    expect(settings.get().volume).toBe(0.7);
  });

  it('persists theme changes under mini-games:settings', () => {
    const { backend, settings } = makeSettings();
    expect(settings.setTheme('light')).toEqual({
      theme: 'light',
      soundEnabled: true,
      volume: 0.7,
    });
    expect(backend.getItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`)).toBe(
      '{"theme":"light","soundEnabled":true,"volume":0.7}',
    );
    expect(new SettingsStore(new Storage(backend)).get()).toEqual({
      theme: 'light',
      soundEnabled: true,
      volume: 0.7,
    });

    settings.setTheme('dark');
    expect(settings.get().theme).toBe('dark');
    settings.setTheme('system');
    expect(settings.get().theme).toBe('system');
  });

  it('persists sound enabled and volume changes without touching theme', () => {
    const { backend, settings } = makeSettings();
    settings.setTheme('dark');
    expect(settings.setSoundEnabled(false).soundEnabled).toBe(false);
    expect(settings.get()).toEqual({ theme: 'dark', soundEnabled: false, volume: 0.7 });

    expect(settings.setVolume(0.35)).toEqual({
      theme: 'dark',
      soundEnabled: false,
      volume: 0.35,
    });
    expect(new SettingsStore(new Storage(backend)).get()).toEqual({
      theme: 'dark',
      soundEnabled: false,
      volume: 0.35,
    });

    expect(settings.setSoundEnabled(true)).toEqual({
      theme: 'dark',
      soundEnabled: true,
      volume: 0.35,
    });
  });

  it('clamps and sanitizes volume values', () => {
    const { settings } = makeSettings();
    expect(clampVolume(-0.5)).toBe(0);
    expect(clampVolume(0)).toBe(0);
    expect(clampVolume(0.42)).toBe(0.42);
    expect(clampVolume(1)).toBe(1);
    expect(clampVolume(1.8)).toBe(1);
    expect(clampVolume(Number.NaN)).toBe(0.7);
    expect(clampVolume(Number.POSITIVE_INFINITY)).toBe(0.7);
    expect(clampVolume('0.5')).toBe(0.7);

    expect(settings.setVolume(2).volume).toBe(1);
    expect(settings.setVolume(-3).volume).toBe(0);
    expect(settings.setVolume(Number.NaN).volume).toBe(0.7);
  });

  it('sanitizes corrupt, invalid or partial stored data to defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('dark')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'neon' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'light', unknown: true })).toEqual({
      theme: 'light',
      soundEnabled: true,
      volume: 0.7,
    });
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ soundEnabled: 'yes', volume: 'loud' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ soundEnabled: false, volume: 4 })).toEqual({
      theme: 'system',
      soundEnabled: false,
      volume: 1,
    });
    expect(sanitizeSettings({ soundEnabled: true, volume: -1 })).toEqual({
      theme: 'system',
      soundEnabled: true,
      volume: 0,
    });
    expect(sanitizeSettings({ volume: Number.NaN })).toEqual(DEFAULT_SETTINGS);

    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, '{broken');
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, JSON.stringify({ theme: 123 }));
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('migrates the legacy light/dark theme key while filling sound defaults', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${LEGACY_THEME_KEY}`, JSON.stringify('light'));
    expect(new SettingsStore(storage).get()).toEqual({
      theme: 'light',
      soundEnabled: true,
      volume: 0.7,
    });

    backend.setItem(`${STORAGE_PREFIX}:${LEGACY_THEME_KEY}`, JSON.stringify('neon'));
    expect(new SettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);

    // New settings win over the legacy key.
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, JSON.stringify({ theme: 'dark' }));
    expect(new SettingsStore(storage).get()).toEqual({
      theme: 'dark',
      soundEnabled: true,
      volume: 0.7,
    });
  });

  it('reads legacy { theme } settings without losing the theme', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`, JSON.stringify({ theme: 'dark' }));
    const store = new SettingsStore(storage);
    expect(store.get()).toEqual({ theme: 'dark', soundEnabled: true, volume: 0.7 });
    expect(store.getSnapshot()).toEqual({ theme: 'dark', soundEnabled: true, volume: 0.7 });
  });

  it('falls back to defaults when storage is unavailable or throws', () => {
    const unavailable = new SettingsStore(new Storage(null));
    expect(unavailable.get()).toEqual(DEFAULT_SETTINGS);
    expect(() => unavailable.setTheme('dark')).not.toThrow();
    expect(unavailable.get()).toEqual(DEFAULT_SETTINGS);
    expect(() => unavailable.setSoundEnabled(false)).not.toThrow();
    expect(() => unavailable.setVolume(0.2)).not.toThrow();
    expect(unavailable.get()).toEqual(DEFAULT_SETTINGS);
    expect(unavailable.getSnapshot()).toEqual(DEFAULT_SETTINGS);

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
    expect(() => broken.setSoundEnabled(false)).not.toThrow();
  });

  it('notifies subscribers with stable snapshots', () => {
    const { settings } = makeSettings();
    const listener = vi.fn();
    const unsubscribe = settings.subscribe(listener);

    const initial = settings.getSnapshot();
    expect(settings.getSnapshot()).toBe(initial);

    settings.setVolume(0.4);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(settings.getSnapshot()).not.toBe(initial);
    expect(settings.getSnapshot().volume).toBe(0.4);

    const afterVolume = settings.getSnapshot();
    expect(settings.getSnapshot()).toBe(afterVolume);

    settings.setSoundEnabled(false);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(settings.getSnapshot()).toEqual({
      theme: 'system',
      soundEnabled: false,
      volume: 0.4,
    });

    unsubscribe();
    settings.setTheme('dark');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(settings.getSnapshot().theme).toBe('dark');
  });

  it('resets to defaults, notifies subscribers and stays in sync after storage.clearAll', () => {
    const { backend, storage, settings } = makeSettings();
    const listener = vi.fn();
    settings.subscribe(listener);

    settings.setTheme('dark');
    settings.setSoundEnabled(false);
    settings.setVolume(0.2);
    listener.mockClear();

    storage.clearAll();
    // External clear alone does not emit; reset() brings the snapshot back and notifies.
    settings.reset();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(settings.getSnapshot()).toEqual(DEFAULT_SETTINGS);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(backend.getItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`)).toBeNull();

    // Subscribers receive the same fresh snapshot reference semantics as before.
    const defaults = settings.getSnapshot();
    settings.reset();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(settings.getSnapshot()).not.toBe(defaults);
    expect(settings.getSnapshot()).toEqual(DEFAULT_SETTINGS);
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
    settings.setSoundEnabled(false);
    settings.reset();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(backend.getItem(`${STORAGE_PREFIX}:${SETTINGS_KEY}`)).toBeNull();
  });
});
