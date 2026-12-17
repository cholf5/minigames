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
import type { PauseController } from './KakuroGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  KakuroEngine,
  evaluateBest,
  formatTime,
  getDifficulty,
  sanitizeBestTimes,
  sanitizeCursor,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  type BestTimes,
  type DifficultyId,
  type PuzzleCursor,
  type Segment,
  type SegmentStatus,
  type KakuroSettings,
} from './engine';
import { PUZZLE_COUNTS, findPuzzle, getPuzzleAt } from './puzzles';

const store = storage.game('kakuro');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';
const CURSOR_KEY = 'cursor';

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const CONFETTI_COLORS = ['#5fe0c0', '#f5c56b', '#9be8d4', '#fde68a', '#fca5a5', '#c4b5fd'];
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

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

function loadCursor(): PuzzleCursor {
  return sanitizeCursor(store.get<unknown>(CURSOR_KEY, null), PUZZLE_COUNTS);
}

function saveCursor(difficulty: DifficultyId, index: number): void {
  const cursor = loadCursor();
  cursor[difficulty] = index;
  store.set(CURSOR_KEY, cursor);
}

function persistEngine(target: KakuroEngine, now: number): void {
  if (target.status === 'won') {
    store.remove(PROGRESS_KEY);
    return;
  }
  store.set(PROGRESS_KEY, target.progress(now));
}

interface InitialState {
  engine: KakuroEngine;
  difficulty: DifficultyId;
  notesMode: boolean;
}

function createInitialState(): InitialState {
  const now = nowMs();
  const notesMode = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null)).notesMode;
  const saved = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  if (saved) {
    const found = findPuzzle(saved.difficulty, saved.puzzleId);
    if (found) {
      try {
        const engine = new KakuroEngine({ puzzle: found.puzzle });
        engine.restore(saved, now);
        if (engine.status !== 'won') {
          engine.setNotesMode(notesMode);
          store.set(DIFFICULTY_KEY, saved.difficulty);
          saveCursor(saved.difficulty, found.index);
          return { engine, difficulty: saved.difficulty, notesMode };
        }
      } catch {
        // Corrupt or outdated progress: discard it and deal a fresh puzzle below.
      }
    }
  }
  // Drop unusable progress (corrupt, unknown puzzle, or already solved) before dealing fresh.
  store.remove(PROGRESS_KEY);
  const difficulty = sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY));
  const cursor = loadCursor();
  const index = cursor[difficulty] ?? 0;
  const engine = new KakuroEngine({ puzzle: getPuzzleAt(difficulty, index) });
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
    <div className="kak-stat" title={title}>
      <span className="kak-stat-label">{label}</span>
      <strong className="kak-stat-value" data-testid={testId} data-ms={ms}>
        {value}
      </strong>
    </div>
  );
}

function countSegmentStates(statuses: readonly SegmentStatus[]): {
  satisfied: number;
  violated: number;
  total: number;
} {
  let satisfied = 0;
  let violated = 0;
  for (const status of statuses) {
    if (status.satisfied) satisfied += 1;
    if (status.violated) violated += 1;
  }
  return { satisfied, violated, total: statuses.length };
}

function segmentStateWord(info: { status: SegmentStatus } | undefined): string {
  if (!info) return 'none';
  if (info.status.satisfied) return 'ok';
  if (info.status.violated) return 'bad';
  return 'open';
}

function ensureSelection(engine: KakuroEngine): void {
  if (engine.selected !== null) return;
  const first = engine.whiteCells[0];
  if (first !== undefined) engine.select(first);
}

interface ClueInfo {
  segment: Segment;
  status: SegmentStatus;
}

