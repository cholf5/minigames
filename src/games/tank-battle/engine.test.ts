import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_BRICK_CELLS,
  BASE_CELLS,
  BASE_MAX_HP,
  BASE_RECT,
  BULLET_RADIUS,
  ENEMY_STATS,
  FIELD_COLS,
  FIELD_ROWS,
  FIELD_SIZE,
  MAX_FRAME_DT,
  PLAYER_MAX_BULLETS,
  PLAYER_SPEED,
  PLAYER_START_X,
  PLAYER_START_Y,
  START_LIVES,
  TANK_HALF,
  TANK_SIZE,
  TILE_SIZE,
  TankBattleEngine,
  WAVE_COUNT,
  circleTouchesRect,
  createEmptyField,
  createEnemyTank,
  createField,
  directionVector,
  enemyFireInterval,
  enemyKindForWave,
  isSolidTile,
  maxConcurrentEnemies,
  rectsOverlap,
  solidTileInRect,
  tankFitsAt,
  tankHitsSolid,
  waveBonus,
  waveEnemyCount,
  waveRoster,
  waveSpeedMultiplier,
  type Bullet,
  type Direction,
  type EnemyTank,
  type TileKind,
  type TankEvent,
} from './engine';

const STEP = 1 / 60;

function advance(engine: TankBattleEngine, seconds: number): TankEvent[] {
  const events: TankEvent[] = [];
  const frames = Math.max(1, Math.round(seconds / STEP));
  for (let index = 0; index < frames; index += 1) {
    events.push(...engine.update(STEP));
  }
  return events;
}

function startedEngine(seed = 7): TankBattleEngine {
  const engine = new TankBattleEngine({ rng: mulberry32(seed) });
  engine.start();
  return engine;
}

/** Keeps spawns pending (with a long timer) so a test never advances or ends the wave. */
function holdWave(engine: TankBattleEngine): void {
  engine.state.enemiesLeftToSpawn = 1;
  engine.state.spawnTimer = 9999;
}

function emptyField(): TileKind[][] {
  return createEmptyField();
}

function putBase(field: TileKind[][]): void {
  for (const cell of BASE_CELLS) field[cell.row][cell.col] = 'base';
}

function placePlayer(
  engine: TankBattleEngine,
  x = PLAYER_START_X,
  y = PLAYER_START_Y,
  dir: Direction = 'up',
): void {
  const player = engine.state.player;
  if (!player) throw new Error('expected a live player tank');
  player.x = x;
  player.y = y;
  player.dir = dir;
  player.shield = 0;
  player.fireCooldown = 0;
}

function freeze(enemy: EnemyTank): EnemyTank {
  enemy.speed = 0;
  enemy.shield = 0;
  enemy.fireCooldown = 9999;
  enemy.brain.decisionTimer = 9999;
  return enemy;
}

function addEnemy(
  engine: TankBattleEngine,
  kind: EnemyTank['kind'],
  x: number,
  y: number,
  dir: Direction = 'down',
): EnemyTank {
  const enemy = freeze(createEnemyTank(9000 + engine.state.enemies.length, kind, x, y));
  enemy.dir = dir;
  engine.state.enemies.push(enemy);
  return enemy;
}

function pushBullet(
  engine: TankBattleEngine,
  side: Bullet['side'],
  x: number,
  y: number,
  vx: number,
  vy: number,
  id = 9900,
): Bullet {
  const bullet: Bullet = {
    id,
    x,
    y,
    vx,
    vy,
    radius: BULLET_RADIUS,
    side,
    ownerId: 9990,
  };
  engine.state.bullets.push(bullet);
  return bullet;
}

function brickCount(field: readonly TileKind[][]): number {
  let count = 0;
  for (const row of field) {
    for (const tile of row) {
      if (tile === 'brick') count += 1;
    }
  }
  return count;
}

