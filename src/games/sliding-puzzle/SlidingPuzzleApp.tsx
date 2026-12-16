import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SlidingPuzzleGame';
import {
  BLANK,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  SlidingPuzzleEngine,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  sanitizeBestScores,
  type BestRecord,
  type BestScores,
  type DifficultyId,
  type MoveDirection,
  type MoveResult,
} from './engine';

const store = storage.game('sliding-puzzle');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const MAX_CELL_PX = 146;
const NUDGE_MS = 320;
const RECORD_CUE_DELAY_MS = 460;

const DIRECTION_KEYS: Record<string, MoveDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

const CONFETTI_COLORS = ['#fcd34d', '#fbbf24', '#5eead4', '#34d399', '#fef3c7', '#fb923c'];
const CONFETTI_PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 37 + 13) % 100,
  delay: ((index * 5) % 11) * 0.07,
  duration: 1.5 + ((index * 3) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 53) % 360,
}));

interface TileTint {
  '--tile-a': string;
  '--tile-b': string;
  '--tile-c': string;
}

type TileStyle = CSSProperties & TileTint;

function nowMs(): number {
  return Date.now();
}

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestScores(): BestScores {
  return sanitizeBestScores(store.get<unknown>(BEST_KEY, {}));
}

/** 每个数字一块釉面砖：暖琥珀色系，按数值做细微色相变化。 */
function tileTint(value: number): TileTint {
  const hue = 24 + ((value * 13) % 6) * 4;
  const light = 74 + ((value * 7) % 3) * 3;
  return {
    '--tile-a': `hsl(${hue} 100% ${light}%)`,
    '--tile-b': `hsl(${hue + 6} 92% 60%)`,
    '--tile-c': `hsl(${hue + 12} 82% 44%)`,
  };
}

interface ResultState {
  difficulty: DifficultyId;
  moves: number;
  timeMs: number;
  record: BestRecord;
  newBestMoves: boolean;
  newBestTime: boolean;
}

