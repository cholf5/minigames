import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SlitherlinkGame';
import {
  BUILT_IN_PUZZLES,
  HINT_LIMIT,
  MARK_CROSS,
  MARK_LINE,
  SlitherlinkEngine,
  allCluesMatch,
  cellLineCount,
  emptyProgress,
  evaluateBest,
  formatTime,
  isSingleLoop,
  rememberPuzzle,
  sanitizeProgress,
  type ProgressState,
} from './engine';

const store = storage.game('slitherlink');
const PROGRESS_KEY = 'progress';

const CONFETTI_COLORS = ['#67e8f9', '#a5b4fc', '#f0abfc', '#fbbf24', '#5eead4', '#f9a8d4'];
const CONFETTI_PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 37 + 13) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.5 + ((index * 5) % 6) * 0.16,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 61) % 360,
}));

function nowMs(): number {
  return Date.now();
}

function loadProgress(): ProgressState {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, emptyProgress()));
}

function initialPuzzleIndex(progress: ProgressState): number {
  const index = BUILT_IN_PUZZLES.findIndex((puzzle) => puzzle.id === progress.lastPuzzleId);
  return index >= 0 ? index : 0;
}

interface ResultState {
  puzzleId: string;
  puzzleName: string;
  timeMs: number;
  hintsUsed: number;
  bestMs: number;
  newBest: boolean;
}

interface ToastState {
  text: string;
  id: number;
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="sl-stat">
      <span className="sl-stat-label">{label}</span>
      <strong className="sl-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

export function SlitherlinkApp({ controller }: { controller: PauseController }) {
  const [progress, setProgress] = useState<ProgressState>(loadProgress);
  const progressRef = useRef(progress);
  const [index, setIndex] = useState(() => initialPuzzleIndex(progress));
  const [engine, setEngine] = useState(() => {
    const active = new SlitherlinkEngine(BUILT_IN_PUZZLES[index]!);
    if (controller.isPaused()) active.pause(nowMs());
    return active;
  });
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);

  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(nowMs);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<number | null>(null);
  const [flashEdge, setFlashEdge] = useState<number | null>(null);
  const flashTimer = useRef<number | null>(null);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  const puzzle = engine.puzzle;
  const cols = puzzle.cols;
  const rows = puzzle.rows;