describe('battlefield layout', () => {
  it('builds a 13×13 battlefield with the core and its brick ring', () => {
    const field = createField(3, mulberry32(7));
    expect(field).toHaveLength(FIELD_ROWS);
    for (const row of field) expect(row).toHaveLength(FIELD_COLS);
    for (const cell of BASE_CELLS) expect(field[cell.row][cell.col]).toBe('base');
    for (const cell of BASE_BRICK_CELLS) {
      expect(field[cell.row][cell.col]).toBe('brick');
    }
    const kinds = new Set<TileKind>();
    for (const row of field) for (const tile of row) kinds.add(tile);
    for (const kind of kinds) {
      expect(['empty', 'brick', 'steel', 'grass', 'base']).toContain(kind);
    }
  });

  it('keeps the enemy gates and the player start clear', () => {
    for (let wave = 1; wave <= WAVE_COUNT; wave += 1) {
      for (const seed of [1, 2, 3, 9, 42]) {
        const field = createField(wave, mulberry32(seed));
        const gates: Array<[number, number]> = [
          [0, 0],
          [6, 0],
          [12, 0],
        ];
        for (const [col, row] of gates) {
          expect(field[row][col]).toBe('empty');
          expect(field[row + 1][col]).toBe('empty');
        }
        expect(tankFitsAt(field, PLAYER_START_X, PLAYER_START_Y, [], null)).toBe(true);
      }
    }
  });

  it('is deterministic for a seed and varies between waves', () => {
    const first = createField(2, mulberry32(123));
    const second = createField(2, mulberry32(123));
    expect(second).toEqual(first);
    expect(brickCount(createField(8, mulberry32(123)))).toBeGreaterThan(
      brickCount(createField(1, mulberry32(123))),
    );
    expect(createField(4, mulberry32(1))).not.toEqual(createField(4, mulberry32(2)));
  });

  it('reports solid tiles for bricks, steel and the core only', () => {
    expect(isSolidTile('brick')).toBe(true);
    expect(isSolidTile('steel')).toBe(true);
    expect(isSolidTile('base')).toBe(true);
    expect(isSolidTile('grass')).toBe(false);
    expect(isSolidTile('empty')).toBe(false);

    const field = emptyField();
    field[3][4] = 'steel';
    const hit = solidTileInRect(field, 4 * TILE_SIZE + 2, 3 * TILE_SIZE + 2, 8, 8);
    expect(hit).toEqual({ col: 4, row: 3, kind: 'steel' });
    expect(solidTileInRect(field, 2, 2, 8, 8)).toBeNull();
  });

  it('resolves rectangle and circle overlap with touching edges excluded', () => {
    expect(rectsOverlap(0, 0, 10, 10, 5, 5, 10, 10)).toBe(true);
    expect(rectsOverlap(0, 0, 10, 10, 10, 0, 10, 10)).toBe(false);
    expect(circleTouchesRect(0, 0, 4, 0, 0, 10, 10)).toBe(true);
    expect(circleTouchesRect(-4, 5, 4, 0, 0, 10, 10)).toBe(true);
    expect(circleTouchesRect(-9, 5, 4, 0, 0, 10, 10)).toBe(false);
  });
});

describe('wave pacing', () => {
  it('keeps enemy counts, concurrency and speed rising with caps', () => {
    expect(waveEnemyCount(1)).toBe(4);
    expect(waveEnemyCount(2)).toBe(4);
    expect(waveEnemyCount(3)).toBe(5);
    expect(waveEnemyCount(8)).toBe(7);
    expect(waveEnemyCount(99)).toBe(10);
    expect(waveEnemyCount(Number.NaN)).toBe(4);
    for (let wave = 1; wave < WAVE_COUNT; wave += 1) {
      expect(waveEnemyCount(wave + 1)).toBeGreaterThanOrEqual(waveEnemyCount(wave));
      expect(maxConcurrentEnemies(wave + 1)).toBeGreaterThanOrEqual(maxConcurrentEnemies(wave));
      expect(waveSpeedMultiplier(wave + 1)).toBeGreaterThanOrEqual(waveSpeedMultiplier(wave));
      expect(enemyFireInterval('grunt', wave + 1)).toBeLessThanOrEqual(
        enemyFireInterval('grunt', wave),
      );
    }
    expect(maxConcurrentEnemies(1)).toBe(2);
    expect(maxConcurrentEnemies(4)).toBe(3);
    expect(maxConcurrentEnemies(7)).toBe(4);
    expect(maxConcurrentEnemies(99)).toBe(4);
    expect(waveSpeedMultiplier(1)).toBe(1);
    expect(waveSpeedMultiplier(99)).toBeCloseTo(1.45, 6);
    expect(enemyFireInterval('grunt', 99)).toBeCloseTo(ENEMY_STATS.grunt.fireInterval * 0.65, 6);
    expect(waveBonus(3)).toBe(360);
  });

  it('mixes scouts, grunts and heavies deterministically', () => {
    expect(enemyKindForWave(1, () => 0)).toBe('grunt');
    expect(enemyKindForWave(2, () => 0.1)).toBe('scout');
    expect(enemyKindForWave(2, () => 0.9)).toBe('grunt');
    expect(enemyKindForWave(8, () => 0)).toBe('heavy');
    expect(enemyKindForWave(8, () => 0.5)).toBe('scout');
    expect(enemyKindForWave(8, () => 0.9)).toBe('grunt');
    const roster = waveRoster(5, mulberry32(3));
    expect(roster).toHaveLength(waveEnemyCount(5));
    for (const kind of roster) expect(['scout', 'grunt', 'heavy']).toContain(kind);
    expect(directionVector('left')).toEqual({ x: -1, y: 0 });
  });
});

