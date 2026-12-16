import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './ReactionTestGame';
import { ReactionEngine, evaluateBest, sanitizeBestAverage, type RunResult } from './engine';

const store = storage.game('reaction-test');
const BEST_KEY = 'best';

interface ResultState {
  result: RunResult;
  best: number | null;
  isNewBest: boolean;
}

function formatMs(value: number | null): string {
  return value === null ? '—' : `${value} ms`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** 反应时间数字从 0 滚动到最终值，减少动态偏好时直接显示结果。 */
function RollingMs({ value }: { value: number }) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let frame = 0;
    const startedAt = performance.now();
    const duration = 380;
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setDisplay(Math.round(value * eased));
      if (progress < 1) frame = requestAnimationFrame(step);
      else setDisplay(value);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  const shown = prefersReducedMotion() ? value : display;

  return (
    <strong
      className={`rt-reaction-value${value < 200 ? ' is-fast' : value <= 300 ? ' is-good' : ''}`}
      data-testid="last-reaction"
    >
      {shown}
      <small>ms</small>
    </strong>
  );
}

export function ReactionTestApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new ReactionEngine());
  const [, setTick] = useState(0);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [best, setBest] = useState<number | null>(() =>
    sanitizeBestAverage(store.get<unknown>(BEST_KEY, null)),
  );
  const bestRef = useRef(best);
  const [result, setResult] = useState<ResultState | null>(null);
  const resultRef = useRef<ResultState | null>(null);
  const pauseSoundRef = useRef(paused);

  const refresh = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  const finalize = useCallback((runResult: RunResult) => {
    if (resultRef.current) return;
    const evaluation = evaluateBest(bestRef.current, runResult.average);
    bestRef.current = evaluation.best;
    setBest(evaluation.best);
    if (evaluation.best !== null) store.set(BEST_KEY, evaluation.best);
    const next: ResultState = {
      result: runResult,
      best: evaluation.best,
      isNewBest: evaluation.isNewBest,
    };
    resultRef.current = next;
    setResult(next);
    setTick((tick) => tick + 1);
    sound.play(evaluation.isNewBest ? 'powerup' : 'win');
  }, []);

  // 平台暂停/恢复：等待与目标阶段重新等待本轮，反馈阶段顺延停留时间。
  useEffect(() => {
    const apply = (next: boolean) => {
      if (pauseSoundRef.current !== next) sound.play('click');
      pauseSoundRef.current = next;
      const now = Date.now();
      setPaused(next);
      if (next) engine.pause(now);
      else engine.resume(now);
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, engine]);

  const status = engine.status;

  // 只有在等待目标或反馈停留时才需要逐帧推进；目标亮起的检测延迟控制在一帧内。
  useEffect(() => {
    if (paused) return;
    if (status !== 'waiting' && status !== 'feedback') return;
    let frame = 0;
    const step = () => {
      const events = engine.update(Date.now());
      let changed = false;
      for (const event of events) {
        changed = true;
        if (event.type === 'target-show') sound.play('tick');
        if (event.type === 'waiting') sound.play('click');
        if (event.type === 'finish') finalize(event.result);
      }
      if (changed) setTick((tick) => tick + 1);
      if (engine.status === 'waiting' || engine.status === 'feedback') {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [paused, status, engine, finalize]);

  const startRun = useCallback(() => {
    if (paused) return;
    if (!engine.start(Date.now())) return;
    resultRef.current = null;
    setResult(null);
    refresh();
    sound.play('click');
  }, [engine, paused, refresh]);

  const handlePress = useCallback(() => {
    if (paused) return;
    const outcome = engine.press(Date.now());
    if (outcome.kind === 'noop') return;
    refresh();
    if (outcome.kind === 'hit') {
      sound.play(outcome.times.length >= engine.rounds ? 'wave' : 'score');
    } else {
      sound.play('error');
    }
  }, [engine, paused, refresh]);

  // 空格：开始 / 出手 / 再来一局；避免在输入框和组合键上误触。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      event.preventDefault();
      if (paused) return;
      if (engine.status === 'idle' || engine.status === 'finished') {
        startRun();
        return;
      }
      handlePress();
    };
    window.addEventListener('keydown', handleKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, paused, startRun, handlePress]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (paused) return;
    if (engine.status === 'idle' || engine.status === 'finished') return;
    handlePress();
  };

  const displayRound = status === 'idle' ? 1 : Math.min(Math.max(engine.round, 1), engine.rounds);
  const bestText = formatMs(best);
  const activeIndex = status === 'idle' || status === 'finished' ? -1 : engine.round - 1;

  let liveText = '';
  if (status === 'idle') liveText = '准备开始';
  else if (status === 'waiting') liveText = '等待目标信号';
  else if (status === 'target') liveText = '目标出现，立即点击';
  else if (status === 'feedback') {
    liveText =
      engine.feedbackKind === 'hit' && engine.lastReactionMs !== null
        ? `本轮反应 ${engine.lastReactionMs} 毫秒`
        : '抢跑，本轮作废';
  } else if (status === 'finished' && result) {
    liveText = `挑战结束，平均 ${result.result.average} 毫秒，评级 ${result.result.rating.label}`;
  } else if (status === 'paused') {
    liveText = '已暂停';
  }

  return (
    <div
      className="rt-root"
      data-status={status}
      data-paused={paused ? 'true' : 'false'}
      data-feedback={engine.feedbackKind ?? 'none'}
      data-testid="reaction-root"
      onPointerDown={handlePointerDown}
    >
      <div className="rt-shell">
        <header className="rt-hud">
          <div className="rt-brand">
            <span className="rt-brand-mark" aria-hidden="true">
              <i />
              <i />
              <b />
            </span>
            <div className="rt-brand-text">
              <h1>反应挑战</h1>
              <p>REFLEX SIGNAL</p>
            </div>
          </div>
          <div className="rt-hud-side">
            <div className="rt-hud-chip">
              <span>轮次</span>
              <strong data-testid="round-label">
                {displayRound} / {engine.rounds}
              </strong>
            </div>
            <div className="rt-hud-chip rt-hud-chip--best">
              <span>最佳平均</span>
              <strong data-testid="best-average">{bestText}</strong>
            </div>
          </div>
        </header>

        <ol className="rt-rounds" aria-label="每轮反应时间">
          {Array.from({ length: engine.rounds }, (_, index) => {
            const time = engine.times[index];
            const done = time !== undefined;
            const active = index === activeIndex;
            return (
              <li
                key={index}
                className={`rt-round${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}
                aria-current={active ? 'step' : undefined}
                data-testid={`round-pip-${index + 1}`}
              >
                <span className="rt-round-no">R{index + 1}</span>
                <span className="rt-round-time">{done ? time : '—'}</span>
              </li>
            );
          })}
        </ol>

        <main className="rt-stage" aria-label="反应测试区域">
          <div className="rt-stage-lines" aria-hidden="true" />
          <span className="rt-sr-only" aria-live="polite">
            {liveText}
          </span>

          {status === 'idle' && !paused && (
            <div className="rt-start" data-testid="start-overlay">
              <div className="rt-start-card">
                <span className="rt-start-kicker">5 ROUNDS · REACTION</span>
                <h2>信号亮起，立刻出手</h2>
                <p className="rt-start-copy">
                  目标会在 0.9–2.6 秒内的随机时刻出现。看到它的一瞬间点击、触摸或按空格。
                </p>
                <ul className="rt-start-rules">
                  <li>
                    <b>5</b>
                    <span>轮取平均</span>
                  </li>
                  <li>
                    <b>抢跑</b>
                    <span>本轮作废</span>
                  </li>
                  <li>
                    <b>刷新</b>
                    <span>最佳平均</span>
                  </li>
                </ul>
                <button
                  type="button"
                  className="rt-btn rt-btn--primary"
                  onClick={startRun}
                  data-testid="start-btn"
                >
                  开始挑战
                </button>
                <p className="rt-start-best">
                  历史最佳平均：<b data-testid="start-best">{bestText}</b>
                </p>
              </div>
            </div>
          )}

          {status === 'waiting' && !paused && (
            <div className="rt-wait" data-testid="waiting">
              <div className="rt-wait-rings" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <p className="rt-wait-title">等待信号…</p>
              <p className="rt-wait-hint">目标随时可能出现，别抢跑</p>
            </div>
          )}

          {status === 'target' && !paused && engine.targetStyle && (
            <div className="rt-target-stage" data-testid="target" data-tone={engine.targetStyle.id}>
              <div className={`rt-target rt-tone--${engine.targetStyle.id}`}>
                <span
                  className={`rt-shape rt-shape--${engine.targetStyle.shape}`}
                  aria-hidden="true"
                />
              </div>
              <p className="rt-target-caption">{engine.targetStyle.label} · 现在！</p>
            </div>
          )}

          {status === 'feedback' && !paused && engine.feedbackKind === 'hit' && (
            <div className="rt-hit" data-testid="hit-feedback">
              <p className="rt-hit-round">第 {engine.round} 轮反应</p>
              <RollingMs value={engine.lastReactionMs ?? 0} />
              <p className="rt-hit-hint">稳住，下一轮马上开始</p>
            </div>
          )}

          {status === 'feedback' && !paused && engine.feedbackKind === 'false-start' && (
            <div className="rt-false" data-testid="false-start">
              <span className="rt-false-badge">抢跑</span>
              <strong>信号还没出现！</strong>
              <p>本轮作废，马上重新等待信号</p>
            </div>
          )}

          {paused && (
            <div className="rt-pause" data-testid="pause-overlay">
              <div className="rt-pause-chip">
                <span aria-hidden="true">❚❚</span> 已暂停 · 继续后本轮重新等待
              </div>
            </div>
          )}
        </main>

        <footer className="rt-foot">
          <span>
            <kbd>空格</kbd> 也可以出手
          </span>
          <span>
            <kbd>点击</kbd> 任意位置
          </span>
          <span className="rt-foot-tip">抢跑作废本轮 · 暂停时长不计入反应</span>
        </footer>
      </div>

      {result && (
        <div
          className="rt-result"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rt-result-title"
          data-testid="result-overlay"
        >
          <div className="rt-result-card">
            <span className="rt-result-kicker">
              CHALLENGE COMPLETE · {result.result.count} 轮完成
            </span>
            <h2 id="rt-result-title">本轮成绩</h2>

            <div
              className={`rt-rating rt-rating--${result.result.rating.id}`}
              data-rating={result.result.rating.id}
            >
              <span className="rt-rating-ring" aria-hidden="true" />
              <strong data-testid="result-rating">{result.result.rating.label}</strong>
              <em>
                平均 <b data-testid="result-average">{result.result.average}</b> ms
              </em>
            </div>
            <p className="rt-result-blurb">{result.result.rating.blurb}</p>

            <div className="rt-result-grid">
              <div>
                <span>最快</span>
                <b data-testid="result-fastest">{result.result.fastest} ms</b>
              </div>
              <div>
                <span>最慢</span>
                <b data-testid="result-slowest">{result.result.slowest} ms</b>
              </div>
              <div>
                <span>抢跑</span>
                <b data-testid="result-false-starts">{result.result.falseStarts}</b>
              </div>
              <div>
                <span>轮数</span>
                <b>
                  {result.result.count} / {engine.rounds}
                </b>
              </div>
            </div>

            <div className="rt-result-times" aria-label="每轮反应时间">
              {result.result.times.map((time, index) => (
                <span
                  key={index}
                  className={`rt-result-time${time === result.result.fastest ? ' is-fastest' : ''}`}
                  data-testid={`result-time-${index + 1}`}
                >
                  <i>R{index + 1}</i>
                  <b>{time}</b>
                </span>
              ))}
            </div>

            <div className="rt-result-best" data-testid="result-best">
              <span>历史最佳平均</span>
              <b>{formatMs(result.best)}</b>
              {result.isNewBest && (
                <em className="rt-record-badge" data-testid="new-record">
                  新纪录
                </em>
              )}
            </div>

            <button
              type="button"
              className="rt-btn rt-btn--primary rt-btn--wide"
              onClick={startRun}
              data-testid="again-btn"
            >
              再来一局
            </button>
            <p className="rt-result-hint">
              按 <kbd>空格</kbd> 立即再来一局
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
