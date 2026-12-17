import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  PIECE_IDS,
  PIECE_KINDS,
  PIECE_NAMES,
  applyHint,
  canonicalPlacement,
  commitPlacementAt,
  createFreshState,
  cycleSelection,
  distanceToPolygonBoundary,
  evaluateBoard,
  evaluatePlacement,
  flipPiece,
  formatDuration,
  getElapsedMs,
  getLevel,
  getLevels,
  getTarget,
  isLevelId,
  isLevelUnlocked,
  levelIndex,
  movePieceBy,
  pauseClock,
  piecePolygon,
  placementsEqual,
  polygonContainsPoint,
  recordSolve,
  restoreSession,
  resumeClock,
  rotatePiece,
  sanitizePrefs,
  sanitizeProgress,
  selectPiece,
  serializeSession,
  type ActionOutcome,
  type GameState,
  type PieceId,
  type Placement,
  type Point,
  type Prefs,
  type Progress,
} from './engine';
import {
  PIECE_SKINS,
  chipPolygonPoints,
  computeLayout,
  drawScene,
  layoutToLattice,
  thumbnailPolygons,
  type DragVisual,
  type HintVisual,
} from './render';
import type { PauseController } from './TangramGame';

const store = storage.game('tangram');
const SESSION_KEY = 'session';
const PROGRESS_KEY = 'progress';
const PREFS_KEY = 'prefs';

const DRAG_THRESHOLD_PX = 6;
const DOUBLE_TAP_MS = 320;
const HINT_MS = 2800;
const FLASH_MS = 520;
const TOAST_MS = 2400;
const HIT_SLOP = 0.58;

type ToastTone = 'info' | 'good' | 'warn' | 'error';
type CueId = 'move' | 'flip' | 'match' | 'score' | 'click';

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

interface DragRuntime extends DragVisual {
  pointerId: number;
  startLatticeX: number;
  startLatticeY: number;
  startClientX: number;
  startClientY: number;
  origin: Placement;
}

interface ChipStyle extends CSSProperties {
  '--chip': string;
  '--chip-deep': string;
  '--chip-edge': string;
}

const CONFETTI_COLORS = [
  '#ff7d75',
  '#ffab52',
  '#ffe066',
  '#8ee69c',
  '#57b0f7',
  '#b59bfd',
  '#f988ae',
];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 41 + 7) % 100,
  delay: ((index * 7) % 9) * 0.08,
  duration: 1.6 + ((index * 5) % 5) * 0.22,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
  rotate: (index * 47) % 360,
  round: index % 3 === 0,
}));

const CHIP_SHORTCUTS: Readonly<Record<PieceId, string>> = {
  L1: '大三角',
  L2: '大三角',
  M: '中三角',
  S1: '小三角',
  S2: '小三角',
  SQ: '正方形',
  P: '平行四边形',
};

