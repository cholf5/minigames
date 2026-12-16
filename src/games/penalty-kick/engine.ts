/**
 * Pure rules for Penalty Kick (点球大战).
 *
 * Five regulation penalties each, alternating: the player shoots, then the player
 * keeps. Every kick is aimed at one of nine cells inside the goal. The AI keeper
 * reads the shot with a difficulty-dependent chance, otherwise it dives to a
 * weighted cell; the save roll then depends on the dive distance, the shot power
 * and the placement. In defence the roles swap: the AI picks a target, the player
 * picks a dive cell, and only an exact or adjacent dive can keep the ball out.
 *
 * The shootout ends early when a side can no longer be caught. A tie after five
 * rounds goes to sudden death: each side takes one more kick and the game ends as
 * soon as one round separates them.
 *
 * The module is DOM-free, deterministic when a seeded `random` source is injected,
 * and works in milliseconds through `update`. Animation progress and outcome are
 * both exposed so the renderer stays a pure view.
 */

export type Difficulty = 'easy' | 'normal' | 'hard';
export type Phase = 'idle' | 'aiming' | 'shooting' | 'defending' | 'saving' | 'result' | 'finished';
/** What the player is doing in the current round. */
export type Stage = 'shoot' | 'defend';
export type ShooterSide = 'player' | 'ai';
export type KickOutcome = 'goal' | 'saved' | 'wide';

/** A target/dive cell inside the 3×3 goal grid. Row 0 is the top row. */
export interface GoalCell {
  row: number;
  col: number;
}

/**
 * Aim point in goal-normalised coordinates: x runs 0 (left post) → 1 (right post),
 * y runs 0 (crossbar) → 1 (goal line). Values outside 0..1 mean the ball misses.
 */
export interface AimPoint {
  x: number;
  y: number;
}

export interface DifficultyConfig {
  id: Difficulty;
  /** Short Chinese label for the HUD. */
  label: string;
  /** One-line description shown on the start overlay. */
  blurb: string;
  /** Chance the AI keeper chooses the exact cell the player aimed at. */
  keeperReadChance: number;
  /** Save chance when the keeper's dive is the shot cell. */
  keeperExactSave: number;
  /** Save chance when the dive is one cell away (Chebyshev distance 1). */
  keeperAdjacentSave: number;
  /** Fingertip save chance when the dive is further away. */
  keeperBaseSave: number;
  /** Chance the AI shooter drags the ball wide. */
  aiMissChance: number;
  /** Save chance when the player's keeper dives exactly where the AI shot goes. */
  aiExactSave: number;
  /** Save chance when the player's keeper dives adjacent to the AI shot. */
  aiAdjacentSave: number;
  aiPowerMin: number;
  aiPowerMax: number;
  /** Row-major 3×3 weights for the AI shooter's target. */
  aiWeights: readonly (readonly number[])[];
}

export const REGULATION_ROUNDS = 5;
/** Ball flight length in milliseconds. */
export const SHOT_FLIGHT_MS = 780;
/** How long the outcome stays on screen before the next kick. */
export const RESULT_HOLD_MS = 1080;
/** Shots at or above this power can fly wide. */
export const POWER_SHOT_THRESHOLD = 0.88;
export const POWER_SHOT_WIDE_BASE = 0.05;
export const POWER_SHOT_WIDE_SLOPE = 0.45;
export const MIN_POWER = 0.05;
export const MAX_POWER = 1;
/** Goal-normalised centre of each row/column. */
export const CELL_CENTERS: readonly number[] = [1 / 6, 0.5, 5 / 6];

export interface PowerLevel {
  id: 'light' | 'normal' | 'power';
  label: string;
  hint: string;
  value: number;
}

export const POWER_LEVELS: readonly PowerLevel[] = [
  { id: 'light', label: '轻推', hint: '更稳，但门将更容易扑到', value: 0.35 },
  { id: 'normal', label: '标准', hint: '力量均衡的一脚', value: 0.65 },
  { id: 'power', label: '爆射', hint: '更难扑救，却有打偏风险', value: 0.95 },
];

