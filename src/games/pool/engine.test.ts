import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  BREAK_SPOT,
  CUE_BALL_ID,
  MAX_SHOT_SPEED,
  MIN_SHOT_SPEED,
  POCKETS,
  PoolEngine,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  castCushion,
  createBalls,
  findCueSpot,
  previewAim,
  rackPositions,
  type Ball,
} from './engine';

function ball(
  id: number,
  x: number,
  y: number,
  vx = 0,
  vy = 0,
  pocketed = false,
): Ball {
  return { id, x, y, vx, vy, pocketed };
}

/** Engine already in the shooting state with a hand-built table. */
function shootingEngine(balls: Ball[]): PoolEngine {
  const engine = new PoolEngine();
  engine.start();
  engine.balls = balls;
  engine.status = 'shooting';
  return engine;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('rack and cue ball', () => {
  it('racks nine numbered balls plus the cue ball', () => {
    const balls = createBalls();
    expect(balls).toHaveLength(10);
    expect(balls.map((item) => item.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const cue = balls[0]!;
    expect(cue.id).toBe(CUE_BALL_ID);
    expect(cue.x).toBe(BREAK_SPOT.x);
    expect(cue.y).toBe(BREAK_SPOT.y);
  });

  it('keeps every racked ball inside the cushions without overlaps', () => {
    const balls = createBalls(seededRandom(11));
    for (const item of balls) {
      expect(item.x).toBeGreaterThanOrEqual(BALL_RADIUS);
      expect(item.x).toBeLessThanOrEqual(TABLE_WIDTH - BALL_RADIUS);
      expect(item.y).toBeGreaterThanOrEqual(BALL_RADIUS);
      expect(item.y).toBeLessThanOrEqual(TABLE_HEIGHT - BALL_RADIUS);
    }
    for (let left = 0; left < balls.length; left += 1) {
      for (let right = left + 1; right < balls.length; right += 1) {
        const a = balls[left]!;
        const b = balls[right]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BALL_RADIUS * 2 - 0.1);
      }
    }
  });

  it('puts the nine ball in the centre of the diamond', () => {
    const spots = rackPositions();
    const nine = spots.find((spot) => spot.id === 9)!;
    const one = spots.find((spot) => spot.id === 1)!;
    expect(nine.x).toBeGreaterThan(one.x);
    expect(nine.y).toBeCloseTo(TABLE_HEIGHT / 2, 6);
  });
});

describe('shooting', () => {
  it('starts with the cue ball on the break spot', () => {
    const engine = new PoolEngine();
    engine.start();
    expect(engine.status).toBe('aiming');
    expect(engine.strokes).toBe(0);
    expect(engine.fouls).toBe(0);
    expect(engine.remaining).toBe(9);
    expect(engine.nextTargetId).toBe(1);
  });

  it('maps power onto speed and direction', () => {
    const engine = new PoolEngine();
    engine.start();
    expect(engine.shoot(0, 1)).toBe(true);
    const cue = engine.cueBall!;
    expect(engine.status).toBe('shooting');
    expect(engine.strokes).toBe(1);
    expect(Math.hypot(cue.vx, cue.vy)).toBeCloseTo(MAX_SHOT_SPEED, 4);
    expect(cue.vy).toBeCloseTo(0, 6);
    expect(engine.shoot(0, 1)).toBe(false);

    engine.start();
    engine.shoot(Math.PI / 2, 0);
    const softCue = engine.cueBall!;
    expect(Math.hypot(softCue.vx, softCue.vy)).toBeCloseTo(MIN_SHOT_SPEED, 4);
    expect(softCue.vy).toBeCloseTo(MIN_SHOT_SPEED, 4);
  });

  it('clamps power and ignores non-finite input', () => {
    const engine = new PoolEngine();
    engine.start();
    engine.shoot(Number.NaN, 5);
    const cue = engine.cueBall!;
    expect(Math.hypot(cue.vx, cue.vy)).toBeCloseTo(MAX_SHOT_SPEED, 4);
    expect(cue.vy).toBeCloseTo(0, 6);
  });

  it('refuses to shoot while the table is idle', () => {
    const engine = new PoolEngine();
    expect(engine.shoot(0, 1)).toBe(false);
    expect(engine.strokes).toBe(0);
  });
});

describe('rolling and cushions', () => {
  it('slows a rolling ball to a stop and returns to aiming', () => {
    const engine = shootingEngine([ball(0, 250, 250, 420, 0), ball(1, 900, 400)]);
    engine.strokes = 1;
    for (let frame = 0; frame < 480 && engine.status === 'shooting'; frame += 1) {
      engine.advance(1 / 60);
    }
    expect(engine.status).toBe('aiming');
    expect(engine.cueBall?.vx).toBe(0);
    expect(engine.cueBall?.vy).toBe(0);
  });

  it('bounces off the right cushion, losing some energy', () => {
    const engine = shootingEngine([ball(0, 960, 250, 320, 0), ball(1, 500, 100)]);
    engine.strokes = 1;
    const events = engine.advance(0.2);
    const cue = engine.cueBall!;
    expect(cue.x).toBeLessThanOrEqual(TABLE_WIDTH - BALL_RADIUS + 1e-6);
    expect(cue.vx).toBeLessThan(0);
    expect(Math.abs(cue.vx)).toBeLessThan(320);
    expect(events.some((event) => event.type === 'cushion')).toBe(true);
  });

  it('bounces off the top cushion', () => {
    const engine = shootingEngine([ball(0, 400, 40, 0, -240), ball(1, 700, 400)]);
    engine.advance(0.3);
    const cue = engine.cueBall!;
    expect(cue.y).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6);
    expect(cue.vy).toBeGreaterThan(0);
  });

  it('does not tunnel through an object ball at full speed', () => {
    const engine = shootingEngine([ball(0, 300, 250), ball(1, 700, 250), ball(2, 900, 100)]);
    engine.status = 'aiming';
    engine.shoot(0, 1);
    const events = engine.advance(0.35);
    const one = engine.balls.find((item) => item.id === 1)!;
    expect(events.some((event) => event.type === 'ball')).toBe(true);
    expect(one.vx).toBeGreaterThan(100);
    expect(one.x).toBeGreaterThan(700);
  });

  it('reports no events when not shooting', () => {
    const engine = new PoolEngine();
    engine.start();
    expect(engine.advance(1 / 60)).toEqual([]);
    const shooting = shootingEngine([ball(0, 250, 250, 300, 0), ball(1, 900, 400)]);
    expect(shooting.advance(0)).toEqual([]);
    expect(shooting.advance(Number.NaN)).toEqual([]);
  });
});

describe('ball collisions', () => {
  it('transfers momentum in a head-on collision', () => {
    const engine = shootingEngine([ball(0, 400, 250, 600, 0), ball(1, 430, 250)]);
    const events = engine.advance(0.1);
    const cue = engine.cueBall!;
    const one = engine.balls.find((item) => item.id === 1)!;
    expect(one.vx).toBeGreaterThan(500);
    expect(Math.abs(cue.vx)).toBeLessThan(60);
    expect(events.some((event) => event.type === 'ball')).toBe(true);
  });

  it('keeps total momentum across an angled collision', () => {
    const engine = shootingEngine([ball(0, 400, 250, 500, 120), ball(1, 435, 262)]);
    const before = { x: 500, y: 120 };
    engine.advance(0.08);
    const cue = engine.cueBall!;
    const one = engine.balls.find((item) => item.id === 1)!;
    expect(cue.vx + one.vx).toBeGreaterThan(before.x * 0.86);
    expect(cue.vx + one.vx).toBeLessThan(before.x);
    expect(cue.vy + one.vy).toBeGreaterThan(before.y * 0.86);
    expect(cue.vy + one.vy).toBeLessThan(before.y);
  });

  it('separates overlapping balls', () => {
    const engine = shootingEngine([ball(0, 400, 250, 0, 0), ball(1, 405, 250, 0, 0)]);
    engine.advance(1 / 240);
    const cue = engine.cueBall!;
    const one = engine.balls.find((item) => item.id === 1)!;
    expect(Math.hypot(cue.x - one.x, cue.y - one.y)).toBeGreaterThanOrEqual(
      BALL_RADIUS * 2 - 0.5,
    );
  });
});

describe('pockets and fouls', () => {
  it('drops a ball that reaches a side pocket', () => {
    const engine = shootingEngine([ball(0, 400, 250), ball(1, 500, 12), ball(2, 900, 100)]);
    engine.strokes = 1;
    const events = engine.advance(1 / 60);
    const one = engine.balls.find((item) => item.id === 1)!;
    expect(one.pocketed).toBe(true);
    expect(engine.remaining).toBe(1);
    expect(events.some((event) => event.type === 'pocket' && event.ballId === 1)).toBe(true);
  });

  it('drops a ball in a corner pocket and ignores balls on the table', () => {
    const engine = shootingEngine([ball(0, 400, 250), ball(1, 8, 8), ball(2, 500, 250)]);
    engine.advance(1 / 60);
    expect(engine.balls.find((item) => item.id === 1)?.pocketed).toBe(true);
    expect(engine.balls.find((item) => item.id === 2)?.pocketed).toBe(false);
    expect(engine.remaining).toBe(1);
  });

  it('resets the cue ball, adds a penalty stroke and reports a foul', () => {
    const engine = shootingEngine([ball(0, 500, 10), ball(1, 900, 250)]);
    engine.strokes = 1;
    const events = engine.advance(1 / 60);
    const cue = engine.cueBall!;
    expect(engine.fouls).toBe(1);
    expect(engine.strokes).toBe(2);
    expect(cue.pocketed).toBe(false);
    expect(cue.x).toBeCloseTo(BREAK_SPOT.x, 6);
    expect(cue.y).toBeCloseTo(BREAK_SPOT.y, 6);
    expect(engine.status).toBe('aiming');
    expect(events.some((event) => event.type === 'foul')).toBe(true);
  });

  it('finds a free break-area spot when the break spot is occupied', () => {
    const balls = [ball(0, 500, 250, 0, 0, true), ball(1, BREAK_SPOT.x, BREAK_SPOT.y)];
    const spot = findCueSpot(balls);
    expect(Math.hypot(spot.x - BREAK_SPOT.x, spot.y - BREAK_SPOT.y)).toBeGreaterThan(
      BALL_RADIUS * 2,
    );
    expect(spot.x).toBeLessThanOrEqual(360);
  });

  it('uses all six pockets', () => {
    expect(POCKETS).toHaveLength(6);
    for (const pocket of POCKETS) {
      const engine = shootingEngine([ball(0, 400, 250), ball(5, pocket.x, pocket.y)]);
      engine.advance(1 / 60);
      expect(engine.balls.find((item) => item.id === 5)?.pocketed).toBe(true);
    }
  });
});

describe('clear and completion', () => {
  it('finishes when the last target ball is pocketed', () => {
    const targets = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ball(id, 500, 250, 0, 0, true));
    const engine = shootingEngine([ball(0, 250, 250), ...targets]);
    engine.strokes = 6;
    const events = engine.advance(1 / 60);
    expect(engine.remaining).toBe(0);
    expect(engine.status).toBe('finished');
    const clear = events.find((event) => event.type === 'clear');
    expect(clear).toEqual({ type: 'clear', strokes: 6, fouls: 0 });
    expect(engine.nextTargetId).toBeNull();
  });

  it('counts the foul penalty even when the last ball drops', () => {
    const targets = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ball(id, 500, 250, 0, 0, true));
    const engine = shootingEngine([ball(0, 500, 12), ...targets]);
    engine.strokes = 4;
    const events = engine.advance(1 / 60);
    expect(engine.fouls).toBe(1);
    expect(engine.strokes).toBe(5);
    expect(engine.status).toBe('finished');
    expect(events.some((event) => event.type === 'foul')).toBe(true);
    expect(events.some((event) => event.type === 'clear')).toBe(true);
  });

  it('tracks the lowest remaining ball as the next target', () => {
    const engine = new PoolEngine();
    engine.start();
    engine.balls = engine.balls.map((item) =>
      item.id === 1 || item.id === 2 ? { ...item, pocketed: true } : item,
    );
    expect(engine.remaining).toBe(7);
    expect(engine.nextTargetId).toBe(3);
  });
});

