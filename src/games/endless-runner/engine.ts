/**
 * Pure rules for Endless Runner (星尘快跑).
 *
 * The field is a fixed logical 800×800 square. The canvas renderer scales and centres it
 * uniformly, so desktop, portrait phone and landscape phone layouts never stretch the
 * action. No DOM, timer or audio APIs are used here: the engine advances by clamped delta
 * time with fixed sub-steps, and every random decision goes through an injectable RNG, so
 * the whole run stays unit-testable in Node.
 *
 * Rules:
 * - The runner stands at a fixed X and the world scrolls left. Speed grows with distance
 *   from SPEED_START to SPEED_MAX.
 * - Jump (variable height), double jump, slide under overhead obstacles, and fast-fall by
 *   pressing down in the air. A slide is a fixed short crouch with a small startup grace.
 * - Low obstacles must be jumped, overhead beams and drones must be slid under, and tall
 *   crystal walls need a double jump. Patterns are generated in groups with distance gaps
 *   tuned to the current speed so every obstacle is reachable.
 * - Coins are placed on arcs or low lines that hint at the right action; each coin scores
 *   COIN_POINTS. Touching any obstacle ends the run immediately.
 * - Score = distance metres + coin points. The board is frozen while paused.
 */

export const FIELD_WIDTH = 800;
export const FIELD_HEIGHT = 800;
/** Logical Y of the ground surface. */
export const GROUND_Y = 650;

export const PLAYER_X = 210;
export const PLAYER_WIDTH = 54;
export const STAND_HEIGHT = 96;
export const SLIDE_HEIGHT = 46;
export const SLIDE_DURATION = 0.62;
export const SLIDE_COOLDOWN = 0.08;
/** Startup grace so a slightly late slide still prevents an overhead hit. */
export const SLIDE_IFRAME = 0.14;

export const GRAVITY = 2900;
export const JUMP_SPEED = 980;
export const DOUBLE_JUMP_SPEED = 870;
export const MAX_FALL_SPEED = 2100;
export const FAST_FALL_SPEED = 1650;
export const COYOTE_TIME = 0.08;
export const JUMP_BUFFER = 0.12;

export const SPEED_START = 330;
export const SPEED_MAX = 760;
export const SPEED_GROWTH = 0.055;
export const METERS_PER_UNIT = 0.1;
export const COIN_POINTS = 10;
export const COIN_RADIUS = 13;

export const MAX_FRAME_DT = 0.05;
export const MAX_SUBSTEP = 0.008;

/** Delay before the first obstacle spawns, in seconds of running. */
export const INITIAL_SPAWN_DELAY = 1.9;
/** Horizontal pad beyond the right edge where obstacles enter. */
export const SPAWN_PAD = 40;
export const MIN_SPAWN_GAP = 300;
/** Every generated combo keeps at least this much time between its hazards. */
export const MIN_PATTERN_ACTION_GAP = 0.9;

export const MAX_STAGE = 6;
/** Distance (world units) at which each stage begins. */
export const STAGE_DISTANCES: readonly number[] = [0, 1500, 3400, 5800, 8800, 12500];

export type RunnerStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type ObstacleKind = 'crate' | 'spike' | 'beam' | 'drone' | 'wall';

export type PatternKind =
  | 'crate'
  | 'spike'
  | 'beam'
  | 'drone'
  | 'wall'
  | 'crate-beam'
  | 'beam-crate'
  | 'spike-drone'
  | 'crate-crate'
  | 'wall-beam';

export const PATTERN_KINDS: readonly PatternKind[] = [
  'crate',
  'spike',
  'beam',
  'drone',
  'wall',
  'crate-beam',
  'beam-crate',
  'spike-drone',
  'crate-crate',
  'wall-beam',
];

export interface PlayerState {
  /** Centre X; the runner never moves horizontally. */
  x: number;
  /** Y of the soles. */
  footY: number;
  vy: number;
  onGround: boolean;
  sliding: boolean;
  slideTimer: number;
  slideCooldown: number;
  slideInvulnerable: number;
  /** 0 on the ground, 1 after the first jump, 2 after the double jump. */
  jumpsUsed: number;
  coyote: number;
  jumpBuffer: number;
}

