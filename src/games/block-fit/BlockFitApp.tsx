import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  DEFAULT_ORIENTATION,
  applyHint,
  clearBoard,
  createFreshState,
  cycleSelection,
  evaluateBoard,
  evaluatePlacement,
  findPiece,
  flipPiece,
  formatDuration,
  getElapsedMs,
  getLevel,
  getLevels,
  getOccupancy,
  isLevelId,
  isLevelUnlocked,
  levelIndex,
  liftPiece,
  orientationCells,
  pauseClock,
  pieceName,
  pieceTone,
  placementAtCell,
  placementCells,
  recordSolve,
  restoreSession,
  resumeClock,
  rotatePiece,
  sanitizePrefs,
  sanitizeProgress,
  selectPiece,
  serializeSession,
  tryPlace,
  undo,
  type ActionOutcome,
  type Cell,
  type GameState,
  type Orientation,
  type Placement,
  type PlacementEvaluation,
  type Prefs,
  type Progress,
  type RejectReason,
} from './engine';
import { LEVELS, type LevelDefinition } from './levels';
import { SHAPES } from './shapes';
import type { PauseController } from './BlockFitGame';

const store = storage.game('block-fit');
const SESSION_KEY = 'session';
const PROGRESS_KEY = 'progress';
const PREFS_KEY = 'prefs';

const DRAG_THRESHOLD_PX = 7;
const TOAST_MS = 2400;
const FLASH_MS = 560;
const HINT_GLOW_MS = 1700;
const RECORD_DELAY_MS = 700;
const CLICK_SUPPRESS_MS = 420;
const BOARD_OVERHEAD_PX = 26;
const MIN_CELL = 14;
const MAX_CELL = 88;

type ToastTone = 'info' | 'good' | 'warn' | 'error';
type CueId =
  | 'click'
  | 'select'
  | 'move'
  | 'tick'
  | 'score'
  | 'flip'
  | 'match'
  | 'error'
  | 'clear'
  | 'powerup'
  | 'win';

type CssVars = CSSProperties & Record<`--${string}`, string | number>;

interface ToastState {
  id: number;
  text: string;
  tone: ToastTone;
}

interface WinState {
  levelId: string;
  timeMs: number;
  moves: number;
  hintsUsed: number;
  newBestTime: boolean;
  newBestMoves: boolean;
  unlockedLevelId: string | null;
}

interface FlashState {
  id: number;
  cells: Cell[];
  pieceIds: string[];
}

interface HintGlowState {
  id: number;
  pieceId: string;
}

interface DragRuntime {
  pointerId: number;
  pieceId: string;
  fromBoard: boolean;
  origin: Placement | null;
  grabOffsetX: number;
  grabOffsetY: number;
  pointerType: string;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  ghostLeft: number;
  ghostTop: number;
  ghostW: number;
  ghostH: number;
  snapped: Placement | null;
  evaluation: PlacementEvaluation | null;
  captureEl: HTMLElement | null;
}

interface BoardMetrics {
  rect: DOMRect;
  cell: number;
}

/** 8 种高饱和「糖果霓虹」色：浅 / 主 / 深，分别用于高光、主体与描边阴影。 */
const TONES: readonly { light: string; base: string; deep: string }[] = [
  { light: '#ffb3aa', base: '#ff6b6b', deep: '#d8434f' },
  { light: '#ffd08a', base: '#ff9f43', deep: '#d97a1c' },
  { light: '#fff0a0', base: '#f7cf3a', deep: '#c79a12' },
  { light: '#b6ef8b', base: '#6fd04a', deep: '#3d9a2b' },
  { light: '#8ff0e3', base: '#22c7b8', deep: '#0e8f86' },
  { light: '#a3d4ff', base: '#4a9df8', deep: '#2269cc' },
  { light: '#cdbaff', base: '#8f6cff', deep: '#5d38d1' },
  { light: '#ffb8da', base: '#ff6fb5', deep: '#cf3f86' },
];

function toneStyle(tone: number): CssVars {
  const entry = TONES[((tone % TONES.length) + TONES.length) % TONES.length];
  return { '--tone-light': entry.light, '--tone': entry.base, '--tone-deep': entry.deep };
}

const CONFETTI_COLORS = [
  '#ff6b6b',
  '#ff9f43',
  '#f7cf3a',
  '#6fd04a',
  '#22c7b8',
  '#4a9df8',
  '#8f6cff',
  '#ff6fb5',
];
const CONFETTI_PIECES = Array.from({ length: 28 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 10) * 0.07,
  duration: 1.5 + ((index * 5) % 5) * 0.2,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
  rotate: (index * 47) % 360,
  round: index % 3 === 0,
}));

function clearTimer(ref: RefObject<number | null>): void {
  if (ref.current !== null) {
    window.clearTimeout(ref.current);
    ref.current = null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function defaultCursor(level: LevelDefinition): Cell {
  return { x: Math.floor(level.width / 2), y: Math.floor(level.height / 2) };
}

function computeCellSize(stageWidth: number, stageHeight: number, level: LevelDefinition): number {
  if (stageWidth <= 0 || stageHeight <= 0) return 28;
  const fitW = (stageWidth - BOARD_OVERHEAD_PX) / level.width;
  const fitH = (stageHeight - BOARD_OVERHEAD_PX) / level.height;
  return Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(Math.min(fitW, fitH))));
}

function readBoardMetrics(
  board: HTMLDivElement | null,
  level: LevelDefinition,
): BoardMetrics | null {
  if (!board) return null;
  const rect = board.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { rect, cell: rect.width / level.width };
}

function computeDragUpdate(
  runtime: DragRuntime,
  clientX: number,
  clientY: number,
  state: GameState,
  level: LevelDefinition,
  metrics: BoardMetrics,
): DragRuntime {
  const spec = findPiece(level, runtime.pieceId);
  if (!spec) return runtime;
  const { rect, cell } = metrics;
  const moved =
    runtime.moved ||
    Math.hypot(clientX - runtime.startClientX, clientY - runtime.startClientY) > DRAG_THRESHOLD_PX;
  const orient = state.orient[runtime.pieceId] ?? DEFAULT_ORIENTATION;
  const oc = orientationCells(spec.shape, orient.rot, orient.flip);
  // 触屏从托盘拖动时，浮起的方块上移一点，避免被手指挡住
  const lift = runtime.pointerType === 'touch' && !runtime.fromBoard ? cell * 1.35 : 0;
  const ghostX = clientX;
  const ghostY = clientY - lift;
  const rawFx = (ghostX - rect.left) / cell;
  const rawFy = (ghostY - rect.top) / cell;
  const anchorFloatX = runtime.fromBoard ? rawFx - runtime.grabOffsetX : rawFx - oc.width / 2;
  const anchorFloatY = runtime.fromBoard ? rawFy - runtime.grabOffsetY : rawFy - oc.height / 2;
  const inside = rawFx >= 0 && rawFy >= 0 && rawFx <= level.width && rawFy <= level.height;
  let snapped: Placement | null = null;
  let evaluation: PlacementEvaluation | null = null;
  if (moved && inside) {
    snapped = {
      x: Math.round(anchorFloatX),
      y: Math.round(anchorFloatY),
      rot: orient.rot,
      flip: orient.flip,
    };
    evaluation = evaluatePlacement(state, runtime.pieceId, snapped);
  }
  return {
    ...runtime,
    moved,
    ghostLeft: rect.left + anchorFloatX * cell,
    ghostTop: rect.top + anchorFloatY * cell,
    ghostW: oc.width * cell,
    ghostH: oc.height * cell,
    snapped,
    evaluation,
  };
}

