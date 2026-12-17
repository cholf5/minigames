import { useCallback, useEffect, useRef, useState } from 'react';
import { sound, type SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import { Board, type BoardLastShot, type BoardPreview } from './Board';
import {
  BOARD_SIZE,
  BattleshipEngine,
  DIFFICULTIES,
  FLEET,
  FLEET_SIZE,
  PLACEMENT_ERROR_TEXT,
  coordLabel,
  evaluateGame,
  flipOrientation,
  getDifficulty,
  getShipSpec,
  getStatsFor,
  sanitizeDifficulty,
  sanitizePrefs,
  sanitizeStats,
  shipCells,
  type BattleshipStats,
  type Coord,
  type DifficultyId,
  type DifficultyStats,
  type FireOutcome,
  type Orientation,
  type PlacementPrefs,
  type ShipPlacement,
  type ShotKind,
} from './engine';

const store = storage.game('battleship');
const STATS_KEY = 'stats';
const DIFFICULTY_KEY = 'difficulty';
const PREFS_KEY = 'prefs';

/** 敌方开炮前的瞄准延迟，让玩家先看清自己的落点。 */
const AI_DELAY_MS = 720;
/** 最后一炮命中后稍作停顿再弹出结算，保留击沉瞬间的棋盘画面。 */
const RESULT_DELAY_MS = 620;
const NOTE_MS = 2200;
const MAX_LOG = 6;

function loadDifficulty(): DifficultyId {
  return sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, null));
}

function loadStats(): BattleshipStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function loadPrefs(): PlacementPrefs {
  return sanitizePrefs(store.get<unknown>(PREFS_KEY, null));
}

function nextUnplacedShipId(fleet: readonly ShipPlacement[]): string | null {
  const placed = new Set(fleet.map((ship) => ship.shipId));
  return FLEET.find((spec) => !placed.has(spec.id))?.id ?? null;
}

function shotCue(kind: ShotKind): SoundCueId {
  if (kind === 'miss') return 'bounce';
  if (kind === 'hit') return 'hit';
  if (kind === 'sunk') return 'score';
  return 'error';
}

/**
 * 点击/键盘激活面板按钮后把焦点还给页面，这样紧接着按 Enter / 空格会交给全局键盘处理
 * （落位 / 开炮），而不是再次触发刚才那个按钮。
 */
function releaseButtonFocus(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest('.bs-actions, .bs-dock, .bs-diff')) {
    active.blur();
  }
}

type LogTone = 'info' | 'good' | 'warn' | 'bad';

interface LogEntry {
  id: number;
  tone: LogTone;
  text: string;
}

interface NoteState {
  id: number;
  tone: 'info' | 'good' | 'warn';
  text: string;
}

interface LastShotState extends BoardLastShot {
  side: 'player' | 'ai';
}

interface ResultState {
  outcome: 'win' | 'loss';
  rounds: number;
  shots: number;
  hits: number;
  accuracy: number;
  difficulty: DifficultyId;
  stats: DifficultyStats;
  newBestRounds: boolean;
  newBestShots: boolean;
  newBestStreak: boolean;
}

