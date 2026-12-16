import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './PoetryFillGame';
import {
  BLANK_CHAR,
  EMPTY_RECORD,
  HINT_LIMIT,
  OPTION_LABELS,
  POETRY_BANK,
  PoetryFillEngine,
  QUESTIONS_PER_ROUND,
  QUESTION_TIME_MS,
  applyRunRecord,
  comboMultiplier,
  formatDuration,
  rankFor,
  sanitizeRecord,
  splitVerse,
  type AnswerRecord,
  type PoetryRecord,
} from './engine';

const store = storage.game('poetry-fill');
const RECORD_KEY = 'best';
const AUTO_NEXT_MS = 2600;

function loadRecord(): PoetryRecord {
  return sanitizeRecord(store.get<unknown>(RECORD_KEY, EMPTY_RECORD));
}

const CONFETTI_COLORS = ['#d9b979', '#d3664f', '#7fb795', '#e9e2d0', '#b9a06b', '#c98a5e'];
const CONFETTI_PIECES = Array.from({ length: 16 }, (_, index) => ({
  left: (index * 47 + 5) % 94,
  delay: ((index * 5) % 8) * 0.09,
  duration: 1.5 + ((index * 3) % 6) * 0.18,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 4 + (index % 3) * 2,
  height: 7 + (index % 4) * 2,
  round: index % 3 === 0,
}));

function outcomeIcon(kind: AnswerRecord['kind']): string {
  if (kind === 'correct') return '✓';
  if (kind === 'wrong') return '✕';
  return '⏱';
}

function verdictTitle(kind: AnswerRecord['kind']): string {
  if (kind === 'correct') return '填写正确';
  if (kind === 'wrong') return '填写错误';
  return '时间到';
}

function HudStat({
  label,
  value,
  testId,
  suffix,
  hot,
}: {
  label: string;
  value: number;
  testId: string;
  suffix?: string;
  hot?: boolean;
}) {
  return (
    <div
      className={`pf-hud-stat${hot ? ' is-hot' : ''}`}
      aria-label={`${label} ${value}${suffix ?? ''}`}
    >
      <span className="pf-hud-label">{label}</span>
      <span className="pf-hud-value" data-testid={testId}>
        {value}
        {suffix ? <small>{suffix}</small> : null}
      </span>
    </div>
  );
}

function FullVerse({
  verse,
  answer,
  className,
}: {
  verse: string;
  answer: string;
  className?: string;
}) {
  const parts = splitVerse({ verse, answer });
  return (
    <p className={className}>
      {parts.before}
      <mark>{parts.answer}</mark>
      {parts.after}
    </p>
  );
}

