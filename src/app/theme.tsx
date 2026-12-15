import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_SETTINGS,
  resolveTheme,
  settings as defaultSettings,
  type ResolvedTheme,
  type SettingsStore,
  type ThemePreference,
} from '../core/Settings';

export type { ResolvedTheme, ThemePreference } from '../core/Settings';

const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)';

/** Reads the current OS color scheme; defaults to dark when matchMedia is unavailable. */
export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia(SYSTEM_THEME_QUERY).matches ? 'dark' : 'light';
}

export function getInitialThemePreference(store: SettingsStore = defaultSettings): ThemePreference {
  return store.get().theme;
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemTheme: ResolvedTheme = getSystemTheme(),
): ResolvedTheme {
  return resolveTheme(preference, systemTheme === 'dark');
}

export function applyTheme(theme: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#070a12' : '#f4f6fb');
}

/** Applies the persisted theme before React renders to avoid a flash of the wrong theme. */
export function applyInitialTheme(store: SettingsStore = defaultSettings): ResolvedTheme {
  const theme = resolveThemePreference(getInitialThemePreference(store));
  applyTheme(theme);
  return theme;
}

interface ThemeContextValue {
  /** User preference: follow system, or an explicit light/dark theme. */
  preference: ThemePreference;
  /** Effective theme currently applied to the document. */
  theme: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  /** Switches to the opposite of the currently effective theme (explicit light/dark). */
  toggleTheme: () => void;
  /** Resets the in-memory preference to default without writing to storage. */
  resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    getInitialThemePreference(),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(SYSTEM_THEME_QUERY);
    const handleChange = () => setSystemTheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const theme = resolveTheme(preference, systemTheme === 'dark');

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    defaultSettings.setTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemePreference = theme === 'dark' ? 'light' : 'dark';
    setPreference(next);
  }, [theme, setPreference]);

  const resetTheme = useCallback(() => {
    setPreferenceState(DEFAULT_SETTINGS.theme);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, theme, setPreference, toggleTheme, resetTheme }),
    [preference, theme, setPreference, toggleTheme, resetTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
}
