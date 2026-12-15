import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { NavBar, type LobbySection } from '../app/layout/NavBar';
import { GameCard } from '../components/GameCard';
import { GameCover } from '../components/GameCover';
import { IconArrowRight, IconClock, IconGrid, IconSearch, IconSparkles } from '../components/icons';
import type { GameMetadata } from '../core/GameModule';
import { recentPlays, type RecentPlay } from '../core/RecentPlays';
import { formatRelativeTime } from '../core/time';
import { CATEGORIES, type CategoryId } from '../games/categories';
import { gameRegistry } from '../games/registry';

function SectionHeading({
  icon,
  title,
  subtitle,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent ring-1 ring-accent/20">
        {icon}
      </div>
      <div>
        <h2 className="text-lg font-bold text-fg sm:text-xl">{title}</h2>
        {subtitle && <p className="text-xs text-muted sm:text-sm">{subtitle}</p>}
      </div>
    </div>
  );
}

function RecentCard({ game, play }: { game: GameMetadata; play: RecentPlay }) {
  return (
    <Link
      to={`/games/${game.id}`}
      className="group flex items-center gap-3 rounded-2xl border border-border bg-surface p-2.5 pr-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/50 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-[#0b1220]">
        <GameCover game={game} className="h-full w-full object-cover" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-fg transition-colors group-hover:text-accent">
          {game.name}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
          <IconClock className="h-3.5 w-3.5" />
          {formatRelativeTime(play.playedAt)}
        </p>
      </div>
      <IconArrowRight className="h-4 w-4 shrink-0 text-muted transition-all group-hover:translate-x-0.5 group-hover:text-accent" />
    </Link>
  );
}

