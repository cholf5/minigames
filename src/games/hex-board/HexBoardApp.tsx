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
import { DIFFICULTIES, chooseMove, type Difficulty } from './ai';
import {
  BOARD_SIZES,
  EMPTY,
  FIRST_PLAYER,
  HexEngine,
  SECOND_PLAYER,
  cellName,
  type BoardSize,
  type GameStatus,
  type Player,
} from './engine';
import { createBoardGeometry } from './geometry';
import {
  DIFFICULTY_IDS,
  SIDE_IDS,
  classifyHumanResult,
  humanPlayerForSide,
  recordFor,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type GameResult,
  type HexBoardSettings,
  type HexBoardStats,
  type Side,
} from './persistence';
import './styles.css';

const store = storage.game('hex-board');

const AI_DELAY_MS: Record<Difficulty, number> = { easy: 360, normal: 440, hard: 500 };
const INVALID_FLASH_MS = 480;
const CONFETTI_COUNT = 16;
const MAX_BOARD_WIDTH = 620;
const MIN_HIT_SIZE = 30;

interface PlayerMeta {
  label: string;
  goal: string;
}

const PLAYER_META: Record<Player, PlayerMeta> = {
  1: { label: '星蓝', goal: '左右' },
  2: { label: '霞金', goal: '上下' },
};

/** Faint star-map decoration drawn behind the board, in normalised viewBox coordinates. */
const STARS: readonly { x: number; y: number; r: number; o: number }[] = [
  { x: 0.07, y: 0.13, r: 0.11, o: 0.7 },
  { x: 0.19, y: 0.06, r: 0.07, o: 0.5 },
  { x: 0.34, y: 0.11, r: 0.09, o: 0.45 },
  { x: 0.55, y: 0.07, r: 0.07, o: 0.55 },
  { x: 0.77, y: 0.12, r: 0.1, o: 0.5 },
  { x: 0.91, y: 0.07, r: 0.08, o: 0.65 },
  { x: 0.93, y: 0.24, r: 0.06, o: 0.4 },
  { x: 0.05, y: 0.33, r: 0.08, o: 0.45 },
  { x: 0.11, y: 0.56, r: 0.06, o: 0.5 },
  { x: 0.04, y: 0.78, r: 0.09, o: 0.55 },
  { x: 0.16, y: 0.91, r: 0.07, o: 0.45 },
  { x: 0.36, y: 0.94, r: 0.08, o: 0.4 },
  { x: 0.58, y: 0.9, r: 0.06, o: 0.5 },
  { x: 0.79, y: 0.93, r: 0.09, o: 0.55 },
  { x: 0.94, y: 0.88, r: 0.07, o: 0.45 },
  { x: 0.96, y: 0.62, r: 0.08, o: 0.5 },
  { x: 0.88, y: 0.41, r: 0.06, o: 0.45 },
  { x: 0.27, y: 0.38, r: 0.05, o: 0.3 },
];

const STAR_LINES: readonly [number, number][] = [
  [0, 1],
  [1, 2],
  [3, 4],
  [4, 5],
  [5, 6],
  [10, 11],
  [11, 12],
  [12, 13],
  [13, 14],
  [15, 16],
  [16, 17],
];

const P1_GLYPH =
  'M 0 -0.27 L 0.075 -0.075 L 0.27 0 L 0.075 0.075 L 0 0.27 L -0.075 0.075 L -0.27 0 L -0.075 -0.075 Z';
const P2_GLYPH = 'M 0 -0.25 L 0.2 0 L 0 0.25 L -0.2 0 Z';

interface Notice {
  text: string;
  tone: 'info' | 'good' | 'warn' | 'error';
}

interface InvalidFlash {
  index: number;
  token: number;
}

interface BoardBox {
  width: number;
  height: number;
  hit: number;
}

function loadSettings(): HexBoardSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): HexBoardStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return reduced;
}

function centerIndex(size: number): number {
  const mid = Math.floor((size - 1) / 2);
  return mid * size + mid;
}

function startNotice(side: Side): Notice {
  if (side === 'first') {
    return { text: '新对局开始：你执先手（星蓝），连通左右两边即获胜', tone: 'info' };
  }
  return { text: '新对局开始：你执后手（霞金），电脑先行，连通上下两边即获胜', tone: 'info' };
}

function describeStatus(state: HexEngine, humanPlayer: Player): string {
  if (state.status === 'won' && state.winner !== null) {
    const meta = PLAYER_META[state.winner];
    return state.winner === humanPlayer
      ? `你赢了 · ${meta.label}连通${meta.goal}`
      : `电脑获胜 · ${meta.label}连通${meta.goal}`;
  }
  const meta = PLAYER_META[state.current];
  if (state.current === humanPlayer) return `轮到你 · ${meta.label} · 连通${meta.goal}`;
  return `电脑思考中 · ${meta.label} · 连通${meta.goal}`;
}

