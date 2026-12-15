import { Link } from 'react-router-dom';
import {
  IconArrowLeft,
  IconExpand,
  IconInfo,
  IconPause,
  IconPlay,
  IconRestart,
  IconShrink,
} from './icons';

interface GameToolbarProps {
  canPause: boolean;
  isPaused: boolean;
  isRunning: boolean;
  isLoading: boolean;
  hasError: boolean;
  isFullscreen: boolean;
  canFullscreen: boolean;
  onRestart: () => void;
  onTogglePause: () => void;
  onToggleFullscreen: () => void;
  onOpenInfo: () => void;
}

const buttonClass =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 text-sm font-medium text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:hover:bg-surface sm:px-3';

export function GameToolbar({
  canPause,
  isPaused,
  isRunning,
  isLoading,
  hasError,
  isFullscreen,
  canFullscreen,
  onRestart,
  onTogglePause,
  onToggleFullscreen,
  onOpenInfo,
}: GameToolbarProps) {
  const busy = isLoading || hasError;
  return (
    <div className="flex items-center gap-1.5 sm:gap-2">
      <button
        type="button"
        className={buttonClass}
        onClick={onRestart}
        disabled={busy}
        aria-label="重新开始"
        title="重新开始"
      >
        <IconRestart className="h-4 w-4" />
        <span className="hidden sm:inline">重新开始</span>
      </button>

      {canPause && (
        <button
          type="button"
          className={buttonClass}
          onClick={onTogglePause}
          disabled={!isRunning && !isPaused}
          aria-label={isPaused ? '继续游戏' : '暂停游戏'}
          title={isPaused ? '继续游戏' : '暂停游戏'}
        >
          {isPaused ? <IconPlay className="h-4 w-4" /> : <IconPause className="h-4 w-4" />}
          <span className="hidden sm:inline">{isPaused ? '继续' : '暂停'}</span>
        </button>
      )}

      <button
        type="button"
        className={`${buttonClass} lg:hidden`}
        onClick={onOpenInfo}
        aria-label="游戏说明"
        title="游戏说明"
      >
        <IconInfo className="h-4 w-4" />
      </button>

      {canFullscreen && (
        <button
          type="button"
          className={buttonClass}
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? '退出全屏' : '全屏'}
          title={isFullscreen ? '退出全屏' : '全屏'}
        >
          {isFullscreen ? <IconShrink className="h-4 w-4" /> : <IconExpand className="h-4 w-4" />}
          <span className="hidden md:inline">{isFullscreen ? '退出全屏' : '全屏'}</span>
        </button>
      )}

      <Link to="/" className={buttonClass} aria-label="返回大厅" title="返回大厅">
        <IconArrowLeft className="h-4 w-4" />
        <span className="hidden md:inline">返回大厅</span>
      </Link>
    </div>
  );
}
