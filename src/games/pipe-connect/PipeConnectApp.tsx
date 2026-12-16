import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './PipeConnectGame';
import {
  BUILT_IN_LEVELS,
  DIRECTION_LABELS,
  HINT_LIMIT,
  PipeConnectEngine,
  emptyProgress,
  evaluateBest,
  formatTime,
  rememberLevel,
  resolveStartIndex,
  sanitizeProgress,
  type Direction,
  type PipeProgress,
  type PipeType,
} from './engine';

const store = storage.game('pipe-connect');
const PROGRESS_KEY = 'progress';

const TYPE_LABELS: Readonly<Record<PipeType, string>> = {
  straight: '直管',
  elbow: '弯管',
  tee: '三通',
  cross: '十字接口',
  source: '水源',
  sink: '出水口',
  empty: '空管位',
};

const ARM_ENDPOINTS: Readonly<Record<Direction, { x: number; y: number }>> = {
  0: { x: 50, y: 7 },
  1: { x: 93, y: 50 },
  2: { x: 50, y: 93 },
  3: { x: 7, y: 50 },
};

const DROPLET_COLORS = ['#4de3ff', '#5ef0a8', '#ffd166', '#c58a55', '#a5b4fc', '#7ff0e0'];
const DROPLET_PIECES = Array.from({ length: 28 }, (_, index) => ({
  left: (index * 41 + 9) % 100,
  delay: ((index * 5) % 13) * 0.08,
  duration: 1.4 + ((index * 7) % 7) * 0.16,
  color: DROPLET_COLORS[index % DROPLET_COLORS.length]!,
  size: 5 + ((index * 3) % 8),
}));

function nowMs(): number {
  return Date.now();
}

function loadProgress(): PipeProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, emptyProgress()));
}

interface ResultState {
  levelId: string;
  levelName: string;
  timeMs: number;
  hintsUsed: number;
  moves: number;
  bestMs: number;
  newBest: boolean;
}

interface ToastState {
  text: string;
  id: number;
}

interface CellVisualProps {
  cell: number;
  type: PipeType;
  openings: readonly Direction[];
  wetArms: readonly boolean[];
  source: boolean;
  sink: boolean;
}

function CellVisual({ cell, type, openings, wetArms, source, sink }: CellVisualProps) {
  const wet = (direction: Direction): boolean => wetArms[cell * 4 + direction] === true;
  const wetHub = openings.some((direction) => wet(direction));
  const isCross = type === 'cross';

  return (
    <svg className="pc-cell-svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <g className="pc-pipe-layer">
        {openings.map((direction) => {
          const point = ARM_ENDPOINTS[direction];
          return (
            <line
              key={`pipe-${direction}`}
              className="pc-pipe"
              x1={50}
              y1={50}
              x2={point.x}
              y2={point.y}
            />
          );
        })}
        {type === 'empty' && <circle className="pc-empty-dot" cx={50} cy={50} r={4.5} />}
      </g>

      <g className="pc-water-layer">
        {openings.map((direction) => {
          if (!wet(direction)) return null;
          const point = ARM_ENDPOINTS[direction];
          return (
            <g key={`water-${direction}`}>
              <line className="pc-water" x1={50} y1={50} x2={point.x} y2={point.y} />
              <line className="pc-glint" x1={50} y1={50} x2={point.x} y2={point.y} />
            </g>
          );
        })}
        {wetHub && !source && !sink && (
          <circle className="pc-water-hub" cx={50} cy={50} r={isCross ? 15 : 12} />
        )}
      </g>

      {source && (
        <g className={`pc-endpoint pc-source${wetHub ? ' is-wet' : ''}`}>
          <circle cx={50} cy={50} r={24} className="pc-source-ring" />
          <circle cx={50} cy={50} r={16.5} className="pc-source-core" />
          <path
            d="M50 35 C43 45 39 50.5 39 57 C39 65 44 70 50 70 C56 70 61 65 61 57 C61 50.5 57 45 50 35 Z"
            className="pc-source-drop"
          />
        </g>
      )}

      {sink && (
        <g className={`pc-endpoint pc-sink${wetHub ? ' is-wet' : ''}`}>
          <circle cx={50} cy={50} r={24} className="pc-sink-ring" />
          <circle cx={50} cy={50} r={16.5} className="pc-sink-core" />
          <line x1={38} y1={44} x2={62} y2={44} className="pc-sink-slit" />
          <line x1={42} y1={51} x2={58} y2={51} className="pc-sink-slit" />
          <line x1={38} y1={58} x2={62} y2={58} className="pc-sink-slit" />
        </g>
      )}

      {!source && !sink && type !== 'empty' && (
        <g className={`pc-hub${wetHub ? ' is-wet' : ''}`}>
          <circle cx={50} cy={50} r={isCross ? 14 : 11} className="pc-hub-plate" />
          <circle cx={50} cy={50} r={isCross ? 5 : 4} className="pc-hub-core" />
        </g>
      )}
    </svg>
  );
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="pc-stat">
      <span className="pc-stat-label">{label}</span>
      <strong className="pc-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function cellLabel(
  type: PipeType,
  openings: readonly Direction[],
  row: number,
  col: number,
  locked: boolean,
): string {
  const typeLabel = TYPE_LABELS[type];
  if (type === 'empty') return `第${row + 1}行第${col + 1}列 空管位`;
  const directions = openings.map((direction) => DIRECTION_LABELS[direction]).join('、');
  const suffix = locked ? '（固定）' : '，点击旋转';
  return `第${row + 1}行第${col + 1}列 ${typeLabel}，接口朝${directions}${suffix}`;
}