function Stat({
  label,
  value,
  testId,
  tone,
}: {
  label: string;
  value: string;
  testId: string;
  tone: 'time' | 'moves' | 'correct';
}) {
  return (
    <div className="sp-stat">
      <div className="sp-stat-label">{label}</div>
      <div className={`sp-stat-value sp-stat-value--${tone}`} data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

export function SlidingPuzzleApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new SlidingPuzzleEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestScores, setBestScores] = useState<BestScores>(loadBestScores);
  const bestRef = useRef(bestScores);
  const [result, setResult] = useState<ResultState | null>(null);
  const [nudged, setNudged] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const [clock, setClock] = useState(nowMs);
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const nudgeTimerRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (nudgeTimerRef.current !== null) {
      window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = null;
    }
    if (recordTimerRef.current !== null) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }, []);

  // 测量棋盘区域，让 3×3～5×5 都随容器自适应且不产生页面滚动。
  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;
    const measure = () => {
      const width = Math.floor(stage.clientWidth);
      const height = Math.floor(stage.clientHeight);
      setWrapSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // 把平台暂停/恢复接到引擎：计时冻结、操作锁定。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) {
        clearTimers();
        setNudged(null);
        engine.pause(now);
      } else {
        engine.resume(now);
      }
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine, clearTimers]);

  const running = !paused && engine.status === 'playing' && engine.startedAt !== null;

  // 只有计时真正走动时才刷新，避免空闲时反复渲染。
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => clearTimers, [clearTimers]);

  const nudge = useCallback((index: number) => {
    if (nudgeTimerRef.current !== null) window.clearTimeout(nudgeTimerRef.current);
    setNudged(null);
    nudgeTimerRef.current = window.setTimeout(() => {
      setNudged(index);
      nudgeTimerRef.current = window.setTimeout(() => {
        setNudged(null);
        nudgeTimerRef.current = null;
      }, NUDGE_MS);
    }, 16);
  }, []);

  const applyOutcome = useCallback(
    (outcome: MoveResult) => {
      if (outcome.kind === 'noop') return;

      sound.play(outcome.correct ? 'bounce' : 'move');

      if (outcome.won) {
        const difficultyId = engine.difficulty.id;
        const evaluation = evaluateRun(bestRef.current[difficultyId], {
          moves: outcome.moves,
          timeMs: outcome.elapsedMs,
        });
        const nextBest: BestScores = { ...bestRef.current, [difficultyId]: evaluation.record };
        bestRef.current = nextBest;
        setBestScores(nextBest);
        store.set(BEST_KEY, nextBest);
        setNudged(null);
        setResult({
          difficulty: difficultyId,
          moves: outcome.moves,
          timeMs: outcome.elapsedMs,
          record: evaluation.record,
          newBestMoves: evaluation.newBestMoves,
          newBestTime: evaluation.newBestTime,
        });
        sound.play('win');
        if (evaluation.newBestMoves || evaluation.newBestTime) {
          recordTimerRef.current = window.setTimeout(() => {
            recordTimerRef.current = null;
            sound.play('powerup');
          }, RECORD_CUE_DELAY_MS);
        }
      }

      setTick((tick) => tick + 1);
    },
    [engine],
  );

  const attemptMove = useCallback(
    (index: number) => {
      if (paused) return;
      const now = nowMs();
      setClock(now);
      const outcome = engine.move(index, now);
      if (outcome.kind === 'noop') {
        if (outcome.reason === 'blocked') nudge(index);
        return;
      }
      applyOutcome(outcome);
    },
    [paused, engine, nudge, applyOutcome],
  );

  const attemptDirection = useCallback(
    (direction: MoveDirection) => {
      if (paused) return;
      const now = nowMs();
      setClock(now);
      const outcome = engine.moveByDirection(direction, now);
      if (outcome.kind === 'noop') return;
      applyOutcome(outcome);
    },
    [paused, engine, applyOutcome],
  );

  const restart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    engine.reset();
    setResult(null);
    setNudged(null);
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, [paused, engine, clearTimers]);

  const changeDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      sound.play('select');
      clearTimers();
      engine.setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setResult(null);
      setNudged(null);
      setClock(nowMs());
      setTick((tick) => tick + 1);
    },
    [paused, difficulty, engine, clearTimers],
  );

  const dismissResult = useCallback(() => {
    if (!result) return;
    sound.play('click');
    setResult(null);
  }, [result]);

  // 键盘：方向键 / WASD 移动滑块，R 打乱新局，1/2/3 切难度，Esc 关闭结算。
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

      const direction = DIRECTION_KEYS[event.key];
      if (direction) {
        event.preventDefault();
        attemptDirection(direction);
        return;
      }

      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        restart();
        return;
      }

      if (event.key === 'Escape' && result) {
        event.preventDefault();
        dismissResult();
        return;
      }

      const digit = ['1', '2', '3'].indexOf(event.key);
      if (digit >= 0) {
        const next = DIFFICULTIES[digit];
        if (next) {
          event.preventDefault();
          changeDifficulty(next.id);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [attemptDirection, restart, changeDifficulty, dismissResult, result]);

  const def = engine.difficulty;
  const size = def.size;
  const tileCount = size * size - 1;

  const stageW = wrapSize.width > 0 ? wrapSize.width : 300;
  const stageH = wrapSize.height > 0 ? wrapSize.height : 300;
  const gap = Math.max(4, Math.min(10, Math.round(Math.min(stageW, stageH) * 0.02)));
  const usable = Math.max(140, Math.min(stageW, stageH) - 10);
  const cell = Math.max(22, Math.min(MAX_CELL_PX, Math.floor((usable - gap * (size + 1)) / size)));
  const boardPx = cell * size + gap * (size + 1);
  const stride = cell + gap;
  const radius = Math.max(6, Math.round(cell * 0.16));
  const fontSize = Math.max(12, Math.round(cell * 0.44));
  const centerOf = (index: number) => ({
    x: gap + (index % size) * stride,
    y: gap + Math.floor(index / size) * stride,
  });

  const elapsedMs = engine.elapsed(clock);
  const best = bestScores[difficulty];
  const bestMovesText = best?.bestMoves != null ? `${best.bestMoves} 步` : '—';
  const bestTimeText = best?.bestTimeMs != null ? formatTime(best.bestTimeMs) : '—';
  const resultSize = result ? getDifficulty(result.difficulty).size : size;

  return (
    <div ref={rootRef} className="sp-root">
      <div className="sp-layout">
        <aside className="sp-panel">
          <div className="sp-head">
            <div className="sp-title-block">
              <h1 className="sp-title">滑块拼图</h1>
              <span className="sp-sub">
                {def.label} · {size}×{size}
              </span>
            </div>
            <button
              type="button"
              className="sp-action"
              data-testid="restart"
              onClick={restart}
              title="重新打乱（R）"
              aria-label="重新打乱新局"
            >
              <span className="sp-action-icon" aria-hidden="true">
                ⟳
              </span>
              打乱新局
            </button>
          </div>

          <div className="sp-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" tone="time" />
            <Stat label="步数" value={String(engine.moves)} testId="moves" tone="moves" />
            <Stat
              label="归位"
              value={`${engine.correctCount}/${tileCount}`}
              testId="correct"
              tone="correct"
            />
          </div>

          <div className="sp-difficulty" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="sp-diff-btn"
                aria-pressed={difficulty === item.id}
                data-testid={`difficulty-${item.id}`}
                onClick={() => changeDifficulty(item.id)}
              >
                <span>{item.label}</span>
                <span className="sp-diff-size" aria-hidden="true">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="sp-best" data-testid="best-line">
            <span className="sp-best-label">最佳</span>
            <span className="sp-best-value" data-testid="best-moves">
              {bestMovesText}
            </span>
            <span className="sp-best-dot" aria-hidden="true">
              ·
            </span>
            <span className="sp-best-value" data-testid="best-time">
              {bestTimeText}
            </span>
          </div>

          <p className="sp-tip">
            点击空格旁的滑块，或用 <kbd>↑</kbd>
            <kbd>↓</kbd>
            <kbd>←</kbd>
            <kbd>→</kbd> 把它推进空格 · <kbd>R</kbd> 打乱
          </p>
          <p className="sp-sr-only" role="status" aria-live="polite">
            {engine.moves} 步，已归位 {engine.correctCount} 块
          </p>
        </aside>

        <div ref={stageRef} className="sp-stage">
          <div
            key={`${difficulty}-${engine.round}`}
            className={`sp-board${result ? ' is-won' : ''}`}
            style={{ width: boardPx, height: boardPx }}
            role="group"
            aria-label={`${def.label}难度，${size} 行 ${size} 列滑块拼图`}
            data-testid="board"
          >
            {Array.from({ length: size * size }, (_, index) => {
              const pos = centerOf(index);
              const blank = index === engine.blankIndex;
              return (
                <span
                  key={`slot-${index}`}
                  className={`sp-slot${blank ? ' is-blank' : ''}`}
                  aria-hidden="true"
                  style={{
                    width: cell,
                    height: cell,
                    borderRadius: radius,
                    transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
                  }}
                />
              );
            })}

            {engine.tiles.map((value, index) => {
              if (value === BLANK) return null;
              const pos = centerOf(index);
              const correct = value === index + 1;
              const movable = engine.canMove(index);
              const row = Math.floor(index / size) + 1;
              const col = (index % size) + 1;
              const style: TileStyle = {
                width: cell,
                height: cell,
                borderRadius: radius,
                fontSize,
                transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
                ...tileTint(value),
              };
              return (
                <button
                  key={value}
                  type="button"
                  className={`sp-tile${correct ? ' is-correct' : ''}${
                    movable ? ' is-movable' : ''
                  }${nudged === index ? ' is-nudged' : ''}`}
                  style={style}
                  data-testid="tile"
                  data-value={value}
                  data-index={index}
                  data-correct={correct ? 'true' : 'false'}
                  aria-label={`数字 ${value}，第 ${row} 行第 ${col} 列${correct ? '，已归位' : ''}`}
                  aria-disabled={!movable}
                  onClick={() => attemptMove(index)}
                >
                  <span className="sp-tile-value">{value}</span>
                  {correct && (
                    <span className="sp-tile-mark" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}

            {paused && (
              <div className="sp-pause-overlay" data-testid="pause-overlay">
                <div className="sp-pause-chip">
                  <span className="sp-pause-icon" aria-hidden="true">
                    ❚❚
                  </span>
                  <span>已暂停 · 计时与操作已冻结</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {result && (
        <div
          className="sp-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="sp-confetti" aria-hidden="true">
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
          <div className="sp-win-card">
            <div className="sp-win-burst" aria-hidden="true">
              ★
            </div>
            <h2 className="sp-win-title">全部归位！</h2>
            <p className="sp-win-sub">
              {getDifficulty(result.difficulty).label}难度 · {resultSize}×{resultSize} ·{' '}
              {resultSize * resultSize - 1} 块滑块
            </p>
            <div className="sp-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{result.moves}</strong>
              </div>
            </div>
            <div className="sp-win-best" data-testid="win-best">
              <span>最佳纪录</span>
              <span className="sp-win-best-value">
                {result.record.bestMoves ?? '—'} 步 ·{' '}
                {result.record.bestTimeMs !== null ? formatTime(result.record.bestTimeMs) : '—'}
              </span>
            </div>
            {(result.newBestMoves || result.newBestTime) && (
              <div className="sp-win-records" data-testid="new-record">
                <span className="sp-record-badge">★ 新纪录</span>
                {result.newBestMoves && <span className="sp-record-detail">最少步数</span>}
                {result.newBestTime && <span className="sp-record-detail">最短用时</span>}
              </div>
            )}
            <div className="sp-win-actions">
              <button
                type="button"
                className="sp-win-primary"
                data-testid="again-btn"
                onClick={restart}
                autoFocus
              >
                再来一局
              </button>
              <button type="button" className="sp-win-secondary" onClick={dismissResult}>
                看看棋盘
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
