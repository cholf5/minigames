import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './HexMinesGame';
import {
  DIFFICULTIES,
  cellCount,
  chordCell,
  createBoard,
  elapsedMs,
  formatDuration,
  hexBoardLayout,
  pauseClock,
  recordBestTime,
  resumeClock,
  revealCell,
  sanitizeBestTimes,
  sanitizeDifficulty,
  toggleFlag,
  type BestTimes,
  type DifficultyId,
  type HexCell,
  type HexMinesState,
} from './engine';

const store = storage.game('hex-mines');
const DIFFICULTY_KEY = 'difficulty';
const BEST_KEY = 'best';
const LONG_PRESS_MS = 430;

function loadDifficulty(): DifficultyId {
  return sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, 'small'));
}

function loadBestTimes(): BestTimes {
  return sanitizeBestTimes(store.get<unknown>(BEST_KEY, {}));
}

const NUMBER_CLASS = ['hm-n0', 'hm-n1', 'hm-n2', 'hm-n3', 'hm-n4', 'hm-n5', 'hm-n6'] as const;

const CONFETTI = Array.from({ length: 18 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: (index % 6) * 0.09,
  duration: 1.4 + (index % 5) * 0.14,
  rotate: (index * 53) % 360,
  color: ['#f4b860', '#67e8f9', '#f472b6', '#a78bfa', '#6ee7b7'][index % 5]!,
}));

interface RoundResult {
  kind: 'won' | 'lost';
  seconds: number;
  newRecord: boolean;
}

function FlagGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M7.2 20.4V3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path d="M8.4 4.4h8.9l-2.5 3.5 2.5 3.6H8.4z" fill="currentColor" />
      <circle cx="7.2" cy="20.4" r="1.4" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function MineGlyph({ exploded }: { exploded: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={exploded ? 'hm-mine-icon is-exploded' : 'hm-mine-icon'}
    >
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.85">
        <path d="M12 2.6v18.8M2.6 12h18.8M5.4 5.4l13.2 13.2M18.6 5.4L5.4 18.6" />
      </g>
      <circle cx="12" cy="12" r="5.3" fill="currentColor" />
      <circle cx="10.1" cy="10.1" r="1.5" fill="rgba(255,255,255,0.6)" />
    </svg>
  );
}

function describeCell(cell: HexCell): string {
  const position = `第 ${cell.index + 1} 格`;
  if (cell.wrongFlag) return `${position}，插旗错误`;
  if (cell.state === 'flagged') return `${position}，已插旗`;
  if (cell.state === 'revealed') {
    if (cell.mine) return `${position}，地雷${cell.exploded ? '，已触发' : ''}`;
    if (cell.adjacent > 0) return `${position}，已翻开，周围 ${cell.adjacent} 颗雷`;
    return `${position}，已翻开，周围没有雷`;
  }
  return `${position}，未翻开`;
}

function cellContent(cell: HexCell) {
  if (cell.state === 'flagged') {
    if (cell.wrongFlag) {
      return (
        <span className="hm-wrong-flag">
          <FlagGlyph />
          <span className="hm-wrong-mark">✕</span>
        </span>
      );
    }
    return <FlagGlyph />;
  }
  if (cell.state !== 'revealed') return null;
  if (cell.mine) return <MineGlyph exploded={cell.exploded} />;
  if (cell.adjacent > 0) {
    return (
      <span className={`hm-num ${NUMBER_CLASS[cell.adjacent] ?? 'hm-n0'}`}>{cell.adjacent}</span>
    );
  }
  return null;
}

