import { describe, expect, it } from 'vitest';
import { LEVELS, validateLevelDefinition, type LevelDefinition } from './levels';
import {
  GRAVITY,
  MAX_LIVES,
  MAX_RUN_SPEED,
  PixelJumpEngine,
  TILE,
  compileLevel,
  createProgress,
  recordLevelClear,
  sanitizeProgress,
  type PixelJumpEvent,
  type PixelJumpProgress,
} from './engine';

function arena(overrides: Partial<LevelDefinition> = {}): LevelDefinition {
  return {
    id: 'test-level',
    name: '测试关',
    width: 40,
    spawn: { x: 2, y: 16 },
    goal: { x: 36, y: 15 },
    solids: [[0, 16, 40, 2]],
    spikes: [],
    coins: [],
    enemies: [],
    checkpoints: [],
    ...overrides,
  };
}

function makeEngine(
  level: LevelDefinition = arena(),
  options: { progress?: unknown; levelIndex?: number } = {},
): PixelJumpEngine {
  return new PixelJumpEngine({ levels: [level], ...options });
}

function advance(engine: PixelJumpEngine, seconds: number, step = 1 / 120): PixelJumpEvent[] {
  const events: PixelJumpEvent[] = [];
  let remaining = seconds;
  while (remaining > 1e-6) {
    const dt = Math.min(step, remaining);
    events.push(...engine.update(dt));
    remaining -= dt;
  }
  return events;
}

function runJump(engine: PixelJumpEngine, doubleJump = false): number {
  const player = engine.state.player;
  const groundFeet = player.y + player.h;
  engine.pressJump();
  let peakRise = 0;
  let elapsed = 0;
  const step = 1 / 120;
  while (elapsed < 0.9) {
    if (doubleJump && elapsed >= 0.24 && elapsed - step < 0.24) engine.pressJump();
    adminAdvance(engine, step);
    elapsed += step;
    const feet = engine.state.player.y + engine.state.player.h;
    peakRise = Math.max(peakRise, groundFeet - feet);
  }
  return peakRise;
}

function adminAdvance(engine: PixelJumpEngine, seconds: number): void {
  engine.update(seconds);
}

function placePlayer(engine: PixelJumpEngine, x: number, y: number): void {
  const player = engine.state.player;
  player.x = x;
  player.y = y;
  player.vx = 0;
  player.vy = 0;
  player.onGround = false;
  player.invulnerable = 0;
}

