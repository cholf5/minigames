/**
 * Pure rules for 节奏踏步 (Beat Tap).
 *
 * Four-lane falling-note rhythm game. The engine owns no timers and touches no DOM:
 * the UI feeds frame time through `advance()` and player input through `tap()`, so
 * chart generation, the song clock, judgment windows, combo scoring, accuracy,
 * grading, records and the phase state machine are deterministic and unit testable.
 *
 * Coordinates are time based: each note stores the chart time (`hitAt`) at which it
 * reaches the judgment line. Rendering derives a fall position from the clock and
 * the current speed setting without storing pixel state in the engine.
 */

export const LANE_COUNT = 4;
export const PERFECT_WINDOW_MS = 55;
export const GOOD_WINDOW_MS = 125;

export const OFFSET_LIMIT_MS = 120;
export const OFFSET_STEP_MS = 10;

export const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5] as const;
export type SpeedOption = (typeof SPEED_OPTIONS)[number];
export const DEFAULT_SPEED: SpeedOption = 1;

/** Travel time from the top of the field to the judgment line at 1× speed. */
export const BASE_TRAVEL_MS = 2200;
/** Countdown before the song clock starts (3 · 2 · 1). */
export const COUNTDOWN_MS = 2400;
export const COUNTDOWN_STEP_MS = 800;
/** Upper bound for a single clock step; protects against background-tab jumps. */
export const MAX_ADVANCE_MS = 1000;

export const MIN_LEAD_IN_MS = 2800;
export const TAIL_PAD_MS = 2400;

export const PERFECT_POINTS = 100;
export const GOOD_POINTS = 50;
export const COMBO_BONUS_STEP = 10;
export const COMBO_BONUS_PER_TIER = 10;
export const MAX_COMBO_BONUS = 100;
export const GOOD_ACCURACY_WEIGHT = 0.6;

export const GRADE_THRESHOLDS = { S: 95, A: 88, B: 75 } as const;

export const RECORDS_KEY = 'records';
export const SETTINGS_KEY = 'settings';

export type Difficulty = 'easy' | 'normal' | 'hard' | 'master';
export type Grade = 'S' | 'A' | 'B' | 'C';
export type Judgment = 'perfect' | 'good';
export type Phase = 'idle' | 'countdown' | 'playing' | 'paused' | 'finished';
export type NoteStatus = 'pending' | 'hit' | 'missed';

export const DIFFICULTY_ORDER: readonly Difficulty[] = ['easy', 'normal', 'hard', 'master'];
export const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  easy: '轻微',
  normal: '标准',
  hard: '高燃',
  master: '大师',
};

export interface TrackSpec {
  id: string;
  title: string;
  subtitle: string;
  difficulty: Difficulty;
  bpm: number;
  bars: number;
  /** Seed for the deterministic procedural chart generator. */
  seed: number;
}

/** Four original procedural beat tracks. Lengths are ~54–63 seconds (45–90 s window). */
export const TRACK_SPECS: readonly TrackSpec[] = [
  {
    id: 'stardust-stroll',
    title: '星尘漫步',
    subtitle: '四拍慢步，踩准每一颗星',
    difficulty: 'easy',
    bpm: 92,
    bars: 22,
    seed: 0x51a7d001,
  },
  {
    id: 'neon-pulse',
    title: '霓虹脉冲',
    subtitle: '八拍心跳，切分开始加速',
    difficulty: 'normal',
    bpm: 118,
    bars: 26,
    seed: 0x7e0b2c03,
  },
  {
    id: 'lava-sprint',
    title: '熔岩疾走',
    subtitle: '连续八分与十六分切分',
    difficulty: 'hard',
    bpm: 142,
    bars: 30,
    seed: 0x1a7a5e05,
  },
  {
    id: 'supernova-storm',
    title: '超新星风暴',
    subtitle: '高速连打与双踏爆发',
    difficulty: 'master',
    bpm: 168,
    bars: 34,
    seed: 0x5f0e2a07,
  },
];

const TRACK_BY_ID: ReadonlyMap<string, TrackSpec> = new Map(
  TRACK_SPECS.map((spec) => [spec.id, spec]),
);

export const DEFAULT_TRACK_ID = TRACK_SPECS[0]!.id;

export function getTrackSpec(id: string): TrackSpec | undefined {
  return TRACK_BY_ID.get(id);
}

export function isTrackId(value: unknown): value is string {
  return typeof value === 'string' && TRACK_BY_ID.has(value);
}

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard' || value === 'master';
}

export function isGrade(value: unknown): value is Grade {
  return value === 'S' || value === 'A' || value === 'B' || value === 'C';
}