export const DIFFICULTY_CONFIG: Readonly<Record<Difficulty, DifficultyConfig>> = {
  easy: {
    id: 'easy',
    label: '简单',
    blurb: '门将反应慢，对手射门也容易失准',
    keeperReadChance: 0.16,
    keeperExactSave: 0.64,
    keeperAdjacentSave: 0.12,
    keeperBaseSave: 0.005,
    aiMissChance: 0.14,
    aiExactSave: 0.88,
    aiAdjacentSave: 0.52,
    aiPowerMin: 0.45,
    aiPowerMax: 0.8,
    aiWeights: [
      [1, 1, 1],
      [2, 4, 2],
      [2, 5, 2],
    ],
  },
  normal: {
    id: 'normal',
    label: '普通',
    blurb: '门将会读脚法，射手也懂得找角度',
    keeperReadChance: 0.28,
    keeperExactSave: 0.74,
    keeperAdjacentSave: 0.2,
    keeperBaseSave: 0.015,
    aiMissChance: 0.08,
    aiExactSave: 0.8,
    aiAdjacentSave: 0.4,
    aiPowerMin: 0.5,
    aiPowerMax: 0.88,
    aiWeights: [
      [2, 2, 2],
      [2, 4, 2],
      [4, 5, 4],
    ],
  },
  hard: {
    id: 'hard',
    label: '困难',
    blurb: '门将预判精准，射手专攻死角',
    keeperReadChance: 0.4,
    keeperExactSave: 0.84,
    keeperAdjacentSave: 0.28,
    keeperBaseSave: 0.03,
    aiMissChance: 0.04,
    aiExactSave: 0.72,
    aiAdjacentSave: 0.3,
    aiPowerMin: 0.55,
    aiPowerMax: 0.95,
    aiWeights: [
      [6, 2, 6],
      [3, 3, 3],
      [4, 5, 4],
    ],
  },
};

export const DIFFICULTIES: readonly DifficultyConfig[] = [
  DIFFICULTY_CONFIG.easy,
  DIFFICULTY_CONFIG.normal,
  DIFFICULTY_CONFIG.hard,
];

export interface ShotView {
  shooter: ShooterSide;
  /** Where the ball is headed (the player's aim or the AI's pick). */
  target: GoalCell;
  /** The keeper's dive cell. */
  keeper: GoalCell;
  outcome: KickOutcome;
  /** Shot power, 0..1. */
  power: number;
  /** Precise aim inside the goal (-0.1..1.1 means past the frame). */
  aim: AimPoint;
}

export interface ShootoutSummary {
  result: 'win' | 'lose';
  playerScore: number;
  aiScore: number;
  /** Penalties taken by the player. */
  shots: number;
  /** Penalties faced as a keeper. */
  faced: number;
  /** AI shots the player saved. */
  saves: number;
  /** Whether the match went past five rounds. */
  suddenDeath: boolean;
  /** Rounds completed (the longer of the two kick lists). */
  rounds: number;
}

export type ShootoutEvent =
  | { type: 'stage'; stage: Stage; round: number; suddenDeath: boolean }
  | { type: 'suddenDeath'; round: number }
  | {
      type: 'kick';
      shooter: ShooterSide;
      target: GoalCell;
      keeper: GoalCell;
      outcome: KickOutcome;
      power: number;
      aim: AimPoint;
    }
  | {
      type: 'resolve';
      shooter: ShooterSide;
      outcome: KickOutcome;
      playerScore: number;
      aiScore: number;
      round: number;
    }
  | { type: 'finish'; summary: ShootoutSummary };

