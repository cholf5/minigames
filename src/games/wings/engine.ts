/**
 * Pure rules for Wings (振翅飞行).
 *
 * A fixed logical 880×640 field. The canvas renderer scales and centres this field
 * uniformly inside whatever canvas it is given, so desktop, portrait phones and landscape
 * phones all keep the same playable proportions. Nothing here touches the DOM, timers or
 * audio: the engine advances by a clamped delta time with fixed physics sub-steps, and
 * every random obstacle placement goes through an injectable RNG, so the whole rule set
 * stays deterministic and unit-testable in Node.
 *
 * Rules:
 * - The clockwork paper kite holds its X and is pulled down by gravity. Each flap gives an
 *   upward impulse. Touching a stone pillar, the ground, or flying out of the top ends the
 *   run.
 * - Pillars scroll from right to left. Passing one adds exactly one point.
 * - Difficulty (relaxed / standard / challenge) changes gravity, impulse, base gap, base
 *   spacing and scroll speed. Every SCORE_PER_STAGE points raise the stage (up to
 *   MAX_STAGE): the world speeds up, the gap narrows and pillars come a little closer.
 *   Gap height, spacing and speed are clamped so the hardest stage stays fair.
 * - The vertical jump between two consecutive gaps is limited per difficulty, so every
 *   layout stays reachable.
 *
 * State machine: idle → ready (start) → playing (first flap) → over (crash);
 * ready/playing can be paused and resumed back into the same state.
 */

export const FIELD_WIDTH = 880;
export const FIELD_HEIGHT = 640;
/** Height of the grassy ground band at the bottom of the field. */
export const GROUND_HEIGHT = 68;
/** Y of the ground surface; anything below it is unreachable. */
export const GROUND_Y = FIELD_HEIGHT - GROUND_HEIGHT;

export const KITE_X = 232;
export const KITE_RADIUS = 22;
/** Collision circle is slightly smaller than the artwork so near misses feel fair. */
export const COLLISION_FORGIVENESS = 3;
export const HIT_RADIUS = KITE_RADIUS - COLLISION_FORGIVENESS;
export const KITE_START_Y = 290;

export const OBSTACLE_WIDTH = 84;
/** Decorative cap band height on the gap-facing end of every pillar. */
export const OBSTACLE_CAP = 14;
/** First obstacle enters just beyond the right edge of the field. */
export const FIRST_OBSTACLE_X = FIELD_WIDTH + 96;
/** Right-most position at which a new obstacle may be spawned (just off-screen). */
export const SPAWN_LINE = FIELD_WIDTH + 110;

export const GAP_TOP_MARGIN = 56;
export const GAP_BOTTOM_MARGIN = 44;

export const SCORE_PER_STAGE = 6;
export const MAX_STAGE = 6;

/** Largest delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics / collision sub-step, keeps fast motion from tunnelling through a pillar. */
export const MAX_SUBSTEP = 1 / 240;

export const MAX_STORED_SCORE = 9_999_999;
export const MAX_STORED_COUNT = 99_999_999;
export const MAX_STORED_TOTAL = 9_999_999_999;

/** Storage keys inside the `mini-games:wings:` namespace. */
export const DIFFICULTY_KEY = 'difficulty';
export const RECORDS_KEY = 'records';

export type DifficultyId = 'relaxed' | 'standard' | 'challenge';
export type RunGrade = 'gold' | 'silver' | 'bronze' | 'none';
export type WingsStatus = 'idle' | 'ready' | 'playing' | 'paused' | 'over';
export type CrashReason = 'obstacle' | 'ground' | 'ceiling';

export interface MedalThresholds {
  bronze: number;
  silver: number;
  gold: number;
}

