/**
 * Pure rules for Sky Glider (云间穿行).
 *
 * A fixed logical 480×720 portrait sky. The canvas renderer scales and centres this field
 * uniformly, so desktop, portrait phones and landscape phones all keep the same playable
 * proportions. Nothing here touches the DOM, timers or audio: the engine advances by a
 * clamped delta time with physics sub-steps, and every random decision goes through an
 * injectable RNG so the whole rule set stays unit-testable in Node.
 *
 * Rules:
 * - The glider automatically drifts forward; the background and pillars scroll towards it.
 * - Tapping / pressing flaps once, giving an upward impulse. Gravity pulls it back down.
 * - Touching a pillar, the ground or the top of the sky ends the run.
 * - Each pillar passed adds one point. Every 10 points raises the difficulty stage:
 *   the world moves faster, the gap narrows a little and pillars come slightly closer.
 */

export const FIELD_WIDTH = 480;
export const FIELD_HEIGHT = 720;
/** Height of the grassy ground band at the bottom of the field. */
export const GROUND_HEIGHT = 76;
/** Y of the ground surface; anything below it is unreachable. */
export const GROUND_Y = FIELD_HEIGHT - GROUND_HEIGHT;

export const BIRD_X = 132;
export const BIRD_RADIUS = 15;
export const BIRD_START_Y = 316;

export const GRAVITY = 1520;
export const FLAP_VELOCITY = -455;
export const MAX_FALL_SPEED = 740;
export const MAX_RISE_SPEED = -520;

export const PIPE_WIDTH = 78;
/** Decorative cap overhang on the gap side of a pillar. */
export const PIPE_CAP = 10;

export const BASE_GAP = 204;
export const GAP_STEP = 10;
export const MIN_GAP = 154;

export const BASE_SPEED = 170;
export const SPEED_STEP = 14;
export const MAX_SPEED = 240;

export const BASE_SPACING = 290;
export const SPACING_STEP = 12;
export const MIN_SPACING = 230;

export const SCORE_PER_STAGE = 10;
export const MAX_STAGE = 6;

/** First pillar appears just beyond the right edge of the field. */
export const FIRST_PIPE_X = FIELD_WIDTH + 56;
/** Largest vertical jump between the gaps of two consecutive pillars. */
export const MAX_GAP_SHIFT = 188;
export const GAP_TOP_MARGIN = 76;
export const GAP_BOTTOM_MARGIN = 56;

/** Largest delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics / collision sub-step, keeps fast motion from tunnelling through a pillar. */
export const MAX_SUBSTEP = 1 / 240;
/** Visual forgiveness: collisions use a slightly smaller radius than the artwork. */
export const COLLISION_FORGIVENESS = 2;

export const BEST_SCORE_KEY = 'best';

export type SkyStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type CrashReason = 'pipe' | 'ground' | 'ceiling';
export type RunGrade = 'gold' | 'silver' | 'bronze' | 'none';

export const GOLD_SCORE = 30;
export const SILVER_SCORE = 15;
export const BRONZE_SCORE = 6;

export interface BirdState {
  x: number;
  y: number;
  vy: number;
  radius: number;
}

export interface PipeState {
  id: number;
  /** Left edge of the pillar column. */
  x: number;
  /** Top edge of the safe gap (also the bottom of the upper pillar). */
  gapY: number;
  gapHeight: number;
  /** True once this pillar has been counted, so every pillar scores exactly once. */
  scored: boolean;
}

export interface RunStats {
  flaps: number;
}

export interface RunSummary {
  score: number;
  time: number;
  stage: number;
  flaps: number;
  reason: CrashReason | null;
  grade: RunGrade;
}

export interface SkyState {
  status: SkyStatus;
  /** Time spent in the current run, in seconds. */
  time: number;
  score: number;
  /** 1-based difficulty stage derived from the score. */
  stage: number;
  bird: BirdState;
  pipes: PipeState[];
  nextId: number;
  stats: RunStats;
  crashReason: CrashReason | null;
}

export type SkyEvent =
  | { type: 'score'; score: number; stage: number; x: number; y: number }
  | { type: 'stage-up'; stage: number }
  | { type: 'crash'; reason: CrashReason; x: number; y: number }
  | { type: 'game-over'; summary: RunSummary };

export interface SkyEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampStage(stage: number): number {
  if (!Number.isFinite(stage)) return 1;
  return Math.min(MAX_STAGE, Math.max(1, Math.floor(stage)));
}

