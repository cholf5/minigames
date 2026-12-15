import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  ARMORED_SPREAD_ANGLE,
  BULLET_SPEED,
  COMBO_WINDOW,
  DOUBLE_SHOT_DURATION,
  DOUBLE_SHOT_OFFSET,
  ENEMY_STATS,
  INVULNERABLE_TIME,
  MAX_COMBO_MULTIPLIER,
  MAX_FRAME_DT,
  PLAYER_MARGIN_BOTTOM,
  PLAYER_MARGIN_TOP,
  PLAYER_MARGIN_X,
  PLAYER_SPEED,
  PLAYER_START_X,
  PLAYER_START_Y,
  SHIELD_BREAK_INVULNERABLE,
  START_LIVES,
  WAVE_BREAK_TIME,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  SpaceShooterEngine,
  circlesOverlap,
  comboMultiplier,
  enemyBulletSpeed,
  generateWave,
  unlockedEnemyKinds,
  waveBonus,
  waveEnemyCount,
  waveFireRateMultiplier,
  waveSpeedMultiplier,
  type Enemy,
  type EnemyKind,
  type PowerUpKind,
  type UpdateEvents,
  type WaveEnemySpec,
} from './engine';

const STEP = 1 / 60;

function makeEnemy(overrides: Partial<Enemy> & { kind: EnemyKind; x: number; y: number }): Enemy {
  const stats = ENEMY_STATS[overrides.kind];
  return {
    id: 9000,
    baseX: overrides.x,
    speed: 0,
    hp: stats.hp,
    maxHp: stats.hp,
    radius: stats.radius,
    age: 0,
    phase: 0,
    hoverY: null,
    fireTimer: 0,
    fireInterval: 0,
    hitFlash: 0,
    points: stats.points,
    ...overrides,
  };
}

function startedEngine(seed = 7): SpaceShooterEngine {
  const engine = new SpaceShooterEngine({ rng: mulberry32(seed) });
  engine.start();
  return engine;
}

/** Keeps the current wave active without letting enemies interfere. */
function holdWave(engine: SpaceShooterEngine): void {
  const spec: WaveEnemySpec = { kind: 'drone', x: 300, delay: 9999, hoverY: null, phase: 0 };
  engine.state.spawnQueue = [{ delay: 9999, spec }];
}

function stepFor(
  engine: SpaceShooterEngine,
  seconds: number,
  onFrame?: (events: UpdateEvents) => void,
): void {
  const frames = Math.ceil(seconds / STEP);
  for (let index = 0; index < frames; index += 1) {
    const events = engine.update(STEP);
    onFrame?.(events);
  }
}