export interface DifficultySpec {
  id: DifficultyId;
  label: string;
  /** Downward acceleration, logical units per second squared. */
  gravity: number;
  /** Upward impulse applied by one flap, logical units per second (negative = up). */
  flapVelocity: number;
  maxFallSpeed: number;
  maxRiseSpeed: number;
  baseGap: number;
  minGap: number;
  gapStep: number;
  baseSpacing: number;
  minSpacing: number;
  spacingStep: number;
  baseSpeed: number;
  maxSpeed: number;
  speedStep: number;
  /** Largest vertical jump between the centres of two consecutive gaps. */
  maxGapShift: number;
  medals: MedalThresholds;
}

export const DIFFICULTY_ORDER: readonly DifficultyId[] = ['relaxed', 'standard', 'challenge'];

export const DIFFICULTIES: Readonly<Record<DifficultyId, DifficultySpec>> = {
  relaxed: {
    id: 'relaxed',
    label: '悠闲',
    gravity: 1260,
    flapVelocity: -390,
    maxFallSpeed: 540,
    maxRiseSpeed: -460,
    baseGap: 260,
    minGap: 210,
    gapStep: 10,
    baseSpacing: 350,
    minSpacing: 300,
    spacingStep: 10,
    baseSpeed: 150,
    maxSpeed: 205,
    speedStep: 11,
    maxGapShift: 150,
    medals: { bronze: 5, silver: 12, gold: 25 },
  },
  standard: {
    id: 'standard',
    label: '标准',
    gravity: 1500,
    flapVelocity: -425,
    maxFallSpeed: 640,
    maxRiseSpeed: -500,
    baseGap: 232,
    minGap: 177,
    gapStep: 11,
    baseSpacing: 330,
    minSpacing: 280,
    spacingStep: 10,
    baseSpeed: 175,
    maxSpeed: 245,
    speedStep: 14,
    maxGapShift: 165,
    medals: { bronze: 4, silver: 10, gold: 20 },
  },
  challenge: {
    id: 'challenge',
    label: '挑战',
    gravity: 1720,
    flapVelocity: -465,
    maxFallSpeed: 700,
    maxRiseSpeed: -530,
    baseGap: 212,
    minGap: 162,
    gapStep: 10,
    baseSpacing: 320,
    minSpacing: 280,
    spacingStep: 8,
    baseSpeed: 190,
    maxSpeed: 270,
    speedStep: 16,
    maxGapShift: 135,
    medals: { bronze: 3, silver: 8, gold: 15 },
  },
};

export interface KiteState {
  x: number;
  y: number;
  vy: number;
  radius: number;
}

export interface ObstacleState {
  id: number;
  /** Left edge of the pillar pair. */
  x: number;
  /** Top edge of the safe gap (also the bottom of the upper pillar). */
  gapTop: number;
  gapHeight: number;
  /** True once this obstacle has been counted, so each one scores exactly once. */
  scored: boolean;
  /** Decorative variant (pinwheel colours / moss details), deterministic from id. */
  variant: number;
}

export interface RunSummary {
  score: number;
  time: number;
  stage: number;
  flaps: number;
  reason: CrashReason | null;
  grade: RunGrade;
  difficulty: DifficultyId;
}

export interface WingsState {
  status: WingsStatus;
  difficulty: DifficultyId;
  /** Time spent actually flying in the current run, in seconds. */
  time: number;
  score: number;
  /** 1-based difficulty stage derived from the score. */
  stage: number;
  kite: KiteState;
  obstacles: ObstacleState[];
  nextId: number;
  flaps: number;
  /** World distance scrolled during the current run, in logical units. */
  distance: number;
  crashReason: CrashReason | null;
  pausedFrom: 'ready' | 'playing' | null;
}

export type WingsEvent =
  | { type: 'score'; score: number; stage: number; x: number; y: number }
  | { type: 'stage-up'; stage: number }
  | { type: 'crash'; reason: CrashReason; x: number; y: number }
  | { type: 'game-over'; summary: RunSummary };

