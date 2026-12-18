import type {
  AchievementDefinition,
  AchievementProgress,
  AchievementProgressContext,
  Difficulty3,
  GameEvent,
} from './types';

const clampProgress = (current: number, target: number): AchievementProgress => ({
  current: Math.max(0, Math.min(current, target)),
  target,
});

function playedKnownGames(context: AchievementProgressContext): string[] {
  const known = new Set(context.gameIds);
  return [...new Set(context.playedGameIds)].filter((id) => known.has(id));
}

function favoriteKnownGames(context: AchievementProgressContext): string[] {
  const known = new Set(context.gameIds);
  return [...new Set(context.favoriteGameIds)].filter((id) => known.has(id));
}

function coveredCategories(context: AchievementProgressContext): number {
  const allowed = new Set(context.categoryIds);
  const covered = new Set<string>();
  for (const gameId of playedKnownGames(context)) {
    for (const category of context.gameCategories[gameId] ?? []) {
      if (allowed.has(category)) covered.add(category);
    }
  }
  return covered.size;
}

function categoryCollectionProgress(
  context: AchievementProgressContext,
  categoryId: string,
): AchievementProgress {
  const known = new Set(context.gameIds);
  const categoryGames = [...known].filter((gameId) =>
    (context.gameCategories[gameId] ?? []).includes(categoryId),
  );
  const played = new Set(playedKnownGames(context));
  const current = categoryGames.filter((gameId) => played.has(gameId)).length;
  return clampProgress(current, Math.max(1, categoryGames.length));
}

