/**
 * Pure rules for Tower Defense (晶核守卫).
 *
 * A fixed 12×12 logical grid with an original serpentine enemy path and a curated set of
 * build slots. Enemies walk the polyline toward the crystal core; towers acquire the enemy
 * furthest along the path, fire homing projectiles and apply splash or slow effects.
 * No DOM, Phaser or platform APIs are used here, so all rules stay unit-testable.
 */

export const GRID_COLS = 12;
export const GRID_ROWS = 12;
export const CELL_SIZE = 56;
export const BOARD_WIDTH = GRID_COLS * CELL_SIZE;
export const BOARD_HEIGHT = GRID_ROWS * CELL_SIZE;
/** Frame delta is clamped to this many seconds to avoid tunnelling after lag or resume. */
export const MAX_FRAME_DT = 0.05;

export const START_GOLD = 220;
export const START_LIVES = 20;
export const TOTAL_WAVES = 10;
export const FIRST_PREP_TIME = 20;
export const BETWEEN_WAVE_PREP_TIME = 10;
export const EARLY_START_BONUS_PER_SECOND = 2;
export const EARLY_START_BONUS_CAP = 20;
export const WAVE_CLEAR_BASE_REWARD = 40;
export const WAVE_CLEAR_REWARD_PER_WAVE = 12;
export const SELL_REFUND_RATE = 0.7;
export const MAX_TOWER_LEVEL = 3;
export const WAVE_HP_GROWTH = 0.16;
export const WAVE_SPEED_GROWTH = 0.015;
export const VICTORY_BONUS = 1000;

export type GameStatus = 'playing' | 'won' | 'lost';
export type GamePhase = 'prep' | 'wave';
export type GameSpeed = 1 | 2;
export type TowerKind = 'pulse' | 'mortar' | 'frost';
export type EnemyKind = 'drone' | 'runner' | 'tank' | 'warden' | 'boss';