export interface PenaltyKickOptions {
  difficulty?: Difficulty;
  /** Deterministic random source in [0, 1); defaults to Math.random. */
  random?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamps untrusted input to a valid grid cell. */
export function normalizeCell(cell: Partial<GoalCell> | null | undefined): GoalCell {
  const row = Number.isFinite(cell?.row) ? (cell?.row as number) : 1;
  const col = Number.isFinite(cell?.col) ? (cell?.col as number) : 1;
  return {
    row: Math.round(clamp(row, 0, 2)),
    col: Math.round(clamp(col, 0, 2)),
  };
}

/** Chebyshev distance between two cells (0..2). */
export function cellDistance(a: GoalCell, b: GoalCell): number {
  return Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));
}

/** True for the four corner cells. */
export function isCorner(cell: GoalCell): boolean {
  return cell.row !== 1 && cell.col !== 1;
}

/** True for the two top corners. */
export function isTopCorner(cell: GoalCell): boolean {
  return cell.row === 0 && cell.col !== 1;
}

/** Simulated power of a shot made at the ball with the given power. */
export function saveChanceForShot(
  config: DifficultyConfig,
  target: GoalCell,
  keeper: GoalCell,
  power: number,
): number {
  const distance = cellDistance(target, keeper);
  let chance =
    distance === 0
      ? config.keeperExactSave
      : distance === 1
        ? config.keeperAdjacentSave
        : config.keeperBaseSave;
  chance += (0.6 - clamp(power, 0, 1)) * 0.25;
  if (isCorner(target)) chance -= 0.08;
  if (isTopCorner(target)) chance -= 0.05;
  return clamp(chance, 0.02, 0.96);
}

/** Save probability when the player's keeper dives against an AI penalty. */
export function saveChanceForDive(
  config: DifficultyConfig,
  dive: GoalCell,
  target: GoalCell,
  aiPower: number,
): number {
  const distance = cellDistance(dive, target);
  if (distance > 1) return 0;
  const base = distance === 0 ? config.aiExactSave : config.aiAdjacentSave;
  let chance = base - (clamp(aiPower, 0, 1) - 0.5) * 0.16;
  if (isTopCorner(target)) chance -= 0.04;
  return clamp(chance, 0, 0.95);
}

/** Chance a shot at this power flies off target. */
export function powerWideChance(power: number): number {
  const value = clamp(power, 0, 1);
  if (value <= POWER_SHOT_THRESHOLD) return 0;
  return POWER_SHOT_WIDE_BASE + (value - POWER_SHOT_THRESHOLD) * POWER_SHOT_WIDE_SLOPE;
}

/** Number of goals in a list of kick outcomes. */
export function countGoals(outcomes: readonly KickOutcome[]): number {
  let goals = 0;
  for (const outcome of outcomes) if (outcome === 'goal') goals += 1;
  return goals;
}

/**
 * Whether the shootout can no longer be caught.
 *
 * During regulation a side is safe once its lead exceeds the kicks the opponent
 * can still take. In sudden death both sides must have kicked the same number of
 * times, and any score difference ends it.
 */
export function isShootoutDecided(
  playerKicks: readonly KickOutcome[],
  aiKicks: readonly KickOutcome[],
  suddenDeath: boolean,
): boolean {
  const playerScore = countGoals(playerKicks);
  const aiScore = countGoals(aiKicks);
  if (suddenDeath) {
    if (playerKicks.length !== aiKicks.length || playerKicks.length === 0) return false;
    return playerScore !== aiScore;
  }
  const playerRemaining = Math.max(0, REGULATION_ROUNDS - playerKicks.length);
  const aiRemaining = Math.max(0, REGULATION_ROUNDS - aiKicks.length);
  return playerScore > aiScore + aiRemaining || aiScore > playerScore + playerRemaining;
}

