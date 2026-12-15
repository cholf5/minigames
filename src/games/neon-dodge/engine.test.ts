import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  COMBO_PER_TIER,
  ENERGY_MAX,
  ENERGY_PER_PICKUP,
  ENERGY_POINTS,
  FIELD_SIZE,
  GRAZE_POINTS,
  HIT_INVULNERABLE_TIME,
  MAX_FRAME_DT,
  MAX_MULTIPLIER,
  MAX_STAGE,
  NeonDodgeEngine,
  PLAYER_MARGIN,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  PLAYER_START_X,
  PLAYER_START_Y,
  SHIELD_ABSORB_POINTS,
  SHIELD_POINTS,
  SHIELD_TIME,
  START_LIVES,
  STAGE_DURATION,
  angularDistance,
  clampStage,
  comboMultiplier,
  distanceToSegment,
  generateObstacles,
  obstacleContact,
  patternWeights,
  pickPattern,
  spawnInterval,
  stageForTime,
  stageSpeedMultiplier,
  unlockedPatterns,
  type NeonEvent,
  type Obstacle,
  type Pickup,
} from './engine';

const STEP = 1 / 60;

function makeObstacle(overrides: Partial<Obstacle> & Pick<Obstacle, 'kind' | 'x' | 'y'>): Obstacle {
  return {
    id: 9000,
    pattern: 'rain',
    vx: 0,
    vy: 0,
    radius: 8,
    length: 0,
    thickness: 0,
    angle: 0,
    angularVelocity: 0,
    telegraph: 0,
    life: 10,
    homing: 0,
    growth: 0,
    gapHalf: 0,
    age: 0,
    grazed: false,
    ...overrides,
  };
}

function makePickup(kind: Pickup['kind'], x: number, y: number): Pickup {
  return { id: 9500, kind, x, y, radius: 13, age: 0, life: 9 };
}

/** Starts a run with automatic spawning disabled for deterministic assertions. */
function quietEngine(seed = 7): NeonDodgeEngine {
  const engine = new NeonDodgeEngine({ rng: mulberry32(seed) });
  engine.start();
  engine.state.spawnTimer = 9999;
  engine.state.pickupTimer = 9999;
  return engine;
}

function eventTypes(events: readonly NeonEvent[]): string[] {
  return events.map((event) => event.type);
}

describe('neon-dodge configuration', () => {
  it('defines a square arena and three lives', () => {
    expect(FIELD_SIZE).toBe(720);
    expect(PLAYER_START_X).toBe(FIELD_SIZE / 2);
    expect(PLAYER_START_Y).toBe(FIELD_SIZE / 2);
    expect(START_LIVES).toBe(3);
    expect(PLAYER_MARGIN).toBeGreaterThan(PLAYER_RADIUS);
    expect(MAX_FRAME_DT).toBeLessThanOrEqual(0.05);
  });

  it('scales difficulty waves with survival time and caps them', () => {
    expect(stageForTime(0)).toBe(1);
    expect(stageForTime(STAGE_DURATION - 0.01)).toBe(1);
    expect(stageForTime(STAGE_DURATION)).toBe(2);
    expect(stageForTime(STAGE_DURATION * 23)).toBe(MAX_STAGE);
    expect(clampStage(-4)).toBe(1);
    expect(clampStage(99)).toBe(MAX_STAGE);
    expect(spawnInterval(1)).toBeGreaterThan(spawnInterval(5));
    expect(spawnInterval(5)).toBeGreaterThan(spawnInterval(MAX_STAGE));
    expect(spawnInterval(MAX_STAGE)).toBeGreaterThan(0);
    expect(stageSpeedMultiplier(2)).toBeGreaterThan(stageSpeedMultiplier(1));
    expect(stageSpeedMultiplier(99)).toBe(stageSpeedMultiplier(MAX_STAGE));
  });

  it('unlocks hazard patterns stage by stage with weights summing to 100', () => {
    expect(patternWeights(1)).toEqual({ rain: 100, seeker: 0, sweep: 0, rotor: 0, ring: 0 });
    expect(unlockedPatterns(1)).toEqual(['rain']);
    expect(unlockedPatterns(2)).toEqual(['rain', 'seeker']);
    expect(unlockedPatterns(3)).toEqual(['rain', 'seeker', 'sweep']);
    expect(unlockedPatterns(4)).toEqual(['rain', 'seeker', 'sweep', 'rotor']);
    expect(unlockedPatterns(5)).toEqual(['rain', 'seeker', 'sweep', 'rotor', 'ring']);
    for (let stage = 1; stage <= MAX_STAGE; stage += 1) {
      const weights = patternWeights(stage);
      const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
      expect(total).toBe(100);
      for (const weight of Object.values(weights)) expect(weight).toBeGreaterThanOrEqual(0);
    }
    expect(pickPattern(1, () => 0.99)).toBe('rain');
    expect(pickPattern(6, () => 0)).toBe('rain');
    expect(pickPattern(6, () => 0.999999)).toBe('ring');
  });

  it('raises the combo multiplier every four levels up to x5', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(3)).toBe(1);
    expect(comboMultiplier(COMBO_PER_TIER)).toBe(2);
    expect(comboMultiplier(COMBO_PER_TIER * 2)).toBe(3);
    expect(comboMultiplier(999)).toBe(MAX_MULTIPLIER);
    expect(comboMultiplier(Number.NaN)).toBe(1);
  });
});

