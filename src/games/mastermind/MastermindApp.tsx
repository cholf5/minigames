import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import type { SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import { ColorBead } from './ColorBead';
import type { PauseController } from './MastermindGame';
import { PALETTE, paletteName } from './palette';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  MastermindEngine,
  evaluateRun,
  formatTime,
  getStatsFor,
  sanitizeDifficulty,
  sanitizeStats,
  type DifficultyId,
  type DifficultyStats,
  type MastermindStats,
} from './engine';

const store = storage.game('mastermind');
const DIFFICULTY_KEY = 'difficulty';
const STATS_KEY = 'stats';
const CLOCK_INTERVAL_MS = 200;
const RESULT_CUE_DELAY_MS = 110;

function nowMs(): number {
  return Date.now();
}

function loadDifficulty(): DifficultyId {
  return sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY));
}

function loadStats(): MastermindStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, {}));
}

function bestGuessesLabel(stat: Readonly<DifficultyStats>): string {
  return stat.bestGuesses !== null ? `${stat.bestGuesses} 回合` : '—';
}

function bestTimeLabel(stat: Readonly<DifficultyStats>): string {
  return stat.bestTimeMs !== null ? formatTime(stat.bestTimeMs) : '—';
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
  stats: DifficultyStats;
  newBestGuesses: boolean;
  newBestTime: boolean;
  newBestStreak: boolean;
}