function clearTimer(ref: RefObject<number | null>): void {
  if (ref.current !== null) {
    window.clearTimeout(ref.current);
    ref.current = null;
  }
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

function pieceAtPoint(state: GameState, point: Point): PieceId | null {
  const order: PieceId[] = [];
  if (state.selected) order.push(state.selected);
  for (let i = PIECE_IDS.length - 1; i >= 0; i -= 1) {
    const id = PIECE_IDS[i];
    if (id !== state.selected) order.push(id);
  }
  const polygons = new Map<PieceId, Point[]>();
  for (const id of order) polygons.set(id, piecePolygon(PIECE_KINDS[id], state.pieces[id]));
  for (const id of order) {
    const polygon = polygons.get(id);
    if (polygon && polygonContainsPoint(point, polygon)) return id;
  }
  let bestId: PieceId | null = null;
  let bestDistance = HIT_SLOP;
  for (const id of order) {
    const polygon = polygons.get(id);
    if (!polygon) continue;
    const distance = distanceToPolygonBoundary(point, polygon);
    if (distance <= bestDistance) {
      bestDistance = distance;
      bestId = id;
    }
  }
  return bestId;
}

function dragVisual(
  state: GameState,
  pieceId: PieceId,
  origin: Placement,
  dx: number,
  dy: number,
  moved: boolean,
): DragVisual {
  const kind = PIECE_KINDS[pieceId];
  const candidate = canonicalPlacement(kind, {
    ...origin,
    x: Math.round(origin.x + dx),
    y: Math.round(origin.y + dy),
  });
  if (!moved) {
    return {
      pieceId,
      dx,
      dy,
      moved: false,
      candidate: origin,
      valid: true,
      seated: false,
      overlaps: [],
    };
  }
  const evaluation = evaluatePlacement(state, pieceId, candidate);
  return {
    pieceId,
    dx,
    dy,
    moved: true,
    candidate,
    valid: evaluation.valid,
    seated: evaluation.seated,
    overlaps: evaluation.overlaps,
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
  const levels = getLevels();
  const restored = restoreSession(store.get<unknown>(SESSION_KEY, null), stamp);
  let state: GameState;
  if (restored && isLevelUnlocked(progress, restored.levelId)) {
    state = restored;
  } else {
    const startId = isLevelUnlocked(progress, progress.lastLevelId)
      ? progress.lastLevelId
      : levels[0].id;
    state = createFreshState(startId);
  }
  state = selectPiece(state, state.selected ?? 'L1');
  if (pausedAtStart) state = pauseClock(state, stamp, true);
  return { state, progress, prefs };
}

export function TangramApp({ controller }: { controller: PauseController }) {
  const [boot] = useState(() => loadInitial(controller.isPaused()));
  const [state, setState] = useState<GameState>(boot.state);
  const [progress, setProgress] = useState<Progress>(boot.progress);
  const [prefs, setPrefs] = useState<Prefs>(boot.prefs);
  const [paused, setPaused] = useState<boolean>(() => controller.isPaused());
  const [now, setNow] = useState<number>(() => Date.now());
  const [view, setView] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<DragRuntime | null>(null);
  const [hintGhost, setHintGhost] = useState<HintVisual | null>(null);
  const [flashIds, setFlashIds] = useState<readonly PieceId[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [win, setWin] = useState<WinState | null>(null);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const stateRef = useRef<GameState>(boot.state);
  const progressRef = useRef<Progress>(boot.progress);
  const dragRef = useRef<DragRuntime | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const winCardRef = useRef<HTMLDivElement>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);
  const hintTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const liveIdRef = useRef(0);
  const lastTapRef = useRef<{ pieceId: PieceId; at: number } | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  function commitState(next: GameState): void {
    stateRef.current = next;
    setState(next);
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

  function flashPieces(ids: readonly PieceId[]): void {
    const unique = ids.filter((id, index) => ids.indexOf(id) === index);
    if (unique.length === 0) return;
    clearTimer(flashTimerRef);
    setFlashIds(unique);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlashIds([]);
    }, FLASH_MS);
  }

  function clearTransient(): void {
    clearTimer(hintTimerRef);
    clearTimer(flashTimerRef);
    clearTimer(recordTimerRef);
    hintTimerRef.current = null;
    flashTimerRef.current = null;
    recordTimerRef.current = null;
    dragRef.current = null;
    lastTapRef.current = null;
    setDrag(null);
    setHintGhost(null);
    setFlashIds([]);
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
    setHintGhost(null);
    sound.play('win');
    if (!reducedMotion && (result.newBestTime || result.newBestMoves)) {
      clearTimer(recordTimerRef);
      recordTimerRef.current = window.setTimeout(() => {
        recordTimerRef.current = null;
        sound.play('powerup');
      }, 700);
    }
    announce(`拼成啦！用时 ${formatDuration(finishedAt)}，${finalState.moves} 步`);
  }

  function handleOutcome(outcome: ActionOutcome, okCue: CueId, pieceId?: PieceId): boolean {
    const stamp = Date.now();
    setNow(stamp);
    if (outcome.kind === 'committed') {
      commitState(outcome.state);
      if (outcome.solvedNow) {
        finishLevel(outcome.state);
      } else {
        sound.play(outcome.seated ? 'match' : okCue);
        if (outcome.seated) announce('拼块已嵌入剪影');
      }
      return true;
    }
    if (outcome.kind === 'rejected') {
      sound.play('error');
      const ids: PieceId[] = [];
      if (pieceId) ids.push(pieceId);
      for (const other of outcome.overlaps) if (!ids.includes(other)) ids.push(other);
      flashPieces(ids);
      if (outcome.reason === 'overlap') {
        const names = outcome.overlaps.map((id) => PIECE_NAMES[id]).join('、');
        showToast(names ? `和「${names}」重叠了，换个位置试试` : '这里和别的拼块重叠了', 'warn');
        announce('这个位置和别的拼块重叠了');
      } else if (outcome.reason === 'out-of-bounds') {
        showToast('超出拼图板了', 'warn');
        announce('超出拼图板了');
      } else {
        showToast('周围太挤啦，先挪开一点再试', 'warn');
        announce('周围太挤，转不开');
      }
      return false;
    }
    if (outcome.reason === 'not-flippable') {
      sound.play('error');
      showToast('只有平行四边形可以翻转', 'info');
      announce('只有平行四边形可以翻转');
    } else if (outcome.reason === 'unchanged') {
      sound.play('tick');
    }
    return false;
  }

  function choosePiece(id: PieceId | null, cue: 'select' | 'tick' | 'none' = 'select'): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    if (current.selected === id) return;
    const next = selectPiece(current, id);
    if (next === current) return;
    commitState(next);
    if (cue !== 'none') sound.play(cue);
    announce(id ? `已选中${PIECE_NAMES[id]}` : '已取消选中');
  }

  function cycleSelected(dir: 1 | -1): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    const next = cycleSelection(current, dir);
    if (next === current) return;
    commitState(next);
    sound.play('tick');
    if (next.selected) announce(`已选中${PIECE_NAMES[next.selected]}`);
  }

  function rotateSelected(dir: 1 | -1): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    const id = current.selected;
    if (!id) {
      sound.play('tick');
      showToast('先点选一块拼块', 'info');
      return;
    }
    if (PIECE_KINDS[id] === 'square') {
      sound.play('tick');
      showToast('正方形旋转后形状不变', 'info');
      return;
    }
    const outcome = rotatePiece(current, id, dir, Date.now());
    handleOutcome(outcome, 'flip', id);
  }

  function flipSelected(): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    const id = current.selected;
    if (!id) {
      sound.play('tick');
      showToast('先点选一块拼块', 'info');
      return;
    }
    if (PIECE_KINDS[id] !== 'parallelogram') {
      sound.play('error');
      flashPieces([id]);
      showToast('只有平行四边形可以翻转', 'info');
      announce('只有平行四边形可以翻转');
      return;
    }
    const outcome = flipPiece(current, id, Date.now());
    handleOutcome(outcome, 'flip', id);
  }

  function moveSelected(dx: number, dy: number): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    const id = current.selected;
    if (!id) {
      const next = cycleSelection(current, 1);
      if (next !== current) {
        commitState(next);
        sound.play('tick');
        if (next.selected) announce(`已选中${PIECE_NAMES[next.selected]}`);
      }
      return;
    }
    const outcome = movePieceBy(current, id, dx, dy, Date.now());
    handleOutcome(outcome, 'move', id);
  }

  function requestHint(): void {
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    const stamp = Date.now();
    const result = applyHint(current, stamp);
    setNow(stamp);
    if (!result.hint) return;
    commitState(result.state);
    clearTimer(hintTimerRef);
    setHintGhost({
      pieceId: result.hint.pieceId,
      placement: result.hint.placement,
      placed: result.hint.placed,
    });
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHintGhost(null);
    }, HINT_MS);
    if (result.hint.placed) {
      if (result.solvedNow) {
        finishLevel(result.state);
      } else {
        sound.play('powerup');
        showToast(`已为你放好「${PIECE_NAMES[result.hint.pieceId]}」`, 'good');
        announce(`已自动放置${PIECE_NAMES[result.hint.pieceId]}`);
      }
    } else {
      sound.play('error');
      flashPieces(result.hint.blockedBy);
      showToast('提示位置被挡住了，先挪开挡住的拼块', 'warn');
      announce('提示位置被挡住了');
    }
  }

  function resetCurrent(): void {
    const current = stateRef.current;
    if (paused || current.paused) return;
    clearTransient();
    const stamp = Date.now();
    const fresh = createFreshState(current.levelId);
    commitState(selectPiece(fresh, 'L1'));
    setWin(null);
    setNow(stamp);
    store.remove(SESSION_KEY);
    sound.play('click');
    showToast('已重置本关', 'info');
    announce('本关已重置');
  }

  function startLevel(levelId: string): void {
    if (!isLevelId(levelId)) return;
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
    const stamp = Date.now();
    const fresh = createFreshState(levelId);
    commitState(selectPiece(fresh, 'L1'));
    setWin(null);
    setNow(stamp);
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
    let targetId = currentWin.unlockedLevelId;
    if (!targetId) {
      const levels = getLevels();
      const next = levels[levelIndex(currentWin.levelId) + 1];
      if (next && isLevelUnlocked(progressRef.current, next.id)) targetId = next.id;
    }
    if (!targetId) return;
    startLevel(targetId);
  }

  function openLevels(): void {
    sound.play('click');
    setLevelsOpen(true);
  }

  function closeLevels(): void {
    sound.play('click');
    setLevelsOpen(false);
  }

  function toggleShowSolution(): void {
    sound.play('click');
    const next: Prefs = { showSolution: !prefs.showSolution };
    setPrefs(next);
    store.set(PREFS_KEY, next);
    announce(next.showSolution ? '已开启参考分割线' : '已关闭参考分割线');
  }

  /* ---------- 平台暂停 / 恢复：冻结计时与输入 ---------- */

  useEffect(() => {
    const apply = (nextPaused: boolean) => {
      setPaused(nextPaused);
      const stamp = Date.now();
      setNow(stamp);
      dragRef.current = null;
      lastTapRef.current = null;
      setDrag(null);
      setState((previous) =>
        nextPaused ? pauseClock(previous, stamp, true) : resumeClock(previous, stamp),
      );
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

  /* ---------- 画布尺寸 ---------- */

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, Math.round(rect.height));
      setView((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  /* ---------- 绘制 ---------- */

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || view.width <= 0 || view.height <= 0) return;
    drawScene(canvas, view.width, view.height, {
      state,
      drag,
      hint: hintGhost,
      flashIds,
      showSolution: prefs.showSolution,
    });
  }, [state, drag, hintGhost, flashIds, prefs.showSolution, view]);

  /* ---------- 持久化 ---------- */

  useEffect(() => {
    if (state.solved) {
      store.remove(SESSION_KEY);
      return;
    }
    if (!state.started) return;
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
      clearTimer(hintTimerRef);
      clearTimer(flashTimerRef);
      clearTimer(toastTimerRef);
      clearTimer(recordTimerRef);
    };
  }, []);

  /* ---------- 键盘操作 ---------- */

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (levelsOpen) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (paused || stateRef.current.paused) return;
      const key = event.key;
      if (key === 'Tab') {
        if (
          target &&
          target.closest('button, a, input, select, textarea, [role="button"], [role="switch"]')
        ) {
          return;
        }
        event.preventDefault();
        cycleSelected(event.shiftKey ? -1 : 1);
        return;
      }
      if (key === 'Escape') {
        if (dragRef.current) {
          dragRef.current = null;
          setDrag(null);
          return;
        }
        if (stateRef.current.selected) choosePiece(null, 'tick');
        return;
      }
      const lower = key.length === 1 ? key.toLowerCase() : key;
      if (lower === 'ArrowLeft' || lower === 'a') {
        event.preventDefault();
        moveSelected(-1, 0);
        return;
      }
      if (lower === 'ArrowRight' || lower === 'd') {
        event.preventDefault();
        moveSelected(1, 0);
        return;
      }
      if (lower === 'ArrowUp' || lower === 'w') {
        event.preventDefault();
        moveSelected(0, -1);
        return;
      }
      if (lower === 'ArrowDown' || lower === 's') {
        event.preventDefault();
        moveSelected(0, 1);
        return;
      }
      if (lower === 'r') {
        event.preventDefault();
        rotateSelected(event.shiftKey ? -1 : 1);
        return;
      }
      if (lower === 'e') {
        event.preventDefault();
        rotateSelected(1);
        return;
      }
      if (lower === 'q') {
        event.preventDefault();
        rotateSelected(-1);
        return;
      }
      if (lower === 'f') {
        event.preventDefault();
        flipSelected();
        return;
      }
      if (lower === 'h') {
        event.preventDefault();
        requestHint();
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

  /* ---------- 指针拖动 ---------- */

  function eventLattice(clientX: number, clientY: number): { point: Point } | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const layout = computeLayout(rect.width, rect.height);
    return { point: layoutToLattice(layout, clientX - rect.left, clientY - rect.top) };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>): void {
    if (levelsOpen) return;
    const current = stateRef.current;
    if (paused || current.paused || current.solved) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (dragRef.current) return;
    const mapped = eventLattice(event.clientX, event.clientY);
    if (!mapped) return;
    event.currentTarget.focus({ preventScroll: true });
    const pieceId = pieceAtPoint(current, mapped.point);
    if (!pieceId) {
      if (current.selected !== null) choosePiece(null, 'tick');
      return;
    }
    if (current.selected !== pieceId) {
      const next = selectPiece(current, pieceId);
      if (next !== current) {
        commitState(next);
        sound.play('select');
        announce(`已选中${PIECE_NAMES[pieceId]}`);
      }
    }
    const origin = stateRef.current.pieces[pieceId];
    const runtime: DragRuntime = {
      pieceId,
      pointerId: event.pointerId,
      startLatticeX: mapped.point.x,
      startLatticeY: mapped.point.y,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origin,
      dx: 0,
      dy: 0,
      moved: false,
      candidate: origin,
      valid: true,
      seated: false,
      overlaps: [],
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些环境不支持指针捕获：后续事件仍会冒泡到 canvas
    }
    dragRef.current = runtime;
    setDrag(runtime);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.pointerId !== event.pointerId) return;
    if (paused || stateRef.current.paused || stateRef.current.solved) return;
    const mapped = eventLattice(event.clientX, event.clientY);
    if (!mapped) return;
    const rawDx = mapped.point.x - runtime.startLatticeX;
    const rawDy = mapped.point.y - runtime.startLatticeY;
    const pixelDistance = Math.hypot(
      event.clientX - runtime.startClientX,
      event.clientY - runtime.startClientY,
    );
    const moved = runtime.moved || pixelDistance > DRAG_THRESHOLD_PX;
    if (!moved) {
      if (runtime.dx !== 0 || runtime.dy !== 0) {
        const reset = dragVisual(stateRef.current, runtime.pieceId, runtime.origin, 0, 0, false);
        const next: DragRuntime = { ...runtime, ...reset };
        dragRef.current = next;
        setDrag(next);
      }
      return;
    }
    const visual = dragVisual(
      stateRef.current,
      runtime.pieceId,
      runtime.origin,
      rawDx,
      rawDy,
      true,
    );
    const next: DragRuntime = { ...runtime, ...visual };
    dragRef.current = next;
    setDrag(next);
  }

  function finishPointer(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略释放失败
    }
    const stamp = Date.now();
    setNow(stamp);
    const current = stateRef.current;
    if (paused || current.paused || current.solved) {
      setDrag(null);
      return;
    }
    if (!runtime.moved) {
      setDrag(null);
      const lastTap = lastTapRef.current;
      if (lastTap && lastTap.pieceId === runtime.pieceId && stamp - lastTap.at <= DOUBLE_TAP_MS) {
        lastTapRef.current = null;
        if (PIECE_KINDS[runtime.pieceId] === 'square') {
          sound.play('tick');
        } else {
          const outcome = rotatePiece(current, runtime.pieceId, 1, stamp);
          handleOutcome(outcome, 'flip', runtime.pieceId);
        }
      } else {
        lastTapRef.current = { pieceId: runtime.pieceId, at: stamp };
        sound.play('tick');
      }
      return;
    }
    const visual = dragVisual(
      current,
      runtime.pieceId,
      runtime.origin,
      runtime.dx,
      runtime.dy,
      true,
    );
    setDrag(null);
    if (placementsEqual(visual.candidate, runtime.origin)) return;
    const outcome = commitPlacementAt(current, runtime.pieceId, visual.candidate, stamp);
    handleOutcome(outcome, 'move', runtime.pieceId);
  }

  function cancelPointer(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
  }

  function onLostCapture(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const runtime = dragRef.current;
    if (!runtime || runtime.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
  }

  /* ---------- 渲染数据 ---------- */

  const level = getLevel(state.levelId);
  const index = levelIndex(state.levelId);
  const elapsed = getElapsedMs(state, now);
  const boardEval = evaluateBoard(state);
  const selected = state.selected;
  const selectedKind = selected ? PIECE_KINDS[selected] : null;
  const levels = getLevels();
  const winLevel = win ? getLevel(win.levelId) : null;

  return (
    <div className="tg-root" data-testid="tangram-root">
      <header className="tg-top">
        <button
          type="button"
          className="tg-level-btn"
          onClick={openLevels}
          aria-haspopup="dialog"
          aria-expanded={levelsOpen}
          data-testid="tg-level-button"
        >
          <span className="tg-level-badge">第 {index + 1} 关</span>
          <span className="tg-level-current">{level.name}</span>
          <svg className="tg-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <div className="tg-stats" aria-label="本局状态">
          <div className="tg-stat">
            <span className="tg-stat-label">用时</span>
            <strong className="tg-stat-value" data-testid="tg-time">
              {formatDuration(elapsed)}
            </strong>
          </div>
          <div className="tg-stat">
            <span className="tg-stat-label">步数</span>
            <strong className="tg-stat-value" data-testid="tg-moves">
              {state.moves}
            </strong>
          </div>
          <div className="tg-stat">
            <span className="tg-stat-label">入形</span>
            <strong className="tg-stat-value tg-stat-value--seated" data-testid="tg-seated">
              {boardEval.seatedCount}/7
            </strong>
          </div>
        </div>
      </header>

      <div className="tg-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className="tg-canvas"
          tabIndex={0}
          role="application"
          aria-label={`七巧板拼图板：第 ${index + 1} 关 ${level.name}。${level.hint}拖动拼块或用 Tab 选择拼块，方向键移动，R 旋转，F 翻转。`}
          data-testid="tg-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={cancelPointer}
          onLostPointerCapture={onLostCapture}
        />
        {toast && (
          <div
            key={toast.id}
            className={`tg-toast tg-toast--${toast.tone}`}
            data-testid="tg-toast"
            data-tone={toast.tone}
            role="status"
          >
            {toast.text}
          </div>
        )}
        <span className="tg-sr-only" role="status" aria-live="polite" data-testid="tg-live">
          {liveMessage}
        </span>
      </div>

      <div className="tg-controls">
        <div className="tg-pieces" role="group" aria-label="选择拼块（Tab 切换）">
          {PIECE_IDS.map((id) => {
            const isSelected = selected === id;
            const seated = boardEval.pieces[id].seated;
            const chipStyle: ChipStyle = {
              '--chip': PIECE_SKINS[id].base,
              '--chip-deep': PIECE_SKINS[id].deep,
              '--chip-edge': PIECE_SKINS[id].edge,
            };
            return (
              <button
                key={id}
                type="button"
                className={`tg-chip${isSelected ? ' is-selected' : ''}${seated ? ' is-seated' : ''}`}
                style={chipStyle}
                aria-pressed={isSelected}
                aria-label={`${PIECE_NAMES[id]}${seated ? '，已入形' : ''}`}
                title={`${PIECE_NAMES[id]}（${CHIP_SHORTCUTS[id]}）`}
                data-testid={`tg-chip-${id}`}
                onClick={() => choosePiece(id)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points={chipPolygonPoints(id)} />
                </svg>
                {seated && (
                  <span className="tg-chip-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="tg-actions" role="group" aria-label="拼块操作">
          <button
            type="button"
            className="tg-btn"
            onClick={() => rotateSelected(-1)}
            title="逆时针旋转 90°（Q 或 Shift+R）"
            data-testid="tg-rotate-left"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 10a8 8 0 1 1 2.34 6.34" />
              <path d="M4 4v6h6" />
            </svg>
            <span>左转</span>
          </button>
          <button
            type="button"
            className="tg-btn"
            onClick={() => rotateSelected(1)}
            title="顺时针旋转 90°（R 或 E）"
            data-testid="tg-rotate-right"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 10a8 8 0 1 0-2.34 6.34" />
              <path d="M20 4v6h-6" />
            </svg>
            <span>右转</span>
          </button>
          <button
            type="button"
            className={`tg-btn${selectedKind && selectedKind !== 'parallelogram' ? ' is-muted' : ''}`}
            onClick={flipSelected}
            title="翻转（F，仅平行四边形）"
            data-testid="tg-flip"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 8h11l-3-3M20 16H9l3 3" />
            </svg>
            <span>翻转</span>
          </button>
          <button
            type="button"
            className="tg-btn tg-btn--hint"
            onClick={requestHint}
            title="提示：自动放好一块并计步（H）"
            data-testid="tg-hint"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.3 1 2.5h6c0-1.2.3-1.8 1-2.5A6 6 0 0 0 12 3z" />
            </svg>
            <span>提示</span>
          </button>
          <button
            type="button"
            className="tg-btn"
            onClick={resetCurrent}
            title="重置本关"
            data-testid="tg-reset"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12a8 8 0 1 0 2.34-5.66" />
              <path d="M4 4v6h6" />
            </svg>
            <span>重置</span>
          </button>
        </div>
      </div>

      {win && winLevel && (
        <div
          className="tg-win-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tg-win-title"
          data-testid="win-overlay"
        >
          {!reducedMotion && (
            <div className="tg-confetti" aria-hidden="true">
              {CONFETTI_PIECES.map((piece, pieceIndex) => (
                <span
                  key={pieceIndex}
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
          <div className="tg-win-card" ref={winCardRef} tabIndex={-1} data-testid="win-card">
            <span className="tg-win-kicker">
              第 {levelIndex(win.levelId) + 1} 关 · {winLevel.name}
            </span>
            <h2 className="tg-win-title" id="tg-win-title">
              拼成啦！
            </h2>
            <p className="tg-win-sub">{winLevel.hint}</p>
            <div className="tg-win-stats">
              <div className="tg-win-stat">
                <span>用时</span>
                <strong>{formatDuration(win.timeMs)}</strong>
                {win.newBestTime && <em>新纪录</em>}
              </div>
              <div className="tg-win-stat">
                <span>步数</span>
                <strong>{win.moves}</strong>
                {win.newBestMoves && <em>新纪录</em>}
              </div>
              <div className="tg-win-stat">
                <span>提示</span>
                <strong>{win.hintsUsed}</strong>
              </div>
            </div>
            {win.unlockedLevelId && (
              <p className="tg-win-unlock">
                已解锁下一关：<strong>{getLevel(win.unlockedLevelId).name}</strong>
              </p>
            )}
            <div className="tg-win-actions">
              {win.unlockedLevelId && (
                <button
                  type="button"
                  className="tg-btn tg-btn--primary"
                  onClick={goNextLevel}
                  data-testid="next-level"
                >
                  下一关
                </button>
              )}
              <button
                type="button"
                className="tg-btn"
                onClick={resetCurrent}
                data-testid="play-again"
              >
                再玩一次
              </button>
              <button
                type="button"
                className="tg-btn tg-btn--ghost"
                onClick={openLevels}
                data-testid="win-levels"
              >
                选择关卡
              </button>
            </div>
          </div>
        </div>
      )}

      {levelsOpen && (
        <div className="tg-modal">
          <button
            type="button"
            className="tg-modal-backdrop"
            aria-label="关闭关卡列表"
            tabIndex={-1}
            onClick={closeLevels}
          />
          <div
            className="tg-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tg-levels-title"
            data-testid="tg-levels-dialog"
          >
            <header className="tg-dialog-head">
              <div>
                <span className="tg-kicker">{levels.length} 个原创剪影</span>
                <h2 className="tg-dialog-title" id="tg-levels-title">
                  选择关卡
                </h2>
              </div>
              <button
                type="button"
                className="tg-icon-btn"
                aria-label="关闭关卡列表"
                onClick={closeLevels}
                ref={dialogCloseRef}
                data-testid="tg-levels-close"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>
            <div className="tg-level-grid">
              {levels.map((item, itemIndex) => {
                const unlocked = isLevelUnlocked(progress, item.id);
                const isCurrent = item.id === state.levelId;
                const record = progress.completed[item.id];
                const thumb = thumbnailPolygons(getTarget(item.id).outline);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`tg-level-card${isCurrent ? ' is-current' : ''}${
                      unlocked ? '' : ' is-locked'
                    }${record ? ' is-done' : ''}`}
                    disabled={!unlocked}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => startLevel(item.id)}
                    data-testid={`tg-level-${item.id}`}
                  >
                    <span className="tg-level-thumb">
                      <svg viewBox="0 0 64 44" aria-hidden="true">
                        {thumb.map((points, loopIndex) => (
                          <polygon key={loopIndex} points={points} />
                        ))}
                      </svg>
                      <span className="tg-level-num">{String(itemIndex + 1).padStart(2, '0')}</span>
                    </span>
                    <span className="tg-level-info">
                      <span className="tg-level-name-row">
                        <strong>{item.name}</strong>
                        {isCurrent && <em className="tg-tag tg-tag--current">当前</em>}
                        {record && (
                          <em className="tg-tag tg-tag--done" aria-label="已完成">
                            ✓ 已拼成
                          </em>
                        )}
                      </span>
                      <span className="tg-level-hint">
                        {unlocked ? item.hint : '完成上一关后解锁'}
                      </span>
                      <span className="tg-level-meta">
                        {!unlocked ? (
                          <span className="tg-level-locked">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <rect x="5" y="11" width="14" height="9" rx="2" />
                              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                            </svg>
                            未解锁
                          </span>
                        ) : record ? (
                          <span className="tg-level-best">
                            最佳 {formatDuration(record.bestTimeMs)} · {record.bestMoves} 步
                          </span>
                        ) : (
                          <span
                            className="tg-level-diff"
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
            <footer className="tg-dialog-foot">
              <button
                type="button"
                role="switch"
                aria-checked={prefs.showSolution}
                className={`tg-switch${prefs.showSolution ? ' is-on' : ''}`}
                onClick={toggleShowSolution}
                data-testid="tg-solution-switch"
              >
                <span className="tg-switch-track" aria-hidden="true">
                  <span className="tg-switch-thumb" />
                </span>
                <span className="tg-switch-text">
                  <strong>显示参考分割线</strong>
                  <small>在剪影内淡淡画出参考拼法，方便对照</small>
                </span>
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
