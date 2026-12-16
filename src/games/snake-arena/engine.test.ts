import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_SPEED,
  FIELD_SIZE,
  GOLD_LIFETIME,
  GOLD_SCORE,
  GROW_GOLD,
  GROW_NORMAL,
  INITIAL_BODY,
  MAX_FRAME_DT,
  MAX_SPEED,
  POWERUP_LIFETIME,
  POWERUP_SCORE,
  SHIELD_INVULNERABLE,
  SPEED_PER_FOOD,
  SnakeArenaEngine,
  SURGE_MULTIPLIER,
  SURGE_TIME,
  createInitialState,
  currentSpeed,
  isObstacleSpotSafe,
  normalizeAngle,
  speedForFoods,
  toroidalDelta,
  toroidalDistance,
  wrapPosition,
  type Food,
  type SnakeState,
} from './engine';

const STEP = 1 / 120;

function foodAhead(engine: SnakeArenaEngine, distance: number): Food {
  const head = engine.state.body[0]!;
  return {
    x: wrapPosition(head.x + Math.cos(engine.state.heading) * distance),
    y: wrapPosition(head.y + Math.sin(engine.state.heading) * distance),
    kind: 'normal',
    life: Number.POSITIVE_INFINITY,
    maxLife: Number.POSITIVE_INFINITY,
  };
}

function minBodyDistance(state: SnakeState, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const point of state.body) {
    best = Math.min(best, toroidalDistance(x, y, point.x, point.y));
  }
  return best;
}

function advance(engine: SnakeArenaEngine, seconds: number): void {
  const slices = Math.max(1, Math.ceil(seconds / 0.05));
  const slice = seconds / slices;
  for (let index = 0; index < slices; index += 1) engine.update(slice);
}

describe('snake arena helpers', () => {
  it('wraps coordinates and measures toroidal distance', () => {
    expect(wrapPosition(FIELD_SIZE + 5)).toBe(5);
    expect(wrapPosition(-5)).toBe(FIELD_SIZE - 5);
    expect(wrapPosition(FIELD_SIZE)).toBe(0);
    expect(toroidalDelta(10, FIELD_SIZE - 10)).toBeCloseTo(-20, 6);
    expect(toroidalDelta(FIELD_SIZE - 10, 10)).toBeCloseTo(20, 6);
    expect(toroidalDistance(5, 5, FIELD_SIZE - 5, 5)).toBeCloseTo(10, 6);
    expect(normalizeAngle(Math.PI * 2 + 0.5)).toBeCloseTo(0.5, 6);
    expect(normalizeAngle(-Math.PI * 2 - 0.5)).toBeCloseTo(-0.5, 6);
  });

  it('ramps speed with fruit and caps it', () => {
    expect(speedForFoods(0)).toBe(BASE_SPEED);
    expect(speedForFoods(10)).toBe(BASE_SPEED + 10 * SPEED_PER_FOOD);
    expect(speedForFoods(10_000)).toBe(MAX_SPEED);
    expect(speedForFoods(Number.NaN)).toBe(BASE_SPEED);
  });

  it('builds an idle snake with its first fruit ahead of the head', () => {
    const state = createInitialState();
    expect(state.status).toBe('idle');
    expect(state.body).toHaveLength(INITIAL_BODY);
    expect(state.body[0]).toEqual({ x: FIELD_SIZE / 2, y: FIELD_SIZE / 2 });
    expect(state.food.y).toBeLessThan(state.body[0]!.y);
    expect(state.obstacles).toHaveLength(0);
    expect(state.score).toBe(0);
  });
});

