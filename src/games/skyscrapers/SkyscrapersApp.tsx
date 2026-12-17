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
import type { PauseController } from './SkyscrapersGame';
import {
  CLUE_SIDES,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  SkyscrapersEngine,
  evaluateBest,
  formatTime,
  getDifficulty,
  sanitizeBestTimes,
  sanitizeCursor,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  type BestTimes,
  type ClueSide,
  type ClueSlotStatus,
  type ClueStatus,
  type DifficultyId,
  type PuzzleCursor,
  type SkyscrapersSettings,
} from './engine';
import { PUZZLE_COUNTS, findPuzzle, getPuzzleAt } from './puzzles';

const store = storage.game('skyscrapers');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';
const CURSOR_KEY = 'cursor';

const CONFETTI_COLORS = ['#38bdf8', '#fbbf24', '#7dd3fc', '#a7f3d0', '#fda4af', '#c4b5fd'];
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

function persistEngine(target: SkyscrapersEngine, now: number): void {
  if (target.status === 'won') {
    store.remove(PROGRESS_KEY);
    return;
  }
  store.set(PROGRESS_KEY, target.progress(now));
}

interface InitialState {
  engine: SkyscrapersEngine;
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
        const engine = new SkyscrapersEngine({ puzzle: found.puzzle });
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
  const engine = new SkyscrapersEngine({ puzzle: getPuzzleAt(difficulty, index) });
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
    <div className="sky-stat" title={title}>
      <span className="sky-stat-label">{label}</span>
      <strong className="sky-stat-value" data-testid={testId} data-ms={ms}>
        {value}
      </strong>
    </div>
  );
}

function countClueStates(status: ClueStatus): {
  satisfied: number;
  violated: number;
  total: number;
} {
  let satisfied = 0;
  let violated = 0;
  let total = 0;
  for (const side of CLUE_SIDES) {
    for (const slot of status[side]) {
      if (slot.clue <= 0) continue;
      total += 1;
      if (slot.satisfied) satisfied += 1;
      if (slot.violated) violated += 1;
    }
  }
  return { satisfied, violated, total };
}

function ensureSelection(engine: SkyscrapersEngine): void {
  if (engine.selected !== null) return;
  for (let cell = 0; cell < engine.total; cell += 1) {
    if (engine.values[cell] === 0) {
      engine.select(cell);
      return;
    }
  }
  engine.select(0);
}

const VIEW_NAMES: Record<ClueSide, string> = {
  top: '上方',
  bottom: '下方',
  left: '左侧',
  right: '右侧',
};

