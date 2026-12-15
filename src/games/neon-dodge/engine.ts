/**
 * Pure rules for Neon Dodge (霓虹躲避).
 *
 * The arena is a fixed logical 720×720 square. The canvas renderer scales and centres it
 * uniformly so desktop, portrait phone and landscape phone layouts never stretch the field.
 * No DOM or timer APIs are used here: the engine advances by clamped delta time with fixed
 * sub-steps, and every random decision goes through an injectable RNG, so all rules stay
 * unit-testable in Node.
 *
 * Rules:
 * - Survive waves of neon hazards: falling orbs, homing seekers, sweeping lasers, spinning
 *   blades and expanding rings with a safe gap.
 * - Survival scores 12 points per second, a graze 6 points; both scale with the combo
 *   multiplier (every 4 combo levels adds one, capped at ×5).
 * - Energy pickups are worth 40 points and +25 energy; a full meter grants a shield.
 *   Shield pickups are worth 80 points and grant a shield immediately.
 * - A hit costs one of three lives, clears every hazard and grants brief invulnerability.
 *   A shield absorbs one contact and removes that hazard instead.
 */

export const FIELD_SIZE = 720;
export const PLAYER_RADIUS = 13;
/** Minimum distance between the player centre and the arena border. */
export const PLAYER_MARGIN = 22;
export const PLAYER_SPEED = 430;
export const POINTER_FOLLOW_SPEED = 1900;
export const PLAYER_START_X = FIELD_SIZE / 2;
export const PLAYER_START_Y = FIELD_SIZE / 2;

export const START_LIVES = 3;
export const HIT_INVULNERABLE_TIME = 2;
export const SHIELD_TIME = 3.5;

/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics / collision sub-step; keeps fast hazards from tunnelling through the player. */
export const MAX_SUBSTEP = 0.008;

export const GRAZE_PAD = 20;
export const MAX_MULTIPLIER = 5;
export const COMBO_PER_TIER = 4;
export const COMBO_WINDOW = 5;

export const ENERGY_MAX = 100;
export const ENERGY_PER_PICKUP = 25;
export const ENERGY_POINTS = 40;
export const SHIELD_POINTS = 80;
export const SHIELD_ABSORB_POINTS = 10;
export const GRAZE_POINTS = 6;
export const SURVIVAL_POINTS_PER_SECOND = 12;

export const STAGE_DURATION = 18;
export const MAX_STAGE = 9;
export const MAX_OBSTACLES = 120;

export const PICKUP_RADIUS = 13;
export const PICKUP_LIFETIME = 9;
export const FIRST_PICKUP_DELAY = 6.5;
export const PICKUP_INTERVAL = 9;

export const HOMING_TURN_RATE = 2.6;
export const INITIAL_SPAWN_DELAY = 1.2;

export type NeonStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type ObstacleKind = 'orb' | 'laser' | 'ring';
export type ObstaclePattern = 'rain' | 'seeker' | 'sweep' | 'rotor' | 'ring';
export type PickupKind = 'energy' | 'shield';

export const OBSTACLE_PATTERNS: readonly ObstaclePattern[] = [
  'rain',
  'seeker',
  'sweep',
  'rotor',
  'ring',
];

export interface PlayerState {
  x: number;
  y: number;
  radius: number;
}

export interface Obstacle {
  id: number;
  kind: ObstacleKind;
  pattern: ObstaclePattern;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Collision radius for orbs; current band radius for rings. */
  radius: number;
  /** Bar length for lasers and rotors. */
  length: number;
  thickness: number;
  /** Bar orientation, or the centre angle of a ring gap. */
  angle: number;
  angularVelocity: number;
  /** Remaining harmless warning time; the obstacle cannot hit while positive. */
  telegraph: number;
  /** Remaining lifetime in seconds. */
  life: number;
  /** Remaining homing time for seekers. */
  homing: number;
  /** Ring expansion speed in logical units per second. */
  growth: number;
  /** Half-width of a ring's safe gap in radians. */
  gapHalf: number;
  age: number;
  /** True once the player has grazed this obstacle, so each hazard scores once. */
  grazed: boolean;
}

