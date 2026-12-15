export type { GameFactory, GameMetadata, GameModule } from './GameModule';
export { GameRegistry, type GameEntry } from './GameRegistry';
export { GameManager, type GameManagerSnapshot, type GameStatus } from './GameManager';
export { Storage, storage, STORAGE_PREFIX, resolveLocalStorage, type GameStore } from './Storage';
export { RecentPlays, recentPlays, MAX_RECENT_PLAYS, type RecentPlay } from './RecentPlays';