/** Deterministic 32-bit PRNG (Mulberry32). Returns floats in [0, 1). */
export function createRng(seed: number): () => number {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampSample(rng: () => number): number {
  const raw = rng();
  return Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
}

/**
 * Maps a stored speed value to a supported speed option. Values outside the
 * supported range (or non-numbers) fall back to the default 1×; in-range values
 * snap to the nearest option.
 */
export function normalizeSpeed(value: unknown): SpeedOption {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SPEED;
  const min = SPEED_OPTIONS[0];
  const max = SPEED_OPTIONS[SPEED_OPTIONS.length - 1];
  if (value < min || value > max) return DEFAULT_SPEED;
  let best: SpeedOption = SPEED_OPTIONS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const option of SPEED_OPTIONS) {
    const distance = Math.abs(option - value);
    if (distance < bestDistance) {
      best = option;
      bestDistance = distance;
    }
  }
  return best;
}

/** Clamps and snaps a judgment offset to the ±120 ms range in 10 ms steps. */
export function sanitizeOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const clamped = Math.min(OFFSET_LIMIT_MS, Math.max(-OFFSET_LIMIT_MS, value));
  const snapped = Math.round(clamped / OFFSET_STEP_MS) * OFFSET_STEP_MS;
  return snapped === 0 ? 0 : snapped;
}

/** Travel time from the top edge to the judgment line for a given speed. */
export function travelMsForSpeed(speed: number): number {
  return BASE_TRAVEL_MS / normalizeSpeed(speed);
}

/**
 * Fall progress of a note: 0 at the spawn point (top), 1 at the judgment line,
 * values outside 0–1 mean not yet visible / already past the line.
 */
export function noteFallProgress(hitAt: number, judgeNowMs: number, travelMs: number): number {
  if (!Number.isFinite(hitAt) || !Number.isFinite(judgeNowMs) || !Number.isFinite(travelMs)) {
    return 0;
  }
  if (travelMs <= 0) return 1;
  return (judgeNowMs - (hitAt - travelMs)) / travelMs;
}

/** Vertical position (logical pixels) of a note between the top edge and the line. */
export function noteFallY(
  hitAt: number,
  judgeNowMs: number,
  travelMs: number,
  topY: number,
  judgeLineY: number,
): number {
  const progress = noteFallProgress(hitAt, judgeNowMs, travelMs);
  return topY + progress * (judgeLineY - topY);
}

/** Beat phase in [0, 1): 0 on the beat, approaching 1 just before the next beat. */
export function beatPhase(timeMs: number, bpm: number): number {
  if (!Number.isFinite(timeMs) || !Number.isFinite(bpm) || bpm <= 0) return 0;
  const beatMs = 60000 / bpm;
  return (((timeMs % beatMs) + beatMs) % beatMs) / beatMs;
}

/** Sharp beat pulse: 1 on each beat, decaying cubically to 0. */
export function beatPulse(timeMs: number, bpm: number): number {
  const inv = 1 - beatPhase(timeMs, bpm);
  return inv * inv * inv;
}

/** Classifies a timing error (judge time − note time) into a judgment. */
export function judgeTiming(deltaMs: number): Judgment | 'miss' {
  if (!Number.isFinite(deltaMs)) return 'miss';
  const abs = Math.abs(deltaMs);
  if (abs <= PERFECT_WINDOW_MS) return 'perfect';
  if (abs <= GOOD_WINDOW_MS) return 'good';
  return 'miss';
}

/** Combo bonus added to each hit: +10 per 10 combo, capped at +100. */
export function comboBonus(combo: number): number {
  const value = Number.isFinite(combo) ? Math.max(0, Math.floor(combo)) : 0;
  return Math.min(MAX_COMBO_BONUS, Math.floor(value / COMBO_BONUS_STEP) * COMBO_BONUS_PER_TIER);
}

/**
 * Accuracy percentage over judged notes so far (or the whole chart once finished).
 * Perfect = 100%, Good = 60%, Miss = 0%. No judgments yet reads as 100%.
 */
export function accuracyPercent(perfect: number, good: number, miss: number): number {
  const p = Number.isFinite(perfect) ? Math.max(0, Math.floor(perfect)) : 0;
  const g = Number.isFinite(good) ? Math.max(0, Math.floor(good)) : 0;
  const m = Number.isFinite(miss) ? Math.max(0, Math.floor(miss)) : 0;
  const total = p + g + m;
  if (total === 0) return 100;
  return ((p + g * GOOD_ACCURACY_WEIGHT) / total) * 100;
}

export function gradeForAccuracy(accuracy: number): Grade {
  if (!Number.isFinite(accuracy)) return 'C';
  if (accuracy >= GRADE_THRESHOLDS.S) return 'S';
  if (accuracy >= GRADE_THRESHOLDS.A) return 'A';
  if (accuracy >= GRADE_THRESHOLDS.B) return 'B';
  return 'C';
}

export const GRADE_RANK: Readonly<Record<Grade, number>> = { C: 0, B: 1, A: 2, S: 3 };

// ---------------------------------------------------------------------------
// Procedural charts
// ---------------------------------------------------------------------------

