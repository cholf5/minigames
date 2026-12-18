import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './LightsOutGame';
import {
  DIFFICULTIES,
  LEVEL_COUNT,
  LightsOutEngine,
  colOf,
  countLights,
  evaluateRecord,
  formatTime,
  generateRandomPuzzle,
  getDifficulty,
  getLevel,
  neighborsOf,
  puzzleFromProgress,
  rateRun,
  rowOf,
  sanitizeBestRecords,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  type BestRecords,
  type DifficultyId,
  type LightsOutSettings,
  type PressOutcome,
  type Puzzle,
  type PuzzleMode,
  type SavedProgress,
} from './engine';

const store = storage.game('lights-out');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';
const CURSOR_KEY = 'cursor';

const FIREFLY_COLORS = ['#fde047', '#a3e635', '#67e8f9', '#fef9c3', '#fbbf24', '#5eead4'];
const FIREFLY_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 11) * 0.06,
  duration: 1.3 + ((index * 5) % 6) * 0.15,
  color: FIREFLY_COLORS[index % FIREFLY_COLORS.length]!,
  rotate: (index * 59) % 360,
}));

function nowMs(): number {
  return Date.now();
}

function loadCursor(): Record<DifficultyId, number> {
  const raw = store.get<unknown>(CURSOR_KEY, null);
  const result: Record<DifficultyId, number> = { starter: 0, standard: 0, challenge: 0 };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const def of DIFFICULTIES) {
      const value = (raw as Record<string, unknown>)[def.id];
      if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value < LEVEL_COUNT
      ) {
        result[def.id] = value;
      }
    }
  }
  return result;
}

function saveCursor(difficulty: DifficultyId, index: number): void {
  const cursor = loadCursor();
  cursor[difficulty] = ((index % LEVEL_COUNT) + LEVEL_COUNT) % LEVEL_COUNT;
  store.set(CURSOR_KEY, cursor);
}

function loadBestRecords(): BestRecords {
  return sanitizeBestRecords(store.get<unknown>(BEST_KEY, null));
}

interface MetaState {
  difficulty: DifficultyId;
  mode: PuzzleMode;
  levelIndex: number;
}

function persistEngine(current: LightsOutEngine, meta: MetaState, now: number): void {
  if (current.status === 'won') {
    store.remove(PROGRESS_KEY);
    return;
  }
  const progress: SavedProgress = {
    version: 1,
    difficulty: meta.difficulty,
    mode: meta.mode,
    levelIndex: meta.levelIndex,
    ...current.progress(now),
  };
  store.set(PROGRESS_KEY, progress);
}

interface InitialState {
  engine: LightsOutEngine;
  meta: MetaState;
  settings: LightsOutSettings;
  bestRecords: BestRecords;
}

function createInitialState(): InitialState {
  const now = nowMs();
  const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
  const bestRecords = loadBestRecords();
  const saved = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  if (saved) {
    const puzzle = puzzleFromProgress(saved);
    if (puzzle) {
      try {
        const engine = new LightsOutEngine(puzzle);
        if (engine.restore(saved, now)) {
          store.set(DIFFICULTY_KEY, saved.difficulty);
          if (saved.mode === 'level') saveCursor(saved.difficulty, saved.levelIndex);
          return {
            engine,
            meta: { difficulty: saved.difficulty, mode: saved.mode, levelIndex: saved.levelIndex },
            settings,
            bestRecords,
          };
        }
      } catch {
        // Corrupt or outdated progress: discard it and deal a fresh level below.
      }
    }
  }
  store.remove(PROGRESS_KEY);
  const difficulty = sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, null));
  const index = loadCursor()[difficulty] ?? 0;
  const engine = new LightsOutEngine(getLevel(difficulty, index));
  store.set(DIFFICULTY_KEY, difficulty);
  return {
    engine,
    meta: { difficulty, mode: 'level', levelIndex: index },
    settings,
    bestRecords,
  };
}

interface ResultState {
  difficulty: DifficultyId;
  mode: PuzzleMode;
  levelIndex: number;
  puzzleId: string;
  steps: number;
  optimal: number;
  timeMs: number;
  hintsUsed: number;
  stars: 1 | 2 | 3;
  bestSteps: number;
  bestTimeMs: number;
  newSteps: boolean;
  newTime: boolean;
  newRecord: boolean;
}

