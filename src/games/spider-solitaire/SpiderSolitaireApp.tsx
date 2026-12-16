import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SpiderSolitaireGame';
import {
  COLUMN_COUNT,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  SUIT_SYMBOLS,
  TOTAL_SETS,
  SpiderEngine,
  cardLabel,
  evaluateBest,
  formatDuration,
  getDifficulty,
  isRedSuit,
  rankLabel,
  sanitizeBestRecords,
  sanitizeDifficulty,
  type BestRecord,
  type BestRecords,
  type Card,
  type DifficultyId,
  type HintMove,
  type RemovedSet,
} from './engine';
import './spider-solitaire.css';

const store = storage.game('spider-solitaire');
const BEST_KEY = 'best';
const DIFFICULTY_KEY = 'difficulty';
const DEAL_ANIM_MS = 520;
const MOVE_ANIM_MS = 280;
const HINT_MS = 2600;
const TOAST_MS = 1900;
const SHAKE_MS = 340;
const CONFETTI_COLORS = ['#f4c15d', '#34d399', '#7dd3fc', '#f472b6', '#a78bfa', '#fb7185'];

type Selection = { column: number; index: number };

interface WinState {
  difficulty: DifficultyId;
  timeMs: number;
  moves: number;
  record: BestRecord;
  newBestTime: boolean;
  newBestMoves: boolean;
}

interface BoardSize {
  width: number;
  height: number;
}

interface Metrics {
  cardW: number;
  cardH: number;
  gap: number;
  pad: number;
  faceUpGap: number;
  faceDownGap: number;
}

interface GhostEntry {
  key: string;
  card: Card;
  x: number;
  y: number;
  dx: number;
  dy: number;
  delay: number;
}

const CONFETTI_PIECES = Array.from({ length: 28 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.6 + ((index * 3) % 5) * 0.22,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 4 + ((index * 5) % 5),
  height: 8 + ((index * 3) % 7),
  rotate: (index * 57) % 360,
}));

function loadBest(): BestRecords {
  return sanitizeBestRecords(store.get<unknown>(BEST_KEY, {}));
}

function loadDifficulty(): DifficultyId {
  return sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY));
}

function computeMetrics(size: BoardSize, columns: readonly (readonly Card[])[]): Metrics {
  const width = size.width > 0 ? size.width : 360;
  const height = size.height > 0 ? size.height : 460;
  const gap = width < 430 ? 2 : width < 640 ? 4 : 7;
  const pad = width < 430 ? 3 : 6;
  const fitWidth = (width - pad * 2 - gap * (COLUMN_COUNT - 1)) / COLUMN_COUNT;
  const cardW = Math.max(22, Math.min(74, Math.floor(fitWidth)));
  const cardH = Math.round(cardW * 1.42);

  let maxUnits = 0;
  for (const column of columns) {
    let units = 0;
    for (let index = 0; index < column.length - 1; index += 1) {
      units += column[index]!.faceUp ? 1 : 0.45;
    }
    maxUnits = Math.max(maxUnits, units);
  }

  const available = Math.max(0, height - pad * 2 - cardH);
  const baseUp = Math.max(11, cardH * 0.3);
  const fitted = maxUnits > 0 ? Math.max(11, Math.min(baseUp, available / maxUnits)) : baseUp;
  const faceUpGap = Math.round(fitted);
  const faceDownGap = Math.max(3, Math.round(faceUpGap * 0.44));
  return { cardW, cardH, gap, pad, faceUpGap, faceDownGap };
}

function columnOffsets(column: readonly Card[], up: number, down: number): number[] {
  const offsets: number[] = [];
  let top = 0;
  for (const card of column) {
    offsets.push(top);
    top += card.faceUp ? up : down;
  }
  return offsets;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="sp-stat">
      <span className="sp-stat-label">{label}</span>
      <strong className="sp-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function CardFace({ card }: { card: Card }) {
  const red = isRedSuit(card.suit);
  return (
    <span className={`sp-card-face${red ? ' is-red' : ' is-black'}`}>
      <span className="sp-card-corner">
        <span className="sp-rank">{rankLabel(card.rank)}</span>
        <span className="sp-suit">{SUIT_SYMBOLS[card.suit]}</span>
      </span>
      <span className="sp-card-pip" aria-hidden="true">
        {SUIT_SYMBOLS[card.suit]}
      </span>
    </span>
  );
}