export type ObstacleDraft = Omit<Obstacle, 'id' | 'age' | 'grazed'>;

export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  radius: number;
  age: number;
  life: number;
}

export interface RunStats {
  grazes: number;
  energyCollected: number;
  shieldsCollected: number;
  hitsTaken: number;
  maxCombo: number;
}

export interface RunSummary {
  score: number;
  time: number;
  stage: number;
  grazes: number;
  energyCollected: number;
  shieldsCollected: number;
  hitsTaken: number;
  maxCombo: number;
}

export interface NeonState {
  status: NeonStatus;
  /** Survival time in seconds. */
  time: number;
  /** 1-based difficulty wave, derived from survival time. */
  stage: number;
  score: number;
  lives: number;
  combo: number;
  comboTimer: number;
  energy: number;
  shieldTimer: number;
  invulnerable: number;
  player: PlayerState;
  obstacles: Obstacle[];
  pickups: Pickup[];
  spawnTimer: number;
  pickupTimer: number;
  nextId: number;
  stats: RunStats;
}

export type NeonEvent =
  | { type: 'stage-up'; stage: number }
  | { type: 'hit'; x: number; y: number; lives: number; gameOver: boolean }
  | { type: 'graze'; x: number; y: number; combo: number; multiplier: number }
  | { type: 'pickup'; kind: PickupKind; x: number; y: number; points: number; energy: number }
  | { type: 'shield-start'; reason: 'pickup' | 'energy' }
  | { type: 'shield-absorb'; x: number; y: number }
  | { type: 'game-over'; summary: RunSummary };

export interface ObstacleContact {
  hit: boolean;
  graze: boolean;
}

export interface SpawnContext {
  stage: number;
  /** Injectable random source in [0, 1). */
  rng: () => number;
  playerX: number;
  playerY: number;
}

export interface NeonEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampStage(stage: number): number {
  if (!Number.isFinite(stage)) return 1;
  return Math.min(MAX_STAGE, Math.max(1, Math.floor(stage)));
}

/** Difficulty wave for a survival time: a new wave every STAGE_DURATION seconds. */
export function stageForTime(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 1;
  return clampStage(1 + Math.floor(time / STAGE_DURATION));
}

/** Seconds between hazard spawns for a wave; gets denser every stage. */
export function spawnInterval(stage: number): number {
  return Math.max(0.32, 1.12 - (clampStage(stage) - 1) * 0.1);
}

/** Hazard speed multiplier for a wave: +9% per stage, capped at 2×. */
export function stageSpeedMultiplier(stage: number): number {
  return Math.min(2, 1 + (clampStage(stage) - 1) * 0.09);
}

/** Combo multiplier: every 4 combo levels adds one tier, capped at ×5. */
export function comboMultiplier(combo: number): number {
  if (!Number.isFinite(combo) || combo <= 0) return 1;
  return Math.min(MAX_MULTIPLIER, 1 + Math.floor(Math.floor(combo) / COMBO_PER_TIER));
}

/** Relative spawn weights for each hazard pattern at a wave. Always sums to 100. */
export function patternWeights(stage: number): Record<ObstaclePattern, number> {
  const s = clampStage(stage);
  if (s <= 1) return { rain: 100, seeker: 0, sweep: 0, rotor: 0, ring: 0 };
  if (s === 2) return { rain: 70, seeker: 30, sweep: 0, rotor: 0, ring: 0 };
  if (s === 3) return { rain: 50, seeker: 24, sweep: 26, rotor: 0, ring: 0 };
  if (s === 4) return { rain: 42, seeker: 20, sweep: 20, rotor: 18, ring: 0 };
  if (s === 5) return { rain: 36, seeker: 18, sweep: 20, rotor: 16, ring: 10 };
  return { rain: 32, seeker: 18, sweep: 20, rotor: 16, ring: 14 };
}

/** Pattern unlocked at each wave, useful for hints and tests. */
export function unlockedPatterns(stage: number): ObstaclePattern[] {
  const weights = patternWeights(stage);
  return OBSTACLE_PATTERNS.filter((pattern) => weights[pattern] > 0);
}