export interface Note {
  id: number;
  lane: number;
  /** Chart clock time (ms, song clock 0 = song start) when the note hits the line. */
  hitAt: number;
}

export interface Chart {
  trackId: string;
  difficulty: Difficulty;
  bpm: number;
  bars: number;
  beatMs: number;
  stepMs: number;
  barMs: number;
  leadInMs: number;
  durationMs: number;
  notes: readonly Note[];
}

interface RhythmCell {
  id: string;
  /** 16th-note offsets inside a 4/4 bar (0–15), always sorted ascending. */
  steps: readonly number[];
  weight: number;
}

const RHYTHM_CELLS: Readonly<Record<Difficulty, readonly RhythmCell[]>> = {
  easy: [
    { id: 'stroll', steps: [0, 4, 8, 12], weight: 3 },
    { id: 'skip', steps: [0, 4, 8, 10, 12], weight: 2 },
    { id: 'sway', steps: [0, 4, 6, 8, 12], weight: 2 },
    { id: 'breath', steps: [0, 4, 8, 12, 14], weight: 2 },
    { id: 'light', steps: [0, 8, 12], weight: 1 },
  ],
  normal: [
    { id: 'drive', steps: [0, 4, 8, 12], weight: 2 },
    { id: 'skip-step', steps: [0, 2, 4, 8, 10, 12], weight: 3 },
    { id: 'offbeat', steps: [0, 4, 6, 8, 12, 14], weight: 3 },
    { id: 'gallop', steps: [0, 2, 4, 8, 10, 12, 14], weight: 2 },
    { id: 'pulse8', steps: [0, 2, 4, 6, 8, 10, 12, 14], weight: 1 },
    { id: 'breathe', steps: [0, 4, 8, 12], weight: 1 },
  ],
  hard: [
    { id: 'pulse8', steps: [0, 2, 4, 6, 8, 10, 12, 14], weight: 3 },
    { id: 'kick', steps: [0, 2, 4, 7, 8, 10, 12, 14], weight: 2 },
    { id: 'stutter', steps: [0, 2, 4, 6, 8, 9, 10, 12, 14], weight: 2 },
    { id: 'clap', steps: [0, 2, 4, 6, 8, 10, 12, 13, 14], weight: 2 },
    { id: 'break', steps: [0, 2, 4, 8, 10, 12], weight: 2 },
    { id: 'half', steps: [0, 4, 6, 8, 10, 12, 14], weight: 1 },
  ],
  master: [
    { id: 'rush', steps: [0, 2, 4, 6, 8, 10, 12, 14], weight: 2 },
    { id: 'burst-a', steps: [0, 1, 2, 4, 6, 8, 9, 10, 12, 14], weight: 2 },
    { id: 'burst-b', steps: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14], weight: 2 },
    { id: 'roll', steps: [0, 2, 4, 5, 6, 8, 10, 12, 13, 14, 15], weight: 2 },
    { id: 'climax', steps: [0, 1, 2, 4, 5, 6, 8, 10, 11, 12, 14, 15], weight: 1 },
    { id: 'breathe', steps: [0, 4, 6, 8, 12, 14], weight: 2 },
  ],
};

export interface DensityCap {
  /** Hard cap on notes (including chord notes) inside any single bar. */
  maxNotesPerBar: number;
  /** Cap on the chart's average notes per second across its bar span. */
  maxAverageNps: number;
}

export const DENSITY_CAPS: Readonly<Record<Difficulty, DensityCap>> = {
  easy: { maxNotesPerBar: 6, maxAverageNps: 2.4 },
  normal: { maxNotesPerBar: 9, maxAverageNps: 4.0 },
  hard: { maxNotesPerBar: 12, maxAverageNps: 6.0 },
  master: { maxNotesPerBar: 16, maxAverageNps: 8.0 },
};

export const CHORD_CHANCE: Readonly<Record<Difficulty, number>> = {
  easy: 0.04,
  normal: 0.1,
  hard: 0.16,
  master: 0.18,
};

export const BREAK_BAR_CHANCE: Readonly<Record<Difficulty, number>> = {
  easy: 0.1,
  normal: 0.08,
  hard: 0.06,
  master: 0.04,
};

/** Maximum consecutive notes allowed on the same lane before the walker must move. */
export const MAX_LANE_REPEAT: Readonly<Record<Difficulty, number>> = {
  easy: 1,
  normal: 1,
  hard: 2,
  master: 2,
};

function lightestCell(cells: readonly RhythmCell[]): RhythmCell {
  let best = cells[0]!;
  for (const cell of cells) {
    if (cell.steps.length < best.steps.length) best = cell;
  }
  return best;
}

function pickCell(
  cells: readonly RhythmCell[],
  rng: () => number,
  avoidId: string | null,
): RhythmCell {
  const candidates = cells.filter((cell) => cell.id !== avoidId);
  const pool = candidates.length > 0 ? candidates : cells;
  let totalWeight = 0;
  for (const cell of pool) totalWeight += cell.weight;
  let roll = clampSample(rng) * totalWeight;
  for (const cell of pool) {
    roll -= cell.weight;
    if (roll < 0) return cell;
  }
  return pool[pool.length - 1]!;
}

