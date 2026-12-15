import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { whackAMoleRoundFinishedEvent } from '../milestoneEvents';
import {
  whackBombCue,
  whackControlCue,
  whackHitCue,
  whackResultCue,
  whackRoundCue,
} from '../soundCues';
import type { PauseController } from './WhackAMoleGame';
import {
  BOARD_COLS,
  DIFFICULTIES,
  HOLE_COUNT,
  ROUND_DURATION_MS,
  WhackEngine,
  comboMultiplier,
  evaluateBest,
  getDifficulty,
  sanitizeBestScores,
  sanitizeDifficulty,
  type ActiveMole,
  type BestScores,
  type DifficultyId,
  type MoleType,
  type RunResult,
  type WhackEvent,
} from './engine';
import { MoleEmblem, MoleSprite, WhackSpriteDefs } from './Sprites';

function nowMs(): number {
  return Date.now();
}

const store = storage.game('whack-a-mole');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const TICK_MS = 40;
const EFFECT_DURATION_MS = 680;
const MAX_CELL_PX = 148;
const MIN_CELL_PX = 44;

const MOLE_LABELS: Record<MoleType, string> = {
  normal: '普通地鼠',
  golden: '金色地鼠',
  bomb: '炸弹',
};

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 43 + 9) % 100,
  delay: ((index * 7) % 9) * 0.07,
  duration: 1.3 + ((index * 3) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 5 + ((index * 5) % 4),
  height: 8 + ((index * 3) % 6),
  rotate: (index * 59) % 360,
}));

function loadDifficulty(): DifficultyId {
  return sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, null));
}

function loadBestScores(): BestScores {
  return sanitizeBestScores(store.get<unknown>(BEST_KEY, {}));
}

type EffectKind = 'normal' | 'golden' | 'bomb' | 'escape';

interface HitEffect {
  key: number;
  hole: number;
  kind: EffectKind;
  text: string;
  sub?: string;
}

interface ResultState {
  result: RunResult;
  best: number;
  isNewBest: boolean;
}

