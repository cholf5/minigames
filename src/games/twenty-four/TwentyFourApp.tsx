import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './TwentyFourGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  OPERATORS,
  OPERATOR_FROM_KEY,
  OPERATOR_SYMBOLS,
  TwentyFourEngine,
  applyCompletion,
  formatFraction,
  formatTime,
  isDifficultyId,
  sanitizeStats,
  scoreCompletion,
  type DifficultyId,
  type HintStep,
  type MergeSuccess,
  type Operator,
  type ScoreBreakdown,
  type TwentyFourStats,
} from './engine';

const store = storage.game('twenty-four');
const DIFFICULTY_KEY = 'difficulty';
const STATS_KEY = 'stats';
const CLOCK_INTERVAL_MS = 250;

function nowMs(): number {
  return Date.now();
}

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadStats(): TwentyFourStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, EMPTY_STATS));
}

const OP_TEST_IDS: Readonly<Record<Operator, string>> = {
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
};

const OP_ARIA: Readonly<Record<Operator, string>> = {
  '+': '加',
  '-': '减',
  '*': '乘',
  '/': '除',
};

const NO_SOLUTION_TEXT = '当前牌面已经凑不出 24，试试撤销或换一题。';

interface ResultState {
  breakdown: ScoreBreakdown;
  totalScore: number;
  combo: number;
  timeMs: number;
  moves: number;
  hintsUsed: number;
  newHighScore: boolean;
}

interface FxState {
  seq: number;
  cardId: number | null;
  gained: number;
}

function nextFx(prev: FxState, cardId: number | null = null, gained = 0): FxState {
  return { seq: prev.seq + 1, cardId, gained };
}