describe('wave generation and difficulty scaling', () => {
  it('increases enemy count per wave up to a cap', () => {
    expect(waveEnemyCount(1)).toBe(6);
    expect(waveEnemyCount(2)).toBe(8);
    expect(waveEnemyCount(5)).toBe(14);
    expect(waveEnemyCount(20)).toBe(24);
    expect(waveEnemyCount(99)).toBe(24);
    for (let wave = 1; wave < 12; wave += 1) {
      expect(waveEnemyCount(wave + 1)).toBeGreaterThanOrEqual(waveEnemyCount(wave));
    }
  });

  it('unlocks enemy kinds gradually', () => {
    expect(unlockedEnemyKinds(1)).toEqual(['drone']);
    expect(unlockedEnemyKinds(2)).toEqual(['drone', 'weaver']);
    expect(unlockedEnemyKinds(3)).toEqual(['drone', 'weaver', 'gunner']);
    expect(unlockedEnemyKinds(4)).toEqual(['drone', 'weaver', 'gunner', 'armored']);
    expect(unlockedEnemyKinds(9)).toEqual(['drone', 'weaver', 'gunner', 'armored']);
  });

  it('scales speed, fire rate and bullet speed per wave with caps', () => {
    expect(waveSpeedMultiplier(1)).toBe(1);
    expect(waveSpeedMultiplier(3)).toBeGreaterThan(waveSpeedMultiplier(2));
    expect(waveSpeedMultiplier(99)).toBe(2.1);
    expect(waveFireRateMultiplier(1)).toBe(1);
    expect(waveFireRateMultiplier(4)).toBeGreaterThan(waveFireRateMultiplier(3));
    expect(waveFireRateMultiplier(99)).toBe(2);
    expect(enemyBulletSpeed(1)).toBe(240);
    expect(enemyBulletSpeed(5)).toBeGreaterThan(enemyBulletSpeed(4));
    expect(enemyBulletSpeed(99)).toBe(430);
    expect(waveBonus(1)).toBe(100);
    expect(waveBonus(4)).toBe(400);
  });

  it('generates deterministic waves with the right kinds and bounds', () => {
    const wave1 = generateWave(1, mulberry32(1));
    expect(wave1).toHaveLength(6);
    expect(wave1.every((spec) => spec.kind === 'drone')).toBe(true);

    const wave2 = generateWave(2, mulberry32(2));
    expect(wave2).toHaveLength(8);
    expect(wave2.some((spec) => spec.kind === 'weaver')).toBe(true);
    expect(wave2.some((spec) => spec.kind === 'gunner')).toBe(false);

    const wave3 = generateWave(3, mulberry32(3));
    expect(wave3.some((spec) => spec.kind === 'gunner')).toBe(true);
    expect(wave3.some((spec) => spec.kind === 'armored')).toBe(false);

    const wave4 = generateWave(4, mulberry32(4));
    expect(wave4.some((spec) => spec.kind === 'armored')).toBe(true);
    expect(wave4.some((spec) => spec.kind === 'gunner')).toBe(true);
    expect(wave4.some((spec) => spec.kind === 'weaver')).toBe(true);

    expect(generateWave(4, mulberry32(4))).toEqual(wave4);

    for (let wave = 1; wave <= 10; wave += 1) {
      const specs = generateWave(wave, mulberry32(wave * 13));
      expect(specs).toHaveLength(waveEnemyCount(wave));
      for (const spec of specs) {
        expect(spec.x).toBeGreaterThanOrEqual(48);
        expect(spec.x).toBeLessThanOrEqual(WORLD_WIDTH - 48);
        expect(spec.delay).toBeGreaterThan(0);
        if (spec.kind === 'gunner') {
          expect(spec.hoverY).not.toBeNull();
        } else {
          expect(spec.hoverY).toBeNull();
        }
      }
    }
  });

  it('still guarantees every unlocked specialty with an extreme random source', () => {
    const high = generateWave(4, () => 0.99);
    expect(high.some((spec) => spec.kind === 'weaver')).toBe(true);
    expect(high.some((spec) => spec.kind === 'gunner')).toBe(true);
    expect(high.some((spec) => spec.kind === 'armored')).toBe(true);

    const low = generateWave(4, () => 0);
    expect(low.some((spec) => spec.kind === 'weaver')).toBe(true);
    expect(low.some((spec) => spec.kind === 'gunner')).toBe(true);
    expect(low.some((spec) => spec.kind === 'armored')).toBe(true);
  });

  it('computes combo multiplier with a cap', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBe(2);
    expect(comboMultiplier(MAX_COMBO_MULTIPLIER)).toBe(MAX_COMBO_MULTIPLIER);
    expect(comboMultiplier(12)).toBe(MAX_COMBO_MULTIPLIER);
  });

  it('detects circle overlap', () => {
    expect(circlesOverlap(0, 0, 5, 8, 0, 3)).toBe(true);
    expect(circlesOverlap(0, 0, 5, 8.1, 0, 3)).toBe(false);
    expect(circlesOverlap(10, 10, 4, 10, 10, 1)).toBe(true);
  });
});

