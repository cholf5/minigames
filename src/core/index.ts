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
  MIN_VOLUME,
  MAX_VOLUME,
  isThemePreference,
  clampVolume,
  sanitizeSettings,
  resolveTheme,
  type AppSettings,
  type ThemePreference,
  type ResolvedTheme,
} from './Settings';
export {
  SoundEngine,
  sound,
  effectiveGain,
  SOUND_THROTTLE_MS,
  MAX_SOUND_VOICES,
  type SoundOptions,
  type SoundSettingsSource,
} from './Sound';
export {
  SOUND_CUES,
  SOUND_CUE_IDS,
  isSoundCueId,
  cueDuration,
  type SoundCueDefinition,
  type SoundCueId,
  type CueLayer,
  type ToneLayer,
  type NoiseLayer,
  type ToneWave,
  type NoiseFilter,
} from './sound/cues';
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
