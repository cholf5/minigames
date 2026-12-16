/**
 * Pure rules for Darts (飞镖挑战).
 *
 * The board is a unit disc: `(0, 0)` is the bullseye and `(0, -1)` is the top of the
 * double ring. `x` grows to the right and `y` grows downwards, matching the canvas, so
 * the renderer can map a hit with a single scale + translation and every rule stays
 * testable in Node without any DOM.
 *
 * Game format: 5 rounds × 3 darts = 15 darts, sprint for the highest total. The player
 * aims with the pointer / arrow keys, holds to steady the hand wobble, then releases to
 * throw. The landing point is the reticle plus a little release jitter, so holding for a
 * moment really does improve accuracy.
 */

/** Board numbers clockwise from the top (20 at 12 o'clock). */
export const BOARD_NUMBERS = [
  20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
] as const;

export const SECTOR_COUNT = 20;
export const SECTOR_ANGLE = (Math.PI * 2) / SECTOR_COUNT;
export const TAU = Math.PI * 2;

/** Normalised ring radii; the outside of the double band is exactly 1. */
export const INNER_BULL_RADIUS = 0.037;
export const OUTER_BULL_RADIUS = 0.093;
export const TRIPLE_INNER_RADIUS = 0.582;
export const TRIPLE_OUTER_RADIUS = 0.629;
export const DOUBLE_INNER_RADIUS = 0.953;
export const DOUBLE_OUTER_RADIUS = 1;

export const DEFAULT_ROUNDS = 5;
export const DARTS_PER_ROUND = 3;
export const MAX_ROUNDS = 20;
export const MAX_DARTS_PER_ROUND = 10;

/** Milliseconds a thrown dart takes to reach the board. */
export const FLIGHT_MS = 420;
/** Largest delta accepted by one `update` call, in milliseconds. */
export const MAX_UPDATE_MS = 80;
/** Hold time that reaches full steadiness. */
export const CHARGE_FULL_MS = 700;
/** Holding longer than this starts to tire the throwing arm. */
export const OVERHOLD_START_MS = 1800;
/** Time over which over-holding drains steadiness back down. */
export const OVERHOLD_FADE_MS = 1400;
/** How much of the base sway remains at full steadiness (18%). */
export const STEADY_RESIDUAL = 0.18;
/** Aim is clamped just inside the double ring. */
export const AIM_LIMIT = 0.985;
/** Aim travel speed for the arrow keys, in board radii per second. */
export const AIM_SPEED = 0.9;
/** Score at which a run is considered good (three stars). */
export const GOOD_RUN_SCORE = 300;

export type Difficulty = 'easy' | 'normal' | 'hard';
export type GameStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type DartRing = 'inner-bull' | 'outer-bull' | 'triple' | 'double' | 'single' | 'miss';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
  /** Base sway amplitude in board radii (before steadiness reduction). */
  sway: number;
  /** Random release jitter in board radii. */
  jitter: number;
  /** Multiplier for the wobble speed. */
  driftSpeed: number;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  {
    id: 'easy',
    label: '简单',
    hint: '手很稳，晃动幅度小',
    sway: 0.072,
    jitter: 0.012,
    driftSpeed: 0.82,
  },
  {
    id: 'normal',
    label: '普通',
    hint: '轻微晃动，需要稳住节奏',
    sway: 0.108,
    jitter: 0.018,
    driftSpeed: 1,
  },
  {
    id: 'hard',
    label: '困难',
    hint: '晃动明显，考验手感与耐心',
    sway: 0.148,
    jitter: 0.026,
    driftSpeed: 1.22,
  },
];

export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

function difficultyConfig(difficulty: Difficulty): DifficultyInfo {
  return DIFFICULTIES.find((info) => info.id === difficulty) ?? DIFFICULTIES[1]!;
}

export interface DartHit {
  /** Landing point in board radii; `(0, 0)` is the bullseye. */
  x: number;
  y: number;
  radius: number;
  ring: DartRing;
  /** Sector number (20..1) or `null` for the bull areas and misses. */
  sector: number | null;
  score: number;
  /** Compact scoreboard label such as `T20`, `D16`, `BULL` or `MISS`. */
  label: string;
}

export interface RunSummary {
  totalScore: number;
  rounds: number;
  dartsPerRound: number;
  dartsThrown: number;
  hits: number;
  bullseyes: number;
  bestDart: number;
  bestHit: DartHit | null;
  roundScores: number[];
  /** Hits (score > 0) divided by darts thrown, 0..1. */
  accuracy: number;
}