describe('SpaceShooterEngine lifecycle', () => {
  it('starts on a ready screen and ignores updates until started', () => {
    const engine = new SpaceShooterEngine({ rng: mulberry32(1) });
    expect(engine.state.status).toBe('ready');
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.score).toBe(0);
    expect(engine.state.wave).toBe(1);
    expect(engine.state.player.x).toBe(PLAYER_START_X);
    expect(engine.state.player.y).toBe(PLAYER_START_Y);

    const events = engine.update(STEP);
    expect(events.shotFired).toBe(false);
    expect(engine.state.time).toBe(0);
    expect(engine.state.bullets).toHaveLength(0);
    expect(engine.state.spawnQueue).toHaveLength(0);
  });

  it('starts once, spawns the first wave, and restarts fresh after game over', () => {
    const engine = new SpaceShooterEngine({ rng: mulberry32(2) });
    expect(engine.start()).toBe(true);
    expect(engine.state.status).toBe('playing');
    expect(engine.start()).toBe(false);
    expect(engine.state.spawnQueue.length).toBe(waveEnemyCount(1));

    engine.state.score = 1234;
    engine.state.wave = 3;
    engine.state.lives = 0;
    engine.state.status = 'game-over';
    expect(engine.update(STEP).shotFired).toBe(false);

    expect(engine.restart()).toBe(true);
    expect(engine.state.status).toBe('playing');
    expect(engine.state.score).toBe(0);
    expect(engine.state.wave).toBe(1);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.player.x).toBe(PLAYER_START_X);
    expect(engine.state.bullets).toHaveLength(0);
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.state.spawnQueue.length).toBe(waveEnemyCount(1));

    engine.reset();
    expect(engine.state.status).toBe('ready');
  });

  it('spawns queued enemies as their delays elapse', () => {
    const engine = startedEngine();
    engine.state.spawnQueue = [
      {
        delay: 0.1,
        spec: { kind: 'drone', x: 200, delay: 0.1, hoverY: null, phase: 0 },
      },
    ];
    holdWave(engine);
    // holdWave replaced the queue; set a single short-delay entry instead.
    engine.state.spawnQueue[0]!.delay = 0.1;
    engine.state.spawnQueue[0]!.spec = {
      kind: 'drone',
      x: 200,
      delay: 0.1,
      hoverY: null,
      phase: 0,
    };
    stepFor(engine, 0.2);
    expect(engine.state.enemies).toHaveLength(1);
    expect(engine.state.enemies[0]!.kind).toBe('drone');
  });

  it('clamps large frame deltas', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.setMoveInput(1, 0);
    const startX = engine.state.player.x;
    engine.update(5);
    expect(engine.state.time).toBeCloseTo(MAX_FRAME_DT, 5);
    expect(engine.state.player.x - startX).toBeCloseTo(PLAYER_SPEED * MAX_FRAME_DT, 5);
  });
});