export interface WingsEngineOptions {
  difficulty?: DifficultyId;
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/** Persisted best score, medal and play stats for one difficulty. */
export interface DifficultyRecord {
  best: number;
  bestGrade: RunGrade;
  runs: number;
  totalScore: number;
  totalFlaps: number;
}

export type RecordBook = Record<DifficultyId, DifficultyRecord>;

export interface RunResult {
  score: number;
  grade: RunGrade;
  flaps: number;
}

export interface RecordResult {
  book: RecordBook;
  previousBest: number;
  newRecord: boolean;
  improvedGrade: boolean;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isDifficultyId(value: unknown): value is DifficultyId {
  return value === 'relaxed' || value === 'standard' || value === 'challenge';
}

/** Coerces unknown stored data into a valid difficulty id (defaults to standard). */
export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : 'standard';
}

export function difficultySpec(difficulty: DifficultyId): DifficultySpec {
  return DIFFICULTIES[difficulty] ?? DIFFICULTIES.standard;
}

export function clampStage(stage: number): number {
  if (!Number.isFinite(stage)) return 1;
  return Math.min(MAX_STAGE, Math.max(1, Math.floor(stage)));
}

/** Difficulty stage for a score: a new stage every SCORE_PER_STAGE points, capped. */
export function stageForScore(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 1;
  return clampStage(1 + Math.floor(score / SCORE_PER_STAGE));
}

/** World scroll speed for a stage, in logical units per second. */
export function speedForStage(difficulty: DifficultyId, stage: number): number {
  const spec = difficultySpec(difficulty);
  const s = clampStage(stage);
  return Math.min(spec.maxSpeed, spec.baseSpeed + (s - 1) * spec.speedStep);
}

/** Vertical gap height for a stage; gets tighter every stage, never below minGap. */
export function gapForStage(difficulty: DifficultyId, stage: number): number {
  const spec = difficultySpec(difficulty);
  const s = clampStage(stage);
  return Math.max(spec.minGap, spec.baseGap - (s - 1) * spec.gapStep);
}

/** Horizontal distance between consecutive pillars for a stage. */
export function spacingForStage(difficulty: DifficultyId, stage: number): number {
  const spec = difficultySpec(difficulty);
  const s = clampStage(stage);
  return Math.max(spec.minSpacing, spec.baseSpacing - (s - 1) * spec.spacingStep);
}

/** Lowest and highest allowed gap centre for a gap height. */
export function gapCenterBounds(gapHeight: number): { min: number; max: number } {
  const half = Math.max(0, gapHeight) / 2;
  const min = GAP_TOP_MARGIN + half;
  return {
    min,
    max: Math.max(min, GROUND_Y - GAP_BOTTOM_MARGIN - half),
  };
}

/**
 * Picks the next gap. The centre is drawn from the RNG, clamped inside the field margins
 * and limited to a reachable jump from the previous gap centre.
 */
export function nextGap(
  difficulty: DifficultyId,
  stage: number,
  previousCenter: number | null,
  rng: () => number,
): { gapTop: number; gapHeight: number } {
  const spec = difficultySpec(difficulty);
  const gapHeight = gapForStage(difficulty, stage);
  const { min, max } = gapCenterBounds(gapHeight);
  const sample = rng();
  const roll = typeof sample === 'number' && Number.isFinite(sample) ? clamp(sample, 0, 1) : 0.5;
  let center = min + roll * (max - min);
  if (previousCenter !== null && Number.isFinite(previousCenter)) {
    center = clamp(center, previousCenter - spec.maxGapShift, previousCenter + spec.maxGapShift);
  }
  center = clamp(center, min, max);
  return { gapTop: center - gapHeight / 2, gapHeight };
}

/** Circle-vs-rectangle overlap used for every pillar collision. */
export function circleHitsRect(
  cx: number,
  cy: number,
  radius: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): boolean {
  if (rw <= 0 || rh <= 0 || radius <= 0) return false;
  const nearestX = clamp(cx, rx, rx + rw);
  const nearestY = clamp(cy, ry, ry + rh);
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

/** True when the kite (with collision forgiveness) touches either pillar of a gap. */
export function kiteHitsObstacle(
  kite: Pick<KiteState, 'x' | 'y' | 'radius'>,
  obstacle: Pick<ObstacleState, 'x' | 'gapTop' | 'gapHeight'>,
): boolean {
  const radius = Math.max(1, kite.radius - COLLISION_FORGIVENESS);
  const gapBottom = obstacle.gapTop + obstacle.gapHeight;
  return (
    circleHitsRect(kite.x, kite.y, radius, obstacle.x, 0, OBSTACLE_WIDTH, obstacle.gapTop) ||
    circleHitsRect(
      kite.x,
      kite.y,
      radius,
      obstacle.x,
      gapBottom,
      OBSTACLE_WIDTH,
      Math.max(0, GROUND_Y - gapBottom),
    )
  );
}

/** Visual tilt for a vertical velocity, in radians (negative = nose up). */
export function kiteAngle(vy: number): number {
  return clamp(vy * 0.00115, -0.42, 0.9);
}

const GRADE_RANK: Readonly<Record<RunGrade, number>> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

export function gradeRank(grade: RunGrade): number {
  return GRADE_RANK[grade] ?? 0;
}

export function higherGrade(a: RunGrade, b: RunGrade): RunGrade {
  return gradeRank(a) >= gradeRank(b) ? a : b;
}

/** Medal rating for a score in a difficulty. */
export function rateRun(score: number, difficulty: DifficultyId): RunGrade {
  if (!Number.isFinite(score)) return 'none';
  const { medals } = difficultySpec(difficulty);
  if (score >= medals.gold) return 'gold';
  if (score >= medals.silver) return 'silver';
  if (score >= medals.bronze) return 'bronze';
  return 'none';
}

function toSafeCount(raw: unknown, max: number): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

/** Coerces a stored best score into a bounded non-negative integer. */
export function sanitizeBest(value: unknown): number {
  return toSafeCount(value, MAX_STORED_SCORE);
}

export function sanitizeGrade(value: unknown): RunGrade {
  return value === 'gold' || value === 'silver' || value === 'bronze' || value === 'none'
    ? value
    : 'none';
}

export function emptyRecord(): DifficultyRecord {
  return { best: 0, bestGrade: 'none', runs: 0, totalScore: 0, totalFlaps: 0 };
}

export function emptyBook(): RecordBook {
  return { relaxed: emptyRecord(), standard: emptyRecord(), challenge: emptyRecord() };
}

export function sanitizeDifficultyRecord(raw: unknown): DifficultyRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyRecord();
  const record = raw as Record<string, unknown>;
  return {
    best: sanitizeBest(record.best),
    bestGrade: sanitizeGrade(record.bestGrade),
    runs: toSafeCount(record.runs, MAX_STORED_COUNT),
    totalScore: toSafeCount(record.totalScore, MAX_STORED_TOTAL),
    totalFlaps: toSafeCount(record.totalFlaps, MAX_STORED_COUNT),
  };
}

/**
 * Coerces untrusted storage data into a complete record book. Missing or corrupt
 * difficulties fall back to empty records, and a missing medal is repaired from the best
 * score so saved data always stays self-consistent.
 */
export function sanitizeRecordBook(raw: unknown): RecordBook {
  const book = emptyBook();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return book;
  const source = raw as Record<string, unknown>;
  for (const id of DIFFICULTY_ORDER) {
    const record = sanitizeDifficultyRecord(source[id]);
    record.bestGrade = higherGrade(record.bestGrade, rateRun(record.best, id));
    book[id] = record;
  }
  return book;
}

/** Returns a new record book with one finished run counted. Never mutates the input. */
export function recordRun(
  book: RecordBook,
  difficulty: DifficultyId,
  run: RunResult,
): RecordResult {
  const current = book[difficulty] ?? emptyRecord();
  const score = sanitizeBest(run.score);
  const flaps = toSafeCount(run.flaps, MAX_STORED_COUNT);
  const grade = sanitizeGrade(run.grade);
  const previousBest = sanitizeBest(current.best);
  const previousGrade = sanitizeGrade(current.bestGrade);
  const newRecord = score > previousBest;
  const improvedGrade = gradeRank(grade) > gradeRank(previousGrade);
  const best = Math.max(previousBest, score);
  const next: DifficultyRecord = {
    best,
    bestGrade: higherGrade(previousGrade, higherGrade(grade, rateRun(best, difficulty))),
    runs: Math.min(MAX_STORED_COUNT, toSafeCount(current.runs, MAX_STORED_COUNT) + 1),
    totalScore: Math.min(
      MAX_STORED_TOTAL,
      toSafeCount(current.totalScore, MAX_STORED_TOTAL) + score,
    ),
    totalFlaps: Math.min(
      MAX_STORED_COUNT,
      toSafeCount(current.totalFlaps, MAX_STORED_COUNT) + flaps,
    ),
  };
  return {
    book: { ...book, [difficulty]: next },
    previousBest,
    newRecord,
    improvedGrade,
  };
}

function createState(difficulty: DifficultyId): WingsState {
  return {
    status: 'idle',
    difficulty,
    time: 0,
    score: 0,
    stage: 1,
    kite: {
      x: KITE_X,
      y: KITE_START_Y,
      vy: 0,
      radius: KITE_RADIUS,
    },
    obstacles: [],
    nextId: 1,
    flaps: 0,
    distance: 0,
    crashReason: null,
    pausedFrom: null,
  };
}

export class WingsEngine {
  private readonly rng: () => number;
  state: WingsState;

