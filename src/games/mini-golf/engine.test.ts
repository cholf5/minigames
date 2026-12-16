import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  CUP_CAPTURE_SPEED,
  GRASS_DECELERATION,
  HOLES,
  HOLE_COUNT,
  MAX_PUTT_SPEED,
  MAX_TOTAL_STROKES,
  MIN_PUTT_SPEED,
  MIN_TOTAL_STROKES,
  MiniGolfEngine,
  SAND_DECELERATION,
  TOTAL_PAR,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  aimFromDrag,
  holeScoreLabel,
  isNewBest,
  pointInZone,
  puttSpeed,
  sanitizeBest,
  scoreToParLabel,
  surfaceAt,
  type HoleDefinition,
  type MiniGolfEvent,
  type Vec2,
} from './engine';

function testHole(overrides: Partial<HoleDefinition> = {}): HoleDefinition {
  return {
    id: 1,
    name: '测试洞',
    par: 3,
    tee: { x: 150, y: 310 },
    cup: { x: 900, y: 580 },
    walls: [],
    pillars: [],
    sand: [],
    water: [],
    ...overrides,
  };
}

function makeEngine(holes: readonly HoleDefinition[] = [testHole()]): MiniGolfEngine {
  return new MiniGolfEngine({ holes });
}

function drain(engine: MiniGolfEngine, into: MiniGolfEvent[] = []): MiniGolfEvent[] {
  into.push(...engine.drainEvents());
  return into;
}

/** Advances the engine until the ball rests (or the hole ends), collecting events. */
function settle(engine: MiniGolfEngine, maxMs = 12_000): MiniGolfEvent[] {
  const events: MiniGolfEvent[] = [];
  for (let elapsed = 0; elapsed < maxMs && engine.engineStatus === 'rolling'; elapsed += 16) {
    engine.update(16);
    drain(engine, events);
  }
  return events;
}

function startEngine(holes: readonly HoleDefinition[] = [testHole()]): MiniGolfEngine {
  const engine = makeEngine(holes);
  engine.start();
  engine.drainEvents();
  return engine;
}