describe('player movement and auto-fire', () => {
  it('moves with keyboard input, normalizes diagonals and clamps to the field', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;

    engine.setMoveInput(1, 0);
    engine.update(0.05);
    expect(engine.state.player.x).toBeCloseTo(PLAYER_START_X + PLAYER_SPEED * 0.05, 5);

    engine.setMoveInput(0, -1);
    engine.update(0.05);
    expect(engine.state.player.y).toBeCloseTo(PLAYER_START_Y - PLAYER_SPEED * 0.05, 5);

    engine.setPlayerPosition(PLAYER_START_X, PLAYER_START_Y);
    engine.setMoveInput(1, 1);
    engine.update(0.05);
    const dx = engine.state.player.x - PLAYER_START_X;
    const dy = engine.state.player.y - PLAYER_START_Y;
    expect(dx).toBeCloseTo(dy, 6);
    expect(Math.hypot(dx, dy)).toBeCloseTo(PLAYER_SPEED * 0.05, 5);

    engine.setMoveInput(1, 0);
    for (let index = 0; index < 60; index += 1) engine.update(0.05);
    expect(engine.state.player.x).toBe(WORLD_WIDTH - PLAYER_MARGIN_X);

    engine.setMoveInput(-1, 0);
    for (let index = 0; index < 60; index += 1) engine.update(0.05);
    expect(engine.state.player.x).toBe(PLAYER_MARGIN_X);

    engine.setMoveInput(0, -1);
    for (let index = 0; index < 60; index += 1) engine.update(0.05);
    expect(engine.state.player.y).toBe(PLAYER_MARGIN_TOP);

    engine.setMoveInput(0, 1);
    for (let index = 0; index < 60; index += 1) engine.update(0.05);
    expect(engine.state.player.y).toBe(WORLD_HEIGHT - PLAYER_MARGIN_BOTTOM);
  });

  it('clamps direct pointer positions to the playfield', () => {
    const engine = startedEngine();
    engine.setPlayerPosition(-500, -500);
    expect(engine.state.player.x).toBe(PLAYER_MARGIN_X);
    expect(engine.state.player.y).toBe(PLAYER_MARGIN_TOP);
    engine.setPlayerPosition(9999, 9999);
    expect(engine.state.player.x).toBe(WORLD_WIDTH - PLAYER_MARGIN_X);
    expect(engine.state.player.y).toBe(WORLD_HEIGHT - PLAYER_MARGIN_BOTTOM);
  });

  it('auto-fires upward bullets and fires a double shot while boosted', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 0.02;
    let fired = 0;
    stepFor(engine, 0.4, (events) => {
      if (events.shotFired) fired += 1;
    });
    expect(fired).toBeGreaterThanOrEqual(2);
    const friendly = engine.state.bullets.filter((bullet) => bullet.friendly);
    expect(friendly.length).toBeGreaterThan(0);
    for (const bullet of friendly) {
      expect(bullet.vy).toBe(-BULLET_SPEED);
      expect(bullet.vx).toBe(0);
    }

    engine.state.bullets = [];
    const player = engine.state.player;
    player.doubleTimer = 5;
    player.fireCooldown = 0;
    const events = engine.update(STEP);
    expect(events.shotFired).toBe(true);
    const shots = engine.state.bullets.filter((bullet) => bullet.friendly);
    expect(shots).toHaveLength(2);
    expect(shots[0]!.x).toBeCloseTo(player.x - DOUBLE_SHOT_OFFSET, 5);
    expect(shots[1]!.x).toBeCloseTo(player.x + DOUBLE_SHOT_OFFSET, 5);
    expect(player.doubleTimer).toBeLessThan(5);
  });

  it('expires the double-shot boost after its duration', () => {
    const engine = startedEngine();
    holdWave(engine);
    const player = engine.state.player;
    player.fireCooldown = 999;
    player.doubleTimer = 0.1;
    stepFor(engine, 0.15);
    expect(player.doubleTimer).toBe(0);
    engine.state.bullets = [];
    player.fireCooldown = 0;
    engine.update(STEP);
    expect(engine.state.bullets.filter((bullet) => bullet.friendly)).toHaveLength(1);
  });
});