/** Picks a hazard pattern for the wave using one weighted RNG draw. */
export function pickPattern(stage: number, rng: () => number): ObstaclePattern {
  const weights = patternWeights(stage);
  const entries = OBSTACLE_PATTERNS.filter((pattern) => weights[pattern] > 0).map((pattern) => ({
    pattern,
    weight: weights[pattern],
  }));
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total <= 0) return 'rain';
  let roll = Math.min(0.999999999, Math.max(0, rng())) * total;
  for (const entry of entries) {
    if (roll < entry.weight) return entry.pattern;
    roll -= entry.weight;
  }
  return entries[entries.length - 1]!.pattern;
}

function makeDraft(
  overrides: Partial<ObstacleDraft> & { kind: ObstacleKind; pattern: ObstaclePattern },
): ObstacleDraft {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 8,
    length: 0,
    thickness: 0,
    angle: 0,
    angularVelocity: 0,
    telegraph: 0,
    life: 6,
    homing: 0,
    growth: 0,
    gapHalf: 0,
    ...overrides,
  };
}

/**
 * Builds one hazard pattern as plain obstacle drafts. The arena is 720 units wide, so
 * every generator keeps entry points at (or just beyond) the border and places warnings
 * long enough for a player to react.
 */
export function generateObstacles(
  pattern: ObstaclePattern,
  context: SpawnContext,
): ObstacleDraft[] {
  const { stage, rng } = context;
  const speed = stageSpeedMultiplier(stage);

  switch (pattern) {
    case 'rain': {
      const count = Math.min(
        7,
        3 + Math.floor((clampStage(stage) - 1) / 2) + (rng() < 0.45 ? 1 : 0),
      );
      const lane = FIELD_SIZE / (count + 1);
      const drafts: ObstacleDraft[] = [];
      for (let index = 0; index < count; index += 1) {
        const x = clamp(lane * (index + 1) + (rng() - 0.5) * lane * 0.6, 36, FIELD_SIZE - 36);
        drafts.push(
          makeDraft({
            kind: 'orb',
            pattern,
            x,
            y: -28 - index * (48 + rng() * 34),
            vx: (rng() * 2 - 1) * 38,
            vy: (190 + rng() * 62) * speed,
            radius: 8.5,
            life: 7,
          }),
        );
      }
      return drafts;
    }
    case 'seeker': {
      const count = stage >= 6 ? 2 : 1;
      const drafts: ObstacleDraft[] = [];
      for (let index = 0; index < count; index += 1) {
        const side = Math.floor(rng() * 3);
        let x = -28;
        let y = -28;
        if (side === 0) {
          x = 70 + rng() * (FIELD_SIZE - 140);
        } else if (side === 1) {
          y = 80 + rng() * (FIELD_SIZE - 160);
        } else {
          x = FIELD_SIZE + 28;
          y = 80 + rng() * (FIELD_SIZE - 160);
        }
        const angle = Math.atan2(context.playerY - y, context.playerX - x);
        const velocity = (152 + rng() * 34) * speed;
        drafts.push(
          makeDraft({
            kind: 'orb',
            pattern,
            x,
            y,
            vx: Math.cos(angle) * velocity,
            vy: Math.sin(angle) * velocity,
            radius: 10,
            homing: 2.6,
            life: 9,
          }),
        );
      }
      return drafts;
    }
    case 'sweep': {
      const horizontal = rng() < 0.5;
      const length = 300 + rng() * 200;
      const velocity = (470 + rng() * 90) * speed;
      if (horizontal) {
        const fromLeft = rng() < 0.5;
        return [
          makeDraft({
            kind: 'laser',
            pattern,
            x: fromLeft ? -20 : FIELD_SIZE + 20,
            y: 90 + rng() * (FIELD_SIZE - 180),
            vx: fromLeft ? velocity : -velocity,
            length,
            thickness: 18,
            angle: 0,
            telegraph: 0.85,
            life: 4.4,
          }),
        ];
      }
      const fromTop = rng() < 0.5;
      return [
        makeDraft({
          kind: 'laser',
          pattern,
          x: 90 + rng() * (FIELD_SIZE - 180),
          y: fromTop ? -20 : FIELD_SIZE + 20,
          vy: fromTop ? velocity : -velocity,
          length,
          thickness: 18,
          angle: Math.PI / 2,
          telegraph: 0.85,
          life: 4.4,
        }),
      ];
    }
    case 'rotor': {
      let x = FIELD_SIZE / 2;
      let y = FIELD_SIZE / 2;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        x = 120 + rng() * (FIELD_SIZE - 240);
        y = 120 + rng() * (FIELD_SIZE - 240);
        if (Math.hypot(x - context.playerX, y - context.playerY) >= 170) break;
      }
      return [
        makeDraft({
          kind: 'laser',
          pattern,
          x,
          y,
          length: 230 + rng() * 160,
          thickness: 16,
          angle: rng() * Math.PI,
          angularVelocity: (1.4 + rng() * 0.9) * (rng() < 0.5 ? -1 : 1),
          telegraph: 0.8,
          life: 6.2,
        }),
      ];
    }
    case 'ring': {
      let x = FIELD_SIZE / 2;
      let y = FIELD_SIZE / 2;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        x = 100 + rng() * (FIELD_SIZE - 200);
        y = 100 + rng() * (FIELD_SIZE - 200);
        if (Math.hypot(x - context.playerX, y - context.playerY) >= 150) break;
      }
      const gapAngle = Math.atan2(context.playerY - y, context.playerX - x) + (rng() - 0.5) * 0.7;
      return [
        makeDraft({
          kind: 'ring',
          pattern,
          x,
          y,
          radius: 24,
          thickness: 16,
          angle: gapAngle,
          angularVelocity: (rng() < 0.5 ? -1 : 1) * (0.2 + rng() * 0.2),
          growth: 235 + rng() * 42,
          gapHalf: 0.38,
          telegraph: 0.55,
          life: 2.9,
        }),
      ];
    }
  }
}

