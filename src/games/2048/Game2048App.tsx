import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { tile2048ReachedEvent } from '../milestoneEvents';
import { game2048MoveCue } from '../soundCues';
import { Game2048Engine, SIZE, type Direction } from './engine';

const store = storage.game('2048');

const MAX_BOARD_PX = 460;
const SWIPE_THRESHOLD_PX = 24;
const MIN_PANEL_PX = 300;

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
};

interface TileStyle {
  background: string;
  color: string;
  shadow: string;
}

const BASE_SHADOW = 'inset 0 1px 0 rgba(255,255,255,0.28), inset 0 -2px 4px rgba(0,0,0,0.18)';
const GLOW_SHADOW =
  '0 0 18px rgba(250, 204, 21, 0.5), inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -2px 6px rgba(0,0,0,0.2)';

const TILE_STYLES: Record<number, TileStyle> = {
  2: {
    background: 'linear-gradient(145deg, #465671, #2c3950)',
    color: '#e2e8f0',
    shadow: BASE_SHADOW,
  },
  4: {
    background: 'linear-gradient(145deg, #5e718f, #3d4d68)',
    color: '#f8fafc',
    shadow: BASE_SHADOW,
  },
  8: {
    background: 'linear-gradient(145deg, #2dd4bf, #0f766e)',
    color: '#042f2e',
    shadow: BASE_SHADOW,
  },
  16: {
    background: 'linear-gradient(145deg, #38bdf8, #0369a1)',
    color: '#f0f9ff',
    shadow: BASE_SHADOW,
  },
  32: {
    background: 'linear-gradient(145deg, #60a5fa, #1d4ed8)',
    color: '#eff6ff',
    shadow: BASE_SHADOW,
  },
  64: {
    background: 'linear-gradient(145deg, #818cf8, #4338ca)',
    color: '#eef2ff',
    shadow: BASE_SHADOW,
  },
  128: {
    background: 'linear-gradient(145deg, #a78bfa, #6d28d9)',
    color: '#f5f3ff',
    shadow: BASE_SHADOW,
  },
  256: {
    background: 'linear-gradient(145deg, #e879f9, #a21caf)',
    color: '#fdf4ff',
    shadow: BASE_SHADOW,
  },
  512: {
    background: 'linear-gradient(145deg, #fb7185, #be123c)',
    color: '#fff1f2',
    shadow: BASE_SHADOW,
  },
  1024: {
    background: 'linear-gradient(145deg, #fbbf24, #d97706)',
    color: '#1c1300',
    shadow: BASE_SHADOW,
  },
  2048: {
    background: 'linear-gradient(145deg, #fde047, #f59e0b)',
    color: '#1c1300',
    shadow: GLOW_SHADOW,
  },
  4096: {
    background: 'linear-gradient(145deg, #34d399, #047857)',
    color: '#ecfdf5',
    shadow: GLOW_SHADOW,
  },
  8192: {
    background: 'linear-gradient(145deg, #f472b6, #9d174d)',
    color: '#fdf2f8',
    shadow: GLOW_SHADOW,
  },
  16384: {
    background: 'linear-gradient(145deg, #fb923c, #9a3412)',
    color: '#fff7ed',
    shadow: GLOW_SHADOW,
  },
  32768: {
    background: 'linear-gradient(145deg, #f43f5e, #7f1d1d)',
    color: '#fff1f2',
    shadow: GLOW_SHADOW,
  },
  65536: {
    background: 'linear-gradient(145deg, #c084fc, #4c1d95)',
    color: '#faf5ff',
    shadow: GLOW_SHADOW,
  },
  131072: {
    background: 'linear-gradient(145deg, #67e8f9, #0e7490)',
    color: '#ecfeff',
    shadow: GLOW_SHADOW,
  },
};

function tileStyle(value: number): TileStyle {
  return TILE_STYLES[value] ?? TILE_STYLES[131072]!;
}

function tileFontSize(value: number, cell: number): number {
  const digits = String(value).length;
  if (digits <= 2) return Math.max(10, Math.round(cell * 0.44));
  if (digits === 3) return Math.max(9, Math.round(cell * 0.37));
  if (digits === 4) return Math.max(8, Math.round(cell * 0.29));
  return Math.max(7, Math.round(cell * 0.235));
}

function loadBestScore(): number {
  const saved = store.get<unknown>('high-score', 0);
  if (typeof saved === 'number' && Number.isFinite(saved) && saved > 0) {
    return Math.floor(saved);
  }
  return 0;
}

interface CellPos {
  row: number;
  col: number;
}

