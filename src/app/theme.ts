import { useCallback, useEffect, useState } from 'react';
import { storage } from '../core/Storage';

export type Theme = 'dark' | 'light';

const THEME_KEY = 'theme';

export function getInitialTheme(): Theme {
  const saved = storage.read<unknown>(THEME_KEY, 'dark');
  return saved === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#070a12' : '#f4f6fb');
}

export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
    storage.write(THEME_KEY, theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  return { theme, toggleTheme };
}
