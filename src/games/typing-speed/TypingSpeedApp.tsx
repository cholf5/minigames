import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './TypingSpeedGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  TypingEngine,
  compareInput,
  evaluateRun,
  formatAccuracy,
  formatCountdown,
  getDifficulty,
  isDifficultyId,
  sanitizeBestRecords,
  type BestRecord,
  type BestRecords,
  type DifficultyId,
  type TypingSnapshot,
} from './engine';

function nowMs(): number {
  return Date.now();
}

const store = storage.game('typing-speed');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBestRecords(): BestRecords {
  return sanitizeBestRecords(store.get<unknown>(BEST_KEY, {}));
}

interface ResultState {
  snapshot: TypingSnapshot;
  record: BestRecord;
  newBestWpm: boolean;
  newBestAccuracy: boolean;
  difficulty: DifficultyId;
}

export function TypingSpeedApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new TypingEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [bestRecords, setBestRecords] = useState<BestRecords>(loadBestRecords);
  const bestRef = useRef(bestRecords);
  const [result, setResult] = useState<ResultState | null>(null);
  const resultRef = useRef<ResultState | null>(null);
  const [clock, setClock] = useState(() => nowMs());
  const [, setTick] = useState(0);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  const focusInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
  }, []);

  /** Turns a finished engine run into the result dialog and persists the new records. */
  const finalize = useCallback(
    (at: number) => {
      if (engine.status !== 'finished' || resultRef.current) return;
      const snapshot = engine.snapshot(at);
      const evaluation = evaluateRun(bestRef.current[difficulty], {
        wpm: snapshot.wpm,
        accuracy: snapshot.accuracy,
      });
      const nextBest: BestRecords = { ...bestRef.current, [difficulty]: evaluation.record };
      bestRef.current = nextBest;
      setBestRecords(nextBest);
      store.set(BEST_KEY, nextBest);

      const nextResult: ResultState = {
        snapshot,
        record: evaluation.record,
        newBestWpm: evaluation.newBestWpm,
        newBestAccuracy: evaluation.newBestAccuracy,
        difficulty,
      };
      resultRef.current = nextResult;
      setResult(nextResult);
      setTick((tick) => tick + 1);

      const isRecord = evaluation.newBestWpm || evaluation.newBestAccuracy;
      sound.play(isRecord ? 'powerup' : snapshot.finishReason === 'time' ? 'lose' : 'win');
    },
    [engine, difficulty],
  );

  // Connect platform pause/resume to the engine so the clock, input and caret freeze.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      if (next) {
        engine.pause(now);
      } else {
        engine.resume(now);
        if (engine.status === 'typing') focusInput();
      }
      setTick((tick) => tick + 1);
      if (engine.status === 'finished') finalize(now);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine, focusInput, finalize]);

  const running = !paused && engine.status === 'typing';

  // Tick the display and enforce the time limit while a run is active.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const now = nowMs();
      setClock(now);
      const finished = engine.update(now);
      if (finished) finalize(now);
      else setTick((tick) => tick + 1);
    }, 100);
    return () => window.clearInterval(id);
  }, [running, engine, finalize]);

  // Keep the caret line visible inside the scrollable passage.
  const cursor = engine.input.length;
  useEffect(() => {
    const box = textRef.current;
    if (!box) return;
    const target = box.querySelector<HTMLElement>(`[data-char-index="${cursor}"]`);
    if (!target) return;
    const top = target.offsetTop;
    const bottom = top + target.offsetHeight;
    const viewTop = box.scrollTop;
    const viewBottom = viewTop + box.clientHeight;
    if (top < viewTop + 8) box.scrollTop = Math.max(0, top - 8);
    else if (bottom > viewBottom - 8) box.scrollTop = bottom - box.clientHeight + 8;
  }, [cursor, paused, result]);

  const handleTypeText = useCallback(
    (text: string) => {
      if (paused || engine.status !== 'typing') return;
      const now = nowMs();
      setClock(now);
      const outcome = engine.typeText(text, now);
      if (outcome.finished) {
        setTick((tick) => tick + 1);
        finalize(now);
        return;
      }
      if (!outcome.accepted) return;
      if (outcome.allCorrect) {
        if (outcome.completedWord) sound.play('tick');
      } else {
        sound.play('error');
      }
      setTick((tick) => tick + 1);
    },
    [engine, paused, finalize],
  );

  const handleBackspace = useCallback(() => {
    if (paused) return;
    if (engine.backspace()) {
      setClock(nowMs());
      setTick((tick) => tick + 1);
    }
  }, [engine, paused]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Backspace') {
      event.preventDefault();
      handleBackspace();
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') return;
    if (event.key.length === 1) {
      event.preventDefault();
      handleTypeText(event.key);
    }
  };

  // Soft keyboards often report `Unidentified` on keydown but still emit beforeinput.
  const handleBeforeInput = (event: FormEvent<HTMLInputElement>) => {
    const native = event.nativeEvent as InputEvent;
    const inputType = native.inputType ?? '';
    if (inputType.startsWith('delete')) {
      event.preventDefault();
      handleBackspace();
      return;
    }
    event.preventDefault();
    if (inputType.startsWith('insert') && native.data) handleTypeText(native.data);
  };

  // Last-resort path if a browser applies text without a preventable beforeinput.
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    event.target.value = '';
    if (value) handleTypeText(value);
  };

  const startRun = () => {
    if (paused || engine.status !== 'idle') return;
    sound.play('click');
    const now = nowMs();
    engine.start(now);
    setClock(now);
    setTick((tick) => tick + 1);
    focusInput();
  };

  const restartRun = useCallback(
    (autoStart: boolean) => {
      if (paused) return;
      sound.play('click');
      engine.reset(difficulty);
      resultRef.current = null;
      setResult(null);
      const now = nowMs();
      if (autoStart) engine.start(now);
      setClock(now);
      setTick((tick) => tick + 1);
      focusInput();
    },
    [paused, engine, difficulty, focusInput],
  );

  const closeResult = () => {
    resultRef.current = null;
    setResult(null);
  };

  const changeDifficulty = (id: DifficultyId) => {
    if (paused || id === difficulty) return;
    if (engine.status === 'typing') return;
    sound.play('select');
    engine.setDifficulty(id);
    store.set(DIFFICULTY_KEY, id);
    setDifficulty(id);
    resultRef.current = null;
    setResult(null);
    setClock(nowMs());
    setTick((tick) => tick + 1);
  };

  const snapshot = engine.snapshot(clock);
  const def = getDifficulty(difficulty);
  const best = bestRecords[difficulty];
  const bestWpmText = best?.bestWpm != null ? String(Math.round(best.bestWpm)) : '—';
  const bestAccText = best ? formatAccuracy(best.bestAccuracy) : '—';
  const accuracyText = formatAccuracy(snapshot.accuracy);
  const timePercent =
    snapshot.limitMs > 0
      ? Math.max(0, Math.min(100, (snapshot.remainingMs / snapshot.limitMs) * 100))
      : 0;
  const progressPercent = Math.round(snapshot.progress * 100);
  const states = compareInput(engine.prompt, engine.input);
  const showCaret = engine.status === 'typing' && !paused;
  const resultAccuracy = result ? formatAccuracy(result.snapshot.accuracy) : '—';
  const recordAccuracy = result ? formatAccuracy(result.record.bestAccuracy) : '—';

  return (
    <div className="ts-root" data-status={engine.status} data-difficulty={difficulty}>
      <div className="ts-shell">
        <header className="ts-head">
          <div className="ts-brand">
            <span className="ts-logo" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <div className="ts-brand-text">
              <h1>打字竞速</h1>
              <p>TYPE RACE · 60 SEC</p>
            </div>
          </div>

          <div className="ts-difficulty" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ts-diff${difficulty === item.id ? ' is-active' : ''}`}
                aria-pressed={difficulty === item.id}
                title={item.hint}
                disabled={paused || engine.status === 'typing'}
                onClick={() => changeDifficulty(item.id)}
                data-testid={`difficulty-${item.id}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <section className="ts-hud" aria-label="实时数据">
          <div className="ts-stat ts-stat--time">
            <span className="ts-stat-label">剩余时间</span>
            <strong data-testid="time-left">{formatCountdown(snapshot.remainingMs)}</strong>
            <span className="ts-time-bar" aria-hidden="true">
              <i style={{ width: `${timePercent}%` }} />
            </span>
          </div>
          <div className="ts-stat">
            <span className="ts-stat-label">速度</span>
            <strong>
              <span data-testid="wpm">{Math.round(snapshot.wpm)}</span>
              <small>WPM</small>
            </strong>
            <span className="ts-stat-sub">
              CPM <b data-testid="cpm">{Math.round(snapshot.cpm)}</b>
            </span>
          </div>
          <div className="ts-stat">
            <span className="ts-stat-label">准确率</span>
            <strong data-testid="accuracy">{accuracyText}</strong>
            <span className="ts-stat-sub">
              错误 <b data-testid="mistakes">{snapshot.mistakes}</b>
            </span>
          </div>
          <div className="ts-stat ts-stat--best">
            <span className="ts-stat-label">最佳 WPM</span>
            <strong data-testid="best-wpm">{bestWpmText}</strong>
            <span className="ts-stat-sub">
              准确率 <b data-testid="best-accuracy">{bestAccText}</b>
            </span>
          </div>
        </section>

        <section
          className={`ts-paper${paused ? ' is-paused' : ''}${
            engine.status === 'finished' ? ' is-finished' : ''
          }`}
          aria-label="打字区域"
          onClick={() => {
            if (!paused) focusInput();
          }}
        >
          <div className="ts-paper-bar">
            <span className="ts-file">
              <i aria-hidden="true" />
              passage_{difficulty}.txt
            </span>
            <span className="ts-paper-tag">{def.tag}</span>
            <span className="ts-progress" data-testid="progress">
              {progressPercent}%
            </span>
            {engine.status === 'finished' && !result && (
              <button
                type="button"
                className="ts-inline-again"
                onClick={() => restartRun(true)}
                data-testid="inline-again"
              >
                再来一局
              </button>
            )}
          </div>

          <p className="ts-sr-only">{engine.prompt}</p>

          <div ref={textRef} className="ts-text" data-testid="passage" aria-hidden="true">
            {engine.prompt.split('').map((promptChar, index) => {
              const typed = index < cursor;
              const state = states[index] ?? 'pending';
              const char = typed ? engine.input[index]! : promptChar;
              const isCurrent = showCaret && index === cursor;
              const className = `ts-char ts-char--${state}${isCurrent ? ' is-current' : ''}`;
              return (
                <span
                  key={index}
                  className={className}
                  data-char-index={index}
                  data-state={state}
                  data-char={char === ' ' ? 'space' : char}
                >
                  {char}
                </span>
              );
            })}
          </div>

          <input
            ref={inputRef}
            className="ts-input"
            type="text"
            value=""
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onBeforeInput={handleBeforeInput}
            onPaste={(event) => event.preventDefault()}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            inputMode="text"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-label="打字输入区，点击后直接输入"
            data-testid="typing-input"
          />

          {engine.status === 'idle' && !paused && (
            <div className="ts-start" data-testid="start-overlay">
              <div className="ts-start-card">
                <span className="ts-start-badge">60 SEC</span>
                <h2>准备好就开始</h2>
                <p>照着原文输入，别停。正确字符会亮起，错误字符会标红。</p>
                <button
                  type="button"
                  className="ts-btn ts-btn--primary"
                  onClick={startRun}
                  data-testid="start-btn"
                >
                  开始挑战
                </button>
                <p className="ts-start-best">
                  当前难度最佳：<b>{bestWpmText} WPM</b> · <b>{bestAccText}</b>
                </p>
              </div>
            </div>
          )}

          {paused && !result && (
            <div className="ts-pause" data-testid="pause-overlay">
              <div className="ts-pause-chip">
                <span aria-hidden="true">❚❚</span> 已暂停 · 计时与输入已冻结
              </div>
            </div>
          )}

          {engine.status === 'typing' && !paused && !focused && (
            <div className="ts-focus-hint" data-testid="focus-hint">
              点击文本区域继续输入
            </div>
          )}
        </section>

        <footer className="ts-foot">
          <span>
            <kbd>键盘</kbd> 直接输入
          </span>
          <span>
            <kbd>Backspace</kbd> 删除
          </span>
          <span className="ts-foot-tip">点击文本可重新聚焦 · 暂停不会清空进度</span>
        </footer>
      </div>

      {result && (
        <div
          className="ts-result"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ts-result-title"
          data-testid="result-overlay"
          data-reason={result.snapshot.finishReason}
        >
          <div className="ts-result-card">
            <span className="ts-result-kicker">
              {result.snapshot.finishReason === 'time' ? 'TIME UP · 时间到' : 'FINISHED · 全文完成'}
            </span>
            <h2 id="ts-result-title">
              {result.snapshot.finishReason === 'time' ? '本轮成绩' : '漂亮收尾'}
            </h2>
            <p className="ts-result-sub">
              {getDifficulty(result.difficulty).label}难度 · 60 秒限时
            </p>

            <div className="ts-result-main">
              <div className="ts-result-wpm">
                <strong data-testid="result-wpm">{Math.round(result.snapshot.wpm)}</strong>
                <span>WPM</span>
                <em data-testid="result-cpm">{Math.round(result.snapshot.cpm)} CPM</em>
              </div>
              <div className="ts-result-grid">
                <div>
                  <span>准确率</span>
                  <b data-testid="result-accuracy">{resultAccuracy}</b>
                </div>
                <div>
                  <span>正确字符</span>
                  <b data-testid="result-correct">{result.snapshot.correctChars}</b>
                </div>
                <div>
                  <span>错误次数</span>
                  <b data-testid="result-mistakes">{result.snapshot.mistakes}</b>
                </div>
                <div>
                  <span>用时</span>
                  <b data-testid="result-time">{formatCountdown(result.snapshot.elapsedMs)}</b>
                </div>
              </div>
            </div>

            <div className="ts-result-best" data-testid="result-best">
              <span>本难度最佳</span>
              <b>
                {result.record.bestWpm != null ? Math.round(result.record.bestWpm) : '—'} WPM ·{' '}
                {recordAccuracy}
              </b>
            </div>

            {(result.newBestWpm || result.newBestAccuracy) && (
              <div className="ts-result-record" data-testid="new-record">
                <span className="ts-result-star" aria-hidden="true">
                  ★
                </span>
                <span>
                  新纪录
                  {result.newBestWpm ? ' · 最高速度' : ''}
                  {result.newBestAccuracy ? ' · 最高准确率' : ''}
                </span>
              </div>
            )}

            <p className="ts-result-detail">
              完成 {result.snapshot.correctChars} / {result.snapshot.prompt.length} 字符 · 错误{' '}
              {result.snapshot.mistakes} 次
            </p>

            <div className="ts-result-actions">
              <button
                type="button"
                className="ts-btn ts-btn--primary"
                onClick={() => restartRun(true)}
                data-testid="again-btn"
              >
                再来一局
              </button>
              <button
                type="button"
                className="ts-btn ts-btn--ghost"
                onClick={closeResult}
                data-testid="close-result-btn"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
