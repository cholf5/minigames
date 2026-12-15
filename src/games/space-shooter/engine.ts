/**
 * Pure rules for Space Shooter (星际防线).
 *
 * The playfield is a fixed logical 600×840 vertical rectangle. The Phaser scene scales
 * and centers it uniformly so desktop, portrait phone and landscape phone layouts never
 * stretch the field. No DOM or Phaser APIs are used here, so all rules stay unit-testable.
 */

export const WORLD_WIDTH = 600;
export const WORLD_HEIGHT = 840;
/** Frame delta is clamped to this many seconds to avoid tunnelling after lag or resume. */
export const MAX_FRAME_DT = 0.05;

export const PLAYER_RADIUS = 15;
export const PLAYER_SPEED = 420;
export const PLAYER_START_X = WORLD_WIDTH / 2;
export const PLAYER_START_Y = WORLD_HEIGHT - 92;
export const PLAYER_MARGIN_X = 26;
export const PLAYER_MARGIN_TOP = 150;
export const PLAYER_MARGIN_BOTTOM = 34;

export const START_LIVES = 3;
export const INVULNERABLE_TIME = 2.2;
export const SHIELD_BREAK_INVULNERABLE = 1.0;

export const FIRE_INTERVAL = 0.17;
export const BULLET_SPEED = 780;
export const BULLET_RADIUS = 4;
export const BULLET_DAMAGE = 1;
export const DOUBLE_SHOT_OFFSET = 13;
export const DOUBLE_SHOT_DURATION = 10;

export const ENEMY_BULLET_RADIUS = 6;
export const COMBO_WINDOW = 3;
export const MAX_COMBO_MULTIPLIER = 5;
export const WAVE_BREAK_TIME = 1.7;
export const WAVE_CLEAR_BONUS_PER_WAVE = 100;
export const POWERUP_SPEED = 105;
export const POWERUP_RADIUS = 15;

export const WEAVER_AMPLITUDE = 82;
export const WEAVER_FREQUENCY = 2.6;
export const GUNNER_HOVER_SWAY = 42;
export const ARMORED_SPREAD_ANGLE = 0.38;

export type GameStatus = 'ready' | 'playing' | 'game-over';
export type EnemyKind = 'drone' | 'weaver' | 'gunner' | 'armored';
export type PowerUpKind = 'double' | 'shield';

export interface EnemyStats {
  /** Hits required to destroy the enemy. */
  hp: number;
  /** Base score before the combo multiplier. */
  points: number;
  /** Collision radius in logical pixels. */
  radius: number;
  /** Base downward speed in logical pixels per second (before wave scaling). */
  speed: number;
  /** Seconds between volleys; 0 means the enemy never fires. */
  fireInterval: number;
  /** Probability of dropping a power-up when destroyed; 1 always drops. */
  dropChance: number;
}

export const ENEMY_KINDS: readonly EnemyKind[] = ['drone', 'weaver', 'gunner', 'armored'];

export const ENEMY_STATS: Readonly<Record<EnemyKind, EnemyStats>> = {
  drone: { hp: 1, points: 100, radius: 19, speed: 155, fireInterval: 0, dropChance: 0.06 },
  weaver: { hp: 1, points: 150, radius: 18, speed: 118, fireInterval: 0, dropChance: 0.08 },
  gunner: { hp: 2, points: 250, radius: 21, speed: 120, fireInterval: 2.5, dropChance: 0.2 },
  armored: { hp: 4, points: 400, radius: 27, speed: 68, fireInterval: 3.0, dropChance: 1 },
};

