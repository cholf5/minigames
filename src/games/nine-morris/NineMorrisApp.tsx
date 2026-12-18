import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { DIFFICULTIES, chooseAction, type Difficulty } from './ai';
import {
  BLACK_PLAYER,
  DRAW_NO_CAPTURE_PLIES,
  EDGES,
  EMPTY,
  MILLS,
  NineMorrisEngine,
  POINTS,
  WHITE_PLAYER,
  canFly,
  capturablePieces,
  cellOwner,
  completedMills,
  completedMillsAt,
  countOnBoard,
  generateActions,
  moveCursor,
  phaseOf,
  playerCell,
  pointName,
  type Action,
  type Cell,
  type Direction,
  type EndReason,
  type GameState,
  type HistoryEntry,
  type LastMove,
  type Player,
} from './engine';
import {
  classifyHumanResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type GameResult,
  type NineMorrisSettings,
  type NineMorrisStats,
} from './persistence';
import './styles.css';

const store = storage.game('nine-morris');

/** The human always plays the ink-jade (black) side and moves first. */
const HUMAN: Player = BLACK_PLAYER;
const AI: Player = WHITE_PLAYER;

const AI_DELAY_MS: Record<Difficulty, number> = { easy: 420, normal: 520, hard: 600 };
const AI_CAPTURE_DELAY_MS = 360;
const INVALID_FLASH_MS = 460;
const CAPTURE_FADE_MS = 300;
const CONFETTI_COUNT = 14;
const MAX_BOARD_PX = 620;

/** SVG viewBox geometry: 7×7 lattice with padding. */
const VIEW = 600;
const GRID_PAD = 72;
const GRID_STEP = 76;

function pointX(point: number): number {
  return GRID_PAD + (POINTS[point]?.col ?? 0) * GRID_STEP;
}

function pointY(point: number): number {
  return GRID_PAD + (POINTS[point]?.row ?? 0) * GRID_STEP;
}