  const persistProgress = useCallback((next: ProgressState) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  // Remember the open puzzle in saved progress (best times are preserved separately).
  useEffect(() => {
    const next = rememberPuzzle(progressRef.current, engine.puzzle.id);
    if (next !== progressRef.current) persistProgress(next);
  }, [engine, persistProgress]);

  // Measure the root and the board area so the square board always fits its slot.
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

  // Connect the platform pause button to the engine: the clock freezes and input locks.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setPaused(next);
      setClock(now);
      if (next) engine.pause(now);
      else engine.resume(now);
      refresh();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine, refresh]);

  const clockRunning = !paused && engine.status === 'playing' && engine.startedAt !== null;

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

  useEffect(
    () => () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const finishGame = useCallback(
    (active: SlitherlinkEngine, now: number) => {
      const timeMs = active.elapsed(now);
      const evaluation = evaluateBest(progressRef.current, active.puzzle.id, timeMs);
      persistProgress(evaluation.progress);
      setClock(now);
      setResult({
        puzzleId: active.puzzle.id,
        puzzleName: active.puzzle.name,
        timeMs,
        hintsUsed: active.hintsUsed,
        bestMs: evaluation.bestMs,
        newBest: evaluation.newBest,
      });
    },
    [persistProgress],
  );

  const handleEdge = useCallback(
    (edge: number) => {
      if (paused || engine.status !== 'playing') return;
      const now = nowMs();
      const outcome = engine.cycle(edge, now);
      if (!outcome) return;
      setClock(now);
      setHoveredEdge(null);
      setFlashEdge(edge);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => {
        setFlashEdge(null);
        flashTimer.current = null;
      }, 480);
      refresh();

      if (outcome.mark === MARK_LINE && (outcome.overDegree || outcome.overClue)) {
        sound.play('error');
      } else if (outcome.mark === MARK_LINE) {
        sound.play('tick');
      } else if (outcome.mark === MARK_CROSS) {
        sound.play('click');
      } else {
        sound.play('select');
      }

      if (outcome.won) {
        sound.play('win');
        finishGame(engine, now);
      }
    },
    [paused, engine, refresh, finishGame],
  );

  const handleHint = useCallback(() => {
    if (paused || engine.status !== 'playing') return;
    const now = nowMs();
    const hint = engine.hint(now);
    if (!hint) {
      if (engine.hintsUsed >= HINT_LIMIT) {
        sound.play('error');
        setToast({
          text: `本题提示已用完（最多 ${HINT_LIMIT} 次）`,
          id: (seq.current += 1),
        });
      } else {
        sound.play('click');
        setToast({ text: '棋盘已经和答案一致了', id: (seq.current += 1) });
      }
      return;
    }
    sound.play('powerup');
    setClock(now);
    refresh();
    if (hint.won) {
      sound.play('win');
      finishGame(engine, now);
    }
  }, [paused, engine, refresh, finishGame]);

  const handleUndo = useCallback(() => {
    if (paused || engine.status !== 'playing') return;
    if (!engine.undo()) return;
    sound.play('click');
    setClock(nowMs());
    refresh();
  }, [paused, engine, refresh]);

  const handleReset = useCallback(() => {
    if (paused) return;
    engine.reset();
    sound.play('click');
    setResult(null);
    setToast(null);
    setHoveredEdge(null);
    setClock(nowMs());
    refresh();
  }, [paused, engine, refresh]);

  const selectPuzzle = useCallback(
    (nextIndex: number) => {
      if (paused) return;
      const count = BUILT_IN_PUZZLES.length;
      const normalized = ((nextIndex % count) + count) % count;
      if (normalized === index) return;
      const nextPuzzle = BUILT_IN_PUZZLES[normalized]!;
      sound.play('select');
      setIndex(normalized);
      setEngine(new SlitherlinkEngine(nextPuzzle));
      setResult(null);
      setToast(null);
      setHoveredEdge(null);
      setClock(nowMs());
      refresh();
    },
    [paused, index, refresh],
  );

  const handleNext = useCallback(() => {
    selectPuzzle(index + 1);
  }, [selectPuzzle, index]);

  const handleReplay = useCallback(() => {
    if (paused) return;
    engine.reset();
    sound.play('select');
    setResult(null);
    setToast(null);
    setHoveredEdge(null);
    setClock(nowMs());
    refresh();
  }, [paused, engine, refresh]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
  }, []);

  // Keyboard: H hint, Z undo, R reset, N next puzzle, Esc dismiss result.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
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
          handleNext();
          break;
        case 'Escape':
          if (result) {
            event.preventDefault();
            handleDismissResult();
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleHint, handleUndo, handleReset, handleNext, result, handleDismissResult]);

  const compact = rootSize.width > 0 && rootSize.width < 390;
  const wide =
    rootSize.width >= 640 && (rootSize.width > rootSize.height * 1.08 || rootSize.width >= 840);
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 340;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 340;
  const tiny = wrapH < 240;
  const pad = tiny ? 10 : compact || wrapW < 360 ? 14 : 20;
  const cellPx = Math.max(
    tiny ? 12 : 18,
    Math.min((wrapW - pad * 2 - 8) / cols, (wrapH - pad * 2 - 8) / rows, 88),
  );
  const boardW = Math.round(cellPx * cols + pad * 2);
  const boardH = Math.round(cellPx * rows + pad * 2);
  const dotR = tiny
    ? Math.max(1.7, Math.min(3, cellPx * 0.07))
    : Math.max(2.1, Math.min(4.6, cellPx * 0.062));
  const lineW = tiny
    ? Math.max(2.4, Math.min(4, cellPx * 0.14))
    : Math.max(3.2, Math.min(7, cellPx * 0.11));
  const hitW = tiny
    ? Math.max(12, Math.min(18, cellPx * 0.85))
    : Math.max(16, Math.min(28, cellPx * 0.6));
  const clueSize = tiny
    ? Math.max(13, Math.min(26, cellPx * 0.62))
    : Math.max(18, Math.min(40, cellPx * 0.54));
  const clueFont = tiny
    ? Math.max(9, Math.min(15, cellPx * 0.46))
    : Math.max(11, Math.min(23, cellPx * 0.4));
  const crossHalf = tiny
    ? Math.max(2.4, Math.min(5, cellPx * 0.15))
    : Math.max(3.5, Math.min(8, cellPx * 0.16));
  const shrink = cellPx * (tiny ? 0.08 : 0.16);

  const marks = engine.marks;
  const degrees = engine.degrees();
  const overDegree = engine.overDegree();
  const overClues = engine.overClues();
  const cluesOk = allCluesMatch(engine.layout, puzzle.clues, marks);
  const loopOk = isSingleLoop(engine.layout, marks);
  const satisfied = engine.satisfiedClues();
  const clueTotal = engine.clueTotal();
  const lineTotal = engine.lineTotal();
  const elapsedMs = engine.elapsed(clock);
  const bestMs = progress.best[puzzle.id] ?? null;
  const bestText = bestMs !== null ? formatTime(bestMs) : '—';
  const boardLocked = paused || engine.status === 'won';

  const xAt = (col: number) => pad + col * cellPx;
  const yAt = (row: number) => pad + row * cellPx;

  const edges = Array.from({ length: engine.layout.edgeCount }, (_, edge) => {
    if (edge < engine.layout.horizontalCount) {
      const row = Math.floor(edge / cols);
      const col = edge % cols;
      return {
        edge,
        orientation: 'h' as const,
        row,
        col,
        x1: xAt(col),
        y1: yAt(row),
        x2: xAt(col + 1),
        y2: yAt(row),
      };
    }
    const local = edge - engine.layout.horizontalCount;
    const row = Math.floor(local / (cols + 1));
    const col = local % (cols + 1);
    return {
      edge,
      orientation: 'v' as const,
      row,
      col,
      x1: xAt(col),
      y1: yAt(row),
      x2: xAt(col),
      y2: yAt(row + 1),
    };
  });

  const vertices: { row: number; col: number; x: number; y: number; degree: number }[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      vertices.push({
        row,
        col,
        x: xAt(col),
        y: yAt(row),
        degree: degrees[row * (cols + 1) + col] ?? 0,
      });
    }
  }

  const clueCells: {
    cell: number;
    row: number;
    col: number;
    value: number;
    count: number;
  }[] = [];
  for (let cell = 0; cell < puzzle.clues.length; cell += 1) {
    const value = puzzle.clues[cell];
    if (value === null || value === undefined) continue;
    clueCells.push({
      cell,
      row: Math.floor(cell / cols),
      col: cell % cols,
      value,
      count: cellLineCount(engine.layout, marks, cell),
    });
  }

  let statusText = '点击任意一条边，开始画你的环';
  if (engine.status === 'won') {
    statusText = '闭合环完成，挑战成功！';
  } else if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (overDegree.length > 0) {
    statusText = `有 ${overDegree.length} 个顶点接了 3 条以上的线，红色顶点需要修正`;
  } else if (overClues.length > 0) {
    statusText = `有 ${overClues.length} 个格子的线条数超过了数字`;
  } else if (loopOk && !cluesOk) {
    statusText = '环已经闭合，但还有格子的数字不匹配';
  } else if (cluesOk && !loopOk) {
    statusText = '所有数字都满足了，但线还没有连成一个闭合环';
  } else if (lineTotal > 0) {
    statusText = `已画 ${lineTotal} 条线 · 目标是单一闭合环`;
  }

  let statusTone = '';
  if (engine.status === 'won' || (cluesOk && loopOk)) statusTone = 'is-ok';
  else if (overDegree.length > 0 || overClues.length > 0) statusTone = 'is-warn';
  else if (cluesOk && !loopOk) statusTone = 'is-near';

  return (
    <div
      ref={rootRef}
      className={`sl-root${compact ? ' is-compact' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="slitherlink-root"
    >
      <div className={`sl-layout${wide ? ' is-wide' : ''}`}>
        <header className="sl-hud">
          <div className="sl-title-row">
            <div className="sl-title-block">
              <h1 className="sl-title">数回</h1>
              <span className="sl-subtitle">SLITHERLINK</span>
            </div>
            <div className="sl-puzzle-meta">
              <strong>{puzzle.name}</strong>
              <span>
                {rows}×{cols} · 第 {index + 1}/{BUILT_IN_PUZZLES.length} 题
              </span>
            </div>
            <div className="sl-puzzle-nav">
              <button
                type="button"
                className="sl-nav-btn"
                data-testid="prev-puzzle"
                title="上一题"
                onClick={() => selectPuzzle(index - 1)}
                disabled={paused}
                aria-label="上一题"
              >
                ‹
              </button>
              <button
                type="button"
                className="sl-nav-btn"
                data-testid="next-puzzle"
                title="下一题（N）"
                onClick={handleNext}
                disabled={paused}
                aria-label="下一题"
              >
                ›
              </button>
            </div>
          </div>

          <div className="sl-puzzles" role="group" aria-label="题目选择">
            {BUILT_IN_PUZZLES.map((item, itemIndex) => {
              const complete = progress.best[item.id] !== undefined;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sl-puzzle-chip${itemIndex === index ? ' is-active' : ''}`}
                  data-testid="puzzle-chip"
                  data-index={itemIndex}
                  aria-pressed={itemIndex === index}
                  title={`${item.name} · ${item.rows}×${item.cols}`}
                  onClick={() => selectPuzzle(itemIndex)}
                  disabled={paused}
                >
                  <span className="sl-chip-num">{itemIndex + 1}</span>
                  {complete && (
                    <span className="sl-chip-star" aria-hidden="true">
                      ★
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="sl-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" />
            <Stat label="最佳" value={bestText} testId="best-time" />
            <Stat label="提示" value={`${engine.hintsUsed}/${HINT_LIMIT}`} testId="hints" />
            <Stat label="线索" value={`${satisfied}/${clueTotal}`} testId="clue-progress" />
          </div>
        </header>

        <main ref={wrapRef} className="sl-board-wrap">
          <div
            className={`sl-board${paused ? ' is-paused' : ''}${
              engine.status === 'won' ? ' is-won' : ''
            }`}
            data-testid="board"
            data-cols={cols}
            data-rows={rows}
            data-puzzle={puzzle.id}
            style={{ width: boardW, height: boardH }}
            role="group"
            aria-label={`数回棋盘，${puzzle.name}，${rows} 乘 ${cols}`}
          >
            <svg
              className="sl-board-svg"
              width={boardW}
              height={boardH}
              viewBox={`0 0 ${boardW} ${boardH}`}
              aria-hidden="true"
            >
              <g className="sl-dot-layer">
                {vertices.map((vertex) => {
                  const classes = ['sl-dot'];
                  if (vertex.degree > 2) classes.push('is-over');
                  else if (vertex.degree === 2) classes.push('is-joint');
                  else if (vertex.degree === 1) classes.push('is-end');
                  return (
                    <circle
                      key={`${vertex.row}:${vertex.col}`}
                      className={classes.join(' ')}
                      cx={vertex.x}
                      cy={vertex.y}
                      r={vertex.degree > 2 ? dotR * 1.65 : dotR}
                      data-testid="vertex"
                      data-row={vertex.row}
                      data-col={vertex.col}
                      data-degree={vertex.degree}
                    />
                  );
                })}
              </g>

              <g className="sl-clue-layer">
                {clueCells.map((item) => {
                  const satisfiedClue = item.count === item.value;
                  const over = item.count > item.value;
                  const cx = xAt(item.col) + cellPx / 2;
                  const cy = yAt(item.row) + cellPx / 2;
                  return (
                    <g
                      key={item.cell}
                      className={`sl-clue${satisfiedClue ? ' is-satisfied' : ''}${
                        over ? ' is-over' : ''
                      }`}
                      data-testid="clue"
                      data-cell={item.cell}
                      data-row={item.row}
                      data-col={item.col}
                      data-value={item.value}
                      data-count={item.count}
                    >
                      <rect
                        x={cx - clueSize / 2}
                        y={cy - clueSize / 2}
                        width={clueSize}
                        height={clueSize}
                        rx={clueSize * 0.28}
                      />
                      <text
                        x={cx}
                        y={cy + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{ fontSize: clueFont }}
                      >
                        {item.value}
                      </text>
                    </g>
                  );
                })}
              </g>

              <g className="sl-loop-layer">
                {edges.map((edge) => {
                  if (marks[edge.edge] !== MARK_LINE) return null;
                  const hinted = engine.hinted[edge.edge] === true;
                  return (
                    <line
                      key={edge.edge}
                      className={`sl-loop-line${hinted ? ' is-hinted' : ''}`}
                      x1={edge.x1}
                      y1={edge.y1}
                      x2={edge.x2}
                      y2={edge.y2}
                      strokeWidth={lineW}
                    />
                  );
                })}
              </g>

              <g className="sl-cross-layer">
                {edges.map((edge) => {
                  if (marks[edge.edge] !== MARK_CROSS) return null;
                  const cx = (edge.x1 + edge.x2) / 2;
                  const cy = (edge.y1 + edge.y2) / 2;
                  return (
                    <g key={edge.edge} className="sl-cross">
                      <line
                        x1={cx - crossHalf}
                        y1={cy - crossHalf}
                        x2={cx + crossHalf}
                        y2={cy + crossHalf}
                        strokeWidth={Math.max(2, lineW * 0.62)}
                      />
                      <line
                        x1={cx + crossHalf}
                        y1={cy - crossHalf}
                        x2={cx - crossHalf}
                        y2={cy + crossHalf}
                        strokeWidth={Math.max(2, lineW * 0.62)}
                      />
                    </g>
                  );
                })}
              </g>

              {flashEdge !== null && (
                <line
                  className="sl-flash-line"
                  x1={edges[flashEdge]!.x1}
                  y1={edges[flashEdge]!.y1}
                  x2={edges[flashEdge]!.x2}
                  y2={edges[flashEdge]!.y2}
                  strokeWidth={lineW * 2.2}
                />
              )}

              {hoveredEdge !== null && !boardLocked && marks[hoveredEdge] !== MARK_LINE && (
                <line
                  className="sl-hover-line"
                  x1={edges[hoveredEdge]!.x1}
                  y1={edges[hoveredEdge]!.y1}
                  x2={edges[hoveredEdge]!.x2}
                  y2={edges[hoveredEdge]!.y2}
                  strokeWidth={lineW}
                />
              )}

              <g className="sl-hit-layer">
                {edges.map((edge) => {
                  const horizontal = edge.orientation === 'h';
                  return (
                    <line
                      key={edge.edge}
                      className="sl-edge-hit"
                      x1={edge.x1 + (horizontal ? shrink : 0)}
                      y1={edge.y1 + (horizontal ? 0 : shrink)}
                      x2={edge.x2 - (horizontal ? shrink : 0)}
                      y2={edge.y2 - (horizontal ? 0 : shrink)}
                      strokeWidth={hitW}
                      data-testid="edge"
                      data-index={edge.edge}
                      data-orientation={edge.orientation}
                      data-row={edge.row}
                      data-col={edge.col}
                      data-mark={marks[edge.edge]}
                      onClick={() => handleEdge(edge.edge)}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== 'mouse' || boardLocked) return;
                        setHoveredEdge(edge.edge);
                      }}
                      onPointerLeave={(event) => {
                        if (event.pointerType !== 'mouse') return;
                        setHoveredEdge((current) => (current === edge.edge ? null : current));
                      }}
                    />
                  );
                })}
              </g>
            </svg>
          </div>
        </main>

        <footer className="sl-bar">
          <p className="sl-status" data-testid="status">
            <span className={`sl-status-dot ${statusTone}`} aria-hidden="true" />
            <span>{statusText}</span>
            <span className="sl-status-meta">
              线 {lineTotal} · 数字 {satisfied}/{clueTotal}
            </span>
          </p>

          <div className="sl-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="sl-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked || engine.hintsLeft === 0}
            >
              <span aria-hidden="true">✦</span> 提示
              <span className="sl-action-badge">{engine.hintsLeft}</span>
            </button>
            <button
              type="button"
              className="sl-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={boardLocked || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="sl-action"
              data-testid="reset"
              title="重置本题（R）"
              onClick={handleReset}
              disabled={paused}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="sl-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {paused && (
        <div className="sl-pause-overlay" data-testid="pause-overlay">
          <div className="sl-pause-chip">
            <span className="sl-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 棋盘与操作已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="sl-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="sl-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, pieceIndex) => (
              <span
                key={pieceIndex}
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
          <div className="sl-win-card">
            <div className="sl-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="56" height="56">
                <path
                  d="M14 22h14v-8h22v14h-8v14H28v8H14V36h8V22z"
                  fill="none"
                  stroke="url(#sl-win-gradient)"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <defs>
                  <linearGradient id="sl-win-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#67e8f9" />
                    <stop offset="1" stopColor="#f0abfc" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
            <h2 className="sl-win-title">闭环完成！</h2>
            <p className="sl-win-sub">
              {result.puzzleName} · {rows}×{cols} · 提示 {result.hintsUsed} 次
            </p>
            <div className="sl-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="sl-win-best" data-testid="win-best">
              <span>本题最佳</span>
              <span className="sl-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="sl-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了本题最快用时</span>
              </div>
            )}
            <div className="sl-win-actions">
              <button
                type="button"
                className="sl-win-btn is-primary"
                data-testid="win-next"
                onClick={handleNext}
              >
                下一题
              </button>
              <button
                type="button"
                className="sl-win-btn"
                data-testid="win-replay"
                onClick={handleReplay}
              >
                重玩本题
              </button>
              <button
                type="button"
                className="sl-text-btn"
                data-testid="win-dismiss"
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