describe('run lifecycle', () => {
  it('starts idle, plays, pauses and restarts', () => {
    const engine = new TankBattleEngine({ rng: mulberry32(1) });
    expect(engine.status).toBe('idle');
    expect(engine.state.player).not.toBeNull();
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.baseHp).toBe(BASE_MAX_HP);

    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.state.player?.shield).toBeGreaterThan(0);
    expect(engine.start()).toBe(false);

    engine.setMoveDirection('up');
    advance(engine, 0.2);
    const movedY = engine.state.player!.y;
    expect(movedY).toBeLessThan(PLAYER_START_Y);

    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    const pausedY = engine.state.player!.y;
    expect(engine.update(STEP)).toEqual([]);
    advance(engine, 0.5);
    expect(engine.state.player!.y).toBe(pausedY);
    expect(engine.state.time).toBeLessThan(0.5);

    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('playing');

    engine.state.score = 777;
    engine.restart();
    expect(engine.status).toBe('playing');
    expect(engine.state.score).toBe(0);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.wave).toBe(1);
  });

  it('clamps oversized frame deltas', () => {
    const engine = startedEngine(4);
    engine.state.field = emptyField();
    holdWave(engine);
    engine.setMoveDirection('up');
    engine.update(10);
    const travelled = PLAYER_START_Y - engine.state.player!.y;
    expect(travelled).toBeGreaterThan(0);
    expect(travelled).toBeLessThanOrEqual(MAX_FRAME_DT * PLAYER_SPEED + 0.01);
  });
});

describe('player movement and walls', () => {
  it('drives in four directions and updates its barrel', () => {
    const engine = startedEngine(5);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine);

    engine.setMoveDirection('up');
    advance(engine, 0.5);
    expect(engine.state.player!.dir).toBe('up');
    expect(engine.state.player!.x).toBeCloseTo(PLAYER_START_X, 4);
    expect(engine.state.player!.y).toBeCloseTo(PLAYER_START_Y - PLAYER_SPEED * 0.5, 1);

    engine.setMoveDirection('left');
    advance(engine, 0.5);
    expect(engine.state.player!.dir).toBe('left');
    expect(engine.state.player!.x).toBeLessThan(PLAYER_START_X);
  });

  it('stops at the field edge', () => {
    const engine = startedEngine(6);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine);
    engine.setMoveDirection('left');
    advance(engine, 3);
    expect(engine.state.player!.x).toBeGreaterThanOrEqual(TANK_HALF);
    expect(engine.state.player!.x).toBeLessThanOrEqual(TANK_HALF + 1.5);
  });

  it('is blocked by brick walls but can turn in place', () => {
    const engine = startedEngine(6);
    const field = emptyField();
    field[12][5] = 'brick';
    engine.state.field = field;
    holdWave(engine);
    placePlayer(engine);

    engine.setMoveDirection('right');
    advance(engine, 1);
    const rightEdgeX = engine.state.player!.x;
    expect(rightEdgeX).toBeLessThanOrEqual(5 * TILE_SIZE - TANK_HALF + 0.01);
    expect(rightEdgeX).toBeGreaterThan(5 * TILE_SIZE - TANK_HALF - 2);
    expect(engine.state.player!.dir).toBe('right');
  });

  it('cannot drive through another tank', () => {
    const engine = startedEngine(6);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine);
    addEnemy(engine, 'grunt', 216, 500);

    engine.setMoveDirection('up');
    advance(engine, 1.5);
    const player = engine.state.player!;
    expect(player.y).toBeGreaterThanOrEqual(500 + TANK_SIZE - 0.01);
    expect(player.y).toBeLessThan(500 + TANK_SIZE + 2);
  });

  it('gently aligns with the corridor centre when turning', () => {
    const engine = startedEngine(6);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 596);

    engine.setMoveDirection('right');
    advance(engine, STEP * 2);
    expect(engine.state.player!.y).toBeCloseTo(600, 6);
    expect(engine.state.player!.dir).toBe('right');
  });
});