export interface Obstacle {
  id: number;
  kind: ObstacleKind;
  /** Left edge in world coordinates (scrolling screen coordinates). */
  x: number;
  /** Top edge. */
  y: number;
  w: number;
  h: number;
  /** Seconds on screen, used for idle animation. */
  age: number;
}

export interface Coin {
  id: number;
  /** Centre in world coordinates. */
  x: number;
  y: number;
  radius: number;
  age: number;
}

export interface RunnerState {
  status: RunnerStatus;
  /** Survival time in seconds. */
  time: number;
  /** Travelled world units. */
  distance: number;
  coinCount: number;
  stage: number;
  speed: number;
  player: PlayerState;
  obstacles: Obstacle[];
  coins: Coin[];
  nextId: number;
  /** Distance value at which the next pattern spawns. */
  nextSpawnAt: number;
  lastPattern: PatternKind | null;
}

export interface RunSummary {
  score: number;
  coins: number;
  /** Whole metres travelled. */
  distance: number;
  stage: number;
  time: number;
}

export type RunnerEvent =
  | { type: 'jump'; double: boolean }
  | { type: 'slide' }
  | { type: 'land'; impact: number }
  | { type: 'coin'; x: number; y: number; total: number }
  | { type: 'stage-up'; stage: number }
  | { type: 'hit'; x: number; y: number; kind: ObstacleKind }
  | { type: 'game-over'; summary: RunSummary };

export interface ObstacleDraft {
  kind: ObstacleKind;
  /** Left edge relative to the pattern origin. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CoinDraft {
  /** Centre relative to the pattern origin. */
  x: number;
  y: number;
}

export interface PatternSpawn {
  obstacles: ObstacleDraft[];
  coins: CoinDraft[];
  /** Rightmost occupied offset, used to keep the next pattern clear. */
  length: number;
}

export interface PatternContext {
  stage: number;
  /** Current scrolling speed in units per second. */
  speed: number;
  /** Injectable random source in [0, 1). */
  rng: () => number;
}

export interface RunnerEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Scrolling speed for a distance: increases linearly, capped at SPEED_MAX. */
export function speedForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return SPEED_START;
  return Math.min(SPEED_MAX, SPEED_START + distance * SPEED_GROWTH);
}

/** Difficulty stage (1..MAX_STAGE) for a distance. */
export function stageForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 1;
  let stage = 1;
  for (let index = 1; index < STAGE_DISTANCES.length; index += 1) {
    if (distance >= STAGE_DISTANCES[index]!) stage = index + 1;
  }
  return stage;
}

/** Seconds between pattern starts for a stage; shrinks as the stage rises. */
export function spawnIntervalSeconds(stage: number): number {
  const safe = Number.isFinite(stage) ? clamp(Math.floor(stage), 1, MAX_STAGE) : 1;
  return Math.max(0.95, 1.5 - (safe - 1) * 0.07);
}

/** Distance gap before the next pattern, keeping roughly constant reaction time. */
export function spawnGapDistance(speed: number, stage: number, rng: () => number): number {
  const base = Number.isFinite(speed) ? Math.max(SPEED_START, speed) : SPEED_START;
  const jitter = 0.9 + clamp(rng(), 0, 0.999999) * 0.3;
  return Math.max(MIN_SPAWN_GAP, base * spawnIntervalSeconds(stage) * jitter);
}

/** Current player collision box (top-left origin). */
export function playerBox(player: PlayerState): Box {
  const height = player.sliding ? SLIDE_HEIGHT : STAND_HEIGHT;
  return {
    x: player.x - PLAYER_WIDTH / 2,
    y: player.footY - height,
    w: PLAYER_WIDTH,
    h: height,
  };
}

export function rectsOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function circleRectOverlap(cx: number, cy: number, radius: number, box: Box): boolean {
  const nearestX = clamp(cx, box.x, box.x + box.w);
  const nearestY = clamp(cy, box.y, box.y + box.h);
  return Math.hypot(cx - nearestX, cy - nearestY) <= radius;
}

function crateAt(x: number): ObstacleDraft {
  return { kind: 'crate', x, y: GROUND_Y - 62, w: 66, h: 62 };
}

function spikeAt(x: number): ObstacleDraft {
  return { kind: 'spike', x, y: GROUND_Y - 32, w: 108, h: 32 };
}