/** Picks a cell from a row-major 3×3 weight matrix using a [0,1) roll. */
export function pickWeightedCell(weights: readonly (readonly number[])[], roll: number): GoalCell {
  let total = 0;
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const weight = weights[row]?.[col];
      if (typeof weight === 'number' && weight > 0) total += weight;
    }
  }
  if (total <= 0) return { row: 1, col: 1 };
  let target = clamp(roll, 0, 0.999999) * total;
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const weight = weights[row]?.[col];
      if (typeof weight !== 'number' || weight <= 0) continue;
      target -= weight;
      if (target < 0) return { row, col };
    }
  }
  return { row: 2, col: 2 };
}

/**
 * Builds a goal-normalised aim point. A wide shot sends the ball outside the frame
 * in a direction derived from the same roll that would otherwise be jitter.
 */
export function computeAimPoint(
  cell: GoalCell,
  wide: boolean,
  jitterX: number,
  jitterY: number,
): AimPoint {
  const target = normalizeCell(cell);
  const jx = clamp(jitterX, 0, 1);
  const jy = clamp(jitterY, 0, 1);
  if (!wide) {
    const baseX = CELL_CENTERS[target.col] ?? 0.5;
    const baseY = CELL_CENTERS[target.row] ?? 0.5;
    return {
      x: clamp(baseX + (jx - 0.5) * 0.12, 0.04, 0.96),
      y: clamp(baseY + (jy - 0.5) * 0.12, 0.05, 0.95),
    };
  }
  if (jx < 0.45) return { x: -0.06 - jx * 0.25, y: 0.18 + jy * 0.5 };
  if (jx < 0.9) return { x: 1.06 + (jx - 0.45) * 0.25, y: 0.18 + jy * 0.5 };
  return { x: 0.16 + jy * 0.62, y: -0.12 - jy * 0.22 };
}

