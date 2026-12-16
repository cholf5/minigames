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
import { DIFFICULTIES, chooseMove } from './ai';
import {
  CheckersEngine,
  DRAW_IDLE_PLIES,
  EMPTY,
  RED,
  RED_KING,
  RED_MAN,
  SQUARE_COUNT,
  WHITE,
  WHITE_KING,
  WHITE_MAN,
  isKing,
  piecePlayer,
  squareCol,
  squareRow,
  moveTo,
  type Cell,
  type EndReason,
  type GameStatus,
  type Move,
  type Player,
} from './engine';
import {
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  undoCountFor,
  type CheckersSettings,
  type CheckersStats,
  type GameMode,
} from './persistence';
import './styles.css';

const store = storage.game('checkers');

/** A visible pause before the computer answers, longer on harder levels. */
const AI_DELAY_MS = { easy: 360, normal: 450, hard: 560 } as const;
const INVALID_FLASH_MS = 420;
const CAPTURE_FADE_MS = 320;
const PROMOTION_MS = 950;
const MAX_BOARD_PX = 620;

function loadSettings(): CheckersSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): CheckersStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function playerLabel(player: Player): string {
  return player === RED ? '红方' : '白方';
}

function pieceLabel(cell: Cell): string {
  switch (cell) {
    case RED_MAN:
      return '红兵';
    case RED_KING:
      return '红王';
    case WHITE_MAN:
      return '白兵';
    case WHITE_KING:
      return '白王';
    default:
      return '空格';
  }
}

function initialPieceIds(board: readonly Cell[]): number[] {
  const ids = Array<number>(SQUARE_COUNT).fill(-1);
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    if ((board[square] ?? EMPTY) !== EMPTY) ids[square] = square;
  }
  return ids;
}

function applyMoveToIds(ids: number[], move: Move): void {
  const id = ids[move.from] ?? -1;
  for (const square of move.captured) ids[square] = -1;
  ids[move.from] = -1;
  const landing = move.path[move.path.length - 1] ?? move.from;
  ids[landing] = id;
}

/**
 * Piece identities are derived from the move history: the piece that started on a square
 * keeps that id for its whole life, which lets React animate the same DOM node between
 * squares. Deriving it on render keeps undo and restart correct without extra state.
 */
function deriveIds(engine: CheckersEngine, initialBoard: readonly Cell[]): number[] {
  const ids = initialPieceIds(initialBoard);
  for (const move of engine.history) applyMoveToIds(ids, move);
  return ids;
}

/** Square index → translate percentages for absolutely positioned 12.5% board cells. */
function squareStyle(square: number): CSSProperties {
  return {
    transform: `translate(${squareCol(square) * 100}%, ${squareRow(square) * 100}%)`,
  };
}

function CrownGlyph({ className }: { className?: string }) {
  return (
    <svg
      className={className ?? 'chk-crown'}
      viewBox="0 0 100 72"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M14 56 L8 22 L31 38 L50 12 L69 38 L92 22 L86 56 Z" />
      <rect x="16" y="60" width="68" height="7" rx="3.5" />
      <circle cx="8" cy="19" r="4.4" />
      <circle cx="50" cy="9" r="4.4" />
      <circle cx="92" cy="19" r="4.4" />
    </svg>
  );
}

interface PieceViewProps {
  id: number;
  square: number;
  cell: Cell;
  selected?: boolean;
  hinted?: boolean;
  mustCapture?: boolean;
  promoted?: boolean;
  pending?: boolean;
  dying?: boolean;
}

function PieceView({
  id,
  square,
  cell,
  selected = false,
  hinted = false,
  mustCapture = false,
  promoted = false,
  pending = false,
  dying = false,
}: PieceViewProps) {
  const player = piecePlayer(cell) ?? RED;
  const king = isKing(cell);
  const classes = [
    'chk-piece',
    `chk-piece-${player}`,
    king ? 'chk-piece-king' : '',
    selected ? 'chk-piece-selected' : '',
    hinted ? 'chk-piece-hinted' : '',
    mustCapture ? 'chk-piece-capture' : '',
    promoted ? 'chk-piece-promoted' : '',
    pending ? 'chk-piece-pending' : '',
    dying ? 'chk-piece-dying' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} style={squareStyle(square)} data-piece-id={id}>
      <span className="chk-disc">
        <span className="chk-disc-ring" aria-hidden="true" />
        {king && <CrownGlyph className="chk-piece-crown" />}
      </span>
    </span>
  );
}

