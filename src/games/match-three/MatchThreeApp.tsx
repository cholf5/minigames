import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  BOARD_SIZE,
  EMPTY_PROGRESS,
  MatchThreeEngine,
  inBounds,
  isAdjacent,
  mergeProgress,
  positionKey,
  samePos,
  sanitizeProgress,
  starsForScore,
  type Board,
  type ClearedGem,
  type GameStatus,
  type Gem,
  type MatchThreeProgress,
  type Pos,
  type SwapMove,
  type SwapOutcome,
} from './engine';
import { GemSprite } from './GemSprite';

const store = storage.game('match-three');
const PROGRESS_KEY = 'progress';

const SWAP_MS = 170;
const STEP_MS = 250;
const RESULT_DELAY_MS = 420;
const HINT_MS = 4200;
const TOAST_MS = 1900;
const SHAKE_MS = 320;
const FLOAT_MS = 950;
const BOARD_MAX_PX = 560;
const MIN_BOARD_PX = 120;
const SWIPE_THRESHOLD_PX = 22;
const START_GEMS: ReadonlyArray<Pick<Gem, 'kind' | 'special'>> = [
  { kind: 'ruby', special: null },
  { kind: 'emerald', special: null },
  { kind: 'sapphire', special: 'line-row' },
  { kind: 'amethyst', special: 'bomb' },
];

const ARROW_DELTAS: Record<string, Pos> = {
  ArrowUp: { row: -1, col: 0 },
  ArrowDown: { row: 1, col: 0 },
  ArrowLeft: { row: 0, col: -1 },
  ArrowRight: { row: 0, col: 1 },
};

interface ViewState {
  board: Board;
  score: number;
  movesLeft: number;
  status: GameStatus;
}

interface GhostState {
  id: number;
  cells: ClearedGem[];
}

interface FloatState {
  id: number;
  gained: number;
  chain: number;
  x: number;
  y: number;
}

interface ShakeState {
  id: number;
  keys: string[];
}

interface ToastState {
  id: number;
  text: string;
}

interface ResultState {
  score: number;
  won: boolean;
  stars: number;
  bestChain: number;
  bestScore: number;
  bestWinScore: number;
  target: number;
  isNewBest: boolean;
}

function loadProgress(): MatchThreeProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, EMPTY_PROGRESS));
}

function clampCell(value: number): number {
  return Math.min(BOARD_SIZE - 1, Math.max(0, value));
}

/**
 * 宝石三消 UI：负责选择 / 滑动交换、逐层播放引擎给出的连锁步骤、HUD、持久化与音效。
 * 规则全部在纯 engine.ts 中；这里只做动画编排和平台集成。
 */