const PLATFORM_ACHIEVEMENTS: readonly AchievementDefinition[] = [
  {
    id: 'platform-first-launch',
    name: '初来乍到',
    description: '首次启动任意一款游戏。',
    group: 'platform',
    icon: 'spark',
    target: 1,
    measure: (context) => clampProgress(Math.min(context.totalPlays, 1), 1),
  },
  {
    id: 'platform-favorites-3',
    name: '小有收藏',
    description: '收藏 3 款不同的游戏。',
    group: 'platform',
    icon: 'heart',
    target: 3,
    measure: (context) => clampProgress(favoriteKnownGames(context).length, 3),
  },
  {
    id: 'platform-games-5',
    name: '博览群书',
    description: '玩过 5 款不同的游戏。',
    group: 'platform',
    icon: 'books',
    target: 5,
    measure: (context) => clampProgress(playedKnownGames(context).length, 5),
  },
  {
    id: 'platform-all-games',
    name: '全能选手',
    description: '玩遍当前已上线的全部游戏。',
    group: 'platform',
    icon: 'crown',
    measure: (context) =>
      clampProgress(playedKnownGames(context).length, Math.max(1, context.gameIds.length)),
  },
  {
    id: 'platform-all-categories',
    name: '六边形玩家',
    description: '玩过的游戏覆盖全部游戏分类。',
    group: 'platform',
    icon: 'hexagon',
    measure: (context) =>
      clampProgress(coveredCategories(context), Math.max(1, context.categoryIds.length)),
  },
  {
    id: 'platform-plays-20',
    name: '常客',
    description: '累计游玩 20 次（每次进入游戏运行计 1 次）。',
    group: 'platform',
    icon: 'calendar',
    target: 20,
    measure: (context) => clampProgress(context.totalPlays, 20),
  },
  {
    id: 'platform-favorites-10',
    name: '收藏达人',
    description: '收藏 10 款不同的游戏。',
    group: 'platform',
    icon: 'bookmark',
    target: 10,
    measure: (context) => clampProgress(favoriteKnownGames(context).length, 10),
  },
  {
    id: 'platform-favorites-25',
    name: '珍藏满架',
    description: '收藏 25 款不同的游戏。',
    group: 'platform',
    icon: 'chest',
    target: 25,
    measure: (context) => clampProgress(favoriteKnownGames(context).length, 25),
  },
  {
    id: 'platform-games-25',
    name: '渐入佳境',
    description: '玩过 25 款不同的游戏。',
    group: 'platform',
    icon: 'compass',
    target: 25,
    measure: (context) => clampProgress(playedKnownGames(context).length, 25),
  },
  {
    id: 'platform-games-50',
    name: '资深玩家',
    description: '玩过 50 款不同的游戏。',
    group: 'platform',
    icon: 'medal',
    target: 50,
    measure: (context) => clampProgress(playedKnownGames(context).length, 50),
  },
  {
    id: 'platform-games-75',
    name: '游戏行家',
    description: '玩过 75 款不同的游戏。',
    group: 'platform',
    icon: 'gem',
    target: 75,
    measure: (context) => clampProgress(playedKnownGames(context).length, 75),
  },
  {
    id: 'platform-games-100',
    name: '百游宗师',
    description: '玩过 100 款不同的游戏。',
    group: 'platform',
    icon: 'trophy',
    target: 100,
    measure: (context) => clampProgress(playedKnownGames(context).length, 100),
  },
  {
    id: 'platform-plays-50',
    name: '熟门熟路',
    description: '累计游玩 50 次（每次进入游戏运行计 1 次）。',
    group: 'platform',
    icon: 'flame',
    target: 50,
    measure: (context) => clampProgress(context.totalPlays, 50),
  },
  {
    id: 'platform-plays-100',
    name: '百战老将',
    description: '累计游玩 100 次（每次进入游戏运行计 1 次）。',
    group: 'platform',
    icon: 'hourglass',
    target: 100,
    measure: (context) => clampProgress(context.totalPlays, 100),
  },
  {
    id: 'platform-plays-250',
    name: '坚持不懈',
    description: '累计游玩 250 次（每次进入游戏运行计 1 次）。',
    group: 'platform',
    icon: 'star',
    target: 250,
    measure: (context) => clampProgress(context.totalPlays, 250),
  },
  {
    id: 'platform-plays-500',
    name: '游戏人生',
    description: '累计游玩 500 次（每次进入游戏运行计 1 次）。',
    group: 'platform',
    icon: 'infinity',
    target: 500,
    measure: (context) => clampProgress(context.totalPlays, 500),
  },
  {
    id: 'platform-category-arcade',
    name: '街机厅常客',
    description: '玩遍全部街机（Arcade）分类游戏。',
    group: 'platform',
    icon: 'joystick',
    measure: (context) => categoryCollectionProgress(context, 'arcade'),
  },
  {
    id: 'platform-category-puzzle',
    name: '解谜大师',
    description: '玩遍全部益智（Puzzle）分类游戏。',
    group: 'platform',
    icon: 'puzzle',
    measure: (context) => categoryCollectionProgress(context, 'puzzle'),
  },
  {
    id: 'platform-category-action',
    name: '动作达人',
    description: '玩遍全部动作（Action）分类游戏。',
    group: 'platform',
    icon: 'bolt',
    measure: (context) => categoryCollectionProgress(context, 'action'),
  },
  {
    id: 'platform-category-strategy',
    name: '策略军师',
    description: '玩遍全部策略（Strategy）分类游戏。',
    group: 'platform',
    icon: 'flag',
    measure: (context) => categoryCollectionProgress(context, 'strategy'),
  },
  {
    id: 'platform-category-casual',
    name: '休闲时光',
    description: '玩遍全部休闲（Casual）分类游戏。',
    group: 'platform',
    icon: 'dice',
    measure: (context) => categoryCollectionProgress(context, 'casual'),
  },
  {
    id: 'platform-category-classic',
    name: '经典藏家',
    description: '玩遍全部经典（Classic）分类游戏。',
    group: 'platform',
    icon: 'laurel',
    measure: (context) => categoryCollectionProgress(context, 'classic'),
  },
];