function loadInitial(pausedAtStart: boolean): {
  state: GameState;
  progress: Progress;
  prefs: Prefs;
} {
  const progress = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  const prefs = sanitizePrefs(store.get<unknown>(PREFS_KEY, null));
  const stamp = Date.now();
  const restored = restoreSession(store.get<unknown>(SESSION_KEY, null), stamp);
  let state: GameState;
  if (restored && isLevelUnlocked(progress, restored.levelId)) {
    state = restored;
  } else {
    const startId = isLevelUnlocked(progress, progress.lastLevelId)
      ? progress.lastLevelId
      : LEVELS[0].id;
    state = createFreshState(startId);
  }
  if (pausedAtStart) state = pauseClock(state, stamp, true);
  return { state, progress, prefs };
}

function LevelThumb({ level }: { level: LevelDefinition }) {
  return (
    <svg
      className="bf-thumb"
      viewBox={`0 0 ${level.width} ${level.height}`}
      aria-hidden="true"
      preserveAspectRatio="xMidYMid meet"
    >
      {Array.from({ length: level.height }, (_, y) =>
        Array.from({ length: level.width }, (__, x) => (
          <rect
            key={`${x},${y}`}
            x={x + 0.06}
            y={y + 0.06}
            width={0.88}
            height={0.88}
            rx={0.18}
            className={level.rows[y]?.[x] === 'o' ? 'bf-thumb-open' : 'bf-thumb-wall'}
          />
        )),
      )}
    </svg>
  );
}

