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
  NORTH,
  NORTH_STORE,
  PITS_PER_SIDE,
  SOUTH,
  SOUTH_PITS,
  SOUTH_STORE,
  createInitialState,
  pitColumn,
  pitOwner,
  simulateMove,
  type BoardState,
  type MoveResult,
  type Player,
} from './engine';
import {
  classifyHumanResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type GameResult,
  type MancalaSettings,
  type MancalaStats,
} from './persistence';
import './styles.css';

const store = storage.game('mancala');

/** Visible thinking delay before the computer answers, longer on harder levels. */
const AI_DELAY_MS: Record<Difficulty, number> = { easy: 380, normal: 480, hard: 560 };
const MAX_BOARD_WIDTH = 640;
const MAX_GEMS_PIT = 9;
const MAX_GEMS_STORE = 12;
const INVALID_FLASH_MS = 460;
const SOW_STEP_MS = 95;
const FAST_SOW_STEP_MS = 32;
const CAPTURE_PAUSE_MS = 150;
const FAST_CAPTURE_PAUSE_MS = 60;
const CAPTURE_FLASH_MS = 300;
const FAST_CAPTURE_FLASH_MS = 110;
const EXTRA_HOLD_MS = 260;
const FAST_EXTRA_HOLD_MS = 90;
const CONFETTI_COUNT = 14;