describe('aim preview', () => {
  it('stops at the cushion', () => {
    const preview = previewAim([ball(0, 250, 250)], 0)!;
    expect(preview.hitBallId).toBeNull();
    expect(preview.end.x).toBeCloseTo(TABLE_WIDTH - BALL_RADIUS, 6);
    expect(preview.end.y).toBeCloseTo(250, 6);
    expect(preview.bounce).not.toBeNull();
    expect(preview.bounce!.to.x).toBeLessThan(preview.end.x);
    expect(preview.bounce!.to.y).toBeCloseTo(250, 6);
  });

  it('stops at the first object ball', () => {
    const preview = previewAim([ball(0, 250, 250), ball(3, 500, 250)], 0)!;
    expect(preview.hitBallId).toBe(3);
    expect(preview.end.x).toBeCloseTo(500 - BALL_RADIUS * 2, 6);
    expect(preview.hitPoint).toEqual(preview.end);
  });

  it('draws one reflected cushion segment', () => {
    const preview = previewAim([ball(0, 250, 250)], -Math.PI / 4)!;
    expect(preview.bounce).not.toBeNull();
    expect(preview.bounce!.to.y).toBeGreaterThan(preview.end.y);
    expect(preview.bounce!.to.x).toBeGreaterThan(preview.end.x);
  });

  it('returns null without a cue ball', () => {
    expect(previewAim([ball(0, 250, 250, 0, 0, true)], 0)).toBeNull();
  });

  it('measures cushion distance in the cue direction', () => {
    expect(castCushion(250, 250, 1, 0)).toBeCloseTo(TABLE_WIDTH - BALL_RADIUS - 250, 6);
    expect(castCushion(250, 250, -1, 0)).toBeCloseTo(250 - BALL_RADIUS, 6);
    expect(castCushion(250, 250, 0, 1)).toBeCloseTo(TABLE_HEIGHT - BALL_RADIUS - 250, 6);
  });
});
