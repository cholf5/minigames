import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './TriviaGame';
import {
  CATEGORY_FILTERS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY,
  EMPTY_RECORD,
  OPTION_LABELS,
  QUESTIONS_PER_ROUND,
  QUESTION_TIME_MS,
  TriviaEngine,
  applyRunRecord,
  comboMultiplier,
  formatDuration,
  isCategoryFilter,
  rankFor,
  sanitizeRecord,
  type AnswerRecord,
  type CategoryFilter,
  type TriviaRecord,
} from './engine';

const store = storage.game('trivia');
const CATEGORY_KEY = 'category';
const RECORD_KEY = 'best';
const AUTO_NEXT_MS = 2200;

function loadCategory(): CategoryFilter {
  const saved = store.get<unknown>(CATEGORY_KEY, DEFAULT_CATEGORY);
  return isCategoryFilter(saved) ? saved : DEFAULT_CATEGORY;
}

function loadRecord(): TriviaRecord {
  return sanitizeRecord(store.get<unknown>(RECORD_KEY, EMPTY_RECORD));
}

const CONFETTI_COLORS = ['#fbbf24', '#818cf8', '#34d399', '#f472b6', '#38bdf8', '#fde68a'];
const CONFETTI_PIECES = Array.from({ length: 18 }, (_, index) => ({
  left: (index * 41 + 7) % 96,
  delay: ((index * 5) % 9) * 0.08,
  duration: 1.4 + ((index * 3) % 6) * 0.16,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 5 + (index % 3) * 2,
  height: 8 + (index % 4) * 2,
  round: index % 3 === 0,
}));

function outcomeIcon(kind: AnswerRecord['kind']): string {
  if (kind === 'correct') return '✓';
  if (kind === 'wrong') return '✕';
  return '⏱';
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
    <div className={`tq-hud-stat${hot ? ' is-hot' : ''}`}>
      <span className="tq-hud-label">{label}</span>
      <span className="tq-hud-value" data-testid={testId}>
        {value}
        {suffix ? <small>{suffix}</small> : null}
      </span>
    </div>
  );
}

