import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { DIFFICULTIES, chooseMove, type AiRequest, type AiResponse } from './ai';
import {
  BLACK,
  ReversiEngine,
  WHITE,
  cloneBoard,
  flattenBoard,
  getOpponent,
  isLegalMove,
  playerName,
  undoCountFor,
  type GameResult,
  type Move,
  type PlayOutcome,
  type Player,
  type Position,
  type Scores,
} from './engine';
import {
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type ReversiSettings,
  type ReversiStats,
} from './persistence';
import {
  FLIP_DURATION_MS,
  FLIP_STAGGER_MS,
  INVALID_DURATION_MS,
  PLACE_DURATION_MS,
  drawBoard,
  pixelToCell,
  type FlipAnimation,
  type InvalidFlash,
  type PlaceAnimation,
} from './renderer';

const store = storage.game('reversi');

const AI_THINK_DELAY_MS = 360;
const TAP_SLOP_PX = 16;
const MAX_FLIP_STAGGER_STEPS = 8;

interface PressState {
  pointerId: number;
  x: number;
  y: number;
}

interface MoveAnimation {
  start: number;
  total: number;
  place: PlaceAnimation;
  flips: FlipAnimation[];
}

interface ResultInfo {
  kind: 'human-win' | 'ai-win' | 'draw' | 'black-win' | 'white-win';
  title: string;
  subtitle: string;
}

function loadSettings(): ReversiSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): ReversiStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function samePosition(a: Position | null, b: Position | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.row === b.row && a.col === b.col;
}

function describeResult(
  winner: GameResult,
  scores: Scores,
  mode: ReversiSettings['mode'],
  humanColor: Player,
): ResultInfo {
  if (winner === 'draw') {
    return {
      kind: 'draw',
      title: '平局',
      subtitle: `黑 ${scores.black} 子 · 白 ${scores.white} 子，不分高下`,
    };
  }
  if (mode === 'pvp') {
    const blackWon = winner === BLACK;
    return {
      kind: blackWon ? 'black-win' : 'white-win',
      title: blackWon ? '黑棋获胜' : '白棋获胜',
      subtitle: '双方停手，按子数定胜负',
    };
  }
  const humanWon = winner === humanColor;
  return {
    kind: humanWon ? 'human-win' : 'ai-win',
    title: humanWon ? '你赢了！' : '电脑获胜',
    subtitle: humanWon ? '角位尽在掌握，漂亮的收官' : '调整策略，再战一局',
  };
}

function describeStatus(
  status: 'playing' | 'finished',
  winner: GameResult | null,
  current: Player,
  mode: ReversiSettings['mode'],
  humanColor: Player,
  thinking: boolean,
): string {
  if (status === 'finished' && winner !== null) {
    if (winner === 'draw') return '平局 · 双方子数相同';
    if (mode === 'pvp') return `${playerName(winner)}获胜`;
    return winner === humanColor ? '你赢了！' : '电脑获胜';
  }
  if (thinking) return '电脑思考中…';
  if (mode === 'pvp') return `轮到${playerName(current)}`;
  return current === humanColor
    ? `轮到你落子（执${humanColor === BLACK ? '黑' : '白'}）`
    : '电脑回合';
}