describe('enemy behaviours', () => {
  it('drones fly straight down', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.enemies.push(makeEnemy({ kind: 'drone', x: 300, y: 100, speed: 100 }));
    engine.update(0.05);
    expect(engine.state.enemies[0]!.y).toBeCloseTo(105, 5);
    expect(engine.state.enemies[0]!.x).toBe(300);
  });

  it('weavers oscillate horizontally while descending and stay in bounds', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.enemies.push(
      makeEnemy({ kind: 'weaver', x: 300, y: 100, baseX: 300, speed: 100, phase: 0 }),
    );
    engine.update(0.05);
    const enemy = engine.state.enemies[0]!;
    expect(enemy.y).toBeCloseTo(105, 5);
    expect(enemy.x).not.toBeCloseTo(300, 2);

    engine.state.enemies = [
      makeEnemy({ kind: 'weaver', x: 560, y: 100, baseX: 560, speed: 100, phase: Math.PI / 2 }),
    ];
    for (let index = 0; index < 40; index += 1) engine.update(0.05);
    const bounded = engine.state.enemies[0];
    if (bounded) {
      expect(bounded.x).toBeLessThanOrEqual(WORLD_WIDTH - 34);
      expect(bounded.x).toBeGreaterThanOrEqual(34);
    }
  });

  it('gunners descend to their hover height, sway and fire aimed shots', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.enemies.push(
      makeEnemy({
        kind: 'gunner',
        x: 200,
        baseX: 200,
        y: 100,
        speed: 100,
        hoverY: 130,
        fireTimer: 0.01,
        fireInterval: 1,
      }),
    );
    engine.update(0.05);
    // Still descending: no shot yet.
    expect(engine.state.enemies[0]!.y).toBeCloseTo(105, 5);
    expect(engine.state.bullets.filter((bullet) => !bullet.friendly)).toHaveLength(0);

    engine.state.enemies[0]!.y = 130;
    const events = engine.update(0.05);
    expect(engine.state.enemies[0]!.y).toBe(130);
    expect(events.enemyShotsFired).toBe(1);
    const shots = engine.state.bullets.filter((bullet) => !bullet.friendly);
    expect(shots).toHaveLength(1);
    const shot = shots[0]!;
    const player = engine.state.player;
    const gunnerX = engine.state.enemies[0]!.x;
    const dx = player.x - gunnerX;
    const dy = player.y - 130;
    const length = Math.hypot(dx, dy);
    expect(shot.vx).toBeCloseTo((dx / length) * enemyBulletSpeed(1), 3);
    expect(shot.vy).toBeCloseTo((dy / length) * enemyBulletSpeed(1), 3);
    expect(shot.vy).toBeGreaterThan(0);

    // Hover sway moves the gunner horizontally.
    stepFor(engine, 0.5);
    const gunner = engine.state.enemies.find((enemy) => enemy.kind === 'gunner');
    expect(gunner).toBeDefined();
    expect(gunner!.x).not.toBeCloseTo(gunnerX, 1);
  });

  it('armored cruisers take four hits and fire a three-way spread', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.enemies.push(
      makeEnemy({
        kind: 'armored',
        x: 300,
        y: 100,
        hp: ENEMY_STATS.armored.hp,
        maxHp: ENEMY_STATS.armored.hp,
        fireTimer: 0.01,
        fireInterval: 50,
      }),
    );
    const events = engine.update(0.05);
    expect(events.enemyShotsFired).toBe(3);
    const shots = engine.state.bullets.filter((bullet) => !bullet.friendly);
    expect(shots).toHaveLength(3);
    const speed = enemyBulletSpeed(1);
    const angles = shots.map((shot) => Math.atan2(shot.vx, shot.vy)).sort((a, b) => a - b);
    expect(angles[0]).toBeCloseTo(-ARMORED_SPREAD_ANGLE, 5);
    expect(angles[1]).toBeCloseTo(0, 5);
    expect(angles[2]).toBeCloseTo(ARMORED_SPREAD_ANGLE, 5);
    for (const shot of shots) {
      expect(Math.hypot(shot.vx, shot.vy)).toBeCloseTo(speed, 3);
    }
  });

  it('scales enemy speed and fire rate on later waves', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.wave = 6;
    engine.state.spawnQueue = [
      { delay: 0.01, spec: { kind: 'gunner', x: 300, delay: 0.01, hoverY: 150, phase: 0 } },
    ];
    engine.state.player.fireCooldown = 999;
    engine.update(0.05);
    const gunner = engine.state.enemies[0]!;
    expect(gunner.speed).toBeCloseTo(ENEMY_STATS.gunner.speed * waveSpeedMultiplier(6), 5);
    expect(gunner.fireInterval).toBeCloseTo(
      ENEMY_STATS.gunner.fireInterval / waveFireRateMultiplier(6),
      5,
    );
  });

  it('removes enemies that fly past the bottom of the field', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.enemies.push(
      makeEnemy({ kind: 'drone', x: 100, y: WORLD_HEIGHT + 60, speed: 100 }),
    );
    engine.update(0.05);
    expect(engine.state.enemies).toHaveLength(0);
  });
});