export interface Rating {
  label: string;
  stars: number;
}

export type DartsEvent =
  | {
      type: 'throw';
      hit: DartHit;
      steadiness: number;
      roundIndex: number;
      dartInRound: number;
    }
  | { type: 'land'; hit: DartHit }
  | {
      type: 'round-complete';
      roundIndex: number;
      roundScore: number;
      totalScore: number;
      isLast: boolean;
    }
  | { type: 'game-over'; summary: RunSummary };

export interface DartsOptions {
  rounds?: number;
  dartsPerRound?: number;
  difficulty?: Difficulty;
  /** Injectable random source in [0, 1); defaults to Math.random. */
  random?: () => number;
}

export interface AimPoint {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInteger(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return clamp(Math.floor(value), min, max);
}

/** Wraps an angle difference into [0, TAU). */
function normalizeOffset(angle: number): number {
  const offset = angle + Math.PI / 2;
  return ((offset % TAU) + TAU) % TAU;
}

/** Sector index 0..19 (0 is the 20 at 12 o'clock, clockwise). */
export function sectorIndexAt(x: number, y: number): number {
  const index = Math.round(normalizeOffset(Math.atan2(y, x)) / SECTOR_ANGLE) % SECTOR_COUNT;
  return index < 0 ? index + SECTOR_COUNT : index;
}

/** Sector number (20..1) under a point outside the bull areas. */
export function sectorAt(x: number, y: number): number {
  return BOARD_NUMBERS[sectorIndexAt(x, y)]!;
}

/**
 * Maps a landing point (board radii) to its score. Point values follow a standard
 * bristle board: 25/50 bull, double and triple bands, single area, and a miss outside the
 * double ring.
 */
export function classifyHit(x: number, y: number): DartHit {
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  const radius = Math.hypot(px, py);
  const base = { x: px, y: py, radius };

  if (radius <= INNER_BULL_RADIUS) {
    return { ...base, ring: 'inner-bull', sector: null, score: 50, label: 'BULL' };
  }
  if (radius <= OUTER_BULL_RADIUS) {
    return { ...base, ring: 'outer-bull', sector: null, score: 25, label: '25' };
  }
  if (radius > DOUBLE_OUTER_RADIUS) {
    return { ...base, ring: 'miss', sector: null, score: 0, label: 'MISS' };
  }

  const sector = sectorAt(px, py);
  if (radius >= DOUBLE_INNER_RADIUS) {
    return { ...base, ring: 'double', sector, score: sector * 2, label: `D${sector}` };
  }
  if (radius >= TRIPLE_INNER_RADIUS && radius <= TRIPLE_OUTER_RADIUS) {
    return { ...base, ring: 'triple', sector, score: sector * 3, label: `T${sector}` };
  }
  return { ...base, ring: 'single', sector, score: sector, label: String(sector) };
}

/** Rating label and star count for a finished run. */
export function rateRun(totalScore: number): Rating {
  if (totalScore >= 600) return { label: '神射手', stars: 5 };
  if (totalScore >= 450) return { label: '百发百中', stars: 4 };
  if (totalScore >= GOOD_RUN_SCORE) return { label: '稳健射手', stars: 3 };
  if (totalScore >= 150) return { label: '进阶玩家', stars: 2 };
  return { label: '初出茅庐', stars: 1 };
}

export class DartsEngine {
  readonly rounds: number;
  readonly dartsPerRound: number;
  difficulty: Difficulty;

  status: GameStatus = 'idle';
  /** Index of the round in progress, 0-based. */
  roundIndex = 0;
  /** Darts already thrown in the current round. */
  dartInRound = 0;
  totalScore = 0;
  /** Darts of the latest started round (kept on the board between rounds). */
  roundThrows: DartHit[] = [];
  roundScores: number[] = [];
  thrown: DartHit[] = [];
  bestHit: DartHit | null = null;
  bullseyes = 0;
  hits = 0;

  /** Aim centre, in board radii. */
  aim: AimPoint = { x: 0, y: -0.45 };
  /** Milliseconds the button / space has been held. */
  chargeMs = 0;
  charging = false;
  /** Remaining flight time of the last dart; input is ignored while > 0. */
  flightMs = 0;
  /** Milliseconds of game time, drives the hand wobble. */
  elapsedMs = 0;

  private readonly random: () => number;
  private phases: [number, number, number, number] = [0, Math.PI, Math.PI / 2, Math.PI];
  private pendingRoundEnd = false;
  private events: DartsEvent[] = [];

