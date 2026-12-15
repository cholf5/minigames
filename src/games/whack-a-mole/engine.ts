export const BOARD_COLS = 3;
export const BOARD_ROWS = 3;
export const HOLE_COUNT = BOARD_COLS * BOARD_ROWS;
export const ROUND_DURATION_MS = 45_000;
export const COUNTDOWN_MS = 3_000;
export const NORMAL_POINTS = 10;
export const GOLDEN_POINTS = 30;
export const BOMB_PENALTY = 15;
export const MAX_MULTIPLIER = 5;
export const COMBO_PER_TIER = 3;

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export type MoleType = 'normal' | 'golden' | 'bomb';

export interface MoleWeights {
  normal: number;
  golden: number;
  bomb: number;
}

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Base delay between spawns at the start of the round (ms). */
  spawnIntervalMs: number;
  /** Base time a mole stays up at the start of the round (ms). */
  stayMs: number;
  /** Maximum number of moles that can be up at the same time. */
  maxConcurrent: number;
  /** Delay before the first spawn once the round starts (ms). */
  initialDelayMs: number;
  /** Fraction of the spawn interval / stay removed by the end of the round. */
  speedUp: number;
  weights: MoleWeights;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '简单',
    spawnIntervalMs: 900,
    stayMs: 1800,
    maxConcurrent: 1,
    initialDelayMs: 500,
    speedUp: 0.25,
    weights: { normal: 84, golden: 8, bomb: 8 },
  },
  {
    id: 'normal',
    label: '普通',
    spawnIntervalMs: 680,
    stayMs: 1300,
    maxConcurrent: 2,
    initialDelayMs: 400,
    speedUp: 0.3,
    weights: { normal: 76, golden: 10, bomb: 14 },
  },
  {
    id: 'hard',
    label: '困难',
    spawnIntervalMs: 470,
    stayMs: 900,
    maxConcurrent: 3,
    initialDelayMs: 320,
    speedUp: 0.35,
    weights: { normal: 68, golden: 12, bomb: 20 },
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

export type WhackStatus = 'idle' | 'countdown' | 'playing' | 'paused' | 'finished';

export interface ActiveMole {
  /** Unique id across the whole engine lifetime, used as a stable render key. */
  id: number;
  hole: number;
  type: MoleType;
  spawnedAt: number;
  hideAt: number;
}

export interface RunResult {
  difficulty: DifficultyId;
  score: number;
  /** Hits on normal + golden moles. */
  hits: number;
  normalHits: number;
  goldenHits: number;
  /** Normal + golden moles that went back down unhit. */
  missed: number;
  /** Bombs that were hit (误击). */
  mistakes: number;
  maxCombo: number;
  durationMs: number;
}

export type WhackEvent =
  | { type: 'countdown-tick'; value: number }
  | { type: 'round-start' }
  | { type: 'mole-spawn'; mole: ActiveMole }
  | { type: 'mole-escape'; mole: ActiveMole; missed: boolean }
  | { type: 'round-end'; result: RunResult };

export type HitOutcome =
  | {
      kind: 'hit';
      hole: number;
      mole: ActiveMole;
      basePoints: number;
      points: number;
      combo: number;
      multiplier: number;
      multiplierUp: boolean;
      score: number;
    }
  | {
      kind: 'bomb';
      hole: number;
      mole: ActiveMole;
      penalty: number;
      lostCombo: number;
      score: number;
    }
  | {
      kind: 'noop';
      reason: 'invalid' | 'empty' | 'idle' | 'countdown' | 'paused' | 'finished';
    };

export interface WhackEngineOptions {
  difficulty?: DifficultyId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/** Combo multiplier: every 3 consecutive hits raises the tier, capped at x5. */
export function comboMultiplier(combo: number): number {
  if (!Number.isFinite(combo) || combo <= 0) return 1;
  return Math.min(MAX_MULTIPLIER, 1 + Math.floor(Math.floor(combo) / COMBO_PER_TIER));
}

/** Picks a mole type from relative weights using one rng draw. */
export function pickMoleType(weights: MoleWeights, rng: () => number): MoleType {
  const normal = Math.max(0, weights.normal);
  const golden = Math.max(0, weights.golden);
  const bomb = Math.max(0, weights.bomb);
  const total = normal + golden + bomb;
  if (total <= 0) return 'normal';
  const roll = Math.min(0.999999999, Math.max(0, rng())) * total;
  if (roll < normal) return 'normal';
  if (roll < normal + golden) return 'golden';
  return 'bomb';
}

/**
 * Pure state machine for Whack-a-Mole.
 *
 * Flow: idle → countdown (3s) → playing (45s) → finished, with paused freezing
 * countdown, round clock, scheduled spawns and every active mole. All timing uses
 * absolute timestamps passed in by the caller so the engine never reads the clock or
 * schedules timers itself.
 *
 * Rules:
 * - Hitting a normal mole scores 10 × combo multiplier, a golden mole 30 × multiplier.
 * - Every 3 consecutive hits raise the multiplier tier by 1 (max x5).
 * - Hitting a bomb costs 15 points (score never drops below 0) and breaks the combo.
 * - A normal/golden mole that escapes unhit is counted as missed: no point loss, but the
 *   combo resets. Bombs that escape on their own are harmless and not counted as missed.
 * - Tapping an empty hole is ignored with no penalty.
 */
export class WhackEngine {
  difficulty: DifficultyDef;
  status: WhackStatus = 'idle';
  score = 0;
  combo = 0;
  maxCombo = 0;
  hits = 0;
  normalHits = 0;
  goldenHits = 0;
  missed = 0;
  mistakes = 0;
  round = 0;

  private readonly rng: () => number;
  private readonly active = new Map<number, ActiveMole>();
  private nextMoleId = 0;
  private countdownEndsAt: number | null = null;
  private playingStartedAt: number | null = null;
  private roundEndsAt: number | null = null;
  private nextSpawnAt: number | null = null;
  private lastCountdownValue = 0;
  private pausedAt: number | null = null;
  private pausedFrom: 'countdown' | 'playing' | null = null;
  private finalResult: RunResult | null = null;

  constructor(options: WhackEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
  }

  get maxConcurrent(): number {
    return this.difficulty.maxConcurrent;
  }

  get activeMoles(): ActiveMole[] {
    return [...this.active.values()].sort((a, b) => a.hole - b.hole);
  }

  moleAt(hole: number): ActiveMole | null {
    return this.active.get(hole) ?? null;
  }

  get result(): RunResult | null {
    return this.finalResult;
  }

  /** Switches difficulty and returns to a clean idle state. */
  setDifficulty(id: DifficultyId): void {
    this.difficulty = getDifficulty(id);
    this.status = 'idle';
    this.clearRun();
  }

  private clearRun(): void {
    this.active.clear();
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.normalHits = 0;
    this.goldenHits = 0;
    this.missed = 0;
    this.mistakes = 0;
    this.countdownEndsAt = null;
    this.playingStartedAt = null;
    this.roundEndsAt = null;
    this.nextSpawnAt = null;
    this.lastCountdownValue = 0;
    this.pausedAt = null;
    this.pausedFrom = null;
    this.finalResult = null;
    this.round += 1;
  }

  /** Starts a fresh round with a 3-2-1 countdown. Returns the first countdown event. */
  start(now: number): WhackEvent[] {
    if (this.status === 'playing' || this.status === 'countdown' || this.status === 'paused') {
      return [];
    }
    this.clearRun();
    this.status = 'countdown';
    this.countdownEndsAt = now + COUNTDOWN_MS;
    this.lastCountdownValue = Math.ceil(COUNTDOWN_MS / 1000);
    return [{ type: 'countdown-tick', value: this.lastCountdownValue }];
  }

  /** Advances timers, spawns and escapes up to `now`. Safe to call in any state. */
  update(now: number): WhackEvent[] {
    const events: WhackEvent[] = [];
    if (this.status === 'countdown') {
      const endsAt = this.countdownEndsAt;
      if (endsAt === null) return events;
      const remaining = endsAt - now;
      if (remaining > 0) {
        const value = Math.ceil(remaining / 1000);
        if (value < this.lastCountdownValue && value >= 1) {
          this.lastCountdownValue = value;
          events.push({ type: 'countdown-tick', value });
        }
        return events;
      }
      // Countdown finished: the round clock starts at the scheduled countdown end.
      this.status = 'playing';
      this.playingStartedAt = endsAt;
      this.roundEndsAt = endsAt + ROUND_DURATION_MS;
      this.nextSpawnAt = endsAt + this.difficulty.initialDelayMs;
      this.lastCountdownValue = 0;
      events.push({ type: 'round-start' });
      return events;
    }

    if (this.status !== 'playing') return events;
    const endsAt = this.roundEndsAt;
    const startedAt = this.playingStartedAt;
    if (endsAt === null || startedAt === null) return events;

    if (now >= endsAt) {
      this.finishRound();
      events.push({ type: 'round-end', result: this.result! });
      return events;
    }

    // Expire moles whose stay window ended.
    for (const mole of [...this.active.values()]) {
      if (mole.hideAt <= now) {
        this.active.delete(mole.hole);
        if (mole.type === 'bomb') {
          events.push({ type: 'mole-escape', mole, missed: false });
        } else {
          this.missed += 1;
          this.combo = 0;
          events.push({ type: 'mole-escape', mole, missed: true });
        }
      }
    }

    // Spawn at most one mole per update once the scheduler is due.
    const due = this.nextSpawnAt;
    if (due !== null && now >= due) {
      if (this.active.size < this.difficulty.maxConcurrent) {
        const freeHoles: number[] = [];
        for (let hole = 0; hole < HOLE_COUNT; hole += 1) {
          if (!this.active.has(hole)) freeHoles.push(hole);
        }
        if (freeHoles.length > 0) {
          const holeIndex = Math.min(
            freeHoles.length - 1,
            Math.floor(Math.min(0.999999999, Math.max(0, this.rng())) * freeHoles.length),
          );
          const hole = freeHoles[holeIndex]!;
          const type = pickMoleType(this.difficulty.weights, this.rng);
          const jitter = 0.85 + Math.min(0.999999999, Math.max(0, this.rng())) * 0.3;
          const progress = Math.min(1, Math.max(0, (now - startedAt) / ROUND_DURATION_MS));
          const stayFactor = 1 - this.difficulty.speedUp * 0.5 * progress;
          const intervalFactor = (1 - this.difficulty.speedUp * progress) * jitter;
          const mole: ActiveMole = {
            id: (this.nextMoleId += 1),
            hole,
            type,
            spawnedAt: now,
            hideAt: now + this.difficulty.stayMs * stayFactor,
          };
          this.active.set(hole, mole);
          this.nextSpawnAt = now + this.difficulty.spawnIntervalMs * intervalFactor;
          events.push({ type: 'mole-spawn', mole });
        } else {
          this.nextSpawnAt = now + 120;
        }
      } else {
        // Capacity reached: retry shortly after a slot frees instead of bursting.
        this.nextSpawnAt = now + 120;
      }
    }

    return events;
  }

  /** Whacks the mole at `hole`, returning what happened for scoring and feedback. */
  hit(hole: number, now: number): HitOutcome {
    if (!Number.isInteger(hole) || hole < 0 || hole >= HOLE_COUNT) {
      return { kind: 'noop', reason: 'invalid' };
    }
    if (this.status === 'idle') return { kind: 'noop', reason: 'idle' };
    if (this.status === 'countdown') return { kind: 'noop', reason: 'countdown' };
    if (this.status === 'paused') return { kind: 'noop', reason: 'paused' };
    if (this.status === 'finished') return { kind: 'noop', reason: 'finished' };
    if (this.roundEndsAt !== null && now >= this.roundEndsAt) {
      return { kind: 'noop', reason: 'finished' };
    }

    const mole = this.active.get(hole);
    if (!mole) return { kind: 'noop', reason: 'empty' };
    this.active.delete(hole);

    if (mole.type === 'bomb') {
      const lostCombo = this.combo;
      this.combo = 0;
      this.mistakes += 1;
      this.score = Math.max(0, this.score - BOMB_PENALTY);
      return {
        kind: 'bomb',
        hole,
        mole,
        penalty: BOMB_PENALTY,
        lostCombo,
        score: this.score,
      };
    }

    const previousMultiplier = comboMultiplier(this.combo);
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const multiplier = comboMultiplier(this.combo);
    const basePoints = mole.type === 'golden' ? GOLDEN_POINTS : NORMAL_POINTS;
    const points = basePoints * multiplier;
    this.score += points;
    this.hits += 1;
    if (mole.type === 'golden') this.goldenHits += 1;
    else this.normalHits += 1;

    return {
      kind: 'hit',
      hole,
      mole,
      basePoints,
      points,
      combo: this.combo,
      multiplier,
      multiplierUp: multiplier > previousMultiplier,
      score: this.score,
    };
  }

  /** Freezes countdown, round clock, spawns and active moles. */
  pause(now: number): boolean {
    if (this.status !== 'countdown' && this.status !== 'playing') return false;
    this.pausedFrom = this.status;
    this.pausedAt = now;
    this.status = 'paused';
    return true;
  }

  /** Resumes from the exact remaining time; paused time is not counted. */
  resume(now: number): boolean {
    if (this.status !== 'paused' || this.pausedAt === null || this.pausedFrom === null) {
      return false;
    }
    const delta = Math.max(0, now - this.pausedAt);
    if (this.pausedFrom === 'countdown') {
      if (this.countdownEndsAt !== null) this.countdownEndsAt += delta;
    } else {
      if (this.roundEndsAt !== null) this.roundEndsAt += delta;
      if (this.nextSpawnAt !== null) this.nextSpawnAt += delta;
      for (const mole of this.active.values()) {
        mole.spawnedAt += delta;
        mole.hideAt += delta;
      }
    }
    this.status = this.pausedFrom;
    this.pausedFrom = null;
    this.pausedAt = null;
    return true;
  }

  /** Remaining countdown value (3/2/1) while counting down, otherwise 0. */
  countdownValue(now: number): number {
    if (this.countdownEndsAt === null) return 0;
    let reference = now;
    if (this.status === 'paused') {
      if (this.pausedFrom !== 'countdown' || this.pausedAt === null) return 0;
      reference = this.pausedAt;
    } else if (this.status !== 'countdown') {
      return 0;
    }
    const remaining = this.countdownEndsAt - reference;
    return remaining <= 0 ? 0 : Math.min(3, Math.ceil(remaining / 1000));
  }

  /** Remaining round time in ms (frozen while paused). */
  timeRemainingMs(now: number): number {
    if (this.status === 'idle') return ROUND_DURATION_MS;
    if (this.status === 'finished') return 0;
    if (this.status === 'countdown') return ROUND_DURATION_MS;
    if (this.roundEndsAt === null) return ROUND_DURATION_MS;
    let reference = now;
    if (this.status === 'paused') {
      if (this.pausedFrom !== 'playing' || this.pausedAt === null) return ROUND_DURATION_MS;
      reference = this.pausedAt;
    }
    return Math.max(0, Math.min(ROUND_DURATION_MS, this.roundEndsAt - reference));
  }

  private finishRound(): void {
    this.active.clear();
    this.pausedAt = null;
    this.pausedFrom = null;
    this.status = 'finished';
    this.finalResult = {
      difficulty: this.difficulty.id,
      score: this.score,
      hits: this.hits,
      normalHits: this.normalHits,
      goldenHits: this.goldenHits,
      missed: this.missed,
      mistakes: this.mistakes,
      maxCombo: this.maxCombo,
      durationMs: ROUND_DURATION_MS,
    };
  }
}

export type BestScores = Partial<Record<DifficultyId, number>>;

/** Validates arbitrary stored JSON into a clean per-difficulty best score map. */
export function sanitizeBestScores(value: unknown): BestScores {
  const result: BestScores = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      result[difficulty.id] = Math.floor(raw);
    }
  }
  return result;
}

export interface BestEvaluation {
  best: number;
  isNewBest: boolean;
}

/** A run beats the record only when it scores strictly higher (first positive score counts). */
export function evaluateBest(previous: number | undefined, score: number): BestEvaluation {
  const prev =
    typeof previous === 'number' && Number.isFinite(previous) && previous >= 0
      ? Math.floor(previous)
      : 0;
  const safeScore =
    typeof score === 'number' && Number.isFinite(score) && score >= 0 ? Math.floor(score) : 0;
  return {
    best: Math.max(prev, safeScore),
    isNewBest: safeScore > prev,
  };
}

/** Reads a stored difficulty id, falling back to the default on corrupt data. */
export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}
