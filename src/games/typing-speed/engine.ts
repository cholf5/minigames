import {
  PASSAGE_MIN_CHARS,
  buildPassage,
  PASSAGE_DIFFICULTIES,
  type PassageDifficulty,
} from './passages';

export const DIFFICULTY_IDS = PASSAGE_DIFFICULTIES;
export type DifficultyId = PassageDifficulty;

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Uppercase tag shown in the passage header. */
  tag: string;
  /** One-line explanation of the tier. */
  hint: string;
  /** Minimum passage length in characters. */
  minChars: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '简单',
    tag: 'EASY',
    hint: '短句为主，节奏舒缓',
    minChars: PASSAGE_MIN_CHARS.easy,
  },
  {
    id: 'normal',
    label: '普通',
    tag: 'NORMAL',
    hint: '完整句子，含常见标点',
    minChars: PASSAGE_MIN_CHARS.normal,
  },
  {
    id: 'hard',
    label: '困难',
    tag: 'HARD',
    hint: '长句、数字与更多标点',
    minChars: PASSAGE_MIN_CHARS.hard,
  },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';
export const ROUND_MS = 60_000;

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

export type TypingStatus = 'idle' | 'typing' | 'paused' | 'finished';
export type FinishReason = 'time' | 'complete';

export interface TypingEngineOptions {
  difficulty?: DifficultyId;
  /** Round length in milliseconds; defaults to 60 seconds. */
  limitMs?: number;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
  /** Fixed passage used for every reset (tests, replays). */
  passage?: string;
}

export interface TypeResult {
  /** False when the keystroke was ignored (not typing, expired, or no usable character). */
  accepted: boolean;
  /** Number of characters actually appended. */
  applied: number;
  /** True when every appended character matched the passage. */
  allCorrect: boolean;
  /** Correctness of the last appended character. */
  correct: boolean;
  /** True when the last appended character closed a word correctly. */
  completedWord: boolean;
  /** True when this keystroke ended the run. */
  finished: boolean;
  finishReason: FinishReason | null;
}

export interface TypingSnapshot {
  status: TypingStatus;
  difficultyId: DifficultyId;
  prompt: string;
  input: string;
  cursor: number;
  /** Characters in the current input that match the passage at the same index. */
  correctChars: number;
  /** Characters in the current input that do not match the passage. */
  wrongChars: number;
  /** Cumulative wrong keystrokes, including ones later deleted. */
  mistakes: number;
  /** Cumulative character keystrokes, including wrong ones and later deletions. */
  keystrokes: number;
  elapsedMs: number;
  remainingMs: number;
  wpm: number;
  cpm: number;
  /** Null until the player has typed at least one character. */
  accuracy: number | null;
  /** 0..1 typed fraction of the passage. */
  progress: number;
  finishReason: FinishReason | null;
  limitMs: number;
}

export type CharState = 'correct' | 'wrong' | 'pending';