function loadSettings(): MancalaSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): MancalaStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function playerLabel(player: Player): string {
  return player === SOUTH ? '你' : '电脑';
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

interface AnimState {
  result: MoveResult;
  baseRing: readonly number[];
  frame: number;
  stage: 'sowing' | 'capture';
  token: number;
}

interface Notice {
  text: string;
  tone: 'info' | 'good' | 'warn' | 'error';
}

interface MoveLogEntry {
  player: Player;
  pit: number;
  column: number;
  stones: number;
  captured: number;
  extraTurn: boolean;
  finished: boolean;
}

interface InvalidFlash {
  ring: number;
  token: number;
}

function GemCluster({
  count,
  owner,
  fresh = false,
  max = MAX_GEMS_PIT,
}: {
  count: number;
  owner: Player;
  fresh?: boolean;
  max?: number;
}) {
  const shown = Math.min(Math.max(0, Math.floor(count)), max);
  if (shown <= 0) return null;
  return (
    <span className="mnc-gems" aria-hidden="true">
      {Array.from({ length: shown }, (_, index) => (
        <span
          key={index}
          className={`mnc-gem mnc-gem-${owner}${fresh && index === shown - 1 ? ' mnc-gem-fresh' : ''}`}
        />
      ))}
    </span>
  );
}

function EmblemGem() {
  return (
    <svg viewBox="0 0 64 64" className="mnc-emblem-svg" aria-hidden="true" focusable="false">
      <path d="M20 9 H44 L59 26 L32 57 L5 26 Z" className="mnc-emblem-body" />
      <path
        d="M20 9 L26 26 L5 26 Z M44 9 L38 26 L59 26 Z M26 26 L38 26 L32 57 Z"
        className="mnc-emblem-facet"
      />
      <path d="M20 9 H44 L38 26 H26 Z" className="mnc-emblem-top" />
    </svg>
  );
}

function describeLastMove(entry: MoveLogEntry | null): string {
  if (!entry) return '上一步：尚未落子';
  const parts = [`${playerLabel(entry.player)} 第 ${entry.column} 坑 ×${entry.stones}`];
  if (entry.captured > 0) parts.push(`捕获 ${entry.captured} 颗`);
  if (entry.extraTurn) parts.push('额外回合');
  if (entry.finished) parts.push('对局结束');
  return `上一步：${parts.join(' · ')}`;
}

function formatLogEntry(entry: MoveLogEntry, index: number): string {
  const extras: string[] = [];
  if (entry.captured > 0) extras.push(`捕 ${entry.captured}`);
  if (entry.extraTurn) extras.push('加手');
  if (entry.finished) extras.push('终局');
  const suffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : '';
  return `${index}. ${playerLabel(entry.player)} 第 ${entry.column} 坑 ×${entry.stones}${suffix}`;
}

export function MancalaApp() {
  const [board, setBoard] = useState<BoardState>(createInitialState);
  const [settings, setSettings] = useState<MancalaSettings>(loadSettings);
  const [stats, setStats] = useState<MancalaStats>(loadStats);
  const [anim, setAnim] = useState<AnimState | null>(null);
  const [notice, setNotice] = useState<Notice>({
    text: '你先手：点击下方己方有石子的棋坑开始播撒',
    tone: 'info',
  });
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [cursor, setCursor] = useState(0);
  const [lastMove, setLastMove] = useState<MoveLogEntry | null>(null);
  const [history, setHistory] = useState<MoveLogEntry[]>([]);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [boardSize, setBoardSize] = useState({ width: 0, height: 0 });

  const reducedMotion = usePrefersReducedMotion();
  const areaRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef(1);
  const statsRef = useRef(stats);
  const settingsRef = useRef(settings);
  const reducedMotionRef = useRef(reducedMotion);

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  // Keep the board as large as the flexible stage allows, in either orientation.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const width = area.clientWidth;
      const height = area.clientHeight;
      if (width <= 0 || height <= 0) return;
      const aspect = width < 520 ? 1.8 : 2.15;
      const nextWidth = Math.max(1, Math.floor(Math.min(width, height * aspect, MAX_BOARD_WIDTH)));
      const nextHeight = Math.max(1, Math.floor(nextWidth / aspect));
      setBoardSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!invalid) return;
    const timer = window.setTimeout(() => setInvalid(null), INVALID_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [invalid]);

  const commitMove = useCallback((result: MoveResult) => {
    const nextState = result.state;
    const finished = nextState.status === 'finished';
    const entry: MoveLogEntry = {
      player: result.player,
      pit: result.pit,
      column: pitColumn(result.pit) ?? 0,
      stones: result.stones,
      captured: result.capturedStones,
      extraTurn: result.extraTurn,
      finished,
    };
    setBoard(nextState);
    setAnim(null);
    setInvalid(null);
    setLastMove(entry);
    setHistory((prev) => [...prev, entry]);

    if (finished) {
      const outcome = classifyHumanResult(nextState.winner);
      if (outcome) {
        const nextStats = recordResult(statsRef.current, settingsRef.current.difficulty, outcome);
        statsRef.current = nextStats;
        setStats(nextStats);
        store.set('stats', nextStats);
      }
      setOverlayDismissed(false);
      const title = outcome === 'win' ? '你赢了！' : outcome === 'loss' ? '电脑获胜' : '平局';
      setNotice({
        text: `对局结束：${title}`,
        tone: outcome === 'win' ? 'good' : outcome === 'loss' ? 'warn' : 'info',
      });
      sound.play(outcome === 'win' ? 'win' : outcome === 'loss' ? 'lose' : 'clear');
      return;
    }
    if (result.extraTurn) {
      setNotice({
        text:
          result.player === SOUTH
            ? '最后一颗落入你的仓库，额外回合！再播一次'
            : '电脑最后一颗落入仓库，获得额外回合',
        tone: 'good',
      });
      sound.play('powerup');
      return;
    }
    if (result.capturedStones > 0) {
      setNotice({
        text: `捕获 ${result.capturedStones} 颗石子，全部收入${result.player === SOUTH ? '你的' : '电脑的'}仓库！`,
        tone: 'good',
      });
      return;
    }
    setNotice({ text: result.player === SOUTH ? '轮到电脑思考…' : '轮到你播撒', tone: 'info' });
  }, []);

  const startMove = useCallback(
    (result: MoveResult) => {
      setInvalid(null);
      setNotice({
        text: `${playerLabel(result.player)}播撒第 ${pitColumn(result.pit) ?? '?'} 坑（${result.stones} 颗）…`,
        tone: 'info',
      });
      if (reducedMotionRef.current) {
        if (result.capturedStones > 0) sound.play('hit');
        commitMove(result);
        return;
      }
      sound.play('move');
      const token = tokenRef.current;
      tokenRef.current += 1;
      setAnim({ result, baseRing: board.ring, frame: 0, stage: 'sowing', token });
    },
    [board, commitMove],
  );

  // Drives the stone-by-stone sow animation, capture flash and final commit.
  useEffect(() => {
    if (!anim) return;
    const { result, stage, frame, token } = anim;
    const fast = settings.fastAnimation;
    const total = result.steps.length;

    if (stage === 'sowing') {
      if (frame < total) {
        const base = fast ? FAST_SOW_STEP_MS : SOW_STEP_MS;
        const delay = total > 14 && !fast ? Math.max(58, Math.round(base * 0.72)) : base;
        const timer = window.setTimeout(() => {
          sound.play('tick');
          setAnim((prev) =>
            prev && prev.token === token ? { ...prev, frame: prev.frame + 1 } : prev,
          );
        }, delay);
        return () => window.clearTimeout(timer);
      }
      if (result.capturedStones > 0) {
        const timer = window.setTimeout(
          () => {
            sound.play('hit');
            setAnim((prev) =>
              prev && prev.token === token ? { ...prev, stage: 'capture' } : prev,
            );
          },
          fast ? FAST_CAPTURE_PAUSE_MS : CAPTURE_PAUSE_MS,
        );
        return () => window.clearTimeout(timer);
      }
      const hold = result.extraTurn ? (fast ? FAST_EXTRA_HOLD_MS : EXTRA_HOLD_MS) : fast ? 50 : 120;
      const timer = window.setTimeout(() => commitMove(result), hold);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(
      () => commitMove(result),
      fast ? FAST_CAPTURE_FLASH_MS : CAPTURE_FLASH_MS,
    );
    return () => window.clearTimeout(timer);
  }, [anim, commitMove, settings.fastAnimation]);

  // AI turn: wait for the board to settle, think briefly, then sow the chosen pit.
  useEffect(() => {
    if (anim !== null) return;
    if (board.status !== 'playing' || board.current !== NORTH) return;
    const difficulty = settings.difficulty;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const pit = chooseMove(board, difficulty, { random: Math.random });
      if (pit === null) return;
      const result = simulateMove(board, pit);
      if (!result) return;
      startMove(result);
    }, AI_DELAY_MS[difficulty]);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [anim, board, settings.difficulty, startMove]);

  const flashInvalid = useCallback((ring: number, text: string) => {
    sound.play('error');
    const token = tokenRef.current;
    tokenRef.current += 1;
    setInvalid({ ring, token });
    setNotice({ text, tone: 'error' });
  }, []);

  const handlePit = useCallback(
    (ring: number) => {
      boardRef.current?.focus({ preventScroll: true });
      if (pitOwner(ring) === SOUTH) setCursor(ring);
      if (anim !== null) {
        flashInvalid(ring, '石子还在播撒中，请稍候');
        return;
      }
      if (board.status !== 'playing') {
        flashInvalid(ring, '对局已结束，点击「新局」再来一盘');
        return;
      }
      if (board.current !== SOUTH) {
        flashInvalid(ring, '电脑正在思考，请稍候');
        return;
      }
      if (pitOwner(ring) !== SOUTH) {
        flashInvalid(ring, '只能选下方己方的棋坑播撒');
        return;
      }
      if ((board.ring[ring] ?? 0) <= 0) {
        flashInvalid(ring, '这个坑是空的，换一个有石子的坑');
        return;
      }
      const result = simulateMove(board, ring);
      if (!result) {
        flashInvalid(ring, '这一步不可行');
        return;
      }
      sound.play('select');
      startMove(result);
    },
    [anim, board, flashInvalid, startMove],
  );

  const restartGame = useCallback(() => {
    sound.play('click');
    tokenRef.current += 1;
    setBoard(createInitialState());
    setAnim(null);
    setInvalid(null);
    setCursor(0);
    setLastMove(null);
    setHistory([]);
    setOverlayDismissed(false);
    setNotice({ text: '新对局开始，你先手：点击下方己方有石子的棋坑播撒', tone: 'info' });
  }, []);

  const changeDifficulty = useCallback((difficulty: Difficulty) => {
    sound.play('click');
    if (settingsRef.current.difficulty === difficulty) return;
    const next = { ...settingsRef.current, difficulty };
    settingsRef.current = next;
    setSettings(next);
    store.set('settings', next);
    const label = DIFFICULTIES.find((item) => item.id === difficulty)?.label ?? '';
    setNotice({ text: `难度已切换为「${label}」，立即生效`, tone: 'info' });
  }, []);

  const toggleFastAnimation = useCallback(() => {
    sound.play('click');
    const next = {
      ...settingsRef.current,
      fastAnimation: !settingsRef.current.fastAnimation,
    };
    settingsRef.current = next;
    setSettings(next);
    store.set('settings', next);
  }, []);

  const openRules = useCallback(() => {
    sound.play('click');
    setRulesOpen(true);
  }, []);

  const closeRules = useCallback(() => {
    sound.play('click');
    setRulesOpen(false);
  }, []);

  const toggleRules = useCallback(() => {
    sound.play('click');
    setRulesOpen((prev) => !prev);
  }, []);

  const finished = board.status === 'finished';
  const humanResult: GameResult | null = finished ? classifyHumanResult(board.winner) : null;
  const showResult = finished && humanResult !== null && !overlayDismissed && anim === null;
  const thinking = anim === null && board.status === 'playing' && board.current === NORTH;
  const canPlay = anim === null && board.status === 'playing' && board.current === SOUTH;

  const statusText = finished
    ? humanResult === 'win'
      ? '对局结束 · 你赢了！'
      : humanResult === 'loss'
        ? '对局结束 · 电脑获胜'
        : '对局结束 · 平局'
    : anim !== null
      ? '石子播撒中…'
      : board.current === NORTH
        ? '电脑思考中'
        : '轮到你播撒';

  const displayRing = useMemo(() => {
    if (!anim) return board.ring;
    const ring = [...anim.baseRing];
    ring[anim.result.pit] = 0;
    const placed = anim.stage === 'capture' ? anim.result.steps.length : anim.frame;
    for (let index = 0; index < placed; index += 1) {
      const step = anim.result.steps[index];
      if (step) ring[step.ringIndex] = (ring[step.ringIndex] ?? 0) + 1;
    }
    return ring;
  }, [anim, board.ring]);

  const landingRing =
    anim && anim.stage === 'sowing' && anim.frame > 0
      ? (anim.result.steps[anim.frame - 1]?.ringIndex ?? null)
      : null;
  const landingKey = anim ? `${anim.token}-${anim.frame}` : '';
  const capturing = anim !== null && anim.stage === 'capture';
  const captureOwnRing = capturing
    ? (anim.result.steps[anim.result.steps.length - 1]?.ringIndex ?? null)
    : null;
  const captureOpponentRing = capturing ? anim.result.capturedOpponentPit : null;

  const diffStats = stats.byDifficulty[settings.difficulty];
  const difficultyLabel = DIFFICULTIES.find((item) => item.id === settings.difficulty)?.label ?? '';
  const humanStore = board.ring[SOUTH_STORE] ?? 0;
  const aiStore = board.ring[NORTH_STORE] ?? 0;
  const recentMoves = history.slice(-8);
  const recentOffset = history.length - recentMoves.length;

  const unit = boardSize.width > 0 ? boardSize.width / 8.4 : 40;
  const boardStyle = {
    width: boardSize.width,
    height: boardSize.height,
    '--mnc-gem': `${clamp(Math.round(unit / 4.1), 6, 13)}px`,
    '--mnc-count-font': `${clamp(Math.round(unit / 2.6), 11, 20)}px`,
    '--mnc-store-font': `${clamp(Math.round(unit / 2.2), 14, 26)}px`,
  } as CSSProperties;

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
      if (showResult) {
        event.preventDefault();
        setOverlayDismissed(true);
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
    if (isButton && (event.key === 'Enter' || event.key === ' ')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      setCursor(
        (prev) => (prev + (event.key === 'ArrowLeft' ? PITS_PER_SIDE - 1 : 1)) % PITS_PER_SIDE,
      );
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) handlePit(cursor);
    }
  };

  const renderPit = (ring: number, column: number, row: number, owner: Player) => {
    const count = displayRing[ring] ?? 0;
    const playable = canPlay && owner === SOUTH && count > 0;
    const isLanding = landingRing === ring;
    const isCaptured = captureOwnRing === ring || captureOpponentRing === ring;
    const classes = [
      'mnc-pit',
      `mnc-pit-${owner}`,
      playable ? 'mnc-pit-playable' : '',
      owner === SOUTH && canPlay && count === 0 ? 'mnc-pit-empty' : '',
      owner === SOUTH && cursor === ring ? 'mnc-pit-cursor' : '',
      lastMove && lastMove.pit === ring && !anim ? 'mnc-pit-last' : '',
      isLanding ? 'mnc-pit-landing' : '',
      isCaptured ? 'mnc-pit-captured' : '',
      invalid?.ring === ring ? 'mnc-pit-invalid' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        key={ring}
        type="button"
        tabIndex={-1}
        data-testid={`pit-${ring}`}
        data-ring={ring}
        data-count={count}
        className={classes}
        style={{ gridColumn: column + 1, gridRow: row }}
        aria-label={`${owner === SOUTH ? '己方' : '对手'}第 ${column} 坑，${count} 颗石子${playable ? '，可播撒' : ''}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => handlePit(ring)}
      >
        <span className="mnc-pit-col" aria-hidden="true">
          {column}
        </span>
        <span className="mnc-pit-body">
          {count > 0 ? (
            <GemCluster count={count} owner={owner} fresh={isLanding} />
          ) : (
            <span className="mnc-pit-zero" aria-hidden="true">
              空
            </span>
          )}
        </span>
        {count > 0 && (
          <span
            className={`mnc-count${count > MAX_GEMS_PIT ? ' mnc-count-big' : ''}`}
            aria-hidden="true"
          >
            {count}
          </span>
        )}
        {isLanding && <span key={landingKey} className="mnc-landing-ring" aria-hidden="true" />}
        {invalid?.ring === ring && (
          <span key={`inv-${invalid.token}`} className="mnc-invalid-ring" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <div className="mnc-root" data-testid="mancala-root" onKeyDown={handleKeyDown}>
      <div className="mnc-shell">
        <div className="mnc-panel">
          <div className="mnc-head">
            <div className="mnc-brand">
              <h1 className="mnc-title">播棋</h1>
              <span className="mnc-subtitle">MANCALA · KALAH</span>
            </div>
            <div className="mnc-stats" data-testid="mnc-stats" title="人机历史战绩（自动保存）">
              <span className="mnc-stat mnc-stat-win">
                胜 <b data-testid="mnc-stat-wins">{diffStats.wins}</b>
              </span>
              <span className="mnc-stat mnc-stat-loss">
                负 <b data-testid="mnc-stat-losses">{diffStats.losses}</b>
              </span>
              <span className="mnc-stat mnc-stat-draw">
                平 <b data-testid="mnc-stat-draws">{diffStats.draws}</b>
              </span>
              <span className="mnc-stat mnc-stat-extra">
                局 <b data-testid="mnc-stat-games">{stats.gamesPlayed}</b>
              </span>
              <span className="mnc-stat mnc-stat-extra">
                连胜 <b data-testid="mnc-stat-streak">{stats.currentStreak}</b>
              </span>
              <span className="mnc-stat mnc-stat-extra">
                最佳 <b data-testid="mnc-stat-best">{stats.bestStreak}</b>
              </span>
            </div>
          </div>

          <div className="mnc-controls">
            <div className="mnc-seg" role="group" aria-label="电脑难度">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mnc-difficulty-${item.id}`}
                  title={item.hint}
                  aria-pressed={settings.difficulty === item.id}
                  onClick={() => changeDifficulty(item.id)}
                  className={`mnc-seg-btn${settings.difficulty === item.id ? ' mnc-seg-btn-active' : ''}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="mnc-fast-toggle"
              aria-pressed={settings.fastAnimation}
              onClick={toggleFastAnimation}
              className={`mnc-toggle${settings.fastAnimation ? ' mnc-toggle-on' : ''}`}
              title="缩短逐颗播撒动画"
            >
              <span className="mnc-toggle-dot" aria-hidden="true" />
              快速动画
            </button>
            <button
              type="button"
              data-testid="mnc-rules-toggle"
              aria-expanded={rulesOpen}
              aria-controls="mnc-rules-panel"
              onClick={toggleRules}
              className="mnc-btn"
            >
              规则
            </button>
            <button
              type="button"
              data-testid="mnc-restart"
              onClick={restartGame}
              className="mnc-btn mnc-btn-primary"
            >
              新局
            </button>
          </div>

          <div className="mnc-status-row">
            <span
              className={`mnc-turn-dot mnc-turn-${finished ? 'done' : board.current}`}
              aria-hidden="true"
            />
            <span className="mnc-status" data-testid="mnc-status" aria-live="polite">
              {statusText}
            </span>
            {thinking && (
              <span className="mnc-thinking" data-testid="mnc-thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            <span className="mnc-moves">{history.length} 手</span>
            {finished && overlayDismissed && (
              <button
                type="button"
                data-testid="mnc-show-result"
                className="mnc-btn mnc-btn-small"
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

        <div className="mnc-main">
          <div ref={areaRef} className="mnc-board-area">
            {boardSize.width > 0 && (
              <div
                ref={boardRef}
                className="mnc-board"
                style={boardStyle}
                tabIndex={0}
                role="group"
                aria-label={`播棋棋盘，${statusText}`}
                data-testid="mnc-board"
                data-turn={board.current}
                data-status={board.status}
              >
                <div className="mnc-grid">
                  <div
                    className={`mnc-store mnc-store-north${thinking ? ' mnc-store-active' : ''}`}
                    style={{ gridColumn: 1, gridRow: '1 / span 2' }}
                    data-testid="store-13"
                  >
                    <span className="mnc-store-label">对手仓库</span>
                    <strong className="mnc-store-count" data-testid="north-store-count">
                      {displayRing[NORTH_STORE] ?? 0}
                    </strong>
                    <GemCluster
                      count={displayRing[NORTH_STORE] ?? 0}
                      owner={NORTH}
                      max={MAX_GEMS_STORE}
                    />
                  </div>

                  <div
                    className={`mnc-store mnc-store-south${
                      canPlay ? ' mnc-store-active' : ''
                    }${capturing && anim.result.player === SOUTH ? ' mnc-store-capture' : ''}`}
                    style={{ gridColumn: 8, gridRow: '1 / span 2' }}
                    data-testid="store-6"
                  >
                    <span className="mnc-store-label">你的仓库</span>
                    <strong className="mnc-store-count" data-testid="south-store-count">
                      {displayRing[SOUTH_STORE] ?? 0}
                    </strong>
                    <GemCluster
                      count={displayRing[SOUTH_STORE] ?? 0}
                      owner={SOUTH}
                      max={MAX_GEMS_STORE}
                    />
                  </div>

                  {Array.from({ length: PITS_PER_SIDE }, (_, index) =>
                    renderPit(13 - (index + 1), index + 1, 1, NORTH),
                  )}
                  {SOUTH_PITS.map((ring, index) => renderPit(ring, index + 1, 2, SOUTH))}
                </div>
              </div>
            )}
          </div>

          <div className="mnc-footer">
            <p
              className={`mnc-notice mnc-notice-${notice.tone}`}
              role="status"
              aria-live="polite"
              data-testid="mnc-notice"
            >
              {notice.text}
            </p>
            <p className="mnc-last" data-testid="mnc-last-move">
              {describeLastMove(lastMove)}
            </p>
            {recentMoves.length > 0 && (
              <ol className="mnc-log" data-testid="mnc-log" aria-label="棋谱">
                {recentMoves.map((entry, index) => (
                  <li
                    key={recentOffset + index}
                    className={`mnc-log-item mnc-log-${entry.player}${
                      index === recentMoves.length - 1 ? ' mnc-log-latest' : ''
                    }`}
                  >
                    {formatLogEntry(entry, recentOffset + index + 1)}
                  </li>
                ))}
              </ol>
            )}
            <p className="mnc-hint">点击下方己方棋坑播撒 · ← → 选坑 Enter 确认 · R 新局 · H 规则</p>
          </div>

          {showResult && humanResult && (
            <div className="mnc-result-backdrop" role="presentation">
              <div
                className={`mnc-result mnc-result-${humanResult}`}
                role="dialog"
                aria-modal="true"
                aria-label="对局结果"
                data-testid="mnc-result"
                data-result={humanResult}
              >
                {humanResult === 'win' && !reducedMotion && (
                  <div className="mnc-confetti" aria-hidden="true">
                    {Array.from({ length: CONFETTI_COUNT }, (_, index) => (
                      <span
                        key={index}
                        className={`mnc-confetti-piece mnc-confetti-${index % 3}`}
                        style={
                          {
                            '--mnc-cx': `${(index * 37) % 100}%`,
                            '--mnc-cd': `${(index % 5) * 0.12}s`,
                            '--mnc-cr': `${(index * 53) % 360}deg`,
                          } as CSSProperties
                        }
                      />
                    ))}
                  </div>
                )}
                <div className="mnc-result-emblem" aria-hidden="true">
                  <EmblemGem />
                </div>
                <h2 className="mnc-result-title" data-testid="mnc-result-title">
                  {humanResult === 'win'
                    ? '你赢了！'
                    : humanResult === 'loss'
                      ? '电脑获胜'
                      : '平局'}
                </h2>
                <p className="mnc-result-sub">
                  {humanResult === 'win'
                    ? '你的仓库石子更多，漂亮的胜利！'
                    : humanResult === 'loss'
                      ? '电脑的仓库石子更多，再试一局吧'
                      : '双方仓库石子相同，握手言和'}
                </p>
                <div className="mnc-result-stores" data-testid="mnc-result-stores">
                  <div className="mnc-result-store mnc-result-store-south">
                    <span>你的仓库</span>
                    <b data-testid="mnc-final-human">{humanStore}</b>
                  </div>
                  <span className="mnc-result-vs" aria-hidden="true">
                    :
                  </span>
                  <div className="mnc-result-store mnc-result-store-north">
                    <span>电脑仓库</span>
                    <b data-testid="mnc-final-ai">{aiStore}</b>
                  </div>
                </div>
                <p className="mnc-result-meta" data-testid="mnc-result-stats">
                  共 {history.length} 手 · {difficultyLabel}难度 · 本难度 {diffStats.wins} 胜{' '}
                  {diffStats.losses} 负 {diffStats.draws} 平
                  <br />
                  总对局 {stats.gamesPlayed} · 当前连胜 {stats.currentStreak} · 最佳连胜{' '}
                  {stats.bestStreak}
                </p>
                <div className="mnc-result-actions">
                  <button
                    type="button"
                    data-testid="mnc-result-again"
                    className="mnc-result-primary"
                    onClick={restartGame}
                  >
                    再来一局
                  </button>
                  <button
                    type="button"
                    data-testid="mnc-result-view"
                    className="mnc-result-secondary"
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
      </div>

      {rulesOpen && (
        <div className="mnc-modal-backdrop" role="presentation">
          <div
            id="mnc-rules-panel"
            className="mnc-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mnc-rules-title"
            data-testid="mnc-rules-panel"
          >
            <div className="mnc-dialog-head">
              <h2 id="mnc-rules-title">播棋规则</h2>
              <button
                type="button"
                className="mnc-dialog-close"
                onClick={closeRules}
                aria-label="关闭规则"
                data-testid="mnc-rules-close"
                autoFocus
              >
                ×
              </button>
            </div>
            <div className="mnc-rules-body">
              <section>
                <h3>棋盘与目标</h3>
                <p>
                  木质棋盘上有 12 个小坑（双方各 6 个）和两端各 1 座大仓库。开局每个小坑放 4
                  颗彩石，共 48
                  颗。你坐在下方（暖色石子），电脑在上方（冷色石子）。棋坑清空后，仓库里石子多的一方获胜，相等为平局。
                </p>
              </section>
              <section>
                <h3>播撒</h3>
                <p>
                  轮到谁，就选己方一个非空棋坑，拿起全部石子按逆时针方向一颗一颗播到后面的坑里：己方仓库会放入石子，对手仓库直接跳过。播撒经过对手的棋坑也会留下石子。
                </p>
              </section>
              <section>
                <h3>额外回合</h3>
                <p>最后一颗石子落入己方仓库时，这一手结束后由你继续播撒（再走一次）。</p>
              </section>
              <section>
                <h3>捕获</h3>
                <p>
                  最后一颗石子落入己方原本为空的棋坑，并且正对面的对手棋坑里有石子时，把刚落入的这颗石子和对面坑里的全部石子一起收进己方仓库。
                </p>
              </section>
              <section>
                <h3>结束与计分</h3>
                <p>
                  任意一方的棋坑全部变空时对局立即结束：双方把自家棋坑里剩余的石子全部收入各自仓库，再比较仓库石子数。捕获、额外回合与难度随时生效；战绩按结束时选择的难度记录。
                </p>
              </section>
              <section>
                <h3>操作与难度</h3>
                <ul>
                  <li>点击 / 触摸下方己方高亮棋坑播撒；动画期间请稍候。</li>
                  <li>
                    键盘：← → 在己方 6 个棋坑间移动光标，Enter / 空格 播撒，R 新局，H 规则，Esc
                    关闭弹窗。
                  </li>
                  {DIFFICULTIES.map((item) => (
                    <li key={item.id}>
                      <b>{item.label}</b>：{item.hint}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