/** Deterministic 32-bit PRNG (mulberry32), handy for tests and replays. */
export function createSeededRandom(seed: number): () => number {
  let state = Math.floor(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Five rounds of alternating penalties with an optional sudden-death finish. */
export class PenaltyKickEngine {
  private readonly random: () => number;
  private configId: Difficulty;
  private phaseValue: Phase = 'idle';
  private stageValue: Stage = 'shoot';
  private roundValue = 1;
  private suddenDeathValue = false;
  private playerKicksValue: KickOutcome[] = [];
  private aiKicksValue: KickOutcome[] = [];
  private shotValue: ShotView | null = null;
  private shotProgressValue = 0;
  private holdRemaining = 0;
  private playerSaveCount = 0;
  private events: ShootoutEvent[] = [];
  private summaryValue: ShootoutSummary | null = null;

  constructor(options: PenaltyKickOptions = {}) {
    this.random = options.random ?? Math.random;
    this.configId = options.difficulty ?? 'normal';
  }

  get phase(): Phase {
    return this.phaseValue;
  }

  get stage(): Stage {
    return this.stageValue;
  }

  get round(): number {
    return this.roundValue;
  }

  get suddenDeath(): boolean {
    return this.suddenDeathValue;
  }

  get difficulty(): Difficulty {
    return this.configId;
  }

  get config(): DifficultyConfig {
    return DIFFICULTY_CONFIG[this.configId];
  }

  get playerKicks(): readonly KickOutcome[] {
    return this.playerKicksValue;
  }

  get aiKicks(): readonly KickOutcome[] {
    return this.aiKicksValue;
  }

  get playerScore(): number {
    return countGoals(this.playerKicksValue);
  }

  get aiScore(): number {
    return countGoals(this.aiKicksValue);
  }

  get shot(): ShotView | null {
    return this.shotValue;
  }

  /** 0..1 progress of the current ball flight (1 while showing the outcome). */
  get shotProgress(): number {
    return this.shotProgressValue;
  }

  /** Milliseconds left in the result hold, useful for renderer fades. */
  get resultRemaining(): number {
    return Math.max(0, this.holdRemaining);
  }

  get saves(): number {
    return this.playerSaveCount;
  }

  get faced(): number {
    return this.aiKicksValue.length;
  }

  get summary(): ShootoutSummary | null {
    return this.summaryValue;
  }

  /** e.g. "第 3 / 5 轮" or "突然死亡第 2 轮". */
  get roundLabel(): string {
    if (this.phaseValue === 'idle') return '待开赛';
    if (this.suddenDeathValue) {
      return `突然死亡第 ${Math.max(1, this.roundValue - REGULATION_ROUNDS)} 轮`;
    }
    return `第 ${Math.min(this.roundValue, REGULATION_ROUNDS)} / ${REGULATION_ROUNDS} 轮`;
  }

  setDifficulty(difficulty: Difficulty): void {
    this.configId = difficulty;
  }

  /** Starts a fresh shootout, keeping the injected random source. */
  start(difficulty?: Difficulty): void {
    if (difficulty) this.configId = difficulty;
    this.phaseValue = 'aiming';
    this.stageValue = 'shoot';
    this.roundValue = 1;
    this.suddenDeathValue = false;
    this.playerKicksValue = [];
    this.aiKicksValue = [];
    this.shotValue = null;
    this.shotProgressValue = 0;
    this.holdRemaining = 0;
    this.playerSaveCount = 0;
    this.summaryValue = null;
    this.events = [];
    this.emit({
      type: 'stage',
      stage: 'shoot',
      round: 1,
      suddenDeath: false,
    });
  }

  /** Returns to the start screen without touching career stats. */
  reset(): void {
    this.phaseValue = 'idle';
    this.stageValue = 'shoot';
    this.roundValue = 1;
    this.suddenDeathValue = false;
    this.playerKicksValue = [];
    this.aiKicksValue = [];
    this.shotValue = null;
    this.shotProgressValue = 0;
    this.holdRemaining = 0;
    this.playerSaveCount = 0;
    this.summaryValue = null;
    this.events = [];
  }

  /** Player takes a penalty. Returns false when the call is out of phase. */
  shoot(target: GoalCell, power: number): boolean {
    if (this.phaseValue !== 'aiming') return false;
    const cell = normalizeCell(target);
    const shotPower = clamp(Number.isFinite(power) ? power : 0.65, MIN_POWER, MAX_POWER);

    const wideRoll = this.next();
    const wide = wideRoll < powerWideChance(shotPower);
    const jitterX = this.next();
    const jitterY = this.next();
    const aim = computeAimPoint(cell, wide, jitterX, jitterY);

    const readRoll = this.next();
    const keeper =
      readRoll < this.config.keeperReadChance
        ? cell
        : pickWeightedCell(this.config.aiWeights, this.next());

    let outcome: KickOutcome;
    if (wide) {
      outcome = 'wide';
    } else {
      const saveChance = saveChanceForShot(this.config, cell, keeper, shotPower);
      outcome = this.next() < saveChance ? 'saved' : 'goal';
    }

    this.beginShot({
      shooter: 'player',
      target: cell,
      keeper,
      outcome,
      power: shotPower,
      aim,
    });
    return true;
  }

  /** Player keeper dives for the AI penalty. Returns false out of phase. */
  dive(cell: GoalCell): boolean {
    if (this.phaseValue !== 'defending') return false;
    const diveCell = normalizeCell(cell);
    const target = pickWeightedCell(this.config.aiWeights, this.next());
    const wide = this.next() < this.config.aiMissChance;
    const jitterX = this.next();
    const jitterY = this.next();
    const aiPower =
      this.config.aiPowerMin + this.next() * (this.config.aiPowerMax - this.config.aiPowerMin);
    const aim = computeAimPoint(target, wide, jitterX, jitterY);

    let outcome: KickOutcome;
    if (wide) {
      outcome = 'wide';
    } else {
      const saveChance = saveChanceForDive(this.config, diveCell, target, aiPower);
      outcome = this.next() < saveChance ? 'saved' : 'goal';
      if (outcome === 'saved') this.playerSaveCount += 1;
    }

    this.beginShot({
      shooter: 'ai',
      target,
      keeper: diveCell,
      outcome,
      power: aiPower,
      aim,
    });
    return true;
  }

  /** Advances flight or result timers. */
  update(dtMs: number): void {
    const dt = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    if (dt === 0) return;
    if (this.phaseValue === 'shooting' || this.phaseValue === 'saving') {
      this.shotProgressValue = Math.min(1, this.shotProgressValue + dt / SHOT_FLIGHT_MS);
      if (this.shotProgressValue >= 1) this.resolveShot();
      return;
    }
    if (this.phaseValue === 'result') {
      this.holdRemaining -= dt;
      if (this.holdRemaining <= 0) this.advance();
    }
  }

  /** Removes and returns every queued event. */
  drainEvents(): ShootoutEvent[] {
    if (this.events.length === 0) return [];
    const events = this.events;
    this.events = [];
    return events;
  }

  /* ------------------------------------------------------------------ internals */

  private next(): number {
    const roll = this.random();
    if (!Number.isFinite(roll)) return 0.5;
    return clamp(roll, 0, 0.999999);
  }

  private emit(event: ShootoutEvent): void {
    this.events.push(event);
  }

  private beginShot(shot: ShotView): void {
    this.shotValue = shot;
    this.shotProgressValue = 0;
    this.holdRemaining = 0;
    this.phaseValue = shot.shooter === 'player' ? 'shooting' : 'saving';
    this.emit({
      type: 'kick',
      shooter: shot.shooter,
      target: shot.target,
      keeper: shot.keeper,
      outcome: shot.outcome,
      power: shot.power,
      aim: shot.aim,
    });
  }

  private resolveShot(): void {
    const shot = this.shotValue;
    if (!shot) return;
    if (shot.shooter === 'player') this.playerKicksValue.push(shot.outcome);
    else this.aiKicksValue.push(shot.outcome);
    this.phaseValue = 'result';
    this.holdRemaining = RESULT_HOLD_MS;
    this.emit({
      type: 'resolve',
      shooter: shot.shooter,
      outcome: shot.outcome,
      playerScore: this.playerScore,
      aiScore: this.aiScore,
      round: this.roundValue,
    });
  }

  private advance(): void {
    this.shotValue = null;
    this.shotProgressValue = 0;
    this.holdRemaining = 0;

    if (isShootoutDecided(this.playerKicksValue, this.aiKicksValue, this.suddenDeathValue)) {
      this.finish();
      return;
    }

    if (this.stageValue === 'shoot') {
      this.stageValue = 'defend';
      this.phaseValue = 'defending';
      this.emit({
        type: 'stage',
        stage: 'defend',
        round: this.roundValue,
        suddenDeath: this.suddenDeathValue,
      });
      return;
    }

    // The AI has just taken its kick; start the next round.
    this.stageValue = 'shoot';
    this.roundValue = this.aiKicksValue.length + 1;
    if (!this.suddenDeathValue && this.roundValue > REGULATION_ROUNDS) {
      this.suddenDeathValue = true;
      this.emit({ type: 'suddenDeath', round: this.roundValue });
    }
    this.phaseValue = 'aiming';
    this.emit({
      type: 'stage',
      stage: 'shoot',
      round: this.roundValue,
      suddenDeath: this.suddenDeathValue,
    });
  }

  private finish(): void {
    const playerScore = this.playerScore;
    const aiScore = this.aiScore;
    const summary: ShootoutSummary = {
      result: playerScore > aiScore ? 'win' : 'lose',
      playerScore,
      aiScore,
      shots: this.playerKicksValue.length,
      faced: this.aiKicksValue.length,
      saves: this.playerSaveCount,
      suddenDeath: this.suddenDeathValue,
      rounds: Math.max(this.playerKicksValue.length, this.aiKicksValue.length),
    };
    this.phaseValue = 'finished';
    this.shotValue = null;
    this.shotProgressValue = 0;
    this.holdRemaining = 0;
    this.summaryValue = summary;
    this.emit({ type: 'finish', summary });
  }
}