const GAME_ACHIEVEMENTS: readonly AchievementDefinition[] = [
  {
    id: 'snake-score-30',
    name: '蛇行千里',
    description: '在 Snake 中得分达到 30。',
    group: 'game',
    icon: 'snake',
    gameId: 'snake',
  },
  {
    id: 'minesweeper-expert',
    name: '排雷专家',
    description: '完成扫雷高级难度。',
    group: 'game',
    icon: 'mine',
    gameId: 'minesweeper',
  },
  {
    id: 'tetris-four-lines',
    name: '四行齐消',
    description: '在俄罗斯方块中一次消除 4 行。',
    group: 'game',
    icon: 'blocks',
    gameId: 'tetris',
  },
  {
    id: '2048-tile-2048',
    name: '2048 达人',
    description: '在 2048 中合成 2048。',
    group: 'game',
    icon: 'tile2048',
    gameId: '2048',
  },
  {
    id: 'brick-breaker-clear',
    name: '破砖大师',
    description: '在砖块爆破中通关全部关卡。',
    group: 'game',
    icon: 'brick',
    gameId: 'brick-breaker',
  },
  {
    id: 'gomoku-hard-ai',
    name: '棋高一着',
    description: '在五子棋中击败困难 AI。',
    group: 'game',
    icon: 'gomoku',
    gameId: 'gomoku',
  },
  {
    id: 'memory-match-hard',
    name: '记忆超人',
    description: '完成记忆翻牌困难难度。',
    group: 'game',
    icon: 'cards',
    gameId: 'memory-match',
  },
  {
    id: 'sudoku-expert',
    name: '数独大师',
    description: '完成数独专家难度。',
    group: 'game',
    icon: 'sudoku',
    gameId: 'sudoku',
  },
  {
    id: 'table-tennis-hard-win',
    name: '乒乓王者',
    description: '在乒乓球困难难度中获胜。',
    group: 'game',
    icon: 'paddle',
    gameId: 'table-tennis',
  },
  {
    id: 'space-shooter-wave-5',
    name: '星际守卫',
    description: '在星际防线中到达第 5 波。',
    group: 'game',
    icon: 'rocket',
    gameId: 'space-shooter',
  },
  {
    id: 'link-match-hard',
    name: '眼疾手快',
    description: '完成连连看困难难度。',
    group: 'game',
    icon: 'link',
    gameId: 'link-match',
  },
  {
    id: 'sokoban-par-clear',
    name: '推箱入微',
    description: '用最优步数完成任意一个推箱子关卡。',
    group: 'game',
    icon: 'sokoban',
    gameId: 'sokoban',
  },
  {
    id: 'whack-a-mole-score-400',
    name: '地鼠克星',
    description: '在打地鼠中单局得分达到 400。',
    group: 'game',
    icon: 'mole',
    gameId: 'whack-a-mole',
  },
  {
    id: 'connect-four-hard-ai',
    name: '连珠妙手',
    description: '在四子棋中击败困难 AI。',
    group: 'game',
    icon: 'connect4',
    gameId: 'connect-four',
  },
  {
    id: 'neon-dodge-wave-3',
    name: '霓虹行者',
    description: '在霓虹躲避中到达第 3 波。',
    group: 'game',
    icon: 'neon',
    gameId: 'neon-dodge',
  },
  {
    id: 'klondike-win',
    name: '纸牌大师',
    description: '赢得任意一局纸牌接龙（抽 1 或抽 3 张均可）。',
    group: 'game',
    icon: 'klondike',
    gameId: 'klondike',
  },
  {
    id: 'nonogram-15x15',
    name: '像素画师',
    description: '完成任意一个 15×15 的数织谜题。',
    group: 'game',
    icon: 'nonogram',
    gameId: 'nonogram',
  },
  {
    id: 'tower-defense-victory',
    name: '晶核守护者',
    description: '在晶核守卫中通关全部波次并获胜。',
    group: 'game',
    icon: 'tower',
    gameId: 'tower-defense',
  },
  {
    id: 'endless-runner-300m',
    name: '星尘飞人',
    description: '在星尘快跑中单局跑出 300 米。',
    group: 'game',
    icon: 'runner',
    gameId: 'endless-runner',
  },
];

/**
 * All 41 achievements: 22 platform achievements (launch/favorites/plays/game-count
 * tiers and six category collections) + 19 game milestones.
 *
 * Coverage: the 19 classic games have dedicated milestones. Every registered game
 * belongs to at least one of the six categories, so the category-collection
 * achievements (plus the distinct-games tiers and all-games achievement) give every
 * one of the 100 games an achievement path without per-game event wiring.
 */
export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  ...PLATFORM_ACHIEVEMENTS,
  ...GAME_ACHIEVEMENTS,
];

export const ACHIEVEMENTS_BY_ID: ReadonlyMap<string, AchievementDefinition> = new Map(
  ACHIEVEMENTS.map((achievement) => [achievement.id, achievement]),
);

export const ACHIEVEMENT_IDS: ReadonlySet<string> = new Set(ACHIEVEMENTS.map((item) => item.id));

