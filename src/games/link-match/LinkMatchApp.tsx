import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { linkMatchCompletedEvent } from '../milestoneEvents';
import { linkMatchSelectCue } from '../soundCues';
import type { PauseController } from './LinkMatchGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  LinkEngine,
  evaluateTimeBest,
  formatCountdown,
  formatElapsed,
  isDifficultyId,
  sanitizeBestTimes,
  type BestTimes,
  type DifficultyId,
  type PathPoint,
  type Pos,
} from './engine';
import { SymbolGlyph } from './SymbolGlyph';
import { getSymbol, getSymbolLabel } from './symbols';

function nowMs(): number {
  return Date.now();
}

const store = storage.game('link-match');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

/** Width of the empty outer ring around the playable field, in cell units. */
const RING = 0.58;
const MAX_CELL = 74;
const PATH_EFFECT_MS = 520;
const INVALID_MS = 440;
const HINT_MS = 2600;
const TOAST_MS = 1700;
const SHUFFLE_FLASH_MS = 460;

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

function posKey(row: number, col: number): string {
  return `${row},${col}`;
}

type ToastTone = 'info' | 'warn' | 'error';

interface ToastState {
  id: number;
  tone: ToastTone;
  text: string;
}

interface MatchEffect {
  id: number;
  a: Pos;
  b: Pos;
  symbol: string;
  path: PathPoint[];
}

interface InvalidState {
  id: number;
  keys: Set<string>;
}

interface HintState {
  id: number;
  keys: Set<string>;
}

interface WinResult {
  kind: 'win';
  difficulty: DifficultyId;
  elapsedMs: number;
  hintsLeft: number;
  bestTimeMs: number;
  isNewBest: boolean;
}

interface LoseResult {
  kind: 'lose';
  difficulty: DifficultyId;
  remaining: number;
  bestTimeMs: number | null;
}

type ResultState = WinResult | LoseResult;

const CONFETTI_COLORS = ['#fde047', '#34d399', '#38bdf8', '#fb7185', '#a78bfa', '#fdba74'];
const CONFETTI_PIECES = Array.from({ length: 28 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.45 + ((index * 3) % 5) * 0.17,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 47) % 360,
}));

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
    <div className="link-stat">
      <div className="link-stat-label">{label}</div>
      <div className={`link-stat-value ${accent}`} data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

