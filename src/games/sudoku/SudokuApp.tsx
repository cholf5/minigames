import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { sudokuCompletedEvent } from '../milestoneEvents';
import { sudokuDigitCue } from '../soundCues';
import type { PauseController } from './SudokuGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  GenerationAbortedError,
  SudokuEngine,
  boxOf,
  colOf,
  computeConflicts,
  digitCounts,
  evaluateBest,
  formatTime,
  generatePuzzleAsync,
  getDifficulty,
  isDifficultyId,
  noteHasDigit,
  notesToDigits,
  rowOf,
  sanitizeBestTimes,
  type BestTimes,
  type DifficultyId,
} from './engine';

function nowMs(): number {
  return Date.now();
}

const store = storage.game('sudoku');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const BOXES: readonly (readonly number[])[] = Array.from({ length: 9 }, (_, box) => {
  const startRow = Math.floor(box / 3) * 3;
  const startCol = (box % 3) * 3;
  const cells: number[] = [];
  for (let dr = 0; dr < 3; dr += 1) {
    for (let dc = 0; dc < 3; dc += 1) {
      cells.push((startRow + dr) * 9 + startCol + dc);
    }
  }
  return cells;
});

const CONFETTI_COLORS = ['#22d3ee', '#a78bfa', '#fbbf24', '#34d399', '#f472b6', '#38bdf8'];
const CONFETTI_PIECES = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 41 + 9) % 100,
  delay: ((index * 5) % 9) * 0.08,
  duration: 1.5 + ((index * 3) % 5) * 0.18,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 53) % 360,
}));

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

interface LoadedPuzzle {
  key: string;
  engine: SudokuEngine;
}

interface ResultState {
  difficulty: DifficultyId;
  timeMs: number;
  hintsUsed: number;
  bestMs: number;
  newBest: boolean;
}

