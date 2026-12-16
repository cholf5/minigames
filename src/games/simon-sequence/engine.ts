/**
 * Pure rules for 声光记忆 (Simon Sequence).
 *
 * A round plays a sequence of pad lights, then the player repeats it. A finished round
 * adds one step and speeds the next playback up. The engine owns no timers and touches no
 * DOM: the UI asks which pad to show and when to start accepting input, so playback,
 * pausing and input can all be unit tested deterministically.
 */

export const PAD_COUNT = 4;
export const PAD_NAMES: readonly string[] = ['珊瑚', '琥珀', '青碧', '紫罗兰'];
export const PAD_KEY_HINTS: readonly string[] = ['1 / Q', '2 / W', '3 / E', '4 / R'];

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Sequence length the first round starts with. */
  startLength: number;
  /** Time between two lit pads on round 1, in milliseconds. */
  baseStepMs: number;
  /** Fastest playback the difficulty ever reaches. */
  minStepMs: number;
  /** Milliseconds shaved off the step time for every further round. */
  speedUpMs: number;
  /** Score multiplier applied to completed sequence steps. */
  scoreFactor: number;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '简单',
    startLength: 2,
    baseStepMs: 780,
    minStepMs: 380,
    speedUpMs: 34,
    scoreFactor: 1,
    hint: '2 步起步，节奏舒缓',
  },
  {
    id: 'normal',
    label: '普通',
    startLength: 3,
    baseStepMs: 580,
    minStepMs: 260,
    speedUpMs: 32,
    scoreFactor: 2,
    hint: '3 步起步，逐步加速',
  },
  {
    id: 'hard',
    label: '困难',
    startLength: 4,
    baseStepMs: 440,
    minStepMs: 190,
    speedUpMs: 28,
    scoreFactor: 3,
    hint: '4 步起步，全程高速',
  },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

export const MODE_IDS = ['forward', 'reverse'] as const;
export type ModeId = (typeof MODE_IDS)[number];

export interface ModeDef {
  id: ModeId;
  label: string;
  hint: string;
}

export const MODES: readonly ModeDef[] = [
  { id: 'forward', label: '正序', hint: '按亮起的先后顺序点击色块' },
  { id: 'reverse', label: '反向', hint: '倒着复现：最后亮起的先点' },
];

const MODE_BY_ID: ReadonlyMap<ModeId, ModeDef> = new Map(MODES.map((mode) => [mode.id, mode]));

export const DEFAULT_MODE: ModeId = 'forward';

export function isModeId(value: unknown): value is ModeId {
  return typeof value === 'string' && MODE_BY_ID.has(value as ModeId);
}

export function getMode(id: ModeId): ModeDef {
  const mode = MODE_BY_ID.get(id);
  if (!mode) throw new Error(`Unknown mode: ${id}`);
  return mode;
}

/** 'showing' = pads are lighting up; 'input' = waiting for the player. */
export type Phase = 'idle' | 'showing' | 'input' | 'over';

export type IgnoreReason = 'invalid' | 'paused' | 'idle' | 'showing' | 'over';

export type PressResult =
  | { kind: 'ignored'; reason: IgnoreReason }
  | {
      kind: 'wrong';
      expected: number;
      actual: number;
      /** Pads correctly reproduced in this round before the mistake. */
      correctSteps: number;
      sequenceLength: number;
      score: number;
    }
  | { kind: 'progress'; index: number; total: number; remaining: number }
  | {
      kind: 'round-complete';
      completedRound: number;
      completedLength: number;
      nextLength: number;
      gained: number;
      score: number;
    };

export interface SimonEngineOptions {
  difficulty?: DifficultyId;
  mode?: ModeId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/** Maps an arbitrary rng result to a pad index, clamping out-of-range values. */
function randomPad(rng: () => number): number {
  const raw = rng();
  const value = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return Math.min(PAD_COUNT - 1, Math.floor(value * PAD_COUNT));
}

function padGain(length: number, difficulty: DifficultyDef): number {
  return length * 10 * difficulty.scoreFactor;
}

/**
 * State machine for one run.
 *
 * - `startRun()` builds the first sequence and enters 'showing'.
 * - The UI drives playback with `startPlayback()`, `showStep(i)`, `endStep()` and
 *   `startInput()`; the engine never schedules anything itself.
 * - `press(pad)` validates against the expected pad (`expectedAt`), which reverses the
 *   sequence in 'reverse' mode. A completed round appends one step and returns to
 *   'showing' so the UI can replay the longer sequence.
 */
export class SimonEngine {
  difficulty: DifficultyDef;
  mode: ModeId;
  phase: Phase = 'idle';
  sequence: number[] = [];
  /** 1-based round number; 0 before the first run. */
  round = 0;
  score = 0;
  /** Index of the pad currently lit during playback, -1 when nothing is lit. */
  showIndex = -1;
  litPad: number | null = null;
  /** How many pads of the current sequence the player has reproduced. */
  inputIndex = 0;
  completedRounds = 0;
  /** Longest sequence fully reproduced in this run. */
  bestLength = 0;
  paused = false;

