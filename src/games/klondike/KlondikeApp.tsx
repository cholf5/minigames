import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { klondikeEventCues, type KlondikeCueEvent } from '../soundCues';
import { klondikeGameWonEvent } from '../milestoneEvents';
import {
  DRAW_MODES,
  KlondikeEngine,
  SUITS,
  SUIT_LABELS,
  SUIT_SYMBOLS,
  cardLabel,
  formatDuration,
  isRedSuit,
  rankLabel,
  recordWin,
  sanitizeSettings,
  sanitizeStats,
  statsForMode,
  type Card,
  type DrawMode,
  type KlondikeSettings,
  type KlondikeStats,
  type ModeStats,
} from './engine';

const store = storage.game('klondike');
const STATS_KEY = 'stats';
const SETTINGS_KEY = 'settings';
const AUTO_STEP_MS = 130;
const DOUBLE_TAP_MS = 320;
const BOARD_PADDING = 6;
const MAX_CARD_WIDTH = 104;

type Selection = { zone: 'waste' } | { zone: 'tableau'; column: number; index: number };

interface WinState {
  moves: number;
  seconds: number;
  mode: DrawMode;
  firstWin: boolean;
  newBestMoves: boolean;
  newBestTime: boolean;
  modeStats: ModeStats;
}

interface LayoutSize {
  width: number;
  height: number;
}

interface BoardMetrics {
  cardW: number;
  cardH: number;
  gap: number;
  wasteFan: number;
  faceUpOffset: number;
  faceDownOffset: number;
}

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 30 }, (_, index) => ({
  left: (index * 37 + 13) % 100,
  delay: ((index * 7) % 10) * 0.06,
  duration: 1.7 + ((index * 3) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 4 + ((index * 5) % 5),
  height: 8 + ((index * 3) % 7),
  rotate: (index * 53) % 360,
}));

function loadStats(): KlondikeStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function loadSettings(): KlondikeSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function playCues(event: KlondikeCueEvent): void {
  for (const cue of klondikeEventCues(event)) sound.play(cue);
}

function selectionCard(engine: KlondikeEngine, selection: Selection | null): Card | null {
  if (!selection) return null;
  if (selection.zone === 'waste') {
    return engine.waste.length > 0 ? engine.waste[engine.waste.length - 1]! : null;
  }
  const column = engine.tableau[selection.column];
  return column ? (column[selection.index] ?? null) : null;
}

