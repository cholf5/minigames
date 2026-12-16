import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  FIELD_HEIGHT,
  GRAZE_MARGIN,
  GRAZE_POINTS,
  INITIAL_SPAWN_DELAY,
  LANES_MAX,
  LANES_START,
  LaneRacerEngine,
  MAX_FRAME_DT,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  PLAYER_Y,
  ROAD_LEFT,
  ROAD_WIDTH,
  SPEED_MAX,
  SPEED_START,
  TRAFFIC_METRICS,
  type LaneRacerEvent,
  type Traffic,
  boxesNear,
  boxesOverlap,
  generateTraffic,
  laneCenter,
  laneWidth,
  lanesForDistance,
  nearestLane,
  pickTrafficKind,
  playerBox,
  remapLane,
  speedForDistance,
  speedKmh,
  stageForDistance,
  trafficSpeedFactor,
  trafficWeights,
} from './engine';

const STEP = 1 / 60;

function advance(engine: LaneRacerEngine, seconds: number): LaneRacerEvent[] {
  const events: LaneRacerEvent[] = [];
  const frames = Math.round(seconds / STEP);
  for (let index = 0; index < frames; index += 1) {
    events.push(...engine.update(STEP));
  }
  return events;
}

function makeTraffic(overrides: Partial<Traffic> = {}): Traffic {
  return {
    id: 900,
    kind: 'sedan',
    lane: 1,
    targetLane: 1,
    x: laneCenter(3, 1),
    y: 200,
    speed: 0,
    width: TRAFFIC_METRICS.sedan.width,
    length: TRAFFIC_METRICS.sedan.length,
    lateralSpeed: 90,
    grazed: false,
    age: 0,
    ...overrides,
  };
}

describe('lane geometry', () => {
  it('lays out lane centres evenly across the road', () => {
    expect(laneWidth(3)).toBeCloseTo(ROAD_WIDTH / 3, 8);
    expect(laneCenter(3, 0)).toBeCloseTo(ROAD_LEFT + ROAD_WIDTH / 6, 8);
    expect(laneCenter(3, 2)).toBeCloseTo(ROAD_LEFT + (ROAD_WIDTH / 6) * 5, 8);
    expect(laneCenter(5, 2)).toBeCloseTo(ROAD_LEFT + ROAD_WIDTH / 2, 8);
    expect(laneCenter(3, -4)).toBeCloseTo(laneCenter(3, 0), 8);
    expect(laneCenter(3, 99)).toBeCloseTo(laneCenter(3, 2), 8);
  });

  it('maps an X position back to the nearest lane', () => {
    for (let lanes = 3; lanes <= LANES_MAX; lanes += 1) {
      for (let lane = 0; lane < lanes; lane += 1) {
        expect(nearestLane(lanes, laneCenter(lanes, lane))).toBe(lane);
      }
    }
    expect(nearestLane(3, -900)).toBe(0);
    expect(nearestLane(3, 9000)).toBe(2);
  });

  it('rebalances lanes when the highway widens or narrows', () => {
    expect(remapLane(0, 3, 4)).toBe(0);
    expect(remapLane(2, 3, 4)).toBe(3);
    expect(remapLane(1, 3, 4)).toBe(2);
    expect(remapLane(0, 5, 3)).toBe(0);
    expect(remapLane(4, 5, 3)).toBe(2);
    expect(remapLane(4, 1, 1)).toBe(0);
  });

  it('widens from 3 to 5 lanes with distance', () => {
    expect(lanesForDistance(0)).toBe(3);
    expect(lanesForDistance(-50)).toBe(3);
    expect(lanesForDistance(449)).toBe(3);
    expect(lanesForDistance(450)).toBe(4);
    expect(lanesForDistance(1399)).toBe(4);
    expect(lanesForDistance(1400)).toBe(5);
    expect(lanesForDistance(Number.NaN)).toBe(3);
  });

  it('raises the difficulty stage with distance', () => {
    expect(stageForDistance(0)).toBe(1);
    expect(stageForDistance(349)).toBe(1);
    expect(stageForDistance(350)).toBe(2);
    expect(stageForDistance(850)).toBe(3);
    expect(stageForDistance(1500)).toBe(4);
    expect(stageForDistance(99999)).toBe(6);
  });
});

