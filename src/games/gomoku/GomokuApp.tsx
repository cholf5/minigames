import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { gomokuAiMatchWonEvent } from '../milestoneEvents';
import { gomokuPlaceCue } from '../soundCues';
import { DIFFICULTIES, chooseMove } from './ai';
import {
  BLACK,
  EMPTY,
  GomokuEngine,
  WHITE,
  undoCountFor,
  type GameStatus,
  type Player,
  type Position,
} from './engine';
import {
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type GameMode,
  type GomokuSettings,
  type GomokuStats,
} from './persistence';
import { drawBoard, pixelToPosition, type DrawOptions } from './renderer';

const store = storage.game('gomoku');

const AI_DELAY_MS = 420;
const DROP_MS = 220;
const TAP_SLOP_PX = 18;

interface PressState {
  pointerId: number;
  x: number;
  y: number;
}

interface DropAnimation {
  row: number;
  col: number;
  start: number;
}

interface HoverState {
  position: Position;
  player: Player;
}

interface ResultInfo {
  kind: 'human-win' | 'ai-win' | 'draw' | 'black-win' | 'white-win';
  title: string;
  subtitle: string;
}

function loadSettings(): GomokuSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): GomokuStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function samePosition(a: Position | null, b: Position | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.row === b.row && a.col === b.col;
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
    const blackWon = winner === BLACK;
    return {
      kind: blackWon ? 'black-win' : 'white-win',
      title: blackWon ? '黑棋获胜' : '白棋获胜',
      subtitle: '五子连珠，一锤定音',
    };
  }
  if (winner === humanColor) {
    return {
      kind: 'human-win',
      title: '你赢了！',
      subtitle: '漂亮的五子连珠',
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
    if (mode === 'pvp') return `轮到${current === BLACK ? '黑棋' : '白棋'}`;
    if (thinking) return '电脑思考中';
    if (current === humanColor) return `轮到你落子（${humanColor === BLACK ? '执黑' : '执白'}）`;
    return '电脑回合';
  }
  if (status === 'draw') return '平局 · 棋盘已满';
  if (mode === 'pvp') return `${winner === BLACK ? '黑棋' : '白棋'}获胜 · 五子连珠`;
  return winner === humanColor ? '你赢了！五子连珠' : '电脑获胜';
}