describe('pixel jump levels', () => {
  it('ships 6..8 original levels with unique ids and valid structure', () => {
    expect(LEVELS.length).toBeGreaterThanOrEqual(6);
    expect(LEVELS.length).toBeLessThanOrEqual(8);
    const ids = LEVELS.map((level) => level.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const level of LEVELS) {
      expect(validateLevelDefinition(level)).toEqual([]);
      expect(level.spawn.y).toBe(16);
      expect(level.coins?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('reports broken level data', () => {
    const invalidId = arena({ id: 'Bad_Id' });
    expect(validateLevelDefinition(invalidId).some((message) => message.includes('id'))).toBe(true);

    const floatingSpawn = arena({ spawn: { x: 2, y: 15 } });
    expect(
      validateLevelDefinition(floatingSpawn).some((message) => message.includes('出生点')),
    ).toBe(true);

    const buriedGoal = arena({ goal: { x: 36, y: 16 } });
    expect(validateLevelDefinition(buriedGoal).some((message) => message.includes('终点'))).toBe(
      true,
    );
  });

  it('keeps every spike free of low ceilings so jumps are never blocked', () => {
    for (const level of LEVELS) {
      const runtime = compileLevel(level);
      const solidAt = (col: number, row: number): boolean => {
        if (col < 0 || col >= runtime.width || row < 0 || row >= runtime.height) return false;
        return runtime.solid[row * runtime.width + col] === 1;
      };
      for (const spike of runtime.spikes) {
        const col = spike.x / TILE;
        const row = spike.y / TILE;
        for (let above = 1; above <= 2; above += 1) {
          for (let offset = -1; offset <= 1; offset += 1) {
            expect(
              solidAt(col + offset, row - above),
              `${level.id} 的尖刺 (${col}, ${row}) 上方被砖块阻挡`,
            ).toBe(false);
          }
        }
      }
      expect(runtime.spikes.length).toBeGreaterThan(0);
    }
  });

  it('compiles tiles, spikes, coins and enemies into world coordinates', () => {
    const level = arena({
      spikes: [[10, 15, 2, 1]],
      coins: [
        [4, 15],
        [5, 15],
      ],
      enemies: [{ x: 12, y: 16, dir: 1, speed: 40 }],
      checkpoints: [[8, 16]],
    });
    const runtime = compileLevel(level);
    expect(runtime.width).toBe(40);
    expect(runtime.heightPx).toBe(18 * TILE);
    expect(runtime.solid[16 * 40]).toBe(1);
    expect(runtime.coinTotal).toBe(2);
    expect(runtime.spikes).toHaveLength(2);
    expect(runtime.spikes[0]!.hit.y).toBeGreaterThan(15 * TILE);
    expect(runtime.enemies[0]!.x).toBe(12 * TILE + (TILE - 26) / 2);
    expect(runtime.goal.zone.y).toBe(14 * TILE);
    expect(runtime.spawn.feetY).toBe(16 * TILE);
    expect(runtime.checkpoints[0]!.feetX).toBe(8.5 * TILE);
  });
});

describe('player physics', () => {
  it('falls under gravity and lands on the ground', () => {
    const engine = makeEngine();
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 100, 200);
    advance(engine, 1.2);
    expect(player.onGround).toBe(true);
    expect(player.y + player.h).toBeCloseTo(16 * TILE, 3);
  });

  it('jumps to roughly three tiles and comes back down', () => {
    const engine = makeEngine();
    engine.start();
    const rise = runJump(engine);
    expect(rise).toBeGreaterThan(80);
    expect(rise).toBeLessThan(160);
    expect(engine.state.player.onGround).toBe(true);
  });

  it('supports variable jump height by releasing early', () => {
    const full = makeEngine();
    full.start();
    const fullRise = runJump(full);

    const short = makeEngine();
    short.start();
    short.pressJump();
    advance(short, 0.1);
    short.releaseJump();
    let rise = 0;
    const groundFeet = 16 * TILE;
    for (let elapsed = 0.1; elapsed < 0.9; elapsed += 1 / 120) {
      advance(short, 1 / 120);
      rise = Math.max(rise, groundFeet - (short.state.player.y + short.state.player.h));
    }
    expect(rise).toBeLessThan(fullRise - 12);
  });

  it('allows one extra air jump and no more', () => {
    const single = makeEngine();
    single.start();
    const singleRise = runJump(single);

    const double = makeEngine();
    double.start();
    const doubleRise = runJump(double, true);
    expect(doubleRise).toBeGreaterThan(singleRise + 30);

    const engine = makeEngine();
    engine.start();
    engine.pressJump();
    advance(engine, 0.2);
    engine.pressJump();
    advance(engine, 0.05);
    expect(engine.state.player.jumpsUsed).toBe(2);
    engine.pressJump();
    advance(engine, 0.05);
    expect(engine.state.player.jumpsUsed).toBe(2);
  });

  it('accelerates, caps speed and slows down with friction', () => {
    const engine = makeEngine();
    engine.start();
    const player = engine.state.player;
    engine.setInput(false, true);
    advance(engine, 1.2);
    expect(player.vx).toBeCloseTo(MAX_RUN_SPEED, 0);
    expect(player.facing).toBe(1);
    const xAfterRun = player.x;
    expect(xAfterRun - 2.5 * TILE).toBeGreaterThan(240);

    engine.setInput(false, false);
    advance(engine, 0.5);
    expect(player.vx).toBe(0);
    expect(player.x).toBeGreaterThan(xAfterRun);
  });

  it('stops at walls instead of tunnelling through them', () => {
    const engine = makeEngine(
      arena({
        solids: [
          [0, 16, 40, 2],
          [10, 12, 1, 4],
        ],
      }),
    );
    engine.start();
    const player = engine.state.player;
    engine.setInput(false, true);
    advance(engine, 1.5);
    expect(player.x + player.w).toBeLessThanOrEqual(10 * TILE + 0.001);
    expect(player.x + player.w).toBeGreaterThan(10 * TILE - 2);
  });

  it('lands on floating platforms from above', () => {
    const engine = makeEngine(
      arena({
        solids: [
          [0, 16, 40, 2],
          [6, 14, 4, 1],
        ],
      }),
    );
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 7 * TILE - player.w / 2, 300);
    advance(engine, 1);
    expect(player.onGround).toBe(true);
    expect(player.y + player.h).toBeCloseTo(14 * TILE, 3);
  });

  it('can jump up onto a low platform', () => {
    const engine = makeEngine(
      arena({
        solids: [
          [0, 16, 40, 2],
          [6, 14, 4, 1],
        ],
      }),
    );
    engine.start();
    const player = engine.state.player;
    player.x = 4 * TILE;
    player.y = 16 * TILE - player.h;
    engine.setInput(false, true);
    engine.pressJump();
    for (let step = 0; step < 120; step += 1) {
      advance(engine, 1 / 120);
      if (step > 4 && player.onGround) break;
    }
    expect(player.onGround).toBe(true);
    expect(player.y + player.h).toBeCloseTo(14 * TILE, 2);
  });
});

describe('hazards and lives', () => {
  it('loses a life and respawns after touching spikes', () => {
    const engine = makeEngine(arena({ spikes: [[12, 15, 1, 1]] }));
    engine.start();
    const player = engine.state.player;
    player.x = 11 * TILE;
    player.y = 16 * TILE - player.h;
    engine.setInput(false, true);
    const events: PixelJumpEvent[] = [];
    for (let step = 0; step < 160; step += 1) {
      events.push(...engine.update(1 / 120));
      if (events.some((event) => event.type === 'damaged')) break;
    }
    engine.setInput(false, false);
    const damage = events.find((event) => event.type === 'damaged');
    expect(damage).toBeDefined();
    if (damage && damage.type === 'damaged') expect(damage.cause).toBe('spike');
    expect(engine.state.lives).toBe(MAX_LIVES - 1);
    expect(engine.state.status).toBe('playing');
    expect(player.x).toBeCloseTo(2.5 * TILE - player.w / 2, 1);
    expect(player.invulnerable).toBeGreaterThan(0);
  });

  it('ignores repeated hazards while invulnerable', () => {
    const engine = makeEngine(arena({ spikes: [[12, 15, 1, 1]] }));
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 12 * TILE, 16 * TILE - player.h);
    advance(engine, 0.05);
    expect(engine.state.lives).toBe(MAX_LIVES - 1);
    placePlayer(engine, 12 * TILE, 16 * TILE - player.h);
    player.invulnerable = 1;
    advance(engine, 0.2);
    expect(engine.state.lives).toBe(MAX_LIVES - 1);
  });

  it('is hurt by enemies from the side but can stomp them from above', () => {
    const engine = makeEngine(arena({ enemies: [{ x: 12, y: 16, dir: -1, speed: 0.1 }] }));
    engine.start();
    const player = engine.state.player;
    const enemy = engine.state.level.enemies[0]!;
    player.x = enemy.x - player.w - 2;
    player.y = 16 * TILE - player.h;
    engine.setInput(false, true);
    const events = advance(engine, 0.4);
    const damage = events.find((event) => event.type === 'damaged');
    expect(damage?.type === 'damaged' && damage.cause).toBe('enemy');
    expect(engine.state.lives).toBe(MAX_LIVES - 1);

    const stomper = makeEngine(arena({ enemies: [{ x: 12, y: 16, dir: 1, speed: 0.1 }] }));
    stomper.start();
    const stompPlayer = stomper.state.player;
    const stompEnemy = stomper.state.level.enemies[0]!;
    stompPlayer.x = stompEnemy.x + 2;
    stompPlayer.y = stompEnemy.y - 40;
    stompPlayer.vy = 200;
    const stompEvents = advance(stomper, 0.15);
    expect(stompEvents.some((event) => event.type === 'stomp')).toBe(true);
    expect(stomper.state.level.enemies).toHaveLength(0);
    expect(stompPlayer.vy).toBeLessThan(0);
    expect(stomper.state.lives).toBe(MAX_LIVES);
  });

  it('loses a life when falling into a pit', () => {
    const engine = makeEngine(
      arena({
        solids: [
          [0, 16, 6, 2],
          [12, 16, 28, 2],
        ],
      }),
    );
    engine.start();
    engine.setInput(false, true);
    const events: PixelJumpEvent[] = [];
    for (let step = 0; step < 400; step += 1) {
      events.push(...engine.update(1 / 120));
      if (events.some((event) => event.type === 'damaged')) break;
    }
    engine.setInput(false, false);
    const damage = events.find((event) => event.type === 'damaged');
    expect(damage?.type === 'damaged' && damage.cause).toBe('fall');
    expect(engine.state.lives).toBe(MAX_LIVES - 1);
    expect(engine.state.player.y + engine.state.player.h).toBeCloseTo(16 * TILE, 1);
  });

  it('fails the level after losing every life and retry restores the attempt', () => {
    const engine = makeEngine(arena({ spikes: [[12, 15, 1, 1]] }));
    engine.start();
    const player = engine.state.player;
    for (let attempt = 0; attempt < MAX_LIVES; attempt += 1) {
      placePlayer(engine, 12 * TILE, 16 * TILE - player.h);
      engine.state.player.invulnerable = 0;
      advance(engine, 0.05);
    }
    expect(engine.state.lives).toBe(0);
    expect(engine.state.status).toBe('finished');
    expect(engine.state.outcome).toBe('out');
    expect(engine.state.summary?.outcome).toBe('out');
    expect(engine.retry()).toBe(true);
    expect(engine.state.status).toBe('playing');
    expect(engine.state.lives).toBe(MAX_LIVES);
    expect(engine.state.timeMs).toBeLessThan(50);
    expect(engine.state.coins).toBe(0);
  });

  it('activates checkpoints and respawns there after damage', () => {
    const engine = makeEngine(
      arena({
        spikes: [[12, 15, 1, 1]],
        checkpoints: [[8, 16]],
      }),
    );
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 8 * TILE + 8, 16 * TILE - player.h);
    const events = advance(engine, 0.05);
    expect(events.some((event) => event.type === 'checkpoint')).toBe(true);
    expect(engine.state.level.checkpoints[0]!.active).toBe(true);

    placePlayer(engine, 12 * TILE, 16 * TILE - player.h);
    player.invulnerable = 0;
    advance(engine, 0.05);
    expect(engine.state.lives).toBe(MAX_LIVES - 1);
    expect(player.x).toBeCloseTo(8.5 * TILE - player.w / 2, 1);
  });
});

