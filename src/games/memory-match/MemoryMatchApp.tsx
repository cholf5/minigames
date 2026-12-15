import { useCallback, useEffect, useRef, useState } from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { memoryMatchCompletedEvent } from '../milestoneEvents';
import { memoryMatchPairCue } from '../soundCues';
import type { PauseController } from './MemoryMatchGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  MemoryEngine,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  sanitizeBestScores,
  type BestRecord,
  type BestScores,
  type DifficultyId,
} from './engine';
import { SymbolGlyph } from './SymbolGlyph';
import { getSymbolLabel } from './symbols';

function nowMs(): number {
  return Date.now();
}

const store = storage.game('memory-match');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const MISMATCH_DELAY_MS = 850;
const MATCH_TOAST_MS = 900;
const MAX_CARD_PX = 108;

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestScores(): BestScores {
  return sanitizeBestScores(store.get<unknown>(BEST_KEY, {}));
}

interface ToastState {
  id: number;
  tone: 'match' | 'miss';
  text: string;
}

interface ResultState {
  difficulty: DifficultyId;
  moves: number;
  timeMs: number;
  record: BestRecord;
  newBestMoves: boolean;
  newBestTime: boolean;
}

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: ((index * 7) % 9) * 0.08,
  duration: 1.5 + ((index * 3) % 5) * 0.18,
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
    <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.05] px-1.5 py-1 text-center">
      <div className="text-[10px] leading-3 font-medium tracking-wider text-slate-400">{label}</div>
      <div
        className={`truncate text-sm leading-5 font-bold tabular-nums sm:text-base ${accent}`}
        data-testid={testId}
      >
        {value}
      </div>
    </div>
  );
}