export function SkyscrapersApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState<SkyscrapersEngine>(initial.engine);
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

  const finishGame = useCallback((target: SkyscrapersEngine, now: number) => {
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
      const next = new SkyscrapersEngine({ puzzle: getPuzzleAt(defId, safeIndex) });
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
      const before = countClueStates(current.clueStatus());
      const outcome = current.input(value, now);
      if (outcome.kind === 'ignored') return;
      setClock(now);
      if (outcome.kind === 'note') {
        sound.play('flip');
        persistEngine(current, now);
        bump();
        return;
      }
      const after = countClueStates(current.clueStatus());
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
        setToast({ text: '视野线索不符 · 检查变红的方向', id: seq.current });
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
      setToast({ text: '棋盘上的数字都对了，不需要提示', id: seq.current });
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
    const settings: SkyscrapersSettings = { notesMode: next };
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
  const clueState = engine.clueStatus();
  const values = engine.values;
  const notes = engine.notes;
  const selected = engine.selected;
  const filled = engine.filledCount();
  const conflictCount = conflicts.reduce((count, flag) => (flag ? count + 1 : count), 0);
  const clueStats = countClueStates(clueState);
  const elapsedMs = engine.elapsed(clock);
  const bestRecord = bestTimes[difficulty] ?? null;
  const bestText = bestRecord ? formatTime(bestRecord.timeMs) : '—';
  const bestTitle = bestRecord
    ? `最佳：${formatTime(bestRecord.timeMs)}（${bestRecord.hints} 次提示）`
    : '还没有完成记录';
  const highlightValue = selected !== null ? (values[selected] ?? 0) : 0;
  const numbers = Array.from({ length: size }, (_, index) => index + 1);
  const selectedRow = selected !== null ? Math.floor(selected / size) : -1;
  const selectedCol = selected !== null ? selected % size : -1;
  const puzzleIndex = (findPuzzle(difficulty, engine.puzzle.id)?.index ?? 0) + 1;
  const poolSize = PUZZLE_COUNTS[difficulty];

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 350;
  const short = rootSize.height > 0 && rootSize.height < 540;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(150, Math.floor(Math.min(wrapW, wrapH, wide ? 720 : 620)));
  const clueFrac = compact || short ? 0.5 : 0.54;
  const cellPx = Math.max(18, (boardPx - 12) / (size + clueFrac * 2));
  const cluePx = cellPx * clueFrac;
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--sky-size': size,
    '--sky-notes-cols': size === 4 ? 2 : 3,
    '--sky-clue-track': `${clueFrac}fr`,
    '--sky-cell': `${cellPx}px`,
    '--sky-value-font': `${Math.max(13, Math.min(38, Math.round(cellPx * 0.48)))}px`,
    '--sky-note-font': `${Math.max(7, Math.min(12, Math.round(cellPx * 0.2)))}px`,
    '--sky-clue-font': `${Math.max(9, Math.min(17, Math.round(cluePx * 0.62)))}px`,
  } as CSSProperties;

  let statusText = notesMode
    ? '笔记模式 · 点选格子后按数字记录候选'
    : '点选格子，再用下方数字键填入';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (engine.status === 'won') {
    statusText = '所有行、列与视野线索都满足，挑战完成！';
  } else if (conflictCount > 0) {
    statusText = `有 ${conflictCount} 格重复冲突 · 检查红色格子`;
  } else if (selected !== null) {
    statusText = `${notesMode ? '笔记模式 · ' : ''}第${selectedRow + 1}行第${selectedCol + 1}列 · 已填 ${filled}/${total} · 线索 ${clueStats.satisfied}/${clueStats.total}`;
  } else if (filled > 0 || clueStats.satisfied > 0) {
    statusText = `线索已满足 ${clueStats.satisfied}/${clueStats.total} · 已填 ${filled}/${total}${
      notesMode ? ' · 笔记模式' : ''
    }`;
  }

  const statusDotClass =
    engine.status === 'won'
      ? ' is-done'
      : !paused && (conflictCount > 0 || clueStats.violated > 0)
        ? ' is-warn'
        : !paused && notesMode
          ? ' is-note'
          : '';

  const renderClue = (side: ClueSide, index: number): ReactNode => {
    const slot: ClueSlotStatus = clueState[side][index] ?? {
      clue: 0,
      visible: 0,
      complete: false,
      satisfied: false,
      violated: false,
    };
    const clue = slot.clue;
    const empty = clue === 0;
    const isRowSide = side === 'left' || side === 'right';
    const related = !empty && (isRowSide ? selectedRow === index : selectedCol === index);
    const classes = ['sky-clue'];
    if (empty) {
      classes.push('is-empty');
    } else {
      if (related) classes.push('is-related');
      if (slot.satisfied) classes.push('is-ok');
      if (slot.violated) classes.push('is-bad');
    }
    const lineName = isRowSide ? `第 ${index + 1} 行` : `第 ${index + 1} 列`;
    const viewName = VIEW_NAMES[side];
    let label: string | undefined;
    let title: string | undefined;
    if (!empty) {
      const stateText = slot.satisfied ? '，已满足' : slot.violated ? '，与线索不符' : '';
      label = `从${viewName}看${lineName}，线索 ${clue} 栋${stateText}`;
      title = `从${viewName}看${lineName}：应看到 ${clue} 栋楼${stateText ? `（${slot.satisfied ? '已满足' : '与线索不符'}）` : ''}`;
    }
    return (
      <div
        key={`clue-${side}-${index}`}
        className={classes.join(' ')}
        data-testid={`clue-${side}-${index}`}
        data-clue={clue}
        data-complete={slot.complete ? 'true' : 'false'}
        data-satisfied={slot.satisfied ? 'true' : 'false'}
        data-violated={slot.violated ? 'true' : 'false'}
        data-related={related ? 'true' : 'false'}
        role={empty ? undefined : 'img'}
        aria-label={label}
        title={title}
      >
        {empty ? null : clue}
      </div>
    );
  };

  const renderCell = (index: number, row: number, col: number): ReactNode => {
    const value = values[index] ?? 0;
    const noteMask = notes[index] ?? 0;
    const isSelected = selected === index;
    const conflict = conflicts[index] === true;
    const isPeer = selected !== null && !isSelected && (row === selectedRow || col === selectedCol);
    const isSame = value !== 0 && value === highlightValue && !isSelected;
    const classes = ['sky-cell'];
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
      const candidates = numbers.filter((digit) => (noteMask & (1 << (digit - 1))) !== 0);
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
          <span className="sky-value">{value}</span>
        ) : noteMask !== 0 ? (
          <span className="sky-notes" aria-hidden="true">
            {numbers.map((digit) => {
              const on = (noteMask & (1 << (digit - 1))) !== 0;
              return (
                <span
                  key={digit}
                  className={`sky-note${on ? ' is-on' : ''}${highlightValue === digit ? ' is-match' : ''}`}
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
  for (let rowPos = 0; rowPos < size + 2; rowPos += 1) {
    for (let colPos = 0; colPos < size + 2; colPos += 1) {
      if (rowPos === 0 || rowPos === size + 1) {
        if (colPos === 0 || colPos === size + 1) {
          boardItems.push(
            <span key={`corner-${rowPos}-${colPos}`} className="sky-corner" aria-hidden="true" />,
          );
        } else {
          boardItems.push(renderClue(rowPos === 0 ? 'top' : 'bottom', colPos - 1));
        }
        continue;
      }
      if (colPos === 0) {
        boardItems.push(renderClue('left', rowPos - 1));
        continue;
      }
      if (colPos === size + 1) {
        boardItems.push(renderClue('right', rowPos - 1));
        continue;
      }
      const cellIndex = (rowPos - 1) * size + (colPos - 1);
      boardItems.push(renderCell(cellIndex, rowPos - 1, colPos - 1));
    }
  }

  const resultDef = result ? getDifficulty(result.difficulty) : null;

  return (
    <div
      ref={rootRef}
      className={`sky-root${compact ? ' is-compact' : ''}${short ? ' is-short' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="skyscrapers-root"
      data-difficulty={difficulty}
      data-puzzle-id={engine.puzzle.id}
      data-paused={paused ? 'true' : 'false'}
      data-notes-mode={notesMode ? 'true' : 'false'}
      data-status={engine.status}
    >
      <div className={`sky-layout${wide ? ' is-wide' : ''}`}>
        <header className="sky-hud">
          <div className="sky-title-row">
            <div className="sky-title-block">
              <h1 className="sky-title">摩天楼</h1>
              {!compact && !wide && <span className="sky-subtitle">SKYSCRAPERS</span>}
            </div>
            <span
              className="sky-puzzle-tag"
              data-testid="puzzle-index"
              title={`${def.label}难度 · 第 ${puzzleIndex}/${poolSize} 题`}
            >
              第 {puzzleIndex}/{poolSize} 题
            </span>
            <button
              type="button"
              className="sky-new-btn"
              data-testid="new-puzzle"
              title="换一题"
              onClick={handleNewPuzzle}
              disabled={paused}
            >
              <span aria-hidden="true">＋</span> 换一题
            </button>
          </div>

          <div className="sky-difficulties" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="sky-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={`${item.label}：${item.size}×${item.size} 网格 · ${item.blurb}`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                <span className="sky-diff-label">{item.label}</span>
                <span className="sky-diff-size">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="sky-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" ms={elapsedMs} />
            <Stat label="最佳" value={bestText} testId="best-time" title={bestTitle} />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
            <Stat label="已填" value={`${filled}/${total}`} testId="filled" />
          </div>
        </header>

        <main ref={wrapRef} className="sky-board-wrap">
          <div
            className={`sky-board${paused ? ' is-paused' : ''}`}
            data-testid="board"
            data-size={size}
            role="group"
            aria-label={`摩天楼棋盘，${def.label} ${size}×${size}`}
            style={boardStyle}
          >
            {boardItems}
          </div>
        </main>

        <footer className="sky-dock">
          <p className="sky-status" data-testid="status">
            <span className={`sky-status-dot${statusDotClass}`} aria-hidden="true" />
            <span className="sky-status-text">{statusText}</span>
          </p>

          <div className="sky-keypad" role="group" aria-label="数字键">
            {numbers.map((digit) => (
              <button
                key={digit}
                type="button"
                className="sky-key"
                data-testid={`key-${digit}`}
                aria-label={notesMode ? `记录候选 ${digit}` : `填入 ${digit}`}
                onClick={() => handleKeypad(digit)}
                disabled={boardLocked}
              >
                {digit}
              </button>
            ))}
          </div>

          <div className="sky-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="sky-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={boardLocked || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="sky-action"
              data-testid="erase"
              title="擦除（Backspace / Delete）"
              onClick={handleErase}
              disabled={boardLocked || selected === null}
            >
              <span aria-hidden="true">⌫</span> 擦除
            </button>
            <button
              type="button"
              className={`sky-action${notesMode ? ' is-active' : ''}`}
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
              className="sky-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="sky-action"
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
        <div className="sky-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && (
        <div
          className="sky-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="sky-confetti" aria-hidden="true">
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
          <div className="sky-win-card">
            <div className="sky-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="42" height="42">
                <rect x="10" y="38" width="9" height="16" rx="2.5" fill="#38bdf8" opacity="0.55" />
                <rect x="22" y="28" width="11" height="26" rx="2.5" fill="#38bdf8" opacity="0.8" />
                <rect x="36" y="34" width="9" height="20" rx="2.5" fill="#38bdf8" opacity="0.55" />
                <path
                  d="M22 16l7 7 14-15"
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h2 className="sky-win-title">摩天楼封顶！</h2>
            <p className="sky-win-sub">
              {resultDef?.label}难度 · {resultDef?.size}×{resultDef?.size} ·
              行、列与视野线索全部满足
            </p>
            <div className="sky-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="sky-win-best" data-testid="win-best">
              <span>该难度最佳</span>
              <span className="sky-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="sky-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了{resultDef?.label}难度最快用时</span>
              </div>
            )}
            <div className="sky-win-actions">
              <button
                type="button"
                className="sky-win-btn is-primary"
                data-testid="next-btn"
                onClick={handleNewPuzzle}
              >
                下一题
              </button>
              <button
                type="button"
                className="sky-win-btn"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                重玩本题
              </button>
              <button
                type="button"
                className="sky-text-btn"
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
