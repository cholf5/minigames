import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { WordCreature, moodForRound } from './WordCreature';
import {
  ALPHABET_LETTERS,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  WordGuessEngine,
  applyRoundResult,
  getDifficulty,
  isDifficultyId,
  sanitizeStats,
  type DifficultyId,
  type LetterState,
  type WordGuessStats,
} from './engine';

const store = storage.game('word-guess');
const DIFFICULTY_KEY = 'difficulty';
const STATS_KEY = 'stats';

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadStats(): WordGuessStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, EMPTY_STATS));
}

type NoteTone = 'neutral' | 'good' | 'bad' | 'hint';

interface LetterFx {
  seq: number;
  letter: string;
  tone: 'correct' | 'wrong' | 'hint';
}

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 37 + 9) % 98,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.5 + ((index * 5) % 6) * 0.18,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 5 + (index % 3) * 2,
  height: 8 + (index % 4) * 2,
  round: index % 3 === 0,
}));

const KEY_LABELS: Readonly<Record<LetterState, string>> = {
  unused: '可猜',
  correct: '猜中',
  hinted: '提示揭示',
  wrong: '不在词中',
};

const DEFAULT_NOTE = '点击字母，或直接敲键盘开始猜词';

function wordDescription(engine: WordGuessEngine): string {
  const mask = engine.letters.map((letter) => (letter.revealed ? letter.char : '空')).join('，');
  return `单词共 ${engine.wordLength} 个字母：${mask}`;
}

