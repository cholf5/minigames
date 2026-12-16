import type { AchievementGroup, AchievementIconKey } from '../achievements/types';

/** Visual theme of a share card. Follows the app's resolved theme when generated. */
export type ShareCardTheme = 'light' | 'dark';

/** One achievement as shown on a share card. */
export interface ShareAchievementItem {
  id: string;
  name: string;
  icon: AchievementIconKey;
  group: AchievementGroup;
  gameId?: string;
  /** Registered game name for game milestones. */
  gameName?: string;
  unlocked: boolean;
  unlockedAt?: number;
}

interface ShareCardBase {
  theme: ShareCardTheme;
  generatedAt: number;
  /** Local calendar date, e.g. `2026/12/16`. */
  dateLabel: string;
  /** Suggested PNG file name including the date. */
  filename: string;
  /** Ready-to-use text for the Web Share sheet / clipboard. */
  shareText: string;
}

export interface AchievementsShareData extends ShareCardBase {
  kind: 'achievements';
  unlockedCount: number;
  totalCount: number;
  /** 0–100, rounded. */
  percent: number;
  totalPlays: number;
  playedGameCount: number;
  favoriteCount: number;
  /** Platform achievements (6). */
  platform: ShareAchievementItem[];
  /** Game milestones (19). */
  game: ShareAchievementItem[];
}

export interface GameShareData extends ShareCardBase {
  kind: 'game';
  gameId: string;
  name: string;
  description: string;
  /** Chinese category labels. */
  categories: string[];
  favorite: boolean;
  /** Cover URL imported by the game metadata (SVG). */
  coverUrl: string;
  /** Achievements owned by this game. */
  achievements: ShareAchievementItem[];
  unlockedCount: number;
  totalCount: number;
  percent: number;
}

export type ShareCardData = AchievementsShareData | GameShareData;

export interface ShareCardSize {
  width: number;
  height: number;
}