describe('neon-dodge state machine', () => {
  it('starts idle and transitions through play, pause, resume and restart', () => {
    const engine = new NeonDodgeEngine({ rng: mulberry32(1) });
    expect(engine.status).toBe('idle');
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.player.x).toBe(PLAYER_START_X);
    expect(engine.state.player.y).toBe(PLAYER_START_Y);

    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.start()).toBe(false);

    engine.state.time = 1;
    expect(engine.pause()).toBe(true);
    engine.update(STEP);
    expect(engine.state.time).toBe(1);
    expect(engine.update(STEP)).toEqual([]);
    expect(engine.resume()).toBe(true);
    engine.update(STEP);
    expect(engine.state.time).toBeGreaterThan(1);
    expect(engine.resume()).toBe(false);

    engine.state.score = 500;
    engine.state.lives = 1;
    engine.state.obstacles = [makeObstacle({ kind: 'orb', x: PLAYER_START_X, y: PLAYER_START_Y })];
    engine.update(STEP);
    expect(engine.status).toBe('finished');
    expect(engine.update(STEP)).toEqual([]);

    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.state.score).toBe(0);
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.obstacles).toHaveLength(0);
  });
});

describe('neon-dodge movement', () => {
  it('moves with normalized keyboard input and clamps to the arena', () => {
    const engine = quietEngine();
    engine.setMoveInput(1, 1);
    engine.update(MAX_FRAME_DT);
    const diagonal = Math.hypot(
      engine.state.player.x - PLAYER_START_X,
      engine.state.player.y - PLAYER_START_Y,
    );
    expect(diagonal).toBeCloseTo(PLAYER_SPEED * MAX_FRAME_DT, 6);

    engine.setMoveInput(-1, 0);
    for (let index = 0; index < 120; index += 1) engine.update(STEP);
    expect(engine.state.player.x).toBe(PLAYER_MARGIN);

    engine.setMoveInput(0, -1);
    for (let index = 0; index < 120; index += 1) engine.update(STEP);
    expect(engine.state.player.y).toBe(PLAYER_MARGIN);
  });

  it('follows a clamped pointer target without jumping across the field', () => {
    const engine = quietEngine();
    engine.setPointerTarget(-500, FIELD_SIZE + 500);
    expect(engine.state.player.x).toBeGreaterThan(PLAYER_MARGIN);
    engine.update(STEP);
    expect(engine.state.player.x).toBeGreaterThan(PLAYER_MARGIN);
    expect(engine.state.player.x).toBeLessThan(PLAYER_START_X + 1);

    for (let index = 0; index < 120; index += 1) engine.update(STEP);
    expect(engine.state.player.x).toBeCloseTo(PLAYER_MARGIN, 5);
    expect(engine.state.player.y).toBeCloseTo(FIELD_SIZE - PLAYER_MARGIN, 5);

    engine.setPointerTarget(PLAYER_START_X, PLAYER_START_Y);
    engine.setMoveInput(1, 0);
    engine.update(STEP);
    expect(engine.state.player.x).toBeGreaterThan(PLAYER_MARGIN + 1);
  });

  it('clears all input on demand', () => {
    const engine = quietEngine();
    engine.setMoveInput(1, 0);
    engine.clearInput();
    const start = engine.state.player.x;
    engine.update(STEP);
    expect(engine.state.player.x).toBe(start);
  });
});

