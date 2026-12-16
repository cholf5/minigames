/**
 * Pure rules for Tank Battle (坦克对战).
 *
 * The battlefield is a fixed logical square of 13×13 tiles (48 units per tile). The Canvas
 * renderer scales and centres it uniformly, so desktop, portrait phone and landscape phone
 * layouts never stretch the field. No DOM, timer or audio APIs are used here: the engine
 * advances by clamped delta time with fixed sub-steps, and every random decision goes
 * through an injectable RNG, so all rules stay unit-testable in Node.
 *
 * Rules:
 * - Defend the energy core at the bottom of the field. The player tank drives in four
 *   directions and fires along its barrel; the core has three hit points.
 * - Brick walls absorb one hit and crumble; steel walls never break. Enemy rounds damage
 *   the core, while the player's own rounds are simply absorbed by it.
 * - Eight waves of enemies (scouts, grunts and heavy tanks) spawn from the three top
 *   gates. Clearing every enemy advances the wave and repairs one core point.
 * - The player has three tanks. Losing one costs a life and respawns after a short delay
 *   with a protective shield. Losing the last tank or destroying the core ends the run.
 */

export type TankStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type GameOutcome = 'victory' | 'defeat';
export type Direction = 'up' | 'right' | 'down' | 'left';
export type TileKind = 'empty' | 'brick' | 'steel' | 'grass' | 'base';
export type EnemyKind = 'scout' | 'grunt' | 'heavy';
export type BulletSide = 'player' | 'enemy';

export interface Point {
  x: number;
  y: number;
}

export interface Cell {
  col: number;
  row: number;
}

export const FIELD_COLS = 13;
export const FIELD_ROWS = 13;
export const TILE_SIZE = 48;
export const FIELD_SIZE = FIELD_COLS * TILE_SIZE;
export const TANK_SIZE = 40;
export const TANK_HALF = TANK_SIZE / 2;
export const BULLET_RADIUS = 4;

export const PLAYER_SPEED = 168;
export const PLAYER_BULLET_SPEED = 470;
export const PLAYER_FIRE_INTERVAL = 0.34;
export const PLAYER_MAX_BULLETS = 2;

export const START_LIVES = 3;
export const BASE_MAX_HP = 3;
export const BASE_REPAIR_PER_WAVE = 1;
export const PLAYER_START_SHIELD = 1.6;
export const RESPAWN_SHIELD = 2.2;
export const PLAYER_RESPAWN_DELAY = 1.1;
export const ENEMY_SPAWN_SHIELD = 1;
export const ENEMY_MAX_BULLETS = 1;

export const WAVE_COUNT = 8;
export const WAVE_CLEAR_BONUS_PER_WAVE = 120;
export const ENEMY_SPAWN_INTERVAL = 1.15;
export const FIRST_WAVE_DELAY = 0.9;
export const WAVE_START_DELAY = 1.2;
export const ENEMY_SHOT_TOLERANCE = 30;
export const BASE_BREACH_MARGIN = 1.5;
/** How far a turning tank may shift to line up with a corridor centre. */
export const LANE_SNAP = TILE_SIZE * 0.22;

/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Movement / bullet sub-step; keeps fast rounds from tunnelling through 48-unit walls. */
export const MAX_SUBSTEP = 1 / 120;

export const PLAYER_START_X = TILE_SIZE * 4.5;
export const PLAYER_START_Y = TILE_SIZE * 12.5;

export const DIRECTIONS: readonly Direction[] = ['up', 'right', 'down', 'left'];

const DIRECTION_VECTORS: Readonly<Record<Direction, Point>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** The 2×2-tile energy core at the bottom centre of the field. */
export const BASE_CELLS: readonly Cell[] = [
  { col: 6, row: 11 },
  { col: 7, row: 11 },
  { col: 6, row: 12 },
  { col: 7, row: 12 },
];

export const BASE_RECT = {
  x: 6 * TILE_SIZE,
  y: 11 * TILE_SIZE,
  w: TILE_SIZE * 2,
  h: TILE_SIZE * 2,
} as const;

export const BASE_CENTER: Point = {
  x: BASE_RECT.x + BASE_RECT.w / 2,
  y: BASE_RECT.y + BASE_RECT.h / 2,
};

/** One brick ring around the core; rebuilt at the start of every wave. */
export const BASE_BRICK_CELLS: readonly Cell[] = [
  { col: 5, row: 9 },
  { col: 6, row: 9 },
  { col: 7, row: 9 },
  { col: 8, row: 9 },
  { col: 5, row: 10 },
  { col: 6, row: 10 },
  { col: 7, row: 10 },
  { col: 8, row: 10 },
  { col: 5, row: 11 },
  { col: 8, row: 11 },
  { col: 5, row: 12 },
  { col: 8, row: 12 },
];

