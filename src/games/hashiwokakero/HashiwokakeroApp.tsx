import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './HashiwokakeroGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  GenerationAbortedError,
  HashiwokakeroEngine,
  type BestTimes,
  type BridgeError,
  type DifficultyId,
  evaluateBest,
  formatTime,
  generatePuzzleAsync,
  getDifficulty,
  isDifficultyId,
  sanitizeBestTimes,
} from './engine';

const store = storage.game('hashiwokakero');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

function nowMs(): number {
  return Date.now();
}

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

const ERROR_TEXT: Record<BridgeError, string> = {
  'not-adjacent': '两座岛不在同一条直线上，中间不能连桥',
  crossing: '这座桥会与已有桥梁交叉，换个走法吧',
};

const CONFETTI_COLORS = ['#67e8f9', '#5eead4', '#fbbf24', '#93c5fd', '#a7f3d0', '#f9a8d4'];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.4 + ((index * 5) % 6) * 0.16,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 61) % 360,
}));

interface LoadedPuzzle {
  key: string;
  engine: HashiwokakeroEngine;
}

interface ResultState {
  difficulty: DifficultyId;
  timeMs: number;
  hintsUsed: number;
  bestMs: number;
  newBest: boolean;
}

interface ToastState {
  text: string;
  id: number;
}

interface ShakeState {
  index: number;
  id: number;
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="hk-stat">
      <span className="hk-stat-label">{label}</span>
      <strong className="hk-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

export function HashiwokakeroApp({ controller }: { controller: PauseController }) {
  const [difficulty, setDifficulty] = useState<DifficultyId>(loadDifficulty);
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<LoadedPuzzle | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const bestRef = useRef(bestTimes);
  const [result, setResult] = useState<ResultState | null>(null);
  const [clock, setClock] = useState<number>(() => nowMs());
  const [, setTick] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shake, setShake] = useState<ShakeState | null>(null);
  const seq = useRef(0);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const requestKey = `${difficulty}:${round}`;
  const active = loaded && loaded.key === requestKey ? loaded.engine : null;