export function LinkMatchApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new LinkEngine({ difficulty: loadDifficulty(), now: nowMs() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const bestRef = useRef(bestTimes);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  const [invalid, setInvalid] = useState<InvalidState | null>(null);
  const [effects, setEffects] = useState<MatchEffect[]>([]);
  const [shuffling, setShuffling] = useState(false);
  const [, setTick] = useState(0);
  const [clock, setClock] = useState<number>(() => nowMs());
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });

  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const invalidTimerRef = useRef<number | null>(null);
  const shuffleTimerRef = useRef<number | null>(null);
  const effectTimersRef = useRef<Set<number>>(new Set());
  const lostPlayedRef = useRef(false);
  const seqRef = useRef(0);

  const nextId = useCallback(() => {
    seqRef.current += 1;
    return seqRef.current;
  }, []);

  const clearEffectTimers = useCallback(() => {
    for (const timer of effectTimersRef.current) window.clearTimeout(timer);
    effectTimersRef.current.clear();
  }, []);

  const clearTimers = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    if (invalidTimerRef.current !== null) {
      window.clearTimeout(invalidTimerRef.current);
      invalidTimerRef.current = null;
    }
    if (shuffleTimerRef.current !== null) {
      window.clearTimeout(shuffleTimerRef.current);
      shuffleTimerRef.current = null;
    }
    clearEffectTimers();
  }, [clearEffectTimers]);

  // Measure the flexible board area so the board always fits the container.
  useEffect(() => {
    const root = rootRef.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const measure = () => {
      const width = Math.floor(wrap.clientWidth);
      const height = Math.floor(wrap.clientHeight);
      setWrapSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const finishAsLost = useCallback(() => {
    if (engine.status !== 'lost') return;
    if (!lostPlayedRef.current) {
      lostPlayedRef.current = true;
      sound.play('lose');
    }
    clearTimers();
    setToast(null);
    setHint(null);
    setInvalid(null);
    setEffects([]);
    setShuffling(false);
    const def = engine.difficulty;
    setResult({
      kind: 'lose',
      difficulty: def.id,
      remaining: engine.remainingCount,
      bestTimeMs: bestRef.current[def.id] ?? null,
    });
  }, [engine, clearTimers]);

  const finishIfLost = useCallback(() => {
    if (engine.status !== 'lost') return false;
    finishAsLost();
    return true;
  }, [engine, finishAsLost]);

  // Connect platform pause/resume to the engine so the countdown and selection freeze.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) {
        engine.pause(now);
        clearTimers();
        setToast(null);
        setHint(null);
        setInvalid(null);
        setEffects([]);
        setShuffling(false);
      } else {
        engine.resume(now);
      }
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return () => {
      unsubscribe();
    };
  }, [controller, engine, clearTimers]);

  // Tick the countdown only while the round is actively playing.
  const playing = !paused && engine.status === 'playing';
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const now = nowMs();
      setClock(now);
      if (engine.tick(now)) finishAsLost();
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, engine, finishAsLost]);

  // Release every timer when the game unmounts.
  useEffect(() => () => clearTimers(), [clearTimers]);

  const showToast = useCallback(
    (tone: ToastTone, text: string, duration = TOAST_MS) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      const id = nextId();
      setToast({ id, tone, text });
      if (duration > 0) {
        toastTimerRef.current = window.setTimeout(() => {
          toastTimerRef.current = null;
          setToast((current) => (current && current.id === id ? null : current));
        }, duration);
      }
    },
    [nextId],
  );

  const flashShuffle = useCallback(() => {
    setShuffling(true);
    if (shuffleTimerRef.current !== null) window.clearTimeout(shuffleTimerRef.current);
    shuffleTimerRef.current = window.setTimeout(() => {
      shuffleTimerRef.current = null;
      setShuffling(false);
    }, SHUFFLE_FLASH_MS);
  }, []);

  const clearHint = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    setHint(null);
  }, []);

  const restartWith = useCallback(
    (id: DifficultyId, persistDifficulty: boolean) => {
      if (paused) return;
      sound.play('click');
      lostPlayedRef.current = false;
      clearTimers();
      const now = nowMs();
      if (id === engine.difficulty.id) engine.reset(now);
      else engine.setDifficulty(id, now);
      if (persistDifficulty) store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setClock(now);
      setResult(null);
      setToast(null);
      setHint(null);
      setInvalid(null);
      setEffects([]);
      setShuffling(false);
      setTick((tick) => tick + 1);
    },
    [paused, engine, clearTimers],
  );

  const restart = useCallback(() => {
    restartWith(engine.difficulty.id, false);
  }, [restartWith, engine]);

  const changeDifficulty = (id: DifficultyId) => {
    if (paused || id === difficulty) return;
    restartWith(id, true);
  };

  // Keyboard shortcut: R restarts the current board.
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
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [restart]);

  const handleTileClick = (pos: Pos) => {
    if (paused || result || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const outcome = engine.select(pos, now);

    if (outcome.kind === 'noop') {
      if (outcome.reason === 'timeout') finishAsLost();
      return;
    }

    const cue = linkMatchSelectCue(outcome);
    if (cue) sound.play(cue);

    if (outcome.kind === 'first') {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast(null);
      setInvalid(null);
      clearHint();
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'deselect') {
      setInvalid(null);
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'invalid') {
      clearHint();
      const id = nextId();
      setInvalid({
        id,
        keys: new Set([
          posKey(outcome.first.row, outcome.first.col),
          posKey(outcome.second.row, outcome.second.col),
        ]),
      });
      if (invalidTimerRef.current !== null) window.clearTimeout(invalidTimerRef.current);
      invalidTimerRef.current = window.setTimeout(() => {
        invalidTimerRef.current = null;
        setInvalid(null);
      }, INVALID_MS);
      showToast(
        'error',
        outcome.reason === 'mismatch' ? '图案不同，换一对试试' : '路径被挡住啦，最多拐两个弯',
        1500,
      );
      setTick((tick) => tick + 1);
      return;
    }

    // Match: animate the linking path and vanish the two tiles.
    setInvalid(null);
    clearHint();
    const effectId = nextId();
    const effect: MatchEffect = {
      id: effectId,
      a: outcome.a,
      b: outcome.b,
      symbol: outcome.symbol,
      path: outcome.path,
    };
    setEffects((list) => [...list, effect]);
    const timerId = window.setTimeout(() => {
      effectTimersRef.current.delete(timerId);
      setEffects((list) => list.filter((item) => item.id !== effectId));
    }, PATH_EFFECT_MS);
    effectTimersRef.current.add(timerId);

    if (outcome.won) {
      const def = engine.difficulty;
      achievements.reportGameEvent(linkMatchCompletedEvent(def.id));
      const evaluation = evaluateTimeBest(bestRef.current[def.id], outcome.elapsedMs);
      const nextBest: BestTimes = { ...bestRef.current, [def.id]: evaluation.bestTimeMs };
      bestRef.current = nextBest;
      setBestTimes(nextBest);
      store.set(BEST_KEY, nextBest);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast(null);
      setResult({
        kind: 'win',
        difficulty: def.id,
        elapsedMs: outcome.elapsedMs,
        hintsLeft: engine.hintsRemaining,
        bestTimeMs: evaluation.bestTimeMs,
        isNewBest: evaluation.isNewBest,
      });
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.autoShuffled) {
      flashShuffle();
      showToast('warn', '没有可消除的牌了，已自动洗牌', 2000);
    }
    setTick((tick) => tick + 1);
  };

  const handleHint = () => {
    if (paused || result || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const move = engine.hint(now);
    if (finishIfLost()) return;
    if (!move) {
      if (engine.hintsRemaining <= 0) showToast('warn', '提示次数已用完', 1400);
      return;
    }
    sound.play('tick');
    const id = nextId();
    setHint({
      id,
      keys: new Set([posKey(move.a.row, move.a.col), posKey(move.b.row, move.b.col)]),
    });
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHint(null);
    }, HINT_MS);
    showToast('info', `已高亮一对可消除的牌 · 剩余提示 ${engine.hintsRemaining} 次`, 1600);
    setTick((tick) => tick + 1);
  };

  const handleShuffle = () => {
    if (paused || result || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const ok = engine.shuffle(now);
    if (finishIfLost()) return;
    if (!ok) return;
    sound.play('move');
    clearHint();
    setInvalid(null);
    flashShuffle();
    showToast('info', '已重新打乱剩余牌面', 1500);
    setTick((tick) => tick + 1);
  };

  const def = engine.difficulty;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 280;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 260;
  const availW = Math.max(40, wrapW - 4);
  const availH = Math.max(40, wrapH - 4);
  const cell = Math.max(
    14,
    Math.min(MAX_CELL, availW / (def.cols + 2 * RING), availH / (def.rows + 2 * RING)),
  );
  const boardW = cell * (def.cols + 2 * RING);
  const boardH = cell * (def.rows + 2 * RING);
  const fieldRadius = Math.max(8, cell * 0.24);
  const tileRadius = Math.max(4, cell * 0.2);
  const tileInset = Math.max(1.5, cell * 0.04);
  const stroke = Math.max(2.4, cell * 0.1);
  const halo = Math.max(5, cell * 0.24);

  const pointX = (padCol: number) => (RING + padCol - 0.5) * cell;
  const pointY = (padRow: number) => (RING + padRow - 0.5) * cell;

  const remainingMs = engine.remainingMs(clock);
  const ratio = engine.timeLimitMs > 0 ? remainingMs / engine.timeLimitMs : 0;
  const timerLevel = ratio <= 0.2 ? 'danger' : ratio <= 0.45 ? 'warn' : 'ok';
  const bestMs = bestTimes[difficulty] ?? null;
  const bestText = bestMs !== null ? formatElapsed(bestMs) : '—';
  const tiles = engine.tiles();
  const selected = engine.selected;
  const ended = engine.status !== 'playing' || result !== null;

  return (
    <div ref={rootRef} className="link-root">
      <div className="link-layout">
        <aside className="link-panel">
          <div className="link-heading">
            <h1 className="link-title">连连看</h1>
            <span className="link-badge">经典消除</span>
          </div>

          <div className="link-stats">
            <Stat
              label="倒计时"
              value={formatCountdown(remainingMs)}
              testId="time"
              accent={timerLevel === 'danger' ? 'text-rose-300' : 'text-teal-200'}
            />
            <Stat
              label="剩余牌"
              value={String(engine.remainingCount)}
              testId="remaining"
              accent="text-amber-200"
            />
            <Stat label="最佳用时" value={bestText} testId="best-time" accent="text-emerald-300" />
          </div>

          <div
            className="link-timer-track"
            role="progressbar"
            aria-label="剩余时间"
            aria-valuemin={0}
            aria-valuemax={Math.round(engine.timeLimitMs / 1000)}
            aria-valuenow={Math.ceil(remainingMs / 1000)}
            data-testid="timer-bar"
            data-level={timerLevel}
          >
            <div
              className="link-timer-fill"
              style={{ width: `${Math.max(0, Math.min(100, ratio * 100))}%` }}
            />
          </div>

          <div className="link-diff-row" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={difficulty === item.id}
                aria-label={`${item.label}难度 ${item.cols} 列 ${item.rows} 行`}
                data-testid={`difficulty-${item.id}`}
                disabled={paused}
                onClick={() => changeDifficulty(item.id)}
                className="link-diff-btn"
              >
                <span>{item.label}</span>
                <span className="link-diff-dims">
                  {item.cols}×{item.rows}
                </span>
              </button>
            ))}
          </div>

          <div className="link-actions">
            <button
              type="button"
              className="link-action-btn link-action-hint"
              data-testid="hint"
              disabled={paused || ended || engine.hintsRemaining <= 0}
              onClick={handleHint}
              title="高亮一对可消除的牌"
            >
              <span>提示</span>
              <span className="link-count" data-testid="hints-left">
                {engine.hintsRemaining}
              </span>
            </button>
            <button
              type="button"
              className="link-action-btn"
              data-testid="shuffle"
              disabled={paused || ended || engine.remainingCount < 2}
              onClick={handleShuffle}
              title="重新打乱剩余牌面"
            >
              洗牌
            </button>
            <button
              type="button"
              className="link-action-btn"
              data-testid="restart"
              disabled={paused}
              onClick={restart}
              title="重新开始（R）"
            >
              <span aria-hidden="true">↻</span>
              重新开始
            </button>
          </div>
        </aside>

        <div ref={wrapRef} className="link-board-wrap">
          <div
            className={`link-board${shuffling ? ' is-shuffling' : ''}`}
            data-testid="board"
            data-difficulty={def.id}
            data-cols={def.cols}
            data-rows={def.rows}
            aria-label={`${def.label}难度棋盘，${def.cols} 列 ${def.rows} 行`}
            style={{ width: boardW, height: boardH, borderRadius: Math.max(12, cell * 0.4) }}
          >
            <div
              className="link-field"
              style={{
                left: RING * cell,
                top: RING * cell,
                width: def.cols * cell,
                height: def.rows * cell,
                borderRadius: fieldRadius,
              }}
            >
              <div
                className="link-slots"
                style={{
                  gridTemplateColumns: `repeat(${def.cols}, ${cell}px)`,
                  gridTemplateRows: `repeat(${def.rows}, ${cell}px)`,
                }}
              >
                {Array.from({ length: def.rows * def.cols }, (_, index) => (
                  <span key={index} className="link-slot" />
                ))}
              </div>
            </div>

            {tiles.map(({ row, col, symbol }) => {
              const key = posKey(row, col);
              const isSelected = selected !== null && selected.row === row && selected.col === col;
              const isHint = hint !== null && hint.keys.has(key);
              const isInvalid = invalid !== null && invalid.keys.has(key);
              const sym = getSymbol(symbol);
              const state = isSelected
                ? 'selected'
                : isHint
                  ? 'hint'
                  : isInvalid
                    ? 'invalid'
                    : 'idle';
              const style = {
                left: (RING + col) * cell,
                top: (RING + row) * cell,
                width: cell,
                height: cell,
                '--tile-color': sym?.color ?? '#64748b',
                '--tile-tint': sym?.tint ?? '#f8f4e8',
                '--tile-radius': `${tileRadius}px`,
                '--tile-inset': `${tileInset}px`,
              } as CSSProperties;
              return (
                <button
                  key={`${engine.round}-${row}-${col}`}
                  type="button"
                  className={`link-tile${isSelected ? ' is-selected' : ''}${
                    isHint ? ' is-hint' : ''
                  }${isInvalid ? ' is-invalid' : ''}`}
                  style={style}
                  data-testid="tile"
                  data-row={row}
                  data-col={col}
                  data-symbol={symbol}
                  data-state={state}
                  aria-label={`${getSymbolLabel(symbol)}，第 ${row + 1} 行第 ${col + 1} 列${
                    isSelected ? '，已选中' : ''
                  }`}
                  aria-pressed={isSelected}
                  disabled={paused || ended}
                  onClick={() => handleTileClick({ row, col })}
                >
                  <span className="link-tile-face" aria-hidden="true">
                    <SymbolGlyph symbol={symbol} />
                  </span>
                </button>
              );
            })}

            {effects.map((effect) => (
              <span
                key={`ghost-${effect.id}`}
                className="link-vanish-layer"
                aria-hidden="true"
                style={{
                  left: RING * cell,
                  top: RING * cell,
                  width: def.cols * cell,
                  height: def.rows * cell,
                }}
              >
                {[effect.a, effect.b].map((pos, index) => {
                  const sym = getSymbol(effect.symbol);
                  const style = {
                    left: pos.col * cell,
                    top: pos.row * cell,
                    width: cell,
                    height: cell,
                    '--tile-color': sym?.color ?? '#64748b',
                    '--tile-tint': sym?.tint ?? '#f8f4e8',
                    '--tile-radius': `${tileRadius}px`,
                    '--tile-inset': `${tileInset}px`,
                  } as CSSProperties;
                  return (
                    <span
                      key={index}
                      className="link-tile link-vanish-tile"
                      style={style}
                      data-testid="vanish-tile"
                    >
                      <span className="link-tile-face">
                        <SymbolGlyph symbol={effect.symbol} />
                      </span>
                    </span>
                  );
                })}
              </span>
            ))}

            {effects.length > 0 && (
              <svg
                className="link-path-layer"
                width={boardW}
                height={boardH}
                viewBox={`0 0 ${boardW} ${boardH}`}
                aria-hidden="true"
                data-testid="path-layer"
              >
                {effects.map((effect) => {
                  const points = effect.path
                    .map(
                      (point) => `${pointX(point.col).toFixed(2)},${pointY(point.row).toFixed(2)}`,
                    )
                    .join(' ');
                  return (
                    <g key={effect.id}>
                      <polyline
                        points={points}
                        pathLength={1}
                        className="link-path-halo"
                        style={{ strokeWidth: halo }}
                      />
                      <polyline
                        points={points}
                        pathLength={1}
                        className="link-path-line"
                        style={{ strokeWidth: stroke }}
                      />
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {toast && (
            <div
              key={toast.id}
              className={`link-toast is-${toast.tone}`}
              role="status"
              aria-live="polite"
              data-testid="toast"
              data-tone={toast.tone}
            >
              {toast.text}
            </div>
          )}
        </div>
      </div>

      {paused && (
        <div className="link-pause-overlay" data-testid="pause-overlay">
          <div className="link-pause-chip">
            <span className="link-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 选牌已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className={`link-result-overlay${result.kind === 'win' ? ' is-win' : ' is-lose'}`}
          data-testid={result.kind === 'win' ? 'win-overlay' : 'lose-overlay'}
          role="dialog"
          aria-modal="true"
          aria-label={result.kind === 'win' ? '胜利结算' : '挑战失败'}
        >
          {result.kind === 'win' && (
            <div className="link-confetti" aria-hidden="true">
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
          )}
          <div className="link-result-card">
            <div
              className={`link-result-burst${result.kind === 'win' ? '' : ' is-lose'}`}
              aria-hidden="true"
            >
              {result.kind === 'win' ? '✦' : '⌛'}
            </div>
            {result.kind === 'win' ? (
              <>
                <h2 className="link-result-title">全部消除！</h2>
                <p className="link-result-sub">
                  {def.label}难度 · {def.cols}×{def.rows} · {def.pairs} 对牌
                </p>
                <div className="link-result-stats">
                  <div>
                    <span>用时</span>
                    <strong data-testid="win-time">{formatElapsed(result.elapsedMs)}</strong>
                  </div>
                  <div>
                    <span>剩余提示</span>
                    <strong>{result.hintsLeft}</strong>
                  </div>
                </div>
                <div className="link-result-best" data-testid="win-best">
                  <span>最佳用时</span>
                  <span className="tabular-nums">{formatElapsed(result.bestTimeMs)}</span>
                </div>
                {result.isNewBest && (
                  <div className="link-record-badge" data-testid="new-record">
                    ★ 新纪录 · 最短用时
                  </div>
                )}
                <button
                  type="button"
                  className="link-result-btn"
                  data-testid="again-btn"
                  onClick={restart}
                >
                  再来一局
                </button>
              </>
            ) : (
              <>
                <h2 className="link-result-title">时间到！</h2>
                <p className="link-result-sub">
                  {def.label}难度 · 还剩{' '}
                  <span data-testid="lose-remaining">{result.remaining}</span> 张牌未消除
                </p>
                <div className="link-result-best" data-testid="lose-best">
                  <span>本难度最佳用时</span>
                  <span className="tabular-nums">
                    {result.bestTimeMs !== null ? formatElapsed(result.bestTimeMs) : '暂无记录'}
                  </span>
                </div>
                <button
                  type="button"
                  className="link-result-btn"
                  data-testid="retry-btn"
                  onClick={restart}
                >
                  重新开始
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
