import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  COLUMN_COUNT,
  FREE_CELL_COUNT,
  FreeCellEngine,
  SUITS,
  SUIT_LABELS,
  SUIT_SYMBOLS,
  cardLabel,
  formatDuration,
  foundationIndexForSuit,
  isRedSuit,
  rankLabel,
  recordWin,
  sanitizeStats,
  type Card,
  type CardSource,
  type CardTarget,
  type FreeCellStats,
} from './engine';
import './freecell.css';

const store = storage.game('freecell');
const STATS_KEY = 'stats';
const AUTO_STEP_MS = 110;
const DOUBLE_TAP_MS = 320;
const MAX_CARD_WIDTH = 96;

type Selection = CardSource;

interface WinState {
  moves: number;
  seconds: number;
  firstWin: boolean;
  newBestMoves: boolean;
  newBestTime: boolean;
  stats: FreeCellStats;
}

interface LayoutSize {
  width: number;
  height: number;
}

interface BoardMetrics {
  cardW: number;
  cardH: number;
  gap: number;
  offset: number;
  boardW: number;
  topGap: number;
  tableauH: number;
}

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 30 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: ((index * 7) % 10) * 0.06,
  duration: 1.7 + ((index * 3) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 4 + ((index * 5) % 5),
  height: 8 + ((index * 3) % 7),
  rotate: (index * 53) % 360,
}));

function loadStats(): FreeCellStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function selectionCards(engine: FreeCellEngine, selection: Selection | null): Card[] {
  if (!selection) return [];
  if (selection.zone === 'freecell') {
    const card = engine.freeCells[selection.cell];
    return card ? [card] : [];
  }
  return engine.columns[selection.column]?.slice(selection.index) ?? [];
}

function computeMetrics(layout: LayoutSize, columns: readonly (readonly Card[])[]): BoardMetrics {
  const width = layout.width > 0 ? layout.width : 344;
  const height = layout.height > 0 ? layout.height : 460;
  const gap = width < 420 ? 2 : width < 620 ? 5 : 8;
  const sidePad = width < 420 ? 4 : 12;
  const topGap = gap + 4;
  const widthFit = (width - sidePad * 2 - gap * (COLUMN_COUNT - 1)) / COLUMN_COUNT;
  // On short (landscape phone) boards, cap the card height so the top row plus a few
  // fanned cards stay visible instead of one giant, clipped card. The board scrolls
  // vertically for deep columns.
  const heightFit = Math.max(56, (height - topGap - 12) / 2.6);
  const cardW = Math.max(
    24,
    Math.min(MAX_CARD_WIDTH, Math.floor(Math.min(widthFit, heightFit / 1.4))),
  );
  const cardH = Math.round(cardW * 1.4);

  let maxExtra = 0;
  for (const column of columns) maxExtra = Math.max(maxExtra, column.length - 1);

  const tableauH = Math.max(cardH, height - cardH - topGap - 8);
  // Narrow cards need a taller fan strip so each card keeps a usable touch target.
  const baseOffset = cardH * (cardW < 44 ? 0.42 : 0.34);
  const minOffset = Math.max(cardW < 44 ? 14 : 11, Math.round(cardH * 0.24));
  const fit = maxExtra > 0 ? (tableauH - cardH) / maxExtra : baseOffset;
  const offset = Math.max(minOffset, Math.min(baseOffset, fit));

  return {
    cardW,
    cardH,
    gap,
    offset,
    boardW: cardW * COLUMN_COUNT + gap * (COLUMN_COUNT - 1),
    topGap,
    tableauH,
  };
}

