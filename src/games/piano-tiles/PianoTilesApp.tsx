import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound, type SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './PianoTilesGame';
import {
  GOOD_WINDOW_MS,
  LANE_COUNT,
  MAX_LIVES,
  MULTIPLIER_STEP,
  PERFECT_WINDOW_MS,
  PianoTilesEngine,
  mergeBestRecord,
  sanitizeBestRecord,
  tileProgress,
  type BestRecord,
} from './engine';

const store = storage.game('piano-tiles');
const BEST_KEY = 'best';

const LANE_KEYS = ['D', 'F', 'J', 'K'] as const;
const LANE_CUES: readonly SoundCueId[] = ['tick', 'select', 'flip', 'bounce'];
const KEY_TO_LANE: Readonly<Record<string, number | undefined>> = {
  d: 0,
  f: 1,
  j: 2,
  k: 3,
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
};

/** Judgment line position and tile height, as percentages of the lanes box. */
const LINE_PERCENT = 84;
const TILE_HEIGHT_PERCENT = 10;
const TILE_TRAVEL_SPAN = LINE_PERCENT - TILE_HEIGHT_PERCENT;

const EFFECT_LIFE_MS = 560;
const EFFECT_LABELS: Readonly<Record<'perfect' | 'good' | 'miss' | 'wrong', string>> = {
  perfect: '完美',
  good: '良好',
  miss: '错过',
  wrong: '误击',
};

type EffectKind = 'perfect' | 'good' | 'miss' | 'wrong';

interface LaneEffect {
  id: number;
  lane: number;
  kind: EffectKind;
  at: number;
}

interface ResultState {
  score: number;
  bestCombo: number;
  hits: number;
  perfects: number;
  goods: number;
  misses: number;
  wrongTaps: number;
  tiles: number;
  elapsedMs: number;
  record: BestRecord;
  newBestScore: boolean;
  newBestCombo: boolean;
}

function loadBest(): BestRecord {
  return sanitizeBestRecord(store.get<unknown>(BEST_KEY, null));
}

function formatSeconds(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0';
  return (ms / 1000).toFixed(1);
}