function HudStat({
  label,
  value,
  testId,
  tone,
}: {
  label: string;
  value: string;
  testId: string;
  tone: 'gold' | 'rose' | 'cyan';
}) {
  return (
    <div className={`tf-stat tf-stat-${tone}`}>
      <span className="tf-stat-label">{label}</span>
      <span className="tf-stat-value" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

/** 24 点：在隔离的 React root 中运行，平台暂停通过 PauseController 同步到规则引擎。 */
export function TwentyFourApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new TwentyFourEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [stats, setStats] = useState<TwentyFourStats>(loadStats);
  const statsRef = useRef(stats);
  const [sessionScore, setSessionScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(nowMs);
  const [, setTick] = useState(0);
  const [hintMode, setHintMode] = useState<0 | 1 | 2>(0);
  const [hintText, setHintText] = useState('');
  const [hintStep, setHintStep] = useState<HintStep | null>(null);
  const [fx, setFx] = useState<FxState>({ seq: 0, cardId: null, gained: 0 });
  const [result, setResult] = useState<ResultState | null>(null);

  const running = engine.status === 'playing' && engine.startedAt !== null && !paused;

  const sync = useCallback(() => {
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, []);

  const clearHint = useCallback(() => {
    setHintMode(0);
    setHintText('');
    setHintStep(null);
  }, []);

  // 计时器：只在真正跑表时启动，退出 / 暂停 / 通关都会清理。
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), CLOCK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [running]);

  // 平台暂停：冻结引擎计时并锁住输入，遮罩由 paused 状态渲染。
  useEffect(() => {
    const apply = (next: boolean) => {
      setPaused(next);
      if (next) engine.pause(nowMs());
      else engine.resume(nowMs());
      setClock(nowMs());
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, engine]);

  const handleMerge = useCallback(
    (merge: MergeSuccess) => {
      if (merge.won) {
        const timeMs = merge.elapsedMs;
        const nextCombo = combo + 1;
        const breakdown = scoreCompletion({
          timeMs,
          merges: merge.moves,
          hintsUsed: engine.hintsUsed,
          combo: nextCombo,
        });
        const totalScore = sessionScore + breakdown.total;
        const previousStats = statsRef.current;
        const nextStats = applyCompletion(previousStats, {
          score: totalScore,
          combo: nextCombo,
          timeMs,
        });
        statsRef.current = nextStats;
        setStats(nextStats);
        store.set(STATS_KEY, nextStats);
        setSessionScore(totalScore);
        setCombo(nextCombo);
        setResult({
          breakdown,
          totalScore,
          combo: nextCombo,
          timeMs,
          moves: merge.moves,
          hintsUsed: engine.hintsUsed,
          newHighScore: nextStats.highScore > previousStats.highScore,
        });
        clearHint();
        setFx((prev) => nextFx(prev, merge.card.id, breakdown.total));
        sound.play('win');
        return;
      }

      if (merge.stuck) {
        setCombo(0);
        clearHint();
        setFx((prev) => nextFx(prev, merge.card.id));
        sound.play('lose');
        return;
      }

      clearHint();
      setFx((prev) => nextFx(prev, merge.card.id));
      sound.play('move');
    },
    [clearHint, combo, engine, sessionScore],
  );

  const handleTap = useCallback(
    (cardId: number) => {
      if (!started || paused) return;
      const outcome = engine.tapCard(cardId, nowMs());
      if (outcome.kind === 'selected') {
        sound.play('click');
      } else if (outcome.kind === 'deselected') {
        sound.play('click');
      } else if (outcome.kind === 'merged') {
        handleMerge(outcome.merge);
      } else if (outcome.reason === 'divide-by-zero') {
        sound.play('error');
      }
      sync();
    },
    [engine, handleMerge, paused, started, sync],
  );

  const handleOperator = useCallback(
    (op: Operator) => {
      if (!started || paused) return;
      const outcome = engine.chooseOperator(op);
      if (outcome.kind === 'selected') sound.play('select');
      else if (outcome.kind === 'deselected') sound.play('click');
      else if (outcome.reason === 'no-card-selected') sound.play('error');
      sync();
    },
    [engine, paused, started, sync],
  );

  const handleUndo = useCallback(() => {
    if (!started || paused) return;
    if (engine.undo()) {
      clearHint();
      sound.play('click');
    }
    sync();
  }, [clearHint, engine, paused, started, sync]);

  const handleReset = useCallback(() => {
    if (!started || paused) return;
    engine.resetRound();
    clearHint();
    setResult(null);
    setFx((prev) => nextFx(prev));
    sound.play('click');
    sync();
  }, [clearHint, engine, paused, started, sync]);

  const handleSkip = useCallback(() => {
    if (!started || paused) return;
    engine.newPuzzle();
    setCombo(0);
    setResult(null);
    clearHint();
    setFx((prev) => nextFx(prev));
    sound.play('click');
    sync();
  }, [clearHint, engine, paused, started, sync]);

  const handleNext = useCallback(() => {
    engine.newPuzzle();
    setResult(null);
    clearHint();
    setFx((prev) => nextFx(prev));
    sound.play('click');
    sync();
  }, [clearHint, engine, sync]);

  const handleRetry = useCallback(() => {
    engine.resetRound();
    setResult(null);
    setCombo(0);
    clearHint();
    setFx((prev) => nextFx(prev));
    sound.play('click');
    sync();
  }, [clearHint, engine, sync]);

  const handleStart = useCallback(() => {
    setStarted(true);
    sound.play('click');
    sync();
  }, [sync]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      engine.setDifficulty(id);
      setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      setCombo(0);
      setResult(null);
      clearHint();
      setFx((prev) => nextFx(prev));
      sound.play('click');
      sync();
    },
    [clearHint, difficulty, engine, paused, sync],
  );

  const handleHint = useCallback(() => {
    if (!started || paused || engine.status !== 'playing') return;
    if (hintMode === 0) {
      const step = engine.hintStep();
      if (step) {
        setHintStep(step);
        setHintText(`下一步：${step.text}`);
        setHintMode(1);
        sound.play('tick');
      } else {
        setHintStep(null);
        setHintText(NO_SOLUTION_TEXT);
        setHintMode(2);
        sound.play('error');
      }
    } else if (hintMode === 1) {
      const solution = engine.revealSolution();
      if (solution) {
        setHintStep(null);
        setHintText(`完整解法：${solution}`);
        setHintMode(2);
        sound.play('tick');
      } else {
        setHintStep(null);
        setHintText(NO_SOLUTION_TEXT);
        setHintMode(2);
        sound.play('error');
      }
    }
    sync();
  }, [engine, hintMode, paused, started, sync]);

  // 键盘：数字键选第 n 张牌，+ − * / 选运算符，Z/R/H/N 对应按钮。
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
      if (paused) return;

      if (!started) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          handleStart();
        }
        return;
      }
      if (result) {
        if (event.key === 'Enter' || event.key === 'n' || event.key === 'N') {
          event.preventDefault();
          handleNext();
        }
        return;
      }
      if (engine.status === 'stuck') {
        if (event.key === 'Enter') {
          event.preventDefault();
          handleRetry();
        }
        return;
      }
      if (engine.status !== 'playing') return;

      if (/^[1-9]$/.test(event.key)) {
        const index = Number(event.key) - 1;
        const card = engine.cards[index];
        if (card) {
          event.preventDefault();
          handleTap(card.id);
        }
        return;
      }
      const op = OPERATOR_FROM_KEY[event.key];
      if (op) {
        event.preventDefault();
        handleOperator(op);
        return;
      }
      switch (event.key) {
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
        case 'h':
        case 'H':
          event.preventDefault();
          handleHint();
          break;
        case 'n':
        case 'N':
          event.preventDefault();
          handleSkip();
          break;
        case 'Escape':
          engine.clearSelection();
          sync();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    engine,
    handleHint,
    handleNext,
    handleOperator,
    handleReset,
    handleRetry,
    handleSkip,
    handleStart,
    handleTap,
    handleUndo,
    paused,
    result,
    started,
    sync,
  ]);

  const elapsedMs = engine.elapsed(clock);
  const status = engine.status;
  const canPlay = started && !paused;
  const hintACard = hintStep?.aId ?? null;
  const hintBCard = hintStep?.bId ?? null;
  const hintOp = hintMode === 1 ? (hintStep?.op ?? null) : null;

  return (
    <div className="tf-root" data-testid="twenty-four-root">
      <div className="tf-aura" aria-hidden="true" />
      <div className="tf-shell">
        <header className="tf-head">
          <div className="tf-brand" aria-label="24 点">
            <span className="tf-brand-num">24</span>
            <span className="tf-brand-dot">点</span>
          </div>
          <div className="tf-hud">
            <div className="tf-score-wrap">
              <HudStat label="得分" value={String(sessionScore)} testId="score" tone="gold" />
              {fx.gained > 0 && (
                <span key={fx.seq} className="tf-score-float" data-testid="score-gain">
                  +{fx.gained}
                </span>
              )}
            </div>
            <HudStat label="连击" value={`×${combo}`} testId="combo" tone="rose" />
            <HudStat label="用时" value={formatTime(elapsedMs)} testId="time" tone="cyan" />
          </div>
        </header>

        <div className="tf-sub">
          <div className="tf-diffs" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((def) => (
              <button
                key={def.id}
                type="button"
                className={`tf-diff${difficulty === def.id ? ' is-active' : ''}`}
                aria-pressed={difficulty === def.id}
                disabled={paused}
                data-testid={`difficulty-${def.id}`}
                onClick={() => handleDifficulty(def.id)}
              >
                {def.label}
              </button>
            ))}
          </div>
          <div className="tf-meta">
            <span data-testid="moves">步数 {engine.moves}</span>
            <span className="tf-meta-sep" aria-hidden="true">
              ·
            </span>
            <span data-testid="remaining">{engine.remaining} 张牌</span>
          </div>
        </div>

        <main className="tf-stage">
          <div className="tf-target" aria-hidden="true">
            <span className="tf-target-caption">凑出</span>
            <span className="tf-target-number">24</span>
            <span className="tf-target-dots">
              {[0, 1, 2, 3].map((index) => (
                <i key={index} className={index < engine.remaining ? 'is-on' : ''} />
              ))}
            </span>
          </div>

          <div className="tf-cards" role="group" aria-label="数字牌">
            {engine.cards.map((card, index) => {
              const selected = engine.selectedCardId === card.id;
              const isHinted = card.id === hintACard || card.id === hintBCard;
              const valueText = formatFraction(card.value);
              const classes = [
                'tf-card',
                selected ? 'is-selected' : '',
                isHinted ? 'is-hinted' : '',
                fx.cardId === card.id ? 'is-new' : '',
                valueText.length > 3 ? 'is-long' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={card.id}
                  type="button"
                  className={classes}
                  style={{ '--i': index } as CSSProperties}
                  data-testid={`card-${index}`}
                  data-card-id={card.id}
                  data-value={valueText}
                  aria-pressed={selected}
                  aria-label={`第 ${index + 1} 张牌：${valueText}${card.expression ? `（${card.expression}）` : ''}`}
                  disabled={!canPlay || status !== 'playing'}
                  onClick={() => handleTap(card.id)}
                >
                  <span className="tf-card-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="tf-card-value">{valueText}</span>
                  {card.expression && <span className="tf-card-expr">{card.expression}</span>}
                  {fx.cardId === card.id && (
                    <span key={fx.seq} className="tf-card-flash" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="tf-ops" role="group" aria-label="选择运算符">
            {OPERATORS.map((op) => {
              const active = engine.selectedOp === op;
              return (
                <button
                  key={op}
                  type="button"
                  className={`tf-op${active ? ' is-active' : ''}${hintOp === op ? ' is-hinted' : ''}`}
                  data-testid={`op-${OP_TEST_IDS[op]}`}
                  aria-pressed={active}
                  aria-label={`${OP_ARIA[op]}法`}
                  disabled={!canPlay || status !== 'playing' || engine.selectedCardId === null}
                  onClick={() => handleOperator(op)}
                >
                  <span className="tf-op-glyph" aria-hidden="true">
                    {OPERATOR_SYMBOLS[op]}
                  </span>
                  <span className="tf-op-name" aria-hidden="true">
                    {OP_ARIA[op]}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            className={`tf-hint${hintMode > 0 ? ' is-on' : ''}${hintMode === 2 ? ' is-full' : ''}`}
            data-testid="hint-text"
            aria-live="polite"
          >
            {hintText ||
              (engine.selectedCardId === null
                ? '先点一张数字牌，再选择运算符，最后点另一张牌合并。'
                : engine.selectedOp === null
                  ? '已选中一张牌，选择一个运算符。'
                  : '再点另一张牌完成合并。')}
          </div>
        </main>

        <div className="tf-actions">
          <button
            type="button"
            className="tf-action"
            data-testid="undo"
            disabled={!canPlay || !engine.canUndo}
            onClick={handleUndo}
          >
            撤销
          </button>
          <button
            type="button"
            className="tf-action"
            data-testid="reset"
            disabled={!canPlay || status !== 'playing'}
            onClick={handleReset}
          >
            重置
          </button>
          <button
            type="button"
            className="tf-action"
            data-testid="hint"
            disabled={!canPlay || status !== 'playing' || hintMode === 2}
            onClick={handleHint}
          >
            {hintMode === 0 ? '提示' : hintMode === 1 ? '看解法' : '已提示'}
          </button>
          <button
            type="button"
            className="tf-action"
            data-testid="skip"
            disabled={!canPlay}
            onClick={handleSkip}
          >
            换题
          </button>
        </div>

        <div className="tf-records" data-testid="records">
          <span>已完成 {stats.solved} 题</span>
          <span>最佳连击 ×{stats.bestCombo}</span>
          <span>最高分 {stats.highScore}</span>
          {stats.bestTimeMs !== null && <span>最快 {formatTime(stats.bestTimeMs)}</span>}
        </div>
      </div>

      {!started && (
        <div
          className="tf-overlay"
          data-testid="start-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="开始 24 点"
        >
          <div className="tf-panel">
            <div className="tf-panel-badge" aria-hidden="true">
              24
            </div>
            <h2>凑出 24 点</h2>
            <ul className="tf-rules">
              <li>四张数字牌，每张恰好用一次。</li>
              <li>点一张牌，选运算符，再点另一张牌合并。</li>
              <li>只能用 + − × ÷ 与括号，结果可以出现分数。</li>
              <li>最快三步行完；连击与用时决定得分。</li>
            </ul>
            <button
              type="button"
              className="tf-primary"
              data-testid="start-btn"
              onClick={handleStart}
            >
              开始挑战
            </button>
          </div>
        </div>
      )}

      {result && !paused && (
        <div
          className="tf-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="凑出 24"
        >
          <div className="tf-panel tf-panel-win">
            <div className="tf-panel-badge is-win" aria-hidden="true">
              ✓
            </div>
            <h2>凑出 24！</h2>
            <p className="tf-panel-sub">
              用时 {formatTime(result.timeMs)} · {result.moves} 步 · 提示 {result.hintsUsed} 次
            </p>
            <div className="tf-breakdown">
              <span>
                基础 <b>{result.breakdown.base}</b>
              </span>
              <span>
                速度 <b>+{result.breakdown.timeBonus}</b>
              </span>
              <span>
                步数 <b>+{result.breakdown.moveBonus}</b>
              </span>
              <span>
                提示 <b>−{result.breakdown.hintPenalty}</b>
              </span>
              <span>
                连击 <b>×{result.breakdown.multiplier}</b>
              </span>
            </div>
            <div className="tf-panel-total">
              <span>本题得分</span>
              <strong data-testid="result-score">+{result.breakdown.total}</strong>
            </div>
            <div className="tf-panel-note">
              <span data-testid="result-total">累计 {result.totalScore}</span>
              <span data-testid="result-combo">连击 ×{result.combo}</span>
            </div>
            {result.newHighScore && (
              <div className="tf-new-best" data-testid="new-best">
                新纪录！
              </div>
            )}
            <button
              type="button"
              className="tf-primary"
              data-testid="next-btn"
              onClick={handleNext}
            >
              下一题
            </button>
          </div>
        </div>
      )}

      {status === 'stuck' && !paused && !result && (
        <div
          className="tf-overlay"
          data-testid="stuck-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="本局未凑出 24"
        >
          <div className="tf-panel">
            <div className="tf-panel-badge is-warn" aria-hidden="true">
              ≈
            </div>
            <h2>最后一张不是 24</h2>
            <p className="tf-panel-sub">
              当前结果 <span className="tf-strong">{formatFraction(engine.cards[0]!.value)}</span>
              {engine.cards[0]!.expression ? `（${engine.cards[0]!.expression}）` : ''}，连击中断。
            </p>
            <div className="tf-panel-actions">
              <button
                type="button"
                className="tf-primary"
                data-testid="retry-btn"
                onClick={handleRetry}
              >
                重试本题
              </button>
              <button
                type="button"
                className="tf-ghost"
                data-testid="stuck-skip-btn"
                onClick={handleSkip}
              >
                换一题
              </button>
            </div>
          </div>
        </div>
      )}

      {paused && (
        <div
          className="tf-overlay is-pause"
          data-testid="pause-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="游戏已暂停"
        >
          <div className="tf-panel tf-panel-small">
            <div className="tf-pause-icon" aria-hidden="true">
              ❚❚
            </div>
            <h2>已暂停</h2>
            <p className="tf-panel-sub">计时与操作已冻结，点击工具栏的继续按钮回到牌桌。</p>
          </div>
        </div>
      )}
    </div>
  );
}