describe('shooting and projectiles', () => {
  it('fires on a cooldown and caps live player rounds', () => {
    const engine = startedEngine(8);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine);

    engine.setFiring(true);
    const firstEvents = advance(engine, STEP * 2);
    expect(firstEvents.filter((event) => event.type === 'shot')).toHaveLength(1);
    expect(engine.state.player!.fireCooldown).toBeGreaterThan(0);

    for (let frame = 0; frame < 40; frame += 1) {
      engine.update(STEP);
      const live = engine.state.bullets.filter((bullet) => bullet.side === 'player');
      expect(live.length).toBeLessThanOrEqual(PLAYER_MAX_BULLETS);
    }
    engine.setFiring(false);
    advance(engine, 1.6);
    expect(engine.state.bullets).toHaveLength(0);
  });

  it('destroys a brick block with one round', () => {
    const engine = startedEngine(9);
    const field = emptyField();
    field[12][5] = 'brick';
    engine.state.field = field;
    holdWave(engine);
    placePlayer(engine);

    engine.setMoveDirection('right');
    engine.setFiring(true);
    const events = advance(engine, 0.4);
    const hit = events.find((event) => event.type === 'brick-destroyed');
    expect(hit).toMatchObject({ type: 'brick-destroyed', col: 5, row: 12 });
    expect(engine.state.field[12][5]).toBe('empty');
  });

  it('cannot break steel walls', () => {
    const engine = startedEngine(9);
    const field = emptyField();
    field[12][5] = 'steel';
    engine.state.field = field;
    holdWave(engine);
    placePlayer(engine, PLAYER_START_X, PLAYER_START_Y, 'right');

    engine.setFiring(true);
    const events = advance(engine, 0.4);
    expect(events.some((event) => event.type === 'steel-hit')).toBe(true);
    expect(engine.state.field[12][5]).toBe('steel');
  });

  it('lets the core absorb player rounds without damage', () => {
    const engine = startedEngine(9);
    const field = emptyField();
    putBase(field);
    engine.state.field = field;
    holdWave(engine);
    placePlayer(engine, PLAYER_START_X, PLAYER_START_Y, 'right');
    const baseHp = engine.state.baseHp;

    engine.setFiring(true);
    const events = advance(engine, 0.6);
    expect(events.some((event) => event.type === 'base-hit')).toBe(false);
    expect(engine.state.baseHp).toBe(baseHp);
  });

  it('damages and destroys enemy tanks for points', () => {
    const engine = startedEngine(10);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 500);
    addEnemy(engine, 'grunt', 216, 400);

    engine.setFiring(true);
    const events = advance(engine, 0.4);
    const destroyed = events.find((event) => event.type === 'enemy-destroyed');
    expect(destroyed).toMatchObject({
      type: 'enemy-destroyed',
      kind: 'grunt',
      points: ENEMY_STATS.grunt.points,
    });
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.score).toBe(ENEMY_STATS.grunt.points);
    expect(engine.state.kills).toBe(1);
  });

  it('requires two hits to break a heavy tank', () => {
    const engine = startedEngine(10);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 500);
    const heavy = addEnemy(engine, 'heavy', 216, 400);
    heavy.maxHp = 2;

    engine.setFiring(true);
    const first = advance(engine, 0.25);
    expect(first.some((event) => event.type === 'enemy-hit')).toBe(true);
    expect(heavy.hp).toBe(1);
    expect(engine.state.enemies).toHaveLength(1);

    const second = advance(engine, 0.6);
    expect(second.some((event) => event.type === 'enemy-destroyed')).toBe(true);
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.score).toBe(ENEMY_STATS.heavy.points);
  });

  it('cancels opposing rounds that collide', () => {
    const engine = startedEngine(12);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 60, 60);

    pushBullet(engine, 'player', 216, 420, 0, -470);
    pushBullet(engine, 'enemy', 216, 400, 0, 330, 9901);
    const events = advance(engine, 0.05);
    expect(events.some((event) => event.type === 'clash')).toBe(true);
    expect(engine.state.bullets).toHaveLength(0);
  });
});