export function WhackAMoleApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new WhackEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [bestScores, setBestScores] = useState<BestScores>(loadBestScores);
  const bestRef = useRef(bestScores);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [result, setResult] = useState<ResultState | null>(null);
  const [effects, setEffects] = useState<HitEffect[]>([]);
  const [now, setNow] = useState<number>(() => nowMs());
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const effectSeqRef = useRef(0);
  const effectTimersRef = useRef<Set<number>>(new Set());

  const clearEffects = useCallback(() => {
    for (const id of effectTimersRef.current) window.clearTimeout(id);
    effectTimersRef.current.clear();
    setEffects([]);
  }, []);

  const addEffect = useCallback(
    (hole: number, kind: EffectKind, text: string, sub?: string, duration = EFFECT_DURATION_MS) => {
      const key = (effectSeqRef.current += 1);
      setEffects((previous) => [...previous.slice(-11), { key, hole, kind, text, sub }]);
      const timer = window.setTimeout(() => {
        effectTimersRef.current.delete(timer);
        setEffects((previous) => previous.filter((effect) => effect.key !== key));
      }, duration);
      effectTimersRef.current.add(timer);
    },
    [],
  );

  // Release every pending effect timer when the game unmounts.
  useEffect(() => {
    const timers = effectTimersRef.current;
    return () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
    };
  }, []);

  // Measure the flexible arena so the 3x3 board always fits without overflow.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = Math.floor(wrap.clientWidth);
      const height = Math.floor(wrap.clientHeight);
      setWrapSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const completeRound = useCallback((runResult: RunResult) => {
    sound.play(whackResultCue(runResult.score));
    const evaluation = evaluateBest(bestRef.current[runResult.difficulty], runResult.score);
    const nextBest: BestScores = {
      ...bestRef.current,
      [runResult.difficulty]: evaluation.best,
    };
    bestRef.current = nextBest;
    setBestScores(nextBest);
    store.set(BEST_KEY, nextBest);
    setResult({ result: runResult, best: evaluation.best, isNewBest: evaluation.isNewBest });
    achievements.reportGameEvent(
      whackAMoleRoundFinishedEvent(runResult.score, runResult.difficulty),
    );
  }, []);

  const handleEngineEvents = useCallback(
    (events: WhackEvent[]) => {
      for (const event of events) {
        if (event.type === 'countdown-tick') {
          sound.play(whackRoundCue('tick'));
        } else if (event.type === 'round-start') {
          sound.play(whackRoundCue('go'));
        } else if (event.type === 'mole-escape') {
          if (event.missed) {
            addEffect(event.mole.hole, 'escape', '溜走了', undefined, 520);
          }
        } else if (event.type === 'round-end') {
          completeRound(event.result);
        }
      }
    },
    [addEffect, completeRound],
  );

  // Connect platform pause/resume to the engine so clock, spawns and moles freeze together.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const stamp = nowMs();
      if (next) engine.pause(stamp);
      else engine.resume(stamp);
      setPaused(next);
      setNow(stamp);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return () => {
      unsubscribe();
    };
  }, [controller, engine]);

  const engineStatus = engine.status;
  const displayStatus = paused && engineStatus === 'paused' ? 'paused' : engineStatus;
  const ticking = !paused && (engineStatus === 'countdown' || engineStatus === 'playing');

  // Drive the pure engine from a single interval while the round is active.
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => {
      const stamp = nowMs();
      const events = engine.update(stamp);
      if (events.length > 0) handleEngineEvents(events);
      setNow(stamp);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [ticking, engine, handleEngineEvents]);

  const startRound = useCallback(() => {
    if (paused) return;
    if (engine.status !== 'idle' && engine.status !== 'finished') return;
    const stamp = nowMs();
    clearEffects();
    setResult(null);
    engine.start(stamp);
    sound.play(whackRoundCue('start'));
    setNow(stamp);
  }, [paused, engine, clearEffects]);

  const whack = useCallback(
    (hole: number) => {
      if (paused) return;
      const stamp = nowMs();
      const outcome = engine.hit(hole, stamp);
      if (outcome.kind === 'noop') return;
      if (outcome.kind === 'hit') {
        sound.play(
          whackHitCue(outcome.mole.type === 'golden' ? 'golden' : 'normal', outcome.multiplierUp),
        );
        const sub =
          outcome.multiplier > 1
            ? `x${outcome.multiplier}`
            : outcome.combo >= 2
              ? `${outcome.combo} 连击`
              : undefined;
        addEffect(hole, outcome.mole.type, `+${outcome.points}`, sub);
      } else {
        sound.play(whackBombCue());
        addEffect(
          hole,
          'bomb',
          `-${outcome.penalty}`,
          outcome.lostCombo >= 2 ? '连击中断' : '误击炸弹',
        );
      }
      setNow(stamp);
    },
    [paused, engine, addEffect],
  );

  const changeDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === engine.difficulty.id) return;
      if (engine.status === 'countdown' || engine.status === 'playing') return;
      sound.play(whackControlCue('difficulty'));
      clearEffects();
      engine.setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      setResult(null);
      setNow(nowMs());
    },
    [paused, engine, clearEffects],
  );

  const handleHolePointerDown = (hole: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    whack(hole);
  };

  const handleHoleClick = (hole: number, detail: number) => {
    // Pointer taps are handled on pointerdown for snappy multi-touch; keep keyboard/AT clicks.
    if (detail === 0) whack(hole);
  };

  const wrapWidth = wrapSize.width > 0 ? wrapSize.width : 280;
  const wrapHeight = wrapSize.height > 0 ? wrapSize.height : 280;
  const maxBoard = Math.max(120, Math.min(wrapWidth, wrapHeight, 500) - 8);
  const boardPad = Math.max(4, Math.min(10, Math.round(maxBoard * 0.026)));
  const cellPx = Math.max(
    MIN_CELL_PX,
    Math.min(MAX_CELL_PX, Math.floor((maxBoard - boardPad * 2) / BOARD_COLS)),
  );
  const boardPx = cellPx * BOARD_COLS + boardPad * 2;

  const remainingMs = engine.timeRemainingMs(now);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const timePercent = Math.max(0, Math.min(100, (remainingMs / ROUND_DURATION_MS) * 100));
  const countdown = engine.countdownValue(now);
  const combo = engine.combo;
  const multiplier = comboMultiplier(combo);
  const best = bestScores[difficulty] ?? 0;
  const canChangeDifficulty = !paused && (engine.status === 'idle' || engine.status === 'finished');
  const activeMoles = new Map<number, ActiveMole>();
  for (const mole of engine.activeMoles) activeMoles.set(mole.hole, mole);
  const effectsByHole = new Map<number, HitEffect[]>();
  for (const effect of effects) {
    const list = effectsByHole.get(effect.hole);
    if (list) list.push(effect);
    else effectsByHole.set(effect.hole, [effect]);
  }

  return (
    <div
      className="whack-root"
      data-testid="whack-root"
      data-status={displayStatus}
      data-difficulty={difficulty}
      onContextMenu={(event) => event.preventDefault()}
    >
      <WhackSpriteDefs />
      <div className="whack-shell">
        <header className="whack-header">
          <div className="whack-title-row">
            <h1 className="whack-title">打地鼠</h1>
            <div className="whack-diff" role="group" aria-label="难度选择">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="whack-diff-btn"
                  aria-pressed={difficulty === item.id}
                  data-testid={`difficulty-${item.id}`}
                  disabled={!canChangeDifficulty}
                  onClick={() => changeDifficulty(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="whack-hud">
            <div className="whack-stat whack-stat-score">
              <span className="whack-stat-label">得分</span>
              <strong className="whack-stat-value" data-testid="score">
                {engine.score}
              </strong>
            </div>
            <div className={`whack-stat whack-stat-combo${combo >= 2 ? ' is-hot' : ''}`}>
              <span className="whack-stat-label">连击</span>
              <strong className="whack-stat-value">
                <span data-testid="combo">{combo}</span>
                <em data-testid="multiplier">x{multiplier}</em>
              </strong>
            </div>
            <div
              className={`whack-stat whack-stat-time${
                remainingSeconds <= 10 && engineStatus === 'playing' ? ' is-low' : ''
              }`}
            >
              <span className="whack-stat-label">时间</span>
              <strong className="whack-stat-value" data-testid="time">
                {remainingSeconds}s
              </strong>
              <span className="whack-timebar" aria-hidden="true">
                <i style={{ width: `${timePercent}%` }} data-testid="timebar" />
              </span>
            </div>
            <div className="whack-stat whack-stat-best">
              <span className="whack-stat-label">最佳</span>
              <strong className="whack-stat-value" data-testid="best">
                {best}
              </strong>
            </div>
          </div>
        </header>

        <div ref={wrapRef} className="whack-arena-wrap">
          <div
            className="whack-board"
            data-testid="board"
            role="group"
            aria-label="打地鼠洞口，3 列 3 行"
            style={{
              width: boardPx,
              height: boardPx,
              padding: boardPad,
              gridTemplateColumns: `repeat(${BOARD_COLS}, ${cellPx}px)`,
              gridTemplateRows: `repeat(${BOARD_COLS}, ${cellPx}px)`,
            }}
          >
            {Array.from({ length: HOLE_COUNT }, (_, hole) => {
              const mole = activeMoles.get(hole);
              const moleType = mole?.type;
              const holeEffects = effectsByHole.get(hole) ?? [];
              const label = moleType
                ? `第 ${hole + 1} 个洞口：${MOLE_LABELS[moleType]}`
                : `第 ${hole + 1} 个洞口：空`;
              return (
                <button
                  key={hole}
                  type="button"
                  className={`whack-hole${moleType ? ` is-active is-${moleType}` : ''}`}
                  data-testid={`hole-${hole}`}
                  data-hole={hole}
                  data-mole={moleType ?? ''}
                  aria-label={label}
                  onPointerDown={(event) => handleHolePointerDown(hole, event)}
                  onClick={(event) => handleHoleClick(hole, event.detail)}
                >
                  <span className="whack-burrow" aria-hidden="true" />
                  <span className="whack-mole-slot" aria-hidden="true">
                    {mole && (
                      <span
                        key={`${engine.round}-${mole.id}`}
                        className={`whack-mole is-${mole.type}`}
                      >
                        <MoleSprite type={mole.type} />
                      </span>
                    )}
                  </span>
                  <span className="whack-burrow-front" aria-hidden="true" />
                  <span className="whack-hole-fx" aria-hidden="true">
                    {holeEffects.map((effect) => (
                      <span
                        key={effect.key}
                        className={`whack-fx is-${effect.kind}`}
                        data-testid="hit-fx"
                        data-kind={effect.kind}
                      >
                        <span className="whack-fx-burst" />
                        <strong className="whack-fx-text">{effect.text}</strong>
                        {effect.sub && <em className="whack-fx-sub">{effect.sub}</em>}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          {engineStatus === 'countdown' && !paused && (
            <div className="whack-countdown" data-testid="countdown" aria-live="polite">
              <span key={countdown} className="whack-countdown-num">
                {countdown}
              </span>
              <span className="whack-countdown-label">准备敲打！</span>
            </div>
          )}

          {displayStatus === 'idle' && (
            <div className="whack-overlay whack-idle-overlay" data-testid="idle-overlay">
              <div className="whack-card whack-idle-card">
                <MoleEmblem />
                <h2 className="whack-card-title">地鼠出洞啦！</h2>
                <p className="whack-card-sub">45 秒限时 · 敲得越快，连击倍率越高</p>
                <ul className="whack-rules">
                  <li>
                    普通地鼠 <b>+10</b> · 金色地鼠 <b>+30</b>
                  </li>
                  <li>连击每满 3 次倍率 +1，最高 x5</li>
                  <li>打到炸弹 -15 并断连；漏击断连不扣分</li>
                </ul>
                <button
                  type="button"
                  className="whack-btn whack-btn-primary"
                  data-testid="start-btn"
                  onClick={startRound}
                >
                  开始游戏
                </button>
              </div>
            </div>
          )}

          {displayStatus === 'paused' && (
            <div className="whack-overlay whack-pause-overlay" data-testid="pause-overlay">
              <div className="whack-pause-chip">
                <span className="whack-pause-icon" aria-hidden="true">
                  ❚❚
                </span>
                <span>已暂停 · 计时与地鼠已冻结</span>
              </div>
            </div>
          )}

          {result && displayStatus === 'finished' && (
            <div
              className="whack-overlay whack-result-overlay"
              data-testid="result-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="回合结算"
            >
              {result.isNewBest && (
                <div className="whack-confetti" aria-hidden="true">
                  {CONFETTI_PIECES.map((piece, index) => (
                    <span
                      key={index}
                      style={{
                        left: `${piece.left}%`,
                        width: piece.width,
                        height: piece.height,
                        backgroundColor: piece.color,
                        animationDelay: `${piece.delay}s`,
                        animationDuration: `${piece.duration}s`,
                        transform: `rotate(${piece.rotate}deg)`,
                      }}
                    />
                  ))}
                </div>
              )}
              <div className="whack-card whack-result-card">
                <div className="whack-result-kicker">
                  {getDifficulty(result.result.difficulty).label}难度 · 45 秒
                </div>
                <h2 className="whack-result-title">{result.isNewBest ? '新纪录！' : '时间到！'}</h2>
                <div className="whack-result-score">
                  <span>本局得分</span>
                  <strong data-testid="result-score">{result.result.score}</strong>
                </div>
                {result.isNewBest && (
                  <span className="whack-record-badge" data-testid="new-record">
                    ★ 新纪录
                  </span>
                )}
                <div className="whack-result-stats">
                  <div>
                    <span>命中</span>
                    <strong data-testid="result-hits">{result.result.hits}</strong>
                  </div>
                  <div>
                    <span>漏击</span>
                    <strong data-testid="result-missed">{result.result.missed}</strong>
                  </div>
                  <div>
                    <span>误击</span>
                    <strong data-testid="result-mistakes">{result.result.mistakes}</strong>
                  </div>
                  <div>
                    <span>最大连击</span>
                    <strong data-testid="result-max-combo">{result.result.maxCombo}</strong>
                  </div>
                  <div>
                    <span>金色地鼠</span>
                    <strong data-testid="result-golden">{result.result.goldenHits}</strong>
                  </div>
                </div>
                <div className="whack-result-best" data-testid="result-best">
                  最高分 <strong>{result.best}</strong>
                </div>
                <button
                  type="button"
                  className="whack-btn whack-btn-primary"
                  data-testid="again-btn"
                  onClick={startRound}
                >
                  再来一局
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="whack-hint">点按地鼠得分 · 金色 +30 · 炸弹 -15 且断连 · 漏击断连不扣分</div>
      </div>
    </div>
  );
}