interface ToastState {
  text: string;
  id: number;
}

interface PulseState {
  id: number;
  toggled: number[];
  index: number;
}

interface StatProps {
  label: string;
  value: string;
  testId: string;
  title?: string;
  ms?: number;
}

function Stat({ label, value, testId, title, ms }: StatProps) {
  return (
    <div className="lo-stat" title={title}>
      <span className="lo-stat-label">{label}</span>
      <strong className="lo-stat-value" data-testid={testId} data-ms={ms}>
        {value}
      </strong>
    </div>
  );
}

export function LightsOutApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState(initial.engine);
  const [meta, setMeta] = useState(initial.meta);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(() => nowMs());
  const [, setTick] = useState(0);
  const [settings, setSettings] = useState(initial.settings);
  const [bestRecords, setBestRecords] = useState(initial.bestRecords);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pulse, setPulse] = useState<PulseState | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const seq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const engineRef = useRef(engine);
  const metaRef = useRef(meta);
  const settingsRef = useRef(settings);
  const bestRef = useRef(bestRecords);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    bestRef.current = bestRecords;
  }, [bestRecords]);

  const bump = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  // Measure the root and board area so the square board always fits its slot.
  useLayoutEffect(() => {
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
  }, []);

  // Connect the toolbar pause button to the engine: the clock freezes and input locks.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      const current = engineRef.current;
      if (next) {
        current.pause(now);
        persistEngine(current, metaRef.current, now);
        setHover(null);
      } else {
        current.resume(now);
      }
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, bump]);

  const clockRunning = !paused && engine.status === 'playing';

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => {
      const now = nowMs();
      setClock(now);
      persistEngine(engineRef.current, metaRef.current, now);
    }, 500);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!pulse) return;
    const id = window.setTimeout(() => setPulse(null), 700);
    return () => window.clearTimeout(id);
  }, [pulse]);

  useEffect(() => {
    if (result) nextBtnRef.current?.focus({ preventScroll: true });
  }, [result]);

  // Flush progress when the page is hidden or the game unmounts (refresh / switch games).
  useEffect(() => {
    const flush = () => persistEngine(engineRef.current, metaRef.current, nowMs());
    const handleVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibility);
      flush();
    };
  }, []);

  const finishGame = useCallback((target: LightsOutEngine, now: number) => {
    const timeMs = target.elapsed(now);
    const evaluation = evaluateRecord(
      bestRef.current,
      target.puzzle.id,
      target.steps,
      timeMs,
      target.optimalSteps,
    );
    bestRef.current = evaluation.records;
    setBestRecords(evaluation.records);
    store.set(BEST_KEY, evaluation.records);
    store.remove(PROGRESS_KEY);
    setClock(now);
    setToast(null);
    const currentMeta = metaRef.current;
    setResult({
      difficulty: currentMeta.difficulty,
      mode: currentMeta.mode,
      levelIndex: currentMeta.levelIndex,
      puzzleId: target.puzzle.id,
      steps: target.steps,
      optimal: target.optimalSteps,
      timeMs,
      hintsUsed: target.hintsUsed,
      stars: rateRun(target.steps, target.optimalSteps, target.hintsUsed),
      bestSteps: evaluation.record.bestSteps,
      bestTimeMs: evaluation.record.bestTimeMs,
      newSteps: evaluation.newSteps,
      newTime: evaluation.newTime,
      newRecord: evaluation.isNew,
    });
  }, []);

  const applyOutcome = useCallback(
    (current: LightsOutEngine, outcome: PressOutcome, now: number, source: 'cell' | 'hint') => {
      if (outcome.kind === 'ignored') return;
      setClock(now);
      seq.current += 1;
      setPulse({ id: seq.current, toggled: outcome.toggled, index: outcome.index });
      if (outcome.won) {
        sound.play('win');
        finishGame(current, now);
        bump();
        return;
      }
      sound.play(source === 'hint' ? 'powerup' : 'flip');
      persistEngine(current, metaRef.current, now);
      bump();
    },
    [finishGame, bump],
  );

  const startFresh = useCallback(
    (defId: DifficultyId, levelIndex: number, mode: PuzzleMode, puzzle: Puzzle) => {
      const now = nowMs();
      const next = new LightsOutEngine(puzzle);
      const safeIndex = ((levelIndex % LEVEL_COUNT) + LEVEL_COUNT) % LEVEL_COUNT;
      const nextMeta: MetaState = { difficulty: defId, mode, levelIndex: safeIndex };
      engineRef.current = next;
      metaRef.current = nextMeta;
      setEngine(next);
      setMeta(nextMeta);
      store.set(DIFFICULTY_KEY, defId);
      if (mode === 'level') saveCursor(defId, safeIndex);
      setClock(now);
      setResult(null);
      setToast(null);
      setPulse(null);
      setHover(null);
      persistEngine(next, nextMeta, now);
      bump();
    },
    [bump],
  );

  const handleCell = useCallback(
    (index: number) => {
      if (paused) return;
      const current = engineRef.current;
      if (current.status !== 'playing') return;
      const now = nowMs();
      const outcome = current.press(index, now);
      applyOutcome(current, outcome, now, 'cell');
    },
    [paused, applyOutcome],
  );

  const handleHint = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const now = nowMs();
    const hint = current.hint();
    if (!hint) {
      seq.current += 1;
      setToast({ text: '已经全部熄灭，不需要提示', id: seq.current });
      return;
    }
    const row = rowOf(current.size, hint.index) + 1;
    const col = colOf(current.size, hint.index) + 1;
    if (settingsRef.current.autoHint) {
      const outcome = current.press(hint.index, now);
      if (outcome.kind === 'ignored') return;
      seq.current += 1;
      setToast({
        text: `提示：自动翻转第 ${row} 行第 ${col} 列（剩余最优 ${hint.remaining} 步）`,
        id: seq.current,
      });
      applyOutcome(current, outcome, now, 'hint');
      return;
    }
    sound.play('powerup');
    setClock(now);
    seq.current += 1;
    setToast({
      text: `提示：高亮第 ${row} 行第 ${col} 列（剩余最优 ${hint.remaining} 步）`,
      id: seq.current,
    });
    persistEngine(current, metaRef.current, now);
    bump();
  }, [paused, applyOutcome, bump]);

  const handleUndo = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    if (!current.undo()) return;
    sound.play('click');
    const now = nowMs();
    setClock(now);
    setPulse(null);
    setToast(null);
    persistEngine(current, metaRef.current, now);
    bump();
  }, [paused, bump]);

  const handleReset = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    current.reset();
    sound.play('click');
    setResult(null);
    setToast(null);
    setPulse(null);
    setHover(null);
    const now = nowMs();
    setClock(now);
    persistEngine(current, metaRef.current, now);
    bump();
  }, [paused, bump]);

  const handleNextLevel = useCallback(() => {
    if (paused) return;
    const { difficulty, levelIndex } = metaRef.current;
    const nextIndex = (levelIndex + 1) % LEVEL_COUNT;
    sound.play('select');
    startFresh(difficulty, nextIndex, 'level', getLevel(difficulty, nextIndex));
  }, [paused, startFresh]);

  const handleShuffle = useCallback(() => {
    if (paused) return;
    const { difficulty, levelIndex } = metaRef.current;
    sound.play('select');
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    startFresh(difficulty, levelIndex, 'random', generateRandomPuzzle(difficulty, seed));
  }, [paused, startFresh]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === metaRef.current.difficulty) return;
      sound.play('click');
      const index = loadCursor()[id] ?? 0;
      startFresh(id, index, 'level', getLevel(id, index));
    },
    [paused, startFresh],
  );

  const handleReplay = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    current.reset();
    sound.play('select');
    setResult(null);
    setToast(null);
    setPulse(null);
    setHover(null);
    const now = nowMs();
    setClock(now);
    persistEngine(current, metaRef.current, now);
    bump();
  }, [paused, bump]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
  }, []);

  const handleToggleAuto = useCallback(() => {
    if (paused) return;
    const next: LightsOutSettings = { autoHint: !settingsRef.current.autoHint };
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    sound.play('flip');
    seq.current += 1;
    setToast({
      text: next.autoHint ? '提示自动翻灯：已开启' : '提示自动翻灯：已关闭（仅高亮）',
      id: seq.current,
    });
  }, [paused]);

  const handleCellHover = useCallback(
    (index: number | null) => {
      if (paused) return;
      setHover(index);
    },
    [paused],
  );

  // Keyboard: arrows move the cursor, Enter/Space flips, H hint, Z undo, R reset, N next level.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (paused) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.altKey) return;
      const key = event.key;
      const current = engineRef.current;
      if (event.ctrlKey || event.metaKey) {
        if (key.toLowerCase() === 'z') {
          event.preventDefault();
          handleUndo();
        }
        return;
      }
      if (key === 'Enter' || key === ' ') {
        const tag = target?.tagName;
        if (tag === 'BUTTON' || tag === 'A') return;
        if (current.status !== 'playing') return;
        event.preventDefault();
        handleCell(current.cursor);
        return;
      }
      switch (key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          event.preventDefault();
          const dRow = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
          const dCol = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
          if (current.moveCursor(dRow, dCol)) {
            sound.play('move');
            bump();
            cellRefs.current[current.cursor]?.focus({ preventScroll: true });
          }
          return;
        }
        default:
          break;
      }
      switch (key.toLowerCase()) {
        case 'h':
          event.preventDefault();
          handleHint();
          break;
        case 'z':
          event.preventDefault();
          handleUndo();
          break;
        case 'r':
          event.preventDefault();
          handleReset();
          break;
        case 'n':
          event.preventDefault();
          handleNextLevel();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paused, handleCell, handleHint, handleUndo, handleReset, handleNextLevel, bump]);

  // ---- derived view state ---------------------------------------------------

  const difficulty = meta.difficulty;
  const size = engine.size;
  const total = size * size;
  const def = getDifficulty(difficulty);
  const boardLocked = paused || engine.status === 'won';
  const lights = countLights(engine.board);
  const elapsedMs = engine.elapsed(clock);
  const bestRecord = bestRecords[engine.puzzle.id] ?? null;
  const hintActive =
    engine.hintIndex !== null && engine.status === 'playing' && !paused ? engine.hintIndex : null;
  const crossSet = new Set<number>(
    hover !== null && !paused && engine.status === 'playing' ? neighborsOf(size, hover) : [],
  );
  const pulseSet = pulse ? new Set<number>(pulse.toggled) : null;

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 350;
  const short = rootSize.height > 0 && rootSize.height < 540;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(160, Math.floor(Math.min(wrapW, wrapH, wide ? 760 : 640)));
  const boardPad = compact || short ? 6 : 9;
  const boardGap = Math.max(4, Math.round(boardPx * 0.018));
  const cellPx = Math.max(18, (boardPx - boardPad * 2 - boardGap * (size - 1)) / size);
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--lo-size': size,
    '--lo-gap': `${boardGap}px`,
    '--lo-pad': `${boardPad}px`,
    '--lo-spark': `${Math.max(9, Math.min(16, Math.round(cellPx * 0.24)))}px`,
  } as CSSProperties;

  let statusText = engine.started
    ? `还亮着 ${lights} 盏灯 · 目标最优 ${engine.optimalSteps} 步`
    : `翻转十字熄灭全部灯光 · 目标最优 ${engine.optimalSteps} 步`;
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (engine.status === 'won') {
    statusText = '全部熄灭，星夜重归寂静！';
  } else if (hintActive !== null) {
    const r = rowOf(size, hintActive) + 1;
    const c = colOf(size, hintActive) + 1;
    statusText = `提示：第 ${r} 行第 ${c} 列 · 点它或按 Enter 翻转`;
  }

  const statusDotClass =
    engine.status === 'won' ? ' is-done' : hintActive !== null ? ' is-note' : '';

  const cells: ReactNode[] = Array.from({ length: total }, (_, cell) => {
    const lit = engine.board[cell] === 1;
    const row = Math.floor(cell / size);
    const col = cell % size;
    const isCursor = engine.cursor === cell;
    const isHint = hintActive === cell;
    const isCross = hover !== null && hover !== cell && crossSet.has(cell);
    const isPulsed = pulseSet !== null && pulseSet.has(cell);
    const classes = ['lo-cell', lit ? 'is-lit' : 'is-off'];
    if (isCursor) classes.push('is-cursor');
    if (isHint) classes.push('is-hint');
    if (isCross) classes.push('is-cross');
    const aria = `第 ${row + 1} 行第 ${col + 1} 列，${lit ? '亮灯' : '灭灯'}${isHint ? '，提示位置' : ''}`;
    return (
      <button
        key={cell}
        ref={(element) => {
          cellRefs.current[cell] = element;
        }}
        type="button"
        className={classes.join(' ')}
        data-testid="cell"
        data-cell={cell}
        data-row={row}
        data-col={col}
        data-lit={lit ? '1' : '0'}
        data-cursor={isCursor ? 'true' : 'false'}
        data-hint={isHint ? 'true' : 'false'}
        aria-label={aria}
        aria-pressed={lit}
        disabled={boardLocked}
        onClick={() => handleCell(cell)}
        onPointerEnter={() => handleCellHover(cell)}
        onPointerLeave={() => handleCellHover(null)}
        onFocus={() => handleCellHover(cell)}
        onBlur={() => handleCellHover(null)}
      >
        <span className="lo-cell-trace" aria-hidden="true" />
        <span
          className={`lo-orb${isPulsed ? ' is-toggle' : ''}`}
          key={isPulsed && pulse ? `p-${pulse.id}` : 's'}
          aria-hidden="true"
        >
          <span className="lo-core" />
        </span>
        {isPulsed && pulse && (
          <span className="lo-ripple" key={`r-${pulse.id}`} aria-hidden="true" />
        )}
        {isHint && (
          <span className="lo-hint-spark" aria-hidden="true">
            ✦
          </span>
        )}
      </button>
    );
  });

  const resultDef = result ? getDifficulty(result.difficulty) : null;

  return (
    <div
      ref={rootRef}
      className={`lo-root${compact ? ' is-compact' : ''}${short ? ' is-short' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="lights-out-root"
      data-difficulty={difficulty}
      data-level={meta.levelIndex}
      data-mode={meta.mode}
      data-puzzle-id={engine.puzzle.id}
      data-size={size}
      data-status={engine.status}
      data-paused={paused ? 'true' : 'false'}
      data-auto-hint={settings.autoHint ? 'true' : 'false'}
    >
      <div className={`lo-layout${wide ? ' is-wide' : ''}`}>
        <header className="lo-hud">
          <div className="lo-title-row">
            <div className="lo-title-block">
              <h1 className="lo-title">熄灯谜题</h1>
              {!compact && !wide && rootSize.width >= 420 && (
                <span className="lo-subtitle">LIGHTS OUT</span>
              )}
            </div>
            <span
              className="lo-level-tag"
              data-testid="level-tag"
              title={
                meta.mode === 'random'
                  ? `${def.label}难度 · 随机题`
                  : `${def.label}难度 · 第 ${meta.levelIndex + 1}/${LEVEL_COUNT} 关`
              }
            >
              {meta.mode === 'random' ? '随机题' : `第 ${meta.levelIndex + 1}/${LEVEL_COUNT} 关`}
            </span>
            <button
              type="button"
              className={`lo-auto-btn${settings.autoHint ? ' is-active' : ''}`}
              data-testid="auto-hint-toggle"
              aria-pressed={settings.autoHint}
              title={
                settings.autoHint
                  ? '提示自动翻灯：已开启（点击关闭，仅高亮引导）'
                  : '提示自动翻灯：已关闭（点击开启，提示时直接翻转）'
              }
              onClick={handleToggleAuto}
              disabled={paused}
            >
              自动
            </button>
            <button
              type="button"
              className="lo-shuffle-btn"
              data-testid="shuffle-btn"
              title="随机换一道有解的新题"
              onClick={handleShuffle}
              disabled={paused}
            >
              <span aria-hidden="true">⇄</span> 换题
            </button>
          </div>

          <div className="lo-difficulties" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="lo-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={`${item.label}：${item.size}×${item.size} · ${item.blurb}`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                <span className="lo-diff-label">{item.label}</span>
                <span className="lo-diff-size">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="lo-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" ms={elapsedMs} />
            <Stat
              label="步/最优"
              value={`${engine.steps}/${engine.optimalSteps}`}
              testId="steps"
              title={`已走 ${engine.steps} 步 · 目标最优 ${engine.optimalSteps} 步`}
            />
            <Stat label="亮灯" value={`${lights}/${total}`} testId="lights" />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
            <Stat
              label="最佳"
              value={bestRecord ? `${bestRecord.bestSteps}步` : '—'}
              testId="best"
              title={
                bestRecord
                  ? `本关最佳：${bestRecord.bestSteps} 步 · ${formatTime(bestRecord.bestTimeMs)}`
                  : '还没有本关通关记录'
              }
            />
          </div>
        </header>

        <main ref={wrapRef} className="lo-board-wrap">
          <div
            ref={boardRef}
            className={`lo-board${paused ? ' is-paused' : ''}${engine.status === 'won' ? ' is-won' : ''}`}
            data-testid="board"
            data-size={size}
            role="group"
            aria-label={`熄灯棋盘，${def.label} ${size}×${size}`}
            style={boardStyle}
          >
            {cells}
          </div>
        </main>

        <footer className="lo-dock">
          <p className="lo-status" data-testid="status">
            <span className={`lo-status-dot${statusDotClass}`} aria-hidden="true" />
            <span className="lo-status-text">{statusText}</span>
          </p>

          <div className="lo-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="lo-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={paused || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="lo-action"
              data-testid="hint"
              title="提示最优一步（H）"
              onClick={handleHint}
              disabled={paused || engine.status === 'won'}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="lo-action"
              data-testid="reset"
              title="重置本关（R）"
              onClick={handleReset}
              disabled={paused}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
            <button
              type="button"
              className="lo-action"
              data-testid="next-level"
              title="下一关（N）"
              onClick={handleNextLevel}
              disabled={paused}
            >
              <span aria-hidden="true">⇥</span> 下一关
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="lo-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && resultDef && (
        <div
          className="lo-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="lo-fireflies" aria-hidden="true">
            {FIREFLY_PIECES.map((piece, index) => (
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
          <div className="lo-win-card">
            <div className="lo-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="44" height="44">
                <circle
                  cx="32"
                  cy="32"
                  r="21"
                  fill="none"
                  stroke="#38bdf8"
                  strokeOpacity="0.4"
                  strokeWidth="2"
                  strokeDasharray="4 5"
                />
                <circle cx="32" cy="32" r="12" fill="#10264a" stroke="#fde047" strokeWidth="2.4" />
                <path
                  d="M25 33l5 5 10-12"
                  fill="none"
                  stroke="#fde047"
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h2 className="lo-win-title">全部熄灭！</h2>
            <p className="lo-win-sub">
              {resultDef.label}难度 · {resultDef.size}×{resultDef.size} ·{' '}
              {result.mode === 'level' ? `第 ${result.levelIndex + 1} 关` : '随机题'} · 星夜重归寂静
            </p>
            <div className="lo-win-stats">
              <div>
                <span>步数</span>
                <strong data-testid="win-steps">{result.steps}</strong>
                <em data-testid="win-optimal">最优 {result.optimal}</em>
              </div>
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
                <em>提示 {result.hintsUsed} 次</em>
              </div>
              <div>
                <span>评价</span>
                <strong className="lo-stars" data-testid="win-stars" data-stars={result.stars}>
                  {'★'.repeat(result.stars)}
                  {'☆'.repeat(3 - result.stars)}
                </strong>
                <em>
                  {result.stars === 3 ? '完美无提示' : result.stars === 2 ? '接近最优' : '顺利过关'}
                </em>
              </div>
            </div>
            <div className="lo-win-best" data-testid="win-best">
              <span>本关最佳</span>
              <span className="lo-tabular">
                {result.bestSteps} 步 · {formatTime(result.bestTimeMs)}
              </span>
            </div>
            {result.newRecord && (
              <div className="lo-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>
                  {result.newSteps && result.newTime
                    ? '刷新最少步数与最快用时'
                    : result.newSteps
                      ? '刷新最少步数'
                      : '刷新最快用时'}
                </span>
              </div>
            )}
            <div className="lo-win-actions">
              <button
                ref={nextBtnRef}
                type="button"
                className="lo-win-btn is-primary"
                data-testid="next-btn"
                onClick={handleNextLevel}
              >
                下一关
              </button>
              <button
                type="button"
                className="lo-win-btn"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                重玩本关
              </button>
              <button
                type="button"
                className="lo-text-btn"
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