export function PianoTilesApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new PianoTilesEngine());
  const [best, setBest] = useState<BestRecord>(loadBest);
  const [result, setResult] = useState<ResultState | null>(null);
  const [effects, setEffects] = useState<LaneEffect[]>([]);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [, setTick] = useState(0);

  const bump = useCallback(() => setTick((value) => value + 1), []);

  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const effectIdRef = useRef(1);
  const finishedRef = useRef(false);
  const pausedRef = useRef(paused);
  const bestRef = useRef(best);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    const timers = timersRef.current;
    timersRef.current = [];
    for (const id of timers) window.clearTimeout(id);
  }, []);

  const later = useCallback((fn: () => void, delay: number) => {
    const id = window.setTimeout(fn, delay);
    timersRef.current.push(id);
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastTsRef.current = null;
  }, []);

  const finishRun = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    stopLoop();

    const update = mergeBestRecord(bestRef.current, {
      score: engine.score,
      combo: engine.bestCombo,
      hits: engine.hits,
      perfects: engine.perfects,
    });
    bestRef.current = update.record;
    setBest(update.record);
    store.set(BEST_KEY, update.record);

    setResult({
      score: engine.score,
      bestCombo: engine.bestCombo,
      hits: engine.hits,
      perfects: engine.perfects,
      goods: engine.goods,
      misses: engine.misses,
      wrongTaps: engine.wrongTaps,
      tiles: engine.tilesSpawned,
      elapsedMs: engine.nowMs,
      record: update.record,
      newBestScore: update.newBestScore,
      newBestCombo: update.newBestCombo,
    });
    bump();
    sound.play('lose');
    if (update.newBestScore || update.newBestCombo) {
      later(() => sound.play('powerup'), 360);
    }
  }, [engine, stopLoop, bump, later]);

  const startLoop = useCallback(() => {
    stopLoop();
    const step = (timestamp: number) => {
      rafRef.current = null;
      if (pausedRef.current) return;
      const last = lastTsRef.current ?? timestamp;
      lastTsRef.current = timestamp;
      // Clamp the frame delta so returning from a hidden tab never skips judgment.
      const delta = Math.min(64, Math.max(0, timestamp - last));
      const outcome = engine.advance(delta);

      if (outcome.missed.length > 0) {
        const missedAt = engine.nowMs;
        const added: LaneEffect[] = outcome.missed.map((tile) => ({
          id: effectIdRef.current,
          lane: tile.lane,
          kind: 'miss',
          at: missedAt,
        }));
        effectIdRef.current += added.length;
        setEffects((previous) => [
          ...previous.filter((effect) => missedAt - effect.at < EFFECT_LIFE_MS),
          ...added,
        ]);
        sound.play('error');
      }
      setEffects((previous) => {
        if (previous.length === 0) return previous;
        const next = previous.filter((effect) => engine.nowMs - effect.at < EFFECT_LIFE_MS);
        return next.length === previous.length ? previous : next;
      });

      if (outcome.finished) {
        finishRun();
        return;
      }
      bump();
      rafRef.current = requestAnimationFrame(step);
    };
    lastTsRef.current = null;
    rafRef.current = requestAnimationFrame(step);
  }, [engine, finishRun, stopLoop, bump]);

  const addEffect = useCallback((lane: number, kind: EffectKind, at: number) => {
    const id = effectIdRef.current;
    effectIdRef.current += 1;
    setEffects((previous) => [
      ...previous.filter((effect) => at - effect.at < EFFECT_LIFE_MS),
      { id, lane, kind, at },
    ]);
  }, []);

  const handleLane = useCallback(
    (lane: number) => {
      if (pausedRef.current) return;
      const outcome = engine.tap(lane);
      if (outcome.kind === 'ignored') return;

      if (outcome.kind === 'hit') {
        addEffect(lane, outcome.judgment, engine.nowMs);
        sound.play(LANE_CUES[lane] ?? 'tick');
        if (engine.combo % MULTIPLIER_STEP === 0) {
          later(() => sound.play('powerup'), 70);
        }
        bump();
        return;
      }

      if (outcome.kind === 'wrong') {
        addEffect(lane, 'wrong', engine.nowMs);
        sound.play('error');
      } else {
        addEffect(lane, 'miss', engine.nowMs);
        sound.play('error');
      }

      if (outcome.finished) {
        finishRun();
      } else {
        bump();
      }
    },
    [engine, addEffect, finishRun, later, bump],
  );

  const startRun = useCallback(() => {
    if (pausedRef.current) return;
    clearTimers();
    stopLoop();
    engine.startRun();
    setEffects([]);
    finishedRef.current = false;
    setResult(null);
    sound.play('select');
    bump();
    startLoop();
  }, [clearTimers, stopLoop, engine, bump, startLoop]);

  const backToReady = useCallback(() => {
    clearTimers();
    stopLoop();
    engine.reset();
    setEffects([]);
    finishedRef.current = false;
    setResult(null);
    sound.play('click');
    bump();
  }, [clearTimers, stopLoop, engine, bump]);

  // Platform pause/resume freezes the falling clock and lane input together.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      pausedRef.current = next;
      setPaused(next);
      if (next) {
        stopLoop();
        engine.pause();
      } else {
        engine.resume();
        if (engine.phase === 'playing' && !finishedRef.current) startLoop();
      }
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine, startLoop, stopLoop, bump]);

  useEffect(() => {
    return () => {
      stopLoop();
      clearTimers();
    };
  }, [stopLoop, clearTimers]);

  // Keyboard: D F J K / 1–4 tap lanes, Enter or Space starts from the start/result card.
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
      if (event.repeat) return;
      const key = event.key.toLowerCase();
      const lane = KEY_TO_LANE[key];
      if (lane !== undefined) {
        if (pausedRef.current) return;
        event.preventDefault();
        handleLane(lane);
        return;
      }
      if (key === 'enter' || key === ' ') {
        if (engine.phase === 'idle' || engine.phase === 'finished') {
          event.preventDefault();
          startRun();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, handleLane, startRun]);

  const nowMs = engine.nowMs;
  const liveEffects = effects.filter((effect) => nowMs - effect.at < EFFECT_LIFE_MS);
  const comboProgress =
    engine.combo === 0
      ? 0
      : engine.combo % MULTIPLIER_STEP === 0
        ? 1
        : (engine.combo % MULTIPLIER_STEP) / MULTIPLIER_STEP;
  const showCombo = engine.combo >= 2 && engine.phase !== 'idle';

  return (
    <div
      className="pt-root"
      data-testid="piano-tiles-root"
      data-phase={engine.phase}
      data-paused={paused}
      data-now={Math.round(nowMs)}
      data-lives={engine.lives}
      data-combo={engine.combo}
    >
      <header className="pt-hud">
        <div className="pt-brand">
          <h1 className="pt-title">节奏点击</h1>
          <span className="pt-sub">RHYTHM TAP</span>
          <span
            className="pt-window"
            title={`完美 ±${PERFECT_WINDOW_MS}ms · 良好 ±${GOOD_WINDOW_MS}ms`}
          >
            ±{PERFECT_WINDOW_MS}ms 完美
          </span>
        </div>

        <div className="pt-stats">
          <div className="pt-stat">
            <span className="pt-stat-label">得分</span>
            <strong className="pt-stat-value pt-stat-value--score" data-testid="score">
              {engine.score}
            </strong>
          </div>
          <div className="pt-stat">
            <span className="pt-stat-label">连击</span>
            <strong className="pt-stat-value pt-stat-value--combo" data-testid="combo">
              {engine.combo}
            </strong>
          </div>
          <div className="pt-stat">
            <span className="pt-stat-label">生命</span>
            <strong
              className="pt-stat-value pt-lives"
              data-testid="lives"
              aria-label={`剩余 ${engine.lives} 颗心`}
            >
              {Array.from({ length: MAX_LIVES }, (_, index) => (
                <span
                  key={index}
                  className={`pt-heart${index < engine.lives ? ' is-live' : ''}`}
                  aria-hidden="true"
                >
                  ♥
                </span>
              ))}
            </strong>
          </div>
          <div className="pt-stat">
            <span className="pt-stat-label">最高分</span>
            <strong className="pt-stat-value pt-stat-value--best" data-testid="best">
              {best.bestScore}
            </strong>
          </div>
        </div>
      </header>

      <div className="pt-stage">
        <div className="pt-board">
          <div className="pt-board-top">
            <span className="pt-level" data-testid="speed-level">
              SPEED <b>LV {engine.speedLevel}</b>
            </span>
            <span className="pt-mult" data-testid="multiplier">
              ×{engine.currentMultiplier}
            </span>
          </div>

          <div className="pt-lanes">
            <div className="pt-lane-grid">
              {Array.from({ length: LANE_COUNT }, (_, lane) => {
                const laneTiles = engine.tiles.filter(
                  (tile) => tile.lane === lane && nowMs >= tile.spawnAt,
                );
                const laneEffects = liveEffects.filter((effect) => effect.lane === lane);
                return (
                  <button
                    key={lane}
                    type="button"
                    className={`pt-lane pt-lane--${lane}`}
                    data-testid={`lane-${lane}`}
                    data-lane={lane}
                    aria-label={`轨道 ${lane + 1}，按键 ${LANE_KEYS[lane]} 或 ${lane + 1}`}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      handleLane(lane);
                    }}
                  >
                    <span className="pt-lane-shine" aria-hidden="true" />
                    {laneTiles.map((tile) => {
                      const progress = tileProgress(tile, nowMs);
                      const top = progress * TILE_TRAVEL_SPAN;
                      return (
                        <span
                          key={tile.id}
                          className={`pt-tile${progress > 1 ? ' is-overdue' : ''}`}
                          style={{ top: `${top}%`, height: `${TILE_HEIGHT_PERCENT}%` }}
                          aria-hidden="true"
                        >
                          <span className="pt-tile-face" />
                        </span>
                      );
                    })}
                    {laneEffects.map((effect) => (
                      <span
                        key={effect.id}
                        className={`pt-effect pt-effect--${effect.kind}`}
                        aria-hidden="true"
                      >
                        <span className="pt-effect-ring" />
                        <span className="pt-effect-text">{EFFECT_LABELS[effect.kind]}</span>
                      </span>
                    ))}
                    <span className="pt-lane-key" aria-hidden="true">
                      <b>{LANE_KEYS[lane]}</b>
                      <span>{lane + 1}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="pt-line" aria-hidden="true">
              {Array.from({ length: LANE_COUNT }, (_, lane) => (
                <span key={lane} className={`pt-line-stitch pt-lane--${lane}`} />
              ))}
            </span>

            <span
              className={`pt-combo${showCombo ? ' is-visible' : ''}`}
              style={{ '--pt-combo-fill': `${Math.round(comboProgress * 100)}%` } as CSSProperties}
              aria-hidden="true"
            >
              <span key={engine.combo} className="pt-combo-number">
                {engine.combo}
              </span>
              <span className="pt-combo-label">COMBO ×{engine.currentMultiplier}</span>
              <span className="pt-combo-track">
                <span className="pt-combo-fill" />
              </span>
            </span>
          </div>
        </div>

        {engine.phase === 'idle' && !paused && (
          <div className="pt-overlay" data-testid="start-overlay">
            <div className="pt-card">
              <p className="pt-eyebrow">RHYTHM TAP</p>
              <h2 className="pt-card-title">节奏点击</h2>
              <p className="pt-card-text">
                音块沿着四条轨道落下，在它触到发光判定线的瞬间点按同一条轨道。越准越响，越连越强。
              </p>

              <ul className="pt-rules">
                <li>
                  <b>完美</b> ±{PERFECT_WINDOW_MS}ms · <b>良好</b> ±{GOOD_WINDOW_MS}ms
                </li>
                <li>连续命中提升倍率，每 {MULTIPLIER_STEP} 连击升一档，最高 5×</li>
                <li>错过或提前误击扣一颗心，三颗心耗尽结束</li>
                <li>音块越多落得越快，后期还会双轨同时出现</li>
              </ul>

              <div className="pt-keys" aria-hidden="true">
                {LANE_KEYS.map((key, lane) => (
                  <span key={key} className={`pt-key pt-key--${lane}`}>
                    {key}
                  </span>
                ))}
                <span className="pt-keys-or">或</span>
                {LANE_KEYS.map((_, lane) => (
                  <span key={lane} className={`pt-key pt-key--${lane}`}>
                    {lane + 1}
                  </span>
                ))}
              </div>

              <p className="pt-best-line" data-testid="start-best">
                最高分 {best.bestScore} · 最佳连击 {best.bestCombo} · 已玩 {best.runs} 局
              </p>

              <button type="button" className="pt-cta" data-testid="start-btn" onClick={startRun}>
                开始挑战
              </button>
            </div>
          </div>
        )}

        {paused && (
          <div className="pt-overlay pt-overlay--soft" data-testid="pause-overlay">
            <div className="pt-pause-chip">
              <span aria-hidden="true">❚❚</span> 已暂停 · 下落与判定已冻结
            </div>
          </div>
        )}

        {result && (
          <div
            className="pt-overlay"
            data-testid="result-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="本局结束"
          >
            <div className="pt-card">
              <p className="pt-eyebrow">RUN OVER</p>
              <h2 className="pt-card-title">节奏中断</h2>

              <div className="pt-result-score">
                <span>本局得分</span>
                <strong data-testid="result-score">{result.score}</strong>
              </div>

              <div className="pt-result-grid">
                <div>
                  <span>最佳连击</span>
                  <strong data-testid="result-combo">{result.bestCombo}</strong>
                </div>
                <div>
                  <span>命中</span>
                  <strong>{result.hits}</strong>
                </div>
                <div>
                  <span>完美</span>
                  <strong>{result.perfects}</strong>
                </div>
              </div>

              <p className="pt-result-detail">
                良好 {result.goods} · 错过 {result.misses} · 误击 {result.wrongTaps} ·{' '}
                {result.tiles} 音块 / {formatSeconds(result.elapsedMs)} 秒
              </p>
              <p className="pt-best-line">
                最高分 {result.record.bestScore} · 最佳连击 {result.record.bestCombo}
              </p>

              {(result.newBestScore || result.newBestCombo) && (
                <p className="pt-record" data-testid="new-record">
                  ★ 新纪录
                  {result.newBestScore && result.newBestCombo
                    ? '：最高分与最佳连击'
                    : result.newBestScore
                      ? '：最高分'
                      : '：最佳连击'}
                </p>
              )}

              <div className="pt-result-actions">
                <button type="button" className="pt-cta" data-testid="again-btn" onClick={startRun}>
                  再来一局
                </button>
                <button
                  type="button"
                  className="pt-secondary"
                  data-testid="back-btn"
                  onClick={backToReady}
                >
                  返回开始
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="pt-hint">
        键盘 {LANE_KEYS.join(' / ')} 或 1–4 对应轨道 · 音块触线时点按 · 三次失误结束
      </p>
    </div>
  );
}