function CardBack() {
  return (
    <span className="sp-card-back" aria-hidden="true">
      <span className="sp-card-back-emblem">♠</span>
    </span>
  );
}

export function SpiderSolitaireApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new SpiderEngine({ difficulty: loadDifficulty() }));
  const [difficulty, setDifficulty] = useState<DifficultyId>(() => engine.difficulty);
  const [best, setBest] = useState<BestRecords>(loadBest);
  const bestRef = useRef(best);
  const [, bump] = useReducer((value: number) => value + 1, 0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [hintMove, setHintMove] = useState<HintMove | null>(null);
  const [shake, setShake] = useState<number | 'stock' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [win, setWin] = useState<WinState | null>(null);
  const winRef = useRef<WinState | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [boardSize, setBoardSize] = useState<BoardSize>({ width: 0, height: 0 });
  const [arrivedIds, setArrivedIds] = useState<readonly string[]>([]);
  const [dealtIds, setDealtIds] = useState<readonly string[]>([]);
  const [ghosts, setGhosts] = useState<readonly GhostEntry[]>([]);
  const reducedMotion = useReducedMotion();

  const rootRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const columnRefs = useRef<(HTMLDivElement | null)[]>([]);
  const hintTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const shakeTimerRef = useRef<number | null>(null);
  const arrivedTimerRef = useRef<number | null>(null);
  const dealtTimerRef = useRef<number | null>(null);
  const ghostTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const measure = () => {
      const width = Math.floor(board.clientWidth);
      const height = Math.floor(board.clientHeight);
      setBoardSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = Date.now();
      if (next) engine.pause(now);
      else engine.resume(now);
      setPaused(next);
      setClock(now);
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine]);

  const started = engine.started;
  const won = engine.won;

  useEffect(() => {
    if (!started || paused || win) return;
    const id = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [started, paused, win]);

  useEffect(
    () => () => {
      for (const ref of [
        hintTimerRef,
        toastTimerRef,
        shakeTimerRef,
        arrivedTimerRef,
        dealtTimerRef,
        ghostTimerRef,
      ]) {
        if (ref.current !== null) window.clearTimeout(ref.current);
      }
    },
    [],
  );

  const clearHint = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    setHintMove(null);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_MS);
  }, []);

  const triggerShake = useCallback((target: number | 'stock') => {
    setShake(target);
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = window.setTimeout(() => {
      setShake(null);
      shakeTimerRef.current = null;
    }, SHAKE_MS);
  }, []);

  const clearAnimations = useCallback(() => {
    setArrivedIds([]);
    setDealtIds([]);
    setGhosts([]);
    for (const ref of [arrivedTimerRef, dealtTimerRef, ghostTimerRef]) {
      if (ref.current !== null) {
        window.clearTimeout(ref.current);
        ref.current = null;
      }
    }
  }, []);

  const finalizeWin = useCallback(
    (now: number) => {
      if (winRef.current) return;
      engine.finish(now);
      const timeMs = engine.elapsed(now);
      const evaluation = evaluateBest(bestRef.current, engine.difficulty, timeMs, engine.moves);
      bestRef.current = evaluation.best;
      setBest(evaluation.best);
      store.set(BEST_KEY, evaluation.best);
      const state: WinState = {
        difficulty: engine.difficulty,
        timeMs,
        moves: engine.moves,
        record: evaluation.record,
        newBestTime: evaluation.newBestTime,
        newBestMoves: evaluation.newBestMoves,
      };
      winRef.current = state;
      setWin(state);
      setOverlayOpen(true);
      setClock(now);
      setAnnouncement('全部八组完成，恭喜获胜！');
      sound.play('win');
    },
    [engine],
  );

  const metrics = computeMetrics(boardSize, engine.columns);
  const metricsRef = useRef(metrics);
  useEffect(() => {
    metricsRef.current = metrics;
  }, [metrics]);

  const spawnGhosts = useCallback(
    (removed: readonly RemovedSet[]) => {
      if (reducedMotion || removed.length === 0) return;
      const root = rootRef.current;
      const board = boardRef.current;
      if (!root) return;
      const rootRect = root.getBoundingClientRect();
      const boardRect = board?.getBoundingClientRect() ?? rootRect;
      const { cardW, cardH } = metricsRef.current;
      const entries: GhostEntry[] = [];
      const stamp = Date.now();
      for (const set of removed) {
        const element = columnRefs.current[set.column];
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        const visibleTop = Math.max(rect.top, boardRect.top);
        const visibleBottom = Math.min(rect.bottom, boardRect.bottom);
        const startX = rect.left - rootRect.left;
        const startY = Math.max(visibleTop, visibleBottom - cardH) - rootRect.top;
        const targetX = rootRect.width - cardW * 1.8 - startX;
        const targetY = boardRect.top - rootRect.top - cardH * 0.2 - startY;
        set.cards.forEach((card, index) => {
          entries.push({
            key: `${stamp}-${set.column}-${index}`,
            card,
            x: startX + index * 1.6,
            y: startY - index * 1.2,
            dx: targetX,
            dy: targetY,
            delay: index * 0.012,
          });
        });
      }
      if (entries.length === 0) return;
      setGhosts(entries);
      if (ghostTimerRef.current !== null) window.clearTimeout(ghostTimerRef.current);
      ghostTimerRef.current = window.setTimeout(
        () => {
          setGhosts([]);
          ghostTimerRef.current = null;
        },
        900 + entries.length * 8,
      );
    },
    [reducedMotion],
  );

  const animateArrived = useCallback(
    (ids: readonly string[]) => {
      if (reducedMotion || ids.length === 0) return;
      setArrivedIds(ids);
      if (arrivedTimerRef.current !== null) window.clearTimeout(arrivedTimerRef.current);
      arrivedTimerRef.current = window.setTimeout(() => {
        setArrivedIds([]);
        arrivedTimerRef.current = null;
      }, MOVE_ANIM_MS);
    },
    [reducedMotion],
  );

  const animateDealt = useCallback(
    (ids: readonly string[]) => {
      if (reducedMotion || ids.length === 0) return;
      setDealtIds(ids);
      if (dealtTimerRef.current !== null) window.clearTimeout(dealtTimerRef.current);
      dealtTimerRef.current = window.setTimeout(() => {
        setDealtIds([]);
        dealtTimerRef.current = null;
      }, DEAL_ANIM_MS);
    },
    [reducedMotion],
  );

  const attemptMove = useCallback(
    (source: Selection, toColumn: number, fallback?: Selection): boolean => {
      if (paused || engine.won) return false;
      const now = Date.now();
      const outcome = engine.move(source.column, source.index, toColumn);
      if (outcome.kind === 'move') {
        if (!engine.started) engine.begin(now);
        setSelection(null);
        clearHint();
        setClock(now);
        const targetColumn = engine.columns[toColumn] ?? [];
        animateArrived(
          targetColumn
            .slice(Math.max(0, targetColumn.length - outcome.count))
            .map((card) => card.id),
        );
        spawnGhosts(outcome.removed);
        bump();
        if (outcome.won) {
          finalizeWin(now);
          return true;
        }
        sound.play('move');
        if (outcome.flipped) sound.play('flip');
        if (outcome.removed.length > 0) {
          sound.play('score');
          sound.play('match');
          setAnnouncement(
            `完成第 ${engine.completedSets} 组，共 ${TOTAL_SETS} 组，还剩 ${
              TOTAL_SETS - engine.completedSets
            } 组`,
          );
        } else {
          setAnnouncement(`移动了 ${outcome.count} 张牌到第 ${toColumn + 1} 列`);
        }
        return true;
      }

      sound.play('error');
      triggerShake(toColumn);
      if (fallback && engine.canSelect(fallback.column, fallback.index)) {
        setSelection(fallback);
      }
      return false;
    },
    [animateArrived, clearHint, engine, finalizeWin, paused, spawnGhosts, triggerShake],
  );

  const handleCardClick = useCallback(
    (column: number, index: number) => {
      if (paused || engine.won) return;
      const card = engine.columns[column]?.[index];
      if (!card) return;
      if (!card.faceUp) {
        sound.play('error');
        triggerShake(column);
        return;
      }

      if (selection) {
        if (selection.column === column) {
          if (selection.index === index) {
            setSelection(null);
            sound.play('click');
            return;
          }
          if (engine.canSelect(column, index)) {
            setSelection({ column, index });
            clearHint();
            sound.play('select');
          } else {
            sound.play('error');
            triggerShake(column);
          }
          return;
        }
        attemptMove(selection, column, { column, index });
        return;
      }

      if (engine.canSelect(column, index)) {
        setSelection({ column, index });
        clearHint();
        setAnnouncement(`已选中第 ${column + 1} 列从第 ${index + 1} 张开始的牌，请点目标列`);
        sound.play('select');
      } else {
        sound.play('error');
        triggerShake(column);
      }
    },
    [attemptMove, clearHint, engine, paused, selection, triggerShake],
  );

  const handleColumnClick = useCallback(
    (column: number) => {
      if (paused || engine.won) return;
      if (selection) {
        if (selection.column === column) {
          setSelection(null);
          sound.play('click');
          return;
        }
        attemptMove(selection, column);
        return;
      }
      const pile = engine.columns[column] ?? [];
      const index = pile.length - 1;
      if (index < 0) return;
      if (engine.canSelect(column, index)) {
        setSelection({ column, index });
        clearHint();
        sound.play('select');
      }
    },
    [attemptMove, clearHint, engine, paused, selection],
  );

  const handleDeal = useCallback(() => {
    if (paused) return;
    if (engine.won) {
      showToast('本局已经完成');
      return;
    }
    const now = Date.now();
    const outcome = engine.deal();
    if (outcome.kind === 'deal') {
      if (!engine.started) engine.begin(now);
      setSelection(null);
      clearHint();
      setClock(now);
      animateDealt(outcome.dealt.map((entry) => entry.card.id));
      spawnGhosts(outcome.removed);
      bump();
      if (outcome.won) {
        finalizeWin(now);
        return;
      }
      sound.play('tick');
      if (outcome.removed.length > 0) {
        sound.play('score');
        sound.play('match');
      }
      setAnnouncement(
        `已发牌，每列一张，牌堆剩余 ${outcome.remaining} 张，还能发 ${engine.stockDealsRemaining} 轮`,
      );
      return;
    }
    if (outcome.kind === 'invalid') {
      sound.play('error');
      triggerShake('stock');
      if (outcome.reason === 'empty-column') {
        showToast('有空列时不能发牌，先填满空列');
      } else {
        showToast('牌堆已经发完了');
      }
    }
  }, [animateDealt, clearHint, engine, finalizeWin, paused, showToast, spawnGhosts, triggerShake]);

  const handleUndo = useCallback(() => {
    if (paused || !engine.canUndo) return;
    if (!engine.undo()) return;
    setSelection(null);
    clearHint();
    clearAnimations();
    setClock(Date.now());
    setAnnouncement('已撤销上一步');
    bump();
    sound.play('click');
  }, [clearAnimations, clearHint, engine, paused]);

  const handleHint = useCallback(() => {
    if (paused || engine.won) return;
    const next = engine.hint();
    setSelection(null);
    clearHint();
    if (!next) {
      sound.play('error');
      showToast('没有可移动的牌，试试撤销或新局');
      return;
    }
    sound.play('select');
    if (next.kind === 'deal') {
      setAnnouncement('没有可移动的牌，建议点击发牌堆继续');
      showToast('没有可移动的牌，点「发牌」继续');
      return;
    }
    setHintMove(next);
    setAnnouncement(
      `提示：把第 ${next.fromColumn + 1} 列第 ${next.index + 1} 张起的牌移到第 ${
        next.toColumn + 1
      } 列`,
    );
    hintTimerRef.current = window.setTimeout(() => {
      setHintMove(null);
      hintTimerRef.current = null;
    }, HINT_MS);
  }, [clearHint, engine, paused, showToast]);

  const resetRoundUi = useCallback(() => {
    setSelection(null);
    clearHint();
    clearAnimations();
    winRef.current = null;
    setWin(null);
    setOverlayOpen(false);
    setToast(null);
    setShake(null);
    setClock(Date.now());
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = null;
    }
  }, [clearAnimations, clearHint]);

  const handleNewGame = useCallback(() => {
    if (paused) return;
    engine.restart();
    resetRoundUi();
    setAnnouncement('新的一局开始');
    bump();
    sound.play('click');
  }, [engine, paused, resetRoundUi]);

  const handleDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      store.set(DIFFICULTY_KEY, id);
      setDifficulty(id);
      engine.restart(id);
      resetRoundUi();
      setAnnouncement(`切换到${getDifficulty(id).label}难度，新的一局开始`);
      bump();
      sound.play('click');
    },
    [difficulty, engine, paused, resetRoundUi],
  );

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
      if (event.key === 'Escape') {
        if (overlayOpen) {
          event.preventDefault();
          setOverlayOpen(false);
          return;
        }
        if (hintMove) {
          event.preventDefault();
          clearHint();
          return;
        }
        if (selection) {
          event.preventDefault();
          setSelection(null);
          sound.play('click');
        }
        return;
      }
      if (paused) return;
      if (
        target &&
        (target.tagName === 'BUTTON' || target.tagName === 'A') &&
        (event.key === ' ' || event.key === 'Enter')
      ) {
        return;
      }
      if (event.key === 'u' || event.key === 'U') {
        event.preventDefault();
        handleUndo();
        return;
      }
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        handleNewGame();
        return;
      }
      if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        handleHint();
        return;
      }
      if (event.key === ' ' || event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        handleDeal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    clearHint,
    handleDeal,
    handleHint,
    handleNewGame,
    handleUndo,
    hintMove,
    overlayOpen,
    paused,
    selection,
  ]);

  const offsetsByColumn = engine.columns.map((column) =>
    columnOffsets(column, metrics.faceUpGap, metrics.faceDownGap),
  );
  const maxStack = offsetsByColumn.reduce((tallest, offsets) => {
    if (offsets.length === 0) return tallest;
    return Math.max(tallest, offsets[offsets.length - 1]! + metrics.cardH);
  }, metrics.cardH);
  const boardInner = Math.max(metrics.cardH, boardSize.height - metrics.pad * 2);
  const columnHeight = Math.max(boardInner, maxStack);
  const arrivedSet = useMemo(() => new Set(arrivedIds), [arrivedIds]);
  const dealtSet = useMemo(() => new Set(dealtIds), [dealtIds]);
  const validTargets = selection
    ? engine.columns.map((_, column) => engine.canMove(selection.column, selection.index, column))
    : [];
  const elapsedMs = engine.elapsed(clock);
  const bestForDifficulty = best[difficulty];
  const difficultyInfo = getDifficulty(difficulty);
  const setDots = Array.from({ length: TOTAL_SETS }, (_, index) => index < engine.completedSets);

  const rootStyle = {
    '--sp-card-w': `${metrics.cardW}px`,
    '--sp-card-h': `${metrics.cardH}px`,
    '--sp-gap': `${metrics.gap}px`,
    '--sp-pad': `${metrics.pad}px`,
    '--sp-fan-up': `${metrics.faceUpGap}px`,
    '--sp-fan-down': `${metrics.faceDownGap}px`,
  } as CSSProperties;

  const footerHint = engine.won
    ? '全部 8 组完成！'
    : engine.dealBlockedByEmptyColumn && engine.stock.length > 0
      ? '有空列：先填满空列才能发牌'
      : engine.stock.length === 0
        ? '牌堆已空：整理牌列，凑齐同花 K→A'
        : '点击明牌选中，再点目标列移动';

  return (
    <div
      ref={rootRef}
      className={`sp-root${paused ? ' is-paused' : ''}${win ? ' is-won' : ''}`}
      style={rootStyle}
      data-testid="spider-root"
      data-difficulty={difficulty}
      data-status={won ? 'won' : paused ? 'paused' : 'playing'}
    >
      <div className="sp-shell">
        <header className="sp-header">
          <div className="sp-brand">
            <h1 className="sp-title">蜘蛛纸牌</h1>
            <p className="sp-sub">Spider Solitaire · {difficultyInfo.label}</p>
          </div>

          <div className="sp-diffs" role="group" aria-label="难度选择">
            {DIFFICULTIES.map((info) => (
              <button
                key={info.id}
                type="button"
                className="sp-diff"
                aria-pressed={difficulty === info.id}
                title={info.description}
                data-testid={`difficulty-${info.id}`}
                disabled={paused}
                onClick={() => handleDifficulty(info.id)}
              >
                {info.label}
              </button>
            ))}
          </div>

          <div className="sp-stats">
            <Stat label="用时" value={formatDuration(elapsedMs)} testId="time" />
            <Stat label="步数" value={String(engine.moves)} testId="moves" />
            <Stat label="成套" value={`${engine.completedSets}/${TOTAL_SETS}`} testId="sets" />
          </div>

          <div className="sp-actions">
            <button
              type="button"
              className="sp-btn"
              data-testid="undo"
              title="撤销（U）"
              disabled={paused || !engine.canUndo}
              onClick={handleUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="sp-btn"
              data-testid="hint"
              title="提示（H）"
              disabled={paused || engine.won}
              onClick={handleHint}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              data-testid="new-game"
              title="新局（N）"
              disabled={paused}
              onClick={handleNewGame}
            >
              <span aria-hidden="true">＋</span> 新局
            </button>
          </div>
        </header>

        <div
          ref={boardRef}
          className="sp-board"
          data-testid="board"
          aria-label="蜘蛛纸牌牌桌，共十列"
        >
          <div className="sp-columns" style={{ height: columnHeight }}>
            {engine.columns.map((column, columnIndex) => {
              const offsets = offsetsByColumn[columnIndex] ?? [];
              const isTarget = selection !== null && validTargets[columnIndex] === true;
              const isSource = selection !== null && selection.column === columnIndex;
              const isHintTarget =
                hintMove !== null && hintMove.kind === 'move' && hintMove.toColumn === columnIndex;
              const classes = ['sp-column'];
              if (isTarget) classes.push('is-target');
              if (isSource) classes.push('is-source');
              if (isHintTarget) classes.push('is-hint-target');
              if (shake === columnIndex) classes.push('is-shaking');
              return (
                <div
                  key={columnIndex}
                  ref={(element) => {
                    columnRefs.current[columnIndex] = element;
                  }}
                  className={classes.join(' ')}
                  style={{ height: columnHeight }}
                  role="group"
                  aria-label={`第 ${columnIndex + 1} 列，${column.length} 张牌`}
                  data-testid={`column-${columnIndex}`}
                  onClick={() => handleColumnClick(columnIndex)}
                >
                  <span className="sp-column-slot" aria-hidden="true">
                    <span className="sp-slot-mark">♠</span>
                  </span>
                  {column.map((card, index) => {
                    const isTop = index === column.length - 1;
                    const inSelection =
                      selection !== null &&
                      selection.column === columnIndex &&
                      index >= selection.index;
                    const inHint =
                      hintMove !== null &&
                      hintMove.kind === 'move' &&
                      hintMove.fromColumn === columnIndex &&
                      index >= hintMove.index;
                    const cardClasses = ['sp-card'];
                    if (card.faceUp) cardClasses.push('is-up');
                    else cardClasses.push('is-down');
                    if (inSelection) cardClasses.push('is-selected');
                    if (inHint) cardClasses.push('is-hint-source');
                    if (arrivedSet.has(card.id)) cardClasses.push('is-arriving');
                    if (dealtSet.has(card.id)) cardClasses.push('is-dealing');
                    return (
                      <button
                        key={card.id}
                        type="button"
                        className={cardClasses.join(' ')}
                        style={{ top: `${offsets[index] ?? 0}px`, zIndex: index + 1 }}
                        tabIndex={isTop ? 0 : -1}
                        aria-label={
                          card.faceUp
                            ? `第 ${columnIndex + 1} 列第 ${index + 1} 张，${cardLabel(card)}`
                            : `第 ${columnIndex + 1} 列第 ${index + 1} 张，背面牌`
                        }
                        aria-pressed={inSelection}
                        data-testid={`card-${columnIndex}-${index}`}
                        data-card-id={card.id}
                        data-face-up={card.faceUp ? 'true' : 'false'}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleCardClick(columnIndex, index);
                        }}
                      >
                        {card.faceUp ? <CardFace card={card} /> : <CardBack />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <footer className="sp-footer">
          <span className="sp-footer-hint">{footerHint}</span>
          <span
            className="sp-set-dots"
            role="img"
            aria-label={`已完成 ${engine.completedSets} 组，共 ${TOTAL_SETS} 组`}
          >
            {setDots.map((filled, index) => (
              <span
                key={index}
                className={`sp-set-dot${filled ? ' is-filled' : ''}`}
                aria-hidden="true"
              />
            ))}
          </span>
          <span className="sp-best" data-testid="best">
            最佳 {bestForDifficulty ? formatDuration(bestForDifficulty.timeMs) : '—'}
            {bestForDifficulty ? ` · ${bestForDifficulty.moves} 步` : ''}
          </span>
          {win && !overlayOpen && (
            <button
              type="button"
              className="sp-btn sp-btn-gold"
              data-testid="show-result"
              onClick={() => {
                setOverlayOpen(true);
                sound.play('click');
              }}
            >
              查看结算
            </button>
          )}
          <button
            type="button"
            className={`sp-stock${shake === 'stock' ? ' is-shaking' : ''}`}
            data-testid="stock"
            aria-label={
              engine.stock.length > 0 ? `发牌，剩余 ${engine.stockDealsRemaining} 轮` : '牌堆已发完'
            }
            title="发牌（空格 / D）"
            disabled={paused || engine.won || engine.stock.length === 0}
            onClick={handleDeal}
          >
            <span className="sp-stock-cards" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="sp-stock-text">
              <span>发牌</span>
              <strong>
                {engine.stock.length > 0 ? `剩 ${engine.stockDealsRemaining} 轮` : '已发完'}
              </strong>
            </span>
          </button>
        </footer>
      </div>

      {ghosts.length > 0 && (
        <div className="sp-ghosts" aria-hidden="true">
          {ghosts.map((ghost) => (
            <span
              key={ghost.key}
              className="sp-ghost"
              style={
                {
                  left: `${ghost.x}px`,
                  top: `${ghost.y}px`,
                  animationDelay: `${ghost.delay}s`,
                  '--sp-fly-x': `${ghost.dx}px`,
                  '--sp-fly-y': `${ghost.dy}px`,
                } as CSSProperties
              }
            >
              <CardFace card={ghost.card} />
            </span>
          ))}
        </div>
      )}

      {toast && (
        <div className="sp-toast" role="status">
          {toast}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {paused && !win && (
        <div className="sp-overlay sp-pause-overlay" data-testid="pause-overlay" role="status">
          <div className="sp-pause-card">
            <span className="sp-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <span className="sp-pause-title">已暂停</span>
            <span className="sp-pause-sub">计时冻结 · 牌桌已锁定</span>
          </div>
        </div>
      )}

      {win && overlayOpen && (
        <div
          className="sp-overlay sp-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="胜利结算"
        >
          <div className="sp-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
                style={{
                  left: `${piece.left}%`,
                  backgroundColor: piece.color,
                  width: `${piece.width}px`,
                  height: `${piece.height}px`,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  transform: `rotate(${piece.rotate}deg)`,
                }}
              />
            ))}
          </div>
          <div className="sp-win-card">
            <div className="sp-win-kicker">八组归位 · {getDifficulty(win.difficulty).label}</div>
            <h2 className="sp-win-title">蜘蛛纸牌完成！</h2>
            <p className="sp-win-sub">所有 K→A 同花序列都收好了</p>
            <div className="sp-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatDuration(win.timeMs)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{win.moves}</strong>
              </div>
              <div>
                <span>成套</span>
                <strong>
                  {TOTAL_SETS}/{TOTAL_SETS}
                </strong>
              </div>
            </div>
            <div className="sp-win-best" data-testid="win-best">
              该难度最佳 <strong>{formatDuration(win.record.timeMs)}</strong> ·{' '}
              <strong>{win.record.moves}</strong> 步
            </div>
            {(win.newBestTime || win.newBestMoves) && (
              <div className="sp-win-badges" data-testid="new-record">
                {win.newBestTime && <span>★ 最快用时</span>}
                {win.newBestMoves && <span>★ 最少步数</span>}
              </div>
            )}
            <div className="sp-win-actions">
              <button
                type="button"
                className="sp-btn sp-btn-primary sp-btn-lg"
                data-testid="win-new-game"
                onClick={handleNewGame}
              >
                再来一局
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-lg"
                data-testid="win-close"
                onClick={() => {
                  setOverlayOpen(false);
                  sound.play('click');
                }}
              >
                查看牌桌
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