interface LaneWalkState {
  lastLane: number;
  repeatCount: number;
  direction: number;
}

function pickNextLane(
  rng: () => number,
  state: LaneWalkState,
  maxRepeat: number,
): { lane: number; state: LaneWalkState } {
  if (state.lastLane < 0) {
    const lane = Math.floor(clampSample(rng) * LANE_COUNT);
    return {
      lane,
      state: { lastLane: lane, repeatCount: 1, direction: clampSample(rng) < 0.5 ? -1 : 1 },
    };
  }

  let direction = state.direction === 0 ? 1 : state.direction;
  let lane: number;
  if (clampSample(rng) < 0.62) {
    if (clampSample(rng) < 0.24) direction = -direction;
    let candidate = state.lastLane + direction;
    if (candidate < 0 || candidate >= LANE_COUNT) {
      direction = -direction;
      candidate = state.lastLane + direction;
    }
    lane = candidate;
  } else {
    lane = Math.floor(clampSample(rng) * LANE_COUNT);
  }

  if (lane === state.lastLane && state.repeatCount >= maxRepeat) {
    const others: number[] = [];
    for (let index = 0; index < LANE_COUNT; index += 1) {
      if (index !== state.lastLane) others.push(index);
    }
    lane = others[Math.floor(clampSample(rng) * others.length)] ?? others[0]!;
  }

  const repeatCount = lane === state.lastLane ? state.repeatCount + 1 : 1;
  return { lane, state: { lastLane: lane, repeatCount, direction } };
}

/** Picks a chord lane different from `lane`, preferring lanes outside `avoid`. */
function pickOtherLane(lane: number, rng: () => number, avoid: readonly number[] = []): number {
  const preferred: number[] = [];
  const fallback: number[] = [];
  for (let index = 0; index < LANE_COUNT; index += 1) {
    if (index === lane) continue;
    fallback.push(index);
    if (!avoid.includes(index)) preferred.push(index);
  }
  const pool = preferred.length > 0 ? preferred : fallback;
  return pool[Math.floor(clampSample(rng) * pool.length)] ?? pool[0]!;
}

/**
 * Builds a chart deterministically from a track spec and an injectable random source.
 * The same RNG sequence always yields the same notes.
 *
 * Guarantees:
 * - notes sorted by `hitAt`, then lane; ids are unique and sequential from 1;
 * - no two notes share the same lane and timestamp;
 * - the first note starts at the lead-in (≥ 2800 ms) and the chart ends with a
 *   ≥ 2400 ms tail after the last possible bar step;
 * - chords have at most two lanes and only land on the 8th-note grid;
 * - per-bar and average density stay within `DENSITY_CAPS[difficulty]`;
 * - easy / normal never repeat a lane on consecutive timestamps, and after a chord
 *   the next timestamp avoids both chord lanes (so no fast same-lane doubles);
 * - hard / master allow at most one same-lane repeat on consecutive timestamps.
 */