export interface Player {
  x: number;
  y: number;
  radius: number;
  /** Seconds of remaining post-hit invulnerability. */
  invulnerable: number;
  /** One-hit shield from a power-up. */
  shield: boolean;
  /** Seconds of remaining double-shot fire. */
  doubleTimer: number;
  /** Seconds until the next auto-fire shot. */
  fireCooldown: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  baseX: number;
  speed: number;
  hp: number;
  maxHp: number;
  radius: number;
  age: number;
  phase: number;
  /** Hover altitude for gunners; null for enemies that keep descending. */
  hoverY: number | null;
  fireTimer: number;
  fireInterval: number;
  hitFlash: number;
  points: number;
}

export interface Bullet {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  friendly: boolean;
}

export interface PowerUp {
  id: number;
  kind: PowerUpKind;
  x: number;
  y: number;
  vy: number;
  radius: number;
  age: number;
}

export interface WaveEnemySpec {
  kind: EnemyKind;
  /** Spawn x in logical coordinates. */
  x: number;
  /** Seconds after wave start before this enemy appears. */
  delay: number;
  /** Hover altitude for gunners, otherwise null. */
  hoverY: number | null;
  /** Phase offset for weaving / swaying motion. */
  phase: number;
}

export interface SpawnEntry {
  delay: number;
  spec: WaveEnemySpec;
}

export interface SpaceShooterState {
  status: GameStatus;
  /** Active play time in seconds. */
  time: number;
  score: number;
  /** 1-based current wave. */
  wave: number;
  lives: number;
  combo: number;
  comboTimer: number;
  /** Seconds until the next wave arrives; 0 while a wave is active. */
  waveBreak: number;
  player: Player;
  enemies: Enemy[];
  bullets: Bullet[];
  powerUps: PowerUp[];
  spawnQueue: SpawnEntry[];
  nextId: number;
}

export interface DamagedEnemyEvent {
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
}

export interface DestroyedEnemyEvent {
  kind: EnemyKind;
  x: number;
  y: number;
  /** Score awarded, already multiplied by the combo bonus. */
  points: number;
  combo: number;
}

export interface PlayerHitEvent {
  x: number;
  y: number;
  /** True when a shield absorbed the hit instead of costing a life. */
  shielded: boolean;
  lives: number;
  gameOver: boolean;
}

export interface WaveClearedEvent {
  wave: number;
  bonus: number;
}

export interface PowerUpCollectedEvent {
  kind: PowerUpKind;
  x: number;
  y: number;
}

export interface UpdateEvents {
  shotFired: boolean;
  enemyShotsFired: number;
  enemiesDamaged: DamagedEnemyEvent[];
  enemiesDestroyed: DestroyedEnemyEvent[];
  playerHit: PlayerHitEvent | null;
  powerUpDropped: { kind: PowerUpKind; x: number; y: number } | null;
  powerUpCollected: PowerUpCollectedEvent | null;
  waveCleared: WaveClearedEvent | null;
  waveStarted: number | null;
  gameOver: boolean;
}