const DIFFICULTY_3: readonly string[] = ['easy', 'normal', 'hard'] satisfies Difficulty3[];
const MINESWEEPER_DIFFICULTIES: readonly string[] = ['beginner', 'intermediate', 'expert'];
const SUDOKU_DIFFICULTIES: readonly string[] = ['easy', 'normal', 'hard', 'expert'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isOneOf = (value: unknown, allowed: readonly string[]): value is string =>
  typeof value === 'string' && allowed.includes(value);

/** Distance in metres that unlocks the Endless Runner milestone. */
export const ENDLESS_RUNNER_DISTANCE_TARGET = 300;
/** Minimum square size that unlocks the Nonogram milestone. */
export const NONOGRAM_TILE_TARGET = 15;

/**
 * Validates an unknown value and returns a clean `GameEvent`, or `null` when it is
 * unknown or malformed. Extra fields are dropped.
 */
export function normalizeGameEvent(raw: unknown): GameEvent | null {
  if (!isRecord(raw)) return null;
  const { gameId, type } = raw;
  if (typeof gameId !== 'string' || typeof type !== 'string') return null;

  switch (gameId) {
    case 'snake':
      return type === 'score' && isFiniteNumber(raw.score)
        ? { gameId, type, score: raw.score }
        : null;
    case 'minesweeper':
      return type === 'game-won' && isOneOf(raw.difficulty, MINESWEEPER_DIFFICULTIES)
        ? {
            gameId,
            type,
            difficulty: raw.difficulty as 'beginner' | 'intermediate' | 'expert',
          }
        : null;
    case 'tetris':
      return type === 'lines-cleared' && isFiniteNumber(raw.count)
        ? { gameId, type, count: raw.count }
        : null;
    case '2048':
      return type === 'tile-reached' && isFiniteNumber(raw.value)
        ? { gameId, type, value: raw.value }
        : null;
    case 'brick-breaker':
      return type === 'game-won' ? { gameId, type } : null;
    case 'gomoku': {
      if (type !== 'match-won') return null;
      if (raw.opponent !== 'ai' && raw.opponent !== 'pvp') return null;
      if (raw.difficulty === undefined) return { gameId, type, opponent: raw.opponent };
      if (!isOneOf(raw.difficulty, DIFFICULTY_3)) return null;
      return {
        gameId,
        type,
        opponent: raw.opponent,
        difficulty: raw.difficulty as Difficulty3,
      };
    }
    case 'memory-match':
    case 'link-match':
      return type === 'completed' && isOneOf(raw.difficulty, DIFFICULTY_3)
        ? { gameId, type, difficulty: raw.difficulty as Difficulty3 }
        : null;
    case 'sudoku':
      return type === 'completed' && isOneOf(raw.difficulty, SUDOKU_DIFFICULTIES)
        ? { gameId, type, difficulty: raw.difficulty as Difficulty3 | 'expert' }
        : null;
    case 'table-tennis':
      return type === 'match-won' && isOneOf(raw.difficulty, DIFFICULTY_3)
        ? { gameId, type, difficulty: raw.difficulty as Difficulty3 }
        : null;
    case 'space-shooter':
      return type === 'wave-reached' && isFiniteNumber(raw.wave)
        ? { gameId, type, wave: raw.wave }
        : null;
    case 'sokoban':
      return type === 'level-completed' &&
        typeof raw.levelId === 'string' &&
        raw.levelId.length > 0 &&
        isFiniteNumber(raw.steps) &&
        raw.steps >= 1 &&
        isFiniteNumber(raw.par) &&
        raw.par >= 1
        ? { gameId, type, levelId: raw.levelId, steps: raw.steps, par: raw.par }
        : null;
    case 'whack-a-mole':
      return type === 'round-finished' &&
        isFiniteNumber(raw.score) &&
        isOneOf(raw.difficulty, DIFFICULTY_3)
        ? { gameId, type, score: raw.score, difficulty: raw.difficulty as Difficulty3 }
        : null;
    case 'connect-four': {
      if (type !== 'match-won') return null;
      if (raw.opponent !== 'ai' && raw.opponent !== 'pvp') return null;
      if (raw.difficulty === undefined) return { gameId, type, opponent: raw.opponent };
      if (!isOneOf(raw.difficulty, DIFFICULTY_3)) return null;
      return {
        gameId,
        type,
        opponent: raw.opponent,
        difficulty: raw.difficulty as Difficulty3,
      };
    }
    case 'neon-dodge':
      return type === 'wave-reached' && isFiniteNumber(raw.wave)
        ? { gameId, type, wave: raw.wave }
        : null;
    case 'klondike':
      return type === 'game-won' && (raw.drawMode === 1 || raw.drawMode === 3)
        ? { gameId, type, drawMode: raw.drawMode }
        : null;
    case 'nonogram':
      return type === 'puzzle-completed' &&
        typeof raw.puzzleId === 'string' &&
        raw.puzzleId.length > 0 &&
        isFiniteNumber(raw.size) &&
        raw.size > 0
        ? { gameId, type, puzzleId: raw.puzzleId, size: raw.size }
        : null;
    case 'tower-defense':
      return type === 'game-won' ? { gameId, type } : null;
    case 'endless-runner':
      return type === 'distance-reached' && isFiniteNumber(raw.distance) && raw.distance >= 0
        ? { gameId, type, distance: raw.distance }
        : null;
    default:
      return null;
  }
}

/** Returns the definition ids whose milestone `event` satisfies. */
export function matchedAchievementIds(event: GameEvent): string[] {
  switch (event.gameId) {
    case 'snake':
      return event.type === 'score' && event.score >= 30 ? ['snake-score-30'] : [];
    case 'minesweeper':
      return event.type === 'game-won' && event.difficulty === 'expert'
        ? ['minesweeper-expert']
        : [];
    case 'tetris':
      return event.type === 'lines-cleared' && event.count >= 4 ? ['tetris-four-lines'] : [];
    case '2048':
      return event.type === 'tile-reached' && event.value >= 2048 ? ['2048-tile-2048'] : [];
    case 'brick-breaker':
      return event.type === 'game-won' ? ['brick-breaker-clear'] : [];
    case 'gomoku':
      return event.type === 'match-won' && event.opponent === 'ai' && event.difficulty === 'hard'
        ? ['gomoku-hard-ai']
        : [];
    case 'memory-match':
      return event.type === 'completed' && event.difficulty === 'hard' ? ['memory-match-hard'] : [];
    case 'sudoku':
      return event.type === 'completed' && event.difficulty === 'expert' ? ['sudoku-expert'] : [];
    case 'table-tennis':
      return event.type === 'match-won' && event.difficulty === 'hard'
        ? ['table-tennis-hard-win']
        : [];
    case 'space-shooter':
      return event.type === 'wave-reached' && event.wave >= 5 ? ['space-shooter-wave-5'] : [];
    case 'link-match':
      return event.type === 'completed' && event.difficulty === 'hard' ? ['link-match-hard'] : [];
    case 'sokoban':
      return event.type === 'level-completed' && event.steps <= event.par
        ? ['sokoban-par-clear']
        : [];
    case 'whack-a-mole':
      return event.type === 'round-finished' && event.score >= 400
        ? ['whack-a-mole-score-400']
        : [];
    case 'connect-four':
      return event.type === 'match-won' && event.opponent === 'ai' && event.difficulty === 'hard'
        ? ['connect-four-hard-ai']
        : [];
    case 'neon-dodge':
      return event.type === 'wave-reached' && event.wave >= 3 ? ['neon-dodge-wave-3'] : [];
    case 'klondike':
      return event.type === 'game-won' ? ['klondike-win'] : [];
    case 'nonogram':
      return event.type === 'puzzle-completed' && event.size >= NONOGRAM_TILE_TARGET
        ? ['nonogram-15x15']
        : [];
    case 'tower-defense':
      return event.type === 'game-won' ? ['tower-defense-victory'] : [];
    case 'endless-runner':
      return event.type === 'distance-reached' && event.distance >= ENDLESS_RUNNER_DISTANCE_TARGET
        ? ['endless-runner-300m']
        : [];
    default:
      return [];
  }
}

/** Evaluates countable progress for every achievement against the current context. */
export function computeProgress(
  context: AchievementProgressContext,
): Record<string, AchievementProgress> {
  const result: Record<string, AchievementProgress> = {};
  for (const achievement of ACHIEVEMENTS) {
    if (achievement.group === 'platform' && achievement.measure) {
      result[achievement.id] = achievement.measure(context);
    } else {
      result[achievement.id] = { current: 0, target: 1 };
    }
  }
  return result;
}