export function generateChart(spec: TrackSpec, rng: () => number = createRng(spec.seed)): Chart {
  const beatMs = 60000 / spec.bpm;
  const stepMs = beatMs / 4;
  const barMs = beatMs * 4;
  const leadInBeats = Math.max(4, Math.ceil(MIN_LEAD_IN_MS / beatMs));
  const leadInMs = leadInBeats * beatMs;
  const bars = Math.max(4, Math.floor(spec.bars));
  const durationMs = Math.round(leadInMs + bars * barMs + TAIL_PAD_MS);

  const cells = RHYTHM_CELLS[spec.difficulty];
  const light = lightestCell(cells);
  const caps = DENSITY_CAPS[spec.difficulty];
  const chordChance = CHORD_CHANCE[spec.difficulty];
  const breakChance = BREAK_BAR_CHANCE[spec.difficulty];
  const maxRepeat = MAX_LANE_REPEAT[spec.difficulty];
  const maxTotalNotes = Math.floor(caps.maxAverageNps * ((bars * barMs) / 1000));
  const minBarNotes = light.steps.length;

  const rawNotes: Array<{ lane: number; hitAt: number }> = [];
  let totalNotes = 0;
  let lastCellId: string | null = null;
  let previousWasBreak = false;
  let walk: LaneWalkState = { lastLane: -1, repeatCount: 0, direction: 1 };
  let previousLanes: number[] = [];

  for (let bar = 0; bar < bars; bar += 1) {
    const isFirst = bar === 0;
    const isLast = bar === bars - 1;
    const remainingBars = bars - 1 - bar;
    const minFuture = remainingBars * minBarNotes;

    let cell: RhythmCell;
    let isBreak = false;
    if (isFirst || isLast) {
      cell = light;
    } else if (!previousWasBreak && clampSample(rng) < breakChance) {
      cell = light;
      isBreak = true;
    } else {
      cell = pickCell(cells, rng, lastCellId);
      if (totalNotes + cell.steps.length + minFuture > maxTotalNotes) {
        cell = light;
      }
    }

    const allowChords = !isFirst && !isLast && !isBreak;
    let barNotes = 0;
    for (const step of cell.steps) {
      const hitAt = Math.round(leadInMs + bar * barMs + step * stepMs);
      let walked = pickNextLane(rng, walk, maxRepeat);
      let primaryLane = walked.lane;

      // Avoid quick same-lane doubles: easy/normal never repeat a lane from the
      // previous timestamp, and any chord forces the next timestamp onto fresh lanes.
      const avoidPrevious =
        previousLanes.length > 1 || (previousLanes.length === 1 && maxRepeat <= 1);
      if (avoidPrevious && previousLanes.includes(primaryLane)) {
        const fresh: number[] = [];
        for (let index = 0; index < LANE_COUNT; index += 1) {
          if (!previousLanes.includes(index)) fresh.push(index);
        }
        const chosen = fresh[Math.floor(clampSample(rng) * fresh.length)] ?? primaryLane;
        primaryLane = chosen;
        walked = {
          lane: chosen,
          state: { lastLane: chosen, repeatCount: 1, direction: walked.state.direction },
        };
      }
      walk = walked.state;
      rawNotes.push({ lane: primaryLane, hitAt });
      const stepLanes = [primaryLane];
      barNotes += 1;
      totalNotes += 1;

      const canChord =
        allowChords &&
        step % 2 === 0 &&
        barNotes + 1 <= caps.maxNotesPerBar &&
        totalNotes + 1 + minFuture <= maxTotalNotes;
      if (canChord && clampSample(rng) < chordChance) {
        const secondaryLane = pickOtherLane(primaryLane, rng, previousLanes);
        rawNotes.push({ lane: secondaryLane, hitAt });
        stepLanes.push(secondaryLane);
        barNotes += 1;
        totalNotes += 1;
      }
      previousLanes = stepLanes;
    }
    lastCellId = cell.id;
    previousWasBreak = isBreak;
  }

  rawNotes.sort((a, b) => (a.hitAt !== b.hitAt ? a.hitAt - b.hitAt : a.lane - b.lane));
  const notes: Note[] = rawNotes.map((note, index) => ({
    id: index + 1,
    lane: note.lane,
    hitAt: note.hitAt,
  }));

  return {
    trackId: spec.id,
    difficulty: spec.difficulty,
    bpm: spec.bpm,
    bars,
    beatMs,
    stepMs,
    barMs,
    leadInMs,
    durationMs,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Run state machine
// ---------------------------------------------------------------------------

export interface NoteState extends Note {
  status: NoteStatus;
  judgment: Judgment | null;
  judgedAtMs: number | null;
}

export interface RunResult {
  trackId: string;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  grade: Grade;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
  totalNotes: number;
  fullCombo: boolean;
  durationMs: number;
}

export type BeatEvent =
  | { type: 'countdown'; step: number }
  | { type: 'go' }
  | { type: 'miss'; note: NoteState }
  | { type: 'finish'; result: RunResult };

export type TapResult =
  | { kind: 'ignored'; reason: 'not-playing' | 'invalid-lane' }
  | { kind: 'empty'; lane: number }
  | { kind: 'early'; lane: number; deltaMs: number; combo: number }
  | {
      kind: 'hit';
      lane: number;
      noteId: number;
      judgment: Judgment;
      deltaMs: number;
      basePoints: number;
      comboBonus: number;
      gained: number;
      combo: number;
      maxCombo: number;
      score: number;
      accuracy: number;
    }
  | {
      kind: 'miss';
      lane: number;
      noteId: number;
      deltaMs: number;
      combo: number;
      score: number;
    };

export interface BeatEngineOptions {
  trackId?: string;
  /** Optional pre-built chart (mainly for tests); overrides procedural generation. */
  chart?: Chart;
  offsetMs?: number;
  speed?: number;
  /** Injectable random source for chart generation; defaults to a seeded PRNG. */
  rng?: () => number;
}

function clampDelta(deltaMs: number): number {
  if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs)) return 0;
  return Math.min(MAX_ADVANCE_MS, Math.max(0, deltaMs));
}

/**
 * One run's deterministic state machine.
 *
 * idle → startRun() → countdown → (COUNTDOWN_MS) → playing → (song end) → finished
 * countdown/playing ⇄ paused via pause()/resume().
 *
 * Judgment uses `judgeNow = nowMs - offsetMs`; notes, hit tests and auto-misses all
 * read that same clock so a calibration offset shifts visuals and judgment together.
 */