export function MatchThreeApp() {
  const [engine] = useState(() => new MatchThreeEngine());
  const [view, setView] = useState<ViewState>(() => ({
    board: engine.board,
    score: engine.score,
    movesLeft: engine.movesLeft,
    status: engine.status,
  }));
  const [selected, setSelectedState] = useState<Pos | null>(null);
  const [cursor, setCursorState] = useState<Pos>({ row: 3, col: 3 });
  const [hint, setHint] = useState<SwapMove | null>(null);
  const [ghosts, setGhosts] = useState<GhostState | null>(null);
  const [floats, setFloats] = useState<FloatState[]>([]);
  const [shake, setShake] = useState<ShakeState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [progress, setProgress] = useState<MatchThreeProgress>(loadProgress);
  const [busy, setBusyState] = useState(false);
  const [keyboardMode, setKeyboardMode] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const [area, setArea] = useState({ width: 0, height: 0 });

  const viewRef = useRef(view);
  const selectedRef = useRef<Pos | null>(null);
  const cursorRef = useRef<Pos>({ row: 3, col: 3 });
  const busyRef = useRef(false);
  const dragRef = useRef<{ pointerId: number; start: Pos; x: number; y: number } | null>(null);
  const runRef = useRef(0);
  const aliveRef = useRef(true);
  const waitersRef = useRef<Set<{ id: number; resolve: (ok: boolean) => void }>>(new Set());
  const timeoutsRef = useRef<Set<number>>(new Set());
  const hintIdRef = useRef(0);
  const toastSeqRef = useRef(0);
  const floatSeqRef = useRef(0);
  const shakeSeqRef = useRef(0);
  const ghostSeqRef = useRef(0);
  const progressRef = useRef(progress);
  const roundStartBestRef = useRef(progress.bestScore);

  const areaRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  const applyView = useCallback((next: ViewState) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const setBusy = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusyState(value);
  }, []);

  const setSelected = useCallback((pos: Pos | null) => {
    selectedRef.current = pos;
    setSelectedState(pos);
  }, []);

  const setCursor = useCallback((pos: Pos) => {
    cursorRef.current = pos;
    setCursorState(pos);
  }, []);

  const clearHint = useCallback(() => {
    hintIdRef.current += 1;
    setHint(null);
  }, []);

  const later = useCallback((ms: number, fn: () => void) => {
    const id = window.setTimeout(() => {
      timeoutsRef.current.delete(id);
      fn();
    }, ms);
    timeoutsRef.current.add(id);
    return id;
  }, []);

  const wait = useCallback(
    (ms: number) =>
      new Promise<boolean>((resolve) => {
        const entry: { id: number; resolve: (ok: boolean) => void } = {
          id: 0,
          resolve: (ok: boolean) => resolve(ok),
        };
        entry.id = window.setTimeout(() => {
          waitersRef.current.delete(entry);
          resolve(true);
        }, ms);
        waitersRef.current.add(entry);
      }),
    [],
  );

  const showToast = useCallback(
    (text: string) => {
      toastSeqRef.current += 1;
      const id = toastSeqRef.current;
      setToast({ id, text });
      later(TOAST_MS, () => {
        setToast((current) => (current?.id === id ? null : current));
      });
    },
    [later],
  );

  // Clear every pending animation timer / promise when the game unmounts (switching games).
  useEffect(() => {
    aliveRef.current = true;
    const waiters = waitersRef.current;
    const timeouts = timeoutsRef.current;
    return () => {
      aliveRef.current = false;
      for (const entry of waiters) {
        window.clearTimeout(entry.id);
        entry.resolve(false);
      }
      waiters.clear();
      for (const id of timeouts) window.clearTimeout(id);
      timeouts.clear();
    };
  }, []);

  // Fit the square board into the remaining space (desktop, portrait and landscape).
  useEffect(() => {
    const areaElement = areaRef.current;
    if (!areaElement) return;
    const measure = () => {
      const width = Math.floor(areaElement.clientWidth);
      const height = Math.floor(areaElement.clientHeight);
      setArea((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(areaElement);
    return () => observer.disconnect();
  }, []);

  const commitRound = useCallback(
    (outcome: SwapOutcome): ResultState => {
      const previousBest = roundStartBestRef.current;
      const won = outcome.score >= engine.targetScore;
      const merged = mergeProgress(progressRef.current, {
        score: outcome.score,
        bestChain: outcome.bestChain,
        won,
      });
      progressRef.current = merged;
      store.set(PROGRESS_KEY, merged);
      setProgress(merged);
      return {
        score: outcome.score,
        won,
        stars: starsForScore(outcome.score, engine.targetScore),
        bestChain: outcome.bestChain,
        bestScore: merged.bestScore,
        bestWinScore: merged.bestWinScore,
        target: engine.targetScore,
        isNewBest: outcome.score > previousBest,
      };
    },
    [engine],
  );

  const startGame = useCallback(() => {
    if (busyRef.current) return;
    runRef.current += 1;
    engine.start();
    roundStartBestRef.current = progressRef.current.bestScore;
    applyView({
      board: engine.board,
      score: 0,
      movesLeft: engine.startingMoves,
      status: 'playing',
    });
    setSelected(null);
    setCursor({ row: 3, col: 3 });
    clearHint();
    setGhosts(null);
    setFloats([]);
    setShake(null);
    setToast(null);
    setResult(null);
    setEpoch((value) => value + 1);
    setBusy(false);
    setLiveMessage(`游戏开始，${engine.startingMoves} 步内达到 ${engine.targetScore} 分。`);
    sound.play('select');
    boardRef.current?.focus({ preventScroll: true });
  }, [engine, applyView, setSelected, setCursor, clearHint, setBusy]);

  const showHint = useCallback(() => {
    if (busyRef.current || viewRef.current.status !== 'playing') return;
    const move = engine.getHint();
    if (!move) return;
    setSelected(null);
    hintIdRef.current += 1;
    const id = hintIdRef.current;
    setHint(move);
    sound.play('tick');
    later(HINT_MS, () => {
      if (hintIdRef.current === id) setHint(null);
    });
    setLiveMessage(
      `提示：交换第 ${move.a.row + 1} 行第 ${move.a.col + 1} 列与第 ${move.b.row + 1} 行第 ${move.b.col + 1} 列的宝石。`,
    );
  }, [engine, later, setSelected]);

  const attemptSwap = useCallback(
    async (a: Pos, b: Pos) => {
      if (busyRef.current || viewRef.current.status !== 'playing') return;
      if (!isAdjacent(a, b)) return;

      setBusy(true);
      setSelected(null);
      clearHint();
      setShake(null);

      const outcome = engine.swap(a, b);
      if (!outcome.valid) {
        sound.play('error');
        shakeSeqRef.current += 1;
        const shakeState: ShakeState = {
          id: shakeSeqRef.current,
          keys: [positionKey(a), positionKey(b)],
        };
        setShake(shakeState);
        later(SHAKE_MS, () => {
          setShake((current) => (current?.id === shakeState.id ? null : current));
        });
        setLiveMessage('无法交换：这一步没有形成三连。');
        setBusy(false);
        return;
      }

      const run = runRef.current;
      const scoreBefore = viewRef.current.score;
      const movesBefore = viewRef.current.movesLeft;
      sound.play('move');

      if (outcome.swappedBoard) {
        applyView({
          board: outcome.swappedBoard,
          score: scoreBefore,
          movesLeft: movesBefore,
          status: 'playing',
        });
      }
      if (!(await wait(SWAP_MS)) || !aliveRef.current || run !== runRef.current) return;

      let shownScore = scoreBefore;
      for (const step of outcome.steps) {
        shownScore = Math.min(outcome.score, shownScore + step.gained);
        applyView({
          board: step.board,
          score: shownScore,
          movesLeft: movesBefore,
          status: 'playing',
        });
        ghostSeqRef.current += 1;
        setGhosts({ id: ghostSeqRef.current, cells: step.cleared });

        floatSeqRef.current += 1;
        const floatId = floatSeqRef.current;
        setFloats((current) => [
          ...current.slice(-3),
          {
            id: floatId,
            gained: step.gained,
            chain: step.chain,
            x: 50 + ((floatId * 37) % 30) - 15,
            y: 42 + ((floatId * 13) % 16),
          },
        ]);
        later(FLOAT_MS, () => {
          setFloats((current) => current.filter((item) => item.id !== floatId));
        });

        const cue =
          step.triggered.length > 0 || step.created.length > 0
            ? 'powerup'
            : step.chain === 1
              ? 'match'
              : step.chain === 2
                ? 'clear'
                : 'score';
        sound.play(cue);

        if (!(await wait(STEP_MS)) || !aliveRef.current || run !== runRef.current) return;
      }

      setGhosts(null);
      applyView({
        board: outcome.board,
        score: outcome.score,
        movesLeft: outcome.movesLeft,
        status: outcome.status,
      });

      // Live best score: survive a refresh even if the player leaves mid-round.
      if (outcome.score > progressRef.current.bestScore) {
        const nextProgress = { ...progressRef.current, bestScore: outcome.score };
        progressRef.current = nextProgress;
        store.set(PROGRESS_KEY, nextProgress);
        setProgress(nextProgress);
      }

      if (outcome.shuffled) {
        setEpoch((value) => value + 1);
        showToast('没有可用步，已自动洗牌');
        sound.play('wave');
        setLiveMessage('没有可用的交换，棋盘已自动洗牌。');
      }

      let finish: ResultState | null = null;
      if (outcome.status === 'finished') {
        finish = commitRound(outcome);
        setLiveMessage(
          `本局结束，得分 ${finish.score}，${finish.won ? '达到' : '未达到'}目标 ${finish.target} 分。`,
        );
      } else {
        setLiveMessage(`得分 ${outcome.score}，剩余 ${outcome.movesLeft} 步。`);
      }

      if (finish) {
        if (!(await wait(RESULT_DELAY_MS)) || !aliveRef.current || run !== runRef.current) return;
        setResult(finish);
        sound.play(finish.won ? 'win' : 'lose');
      }

      if (aliveRef.current && run === runRef.current) setBusy(false);
    },
    [engine, wait, later, applyView, setBusy, setSelected, clearHint, showToast, commitRound],
  );

  const handleTap = useCallback(
    (pos: Pos) => {
      if (busyRef.current || viewRef.current.status !== 'playing') return;
      setCursor(pos);
      const current = selectedRef.current;
      if (!current) {
        setSelected(pos);
        clearHint();
        sound.play('click');
        return;
      }
      if (samePos(current, pos)) {
        setSelected(null);
        sound.play('click');
        return;
      }
      if (isAdjacent(current, pos)) {
        void attemptSwap(current, pos);
        return;
      }
      setSelected(pos);
      clearHint();
      sound.play('select');
    },
    [attemptSwap, clearHint, setCursor, setSelected],
  );

  const eventToCell = useCallback((clientX: number, clientY: number): Pos | null => {
    const boardElement = boardRef.current;
    if (!boardElement) return null;
    const rect = boardElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const col = Math.floor(((clientX - rect.left) / rect.width) * BOARD_SIZE);
    const row = Math.floor(((clientY - rect.top) / rect.height) * BOARD_SIZE);
    const pos = { row, col };
    return inBounds(pos) ? pos : null;
  }, []);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (busyRef.current || viewRef.current.status !== 'playing') return;
      const pos = eventToCell(event.clientX, event.clientY);
      if (!pos) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      setKeyboardMode(false);
      setCursor(pos);
      dragRef.current = {
        pointerId: event.pointerId,
        start: pos,
        x: event.clientX,
        y: event.clientY,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Some synthetic pointers do not support capture; dragging still works.
      }
    },
    [eventToCell, setCursor],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore pointers that were never captured.
      }
      if (busyRef.current || viewRef.current.status !== 'playing') return;

      const end = eventToCell(event.clientX, event.clientY);
      if (end && !samePos(drag.start, end) && isAdjacent(drag.start, end)) {
        void attemptSwap(drag.start, end);
        return;
      }

      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > SWIPE_THRESHOLD_PX) {
        const step =
          Math.abs(dx) >= Math.abs(dy)
            ? { row: 0, col: dx > 0 ? 1 : -1 }
            : { row: dy > 0 ? 1 : -1, col: 0 };
        const target = { row: drag.start.row + step.row, col: drag.start.col + step.col };
        if (inBounds(target)) {
          void attemptSwap(drag.start, target);
          return;
        }
        setSelected(drag.start);
        return;
      }

      handleTap(drag.start);
    },
    [attemptSwap, eventToCell, handleTap, setSelected],
  );

  const handlePointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }, []);

  // Keyboard: arrows move the cursor, Enter / Space selects or swaps, H hints, R restarts.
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

      const status = viewRef.current.status;
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        if (status === 'playing' || status === 'finished') startGame();
        return;
      }
      if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        showHint();
        return;
      }
      // Let focused buttons / links handle Enter and Space themselves.
      if ((event.key === 'Enter' || event.key === ' ') && target?.closest('button, a')) return;
      if (status !== 'playing') {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          startGame();
        }
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setKeyboardMode(true);
        handleTap(cursorRef.current);
        return;
      }
      const delta = ARROW_DELTAS[event.key];
      if (delta) {
        event.preventDefault();
        boardRef.current?.focus({ preventScroll: true });
        setKeyboardMode(true);
        const current = cursorRef.current;
        setCursor({
          row: clampCell(current.row + delta.row),
          col: clampCell(current.col + delta.col),
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleTap, startGame, showHint, setCursor]);

  const availableWidth = area.width > 0 ? area.width : 300;
  const availableHeight = area.height > 0 ? area.height : 300;
  const boardPx = Math.max(
    MIN_BOARD_PX,
    Math.floor(Math.min(availableWidth, availableHeight, BOARD_MAX_PX)),
  );
  const progressPercent = Math.min(
    100,
    Math.round((view.score / Math.max(1, engine.targetScore)) * 100),
  );
  const hintKeys = hint ? [positionKey(hint.a), positionKey(hint.b)] : [];
  const startOverlay = view.status === 'idle' && result === null;
  const resultOverlay = view.status === 'finished' && result !== null;

  return (
    <div className="mt3-root" data-testid="root" data-status={view.status}>
      <div className="mt3-shell">
        <header className="mt3-header">
          <div className="mt3-brand">
            <span className="mt3-brand-gem" aria-hidden="true">
              <GemSprite gem={{ kind: 'diamond', special: null }} />
            </span>
            <h1 className="mt3-title">宝石三消</h1>
          </div>
          <div className="mt3-actions">
            <button
              type="button"
              className="mt3-pill-btn"
              data-testid="hint"
              onClick={showHint}
              disabled={view.status !== 'playing' || busy}
              aria-label="提示一个可行交换"
              title="提示一个可行交换（H）"
            >
              提示
            </button>
            <button
              type="button"
              className="mt3-icon-btn"
              data-testid="restart"
              onClick={startGame}
              disabled={view.status === 'idle' || busy}
              aria-label="重新开始"
              title="重新开始（R）"
            >
              ↻
            </button>
          </div>
        </header>

        <div className="mt3-stats">
          <div className="mt3-stat">
            <span>得分</span>
            <b data-testid="score">{view.score}</b>
          </div>
          <div className="mt3-stat mt3-stat--moves">
            <span>步数</span>
            <b data-testid="moves">{view.movesLeft}</b>
          </div>
          <div className="mt3-stat mt3-stat--best">
            <span>最高</span>
            <b data-testid="best">{progress.bestScore}</b>
          </div>
        </div>

        <div className="mt3-progress-row">
          <span className="mt3-target">
            目标 <b data-testid="target">{engine.targetScore}</b>
          </span>
          <div
            className="mt3-progress"
            role="progressbar"
            aria-label="目标分数进度"
            aria-valuemin={0}
            aria-valuemax={engine.targetScore}
            aria-valuenow={Math.min(view.score, engine.targetScore)}
          >
            <span
              className="mt3-progress-fill"
              data-testid="progress-fill"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span className="mt3-percent">{progressPercent}%</span>
        </div>

        <div className="mt3-main" ref={areaRef}>
          <div className="mt3-stage" style={{ width: boardPx, height: boardPx }}>
            <div
              ref={boardRef}
              className={`mt3-board${busy ? ' is-busy' : ''}`}
              data-testid="board"
              role="group"
              aria-label="宝石三消棋盘，8 乘 8"
              aria-busy={busy}
              tabIndex={0}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
            >
              <div className="mt3-gems" key={epoch}>
                {view.board.map((row, rowIndex) =>
                  row.map((gem, colIndex) => {
                    if (!gem) return null;
                    const pos = { row: rowIndex, col: colIndex };
                    const key = positionKey(pos);
                    const isSelected = selected ? samePos(selected, pos) : false;
                    const isHinted = hintKeys.includes(key);
                    const isCursor = keyboardMode && samePos(cursor, pos);
                    const isShaking = shake ? shake.keys.includes(key) : false;
                    return (
                      <div
                        key={gem.id}
                        className={`mt3-gem${isSelected ? ' is-selected' : ''}${
                          isHinted ? ' is-hint' : ''
                        }${isCursor ? ' is-cursor' : ''}${isShaking ? ' is-shake' : ''}`}
                        style={{ '--row': rowIndex, '--col': colIndex } as CSSProperties}
                        data-row={rowIndex}
                        data-col={colIndex}
                        data-gem-id={gem.id}
                        data-kind={gem.kind}
                        data-special={gem.special ?? ''}
                        aria-hidden="true"
                      >
                        {isSelected && <span className="mt3-ring" aria-hidden="true" />}
                        {isHinted && (
                          <span className="mt3-ring mt3-ring--hint" aria-hidden="true" />
                        )}
                        {isCursor && <span className="mt3-cursor" aria-hidden="true" />}
                        <span className="mt3-gem-inner">
                          <GemSprite gem={gem} />
                        </span>
                      </div>
                    );
                  }),
                )}

                {ghosts && (
                  <div className="mt3-ghost-layer" aria-hidden="true">
                    {ghosts.cells.map(({ pos, gem }) => (
                      <span
                        key={`${ghosts.id}-${pos.row}-${pos.col}`}
                        className="mt3-gem mt3-ghost"
                        style={{ '--row': pos.row, '--col': pos.col } as CSSProperties}
                      >
                        <span className="mt3-gem-inner">
                          <GemSprite gem={gem} />
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt3-floats" aria-hidden="true">
                {floats.map((item) => (
                  <span
                    key={item.id}
                    className="mt3-float"
                    style={{ left: `${item.x}%`, top: `${item.y}%` }}
                  >
                    <b>+{item.gained}</b>
                    {item.chain > 1 && <small>连锁 ×{item.chain}</small>}
                  </span>
                ))}
              </div>

              {toast && (
                <div className="mt3-toast" key={toast.id} role="status">
                  {toast.text}
                </div>
              )}
            </div>
          </div>
        </div>

        <footer className="mt3-footer">点选或拖动交换 · 方向键 + Enter · H 提示 · R 重开</footer>
      </div>

      <div className="mt3-sr" role="status" aria-live="polite">
        {liveMessage}
      </div>

      {startOverlay && (
        <div
          className="mt3-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mt3-start-title"
        >
          <div className="mt3-card">
            <div className="mt3-card-gems" aria-hidden="true">
              {START_GEMS.map((gem) => (
                <span className="mt3-mini" key={`${gem.kind}-${gem.special ?? 'plain'}`}>
                  <GemSprite gem={gem} />
                </span>
              ))}
            </div>
            <h2 id="mt3-start-title" className="mt3-card-title">
              宝石三消
            </h2>
            <p className="mt3-card-desc">交换相邻宝石，凑齐三个或更多同色宝石即可消除。</p>
            <div className="mt3-card-rules">
              <span>
                <b>{engine.startingMoves}</b> 步
              </span>
              <span>
                目标 <b>{engine.targetScore}</b> 分
              </span>
            </div>
            <p className="mt3-card-note">4 连生成特殊宝石，5 连引爆炸弹；连锁消除倍率更高。</p>
            <button
              type="button"
              className="mt3-btn mt3-btn--primary"
              data-testid="start"
              onClick={startGame}
              autoFocus
            >
              开始游戏
            </button>
            <div className="mt3-card-best">
              最高分 <b>{progress.bestScore}</b>
            </div>
          </div>
        </div>
      )}

      {resultOverlay && result && (
        <div
          className="mt3-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mt3-result-title"
        >
          <div className="mt3-card mt3-card--result">
            <div className={`mt3-result-tag${result.won ? ' is-win' : ''}`}>
              {result.won ? '目标达成' : '步数用尽'}
            </div>
            <div className="mt3-stars" aria-label={`获得 ${result.stars} 颗星`}>
              {[0, 1, 2].map((index) => (
                <span
                  key={index}
                  className={index < result.stars ? 'is-on' : ''}
                  aria-hidden="true"
                >
                  ★
                </span>
              ))}
            </div>
            <h2 id="mt3-result-title" className="mt3-result-score" data-testid="result-score">
              {result.score}
              <small>分</small>
            </h2>
            <p className="mt3-result-line">
              {result.won
                ? `达成目标 ${result.target} 分！`
                : `距离目标 ${result.target} 分还差 ${Math.max(0, result.target - result.score)} 分。`}
            </p>
            <div className="mt3-result-rows">
              <span>
                最高连锁 <b>×{result.bestChain}</b>
              </span>
              <span>
                最高分 <b>{result.bestScore}</b>
              </span>
              <span>
                最佳通关 <b>{result.bestWinScore}</b>
              </span>
            </div>
            {result.isNewBest && (
              <div className="mt3-record" data-testid="new-record">
                新纪录！
              </div>
            )}
            <button
              type="button"
              className="mt3-btn mt3-btn--primary"
              data-testid="again"
              onClick={startGame}
              autoFocus
            >
              再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