/** Shortest straight-line distance from a point to a segment. */
export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/** Smallest absolute difference between two angles, in [0, π]. */
export function angularDistance(a: number, b: number): number {
  const full = Math.PI * 2;
  const diff = Math.abs(a - b) % full;
  return diff > Math.PI ? full - diff : diff;
}

/** Circle-vs-obstacle contact in logical coordinates. Telegraphed hazards are harmless. */
export function obstacleContact(
  px: number,
  py: number,
  pr: number,
  obstacle: Obstacle,
): ObstacleContact {
  if (obstacle.telegraph > 0) return { hit: false, graze: false };

  if (obstacle.kind === 'ring') {
    const distance = Math.hypot(px - obstacle.x, py - obstacle.y);
    const radial = Math.abs(distance - obstacle.radius);
    const band = pr + obstacle.thickness / 2;
    if (radial > band + GRAZE_PAD) return { hit: false, graze: false };
    const angle = Math.atan2(py - obstacle.y, px - obstacle.x);
    if (angularDistance(angle, obstacle.angle) <= obstacle.gapHalf) {
      return { hit: false, graze: false };
    }
    return { hit: radial <= band, graze: true };
  }

  if (obstacle.kind === 'laser') {
    const half = obstacle.length / 2;
    const ax = obstacle.x - Math.cos(obstacle.angle) * half;
    const ay = obstacle.y - Math.sin(obstacle.angle) * half;
    const bx = obstacle.x + Math.cos(obstacle.angle) * half;
    const by = obstacle.y + Math.sin(obstacle.angle) * half;
    const distance = distanceToSegment(px, py, ax, ay, bx, by);
    const reach = pr + obstacle.thickness / 2;
    return { hit: distance <= reach, graze: distance <= reach + GRAZE_PAD };
  }

  const distance = Math.hypot(px - obstacle.x, py - obstacle.y);
  const reach = pr + obstacle.radius;
  return { hit: distance <= reach, graze: distance <= reach + GRAZE_PAD };
}

function createStats(): RunStats {
  return {
    grazes: 0,
    energyCollected: 0,
    shieldsCollected: 0,
    hitsTaken: 0,
    maxCombo: 0,
  };
}