export class BeatEngine {
  phase: Phase = 'idle';
  track: TrackSpec;
  chart: Chart;
  notes: NoteState[] = [];
  nowMs = 0;
  countdownLeftMs = 0;
  speed: SpeedOption;
  offsetMs: number;
  score = 0;
  combo = 0;
  maxCombo = 0;
  perfect = 0;
  good = 0;
  miss = 0;
  result: RunResult | null = null;

  private pausedFrom: 'countdown' | 'playing' | null = null;
  private readonly rng: (() => number) | null;
  private readonly injectedChart: Chart | null;

  constructor(options: BeatEngineOptions = {}) {
    this.rng = options.rng ?? null;
    this.injectedChart = options.chart ?? null;
    this.speed = normalizeSpeed(options.speed ?? DEFAULT_SPEED);
    this.offsetMs = sanitizeOffset(options.offsetMs ?? 0);

    if (options.chart) {
      this.chart = options.chart;
      this.track =
        getTrackSpec(options.chart.trackId) ??
        getTrackSpec(options.trackId ?? DEFAULT_TRACK_ID) ??
        TRACK_SPECS[0]!;
    } else {
      this.track = getTrackSpec(options.trackId ?? DEFAULT_TRACK_ID) ?? TRACK_SPECS[0]!;
      this.chart = this.buildChart(this.track);
    }
    this.notes = this.freshNotes();
  }

  get travelMs(): number {
    return BASE_TRAVEL_MS / this.speed;
  }

  /** Chart-clock time used for note positions and judgment. */
  get judgeNowMs(): number {
    return this.nowMs - this.offsetMs;
  }

  get totalNotes(): number {
    return this.chart.notes.length;
  }

  get judgedCount(): number {
    return this.perfect + this.good + this.miss;
  }

  get pendingCount(): number {
    let count = 0;
    for (const note of this.notes) if (note.status === 'pending') count += 1;
    return count;
  }

  get countdownStep(): number {
    const inCountdown =
      this.phase === 'countdown' || (this.phase === 'paused' && this.pausedFrom === 'countdown');
    if (!inCountdown) return 0;
    return Math.max(1, Math.ceil(this.countdownLeftMs / COUNTDOWN_STEP_MS));
  }

  get progress(): number {
    if (this.phase === 'finished') return 1;
    if (this.phase === 'idle' || this.phase === 'countdown') return 0;
    if (this.chart.durationMs <= 0) return 0;
    return Math.min(1, Math.max(0, this.nowMs / this.chart.durationMs));
  }

  get accuracy(): number {
    return accuracyPercent(this.perfect, this.good, this.miss);
  }

  get grade(): Grade {
    return gradeForAccuracy(this.accuracy);
  }

  get isActive(): boolean {
    return this.phase === 'countdown' || this.phase === 'playing' || this.phase === 'paused';
  }

  /** Selects a different track. Only allowed while idle or finished. */
  setTrack(trackId: string): boolean {
    if (this.isActive) return false;
    const spec = getTrackSpec(trackId);
    if (!spec) return false;
    this.track = spec;
    this.chart = this.buildChart(spec);
    this.resetToIdle();
    return true;
  }

  /** Clears the current run and returns to the start screen without changing track. */
  resetToIdle(): void {
    this.phase = 'idle';
    this.pausedFrom = null;
    this.nowMs = 0;
    this.countdownLeftMs = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfect = 0;
    this.good = 0;
    this.miss = 0;
    this.result = null;
    this.notes = this.freshNotes();
  }

  /**
   * Starts a fresh run (or restarts from any phase): resets stats and enters the
   * 3-2-1 countdown. Used by start / restart / R.
   */
  startRun(): boolean {
    this.resetToIdle();
    this.phase = 'countdown';
    this.countdownLeftMs = COUNTDOWN_MS;
    return true;
  }

  /** Changes fall speed; allowed at any time (UI only exposes it when not playing). */
  setSpeed(speed: number): SpeedOption {
    this.speed = normalizeSpeed(speed);
    return this.speed;
  }

  /** Changes the judgment offset in ms; snapped to ±120 ms in 10 ms steps. */
  setOffset(offsetMs: number): number {
    this.offsetMs = sanitizeOffset(offsetMs);
    return this.offsetMs;
  }

