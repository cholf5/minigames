import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './HanoiGame';
import {
  DISC_OPTIONS,
  GOAL_PEG,
  HanoiEngine,
  MAX_DISCS,
  START_PEG,
  addCleared,
  canMove,
  evaluateRecord,
  formatTime,
  optimalMoves,
  optimalSolution,
  rateRun,
  sanitizeBestRecords,
  sanitizeCleared,
  sanitizeDiscs,
  sanitizeSettings,
  tierForDiscs,
  type BestRecords,
  type DiscRecord,
  type HanoiSettings,
  type Move,
  type MoveRejection,
  type PegIndex,
  type Stars,
} from './engine';

const store = storage.game('hanoi');
const DISCS_KEY = 'discs';
const BEST_KEY = 'best';
const CLEARED_KEY = 'cleared';
const SETTINGS_KEY = 'settings';

interface DiscColor {
  a: string;
  b: string;
  c: string;
}

/** 琉璃玉盘配色：由小到大 青玉 → 天青 → 靛蓝 → 紫晶 → 绛紫 → 珊瑚 → 橙金 → 琥珀。 */
const DISC_PALETTE: readonly DiscColor[] = [
  { a: '#9ff8e6', b: '#22c7b8', c: '#0b7f80' },
  { a: '#a5e9ff', b: '#38bdf8', c: '#0369a1' },
  { a: '#b4c0ff', b: '#6d7cf5', c: '#3730a3' },
  { a: '#d0b8ff', b: '#a855f7', c: '#6b21a8' },
  { a: '#f3b0f8', b: '#d946ef', c: '#86198f' },
  { a: '#ffb1bd', b: '#fb7185', c: '#be123c' },
  { a: '#ffc58f', b: '#fb923c', c: '#c2410c' },
  { a: '#ffe590', b: '#fbbf24', c: '#b45309' },
];

const CONFETTI_COLORS = ['#34d399', '#38bdf8', '#fbbf24', '#f472b6', '#a78bfa', '#fde68a'];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 11) * 0.06,
  duration: 1.3 + ((index * 5) % 6) * 0.15,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 59) % 360,
}));

function nowMs(): number {
  return Date.now();
}

interface InitialState {
  engine: HanoiEngine;
  settings: HanoiSettings;
  best: BestRecords;
  cleared: number[];
}

function createInitialState(): InitialState {
  const discs = sanitizeDiscs(store.get<unknown>(DISCS_KEY, null));
  const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
  const best = sanitizeBestRecords(store.get<unknown>(BEST_KEY, null));
  const cleared = sanitizeCleared(store.get<unknown>(CLEARED_KEY, null));
  // Write back the cleaned values so corrupt or legacy storage is repaired on load.
  store.set(DISCS_KEY, discs);
  store.set(SETTINGS_KEY, settings);
  store.set(BEST_KEY, best);
  store.set(CLEARED_KEY, cleared);
  return { engine: new HanoiEngine(discs), settings, best, cleared };
}

interface ResultState {
  discs: number;
  moves: number;
  timeMs: number;
  hintsUsed: number;
  stars: Stars;
  optimal: number;
  record: DiscRecord;
  newMoves: boolean;
  newTime: boolean;
  recordSkipped: boolean;
  hadRecord: boolean;
}

interface ToastState {
  text: string;
  id: number;
}

interface ShakeState {
  peg: number;
  id: number;
}

