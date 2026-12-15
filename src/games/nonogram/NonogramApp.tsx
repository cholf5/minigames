import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { nonogramActionCues, nonogramControlCue, type NonogramActionCue } from '../soundCues';
import { nonogramPuzzleCompletedEvent } from '../milestoneEvents';
import type { PauseController } from './NonogramGame';
import {
  NonogramEngine,
  TIER_LABELS,
  evaluateBest,
  formatTime,
  isMistake,
  recordCompletion,
  rememberLevel,
  sanitizeBestTimes,
  sanitizeProgress,
  sanitizeSettings,
  sizeLabel,
  type ActionMode,
  type BestTimes,
  type NonogramProgress,
  type NonogramSettings,
  type Puzzle,
  type PuzzleTier,
} from './engine';
import { NONOGRAM_PUZZLES, NONOGRAM_PUZZLE_IDS, puzzleIndexById } from './puzzles';

const store = storage.game('nonogram');
const BEST_KEY = 'best';
const SETTINGS_KEY = 'settings';
const PROGRESS_KEY = 'progress';
const LONG_PRESS_MS = 460;
const MOVE_CANCEL_PX = 12;
const MAX_ROW_CLUE_UNITS = 4.8;

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 34 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: ((index * 7) % 11) * 0.06,
  duration: 1.6 + ((index * 3) % 6) * 0.18,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 4 + ((index * 5) % 5),
  height: 8 + ((index * 3) % 7),
  rotate: (index * 53) % 360,
}));

interface WinState {
  name: string;
  tier: PuzzleTier;
  timeMs: number;
  bestMs: number;
  newBest: boolean;
  firstClear: boolean;
  hintsUsed: number;
  mistakes: number;
  hasNext: boolean;
}

interface LayoutSize {
  width: number;
  height: number;
}

interface FlashState {
  index: number;
  id: number;
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, null), NONOGRAM_PUZZLE_IDS);
}

function loadProgress(): NonogramProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null), NONOGRAM_PUZZLE_IDS);
}

function loadSettings(): NonogramSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function playActionCues(action: NonogramActionCue): void {
  for (const cue of nonogramActionCues(action)) sound.play(cue);
}