/** Per-character comparison of the typed text against the passage. */
export function compareInput(prompt: string, input: string): CharState[] {
  const states: CharState[] = [];
  for (let index = 0; index < prompt.length; index += 1) {
    if (index >= input.length) states.push('pending');
    else states.push(input[index] === prompt[index] ? 'correct' : 'wrong');
  }
  return states;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function isTypableChar(char: string): boolean {
  if (char.length !== 1) return false;
  const code = char.charCodeAt(0);
  return code >= 32 && code <= 126;
}

/**
 * Pure state machine for a timed typing test.
 *
 * - The clock starts with `start(now)` and stops when `update(now)` / `typeText()` notice
 *   the time limit or when the passage is typed correctly from beginning to end.
 * - Wrong characters are kept in the input and reported per position so the UI can paint
 *   them red; Backspace deletes them again, while cumulative mistake counters stay.
 * - `pause(now)` / `resume(now)` freeze the clock and block input without losing progress.
 */
export class TypingEngine {
  readonly limitMs: number;
  difficulty: DifficultyDef;
  prompt = '';
  input = '';
  status: TypingStatus = 'idle';
  startedAt: number | null = null;
  endedAt: number | null = null;
  finishReason: FinishReason | null = null;
  mistakes = 0;
  keystrokes = 0;
  /** Incremented on reset so the UI can animate a fresh passage. */
  round = 0;

  private readonly rng: () => number;
  private readonly fixedPassage: string | null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: TypingEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.fixedPassage =
      typeof options.passage === 'string' && options.passage.length > 0 ? options.passage : null;
    const limit =
      typeof options.limitMs === 'number' && Number.isFinite(options.limitMs) && options.limitMs > 0
        ? Math.floor(options.limitMs)
        : ROUND_MS;
    this.limitMs = limit;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    this.reset(this.difficulty.id);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get totalChars(): number {
    return this.prompt.length;
  }

  get cursor(): number {
    return this.input.length;
  }

  /** Picks a fresh passage for the current (or the given) difficulty and clears the run. */
  reset(difficultyId: DifficultyId = this.difficulty.id): void {
    this.difficulty = getDifficulty(difficultyId);
    this.prompt = this.fixedPassage ?? buildPassage(difficultyId, this.rng);
    this.input = '';
    this.status = 'idle';
    this.startedAt = null;
    this.endedAt = null;
    this.finishReason = null;
    this.mistakes = 0;
    this.keystrokes = 0;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.round += 1;
  }

  /** Switches difficulty and generates a new passage. */
  setDifficulty(id: DifficultyId): void {
    this.reset(id);
  }

  /** Starts the clock. Returns false when the run is not idle. */
  start(now: number): boolean {
    if (this.status !== 'idle') return false;
    this.status = 'typing';
    this.startedAt = now;
    this.endedAt = null;
    this.finishReason = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    return true;
  }

  /**
   * Appends typed characters. Only printable ASCII is accepted, the input never grows
   * past the passage, and the run finishes as soon as the whole passage is correct.
   */
  typeText(text: string, now: number): TypeResult {
    const ignored = (finished = false, finishReason: FinishReason | null = null): TypeResult => ({
      accepted: false,
      applied: 0,
      allCorrect: false,
      correct: false,
      completedWord: false,
      finished,
      finishReason,
    });

    if (this.status !== 'typing') return ignored();
    if (this.elapsed(now) >= this.limitMs) {
      this.finish(now, 'time');
      return ignored(true, 'time');
    }
    if (!text) return ignored();

    let applied = 0;
    let allCorrect = true;
    let lastCorrect = false;
    let completedWord = false;

    for (const char of text) {
      if (this.input.length >= this.prompt.length) break;
      if (!isTypableChar(char)) continue;

      const expected = this.prompt[this.input.length]!;
      const correct = char === expected;
      this.input += char;
      this.keystrokes += 1;
      if (!correct) this.mistakes += 1;
      applied += 1;
      allCorrect = allCorrect && correct;
      lastCorrect = correct;
      completedWord = correct && (char === ' ' || this.input.length === this.prompt.length);

      if (this.input.length === this.prompt.length && this.correctChars() === this.prompt.length) {
        this.finish(now, 'complete');
        break;
      }
    }

    if (applied === 0) return ignored();
    return {
      accepted: true,
      applied,
      allCorrect,
      correct: lastCorrect,
      completedWord,
      finished: this.finishReason !== null,
      finishReason: this.finishReason,
    };
  }

  /** Removes the last typed character. Returns false when there is nothing to delete. */
  backspace(): boolean {
    if (this.status !== 'typing' || this.input.length === 0) return false;
    this.input = this.input.slice(0, -1);
    return true;
  }

  /** Freezes the clock and blocks input. Returns false when not actively typing. */
  pause(now: number): boolean {
    if (this.status !== 'typing') return false;
    if (this.elapsed(now) >= this.limitMs) {
      this.finish(now, 'time');
      return false;
    }
    this.status = 'paused';
    this.pausedAt = now;
    return true;
  }

  /** Resumes a paused run without counting the paused interval as play time. */
  resume(now: number): boolean {
    if (this.status !== 'paused' || this.pausedAt === null) return false;
    this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    this.pausedAt = null;
    this.status = 'typing';
    return true;
  }

  /**
   * Checks the time limit. Returns true when this call finished the run.
   * The UI calls this on its display interval; input methods also guard themselves.
   */
  update(now: number): boolean {
    if (this.status !== 'typing') return false;
    if (this.elapsed(now) >= this.limitMs) {
      this.finish(now, 'time');
      return true;
    }
    return false;
  }

  /** Elapsed play time in milliseconds, excluding paused intervals. */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  remaining(now: number): number {
    return Math.max(0, this.limitMs - this.elapsed(now));
  }

  correctChars(): number {
    let correct = 0;
    const limit = Math.min(this.input.length, this.prompt.length);
    for (let index = 0; index < limit; index += 1) {
      if (this.input[index] === this.prompt[index]) correct += 1;
    }
    return correct;
  }

  wrongChars(): number {
    return Math.min(this.input.length, this.prompt.length) - this.correctChars();
  }

  /** Percentage of keystrokes that were correct at the moment they were typed. */
  accuracy(): number | null {
    if (this.keystrokes === 0) return null;
    const ratio = (this.keystrokes - this.mistakes) / this.keystrokes;
    return round1(Math.min(1, Math.max(0, ratio)) * 100);
  }

  /** Correct characters per minute, based on elapsed play time. */
  cpm(now: number): number {
    const elapsed = this.elapsed(now);
    if (elapsed <= 0) return 0;
    return round1(this.correctChars() / (elapsed / 60_000));
  }

  /** Standard WPM: correct characters / 5 per minute of elapsed play time. */
  wpm(now: number): number {
    const elapsed = this.elapsed(now);
    if (elapsed <= 0) return 0;
    return round1(this.correctChars() / 5 / (elapsed / 60_000));
  }

  progress(): number {
    if (this.prompt.length === 0) return 0;
    return Math.min(1, this.input.length / this.prompt.length);
  }

  snapshot(now: number): TypingSnapshot {
    const elapsedMs = this.elapsed(now);
    return {
      status: this.status,
      difficultyId: this.difficulty.id,
      prompt: this.prompt,
      input: this.input,
      cursor: this.input.length,
      correctChars: this.correctChars(),
      wrongChars: this.wrongChars(),
      mistakes: this.mistakes,
      keystrokes: this.keystrokes,
      elapsedMs,
      remainingMs: Math.max(0, this.limitMs - elapsedMs),
      wpm: this.wpm(now),
      cpm: this.cpm(now),
      accuracy: this.accuracy(),
      progress: this.progress(),
      finishReason: this.finishReason,
      limitMs: this.limitMs,
    };
  }

  private finish(now: number, reason: FinishReason): void {
    if (this.status === 'finished') return;
    this.finishReason = reason;
    this.status = 'finished';
    if (reason === 'time' && this.startedAt !== null) {
      this.endedAt = this.startedAt + this.pausedTotalMs + this.limitMs;
    } else {
      this.endedAt = Math.max(this.startedAt ?? now, now);
    }
    this.pausedAt = null;
  }
}

/** Best result for one difficulty. Each metric is tracked independently. */
export interface BestRecord {
  bestWpm: number | null;
  bestAccuracy: number | null;
  runs: number;
}

export type BestRecords = Partial<Record<DifficultyId, BestRecord>>;

export const EMPTY_BEST_RECORD: BestRecord = Object.freeze({
  bestWpm: null,
  bestAccuracy: null,
  runs: 0,
});

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Validates arbitrary stored JSON into a clean per-difficulty record map. */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: BestRecords = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;

  for (const id of DIFFICULTY_IDS) {
    const raw = record[id];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;

    const rawWpm = finiteOrNull(entry.bestWpm);
    const bestWpm = rawWpm !== null && rawWpm > 0 ? round1(rawWpm) : null;

    const rawAccuracy = finiteOrNull(entry.bestAccuracy);
    const bestAccuracy =
      rawAccuracy !== null ? round1(Math.min(100, Math.max(0, rawAccuracy))) : null;

    const rawRuns = finiteOrNull(entry.runs);
    const runs = rawRuns !== null && rawRuns > 0 ? Math.floor(rawRuns) : 0;

    if (bestWpm !== null || bestAccuracy !== null) {
      result[id] = { bestWpm, bestAccuracy, runs };
    }
  }

  return result;
}