export function GomokuApp() {
  const [engine] = useState(() => new GomokuEngine(BLACK));
  const [settings, setSettings] = useState<GomokuSettings>(loadSettings);
  const [stats, setStats] = useState<GomokuStats>(loadStats);
  const statsRef = useRef(stats);
  const [tick, setTick] = useState(0);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [hover, setHover] = useState<Position | null>(null);
  const [boardPx, setBoardPx] = useState(0);

  const { mode, difficulty, humanColor } = settings;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pressRef = useRef<PressState | null>(null);
  const hoverRef = useRef<HoverState | null>(null);
  const animRef = useRef<DropAnimation | null>(null);
  const rafRef = useRef<number | null>(null);
  const aiRequestRef = useRef(0);
  const sizeRef = useRef(0);
  const dprRef = useRef(1);

  const renderFrame = useCallback(
    (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const size = sizeRef.current;
      if (size <= 0) return;
      ctx.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);

      let placing: DrawOptions['placing'] = null;
      const anim = animRef.current;
      if (anim) {
        const progress = (now - anim.start) / DROP_MS;
        if (progress >= 1) animRef.current = null;
        else placing = { row: anim.row, col: anim.col, progress: Math.max(0, progress) };
      }
      const winPulse = engine.status === 'won' ? (Math.sin(now / 260) + 1) / 2 : 0;

      drawBoard(ctx, {
        size,
        board: engine.board,
        lastMove: engine.lastMove,
        winLine: engine.winLine,
        hover: hoverRef.current?.position ?? null,
        hoverPlayer: hoverRef.current?.player ?? null,
        placing,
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
      if (animRef.current !== null || engine.status === 'won') {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [renderFrame, engine]);

  const startDropAnimation = useCallback(
    (pos: Position) => {
      animRef.current = { row: pos.row, col: pos.col, start: performance.now() };
      ensureRaf();
    },
    [ensureRaf],
  );

  const setHoverPosition = useCallback((pos: Position | null, player: Player) => {
    if (pos === null) {
      if (hoverRef.current === null) return;
      hoverRef.current = null;
      setHover(null);
      return;
    }
    if (samePosition(hoverRef.current?.position ?? null, pos)) return;
    hoverRef.current = { position: pos, player };
    setHover(pos);
  }, []);

  // Measure the flexible board area so the square board fits desktop, portrait and landscape.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = wrap.clientWidth;
      const height = wrap.clientHeight;
      if (width <= 0 || height <= 0) return;
      const next = Math.max(120, Math.floor(Math.min(width, height)));
      setBoardPx((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Size the canvas backing store for crisp rendering at devicePixelRatio.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || boardPx <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.max(1, Math.round(boardPx * dpr));
    canvas.height = Math.max(1, Math.round(boardPx * dpr));
    canvas.style.width = `${boardPx}px`;
    canvas.style.height = `${boardPx}px`;
    sizeRef.current = boardPx;
    dprRef.current = dpr;
    renderFrame(performance.now());
    if (engine.status === 'won' || animRef.current !== null) ensureRaf();
  }, [boardPx, renderFrame, ensureRaf, engine]);

  // Redraw whenever game state or hover changes.
  useEffect(() => {
    renderFrame(performance.now());
    if (engine.status === 'won' || animRef.current !== null) ensureRaf();
  }, [tick, hover, renderFrame, ensureRaf, engine]);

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
      const milestone = gomokuAiMatchWonEvent(result, difficulty);
      if (milestone) achievements.reportGameEvent(milestone);
      const next = recordResult(statsRef.current, result);
      statsRef.current = next;
      setStats(next);
      store.set('stats', next);
    },
    [mode, difficulty, humanColor],
  );

  // AI turn: the thinking indicator is derived from state; compute and place after a short delay.
  useEffect(() => {
    if (mode !== 'ai' || engine.status !== 'playing' || engine.current === humanColor) {
      return;
    }
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      if (engine.status !== 'playing' || engine.current === humanColor) return;
      const move = chooseMove(engine.board, engine.current, difficulty);
      if (aiRequestRef.current !== requestId || !move) return;
      const outcome = engine.place(move.row, move.col);
      if (!outcome) return;
      sound.play(gomokuPlaceCue(outcome, mode, humanColor));
      hoverRef.current = null;
      setHover(null);
      startDropAnimation(move);
      recordIfFinished(outcome.status, outcome.winner);
      setTick((value) => value + 1);
    }, AI_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanColor, engine, startDropAnimation, recordIfFinished]);

  const resetBoard = useCallback(() => {
    engine.reset(BLACK);
    animRef.current = null;
    pressRef.current = null;
    hoverRef.current = null;
    setHover(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  }, [engine]);

  const restartGame = useCallback(() => {
    sound.play('click');
    resetBoard();
  }, [resetBoard]);

  const changeSettings = useCallback(
    (patch: Partial<GomokuSettings>, restart: boolean) => {
      sound.play('click');
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        store.set('settings', next);
        return next;
      });
      if (restart) resetBoard();
    },
    [resetBoard],
  );

  const handleUndo = () => {
    if (engine.status !== 'playing') return;
    const steps = undoCountFor(engine.history, mode, humanColor);
    if (steps <= 0) return;
    engine.undo(steps);
    sound.play('click');
    animRef.current = null;
    pressRef.current = null;
    hoverRef.current = null;
    setHover(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  };

  const localPoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * sizeRef.current,
      y: ((clientY - rect.top) / rect.height) * sizeRef.current,
    };
  };

  const status = engine.status;
  const winner = engine.winner;
  const channel: Player = status === 'playing' ? engine.current : (winner ?? humanColor);
  const canPlay = status === 'playing' && (mode === 'pvp' || engine.current === humanColor);
  const aiTurn = status === 'playing' && mode === 'ai' && engine.current !== humanColor;
  const canUndo = status === 'playing' && undoCountFor(engine.history, mode, humanColor) > 0;

  const placeFromPointer = (clientX: number, clientY: number) => {
    if (!canPlay) return;
    const local = localPoint(clientX, clientY);
    if (!local) return;
    const pos = pixelToPosition(local.x, local.y, sizeRef.current);
    if (!pos) return;
    if (engine.board[pos.row]![pos.col] !== EMPTY) return;
    const outcome = engine.place(pos.row, pos.col);
    if (!outcome) return;
    sound.play(gomokuPlaceCue(outcome, mode, humanColor));
    hoverRef.current = null;
    setHover(null);
    startDropAnimation(pos);
    recordIfFinished(outcome.status, outcome.winner);
    setTick((value) => value + 1);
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
    placeFromPointer(event.clientX, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'mouse') return;
    const player = engine.current;
    if (!canPlay) {
      setHoverPosition(null, player);
      return;
    }
    const local = localPoint(event.clientX, event.clientY);
    if (!local) {
      setHoverPosition(null, player);
      return;
    }
    const pos = pixelToPosition(local.x, local.y, sizeRef.current);
    if (!pos || engine.board[pos.row]![pos.col] !== EMPTY) {
      setHoverPosition(null, player);
      return;
    }
    setHoverPosition(pos, player);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pressRef.current?.pointerId === event.pointerId) pressRef.current = null;
    setHoverPosition(null, engine.current);
  };

  const handlePointerLeave = () => {
    setHoverPosition(null, engine.current);
  };

  const result = describeResult(status, winner, mode, humanColor);
  const statusText = describeStatus(status, engine.current, winner, mode, humanColor, aiTurn);
  const framePx = boardPx > 0 ? boardPx : 300;
  const frameRadius = Math.max(12, Math.round(framePx * 0.035));
  const showOverlay = result !== null && !overlayDismissed;
  const resultStoneClass =
    status === 'draw'
      ? 'gomoku-result-stone-draw'
      : winner === WHITE
        ? 'gomoku-result-stone-white'
        : 'gomoku-result-stone-black';

  return (
    <div className="gomoku-root" data-testid="gomoku-root">
      <div className="gomoku-shell">
        <aside className="gomoku-panel">
          <div className="flex items-center justify-between gap-2">
            <h1 className="gomoku-title">五子棋</h1>
            <div
              className="flex items-center gap-1 text-[11px] text-slate-300 sm:gap-1.5 sm:text-xs"
              data-testid="stats"
              title="人机对战战绩"
            >
              <span className="gomoku-stat">
                胜{' '}
                <b className="text-emerald-300" data-testid="stat-wins">
                  {stats.wins}
                </b>
              </span>
              <span className="gomoku-stat">
                负{' '}
                <b className="text-rose-300" data-testid="stat-losses">
                  {stats.losses}
                </b>
              </span>
              <span className="gomoku-stat">
                平{' '}
                <b className="text-sky-300" data-testid="stat-draws">
                  {stats.draws}
                </b>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="gomoku-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`gomoku-seg-btn${mode === 'ai' ? ' gomoku-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`gomoku-seg-btn${mode === 'pvp' ? ' gomoku-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="gomoku-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`gomoku-seg-btn${difficulty === item.id ? ' gomoku-seg-btn-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="gomoku-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-black"
                  aria-pressed={humanColor === BLACK}
                  onClick={() => changeSettings({ humanColor: BLACK }, true)}
                  className={`gomoku-seg-btn${humanColor === BLACK ? ' gomoku-seg-btn-active' : ''}`}
                >
                  执黑
                </button>
                <button
                  type="button"
                  data-testid="side-white"
                  aria-pressed={humanColor === WHITE}
                  onClick={() => changeSettings({ humanColor: WHITE }, true)}
                  className={`gomoku-seg-btn${humanColor === WHITE ? ' gomoku-seg-btn-active' : ''}`}
                >
                  执白
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-300">
              <span
                className={`gomoku-turn-dot ${
                  channel === BLACK ? 'gomoku-turn-black' : 'gomoku-turn-white'
                }`}
                aria-hidden="true"
              />
              <span className="truncate" data-testid="status" aria-live="polite">
                {statusText}
              </span>
              {aiTurn && (
                <span className="gomoku-thinking" data-testid="thinking" aria-label="电脑思考中">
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
                className="gomoku-btn"
              >
                悔棋
              </button>
              <button
                type="button"
                data-testid="restart"
                onClick={restartGame}
                className="gomoku-btn gomoku-btn-primary"
              >
                重新开始
              </button>
            </div>
          </div>
        </aside>

        <div ref={wrapRef} className="gomoku-board-wrap">
          <div
            className="gomoku-board-frame"
            style={{ width: framePx, height: framePx, borderRadius: frameRadius }}
          >
            <canvas
              ref={canvasRef}
              className={`gomoku-canvas${canPlay ? '' : ' gomoku-canvas-idle'}`}
              data-testid="gomoku-board"
              role="img"
              aria-label={`五子棋棋盘，${statusText}`}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerMove={handlePointerMove}
              onPointerLeave={handlePointerLeave}
              onPointerCancel={handlePointerCancel}
              onContextMenu={(event) => event.preventDefault()}
            />

            {showOverlay && result && (
              <div
                className="gomoku-overlay"
                data-testid="result-overlay"
                data-result={result.kind}
                style={{ borderRadius: frameRadius }}
              >
                <div className="gomoku-result-card">
                  <div className={`gomoku-result-stone ${resultStoneClass}`} aria-hidden="true" />
                  <h2 className="mt-2 text-lg font-bold text-amber-200" data-testid="result-title">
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
                      className="flex-1 rounded-xl bg-amber-400 px-3 py-2 text-sm font-semibold text-amber-950 transition-colors hover:bg-amber-300"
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
