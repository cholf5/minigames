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
import { DIFFICULTIES, chooseMove, type AiRequest, type AiResponse } from './ai';
import {
  BLACK,
  BLACK_KING,
  EMPTY,
  ChessEngine,
  QUEEN,
  ROOK,
  BISHOP,
  KNIGHT,
  WHITE,
  WHITE_KING,
  findKing,
  formatMoveNotation,
  moveKey,
  pieceColor,
  pieceFor,
  pieceType,
  squareCol,
  squareName,
  squareRow,
  type AppliedMove,
  type Cell,
  type Color,
  type EndReason,
  type GameStatus,
  type Move,
  type PieceType,
  type Promotion,
} from './engine';
import { PieceDefs, PieceGlyph } from './PieceGlyph';
import {
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  undoCountFor,
  type ChessSettings,
  type ChessStats,
  type GameMode,
} from './persistence';
import './styles.css';

const store = storage.game('chess');

const AI_DELAY_MS = { easy: 320, normal: 430, hard: 520 } as const;
const AI_WATCHDOG_MS = 5_000;
const INVALID_FLASH_MS = 420;
const HINT_DELAY_MS = 150;
const MAX_BOARD_PX = 640;

const FILE_LABELS = 'abcdefgh';
const PIECE_NAMES: Readonly<Record<PieceType, string>> = {
  1: '兵',
  2: '马',
  3: '象',
  4: '车',
  5: '后',
  6: '王',
};
const PROMOTION_TYPES: Readonly<Record<Promotion, PieceType>> = {
  queen: QUEEN,
  rook: ROOK,
  bishop: BISHOP,
  knight: KNIGHT,
};
const PROMOTION_LABELS: Readonly<Record<Promotion, string>> = {
  queen: '后',
  rook: '车',
  bishop: '象',
  knight: '马',
};
const PROMOTION_ORDER: readonly Promotion[] = ['queen', 'rook', 'bishop', 'knight'];

function loadSettings(): ChessSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): ChessStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function colorLabel(color: Color): string {
  return color === 'white' ? '白方' : '黑方';
}

function pieceLabel(cell: Cell): string {
  const color = pieceColor(cell);
  if (!color) return '空格';
  return `${color === 'white' ? '白' : '黑'}${PIECE_NAMES[pieceType(cell)]}`;
}

function endReasonText(reason: EndReason | null): string {
  switch (reason) {
    case 'checkmate':
      return '将杀：王被将军且没有合法着法';
    case 'stalemate':
      return '逼和：没有合法着法，但王并未被将军';
    case 'insufficient-material':
      return '子力不足：双方都无法将杀';
    case 'fifty-move':
      return '50 回合内没有吃子或兵移动';
    case 'threefold':
      return '同一局面第三次出现';
    default:
      return '';
  }
}

interface ResultInfo {
  kind: 'human-win' | 'ai-win' | 'white-win' | 'black-win' | 'draw';
  title: string;
  subtitle: string;
  winner: Color | null;
}

