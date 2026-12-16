import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import type { SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './BullsCowsGame';
import {
  BullsCowsEngine,
  DEFAULT_LENGTH,
  MODES,
  evaluateRun,
  formatTime,
  isLengthId,
  sanitizeBestRecords,
  type BestRecord,
  type BestRecords,
  type GuessRejection,
  type LengthId,
} from './engine';

const store = storage.game('bulls-cows');
const LENGTH_KEY = 'length';
const BEST_KEY = 'best';
const CLOCK_INTERVAL_MS = 200;
const RESULT_CUE_DELAY_MS = 90;

function nowMs(): number {
  return Date.now();
}

function loadLength(): LengthId {
  const saved = store.get<unknown>(LENGTH_KEY, DEFAULT_LENGTH);
  return isLengthId(saved) ? saved : DEFAULT_LENGTH;
}

function loadBestRecords(): BestRecords {
  return sanitizeBestRecords(store.get<unknown>(BEST_KEY, {}));
}

function rejectionText(reason: GuessRejection, length: LengthId): string {
  switch (reason) {
    case 'length':
      return `需要刚好 ${length} 位数字`;
    case 'digits':
      return '只能输入 0–9 的数字';
    case 'repeat':
      return '同一条推断里数字不能重复';
    case 'duplicate':
      return '这条推断已经查过了';
    case 'paused':
      return '档案已封存，恢复后再继续';
    case 'finished':
      return '本局已经结束，开启新案件吧';
    default:
      return '这条推断无法提交';
  }
}

type NoteTone = 'info' | 'good' | 'warn';

interface NoteState {
  id: number;
  tone: NoteTone;
  text: string;
}

interface ResultState {
  status: 'won' | 'lost';
  secret: number[];
  attempts: number;
  timeMs: number;
  hintsUsed: number;
  record: BestRecord | undefined;
  newBestAttempts: boolean;
  newBestTime: boolean;
}

const KEYPAD_DIGITS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export function BullsCowsApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new BullsCowsEngine({ length: loadLength() }));
  const [length, setLength] = useState<LengthId>(engine.length);
  const [entry, setEntry] = useState<number[]>([]);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState<number>(() => nowMs());
  const [, setTick] = useState(0);
  const [best, setBest] = useState<BestRecords>(loadBestRecords);
  const bestRef = useRef(best);
  const [note, setNote] = useState<NoteState | null>(null);
  const noteTimerRef = useRef<number | null>(null);
  const noteSeqRef = useRef(0);
  const cueTimerRef = useRef<number | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);

  const sync = useCallback(() => {
    setClock(nowMs());
    setTick((tick) => tick + 1);
  }, []);

  const clearTimers = useCallback(() => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    if (cueTimerRef.current !== null) {
      window.clearTimeout(cueTimerRef.current);
      cueTimerRef.current = null;
    }
  }, []);

  const showNote = useCallback((tone: NoteTone, text: string, duration = 2200) => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const id = noteSeqRef.current + 1;
    noteSeqRef.current = id;
    setNote({ id, tone, text });
    if (duration > 0) {
      noteTimerRef.current = window.setTimeout(() => {
        noteTimerRef.current = null;
        setNote((current) => (current && current.id === id ? null : current));
      }, duration);
    }
  }, []);

  const scheduleCue = useCallback((cue: SoundCueId, delay: number) => {
    if (cueTimerRef.current !== null) {
      window.clearTimeout(cueTimerRef.current);
      cueTimerRef.current = null;
    }
    cueTimerRef.current = window.setTimeout(() => {
      cueTimerRef.current = null;
      sound.play(cue);
    }, delay);
  }, []);

  // 平台暂停：冻结引擎计时并锁住输入。
  useEffect(() => {
    const apply = (next: boolean) => {
      setPaused(next);
      const now = nowMs();
      if (next) {
        engine.pause(now);
        if (noteTimerRef.current !== null) {
          window.clearTimeout(noteTimerRef.current);
          noteTimerRef.current = null;
        }
        setNote(null);
      } else {
        engine.resume(now);
      }
      setClock(now);
      setTick((tick) => tick + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, engine]);

  const running = !paused && engine.status === 'playing' && engine.startedAt !== null;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), CLOCK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => clearTimers, [clearTimers]);

  const appendDigit = useCallback(
    (digit: number) => {
      if (paused || engine.finished) return;
      if (entry.length >= length) {
        sound.play('error');
        showNote('warn', `最多只有 ${length} 位数字`, 1600);
        return;
      }
      if (entry.includes(digit)) {
        sound.play('error');
        showNote('warn', `数字 ${digit} 已经在本条推断里`, 1600);
        return;
      }
      sound.play('tick');
      setEntry([...entry, digit]);
    },
    [paused, engine, entry, length, showNote],
  );

  const backspace = useCallback(() => {
    if (paused || engine.finished || entry.length === 0) return;
    sound.play('click');
    setEntry(entry.slice(0, -1));
  }, [paused, engine, entry]);

  const clearEntry = useCallback(() => {
    if (paused || engine.finished || entry.length === 0) return;
    sound.play('click');
    setEntry([]);
  }, [paused, engine, entry]);

  const requestHint = useCallback(() => {
    if (paused || engine.finished) return;
    const outcome = engine.useHint();
    if (outcome.kind === 'hint') {
      sound.play('powerup');
      showNote('info', `档案线索：第 ${outcome.position + 1} 位是 ${outcome.digit}`, 2600);
      sync();
    } else if (outcome.kind === 'exhausted') {
      sound.play('error');
      showNote('warn', '本局的线索已经用完', 1800);
    }
  }, [paused, engine, showNote, sync]);

  const submit = useCallback(() => {
    if (paused || engine.finished) return;
    if (entry.length !== length) {
      sound.play('error');
      showNote('warn', `还差 ${length - entry.length} 位数字`, 1600);
      return;
    }

    const now = nowMs();
    setClock(now);
    const outcome = engine.submit(entry.join(''), now);
    if (outcome.kind === 'invalid') {
      sound.play('error');
      showNote('warn', rejectionText(outcome.reason, length), 1800);
      sync();
      return;
    }

    sound.play('select');
    setEntry([]);

    if (outcome.won) {
      const evaluation = evaluateRun(bestRef.current[length], {
        attempts: engine.attempts,
        timeMs: outcome.elapsedMs,
      });
      const nextBest: BestRecords = { ...bestRef.current, [length]: evaluation.record };
      bestRef.current = nextBest;
      setBest(nextBest);
      store.set(BEST_KEY, nextBest);
      setResult({
        status: 'won',
        secret: [...engine.secret],
        attempts: engine.attempts,
        timeMs: outcome.elapsedMs,
        hintsUsed: engine.hintsUsed,
        record: evaluation.record,
        newBestAttempts: evaluation.newBestAttempts,
        newBestTime: evaluation.newBestTime,
      });
      scheduleCue('win', RESULT_CUE_DELAY_MS);
    } else if (outcome.lost) {
      setResult({
        status: 'lost',
        secret: [...engine.secret],
        attempts: engine.attempts,
        timeMs: outcome.elapsedMs,
        hintsUsed: engine.hintsUsed,
        record: bestRef.current[length],
        newBestAttempts: false,
        newBestTime: false,
      });
      scheduleCue('lose', RESULT_CUE_DELAY_MS);
    } else {
      const { bulls, cows } = outcome.record.feedback;
      scheduleCue(bulls > 0 ? 'score' : 'error', RESULT_CUE_DELAY_MS);
      if (bulls > 0) {
        showNote('good', `${bulls} 个位置完全正确，继续缩小范围`, 1800);
      } else if (cows > 0) {
        showNote('info', `${cows} 个数字位置不对，换个位置试试`, 1800);
      } else {
        showNote('warn', '这组数字一条都对不上，换一批', 1800);
      }
    }
    sync();
  }, [paused, engine, entry, length, showNote, scheduleCue, sync]);

  const restart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    setNote(null);
    setEntry([]);
    setResult(null);
    engine.reset();
    sync();
  }, [paused, engine, clearTimers, sync]);

  const changeLength = useCallback(
    (next: LengthId) => {
      if (paused || next === length) return;
      sound.play('click');
      clearTimers();
      setNote(null);
      setEntry([]);
      setResult(null);
      engine.setLength(next);
      store.set(LENGTH_KEY, next);
      setLength(next);
      sync();
    },
    [paused, length, engine, clearTimers, sync],
  );

  // 物理键盘：数字输入、退格、清空、提交、提示与新案件。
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

      if (/^\d$/.test(event.key)) {
        event.preventDefault();
        appendDigit(Number(event.key));
        return;
      }
      switch (event.key) {
        case 'Backspace':
          event.preventDefault();
          backspace();
          return;
        case 'Escape':
        case 'Delete':
          event.preventDefault();
          clearEntry();
          return;
        case 'Enter':
          event.preventDefault();
          if (engine.finished) restart();
          else submit();
          return;
        case 'h':
        case 'H':
          event.preventDefault();
          requestHint();
          return;
        case 'n':
        case 'N':
          event.preventDefault();
          restart();
          return;
        default:
          return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paused, engine, appendDigit, backspace, clearEntry, submit, requestHint, restart]);

  const elapsedMs = engine.elapsed(clock);
  const bestForLength = best[length];
  const statusText = engine.finished
    ? engine.status === 'won'
      ? '已结案'
      : '线索耗尽'
    : paused
      ? '已封存'
      : '侦查中';
  const statusTone = engine.finished
    ? engine.status === 'won'
      ? 'won'
      : 'lost'
    : paused
      ? 'paused'
      : 'live';
  const filled = entry.length;

  return (
    <div className="bc-root" data-paused={paused ? 'true' : 'false'}>
      <div className="bc-shell">
        <header className="bc-header">
          <div className="bc-brand">
            <span className="bc-emblem" aria-hidden="true">
              <svg viewBox="0 0 48 48">
                <circle cx="21" cy="21" r="12.5" fill="none" stroke="currentColor" strokeWidth="2.6" />
                <path
                  d="M30 30 L40 40"
                  stroke="currentColor"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <text
                  x="21"
                  y="26.5"
                  textAnchor="middle"
                  fontSize="14"
                  fontWeight="700"
                  fill="currentColor"
                >
                  ?
                </text>
              </svg>
            </span>
            <div className="bc-brand-copy">
              <span className="bc-eyebrow">CASE FILE · BULLS &amp; COWS</span>
              <h1 className="bc-title">数字侦探</h1>
            </div>
          </div>
          <button
            type="button"
            className="bc-ghost-btn"
            onClick={restart}
            data-testid="restart"
            aria-label="开启新案件"
            title="新案件（N）"
          >
            <span aria-hidden="true">↻</span>
            <span className="bc-ghost-btn-text">新案件</span>
          </button>
        </header>

        <section className="bc-status" aria-label="案件状态">
          <div className="bc-stat">
            <span className="bc-stat-label">用时</span>
            <strong className="bc-stat-value" data-testid="time">
              {formatTime(elapsedMs)}
            </strong>
          </div>
          <div className="bc-stat">
            <span className="bc-stat-label">尝试</span>
            <strong className="bc-stat-value" data-testid="attempts">
              {engine.attempts}
              <span className="bc-stat-unit">/{engine.maxAttempts}</span>
            </strong>
          </div>
          <div className="bc-stat">
            <span className="bc-stat-label">线索</span>
            <strong className="bc-stat-value" data-testid="hints-left">
              {engine.hintsLeft}
              <span className="bc-stat-unit">/{engine.hintsTotal}</span>
            </strong>
          </div>
          <div className={`bc-stat bc-stat--status is-${statusTone}`}>
            <span className="bc-stat-label">状态</span>
            <strong className="bc-stat-value" data-testid="status">
              {statusText}
            </strong>
          </div>
        </section>

        <div className="bc-toolbar">
          <div className="bc-diff" role="group" aria-label="难度：秘密数字位数">
            {MODES.map((item) => (
              <button
                key={item.length}
                type="button"
                aria-pressed={length === item.length}
                data-testid={`difficulty-${item.length}`}
                onClick={() => changeLength(item.length)}
                disabled={paused}
                className="bc-diff-btn"
              >
                <span className="bc-diff-label">{item.label}</span>
                <span className="bc-diff-meta">
                  {item.length} 位 · {item.maxAttempts} 次
                </span>
              </button>
            ))}
          </div>
          <div className="bc-best" data-testid="best-line">
            <span className="bc-best-label">最佳档案</span>
            <strong className="bc-best-value">
              {bestForLength?.bestAttempts != null ? `${bestForLength.bestAttempts} 次` : '—'}
            </strong>
            <span className="bc-best-sep" aria-hidden="true">
              ·
            </span>
            <strong className="bc-best-value">
              {bestForLength?.bestTimeMs != null ? formatTime(bestForLength.bestTimeMs) : '—'}
            </strong>
          </div>
        </div>

        <div className="bc-main">
          <section className="bc-console" aria-label="推断台">
            <div className="bc-section-head">
              <h2>推断台</h2>
              <span className="bc-case-no">
                卷宗 #{String(Math.min(engine.attempts + 1, engine.maxAttempts)).padStart(2, '0')}
              </span>
            </div>

            <div
              className="bc-entry-row"
              data-testid="entry"
              role="group"
              aria-label={`当前推断：${entry.length === 0 ? '空' : entry.join('')}`}
            >
              {Array.from({ length }, (_, index) => {
                const value = entry[index];
                const active = !paused && !engine.finished && index === filled;
                return (
                  <span
                    key={index}
                    className={`bc-entry-cell${value !== undefined ? ' is-filled' : ''}${
                      active ? ' is-active' : ''
                    }`}
                    data-testid={`entry-slot-${index}`}
                    aria-label={`第 ${index + 1} 位：${value ?? '空'}`}
                  >
                    {value ?? ''}
                  </span>
                );
              })}
            </div>
            <p className="bc-entry-hint">数字不可重复 · 首位可以是 0 · Enter 提交</p>

            <div className="bc-note-slot" aria-live="polite">
              {note ? (
                <div
                  key={note.id}
                  className={`bc-note is-${note.tone}`}
                  data-testid="note"
                  data-tone={note.tone}
                >
                  {note.text}
                </div>
              ) : (
                <div className="bc-note is-placeholder">
                  输入 {length} 位数字，提交后查看 A / B 反馈
                </div>
              )}
            </div>

            <div className="bc-clues" aria-label="提示线索">
              <span className="bc-clues-label">线索</span>
              <div className="bc-clue-slots">
                {Array.from({ length }, (_, index) => {
                  const revealed = engine.revealedDigit(index);
                  return (
                    <span
                      key={index}
                      className={`bc-clue-slot${revealed !== null ? ' is-revealed' : ''}`}
                      data-testid={`clue-slot-${index}`}
                      aria-label={
                        revealed !== null
                          ? `第 ${index + 1} 位线索：${revealed}`
                          : `第 ${index + 1} 位尚未揭示`
                      }
                    >
                      {revealed !== null ? revealed : '?'}
                    </span>
                  );
                })}
              </div>
              <span className="bc-clues-count">{engine.hintsLeft} 次可用</span>
            </div>

            <div className="bc-actions">
              <button
                type="button"
                className="bc-btn bc-btn--primary"
                onClick={submit}
                data-testid="submit"
                disabled={paused || engine.finished}
              >
                提交推断
              </button>
              <button
                type="button"
                className="bc-btn"
                onClick={clearEntry}
                data-testid="clear"
                disabled={paused || engine.finished || filled === 0}
              >
                清空
              </button>
              <button
                type="button"
                className="bc-btn bc-btn--hint"
                onClick={requestHint}
                data-testid="hint"
                disabled={paused || engine.finished || engine.hintsLeft === 0}
              >
                线索
                <span className="bc-btn-count">{engine.hintsLeft}</span>
              </button>
            </div>

            <div className="bc-keypad" role="group" aria-label="数字键盘">
              {KEYPAD_DIGITS.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  className="bc-key"
                  data-testid={`key-${digit}`}
                  onClick={() => appendDigit(digit)}
                  disabled={paused || engine.finished}
                  aria-label={`输入数字 ${digit}`}
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                className="bc-key bc-key--fn"
                data-testid="key-back"
                onClick={backspace}
                disabled={paused || engine.finished}
                aria-label="退格"
              >
                ⌫
              </button>
              <button
                type="button"
                className="bc-key"
                data-testid="key-0"
                onClick={() => appendDigit(0)}
                disabled={paused || engine.finished}
                aria-label="输入数字 0"
              >
                0
              </button>
              <button
                type="button"
                className="bc-key bc-key--fn"
                data-testid="key-clear"
                onClick={clearEntry}
                disabled={paused || engine.finished}
                aria-label="清空输入"
              >
                C
              </button>
            </div>
          </section>

          <aside className="bc-archive" aria-label="卷宗记录">
            <div className="bc-archive-head">
              <h2>卷宗记录</h2>
              <span className="bc-archive-count">
                {engine.attempts} / {engine.maxAttempts}
              </span>
            </div>
            <div className="bc-legend">
              <span className="bc-legend-chip bc-legend-chip--a">A</span> 位置正确
              <span className="bc-legend-sep" aria-hidden="true">
                ·
              </span>
              <span className="bc-legend-chip bc-legend-chip--b">B</span> 数字对位置错
            </div>

            {engine.history.length === 0 ? (
              <div className="bc-empty" data-testid="history-empty">
                <span className="bc-empty-mark" aria-hidden="true">
                  ⌕
                </span>
                <p>还没有推断记录</p>
                <span>输入 {length} 位不重复数字，提交第一条线索</span>
              </div>
            ) : (
              <ol className="bc-history" data-testid="history">
                {[...engine.history].reverse().map((record) => (
                  <li
                    key={record.index}
                    className="bc-history-row"
                    data-testid="history-row"
                    data-index={record.index}
                  >
                    <span className="bc-history-index">
                      #{String(record.index).padStart(2, '0')}
                    </span>
                    <span className="bc-history-digits">
                      {record.digits.map((digit, position) => (
                        <span key={position} className="bc-history-digit">
                          {digit}
                        </span>
                      ))}
                    </span>
                    <span className="bc-feedback">
                      <span
                        className="bc-badge bc-badge--a"
                        aria-label={`位置正确 ${record.feedback.bulls} 个`}
                      >
                        A {record.feedback.bulls}
                      </span>
                      <span
                        className="bc-badge bc-badge--b"
                        aria-label={`数字正确但位置错误 ${record.feedback.cows} 个`}
                      >
                        B {record.feedback.cows}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}

            <div className="bc-archive-foot">
              秘密数字由 {length} 位互不重复的 0–9 组成，首位允许为 0。
            </div>
          </aside>
        </div>
      </div>

      {paused && !result && (
        <div className="bc-pause-overlay" data-testid="pause-overlay" role="status">
          <div className="bc-pause-card">
            <span className="bc-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <strong>档案已封存</strong>
            <span>计时冻结 · 输入锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="bc-result-overlay"
          data-testid="result-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="案件结算"
        >
          <div className={`bc-result-card ${result.status === 'won' ? 'is-won' : 'is-lost'}`}>
            <span className="bc-result-stamp" aria-hidden="true">
              {result.status === 'won' ? '结案' : '悬案'}
            </span>
            <p className="bc-result-kicker">
              {result.status === 'won' ? 'CASE CLOSED' : 'CASE LEFT OPEN'}
            </p>
            <h2 className="bc-result-title" data-testid="result-status">
              {result.status === 'won' ? '案件告破' : '线索耗尽'}
            </h2>
            <p className="bc-result-sub">
              {result.status === 'won'
                ? '全部位置锁定，凶手无所遁形。'
                : '秘密数字已经归档，下一案再试。'}
            </p>

            <div className="bc-secret" data-testid="secret" aria-label={`秘密数字 ${result.secret.join('')}`}>
              <span className="bc-secret-label">秘密数字</span>
              <div className="bc-secret-digits">
                {result.secret.map((digit, index) => (
                  <span key={index} className="bc-secret-digit">
                    {digit}
                  </span>
                ))}
              </div>
            </div>

            <div className="bc-result-stats">
              <div>
                <span>尝试</span>
                <strong data-testid="result-attempts">{result.attempts} 次</strong>
              </div>
              <div>
                <span>用时</span>
                <strong data-testid="result-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>线索</span>
                <strong>{result.hintsUsed} 条</strong>
              </div>
            </div>

            <div className="bc-result-best" data-testid="result-best">
              <span>最佳档案</span>
              <strong>
                {result.record?.bestAttempts != null ? `${result.record.bestAttempts} 次` : '—'}
                {' · '}
                {result.record?.bestTimeMs != null ? formatTime(result.record.bestTimeMs) : '—'}
              </strong>
            </div>

            {(result.newBestAttempts || result.newBestTime) && (
              <div className="bc-result-records" data-testid="new-record">
                <span>★ 新纪录</span>
                {result.newBestAttempts && <em>最少尝试</em>}
                {result.newBestTime && <em>最短用时</em>}
              </div>
            )}

            <button
              type="button"
              className="bc-btn bc-btn--primary bc-result-btn"
              onClick={restart}
              data-testid="again"
              autoFocus
            >
              再来一案
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