function Stat({
  label,
  value,
  testId,
  tone,
}: {
  label: string;
  value: string;
  testId: string;
  tone: 'streak' | 'best' | 'rounds';
}) {
  return (
    <div className={`wg-stat wg-stat-${tone}`}>
      <span className="wg-stat-label">{label}</span>
      <span className="wg-stat-value" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

/** 猜词挑战：回合制，不需要挂起；所有状态保存在引擎实例与 React 中。 */
export function WordGuessApp() {
  const [engine] = useState(() => new WordGuessEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [stats, setStats] = useState<WordGuessStats>(loadStats);
  const statsRef = useRef(stats);
  const [, setTick] = useState(0);
  const [note, setNote] = useState(DEFAULT_NOTE);
  const [noteTone, setNoteTone] = useState<NoteTone>('neutral');
  const [fx, setFx] = useState<LetterFx | null>(null);
  const resultHandled = useRef(false);

  const finished = engine.finished;
  const won = engine.status === 'won';
  const mood = moodForRound(engine.status, engine.lives, engine.maxLives);
  const hintsUsed = engine.maxHints - engine.hintsLeft;
  const attempts = engine.guessed.size;

  const sync = useCallback(() => setTick((tick) => tick + 1), []);

  const finishRound = useCallback((win: boolean) => {
    if (resultHandled.current) return;
    resultHandled.current = true;
    const next = applyRoundResult(statsRef.current, win);
    statsRef.current = next;
    setStats(next);
    store.set(STATS_KEY, next);
    sound.play(win ? 'win' : 'lose');
  }, []);

  const handleLetter = useCallback(
    (raw: string) => {
      if (engine.finished) return;
      const outcome = engine.guessLetter(raw);
      if (outcome.kind === 'ignored') return;

      if (outcome.kind === 'repeat') {
        setNote(`${outcome.letter} 已经猜过了，换一个字母试试`);
        setNoteTone('neutral');
        sound.play('click');
      } else if (outcome.kind === 'correct') {
        setNote(
          outcome.won
            ? '全部字母都猜出来了！'
            : `${outcome.letter} 在词里，出现了 ${outcome.positions.length} 次`,
        );
        setNoteTone('good');
        setFx((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          letter: outcome.letter,
          tone: 'correct',
        }));
        if (outcome.won) finishRound(true);
        else sound.play('tick');
      } else {
        setNote(
          outcome.lost
            ? '机会用完了，看看答案吧'
            : `${outcome.letter} 不在这个词里，还剩 ${outcome.lives} 次机会`,
        );
        setNoteTone('bad');
        setFx((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          letter: outcome.letter,
          tone: 'wrong',
        }));
        if (outcome.lost) finishRound(false);
        else sound.play('error');
      }
      sync();
    },
    [engine, finishRound, sync],
  );

  const handleHint = useCallback(() => {
    const outcome = engine.useHint();
    if (outcome.kind === 'none') {
      if (outcome.reason === 'exhausted') {
        setNote('提示次数用完了，靠推理继续吧');
        setNoteTone('neutral');
        sound.play('error');
      }
      return;
    }

    setNote(
      outcome.won
        ? '提示揭开最后一个字母，直接通关！'
        : `提示揭开了 ${outcome.letter}，还剩 ${outcome.hintsLeft} 次`,
    );
    setNoteTone('hint');
    setFx((prev) => ({ seq: (prev?.seq ?? 0) + 1, letter: outcome.letter, tone: 'hint' }));
    if (outcome.won) finishRound(true);
    else sound.play('powerup');
    sync();
  }, [engine, finishRound, sync]);

  const handleNext = useCallback(() => {
    engine.nextWord();
    resultHandled.current = false;
    setFx(null);
    setNote('新词来啦，先猜猜常见的元音字母吧');
    setNoteTone('neutral');
    sound.play('click');
    sync();
  }, [engine, sync]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (id === difficulty) return;
      engine.setDifficulty(id);
      setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      resultHandled.current = false;
      setFx(null);
      setNote(`已切换到「${getDifficulty(id).label}」难度，开始新词`);
      setNoteTone('neutral');
      sound.play('select');
      sync();
    },
    [difficulty, engine, sync],
  );

  // 物理键盘：A–Z 猜字母，H 提示，Enter 在结算后进入下一词。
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

      if (event.key === 'Enter') {
        if (finished) {
          event.preventDefault();
          handleNext();
        }
        return;
      }
      if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        handleHint();
        return;
      }
      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        if (!finished) handleLetter(event.key);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [finished, handleHint, handleLetter, handleNext]);

  const cells = engine.letters;

  return (
    <div
      className="wg-root"
      data-testid="word-guess-root"
      data-status={engine.status}
      data-difficulty={difficulty}
    >
      <div className="wg-halo" aria-hidden="true" />
      <div className="wg-shell">
        <header className="wg-head">
          <div className="wg-brand" aria-label="猜词挑战">
            <span className="wg-brand-mark" aria-hidden="true">
              词
            </span>
            <span className="wg-brand-text">
              <span className="wg-brand-name">猜词挑战</span>
              <span className="wg-brand-sub">WORD GUESS</span>
            </span>
          </div>
          <div className="wg-stats" aria-label="战绩">
            <Stat label="连胜" value={String(stats.streak)} testId="streak" tone="streak" />
            <Stat label="最佳" value={String(stats.bestStreak)} testId="best-streak" tone="best" />
            <Stat label="局数" value={String(stats.rounds)} testId="rounds" tone="rounds" />
          </div>
        </header>

        <div className="wg-controls">
          <div className="wg-diffs" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`wg-diff${difficulty === item.id ? ' is-active' : ''}`}
                aria-pressed={difficulty === item.id}
                title={`${item.blurb} · ${item.minLength}–${item.maxLength} 个字母 · ${item.lives} 次机会`}
                data-testid={`difficulty-${item.id}`}
                onClick={() => handleDifficulty(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="wg-hint"
            disabled={!engine.canHint}
            title="揭示一个还没猜过的字母"
            data-testid="hint"
            onClick={handleHint}
          >
            <span className="wg-hint-icon" aria-hidden="true">
              ✦
            </span>
            提示
            <span className="wg-hint-count" data-testid="hints-left">
              {engine.hintsLeft}
            </span>
          </button>
        </div>

        <main className="wg-stage">
          <section className="wg-card" aria-label="谜面与单词">
            <div className="wg-riddle">
              <WordCreature mood={mood} />
              <div className="wg-clue">
                <div className="wg-chips">
                  <span className={`wg-chip wg-chip-${engine.category}`}>
                    {engine.categoryLabel}
                  </span>
                  <span className="wg-chip wg-chip-plain">{engine.wordLength} 个字母</span>
                </div>
                <p className="wg-meaning" data-testid="meaning">
                  {engine.meaning}
                </p>
                <p className="wg-lives-text">
                  剩余 <strong data-testid="lives">{engine.lives}</strong> 次机会
                </p>
              </div>
            </div>

            <div
              className="wg-word"
              role="img"
              aria-label={wordDescription(engine)}
              data-testid="word"
              key={engine.round}
            >
              {cells.map((letter) => {
                const classes = ['wg-cell'];
                if (letter.revealed) classes.push(letter.fromHint ? 'is-hint' : 'is-revealed');
                else classes.push('is-hidden');
                return (
                  <span
                    key={`${engine.round}-${letter.index}`}
                    className={classes.join(' ')}
                    aria-hidden="true"
                  >
                    <span className="wg-cell-char">{letter.revealed ? letter.char : ''}</span>
                  </span>
                );
              })}
            </div>

            <div className="wg-meta">
              <div
                className="wg-lives"
                role="img"
                aria-label={`剩余 ${engine.lives} 次机会，共 ${engine.maxLives} 次`}
              >
                <span className="wg-lives-label">机会</span>
                <span className="wg-pips">
                  {Array.from({ length: engine.maxLives }, (_, index) => (
                    <i
                      key={index}
                      className={`wg-pip${index < engine.lives ? ' is-on' : ' is-off'}`}
                    />
                  ))}
                </span>
              </div>
              <span className="wg-count" data-testid="attempts">
                已猜 <strong>{attempts}</strong>
              </span>
            </div>

            <p className={`wg-note is-${noteTone}`} aria-live="polite" data-testid="note">
              {note}
            </p>
          </section>
        </main>

        <div className="wg-keyboard" role="group" aria-label="字母键盘">
          {ALPHABET_LETTERS.map((letter) => {
            const state = engine.letterState(letter);
            const classes = ['wg-key', `is-${state}`];
            if (fx?.letter === letter) classes.push('is-pop');
            return (
              <button
                key={letter}
                type="button"
                className={classes.join(' ')}
                aria-label={`字母 ${letter}，${KEY_LABELS[state]}`}
                data-testid={`key-${letter}`}
                data-state={state}
                disabled={finished}
                onClick={() => handleLetter(letter)}
              >
                {letter}
              </button>
            );
          })}
        </div>

        <p className="wg-foot">
          <kbd>A</kbd>–<kbd>Z</kbd> 输入 · <kbd>H</kbd> 提示 · <kbd>Enter</kbd> 下一词
        </p>
      </div>

      {finished && (
        <div
          className={`wg-overlay ${won ? 'is-win' : 'is-lose'}`}
          role="dialog"
          aria-modal="true"
          aria-label={won ? `通关，答案是 ${engine.answer}` : `机会用完，答案是 ${engine.answer}`}
          data-testid="result"
          data-result={engine.status}
        >
          <div className="wg-result">
            {won && (
              <div className="wg-confetti" aria-hidden="true">
                {CONFETTI_PIECES.map((piece, index) => (
                  <span
                    key={`${engine.round}-${index}`}
                    className={`wg-confetti-piece${piece.round ? ' is-round' : ''}`}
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

            <span className="wg-result-badge">{won ? '通关' : '答案揭晓'}</span>
            <h2 className="wg-result-title">
              {won ? (stats.streak > 1 ? `连胜 ${stats.streak} 局！` : '猜对啦！') : '机会用完啦'}
            </h2>

            <div className="wg-result-word" aria-label={`答案 ${engine.answer}`}>
              {[...engine.answer].map((char, index) => (
                <span key={index}>{char}</span>
              ))}
            </div>
            <p className="wg-result-meaning">
              {engine.meaning} · {engine.categoryLabel}
            </p>
            <p className="wg-result-sub">
              {won
                ? `本局猜了 ${attempts} 次，用了 ${hintsUsed} 次提示`
                : `还差 ${engine.hiddenLetters.length} 个字母，下次一定可以`}
            </p>

            <div className="wg-result-stats">
              <div>
                <span>当前连胜</span>
                <b data-testid="result-streak">{stats.streak}</b>
              </div>
              <div>
                <span>最高连胜</span>
                <b>{stats.bestStreak}</b>
              </div>
              <div>
                <span>完成局数</span>
                <b>{stats.rounds}</b>
              </div>
            </div>

            <button
              type="button"
              className="wg-next"
              data-testid="next"
              onClick={handleNext}
              autoFocus
            >
              下一词
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