export function MastermindApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new MastermindEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState<number>(() => nowMs());
  const [, setTick] = useState(0);
  const [stats, setStats] = useState<MastermindStats>(loadStats);
  const statsRef = useRef(stats);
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

  const placeColor = useCallback(
    (colorId: number) => {
      if (paused || engine.finished) return;
      if (engine.placeColor(colorId)) {
        sound.play('tick');
        sync();
      }
    },
    [paused, engine, sync],
  );

  const selectSlot = useCallback(
    (index: number) => {
      if (paused || engine.finished) return;
      if (engine.cursor === index) return;
      if (engine.selectSlot(index)) {
        sound.play('click');
        sync();
      }
    },
    [paused, engine, sync],
  );

  const moveCursor = useCallback(
    (delta: number) => {
      if (paused || engine.finished) return;
      const before = engine.cursor;
      if (engine.moveCursor(delta) && engine.cursor !== before) {
        sound.play('click');
        sync();
      }
    },
    [paused, engine, sync],
  );

  const clearSlot = useCallback(
    (index?: number) => {
      if (paused || engine.finished) return;
      if (engine.clearSlot(index)) {
        sound.play('click');
        sync();
      }
    },
    [paused, engine, sync],
  );

  const clearDraft = useCallback(() => {
    if (paused || engine.finished) return;
    if (engine.clearDraft()) {
      sound.play('clear');
      sync();
    }
  }, [paused, engine, sync]);

  const undo = useCallback(() => {
    if (paused || engine.finished) return;
    if (engine.undo()) {
      sound.play('click');
      sync();
    }
  }, [paused, engine, sync]);

  const requestHint = useCallback(() => {
    if (paused || engine.finished) return;
    const outcome = engine.useHint();
    if (outcome.kind === 'hint') {
      sound.play('powerup');
      showNote(
        'good',
        `线索：第 ${outcome.position + 1} 位是「${paletteName(outcome.color)}」`,
        2800,
      );
      sync();
    } else if (outcome.kind === 'exhausted') {
      sound.play('error');
      showNote('warn', '本局的提示已经用完', 1800);
    }
  }, [paused, engine, showNote, sync]);

  const submit = useCallback(() => {
    if (paused || engine.finished) return;
    if (!engine.complete) {
      sound.play('error');
      showNote('warn', `还有 ${engine.slots - engine.filled} 个位置没有填色`, 1600);
      return;
    }

    const now = nowMs();
    setClock(now);
    const mode = engine.difficulty;
    const outcome = engine.submit(now);
    if (outcome.kind === 'invalid') {
      sound.play('error');
      if (outcome.reason === 'incomplete') showNote('warn', '请先把当前行填满', 1600);
      sync();
      return;
    }

    sound.play('select');
    const { black, white } = outcome.record.feedback;

    if (outcome.won) {
      const evaluation = evaluateRun(getStatsFor(statsRef.current, mode), {
        won: true,
        guesses: engine.attempts,
        timeMs: outcome.elapsedMs,
      });
      const nextStats: MastermindStats = { ...statsRef.current, [mode]: evaluation.stats };
      statsRef.current = nextStats;
      setStats(nextStats);
      store.set(STATS_KEY, nextStats);
      setResult({
        status: 'won',
        secret: [...engine.secret],
        attempts: engine.attempts,
        timeMs: outcome.elapsedMs,
        hintsUsed: engine.hintsUsed,
        stats: evaluation.stats,
        newBestGuesses: evaluation.newBestGuesses,
        newBestTime: evaluation.newBestTime,
        newBestStreak: evaluation.newBestStreak,
      });
      scheduleCue('win', RESULT_CUE_DELAY_MS);
    } else if (outcome.lost) {
      const evaluation = evaluateRun(getStatsFor(statsRef.current, mode), {
        won: false,
        guesses: engine.attempts,
        timeMs: outcome.elapsedMs,
      });
      const nextStats: MastermindStats = { ...statsRef.current, [mode]: evaluation.stats };
      statsRef.current = nextStats;
      setStats(nextStats);
      store.set(STATS_KEY, nextStats);
      setResult({
        status: 'lost',
        secret: [...engine.secret],
        attempts: engine.attempts,
        timeMs: outcome.elapsedMs,
        hintsUsed: engine.hintsUsed,
        stats: evaluation.stats,
        newBestGuesses: false,
        newBestTime: false,
        newBestStreak: false,
      });
      scheduleCue('lose', RESULT_CUE_DELAY_MS);
    } else {
      scheduleCue(black > 0 ? 'score' : white > 0 ? 'bounce' : 'error', RESULT_CUE_DELAY_MS);
      if (black > 0 && white > 0) {
        showNote(
          'good',
          `黑针 ${black} · 白针 ${white}：${black} 位定位正确，${white} 枚颜色对、位置错`,
          2400,
        );
      } else if (black > 0) {
        showNote('good', `黑针 ${black}：${black} 位颜色与位置都正确`, 2000);
      } else if (white > 0) {
        showNote('info', `白针 ${white}：${white} 枚颜色正确但位置不对`, 2000);
      } else {
        showNote('warn', '黑针 0 · 白针 0：没有任何色珠匹配，换些颜色试试', 2000);
      }
    }
    sync();
  }, [paused, engine, showNote, scheduleCue, sync]);

  const restart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    setNote(null);
    setResult(null);
    engine.reset();
    sync();
  }, [paused, engine, clearTimers, sync]);

  const changeDifficulty = useCallback(
    (next: DifficultyId) => {
      if (paused || next === difficulty) return;
      sound.play('click');
      clearTimers();
      setNote(null);
      setResult(null);
      engine.setDifficulty(next);
      store.set(DIFFICULTY_KEY, next);
      setDifficulty(next);
      sync();
    },
    [paused, difficulty, engine, clearTimers, sync],
  );

  // 物理键盘：数字选色、方向键移动、Backspace 清除、Enter 提交、Z 撤销、H 提示、R/N 新局。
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

      if (engine.finished) {
        if (
          event.key === 'Enter' ||
          event.key === 'r' ||
          event.key === 'R' ||
          event.key === 'n' ||
          event.key === 'N'
        ) {
          event.preventDefault();
          restart();
        }
        return;
      }

      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        placeColor(Number(event.key) - 1);
        return;
      }
      switch (event.key) {
        case 'ArrowLeft':
          event.preventDefault();
          moveCursor(-1);
          return;
        case 'ArrowRight':
          event.preventDefault();
          moveCursor(1);
          return;
        case 'Backspace': {
          event.preventDefault();
          if (engine.draft[engine.cursor] !== null) {
            clearSlot(engine.cursor);
          } else if (engine.cursor > 0) {
            const previous = engine.cursor - 1;
            if (engine.draft[previous] !== null) clearSlot(previous);
            else moveCursor(-1);
          }
          return;
        }
        case 'Escape':
        case 'Delete':
          event.preventDefault();
          clearDraft();
          return;
        case 'Enter':
          event.preventDefault();
          submit();
          return;
        case 'z':
        case 'Z':
          event.preventDefault();
          undo();
          return;
        case 'h':
        case 'H':
          event.preventDefault();
          requestHint();
          return;
        case 'r':
        case 'R':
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
  }, [
    paused,
    engine,
    placeColor,
    moveCursor,
    clearSlot,
    clearDraft,
    undo,
    submit,
    requestHint,
    restart,
  ]);

  const elapsedMs = engine.elapsed(clock);
  const stat = getStatsFor(stats, difficulty);
  const draft = engine.draft;
  const slots = engine.slots;
  const palette = PALETTE.slice(0, engine.colors);
  const history = engine.history;
  const statusText = engine.finished
    ? engine.status === 'won'
      ? '已破译'
      : '密码重置'
    : paused
      ? '已暂停'
      : '破译中';
  const statusTone = engine.finished
    ? engine.status === 'won'
      ? 'won'
      : 'lost'
    : paused
      ? 'paused'
      : 'live';
  const clues: { position: number; color: number }[] = [];
  for (let index = 0; index < slots; index += 1) {
    const revealed = engine.revealedColor(index);
    if (revealed !== null) clues.push({ position: index, color: revealed });
  }

  return (
    <div
      className="mm-root"
      data-testid="mastermind-root"
      data-paused={paused ? 'true' : 'false'}
      data-status={engine.status}
      data-difficulty={difficulty}
    >
      <div className="mm-shell">
        <header className="mm-header">
          <div className="mm-brand">
            <span className="mm-emblem" aria-hidden="true">
              <svg viewBox="0 0 48 48">
                <path
                  d="M15 21v-5.2a9 9 0 0 1 18 0V21"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <rect
                  x="8.5"
                  y="21"
                  width="31"
                  height="20.5"
                  rx="6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <circle cx="16.6" cy="28.6" r="3" fill="#ff5f6d" />
                <circle cx="24" cy="28.6" r="3" fill="#ffb02e" />
                <circle cx="31.4" cy="28.6" r="3" fill="#33bdf0" />
                <circle cx="20.3" cy="35.4" r="2.4" fill="#2fd08a" />
                <circle cx="27.7" cy="35.4" r="2.4" fill="#a65ef0" />
              </svg>
            </span>
            <div className="mm-brand-copy">
              <span className="mm-eyebrow">CIPHER VAULT · CODE BREAKER</span>
              <h1 className="mm-title">密码破译</h1>
            </div>
          </div>
          <button
            type="button"
            className="mm-ghost-btn"
            onClick={restart}
            data-testid="restart"
            aria-label="开启新局"
            title="新局（R）"
          >
            <span aria-hidden="true">↻</span>
            <span className="mm-ghost-btn-text">新局</span>
          </button>
        </header>

        <section className="mm-status" aria-label="对局状态">
          <div className="mm-stat">
            <span className="mm-stat-label">用时</span>
            <strong className="mm-stat-value" data-testid="stat-time">
              {formatTime(elapsedMs)}
            </strong>
          </div>
          <div className="mm-stat">
            <span className="mm-stat-label">回合</span>
            <strong className="mm-stat-value" data-testid="stat-guesses">
              {engine.attempts}
              <span className="mm-stat-unit">/{engine.maxGuesses}</span>
            </strong>
          </div>
          <div className="mm-stat">
            <span className="mm-stat-label">提示</span>
            <strong className="mm-stat-value" data-testid="stat-hints">
              {engine.hintsLeft}
              <span className="mm-stat-unit">/{engine.hintsTotal}</span>
            </strong>
          </div>
          <div className={`mm-stat mm-stat--status is-${statusTone}`}>
            <span className="mm-stat-label">状态</span>
            <strong className="mm-stat-value" data-testid="stat-status">
              {statusText}
            </strong>
          </div>
        </section>

        <div className="mm-toolbar">
          <div className="mm-diff" role="group" aria-label="难度">
            {DIFFICULTIES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={difficulty === item.id}
                data-testid={`difficulty-${item.id}`}
                onClick={() => changeDifficulty(item.id)}
                disabled={paused}
                className="mm-diff-btn"
              >
                <span className="mm-diff-label">{item.label}</span>
                <span className="mm-diff-meta">{item.blurb}</span>
              </button>
            ))}
          </div>
          <div className="mm-best" data-testid="best-line">
            <span className="mm-best-label">本档战绩</span>
            <span className="mm-best-item">
              胜 <strong>{stat.wins}</strong>
            </span>
            <span className="mm-best-item">
              负 <strong>{stat.losses}</strong>
            </span>
            <span className="mm-best-sep" aria-hidden="true">
              ·
            </span>
            <span className="mm-best-item">
              最少 <strong>{bestGuessesLabel(stat)}</strong>
            </span>
            <span className="mm-best-item">
              最快 <strong>{bestTimeLabel(stat)}</strong>
            </span>
            <span className="mm-best-sep" aria-hidden="true">
              ·
            </span>
            <span className="mm-best-item">
              连胜 <strong>{stat.currentStreak}</strong>/<strong>{stat.bestStreak}</strong>
            </span>
          </div>
        </div>

        <div className="mm-main">
          <section className="mm-console" aria-label="破译台">
            <div className="mm-section-head">
              <h2>破译台</h2>
              <span className="mm-round-no">
                第 {Math.min(engine.attempts + 1, engine.maxGuesses)} / {engine.maxGuesses} 次
              </span>
            </div>

            <div
              className="mm-guess-row"
              data-testid="current-guess"
              role="group"
              aria-label={`当前猜测：${draft.map((value) => (value === null ? '空' : paletteName(value))).join('、')}`}
            >
              {Array.from({ length: slots }, (_, index) => {
                const value = draft[index] ?? null;
                const selected = engine.cursor === index;
                const clue = engine.revealedColor(index);
                const label = `第 ${index + 1} 位：${value === null ? '空' : paletteName(value)}${
                  clue !== null ? `（线索：${paletteName(clue)}）` : ''
                }${selected ? '，已选中' : ''}`;
                return (
                  <button
                    key={index}
                    type="button"
                    className={`mm-slot${value !== null ? ' is-filled' : ''}${selected ? ' is-selected' : ''}`}
                    data-testid={`slot-${index}`}
                    data-filled={value !== null ? 'true' : 'false'}
                    data-selected={selected ? 'true' : 'false'}
                    data-color={value !== null ? String(value) : ''}
                    onClick={() => selectSlot(index)}
                    disabled={paused || engine.finished}
                    aria-label={label}
                    aria-pressed={selected}
                  >
                    {value !== null ? (
                      <ColorBead colorId={value} size="slot" />
                    ) : (
                      <span className="mm-slot-empty" aria-hidden="true" />
                    )}
                    {clue !== null && <span className="mm-slot-clue" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <p className="mm-guess-hint">
              1–{engine.colors} 选色 · ←/→ 移动 · Backspace 清除此位 · Enter 提交
            </p>

            <div className="mm-note-slot" aria-live="polite">
              {note ? (
                <div
                  key={note.id}
                  className={`mm-note is-${note.tone}`}
                  data-testid="note"
                  data-tone={note.tone}
                >
                  {note.text}
                </div>
              ) : (
                <div className="mm-note is-placeholder">
                  选 {engine.slots} 枚色珠排成一行，提交后查看黑针 / 白针
                </div>
              )}
            </div>

            {clues.length > 0 && (
              <div className="mm-clues" data-testid="clues" aria-label="提示线索">
                <span className="mm-clues-label">线索</span>
                <div className="mm-clue-list">
                  {clues.map((clue) => (
                    <span
                      key={clue.position}
                      className="mm-clue-chip"
                      data-testid={`clue-${clue.position}`}
                    >
                      <ColorBead colorId={clue.color} size="xs" />
                      <span>第 {clue.position + 1} 位</span>
                      <em>{paletteName(clue.color)}</em>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="mm-actions">
              <button
                type="button"
                className="mm-btn mm-btn--primary"
                onClick={submit}
                data-testid="submit"
                disabled={paused || engine.finished}
              >
                提交破译
              </button>
              <button
                type="button"
                className="mm-btn"
                onClick={undo}
                data-testid="undo"
                disabled={paused || engine.finished || !engine.canUndo}
              >
                撤销
              </button>
              <button
                type="button"
                className="mm-btn"
                onClick={clearDraft}
                data-testid="clear"
                disabled={paused || engine.finished || engine.filled === 0}
              >
                清空
              </button>
              <button
                type="button"
                className="mm-btn mm-btn--hint"
                onClick={requestHint}
                data-testid="hint"
                disabled={paused || engine.finished || engine.hintsLeft === 0}
              >
                提示
                <span className="mm-btn-count">{engine.hintsLeft}</span>
              </button>
            </div>

            <div className="mm-palette-wrap">
              <div className="mm-palette-head">
                <span>色板</span>
                <span className="mm-palette-hint">点色块填入第 {engine.cursor + 1} 位</span>
              </div>
              <div
                className="mm-palette"
                role="group"
                aria-label="色板"
                data-testid="palette"
                data-count={palette.length}
              >
                {palette.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    className="mm-color-btn"
                    data-testid={`color-${color.id}`}
                    onClick={() => placeColor(color.id)}
                    disabled={paused || engine.finished}
                    aria-label={`${color.name}色，快捷键 ${color.id + 1}`}
                  >
                    <ColorBead colorId={color.id} size="lg" />
                    <span className="mm-color-name">{color.name}</span>
                    <span className="mm-color-key" aria-hidden="true">
                      {color.id + 1}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          <aside className="mm-history-panel" aria-label="破译记录">
            <div className="mm-history-head">
              <h2>破译记录</h2>
              <span className="mm-history-count">
                {engine.attempts} / {engine.maxGuesses}
              </span>
            </div>
            <div className="mm-legend">
              <span className="mm-peg mm-peg--black" aria-hidden="true" /> 黑针：颜色与位置都对
              <span className="mm-legend-sep" aria-hidden="true">
                ·
              </span>
              <span className="mm-peg mm-peg--white" aria-hidden="true" /> 白针：颜色对、位置错
            </div>

            {history.length === 0 ? (
              <div className="mm-empty" data-testid="history-empty">
                <span className="mm-empty-mark" aria-hidden="true">
                  ⌘
                </span>
                <p>还没有破译记录</p>
                <span>在破译台排好 {engine.slots} 枚色珠并提交，反馈会出现在这里</span>
              </div>
            ) : (
              <ol className="mm-history" data-testid="history">
                {[...history].reverse().map((record) => {
                  const { black, white } = record.feedback;
                  const guessText = record.guess.map((color) => paletteName(color)).join('、');
                  return (
                    <li
                      key={record.index}
                      className="mm-history-row"
                      data-testid="history-row"
                      data-index={record.index}
                      aria-label={`第 ${record.index} 次猜测：${guessText}；黑针 ${black} 个，白针 ${white} 个`}
                    >
                      <span className="mm-row-index" aria-hidden="true">
                        #{String(record.index).padStart(2, '0')}
                      </span>
                      <span className="mm-row-beads" aria-hidden="true">
                        {record.guess.map((color, index) => (
                          <ColorBead key={index} colorId={color} size="sm" />
                        ))}
                      </span>
                      <span className="mm-row-feedback" aria-hidden="true">
                        <span className="mm-pegs">
                          {Array.from({ length: slots }, (_, index) => {
                            const kind =
                              index < black ? 'black' : index < black + white ? 'white' : 'empty';
                            return <span key={index} className={`mm-peg mm-peg--${kind}`} />;
                          })}
                        </span>
                        <span className="mm-row-counts">
                          <span className="mm-count mm-count--black" data-testid="row-black">
                            {black}
                          </span>
                          <span className="mm-count mm-count--white" data-testid="row-white">
                            {white}
                          </span>
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="mm-history-foot">
              秘密密码由 {engine.slots}{' '}
              枚色珠组成，颜色可以重复；反馈只给黑白针数量，不指明具体哪一位。
            </div>
          </aside>
        </div>
      </div>

      {paused && !result && (
        <div className="mm-pause-overlay" data-testid="pause-overlay" role="status">
          <div className="mm-pause-card">
            <span className="mm-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <strong>破译已暂停</strong>
            <span>计时冻结 · 输入锁定</span>
          </div>
        </div>
      )}

      {result && (
        <div
          className="mm-result-overlay"
          data-testid="result-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="对局结算"
        >
          <div className={`mm-result-card ${result.status === 'won' ? 'is-won' : 'is-lost'}`}>
            <span className="mm-result-stamp" aria-hidden="true">
              {result.status === 'won' ? '破译' : '重置'}
            </span>
            <p className="mm-result-kicker">
              {result.status === 'won' ? 'ACCESS GRANTED' : 'ACCESS DENIED'}
            </p>
            <h2 className="mm-result-title" data-testid="result-status">
              {result.status === 'won' ? '密码破译成功' : '回合用尽'}
            </h2>
            <p className="mm-result-sub">
              {result.status === 'won'
                ? '全部色珠归位，保险库已解锁。'
                : '秘密密码已经重置，看清答案再来一局。'}
            </p>

            <div
              className="mm-secret"
              data-testid="result-secret"
              aria-label={`秘密密码：${result.secret.map((color) => paletteName(color)).join('、')}`}
            >
              <span className="mm-secret-label">秘密密码</span>
              <div className="mm-secret-beads">
                {result.secret.map((color, index) => (
                  <ColorBead key={index} colorId={color} size="result" />
                ))}
              </div>
            </div>

            <div className="mm-result-stats">
              <div>
                <span>回合</span>
                <strong data-testid="result-attempts">{result.attempts} 次</strong>
              </div>
              <div>
                <span>用时</span>
                <strong data-testid="result-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong>{result.hintsUsed} 次</strong>
              </div>
            </div>

            <div className="mm-result-best" data-testid="result-best">
              <span>本档最佳</span>
              <strong>
                {result.stats.bestGuesses !== null ? `${result.stats.bestGuesses} 回合` : '—'} ·{' '}
                {result.stats.bestTimeMs !== null ? formatTime(result.stats.bestTimeMs) : '—'} ·
                最高连胜 {result.stats.bestStreak}
              </strong>
            </div>

            {(result.newBestGuesses || result.newBestTime || result.newBestStreak) && (
              <div className="mm-result-records" data-testid="new-record">
                <span>★ 新纪录</span>
                {result.newBestGuesses && <em>最少回合</em>}
                {result.newBestTime && <em>最短用时</em>}
                {result.newBestStreak && <em>最高连胜</em>}
              </div>
            )}

            <button
              type="button"
              className="mm-btn mm-btn--primary mm-result-btn"
              onClick={restart}
              data-testid="again"
              autoFocus
            >
              再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