export function MemoryMatchApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new MemoryEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestScores, setBestScores] = useState<BestScores>(loadBestScores);
  const bestRef = useRef(bestScores);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [, setTick] = useState(0);
  const [clock, setClock] = useState<number>(() => nowMs());
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mismatchTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const clearTimers = useCallback(() => {
    if (mismatchTimerRef.current !== null) {
      window.clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  // Measure the flexible board area so the grid always fits the container.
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

  // Connect platform pause/resume to the engine so the clock and flips freeze together.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) {
        clearTimers();
        engine.hideMismatch();
        engine.pause(now);
        setToast(null);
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

  const running = !paused && engine.status === 'playing' && engine.startedAt !== null;

  // Tick once per 200ms only while the clock is actively running.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  // Release timers when the game unmounts.
  useEffect(() => clearTimers, [clearTimers]);

  const restart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    engine.reset();
    setResult(null);
    setToast(null);
    setTick((tick) => tick + 1);
  }, [paused, engine, clearTimers]);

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

  const showTimedToast = useCallback((tone: ToastState['tone'], text: string, duration: number) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const id = toastSeqRef.current + 1;
    toastSeqRef.current = id;
    setToast({ id, tone, text });
    if (duration > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((current) => (current && current.id === id ? null : current));
      }, duration);
    }
  }, []);

  const handleCardClick = (index: number) => {
    if (paused) return;
    const now = nowMs();
    setClock(now);
    const outcome = engine.flip(index, now);
    if (outcome.kind === 'noop') return;
    sound.play('flip');

    if (outcome.kind === 'first') {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast(null);
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'match') {
      if (outcome.won) {
        sound.play(memoryMatchPairCue(true));
        achievements.reportGameEvent(memoryMatchCompletedEvent(difficulty));
        const timeMs = outcome.elapsedMs;
        const evaluation = evaluateRun(bestRef.current[difficulty], {
          moves: engine.moves,
          timeMs,
        });
        const nextBest: BestScores = { ...bestRef.current, [difficulty]: evaluation.record };
        bestRef.current = nextBest;
        setBestScores(nextBest);
        store.set(BEST_KEY, nextBest);
        clearTimers();
        setToast(null);
        setResult({
          difficulty,
          moves: engine.moves,
          timeMs,
          record: evaluation.record,
          newBestMoves: evaluation.newBestMoves,
          newBestTime: evaluation.newBestTime,
        });
      } else {
        sound.play(memoryMatchPairCue(false));
        showTimedToast('match', `配对成功 · ${getSymbolLabel(outcome.symbol)}`, MATCH_TOAST_MS);
      }
      setTick((tick) => tick + 1);
      return;
    }

    // Mismatch: keep both cards visible briefly, then flip them back and unlock the board.
    sound.play('error');
    showTimedToast('miss', '没有配对，再试试', 0);
    setTick((tick) => tick + 1);
    if (mismatchTimerRef.current !== null) window.clearTimeout(mismatchTimerRef.current);
    mismatchTimerRef.current = window.setTimeout(() => {
      mismatchTimerRef.current = null;
      engine.hideMismatch();
      setToast(null);
      setTick((tick) => tick + 1);
    }, MISMATCH_DELAY_MS);
  };

  const changeDifficulty = (id: DifficultyId) => {
    if (paused || id === difficulty) return;
    sound.play('click');
    clearTimers();
    engine.setDifficulty(id);
    store.set(DIFFICULTY_KEY, id);
    setDifficulty(id);
    setResult(null);
    setToast(null);
    setTick((tick) => tick + 1);
  };

  const def = engine.difficulty;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 280;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 260;
  const shortSide = Math.min(wrapW, wrapH);
  const gap = Math.max(3, Math.min(8, Math.floor(shortSide * 0.016)));
  const availW = Math.max(24, wrapW - 6);
  const availH = Math.max(24, wrapH - 6);
  const cardPx = Math.max(
    22,
    Math.min(
      MAX_CARD_PX,
      Math.floor((availW - gap * (def.cols - 1)) / def.cols),
      Math.floor((availH - gap * (def.rows - 1)) / def.rows),
    ),
  );
  const boardW = cardPx * def.cols + gap * (def.cols - 1);
  const boardH = cardPx * def.rows + gap * (def.rows - 1);
  const radius = Math.max(5, Math.round(cardPx * 0.14));

  const elapsedMs = engine.elapsed(clock);
  const best = bestScores[difficulty];
  const bestMovesText = best?.bestMoves != null ? `${best.bestMoves} 步` : '—';
  const bestTimeText = best?.bestTimeMs != null ? formatTime(best.bestTimeMs) : '—';

  return (
    <div ref={rootRef} className="memory-root">
      <div className="memory-layout">
        <aside className="memory-panel">
          <div className="flex w-full items-center justify-between gap-2">
            <h1 className="memory-title">记忆翻牌</h1>
            <button
              type="button"
              onClick={restart}
              aria-label="重新开始"
              title="重新开始（R）"
              data-testid="restart"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 active:scale-95"
            >
              <span aria-hidden="true" className="text-sm leading-none">
                ↻
              </span>
              重新开始
            </button>
          </div>

          <div className="grid w-full grid-cols-3 gap-1.5">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" accent="text-sky-200" />
            <Stat
              label="步数"
              value={String(engine.moves)}
              testId="moves"
              accent="text-violet-200"
            />
            <Stat
              label="配对"
              value={`${engine.matchedPairs}/${engine.totalPairs}`}
              testId="pairs"
              accent="text-emerald-300"
            />
          </div>

          <div
            className="flex w-full items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1"
            role="group"
            aria-label="难度选择"
          >
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={difficulty === item.id}
                data-testid={`difficulty-${item.id}`}
                onClick={() => changeDifficulty(item.id)}
                className="memory-diff-btn"
              >
                {item.label}
              </button>
            ))}
          </div>

          <div
            className="flex w-full items-center justify-center gap-1.5 text-[11px] text-slate-400"
            data-testid="best-line"
          >
            <span>最佳记录</span>
            <span className="font-semibold text-amber-300 tabular-nums" data-testid="best-moves">
              {bestMovesText}
            </span>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-amber-300 tabular-nums" data-testid="best-time">
              {bestTimeText}
            </span>
          </div>
        </aside>

        <div ref={wrapRef} className="memory-board-wrap">
          <div
            className="memory-board"
            data-testid="board"
            aria-label={`${def.label}难度牌桌，${def.cols} 列 ${def.rows} 行`}
            style={{
              width: boardW,
              height: boardH,
              gap,
              gridTemplateColumns: `repeat(${def.cols}, ${cardPx}px)`,
              gridTemplateRows: `repeat(${def.rows}, ${cardPx}px)`,
            }}
          >
            {engine.cards.map((card, index) => {
              const matched = engine.isMatched(index);
              const mismatch = engine.isMismatch(index);
              const faceUp = engine.isFaceUp(index);
              const state = matched
                ? 'matched'
                : mismatch
                  ? 'mismatch'
                  : faceUp
                    ? 'flipped'
                    : 'hidden';
              const label = getSymbolLabel(card.symbol);
              const locked = !matched && engine.busy;
              const className = `memory-card${faceUp ? ' is-flipped' : ''}${
                matched ? ' is-matched' : ''
              }${mismatch ? ' is-mismatch' : ''}${locked ? ' is-locked' : ''}`;
              const ariaLabel = matched
                ? `第 ${index + 1} 张卡片，${label}，已配对`
                : faceUp
                  ? `第 ${index + 1} 张卡片，${label}`
                  : `第 ${index + 1} 张卡片，背面朝上`;

              return (
                <button
                  key={`${engine.round}-${index}`}
                  type="button"
                  className={className}
                  style={{ width: cardPx, height: cardPx, borderRadius: radius }}
                  data-testid="card"
                  data-index={index}
                  data-symbol={card.symbol}
                  data-state={state}
                  aria-label={ariaLabel}
                  disabled={matched}
                  onClick={() => handleCardClick(index)}
                >
                  <span className="memory-card-inner">
                    <span className="memory-card-face memory-card-face--back" aria-hidden="true">
                      <span className="memory-card-back-ring" />
                      <svg viewBox="0 0 48 48" className="memory-back-emblem" aria-hidden="true">
                        <path d="M24 5 L34 17 L24 43 L14 17 Z" fill="rgba(255,255,255,0.88)" />
                        <path d="M24 5 L34 17 L24 24 L14 17 Z" fill="rgba(199,210,254,0.95)" />
                        <circle cx="24" cy="15.5" r="2.6" fill="#312e81" />
                      </svg>
                    </span>
                    <span className="memory-card-face memory-card-face--front" aria-hidden="true">
                      <SymbolGlyph symbol={card.symbol} />
                      {matched && (
                        <span
                          className="memory-match-check"
                          style={{ fontSize: Math.max(8, Math.round(cardPx * 0.16)) }}
                        >
                          ✓
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {toast && (
            <div
              key={toast.id}
              className={`memory-toast ${toast.tone === 'match' ? 'is-match' : 'is-miss'}`}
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
        <div className="memory-pause-overlay" data-testid="pause-overlay">
          <div className="memory-pause-chip">
            <span className="memory-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 翻牌已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="memory-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="memory-confetti" aria-hidden="true">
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
          <div className="memory-win-card">
            <div className="memory-win-burst" aria-hidden="true">
              ★
            </div>
            <h2 className="memory-win-title">全部配对成功！</h2>
            <p className="memory-win-sub">
              {getDifficulty(result.difficulty).label}难度 ·{' '}
              {getDifficulty(result.difficulty).pairs} 对卡片
            </p>
            <div className="memory-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{result.moves}</strong>
              </div>
            </div>
            <div className="memory-win-best" data-testid="win-best">
              <span>最佳记录</span>
              <span className="tabular-nums">
                {result.record.bestMoves ?? '—'} 步 ·{' '}
                {result.record.bestTimeMs !== null ? formatTime(result.record.bestTimeMs) : '—'}
              </span>
            </div>
            {(result.newBestMoves || result.newBestTime) && (
              <div className="memory-win-records" data-testid="new-record">
                <span className="memory-record-badge">★ 新纪录</span>
                {result.newBestMoves && <span className="memory-record-detail">最少步数</span>}
                {result.newBestTime && <span className="memory-record-detail">最短用时</span>}
              </div>
            )}
            <button
              type="button"
              className="memory-win-btn"
              data-testid="again-btn"
              onClick={restart}
            >
              再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
