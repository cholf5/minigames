import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { NavBar } from '../app/layout/NavBar';
import { useTheme } from '../app/theme';
import { AchievementCard } from '../components/AchievementCard';
import { ShareCardDialog } from '../components/ShareCardDialog';
import { IconArrowLeft, IconShare, IconTrophy } from '../components/icons';
import { achievements } from '../core/Achievements';
import { ACHIEVEMENTS } from '../core/achievements/definitions';
import type { AchievementGroup } from '../core/achievements/types';
import { sound } from '../core/Sound';
import { buildAchievementsShareData, type AchievementsShareData } from '../core/share';
import { gameRegistry } from '../games/registry';

type Filter = 'all' | AchievementGroup;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'platform', label: '平台成就' },
  { value: 'game', label: '游戏里程碑' },
];

export function AchievementsPage() {
  const snapshot = useSyncExternalStore(achievements.subscribe, achievements.getSnapshot);
  const { theme } = useTheme();
  const [filter, setFilter] = useState<Filter>('all');
  const [shareData, setShareData] = useState<AchievementsShareData | null>(null);

  useEffect(() => {
    document.title = '成就 · Mini Games Collection';
    return () => {
      document.title = 'Mini Games Collection';
    };
  }, []);

  const openShare = useCallback(() => {
    sound.play('click');
    setShareData(
      buildAchievementsShareData(snapshot, {
        theme,
        gameNameFor: (gameId) => gameRegistry.get(gameId)?.name,
      }),
    );
  }, [snapshot, theme]);

  const closeShare = useCallback(() => setShareData(null), []);

  const counts = useMemo(() => {
    const count = (group?: AchievementGroup) => {
      const list = group ? ACHIEVEMENTS.filter((item) => item.group === group) : ACHIEVEMENTS;
      return {
        unlocked: list.filter((item) => snapshot.unlocked[item.id] !== undefined).length,
        total: list.length,
      };
    };
    return { all: count(), platform: count('platform'), game: count('game') };
  }, [snapshot.unlocked]);

  const visible = useMemo(
    () => ACHIEVEMENTS.filter((item) => filter === 'all' || item.group === filter),
    [filter],
  );

  const percent =
    snapshot.totalCount > 0 ? Math.round((snapshot.unlockedCount / snapshot.totalCount) * 100) : 0;
  const playedCount = snapshot.playedGameIds.length;

  return (
    <div className="min-h-dvh">
      <NavBar activePage="achievements" />

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <IconArrowLeft className="h-4 w-4" />
          返回大厅
        </Link>

        <div className="mt-4 flex items-start gap-3 sm:items-center sm:gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-lg shadow-accent/25 sm:h-14 sm:w-14">
            <IconTrophy className="h-6 w-6 sm:h-7 sm:w-7" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">成就</h1>
            <p className="mt-1 text-sm text-muted">
              游玩、收藏、集齐分类并挑战游戏里程碑，收集属于你的荣誉徽章。
            </p>
          </div>
        </div>

        <section
          aria-label="成就总进度"
          className="mt-6 rounded-2xl border border-border bg-surface p-4 shadow-lg sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">总进度</p>
              <p className="mt-1 text-lg font-bold text-fg sm:text-xl">
                已解锁 <span className="text-accent">{snapshot.unlockedCount}</span> /{' '}
                {snapshot.totalCount}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-sm font-semibold tabular-nums text-accent">
                {percent}%
              </span>
              <button
                type="button"
                onClick={openShare}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-sm font-semibold text-white shadow-md shadow-accent/25 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <IconShare className="h-4 w-4" />
                生成分享图
              </button>
            </div>
          </div>
          <div
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface-2 ring-1 ring-border"
            role="progressbar"
            aria-label="成就总进度"
            aria-valuemin={0}
            aria-valuemax={snapshot.totalCount}
            aria-valuenow={snapshot.unlockedCount}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-medium text-muted sm:text-sm">
            <span className="rounded-full border border-border bg-bg-soft px-3 py-1">
              累计游玩 <span className="font-semibold text-fg">{snapshot.totalPlays}</span> 次
            </span>
            <span className="rounded-full border border-border bg-bg-soft px-3 py-1">
              玩过 <span className="font-semibold text-fg">{playedCount}</span> 款游戏
            </span>
            <span className="rounded-full border border-border bg-bg-soft px-3 py-1">
              收藏 <span className="font-semibold text-fg">{snapshot.favoriteCount}</span> 款游戏
            </span>
          </div>
        </section>

        <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="筛选成就">
          {FILTERS.map((item) => {
            const active = filter === item.value;
            const groupCount = counts[item.value];
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.value)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-transparent bg-accent text-white shadow-md shadow-accent/25'
                    : 'border-border bg-surface text-muted hover:border-accent/40 hover:text-fg'
                }`}
              >
                {item.label}
                <span
                  className={`rounded-full px-1.5 text-[11px] tabular-nums leading-4 ${
                    active ? 'bg-white/20 text-white' : 'bg-surface-2 text-muted'
                  }`}
                >
                  {groupCount.unlocked}/{groupCount.total}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((achievement) => (
            <AchievementCard
              key={achievement.id}
              achievement={achievement}
              unlockedAt={snapshot.unlocked[achievement.id]}
              progress={snapshot.progress[achievement.id]}
              gameName={
                achievement.gameId
                  ? (gameRegistry.get(achievement.gameId)?.name ?? achievement.gameId)
                  : undefined
              }
              showProgress={achievement.group === 'platform'}
            />
          ))}
        </div>
      </main>

      {shareData && <ShareCardDialog data={shareData} onClose={closeShare} />}
    </div>
  );
}
