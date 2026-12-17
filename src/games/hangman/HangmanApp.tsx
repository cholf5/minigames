import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { RescueScene } from './RescueScene';
import {
  ALPHABET_LETTERS,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  HangmanEngine,
  applyRoundResult,
  getDifficulty,
  isDifficultyId,
  sanitizeStats,
  type DifficultyId,
  type GuessState,
  type HangmanStats,
} from './engine';

const store = storage.game('hangman');
const DIFFICULTY_KEY = 'difficulty';
const STATS_KEY = 'stats';

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadStats(): HangmanStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, EMPTY_STATS));
}

type NoteTone = 'neutral' | 'good' | 'bad' | 'hint';

const DEFAULT_NOTE = '点击字母或直接敲键盘，拼出救援暗号';

const KEY_LABELS: Readonly<Record<GuessState, string>> = {
  unused: '可猜',
  hit: '猜中',
  hint: '提示点亮',
  miss: '不在暗号中',
};

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#fb7185', '#a78bfa', '#fcd34d'];
const CONFETTI_PIECES = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 37 + 9) % 96,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.5 + ((index * 5) % 6) * 0.18,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 5 + (index % 3) * 2,
  height: 8 + (index % 4) * 2,
  round: index % 3 === 0,
}));

function IconBalloon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2.8c3.7 0 6.2 2.5 6.2 5.7 0 2.8-2.4 5.2-4.2 6.6H10c-1.8-1.4-4.2-3.8-4.2-6.6 0-3.2 2.5-5.7 6.2-5.7Z"
        fill="currentColor"
      />
      <path d="M10.2 15.1 9.6 17h4.8l-.6-1.9Z" fill="currentColor" opacity="0.72" />
      <rect x="8.8" y="18.2" width="6.4" height="3.4" rx="1.2" fill="currentColor" />
    </svg>
  );
}

function IconSpark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7Z" />
      <path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z" />
    </svg>
  );
}

function IconSwap() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 8h14l-3.2-3.2" />
      <path d="M20 16H6l3.2 3.2" />
    </svg>
  );
}

function Stat({
  label,
  value,
  testId,
  tone,
}: {
  label: string;
  value: number;
  testId: string;
  tone: 'streak' | 'best' | 'wins';
}) {
  return (
    <div className={`hm-stat hm-stat-${tone}`}>
      <span className="hm-stat-label">{label}</span>
      <b className="hm-stat-value" data-testid={testId}>
        {value}
      </b>
    </div>
  );
}

function wordDescription(engine: HangmanEngine): string {
  const mask = engine.letters.map((cell) => (cell.revealed ? cell.char : '空')).join('，');
  return `暗号共 ${engine.wordLength} 个字母：${mask}`;
}