  constructor(options: WingsEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState(sanitizeDifficulty(options.difficulty));
  }

  get status(): WingsStatus {
    return this.state.status;
  }

  get difficulty(): DifficultyId {
    return this.state.difficulty;
  }

  get score(): number {
    return this.state.score;
  }

  get stage(): number {
    return this.state.stage;
  }

  get kite(): KiteState {
    return this.state.kite;
  }

  get obstacles(): readonly ObstacleState[] {
    return this.state.obstacles;
  }

  /** Returns to the idle screen, keeping the selected difficulty. */
  reset(): void {
    this.state = createState(this.state.difficulty);
  }

  /**
   * Selects a difficulty and returns to its idle screen. Refused while a run is live, so a
   * run can never change rules mid-air; picking the already active difficulty still resets
   * from ready or the end card back to idle.
   */
  setDifficulty(difficulty: DifficultyId): boolean {
    if (!isDifficultyId(difficulty)) return false;
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.state = createState(difficulty);
    return true;
  }

  /** Moves from idle or the end card to the "ready" screen. */
  start(): boolean {
    if (this.state.status !== 'idle' && this.state.status !== 'over') return false;
    this.state = createState(this.state.difficulty);
    this.state.status = 'ready';
    return true;
  }

  /** Resets and enters the "ready" screen from any state (R key / restart button). */
  restart(): boolean {
    this.state = createState(this.state.difficulty);
    this.state.status = 'ready';
    return true;
  }