export function KakuroApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState<KakuroEngine>(initial.engine);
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
  const wrapRef = useRef<HTMLElement>(null);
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
        persistEngine(current, now);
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
      persistEngine(engineRef.current, now);
    }, 500);
    return () => window.clearInterval(id);
  }, [clockRunning]);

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
    const flush = () => persistEngine(engineRef.current, nowMs());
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

  const finishGame = useCallback((target: KakuroEngine, now: number) => {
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
    (defId: DifficultyId, index: number) => {
      const now = nowMs();
      const poolSize = PUZZLE_COUNTS[defId];
      const safeIndex = ((index % poolSize) + poolSize) % poolSize;
      const next = new KakuroEngine({ puzzle: getPuzzleAt(defId, safeIndex) });
      next.setNotesMode(notesModeRef.current);
      engineRef.current = next;
      setEngine(next);
      setDifficulty(defId);
      store.set(DIFFICULTY_KEY, defId);
      saveCursor(defId, safeIndex);
      setClock(now);
      setResult(null);
      setToast(null);
      setShake(null);
      persistEngine(next, now);
      bump();
    },
    [bump],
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
      const before = countSegmentStates(current.segmentStatus());
      const outcome = current.input(value, now);
      if (outcome.kind === 'ignored') return;
      setClock(now);
      if (outcome.kind === 'note') {
        sound.play('flip');
        persistEngine(current, now);
        bump();
        return;
      }
      const after = countSegmentStates(current.segmentStatus());
      persistEngine(current, now);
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
      } else if (after.violated > before.violated) {
        sound.play('error');
        seq.current += 1;
        setToast({ text: '段和超出或无法达到线索 · 检查红色线索', id: seq.current });
      } else if (after.satisfied > before.satisfied) {
        sound.play('match');
      } else {
        sound.play('tick');
      }
      bump();
    },
    [paused, finishGame, bump],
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
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

  const handleHint = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const now = nowMs();
    const hint = current.hint(now);
    if (!hint) {
      seq.current += 1;
      setToast({ text: '盘面上的数字都对了，不需要提示', id: seq.current });
      return;
    }
    setClock(now);
    persistEngine(current, now);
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
  }, [paused, finishGame, bump]);

  const handleUndo = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    if (!current.undo()) return;
    sound.play('click');
    const now = nowMs();
    setClock(now);
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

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
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

  const handleNewPuzzle = useCallback(() => {
    if (paused) return;
    sound.play('select');
    const currentDifficulty = engineRef.current.puzzle.difficulty;
    const currentIndex = findPuzzle(currentDifficulty, engineRef.current.puzzle.id)?.index ?? 0;
    const nextIndex = (currentIndex + 1) % PUZZLE_COUNTS[currentDifficulty];
    startFresh(currentDifficulty, nextIndex);
  }, [paused, startFresh]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === engineRef.current.puzzle.difficulty) return;
      sound.play('click');
      const cursor = loadCursor();
      startFresh(id, cursor[id] ?? 0);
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
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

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
    const settings: KakuroSettings = { notesMode: next };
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
        event.preventDefault();
        handleKeypad(Number(key));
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
  const def = getDifficulty(difficulty);
  const boardLocked = paused || engine.status === 'won';
  const conflicts = engine.conflicts();
  const statuses = engine.segmentStatus();
  const values = engine.values;
  const notes = engine.notes;
  const selected = engine.selected;
  const filled = engine.filledCount();
  const whiteTotal = engine.whiteTotal;
  const conflictCount = conflicts.reduce((count, flag) => (flag ? count + 1 : count), 0);
  const segmentStats = countSegmentStates(statuses);
  const elapsedMs = engine.elapsed(clock);
  const bestRecord = bestTimes[difficulty] ?? null;
  const bestText = bestRecord ? formatTime(bestRecord.timeMs) : '—';
  const bestTitle = bestRecord
    ? `最佳：${formatTime(bestRecord.timeMs)}（${bestRecord.hints} 次提示）`
    : '还没有完成记录';
  const highlightValue = selected !== null ? (values[selected] ?? 0) : 0;
  const selectedSegs: readonly number[] =
    selected !== null ? (engine.cellSegments[selected] ?? []) : [];
  const puzzleIndex = (findPuzzle(difficulty, engine.puzzle.id)?.index ?? 0) + 1;
  const poolSize = PUZZLE_COUNTS[difficulty];

  const acrossClue = new Map<number, ClueInfo>();
  const downClue = new Map<number, ClueInfo>();
  engine.segments.forEach((segment, index) => {
    const status = statuses[index];
    if (!status) return;
    const info: ClueInfo = { segment, status };
    if (segment.direction === 'across') acrossClue.set(segment.clueCell, info);
    else downClue.set(segment.clueCell, info);
  });

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 350;
  const short = rootSize.height > 0 && rootSize.height < 540;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(160, Math.floor(Math.min(wrapW, wrapH, wide ? 720 : 640)));
  const cellPx = Math.max(20, (boardPx - 10) / size);
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--kak-size': size,
    '--kak-cell': `${cellPx}px`,
    '--kak-value-font': `${Math.max(15, Math.min(46, Math.round(cellPx * 0.52)))}px`,
    '--kak-note-font': `${Math.max(6, Math.min(13, Math.round(cellPx * 0.205)))}px`,
    '--kak-clue-font': `${Math.max(9, Math.min(22, Math.round(cellPx * 0.31)))}px`,
  } as CSSProperties;

  let statusText = notesMode
    ? '笔记模式 · 点选白格后按数字记录候选'
    : '点选白格，再用下方数字键填入 1–9';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (engine.status === 'won') {
    statusText = '横向与纵向的段和全部满足，挑战完成！';
  } else if (conflictCount > 0) {
    statusText = `有 ${conflictCount} 格重复冲突 · 检查红色格子`;
  } else if (selected !== null) {
    const row = Math.floor(selected / size) + 1;
    const col = (selected % size) + 1;
    const parts: string[] = [];
    for (const segId of selectedSegs) {
      const status = statuses[segId];
      const segment = engine.segments[segId];
      if (!status || !segment) continue;
      parts.push(`${segment.direction === 'across' ? '横' : '竖'} ${status.sum}/${status.clue}`);
    }
    statusText = `${notesMode ? '笔记 · ' : ''}第${row}行第${col}列${parts.length ? ` · ${parts.join(' · ')}` : ''} · 已填 ${filled}/${whiteTotal}`;
  } else if (filled > 0 || segmentStats.satisfied > 0) {
    statusText = `线索已满足 ${segmentStats.satisfied}/${segmentStats.total} · 已填 ${filled}/${whiteTotal}${
      notesMode ? ' · 笔记模式' : ''
    }`;
  }

  const statusDotClass =
    engine.status === 'won'
      ? ' is-done'
      : !paused && (conflictCount > 0 || segmentStats.violated > 0)
        ? ' is-warn'
        : !paused && notesMode
          ? ' is-note'
          : '';

  const renderClue = (index: number, row: number, col: number): ReactNode => {
    const acrossInfo = acrossClue.get(index);
    const downInfo = downClue.get(index);
    const acrossValue = acrossInfo?.segment.clue ?? 0;
    const downValue = downInfo?.segment.clue ?? 0;
    const stateAcross = acrossValue > 0 ? segmentStateWord(acrossInfo) : 'none';
    const stateDown = downValue > 0 ? segmentStateWord(downInfo) : 'none';
    const relatedAcross =
      selected !== null && acrossInfo !== undefined && acrossInfo.segment.cells.includes(selected);
    const relatedDown =
      selected !== null && downInfo !== undefined && downInfo.segment.cells.includes(selected);
    const related = relatedAcross || relatedDown;
    const classes = ['kak-clue'];
    if (acrossValue === 0 && downValue === 0) classes.push('is-blank');
    if (related) classes.push('is-related');
    if (stateAcross === 'ok' || stateDown === 'ok') classes.push('has-ok');
    if (stateAcross === 'bad' || stateDown === 'bad') classes.push('has-bad');

    const numberClass = (base: string, state: string, rel: boolean): string =>
      `kak-clue-num ${base}${rel ? ' is-related' : ''}${state === 'ok' ? ' is-ok' : state === 'bad' ? ' is-bad' : ''}`;

    let label: string | undefined;
    if (acrossValue > 0 || downValue > 0) {
      const bits = [`第 ${row + 1} 行第 ${col + 1} 列线索格`];
      if (acrossValue > 0) bits.push(`横向和 ${acrossValue}`);
      if (downValue > 0) bits.push(`纵向和 ${downValue}`);
      label = bits.join('，');
    }

    return (
      <div
        key={`clue-${index}`}
        className={classes.join(' ')}
        data-testid="clue"
        data-cell={index}
        data-row={row}
        data-col={col}
        data-across={acrossValue}
        data-down={downValue}
        data-across-state={stateAcross}
        data-down-state={stateDown}
        data-related={related ? 'true' : 'false'}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      >
        <svg
          className="kak-clue-line"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line x1="0" y1="0" x2="100" y2="100" vectorEffect="non-scaling-stroke" />
        </svg>
        {acrossValue > 0 && (
          <span className={numberClass('kak-clue-across', stateAcross, relatedAcross)}>
            {acrossValue}
          </span>
        )}
        {downValue > 0 && (
          <span className={numberClass('kak-clue-down', stateDown, relatedDown)}>{downValue}</span>
        )}
      </div>
    );
  };

  const renderCell = (index: number, row: number, col: number): ReactNode => {
    const value = values[index] ?? 0;
    const noteMask = notes[index] ?? 0;
    const isSelected = selected === index;
    const conflict = conflicts[index] === true;
    const cellSegs = engine.cellSegments[index] ?? [];
    const isPeer =
      !isSelected && selectedSegs.length > 0 && cellSegs.some((id) => selectedSegs.includes(id));
    const isSame = value !== 0 && value === highlightValue && !isSelected;
    const classes = ['kak-cell'];
    if (isPeer) classes.push('is-peer');
    if (isSame) classes.push('is-same');
    if (conflict) classes.push('is-conflict');
    if (isSelected) classes.push('is-selected');
    if (value !== 0) classes.push('is-filled');
    const shakeId = shake !== null && shake.cell === index ? shake.id : 0;
    const shaking = shakeId !== 0;
    if (shaking) classes.push('is-shaking');

    const ariaParts = [`第 ${row + 1} 行第 ${col + 1} 列`];
    ariaParts.push(value !== 0 ? `数字 ${value}` : '空格');
    if (value === 0 && noteMask !== 0) {
      const candidates = DIGITS.filter((digit) => (noteMask & (1 << (digit - 1))) !== 0);
      ariaParts.push(`候选 ${candidates.join('、')}`);
    }
    if (isSelected) ariaParts.push('已选中');
    if (conflict) ariaParts.push('有重复冲突');

    return (
      <button
        key={`cell-${index}-${shakeId}`}
        type="button"
        className={classes.join(' ')}
        data-testid="cell"
        data-cell={index}
        data-row={row}
        data-col={col}
        data-value={value}
        data-notes={noteMask}
        data-selected={isSelected ? 'true' : 'false'}
        data-conflict={conflict ? 'true' : 'false'}
        aria-label={ariaParts.join('，')}
        aria-pressed={isSelected}
        disabled={boardLocked}
        onClick={() => handleCell(index)}
      >
        {value !== 0 ? (
          <span className="kak-value">{value}</span>
        ) : noteMask !== 0 ? (
          <span className="kak-notes" aria-hidden="true">
            {DIGITS.map((digit) => {
              const on = (noteMask & (1 << (digit - 1))) !== 0;
              return (
                <span
                  key={digit}
                  className={`kak-note${on ? ' is-on' : ''}${highlightValue === digit ? ' is-match' : ''}`}
                >
                  {on ? digit : ''}
                </span>
              );
            })}
          </span>
        ) : null}
      </button>
    );
  };

  const boardItems: ReactNode[] = [];
  for (let index = 0; index < size * size; index += 1) {
    const row = Math.floor(index / size);
    const col = index % size;
    if (engine.isWhite(index)) boardItems.push(renderCell(index, row, col));
    else boardItems.push(renderClue(index, row, col));
  }

  const resultDef = result ? getDifficulty(result.difficulty) : null;

  return (
    <div
      ref={rootRef}
      className={`kak-root${compact ? ' is-compact' : ''}${short ? ' is-short' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="kakuro-root"
      data-difficulty={difficulty}
      data-puzzle-id={engine.puzzle.id}
      data-paused={paused ? 'true' : 'false'}
      data-notes-mode={notesMode ? 'true' : 'false'}
      data-status={engine.status}
    >
      <div className={`kak-layout${wide ? ' is-wide' : ''}`}>
        <header className="kak-hud">
          <div className="kak-title-row">
            <div className="kak-title-block">
              <h1 className="kak-title">数和</h1>
              {!compact && !wide && <span className="kak-subtitle">KAKURO</span>}
            </div>
            <span
              className="kak-puzzle-tag"
              data-testid="puzzle-index"
              title={`${def.label}难度 · 第 ${puzzleIndex}/${poolSize} 题`}
            >
              第 {puzzleIndex}/{poolSize} 题
            </span>
            <button
              type="button"
              className="kak-new-btn"
              data-testid="new-puzzle"
              title="换一题"
              onClick={handleNewPuzzle}
              disabled={paused}
            >
              <span aria-hidden="true">＋</span> 换一题
            </button>
          </div>

          <div className="kak-difficulties" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kak-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={`${item.label}：${item.size}×${item.size} 盘面 · ${item.blurb}`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                <span className="kak-diff-label">{item.label}</span>
                <span className="kak-diff-size">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="kak-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" ms={elapsedMs} />
            <Stat label="最佳" value={bestText} testId="best-time" title={bestTitle} />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
            <Stat label="已填" value={`${filled}/${whiteTotal}`} testId="filled" />
          </div>
        </header>

        <main ref={wrapRef} className="kak-board-wrap">
          <div
            className={`kak-board${paused ? ' is-paused' : ''}`}
            data-testid="board"
            data-size={size}
            role="group"
            aria-label={`数和棋盘，${def.label} ${size}×${size}`}
            style={boardStyle}
          >
            {boardItems}
            {paused && (
              <div className="kak-board-veil" data-testid="board-veil" aria-hidden="true">
                <span>已暂停</span>
              </div>
            )}
          </div>
        </main>

        <footer className="kak-dock">
          <p className="kak-status" data-testid="status">
            <span className={`kak-status-dot${statusDotClass}`} aria-hidden="true" />
            <span className="kak-status-text">{statusText}</span>
          </p>

          <div className="kak-keypad" role="group" aria-label="数字键">
            {DIGITS.map((digit) => (
              <button
                key={digit}
                type="button"
                className="kak-key"
                data-testid={`key-${digit}`}
                aria-label={notesMode ? `记录候选 ${digit}` : `填入 ${digit}`}
                onClick={() => handleKeypad(digit)}
                disabled={boardLocked}
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              className="kak-key is-erase"
              data-testid="key-erase"
              aria-label="擦除"
              title="擦除（Backspace / Delete）"
              onClick={handleErase}
              disabled={boardLocked || selected === null}
            >
              <span aria-hidden="true">⌫</span>
            </button>
          </div>

          <div className="kak-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="kak-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={boardLocked || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className={`kak-action${notesMode ? ' is-active' : ''}`}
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
              className="kak-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="kak-action"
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
        <div className="kak-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && (
        <div
          className="kak-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="kak-confetti" aria-hidden="true">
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
          <div className="kak-win-card">
            <div className="kak-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="42" height="42">
                <rect
                  x="9"
                  y="9"
                  width="46"
                  height="46"
                  rx="9"
                  fill="#102024"
                  stroke="#f5c56b"
                  strokeOpacity="0.55"
                  strokeWidth="2"
                />
                <line
                  x1="9"
                  y1="9"
                  x2="55"
                  y2="55"
                  stroke="#f5c56b"
                  strokeOpacity="0.5"
                  strokeWidth="2"
                />
                <text
                  x="44"
                  y="27"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="800"
                  fill="#f8d48a"
                  fontFamily="system-ui, sans-serif"
                >
                  9
                </text>
                <text
                  x="20"
                  y="50"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="800"
                  fill="#8fead2"
                  fontFamily="system-ui, sans-serif"
                >
                  7
                </text>
                <path
                  d="M18 24l7 7 14-15"
                  fill="none"
                  stroke="#5fe0c0"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h2 className="kak-win-title">数和完成！</h2>
            <p className="kak-win-sub">
              {resultDef?.label}难度 · {resultDef?.size}×{resultDef?.size} ·
              横向与纵向的段和全部满足
            </p>
            <div className="kak-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="kak-win-best" data-testid="win-best">
              <span>该难度最佳</span>
              <span className="kak-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="kak-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了{resultDef?.label}难度最快用时</span>
              </div>
            )}
            <div className="kak-win-actions">
              <button
                type="button"
                className="kak-win-btn is-primary"
                data-testid="next-btn"
                onClick={handleNewPuzzle}
              >
                下一题
              </button>
              <button
                type="button"
                className="kak-win-btn"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                重玩本题
              </button>
              <button
                type="button"
                className="kak-text-btn"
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