  constructor(options: DartsOptions = {}) {
    this.random = options.random ?? Math.random;
    this.rounds = clampInteger(options.rounds, DEFAULT_ROUNDS, 1, MAX_ROUNDS);
    this.dartsPerRound = clampInteger(
      options.dartsPerRound,
      DARTS_PER_ROUND,
      1,
      MAX_DARTS_PER_ROUND,
    );
    this.difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
    this.rollPhases();
  }

  get roundNumber(): number {
    return this.roundIndex + 1;
  }

  get dartsRemaining(): number {
    return Math.max(0, this.dartsPerRound - this.dartInRound);
  }

  get currentRoundScore(): number {
    // Darts stay visible between rounds, but the score counter resets for the new round.
    if (this.dartInRound === 0 && this.status !== 'finished') return 0;
    return this.roundThrows.reduce((sum, hit) => sum + hit.score, 0);
  }

  /**
   * 0..1 hand steadiness for the current hold. It ramps up over the first 700 ms, then
   * slowly drains if the throw is held too long.
   */
  get steadiness(): number {
    if (this.chargeMs <= 0) return 0;
    const ramp = clamp(this.chargeMs / CHARGE_FULL_MS, 0, 1);
    const fatigue = 1 - clamp((this.chargeMs - OVERHOLD_START_MS) / OVERHOLD_FADE_MS, 0, 1) * 0.72;
    return clamp(ramp * fatigue, 0, 1);
  }

  /** Sways the reticle around the aim centre; the renderer draws this point. */
  getReticle(): AimPoint {
    if (this.chargeMs <= 0 && this.status !== 'playing') return { ...this.aim };
    const config = difficultyConfig(this.difficulty);
    const amplitude = config.sway * (1 - (1 - STEADY_RESIDUAL) * this.steadiness);
    const t = (this.elapsedMs / 1000) * config.driftSpeed;
    const [p0, p1, p2, p3] = this.phases;
    const swayX = Math.sin(t * 2.6 + p0) * 0.72 + Math.sin(t * 5.4 + p1) * 0.28;
    const swayY = Math.cos(t * 2.1 + p2) * 0.72 + Math.sin(t * 4.7 + p3) * 0.28;
    return { x: this.aim.x + swayX * amplitude, y: this.aim.y + swayY * amplitude };
  }

  /** Rolling jitter applied on release; bigger on harder difficulties. */
  get releaseJitter(): number {
    return difficultyConfig(this.difficulty).jitter;
  }

  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  /** Returns and clears queued events (for audio, particles and ARIA updates). */
  drainEvents(): DartsEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Starts a fresh run with the current difficulty and format. */
  start(): void {
    this.status = 'playing';
    this.roundIndex = 0;
    this.dartInRound = 0;
    this.totalScore = 0;
    this.roundThrows = [];
    this.roundScores = [];
    this.thrown = [];
    this.bestHit = null;
    this.bullseyes = 0;
    this.hits = 0;
    this.aim = { x: 0, y: -0.45 };
    this.chargeMs = 0;
    this.charging = false;
    this.flightMs = 0;
    this.elapsedMs = 0;
    this.pendingRoundEnd = false;
    this.events = [];
    this.rollPhases();
  }

  /** Returns to the idle screen and clears the board. */
  reset(): void {
    this.status = 'idle';
    this.roundIndex = 0;
    this.dartInRound = 0;
    this.totalScore = 0;
    this.roundThrows = [];
    this.roundScores = [];
    this.thrown = [];
    this.bestHit = null;
    this.bullseyes = 0;
    this.hits = 0;
    this.aim = { x: 0, y: -0.45 };
    this.chargeMs = 0;
    this.charging = false;
    this.flightMs = 0;
    this.elapsedMs = 0;
    this.pendingRoundEnd = false;
    this.events = [];
    this.rollPhases();
  }

  pause(): void {
    if (this.charging) this.cancelCharge();
    if (this.status === 'playing') this.status = 'paused';
  }

  resume(): void {
    if (this.status === 'paused') this.status = 'playing';
  }

  /** Moves the aim centre; called by the game layer for arrow-key input. */
  moveAim(dx: number, dy: number, dtMs: number): void {
    if (this.status !== 'playing') return;
    const length = Math.hypot(dx, dy);
    if (length === 0) return;
    const dt = clamp(dtMs, 0, MAX_UPDATE_MS) / 1000;
    this.setAim(
      this.aim.x + (dx / length) * AIM_SPEED * dt,
      this.aim.y + (dy / length) * AIM_SPEED * dt,
    );
  }

