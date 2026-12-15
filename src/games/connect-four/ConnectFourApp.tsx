import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { connectFourMatchWonEvent } from '../milestoneEvents';
import { connectFourControlCue, connectFourDropCue } from '../soundCues';
import { DIFFICULTIES, chooseColumn } from './ai';
import {
  COLS,
  ConnectFourEngine,
  RED,
  ROWS,
  YELLOW,
  canDrop,
  columnFull,
  undoCountFor,
  type GameStatus,
  type Player,
} from './engine';
import {
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type ConnectFourSettings,
  type ConnectFourStats,
  type GameMode,
} from './persistence';
import { columnAtPoint, drawBoard, type DropState, type InvalidState } from './renderer';

const store = storage.game('connect-four');

const AI_DELAY_MS = 400;
const DROP_MS = 260;
const INVALID_FLASH_MS = 360;
const TAP_SLOP_PX = 18;
const BOARD_RATIO = COLS / ROWS;

interface PressState {
  pointerId: number;
  x: number;
  y: number;
}

interface DropAnimation {
  row: number;
  col: number;
  player: Player;
  start: number;
}

interface InvalidFlash {
  column: number;
  start: number;
}

interface ViewSize {
  width: number;
  height: number;
}

interface ResultInfo {
  kind: 'human-win' | 'ai-win' | 'draw' | 'red-win' | 'yellow-win';
  title: string;
  subtitle: string;
}

function loadSettings(): ConnectFourSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): ConnectFourStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function describeResult(
  status: GameStatus,
  winner: Player | null,
  mode: GameMode,
  humanColor: Player,
): ResultInfo | null {
  if (status === 'playing') return null;
  if (status === 'draw') {
    return {
      kind: 'draw',
      title: '平局',
      subtitle: '棋盘已满，难分高下',
    };
  }
  if (mode === 'pvp') {
    const redWon = winner === RED;
    return {
      kind: redWon ? 'red-win' : 'yellow-win',
      title: redWon ? '红棋获胜' : '黄棋获胜',
      subtitle: '四子连线，一锤定音',
    };
  }
  if (winner === humanColor) {
    return {
      kind: 'human-win',
      title: '你赢了！',
      subtitle: '漂亮的四子连线',
    };
  }
  return {
    kind: 'ai-win',
    title: '电脑获胜',
    subtitle: '调整策略，再战一局',
  };
}

function describeStatus(
  status: GameStatus,
  current: Player,
  winner: Player | null,
  mode: GameMode,
  humanColor: Player,
  thinking: boolean,
): string {
  if (status === 'playing') {
    if (mode === 'pvp') return `轮到${current === RED ? '红棋' : '黄棋'}`;
    if (thinking) return '电脑思考中';
    if (current === humanColor) return `轮到你落子（${humanColor === RED ? '红棋' : '黄棋'}）`;
    return '电脑回合';
  }
  if (status === 'draw') return '平局 · 棋盘已满';
  if (mode === 'pvp') return `${winner === RED ? '红棋' : '黄棋'}获胜 · 四子连线`;
  return winner === humanColor ? '你赢了！四子连线' : '电脑获胜';
}