function moveCursor(index: number, key: string, size: number): number {
  const r = Math.floor(index / size);
  const q = index - r * size;
  let nq = q;
  let nr = r;
  if (key === 'ArrowLeft') nq = q - 1;
  else if (key === 'ArrowRight') nq = q + 1;
  else if (key === 'ArrowUp') nr = r - 1;
  else if (key === 'ArrowDown') nr = r + 1;
  else return index;
  if (nq < 0 || nq >= size || nr < 0 || nr >= size) return index;
  return nr * size + nq;
}

function ResultEmblem({ kind }: { kind: GameResult }) {
  return (
    <svg viewBox="0 0 64 64" className="hb-emblem" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="28" className={`hb-emblem-ring hb-emblem-ring-${kind}`} />
      <path
        d="M 32 15 L 46.7 23.5 L 46.7 40.5 L 32 49 L 17.3 40.5 L 17.3 23.5 Z"
        className={`hb-emblem-hex hb-emblem-hex-${kind}`}
      />
      {kind === 'win' ? (
        <path
          d="M 32 21 L 35.2 28.8 L 43 32 L 35.2 35.2 L 32 43 L 28.8 35.2 L 21 32 L 28.8 28.8 Z"
          className="hb-emblem-glyph"
        />
      ) : (
        <path d="M 32 22 L 42 32 L 32 42 L 22 32 Z" className="hb-emblem-glyph" />
      )}
    </svg>
  );
}