describe('speed', () => {
  it('grows linearly and caps at the maximum', () => {
    expect(speedForDistance(0)).toBe(SPEED_START);
    expect(speedForDistance(-10)).toBe(SPEED_START);
    expect(speedForDistance(Number.NaN)).toBe(SPEED_START);
    expect(speedForDistance(1000)).toBeGreaterThan(SPEED_START);
    expect(speedForDistance(1_000_000)).toBe(SPEED_MAX);
  });

  it('converts logical speed to the HUD km/h figure', () => {
    expect(speedKmh(0)).toBe(0);
    expect(speedKmh(500)).toBe(90);
    expect(speedKmh(1000)).toBe(180);
    expect(speedKmh(Number.NaN)).toBe(0);
  });
});

describe('traffic generation', () => {
  it('spawns a car in a free lane, slower than the player', () => {
    const draft = generateTraffic({
      stage: 1,
      lanes: 3,
      speed: 600,
      occupiedLanes: [],
      rng: mulberry32(7),
    });
    expect(draft).not.toBeNull();
    if (!draft) return;
    expect(draft.kind).toBe('sedan');
    expect(draft.lane).toBeGreaterThanOrEqual(0);
    expect(draft.lane).toBeLessThan(3);
    expect(draft.targetLane).toBe(draft.lane);
    expect(draft.x).toBeCloseTo(laneCenter(3, draft.lane), 8);
    expect(draft.y).toBeLessThan(0);
    expect(draft.speed).toBeLessThan(600);
    expect(draft.speed).toBeGreaterThan(0);
    expect(draft.width).toBe(TRAFFIC_METRICS.sedan.width);
    expect(draft.length).toBe(TRAFFIC_METRICS.sedan.length);
  });

  it('never spawns into an occupied lane', () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const draft = generateTraffic({
        stage: 4,
        lanes: 4,
        speed: 900,
        occupiedLanes: [0, 2],
        rng: mulberry32(attempt + 1),
      });
      expect(draft).not.toBeNull();
      if (!draft) continue;
      expect([1, 3]).toContain(draft.lane);
    }
    expect(
      generateTraffic({
        stage: 3,
        lanes: 3,
        speed: 700,
        occupiedLanes: [0, 1, 2],
        rng: mulberry32(3),
      }),
    ).toBeNull();
  });

  it('unlocks faster cars, vans and wide trucks over the stages', () => {
    expect(trafficWeights(1)).toEqual({ sedan: 100, coupe: 0, van: 0, truck: 0 });
    for (let stage = 1; stage <= 6; stage += 1) {
      const weights = trafficWeights(stage);
      const total = weights.sedan + weights.coupe + weights.van + weights.truck;
      expect(total).toBe(100);
    }
    expect(pickTrafficKind(1, () => 0.99)).toBe('sedan');
    expect(pickTrafficKind(6, () => 0.99)).toBe('truck');
    expect(trafficSpeedFactor('truck')).toBeLessThan(trafficSpeedFactor('sedan'));
    expect(trafficSpeedFactor('sedan')).toBeLessThan(trafficSpeedFactor('coupe'));
    expect(TRAFFIC_METRICS.truck.width).toBeGreaterThan(TRAFFIC_METRICS.sedan.width);
    expect(TRAFFIC_METRICS.truck.length).toBeGreaterThan(TRAFFIC_METRICS.van.length);
  });

  it('weaves some cars toward a neighbouring lane from stage 2', () => {
    let weaving = 0;
    for (let seed = 1; seed <= 80; seed += 1) {
      const draft = generateTraffic({
        stage: 3,
        lanes: 4,
        speed: 800,
        occupiedLanes: [],
        rng: mulberry32(seed),
      });
      if (draft && draft.targetLane !== draft.lane) weaving += 1;
    }
    expect(weaving).toBeGreaterThan(0);
  });
});