export function PoetryFillApp({ controller }: { controller: PauseController }) {
  const [engine, setEngine] = useState<PoetryFillEngine | null>(null);
  const engineRef = useRef<PoetryFillEngine | null>(null);
  const [record, setRecord] = useState<PoetryRecord>(loadRecord);
  const recordRef = useRef(record);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const pausedRef = useRef(paused);
  const [runOutcome, setRunOutcome] = useState<{
    newBestScore: boolean;
    newBestCombo: boolean;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [, setRevision] = useState(0);
  const warnedRef = useRef(-1);

  const bump = useCallback(() => setRevision((revision) => revision + 1), []);

  const status = engine?.status ?? 'ready';
  const questionIndex = engine?.index ?? 0;
  const round = engine?.current ?? null;
  const feedback = status === 'feedback' ? (engine?.lastOutcome ?? null) : null;
  const summary = engine && status === 'finished' ? engine.summary() : null;
  const rank = summary ? rankFor(summary.correctCount, summary.total) : null;
  const promptParts = round ? splitVerse(round.poem) : null;

  /* ---------------- 暂停同步 ---------------- */

  useEffect(() => {
    const apply = (value: boolean) => {
      const current = engineRef.current;
      if (current) {
        if (value) current.pause(Date.now());
        else current.resume(Date.now());
      }
      if (value !== pausedRef.current && current) {
        const phase = current.status;
        if (phase === 'playing' || phase === 'feedback') sound.play('click');
      }
      pausedRef.current = value;
      setPaused(value);
      bump();
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, bump]);

  /* ---------------- 每题计时 ---------------- */

  useEffect(() => {
    if (!engine || status !== 'playing' || paused) return;
    const handle = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (engine.status !== 'playing') return;
      const left = engine.questionRemainingMs(current);
      if (left > 0 && left <= 5000 && warnedRef.current !== engine.index) {
        warnedRef.current = engine.index;
        sound.play('tick');
      }
      const outcome = engine.expireIfNeeded(current);
      if (outcome) {
        sound.play('error');
        bump();
      }
    }, 100);
    return () => window.clearInterval(handle);
  }, [engine, status, paused, bump]);

  /* ---------------- 操作 ---------------- */

  const handleStart = useCallback(() => {
    const startedAt = Date.now();
    const next = new PoetryFillEngine();
    next.start(startedAt);
    if (controller.isPaused()) next.pause(startedAt);
    engineRef.current = next;
    setEngine(next);
    setNow(startedAt);
    setRunOutcome(null);
    warnedRef.current = -1;
    sound.play('select');
    bump();
  }, [controller, bump]);

  const handleAnswer = useCallback(
    (optionIndex: number) => {
      const current = engineRef.current;
      if (!current || current.status !== 'playing' || current.paused) return;
      const outcome = current.answer(optionIndex, Date.now());
      if (outcome.kind === 'ignored') return;
      if (outcome.kind === 'correct') {
        sound.play('score');
        if (outcome.combo >= 3 && outcome.combo % 2 === 1) sound.play('powerup');
      } else {
        sound.play('error');
      }
      bump();
    },
    [bump],
  );

  const handleHint = useCallback(() => {
    const current = engineRef.current;
    if (!current) return;
    const outcome = current.useHint();
    if (outcome.kind === 'eliminated') sound.play('powerup');
    else sound.play('error');
    bump();
  }, [bump]);

  const handleNext = useCallback(() => {
    const current = engineRef.current;
    if (!current || current.status !== 'feedback' || current.paused) return;
    const result = current.next(Date.now());
    if (result === 'ignored') return;
    if (result === 'finished') {
      const finished = current.summary();
      if (finished) {
        const applied = applyRunRecord(recordRef.current, finished);
        recordRef.current = applied.record;
        setRecord(applied.record);
        store.set(RECORD_KEY, applied.record);
        setRunOutcome({
          newBestScore: applied.newBestScore,
          newBestCombo: applied.newBestCombo,
        });
        sound.play(finished.correctCount / Math.max(1, finished.total) >= 0.7 ? 'win' : 'lose');
      }
    } else {
      warnedRef.current = -1;
      sound.play('click');
    }
    bump();
  }, [bump]);

  const handleBack = useCallback(() => {
    engineRef.current = null;
    setEngine(null);
    setRunOutcome(null);
    sound.play('click');
    bump();
  }, [bump]);

  /* ---------------- 自动切题 ---------------- */

  useEffect(() => {
    if (!engine || status !== 'feedback' || paused) return;
    const timer = window.setTimeout(() => handleNext(), AUTO_NEXT_MS);
    return () => window.clearTimeout(timer);
  }, [engine, status, questionIndex, paused, handleNext]);

  /* ---------------- 键盘 ---------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const current = engineRef.current;
      if (!current || current.paused) return;
      if (current.status === 'playing' && /^[1-4]$/.test(event.key)) {
        event.preventDefault();
        handleAnswer(Number(event.key) - 1);
        return;
      }
      if (current.status === 'playing' && (event.key === 'h' || event.key === 'H')) {
        event.preventDefault();
        handleHint();
        return;
      }
      if (current.status === 'feedback' && event.key === 'Enter') {
        event.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAnswer, handleHint, handleNext]);

  /* ---------------- 派生显示数据 ---------------- */

  const remaining = engine ? engine.questionRemainingMs(now) : QUESTION_TIME_MS;
  const displayRemaining = feedback ? feedback.timeLeftMs : remaining;
  const timeFraction = Math.max(0, Math.min(1, displayRemaining / QUESTION_TIME_MS));
  const secondsLeft = Math.ceil(displayRemaining / 1000);
  const timerClass = timeFraction <= 0.2 ? ' is-critical' : timeFraction <= 0.4 ? ' is-low' : '';
  const answeredCount = engine?.answers.length ?? 0;
  const goodRun = summary ? summary.correctCount / Math.max(1, summary.total) >= 0.8 : false;

  return (
    <div
      className="pf-root"
      data-testid="poetry-fill-root"
      data-status={status}
      data-paused={paused ? 'true' : 'false'}
    >
      <div className="pf-wash" aria-hidden="true" />
      <div className="pf-shell">
        <header className="pf-head">
          <div className="pf-brand" aria-label="诗词填空">
            <span className="pf-seal" aria-hidden="true">
              诗
            </span>
            <span className="pf-brand-text">
              <span className="pf-brand-name">诗词填空</span>
              <span className="pf-brand-sub">POETRY FILL</span>
            </span>
          </div>
          <div className="pf-record" aria-label="历史记录">
            <span className="pf-record-item">
              最佳 <b data-testid="best-score">{record.bestScore}</b>
            </span>
            <span className="pf-record-item">
              最高连击 <b data-testid="best-combo">{record.bestCombo}</b>
            </span>
          </div>
        </header>

        {!engine || !round ? (
          <main className="pf-intro">
            <section className="pf-hero">
              <span className="pf-kicker">唐风宋韵 · 公版名句</span>
              <h1 className="pf-title">诗词填空</h1>
              <p className="pf-lead">
                从流传千年的名句里补全被挖空的诗句或字词。四个选项只有一个是原文，
                答得越快分越高，连续答对还有连击加成；卡住时用提示排除一个干扰项，
                每答完一题都能看到完整诗句与出处。
              </p>
              <div className="pf-facts">
                <span>
                  <b>{QUESTIONS_PER_ROUND}</b> 题
                </span>
                <i aria-hidden="true" />
                <span>
                  <b>{QUESTION_TIME_MS / 1000}</b> 秒 / 题
                </span>
                <i aria-hidden="true" />
                <span>
                  <b>{HINT_LIMIT}</b> 次提示
                </span>
                <i aria-hidden="true" />
                <span>
                  <b>{POETRY_BANK.length}</b> 句名篇
                </span>
              </div>
            </section>

            <section className="pf-notes" aria-label="玩法提示">
              <div className="pf-note">
                <span className="pf-note-mark" aria-hidden="true">
                  一
                </span>
                <div>
                  <b>每局十题</b>
                  <span>题目不重复，诗句与字词交替出现</span>
                </div>
              </div>
              <div className="pf-note">
                <span className="pf-note-mark" aria-hidden="true">
                  二
                </span>
                <div>
                  <b>快准兼得</b>
                  <span>剩余时间越多，速度奖励越高</span>
                </div>
              </div>
              <div className="pf-note">
                <span className="pf-note-mark" aria-hidden="true">
                  三
                </span>
                <div>
                  <b>连击翻倍</b>
                  <span>连对越多倍率越高，最高两倍</span>
                </div>
              </div>
            </section>

            <button type="button" className="pf-start" data-testid="start" onClick={handleStart}>
              <span>开始填诗</span>
              <small>共 {QUESTIONS_PER_ROUND} 题</small>
            </button>

            <p className="pf-kbd-hint">
              键盘 <kbd>1</kbd>–<kbd>4</kbd> 作答 · <kbd>H</kbd> 提示 · <kbd>Enter</kbd> 下一题
            </p>
          </main>
        ) : (
          <main className="pf-game">
            <div className="pf-hud">
              <HudStat
                label="题目"
                value={questionIndex + 1}
                suffix={`/${engine.total}`}
                testId="progress"
              />
              <HudStat label="得分" value={engine.score} testId="score" />
              <HudStat label="连击" value={engine.combo} testId="combo" hot={engine.combo >= 2} />
              <button
                type="button"
                className="pf-hint"
                data-testid="hint"
                disabled={!engine.canUseHint}
                aria-label={`提示，排除一个错误选项，剩余 ${engine.hintsLeft} 次`}
                onClick={handleHint}
              >
                <span className="pf-hint-main">提示</span>
                <span className="pf-hint-note">剩 {engine.hintsLeft} 次</span>
              </button>
            </div>

            <div
              className={`pf-timer${timerClass}`}
              role="timer"
              aria-label={`本题剩余 ${secondsLeft} 秒`}
            >
              <div className="pf-timer-head">
                <span>限时</span>
                <b data-testid="timer">
                  {secondsLeft}
                  <i>s</i>
                </b>
              </div>
              <div className="pf-timer-track">
                <div
                  className="pf-timer-fill"
                  style={{ width: `${Math.round(timeFraction * 100)}%` }}
                />
              </div>
            </div>

            <div className="pf-progress" aria-label={`已完成 ${answeredCount} 题`}>
              {Array.from({ length: engine.total }, (_, index) => {
                const answer = engine.answers[index];
                const state = answer
                  ? `is-${answer.kind}`
                  : index === questionIndex
                    ? 'is-current'
                    : 'is-todo';
                return <span key={index} className={`pf-progress-dot ${state}`} />;
              })}
            </div>

            <section className="pf-card" key={engine.index}>
              <div className="pf-card-head">
                <span className="pf-mode">
                  {round.poem.mode === 'line' ? '补全对句' : '填出空缺'}
                </span>
                <span className="pf-card-count">第 {questionIndex + 1} 题</span>
              </div>
              <p className="pf-verse" data-testid="prompt">
                <span>{promptParts?.before}</span>
                <span className="pf-blank" data-testid="blank">
                  {BLANK_CHAR.repeat(round.poem.answer.length)}
                </span>
                <span>{promptParts?.after}</span>
              </p>
              <p className="pf-verse-note">选出最符合原文的一项</p>
            </section>

            <div className="pf-options" role="group" aria-label="选项">
              {round.options.map((option, index) => {
                const isCorrect = feedback !== null && index === round.answerIndex;
                const isPickedWrong =
                  feedback !== null &&
                  index === feedback.selectedIndex &&
                  index !== round.answerIndex;
                const isEliminated = feedback === null && engine.eliminated === index;
                const classes = ['pf-option'];
                if (isCorrect) classes.push('is-correct');
                if (isPickedWrong) classes.push('is-wrong');
                if (isEliminated) classes.push('is-eliminated');
                if (feedback && !isCorrect && !isPickedWrong) classes.push('is-dim');
                return (
                  <button
                    key={`${engine.index}-${index}`}
                    type="button"
                    className={classes.join(' ')}
                    data-testid={`option-${index}`}
                    data-state={
                      isCorrect
                        ? 'correct'
                        : isPickedWrong
                          ? 'wrong'
                          : isEliminated
                            ? 'eliminated'
                            : 'idle'
                    }
                    aria-pressed={feedback?.selectedIndex === index}
                    aria-label={`${OPTION_LABELS[index]}，${option}${isEliminated ? '，已排除' : ''}`}
                    disabled={paused || feedback !== null || isEliminated}
                    onClick={() => handleAnswer(index)}
                  >
                    <span className="pf-option-key">{OPTION_LABELS[index]}</span>
                    <span className="pf-option-text">{option}</span>
                    {isCorrect && (
                      <span className="pf-option-mark" aria-hidden="true">
                        ✓
                      </span>
                    )}
                    {isPickedWrong && (
                      <span className="pf-option-mark" aria-hidden="true">
                        ✕
                      </span>
                    )}
                    {isEliminated && (
                      <span className="pf-option-mark pf-option-mark-muted" aria-hidden="true">
                        ✕
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pf-feedback-slot" aria-live="polite">
              {feedback ? (
                <div
                  className={`pf-feedback is-${feedback.kind}`}
                  data-testid="feedback"
                  data-kind={feedback.kind}
                >
                  <div className="pf-feedback-head">
                    <span className="pf-feedback-icon" aria-hidden="true">
                      {outcomeIcon(feedback.kind)}
                    </span>
                    <div className="pf-feedback-title-wrap">
                      <strong className="pf-feedback-title">{verdictTitle(feedback.kind)}</strong>
                      <span className="pf-feedback-sub">
                        {feedback.kind === 'correct'
                          ? `+${feedback.points} 分 · 连击 ${feedback.combo}（×${comboMultiplier(
                              feedback.combo,
                            )}）`
                          : `正确答案：${round.options[feedback.correctIndex]}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="pf-next"
                      data-testid="next"
                      onClick={handleNext}
                    >
                      下一题
                      <kbd>Enter</kbd>
                    </button>
                  </div>
                  <FullVerse
                    verse={round.poem.verse}
                    answer={round.poem.answer}
                    className="pf-full-verse"
                  />
                  <p className="pf-source">
                    —— 〔{round.poem.dynasty}〕{round.poem.poet}《{round.poem.title}》
                  </p>
                  <p className="pf-auto-note">约 {AUTO_NEXT_MS / 1000} 秒后自动进入下一题</p>
                </div>
              ) : (
                <p className="pf-wait">点击选项作答 · 键盘 1–4 · H 使用提示</p>
              )}
            </div>
          </main>
        )}
      </div>

      {summary && rank && (
        <div
          className="pf-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="本局结算"
          data-testid="result"
        >
          <div className={`pf-result${goodRun ? ' is-great' : ''}`}>
            {goodRun && (
              <div className="pf-confetti" aria-hidden="true">
                {CONFETTI_PIECES.map((piece, index) => (
                  <span
                    key={index}
                    className={`pf-confetti-piece${piece.round ? ' is-round' : ''}`}
                    style={{
                      left: `${piece.left}%`,
                      width: `${piece.width}px`,
                      height: `${piece.height}px`,
                      background: piece.color,
                      animationDelay: `${piece.delay}s`,
                      animationDuration: `${piece.duration}s`,
                    }}
                  />
                ))}
              </div>
            )}

            <div className="pf-result-head">
              <span className="pf-result-seal" aria-hidden="true">
                诗
              </span>
              <div className="pf-result-heading">
                <span className="pf-result-kicker">本局结算</span>
                <h2>{rank.title}</h2>
              </div>
              {runOutcome?.newBestScore && (
                <span className="pf-result-badge" data-testid="new-record">
                  新纪录
                </span>
              )}
            </div>
            <p className="pf-result-blurb">{rank.blurb}</p>

            <div className="pf-result-score-wrap">
              <span className="pf-result-score" data-testid="result-score">
                {summary.score}
              </span>
              <span className="pf-result-score-unit">分</span>
            </div>
            <p className="pf-result-accuracy">
              答对 {summary.correctCount} / {summary.total} 题 · 正确率{' '}
              {Math.round(summary.accuracy * 100)}%
            </p>

            <div className="pf-result-stats">
              <div>
                <span>最高连击</span>
                <b data-testid="result-combo">{summary.bestCombo}</b>
              </div>
              <div>
                <span>答题用时</span>
                <b>{formatDuration(summary.totalTimeMs)}</b>
              </div>
              <div>
                <span>历史最佳</span>
                <b>{record.bestScore}</b>
              </div>
            </div>

            {runOutcome?.newBestCombo && !runOutcome.newBestScore && (
              <p className="pf-result-note">刷新了最高连击！</p>
            )}

            <div className="pf-review" aria-label="逐题回顾">
              {summary.answers.map((answer, index) => (
                <div
                  key={`${answer.poemId}-${index}`}
                  className={`pf-review-row is-${answer.kind}`}
                >
                  <span className="pf-review-icon" aria-hidden="true">
                    {outcomeIcon(answer.kind)}
                  </span>
                  <div className="pf-review-text">
                    <FullVerse
                      verse={answer.verse}
                      answer={answer.answer}
                      className="pf-review-verse"
                    />
                    <span className="pf-review-source">
                      {answer.dynasty}·{answer.poet}《{answer.title}》
                    </span>
                  </div>
                  <span className="pf-review-points">
                    {answer.points > 0 ? `+${answer.points}` : '0'}
                  </span>
                </div>
              ))}
            </div>

            <div className="pf-result-actions">
              <button
                type="button"
                className="pf-again"
                data-testid="play-again"
                onClick={handleStart}
                autoFocus
              >
                再来一局
              </button>
              <button type="button" className="pf-back" data-testid="back" onClick={handleBack}>
                回到首页
              </button>
            </div>
          </div>
        </div>
      )}

      {paused && (
        <div className="pf-pause" role="dialog" aria-label="游戏已暂停" data-testid="pause-overlay">
          <div className="pf-pause-card">
            <span className="pf-pause-mark" aria-hidden="true">
              Ⅱ
            </span>
            <h2>暂歇片刻</h2>
            <p>计时与作答都已冻结，点击顶部继续按钮回到诗卷。</p>
          </div>
        </div>
      )}
    </div>
  );
}
