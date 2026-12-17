import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './KenKenGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  KenKenEngine,
  evaluateBest,
  formatCageLabel,
  formatTime,
  generatePuzzle,
  getDifficulty,
  sanitizeBestTimes,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  type BestTimes,
  type DifficultyId,
  type KenKenSettings,
  type Puzzle,
} from './engine';

const store = storage.game('kenken');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';

const CONFETTI_COLORS = ['#5eead4', '#fbbf24', '#7dd3fc', '#fda4af', '#a7f3d0', '#c4b5fd'];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 11) * 0.06,
  duration: 1.3 + ((index * 5) % 6) * 0.15,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 59) % 360,
}));

function nowMs(): number {
  return Date.now();
}

function randomSeed(): number {
  const mixed = (Math.floor(Math.random() * 0xffffffff) ^ (Date.now() & 0xffffffff)) >>> 0;
  return mixed;
}

/** Small in-memory LRU so restoring progress or replaying a seed never regenerates twice. */
const puzzleCache = new Map<string, Puzzle>();

function getPuzzle(difficulty: DifficultyId, seed: number): Puzzle {
  const key = `${difficulty}:${seed >>> 0}`;
  const cached = puzzleCache.get(key);
  if (cached) {
    puzzleCache.delete(key);
    puzzleCache.set(key, cached);
    return cached;
  }
  const puzzle = generatePuzzle(difficulty, seed);
  puzzleCache.set(key, puzzle);
  if (puzzleCache.size > 8) {
    const oldest = puzzleCache.keys().next().value;
    if (oldest !== undefined) puzzleCache.delete(oldest);
  }
  return puzzle;
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

function loadNotesMode(): boolean {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null)).notesMode;
}

interface InitialState {
  engine: KenKenEngine;
  difficulty: DifficultyId;
  notesMode: boolean;
}

function createInitialState(): InitialState {
  const now = nowMs();
  const notesMode = loadNotesMode();
  const saved = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  if (saved) {
    try {
      const engine = new KenKenEngine({ puzzle: getPuzzle(saved.difficulty, saved.seed) });
      engine.restore(saved, now);
      if (engine.status !== 'won') {
        engine.setNotesMode(notesMode);
        store.set(DIFFICULTY_KEY, saved.difficulty);
        return { engine, difficulty: saved.difficulty, notesMode };
      }
    } catch {
      // Corrupt or outdated progress: discard it and deal a fresh puzzle below.
    }
    store.remove(PROGRESS_KEY);
  }
  const difficulty = sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY));
  const engine = new KenKenEngine({ puzzle: getPuzzle(difficulty, randomSeed()) });
  engine.setNotesMode(notesMode);
  store.set(DIFFICULTY_KEY, difficulty);
  return { engine, difficulty, notesMode };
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
  cell: number;
  id: number;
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
    <div className="kk-stat" title={title}>
      <span className="kk-stat-label">{label}</span>
      <strong className="kk-stat-value" data-testid={testId} data-ms={ms}>
        {value}
      </strong>
    </div>
  );
}

function ensureSelection(engine: KenKenEngine): void {
  if (engine.selected !== null) return;
  for (let cell = 0; cell < engine.total; cell += 1) {
    if (engine.values[cell] === 0) {
      engine.select(cell);
      return;
    }
  }
  engine.select(0);
}

