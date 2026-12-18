import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SpellingBeeGame';
import {
  LEVELS,
  MAX_ATTEMPT_LENGTH,
  MIN_WORD_LENGTH,
  TIMED_SECONDS,
  SpellingBeeEngine,
  clearRunRecord,
  countCompletedLevels,
  countPassedLevels,
  getLevel,
  getLevelRecord,
  isLevelUnlocked,
  isNewBest,
  isPangram,
  levelTierLabel,
  nextLevelId,
  sanitizeProgress,
  sanitizeSettings,
  settleTimedRun,
  syncFreeProgress,
  withLastLevelId,
  withLevelRecord,
  type HintClue,
  type LevelDef,
  type LevelRecord,
  type ModeId,
  type SpellingBeeProgress,
  type SpellingBeeSettings,
  type SubmitOutcome,
} from './engine';
import {
  IconBackspace,
  IconBeeMark,
  IconCheck,
  IconChevron,
  IconClear,
  IconClose,
  IconHint,
  IconLock,
  IconNext,
  IconShuffle,
  IconTrophy,
} from './icons';

const store = storage.game('spelling-bee');
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';
const LOW_TIME_MS = 20_000;
const DEFAULT_NOTE = '点击蜂巢字母或直接敲键盘拼词；至少 4 个字母，且必须包含金色中心字母';
const TIMED_NOTE = '限时冲刺：在倒计时结束前达到目标分即过关';
const PLAY_NOTE = '继续拼词，按 Enter 提交';

type NoteTone = 'neutral' | 'good' | 'bad' | 'warn';

interface NoteState {
  tone: NoteTone;
  text: string;
}

interface AcceptedFlash {
  seq: number;
  word: string;
  points: number;
  pangram: boolean;
}

type ResultStatus = 'won' | 'complete' | 'timeout';

interface ResultState {
  status: ResultStatus;
  levelId: number;
  mode: ModeId;
  score: number;
  foundCount: number;
  totalWords: number;
  pangramCount: number;
  newRecord: boolean;
  nextId: number | null;
  durationMs: number;
}

interface BootState {
  progress: SpellingBeeProgress;
  settings: SpellingBeeSettings;
  engine: SpellingBeeEngine | null;
  baseline: number;
  result: ResultState | null;
}

const MODE_OPTIONS: ReadonlyArray<{ id: ModeId; label: string; meta: string }> = [
  { id: 'free', label: '自由模式', meta: '不限时 · 慢慢找词，进度自动保存' },
  { id: 'timed', label: '限时冲刺', meta: `每局 ${TIMED_SECONDS / 60} 分钟 · 达到目标分即过关` },
];

const HEX_SLOTS: ReadonlyArray<{ left: number; top: number }> = [
  { left: 33.333, top: 20 },
  { left: 66.667, top: 20 },
  { left: 83.333, top: 50 },
  { left: 66.667, top: 80 },
  { left: 33.333, top: 80 },
  { left: 16.667, top: 50 },
];

function loadProgress(): SpellingBeeProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
}

function loadSettings(): SpellingBeeSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function defaultNote(mode: ModeId): string {
  return mode === 'timed' ? TIMED_NOTE : DEFAULT_NOTE;
}

function makeFreeEngine(level: LevelDef, record: LevelRecord): SpellingBeeEngine {
  // `passed` 由已找到单词的得分自然推导：已过关并继续找词时得分必然不低于目标分，
  // 刷新后不会重复弹出过关；重玩本关清空单词后再达标则会重新结算。
  return new SpellingBeeEngine({
    level,
    mode: 'free',
    found: record.found,
    hintsUsed: record.hintsUsed,
    hintClues: record.hintClues,
  });
}

function buildResult(engine: SpellingBeeEngine, newRecord: boolean): ResultState {
  const status: ResultStatus =
    engine.status === 'complete' ? 'complete' : engine.status === 'timeout' ? 'timeout' : 'won';
  return {
    status,
    levelId: engine.level.id,
    mode: engine.mode,
    score: engine.score,
    foundCount: engine.foundCount,
    totalWords: engine.totalWords,
    pangramCount: engine.pangramsFound,
    newRecord,
    nextId: engine.passed ? nextLevelId(engine.level.id) : null,
    durationMs: engine.mode === 'timed' ? engine.elapsedMs : 0,
  };
}

function bootState(controller: PauseController): BootState {
  const progress = loadProgress();
  const settings = loadSettings();
  if (settings.mode === 'free' && progress.lastLevelId !== null) {
    const level = getLevel(progress.lastLevelId);
    if (level) {
      const record = getLevelRecord(progress, level.id);
      const engine = makeFreeEngine(level, record);
      const now = Date.now();
      engine.begin(now);
      if (controller.isPaused()) engine.pause(now);
      const result = engine.status === 'complete' ? buildResult(engine, false) : null;
      return { progress, settings, engine, baseline: record.bestFree, result };
    }
  }
  return { progress, settings, engine: null, baseline: 0, result: null };
}

type RejectedOutcome = Extract<SubmitOutcome, { kind: 'rejected' }>;

function rejectMessage(outcome: RejectedOutcome): string {
  switch (outcome.reason) {
    case 'too-short':
      return `「${outcome.word}」只有 ${outcome.length} 个字母，至少需要 ${outcome.minLength} 个`;
    case 'missing-center':
      return `「${outcome.word}」缺少金色的中心字母 ${outcome.center}`;
    case 'bad-letters':
      return `「${outcome.word}」含有蜂巢外的字母：${outcome.letters.join('、')}`;
    case 'not-in-list':
      return `「${outcome.word}」不在本关词表里`;
    case 'duplicate':
      return `「${outcome.word}」已经找到过啦，${outcome.points} 分已计入`;
  }
}

