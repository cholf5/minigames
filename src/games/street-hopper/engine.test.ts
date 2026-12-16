import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_TIME_LIMIT,
  COLS,
  HOP_COOLDOWN,
  HOME_COLS,
  HOME_POINTS,
  LANE_MARGIN,
  LEVEL_CLEAR_BASE,
  LEVEL_TIME_BONUS,
  MAX_SPEED_MULTIPLIER,
  MIN_TIME_LIMIT,
  START_LIVES,
  START_ROW,
  START_X,
  StreetHopperEngine,
  buildLanes,
  entitiesForLane,
  homeSlotAt,
  speedMultiplierForLevel,
  timeLimitForLevel,
  type Direction,
  type Lane,
} from './engine';

function makeEngine(seed = 7): StreetHopperEngine {
  return new StreetHopperEngine({ rng: mulberry32(seed) });
}

/** Stops every lane and parks its entities far off-screen. */
function freezeLanes(engine: StreetHopperEngine): void {
  for (const lane of engine.lanes) {
    lane.speed = 0;
    lane.offset = 0;
    lane.loop = 1000;
    lane.bases = [500];
    lane.lengths = [1];
    lane.period = 1000;
  }
}

function laneByRow(engine: StreetHopperEngine, row: number): Lane {
  const lane = engine.lanes.find((candidate) => candidate.row === row);
  if (!lane) throw new Error(`Missing lane for row ${row}`);
  return lane;
}

/** Places one entity so its left edge is exactly at x. */
function placeEntity(engine: StreetHopperEngine, row: number, x: number, length: number): Lane {
  const lane = laneByRow(engine, row);
  lane.loop = 1000;
  lane.bases = [x + LANE_MARGIN];
  lane.lengths = [length];
  lane.offset = 0;
  lane.speed = 0;
  lane.direction = 1;
  return lane;
}

/** Ends the hop cooldown without moving long enough to matter. */
function clearCooldown(engine: StreetHopperEngine): void {
  engine.update(HOP_COOLDOWN + 0.005);
}

function hop(engine: StreetHopperEngine, direction: Direction): boolean {
  return engine.tryHop(direction);
}

function eventTypes(engine: StreetHopperEngine): string[] {
  return engine.drainEvents().map((event) => event.type);
}