describe('course data', () => {
  it('has nine holes in order with a sensible par', () => {
    expect(HOLES).toHaveLength(9);
    expect(HOLE_COUNT).toBe(9);
    expect(HOLES.map((hole) => hole.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(TOTAL_PAR).toBe(30);
    for (const hole of HOLES) {
      expect(hole.name.trim().length).toBeGreaterThan(0);
      expect(hole.par).toBeGreaterThanOrEqual(2);
      expect(hole.par).toBeLessThanOrEqual(5);
    }
    expect(HOLES[0]!.par).toBe(2);
    expect(HOLES[HOLE_COUNT - 1]!.par).toBe(5);
  });

  it('keeps every tee, cup, wall and hazard inside the field', () => {
    for (const hole of HOLES) {
      for (const point of [hole.tee, hole.cup]) {
        expect(point.x).toBeGreaterThan(BALL_RADIUS * 3);
        expect(point.x).toBeLessThan(WORLD_WIDTH - BALL_RADIUS * 3);
        expect(point.y).toBeGreaterThan(BALL_RADIUS * 3);
        expect(point.y).toBeLessThan(WORLD_HEIGHT - BALL_RADIUS * 3);
      }
      for (const rect of hole.walls) {
        expect(rect.w).toBeGreaterThan(0);
        expect(rect.h).toBeGreaterThan(0);
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(rect.y + rect.h).toBeLessThanOrEqual(WORLD_HEIGHT);
      }
      for (const stone of hole.pillars) {
        expect(stone.r).toBeGreaterThan(0);
        expect(stone.x - stone.r).toBeGreaterThanOrEqual(0);
        expect(stone.x + stone.r).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(stone.y - stone.r).toBeGreaterThanOrEqual(0);
        expect(stone.y + stone.r).toBeLessThanOrEqual(WORLD_HEIGHT);
      }
      for (const zone of [...hole.sand, ...hole.water]) {
        if (zone.kind === 'circle') {
          expect(zone.r).toBeGreaterThan(0);
          expect(zone.x - zone.r).toBeGreaterThanOrEqual(0);
          expect(zone.x + zone.r).toBeLessThanOrEqual(WORLD_WIDTH);
          expect(zone.y - zone.r).toBeGreaterThanOrEqual(0);
          expect(zone.y + zone.r).toBeLessThanOrEqual(WORLD_HEIGHT);
        } else {
          expect(zone.w).toBeGreaterThan(0);
          expect(zone.h).toBeGreaterThan(0);
          expect(zone.x).toBeGreaterThanOrEqual(0);
          expect(zone.y).toBeGreaterThanOrEqual(0);
          expect(zone.x + zone.w).toBeLessThanOrEqual(WORLD_WIDTH);
          expect(zone.y + zone.h).toBeLessThanOrEqual(WORLD_HEIGHT);
        }
      }
    }
  });

  it('never starts on water and never hides the cup in a wall or pond', () => {
    for (const hole of HOLES) {
      expect(surfaceAt(hole, hole.tee.x, hole.tee.y)).not.toBe('water');
      expect(surfaceAt(hole, hole.cup.x, hole.cup.y)).not.toBe('water');
      for (const rect of hole.walls) {
        const insideCup =
          hole.cup.x >= rect.x - BALL_RADIUS &&
          hole.cup.x <= rect.x + rect.w + BALL_RADIUS &&
          hole.cup.y >= rect.y - BALL_RADIUS &&
          hole.cup.y <= rect.y + rect.h + BALL_RADIUS;
        const insideTee =
          hole.tee.x >= rect.x - BALL_RADIUS &&
          hole.tee.x <= rect.x + rect.w + BALL_RADIUS &&
          hole.tee.y >= rect.y - BALL_RADIUS &&
          hole.tee.y <= rect.y + rect.h + BALL_RADIUS;
        expect(insideCup).toBe(false);
        expect(insideTee).toBe(false);
      }
    }
  });

  it('keeps par non-decreasing overall and hazier later', () => {
    const pars = HOLES.map((hole) => hole.par);
    expect(pars).toEqual([...pars].sort((a, b) => a - b));
    for (const hole of HOLES.slice(1)) {
      expect(
        hole.walls.length + hole.pillars.length + hole.sand.length + hole.water.length,
      ).toBeGreaterThan(0);
    }
  });

  it('recognises zones by shape', () => {
    expect(pointInZone({ kind: 'circle', x: 10, y: 10, r: 5 }, 12, 12)).toBe(true);
    expect(pointInZone({ kind: 'circle', x: 10, y: 10, r: 5 }, 20, 20)).toBe(false);
    expect(pointInZone({ kind: 'rect', x: 0, y: 0, w: 10, h: 10, radius: 2 }, 5, 5)).toBe(true);
    expect(pointInZone({ kind: 'rect', x: 0, y: 0, w: 10, h: 10, radius: 2 }, 11, 5)).toBe(false);
    const hole = testHole({
      sand: [{ kind: 'circle', x: 300, y: 300, r: 50 }],
      water: [{ kind: 'rect', x: 600, y: 100, w: 80, h: 80, radius: 10 }],
    });
    expect(surfaceAt(hole, 300, 300)).toBe('sand');
    expect(surfaceAt(hole, 640, 140)).toBe('water');
    expect(surfaceAt(hole, 100, 100)).toBe('grass');
  });
});

describe('aim and power mapping', () => {
  it('turns a slingshot pull into the opposite direction', () => {
    const aim = aimFromDrag({ x: 100, y: 100 }, { x: 40, y: 180 }, 200);
    expect(aim.direction.x).toBeCloseTo(0.6, 6);
    expect(aim.direction.y).toBeCloseTo(-0.8, 6);
    expect(aim.power).toBeCloseTo(0.5, 6);
    expect(aim.pull).toBeCloseTo(100, 6);
  });

  it('treats a tap as no shot and clamps full power', () => {
    expect(aimFromDrag({ x: 0, y: 0 }, { x: 0, y: 0 }).power).toBe(0);
    expect(aimFromDrag({ x: 0, y: 0 }, { x: 3, y: 4 }).power).toBe(0);
    const full = aimFromDrag({ x: 0, y: 0 }, { x: -500, y: 0 }, 100);
    expect(full.power).toBe(1);
    expect(full.direction.x).toBeCloseTo(1, 6);
  });

  it('maps power onto the speed range', () => {
    expect(puttSpeed(0)).toBeCloseTo(MIN_PUTT_SPEED, 6);
    expect(puttSpeed(1)).toBeCloseTo(MAX_PUTT_SPEED, 6);
    expect(puttSpeed(0.5)).toBeCloseTo((MIN_PUTT_SPEED + MAX_PUTT_SPEED) / 2, 6);
    expect(puttSpeed(-3)).toBeCloseTo(MIN_PUTT_SPEED, 6);
    expect(puttSpeed(4)).toBeCloseTo(MAX_PUTT_SPEED, 6);
    expect(puttSpeed(Number.NaN)).toBeCloseTo(MIN_PUTT_SPEED, 6);
  });
});

describe('lifecycle and state machine', () => {
  it('starts idle and only putts while aiming', () => {
    const engine = makeEngine();
    expect(engine.engineStatus).toBe('idle');
    expect(engine.putt({ x: 1, y: 0 }, 0.5)).toBe(false);

    engine.start();
    expect(engine.engineStatus).toBe('aiming');
    expect(engine.holeNumber).toBe(1);
    expect(engine.putt({ x: 1, y: 0 }, 0)).toBe(false);
    expect(engine.putt({ x: 0, y: 0 }, 0.8)).toBe(false);
    expect(engine.putt({ x: 1, y: 0 }, 0.5)).toBe(true);
    expect(engine.engineStatus).toBe('rolling');
    expect(engine.strokeCount).toBe(1);
    expect(engine.putt({ x: 1, y: 0 }, 0.5)).toBe(false);
  });

  it('freezes the ball while paused and continues afterwards', () => {
    const engine = startEngine();
    engine.putt({ x: 1, y: 0 }, 0.6);
    for (let i = 0; i < 6; i += 1) engine.update(16);
    engine.pause();
    expect(engine.engineStatus).toBe('paused');
    const frozen = engine.ballPosition;
    for (let i = 0; i < 40; i += 1) engine.update(16);
    expect(engine.ballPosition).toEqual(frozen);
    expect(engine.engineStatus).toBe('paused');
    engine.resume();
    expect(engine.engineStatus).toBe('rolling');
    for (let i = 0; i < 4; i += 1) engine.update(16);
    expect(engine.ballPosition.x).toBeGreaterThan(frozen.x);
  });

  it('can pause while aiming without launching', () => {
    const engine = startEngine();
    engine.pause();
    expect(engine.engineStatus).toBe('paused');
    expect(engine.putt({ x: 1, y: 0 }, 0.5)).toBe(false);
    engine.resume();
    expect(engine.engineStatus).toBe('aiming');
    expect(engine.putt({ x: 1, y: 0 }, 0.5)).toBe(true);
  });
});

describe('rolling physics', () => {
  it('rolls, slows and comes to rest, then returns to aiming', () => {
    const engine = startEngine();
    const start = engine.ballPosition;
    engine.putt({ x: 1, y: 0 }, 0.5);
    const events = settle(engine);
    const end = engine.ballPosition;
    expect(end.x).toBeGreaterThan(start.x + 150);
    expect(end.y).toBeCloseTo(start.y, 6);
    expect(engine.ballSpeed).toBe(0);
    expect(engine.engineStatus).toBe('aiming');
    expect(events.some((event) => event.type === 'stopped')).toBe(true);
    expect(engine.strokeCount).toBe(1);
  });

  it('travels farther with more power', () => {
    const soft = startEngine();
    soft.putt({ x: 1, y: 0 }, 0.3);
    settle(soft);
    const hard = startEngine();
    hard.putt({ x: 1, y: 0 }, 0.7);
    settle(hard);
    expect(hard.ballPosition.x).toBeGreaterThan(soft.ballPosition.x + 100);
  });

  it('approaches the analytic grass stopping distance', () => {
    const engine = startEngine();
    const speed = puttSpeed(0.5);
    engine.putt({ x: 1, y: 0 }, 0.5);
    settle(engine);
    const expected = 150 + (speed * speed) / (2 * GRASS_DECELERATION);
    expect(engine.ballPosition.x).toBeGreaterThan(expected - 12);
    expect(engine.ballPosition.x).toBeLessThan(expected + 12);
  });

  it('is deterministic', () => {
    const run = (): Vec2 => {
      const engine = startEngine();
      engine.putt({ x: 0.8, y: -0.3 }, 0.62);
      settle(engine);
      return engine.ballPosition;
    };
    expect(run()).toEqual(run());
  });

  it('clamps giant frame deltas', () => {
    const engine = startEngine();
    engine.putt({ x: 1, y: 0 }, 0.5);
    const before = engine.ballPosition.x;
    engine.update(5000);
    expect(engine.ballPosition.x - before).toBeLessThan(120);
  });
});

describe('bounces', () => {
  it('bounces off the field boundary and stays inside', () => {
    const engine = startEngine([testHole({ cup: { x: 950, y: 600 } })]);
    engine.putt({ x: 0, y: -1 }, 1);
    const events = settle(engine);
    expect(events.some((event) => event.type === 'bounce')).toBe(true);
    const pos = engine.ballPosition;
    expect(pos.x).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6);
    expect(pos.x).toBeLessThanOrEqual(WORLD_WIDTH - BALL_RADIUS + 1e-6);
    expect(pos.y).toBeGreaterThanOrEqual(BALL_RADIUS - 1e-6);
    expect(pos.y).toBeLessThanOrEqual(WORLD_HEIGHT - BALL_RADIUS + 1e-6);
  });

  it('cannot pass through a stone wall', () => {
    const engine = startEngine([
      testHole({
        walls: [{ x: 400, y: 250, w: 30, h: 120 }],
        cup: { x: 900, y: 580 },
      }),
    ]);
    engine.putt({ x: 1, y: 0 }, 1);
    const events = settle(engine);
    expect(events.some((event) => event.type === 'bounce')).toBe(true);
    expect(engine.ballPosition.x).toBeLessThan(400 - BALL_RADIUS + 1e-6);
  });

  it('bounces off a round stone pillar', () => {
    const engine = startEngine([
      testHole({
        pillars: [{ x: 400, y: 310, r: 30 }],
        cup: { x: 900, y: 580 },
      }),
    ]);
    engine.putt({ x: 1, y: 0 }, 0.8);
    const events = settle(engine);
    expect(events.some((event) => event.type === 'bounce')).toBe(true);
    expect(engine.ballPosition.x).toBeLessThan(400);
  });
});

describe('sand and water', () => {
  it('sand slows the ball much more than grass', () => {
    const grass = startEngine();
    grass.putt({ x: 1, y: 0 }, 0.55);
    settle(grass);

    const sandHole = testHole({ sand: [{ kind: 'circle', x: 400, y: 310, r: 80 }] });
    const sand = startEngine([sandHole]);
    sand.putt({ x: 1, y: 0 }, 0.55);
    settle(sand);

    expect(SAND_DECELERATION).toBeGreaterThan(GRASS_DECELERATION);
    expect(sand.ballPosition.x).toBeLessThan(grass.ballPosition.x - 100);
    expect(surfaceAt(sandHole, sand.ballPosition.x, sand.ballPosition.y)).toBe('sand');
  });

  it('water costs a penalty stroke and returns the ball to the shot start', () => {
    const engine = startEngine([testHole({ water: [{ kind: 'circle', x: 450, y: 310, r: 60 }] })]);
    engine.putt({ x: 1, y: 0 }, 0.5);
    const events = settle(engine);
    const water = events.find((event) => event.type === 'water');
    expect(water).toBeDefined();
    if (water?.type === 'water') {
      expect(water.penalty).toBe(1);
      expect(water.strokes).toBe(2);
      expect(Math.hypot(water.x - 450, water.y - 310)).toBeLessThanOrEqual(61);
    }
    expect(engine.strokeCount).toBe(2);
    expect(engine.totalStrokes).toBe(2);
    expect(engine.ballPosition).toEqual({ x: 150, y: 310 });
    expect(engine.ballSpeed).toBe(0);
    expect(engine.engineStatus).toBe('aiming');
  });

  it('accumulates water penalties across attempts', () => {
    const engine = startEngine([testHole({ water: [{ kind: 'circle', x: 450, y: 310, r: 60 }] })]);
    engine.putt({ x: 1, y: 0 }, 0.5);
    settle(engine);
    expect(engine.strokeCount).toBe(2);
    engine.putt({ x: 1, y: 0 }, 0.5);
    settle(engine);
    expect(engine.strokeCount).toBe(4);
    expect(engine.ballPosition.x).toBe(150);
  });
});

describe('cup, scores and the nine-hole flow', () => {
  it('sinks a slow ball in the cup and finishes a one-hole course', () => {
    const engine = startEngine([testHole({ cup: { x: 500, y: 310 }, par: 2 })]);
    engine.putt({ x: 1, y: 0 }, 0.64);
    const events = settle(engine);
    const sunk = events.find((event) => event.type === 'sunk');
    expect(sunk).toBeDefined();
    if (sunk?.type === 'sunk') {
      expect(sunk.strokes).toBe(1);
      expect(sunk.hole).toBe(1);
      expect(sunk.par).toBe(2);
      expect(sunk.scores).toEqual([1]);
      expect(sunk.total).toBe(1);
      expect(sunk.last).toBe(true);
    }
    expect(engine.engineStatus).toBe('finished');
    expect(engine.holeScores).toEqual([1]);
    expect(engine.summary.total).toBe(1);
    expect(engine.summary.totalPar).toBe(2);
    expect(engine.summary.diff).toBe(-1);
    expect(events.some((event) => event.type === 'finished')).toBe(true);
  });

  it('lets a fast ball roll over the cup', () => {
    const engine = startEngine([testHole({ cup: { x: 500, y: 310 }, water: [], walls: [] })]);
    engine.putt({ x: 1, y: 0 }, 1);
    // One short burst: the ball passes the cup at full speed and must not sink there.
    let sunkWhileFast = false;
    for (let i = 0; i < 60; i += 1) {
      engine.update(16);
      for (const event of engine.drainEvents()) {
        if (event.type === 'sunk') sunkWhileFast = true;
      }
      if (engine.ballPosition.x > 640) break;
    }
    expect(engine.ballPosition.x).toBeGreaterThan(500 + 20);
    expect(sunkWhileFast).toBe(false);
    expect(CUP_CAPTURE_SPEED).toBeLessThan(MAX_PUTT_SPEED);
  });

  it('advances through all nine holes and sums the scorecard', () => {
    const holes: HoleDefinition[] = Array.from({ length: 9 }, (_, index) =>
      testHole({
        id: index + 1,
        name: `洞 ${index + 1}`,
        par: 2,
        tee: { x: 300, y: 310 },
        cup: { x: 340, y: 310 },
      }),
    );
    const engine = startEngine(holes);
    const allEvents: MiniGolfEvent[] = [];
    for (let hole = 0; hole < 9; hole += 1) {
      expect(engine.holeNumber).toBe(hole + 1);
      expect(engine.putt({ x: 1, y: 0 }, 0.2)).toBe(true);
      for (let elapsed = 0; elapsed < 6000 && engine.engineStatus === 'rolling'; elapsed += 16) {
        engine.update(16);
        drain(engine, allEvents);
      }
      expect(engine.engineStatus === 'aiming' || engine.engineStatus === 'finished').toBe(true);
    }
    expect(engine.engineStatus).toBe('finished');
    expect(engine.holeScores).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(engine.summary.total).toBe(9);
    expect(engine.summary.totalPar).toBe(18);
    expect(engine.summary.diff).toBe(-9);
    const sunkEvents = allEvents.filter((event) => event.type === 'sunk');
    expect(sunkEvents).toHaveLength(9);
    expect(allEvents.filter((event) => event.type === 'hole-start')).toHaveLength(8);
    expect(allEvents.filter((event) => event.type === 'finished')).toHaveLength(1);
  });

  it('restarts with a fresh scorecard', () => {
    const engine = startEngine([testHole({ cup: { x: 500, y: 310 } })]);
    engine.putt({ x: 1, y: 0 }, 0.64);
    settle(engine);
    expect(engine.engineStatus).toBe('finished');
    engine.start();
    expect(engine.engineStatus).toBe('aiming');
    expect(engine.holeNumber).toBe(1);
    expect(engine.strokeCount).toBe(0);
    expect(engine.holeScores).toEqual([]);
    expect(engine.totalStrokes).toBe(0);
  });

  it('tracks the stroke total through partial holes', () => {
    const holes = [
      testHole({ id: 1, tee: { x: 300, y: 310 }, cup: { x: 340, y: 310 }, par: 2 }),
      testHole({ id: 2, tee: { x: 300, y: 310 }, cup: { x: 340, y: 310 }, par: 3 }),
    ];
    const engine = startEngine(holes);
    engine.putt({ x: 1, y: 0 }, 0.2);
    settle(engine);
    expect(engine.holeNumber).toBe(2);
    expect(engine.totalStrokes).toBe(1);
    engine.putt({ x: 0, y: 1 }, 0.2);
    expect(engine.totalStrokes).toBe(2);
    expect(engine.summary.total).toBe(2);
  });
});

describe('records and labels', () => {
  it('sanitises persisted best totals', () => {
    expect(sanitizeBest(30)).toBe(30);
    expect(sanitizeBest(30.9)).toBe(30);
    expect(sanitizeBest(MIN_TOTAL_STROKES)).toBe(MIN_TOTAL_STROKES);
    expect(sanitizeBest(MAX_TOTAL_STROKES)).toBe(MAX_TOTAL_STROKES);
    expect(sanitizeBest(MAX_TOTAL_STROKES + 1)).toBe(0);
    expect(sanitizeBest(8)).toBe(0);
    expect(sanitizeBest(0)).toBe(0);
    expect(sanitizeBest(-4)).toBe(0);
    expect(sanitizeBest('30')).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(undefined)).toBe(0);
  });

  it('compares totals against the stored record', () => {
    expect(isNewBest(32, 0)).toBe(true);
    expect(isNewBest(32, 40)).toBe(true);
    expect(isNewBest(40, 40)).toBe(false);
    expect(isNewBest(41, 40)).toBe(false);
    expect(isNewBest(0, 40)).toBe(false);
    expect(isNewBest(Number.NaN, 40)).toBe(false);
  });

  it('labels hole and round results', () => {
    expect(holeScoreLabel(1, 3)).toBe('一杆进洞！');
    expect(holeScoreLabel(2, 3)).toBe('小鸟球');
    expect(holeScoreLabel(3, 3)).toBe('标准杆');
    expect(holeScoreLabel(4, 3)).toBe('柏忌');
    expect(holeScoreLabel(5, 3)).toBe('双柏忌');
    expect(holeScoreLabel(6, 3)).toBe('+3 杆');
    expect(holeScoreLabel(1, 5)).toBe('一杆进洞！');
    expect(holeScoreLabel(3, 5)).toBe('老鹰球');
    expect(scoreToParLabel(0)).toBe('E');
    expect(scoreToParLabel(3)).toBe('+3');
    expect(scoreToParLabel(-2)).toBe('-2');
  });
});