function Stat({
  label,
  value,
  testId,
  accent = false,
}: {
  label: string;
  value: string;
  testId: string;
  accent?: boolean;
}) {
  return (
    <div className={`ng-stat${accent ? ' is-accent' : ''}`}>
      <span className="ng-stat-label">{label}</span>
      <strong className="ng-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computeCellSize(layout: LayoutSize, puzzle: Puzzle): number {
  const width = layout.width > 0 ? layout.width : 320;
  const height = layout.height > 0 ? layout.height : 360;
  let maxRowClues = 1;
  for (const clues of puzzle.rowClues) maxRowClues = Math.max(maxRowClues, clues.length);
  let maxColClues = 1;
  for (const clues of puzzle.colClues) maxColClues = Math.max(maxColClues, clues.length);
  const rowUnits = clamp(maxRowClues * 0.68 + 0.5, 2, MAX_ROW_CLUE_UNITS);
  const colUnits = clamp(maxColClues * 0.7 + 0.45, 1.5, 5);
  const availableW = Math.max(160, width - 10);
  const availableH = Math.max(160, height - 10);
  const maxCell = puzzle.width <= 6 ? 64 : puzzle.width <= 10 ? 50 : 40;
  const fit = Math.floor(
    Math.min(availableW / (puzzle.width + rowUnits), availableH / (puzzle.height + colUnits)),
  );
  const minCell = puzzle.width <= 10 ? 19 : 16;
  return clamp(fit, minCell, maxCell);
}

function clueUnits(puzzle: Puzzle): { row: number; col: number } {
  let maxRow = 1;
  for (const clues of puzzle.rowClues) maxRow = Math.max(maxRow, clues.length);
  let maxCol = 1;
  for (const clues of puzzle.colClues) maxCol = Math.max(maxCol, clues.length);
  return {
    row: clamp(maxRow * 0.68 + 0.5, 2, MAX_ROW_CLUE_UNITS),
    col: clamp(maxCol * 0.7 + 0.45, 1.5, 5),
  };
}

export function NonogramApp({ controller }: { controller: PauseController }) {
  const [progress, setProgress] = useState<NonogramProgress>(loadProgress);
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const [settings, setSettings] = useState<NonogramSettings>(loadSettings);
  const [levelIndex, setLevelIndex] = useState(() => puzzleIndexById(progress.lastLevelId));
  const [engine, setEngine] = useState(() => new NonogramEngine(NONOGRAM_PUZZLES[levelIndex]!));
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [result, setResult] = useState<WinState | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [flash, setFlash] = useState<FlashState | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [layout, setLayout] = useState<LayoutSize>({ width: 0, height: 0 });
  const [, forceRender] = useState(0);

  const puzzle = engine.puzzle;
  const progressRef = useRef(progress);
  const bestRef = useRef(bestTimes);
  const modeRef = useRef(settings.mode);
  const errorCheckRef = useRef(settings.errorCheck);
  const wrapRef = useRef<HTMLDivElement>(null);
  const longPressRef = useRef<{ timer: number; index: number; x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const rerender = useCallback(() => forceRender((value) => value + 1), []);

  const clearLongPress = useCallback(() => {
    const press = longPressRef.current;
    if (press) window.clearTimeout(press.timer);
    longPressRef.current = null;
  }, []);

  useEffect(() => {
    modeRef.current = settings.mode;
    errorCheckRef.current = settings.errorCheck;
  }, [settings]);

  const saveProgress = useCallback((next: NonogramProgress) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  const saveBest = useCallback((next: BestTimes) => {
    bestRef.current = next;
    setBestTimes(next);
    store.set(BEST_KEY, next);
  }, []);

  const finish = useCallback(
    (now: number) => {
      const active = engine.puzzle;
      const timeMs = engine.elapsed(now);
      const evaluation = evaluateBest(bestRef.current, active.id, timeMs);
      saveBest(evaluation.best);
      const firstClear = !progressRef.current.completed.includes(active.id);
      saveProgress(recordCompletion(progressRef.current, active.id));
      achievements.reportGameEvent(nonogramPuzzleCompletedEvent(active.id, active.width));
      setResult({
        name: active.name,
        tier: active.tier,
        timeMs,
        bestMs: evaluation.bestMs,
        newBest: evaluation.newBest,
        firstClear,
        hintsUsed: engine.hintsUsed,
        mistakes: engine.mistakes,
        hasNext: levelIndex + 1 < NONOGRAM_PUZZLES.length,
      });
    },
    [engine, levelIndex, saveBest, saveProgress],
  );

  const handleCell = useCallback(
    (index: number, forcedMode?: ActionMode) => {
      if (paused || result) return;
      const now = Date.now();
      const outcome = engine.apply(index, forcedMode ?? modeRef.current, now);
      const kind = outcome.kind;
      if (kind === 'ignored') return;
      setCursor(index);
      const showMistake = outcome.mistake && errorCheckRef.current;
      if (showMistake) setFlash({ index, id: Date.now() });
      playActionCues({
        kind,
        mistake: showMistake,
        completedLines: outcome.completedRows.length + outcome.completedCols.length,
        won: outcome.won,
      });
      rerender();
      if (outcome.won) finish(now);
    },
    [engine, finish, paused, result, rerender],
  );

  const handleHint = useCallback(() => {
    if (paused || result) return;
    const now = Date.now();
    const outcome = engine.hint(now, cursor);
    if (!outcome) return;
    setCursor(outcome.index);
    playActionCues({
      kind: 'hint',
      completedLines: outcome.completedRows.length + outcome.completedCols.length,
      won: outcome.won,
    });
    rerender();
    if (outcome.won) finish(now);
  }, [cursor, engine, finish, paused, result, rerender]);

  const handleReset = useCallback(() => {
    if (paused) return;
    clearLongPress();
    engine.reset();
    setResult(null);
    setFlash(null);
    setCursor(null);
    setClock(Date.now());
    rerender();
    sound.play(nonogramControlCue('reset'));
  }, [clearLongPress, engine, paused, rerender]);

  const changeLevel = useCallback(
    (index: number) => {
      if (paused) return;
      const next = NONOGRAM_PUZZLES[index];
      if (!next || index === levelIndex) return;
      clearLongPress();
      setLevelIndex(index);
      setEngine(new NonogramEngine(next));
      setResult(null);
      setFlash(null);
      setCursor(null);
      setClock(Date.now());
      saveProgress(rememberLevel(progressRef.current, next.id));
      sound.play(nonogramControlCue('level'));
    },
    [clearLongPress, levelIndex, paused, saveProgress],
  );

  const changeMode = useCallback(
    (next: ActionMode) => {
      if (paused || result || settings.mode === next) return;
      const nextSettings = { ...settings, mode: next };
      modeRef.current = next;
      setSettings(nextSettings);
      store.set(SETTINGS_KEY, nextSettings);
      sound.play(nonogramControlCue('mode'));
    },
    [paused, result, settings],
  );

  const toggleErrorCheck = useCallback(() => {
    if (paused || result) return;
    const nextSettings = { ...settings, errorCheck: !settings.errorCheck };
    errorCheckRef.current = nextSettings.errorCheck;
    setSettings(nextSettings);
    store.set(SETTINGS_KEY, nextSettings);
    sound.play(nonogramControlCue('error-toggle'));
  }, [paused, result, settings]);

  // Connect the platform pause button to the board clock and input lock.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = Date.now();
      if (next) engine.pause(now);
      else engine.resume(now);
      setPaused(next);
      setClock(now);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine]);

  // A light 250 ms clock keeps the timer readable without waking every frame.
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [paused]);

  // Board sizing follows the available stage area.
  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setLayout({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 460);
    return () => window.clearTimeout(id);
  }, [flash]);

  useEffect(
    () => () => {
      const press = longPressRef.current;
      if (press) window.clearTimeout(press.timer);
    },
    [],
  );

  // If a long-press ends outside the board, reset the click guard after the release
  // so a later tap is not swallowed. The guard still covers the release click itself.
  useEffect(() => {
    const release = () => {
      if (!suppressClickRef.current) return;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  const startLongPress = useCallback(
    (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (paused || result) return;
      clearLongPress();
      suppressClickRef.current = false;
      const timer = window.setTimeout(() => {
        longPressRef.current = null;
        suppressClickRef.current = true;
        handleCell(index, 'mark');
      }, LONG_PRESS_MS);
      longPressRef.current = { timer, index, x: event.clientX, y: event.clientY };
    },
    [clearLongPress, handleCell, paused, result],
  );

  const handleCellClick = useCallback(
    (index: number) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      handleCell(index);
    },
    [handleCell],
  );

  const handleContextMenu = useCallback(
    (index: number) => {
      clearLongPress();
      suppressClickRef.current = true;
      handleCell(index, 'mark');
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    },
    [clearLongPress, handleCell],
  );

  const handleBoardPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = longPressRef.current;
    if (!press) return;
    if (
      Math.abs(event.clientX - press.x) > MOVE_CANCEL_PX ||
      Math.abs(event.clientY - press.y) > MOVE_CANCEL_PX
    ) {
      clearLongPress();
    }
  };

  const moveCursor = useCallback(
    (deltaRow: number, deltaCol: number) => {
      const base = cursor ?? Math.floor((puzzle.width * puzzle.height) / 2);
      const row = clamp(Math.floor(base / puzzle.width) + deltaRow, 0, puzzle.height - 1);
      const col = clamp((base % puzzle.width) + deltaCol, 0, puzzle.width - 1);
      setCursor(row * puzzle.width + col);
    },
    [cursor, puzzle.height, puzzle.width],
  );

  // Keyboard controls mirror the on-screen buttons.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        target.closest('input, select, textarea, [contenteditable="true"], [role="dialog"]')
      ) {
        return;
      }
      if (paused || result) return;
      const onBoardCell = target !== null && target.closest('[data-testid="cell"]') !== null;
      const key = event.key;
      if (
        (key === ' ' || key === 'Enter') &&
        target &&
        !onBoardCell &&
        target.closest('a, button')
      ) {
        return;
      }
      let handled = true;
      if (key === 'ArrowUp' || key === 'w' || key === 'W') moveCursor(-1, 0);
      else if (key === 'ArrowDown' || key === 's' || key === 'S') moveCursor(1, 0);
      else if (key === 'ArrowLeft' || key === 'a' || key === 'A') moveCursor(0, -1);
      else if (key === 'ArrowRight' || key === 'd' || key === 'D') moveCursor(0, 1);
      else if (key === ' ' || key === 'Enter') handleCell(cursor ?? 0);
      else if (key === 'x' || key === 'X') {
        if (cursor !== null) handleCell(cursor, 'mark');
        else changeMode('mark');
      } else if (key === 'f' || key === 'F' || key === '1') changeMode('fill');
      else if (key === '2') changeMode('mark');
      else if (key === 'h' || key === 'H') handleHint();
      else if (key === 'r' || key === 'R') handleReset();
      else handled = false;
      if (handled) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changeMode, cursor, handleCell, handleHint, handleReset, moveCursor, paused, result]);

  const cell = useMemo(() => computeCellSize(layout, puzzle), [layout, puzzle]);
  const units = useMemo(() => clueUnits(puzzle), [puzzle]);
  const clueWidth = Math.round(cell * units.row);
  const clueHeight = Math.round(cell * units.col);
  const boardWidth = clueWidth + cell * puzzle.width;
  const boardHeight = clueHeight + cell * puzzle.height;
  const clueFont = clamp(Math.round(cell * 0.52), 8, 20);
  const boardStyle: CSSProperties = {
    width: boardWidth,
    height: boardHeight,
    gridTemplateColumns: `${clueWidth}px repeat(${puzzle.width}, ${cell}px)`,
    gridTemplateRows: `${clueHeight}px repeat(${puzzle.height}, ${cell}px)`,
    fontSize: clueFont,
  };

  const elapsedMs = engine.elapsed(clock);
  const bestMs = bestTimes[puzzle.id] ?? null;
  const bestText = bestMs !== null ? formatTime(bestMs) : '—';
  const nextIndex = levelIndex + 1 < NONOGRAM_PUZZLES.length ? levelIndex + 1 : null;
  const won = engine.status === 'won';

  const handleNext = () => {
    if (nextIndex !== null) changeLevel(nextIndex);
  };

  return (
    <div
      className="ng-root"
      data-testid="nonogram-root"
      data-level-id={puzzle.id}
      data-status={result ? 'won' : paused ? 'paused' : 'playing'}
    >
      <div className="ng-shell">
        <header className="ng-header">
          <div className="ng-heading">
            <div className="ng-title-row">
              <h1 className="ng-title">数织</h1>
              <span className="ng-kicker">NONOGRAM</span>
            </div>
            <p className="ng-meta" data-testid="level-meta">
              第 {levelIndex + 1} 关 · {puzzle.name} · {sizeLabel(puzzle)} ·{' '}
              {TIER_LABELS[puzzle.tier]}
            </p>
          </div>
          <div className="ng-level-nav">
            <button
              type="button"
              className="ng-arrow"
              aria-label="上一关"
              data-testid="prev-level"
              disabled={paused || levelIndex === 0}
              onClick={() => changeLevel(levelIndex - 1)}
            >
              ‹
            </button>
            <select
              className="ng-select"
              aria-label="选择关卡"
              data-testid="level-select"
              value={levelIndex}
              disabled={paused}
              onChange={(event) => changeLevel(Number(event.currentTarget.value))}
            >
              {NONOGRAM_PUZZLES.map((item, index) => (
                <option key={item.id} value={index}>
                  第 {index + 1} 关 · {item.name} · {sizeLabel(item)}
                  {progress.completed.includes(item.id) ? ' ✓' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ng-arrow"
              aria-label="下一关"
              data-testid="next-level"
              disabled={paused || nextIndex === null}
              onClick={() => nextIndex !== null && changeLevel(nextIndex)}
            >
              ›
            </button>
          </div>
        </header>

        <div className="ng-stats">
          <Stat label="用时" value={formatTime(elapsedMs)} testId="time" accent />
          <Stat label="本关最佳" value={bestText} testId="best" />
          <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
          <Stat
            label="已填"
            value={`${engine.correctFilledCount}/${puzzle.filledCount}`}
            testId="progress"
          />
        </div>

        <div className="ng-board-area">
          <div
            className="ng-board-wrap"
            ref={wrapRef}
            onPointerMove={handleBoardPointerMove}
            onPointerUp={clearLongPress}
            onPointerCancel={clearLongPress}
            onPointerLeave={clearLongPress}
          >
            <div
              className="ng-board"
              data-testid="board"
              data-cols={puzzle.width}
              data-rows={puzzle.height}
              data-cell={cell}
              style={boardStyle}
              role="group"
              aria-label={`数织棋盘：第 ${levelIndex + 1} 关 ${puzzle.name}，${sizeLabel(puzzle)}`}
            >
              <div className="ng-corner" aria-hidden="true" />

              {puzzle.colClues.map((clues, col) => {
                const done = engine.columnComplete(col);
                const classes = ['ng-col-clue'];
                if (done) classes.push('is-done');
                if ((col + 1) % 5 === 0 && col < puzzle.width - 1) classes.push('is-b5r');
                if (Math.floor(col / 5) % 2 === 1) classes.push('is-band');
                return (
                  <div
                    key={`col-${col}`}
                    className={classes.join(' ')}
                    data-testid="col-clue"
                    data-col={col}
                    data-done={done ? 'true' : 'false'}
                  >
                    {clues.map((value, index) => (
                      <span key={index} className={`ng-clue-num${value === 0 ? ' is-zero' : ''}`}>
                        {value}
                      </span>
                    ))}
                  </div>
                );
              })}

              {Array.from({ length: puzzle.height }, (_, row) => {
                const rowDone = engine.rowComplete(row);
                const rowClasses = ['ng-row-clue'];
                if (rowDone) rowClasses.push('is-done');
                if ((row + 1) % 5 === 0 && row < puzzle.height - 1) rowClasses.push('is-b5b');
                if (Math.floor(row / 5) % 2 === 1) rowClasses.push('is-band');
                return (
                  <Fragment key={`row-${row}`}>
                    <div
                      className={rowClasses.join(' ')}
                      data-testid="row-clue"
                      data-row={row}
                      data-done={rowDone ? 'true' : 'false'}
                    >
                      {puzzle.rowClues[row]!.map((value, index) => (
                        <span key={index} className={`ng-clue-num${value === 0 ? ' is-zero' : ''}`}>
                          {value}
                        </span>
                      ))}
                    </div>
                    {Array.from({ length: puzzle.width }, (_, col) => {
                      const index = row * puzzle.width + col;
                      const state = engine.states[index]!;
                      const wrong = settings.errorCheck && isMistake(puzzle, engine.states, index);
                      const classes = ['ng-cell'];
                      if (state === 'filled') classes.push('is-filled');
                      else if (state === 'marked') classes.push('is-marked');
                      if (wrong) classes.push('is-wrong');
                      if (cursor === index) classes.push('is-cursor');
                      if (flash?.index === index) classes.push('is-flash');
                      if ((col + 1) % 5 === 0 && col < puzzle.width - 1) classes.push('is-b5r');
                      if ((row + 1) % 5 === 0 && row < puzzle.height - 1) classes.push('is-b5b');
                      if (Math.floor(col / 5) % 2 === 1) classes.push('is-band-c');
                      const pixelColor = won ? puzzle.colors[index] : null;
                      const stateLabel =
                        state === 'filled' ? '填色' : state === 'marked' ? '标记为空' : '空白';
                      return (
                        <button
                          key={`cell-${index}`}
                          type="button"
                          className={classes.join(' ')}
                          data-testid="cell"
                          data-index={index}
                          data-row={row}
                          data-col={col}
                          data-state={state}
                          data-wrong={wrong ? 'true' : 'false'}
                          aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${stateLabel}`}
                          aria-pressed={state === 'filled'}
                          disabled={paused || result !== null}
                          onPointerDown={(event) => startLongPress(index, event)}
                          onClick={() => handleCellClick(index)}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            handleContextMenu(index);
                          }}
                        >
                          {state === 'filled' ? (
                            <span
                              className="ng-pixel"
                              aria-hidden="true"
                              style={pixelColor ? { background: pixelColor } : undefined}
                            />
                          ) : state === 'marked' ? (
                            <span className="ng-cross" aria-hidden="true">
                              ×
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>

        <div className="ng-controls">
          <div className="ng-modes" role="group" aria-label="操作模式">
            <button
              type="button"
              className={`ng-mode${settings.mode === 'fill' ? ' is-active' : ''}`}
              data-testid="mode-fill"
              aria-pressed={settings.mode === 'fill'}
              disabled={paused || result !== null}
              onClick={() => changeMode('fill')}
            >
              <span className="ng-mode-icon" aria-hidden="true">
                ▣
              </span>
              填色
            </button>
            <button
              type="button"
              className={`ng-mode${settings.mode === 'mark' ? ' is-active' : ''}`}
              data-testid="mode-mark"
              aria-pressed={settings.mode === 'mark'}
              disabled={paused || result !== null}
              onClick={() => changeMode('mark')}
            >
              <span className="ng-mode-icon" aria-hidden="true">
                ✕
              </span>
              标记
            </button>
          </div>

          <div className="ng-actions">
            <button
              type="button"
              className="ng-action"
              data-testid="hint"
              title="提示（H）"
              disabled={paused || result !== null || won}
              onClick={handleHint}
            >
              <span className="ng-action-icon" aria-hidden="true">
                ✦
              </span>
              提示
              <span className="ng-action-badge" data-testid="hint-count">
                {engine.hintsUsed}
              </span>
            </button>
            <button
              type="button"
              className="ng-action"
              data-testid="reset"
              title="重玩本关（R）"
              disabled={paused}
              onClick={handleReset}
            >
              <span className="ng-action-icon" aria-hidden="true">
                ↺
              </span>
              重玩
            </button>
            <button
              type="button"
              className={`ng-action${settings.errorCheck ? ' is-active' : ''}`}
              data-testid="error-toggle"
              aria-pressed={settings.errorCheck}
              title="错误提示开关"
              disabled={paused || result !== null}
              onClick={toggleErrorCheck}
            >
              <span className="ng-action-icon" aria-hidden="true">
                ◉
              </span>
              检查 {settings.errorCheck ? '开' : '关'}
            </button>
          </div>
        </div>

        <div className="ng-hint-line">
          <span>左键 / 轻点填色 · 右键 / 长按标记 ✕ · 方向键移动 · 空格填色 · X 标记 · H 提示</span>
          <span className="ng-persist">最佳用时自动保存</span>
        </div>
      </div>

      {paused && (
        <div className="ng-pause-overlay" data-testid="pause-overlay">
          <div className="ng-pause-chip">
            <span className="ng-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 棋盘已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="ng-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="ng-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
                style={{
                  left: `${piece.left}%`,
                  backgroundColor: piece.color,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  transform: `rotate(${piece.rotate}deg)`,
                  width: piece.width,
                  height: piece.height,
                }}
              />
            ))}
          </div>
          <div className="ng-win-card">
            <div className="ng-win-badge" aria-hidden="true">
              ✓
            </div>
            <h2 className="ng-win-title">像素画完成！</h2>
            <p className="ng-win-sub">
              {result.name} · {sizeLabel(puzzle)} · {TIER_LABELS[result.tier]}
              {result.firstClear ? ' · 首次通关' : ''}
            </p>
            <div
              className="ng-win-art"
              data-testid="win-art"
              style={{
                gridTemplateColumns: `repeat(${puzzle.width}, 1fr)`,
                aspectRatio: `${puzzle.width} / ${puzzle.height}`,
              }}
              aria-hidden="true"
            >
              {puzzle.solution.map((filled, index) =>
                filled ? (
                  <span
                    key={index}
                    className="ng-art-pixel"
                    style={{ background: puzzle.colors[index] ?? '#67e8f9' }}
                  />
                ) : (
                  <span key={index} className="ng-art-blank" />
                ),
              )}
            </div>
            <div className="ng-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
              <div>
                <span>失误</span>
                <strong data-testid="win-mistakes">{result.mistakes}</strong>
              </div>
            </div>
            <div className="ng-win-best" data-testid="win-best">
              <span>本关最佳</span>
              <span className="ng-win-best-time">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="ng-win-record" data-testid="new-record">
                <span className="ng-record-badge">★ 新纪录</span>
                <span>刷新了本关最快用时</span>
              </div>
            )}
            <div className="ng-win-actions">
              {result.hasNext && (
                <button
                  type="button"
                  className="ng-win-btn is-primary"
                  data-testid="next-btn"
                  onClick={handleNext}
                >
                  下一关 →
                </button>
              )}
              <button
                type="button"
                className="ng-win-btn"
                data-testid="again-btn"
                onClick={handleReset}
              >
                重玩本关
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {result ? `第 ${levelIndex + 1} 关完成，用时 ${formatTime(result.timeMs)}` : ''}
      </div>
    </div>
  );
}