function Stat({
  label,
  value,
  suffix,
  tone,
  testId,
}: {
  label: string;
  value: string;
  suffix?: string;
  tone: 'score' | 'found' | 'best';
  testId: string;
}) {
  return (
    <div className={`sb-stat sb-stat-${tone}`}>
      <span className="sb-stat-label">{label}</span>
      <b className="sb-stat-value" data-testid={testId}>
        {value}
        {suffix && <small>{suffix}</small>}
      </b>
    </div>
  );
}

function TimerBar({
  remainingMs,
  budgetMs,
  low,
}: {
  remainingMs: number;
  budgetMs: number;
  low: boolean;
}) {
  const ratio = Math.max(0, Math.min(1, remainingMs / Math.max(1, budgetMs)));
  return (
    <div className={`sb-timer${low ? ' is-low' : ''}`} data-testid="timer">
      <div className="sb-timer-head">
        <span className="sb-timer-label">剩余时间</span>
        <strong className="sb-timer-clock" data-testid="clock">
          {formatClock(remainingMs)}
        </strong>
      </div>
      <div
        className="sb-timer-track"
        role="progressbar"
        aria-label="剩余时间"
        aria-valuemin={0}
        aria-valuemax={budgetMs}
        aria-valuenow={Math.max(0, Math.round(remainingMs))}
      >
        <div className="sb-timer-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

function HexHive({
  center,
  outer,
  onPick,
  disabled,
}: {
  center: string;
  outer: readonly string[];
  onPick: (letter: string) => void;
  disabled: boolean;
}) {
  return (
    <div
      className="sb-hive"
      role="group"
      aria-label={`蜂巢字母：金色中心字母 ${center} 必须使用`}
      data-testid="hive"
    >
      <div className="sb-hive-inner">
        <div className="sb-hex-pos sb-hex-center" style={{ left: '50%', top: '50%' }}>
          <div className="sb-hex-wrap">
            <button
              type="button"
              className="sb-hex sb-hex-gold"
              data-testid={`hex-${center}`}
              aria-label={`中心字母 ${center}，点击输入`}
              disabled={disabled}
              onClick={() => onPick(center)}
            >
              <span>{center}</span>
            </button>
          </div>
        </div>
        {outer.map((letter, index) => {
          const slot = HEX_SLOTS[index] ?? HEX_SLOTS[0]!;
          return (
            <div
              key={letter}
              className="sb-hex-pos sb-hex-outer"
              style={{ left: `${slot.left}%`, top: `${slot.top}%` }}
            >
              <div className="sb-hex-wrap">
                <button
                  type="button"
                  className="sb-hex"
                  data-testid={`hex-${letter}`}
                  aria-label={`字母 ${letter}，点击输入`}
                  disabled={disabled}
                  onClick={() => onPick(letter)}
                >
                  <span>{letter}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LevelPicker({
  overlay,
  progress,
  mode,
  activeLevelId,
  onModeChange,
  onSelect,
  onClose,
}: {
  overlay: boolean;
  progress: SpellingBeeProgress;
  mode: ModeId;
  activeLevelId: number | null;
  onModeChange: (mode: ModeId) => void;
  onSelect: (levelId: number) => void;
  onClose: () => void;
}) {
  const passed = countPassedLevels(progress);
  const completed = countCompletedLevels(progress);
  return (
    <div
      className={overlay ? 'sb-overlay sb-picker-overlay' : 'sb-select-screen'}
      data-testid="level-picker"
      data-overlay={overlay ? 'true' : 'false'}
      role={overlay ? 'dialog' : undefined}
      aria-modal={overlay ? true : undefined}
      aria-label={overlay ? '选择关卡' : undefined}
    >
      <div className={overlay ? 'sb-modal sb-picker' : 'sb-picker sb-select-panel'}>
        {overlay && (
          <button
            type="button"
            className="sb-close"
            data-testid="picker-close"
            aria-label="关闭选关，返回当前关卡"
            onClick={onClose}
          >
            <IconClose className="sb-icon" />
          </button>
        )}

        <header className="sb-select-hero">
          <span className="sb-hero-mark" aria-hidden="true">
            <IconBeeMark className="sb-hero-bee" />
          </span>
          <div>
            <h1 className="sb-title">{overlay ? '选择关卡' : '拼词挑战'}</h1>
            <p className="sb-tagline">
              {overlay
                ? '切换玩法模式，或挑一关继续拼词。'
                : '七枚蜂巢字母，拼出藏在里面的英文单词。'}
            </p>
          </div>
        </header>

        <ul className="sb-rules">
          <li>
            <b>4 个字母起</b>，每个词都必须用上<span className="sb-gold-text">金色中心字母</span>
          </li>
          <li>蜂巢里的 7 个字母可以重复使用，但不能用其它字母</li>
          <li>
            用齐全部 7 个字母的<b>全字母词</b>额外 +3～7 分
          </li>
          <li>达到目标分即过关并解锁下一关；找齐全部单词获得「全收集」标记</li>
        </ul>

        <div className="sb-modes" role="group" aria-label="玩法模式">
          {MODE_OPTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`sb-mode${mode === item.id ? ' is-active' : ''}`}
              aria-pressed={mode === item.id}
              data-testid={`mode-${item.id}`}
              onClick={() => onModeChange(item.id)}
            >
              <span className="sb-mode-name">{item.label}</span>
              <span className="sb-mode-meta">{item.meta}</span>
            </button>
          ))}
        </div>

        <div className="sb-select-summary">
          <span className="sb-summary-count" data-testid="progress-summary">
            已通过 <b>{passed}</b> / {LEVELS.length} 关 · 全收集 <b>{completed}</b> 关
          </span>
          <span className="sb-summary-tip">
            {mode === 'timed'
              ? `限时模式每局 ${TIMED_SECONDS / 60} 分钟、从零开始，进行中的倒计时不会跨刷新保留`
              : '自由模式会自动保存已找到的单词与提示，刷新后接着拼'}
          </span>
        </div>

        <div className="sb-levels" data-testid="level-grid">
          {LEVELS.map((level) => {
            const record = getLevelRecord(progress, level.id);
            const unlocked = isLevelUnlocked(progress, level.id);
            const best = mode === 'free' ? record.bestFree : record.bestTimed;
            const letters = [level.center, ...level.outer];
            const classes = ['sb-level'];
            if (!unlocked) classes.push('is-locked');
            if (record.passed) classes.push('is-passed');
            if (record.completed) classes.push('is-complete');
            if (level.id === activeLevelId) classes.push('is-current');
            return (
              <button
                key={level.id}
                type="button"
                className={classes.join(' ')}
                disabled={!unlocked}
                data-testid={`level-card-${level.id}`}
                data-unlocked={unlocked ? 'true' : 'false'}
                data-passed={record.passed ? 'true' : 'false'}
                aria-label={`第 ${level.id} 关 ${level.title}${unlocked ? '' : '，尚未解锁'}`}
                onClick={() => onSelect(level.id)}
              >
                <span className="sb-level-top">
                  <span className="sb-level-no">第 {level.id} 关</span>
                  <span className="sb-level-tier">{levelTierLabel(level.id)}</span>
                </span>
                <span className="sb-level-title">{level.title}</span>
                <span className="sb-level-letters" aria-hidden="true">
                  {letters.map((letter, index) => (
                    <i key={letter} className={index === 0 ? 'is-gold' : undefined}>
                      {letter}
                    </i>
                  ))}
                </span>
                <span className="sb-level-foot">
                  {unlocked ? (
                    <>
                      {record.passed && (
                        <span className="sb-badge sb-badge-passed">
                          <IconCheck className="sb-icon-xs" />
                          已过关
                        </span>
                      )}
                      {record.completed && (
                        <span className="sb-badge sb-badge-complete">全收集</span>
                      )}
                      <span className="sb-level-best" data-testid={`level-best-${level.id}`}>
                        最佳 {best}
                      </span>
                    </>
                  ) : (
                    <span className="sb-badge sb-badge-locked">
                      <IconLock className="sb-icon-xs" />
                      通过上一关解锁
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 拼词挑战：蜂巢拼词的原创实现，所有规则状态都在纯引擎里，这里负责渲染与交互。 */
export function SpellingBeeApp({ controller }: { controller: PauseController }) {
  const [boot] = useState(() => bootState(controller));
  const [progress, setProgress] = useState<SpellingBeeProgress>(boot.progress);
  const progressRef = useRef(boot.progress);
  const [mode, setMode] = useState<ModeId>(boot.settings.mode);
  const modeRef = useRef(boot.settings.mode);
  const [engine, setEngine] = useState<SpellingBeeEngine | null>(boot.engine);
  const engineRef = useRef<SpellingBeeEngine | null>(boot.engine);
  const baselineRef = useRef(boot.baseline);
  const settledRef = useRef<SpellingBeeEngine | null>(null);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerOpenRef = useRef(false);
  const [result, setResult] = useState<ResultState | null>(boot.result);
  const [, setTick] = useState(0);
  const [note, setNote] = useState<NoteState>(() => ({
    tone: 'neutral',
    text: defaultNote(boot.engine?.mode ?? boot.settings.mode),
  }));
  const [acceptedFlash, setAcceptedFlash] = useState<AcceptedFlash | null>(null);
  const [shakeSeq, setShakeSeq] = useState(0);
  const flashSeqRef = useRef(0);

  const sync = useCallback(() => setTick((value) => value + 1), []);

  const commitProgress = useCallback((next: SpellingBeeProgress) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  const commitSettings = useCallback((next: SpellingBeeSettings) => {
    modeRef.current = next.mode;
    setMode(next.mode);
    store.set(SETTINGS_KEY, next);
  }, []);

  const persistFreeRun = useCallback(
    (target: SpellingBeeEngine) => {
      if (target.mode !== 'free') return;
      const record = getLevelRecord(progressRef.current, target.level.id);
      const nextRecord = syncFreeProgress(record, target.level, {
        found: target.foundWords,
        hintsUsed: target.hintsUsed,
        hintClues: target.hintClues,
        passed: target.passed,
        completed: target.allFound,
      });
      commitProgress(withLevelRecord(progressRef.current, target.level.id, nextRecord));
    },
    [commitProgress],
  );

  const settleRound = useCallback(
    (target: SpellingBeeEngine) => {
      if (settledRef.current === target) return;
      const status = target.status;
      if (status !== 'won' && status !== 'complete' && status !== 'timeout') return;
      settledRef.current = target;

      let newRecord = false;
      if (target.mode === 'timed') {
        const record = getLevelRecord(progressRef.current, target.level.id);
        const outcome = settleTimedRun(record, {
          score: target.score,
          passed: target.passed,
          completed: target.allFound,
        });
        commitProgress(withLevelRecord(progressRef.current, target.level.id, outcome.record));
        newRecord = outcome.newRecord;
      } else if (status === 'won' || status === 'complete') {
        newRecord = isNewBest(target.score, baselineRef.current);
      }

      setAcceptedFlash(null);
      setResult(buildResult(target, newRecord));
      sound.play(status === 'timeout' ? 'lose' : 'win');
      if (status === 'timeout') {
        setNote({ tone: 'bad', text: '时间到！本局已结算，可以再试一次或回到选关' });
      } else if (status === 'complete') {
        setNote({ tone: 'good', text: '太棒了，本关全部单词都找到了！' });
      } else {
        setNote({ tone: 'good', text: '过关！继续找词，或前往下一关' });
      }
      sync();
    },
    [commitProgress, sync],
  );

  const startLevel = useCallback(
    (levelId: number, forcedMode?: ModeId) => {
      const level = getLevel(levelId);
      if (!level) return;
      const nextMode = forcedMode ?? modeRef.current;
      const now = Date.now();
      const record = getLevelRecord(progressRef.current, level.id);
      let next: SpellingBeeEngine;
      if (nextMode === 'free') {
        next = makeFreeEngine(level, record);
        baselineRef.current = record.bestFree;
      } else {
        next = new SpellingBeeEngine({ level, mode: 'timed' });
        baselineRef.current = record.bestTimed;
      }
      next.begin(now);
      if (controller.isPaused()) next.pause(now);
      engineRef.current = next;
      setEngine(next);
      settledRef.current = null;
      pickerOpenRef.current = false;
      setPickerOpen(false);
      setAcceptedFlash(null);
      setShakeSeq(0);
      setNote({ tone: 'neutral', text: defaultNote(nextMode) });
      commitProgress(withLastLevelId(progressRef.current, level.id));
      setResult(next.status === 'complete' ? buildResult(next, false) : null);
      sound.play('select');
      sync();
    },
    [commitProgress, controller, sync],
  );

  const openPicker = useCallback(() => {
    const target = engineRef.current;
    if (target && target.status === 'playing' && !target.isPaused) target.pause(Date.now());
    pickerOpenRef.current = true;
    setPickerOpen(true);
    sound.play('click');
    sync();
  }, [sync]);

  const closePicker = useCallback(() => {
    const target = engineRef.current;
    if (!target) return;
    pickerOpenRef.current = false;
    setPickerOpen(false);
    if (!controller.isPaused() && target.status === 'playing' && target.isPaused) {
      target.resume(Date.now());
    }
    sound.play('click');
    sync();
  }, [controller, sync]);

  const handleSelectLevel = useCallback(
    (levelId: number) => {
      if (!isLevelUnlocked(progressRef.current, levelId)) return;
      startLevel(levelId);
    },
    [startLevel],
  );

  const handleModeChange = useCallback(
    (nextMode: ModeId) => {
      if (nextMode === modeRef.current) return;
      commitSettings({ mode: nextMode });
      sound.play('click');
    },
    [commitSettings],
  );

  const handleLetter = useCallback(
    (rawLetter: string, fromKeyboard = false) => {
      const target = engineRef.current;
      if (!target || target.status !== 'playing' || paused || pickerOpen) return;
      const outcome = target.typeLetter(rawLetter, Date.now());
      if (outcome.kind === 'ignored') {
        if (outcome.reason === 'full') {
          setNote({
            tone: 'warn',
            text: `最多只能拼 ${MAX_ATTEMPT_LENGTH} 个字母，先提交或删除几个吧`,
          });
        }
        return;
      }
      setAcceptedFlash(null);
      if (fromKeyboard && !target.letters.includes(outcome.letter)) {
        setNote({
          tone: 'warn',
          text: `字母 ${outcome.letter} 不在蜂巢里，提交时会被退回`,
        });
        sound.play('click');
      } else {
        setNote({ tone: 'neutral', text: PLAY_NOTE });
        sound.play('tick');
      }
      sync();
    },
    [paused, pickerOpen, sync],
  );

  const handleBackspace = useCallback(() => {
    const target = engineRef.current;
    if (!target || target.status !== 'playing' || paused || pickerOpen) return;
    if (!target.backspace(Date.now())) return;
    setAcceptedFlash(null);
    sync();
    sound.play('click');
  }, [paused, pickerOpen, sync]);

  const handleRemoveAt = useCallback(
    (index: number) => {
      const target = engineRef.current;
      if (!target || target.status !== 'playing' || paused || pickerOpen) return;
      if (target.removeFrom(index, Date.now()) <= 0) return;
      setAcceptedFlash(null);
      sync();
      sound.play('click');
    },
    [paused, pickerOpen, sync],
  );

  const handleClear = useCallback(() => {
    const target = engineRef.current;
    if (!target || target.status !== 'playing' || paused || pickerOpen) return;
    if (target.clearAttempt(Date.now()) <= 0) return;
    setAcceptedFlash(null);
    setNote({ tone: 'neutral', text: '拼写区已清空，重新挑字母吧' });
    sync();
    sound.play('click');
  }, [paused, pickerOpen, sync]);

  const handleShuffle = useCallback(() => {
    const target = engineRef.current;
    if (!target || target.status !== 'playing' || paused || pickerOpen) return;
    target.shuffle();
    setNote({ tone: 'neutral', text: '外围字母已重新洗牌' });
    sync();
    sound.play('flip');
  }, [paused, pickerOpen, sync]);

  const handleHint = useCallback(() => {
    const target = engineRef.current;
    if (!target || paused || pickerOpen) return;
    const outcome = target.useHint(Date.now());
    if (outcome.kind === 'none') {
      if (outcome.reason === 'exhausted') {
        setNote({ tone: 'warn', text: `本关的 ${target.hintLimit} 次提示已经用完了` });
        sound.play('click');
      } else if (outcome.reason === 'no-candidates') {
        setNote({ tone: 'neutral', text: '剩余单词都已经有提示了，试着把它们拼出来吧' });
        sound.play('click');
      }
      return;
    }
    persistFreeRun(target);
    setAcceptedFlash(null);
    setNote({
      tone: 'neutral',
      text: `提示：有一个 ${outcome.clue.length} 字母的单词以 ${outcome.clue.firstLetter} 开头（剩余 ${outcome.hintsLeft} 次）`,
    });
    sound.play('powerup');
    sync();
  }, [paused, persistFreeRun, pickerOpen, sync]);

  const handleSubmit = useCallback(() => {
    const target = engineRef.current;
    if (!target || target.status !== 'playing' || paused || pickerOpen) return;
    const outcome = target.submit(Date.now());
    if (outcome.kind === 'ignored') {
      if (outcome.reason === 'empty') {
        setNote({ tone: 'warn', text: '先拼一个单词再提交' });
      }
      return;
    }
    sync();
    if (outcome.kind === 'rejected') {
      setAcceptedFlash(null);
      setShakeSeq((value) => value + 1);
      sound.play('error');
      setNote({ tone: 'bad', text: rejectMessage(outcome) });
      return;
    }

    persistFreeRun(target);
    flashSeqRef.current += 1;
    setAcceptedFlash({
      seq: flashSeqRef.current,
      word: outcome.word,
      points: outcome.points,
      pangram: outcome.pangram,
    });
    if (outcome.pangram) {
      sound.play('score');
      setNote({
        tone: 'good',
        text: `全字母词「${outcome.word}」！+${outcome.points} 分（含奖励 +${outcome.pangramBonus}）`,
      });
    } else {
      sound.play('match');
      setNote({ tone: 'good', text: `找到「${outcome.word}」 +${outcome.points} 分` });
    }
    if (outcome.status === 'won' || outcome.status === 'complete') {
      settleRound(target);
    }
  }, [paused, persistFreeRun, pickerOpen, settleRound, sync]);

  const handleContinue = useCallback(() => {
    const target = engineRef.current;
    if (!target || target.mode !== 'free' || target.status !== 'won') return;
    if (!target.continueAfterWin()) return;
    // 允许这局在后续找齐全部单词时再次进入结算（全收集）。
    settledRef.current = null;
    setResult(null);
    setAcceptedFlash(null);
    setNote({ tone: 'neutral', text: '已过关！继续找齐剩余单词，或点顶部关卡名进入下一关' });
    sound.play('select');
    sync();
  }, [sync]);

  const handleReplay = useCallback(() => {
    const target = engineRef.current;
    if (!target) return;
    const level = target.level;
    const now = Date.now();
    const record = getLevelRecord(progressRef.current, level.id);
    let next: SpellingBeeEngine;
    if (target.mode === 'free') {
      const cleared = clearRunRecord(record);
      commitProgress(withLevelRecord(progressRef.current, level.id, cleared));
      next = new SpellingBeeEngine({ level, mode: 'free' });
      baselineRef.current = cleared.bestFree;
    } else {
      next = new SpellingBeeEngine({ level, mode: 'timed' });
      baselineRef.current = record.bestTimed;
    }
    next.begin(now);
    if (controller.isPaused()) next.pause(now);
    engineRef.current = next;
    setEngine(next);
    settledRef.current = null;
    setAcceptedFlash(null);
    setShakeSeq(0);
    setNote({ tone: 'neutral', text: defaultNote(next.mode) });
    setResult(null);
    sound.play('select');
    sync();
  }, [commitProgress, controller, sync]);

  const handleNextLevel = useCallback(() => {
    const target = engineRef.current;
    const nextIdValue = result?.nextId ?? (target ? nextLevelId(target.level.id) : null);
    if (nextIdValue === null) return;
    if (!isLevelUnlocked(progressRef.current, nextIdValue)) return;
    const nextMode = result?.mode ?? target?.mode ?? modeRef.current;
    startLevel(nextIdValue, nextMode);
  }, [result, startLevel]);

  // 平台暂停/恢复：冻结或恢复限时倒计时与输入。
  useEffect(() => {
    const apply = (next: boolean) => {
      const target = engineRef.current;
      const now = Date.now();
      setPaused(next);
      if (target) {
        if (next) target.pause(now);
        else if (!pickerOpenRef.current && target.status === 'playing') target.resume(now);
      }
      sync();
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, sync]);

  // 限时模式时钟：只在计时运行中每 100ms 推进一次，归零时结算。
  const clockRunning =
    engine !== null &&
    engine.mode === 'timed' &&
    engine.status === 'playing' &&
    !paused &&
    !pickerOpen;
  useEffect(() => {
    if (!clockRunning || !engine) return;
    const id = window.setInterval(() => {
      engine.update(Date.now());
      sync();
      if (engine.status === 'timeout') settleRound(engine);
    }, 100);
    return () => window.clearInterval(id);
  }, [clockRunning, engine, settleRound, sync]);

  // 得分飘字自动消退。
  useEffect(() => {
    if (!acceptedFlash) return;
    const id = window.setTimeout(() => setAcceptedFlash(null), 900);
    return () => window.clearTimeout(id);
  }, [acceptedFlash]);

  // 物理键盘：A–Z 输入、Backspace 删除、Enter 提交、Esc 清空（选关打开时 Esc 关闭）。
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
      if (pickerOpen) {
        if (event.key === 'Escape' && engineRef.current) {
          event.preventDefault();
          closePicker();
        }
        return;
      }
      const activeEngine = engineRef.current;
      if (!activeEngine || paused || result) return;
      if (activeEngine.status !== 'playing') return;

      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        handleLetter(event.key, true);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        handleBackspace();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        handleSubmit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (activeEngine.attempt.length > 0) handleClear();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    pickerOpen,
    paused,
    result,
    closePicker,
    handleLetter,
    handleBackspace,
    handleSubmit,
    handleClear,
  ]);

  const picker = (overlay: boolean) => (
    <LevelPicker
      overlay={overlay}
      progress={progress}
      mode={mode}
      activeLevelId={engine ? engine.level.id : null}
      onModeChange={handleModeChange}
      onSelect={handleSelectLevel}
      onClose={closePicker}
    />
  );

  if (!engine) {
    return (
      <div className="sb-root sb-root-select" data-testid="spelling-bee-root" data-screen="select">
        <div className="sb-comb-bg" aria-hidden="true" />
        <div className="sb-glow" aria-hidden="true" />
        <div className="sb-shell sb-shell-select">{picker(false)}</div>
      </div>
    );
  }

  const level = engine.level;
  const record = getLevelRecord(progress, level.id);
  const currentMode = engine.mode;
  const bestRaw = currentMode === 'free' ? record.bestFree : record.bestTimed;
  const best = Math.max(bestRaw, engine.score);
  const active = engine.status === 'playing' && !paused && !pickerOpen && !result;
  const attempt = engine.attemptLetters;
  const center = engine.center;
  const allowedLetters = new Set(engine.letters);
  const missingCenter = attempt.length > 0 && !attempt.includes(center);
  const outsideLetters = [...new Set(attempt.filter((letter) => !allowedLetters.has(letter)))];
  const ready = attempt.length >= MIN_WORD_LENGTH && !missingCenter && outsideLetters.length === 0;
  const lowTime =
    engine.mode === 'timed' && engine.status === 'playing' && engine.remainingMs <= LOW_TIME_MS;
  const foundSorted = [...engine.foundWords].sort();
  const clues: readonly HintClue[] = engine.hintClues;
  const nextIdValue = nextLevelId(level.id);
  const nextUnlocked = nextIdValue !== null && isLevelUnlocked(progress, nextIdValue);

  const resultLevel = result ? getLevel(result.levelId) : undefined;
  const resultRecord = result ? getLevelRecord(progress, result.levelId) : null;
  const resultBest =
    result && resultRecord
      ? result.mode === 'free'
        ? resultRecord.bestFree
        : resultRecord.bestTimed
      : 0;
  const hasNext = result
    ? result.nextId !== null && isLevelUnlocked(progress, result.nextId)
    : false;
  const isFreeWon = result?.status === 'won' && result.mode === 'free';
  const resultTitle = result
    ? result.status === 'timeout'
      ? '时间到！'
      : result.status === 'complete'
        ? '全部找到！'
        : result.mode === 'timed'
          ? '限时过关！'
          : '过关！'
    : '';
  const resultSubtitle = result
    ? result.status === 'timeout'
      ? `${TIMED_SECONDS / 60} 分钟冲刺结束，再试一次或回到选关换个模式吧。`
      : result.status === 'complete'
        ? result.mode === 'timed'
          ? '倒计时结束前找齐了本关全部单词，太厉害了！'
          : '本关所有单词都被你找出来了，全收集达成！'
        : result.mode === 'timed'
          ? '在倒计时结束前达到了目标分，反应真快！'
          : '已达到本关目标分，可以继续找齐剩余单词，或前往下一关。'
    : '';
  const resultPrimaryKind: 'continue' | 'next' | 'replay' | null = result
    ? isFreeWon
      ? 'continue'
      : hasNext
        ? 'next'
        : 'replay'
    : null;
  const showReplayChip = resultPrimaryKind === 'next';
  const replayLabel = result?.mode === 'timed' ? '再来一局' : '重玩本关';

  return (
    <div
      className="sb-root"
      data-testid="spelling-bee-root"
      data-screen="play"
      data-status={engine.status}
      data-mode={currentMode}
      data-paused={paused ? 'true' : 'false'}
      data-level={level.id}
    >
      <div className="sb-comb-bg" aria-hidden="true" />
      <div className="sb-glow" aria-hidden="true" />

      <div className="sb-shell">
        <header className="sb-top">
          <div className="sb-brand" aria-label="拼词挑战">
            <IconBeeMark className="sb-brand-mark" />
            <span className="sb-brand-text">
              <span className="sb-brand-name">拼词挑战</span>
              <span className="sb-brand-sub">SPELLING BEE</span>
            </span>
          </div>

          <button
            type="button"
            className="sb-level-pill"
            data-testid="level-pill"
            aria-label={`第 ${level.id} 关 ${level.title}，点击打开选关`}
            onClick={openPicker}
          >
            <span className="sb-level-pill-no">第 {level.id} 关</span>
            <span className="sb-level-pill-title">{level.title}</span>
            <span className="sb-tier">{levelTierLabel(level.id)}</span>
            <IconChevron className="sb-icon sb-chevron" />
          </button>

          <div
            className={`sb-mode-chip${currentMode === 'timed' ? ' is-timed' : ''}`}
            data-testid="mode-chip"
          >
            {currentMode === 'timed' ? `限时 ${TIMED_SECONDS / 60}:00` : '自由模式'}
          </div>

          <div className="sb-stats" aria-label="本关战绩">
            <Stat
              label="得分"
              value={String(engine.score)}
              suffix={`/${engine.goalScore}`}
              tone="score"
              testId="score"
            />
            <Stat
              label="找到"
              value={`${engine.foundCount}/${engine.totalWords}`}
              tone="found"
              testId="found-count"
            />
            <Stat label="最佳" value={String(best)} tone="best" testId="best" />
          </div>
        </header>

        {engine.mode === 'timed' && (
          <TimerBar remainingMs={engine.remainingMs} budgetMs={engine.budgetMs} low={lowTime} />
        )}

        <main className="sb-main">
          <section className="sb-board" aria-label="蜂巢拼词区">
            <div className="sb-attempt-area">
              <div
                className={`sb-attempt${attempt.length === 0 ? ' is-empty' : ''}${shakeSeq > 0 ? ' is-shake' : ''}`}
                key={`shake-${shakeSeq}`}
                data-testid="attempt"
                aria-label={attempt.length === 0 ? '拼写区为空' : `当前拼写：${attempt.join('')}`}
              >
                {attempt.length === 0 ? (
                  <span className="sb-attempt-empty">点字母或敲键盘拼词…</span>
                ) : (
                  attempt.map((letter, index) => {
                    const classes = ['sb-attempt-tile'];
                    if (letter === center) classes.push('is-center');
                    if (!allowedLetters.has(letter)) classes.push('is-invalid');
                    return (
                      <button
                        key={`${index}-${letter}`}
                        type="button"
                        className={classes.join(' ')}
                        data-testid={`attempt-letter-${index}`}
                        title="点击删除这个字母及其后的字母"
                        aria-label={`删除字母 ${letter} 及之后的字母`}
                        disabled={!active}
                        onClick={() => handleRemoveAt(index)}
                      >
                        {letter}
                      </button>
                    );
                  })
                )}
              </div>

              {acceptedFlash && (
                <div
                  className={`sb-score-pop${acceptedFlash.pangram ? ' is-pangram' : ''}`}
                  key={`flash-${acceptedFlash.seq}`}
                  data-testid="score-pop"
                  aria-hidden="true"
                >
                  +{acceptedFlash.points}
                  {acceptedFlash.pangram ? ' ✦ 全字母' : ''}
                </div>
              )}
            </div>

            <div className="sb-live" data-testid="live-status">
              <span className={`sb-live-chip${attempt.length === 0 ? ' is-quiet' : ''}`}>
                {attempt.length} 个字母
              </span>
              {attempt.length > 0 && missingCenter && (
                <span className="sb-live-chip is-bad">缺少中心字母 {center}</span>
              )}
              {outsideLetters.length > 0 && (
                <span className="sb-live-chip is-bad">蜂巢外：{outsideLetters.join(' ')}</span>
              )}
              {ready && <span className="sb-live-chip is-good">可以提交</span>}
            </div>

            <HexHive
              center={center}
              outer={engine.outerOrderLetters}
              onPick={(letter) => handleLetter(letter)}
              disabled={!active}
            />

            <div className="sb-actions">
              <button
                type="button"
                className="sb-btn"
                data-testid="backspace"
                disabled={!active || attempt.length === 0}
                onClick={handleBackspace}
              >
                <IconBackspace className="sb-icon" />
                <span>删除</span>
                <kbd>⌫</kbd>
              </button>
              <button
                type="button"
                className="sb-btn"
                data-testid="clear"
                disabled={!active || attempt.length === 0}
                onClick={handleClear}
              >
                <IconClear className="sb-icon" />
                <span>清空</span>
                <kbd>Esc</kbd>
              </button>
              <button
                type="button"
                className="sb-btn"
                data-testid="shuffle"
                disabled={!active}
                onClick={handleShuffle}
              >
                <IconShuffle className="sb-icon" />
                <span>洗牌</span>
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-hint"
                data-testid="hint"
                disabled={!active || !engine.canHint}
                aria-label={`提示，剩余 ${engine.hintsLeft} 次`}
                onClick={handleHint}
              >
                <IconHint className="sb-icon" />
                <span>提示</span>
                <span className="sb-badge-count" data-testid="hints-left">
                  {engine.hintsLeft}
                </span>
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-submit"
                data-testid="submit"
                disabled={!active || attempt.length === 0}
                onClick={handleSubmit}
              >
                <span>提交</span>
                <kbd>Enter</kbd>
              </button>
            </div>

            <p
              className={`sb-note is-${note.tone}`}
              role="status"
              aria-live="polite"
              data-testid="note"
            >
              {note.text}
            </p>
          </section>

          <aside className="sb-side" aria-label="进度与已找到的单词">
            <section className="sb-card sb-goal">
              <div className="sb-card-head">
                <h2>过关目标</h2>
                <span className="sb-goal-value" data-testid="goal-text">
                  {engine.goalScore} 分
                </span>
              </div>
              <div
                className={`sb-goal-track${engine.passed ? ' is-done' : ''}`}
                role="progressbar"
                aria-label="过关进度"
                aria-valuemin={0}
                aria-valuemax={engine.goalScore}
                aria-valuenow={Math.min(engine.score, engine.goalScore)}
              >
                <div className="sb-goal-fill" style={{ width: `${engine.goalRatio * 100}%` }} />
              </div>
              <p className="sb-goal-line" data-testid="goal-line">
                {engine.passed
                  ? '已过关 · 可以继续找词，或进入下一关'
                  : `还差 ${Math.max(0, engine.goalScore - engine.score)} 分过关 · 本关总分 ${engine.totalPoints}`}
              </p>
              <div className="sb-goal-meta">
                <span className="sb-pangram-meta" data-testid="pangram-count">
                  <IconTrophy className="sb-icon-xs" />
                  全字母词 {engine.pangramsFound} / {engine.pangramCount}
                </span>
                {nextUnlocked && currentMode === 'free' && (
                  <button
                    type="button"
                    className="sb-mini-btn"
                    data-testid="side-next"
                    onClick={handleNextLevel}
                  >
                    下一关
                    <IconNext className="sb-icon-xs" />
                  </button>
                )}
              </div>
            </section>

            {clues.length > 0 && (
              <section className="sb-card sb-clues" data-testid="clue-list">
                <div className="sb-card-head">
                  <h2>提示线索</h2>
                  <span>{clues.length} 条</span>
                </div>
                <ul className="sb-clue-list">
                  {clues.map((clue) => (
                    <li key={clue.word} className="sb-clue" data-testid={`clue-${clue.length}`}>
                      <span
                        className="sb-clue-mask"
                        aria-label={`${clue.length} 个字母，以 ${clue.firstLetter} 开头`}
                      >
                        <b>{clue.firstLetter}</b>
                        {'·'.repeat(Math.max(0, clue.length - 1))}
                      </span>
                      <span className="sb-clue-len">{clue.length} 字母</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="sb-card sb-found">
              <div className="sb-card-head">
                <h2>已找到</h2>
                <span data-testid="found-progress">
                  {engine.foundCount} / {engine.totalWords}
                </span>
              </div>
              {foundSorted.length === 0 ? (
                <p className="sb-empty">还没有找到单词。先从 4 个字母的短词开始试试吧。</p>
              ) : (
                <ul className="sb-words" data-testid="found-list">
                  {foundSorted.map((word) => {
                    const pangram = isPangram(word, level);
                    return (
                      <li
                        key={word}
                        className={`sb-word${pangram ? ' is-pangram' : ''}`}
                        data-testid={`word-${word}`}
                      >
                        {word}
                        {pangram && <span className="sb-pangram-tag">✦ 全字母</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="sb-card sb-tips">
              <ul>
                <li>7 个字母可以重复使用，每个词至少 4 个字母</li>
                <li>
                  金色中心字母 <b>{center}</b> 必须出现；点拼写区的字母可删除它及后面的字母
                </li>
                <li>
                  提示剩余 {engine.hintsLeft} / {engine.hintLimit} 次 · 本关共 {engine.pangramCount}{' '}
                  个全字母词
                </li>
              </ul>
            </section>
          </aside>
        </main>

        <footer className="sb-foot">
          <span>
            <kbd>A</kbd>–<kbd>Z</kbd> 输入
          </span>
          <span>
            <kbd>⌫</kbd> 删除
          </span>
          <span>
            <kbd>Enter</kbd> 提交
          </span>
          <span>
            <kbd>Esc</kbd> 清空
          </span>
        </footer>
      </div>

      {paused && engine.status === 'playing' && (
        <div className="sb-overlay sb-pause-overlay" data-testid="pause-overlay">
          <div className="sb-modal sb-pause">
            <span className="sb-pause-icon" aria-hidden="true">
              ❚❚
            </span>
            <h2>已暂停</h2>
            <p>{engine.mode === 'timed' ? '倒计时与输入都已冻结' : '拼词输入已冻结'}</p>
          </div>
        </div>
      )}

      {result && !pickerOpen && (
        <div
          className={`sb-overlay sb-result-overlay${result.status === 'timeout' ? ' is-timeout' : ' is-win'}`}
          role="dialog"
          aria-modal="true"
          aria-label="本关结算"
          data-testid="result"
          data-result={result.status}
        >
          {result.status !== 'timeout' && <div className="sb-burst" aria-hidden="true" />}
          <div className="sb-modal sb-result">
            {result.newRecord && (
              <div className="sb-record" data-testid="result-record">
                ✦ 新纪录 ✦
              </div>
            )}
            <span className="sb-result-badge">
              {result.mode === 'timed' ? '限时模式' : '自由模式'} · 第 {result.levelId} 关{' '}
              {resultLevel?.title ?? ''}
            </span>
            <h2 className="sb-result-title" data-testid="result-title">
              {resultTitle}
            </h2>
            <p className="sb-result-sub">{resultSubtitle}</p>

            <div className="sb-final-score">
              <span>本局得分</span>
              <strong data-testid="result-score">{result.score}</strong>
            </div>

            <div className="sb-result-grid">
              <div>
                <span>找到词数</span>
                <b data-testid="result-found">
                  {result.foundCount} / {result.totalWords}
                </b>
              </div>
              <div>
                <span>全字母词</span>
                <b data-testid="result-pangram">{result.pangramCount}</b>
              </div>
              <div>
                <span>{result.mode === 'timed' ? '用时' : '本关最佳'}</span>
                <b data-testid="result-best">
                  {result.mode === 'timed' ? formatClock(result.durationMs) : resultBest}
                </b>
              </div>
            </div>

            <p className="sb-best-line">
              {result.mode === 'timed'
                ? `限时最佳 ${resultBest} 分`
                : `自由模式最佳 ${resultBest} 分`}
              {result.newRecord ? ' · 刚刚刷新！' : ''}
            </p>

            {resultPrimaryKind && (
              <button
                type="button"
                className="sb-primary"
                data-testid={
                  resultPrimaryKind === 'continue'
                    ? 'continue'
                    : resultPrimaryKind === 'next'
                      ? 'next-level'
                      : 'replay'
                }
                onClick={
                  resultPrimaryKind === 'continue'
                    ? handleContinue
                    : resultPrimaryKind === 'next'
                      ? handleNextLevel
                      : handleReplay
                }
                autoFocus
              >
                {resultPrimaryKind === 'continue'
                  ? '继续找词'
                  : resultPrimaryKind === 'next'
                    ? '下一关'
                    : replayLabel}
              </button>
            )}
            <div className="sb-result-links">
              {isFreeWon && hasNext && (
                <button
                  type="button"
                  className="sb-link-btn"
                  data-testid="next-level"
                  onClick={handleNextLevel}
                >
                  下一关
                  <IconNext className="sb-icon-xs" />
                </button>
              )}
              {showReplayChip && (
                <button
                  type="button"
                  className="sb-link-btn"
                  data-testid="replay"
                  onClick={handleReplay}
                >
                  {replayLabel}
                </button>
              )}
              <button
                type="button"
                className="sb-link-btn"
                data-testid="result-select-level"
                onClick={openPicker}
              >
                选关
              </button>
            </div>
          </div>
        </div>
      )}

      {pickerOpen && picker(true)}
    </div>
  );
}