export function HexBoardApp() {
  const [settings, setSettings] = useState<HexBoardSettings>(loadSettings);
  const [stats, setStats] = useState<HexBoardStats>(loadStats);
  const [engine] = useState(() => new HexEngine(settings.size));
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<Notice>(() => startNotice(settings.side));
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [cursor, setCursor] = useState(() => centerIndex(settings.size));
  const [focused, setFocused] = useState(false);
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [boardBox, setBoardBox] = useState<BoardBox>({ width: 0, height: 0, hit: MIN_HIT_SIZE });

  const reducedMotion = usePrefersReducedMotion();
  const areaRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef(1);
  const settingsRef = useRef(settings);
  const statsRef = useRef(stats);
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      callback();
    }, delay);
    timersRef.current.add(timer);
  }, []);

  // Clear every pending timeout on unmount (game switch / unmount).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const size = engine.size;
  const geometry = useMemo(() => createBoardGeometry(size), [size]);

  // Fit the rhombus board inside the flexible stage area and keep hit targets ≥ 30 px.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const width = area.clientWidth;
      const height = area.clientHeight;
      if (width <= 0 || height <= 0) return;
      const maxWidth = Math.min(width, MAX_BOARD_WIDTH);
      const fittedWidth = Math.max(1, Math.floor(Math.min(maxWidth, height * geometry.aspect)));
      const fittedHeight = Math.max(1, Math.floor(fittedWidth / geometry.aspect));
      const pitchPx = (fittedWidth / geometry.viewWidth) * geometry.cellPitch;
      const hit = Math.max(MIN_HIT_SIZE, Math.ceil(pitchPx + 2));
      setBoardBox((prev) => {
        if (prev.width === fittedWidth && prev.height === fittedHeight && prev.hit === hit) {
          return prev;
        }
        return { width: fittedWidth, height: fittedHeight, hit };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [geometry]);

  useEffect(() => {
    if (!invalid) return;
    const timer = window.setTimeout(() => setInvalid(null), INVALID_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [invalid]);

  const state = engine;
  const lastMove = state.lastMove;
  const humanPlayer = humanPlayerForSide(settings.side);
  const humanTurn = state.status === 'playing' && state.current === humanPlayer;
  const thinking = state.status === 'playing' && state.current !== humanPlayer;
  const finished = state.status === 'won';
  const humanResult = classifyHumanResult(state.status, state.winner, humanPlayer);
  const showOverlay = humanResult !== null && !overlayDismissed;
  const canUndo = state.status === 'playing' && engine.canUndoFor(humanPlayer);
  const record = recordFor(stats, settings.difficulty, settings.side);
  const difficultyLabel = DIFFICULTIES.find((item) => item.id === settings.difficulty)?.label ?? '';
  const statusText = describeStatus(state, humanPlayer);
  const winPath = state.winPath;
  const winSet = new Set(winPath);
  const winPoints = winPath
    .map(
      (index) =>
        `${geometry.cells[index]?.cx.toFixed(3) ?? 0},${geometry.cells[index]?.cy.toFixed(3) ?? 0}`,
    )
    .join(' ');
  const humanMoveCount = engine.history.filter((move) => move.player === humanPlayer).length;
  const aiMoveCount = engine.history.length - humanMoveCount;

  const flashInvalid = useCallback((index: number, text: string) => {
    sound.play('error');
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setInvalid({ index, token });
    setNotice({ text, tone: 'error' });
  }, []);

  const recordFinished = useCallback((finalStatus: GameStatus, winner: Player | null) => {
    const side = settingsRef.current.side;
    const outcome = classifyHumanResult(finalStatus, winner, humanPlayerForSide(side));
    if (!outcome) return;
    const nextStats = recordResult(statsRef.current, settingsRef.current.difficulty, side, outcome);
    statsRef.current = nextStats;
    setStats(nextStats);
    store.set('stats', nextStats);
  }, []);

  const performMove = useCallback(
    (index: number, mover: Player): boolean => {
      const outcome = engine.place(index);
      if (!outcome) {
        sound.play('error');
        return false;
      }
      const currentSide = settingsRef.current.side;
      const currentHuman = humanPlayerForSide(currentSide);
      const wasHuman = mover === currentHuman;
      const who = wasHuman ? '你' : '电脑';
      const meta = PLAYER_META[mover];
      const coord = cellName(index, engine.size);
      setInvalid(null);
      setHovered(null);

      if (outcome.status === 'won' && outcome.winner !== null) {
        const result = classifyHumanResult(outcome.status, outcome.winner, currentHuman);
        recordFinished(outcome.status, outcome.winner);
        const winnerMeta = PLAYER_META[outcome.winner];
        if (result === 'win') {
          setNotice({
            text: `你赢了！${winnerMeta.label}在 ${coord} 落子，连通${winnerMeta.goal}两边`,
            tone: 'good',
          });
          schedule(() => sound.play('match'), 80);
          schedule(() => sound.play('win'), 260);
        } else {
          setNotice({
            text: `电脑获胜：${winnerMeta.label}在 ${coord} 落子，连通${winnerMeta.goal}两边`,
            tone: 'warn',
          });
          schedule(() => sound.play('lose'), 220);
        }
        setOverlayDismissed(false);
      } else {
        setNotice({
          text: `${who}在 ${coord} 落下${meta.label}棋子${wasHuman ? '，轮到电脑' : '，轮到你'}`,
          tone: 'info',
        });
        sound.play(wasHuman ? 'tick' : 'move');
      }

      setVersion((value) => value + 1);
      return true;
    },
    [engine, recordFinished, schedule],
  );

  const restartGame = useCallback(() => {
    sound.play('click');
    const current = settingsRef.current;
    engine.reset(current.size);
    setInvalid(null);
    setHovered(null);
    setOverlayDismissed(false);
    setCursor(centerIndex(current.size));
    setNotice(startNotice(current.side));
    setVersion((value) => value + 1);
  }, [engine]);

  const changeDifficulty = useCallback((difficulty: Difficulty) => {
    sound.play('click');
    if (settingsRef.current.difficulty === difficulty) return;
    const next: HexBoardSettings = { ...settingsRef.current, difficulty };
    settingsRef.current = next;
    setSettings(next);
    store.set('settings', next);
    const label = DIFFICULTIES.find((item) => item.id === difficulty)?.label ?? '';
    setNotice({ text: `难度已切换为「${label}」，立即生效`, tone: 'info' });
  }, []);

  const changeSide = useCallback(
    (side: Side) => {
      sound.play('click');
      if (settingsRef.current.side === side) return;
      const next: HexBoardSettings = { ...settingsRef.current, side };
      settingsRef.current = next;
      setSettings(next);
      store.set('settings', next);
      engine.reset(next.size);
      setInvalid(null);
      setHovered(null);
      setOverlayDismissed(false);
      setCursor(centerIndex(next.size));
      setNotice({
        text:
          side === 'first'
            ? '已切换为执先（星蓝 · 连通左右），新对局开始'
            : '已切换为执后（霞金 · 连通上下），电脑先行',
        tone: 'info',
      });
      setVersion((value) => value + 1);
    },
    [engine],
  );

  const changeSize = useCallback(
    (nextSize: BoardSize) => {
      sound.play('click');
      if (settingsRef.current.size === nextSize) return;
      const next: HexBoardSettings = { ...settingsRef.current, size: nextSize };
      settingsRef.current = next;
      setSettings(next);
      store.set('settings', next);
      engine.reset(nextSize);
      setInvalid(null);
      setHovered(null);
      setOverlayDismissed(false);
      setCursor(centerIndex(nextSize));
      setNotice({ text: `棋盘已切换为 ${nextSize}×${nextSize}，新对局开始`, tone: 'info' });
      setVersion((value) => value + 1);
    },
    [engine],
  );

  const handleUndo = useCallback(() => {
    const player = humanPlayerForSide(settingsRef.current.side);
    if (!engine.canUndoFor(player)) return;
    const removed = engine.undoToBeforeLastMoveOf(player);
    if (removed <= 0) return;
    setInvalid(null);
    setHovered(null);
    setOverlayDismissed(false);
    sound.play('click');
    setNotice({ text: '已悔棋，回到你上一步之前，重新落子', tone: 'info' });
    setVersion((value) => value + 1);
  }, [engine]);

  const openRules = useCallback(() => {
    sound.play('click');
    setRulesOpen(true);
  }, []);

  const closeRules = useCallback(() => {
    sound.play('click');
    setRulesOpen(false);
    boardRef.current?.focus({ preventScroll: true });
  }, []);

  // AI turn: wait for the board to settle, then compute and place. The effect re-runs on
  // each version bump; cleanup cancels pending AI timers on undo, restart, side/size switch
  // or unmount.
  useEffect(() => {
    if (engine.status !== 'playing') return;
    const currentHuman = humanPlayerForSide(settingsRef.current.side);
    if (engine.current === currentHuman) return;
    let cancelled = false;
    const delay = AI_DELAY_MS[settingsRef.current.difficulty];
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const current = engine;
      if (current.status !== 'playing') return;
      const humanNow = humanPlayerForSide(settingsRef.current.side);
      if (current.current === humanNow) return;
      const move = chooseMove(
        current.board,
        current.size,
        current.current,
        settingsRef.current.difficulty,
        { random: Math.random },
      );
      if (move === null || cancelled) return;
      performMove(move, current.current);
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [version, engine, performMove]);

  const handleCell = (index: number) => {
    boardRef.current?.focus({ preventScroll: true });
    setCursor(index);
    const current = engine;
    const currentHuman = humanPlayerForSide(settingsRef.current.side);
    if (current.status !== 'playing') {
      flashInvalid(index, '对局已结束，点击「新局」或「再来一局」');
      return;
    }
    if (current.current !== currentHuman) {
      flashInvalid(index, '电脑正在思考，请稍候');
      return;
    }
    const value = current.board[index] ?? EMPTY;
    if (value !== EMPTY) {
      const owner = value === currentHuman ? '你' : '电脑';
      flashInvalid(
        index,
        `${cellName(index, current.size)} 已经有${owner}的${PLAYER_META[value as Player].label}棋子了`,
      );
      return;
    }
    setInvalid(null);
    performMove(index, currentHuman);
  };

  const showGhost = hovered !== null && humanTurn && state.board[hovered] === EMPTY;

  const describeCell = (cell: (typeof geometry.cells)[number]): string => {
    const name = cellName(cell.index, size);
    const value = state.board[cell.index] ?? EMPTY;
    if (value === FIRST_PLAYER) return `${name}，星蓝棋子`;
    if (value === SECOND_PLAYER) return `${name}，霞金棋子`;
    return humanTurn ? `${name}，空位，可落子` : `${name}，空位`;
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const isButton = target?.tagName === 'BUTTON';
    if (rulesOpen) {
      if (event.key === 'Escape' || event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        closeRules();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (showOverlay) {
        setOverlayDismissed(true);
      } else if (hovered !== null) {
        setHovered(null);
      }
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      restartGame();
      return;
    }
    if (event.key === 'h' || event.key === 'H') {
      event.preventDefault();
      openRules();
      return;
    }
    if (event.key === 'u' || event.key === 'U') {
      event.preventDefault();
      handleUndo();
      return;
    }
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      boardRef.current?.focus({ preventScroll: true });
      setCursor((prev) => moveCursor(prev, event.key, size));
      return;
    }
    if (isButton && (event.key === 'Enter' || event.key === ' ')) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) handleCell(cursor);
    }
  };

  const turnClass = finished ? 'done' : state.current === FIRST_PLAYER ? 'p1' : 'p2';

  return (
    <div className="hb-root" data-testid="hex-board-root" onKeyDown={handleKeyDown}>
      <div className="hb-shell">
        <div className="hb-panel">
          <div className="hb-head">
            <div className="hb-brand">
              <h1 className="hb-title">六角棋</h1>
              <span className="hb-subtitle">HEX</span>
            </div>
            <div
              className="hb-stats"
              data-testid="hb-stats"
              title="当前难度与先后手的人机战绩（自动保存）"
            >
              <span className="hb-stat hb-stat-win">
                胜 <b data-testid="hb-stat-wins">{record.wins}</b>
              </span>
              <span className="hb-stat hb-stat-loss">
                负 <b data-testid="hb-stat-losses">{record.losses}</b>
              </span>
              <span className="hb-stat hb-stat-extra">
                局 <b data-testid="hb-stat-games">{stats.gamesPlayed}</b>
              </span>
              <span className="hb-stat hb-stat-extra">
                连胜 <b data-testid="hb-stat-streak">{stats.currentStreak}</b>
              </span>
              <span className="hb-stat hb-stat-extra">
                最佳 <b data-testid="hb-stat-best">{stats.bestStreak}</b>
              </span>
            </div>
          </div>

          <div className="hb-controls">
            <div className="hb-seg" role="group" aria-label="电脑难度">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`hb-difficulty-${item.id}`}
                  title={item.hint}
                  aria-pressed={settings.difficulty === item.id}
                  onClick={() => changeDifficulty(item.id)}
                  className={`hb-seg-btn${settings.difficulty === item.id ? ' hb-seg-btn-active' : ''}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="hb-undo"
              className="hb-btn"
              disabled={!canUndo}
              onClick={handleUndo}
            >
              悔棋
            </button>
            <button
              type="button"
              data-testid="hb-restart"
              className="hb-btn hb-btn-primary"
              onClick={restartGame}
            >
              新局
            </button>
            <button
              type="button"
              data-testid="hb-rules-toggle"
              aria-expanded={rulesOpen}
              aria-controls="hb-rules-panel"
              className="hb-btn"
              onClick={openRules}
            >
              规则
            </button>
          </div>

          <div className="hb-controls hb-controls-sub">
            <div className="hb-seg hb-seg-side" role="group" aria-label="先后手选择">
              <button
                type="button"
                data-testid="hb-side-first"
                aria-pressed={settings.side === 'first'}
                onClick={() => changeSide('first')}
                className={`hb-seg-btn hb-seg-side-btn${settings.side === 'first' ? ' hb-seg-btn-active hb-seg-side-first' : ''}`}
              >
                <i className="hb-side-dot hb-side-dot-p1" aria-hidden="true" />
                执先 · 左右
              </button>
              <button
                type="button"
                data-testid="hb-side-second"
                aria-pressed={settings.side === 'second'}
                onClick={() => changeSide('second')}
                className={`hb-seg-btn hb-seg-side-btn${settings.side === 'second' ? ' hb-seg-btn-active hb-seg-side-second' : ''}`}
              >
                <i className="hb-side-dot hb-side-dot-p2" aria-hidden="true" />
                执后 · 上下
              </button>
            </div>
            <div className="hb-seg hb-seg-size" role="group" aria-label="棋盘大小">
              {BOARD_SIZES.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-testid={`hb-size-${item}`}
                  aria-pressed={settings.size === item}
                  onClick={() => changeSize(item)}
                  className={`hb-seg-btn hb-seg-size-btn${settings.size === item ? ' hb-seg-btn-active' : ''}`}
                >
                  {item}×{item}
                </button>
              ))}
            </div>
          </div>

          <div className="hb-status-row">
            <span className={`hb-turn-dot hb-turn-${turnClass}`} aria-hidden="true" />
            <span className="hb-status" data-testid="hb-status" aria-live="polite">
              {statusText}
            </span>
            {thinking && (
              <span className="hb-thinking" data-testid="hb-thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            {finished && overlayDismissed && (
              <button
                type="button"
                data-testid="hb-show-result"
                className="hb-btn hb-btn-small"
                onClick={() => {
                  sound.play('click');
                  setOverlayDismissed(false);
                }}
              >
                查看结算
              </button>
            )}
          </div>
        </div>

        <div className="hb-main">
          <div ref={areaRef} className="hb-board-area">
            {boardBox.width > 0 && (
              <div
                ref={boardRef}
                className="hb-board"
                style={{ width: boardBox.width, height: boardBox.height }}
                tabIndex={0}
                role="group"
                aria-label={`六角棋棋盘，${size}×${size}，${statusText}`}
                data-testid="hb-board"
                data-size={size}
                data-status={state.status}
                data-turn={state.current === FIRST_PLAYER ? 'p1' : 'p2'}
                data-human={settings.side}
                data-thinking={thinking ? 'true' : 'false'}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              >
                <svg
                  className="hb-svg"
                  viewBox={`0 0 ${geometry.viewWidth.toFixed(3)} ${geometry.viewHeight.toFixed(3)}`}
                  aria-hidden="true"
                  focusable="false"
                >
                  <defs>
                    <linearGradient id="hb-board-grad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" style={{ stopColor: 'var(--hb-board-1)' }} />
                      <stop offset="0.55" style={{ stopColor: 'var(--hb-board-2)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--hb-board-3)' }} />
                    </linearGradient>
                    <linearGradient id="hb-cell-grad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" style={{ stopColor: 'var(--hb-cell-1)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--hb-cell-2)' }} />
                    </linearGradient>
                    <radialGradient id="hb-p1-grad" cx="34%" cy="28%" r="82%">
                      <stop offset="0" style={{ stopColor: 'var(--hb-p1-1)' }} />
                      <stop offset="0.42" style={{ stopColor: 'var(--hb-p1-2)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--hb-p1-3)' }} />
                    </radialGradient>
                    <radialGradient id="hb-p2-grad" cx="34%" cy="28%" r="82%">
                      <stop offset="0" style={{ stopColor: 'var(--hb-p2-1)' }} />
                      <stop offset="0.42" style={{ stopColor: 'var(--hb-p2-2)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--hb-p2-3)' }} />
                    </radialGradient>
                  </defs>

                  <rect
                    x="0"
                    y="0"
                    width={geometry.viewWidth}
                    height={geometry.viewHeight}
                    rx="0.85"
                    fill="url(#hb-board-grad)"
                    className="hb-board-plate"
                  />

                  <g className="hb-stars" aria-hidden="true">
                    {STAR_LINES.map(([from, to], index) => {
                      const a = STARS[from]!;
                      const b = STARS[to]!;
                      return (
                        <line
                          key={`star-line-${index}`}
                          x1={a.x * geometry.viewWidth}
                          y1={a.y * geometry.viewHeight}
                          x2={b.x * geometry.viewWidth}
                          y2={b.y * geometry.viewHeight}
                        />
                      );
                    })}
                    {STARS.map((star, index) => (
                      <circle
                        key={`star-${index}`}
                        cx={star.x * geometry.viewWidth}
                        cy={star.y * geometry.viewHeight}
                        r={star.r}
                        style={{ opacity: star.o }}
                      />
                    ))}
                  </g>

                  <g className="hb-cells" aria-hidden="true">
                    {geometry.cells.map((cell) => (
                      <path
                        key={cell.index}
                        d={cell.outline}
                        className={`hb-cell${cell.onLeft || cell.onRight ? ' hb-cell-side-p1' : ''}${cell.onTop || cell.onBottom ? ' hb-cell-side-p2' : ''}`}
                        fill="url(#hb-cell-grad)"
                      />
                    ))}
                  </g>

                  <g className="hb-bands hb-bands-p1" aria-hidden="true">
                    <path d={geometry.edgePaths.left} className="hb-band" data-edge="left" />
                    <path d={geometry.edgePaths.right} className="hb-band" data-edge="right" />
                  </g>
                  <g className="hb-bands hb-bands-p2" aria-hidden="true">
                    <path d={geometry.edgePaths.top} className="hb-band" data-edge="top" />
                    <path d={geometry.edgePaths.bottom} className="hb-band" data-edge="bottom" />
                  </g>

                  <g className="hb-pieces" aria-hidden="true">
                    {geometry.cells.map((cell) => {
                      const owner = state.board[cell.index] ?? EMPTY;
                      if (owner === EMPTY) return null;
                      const isLast = lastMove?.index === cell.index;
                      const isWin = winSet.has(cell.index);
                      return (
                        <g
                          key={cell.index}
                          className={`hb-piece hb-piece-p${owner}${isLast ? ' hb-piece-last' : ''}${isWin ? ' hb-piece-win' : ''}`}
                          data-testid={`hb-piece-${cell.index}`}
                          data-player={owner}
                        >
                          <path d={cell.pieceShadow} className="hb-piece-shadow" />
                          <path
                            d={cell.piece}
                            className="hb-piece-body"
                            fill={owner === FIRST_PLAYER ? 'url(#hb-p1-grad)' : 'url(#hb-p2-grad)'}
                          />
                          <path d={cell.facet} className="hb-piece-facet" />
                          <g transform={`translate(${cell.cx.toFixed(4)} ${cell.cy.toFixed(4)})`}>
                            <path
                              d={owner === FIRST_PLAYER ? P1_GLYPH : P2_GLYPH}
                              className="hb-piece-glyph"
                            />
                            {owner === SECOND_PLAYER && (
                              <circle r="0.055" className="hb-piece-core" />
                            )}
                          </g>
                        </g>
                      );
                    })}
                  </g>

                  {winPath.length > 1 && state.winner !== null && (
                    <g className={`hb-win-path hb-win-p${state.winner}`} aria-hidden="true">
                      <polyline points={winPoints} className="hb-win-glow" />
                      <polyline points={winPoints} className="hb-win-line" />
                    </g>
                  )}

                  <g className="hb-markers" aria-hidden="true">
                    {lastMove && (
                      <path
                        d={geometry.cells[lastMove.index]?.outline}
                        className={`hb-last-ring hb-last-p${lastMove.player}`}
                      />
                    )}
                    {showGhost && hovered !== null && geometry.cells[hovered] && (
                      <>
                        <path
                          d={geometry.cells[hovered]!.outline}
                          className={`hb-hover-outline hb-hover-p${humanPlayer}`}
                        />
                        <path
                          d={geometry.cells[hovered]!.piece}
                          className={`hb-ghost hb-ghost-p${humanPlayer}`}
                        />
                      </>
                    )}
                    {invalid && geometry.cells[invalid.index] && (
                      <path
                        key={`invalid-${invalid.token}`}
                        d={geometry.cells[invalid.index]!.outline}
                        className="hb-invalid-ring"
                      />
                    )}
                    {focused && geometry.cells[cursor] && (
                      <path d={geometry.cells[cursor]!.outline} className="hb-cursor-ring" />
                    )}
                  </g>
                </svg>

                <div className="hb-hits" onMouseLeave={() => setHovered(null)}>
                  {geometry.cells.map((cell) => {
                    const value = state.board[cell.index] ?? EMPTY;
                    const stateName =
                      value !== EMPTY
                        ? value === humanPlayer
                          ? 'own'
                          : 'ai'
                        : humanTurn
                          ? 'legal'
                          : 'idle';
                    return (
                      <button
                        key={cell.index}
                        type="button"
                        tabIndex={-1}
                        data-testid={`hb-cell-${cell.index}`}
                        data-index={cell.index}
                        data-q={cell.q}
                        data-r={cell.r}
                        data-cell={value === EMPTY ? 'empty' : value === FIRST_PLAYER ? 'p1' : 'p2'}
                        data-state={stateName}
                        className={`hb-hit hb-hit-${stateName}`}
                        style={{
                          left: `${((cell.cx / geometry.viewWidth) * 100).toFixed(4)}%`,
                          top: `${((cell.cy / geometry.viewHeight) * 100).toFixed(4)}%`,
                          width: boardBox.hit,
                          height: boardBox.hit,
                        }}
                        aria-label={describeCell(cell)}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() => setHovered(cell.index)}
                        onClick={() => handleCell(cell.index)}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {showOverlay && humanResult && state.winner !== null && (
              <div className="hb-result-backdrop" role="presentation">
                <div
                  className={`hb-result hb-result-${humanResult}`}
                  role="dialog"
                  aria-modal="true"
                  aria-label="对局结果"
                  data-testid="hb-result"
                  data-result={humanResult}
                >
                  {humanResult === 'win' && !reducedMotion && (
                    <div className="hb-confetti" aria-hidden="true">
                      {Array.from({ length: CONFETTI_COUNT }, (_, index) => (
                        <span
                          key={index}
                          className={`hb-confetti-piece hb-confetti-${index % 3}`}
                          style={
                            {
                              '--hb-cx': `${(index * 37 + 7) % 100}%`,
                              '--hb-cd': `${(index % 5) * 0.11}s`,
                              '--hb-cr': `${(index * 53) % 360}deg`,
                            } as CSSProperties
                          }
                        />
                      ))}
                    </div>
                  )}
                  <div className="hb-result-emblem" aria-hidden="true">
                    <ResultEmblem kind={humanResult} />
                  </div>
                  <h2 className="hb-result-title" data-testid="hb-result-title">
                    {humanResult === 'win' ? '你赢了！' : '电脑获胜'}
                  </h2>
                  <p className="hb-result-sub" data-testid="hb-result-reason">
                    {PLAYER_META[state.winner].label}棋子连通{PLAYER_META[state.winner].goal}
                    两边 · 第 {engine.history.length} 手取胜
                  </p>
                  <div className="hb-result-steps" data-testid="hb-result-steps">
                    <span>
                      共 <b>{engine.history.length}</b> 手
                    </span>
                    <i aria-hidden="true" />
                    <span>
                      你 <b>{humanMoveCount}</b> 手
                    </span>
                    <i aria-hidden="true" />
                    <span>
                      电脑 <b>{aiMoveCount}</b> 手
                    </span>
                  </div>
                  <p className="hb-result-meta" data-testid="hb-result-stats">
                    {difficultyLabel}难度 · {settings.side === 'first' ? '执先' : '执后'} · 本项{' '}
                    {record.wins} 胜 {record.losses} 负
                    <br />
                    总对局 {stats.gamesPlayed} · 当前连胜 {stats.currentStreak} · 最佳连胜{' '}
                    {stats.bestStreak}
                  </p>
                  <div className="hb-result-actions">
                    <button
                      type="button"
                      data-testid="hb-result-again"
                      className="hb-result-primary"
                      onClick={restartGame}
                    >
                      再来一局
                    </button>
                    <button
                      type="button"
                      data-testid="hb-result-view"
                      className="hb-result-secondary"
                      onClick={() => {
                        sound.play('click');
                        setOverlayDismissed(true);
                      }}
                    >
                      查看棋盘
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="hb-footer">
            <p
              className={`hb-notice hb-notice-${notice.tone}`}
              role="status"
              aria-live="polite"
              data-testid="hb-notice"
            >
              {notice.text}
            </p>
            <div className="hb-legend" aria-label="目标边图例">
              <span className="hb-legend-item hb-legend-p1">
                <i className="hb-legend-bar" aria-hidden="true" />
                星蓝 · 连通左右
              </span>
              <span className="hb-legend-item hb-legend-p2">
                <i className="hb-legend-bar" aria-hidden="true" />
                霞金 · 连通上下
              </span>
            </div>
            <p className="hb-hint">点空六边形落子 · 方向键 + Enter · U 悔棋 · R 新局 · H 规则</p>
          </div>
        </div>
      </div>

      {rulesOpen && (
        <div className="hb-modal-backdrop" role="presentation">
          <div
            id="hb-rules-panel"
            className="hb-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hb-rules-title"
            data-testid="hb-rules-panel"
          >
            <div className="hb-dialog-head">
              <h2 id="hb-rules-title">六角棋规则</h2>
              <button
                type="button"
                className="hb-dialog-close"
                onClick={closeRules}
                aria-label="关闭规则"
                data-testid="hb-rules-close"
                autoFocus
              >
                ×
              </button>
            </div>
            <div className="hb-rules-body">
              <section>
                <h3>棋盘与目标</h3>
                <p>
                  六角棋（Hex）在菱形六边形棋盘上进行，可选 7×7、9×9 或
                  11×11。双方轮流在任意空六边形落下一枚棋子，相邻只按六边形的 6
                  个共边方向计算（只碰到尖角不算相连）。
                </p>
                <p>
                  <b>星蓝（先手）</b>的目标是连通<b>左、右</b>两边；<b>霞金（后手）</b>的目标是连通
                  <b>上、下</b>
                  两边。棋盘四周的发光色带标出了双方的目标边。先把自己的两边连成一体者获胜。
                </p>
              </section>
              <section>
                <h3>没有平局</h3>
                <p>
                  六角棋不存在平局：棋盘填满之前或填满之时，必有一方已经连通。本作也不会出现双方同时连通的局面。
                </p>
              </section>
              <section>
                <h3>先后手与公平</h3>
                <ul>
                  <li>
                    你可以自由选择<b>执先</b>（星蓝，连通左右）或<b>执后</b>
                    （霞金，连通上下），电脑执另一方。
                  </li>
                  <li>
                    执先的星蓝固定先落第一子；执后时电脑会先落子，你随后应手。你随时可以切换先后手，对局会重新开始。
                  </li>
                  <li>
                    本作不含 Swap /
                    交换规则；先后手优势通过「可自由选择执先或执后」来平衡，电脑在执先与执后两种局面下都会正常应手。
                  </li>
                </ul>
              </section>
              <section>
                <h3>操作与结算</h3>
                <ul>
                  <li>点击 / 触摸任意空六边形落子；鼠标悬停或键盘光标会显示半透明预览棋子。</li>
                  <li>最后一次落子以高亮圆环标出；获胜时，连通的整条路径会以发光连线高亮。</li>
                  <li>
                    悔棋：回到你上一步落子之前（若电脑正在思考，也会取消这次思考）。对局结束后不可悔棋，可点击结算弹窗的「查看棋盘」查看获胜连线。
                  </li>
                  <li>
                    键盘：方向键在六边形间移动光标（左 / 右 / 上 / 下沿棋盘轴移动），Enter
                    或空格落子，U 悔棋，R 新局，H 规则，Esc 关闭面板或隐藏结算。
                  </li>
                  <li>
                    点击已有棋子的格子或电脑思考中的格子不会落子，会给出文字提示与红色闪烁标记。
                  </li>
                </ul>
              </section>
              <section>
                <h3>电脑难度</h3>
                <ul>
                  {DIFFICULTIES.map((item) => (
                    <li key={item.id}>
                      <b>{item.label}</b>：{item.hint}
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h3>战绩（自动保存）</h3>
                <div className="hb-records" data-testid="hb-records">
                  {DIFFICULTY_IDS.map((difficulty) => {
                    const label =
                      DIFFICULTIES.find((item) => item.id === difficulty)?.label ?? difficulty;
                    return (
                      <div className="hb-record-row" key={difficulty}>
                        <span className="hb-record-diff">{label}</span>
                        {SIDE_IDS.map((side) => {
                          const entry = recordFor(stats, difficulty, side);
                          return (
                            <span
                              key={side}
                              className="hb-record-cell"
                              data-testid={`hb-record-${difficulty}-${side}`}
                            >
                              {side === 'first' ? '执先' : '执后'} {entry.wins} 胜 {entry.losses} 负
                            </span>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                <p className="hb-record-total" data-testid="hb-record-total">
                  总对局 {stats.gamesPlayed} · 当前连胜 {stats.currentStreak} · 最佳连胜{' '}
                  {stats.bestStreak}
                </p>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