  pause(): boolean {
    if (this.phase !== 'countdown' && this.phase !== 'playing') return false;
    this.pausedFrom = this.phase;
    this.phase = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.phase !== 'paused' || this.pausedFrom === null) return false;
    this.phase = this.pausedFrom;
    this.pausedFrom = null;
    return true;
  }

  /**
   * Advances the clock by a clamped delta and returns everything that happened:
   * countdown ticks, GO, auto-missed notes and the finish result.
   */
  advance(deltaMs: number): BeatEvent[] {
    const events: BeatEvent[] = [];
    const delta = clampDelta(deltaMs);
    if (delta <= 0) return events;

    if (this.phase === 'countdown') {
      const before = this.countdownLeftMs;
      const after = Math.max(0, before - delta);
      const beforeStep = Math.ceil(before / COUNTDOWN_STEP_MS);
      const afterStep = Math.ceil(after / COUNTDOWN_STEP_MS);
      for (let step = beforeStep - 1; step >= Math.max(1, afterStep); step -= 1) {
        events.push({ type: 'countdown', step });
      }
      this.countdownLeftMs = after;
      if (after <= 0) {
        this.phase = 'playing';
        this.nowMs = 0;
        events.push({ type: 'go' });
      }
      return events;
    }

    if (this.phase !== 'playing') return events;

    this.nowMs = Math.min(this.chart.durationMs, this.nowMs + delta);
    const judgeNow = this.judgeNowMs;
    for (const note of this.notes) {
      if (note.status === 'pending' && judgeNow > note.hitAt + GOOD_WINDOW_MS) {
        this.markMissed(note, judgeNow);
        events.push({ type: 'miss', note });
      }
    }

    if (this.nowMs >= this.chart.durationMs) {
      // Defensive: with the chart tail every note is already resolved by now.
      for (const note of this.notes) {
        if (note.status === 'pending') {
          this.markMissed(note, judgeNow);
          events.push({ type: 'miss', note });
        }
      }
      const result = this.finish();
      events.push({ type: 'finish', result });
    }
    return events;
  }

  /**
   * Registers a tap on one lane at the current judge time.
   * - no pending note in the lane → `empty` (no penalty, combo preserved)
   * - nearest note still earlier than the Good window → `early` (no penalty)
   * - inside Perfect / Good window → hit, score + combo bonus
   * - a note already beyond the window (defensive) → miss
   */
  tap(lane: number): TapResult {
    if (this.phase !== 'playing') return { kind: 'ignored', reason: 'not-playing' };
    if (!Number.isInteger(lane) || lane < 0 || lane >= LANE_COUNT) {
      return { kind: 'ignored', reason: 'invalid-lane' };
    }

    const judgeNow = this.judgeNowMs;
    let candidate: NoteState | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const note of this.notes) {
      if (note.lane !== lane || note.status !== 'pending') continue;
      const distance = Math.abs(note.hitAt - judgeNow);
      if (distance < bestDistance) {
        candidate = note;
        bestDistance = distance;
      }
    }

    if (!candidate) return { kind: 'empty', lane };

    const deltaMs = judgeNow - candidate.hitAt;
    if (deltaMs < -GOOD_WINDOW_MS) {
      return { kind: 'early', lane, deltaMs, combo: this.combo };
    }

    const judgment = judgeTiming(deltaMs);
    if (judgment === 'miss') {
      this.markMissed(candidate, judgeNow);
      return {
        kind: 'miss',
        lane,
        noteId: candidate.id,
        deltaMs,
        combo: this.combo,
        score: this.score,
      };
    }

    candidate.status = 'hit';
    candidate.judgment = judgment;
    candidate.judgedAtMs = judgeNow;
    this.combo += 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    if (judgment === 'perfect') this.perfect += 1;
    else this.good += 1;

    const basePoints = judgment === 'perfect' ? PERFECT_POINTS : GOOD_POINTS;
    const bonus = comboBonus(this.combo);
    const gained = basePoints + bonus;
    this.score += gained;

    return {
      kind: 'hit',
      lane,
      noteId: candidate.id,
      judgment,
      deltaMs,
      basePoints,
      comboBonus: bonus,
      gained,
      combo: this.combo,
      maxCombo: this.maxCombo,
      score: this.score,
      accuracy: this.accuracy,
    };
  }

  private buildChart(spec: TrackSpec): Chart {
    if (this.injectedChart && this.injectedChart.trackId === spec.id) return this.injectedChart;
    return generateChart(spec, this.rng ?? createRng(spec.seed));
  }

  private freshNotes(): NoteState[] {
    return this.chart.notes.map((note) => ({
      ...note,
      status: 'pending',
      judgment: null,
      judgedAtMs: null,
    }));
  }

  private markMissed(note: NoteState, judgeNow: number): void {
    note.status = 'missed';
    note.judgment = null;
    note.judgedAtMs = judgeNow;
    this.miss += 1;
    this.combo = 0;
  }

  private finish(): RunResult {
    this.phase = 'finished';
    this.pausedFrom = null;
    const accuracy = this.accuracy;
    const result: RunResult = {
      trackId: this.track.id,
      difficulty: this.track.difficulty,
      score: this.score,
      accuracy,
      grade: gradeForAccuracy(accuracy),
      maxCombo: this.maxCombo,
      perfect: this.perfect,
      good: this.good,
      miss: this.miss,
      totalNotes: this.totalNotes,
      fullCombo: this.miss === 0 && this.judgedCount > 0,
      durationMs: this.chart.durationMs,
    };
    this.result = result;
    return result;
  }
}

// ---------------------------------------------------------------------------
// Records & settings
// ---------------------------------------------------------------------------