describe('damage, respawn and defense', () => {
  it('costs a life and respawns with a shield after an enemy round lands', () => {
    const engine = startedEngine(13);
    const field = emptyField();
    putBase(field);
    engine.state.field = field;
    holdWave(engine);
    placePlayer(engine, 216, 500);

    pushBullet(engine, 'enemy', 216, 420, 0, 330);
    const events = advance(engine, 0.4);
    expect(events.some((event) => event.type === 'player-hit')).toBe(true);
    expect(engine.state.lives).toBe(START_LIVES - 1);
    expect(engine.state.player).toBeNull();

    const respawn = advance(engine, 1.4);
    expect(respawn.some((event) => event.type === 'player-respawn')).toBe(true);
    expect(engine.state.player).not.toBeNull();
    expect(engine.state.player!.shield).toBeGreaterThan(0);
  });

  it('blocks enemy rounds with the spawn shield', () => {
    const engine = startedEngine(13);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 500);
    engine.state.player!.shield = 1;

    pushBullet(engine, 'enemy', 216, 460, 0, 330);
    const events = advance(engine, 0.3);
    expect(events.some((event) => event.type === 'shield-block')).toBe(true);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.player).not.toBeNull();
  });

  it('ends the run when the last tank is destroyed', () => {
    const engine = startedEngine(14);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 500);
    engine.state.lives = 1;

    pushBullet(engine, 'enemy', 216, 460, 0, 330);
    const events = advance(engine, 0.3);
    const over = events.find((event) => event.type === 'game-over');
    expect(over).toMatchObject({ type: 'game-over', outcome: 'defeat' });
    expect(engine.status).toBe('finished');
    expect(engine.state.outcome).toBe('defeat');
  });

  it('loses when the core is destroyed by enemy fire', () => {
    const engine = startedEngine(15);
    const field = emptyField();
    putBase(field);
    engine.state.field = field;
    holdWave(engine);
    engine.state.baseHp = 1;
    placePlayer(engine, 60, 60);

    pushBullet(engine, 'enemy', 336, 500, 0, 330);
    const events = advance(engine, 0.2);
    const hit = events.find((event) => event.type === 'base-hit');
    expect(hit).toMatchObject({ type: 'base-hit', hp: 0 });
    expect(events.some((event) => event.type === 'game-over' && event.outcome === 'defeat')).toBe(
      true,
    );
    expect(engine.status).toBe('finished');
  });

  it('loses a core point when an enemy tank breaches it', () => {
    const engine = startedEngine(16);
    const field = emptyField();
    putBase(field);
    engine.state.field = field;
    holdWave(engine);
    engine.state.baseHp = 2;
    const enemy = addEnemy(engine, 'grunt', 336, 470, 'down');
    enemy.speed = 120;

    const events = advance(engine, 0.4);
    expect(events.some((event) => event.type === 'base-breach')).toBe(true);
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.state.baseHp).toBe(1);
  });

  it('keeps the enemy core breach fatal at one point', () => {
    const engine = startedEngine(16);
    const field = emptyField();
    putBase(field);
    engine.state.field = field;
    holdWave(engine);
    engine.state.baseHp = 1;
    const enemy = addEnemy(engine, 'grunt', 336, 470, 'down');
    enemy.speed = 120;

    const events = advance(engine, 0.4);
    expect(events.some((event) => event.type === 'game-over' && event.outcome === 'defeat')).toBe(
      true,
    );
    expect(engine.status).toBe('finished');
  });
});