export interface SpaceShooterEngineOptions {
  rng?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Circle-vs-circle overlap helper shared by bullets, enemies, power-ups and the player. */
export function circlesOverlap(
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number,
): boolean {
  const dx = ax - bx;
  const dy = ay - by;
  const radius = ar + br;
  return dx * dx + dy * dy <= radius * radius;
}

export function comboMultiplier(combo: number): number {
  return Math.min(MAX_COMBO_MULTIPLIER, Math.max(1, Math.floor(combo)));
}

export function waveBonus(wave: number): number {
  return WAVE_CLEAR_BONUS_PER_WAVE * Math.max(1, Math.floor(wave));
}

export function waveEnemyCount(wave: number): number {
  return Math.min(24, 6 + (Math.max(1, Math.floor(wave)) - 1) * 2);
}

/** Enemy speed multiplier for a wave: +7% per wave, capped at 2.1×. */
export function waveSpeedMultiplier(wave: number): number {
  return Math.min(2.1, 1 + (Math.max(1, Math.floor(wave)) - 1) * 0.07);
}

/** Enemy fire-rate multiplier for a wave: +9% per wave, capped at 2.0×. */
export function waveFireRateMultiplier(wave: number): number {
  return Math.min(2.0, 1 + (Math.max(1, Math.floor(wave)) - 1) * 0.09);
}

/** Speed of enemy bullets for a wave. */
export function enemyBulletSpeed(wave: number): number {
  return Math.min(430, 240 + (Math.max(1, Math.floor(wave)) - 1) * 11);
}

/** Enemy kinds that can appear from the given wave onwards. */
export function unlockedEnemyKinds(wave: number): EnemyKind[] {
  if (wave <= 1) return ['drone'];
  if (wave === 2) return ['drone', 'weaver'];
  if (wave === 3) return ['drone', 'weaver', 'gunner'];
  return ['drone', 'weaver', 'gunner', 'armored'];
}

function pickKind(wave: number, rng: () => number): EnemyKind {
  const r = rng();
  if (wave <= 1) return 'drone';
  if (wave === 2) return r < 0.55 ? 'drone' : 'weaver';
  if (wave === 3) return r < 0.4 ? 'drone' : r < 0.68 ? 'weaver' : 'gunner';
  return r < 0.33 ? 'drone' : r < 0.56 ? 'weaver' : r < 0.79 ? 'gunner' : 'armored';
}

/**
 * Generates one wave of enemies. Waves get denser and start mixing specialist enemies:
 * wave 1 drones, wave 2 adds weavers, wave 3 adds gunners, wave 4+ adds armored cruisers.
 */
export function generateWave(wave: number, rng: () => number = Math.random): WaveEnemySpec[] {
  const w = Math.max(1, Math.floor(wave));
  const total = waveEnemyCount(w);
  const cols = total <= 6 ? 3 : total <= 12 ? 4 : 5;
  const marginX = 86;
  const specs: WaveEnemySpec[] = [];

  for (let index = 0; index < total; index += 1) {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const t = cols <= 1 ? 0.5 : col / (cols - 1);
    const x = marginX + t * (WORLD_WIDTH - marginX * 2) + (rng() - 0.5) * 26;
    const kind = pickKind(w, rng);
    specs.push({
      kind,
      x: clamp(x, 48, WORLD_WIDTH - 48),
      delay: 0.35 + row * 0.72 + (col % 2) * 0.16 + rng() * 0.08,
      hoverY: kind === 'gunner' ? 132 + (row % 3) * 46 + (col % 2) * 18 : null,
      phase: rng() * Math.PI * 2,
    });
  }

  // Guarantee that every unlocked specialty shows up at least once per wave.
  const required: EnemyKind[] = [];
  if (w >= 2) required.push('weaver');
  if (w >= 3) required.push('gunner');
  if (w >= 4) required.push('armored');
  for (const kind of required) {
    if (specs.some((spec) => spec.kind === kind)) continue;
    for (let index = specs.length - 1; index >= 0; index -= 1) {
      const spec = specs[index]!;
      // Never remove the last copy of another required specialty.
      if (required.includes(spec.kind)) {
        const copies = specs.filter((item) => item.kind === spec.kind).length;
        if (copies <= 1) continue;
      }
      const row = Math.floor(index / cols);
      const col = index % cols;
      specs[index] = {
        ...spec,
        kind,
        hoverY: kind === 'gunner' ? 132 + (row % 3) * 46 + (col % 2) * 18 : null,
      };
      break;
    }
  }
  return specs;
}

function createInitialState(): SpaceShooterState {
  return {
    status: 'ready',
    time: 0,
    score: 0,
    wave: 1,
    lives: START_LIVES,
    combo: 0,
    comboTimer: 0,
    waveBreak: 0,
    player: {
      x: PLAYER_START_X,
      y: PLAYER_START_Y,
      radius: PLAYER_RADIUS,
      invulnerable: 0,
      shield: false,
      doubleTimer: 0,
      fireCooldown: 0.25,
    },
    enemies: [],
    bullets: [],
    powerUps: [],
    spawnQueue: [],
    nextId: 1,
  };
}

function createEvents(): UpdateEvents {
  return {
    shotFired: false,
    enemyShotsFired: 0,
    enemiesDamaged: [],
    enemiesDestroyed: [],
    playerHit: null,
    powerUpDropped: null,
    powerUpCollected: null,
    waveCleared: null,
    waveStarted: null,
    gameOver: false,
  };
}

export class SpaceShooterEngine {
  private readonly rng: () => number;
  state: SpaceShooterState;
  private moveX = 0;
  private moveY = 0;