describe('neon-dodge spawning', () => {
  it('generates deterministic hazard patterns with an injectable RNG', () => {
    const context = { stage: 3, rng: mulberry32(42), playerX: 360, playerY: 360 };
    const first = generateObstacles('rain', context);
    const second = generateObstacles('rain', {
      ...context,
      rng: mulberry32(42),
    });
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(first.length).toBeLessThanOrEqual(7);
    for (const draft of first) {
      expect(draft.kind).toBe('orb');
      expect(draft.y).toBeLessThan(0);
      expect(draft.x).toBeGreaterThanOrEqual(30);
      expect(draft.x).toBeLessThanOrEqual(FIELD_SIZE - 30);
      expect(draft.vy).toBeGreaterThan(0);
      expect(draft.life).toBeGreaterThan(0);
    }
    const slower = generateObstacles('rain', {
      stage: 1,
      rng: mulberry32(42),
      playerX: 360,
      playerY: 360,
    });
    expect(first[0]!.vy).toBeGreaterThan(slower[0]!.vy);
  });

  it('builds every hazard kind with sane entry points and warnings', () => {
    const seeker = generateObstacles('seeker', {
      stage: 6,
      rng: mulberry32(2),
      playerX: 360,
      playerY: 360,
    });
    expect(seeker).toHaveLength(2);
    for (const draft of seeker) {
      expect(draft.kind).toBe('orb');
      expect(draft.homing).toBeGreaterThan(0);
      const outside = draft.x < 0 || draft.x > FIELD_SIZE || draft.y < 0 || draft.y > FIELD_SIZE;
      expect(outside).toBe(true);
    }

    const sweep = generateObstacles('sweep', {
      stage: 4,
      rng: mulberry32(3),
      playerX: 360,
      playerY: 360,
    });
    expect(sweep).toHaveLength(1);
    expect(sweep[0]!.kind).toBe('laser');
    expect(sweep[0]!.telegraph).toBeGreaterThan(0);
    expect(sweep[0]!.length).toBeGreaterThanOrEqual(300);
    expect(sweep[0]!.thickness).toBeGreaterThan(0);
    expect(Math.hypot(sweep[0]!.vx, sweep[0]!.vy)).toBeGreaterThan(0);

    const rotor = generateObstacles('rotor', {
      stage: 5,
      rng: mulberry32(4),
      playerX: 360,
      playerY: 360,
    });
    expect(rotor).toHaveLength(1);
    expect(rotor[0]!.kind).toBe('laser');
    expect(rotor[0]!.angularVelocity).not.toBe(0);
    expect(rotor[0]!.telegraph).toBeGreaterThan(0);
    expect(rotor[0]!.life).toBeGreaterThan(0);

    const ring = generateObstacles('ring', {
      stage: 5,
      rng: mulberry32(5),
      playerX: 360,
      playerY: 360,
    });
    expect(ring).toHaveLength(1);
    expect(ring[0]!.kind).toBe('ring');
    expect(ring[0]!.gapHalf).toBeGreaterThan(0);
    expect(ring[0]!.growth).toBeGreaterThan(0);
    expect(ring[0]!.radius).toBeGreaterThan(0);
    expect(ring[0]!.telegraph).toBeGreaterThan(0);
  });

  it('advances the wave and densifies spawns as time passes', () => {
    const engine = quietEngine();
    engine.state.time = STAGE_DURATION - 0.02;
    const events = engine.update(MAX_FRAME_DT);
    expect(eventTypes(events)).toContain('stage-up');
    expect(engine.state.stage).toBe(2);
    expect(engine.state.spawnTimer).toBeLessThanOrEqual(0.55);
  });

  it('spawns pickups away from the player and caps the pickup lifetime', () => {
    const engine = quietEngine(11);
    engine.state.pickupTimer = 0;
    engine.update(STEP);
    expect(engine.state.pickups).toHaveLength(1);
    const pickup = engine.state.pickups[0]!;
    expect(Math.hypot(pickup.x - PLAYER_START_X, pickup.y - PLAYER_START_Y)).toBeGreaterThan(100);
    expect(pickup.life).toBeGreaterThan(0);
    expect(['energy', 'shield']).toContain(pickup.kind);
  });
});