export interface RunEvaluation {
  /** Updated record after taking the better of the previous record and this run. */
  record: BestRecord;
  newBestWpm: boolean;
  newBestAccuracy: boolean;
}

/**
 * Compares a finished run with the previous best. Speed and accuracy are tracked
 * separately, so a run can break one, both, or neither record. A run without any
 * keystroke cannot set an accuracy record (its accuracy is unknown).
 */
export function evaluateRun(
  previous: BestRecord | undefined,
  run: { wpm: number; accuracy: number | null },
): RunEvaluation {
  const prev = previous ?? EMPTY_BEST_RECORD;
  const wpm = Number.isFinite(run.wpm) ? round1(Math.max(0, run.wpm)) : 0;
  const accuracy =
    run.accuracy !== null && Number.isFinite(run.accuracy)
      ? round1(Math.min(100, Math.max(0, run.accuracy)))
      : null;

  const newBestWpm = wpm > 0 && (prev.bestWpm === null || wpm > prev.bestWpm);
  const newBestAccuracy =
    accuracy !== null && (prev.bestAccuracy === null || accuracy > prev.bestAccuracy);

  return {
    record: {
      bestWpm: newBestWpm ? wpm : prev.bestWpm,
      bestAccuracy: newBestAccuracy ? accuracy : prev.bestAccuracy,
      runs: prev.runs + 1,
    },
    newBestWpm,
    newBestAccuracy,
  };
}

/** Formats milliseconds as m:ss.t for the countdown and result screens. */
export function formatCountdown(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalTenths = Math.floor(safe / 100);
  const minutes = Math.floor(totalTenths / 600);
  const secondsTenths = totalTenths % 600;
  const seconds = Math.floor(secondsTenths / 10);
  const tenths = secondsTenths % 10;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

/** Formats an accuracy percentage without needlessly long decimals. */
export function formatAccuracy(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const rounded = round1(value);
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}