function beamAt(x: number): ObstacleDraft {
  return { kind: 'beam', x, y: GROUND_Y - 160, w: 168, h: 104 };
}

function droneAt(x: number): ObstacleDraft {
  return { kind: 'drone', x, y: GROUND_Y - 146, w: 96, h: 84 };
}

function wallAt(x: number): ObstacleDraft {
  return { kind: 'wall', x, y: GROUND_Y - 182, w: 76, h: 182 };
}

/** Coins on a smooth arc: low at the ends, peaking over the middle. */
function arcCoins(centerX: number, count: number, baseHeight: number, peak: number): CoinDraft[] {
  const total = Math.max(1, Math.floor(count));
  const spacing = 46;
  const coins: CoinDraft[] = [];
  for (let index = 0; index < total; index += 1) {
    const t = total === 1 ? 0.5 : index / (total - 1);
    coins.push({
      x: centerX + (t - 0.5) * (total - 1) * spacing,
      y: GROUND_Y - (baseHeight + Math.sin(Math.PI * t) * peak),
    });
  }
  return coins;
}

/** Coins on a horizontal line, used to reward sliding under a barrier. */
function lineCoins(startX: number, count: number, height: number, spacing = 40): CoinDraft[] {
  const total = Math.max(1, Math.floor(count));
  const coins: CoinDraft[] = [];
  for (let index = 0; index < total; index += 1) {
    coins.push({ x: startX + index * spacing, y: GROUND_Y - height });
  }
  return coins;
}

function finishSpawn(obstacles: ObstacleDraft[], coins: CoinDraft[]): PatternSpawn {
  let length = 0;
  for (const obstacle of obstacles) length = Math.max(length, obstacle.x + obstacle.w);
  for (const coin of coins) length = Math.max(length, coin.x + COIN_RADIUS);
  return { obstacles, coins, length };
}

/** Relative spawn weights for every pattern at a stage. Each row sums to 100. */
export function patternWeights(stage: number): Record<PatternKind, number> {
  const safe = Number.isFinite(stage) ? clamp(Math.floor(stage), 1, MAX_STAGE) : 1;
  if (safe <= 1) {
    return {
      crate: 55,
      spike: 45,
      beam: 0,
      drone: 0,
      wall: 0,
      'crate-beam': 0,
      'beam-crate': 0,
      'spike-drone': 0,
      'crate-crate': 0,
      'wall-beam': 0,
    };
  }
  if (safe === 2) {
    return {
      crate: 30,
      spike: 22,
      beam: 28,
      drone: 0,
      wall: 20,
      'crate-beam': 0,
      'beam-crate': 0,
      'spike-drone': 0,
      'crate-crate': 0,
      'wall-beam': 0,
    };
  }
  if (safe === 3) {
    return {
      crate: 20,
      spike: 14,
      beam: 22,
      drone: 14,
      wall: 12,
      'crate-beam': 8,
      'beam-crate': 4,
      'spike-drone': 0,
      'crate-crate': 6,
      'wall-beam': 0,
    };
  }
  if (safe === 4) {
    return {
      crate: 16,
      spike: 12,
      beam: 18,
      drone: 16,
      wall: 12,
      'crate-beam': 10,
      'beam-crate': 4,
      'spike-drone': 4,
      'crate-crate': 8,
      'wall-beam': 0,
    };
  }
  if (safe === 5) {
    return {
      crate: 14,
      spike: 10,
      beam: 14,
      drone: 16,
      wall: 14,
      'crate-beam': 10,
      'beam-crate': 4,
      'spike-drone': 6,
      'crate-crate': 8,
      'wall-beam': 4,
    };
  }
  return {
    crate: 12,
    spike: 10,
    beam: 14,
    drone: 16,
    wall: 12,
    'crate-beam': 10,
    'beam-crate': 4,
    'spike-drone': 8,
    'crate-crate': 8,
    'wall-beam': 6,
  };
}

/** Picks a pattern with one weighted RNG draw. */
export function pickPattern(stage: number, rng: () => number): PatternKind {
  const weights = patternWeights(stage);
  const entries = PATTERN_KINDS.map((kind) => ({ kind, weight: weights[kind] })).filter(
    (entry) => entry.weight > 0,
  );
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total <= 0) return 'crate';
  let roll = clamp(rng(), 0, 0.999999) * total;
  for (const entry of entries) {
    if (roll < entry.weight) return entry.kind;
    roll -= entry.weight;
  }
  return entries[entries.length - 1]!.kind;
}

