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
export {
  Achievements,
  achievements,
  ACHIEVEMENTS_KEY,
  sanitizeAchievements,
  type AchievementsOptions,
  type FavoritesSource,
} from './Achievements';
export {
  ACHIEVEMENTS,
  ACHIEVEMENTS_BY_ID,
  ACHIEVEMENT_IDS,
  computeProgress,
  matchedAchievementIds,
  normalizeGameEvent,
} from './achievements/definitions';
export type {
  AchievementDefinition,
  AchievementGroup,
  AchievementIconKey,
  AchievementNotification,
  AchievementProgress,
  AchievementProgressContext,
  AchievementsSnapshot,
  CatalogGame,
  Difficulty3,
  GameEvent,
  StoredAchievements,
} from './achievements/types';