/** Fixed steel cover, mirrored across the field. */
export const STEEL_CELLS: readonly Cell[] = [
  { col: 2, row: 3 },
  { col: 3, row: 3 },
  { col: 9, row: 3 },
  { col: 10, row: 3 },
  { col: 2, row: 6 },
  { col: 10, row: 6 },
  { col: 5, row: 6 },
  { col: 7, row: 6 },
  { col: 2, row: 9 },
  { col: 10, row: 9 },
];

/** Enemy gates along the top edge: left, centre and right. */
export const SPAWN_POINTS: readonly Point[] = [
  { x: TILE_SIZE * 0.5, y: TILE_SIZE * 0.5 },
  { x: TILE_SIZE * 6.5, y: TILE_SIZE * 0.5 },
  { x: TILE_SIZE * 12.5, y: TILE_SIZE * 0.5 },
];

export interface EnemyStats {
  /** Hits required to destroy the tank. */
  hp: number;
  /** Base movement speed in logical units per second, before wave scaling. */
  speed: number;
  /** Score awarded when the tank is destroyed. */
  points: number;
  /** Base seconds between shots, before wave scaling. */
  fireInterval: number;
  /** Enemy round speed in logical units per second. */
  bulletSpeed: number;
}

export const ENEMY_STATS: Readonly<Record<EnemyKind, EnemyStats>> = {
  scout: { hp: 1, speed: 150, points: 150, fireInterval: 1.9, bulletSpeed: 320 },
  grunt: { hp: 1, speed: 104, points: 100, fireInterval: 1.6, bulletSpeed: 330 },
  heavy: { hp: 2, speed: 74, points: 250, fireInterval: 1.35, bulletSpeed: 355 },
};

export interface EnemyBrain {
  /** Seconds until the next heading decision. */
  decisionTimer: number;
  /** Heading that just failed, so the next decision avoids repeating it. */
  blockedDir: Direction | null;
}

export interface TankBase {
  id: number;
  x: number;
  y: number;
  dir: Direction;
  speed: number;
  hp: number;
  maxHp: number;
  fireCooldown: number;
  /** Seconds of remaining spawn / respawn invulnerability. */
  shield: number;
  points: number;
}

export interface PlayerTank extends TankBase {
  side: 'player';
  kind: 'player';
  brain: null;
}

export interface EnemyTank extends TankBase {
  side: 'enemy';
  kind: EnemyKind;
  brain: EnemyBrain;
}

export type Tank = PlayerTank | EnemyTank;

export interface Bullet {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  side: BulletSide;
  /** Tank that fired the round; used to cap each tank's live rounds. */
  ownerId: number;
}

export interface TankBattleState {
  status: TankStatus;
  outcome: GameOutcome | null;
  /** Total play time in seconds. */
  time: number;
  score: number;
  /** 1-based wave. */
  wave: number;
  lives: number;
  baseHp: number;
  field: TileKind[][];
  player: PlayerTank | null;
  /** Seconds until the player respawns; 0 when alive. */
  respawnTimer: number;
  enemies: EnemyTank[];
  bullets: Bullet[];
  enemiesLeftToSpawn: number;
  spawnTimer: number;
  nextId: number;
  kills: number;
  hitsTaken: number;
}

export interface RunSummary {
  score: number;
  wave: number;
  kills: number;
  lives: number;
  outcome: GameOutcome | null;
}

export type TankEvent =
  | { type: 'wave-start'; wave: number; enemyCount: number }
  | { type: 'wave-clear'; wave: number; bonus: number; baseHp: number }
  | { type: 'enemy-spawn'; kind: EnemyKind; x: number; y: number }
  | { type: 'enemy-hit'; kind: EnemyKind; x: number; y: number; hp: number }
  | { type: 'enemy-destroyed'; kind: EnemyKind; x: number; y: number; points: number }
  | { type: 'player-hit'; x: number; y: number; lives: number }
  | { type: 'player-respawn'; x: number; y: number }
  | { type: 'brick-destroyed'; col: number; row: number; x: number; y: number }
  | { type: 'steel-hit'; x: number; y: number }
  | { type: 'base-hit'; x: number; y: number; hp: number }
  | { type: 'base-breach'; x: number; y: number; hp: number }
  | { type: 'shield-block'; x: number; y: number }
  | { type: 'clash'; x: number; y: number }
  | { type: 'shot'; side: BulletSide }
  | { type: 'game-over'; outcome: GameOutcome; summary: RunSummary };

export interface TankBattleEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rolled(rng: () => number): number {
  return clamp(rng(), 0, 0.999999);
}