  // Measure the root and board area so the square board always fits its slot.
  useEffect(() => {
    const root = rootRef.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const measure = () => {
      const width = Math.floor(root.clientWidth);
      const height = Math.floor(root.clientHeight);
      setRootSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      const wrapWidth = Math.floor(wrap.clientWidth);
      const wrapHeight = Math.floor(wrap.clientHeight);
      setWrapSize((prev) =>
        prev.width === wrapWidth && prev.height === wrapHeight
          ? prev
          : { width: wrapWidth, height: wrapHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [active]);

  // Generate a fresh puzzle whenever the difficulty or round changes.
  useEffect(() => {
    const abort = new AbortController();
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      try {
        const puzzle = await generatePuzzleAsync(difficulty, { signal: abort.signal });
        if (cancelled) return;
        const engine = new HashiwokakeroEngine({ puzzle });
        if (controller.isPaused()) engine.pause(nowMs());
        setLoaded({ key: `${difficulty}:${round}`, engine });
        setGenError(null);
        setClock(nowMs());
        setHovered(null);
        setToast(null);
        setResult(null);
        setTick((tick) => tick + 1);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof GenerationAbortedError || abort.signal.aborted) return;
        setGenError('谜题生成失败，请重试');
      }
    };
    void run();
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [difficulty, round, controller]);

  // Connect the toolbar pause button to the engine: the clock freezes and input locks.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) active?.pause(now);
      else active?.resume(now);
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, active]);

  const clockRunning =
    !paused && active !== null && active.status === 'playing' && active.startedAt !== null;

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2300);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!shake) return;
    const id = window.setTimeout(() => setShake(null), 420);
    return () => window.clearTimeout(id);
  }, [shake]);

  const finishGame = useCallback((engine: HashiwokakeroEngine, now: number) => {
    const timeMs = engine.elapsed(now);
    const evaluation = evaluateBest(bestRef.current, engine.puzzle.difficulty, timeMs);
    bestRef.current = evaluation.best;
    setBestTimes(evaluation.best);
    store.set(BEST_KEY, evaluation.best);
    setClock(now);
    setResult({
      difficulty: engine.puzzle.difficulty,
      timeMs,
      hintsUsed: engine.hintsUsed,
      bestMs: evaluation.bestMs,
      newBest: evaluation.newBest,
    });
  }, []);

  const handleIsland = useCallback(
    (index: number) => {
      if (paused || !active || active.status === 'won') return;
      const now = nowMs();
      const previous = active.selected;
      if (previous === null) {
        active.select(index);
        sound.play('select');
        setHovered(null);
        setTick((tick) => tick + 1);
        return;
      }
      if (previous === index) {
        active.select(null);
        sound.play('click');
        setHovered(null);
        setTick((tick) => tick + 1);
        return;
      }

      const outcome = active.toggleBridge(previous, index, now);
      if (outcome.kind === 'ignored') return;
      if (outcome.kind === 'error') {
        sound.play('error');
        seq.current += 1;
        setToast({ text: ERROR_TEXT[outcome.reason], id: seq.current });
        setShake({ index, id: seq.current });
        if (outcome.reason === 'not-adjacent') active.select(index);
        setTick((tick) => tick + 1);
        return;
      }

      setClock(now);
      setTick((tick) => tick + 1);
      if (outcome.won) {
        active.select(null);
        setHovered(null);
        sound.play('win');
        finishGame(active, now);
        return;
      }
      sound.play(outcome.value === 1 ? 'move' : outcome.value === 2 ? 'bounce' : 'click');
    },
    [paused, active, finishGame],
  );

  const handleHint = useCallback(() => {
    if (paused || !active) return;
    const now = nowMs();
    const hint = active.hint(now);
    if (!hint) {
      setToast({ text: '没有还需要修正的桥了', id: (seq.current += 1) });
      return;
    }
    sound.play('tick');
    setHovered(null);
    setClock(now);
    setTick((tick) => tick + 1);
    if (hint.won) {
      active.select(null);
      setHovered(null);
      sound.play('win');
      finishGame(active, now);
    }
  }, [paused, active, finishGame]);

  const handleUndo = useCallback(() => {
    if (paused || !active) return;
    if (!active.undo()) return;
    sound.play('click');
    setTick((tick) => tick + 1);
  }, [paused, active]);

  const handleReset = useCallback(() => {
    if (paused || !active) return;
    active.reset();
    sound.play('click');
    setResult(null);
    setToast(null);
    setHovered(null);
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, [paused, active]);

  const handleNewPuzzle = useCallback(() => {
    if (paused) return;
    sound.play('select');
    setResult(null);
    setToast(null);
    setGenError(null);
    setHovered(null);
    setRound((value) => value + 1);
  }, [paused]);

  const handleReplay = useCallback(() => {
    if (!active) return;
    active.reset();
    sound.play('select');
    setResult(null);
    setToast(null);
    setHovered(null);
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, [active]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
  }, []);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      sound.play('click');
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setRound((value) => value + 1);
      setResult(null);
      setToast(null);
      setHovered(null);
      setGenError(null);
    },
    [paused, difficulty],
  );

  const handleRetryGeneration = useCallback(() => {
    sound.play('click');
    setGenError(null);
    setRound((value) => value + 1);
  }, []);

  // Keyboard: H hint, Z/⌘Z undo, R reset, N new puzzle, Esc deselect.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active || paused) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.altKey) return;
      const key = event.key;
      if (event.ctrlKey || event.metaKey) {
        if (key.toLowerCase() === 'z') {
          event.preventDefault();
          handleUndo();
        }
        return;
      }
      switch (key) {
        case 'h':
        case 'H':
          event.preventDefault();
          handleHint();
          break;
        case 'z':
        case 'Z':
          event.preventDefault();
          handleUndo();
          break;
        case 'r':
        case 'R':
          event.preventDefault();
          handleReset();
          break;
        case 'n':
        case 'N':
          event.preventDefault();
          handleNewPuzzle();
          break;
        case 'Escape':
          if (active.selected !== null) {
            sound.play('click');
            active.select(null);
            setHovered(null);
            setTick((tick) => tick + 1);
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, paused, handleHint, handleUndo, handleReset, handleNewPuzzle]);

  const def = getDifficulty(difficulty);
  const islands = active?.board.islands ?? [];
  const degrees = active ? active.degrees() : [];
  const selected = active?.selected ?? null;
  const bridgeCount = active ? active.bridgeCount() : 0;
  const servedCount = active
    ? islands.reduce((total, item, index) => (degrees[index] === item.value ? total + 1 : total), 0)
    : 0;
  const overIslands = active ? active.overDegreeIslands() : [];
  const connected = active ? active.isConnected() : false;
  const allDegreesMatch = active ? active.allDegreesMatch() : false;
  const elapsedMs = active ? active.elapsed(clock) : 0;
  const bestMs = bestTimes[difficulty] ?? null;
  const bestText = bestMs !== null ? formatTime(bestMs) : '—';
  const boardLocked = paused || !active || active.status === 'won';

  const cols = active?.board.width ?? def.size;
  const rows = active?.board.height ?? def.size;
  const wide =
    (rootSize.width >= 600 && rootSize.width > rootSize.height * 1.05) ||
    (rootSize.width >= 440 && rootSize.width > rootSize.height * 1.5);
  const compact = rootSize.width < 380;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(140, Math.floor(Math.min(wrapW, wrapH, wide ? 720 : 620)));
  const cellPx = boardPx / Math.max(cols, rows);
  const islandScale = cols >= 9 ? 0.82 : cols >= 7 ? 0.8 : 0.78;
  const islandPx = Math.max(
    16,
    Math.min(Math.round(cellPx * islandScale), Math.floor(cellPx * 0.9)),
  );
  const islandFont = Math.max(11, Math.round(islandPx * 0.44));
  const ringGap = Math.max(2, Math.min(5, Math.round(cellPx * 0.1)));
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--hk-cell': `${cellPx}px`,
    '--hk-island': `${islandPx}px`,
    '--hk-island-font': `${islandFont}px`,
    '--hk-ring-gap': `${ringGap}px`,
  } as CSSProperties;

  let preview: { edge: number; crossing: boolean } | null = null;
  if (
    active &&
    selected !== null &&
    hovered !== null &&
    hovered !== selected &&
    !paused &&
    active.status === 'playing'
  ) {
    const edge = active.edgeBetween(selected, hovered);
    if (edge !== null) {
      preview = { edge, crossing: active.edgeCrosses(edge) };
    }
  }

  let previewLine: { x1: number; y1: number; x2: number; y2: number } | null = null;
  if (active && preview) {
    const edge = active.board.edges[preview.edge]!;
    const a = islands[edge.a]!;
    const b = islands[edge.b]!;
    previewLine = {
      x1: a.col + 0.5,
      y1: a.row + 0.5,
      x2: b.col + 0.5,
      y2: b.row + 0.5,
    };
  }

  let statusText = '点选一座岛，再点同一直线上的另一座岛建桥';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (active?.status === 'won') {
    statusText = '全部岛屿连通，挑战完成！';
  } else if (overIslands.length > 0) {
    statusText = '有岛屿的桥数超过了数字，检查红色岛屿';
  } else if (allDegreesMatch && !connected) {
    statusText = '所有数字都满足了，但岛屿还没有全部连通';
  } else if (selected !== null) {
    const item = islands[selected]!;
    const remaining = item.value - (degrees[selected] ?? 0);
    statusText = `已选中数字 ${item.value} 的岛，还差 ${Math.max(0, remaining)} 座桥`;
  }

  return (
    <div
      ref={rootRef}
      className={`hk-root${compact ? ' is-compact' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="hashiwokakero-root"
    >
      <div className={`hk-layout${wide ? ' is-wide' : ''}`}>
        <header className="hk-hud">
          <div className="hk-title-row">
            <div className="hk-title-block">
              <h1 className="hk-title">数桥</h1>
              <span className="hk-subtitle">HASHIWOKAKERO</span>
            </div>
            <button
              type="button"
              className="hk-new-btn"
              data-testid="new-puzzle"
              title="换一题（N）"
              onClick={handleNewPuzzle}
              disabled={paused}
            >
              <span aria-hidden="true">＋</span> 新题
            </button>
          </div>

          <div className="hk-difficulties" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="hk-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={`${item.label}：${item.size}×${item.size} 网格，${item.minIslands}–${item.maxIslands} 座岛`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                <span className="hk-diff-label">{item.label}</span>
                {!compact && (
                  <span className="hk-diff-size">
                    {item.size}×{item.size}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="hk-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" />
            <Stat label="最佳" value={bestText} testId="best-time" />
            <Stat label="提示" value={String(active?.hintsUsed ?? 0)} testId="hints" />
            <Stat label="完成" value={`${servedCount}/${islands.length}`} testId="served-count" />
          </div>
        </header>

        <main ref={wrapRef} className="hk-board-wrap">
          {active ? (
            <div
              className={`hk-board${paused ? ' is-paused' : ''}`}
              data-testid="board"
              data-cols={cols}
              data-rows={rows}
              role="group"
              aria-label={`数桥棋盘，${def.label}难度，${islands.length} 座岛`}
              style={boardStyle}
              onPointerLeave={() => setHovered(null)}
            >
              <svg
                className="hk-bridges-layer"
                viewBox={`0 0 ${cols} ${rows}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {active.board.edges.map((edge, index) => {
                  const count = active.bridges[index]!;
                  if (count === 0) return null;
                  const a = islands[edge.a]!;
                  const b = islands[edge.b]!;
                  const x1 = a.col + 0.5;
                  const y1 = a.row + 0.5;
                  const x2 = b.col + 0.5;
                  const y2 = b.row + 0.5;
                  const offsets = count === 1 ? [0] : [-0.085, 0.085];
                  const hinted = active.hinted[index]!;
                  return (
                    <g
                      key={index}
                      className={`hk-bridge${count === 2 ? ' is-double' : ''}${
                        hinted ? ' is-hinted' : ''
                      }`}
                      data-testid="bridge"
                      data-edge={index}
                      data-count={count}
                    >
                      {offsets.map((offset) => (
                        <line
                          key={offset}
                          x1={edge.orientation === 'h' ? x1 : x1 + offset}
                          y1={edge.orientation === 'h' ? y1 + offset : y1}
                          x2={edge.orientation === 'h' ? x2 : x2 + offset}
                          y2={edge.orientation === 'h' ? y2 + offset : y2}
                          strokeWidth={count === 1 ? 0.11 : 0.07}
                        />
                      ))}
                    </g>
                  );
                })}

                {preview && previewLine && (
                  <g
                    className={`hk-preview${preview.crossing ? ' is-blocked' : ''}`}
                    data-testid="bridge-preview"
                  >
                    <line
                      x1={previewLine.x1}
                      y1={previewLine.y1}
                      x2={previewLine.x2}
                      y2={previewLine.y2}
                      strokeWidth={0.075}
                    />
                  </g>
                )}
              </svg>

              {islands.map((item, index) => {
                const degree = degrees[index] ?? 0;
                const served = degree === item.value;
                const over = degree > item.value;
                const isSelected = selected === index;
                const isTarget =
                  selected !== null &&
                  hovered === index &&
                  active.edgeBetween(selected, index) !== null;
                const classes = ['hk-island'];
                if (isSelected) classes.push('is-selected');
                if (served) classes.push('is-served');
                if (over) classes.push('is-over');
                if (isTarget) classes.push('is-target');
                if (shake && shake.index === index) classes.push('is-shaking');
                const ratio = Math.min(1, degree / Math.max(1, item.value));
                const style = {
                  left: `${((item.col + 0.5) / cols) * 100}%`,
                  top: `${((item.row + 0.5) / rows) * 100}%`,
                  '--hk-progress': `${Math.round(ratio * 360)}deg`,
                } as CSSProperties;
                return (
                  <button
                    key={`${index}-${shake?.index === index ? shake.id : 0}`}
                    type="button"
                    className={classes.join(' ')}
                    style={style}
                    data-testid="island"
                    data-index={index}
                    data-row={item.row}
                    data-col={item.col}
                    data-value={item.value}
                    data-degree={degree}
                    data-selected={isSelected ? 'true' : 'false'}
                    aria-label={`第 ${item.row + 1} 行第 ${item.col + 1} 列，数字 ${item.value}，已连 ${degree} 座桥${
                      isSelected ? '，已选中' : ''
                    }${over ? '，桥数超出' : served ? '，已完成' : ''}`}
                    aria-pressed={isSelected}
                    disabled={boardLocked}
                    onClick={() => handleIsland(index)}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== 'mouse') return;
                      if (paused || active.status !== 'playing') return;
                      setHovered(index);
                    }}
                    onPointerLeave={(event) => {
                      if (event.pointerType !== 'mouse') return;
                      setHovered((current) => (current === index ? null : current));
                    }}
                  >
                    <span className="hk-island-num">{item.value}</span>
                    {served && !over && (
                      <span className="hk-island-mark" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : genError ? (
            <div className="hk-state" data-testid="gen-error" role="alert">
              <p>{genError}</p>
              <button
                type="button"
                className="hk-state-btn"
                data-testid="retry"
                onClick={handleRetryGeneration}
              >
                重试
              </button>
            </div>
          ) : (
            <div className="hk-state" data-testid="loading" role="status">
              <span className="hk-spinner" aria-hidden="true" />
              <p>正在铺设{def.label}海域的岛屿…</p>
            </div>
          )}
        </main>

        <footer className="hk-bar">
          <p className="hk-status" data-testid="status">
            <span
              className={`hk-status-dot${
                active?.status === 'won'
                  ? ' is-done'
                  : overIslands.length > 0
                    ? ' is-warn'
                    : connected
                      ? ' is-ok'
                      : ''
              }`}
              aria-hidden="true"
            />
            <span>{statusText}</span>
            {active && (
              <span className="hk-status-meta">
                桥 {bridgeCount} · {connected ? '连通' : '未连通'}
              </span>
            )}
          </p>

          <div className="hk-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="hk-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="hk-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={boardLocked || !(active?.canUndo ?? false)}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="hk-action"
              data-testid="reset"
              title="重置本题（R）"
              onClick={handleReset}
              disabled={boardLocked}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="hk-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {paused && (
        <div className="hk-pause-overlay" data-testid="pause-overlay">
          <div className="hk-pause-chip">
            <span className="hk-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 岛屿与操作已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="hk-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="hk-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
                style={{
                  left: `${piece.left}%`,
                  backgroundColor: piece.color,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  transform: `rotate(${piece.rotate}deg)`,
                }}
              />
            ))}
          </div>
          <div className="hk-win-card">
            <div className="hk-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="52" height="52">
                <circle cx="14" cy="32" r="8" fill="#0b2a3d" stroke="#67e8f9" strokeWidth="3" />
                <circle cx="50" cy="32" r="8" fill="#0b2a3d" stroke="#67e8f9" strokeWidth="3" />
                <line
                  x1="22"
                  y1="28"
                  x2="42"
                  y2="28"
                  stroke="#67e8f9"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <line
                  x1="22"
                  y1="36"
                  x2="42"
                  y2="36"
                  stroke="#67e8f9"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <path d="M32 10v8M32 46v8" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </div>
            <h2 className="hk-win-title">海峡连通！</h2>
            <p className="hk-win-sub">
              {getDifficulty(result.difficulty).label}难度 · {islands.length} 座岛 · 桥{' '}
              {bridgeCount} 座
            </p>
            <div className="hk-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="hk-win-best" data-testid="win-best">
              <span>该难度最佳</span>
              <span className="hk-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="hk-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了{getDifficulty(result.difficulty).label}难度最快用时</span>
              </div>
            )}
            <div className="hk-win-actions">
              <button
                type="button"
                className="hk-win-btn is-primary"
                data-testid="next-btn"
                onClick={handleNewPuzzle}
              >
                下一题
              </button>
              <button
                type="button"
                className="hk-win-btn"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                重玩本题
              </button>
              <button
                type="button"
                className="hk-text-btn"
                data-testid="dismiss-btn"
                onClick={handleDismissResult}
              >
                查看棋盘
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