describe('combat, scoring and combos', () => {
  function placeBulletOn(engine: SpaceShooterEngine, enemy: Enemy): void {
    engine.state.bullets.push({
      id: 8000,
      x: enemy.x,
      y: enemy.y,
      vx: 0,
      vy: 0,
      radius: 4,
      damage: 1,
      friendly: true,
    });
  }

  it('damages enemies, destroys them and awards score with a combo multiplier', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;

    const drone = makeEnemy({ kind: 'drone', id: 1, x: 300, y: 200, hp: 1 });
    engine.state.enemies.push(drone);
    placeBulletOn(engine, drone);
    const first = engine.update(STEP);
    expect(first.enemiesDestroyed).toEqual([
      { kind: 'drone', x: 300, y: 200, points: 100, combo: 1 },
    ]);
    expect(engine.state.score).toBe(100);
    expect(engine.state.enemies).toHaveLength(0);

    const drone2 = makeEnemy({ kind: 'drone', id: 2, x: 300, y: 220, hp: 1 });
    engine.state.enemies.push(drone2);
    placeBulletOn(engine, drone2);
    const second = engine.update(STEP);
    expect(second.enemiesDestroyed[0]!.points).toBe(200);
    expect(second.enemiesDestroyed[0]!.combo).toBe(2);
    expect(engine.state.score).toBe(300);

    const drone3 = makeEnemy({ kind: 'drone', id: 3, x: 300, y: 240, hp: 1 });
    engine.state.enemies.push(drone3);
    placeBulletOn(engine, drone3);
    const third = engine.update(STEP);
    expect(third.enemiesDestroyed[0]!.points).toBe(300);
    expect(third.enemiesDestroyed[0]!.combo).toBe(3);
    expect(engine.state.score).toBe(600);
  });

  it('caps the combo multiplier at five', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.combo = 20;
    engine.state.comboTimer = COMBO_WINDOW;
    const drone = makeEnemy({ kind: 'drone', id: 1, x: 300, y: 200, hp: 1 });
    engine.state.enemies.push(drone);
    placeBulletOn(engine, drone);
    const events = engine.update(STEP);
    expect(events.enemiesDestroyed[0]!.points).toBe(100 * MAX_COMBO_MULTIPLIER);
    expect(events.enemiesDestroyed[0]!.combo).toBe(21);
    expect(engine.state.score).toBe(500);
  });

  it('resets the combo when the window expires', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    const first = makeEnemy({ kind: 'drone', id: 1, x: 300, y: 200, hp: 1 });
    engine.state.enemies.push(first);
    placeBulletOn(engine, first);
    engine.update(STEP);
    expect(engine.state.combo).toBe(1);

    stepFor(engine, COMBO_WINDOW + 0.1);
    expect(engine.state.combo).toBe(0);
    expect(engine.state.comboTimer).toBe(0);

    const next = makeEnemy({ kind: 'drone', id: 2, x: 300, y: 200, hp: 1 });
    engine.state.enemies.push(next);
    placeBulletOn(engine, next);
    const events = engine.update(STEP);
    expect(events.enemiesDestroyed[0]!.points).toBe(100);
    expect(events.enemiesDestroyed[0]!.combo).toBe(1);
  });

  it('reports damaged but surviving multi-hit enemies', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    const gunner = makeEnemy({
      kind: 'gunner',
      id: 1,
      x: 300,
      y: 200,
      hp: ENEMY_STATS.gunner.hp,
      maxHp: ENEMY_STATS.gunner.hp,
      hoverY: 200,
      fireInterval: 99,
      fireTimer: 99,
    });
    engine.state.enemies.push(gunner);
    placeBulletOn(engine, gunner);
    const first = engine.update(STEP);
    expect(first.enemiesDamaged).toHaveLength(1);
    expect(first.enemiesDamaged[0]).toMatchObject({ kind: 'gunner', hp: 1 });
    expect(first.enemiesDestroyed).toHaveLength(0);
    expect(engine.state.score).toBe(0);
    expect(engine.state.enemies[0]!.hp).toBe(1);

    placeBulletOn(engine, engine.state.enemies[0]!);
    const second = engine.update(STEP);
    expect(second.enemiesDestroyed[0]!.kind).toBe('gunner');
    expect(second.enemiesDestroyed[0]!.points).toBe(ENEMY_STATS.gunner.points);
    expect(engine.state.score).toBe(ENEMY_STATS.gunner.points);
  });

  it('clears a wave, awards a bonus and starts a tougher next wave after a break', () => {
    const engine = startedEngine();
    engine.state.spawnQueue = [];
    engine.state.player.fireCooldown = 999;
    const cleared = engine.update(STEP);
    expect(cleared.waveCleared).toEqual({ wave: 1, bonus: 100 });
    expect(engine.state.score).toBe(100);
    expect(engine.state.waveBreak).toBeGreaterThan(0);

    // No second clear event while waiting between waves.
    let startedWave: number | null = null;
    let extraClears = 0;
    stepFor(engine, WAVE_BREAK_TIME + 0.1, (events) => {
      if (events.waveStarted !== null) startedWave = events.waveStarted;
      if (events.waveCleared !== null) extraClears += 1;
    });
    expect(startedWave).toBe(2);
    expect(extraClears).toBe(0);
    expect(engine.state.wave).toBe(2);
    expect(engine.state.spawnQueue.length).toBe(waveEnemyCount(2));
    expect(engine.state.score).toBe(100);
  });
});