function positiveWave(wave: number): number {
  if (!Number.isFinite(wave)) return 1;
  return Math.max(1, Math.floor(wave));
}

/** Total enemies per wave; rises slowly and caps at ten. */
export function waveEnemyCount(wave: number): number {
  return Math.min(10, 4 + Math.floor((positiveWave(wave) - 1) / 2));
}

/** How many enemies may be alive at once; rises from two to four. */
export function maxConcurrentEnemies(wave: number): number {
  return Math.min(4, 2 + Math.floor((positiveWave(wave) - 1) / 3));
}

/** Enemy movement speed multiplier for a wave; +6% per wave up to 1.45×. */
export function waveSpeedMultiplier(wave: number): number {
  return Math.min(1.45, 1 + (positiveWave(wave) - 1) * 0.06);
}

/** Seconds between enemy shots for a kind and wave; tightens by up to 35%. */
export function enemyFireInterval(kind: EnemyKind, wave: number): number {
  const scale = Math.max(0.65, 1 - (positiveWave(wave) - 1) * 0.045);
  return ENEMY_STATS[kind].fireInterval * scale;
}

/** Score bonus for clearing a wave. */
export function waveBonus(wave: number): number {
  return WAVE_CLEAR_BONUS_PER_WAVE * positiveWave(wave);
}

/** Weighted enemy kind for the wave. Heavies appear from wave 3 onward. */
export function enemyKindForWave(wave: number, rng: () => number): EnemyKind {
  const current = positiveWave(wave);
  const roll = rolled(rng);
  if (current <= 1) return 'grunt';
  if (current === 2) return roll < 0.3 ? 'scout' : 'grunt';
  const heavyChance = Math.min(0.35, 0.08 + (current - 2) * 0.045);
  if (roll < heavyChance) return 'heavy';
  if (roll < heavyChance + 0.3) return 'scout';
  return 'grunt';
}

/** Enemies in a wave as concrete kinds; handy for UI counts and tests. */
export function waveRoster(wave: number, rng: () => number): EnemyKind[] {
  const roster: EnemyKind[] = [];
  const count = waveEnemyCount(wave);
  for (let index = 0; index < count; index += 1) {
    roster.push(enemyKindForWave(wave, rng));
  }
  return roster;
}

export function directionVector(direction: Direction): Point {
  return DIRECTION_VECTORS[direction];
}

export function isSolidTile(kind: TileKind): boolean {
  return kind === 'brick' || kind === 'steel' || kind === 'base';
}

export function createEmptyField(): TileKind[][] {
  return Array.from({ length: FIELD_ROWS }, (): TileKind[] =>
    Array.from({ length: FIELD_COLS }, (): TileKind => 'empty'),
  );
}

function shuffle<T>(items: T[], rng: () => number): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const target = Math.floor(rolled(rng) * (index + 1));
    const temp = items[index]!;
    items[index] = items[target]!;
    items[target] = temp;
  }
}

/**
 * Builds a wave battlefield: the armoured core ring and steel cover are fixed, while
 * destructible brick clusters and grass patches are shuffled inside the playable area.
 * Spawn gates, the core perimeter and the bottom row stay clear.
 */
export function createField(wave: number, rng: () => number): TileKind[][] {
  const field = createEmptyField();
  for (const cell of BASE_CELLS) field[cell.row][cell.col] = 'base';
  for (const cell of BASE_BRICK_CELLS) field[cell.row][cell.col] = 'brick';
  for (const cell of STEEL_CELLS) field[cell.row][cell.col] = 'steel';

  const candidates: Cell[] = [];
  for (let row = 2; row <= 9; row += 1) {
    for (let col = 1; col <= 11; col += 1) {
      if (field[row][col] === 'empty') candidates.push({ col, row });
    }
  }
  shuffle(candidates, rng);

  const brickCount = Math.min(30, 14 + positiveWave(wave) * 2, candidates.length);
  for (let index = 0; index < brickCount; index += 1) {
    const cell = candidates[index]!;
    field[cell.row][cell.col] = 'brick';
  }

  const grassCandidates: Cell[] = [];
  for (let index = brickCount; index < candidates.length; index += 1) {
    const cell = candidates[index]!;
    if (field[cell.row][cell.col] === 'empty') grassCandidates.push(cell);
  }
  shuffle(grassCandidates, rng);
  const grassCount = Math.min(grassCandidates.length, 4 + (positiveWave(wave) % 3));
  for (let index = 0; index < grassCount; index += 1) {
    const cell = grassCandidates[index]!;
    field[cell.row][cell.col] = 'grass';
  }

  return field;
}