export function ReversiApp() {
  const [engine] = useState(() => new ReversiEngine());
  const [settings, setSettings] = useState<ReversiSettings>(loadSettings);
  const [stats, setStats] = useState<ReversiStats>(loadStats);
  const [tick, setTick] = useState(0);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [boardPx, setBoardPx] = useState(0);

  const { mode, difficulty, humanColor, hints } = settings;

  const settingsRef = useRef(settings);
  const statsRef = useRef(stats);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef(0);
  const dprRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const pressRef = useRef<PressState | null>(null);
  const hoverRef = useRef<Position | null>(null);
  const cursorRef = useRef<Position>({ row: 3, col: 2 });
  const keyboardRef = useRef(false);
  const animRef = useRef<MoveAnimation | null>(null);
  const invalidRef = useRef<InvalidFlash | null>(null);
  const reducedRef = useRef(false);
  const recordedRef = useRef(false);
  const aiRequestRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const timersRef = useRef<number[]>([]);

  const schedule = useCallback((callback: () => void, delay: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((timer) => timer !== id);
      callback();
    }, delay);
    timersRef.current.push(id);
  }, []);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  const renderFrame = useCallback(
    (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const size = sizeRef.current;
      if (size <= 0) return;
      ctx.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);

      const animation = animRef.current;
      let place: PlaceAnimation | null = null;
      let flips: FlipAnimation[] = [];
      if (animation) {
        if (now - animation.start > animation.total) {
          animRef.current = null;
        } else {
          place = animation.place;
          flips = animation.flips;
        }
      }

      let invalid = invalidRef.current;
      if (invalid && now - invalid.start > INVALID_DURATION_MS) {
        invalidRef.current = null;
        invalid = null;
      }

      const currentSettings = settingsRef.current;
      const canPlay =
        engine.status === 'playing' &&
        (currentSettings.mode === 'pvp' || engine.current === currentSettings.humanColor);
      const legal =
        canPlay && currentSettings.hints
          ? engine.legalMovesFor(engine.current).map((move) => ({ row: move.row, col: move.col }))
          : [];
      const hover = canPlay ? hoverRef.current : null;
      const hoverPlayer = hover ? engine.current : null;

      drawBoard(ctx, {
        size,
        board: engine.board,
        lastMove: engine.lastMove,
        legal,
        hintPlayer: legal.length > 0 ? engine.current : null,
        hover,
        hoverPlayer,
        cursor: keyboardRef.current ? cursorRef.current : null,
        place,
        flips,
        invalid,
        now,
        reducedMotion: reducedRef.current,
      });
    },
    [engine],
  );

  const ensureRaf = useCallback(() => {
    if (rafRef.current !== null) return;
    const step = (now: number) => {
      rafRef.current = null;
      renderFrame(now);
      if (animRef.current !== null || invalidRef.current !== null) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [renderFrame]);

  const redraw = useCallback(() => {
    renderFrame(performance.now());
  }, [renderFrame]);

  const startMoveAnimation = useCallback(
    (move: Move) => {
      animRef.current = null;
      invalidRef.current = null;
      if (reducedRef.current) return;
      const now = performance.now();
      const flips: FlipAnimation[] = move.flips.map((cell, index) => ({
        row: cell.row,
        col: cell.col,
        from: getOpponent(move.player),
        to: move.player,
        start: now,
        delay: 70 + Math.min(index, MAX_FLIP_STAGGER_STEPS) * FLIP_STAGGER_MS,
      }));
      const lastDelay = flips.length > 0 ? flips[flips.length - 1]!.delay : 0;
      animRef.current = {
        start: now,
        total: Math.max(PLACE_DURATION_MS, lastDelay + FLIP_DURATION_MS + 40),
        place: { row: move.row, col: move.col, player: move.player, start: now },
        flips,
      };
      ensureRaf();
    },
    [ensureRaf],
  );

  const handleFinished = useCallback(
    (outcome: PlayOutcome) => {
      if (outcome.status !== 'finished' || recordedRef.current) return;
      recordedRef.current = true;
      setOverlayDismissed(false);
      const winner = outcome.winner;
      if (mode === 'ai') {
        const result = classifyAiResult(winner, humanColor);
        if (result) {
          const next = recordResult(statsRef.current, result);
          statsRef.current = next;
          setStats(next);
          store.set('stats', next);
        }
        sound.play(winner === 'draw' ? 'match' : winner === humanColor ? 'win' : 'lose');
      } else {
        sound.play(winner === 'draw' ? 'match' : 'win');
      }
    },
    [mode, humanColor],
  );

  const commitMove = useCallback(
    (row: number, col: number, fromInput: boolean): boolean => {
      const outcome = engine.play(row, col);
      if (!outcome) {
        if (fromInput) {
          invalidRef.current = { row, col, start: performance.now() };
          sound.play('error');
          ensureRaf();
        }
        return false;
      }
      hoverRef.current = null;
      sound.play('select');
      if (outcome.move.flips.length > 0) schedule(() => sound.play('flip'), 100);
      if (outcome.skipped) schedule(() => sound.play('tick'), 280);
      startMoveAnimation(outcome.move);
      if (outcome.status === 'finished') handleFinished(outcome);
      setTick((value) => value + 1);
      return true;
    },
    [engine, ensureRaf, handleFinished, schedule, startMoveAnimation],
  );

  const resetBoard = useCallback(() => {
    aiRequestRef.current += 1;
    clearTimers();
    engine.reset();
    animRef.current = null;
    invalidRef.current = null;
    hoverRef.current = null;
    recordedRef.current = false;
    setOverlayDismissed(false);
    setTick((value) => value + 1);
    redraw();
  }, [engine, clearTimers, redraw]);

  const restartGame = useCallback(() => {
    sound.play('click');
    resetBoard();
  }, [resetBoard]);

  const changeSettings = useCallback(
    (patch: Partial<ReversiSettings>, restart: boolean) => {
      sound.play('click');
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      store.set('settings', next);
      if (restart) resetBoard();
      else redraw();
    },
    [redraw, resetBoard],
  );

  const handleUndo = () => {
    if (engine.status !== 'playing') return;
    const steps = undoCountFor(engine.history, mode, humanColor);
    if (steps <= 0) return;
    aiRequestRef.current += 1;
    clearTimers();
    engine.undo(steps);
    animRef.current = null;
    invalidRef.current = null;
    hoverRef.current = null;
    sound.play('click');
    setOverlayDismissed(false);
    setTick((value) => value + 1);
    redraw();
  };

  // Create the AI worker once; the UI degrades to a synchronous search without workers.
  useEffect(() => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      worker = null;
    }
    workerRef.current = worker;
    return () => {
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Respect reduced-motion preferences and react if they change.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      reducedRef.current = query.matches;
      redraw();
    };
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [redraw]);

  // Track the latest settings for canvas rendering without re-creating callbacks.
  useEffect(() => {
    settingsRef.current = settings;
    redraw();
  }, [settings, redraw]);

  // Measure the flexible area so the square board fits desktop, portrait and landscape.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = wrap.clientWidth;
      const height = wrap.clientHeight;
      if (width <= 0 || height <= 0) return;
      const next = Math.max(160, Math.floor(Math.min(width, height)));
      setBoardPx((previous) => (Math.abs(previous - next) <= 1 ? previous : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Size the backing store for crisp rendering at devicePixelRatio.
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
    redraw();
  }, [boardPx, redraw]);

  // Redraw whenever turn/state changes.
  useEffect(() => {
    redraw();
  }, [tick, redraw]);

  // Cancel pending animation frames and sound timers on unmount.
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  // AI turn: think off the main thread (or in a short timeout as a fallback).
  useEffect(() => {
    if (mode !== 'ai' || engine.status !== 'playing' || engine.current === humanColor) {
      return;
    }
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;

    const boardSnapshot = cloneBoard(engine.board);
    const aiPlayer = engine.current;
    let worker: Worker | null = null;
    let listener: ((event: MessageEvent<AiResponse>) => void) | null = null;
    let errorListener: (() => void) | null = null;

    const applyMove = (move: Position | null) => {
      if (aiRequestRef.current !== requestId) return;
      if (move && commitMove(move.row, move.col, false)) return;
      // Defensive fallback: never leave the game stuck if a reply is unusable.
      const legal = engine.legalMovesFor(engine.current);
      if (legal.length > 0) commitMove(legal[0]!.row, legal[0]!.col, false);
    };

    const detach = () => {
      if (worker && listener) worker.removeEventListener('message', listener);
      if (worker && errorListener) worker.removeEventListener('error', errorListener);
      listener = null;
      errorListener = null;
    };

    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      worker = workerRef.current;
      if (worker) {
        const activeWorker = worker;
        const fallback = () => {
          detach();
          applyMove(chooseMove(boardSnapshot, aiPlayer, difficulty));
        };
        listener = (event: MessageEvent<AiResponse>) => {
          const data = event.data;
          if (!data || data.requestId !== requestId) return;
          detach();
          applyMove(data.move);
        };
        errorListener = () => {
          if (aiRequestRef.current === requestId) fallback();
        };
        activeWorker.addEventListener('message', listener);
        activeWorker.addEventListener('error', errorListener);
        const request: AiRequest = {
          requestId,
          cells: flattenBoard(boardSnapshot),
          player: aiPlayer,
          difficulty,
        };
        try {
          activeWorker.postMessage(request);
        } catch {
          fallback();
        }
      } else {
        applyMove(chooseMove(boardSnapshot, aiPlayer, difficulty));
      }
    }, AI_THINK_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      detach();
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanColor, engine, commitMove]);

  const scores = engine.scores;
  const winner = engine.winner;
  const status = engine.status;
  const current = engine.current;
  const thinking = status === 'playing' && mode === 'ai' && current !== humanColor;
  const canPlay = status === 'playing' && (mode === 'pvp' || current === humanColor);
  const undoSteps = undoCountFor(engine.history, mode, humanColor);
  const canUndo = status === 'playing' && undoSteps > 0;
  const skipNotice =
    status === 'playing' && engine.lastMove?.skipped
      ? `${playerName(engine.lastMove.skipped)}无合法步，自动跳过`
      : null;
  const statusText = describeStatus(status, winner, current, mode, humanColor, thinking);
  const result =
    status === 'finished' && winner !== null
      ? describeResult(winner, scores, mode, humanColor)
      : null;
  const showOverlay = result !== null && !overlayDismissed;

  const totalDiscs = scores.black + scores.white;
  const blackShare = totalDiscs > 0 ? (scores.black / totalDiscs) * 100 : 50;
  const framePx = boardPx > 0 ? boardPx : 300;
  const frameRadius = Math.max(12, Math.round(framePx * 0.04));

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

  const setHoverCell = (cell: Position | null) => {
    if (samePosition(hoverRef.current, cell)) return;
    hoverRef.current = cell;
    redraw();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pressRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    keyboardRef.current = false;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    event.currentTarget.focus({ preventScroll: true });
    redraw();
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    pressRef.current = null;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX) return;
    if (!canPlay) return;
    const local = localPoint(event.clientX, event.clientY);
    if (!local) return;
    const cell = pixelToCell(local.x, local.y, sizeRef.current);
    if (!cell) return;
    commitMove(cell.row, cell.col, true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (!canPlay) {
      setHoverCell(null);
      return;
    }
    const local = localPoint(event.clientX, event.clientY);
    if (!local) {
      setHoverCell(null);
      return;
    }
    const cell = pixelToCell(local.x, local.y, sizeRef.current);
    if (!cell || !isLegalMove(engine.board, cell.row, cell.col, engine.current)) {
      setHoverCell(null);
      return;
    }
    setHoverCell(cell);
  };

  const handlePointerLeave = () => {
    setHoverCell(null);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pressRef.current?.pointerId === event.pointerId) pressRef.current = null;
    setHoverCell(null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const key = event.key;
    const cursor = cursorRef.current;
    let next: Position | null = null;
    if (key === 'ArrowUp') next = { row: cursor.row - 1, col: cursor.col };
    else if (key === 'ArrowDown') next = { row: cursor.row + 1, col: cursor.col };
    else if (key === 'ArrowLeft') next = { row: cursor.row, col: cursor.col - 1 };
    else if (key === 'ArrowRight') next = { row: cursor.row, col: cursor.col + 1 };

    if (next) {
      event.preventDefault();
      keyboardRef.current = true;
      cursorRef.current = {
        row: Math.max(0, Math.min(7, next.row)),
        col: Math.max(0, Math.min(7, next.col)),
      };
      redraw();
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      keyboardRef.current = true;
      if (canPlay) commitMove(cursor.row, cursor.col, true);
      else redraw();
      return;
    }
    if (key === 'h' || key === 'H') {
      event.preventDefault();
      sound.play('tick');
      changeSettings({ hints: !settingsRef.current.hints }, false);
      return;
    }
    if (key === 'r' || key === 'R') {
      event.preventDefault();
      restartGame();
    }
  };

  const handleBlur = () => {
    if (!keyboardRef.current) return;
    keyboardRef.current = false;
    redraw();
  };

  return (
    <div className="reversi-root" data-testid="reversi-root">
      <div className="reversi-shell">
        <aside className="reversi-panel">
          <div className="reversi-top">
            <div className="reversi-brand">
              <h1 className="reversi-title">黑白棋</h1>
              <span className="reversi-subtitle">REVERSI · 8×8</span>
            </div>
            <div className="reversi-stats" data-testid="stats" title="人机对战战绩">
              <span className="reversi-stat">
                胜{' '}
                <b className="reversi-stat-win" data-testid="stat-wins">
                  {stats.wins}
                </b>
              </span>
              <span className="reversi-stat">
                负{' '}
                <b className="reversi-stat-loss" data-testid="stat-losses">
                  {stats.losses}
                </b>
              </span>
              <span className="reversi-stat">
                平{' '}
                <b className="reversi-stat-draw" data-testid="stat-draws">
                  {stats.draws}
                </b>
              </span>
            </div>
          </div>

          <div className="reversi-controls">
            <div className="reversi-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`reversi-seg-btn${mode === 'ai' ? ' reversi-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`reversi-seg-btn${mode === 'pvp' ? ' reversi-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="reversi-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`reversi-seg-btn${
                      difficulty === item.id ? ' reversi-seg-btn-active' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="reversi-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-black"
                  aria-pressed={humanColor === BLACK}
                  onClick={() => changeSettings({ humanColor: BLACK }, true)}
                  className={`reversi-seg-btn${
                    humanColor === BLACK ? ' reversi-seg-btn-active' : ''
                  }`}
                >
                  执黑
                </button>
                <button
                  type="button"
                  data-testid="side-white"
                  aria-pressed={humanColor === WHITE}
                  onClick={() => changeSettings({ humanColor: WHITE }, true)}
                  className={`reversi-seg-btn${
                    humanColor === WHITE ? ' reversi-seg-btn-active' : ''
                  }`}
                >
                  执白
                </button>
              </div>
            )}
          </div>

          <div className="reversi-scoreline" data-testid="scoreline">
            <div className="reversi-side">
              <span className="reversi-mini-disc reversi-mini-black" aria-hidden="true" />
              <b data-testid="score-black">{scores.black}</b>
            </div>
            <div className="reversi-scorebar" aria-hidden="true">
              <span className="reversi-scorebar-black" style={{ width: `${blackShare}%` }} />
            </div>
            <div className="reversi-side">
              <b data-testid="score-white">{scores.white}</b>
              <span className="reversi-mini-disc reversi-mini-white" aria-hidden="true" />
            </div>
          </div>

          <div className="reversi-status-row">
            <span
              className={`reversi-turn-disc ${
                status === 'finished'
                  ? winner === WHITE
                    ? 'reversi-mini-white'
                    : winner === 'draw'
                      ? 'reversi-turn-draw'
                      : 'reversi-mini-black'
                  : current === BLACK
                    ? 'reversi-mini-black'
                    : 'reversi-mini-white'
              }`}
              aria-hidden="true"
            />
            <span className="reversi-status" data-testid="status" aria-live="polite">
              {statusText}
            </span>
            {thinking && (
              <span className="reversi-thinking" data-testid="thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            {skipNotice && (
              <span className="reversi-skip" data-testid="skip-notice">
                {skipNotice}
              </span>
            )}
            {status === 'playing' && engine.history.length > 0 && (
              <span className="reversi-moves">已下 {engine.history.length} 手</span>
            )}{' '}
          </div>

          <div className="reversi-actions">
            <button
              type="button"
              data-testid="hints"
              aria-pressed={hints}
              onClick={() => {
                sound.play('tick');
                changeSettings({ hints: !settingsRef.current.hints }, false);
              }}
              className={`reversi-btn${hints ? ' reversi-btn-on' : ''}`}
            >
              提示{hints ? '开' : '关'}
            </button>
            <button
              type="button"
              data-testid="undo"
              disabled={!canUndo}
              onClick={handleUndo}
              className="reversi-btn"
            >
              悔棋
            </button>
            <button
              type="button"
              data-testid="restart"
              onClick={restartGame}
              className="reversi-btn reversi-btn-primary"
            >
              重新开始
            </button>
          </div>
        </aside>

        <div ref={wrapRef} className="reversi-board-wrap">
          <div
            className="reversi-board-frame"
            style={{ width: framePx, height: framePx, borderRadius: frameRadius }}
          >
            <canvas
              ref={canvasRef}
              className={`reversi-canvas${canPlay ? '' : ' reversi-canvas-idle'}`}
              data-testid="reversi-board"
              role="img"
              aria-label={`黑白棋棋盘，${statusText}。方向键选择格子，回车落子。`}
              tabIndex={0}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerMove={handlePointerMove}
              onPointerLeave={handlePointerLeave}
              onPointerCancel={handlePointerCancel}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              onContextMenu={(event) => event.preventDefault()}
            />

            {showOverlay && result && (
              <div
                className="reversi-overlay"
                data-testid="result-overlay"
                data-result={result.kind}
                style={{ borderRadius: frameRadius }}
              >
                <div className="reversi-result-card">
                  <div
                    className={`reversi-result-disc ${
                      winner === 'draw'
                        ? 'reversi-result-draw'
                        : winner === WHITE
                          ? 'reversi-mini-white'
                          : 'reversi-mini-black'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="reversi-result-title" data-testid="result-title">
                    {result.title}
                  </h2>
                  <p className="reversi-result-sub">{result.subtitle}</p>
                  <div className="reversi-result-scores">
                    <span>
                      黑 <b>{scores.black}</b>
                    </span>
                    <span className="reversi-result-sep">:</span>
                    <span>
                      <b>{scores.white}</b> 白
                    </span>
                  </div>
                  <p className="reversi-result-meta">
                    共 {engine.history.length} 手
                    {mode === 'ai'
                      ? ` · 人机战绩 ${stats.wins} 胜 ${stats.losses} 负 ${stats.draws} 平`
                      : ' · 本地双人'}
                  </p>
                  <div className="reversi-result-actions">
                    <button
                      type="button"
                      data-testid="result-again"
                      onClick={restartGame}
                      className="reversi-result-primary"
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
                      className="reversi-result-secondary"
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
