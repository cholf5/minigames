import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { JigsawSceneArt } from './JigsawScene';
import type { PauseController } from './JigsawGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  JigsawEngine,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  sanitizeBestScores,
  type BestRecord,
  type BestScores,
  type DifficultyId,
} from './engine';

const store = storage.game('jigsaw');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const MAX_CELL_PX = 168;
const HINT_HIGHLIGHT_MS = 900;
const RECORD_CUE_DELAY_MS = 460;
const SCENE_SIZE = 100;

const CONFETTI_COLORS = ['#fcd34d', '#5eead4', '#a78bfa', '#34d399', '#fef3c7', '#fb923c'];
const CONFETTI_PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 41 + 11) % 100,
  delay: ((index * 5) % 11) * 0.07,
  duration: 1.5 + ((index * 3) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 53) % 360,
}));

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
  tone: 'time' | 'moves' | 'placed';
}) {
  return (
    <div className="jg-stat">
      <div className="jg-stat-label">{label}</div>
      <div className={`jg-stat-value jg-stat-value--${tone}`} data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

export function JigsawApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new JigsawEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestScores, setBestScores] = useState<BestScores>(loadBestScores);
  const bestRef = useRef(bestScores);
  const [result, setResult] = useState<ResultState | null>(null);
  const [showRef, setShowRef] = useState(false);
  const [hinted, setHinted] = useState<{ a: number; b: number } | null>(null);
  const [, setTick] = useState(0);
  const [clock, setClock] = useState(nowMs);
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const hintTimerRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const rawId = useId();
  const sceneId = `jg-scene-${rawId.replace(/[^A-Za-z0-9_-]/g, '') || 'one'}`;

  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    clearHintTimer();
    if (recordTimerRef.current !== null) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }, [clearHintTimer]);

  // 测量可用区域，让 3×3～5×5 在任何容器里都能完整显示。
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

  // 平台暂停/恢复：冻结计时、锁定操作、清掉选中与提示高亮。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) {
        clearTimers();
        setHinted(null);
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

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => clearTimers, [clearTimers]);

  const finishRun = useCallback(
    (moves: number, timeMs: number) => {
      const difficultyId = engine.difficulty.id;
      const evaluation = evaluateRun(bestRef.current[difficultyId], { moves, timeMs });
      const nextBest: BestScores = { ...bestRef.current, [difficultyId]: evaluation.record };
      bestRef.current = nextBest;
      setBestScores(nextBest);
      store.set(BEST_KEY, nextBest);
      setHinted(null);
      setResult({
        difficulty: difficultyId,
        moves,
        timeMs,
        record: evaluation.record,
        newBestMoves: evaluation.newBestMoves,
        newBestTime: evaluation.newBestTime,
      });
      sound.play('win');
      if (evaluation.newBestMoves || evaluation.newBestTime) {
        if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
        recordTimerRef.current = window.setTimeout(() => {
          recordTimerRef.current = null;
          sound.play('powerup');
        }, RECORD_CUE_DELAY_MS);
      }
    },
    [engine],
  );

  const attemptSelect = useCallback(
    (slot: number) => {
      if (paused) return;
      const now = nowMs();
      setClock(now);
      const outcome = engine.select(slot, now);
      if (outcome.kind === 'noop') return;

      if (outcome.kind === 'selected') {
        sound.play('select');
      } else if (outcome.kind === 'deselected') {
        sound.play('click');
      } else {
        clearHintTimer();
        setHinted(null);
        if (outcome.won) {
          finishRun(outcome.moves, outcome.elapsedMs);
        } else {
          sound.play(outcome.placedDelta > 0 ? 'match' : 'move');
        }
      }
      setTick((tick) => tick + 1);
    },
    [paused, engine, clearHintTimer, finishRun],
  );

  const giveHint = useCallback(() => {
    if (paused) return;
    const now = nowMs();
    setClock(now);
    const outcome = engine.hint(now);
    if (!outcome) return;

    sound.play('tick');
    clearHintTimer();
    setHinted({ a: outcome.a, b: outcome.b });
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHinted(null);
    }, HINT_HIGHLIGHT_MS);
    if (outcome.won) finishRun(outcome.moves, outcome.elapsedMs);
    setTick((tick) => tick + 1);
  }, [paused, engine, clearHintTimer, finishRun]);

  const restart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    engine.reset();
    setResult(null);
    setHinted(null);
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, [paused, engine, clearTimers]);

  const changeDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === engine.difficulty.id) return;
      sound.play('select');
      clearTimers();
      engine.setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setResult(null);
      setHinted(null);
      setClock(nowMs());
      setTick((tick) => tick + 1);
    },
    [paused, engine, clearTimers],
  );

  const pickDifficulty = useCallback(
    (id: DifficultyId) => {
      if (id === engine.difficulty.id) {
        restart();
        return;
      }
      changeDifficulty(id);
    },
    [engine, restart, changeDifficulty],
  );

  const toggleReference = useCallback(() => {
    sound.play('click');
    setShowRef((value) => !value);
  }, []);

  const dismissResult = useCallback(() => {
    if (!result) return;
    sound.play('click');
    setResult(null);
  }, [result]);

  // 键盘：R 新局，H 提示，1/2/3 切换难度，Esc 关闭结算。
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

      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        restart();
        return;
      }
      if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        giveHint();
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
  }, [restart, giveHint, changeDifficulty, dismissResult, result]);

  const def = engine.difficulty;
  const size = def.size;
  const total = size * size;

  const stageW = wrapSize.width > 0 ? wrapSize.width : 300;
  const stageH = wrapSize.height > 0 ? wrapSize.height : 300;
  const usable = Math.max(120, Math.min(stageW, stageH) - 2);
  const gap = Math.max(2, Math.min(6, Math.round(usable * 0.012)));
  const edge = Math.max(4, gap * 2);
  const rawCell = Math.floor((usable - edge * 2 - gap * (size - 1)) / size);
  const cell = Math.max(22, Math.min(MAX_CELL_PX, rawCell));
  const stride = cell + gap;
  const boardPx = cell * size + gap * (size - 1) + edge * 2;
  const radius = Math.max(4, Math.round(cell * 0.1));
  const unit = SCENE_SIZE / size;
  const innerPx = boardPx - edge * 2;
  const placed = engine.placedCount;
  const elapsedMs = engine.elapsed(clock);
  const best = bestScores[difficulty];
  const bestMovesText = best?.bestMoves != null ? `${best.bestMoves} 步` : '—';
  const bestTimeText = best?.bestTimeMs != null ? formatTime(best.bestTimeMs) : '—';
  const hintsLeft = engine.hintsLeft;

  return (
    <div ref={rootRef} className="jg-root">
      <svg className="jg-sprite" aria-hidden="true" focusable="false">
        <defs>
          <symbol id={sceneId} viewBox="0 0 100 100">
            <JigsawSceneArt />
          </symbol>
        </defs>
      </svg>

      <div className="jg-layout">
        <aside className="jg-panel">
          <div className="jg-head">
            <div className="jg-title-block">
              <h1 className="jg-title">拼图大师</h1>
              <span className="jg-sub">
                {def.label} · {size}×{size} · {total} 块
              </span>
            </div>
            <button
              type="button"
              className="jg-action"
              data-testid="restart"
              onClick={restart}
              title="重新打乱（R）"
              aria-label="重新打乱新局"
            >
              <span className="jg-action-icon" aria-hidden="true">
                ⟳
              </span>
              新局
            </button>
          </div>

          <div className="jg-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" tone="time" />
            <Stat label="步数" value={String(engine.moves)} testId="moves" tone="moves" />
            <Stat label="已拼" value={`${placed}/${total}`} testId="placed" tone="placed" />
          </div>

          <div className="jg-difficulty" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="jg-diff-btn"
                aria-pressed={difficulty === item.id}
                data-testid={`difficulty-${item.id}`}
                onClick={() => changeDifficulty(item.id)}
              >
                <span>{item.label}</span>
                <span className="jg-diff-size" aria-hidden="true">
                  {item.size}×{item.size}
                </span>
              </button>
            ))}
          </div>

          <div className="jg-tools">
            <button
              type="button"
              className="jg-tool"
              aria-pressed={showRef}
              data-testid="reference-toggle"
              onClick={toggleReference}
              title="在棋盘上叠加半透明原图"
            >
              <span className="jg-tool-icon" aria-hidden="true">
                ◐
              </span>
              参考图
            </button>
            <button
              type="button"
              className="jg-tool jg-tool--hint"
              data-testid="hint"
              onClick={giveHint}
              disabled={paused || hintsLeft <= 0}
              title="交换一对明显错位的图块（H）"
            >
              <span className="jg-tool-icon" aria-hidden="true">
                ✦
              </span>
              提示
              <span className="jg-tool-badge" data-testid="hints-left">
                {hintsLeft}
              </span>
            </button>
          </div>

          <div className="jg-best" data-testid="best-line">
            <span className="jg-best-label">最佳</span>
            <span className="jg-best-value" data-testid="best-moves">
              {bestMovesText}
            </span>
            <span className="jg-best-dot" aria-hidden="true">
              ·
            </span>
            <span className="jg-best-value" data-testid="best-time">
              {bestTimeText}
            </span>
          </div>

          <p className="jg-tip">
            点一块，再点另一块交换 · <kbd>R</kbd> 新局 · <kbd>H</kbd> 提示
          </p>
          <p className="jg-sr-only" role="status" aria-live="polite">
            已拼 {placed}/{total} 块，{engine.moves} 步
          </p>
        </aside>

        <div ref={stageRef} className="jg-stage">
          <div
            key={`${difficulty}-${engine.round}`}
            className={`jg-board${result ? ' is-won' : ''}`}
            style={{ width: boardPx, height: boardPx }}
            role="group"
            aria-label={`${def.label}难度，${size} 行 ${size} 列拼图`}
            data-testid="board"
          >
            {engine.board.map((piece, slot) => {
              const slotRow = Math.floor(slot / size);
              const slotCol = slot % size;
              const pieceRow = Math.floor(piece / size);
              const pieceCol = piece % size;
              const isPlaced = piece === slot;
              const isSelected = engine.selected === slot;
              const isHinted = hinted !== null && (hinted.a === slot || hinted.b === slot);
              const classes = [
                'jg-piece',
                isPlaced ? 'is-placed' : '',
                isSelected ? 'is-selected' : '',
                isHinted ? 'is-hinted' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={piece}
                  type="button"
                  className={classes}
                  style={{
                    width: cell,
                    height: cell,
                    borderRadius: radius,
                    transform: `translate3d(${edge + slotCol * stride}px, ${
                      edge + slotRow * stride
                    }px, 0)`,
                  }}
                  data-testid="piece"
                  data-piece={piece}
                  data-slot={slot}
                  data-placed={isPlaced ? 'true' : 'false'}
                  aria-pressed={isSelected}
                  aria-label={`第 ${slotRow + 1} 行第 ${slotCol + 1} 列，图块 ${
                    piece + 1
                  }${isPlaced ? '，已归位' : ''}`}
                  onClick={() => attemptSelect(slot)}
                >
                  <svg
                    className="jg-piece-art"
                    viewBox={`${pieceCol * unit} ${pieceRow * unit} ${unit} ${unit}`}
                    aria-hidden="true"
                    focusable="false"
                  >
                    <use href={`#${sceneId}`} x="0" y="0" width="100" height="100" />
                  </svg>
                </button>
              );
            })}

            {showRef && (
              <svg
                className="jg-ghost"
                viewBox="0 0 100 100"
                aria-hidden="true"
                data-testid="reference-ghost"
                style={{ left: edge, top: edge, width: innerPx, height: innerPx }}
              >
                <use href={`#${sceneId}`} x="0" y="0" width="100" height="100" />
              </svg>
            )}

            {paused && (
              <div className="jg-pause-overlay" data-testid="pause-overlay">
                <div className="jg-pause-chip">
                  <span className="jg-pause-icon" aria-hidden="true">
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
          className="jg-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="拼图完成结算"
        >
          <div className="jg-confetti" aria-hidden="true">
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
          <div className="jg-win-card">
            <div className="jg-win-burst" aria-hidden="true">
              ✦
            </div>
            <h2 className="jg-win-title">拼好了！</h2>
            <p className="jg-win-sub">
              {getDifficulty(result.difficulty).label}难度 · {getDifficulty(result.difficulty).size}
              ×{getDifficulty(result.difficulty).size} ·{' '}
              {getDifficulty(result.difficulty).size * getDifficulty(result.difficulty).size} 块
            </p>
            <div className="jg-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{result.moves}</strong>
              </div>
            </div>
            <div className="jg-win-best" data-testid="win-best">
              <span>最佳纪录</span>
              <span className="jg-win-best-value">
                {result.record.bestMoves ?? '—'} 步 ·{' '}
                {result.record.bestTimeMs !== null ? formatTime(result.record.bestTimeMs) : '—'}
              </span>
            </div>
            {(result.newBestMoves || result.newBestTime) && (
              <div className="jg-win-records" data-testid="new-record">
                <span className="jg-record-badge">★ 新纪录</span>
                {result.newBestMoves && <span className="jg-record-detail">最少步数</span>}
                {result.newBestTime && <span className="jg-record-detail">最短用时</span>}
              </div>
            )}
            <div className="jg-win-difficulty" role="group" aria-label="换难度再来">
              <span className="jg-win-difficulty-label">换难度</span>
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="jg-win-diff-btn"
                  aria-pressed={result.difficulty === item.id}
                  onClick={() => pickDifficulty(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="jg-win-actions">
              <button
                type="button"
                className="jg-win-primary"
                data-testid="again-btn"
                onClick={restart}
                autoFocus
              >
                再来一局
              </button>
              <button type="button" className="jg-win-secondary" onClick={dismissResult}>
                看看原图
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