export function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export function circleTouchesRect(
  cx: number,
  cy: number,
  radius: number,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  const nearestX = clamp(cx, x, x + width);
  const nearestY = clamp(cy, y, y + height);
  return Math.hypot(cx - nearestX, cy - nearestY) <= radius;
}

export interface SolidTileHit {
  col: number;
  row: number;
  kind: TileKind;
}

/** Nearest solid tile overlapping the rectangle, or null. Grass and empty tiles pass. */
export function solidTileInRect(
  field: readonly TileKind[][],
  x: number,
  y: number,
  width: number,
  height: number,
): SolidTileHit | null {
  if (x + width <= 0 || y + height <= 0 || x >= FIELD_SIZE || y >= FIELD_SIZE) return null;
  const colStart = clamp(Math.floor(x / TILE_SIZE), 0, FIELD_COLS - 1);
  const colEnd = clamp(Math.floor((x + width - 1e-6) / TILE_SIZE), 0, FIELD_COLS - 1);
  const rowStart = clamp(Math.floor(y / TILE_SIZE), 0, FIELD_ROWS - 1);
  const rowEnd = clamp(Math.floor((y + height - 1e-6) / TILE_SIZE), 0, FIELD_ROWS - 1);
  const centreX = x + width / 2;
  const centreY = y + height / 2;
  let best: SolidTileHit | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let row = rowStart; row <= rowEnd; row += 1) {
    for (let col = colStart; col <= colEnd; col += 1) {
      const kind = field[row]![col]!;
      if (!isSolidTile(kind)) continue;
      const tileX = (col + 0.5) * TILE_SIZE;
      const tileY = (row + 0.5) * TILE_SIZE;
      const distance = Math.hypot(tileX - centreX, tileY - centreY);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { col, row, kind };
      }
    }
  }
  return best;
}

/** True when a tank of TANK_SIZE centred at (x, y) stays inside the field and clear of walls. */
export function tankHitsSolid(field: readonly TileKind[][], x: number, y: number): boolean {
  return solidTileInRect(field, x - TANK_HALF, y - TANK_HALF, TANK_SIZE, TANK_SIZE) !== null;
}

/** True when a tank can occupy (x, y) without leaving the field or touching walls / tanks. */
export function tankFitsAt(
  field: readonly TileKind[][],
  x: number,
  y: number,
  tanks: readonly Tank[],
  ignoreId: number | null,
): boolean {
  if (
    x - TANK_HALF < 0 ||
    y - TANK_HALF < 0 ||
    x + TANK_HALF > FIELD_SIZE ||
    y + TANK_HALF > FIELD_SIZE
  ) {
    return false;
  }
  if (tankHitsSolid(field, x, y)) return false;
  for (const tank of tanks) {
    if (tank.id === ignoreId) continue;
    if (Math.abs(tank.x - x) < TANK_SIZE - 0.001 && Math.abs(tank.y - y) < TANK_SIZE - 0.001) {
      return false;
    }
  }
  return true;
}

export function createPlayerTank(id: number, x: number, y: number): PlayerTank {
  return {
    id,
    side: 'player',
    kind: 'player',
    x,
    y,
    dir: 'up',
    speed: PLAYER_SPEED,
    hp: 1,
    maxHp: 1,
    fireCooldown: 0,
    shield: 0,
    points: 0,
    brain: null,
  };
}

export function createEnemyTank(
  id: number,
  kind: EnemyKind,
  x: number,
  y: number,
  speedMultiplier = 1,
): EnemyTank {
  const stats = ENEMY_STATS[kind];
  return {
    id,
    side: 'enemy',
    kind,
    x,
    y,
    dir: 'down',
    speed: stats.speed * speedMultiplier,
    hp: stats.hp,
    maxHp: stats.hp,
    fireCooldown: 0.7,
    shield: ENEMY_SPAWN_SHIELD,
    points: stats.points,
    brain: { decisionTimer: 0.25, blockedDir: null },
  };
}

function createState(rng: () => number): TankBattleState {
  const state: TankBattleState = {
    status: 'idle',
    outcome: null,
    time: 0,
    score: 0,
    wave: 1,
    lives: START_LIVES,
    baseHp: BASE_MAX_HP,
    field: createField(1, rng),
    player: createPlayerTank(1, PLAYER_START_X, PLAYER_START_Y),
    respawnTimer: 0,
    enemies: [],
    bullets: [],
    enemiesLeftToSpawn: waveEnemyCount(1),
    spawnTimer: FIRST_WAVE_DELAY,
    nextId: 2,
    kills: 0,
    hitsTaken: 0,
  };
  return state;
}

export class TankBattleEngine {
  private readonly rng: () => number;
  state: TankBattleState;
  private moveDir: Direction | null = null;
  private firing = false;