describe('run lifecycle', () => {
  it('starts in the middle lane and clamps lane changes at the edges', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(1) });
    expect(engine.status).toBe('idle');
    expect(engine.changeLane(1)).toBe(false);
    expect(engine.start()).toBe(true);
    expect(engine.player.lane).toBe(1);
    expect(engine.changeLane(1)).toBe(true);
    expect(engine.player.lane).toBe(2);
    expect(engine.changeLane(1)).toBe(false);
    expect(engine.changeLane(0)).toBe(false);
    expect(engine.changeLane(-1)).toBe(true);
    expect(engine.player.lane).toBe(1);
    expect(engine.start()).toBe(false);
  });

  it('slides the car smoothly onto the target lane centre', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(1) });
    engine.start();
    engine.changeLane(1);
    const startX = engine.player.x;
    advance(engine, 0.05);
    expect(engine.player.x).toBeGreaterThan(startX);
    advance(engine, 0.25);
    expect(engine.player.x).toBeCloseTo(laneCenter(3, 2), 5);
    expect(engine.player.y).toBe(PLAYER_Y);
  });

  it('advances distance, speed and score while playing', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(2) });
    engine.start();
    advance(engine, 1);
    expect(engine.state.distance).toBeGreaterThan(0);
    expect(engine.state.time).toBeCloseTo(1, 1);
    expect(engine.state.speed).toBeGreaterThan(SPEED_START);
    expect(engine.distanceMeters).toBe(Math.floor(engine.state.distance * 0.05));
    expect(engine.score).toBe(engine.distanceMeters);
  });

  it('spawns traffic after the initial delay', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(4) });
    engine.start();
    advance(engine, 0.5);
    expect(engine.state.traffic).toHaveLength(0);
    advance(engine, INITIAL_SPAWN_DELAY + 0.4);
    expect(engine.state.traffic.length).toBeGreaterThan(0);
    for (const traffic of engine.state.traffic) {
      expect(traffic.x).toBeGreaterThan(ROAD_LEFT);
      expect(traffic.x).toBeLessThan(ROAD_LEFT + ROAD_WIDTH);
      expect(traffic.speed).toBeLessThan(engine.state.speed);
    }
  });

  it('freezes while paused and resumes cleanly', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(5) });
    engine.start();
    advance(engine, 0.4);
    const distance = engine.state.distance;
    expect(engine.pause()).toBe(true);
    expect(engine.pause()).toBe(false);
    expect(engine.update(STEP)).toEqual([]);
    expect(engine.state.distance).toBe(distance);
    expect(engine.changeLane(1)).toBe(false);
    expect(engine.resume()).toBe(true);
    advance(engine, 0.2);
    expect(engine.state.distance).toBeGreaterThan(distance);
  });

  it('restarts with a clean board after a run', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(6) });
    engine.start();
    advance(engine, 2);
    expect(engine.state.traffic.length).toBeGreaterThan(0);
    engine.restart();
    expect(engine.state.status).toBe('playing');
    expect(engine.state.distance).toBe(0);
    expect(engine.state.grazes).toBe(0);
    expect(engine.state.traffic).toHaveLength(0);
    expect(engine.player.lane).toBe(1);
  });
});

