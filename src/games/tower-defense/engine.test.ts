import { describe, expect, it } from 'vitest';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  BUILD_SLOTS,
  CORE_POINT,
  ENEMY_DEFINITIONS,
  ENEMY_KINDS,
  FIRST_PREP_TIME,
  GRID_COLS,
  GRID_ROWS,
  MAX_TOWER_LEVEL,
  PATH_LENGTH,
  PATH_POINTS,
  START_GOLD,
  START_LIVES,
  TOTAL_WAVES,
  TOWER_DEFINITIONS,
  TOWER_KINDS,
  WAVES,
  TowerDefenseEngine,
  gridCenter,
  isBuildSlot,
  isRouteCell,
  pointAtPathDistance,
  towerLevelStats,
  type Enemy,
  type Tower,
  type TowerDefenseEvents,
} from './engine';

function advance(engine: TowerDefenseEngine, seconds: number, step = 1 / 30): TowerDefenseEvents {
  const events: TowerDefenseEvents = {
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
  let elapsed = 0;
  while (elapsed < seconds) {
    const delta = Math.min(step, seconds - elapsed);
    const result = engine.update(delta);
    events.shots.push(...result.shots);
    events.impacts.push(...result.impacts);
    events.kills.push(...result.kills);
    events.leaks.push(...result.leaks);
    events.spawns.push(...result.spawns);
    if (result.waveStarted !== null) events.waveStarted = result.waveStarted;
    if (result.waveCleared) events.waveCleared = result.waveCleared;
    if (result.victory) events.victory = true;
    if (result.defeat) events.defeat = true;
    elapsed += delta;
    if (engine.state.status !== 'playing') break;
  }
  return events;
}

function firstTower(engine: TowerDefenseEngine): Tower {
  const [tower] = engine.state.towers;
  expect(tower).toBeDefined();
  return tower;
}

function firstEnemy(engine: TowerDefenseEngine): Enemy {
  const [enemy] = engine.state.enemies;
  expect(enemy).toBeDefined();
  return enemy;
}

describe('tower defense map', () => {
  it('uses an original board, route and 25 build plots', () => {
    expect(GRID_COLS).toBe(12);
    expect(GRID_ROWS).toBe(12);
    expect(BOARD_WIDTH).toBe(672);
    expect(BOARD_HEIGHT).toBe(672);
    expect(PATH_POINTS.length).toBeGreaterThanOrEqual(10);
    expect(PATH_LENGTH).toBeGreaterThan(2000);
    expect(BUILD_SLOTS).toHaveLength(25);
    expect(CORE_POINT).toEqual({ col: 11, row: 11 });
    expect(PATH_POINTS[PATH_POINTS.length - 1]).toEqual(gridCenter(11, 11));
  });

  it('keeps build plots in bounds, unique and off the enemy route', () => {
    const keys = new Set<string>();
    for (const slot of BUILD_SLOTS) {
      expect(slot.col).toBeGreaterThanOrEqual(0);
      expect(slot.col).toBeLessThan(GRID_COLS);
      expect(slot.row).toBeGreaterThanOrEqual(0);
      expect(slot.row).toBeLessThan(GRID_ROWS);
      const key = `${slot.col},${slot.row}`;
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      expect(isRouteCell(slot.col, slot.row)).toBe(false);
      expect(isBuildSlot(slot.col, slot.row)).toBe(true);
    }
    expect(isBuildSlot(0, 0)).toBe(false);
    expect(isRouteCell(0, 1)).toBe(true);
    expect(isRouteCell(10, 2)).toBe(true);
    expect(isRouteCell(10, 2)).toBe(true);
    expect(isRouteCell(11, 11)).toBe(true);
    expect(isRouteCell(11, 0)).toBe(false);
  });

  it('interpolates positions along the route', () => {
    const start = pointAtPathDistance(0);
    expect(start.x).toBe(gridCenter(0, 1).x);
    expect(start.y).toBe(gridCenter(0, 1).y);
    const halfway = pointAtPathDistance(PATH_LENGTH / 2);
    expect(Number.isFinite(halfway.x)).toBe(true);
    expect(Number.isFinite(halfway.y)).toBe(true);
    const end = pointAtPathDistance(PATH_LENGTH);
    expect(end.x).toBeCloseTo(gridCenter(11, 11).x);
    expect(end.y).toBeCloseTo(gridCenter(11, 11).y);
    expect(pointAtPathDistance(-100)).toEqual(start);
  });
});

describe('tower defense catalogue', () => {
  it('defines three towers with three upgrade levels', () => {
    expect(TOWER_KINDS).toEqual(['pulse', 'mortar', 'frost']);
    for (const kind of TOWER_KINDS) {
      const definition = TOWER_DEFINITIONS[kind];
      expect(definition.cost).toBeGreaterThan(0);
      expect(definition.levels).toHaveLength(MAX_TOWER_LEVEL);
      expect(definition.levels[MAX_TOWER_LEVEL - 1].upgradeCost).toBe(0);
      for (let index = 0; index < MAX_TOWER_LEVEL - 1; index += 1) {
        expect(definition.levels[index].upgradeCost).toBeGreaterThan(0);
        expect(definition.levels[index + 1].damage).toBeGreaterThan(
          definition.levels[index].damage,
        );
        expect(definition.levels[index + 1].range).toBeGreaterThanOrEqual(
          definition.levels[index].range,
        );
      }
    }
    // Splash and slow identities stay distinct.
    expect(TOWER_DEFINITIONS.mortar.levels[0].splashRadius).toBeGreaterThan(0);
    expect(TOWER_DEFINITIONS.frost.levels[0].slowFactor).toBeLessThan(1);
    expect(TOWER_DEFINITIONS.pulse.levels[0].splashRadius).toBe(0);
    expect(TOWER_DEFINITIONS.pulse.levels[0].slowFactor).toBe(1);
  });

  it('clamps level lookups', () => {
    expect(towerLevelStats('pulse', 0)).toBe(TOWER_DEFINITIONS.pulse.levels[0]);
    expect(towerLevelStats('pulse', 1)).toBe(TOWER_DEFINITIONS.pulse.levels[0]);
    expect(towerLevelStats('pulse', 9)).toBe(TOWER_DEFINITIONS.pulse.levels[2]);
  });

  it('defines ten waves including the final boss', () => {
    expect(WAVES).toHaveLength(TOTAL_WAVES);
    for (const wave of WAVES) {
      expect(wave.groups.length).toBeGreaterThan(0);
      for (const group of wave.groups) {
        expect(ENEMY_KINDS).toContain(group.kind);
        expect(group.count).toBeGreaterThan(0);
        expect(group.interval).toBeGreaterThan(0);
        expect(group.delay).toBeGreaterThanOrEqual(0);
      }
    }
    expect(WAVES[TOTAL_WAVES - 1].groups.some((group) => group.kind === 'boss')).toBe(true);
    for (const kind of ENEMY_KINDS) {
      expect(ENEMY_DEFINITIONS[kind].hp).toBeGreaterThan(0);
      expect(ENEMY_DEFINITIONS[kind].leakDamage).toBeGreaterThan(0);
    }
  });
});

describe('tower defense actions', () => {
  it('builds towers, refuses occupied plots and deducts gold', () => {
    const engine = new TowerDefenseEngine();
    expect(engine.state.gold).toBe(START_GOLD);
    expect(engine.buildTower(0, 0, 'pulse').ok).toBe(false);
    expect(engine.buildTower(0, 0, 'pulse').reason).toBe('invalid-slot');

    const built = engine.buildTower(1, 0, 'pulse');
    expect(built.ok).toBe(true);
    expect(built.gold).toBe(TOWER_DEFINITIONS.pulse.cost);
    expect(engine.state.gold).toBe(START_GOLD - TOWER_DEFINITIONS.pulse.cost);
    expect(engine.state.towers).toHaveLength(1);
    expect(firstTower(engine)).toMatchObject({ kind: 'pulse', level: 1, col: 1, row: 0 });
    expect(engine.state.selected).toEqual({ col: 1, row: 0 });
    expect(engine.towerAt(1, 0)?.kind).toBe('pulse');

    const occupied = engine.buildTower(1, 0, 'frost');
    expect(occupied).toMatchObject({ ok: false, reason: 'occupied' });
    expect(engine.state.towers).toHaveLength(1);
  });

  it('rejects builds and upgrades when gold is insufficient', () => {
    const engine = new TowerDefenseEngine();
    engine.state.gold = 10;
    expect(engine.buildTower(1, 0, 'mortar')).toMatchObject({ ok: false, reason: 'gold' });
    engine.state.gold = 0;
    expect(engine.upgradeTower(1, 0)).toMatchObject({ ok: false, reason: 'empty' });

    engine.state.gold = START_GOLD;
    engine.buildTower(1, 0, 'pulse');
    engine.state.gold = 1;
    expect(engine.upgradeTower(1, 0)).toMatchObject({ ok: false, reason: 'gold' });
    expect(firstTower(engine).level).toBe(1);
  });

  it('upgrades to max level, paying each upgrade cost', () => {
    const engine = new TowerDefenseEngine();
    engine.buildTower(1, 0, 'pulse');
    const first = engine.upgradeTower(1, 0);
    expect(first.ok).toBe(true);
    expect(first.gold).toBe(TOWER_DEFINITIONS.pulse.levels[0].upgradeCost);
    expect(firstTower(engine).level).toBe(2);
    expect(firstTower(engine).invested).toBe(
      TOWER_DEFINITIONS.pulse.cost + TOWER_DEFINITIONS.pulse.levels[0].upgradeCost,
    );
    const second = engine.upgradeTower(1, 0);
    expect(second.ok).toBe(true);
    expect(firstTower(engine).level).toBe(3);
    expect(engine.upgradeTower(1, 0)).toMatchObject({ ok: false, reason: 'max-level' });
  });

  it('sells a tower for a partial refund and clears its selection', () => {
    const engine = new TowerDefenseEngine();
    engine.buildTower(1, 0, 'pulse');
    engine.upgradeTower(1, 0);
    const invested = firstTower(engine).invested;
    const before = engine.state.gold;
    const sold = engine.sellTower(1, 0);
    expect(sold.ok).toBe(true);
    expect(sold.gold).toBe(Math.floor(invested * 0.7));
    expect(engine.state.gold).toBe(before + Math.floor(invested * 0.7));
    expect(engine.state.towers).toHaveLength(0);
    expect(engine.state.selected).toBeNull();
    expect(engine.sellTower(1, 0)).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('selects only valid build plots', () => {
    const engine = new TowerDefenseEngine();
    expect(engine.selectSlot(1, 0)).toBe(true);
    expect(engine.state.selected).toEqual({ col: 1, row: 0 });
    expect(engine.selectSlot(2, 2)).toBe(false);
    expect(engine.state.selected).toBeNull();
  });
});

describe('tower defense wave flow', () => {
  it('starts in prep and can manually start the first wave with a bonus', () => {
    const engine = new TowerDefenseEngine();
    expect(engine.state.phase).toBe('prep');
    expect(engine.state.prepTimer).toBe(FIRST_PREP_TIME);
    expect(engine.state.wave).toBe(1);

    const started = engine.startNextWave();
    expect(started.ok).toBe(true);
    expect(started.bonus).toBe(20);
    expect(engine.state.gold).toBe(START_GOLD + 20);
    expect(engine.state.phase).toBe('wave');
    expect(engine.state.spawnQueue).toHaveLength(8);
    expect(engine.startNextWave()).toMatchObject({ ok: false, reason: 'not-ready' });
  });

  it('auto-starts the next wave when the prep countdown expires', () => {
    const engine = new TowerDefenseEngine();
    const events = advance(engine, FIRST_PREP_TIME + 0.1);
    expect(events.waveStarted).toBe(1);
    expect(engine.state.phase).toBe('wave');
    expect(events.spawns.length).toBeGreaterThan(0);
  });

  it('spawns the first enemies of a wave at the portal', () => {
    const engine = new TowerDefenseEngine();
    engine.startNextWave();
    advance(engine, 0.05);
    expect(engine.state.enemies).toHaveLength(1);
    const enemy = firstEnemy(engine);
    expect(enemy.kind).toBe('drone');
    expect(enemy.distance).toBeLessThan(5);
    expect(enemy.x).toBeGreaterThanOrEqual(gridCenter(0, 1).x);
    expect(enemy.x).toBeLessThan(gridCenter(1, 1).x);
    expect(enemy.y).toBeCloseTo(gridCenter(0, 1).y);
  });

  it('moves enemies along the route and applies the 2x speed toggle', () => {
    const normal = new TowerDefenseEngine();
    normal.startNextWave();
    advance(normal, 2);
    const normalDistance = firstEnemy(normal).distance;

    const fast = new TowerDefenseEngine();
    fast.setSpeed(2);
    fast.startNextWave();
    advance(fast, 2);
    const fastDistance = firstEnemy(fast).distance;
    expect(fastDistance).toBeGreaterThan(normalDistance * 1.7);
    expect(fast.toggleSpeed()).toBe(1);
    expect(fast.toggleSpeed()).toBe(2);
  });

  it('leaks enemies past the core: lives drop and the wave still clears', () => {
    const engine = new TowerDefenseEngine();
    engine.startNextWave();
    const events = advance(engine, 55);
    expect(events.leaks.length).toBeGreaterThanOrEqual(8);
    expect(engine.state.lives).toBe(START_LIVES - 8);
    expect(engine.state.leaked).toBe(8);
    expect(events.waveCleared?.wave).toBe(1);
    expect(engine.state.phase).toBe('prep');
    expect(engine.state.wave).toBe(2);
  });
});

describe('tower defense combat', () => {
  it('towers acquire enemies, fire projectiles, kill them and pay gold', () => {
    const engine = new TowerDefenseEngine();
    engine.buildTower(1, 0, 'pulse');
    const goldAfterBuild = engine.state.gold;
    engine.startNextWave();
    const events = advance(engine, 12);
    expect(events.shots.length).toBeGreaterThan(3);
    expect(events.impacts.length).toBeGreaterThan(0);
    expect(events.kills.length).toBeGreaterThan(0);
    expect(engine.state.kills).toBeGreaterThan(0);
    expect(engine.state.gold).toBeGreaterThan(goldAfterBuild);
    expect(engine.state.score).toBeGreaterThan(0);
  });

  it('aims at the leading enemy inside range', () => {
    const engine = new TowerDefenseEngine();
    engine.buildTower(1, 0, 'pulse');
    engine.startNextWave();
    let matched = false;
    for (let frame = 0; frame < 300 && !matched; frame += 1) {
      const events = engine.update(1 / 30);
      if (events.shots.length === 0) continue;
      const lead = [...engine.state.enemies].sort((a, b) => b.distance - a.distance)[0];
      const shot = events.shots[0];
      if (lead && Math.hypot(shot.targetX - lead.x, shot.targetY - lead.y) < 8) {
        matched = true;
      }
    }
    expect(matched).toBe(true);
  });

  it('mortar splash impacts deal area damage and frost slows enemies', () => {
    const mortar = new TowerDefenseEngine();
    mortar.buildTower(1, 0, 'mortar');
    mortar.startNextWave();
    const mortarEvents = advance(mortar, 20);
    expect(mortarEvents.impacts.some((impact) => impact.splash)).toBe(true);
    expect(mortarEvents.kills.length).toBeGreaterThan(0);

    const frost = new TowerDefenseEngine();
    frost.buildTower(1, 0, 'frost');
    frost.startNextWave();
    advance(frost, 4);
    const slowed = frost.state.enemies.find((enemy) => enemy.slowTimer > 0);
    expect(slowed).toBeDefined();
    expect(slowed?.slowFactor).toBeLessThan(1);
  });
});

describe('tower defense end states', () => {
  it('loses when leaks exhaust every life', () => {
    const engine = new TowerDefenseEngine();
    let defeat = false;
    let elapsed = 0;
    while (elapsed < 600 && engine.state.status === 'playing') {
      const events = engine.update(1 / 30);
      if (events.defeat) defeat = true;
      elapsed += 1 / 30;
    }
    expect(defeat).toBe(true);
    expect(engine.state.status).toBe('lost');
    expect(engine.state.lives).toBe(0);
    expect(engine.state.leaked).toBeGreaterThan(0);
  });

  it('restarts with a fresh board, gold, lives and wave', () => {
    const engine = new TowerDefenseEngine();
    engine.buildTower(1, 0, 'pulse');
    engine.startNextWave();
    advance(engine, 10);
    engine.restart();
    expect(engine.state.gold).toBe(START_GOLD);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.wave).toBe(1);
    expect(engine.state.towers).toHaveLength(0);
    expect(engine.state.enemies).toHaveLength(0);
    expect(engine.state.status).toBe('playing');
    expect(engine.state.phase).toBe('prep');
  });

  it('can win all ten waves with a sensible build order', () => {
    const engine = new TowerDefenseEngine();
    const buildPlan: ReadonlyArray<{ col: number; row: number; kind: Tower['kind'] }> = [
      { col: 1, row: 0, kind: 'pulse' },
      { col: 4, row: 0, kind: 'pulse' },
      { col: 6, row: 2, kind: 'frost' },
      { col: 3, row: 4, kind: 'mortar' },
      { col: 7, row: 0, kind: 'pulse' },
      { col: 9, row: 2, kind: 'mortar' },
      { col: 8, row: 4, kind: 'pulse' },
      { col: 10, row: 6, kind: 'pulse' },
      { col: 4, row: 6, kind: 'frost' },
      { col: 3, row: 2, kind: 'mortar' },
      { col: 2, row: 8, kind: 'pulse' },
      { col: 3, row: 10, kind: 'mortar' },
    ];
    let planIndex = 0;
    let elapsed = 0;
    let lastWave = 0;

    while (elapsed < 1800 && engine.state.status === 'playing') {
      if (engine.state.phase === 'prep') {
        while (planIndex < buildPlan.length) {
          const next = buildPlan[planIndex];
          if (engine.buildTower(next.col, next.row, next.kind).ok) {
            planIndex += 1;
            continue;
          }
          break;
        }
        // Spend spare gold on upgrades, cheapest first.
        for (const tower of [...engine.state.towers].sort(
          (a, b) => a.level - b.level || a.id - b.id,
        )) {
          engine.upgradeTower(tower.col, tower.row);
        }
        engine.startNextWave();
      }
      engine.update(1 / 30);
      elapsed += 1 / 30;
      lastWave = engine.state.wave;
    }

    const summary = `wave ${lastWave}, score ${engine.state.score}, lives ${engine.state.lives}, leaks ${engine.state.leaked}, kills ${engine.state.kills}`;
    expect(engine.state.status, summary).toBe('won');
    expect(engine.state.wave).toBe(TOTAL_WAVES);
    expect(engine.state.kills).toBeGreaterThan(50);
    expect(engine.state.leaked).toBeLessThan(START_LIVES);
  });
});

describe('tower defense guards', () => {
  it('ignores non-positive and non-finite frame deltas', () => {
    const engine = new TowerDefenseEngine();
    engine.startNextWave();
    const before = engine.state.time;
    engine.update(0);
    engine.update(-1);
    engine.update(Number.NaN);
    expect(engine.state.time).toBe(before);
  });
});
