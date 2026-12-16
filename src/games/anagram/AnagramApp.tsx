import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './AnagramGame';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_BEST,
  AnagramEngine,
  applyRunResult,
  getDifficulty,
  isDifficultyId,
  sanitizeBest,
  type AnagramBest,
  type DifficultyId,
  type RunSummary,
  type TypeOutcome,
} from './engine';

const store = storage.game('anagram');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';

const DEFAULT_NOTE = '点击字母牌，或直接敲键盘拼写；拼满会自动判定';
const REDUCED_NOTE = '继续拼写，拼满会自动判定';

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadBest(): AnagramBest {
  return sanitizeBest(store.get<unknown>(BEST_KEY, EMPTY_BEST));
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatDuration(ms: number): string {
  return formatClock(ms);
}

type NoteTone = 'neutral' | 'good' | 'bad' | 'warn';

interface NoteState {
  tone: NoteTone;
  text: string;
}

interface WrongFlash {
  seq: number;
  word: string;
}

interface SolvedFlash {
  seq: number;
  word: string;
  points: number;
  combo: number;
}

interface RunResult extends RunSummary {
  difficulty: DifficultyId;
  scoreRecord: boolean;
  clearRecord: boolean;
}

function Stat({
  label,
  value,
  tone,
  testId,
}: {
  label: string;
  value: string;
  tone: 'score' | 'combo' | 'best';
  testId: string;
}) {
  return (
    <div className={`ana-stat ana-stat-${tone}`}>
      <span className="ana-stat-label">{label}</span>
      <b className="ana-stat-value" data-testid={testId}>
        {value}
      </b>
    </div>
  );
}

function DifficultyPicker({
  selected,
  onSelect,
}: {
  selected: DifficultyId;
  onSelect: (id: DifficultyId) => void;
}) {
  return (
    <div className="ana-diffs" role="group" aria-label="难度选择">
      {DIFFICULTIES.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`ana-diff${selected === item.id ? ' is-active' : ''}`}
          aria-pressed={selected === item.id}
          title={`${item.blurb} · ${item.minLength}–${item.maxLength} 个字母 · ${item.seconds} 秒`}
          data-testid={`difficulty-${item.id}`}
          onClick={() => onSelect(item.id)}
        >
          <span className="ana-diff-name">{item.label}</span>
          <span className="ana-diff-meta">
            {item.minLength}–{item.maxLength} 字母 · {item.seconds}s
          </span>
        </button>
      ))}
    </div>
  );
}