/** 猜词救援：回合制猜词，没有计时与实时循环，因此不需要平台暂停。 */
export function HangmanApp() {
  const [engine] = useState(() => new HangmanEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty);
  const [stats, setStats] = useState<HangmanStats>(loadStats);
  const statsRef = useRef(stats);
  const [, setTick] = useState(0);
  const [note, setNote] = useState(DEFAULT_NOTE);
  const [noteTone, setNoteTone] = useState<NoteTone>('neutral');
  const resultHandled = useRef(false);

  const finished = engine.finished;
  const won = engine.status === 'won';
  const attempts = engine.attempts;
  const hintsUsed = engine.hintsUsed;
  const cells = engine.letters;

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
        return;
      }

      if (outcome.kind === 'correct') {
        setNote(
          outcome.won
            ? '全部字母点亮，救援信号发出去啦！'
            : `${outcome.letter} 在暗号里，出现了 ${outcome.positions.length} 次`,
        );
        setNoteTone('good');
        if (outcome.won) finishRound(true);
        else sound.play('tick');
      } else {
        setNote(
          outcome.lost
            ? '热气球着陆了，看看暗号是什么吧'
            : `${outcome.letter} 不在暗号里，热气球下降一层，还剩 ${outcome.lives} 次机会`,
        );
        setNoteTone('bad');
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
        ? `提示点亮了 ${outcome.letter}，暗号完整啦！`
        : `提示点亮了 ${outcome.letter}，还剩 ${outcome.hintsLeft} 次提示`,
    );
    setNoteTone('hint');
    if (outcome.won) finishRound(true);
    else sound.play('powerup');
    sync();
  }, [engine, finishRound, sync]);

  const handleNewWord = useCallback(() => {
    engine.nextWord();
    resultHandled.current = false;
    setNote(DEFAULT_NOTE);
    setNoteTone('neutral');
    sound.play('flip');
    sync();
  }, [engine, sync]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (id === difficulty) return;
      if (!engine.setDifficulty(id)) return;
      setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      resultHandled.current = false;
      setNote(`已切换到「${getDifficulty(id).label}」难度，新的暗号来了`);
      setNoteTone('neutral');
      sound.play('select');
      sync();
    },
    [difficulty, engine, sync],
  );

  // 物理键盘：A–Z 猜字母；结算后按 Enter 进入下一局。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Enter') {
        if (!engine.finished) return;
        // 焦点在「再来一局」按钮上时交给按钮的原生点击，避免重复触发。
        if (target instanceof HTMLElement && target.dataset.hmNext === 'true') return;
        event.preventDefault();
        if (!event.repeat) handleNewWord();
        return;
      }

      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        if (!event.repeat && !engine.finished) handleLetter(event.key);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, handleLetter, handleNewWord]);

  return (
    <div
      className="hm-root"
      data-testid="hangman-root"
      data-status={engine.status}
      data-difficulty={difficulty}
      data-mistakes={engine.mistakes}
    >
      <div className="hm-shell">
        <header className="hm-head">
          <div className="hm-brand" aria-label="猜词救援">
            <span className="hm-brand-mark" aria-hidden="true">
              <IconBalloon />
            </span>
            <span className="hm-brand-text">
              <span className="hm-brand-name">猜词救援</span>
              <span className="hm-brand-sub">RESCUE WORD</span>
            </span>
          </div>
          <div className="hm-stats" aria-label="战绩">
            <Stat label="连胜" value={stats.streak} testId="streak" tone="streak" />
            <Stat label="最佳" value={stats.bestStreak} testId="best-streak" tone="best" />
            <Stat label="救援" value={stats.wins} testId="wins" tone="wins" />
          </div>
        </header>

        <div className="hm-controls">
          <div className="hm-diffs" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`hm-diff${difficulty === item.id ? ' is-active' : ''}`}
                aria-pressed={difficulty === item.id}
                title={`${item.blurb} · ${item.hints} 次提示 · ${item.lives} 次机会`}
                data-testid={`difficulty-${item.id}`}
                onClick={() => handleDifficulty(item.id)}
              >
                <span className="hm-diff-name">{item.label}</span>
                <span className="hm-diff-meta">
                  {item.minLength}–{item.maxLength} 字母
                </span>
              </button>
            ))}
          </div>
          <div className="hm-actions">
            <button
              type="button"
              className="hm-btn hm-btn-hint"
              disabled={!engine.canHint}
              title="点亮一个还没揭示的字母（不扣机会）"
              data-testid="hint"
              onClick={handleHint}
            >
              <IconSpark />
              <span>提示</span>
              <span className="hm-hint-count" data-testid="hints-left">
                {engine.hintsLeft}
              </span>
            </button>
            <button
              type="button"
              className="hm-btn"
              disabled={finished}
              title="换一个暗号，当前这一局不计入战绩"
              data-testid="new-word"
              onClick={handleNewWord}
            >
              <IconSwap />
              <span>换词</span>
            </button>
          </div>
        </div>

        <section
          className="hm-scene-card"
          aria-label={`救援热气球高度 ${engine.lives}/${engine.maxLives}`}
        >
          <RescueScene
            mistakes={engine.mistakes}
            lives={engine.lives}
            maxLives={engine.maxLives}
            status={engine.status}
          />
        </section>

        <section className="hm-play" aria-label="线索与暗号">
          <div className="hm-clue">
            <div className="hm-chips">
              <span className={`hm-chip hm-chip-${engine.category}`}>{engine.categoryLabel}</span>
              <span className="hm-chip hm-chip-plain">{engine.wordLength} 个字母</span>
            </div>
            <p className="hm-meaning">
              <span className="hm-meaning-label">释义</span>
              <span data-testid="meaning">{engine.meaning}</span>
            </p>
          </div>

          <div
            className="hm-word"
            role="img"
            aria-label={wordDescription(engine)}
            data-testid="word"
            key={engine.round}
            style={{ '--hm-letters': engine.wordLength } as CSSProperties}
          >
            {cells.map((cell) => {
              const classes = ['hm-cell'];
              if (cell.revealed) classes.push(cell.fromHint ? 'is-hint' : 'is-revealed');
              else classes.push('is-hidden');
              return (
                <span
                  key={`${engine.round}-${cell.index}`}
                  className={classes.join(' ')}
                  aria-hidden="true"
                >
                  <span className="hm-cell-char">{cell.revealed ? cell.char : ''}</span>
                </span>
              );
            })}
          </div>

          <div className="hm-meta">
            <div
              className={`hm-lives${engine.mistakes > 0 && !finished ? ' is-shake' : ''}`}
              key={`${engine.round}-${engine.mistakes}`}
              role="img"
              aria-label={`剩余 ${engine.lives} 次机会，共 ${engine.maxLives} 次`}
            >
              <span className="hm-lives-label">机会</span>
              <span className="hm-pips">
                {Array.from({ length: engine.maxLives }, (_, index) => (
                  <i
                    key={index}
                    className={`hm-pip${index < engine.lives ? ' is-on' : ' is-off'}`}
                  />
                ))}
              </span>
              <strong className="hm-lives-num" data-testid="lives">
                {engine.lives}
              </strong>
            </div>
            <span className="hm-count" data-testid="attempts">
              已猜 <strong>{attempts}</strong>
            </span>
          </div>

          <p className={`hm-note is-${noteTone}`} aria-live="polite" data-testid="note">
            {note}
          </p>
        </section>

        <div className="hm-keyboard" role="group" aria-label="字母键盘">
          {ALPHABET_LETTERS.map((letter) => {
            const state = engine.letterState(letter);
            return (
              <button
                key={letter}
                type="button"
                className={`hm-key is-${state}`}
                aria-label={`字母 ${letter}，${KEY_LABELS[state]}`}
                data-testid={`key-${letter}`}
                data-state={state}
                disabled={finished || state !== 'unused'}
                onClick={() => handleLetter(letter)}
              >
                {letter}
              </button>
            );
          })}
        </div>

        <p className="hm-foot">
          <kbd>A</kbd>–<kbd>Z</kbd> 猜字母 · <kbd>Enter</kbd> 下一局
        </p>
      </div>

      {finished && (
        <div
          className={`hm-overlay ${won ? 'is-win' : 'is-lose'}`}
          role="dialog"
          aria-modal="true"
          aria-label={
            won ? `救援成功，暗号是 ${engine.answer}` : `热气球着陆，暗号是 ${engine.answer}`
          }
          data-testid="result"
          data-result={engine.status}
        >
          {won && (
            <div className="hm-confetti" aria-hidden="true">
              {CONFETTI_PIECES.map((piece, index) => (
                <span
                  key={`${engine.round}-${index}`}
                  className={`hm-confetti-piece${piece.round ? ' is-round' : ''}`}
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

          <div className="hm-result">
            <span className="hm-result-badge">{won ? '救援成功' : '暗号揭晓'}</span>
            <h2 className="hm-result-title">
              {won
                ? stats.streak > 1
                  ? `连续救援 ${stats.streak} 次！`
                  : '热气球升空啦！'
                : '热气球着陆了'}
            </h2>

            <div className="hm-result-word" aria-label={`暗号 ${engine.answer}`}>
              {[...engine.answer].map((char, index) => (
                <span key={index}>{char}</span>
              ))}
            </div>
            <p className="hm-result-meaning">
              {engine.meaning} · {engine.categoryLabel}
            </p>
            <p className="hm-result-sub">
              {won
                ? `本局猜了 ${attempts} 次，用了 ${hintsUsed} 次提示`
                : `还差 ${engine.hiddenLetters.length} 个字母没猜出来，下次一定可以`}
            </p>

            <div className="hm-result-stats">
              <div>
                <span>当前连胜</span>
                <b data-testid="result-streak">{stats.streak}</b>
              </div>
              <div>
                <span>最高连胜</span>
                <b>{stats.bestStreak}</b>
              </div>
              <div>
                <span>累计救援</span>
                <b>{stats.wins}</b>
              </div>
            </div>

            <button
              type="button"
              className="hm-next"
              data-testid="next"
              data-hm-next="true"
              onClick={handleNewWord}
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
