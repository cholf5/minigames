import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { sokobanLevelCompletedEvent } from '../milestoneEvents';
import { sokobanControlCue, sokobanMoveCue } from '../soundCues';
import {
  SokobanEngine,
  isLevelCompleted,
  isLevelUnlocked,
  nextLevelId,
  recordLevelClear,
  resolveStartLevelIndex,
  sanitizeProgress,
  type Direction,
  type SokobanProgress,
} from './engine';
import { SOKOBAN_LEVELS, SOKOBAN_LEVEL_IDS } from './levels';

const store = storage.game('sokoban');
const PROGRESS_KEY = 'progress';
const SWIPE_THRESHOLD_PX = 22;
const HOLD_DELAY_MS = 240;
const HOLD_REPEAT_MS = 130;
const MAX_TILE_PX = 62;

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

const CONFETTI_COLORS = ['#fbbf24', '#34d399', '#38bdf8', '#f472b6', '#a78bfa', '#fb7185'];
const CONFETTI_PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 41 + 7) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.4 + ((index * 3) % 5) * 0.22,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  width: 5 + ((index * 5) % 5),
  height: 8 + ((index * 3) % 7),
  rotate: (index * 53) % 360,
}));

function loadProgress(): SokobanProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null), SOKOBAN_LEVEL_IDS);
}

interface ResultState {
  levelId: string;
  steps: number;
  pushes: number;
  best: number;
  firstClear: boolean;
  newBest: boolean;
  hasNext: boolean;
}

