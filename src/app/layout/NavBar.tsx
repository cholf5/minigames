import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { SettingsDialog } from '../../components/SettingsDialog';
import {
  IconLogo,
  IconMoon,
  IconSearch,
  IconSettings,
  IconSun,
  IconTrophy,
  IconX,
} from '../../components/icons';
import { useTheme } from '../theme';

export type LobbySection = 'top' | 'categories' | 'recent';

interface NavBarProps {
  query?: string;
  onQueryChange?: (value: string) => void;
  onNavigateSection?: (section: LobbySection) => void;
  /** Called after the settings dialog clears all local data. */
  onLocalDataCleared?: () => void;
  /** Which top-level page the nav should highlight. */
  activePage?: 'lobby' | 'achievements';
}

function SearchField({
  query,
  onQueryChange,
  className = '',
  id,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  className?: string;
  id: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <input
        id={id}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="搜索游戏名称或描述…"
        aria-label="搜索游戏"
        autoComplete="off"
        className="h-10 w-full rounded-xl border border-border bg-surface pl-9 pr-9 text-sm text-fg placeholder:text-muted/80 outline-none transition-colors focus:border-accent/70 focus:ring-2 focus:ring-accent/25 [&::-webkit-search-cancel-button]:hidden"
      />
      {query.length > 0 && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onQueryChange('')}
          className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <IconX className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function NavBar({
  query,
  onQueryChange,
  onNavigateSection,
  onLocalDataCleared,
  activePage = 'lobby',
}: NavBarProps) {
  const { theme, toggleTheme } = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const showSearch = query !== undefined && onQueryChange !== undefined;

  const navButton =
    'rounded-lg px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg';
  const activeNavButton =
    'rounded-lg px-3 py-1.5 text-sm font-semibold text-accent transition-colors hover:bg-accent/10';

  const iconButton =
    'grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-surface text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  const achievementsActive = activePage === 'achievements';

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              onClick={() => onNavigateSection?.('top')}
              className="flex shrink-0 items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <IconLogo className="h-8 w-8" />
              <span className="leading-tight">
                <span className="block text-[15px] font-bold tracking-tight text-fg">
                  Mini Games
                </span>
                <span className="block text-[10px] font-medium uppercase tracking-[0.18em] text-muted">
                  Collection
                </span>
              </span>
            </Link>

            <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="主导航">
              <Link
                to="/"
                className={activePage === 'lobby' ? activeNavButton : navButton}
                aria-current={activePage === 'lobby' ? 'page' : undefined}
                onClick={() => onNavigateSection?.('top')}
              >
                首页
              </Link>
              {onNavigateSection && (
                <>
                  <button
                    type="button"
                    className={navButton}
                    onClick={() => onNavigateSection('categories')}
                  >
                    游戏分类
                  </button>
                  <button
                    type="button"
                    className={navButton}
                    onClick={() => onNavigateSection('recent')}
                  >
                    最近游玩
                  </button>
                </>
              )}
              <Link
                to="/achievements"
                className={achievementsActive ? activeNavButton : navButton}
                aria-current={achievementsActive ? 'page' : undefined}
              >
                成就
              </Link>
            </nav>

            <div className="ml-auto flex items-center gap-2">
              {showSearch && (
                <SearchField
                  id="lobby-search-desktop"
                  query={query}
                  onQueryChange={onQueryChange}
                  className="hidden w-56 sm:block lg:w-72"
                />
              )}
              <Link
                to="/achievements"
                aria-label="成就"
                title="成就"
                aria-current={achievementsActive ? 'page' : undefined}
                className={`${iconButton} md:hidden ${achievementsActive ? 'border-accent/60 text-accent' : ''}`}
              >
                <IconTrophy className="h-4.5 w-4.5" />
              </Link>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
                title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
                className={iconButton}
              >
                {theme === 'dark' ? (
                  <IconSun className="h-4.5 w-4.5" />
                ) : (
                  <IconMoon className="h-4.5 w-4.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="打开设置"
                title="设置"
                className={iconButton}
              >
                <IconSettings className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {showSearch && (
            <SearchField
              id="lobby-search-mobile"
              query={query}
              onQueryChange={onQueryChange}
              className="sm:hidden"
            />
          )}
        </div>
      </header>
      {settingsOpen && (
        <SettingsDialog onClose={closeSettings} onDataCleared={onLocalDataCleared} />
      )}
    </>
  );
}