describe('neon-dodge collision geometry', () => {
  it('measures segment distances and angular gaps', () => {
    expect(distanceToSegment(0, 10, -50, 0, 50, 0)).toBeCloseTo(10, 6);
    expect(distanceToSegment(80, 0, -50, 0, 50, 0)).toBeCloseTo(30, 6);
    expect(distanceToSegment(-80, -20, -50, 0, 50, 0)).toBeCloseTo(Math.hypot(30, 20), 6);
    expect(angularDistance(0.1, 6.2)).toBeCloseTo(Math.PI * 2 - 6.1, 6);
    expect(angularDistance(0, Math.PI)).toBeCloseTo(Math.PI, 6);
  });

  it('reports hit, graze and safe contacts for orbs, lasers and rings', () => {
    const orb = makeObstacle({ kind: 'orb', x: 20, y: 0, radius: 8 });
    expect(obstacleContact(0, 0, PLAYER_RADIUS, orb)).toEqual({ hit: true, graze: true });
    const near = makeObstacle({ kind: 'orb', x: 32, y: 0, radius: 8 });
    expect(obstacleContact(0, 0, PLAYER_RADIUS, near)).toEqual({ hit: false, graze: true });
    const far = makeObstacle({ kind: 'orb', x: 200, y: 0, radius: 8 });
    expect(obstacleContact(0, 0, PLAYER_RADIUS, far)).toEqual({ hit: false, graze: false });

    const laser = makeObstacle({
      kind: 'laser',
      x: 0,
      y: 0,
      length: 100,
      thickness: 18,
      angle: 0,
    });
    expect(obstacleContact(0, 20, PLAYER_RADIUS, laser).hit).toBe(true);
    expect(obstacleContact(0, 30, PLAYER_RADIUS, laser)).toEqual({ hit: false, graze: true });
    expect(obstacleContact(120, 0, PLAYER_RADIUS, laser).hit).toBe(false);

    const ring = makeObstacle({
      kind: 'ring',
      x: 0,
      y: 0,
      radius: 100,
      thickness: 16,
      gapHalf: 0.3,
      angle: 0,
    });
    expect(obstacleContact(113, 0, PLAYER_RADIUS, ring)).toEqual({ hit: false, graze: false });
    expect(obstacleContact(-113, 0, PLAYER_RADIUS, ring).hit).toBe(true);
    expect(obstacleContact(0, -113, PLAYER_RADIUS, ring).hit).toBe(true);
    expect(obstacleContact(0, 300, PLAYER_RADIUS, ring)).toEqual({ hit: false, graze: false });

    const warning = makeObstacle({ kind: 'orb', x: 0, y: 0, radius: 8, telegraph: 0.4 });
    expect(obstacleContact(0, 0, PLAYER_RADIUS, warning)).toEqual({ hit: false, graze: false });
  });
});