function createState(): NeonState {
  return {
    status: 'idle',
    time: 0,
    stage: 1,
    score: 0,
    lives: START_LIVES,
    combo: 0,
    comboTimer: 0,
    energy: 0,
    shieldTimer: 0,
    invulnerable: 0,
    player: {
      x: PLAYER_START_X,
      y: PLAYER_START_Y,
      radius: PLAYER_RADIUS,
    },
    obstacles: [],
    pickups: [],
    spawnTimer: INITIAL_SPAWN_DELAY,
    pickupTimer: FIRST_PICKUP_DELAY,
    nextId: 1,
    stats: createStats(),
  };
}

export class NeonDodgeEngine {
  private readonly rng: () => number;
  state: NeonState;
  private moveX = 0;
  private moveY = 0;
  private pointerTarget: { x: number; y: number } | null = null;

  constructor(options: NeonEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState();
  }

  /** Returns to the idle screen. */
  reset(): void {
    this.state = createState();
    this.moveX = 0;
    this.moveY = 0;
    this.pointerTarget = null;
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
    this.moveX = 0;
    this.moveY = 0;
    this.pointerTarget = null;
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = 'playing';
    return true;
  }

  get status(): NeonStatus {
    return this.state.status;
  }

  get player(): PlayerState {
    return this.state.player;
  }

  /** Integer score for the HUD; internally the score accumulates fractionally. */
  get score(): number {
    return Math.floor(this.state.score);
  }

  get multiplier(): number {
    return comboMultiplier(this.state.combo);
  }

  /** Normalized keyboard direction; non-zero input disables pointer following. */
  setMoveInput(x: number, y: number): void {
    const nx = clamp(x, -1, 1);
    const ny = clamp(y, -1, 1);
    const length = Math.hypot(nx, ny);
    if (length > 1) {
      this.moveX = nx / length;
      this.moveY = ny / length;
    } else {
      this.moveX = nx;
      this.moveY = ny;
    }
    if (this.moveX !== 0 || this.moveY !== 0) this.pointerTarget = null;
  }

  /** Follows a pointer position (mouse / touch) instead of keyboard input. */
  setPointerTarget(x: number, y: number): void {
    this.pointerTarget = {
      x: clamp(x, PLAYER_MARGIN, FIELD_SIZE - PLAYER_MARGIN),
      y: clamp(y, PLAYER_MARGIN, FIELD_SIZE - PLAYER_MARGIN),
    };
    this.moveX = 0;
    this.moveY = 0;
  }

  /** Stops all movement input, e.g. when the window loses focus. */
  clearInput(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.pointerTarget = null;
  }

  /** Advances the run, returning the events that happened this frame. */
  update(delta: number): NeonEvent[] {
    const events: NeonEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const dt = clamp(delta, 0, MAX_FRAME_DT);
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

  private step(dt: number, events: NeonEvent[]): void {
    const state = this.state;

    state.time += dt;
    const stage = stageForTime(state.time);
    if (stage !== state.stage) {
      state.stage = stage;
      state.spawnTimer = Math.min(state.spawnTimer, 0.55);
      events.push({ type: 'stage-up', stage });
    }

    state.invulnerable = Math.max(0, state.invulnerable - dt);
    state.shieldTimer = Math.max(0, state.shieldTimer - dt);
    if (state.comboTimer > 0) {
      state.comboTimer = Math.max(0, state.comboTimer - dt);
      if (state.comboTimer === 0) state.combo = 0;
    }

    this.movePlayer(dt);
    state.score += SURVIVAL_POINTS_PER_SECOND * comboMultiplier(state.combo) * dt;

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      this.spawnObstacles();
      state.spawnTimer = spawnInterval(state.stage) * (0.82 + this.rng() * 0.4);
    }

    state.pickupTimer -= dt;
    if (state.pickupTimer <= 0) {
      this.spawnPickup();
      state.pickupTimer = PICKUP_INTERVAL * (0.85 + this.rng() * 0.4);
    }

    this.updateObstacles(dt);
    this.resolveCollisions(events);
    if (state.status !== 'playing') return;
    this.updatePickups(dt, events);
  }