  pause(): boolean {
    const state = this.state;
    if (state.status !== 'ready' && state.status !== 'playing') return false;
    state.pausedFrom = state.status;
    state.status = 'paused';
    return true;
  }

  resume(): boolean {
    const state = this.state;
    if (state.status !== 'paused' || state.pausedFrom === null) return false;
    state.status = state.pausedFrom;
    state.pausedFrom = null;
    return true;
  }

  /**
   * One upward impulse. In the "ready" state the first flap also launches the run, spawns
   * the first pillars and applies the impulse.
   */
  flap(): boolean {
    const state = this.state;
    if (state.status !== 'ready' && state.status !== 'playing') return false;
    const spec = difficultySpec(state.difficulty);
    if (state.status === 'ready') {
      state.status = 'playing';
      this.spawnObstacles();
    }
    const kite = state.kite;
    kite.vy = Math.max(spec.maxRiseSpeed, spec.flapVelocity);
    state.flaps += 1;
    return true;
  }

  /** Advances the run, returning everything that happened this frame. */
  update(delta: number): WingsEvent[] {
    const events: WingsEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const dt = clamp(delta, 0, MAX_FRAME_DT);
    if (!(dt > 0)) return events;

    let remaining = dt;
    while (remaining > 1e-9) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
      if (this.state.status !== 'playing') break;
    }
    return events;
  }