export interface TrackRecord {
  bestScore: number;
  bestGrade: Grade | null;
  bestAccuracy: number;
  maxCombo: number;
  plays: number;
}

export const EMPTY_TRACK_RECORD: Readonly<TrackRecord> = Object.freeze({
  bestScore: 0,
  bestGrade: null,
  bestAccuracy: 0,
  maxCombo: 0,
  plays: 0,
});

export type RecordBook = Record<string, TrackRecord>;

export interface RecordUpdate {
  book: RecordBook;
  record: TrackRecord;
  newBestScore: boolean;
  newBestGrade: boolean;
  newBestAccuracy: boolean;
  newMaxCombo: boolean;
}

export function createEmptyRecordBook(): RecordBook {
  const book: RecordBook = {};
  for (const spec of TRACK_SPECS) book[spec.id] = { ...EMPTY_TRACK_RECORD };
  return book;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value));
}

function sanitizeAccuracyValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, value);
}

/** Validates arbitrary stored JSON into one clean track record. */
export function sanitizeTrackRecord(value: unknown): TrackRecord {
  if (!isRecord(value)) return { ...EMPTY_TRACK_RECORD };
  const bestScore = sanitizeCount(value.bestScore);
  const bestAccuracy = sanitizeAccuracyValue(value.bestAccuracy);
  const maxCombo = sanitizeCount(value.maxCombo);
  const plays = sanitizeCount(value.plays);
  const hasResult = bestScore > 0 || bestAccuracy > 0 || maxCombo > 0;
  let bestGrade: Grade | null = null;
  if (hasResult) {
    bestGrade = isGrade(value.bestGrade) ? value.bestGrade : gradeForAccuracy(bestAccuracy);
  }
  return { bestScore, bestGrade, bestAccuracy, maxCombo, plays };
}

/** Validates stored records for every known track, dropping unknown ids and bad fields. */
export function sanitizeRecordBook(value: unknown): RecordBook {
  const book = createEmptyRecordBook();
  if (!isRecord(value)) return book;
  for (const spec of TRACK_SPECS) {
    if (Object.prototype.hasOwnProperty.call(value, spec.id)) {
      book[spec.id] = sanitizeTrackRecord(value[spec.id]);
    }
  }
  return book;
}

/** Immutably folds one finished run into the record book. */
export function mergeRunRecord(previous: unknown, result: RunResult): RecordUpdate {
  const clean = sanitizeRecordBook(previous);
  const existing = clean[result.trackId];
  if (!existing || !getTrackSpec(result.trackId)) {
    return {
      book: clean,
      record: { ...EMPTY_TRACK_RECORD },
      newBestScore: false,
      newBestGrade: false,
      newBestAccuracy: false,
      newMaxCombo: false,
    };
  }

  const score = sanitizeCount(result.score);
  const accuracy = sanitizeAccuracyValue(result.accuracy);
  const maxCombo = sanitizeCount(result.maxCombo);
  const grade = isGrade(result.grade) ? result.grade : gradeForAccuracy(accuracy);

  const newBestScore = score > existing.bestScore;
  const hasResult = score > 0 || accuracy > 0 || maxCombo > 0;
  const newBestGrade =
    existing.bestGrade === null
      ? hasResult && grade !== 'C'
      : GRADE_RANK[grade] > GRADE_RANK[existing.bestGrade];
  const newBestAccuracy = accuracy > existing.bestAccuracy;
  const newMaxCombo = maxCombo > existing.maxCombo;
  const bestGrade: Grade =
    existing.bestGrade === null
      ? grade
      : GRADE_RANK[grade] > GRADE_RANK[existing.bestGrade]
        ? grade
        : existing.bestGrade;

  const record: TrackRecord = {
    bestScore: Math.max(existing.bestScore, score),
    bestGrade,
    bestAccuracy: Math.max(existing.bestAccuracy, accuracy),
    maxCombo: Math.max(existing.maxCombo, maxCombo),
    plays: existing.plays + 1,
  };

  return {
    book: { ...clean, [result.trackId]: record },
    record,
    newBestScore,
    newBestGrade,
    newBestAccuracy,
    newMaxCombo,
  };
}

export interface BeatSettings {
  trackId: string;
  speed: SpeedOption;
  offsetMs: number;
}

export const DEFAULT_SETTINGS: Readonly<BeatSettings> = Object.freeze({
  trackId: DEFAULT_TRACK_ID,
  speed: DEFAULT_SPEED,
  offsetMs: 0,
});

/** Validates stored settings; corrupt or unknown fields fall back to safe defaults. */
export function sanitizeSettings(value: unknown): BeatSettings {
  if (!isRecord(value)) return { ...DEFAULT_SETTINGS };
  return {
    trackId: isTrackId(value.trackId) ? value.trackId : DEFAULT_TRACK_ID,
    speed: normalizeSpeed(value.speed),
    offsetMs: sanitizeOffset(value.offsetMs),
  };
}
