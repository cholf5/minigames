import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './WordSearchGame';
import {
  DEFAULT_HINT_LIMIT,
  DIFFICULTIES,
  THEME_OPTIONS,
  WordSearchEngine,
  describeLine,
  evaluateBest,
  formatTime,
  generateBoard,
  getThemeLabel,
  isThemeId,
  sanitizeBestTimes,
  sanitizePreferences,
  type BestTimes,
  type Board,
  type DifficultyId,
  type Preferences,
  type ThemeId,
} from './engine';

const store = storage.game('word-search');
const PREFERENCES_KEY = 'preferences';
const BEST_KEY = 'best';
const MISS_FLASH_MS = 520;
const HINT_FLASH_MS = 3200;
const TOAST_MS = 2200;
const MAX_BOARD_PX = 620;
const TONE_COUNT = 6;

function loadPreferences(): Preferences {
  return sanitizePreferences(store.get<unknown>(PREFERENCES_KEY, null));
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

function nowMs(): number {
  return Date.now();
}

interface ResultState {
  timeMs: number;
  bestMs: number;
  newBest: boolean;
  hintsUsed: number;
  difficulty: DifficultyId;
  theme: ThemeId;
}

interface ToastState {
  text: string;
  kind: 'ok' | 'bad' | 'info';
}

interface HintState {
  cell: number;
  word: string;
  direction: string;
}

interface CachedBoard {
  key: string;
  board: Board;
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="ws-stat">
      <span className="ws-stat-label">{label}</span>
      <strong className="ws-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

export function WordSearchApp({ controller }: { controller: PauseController }) {
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences);
  const { difficulty, theme } = preferences;
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const bestRef = useRef(bestTimes);
  const [round, setRound] = useState(0);
  const [engine, setEngine] = useState<WordSearchEngine | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(nowMs);
  const [, bump] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [cursorCell, setCursorCell] = useState<number | null>(null);
  const [missPath, setMissPath] = useState<number[]>([]);
  const [hint, setHint] = useState<HintState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [boardPx, setBoardPx] = useState(0);

  const engineRef = useRef<WordSearchEngine | null>(null);
  const boardCacheRef = useRef<CachedBoard | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<number | null>(null);
  const cursorRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const missTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const clearMissTimer = useCallback(() => {
    if (missTimerRef.current !== null) {
      window.clearTimeout(missTimerRef.current);
      missTimerRef.current = null;
    }
  }, []);

  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (text: string, kind: ToastState['kind']) => {
      setToast({ text, kind });
      clearToastTimer();
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, TOAST_MS);
    },
    [clearToastTimer],
  );

  const clearSelection = useCallback(() => {
    anchorRef.current = null;
    cursorRef.current = null;
    draggingRef.current = false;
    setAnchor(null);
    setCursorCell(null);
  }, []);

  const installEngine = useCallback(
    (board: Board, nextDifficulty: DifficultyId, nextTheme: ThemeId) => {
      const now = nowMs();
      const next = new WordSearchEngine({
        board,
        difficulty: nextDifficulty,
        theme: nextTheme,
        hintLimit: DEFAULT_HINT_LIMIT,
      });
      if (controller.isPaused()) next.pause(now);
      engineRef.current = next;
      setEngine(next);
      setPaused(controller.isPaused());
      setClock(now);
      setResult(null);
      setGenError(null);
      setMissPath([]);
      setHint(null);
      setToast(null);
      clearSelection();
      clearMissTimer();
      clearHintTimer();
      clearToastTimer();
      bump((value) => value + 1);
    },
    [clearHintTimer, clearMissTimer, clearSelection, clearToastTimer, controller],
  );

  // 难度、主题或「换一局」变化时布置一张新的藏宝图。
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      try {
        const board = generateBoard({ difficulty, theme });
        boardCacheRef.current = { key: `${difficulty}:${theme}`, board };
        installEngine(board, difficulty, theme);
      } catch {
        if (cancelled) return;
        engineRef.current = null;
        setEngine(null);
        setGenError('藏宝图生成失败，请换一局重试');
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [difficulty, theme, round, installEngine]);

  // 平台暂停：冻结计时、锁定输入并清掉未完成的选择。
  useEffect(() => {
    const apply = (next: boolean) => {
      const now = nowMs();
      const target = engineRef.current;
      setPaused(next);
      setClock(now);
      clearSelection();
      if (next) target?.pause(now);
      else target?.resume(now);
      bump((value) => value + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [clearSelection, controller]);

  // 只在计时运行时刷新 HUD。
  const running =
    engine !== null && engine.status === 'playing' && engine.startedAt !== null && !paused;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  // 自适应网格：取可用区域的最小边，保证任何窗口都不溢出。
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const next = Math.floor(Math.min(rect.width, rect.height, MAX_BOARD_PX));
      setBoardPx((previous) => (previous === next ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [engine]);

  // 卸载时清理所有计时器。
  useEffect(
    () => () => {
      clearMissTimer();
      clearHintTimer();
      clearToastTimer();
    },
    [clearHintTimer, clearMissTimer, clearToastTimer],
  );

  const flashMiss = useCallback(
    (cells: number[]) => {
      setMissPath(cells);
      clearMissTimer();
      missTimerRef.current = window.setTimeout(() => {
        missTimerRef.current = null;
        setMissPath([]);
      }, MISS_FLASH_MS);
    },
    [clearMissTimer],
  );

  const cellFromPoint = useCallback((clientX: number, clientY: number): number | null => {
    const el = boardRef.current;
    const target = engineRef.current;
    if (!el || !target) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;
    const size = target.board.size;
    const col = Math.min(size - 1, Math.floor(x / (rect.width / size)));
    const row = Math.min(size - 1, Math.floor(y / (rect.height / size)));
    return row * size + col;
  }, []);

  const commitSelection = useCallback(
    (start: number, end: number) => {
      const target = engineRef.current;
      if (!target) return;
      const now = nowMs();
      const outcome = target.select(start, end, now);
      setClock(now);
      clearSelection();
      const won = target.status === 'won';

      if (outcome.outcome === 'found') {
        sound.play(won ? 'win' : 'match');
        showToast(`找到 ${outcome.word?.toUpperCase() ?? ''}`, 'ok');
        if (hint && hint.word === outcome.word) {
          clearHintTimer();
          setHint(null);
        }
      } else if (outcome.outcome === 'duplicate') {
        sound.play('tick');
        showToast(`${outcome.word?.toUpperCase() ?? '这个词'} 已经找到过了`, 'info');
      } else if (outcome.outcome === 'miss') {
        sound.play('error');
        flashMiss(outcome.cells);
      } else if (outcome.outcome === 'invalid' && outcome.cells.length > 1) {
        sound.play('error');
        flashMiss(outcome.cells);
      }

      if (won) {
        const timeMs = target.elapsed(now);
        const evaluation = evaluateBest(bestRef.current, target.difficulty.id, timeMs);
        bestRef.current = evaluation.best;
        setBestTimes(evaluation.best);
        store.set(BEST_KEY, evaluation.best);
        setResult({
          timeMs,
          bestMs: evaluation.bestMs,
          newBest: evaluation.newBest,
          hintsUsed: target.hintsUsed,
          difficulty: target.difficulty.id,
          theme: target.theme,
        });
      }
      bump((value) => value + 1);
    },
    [clearHintTimer, clearSelection, flashMiss, hint, showToast],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const target = engineRef.current;
      if (!target || paused || target.status !== 'playing') return;
      event.preventDefault();
      const cell = cellFromPoint(event.clientX, event.clientY);
      if (cell === null) return;

      const start = anchorRef.current;
      if (start !== null) {
        if (start === cell) {
          clearSelection();
          return;
        }
        if (describeLine(target.board, start, cell)) {
          commitSelection(start, cell);
        } else {
          sound.play('error');
          clearSelection();
        }
        return;
      }

      boardRef.current?.setPointerCapture(event.pointerId);
      anchorRef.current = cell;
      cursorRef.current = cell;
      draggingRef.current = true;
      setAnchor(cell);
      setCursorCell(cell);
      sound.play('tick');
    },
    [cellFromPoint, clearSelection, commitSelection, paused],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || anchorRef.current === null) return;
      const cell = cellFromPoint(event.clientX, event.clientY);
      if (cell === null || cell === cursorRef.current) return;
      cursorRef.current = cell;
      setCursorCell(cell);
    },
    [cellFromPoint],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const start = anchorRef.current;
      if (start === null) return;
      const cell = cellFromPoint(event.clientX, event.clientY) ?? cursorRef.current;
      if (cell === null) {
        clearSelection();
        return;
      }
      if (cell === start) {
        // 保留首字母，进入「先点起点再点终点」模式。
        cursorRef.current = start;
        setCursorCell(start);
        return;
      }
      const target = engineRef.current;
      if (target && describeLine(target.board, start, cell)) {
        commitSelection(start, cell);
      } else {
        sound.play('error');
        clearSelection();
      }
    },
    [cellFromPoint, clearSelection, commitSelection],
  );

  const handlePointerCancel = useCallback(() => {
    draggingRef.current = false;
    clearSelection();
  }, [clearSelection]);

  const handleHint = useCallback(() => {
    const target = engineRef.current;
    if (!target || paused || target.status !== 'playing') return;
    const nextHint = target.hint();
    if (!nextHint) {
      sound.play('error');
      showToast('提示次数已用完，靠眼力继续吧', 'info');
      return;
    }
    sound.play('tick');
    setHint({ cell: nextHint.cell, word: nextHint.word, direction: nextHint.directionLabel });
    clearHintTimer();
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHint(null);
    }, HINT_FLASH_MS);
    showToast(
      `提示：${nextHint.word.toUpperCase()} 从闪烁格开始 ${nextHint.directionLabel}`,
      'info',
    );
    bump((value) => value + 1);
  }, [clearHintTimer, paused, showToast]);

  const handleNewBoard = useCallback(() => {
    if (paused) return;
    sound.play('select');
    setRound((value) => value + 1);
  }, [paused]);

  const handleRestart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    const cached = boardCacheRef.current;
    if (cached && cached.key === `${difficulty}:${theme}`) {
      installEngine(cached.board, difficulty, theme);
    } else {
      setRound((value) => value + 1);
    }
  }, [difficulty, installEngine, paused, theme]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      sound.play('click');
      const next: Preferences = { ...preferences, difficulty: id };
      setPreferences(next);
      store.set(PREFERENCES_KEY, next);
    },
    [difficulty, paused, preferences],
  );

  const handleTheme = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      if (paused) return;
      const value = event.target.value;
      if (!isThemeId(value) || value === theme) return;
      sound.play('select');
      const next: Preferences = { ...preferences, theme: value };
      setPreferences(next);
      store.set(PREFERENCES_KEY, next);
    },
    [paused, preferences, theme],
  );

  // 键盘快捷键：H 提示、R 重开、N 换一局、Esc 取消选择。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.key === 'Escape') {
        clearSelection();
      } else if (key === 'h') {
        event.preventDefault();
        handleHint();
      } else if (key === 'r') {
        event.preventDefault();
        handleRestart();
      } else if (key === 'n') {
        event.preventDefault();
        handleNewBoard();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearSelection, handleHint, handleNewBoard, handleRestart]);

  const size = engine?.board.size ?? 8;
  const total = engine?.words.length ?? 0;
  const foundCount = engine?.foundCount ?? 0;
  const elapsed = engine ? engine.elapsed(clock) : 0;
  const bestMs = bestTimes[difficulty];
  const hintsLeft = engine?.hintsLeft ?? DEFAULT_HINT_LIMIT;
  const progress = total > 0 ? Math.round((foundCount / total) * 100) : 0;
  const cellFont = boardPx > 0 ? Math.max(10, Math.floor((boardPx / size) * 0.46)) : 16;

  const selection =
    engine && anchor !== null ? describeLine(engine.board, anchor, cursorCell ?? anchor) : null;
  const selectionCells = new Set(selection?.cells ?? []);
  const missCells = new Set(missPath);
  const foundTones = new Map<number, string>();
  if (engine) {
    engine.foundWords.forEach((entry, wordIndex) => {
      const tone = `tone-${wordIndex % TONE_COUNT}`;
      for (const cell of entry.cells) foundTones.set(cell, tone);
    });
  }
  const canInteract = engine !== null && !paused && engine.status === 'playing';
  const boardStyle: CSSProperties = {
    width: boardPx > 0 ? `${boardPx}px` : '100%',
    height: boardPx > 0 ? `${boardPx}px` : undefined,
    fontSize: `${cellFont}px`,
    gridTemplateColumns: `repeat(${size}, 1fr)`,
    gridTemplateRows: `repeat(${size}, 1fr)`,
  };

  return (
    <div className="ws-root" data-paused={paused ? 'true' : undefined}>
      <header className="ws-hud">
        <div className="ws-hud-row">
          <div className="ws-brand">
            <span className="ws-brand-mark" aria-hidden="true">
              ✦
            </span>
            <div>
              <h1>词语寻宝</h1>
              <p>WORD TREASURE</p>
            </div>
          </div>
          <div className="ws-stats">
            <Stat label="用时" value={formatTime(elapsed)} testId="ws-time" />
            <Stat label="进度" value={`${foundCount}/${total}`} testId="ws-progress" />
            <Stat label="最佳" value={bestMs !== undefined ? formatTime(bestMs) : '--:--'} />
          </div>
        </div>

        <div className="ws-progressbar" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>

        <div className="ws-controls">
          <div className="ws-seg" role="group" aria-label="难度">
            {DIFFICULTIES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`ws-seg-button ${entry.id === difficulty ? 'is-active' : ''}`}
                data-difficulty={entry.id}
                aria-pressed={entry.id === difficulty}
                disabled={paused}
                onClick={() => handleDifficulty(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <label className="ws-theme">
            <span>主题</span>
            <select value={theme} data-theme-select disabled={paused} onChange={handleTheme}>
              {THEME_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="ws-actions">
            <button
              type="button"
              className="ws-button"
              data-action="hint"
              disabled={!canInteract || hintsLeft <= 0}
              onClick={handleHint}
            >
              提示 <span className="ws-button-count">{hintsLeft}</span>
            </button>
            <button
              type="button"
              className="ws-button"
              data-action="restart"
              disabled={paused}
              onClick={handleRestart}
            >
              重开
            </button>
            <button
              type="button"
              className="ws-button ws-button--accent"
              data-action="new"
              disabled={paused}
              onClick={handleNewBoard}
            >
              换一局
            </button>
          </div>
        </div>
      </header>

      <div className="ws-stage">
        <div className="ws-board-wrap" ref={wrapRef}>
          {engine ? (
            <div
              ref={boardRef}
              className="ws-board"
              style={boardStyle}
              role="grid"
              aria-label={`${size} 乘 ${size} 字母网格`}
              data-size={size}
              data-testid="ws-board"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
            >
              {engine.board.letters.map((letter, index) => {
                const classes = ['ws-cell'];
                const tone = foundTones.get(index);
                if (tone) classes.push('is-found', tone);
                if (selectionCells.has(index)) classes.push('is-path');
                if (anchor === index) classes.push('is-anchor');
                if (missCells.has(index)) classes.push('is-miss');
                if (hint?.cell === index) classes.push('is-hint');
                return (
                  <div
                    key={index}
                    className={classes.join(' ')}
                    data-index={index}
                    data-letter={letter}
                    aria-hidden="true"
                  >
                    {letter}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="ws-loading">
              <span className="ws-loading-mark" aria-hidden="true">
                ✦
              </span>
              <p>{genError ?? '正在摊开藏宝图…'}</p>
              {genError && (
                <button type="button" className="ws-button" onClick={handleNewBoard}>
                  重试
                </button>
              )}
            </div>
          )}

          {toast && (
            <div className={`ws-toast ws-toast--${toast.kind}`} role="status" aria-live="polite">
              {toast.text}
            </div>
          )}

          {paused && !result && (
            <div className="ws-overlay ws-pause">
              <div className="ws-pause-card">
                <span className="ws-pause-mark" aria-hidden="true">
                  ⏸
                </span>
                <p>已暂停</p>
                <span>计时与选择都已冻结，继续游戏即可回到藏宝图。</span>
              </div>
            </div>
          )}

          {result && (
            <div
              className="ws-overlay"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ws-result-title"
            >
              <div className="ws-result">
                <div className="ws-confetti" aria-hidden="true">
                  {Array.from({ length: 14 }, (_, index) => (
                    <i
                      key={index}
                      style={{
                        left: `${5 + index * 6.8}%`,
                        animationDelay: `${(index % 7) * 0.09}s`,
                        transform: `rotate(${(index * 53) % 360}deg)`,
                      }}
                    />
                  ))}
                </div>
                <p className="ws-result-kicker">
                  {getThemeLabel(result.theme)} ·{' '}
                  {DIFFICULTIES.find((entry) => entry.id === result.difficulty)?.label ?? ''}
                </p>
                <h2 id="ws-result-title">藏宝图完成！</h2>
                <div className="ws-result-times">
                  <div>
                    <span>用时</span>
                    <strong>{formatTime(result.timeMs)}</strong>
                  </div>
                  <div>
                    <span>{result.newBest ? '新纪录' : '最佳'}</span>
                    <strong>{formatTime(result.bestMs)}</strong>
                  </div>
                  <div>
                    <span>提示</span>
                    <strong>
                      {result.hintsUsed}/{DEFAULT_HINT_LIMIT}
                    </strong>
                  </div>
                </div>
                {result.newBest && <p className="ws-result-badge">✦ 新纪录！ ✦</p>}
                <div className="ws-result-actions">
                  <button
                    type="button"
                    className="ws-button ws-button--accent"
                    onClick={handleNewBoard}
                  >
                    下一局
                  </button>
                  <button type="button" className="ws-button" onClick={handleRestart}>
                    重开本局
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="ws-words" aria-label="待寻找的单词">
          <div className="ws-words-head">
            <span>寻宝清单</span>
            <span className="ws-words-count">
              {foundCount}/{total}
            </span>
          </div>
          <ul className="ws-word-grid" data-testid="ws-words">
            {engine?.board.words.map((word) => {
              const found = engine.isFound(word);
              const hinted = hint?.word === word;
              return (
                <li
                  key={word}
                  data-word={word}
                  data-found={found ? 'true' : 'false'}
                  className={`ws-word ${found ? 'is-found' : ''} ${hinted ? 'is-hinted' : ''}`}
                >
                  <span className="ws-word-text">{word.toUpperCase()}</span>
                  <span className="ws-word-mark" aria-hidden="true">
                    {found ? '✓' : hinted ? hint?.direction : ''}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="ws-tip">拖动或两段点击选择：横、竖、斜线均可，反向也算。</p>
        </aside>
      </div>
    </div>
  );
}
