import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './IdiomChainGame';
import {
  EMPTY_BEST,
  HINT_LIMIT,
  START_TIME_MS,
  TARGET_LENGTH,
  IdiomChainEngine,
  applyRunResult,
  sanitizeBest,
  type IdiomChainBest,
  type RunSummary,
} from './engine';
import type { IdiomEntry } from './idioms';

const store = storage.game('idiom-chain');
const BEST_KEY = 'best';

const DEFAULT_NOTE = '选出首字能接上尾字的成语，点击或按数字键 1–4';

function loadBest(): IdiomChainBest {
  return sanitizeBest(store.get<unknown>(BEST_KEY, EMPTY_BEST));
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

type NoteTone = 'neutral' | 'good' | 'bad' | 'warn';

interface NoteState {
  tone: NoteTone;
  text: string;
}

interface Flash {
  seq: number;
  kind: 'correct' | 'wrong';
}

interface RunResult extends RunSummary {
  deadEnd: boolean;
  lengthRecord: boolean;
  scoreRecord: boolean;
}

function Stat({
  label,
  value,
  tone,
  testId,
}: {
  label: string;
  value: string;
  tone: 'score' | 'combo' | 'length';
  testId: string;
}) {
  return (
    <div className={`idi-stat idi-stat-${tone}`}>
      <span className="idi-stat-label">{label}</span>
      <b className="idi-stat-value" data-testid={testId}>
        {value}
      </b>
    </div>
  );
}

/** 接龙链中的一张成语卡：首字与尾字分别用两色标出。 */
function ChainCard({ entry, isLast }: { entry: IdiomEntry; isLast: boolean }) {
  const chars = [...entry.text];
  return (
    <div className={`idi-chain-card${isLast ? ' is-last' : ''}`}>
      <span className="idi-chain-idiom" aria-label={entry.text}>
        <span className="idi-chain-head">{chars[0]}</span>
        {chars.slice(1, 3).join('')}
        <span className="idi-chain-tail">{chars[3]}</span>
      </span>
      <span className="idi-chain-py" aria-hidden="true">
        {entry.firstPinyin} · {entry.lastPinyin}
      </span>
    </div>
  );
}

/** 成语接龙：限时选择成语续接上一词尾字。 */
export function IdiomChainApp({ controller }: { controller: PauseController }) {
  const [engine, setEngine] = useState(() => new IdiomChainEngine());
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [best, setBest] = useState<IdiomChainBest>(loadBest);
  const bestRef = useRef(best);
  const [, setTick] = useState(0);
  const [note, setNote] = useState<NoteState>({ tone: 'neutral', text: DEFAULT_NOTE });
  const [flash, setFlash] = useState<Flash | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const resultHandled = useRef(false);
  const flashSeq = useRef(0);
  const chainRef = useRef<HTMLDivElement | null>(null);

  const sync = useCallback(() => setTick((value) => value + 1), []);

  const settle = useCallback(
    (target: IdiomChainEngine, deadEnd: boolean) => {
      if (resultHandled.current) return;
      if (target.status !== 'won' && target.status !== 'lost') return;
      resultHandled.current = true;
      const summary: RunSummary = {
        length: target.length,
        score: target.score,
        bestCombo: target.bestCombo,
        cleared: target.status === 'won',
      };
      const outcome = applyRunResult(bestRef.current, summary);
      bestRef.current = outcome.best;
      setBest(outcome.best);
      store.set(BEST_KEY, outcome.best);
      setResult({
        ...summary,
        deadEnd,
        lengthRecord: outcome.lengthRecord,
        scoreRecord: outcome.scoreRecord,
      });
      setNote({
        tone: summary.cleared ? 'good' : 'bad',
        text: summary.cleared ? '本局接龙完成，看看成绩吧' : '时间到，本局结束',
      });
      sound.play(summary.cleared ? 'win' : 'lose');
      sync();
    },
    [sync],
  );

  const startRun = useCallback(() => {
    const next = new IdiomChainEngine();
    const now = Date.now();
    next.begin(now);
    if (controller.isPaused()) next.pause(now);
    resultHandled.current = false;
    setEngine(next);
    setPaused(controller.isPaused());
    setResult(null);
    setFlash(null);
    setNote({ tone: 'neutral', text: DEFAULT_NOTE });
    sync();
    sound.play('select');
    if (next.status === 'won') settle(next, true);
  }, [controller, settle, sync]);

  const handleChoose = useCallback(
    (index: number) => {
      if (paused || engine.status !== 'playing') return;
      sound.play('click');
      const outcome = engine.choose(index, Date.now());
      if (outcome.kind === 'ignored') return;

      flashSeq.current += 1;
      if (outcome.kind === 'wrong') {
        setFlash({ seq: flashSeq.current, kind: 'wrong' });
        const loss = Math.round(outcome.penaltyMs / 1000);
        setNote({
          tone: 'bad',
          text: `接不上！扣 ${loss} 秒，连击清零，换一个试试`,
        });
        sound.play('error');
        sync();
        if (outcome.timeUp) settle(engine, false);
        return;
      }

      setFlash({ seq: flashSeq.current, kind: 'correct' });
      const bonus =
        outcome.timeBonusMs > 0 ? ` · +${(outcome.timeBonusMs / 1000).toFixed(1)} 秒` : '';
      const combo = outcome.combo > 1 ? ` · 连击 ×${outcome.combo}` : '';
      setNote({
        tone: 'good',
        text: `${outcome.entry.text} 接上了！+${outcome.points} 分${combo}${bonus}`,
      });
      if (outcome.combo >= 3 && outcome.combo % 3 === 0) sound.play('powerup');
      else sound.play(outcome.combo >= 3 ? 'score' : 'match');
      sync();
      if (outcome.finished) settle(engine, outcome.deadEnd);
    },
    [engine, paused, settle, sync],
  );

  const handleHint = useCallback(() => {
    if (paused) return;
    const outcome = engine.useHint(Date.now());
    if (outcome.kind === 'eliminated') {
      sound.play('flip');
      setNote({
        tone: 'warn',
        text: `已排除一个错误选项，还剩 ${outcome.hintsLeft} 次提示`,
      });
      sync();
      return;
    }
    if (outcome.kind === 'none') {
      if (outcome.reason === 'exhausted') {
        setNote({ tone: 'neutral', text: '本局提示已经用完，靠眼力继续吧' });
        sound.play('click');
      } else if (outcome.reason === 'nothing') {
        setNote({ tone: 'neutral', text: '错误选项都已经排除了' });
      }
    }
  }, [engine, paused, sync]);

  // 平台暂停/恢复：冻结倒计时与选择。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = Date.now();
      if (next) engine.pause(now);
      else engine.resume(now);
      setPaused(next);
      if (document.visibilityState === 'visible') sound.play('click');
      sync();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return () => {
      unsubscribe();
    };
  }, [controller, engine, sync]);

  // 倒计时：只在运行中每 100ms 推进一次时钟。
  const running = engine.status === 'playing' && !paused;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      engine.update(Date.now());
      sync();
      if (engine.status === 'lost') settle(engine, false);
    }, 100);
    return () => window.clearInterval(id);
  }, [running, engine, settle, sync]);

  // 反馈动画自动消退。
  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 620);
    return () => window.clearTimeout(id);
  }, [flash]);

  // 接龙链增长时自动滚到最新一张。
  useEffect(() => {
    const node = chainRef.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [engine.length]);

  // 物理键盘：1–4 选择，H 提示，Enter / 空格 开局或再来一局。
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
      const onButton = target?.tagName === 'BUTTON' || target?.tagName === 'A';

      if (engine.status === 'idle' || result) {
        if (event.key === 'Enter' || event.key === ' ') {
          if (onButton) return;
          event.preventDefault();
          startRun();
        }
        return;
      }
      if (paused || engine.status !== 'playing') return;

      const digit = /^(?:Digit|Numpad)?([1-4])$/.exec(event.key);
      if (digit) {
        event.preventDefault();
        handleChoose(Number(digit[1]) - 1);
      } else if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        handleHint();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine.status, result, paused, startRun, handleChoose, handleHint]);

  const active = engine.status === 'playing' && !paused;
  const secondsLeft = Math.ceil(engine.remainingMs / 1000);
  const lowTime = engine.status === 'playing' && secondsLeft <= 10;
  const remainingRatio = Math.max(0, Math.min(1, engine.remainingMs / START_TIME_MS));
  const chainProgress = Math.min(1, engine.length / TARGET_LENGTH);
  const recordLabel =
    result && result.lengthRecord && result.scoreRecord
      ? '双料新纪录'
      : result?.lengthRecord
        ? '长度新纪录'
        : result?.scoreRecord
          ? '得分新纪录'
          : null;
  const resultTitle = result
    ? result.cleared
      ? result.deadEnd
        ? '接龙到头'
        : `连成 ${result.length} 个！`
      : '时间用完了'
    : '';

  return (
    <div
      className="idi-root"
      data-testid="idiom-chain-root"
      data-status={engine.status}
      data-paused={paused ? 'true' : 'false'}
    >
      <div className="idi-halo" aria-hidden="true" />
      <div className="idi-shell">
        <header className="idi-head">
          <div className="idi-brand" aria-label="成语接龙">
            <span className="idi-seal" aria-hidden="true">
              成
            </span>
            <span className="idi-brand-text">
              <span className="idi-brand-name">成语接龙</span>
              <span className="idi-brand-sub">IDIOM CHAIN</span>
            </span>
          </div>
          <div className="idi-stats" aria-label="本局战绩">
            <Stat label="分数" value={String(engine.score)} tone="score" testId="score" />
            <Stat label="连击" value={String(engine.combo)} tone="combo" testId="combo" />
            <Stat
              label="已接"
              value={`${engine.length}/${TARGET_LENGTH}`}
              tone="length"
              testId="length"
            />
          </div>
        </header>

        <div className={`idi-timer${lowTime ? ' is-low' : ''}`}>
          <div className="idi-timer-head">
            <span className="idi-timer-label">剩余时间</span>
            <strong className="idi-timer-clock" data-testid="clock">
              {formatClock(engine.remainingMs)}
            </strong>
          </div>
          <div
            className="idi-timer-track"
            role="progressbar"
            aria-label="剩余时间"
            aria-valuemin={0}
            aria-valuemax={START_TIME_MS}
            aria-valuenow={engine.remainingMs}
          >
            <div className="idi-timer-fill" style={{ width: `${remainingRatio * 100}%` }} />
          </div>
        </div>

        <main className="idi-stage">
          <section className="idi-board" aria-label="成语接龙棋盘">
            <div className="idi-chain-block">
              <div className="idi-chain-meta">
                <span className="idi-chain-caption">接龙卷轴</span>
                <span className="idi-chain-progress" data-testid="chain-progress">
                  {engine.length} / {TARGET_LENGTH} 环
                </span>
              </div>
              <div className="idi-chain" ref={chainRef} data-testid="chain" aria-label="已成接龙">
                {engine.chain.length === 0 ? (
                  <div className="idi-chain-empty">开局成语会出现在这里</div>
                ) : (
                  engine.chain.map((entry, index) => (
                    <ChainCard
                      key={`${index}-${entry.text}`}
                      entry={entry}
                      isLast={index === engine.chain.length - 1}
                    />
                  ))
                )}
              </div>
              <div className="idi-chain-bar" aria-hidden="true">
                <div className="idi-chain-bar-fill" style={{ width: `${chainProgress * 100}%` }} />
              </div>
            </div>

            <div className="idi-target" aria-live="polite">
              <span className="idi-target-label">下一个成语，首字要接</span>
              <span className="idi-target-char" data-testid="target-char">
                {engine.targetChar || '？'}
              </span>
              <span className="idi-target-py" data-testid="target-pinyin">
                {engine.targetPinyin || '—'}
              </span>
            </div>

            <div
              className={`idi-options${flash ? ` is-${flash.kind}` : ''}`}
              key={`${engine.length}-${flash?.seq ?? 0}`}
              role="group"
              aria-label="候选成语"
            >
              {engine.options.map((option, index) => (
                <button
                  key={option.entry.text}
                  type="button"
                  className={`idi-option${option.eliminated ? ' is-out' : ''}`}
                  disabled={!active || option.eliminated}
                  aria-label={
                    option.eliminated
                      ? `${option.entry.text}，已被提示排除`
                      : `${option.entry.text}，${option.entry.meaning}`
                  }
                  data-testid={`option-${index}`}
                  data-eliminated={option.eliminated ? 'true' : 'false'}
                  onClick={() => handleChoose(index)}
                >
                  <span className="idi-option-key" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="idi-option-idiom">{option.entry.text}</span>
                  <span className="idi-option-py" aria-hidden="true">
                    {option.entry.firstPinyin} · {option.entry.lastPinyin}
                  </span>
                  <span className="idi-option-mean">{option.entry.meaning}</span>
                  {option.eliminated && <span className="idi-option-out">已排除</span>}
                </button>
              ))}
            </div>

            <div className="idi-actions">
              <button
                type="button"
                className="idi-btn idi-btn-hint"
                data-testid="hint"
                disabled={!engine.canHint}
                onClick={handleHint}
              >
                提示
                <span className="idi-hint-count" data-testid="hints-left">
                  {engine.hintsLeft}
                </span>
              </button>
              <span className="idi-rule-hint">
                按 <kbd>1</kbd>–<kbd>4</kbd> 选择 · <kbd>H</kbd> 提示
              </span>
            </div>

            <p
              className={`idi-note is-${note.tone}`}
              role="status"
              aria-live="polite"
              data-testid="note"
            >
              {note.text}
            </p>
          </section>
        </main>

        <footer className="idi-foot">
          <span>
            <kbd>1</kbd>–<kbd>4</kbd> 选择
          </span>
          <span>
            <kbd>H</kbd> 提示
          </span>
          <span>接对 +2.5 秒 · 接错 −4 秒</span>
        </footer>
      </div>

      {engine.status === 'idle' && !result && (
        <div className="idi-overlay" role="dialog" aria-modal="true" aria-label="开始成语接龙">
          <div className="idi-modal idi-start">
            <div className="idi-start-seal" aria-hidden="true">
              <span>成</span>
              <span>语</span>
              <span>接</span>
              <span>龙</span>
            </div>
            <h1 className="idi-title">成语接龙</h1>
            <p className="idi-tagline">以尾字起头，一环扣一环，看你能接多长。</p>
            <ul className="idi-rules">
              <li>每回合有四个候选成语，只有一个首字能接上当前尾字</li>
              <li>判定只看汉字：首字必须与尾字完全相同，同音不算</li>
              <li>接对得连击分并奖励 2.5 秒，接错扣 4 秒且连击清零</li>
              <li>60 秒内接满 {TARGET_LENGTH} 环即完成，接不下去也会结算</li>
              <li>每局 {HINT_LIMIT} 次提示，可排除一个错误选项</li>
              <li>400 条常见成语与原创释义，最佳长度与最高分本地保存</li>
            </ul>
            <p className="idi-best-line" data-testid="start-best">
              最佳 {best.bestLength} 环 · 最高 {best.bestScore} 分 · 已玩 {best.runs} 局
            </p>
            <button
              type="button"
              className="idi-primary"
              data-testid="start"
              onClick={startRun}
              autoFocus
            >
              开始接龙
              <kbd>Enter</kbd>
            </button>
            <p className="idi-fine">点击候选成语，或直接按数字键</p>
          </div>
        </div>
      )}

      {paused && engine.status === 'playing' && (
        <div className="idi-overlay idi-pause-overlay" data-testid="pause-overlay">
          <div className="idi-modal idi-pause">
            <span className="idi-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <h2>已暂停</h2>
            <p>倒计时与选项都已冻结</p>
          </div>
        </div>
      )}

      {result && (
        <div
          className={`idi-overlay${result.cleared ? ' is-win' : ' is-lose'}`}
          role="dialog"
          aria-modal="true"
          aria-label="本局结算"
          data-testid="result"
          data-result={result.cleared ? 'won' : 'lost'}
        >
          <div className="idi-modal idi-result">
            {recordLabel && (
              <div className="idi-record" data-testid="record">
                {recordLabel}
              </div>
            )}
            <span className="idi-result-badge">
              {result.cleared ? (result.deadEnd ? '接龙到头' : '达到目标') : '时间耗尽'}
            </span>
            <h2 className="idi-result-title">{resultTitle}</h2>
            <div className="idi-final-score">
              <span>本局得分</span>
              <strong data-testid="final-score">{result.score}</strong>
            </div>
            <div className="idi-result-grid">
              <div>
                <span>接龙长度</span>
                <b data-testid="final-length">{result.length}</b>
              </div>
              <div>
                <span>最高连击</span>
                <b>{result.bestCombo}</b>
              </div>
              <div>
                <span>接错次数</span>
                <b>{engine.mistakes}</b>
              </div>
            </div>
            <p className="idi-best-line">
              最佳 {best.bestLength} 环 · 最高 {best.bestScore} 分
            </p>
            <button
              type="button"
              className="idi-primary"
              data-testid="replay"
              onClick={startRun}
              autoFocus
            >
              再来一局
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
