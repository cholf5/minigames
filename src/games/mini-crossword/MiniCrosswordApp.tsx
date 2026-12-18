import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './MiniCrosswordGame';
import {
  DIFFICULTY_LABELS,
  DIRECTION_LABELS,
  PROGRESS_KEY,
  activeSlot,
  activeWordCells,
  advanceCursor,
  backspace,
  checkCells,
  clearBoard,
  clearWord,
  compilePuzzle,
  createGameState,
  cycleSlot,
  elapsedMs,
  filledWhiteCount,
  focusSlot,
  formatBestTime,
  formatTime,
  getLevelRecord,
  hasEditableProgress,
  isSlotFilled,
  isSlotVerified,
  matchingLetterCells,
  moveCursor,
  nextPuzzleId,
  normalizeLetter,
  pauseClock,
  pickHintCell,
  restoreGameState,
  resumeClock,
  revealHint,
  sanitizeProgress,
  saveRunProgress,
  selectCell,
  settleSolved,
  snapshotRun,
  startPuzzleProgress,
  toggleDirection,
  totalSolvedCount,
  typeLetter,
  withHintUsed,
  type CheckScope,
  type CompiledPuzzle,
  type CrosswordProgress,
  type Difficulty,
  type GameState,
  type LevelRecord,
  type SlotInfo,
} from './engine';
import { PUZZLES } from './puzzles';
import {
  IconBackspace,
  IconCheck,
  IconCheckWord,
  IconChevron,
  IconClose,
  IconEraser,
  IconGridMark,
  IconHint,
  IconKeyboard,
  IconScan,
  IconSwap,
  IconTrophy,
} from './icons';

const store = storage.game('mini-crossword');
const COMPILED: readonly CompiledPuzzle[] = PUZZLES.map((puzzle) => compilePuzzle(puzzle));
const COMPILED_BY_ID = new Map<number, CompiledPuzzle>(
  COMPILED.map((compiled) => [compiled.def.id, compiled]),
);

const DEFAULT_NOTE = '点格子或用方向键选格，输入字母；点线索可跳到该词词首';
const KEY_ROWS: readonly string[] = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

type NoteTone = 'neutral' | 'good' | 'bad' | 'warn';

interface NoteState {
  tone: NoteTone;
  text: string;
}

interface ResultState {
  puzzleId: number;
  title: string;
  difficulty: Difficulty;
  timeMs: number;
  hintsUsed: number;
  checksUsed: number;
  newBestTime: boolean;
  newFewestHints: boolean;
  record: LevelRecord;
  nextId: number | null;
}

interface BootState {
  progress: CrosswordProgress;
  compiled: CompiledPuzzle;
  state: GameState;
  restored: boolean;
}

function createBootState(controller: PauseController): BootState {
  const raw = store.get<unknown>(PROGRESS_KEY, null);
  const progress = sanitizeProgress(raw, PUZZLES);
  const now = Date.now();
  const paused = controller.isPaused();
  let compiled = COMPILED_BY_ID.get(progress.lastPuzzleId) ?? COMPILED[0]!;
  let restored = false;
  let state: GameState;
  if (progress.currentRun) {
    const runCompiled = COMPILED_BY_ID.get(progress.currentRun.puzzleId);
    if (runCompiled) {
      compiled = runCompiled;
      state = restoreGameState(runCompiled, progress.currentRun, now, paused);
      restored = true;
    } else {
      state = createGameState(compiled, { now, paused });
    }
  } else {
    state = createGameState(compiled, { now, paused });
  }
  return { progress, compiled, state, restored };
}

function prefersTouchKeyboard(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || window.innerWidth < 700;
}

function statusText(state: GameState, platformPaused: boolean): string {
  if (state.status === 'won') return '已过关';
  if (platformPaused || state.paused) return '已暂停';
  return '作答中';
}

