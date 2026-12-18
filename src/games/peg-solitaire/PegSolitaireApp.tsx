import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './PegSolitaireGame';
import {
  VARIANTS,
  PegSolitaireEngine,
  describeMove,
  evaluateRecord,
  formatCoord,
  formatTime,
  getVariant,
  sanitizeBestRecords,
  sanitizeProgress,
  sanitizeSettings,
  sanitizeVariant,
  type BestRecord,
  type BestRecords,
  type ClickOutcome,
  type Grade,
  type Move,
  type PegSolitaireSettings,
  type VariantDef,
  type VariantId,
} from './engine';

const store = storage.game('peg-solitaire');
const VARIANT_KEY = 'variant';
const BEST_KEY = 'best';
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';

const SPARK_ANGLES = [0, 60, 120, 180, 240, 300];
const CELEBRATION_PIECES = [
  { left: 8, top: 14, delay: 0, size: 10, color: '#f7c95c', rotate: 18 },
  { left: 22, top: 6, delay: 0.18, size: 7, color: '#5eead4', rotate: 64 },
  { left: 38, top: 20, delay: 0.32, size: 8, color: '#f0abfc', rotate: 120 },
  { left: 56, top: 4, delay: 0.1, size: 9, color: '#f7c95c', rotate: 40 },
  { left: 72, top: 16, delay: 0.26, size: 7, color: '#5eead4', rotate: 96 },
  { left: 88, top: 8, delay: 0.4, size: 10, color: '#f0abfc', rotate: 150 },
  { left: 14, top: 78, delay: 0.22, size: 7, color: '#f0abfc', rotate: 30 },
  { left: 84, top: 82, delay: 0.36, size: 8, color: '#f7c95c', rotate: 110 },
  { left: 48, top: 88, delay: 0.48, size: 6, color: '#5eead4', rotate: 70 },
  { left: 66, top: 70, delay: 0.14, size: 6, color: '#f7c95c', rotate: 12 },
];

function nowMs(): number {
  return Date.now();
}

interface MetaState {
  variantId: VariantId;
}

interface InitialState {
  engine: PegSolitaireEngine;
  meta: MetaState;
  settings: PegSolitaireSettings;
  bestRecords: BestRecords;
}

function persistEngine(current: PegSolitaireEngine, now: number): void {
  if (current.status === 'ended') {
    store.remove(PROGRESS_KEY);
    return;
  }
  store.set(PROGRESS_KEY, current.progress(now));
}

function createInitialState(): InitialState {
  const now = nowMs();
  const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
  const bestRecords = sanitizeBestRecords(store.get<unknown>(BEST_KEY, null));
  // 回写清洗后的设置与纪录，让损坏的持久化数据在下次读取前被修复。
  store.set(SETTINGS_KEY, settings);
  store.set(BEST_KEY, bestRecords);
  const saved = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  if (saved) {
    const engine = new PegSolitaireEngine(saved.variant);
    if (engine.restore(saved, now)) {
      store.set(VARIANT_KEY, saved.variant);
      return { engine, meta: { variantId: saved.variant }, settings, bestRecords };
    }
  }
  store.remove(PROGRESS_KEY);
  const variantId = sanitizeVariant(store.get<unknown>(VARIANT_KEY, null));
  const engine = new PegSolitaireEngine(variantId);
  store.set(VARIANT_KEY, variantId);
  return { engine, meta: { variantId }, settings, bestRecords };
}

interface ToastState {
  text: string;
  tone: 'info' | 'error' | 'hint';
  id: number;
}

interface ShakeState {
  hole: number;
  id: number;
}

interface JumpAnimState {
  id: number;
  move: Move;
  dx: number;
  dy: number;
}

interface ResultState {
  variantId: VariantId;
  grade: Grade;
  remaining: number;
  steps: number;
  timeMs: number;
  hintsUsed: number;
  finalHole: number | null;
  best: BestRecord;
  /** 是否展示「新纪录」徽章（首次就陷入死局且剩余很多时不急着报喜）。 */
  showRecord: boolean;
  newRemaining: boolean;
  newTime: boolean;
  first: boolean;
}

interface StatProps {
  label: string;
  value: string;
  testId: string;
  title?: string;
  attrs?: Record<string, string>;
}