interface FxState {
  seq: number;
  gained: number;
  spawned: CellPos | null;
  merged: CellPos[];
}

function nextFx(
  seq: number,
  spawned: CellPos | null = null,
  merged: CellPos[] = [],
  gained = 0,
): FxState {
  return { seq, spawned, merged, gained };
}

export function Game2048App() {
  const [engine] = useState(() => new Game2048Engine());
  const [, setTick] = useState(0);
  const [best, setBest] = useState(loadBestScore);
  const bestRef = useRef(best);
  const [fx, setFx] = useState<FxState>(() => nextFx(0));
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const swipeRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  // Measure the flexible board area so the board fits desktop, portrait and landscape.
  useEffect(() => {
    const root = rootRef.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const measure = () => {
      const width = Math.floor(wrap.clientWidth);
      const height = Math.floor(wrap.clientHeight);
      setWrapSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const move = useCallback(
    (direction: Direction) => {
      const outcome = engine.move(direction);
      if (!outcome) return;
      const cue = game2048MoveCue(outcome);
      if (cue) sound.play(cue);
      const milestone = tile2048ReachedEvent(outcome.merged.map((tile) => tile.value));
      if (milestone) achievements.reportGameEvent(milestone);
      if (engine.score > bestRef.current) {
        bestRef.current = engine.score;
        setBest(engine.score);
        store.set('high-score', engine.score);
      }
      setFx((prev) =>
        nextFx(
          prev.seq + 1,
          { row: outcome.spawned.row, col: outcome.spawned.col },
          outcome.merged.map(({ row, col }) => ({ row, col })),
          outcome.gained,
        ),
      );
      setTick((tick) => tick + 1);
    },
    [engine],
  );

  const restart = useCallback(() => {
    engine.reset();
    sound.play('click');
    swipeRef.current = null;
    setFx((prev) => nextFx(prev.seq + 1));
    setTick((tick) => tick + 1);
  }, [engine]);

  const continueGame = useCallback(() => {
    engine.continueGame();
    sound.play('select');
    swipeRef.current = null;
    setFx((prev) => nextFx(prev.seq + 1));
    setTick((tick) => tick + 1);
  }, [engine]);

  // Keyboard controls: arrows / WASD to slide, R to restart.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const direction = KEY_DIRECTIONS[event.key];
      if (direction) {
        event.preventDefault();
        move(direction);
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        restart();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [move, restart]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    swipeRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (Math.max(absX, absY) < SWIPE_THRESHOLD_PX) return;
    if (absX >= absY) move(dx > 0 ? 'right' : 'left');
    else move(dy > 0 ? 'down' : 'up');
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (swipeRef.current?.pointerId === event.pointerId) swipeRef.current = null;
  };

  const wrapWidth = wrapSize.width > 0 ? wrapSize.width : 304;
  const wrapHeight = wrapSize.height > 0 ? wrapSize.height : 304;
  const boardPx = Math.max(96, Math.floor(Math.min(wrapWidth, wrapHeight, MAX_BOARD_PX)));
  const panelWidth = Math.min(wrapWidth, Math.max(boardPx, MIN_PANEL_PX));
  const pad = Math.max(6, Math.round(boardPx * 0.028));
  const gap = Math.max(5, Math.round(boardPx * 0.022));
  const cell = Math.max(18, Math.floor((boardPx - 2 - pad * 2 - gap * 3) / SIZE));
  const radius = Math.max(6, Math.round(cell * 0.16));

  const board = engine.board;
  const score = engine.score;
  const status = engine.status;

  return (
    <div
      ref={rootRef}
      className="g2048-root flex h-full w-full flex-col items-center overflow-hidden p-2 select-none sm:p-3"
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 sm:gap-3">
        <header
          className="flex shrink-0 items-center justify-between gap-2"
          style={{ width: panelWidth }}
        >
          <div className="g2048-title text-[26px] sm:text-[32px]">2048</div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="relative rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-1 text-right sm:px-3">
              <div className="text-[10px] font-medium tracking-wider text-slate-400">得分</div>
              <div
                className="text-base leading-5 font-bold text-slate-50 tabular-nums sm:text-lg"
                data-testid="score"
              >
                {score}
              </div>
              {fx.gained > 0 && (
                <div className="pointer-events-none absolute inset-x-0 -top-2 flex justify-center">
                  <span
                    key={fx.seq}
                    className="g2048-float text-sm font-bold text-emerald-300"
                    data-testid="score-gain"
                  >
                    +{fx.gained}
                  </span>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-2.5 py-1 text-right sm:px-3">
              <div className="text-[10px] font-medium tracking-wider text-amber-300/70">最高</div>
              <div
                className="text-base leading-5 font-bold text-amber-300 tabular-nums sm:text-lg"
                data-testid="best"
              >
                {best}
              </div>
            </div>
            <button
              type="button"
              onClick={restart}
              aria-label="重新开始"
              title="重新开始（R）"
              data-testid="restart"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.06] text-lg text-slate-200 transition-colors hover:bg-white/10 active:scale-95"
            >
              ↻
            </button>
          </div>
        </header>

        <div ref={wrapRef} className="flex min-h-0 w-full flex-1 items-center justify-center">
          <div
            className="g2048-board relative rounded-2xl"
            aria-label="2048 棋盘"
            data-testid="board"
            style={{
              width: boardPx,
              height: boardPx,
              padding: pad,
              gap,
              gridTemplateColumns: `repeat(${SIZE}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${SIZE}, minmax(0, 1fr))`,
            }}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            {board.map((row, r) =>
              row.map((value, c) => {
                const index = r * SIZE + c;
                const isSpawned =
                  fx.seq > 0 && fx.spawned !== null && fx.spawned.row === r && fx.spawned.col === c;
                const isMerged = fx.seq > 0 && fx.merged.some((m) => m.row === r && m.col === c);
                let tileKey = `cell-${index}`;
                let animClass = '';
                if (value > 0 && isSpawned) {
                  tileKey = `new-${fx.seq}-${index}`;
                  animClass = ' g2048-tile-new';
                } else if (value > 0 && isMerged) {
                  tileKey = `merged-${fx.seq}-${index}`;
                  animClass = ' g2048-tile-merged';
                }
                const palette = value > 0 ? tileStyle(value) : null;
                return (
                  <div key={index} className="g2048-cell relative" style={{ borderRadius: radius }}>
                    {value > 0 && palette && (
                      <div
                        key={tileKey}
                        className={`g2048-tile${animClass}`}
                        data-tile-index={index}
                        data-tile-value={value}
                        style={{
                          background: palette.background,
                          color: palette.color,
                          boxShadow: palette.shadow,
                          borderRadius: radius,
                          fontSize: tileFontSize(value, cell),
                        }}
                      >
                        {value}
                      </div>
                    )}
                  </div>
                );
              }),
            )}

            {status === 'won' && (
              <div
                className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-[#030812]/75 p-3 backdrop-blur-[2px]"
                data-testid="win-overlay"
              >
                <div className="w-full max-w-[270px] rounded-2xl border border-amber-300/40 bg-[#101a2e] p-4 text-center shadow-2xl sm:p-5">
                  <div className="text-3xl" aria-hidden="true">
                    🏆
                  </div>
                  <h2 className="mt-1.5 text-lg font-bold text-amber-200">合成 2048！</h2>
                  <p className="mt-1 text-xs text-slate-300">
                    当前得分 <span className="font-semibold text-slate-100">{score}</span>
                  </p>
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={continueGame}
                      data-testid="continue-btn"
                      className="flex-1 rounded-xl bg-amber-400 px-3 py-2 text-sm font-semibold text-amber-950 transition-colors hover:bg-amber-300"
                    >
                      继续挑战
                    </button>
                    <button
                      type="button"
                      onClick={restart}
                      data-testid="win-restart-btn"
                      className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10"
                    >
                      重新开始
                    </button>
                  </div>
                </div>
              </div>
            )}

            {status === 'lost' && (
              <div
                className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-[#030812]/75 p-3 backdrop-blur-[2px]"
                data-testid="lose-overlay"
              >
                <div className="w-full max-w-[270px] rounded-2xl border border-white/15 bg-[#101a2e] p-4 text-center shadow-2xl sm:p-5">
                  <div className="text-3xl" aria-hidden="true">
                    🧩
                  </div>
                  <h2 className="mt-1.5 text-lg font-bold text-slate-100">游戏结束</h2>
                  <p className="mt-1 text-xs text-slate-300">没有可以移动或合并的方块了</p>
                  <p className="mt-1 text-xs text-slate-400">
                    得分 <span className="font-semibold text-slate-200">{score}</span> · 最高{' '}
                    <span className="font-semibold text-amber-300">{best}</span>
                  </p>
                  <button
                    type="button"
                    onClick={restart}
                    data-testid="again-btn"
                    className="mt-4 w-full rounded-xl bg-violet-500 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
                  >
                    再来一局
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <footer
          className="shrink-0 truncate text-center text-[11px] text-slate-400/80"
          style={{ width: panelWidth }}
        >
          方向键 / WASD 或滑动棋盘 · 相同数字相撞合并
        </footer>
      </div>
    </div>
  );
}