  constructor(options: SpaceShooterEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = createInitialState();
  }

  /** Returns to the ready screen. */
  reset(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.state = createInitialState();
  }

  /** Begins a run from the ready screen. Returns false if the run already started. */
  start(): boolean {
    if (this.state.status !== 'ready') return false;
    this.state.status = 'playing';
    this.moveX = 0;
    this.moveY = 0;
    this.beginWave(1);
    return true;
  }

  /** Resets and immediately starts a fresh run (used after game over). */
  restart(): boolean {
    this.reset();
    return this.start();
  }

  /** Sets the normalized movement direction from keyboard input. */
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
  }

  /** Moves the ship directly, clamped to the playfield (mouse / touch drag). */
  setPlayerPosition(x: number, y: number): void {
    const player = this.state.player;
    player.x = clamp(x, PLAYER_MARGIN_X, WORLD_WIDTH - PLAYER_MARGIN_X);
    player.y = clamp(y, PLAYER_MARGIN_TOP, WORLD_HEIGHT - PLAYER_MARGIN_BOTTOM);
  }

  update(delta: number): UpdateEvents {
    const events = createEvents();
    const state = this.state;
    const dt = clamp(delta, 0, MAX_FRAME_DT);
    if (state.status !== 'playing' || dt <= 0) return events;

    state.time += dt;
    const player = state.player;

    if (player.invulnerable > 0) player.invulnerable = Math.max(0, player.invulnerable - dt);
    if (player.doubleTimer > 0) player.doubleTimer = Math.max(0, player.doubleTimer - dt);
    if (state.comboTimer > 0) {
      state.comboTimer = Math.max(0, state.comboTimer - dt);
      if (state.comboTimer === 0) state.combo = 0;
    }

    // Player movement from held keys.
    player.x = clamp(
      player.x + this.moveX * PLAYER_SPEED * dt,
      PLAYER_MARGIN_X,
      WORLD_WIDTH - PLAYER_MARGIN_X,
    );
    player.y = clamp(
      player.y + this.moveY * PLAYER_SPEED * dt,
      PLAYER_MARGIN_TOP,
      WORLD_HEIGHT - PLAYER_MARGIN_BOTTOM,
    );

    // Auto-fire.
    player.fireCooldown -= dt;
    if (player.fireCooldown <= 0) {
      this.firePlayerBullets();
      player.fireCooldown =
        player.fireCooldown < 0 ? FIRE_INTERVAL : player.fireCooldown + FIRE_INTERVAL;
      events.shotFired = true;
    }

    // Wave spawning / inter-wave break.
    if (state.waveBreak > 0) {
      state.waveBreak = Math.max(0, state.waveBreak - dt);
      if (state.waveBreak === 0) {
        const nextWave = state.wave + 1;
        this.beginWave(nextWave);
        events.waveStarted = nextWave;
      }
    } else {
      for (let index = state.spawnQueue.length - 1; index >= 0; index -= 1) {
        const entry = state.spawnQueue[index]!;
        entry.delay -= dt;
        if (entry.delay <= 0) {
          state.spawnQueue.splice(index, 1);
          this.spawnEnemy(entry.spec);
        }
      }
    }

    // Enemies.
    for (const enemy of state.enemies) this.updateEnemy(enemy, dt, events);
    state.enemies = state.enemies.filter((enemy) => enemy.y - enemy.radius < WORLD_HEIGHT + 24);

    // Projectiles and pickups.
    for (const bullet of state.bullets) {
      bullet.x += bullet.vx * dt;
      bullet.y += bullet.vy * dt;
    }
    state.bullets = state.bullets.filter(
      (bullet) =>
        bullet.y > -30 &&
        bullet.y < WORLD_HEIGHT + 30 &&
        bullet.x > -30 &&
        bullet.x < WORLD_WIDTH + 30,
    );

    for (const powerUp of state.powerUps) {
      powerUp.age += dt;
      powerUp.y += powerUp.vy * dt;
    }
    state.powerUps = state.powerUps.filter((powerUp) => powerUp.y < WORLD_HEIGHT + 40);

    // Player bullets vs enemies.
    this.resolvePlayerBullets(events);

    // Enemy bullets vs player.
    if (state.status === 'playing') this.resolveEnemyBullets(events);

    // Enemy bodies vs player (ramming destroys the enemy without score).
    if (state.status === 'playing' && player.invulnerable <= 0) {
      const rammed = new Set<number>();
      for (const enemy of state.enemies) {
        if (player.invulnerable > 0) break;
        if (
          circlesOverlap(enemy.x, enemy.y, enemy.radius * 0.8, player.x, player.y, player.radius)
        ) {
          rammed.add(enemy.id);
          this.damagePlayer(events, enemy.x, enemy.y);
        }
      }
      if (rammed.size > 0) {
        state.enemies = state.enemies.filter((enemy) => !rammed.has(enemy.id));
      }
    }

    // Power-ups vs player.
    if (state.status === 'playing') this.resolvePowerUps(events);

    // Wave clear check.
    if (
      state.status === 'playing' &&
      state.waveBreak === 0 &&
      state.spawnQueue.length === 0 &&
      state.enemies.length === 0
    ) {
      const bonus = waveBonus(state.wave);
      state.score += bonus;
      state.waveBreak = WAVE_BREAK_TIME;
      events.waveCleared = { wave: state.wave, bonus };
    }

    return events;
  }