/** 字母重组：整轮限时的字谜游戏，所有状态保存在引擎实例与 React 中。 */
export function AnagramApp({ controller }: { controller: PauseController }) {
  const [difficulty, setDifficulty] = useState<DifficultyId>(loadDifficulty);
  const [engine, setEngine] = useState(() => new AnagramEngine({ difficulty: loadDifficulty() }));
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [best, setBest] = useState<AnagramBest>(loadBest);
  const bestRef = useRef(best);
  const [, setTick] = useState(0);
  const [note, setNote] = useState<NoteState>({ tone: 'neutral', text: DEFAULT_NOTE });
  const [wrong, setWrong] = useState<WrongFlash | null>(null);
  const [solvedFlash, setSolvedFlash] = useState<SolvedFlash | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const resultHandled = useRef(false);
  const seqRef = useRef(0);

  const sync = useCallback(() => setTick((value) => value + 1), []);

  const settle = useCallback(
    (target: AnagramEngine) => {
      if (resultHandled.current) return;
      if (target.status !== 'won' && target.status !== 'lost') return;
      resultHandled.current = true;
      target.update(Date.now());
      const summary: RunSummary = {
        score: target.score,
        solved: target.solvedCount,
        bestCombo: target.bestCombo,
        durationMs: target.elapsedMs,
        cleared: target.status === 'won',
      };
      const outcome = applyRunResult(bestRef.current, summary);
      bestRef.current = outcome.best;
      setBest(outcome.best);
      store.set(BEST_KEY, outcome.best);
      setWrong(null);
      setSolvedFlash(null);
      setResult({
        ...summary,
        difficulty: target.difficulty.id,
        scoreRecord: outcome.scoreRecord,
        clearRecord: outcome.clearRecord,
      });
      sound.play(target.status === 'won' ? 'win' : 'lose');
      sync();
    },
    [sync],
  );

  const handleOutcome = useCallback(
    (outcome: TypeOutcome) => {
      if (outcome.kind === 'ignored') {
        if (outcome.reason === 'unavailable') {
          setNote({ tone: 'warn', text: '这个词里没有多余的这张字母牌了' });
          sound.play('click');
        } else if (outcome.reason === 'incomplete') {
          setNote({ tone: 'warn', text: '还没拼完整，继续输入字母' });
        }
        return;
      }

      sync();
      if (outcome.kind === 'appended') {
        sound.play('tick');
        setNote({ tone: 'neutral', text: REDUCED_NOTE });
        return;
      }

      if (outcome.kind === 'wrong') {
        seqRef.current += 1;
        setSolvedFlash(null);
        setWrong({ seq: seqRef.current, word: outcome.attempt });
        setNote({ tone: 'bad', text: '顺序不对，连击清零；再试一次' });
        sound.play('error');
        return;
      }

      seqRef.current += 1;
      setWrong(null);
      setSolvedFlash({
        seq: seqRef.current,
        word: outcome.word,
        points: outcome.points,
        combo: outcome.combo,
      });
      const combo = outcome.combo > 1 ? ` · 连击 ×${outcome.combo}` : '';
      const bonus =
        outcome.timeBonusMs > 0 ? ` · +${Math.round(outcome.timeBonusMs / 1000)} 秒` : '';
      setNote({
        tone: 'good',
        text: `拼对了！${outcome.word} +${outcome.points} 分${combo}${bonus}`,
      });
      sound.play(outcome.combo >= 3 ? 'score' : 'match');
      if (outcome.finished) settle(engine);
    },
    [engine, settle, sync],
  );

  const handleType = useCallback(
    (raw: string) => {
      if (paused) return;
      setWrong(null);
      handleOutcome(engine.typeLetter(raw, Date.now()));
    },
    [engine, handleOutcome, paused],
  );

  const handleBackspace = useCallback(() => {
    if (paused) return;
    const removed = engine.backspace(Date.now());
    if (!removed) return;
    setWrong(null);
    setSolvedFlash(null);
    sync();
    sound.play('click');
  }, [engine, paused, sync]);

  const handleClear = useCallback(() => {
    if (paused) return;
    const removed = engine.clearAttempt(Date.now());
    if (removed <= 0) return;
    setWrong(null);
    setSolvedFlash(null);
    setNote({ tone: 'neutral', text: '拼写区已清空，重新排一排字母吧' });
    sync();
    sound.play('click');
  }, [engine, paused, sync]);

  const handleSubmit = useCallback(() => {
    if (paused) return;
    handleOutcome(engine.submit(Date.now()));
  }, [engine, handleOutcome, paused]);

  const handleHint = useCallback(() => {
    if (paused) return;
    const outcome = engine.useHint(Date.now());
    if (outcome.kind === 'revealed') {
      setSolvedFlash(null);
      sync();
      sound.play('powerup');
      const cost = outcome.penalty > 0 ? `，扣 ${outcome.penalty} 分` : '';
      setNote({
        tone: 'warn',
        text: `提示：第 ${outcome.position + 1} 个字母是 ${outcome.letter}${cost}`,
      });
      return;
    }
    if (outcome.kind === 'none') {
      if (outcome.reason === 'exhausted') {
        setNote({ tone: 'neutral', text: '本轮提示已经用完，靠推理继续吧' });
        sound.play('click');
      } else if (outcome.reason === 'complete') {
        setNote({ tone: 'neutral', text: '所有位置都已经揭示了' });
      }
    }
  }, [engine, paused, sync]);

  const chooseDifficulty = useCallback(
    (id: DifficultyId) => {
      if (id === difficulty) return;
      setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      sound.play('click');
    },
    [difficulty],
  );

  const startRun = useCallback(
    (nextDifficulty: DifficultyId = difficulty) => {
      const next = new AnagramEngine({ difficulty: nextDifficulty });
      const now = Date.now();
      next.begin(now);
      if (controller.isPaused()) next.pause(now);
      setEngine(next);
      setDifficulty(nextDifficulty);
      store.set(DIFFICULTY_KEY, nextDifficulty);
      resultHandled.current = false;
      setResult(null);
      setWrong(null);
      setSolvedFlash(null);
      setNote({ tone: 'neutral', text: DEFAULT_NOTE });
      setPaused(controller.isPaused());
      sync();
      sound.play('select');
    },
    [controller, difficulty, sync],
  );

  // 平台暂停/恢复：冻结倒计时与输入。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = Date.now();
      if (next) engine.pause(now);
      else engine.resume(now);
      setPaused(next);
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
      if (engine.status === 'lost') settle(engine);
    }, 100);
    return () => window.clearInterval(id);
  }, [running, engine, settle, sync]);

  // 错误提示与得分飘字自动消退。
  useEffect(() => {
    if (!wrong) return;
    const id = window.setTimeout(() => setWrong(null), 520);
    return () => window.clearTimeout(id);
  }, [wrong]);

  useEffect(() => {
    if (!solvedFlash) return;
    const id = window.setTimeout(() => setSolvedFlash(null), 900);
    return () => window.clearTimeout(id);
  }, [solvedFlash]);

  // 物理键盘：A–Z 输入、Backspace 撤销、Enter 判定、Esc 清空。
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

      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        handleType(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        handleBackspace();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        handleSubmit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        handleClear();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    engine.status,
    result,
    paused,
    startRun,
    handleType,
    handleBackspace,
    handleSubmit,
    handleClear,
  ]);

  const totalWords = engine.totalWords;
  const word = engine.currentWord;
  const length = word.length;
  const typed = wrong ? [...wrong.word] : engine.typedLetters;
  const slots = Array.from({ length }, (_, index) => typed[index] ?? '');
  const activeIndex = !wrong && engine.status === 'playing' ? engine.typedLetters.length : -1;
  const questionNo = Math.min(engine.solvedCount + 1, totalWords);
  const remainingRatio = Math.max(0, Math.min(1, engine.remainingMs / engine.budgetMs));
  const secondsLeft = Math.ceil(engine.remainingMs / 1000);
  const lowTime = engine.status === 'playing' && secondsLeft <= 10;
  const active = engine.status === 'playing' && !paused;
  const hintMask = engine.hintMask;
  const hasHints = engine.revealedPositions.length > 0;
  const tiles = engine.tileStates();
  const typedLabel = wrong ? wrong.word : engine.attempt || '空';
  const recordLabel =
    result && result.scoreRecord && result.clearRecord
      ? '双料新纪录'
      : result?.scoreRecord
        ? '得分新纪录'
        : result?.clearRecord
          ? '最快通关'
          : null;

  return (
    <div
      className="ana-root"
      data-testid="anagram-root"
      data-status={engine.status}
      data-difficulty={engine.difficulty.id}
    >
      <div className="ana-halo" aria-hidden="true" />
      <div className="ana-shell">
        <header className="ana-head">
          <div className="ana-brand" aria-label="字母重组">
            <span className="ana-brand-mark" aria-hidden="true">
              A
            </span>
            <span className="ana-brand-text">
              <span className="ana-brand-name">字母重组</span>
              <span className="ana-brand-sub">ANAGRAM</span>
            </span>
          </div>
          <div className="ana-stats" aria-label="本局战绩">
            <Stat label="分数" value={String(engine.score)} tone="score" testId="score" />
            <Stat label="连击" value={String(engine.combo)} tone="combo" testId="combo" />
            <Stat label="最佳" value={String(best.bestScore)} tone="best" testId="best" />
          </div>
        </header>

        <div className={`ana-timer${lowTime ? ' is-low' : ''}`}>
          <div className="ana-timer-head">
            <span className="ana-timer-label">剩余时间</span>
            <strong className="ana-timer-clock" data-testid="clock">
              {formatClock(engine.remainingMs)}
            </strong>
          </div>
          <div
            className="ana-timer-track"
            role="progressbar"
            aria-label="剩余时间"
            aria-valuemin={0}
            aria-valuemax={engine.budgetMs}
            aria-valuenow={engine.remainingMs}
          >
            <div className="ana-timer-fill" style={{ width: `${remainingRatio * 100}%` }} />
          </div>
        </div>

        <main className="ana-stage">
          <section className="ana-board" aria-label="字母重组拼写区">
            <div className="ana-chips">
              <span className={`ana-chip ana-chip-${engine.currentCategory}`}>
                {engine.currentCategoryLabel}
              </span>
              <span className="ana-chip">{length} 个字母</span>
              <span className="ana-chip ana-chip-quiet" data-testid="question">
                第 {questionNo} / {totalWords} 题
              </span>
            </div>

            <p className="ana-meaning" data-testid="meaning">
              {engine.currentMeaning}
            </p>

            {hasHints && (
              <div className="ana-hint-mask" data-testid="hint-mask" aria-label="已揭示的字母">
                {hintMask.map((char, index) => (
                  <span key={index} className={char ? 'is-open' : undefined}>
                    {char ?? '·'}
                  </span>
                ))}
              </div>
            )}

            <div
              className={`ana-scramble${length >= 10 ? ' is-long' : ''}`}
              role="group"
              aria-label="打乱的字母牌"
            >
              {tiles.map((tile) => (
                <button
                  key={`${engine.solvedCount}-${tile.index}`}
                  type="button"
                  className={`ana-tile${tile.used ? ' is-used' : ''}`}
                  disabled={!active || tile.used}
                  aria-label={`字母 ${tile.letter}${tile.used ? '，已使用' : '，点击输入'}`}
                  data-testid={`tile-${tile.index}`}
                  onClick={() => handleType(tile.letter)}
                >
                  {tile.letter}
                </button>
              ))}
            </div>

            <div
              className={`ana-slots${wrong ? ' is-wrong' : ''}${solvedFlash ? ' is-solved' : ''}`}
              key={`${engine.solvedCount}-${wrong?.seq ?? 0}-${solvedFlash?.seq ?? 0}`}
              role="img"
              aria-label={`拼写区，共 ${length} 个字母，已输入 ${typedLabel}`}
              data-testid="slots"
            >
              {slots.map((char, index) => {
                const classes = ['ana-slot'];
                if (char) classes.push('is-filled');
                if (index === activeIndex) classes.push('is-active');
                return (
                  <span key={index} className={classes.join(' ')} aria-hidden="true">
                    {char}
                  </span>
                );
              })}
            </div>

            {solvedFlash && (
              <div className="ana-score-pop" aria-hidden="true" data-testid="score-pop">
                +{solvedFlash.points}
                {solvedFlash.combo > 1 ? ` · ×${solvedFlash.combo}` : ''}
              </div>
            )}

            <div className="ana-actions">
              <button
                type="button"
                className="ana-btn"
                data-testid="backspace"
                disabled={!active || engine.typedLetters.length === 0}
                onClick={handleBackspace}
              >
                撤销
              </button>
              <button
                type="button"
                className="ana-btn"
                data-testid="clear"
                disabled={!active || engine.typedLetters.length === 0}
                onClick={handleClear}
              >
                清空
              </button>
              <button
                type="button"
                className="ana-btn ana-btn-hint"
                data-testid="hint"
                disabled={!engine.canHint}
                onClick={handleHint}
              >
                提示
                <span className="ana-hint-count" data-testid="hints-left">
                  {engine.hintsLeft}
                </span>
              </button>
            </div>

            <p
              className={`ana-note is-${note.tone}`}
              role="status"
              aria-live="polite"
              data-testid="note"
            >
              {note.text}
            </p>
          </section>
        </main>

        <footer className="ana-foot">
          <span>
            <kbd>A</kbd>–<kbd>Z</kbd> 输入
          </span>
          <span>
            <kbd>⌫</kbd> 撤销
          </span>
          <span>
            <kbd>Enter</kbd> 判定
          </span>
          <span>
            <kbd>Esc</kbd> 清空
          </span>
        </footer>
      </div>

      {engine.status === 'idle' && !result && (
        <div className="ana-overlay" role="dialog" aria-modal="true" aria-label="开始字母重组">
          <div className="ana-modal ana-start">
            <div className="ana-wordmark" aria-hidden="true">
              {'ANAGRAM'.split('').map((char, index) => (
                <span key={index}>{char}</span>
              ))}
            </div>
            <h1 className="ana-title">字母重组</h1>
            <p className="ana-tagline">把散落的字母牌，拼回正确的单词。</p>
            <ul className="ana-rules">
              <li>根据中文释义与类别，一轮拼出 8 个单词</li>
              <li>整轮共用一条倒计时，拼对一词奖励 4 秒</li>
              <li>拼错可以无限重试，但连击会清零</li>
              <li>提示从左到右揭示字母，每次扣 15 分</li>
            </ul>
            <DifficultyPicker selected={difficulty} onSelect={chooseDifficulty} />
            <p className="ana-best-line" data-testid="start-best">
              最佳 {best.bestScore} 分 · 最快通关{' '}
              {best.bestClearMs === null ? '—' : formatDuration(best.bestClearMs)}
            </p>
            <button
              type="button"
              className="ana-primary"
              data-testid="start"
              onClick={() => startRun()}
              autoFocus
            >
              开始游戏
              <kbd>Enter</kbd>
            </button>
            <p className="ana-fine">键盘直接输入，也可以点击字母牌</p>
          </div>
        </div>
      )}

      {paused && engine.status === 'playing' && (
        <div className="ana-overlay ana-pause-overlay" data-testid="pause-overlay">
          <div className="ana-modal ana-pause">
            <span className="ana-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <h2>已暂停</h2>
            <p>倒计时与输入都已冻结</p>
          </div>
        </div>
      )}

      {result && (
        <div
          className={`ana-overlay${result.cleared ? ' is-win' : ' is-lose'}`}
          role="dialog"
          aria-modal="true"
          aria-label="本局结算"
          data-testid="result"
          data-result={result.cleared ? 'won' : 'lost'}
        >
          <div className="ana-modal ana-result">
            {recordLabel && (
              <div className="ana-record" data-testid="record">
                {recordLabel}
              </div>
            )}
            <span className="ana-result-badge">
              {getDifficulty(result.difficulty).label}难度 ·{' '}
              {result.cleared ? '全部完成' : '时间到'}
            </span>
            <h2 className="ana-result-title">{result.cleared ? '八词全中！' : '时间用完了'}</h2>
            <div className="ana-final-score">
              <span>本局得分</span>
              <strong data-testid="final-score">{result.score}</strong>
            </div>
            <div className="ana-result-grid">
              <div>
                <span>完成题数</span>
                <b data-testid="final-solved">
                  {result.solved} / {totalWords}
                </b>
              </div>
              <div>
                <span>最高连击</span>
                <b>{result.bestCombo}</b>
              </div>
              <div>
                <span>用时</span>
                <b>{formatDuration(result.durationMs)}</b>
              </div>
            </div>
            <p className="ana-best-line">
              最佳 {best.bestScore} 分 · 最快通关{' '}
              {best.bestClearMs === null ? '—' : formatDuration(best.bestClearMs)}
            </p>
            <DifficultyPicker selected={difficulty} onSelect={chooseDifficulty} />
            <button
              type="button"
              className="ana-primary"
              data-testid="replay"
              onClick={() => startRun()}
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