function illegalText(reason: MoveRejection): string {
  switch (reason) {
    case 'larger-on-smaller':
      return '大盘不能压在小盘上 · 换一根柱子试试';
    case 'empty-source':
      return '这根柱子是空的 · 请选择有圆盘的柱子';
    case 'same-peg':
      return '请选择另一根柱子';
    case 'invalid-peg':
      return '无效的柱子';
  }
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="hn-stat" data-stat={testId}>
      <span className="hn-stat-label">{label}</span>
      <strong className="hn-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

export function HanoiApp({ controller }: { controller: PauseController }) {
  const [initial] = useState(createInitialState);
  const [engine, setEngine] = useState<HanoiEngine>(initial.engine);
  const [settings, setSettings] = useState<HanoiSettings>(initial.settings);
  const [best, setBest] = useState<BestRecords>(initial.best);
  const [cleared, setCleared] = useState<number[]>(initial.cleared);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(() => nowMs());
  const [, setTick] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [shake, setShake] = useState<ShakeState | null>(null);
  const [hintMove, setHintMove] = useState<{ from: PegIndex; to: PegIndex } | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const [demoStep, setDemoStep] = useState(0);
  const [roundDemo, setRoundDemo] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [keyboardCursor, setKeyboardCursor] = useState(false);
  const [rootSize, setRootSize] = useState({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const seq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const pegRefs = useRef<Array<HTMLButtonElement | null>>([null, null, null]);
  const engineRef = useRef(engine);
  const pausedRef = useRef(paused);
  const resultRef = useRef<ResultState | null>(null);
  const bestRef = useRef(initial.best);
  const clearedRef = useRef(initial.cleared);
  const settingsRef = useRef(initial.settings);
  const cursorRef = useRef(0);
  const demoQueueRef = useRef<Move[]>([]);
  const demoIndexRef = useRef(0);
  const demoRunningRef = useRef(false);
  const roundDemoRef = useRef(false);

  const bump = useCallback(() => {
    setTick((tick) => tick + 1);
  }, []);

  const stopDemo = useCallback(() => {
    demoRunningRef.current = false;
    setDemoRunning(false);
  }, []);

  const setResultState = useCallback((next: ResultState | null) => {
    resultRef.current = next;
    setResult(next);
  }, []);

  // Measure the root and board stage so the three pegs and discs always fit their slot.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;
    const measure = () => {
      const width = Math.floor(root.clientWidth);
      const height = Math.floor(root.clientHeight);
      setRootSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      const stageWidth = Math.floor(stage.clientWidth);
      const stageHeight = Math.floor(stage.clientHeight);
      setStageSize((prev) =>
        prev.width === stageWidth && prev.height === stageHeight
          ? prev
          : { width: stageWidth, height: stageHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Connect the toolbar pause button: the clock, demo timer and input freeze together.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      const now = nowMs();
      setClock(now);
      pausedRef.current = next;
      setPaused(next);
      const current = engineRef.current;
      if (next) current.pause(now);
      else current.resume(now);
      bump();
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, bump]);

  const clockRunning = !paused && engine.status === 'playing';

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => setClock(nowMs()), 200);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!shake) return;
    const id = window.setTimeout(() => setShake(null), 420);
    return () => window.clearTimeout(id);
  }, [shake]);

  const handleMoved = useCallback(
    (
      current: HanoiEngine,
      outcome: { from: PegIndex; to: PegIndex; disc: number; won: boolean },
      now: number,
      isDemo: boolean,
    ) => {
      setClock(now);
      setHintMove(null);
      if (outcome.won) {
        if (isDemo) {
          stopDemo();
          sound.play('win');
          seq.current += 1;
          setToast({ text: '最优解演示完成 · 点击重置开始挑战', id: seq.current });
          bump();
          return;
        }
        stopDemo();
        setToast(null);
        sound.play('win');
        const timeMs = current.elapsed(now);
        const stars = rateRun(current.discs, current.moves);
        if (roundDemoRef.current) {
          const prevRecord = bestRef.current[current.discs] ?? null;
          setResultState({
            discs: current.discs,
            moves: current.moves,
            timeMs,
            hintsUsed: current.hintsUsed,
            stars,
            optimal: current.optimal,
            record: prevRecord ?? { bestMoves: current.moves, bestTimeMs: timeMs },
            newMoves: false,
            newTime: false,
            recordSkipped: true,
            hadRecord: prevRecord !== null,
          });
          bump();
          return;
        }
        const evaluation = evaluateRecord(bestRef.current, current.discs, current.moves, timeMs);
        bestRef.current = evaluation.records;
        setBest(evaluation.records);
        store.set(BEST_KEY, evaluation.records);
        const nextCleared = addCleared(clearedRef.current, current.discs);
        clearedRef.current = nextCleared;
        setCleared(nextCleared);
        store.set(CLEARED_KEY, nextCleared);
        setResultState({
          discs: current.discs,
          moves: current.moves,
          timeMs,
          hintsUsed: current.hintsUsed,
          stars,
          optimal: current.optimal,
          record: evaluation.record,
          newMoves: evaluation.newMoves,
          newTime: evaluation.newTime,
          recordSkipped: false,
          hadRecord: evaluation.previous !== null,
        });
        bump();
        return;
      }
      if (!isDemo || current.discs <= 6 || current.moves % 3 === 0) {
        sound.play('move');
      }
      bump();
    },
    [bump, setResultState, stopDemo],
  );

  // Auto demo: play the optimal sequence move by move; pauses and unmounts clear the timer.
  useEffect(() => {
    if (!demoRunning || paused) return;
    const current = engineRef.current;
    const speed = current.discs <= 4 ? 430 : current.discs <= 6 ? 300 : 150;
    const id = window.setInterval(() => {
      if (!demoRunningRef.current) return;
      if (demoIndexRef.current >= demoQueueRef.current.length) {
        stopDemo();
        return;
      }
      const move = demoQueueRef.current[demoIndexRef.current]!;
      demoIndexRef.current += 1;
      const eng = engineRef.current;
      const now = nowMs();
      const outcome = eng.move(move.from, move.to, now);
      if (outcome.kind !== 'moved') {
        stopDemo();
        return;
      }
      setDemoStep(demoIndexRef.current);
      handleMoved(eng, outcome, now, true);
    }, speed);
    return () => window.clearInterval(id);
  }, [demoRunning, paused, handleMoved, stopDemo]);

  const startDiscs = useCallback(
    (next: number) => {
      stopDemo();
      roundDemoRef.current = false;
      setRoundDemo(false);
      const nextEngine = new HanoiEngine(next);
      engineRef.current = nextEngine;
      setEngine(nextEngine);
      store.set(DISCS_KEY, nextEngine.discs);
      setResultState(null);
      setHintMove(null);
      setShake(null);
      setToast(null);
      setDemoStep(0);
      setClock(nowMs());
      cursorRef.current = 0;
      setCursor(0);
      setKeyboardCursor(false);
      sound.play('select');
      bump();
    },
    [bump, setResultState, stopDemo],
  );

  const handleDiscs = useCallback(
    (next: number) => {
      if (pausedRef.current || resultRef.current) return;
      if (next === engineRef.current.discs) return;
      startDiscs(next);
    },
    [startDiscs],
  );

  const handlePeg = useCallback(
    (peg: number) => {
      if (pausedRef.current || resultRef.current) return;
      if (demoRunningRef.current) stopDemo();
      const current = engineRef.current;
      if (current.status !== 'playing') return;
      cursorRef.current = peg;
      setCursor(peg);
      setKeyboardCursor(false);
      const now = nowMs();
      const outcome = current.tapPeg(peg, now);
      switch (outcome.kind) {
        case 'ignored':
          return;
        case 'selected':
          setHintMove(null);
          setShake(null);
          sound.play('select');
          bump();
          return;
        case 'deselected':
          setShake(null);
          sound.play('click');
          bump();
          return;
        case 'empty': {
          sound.play('error');
          seq.current += 1;
          setShake({ peg, id: seq.current });
          seq.current += 1;
          setToast({ text: illegalText('empty-source'), id: seq.current });
          bump();
          return;
        }
        case 'illegal': {
          sound.play('error');
          seq.current += 1;
          setShake({ peg, id: seq.current });
          seq.current += 1;
          setToast({ text: illegalText(outcome.reason), id: seq.current });
          bump();
          return;
        }
        case 'moved':
          handleMoved(current, outcome, now, false);
          return;
      }
    },
    [bump, handleMoved, stopDemo],
  );

  const handleDeselect = useCallback(() => {
    if (pausedRef.current || resultRef.current) return;
    if (demoRunningRef.current) return;
    if (engineRef.current.deselect()) {
      sound.play('click');
      bump();
    }
  }, [bump]);

  const handleUndo = useCallback(() => {
    if (pausedRef.current || resultRef.current || demoRunningRef.current) return;
    const current = engineRef.current;
    if (!current.undo()) return;
    setHintMove(null);
    setShake(null);
    setToast(null);
    sound.play('click');
    setClock(nowMs());
    bump();
  }, [bump]);

  const handleHint = useCallback(() => {
    if (pausedRef.current || resultRef.current || demoRunningRef.current) return;
    const current = engineRef.current;
    if (current.status !== 'playing') return;
    const move = current.hint();
    if (!move) return;
    setHintMove({ from: move.from, to: move.to });
    setShake(null);
    sound.play('powerup');
    seq.current += 1;
    setToast({
      text: `提示：把第 ${move.from + 1} 柱的顶盘移到第 ${move.to + 1} 柱`,
      id: seq.current,
    });
    bump();
  }, [bump]);

  const handleReset = useCallback(() => {
    if (pausedRef.current) return;
    stopDemo();
    roundDemoRef.current = false;
    setRoundDemo(false);
    const current = engineRef.current;
    current.reset();
    setResultState(null);
    setHintMove(null);
    setShake(null);
    setToast(null);
    setDemoStep(0);
    setClock(nowMs());
    sound.play('click');
    bump();
  }, [bump, setResultState, stopDemo]);

  const handleDemo = useCallback(() => {
    if (pausedRef.current || resultRef.current) return;
    if (demoRunningRef.current) {
      stopDemo();
      sound.play('click');
      seq.current += 1;
      setToast({ text: '已停止演示 · 可继续手动操作（本局不计纪录）', id: seq.current });
      bump();
      return;
    }
    const current = engineRef.current;
    current.reset();
    roundDemoRef.current = true;
    setRoundDemo(true);
    demoQueueRef.current = optimalSolution(current.discs);
    demoIndexRef.current = 0;
    setDemoStep(0);
    setResultState(null);
    setHintMove(null);
    setShake(null);
    setToast(null);
    setClock(nowMs());
    demoRunningRef.current = true;
    setDemoRunning(true);
    sound.play('select');
    bump();
  }, [bump, setResultState, stopDemo]);

  const handleNextDiscs = useCallback(() => {
    if (pausedRef.current) return;
    const current = engineRef.current.discs;
    if (current < MAX_DISCS) {
      startDiscs(current + 1);
    } else {
      handleReset();
    }
  }, [handleReset, startDiscs]);

  const handleReplay = useCallback(() => {
    handleReset();
  }, [handleReset]);

  const handleDismissResult = useCallback(() => {
    sound.play('click');
    setResultState(null);
  }, [setResultState]);

  const toggleSetting = useCallback((key: keyof HanoiSettings) => {
    if (pausedRef.current) return;
    const next: HanoiSettings = { ...settingsRef.current, [key]: !settingsRef.current[key] };
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    sound.play('flip');
  }, []);

  // Keyboard: 1/2/3 tap pegs, arrows move peg focus, Z undo, H hint, R reset, Esc deselect.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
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
      if (pausedRef.current || resultRef.current) return;
      switch (event.key) {
        case '1':
        case '2':
        case '3': {
          event.preventDefault();
          handlePeg(Number(event.key) - 1);
          break;
        }
        case 'ArrowLeft':
        case 'ArrowRight': {
          event.preventDefault();
          const delta = event.key === 'ArrowLeft' ? -1 : 1;
          const next = Math.max(0, Math.min(2, cursorRef.current + delta));
          cursorRef.current = next;
          setCursor(next);
          setKeyboardCursor(true);
          pegRefs.current[next]?.focus();
          break;
        }
        case 'Escape': {
          event.preventDefault();
          handleDeselect();
          break;
        }
        case 'z':
        case 'Z':
        case 'u':
        case 'U':
          event.preventDefault();
          handleUndo();
          break;
        case 'h':
        case 'H':
          event.preventDefault();
          handleHint();
          break;
        case 'r':
        case 'R':
          event.preventDefault();
          handleReset();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePeg, handleDeselect, handleUndo, handleHint, handleReset]);

  // ---- derived view state ---------------------------------------------------

  const discs = engine.discs;
  const pegs = engine.pegs;
  const selected = engine.selected;
  const status = engine.status;
  const optimal = optimalMoves(discs);
  const elapsedMs = engine.elapsed(clock);
  const bestRecord = best[discs] ?? null;
  const boardLocked = paused || (status !== 'playing' && !demoRunning);
  const actionsLocked = paused || result !== null;

  const wide =
    (rootSize.width >= 520 && rootSize.width > rootSize.height * 1.15) ||
    (rootSize.width >= 820 && rootSize.width > rootSize.height);
  const compact = rootSize.width > 0 && rootSize.width < 350;
  const short = rootSize.height > 0 && rootSize.height < 540;

  const stageW = stageSize.width > 0 ? stageSize.width : 320;
  const stageH = stageSize.height > 0 ? stageSize.height : 320;
  const boardW = Math.max(200, Math.min(Math.floor(stageW), 780));
  const boardH = Math.max(150, Math.floor(stageH));
  const pad = short ? 6 : 8;
  const baseH = discs >= 7 ? 11 : short ? 11 : 14;
  const badgeH = short ? 22 : 26;
  const gap = discs >= 7 ? 2 : 3;
  const pegW = (boardW - pad * 2) / 3;
  const usableH = Math.max(30, boardH - pad * 2 - baseH - badgeH);
  const discH = Math.max(5, Math.min(30, Math.floor((usableH - gap * (discs - 1)) / discs)));
  const maxDiscW = Math.max(30, Math.floor(pegW - 12));
  const minDiscW = Math.max(20, Math.round(maxDiscW * 0.38));
  const discWidth = (size: number): number => {
    if (discs <= 1) return maxDiscW;
    return Math.round(minDiscW + ((maxDiscW - minDiscW) * (size - 1)) / (discs - 1));
  };
  const numFont = Math.max(8, Math.min(15, Math.round(discH * 0.52)));

  const boardStyle = {
    width: boardW,
    height: boardH,
    '--hn-disc-h': `${discH}px`,
    '--hn-gap': `${gap}px`,
    '--hn-base-h': `${baseH}px`,
    '--hn-badge-h': `${badgeH}px`,
    '--hn-pad': `${pad}px`,
    '--hn-num-font': `${numFont}px`,
  } as CSSProperties;

  let statusText: string;
  let statusDot = '';
  if (paused) {
    statusText = '已暂停 · 计时与操作已锁定';
  } else if (result) {
    statusText = '通关！全部圆盘已到达终点柱';
    statusDot = ' is-done';
  } else if (demoRunning) {
    statusText = `最优解演示中 · 第 ${demoStep}/${optimal} 步`;
    statusDot = ' is-note';
  } else if (status === 'won') {
    statusText = '最优解演示完成 · 点击「重置」开始挑战';
    statusDot = ' is-done';
  } else if (selected !== null) {
    const top = pegs[selected]?.[pegs[selected]!.length - 1] ?? 0;
    statusText = `已选中第 ${selected + 1} 柱（${top} 号顶盘）· 再点一根柱子移动`;
    statusDot = ' is-warn';
  } else if (roundDemo) {
    statusText = `演示局不计纪录 · 已走 ${engine.moves} 步`;
    statusDot = ' is-note';
  } else if (engine.moves === 0) {
    statusText = '点选柱子抬起顶盘，再点另一根柱子放下';
  } else {
    const remaining = engine.remainingOptimal();
    statusText = `已走 ${engine.moves} 步 · 至少还需 ${remaining} 步到终点`;
  }

  const hintLabel = (peg: number): string => {
    if (peg === START_PEG) return '起点';
    if (peg === GOAL_PEG) return '终点';
    return '中转';
  };

  const renderPeg = (peg: number) => {
    const stack = pegs[peg] ?? [];
    const topDisc = stack.length > 0 ? stack[stack.length - 1]! : 0;
    const isSelected = selected === peg;
    const legal = selected !== null && selected !== peg && canMove(pegs, selected, peg).ok;
    const blocked = selected !== null && selected !== peg && !legal;
    const hintFrom = hintMove?.from === peg;
    const hintTo = hintMove?.to === peg;
    const showLegal = legal && settings.highlightLegal;
    const showBlocked = blocked && settings.highlightLegal;
    const classes = ['hn-peg'];
    if (isSelected) classes.push('is-selected');
    if (showLegal) classes.push('is-legal');
    if (showBlocked) classes.push('is-blocked');
    if (hintFrom) classes.push('is-hint-from');
    if (hintTo) classes.push('is-hint-to');
    if (keyboardCursor && cursor === peg) classes.push('is-cursor');

    const ariaParts = [`第 ${peg + 1} 柱（${hintLabel(peg)}）`];
    ariaParts.push(stack.length === 0 ? '空' : `顶盘 ${topDisc} 号，共 ${stack.length} 个圆盘`);
    if (isSelected) ariaParts.push('已选中');
    if (showLegal) ariaParts.push('可落子');

    return (
      <button
        key={`peg-${peg}`}
        ref={(element) => {
          pegRefs.current[peg] = element;
        }}
        type="button"
        className={classes.join(' ')}
        data-testid={`peg-${peg}`}
        data-peg={peg}
        data-count={stack.length}
        data-top={topDisc}
        data-selected={isSelected ? 'true' : 'false'}
        data-legal={legal ? 'true' : 'false'}
        data-hint={hintFrom ? 'from' : hintTo ? 'to' : 'none'}
        data-cursor={keyboardCursor && cursor === peg ? 'true' : 'false'}
        aria-label={ariaParts.join('，')}
        aria-pressed={isSelected}
        disabled={boardLocked}
        onClick={() => handlePeg(peg)}
      >
        <span className="hn-peg-head" aria-hidden="true">
          <span className="hn-peg-num">{peg + 1}</span>
          <span className="hn-peg-tag">{showLegal ? '▼ 可放' : hintLabel(peg)}</span>
        </span>
        <span className="hn-rod" aria-hidden="true" />
        <span className="hn-stack" aria-hidden="true">
          {stack.map((size, index) => {
            const isTop = index === stack.length - 1;
            const color = DISC_PALETTE[(size - 1) % DISC_PALETTE.length]!;
            const discClasses = ['hn-disc'];
            if (isTop) discClasses.push('is-top');
            if (isTop && isSelected) discClasses.push('is-lifted');
            if (isTop && (hintFrom || hintTo)) discClasses.push('is-hinted');
            const discStyle = {
              width: discWidth(size),
              '--disc-a': color.a,
              '--disc-b': color.b,
              '--disc-c': color.c,
            } as CSSProperties;
            return (
              <span
                key={size}
                className={discClasses.join(' ')}
                data-testid={`disc-${size}`}
                data-peg={peg}
                data-size={size}
                style={discStyle}
              >
                {settings.showNumbers && discH >= 12 && <span className="hn-disc-num">{size}</span>}
              </span>
            );
          })}
        </span>
        <span className="hn-base" aria-hidden="true" />
        {shake && shake.peg === peg && (
          <span key={shake.id} className="hn-flash" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <div
      ref={rootRef}
      className={`hn-root${compact ? ' is-compact' : ''}${short ? ' is-short' : ''}${wide ? ' is-wide' : ''}`}
      data-testid="hanoi-root"
      data-discs={discs}
      data-paused={paused ? 'true' : 'false'}
      data-status={status}
      data-moves={engine.moves}
      data-hints={engine.hintsUsed}
      data-selected={selected === null ? 'none' : String(selected)}
      data-demo={demoRunning ? 'true' : 'false'}
      data-round-demo={roundDemo ? 'true' : 'false'}
      data-best-moves={bestRecord ? bestRecord.bestMoves : ''}
    >
      <div className={`hn-layout${wide ? ' is-wide' : ''}`}>
        <header className="hn-hud">
          <div className="hn-title-row">
            <div className="hn-title-block">
              <h1 className="hn-title">汉诺塔</h1>
              {!compact && !wide && <span className="hn-subtitle">HANOI · 琉璃塔</span>}
            </div>
            <div className="hn-toggles" role="group" aria-label="显示选项">
              <button
                type="button"
                className={`hn-toggle${settings.showNumbers ? ' is-active' : ''}`}
                data-testid="toggle-numbers"
                aria-pressed={settings.showNumbers}
                title="显示圆盘编号"
                onClick={() => toggleSetting('showNumbers')}
                disabled={paused}
              >
                盘号
              </button>
              <button
                type="button"
                className={`hn-toggle${settings.highlightLegal ? ' is-active' : ''}`}
                data-testid="toggle-legal"
                aria-pressed={settings.highlightLegal}
                title="选中后高亮可落子的柱子"
                onClick={() => toggleSetting('highlightLegal')}
                disabled={paused}
              >
                目标
              </button>
            </div>
          </div>

          <div className="hn-discs" role="group" aria-label="选择圆盘数量">
            {DISC_OPTIONS.map((count) => {
              const tier = tierForDiscs(count);
              const done = cleared.includes(count);
              const classes = ['hn-disc-btn', `is-${tier.id}`];
              if (count === discs) classes.push('is-active');
              if (done) classes.push('is-cleared');
              return (
                <button
                  key={count}
                  type="button"
                  className={classes.join(' ')}
                  data-testid={`disc-count-${count}`}
                  data-tier={tier.id}
                  data-cleared={done ? 'true' : 'false'}
                  aria-pressed={count === discs}
                  aria-label={`${count} 盘 · ${tier.label} · 最优 ${optimalMoves(count)} 步${done ? ' · 已通关' : ''}`}
                  title={`${tier.label}：${count} 盘，最优 ${optimalMoves(count)} 步${done ? '（已通关）' : ''}`}
                  onClick={() => handleDiscs(count)}
                  disabled={paused}
                >
                  <span className="hn-disc-btn-num">{count}</span>
                  <span className="hn-disc-btn-tier">{tier.label}</span>
                  {done && (
                    <span className="hn-disc-btn-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="hn-stats">
            <Stat label="用时" value={formatTime(elapsedMs)} testId="time" />
            <Stat label="步数" value={String(engine.moves)} testId="moves" />
            <Stat label="最优" value={String(optimal)} testId="optimal" />
            <Stat label="提示" value={String(engine.hintsUsed)} testId="hints" />
          </div>

          <p className="hn-best" data-testid="best-line">
            {bestRecord ? (
              <>
                <span className="hn-best-label">{discs} 盘最佳</span>
                <span className="hn-best-value" data-testid="best-moves">
                  最少 {bestRecord.bestMoves} 步
                </span>
                <span className="hn-best-dot" aria-hidden="true">
                  ·
                </span>
                <span className="hn-best-value" data-testid="best-time">
                  最快 {formatTime(bestRecord.bestTimeMs)}
                </span>
              </>
            ) : (
              <span className="hn-best-empty">
                {discs} 盘尚无通关记录 · 最优 {optimal} 步
              </span>
            )}
          </p>
        </header>

        <main ref={stageRef} className="hn-stage">
          <div
            className={`hn-board${paused ? ' is-paused' : ''}${demoRunning ? ' is-demo' : ''}`}
            data-testid="board"
            data-discs={discs}
            role="group"
            aria-label={`汉诺塔棋盘，${discs} 个圆盘，从起点柱移到终点柱`}
            style={boardStyle}
          >
            {[0, 1, 2].map((peg) => renderPeg(peg))}
          </div>
          {paused && (
            <div className="hn-pause-overlay" data-testid="pause-overlay">
              <div className="hn-pause-chip">
                <span className="hn-pause-icon" aria-hidden="true">
                  ❚❚
                </span>
                已暂停 · 计时与操作已锁定
              </div>
            </div>
          )}
        </main>

        <footer className="hn-dock">
          <p className="hn-status" data-testid="status">
            <span className={`hn-status-dot${statusDot}`} aria-hidden="true" />
            <span className="hn-status-text">{statusText}</span>
          </p>

          <div className="hn-actions" role="group" aria-label="操作">
            <button
              type="button"
              className="hn-action"
              data-testid="undo"
              title="撤销（Z）"
              onClick={handleUndo}
              disabled={actionsLocked || demoRunning || !engine.canUndo}
            >
              <span aria-hidden="true">↶</span> 撤销
            </button>
            <button
              type="button"
              className="hn-action"
              data-testid="hint"
              title="提示下一步最优移动（H）"
              onClick={handleHint}
              disabled={actionsLocked || demoRunning || status !== 'playing'}
            >
              <span aria-hidden="true">✦</span> 提示
            </button>
            <button
              type="button"
              className="hn-action"
              data-testid="reset"
              title="重置本关（R）"
              onClick={handleReset}
              disabled={paused}
            >
              <span aria-hidden="true">⟲</span> 重置
            </button>
            <button
              type="button"
              className={`hn-action${demoRunning ? ' is-active' : ''}`}
              data-testid="demo"
              title="自动演示最优解（不计入最佳纪录）"
              aria-pressed={demoRunning}
              onClick={handleDemo}
              disabled={actionsLocked}
            >
              <span aria-hidden="true">{demoRunning ? '■' : '▶'}</span>{' '}
              {demoRunning ? '停止' : '演示'}
            </button>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="hn-toast" data-testid="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {statusText}
      </div>

      {result && (
        <div
          className="hn-win-overlay"
          data-testid="win-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
        >
          <div className="hn-confetti" aria-hidden="true">
            {CONFETTI_PIECES.map((piece, index) => (
              <span
                key={index}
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
          <div className="hn-win-card">
            <div
              className="hn-win-stars"
              data-testid="win-stars"
              data-stars={result.stars}
              aria-label={`${result.stars} 星评价`}
            >
              {[1, 2, 3].map((index) => (
                <span
                  key={index}
                  className={`hn-star${index <= result.stars ? ' is-on' : ''}`}
                  aria-hidden="true"
                >
                  ★
                </span>
              ))}
            </div>
            <h2 className="hn-win-title">
              {result.stars === 3 ? '完美通关！' : result.stars === 2 ? '通关成功！' : '完成挑战！'}
            </h2>
            <p className="hn-win-sub">
              {result.discs} 盘 · 最优 {result.optimal} 步 ·{' '}
              {result.stars === 3
                ? '每一步都与最优解一致'
                : result.stars === 2
                  ? '接近最优解，再省几步就是三星'
                  : '复盘一下，试试更少的步数'}
            </p>
            <div className="hn-win-stats">
              <div>
                <span>用时</span>
                <strong data-testid="win-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>步数</span>
                <strong data-testid="win-moves">{result.moves}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong data-testid="win-hints">{result.hintsUsed}</strong>
              </div>
            </div>
            <div className="hn-win-best" data-testid="win-best">
              <span>{result.recordSkipped && !result.hadRecord ? '演示参考' : '本盘最佳'}</span>
              <span>
                最少 {result.record.bestMoves} 步 · 最快 {formatTime(result.record.bestTimeMs)}
              </span>
            </div>
            {result.recordSkipped ? (
              <div className="hn-win-skip" data-testid="win-skip">
                演示局不计入最佳纪录 · 重置后可挑战
              </div>
            ) : (
              (result.newMoves || result.newTime) && (
                <div className="hn-win-record" data-testid="new-record">
                  {result.newMoves && <span data-testid="record-moves">★ 最少步数新纪录</span>}
                  {result.newTime && <span data-testid="record-time">★ 最快用时新纪录</span>}
                </div>
              )
            )}
            <div className="hn-win-actions">
              {result.discs < MAX_DISCS ? (
                <>
                  <button
                    type="button"
                    className="hn-win-btn is-primary"
                    data-testid="next-btn"
                    onClick={handleNextDiscs}
                  >
                    挑战 {result.discs + 1} 盘
                  </button>
                  <button
                    type="button"
                    className="hn-win-btn"
                    data-testid="replay-btn"
                    onClick={handleReplay}
                  >
                    再来一局
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="hn-win-btn is-primary"
                  data-testid="replay-btn"
                  onClick={handleReplay}
                >
                  再来一局
                </button>
              )}
              <button
                type="button"
                className="hn-text-btn"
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
