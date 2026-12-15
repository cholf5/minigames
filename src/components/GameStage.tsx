import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router-dom';
import type { GameStatus } from '../core/GameManager';
import { IconAlert, IconPause, IconPlay, IconRestart } from './icons';

interface GameStageProps {
  hostRef: RefObject<HTMLDivElement | null>;
  gameName: string;
  status: GameStatus;
  error: string | null;
  onRetry: () => void;
  onResume: () => void;
  children?: ReactNode;
}

function Spinner() {
  return (
    <div
      className="h-10 w-10 animate-spin rounded-full border-4 border-accent/25 border-t-accent"
      role="status"
      aria-label="加载中"
    />
  );
}

/** Hosts the mounted game instance and renders loading, paused and error overlays. */
export function GameStage({
  hostRef,
  gameName,
  status,
  error,
  onRetry,
  onResume,
  children,
}: GameStageProps) {
  const showLoading = status === 'idle' || status === 'loading';

  return (
    <div className="relative h-full w-full max-w-[1280px]">
      <div
        ref={hostRef}
        className="game-host h-full w-full overflow-hidden rounded-2xl border border-border shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]"
      />

      {showLoading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 rounded-2xl bg-[#070b14]/90 text-slate-200 backdrop-blur-sm">
          <Spinner />
          <p className="text-sm text-slate-300">正在加载 {gameName}…</p>
        </div>
      )}

      {status === 'paused' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 rounded-2xl bg-[#030712]/65 px-4 text-center backdrop-blur-[2px]">
          <div className="grid h-14 w-14 place-items-center rounded-2xl border border-white/15 bg-white/10 text-white">
            <IconPause className="h-6 w-6" />
          </div>
          <div>
            <p className="text-lg font-semibold text-white">游戏已暂停</p>
            <p className="mt-1 text-sm text-slate-300">休息一下，准备好后继续</p>
          </div>
          <button
            type="button"
            onClick={onResume}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-500 px-5 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <IconPlay className="h-4 w-4" />
            继续游戏
          </button>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-2xl bg-[#070b14] px-6 text-center text-slate-200">
          <div className="grid h-14 w-14 place-items-center rounded-2xl border border-rose-400/25 bg-rose-500/10 text-rose-300">
            <IconAlert className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-white">游戏加载失败</h2>
          <p className="max-w-md break-words text-sm text-slate-400">
            {error || '发生了未知错误，请稍后重试。'}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-500 px-4 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
            >
              <IconRestart className="h-4 w-4" />
              重试加载
            </button>
            <Link
              to="/"
              className="inline-flex h-10 items-center rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10"
            >
              返回大厅
            </Link>
          </div>
        </div>
      )}

      {children}
    </div>
  );
}
