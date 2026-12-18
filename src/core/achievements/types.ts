export type AchievementGroup = 'platform' | 'game';

/** Stable icon keys rendered by `src/components/AchievementIcon.tsx` as inline SVG. */
export type AchievementIconKey =
  | 'spark'
  | 'heart'
  | 'books'
  | 'crown'
  | 'hexagon'
  | 'calendar'
  | 'snake'
  | 'mine'
  | 'blocks'
  | 'tile2048'
  | 'brick'
  | 'gomoku'
  | 'cards'
  | 'sudoku'
  | 'paddle'
  | 'rocket'
  | 'link'
  | 'sokoban'
  | 'mole'
  | 'connect4'
  | 'neon'
  | 'klondike'
  | 'nonogram'
  | 'tower'
  | 'runner'
  | 'compass'
  | 'medal'
  | 'gem'
  | 'trophy'
  | 'flame'
  | 'hourglass'
  | 'star'
  | 'infinity'
  | 'bookmark'
  | 'chest'
  | 'joystick'
  | 'puzzle'
  | 'bolt'
  | 'flag'
  | 'dice'
  | 'laurel';

/** Catalog entry needed to evaluate platform achievements (matches `GameMetadata`). */
export interface CatalogGame {
  id: string;
  category: readonly string[];
}

export interface AchievementProgressContext {
  totalPlays: number;
  /** Distinct registered game ids the player has launched. */
  playedGameIds: readonly string[];
  /** Distinct registered favorite game ids. */
  favoriteGameIds: readonly string[];
  /** All registered game ids. */
  gameIds: readonly string[];
  /** Categories per registered game id. */
  gameCategories: Readonly<Record<string, readonly string[]>>;
  /** All known category ids (from `CATEGORIES`). */
  categoryIds: readonly string[];
}

export interface AchievementProgress {
  current: number;
  target: number;
}

export interface AchievementDefinition {
  /** Stable unique identifier persisted in localStorage. */
  id: string;
  name: string;
  description: string;
  group: AchievementGroup;
  icon: AchievementIconKey;
  /** Owning game id for game milestones. */
  gameId?: string;
  /** Progress target for countable platform achievements. */
  target?: number;
  /** Computes countable progress for platform achievements. */
  measure?: (context: AchievementProgressContext) => AchievementProgress;
}

export type Difficulty3 = 'easy' | 'normal' | 'hard';

/**
 * Typed milestone events reported by games through `achievements.reportGameEvent`.
 * Every event is validated at runtime; unknown or malformed events are ignored safely.
 */
export type GameEvent =
  | { gameId: 'snake'; type: 'score'; score: number }
  | {
      gameId: 'minesweeper';
      type: 'game-won';
      difficulty: 'beginner' | 'intermediate' | 'expert';
    }
  | { gameId: 'tetris'; type: 'lines-cleared'; count: number }
  | { gameId: '2048'; type: 'tile-reached'; value: number }
  | { gameId: 'brick-breaker'; type: 'game-won' }
  | {
      gameId: 'gomoku';
      type: 'match-won';
      opponent: 'ai' | 'pvp';
      difficulty?: Difficulty3;
    }
  | { gameId: 'memory-match'; type: 'completed'; difficulty: Difficulty3 }
  | { gameId: 'sudoku'; type: 'completed'; difficulty: Difficulty3 | 'expert' }
  | { gameId: 'table-tennis'; type: 'match-won'; difficulty: Difficulty3 }
  | { gameId: 'space-shooter'; type: 'wave-reached'; wave: number }
  | { gameId: 'link-match'; type: 'completed'; difficulty: Difficulty3 }
  | {
      gameId: 'sokoban';
      type: 'level-completed';
      levelId: string;
      steps: number;
      par: number;
    }
  | {
      gameId: 'whack-a-mole';
      type: 'round-finished';
      score: number;
      difficulty: Difficulty3;
    }
  | {
      gameId: 'connect-four';
      type: 'match-won';
      opponent: 'ai' | 'pvp';
      difficulty?: Difficulty3;
    }
  | { gameId: 'neon-dodge'; type: 'wave-reached'; wave: number }
  | { gameId: 'klondike'; type: 'game-won'; drawMode: 1 | 3 }
  | { gameId: 'nonogram'; type: 'puzzle-completed'; puzzleId: string; size: number }
  | { gameId: 'tower-defense'; type: 'game-won' }
  | { gameId: 'endless-runner'; type: 'distance-reached'; distance: number };

export interface StoredStats {
  totalPlays: number;
  playedGameIds: string[];
}

/** Persisted shape under `mini-games:achievements`. */
export interface StoredAchievements {
  /** Achievement id → unlock timestamp (epoch ms). */
  unlocked: Record<string, number>;
  stats: StoredStats;
}

export interface AchievementsSnapshot {
  unlocked: Readonly<Record<string, number>>;
  totalPlays: number;
  playedGameIds: readonly string[];
  favoriteCount: number;
  unlockedCount: number;
  totalCount: number;
  progress: Readonly<Record<string, AchievementProgress>>;
}

export type AchievementNotification =
  { type: 'unlocked'; achievement: AchievementDefinition } | { type: 'cleared' };