describe('coins, goal and progress', () => {
  it('collects coins exactly once', () => {
    const engine = makeEngine(
      arena({
        coins: [
          [5, 15],
          [6, 15],
        ],
      }),
    );
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 5.5 * TILE - player.w / 2, 16 * TILE - player.h);
    const events = advance(engine, 0.05);
    expect(events.filter((event) => event.type === 'coin')).toHaveLength(1);
    expect(engine.state.coins).toBe(1);
    expect(engine.state.level.coins).toHaveLength(1);
    advance(engine, 0.2);
    expect(engine.state.coins).toBe(1);
  });

  it('clears the level at the goal and records the best time', () => {
    const engine = makeEngine(arena({ coins: [[5, 15]] }));
    engine.start();
    advance(engine, 0.1);
    const player = engine.state.player;
    placePlayer(engine, 36.5 * TILE - player.w / 2, 16 * TILE - player.h);
    const events = advance(engine, 0.05);
    expect(events.some((event) => event.type === 'level-clear')).toBe(true);
    expect(engine.status).toBe('finished');
    expect(engine.state.outcome).toBe('clear');
    const summary = engine.state.summary!;
    expect(summary.outcome).toBe('clear');
    expect(summary.timeMs).toBeGreaterThan(0);
    expect(summary.bestTimeMs).toBeGreaterThan(0);
    expect(summary.newBestTime).toBe(true);
    expect(summary.lastLevel).toBe(true);
    expect(summary.nextLevelIndex).toBeNull();
    expect(engine.progress.bestTimes['test-level']).toBe(summary.bestTimeMs);
    expect(engine.progress.unlocked).toBe(1);
    expect(engine.advance()).toBe(false);
  });

  it('unlocks the next level and keeps the faster time', () => {
    const first = arena({
      id: 'one',
      name: '第一关',
      goal: { x: 20, y: 15 },
    });
    const second = arena({ id: 'two', name: '第二关' });
    const engine = new PixelJumpEngine({ levels: [first, second] });
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 20.5 * TILE - player.w / 2, 16 * TILE - player.h);
    advance(engine, 0.05);
    expect(engine.state.summary?.lastLevel).toBe(false);
    expect(engine.state.summary?.nextLevelIndex).toBe(1);
    expect(engine.progress.unlocked).toBe(2);
    expect(engine.advance()).toBe(true);
    expect(engine.state.levelIndex).toBe(1);
    expect(engine.state.level.id).toBe('two');
    expect(engine.status).toBe('playing');
    expect(engine.state.lives).toBe(MAX_LIVES);
  });

  it('keeps an existing faster best time and flags slower clears', () => {
    const progress: PixelJumpProgress = { unlocked: 2, bestTimes: { 'test-level': 5 } };
    const engine = makeEngine(arena(), { progress, levelIndex: 0 });
    engine.start();
    advance(engine, 0.2);
    const player = engine.state.player;
    placePlayer(engine, 36.5 * TILE - player.w / 2, 16 * TILE - player.h);
    advance(engine, 0.05);
    expect(engine.state.summary?.newBestTime).toBe(false);
    expect(engine.state.summary?.bestTimeMs).toBe(5);
    expect(engine.bestTimeMs).toBe(5);
  });

  it('restarts the current level mid-run without touching progress', () => {
    const engine = makeEngine(arena({ coins: [[5, 15]] }));
    engine.start();
    const player = engine.state.player;
    placePlayer(engine, 5.5 * TILE - player.w / 2, 16 * TILE - player.h);
    advance(engine, 0.3);
    expect(engine.state.coins).toBe(1);
    expect(engine.state.timeMs).toBeGreaterThan(100);
    const progressBefore = engine.progress;

    expect(engine.retry()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.state.coins).toBe(0);
    expect(engine.state.timeMs).toBeLessThan(50);
    expect(engine.state.lives).toBe(MAX_LIVES);
    expect(engine.progress).toBe(progressBefore);
    expect(engine.state.player.x).toBeCloseTo(2.5 * TILE - player.w / 2, 1);
  });

  it('resets to level one when restarting the campaign', () => {
    const engine = makeEngine(arena(), { progress: { unlocked: 3, bestTimes: {} } });
    engine.start();
    engine.restartCampaign();
    expect(engine.state.levelIndex).toBe(0);
    expect(engine.status).toBe('playing');
  });
});