export function BlockFitApp({ controller }: { controller: PauseController }) {
  const [boot] = useState(() => loadInitial(controller.isPaused()));
  const [state, setState] = useState<GameState>(boot.state);
  const [progress, setProgress] = useState<Progress>(boot.progress);
  const [prefs, setPrefs] = useState<Prefs>(boot.prefs);
  const [paused, setPaused] = useState<boolean>(() => controller.isPaused());
  const [now, setNow] = useState<number>(() => Date.now());
  const [view, setView] = useState({ rootWidth: 0, rootHeight: 0, stageWidth: 0, stageHeight: 0 });
  const [cursor, setCursor] = useState<Cell | null>(null);
  const [drag, setDrag] = useState<DragRuntime | null>(null);
  const [flash, setFlash] = useState<FlashState | null>(null);
  const [hintGlow, setHintGlow] = useState<HintGlowState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [win, setWin] = useState<WinState | null>(null);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const stateRef = useRef<GameState>(boot.state);
  const progressRef = useRef<Progress>(boot.progress);
  const dragRef = useRef<DragRuntime | null>(null);
  const cursorRef = useRef<Cell | null>(null);
  const pausedRef = useRef<boolean>(controller.isPaused());
  const suppressClickUntilRef = useRef(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const winCardRef = useRef<HTMLDivElement>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const liveIdRef = useRef(0);
  const flashIdRef = useRef(0);
  const hintIdRef = useRef(0);

  function commitState(next: GameState): void {
    stateRef.current = next;
    setState(next);
  }

  function updateCursor(next: Cell | null): void {
    cursorRef.current = next;
    setCursor(next);
  }

  function ensureCursor(): void {
    if (cursorRef.current) return;
    updateCursor(defaultCursor(getLevel(stateRef.current.levelId)));
  }

  function isBlocked(): boolean {
    const current = stateRef.current;
    return pausedRef.current || current.paused || current.solved;
  }

  function showToast(text: string, tone: ToastTone = 'info'): void {
    clearTimer(toastTimerRef);
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    setToast({ id, text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((previous) => (previous && previous.id === id ? null : previous));
    }, TOAST_MS);
  }

  function announce(text: string): void {
    liveIdRef.current += 1;
    setLiveMessage(`${text}（${liveIdRef.current}）`);
  }

  function flashCells(cells: Cell[], pieceIds: string[] = []): void {
    if (cells.length === 0 && pieceIds.length === 0) return;
    clearTimer(flashTimerRef);
    flashIdRef.current += 1;
    setFlash({ id: flashIdRef.current, cells, pieceIds });
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlash(null);
    }, FLASH_MS);
  }

  function clearTransient(): void {
    clearTimer(flashTimerRef);
    clearTimer(hintTimerRef);
    clearTimer(recordTimerRef);
    hintTimerRef.current = null;
    flashTimerRef.current = null;
    recordTimerRef.current = null;
    dragRef.current = null;
    setDrag(null);
    setFlash(null);
    setHintGlow(null);
  }

  function rejectText(reason: RejectReason, overlaps: string[], prefix = ''): string {
    const levelNow = getLevel(stateRef.current.levelId);
    if (reason === 'out-of-bounds') return `${prefix}超出棋盘边界了`;
    if (reason === 'obstacle') return `${prefix}压到障碍块了，这里放不下`;
    if (overlaps.length > 0) {
      const names = overlaps.map((id) => `「${pieceName(levelNow, id)}」`).join('、');
      return `${prefix}会和${names}重叠`;
    }
    return `${prefix}会和别的方块重叠`;
  }

  function finishLevel(finalState: GameState): void {
    const finishedAt = finalState.solvedTimeMs ?? getElapsedMs(finalState, Date.now());
    const result = recordSolve(
      progressRef.current,
      finalState.levelId,
      finishedAt,
      finalState.moves,
    );
    progressRef.current = result.progress;
    setProgress(result.progress);
    store.set(PROGRESS_KEY, result.progress);
    store.remove(SESSION_KEY);
    setWin({
      levelId: finalState.levelId,
      timeMs: finishedAt,
      moves: finalState.moves,
      hintsUsed: finalState.hintsUsed,
      newBestTime: result.newBestTime,
      newBestMoves: result.newBestMoves,
      unlockedLevelId: result.unlockedLevelId,
    });
    dragRef.current = null;
    setDrag(null);
    clearTimer(hintTimerRef);
    hintTimerRef.current = null;
    setHintGlow(null);
    sound.play('win');
    if (!reducedMotion && (result.newBestTime || result.newBestMoves)) {
      clearTimer(recordTimerRef);
      recordTimerRef.current = window.setTimeout(() => {
        recordTimerRef.current = null;
        sound.play('score');
      }, RECORD_DELAY_MS);
    }
    announce(`拼成啦！用时 ${formatDuration(finishedAt)}，${finalState.moves} 步`);
  }

  /** 统一处理一次引擎操作的结果：提交 / 拒绝反馈 / 无操作提示。返回是否成功提交。 */
  function handleOutcome(outcome: ActionOutcome, okCue: CueId, prefix = ''): boolean {
    const stamp = Date.now();
    setNow(stamp);
    if (outcome.kind === 'ok') {
      commitState(outcome.state);
      if (outcome.solvedNow) {
        finishLevel(outcome.state);
      } else {
        sound.play(okCue);
      }
      return true;
    }
    if (outcome.kind === 'rejected') {
      sound.play('error');
      const levelNow = getLevel(outcome.state.levelId);
      const badCells: Cell[] = [
        ...outcome.evaluation.outOfBoundsCells.filter(
          (cell) =>
            cell.x >= 0 && cell.y >= 0 && cell.x < levelNow.width && cell.y < levelNow.height,
        ),
        ...outcome.evaluation.obstacleCells,
        ...outcome.evaluation.overlapCells,
      ];
      flashCells(badCells, outcome.overlaps);
      const text = rejectText(outcome.reason, outcome.overlaps, prefix);
      showToast(text, 'warn');
      announce(text);
      return false;
    }
    if (outcome.reason === 'unchanged') {
      sound.play('tick');
      showToast('这个方向形状没有变化', 'info');
    } else if (outcome.reason === 'empty') {
      sound.play('tick');
      showToast('棋盘上还没有方块', 'info');
    } else if (outcome.reason === 'no-history') {
      sound.play('tick');
      showToast('没有可以撤销的步骤', 'info');
    } else if (outcome.reason === 'not-placed') {
      sound.play('tick');
    }
    return false;
  }

  function choosePiece(pieceId: string, cue: CueId | null = 'select'): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    if (current.selected !== pieceId) {
      const next = selectPiece(current, pieceId);
      if (next !== current) commitState(next);
    }
    ensureCursor();
    if (cue) sound.play(cue);
    announce(`已选中${pieceName(getLevel(current.levelId), pieceId)}`);
  }

  function attemptPlace(pieceId: string, placement: Placement): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const wasPlaced = Boolean(current.placed[pieceId]);
    const stamp = Date.now();
    setNow(stamp);
    const outcome = tryPlace(current, pieceId, placement, stamp);
    const ok = handleOutcome(outcome, wasPlaced ? 'move' : 'match');
    if (ok && outcome.kind === 'ok' && !outcome.solvedNow) {
      announce(`${pieceName(getLevel(outcome.state.levelId), pieceId)}已放置`);
    }
  }

  function pickUpPiece(pieceId: string): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    if (!current.placed[pieceId]) return;
    const stamp = Date.now();
    setNow(stamp);
    const outcome = liftPiece(current, pieceId, stamp);
    if (outcome.kind === 'ok') {
      commitState(outcome.state);
      sound.play('click');
      ensureCursor();
      announce(`已拿起${pieceName(getLevel(current.levelId), pieceId)}`);
    }
  }

  function doRotate(pieceId: string | null, dir: 1 | -1): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const id = pieceId ?? current.selected;
    if (!id) {
      sound.play('tick');
      showToast('先选一块方块', 'info');
      return;
    }
    const wasPlaced = Boolean(current.placed[id]);
    const outcome = rotatePiece(current, id, dir, Date.now());
    const ok = handleOutcome(outcome, 'flip', wasPlaced ? '旋转后' : '');
    if (ok && outcome.kind === 'ok') {
      ensureCursor();
      announce(`${pieceName(getLevel(outcome.state.levelId), id)}已旋转`);
    }
  }

  function doFlip(pieceId: string | null): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const id = pieceId ?? current.selected;
    if (!id) {
      sound.play('tick');
      showToast('先选一块方块', 'info');
      return;
    }
    const wasPlaced = Boolean(current.placed[id]);
    const outcome = flipPiece(current, id, Date.now());
    const ok = handleOutcome(outcome, 'flip', wasPlaced ? '翻转后' : '');
    if (ok && outcome.kind === 'ok') {
      ensureCursor();
      announce(`${pieceName(getLevel(outcome.state.levelId), id)}已翻转`);
    }
  }

  function doHint(): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const stamp = Date.now();
    const result = applyHint(current, stamp);
    setNow(stamp);
    const levelNow = getLevel(current.levelId);
    if (result.kind === 'placed') {
      commitState(result.state);
      clearTimer(hintTimerRef);
      hintIdRef.current += 1;
      const glowId = hintIdRef.current;
      setHintGlow({ id: glowId, pieceId: result.pieceId });
      hintTimerRef.current = window.setTimeout(() => {
        hintTimerRef.current = null;
        setHintGlow((previous) => (previous && previous.id === glowId ? null : previous));
      }, HINT_GLOW_MS);
      if (result.solvedNow) {
        finishLevel(result.state);
      } else {
        sound.play('powerup');
        const name = pieceName(levelNow, result.pieceId);
        showToast(`已为你放好「${name}」`, 'good');
        announce(`提示：已自动放好${name}`);
      }
      return;
    }
    if (result.kind === 'blocked') {
      sound.play('error');
      const badCells: Cell[] = [
        ...result.evaluation.obstacleCells,
        ...result.evaluation.overlapCells,
      ];
      flashCells(badCells, result.blockedBy);
      const names = result.blockedBy.map((id) => `「${pieceName(levelNow, id)}」`).join('、');
      const text = names
        ? `提示位置被${names}挡住了，先移开它`
        : `提示位置暂时放不下「${pieceName(levelNow, result.pieceId)}」`;
      showToast(text, 'warn');
      announce(text);
    } else {
      sound.play('tick');
    }
  }

  function doUndo(): void {
    if (isBlocked()) return;
    const outcome = undo(stateRef.current, Date.now());
    if (outcome.kind === 'ok') {
      commitState(outcome.state);
      sound.play('click');
      showToast('已撤销上一步', 'info');
      announce('已撤销上一步');
    } else {
      handleOutcome(outcome, 'click');
    }
  }

  function doClear(): void {
    if (isBlocked()) return;
    const outcome = clearBoard(stateRef.current, Date.now());
    if (outcome.kind === 'ok') {
      commitState(outcome.state);
      sound.play('clear');
      showToast('已把方块收回托盘', 'info');
      announce('已清空棋盘');
    } else {
      handleOutcome(outcome, 'clear');
    }
  }

  function doReset(): void {
    if (pausedRef.current || stateRef.current.paused) return;
    clearTransient();
    const fresh = createFreshState(stateRef.current.levelId);
    commitState(fresh);
    setWin(null);
    updateCursor(null);
    setNow(Date.now());
    store.remove(SESSION_KEY);
    sound.play('click');
    showToast('已重置本关', 'info');
    announce('本关已重置');
  }

  function startLevel(levelId: string): void {
    if (!isLevelId(levelId)) return;
    if (pausedRef.current) return;
    if (!isLevelUnlocked(progressRef.current, levelId)) {
      sound.play('error');
      showToast('先完成前一关才能解锁哦', 'warn');
      return;
    }
    const current = stateRef.current;
    if (levelId === current.levelId && !current.solved) {
      setLevelsOpen(false);
      return;
    }
    setLevelsOpen(false);
    clearTransient();
    const fresh = createFreshState(levelId);
    commitState(fresh);
    setWin(null);
    updateCursor(null);
    setNow(Date.now());
    const nextProgress: Progress = { ...progressRef.current, lastLevelId: levelId };
    progressRef.current = nextProgress;
    setProgress(nextProgress);
    store.set(PROGRESS_KEY, nextProgress);
    store.remove(SESSION_KEY);
    sound.play('select');
    const level = getLevel(levelId);
    const index = levelIndex(levelId);
    showToast(`第 ${index + 1} 关 · ${level.name}`, 'info');
    announce(`进入第 ${index + 1} 关 ${level.name}：${level.hint}`);
  }

  function goNextLevel(): void {
    const currentWin = win;
    if (!currentWin) return;
    const next = getLevels()[levelIndex(currentWin.levelId) + 1];
    if (next && isLevelUnlocked(progressRef.current, next.id)) startLevel(next.id);
  }

  function openLevels(): void {
    sound.play('click');
    setLevelsOpen(true);
  }

  function closeLevels(): void {
    sound.play('click');
    setLevelsOpen(false);
  }

  function toggleShowReference(): void {
    sound.play('click');
    const next: Prefs = { showReference: !prefs.showReference };
    setPrefs(next);
    store.set(PREFS_KEY, next);
    announce(next.showReference ? '已开启参考底纹' : '已关闭参考底纹');
  }

  function moveCursorOrPiece(dx: number, dy: number): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const levelNow = getLevel(current.levelId);
    const selectedId = current.selected;
    if (!selectedId) {
      sound.play('tick');
      return;
    }
    const anchor = current.placed[selectedId];
    if (anchor) {
      const orient = current.orient[selectedId] ?? DEFAULT_ORIENTATION;
      const target: Placement = {
        x: anchor.x + dx,
        y: anchor.y + dy,
        rot: orient.rot,
        flip: orient.flip,
      };
      const stamp = Date.now();
      setNow(stamp);
      const outcome = tryPlace(current, selectedId, target, stamp);
      const ok = handleOutcome(outcome, 'move');
      if (ok && outcome.kind === 'ok' && !outcome.solvedNow) {
        announce(`${pieceName(levelNow, selectedId)}已移动`);
      }
      return;
    }
    const base = cursorRef.current ?? defaultCursor(levelNow);
    const nextCursor: Cell = {
      x: clamp(base.x + dx, 0, levelNow.width - 1),
      y: clamp(base.y + dy, 0, levelNow.height - 1),
    };
    if (nextCursor.x === base.x && nextCursor.y === base.y) {
      sound.play('tick');
      return;
    }
    updateCursor(nextCursor);
    sound.play('tick');
  }

  function placeSelectedAtCursor(): void {
    if (isBlocked()) return;
    const current = stateRef.current;
    const selectedId = current.selected;
    if (!selectedId) return;
    const levelNow = getLevel(current.levelId);
    const spec = findPiece(levelNow, selectedId);
    if (!spec) return;
    const orient = current.orient[selectedId] ?? DEFAULT_ORIENTATION;
    const cell = cursorRef.current ?? defaultCursor(levelNow);
    attemptPlace(selectedId, placementAtCell(spec.shape, orient, cell));
  }

  /* ---------- 平台暂停 / 恢复：冻结计时与输入 ---------- */

  useEffect(() => {
    const apply = (nextPaused: boolean) => {
      setPaused(nextPaused);
      pausedRef.current = nextPaused;
      const stamp = Date.now();
      setNow(stamp);
      dragRef.current = null;
      setDrag(null);
      const current = stateRef.current;
      const next = nextPaused ? pauseClock(current, stamp, true) : resumeClock(current, stamp);
      stateRef.current = next;
      setState(next);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller]);

  /* ---------- 计时显示 ---------- */

  const clockRunning =
    state.started && !state.paused && !state.solved && state.lastResumeAt !== null && !paused;
  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  /* ---------- 尺寸测量 ---------- */

  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;
    const measure = () => {
      const rootRect = root.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const next = {
        rootWidth: Math.round(rootRect.width),
        rootHeight: Math.round(rootRect.height),
        stageWidth: Math.round(stageRect.width),
        stageHeight: Math.round(stageRect.height),
      };
      setView((previous) =>
        previous.rootWidth === next.rootWidth &&
        previous.rootHeight === next.rootHeight &&
        previous.stageWidth === next.stageWidth &&
        previous.stageHeight === next.stageHeight
          ? previous
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  /* ---------- 持久化：残局随操作保存，离开/刷新时兜底写入 ---------- */

  useEffect(() => {
    if (!state.started && Object.keys(state.placed).length === 0) {
      if (stateRef.current === state) store.remove(SESSION_KEY);
      return;
    }
    if (state.solved) {
      store.remove(SESSION_KEY);
      return;
    }
    const saved = serializeSession(state, Date.now());
    if (saved) store.set(SESSION_KEY, saved);
  }, [state]);

  useEffect(() => {
    const flush = () => {
      const current = stateRef.current;
      if (!current || current.solved || !current.started) return;
      const saved = serializeSession(current, Date.now());
      if (saved) store.set(SESSION_KEY, saved);
    };
    const onVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
      clearTimer(toastTimerRef);
      clearTimer(flashTimerRef);
      clearTimer(hintTimerRef);
      clearTimer(recordTimerRef);
    };
  }, []);

  /* ---------- 指针：棋盘（点格放置 / 按住已放置方块拖动或拿起） ---------- */

  function onBoardPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (isBlocked() || dragRef.current || levelsOpen || win) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const current = stateRef.current;
    const levelNow = getLevel(current.levelId);
    const metrics = readBoardMetrics(boardRef.current, levelNow);
    if (!metrics) return;
    const { rect, cell } = metrics;
    const rawFx = (event.clientX - rect.left) / cell;
    const rawFy = (event.clientY - rect.top) / cell;
    const cx = Math.floor(rawFx);
    const cy = Math.floor(rawFy);
    if (cx < 0 || cy < 0 || cx >= levelNow.width || cy >= levelNow.height) return;
    const cellPos: Cell = { x: cx, y: cy };
    updateCursor(cellPos);
    const occupant = getOccupancy(current)[`${cx},${cy}`];
    if (occupant) {
      if (current.selected !== occupant) {
        const next = selectPiece(current, occupant);
        if (next !== current) commitState(next);
      }
      event.currentTarget.focus({ preventScroll: true });
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 某些环境不支持指针捕获：后续事件仍会冒泡到棋盘
      }
      const orient = current.orient[occupant] ?? DEFAULT_ORIENTATION;
      const anchor = current.placed[occupant];
      if (!anchor) return;
      const runtime: DragRuntime = {
        pointerId: event.pointerId,
        pieceId: occupant,
        fromBoard: true,
        origin: { ...orient, ...anchor },
        grabOffsetX: rawFx - anchor.x,
        grabOffsetY: rawFy - anchor.y,
        pointerType: event.pointerType,
        startClientX: event.clientX,
        startClientY: event.clientY,
        moved: false,
        ghostLeft: 0,
        ghostTop: 0,
        ghostW: 0,
        ghostH: 0,
        snapped: null,
        evaluation: null,
        captureEl: event.currentTarget,
      };
      dragRef.current = runtime;
      sound.play('select');
      return;
    }
    const selectedId = current.selected;
    if (selectedId && !current.placed[selectedId]) {
      const spec = findPiece(levelNow, selectedId);
      if (!spec) return;
      const orient = current.orient[selectedId] ?? DEFAULT_ORIENTATION;
      attemptPlace(selectedId, placementAtCell(spec.shape, orient, cellPos));
      return;
    }
    if (!selectedId) {
      sound.play('tick');
      showToast('先从托盘选一块方块，再点这里放置', 'info');
    }
  }

  function onBoardPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const runtime = dragRef.current;
    if (runtime && runtime.pointerId === event.pointerId) {
      if (isBlocked()) return;
      const current = stateRef.current;
      const levelNow = getLevel(current.levelId);
      const metrics = readBoardMetrics(boardRef.current, levelNow);
      if (!metrics) return;
      const next = computeDragUpdate(
        runtime,
        event.clientX,
        event.clientY,
        current,
        levelNow,
        metrics,
      );
      dragRef.current = next;
      setDrag(next);
      return;
    }
    if (event.pointerType !== 'mouse') return;
    if (isBlocked() || levelsOpen || win) return;
    const current = stateRef.current;
    const levelNow = getLevel(current.levelId);
    const metrics = readBoardMetrics(boardRef.current, levelNow);
    if (!metrics) return;
    const fx = (event.clientX - metrics.rect.left) / metrics.cell;
    const fy = (event.clientY - metrics.rect.top) / metrics.cell;
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    if (cx < 0 || cy < 0 || cx >= levelNow.width || cy >= levelNow.height) return;
    const previous = cursorRef.current;
    if (!previous || previous.x !== cx || previous.y !== cy) updateCursor({ x: cx, y: cy });
  }

  function finishDrag(runtime: DragRuntime, clientX: number, clientY: number): void {
    setDrag(null);
    if (isBlocked()) return;
    const current = stateRef.current;
    const levelNow = getLevel(current.levelId);
    const metrics = readBoardMetrics(boardRef.current, levelNow);
    if (!metrics) return;
    const next = computeDragUpdate(runtime, clientX, clientY, current, levelNow, metrics);
    if (!next.moved) {
      if (next.fromBoard) pickUpPiece(next.pieceId);
      return;
    }
    if (!next.snapped || !next.evaluation) {
      sound.play('tick');
      return;
    }
    const stamp = Date.now();
    setNow(stamp);
    const outcome = tryPlace(current, next.pieceId, next.snapped, stamp);
    if (outcome.kind === 'ok') {
      commitState(outcome.state);
      if (outcome.solvedNow) {
        finishLevel(outcome.state);
      } else {
        sound.play(next.fromBoard ? 'move' : 'match');
        announce(`${pieceName(levelNow, next.pieceId)}已放置`);
      }
      return;
    }
    if (outcome.kind === 'rejected') {
      handleOutcome(outcome, next.fromBoard ? 'move' : 'match');
      return;
    }
    if (outcome.reason === 'unchanged') sound.play('tick');
  }

  function onBoardPointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseCapture(runtime);
    finishDrag(runtime, event.clientX, event.clientY);
  }

  function releaseCapture(runtime: DragRuntime): void {
    const el = runtime.captureEl;
    runtime.captureEl = null;
    if (!el) return;
    try {
      if (el.hasPointerCapture(runtime.pointerId)) el.releasePointerCapture(runtime.pointerId);
    } catch {
      // 忽略释放失败
    }
  }

  function cancelDrag(pointerId?: number): void {
    const runtime = dragRef.current;
    if (!runtime) return;
    if (pointerId !== undefined && runtime.pointerId !== pointerId) return;
    dragRef.current = null;
    releaseCapture(runtime);
    setDrag(null);
  }

  /* ---------- 指针：托盘方块（事件委托到托盘容器：点选 / 拖到棋盘 / 收回） ---------- */

  function chipFromEvent(
    target: EventTarget | null,
  ): { chip: HTMLButtonElement; pieceId: string } | null {
    if (!(target instanceof Element)) return null;
    const chip = target.closest('button.bf-chip');
    if (!(chip instanceof HTMLButtonElement)) return null;
    const pieceId = chip.dataset.piece ?? '';
    if (!pieceId) return null;
    const levelNow = getLevel(stateRef.current.levelId);
    if (!findPiece(levelNow, pieceId)) return null;
    return { chip, pieceId };
  }

  function onTrayPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (isBlocked() || dragRef.current || levelsOpen || win) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const hit = chipFromEvent(event.target);
    if (!hit) return;
    const { chip, pieceId } = hit;
    const current = stateRef.current;
    if (current.placed[pieceId]) return; // 已放置的方块由 click 负责收回托盘
    suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
    choosePiece(pieceId, current.selected === pieceId ? null : 'select');
    try {
      chip.setPointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
    const runtime: DragRuntime = {
      pointerId: event.pointerId,
      pieceId,
      fromBoard: false,
      origin: null,
      grabOffsetX: 0,
      grabOffsetY: 0,
      pointerType: event.pointerType,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
      ghostLeft: 0,
      ghostTop: 0,
      ghostW: 0,
      ghostH: 0,
      snapped: null,
      evaluation: null,
      captureEl: chip,
    };
    dragRef.current = runtime;
  }

  function onTrayPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.fromBoard || runtime.pointerId !== event.pointerId) return;
    if (isBlocked()) return;
    const current = stateRef.current;
    const levelNow = getLevel(current.levelId);
    const metrics = readBoardMetrics(boardRef.current, levelNow);
    if (!metrics) return;
    const next = computeDragUpdate(
      runtime,
      event.clientX,
      event.clientY,
      current,
      levelNow,
      metrics,
    );
    dragRef.current = next;
    setDrag(next);
  }

  function onTrayPointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.fromBoard || runtime.pointerId !== event.pointerId) return;
    dragRef.current = null;
    releaseCapture(runtime);
    if (!runtime.moved) {
      setDrag(null);
      return;
    }
    suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
    finishDrag(runtime, event.clientX, event.clientY);
  }

  function onTrayClick(event: ReactMouseEvent<HTMLDivElement>): void {
    if (isBlocked() || levelsOpen || win) return;
    if (Date.now() < suppressClickUntilRef.current) return;
    const hit = chipFromEvent(event.target);
    if (!hit) return;
    // 鼠标 / 触屏点击后不把焦点留在按钮上，避免随后的空格 / 回车再次触发按钮而不是放置方块
    if (event.detail > 0) hit.chip.blur();
    const current = stateRef.current;
    if (current.placed[hit.pieceId]) {
      pickUpPiece(hit.pieceId);
      return;
    }
    choosePiece(hit.pieceId);
  }

  /** 鼠标 / 触屏触发按钮后让按钮失焦，键盘的 Tab 聚焦（detail === 0）不受影响。 */
  function blurOnPointer(event: ReactMouseEvent<HTMLButtonElement>): void {
    if (event.detail > 0) event.currentTarget.blur();
  }

  /* ---------- 键盘操作 ---------- */

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (levelsOpen || win) return;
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
      if (pausedRef.current || stateRef.current.paused) return;
      const current = stateRef.current;
      if (current.solved) return;
      const key = event.key;
      const lower = key.toLowerCase();
      const onControl = Boolean(
        target &&
        target.closest('button, a, input, select, textarea, [role="button"], [role="switch"]'),
      );

      if (key === ' ' || key === 'Enter') {
        if (onControl) return; // 让获得焦点的按钮自己响应
        event.preventDefault();
        if (!current.selected) return;
        if (current.placed[current.selected]) pickUpPiece(current.selected);
        else placeSelectedAtCursor();
        return;
      }
      if (key === 'Tab') {
        if (onControl) return;
        event.preventDefault();
        const next = cycleSelection(current, event.shiftKey ? -1 : 1);
        if (next !== current) {
          commitState(next);
          ensureCursor();
          sound.play('tick');
          if (next.selected) {
            announce(`已选中${pieceName(getLevel(next.levelId), next.selected)}`);
          }
        }
        return;
      }
      if (key === 'Escape') {
        if (dragRef.current) {
          cancelDrag();
          return;
        }
        if (current.selected) {
          const next = selectPiece(current, null);
          if (next !== current) commitState(next);
          updateCursor(null);
          sound.play('tick');
          announce('已取消选中');
        }
        return;
      }
      if (lower === 'arrowleft' || lower === 'a') {
        event.preventDefault();
        moveCursorOrPiece(-1, 0);
        return;
      }
      if (lower === 'arrowright' || lower === 'd') {
        event.preventDefault();
        moveCursorOrPiece(1, 0);
        return;
      }
      if (lower === 'arrowup' || lower === 'w') {
        event.preventDefault();
        moveCursorOrPiece(0, -1);
        return;
      }
      if (lower === 'arrowdown' || lower === 's') {
        event.preventDefault();
        moveCursorOrPiece(0, 1);
        return;
      }
      if (lower === 'r') {
        event.preventDefault();
        doRotate(current.selected, event.shiftKey ? -1 : 1);
        return;
      }
      if (lower === 'e') {
        event.preventDefault();
        doRotate(current.selected, 1);
        return;
      }
      if (lower === 'q') {
        event.preventDefault();
        doRotate(current.selected, -1);
        return;
      }
      if (lower === 'f') {
        event.preventDefault();
        doFlip(current.selected);
        return;
      }
      if (lower === 'h') {
        event.preventDefault();
        doHint();
        return;
      }
      if (lower === 'u') {
        event.preventDefault();
        doUndo();
        return;
      }
      if (lower === 'c') {
        event.preventDefault();
        doClear();
        return;
      }
      if (key === 'Backspace' || key === 'Delete') {
        event.preventDefault();
        if (current.selected && current.placed[current.selected]) {
          pickUpPiece(current.selected);
        }
        return;
      }
      if (key >= '1' && key <= '9') {
        const levelNow = getLevel(current.levelId);
        const piece = levelNow.pieces[Number(key) - 1];
        if (piece) {
          event.preventDefault();
          choosePiece(piece.id);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  /* ---------- 对话框 / 结算的焦点与 Esc ---------- */

  useEffect(() => {
    if (!levelsOpen) return;
    dialogCloseRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setLevelsOpen(false);
        sound.play('click');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [levelsOpen]);

  useEffect(() => {
    if (win) winCardRef.current?.focus({ preventScroll: true });
  }, [win]);

  /* ---------- 渲染数据 ---------- */

  const level = getLevel(state.levelId);
  const index = levelIndex(state.levelId);
  const elapsed = getElapsedMs(state, now);
  const boardEval = evaluateBoard(state);
  const levels = getLevels();
  const winLevel = win ? getLevel(win.levelId) : null;
  const nextLevelCandidate = win ? (levels[levelIndex(win.levelId) + 1] ?? null) : null;
  const nextAvailable =
    nextLevelCandidate && isLevelUnlocked(progress, nextLevelCandidate.id)
      ? nextLevelCandidate
      : null;

  const wide =
    view.rootWidth >= 560 && view.rootWidth > view.rootHeight * 1.35 && view.rootHeight > 0;
  const cell = computeCellSize(view.stageWidth, view.stageHeight, level);
  const boardWidth = cell * level.width;
  const boardHeight = cell * level.height;
  const trayCols = level.pieces.length <= 4 ? level.pieces.length : wide ? 5 : 4;
  const rootStyle: CssVars = {
    '--bf-cols': trayCols,
    '--bf-cell': `${cell}px`,
  };

  const selectedId = state.selected;
  const selectedSpec = selectedId ? findPiece(level, selectedId) : undefined;
  const selectedUnplaced = Boolean(selectedId && selectedSpec && !state.placed[selectedId]);
  const dragging = drag !== null && drag.moved;

  let preview: {
    pieceId: string;
    cells: Cell[];
    evaluation: PlacementEvaluation | null;
    tone: number;
  } | null = null;
  if (dragging && drag.snapped) {
    const evaluation = drag.evaluation ?? evaluatePlacement(state, drag.pieceId, drag.snapped);
    preview = {
      pieceId: drag.pieceId,
      cells: evaluation?.cells ?? [],
      evaluation,
      tone: pieceTone(level, drag.pieceId),
    };
  } else if (!drag && selectedUnplaced && selectedId && selectedSpec && cursor) {
    const orient = state.orient[selectedId] ?? DEFAULT_ORIENTATION;
    const placement = placementAtCell(selectedSpec.shape, orient, cursor);
    const evaluation = evaluatePlacement(state, selectedId, placement);
    preview = {
      pieceId: selectedId,
      cells: evaluation?.cells ?? placementCells(selectedSpec.shape, placement),
      evaluation,
      tone: pieceTone(level, selectedId),
    };
  }

  const previewCells = preview?.cells ?? [];
  const previewConflict = new Set<string>();
  const previewInvalidCells = new Set<string>();
  if (preview?.evaluation) {
    for (const c of preview.evaluation.overlapCells) previewConflict.add(`${c.x},${c.y}`);
    for (const c of preview.evaluation.obstacleCells) previewConflict.add(`${c.x},${c.y}`);
    for (const c of preview.evaluation.outOfBoundsCells) previewInvalidCells.add(`${c.x},${c.y}`);
  }
  const previewValid = preview?.evaluation?.valid === true;

  const flashPieceIds = new Set(flash?.pieceIds ?? []);

  const placedBlocks: {
    pieceId: string;
    tone: number;
    x: number;
    y: number;
    key: string;
    orientKey: string;
  }[] = [];
  for (const piece of level.pieces) {
    const anchor = state.placed[piece.id];
    if (!anchor) continue;
    const orient = state.orient[piece.id] ?? DEFAULT_ORIENTATION;
    const orientKey = `${orient.rot}:${orient.flip ? 1 : 0}`;
    const tone = pieceTone(level, piece.id);
    for (const c of placementCells(piece.shape, { ...orient, ...anchor })) {
      placedBlocks.push({
        pieceId: piece.id,
        tone,
        x: c.x,
        y: c.y,
        key: `${piece.id}:${c.x}:${c.y}:${orientKey}`,
        orientKey,
      });
    }
  }

  const dragSpec = drag ? findPiece(level, drag.pieceId) : undefined;
  const dragOrient: Orientation = drag
    ? (state.orient[drag.pieceId] ?? DEFAULT_ORIENTATION)
    : DEFAULT_ORIENTATION;
  const dragShape = dragSpec?.shape ?? 'mono';

  return (
    <div
      ref={rootRef}
      className={`bf-root${wide ? ' is-wide' : ''}`}
      style={rootStyle}
      data-testid="block-fit-root"
    >
      <header className="bf-top">
        <button
          type="button"
          className="bf-level-btn"
          onClick={openLevels}
          aria-haspopup="dialog"
          aria-expanded={levelsOpen}
          data-testid="bf-level-button"
        >
          <span className="bf-level-badge">第 {index + 1} 关</span>
          <span className="bf-level-current">{level.name}</span>
          <svg className="bf-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <div className="bf-stats" aria-label="本局状态">
          <div className="bf-stat">
            <span className="bf-stat-label">用时</span>
            <strong className="bf-stat-value" data-testid="bf-time">
              {formatDuration(elapsed)}
            </strong>
          </div>
          <div className="bf-stat">
            <span className="bf-stat-label">步数</span>
            <strong className="bf-stat-value" data-testid="bf-moves">
              {state.moves}
            </strong>
          </div>
          <div className="bf-stat">
            <span className="bf-stat-label">方块</span>
            <strong className="bf-stat-value bf-stat-value--accent" data-testid="bf-progress">
              {boardEval.placedCount}/{boardEval.pieceCount}
            </strong>
          </div>
        </div>
      </header>

      <div className="bf-stage" ref={stageRef}>
        <div className="bf-board-frame">
          <div
            ref={boardRef}
            className="bf-board"
            style={{ width: boardWidth, height: boardHeight }}
            role="application"
            tabIndex={0}
            aria-label={`方块拼图棋盘：第 ${index + 1} 关 ${level.name}，${level.width} 乘 ${level.height}。${level.hint}从托盘选择方块，方向键移动落点，回车放置，R 旋转，F 翻转。`}
            data-testid="bf-board"
            onPointerDown={onBoardPointerDown}
            onPointerMove={onBoardPointerMove}
            onPointerUp={onBoardPointerUp}
            onPointerCancel={(event) => cancelDrag(event.pointerId)}
            onLostPointerCapture={(event) => cancelDrag(event.pointerId)}
          >
            {Array.from({ length: level.height }, (_, y) =>
              Array.from({ length: level.width }, (__, x) => {
                const target = level.rows[y]?.[x] === 'o';
                return (
                  <div
                    key={`slot-${x},${y}`}
                    className={`bf-slot ${target ? 'is-target' : 'is-obstacle'}`}
                    style={{ left: x * cell, top: y * cell, width: cell, height: cell }}
                    data-testid={`bf-cell-${x}-${y}`}
                    data-cell={`${x},${y}`}
                    data-kind={target ? 'target' : 'obstacle'}
                  />
                );
              }),
            )}

            {prefs.showReference &&
              level.pieces.map((piece) => {
                const refPlacement = level.reference[piece.id];
                if (!refPlacement) return null;
                const tone = pieceTone(level, piece.id);
                return placementCells(piece.shape, refPlacement).map((c) => (
                  <div
                    key={`ref-${piece.id}-${c.x}-${c.y}`}
                    className={`bf-ref bf-tone-${tone}`}
                    style={{
                      left: c.x * cell,
                      top: c.y * cell,
                      width: cell,
                      height: cell,
                      ...toneStyle(tone),
                    }}
                    aria-hidden="true"
                  />
                ));
              })}

            {placedBlocks.map((block) => {
              const isDragging = Boolean(
                drag && drag.fromBoard && drag.moved && drag.pieceId === block.pieceId,
              );
              const isFlashing = flashPieceIds.has(block.pieceId);
              const isHinted = hintGlow !== null && hintGlow.pieceId === block.pieceId;
              return (
                <div
                  key={block.key}
                  className={`bf-block bf-tone-${block.tone}${
                    isDragging ? ' is-dragging' : ''
                  }${isFlashing ? ' is-flash' : ''}${isHinted ? ' is-hinted' : ''}`}
                  style={{
                    left: block.x * cell,
                    top: block.y * cell,
                    width: cell,
                    height: cell,
                    ...toneStyle(block.tone),
                  }}
                  data-piece={block.pieceId}
                  data-cell={`${block.x},${block.y}`}
                  aria-hidden="true"
                >
                  <span className="bf-block-face" />
                </div>
              );
            })}

            {preview &&
              previewCells.map((c, cellIndex) => {
                const key = `${c.x},${c.y}`;
                const conflict = previewConflict.has(key);
                const blockedCell = previewInvalidCells.has(key);
                return (
                  <div
                    key={`ghost-${cellIndex}-${key}`}
                    className={`bf-ghost${previewValid ? ' is-ok' : ' is-bad'}${
                      conflict ? ' is-conflict' : ''
                    }${blockedCell ? ' is-oob' : ''}`}
                    style={{
                      left: c.x * cell,
                      top: c.y * cell,
                      width: cell,
                      height: cell,
                      ...toneStyle(preview.tone),
                    }}
                    data-testid={`bf-ghost-${key}`}
                    data-valid={previewValid ? 'true' : 'false'}
                    aria-hidden="true"
                  >
                    <span className="bf-ghost-face" />
                  </div>
                );
              })}

            {cursor && selectedId && !dragging && (
              <div
                className="bf-cursor"
                style={{
                  left: cursor.x * cell,
                  top: cursor.y * cell,
                  width: cell,
                  height: cell,
                }}
                aria-hidden="true"
                data-testid="bf-cursor"
              />
            )}

            {flash &&
              flash.cells
                .filter((c) => c.x >= 0 && c.y >= 0 && c.x < level.width && c.y < level.height)
                .map((c, cellIndex) => (
                  <div
                    key={`flash-${flash.id}-${cellIndex}`}
                    className="bf-flash"
                    style={{
                      left: c.x * cell,
                      top: c.y * cell,
                      width: cell,
                      height: cell,
                    }}
                    aria-hidden="true"
                  >
                    <span className="bf-flash-mark" />
                  </div>
                ))}
          </div>
        </div>

        {toast && (
          <div
            key={toast.id}
            className={`bf-toast bf-toast--${toast.tone}`}
            data-testid="bf-toast"
            data-tone={toast.tone}
            role="status"
          >
            {toast.text}
          </div>
        )}
        <span className="bf-sr-only" role="status" aria-live="polite" data-testid="bf-live">
          {liveMessage}
        </span>
      </div>

      <footer className="bf-dock">
        <div
          className="bf-tray"
          role="group"
          aria-label="方块托盘（数字键 1–9 快速选块）"
          onPointerDown={onTrayPointerDown}
          onPointerMove={onTrayPointerMove}
          onPointerUp={onTrayPointerUp}
          onPointerCancel={(event) => cancelDrag(event.pointerId)}
          onLostPointerCapture={(event) => cancelDrag(event.pointerId)}
          onClick={onTrayClick}
        >
          {level.pieces.map((piece, pieceIndexValue) => {
            const placed = Boolean(state.placed[piece.id]);
            const orient = state.orient[piece.id] ?? DEFAULT_ORIENTATION;
            const oc = orientationCells(piece.shape, orient.rot, orient.flip);
            const tone = pieceTone(level, piece.id);
            const isSelected = state.selected === piece.id;
            const shapeName = SHAPES[piece.shape].name;
            return (
              <button
                key={piece.id}
                type="button"
                className={`bf-chip bf-tone-${tone}${isSelected ? ' is-selected' : ''}${
                  placed ? ' is-placed' : ''
                }`}
                style={toneStyle(tone)}
                aria-pressed={isSelected && !placed}
                aria-label={`${pieceIndexValue + 1}. ${shapeName}${
                  placed ? '，已放置，点击收回托盘' : ''
                }`}
                title={`${shapeName}${placed ? '（已放置）' : ''}`}
                data-testid={`bf-chip-${pieceIndexValue + 1}`}
                data-piece={piece.id}
                data-placed={placed ? 'true' : 'false'}
              >
                <span className="bf-chip-num" aria-hidden="true">
                  {pieceIndexValue + 1}
                </span>
                <svg
                  className="bf-chip-shape"
                  viewBox={`0 0 ${oc.width} ${oc.height}`}
                  preserveAspectRatio="xMidYMid meet"
                  aria-hidden="true"
                >
                  {oc.cells.map((c) => (
                    <rect
                      key={`${c.x},${c.y}`}
                      x={c.x + 0.06}
                      y={c.y + 0.06}
                      width={0.88}
                      height={0.88}
                      rx={0.2}
                      className="bf-chip-rect"
                    />
                  ))}
                </svg>
                <span className="bf-chip-name">{shapeName}</span>
                {placed && (
                  <span className="bf-chip-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="bf-actions" role="group" aria-label="方块操作">
          <button
            type="button"
            className="bf-btn"
            onClick={(event) => {
              blurOnPointer(event);
              doRotate(state.selected, 1);
            }}
            title="顺时针旋转 90°（R / E；Q 或 Shift+R 逆时针）"
            data-testid="bf-rotate"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 10a8 8 0 1 0-2.34 6.34" />
              <path d="M20 4v6h-6" />
            </svg>
            <span>旋转</span>
          </button>
          <button
            type="button"
            className="bf-btn"
            onClick={(event) => {
              blurOnPointer(event);
              doFlip(state.selected);
            }}
            title="翻转方块（F）"
            data-testid="bf-flip"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 8h11l-3-3M20 16H9l3 3" />
            </svg>
            <span>翻转</span>
          </button>
          <button
            type="button"
            className="bf-btn bf-btn--hint"
            onClick={(event) => {
              blurOnPointer(event);
              doHint();
            }}
            title="提示：自动放好一块参考位置（H）"
            data-testid="bf-hint"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.3 1 2.5h6c0-1.2.3-1.8 1-2.5A6 6 0 0 0 12 3z" />
            </svg>
            <span>提示</span>
          </button>
          <button
            type="button"
            className="bf-btn"
            onClick={(event) => {
              blurOnPointer(event);
              doUndo();
            }}
            title="撤销上一步（U）"
            data-testid="bf-undo"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 14L4 9l5-5" />
              <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
            <span>撤销</span>
          </button>
          <button
            type="button"
            className="bf-btn"
            onClick={(event) => {
              blurOnPointer(event);
              doClear();
            }}
            title="把已放置的方块全部收回托盘（C）"
            data-testid="bf-clear"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
            </svg>
            <span>清空</span>
          </button>
          <button
            type="button"
            className="bf-btn"
            onClick={(event) => {
              blurOnPointer(event);
              doReset();
            }}
            title="重置本关（清空棋盘并重新计时）"
            data-testid="bf-reset"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12a8 8 0 1 0 2.34-5.66" />
              <path d="M4 4v6h6" />
            </svg>
            <span>重置</span>
          </button>
        </div>
      </footer>

      {drag && drag.moved && drag.ghostW > 0 && (
        <div
          className="bf-drag-ghost"
          data-testid="bf-drag-ghost"
          data-piece={drag.pieceId}
          style={{
            left: drag.ghostLeft,
            top: drag.ghostTop,
            width: drag.ghostW,
            height: drag.ghostH,
            ...toneStyle(pieceTone(level, drag.pieceId)),
          }}
          aria-hidden="true"
        >
          {placementCells(dragShape, {
            x: 0,
            y: 0,
            rot: dragOrient.rot,
            flip: dragOrient.flip,
          }).map((c) => (
            <span
              key={`${c.x},${c.y}`}
              className={`bf-drag-cell bf-tone-${pieceTone(level, drag.pieceId)}`}
              style={{ left: c.x * cell, top: c.y * cell, width: cell, height: cell }}
            >
              <i className="bf-block-face" />
            </span>
          ))}
        </div>
      )}

      {win && winLevel && (
        <div
          className="bf-win-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bf-win-title"
          data-testid="bf-win-overlay"
        >
          {!reducedMotion && (
            <div className="bf-confetti" aria-hidden="true">
              {CONFETTI_PIECES.map((piece, pieceIndexValue) => (
                <span
                  key={pieceIndexValue}
                  className={piece.round ? 'is-round' : undefined}
                  style={{
                    left: `${piece.left}%`,
                    backgroundColor: piece.color,
                    animationDelay: `${piece.delay}s`,
                    animationDuration: `${piece.duration}s`,
                    transform: `rotate(${piece.rotate}deg)`,
                  }}
                />
              ))}
            </div>
          )}
          <div className="bf-win-card" ref={winCardRef} tabIndex={-1} data-testid="bf-win-card">
            <span className="bf-win-kicker">
              第 {levelIndex(win.levelId) + 1} 关 · {winLevel.name}
            </span>
            <h2 className="bf-win-title" id="bf-win-title">
              拼成啦！
            </h2>
            <p className="bf-win-sub">{winLevel.hint}</p>
            <div className="bf-win-stats">
              <div className="bf-win-stat">
                <span>用时</span>
                <strong>{formatDuration(win.timeMs)}</strong>
                {win.newBestTime && <em>新纪录</em>}
              </div>
              <div className="bf-win-stat">
                <span>步数</span>
                <strong>{win.moves}</strong>
                {win.newBestMoves && <em>新纪录</em>}
              </div>
              <div className="bf-win-stat">
                <span>提示</span>
                <strong>{win.hintsUsed}</strong>
              </div>
            </div>
            {nextAvailable && (
              <p className="bf-win-unlock">
                下一关：<strong>{nextAvailable.name}</strong>
              </p>
            )}
            <div className="bf-win-actions">
              {nextAvailable && (
                <button
                  type="button"
                  className="bf-btn bf-btn--primary"
                  onClick={goNextLevel}
                  data-testid="bf-next-level"
                >
                  下一关
                </button>
              )}
              <button
                type="button"
                className="bf-btn"
                onClick={doReset}
                data-testid="bf-play-again"
              >
                再玩一次
              </button>
              <button
                type="button"
                className="bf-btn bf-btn--ghost"
                onClick={openLevels}
                data-testid="bf-win-levels"
              >
                选择关卡
              </button>
            </div>
          </div>
        </div>
      )}

      {levelsOpen && (
        <div className="bf-modal">
          <button
            type="button"
            className="bf-modal-backdrop"
            aria-label="关闭关卡列表"
            tabIndex={-1}
            onClick={closeLevels}
          />
          <div
            className="bf-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bf-levels-title"
            data-testid="bf-levels-dialog"
          >
            <header className="bf-dialog-head">
              <div>
                <span className="bf-kicker">{levels.length} 个原创关卡</span>
                <h2 className="bf-dialog-title" id="bf-levels-title">
                  选择关卡
                </h2>
              </div>
              <button
                type="button"
                className="bf-icon-btn"
                aria-label="关闭关卡列表"
                onClick={closeLevels}
                ref={dialogCloseRef}
                data-testid="bf-levels-close"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>
            <div className="bf-level-grid">
              {levels.map((item, itemIndex) => {
                const unlocked = isLevelUnlocked(progress, item.id);
                const isCurrent = item.id === state.levelId;
                const record = progress.completed[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`bf-level-card${isCurrent ? ' is-current' : ''}${
                      unlocked ? '' : ' is-locked'
                    }${record ? ' is-done' : ''}`}
                    disabled={!unlocked}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => startLevel(item.id)}
                    data-testid={`bf-level-${item.id}`}
                  >
                    <span className="bf-level-thumb">
                      <LevelThumb level={item} />
                      <span className="bf-level-num">{String(itemIndex + 1).padStart(2, '0')}</span>
                    </span>
                    <span className="bf-level-info">
                      <span className="bf-level-name-row">
                        <strong>{item.name}</strong>
                        {isCurrent && <em className="bf-tag bf-tag--current">当前</em>}
                        {record && (
                          <em className="bf-tag bf-tag--done" aria-label="已完成">
                            ✓ 已拼成
                          </em>
                        )}
                      </span>
                      <span className="bf-level-hint">
                        {unlocked ? item.hint : '完成上一关后解锁'}
                      </span>
                      <span className="bf-level-meta">
                        {!unlocked ? (
                          <span className="bf-level-locked">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <rect x="5" y="11" width="14" height="9" rx="2" />
                              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                            </svg>
                            未解锁
                          </span>
                        ) : record ? (
                          <span className="bf-level-best">
                            最佳 {formatDuration(record.bestTimeMs)} · {record.bestMoves} 步
                          </span>
                        ) : (
                          <span
                            className="bf-level-diff"
                            aria-label={`难度 ${item.difficulty} / 3`}
                          >
                            <b>{'●'.repeat(item.difficulty)}</b>
                            {'●'.repeat(3 - item.difficulty)}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <footer className="bf-dialog-foot">
              <button
                type="button"
                role="switch"
                aria-checked={prefs.showReference}
                className={`bf-switch${prefs.showReference ? ' is-on' : ''}`}
                onClick={toggleShowReference}
                data-testid="bf-solution-switch"
              >
                <span className="bf-switch-track" aria-hidden="true">
                  <span className="bf-switch-thumb" />
                </span>
                <span className="bf-switch-text">
                  <strong>显示参考底纹</strong>
                  <small>在目标格上淡淡标出参考拼法，方便对照（提示仍照常计数）</small>
                </span>
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