  constructor(options: TankBattleEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createState(this.rng);
  }

  /** Returns to the idle screen with a fresh field. */
  reset(): void {
    this.state = createState(this.rng);
    this.moveDir = null;
    this.firing = false;
  }

  /** Begins a run from idle or finished. Returns false while a run is live. */
  start(): boolean {
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.reset();
    this.state.status = 'playing';
    if (this.state.player) this.state.player.shield = PLAYER_START_SHIELD;
    return true;
  }

  /** Resets and immediately starts a fresh run (restart button / R). */
  restart(): boolean {
    this.reset();
    this.state.status = 'playing';
    if (this.state.player) this.state.player.shield = PLAYER_START_SHIELD;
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

  get status(): TankStatus {
    return this.state.status;
  }

  get score(): number {
    return Math.floor(this.state.score);
  }

  setMoveDirection(direction: Direction | null): void {
    this.moveDir = direction;
  }

  setFiring(held: boolean): void {
    this.firing = held;
  }

  /** Stops all movement and firing input, e.g. when the window loses focus. */
  clearInput(): void {
    this.moveDir = null;
    this.firing = false;
  }

  summary(): RunSummary {
    return {
      score: this.score,
      wave: this.state.wave,
      kills: this.state.kills,
      lives: this.state.lives,
      outcome: this.state.outcome,
    };
  }

  /** Advances the run, returning the events that happened this frame. */
  update(delta: number): TankEvent[] {
    const events: TankEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const total = clamp(delta, 0, MAX_FRAME_DT);
    if (total <= 0) return events;
    let remaining = total;
    while (remaining > 1e-9 && this.state.status === 'playing') {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
    }
    return events;
  }

  private step(dt: number, events: TankEvent[]): void {
    const state = this.state;
    state.time += dt;

    if (state.player) {
      state.player.shield = Math.max(0, state.player.shield - dt);
      state.player.fireCooldown = Math.max(0, state.player.fireCooldown - dt);
    }
    for (const enemy of state.enemies) {
      enemy.shield = Math.max(0, enemy.shield - dt);
      enemy.fireCooldown = Math.max(0, enemy.fireCooldown - dt);
    }

    if (!state.player) {
      state.respawnTimer -= dt;
      if (state.respawnTimer <= 0) this.tryRespawnPlayer(events);
    }

    this.updatePlayer(dt, events);
    this.updateEnemies(dt, events);
    this.updateSpawning(dt, events);
    this.updateBullets(dt, events);
    this.checkBaseBreach(events);
    if (state.status === 'playing') this.checkWaveClear(events);
  }

  private allTanks(): Tank[] {
    const state = this.state;
    return state.player ? [state.player, ...state.enemies] : [...state.enemies];
  }

  private tryRespawnPlayer(events: TankEvent[]): void {
    const state = this.state;
    const tanks = this.allTanks();
    if (tankFitsAt(state.field, PLAYER_START_X, PLAYER_START_Y, tanks, null)) {
      const player = createPlayerTank(this.nextId(), PLAYER_START_X, PLAYER_START_Y);
      player.shield = RESPAWN_SHIELD;
      state.player = player;
      state.respawnTimer = 0;
      events.push({ type: 'player-respawn', x: player.x, y: player.y });
    } else {
      state.respawnTimer = 0.2;
    }
  }

  private nextId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  private updatePlayer(dt: number, events: TankEvent[]): void {
    const player = this.state.player;
    if (!player) return;

    if (this.moveDir) {
      this.turnTank(player, this.moveDir);
      const vector = directionVector(this.moveDir);
      const nx = player.x + vector.x * player.speed * dt;
      const ny = player.y + vector.y * player.speed * dt;
      if (tankFitsAt(this.state.field, nx, ny, this.allTanks(), player.id)) {
        player.x = nx;
        player.y = ny;
      }
    }

    if (!this.firing || player.fireCooldown > 0) return;
    if (this.bulletCount(player.id) >= PLAYER_MAX_BULLETS) return;
    this.spawnBullet(player, 'player', PLAYER_BULLET_SPEED, events);
    player.fireCooldown = PLAYER_FIRE_INTERVAL;
  }

  /**
   * Turns a tank and, when it is already close to a corridor centre, nudges it into line
   * so the 40-unit hull can slip through 48-unit gaps without pixel-perfect steering.
   */
  private turnTank(tank: Tank, direction: Direction): void {
    const previous = tank.dir;
    tank.dir = direction;
    if (previous === direction) return;
    const horizontal = direction === 'left' || direction === 'right';
    const current = horizontal ? tank.y : tank.x;
    const centre = (Math.floor(current / TILE_SIZE) + 0.5) * TILE_SIZE;
    if (Math.abs(centre - current) > LANE_SNAP) return;
    const fits = horizontal
      ? tankFitsAt(this.state.field, tank.x, centre, this.allTanks(), tank.id)
      : tankFitsAt(this.state.field, centre, tank.y, this.allTanks(), tank.id);
    if (!fits) return;
    if (horizontal) tank.y = centre;
    else tank.x = centre;
  }

  private updateEnemies(dt: number, events: TankEvent[]): void {
    const state = this.state;
    for (const enemy of state.enemies) {
      const brain = enemy.brain;
      brain.decisionTimer -= dt;
      if (brain.decisionTimer <= 0) this.chooseEnemyDirection(enemy);

      const vector = directionVector(enemy.dir);
      const nx = enemy.x + vector.x * enemy.speed * dt;
      const ny = enemy.y + vector.y * enemy.speed * dt;
      if (tankFitsAt(state.field, nx, ny, this.allTanks(), enemy.id)) {
        enemy.x = nx;
        enemy.y = ny;
        brain.blockedDir = null;
      } else {
        brain.blockedDir = enemy.dir;
        brain.decisionTimer = 0;
      }

      if (enemy.shield > 0 || enemy.fireCooldown > 0) continue;
      this.enemyTryFire(enemy, events);
    }
  }

  private chooseEnemyDirection(enemy: EnemyTank): void {
    const brain = enemy.brain;
    const blocked = brain.blockedDir;
    const options = DIRECTIONS.filter((direction) => direction !== blocked);
    let chosen: Direction;
    if (this.rng() < 0.55) {
      chosen = this.directionToward(enemy);
    } else {
      chosen = options[Math.floor(rolled(this.rng) * options.length)] ?? enemy.dir;
    }
    if (blocked && chosen === blocked) {
      chosen = options[Math.floor(rolled(this.rng) * options.length)] ?? chosen;
    }
    this.turnTank(enemy, chosen);
    brain.blockedDir = null;
    const base = enemy.kind === 'scout' ? 0.4 : enemy.kind === 'grunt' ? 0.7 : 0.9;
    brain.decisionTimer = base * (0.7 + this.rng() * 0.8);
  }

  private directionToward(enemy: EnemyTank): Direction {
    const player = this.state.player;
    const target = player && this.rng() < 0.45 ? player : BASE_CENTER;
    const dx = target.x - enemy.x;
    const dy = target.y - enemy.y;
    if (Math.abs(dx) > Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
    return dy >= 0 ? 'down' : 'up';
  }

  private enemyAligned(enemy: EnemyTank): boolean {
    const targets: Point[] = [BASE_CENTER];
    if (this.state.player) targets.push({ x: this.state.player.x, y: this.state.player.y });
    for (const target of targets) {
      if (
        enemy.dir === 'up' &&
        target.y < enemy.y &&
        Math.abs(target.x - enemy.x) <= ENEMY_SHOT_TOLERANCE
      ) {
        return true;
      }
      if (
        enemy.dir === 'down' &&
        target.y > enemy.y &&
        Math.abs(target.x - enemy.x) <= ENEMY_SHOT_TOLERANCE
      ) {
        return true;
      }
      if (
        enemy.dir === 'left' &&
        target.x < enemy.x &&
        Math.abs(target.y - enemy.y) <= ENEMY_SHOT_TOLERANCE
      ) {
        return true;
      }
      if (
        enemy.dir === 'right' &&
        target.x > enemy.x &&
        Math.abs(target.y - enemy.y) <= ENEMY_SHOT_TOLERANCE
      ) {
        return true;
      }
    }
    return false;
  }

  private enemyTryFire(enemy: EnemyTank, events: TankEvent[]): void {
    if (this.bulletCount(enemy.id) >= ENEMY_MAX_BULLETS) {
      enemy.fireCooldown = 0.3;
      return;
    }
    const aligned = this.enemyAligned(enemy);
    if (!aligned && this.rng() > 0.38) {
      enemy.fireCooldown = 0.3;
      return;
    }
    this.spawnBullet(enemy, 'enemy', ENEMY_STATS[enemy.kind].bulletSpeed, events);
    enemy.fireCooldown = enemyFireInterval(enemy.kind, this.state.wave) * (0.85 + this.rng() * 0.3);
  }

  private spawnBullet(tank: Tank, side: BulletSide, speed: number, events: TankEvent[]): void {
    const vector = directionVector(tank.dir);
    this.state.bullets.push({
      id: this.nextId(),
      x: tank.x,
      y: tank.y,
      vx: vector.x * speed,
      vy: vector.y * speed,
      radius: BULLET_RADIUS,
      side,
      ownerId: tank.id,
    });
    events.push({ type: 'shot', side });
  }

  private bulletCount(ownerId: number): number {
    let count = 0;
    for (const bullet of this.state.bullets) {
      if (bullet.ownerId === ownerId) count += 1;
    }
    return count;
  }

  private updateSpawning(dt: number, events: TankEvent[]): void {
    const state = this.state;
    if (state.enemiesLeftToSpawn <= 0) return;
    if (state.enemies.length >= maxConcurrentEnemies(state.wave)) {
      state.spawnTimer = Math.min(state.spawnTimer, 0.25);
      return;
    }
    state.spawnTimer -= dt;
    if (state.spawnTimer > 0) return;

    const tanks = this.allTanks();
    const offset = Math.floor(rolled(this.rng) * SPAWN_POINTS.length);
    for (let attempt = 0; attempt < SPAWN_POINTS.length; attempt += 1) {
      const point = SPAWN_POINTS[(offset + attempt) % SPAWN_POINTS.length]!;
      if (!tankFitsAt(state.field, point.x, point.y, tanks, null)) continue;
      const kind = enemyKindForWave(state.wave, this.rng);
      const enemy = createEnemyTank(
        this.nextId(),
        kind,
        point.x,
        point.y,
        waveSpeedMultiplier(state.wave),
      );
      enemy.fireCooldown = 0.8 + this.rng() * 0.8;
      state.enemies.push(enemy);
      state.enemiesLeftToSpawn -= 1;
      state.spawnTimer = ENEMY_SPAWN_INTERVAL;
      events.push({ type: 'enemy-spawn', kind, x: enemy.x, y: enemy.y });
      return;
    }
    state.spawnTimer = 0.3;
  }

  private updateBullets(dt: number, events: TankEvent[]): void {
    const state = this.state;
    for (const bullet of state.bullets) {
      bullet.x += bullet.vx * dt;
      bullet.y += bullet.vy * dt;
    }

    const removed = new Set<number>();
    for (let index = 0; index < state.bullets.length; index += 1) {
      const first = state.bullets[index]!;
      if (removed.has(first.id)) continue;
      for (let other = index + 1; other < state.bullets.length; other += 1) {
        const second = state.bullets[other]!;
        if (removed.has(second.id) || first.side === second.side) continue;
        if (Math.hypot(first.x - second.x, first.y - second.y) <= first.radius + second.radius) {
          removed.add(first.id);
          removed.add(second.id);
          events.push({
            type: 'clash',
            x: (first.x + second.x) / 2,
            y: (first.y + second.y) / 2,
          });
          break;
        }
      }
    }

    for (const bullet of state.bullets) {
      if (removed.has(bullet.id)) continue;
      if (
        bullet.x < -bullet.radius ||
        bullet.y < -bullet.radius ||
        bullet.x > FIELD_SIZE + bullet.radius ||
        bullet.y > FIELD_SIZE + bullet.radius
      ) {
        removed.add(bullet.id);
        continue;
      }

      const tile = solidTileInRect(
        state.field,
        bullet.x - bullet.radius,
        bullet.y - bullet.radius,
        bullet.radius * 2,
        bullet.radius * 2,
      );
      if (tile) {
        removed.add(bullet.id);
        if (tile.kind === 'brick') {
          state.field[tile.row]![tile.col] = 'empty';
          events.push({
            type: 'brick-destroyed',
            col: tile.col,
            row: tile.row,
            x: (tile.col + 0.5) * TILE_SIZE,
            y: (tile.row + 0.5) * TILE_SIZE,
          });
        } else if (tile.kind === 'steel') {
          events.push({ type: 'steel-hit', x: bullet.x, y: bullet.y });
        } else if (tile.kind === 'base' && bullet.side === 'enemy') {
          state.baseHp = Math.max(0, state.baseHp - 1);
          events.push({ type: 'base-hit', x: bullet.x, y: bullet.y, hp: state.baseHp });
          if (state.baseHp <= 0) this.finish('defeat', events);
        }
        if (state.status !== 'playing') break;
        continue;
      }

      if (bullet.side === 'player') {
        let hitEnemy: EnemyTank | null = null;
        for (const enemy of state.enemies) {
          if (
            circleTouchesRect(
              bullet.x,
              bullet.y,
              bullet.radius,
              enemy.x - TANK_HALF,
              enemy.y - TANK_HALF,
              TANK_SIZE,
              TANK_SIZE,
            )
          ) {
            hitEnemy = enemy;
            break;
          }
        }
        if (hitEnemy) {
          removed.add(bullet.id);
          if (hitEnemy.shield > 0) {
            events.push({ type: 'shield-block', x: bullet.x, y: bullet.y });
          } else {
            this.damageEnemy(hitEnemy, events);
          }
        }
      } else {
        const player = state.player;
        if (
          player &&
          circleTouchesRect(
            bullet.x,
            bullet.y,
            bullet.radius,
            player.x - TANK_HALF,
            player.y - TANK_HALF,
            TANK_SIZE,
            TANK_SIZE,
          )
        ) {
          removed.add(bullet.id);
          if (player.shield > 0) {
            events.push({ type: 'shield-block', x: bullet.x, y: bullet.y });
          } else {
            this.destroyPlayer(events);
          }
        }
      }
      if (state.status !== 'playing') break;
    }

    if (removed.size > 0) {
      state.bullets = state.bullets.filter((bullet) => !removed.has(bullet.id));
    }
  }

  private damageEnemy(enemy: EnemyTank, events: TankEvent[]): void {
    enemy.hp -= 1;
    if (enemy.hp > 0) {
      events.push({ type: 'enemy-hit', kind: enemy.kind, x: enemy.x, y: enemy.y, hp: enemy.hp });
      return;
    }
    const state = this.state;
    state.enemies = state.enemies.filter((other) => other.id !== enemy.id);
    state.kills += 1;
    state.score += enemy.points;
    events.push({
      type: 'enemy-destroyed',
      kind: enemy.kind,
      x: enemy.x,
      y: enemy.y,
      points: enemy.points,
    });
  }

  private destroyPlayer(events: TankEvent[]): void {
    const state = this.state;
    const player = state.player;
    if (!player) return;
    state.player = null;
    state.lives = Math.max(0, state.lives - 1);
    state.hitsTaken += 1;
    events.push({ type: 'player-hit', x: player.x, y: player.y, lives: state.lives });
    if (state.lives <= 0) {
      this.finish('defeat', events);
      return;
    }
    state.respawnTimer = PLAYER_RESPAWN_DELAY;
  }

  private checkBaseBreach(events: TankEvent[]): void {
    const state = this.state;
    for (let index = state.enemies.length - 1; index >= 0; index -= 1) {
      const enemy = state.enemies[index]!;
      if (
        !rectsOverlap(
          enemy.x - TANK_HALF,
          enemy.y - TANK_HALF,
          TANK_SIZE,
          TANK_SIZE,
          BASE_RECT.x - BASE_BREACH_MARGIN,
          BASE_RECT.y - BASE_BREACH_MARGIN,
          BASE_RECT.w + BASE_BREACH_MARGIN * 2,
          BASE_RECT.h + BASE_BREACH_MARGIN * 2,
        )
      ) {
        continue;
      }
      state.enemies.splice(index, 1);
      state.baseHp = Math.max(0, state.baseHp - 1);
      events.push({ type: 'base-breach', x: enemy.x, y: enemy.y, hp: state.baseHp });
      if (state.baseHp <= 0) {
        this.finish('defeat', events);
        return;
      }
    }
  }

  private checkWaveClear(events: TankEvent[]): void {
    const state = this.state;
    if (state.enemiesLeftToSpawn > 0 || state.enemies.length > 0) return;
    if (state.wave >= WAVE_COUNT) {
      this.finish('victory', events);
      return;
    }

    const clearedWave = state.wave;
    const bonus = waveBonus(clearedWave);
    state.score += bonus;
    state.wave += 1;
    state.baseHp = Math.min(BASE_MAX_HP, state.baseHp + BASE_REPAIR_PER_WAVE);
    state.field = createField(state.wave, this.rng);
    state.bullets = [];
    state.enemiesLeftToSpawn = waveEnemyCount(state.wave);
    state.spawnTimer = WAVE_START_DELAY;

    if (state.player) {
      state.player.x = PLAYER_START_X;
      state.player.y = PLAYER_START_Y;
      state.player.dir = 'up';
      state.player.fireCooldown = 0;
      state.player.shield = Math.max(state.player.shield, 1.2);
    } else {
      state.respawnTimer = Math.min(state.respawnTimer, 0.8);
    }

    events.push({
      type: 'wave-clear',
      wave: clearedWave,
      bonus,
      baseHp: state.baseHp,
    });
    events.push({
      type: 'wave-start',
      wave: state.wave,
      enemyCount: state.enemiesLeftToSpawn,
    });
  }

  private finish(outcome: GameOutcome, events: TankEvent[]): void {
    const state = this.state;
    if (state.status === 'finished') return;
    state.status = 'finished';
    state.outcome = outcome;
    this.clearInput();
    events.push({ type: 'game-over', outcome, summary: this.summary() });
  }
}