describe('persistence helpers', () => {
  it('sanitizes corrupt progress data', () => {
    expect(sanitizeProgress(null, ['a', 'b'])).toEqual({ unlocked: 1, bestTimes: {} });
    expect(sanitizeProgress('nope', ['a', 'b'])).toEqual({ unlocked: 1, bestTimes: {} });

    const sanitized = sanitizeProgress(
      {
        unlocked: 99.8,
        bestTimes: { a: 1234.6, b: -3, ghost: 10, c: Number.NaN, d: '12' },
      },
      ['a', 'b', 'c'],
    );
    expect(sanitized.unlocked).toBe(3);
    expect(sanitized.bestTimes).toEqual({ a: 1235 });

    const clamped = sanitizeProgress({ unlocked: -4, bestTimes: {} }, ['a', 'b']);
    expect(clamped.unlocked).toBe(1);
  });

  it('raises the unlocked count when stored best times prove deeper progress', () => {
    const progress = sanitizeProgress({ unlocked: 1, bestTimes: { b: 1200 } }, ['a', 'b', 'c']);
    expect(progress.unlocked).toBe(3);
  });

  it('records clears without mutating the source progress', () => {
    const source = createProgress();
    const result = recordLevelClear(source, 'a', 0, 3, 4200);
    expect(source).toEqual({ unlocked: 1, bestTimes: {} });
    expect(result.progress).toEqual({ unlocked: 2, bestTimes: { a: 4200 } });
    expect(result.newBestTime).toBe(true);
    expect(result.bestTimeMs).toBe(4200);

    const slower = recordLevelClear(result.progress, 'a', 0, 3, 9000);
    expect(slower.newBestTime).toBe(false);
    expect(slower.bestTimeMs).toBe(4200);
    expect(slower.progress.unlocked).toBe(2);
  });
});