export function HexMinesApp({ controller }: { controller: PauseController }) {
  const [difficulty, setDifficulty] = useState<DifficultyId>(loadDifficulty);
  const [game, setGame] = useState<HexMinesState>(() => createBoard(difficulty));
  const [best, setBest] = useState<BestTimes>(loadBestTimes);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [flagMode, setFlagMode] = useState(false);
  const [clock, setClock] = useState<number>(() => Date.now());
  const [boardArea, setBoardArea] = useState({ width: 0, height: 0 });
  const [result, setResult] = useState<RoundResult | null>(null);

  const gameRef = useRef(game);
  const bestRef = useRef(best);
  const pausedRef = useRef(paused);
  const boardAreaRef = useRef<HTMLDivElement>(null);
  const longPressRef = useRef<{ timer: number | null; fired: boolean }>({
    timer: null,
    fired: false,
  });
  const lastPointerType = useRef<string>('mouse');
  const loseSoundTimer = useRef<number | null>(null);

  const clearLongPress = useCallback(() => {
    if (longPressRef.current.timer !== null) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  }, []);

  const clearLoseSound = useCallback(() => {
    if (loseSoundTimer.current !== null) {
      window.clearTimeout(loseSoundTimer.current);
      loseSoundTimer.current = null;
    }
  }, []);

  const commit = useCallback(
    (next: HexMinesState, kind: 'reveal' | 'flag', now: number) => {
      const prev = gameRef.current;
      if (next === prev) return;
      gameRef.current = next;
      setGame(next);
      setClock(now);

      if (kind === 'flag') {
        if (next.flags !== prev.flags) sound.play('select');
        return;
      }

      if (next.status === 'lost' && prev.status !== 'lost') {
        const seconds = Math.floor(elapsedMs(next, next.endedAt ?? now) / 1000);
        setResult({ kind: 'lost', seconds, newRecord: false });
        sound.play('hit');
        clearLoseSound();
        loseSoundTimer.current = window.setTimeout(() => {
          loseSoundTimer.current = null;
          sound.play('lose');
        }, 170);
        return;
      }

      if (next.status === 'won' && prev.status !== 'won') {
        const seconds = Math.floor(elapsedMs(next, next.endedAt ?? now) / 1000);
        const updated = recordBestTime(bestRef.current, next.difficulty, seconds);
        const improved = updated !== bestRef.current;
        if (improved) {
          bestRef.current = updated;
          setBest(updated);
          store.set(BEST_KEY, updated);
        }
        setResult({ kind: 'won', seconds, newRecord: improved });
        sound.play('win');
        return;
      }

      if (next.revealedCount > prev.revealedCount) {
        sound.play(next.revealedCount - prev.revealedCount > 1 ? 'tick' : 'click');
      }
    },
    [clearLoseSound],
  );

  const toggleFlagAt = useCallback(
    (index: number) => {
      const current = gameRef.current;
      if (pausedRef.current) return;
      commit(toggleFlag(current, index), 'flag', Date.now());
    },
    [commit],
  );

  const handleCell = useCallback(
    (index: number) => {
      const current = gameRef.current;
      if (pausedRef.current) return;
      const cell = current.cells[index];
      if (!cell) return;
      const now = Date.now();
      if (flagMode && cell.state !== 'revealed') {
        commit(toggleFlag(current, index), 'flag', now);
        return;
      }
      if (cell.state === 'revealed') {
        commit(chordCell(current, index, now), 'reveal', now);
      } else if (cell.state === 'hidden') {
        commit(revealCell(current, index, now), 'reveal', now);
      }
    },
    [commit, flagMode],
  );

  const startNew = useCallback(
    (nextDifficulty: DifficultyId) => {
      sound.play('click');
      clearLongPress();
      clearLoseSound();
      longPressRef.current.fired = false;
      const board = createBoard(nextDifficulty);
      gameRef.current = board;
      setGame(board);
      setDifficulty(nextDifficulty);
      setFlagMode(false);
      setResult(null);
      setClock(Date.now());
      store.set(DIFFICULTY_KEY, nextDifficulty);
    },
    [clearLongPress, clearLoseSound],
  );

  const restart = useCallback(() => {
    startNew(difficulty);
  }, [startNew, difficulty]);

  // Connect the platform pause button to the engine clock and lock the board.
  useEffect(() => {
    const applyPaused = (nextPaused: boolean) => {
      const now = Date.now();
      const current = gameRef.current;
      const next = nextPaused ? pauseClock(current, now) : resumeClock(current, now);
      if (next !== current) {
        gameRef.current = next;
        setGame(next);
      }
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
      setClock(now);
      if (nextPaused) {
        clearLongPress();
        longPressRef.current.fired = false;
      }
      if (next !== current) sound.play('click');
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return () => {
      unsubscribe();
    };
  }, [controller, clearLongPress]);

  // Measure the flexible board area so the honeycomb fits any viewport.
  useEffect(() => {
    const area = boardAreaRef.current;
    if (!area) return;
    const measure = () => {
      const width = area.clientWidth;
      const height = area.clientHeight;
      setBoardArea((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  const running = !paused && game.status === 'playing' && game.startedAt !== null;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);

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
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        if (!pausedRef.current) restart();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [restart]);

  useEffect(() => {
    if (result?.kind !== 'won') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setResult(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [result]);

  useEffect(
    () => () => {
      clearLongPress();
      clearLoseSound();
    },
    [clearLongPress, clearLoseSound],
  );

  const layout = useMemo(() => hexBoardLayout(game.radius), [game.radius]);
  const size = useMemo(() => {
    const width = boardArea.width || 320;
    const height = boardArea.height || 360;
    const fit = Math.min((width - 10) / layout.width, (height - 10) / layout.height);
    return Math.max(9, Math.min(44, Math.floor(fit * 10) / 10));
  }, [boardArea, layout]);

  const elapsed = useMemo(() => elapsedMs(game, clock), [game, clock]);
  const bestSeconds = best[difficulty];
  const remaining = game.status === 'lost' ? 0 : game.mines - game.flags;

  const handleClick = (index: number) => {
    if (longPressRef.current.fired) {
      longPressRef.current.fired = false;
      return;
    }
    handleCell(index);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    lastPointerType.current = event.pointerType;
    if (event.pointerType === 'mouse') return;
    clearLongPress();
    longPressRef.current.fired = false;
    longPressRef.current.timer = window.setTimeout(() => {
      longPressRef.current.timer = null;
      longPressRef.current.fired = true;
      toggleFlagAt(index);
    }, LONG_PRESS_MS);
  };

  const cancelLongPress = () => {
    clearLongPress();
  };

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (lastPointerType.current !== 'mouse') return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-cell-index]');
    if (!target) return;
    const index = Number(target.dataset.cellIndex);
    if (Number.isNaN(index)) return;
    toggleFlagAt(index);
  };

  const handleCellKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      toggleFlagAt(index);
    }
  };

  let statusText = '先翻开任意一格：首点及其周围必定安全';
  if (game.status === 'won') statusText = '蜂巢已清空，所有安全格都翻开了';
  else if (game.status === 'lost') statusText = '地雷已全部亮出，可以再来一局';
  else if (game.status === 'playing') statusText = '数字是周围雷数 · 右键 / 长按插旗';

  const bestLabel = bestSeconds === undefined ? '--' : formatDuration(bestSeconds * 1000);

  return (
    <div className="hm-root" data-testid="hm-root">
      <header className="hm-hud">
        <div className="hm-hud-top">
          <div className="hm-brand">
            <span className="hm-brand-mark" aria-hidden="true">
              ⬡
            </span>
            <div className="hm-brand-text">
              <h1>六角扫雷</h1>
              <span className="hm-brand-sub">HEX MINES</span>
            </div>
          </div>
          <div className="hm-tools">
            <div className="hm-diff" role="group" aria-label="难度">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`hm-difficulty-${item.id}`}
                  className={`hm-diff-btn${item.id === difficulty ? ' is-active' : ''}`}
                  aria-pressed={item.id === difficulty}
                  title={`${item.name} · ${cellCount(item.radius)} 格 · ${item.mines} 颗雷`}
                  onClick={() => startNew(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="hm-icon-btn"
              data-testid="hm-restart"
              aria-label="重新开始"
              title="重新开始（R）"
              onClick={() => restart()}
            >
              ↻
            </button>
          </div>
        </div>
        <div className="hm-stats">
          <div className="hm-stat">
            <span className="hm-stat-label">剩余雷</span>
            <span className="hm-stat-value hm-stat-mines" data-testid="hm-mines">
              {remaining}
            </span>
          </div>
          <div className="hm-stat">
            <span className="hm-stat-label">用时</span>
            <span className="hm-stat-value" data-testid="hm-time">
              {formatDuration(elapsed)}
            </span>
          </div>
          <div className="hm-stat">
            <span className="hm-stat-label">最佳</span>
            <span className="hm-stat-value hm-stat-best" data-testid="hm-best">
              {bestLabel}
            </span>
          </div>
        </div>
      </header>

      <div className="hm-board-area" ref={boardAreaRef} data-testid="hm-board-area">
        <div
          className="hm-board"
          data-testid="hm-board"
          data-status={game.status}
          data-difficulty={difficulty}
          style={{ width: layout.width * size, height: layout.height * size }}
          onContextMenu={handleContextMenu}
        >
          {layout.cells.map((placement) => {
            const cell = game.cells[placement.index];
            if (!cell) return null;
            const classes = [
              'hm-hex',
              `hm-hex--${cell.state}`,
              cell.state === 'revealed' && !cell.mine && cell.adjacent === 0 ? 'is-zero' : '',
              cell.exploded ? 'is-exploded' : '',
              cell.wrongFlag ? 'is-wrong' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={cell.index}
                type="button"
                className={classes}
                data-testid="hm-cell"
                data-cell-index={cell.index}
                data-state={cell.state}
                data-adjacent={cell.state === 'revealed' && !cell.mine ? cell.adjacent : undefined}
                data-mine={cell.state === 'revealed' && cell.mine ? 'true' : undefined}
                data-exploded={cell.exploded ? 'true' : undefined}
                aria-label={describeCell(cell)}
                style={{
                  left: `${placement.left * size}px`,
                  top: `${placement.top * size}px`,
                  width: `${size * 2}px`,
                  height: `${size * Math.sqrt(3)}px`,
                  fontSize: `${Math.max(10, size * 0.86)}px`,
                }}
                onClick={() => handleClick(cell.index)}
                onPointerDown={(event) => handlePointerDown(event, cell.index)}
                onPointerUp={cancelLongPress}
                onPointerLeave={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onKeyDown={(event) => handleCellKeyDown(event, cell.index)}
              >
                <span className="hm-hex-face">{cellContent(cell)}</span>
              </button>
            );
          })}
        </div>

        {paused && (
          <div className="hm-pause-overlay" data-testid="hm-pause-overlay" role="status">
            <div className="hm-pause-card">
              <span className="hm-pause-icon" aria-hidden="true">
                ❚❚
              </span>
              <div>
                <strong>已暂停</strong>
                <p>计时冻结 · 棋盘锁定</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="hm-footer">
        {result?.kind === 'lost' ? (
          <div className="hm-loss-bar" data-testid="hm-loss-bar" role="status" aria-live="polite">
            <span className="hm-loss-text">
              💥 踩到雷了 · 用时 <b>{formatDuration(result.seconds * 1000)}</b>
            </span>
            <span className="hm-loss-actions">
              <button type="button" className="hm-btn" onClick={() => setResult(null)}>
                查看棋盘
              </button>
              <button
                type="button"
                className="hm-btn hm-btn--primary"
                data-testid="hm-retry"
                onClick={() => startNew(difficulty)}
              >
                再来一局
              </button>
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`hm-flag-toggle${flagMode ? ' is-active' : ''}`}
              data-testid="hm-flag-mode"
              aria-pressed={flagMode}
              onClick={() => {
                setFlagMode((mode) => !mode);
                sound.play('click');
              }}
            >
              <span className="hm-flag-icon" aria-hidden="true">
                <FlagGlyph />
              </span>
              插旗模式{flagMode ? '：开' : '：关'}
            </button>
            <p className="hm-hint" aria-live="polite">
              {paused ? '已暂停' : statusText}
            </p>
          </>
        )}
      </footer>

      {result?.kind === 'won' && (
        <div
          className="hm-win-overlay"
          data-testid="hm-win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="通关结算"
        >
          <div className="hm-confetti" aria-hidden="true">
            {CONFETTI.map((piece, index) => (
              <span
                key={index}
                style={{
                  left: `${piece.left}%`,
                  backgroundColor: piece.color,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  transform: `rotate(${piece.rotate}deg)`,
                }}
              />
            ))}
          </div>
          <div className="hm-win-card">
            <div className="hm-win-badge" aria-hidden="true">
              ⬡
            </div>
            <p className="hm-win-eyebrow">蜂巢清空</p>
            <h2 className="hm-win-title">扫雷成功！</h2>
            <div className="hm-win-stats">
              <div>
                <span>用时</span>
                <b data-testid="hm-result-time">{formatDuration(result.seconds * 1000)}</b>
              </div>
              <div>
                <span>最佳</span>
                <b>{bestLabel}</b>
              </div>
              <div>
                <span>难度</span>
                <b>{DIFFICULTIES.find((item) => item.id === difficulty)?.label}</b>
              </div>
            </div>
            {result.newRecord && (
              <p className="hm-new-record" data-testid="hm-new-record">
                ✦ 新的最佳用时！
              </p>
            )}
            <div className="hm-win-actions">
              <button type="button" className="hm-btn" onClick={() => setResult(null)}>
                查看棋盘
              </button>
              <button
                type="button"
                className="hm-btn hm-btn--primary"
                data-testid="hm-win-retry"
                onClick={() => startNew(difficulty)}
              >
                再来一局
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