/**
 * Builds one pattern as plain drafts relative to its spawn origin. Every pattern is
 * passable with the actions it teaches: low shapes are jumped, overhead shapes are slid
 * under, the crystal wall needs the double jump, and combos keep a wide spacing.
 */
export function generatePattern(kind: PatternKind, context: PatternContext): PatternSpawn {
  const spawn = buildPattern(kind);
  const wobble = (clamp(context.rng(), 0, 0.999999) - 0.5) * 6;
  if (wobble === 0) return spawn;
  return {
    ...spawn,
    coins: spawn.coins.map((coin) => ({ x: coin.x, y: coin.y + wobble })),
  };
}

function buildPattern(kind: PatternKind): PatternSpawn {
  switch (kind) {
    case 'crate':
      return finishSpawn([crateAt(0)], arcCoins(33, 5, 55, 75));
    case 'spike':
      return finishSpawn([spikeAt(0)], arcCoins(54, 5, 55, 70));
    case 'beam':
      return finishSpawn([beamAt(0)], lineCoins(20, 4, 30));
    case 'drone':
      return finishSpawn([droneAt(0)], lineCoins(18, 3, 30));
    case 'wall':
      return finishSpawn([wallAt(0)], arcCoins(38, 6, 60, 190));
    case 'crate-beam':
      return finishSpawn(
        [crateAt(0), beamAt(800)],
        [...arcCoins(33, 4, 55, 70), ...lineCoins(820, 4, 30)],
      );
    case 'beam-crate':
      return finishSpawn(
        [beamAt(0), crateAt(800)],
        [...lineCoins(20, 4, 30), ...arcCoins(833, 4, 55, 70)],
      );
    case 'spike-drone':
      return finishSpawn(
        [spikeAt(0), droneAt(800)],
        [...arcCoins(54, 4, 55, 65), ...lineCoins(818, 3, 30)],
      );
    case 'crate-crate':
      return finishSpawn(
        [crateAt(0), crateAt(700)],
        [...arcCoins(33, 4, 55, 70), ...arcCoins(733, 4, 55, 70)],
      );
    case 'wall-beam':
      return finishSpawn(
        [wallAt(0), beamAt(1100)],
        [...arcCoins(38, 5, 60, 190), ...lineCoins(1120, 4, 30)],
      );
  }
}

function createPlayer(): PlayerState {
  return {
    x: PLAYER_X,
    footY: GROUND_Y,
    vy: 0,
    onGround: true,
    sliding: false,
    slideTimer: 0,
    slideCooldown: 0,
    slideInvulnerable: 0,
    jumpsUsed: 0,
    coyote: COYOTE_TIME,
    jumpBuffer: 0,
  };
}

function createState(): RunnerState {
  return {
    status: 'idle',
    time: 0,
    distance: 0,
    coinCount: 0,
    stage: 1,
    speed: SPEED_START,
    player: createPlayer(),
    obstacles: [],
    coins: [],
    nextId: 1,
    nextSpawnAt: SPEED_START * INITIAL_SPAWN_DELAY,
    lastPattern: null,
  };
}

export class EndlessRunnerEngine {
  private readonly rng: () => number;
  readonly state: RunnerState;
  private jumpQueued = false;
  private jumpReleased = false;
  private slideQueued = false;
  private slideHeld = false;

  constructor(options: RunnerEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState();
  }

  reset(): void {
    const fresh = createState();
    Object.assign(this.state, fresh);
    this.jumpQueued = false;
    this.jumpReleased = false;
    this.slideQueued = false;
    this.slideHeld = false;
  }

  /** Begins a run from idle or finished. Returns false while a run is live. */
  start(): boolean {
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.reset();
    this.state.status = 'playing';
    return true;
  }

  /** Resets and immediately starts a fresh run (restart button / R). */
  restart(): boolean {
    this.reset();
    this.state.status = 'playing';
    return true;
  }

  pause(): boolean {
    if (this.state.status !== 'playing') return false;
    this.state.status = 'paused';
    this.clearInput();
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = 'playing';
    return true;
  }

  get status(): RunnerStatus {
    return this.state.status;
  }

  get player(): PlayerState {
    return this.state.player;
  }