describe('snake arena movement', () => {
  it('starts a run and moves the head along the heading', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(3) });
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('playing');
    const before = { ...engine.state.body[0]! };
    engine.update(0.02);
    const head = engine.state.body[0]!;
    expect(head.y).toBeLessThan(before.y);
    expect(head.x).toBeCloseTo(before.x, 6);
    expect(Math.hypot(head.x - before.x, head.y - before.y)).toBeCloseTo(BASE_SPEED * 0.02, 1);
    expect(engine.start()).toBe(false);
  });

  it('ignores steering back onto itself', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(4) });
    engine.start();
    expect(engine.steer(0, 1)).toBe(false);
    expect(engine.state.targetHeading).toBeCloseTo(-Math.PI / 2, 6);
    expect(engine.steer(1, 0)).toBe(true);
  });

  it('turns at a limited rate instead of snapping to the new heading', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(5) });
    engine.start();
    engine.steer(1, 0);
    engine.update(0.02);
    const heading = engine.state.heading;
    expect(heading).toBeGreaterThan(-Math.PI / 2 + 0.02);
    expect(heading).toBeLessThan(-Math.PI / 2 + 0.1);
    advance(engine, 0.8);
    expect(engine.state.heading).toBeCloseTo(0, 3);
  });

  it('wraps around every border and keeps the body inside the arena', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(6) });
    engine.start();
    engine.state.heading = 0;
    engine.state.targetHeading = 0;
    advance(engine, 3);
    const head = engine.state.body[0]!;
    expect(head.x).toBeLessThan(FIELD_SIZE / 2);
    expect(head.x).toBeGreaterThanOrEqual(0);
    expect(head.y).toBeCloseTo(FIELD_SIZE / 2, 4);
    for (const point of engine.state.body) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThan(FIELD_SIZE);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThan(FIELD_SIZE);
    }
  });

  it('pauses and resumes without losing time', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(7) });
    engine.start();
    engine.pause();
    expect(engine.status).toBe('paused');
    const pausedHead = { ...engine.state.body[0]! };
    engine.update(0.2);
    expect(engine.state.elapsed).toBe(0);
    expect(engine.state.body[0]).toEqual(pausedHead);
    engine.resume();
    expect(engine.status).toBe('playing');
    engine.update(0.02);
    expect(engine.state.body[0]!.y).toBeLessThan(pausedHead.y);
  });

  it('clamps huge frame deltas', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(8) });
    engine.start();
    engine.update(10);
    expect(engine.state.elapsed).toBeLessThanOrEqual(MAX_FRAME_DT + 1e-6);
    expect(engine.state.elapsed).toBeGreaterThan(MAX_FRAME_DT - 0.01);
  });
});

describe('snake arena pickups', () => {
  it('eats fruit, scores, grows and respawns the fruit safely', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(9) });
    engine.start();
    engine.state.food = foodAhead(engine, 17);
    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'eat')).toBe(true);
    expect(engine.score).toBe(10);
    expect(engine.state.foodsEaten).toBe(1);
    expect(engine.length).toBe(INITIAL_BODY + GROW_NORMAL);

    const head = engine.state.body[0]!;
    expect(
      toroidalDistance(head.x, head.y, engine.state.food.x, engine.state.food.y),
    ).toBeGreaterThan(60);
    expect(minBodyDistance(engine.state, engine.state.food.x, engine.state.food.y)).toBeGreaterThan(
      40,
    );
  });

  it('grants a golden fruit bonus, growth and a speed surge', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(10) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.bonus = {
      x: head.x,
      y: head.y - 17,
      kind: 'gold',
      life: GOLD_LIFETIME,
      maxLife: GOLD_LIFETIME,
    };
    const events = engine.update(STEP);
    const eat = events.find((event) => event.type === 'eat');
    expect(eat).toBeDefined();
    expect(eat && eat.type === 'eat' ? eat.kind : null).toBe('gold');
    expect(engine.score).toBe(GOLD_SCORE);
    expect(engine.state.goldsEaten).toBe(1);
    expect(engine.length).toBe(INITIAL_BODY + GROW_GOLD);
    expect(engine.state.bonus).toBeNull();
    expect(engine.state.surge).toBeCloseTo(SURGE_TIME, 6);
    expect(currentSpeed(engine.state)).toBeCloseTo(BASE_SPEED * SURGE_MULTIPLIER, 6);
  });

  it('collects a shield pickup', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(11) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.powerup = {
      x: head.x,
      y: head.y - 17,
      kind: 'shield',
      life: POWERUP_LIFETIME,
      maxLife: POWERUP_LIFETIME,
    };
    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'powerup')).toBe(true);
    expect(engine.state.shield).toBe(true);
    expect(engine.state.shieldsTaken).toBe(1);
    expect(engine.score).toBe(POWERUP_SCORE);
    expect(engine.state.powerup).toBeNull();
  });

  it('spawns bonus pickups when the random source favours them', () => {
    const engine = new SnakeArenaEngine({ rng: () => 0 });
    engine.start();
    engine.state.food = foodAhead(engine, 17);
    engine.update(STEP);
    expect(engine.state.bonus).not.toBeNull();
    expect(engine.state.bonus?.kind).toBe('gold');
    expect(engine.state.powerup).not.toBeNull();
  });

  it('expires timed pickups after their lifetime', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(12) });
    engine.start();
    engine.state.bonus = { x: 90, y: 90, kind: 'gold', life: 0.01, maxLife: GOLD_LIFETIME };
    engine.state.powerup = {
      x: 630,
      y: 630,
      kind: 'shield',
      life: 0.01,
      maxLife: POWERUP_LIFETIME,
    };
    engine.update(0.05);
    expect(engine.state.bonus).toBeNull();
    expect(engine.state.powerup).toBeNull();
  });
});

