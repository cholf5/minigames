import { describe, expect, it } from 'vitest';
import type { AchievementDefinition } from '../achievements/types';
import {
  ACHIEVEMENTS_CARD_SIZE,
  GAME_CARD_SIZE,
  PROGRESS_RING_START,
  achievementsFilename,
  achievementsShareText,
  buildAchievementsShareData,
  buildGameShareData,
  formatShareDate,
  formatShareFileDate,
  gameFilename,
  gameShareText,
  getShareSize,
  progressRingSweep,
  sharePercent,
} from './data';

const NOW = new Date(2026, 11, 16, 15, 30).getTime();

const DEFINITIONS: readonly AchievementDefinition[] = [
  {
    id: 'platform-first',
    name: '初来乍到',
    description: '首次启动游戏。',
    group: 'platform',
    icon: 'spark',
    target: 1,
  },
  {
    id: 'platform-favorites',
    name: '小有收藏',
    description: '收藏 3 款游戏。',
    group: 'platform',
    icon: 'heart',
    target: 3,
  },
  {
    id: 'snake-score',
    name: '蛇行千里',
    description: 'Snake 得分达到 30。',
    group: 'game',
    icon: 'snake',
    gameId: 'snake',
  },
  {
    id: '2048-tile',
    name: '2048 达人',
    description: '合成 2048。',
    group: 'game',
    icon: 'tile2048',
    gameId: '2048',
  },
];

describe('share percentages and rings', () => {
  it('rounds and clamps unlocked/total ratios', () => {
    expect(sharePercent(0, 25)).toBe(0);
    expect(sharePercent(3, 4)).toBe(75);
    expect(sharePercent(1, 3)).toBe(33);
    expect(sharePercent(30, 25)).toBe(100);
    expect(sharePercent(-2, 25)).toBe(0);
    expect(sharePercent(0, 0)).toBe(0);
    expect(sharePercent(Number.NaN, 10)).toBe(0);
  });

  it('maps percentages to ring sweep angles starting at 12 o’clock', () => {
    expect(PROGRESS_RING_START).toBeCloseTo(-Math.PI / 2);
    expect(progressRingSweep(0)).toBe(0);
    expect(progressRingSweep(50)).toBeCloseTo(Math.PI);
    expect(progressRingSweep(100)).toBeCloseTo(Math.PI * 2);
    expect(progressRingSweep(150)).toBeCloseTo(Math.PI * 2);
    expect(progressRingSweep(-1)).toBe(0);
    expect(progressRingSweep(Number.NaN)).toBe(0);
  });
});

describe('share dates, file names and text', () => {
  it('formats local dates for display and file names', () => {
    expect(formatShareDate(NOW)).toBe('2026/12/16');
    expect(formatShareFileDate(NOW)).toBe('2026-12-16');
    expect(formatShareDate(Number.NaN)).toBe('----/--/--');
    expect(formatShareFileDate(Number.NaN)).toBe('unknown-date');
  });

  it('builds safe file names', () => {
    expect(achievementsFilename(NOW)).toBe('mini-games-achievements-2026-12-16.png');
    expect(gameFilename('snake', NOW)).toBe('mini-games-snake-2026-12-16.png');
    expect(gameFilename('Weird Game!', NOW)).toBe('mini-games-weird-game-2026-12-16.png');
    expect(gameFilename('***', NOW)).toBe('mini-games-game-2026-12-16.png');
  });

  it('builds share text with counts and percentages', () => {
    expect(achievementsShareText(12, 25)).toContain('12 / 25');
    expect(achievementsShareText(12, 25)).toContain('48%');
    expect(achievementsShareText(0, 25)).toContain('0%');
    expect(gameShareText('Snake', 1, 1)).toContain('《Snake》');
    expect(gameShareText('Snake', 1, 1)).toContain('1/1');
    expect(gameShareText('Snake', 0, 0)).toContain('等你来挑战');
  });

  it('reports stable card sizes', () => {
    expect(getShareSize({ kind: 'achievements' })).toEqual(ACHIEVEMENTS_CARD_SIZE);
    expect(getShareSize({ kind: 'game' })).toEqual(GAME_CARD_SIZE);
    expect(ACHIEVEMENTS_CARD_SIZE).toEqual({ width: 1080, height: 1350 });
    expect(GAME_CARD_SIZE).toEqual({ width: 1080, height: 1080 });
  });
});