export interface GridPoint {
  readonly col: number;
  readonly row: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Enemy route through the board (centres of the listed cells). */
export const PATH_WAYPOINTS: readonly GridPoint[] = [
  { col: 0, row: 1 },
  { col: 10, row: 1 },
  { col: 10, row: 3 },
  { col: 2, row: 3 },
  { col: 2, row: 5 },
  { col: 9, row: 5 },
  { col: 9, row: 7 },
  { col: 1, row: 7 },
  { col: 1, row: 9 },
  { col: 10, row: 9 },
  { col: 10, row: 11 },
  { col: 11, row: 11 },
];

/** Curated build plots beside the route. Cells on the route are never included. */
export const BUILD_SLOTS: readonly GridPoint[] = [
  { col: 1, row: 0 },
  { col: 4, row: 0 },
  { col: 7, row: 0 },
  { col: 10, row: 0 },
  { col: 0, row: 2 },
  { col: 3, row: 2 },
  { col: 6, row: 2 },
  { col: 9, row: 2 },
  { col: 3, row: 4 },
  { col: 5, row: 4 },
  { col: 8, row: 4 },
  { col: 11, row: 4 },
  { col: 10, row: 5 },
  { col: 1, row: 6 },
  { col: 4, row: 6 },
  { col: 7, row: 6 },
  { col: 10, row: 6 },
  { col: 2, row: 8 },
  { col: 5, row: 8 },
  { col: 8, row: 8 },
  { col: 10, row: 8 },
  { col: 0, row: 10 },
  { col: 3, row: 10 },
  { col: 6, row: 10 },
  { col: 9, row: 10 },
];

export const CORE_POINT: GridPoint = { col: 11, row: 11 };

export function gridCenter(col: number, row: number): Point {
  return { x: (col + 0.5) * CELL_SIZE, y: (row + 0.5) * CELL_SIZE };
}

export function isBuildSlot(col: number, row: number): boolean {
  return BUILD_SLOTS.some((slot) => slot.col === col && slot.row === row);
}

const SLOT_KEYS: ReadonlySet<string> = new Set(
  BUILD_SLOTS.map((slot) => `${slot.col},${slot.row}`),
);

export function isRouteCell(col: number, row: number): boolean {
  for (let index = 0; index < PATH_WAYPOINTS.length - 1; index += 1) {
    const from = PATH_WAYPOINTS[index];
    const to = PATH_WAYPOINTS[index + 1];
    if (from.col === to.col && col === from.col) {
      if (row >= Math.min(from.row, to.row) && row <= Math.max(from.row, to.row)) return true;
    } else if (from.row === to.row && row === from.row) {
      if (col >= Math.min(from.col, to.col) && col <= Math.max(from.col, to.col)) return true;
    }
  }
  return false;
}

interface PathSegment {
  from: Point;
  to: Point;
  length: number;
  cumulative: number;
}

export const PATH_POINTS: readonly Point[] = PATH_WAYPOINTS.map((point) =>
  gridCenter(point.col, point.row),
);

const PATH_SEGMENTS: readonly PathSegment[] = (() => {
  const segments: PathSegment[] = [];
  let cumulative = 0;
  for (let index = 0; index < PATH_POINTS.length - 1; index += 1) {
    const from = PATH_POINTS[index];
    const to = PATH_POINTS[index + 1];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    segments.push({ from, to, length, cumulative });
    cumulative += length;
  }
  return segments;
})();

export const PATH_LENGTH = PATH_SEGMENTS.reduce((total, segment) => total + segment.length, 0);

/** Position and direction along the route at `distance` logical pixels from the portal. */
export function pointAtPathDistance(distance: number): Point & { angle: number } {
  const clamped = Math.min(Math.max(distance, 0), PATH_LENGTH);
  for (const segment of PATH_SEGMENTS) {
    if (clamped <= segment.cumulative + segment.length || segment === PATH_SEGMENTS.at(-1)) {
      const t = segment.length === 0 ? 0 : (clamped - segment.cumulative) / segment.length;
      return {
        x: segment.from.x + (segment.to.x - segment.from.x) * t,
        y: segment.from.y + (segment.to.y - segment.from.y) * t,
        angle: Math.atan2(segment.to.y - segment.from.y, segment.to.x - segment.from.x),
      };
    }
  }
  const last = PATH_POINTS[PATH_POINTS.length - 1];
  return { x: last.x, y: last.y, angle: 0 };
}

export interface TowerLevelStats {
  damage: number;
  /** Target acquisition radius in logical pixels. */
  range: number;
  /** Seconds between shots. */
  fireInterval: number;
  projectileSpeed: number;
  /** 0 for single-target towers. */
  splashRadius: number;
  /** 1 = no slow. Values below 1 multiply enemy movement speed. */
  slowFactor: number;
  slowDuration: number;
  /** Gold needed to reach the next level; 0 at max level. */
  upgradeCost: number;
}

export interface TowerDefinition {
  kind: TowerKind;
  name: string;
  blurb: string;
  cost: number;
  levels: readonly TowerLevelStats[];
}

export const TOWER_KINDS: readonly TowerKind[] = ['pulse', 'mortar', 'frost'];

export const TOWER_DEFINITIONS: Readonly<Record<TowerKind, TowerDefinition>> = {
  pulse: {
    kind: 'pulse',
    name: '脉冲塔',
    blurb: '单体速射，稳定清理杂兵',
    cost: 60,
    levels: [
      {
        damage: 12,
        range: 150,
        fireInterval: 0.55,
        projectileSpeed: 560,
        splashRadius: 0,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 45,
      },
      {
        damage: 19,
        range: 158,
        fireInterval: 0.48,
        projectileSpeed: 600,
        splashRadius: 0,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 80,
      },
      {
        damage: 28,
        range: 168,
        fireInterval: 0.42,
        projectileSpeed: 640,
        splashRadius: 0,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 0,
      },
    ],
  },
  mortar: {
    kind: 'mortar',
    name: '震荡炮台',
    blurb: '范围溅射，克制密集敌群',
    cost: 95,
    levels: [
      {
        damage: 26,
        range: 175,
        fireInterval: 1.6,
        projectileSpeed: 320,
        splashRadius: 52,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 70,
      },
      {
        damage: 40,
        range: 185,
        fireInterval: 1.45,
        projectileSpeed: 340,
        splashRadius: 60,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 110,
      },
      {
        damage: 60,
        range: 195,
        fireInterval: 1.3,
        projectileSpeed: 360,
        splashRadius: 70,
        slowFactor: 1,
        slowDuration: 0,
        upgradeCost: 0,
      },
    ],
  },
  frost: {
    kind: 'frost',
    name: '霜缚塔',
    blurb: '减速控制，为火力争取时间',
    cost: 80,
    levels: [
      {
        damage: 6,
        range: 150,
        fireInterval: 1,
        projectileSpeed: 400,
        splashRadius: 0,
        slowFactor: 0.56,
        slowDuration: 2,
        upgradeCost: 65,
      },
      {
        damage: 10,
        range: 158,
        fireInterval: 0.9,
        projectileSpeed: 430,
        splashRadius: 0,
        slowFactor: 0.48,
        slowDuration: 2.2,
        upgradeCost: 95,
      },
      {
        damage: 15,
        range: 168,
        fireInterval: 0.8,
        projectileSpeed: 460,
        splashRadius: 0,
        slowFactor: 0.4,
        slowDuration: 2.4,
        upgradeCost: 0,
      },
    ],
  },
};

export function towerLevelStats(kind: TowerKind, level: number): TowerLevelStats {
  const levels = TOWER_DEFINITIONS[kind].levels;
  const index = Math.min(Math.max(Math.round(level) - 1, 0), levels.length - 1);
  return levels[index];
}

export interface EnemyDefinition {
  kind: EnemyKind;
  name: string;
  hp: number;
  /** Logical pixels per second at wave 1. */
  speed: number;
  bounty: number;
  /** Lives removed when the enemy reaches the core. */
  leakDamage: number;
  radius: number;
}

export const ENEMY_KINDS: readonly EnemyKind[] = ['drone', 'runner', 'tank', 'warden', 'boss'];

export const ENEMY_DEFINITIONS: Readonly<Record<EnemyKind, EnemyDefinition>> = {
  drone: { kind: 'drone', name: '游荡者', hp: 55, speed: 72, bounty: 9, leakDamage: 1, radius: 12 },
  runner: {
    kind: 'runner',
    name: '疾行者',
    hp: 40,
    speed: 118,
    bounty: 8,
    leakDamage: 1,
    radius: 10,
  },
  tank: { kind: 'tank', name: '重甲兽', hp: 240, speed: 46, bounty: 22, leakDamage: 2, radius: 16 },
  warden: {
    kind: 'warden',
    name: '晶卫',
    hp: 520,
    speed: 54,
    bounty: 34,
    leakDamage: 3,
    radius: 18,
  },
  boss: {
    kind: 'boss',
    name: '裂晶巨兽',
    hp: 2600,
    speed: 38,
    bounty: 160,
    leakDamage: 10,
    radius: 26,
  },
};

export interface WaveGroup {
  kind: EnemyKind;
  count: number;
  /** Seconds between enemies inside this group. */
  interval: number;
  /** Seconds after the wave starts before the first enemy of the group. */
  delay: number;
}

export interface WaveDefinition {
  groups: readonly WaveGroup[];
}

function group(kind: EnemyKind, count: number, interval: number, delay = 0): WaveGroup {
  return { kind, count, interval, delay };
}

/** Ten hand-tuned waves; the final wave closes with the crystal behemoth boss. */
export const WAVES: readonly WaveDefinition[] = [
  { groups: [group('drone', 8, 0.85)] },
  { groups: [group('drone', 10, 0.8), group('runner', 3, 0.7, 3)] },
  { groups: [group('runner', 12, 0.55), group('drone', 4, 0.9, 1.5)] },
  { groups: [group('tank', 2, 3.2), group('drone', 8, 0.8, 1.2)] },
  { groups: [group('runner', 10, 0.5), group('tank', 3, 3, 2)] },
  { groups: [group('drone', 12, 0.6), group('warden', 1, 1, 0.5)] },
  { groups: [group('tank', 5, 2.4), group('runner', 8, 0.5, 1.5), group('warden', 1, 1, 5)] },
  { groups: [group('warden', 3, 4), group('runner', 12, 0.45, 1)] },
  { groups: [group('tank', 6, 2.2), group('warden', 3, 3.5, 2), group('runner', 10, 0.4, 1)] },
  {
    groups: [
      group('warden', 3, 3.4, 1),
      group('runner', 12, 0.45, 2),
      group('drone', 8, 0.7, 5),
      group('boss', 1, 1, 12),
    ],
  },
];

export interface Tower {
  id: number;
  kind: TowerKind;
  col: number;
  row: number;
  x: number;
  y: number;
  /** 1-based level, 1–3. */
  level: number;
  /** Seconds until the next shot. */
  cooldown: number;
  /** Recent shot flash timer for the renderer. */
  flash: number;
  /** Barrel direction in radians. */
  angle: number;
  /** Total gold spent on this tower (build + upgrades); used for the sell refund. */
  invested: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  /** Distance travelled along the route in logical pixels. */
  distance: number;
  hp: number;
  maxHp: number;
  speed: number;
  bounty: number;
  leakDamage: number;
  radius: number;
  slowFactor: number;
  slowTimer: number;
  hitFlash: number;
  dead: boolean;
}

export interface Projectile {
  id: number;
  kind: TowerKind;
  x: number;
  y: number;
  targetId: number;
  speed: number;
  damage: number;
  splashRadius: number;
  slowFactor: number;
  slowDuration: number;
}

export interface SpawnEntry {
  kind: EnemyKind;
  /** Seconds until this enemy appears. */
  delay: number;
}

export interface TowerDefenseState {
  status: GameStatus;
  phase: GamePhase;
  speed: GameSpeed;
  time: number;
  gold: number;
  lives: number;
  maxLives: number;
  /** 1-based wave that is being prepared or fought. */
  wave: number;
  totalWaves: number;
  prepTimer: number;
  score: number;
  kills: number;
  leaked: number;
  towers: Tower[];
  enemies: Enemy[];
  projectiles: Projectile[];
  spawnQueue: SpawnEntry[];
  selected: GridPoint | null;
  nextEnemyId: number;
  nextTowerId: number;
  nextProjectileId: number;
}

export interface ShotEvent {
  towerKind: TowerKind;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
}

export interface ImpactEvent {
  towerKind: TowerKind;
  x: number;
  y: number;
  splash: boolean;
}

export interface KillEvent {
  kind: EnemyKind;
  x: number;
  y: number;
  bounty: number;
}

export interface LeakEvent {
  kind: EnemyKind;
  x: number;
  y: number;
  damage: number;
  lives: number;
}

export interface SpawnEvent {
  kind: EnemyKind;
  x: number;
  y: number;
}

export interface WaveClearedEvent {
  wave: number;
  reward: number;
}

export interface TowerDefenseEvents {
  shots: ShotEvent[];
  impacts: ImpactEvent[];
  kills: KillEvent[];
  leaks: LeakEvent[];
  spawns: SpawnEvent[];
  waveStarted: number | null;
  waveCleared: WaveClearedEvent | null;
  victory: boolean;
  defeat: boolean;
}

export type ActionFailure = 'status' | 'invalid-slot' | 'occupied' | 'empty' | 'gold' | 'max-level';

export interface ActionResult {
  ok: boolean;
  reason?: ActionFailure;
  tower?: Tower;
  /** Gold paid or refunded. */
  gold?: number;
}

export interface StartWaveResult {
  ok: boolean;
  reason?: 'status' | 'not-ready';
  wave?: number;
  bonus?: number;
}

function createEvents(): TowerDefenseEvents {
  return {
    shots: [],
    impacts: [],
    kills: [],
    leaks: [],
    spawns: [],
    waveStarted: null,
    waveCleared: null,
    victory: false,
    defeat: false,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createInitialState(): TowerDefenseState {
  return {
    status: 'playing',
    phase: 'prep',
    speed: 1,
    time: 0,
    gold: START_GOLD,
    lives: START_LIVES,
    maxLives: START_LIVES,
    wave: 1,
    totalWaves: TOTAL_WAVES,
    prepTimer: FIRST_PREP_TIME,
    score: 0,
    kills: 0,
    leaked: 0,
    towers: [],
    enemies: [],
    projectiles: [],
    spawnQueue: [],
    selected: null,
    nextEnemyId: 1,
    nextTowerId: 1,
    nextProjectileId: 1,
  };
}

/**
 * Pure, deterministic tower defense rules. Every action returns a result instead of throwing,
 * so the scene can play restrained feedback for invalid builds, upgrades and sells.
 */
export class TowerDefenseEngine {
  state: TowerDefenseState;

  constructor() {
    this.state = createInitialState();
  }

  reset(): void {
    this.state = createInitialState();
  }

  restart(): void {
    this.reset();
  }

  setSpeed(speed: GameSpeed): void {
    this.state.speed = speed;
  }

  toggleSpeed(): GameSpeed {
    this.state.speed = this.state.speed === 1 ? 2 : 1;
    return this.state.speed;
  }

  towerAt(col: number, row: number): Tower | null {
    return this.state.towers.find((tower) => tower.col === col && tower.row === row) ?? null;
  }

  selectedTower(): Tower | null {
    const selected = this.state.selected;
    if (!selected) return null;
    return this.towerAt(selected.col, selected.row);
  }

  /** Selects a build plot; returns false (and clears) when the cell is not a plot. */
  selectSlot(col: number, row: number): boolean {
    if (SLOT_KEYS.has(`${col},${row}`)) {
      this.state.selected = { col, row };
      return true;
    }
    this.state.selected = null;
    return false;
  }

  clearSelection(): void {
    this.state.selected = null;
  }

  buildTower(col: number, row: number, kind: TowerKind): ActionResult {
    const state = this.state;
    if (state.status !== 'playing') return { ok: false, reason: 'status' };
    if (!isBuildSlot(col, row)) return { ok: false, reason: 'invalid-slot' };
    if (this.towerAt(col, row)) return { ok: false, reason: 'occupied' };
    const definition = TOWER_DEFINITIONS[kind];
    if (state.gold < definition.cost) return { ok: false, reason: 'gold' };

    const center = gridCenter(col, row);
    const tower: Tower = {
      id: state.nextTowerId,
      kind,
      col,
      row,
      x: center.x,
      y: center.y,
      level: 1,
      cooldown: 0,
      flash: 0,
      angle: -Math.PI / 2,
      invested: definition.cost,
    };
    state.nextTowerId += 1;
    state.towers.push(tower);
    state.gold -= definition.cost;
    state.selected = { col, row };
    return { ok: true, tower, gold: definition.cost };
  }

  upgradeTower(col: number, row: number): ActionResult {
    const state = this.state;
    if (state.status !== 'playing') return { ok: false, reason: 'status' };
    const tower = this.towerAt(col, row);
    if (!tower) return { ok: false, reason: 'empty' };
    if (tower.level >= MAX_TOWER_LEVEL) return { ok: false, reason: 'max-level', tower };
    const cost = towerLevelStats(tower.kind, tower.level).upgradeCost;
    if (state.gold < cost) return { ok: false, reason: 'gold', tower };
    state.gold -= cost;
    tower.level += 1;
    tower.invested += cost;
    return { ok: true, tower, gold: cost };
  }

  sellTower(col: number, row: number): ActionResult {
    const state = this.state;
    if (state.status !== 'playing') return { ok: false, reason: 'status' };
    const tower = this.towerAt(col, row);
    if (!tower) return { ok: false, reason: 'empty' };
    const refund = Math.floor(tower.invested * SELL_REFUND_RATE);
    state.gold += refund;
    state.towers = state.towers.filter((entry) => entry.id !== tower.id);
    if (state.selected && state.selected.col === col && state.selected.row === row) {
      state.selected = null;
    }
    return { ok: true, tower, gold: refund };
  }

  /** Skips the rest of the prep countdown and earns a small early-start bonus. */
  startNextWave(): StartWaveResult {
    const state = this.state;
    if (state.status !== 'playing') return { ok: false, reason: 'status' };
    if (state.phase !== 'prep') return { ok: false, reason: 'not-ready' };
    const bonus = Math.min(
      EARLY_START_BONUS_CAP,
      Math.ceil(state.prepTimer) * EARLY_START_BONUS_PER_SECOND,
    );
    const wave = state.wave;
    state.gold += bonus;
    state.prepTimer = 0;
    this.beginWave(wave);
    return { ok: true, wave, bonus };
  }

  private beginWave(wave: number): void {
    const state = this.state;
    const definition = WAVES[wave - 1];
    state.phase = 'wave';
    state.prepTimer = 0;
    state.spawnQueue = [];
    if (!definition) return;
    for (const entry of definition.groups) {
      for (let index = 0; index < entry.count; index += 1) {
        state.spawnQueue.push({
          kind: entry.kind,
          delay: entry.delay + index * entry.interval,
        });
      }
    }
    state.spawnQueue.sort((a, b) => a.delay - b.delay);
  }

  private spawnEnemy(kind: EnemyKind, wave: number, events: TowerDefenseEvents): void {
    const state = this.state;
    const definition = ENEMY_DEFINITIONS[kind];
    const hpMultiplier = 1 + (wave - 1) * WAVE_HP_GROWTH;
    const speedMultiplier = 1 + (wave - 1) * WAVE_SPEED_GROWTH;
    const start = pointAtPathDistance(0);
    const maxHp = Math.round(definition.hp * hpMultiplier);
    const enemy: Enemy = {
      id: state.nextEnemyId,
      kind,
      x: start.x,
      y: start.y,
      distance: 0,
      hp: maxHp,
      maxHp,
      speed: definition.speed * speedMultiplier,
      bounty: definition.bounty,
      leakDamage: definition.leakDamage,
      radius: definition.radius,
      slowFactor: 1,
      slowTimer: 0,
      hitFlash: 0,
      dead: false,
    };
    state.nextEnemyId += 1;
    state.enemies.push(enemy);
    events.spawns.push({ kind, x: start.x, y: start.y });
  }

  private findTarget(tower: Tower, range: number): Enemy | null {
    let best: Enemy | null = null;
    for (const enemy of this.state.enemies) {
      if (enemy.dead) continue;
      if (Math.hypot(enemy.x - tower.x, enemy.y - tower.y) > range + enemy.radius) continue;
      if (!best || enemy.distance > best.distance) best = enemy;
    }
    return best;
  }

  private applySlow(enemy: Enemy, factor: number, duration: number): void {
    if (factor >= 1 || duration <= 0) return;
    enemy.slowFactor = Math.min(enemy.slowFactor, factor);
    enemy.slowTimer = Math.max(enemy.slowTimer, duration);
  }

  private damageEnemy(enemy: Enemy, damage: number, events: TowerDefenseEvents): void {
    if (enemy.dead) return;
    enemy.hp -= damage;
    enemy.hitFlash = 0.16;
    if (enemy.hp <= 0) {
      enemy.dead = true;
      const bounty = enemy.bounty;
      this.state.gold += bounty;
      this.state.score += bounty * 10;
      this.state.kills += 1;
      events.kills.push({ kind: enemy.kind, x: enemy.x, y: enemy.y, bounty });
    }
  }

  private resolveImpact(projectile: Projectile, target: Enemy, events: TowerDefenseEvents): void {
    const splash = projectile.splashRadius > 0;
    if (splash) {
      for (const enemy of this.state.enemies) {
        if (enemy.dead) continue;
        if (
          Math.hypot(enemy.x - target.x, enemy.y - target.y) <=
          projectile.splashRadius + enemy.radius
        ) {
          this.damageEnemy(enemy, projectile.damage, events);
          this.applySlow(enemy, projectile.slowFactor, projectile.slowDuration);
        }
      }
    } else {
      this.damageEnemy(target, projectile.damage, events);
      this.applySlow(target, projectile.slowFactor, projectile.slowDuration);
    }
    events.impacts.push({
      towerKind: projectile.kind,
      x: target.x,
      y: target.y,
      splash,
    });
  }

  update(delta: number): TowerDefenseEvents {
    const events = createEvents();
    const state = this.state;
    const rawDelta = Number.isFinite(delta) ? delta : 0;
    const dt = clamp(rawDelta, 0, MAX_FRAME_DT) * state.speed;
    if (state.status !== 'playing' || dt <= 0) return events;

    state.time += dt;

    // Prep countdown and automatic wave start.
    if (state.phase === 'prep') {
      state.prepTimer = Math.max(0, state.prepTimer - dt);
      if (state.prepTimer === 0) {
        this.beginWave(state.wave);
        events.waveStarted = state.wave;
      }
    }

    // Spawn queue (negative delays remain at zero while spawning several enemies in one frame).
    if (state.phase === 'wave' && state.spawnQueue.length > 0) {
      for (const entry of state.spawnQueue) entry.delay -= dt;
      while (state.spawnQueue.length > 0 && state.spawnQueue[0].delay <= 0) {
        const entry = state.spawnQueue.shift();
        if (entry) this.spawnEnemy(entry.kind, state.wave, events);
      }
    }

    // Enemy movement, slow timers and leaks.
    for (const enemy of state.enemies) {
      if (enemy.dead) continue;
      if (enemy.hitFlash > 0) enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
      if (enemy.slowTimer > 0) {
        enemy.slowTimer = Math.max(0, enemy.slowTimer - dt);
        if (enemy.slowTimer === 0) enemy.slowFactor = 1;
      }
      enemy.distance += enemy.speed * enemy.slowFactor * dt;
      const position = pointAtPathDistance(enemy.distance);
      enemy.x = position.x;
      enemy.y = position.y;
      if (enemy.distance >= PATH_LENGTH) {
        enemy.dead = true;
        state.lives -= enemy.leakDamage;
        state.leaked += 1;
        events.leaks.push({
          kind: enemy.kind,
          x: position.x,
          y: position.y,
          damage: enemy.leakDamage,
          lives: Math.max(0, state.lives),
        });
      }
    }

    if (state.lives <= 0) {
      state.lives = 0;
      state.status = 'lost';
      events.defeat = true;
      this.state.enemies = this.state.enemies.filter((enemy) => !enemy.dead);
      return events;
    }

    // Towers acquire the lead enemy in range and fire homing projectiles.
    for (const tower of state.towers) {
      if (tower.flash > 0) tower.flash = Math.max(0, tower.flash - dt);
      if (tower.cooldown > 0) tower.cooldown = Math.max(0, tower.cooldown - dt);
      const stats = towerLevelStats(tower.kind, tower.level);
      const target = this.findTarget(tower, stats.range);
      if (!target) continue;
      tower.angle = Math.atan2(target.y - tower.y, target.x - tower.x);
      if (tower.cooldown > 0) continue;
      tower.cooldown = stats.fireInterval;
      tower.flash = 0.12;
      const projectile: Projectile = {
        id: state.nextProjectileId,
        kind: tower.kind,
        x: tower.x + Math.cos(tower.angle) * 16,
        y: tower.y + Math.sin(tower.angle) * 16,
        targetId: target.id,
        speed: stats.projectileSpeed,
        damage: stats.damage,
        splashRadius: stats.splashRadius,
        slowFactor: stats.slowFactor,
        slowDuration: stats.slowDuration,
      };
      state.nextProjectileId += 1;
      state.projectiles.push(projectile);
      events.shots.push({
        towerKind: tower.kind,
        x: projectile.x,
        y: projectile.y,
        targetX: target.x,
        targetY: target.y,
      });
    }

    // Projectile flight and impact resolution.
    const survivingProjectiles: Projectile[] = [];
    for (const projectile of state.projectiles) {
      const target = state.enemies.find((enemy) => enemy.id === projectile.targetId && !enemy.dead);
      if (!target) continue;
      const dx = target.x - projectile.x;
      const dy = target.y - projectile.y;
      const distance = Math.hypot(dx, dy);
      const step = projectile.speed * dt;
      if (distance <= step + target.radius) {
        this.resolveImpact(projectile, target, events);
        continue;
      }
      if (distance > 0) {
        projectile.x += (dx / distance) * step;
        projectile.y += (dy / distance) * step;
      }
      survivingProjectiles.push(projectile);
    }
    state.projectiles = survivingProjectiles;
    state.enemies = state.enemies.filter((enemy) => !enemy.dead);

    // Wave completion, next prep countdown or victory.
    if (
      state.status === 'playing' &&
      state.phase === 'wave' &&
      state.spawnQueue.length === 0 &&
      state.enemies.length === 0
    ) {
      const clearedWave = state.wave;
      const reward = WAVE_CLEAR_BASE_REWARD + clearedWave * WAVE_CLEAR_REWARD_PER_WAVE;
      state.gold += reward;
      state.score += 100 * clearedWave;
      events.waveCleared = { wave: clearedWave, reward };
      if (clearedWave >= state.totalWaves) {
        state.status = 'won';
        state.score += VICTORY_BONUS;
        events.victory = true;
      } else {
        state.wave = clearedWave + 1;
        state.phase = 'prep';
        state.prepTimer = BETWEEN_WAVE_PREP_TIME;
      }
    }

    return events;
  }
}