describe('snake arena collisions', () => {
  it('ends the run when the head hits its own body', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(13) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.body = [
      { x: head.x, y: head.y },
      { x: head.x + 10, y: head.y },
      { x: head.x + 7, y: head.y + 10 },
      { x: head.x - 3, y: head.y + 13 },
      { x: head.x - 10, y: head.y + 5 },
      { x: head.x - 7, y: head.y - 6 },
      { x: head.x + 3, y: head.y - 9 },
      { x: head.x, y: head.y + 40 },
      { x: head.x, y: head.y + 52 },
      { x: head.x, y: head.y + 64 },
    ];
    const events = engine.update(STEP);
    expect(engine.status).toBe('finished');
    expect(engine.state.deathCause).toBe('self');
    const over = events.find((event) => event.type === 'game-over');
    expect(over).toBeDefined();
    if (over && over.type === 'game-over') {
      expect(over.cause).toBe('self');
      expect(over.summary.score).toBe(0);
      expect(over.summary.length).toBe(10);
    }
  });

  it('ends the run when the head hits a hazard block', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(14) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.obstacles = [{ id: 1, x: head.x, y: head.y, size: 26 }];
    engine.update(STEP);
    expect(engine.status).toBe('finished');
    expect(engine.state.deathCause).toBe('obstacle');
  });

  it('lets a shield absorb one hit, then grants invulnerability', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(15) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.shield = true;
    engine.state.obstacles = [{ id: 1, x: head.x, y: head.y, size: 26 }];
    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'shield-absorb')).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.state.shield).toBe(false);
    expect(engine.state.shieldAbsorbs).toBe(1);
    expect(engine.state.invulnerable).toBeGreaterThan(SHIELD_INVULNERABLE - 0.01);
    expect(engine.state.obstacles).toHaveLength(0);
  });

  it('ignores collisions while invulnerable', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(16) });
    engine.start();
    const head = engine.state.body[0]!;
    engine.state.invulnerable = 1;
    engine.state.obstacles = [{ id: 1, x: head.x, y: head.y, size: 26 }];
    engine.update(STEP);
    expect(engine.status).toBe('playing');
    expect(engine.state.obstacles).toHaveLength(1);
  });

  it('restarts with a clean run', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(17) });
    engine.start();
    engine.state.score = 120;
    engine.state.obstacles.push({ id: 1, x: 100, y: 100, size: 26 });
    engine.restart();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.length).toBe(INITIAL_BODY);
    expect(engine.state.obstacles).toHaveLength(0);
    expect(engine.state.deathCause).toBeNull();
  });
});

describe('snake arena spawn safety', () => {
  it('rejects hazard spots on the head or on top of pickups', () => {
    const state = createInitialState();
    const head = state.body[0]!;
    expect(isObstacleSpotSafe(state, head.x, head.y)).toBe(false);
    expect(isObstacleSpotSafe(state, state.food.x, state.food.y)).toBe(false);
    expect(isObstacleSpotSafe(state, head.x + 300, head.y)).toBe(true);
  });

  it('grows hazard blocks away from the snake and the fruit', () => {
    const engine = new SnakeArenaEngine({ rng: mulberry32(18) });
    engine.start();
    for (let index = 0; index < 14; index += 1) {
      engine.state.food = foodAhead(engine, 0);
      engine.update(STEP);
    }
    expect(engine.state.foodsEaten).toBe(14);
    expect(engine.state.obstacles.length).toBe(7);
    for (const obstacle of engine.state.obstacles) {
      expect(obstacle.x).toBeGreaterThan(0);
      expect(obstacle.x).toBeLessThan(FIELD_SIZE);
      expect(obstacle.y).toBeGreaterThan(0);
      expect(obstacle.y).toBeLessThan(FIELD_SIZE);
      expect(minBodyDistance(engine.state, obstacle.x, obstacle.y)).toBeGreaterThan(40);
      expect(
        toroidalDistance(obstacle.x, obstacle.y, engine.state.food.x, engine.state.food.y),
      ).toBeGreaterThan(30);
      for (const other of engine.state.obstacles) {
        if (other.id === obstacle.id) continue;
        expect(toroidalDistance(obstacle.x, obstacle.y, other.x, other.y)).toBeGreaterThan(40);
      }
    }
  });
});