describe('camera', () => {
  it('follows the player and clamps to the level bounds', () => {
    const engine = makeEngine();
    engine.start();
    engine.state.player.x = 1000;
    for (let i = 0; i < 200; i += 1) engine.updateCamera(448, 1 / 60);
    const expected = 1000 + engine.state.player.w / 2 - 448 * 0.44;
    expect(engine.state.cameraX).toBeCloseTo(expected, 1);
    expect(engine.state.cameraX).toBeLessThanOrEqual(40 * TILE - 448);

    engine.state.player.x = -400;
    engine.state.cameraX = 500;
    for (let i = 0; i < 200; i += 1) engine.updateCamera(448, 1 / 60);
    expect(engine.state.cameraX).toBeGreaterThanOrEqual(0);
    expect(engine.state.cameraX).toBeLessThan(2);
  });

  it('does not move the camera while paused', () => {
    const engine = makeEngine();
    engine.start();
    const before = engine.state.cameraX;
    engine.pause();
    engine.state.player.x = 800;
    engine.updateCamera(448, 1);
    expect(engine.state.cameraX).toBe(before);
  });
});

describe('paused input', () => {
  it('freezes physics and timers while paused', () => {
    const engine = makeEngine();
    engine.start();
    advance(engine, 0.2);
    engine.pause();
    const time = engine.state.timeMs;
    const y = engine.state.player.y;
    engine.setInput(false, true);
    advance(engine, 0.5);
    expect(engine.state.timeMs).toBe(time);
    expect(engine.state.player.y).toBe(y);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('playing');
  });
});

describe('gravity constant sanity', () => {
  it('keeps the configured gravity reasonable for the tile scale', () => {
    expect(GRAVITY).toBeGreaterThan(1000);
    expect(GRAVITY).toBeLessThan(4000);
  });
});