  summary(): RunSummary {
    const state = this.state;
    return {
      score: state.score,
      time: state.time,
      stage: state.stage,
      flaps: state.flaps,
      reason: state.crashReason,
      grade: rateRun(state.score, state.difficulty),
      difficulty: state.difficulty,
    };
  }

  private step(dt: number, events: WingsEvent[]): void {
    const state = this.state;
    const kite = state.kite;
    const spec = difficultySpec(state.difficulty);
    const speed = speedForStage(state.difficulty, state.stage);

    state.time += dt;
    state.distance += speed * dt;

    kite.vy = clamp(kite.vy + spec.gravity * dt, spec.maxRiseSpeed, spec.maxFallSpeed);
    kite.y += kite.vy * dt;

    for (const obstacle of state.obstacles) obstacle.x -= speed * dt;

    for (const obstacle of state.obstacles) {
      if (kiteHitsObstacle(kite, obstacle)) {
        this.crash('obstacle', events);
        return;
      }
    }

    const hitRadius = Math.max(1, kite.radius - COLLISION_FORGIVENESS);
    if (kite.y - hitRadius <= 0) {
      kite.y = hitRadius;
      this.crash('ceiling', events);
      return;
    }
    if (kite.y + hitRadius >= GROUND_Y) {
      kite.y = GROUND_Y - hitRadius;
      this.crash('ground', events);
      return;
    }

    this.scoreObstacles(events);
    this.removeOffscreenObstacles();
    this.spawnObstacles();
  }

  private scoreObstacles(events: WingsEvent[]): void {
    const state = this.state;
    for (const obstacle of state.obstacles) {
      if (obstacle.scored || obstacle.x + OBSTACLE_WIDTH >= state.kite.x) continue;
      obstacle.scored = true;
      state.score += 1;
      events.push({
        type: 'score',
        score: state.score,
        stage: state.stage,
        x: obstacle.x + OBSTACLE_WIDTH,
        y: obstacle.gapTop + obstacle.gapHeight / 2,
      });
      const nextStage = stageForScore(state.score);
      if (nextStage > state.stage) {
        state.stage = nextStage;
        events.push({ type: 'stage-up', stage: nextStage });
      }
    }
  }

  private spawnObstacles(): void {
    const state = this.state;
    let guard = 0;
    while (guard < 8) {
      guard += 1;
      const last = state.obstacles[state.obstacles.length - 1];
      const spacing = spacingForStage(state.difficulty, state.stage);
      let x: number;
      if (!last) {
        x = FIRST_OBSTACLE_X;
      } else {
        x = last.x + spacing;
        if (x > SPAWN_LINE) break;
      }
      const previousCenter = last ? last.gapTop + last.gapHeight / 2 : null;
      const gap = nextGap(state.difficulty, state.stage, previousCenter, this.rng);
      const id = state.nextId;
      state.obstacles.push({
        id,
        x,
        gapTop: gap.gapTop,
        gapHeight: gap.gapHeight,
        scored: false,
        variant: (id - 1) % 3,
      });
      state.nextId += 1;
    }
  }

  private removeOffscreenObstacles(): void {
    this.state.obstacles = this.state.obstacles.filter(
      (obstacle) => obstacle.x + OBSTACLE_WIDTH > -80,
    );
  }

  private crash(reason: CrashReason, events: WingsEvent[]): void {
    const state = this.state;
    state.status = 'over';
    state.crashReason = reason;
    events.push({ type: 'crash', reason, x: state.kite.x, y: state.kite.y });
    events.push({ type: 'game-over', summary: this.summary() });
  }
}