function describeResult(
  status: GameStatus,
  winner: Color | null,
  endReason: EndReason | null,
  mode: GameMode,
  humanSide: Color,
): ResultInfo | null {
  if (status === 'playing') return null;
  if (status === 'draw') {
    return { kind: 'draw', title: '和棋', subtitle: endReasonText(endReason), winner: null };
  }
  if (mode === 'pvp') {
    return {
      kind: winner === WHITE ? 'white-win' : 'black-win',
      title: `${colorLabel(winner ?? WHITE)}获胜`,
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
  current: Color,
  winner: Color | null,
  mode: GameMode,
  humanSide: Color,
  thinking: boolean,
): string {
  if (status === 'playing') {
    if (mode === 'pvp') return `轮到${colorLabel(current)}走棋`;
    if (thinking) return '电脑思考中';
    return `轮到你走（${colorLabel(humanSide)}）`;
  }
  if (status === 'draw') return '和棋 · 双方言和';
  if (mode === 'pvp') return `${colorLabel(winner ?? current)}获胜`;
  return winner === humanSide ? '你赢了！' : '电脑获胜';
}

/** Square index → translate percentages for absolutely positioned 12.5% board cells. */
function squareStyle(square: number): CSSProperties {
  return {
    transform: `translate(${squareCol(square) * 100}%, ${squareRow(square) * 100}%)`,
  };
}

function initialPieceIds(board: readonly Cell[]): number[] {
  const ids = Array<number>(64).fill(-1);
  for (let square = 0; square < 64; square += 1) {
    if ((board[square] ?? EMPTY) !== EMPTY) ids[square] = square;
  }
  return ids;
}

function applyMoveToIds(ids: number[], move: AppliedMove): void {
  const id = ids[move.from] ?? -1;
  ids[move.from] = -1;
  if (move.enPassant) {
    const victim = move.to + (move.player === WHITE ? 8 : -8);
    ids[victim] = -1;
  }
  if (move.castle) {
    const row = move.player === WHITE ? 7 : 0;
    const rookFrom = move.castle === 'kingside' ? row * 8 + 7 : row * 8;
    const rookTo = move.castle === 'kingside' ? row * 8 + 5 : row * 8 + 3;
    const rookId = ids[rookFrom] ?? -1;
    ids[rookFrom] = -1;
    ids[rookTo] = rookId;
  }
  ids[move.to] = id;
}

/**
 * Piece identities follow the move history, so the same React key keeps animating between
 * squares through captures, castling, promotion, undo and restart.
 */
function deriveIds(initialBoard: readonly Cell[], history: readonly AppliedMove[]): number[] {
  const ids = initialPieceIds(initialBoard);
  for (const move of history) applyMoveToIds(ids, move);
  return ids;
}

interface InvalidFlash {
  square: number;
  token: number;
}

interface PendingPromotion {
  from: number;
  to: number;
  options: Move[];
}

interface PieceView {
  id: number;
  square: number;
  cell: Cell;
}

export function ChessApp() {
  const [engine] = useState(() => new ChessEngine());
  const [initialBoard] = useState<readonly Cell[]>(() => [...engine.board]);
  const [settings, setSettings] = useState<ChessSettings>(loadSettings);
  const [stats, setStats] = useState<ChessStats>(loadStats);
  const [session, setSession] = useState<ChessStats>({ wins: 0, losses: 0, draws: 0 });
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [hintState, setHintState] = useState<{ move: Move | null; key: string } | null>(null);
  const [boardSize, setBoardSize] = useState(0);
  const [cursor, setCursor] = useState(52);

  const statsRef = useRef(stats);
  const areaRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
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

  // Clear every pending timeout on unmount (game switch).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // AI worker lives for the component lifetime; the UI degrades when workers are blocked.
  useEffect(() => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      worker = null;
    }
    workerRef.current = worker;
    return () => {
      worker?.terminate();
      workerRef.current = null;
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
    const log = logRef.current;
    if (log) log.scrollLeft = log.scrollWidth;
  }, [engine.history.length]);

  const recordFinished = useCallback(
    (status: GameStatus, winner: Color | null) => {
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
      const outcome = engine.applyMove(move);
      if (!outcome) {
        sound.play('error');
        return;
      }

      setSelected(null);
      setPendingPromotion(null);
      setInvalid(null);
      if (outcome.move.castle || outcome.move.promotion) {
        sound.play('powerup');
        if (outcome.move.captured !== EMPTY) schedule(() => sound.play('hit'), 110);
      } else if (outcome.move.captured !== EMPTY) {
        sound.play('hit');
      } else {
        sound.play('move');
      }
      if (outcome.check && outcome.status === 'playing') {
        schedule(() => sound.play('wave'), 120);
      }

      if (outcome.status !== 'playing') {
        recordFinished(outcome.status, outcome.winner);
        if (outcome.status === 'draw') {
          schedule(() => sound.play('tick'), 240);
        } else if (mode === 'ai') {
          schedule(() => sound.play(outcome.winner === humanSide ? 'win' : 'lose'), 260);
        } else {
          schedule(() => sound.play('win'), 260);
        }
      }

      setTick((value) => value + 1);
    },
    [engine, mode, humanSide, recordFinished, schedule],
  );

  const resetBoard = useCallback(() => {
    aiRequestRef.current += 1;
    engine.reset();
    setSelected(null);
    setPendingPromotion(null);
    setInvalid(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  }, [engine]);

  const restartGame = useCallback(() => {
    sound.play('click');
    resetBoard();
  }, [resetBoard]);

  const changeSettings = useCallback(
    (patch: Partial<ChessSettings>, restart: boolean) => {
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

  const completePromotion = useCallback(
    (choice: Promotion) => {
      if (!pendingPromotion) return;
      const move = pendingPromotion.options.find((candidate) => candidate.promotion === choice);
      if (move) performMove(move);
    },
    [pendingPromotion, performMove],
  );

  const handleSquare = useCallback(
    (square: number) => {
      setCursor(square);
      if (engine.status !== 'playing') return;
      if (mode === 'ai' && engine.current !== humanSide) return;
      if (pendingPromotion) return;

      const cell = engine.board[square] ?? EMPTY;
      if (pieceColor(cell) === engine.current) {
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
        const candidates = engine.movesBetween(selected, square);
        if (candidates.length > 0) {
          if (candidates.some((move) => move.promotion)) {
            setPendingPromotion({ from: selected, to: square, options: candidates });
            sound.play('select');
            return;
          }
          performMove(candidates[0]!);
          return;
        }
        sound.play('error');
        setInvalid({ square, token: Date.now() });
      }
    },
    [engine, humanSide, mode, pendingPromotion, performMove, selected],
  );

  const handleUndo = useCallback(() => {
    if (engine.status !== 'playing') return;
    const steps = undoCountFor(engine.history, mode, humanSide);
    if (steps <= 0) return;
    aiRequestRef.current += 1;
    engine.undo(steps);
    setSelected(null);
    setPendingPromotion(null);
    setInvalid(null);
    setTick((value) => value + 1);
    sound.play('click');
  }, [engine, humanSide, mode]);

  // AI turn: compute in a worker after a short painted delay; a watchdog covers failures.
  useEffect(() => {
    if (mode !== 'ai' || engine.status !== 'playing' || engine.current === humanSide) {
      return;
    }
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    let cancelled = false;
    let cleanupWorker: (() => void) | null = null;
    let watchdog = 0;

    const apply = (move: Move | null) => {
      if (cancelled || aiRequestRef.current !== requestId) return;
      const match = move
        ? engine.legalMoves.find((candidate) => moveKey(candidate) === moveKey(move))
        : null;
      if (match) {
        performMove(match);
        return;
      }
      const fallback = engine.legalMoves[0];
      if (fallback) performMove(fallback);
    };

    const start = window.setTimeout(() => {
      if (cancelled || aiRequestRef.current !== requestId) return;
      const position = engine.snapshotPosition();
      const worker = workerRef.current;
      if (worker) {
        const onMessage = (event: MessageEvent<AiResponse>) => {
          if (!event.data || event.data.requestId !== requestId) return;
          cleanupWorker?.();
          cleanupWorker = null;
          window.clearTimeout(watchdog);
          apply(event.data.move);
        };
        const onError = () => {
          cleanupWorker?.();
          cleanupWorker = null;
          window.clearTimeout(watchdog);
          apply(chooseMove(position, difficulty));
        };
        cleanupWorker = () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
        };
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);
        worker.postMessage({ requestId, position, difficulty } satisfies AiRequest);
        watchdog = window.setTimeout(() => {
          cleanupWorker?.();
          cleanupWorker = null;
          apply(chooseMove(position, difficulty));
        }, AI_WATCHDOG_MS);
      } else {
        apply(chooseMove(position, difficulty));
      }
    }, AI_DELAY_MS[difficulty]);

    return () => {
      cancelled = true;
      window.clearTimeout(start);
      window.clearTimeout(watchdog);
      cleanupWorker?.();
      cleanupWorker = null;
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanSide, engine, performMove]);

  // Optional hint: a quiet two-ply suggestion for the human, computed off the render path.
  // The key makes stale suggestions disappear without clearing state inside the effect.
  const hintKey = `${tick}:${mode}:${humanSide}:${hints}:${selected ?? -1}:${
    pendingPromotion ? 'promotion' : 'calm'
  }`;

  useEffect(() => {
    if (!hints || engine.status !== 'playing') return;
    if (mode === 'ai' && engine.current !== humanSide) return;
    if (selected !== null || pendingPromotion) return;
    const key = hintKey;
    const timer = window.setTimeout(() => {
      const suggestion = chooseMove(engine.snapshotPosition(), 'normal', {
        maxDepth: 2,
        timeLimitMs: 160,
        nodeLimit: 9_000,
      });
      setHintState({ move: suggestion, key });
    }, HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hintKey, hints, selected, pendingPromotion, engine, mode, humanSide]);

  const status = engine.status;
  const winner = engine.winner;
  const thinking = mode === 'ai' && status === 'playing' && engine.current !== humanSide;
  const canPlay = status === 'playing' && (mode === 'pvp' || engine.current === humanSide);
  const hint = hintState && hintState.key === hintKey ? hintState.move : null;
  const canUndo = status === 'playing' && undoCountFor(engine.history, mode, humanSide) > 0;
  const selectedMoves = selected === null ? [] : engine.movesFrom(selected);

  interface TargetInfo {
    capture: boolean;
    castle: boolean;
    enPassant: boolean;
    promotion: boolean;
  }
  const targets = new Map<number, TargetInfo>();
  for (const move of selectedMoves) {
    const current = targets.get(move.to);
    targets.set(move.to, {
      capture: (current?.capture ?? false) || move.captured !== EMPTY || move.enPassant,
      castle: (current?.castle ?? false) || move.castle !== null,
      enPassant: (current?.enPassant ?? false) || move.enPassant,
      promotion: (current?.promotion ?? false) || move.promotion !== null,
    });
  }

  const checkSquare =
    engine.inCheck && (status === 'playing' || status === 'won')
      ? findKing(engine.board, engine.current)
      : -1;

  const ids = deriveIds(initialBoard, engine.history);
  const pieces: PieceView[] = [];
  for (let square = 0; square < 64; square += 1) {
    const cell = engine.board[square] ?? EMPTY;
    if (cell === EMPTY) continue;
    pieces.push({ id: ids[square] ?? square, square, cell });
  }

  const result = describeResult(status, winner, engine.endReason, mode, humanSide);
  const statusText = describeStatus(status, engine.current, winner, mode, humanSide, thinking);
  const showOverlay = result !== null && !overlayDismissed;
  const channel: Color =
    status === 'playing' ? engine.current : (winner ?? (mode === 'ai' ? humanSide : WHITE));
  const resultWinner = result?.winner ?? humanSide;
  const frameRadius = boardSize > 0 ? Math.max(12, Math.round(boardSize * 0.035)) : 18;
  const lastMove = engine.lastMove;
  const hintText = hint ? formatMoveNotation(engine.position, hint, engine.legalMoves) : '';
  const moveCount = Math.ceil(engine.history.length / 2);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (pendingPromotion) {
        setPendingPromotion(null);
        return;
      }
      if (showOverlay) {
        setOverlayDismissed(true);
        return;
      }
      setSelected(null);
      return;
    }
    if (pendingPromotion) return;
    if ((event.key === 'Enter' || event.key === ' ') && event.target !== event.currentTarget) {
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

  const closeOverlay = () => {
    sound.play('click');
    setOverlayDismissed(true);
  };

  return (
    <div className="chs-root" data-testid="chess-root">
      <div className="chs-shell">
        <div className="chs-panel">
          <div className="chs-head">
            <div className="chs-brand">
              <h1 className="chs-title">国际象棋</h1>
              <span className="chs-subtitle">CHESS · 8 × 8</span>
            </div>
            <div className="chs-stats" data-testid="stats" title="人机历史战绩（自动保存）">
              <span className="chs-stat chs-stat-win">
                胜 <b data-testid="stat-wins">{stats.wins}</b>
              </span>
              <span className="chs-stat chs-stat-loss">
                负 <b data-testid="stat-losses">{stats.losses}</b>
              </span>
              <span className="chs-stat chs-stat-draw">
                和 <b data-testid="stat-draws">{stats.draws}</b>
              </span>
            </div>
          </div>

          <div className="chs-controls">
            <div className="chs-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`chs-seg-btn${mode === 'ai' ? ' chs-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`chs-seg-btn${mode === 'pvp' ? ' chs-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="chs-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`chs-seg-btn${difficulty === item.id ? ' chs-seg-btn-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="chs-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-white"
                  title="执白先行"
                  aria-pressed={humanSide === WHITE}
                  onClick={() => changeSettings({ humanSide: WHITE }, true)}
                  className={`chs-seg-btn${humanSide === WHITE ? ' chs-seg-btn-active' : ''}`}
                >
                  先手（白）
                </button>
                <button
                  type="button"
                  data-testid="side-black"
                  title="执黑后行"
                  aria-pressed={humanSide === BLACK}
                  onClick={() => changeSettings({ humanSide: BLACK }, true)}
                  className={`chs-seg-btn${humanSide === BLACK ? ' chs-seg-btn-active' : ''}`}
                >
                  后手（黑）
                </button>
              </div>
            )}

            <button
              type="button"
              data-testid="hints-toggle"
              aria-pressed={hints}
              onClick={() => changeSettings({ hints: !hints }, false)}
              className={`chs-toggle${hints ? ' chs-toggle-on' : ''}`}
              title="显示建议走法"
            >
              <span className="chs-toggle-dot" aria-hidden="true" />
              提示
            </button>
          </div>

          <div className="chs-status-row">
            <span className={`chs-turn-dot chs-turn-${channel}`} aria-hidden="true" />
            <span className="chs-status" data-testid="status" aria-live="polite">
              {statusText}
            </span>
            {engine.inCheck && status === 'playing' && (
              <span className="chs-chip chs-chip-check" data-testid="check-chip">
                将军
              </span>
            )}
            {thinking && (
              <span className="chs-thinking" data-testid="thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            <span className="chs-progress">{moveCount} 回合</span>
            <button
              type="button"
              data-testid="undo"
              className="chs-btn"
              disabled={!canUndo}
              onClick={handleUndo}
            >
              悔棋
            </button>
            <button
              type="button"
              data-testid="restart"
              className="chs-btn chs-btn-primary"
              onClick={restartGame}
            >
              重新开始
            </button>
          </div>

          <div className="chs-log-row">
            <div className="chs-log" ref={logRef} data-testid="move-log" aria-label="棋谱">
              {engine.history.length === 0 ? (
                <span className="chs-log-empty">棋谱 · 白方先行</span>
              ) : (
                engine.history.map((move, index) => (
                  <span
                    key={`${index}-${move.san}`}
                    className={`chs-log-ply${index === engine.history.length - 1 ? ' chs-log-last' : ''}`}
                    data-san={move.san}
                  >
                    {move.player === WHITE && (
                      <i className="chs-log-number">{Math.floor(index / 2) + 1}.</i>
                    )}
                    {move.san}
                  </span>
                ))
              )}
            </div>
            {hints && canPlay && hint && (
              <span className="chs-hint" data-testid="hint">
                建议 {hintText}
              </span>
            )}
          </div>

          <p className="chs-help">
            点选棋子 → 点高亮落点 · 方向键移动光标，Enter 选择 · U 悔棋 · R 重开
          </p>
        </div>

        <div ref={areaRef} className="chs-board-area">
          {boardSize > 0 && (
            <div
              className="chs-board-frame"
              style={{ width: boardSize, height: boardSize, borderRadius: frameRadius }}
              tabIndex={0}
              role="group"
              aria-label={`国际象棋棋盘，${statusText}`}
              data-testid="board"
              onKeyDown={handleKeyDown}
            >
              <PieceDefs />
              <div className="chs-board-inner">
                <div className="chs-grid">
                  {Array.from({ length: 64 }, (_, square) => {
                    const cell = engine.board[square] ?? EMPTY;
                    const row = squareRow(square);
                    const col = squareCol(square);
                    const dark = (row + col) % 2 === 1;
                    const target = targets.get(square);
                    const classes = [
                      'chs-cell',
                      dark ? 'chs-cell-dark' : 'chs-cell-light',
                      canPlay && pieceColor(cell) === engine.current ? 'chs-cell-own' : '',
                      canPlay && engine.canMoveFrom(square) ? 'chs-cell-movable' : '',
                      selected === square ? 'chs-cell-selected' : '',
                      target ? 'chs-cell-target' : '',
                      target?.capture ? 'chs-cell-capture' : '',
                      lastMove && (lastMove.from === square || lastMove.to === square)
                        ? 'chs-cell-last'
                        : '',
                      checkSquare === square ? 'chs-cell-check' : '',
                      hint && (hint.from === square || hint.to === square) ? 'chs-cell-hint' : '',
                      invalid?.square === square ? 'chs-cell-invalid' : '',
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
                        data-square-name={squareName(square)}
                        data-piece={cell}
                        className={classes}
                        aria-label={`${squareName(square)}，${pieceLabel(cell)}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => handleSquare(square)}
                      >
                        {col === 0 && <span className="chs-coord chs-coord-rank">{8 - row}</span>}
                        {row === 7 && (
                          <span className="chs-coord chs-coord-file">{FILE_LABELS[col]}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="chs-piece-layer" aria-hidden="true">
                  {pieces.map((piece) => (
                    <span
                      key={piece.id}
                      className="chs-piece"
                      style={squareStyle(piece.square)}
                      data-piece-id={piece.id}
                      data-cell-color={pieceColor(piece.cell) ?? ''}
                    >
                      <PieceGlyph
                        cell={piece.cell}
                        className={selected === piece.square ? 'chs-glyph-selected' : undefined}
                      />
                    </span>
                  ))}
                </div>

                <div className="chs-target-layer" aria-hidden="true">
                  {Array.from(targets, ([square, info]) => (
                    <span
                      key={`target-${square}`}
                      className={`chs-target${info.capture ? ' chs-target-capture' : ''}${
                        info.castle ? ' chs-target-castle' : ''
                      }${info.enPassant ? ' chs-target-enpassant' : ''}${
                        info.promotion ? ' chs-target-promotion' : ''
                      }`}
                      style={squareStyle(square)}
                      data-testid={`target-${square}`}
                    />
                  ))}
                </div>

                <span className="chs-cursor" style={squareStyle(cursor)} aria-hidden="true" />

                {pendingPromotion && (
                  <div
                    className="chs-promotion-backdrop"
                    role="presentation"
                    onClick={() => setPendingPromotion(null)}
                  >
                    <div
                      className="chs-promotion"
                      role="dialog"
                      aria-modal="true"
                      aria-label="选择升变棋子"
                      data-testid="promotion-dialog"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <p className="chs-promotion-title">兵升变 · 选择棋子</p>
                      <div className="chs-promotion-options">
                        {PROMOTION_ORDER.map((choice) => (
                          <button
                            key={choice}
                            type="button"
                            data-testid={`promotion-${choice}`}
                            className="chs-promotion-btn"
                            autoFocus={choice === 'queen'}
                            onClick={() => completePromotion(choice)}
                          >
                            <PieceGlyph cell={pieceFor(engine.current, PROMOTION_TYPES[choice])} />
                            <span>{PROMOTION_LABELS[choice]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {showOverlay && result && (
          <div
            className="chs-overlay"
            data-testid="result-overlay"
            data-result={result.kind}
            role="dialog"
            aria-modal="true"
            aria-label="对局结果"
            onKeyDown={(event) => {
              if (event.key === 'Escape') closeOverlay();
            }}
          >
            <div className={`chs-result chs-result-${result.kind}`}>
              <div className="chs-result-emblem" aria-hidden="true">
                {status === 'draw' ? (
                  <span className="chs-emblem-pair">
                    <PieceGlyph cell={WHITE_KING} />
                    <PieceGlyph cell={BLACK_KING} />
                  </span>
                ) : (
                  <span className={`chs-emblem-king chs-emblem-${resultWinner}`}>
                    <PieceGlyph cell={resultWinner === WHITE ? WHITE_KING : BLACK_KING} />
                  </span>
                )}
              </div>
              <h2 className="chs-result-title" data-testid="result-title">
                {result.title}
              </h2>
              <p className="chs-result-sub">{result.subtitle}</p>
              <p className="chs-result-meta" data-testid="session-stats">
                共 {engine.history.length} 步
                {mode === 'ai'
                  ? ` · 本会话 ${session.wins} 胜 ${session.losses} 负 ${session.draws} 平`
                  : ' · 本地双人'}
              </p>
              <div className="chs-result-actions">
                <button
                  type="button"
                  data-testid="result-again"
                  className="chs-result-primary"
                  onClick={restartGame}
                >
                  再来一局
                </button>
                <button
                  type="button"
                  data-testid="result-view"
                  className="chs-result-secondary"
                  onClick={closeOverlay}
                >
                  查看棋盘
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