/** Difficulty stage for a score: a new stage every 10 points, capped at 6. */
export function stageForScore(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 1;
  return clampStage(1 + Math.floor(score / SCORE_PER_STAGE));
}

/** World scroll speed for a stage, in logical units per second. */
export function speedForStage(stage: number): number {
  const s = clampStage(stage);
  return Math.min(MAX_SPEED, BASE_SPEED + (s - 1) * SPEED_STEP);
}

/** Vertical gap height for a stage; gets tighter every stage. */
export function gapForStage(stage: number): number {
  const s = clampStage(stage);
  return Math.max(MIN_GAP, BASE_GAP - (s - 1) * GAP_STEP);
}

/** Horizontal distance between pillars for a stage. */
export function spacingForStage(stage: number): number {
  const s = clampStage(stage);
  return Math.max(MIN_SPACING, BASE_SPACING - (s - 1) * SPACING_STEP);
}

/** Lowest and highest allowed gap centre for a gap height. */
export function gapCenterBounds(gapHeight: number): { min: number; max: number } {
  const half = gapHeight / 2;
  return {
    min: GAP_TOP_MARGIN + half,
    max: GROUND_Y - GAP_BOTTOM_MARGIN - half,
  };
}

/**
 * Picks the next gap top edge. The centre is drawn from the RNG, clamped away from the
 * field borders and limited to a reachable jump from the previous pillar.
 */
