import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './MahjongSolitaireGame';
import { MahjongGlyph } from './MahjongGlyph';
import { describeSymbol } from './symbols';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  MahjongEngine,
  difficultyBounds,
  evaluateBestResult,
  formatDuration,
  isDifficultyId,
  isTileFree,
  sanitizeBestRecords,
  type BestRecords,
  type DifficultyId,
  type Tile,
} from './engine';

const store = storage.game('mahjong-solitaire');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const MAX_TILE_WIDTH = 80;
const MIN_TILE_WIDTH = 12;
/** Mahjong tiles are taller than wide; width / height ≈ 0.72. */
const TILE_ASPECT = 0.72;
const MATCH_EFFECT_MS = 460;
const INVALID_MS = 480;
const HINT_MS = 2800;
const TOAST_MS = 1800;
const SHUFFLE_FLASH_MS = 540;
const STAGE_SAFE_INSET = 6;

function nowMs(): number {
  return Date.now();
}

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestRecords(): BestRecords {
  return sanitizeBestRecords(store.get<unknown>(BEST_KEY, {}));
}

type ToastTone = 'info' | 'warn' | 'error';

interface ToastState {
  id: number;
  tone: ToastTone;
  text: string;
}

interface OverlayEffect {
  id: number;
  tiles: readonly Tile[];
}

interface HintState {
  id: number;
  ids: ReadonlySet<number>;
}

interface InvalidState {
  id: number;
  ids: ReadonlySet<number>;
  reason: 'blocked' | 'mismatch';
}