  private readonly rng: () => number;

  constructor(options: SimonEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    this.mode = getMode(options.mode ?? DEFAULT_MODE).id;
  }

  get length(): number {
    return this.sequence.length;
  }

  get scoreFactor(): number {
    return this.difficulty.scoreFactor;
  }

  /** Playback speed for the current round: faster every round, floored per difficulty. */
  get stepMs(): number {
    const { baseStepMs, minStepMs, speedUpMs } = this.difficulty;
    const round = Math.max(1, this.round);
    return Math.max(minStepMs, baseStepMs - (round - 1) * speedUpMs);
  }

  /** How long a pad stays lit inside one playback step. */
  get litMs(): number {
    return Math.max(110, Math.round(this.stepMs * 0.6));
  }

  /** The pad the player must press next, or null when input is not expected. */
  get expected(): number | null {
    return this.phase === 'input' ? this.expectedAt(this.inputIndex) : null;
  }

  /** Expected pad at an input position — reversed in 'reverse' mode. */
  expectedAt(index: number): number | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.sequence.length) return null;
    return this.mode === 'reverse'
      ? this.sequence[this.sequence.length - 1 - index]!
      : this.sequence[index]!;
  }

  private nextPad(): number {
    const previous = this.sequence.length > 0 ? this.sequence[this.sequence.length - 1]! : null;
    let pad = randomPad(this.rng);
    // Never repeat the same pad twice in a row: it would read as one long flash.
    if (previous !== null && pad === previous) pad = (pad + 1) % PAD_COUNT;
    return pad;
  }

  private buildSequence(length: number): void {
    if (!Number.isInteger(length) || length < 1) {
      throw new Error(`Sequence length must be a positive integer, got ${length}`);
    }
    this.sequence = [];
    for (let index = 0; index < length; index += 1) {
      this.sequence.push(this.nextPad());
    }
  }

  /** Clears the run and returns to the idle (start screen) state. */
  reset(): void {
    this.phase = 'idle';
    this.sequence = [];
    this.round = 0;
    this.score = 0;
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;
    this.completedRounds = 0;
    this.bestLength = 0;
    this.paused = false;
  }

  /** Starts a fresh run and prepares the first playback. */
  startRun(): void {
    this.buildSequence(this.difficulty.startLength);
    this.phase = 'showing';
    this.round = 1;
    this.score = 0;
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;
    this.completedRounds = 0;
    this.bestLength = 0;
    this.paused = false;
  }

  setDifficulty(id: DifficultyId): boolean {
    if (id === this.difficulty.id) return false;
    this.difficulty = getDifficulty(id);
    this.reset();
    return true;
  }

  setMode(id: ModeId): boolean {
    if (id === this.mode) return false;
    this.mode = getMode(id).id;
    this.reset();
    return true;
  }

  /**
   * Prepares a playback pass and returns how many pads will light up.
   * Allowed from 'showing' (restart) and 'input' (player asked for a replay).
   */
  startPlayback(): number {
    if (this.phase === 'idle' || this.phase === 'over' || this.paused) return 0;
    this.phase = 'showing';
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;
    return this.sequence.length;
  }

  /** Lights the pad at `index`; returns the pad or null when playback is not active. */
  showStep(index: number): number | null {
    if (this.phase !== 'showing' || this.paused) return null;
    if (!Number.isInteger(index) || index < 0 || index >= this.sequence.length) return null;
    this.showIndex = index;
    this.litPad = this.sequence[index]!;
    return this.litPad;
  }

  /** Turns the currently lit pad off. */
  endStep(): void {
    this.litPad = null;
  }

  /** Ends playback and starts accepting input. */
  startInput(): boolean {
    if (this.phase !== 'showing' || this.paused) return false;
    this.phase = 'input';
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;
    return true;
  }

  /** Replays the current sequence from the input phase; returns false otherwise. */
  replay(): boolean {
    if (this.paused || this.phase !== 'input') return false;
    this.phase = 'showing';
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;
    return true;
  }

  press(pad: number): PressResult {
    if (!Number.isInteger(pad) || pad < 0 || pad >= PAD_COUNT) {
      return { kind: 'ignored', reason: 'invalid' };
    }
    if (this.paused) return { kind: 'ignored', reason: 'paused' };
    if (this.phase !== 'input') return { kind: 'ignored', reason: this.phase };

    const expected = this.expectedAt(this.inputIndex);
    if (expected === null) {
      this.phase = 'over';
      return { kind: 'ignored', reason: 'over' };
    }

    if (pad !== expected) {
      this.phase = 'over';
      this.showIndex = -1;
      this.litPad = null;
      return {
        kind: 'wrong',
        expected,
        actual: pad,
        correctSteps: this.inputIndex,
        sequenceLength: this.sequence.length,
        score: this.score,
      };
    }

    this.inputIndex += 1;
    if (this.inputIndex < this.sequence.length) {
      return {
        kind: 'progress',
        index: this.inputIndex - 1,
        total: this.sequence.length,
        remaining: this.sequence.length - this.inputIndex,
      };
    }

    const completedRound = this.round;
    const completedLength = this.sequence.length;
    const gained = padGain(completedLength, this.difficulty);
    this.score += gained;
    this.completedRounds += 1;
    this.bestLength = Math.max(this.bestLength, completedLength);
    this.round += 1;
    this.sequence = [...this.sequence, this.nextPad()];
    this.phase = 'showing';
    this.showIndex = -1;
    this.litPad = null;
    this.inputIndex = 0;

    return {
      kind: 'round-complete',
      completedRound,
      completedLength,
      nextLength: this.sequence.length,
      gained,
      score: this.score,
    };
  }

  /** Freezes playback and input. Returns false when idle, finished or already paused. */
  pause(): boolean {
    if (this.paused || this.phase === 'idle' || this.phase === 'over') return false;
    this.paused = true;
    this.litPad = null;
    this.showIndex = -1;
    return true;
  }

  /** Unfreezes the run. The UI replays the sequence when playback was interrupted. */
  resume(): boolean {
    if (!this.paused) return false;
    this.paused = false;
    return true;
  }
}