export function nextGap(
  stage: number,
  previousCenter: number | null,
  rng: () => number,
): { gapY: number; gapHeight: number } {
  const gapHeight = gapForStage(stage);
  const { min, max } = gapCenterBounds(gapHeight);
  const sample = rng();
  const roll = Number.isFinite(sample) ? clamp(sample, 0, 1) : 0.5;
  let center = min + roll * (max - min);
  if (previousCenter !== null && Number.isFinite(previousCenter)) {
    center = clamp(center, previousCenter - MAX_GAP_SHIFT, previousCenter + MAX_GAP_SHIFT);
  }
  center = clamp(center, min, max);
  return { gapY: center - gapHeight / 2, gapHeight };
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
  if (rw <= 0 || rh <= 0) return false;
  const nearestX = clamp(cx, rx, rx + rw);
  const nearestY = clamp(cy, ry, ry + rh);
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

/** True when the bird (with collision forgiveness) touches either pillar of a gap. */
export function birdHitsPipe(bird: BirdState, pipe: PipeState): boolean {
  const radius = Math.max(1, bird.radius - COLLISION_FORGIVENESS);
  const topHeight = pipe.gapY;
  const bottomY = pipe.gapY + pipe.gapHeight;
  return (
    circleHitsRect(bird.x, bird.y, radius, pipe.x, 0, PIPE_WIDTH, topHeight) ||
    circleHitsRect(bird.x, bird.y, radius, pipe.x, bottomY, PIPE_WIDTH, GROUND_Y - bottomY)
  );
}

/** Visual tilt for a vertical velocity, in radians (negative = nose up). */
export function birdAngle(vy: number): number {
  return clamp(vy * 0.0013, -0.5, 1.0);
}

/** Coerces a stored best score into a non-negative integer. */
export function sanitizeBest(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function isNewBest(score: number, best: number): boolean {
  return Number.isFinite(score) && Number.isFinite(best) && score > best;
}

/** Feather-medal rating shown on the end card. */
export function rateRun(score: number): RunGrade {
  if (!Number.isFinite(score)) return 'none';
  if (score >= GOLD_SCORE) return 'gold';
  if (score >= SILVER_SCORE) return 'silver';
  if (score >= BRONZE_SCORE) return 'bronze';
  return 'none';
}

function createState(): SkyState {
  return {
    status: 'idle',
    time: 0,
    score: 0,
    stage: 1,
    bird: {
      x: BIRD_X,
      y: BIRD_START_Y,
      vy: 0,
      radius: BIRD_RADIUS,
    },
    pipes: [],
    nextId: 1,
    stats: { flaps: 0 },
    crashReason: null,
  };
}

export class SkyGliderEngine {
  private readonly rng: () => number;
  state: SkyState;

  constructor(options: SkyEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState();
  }

  /** Returns to the idle screen. */
  reset(): void {
    this.state = createState();
  }

  /** Begins a run from idle or finished. Returns false while a run is live or paused. */
  start(): boolean {
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.reset();
    this.state.status = 'playing';
    this.spawnPipes();
    return true;
  }

  /** Resets and immediately starts a fresh run (restart button / R). */
  restart(): boolean {
    this.reset();
    this.state.status = 'playing';
    this.spawnPipes();
    return true;
  }

  pause(): boolean {
    if (this.state.status !== 'playing') return false;
    this.state.status = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = 'playing';
    return true;
  }

  get status(): SkyStatus {
    return this.state.status;
  }

  get score(): number {
    return this.state.score;
  }

  get stage(): number {
    return this.state.stage;
  }

  get bird(): BirdState {
    return this.state.bird;
  }

  get pipes(): readonly PipeState[] {
    return this.state.pipes;
  }

  /** One upward impulse. Only valid while a run is playing. */
  flap(): boolean {
    if (this.state.status !== 'playing') return false;
    const bird = this.state.bird;
    bird.vy = Math.max(MAX_RISE_SPEED, FLAP_VELOCITY);
    this.state.stats.flaps += 1;
    return true;
  }

  /** Advances the run, returning everything that happened this frame. */
  update(delta: number): SkyEvent[] {
    const events: SkyEvent[] = [];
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

  private step(dt: number, events: SkyEvent[]): void {
    const state = this.state;
    const bird = state.bird;
    const speed = speedForStage(state.stage);

    state.time += dt;
    bird.vy = clamp(bird.vy + GRAVITY * dt, MAX_RISE_SPEED, MAX_FALL_SPEED);
    bird.y += bird.vy * dt;

    for (const pipe of state.pipes) pipe.x -= speed * dt;

    for (const pipe of state.pipes) {
      if (birdHitsPipe(bird, pipe)) {
        this.crash('pipe', events);
        return;
      }
    }

    if (bird.y - bird.radius <= 0) {
      bird.y = bird.radius;
      this.crash('ceiling', events);
      return;
    }
    if (bird.y + bird.radius >= GROUND_Y) {
      bird.y = GROUND_Y - bird.radius;
      this.crash('ground', events);
      return;
    }

    this.scorePipes(events);
    this.removeOffscreenPipes();
    this.spawnPipes();
  }

  private scorePipes(events: SkyEvent[]): void {
    const state = this.state;
    for (const pipe of state.pipes) {
      if (pipe.scored || pipe.x + PIPE_WIDTH >= state.bird.x) continue;
      pipe.scored = true;
      state.score += 1;
      events.push({
        type: 'score',
        score: state.score,
        stage: state.stage,
        x: pipe.x + PIPE_WIDTH,
        y: pipe.gapY + pipe.gapHeight / 2,
      });
      const nextStage = stageForScore(state.score);
      if (nextStage !== state.stage) {
        state.stage = nextStage;
        events.push({ type: 'stage-up', stage: nextStage });
      }
    }
  }

  private spawnPipes(): void {
    const state = this.state;
    let guard = 0;
    while (
      (state.pipes.length === 0 ||
        state.pipes[state.pipes.length - 1]!.x <= FIRST_PIPE_X - spacingForStage(state.stage)) &&
      guard < 8
    ) {
      guard += 1;
      const last = state.pipes[state.pipes.length - 1];
      const x = last ? Math.max(FIRST_PIPE_X, last.x + spacingForStage(state.stage)) : FIRST_PIPE_X;
      const previousCenter = last ? last.gapY + last.gapHeight / 2 : null;
      const gap = nextGap(state.stage, previousCenter, this.rng);
      state.pipes.push({
        id: state.nextId,
        x,
        gapY: gap.gapY,
        gapHeight: gap.gapHeight,
        scored: false,
      });
      state.nextId += 1;
    }
  }

  private removeOffscreenPipes(): void {
    this.state.pipes = this.state.pipes.filter((pipe) => pipe.x + PIPE_WIDTH > -80);
  }

  private crash(reason: CrashReason, events: SkyEvent[]): void {
    const state = this.state;
    state.status = 'finished';
    state.crashReason = reason;
    events.push({ type: 'crash', reason, x: state.bird.x, y: state.bird.y });
    events.push({ type: 'game-over', summary: this.summary() });
  }

  summary(): RunSummary {
    const state = this.state;
    return {
      score: state.score,
      time: state.time,
      stage: state.stage,
      flaps: state.stats.flaps,
      reason: state.crashReason,
      grade: rateRun(state.score),
    };
  }
}