interface ResultInfo {
  kind: 'human-win' | 'ai-win' | 'red-win' | 'white-win' | 'draw';
  title: string;
  subtitle: string;
  winner: Player | null;
}

function endReasonText(reason: EndReason | null): string {
  if (reason === 'no-pieces') return '对方棋子已被全部吃光';
  if (reason === 'blocked') return '对方没有可走的棋，被完全封住';
  if (reason === 'idle') return `连续 ${DRAW_IDLE_PLIES} 个半回合没有吃子或兵前进`;
  return '';
}

function describeResult(
  status: GameStatus,
  winner: Player | null,
  endReason: EndReason | null,
  mode: GameMode,
  humanSide: Player,
): ResultInfo | null {
  if (status === 'playing') return null;
  if (status === 'draw') {
    return {
      kind: 'draw',
      title: '平局',
      subtitle: endReasonText(endReason),
      winner: null,
    };
  }
  if (mode === 'pvp') {
    return {
      kind: winner === RED ? 'red-win' : 'white-win',
      title: `${playerLabel(winner ?? RED)}获胜`,
      subtitle: endReasonText(endReason),
      winner,
    };
  }
  if (winner === humanSide) {
    return {
      kind: 'human-win',
      title: '你赢了！',
      subtitle: endReasonText(endReason),
      winner,
    };
  }
  return {
    kind: 'ai-win',
    title: '电脑获胜',
    subtitle: endReasonText(endReason),
    winner,
  };
}

function describeStatus(
  status: GameStatus,
  current: Player,
  winner: Player | null,
  mode: GameMode,
  humanSide: Player,
  thinking: boolean,
): string {
  if (status === 'playing') {
    if (mode === 'pvp') return `轮到${playerLabel(current)}走棋`;
    if (thinking) return '电脑思考中';
    return `轮到你走（${playerLabel(humanSide)}）`;
  }
  if (status === 'draw') return '平局 · 握手言和';
  if (mode === 'pvp') return `${playerLabel(winner ?? current)}获胜`;
  return winner === humanSide ? '你赢了！' : '电脑获胜';
}

interface InvalidFlash {
  square: number;
  token: number;
}

interface FadingPiece {
  id: number;
  square: number;
  cell: Cell;
}

interface PromotionFlash {
  square: number;
  id: number;
  token: number;
}