  private movePlayer(dt: number): void {
    const player = this.state.player;
    if (this.pointerTarget) {
      const dx = this.pointerTarget.x - player.x;
      const dy = this.pointerTarget.y - player.y;
      const distance = Math.hypot(dx, dy);
      const step = POINTER_FOLLOW_SPEED * dt;
      if (distance <= step || distance < 0.5) {
        player.x = this.pointerTarget.x;
        player.y = this.pointerTarget.y;
      } else {
        player.x += (dx / distance) * step;
        player.y += (dy / distance) * step;
      }
    } else if (this.moveX !== 0 || this.moveY !== 0) {
      player.x += this.moveX * PLAYER_SPEED * dt;
      player.y += this.moveY * PLAYER_SPEED * dt;
    }
    player.x = clamp(player.x, PLAYER_MARGIN, FIELD_SIZE - PLAYER_MARGIN);
    player.y = clamp(player.y, PLAYER_MARGIN, FIELD_SIZE - PLAYER_MARGIN);
  }

  private spawnObstacles(): void {
    const state = this.state;
    if (state.obstacles.length >= MAX_OBSTACLES) return;
    const pattern = pickPattern(state.stage, this.rng);
    const drafts = generateObstacles(pattern, {
      stage: state.stage,
      rng: this.rng,
      playerX: state.player.x,
      playerY: state.player.y,
    });
    for (const draft of drafts) {
      if (state.obstacles.length >= MAX_OBSTACLES) break;
      state.obstacles.push({
        ...draft,
        id: this.nextId(),
        age: 0,
        grazed: false,
      });
    }
  }