describe('damage, invulnerability, shields and power-ups', () => {
  function enemyBulletAt(x: number, y: number) {
    return { id: 7000, x, y, vx: 0, vy: 0, radius: 6, damage: 1, friendly: false };
  }

  it('loses a life on enemy fire and grants temporary invulnerability', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    holdWave(engine);
    engine.state.waveBreak = 0;
    const player = engine.state.player;

    engine.state.bullets.push(enemyBulletAt(player.x, player.y));
    engine.state.bullets.push(enemyBulletAt(player.x, player.y));
    const events = engine.update(STEP);
    expect(events.playerHit).toEqual({
      x: player.x,
      y: player.y,
      shielded: false,
      lives: START_LIVES - 1,
      gameOver: false,
    });
    expect(engine.state.lives).toBe(START_LIVES - 1);
    expect(player.invulnerable).toBeGreaterThan(0);
    expect(player.invulnerable).toBeLessThanOrEqual(INVULNERABLE_TIME);
    // Enemy fire is cleared after a hit.
    expect(engine.state.bullets.filter((bullet) => !bullet.friendly)).toHaveLength(0);

    // A bullet during invulnerability passes through without costing a life.
    engine.state.bullets.push(enemyBulletAt(player.x, player.y));
    const shieldedFrame = engine.update(STEP);
    expect(shieldedFrame.playerHit).toBeNull();
    expect(engine.state.lives).toBe(START_LIVES - 1);
    engine.state.bullets = [];

    stepFor(engine, INVULNERABLE_TIME);
    expect(player.invulnerable).toBe(0);
    engine.state.bullets.push(enemyBulletAt(player.x, player.y));
    const hitAgain = engine.update(STEP);
    expect(hitAgain.playerHit?.lives).toBe(START_LIVES - 2);
  });

  it('resets the combo when the player is hit', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    holdWave(engine);
    engine.state.combo = 4;
    engine.state.comboTimer = 2;
    engine.state.bullets.push(enemyBulletAt(engine.state.player.x, engine.state.player.y));
    engine.update(STEP);
    expect(engine.state.combo).toBe(0);
    expect(engine.state.comboTimer).toBe(0);
  });

  it('absorbs one hit with a shield without losing a life', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    const player = engine.state.player;
    player.shield = true;
    engine.state.bullets.push(enemyBulletAt(player.x, player.y));
    const events = engine.update(STEP);
    expect(events.playerHit?.shielded).toBe(true);
    expect(events.playerHit?.lives).toBe(START_LIVES);
    expect(player.shield).toBe(false);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(player.invulnerable).toBe(SHIELD_BREAK_INVULNERABLE);
    expect(engine.state.bullets.filter((bullet) => !bullet.friendly)).toHaveLength(0);
  });

  it('damages the player on ramming and removes the enemy without score', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    const player = engine.state.player;
    engine.state.enemies.push(
      makeEnemy({ kind: 'drone', id: 1, x: player.x, y: player.y, speed: 0 }),
    );
    const events = engine.update(STEP);
    expect(events.playerHit?.shielded).toBe(false);
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.state.score).toBe(0);
    expect(engine.state.lives).toBe(START_LIVES - 1);
  });

  it('ends the run when the last life is lost', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.lives = 1;
    engine.state.bullets.push(enemyBulletAt(engine.state.player.x, engine.state.player.y));
    const events = engine.update(STEP);
    expect(events.gameOver).toBe(true);
    expect(events.playerHit?.gameOver).toBe(true);
    expect(engine.state.lives).toBe(0);
    expect(engine.state.status).toBe('game-over');

    engine.state.player.fireCooldown = 0;
    const after = engine.update(STEP);
    expect(after.shotFired).toBe(false);
    expect(after.gameOver).toBe(false);
    expect(engine.state.bullets).toHaveLength(0);
  });

  it('collects double and shield power-ups', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    holdWave(engine);
    const player = engine.state.player;
    const collect = (kind: PowerUpKind) => {
      engine.state.powerUps.push({
        id: kind === 'double' ? 1 : 2,
        kind,
        x: player.x,
        y: player.y,
        vy: 0,
        radius: 15,
        age: 0,
      });
      return engine.update(STEP);
    };
    const first = collect('double');
    expect(first.powerUpCollected?.kind).toBe('double');
    expect(player.doubleTimer).toBe(DOUBLE_SHOT_DURATION);
    expect(engine.state.powerUps).toHaveLength(0);

    const second = collect('shield');
    expect(second.powerUpCollected?.kind).toBe('shield');
    expect(player.shield).toBe(true);
  });

  it('falls power-ups downward and removes them past the bottom', () => {
    const engine = startedEngine();
    holdWave(engine);
    engine.state.player.fireCooldown = 999;
    engine.state.powerUps.push({
      id: 1,
      kind: 'double',
      x: 50,
      y: WORLD_HEIGHT + 36,
      vy: 100,
      radius: 15,
      age: 0,
    });
    engine.update(0.05);
    expect(engine.state.powerUps).toHaveLength(0);
  });

  it('drops power-ups by chance and always from armored cruisers', () => {
    const lucky = new SpaceShooterEngine({ rng: () => 0 });
    lucky.start();
    holdWave(lucky);
    lucky.state.player.fireCooldown = 999;
    const drone = makeEnemy({ kind: 'drone', id: 1, x: 300, y: 200, hp: 1 });
    lucky.state.enemies.push(drone);
    lucky.state.bullets.push({
      id: 8000,
      x: 300,
      y: 200,
      vx: 0,
      vy: 0,
      radius: 4,
      damage: 1,
      friendly: true,
    });
    const luckyEvents = lucky.update(STEP);
    expect(luckyEvents.powerUpDropped?.kind).toBe('double');
    expect(lucky.state.powerUps).toHaveLength(1);

    const unlucky = new SpaceShooterEngine({ rng: () => 0.99 });
    unlucky.start();
    holdWave(unlucky);
    unlucky.state.player.fireCooldown = 999;
    const drone2 = makeEnemy({ kind: 'drone', id: 1, x: 300, y: 200, hp: 1 });
    unlucky.state.enemies.push(drone2);
    unlucky.state.bullets.push({
      id: 8000,
      x: 300,
      y: 200,
      vx: 0,
      vy: 0,
      radius: 4,
      damage: 1,
      friendly: true,
    });
    expect(unlucky.update(STEP).powerUpDropped).toBeNull();

    const armoredEngine = new SpaceShooterEngine({ rng: () => 0.99 });
    armoredEngine.start();
    holdWave(armoredEngine);
    armoredEngine.state.player.fireCooldown = 999;
    const armored = makeEnemy({
      kind: 'armored',
      id: 1,
      x: 300,
      y: 200,
      hp: 1,
      maxHp: ENEMY_STATS.armored.hp,
      fireInterval: 99,
      fireTimer: 99,
    });
    armoredEngine.state.enemies.push(armored);
    armoredEngine.state.bullets.push({
      id: 8000,
      x: 300,
      y: 200,
      vx: 0,
      vy: 0,
      radius: 4,
      damage: 1,
      friendly: true,
    });
    const armoredEvents = armoredEngine.update(STEP);
    expect(armoredEvents.powerUpDropped?.kind).toBe('shield');
    expect(armoredEngine.state.powerUps).toHaveLength(1);
  });
});