export function LobbyPage() {
  const allGames = useMemo(() => gameRegistry.getAll(), []);
  const featuredGames = useMemo(() => allGames.filter((game) => game.featured), [allGames]);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null);
  const [recent, setRecent] = useState<RecentPlay[]>(() =>
    recentPlays.list().filter((play) => gameRegistry.has(play.gameId)),
  );

  useEffect(() => {
    document.title = 'Mini Games Collection';
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const hasFilters = normalizedQuery.length > 0 || activeCategory !== null;

  const filteredGames = useMemo(() => {
    return allGames.filter((game) => {
      if (activeCategory && !game.category.includes(activeCategory)) return false;
      if (!normalizedQuery) return true;
      return (
        game.name.toLowerCase().includes(normalizedQuery) ||
        game.description.toLowerCase().includes(normalizedQuery) ||
        game.id.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [allGames, activeCategory, normalizedQuery]);

  const scrollToSection = useCallback((section: LobbySection) => {
    if (section === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const id = section === 'categories' ? 'section-games' : 'section-recent';
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const resetFilters = () => {
    setQuery('');
    setActiveCategory(null);
  };

  const clearRecent = () => {
    recentPlays.clear();
    setRecent([]);
  };

  return (
    <div className="min-h-dvh">
      <NavBar query={query} onQueryChange={setQuery} onNavigateSection={scrollToSection} />

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-8 pt-10 sm:px-6 sm:pb-10 sm:pt-14">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
              <IconSparkles className="h-3.5 w-3.5" />
              开源 HTML5 小游戏合集
            </span>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-fg sm:text-5xl">
              打开浏览器，
              <span className="bg-gradient-to-r from-accent via-fuchsia-500 to-accent-2 bg-clip-text text-transparent">
                随时来一局
              </span>
            </h1>
            <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
              精选经典小游戏，纯前端运行，无需登录与安装。桌面和手机都能即点即玩，更多游戏持续加入中。
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-xs font-medium text-muted sm:text-sm">
              <span className="rounded-full border border-border bg-surface px-3 py-1">
                {allGames.length} 款游戏
              </span>
              <span className="rounded-full border border-border bg-surface px-3 py-1">
                {CATEGORIES.length} 个分类
              </span>
              <span className="rounded-full border border-border bg-surface px-3 py-1">
                本地保存最高分
              </span>
            </div>
          </div>
        </section>

        {/* Featured */}
        {featuredGames.length > 0 && (
          <section className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <SectionHeading
              icon={<IconSparkles className="h-5 w-5" />}
              title="推荐游戏"
              subtitle="先从这些开始"
            />
            <div
              className={`mt-4 grid gap-5 ${featuredGames.length > 1 ? 'md:grid-cols-2' : 'max-w-2xl'}`}
            >
              {featuredGames.map((game) => (
                <GameCard key={game.id} game={game} variant="featured" />
              ))}
            </div>
          </section>
        )}

        {/* All games */}
        <section id="section-games" className="mx-auto max-w-6xl scroll-mt-28 px-4 py-6 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SectionHeading
              icon={<IconGrid className="h-5 w-5" />}
              title="全部游戏"
              subtitle={
                hasFilters ? `筛选结果 · ${filteredGames.length} 款` : `共 ${allGames.length} 款`
              }
            />
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-accent transition-colors hover:bg-accent/10"
              >
                清空筛选
              </button>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="按分类筛选">
            <button
              type="button"
              aria-pressed={activeCategory === null}
              onClick={() => setActiveCategory(null)}
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                activeCategory === null
                  ? 'border-transparent bg-accent text-white shadow-md shadow-accent/25'
                  : 'border-border bg-surface text-muted hover:border-accent/40 hover:text-fg'
              }`}
            >
              全部
            </button>
            {CATEGORIES.map((category) => {
              const active = activeCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveCategory(active ? null : category.id)}
                  className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? 'border-transparent bg-accent text-white shadow-md shadow-accent/25'
                      : 'border-border bg-surface text-muted hover:border-accent/40 hover:text-fg'
                  }`}
                >
                  {category.label}
                  <span className="ml-1 hidden text-[11px] opacity-70 sm:inline">
                    {category.name}
                  </span>
                </button>
              );
            })}
          </div>

          {normalizedQuery.length > 0 && (
            <p className="mt-4 text-sm text-muted" role="status">
              搜索 “<span className="font-medium text-fg">{query.trim()}</span>” 找到{' '}
              <span className="font-semibold text-accent">{filteredGames.length}</span> 款游戏
            </p>
          )}

          {filteredGames.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
              {filteredGames.map((game) => (
                <GameCard key={game.id} game={game} />
              ))}
            </div>
          ) : (
            <div className="mt-4 flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-14 text-center">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-surface-2 text-muted">
                <IconSearch className="h-5 w-5" />
              </div>
              <p className="text-base font-semibold text-fg">
                {normalizedQuery.length > 0
                  ? `没有找到与 “${query.trim()}” 匹配的游戏`
                  : '这个分类下暂时还没有游戏'}
              </p>
              <p className="text-sm text-muted">换个关键词或分类试试吧</p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-1 inline-flex h-9 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                清空筛选
              </button>
            </div>
          )}
        </section>

        {/* Recent */}
        <section
          id="section-recent"
          className="mx-auto max-w-6xl scroll-mt-28 px-4 pb-16 pt-6 sm:px-6"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SectionHeading
              icon={<IconClock className="h-5 w-5" />}
              title="最近游玩"
              subtitle={
                recent.length > 0
                  ? `最近玩过的 ${recent.length} 款游戏`
                  : '你的游戏足迹会出现在这里'
              }
            />
            {recent.length > 0 && (
              <button
                type="button"
                onClick={clearRecent}
                className="h-8 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-surface hover:text-fg"
              >
                清除记录
              </button>
            )}
          </div>

          {recent.length > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recent.map((play) => {
                const game = gameRegistry.get(play.gameId);
                return game ? <RecentCard key={play.gameId} game={game} play={play} /> : null;
              })}
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-dashed border-border bg-surface/40 px-6 py-8 text-center text-sm text-muted">
              还没有游玩记录，从上面挑一款游戏开始吧 🎮
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-border bg-bg-soft/50">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-6 text-xs text-muted sm:flex-row sm:px-6">
          <p>Mini Games Collection · 开源 HTML5 小游戏合集</p>
          <p className="flex items-center gap-1.5">基于 React · Phaser · Vite 构建，完全静态部署</p>
        </div>
      </footer>
    </div>
  );
}