export function ConnectFourApp() {
  const [engine] = useState(() => new ConnectFourEngine(RED));
  const [settings, setSettings] = useState<ConnectFourSettings>(loadSettings);
  const [stats, setStats] = useState<ConnectFourStats>(loadStats);
  const statsRef = useRef(stats);
  const [tick, setTick] = useState(0);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [hoverColumn, setHoverColumn] = useState<number | null>(null);
  const [keyboardColumn, setKeyboardColumn] = useState<number | null>(null);
  const [view, setView] = useState<ViewSize>({ width: 0, height: 0 });

  const { mode, difficulty, humanColor } = settings;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pressRef = useRef<PressState | null>(null);
  const previewRef = useRef<{ column: number; player: Player } | null>(null);
  const animRef = useRef<DropAnimation | null>(null);
  const invalidRef = useRef<InvalidFlash | null>(null);
  const rafRef = useRef<number | null>(null);
  const aiRequestRef = useRef(0);
  const sizeRef = useRef<ViewSize>({ width: 0, height: 0 });
  const dprRef = useRef(1);
  const reducedMotionRef = useRef(false);

  const renderFrame = useCallback(
    (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const size = sizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;
      ctx.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);

      let dropping: DropState | null = null;
      const anim = animRef.current;
      if (anim) {
        const progress = (now - anim.start) / DROP_MS;
        if (progress >= 1) {
          animRef.current = null;
        } else {
          dropping = {
            row: anim.row,
            col: anim.col,
            player: anim.player,
            progress: Math.max(0, progress),
          };
        }
      }

      let invalid: InvalidState | null = null;
      const flash = invalidRef.current;
      if (flash) {
        const progress = (now - flash.start) / INVALID_FLASH_MS;
        if (progress >= 1) {
          invalidRef.current = null;
        } else {
          invalid = { column: flash.column, progress: Math.max(0, progress) };
        }
      }

      const winPulse =
        engine.status === 'won' && !reducedMotionRef.current ? (Math.sin(now / 240) + 1) / 2 : 0.55;
      const preview = previewRef.current;
      drawBoard(ctx, {
        width: size.width,
        height: size.height,
        board: engine.board,
        lastMove: engine.lastMove,
        winLine: engine.winLine,
        previewColumn: preview?.column ?? null,
        previewPlayer: preview?.player ?? null,
        dropping,
        invalid,
        winPulse,
      });
    },
    [engine],
  );

  const ensureRaf = useCallback(() => {
    if (rafRef.current !== null) return;
    const step = (now: number) => {
      rafRef.current = null;
      renderFrame(now);
      if (
        animRef.current !== null ||
        invalidRef.current !== null ||
        (engine.status === 'won' && !reducedMotionRef.current)
      ) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [renderFrame, engine]);

  const startDropAnimation = useCallback(
    (move: { row: number; col: number; player: Player }) => {
      if (reducedMotionRef.current) {
        animRef.current = null;
        return;
      }
      animRef.current = {
        row: move.row,
        col: move.col,
        player: move.player,
        start: performance.now(),
      };
      ensureRaf();
    },
    [ensureRaf],
  );

  // Honour prefers-reduced-motion: skip canvas drop/pulse animation.
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      reducedMotionRef.current = query.matches;
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // Measure the flexible board area, keeping the canvas at the 7:6 board ratio.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = wrap.clientWidth;
      const height = wrap.clientHeight;
      if (width <= 0 || height <= 0) return;
      const fitted = Math.max(1, Math.floor(Math.min(width, height * BOARD_RATIO)));
      const nextHeight = Math.max(1, Math.min(height, Math.round(fitted / BOARD_RATIO)));
      setView((prev) =>
        Math.abs(prev.width - fitted) <= 1 && Math.abs(prev.height - nextHeight) <= 1
          ? prev
          : { width: fitted, height: nextHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Size the backing store for crisp rendering at devicePixelRatio.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || view.width <= 0 || view.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.max(1, Math.round(view.width * dpr));
    canvas.height = Math.max(1, Math.round(view.height * dpr));
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    sizeRef.current = { width: view.width, height: view.height };
    dprRef.current = dpr;
    renderFrame(performance.now());
    if (animRef.current !== null || invalidRef.current !== null || engine.status === 'won') {
      ensureRaf();
    }
  }, [view, renderFrame, ensureRaf, engine]);

  const status = engine.status;
  const winner = engine.winner;
  const channel: Player = status === 'playing' ? engine.current : (winner ?? humanColor);
  const canPlay = status === 'playing' && (mode === 'pvp' || engine.current === humanColor);
  const aiTurn = status === 'playing' && mode === 'ai' && engine.current !== humanColor;
  const canUndo = status === 'playing' && undoCountFor(engine.history, mode, humanColor) > 0;
  const previewColumn = canPlay ? (keyboardColumn ?? hoverColumn) : null;

  // Keep the renderer's preview and redraw on state/selection changes.
  useEffect(() => {
    previewRef.current =
      previewColumn !== null ? { column: previewColumn, player: engine.current } : null;
    renderFrame(performance.now());
    if (animRef.current !== null || invalidRef.current !== null || engine.status === 'won') {
      ensureRaf();
    }
  }, [tick, previewColumn, renderFrame, ensureRaf, engine]);

  // Cancel any pending animation frame on unmount.
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const recordIfFinished = useCallback(
    (nextStatus: GameStatus, nextWinner: Player | null) => {
      if (mode !== 'ai') return;
      const result = classifyAiResult(nextStatus, nextWinner, humanColor);
      if (!result) return;
      const next = recordResult(statsRef.current, result);
      statsRef.current = next;
      setStats(next);
      store.set('stats', next);
      const milestone = connectFourMatchWonEvent(mode, result === 'win', difficulty);
      if (milestone) achievements.reportGameEvent(milestone);
    },
    [mode, humanColor, difficulty],
  );

  // AI turn: the thinking indicator derives from state; compute after a short delay.
  useEffect(() => {
    if (mode !== 'ai' || engine.status !== 'playing' || engine.current === humanColor) return;
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      if (engine.status !== 'playing' || engine.current === humanColor) return;
      const column = chooseColumn(engine.board, engine.current, difficulty);
      if (aiRequestRef.current !== requestId || column === null) return;
      const outcome = engine.drop(column);
      if (!outcome) return;
      sound.play(connectFourDropCue(outcome, mode, humanColor));
      setHoverColumn(null);
      startDropAnimation(outcome.move);
      recordIfFinished(outcome.status, outcome.winner);
      setTick((value) => value + 1);
    }, AI_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanColor, engine, startDropAnimation, recordIfFinished]);

  const resetBoard = useCallback(() => {
    engine.reset(RED);
    animRef.current = null;
    invalidRef.current = null;
    pressRef.current = null;
    previewRef.current = null;
    setHoverColumn(null);
    setKeyboardColumn(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  }, [engine]);

  const restartGame = useCallback(() => {
    sound.play(connectFourControlCue('restart'));
    resetBoard();
  }, [resetBoard]);

  const changeSettings = useCallback(
    (patch: Partial<ConnectFourSettings>, restart: boolean) => {
      sound.play(
        connectFourControlCue(
          patch.mode !== undefined
            ? 'mode'
            : patch.difficulty !== undefined
              ? 'difficulty'
              : 'side',
        ),
      );
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        store.set('settings', next);
        return next;
      });
      if (restart) resetBoard();
    },
    [resetBoard],
  );

  const attemptDrop = useCallback(
    (column: number) => {
      if (engine.status !== 'playing') return;
      if (mode === 'ai' && engine.current !== humanColor) return;
      if (!canDrop(engine.board, column)) {
        sound.play(connectFourDropCue(null, mode, humanColor));
        invalidRef.current = { column, start: performance.now() };
        ensureRaf();
        return;
      }
      const outcome = engine.drop(column);
      if (!outcome) return;
      sound.play(connectFourDropCue(outcome, mode, humanColor));
      startDropAnimation(outcome.move);
      recordIfFinished(outcome.status, outcome.winner);
      setTick((value) => value + 1);
    },
    [engine, mode, humanColor, ensureRaf, startDropAnimation, recordIfFinished],
  );

  const handleUndo = () => {
    if (engine.status !== 'playing') return;
    const steps = undoCountFor(engine.history, mode, humanColor);
    if (steps <= 0) return;
    engine.undo(steps);
    sound.play(connectFourControlCue('undo'));
    animRef.current = null;
    invalidRef.current = null;
    pressRef.current = null;
    setHoverColumn(null);
    setKeyboardColumn(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  };

  const localPoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const size = sizeRef.current;
    return {
      x: ((clientX - rect.left) / rect.width) * size.width,
      y: ((clientY - rect.top) / rect.height) * size.height,
    };
  };

  const columnFromPointer = (clientX: number, clientY: number): number | null => {
    const local = localPoint(clientX, clientY);
    if (!local) return null;
    return columnAtPoint(local.x, local.y, sizeRef.current.width, sizeRef.current.height);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pressRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    pressRef.current = null;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (Math.hypot(dx, dy) > TAP_SLOP_PX) return;
    const column = columnFromPointer(event.clientX, event.clientY);
    if (column === null) return;
    setKeyboardColumn(null);
    attemptDrop(column);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (!canPlay) {
      setHoverColumn(null);
      return;
    }
    setHoverColumn(columnFromPointer(event.clientX, event.clientY));
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pressRef.current?.pointerId === event.pointerId) pressRef.current = null;
    setHoverColumn(null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const base = keyboardColumn ?? hoverColumn ?? 3;
      const next = Math.min(COLS - 1, Math.max(0, base + (event.key === 'ArrowLeft' ? -1 : 1)));
      setKeyboardColumn(next);
      setHoverColumn(null);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setKeyboardColumn(event.key === 'Home' ? 0 : COLS - 1);
      setHoverColumn(null);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!canPlay) return;
      const column = keyboardColumn ?? hoverColumn ?? 3;
      setKeyboardColumn(column);
      attemptDrop(column);
    }
  };

  const result = describeResult(status, winner, mode, humanColor);
  const statusText = describeStatus(status, engine.current, winner, mode, humanColor, aiTurn);
  const frameRadius = view.width > 0 ? Math.max(10, Math.round(view.height * 0.055)) : 14;
  const showOverlay = result !== null && !overlayDismissed;
  const resultDiscClass =
    status === 'draw'
      ? 'connect4-result-disc-draw'
      : winner === RED
        ? 'connect4-result-disc-red'
        : 'connect4-result-disc-yellow';
  const hoverFull = hoverColumn !== null && columnFull(engine.board, hoverColumn);
  const cursor = canPlay ? (hoverFull ? 'not-allowed' : 'pointer') : 'default';

  return (
    <div className="connect4-root" data-testid="connect-four-root">
      <div className="connect4-shell">
        <aside className="connect4-panel">
          <div className="flex items-center justify-between gap-2">
            <h1 className="connect4-title">四子棋</h1>
            <div
              className="flex items-center gap-1 text-[11px] text-slate-300 sm:gap-1.5 sm:text-xs"
              data-testid="stats"
              title="人机对战战绩"
            >
              <span className="connect4-stat">
                胜{' '}
                <b className="text-emerald-300" data-testid="stat-wins">
                  {stats.wins}
                </b>
              </span>
              <span className="connect4-stat">
                负{' '}
                <b className="text-rose-300" data-testid="stat-losses">
                  {stats.losses}
                </b>
              </span>
              <span className="connect4-stat">
                平{' '}
                <b className="text-sky-300" data-testid="stat-draws">
                  {stats.draws}
                </b>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="connect4-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`connect4-seg-btn${mode === 'ai' ? ' connect4-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`connect4-seg-btn${mode === 'pvp' ? ' connect4-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="connect4-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`connect4-seg-btn${
                      difficulty === item.id ? ' connect4-seg-btn-active' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="connect4-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-first"
                  title="执红先行"
                  aria-pressed={humanColor === RED}
                  onClick={() => changeSettings({ humanColor: RED }, true)}
                  className={`connect4-seg-btn${
                    humanColor === RED ? ' connect4-seg-btn-active' : ''
                  }`}
                >
                  先手
                </button>
                <button
                  type="button"
                  data-testid="side-second"
                  title="执黄后手"
                  aria-pressed={humanColor === YELLOW}
                  onClick={() => changeSettings({ humanColor: YELLOW }, true)}
                  className={`connect4-seg-btn${
                    humanColor === YELLOW ? ' connect4-seg-btn-active' : ''
                  }`}
                >
                  后手
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-300">
              <span
                className={`connect4-turn-dot ${
                  channel === RED ? 'connect4-turn-red' : 'connect4-turn-yellow'
                }`}
                aria-hidden="true"
              />
              <span className="truncate" data-testid="status" aria-live="polite">
                {statusText}
              </span>
              {aiTurn && (
                <span className="connect4-thinking" data-testid="thinking" aria-label="电脑思考中">
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="undo"
                disabled={!canUndo}
                onClick={handleUndo}
                className="connect4-btn"
              >
                悔棋
              </button>
              <button
                type="button"
                data-testid="restart"
                onClick={restartGame}
                className="connect4-btn connect4-btn-primary"
              >
                重新开始
              </button>
            </div>
          </div>

          <p className="connect4-hint">点击 / 触摸列落子 · 键盘 ← → 选列，Enter / 空格落子</p>
        </aside>

        <div ref={wrapRef} className="connect4-board-wrap">
          <div
            className="connect4-board-frame"
            style={{ width: view.width, height: view.height, borderRadius: frameRadius }}
          >
            <canvas
              ref={canvasRef}
              className={`connect4-canvas${canPlay ? '' : ' connect4-canvas-idle'}`}
              style={{ cursor }}
              data-testid="connect-four-board"
              role="img"
              tabIndex={0}
              aria-label={`四子棋棋盘，${statusText}。点击列落子，方向键选列，回车落子。`}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setHoverColumn(null)}
              onPointerCancel={handlePointerCancel}
              onKeyDown={handleKeyDown}
              onContextMenu={(event) => event.preventDefault()}
            />

            {showOverlay && result && (
              <div
                className="connect4-overlay"
                data-testid="result-overlay"
                data-result={result.kind}
                style={{ borderRadius: frameRadius }}
              >
                <div className="connect4-result-card">
                  <div className={`connect4-result-disc ${resultDiscClass}`} aria-hidden="true" />
                  <h2 className="mt-2 text-lg font-bold text-sky-200" data-testid="result-title">
                    {result.title}
                  </h2>
                  <p className="mt-1 text-xs text-slate-300">{result.subtitle}</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    共 {engine.history.length} 手
                    {mode === 'ai'
                      ? ` · 人机战绩 ${stats.wins} 胜 ${stats.losses} 负 ${stats.draws} 平`
                      : ''}
                  </p>
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      data-testid="result-again"
                      onClick={restartGame}
                      className="flex-1 rounded-xl bg-sky-400 px-3 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-300"
                    >
                      再来一局
                    </button>
                    <button
                      type="button"
                      data-testid="result-view"
                      onClick={() => {
                        setOverlayDismissed(true);
                        sound.play('click');
                      }}
                      className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10"
                    >
                      查看棋盘
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