function computeMetrics(layout: LayoutSize, tableau: readonly (readonly Card[])[]): BoardMetrics {
  const width = layout.width > 0 ? layout.width : 320;
  const height = layout.height > 0 ? layout.height : 420;
  const gap = width < 380 ? 4 : width < 560 ? 6 : 9;
  const widthFit = (width - BOARD_PADDING * 2 - gap * 6) / 7;
  const heightFit = (height - BOARD_PADDING * 2) / 4.6;
  const cardW = Math.max(26, Math.min(MAX_CARD_WIDTH, Math.floor(Math.min(widthFit, heightFit))));
  const cardH = Math.round(cardW * 1.4);

  let maxUnits = 0;
  for (const column of tableau) {
    let units = 0;
    for (let index = 0; index < column.length - 1; index += 1) {
      units += column[index]!.faceUp ? 1 : 0.42;
    }
    maxUnits = Math.max(maxUnits, units);
  }

  const innerHeight = Math.max(0, height - BOARD_PADDING * 2);
  const tableauHeight = Math.max(0, innerHeight - cardH - gap);
  const baseUp = cardH * 0.3;
  const baseDown = cardH * 0.17;
  const fit = maxUnits > 0 ? Math.max(0, tableauHeight - cardH) / maxUnits : baseUp;
  const faceUpOffset = Math.max(4, Math.min(baseUp, fit));
  const faceDownOffset = Math.max(3, Math.min(baseDown, fit * 0.42));

  return {
    cardW,
    cardH,
    gap,
    wasteFan: Math.max(8, Math.round(cardW * 0.3)),
    faceUpOffset,
    faceDownOffset,
  };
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

function Stat({
  label,
  value,
  testId,
  accent,
}: {
  label: string;
  value: number | string;
  testId: string;
  accent?: boolean;
}) {
  return (
    <div className={`kl-stat${accent ? ' kl-stat-accent' : ''}`}>
      <span className="kl-stat-label">{label}</span>
      <strong className="kl-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function CardFace({ card }: { card: Card }) {
  const red = isRedSuit(card.suit);
  return (
    <span className={`kl-card-face ${red ? 'is-red' : 'is-black'}`}>
      <span className="kl-card-corner kl-card-corner-tl">
        <span className="kl-card-rank">{rankLabel(card.rank)}</span>
        <span className="kl-card-suit">{SUIT_SYMBOLS[card.suit]}</span>
      </span>
      <span className="kl-card-center" aria-hidden="true">
        {SUIT_SYMBOLS[card.suit]}
      </span>
      <span className="kl-card-corner kl-card-corner-br" aria-hidden="true">
        <span className="kl-card-rank">{rankLabel(card.rank)}</span>
        <span className="kl-card-suit">{SUIT_SYMBOLS[card.suit]}</span>
      </span>
    </span>
  );
}

function CardBack() {
  return (
    <span className="kl-card-back" aria-hidden="true">
      <span className="kl-card-back-frame" />
      <span className="kl-card-back-emblem">♠</span>
    </span>
  );
}

export function KlondikeApp() {
  const [settings, setSettings] = useState<KlondikeSettings>(loadSettings);
  const [engine] = useState(() => new KlondikeEngine({ drawMode: settings.drawMode }));
  const [, bump] = useReducer((value: number) => value + 1, 0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [stats, setStats] = useState<KlondikeStats>(loadStats);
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

  const modeStats = statsForMode(stats, engine.drawMode);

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

  const updateStats = useCallback((next: KlondikeStats) => {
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
    const result = recordWin(statsRef.current, engine.drawMode, engine.moves, seconds);
    updateStats(result.stats);
    store.set(STATS_KEY, result.stats);
    achievements.reportGameEvent(klondikeGameWonEvent(engine.drawMode));
    const state: WinState = {
      moves: engine.moves,
      seconds,
      mode: engine.drawMode,
      firstWin: result.firstWin,
      newBestMoves: result.newBestMoves,
      newBestTime: result.newBestTime,
      modeStats: result.modeStats,
    };
    winRef.current = state;
    setWin(state);
    setOverlayOpen(true);
    setSelection(null);
    setElapsed(seconds);
    playCues({ type: 'win' });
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
    playCues({ type: 'new-game' });
  }, [engine, stopAuto]);

  const handleDrawMode = useCallback(
    (mode: DrawMode) => {
      if (mode === engine.drawMode) return;
      const next: KlondikeSettings = { drawMode: mode };
      setSettings(next);
      store.set(SETTINGS_KEY, next);
      engine.setDrawMode(mode);
      startNewGame();
    },
    [engine, startNewGame],
  );

  const isDoubleTap = useCallback((key: string) => {
    const now = Date.now();
    const last = lastTapRef.current;
    const double = last !== null && last.key === key && now - last.time <= DOUBLE_TAP_MS;
    lastTapRef.current = double ? null : { key, time: now };
    return double;
  }, []);

  const sendSelection = useCallback(
    (source: Selection): boolean => {
      if (autoRunning || winRef.current || !engine.canSendToFoundation(source)) return false;
      ensureTimer();
      const outcome = engine.sendToFoundation(source);
      if (outcome.kind !== 'foundation') return false;
      setSelection(null);
      bump();
      if (outcome.won) finalizeWin();
      else playCues({ type: 'foundation', won: false, completedSuit: outcome.completedSuit });
      return true;
    },
    [autoRunning, engine, ensureTimer, finalizeWin],
  );

  const attemptMove = useCallback(
    (source: Selection, toColumn: number) => {
      if (autoRunning || winRef.current) return;
      const outcome = engine.move(source, toColumn);
      if (outcome.kind === 'move') {
        ensureTimer();
        setSelection(null);
        bump();
        playCues({ type: 'move', flipped: outcome.flipped });
      } else if (outcome.kind === 'invalid') {
        playCues({ type: 'invalid' });
        triggerShake();
      }
    },
    [autoRunning, engine, ensureTimer, triggerShake],
  );

  const handleStock = useCallback(() => {
    if (autoRunning || winRef.current) return;
    const outcome = engine.draw();
    if (outcome.kind === 'empty' || outcome.kind === 'ignored') return;
    ensureTimer();
    setSelection(null);
    bump();
    playCues({ type: outcome.kind === 'recycle' ? 'recycle' : 'draw' });
  }, [autoRunning, engine, ensureTimer]);

  const handleWaste = useCallback(() => {
    if (autoRunning || winRef.current) return;
    const top = engine.waste[engine.waste.length - 1];
    if (!top) return;
    const source: Selection = { zone: 'waste' };
    if (isDoubleTap(`waste:${top.id}`) && sendSelection(source)) return;
    if (selection?.zone === 'waste') {
      setSelection(null);
      playCues({ type: 'deselect' });
      return;
    }
    setSelection(source);
    playCues({ type: 'select' });
  }, [autoRunning, engine, isDoubleTap, selection, sendSelection]);

  const handleCard = useCallback(
    (column: number, index: number) => {
      if (autoRunning || winRef.current) return;
      const card = engine.tableau[column]?.[index];
      if (!card || !card.faceUp) return;
      const source: Selection = { zone: 'tableau', column, index };
      if (isDoubleTap(`tableau:${column}:${index}:${card.id}`) && sendSelection(source)) {
        return;
      }
      if (selection) {
        if (selection.zone === 'tableau' && selection.column === column) {
          if (selection.index === index) {
            setSelection(null);
            playCues({ type: 'deselect' });
            return;
          }
          if (engine.canSelect(source)) {
            setSelection(source);
            playCues({ type: 'select' });
          }
          return;
        }
        attemptMove(selection, column);
        return;
      }
      if (engine.canSelect(source)) {
        setSelection(source);
        playCues({ type: 'select' });
      }
    },
    [autoRunning, engine, isDoubleTap, selection, sendSelection, attemptMove],
  );

  const handleColumn = useCallback(
    (column: number) => {
      if (autoRunning || winRef.current) return;
      if (selection) {
        if (selection.zone === 'tableau' && selection.column === column) {
          setSelection(null);
          playCues({ type: 'deselect' });
          return;
        }
        attemptMove(selection, column);
        return;
      }
      const pile = engine.tableau[column] ?? [];
      const index = pile.length - 1;
      if (index < 0) return;
      const source: Selection = { zone: 'tableau', column, index };
      if (engine.canSelect(source)) {
        setSelection(source);
        playCues({ type: 'select' });
      }
    },
    [autoRunning, engine, selection, attemptMove],
  );

  const handleFoundation = useCallback(
    (foundationIndex: number) => {
      if (autoRunning || winRef.current || !selection) return;
      const card = selectionCard(engine, selection);
      if (!card || SUITS.indexOf(card.suit) !== foundationIndex || !sendSelection(selection)) {
        playCues({ type: 'invalid' });
        triggerShake();
      }
    },
    [autoRunning, engine, selection, sendSelection, triggerShake],
  );

  const handleUndo = useCallback(() => {
    if (autoRunning || winRef.current || !engine.canUndo) return;
    if (!engine.undo()) return;
    setSelection(null);
    bump();
    playCues({ type: 'undo' });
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
      playCues({ type: 'auto-collect' });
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
        }
        return;
      }
      if (winRef.current) return;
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
      if (event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        handleStock();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [overlayOpen, selection, handleUndo, startNewGame, handleStock]);

  const metrics = computeMetrics(layout, engine.tableau);
  const { cardW, cardH, gap, wasteFan } = metrics;
  const selectedCard = selectionCard(engine, selection);
  const canSendSelection = selection !== null && engine.canSendToFoundation(selection);
  const selectedFoundation = selectedCard ? SUITS.indexOf(selectedCard.suit) : -1;
  const validColumns = selection
    ? engine.tableau.map((_, index) => engine.canMove(selection, index))
    : [];
  const visibleWaste = engine.waste.slice(Math.max(0, engine.waste.length - 3));
  const wasteWidth = cardW + Math.max(0, visibleWaste.length - 1) * wasteFan;
  const bestTimeLabel =
    modeStats.bestTimeSeconds === null ? '—' : formatDuration(modeStats.bestTimeSeconds);

  const rootStyle = {
    '--kl-card-w': `${cardW}px`,
    '--kl-card-h': `${cardH}px`,
    '--kl-gap': `${gap}px`,
  } as CSSProperties;

  return (
    <div
      className={`kl-root${shaking ? ' is-shaking' : ''}${win ? ' is-won' : ''}${
        autoRunning ? ' is-auto' : ''
      }`}
      style={rootStyle}
      data-testid="klondike-root"
      data-status={win ? 'won' : 'playing'}
      data-draw-mode={engine.drawMode}
      data-card-width={cardW}
      data-compact={cardW < 58 ? 'true' : undefined}
    >
      <div className="kl-shell">
        <header className="kl-header">
          <div className="kl-heading">
            <h1 className="kl-title">纸牌接龙</h1>
            <div className="kl-sub">
              Klondike · 抽 {engine.drawMode} 张 ·{' '}
              <span data-testid="wins">胜局 {modeStats.wins}</span>
            </div>
          </div>
          <div className="kl-stats">
            <Stat label="时间" value={formatDuration(elapsed)} testId="elapsed" />
            <Stat label="步数" value={engine.moves} testId="moves" />
            <Stat label="最佳" value={modeStats.bestMoves ?? '—'} testId="best-moves" accent />
          </div>
          <div className="kl-actions">
            <div className="kl-segmented" role="group" aria-label="抽牌模式">
              {DRAW_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`kl-seg${engine.drawMode === mode ? ' is-active' : ''}`}
                  aria-pressed={engine.drawMode === mode}
                  onClick={() => handleDrawMode(mode)}
                  title="切换抽牌模式并开始新局"
                  data-testid={`draw-mode-${mode}`}
                >
                  抽 {mode}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="kl-btn"
              onClick={handleUndo}
              disabled={!engine.canUndo || autoRunning}
              title="撤销（U）"
              data-testid="undo"
            >
              ↶ 撤销
            </button>
            {engine.canAutoCollect && (
              <button
                type="button"
                className="kl-btn kl-btn-auto"
                onClick={handleAutoCollect}
                disabled={autoRunning}
                data-testid="auto-collect"
              >
                {autoRunning ? '收牌中…' : '✦ 自动收牌'}
              </button>
            )}
            <button
              type="button"
              className="kl-btn kl-btn-primary"
              onClick={startNewGame}
              title="新局（N）"
              data-testid="new-game"
            >
              新局
            </button>
          </div>
        </header>

        <div className="kl-board" ref={boardRef} style={{ gap }} aria-busy={autoRunning}>
          <div className="kl-top">
            <div className="kl-stock-group" style={{ gap }}>
              <button
                type="button"
                className={`kl-stock${engine.stock.length === 0 ? ' is-empty' : ''}`}
                style={{ width: cardW, height: cardH }}
                onClick={handleStock}
                disabled={win !== null || (engine.stock.length === 0 && engine.waste.length === 0)}
                aria-label={
                  engine.stock.length > 0
                    ? `抽牌，剩余 ${engine.stock.length} 张`
                    : engine.waste.length > 0
                      ? '回收废牌堆'
                      : '牌堆已空'
                }
                data-testid="stock"
                data-stock-count={engine.stock.length}
              >
                {engine.stock.length > 0 ? (
                  <>
                    <span className="kl-stock-layer kl-stock-layer-far" aria-hidden="true" />
                    <span className="kl-stock-layer kl-stock-layer-near" aria-hidden="true" />
                    <span className="kl-stock-card">
                      <CardBack />
                    </span>
                    <span className="kl-stock-count" aria-hidden="true">
                      {engine.stock.length}
                    </span>
                  </>
                ) : (
                  <span
                    className={`kl-recycle-icon${engine.waste.length > 0 ? ' is-active' : ''}`}
                    aria-hidden="true"
                  >
                    ↻
                  </span>
                )}
              </button>
              <div
                className="kl-waste"
                style={{ width: wasteWidth, height: cardH }}
                data-testid="waste"
                data-waste-count={engine.waste.length}
              >
                {visibleWaste.length === 0 ? (
                  <span className="kl-waste-empty" aria-hidden="true">
                    ♠
                  </span>
                ) : (
                  visibleWaste.map((card, index) => {
                    const isTop = index === visibleWaste.length - 1;
                    const selected = isTop && selection?.zone === 'waste';
                    return (
                      <div
                        key={card.id}
                        className={`kl-card kl-waste-card${selected ? ' is-selected' : ''}${
                          isTop ? ' is-top' : ''
                        }`}
                        style={{ left: index * wasteFan, height: cardH, zIndex: index + 1 }}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (isTop) handleWaste();
                        }}
                        role={isTop ? 'button' : undefined}
                        tabIndex={isTop ? 0 : -1}
                        aria-label={isTop ? cardLabel(card) : undefined}
                        aria-hidden={isTop ? undefined : true}
                        data-testid={isTop ? 'waste-top' : `waste-card-${card.id}`}
                        data-face-up="true"
                        data-selected={selected ? 'true' : 'false'}
                      >
                        <CardFace card={card} />
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="kl-foundations" style={{ gap }} role="group" aria-label="基础牌堆">
              {engine.foundations.map((pile, index) => {
                const suit = SUITS[index]!;
                const top = pile[pile.length - 1] ?? null;
                const target = canSendSelection && selectedFoundation === index;
                return (
                  <button
                    key={suit}
                    type="button"
                    className={`kl-foundation${target ? ' is-target' : ''}`}
                    style={{ width: cardW, height: cardH }}
                    onClick={() => handleFoundation(index)}
                    disabled={win !== null}
                    aria-label={`${SUIT_LABELS[suit]}基础堆${top ? `，顶牌${cardLabel(top)}` : '，空'}`}
                    data-testid={`foundation-${suit}`}
                    data-top={top ? top.id : ''}
                  >
                    {top ? (
                      <span className="kl-card kl-card-static">
                        <CardFace card={top} />
                      </span>
                    ) : (
                      <span className="kl-foundation-hint" aria-hidden="true">
                        {SUIT_SYMBOLS[suit]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="kl-tableau" style={{ gap }}>
            {engine.tableau.map((column, columnIndex) => {
              const offsets = columnOffsets(column, metrics.faceUpOffset, metrics.faceDownOffset);
              const isTarget = validColumns[columnIndex] === true;
              const columnKey = `column-${columnIndex}`;
              return (
                <div
                  key={columnIndex}
                  className={`kl-column${isTarget ? ' is-target' : ''}`}
                  style={{ width: cardW }}
                  onClick={() => handleColumn(columnIndex)}
                  data-testid={columnKey}
                  data-column={columnIndex}
                  data-cards={column.length}
                  data-target={isTarget ? 'true' : 'false'}
                >
                  <div className="kl-column-slot" style={{ height: cardH }} aria-hidden="true">
                    {column.length === 0 && <span className="kl-empty-hint">K</span>}
                  </div>
                  {column.map((card, index) => {
                    const selected =
                      selection?.zone === 'tableau' &&
                      selection.column === columnIndex &&
                      index >= selection.index;
                    return (
                      <div
                        key={card.id}
                        className={`kl-card${selected ? ' is-selected' : ''}`}
                        style={{ top: offsets[index], zIndex: index + 1 }}
                        onClick={(event) => {
                          if (!card.faceUp) return;
                          event.stopPropagation();
                          handleCard(columnIndex, index);
                        }}
                        onKeyDown={(event) => {
                          if (!card.faceUp) return;
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            handleCard(columnIndex, index);
                          }
                        }}
                        role={card.faceUp ? 'button' : undefined}
                        tabIndex={card.faceUp ? 0 : -1}
                        aria-label={
                          card.faceUp
                            ? `${cardLabel(card)}${selected ? '，已选中' : ''}`
                            : '面朝下的牌'
                        }
                        data-testid={`card-${card.id}`}
                        data-face-up={card.faceUp ? 'true' : 'false'}
                        data-selected={selected ? 'true' : 'false'}
                        data-column={columnIndex}
                        data-index={index}
                      >
                        {card.faceUp ? <CardFace card={card} /> : <CardBack />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <footer className="kl-footer">
          <span className="kl-hint">点选牌 → 点目标列 · 双击送基础堆 · U 撤销 · D 抽牌</span>
          <span className="kl-footer-meta">
            <span>最佳用时 {bestTimeLabel}</span>
            {win && !overlayOpen && (
              <button
                type="button"
                className="kl-link-btn"
                onClick={() => setOverlayOpen(true)}
                data-testid="show-result"
              >
                查看结算
              </button>
            )}
          </span>
        </footer>
      </div>

      {win && overlayOpen && (
        <div
          className="kl-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="纸牌接龙完成"
        >
          <div className="kl-confetti" aria-hidden="true">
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
          <div className="kl-win-card">
            <div className="kl-win-kicker">接龙完成</div>
            <h2 className="kl-win-title">全部收牌！</h2>
            <p className="kl-win-sub">
              抽 {win.mode} 张 · 用时 {formatDuration(win.seconds)} · {win.moves} 步
            </p>
            <div className="kl-win-badges">
              {win.firstWin && <span className="kl-badge">首次胜利</span>}
              {win.newBestMoves && <span className="kl-badge">最少步数</span>}
              {win.newBestTime && <span className="kl-badge">最快用时</span>}
            </div>
            <div className="kl-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatDuration(win.seconds)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{win.moves}</strong>
              </div>
              <div>
                <span>胜局</span>
                <strong data-testid="win-wins">{win.modeStats.wins}</strong>
              </div>
            </div>
            <p className="kl-win-best">
              本模式最佳 {win.modeStats.bestMoves ?? '—'} 步 ·{' '}
              {win.modeStats.bestTimeSeconds === null
                ? '—'
                : formatDuration(win.modeStats.bestTimeSeconds)}
            </p>
            <div className="kl-win-actions">
              <button
                type="button"
                className="kl-btn kl-btn-primary kl-btn-lg"
                onClick={startNewGame}
                data-testid="win-new-game"
              >
                再来一局
              </button>
              <button
                type="button"
                className="kl-btn kl-btn-lg"
                onClick={() => setOverlayOpen(false)}
                data-testid="win-close"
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