  private nextId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  private beginWave(wave: number): void {
    this.state.wave = wave;
    this.state.waveBreak = 0;
    this.state.spawnQueue = generateWave(wave, this.rng).map((spec) => ({
      delay: spec.delay,
      spec,
    }));
  }

  private spawnEnemy(spec: WaveEnemySpec): void {
    const state = this.state;
    const stats = ENEMY_STATS[spec.kind];
    const fireInterval =
      stats.fireInterval > 0 ? stats.fireInterval / waveFireRateMultiplier(state.wave) : 0;
    const enemy: Enemy = {
      id: this.nextId(),
      kind: spec.kind,
      x: spec.x,
      y: -stats.radius - 6,
      baseX: spec.x,
      speed: stats.speed * waveSpeedMultiplier(state.wave),
      hp: stats.hp,
      maxHp: stats.hp,
      radius: stats.radius,
      age: 0,
      phase: spec.phase,
      hoverY: spec.kind === 'gunner' ? (spec.hoverY ?? 150) : null,
      fireTimer: fireInterval > 0 ? Math.max(0.6, fireInterval * (0.55 + this.rng() * 0.35)) : 0,
      fireInterval,
      hitFlash: 0,
      points: stats.points,
    };
    state.enemies.push(enemy);
  }

  private firePlayerBullets(): void {
    const state = this.state;
    const player = state.player;
    const spawn = (x: number): void => {
      state.bullets.push({
        id: this.nextId(),
        x,
        y: player.y - 27,
        vx: 0,
        vy: -BULLET_SPEED,
        radius: BULLET_RADIUS,
        damage: BULLET_DAMAGE,
        friendly: true,
      });
    };
    if (player.doubleTimer > 0) {
      spawn(player.x - DOUBLE_SHOT_OFFSET);
      spawn(player.x + DOUBLE_SHOT_OFFSET);
    } else {
      spawn(player.x);
    }
  }