describe('buildAchievementsShareData', () => {
  it('summarises progress and groups achievements', () => {
    const data = buildAchievementsShareData(
      {
        unlocked: {
          'platform-first': NOW - 1000,
          'snake-score': NOW - 500,
          'unknown-id': NOW,
        },
        totalPlays: 12.9,
        playedGameIds: ['snake', 'snake', '2048', ''],
        favoriteCount: 2.7,
      },
      {
        definitions: DEFINITIONS,
        now: NOW,
        theme: 'light',
        gameNameFor: (gameId) => (gameId === 'snake' ? 'Snake' : undefined),
      },
    );

    expect(data.kind).toBe('achievements');
    expect(data.theme).toBe('light');
    expect(data.unlockedCount).toBe(2);
    expect(data.totalCount).toBe(4);
    expect(data.percent).toBe(50);
    expect(data.totalPlays).toBe(12);
    expect(data.playedGameCount).toBe(2);
    expect(data.favoriteCount).toBe(2);
    expect(data.platform).toHaveLength(2);
    expect(data.game).toHaveLength(2);
    expect(data.platform[0]).toMatchObject({
      id: 'platform-first',
      unlocked: true,
      unlockedAt: NOW - 1000,
    });
    expect(data.platform[1]).toMatchObject({ id: 'platform-favorites', unlocked: false });
    expect(data.game[0]).toMatchObject({
      id: 'snake-score',
      unlocked: true,
      gameId: 'snake',
      gameName: 'Snake',
    });
    expect(data.game[1]).not.toHaveProperty('gameName');
    expect(data.dateLabel).toBe('2026/12/16');
    expect(data.filename).toBe('mini-games-achievements-2026-12-16.png');
    expect(data.shareText).toContain('2 / 4');
  });

  it('handles a fresh profile with nothing unlocked', () => {
    const data = buildAchievementsShareData(
      { unlocked: {}, totalPlays: 0, playedGameIds: [], favoriteCount: 0 },
      { definitions: DEFINITIONS, now: NOW },
    );
    expect(data.unlockedCount).toBe(0);
    expect(data.percent).toBe(0);
    expect(data.theme).toBe('dark');
    expect(data.platform.every((item) => !item.unlocked)).toBe(true);
    expect(data.game.every((item) => !item.unlocked)).toBe(true);
  });

  it('sanitises non-finite counters', () => {
    const data = buildAchievementsShareData(
      {
        unlocked: {},
        totalPlays: Number.NaN,
        playedGameIds: [],
        favoriteCount: Number.POSITIVE_INFINITY,
      },
      { definitions: DEFINITIONS, now: NOW },
    );
    expect(data.totalPlays).toBe(0);
    expect(data.favoriteCount).toBe(0);
  });

  it('uses the built-in catalogue when definitions are omitted', () => {
    const data = buildAchievementsShareData(
      { unlocked: {}, totalPlays: 0, playedGameIds: [], favoriteCount: 0 },
      { now: NOW },
    );
    expect(data.totalCount).toBe(41);
    expect(data.platform).toHaveLength(22);
    expect(data.game).toHaveLength(19);
  });
});

describe('buildGameShareData', () => {
  const game = {
    id: 'snake',
    name: 'Snake',
    description: '操控小蛇吞下果实。',
    category: ['arcade', 'classic'],
    thumbnail: '/assets/snake-cover.svg',
  };

  it('collects game metadata, categories and its milestone', () => {
    const data = buildGameShareData(game, {
      definitions: DEFINITIONS,
      unlocked: { 'snake-score': NOW, '2048-tile': NOW },
      favorite: true,
      now: NOW,
      theme: 'light',
      categoryLabel: (id) => ({ arcade: '街机', classic: '经典' })[id as 'arcade' | 'classic'],
    });

    expect(data.kind).toBe('game');
    expect(data.gameId).toBe('snake');
    expect(data.name).toBe('Snake');
    expect(data.categories).toEqual(['街机', '经典']);
    expect(data.favorite).toBe(true);
    expect(data.coverUrl).toBe('/assets/snake-cover.svg');
    expect(data.achievements).toHaveLength(1);
    expect(data.achievements[0]).toMatchObject({
      id: 'snake-score',
      unlocked: true,
      gameName: 'Snake',
    });
    expect(data.unlockedCount).toBe(1);
    expect(data.totalCount).toBe(1);
    expect(data.percent).toBe(100);
    expect(data.filename).toBe('mini-games-snake-2026-12-16.png');
    expect(data.shareText).toContain('已解锁 1/1 个专属成就');
  });

  it('handles games without milestones and unearned milestones', () => {
    const noMilestones = buildGameShareData(
      { ...game, id: 'new-game' },
      { definitions: DEFINITIONS, now: NOW },
    );
    expect(noMilestones.achievements).toEqual([]);
    expect(noMilestones.totalCount).toBe(0);
    expect(noMilestones.percent).toBe(0);
    expect(noMilestones.shareText).toContain('等你来挑战');

    const unearned = buildGameShareData(game, { definitions: DEFINITIONS, now: NOW });
    expect(unearned.unlockedCount).toBe(0);
    expect(unearned.achievements[0].unlocked).toBe(false);
    expect(unearned.favorite).toBe(false);
    expect(unearned.shareText).toContain('已解锁 0/1 个专属成就');
  });

  it('drops unknown category ids and uses Chinese labels by default', () => {
    const data = buildGameShareData(
      { ...game, category: ['arcade', 'unknown'] },
      { definitions: DEFINITIONS, now: NOW },
    );
    expect(data.categories).toEqual(['街机']);
  });
});