  /** Sets the aim centre (pointer / touch); clamped to just inside the double ring. */
  setAim(x: number, y: number): void {
    if (this.status !== 'playing') return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const radius = Math.hypot(x, y);
    if (radius > AIM_LIMIT && radius > 0) {
      this.aim = { x: (x / radius) * AIM_LIMIT, y: (y / radius) * AIM_LIMIT };
    } else {
      this.aim = { x, y };
    }
  }

  /** Starts charging the throw. Ignored while a dart is in flight. */
  beginCharge(): boolean {
    if (this.status !== 'playing' || this.flightMs > 0 || this.charging) return false;
    this.charging = true;
    this.chargeMs = 0;
    return true;
  }

  /** Cancels a hold without throwing (pointer cancel / pause). */
  cancelCharge(): void {
    this.charging = false;
    this.chargeMs = 0;
  }

  /**
   * Releases the current hold and throws. The score is applied immediately; the round
   * only advances once the dart animation lands.
   */
  releaseThrow(): DartHit | null {
    if (this.status !== 'playing' || this.flightMs > 0 || !this.charging) return null;
    const steadiness = this.steadiness;
    const reticle = this.getReticle();
    const jitter = this.releaseJitter;
    const randomJitter = (): number => (this.random() + this.random() + this.random() - 1.5) / 1.5;
    const hit = classifyHit(
      reticle.x + randomJitter() * jitter,
      reticle.y + randomJitter() * jitter,
    );

    this.charging = false;
    this.chargeMs = 0;
    this.flightMs = FLIGHT_MS;
    this.thrown.push(hit);
    if (this.dartInRound === 0) this.roundThrows = [];
    this.roundThrows.push(hit);
    this.totalScore += hit.score;
    if (hit.score > 0) this.hits += 1;
    if (hit.ring === 'inner-bull') this.bullseyes += 1;
    if (!this.bestHit || hit.score > this.bestHit.score) this.bestHit = hit;

    this.events.push({
      type: 'throw',
      hit,
      steadiness,
      roundIndex: this.roundIndex,
      dartInRound: this.dartInRound,
    });

    this.dartInRound += 1;
    if (this.dartInRound >= this.dartsPerRound) this.pendingRoundEnd = true;
    return hit;
  }

  /** Advances wobble, charge and dart flight by `dtMs` milliseconds. */
  update(dtMs: number): void {
    if (this.status !== 'playing') return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const dt = Math.min(dtMs, MAX_UPDATE_MS);
    this.elapsedMs += dt;
    if (this.flightMs > 0) {
      this.flightMs = Math.max(0, this.flightMs - dt);
      if (this.flightMs === 0) {
        const hit = this.thrown[this.thrown.length - 1];
        if (hit) this.events.push({ type: 'land', hit });
        if (this.pendingRoundEnd) this.finishRound();
      }
    }
    if (this.charging) this.chargeMs += dt;
  }

  /** Summary of the finished (or current) run. */
  getSummary(): RunSummary {
    return {
      totalScore: this.totalScore,
      rounds: this.rounds,
      dartsPerRound: this.dartsPerRound,
      dartsThrown: this.thrown.length,
      hits: this.hits,
      bullseyes: this.bullseyes,
      bestDart: this.bestHit?.score ?? 0,
      bestHit: this.bestHit,
      roundScores: [...this.roundScores],
      accuracy: this.thrown.length === 0 ? 0 : this.hits / this.thrown.length,
    };
  }

  private finishRound(): void {
    this.pendingRoundEnd = false;
    const roundScore = this.currentRoundScore;
    this.roundScores.push(roundScore);
    const isLast = this.roundIndex + 1 >= this.rounds;
    this.events.push({
      type: 'round-complete',
      roundIndex: this.roundIndex,
      roundScore,
      totalScore: this.totalScore,
      isLast,
    });
    if (isLast) {
      this.status = 'finished';
      this.charging = false;
      this.chargeMs = 0;
      this.events.push({ type: 'game-over', summary: this.getSummary() });
      return;
    }
    this.roundIndex += 1;
    this.dartInRound = 0;
  }

  private rollPhases(): void {
    this.phases = [
      this.random() * TAU,
      this.random() * TAU,
      this.random() * TAU,
      this.random() * TAU,
    ];
  }
}
