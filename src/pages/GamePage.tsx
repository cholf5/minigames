import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import { useFavorites } from '../app/useFavorites';
import { useTheme } from '../app/theme';
import { GameInfo } from '../components/GameInfo';
import { GameStage } from '../components/GameStage';
import { GameToolbar } from '../components/GameToolbar';
import { ShareCardDialog } from '../components/ShareCardDialog';
import { IconArrowLeft, IconX } from '../components/icons';
import { achievements } from '../core/Achievements';
import { GameManager, type GameStatus } from '../core/GameManager';
import { recentPlays } from '../core/RecentPlays';
import { sound } from '../core/Sound';
import { buildGameShareData, type GameShareData } from '../core/share';
import { gameRegistry } from '../games/registry';
import {
  enterFullscreen,
  exitFullscreen,
  exitFullscreenIfNeeded,
  getFullscreenElement,
  isFullscreenAvailable,
} from './fullscreen';

export function GamePage() {
  const { gameId = '' } = useParams();
  const metadata = gameRegistry.get(gameId);
  const { isFavorite, toggleFavorite } = useFavorites();
  const pageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [manager] = useState(() => new GameManager(gameRegistry));
  const snapshot = useSyncExternalStore(manager.subscribe, manager.getSnapshot);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [shareData, setShareData] = useState<GameShareData | null>(null);
  const { theme } = useTheme();
  const [canFullscreen] = useState(() => isFullscreenAvailable(document));
  const recordedRef = useRef<string | null>(null);

  // Mount the game on entry and release every resource when leaving or switching games.
  // Layout effect cleanup runs synchronously during commit, so a game's DOM/resize listeners
  // are torn down before the browser can deliver a resize for the removed subtree.
  useLayoutEffect(() => {
    if (!metadata) return;
    const host = hostRef.current;
    if (!host) return;
    recordedRef.current = null;
    setInfoOpen(false);
    void manager.start(metadata.id, host);
    return () => {
      void manager.stop();
    };
  }, [manager, metadata]);

  // Record a recent play once the game is actually running.
  useEffect(() => {
    if (!metadata) return;
    if (snapshot.status === 'running' && snapshot.gameId === metadata.id) {
      if (recordedRef.current !== metadata.id) {
        recordedRef.current = metadata.id;
        recentPlays.record(metadata.id);
        achievements.recordPlay(metadata.id);
      }
    }
  }, [metadata, snapshot.status, snapshot.gameId]);

  // Auto-pause pausable games when the browser tab goes to the background.
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) manager.pause();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [manager]);

  useEffect(() => {
    document.title = metadata
      ? `${metadata.name} · Mini Games Collection`
      : '游戏不存在 · Mini Games Collection';
    return () => {
      document.title = 'Mini Games Collection';
    };
  }, [metadata]);

  useEffect(() => {
    const update = () => setIsFullscreen(getFullscreenElement(document) !== null);
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
    };
  }, []);

  // Leave fullscreen when navigating away from the game page.
  useEffect(() => {
    const page = pageRef.current;
    return () => {
      exitFullscreenIfNeeded(page, document);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const page = pageRef.current;
    if (!page) return;
    try {
      if (getFullscreenElement(document)) await exitFullscreen(document);
      else await enterFullscreen(page);
    } catch (error) {
      console.error('[GamePage] fullscreen request failed', error);
    }
  }, []);

  const handleRestart = useCallback(() => {
    void manager.restart();
  }, [manager]);

  const handleRetry = useCallback(() => {
    const host = hostRef.current;
    if (host && metadata) void manager.start(metadata.id, host);
  }, [manager, metadata]);

  const handleResume = useCallback(() => manager.resume(), [manager]);

  const closeShare = useCallback(() => setShareData(null), []);

  const handleOpenShare = useCallback(() => {
    if (!metadata) return;
    sound.play('click');
    setInfoOpen(false);
    setShareData(
      buildGameShareData(metadata, {
        unlocked: achievements.getSnapshot().unlocked,
        favorite: isFavorite(metadata.id),
        theme,
      }),
    );
  }, [metadata, isFavorite, theme]);

  if (!metadata) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center shadow-xl">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 text-2xl">
            🕹️
          </div>
          <h1 className="mt-4 text-xl font-bold text-fg">没有找到这款游戏</h1>
          <p className="mt-2 text-sm text-muted">游戏 “{gameId}” 不存在或尚未上线。</p>
          <Link
            to="/"
            className="mt-6 inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            <IconArrowLeft className="h-4 w-4" />
            返回大厅
          </Link>
        </div>
      </div>
    );
  }

  const status: GameStatus =
    snapshot.gameId === metadata.id
      ? snapshot.status
      : snapshot.status === 'idle'
        ? 'idle'
        : 'loading';
  const error = snapshot.gameId === metadata.id ? snapshot.error : null;
  const isPaused = status === 'paused';
  const isRunning = status === 'running';

  return (
    <div ref={pageRef} className="game-page flex h-dvh flex-col overflow-hidden bg-bg text-fg">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-bg-soft/80 px-2 backdrop-blur sm:h-14 sm:gap-3 sm:px-4">
        <Link
          to="/"
          aria-label="返回大厅"
          title="返回大厅"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted transition-colors hover:bg-surface hover:text-fg"
        >
          <IconArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="min-w-0 truncate text-sm font-bold text-fg sm:text-base">{metadata.name}</h1>
        <div className="ml-auto flex shrink-0 items-center">
          <GameToolbar
            canPause={snapshot.gameId === metadata.id && snapshot.canPause}
            isPaused={isPaused}
            isRunning={isRunning}
            isLoading={status === 'idle' || status === 'loading'}
            hasError={status === 'error'}
            isFullscreen={isFullscreen}
            canFullscreen={canFullscreen}
            onRestart={handleRestart}
            onTogglePause={() => manager.togglePause()}
            onToggleFullscreen={() => void toggleFullscreen()}
            onOpenInfo={() => setInfoOpen(true)}
          />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center p-2 sm:p-3 lg:p-4">
          <GameStage
            hostRef={hostRef}
            gameName={metadata.name}
            status={status}
            error={error}
            onRetry={handleRetry}
            onResume={handleResume}
          >
            {infoOpen && (
              <div className="absolute inset-0 z-20 flex lg:hidden">
                <button
                  type="button"
                  aria-label="关闭游戏说明"
                  className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
                  onClick={() => setInfoOpen(false)}
                />
                <div className="relative z-10 ml-auto flex h-full w-[min(340px,88%)] flex-col bg-bg-soft shadow-2xl">
                  <div className="flex items-center justify-between border-b border-border px-4 py-3">
                    <span className="text-sm font-semibold text-fg">游戏说明</span>
                    <button
                      type="button"
                      onClick={() => setInfoOpen(false)}
                      aria-label="关闭"
                      className="grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-fg"
                    >
                      <IconX className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4">
                    <GameInfo
                      metadata={metadata}
                      favorite={isFavorite(metadata.id)}
                      onToggleFavorite={() => toggleFavorite(metadata.id)}
                      onShare={handleOpenShare}
                    />
                  </div>
                </div>
              </div>
            )}
          </GameStage>
        </main>

        <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-border bg-bg-soft/60 p-5 lg:block">
          <GameInfo
            metadata={metadata}
            favorite={isFavorite(metadata.id)}
            onToggleFavorite={() => toggleFavorite(metadata.id)}
            onShare={handleOpenShare}
          />
        </aside>
      </div>

      {shareData && <ShareCardDialog data={shareData} onClose={closeShare} />}
    </div>
  );
}