export function KenKenApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState<KenKenEngine>(initial.engine);
  const [difficulty, setDifficulty] = useState<DifficultyId>(initial.difficulty);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(() => nowMs());
  const [, setTick] = useState(0);
  const [notesMode, setNotesMode] = useState(initial.notesMode);
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shake, setShake] = useState<ShakeState | null>(null);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const seq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef(engine);
  const notesModeRef = useRef(notesMode);
  const bestRef = useRef(bestTimes);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    notesModeRef.current = notesMode;
  }, [notesMode]);

  useEffect(() => {
    bestRef.current = bestTimes;
  }, [bestTimes]);

  const bump = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  const persist = useCallback((target: KenKenEngine, now: number) => {
    if (target.status === 'won') {
      store.remove(PROGRESS_KEY);
      return;
    }
    store.set(PROGRESS_KEY, target.progress(now));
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
        persist(current, now);
      } else {
        current.resume(now);
      }
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, persist, bump]);

  const clockRunning = !paused && engine.status === 'playing';

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => {
      const now = nowMs();
      setClock(now);
      persist(engineRef.current, now);
    }, 500);
    return () => window.clearInterval(id);
  }, [clockRunning, persist]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!shake) return;
    const id = window.setTimeout(() => setShake(null), 420);
    return () => window.clearTimeout(id);
  }, [shake]);

  // Flush progress when the page is hidden or the game unmounts (refresh / switch games).
  useEffect(() => {
    const flush = () => persist(engineRef.current, nowMs());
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
  }, [persist]);

  const finishGame = useCallback((target: KenKenEngine, now: number) => {
    const timeMs = target.elapsed(now);
    const evaluation = evaluateBest(
      bestRef.current,
      target.puzzle.difficulty,
      timeMs,
      target.hintsUsed,
    );
    bestRef.current = evaluation.best;
    setBestTimes(evaluation.best);
    store.set(BEST_KEY, evaluation.best);
    store.remove(PROGRESS_KEY);
    setClock(now);
    setToast(null);
    setShake(null);
    setResult({
      difficulty: target.puzzle.difficulty,
      timeMs,
      hintsUsed: target.hintsUsed,
      bestMs: evaluation.bestMs,
      newBest: evaluation.newBest,
    });
  }, []);

  const startFresh = useCallback(
    (defId: DifficultyId) => {
      const now = nowMs();
      const previousSeed = engineRef.current.puzzle.seed;
      let seed = randomSeed();
      if (seed === previousSeed) seed = (seed + 1) >>> 0;
      const next = new KenKenEngine({ puzzle: getPuzzle(defId, seed) });
      next.setNotesMode(notesModeRef.current);
      engineRef.current = next;
      setEngine(next);
      setDifficulty(defId);
      store.set(DIFFICULTY_KEY, defId);
      setClock(now);
      setResult(null);
      setToast(null);
      setShake(null);
      persist(next, now);
      bump();
    },
    [persist, bump],
  );

  const handleCell = useCallback(
    (index: number) => {
      if (paused) return;
      const current = engineRef.current;
      if (current.status !== 'playing') return;
      if (current.selected === index) return;
      if (current.select(index)) {
        sound.play('select');
        bump();
      }
    },
    [paused, bump],
  );

  const handleKeypad = useCallback(
    (value: number) => {
      if (paused) return;
      const current = engineRef.current;
      if (current.status !== 'playing') return;
      const now = nowMs();
      ensureSelection(current);
      const outcome = current.input(value, now);
      if (outcome.kind === 'ignored') return;
      setClock(now);
      if (outcome.kind === 'note') {
        sound.play('flip');
        persist(current, now);
        bump();
        return;
      }
      persist(current, now);
      if (outcome.won) {
        sound.play('win');
        finishGame(current, now);
        bump();
        return;
      }
      if (outcome.value === 0) {
        sound.play('clear');
      } else if (outcome.conflict) {
        sound.play('error');
        seq.current += 1;
        setShake({ cell: outcome.cell, id: seq.current });
      } else if (outcome.cageCompleted) {
        sound.play('match');
      } else {
        sound.play('tick');
      }
      bump();
    },
    [paused, persist, finishGame, bump],
  );

  const handleErase = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const now = nowMs();
    const outcome = current.erase(now);
    if (outcome.kind === 'ignored') return;
    sound.play('clear');
    setClock(now);
    persist(current, now);
    bump();
  }, [paused, persist, bump]);

  const handleHint = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const now = nowMs();
    const hint = current.hint(now);
    if (!hint) {
      seq.current += 1;
      setToast({ text: '棋盘上的数字都对了，不需要提示', id: seq.current });
      return;
    }
    setClock(now);
    persist(current, now);
    if (hint.won) {
      sound.play('win');
      finishGame(current, now);
    } else {
      sound.play('powerup');
      const row = Math.floor(hint.cell / current.size);
      const col = hint.cell % current.size;
      seq.current += 1;
      setToast({ text: `提示：第 ${row + 1} 行第 ${col + 1} 列填 ${hint.value}`, id: seq.current });
    }
    bump();
  }, [paused, persist, finishGame, bump]);

  const handleUndo = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    if (!current.undo()) return;
    sound.play('click');
    const now = nowMs();
    setClock(now);
    persist(current, now);
    bump();
  }, [paused, persist, bump]);

  const handleReset = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    current.reset();
    sound.play('click');
    setResult(null);
    setToast(null);
    setShake(null);
    const now = nowMs();
    setClock(now);
    persist(current, now);
    bump();
  }, [paused, persist, bump]);

  const handleNewPuzzle = useCallback(() => {
    if (paused) return;
    sound.play('select');
    setResult(null);
    setToast(null);
    setShake(null);
    startFresh(engineRef.current.puzzle.difficulty);
  }, [paused, startFresh]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === engineRef.current.puzzle.difficulty) return;
      sound.play('click');
      startFresh(id);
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
    setShake(null);
    const now = nowMs();
    setClock(now);
    persist(current, now);
    bump();
  }, [paused, persist, bump]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
  }, []);

  const handleToggleNotes = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    const next = !current.notesMode;
    current.setNotesMode(next);
    notesModeRef.current = next;
    setNotesMode(next);
    const settings: KenKenSettings = { notesMode: next };
    store.set(SETTINGS_KEY, settings);
    sound.play('flip');
    bump();
  }, [paused, bump]);

  // Keyboard: arrows move, digits fill, Backspace/Delete erase, N notes, H hint, Z undo, R reset.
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
      switch (key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          event.preventDefault();
          const dRow = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
          const dCol = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
          if (current.moveSelection(dRow, dCol)) {
            sound.play('move');
            bump();
          }
          return;
        }
        case 'Backspace':
        case 'Delete':
          event.preventDefault();
          handleErase();
          return;
        case 'Escape':
          if (current.select(null)) {
            sound.play('click');
            bump();
          }
          return;
        default:
          break;
      }
      if (/^[1-9]$/.test(key)) {
        const value = Number(key);
        if (value >= 1 && value <= current.size) {
          event.preventDefault();
          handleKeypad(value);
        }
        return;
      }
      switch (key.toLowerCase()) {
        case 'n':
          event.preventDefault();
          handleToggleNotes();
          break;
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
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    paused,
    handleKeypad,
    handleErase,
    handleUndo,
    handleHint,
    handleReset,
    handleToggleNotes,
    bump,
  ]);

  // ---- derived view state ---------------------------------------------------

  const size = engine.size;
  const total = engine.total;
  const def = getDifficulty(difficulty);
  const boardLocked = paused || engine.status === 'won';
  const conflicts = engine.conflicts();
  const cageStates = engine.cageStates();
  const values = engine.values;
  const notes = engine.notes;
  const selected = engine.selected;
  const filled = engine.filledCount();
  const conflictCount = conflicts.reduce((count, flag) => (flag ? count + 1 : count), 0);
  const satisfiedCount = cageStates.reduce(
    (count, state) => (state.satisfied ? count + 1 : count),
    0,
  );
  const elapsedMs = engine.elapsed(clock);
  const bestRecord = bestTimes[difficulty] ?? null;
  const bestText = bestRecord ? formatTime(bestRecord.timeMs) : '—';
  const bestTitle = bestRecord
    ? `最佳：${formatTime(bestRecord.timeMs)}（${bestRecord.hints} 次提示）`
    : '还没有完成记录';
  const highlightValue = selected !== null ? (values[selected] ?? 0) : 0;
  const numbers = Array.from({ length: size }, (_, index) => index + 1);
  const labelCells = engine.puzzle.cages.map((cage) => {
    let min = cage.cells[0] ?? 0;
    for (const cell of cage.cells) if (cell < min) min = cell;
    return min;
  });

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 340;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(120, Math.floor(Math.min(wrapW, wrapH, wide ? 720 : 620)));
  const cellPx = boardPx / size;
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--kk-size': size,
    '--kk-notes-cols': size === 4 ? 2 : 3,
    '--kk-cell': `${cellPx}px`,
    '--kk-cage-font': `${Math.max(8, Math.min(12, Math.round(cellPx * 0.21)))}px`,
    '--kk-value-font': `${Math.max(15, Math.min(36, Math.round(cellPx * 0.5)))}px`,
    '--kk-note-font': `${Math.max(7, Math.min(11, Math.round(cellPx * 0.19)))}px`,
  } as CSSProperties;

  let statusText = notesMode
    ? '笔记模式 · 点选格子后按数字记录候选'
    : '点选格子，再用下方数字键填入';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (engine.status === 'won') {
    statusText = '全部行、列与笼子都满足，挑战完成！';
  } else if (conflictCount > 0) {
    statusText = `有 ${conflictCount} 格重复冲突 · 检查红色格子`;
  } else if (selected !== null) {
    const selRow = Math.floor(selected / size) + 1;
    const selCol = (selected % size) + 1;
    const selCage = engine.cageOf[selected] ?? 0;
    const selLabel = formatCageLabel(engine.puzzle.cages[selCage]!);
    const selState = cageStates[selCage]!;
    statusText = `${notesMode ? '笔记模式 · ' : ''}第${selRow}行第${selCol}列 · 笼 ${selLabel}${
      selState.satisfied ? ' ✓' : ''
    } · 已填 ${filled}/${total}`;
  } else if (satisfiedCount > 0) {
    statusText = `笼子已满足 ${satisfiedCount}/${engine.cageCount} · 已填 ${filled}/${total}${
      notesMode ? ' · 笔记模式' : ''
    }`;
  }

  const statusDotClass =
    engine.status === 'won'
      ? ' is-done'
      : !paused && conflictCount > 0
        ? ' is-warn'
        : !paused && notesMode
          ? ' is-note'
          : '';

  return (
    <div
      ref={rootRef}
      className={`kk-root${compact ? ' is-compact' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="kenken-root"
      data-difficulty={difficulty}
      data-paused={paused ? 'true' : 'false'}
      data-notes-mode={notesMode ? 'true' : 'false'}
      data-status={engine.status}
    >
      <div className={`kk-layout${wide ? ' is-wide' : ''}`}>
        <header className="kk-hud">
          <div className="kk-title-row">
            <div className="kk-title-block">
              <h1 className="kk-title">聪明格</h1>
              {!compact && <span className="kk-subtitle">KENKEN</span>}
            </div>
            <button
              type="button"
              className="kk-new-btn"
              data-testid="new-puzzle"
              title="换一题"
              onClick={handleNewPuzzle}
              disabled={paused}
            >
              <span aria-hidden="true">＋</span> 换一题
            </button>
          </div>

          <div className="kk-difficulties" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kk-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={`${item.label}：${item.size}×${item.size} 网格${
                  item.id === 'hard' ? '，三格笼为主' : '，两格笼为主'
                }`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                <span className="kk-diff-label">{item.label}</span>
                <span className="kk-diff-size">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="kk-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" ms={elapsedMs} />
            <Stat label="最佳" value={bestText} testId="best-time" title={bestTitle} />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
            <Stat label="已填" value={`${filled}/${total}`} testId="filled" />
          </div>
        </header>

        <main ref={wrapRef} className="kk-board-wrap">
          <div
            className={`kk-board${paused ? ' is-paused' : ''}`}
            data-testid="board"
            data-size={size}
            role="group"
            aria-label={`聪明格棋盘，${def.label} ${size}×${size}`}
            style={boardStyle}
          >
            {Array.from({ length: total }, (_, index) => {
              const row = Math.floor(index / size);
              const col = index % size;
              const cageIndex = engine.cageOf[index] ?? 0;
              const cage = engine.puzzle.cages[cageIndex]!;
              const value = values[index] ?? 0;
              const noteMask = notes[index] ?? 0;
              const isSelected = selected === index;
              const conflict = conflicts[index] === true;
              const cageState = cageStates[cageIndex]!;
              const isLabelCell = labelCells[cageIndex] === index;
              const label = isLabelCell ? formatCageLabel(cage) : '';
              const classes = ['kk-cell', `kk-tint-${cageIndex % 4}`];
              if (row === 0 || engine.cageOf[index - size] !== cageIndex) classes.push('kk-bt');
              if (col === 0 || engine.cageOf[index - 1] !== cageIndex) classes.push('kk-bl');
              if (col === size - 1) classes.push('kk-br');
              if (row === size - 1) classes.push('kk-bb');
              if (cageState.complete && cageState.satisfied) classes.push('is-cage-ok');
              if (cageState.complete && !cageState.satisfied) classes.push('is-cage-bad');
              if (value !== 0 && value === highlightValue && !isSelected) classes.push('is-same');
              if (conflict) classes.push('is-conflict');
              if (isSelected) classes.push('is-selected');
              if (value !== 0) classes.push('is-filled');
              if (shake && shake.cell === index) classes.push('is-shaking');

              const ariaParts = [`第 ${row + 1} 行第 ${col + 1} 列`];
              if (isLabelCell) ariaParts.push(`笼子 ${formatCageLabel(cage)}`);
              ariaParts.push(value !== 0 ? `数字 ${value}` : '空格');
              if (isSelected) ariaParts.push('已选中');
              if (conflict) ariaParts.push('有重复冲突');

              return (
                <button
                  key={`${index}-${shake && shake.cell === index ? shake.id : 0}`}
                  type="button"
                  className={classes.join(' ')}
                  data-testid="cell"
                  data-cell={index}
                  data-row={row}
                  data-col={col}
                  data-cage={cageIndex}
                  data-value={value}
                  data-notes={noteMask}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-conflict={conflict ? 'true' : 'false'}
                  data-cage-state={
                    cageState.complete ? (cageState.satisfied ? 'ok' : 'bad') : 'open'
                  }
                  aria-label={ariaParts.join('，')}
                  aria-pressed={isSelected}
                  disabled={boardLocked}
                  onClick={() => handleCell(index)}
                >
                  {isLabelCell && (
                    <span className="kk-cage-label" data-testid="cage-label">
                      {label}
                    </span>
                  )}
                  {value !== 0 ? (
                    <span className="kk-value">{value}</span>
                  ) : noteMask !== 0 ? (
                    <span className="kk-notes" aria-hidden="true">
                      {numbers.map((digit) => {
                        const on = (noteMask & (1 << (digit - 1))) !== 0;
                        return (
                          <span
                            key={digit}
                            className={`kk-note${on ? ' is-on' : ''}${
                              highlightValue === digit ? ' is-match' : ''
                            }`}
                          >
                            {on ? digit : ''}
                          </span>
                        );
                      })}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </main>

        <footer className="kk-dock">
          <p className="kk-status" data-testid="status">
            <span className={`kk-status-dot${statusDotClass}`} aria-hidden="true" />
            <span className="kk-status-text">{statusText}</span>
          </p>

          <div className="kk-keypad" role="group" aria-label="数字键">
            {numbers.map((digit) => (
              <button
                key={digit}
                type="button"
                className="kk-key"
                data-testid={`key-${digit}`}
                aria-label={notesMode ? `记录候选 ${digit}` : `填入 ${digit}`}
                onClick={() => handleKeypad(digit)}
                disabled={boardLocked}
              >
                {digit}
              </button>
            ))}
          </div>

          <div className="kk-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="kk-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={boardLocked || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="kk-action"
              data-testid="erase"
              title="擦除（Backspace / Delete）"
              onClick={handleErase}
              disabled={boardLocked || selected === null}
            >
              <span aria-hidden="true">⌫</span> 擦除
            </button>
            <button
              type="button"
              className={`kk-action${notesMode ? ' is-active' : ''}`}
              data-testid="notes-toggle"
              title="笔记模式（N）"
              aria-pressed={notesMode}
              onClick={handleToggleNotes}
              disabled={paused}
            >
              <span aria-hidden="true">✎</span> 笔记
            </button>
            <button
              type="button"
              className="kk-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="kk-action"
              data-testid="reset"
              title="重置本关（R）"
              onClick={handleReset}
              disabled={paused}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="kk-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && (
        <div
          className="kk-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="kk-confetti" aria-hidden="true">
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
          <div className="kk-win-card">
            <div className="kk-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="42" height="42">
                <rect
                  x="7"
                  y="7"
                  width="50"
                  height="50"
                  rx="14"
                  fill="none"
                  stroke="#2dd4bf"
                  strokeWidth="3"
                />
                <path
                  d="M19 33l9 9 17-20"
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h2 className="kk-win-title">聪明格破解！</h2>
            <p className="kk-win-sub">
              {getDifficulty(result.difficulty).label}难度 · {size}×{size} · {total} 格全部满足
            </p>
            <div className="kk-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="kk-win-best" data-testid="win-best">
              <span>该难度最佳</span>
              <span className="kk-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="kk-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了{getDifficulty(result.difficulty).label}难度最快用时</span>
              </div>
            )}
            <div className="kk-win-actions">
              <button
                type="button"
                className="kk-win-btn is-primary"
                data-testid="next-btn"
                onClick={handleNewPuzzle}
              >
                下一题
              </button>
              <button
                type="button"
                className="kk-win-btn"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                重玩本题
              </button>
              <button
                type="button"
                className="kk-text-btn"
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