export function PipeConnectApp({ controller }: { controller: PauseController }) {
  const [progress, setProgress] = useState<PipeProgress>(loadProgress);
  const progressRef = useRef(progress);
  const [index, setIndex] = useState(() => resolveStartIndex(progress));
  const [engine, setEngine] = useState(() => {
    const active = new PipeConnectEngine(BUILT_IN_LEVELS[index]!);
    if (controller.isPaused()) active.pause(nowMs());
    return active;
  });
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);

  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(nowMs);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [hoveredCell, setHoveredCell] = useState<number | null>(null);
  const [flashCell, setFlashCell] = useState<number | null>(null);
  const flashTimer = useRef<number | null>(null);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  const level = engine.level;
  const columns = level.cols;
  const rows = level.rows;

  const persistProgress = useCallback((next: PipeProgress) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  // Remember the open level in saved progress (best times are preserved separately).
  useEffect(() => {
    const current = progressRef.current;
    if (current.lastLevelId === engine.level.id) return;
    persistProgress(rememberLevel(current, engine.level.id));
  }, [engine, persistProgress]);

  // Measure the root and board slot so the grid always fits without scrolling.
  useEffect(() => {
    const root = rootRef.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const measure = () => {
      const width = Math.floor(root.clientWidth);
      const height = Math.floor(root.clientHeight);
      setRootSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
      const wrapWidth = Math.floor(wrap.clientWidth);
      const wrapHeight = Math.floor(wrap.clientHeight);
      setWrapSize((previous) =>
        previous.width === wrapWidth && previous.height === wrapHeight
          ? previous
          : { width: wrapWidth, height: wrapHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Connect the platform pause button to the engine: the clock freezes and taps lock.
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
    const id = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const flash = useCallback((cell: number) => {
    setFlashCell(cell);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setFlashCell(null);
      flashTimer.current = null;
    }, 460);
  }, []);

  const finishGame = useCallback(
    (active: PipeConnectEngine, now: number) => {
      const timeMs = active.elapsed(now);
      const evaluation = evaluateBest(progressRef.current, active.level.id, timeMs);
      persistProgress(evaluation.progress);
      setClock(now);
      setResult({
        levelId: active.level.id,
        levelName: active.level.name,
        timeMs,
        hintsUsed: active.hintsUsed,
        moves: active.moves,
        bestMs: evaluation.bestMs,
        newBest: evaluation.newBest,
      });
    },
    [persistProgress],
  );

  const handleCell = useCallback(
    (cell: number) => {
      if (paused || result) return;
      const now = nowMs();
      const outcome = engine.rotate(cell, now);
      if (!outcome) return;
      if (outcome.locked) {
        sound.play('click');
        return;
      }
      setClock(now);
      setHoveredCell(null);
      flash(cell);
      refresh();

      if (outcome.won) {
        sound.play('clear');
        sound.play('win');
        finishGame(engine, now);
      } else if (outcome.newlyWet > 0) {
        sound.play('tick');
      } else {
        sound.play('click');
      }
    },
    [paused, result, engine, flash, refresh, finishGame],
  );

  const handleHint = useCallback(() => {
    if (paused || result) return;
    const now = nowMs();
    const hint = engine.hint(now);
    if (!hint) {
      sound.play('error');
      const text =
        engine.hintsLeft === 0 ? `本关提示已用完（最多 ${HINT_LIMIT} 次）` : '管网已经和答案一致了';
      setToast({ text, id: (seq.current += 1) });
      return;
    }
    sound.play('powerup');
    setClock(now);
    flash(hint.cell);
    refresh();
    if (hint.won) {
      sound.play('clear');
      sound.play('win');
      finishGame(engine, now);
    }
  }, [paused, result, engine, flash, refresh, finishGame]);

  const clearTransient = useCallback(() => {
    setResult(null);
    setToast(null);
    setHoveredCell(null);
    setFlashCell(null);
  }, []);

  const handleReset = useCallback(() => {
    if (paused) return;
    engine.reset();
    sound.play('select');
    clearTransient();
    setClock(nowMs());
    refresh();
  }, [paused, engine, clearTransient, refresh]);

  const selectLevel = useCallback(
    (nextIndex: number) => {
      if (paused) return;
      const count = BUILT_IN_LEVELS.length;
      const normalized = ((nextIndex % count) + count) % count;
      if (normalized === index) {
        handleReset();
        return;
      }
      const nextLevel = BUILT_IN_LEVELS[normalized]!;
      sound.play('select');
      setIndex(normalized);
      const nextEngine = new PipeConnectEngine(nextLevel);
      if (controller.isPaused()) {
        nextEngine.pause(nowMs());
      }
      setEngine(nextEngine);
      clearTransient();
      setClock(nowMs());
      refresh();
    },
    [paused, index, controller, clearTransient, handleReset, refresh],
  );

  const handleNext = useCallback(() => {
    selectLevel(index + 1);
  }, [selectLevel, index]);

  const handleReplay = useCallback(() => {
    if (paused) return;
    engine.reset();
    sound.play('select');
    clearTransient();
    setClock(nowMs());
    refresh();
  }, [paused, engine, clearTransient, refresh]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
  }, []);

  const handlePrev = useCallback(() => {
    selectLevel(index - 1);
  }, [selectLevel, index]);

  // Keyboard: H hint, R reset, N next level, Esc dismiss the result card.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (result) {
        if (event.key === 'Escape') {
          event.preventDefault();
          handleDismissResult();
        }
        return;
      }
      switch (event.key) {
        case 'h':
        case 'H':
          event.preventDefault();
          handleHint();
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
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [result, handleHint, handleReset, handleNext, handleDismissResult]);

  const compact = rootSize.width > 0 && rootSize.width < 400;
  const wide =
    rootSize.width >= 720 && (rootSize.width > rootSize.height * 1.06 || rootSize.width >= 940);
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 360;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 360;
  const padding = wrapH < 260 || wrapW < 300 ? 6 : 10;
  const gap = wrapW < 340 ? 3 : wrapW < 520 ? 4 : 5;
  const maxCell = wide ? 104 : 92;
  const cellPx = Math.max(
    18,
    Math.min(
      Math.floor((wrapW - padding * 2 - gap * (columns - 1)) / columns),
      Math.floor((wrapH - padding * 2 - gap * (rows - 1)) / rows),
      maxCell,
    ),
  );

  const connection = engine.connection();
  const elapsedMs = engine.elapsed(clock);
  const bestMs = progress.best[level.id] ?? null;
  const boardLocked = paused || engine.status === 'won';
  const pathSet = new Set(connection.path);
  const completedCount = BUILT_IN_LEVELS.filter(
    (item) => progress.best[item.id] !== undefined,
  ).length;

  let statusText = '点击任意管道旋转 90°，把水源接向出水口';
  if (paused) {
    statusText = '已暂停 · 计时与旋转已锁定';
  } else if (engine.status === 'won') {
    statusText = '水流抵达出水口，管网贯通！';
  } else if (connection.wetCells <= 1) {
    statusText =
      engine.startedAt === null
        ? '水源被堵住了：旋转紧挨水源的管道'
        : '水还没有流出去，试着旋转水源旁的管道';
  } else {
    statusText = `水已流经 ${connection.wetCells} 节管道，继续接通出水口`;
  }

  let statusTone = '';
  if (engine.status === 'won') statusTone = 'is-ok';
  else if (!paused && connection.wetCells > 1) statusTone = 'is-live';

  return (
    <div ref={rootRef} className={`pc-root${engine.status === 'won' ? ' is-won' : ''}`}>
      <div className={`pc-layout${wide ? ' is-wide' : ''}${compact ? ' is-compact' : ''}`}>
        <header className="pc-hud">
          <div className="pc-title-row">
            <div className="pc-title-block">
              <h1 className="pc-title">管道连接</h1>
              <span className="pc-subtitle">PIPE CONNECT</span>
            </div>
            <div className="pc-level-meta">
              <strong>{level.name}</strong>
              <span>
                {rows}×{columns} · 第 {index + 1}/{BUILT_IN_LEVELS.length} 关 · 已通关{' '}
                {completedCount}
              </span>
            </div>
            <div className="pc-nav">
              <button
                type="button"
                className="pc-nav-btn"
                data-testid="prev-level"
                title="上一关"
                aria-label="上一关"
                onClick={handlePrev}
                disabled={paused}
              >
                ‹
              </button>
              <button
                type="button"
                className="pc-nav-btn"
                data-testid="next-level"
                title="下一关（N）"
                aria-label="下一关"
                onClick={handleNext}
                disabled={paused}
              >
                ›
              </button>
            </div>
          </div>

          <div className="pc-chips" role="group" aria-label="关卡选择">
            {BUILT_IN_LEVELS.map((item, itemIndex) => {
              const complete = progress.best[item.id] !== undefined;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`pc-chip${itemIndex === index ? ' is-active' : ''}`}
                  data-testid="level-chip"
                  data-index={itemIndex}
                  data-complete={complete ? 'true' : 'false'}
                  aria-pressed={itemIndex === index}
                  title={`${item.name} · ${item.rows}×${item.cols}`}
                  onClick={() => selectLevel(itemIndex)}
                  disabled={paused}
                >
                  <span className="pc-chip-num">{itemIndex + 1}</span>
                  {complete && (
                    <span className="pc-chip-star" aria-hidden="true">
                      ★
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="pc-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" />
            <Stat
              label="最佳"
              value={bestMs !== null ? formatTime(bestMs) : '—'}
              testId="best-time"
            />
            <Stat label="提示" value={`${engine.hintsUsed}/${HINT_LIMIT}`} testId="hints" />
            <Stat label="步数" value={String(engine.moves)} testId="moves" />
          </div>
        </header>

        <main ref={wrapRef} className="pc-board-wrap">
          <div
            className={`pc-board${paused ? ' is-paused' : ''}${
              engine.status === 'won' ? ' is-solved' : ''
            }`}
            data-testid="board"
            data-level={level.id}
            data-cols={columns}
            data-rows={rows}
            data-wet={connection.wetCells}
            data-solved={engine.status === 'won' ? 'true' : 'false'}
            role="group"
            aria-label={`管道连接棋盘，${level.name}，${rows} 乘 ${columns}`}
            style={{
              gridTemplateColumns: `repeat(${columns}, ${cellPx}px)`,
              gridAutoRows: `${cellPx}px`,
              gap: `${gap}px`,
              padding: `${padding}px`,
            }}
          >
            {level.tiles.map((tile, cell) => {
              const openings = engine.openingsAt(cell);
              const reachable = connection.reachable[cell] === true;
              const isSource = cell === level.sourceIndex;
              const isSink = cell === level.sinkIndex;
              const isPath = pathSet.has(cell);
              const isHinted = engine.hinted[cell] === true;
              const classes = ['pc-cell'];
              if (tile.locked) classes.push('is-locked');
              if (reachable) classes.push('is-wet');
              if (isSource) classes.push('is-source');
              if (isSink) classes.push('is-sink');
              if (isSink && reachable) classes.push('is-drained');
              if (isPath) classes.push('is-path');
              if (isHinted) classes.push('is-hinted');
              if (flashCell === cell) classes.push('is-flash');
              if (hoveredCell === cell) classes.push('is-hover');
              const label = cellLabel(tile.type, openings, tile.row, tile.col, tile.locked);
              const visual = (
                <span className="pc-cell-frame">
                  <CellVisual
                    cell={cell}
                    type={tile.type}
                    openings={openings}
                    wetArms={connection.wetArms}
                    source={isSource}
                    sink={isSink}
                  />
                </span>
              );

              if (tile.locked) {
                return (
                  <div
                    key={cell}
                    className={classes.join(' ')}
                    data-testid="cell"
                    data-row={tile.row}
                    data-col={tile.col}
                    data-type={tile.type}
                    data-rotation={engine.rotationAt(cell)}
                    data-locked="true"
                    data-reachable={reachable ? 'true' : 'false'}
                    role="img"
                    aria-label={label}
                  >
                    {visual}
                  </div>
                );
              }

              return (
                <button
                  key={cell}
                  type="button"
                  className={classes.join(' ')}
                  data-testid="cell"
                  data-row={tile.row}
                  data-col={tile.col}
                  data-type={tile.type}
                  data-rotation={engine.rotationAt(cell)}
                  data-locked="false"
                  data-reachable={reachable ? 'true' : 'false'}
                  aria-label={label}
                  disabled={boardLocked}
                  onClick={() => handleCell(cell)}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== 'mouse') return;
                    setHoveredCell(cell);
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType !== 'mouse') return;
                    setHoveredCell((current) => (current === cell ? null : current));
                  }}
                >
                  {visual}
                </button>
              );
            })}
          </div>
        </main>

        <footer className="pc-bar">
          <p className="pc-status" data-testid="status">
            <span className={`pc-status-dot ${statusTone}`} aria-hidden="true" />
            <span className="pc-status-text">{statusText}</span>
            <span className="pc-status-meta">
              水源 → {connection.wetCells} 节 · 出水口{' '}
              {connection.sinkReached ? '已接通' : '未接通'}
            </span>
          </p>

          <div className="pc-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="pc-action"
              data-testid="hint"
              title="提示（H）"
              onClick={handleHint}
              disabled={boardLocked || engine.hintsLeft === 0}
            >
              <span aria-hidden="true">✦</span> 提示
              <span className="pc-action-badge">{engine.hintsLeft}</span>
            </button>
            <button
              type="button"
              className="pc-action"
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
        <div className="pc-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {paused && (
        <div className="pc-pause-overlay" data-testid="pause-overlay">
          <div className="pc-pause-chip">
            <span className="pc-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 管道旋转已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="pc-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="通关结算"
        >
          <div className="pc-confetti" aria-hidden="true">
            {DROPLET_PIECES.map((piece, pieceIndex) => (
              <span
                key={pieceIndex}
                style={{
                  left: `${piece.left}%`,
                  width: piece.size,
                  height: piece.size * 1.35,
                  backgroundColor: piece.color,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                }}
              />
            ))}
          </div>
          <div className="pc-win-card">
            <div className="pc-win-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="58" height="58">
                <defs>
                  <linearGradient id="pc-win-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#4de3ff" />
                    <stop offset="1" stopColor="#5ef0a8" />
                  </linearGradient>
                </defs>
                <path
                  d="M12 50h14V36h12V22h14"
                  fill="none"
                  stroke="url(#pc-win-gradient)"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="50" r="5" fill="#4de3ff" />
                <circle cx="52" cy="22" r="5" fill="#5ef0a8" />
              </svg>
            </div>
            <h2 className="pc-win-title">管道贯通！</h2>
            <p className="pc-win-sub">
              {result.levelName} · {rows}×{columns} · 提示 {result.hintsUsed} 次 · {result.moves} 步
            </p>
            <div className="pc-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{result.moves}</strong>
              </div>
            </div>
            <div className="pc-win-best" data-testid="win-best">
              <span>本关最佳</span>
              <span className="pc-tabular">{formatTime(result.bestMs)}</span>
            </div>
            {result.newBest && (
              <div className="pc-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>刷新了本关最快用时</span>
              </div>
            )}
            <div className="pc-win-actions">
              <button
                type="button"
                className="pc-win-btn is-primary"
                data-testid="win-next"
                onClick={handleNext}
              >
                下一关
              </button>
              <button
                type="button"
                className="pc-win-btn"
                data-testid="win-replay"
                onClick={handleReplay}
              >
                重玩本关
              </button>
              <button
                type="button"
                className="pc-text-btn"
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
