import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  BINGO_MODES,
  COLUMN_LETTERS,
  COLUMN_RANGES,
  FREE_CELL,
  callLabel,
  createGame,
  cycleSpeed,
  formatDuration,
  getCompletedLineCells,
  getCompletedLines,
  getModeDef,
  getProgress,
  letterForNumber,
  markCell,
  pauseGame,
  recordResult,
  resumeGame,
  sanitizeSettings,
  sanitizeStats,
  setAutoMark,
  startGame,
  tick,
  type BingoGameState,
  type BingoMode,
  type BingoSettings,
  type BingoStats,
  type GameSpeed,
  type WinnerId,
} from './engine';
import './styles.css';

const store = storage.game('bingo');
const STATS_KEY = 'stats';
const SETTINGS_KEY = 'settings';

const TICK_MS = 50;
const MAX_FRAME_DELTA_MS = 250;
const REJECT_MS = 520;
const NOTICE_MS = 2200;
const CONFETTI_COLORS = ['#ffc84d', '#fb7185', '#2dd4bf', '#a78bfa', '#60a5fa', '#f97316'];
const CELL_INDEXES = Array.from({ length: 25 }, (_, index) => index);

export interface BingoPauseHandlers {
  pause: () => void;
  resume: () => void;
}

export interface BingoAppProps {
  /** Registers pause/resume handlers for the platform toolbar and returns their cleanup. */
  registerPauseHandlers?: (handlers: BingoPauseHandlers) => () => void;
}

interface Notice {
  readonly text: string;
  readonly tone: 'info' | 'good' | 'warn';
  readonly id: number;
}

interface RoundSummary {
  readonly mode: BingoMode;
  readonly won: boolean;
  readonly draw: boolean;
  readonly winnerName: string;
  readonly timeMs: number;
  readonly draws: number;
  readonly newRecord: boolean;
  readonly bestTimeMs: number | null;
}

function loadStats(): BingoStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function loadSettings(): BingoSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => setReduced(media.matches);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------ */
/* Inline SVG icons                                                    */
/* ------------------------------------------------------------------ */

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="11" r="8" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M4.4 8.6c4 2 11.2 2 15.2 0M4.4 13.4c4-2 11.2-2 15.2 0M12 3c-3.2 3.2-3.2 12.8 0 16M12 3c3.2 3.2 3.2 12.8 0 16"
        stroke="currentColor"
        strokeWidth="1.1"
        opacity="0.65"
      />
      <path
        d="M16 18.5 19.6 21l2.3-3.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlayIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7.5 5.2v13.6a1 1 0 0 0 1.52.85l10.4-6.8a1 1 0 0 0 0-1.7L9.02 4.35A1 1 0 0 0 7.5 5.2Z" />
    </svg>
  );
}

function PauseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="5" width="4.2" height="14" rx="1.4" />
      <rect x="13.8" y="5" width="4.2" height="14" rx="1.4" />
    </svg>
  );
}

function BoltIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.4 2.5 5 13.6h5.2l-1 7.9L18.5 10h-5.4l.9-7.5a.4.4 0 0 0-.6-.4Z" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M19.8 4.5v4.2h-4.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.5 5.5c2.8-.7 5.2-.4 7.5 1 2.3-1.4 4.7-1.7 7.5-1v12.6c-2.8-.7-5.2-.4-7.5 1-2.3-1.4-4.7-1.7-7.5-1V5.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M12 6.5v12.6" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6 6 18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m12 2.6 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17l-5.7 3.1 1.2-6.4L2.8 9.3l6.4-.8L12 2.6Z" />
    </svg>
  );
}

function TrophyIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7 4h10v5.2a5 5 0 0 1-10 0V4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M7 5.4H4.3v1.8A3 3 0 0 0 7 10.2M17 5.4h2.7v1.8a3 3 0 0 1-2.7 3M12 14.2V18M8.4 20h7.2M10 18h4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Confetti() {
  return (
    <div className="bgo-confetti" aria-hidden="true">
      {Array.from({ length: 28 }, (_, index) => (
        <span
          key={index}
          className="bgo-confetti-piece"
          style={
            {
              left: `${(index * 37 + 5) % 100}%`,
              animationDelay: `${(index % 8) * 75}ms`,
              animationDuration: `${900 + (index % 5) * 140}ms`,
              background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Player card                                                         */
/* ------------------------------------------------------------------ */

interface PlayerCardProps {
  game: BingoGameState;
  calledSet: ReadonlySet<number>;
  lineCells: ReadonlySet<number>;
  cursor: number;
  rejectedCell: number | null;
  onCellClick: (cell: number) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onCellFocus: (cell: number) => void;
  registerCell: (cell: number, element: HTMLButtonElement | null) => void;
}

function PlayerCard({
  game,
  calledSet,
  lineCells,
  cursor,
  rejectedCell,
  onCellClick,
  onKeyDown,
  onCellFocus,
  registerCell,
}: PlayerCardProps) {
  const lines = getCompletedLines(game.player.marked);
  const showOverlayLines = game.mode !== 'full';
  return (
    <div className="bgo-card-wrap">
      <div className="bgo-card-head">
        <span className="bgo-card-title">
          <span className="bgo-column-dots" aria-hidden="true">
            {COLUMN_LETTERS.map((letter, index) => (
              <i key={letter} className={`bgo-dot bgo-dot--${index}`} />
            ))}
          </span>
          你的宾果卡
        </span>
        <span className="bgo-card-progress" data-testid="bgo-progress">
          {getProgressLabel(game.mode, game.player.marked)}
        </span>
      </div>
      <div className="bgo-card" role="grid" aria-label="你的宾果卡" onKeyDown={onKeyDown}>
        <div className="bgo-card-letters" role="row">
          {COLUMN_LETTERS.map((letter, index) => (
            <span
              key={letter}
              className={`bgo-col-letter bgo-col-letter--${index}`}
              role="columnheader"
            >
              {letter}
            </span>
          ))}
        </div>
        <div className="bgo-card-grid">
          {CELL_INDEXES.map((cell) => {
            const col = cell % 5;
            const value = game.player.card.cells[cell];
            const isFree = cell === FREE_CELL;
            const marked = game.player.marked[cell];
            const called = value !== null && calledSet.has(value);
            const letter = value !== null ? letterForNumber(value) : null;
            const isLine = lineCells.has(cell);
            const isRejected = rejectedCell === cell;
            const isLast = value !== null && value === game.lastCalled && !marked;
            const className = [
              'bgo-cell',
              `bgo-col--${col}`,
              isFree ? 'is-free' : '',
              marked ? 'is-marked' : '',
              called && !marked ? 'is-called' : '',
              isLast ? 'is-last' : '',
              isLine && marked ? 'is-line' : '',
              isRejected ? 'is-rejected' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const label = isFree
              ? '中心自由格，已标记'
              : `${letter}${value}，${marked ? '已标记' : called ? '已摇出，可以标记' : '尚未摇出'}`;
            return (
              <button
                key={cell}
                type="button"
                ref={(element) => registerCell(cell, element)}
                className={className}
                aria-label={label}
                aria-pressed={marked}
                tabIndex={cursor === cell ? 0 : -1}
                data-testid={`bgo-cell-${cell}`}
                data-number={value ?? ''}
                data-cell={cell}
                data-row={Math.floor(cell / 5)}
                data-col={col}
                data-marked={marked ? 'true' : 'false'}
                data-called={called ? 'true' : 'false'}
                data-line={isLine && marked ? 'true' : 'false'}
                onFocus={() => onCellFocus(cell)}
                onClick={() => onCellClick(cell)}
              >
                {isFree ? (
                  <>
                    <span className="bgo-cell-free-star" aria-hidden="true">
                      <StarIcon />
                    </span>
                    <span className="bgo-cell-free-text">FREE</span>
                  </>
                ) : (
                  <>
                    <span className="bgo-cell-letter" aria-hidden="true">
                      {letter}
                    </span>
                    <span className="bgo-cell-num">{value}</span>
                  </>
                )}
                {marked && !isFree && (
                  <span className="bgo-cell-stamp" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
          {showOverlayLines && lines.length > 0 && (
            <svg
              className="bgo-lines"
              viewBox="0 0 5 5"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {lines.map((line) => {
                const first = line.cells[0];
                const last = line.cells[line.cells.length - 1];
                const x1 = (first % 5) + 0.5;
                const y1 = Math.floor(first / 5) + 0.5;
                const x2 = (last % 5) + 0.5;
                const y2 = Math.floor(last / 5) + 0.5;
                return (
                  <line
                    key={line.id}
                    className="bgo-line"
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    data-line-id={line.id}
                  />
                );
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

function getProgressLabel(mode: BingoMode, marked: readonly boolean[]): string {
  const progress = getProgress(mode, marked);
  if (progress.unit === 'marks') return `${progress.current}/${progress.target} 格`;
  return `${progress.current}/${progress.target} 线`;
}

/* ------------------------------------------------------------------ */
/* Rival mini cards                                                    */
/* ------------------------------------------------------------------ */

function RivalCard({
  opponent,
  mode,
  status,
  winner,
}: {
  opponent: BingoGameState['opponents'][number];
  mode: BingoMode;
  status: BingoGameState['status'];
  winner: WinnerId | null;
}) {
  const lineCells = useMemo(
    () => new Set(getCompletedLineCells(opponent.marked)),
    [opponent.marked],
  );
  const pendingCells = useMemo(
    () => new Set(opponent.pending.map((mark) => mark.cell)),
    [opponent.pending],
  );
  const progress = getProgress(mode, opponent.marked);
  const isWinner = status === 'finished' && winner === opponent.id;
  return (
    <div
      className={`bgo-rival${isWinner ? ' is-winner' : ''}`}
      data-testid={`bgo-rival-${opponent.id}`}
      data-winner={isWinner ? 'true' : 'false'}
    >
      <div className="bgo-rival-head">
        <span className="bgo-rival-name">{opponent.name}</span>
        <span className="bgo-rival-progress">
          {progress.unit === 'marks'
            ? `${progress.current}/${progress.target}`
            : `${progress.current}/${progress.target} 线`}
        </span>
      </div>
      <div className="bgo-rival-grid" aria-hidden="true">
        {CELL_INDEXES.map((cell) => {
          const value = opponent.card.cells[cell];
          const isFree = cell === FREE_CELL;
          const marked = opponent.marked[cell];
          const isLine = marked && lineCells.has(cell);
          const pending = pendingCells.has(cell);
          const className = [
            'bgo-rival-cell',
            isFree ? 'is-free' : '',
            marked ? 'is-marked' : '',
            isLine ? 'is-line' : '',
            pending ? 'is-pending' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <span
              key={cell}
              className={className}
              data-testid={`bgo-rival-${opponent.id}-cell-${cell}`}
              data-marked={marked ? 'true' : 'false'}
            >
              {isFree ? '★' : value}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main component                                                      */
/* ------------------------------------------------------------------ */

export function BingoApp({ registerPauseHandlers }: BingoAppProps) {
  const [settings, setSettings] = useState<BingoSettings>(loadSettings);
  const settingsRef = useRef(settings);
  const [stats, setStats] = useState<BingoStats>(loadStats);
  const statsRef = useRef(stats);
  const [game, setGame] = useState<BingoGameState>(() =>
    createGame(Math.random, {
      mode: settings.mode,
      autoMark: settings.autoMark,
      opponents: settings.opponents,
    }),
  );
  const gameRef = useRef(game);

  const [notice, setNotice] = useState<Notice>({ text: '', tone: 'info', id: 0 });
  const noticeSeqRef = useRef(0);
  const [rejected, setRejected] = useState<{ cell: number; id: number } | null>(null);
  const rejectSeqRef = useRef(0);
  const [cursor, setCursor] = useState(0);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const rulesAutoPausedRef = useRef(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [result, setResult] = useState<RoundSummary | null>(null);

  const timersRef = useRef<Set<number>>(new Set());
  const prevGameRef = useRef<BingoGameState | null>(null);
  const finishedRef = useRef<BingoGameState | null>(null);
  const prefersReducedMotion = usePrefersReducedMotion();

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      callback();
    }, delay);
    timersRef.current.add(timer);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
      noticeSeqRef.current += 1;
      rejectSeqRef.current += 1;
    };
  }, []);

  const apply = useCallback((next: BingoGameState) => {
    gameRef.current = next;
    setGame(next);
  }, []);

  const persistSettings = useCallback((patch: Partial<BingoSettings>): BingoSettings => {
    const next = sanitizeSettings({ ...settingsRef.current, ...patch });
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    return next;
  }, []);

  const showNotice = useCallback(
    (text: string, tone: Notice['tone'] = 'info') => {
      const id = noticeSeqRef.current + 1;
      noticeSeqRef.current = id;
      setNotice({ text, tone, id });
      schedule(() => {
        if (noticeSeqRef.current === id) setNotice({ text: '', tone: 'info', id });
      }, NOTICE_MS);
    },
    [schedule],
  );

  const rejectCell = useCallback(
    (cell: number) => {
      const id = rejectSeqRef.current + 1;
      rejectSeqRef.current = id;
      setRejected({ cell, id });
      schedule(() => {
        if (rejectSeqRef.current === id) setRejected(null);
      }, REJECT_MS);
    },
    [schedule],
  );

  const startRound = useCallback(
    (modeOverride?: BingoMode, options?: Partial<BingoSettings & { speed: GameSpeed }>) => {
      const current = settingsRef.current;
      const next = createGame(Math.random, {
        mode: modeOverride ?? current.mode,
        autoMark: options?.autoMark ?? current.autoMark,
        opponents: options?.opponents ?? current.opponents,
        speed: options?.speed ?? 1,
      });
      finishedRef.current = null;
      rulesAutoPausedRef.current = false;
      prevGameRef.current = next;
      setRejected(null);
      setResult(null);
      setResultOpen(false);
      setCursor(0);
      apply(next);
    },
    [apply],
  );

  /* -------------------------- timer loop --------------------------- */

  useEffect(() => {
    if (game.status !== 'playing' || game.paused) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const raw = now - last;
      last = now;
      const delta = Math.min(Math.max(raw, 0), MAX_FRAME_DELTA_MS);
      const current = gameRef.current;
      if (current.status !== 'playing' || current.paused) return;
      const next = tick(current, delta, Math.random);
      if (next !== current) apply(next);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [game.status, game.paused, apply]);

  /* --------------------- platform pause bridge -------------------- */

  const pauseEngine = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing' || current.paused) return false;
    apply(pauseGame(current));
    return true;
  }, [apply]);

  const resumeEngine = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing' || !current.paused) return false;
    let next = resumeGame(current);
    if (settingsRef.current.autoMark !== next.autoMark) {
      next = setAutoMark(next, settingsRef.current.autoMark);
    }
    apply(next);
    return true;
  }, [apply]);

  const openRules = useCallback(() => {
    sound.play('click');
    const current = gameRef.current;
    if (current.status === 'playing' && !current.paused) {
      pauseEngine();
      rulesAutoPausedRef.current = true;
    }
    setRulesOpen(true);
  }, [pauseEngine]);

  const closeRules = useCallback(() => {
    sound.play('click');
    setRulesOpen(false);
    if (rulesAutoPausedRef.current) {
      rulesAutoPausedRef.current = false;
      resumeEngine();
    }
  }, [resumeEngine]);

  useEffect(() => {
    if (!registerPauseHandlers) return;
    return registerPauseHandlers({
      pause: () => {
        pauseEngine();
      },
      resume: () => {
        resumeEngine();
      },
    });
  }, [registerPauseHandlers, pauseEngine, resumeEngine]);

  /* ------------------------ sound feedback ------------------------ */

  useEffect(() => {
    const prev = prevGameRef.current;
    prevGameRef.current = game;
    if (!prev) return;
    if (game.called.length > prev.called.length && game.status === 'playing') {
      sound.play('flip');
    }
    const prevLines = getCompletedLines(prev.player.marked).length;
    const nowLines = getCompletedLines(game.player.marked).length;
    if (game.status === 'playing' && nowLines > prevLines) {
      sound.play('match');
    }
  }, [game]);

  /* ------------------------ finish & stats ------------------------ */

  useEffect(() => {
    if (game.status !== 'finished' || finishedRef.current === game) return;
    finishedRef.current = game;
    const won = game.winner === 'player';
    const recorded = recordResult(statsRef.current, game.mode, { won, timeMs: game.clockMs });
    statsRef.current = recorded.stats;
    setStats(recorded.stats);
    store.set(STATS_KEY, recorded.stats);
    const opponent = game.opponents.find((item) => item.id === game.winner);
    const summary: RoundSummary = {
      mode: game.mode,
      won,
      draw: game.winner === null,
      winnerName: won ? '你' : (opponent?.name ?? '号池'),
      timeMs: game.clockMs,
      draws: game.called.length,
      newRecord: recorded.newRecord,
      bestTimeMs: recorded.stats.modes[game.mode].bestTimeMs,
    };
    setResult(summary);
    setResultOpen(true);
    if (won) {
      sound.play('win');
      if (recorded.newRecord) {
        schedule(() => sound.play('powerup'), 360);
      }
    } else {
      sound.play('lose');
    }
  }, [game, schedule]);

  /* ------------------------- keyboard shortcuts -------------------- */

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (rulesOpen) closeRules();
        else if (resultOpen) setResultOpen(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((event.key === 'h' || event.key === 'H') && !resultOpen) {
        event.preventDefault();
        if (rulesOpen) closeRules();
        else openRules();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [rulesOpen, resultOpen, openRules, closeRules]);

  /* --------------------------- derived ---------------------------- */

  const calledSet = useMemo(() => new Set(game.called), [game.called]);
  const lineCells = useMemo(
    () => new Set(getCompletedLineCells(game.player.marked)),
    [game.player.marked],
  );
  const playerProgress = getProgress(game.mode, game.player.marked);
  const currentModeStats = stats.modes[game.mode];
  const lastCalled = game.lastCalled;
  const lastLetter = lastCalled !== null ? letterForNumber(lastCalled) : null;
  const lastColumn = lastCalled !== null ? Math.floor((lastCalled - 1) / 15) : 0;
  const countdownSeconds = Math.max(0, game.nextDrawInMs / 1000);
  const countdownRatio =
    game.drawIntervalMs > 0
      ? Math.min(1, Math.max(0, 1 - game.nextDrawInMs / game.drawIntervalMs))
      : 0;
  const autoMarkOn = settings.autoMark;
  const history = useMemo(() => [...game.called].reverse(), [game.called]);

  /* --------------------------- handlers --------------------------- */

  const handleCellClick = useCallback(
    (cell: number) => {
      const current = gameRef.current;
      const resultMark = markCell(current, cell);
      if (resultMark.outcome === 'marked') {
        apply(resultMark.state);
        sound.play('select');
        return;
      }
      if (resultMark.outcome === 'not-called') {
        const value = current.player.card.cells[cell];
        sound.play('error');
        rejectCell(cell);
        showNotice(
          value !== null ? `${callLabel(value)} 还没摇出，等灯球摇到它再标记` : '这个号码还没摇出',
          'warn',
        );
        return;
      }
      if (resultMark.outcome === 'inactive') {
        if (current.status === 'ready') {
          sound.play('error');
          rejectCell(cell);
          showNotice('先点「开始摇号」，摇出的号码才能标记', 'info');
        } else if (current.paused) {
          sound.play('error');
          showNotice('游戏已暂停，继续后才能标记', 'info');
        }
        return;
      }
      if (resultMark.outcome === 'already') {
        if (current.player.card.cells[cell] === null) {
          sound.play('click');
          showNotice('中心格 FREE，默认已点亮', 'info');
        }
      }
    },
    [apply, rejectCell, showNotice],
  );

  const handlePrimary = useCallback(() => {
    const current = gameRef.current;
    if (current.status === 'ready') {
      sound.play('select');
      apply(startGame(current));
      showNotice('开始摇号！留意高亮的号码并尽快标记', 'good');
      return;
    }
    if (current.status === 'playing') {
      sound.play('click');
      if (current.paused) {
        resumeEngine();
        showNotice('继续对局', 'info');
      } else {
        pauseEngine();
        showNotice('已暂停：摇号、计时与对手都已冻结', 'info');
      }
      return;
    }
    sound.play('click');
    startRound(undefined, { speed: current.speed });
  }, [apply, pauseEngine, resumeEngine, showNotice, startRound]);

  const handleSpeed = useCallback(() => {
    const current = gameRef.current;
    const next = cycleSpeed(current);
    apply(next);
    sound.play('click');
    showNotice(`摇号速度：${next.speed}×（计时按对局内时间计算）`, 'info');
  }, [apply, showNotice]);

  const handleRestart = useCallback(() => {
    sound.play('click');
    startRound(undefined, { speed: gameRef.current.speed });
    showNotice('已重新洗牌，点击「开始摇号」开局', 'info');
  }, [showNotice, startRound]);

  const handleModeChange = useCallback(
    (mode: BingoMode) => {
      if (settingsRef.current.mode === mode) return;
      sound.play('click');
      persistSettings({ mode });
      startRound(mode, { speed: 1 });
      showNotice(`切换到「${getModeDef(mode).label}」`, 'info');
    },
    [persistSettings, showNotice, startRound],
  );

  const handleToggleAutoMark = useCallback(() => {
    const nextSetting = !settingsRef.current.autoMark;
    persistSettings({ autoMark: nextSetting });
    sound.play('click');
    apply(setAutoMark(gameRef.current, nextSetting));
    showNotice(
      nextSetting ? '已开启自动标记：摇出的号码会自动点亮' : '已关闭自动标记：请手动点击高亮号码',
      'info',
    );
  }, [apply, persistSettings, showNotice]);

  const handleOpponentsChange = useCallback(
    (count: 1 | 2) => {
      if (settingsRef.current.opponents === count) return;
      sound.play('click');
      persistSettings({ opponents: count });
      startRound(undefined, { opponents: count, speed: 1 });
      showNotice(`对手数量调整为 ${count} 位，已重新发牌`, 'info');
    },
    [persistSettings, showNotice, startRound],
  );

  const registerCell = useCallback((cell: number, element: HTMLButtonElement | null) => {
    cellRefs.current[cell] = element;
  }, []);

  const handleGridKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const row = Math.floor(cursor / 5);
      const col = cursor % 5;
      let next = cursor;
      switch (event.key) {
        case 'ArrowLeft':
          next = row * 5 + ((col + 4) % 5);
          break;
        case 'ArrowRight':
          next = row * 5 + ((col + 1) % 5);
          break;
        case 'ArrowUp':
          next = ((row + 4) % 5) * 5 + col;
          break;
        case 'ArrowDown':
          next = ((row + 1) % 5) * 5 + col;
          break;
        case 'Home':
          next = 0;
          break;
        case 'End':
          next = 24;
          break;
        default:
          return;
      }
      event.preventDefault();
      sound.play('move');
      setCursor(next);
      cellRefs.current[next]?.focus();
    },
    [cursor],
  );

  const handleCellFocus = useCallback((cell: number) => {
    setCursor(cell);
  }, []);

  /* ---------------------------- render ---------------------------- */

  const statusText = (() => {
    if (game.status === 'ready') return '点击「开始摇号」，首球很快摇出';
    if (game.status === 'finished') {
      if (game.winner === 'player') return '宾果！你抢先完成了目标';
      if (game.winner === null) return '号池已摇完，本局无人完成';
      const rival = game.opponents.find((item) => item.id === game.winner);
      return `${rival?.name ?? '对手'} 抢先完成了目标`;
    }
    if (game.paused) return '已暂停 · 倒计时与对手已冻结';
    return lastCalled === null ? '准备摇号…' : `下一球 ${countdownSeconds.toFixed(1)} 秒`;
  })();

  const primaryLabel =
    game.status === 'ready'
      ? '开始摇号'
      : game.status === 'finished'
        ? '再来一局'
        : game.paused
          ? '继续'
          : '暂停';

  const bestLabel =
    currentModeStats.bestTimeMs !== null ? formatDuration(currentModeStats.bestTimeMs) : '—';

  return (
    <div
      className={`bgo-root${prefersReducedMotion ? ' is-reduced-motion' : ''}`}
      data-testid="bgo-root"
      data-mode={game.mode}
      data-status={game.status}
      data-paused={game.paused ? 'true' : 'false'}
      data-speed={game.speed}
    >
      <div className="bgo-backdrop" aria-hidden="true">
        <span className="bgo-bulb-ring" />
        <span className="bgo-glow bgo-glow--gold" />
        <span className="bgo-glow bgo-glow--rose" />
        <span className="bgo-glow bgo-glow--teal" />
      </div>

      <div className="bgo-scroll">
        <header className="bgo-top">
          <div className="bgo-brand">
            <span className="bgo-brand-mark" aria-hidden="true">
              <GlobeIcon className="bgo-brand-icon" />
            </span>
            <span className="bgo-brand-text">
              <strong>幸运宾果</strong>
              <small>LUCKY BINGO · 75</small>
            </span>
          </div>

          <div className="bgo-modes" role="tablist" aria-label="玩法模式">
            {BINGO_MODES.map((mode) => {
              const active = game.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`bgo-mode-tab${active ? ' is-active' : ''}`}
                  data-testid={`bgo-mode-${mode.id}`}
                  onClick={() => handleModeChange(mode.id)}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="bgo-icon-btn bgo-rules-btn"
            aria-label="规则与设置"
            aria-haspopup="dialog"
            data-testid="bgo-rules"
            onClick={openRules}
          >
            <BookIcon className="bgo-icon" />
            <span>规则</span>
          </button>
        </header>

        <div className="bgo-arena">
          <section className="bgo-caller" aria-label="摇号区">
            <div className="bgo-ball-stage">
              <div
                key={game.called.length}
                className={`bgo-ball${lastCalled === null ? ' is-idle' : ''} bgo-col-bg--${lastColumn}${
                  game.status === 'playing' && !game.paused ? ' is-live' : ''
                }`}
                data-testid="bgo-ball"
                data-number={lastCalled ?? ''}
                data-letter={lastLetter ?? ''}
              >
                {lastCalled !== null && lastLetter !== null ? (
                  <>
                    <span className="bgo-ball-letter">{lastLetter}</span>
                    <span className="bgo-ball-num">{lastCalled}</span>
                  </>
                ) : (
                  <span className="bgo-ball-idle">?</span>
                )}
              </div>
              <div className="bgo-next">
                <div className="bgo-next-label">
                  {game.status === 'playing' && !game.paused
                    ? `下一球 ${countdownSeconds.toFixed(1)}s`
                    : game.status === 'finished'
                      ? '本局结束'
                      : game.paused
                        ? '已暂停'
                        : '等待开始'}
                </div>
                <div className="bgo-next-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(countdownRatio * 100)}%` }} />
                </div>
              </div>
            </div>

            <div className="bgo-caller-info">
              <p className="bgo-status" data-testid="bgo-status" aria-live="polite">
                {statusText}
              </p>
              <div className="bgo-stats">
                <div className="bgo-stat">
                  <span>用时</span>
                  <strong data-testid="bgo-time">{formatDuration(game.clockMs)}</strong>
                </div>
                <div className="bgo-stat">
                  <span>摇号</span>
                  <strong data-testid="bgo-draws">{game.called.length}</strong>
                </div>
                <div className="bgo-stat">
                  <span>进度</span>
                  <strong data-testid="bgo-progress-stat">
                    {playerProgress.current}/{playerProgress.target}
                    {playerProgress.unit === 'lines' ? ' 线' : ' 格'}
                  </strong>
                </div>
                <div className="bgo-stat">
                  <span>最佳</span>
                  <strong data-testid="bgo-best">{bestLabel}</strong>
                </div>
              </div>
            </div>

            <div className="bgo-controls">
              <button
                type="button"
                className="bgo-btn bgo-btn--primary"
                data-testid="bgo-primary"
                onClick={handlePrimary}
              >
                {game.status === 'finished' ? (
                  <RefreshIcon className="bgo-btn-icon" />
                ) : game.status === 'playing' && !game.paused ? (
                  <PauseIcon className="bgo-btn-icon" />
                ) : (
                  <PlayIcon className="bgo-btn-icon" />
                )}
                {primaryLabel}
              </button>
              <button
                type="button"
                className="bgo-btn"
                data-testid="bgo-speed"
                aria-label={`切换速度，当前 ${game.speed} 倍速`}
                onClick={handleSpeed}
              >
                <BoltIcon className="bgo-btn-icon" />
                {game.speed}×
              </button>
              <button
                type="button"
                className="bgo-btn"
                data-testid="bgo-restart"
                aria-label="重新开始本局"
                onClick={handleRestart}
              >
                <RefreshIcon className="bgo-btn-icon" />
                重开
              </button>
            </div>

            <div className="bgo-history-wrap">
              <div className="bgo-section-label">
                <span>摇号记录</span>
                <span className="bgo-section-meta">{game.called.length} 球</span>
              </div>
              <div className="bgo-history" data-testid="bgo-history" aria-label="已摇出号码">
                {history.length === 0 ? (
                  <span className="bgo-history-empty">等待第一颗灯球…</span>
                ) : (
                  history.map((value, index) => {
                    const letter = letterForNumber(value);
                    const col = Math.floor((value - 1) / 15);
                    return (
                      <span
                        key={value}
                        className={`bgo-history-chip bgo-col-bg--${col}${index === 0 ? ' is-latest' : ''}`}
                      >
                        <small>{letter}</small>
                        {value}
                      </span>
                    );
                  })
                )}
              </div>
            </div>

            <div className="bgo-board-wrap">
              <div className="bgo-section-label">
                <span>号板</span>
                <span className="bgo-section-meta">B-I-N-G-O · 1–75</span>
              </div>
              <div className="bgo-board" data-testid="bgo-board">
                {COLUMN_RANGES.map((range, col) => (
                  <div key={range.letter} className={`bgo-board-row bgo-col--${col}`}>
                    <span className={`bgo-board-letter bgo-col-bg--${col}`}>{range.letter}</span>
                    <div className="bgo-board-nums">
                      {Array.from({ length: 15 }, (_, offset) => {
                        const value = range.min + offset;
                        const called = calledSet.has(value);
                        return (
                          <span
                            key={value}
                            className={`bgo-board-num${called ? ' is-called' : ''}${
                              value === lastCalled ? ' is-last' : ''
                            }`}
                            data-number={value}
                            data-called={called ? 'true' : 'false'}
                          >
                            {value}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="bgo-play-area" aria-label="宾果卡区">
            <div className="bgo-auto-row">
              <div className="bgo-auto-copy">
                <strong>自动标记</strong>
                <span>{autoMarkOn ? '摇出的号码会自动点亮' : '手动点击高亮号码标记'}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoMarkOn}
                aria-label="自动标记"
                className={`bgo-switch${autoMarkOn ? ' is-on' : ''}`}
                data-testid="bgo-auto-toggle"
                onClick={handleToggleAutoMark}
              >
                <span className="bgo-switch-thumb" />
              </button>
            </div>

            <PlayerCard
              game={game}
              calledSet={calledSet}
              lineCells={lineCells}
              cursor={cursor}
              rejectedCell={rejected?.cell ?? null}
              onCellClick={handleCellClick}
              onKeyDown={handleGridKeyDown}
              onCellFocus={handleCellFocus}
              registerCell={registerCell}
            />
          </section>

          <div className="bgo-rivals-wrap">
            <div className="bgo-section-label">
              <span>对手</span>
              <span className="bgo-section-meta">
                {game.opponents.length} 位 · 摇号后 0.8–1.8 秒自动标记
              </span>
            </div>
            <div className="bgo-rivals" data-testid="bgo-rivals">
              {game.opponents.map((opponent) => (
                <RivalCard
                  key={opponent.id}
                  opponent={opponent}
                  mode={game.mode}
                  status={game.status}
                  winner={game.winner}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <span className="bgo-sr-only" aria-live="polite">
        {lastCalled !== null ? `已摇出 ${callLabel(lastCalled)}` : ''}
      </span>

      {notice.text && (
        <div
          className={`bgo-toast bgo-toast--${notice.tone}`}
          role="status"
          data-testid="bgo-notice"
        >
          {notice.text}
        </div>
      )}

      {rulesOpen && (
        <div className="bgo-overlay" role="presentation">
          <div
            className="bgo-dialog bgo-rules"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bgo-rules-title"
          >
            <div className="bgo-dialog-head">
              <h2 id="bgo-rules-title">规则与设置</h2>
              <button
                type="button"
                className="bgo-close-btn"
                aria-label="关闭规则说明"
                autoFocus
                data-testid="bgo-rules-close"
                onClick={closeRules}
              >
                <CloseIcon className="bgo-close-icon" />
              </button>
            </div>
            <div className="bgo-rules-body">
              <section>
                <h3>玩法目标</h3>
                <p>
                  标准 75 球宾果：每张 5×5 卡片的 B / I / N / G / O 五列分别对应号码 1–15 / 16–30 /
                  31–45 / 46–60 / 61–75，中心格 FREE 默认已标记。号池 1–75 洗乱后依次摇出，每球间隔
                  2.5–3.5 秒，首球 1.6 秒后摇出。摇出的号码会显示在灯球、摇号记录与号板上。
                </p>
              </section>
              <section>
                <h3>三种模式</h3>
                <ul>
                  {BINGO_MODES.map((mode) => (
                    <li key={mode.id}>
                      <strong>{mode.label}</strong>：{mode.description}
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h3>标记与对手</h3>
                <ul>
                  <li>
                    手动模式下，点按卡片上高亮的号码格进行标记；还没摇出的号码格不能标记，会有抖动与提示反馈。
                  </li>
                  <li>
                    开启「自动标记」后，摇出的号码会自动点亮你的卡片，比拼的是卡运；随时可以开关。
                  </li>
                  <li>
                    你与 {settings.opponents} 位 AI
                    对手同时使用同一串摇号结果，各自看自己的卡片。对手会在摇号后 0.8–1.8
                    秒内自动标记自己的号码，谁的卡片先完成目标谁获胜；对手先完成则本局失败。
                  </li>
                </ul>
              </section>
              <section>
                <h3>计时、暂停与速度</h3>
                <ul>
                  <li>
                    用时按对局内时间计算，暂停时摇号、计时、AI 标记与输入全部冻结；1× / 2× / 4×
                    加速只是快进，不改变记录用时的公平性。
                  </li>
                  <li>只记录完整结束的对局；按模式保存最佳胜利用时、胜场与总场次。</li>
                </ul>
              </section>
              <section>
                <h3>操作方式</h3>
                <ul>
                  <li>点击 / 触摸号码格标记；按钮可开始、暂停 / 继续、切换速度与重开。</li>
                  <li>
                    键盘：Tab 聚焦卡片后，方向键移动光标，Enter 或空格标记当前格；H 打开规则，Esc
                    关闭弹窗。
                  </li>
                </ul>
              </section>
              <div className="bgo-setting-row">
                <div>
                  <strong>自动标记</strong>
                  <span>开启后，已摇出的号码自动在你的卡片上点亮。</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoMarkOn}
                  aria-label="自动标记设置"
                  className={`bgo-switch${autoMarkOn ? ' is-on' : ''}`}
                  data-testid="bgo-rules-auto-toggle"
                  onClick={handleToggleAutoMark}
                >
                  <span className="bgo-switch-thumb" />
                </button>
              </div>
              <div className="bgo-setting-row">
                <div>
                  <strong>对手数量</strong>
                  <span>切换后会用新对手数量重新发牌。</span>
                </div>
                <div className="bgo-segmented" role="group" aria-label="对手数量">
                  {[1, 2].map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={`bgo-seg-btn${settings.opponents === count ? ' is-active' : ''}`}
                      aria-pressed={settings.opponents === count}
                      data-testid={`bgo-opponents-${count}`}
                      onClick={() => handleOpponentsChange(count as 1 | 2)}
                    >
                      {count} 位
                    </button>
                  ))}
                </div>
              </div>
              <section>
                <h3>本机战绩</h3>
                <div className="bgo-stats-table" data-testid="bgo-stats-table">
                  {BINGO_MODES.map((mode) => {
                    const record = stats.modes[mode.id];
                    return (
                      <div
                        key={mode.id}
                        className={`bgo-stats-row${mode.id === game.mode ? ' is-current' : ''}`}
                        data-testid={`bgo-stats-${mode.id}`}
                      >
                        <span className="bgo-stats-mode">{mode.label}</span>
                        <span>胜 {record.wins}</span>
                        <span>场 {record.plays}</span>
                        <span>
                          最佳{' '}
                          {record.bestTimeMs !== null ? formatDuration(record.bestTimeMs) : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}

      {resultOpen && result && (
        <div className="bgo-overlay bgo-overlay--result" role="presentation">
          {result.won && !prefersReducedMotion && <Confetti />}
          <div
            className={`bgo-dialog bgo-result bgo-result--${result.won ? 'win' : result.draw ? 'draw' : 'lose'}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="bgo-result-title"
            data-testid="bgo-result"
          >
            <div className="bgo-result-badge" aria-hidden="true">
              {result.won ? (
                <TrophyIcon className="bgo-result-badge-icon" />
              ) : (
                <GlobeIcon className="bgo-result-badge-icon" />
              )}
            </div>
            <p className="bgo-result-kicker">{getModeDef(result.mode).label} · 对局结算</p>
            <h2 id="bgo-result-title" className="bgo-result-title" data-testid="bgo-result-title">
              {result.won ? '宾果！你赢了' : result.draw ? '平局 · 号池摇完' : '差一点！对手先完成'}
            </h2>
            <p className="bgo-result-sub">
              {result.won
                ? '你在对手之前完成了连线目标，灯球为你亮起！'
                : result.draw
                  ? '75 颗灯球全部摇完，本局无人完成目标。'
                  : `${result.winnerName} 抢先完成了目标，下一局抢先标记更快一点！`}
            </p>
            {result.newRecord && (
              <span className="bgo-record-badge" data-testid="bgo-new-record">
                ★ 新纪录！
              </span>
            )}
            <dl className="bgo-result-grid">
              <div>
                <dt>用时</dt>
                <dd data-testid="bgo-result-time">{formatDuration(result.timeMs)}</dd>
              </div>
              <div>
                <dt>摇号次数</dt>
                <dd data-testid="bgo-result-draws">{result.draws} 球</dd>
              </div>
              <div>
                <dt>结果</dt>
                <dd>{result.won ? '胜利' : result.draw ? '平局' : '惜败'}</dd>
              </div>
              <div>
                <dt>本模式最佳</dt>
                <dd data-testid="bgo-result-best">
                  {result.bestTimeMs !== null ? formatDuration(result.bestTimeMs) : '—'}
                </dd>
              </div>
            </dl>
            <p className="bgo-result-record" data-testid="bgo-result-record">
              {getModeDef(result.mode).label} 战绩：胜 {stats.modes[result.mode].wins} /{' '}
              {stats.modes[result.mode].plays} 场
            </p>
            <div className="bgo-dialog-actions">
              <button
                type="button"
                className="bgo-btn bgo-btn--primary"
                autoFocus
                data-testid="bgo-result-again"
                onClick={() => {
                  sound.play('click');
                  startRound(undefined, { speed: gameRef.current.speed });
                }}
              >
                <RefreshIcon className="bgo-btn-icon" />
                再来一局
              </button>
              <button
                type="button"
                className="bgo-btn"
                data-testid="bgo-result-close"
                onClick={() => {
                  sound.play('click');
                  setResultOpen(false);
                }}
              >
                查看卡片
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