  private spawnPickup(): void {
    const state = this.state;
    let x = FIELD_SIZE / 2;
    let y = FIELD_SIZE / 2;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      x = 90 + this.rng() * (FIELD_SIZE - 180);
      y = 100 + this.rng() * (FIELD_SIZE - 200);
      if (Math.hypot(x - state.player.x, y - state.player.y) >= 130) break;
    }
    const kind: PickupKind = this.rng() < 0.22 ? 'shield' : 'energy';
    state.pickups.push({
      id: this.nextId(),
      kind,
      x,
      y,
      radius: PICKUP_RADIUS,
      age: 0,
      life: PICKUP_LIFETIME,
    });
  }

  private nextId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  private updateObstacles(dt: number): void {
    const state = this.state;
    const player = state.player;
    for (const obstacle of state.obstacles) {
      obstacle.age += dt;
      obstacle.life -= dt;
      if (obstacle.telegraph > 0) obstacle.telegraph = Math.max(0, obstacle.telegraph - dt);

      if (obstacle.homing > 0) {
        obstacle.homing = Math.max(0, obstacle.homing - dt);
        const targetAngle = Math.atan2(player.y - obstacle.y, player.x - obstacle.x);
        const currentAngle = Math.atan2(obstacle.vy, obstacle.vx);
        let diff = targetAngle - currentAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const turn = clamp(diff, -HOMING_TURN_RATE * dt, HOMING_TURN_RATE * dt);
        const angle = currentAngle + turn;
        const speed = Math.hypot(obstacle.vx, obstacle.vy);
        obstacle.vx = Math.cos(angle) * speed;
        obstacle.vy = Math.sin(angle) * speed;
      }

      obstacle.x += obstacle.vx * dt;
      obstacle.y += obstacle.vy * dt;
      if (obstacle.angularVelocity !== 0) obstacle.angle += obstacle.angularVelocity * dt;
      if (obstacle.kind === 'ring') obstacle.radius += obstacle.growth * dt;
    }

    state.obstacles = state.obstacles.filter((obstacle) => {
      if (obstacle.life <= 0) return false;
      if (obstacle.kind === 'ring') {
        return obstacle.radius < FIELD_SIZE + 80;
      }
      return (
        obstacle.x > -220 &&
        obstacle.x < FIELD_SIZE + 220 &&
        obstacle.y > -220 &&
        obstacle.y < FIELD_SIZE + 220
      );
    });
  }

  private resolveCollisions(events: NeonEvent[]): void {
    const state = this.state;
    const player = state.player;
    if (state.invulnerable > 0) return;

    for (let index = state.obstacles.length - 1; index >= 0; index -= 1) {
      const obstacle = state.obstacles[index]!;
      const contact = obstacleContact(player.x, player.y, player.radius, obstacle);
      if (contact.hit) {
        if (state.shieldTimer > 0) {
          state.obstacles.splice(index, 1);
          state.score += SHIELD_ABSORB_POINTS;
          events.push({ type: 'shield-absorb', x: player.x, y: player.y });
          continue;
        }
        this.takeHit(events);
        return;
      }
      if (!contact.graze || obstacle.grazed) continue;
      obstacle.grazed = true;
      state.combo += 1;
      state.stats.maxCombo = Math.max(state.stats.maxCombo, state.combo);
      state.stats.grazes += 1;
      state.comboTimer = COMBO_WINDOW;
      const multiplier = comboMultiplier(state.combo);
      state.score += GRAZE_POINTS * multiplier;
      events.push({
        type: 'graze',
        x: player.x,
        y: player.y,
        combo: state.combo,
        multiplier,
      });
    }
  }

  private takeHit(events: NeonEvent[]): void {
    const state = this.state;
    state.lives = Math.max(0, state.lives - 1);
    state.stats.hitsTaken += 1;
    state.combo = 0;
    state.comboTimer = 0;
    state.invulnerable = HIT_INVULNERABLE_TIME;
    state.obstacles = [];
    state.spawnTimer = Math.max(state.spawnTimer, 1.2);
    const gameOver = state.lives <= 0;
    events.push({
      type: 'hit',
      x: state.player.x,
      y: state.player.y,
      lives: state.lives,
      gameOver,
    });
    if (gameOver) {
      state.status = 'finished';
      events.push({ type: 'game-over', summary: this.summary() });
    }
  }

  private updatePickups(dt: number, events: NeonEvent[]): void {
    const state = this.state;
    const player = state.player;
    for (const pickup of state.pickups) {
      pickup.age += dt;
      pickup.life -= dt;
    }

    for (let index = state.pickups.length - 1; index >= 0; index -= 1) {
      const pickup = state.pickups[index]!;
      if (Math.hypot(player.x - pickup.x, player.y - pickup.y) > player.radius + pickup.radius) {
        continue;
      }
      state.pickups.splice(index, 1);
      state.combo += 2;
      state.stats.maxCombo = Math.max(state.stats.maxCombo, state.combo);
      state.comboTimer = COMBO_WINDOW;

      if (pickup.kind === 'energy') {
        state.score += ENERGY_POINTS;
        state.energy = Math.min(ENERGY_MAX, state.energy + ENERGY_PER_PICKUP);
        state.stats.energyCollected += 1;
        events.push({
          type: 'pickup',
          kind: pickup.kind,
          x: pickup.x,
          y: pickup.y,
          points: ENERGY_POINTS,
          energy: ENERGY_PER_PICKUP,
        });
        if (state.energy >= ENERGY_MAX) {
          state.energy = 0;
          state.shieldTimer = Math.max(state.shieldTimer, SHIELD_TIME);
          events.push({ type: 'shield-start', reason: 'energy' });
        }
      } else {
        state.score += SHIELD_POINTS;
        state.shieldTimer = Math.max(state.shieldTimer, SHIELD_TIME);
        state.stats.shieldsCollected += 1;
        events.push({
          type: 'pickup',
          kind: pickup.kind,
          x: pickup.x,
          y: pickup.y,
          points: SHIELD_POINTS,
          energy: 0,
        });
        events.push({ type: 'shield-start', reason: 'pickup' });
      }
    }

    state.pickups = state.pickups.filter((pickup) => pickup.life > 0);
  }

  summary(): RunSummary {
    const state = this.state;
    return {
      score: Math.floor(state.score),
      time: state.time,
      stage: state.stage,
      grazes: state.stats.grazes,
      energyCollected: state.stats.energyCollected,
      shieldsCollected: state.stats.shieldsCollected,
      hitsTaken: state.stats.hitsTaken,
      maxCombo: state.stats.maxCombo,
    };
  }
}