  private spawnEnemyBullet(x: number, y: number, vx: number, vy: number): void {
    this.state.bullets.push({
      id: this.nextId(),
      x,
      y,
      vx,
      vy,
      radius: ENEMY_BULLET_RADIUS,
      damage: 1,
      friendly: false,
    });
  }

  private updateEnemy(enemy: Enemy, dt: number, events: UpdateEvents): void {
    enemy.age += dt;
    if (enemy.hitFlash > 0) enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);

    switch (enemy.kind) {
      case 'drone':
        enemy.y += enemy.speed * dt;
        break;
      case 'weaver':
        enemy.y += enemy.speed * dt;
        enemy.x = clamp(
          enemy.baseX + Math.sin(enemy.age * WEAVER_FREQUENCY + enemy.phase) * WEAVER_AMPLITUDE,
          34,
          WORLD_WIDTH - 34,
        );
        break;
      case 'gunner': {
        const hoverY = enemy.hoverY ?? 160;
        if (enemy.y < hoverY) {
          enemy.y = Math.min(hoverY, enemy.y + enemy.speed * dt);
        } else {
          enemy.x = clamp(
            enemy.baseX + Math.sin(enemy.age * 1.5 + enemy.phase) * GUNNER_HOVER_SWAY,
            30,
            WORLD_WIDTH - 30,
          );
          this.updateEnemyFire(enemy, dt, events);
        }
        break;
      }
      case 'armored':
        enemy.y += enemy.speed * dt;
        this.updateEnemyFire(enemy, dt, events);
        break;
    }
  }

  private updateEnemyFire(enemy: Enemy, dt: number, events: UpdateEvents): void {
    if (enemy.fireInterval <= 0) return;
    if (enemy.y <= 20 || enemy.y >= WORLD_HEIGHT - 10) return;
    enemy.fireTimer -= dt;
    if (enemy.fireTimer > 0) return;
    enemy.fireTimer = enemy.fireInterval;

    const speed = enemyBulletSpeed(this.state.wave);
    if (enemy.kind === 'gunner') {
      const player = this.state.player;
      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;
      const length = Math.hypot(dx, dy) || 1;
      this.spawnEnemyBullet(
        enemy.x,
        enemy.y + enemy.radius * 0.5,
        (dx / length) * speed,
        (dy / length) * speed,
      );
      events.enemyShotsFired += 1;
    } else if (enemy.kind === 'armored') {
      for (const angle of [-ARMORED_SPREAD_ANGLE, 0, ARMORED_SPREAD_ANGLE]) {
        this.spawnEnemyBullet(
          enemy.x,
          enemy.y + enemy.radius * 0.5,
          Math.sin(angle) * speed,
          Math.cos(angle) * speed,
        );
        events.enemyShotsFired += 1;
      }
    }
  }

  private resolvePlayerBullets(events: UpdateEvents): void {
    const state = this.state;
    const usedBullets = new Set<number>();
    const killedEnemies = new Set<number>();

    for (const bullet of state.bullets) {
      if (!bullet.friendly) continue;
      for (const enemy of state.enemies) {
        if (killedEnemies.has(enemy.id)) continue;
        if (!circlesOverlap(bullet.x, bullet.y, bullet.radius, enemy.x, enemy.y, enemy.radius)) {
          continue;
        }
        usedBullets.add(bullet.id);
        enemy.hp -= bullet.damage;
        enemy.hitFlash = 0.12;
        if (enemy.hp <= 0) {
          killedEnemies.add(enemy.id);
          this.awardKill(enemy, events);
        } else {
          events.enemiesDamaged.push({ kind: enemy.kind, x: enemy.x, y: enemy.y, hp: enemy.hp });
        }
        break;
      }
    }

    if (usedBullets.size > 0) {
      state.bullets = state.bullets.filter((bullet) => !usedBullets.has(bullet.id));
    }
    if (killedEnemies.size > 0) {
      state.enemies = state.enemies.filter((enemy) => !killedEnemies.has(enemy.id));
    }
  }

  private awardKill(enemy: Enemy, events: UpdateEvents): void {
    const state = this.state;
    state.combo = state.comboTimer > 0 ? state.combo + 1 : 1;
    state.comboTimer = COMBO_WINDOW;
    const points = enemy.points * comboMultiplier(state.combo);
    state.score += points;
    events.enemiesDestroyed.push({
      kind: enemy.kind,
      x: enemy.x,
      y: enemy.y,
      points,
      combo: state.combo,
    });

    const stats = ENEMY_STATS[enemy.kind];
    const drops = stats.dropChance >= 1 || this.rng() < stats.dropChance;
    if (drops) {
      const kind: PowerUpKind = this.rng() < 0.5 ? 'double' : 'shield';
      state.powerUps.push({
        id: this.nextId(),
        kind,
        x: enemy.x,
        y: enemy.y,
        vy: POWERUP_SPEED,
        radius: POWERUP_RADIUS,
        age: 0,
      });
      events.powerUpDropped = { kind, x: enemy.x, y: enemy.y };
    }
  }

  private resolveEnemyBullets(events: UpdateEvents): void {
    const state = this.state;
    const player = state.player;
    const consumed = new Set<number>();

    for (const bullet of state.bullets) {
      if (bullet.friendly || player.invulnerable > 0) continue;
      if (!circlesOverlap(bullet.x, bullet.y, bullet.radius, player.x, player.y, player.radius)) {
        continue;
      }
      if (this.damagePlayer(events, player.x, player.y)) {
        consumed.add(bullet.id);
        if (state.status !== 'playing') break;
      }
    }
    if (consumed.size > 0 && state.status === 'playing') {
      state.bullets = state.bullets.filter((bullet) => !consumed.has(bullet.id));
    }
  }

  private resolvePowerUps(events: UpdateEvents): void {
    const state = this.state;
    const player = state.player;
    const collected = new Set<number>();

    for (const powerUp of state.powerUps) {
      if (
        !circlesOverlap(
          powerUp.x,
          powerUp.y,
          powerUp.radius + 4,
          player.x,
          player.y,
          player.radius + 6,
        )
      ) {
        continue;
      }
      collected.add(powerUp.id);
      if (powerUp.kind === 'double') player.doubleTimer = DOUBLE_SHOT_DURATION;
      else player.shield = true;
      events.powerUpCollected = { kind: powerUp.kind, x: powerUp.x, y: powerUp.y };
    }
    if (collected.size > 0) {
      state.powerUps = state.powerUps.filter((powerUp) => !collected.has(powerUp.id));
    }
  }

  private damagePlayer(events: UpdateEvents, x: number, y: number): boolean {
    const state = this.state;
    const player = state.player;
    if (state.status !== 'playing' || player.invulnerable > 0) return false;

    if (player.shield) {
      player.shield = false;
      player.invulnerable = SHIELD_BREAK_INVULNERABLE;
      events.playerHit = {
        x,
        y,
        shielded: true,
        lives: state.lives,
        gameOver: false,
      };
      return true;
    }

    state.lives = Math.max(0, state.lives - 1);
    state.combo = 0;
    state.comboTimer = 0;
    player.invulnerable = INVULNERABLE_TIME;
    // Clear enemy fire after a hit so the player is not immediately hit again.
    state.bullets = state.bullets.filter((bullet) => bullet.friendly);
    const gameOver = state.lives <= 0;
    if (gameOver) state.status = 'game-over';
    events.playerHit = { x, y, shielded: false, lives: state.lives, gameOver };
    if (gameOver) events.gameOver = true;
    return true;
  }
}