export function MiniCrosswordApp({ controller }: { controller: PauseController }) {
  const [boot] = useState(() => createBootState(controller));
  const [progress, setProgress] = useState<CrosswordProgress>(boot.progress);
  const progressRef = useRef(boot.progress);
  const [compiled, setCompiled] = useState<CompiledPuzzle>(boot.compiled);
  const compiledRef = useRef(boot.compiled);
  const [state, setState] = useState<GameState>(boot.state);
  const stateRef = useRef(boot.state);
  const [platformPaused, setPlatformPaused] = useState(() => controller.isPaused());
  const platformPausedRef = useRef(controller.isPaused());
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerOpenRef = useRef(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmOpenRef = useRef(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const resultRef = useRef<ResultState | null>(null);
  const [showKeyboard, setShowKeyboard] = useState(() => prefersTouchKeyboard());
  const [note, setNote] = useState<NoteState>(() => ({
    tone: 'neutral',
    text: boot.restored ? '已恢复上次进度，继续填写吧' : DEFAULT_NOTE,
  }));
  const [, setTick] = useState(0);
  const [nowMs, setNowMs] = useState(0);

  const sync = useCallback(() => {
    setNowMs(Date.now());
    setTick((value) => value + 1);
  }, []);

  const persistProgress = useCallback((next: CrosswordProgress) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  const persistRunSnapshot = useCallback(
    (targetState: GameState, targetCompiled: CompiledPuzzle, now: number) => {
      if (targetState.status !== 'playing') return;
      const run = snapshotRun(targetState, targetCompiled, now);
      persistProgress(saveRunProgress(progressRef.current, run));
    },
    [persistProgress],
  );

  const settleWin = useCallback(
    (wonState: GameState, targetCompiled: CompiledPuzzle, now: number) => {
      const outcome = settleSolved(progressRef.current, targetCompiled, wonState, now);
      persistProgress(outcome.progress);
      const nextId = nextPuzzleId(PUZZLES, targetCompiled.def.id);
      const resultData: ResultState = {
        puzzleId: targetCompiled.def.id,
        title: targetCompiled.def.title,
        difficulty: targetCompiled.def.difficulty,
        timeMs: outcome.timeMs,
        hintsUsed: outcome.hintsUsed,
        checksUsed: outcome.checksUsed,
        newBestTime: outcome.newBestTime,
        newFewestHints: outcome.newFewestHints,
        record: outcome.record,
        nextId,
      };
      resultRef.current = resultData;
      setResult(resultData);
      setNote({
        tone: 'good',
        text: `全部填对！用时 ${formatTime(outcome.timeMs)} · 提示 ${outcome.hintsUsed} 次`,
      });
      sound.play('win');
      sync();
    },
    [persistProgress, sync],
  );

  const applyState = useCallback(
    (next: GameState, now: number, persist = true) => {
      const previous = stateRef.current;
      if (next === previous) return;
      stateRef.current = next;
      setState(next);
      if (next.status === 'won' && previous.status !== 'won') {
        settleWin(next, compiledRef.current, now);
      } else if (next.status === 'playing' && persist) {
        persistRunSnapshot(next, compiledRef.current, now);
      }
      sync();
    },
    [persistRunSnapshot, settleWin, sync],
  );

  const syncClock = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing') return;
    const shouldRun =
      !platformPausedRef.current && !pickerOpenRef.current && !confirmOpenRef.current;
    const now = Date.now();
    let next = current;
    if (shouldRun && current.paused) next = resumeClock(current, now);
    else if (!shouldRun && !current.paused) next = pauseClock(current, now);
    if (next !== current) {
      stateRef.current = next;
      setState(next);
      persistRunSnapshot(next, compiledRef.current, now);
    }
  }, [persistRunSnapshot]);

  const startLevel = useCallback(
    (puzzleId: number) => {
      const target = COMPILED_BY_ID.get(puzzleId);
      if (!target) return;
      const now = Date.now();
      pickerOpenRef.current = false;
      setPickerOpen(false);
      confirmOpenRef.current = false;
      setConfirmOpen(false);
      resultRef.current = null;
      setResult(null);
      compiledRef.current = target;
      setCompiled(target);
      const nextState = createGameState(target, { now, paused: false });
      stateRef.current = nextState;
      setState(nextState);
      persistProgress(startPuzzleProgress(progressRef.current, puzzleId));
      setNote({ tone: 'neutral', text: DEFAULT_NOTE });
      syncClock();
      sound.play('select');
      sync();
    },
    [persistProgress, sync, syncClock],
  );

  const isBlockedByOverlay = useCallback(
    () => pickerOpenRef.current || confirmOpenRef.current || resultRef.current !== null,
    [],
  );

  const handleCellClick = useCallback(
    (cellIndex: number) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      const next = selectCell(current, compiledRef.current, cellIndex);
      if (next === current) return;
      sound.play(next.direction !== current.direction ? 'select' : 'tick');
      applyState(next, Date.now(), true);
    },
    [applyState, isBlockedByOverlay],
  );

  const handleClueClick = useCallback(
    (slotIndex: number) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      const next = focusSlot(current, compiledRef.current, slotIndex);
      if (next === current) return;
      sound.play('select');
      applyState(next, Date.now(), true);
    },
    [applyState, isBlockedByOverlay],
  );

  const handleLetter = useCallback(
    (raw: string) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      if (current.revealed.includes(current.cursor)) {
        const letter = normalizeLetter(raw);
        const revealedLetter = compiledRef.current.solution[current.cursor] ?? '';
        if (letter !== null && letter === revealedLetter) {
          // 输入的就是提示字母：不覆盖锁定格，直接前进到本词下一个可编辑格。
          const moved = advanceCursor(current, compiledRef.current);
          if (moved !== current) applyState(moved, Date.now(), true);
          sound.play('tick');
          return;
        }
        setNote({
          tone: 'warn',
          text: `这一格是提示揭示的字母「${revealedLetter}」，换一格继续填吧`,
        });
        sound.play('click');
        sync();
        return;
      }
      const now = Date.now();
      const next = typeLetter(current, compiledRef.current, raw, now);
      if (next === current) return;
      if (next.status !== 'won') {
        setNote({ tone: 'neutral', text: DEFAULT_NOTE });
        sound.play('tick');
      }
      applyState(next, now, true);
    },
    [applyState, isBlockedByOverlay, sync],
  );

  const handleBackspace = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
    const next = backspace(current, compiledRef.current);
    if (next === current) return;
    setNote({ tone: 'neutral', text: DEFAULT_NOTE });
    sound.play('click');
    applyState(next, Date.now(), true);
  }, [applyState, isBlockedByOverlay]);

  const handleMove = useCallback(
    (dr: number, dc: number) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      const next = moveCursor(current, compiledRef.current, dr, dc);
      if (next === current) return;
      sound.play('tick');
      applyState(next, Date.now(), true);
    },
    [applyState, isBlockedByOverlay],
  );

  const handleToggleDirection = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
    const next = toggleDirection(current, compiledRef.current);
    if (next === current) return;
    sound.play('select');
    applyState(next, Date.now(), true);
  }, [applyState, isBlockedByOverlay]);

  const handleCycleSlot = useCallback(
    (step: number) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      const next = cycleSlot(current, compiledRef.current, step);
      if (next === current) return;
      sound.play('select');
      applyState(next, Date.now(), true);
    },
    [applyState, isBlockedByOverlay],
  );

  const handleCheck = useCallback(
    (scope: CheckScope) => {
      const current = stateRef.current;
      if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
      const compiledNow = compiledRef.current;
      const next = checkCells(current, compiledNow, scope);
      if (next === current) {
        setNote({
          tone: 'warn',
          text:
            scope === 'word'
              ? '本词还没有填写字母，先填几个再检查吧'
              : '棋盘还是空的，先填几个字母再检查吧',
        });
        sound.play('click');
        sync();
        return;
      }
      const check = next.lastCheck;
      if (!check) return;
      const label = scope === 'word' ? '本词检查' : '全盘检查';
      if (check.wrong.length > 0) {
        setNote({
          tone: 'bad',
          text: `${label}：发现 ${check.wrong.length} 处错误（已标红），再想想～`,
        });
        sound.play('error');
      } else if (check.complete) {
        setNote({ tone: 'good', text: `${label}：完全正确！` });
        sound.play('match');
      } else {
        const total =
          scope === 'word'
            ? (activeSlot(current, compiledNow)?.length ?? 0)
            : compiledNow.whiteCells.length;
        const remaining = Math.max(0, total - check.checked.length);
        setNote({
          tone: 'good',
          text: `${label}：已填字母全部正确，还有 ${remaining} 格未填`,
        });
        sound.play('tick');
      }
      applyState(next, Date.now(), true);
    },
    [applyState, isBlockedByOverlay, sync],
  );

  const handleHint = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
    const compiledNow = compiledRef.current;
    const target = pickHintCell(current, compiledNow);
    if (target === null) {
      setNote({ tone: 'neutral', text: '已经没有需要提示的格子啦' });
      sound.play('click');
      sync();
      return;
    }
    const now = Date.now();
    const next = revealHint(current, compiledNow, now);
    if (next === current) return;
    persistProgress(withHintUsed(progressRef.current));
    const row = Math.floor(target / compiledNow.size) + 1;
    const col = (target % compiledNow.size) + 1;
    const letter = compiledNow.solution[target] ?? '';
    if (next.status !== 'won') {
      setNote({
        tone: 'good',
        text: `提示：第 ${row} 行第 ${col} 列是「${letter}」（本局第 ${next.hintsUsed} 次提示）`,
      });
      sound.play('powerup');
    }
    applyState(next, now, true);
  }, [applyState, isBlockedByOverlay, persistProgress, sync]);

  const handleClearWord = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
    const next = clearWord(current, compiledRef.current);
    if (next === current) {
      setNote({ tone: 'neutral', text: '本词没有可清空的字母' });
      sound.play('click');
      sync();
      return;
    }
    setNote({ tone: 'neutral', text: '已清空当前词（提示揭示的字母会保留）' });
    sound.play('clear');
    applyState(next, Date.now(), true);
  }, [applyState, isBlockedByOverlay, sync]);

  const handleClearAllClick = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'playing' || current.paused || isBlockedByOverlay()) return;
    if (!hasEditableProgress(current, compiledRef.current)) {
      setNote({ tone: 'neutral', text: '棋盘本来就是空的' });
      sound.play('click');
      sync();
      return;
    }
    confirmOpenRef.current = true;
    setConfirmOpen(true);
    syncClock();
    sound.play('click');
    sync();
  }, [isBlockedByOverlay, sync, syncClock]);

  const closeConfirm = useCallback(() => {
    confirmOpenRef.current = false;
    setConfirmOpen(false);
    syncClock();
    sync();
  }, [sync, syncClock]);

  const cancelConfirm = useCallback(() => {
    closeConfirm();
    sound.play('click');
  }, [closeConfirm]);

  const confirmClearAll = useCallback(() => {
    closeConfirm();
    const current = stateRef.current;
    const next = clearBoard(current, compiledRef.current);
    if (next !== current) {
      applyState(next, Date.now(), true);
      setNote({ tone: 'neutral', text: '已清空整盘（提示揭示的字母会保留）' });
      sound.play('clear');
    } else {
      sound.play('click');
    }
    sync();
  }, [applyState, closeConfirm, sync]);

  const openPicker = useCallback(() => {
    pickerOpenRef.current = true;
    setPickerOpen(true);
    syncClock();
    sound.play('click');
    sync();
  }, [sync, syncClock]);

  const closePicker = useCallback(() => {
    pickerOpenRef.current = false;
    setPickerOpen(false);
    syncClock();
    sound.play('click');
    sync();
  }, [sync, syncClock]);

  const pickLevel = useCallback(
    (puzzleId: number) => {
      if (puzzleId === compiledRef.current.def.id && stateRef.current.status === 'playing') {
        closePicker();
        return;
      }
      startLevel(puzzleId);
    },
    [closePicker, startLevel],
  );

  const handleReplay = useCallback(() => {
    startLevel(compiledRef.current.def.id);
  }, [startLevel]);

  const handleReplayFromPicker = useCallback(() => {
    startLevel(compiledRef.current.def.id);
  }, [startLevel]);

  const handleNext = useCallback(() => {
    const nextId = nextPuzzleId(PUZZLES, compiledRef.current.def.id);
    if (nextId !== null) startLevel(nextId);
  }, [startLevel]);

  const dismissResult = useCallback(() => {
    resultRef.current = null;
    setResult(null);
    sound.play('click');
    sync();
  }, [sync]);

  const toggleKeyboard = useCallback(() => {
    setShowKeyboard((value) => !value);
    sound.play('click');
  }, []);

  // 平台暂停/恢复：冻结或恢复计时与输入。
  useEffect(() => {
    const apply = (isPaused: boolean) => {
      platformPausedRef.current = isPaused;
      setPlatformPaused(isPaused);
      syncClock();
      sync();
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, sync, syncClock]);

  // 计时器：运行中每 250ms 刷新显示，每 1s 把用时写入进度。
  const clockRunning = state.status === 'playing' && !state.paused;
  useEffect(() => {
    if (!clockRunning) return;
    const tickId = window.setInterval(() => sync(), 250);
    const saveId = window.setInterval(() => {
      const current = stateRef.current;
      if (current.status === 'playing' && !current.paused) {
        persistRunSnapshot(current, compiledRef.current, Date.now());
      }
    }, 1000);
    return () => {
      window.clearInterval(tickId);
      window.clearInterval(saveId);
    };
  }, [clockRunning, persistRunSnapshot, sync]);

  // 物理键盘：A–Z 输入、Backspace 删除、方向键移动、空格换向、Tab/Enter 下一词。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (resultRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          dismissResult();
        }
        return;
      }
      if (pickerOpenRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closePicker();
        }
        return;
      }
      if (confirmOpenRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelConfirm();
        }
        return;
      }
      if (platformPausedRef.current) return;
      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        handleLetter(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        handleBackspace();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        handleMove(-1, 0);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        handleMove(1, 0);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleMove(0, -1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleMove(0, 1);
      } else if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault();
        handleToggleDirection();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        handleCycleSlot(1);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        handleCycleSlot(event.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cancelConfirm,
    closePicker,
    dismissResult,
    handleBackspace,
    handleCycleSlot,
    handleLetter,
    handleMove,
    handleToggleDirection,
  ]);

  // 离开页面 / 刷新 / 卸载前保存当前对局，确保刷新后能接着填。
  useEffect(() => {
    const saveNow = () => {
      const current = stateRef.current;
      if (current.status !== 'playing') return;
      const run = snapshotRun(current, compiledRef.current, Date.now());
      const nextProgress = saveRunProgress(progressRef.current, run);
      progressRef.current = nextProgress;
      store.set(PROGRESS_KEY, nextProgress);
    };
    const onPageHide = () => saveNow();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      saveNow();
    };
  }, []);

  const record = getLevelRecord(progress, compiled.def.id);
  const elapsed = elapsedMs(state, nowMs);
  const slot = activeSlot(state, compiled);
  const activeSlotIndex = slot?.index ?? -1;
  const activeCells = new Set(activeWordCells(state, compiled));
  const matchingCells = new Set(matchingLetterCells(state, compiled));
  const wrongCells = new Set(state.lastCheck?.wrong ?? []);
  const checkedCells = new Set(state.lastCheck?.checked ?? []);
  const filled = filledWhiteCount(state, compiled);
  const totalWhite = compiled.whiteCells.length;
  const editableProgress = hasEditableProgress(state, compiled);
  const active = state.status === 'playing' && !state.paused && !platformPaused;
  const activeHasEditable =
    slot !== null &&
    slot.cells.some(
      (cellIndex) => !state.revealed.includes(cellIndex) && (state.entries[cellIndex] ?? '') !== '',
    );
  const solvedCount = totalSolvedCount(progress);
  const pickerSummary = `已通过 ${solvedCount} / ${PUZZLES.length} 题 · 累计提示 ${progress.totalHints} 次`;
  const statusLabel = statusText(state, platformPaused);

  return (
    <div
      className="mc-root"
      data-testid="mini-crossword-root"
      data-screen="play"
      data-puzzle={compiled.def.id}
      data-status={state.status}
      data-paused={state.paused ? 'true' : 'false'}
      data-platform-paused={platformPaused ? 'true' : 'false'}
      data-direction={state.direction}
    >
      <div className="mc-paper-bg" aria-hidden="true" />
      <div className="mc-shell">
        <header className="mc-top">
          <div className="mc-brand" aria-label="迷你填字">
            <span className="mc-brand-mark" aria-hidden="true">
              <IconGridMark className="mc-icon mc-icon-brand" />
            </span>
            <span className="mc-brand-text">
              <span className="mc-brand-name">迷你填字</span>
              <span className="mc-brand-sub">MINI CROSSWORD</span>
            </span>
          </div>

          <button
            type="button"
            className="mc-level-pill"
            data-testid="level-pill"
            aria-label={`第 ${compiled.def.id} 题 ${compiled.def.title}，点击打开选题`}
            onClick={openPicker}
          >
            <span className="mc-level-no">第 {compiled.def.id} 题</span>
            <span className="mc-level-title">{compiled.def.title}</span>
            <span className={`mc-tier is-${compiled.def.difficulty}`}>
              {DIFFICULTY_LABELS[compiled.def.difficulty]}
            </span>
            <IconChevron className="mc-icon mc-chevron" />
          </button>

          <div className="mc-stats" aria-label="本局数据">
            <div className="mc-stat mc-stat-time">
              <span className="mc-stat-label">时间</span>
              <b className="mc-stat-value" data-testid="clock">
                {formatTime(elapsed)}
              </b>
            </div>
            <div className="mc-stat">
              <span className="mc-stat-label">提示</span>
              <b className="mc-stat-value" data-testid="hints-used">
                {state.hintsUsed}
              </b>
            </div>
            <div className="mc-stat">
              <span className="mc-stat-label">检查</span>
              <b className="mc-stat-value" data-testid="checks-used">
                {state.checksUsed}
              </b>
            </div>
            <div className="mc-stat mc-stat-best">
              <span className="mc-stat-label">最佳</span>
              <b className="mc-stat-value" data-testid="best-time">
                {formatBestTime(record.bestTimeMs)}
              </b>
            </div>
          </div>
        </header>

        <main className="mc-main">
          <section className="mc-board-col" aria-label="填字盘与操作">
            <div className="mc-active-clue" data-testid="active-clue">
              <button
                type="button"
                className="mc-clue-nav"
                data-testid="prev-clue"
                aria-label="上一个词"
                disabled={!active}
                onClick={() => handleCycleSlot(-1)}
              >
                ‹
              </button>
              <div className="mc-active-text">
                {slot ? (
                  <>
                    <span className="mc-active-tag" data-testid="active-clue-tag">
                      {slot.number} {DIRECTION_LABELS[slot.direction]}
                    </span>
                    <span className="mc-active-def" data-testid="active-clue-text">
                      {slot.clue}
                    </span>
                  </>
                ) : (
                  <span className="mc-active-def">选择一个格子开始填写</span>
                )}
              </div>
              <button
                type="button"
                className="mc-clue-nav"
                data-testid="next-clue"
                aria-label="下一个词"
                disabled={!active}
                onClick={() => handleCycleSlot(1)}
              >
                ›
              </button>
              <button
                type="button"
                className="mc-dir-switch"
                data-testid="direction-toggle"
                aria-label={`当前${DIRECTION_LABELS[state.direction]}，点击切换方向`}
                disabled={!active}
                onClick={handleToggleDirection}
              >
                <IconSwap className="mc-icon mc-icon-xs" />
                <span>{state.direction === 'across' ? '横向' : '纵向'}</span>
              </button>
            </div>

            <div
              className="mc-board"
              data-testid="board"
              data-size={compiled.size}
              role="grid"
              aria-label={`${compiled.size} 乘 ${compiled.size} 填字盘`}
              style={{ '--mc-size': compiled.size } as CSSProperties}
            >
              {compiled.cells.map((cell) => {
                if (cell.block) {
                  return (
                    <div
                      key={cell.index}
                      className="mc-cell mc-block"
                      data-testid={`block-${cell.row}-${cell.col}`}
                      aria-hidden="true"
                    />
                  );
                }
                const isCursor = cell.index === state.cursor;
                const isWord = activeCells.has(cell.index);
                const isSame = matchingCells.has(cell.index);
                const isWrong = wrongCells.has(cell.index);
                const isVerified = checkedCells.has(cell.index) && !isWrong;
                const isRevealed = state.revealed.includes(cell.index);
                const letter = state.entries[cell.index] ?? '';
                const classes = ['mc-cell', 'mc-cell-btn'];
                if (isCursor) classes.push('is-selected');
                if (isWord) classes.push('is-word');
                if (isSame) classes.push('is-same-letter');
                if (isWrong) classes.push('is-wrong');
                if (isVerified) classes.push('is-verified');
                if (isRevealed) classes.push('is-revealed');
                if (letter) classes.push('has-letter');
                const ariaLabel = `第 ${cell.row + 1} 行第 ${cell.col + 1} 列${
                  cell.number !== null ? `，编号 ${cell.number}` : ''
                }，${letter || '空'}${isCursor ? '，当前格' : ''}${isWrong ? '，填写有误' : ''}${
                  isRevealed ? '，提示字母' : ''
                }`;
                return (
                  <button
                    key={cell.index}
                    type="button"
                    className={classes.join(' ')}
                    data-testid={`cell-${cell.row}-${cell.col}`}
                    data-index={cell.index}
                    data-letter={letter}
                    data-number={cell.number ?? undefined}
                    data-selected={isCursor ? 'true' : 'false'}
                    data-in-word={isWord ? 'true' : 'false'}
                    data-wrong={isWrong ? 'true' : 'false'}
                    data-revealed={isRevealed ? 'true' : 'false'}
                    aria-label={ariaLabel}
                    aria-pressed={isCursor}
                    onClick={() => handleCellClick(cell.index)}
                  >
                    {cell.number !== null && (
                      <span className="mc-cell-num" aria-hidden="true">
                        {cell.number}
                      </span>
                    )}
                    <span className="mc-cell-letter" aria-hidden="true">
                      {letter}
                    </span>
                    {isRevealed && <span className="mc-reveal-dot" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>

            <div className="mc-board-foot">
              <span className="mc-progress" data-testid="fill-progress">
                已填 {filled} / {totalWhite}
              </span>
              <span className="mc-status-chip" data-testid="status-label">
                {statusLabel}
              </span>
              <span className="mc-best-hints" data-testid="best-hints">
                最少提示 {record.fewestHints === null ? '--' : record.fewestHints}
              </span>
            </div>

            <p
              className={`mc-note is-${note.tone}`}
              role="status"
              aria-live="polite"
              data-testid="note"
            >
              {note.text}
            </p>

            {state.status === 'won' && !result && (
              <div className="mc-win-banner" data-testid="win-banner">
                <span className="mc-win-text">
                  <IconTrophy className="mc-icon mc-icon-xs" /> 已过关 · 用时{' '}
                  {formatTime(state.elapsedMs)}
                </span>
                <div className="mc-win-actions">
                  {nextPuzzleId(PUZZLES, compiled.def.id) !== null && (
                    <button
                      type="button"
                      className="mc-mini-primary"
                      data-testid="banner-next"
                      onClick={handleNext}
                    >
                      下一题
                    </button>
                  )}
                  <button
                    type="button"
                    className="mc-mini-btn"
                    data-testid="banner-replay"
                    onClick={handleReplay}
                  >
                    重玩本题
                  </button>
                  <button
                    type="button"
                    className="mc-mini-btn"
                    data-testid="banner-picker"
                    onClick={openPicker}
                  >
                    选题
                  </button>
                </div>
              </div>
            )}

            <div className="mc-actions" role="group" aria-label="操作按钮">
              <button
                type="button"
                className="mc-btn"
                data-testid="check-word"
                disabled={!active}
                onClick={() => handleCheck('word')}
              >
                <IconCheckWord className="mc-icon" />
                <span>检查本词</span>
              </button>
              <button
                type="button"
                className="mc-btn"
                data-testid="check-board"
                disabled={!active}
                onClick={() => handleCheck('board')}
              >
                <IconScan className="mc-icon" />
                <span>全盘检查</span>
              </button>
              <button
                type="button"
                className="mc-btn mc-btn-hint"
                data-testid="hint"
                disabled={!active}
                onClick={handleHint}
              >
                <IconHint className="mc-icon" />
                <span>提示</span>
              </button>
              <button
                type="button"
                className="mc-btn"
                data-testid="clear-word"
                disabled={!active || !activeHasEditable}
                onClick={handleClearWord}
              >
                <IconEraser className="mc-icon" />
                <span>清空本词</span>
              </button>
              <button
                type="button"
                className="mc-btn mc-btn-danger"
                data-testid="clear-board"
                disabled={!active || !editableProgress}
                onClick={handleClearAllClick}
              >
                <IconClose className="mc-icon" />
                <span>全盘清空</span>
              </button>
              <button
                type="button"
                className={`mc-btn mc-btn-kb${showKeyboard ? ' is-on' : ''}`}
                data-testid="keyboard-toggle"
                aria-pressed={showKeyboard}
                onClick={toggleKeyboard}
              >
                <IconKeyboard className="mc-icon" />
                <span>{showKeyboard ? '收起键盘' : '屏幕键盘'}</span>
              </button>
            </div>

            {showKeyboard && (
              <div
                className="mc-keyboard"
                data-testid="keyboard"
                role="group"
                aria-label="屏幕字母键盘"
              >
                {KEY_ROWS.map((row, rowIndex) => (
                  <div className="mc-krow" key={row}>
                    {row.split('').map((letter) => (
                      <button
                        key={letter}
                        type="button"
                        className="mc-key"
                        data-testid={`key-${letter}`}
                        disabled={!active}
                        aria-label={`输入字母 ${letter}`}
                        onClick={() => handleLetter(letter)}
                      >
                        {letter}
                      </button>
                    ))}
                    {rowIndex === 2 && (
                      <button
                        type="button"
                        className="mc-key mc-key-wide"
                        data-testid="key-backspace"
                        disabled={!active}
                        aria-label="退格删除"
                        onClick={handleBackspace}
                      >
                        <IconBackspace className="mc-icon mc-icon-xs" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <aside className="mc-side" aria-label="线索列表">
            <div className="mc-clues-head">
              <h2 className="mc-clues-title">线索</h2>
              <span className="mc-clues-sub">点线索跳到该词词首</span>
            </div>
            <div className="mc-clue-cols">
              {(['across', 'down'] as const).map((direction) => {
                const slots = direction === 'across' ? compiled.across : compiled.down;
                return (
                  <section
                    className="mc-clue-group"
                    key={direction}
                    aria-label={`${DIRECTION_LABELS[direction]}线索`}
                  >
                    <h3 className="mc-clue-group-title">
                      <span>{DIRECTION_LABELS[direction]}</span>
                      <small>{direction === 'across' ? 'ACROSS' : 'DOWN'}</small>
                    </h3>
                    <ul className="mc-clue-list">
                      {slots.map((item: SlotInfo) => {
                        const isActive = item.index === activeSlotIndex;
                        const filledSlot = isSlotFilled(state, item);
                        const verifiedSlot = isSlotVerified(state, item);
                        const hasWrong = item.cells.some((cellIndex) => wrongCells.has(cellIndex));
                        const classes = ['mc-clue'];
                        if (isActive) classes.push('is-active');
                        if (filledSlot) classes.push('is-filled');
                        if (verifiedSlot) classes.push('is-verified');
                        if (hasWrong) classes.push('is-wrong');
                        return (
                          <li key={item.index}>
                            <button
                              type="button"
                              className={classes.join(' ')}
                              data-testid={`clue-${item.direction}-${item.number}`}
                              data-active={isActive ? 'true' : 'false'}
                              data-filled={filledSlot ? 'true' : 'false'}
                              aria-pressed={isActive}
                              onClick={() => handleClueClick(item.index)}
                            >
                              <span className="mc-clue-no">{item.number}</span>
                              <span className="mc-clue-text">{item.clue}</span>
                              <span className="mc-clue-len" aria-label={`${item.length} 个字母`}>
                                {item.length}
                              </span>
                              {verifiedSlot ? (
                                <IconCheck className="mc-icon mc-icon-xs mc-clue-mark is-ok" />
                              ) : filledSlot ? (
                                <span className="mc-clue-mark is-filled" aria-hidden="true" />
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
            <div className="mc-side-tip">
              <span>
                <kbd>A</kbd>–<kbd>Z</kbd> 输入
              </span>
              <span>
                <kbd>空格</kbd> 横/纵
              </span>
              <span>
                <kbd>Tab</kbd> 下一词
              </span>
            </div>
          </aside>
        </main>

        <footer className="mc-foot">
          <span>
            <kbd>A</kbd>–<kbd>Z</kbd> 输入字母
          </span>
          <span>
            <kbd>⌫</kbd> 删除
          </span>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <kbd>←</kbd>
            <kbd>→</kbd> 移动
          </span>
          <span>
            <kbd>空格</kbd> 切换横/纵
          </span>
          <span>
            <kbd>Tab</kbd> / <kbd>Enter</kbd> 下一词
          </span>
        </footer>
      </div>

      {result && !pickerOpen && (
        <div
          className="mc-overlay mc-result-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="过关结算"
          data-testid="result"
          data-puzzle={result.puzzleId}
          onClick={(event) => {
            if (event.target === event.currentTarget) dismissResult();
          }}
        >
          <div className="mc-burst" aria-hidden="true">
            {Array.from({ length: 14 }, (_, index) => (
              <span key={index} className={`mc-confetti mc-confetti-${index % 7}`} />
            ))}
          </div>
          <div className="mc-modal mc-result">
            <button
              type="button"
              className="mc-modal-close"
              data-testid="result-close"
              aria-label="关闭结算并查看棋盘"
              onClick={dismissResult}
            >
              <IconClose className="mc-icon" />
            </button>
            {(result.newBestTime || result.newFewestHints) && (
              <div className="mc-record" data-testid="result-record">
                ✦{' '}
                {result.newBestTime && result.newFewestHints
                  ? '用时与提示双项新纪录'
                  : result.newBestTime
                    ? '最佳用时新纪录'
                    : '最少提示新纪录'}{' '}
                ✦
              </div>
            )}
            <span className="mc-result-tag">
              第 {result.puzzleId} 题 · {result.title} · {DIFFICULTY_LABELS[result.difficulty]}
            </span>
            <h2 className="mc-result-title" data-testid="result-title">
              全部填对！
            </h2>
            <p className="mc-result-sub">
              {result.newBestTime && result.newFewestHints
                ? '用时和提示都刷新了纪录，太厉害了！'
                : result.newBestTime
                  ? '比以往更快，横纵交叉全部吻合！'
                  : result.newFewestHints
                    ? '用了更少的提示，干净利落！'
                    : '横纵交叉全部吻合，漂亮！'}
            </p>
            <div className="mc-result-grid">
              <div>
                <span>本局用时</span>
                <b data-testid="result-time">{formatTime(result.timeMs)}</b>
              </div>
              <div>
                <span>提示次数</span>
                <b data-testid="result-hints">{result.hintsUsed}</b>
              </div>
              <div>
                <span>检查次数</span>
                <b data-testid="result-checks">{result.checksUsed}</b>
              </div>
            </div>
            <p className="mc-result-best">
              最佳用时 {formatBestTime(result.record.bestTimeMs)} · 最少提示{' '}
              {result.record.fewestHints === null ? '--' : result.record.fewestHints} 次 · 已通关{' '}
              {result.record.solvedCount} 次
            </p>
            <div className="mc-result-actions">
              {result.nextId !== null ? (
                <button
                  type="button"
                  className="mc-btn-primary"
                  data-testid="result-next"
                  autoFocus
                  onClick={handleNext}
                >
                  下一题
                </button>
              ) : (
                <button
                  type="button"
                  className="mc-btn-primary"
                  data-testid="result-replay"
                  autoFocus
                  onClick={handleReplay}
                >
                  重玩本题
                </button>
              )}
              {result.nextId !== null && (
                <button
                  type="button"
                  className="mc-btn-ghost"
                  data-testid="result-replay"
                  onClick={handleReplay}
                >
                  重玩本题
                </button>
              )}
              <button
                type="button"
                className="mc-btn-ghost"
                data-testid="result-picker"
                onClick={openPicker}
              >
                选题
              </button>
            </div>
          </div>
        </div>
      )}

      {pickerOpen && (
        <div
          className="mc-overlay mc-picker-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="选择题目"
          data-testid="picker"
          onClick={(event) => {
            if (event.target === event.currentTarget) closePicker();
          }}
        >
          <div className="mc-modal mc-picker">
            <button
              type="button"
              className="mc-modal-close"
              data-testid="picker-close"
              aria-label="关闭选题"
              onClick={closePicker}
            >
              <IconClose className="mc-icon" />
            </button>
            <header className="mc-picker-head">
              <h2 className="mc-picker-title">选择题目</h2>
              <p className="mc-picker-summary" data-testid="picker-summary">
                {pickerSummary}
              </p>
            </header>
            <div className="mc-picker-grid" data-testid="picker-grid">
              {PUZZLES.map((puzzle) => {
                const rec = getLevelRecord(progress, puzzle.id);
                const solved = rec.solvedCount > 0;
                const current = puzzle.id === compiled.def.id;
                const classes = ['mc-pick'];
                if (solved) classes.push('is-solved');
                if (current) classes.push('is-current');
                return (
                  <button
                    key={puzzle.id}
                    type="button"
                    className={classes.join(' ')}
                    data-testid={`picker-item-${puzzle.id}`}
                    data-solved={solved ? 'true' : 'false'}
                    data-current={current ? 'true' : 'false'}
                    onClick={() => pickLevel(puzzle.id)}
                  >
                    <span className="mc-pick-top">
                      <span className="mc-pick-no">第 {puzzle.id} 题</span>
                      <span className={`mc-tier is-${puzzle.difficulty}`}>
                        {DIFFICULTY_LABELS[puzzle.difficulty]}
                      </span>
                    </span>
                    <span className="mc-pick-title">{puzzle.title}</span>
                    <span className="mc-pick-meta" data-testid={`picker-meta-${puzzle.id}`}>
                      {solved
                        ? `最佳 ${formatBestTime(rec.bestTimeMs)} · 最少提示 ${rec.fewestHints ?? '--'}`
                        : '尚未通过'}
                    </span>
                    <span className="mc-pick-badges">
                      {solved && (
                        <span className="mc-pick-badge is-solved">
                          <IconCheck className="mc-icon mc-icon-xs" /> 已通过
                        </span>
                      )}
                      {current && <span className="mc-pick-badge is-current">当前</span>}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mc-picker-foot">
              <p className="mc-picker-tip">
                切换题目会放弃当前未完成的填写；已通过题目的最佳用时与最少提示会保留。
              </p>
              <button
                type="button"
                className="mc-mini-btn"
                data-testid="picker-replay"
                onClick={handleReplayFromPicker}
              >
                重玩当前题目
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div
          className="mc-overlay mc-confirm-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="确认清空全盘"
          data-testid="confirm-clear"
          onClick={(event) => {
            if (event.target === event.currentTarget) cancelConfirm();
          }}
        >
          <div className="mc-modal mc-confirm">
            <span className="mc-confirm-icon" aria-hidden="true">
              <IconEraser className="mc-icon mc-icon-lg" />
            </span>
            <h2 className="mc-confirm-title">清空整盘？</h2>
            <p className="mc-confirm-text">
              所有已填写的字母都会被清除，提示揭示的字母会保留。计时会从当前用时继续。
            </p>
            <div className="mc-result-actions">
              <button
                type="button"
                className="mc-btn-primary is-danger"
                data-testid="confirm-clear-yes"
                autoFocus
                onClick={confirmClearAll}
              >
                确认清空
              </button>
              <button
                type="button"
                className="mc-btn-ghost"
                data-testid="confirm-clear-no"
                onClick={cancelConfirm}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