function Stat({ label, value, testId, title, attrs }: StatProps) {
  return (
    <div className="ps-stat" title={title}>
      <span className="ps-stat-label">{label}</span>
      <strong className="ps-stat-value" data-testid={testId} {...attrs}>
        {value}
      </strong>
    </div>
  );
}

interface HintCurve {
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function curveFor(
  variant: VariantDef,
  move: Move,
  centerOf: (pos: { row: number; col: number }) => [number, number],
  liftBase: number,
): HintCurve {
  const a = variant.positions[move.from]!;
  const b = variant.positions[move.to]!;
  const [x1, y1] = centerOf(a);
  const [x2, y2] = centerOf(b);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const lift = Math.min(liftBase, len * 0.24);
  const mx = (x1 + x2) / 2 + nx * lift;
  const my = (y1 + y2) / 2 + ny * lift;
  return { d: `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`, x1, y1, x2, y2 };
}

export function PegSolitaireApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState(initial.engine);
  const [meta, setMeta] = useState(initial.meta);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(() => nowMs());
  const [, setTick] = useState(0);
  const [settings, setSettings] = useState(initial.settings);
  const [bestRecords, setBestRecords] = useState(initial.bestRecords);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shake, setShake] = useState<ShakeState | null>(null);
  const [anim, setAnim] = useState<JumpAnimState | null>(null);
  const [hintTone, setHintTone] = useState<'solution' | 'suggestion' | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [wrapSize, setWrapSize] = useState({ width: 0, height: 0 });
  const seq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLElement>(null);
  const holeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const replayBtnRef = useRef<HTMLButtonElement>(null);
  const engineRef = useRef(engine);
  const metaRef = useRef(meta);
  const settingsRef = useRef(settings);
  const bestRef = useRef(bestRecords);
  const cellPxRef = useRef(36);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    bestRef.current = bestRecords;
  }, [bestRecords]);

  const bump = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  const showToast = useCallback((text: string, tone: ToastState['tone']) => {
    seq.current += 1;
    setToast({ text, tone, id: seq.current });
  }, []);

  const triggerShake = useCallback((hole: number) => {
    seq.current += 1;
    setShake({ hole, id: seq.current });
  }, []);

  // 无障碍动效偏好：减少动态效果时不播放跳子动画与庆祝粒子。
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      reducedMotionRef.current = query.matches;
      setReducedMotion(query.matches);
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // 测量容器与棋盘区域，让方形棋盘始终完整落在可用空间里。
  useLayoutEffect(() => {
    const root = rootRef.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const measure = () => {
      const width = Math.floor(root.clientWidth);
      const height = Math.floor(root.clientHeight);
      setRootSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      const wrapWidth = Math.floor(wrap.clientWidth);
      const wrapHeight = Math.floor(wrap.clientHeight);
      setWrapSize((prev) =>
        prev.width === wrapWidth && prev.height === wrapHeight
          ? prev
          : { width: wrapWidth, height: wrapHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // 工具栏暂停按钮：冻结计时、锁定输入并写入进度。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      setPaused(next);
      const current = engineRef.current;
      if (next) {
        current.pause(now);
        persistEngine(current, now);
        setAnim(null);
      } else {
        current.resume(now);
      }
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, bump]);

  const clockRunning = !paused && engine.status === 'playing';

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => {
      const now = nowMs();
      setClock(now);
      persistEngine(engineRef.current, now);
    }, 500);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), toast.tone === 'hint' ? 3200 : 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!shake) return;
    const id = window.setTimeout(() => setShake(null), 460);
    return () => window.clearTimeout(id);
  }, [shake]);

  useEffect(() => {
    if (!anim) return;
    const id = window.setTimeout(() => setAnim(null), 360);
    return () => window.clearTimeout(id);
  }, [anim]);

  useEffect(() => {
    if (result) replayBtnRef.current?.focus({ preventScroll: true });
  }, [result]);

  // 页面隐藏 / 卸载时写入进度，刷新或切换游戏后可恢复。
  useEffect(() => {
    const flush = () => persistEngine(engineRef.current, nowMs());
    const handleVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibility);
      flush();
    };
  }, []);

  const finishGame = useCallback((target: PegSolitaireEngine, now: number) => {
    const grade = target.grade;
    if (!grade) return;
    const timeMs = target.elapsed(now);
    const evaluation = evaluateRecord(bestRef.current, target.variantId, {
      remaining: target.remaining,
      timeMs,
      gradeId: grade.id,
    });
    bestRef.current = evaluation.records;
    setBestRecords(evaluation.records);
    store.set(BEST_KEY, evaluation.records);
    store.remove(PROGRESS_KEY);
    setClock(now);
    setToast(null);
    setResult({
      variantId: target.variantId,
      grade,
      remaining: target.remaining,
      steps: target.steps,
      timeMs,
      hintsUsed: target.hintsUsed,
      finalHole: target.finalHole,
      best: evaluation.record,
      showRecord:
        evaluation.isNew && (!evaluation.first || target.remaining <= target.variant.par + 1),
      newRemaining: evaluation.newRemaining,
      newTime: evaluation.newTime,
      first: evaluation.first,
    });
  }, []);

  const respond = useCallback(
    (outcome: ClickOutcome, now: number) => {
      if (outcome.kind === 'ignored') return;
      switch (outcome.kind) {
        case 'deselected': {
          sound.play('click');
          bump();
          return;
        }
        case 'selected': {
          sound.play('select');
          if (outcome.auto) {
            showToast('已选中可跳入该空孔的棋子，再点一次目标孔即可起跳', 'info');
          }
          bump();
          return;
        }
        case 'invalid': {
          sound.play('error');
          triggerShake(outcome.hole);
          const text =
            outcome.reason === 'no-move'
              ? '这枚棋子暂时跳不动，换一枚试试'
              : outcome.reason === 'illegal-target'
                ? '不能跳到这里：必须横竖隔一枚棋子，落到紧邻的空孔'
                : '这里没有棋子，也没有棋子能跳进来';
          showToast(text, 'error');
          bump();
          return;
        }
        case 'jumped': {
          const current = engineRef.current;
          if (!reducedMotionRef.current) {
            const a = current.variant.positions[outcome.move.from]!;
            const b = current.variant.positions[outcome.move.to]!;
            const px = cellPxRef.current;
            seq.current += 1;
            setAnim({
              id: seq.current,
              move: outcome.move,
              dx: (a.col - b.col) * px,
              dy: (a.row - b.row) * px,
            });
          }
          setShake(null);
          setHintTone(null);
          setClock(now);
          if (outcome.status === 'ended') {
            if (outcome.terminalReason === 'par') sound.play('win');
            else if (outcome.remaining <= 3) sound.play('clear');
            else sound.play('lose');
            finishGame(current, now);
          } else {
            sound.play('bounce');
            persistEngine(current, now);
          }
          bump();
          return;
        }
        default:
          return;
      }
    },
    [bump, finishGame, showToast, triggerShake],
  );

  const handleHole = useCallback(
    (hole: number) => {
      if (paused) return;
      const current = engineRef.current;
      const now = nowMs();
      const outcome = current.clickHole(hole, now);
      respond(outcome, now);
    },
    [paused, respond],
  );

  const handleHint = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const now = nowMs();
    const hint = current.requestHint();
    if (!hint) return;
    if (hint.kind === 'none' || !hint.move) {
      sound.play('error');
      showToast('当前局面没有可走的棋，试试撤销或重置', 'info');
      bump();
      return;
    }
    setHintTone(hint.kind);
    setClock(now);
    const label = describeMove(current.variantId, hint.move);
    if (hint.kind === 'solution') {
      sound.play('powerup');
      const tail = hint.centerPerfect
        ? '，可居中完美收官'
        : hint.predictedRemaining === 1
          ? '，最终只剩 1 枚'
          : `，最终只剩 ${hint.predictedRemaining} 枚`;
      showToast(`提示：${label} · 按此路线 ${hint.line.length} 步${tail}`, 'hint');
    } else {
      sound.play('tick');
      showToast(
        `未找到必胜路线，先试 ${label}（最佳可走到剩 ${hint.predictedRemaining} 枚）`,
        'hint',
      );
    }
    persistEngine(current, now);
    bump();
  }, [paused, bump, showToast]);

  const handleUndo = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    const now = nowMs();
    if (!current.undo(now)) return;
    sound.play('click');
    setClock(now);
    setResult(null);
    setToast(null);
    setAnim(null);
    setShake(null);
    setHintTone(null);
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

  const handleReset = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    const now = nowMs();
    current.reset();
    sound.play('click');
    setResult(null);
    setToast(null);
    setAnim(null);
    setShake(null);
    setHintTone(null);
    setClock(now);
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

  const handleReplay = useCallback(() => {
    if (paused) return;
    const current = engineRef.current;
    const now = nowMs();
    current.reset();
    sound.play('select');
    setResult(null);
    setToast(null);
    setAnim(null);
    setShake(null);
    setHintTone(null);
    setClock(now);
    persistEngine(current, now);
    bump();
  }, [paused, bump]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResult(null);
    bump();
  }, [bump]);

  const handleVariant = useCallback(
    (id: VariantId) => {
      if (paused || id === metaRef.current.variantId) return;
      const now = nowMs();
      const next = new PegSolitaireEngine(id);
      const nextMeta: MetaState = { variantId: id };
      engineRef.current = next;
      metaRef.current = nextMeta;
      setEngine(next);
      setMeta(nextMeta);
      store.set(VARIANT_KEY, id);
      sound.play('select');
      setResult(null);
      setToast(null);
      setAnim(null);
      setShake(null);
      setHintTone(null);
      setClock(now);
      persistEngine(next, now);
      bump();
    },
    [paused, bump],
  );

  const handleToggleMoves = useCallback(() => {
    if (paused) return;
    const next: PegSolitaireSettings = { showMoves: !settingsRef.current.showMoves };
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    sound.play('flip');
    showToast(next.showMoves ? '已开启：显示所有可行跳法' : '已关闭：仅显示选中棋子的落点', 'info');
    bump();
  }, [paused, showToast, bump]);

  // 键盘：方向键移动光标，Enter/Space 选中或跳跃，Esc 取消，H 提示，Z 撤销，R 重置，M 显示跳法。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (paused) return;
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
      if (event.altKey) return;
      const key = event.key;
      const current = engineRef.current;
      if (event.ctrlKey || event.metaKey) {
        if (key.toLowerCase() === 'z') {
          event.preventDefault();
          handleUndo();
        }
        return;
      }
      if (key === 'Enter' || key === ' ') {
        const tag = target?.tagName;
        const onHole = target?.classList.contains('ps-hole') === true;
        if ((tag === 'BUTTON' || tag === 'A') && !onHole) return;
        if (current.status !== 'playing') return;
        event.preventDefault();
        const now = nowMs();
        const outcome = current.activateCursor(now);
        respond(outcome, now);
        return;
      }
      switch (key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          event.preventDefault();
          const dRow = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
          const dCol = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
          if (current.moveCursor(dRow, dCol)) {
            sound.play('move');
            bump();
            holeRefs.current[current.cursor]?.focus({ preventScroll: true });
          }
          return;
        }
        case 'Escape': {
          event.preventDefault();
          if (current.cancel()) {
            sound.play('click');
            setHintTone(null);
            bump();
          }
          return;
        }
        default:
          break;
      }
      switch (key.toLowerCase()) {
        case 'h':
          event.preventDefault();
          handleHint();
          break;
        case 'z':
          event.preventDefault();
          handleUndo();
          break;
        case 'r':
          event.preventDefault();
          handleReset();
          break;
        case 'm':
          event.preventDefault();
          handleToggleMoves();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paused, respond, handleHint, handleUndo, handleReset, handleToggleMoves, bump]);

  // ---- 派生视图状态 ----------------------------------------------------------

  const variant = engine.variant;
  const variantId = variant.id;
  const gridSize = variant.gridSize;
  const remaining = engine.remaining;
  const elapsedMs = engine.elapsed(clock);
  const best = bestRecords[meta.variantId] ?? null;
  const boardLocked = paused || engine.status === 'ended';
  const selected = engine.selected;
  const legal = engine.status === 'playing' ? engine.legalMoves() : [];
  const activeMoves = selected !== null ? legal.filter((move) => move.from === selected) : [];
  const targetMap = new Map<number, Move>();
  for (const move of activeMoves) targetMap.set(move.to, move);
  const overSet = new Set<number>(activeMoves.map((move) => move.over));
  const openTargets = new Set<number>(legal.map((move) => move.to));
  const openSources = new Set<number>(legal.map((move) => move.from));
  const hint = !paused && engine.status === 'playing' ? engine.hintMove : null;
  const selectedPos = selected !== null ? variant.positions[selected]! : null;

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 350;
  const short = rootSize.height > 0 && rootSize.height < 540;
  const wrapW = wrapSize.width > 0 ? wrapSize.width : 300;
  const wrapH = wrapSize.height > 0 ? wrapSize.height : 300;
  const boardPx = Math.max(180, Math.floor(Math.min(wrapW, wrapH, wide ? 760 : 640)));
  const boardPad = compact || short ? 5 : 8;
  const boardBorder = 1;
  const cellPx = Math.max(16, (boardPx - boardPad * 2 - boardBorder * 2) / gridSize);
  useEffect(() => {
    cellPxRef.current = cellPx;
  }, [cellPx]);
  const centerOf = (pos: { row: number; col: number }): [number, number] => [
    boardPad + boardBorder + (pos.col + 0.5) * cellPx,
    boardPad + boardBorder + (pos.row + 0.5) * cellPx,
  ];
  const boardStyle = {
    width: boardPx,
    height: boardPx,
    '--ps-grid': gridSize,
    '--ps-pad': `${boardPad}px`,
    '--ps-cell': `${cellPx}px`,
  } as CSSProperties;

  let statusText: string;
  let statusDot = '';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (engine.status === 'ended') {
    const grade = engine.grade;
    if (engine.terminalReason === 'par') {
      statusText = `终局：剩余 ${remaining} 枚 · ${grade ? `${grade.label} · ${grade.title}` : '完美'}`;
      statusDot = ' is-done';
    } else {
      statusText = `无路可走（剩 ${remaining} 枚）：可撤销一步或重置本局`;
      statusDot = ' is-warn';
    }
  } else if (hint && hintTone !== null) {
    statusText =
      hintTone === 'solution'
        ? `提示：${describeMove(variantId, hint)} · 按此跳可消至 ${variant.par} 枚`
        : `建议先跳 ${describeMove(variantId, hint)} · 求解器未找到必胜路线`;
    statusDot = ' is-note';
  } else if (selected !== null) {
    statusText = `已选中 ${formatCoord(variantId, selected)}：可跳 ${activeMoves.length} 个方向，点发光空孔落子`;
  } else if (engine.status === 'playing' && legal.length === 0) {
    statusText = '没有可走的棋了，试试撤销或重置';
    statusDot = ' is-warn';
  } else {
    const goal =
      variant.par === 1 && variant.preferredFinal !== null
        ? '消到最少 1 枚（居中完美）'
        : `消到最少 ${variant.par} 枚`;
    statusText = `目标${goal} · 横竖隔一枚棋子跳过并吃掉它`;
  }

  const hintCurve = hint ? curveFor(variant, hint, centerOf, cellPx * 0.95) : null;

  const cells: ReactNode[] = [];
  for (let cell = 0; cell < gridSize * gridSize; cell += 1) {
    const hole = variant.cellToHole[cell] ?? -1;
    if (hole < 0) {
      cells.push(<span key={`void-${cell}`} className="ps-void" aria-hidden="true" />);
      continue;
    }
    const pos = variant.positions[hole]!;
    const hasPeg = engine.pegs[hole] === true;
    const isSelected = selected === hole;
    const isTarget = targetMap.has(hole);
    const isOver = overSet.has(hole);
    const isOpen = settings.showMoves && openTargets.has(hole);
    const isOpenSource = settings.showMoves && openSources.has(hole);
    const isHintFrom = hint?.from === hole;
    const isHintOver = hint?.over === hole;
    const isHintTo = hint?.to === hole;
    const isHint = isHintFrom || isHintOver || isHintTo;
    const isCursor = engine.cursor === hole;
    const isArriving = anim?.move.to === hole;
    const isGhost = anim?.move.over === hole;
    const isShaking = shake?.hole === hole;
    const classes = ['ps-hole', hasPeg ? 'is-peg' : 'is-empty'];
    if (isSelected) classes.push('is-selected');
    if (isTarget) classes.push('is-target');
    if (isOver) classes.push('is-over');
    if (isOpen) classes.push('is-open');
    if (isOpenSource) classes.push('is-open-source');
    if (isHintFrom) classes.push('is-hint-from');
    if (isHintOver) classes.push('is-hint-over');
    if (isHintTo) classes.push('is-hint-to');
    if (isCursor) classes.push('is-cursor');
    if (isShaking) classes.push('is-shake');
    if (isArriving) classes.push('is-arriving');

    let aria = `第 ${pos.row + 1} 行第 ${pos.col + 1} 列，${hasPeg ? '有棋子' : '空孔'}`;
    if (isSelected) aria += '，已选中';
    if (isTarget) aria += '，可跳入';
    if (isHintFrom) aria += '，提示起点';
    if (isHintOver) aria += '，提示被跳过';
    if (isHintTo) aria += '，提示落点';

    let arrowAngle = 0;
    if (isTarget && selectedPos) {
      arrowAngle =
        (Math.atan2(pos.row - selectedPos.row, pos.col - selectedPos.col) * 180) / Math.PI;
    }
    const holeStyle =
      isArriving && anim
        ? ({
            '--ps-dx': `${anim.dx}px`,
            '--ps-dy': `${anim.dy}px`,
          } as CSSProperties)
        : undefined;

    cells.push(
      <button
        key={hole}
        ref={(element) => {
          holeRefs.current[hole] = element;
        }}
        type="button"
        className={classes.join(' ')}
        style={holeStyle}
        data-testid="hole"
        data-hole={hole}
        data-row={pos.row}
        data-col={pos.col}
        data-peg={hasPeg ? '1' : '0'}
        data-selected={isSelected ? 'true' : 'false'}
        data-target={isTarget ? 'true' : 'false'}
        data-open={isOpen ? 'true' : 'false'}
        data-hint={isHint ? 'true' : 'false'}
        data-cursor={isCursor ? 'true' : 'false'}
        aria-label={aria}
        aria-pressed={hasPeg ? isSelected : undefined}
        disabled={boardLocked}
        onClick={() => handleHole(hole)}
        onFocus={() => {
          if (!paused && engine.status === 'playing' && engine.cursor !== hole) {
            if (engine.setCursor(hole)) bump();
          }
        }}
      >
        <span className="ps-socket" aria-hidden="true" />
        {hasPeg && (
          <span className={`ps-peg${isArriving ? ' is-arriving' : ''}`} aria-hidden="true">
            <span className="ps-peg-facet" />
            <span className="ps-peg-glint" />
          </span>
        )}
        {isSelected && <span className="ps-select-ring" aria-hidden="true" />}
        {isOpen && !isTarget && !isHint && <span className="ps-open-ring" aria-hidden="true" />}
        {isOpenSource && !isSelected && !isHint && (
          <span className="ps-open-dot" aria-hidden="true" />
        )}
        {isTarget && (
          <>
            <span className="ps-target-ring" aria-hidden="true" />
            <span
              className="ps-target-arrow"
              style={{ '--ps-angle': `${arrowAngle}deg` } as CSSProperties}
              aria-hidden="true"
            />
          </>
        )}
        {isOver && <span className="ps-capture-ring" aria-hidden="true" />}
        {isGhost && anim && (
          <span className="ps-capture" key={`cap-${anim.id}`} aria-hidden="true">
            <span className="ps-ghost-peg" />
            {SPARK_ANGLES.map((angle) => (
              <span
                key={angle}
                className="ps-spark"
                style={{ '--ps-angle': `${angle}deg` } as CSSProperties}
              />
            ))}
          </span>
        )}
        {isArriving && anim && (
          <span className="ps-hop-ring" key={`hop-${anim.id}`} aria-hidden="true" />
        )}
        {isHintFrom && hasPeg && <span className="ps-hint-from-ring" aria-hidden="true" />}
        {isHintOver && <span className="ps-hint-capture" aria-hidden="true" />}
        {isHintTo && <span className="ps-hint-ring" aria-hidden="true" />}
        {isCursor && <span className="ps-cursor-ring" aria-hidden="true" />}
        {isShaking && shake && (
          <span className="ps-invalid-ring" key={`inv-${shake.id}`} aria-hidden="true" />
        )}
      </button>,
    );
  }

  const resultVariant = result ? getVariant(result.variantId) : null;

  return (
    <div
      ref={rootRef}
      className={`ps-root${compact ? ' is-compact' : ''}${short ? ' is-short' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="peg-solitaire-root"
      data-variant={variantId}
      data-grid={gridSize}
      data-status={engine.status}
      data-paused={paused ? 'true' : 'false'}
      data-selected={selected !== null ? String(selected) : ''}
      data-hint={hint ? `${hint.from}-${hint.over}-${hint.to}` : ''}
      data-show-moves={settings.showMoves ? 'true' : 'false'}
    >
      <div className={`ps-layout${wide ? ' is-wide' : ''}`}>
        <header className="ps-hud">
          <div className="ps-title-row">
            <div className="ps-title-block">
              <h1 className="ps-title">独立钻石棋</h1>
              {!compact && !wide && rootSize.width >= 420 && (
                <span className="ps-subtitle">PEG SOLITAIRE</span>
              )}
            </div>
            <span
              className="ps-variant-tag"
              data-testid="variant-tag"
              title={`${variant.name}（${variant.badge}）· ${variant.startLabel} · 最少剩 ${variant.par} 枚`}
            >
              {variant.badge} · 限 {variant.par} 枚
            </span>
            <button
              type="button"
              className={`ps-toggle-btn${settings.showMoves ? ' is-active' : ''}`}
              data-testid="toggle-moves"
              aria-pressed={settings.showMoves}
              title={
                settings.showMoves
                  ? '显示可行跳法：已开启（点击关闭，仅显示选中棋子的落点）'
                  : '显示可行跳法：已关闭（点击开启，标出所有可跳的起点与落点）'
              }
              onClick={handleToggleMoves}
              disabled={paused}
            >
              显示跳法
            </button>
          </div>

          <div className="ps-variants" role="group" aria-label="棋盘变体选择">
            {VARIANTS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="ps-variant-btn"
                data-testid={`variant-${item.id}`}
                aria-pressed={variantId === item.id}
                title={`${item.name}（${item.badge}）· ${item.level} · ${item.startLabel} · 最少剩 ${item.par} 枚 — ${item.blurb}`}
                onClick={() => handleVariant(item.id)}
                disabled={paused}
              >
                <span className="ps-variant-name">{item.name}</span>
                <span className="ps-variant-meta">{item.badge}</span>
              </button>
            ))}
          </div>

          <div className="ps-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" />
            <Stat
              label="步数"
              value={String(engine.steps)}
              testId="steps"
              title={`已走 ${engine.steps} 步 · 单步计步`}
            />
            <Stat
              label="剩余"
              value={String(remaining)}
              testId="pegs"
              title={`剩余 ${remaining} 枚 · 初始 ${variant.pegs} 枚 · 目标 ${variant.par} 枚`}
              attrs={{ 'data-remaining': String(remaining), 'data-par': String(variant.par) }}
            />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
            <Stat
              label="最佳"
              value={best ? `${best.bestRemaining}枚` : '—'}
              testId="best"
              title={
                best
                  ? `本模式最佳：剩余 ${best.bestRemaining} 枚（${best.bestMoves} 步）· ${formatTime(best.bestTimeMs)} · 完成 ${best.plays} 局 · 天才 ${best.perfects} 次`
                  : '本模式还没有完成记录'
              }
              attrs={
                best
                  ? {
                      'data-best-remaining': String(best.bestRemaining),
                      'data-best-time': String(best.bestTimeMs),
                    }
                  : {}
              }
            />
          </div>
        </header>

        <main ref={wrapRef} className="ps-board-wrap">
          <div
            className={`ps-board${paused ? ' is-paused' : ''}${engine.status === 'ended' ? ' is-ended' : ''}`}
            data-testid="board"
            data-variant={variantId}
            role="group"
            aria-label={`${variant.name}棋盘，${variant.badge}，${variant.startLabel}`}
            style={boardStyle}
          >
            <span className="ps-board-orbit" aria-hidden="true" />
            {cells}
            {hint && hintCurve && (
              <svg
                className="ps-hint-svg"
                viewBox={`0 0 ${boardPx} ${boardPx}`}
                aria-hidden="true"
                key={`hint-${hint.from}-${hint.over}-${hint.to}`}
              >
                <defs>
                  <marker
                    id="ps-hint-arrowhead"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 0 L10 5 L0 10 Z" fill="var(--ps-hint)" />
                  </marker>
                </defs>
                <circle
                  cx={hintCurve.x1}
                  cy={hintCurve.y1}
                  r={cellPx * 0.2}
                  className="ps-hint-origin"
                />
                <path d={hintCurve.d} className="ps-hint-arc" markerEnd="url(#ps-hint-arrowhead)" />
              </svg>
            )}
          </div>
        </main>

        <footer className="ps-dock">
          <p className="ps-status" data-testid="status">
            <span className={`ps-status-dot${statusDot}`} aria-hidden="true" />
            <span className="ps-status-text">{statusText}</span>
          </p>

          <div className="ps-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="ps-action"
              data-testid="undo"
              title="撤销上一步（Z）"
              onClick={handleUndo}
              disabled={paused || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="ps-action"
              data-testid="hint"
              title="提示：求解器给出走向最少剩余的下一步（H）"
              onClick={handleHint}
              disabled={paused || engine.status === 'ended'}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="ps-action"
              data-testid="reset"
              title="重置本局（R）"
              onClick={handleReset}
              disabled={paused}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div
          className={`ps-toast is-${toast.tone}`}
          data-testid="toast"
          data-tone={toast.tone}
          role="status"
          key={toast.id}
        >
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && resultVariant && (
        <div
          className="ps-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="本局结算"
        >
          {result.grade.id === 'genius' && !reducedMotion && (
            <div className="ps-confetti" aria-hidden="true">
              {CELEBRATION_PIECES.map((piece, index) => (
                <span
                  key={index}
                  className="ps-confetti-gem"
                  style={{
                    left: `${piece.left}%`,
                    top: `${piece.top}%`,
                    width: piece.size,
                    height: piece.size,
                    backgroundColor: piece.color,
                    animationDelay: `${piece.delay}s`,
                    transform: `rotate(${piece.rotate}deg)`,
                  }}
                />
              ))}
            </div>
          )}
          <div className="ps-win-card" data-grade={result.grade.id} data-tier={result.grade.tier}>
            <div className="ps-win-emblem" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="46" height="46">
                <circle
                  cx="32"
                  cy="32"
                  r="25"
                  fill="none"
                  stroke="var(--ps-accent)"
                  strokeOpacity="0.4"
                  strokeWidth="1.6"
                  strokeDasharray="3 5"
                />
                <path
                  d="M32 12 L46 28 L32 52 L18 28 Z"
                  fill="var(--ps-peg-fill)"
                  stroke="var(--ps-peg-stroke)"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path
                  d="M32 12 L32 52 M18 28 L46 28"
                  stroke="var(--ps-peg-stroke)"
                  strokeOpacity="0.45"
                  strokeWidth="1.2"
                />
                <path d="M24 26 L30 19 L33 22 L27 29 Z" fill="#ffffff" opacity="0.7" />
              </svg>
            </div>
            <p className="ps-win-kicker">
              {resultVariant.name} · {resultVariant.badge} · {resultVariant.startLabel}
            </p>
            <h2 className="ps-win-grade" data-testid="grade" data-grade-id={result.grade.id}>
              {result.grade.label} · {result.grade.title}
            </h2>
            <p className="ps-win-blurb">{result.grade.blurb}</p>
            <div className="ps-win-stats">
              <div>
                <span>剩余棋子</span>
                <strong data-testid="win-remaining">{result.remaining}</strong>
                <em>目标 {resultVariant.par} 枚</em>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-steps">{result.steps}</strong>
                <em>单步计步</em>
              </div>
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
                <em>提示 {result.hintsUsed} 次</em>
              </div>
            </div>
            <div className="ps-win-best" data-testid="win-best">
              <span>本模式最佳</span>
              <span className="ps-tabular">
                剩 {result.best.bestRemaining} 枚 · {formatTime(result.best.bestTimeMs)}
              </span>
            </div>
            {result.showRecord && (
              <div className="ps-win-record" data-testid="new-record">
                <span>★ 新纪录</span>
                <span>
                  {result.first
                    ? '首次留下成绩，创下纪录'
                    : result.newRemaining && result.newTime
                      ? '刷新最少剩余与最快用时'
                      : result.newRemaining
                        ? '刷新最少剩余棋子数'
                        : '刷新最快用时'}
                </span>
              </div>
            )}
            <div className="ps-win-actions">
              <button
                ref={replayBtnRef}
                type="button"
                className="ps-win-btn is-primary"
                data-testid="replay-btn"
                onClick={handleReplay}
              >
                再来一局
              </button>
              <button
                type="button"
                className="ps-win-btn"
                data-testid="undo-result-btn"
                onClick={handleUndo}
                disabled={!engine.canUndo}
              >
                撤销一步
              </button>
              <button
                type="button"
                className="ps-text-btn"
                data-testid="dismiss-btn"
                onClick={handleDismissResult}
              >
                查看棋盘
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