function Emblem() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle
        cx="24"
        cy="24"
        r="19"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        opacity="0.5"
      />
      <circle
        cx="24"
        cy="24"
        r="11.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        opacity="0.34"
      />
      <path d="M24 24V5.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path
        d="M24 24l14.5-11.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.55"
      />
      <circle cx="31.6" cy="17.6" r="2.7" fill="currentColor" />
      <circle cx="14.6" cy="30.2" r="1.7" fill="currentColor" opacity="0.75" />
      <path d="M15.5 34.5h17l-2.8 4.6H18.3z" fill="currentColor" opacity="0.9" />
      <path
        d="M24 31.6v-5.2M21 28.2h6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function RotateGlyph({ orientation }: { orientation: Orientation }) {
  return (
    <svg className="bs-rotate-glyph" viewBox="0 0 24 24" aria-hidden="true">
      {orientation === 'h' ? (
        <rect x="2.5" y="9" width="19" height="6" rx="3" fill="currentColor" />
      ) : (
        <rect x="9" y="2.5" width="6" height="19" rx="3" fill="currentColor" />
      )}
      <path
        d="M19 4.5a7.5 7.5 0 0 1 1.6 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BattleshipApp() {
  const [engine] = useState(() => new BattleshipEngine({ difficulty: loadDifficulty() }));
  const [, setTick] = useState(0);
  const [stats, setStats] = useState<BattleshipStats>(loadStats);
  const statsRef = useRef(stats);
  const [orientation, setOrientation] = useState<Orientation>(() => loadPrefs().orientation);
  const [selectedShipId, setSelectedShipId] = useState<string | null>(() =>
    nextUnplacedShipId(engine.playerFleet),
  );
  const [cursor, setCursor] = useState<Coord>({ row: 0, col: 0 });
  const [hover, setHover] = useState<Coord | null>(null);
  const [lastShot, setLastShot] = useState<LastShotState | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [note, setNote] = useState<NoteState | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);

  const aiTimerRef = useRef<number | null>(null);
  const resultTimerRef = useRef<number | null>(null);
  const noteTimerRef = useRef<number | null>(null);
  const logSeqRef = useRef(0);
  const noteSeqRef = useRef(0);

  const sync = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  const clearTimers = useCallback(() => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
  }, []);

  // 卸载（退出游戏或切换游戏）时清理所有延迟定时器。
  useEffect(() => clearTimers, [clearTimers]);

  const showNote = useCallback((tone: NoteState['tone'], text: string, duration = NOTE_MS) => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const id = noteSeqRef.current + 1;
    noteSeqRef.current = id;
    setNote({ id, tone, text });
    noteTimerRef.current = window.setTimeout(() => {
      noteTimerRef.current = null;
      setNote((current) => (current && current.id === id ? null : current));
    }, duration);
  }, []);

  const pushLog = useCallback((tone: LogTone, text: string) => {
    const id = logSeqRef.current + 1;
    logSeqRef.current = id;
    setLog((previous) => [{ id, tone, text }, ...previous].slice(0, MAX_LOG));
  }, []);

  const finishGame = useCallback(
    (outcome: 'win' | 'loss') => {
      const mode = engine.difficulty;
      const evaluation = evaluateGame(getStatsFor(statsRef.current, mode), {
        won: outcome === 'win',
        rounds: engine.round,
        shots: engine.playerShotsFired,
      });
      const nextStats: BattleshipStats = { ...statsRef.current, [mode]: evaluation.stats };
      statsRef.current = nextStats;
      setStats(nextStats);
      store.set(STATS_KEY, nextStats);
      const payload: ResultState = {
        outcome,
        rounds: engine.round,
        shots: engine.playerShotsFired,
        hits: engine.playerHits,
        accuracy:
          engine.playerShotsFired > 0
            ? Math.round((engine.playerHits / engine.playerShotsFired) * 100)
            : 0,
        difficulty: mode,
        stats: evaluation.stats,
        newBestRounds: evaluation.newBestRounds,
        newBestShots: evaluation.newBestShots,
        newBestStreak: evaluation.newBestStreak,
      };
      if (resultTimerRef.current !== null) window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = window.setTimeout(() => {
        resultTimerRef.current = null;
        setResult(payload);
      }, RESULT_DELAY_MS);
    },
    [engine],
  );

  const adoptOrientation = useCallback((next: Orientation) => {
    setOrientation(next);
    store.set(PREFS_KEY, { orientation: next });
  }, []);

  const rotate = useCallback(() => {
    if (engine.phase !== 'placing') return;
    releaseButtonFocus();
    adoptOrientation(flipOrientation(orientation));
    sound.play('flip');
  }, [adoptOrientation, engine, orientation]);

  const pickUpAt = useCallback(
    (row: number, col: number): boolean => {
      if (engine.phase !== 'placing') return false;
      const ship = engine.shipAt(row, col);
      if (!ship) return false;
      engine.removeShip(ship.shipId);
      setSelectedShipId(ship.shipId);
      if (ship.orientation !== orientation) adoptOrientation(ship.orientation);
      setHover(null);
      sound.play('click');
      showNote('info', `已拿起「${ship.name}」，点击海域重新放置`, 1800);
      sync();
      return true;
    },
    [adoptOrientation, engine, orientation, showNote, sync],
  );

  const placeAt = useCallback(
    (row: number, col: number) => {
      if (engine.phase !== 'placing') return;
      if (!selectedShipId) {
        if (!pickUpAt(row, col)) sound.play('error');
        return;
      }
      const occupied = engine.shipAt(row, col);
      if (occupied && occupied.shipId !== selectedShipId) {
        pickUpAt(row, col);
        return;
      }
      const placed = engine.placeShip({ shipId: selectedShipId, row, col, orientation });
      if (!placed.ok) {
        sound.play('error');
        showNote('warn', PLACEMENT_ERROR_TEXT[placed.reason ?? 'out-of-bounds'], 1800);
        return;
      }
      const next = nextUnplacedShipId(engine.playerFleet);
      setSelectedShipId(next);
      setHover(null);
      sound.play('tick');
      if (next === null) showNote('good', '五艘舰船已全部就位，点击「开始对战」', 2200);
      sync();
    },
    [engine, orientation, pickUpAt, selectedShipId, showNote, sync],
  );

  const runAiTurn = useCallback(() => {
    if (engine.phase !== 'playing' || engine.turn !== 'ai') return;
    const outcome = engine.aiFire();
    if (outcome.kind === 'invalid') {
      sync();
      return;
    }
    setLastShot({ side: 'ai', row: outcome.row, col: outcome.col, kind: outcome.kind });
    const label = coordLabel({ row: outcome.row, col: outcome.col });
    sound.play('shoot');
    if (outcome.kind === 'miss') {
      pushLog('info', `敌方炮击 ${label} —— 落空`);
      sound.play(shotCue('miss'));
    } else if (outcome.kind === 'hit') {
      pushLog('bad', `敌方炮击 ${label} —— 命中你的「${outcome.shipName ?? '舰船'}」`);
      sound.play(shotCue('hit'));
    } else {
      pushLog('bad', `敌方炮击 ${label} —— 击沉你的「${outcome.shipName ?? '舰船'}」！`);
      sound.play(outcome.gameOver ? 'lose' : shotCue('sunk'));
    }
    if (outcome.gameOver) {
      finishGame('loss');
      sync();
      return;
    }
    sync();
  }, [engine, finishGame, pushLog, sync]);

  const scheduleAiTurn = useCallback(() => {
    if (aiTimerRef.current !== null) window.clearTimeout(aiTimerRef.current);
    aiTimerRef.current = window.setTimeout(() => {
      aiTimerRef.current = null;
      runAiTurn();
    }, AI_DELAY_MS);
  }, [runAiTurn]);

  const fireAt = useCallback(
    (row: number, col: number) => {
      if (engine.phase !== 'playing' || engine.turn !== 'player') return;
      if (engine.playerShots[row * BOARD_SIZE + col] !== 'none') {
        sound.play('error');
        return;
      }
      setCursor({ row, col });
      const outcome: FireOutcome = engine.playerFire(row, col);
      if (outcome.kind === 'invalid') {
        sound.play('error');
        return;
      }
      setLastShot({ side: 'player', row, col, kind: outcome.kind });
      const label = coordLabel({ row, col });
      sound.play('shoot');
      if (outcome.kind === 'miss') {
        pushLog('info', `你炮击 ${label} —— 落空`);
        sound.play(shotCue('miss'));
      } else if (outcome.kind === 'hit') {
        pushLog('good', `你炮击 ${label} —— 命中「${outcome.shipName ?? '敌舰'}」`);
        sound.play(shotCue('hit'));
      } else {
        pushLog('warn', `你炮击 ${label} —— 击沉敌方「${outcome.shipName ?? '敌舰'}」！`);
        sound.play(outcome.gameOver ? 'win' : shotCue('sunk'));
      }
      if (outcome.gameOver) {
        finishGame('win');
        sync();
        return;
      }
      sync();
      scheduleAiTurn();
    },
    [engine, finishGame, pushLog, scheduleAiTurn, sync],
  );

  const resetPlacement = useCallback(
    (keepFleet: boolean) => {
      clearTimers();
      setResult(null);
      setLog([]);
      setLastShot(null);
      setNote(null);
      setHover(null);
      engine.reset(keepFleet);
      setSelectedShipId(nextUnplacedShipId(engine.playerFleet));
      setCursor({ row: 0, col: 0 });
      sound.play('click');
      sync();
    },
    [clearTimers, engine, sync],
  );

  const randomize = useCallback(() => {
    if (engine.phase !== 'placing') return;
    releaseButtonFocus();
    engine.randomizePlayerFleet();
    setSelectedShipId(null);
    setHover(null);
    setNote(null);
    sound.play('select');
    sync();
  }, [engine, sync]);

  const clearFleet = useCallback(() => {
    if (engine.phase !== 'placing') return;
    releaseButtonFocus();
    engine.clearPlayerFleet();
    setSelectedShipId(FLEET[0]?.id ?? null);
    setHover(null);
    setNote(null);
    sound.play('clear');
    sync();
  }, [engine, sync]);

  const startBattle = useCallback(() => {
    if (engine.phase !== 'placing') return;
    releaseButtonFocus();
    if (!engine.fleetComplete) {
      sound.play('error');
      showNote('warn', '请先把五艘舰船全部布置到海域中', 2000);
      return;
    }
    if (!engine.startBattle()) {
      sound.play('error');
      showNote('warn', '布阵不完整，请检查后再开战', 2000);
      return;
    }
    setHover(null);
    setSelectedShipId(null);
    setLog([]);
    setLastShot(null);
    setNote(null);
    setResult(null);
    setCursor({ row: 0, col: 0 });
    sound.play('powerup');
    sync();
  }, [engine, showNote, sync]);

  const changeDifficulty = useCallback(
    (next: DifficultyId) => {
      if (next === engine.difficulty) return;
      releaseButtonFocus();
      if (engine.phase !== 'placing') {
        sound.play('error');
        if (engine.phase === 'playing') showNote('warn', '对局进行中不能切换难度', 1800);
        return;
      }
      if (engine.setDifficulty(next)) {
        store.set(DIFFICULTY_KEY, next);
        sound.play('click');
        sync();
      }
    },
    [engine, showNote, sync],
  );

  const handleDockClick = useCallback(
    (shipId: string) => {
      if (engine.phase !== 'placing') return;
      releaseButtonFocus();
      const placed = engine.placedShip(shipId);
      if (selectedShipId === shipId && !placed) {
        sound.play('click');
        return;
      }
      if (placed) {
        engine.removeShip(shipId);
        if (placed.orientation !== orientation) adoptOrientation(placed.orientation);
      }
      setSelectedShipId(shipId);
      setHover(null);
      sound.play('select');
      sync();
    },
    [adoptOrientation, engine, orientation, selectedShipId, sync],
  );

  const moveCursor = useCallback(
    (dr: number, dc: number) => {
      const row = Math.min(BOARD_SIZE - 1, Math.max(0, cursor.row + dr));
      const col = Math.min(BOARD_SIZE - 1, Math.max(0, cursor.col + dc));
      if (row === cursor.row && col === cursor.col) return;
      setCursor({ row, col });
      setHover(null);
      sound.play('click');
    },
    [cursor],
  );

  // 键盘：方向键移动光标；布阵阶段 R 旋转、Enter/空格落位、Backspace 移走光标处舰船；
  // 对战阶段 Enter/空格开炮。焦点在普通按钮上时让浏览器原生触发按钮点击。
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
      if (result) return;
      const onButton = Boolean(
        target &&
        typeof target.closest === 'function' &&
        target.closest('button') &&
        !target.closest('.bs-board'),
      );
      const key = event.key;

      if (engine.phase === 'placing') {
        switch (key) {
          case 'ArrowUp':
            event.preventDefault();
            moveCursor(-1, 0);
            return;
          case 'ArrowDown':
            event.preventDefault();
            moveCursor(1, 0);
            return;
          case 'ArrowLeft':
            event.preventDefault();
            moveCursor(0, -1);
            return;
          case 'ArrowRight':
            event.preventDefault();
            moveCursor(0, 1);
            return;
          case 'r':
          case 'R':
            event.preventDefault();
            rotate();
            return;
          case 'Enter':
          case ' ':
            if (onButton) return;
            event.preventDefault();
            if (event.repeat) return;
            placeAt(cursor.row, cursor.col);
            return;
          case 'Backspace':
          case 'Delete':
          case 'x':
          case 'X':
            event.preventDefault();
            pickUpAt(cursor.row, cursor.col);
            return;
          default:
            return;
        }
      }

      if (engine.phase === 'playing') {
        switch (key) {
          case 'ArrowUp':
            event.preventDefault();
            moveCursor(-1, 0);
            return;
          case 'ArrowDown':
            event.preventDefault();
            moveCursor(1, 0);
            return;
          case 'ArrowLeft':
            event.preventDefault();
            moveCursor(0, -1);
            return;
          case 'ArrowRight':
            event.preventDefault();
            moveCursor(0, 1);
            return;
          case 'Enter':
          case ' ':
            if (onButton) return;
            event.preventDefault();
            if (event.repeat) return;
            if (engine.turn === 'player') fireAt(cursor.row, cursor.col);
            return;
          default:
            return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, result, cursor, moveCursor, rotate, placeAt, pickUpAt, fireAt]);

  const currentPhase = engine.phase;
  const currentTurn = engine.turn;
  const difficulty = engine.difficulty;
  const thinking = currentPhase === 'playing' && currentTurn === 'ai';
  const canFire = currentPhase === 'playing' && currentTurn === 'player';
  const placedCount = engine.playerFleet.length;
  const enemyRemaining = currentPhase === 'placing' ? FLEET_SIZE : engine.remainingShips('ai');
  const ownRemaining = currentPhase === 'placing' ? placedCount : engine.remainingShips('player');
  const statsForMode = getStatsFor(stats, difficulty);
  const selectedSpec = selectedShipId ? getShipSpec(selectedShipId) : undefined;
  const statusText =
    currentPhase === 'placing'
      ? '布阵阶段'
      : currentPhase === 'playing'
        ? currentTurn === 'player'
          ? '你的回合'
          : '敌方瞄准中…'
        : engine.winner === 'player'
          ? '你赢了'
          : '你输了';
  const statusTone =
    currentPhase === 'placing'
      ? 'setup'
      : currentPhase === 'playing'
        ? currentTurn === 'player'
          ? 'player'
          : 'ai'
        : engine.winner === 'player'
          ? 'win'
          : 'loss';

  let preview: BoardPreview | null = null;
  if (currentPhase === 'placing' && selectedShipId) {
    const anchor = hover ?? cursor;
    const check = engine.checkPlacement({
      shipId: selectedShipId,
      row: anchor.row,
      col: anchor.col,
      orientation,
    });
    if (check.ok) {
      preview = { cells: check.cells, valid: true, orientation };
    } else if (check.reason === 'overlap' || check.reason === 'out-of-bounds') {
      const spec = getShipSpec(selectedShipId);
      if (spec) {
        const cells = shipCells(anchor.row, anchor.col, spec.size, orientation).filter(
          (cell) =>
            cell.row >= 0 && cell.col >= 0 && cell.row < BOARD_SIZE && cell.col < BOARD_SIZE,
        );
        if (cells.length > 0) preview = { cells, valid: false, orientation };
      }
    }
  }

  const enemyLastShot = lastShot?.side === 'player' ? lastShot : null;
  const ownLastShot = lastShot?.side === 'ai' ? lastShot : null;

  return (
    <div
      className={`bs-root bs-root--${currentPhase}`}
      data-testid="battleship-root"
      data-phase={currentPhase}
      data-turn={currentTurn}
      data-difficulty={difficulty}
      data-orientation={orientation}
    >
      <div className="bs-shell">
        <div className="bs-top">
          <header className="bs-header">
            <div className="bs-brand">
              <span className="bs-emblem" aria-hidden="true">
                <Emblem />
              </span>
              <div className="bs-brand-copy">
                <span className="bs-eyebrow">NAVAL RADAR · BATTLESHIP</span>
                <h1 className="bs-title">海战棋</h1>
              </div>
            </div>
            <div className="bs-diff" role="group" aria-label="AI 难度">
              {DIFFICULTIES.map((def) => (
                <button
                  key={def.id}
                  type="button"
                  className={`bs-diff-btn${difficulty === def.id ? ' is-active' : ''}`}
                  data-testid={`difficulty-${def.id}`}
                  aria-pressed={difficulty === def.id}
                  disabled={currentPhase !== 'placing'}
                  title={currentPhase === 'placing' ? def.hint : '回到布阵阶段后可切换难度'}
                  onClick={() => changeDifficulty(def.id)}
                >
                  <span className="bs-diff-label">{def.label}</span>
                </button>
              ))}
            </div>
          </header>

          <section className="bs-hud" aria-label="对局状态">
            <div className={`bs-stat bs-stat--status is-${statusTone}`}>
              <span className="bs-stat-label">状态</span>
              <strong className="bs-stat-value" data-testid="stat-status">
                {statusText}
              </strong>
            </div>
            <div className="bs-stat">
              <span className="bs-stat-label">回合</span>
              <strong className="bs-stat-value" data-testid="stat-round">
                {currentPhase === 'placing' ? '—' : engine.round}
              </strong>
            </div>
            <div className="bs-stat">
              <span className="bs-stat-label">敌舰</span>
              <strong className="bs-stat-value" data-testid="stat-enemy-ships">
                {enemyRemaining}
                <span className="bs-stat-unit">/{FLEET_SIZE}</span>
              </strong>
            </div>
            <div className="bs-stat">
              <span className="bs-stat-label">己舰</span>
              <strong className="bs-stat-value" data-testid="stat-own-ships">
                {ownRemaining}
                <span className="bs-stat-unit">/{FLEET_SIZE}</span>
              </strong>
            </div>
            <div className="bs-record" data-testid="record-line">
              <span className="bs-record-tag">本档战绩</span>
              <span>
                胜 <strong data-testid="stat-wins">{statsForMode.wins}</strong>
              </span>
              <span>
                负 <strong data-testid="stat-losses">{statsForMode.losses}</strong>
              </span>
              <span className="bs-record-wide">
                最快{' '}
                <strong data-testid="stat-best-rounds">
                  {statsForMode.bestRounds !== null ? `${statsForMode.bestRounds} 回合` : '—'}
                </strong>
              </span>
              <span className="bs-record-wide">
                最少{' '}
                <strong data-testid="stat-best-shots">
                  {statsForMode.bestShots !== null ? `${statsForMode.bestShots} 发` : '—'}
                </strong>
              </span>
              <span>
                连胜{' '}
                <strong data-testid="stat-streak">
                  {statsForMode.currentStreak}/{statsForMode.bestStreak}
                </strong>
              </span>
            </div>
          </section>
        </div>

        <div className="bs-stage">
          {currentPhase === 'placing' ? (
            <div className="bs-placing">
              <section className="bs-panel bs-dock-panel" aria-label="舰队船坞与操作">
                <div className="bs-panel-head">
                  <h2>舰队船坞</h2>
                  <span className="bs-panel-meta" data-testid="placed-count">
                    {placedCount}/{FLEET_SIZE} 已部署
                  </span>
                </div>
                <div className="bs-dock" role="group" aria-label="选择舰船">
                  {FLEET.map((spec) => {
                    const placed = engine.placedShip(spec.id);
                    const selected = selectedShipId === spec.id && !placed;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        className={`bs-ship-card${selected ? ' is-selected' : ''}${placed ? ' is-placed' : ''}`}
                        data-testid={`dock-${spec.id}`}
                        data-placed={placed ? 'true' : 'false'}
                        data-selected={selected ? 'true' : 'false'}
                        aria-pressed={selected}
                        title={placed ? '点击拿起并重新摆放' : '点击选择这艘舰船'}
                        onClick={() => handleDockClick(spec.id)}
                      >
                        <span className="bs-ship-card-main">
                          <span className="bs-ship-name">{spec.name}</span>
                          <span
                            className="bs-ship-blip"
                            role="img"
                            aria-label={`长度 ${spec.size} 格`}
                          >
                            {Array.from({ length: spec.size }, (_, index) => (
                              <i key={index} className="bs-ship-pip" />
                            ))}
                          </span>
                        </span>
                        <span className="bs-ship-state">
                          {placed ? '已部署 · 拿起' : selected ? '待放置' : '未放置'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="bs-actions">
                  <button
                    type="button"
                    className="bs-btn"
                    data-testid="btn-rotate"
                    onClick={rotate}
                    title="旋转（R）"
                  >
                    <RotateGlyph orientation={orientation} />
                    <span>旋转 · {orientation === 'h' ? '横向' : '纵向'}</span>
                  </button>
                  <button
                    type="button"
                    className="bs-btn"
                    data-testid="btn-random"
                    onClick={randomize}
                    title="一键随机布阵"
                  >
                    随机布阵
                  </button>
                  <button
                    type="button"
                    className="bs-btn"
                    data-testid="btn-clear"
                    onClick={clearFleet}
                    disabled={placedCount === 0}
                  >
                    清空重排
                  </button>
                  <button
                    type="button"
                    className="bs-btn bs-btn--primary"
                    data-testid="btn-start"
                    onClick={startBattle}
                    disabled={!engine.fleetComplete}
                  >
                    开始对战
                  </button>
                </div>
                <div className="bs-note" aria-live="polite">
                  {note ? (
                    <span
                      key={note.id}
                      className={`bs-note-text is-${note.tone}`}
                      data-testid="note"
                      data-tone={note.tone}
                    >
                      {note.text}
                    </span>
                  ) : (
                    <span className="bs-note-text is-hint">
                      {selectedSpec
                        ? `正在摆放「${selectedSpec.name}」（${selectedSpec.size} 格）：点击海域落位，R 旋转`
                        : engine.fleetComplete
                          ? '五艘舰船已就位，点击「开始对战」'
                          : '点击船坞中的舰船选中，再点击己方海域落位'}
                    </span>
                  )}
                </div>
              </section>

              <section
                className="bs-panel bs-board-panel bs-board-panel--place"
                aria-label="己方海域布阵"
              >
                <div className="bs-panel-head">
                  <h2>
                    <span className="bs-dot bs-dot--own" aria-hidden="true" />
                    己方海域 · 布阵
                  </h2>
                  <span className="bs-panel-meta">A–H × 1–8</span>
                </div>
                <Board
                  variant="place"
                  label="己方海域布阵棋盘"
                  fleet={engine.playerFleet}
                  shots={engine.aiShots}
                  cursor={cursor}
                  preview={preview}
                  interactive
                  onCellClick={(row, col) => {
                    setCursor({ row, col });
                    placeAt(row, col);
                  }}
                  onCellHover={(row, col) => setHover({ row, col })}
                  onLeave={() => setHover(null)}
                />
              </section>
            </div>
          ) : (
            <div className="bs-battle">
              <section
                className="bs-panel bs-board-panel bs-board-panel--enemy"
                aria-label="敌方海域"
              >
                <div className="bs-panel-head">
                  <h2>
                    <span className="bs-dot bs-dot--enemy" aria-hidden="true" />
                    敌方海域
                  </h2>
                  <span className="bs-panel-meta" data-testid="enemy-meta">
                    剩余 {enemyRemaining} 艘
                  </span>
                </div>
                <Board
                  variant="enemy"
                  label="敌方海域，点击格子开炮"
                  fleet={[]}
                  shots={engine.playerShots}
                  cursor={canFire ? cursor : null}
                  lastShot={enemyLastShot}
                  interactive={canFire}
                  dimmed={currentPhase === 'playing' && currentTurn === 'ai'}
                  onCellClick={fireAt}
                  onCellHover={(row, col) => {
                    if (canFire) setCursor({ row, col });
                  }}
                />
              </section>

              <section
                className="bs-panel bs-board-panel bs-board-panel--own"
                aria-label="己方海域"
              >
                <div className="bs-panel-head">
                  <h2>
                    <span className="bs-dot bs-dot--own" aria-hidden="true" />
                    己方海域
                  </h2>
                  <span className="bs-panel-meta" data-testid="own-meta">
                    剩余 {ownRemaining} 艘
                  </span>
                </div>
                <Board
                  variant="own"
                  label="己方海域，显示敌方炮击落点"
                  fleet={engine.playerFleet}
                  shots={engine.aiShots}
                  cursor={null}
                  lastShot={ownLastShot}
                  interactive={false}
                />
              </section>

              <section className="bs-panel bs-log-panel" aria-label="战报">
                <div className="bs-panel-head">
                  <h2>战报</h2>
                  <span className="bs-panel-meta">
                    {thinking
                      ? '敌方瞄准中…'
                      : currentPhase === 'playing'
                        ? '选择敌方格子开炮'
                        : '对局结束'}
                  </span>
                </div>
                <div className="bs-log" aria-live="polite" data-testid="log">
                  {log.length === 0 ? (
                    <p className="bs-log-empty">
                      点击敌方海域开炮；方向键移动准星，Enter / 空格开炮
                    </p>
                  ) : (
                    <ol className="bs-log-list">
                      {log.map((entry) => (
                        <li
                          key={entry.id}
                          className={`bs-log-item is-${entry.tone}`}
                          data-testid="log-item"
                          data-tone={entry.tone}
                        >
                          <span className="bs-log-dot" aria-hidden="true" />
                          <span className="bs-log-text">{entry.text}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
                <p className="bs-log-hint">
                  每回合双方各打一炮 · 命中不追加射击 · 先击沉对方五艘舰船者获胜
                </p>
              </section>
            </div>
          )}
        </div>
      </div>

      {result && (
        <div
          className="bs-result-overlay"
          data-testid="result-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="对局结算"
        >
          <div className={`bs-result-card ${result.outcome === 'win' ? 'is-won' : 'is-lost'}`}>
            <span className="bs-result-stamp" aria-hidden="true">
              {result.outcome === 'win' ? '胜利' : '战败'}
            </span>
            <p className="bs-result-kicker">
              {result.outcome === 'win' ? 'MISSION COMPLETE' : 'FLEET LOST'}
            </p>
            <h2 className="bs-result-title" data-testid="result-status">
              {result.outcome === 'win' ? '全歼敌方舰队！' : '己方舰队被击沉'}
            </h2>
            <p className="bs-result-sub">
              {result.outcome === 'win'
                ? '五艘敌舰全部沉没，这片海域已在你掌控之中。'
                : '敌方率先击沉了你的全部舰船，调整布阵再战一局。'}
            </p>

            <div className="bs-result-stats">
              <div>
                <span>回合</span>
                <strong data-testid="result-rounds">{result.rounds} 回合</strong>
              </div>
              <div>
                <span>发炮数</span>
                <strong data-testid="result-shots">{result.shots} 发</strong>
              </div>
              <div>
                <span>命中率</span>
                <strong>{result.accuracy}%</strong>
              </div>
            </div>

            <div className="bs-result-best" data-testid="result-best">
              本档战绩（{getDifficulty(result.difficulty).label}）：胜 {result.stats.wins} · 负{' '}
              {result.stats.losses} · 最快 {result.stats.bestRounds ?? '—'} 回合 · 最少{' '}
              {result.stats.bestShots ?? '—'} 发 · 连胜 {result.stats.currentStreak}/
              {result.stats.bestStreak}
            </div>

            {(result.newBestRounds || result.newBestShots || result.newBestStreak) && (
              <div className="bs-result-records" data-testid="new-record">
                <span>★ 新纪录</span>
                {result.newBestRounds && <em>最快获胜</em>}
                {result.newBestShots && <em>最少发炮</em>}
                {result.newBestStreak && <em>最高连胜</em>}
              </div>
            )}

            <div className="bs-result-actions">
              <button
                type="button"
                className="bs-btn bs-btn--primary"
                data-testid="btn-again"
                onClick={() => resetPlacement(true)}
                autoFocus
              >
                再来一局
              </button>
              <button
                type="button"
                className="bs-btn"
                data-testid="btn-rearrange"
                onClick={() => resetPlacement(false)}
              >
                全新布阵
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
