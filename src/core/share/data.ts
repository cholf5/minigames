import { getCategory } from '../../games/categories';
import { ACHIEVEMENTS } from '../achievements/definitions';
import type { AchievementDefinition } from '../achievements/types';
import type {
  AchievementsShareData,
  GameShareData,
  ShareAchievementItem,
  ShareCardSize,
  ShareCardTheme,
} from './types';

export const SHARE_BRAND_NAME = 'Mini Games Collection';
export const ACHIEVEMENTS_CARD_SIZE: ShareCardSize = { width: 1080, height: 1350 };
export const GAME_CARD_SIZE: ShareCardSize = { width: 1080, height: 1080 };
/** Progress rings start at 12 o'clock. */
export const PROGRESS_RING_START = -Math.PI / 2;

/** Rounds and clamps an unlocked/total ratio to a whole percentage (0–100). */
export function sharePercent(unlocked: number, total: number): number {
  if (!Number.isFinite(unlocked) || !Number.isFinite(total) || total <= 0) return 0;
  const percent = Math.round((Math.max(0, unlocked) / total) * 100);
  return Math.max(0, Math.min(100, percent));
}

const safeCount = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

/** Sweep angle in radians for a progress ring. */
export function progressRingSweep(percent: number): number {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  return (clamped / 100) * Math.PI * 2;
}

/** Card pixel size per kind (PNG output size). */
export function getShareSize(data: { kind: 'achievements' | 'game' }): ShareCardSize {
  return data.kind === 'achievements' ? ACHIEVEMENTS_CARD_SIZE : GAME_CARD_SIZE;
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Local date as `2026/12/16` for display on the card. */
export function formatShareDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '----/--/--';
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
}

/** Local date as `2026-12-16` for file names. */
export function formatShareFileDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'unknown-date';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

const safeFileSegment = (value: string, fallback: string): string => {
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return clean.length > 0 ? clean : fallback;
};

export function achievementsFilename(timestamp: number): string {
  return `mini-games-achievements-${formatShareFileDate(timestamp)}.png`;
}

export function gameFilename(gameId: string, timestamp: number): string {
  return `mini-games-${safeFileSegment(gameId, 'game')}-${formatShareFileDate(timestamp)}.png`;
}

export function achievementsShareText(unlocked: number, total: number): string {
  const percent = sharePercent(unlocked, total);
  return `我在 ${SHARE_BRAND_NAME} 解锁了 ${unlocked} / ${total} 个成就（${percent}%），来一起挑战吧！`;
}

export function gameShareText(name: string, unlocked: number, total: number): string {
  const milestone = total > 0 ? `已解锁 ${unlocked}/${total} 个专属成就` : '等你来挑战';
  return `我在 ${SHARE_BRAND_NAME} 挑战《${name}》，${milestone}。来挑战我！`;
}

function toShareItem(
  definition: AchievementDefinition,
  unlocked: Readonly<Record<string, number>>,
  gameNameFor: (gameId: string) => string | undefined,
): ShareAchievementItem {
  const unlockedAt = unlocked[definition.id];
  const item: ShareAchievementItem = {
    id: definition.id,
    name: definition.name,
    icon: definition.icon,
    group: definition.group,
    unlocked: unlockedAt !== undefined,
  };
  if (definition.gameId) {
    item.gameId = definition.gameId;
    const gameName = gameNameFor(definition.gameId);
    if (gameName !== undefined) item.gameName = gameName;
  }
  if (unlockedAt !== undefined) item.unlockedAt = unlockedAt;
  return item;
}

export interface AchievementsShareSource {
  unlocked: Readonly<Record<string, number>>;
  totalPlays: number;
  playedGameIds: readonly string[];
  favoriteCount: number;
}

export interface AchievementsShareOptions {
  theme?: ShareCardTheme;
  now?: number;
  gameNameFor?: (gameId: string) => string | undefined;
  definitions?: readonly AchievementDefinition[];
}

/** Builds the pure data model for the achievements share card. */
export function buildAchievementsShareData(
  source: AchievementsShareSource,
  options: AchievementsShareOptions = {},
): AchievementsShareData {
  const definitions = options.definitions ?? ACHIEVEMENTS;
  const now = options.now ?? Date.now();
  const theme = options.theme ?? 'dark';
  const gameNameFor = options.gameNameFor ?? (() => undefined);

  const items = definitions.map((definition) =>
    toShareItem(definition, source.unlocked, gameNameFor),
  );
  const unlockedCount = items.filter((item) => item.unlocked).length;
  const totalCount = items.length;
  const percent = sharePercent(unlockedCount, totalCount);

  return {
    kind: 'achievements',
    theme,
    generatedAt: now,
    dateLabel: formatShareDate(now),
    filename: achievementsFilename(now),
    shareText: achievementsShareText(unlockedCount, totalCount),
    unlockedCount,
    totalCount,
    percent,
    totalPlays: safeCount(source.totalPlays),
    playedGameCount: new Set(source.playedGameIds.filter((id) => id.length > 0)).size,
    favoriteCount: safeCount(source.favoriteCount),
    platform: items.filter((item) => item.group === 'platform'),
    game: items.filter((item) => item.group === 'game'),
  };
}

export interface GameShareInput {
  id: string;
  name: string;
  description: string;
  category: readonly string[];
  thumbnail: string;
}

export interface GameShareOptions {
  unlocked?: Readonly<Record<string, number>>;
  favorite?: boolean;
  theme?: ShareCardTheme;
  now?: number;
  definitions?: readonly AchievementDefinition[];
  categoryLabel?: (categoryId: string) => string | undefined;
}

/** Builds the pure data model for a single-game challenge card. */
export function buildGameShareData(
  game: GameShareInput,
  options: GameShareOptions = {},
): GameShareData {
  const definitions = (options.definitions ?? ACHIEVEMENTS).filter(
    (definition) => definition.group === 'game' && definition.gameId === game.id,
  );
  const unlocked = options.unlocked ?? {};
  const now = options.now ?? Date.now();
  const theme = options.theme ?? 'dark';
  const categoryLabel = options.categoryLabel ?? ((id: string) => getCategory(id)?.label);

  const achievements = definitions.map((definition) =>
    toShareItem(definition, unlocked, () => game.name),
  );
  const unlockedCount = achievements.filter((item) => item.unlocked).length;
  const totalCount = achievements.length;

  return {
    kind: 'game',
    theme,
    generatedAt: now,
    dateLabel: formatShareDate(now),
    filename: gameFilename(game.id, now),
    shareText: gameShareText(game.name, unlockedCount, totalCount),
    gameId: game.id,
    name: game.name,
    description: game.description,
    categories: game.category
      .map((id) => categoryLabel(id))
      .filter((label): label is string => Boolean(label)),
    favorite: options.favorite ?? false,
    coverUrl: game.thumbnail,
    achievements,
    unlockedCount,
    totalCount,
    percent: sharePercent(unlockedCount, totalCount),
  };
}
