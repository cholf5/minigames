export type { GameFactory, GameMetadata, GameModule } from './GameModule';
export { GameRegistry, type GameEntry } from './GameRegistry';
export { GameManager, type GameManagerSnapshot, type GameStatus } from './GameManager';
export { Storage, storage, STORAGE_PREFIX, resolveLocalStorage, type GameStore } from './Storage';
export { RecentPlays, recentPlays, MAX_RECENT_PLAYS, type RecentPlay } from './RecentPlays';
export { Favorites, favorites, FAVORITES_KEY } from './Favorites';
export {
  SettingsStore,
  settings,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  LEGACY_THEME_KEY,
  THEME_PREFERENCES,
  isThemePreference,
  sanitizeSettings,
  resolveTheme,
  type AppSettings,
  type ThemePreference,
  type ResolvedTheme,
} from './Settings';