function Stat({
  label,
  value,
  testId,
  accent,
}: {
  label: string;
  value: string;
  testId: string;
  accent: string;
}) {
  return (
    <div className="sudoku-stat">
      <div className="sudoku-stat-label">{label}</div>
      <div className={`sudoku-stat-value ${accent}`} data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

export function SudokuApp({ controller }: { controller: PauseController }) {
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
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const requestKey = `${difficulty}:${round}`;
  const active = loaded && loaded.key === requestKey ? loaded.engine : null;

  // Measure root and board area so the square board always fits without overflow.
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
  }, []);

  // Generate a fresh, unique-solution puzzle whenever difficulty or round changes.
  useEffect(() => {
    const abort = new AbortController();
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      try {
        const puzzle = await generatePuzzleAsync(difficulty, { signal: abort.signal });
        if (cancelled) return;
        const engine = new SudokuEngine({
          puzzle: puzzle.puzzle,
          solution: puzzle.solution,
          difficulty,
        });
        if (controller.isPaused()) engine.pause(nowMs());
        setLoaded({ key: `${difficulty}:${round}`, engine });
        setGenError(null);
        setClock(nowMs());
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

  // Connect platform pause/resume to the engine: clock freezes and input locks.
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

  // Tick the clock display only while it is running.
  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  const finishGame = useCallback((target: SudokuEngine, now: number) => {
    achievements.reportGameEvent(sudokuCompletedEvent(target.difficulty.id));
    const timeMs = target.elapsed(now);
    const evaluation = evaluateBest(bestRef.current, target.difficulty.id, timeMs);
    bestRef.current = evaluation.best;
    setBestTimes(evaluation.best);
    store.set(BEST_KEY, evaluation.best);
    setClock(now);
    setResult({
      difficulty: target.difficulty.id,
      timeMs,
      hintsUsed: target.hintsUsed,
      bestMs: evaluation.bestMs,
      newBest: evaluation.newBest,
    });
  }, []);

  const handleSelect = useCallback(
    (index: number) => {
      if (paused || !active || active.status === 'won') return;
      const previous = active.selected;
      active.select(index);
      if (active.selected !== previous) sound.play('click');
      setTick((tick) => tick + 1);
    },
    [paused, active],
  );

  const handleDigit = useCallback(
    (digit: number) => {
      if (paused || !active) return;
      const now = nowMs();
      const index = active.selected;
      const outcome = active.inputDigit(digit, now);
      if (outcome === 'ignored') return;
      const conflict =
        outcome === 'value' && index !== null && computeConflicts(active.values)[index] === true;
      const cue = sudokuDigitCue(outcome, conflict);
      if (cue) sound.play(cue);
      setClock(now);
      setTick((tick) => tick + 1);
      if (outcome === 'won') finishGame(active, now);
    },
    [paused, active, finishGame],
  );

  const handleErase = useCallback(() => {
    if (paused || !active) return;
    const now = nowMs();
    if (!active.erase(now)) return;
    sound.play('click');
    setClock(now);
    setTick((tick) => tick + 1);
  }, [paused, active]);

  const handleHint = useCallback(() => {
    if (paused || !active) return;
    const now = nowMs();
    const index = active.hint(now);
    if (index === null) return;
    const won = active.status === 'won';
    sound.play(won ? 'win' : 'powerup');
    setClock(now);
    setTick((tick) => tick + 1);
    if (won) finishGame(active, now);
  }, [paused, active, finishGame]);

  const handleUndo = useCallback(() => {
    if (paused || !active) return;
    const now = nowMs();
    if (!active.undo(now)) return;
    sound.play('click');
    setTick((tick) => tick + 1);
  }, [paused, active]);

  const handleToggleNote = useCallback(() => {
    if (paused || !active || active.status === 'won') return;
    active.toggleNoteMode();
    sound.play('click');
    setTick((tick) => tick + 1);
  }, [paused, active]);

  const handleMove = useCallback(
    (deltaRow: number, deltaCol: number) => {
      if (paused || !active || active.status === 'won') return;
      const previous = active.selected;
      active.moveSelection(deltaRow, deltaCol);
      if (active.selected !== previous) sound.play('click');
      setTick((tick) => tick + 1);
    },
    [paused, active],
  );

  const handleNewGame = useCallback(() => {
    if (paused) return;
    sound.play('select');
    setResult(null);
    setGenError(null);
    setRound((value) => value + 1);
  }, [paused]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      sound.play('click');
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setRound((value) => value + 1);
      setResult(null);
      setGenError(null);
    },
    [paused, difficulty],
  );

  const handleRetryGeneration = useCallback(() => {
    sound.play('click');
    setGenError(null);
    setRound((value) => value + 1);
  }, []);

  // Keyboard controls: digits, arrows, erase, note toggle, hint, undo and new game.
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

      if (key.length === 1 && key >= '1' && key <= '9') {
        event.preventDefault();
        handleDigit(Number(key));
        return;
      }

      switch (key) {
        case 'ArrowUp':
          event.preventDefault();
          handleMove(-1, 0);
          break;
        case 'ArrowDown':
          event.preventDefault();
          handleMove(1, 0);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          handleMove(0, -1);
          break;
        case 'ArrowRight':
          event.preventDefault();
          handleMove(0, 1);
          break;
        case 'Delete':
        case 'Backspace':
          event.preventDefault();
          handleErase();
          break;
        case 'n':
        case 'N':
          event.preventDefault();
          handleToggleNote();
          break;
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
          handleNewGame();
          break;
        case 'Escape':
          if (active.selected !== null) sound.play('click');
          active.select(null);
          setTick((tick) => tick + 1);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    active,
    paused,
    handleDigit,
    handleMove,
    handleErase,
    handleToggleNote,
    handleHint,
    handleUndo,
    handleNewGame,
  ]);

  const def = getDifficulty(difficulty);
  const conflicts = active ? computeConflicts(active.values) : null;
  const counts = active ? digitCounts(active.values) : null;
  const selected = active?.selected ?? null;
  const selectedValue = active && selected !== null ? active.values[selected]! : 0;
  const elapsedMs = active ? active.elapsed(clock) : 0;
  const bestMs = bestTimes[difficulty] ?? null;
  const bestText = bestMs !== null ? formatTime(bestMs) : '—';
  const noteMode = active?.noteMode ?? false;
  const hintsUsed = active?.hintsUsed ?? 0;
  const canUndo = active?.canUndo ?? false;
  const boardLocked = paused || !active || active.status === 'won';

  const wide = rootSize.width >= 640 && rootSize.width > rootSize.height * 1.1;
  const compact = rootSize.width < 360;
  const shortWide = wide && rootSize.height < 520;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(180, Math.min(wrapW, wrapH, wide ? 660 : 620) - 2);
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--board': `${boardPx}px`,
  } as CSSProperties;

  return (
    <div ref={rootRef} className="sudoku-root">
      <div
        className={`sudoku-layout${wide ? ' is-wide' : ''}${compact ? ' is-compact' : ''}${
          shortWide ? ' is-short-wide' : ''
        }`}
      >
        <div className="sudoku-top">
          <div className="sudoku-title-row">
            <h1 className="sudoku-title">数独</h1>
            <button
              type="button"
              className="sudoku-new-btn"
              data-testid="new-game"
              title="开始新局（R）"
              onClick={handleNewGame}
              disabled={paused}
            >
              <span aria-hidden="true">＋</span> 新局
            </button>
          </div>

          <div className="sudoku-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" accent="text-cyan-200" />
            <Stat label="最佳" value={bestText} testId="best-time" accent="text-amber-300" />
            <Stat label="提示" value={String(hintsUsed)} testId="hints" accent="text-violet-200" />
          </div>

          <div className="sudoku-diffs" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="sudoku-diff-btn"
                aria-pressed={difficulty === item.id}
                data-testid={`difficulty-${item.id}`}
                onClick={() => handleDifficulty(item.id)}
                disabled={paused}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div ref={wrapRef} className={`sudoku-board-wrap${noteMode ? ' is-note-mode' : ''}`}>
          {active ? (
            <div
              className="sudoku-board"
              data-testid="board"
              role="group"
              aria-label={`数独棋盘，${def.label}难度`}
              style={boardStyle}
            >
              {BOXES.map((boxCells, boxIndex) => (
                <div key={boxIndex} className="sudoku-box" role="presentation">
                  {boxCells.map((index) => {
                    const value = active.values[index]!;
                    const given = active.givens[index]!;
                    const noteMask = active.notes[index]!;
                    const conflict = conflicts ? conflicts[index]! : false;
                    const isSelected = selected === index;
                    const row = rowOf(index);
                    const col = colOf(index);
                    const peer =
                      selected !== null &&
                      !isSelected &&
                      (rowOf(selected) === row ||
                        colOf(selected) === col ||
                        boxOf(selected) === boxOf(index));
                    const sameValue = !isSelected && selectedValue !== 0 && value === selectedValue;
                    const hinted = active.hinted[index]!;
                    const classes = ['sudoku-cell'];
                    if (given) classes.push('is-given');
                    if (value !== 0 && !given) classes.push('is-user');
                    if (hinted) classes.push('is-hinted');
                    if (isSelected) classes.push('is-selected');
                    if (peer) classes.push('is-peer');
                    if (sameValue) classes.push('is-same');
                    if (conflict) classes.push('is-conflict');

                    const position = `第 ${row + 1} 行第 ${col + 1} 列`;
                    let ariaLabel: string;
                    if (given) {
                      ariaLabel = `${position}，已知 ${value}`;
                    } else if (value !== 0) {
                      ariaLabel = `${position}，${value}${hinted ? '，提示填入' : ''}${conflict ? '，冲突' : ''}`;
                    } else if (noteMask !== 0) {
                      ariaLabel = `${position}，笔记 ${notesToDigits(noteMask).join(' ')}`;
                    } else {
                      ariaLabel = `${position}，空白`;
                    }

                    return (
                      <button
                        key={index}
                        type="button"
                        className={classes.join(' ')}
                        data-testid="cell"
                        data-index={index}
                        data-row={row}
                        data-col={col}
                        data-given={given ? 'true' : 'false'}
                        data-value={value === 0 ? '' : String(value)}
                        data-notes={notesToDigits(noteMask).join('')}
                        data-selected={isSelected ? 'true' : 'false'}
                        data-conflict={conflict ? 'true' : 'false'}
                        data-peer={peer ? 'true' : 'false'}
                        data-hinted={hinted ? 'true' : 'false'}
                        aria-label={ariaLabel}
                        aria-pressed={isSelected}
                        tabIndex={isSelected || (selected === null && index === 0) ? 0 : -1}
                        onClick={() => handleSelect(index)}
                      >
                        {value !== 0 ? (
                          <span className="sudoku-value">{value}</span>
                        ) : noteMask !== 0 ? (
                          <span className="sudoku-notes" aria-hidden="true">
                            {DIGITS.map((digit) => (
                              <span
                                key={digit}
                                className={`sudoku-note${
                                  selectedValue === digit ? ' is-highlight' : ''
                                }${noteHasDigit(noteMask, digit) ? '' : ' is-empty'}`}
                              >
                                {noteHasDigit(noteMask, digit) ? digit : ''}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : genError ? (
            <div className="sudoku-state" data-testid="gen-error" role="alert">
              <p>{genError}</p>
              <button
                type="button"
                className="sudoku-state-btn"
                data-testid="retry"
                onClick={handleRetryGeneration}
              >
                重试
              </button>
            </div>
          ) : (
            <div className="sudoku-state" data-testid="loading" role="status">
              <span className="sudoku-spinner" aria-hidden="true" />
              <p>正在生成{def.label}谜题…</p>
            </div>
          )}

          {active && noteMode && !paused && active.status === 'playing' && (
            <div className="sudoku-mode-badge" aria-hidden="true">
              ✎ 笔记模式
            </div>
          )}
        </div>

        <div className="sudoku-controls">
          <div
            className={`sudoku-digits${noteMode ? ' is-note-mode' : ''}`}
            role="group"
            aria-label="数字盘"
          >
            {DIGITS.map((digit) => {
              const remaining = counts ? 9 - counts[digit - 1]! : 9;
              return (
                <button
                  key={digit}
                  type="button"
                  className={`sudoku-digit${remaining <= 0 ? ' is-done' : ''}`}
                  data-testid={`digit-${digit}`}
                  data-remaining={remaining}
                  aria-label={`数字 ${digit}，剩余 ${Math.max(0, remaining)} 个`}
                  disabled={boardLocked || remaining <= 0}
                  onClick={() => handleDigit(digit)}
                >
                  <span className="sudoku-digit-num">{digit}</span>
                  <span className="sudoku-digit-left">{remaining > 0 ? remaining : '✓'}</span>
                </button>
              );
            })}
          </div>

          <div className="sudoku-actions">
            <button
              type="button"
              className={`sudoku-action${noteMode ? ' is-active' : ''}`}
              data-testid="note-toggle"
              aria-pressed={noteMode}
              disabled={boardLocked}
              title="笔记模式（N）"
              onClick={handleToggleNote}
            >
              <span aria-hidden="true" className="sudoku-action-icon">
                ✎
              </span>
              笔记
            </button>
            <button
              type="button"
              className="sudoku-action"
              data-testid="erase"
              disabled={boardLocked}
              title="擦除（Delete / Backspace）"
              onClick={handleErase}
            >
              <span aria-hidden="true" className="sudoku-action-icon">
                ⌫
              </span>
              擦除
            </button>
            <button
              type="button"
              className="sudoku-action"
              data-testid="hint"
              disabled={boardLocked}
              title="提示（H）"
              onClick={handleHint}
            >
              <span aria-hidden="true" className="sudoku-action-icon">
                ✦
              </span>
              提示
            </button>
            <button
              type="button"
              className="sudoku-action"
              data-testid="undo"
              disabled={boardLocked || !canUndo}
              title="撤销（Z）"
              onClick={handleUndo}
            >
              <span aria-hidden="true" className="sudoku-action-icon">
                ↶
              </span>
              撤销
            </button>
          </div>
        </div>
      </div>

      <div className="sr-only" aria-live="polite">
        {conflicts && conflicts.some(Boolean) ? '棋盘存在冲突数字，请检查同行、同列或同宫' : ''}
      </div>

      {paused && (
        <div className="sudoku-pause-overlay" data-testid="pause-overlay">
          <div className="sudoku-pause-chip">
            <span className="sudoku-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 数字盘与键盘已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="sudoku-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="sudoku-confetti" aria-hidden="true">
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
          <div className="sudoku-win-card">
            <div className="sudoku-win-burst" aria-hidden="true">
              ✓
            </div>
            <h2 className="sudoku-win-title">数独完成！</h2>
            <p className="sudoku-win-sub">
              {getDifficulty(result.difficulty).label}难度 · 全部 {active?.clueCount ?? 0}{' '}
              个已知数推理完成
            </p>
            <div className="sudoku-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="sudoku-win-best" data-testid="win-best">
              <span>该难度最佳</span>
              <span className="tabular-nums">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="sudoku-win-records" data-testid="new-record">
                <span className="sudoku-record-badge">★ 新纪录</span>
                <span className="sudoku-record-detail">最快用时</span>
              </div>
            )}
            <button
              type="button"
              className="sudoku-win-btn"
              data-testid="again-btn"
              onClick={handleNewGame}
            >
              再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