function Stat({
  label,
  value,
  testId,
  accent,
}: {
  label: string;
  value: string | number;
  testId: string;
  accent?: boolean;
}) {
  return (
    <div className={`fc-stat${accent ? ' fc-stat-accent' : ''}`}>
      <span className="fc-stat-label">{label}</span>
      <strong className="fc-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function CardFace({ card }: { card: Card }) {
  const red = isRedSuit(card.suit);
  return (
    <span className={`fc-card-face ${red ? 'is-red' : 'is-black'}`}>
      <span className="fc-card-corner fc-card-corner-tl">
        <span className="fc-card-rank">{rankLabel(card.rank)}</span>
        <span className="fc-card-suit">{SUIT_SYMBOLS[card.suit]}</span>
      </span>
      <span className="fc-card-center" aria-hidden="true">
        {SUIT_SYMBOLS[card.suit]}
      </span>
      <span className="fc-card-corner fc-card-corner-br" aria-hidden="true">
        <span className="fc-card-rank">{rankLabel(card.rank)}</span>
        <span className="fc-card-suit">{SUIT_SYMBOLS[card.suit]}</span>
      </span>
    </span>
  );
}

export function FreecellApp() {
  const [engine] = useState(() => new FreeCellEngine());
  const [, bump] = useReducer((value: number) => value + 1, 0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [stats, setStats] = useState<FreeCellStats>(loadStats);
  const statsRef = useRef(stats);
  const [win, setWin] = useState<WinState | null>(null);
  const winRef = useRef<WinState | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startedAtRef = useRef<number | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const autoTimerRef = useRef<number | null>(null);
  const [shaking, setShaking] = useState(false);
  const shakeTimerRef = useRef<number | null>(null);
  const [layout, setLayout] = useState<LayoutSize>({ width: 0, height: 0 });
  const boardRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<{ key: string; time: number } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null || winRef.current) return;
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const measure = () => {
      const width = Math.floor(board.clientWidth);
      const height = Math.floor(board.clientHeight);
      setLayout((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, []);

  useEffect(
    () => () => {
      if (autoTimerRef.current !== null) window.clearInterval(autoTimerRef.current);
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    },
    [],
  );

  const ensureTimer = useCallback(() => {
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
      setElapsed(0);
    }
  }, []);

  const stopAuto = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    setAutoRunning(false);
  }, []);

  const triggerShake = useCallback(() => {
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    setShaking(false);
    window.requestAnimationFrame(() => {
      setShaking(true);
      shakeTimerRef.current = window.setTimeout(() => {
        setShaking(false);
        shakeTimerRef.current = null;
      }, 300);
    });
  }, []);

  const updateStats = useCallback((next: FreeCellStats) => {
    statsRef.current = next;
    setStats(next);
  }, []);

  const finalizeWin = useCallback(() => {
    if (winRef.current) return;
    stopAuto();
    const seconds =
      startedAtRef.current === null
        ? 1
        : Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
    const result = recordWin(statsRef.current, engine.moves, seconds);
    updateStats(result.stats);
    store.set(STATS_KEY, result.stats);
    const state: WinState = {
      moves: engine.moves,
      seconds,
      firstWin: result.firstWin,
      newBestMoves: result.newBestMoves,
      newBestTime: result.newBestTime,
      stats: result.stats,
    };
    winRef.current = state;
    setWin(state);
    setOverlayOpen(true);
    setSelection(null);
    setElapsed(seconds);
    sound.play('win');
  }, [engine, stopAuto, updateStats]);

  const startNewGame = useCallback(() => {
    stopAuto();
    engine.restart();
    lastTapRef.current = null;
    setSelection(null);
    winRef.current = null;
    setWin(null);
    setOverlayOpen(false);
    startedAtRef.current = null;
    setElapsed(0);
    bump();
    sound.play('click');
  }, [engine, stopAuto]);

  const isDoubleTap = useCallback((key: string) => {
    const now = Date.now();
    const last = lastTapRef.current;
    const double = last !== null && last.key === key && now - last.time <= DOUBLE_TAP_MS;
    lastTapRef.current = double ? null : { key, time: now };
    return double;
  }, []);

  const attemptMove = useCallback(
    (source: Selection, target: CardTarget) => {
      if (autoRunning || winRef.current) return;
      const outcome = engine.move(source, target);
      if (outcome.kind === 'move') {
        ensureTimer();
        setSelection(null);
        bump();
        if (outcome.won) {
          finalizeWin();
        } else if (outcome.to.zone === 'foundation') {
          sound.play(outcome.completedSuit ? 'match' : 'score');
        } else if (outcome.to.zone === 'freecell') {
          sound.play('bounce');
        } else {
          sound.play('move');
        }
      } else if (outcome.kind === 'invalid') {
        sound.play('error');
        triggerShake();
      }
    },
    [autoRunning, engine, ensureTimer, finalizeWin, triggerShake],
  );

  const quickSend = useCallback(
    (source: Selection): boolean => {
      if (autoRunning || winRef.current) return false;
      if (engine.canSendToFoundation(source)) {
        const outcome = engine.sendToFoundation(source);
        if (outcome.kind === 'move') {
          ensureTimer();
          setSelection(null);
          bump();
          if (outcome.won) finalizeWin();
          else sound.play(outcome.completedSuit ? 'match' : 'score');
          return true;
        }
        return false;
      }

      const single =
        source.zone === 'freecell' ||
        (engine.columns[source.column]?.length ?? 0) === source.index + 1;
      if (!single) return false;
      for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
        if (engine.freeCells[cell] !== null) continue;
        const target: CardTarget = { zone: 'freecell', cell };
        if (!engine.canMove(source, target)) continue;
        attemptMove(source, target);
        return true;
      }
      return false;
    },
    [attemptMove, autoRunning, engine, ensureTimer, finalizeWin],
  );

  const handleCard = useCallback(
    (column: number, index: number) => {
      if (autoRunning || winRef.current) return;
      const card = engine.columns[column]?.[index];
      if (!card) return;
      const source: Selection = { zone: 'column', column, index };
      if (isDoubleTap(`c:${column}:${index}:${card.id}`) && quickSend(source)) return;

      if (selection) {
        if (selection.zone === 'column' && selection.column === column) {
          if (selection.index === index) {
            setSelection(null);
            sound.play('click');
            return;
          }
          if (engine.canSelect(source)) {
            setSelection(source);
            sound.play('select');
          } else {
            sound.play('error');
            triggerShake();
          }
          return;
        }
        attemptMove(selection, { zone: 'column', column });
        return;
      }

      if (engine.canSelect(source)) {
        setSelection(source);
        sound.play('select');
      } else {
        sound.play('error');
        triggerShake();
      }
    },
    [attemptMove, autoRunning, engine, isDoubleTap, quickSend, selection, triggerShake],
  );

  const handleColumn = useCallback(
    (column: number) => {
      if (autoRunning || winRef.current) return;
      if (selection) {
        if (selection.zone === 'column' && selection.column === column) {
          setSelection(null);
          sound.play('click');
          return;
        }
        attemptMove(selection, { zone: 'column', column });
        return;
      }
      const pile = engine.columns[column] ?? [];
      const index = pile.length - 1;
      if (index < 0) return;
      const source: Selection = { zone: 'column', column, index };
      if (engine.canSelect(source)) {
        setSelection(source);
        sound.play('select');
      }
    },
    [attemptMove, autoRunning, engine, selection],
  );

  const handleFreeCell = useCallback(
    (cell: number) => {
      if (autoRunning || winRef.current) return;
      const card = engine.freeCells[cell];
      const source: Selection = { zone: 'freecell', cell };

      if (selection) {
        if (selection.zone === 'freecell' && selection.cell === cell) {
          setSelection(null);
          sound.play('click');
          return;
        }
        attemptMove(selection, { zone: 'freecell', cell });
        return;
      }

      if (!card) return;
      if (isDoubleTap(`f:${cell}:${card.id}`) && quickSend(source)) return;
      if (engine.canSelect(source)) {
        setSelection(source);
        sound.play('select');
      }
    },
    [attemptMove, autoRunning, engine, isDoubleTap, quickSend, selection],
  );

  const handleFoundation = useCallback(
    (index: number) => {
      if (autoRunning || winRef.current || !selection) return;
      const card = selectionCards(engine, selection)[0];
      if (!card) return;
      if (foundationIndexForSuit(card.suit) !== index) {
        sound.play('error');
        triggerShake();
        return;
      }
      attemptMove(selection, { zone: 'foundation', index });
    },
    [attemptMove, autoRunning, engine, selection, triggerShake],
  );

  const handleUndo = useCallback(() => {
    if (autoRunning || winRef.current || !engine.canUndo) return;
    if (!engine.undo()) return;
    setSelection(null);
    bump();
    sound.play('click');
  }, [autoRunning, engine]);

  const handleAutoCollect = useCallback(() => {
    if (winRef.current || autoTimerRef.current !== null || !engine.canAutoCollect) return;
    ensureTimer();
    setSelection(null);
    setAutoRunning(true);
    autoTimerRef.current = window.setInterval(() => {
      const step = engine.autoCollectStep();
      if (!step) {
        stopAuto();
        bump();
        return;
      }
      if (step.won) {
        stopAuto();
        bump();
        finalizeWin();
        return;
      }
      sound.play(step.completedSuit ? 'match' : 'tick');
      bump();
    }, AUTO_STEP_MS);
  }, [engine, ensureTimer, finalizeWin, stopAuto]);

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
        if (selection) {
          event.preventDefault();
          setSelection(null);
          sound.play('click');
        }
        return;
      }
      if (winRef.current || autoRunning) return;
      if (event.key === 'u' || event.key === 'U' || event.key === 'Backspace') {
        event.preventDefault();
        handleUndo();
        return;
      }
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        startNewGame();
        return;
      }
      if (event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        handleAutoCollect();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [autoRunning, handleAutoCollect, handleUndo, overlayOpen, selection, startNewGame]);

  const metrics = computeMetrics(layout, engine.columns);
  const { cardW, cardH, gap, boardW } = metrics;
  const selectedRun = selectionCards(engine, selection);
  const selectedCard = selectedRun[0] ?? null;
  const canSend = selection !== null && engine.canSendToFoundation(selection);
  const sendTarget = canSend && selectedCard ? foundationIndexForSuit(selectedCard.suit) : -1;
  const validColumns = selection
    ? engine.columns.map((_, column) => engine.canMove(selection, { zone: 'column', column }))
    : [];
  const freeCellTargets = selection !== null && selectedRun.length === 1;

  const rootStyle = {
    '--fc-card-w': `${cardW}px`,
    '--fc-card-h': `${cardH}px`,
    '--fc-gap': `${gap}px`,
    '--fc-offset': `${metrics.offset}px`,
    '--fc-top-gap': `${metrics.topGap}px`,
  } as CSSProperties;

  const bestTimeLabel =
    stats.bestTimeSeconds === null ? '—' : formatDuration(stats.bestTimeSeconds);
  const bestMovesLabel = stats.bestMoves === null ? '—' : String(stats.bestMoves);

  return (
    <div
      className={`fc-root${shaking ? ' is-shaking' : ''}${win ? ' is-won' : ''}${
        autoRunning ? ' is-auto' : ''
      }`}
      style={rootStyle}
      data-testid="freecell-root"
      data-status={win ? 'won' : 'playing'}
      data-card-width={cardW}
      data-compact={cardW < 52 ? 'true' : undefined}
      data-moves={engine.moves}
    >
      <div className="fc-shell">
        <header className="fc-header">
          <div className="fc-heading">
            <h1 className="fc-title">空当接龙</h1>
            <div className="fc-sub">
              FreeCell · 4 自由格 · <span data-testid="wins">胜局 {stats.wins}</span>
            </div>
          </div>
          <div className="fc-stats">
            <Stat label="时间" value={formatDuration(elapsed)} testId="fc-elapsed" />
            <Stat label="步数" value={engine.moves} testId="fc-moves" />
            <Stat label="最佳用时" value={bestTimeLabel} testId="fc-best" accent />
          </div>
          <div className="fc-actions">
            <button
              type="button"
              className="fc-btn"
              onClick={handleUndo}
              disabled={!engine.canUndo || autoRunning}
              title="撤销（U）"
              data-testid="fc-undo"
            >
              ↶ 撤销
            </button>
            {(engine.canAutoCollect || autoRunning) && (
              <button
                type="button"
                className="fc-btn fc-btn-auto"
                onClick={handleAutoCollect}
                disabled={autoRunning}
                title="自动把安全的牌送进基础堆（A）"
                data-testid="fc-auto-collect"
              >
                {autoRunning ? '收牌中…' : '✦ 自动收牌'}
              </button>
            )}
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              onClick={startNewGame}
              title="新局（N）"
              data-testid="fc-new-game"
            >
              新局
            </button>
          </div>
        </header>

        <div className="fc-board" ref={boardRef} aria-busy={autoRunning}>
          <div className="fc-top" style={{ width: boardW, gap }}>
            {engine.freeCells.map((card, cell) => {
              const isTarget = freeCellTargets && card === null;
              return (
                <div
                  key={`free-${cell}`}
                  className={`fc-slot fc-freecell${card ? ' is-filled' : ''}${
                    isTarget ? ' is-target' : ''
                  }`}
                  role="button"
                  tabIndex={0}
                  style={{ width: cardW, height: cardH }}
                  aria-label={`自由格 ${cell + 1}${card ? `，${cardLabel(card)}` : '，空'}`}
                  onClick={() => handleFreeCell(cell)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleFreeCell(cell);
                    }
                  }}
                  data-testid={`freecell-${cell}`}
                  data-occupied={card ? 'true' : 'false'}
                  data-card={card ? card.id : ''}
                >
                  {card ? (
                    <span
                      className={`fc-card fc-card-static${
                        selection?.zone === 'freecell' && selection.cell === cell
                          ? ' is-selected'
                          : ''
                      }`}
                    >
                      <CardFace card={card} />
                    </span>
                  ) : (
                    <span className="fc-slot-mark" aria-hidden="true">
                      <span className="fc-slot-icon">◇</span>
                      <span className="fc-slot-label">自由格</span>
                    </span>
                  )}
                </div>
              );
            })}
            {SUITS.map((suit, index) => {
              const pile = engine.foundations[index] ?? [];
              const top = pile[pile.length - 1] ?? null;
              const isTarget = sendTarget === index;
              return (
                <div
                  key={`foundation-${suit}`}
                  className={`fc-slot fc-foundation${top ? ' is-filled' : ''}${
                    isTarget ? ' is-target' : ''
                  }`}
                  role="button"
                  tabIndex={0}
                  style={{ width: cardW, height: cardH }}
                  aria-label={`${SUIT_LABELS[suit]}基础堆${top ? `，顶牌${cardLabel(top)}` : '，空'}`}
                  onClick={() => handleFoundation(index)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleFoundation(index);
                    }
                  }}
                  data-testid={`foundation-${suit}`}
                  data-top={top ? top.id : ''}
                >
                  {top ? (
                    <span className="fc-card fc-card-static">
                      <CardFace card={top} />
                    </span>
                  ) : (
                    <span className="fc-slot-mark" aria-hidden="true">
                      <span className={`fc-slot-suit${isRedSuit(suit) ? ' is-red' : ' is-black'}`}>
                        {SUIT_SYMBOLS[suit]}
                      </span>
                      <span className="fc-slot-label">基础</span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="fc-tableau" style={{ width: boardW, gap, marginTop: metrics.topGap }}>
            {engine.columns.map((column, columnIndex) => {
              const isTarget = validColumns[columnIndex] === true;
              const height = cardH + Math.max(0, column.length - 1) * metrics.offset;
              return (
                <div
                  key={`column-${columnIndex}`}
                  className={`fc-column${isTarget ? ' is-target' : ''}${
                    column.length === 0 ? ' is-empty' : ''
                  }`}
                  style={{ width: cardW, minHeight: height }}
                  onClick={() => handleColumn(columnIndex)}
                  role="group"
                  aria-label={`第 ${columnIndex + 1} 列，${column.length} 张牌`}
                  data-testid={`column-${columnIndex}`}
                  data-column={columnIndex}
                  data-cards={column.length}
                  data-target={isTarget ? 'true' : 'false'}
                >
                  {column.length === 0 && (
                    <div className="fc-column-slot" style={{ height: cardH }} aria-hidden="true" />
                  )}
                  {column.map((card, index) => {
                    const selected =
                      selection?.zone === 'column' &&
                      selection.column === columnIndex &&
                      index >= selection.index;
                    return (
                      <div
                        key={card.id}
                        className={`fc-card${selected ? ' is-selected' : ''}`}
                        style={{ top: index * metrics.offset, zIndex: index + 1 }}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleCard(columnIndex, index);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            handleCard(columnIndex, index);
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        aria-label={`${cardLabel(card)}${selected ? '，已选中' : ''}`}
                        data-testid={`card-${card.id}`}
                        data-card={card.id}
                        data-rank={card.rank}
                        data-suit={card.suit}
                        data-column={columnIndex}
                        data-index={index}
                        data-selected={selected ? 'true' : 'false'}
                      >
                        <CardFace card={card} />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <footer className="fc-footer">
          <span className="fc-hint">
            点牌选中 → 点目标列/自由格/基础堆 · 双击自动送牌 · 多张移动需空位 (自由格+1)×2^空列
          </span>
          <span className="fc-footer-meta">
            <span data-testid="fc-best-moves">最佳步数 {bestMovesLabel}</span>
            <span className="fc-footer-dot" aria-hidden="true">
              ·
            </span>
            <span>U 撤销 · N 新局</span>
            {win && !overlayOpen && (
              <button
                type="button"
                className="fc-link-btn"
                onClick={() => setOverlayOpen(true)}
                data-testid="fc-show-result"
              >
                查看结算
              </button>
            )}
          </span>
        </footer>
      </div>

      {win && overlayOpen && (
        <div
          className="fc-overlay"
          data-testid="fc-win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="空当接龙完成"
        >
          <div className="fc-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
                style={{
                  left: `${piece.left}%`,
                  width: piece.width,
                  height: piece.height,
                  backgroundColor: piece.color,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  transform: `rotate(${piece.rotate}deg)`,
                }}
              />
            ))}
          </div>
          <div className="fc-win-card">
            <div className="fc-win-kicker">全部归位</div>
            <h2 className="fc-win-title">空当接龙完成！</h2>
            <p className="fc-win-sub">
              用时 {formatDuration(win.seconds)} · {win.moves} 步
            </p>
            <div className="fc-win-badges">
              {win.firstWin && <span className="fc-badge">首次胜利</span>}
              {win.newBestMoves && <span className="fc-badge">最少步数</span>}
              {win.newBestTime && <span className="fc-badge">最快用时</span>}
            </div>
            <div className="fc-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="fc-win-time">{formatDuration(win.seconds)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="fc-win-moves">{win.moves}</strong>
              </div>
              <div>
                <span>胜局</span>
                <strong data-testid="fc-win-wins">{win.stats.wins}</strong>
              </div>
            </div>
            <p className="fc-win-best">
              最佳 {bestMovesLabel} 步 · {bestTimeLabel}
            </p>
            <div className="fc-win-actions">
              <button
                type="button"
                className="fc-btn fc-btn-primary fc-btn-lg"
                onClick={startNewGame}
                data-testid="fc-win-new-game"
              >
                再来一局
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-lg"
                onClick={() => setOverlayOpen(false)}
                data-testid="fc-win-close"
              >
                看看牌桌
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