interface WinResult {
  difficulty: DifficultyId;
  elapsedMs: number;
  hintsLeft: number;
  shufflesLeft: number;
  moves: number;
  bestMs: number;
  wins: number;
  isNewBest: boolean;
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
  tone: string;
}) {
  return (
    <div className="mj-stat">
      <span className="mj-stat-label">{label}</span>
      <span className={`mj-stat-value ${tone}`} data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export function MahjongSolitaireApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new MahjongEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [records, setRecords] = useState<BestRecords>(loadBestRecords);
  const recordsRef = useRef<BestRecords>(records);
  const [result, setResult] = useState<WinResult | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  const [invalid, setInvalid] = useState<InvalidState | null>(null);
  const [effects, setEffects] = useState<OverlayEffect[]>([]);
  const [shuffling, setShuffling] = useState(false);
  const [, setTick] = useState(0);
  const [clock, setClock] = useState<number>(() => nowMs());
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const invalidTimerRef = useRef<number | null>(null);
  const shuffleTimerRef = useRef<number | null>(null);
  const effectTimersRef = useRef<Set<number>>(new Set());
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

  // Measure the flexible stage so the whole board always fits without scrolling.
  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;
    const measure = () => {
      const style = window.getComputedStyle(stage);
      const paddingX =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      const paddingY =
        (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
      const width = Math.floor(stage.clientWidth - paddingX);
      const height = Math.floor(stage.clientHeight - paddingY);
      setStageSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Connect platform pause/resume so the clock, selection and effects freeze together.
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
    return () => unsubscribe();
  }, [controller, engine, clearTimers]);

  const playing = !paused && engine.status === 'playing' && result === null;

  // Tick the running clock; the engine owns the actual elapsed time.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setClock(nowMs()), 250);
    return () => window.clearInterval(id);
  }, [playing]);

  // Release every timer when the component unmounts.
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

  const clearHint = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    setHint(null);
  }, []);

  const flashInvalid = useCallback(
    (ids: readonly number[], reason: 'blocked' | 'mismatch') => {
      const id = nextId();
      setInvalid({ id, ids: new Set(ids), reason });
      if (invalidTimerRef.current !== null) {
        window.clearTimeout(invalidTimerRef.current);
      }
      invalidTimerRef.current = window.setTimeout(() => {
        invalidTimerRef.current = null;
        setInvalid(null);
      }, INVALID_MS);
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

  const restartWith = useCallback(
    (id: DifficultyId, persistDifficulty: boolean) => {
      if (paused) return;
      sound.play('click');
      clearTimers();
      const now = nowMs();
      engine.setDifficulty(id);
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
    restartWith(engine.difficulty, false);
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

  const handleMatch = (
    first: Tile,
    second: Tile,
    elapsedMs: number,
    won: boolean,
    autoShuffled: boolean,
  ) => {
    sound.play('match');
    clearHint();
    setInvalid(null);
    setToast(null);

    const effectId = nextId();
    setEffects((list) => [...list, { id: effectId, tiles: [first, second] }]);
    const timerId = window.setTimeout(() => {
      effectTimersRef.current.delete(timerId);
      setEffects((list) => list.filter((item) => item.id !== effectId));
    }, MATCH_EFFECT_MS);
    effectTimersRef.current.add(timerId);

    if (won) {
      const id = engine.difficulty;
      const evaluation = evaluateBestResult(recordsRef.current, id, elapsedMs);
      recordsRef.current = evaluation.records;
      setRecords(evaluation.records);
      store.set(BEST_KEY, evaluation.records);
      sound.play('win');
      setResult({
        difficulty: id,
        elapsedMs,
        hintsLeft: engine.hintsRemaining,
        shufflesLeft: engine.shufflesRemaining,
        moves: engine.movesMade,
        bestMs: evaluation.record.bestMs,
        wins: evaluation.record.wins,
        isNewBest: evaluation.isNewBest,
      });
      setTick((tick) => tick + 1);
      return;
    }

    if (autoShuffled) {
      sound.play('tick');
      flashShuffle();
      showToast('warn', '没有可消除的对子，已自动重排剩余牌面', 2000);
    }
    setTick((tick) => tick + 1);
  };

  const handleTileClick = (tile: Tile) => {
    if (paused || result !== null || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const outcome = engine.select(tile.id, now);

    if (outcome.kind === 'ignored') return;

    if (outcome.kind === 'blocked') {
      sound.play('error');
      flashInvalid([tile.id], 'blocked');
      showToast('warn', '这张牌还被压着，或左右两侧都被挡住了', 1400);
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'first') {
      sound.play('select');
      clearHint();
      setInvalid(null);
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'deselect') {
      sound.play('click');
      setInvalid(null);
      setTick((tick) => tick + 1);
      return;
    }

    if (outcome.kind === 'mismatch') {
      sound.play('error');
      clearHint();
      flashInvalid([outcome.first.id, outcome.second.id], 'mismatch');
      showToast('error', '两张牌的花色不同，再找一对', 1400);
      setTick((tick) => tick + 1);
      return;
    }

    handleMatch(
      outcome.first,
      outcome.second,
      outcome.elapsedMs,
      outcome.won,
      outcome.autoShuffled,
    );
  };

  const handleHint = () => {
    if (paused || result !== null || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const pair = engine.hint(now);
    if (!pair) {
      if (engine.hintsRemaining <= 0) showToast('warn', '提示次数已用完', 1400);
      else showToast('warn', '暂时没有可消除的对子，试试洗牌', 1500);
      return;
    }
    sound.play('powerup');
    const id = nextId();
    setHint({ id, ids: new Set([pair.a.id, pair.b.id]) });
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHint(null);
    }, HINT_MS);
    showToast('info', `已高亮一对可消除的牌 · 剩余提示 ${engine.hintsRemaining} 次`, 1600);
    setTick((tick) => tick + 1);
  };

  const handleShuffle = () => {
    if (paused || result !== null || engine.status !== 'playing') return;
    const now = nowMs();
    setClock(now);
    const ok = engine.shuffle(now);
    if (!ok) {
      if (engine.shufflesRemaining <= 0) showToast('warn', '本局洗牌次数已用完', 1400);
      return;
    }
    sound.play('tick');
    clearHint();
    setInvalid(null);
    flashShuffle();
    showToast('info', '已重新打乱剩余牌面', 1500);
    setTick((tick) => tick + 1);
  };

  const bounds = difficultyBounds(engine.difficulty);
  const availW = Math.max(80, stageSize.width - STAGE_SAFE_INSET);
  const availH = Math.max(80, stageSize.height - STAGE_SAFE_INSET);
  const fitted = Math.min(
    MAX_TILE_WIDTH,
    availW / Math.max(1, bounds.columns),
    (availH / Math.max(1, bounds.rows)) * TILE_ASPECT,
  );
  const tileWidth = Math.max(MIN_TILE_WIDTH, fitted);
  const tileHeight = tileWidth / TILE_ASPECT;
  const boardWidth = tileWidth * bounds.columns;
  const boardHeight = tileHeight * bounds.rows;

  const freeIds = new Set(
    engine.tiles.filter((tile) => isTileFree(tile, engine.tiles)).map((tile) => tile.id),
  );
  const selectedId = engine.selected?.id ?? null;
  const elapsedMs = engine.elapsed(clock);
  const bestMs = records[difficulty]?.bestMs ?? null;
  const wins = records[difficulty]?.wins ?? 0;
  const cleared = engine.totalTiles - engine.remainingCount;
  const progress = engine.totalTiles > 0 ? cleared / engine.totalTiles : 0;
  const ended = result !== null || engine.status !== 'playing';
  const diffDef = DIFFICULTIES.find((item) => item.id === engine.difficulty) ?? DIFFICULTIES[1]!;

  const styleFor = (tile: Tile): CSSProperties =>
    ({
      left: ((tile.x - bounds.minX) / 2) * tileWidth,
      top: ((tile.y - bounds.minY) / 2) * tileHeight,
      width: tileWidth,
      height: tileHeight,
      zIndex: (tile.z + 1) * 100 + Math.round(tile.y - bounds.minY),
      '--mj-radius': `${Math.max(3, tileWidth * 0.16)}px`,
      '--mj-inset': `${Math.max(1.2, tileWidth * 0.055)}px`,
      '--mj-depth': String(tile.z),
    }) as CSSProperties;

  return (
    <div ref={rootRef} className="mj-root">
      <header className="mj-hud">
        <div className="mj-hud-top">
          <div className="mj-brand">
            <span className="mj-brand-mark" aria-hidden="true">
              中
            </span>
            <div className="mj-brand-text">
              <h1 className="mj-title">麻将纸牌</h1>
              <p className="mj-subtitle">分层牌山 · 配对消牌</p>
            </div>
          </div>

          <div className="mj-stats">
            <Stat label="用时" value={formatDuration(elapsedMs)} testId="time" tone="is-time" />
            <Stat
              label="剩余"
              value={String(engine.remainingCount)}
              testId="remaining"
              tone="is-remaining"
            />
            <Stat
              label="最佳"
              value={bestMs !== null ? formatDuration(bestMs) : '—'}
              testId="best-time"
              tone="is-best"
            />
            <Stat label="胜局" value={String(wins)} testId="wins" tone="is-wins" />
          </div>
        </div>

        <div className="mj-hud-bottom">
          <div className="mj-difficulty" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="mj-diff-btn"
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                aria-label={`${item.label}难度，${item.blurb}`}
                disabled={paused}
                onClick={() => changeDifficulty(item.id)}
              >
                <span className="mj-diff-label">{item.label}</span>
                <span className="mj-diff-meta">{item.tileCount} 张</span>
              </button>
            ))}
          </div>

          <div className="mj-actions">
            <button
              type="button"
              className="mj-action-btn is-hint"
              data-testid="hint"
              disabled={paused || ended || engine.hintsRemaining <= 0}
              onClick={handleHint}
              title="高亮一对可消除的牌"
            >
              <span>提示</span>
              <span className="mj-action-count" data-testid="hints-left">
                {engine.hintsRemaining}
              </span>
            </button>
            <button
              type="button"
              className="mj-action-btn"
              data-testid="shuffle"
              disabled={
                paused || ended || engine.shufflesRemaining <= 0 || engine.remainingCount < 2
              }
              onClick={handleShuffle}
              title="重新打乱剩余牌面"
            >
              <span>洗牌</span>
              <span className="mj-action-count" data-testid="shuffles-left">
                {engine.shufflesRemaining}
              </span>
            </button>
            <button
              type="button"
              className="mj-action-btn is-restart"
              data-testid="restart"
              disabled={paused}
              onClick={restart}
              title="重新开始（R）"
            >
              <span aria-hidden="true">↻</span>
              <span>重开</span>
            </button>
          </div>
        </div>

        <div
          className="mj-progress"
          role="progressbar"
          aria-label="已消除的牌面"
          aria-valuemin={0}
          aria-valuemax={engine.totalTiles}
          aria-valuenow={cleared}
          data-testid="progress"
        >
          <div className="mj-progress-fill" style={{ width: `${progress * 100}%` }} />
        </div>
      </header>

      <div ref={stageRef} className="mj-stage">
        <div
          className={`mj-board${shuffling ? ' is-shuffling' : ''}${paused ? ' is-paused' : ''}`}
          data-testid="board"
          data-difficulty={engine.difficulty}
          data-columns={bounds.columns}
          data-rows={bounds.rows}
          aria-label={`${diffDef.label}难度牌山，共 ${engine.totalTiles} 张牌`}
          style={{ width: boardWidth, height: boardHeight }}
        >
          {engine.tiles.map((tile) => {
            const isSelected = selectedId === tile.id;
            const isHinted = hint !== null && hint.ids.has(tile.id);
            const isInvalid = invalid !== null && invalid.ids.has(tile.id);
            const isFree = freeIds.has(tile.id);
            const state = isSelected
              ? 'selected'
              : isHinted
                ? 'hint'
                : isInvalid
                  ? 'invalid'
                  : isFree
                    ? 'free'
                    : 'blocked';
            const row = Math.floor((tile.y - bounds.minY) / 2) + 1;
            return (
              <button
                key={tile.id}
                type="button"
                className={`mj-tile${isSelected ? ' is-selected' : ''}${isHinted ? ' is-hint' : ''}${
                  isInvalid ? ' is-invalid' : ''
                }`}
                style={styleFor(tile)}
                data-testid="tile"
                data-id={tile.id}
                data-symbol={tile.symbol}
                data-x={tile.x}
                data-y={tile.y}
                data-z={tile.z}
                data-free={isFree ? 'true' : 'false'}
                data-state={state}
                aria-label={`${describeSymbol(tile.symbol)}，第 ${tile.z + 1} 层第 ${row} 行${
                  isSelected ? '，已选中' : ''
                }`}
                aria-pressed={isSelected}
                disabled={paused || ended}
                onClick={() => handleTileClick(tile)}
              >
                <span className="mj-tile-side" aria-hidden="true" />
                <span className="mj-tile-face" aria-hidden="true">
                  <MahjongGlyph symbol={tile.symbol} />
                </span>
              </button>
            );
          })}

          {effects.map((effect) => (
            <span key={`effect-${effect.id}`} className="mj-effect-layer" aria-hidden="true">
              {effect.tiles.map((tile) => (
                <span
                  key={`${effect.id}-${tile.id}`}
                  className="mj-tile mj-ghost"
                  style={styleFor(tile)}
                  data-testid="vanish-tile"
                >
                  <span className="mj-tile-side" />
                  <span className="mj-tile-face">
                    <MahjongGlyph symbol={tile.symbol} />
                  </span>
                </span>
              ))}
            </span>
          ))}
        </div>

        {toast && (
          <div
            key={toast.id}
            className={`mj-toast is-${toast.tone}`}
            role="status"
            aria-live="polite"
            data-testid="toast"
            data-tone={toast.tone}
          >
            {toast.text}
          </div>
        )}
      </div>

      {paused && (
        <div className="mj-pause-overlay" data-testid="pause-overlay">
          <div className="mj-pause-chip">
            <span className="mj-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span>计时已冻结 · 选牌已锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="mj-result-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="mj-sparkles" aria-hidden="true">
            {Array.from({ length: 18 }, (_, index) => (
              <span
                key={index}
                style={{
                  left: `${8 + ((index * 37) % 84)}%`,
                  animationDelay: `${(index % 7) * 0.09}s`,
                  animationDuration: `${1.2 + (index % 4) * 0.22}s`,
                }}
              >
                ✦
              </span>
            ))}
          </div>
          <div className="mj-result-card">
            <div className="mj-result-burst" aria-hidden="true">
              ✦
            </div>
            <h2 className="mj-result-title">牌山清空！</h2>
            <p className="mj-result-sub">
              {diffDef.label}难度 · {diffDef.tileCount} 张 · {result.moves} 次配对
            </p>
            <div className="mj-result-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatDuration(result.elapsedMs)}</strong>
              </div>
              <div>
                <span>剩余提示</span>
                <strong>{result.hintsLeft}</strong>
              </div>
              <div>
                <span>剩余洗牌</span>
                <strong>{result.shufflesLeft}</strong>
              </div>
            </div>
            <div className="mj-result-best" data-testid="win-best">
              <span>最佳用时</span>
              <span className="tabular-nums">{formatDuration(result.bestMs)}</span>
            </div>
            <div className="mj-result-wins" data-testid="win-count">
              本难度已通关 <strong>{result.wins}</strong> 局
            </div>
            {result.isNewBest && (
              <div className="mj-record-badge" data-testid="new-record">
                ★ 新纪录 · 最短用时
              </div>
            )}
            <button
              type="button"
              className="mj-result-btn"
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