describe('Street Hopper engine', () => {
  it('starts idle with a full life bar, level 1 and empty homes', () => {
    const engine = makeEngine();
    expect(engine.status).toBe('idle');
    expect(engine.lives).toBe(START_LIVES);
    expect(engine.level).toBe(1);
    expect(engine.score).toBe(0);
    expect(engine.timeLeft).toBe(BASE_TIME_LIMIT);
    expect(engine.player).toEqual({ x: START_X, row: START_ROW });
    expect(engine.homes).toEqual([false, false, false, false, false]);
    expect(engine.lanes).toHaveLength(10);
    expect(engine.lanes.map((lane) => lane.row).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 7, 8, 9, 10, 11,
    ]);
  });

  it('start/restart transition through idle and clear the previous run', () => {
    const engine = makeEngine();
    engine.start();
    expect(engine.status).toBe('playing');
    engine.score = 500;
    engine.lives = 1;
    engine.level = 3;
    engine.restart();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.lives).toBe(START_LIVES);
    expect(engine.level).toBe(1);
    expect(engine.drainEvents()).toEqual([]);
  });

  it('supports the idle → playing → paused → playing → finished state machine', () => {
    const engine = makeEngine();
    engine.start();
    engine.pause();
    expect(engine.status).toBe('paused');
    engine.resume();
    expect(engine.status).toBe('playing');
    const lane = laneByRow(engine, 3);
    const before = lane.offset;
    engine.pause();
    engine.update(1);
    expect(lane.offset).toBe(before);
    expect(engine.timeLeft).toBe(BASE_TIME_LIMIT);
    engine.resume();
    engine.update(0.1);
    expect(lane.offset).not.toBe(before);
    engine.lives = 1;
    engine.timeLeft = 0.01;
    engine.update(0.02);
    expect(engine.status).toBe('finished');
    expect(eventTypes(engine)).toContain('game-over');
  });

  it('hops in four directions with bounds and cooldown', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);

    expect(hop(engine, 'up')).toBe(true);
    expect(engine.player).toEqual({ x: START_X, row: 11 });
    expect(hop(engine, 'down')).toBe(false); // cooldown
    clearCooldown(engine);
    expect(hop(engine, 'left')).toBe(true);
    expect(engine.player).toEqual({ x: START_X - 1, row: 11 });
    clearCooldown(engine);
    expect(hop(engine, 'right')).toBe(true);
    clearCooldown(engine);
    expect(hop(engine, 'right')).toBe(true);
    clearCooldown(engine);
    expect(hop(engine, 'down')).toBe(true);
    expect(engine.player.row).toBe(12);
    expect(hop(engine, 'down')).toBe(false); // bottom edge
    clearCooldown(engine);
    for (let step = 0; step < 6; step += 1) {
      expect(hop(engine, 'up')).toBe(true);
      clearCooldown(engine);
    }
    expect(engine.player.row).toBe(6);
  });

  it('rejects hops outside the left and right edges', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    engine.player = { x: 0.5, row: 11 };
    expect(hop(engine, 'left')).toBe(false);
    engine.player = { x: COLS - 0.5, row: 11 };
    expect(hop(engine, 'right')).toBe(false);
    expect(engine.player.x).toBe(COLS - 0.5);
  });

  it('scores forward progress once per row, without farming back-and-forth', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);

    for (let step = 0; step < 5; step += 1) {
      expect(hop(engine, 'up')).toBe(true);
      clearCooldown(engine);
    }
    expect(engine.player.row).toBe(7);
    expect(engine.score).toBe(50);

    expect(hop(engine, 'down')).toBe(true);
    clearCooldown(engine);
    expect(hop(engine, 'up')).toBe(true);
    clearCooldown(engine);
    expect(engine.player.row).toBe(7);
    expect(engine.score).toBe(50);
  });

  it('loses a life and respawns when a vehicle covers the player', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    placeEntity(engine, 9, 6.0, 1.4);
    engine.player = { x: 6.5, row: 9 };

    engine.update(0.02);
    expect(engine.lives).toBe(2);
    expect(engine.status).toBe('playing');
    expect(engine.player).toEqual({ x: START_X, row: START_ROW });
    const events = engine.drainEvents();
    expect(events.some((event) => event.type === 'hit')).toBe(true);
  });

  it('detects a vehicle on the row the player hops into', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    placeEntity(engine, 9, 6.0, 1.4);
    engine.player = { x: 6.5, row: 10 };

    expect(hop(engine, 'up')).toBe(true);
    expect(engine.lives).toBe(2);
    expect(engine.player.row).toBe(START_ROW);
  });

  it('boards a log, rides with it and stays on while hopping across the deck', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    placeEntity(engine, 5, 5.0, 2.5);
    engine.player = { x: 6.5, row: 6 };

    expect(hop(engine, 'up')).toBe(true);
    expect(engine.player.row).toBe(5);
    expect(engine.ride).not.toBeNull();

    const lane = laneByRow(engine, 5);
    lane.speed = 1.5;
    const startX = engine.player.x;
    engine.update(0.1);
    expect(engine.player.x).toBeCloseTo(startX + 0.15, 5);

    const boardX = engine.player.x;
    expect(hop(engine, 'right')).toBe(true);
    expect(engine.ride).not.toBeNull();
    expect(engine.player.x).toBeCloseTo(boardX + 1, 5);
  });

  it('drowns when landing in the river without a log', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    engine.player = { x: 6.5, row: 6 };

    expect(hop(engine, 'up')).toBe(true);
    expect(engine.lives).toBe(2);
    expect(engine.player.row).toBe(START_ROW);
    expect(eventTypes(engine)).toContain('drown');
  });

  it('drowns when a log carries the player out of the field', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    const lane = placeEntity(engine, 5, 11.4, 3);
    engine.player = { x: COLS - 0.5, row: 6 };
    expect(hop(engine, 'up')).toBe(true);
    expect(engine.ride).not.toBeNull();

    lane.speed = 2;
    lane.direction = 1;
    engine.update(0.1);
    expect(engine.lives).toBe(3);
    expect(engine.player.x).toBeGreaterThan(COLS - 0.6);
    engine.update(0.1);
    expect(engine.lives).toBe(2);
    expect(engine.player).toEqual({ x: START_X, row: START_ROW });
    expect(eventTypes(engine)).toContain('drown');
  });

  it('drowns when stepping off the end of a log', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    placeEntity(engine, 5, 4.0, 2);
    engine.player = { x: 6.0, row: 6 };
    expect(hop(engine, 'up')).toBe(true);
    expect(engine.ride).not.toBeNull();
    clearCooldown(engine);

    expect(hop(engine, 'right')).toBe(true); // 7.0 is past the deck (4..6) → drown
    expect(engine.lives).toBe(2);
  });

  it('fills a home slot, scores it and returns to the start', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    engine.player = { x: 6.5, row: 1 };

    expect(hop(engine, 'up')).toBe(true);
    expect(engine.homes[2]).toBe(true);
    expect(engine.score).toBe(HOME_POINTS);
    expect(engine.player).toEqual({ x: START_X, row: START_ROW });
    expect(engine.level).toBe(1);
    const events = engine.drainEvents();
    expect(events.some((event) => event.type === 'home')).toBe(true);
  });

  it('rejects the goal bank between slots and above a filled slot', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    engine.player = { x: 2.5, row: 1 };
    expect(hop(engine, 'up')).toBe(false);
    expect(engine.homes.every((filled) => !filled)).toBe(true);

    engine.player = { x: HOME_COLS[2] + 0.5, row: 1 };
    expect(hop(engine, 'up')).toBe(true);
    clearCooldown(engine);
    engine.player = { x: HOME_COLS[2] + 0.5, row: 1 };
    expect(hop(engine, 'up')).toBe(false);
    expect(engine.score).toBe(HOME_POINTS);
  });

  it('completes the level when all five homes are filled and scales up', () => {
    const engine = makeEngine();
    engine.start();
    const levelOneSpeeds = engine.lanes.map((lane) => lane.speed);
    const levelOneLog = laneByRow(engine, 3).lengths[0];
    freezeLanes(engine);

    for (const column of HOME_COLS) {
      engine.player = { x: column + 0.5, row: 1 };
      expect(hop(engine, 'up')).toBe(true);
    }

    expect(engine.level).toBe(2);
    expect(engine.homes).toEqual([false, false, false, false, false]);
    expect(engine.lives).toBe(START_LIVES);
    expect(engine.timeLeft).toBe(timeLimitForLevel(2));
    expect(engine.score).toBe(
      HOME_COLS.length * HOME_POINTS + LEVEL_CLEAR_BASE + BASE_TIME_LIMIT * LEVEL_TIME_BONUS,
    );
    const events = engine.drainEvents();
    const complete = events.find((event) => event.type === 'level-complete');
    expect(complete).toEqual({
      type: 'level-complete',
      level: 1,
      bonus: LEVEL_CLEAR_BASE + BASE_TIME_LIMIT * LEVEL_TIME_BONUS,
      timeLeft: BASE_TIME_LIMIT,
    });
    expect(
      engine.lanes.map((lane) => lane.speed).every((speed, index) => speed > levelOneSpeeds[index]),
    ).toBe(true);
    expect(laneByRow(engine, 3).lengths[0]).toBeLessThan(levelOneLog);
  });

  it('times out a life and ends the run when the last life is lost', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    engine.timeLeft = 0.04;
    engine.update(0.05);
    expect(engine.lives).toBe(2);
    expect(eventTypes(engine)).toContain('timeout');
    expect(engine.timeLeft).toBe(BASE_TIME_LIMIT);

    engine.lives = 1;
    engine.timeLeft = 0.01;
    engine.update(0.02);
    expect(engine.status).toBe('finished');
    const events = engine.drainEvents();
    expect(events.map((event) => event.type)).toEqual(['timeout', 'game-over']);
    expect(events[1]).toEqual({
      type: 'game-over',
      score: engine.score,
      level: engine.level,
    });
    expect(engine.timeLeft).toBe(0);
  });

  it('never runs the simulation while idle, paused or finished', () => {
    const idleEngine = makeEngine();
    freezeLanes(idleEngine);
    const idleLane = laneByRow(idleEngine, 9);
    idleLane.speed = 2;
    idleEngine.update(0.1);
    expect(idleLane.offset).toBe(0);

    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    const lane = laneByRow(engine, 9);
    lane.speed = 2;
    engine.pause();
    engine.update(0.1);
    expect(lane.offset).toBe(0);
    expect(engine.timeLeft).toBe(BASE_TIME_LIMIT);

    engine.resume();
    engine.update(0.1);
    expect(lane.offset).toBeCloseTo(0.2, 5);
  });

  it('clamps oversized update steps', () => {
    const engine = makeEngine();
    engine.start();
    freezeLanes(engine);
    const lane = laneByRow(engine, 9);
    lane.speed = 1;
    engine.update(5);
    expect(lane.offset).toBeCloseTo(0.1, 5);
    expect(engine.timeLeft).toBeCloseTo(BASE_TIME_LIMIT - 0.1, 5);
  });

  it('keeps 40, 38 … 20 second life limits and caps the speed multiplier', () => {
    expect(timeLimitForLevel(1)).toBe(40);
    expect(timeLimitForLevel(2)).toBe(38);
    expect(timeLimitForLevel(9)).toBe(24);
    expect(timeLimitForLevel(99)).toBe(MIN_TIME_LIMIT);
    expect(speedMultiplierForLevel(1)).toBe(1);
    expect(speedMultiplierForLevel(2)).toBeCloseTo(1.13, 5);
    expect(speedMultiplierForLevel(99)).toBe(MAX_SPEED_MULTIPLIER);
  });

  it('builds deterministic lanes for the same seed and denser roads later', () => {
    const first = buildLanes(1, mulberry32(11));
    const second = buildLanes(1, mulberry32(11));
    expect(first.map((lane) => lane.offset)).toEqual(second.map((lane) => lane.offset));

    const levelFour = buildLanes(4, mulberry32(11));
    const countRoad = (lanes: Lane[]): number =>
      lanes
        .filter((lane) => lane.kind === 'road')
        .reduce((sum, lane) => sum + lane.lengths.length, 0);
    expect(countRoad(levelFour)).toBeGreaterThan(countRoad(first));
    expect(levelFour.every((lane) => lane.period > 0)).toBe(true);
  });

  it('keeps entities wrapping inside the lane track', () => {
    const lane = buildLanes(1, mulberry32(3))[0];
    lane.offset = lane.loop * 4.5;
    for (const entity of entitiesForLane(lane)) {
      expect(entity.x).toBeGreaterThanOrEqual(-LANE_MARGIN);
      expect(entity.x).toBeLessThan(COLS + LANE_MARGIN);
      expect(entity.length).toBeGreaterThan(0);
    }
  });

  it('maps x positions to home slots', () => {
    expect(homeSlotAt(0.5)).toBe(0);
    expect(homeSlotAt(3.5)).toBe(1);
    expect(homeSlotAt(12.5)).toBe(4);
    expect(homeSlotAt(1.4)).toBe(-1);
    expect(homeSlotAt(2.5)).toBe(-1);
  });
});