function loadSettings(): NineMorrisSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): NineMorrisStats {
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

interface Notice {
  text: string;
  tone: 'info' | 'good' | 'warn' | 'error';
}

interface InvalidFlash {
  point: number;
  token: number;
}

interface FadingPiece {
  id: number;
  cell: Cell;
  point: number;
  token: number;
}

interface PieceView {
  id: number;
  cell: Cell;
  point: number;
}

/**
 * Piece identities derived from the action history: each placed piece keeps its id for
 * its whole life so React can slide the same SVG node between points. Undo and restart
 * stay correct because the ids are recomputed from the remaining history.
 */
function derivePieces(history: readonly HistoryEntry[]): PieceView[] {
  const at = new Map<number, { id: number; cell: Cell }>();
  let nextId = 1;
  for (const entry of history) {
    const action = entry.action;
    if (action.type === 'place') {
      at.set(action.to, { id: nextId, cell: playerCell(entry.player) });
      nextId += 1;
    } else if (action.type === 'move') {
      const piece = at.get(action.from);
      at.delete(action.from);
      if (piece) at.set(action.to, piece);
    } else {
      at.delete(action.at);
    }
  }
  const pieces: PieceView[] = [];
  for (const [point, piece] of at) {
    pieces.push({ id: piece.id, cell: piece.cell, point });
  }
  pieces.sort((left, right) => left.id - right.id);
  return pieces;
}

function endReasonText(reason: EndReason | null, winner: Player | null): string {
  if (reason === 'under-three') {
    return winner === HUMAN ? '电脑棋子不足 3 枚，你赢下对局' : '你的棋子不足 3 枚，被电脑击败';
  }
  if (reason === 'blocked') {
    return winner === HUMAN ? '电脑无棋可走，被你完全封锁' : '你无棋可走，被电脑封锁';
  }
  if (reason === 'no-capture') {
    return `连续 ${DRAW_NO_CAPTURE_PLIES} 手没有吃子，握手言和`;
  }
  return '';
}

function describeStatus(state: GameState): string {
  if (state.status === 'won') {
    return state.winner === HUMAN ? '对局结束 · 你赢了！' : '对局结束 · 电脑获胜';
  }
  if (state.status === 'draw') return '对局结束 · 平局';
  const humanTurn = state.turn === HUMAN;
  if (state.pendingCapture) {
    return humanTurn ? '成三连！请移除对方棋子' : '电脑成三连，正在移除…';
  }
  const phase = phaseOf(state);
  const flying = canFly(state, state.turn);
  if (humanTurn) {
    if (phase === 'placing') return '布子阶段 · 轮到你落子';
    if (flying) return '飞棋阶段 · 可飞到任意空点';
    return '移动阶段 · 轮到你走棋';
  }
  if (phase === 'placing') return '布子阶段 · 电脑布子中';
  if (flying) return '飞棋阶段 · 电脑思考中';
  return '移动阶段 · 电脑思考中';
}

function describeLastMove(lastMove: LastMove | null): string {
  if (!lastMove) return '上一步：尚未落子';
  const who = lastMove.player === HUMAN ? '你' : '电脑';
  const base =
    lastMove.from === null
      ? `${who}在${pointName(lastMove.to)}布子`
      : `${who}从${pointName(lastMove.from)}移到${pointName(lastMove.to)}`;
  const extras: string[] = [];
  if (lastMove.mill) extras.push('成三连');
  if (lastMove.captured !== null) extras.push(`移除${pointName(lastMove.captured)}`);
  return `上一步：${base}${extras.length > 0 ? ` · ${extras.join(' · ')}` : ''}`;
}

function ResultEmblem({ kind }: { kind: GameResult }) {
  return (
    <svg viewBox="0 0 64 64" className="nm-emblem" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="28" className={`nm-emblem-ring nm-emblem-ring-${kind}`} />
      <circle cx="19" cy="32" r="7" className="nm-emblem-dot nm-emblem-dot-a" />
      <circle cx="32" cy="32" r="7" className="nm-emblem-dot nm-emblem-dot-b" />
      <circle cx="45" cy="32" r="7" className="nm-emblem-dot nm-emblem-dot-c" />
    </svg>
  );
}

function PieceArt({ className }: { className?: string }) {
  return (
    <>
      <circle r={24} className={`${className ?? ''} nm-piece-shadow`} />
      <circle r={23} className={`${className ?? ''} nm-piece-body`} />
      <circle r={16} className={`${className ?? ''} nm-piece-ring`} />
      <ellipse cx={-7} cy={-8} rx={9} ry={4.6} className={`${className ?? ''} nm-piece-shine`} />
    </>
  );
}

export function NineMorrisApp() {
  const [engine] = useState(() => new NineMorrisEngine());
  const [version, setVersion] = useState(0);
  const [settings, setSettings] = useState<NineMorrisSettings>(loadSettings);
  const [stats, setStats] = useState<NineMorrisStats>(loadStats);
  const [selected, setSelected] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const [focused, setFocused] = useState(false);
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [fading, setFading] = useState<FadingPiece[]>([]);
  const [notice, setNotice] = useState<Notice>({
    text: '新对局开始，你执墨玉先行：点击空点布子',
    tone: 'info',
  });
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [boardSize, setBoardSize] = useState(0);

  const reducedMotion = usePrefersReducedMotion();
  const areaRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef(1);
  const statsRef = useRef(stats);
  const settingsRef = useRef(settings);
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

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

  // Keep the board a centred square inside the flexible stage area.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const width = area.clientWidth;
      const height = area.clientHeight;
      if (width <= 0 || height <= 0) return;
      const next = Math.max(1, Math.floor(Math.min(width, height, MAX_BOARD_PX)));
      setBoardSize((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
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

  const state = engine.state;
  const lastMove = state.lastMove;

  const flashInvalid = useCallback((point: number, text: string) => {
    sound.play('error');
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setInvalid({ point, token });
    setNotice({ text, tone: 'error' });
  }, []);

  const recordFinished = useCallback((finalState: GameState) => {
    const outcome = classifyHumanResult(finalState.status, finalState.winner, HUMAN);
    if (!outcome) return;
    const nextStats = recordResult(statsRef.current, settingsRef.current.difficulty, outcome);
    statsRef.current = nextStats;
    setStats(nextStats);
    store.set('stats', nextStats);
  }, []);

  const performAction = useCallback(
    (action: Action): boolean => {
      const current = engine.state;
      const mover = current.turn;
      const wasHuman = mover === HUMAN;
      let fadingPiece: FadingPiece | null = null;
      if (action.type === 'capture') {
        const piece = derivePieces(engine.history).find((item) => item.point === action.at);
        if (piece) {
          tokenRef.current += 1;
          fadingPiece = { ...piece, token: tokenRef.current };
        }
      }
      const result = engine.applyAction(action);
      if (!result) {
        sound.play('error');
        return false;
      }
      const next = result.state;
      const outcome = result.outcome;
      setSelected(null);
      setInvalid(null);

      if (fadingPiece) {
        const fadingItem = fadingPiece;
        setFading((prev) => [...prev, fadingItem]);
        schedule(
          () => setFading((prev) => prev.filter((item) => item.token !== fadingItem.token)),
          CAPTURE_FADE_MS,
        );
      }

      if (action.type === 'capture') sound.play('hit');
      else if (outcome.millFormed) sound.play('match');
      else if (action.type === 'place') sound.play('tick');
      else sound.play('move');

      const who = wasHuman ? '你' : '电脑';
      const nextHint = next.status === 'playing' ? (wasHuman ? '，轮到电脑' : '，轮到你') : '';
      if (action.type === 'place') {
        if (outcome.millFormed && outcome.requiresCapture) {
          setNotice({
            text: wasHuman
              ? `三连！你在${pointName(action.to)}成连，点击对方棋子移除`
              : `电脑在${pointName(action.to)}成三连，正在选择要移除的棋子…`,
            tone: wasHuman ? 'good' : 'warn',
          });
        } else {
          setNotice({ text: `${who}在${pointName(action.to)}布子${nextHint}`, tone: 'info' });
        }
      } else if (action.type === 'move') {
        const flying = canFly(current, mover);
        if (outcome.millFormed && outcome.requiresCapture) {
          setNotice({
            text: wasHuman
              ? `${flying ? '飞棋' : '移动'}成三连！点击对方棋子移除`
              : `电脑${flying ? '飞棋' : '移动'}成三连，正在选择要移除的棋子…`,
            tone: wasHuman ? 'good' : 'warn',
          });
        } else {
          setNotice({
            text: `${who}${flying ? '（飞棋）' : ''}把棋子从${pointName(action.from)}移到${pointName(action.to)}${nextHint}`,
            tone: 'info',
          });
        }
      } else {
        setNotice({
          text: wasHuman
            ? `你移除了电脑在${pointName(action.at)}的棋子`
            : `电脑移除了你在${pointName(action.at)}的棋子`,
          tone: wasHuman ? 'good' : 'warn',
        });
      }

      if (next.status !== 'playing') {
        recordFinished(next);
        const humanResult = classifyHumanResult(next.status, next.winner, HUMAN);
        if (humanResult === 'win') {
          schedule(() => sound.play('win'), 220);
          setNotice({ text: '对局结束：你赢了！', tone: 'good' });
        } else if (humanResult === 'loss') {
          schedule(() => sound.play('lose'), 220);
          setNotice({ text: '对局结束：电脑获胜', tone: 'warn' });
        } else {
          schedule(() => sound.play('clear'), 220);
          setNotice({ text: '对局结束：平局', tone: 'info' });
        }
        setOverlayDismissed(false);
      }

      setVersion((value) => value + 1);
      return true;
    },
    [engine, recordFinished, schedule],
  );

  const restartGame = useCallback(() => {
    sound.play('click');
    engine.reset();
    setSelected(null);
    setInvalid(null);
    setFading([]);
    setOverlayDismissed(false);
    setCursor(0);
    setNotice({ text: '新对局开始，你执墨玉先行：点击空点布子', tone: 'info' });
    setVersion((value) => value + 1);
  }, [engine]);

  const changeDifficulty = useCallback((difficulty: Difficulty) => {
    sound.play('click');
    if (settingsRef.current.difficulty === difficulty) return;
    const next: NineMorrisSettings = { ...settingsRef.current, difficulty };
    settingsRef.current = next;
    setSettings(next);
    store.set('settings', next);
    const label = DIFFICULTIES.find((item) => item.id === difficulty)?.label ?? '';
    setNotice({ text: `难度已切换为「${label}」，立即生效`, tone: 'info' });
  }, []);

  const handleUndo = useCallback(() => {
    if (engine.state.status !== 'playing') return;
    if (!engine.canUndoFor(HUMAN)) return;
    const removed = engine.undoToHumanTurn(HUMAN);
    if (removed <= 0) return;
    setSelected(null);
    setInvalid(null);
    setFading([]);
    setOverlayDismissed(false);
    sound.play('click');
    setNotice({ text: '已悔棋，轮到你重新选择', tone: 'info' });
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

  // AI turn: wait for the board to settle, compute, then act. The effect re-runs on every
  // version bump, so an AI mill is followed by a second pass that picks the capture.
  useEffect(() => {
    if (engine.state.status !== 'playing') return;
    if (engine.state.turn === HUMAN) return;
    let cancelled = false;
    const pending = engine.state.pendingCapture;
    const delay = pending ? AI_CAPTURE_DELAY_MS : AI_DELAY_MS[settingsRef.current.difficulty];
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (engine.state.status !== 'playing' || engine.state.turn === HUMAN) return;
      const action = chooseAction(engine.state, settingsRef.current.difficulty);
      if (!action || cancelled) return;
      performAction(action);
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [version, engine, performAction]);

  const handlePoint = (point: number) => {
    boardRef.current?.focus({ preventScroll: true });
    setCursor(point);
    const current = engine.state;

    if (current.status !== 'playing') {
      flashInvalid(point, '对局已结束，点击「新局」再来一盘');
      return;
    }
    if (current.turn !== HUMAN) {
      flashInvalid(point, '电脑正在思考，请稍候');
      return;
    }
    if (current.pendingCapture) {
      const targets = capturablePieces(current.board, AI);
      if (current.board[point] === playerCell(AI)) {
        if (targets.includes(point)) {
          performAction({ type: 'capture', at: point });
        } else {
          flashInvalid(point, '这枚棋子处在对方三连中，受保护不能移除');
        }
      } else if (current.board[point] === playerCell(HUMAN)) {
        flashInvalid(point, '已成三连！请点击高亮标记的对方棋子移除');
      } else {
        flashInvalid(point, '请点击高亮标记的对方棋子将其移除');
      }
      return;
    }

    const cell = current.board[point] ?? EMPTY;
    const phase = phaseOf(current);
    if (phase === 'placing') {
      if (cell === EMPTY) {
        performAction({ type: 'place', to: point });
      } else if (cell === playerCell(HUMAN)) {
        flashInvalid(point, '布子阶段只能落在空点上');
      } else {
        flashInvalid(point, '该点位已有电脑的棋子');
      }
      return;
    }

    const moves = generateActions(current).filter(
      (action): action is Extract<Action, { type: 'move' }> => action.type === 'move',
    );
    if (cell === playerCell(HUMAN)) {
      if (selected === point) {
        setSelected(null);
        sound.play('click');
        setNotice({ text: '已取消选择', tone: 'info' });
        return;
      }
      const movable = moves.some((action) => action.from === point);
      if (!movable) {
        flashInvalid(
          point,
          canFly(current, HUMAN) ? '这枚棋子无处可飞' : '这枚棋子被堵住了，没有相邻空点',
        );
        return;
      }
      setSelected(point);
      setInvalid(null);
      sound.play('select');
      setNotice({
        text: canFly(current, HUMAN)
          ? `已选中${pointName(point)}，点击任意空点飞棋`
          : `已选中${pointName(point)}，点击高亮空点移动`,
        tone: 'info',
      });
      return;
    }

    if (selected !== null) {
      if (moves.some((action) => action.from === selected && action.to === point)) {
        performAction({ type: 'move', from: selected, to: point });
        return;
      }
      if (cell === playerCell(AI)) {
        flashInvalid(point, '不能移动到对方棋子所在的点位');
        return;
      }
      flashInvalid(point, '只能沿连线移动到相邻空点');
      return;
    }

    if (cell === playerCell(AI)) {
      flashInvalid(point, '那是电脑的棋子，请先选择自己的棋子');
      return;
    }
    flashInvalid(point, '请先点击一枚己方棋子选中');
  };

  const status = state.status;
  const phase = phaseOf(state);
  const humanTurn = status === 'playing' && state.turn === HUMAN;
  const thinking = status === 'playing' && state.turn !== HUMAN;
  const canPlace = humanTurn && !state.pendingCapture && phase === 'placing';
  const canMove = humanTurn && !state.pendingCapture && phase !== 'placing';
  const canUndo = status === 'playing' && engine.canUndoFor(HUMAN);
  const humanFlying = canFly(state, HUMAN);

  const actions = humanTurn && !state.pendingCapture ? generateActions(state) : [];
  const moveActions = actions.filter(
    (action): action is Extract<Action, { type: 'move' }> => action.type === 'move',
  );
  const movableSources = new Set<number>();
  for (const action of moveActions) movableSources.add(action.from);
  const moveTargets = new Set<number>();
  if (canMove && selected !== null) {
    for (const action of moveActions) {
      if (action.from === selected) moveTargets.add(action.to);
    }
  }
  const humanCaptureTargets =
    humanTurn && state.pendingCapture ? capturablePieces(state.board, AI) : [];
  const captureTargetSet = new Set(humanCaptureTargets);
  const placeTargets: number[] = [];
  if (canPlace) {
    for (let point = 0; point < state.board.length; point += 1) {
      if (state.board[point] === EMPTY) placeTargets.push(point);
    }
  }
  const placeTargetSet = new Set(placeTargets);

  const pieces = derivePieces(engine.history);
  const freshMillPoints = new Set<number>();
  if (lastMove?.mill) {
    for (const millIndex of completedMillsAt(state.board, lastMove.to, lastMove.player)) {
      for (const point of MILLS[millIndex] ?? []) freshMillPoints.add(point);
    }
  }

  const millLines: Array<{ key: string; millIndex: number; player: Player; fresh: boolean }> = [];
  const freshBlack =
    lastMove?.mill && lastMove.player === BLACK_PLAYER
      ? completedMillsAt(state.board, lastMove.to, BLACK_PLAYER)
      : [];
  const freshWhite =
    lastMove?.mill && lastMove.player === WHITE_PLAYER
      ? completedMillsAt(state.board, lastMove.to, WHITE_PLAYER)
      : [];
  for (const millIndex of completedMills(state.board, BLACK_PLAYER)) {
    const fresh = freshBlack.includes(millIndex);
    millLines.push({
      key: `b-${millIndex}-${fresh ? `f${engine.history.length}` : 'o'}`,
      millIndex,
      player: BLACK_PLAYER,
      fresh,
    });
  }
  for (const millIndex of completedMills(state.board, WHITE_PLAYER)) {
    const fresh = freshWhite.includes(millIndex);
    millLines.push({
      key: `w-${millIndex}-${fresh ? `f${engine.history.length}` : 'o'}`,
      millIndex,
      player: WHITE_PLAYER,
      fresh,
    });
  }

  const humanOnBoard = countOnBoard(state.board, HUMAN);
  const aiOnBoard = countOnBoard(state.board, AI);
  const humanHand = state.inHand[HUMAN];
  const aiHand = state.inHand[AI];
  const statusText = describeStatus(state);
  const humanResult = classifyHumanResult(status, state.winner, HUMAN);
  const showOverlay = humanResult !== null && !overlayDismissed;
  const diffStats = stats.byDifficulty[settings.difficulty];
  const difficultyLabel = DIFFICULTIES.find((item) => item.id === settings.difficulty)?.label ?? '';
  const finished = status !== 'playing';

  const describePoint = (point: number): string => {
    const cell = state.board[point] ?? EMPTY;
    const occupant =
      cell === EMPTY ? '空点' : cell === playerCell(HUMAN) ? '你的墨玉棋子' : '电脑的白玉棋子';
    let extra = '';
    if (captureTargetSet.has(point)) extra = '，可移除';
    else if (selected === point) extra = '，已选中';
    else if (moveTargets.has(point)) extra = '，可移动到此';
    else if (placeTargetSet.has(point)) extra = '，可落子';
    else if (canMove && cell === playerCell(HUMAN) && movableSources.has(point)) extra = '，可移动';
    return `${pointName(point)}，${occupant}${extra}`;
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
      } else if (selected !== null) {
        setSelected(null);
        sound.play('click');
        setNotice({ text: '已取消选择', tone: 'info' });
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
    if (isButton && (event.key === 'Enter' || event.key === ' ')) return;
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      const direction: Direction =
        event.key === 'ArrowLeft'
          ? 'left'
          : event.key === 'ArrowRight'
            ? 'right'
            : event.key === 'ArrowUp'
              ? 'up'
              : 'down';
      setCursor((prev) => moveCursor(prev, direction));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) handlePoint(cursor);
    }
  };

  return (
    <div className="nm-root" data-testid="nine-morris-root" onKeyDown={handleKeyDown}>
      <div className="nm-shell">
        <div className="nm-panel">
          <div className="nm-head">
            <div className="nm-brand">
              <h1 className="nm-title">九子棋</h1>
              <span className="nm-subtitle">NINE MEN’S MORRIS</span>
            </div>
            <div className="nm-stats" data-testid="nm-stats" title="人机历史战绩（自动保存）">
              <span className="nm-stat nm-stat-win">
                胜 <b data-testid="nm-stat-wins">{diffStats.wins}</b>
              </span>
              <span className="nm-stat nm-stat-loss">
                负 <b data-testid="nm-stat-losses">{diffStats.losses}</b>
              </span>
              <span className="nm-stat nm-stat-draw">
                平 <b data-testid="nm-stat-draws">{diffStats.draws}</b>
              </span>
              <span className="nm-stat nm-stat-extra">
                局 <b data-testid="nm-stat-games">{stats.gamesPlayed}</b>
              </span>
              <span className="nm-stat nm-stat-extra">
                连胜 <b data-testid="nm-stat-streak">{stats.currentStreak}</b>
              </span>
              <span className="nm-stat nm-stat-extra">
                最佳 <b data-testid="nm-stat-best">{stats.bestStreak}</b>
              </span>
            </div>
          </div>

          <div className="nm-controls">
            <div className="nm-seg" role="group" aria-label="电脑难度">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nm-difficulty-${item.id}`}
                  title={item.hint}
                  aria-pressed={settings.difficulty === item.id}
                  onClick={() => changeDifficulty(item.id)}
                  className={`nm-seg-btn${settings.difficulty === item.id ? ' nm-seg-btn-active' : ''}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="nm-rules-toggle"
              aria-expanded={rulesOpen}
              aria-controls="nm-rules-panel"
              onClick={openRules}
              className="nm-btn"
            >
              规则
            </button>
            <button
              type="button"
              data-testid="nm-undo"
              className="nm-btn"
              disabled={!canUndo}
              onClick={handleUndo}
            >
              悔棋
            </button>
            <button
              type="button"
              data-testid="nm-restart"
              className="nm-btn nm-btn-primary"
              onClick={restartGame}
            >
              新局
            </button>
          </div>

          <div className="nm-status-row">
            <span
              className={`nm-turn-dot nm-turn-${finished ? 'done' : state.turn}`}
              aria-hidden="true"
            />
            <span className="nm-status" data-testid="nm-status" aria-live="polite">
              {statusText}
            </span>
            {thinking && (
              <span className="nm-thinking" data-testid="nm-thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            {finished && overlayDismissed && (
              <button
                type="button"
                data-testid="nm-show-result"
                className="nm-btn nm-btn-small"
                onClick={() => {
                  sound.play('click');
                  setOverlayDismissed(false);
                }}
              >
                查看结算
              </button>
            )}
            <span className="nm-counts" data-testid="nm-counts">
              <span className="nm-count nm-count-human" title="你：盘上棋子 + 手中待布棋子">
                <i className="nm-mini-stone nm-mini-black" aria-hidden="true" />你{' '}
                <b data-testid="nm-count-human">{humanOnBoard}</b>
                {humanHand > 0 && <em data-testid="nm-hand-human">+{humanHand}</em>}
              </span>
              <span className="nm-count nm-count-ai" title="电脑：盘上棋子 + 手中待布棋子">
                <i className="nm-mini-stone nm-mini-white" aria-hidden="true" />
                电脑 <b data-testid="nm-count-ai">{aiOnBoard}</b>
                {aiHand > 0 && <em data-testid="nm-hand-ai">+{aiHand}</em>}
              </span>
            </span>
          </div>
        </div>

        <div className="nm-main">
          <div ref={areaRef} className="nm-board-area">
            {boardSize > 0 && (
              <div
                ref={boardRef}
                className="nm-board"
                style={{ width: boardSize, height: boardSize }}
                tabIndex={0}
                role="group"
                aria-label={`九子棋棋盘，${statusText}`}
                data-testid="nm-board"
                data-turn={state.turn}
                data-status={status}
                data-phase={phase}
                data-pending-capture={state.pendingCapture ? 'true' : 'false'}
                data-human-flying={humanFlying ? 'true' : 'false'}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              >
                <svg
                  className="nm-svg"
                  viewBox={`0 0 ${VIEW} ${VIEW}`}
                  aria-hidden="true"
                  focusable="false"
                >
                  <defs>
                    <linearGradient id="nm-wood-grad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" style={{ stopColor: 'var(--nm-wood-1)' }} />
                      <stop offset="0.55" style={{ stopColor: 'var(--nm-wood-2)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--nm-wood-3)' }} />
                    </linearGradient>
                    <radialGradient id="nm-black-grad" cx="34%" cy="28%" r="80%">
                      <stop offset="0" style={{ stopColor: 'var(--nm-black-1)' }} />
                      <stop offset="0.3" style={{ stopColor: 'var(--nm-black-2)' }} />
                      <stop offset="0.7" style={{ stopColor: 'var(--nm-black-3)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--nm-black-4)' }} />
                    </radialGradient>
                    <radialGradient id="nm-white-grad" cx="34%" cy="28%" r="80%">
                      <stop offset="0" style={{ stopColor: 'var(--nm-white-1)' }} />
                      <stop offset="0.36" style={{ stopColor: 'var(--nm-white-2)' }} />
                      <stop offset="0.74" style={{ stopColor: 'var(--nm-white-3)' }} />
                      <stop offset="1" style={{ stopColor: 'var(--nm-white-4)' }} />
                    </radialGradient>
                  </defs>

                  <rect x="0" y="0" width={VIEW} height={VIEW} rx="36" fill="url(#nm-wood-grad)" />
                  <g className="nm-grain" aria-hidden="true">
                    <path d="M 30 130 C 180 112, 380 152, 572 124" />
                    <path d="M 28 300 C 200 282, 400 318, 574 296" />
                    <path d="M 32 468 C 190 486, 400 454, 570 478" />
                    <path d="M 150 24 C 136 180, 166 400, 146 578" />
                    <path d="M 430 22 C 448 200, 418 400, 444 578" />
                  </g>
                  <rect
                    x="24"
                    y="24"
                    width={VIEW - 48}
                    height={VIEW - 48}
                    rx="26"
                    className="nm-board-inlay"
                  />

                  <g className="nm-lines" aria-hidden="true">
                    {EDGES.map(([from, to]) => (
                      <line
                        key={`${from}-${to}`}
                        x1={pointX(from)}
                        y1={pointY(from)}
                        x2={pointX(to)}
                        y2={pointY(to)}
                      />
                    ))}
                  </g>

                  <g className="nm-mill-layer" aria-hidden="true">
                    {millLines.map(({ key, millIndex, player, fresh }) => {
                      const mill = MILLS[millIndex]!;
                      return (
                        <line
                          key={key}
                          x1={pointX(mill[0])}
                          y1={pointY(mill[0])}
                          x2={pointX(mill[2])}
                          y2={pointY(mill[2])}
                          className={`nm-mill-line nm-mill-${player}${fresh ? ' nm-mill-fresh' : ''}`}
                        />
                      );
                    })}
                  </g>

                  <g className="nm-sockets" aria-hidden="true">
                    {POINTS.map((point) => (
                      <circle
                        key={point.id}
                        cx={pointX(point.id)}
                        cy={pointY(point.id)}
                        r={11}
                        className="nm-socket"
                      />
                    ))}
                  </g>

                  <g className="nm-markers" aria-hidden="true">
                    {placeTargets.map((point) => (
                      <circle
                        key={`place-${point}`}
                        cx={pointX(point)}
                        cy={pointY(point)}
                        r={12}
                        className="nm-place-dot"
                      />
                    ))}
                    {lastMove && lastMove.from !== null && (
                      <circle
                        cx={pointX(lastMove.from)}
                        cy={pointY(lastMove.from)}
                        r={30}
                        className="nm-last-from"
                      />
                    )}
                    {lastMove && (
                      <circle
                        cx={pointX(lastMove.to)}
                        cy={pointY(lastMove.to)}
                        r={31}
                        className={`nm-last-to nm-last-${lastMove.player}`}
                      />
                    )}
                    {lastMove && lastMove.captured !== null && (
                      <circle
                        cx={pointX(lastMove.captured)}
                        cy={pointY(lastMove.captured)}
                        r={22}
                        className="nm-last-captured"
                      />
                    )}
                    {selected !== null && (
                      <circle
                        cx={pointX(selected)}
                        cy={pointY(selected)}
                        r={33}
                        className="nm-selected-ring"
                      />
                    )}
                    {Array.from(moveTargets, (point) => (
                      <g key={`move-${point}`} className="nm-move-target">
                        <circle
                          cx={pointX(point)}
                          cy={pointY(point)}
                          r={30}
                          className="nm-move-ring"
                        />
                        <circle
                          cx={pointX(point)}
                          cy={pointY(point)}
                          r={9}
                          className="nm-move-dot"
                        />
                      </g>
                    ))}
                    {invalid && (
                      <circle
                        key={`invalid-${invalid.token}`}
                        cx={pointX(invalid.point)}
                        cy={pointY(invalid.point)}
                        r={35}
                        className="nm-invalid-ring"
                      />
                    )}
                    {focused && (
                      <circle
                        cx={pointX(cursor)}
                        cy={pointY(cursor)}
                        r={35}
                        className="nm-cursor-ring"
                      />
                    )}
                  </g>

                  <g className="nm-pieces" aria-hidden="true">
                    {pieces.map((piece) => {
                      const owner = cellOwner(piece.cell) ?? HUMAN;
                      const classes = [
                        'nm-piece',
                        `nm-piece-${owner}`,
                        selected === piece.point ? 'nm-piece-selected' : '',
                        captureTargetSet.has(piece.point) ? 'nm-piece-capturable' : '',
                        freshMillPoints.has(piece.point) ? 'nm-piece-mill' : '',
                        canMove && owner === HUMAN && movableSources.has(piece.point)
                          ? 'nm-piece-movable'
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <g
                          key={piece.id}
                          className={classes}
                          data-testid={`nm-piece-${piece.point}`}
                          data-point={piece.point}
                          data-owner={owner}
                          data-piece-id={piece.id}
                          style={{
                            transform: `translate(${pointX(piece.point)}px, ${pointY(piece.point)}px)`,
                          }}
                        >
                          <PieceArt />
                        </g>
                      );
                    })}
                    {fading.map((piece) => {
                      const owner = cellOwner(piece.cell) ?? HUMAN;
                      return (
                        <g
                          key={`fade-${piece.token}`}
                          className={`nm-piece nm-piece-${owner} nm-piece-fading`}
                          style={{
                            transform: `translate(${pointX(piece.point)}px, ${pointY(piece.point)}px)`,
                          }}
                        >
                          <PieceArt />
                        </g>
                      );
                    })}
                  </g>

                  <g className="nm-capture-layer" aria-hidden="true">
                    {humanCaptureTargets.map((point) => (
                      <g key={`capture-${point}`} className="nm-capture-marker">
                        <circle
                          cx={pointX(point)}
                          cy={pointY(point)}
                          r={32}
                          className="nm-capture-ring"
                        />
                        <path
                          d={`M ${pointX(point) - 9} ${pointY(point) - 9} L ${pointX(point) + 9} ${pointY(point) + 9} M ${pointX(point) + 9} ${pointY(point) - 9} L ${pointX(point) - 9} ${pointY(point) + 9}`}
                          className="nm-capture-cross"
                        />
                      </g>
                    ))}
                  </g>
                </svg>

                <div className="nm-hits">
                  {POINTS.map((point) => {
                    const cell = state.board[point.id] ?? EMPTY;
                    const stateName = captureTargetSet.has(point.id)
                      ? 'capture'
                      : selected === point.id
                        ? 'selected'
                        : moveTargets.has(point.id)
                          ? 'target'
                          : placeTargetSet.has(point.id)
                            ? 'placeable'
                            : canMove && cell === playerCell(HUMAN) && movableSources.has(point.id)
                              ? 'movable'
                              : 'idle';
                    return (
                      <button
                        key={point.id}
                        type="button"
                        tabIndex={-1}
                        data-testid={`nm-point-${point.id}`}
                        data-point={point.id}
                        data-cell={
                          cell === EMPTY ? 'empty' : cell === playerCell(HUMAN) ? 'black' : 'white'
                        }
                        data-state={stateName}
                        className={`nm-hit nm-hit-${stateName}`}
                        style={{
                          left: `${(pointX(point.id) / VIEW) * 100}%`,
                          top: `${(pointY(point.id) / VIEW) * 100}%`,
                        }}
                        aria-label={describePoint(point.id)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => handlePoint(point.id)}
                      />
                    );
                  })}
                </div>

                {showOverlay && humanResult && (
                  <div className="nm-result-backdrop" role="presentation">
                    <div
                      className={`nm-result nm-result-${humanResult}`}
                      role="dialog"
                      aria-modal="true"
                      aria-label="对局结果"
                      data-testid="nm-result"
                      data-result={humanResult}
                    >
                      {humanResult === 'win' && !reducedMotion && (
                        <div className="nm-confetti" aria-hidden="true">
                          {Array.from({ length: CONFETTI_COUNT }, (_, index) => (
                            <span
                              key={index}
                              className={`nm-confetti-piece nm-confetti-${index % 3}`}
                              style={
                                {
                                  '--nm-cx': `${(index * 37) % 100}%`,
                                  '--nm-cd': `${(index % 5) * 0.12}s`,
                                  '--nm-cr': `${(index * 53) % 360}deg`,
                                } as CSSProperties
                              }
                            />
                          ))}
                        </div>
                      )}
                      <div className="nm-result-emblem" aria-hidden="true">
                        <ResultEmblem kind={humanResult} />
                      </div>
                      <h2 className="nm-result-title" data-testid="nm-result-title">
                        {humanResult === 'win'
                          ? '你赢了！'
                          : humanResult === 'loss'
                            ? '电脑获胜'
                            : '平局'}
                      </h2>
                      <p className="nm-result-sub" data-testid="nm-result-reason">
                        {endReasonText(state.endReason, state.winner)}
                      </p>
                      <div className="nm-result-pieces" data-testid="nm-result-pieces">
                        <div className="nm-result-side">
                          <i className="nm-mini-stone nm-mini-black" aria-hidden="true" />
                          <span>你</span>
                          <b data-testid="nm-final-human">{humanOnBoard}</b>
                          <em>枚</em>
                        </div>
                        <span className="nm-result-vs" aria-hidden="true">
                          :
                        </span>
                        <div className="nm-result-side">
                          <i className="nm-mini-stone nm-mini-white" aria-hidden="true" />
                          <span>电脑</span>
                          <b data-testid="nm-final-ai">{aiOnBoard}</b>
                          <em>枚</em>
                        </div>
                      </div>
                      <p className="nm-result-meta" data-testid="nm-result-stats">
                        {difficultyLabel}难度 · 本难度 {diffStats.wins} 胜 {diffStats.losses} 负{' '}
                        {diffStats.draws} 平
                        <br />
                        总对局 {stats.gamesPlayed} · 当前连胜 {stats.currentStreak} · 最佳连胜{' '}
                        {stats.bestStreak}
                      </p>
                      <div className="nm-result-actions">
                        <button
                          type="button"
                          data-testid="nm-result-again"
                          className="nm-result-primary"
                          onClick={restartGame}
                        >
                          再来一局
                        </button>
                        <button
                          type="button"
                          data-testid="nm-result-view"
                          className="nm-result-secondary"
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
            )}
          </div>

          <div className="nm-footer">
            <p
              className={`nm-notice nm-notice-${notice.tone}`}
              role="status"
              aria-live="polite"
              data-testid="nm-notice"
            >
              {notice.text}
            </p>
            <p className="nm-last" data-testid="nm-last-move">
              {describeLastMove(lastMove)}
            </p>
            <p className="nm-hint">
              点空点布子 · 点己棋再点高亮空点移动 · 成三连后点红色标记吃子 · 方向键 + Enter · U 悔棋
              · R 新局 · H 规则
            </p>
          </div>
        </div>
      </div>

      {rulesOpen && (
        <div className="nm-modal-backdrop" role="presentation">
          <div
            id="nm-rules-panel"
            className="nm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nm-rules-title"
            data-testid="nm-rules-panel"
          >
            <div className="nm-dialog-head">
              <h2 id="nm-rules-title">九子棋规则</h2>
              <button
                type="button"
                className="nm-dialog-close"
                onClick={closeRules}
                aria-label="关闭规则"
                data-testid="nm-rules-close"
                autoFocus
              >
                ×
              </button>
            </div>
            <div className="nm-rules-body">
              <section>
                <h3>棋盘与目标</h3>
                <p>
                  棋盘由三层同心方框组成，每边 3 个点位，共 24
                  个点位；同层相邻点位与四条中线互相连通。你执墨玉（深色）先行，电脑执白玉。率先把对方棋子吃到少于
                  3 枚，或让对方轮到行动时无棋可走，即获胜。
                </p>
              </section>
              <section>
                <h3>三个阶段</h3>
                <ul>
                  <li>
                    <b>布子阶段</b>：双方各有 9 枚棋子，轮流把棋子放到任意空点。双方都放完 9
                    枚后进入移动阶段。
                  </li>
                  <li>
                    <b>移动阶段</b>：每步把一枚己方棋子沿连线移到相邻的空点。
                  </li>
                  <li>
                    <b>飞棋阶段</b>：当一方棋盘上只剩 3
                    枚棋子（手中已无棋子）时，该方可以把棋子飞到任意空点。
                  </li>
                </ul>
              </section>
              <section>
                <h3>三连与吃子</h3>
                <ul>
                  <li>
                    落子或移动后，如果刚落的点位形成了新的三连（同一直线上的 3
                    枚己方棋子），就可以移除对方 1 枚棋子。
                  </li>
                  <li>
                    只有<b>新形成</b>
                    的三连才能吃子：如果只是挪动别的棋子而原来的三连保持完整，不会再次获得吃子机会；把棋子移出三连再移回来重新成连，可以再次吃子。
                  </li>
                  <li>
                    对方处在三连中的棋子受保护，不能移除；除非对方棋盘上的全部棋子都在三连中，此时可以任选一枚。
                  </li>
                  <li>每次成连只移除 1 枚棋子，移除后轮到对方行动。</li>
                </ul>
              </section>
              <section>
                <h3>胜负与平局</h3>
                <ul>
                  <li>对方棋子少于 3 枚（含手中待布棋子）即获胜。</li>
                  <li>轮到对方行动时，对方没有任何合法移动（且不能飞棋）即获胜。</li>
                  <li>连续 {DRAW_NO_CAPTURE_PLIES} 手（双方各走一步算两手）没有吃子，判为平局。</li>
                </ul>
              </section>
              <section>
                <h3>操作与难度</h3>
                <ul>
                  <li>布子：点击 / 触摸任意空点落子。</li>
                  <li>移动：先点击己方棋子，再点击高亮的相邻空点；飞棋时任意空点都可到达。</li>
                  <li>成三连：点击带红色标记与 × 的对方棋子将其移除。</li>
                  <li>
                    键盘：方向键在点位间移动光标，Enter / 空格 确认，U 悔棋，R 新局，H 规则，Esc
                    取消选择或关闭面板。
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