/** Best finished run for one difficulty + mode. Both metrics are tracked independently. */
export interface BestRecord {
  bestLength: number;
  bestScore: number;
}

export type BestTable = Partial<Record<DifficultyId, Partial<Record<ModeId, BestRecord>>>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Non-negative integer from stored JSON, or null when the value is unusable. */
function toCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** Validates arbitrary stored JSON into a clean BestTable; unknown fields are dropped. */
export function sanitizeBestTable(value: unknown): BestTable {
  const table: BestTable = {};
  if (!isRecord(value)) return table;

  for (const difficulty of DIFFICULTIES) {
    const perMode = value[difficulty.id];
    if (!isRecord(perMode)) continue;
    const modes: Partial<Record<ModeId, BestRecord>> = {};
    for (const mode of MODE_IDS) {
      const raw = perMode[mode];
      if (!isRecord(raw)) continue;
      const bestLength = toCount(raw.bestLength);
      const bestScore = toCount(raw.bestScore);
      if (bestLength === null || bestScore === null) continue;
      modes[mode] = { bestLength, bestScore };
    }
    if (Object.keys(modes).length > 0) table[difficulty.id] = modes;
  }

  return table;
}

export function getBest(
  table: BestTable,
  difficulty: DifficultyId,
  mode: ModeId,
): BestRecord | undefined {
  return table[difficulty]?.[mode];
}

/** Immutably stores one record, keeping the UI's best table referentially stable. */
export function withBest(
  table: BestTable,
  difficulty: DifficultyId,
  mode: ModeId,
  record: BestRecord,
): BestTable {
  return { ...table, [difficulty]: { ...table[difficulty], [mode]: record } };
}

export interface RunEvaluation {
  record: BestRecord;
  newBestLength: boolean;
  newBestScore: boolean;
}

/** Compares a finished run with the previous record; an empty run never sets one. */
export function evaluateRun(
  previous: BestRecord | undefined,
  run: { length: number; score: number },
): RunEvaluation {
  const prev: BestRecord = previous ?? { bestLength: 0, bestScore: 0 };
  const length = Math.max(0, Math.floor(Number.isFinite(run.length) ? run.length : 0));
  const score = Math.max(0, Math.floor(Number.isFinite(run.score) ? run.score : 0));
  const newBestLength = length > prev.bestLength;
  const newBestScore = score > prev.bestScore;
  return {
    record: {
      bestLength: Math.max(prev.bestLength, length),
      bestScore: Math.max(prev.bestScore, score),
    },
    newBestLength,
    newBestScore,
  };
}