describe('neon-dodge damage, grazes, shields and pickups', () => {
  it('costs a life, grants invulnerability and clears hazards on a hit', () => {
    const engine = quietEngine();
    engine.state.obstacles = [makeObstacle({ kind: 'orb', x: PLAYER_START_X, y: PLAYER_START_Y })];
    const events = engine.update(STEP);
    expect(eventTypes(events)).toContain('hit');
    expect(engine.state.lives).toBe(START_LIVES - 1);
    expect(engine.state.invulnerable).toBeCloseTo(HIT_INVULNERABLE_TIME, 1);
    expect(engine.state.obstacles).toHaveLength(0);
    expect(engine.status).toBe('playing');

    engine.state.obstacles = [makeObstacle({ kind: 'orb', x: PLAYER_START_X, y: PLAYER_START_Y })];
    engine.update(STEP);
    expect(engine.state.lives).toBe(START_LIVES - 1);
    expect(engine.state.obstacles).toHaveLength(1);

    engine.state.invulnerable = 0;
    engine.update(STEP);
    expect(engine.state.lives).toBe(START_LIVES - 2);
  });

  it('ends the run on the final hit with a summary', () => {
    const engine = quietEngine();
    engine.state.lives = 1;
    engine.state.score = 321;
    engine.state.obstacles = [makeObstacle({ kind: 'orb', x: PLAYER_START_X, y: PLAYER_START_Y })];
    const events = engine.update(STEP);
    expect(eventTypes(events)).toEqual(['hit', 'game-over']);
    const hit = events[0]!;
    if (hit.type !== 'hit') throw new Error('expected hit');
    expect(hit.gameOver).toBe(true);
    expect(hit.lives).toBe(0);
    expect(engine.status).toBe('finished');
    const over = events[1]!;
    if (over.type !== 'game-over') throw new Error('expected game-over');
    expect(over.summary.score).toBeGreaterThanOrEqual(321);
    expect(over.summary.time).toBeGreaterThan(0);
    expect(over.summary.hitsTaken).toBe(1);
    const frozen = engine.state.time;
    engine.update(STEP);
    expect(engine.state.time).toBe(frozen);
  });

  it('absorbs a hazard with a shield instead of losing a life', () => {
    const engine = quietEngine();
    engine.state.shieldTimer = 1;
    engine.state.obstacles = [makeObstacle({ kind: 'orb', x: PLAYER_START_X, y: PLAYER_START_Y })];
    const events = engine.update(STEP);
    expect(eventTypes(events)).toContain('shield-absorb');
    expect(engine.state.lives).toBe(START_LIVES);
    expect(engine.state.obstacles).toHaveLength(0);
    expect(engine.score).toBeGreaterThanOrEqual(SHIELD_ABSORB_POINTS);
  });

  it('scores each graze once and raises the combo', () => {
    const engine = quietEngine();
    const offset = PLAYER_RADIUS + 8 + 10;
    engine.state.obstacles = [
      makeObstacle({ kind: 'orb', x: PLAYER_START_X + offset, y: PLAYER_START_Y, radius: 8 }),
    ];
    const events = engine.update(STEP);
    const graze = events.find((event) => event.type === 'graze');
    expect(graze).toBeDefined();
    if (!graze || graze.type !== 'graze') throw new Error('expected graze');
    expect(graze.combo).toBe(1);
    expect(graze.multiplier).toBe(1);
    expect(engine.state.combo).toBe(1);
    expect(engine.state.stats.grazes).toBe(1);
    expect(engine.score).toBeGreaterThanOrEqual(GRAZE_POINTS);

    const again = engine.update(STEP);
    expect(eventTypes(again)).not.toContain('graze');
    expect(engine.state.stats.grazes).toBe(1);
  });

  it('collects energy and shield pickups and charges the shield meter', () => {
    const engine = quietEngine();
    engine.state.pickups = [makePickup('energy', PLAYER_START_X, PLAYER_START_Y)];
    const events = engine.update(STEP);
    const pickup = events.find((event) => event.type === 'pickup');
    expect(pickup).toBeDefined();
    if (!pickup || pickup.type !== 'pickup') throw new Error('expected pickup');
    expect(pickup.kind).toBe('energy');
    expect(pickup.points).toBe(ENERGY_POINTS);
    expect(engine.state.energy).toBe(ENERGY_PER_PICKUP);
    expect(engine.state.stats.energyCollected).toBe(1);

    engine.state.energy = ENERGY_MAX - ENERGY_PER_PICKUP;
    engine.state.pickups = [makePickup('energy', PLAYER_START_X, PLAYER_START_Y)];
    const charged = engine.update(STEP);
    expect(eventTypes(charged)).toContain('shield-start');
    expect(engine.state.energy).toBe(0);
    expect(engine.state.shieldTimer).toBeCloseTo(SHIELD_TIME, 1);

    engine.state.shieldTimer = 0;
    engine.state.pickups = [makePickup('shield', PLAYER_START_X, PLAYER_START_Y)];
    const shielded = engine.update(STEP);
    const shieldPickup = shielded.find((event) => event.type === 'pickup');
    expect(shieldPickup).toBeDefined();
    if (!shieldPickup || shieldPickup.type !== 'pickup') throw new Error('expected pickup');
    expect(shieldPickup.points).toBe(SHIELD_POINTS);
    expect(engine.state.shieldTimer).toBeCloseTo(SHIELD_TIME, 1);
    expect(engine.state.stats.shieldsCollected).toBe(1);
  });

  it('catches a fast hazard with sub-stepping instead of tunnelling', () => {
    const engine = quietEngine();
    engine.state.obstacles = [
      makeObstacle({
        kind: 'orb',
        x: PLAYER_START_X - 40,
        y: PLAYER_START_Y,
        vx: 1200,
        radius: 8,
      }),
    ];
    const events = engine.update(MAX_FRAME_DT);
    expect(eventTypes(events)).toContain('hit');
  });

  it('accrues survival score over time', () => {
    const engine = quietEngine();
    for (let index = 0; index < 20; index += 1) engine.update(MAX_FRAME_DT);
    expect(engine.state.time).toBeCloseTo(1, 5);
    expect(engine.score).toBeGreaterThanOrEqual(11);
    expect(engine.score).toBeLessThanOrEqual(12);
    expect(engine.summary().score).toBe(engine.score);
  });
});