describe('waves', () => {
  it('clears a wave, repairs the core and starts the next one', () => {
    const engine = startedEngine(17);
    const state = engine.state;
    state.enemiesLeftToSpawn = 0;
    state.enemies = [];
    state.baseHp = 2;
    state.score = 50;

    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'wave-clear' && event.wave === 1)).toBe(true);
    expect(events.some((event) => event.type === 'wave-start' && event.wave === 2)).toBe(true);
    expect(state.wave).toBe(2);
    expect(state.baseHp).toBe(3);
    expect(state.score).toBe(50 + waveBonus(1));
    expect(state.enemiesLeftToSpawn).toBe(waveEnemyCount(2));
    expect(state.player!.x).toBeCloseTo(PLAYER_START_X, 6);
    expect(state.player!.y).toBeCloseTo(PLAYER_START_Y, 6);
    expect(state.player!.shield).toBeGreaterThan(0);
  });

  it('wins after the last wave is cleared', () => {
    const engine = startedEngine(18);
    const state = engine.state;
    state.wave = WAVE_COUNT;
    state.enemiesLeftToSpawn = 0;
    state.enemies = [];

    const events = engine.update(STEP);
    const over = events.find((event) => event.type === 'game-over');
    expect(over).toMatchObject({ type: 'game-over', outcome: 'victory' });
    expect(engine.status).toBe('finished');
    expect(engine.state.outcome).toBe('victory');
    expect(engine.summary().outcome).toBe('victory');
  });

  it('spawns enemies from the top gates within the concurrency cap', () => {
    const engine = startedEngine(19);
    let spawned = 0;
    let peakAlive = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      const events = engine.update(STEP);
      spawned += events.filter((event) => event.type === 'enemy-spawn').length;
      peakAlive = Math.max(peakAlive, engine.state.enemies.length);
      for (const enemy of engine.state.enemies) {
        expect(Number.isFinite(enemy.x) && Number.isFinite(enemy.y)).toBe(true);
        expect(enemy.x).toBeGreaterThanOrEqual(TANK_HALF - 0.01);
        expect(enemy.x).toBeLessThanOrEqual(FIELD_SIZE - TANK_HALF + 0.01);
        expect(enemy.y).toBeGreaterThanOrEqual(TANK_HALF - 0.01);
        expect(enemy.y).toBeLessThanOrEqual(FIELD_SIZE - TANK_HALF + 0.01);
        expect(tankHitsSolid(engine.state.field, enemy.x, enemy.y)).toBe(false);
        expect(['up', 'down', 'left', 'right']).toContain(enemy.dir);
      }
      if (engine.status !== 'playing') break;
    }
    expect(spawned).toBeGreaterThan(0);
    expect(spawned).toBeLessThanOrEqual(waveEnemyCount(1));
    expect(peakAlive).toBeLessThanOrEqual(maxConcurrentEnemies(1));
    expect(engine.state.enemiesLeftToSpawn).toBeLessThan(waveEnemyCount(1));
  });

  it('has enemies fire when aligned with the player or the core', () => {
    const engine = startedEngine(20);
    engine.state.field = emptyField();
    holdWave(engine);
    placePlayer(engine, 216, 500);
    const enemy = addEnemy(engine, 'grunt', 216, 300, 'down');
    enemy.fireCooldown = 0;

    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'shot' && event.side === 'enemy')).toBe(true);
    expect(engine.state.bullets.some((bullet) => bullet.side === 'enemy')).toBe(true);
  });
});

describe('base placement', () => {
  it('keeps the core rect anchored to the bottom centre', () => {
    expect(BASE_RECT.x).toBe(6 * TILE_SIZE);
    expect(BASE_RECT.y).toBe(11 * TILE_SIZE);
    expect(BASE_RECT.y + BASE_RECT.h).toBe(FIELD_SIZE);
    expect(Math.abs(BASE_RECT.x + BASE_RECT.w / 2 - FIELD_SIZE / 2)).toBeLessThanOrEqual(TILE_SIZE);
  });
});