function Stat({
  label,
  value,
  testId,
  accent = false,
}: {
  label: string;
  value: number | string;
  testId: string;
  accent?: boolean;
}) {
  return (
    <div className={`sk-stat${accent ? ' sk-stat-accent' : ''}`}>
      <span className="sk-stat-label">{label}</span>
      <strong className="sk-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function PlayerSprite() {
  return (
    <svg className="sk-player-svg" viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id="sk-hero-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#67e8f9" />
          <stop offset="1" stopColor="#0e7490" />
        </linearGradient>
      </defs>
      <ellipse cx="50" cy="91" rx="30" ry="7" fill="rgba(2, 6, 23, 0.32)" />
      <rect
        x="70"
        y="54"
        width="14"
        height="21"
        rx="6"
        fill="#f59e0b"
        stroke="#78350f"
        strokeWidth="3"
      />
      <rect x="37" y="72" width="11" height="16" rx="5.5" fill="#0e7490" />
      <rect x="52" y="72" width="11" height="16" rx="5.5" fill="#0e7490" />
      <rect
        x="26"
        y="52"
        width="48"
        height="31"
        rx="15"
        fill="url(#sk-hero-grad)"
        stroke="#083344"
        strokeWidth="3"
      />
      <path d="M31 56 q19 11 38 0 l-2 8 q-17 8 -34 0 z" fill="#fbbf24" />
      <circle cx="50" cy="39" r="26" fill="#a5f3fc" stroke="#0e7490" strokeWidth="3" />
      <rect x="30" y="30" width="40" height="19" rx="9.5" fill="#083344" />
      <circle cx="42" cy="39.5" r="3.6" fill="#67e8f9" />
      <circle cx="58" cy="39.5" r="3.6" fill="#67e8f9" />
      <rect
        x="20"
        y="56"
        width="13"
        height="19"
        rx="6.5"
        fill="#22d3ee"
        stroke="#083344"
        strokeWidth="2.5"
      />
      <rect
        x="67"
        y="58"
        width="12"
        height="18"
        rx="6"
        fill="#22d3ee"
        stroke="#083344"
        strokeWidth="2.5"
      />
    </svg>
  );
}

export function SokobanApp() {
  const [progress, setProgress] = useState<SokobanProgress>(loadProgress);
  const progressRef = useRef(progress);
  const [levelIndex, setLevelIndex] = useState(() =>
    resolveStartLevelIndex(progress, SOKOBAN_LEVEL_IDS),
  );
  const [engine, setEngine] = useState(() => new SokobanEngine(SOKOBAN_LEVELS[levelIndex]!.map));
  const [result, setResult] = useState<ResultState | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [, setTick] = useState(0);
  const [boardKey, setBoardKey] = useState(0);
  const [bumpSeq, setBumpSeq] = useState(0);
  const [facing, setFacing] = useState<Direction>('down');
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const levelDef = SOKOBAN_LEVELS[levelIndex]!;
  const cols = engine.level.width;
  const rows = engine.level.height;

  // Measure the flexible board area so the grid always fits the container without overflow.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = Math.floor(wrap.clientWidth);
      const height = Math.floor(wrap.clientHeight);
      setWrapSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const move = useCallback(
    (direction: Direction) => {
      if (result) return;
      setFacing(direction);
      const outcome = engine.move(direction);
      const cue = sokobanMoveCue(outcome);
      if (cue) sound.play(cue);
      if (outcome.kind === 'ignored') return;
      if (outcome.kind === 'blocked') {
        setBumpSeq((seq) => seq + 1);
        return;
      }
      if (outcome.kind === 'push' && outcome.won) {
        const levelId = levelDef.id;
        const clear = recordLevelClear(progressRef.current, levelId, engine.steps);
        const nextProgress: SokobanProgress = { ...clear.progress, lastLevelId: levelId };
        progressRef.current = nextProgress;
        setProgress(nextProgress);
        store.set(PROGRESS_KEY, nextProgress);
        setResult({
          levelId,
          steps: engine.steps,
          pushes: engine.pushes,
          best: nextProgress.bestSteps[levelId] ?? engine.steps,
          firstClear: clear.firstClear,
          newBest: clear.newBest,
          hasNext: nextLevelId(SOKOBAN_LEVEL_IDS, levelId) !== null,
        });
        achievements.reportGameEvent(
          sokobanLevelCompletedEvent(levelId, engine.steps, levelDef.par),
        );
      }
      setTick((value) => value + 1);
    },
    [engine, levelDef, result],
  );

  const undo = useCallback(() => {
    if (result || !engine.undo()) return;
    sound.play(sokobanControlCue('undo'));
    setTick((value) => value + 1);
  }, [engine, result]);

  const resetLevel = useCallback(() => {
    engine.reset();
    sound.play(sokobanControlCue('reset'));
    setResult(null);
    setBumpSeq(0);
    setBoardKey((key) => key + 1);
    setFacing('down');
    setTick((value) => value + 1);
  }, [engine]);

  const openPicker = useCallback(() => {
    setPickerOpen(true);
    sound.play(sokobanControlCue('level-select'));
  }, []);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    sound.play(sokobanControlCue('level-select'));
  }, []);

  const selectLevel = useCallback(
    (index: number) => {
      const definition = SOKOBAN_LEVELS[index];
      if (!definition) return;
      if (!isLevelUnlocked(progressRef.current, SOKOBAN_LEVEL_IDS, index)) return;
      if (index === levelIndex && !result) {
        setPickerOpen(false);
        return;
      }
      const nextEngine = new SokobanEngine(definition.map);
      const nextProgress: SokobanProgress = {
        ...progressRef.current,
        lastLevelId: definition.id,
      };
      progressRef.current = nextProgress;
      setProgress(nextProgress);
      store.set(PROGRESS_KEY, nextProgress);
      setEngine(nextEngine);
      setLevelIndex(index);
      setResult(null);
      setBumpSeq(0);
      setBoardKey((key) => key + 1);
      setFacing('down');
      setPickerOpen(false);
      sound.play(sokobanControlCue('switch-level'));
      setTick((value) => value + 1);
    },
    [levelIndex, result],
  );

  const goNext = useCallback(() => {
    const nextId = nextLevelId(SOKOBAN_LEVEL_IDS, levelDef.id);
    if (!nextId) return;
    const index = SOKOBAN_LEVEL_IDS.indexOf(nextId);
    if (index >= 0) selectLevel(index);
  }, [levelDef.id, selectLevel]);

  // Keyboard controls: arrows / WASD (with hold-to-repeat), U / Backspace undo, R reset.
  useEffect(() => {
    let delayTimer: number | null = null;
    let repeatTimer: number | null = null;
    let activeKey: string | null = null;

    const clearHold = () => {
      if (delayTimer !== null) {
        window.clearTimeout(delayTimer);
        delayTimer = null;
      }
      if (repeatTimer !== null) {
        window.clearInterval(repeatTimer);
        repeatTimer = null;
      }
      activeKey = null;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (pickerOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closePicker();
        }
        return;
      }
      if (event.key === 'Escape') {
        clearHold();
        return;
      }
      const direction = KEY_DIRECTIONS[event.key];
      if (direction) {
        event.preventDefault();
        if (event.repeat) return;
        clearHold();
        move(direction);
        activeKey = event.key;
        delayTimer = window.setTimeout(() => {
          delayTimer = null;
          repeatTimer = window.setInterval(() => move(direction), HOLD_REPEAT_MS);
        }, HOLD_DELAY_MS);
        return;
      }
      if (event.key === 'u' || event.key === 'U' || event.key === 'Backspace') {
        event.preventDefault();
        if (event.repeat) return;
        clearHold();
        undo();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        if (event.repeat) return;
        clearHold();
        resetLevel();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (activeKey === event.key) clearHold();
    };

    const handleBlur = () => clearHold();

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      clearHold();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [move, undo, resetLevel, pickerOpen, closePicker]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (result || pickerOpen) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    swipeRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; swipe still works without it.
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) return;
    if (Math.abs(dx) >= Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
    else move(dy > 0 ? 'down' : 'up');
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (swipeRef.current?.pointerId === event.pointerId) swipeRef.current = null;
  };

  const tile = useMemo(() => {
    const wrapWidth = wrapSize.width > 0 ? wrapSize.width : 300;
    const wrapHeight = wrapSize.height > 0 ? wrapSize.height : 300;
    const fit = Math.min((wrapWidth - 8) / cols, (wrapHeight - 8) / rows, MAX_TILE_PX);
    return Math.max(14, Math.floor(fit));
  }, [wrapSize, cols, rows]);

  const boardWidth = tile * cols;
  const boardHeight = tile * rows;

  const cells = useMemo(() => {
    const list = [];
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const style: CSSProperties = {
          left: x * tile,
          top: y * tile,
          width: tile,
          height: tile,
        };
        if (engine.isWall(x, y)) {
          list.push(
            <div key={`w-${x}-${y}`} className="sk-cell sk-wall" style={style}>
              <span className="sk-tile-face sk-wall-face" />
            </div>,
          );
        } else if (engine.isInterior(x, y)) {
          const goal = engine.isGoal(x, y);
          const alt = (x + y) % 2 === 1;
          list.push(
            <div
              key={`f-${x}-${y}`}
              className={`sk-cell sk-floor${alt ? ' sk-floor-alt' : ''}`}
              data-goal={goal ? 'true' : undefined}
              style={style}
            >
              <span className="sk-tile-face sk-floor-face" />
              {goal && <span className="sk-goal-mark" aria-hidden="true" />}
            </div>,
          );
        }
      }
    }
    return list;
  }, [engine, cols, rows, tile]);

  const player = engine.player;
  const boxes = engine.boxes;
  const best = progress.bestSteps[levelDef.id];
  const completedCount = Object.keys(progress.bestSteps).length;

  return (
    <div
      className="sk-root"
      data-testid="sokoban-root"
      data-level={levelDef.id}
      data-status={result ? 'won' : 'playing'}
    >
      <div className="sk-shell">
        <header className="sk-header">
          <div className="sk-heading">
            <div className="sk-title-row">
              <h1 className="sk-title">推箱子</h1>
              <span className="sk-level-name" data-testid="level-name">
                第 {levelIndex + 1} 关 · {levelDef.name}
              </span>
            </div>
            <div className="sk-sub">
              参考最少 {levelDef.par} 步 · 已入位 {engine.boxesOnGoals}/{boxes.length}
            </div>
          </div>
          <div className="sk-stats">
            <Stat label="步数" value={engine.steps} testId="steps" />
            <Stat label="推箱" value={engine.pushes} testId="pushes" />
            <Stat label="最佳" value={best ?? '—'} testId="best" accent />
          </div>
        </header>

        <div className="sk-main">
          <div
            ref={wrapRef}
            className="sk-board-wrap"
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            <div
              className="sk-board"
              data-testid="board"
              data-cols={cols}
              data-rows={rows}
              data-tile={tile}
              style={{ width: boardWidth, height: boardHeight }}
              role="img"
              aria-label={`推箱子棋盘：第 ${levelIndex + 1} 关 ${levelDef.name}`}
            >
              <div key={boardKey} className="sk-board-layer">
                {cells}

                {boxes.map((box, index) => {
                  const placed = engine.isGoal(box.x, box.y);
                  return (
                    <div
                      key={`box-${index}`}
                      className={`sk-box${placed ? ' is-placed' : ''}`}
                      data-testid={`box-${index}`}
                      data-x={box.x}
                      data-y={box.y}
                      data-placed={placed ? 'true' : 'false'}
                      style={{
                        width: tile,
                        height: tile,
                        fontSize: Math.round(tile * 0.34),
                        transform: `translate(${box.x * tile}px, ${box.y * tile}px)`,
                      }}
                    >
                      <div className="sk-crate">
                        <span className="sk-crate-plank sk-crate-plank-h" />
                        <span className="sk-crate-plank sk-crate-plank-v" />
                        {placed && (
                          <span className="sk-crate-check" aria-hidden="true">
                            ✓
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div
                  key="player"
                  className="sk-player"
                  data-testid="player"
                  data-x={player.x}
                  data-y={player.y}
                  data-dir={facing}
                  style={{
                    width: tile,
                    height: tile,
                    transform: `translate(${player.x * tile}px, ${player.y * tile}px)`,
                  }}
                >
                  <div key={bumpSeq} className={`sk-player-inner${bumpSeq > 0 ? ' sk-bump' : ''}`}>
                    <PlayerSprite />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside className="sk-controls">
            <div className="sk-dpad" role="group" aria-label="虚拟方向键">
              <button
                type="button"
                className="sk-dpad-btn sk-dpad-up"
                onClick={() => move('up')}
                aria-label="向上"
                data-testid="dpad-up"
              >
                ▲
              </button>
              <button
                type="button"
                className="sk-dpad-btn sk-dpad-left"
                onClick={() => move('left')}
                aria-label="向左"
                data-testid="dpad-left"
              >
                ◀
              </button>
              <button
                type="button"
                className="sk-dpad-btn sk-dpad-down"
                onClick={() => move('down')}
                aria-label="向下"
                data-testid="dpad-down"
              >
                ▼
              </button>
              <button
                type="button"
                className="sk-dpad-btn sk-dpad-right"
                onClick={() => move('right')}
                aria-label="向右"
                data-testid="dpad-right"
              >
                ▶
              </button>
            </div>
            <div className="sk-actions">
              <button
                type="button"
                className="sk-action-btn"
                onClick={undo}
                disabled={!engine.canUndo || result !== null}
                data-testid="undo"
                title="撤销（U / Backspace）"
              >
                ↩ 撤销
              </button>
              <button
                type="button"
                className="sk-action-btn"
                onClick={resetLevel}
                data-testid="reset"
                title="重置本关（R）"
              >
                ↺ 重置
              </button>
              <button
                type="button"
                className="sk-action-btn"
                onClick={openPicker}
                data-testid="levels-btn"
                title="选择关卡"
              >
                ▦ 关卡
              </button>
            </div>
            <div className="sk-hint">方向键 / WASD 移动 · U 撤销 · R 重置</div>
          </aside>
        </div>
      </div>

      {result && (
        <div
          className="sk-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="关卡完成"
        >
          <div className="sk-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
                className="sk-confetti-piece"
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
          <div className="sk-win-card">
            <div className="sk-win-kicker">{result.hasNext ? '关卡完成' : '全部通关'}</div>
            <h2 className="sk-win-title">
              {result.hasNext ? `第 ${levelIndex + 1} 关过关！` : '恭喜通关全部关卡！'}
            </h2>
            <div className="sk-win-badges">
              {result.firstClear && <span className="sk-badge sk-badge-first">首次通关</span>}
              {!result.firstClear && result.newBest && (
                <span className="sk-badge sk-badge-record">新纪录</span>
              )}
              {result.steps === levelDef.par && (
                <span className="sk-badge sk-badge-perfect">最优解</span>
              )}
            </div>
            <div className="sk-win-stats">
              <div className="sk-win-stat">
                <span>步数</span>
                <strong data-testid="win-steps">{result.steps}</strong>
              </div>
              <div className="sk-win-stat">
                <span>推箱</span>
                <strong data-testid="win-pushes">{result.pushes}</strong>
              </div>
              <div className="sk-win-stat">
                <span>最佳</span>
                <strong data-testid="win-best">{result.best}</strong>
              </div>
            </div>
            <p className="sk-win-sub">参考最少 {levelDef.par} 步</p>
            <div className="sk-win-actions">
              {result.hasNext && (
                <button
                  type="button"
                  className="sk-btn sk-btn-primary"
                  onClick={goNext}
                  data-testid="next-level"
                >
                  下一关 →
                </button>
              )}
              <button type="button" className="sk-btn" onClick={resetLevel} data-testid="win-reset">
                重玩本关
              </button>
              <button
                type="button"
                className="sk-btn"
                onClick={openPicker}
                data-testid="win-levels"
              >
                选择关卡
              </button>
            </div>
          </div>
        </div>
      )}

      {pickerOpen && (
        <div
          className="sk-overlay sk-picker-overlay"
          data-testid="level-picker"
          role="dialog"
          aria-modal="true"
          aria-label="选择关卡"
          onClick={(event) => {
            if (event.target === event.currentTarget) closePicker();
          }}
        >
          <div className="sk-picker-card">
            <header className="sk-picker-head">
              <div>
                <h2 className="sk-picker-title">选择关卡</h2>
                <p className="sk-picker-sub">
                  已通关 {completedCount}/{SOKOBAN_LEVELS.length} · 按顺序解锁
                </p>
              </div>
              <button
                type="button"
                className="sk-picker-close"
                onClick={closePicker}
                aria-label="关闭关卡选择"
                data-testid="close-picker"
              >
                ✕
              </button>
            </header>
            <div className="sk-level-grid">
              {SOKOBAN_LEVELS.map((level, index) => {
                const completed = isLevelCompleted(progress, level.id);
                const unlocked = isLevelUnlocked(progress, SOKOBAN_LEVEL_IDS, index);
                const current = index === levelIndex;
                const state = !unlocked
                  ? 'locked'
                  : current
                    ? 'current'
                    : completed
                      ? 'completed'
                      : 'unlocked';
                const bestSteps = progress.bestSteps[level.id];
                return (
                  <button
                    key={level.id}
                    type="button"
                    disabled={!unlocked}
                    onClick={() => selectLevel(index)}
                    className={`sk-level-btn${current ? ' is-current' : ''}${
                      completed ? ' is-completed' : ''
                    }${!unlocked ? ' is-locked' : ''}`}
                    data-testid={`level-${index + 1}`}
                    data-state={state}
                    data-completed={completed ? 'true' : 'false'}
                    aria-label={`第 ${index + 1} 关 ${level.name}${
                      !unlocked
                        ? '（未解锁）'
                        : completed
                          ? `（已完成，最佳 ${bestSteps} 步）`
                          : current
                            ? '（当前关卡）'
                            : ''
                    }`}
                  >
                    <span className="sk-level-num">
                      {!unlocked ? '🔒' : completed ? '✓' : index + 1}
                    </span>
                    <span className="sk-level-title">{level.name}</span>
                    <span className="sk-level-meta">
                      {!unlocked
                        ? '未解锁'
                        : completed
                          ? `${bestSteps} 步`
                          : `参考 ${level.par} 步`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