  get score(): number {
    return Math.floor(this.state.distance * METERS_PER_UNIT) + this.state.coinCount * COIN_POINTS;
  }

  get distanceMeters(): number {
    return Math.floor(this.state.distance * METERS_PER_UNIT);
  }

  /** Jump press with a short buffer so a slightly early tap still fires on landing. */
  pressJump(): void {
    if (this.state.status !== 'playing') return;
    this.jumpQueued = true;
  }

  /** Releasing early cuts the rise, giving a variable jump height. */
  releaseJump(): void {
    if (this.state.status !== 'playing') return;
    this.jumpReleased = true;
  }

  /** Starts a slide on the ground, or fast-falls while airborne. */
  pressSlide(): void {
    if (this.state.status !== 'playing') return;
    this.slideQueued = true;
    this.slideHeld = true;
  }

  releaseSlide(): void {
    this.slideHeld = false;
  }

  /** Drops queued inputs, e.g. on pause, blur or restart. */
  clearInput(): void {
    this.jumpQueued = false;
    this.jumpReleased = false;
    this.slideQueued = false;
    this.slideHeld = false;
    this.state.player.jumpBuffer = 0;
  }

  /** Advances the run, returning the events that happened this frame. */
  update(delta: number): RunnerEvent[] {
    const events: RunnerEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, MAX_FRAME_DT);
    if (dt <= 0) return events;

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
      if (this.state.status !== 'playing') break;
    }
    return events;
  }

  private step(dt: number, events: RunnerEvent[]): void {
    const state = this.state;

    state.time += dt;
    state.speed = speedForDistance(state.distance);

    this.applyInput(dt, events);
    this.movePlayer(dt, events);

    state.distance += state.speed * dt;
    state.speed = speedForDistance(state.distance);

    const stage = stageForDistance(state.distance);
    if (stage !== state.stage) {
      state.stage = stage;
      events.push({ type: 'stage-up', stage });
    }

    if (state.distance >= state.nextSpawnAt) this.spawnPattern();

    this.scrollWorld(state.speed * dt);
    this.updateSlide(dt);
    this.resolveCollisions(events);
    if (state.status !== 'playing') return;
    this.collectCoins(events);
    this.cleanup();
  }

  private applyInput(dt: number, events: RunnerEvent[]): void {
    const player = this.state.player;

    if (this.jumpQueued) {
      this.jumpQueued = false;
      player.jumpBuffer = JUMP_BUFFER;
    }
    if (this.jumpReleased) {
      this.jumpReleased = false;
      if (!player.onGround && player.vy < 0) player.vy *= 0.45;
    }
    if (this.slideQueued) {
      this.slideQueued = false;
      if (player.onGround) this.startSlide(events);
      else player.vy = Math.max(player.vy, FAST_FALL_SPEED);
    }

    if (player.jumpBuffer > 0) {
      const canGroundJump = player.onGround || (player.coyote > 0 && player.jumpsUsed === 0);
      if (canGroundJump) {
        this.jump(events, false);
        player.jumpBuffer = 0;
      } else if (player.jumpsUsed < 2) {
        this.jump(events, true);
        player.jumpBuffer = 0;
      } else {
        player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
      }
    } else {
      player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
    }

    if (!player.sliding && player.onGround && this.slideHeld && player.slideCooldown <= 0) {
      this.startSlide(events);
    }
    player.slideCooldown = Math.max(0, player.slideCooldown - dt);
  }

  private jump(events: RunnerEvent[], double: boolean): void {
    const player = this.state.player;
    player.sliding = false;
    player.slideTimer = 0;
    player.slideInvulnerable = 0;
    player.onGround = false;
    player.coyote = 0;
    player.vy = -(double ? DOUBLE_JUMP_SPEED : JUMP_SPEED);
    player.jumpsUsed = double ? 2 : 1;
    events.push({ type: 'jump', double });
  }

  private startSlide(events: RunnerEvent[]): void {
    const player = this.state.player;
    if (player.sliding) return;
    player.sliding = true;
    player.slideTimer = SLIDE_DURATION;
    player.slideInvulnerable = SLIDE_IFRAME;
    player.slideCooldown = 0;
    events.push({ type: 'slide' });
  }

  private movePlayer(dt: number, events: RunnerEvent[]): void {
    const player = this.state.player;
    if (!player.onGround) {
      player.vy = Math.min(MAX_FALL_SPEED, player.vy + GRAVITY * dt);
      player.footY += player.vy * dt;
      if (player.footY >= GROUND_Y) {
        const impact = player.vy;
        player.footY = GROUND_Y;
        player.vy = 0;
        player.onGround = true;
        player.jumpsUsed = 0;
        player.coyote = COYOTE_TIME;
        events.push({ type: 'land', impact });
        if (this.slideHeld) this.startSlide(events);
      }
    } else {
      player.footY = GROUND_Y;
      player.vy = 0;
      player.coyote = COYOTE_TIME;
    }
    player.coyote = Math.max(0, player.coyote - dt);
  }

  private updateSlide(dt: number): void {
    const player = this.state.player;
    player.slideInvulnerable = Math.max(0, player.slideInvulnerable - dt);
    if (!player.sliding) return;
    player.slideTimer = Math.max(0, player.slideTimer - dt);
    if (player.slideTimer > 0) return;
    if (this.slideHeld && player.onGround) {
      // Holding down keeps the runner low instead of flickering between poses.
      player.slideTimer = SLIDE_DURATION;
      return;
    }
    player.sliding = false;
    player.slideCooldown = SLIDE_COOLDOWN;
  }

  private spawnPattern(): void {
    const state = this.state;
    const kind = pickPattern(state.stage, this.rng);
    const spawn = generatePattern(kind, {
      stage: state.stage,
      speed: state.speed,
      rng: this.rng,
    });
    const origin = FIELD_WIDTH + SPAWN_PAD;
    for (const draft of spawn.obstacles) {
      state.obstacles.push({
        id: this.nextId(),
        kind: draft.kind,
        x: origin + draft.x,
        y: draft.y,
        w: draft.w,
        h: draft.h,
        age: 0,
      });
    }
    for (const draft of spawn.coins) {
      state.coins.push({
        id: this.nextId(),
        x: origin + draft.x,
        y: draft.y,
        radius: COIN_RADIUS,
        age: 0,
      });
    }
    state.lastPattern = kind;
    state.nextSpawnAt =
      state.distance + spawn.length + spawnGapDistance(state.speed, state.stage, this.rng);
  }

  private scrollWorld(shift: number): void {
    for (const obstacle of this.state.obstacles) {
      obstacle.x -= shift;
      obstacle.age += shift / Math.max(1, this.state.speed);
    }
    for (const coin of this.state.coins) {
      coin.x -= shift;
      coin.age += shift / Math.max(1, this.state.speed);
    }
  }

  private resolveCollisions(events: RunnerEvent[]): void {
    const state = this.state;
    const player = state.player;
    if (player.slideInvulnerable > 0) return;

    const box = playerBox(player);
    for (const obstacle of state.obstacles) {
      const hazard: Box = { x: obstacle.x, y: obstacle.y, w: obstacle.w, h: obstacle.h };
      if (!rectsOverlap(box, hazard)) continue;
      state.status = 'finished';
      events.push({
        type: 'hit',
        x: player.x,
        y: player.footY - (player.sliding ? SLIDE_HEIGHT : STAND_HEIGHT) / 2,
        kind: obstacle.kind,
      });
      events.push({ type: 'game-over', summary: this.summary() });
      return;
    }
  }

  private collectCoins(events: RunnerEvent[]): void {
    const state = this.state;
    const box = playerBox(state.player);
    for (let index = state.coins.length - 1; index >= 0; index -= 1) {
      const coin = state.coins[index]!;
      if (!circleRectOverlap(coin.x, coin.y, coin.radius, box)) continue;
      state.coins.splice(index, 1);
      state.coinCount += 1;
      events.push({ type: 'coin', x: coin.x, y: coin.y, total: state.coinCount });
    }
  }

  private cleanup(): void {
    const state = this.state;
    state.obstacles = state.obstacles.filter((obstacle) => obstacle.x + obstacle.w > -80);
    state.coins = state.coins.filter((coin) => coin.x + coin.radius > -80);
  }

  private nextId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  summary(): RunSummary {
    const state = this.state;
    return {
      score: this.score,
      coins: state.coinCount,
      distance: this.distanceMeters,
      stage: state.stage,
      time: state.time,
    };
  }
}