export function CheckersApp() {
  const [engine] = useState(() => new CheckersEngine());
  const [initialBoard] = useState<readonly Cell[]>(() => [...engine.board]);
  const [settings, setSettings] = useState<CheckersSettings>(loadSettings);
  const [stats, setStats] = useState<CheckersStats>(loadStats);
  const [session, setSession] = useState<CheckersStats>({ wins: 0, losses: 0, draws: 0 });
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [chain, setChain] = useState<number[]>([]);
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [fading, setFading] = useState<FadingPiece[]>([]);
  const [promotion, setPromotion] = useState<PromotionFlash | null>(null);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [boardSize, setBoardSize] = useState(0);
  const [cursor, setCursor] = useState(53);

  const statsRef = useRef(stats);
  const areaRef = useRef<HTMLDivElement>(null);
  const aiRequestRef = useRef(0);
  const timersRef = useRef<Set<number>>(new Set());

  const { mode, difficulty, humanSide, hints } = settings;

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

  useEffect(() => {
    if (!promotion) return;
    const timer = window.setTimeout(() => setPromotion(null), PROMOTION_MS);
    return () => window.clearTimeout(timer);
  }, [promotion]);

  const recordFinished = useCallback(
    (status: GameStatus, winner: Player | null) => {
      if (mode !== 'ai') return;
      const result = classifyAiResult(status, winner, humanSide);
      if (!result) return;
      const next = recordResult(statsRef.current, result);
      statsRef.current = next;
      setStats(next);
      store.set('stats', next);
      setSession((prev) => recordResult(prev, result));
    },
    [mode, humanSide],
  );

  const performMove = useCallback(
    (move: Move) => {
      if (engine.status !== 'playing') return;
      const ids = deriveIds(engine, initialBoard);
      const boardBefore = engine.board;
      const captures = move.captured.map((square) => ({
        id: ids[square] ?? square,
        square,
        cell: boardBefore[square] ?? EMPTY,
      }));
      const movingId = ids[move.from] ?? move.from;
      const outcome = engine.applyMove(move);
      if (!outcome) {
        sound.play('error');
        return;
      }

      setSelected(null);
      setChain([]);
      setInvalid(null);
      if (captures.length > 0) {
        setFading((prev) => [...prev, ...captures]);
        schedule(() => {
          const removed = new Set(captures.map((piece) => piece.id));
          setFading((prev) => prev.filter((piece) => !removed.has(piece.id)));
        }, CAPTURE_FADE_MS);
      }
      if (outcome.promoted) {
        setPromotion({ square: moveTo(move), id: movingId, token: Date.now() });
      }

      if (outcome.captures > 0) sound.play('hit');
      else sound.play('move');
      if (outcome.promoted) schedule(() => sound.play('powerup'), 130);

      if (outcome.status !== 'playing') {
        recordFinished(outcome.status, outcome.winner);
        if (outcome.status === 'draw') {
          schedule(() => sound.play('tick'), 240);
        } else if (mode === 'ai') {
          const cue = outcome.winner === humanSide ? 'win' : 'lose';
          schedule(() => sound.play(cue), 260);
        } else {
          schedule(() => sound.play('win'), 260);
        }
      }
      setTick((value) => value + 1);
    },
    [engine, initialBoard, mode, humanSide, recordFinished, schedule],
  );

  const resetBoard = useCallback(() => {
    engine.reset();
    setSelected(null);
    setChain([]);
    setInvalid(null);
    setFading([]);
    setPromotion(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  }, [engine]);

  const restartGame = useCallback(() => {
    sound.play('click');
    resetBoard();
  }, [resetBoard]);

  const changeSettings = useCallback(
    (patch: Partial<CheckersSettings>, restart: boolean) => {
      sound.play('click');
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        store.set('settings', next);
        return next;
      });
      if (restart) resetBoard();
    },
    [resetBoard],
  );

  const advanceChain = useCallback(
    (square: number) => {
      if (selected === null || engine.status !== 'playing') return;
      const matches = engine
        .movesFrom(selected)
        .filter(
          (move) =>
            chain.every((step, index) => move.path[index] === step) &&
            move.path[chain.length] === square,
        );
      if (matches.length === 0) {
        sound.play('error');
        setInvalid({ square, token: Date.now() });
        return;
      }
      const nextChain = [...chain, square];
      const complete = matches.find((move) => move.path.length === nextChain.length);
      if (complete) {
        performMove(complete);
        return;
      }
      setChain(nextChain);
      sound.play('move');
    },
    [chain, engine, performMove, selected],
  );

  const handleSquare = useCallback(
    (square: number) => {
      setCursor(square);
      if (engine.status !== 'playing') return;
      if (mode === 'ai' && engine.current !== humanSide) return;

      if (chain.length > 0) {
        advanceChain(square);
        return;
      }

      const cell = engine.board[square] ?? EMPTY;
      if (piecePlayer(cell) === engine.current) {
        if (selected === square) {
          setSelected(null);
          sound.play('click');
          return;
        }
        if (engine.movesFrom(square).length === 0) {
          sound.play('error');
          setInvalid({ square, token: Date.now() });
          return;
        }
        setSelected(square);
        sound.play('select');
        return;
      }

      if (selected !== null) {
        const candidates = engine.movesFrom(selected).filter((move) => move.path[0] === square);
        if (candidates.length > 0) {
          advanceChain(square);
          return;
        }
        sound.play('error');
        setInvalid({ square, token: Date.now() });
      }
    },
    [advanceChain, chain.length, engine, humanSide, mode, selected],
  );

  const handleUndo = useCallback(() => {
    if (engine.status !== 'playing') return;
    const steps = undoCountFor(engine.history, mode, humanSide);
    if (steps <= 0) return;
    engine.undo(steps);
    setSelected(null);
    setChain([]);
    setInvalid(null);
    setFading([]);
    setPromotion(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
    sound.play('click');
  }, [engine, humanSide, mode]);

  // AI turn: compute after a short painted delay; the request counter cancels stale work.
  useEffect(() => {
    if (mode !== 'ai') return;
    if (engine.status !== 'playing' || engine.current === humanSide) return;
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      if (engine.status !== 'playing' || engine.current === humanSide) return;
      const move = chooseMove(engine.board, engine.current, difficulty);
      if (!move || aiRequestRef.current !== requestId) return;
      performMove(move);
    }, AI_DELAY_MS[difficulty]);
    return () => {
      window.clearTimeout(timer);
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanSide, engine, performMove]);

  const status = engine.status;
  const winner = engine.winner;
  const thinking = status === 'playing' && mode === 'ai' && engine.current !== humanSide;
  const canPlay = status === 'playing' && (mode === 'pvp' || engine.current === humanSide);
  const canUndo = status === 'playing' && undoCountFor(engine.history, mode, humanSide) > 0;
  const legal = engine.legalMoves;
  const capturesMandatory = engine.capturesMandatory;

  const movesFromSelected = selected === null ? [] : engine.movesFrom(selected);
  const activeMoves = movesFromSelected.filter((move) =>
    chain.every((step, index) => move.path[index] === step),
  );
  const targetSquares = new Map<number, boolean>();
  for (const move of activeMoves) {
    const next = move.path[chain.length];
    if (next !== undefined) targetSquares.set(next, move.captured.length > 0);
  }
  const victimSquares = new Set<number>();
  for (const move of activeMoves) {
    const victim = move.captured[chain.length];
    if (victim !== undefined) victimSquares.add(victim);
  }
  const pendingCaptures = new Set<number>();
  if (chain.length > 0 && activeMoves[0]) {
    for (let index = 0; index < chain.length; index += 1) {
      const victim = activeMoves[0].captured[index];
      if (victim !== undefined) pendingCaptures.add(victim);
    }
  }
  const captureSources = new Set<number>();
  if (capturesMandatory && canPlay) {
    for (const move of legal) captureSources.add(move.from);
  }

  const hint =
    hints && canPlay && selected === null && chain.length === 0
      ? chooseMove(engine.board, engine.current, 'normal')
      : null;

  const ids = deriveIds(engine, initialBoard);
  const pieces: Array<{ id: number; origin: number; square: number; cell: Cell }> = [];
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    const cell = engine.board[square] ?? EMPTY;
    if (cell === EMPTY) continue;
    let renderSquare = square;
    if (chain.length > 0 && square === selected) {
      renderSquare = chain[chain.length - 1] ?? square;
    }
    pieces.push({ id: ids[square] ?? square, origin: square, square: renderSquare, cell });
  }

  const result = describeResult(status, winner, engine.endReason, mode, humanSide);
  const statusText = describeStatus(status, engine.current, winner, mode, humanSide, thinking);
  const showOverlay = result !== null && !overlayDismissed;
  const channel: Player =
    status === 'playing' ? engine.current : (winner ?? (mode === 'ai' ? humanSide : RED));
  const resultWinner = result?.winner ?? humanSide;
  const frameRadius = boardSize > 0 ? Math.max(12, Math.round(boardSize * 0.035)) : 18;
  const lastMove = engine.lastMove;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.key === 'Enter' || event.key === ' ') && event.target !== event.currentTarget) {
      // Let a focused dialog button handle its own activation.
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? -1 : 1;
      const row = squareRow(cursor);
      const col = Math.min(7, Math.max(0, squareCol(cursor) + delta));
      setCursor(row * 8 + col);
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const nextRow = Math.min(
        7,
        Math.max(0, squareRow(cursor) + (event.key === 'ArrowUp' ? -1 : 1)),
      );
      setCursor(nextRow * 8 + squareCol(cursor));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) handleSquare(cursor);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setSelected(null);
      setChain([]);
      return;
    }
    if (event.key === 'u' || event.key === 'U') {
      event.preventDefault();
      handleUndo();
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      restartGame();
    }
  };

  const hintsToggle = (
    <button
      type="button"
      data-testid="hints-toggle"
      aria-pressed={hints}
      onClick={() => changeSettings({ hints: !hints }, false)}
      className={`chk-toggle${hints ? ' chk-toggle-on' : ''}`}
      title="显示建议走法"
    >
      <span className="chk-toggle-dot" aria-hidden="true" />
      提示
    </button>
  );

  return (
    <div className="chk-root" data-testid="checkers-root">
      <div className="chk-shell">
        <div className="chk-panel">
          <div className="chk-head">
            <div className="chk-brand">
              <h1 className="chk-title">跳棋</h1>
              <span className="chk-subtitle">CHECKERS · ENGLISH DRAUGHTS</span>
            </div>
            <div className="chk-stats" data-testid="stats" title="人机历史战绩（自动保存）">
              <span className="chk-stat chk-stat-win">
                胜 <b data-testid="stat-wins">{stats.wins}</b>
              </span>
              <span className="chk-stat chk-stat-loss">
                负 <b data-testid="stat-losses">{stats.losses}</b>
              </span>
              <span className="chk-stat chk-stat-draw">
                平 <b data-testid="stat-draws">{stats.draws}</b>
              </span>
            </div>
          </div>

          <div className="chk-controls">
            <div className="chk-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`chk-seg-btn${mode === 'ai' ? ' chk-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`chk-seg-btn${mode === 'pvp' ? ' chk-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="chk-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`chk-seg-btn${difficulty === item.id ? ' chk-seg-btn-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="chk-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-first"
                  title="执红先行"
                  aria-pressed={humanSide === RED}
                  onClick={() => changeSettings({ humanSide: RED }, true)}
                  className={`chk-seg-btn${humanSide === RED ? ' chk-seg-btn-active' : ''}`}
                >
                  先手（红）
                </button>
                <button
                  type="button"
                  data-testid="side-second"
                  title="执白后行"
                  aria-pressed={humanSide === WHITE}
                  onClick={() => changeSettings({ humanSide: WHITE }, true)}
                  className={`chk-seg-btn${humanSide === WHITE ? ' chk-seg-btn-active' : ''}`}
                >
                  后手（白）
                </button>
              </div>
            )}

            {hintsToggle}
          </div>

          <div className="chk-status-row">
            <span className={`chk-turn-dot chk-turn-${channel}`} aria-hidden="true" />
            <span className="chk-status" data-testid="status" aria-live="polite">
              {statusText}
            </span>
            {capturesMandatory && canPlay && (
              <span className="chk-chip" data-testid="forced-capture" title="有吃子时必须吃子">
                必须吃子
              </span>
            )}
            {thinking && (
              <span className="chk-thinking" data-testid="thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            <span className="chk-progress">{engine.history.length} 步</span>
            <button
              type="button"
              data-testid="undo"
              className="chk-btn"
              disabled={!canUndo}
              onClick={handleUndo}
            >
              悔棋
            </button>
            <button
              type="button"
              data-testid="restart"
              className="chk-btn chk-btn-primary"
              onClick={restartGame}
            >
              重新开始
            </button>
          </div>

          <p className="chk-hint">
            点选棋子 → 点高亮落点 · 连跳时逐格点击 · 方向键移动光标，Enter 选择 · U 悔棋 · R 重开
          </p>
        </div>

        <div ref={areaRef} className="chk-board-area">
          {boardSize > 0 && (
            <div
              className="chk-board-frame"
              style={{ width: boardSize, height: boardSize, borderRadius: frameRadius }}
              tabIndex={0}
              role="group"
              aria-label={`跳棋棋盘，${statusText}`}
              data-testid="board"
              onKeyDown={handleKeyDown}
            >
              <div className="chk-board-inner">
                <div className="chk-grid">
                  {Array.from({ length: SQUARE_COUNT }, (_, square) => {
                    const cell = engine.board[square] ?? EMPTY;
                    const dark = (squareRow(square) + squareCol(square)) % 2 === 1;
                    const classes = [
                      'chk-cell',
                      dark ? 'chk-cell-dark' : 'chk-cell-light',
                      canPlay && piecePlayer(cell) === engine.current ? 'chk-cell-own' : '',
                      canPlay && engine.canMoveFrom(square) ? 'chk-cell-movable' : '',
                      selected === square ? 'chk-cell-selected' : '',
                      targetSquares.has(square) ? 'chk-cell-target' : '',
                      lastMove && (lastMove.from === square || moveTo(lastMove) === square)
                        ? 'chk-cell-last'
                        : '',
                      invalid?.square === square ? 'chk-cell-invalid' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <button
                        key={square}
                        type="button"
                        tabIndex={-1}
                        data-testid={`square-${square}`}
                        data-square={square}
                        className={classes}
                        aria-label={`第 ${squareRow(square) + 1} 行第 ${squareCol(square) + 1} 列，${pieceLabel(cell)}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => handleSquare(square)}
                      />
                    );
                  })}
                </div>

                <div className="chk-layer chk-target-layer" aria-hidden="true">
                  {Array.from(targetSquares, ([square, capture]) => (
                    <span
                      key={`target-${square}`}
                      className={`chk-target${capture ? ' chk-target-capture' : ''}`}
                      style={squareStyle(square)}
                    >
                      <i />
                    </span>
                  ))}
                  {Array.from(victimSquares, (square) => (
                    <span
                      key={`victim-${square}`}
                      className="chk-victim"
                      style={squareStyle(square)}
                    />
                  ))}
                  {hint && selected === null && (
                    <span
                      key={`hint-${hint.from}-${hint.path[0]}`}
                      className="chk-hint-target"
                      style={squareStyle(hint.path[0] ?? hint.from)}
                    />
                  )}
                  {promotion && (
                    <span
                      key={`promote-${promotion.token}`}
                      className="chk-promote-ring"
                      style={squareStyle(promotion.square)}
                    />
                  )}
                </div>

                <div className="chk-layer chk-piece-layer" aria-hidden="true">
                  {pieces.map((piece) => (
                    <PieceView
                      key={piece.id}
                      id={piece.id}
                      square={piece.square}
                      cell={piece.cell}
                      selected={chain.length === 0 && selected === piece.origin}
                      hinted={hint !== null && selected === null && hint.from === piece.origin}
                      mustCapture={captureSources.has(piece.origin)}
                      promoted={promotion !== null && promotion.id === piece.id}
                      pending={pendingCaptures.has(piece.id)}
                    />
                  ))}
                  {fading.map((piece) => (
                    <PieceView
                      key={`fade-${piece.id}-${piece.square}`}
                      id={piece.id}
                      square={piece.square}
                      cell={piece.cell}
                      dying
                    />
                  ))}
                </div>

                <span className="chk-cursor" style={squareStyle(cursor)} aria-hidden="true" />

                {showOverlay && result && (
                  <div
                    className="chk-overlay"
                    data-testid="result-overlay"
                    data-result={result.kind}
                    role="dialog"
                    aria-label="对局结果"
                  >
                    <div className={`chk-result chk-result-${result.kind}`}>
                      <div className="chk-result-emblem" aria-hidden="true">
                        {status === 'draw' ? (
                          <span className="chk-emblem-pair">
                            <span className="chk-emblem-dot chk-emblem-red" />
                            <span className="chk-emblem-dot chk-emblem-white" />
                          </span>
                        ) : (
                          <span className={`chk-emblem-dot chk-emblem-${resultWinner}`}>
                            <CrownGlyph className="chk-emblem-crown" />
                          </span>
                        )}
                      </div>
                      <h2 className="chk-result-title" data-testid="result-title">
                        {result.title}
                      </h2>
                      <p className="chk-result-sub">{result.subtitle}</p>
                      <p className="chk-result-meta" data-testid="session-stats">
                        共 {engine.history.length} 步
                        {mode === 'ai'
                          ? ` · 本会话 ${session.wins} 胜 ${session.losses} 负 ${session.draws} 平`
                          : ' · 本地双人'}
                      </p>
                      <div className="chk-result-actions">
                        <button
                          type="button"
                          data-testid="result-again"
                          className="chk-result-primary"
                          onClick={restartGame}
                        >
                          再来一局
                        </button>
                        <button
                          type="button"
                          data-testid="result-view"
                          className="chk-result-secondary"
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
          )}
        </div>
      </div>
    </div>
  );
}