describe('collisions and grazes', () => {
  it('detects overlapping boxes', () => {
    expect(boxesOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
    expect(boxesOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 11, y: 0, w: 10, h: 10 })).toBe(false);
    expect(boxesNear({ x: 0, y: 0, w: 10, h: 10 }, { x: 22, y: 0, w: 10, h: 10 }, 13)).toBe(true);
    expect(boxesNear({ x: 0, y: 0, w: 10, h: 10 }, { x: 22, y: 0, w: 10, h: 10 }, 11)).toBe(false);
  });

  it('ends the run on a hit and reports a summary', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    advance(engine, 0.5);
    engine.state.traffic = [
      makeTraffic({
        lane: 1,
        targetLane: 1,
        x: engine.player.x,
        y: PLAYER_Y,
        speed: engine.state.speed,
      }),
    ];
    const events = engine.update(STEP);
    expect(engine.status).toBe('finished');
    const hit = events.find((event) => event.type === 'hit');
    const over = events.find((event) => event.type === 'game-over');
    expect(hit).toBeDefined();
    expect(over).toBeDefined();
    if (over && over.type === 'game-over') {
      expect(over.summary.score).toBe(engine.score);
      expect(over.summary.distance).toBe(engine.distanceMeters);
    }
    expect(engine.update(STEP)).toEqual([]);
  });

  it('catches collisions inside one large frame (no tunnelling)', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    const playerTop = playerBox(engine.state).y;
    engine.state.traffic = [
      makeTraffic({
        x: engine.player.x,
        y: playerTop - TRAFFIC_METRICS.sedan.length / 2 - 4,
        speed: 0,
      }),
    ];
    const events = engine.update(MAX_FRAME_DT);
    expect(events.some((event) => event.type === 'hit')).toBe(true);
    expect(engine.status).toBe('finished');
    expect(playerBox(engine.state).y + PLAYER_HEIGHT).toBeGreaterThan(0);
    expect(playerBox(engine.state).w).toBe(PLAYER_WIDTH - 6);
  });

  it('scores a graze once per car and adds the bonus', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.player.lane = 0;
    engine.state.player.x = laneCenter(3, 0) + 56;
    const traffic = makeTraffic({
      lane: 1,
      targetLane: 1,
      x: engine.state.player.x + 55,
      y: PLAYER_Y,
      speed: engine.state.speed,
      lateralSpeed: 0,
    });
    engine.state.traffic = [traffic];
    const first = engine.update(0.001);
    expect(first.some((event) => event.type === 'graze')).toBe(true);
    const before = engine.state.grazes;
    engine.update(0.001);
    expect(engine.state.grazes).toBe(before);
    expect(engine.state.grazes).toBe(1);
    expect(engine.score).toBe(engine.distanceMeters + GRAZE_POINTS);
    expect(GRAZE_MARGIN).toBeGreaterThan(0);
  });

  it('does not graze or hit a car far ahead', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.traffic = [makeTraffic({ x: engine.player.x, y: PLAYER_Y - 500 })];
    const events = engine.update(STEP);
    expect(events.some((event) => event.type === 'graze' || event.type === 'hit')).toBe(false);
  });
});

describe('difficulty progression', () => {
  it('widens the highway and emits a stage event with distance', () => {
    const engine = new LaneRacerEngine({ rng: mulberry32(8) });
    engine.start();
    engine.state.distance = 450 / 0.05;
    const events = engine.update(0.001);
    expect(engine.state.lanes).toBe(4);
    expect(engine.state.player.lane).toBeGreaterThanOrEqual(0);
    expect(engine.state.player.lane).toBeLessThan(4);
    const stage = events.find((event) => event.type === 'stage-up');
    expect(stage).toBeDefined();
    if (stage && stage.type === 'stage-up') {
      expect(stage.lanes).toBe(4);
    }
  });

  it('keeps traffic lanes in range when the road widens', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.traffic = [
      makeTraffic({ lane: 0, targetLane: 0, x: laneCenter(3, 0) }),
      makeTraffic({ id: 901, lane: 2, targetLane: 2, x: laneCenter(3, 2) }),
    ];
    engine.state.distance = 1400 / 0.05;
    engine.update(0.001);
    expect(engine.state.lanes).toBe(5);
    for (const traffic of engine.state.traffic) {
      expect(traffic.lane).toBeGreaterThanOrEqual(0);
      expect(traffic.lane).toBeLessThan(5);
      expect(traffic.targetLane).toBeGreaterThanOrEqual(0);
      expect(traffic.targetLane).toBeLessThan(5);
    }
  });

  it('builds a summary with distance, speed and lane count', () => {
    const engine = new LaneRacerEngine({ rng: () => 0.5 });
    engine.start();
    advance(engine, 1.5);
    const summary = engine.summary();
    expect(summary.distance).toBeGreaterThan(0);
    expect(summary.lanes).toBe(LANES_START);
    expect(summary.topSpeedKmh).toBeGreaterThan(0);
    expect(summary.time).toBeGreaterThan(1);
    expect(summary.grazes).toBe(0);
    expect(summary.score).toBe(summary.distance);
  });

  it('keeps the player inside the road for every lane count', () => {
    for (let lanes = LANES_START; lanes <= LANES_MAX; lanes += 1) {
      expect(laneCenter(lanes, 0)).toBeGreaterThan(ROAD_LEFT);
      expect(laneCenter(lanes, lanes - 1)).toBeLessThan(ROAD_LEFT + ROAD_WIDTH);
    }
    expect(FIELD_HEIGHT).toBeGreaterThan(PLAYER_Y);
  });
});