export function TriviaApp({ controller }: { controller: PauseController }) {
  const [engine, setEngine] = useState<TriviaEngine | null>(null);
  const engineRef = useRef<TriviaEngine | null>(null);
  const [category, setCategory] = useState<CategoryFilter>(loadCategory);
  const [record, setRecord] = useState<TriviaRecord>(loadRecord);
  const recordRef = useRef(record);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [runOutcome, setRunOutcome] = useState<{
    newBestScore: boolean;
    newBestCombo: boolean;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [, setTick] = useState(0);
  const warnedRef = useRef(-1);

  const bump = useCallback(() => setTick((tick) => tick + 1), []);

  const status = engine?.status ?? 'ready';
  const questionIndex = engine?.index ?? 0;
  const round = engine?.current ?? null;
  const feedback = status === 'feedback' ? (engine?.lastOutcome ?? null) : null;
  const summary = engine && status === 'finished' ? engine.summary() : null;
  const rank = summary ? rankFor(summary.correctCount, summary.total) : null;

  /* ---------------- 暂停同步 ---------------- */

  useEffect(() => {
    const apply = (value: boolean) => {
      const current = engineRef.current;
      if (current) {
        if (value) current.pause(Date.now());
        else current.resume(Date.now());
      }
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

  const handleStart = useCallback(
    (filter: CategoryFilter) => {
      const startedAt = Date.now();
      const next = new TriviaEngine({ category: filter });
      next.start(startedAt);
      if (controller.isPaused()) next.pause(startedAt);
      engineRef.current = next;
      setEngine(next);
      setNow(startedAt);
      setRunOutcome(null);
      setCategory(filter);
      store.set(CATEGORY_KEY, filter);
      warnedRef.current = -1;
      sound.play('select');
      bump();
    },
    [controller, bump],
  );

  const handleCategory = useCallback((filter: CategoryFilter) => {
    setCategory(filter);
    store.set(CATEGORY_KEY, filter);
    sound.play('click');
  }, []);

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

  const handleLifeline = useCallback(() => {
    const current = engineRef.current;
    if (!current) return;
    const outcome = current.useLifeline();
    sound.play(outcome.kind === 'eliminated' ? 'powerup' : 'error');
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
      if (current.status === 'feedback' && event.key === 'Enter') {
        event.preventDefault();
        handleNext();
        return;
      }
      if (current.status === 'playing' && (event.key === 'h' || event.key === 'H')) {
        event.preventDefault();
        handleLifeline();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAnswer, handleNext, handleLifeline]);

  /* ---------------- 派生显示数据 ---------------- */

  const remaining = engine ? engine.questionRemainingMs(now) : QUESTION_TIME_MS;
  const displayRemaining = feedback ? feedback.timeLeftMs : remaining;
  const timeFraction = Math.max(0, Math.min(1, displayRemaining / QUESTION_TIME_MS));
  const secondsLeft = Math.ceil(displayRemaining / 1000);
  const timerClass = timeFraction <= 0.2 ? ' is-critical' : timeFraction <= 0.4 ? ' is-low' : '';
  const answeredCount = engine?.answers.length ?? 0;

  return (
    <div
      className="tq-root"
      data-testid="trivia-root"
      data-status={status}
      data-category={category}
    >
      <div className="tq-bg" aria-hidden="true" />
      <div className="tq-shell">
        <header className="tq-head">
          <div className="tq-brand" aria-label="知识问答">
            <span className="tq-brand-mark" aria-hidden="true">
              知
            </span>
            <span className="tq-brand-text">
              <span className="tq-brand-name">知识问答</span>
              <span className="tq-brand-sub">TRIVIA QUIZ</span>
            </span>
          </div>
          <div className="tq-record" aria-label="历史记录">
            <span className="tq-record-item">
              最佳 <b data-testid="best-score">{record.bestScore}</b>
            </span>
            <span className="tq-record-item">
              最高连击 <b data-testid="best-combo">{record.bestCombo}</b>
            </span>
          </div>
        </header>

        {!engine || !round ? (
          <main className="tq-intro">
            <section className="tq-hero">
              <span className="tq-hero-badge">开卷有益 · 原创题库</span>
              <h1 className="tq-hero-title">知识问答</h1>
              <p className="tq-hero-lead">
                十道常识题，每题十五秒。答得又快又准才能拿到高分，连续答对还有连击加成。 卡住时用
                50/50 排除两个错误选项，作答后立刻看到解释。
              </p>
              <div className="tq-hero-facts">
                <span>
                  <b>{QUESTIONS_PER_ROUND}</b> 题
                </span>
                <i aria-hidden="true" />
                <span>
                  <b>{QUESTION_TIME_MS / 1000}</b> 秒 / 题
                </span>
                <i aria-hidden="true" />
                <span>
                  <b>2</b> 次 50/50
                </span>
              </div>
            </section>

            <section className="tq-category" aria-labelledby="tq-category-title">
              <div className="tq-section-head">
                <h2 id="tq-category-title">选择题目类别</h2>
                <span>混合模式六类随机</span>
              </div>
              <div className="tq-category-grid" role="radiogroup" aria-label="题目类别">
                {CATEGORY_FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={category === item.id}
                    className={`tq-category-chip${category === item.id ? ' is-active' : ''}`}
                    data-testid={`category-${item.id}`}
                    onClick={() => handleCategory(item.id)}
                  >
                    <span className="tq-category-label">{item.label}</span>
                    <span className="tq-category-blurb">{item.blurb}</span>
                  </button>
                ))}
              </div>
            </section>

            <button
              type="button"
              className="tq-start"
              data-testid="start"
              onClick={() => handleStart(category)}
            >
              <span>开始挑战</span>
              <small>共 {QUESTIONS_PER_ROUND} 题</small>
            </button>

            <p className="tq-kbd-hint">
              键盘 <kbd>1</kbd>–<kbd>4</kbd> 作答 · <kbd>Enter</kbd> 下一题 · <kbd>H</kbd> 使用
              50/50
            </p>
          </main>
        ) : (
          <main className="tq-game">
            <div className="tq-hud">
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
                className="tq-lifeline"
                data-testid="lifeline"
                disabled={!engine.canUseLifeline}
                aria-label={`50/50 求助，剩余 ${engine.lifelinesLeft} 次`}
                onClick={handleLifeline}
              >
                <span className="tq-lifeline-main">50/50</span>
                <span className="tq-lifeline-note">剩 {engine.lifelinesLeft} 次</span>
              </button>
            </div>

            <div
              className={`tq-timer${timerClass}`}
              role="timer"
              aria-label={`本题剩余 ${secondsLeft} 秒`}
            >
              <div className="tq-timer-head">
                <span>倒计时</span>
                <b data-testid="timer">
                  {secondsLeft}
                  <i>s</i>
                </b>
              </div>
              <div className="tq-timer-track">
                <div
                  className="tq-timer-fill"
                  style={{ width: `${Math.round(timeFraction * 100)}%` }}
                />
              </div>
            </div>

            <div className="tq-progress" aria-label={`已完成 ${answeredCount} 题`}>
              {Array.from({ length: engine.total }, (_, index) => {
                const answer = engine.answers[index];
                const state = answer
                  ? `is-${answer.kind}`
                  : index === questionIndex
                    ? 'is-current'
                    : 'is-todo';
                return <span key={index} className={`tq-progress-dot ${state}`} />;
              })}
            </div>

            <section className="tq-card" key={engine.index}>
              <div className="tq-card-top">
                <span className={`tq-tag tq-tag-${round.question.category}`}>
                  {CATEGORY_LABELS[round.question.category]}
                </span>
                <span className="tq-card-count">第 {questionIndex + 1} 题</span>
              </div>
              <h2 className="tq-question" data-testid="question">
                {round.question.prompt}
              </h2>
              <div className="tq-options" role="group" aria-label="选项">
                {round.options.map((option, index) => {
                  const isEliminated = !feedback && engine.eliminated.includes(index);
                  const isCorrect = feedback !== null && index === round.answerIndex;
                  const isPickedWrong =
                    feedback !== null &&
                    index === feedback.selectedIndex &&
                    index !== round.answerIndex;
                  const classes = ['tq-option'];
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
                      <span className="tq-option-key">{OPTION_LABELS[index]}</span>
                      <span className="tq-option-text">{option}</span>
                      {isCorrect && (
                        <span className="tq-option-mark" aria-hidden="true">
                          ✓
                        </span>
                      )}
                      {isPickedWrong && (
                        <span className="tq-option-mark" aria-hidden="true">
                          ✕
                        </span>
                      )}
                      {isEliminated && (
                        <span className="tq-option-mark tq-option-mark-muted" aria-hidden="true">
                          ✕
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <div className="tq-feedback-slot" aria-live="polite">
              {feedback ? (
                <div
                  className={`tq-feedback is-${feedback.kind}`}
                  data-testid="feedback"
                  data-kind={feedback.kind}
                >
                  <div className="tq-feedback-head">
                    <span className="tq-feedback-icon" aria-hidden="true">
                      {feedback.kind === 'correct' ? '✓' : feedback.kind === 'wrong' ? '✕' : '⏱'}
                    </span>
                    <div className="tq-feedback-title-wrap">
                      <strong className="tq-feedback-title">
                        {feedback.kind === 'correct'
                          ? '回答正确'
                          : feedback.kind === 'wrong'
                            ? '回答错误'
                            : '时间到'}
                      </strong>
                      <span className="tq-feedback-sub">
                        {feedback.kind === 'correct'
                          ? `+${feedback.points} 分 · 连击 ${feedback.combo}（×${comboMultiplier(
                              feedback.combo,
                            )}）`
                          : `正确答案：${round.options[feedback.correctIndex]}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="tq-next"
                      data-testid="next"
                      onClick={handleNext}
                    >
                      下一题
                      <kbd>Enter</kbd>
                    </button>
                  </div>
                  <p className="tq-explanation">{round.question.explanation}</p>
                  <p className="tq-auto-note">约 {AUTO_NEXT_MS / 1000} 秒后自动进入下一题</p>
                </div>
              ) : (
                <p className="tq-wait">点击选项作答 · 键盘 1–4 · H 使用 50/50</p>
              )}
            </div>
          </main>
        )}
      </div>

      {summary && rank && (
        <div
          className="tq-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="本局结算"
          data-testid="result"
        >
          <div
            className={`tq-result${summary.correctCount / summary.total >= 0.8 ? ' is-great' : ''}`}
          >
            {summary.correctCount / summary.total >= 0.8 && (
              <div className="tq-confetti" aria-hidden="true">
                {CONFETTI_PIECES.map((piece, index) => (
                  <span
                    key={index}
                    className={`tq-confetti-piece${piece.round ? ' is-round' : ''}`}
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

            <div className="tq-result-badges">
              <span className="tq-result-badge">{rank.title}</span>
              {runOutcome?.newBestScore && (
                <span className="tq-result-badge is-record">新纪录</span>
              )}
            </div>
            <p className="tq-result-blurb">{rank.blurb}</p>

            <div className="tq-result-score-wrap">
              <span className="tq-result-score" data-testid="result-score">
                {summary.score}
              </span>
              <span className="tq-result-score-unit">分</span>
            </div>
            <p className="tq-result-accuracy">
              答对 {summary.correctCount} / {summary.total} 题 · 正确率{' '}
              {Math.round(summary.accuracy * 100)}%
            </p>

            <div className="tq-result-stats">
              <div>
                <span>最高连击</span>
                <b data-testid="result-combo">{summary.bestCombo}</b>
              </div>
              <div>
                <span>作答用时</span>
                <b>{formatDuration(summary.totalTimeMs)}</b>
              </div>
              <div>
                <span>最佳分</span>
                <b>{record.bestScore}</b>
              </div>
            </div>

            {runOutcome?.newBestCombo && !runOutcome.newBestScore && (
              <p className="tq-result-note">刷新了最高连击！</p>
            )}

            <div className="tq-review" aria-label="逐题回顾">
              {summary.answers.map((answer, index) => (
                <div
                  key={`${answer.questionId}-${index}`}
                  className={`tq-review-row is-${answer.kind}`}
                >
                  <span className="tq-review-icon" aria-hidden="true">
                    {outcomeIcon(answer.kind)}
                  </span>
                  <div className="tq-review-text">
                    <p>{answer.prompt}</p>
                    <span>
                      {answer.kind === 'correct'
                        ? `答对 · ${answer.correctAnswer}`
                        : `正确答案：${answer.correctAnswer}`}
                    </span>
                  </div>
                  <span className="tq-review-points">
                    {answer.points > 0 ? `+${answer.points}` : '0'}
                  </span>
                </div>
              ))}
            </div>

            <div className="tq-result-actions">
              <button
                type="button"
                className="tq-again"
                data-testid="play-again"
                onClick={() => handleStart(engine?.category ?? category)}
                autoFocus
              >
                再来一局
              </button>
              <button
                type="button"
                className="tq-change"
                data-testid="change-category"
                onClick={handleBack}
              >
                换个类别
              </button>
            </div>
          </div>
        </div>
      )}

      {paused && (
        <div className="tq-pause" role="dialog" aria-label="游戏已暂停" data-testid="pause-overlay">
          <div className="tq-pause-card">
            <span className="tq-pause-mark" aria-hidden="true">
              Ⅱ
            </span>
            <h2>已暂停</h2>
            <p>计时、作答与自动切题都已冻结，点击顶部继续按钮回到挑战。</p>
          </div>
        </div>
      )}
    </div>
  );
}
