import { describe, expect, it } from 'vitest';
import {
  AIM_LIMIT,
  ArcheryEngine,
  FEEDBACK_MS,
  GOOD_RUN_SCORE,
  LAUNCH_HEIGHT,
  MAX_SPEED,
  MIN_SPEED,
  TARGET_CENTER_HEIGHT,
  TARGET_DISTANCE,
  WIND_MAX,
  WIND_MIN,
  classifyTargetHit,
  jitterFor,
  powerForDraw,
  predictTrajectory,
  rateRun,
  rollWind,
  simulateFlight,
  solveLaunch,
  speedForPower,
  spreadFor,
  stabilityForDraw,
  type ArcheryEvent,
  type ArrowHit,
} from './engine';

/** Advances a game in realistic frame-sized steps. */
function advance(engine: ArcheryEngine, ms: number, step = 50): void {
  let remaining = ms;
  while (remaining > 0) {
    const delta = Math.min(step, remaining);
    engine.update(delta);
    remaining -= delta;
  }
}

/** Runs one arrow at the given aim/power and advances through the feedback pause. */
function shoot(engine: ArcheryEngine, aimX = 0, aimY = 0, holdMs = 900): ArrowHit | null {
  engine.setAim(aimX, aimY);
  expect(engine.beginDraw()).toBe(true);
  advance(engine, holdMs);
  engine.release();
  let guard = 0;
  while (engine.flight && guard < 200) {
    engine.update(50);
    guard += 1;
  }
  advance(engine, FEEDBACK_MS + 50);
  const events = engine.drainEvents();
  for (const event of events) {
    if (event.type === 'land') return event.hit;
  }
  return null;
}

function collect(engine: ArcheryEngine): ArcheryEvent[] {
  return engine.drainEvents();
}

describe('draw and power curve', () => {
  it('maps draw time onto power and speed', () => {
    expect(powerForDraw(0)).toBe(0);
    expect(powerForDraw(450)).toBeCloseTo(0.5, 10);
    expect(powerForDraw(900)).toBe(1);
    expect(powerForDraw(4000)).toBe(1);
    expect(powerForDraw(Number.NaN)).toBe(0);

    expect(speedForPower(0)).toBe(MIN_SPEED);
    expect(speedForPower(0.5)).toBeCloseTo((MIN_SPEED + MAX_SPEED) / 2, 10);
    expect(speedForPower(1)).toBe(MAX_SPEED);
    expect(speedForPower(-2)).toBe(MIN_SPEED);
    expect(speedForPower(9)).toBe(MAX_SPEED);
    expect(speedForPower(Number.NaN)).toBe(MIN_SPEED);
  });

  it('steadies early and tires after holding too long', () => {
    expect(stabilityForDraw(0)).toBe(1);
    expect(stabilityForDraw(1500)).toBe(1);
    expect(stabilityForDraw(2200)).toBeLessThan(0.7);
    expect(stabilityForDraw(4000)).toBeCloseTo(0.28, 5);
    expect(stabilityForDraw(Number.NaN)).toBe(1);
  });

  it('widens the release spread when under-drawn or held too long', () => {
    const crisp = spreadFor(1, 900);
    expect(crisp).toBeCloseTo(0.012, 10);
    expect(spreadFor(0, 900)).toBeGreaterThan(crisp + 0.1);
    expect(spreadFor(1, 3000)).toBeGreaterThan(crisp + 0.13);
    expect(spreadFor(0, 5000)).toBeGreaterThan(spreadFor(1, 3000));
  });

  it('keeps jitter inside the requested spread', () => {
    expect(jitterFor(() => 0.5, 0)).toEqual({ x: 0, y: 0 });
    const point = jitterFor(() => 0.5, 0.2);
    expect(Math.hypot(point.x, point.y)).toBeLessThanOrEqual(0.2 + 1e-9);
    const withoutSpread = jitterFor(() => 0.5, Number.NaN);
    expect(withoutSpread).toEqual({ x: 0, y: 0 });
  });
});

describe('wind', () => {
  it('rolls a magnitude inside the configured band', () => {
    const negative = rollWind(() => 0);
    expect(negative).toBe(-WIND_MIN);
    const positive = rollWind(() => 0.999);
    expect(positive).toBeGreaterThan(0);
    expect(positive).toBeLessThanOrEqual(WIND_MAX);
    expect(rollWind(() => 0.5)).toBeCloseTo((WIND_MIN + WIND_MAX) / 2, 10);
  });
});

describe('target scoring', () => {
  it('scores the bullseye and each ring', () => {
    expect(classifyTargetHit(0, 0)).toMatchObject({ ring: 10, score: 10, label: '靶心' });
    expect(classifyTargetHit(0.05, 0).ring).toBe(10);
    expect(classifyTargetHit(0.1, 0).ring).toBe(9);
    expect(classifyTargetHit(0.2, 0).ring).toBe(8);
    expect(classifyTargetHit(0.5, 0).ring).toBe(5);
    expect(classifyTargetHit(0.9, 0).ring).toBe(1);
    expect(classifyTargetHit(0.7, 0.7).ring).toBe(1);
  });

  it('treats the face boundary and everything outside it as a miss', () => {
    expect(classifyTargetHit(1, 0)).toMatchObject({ ring: 0, score: 0, label: '脱靶' });
    expect(classifyTargetHit(0, -1.01)).toMatchObject({ ring: 0, score: 0 });
    expect(classifyTargetHit(0.8, 0.8).score).toBe(0);
    expect(classifyTargetHit(0, 0, 0, true).ground).toBe(true);
  });

  it('is symmetric around the bullseye', () => {
    expect(classifyTargetHit(-0.3, 0).score).toBe(classifyTargetHit(0.3, 0).score);
    expect(classifyTargetHit(0, -0.6).ring).toBe(classifyTargetHit(0, 0.6).ring);
  });

  it('sanitises non-finite coordinates to the bullseye', () => {
    expect(classifyTargetHit(Number.NaN, Number.POSITIVE_INFINITY).ring).toBe(10);
  });
});

describe('launch solver', () => {
  it('sends a no-wind arrow to the reticle', () => {
    for (const power of [0.2, 0.5, 0.8, 1]) {
      for (const [aimX, aimY] of [
        [0, 0],
        [0.5, -0.5],
        [-0.6, 0.3],
      ] as const) {
        const launch = solveLaunch(aimX, aimY, power);
        const { hit } = simulateFlight(launch, 0);
        expect(hit.faceX).toBeCloseTo(aimX, 1);
        expect(hit.faceY).toBeCloseTo(aimY, 1);
        expect(Math.abs(hit.faceX - aimX)).toBeLessThan(0.04);
        expect(Math.abs(hit.faceY - aimY)).toBeLessThan(0.04);
      }
    }
  });

  it('keeps the launch inside a sane speed and elevation envelope', () => {
    const launch = solveLaunch(0, 0, 0.75);
    const speed = Math.hypot(launch.x, launch.y, launch.z);
    expect(speed).toBeCloseTo(speedForPower(0.75), 6);
    expect(launch.y).toBeGreaterThan(0);
    expect(launch.x).toBeGreaterThan(0);
    expect(launch.z).toBeCloseTo(0, 6);
  });

  it('clamps the aim point to the reticle limit', () => {
    const launch = solveLaunch(99, -99, 1);
    const { hit } = simulateFlight(launch, 0);
    expect(hit.faceX).toBeLessThanOrEqual(AIM_LIMIT);
    expect(hit.faceY).toBeGreaterThanOrEqual(-AIM_LIMIT - 0.01);
  });
});

describe('ballistic flight', () => {
  it('bends a parabola and reaches the target plane', () => {
    const points = predictTrajectory(0, 0, 0.6);
    expect(points.length).toBeGreaterThan(20);
    expect(points[0]).toEqual({ x: 0, y: LAUNCH_HEIGHT, z: 0 });
    const last = points[points.length - 1]!;
    expect(last.x).toBeCloseTo(TARGET_DISTANCE, 5);
    let monotonic = true;
    for (let i = 1; i < points.length; i += 1) {
      if (points[i]!.x < points[i - 1]!.x) monotonic = false;
    }
    expect(monotonic).toBe(true);
    const peak = Math.max(...points.map((point) => point.y));
    expect(peak).toBeGreaterThan(TARGET_CENTER_HEIGHT);
  });

  it('pushes the landing point with the wind, not with gravity alone', () => {
    const launch = solveLaunch(0, 0, 0.8);
    const calm = simulateFlight(launch, 0).hit;
    const right = simulateFlight(launch, 1.5).hit;
    const left = simulateFlight(launch, -1.5).hit;
    expect(Math.abs(calm.faceX)).toBeLessThan(0.05);
    expect(right.faceX).toBeGreaterThan(0.4);
    expect(left.faceX).toBeLessThan(-0.4);
    expect(Math.abs(right.faceY - calm.faceY)).toBeLessThan(0.05);
  });

  it('reports a ground hit when the arrow cannot reach the plane', () => {
    const { hit } = simulateFlight({ x: 8, y: -20, z: 0 }, 0);
    expect(hit.ground).toBe(true);
    expect(hit.score).toBe(0);
  });
});

describe('rating', () => {
  it('maps totals onto stars', () => {
    expect(rateRun(0).stars).toBe(1);
    expect(rateRun(39).stars).toBe(1);
    expect(rateRun(40).stars).toBe(2);
    expect(rateRun(GOOD_RUN_SCORE).stars).toBe(3);
    expect(rateRun(75).stars).toBe(4);
    expect(rateRun(90)).toEqual({ label: '神箭手', stars: 5 });
  });
});

describe('ArcheryEngine round flow', () => {
  it('starts with a fresh wind and the full quiver', () => {
    const engine = new ArcheryEngine({ arrows: 10, random: () => 0.5 });
    engine.start();
    expect(engine.status).toBe('aiming');
    expect(engine.arrowsRemaining).toBe(10);
    expect(engine.wind).not.toBe(0);
    expect(collect(engine)).toEqual([{ type: 'ready', arrowNumber: 1, wind: engine.wind }]);
  });

  it('only draws while aiming and only releases after drawing', () => {
    const engine = new ArcheryEngine({ random: () => 0.5 });
    engine.start();
    expect(engine.release()).toBeNull();
    expect(engine.beginDraw()).toBe(true);
    expect(engine.beginDraw()).toBe(false);
    advance(engine, 900);
    expect(engine.power).toBe(1);
    const shot = engine.release();
    expect(shot).not.toBeNull();
    expect(engine.status).toBe('shooting');
    expect(engine.flight).not.toBeNull();
    expect(engine.beginDraw()).toBe(false);
  });

  it('scores a landed arrow and pauses before the next one', () => {
    const engine = new ArcheryEngine({ arrows: 2, random: () => 0.5 });
    engine.start();
    collect(engine);
    engine.setAim(0, 0);
    engine.beginDraw();
    advance(engine, 900);
    engine.release();
    let guard = 0;
    while (engine.flight && guard < 200) {
      engine.update(50);
      guard += 1;
    }
    const events = collect(engine);
    const land = events.find((event) => event.type === 'land');
    expect(land).toBeDefined();
    if (land?.type === 'land') {
      expect(engine.landedHits).toHaveLength(1);
      expect(engine.totalScore).toBe(land.hit.score);
      expect(land.totalScore).toBe(land.hit.score);
      expect(land.arrowNumber).toBe(1);
      expect(land.last).toBe(false);
    }
    expect(engine.status).toBe('shooting');
    advance(engine, FEEDBACK_MS + 50);
    const ready = collect(engine).find((event) => event.type === 'ready');
    expect(ready).toBeDefined();
    expect(engine.status).toBe('aiming');
    expect(engine.arrowNumber).toBe(2);
    expect(engine.arrowsRemaining).toBe(1);
  });

  it('plays all arrows and finishes with a summary', () => {
    const engine = new ArcheryEngine({ arrows: 3, random: () => 0.5 });
    engine.start();
    collect(engine);
    let expected = 0;
    const hits: ArrowHit[] = [];
    for (let i = 0; i < 3; i += 1) {
      const hit = shoot(engine, 0, 0, 900);
      expect(hit).not.toBeNull();
      if (hit) {
        hits.push(hit);
        expected += hit.score;
      }
    }
    expect(engine.status).toBe('finished');
    const summary = engine.getSummary();
    expect(summary.thrown).toBe(3);
    expect(summary.totalScore).toBe(expected);
    expect(summary.hits).toBe(hits.filter((hit) => hit.score > 0).length);
    expect(summary.bestArrow).toBe(Math.max(...hits.map((hit) => hit.score)));
    expect(summary.accuracy).toBeCloseTo(summary.hits / 3, 10);
    expect(Math.max(...hits.map((hit) => hit.score))).toBeGreaterThan(0);
  });

  it('clamps the reticle to the aim limit', () => {
    const engine = new ArcheryEngine({ random: () => 0.5 });
    engine.start();
    engine.setAim(5, 5);
    expect(engine.aim).toEqual({ x: AIM_LIMIT, y: AIM_LIMIT });
    engine.setAim(-9, 9);
    expect(engine.aim).toEqual({ x: -AIM_LIMIT, y: AIM_LIMIT });
    engine.setAim(Number.NaN, Number.NaN);
    expect(engine.aim).toEqual({ x: -AIM_LIMIT, y: AIM_LIMIT });
    engine.moveAim(1, 0, 1000);
    expect(engine.aim.x).toBeCloseTo(-AIM_LIMIT + 0.055, 6);
  });

  it('freezes flight while paused and resumes it', () => {
    const engine = new ArcheryEngine({ random: () => 0.5 });
    engine.start();
    engine.setAim(0, 0);
    engine.beginDraw();
    advance(engine, 900);
    engine.release();
    advance(engine, 150);
    const upTo = engine.flight?.timeMs ?? 0;
    expect(upTo).toBeGreaterThan(0);
    engine.pause();
    expect(engine.status).toBe('paused');
    advance(engine, 800);
    expect(engine.flight?.timeMs).toBe(upTo);
    engine.resume();
    expect(engine.status).toBe('shooting');
    let guard = 0;
    while (engine.flight && guard < 200) {
      engine.update(50);
      guard += 1;
    }
    expect(engine.flight).toBeNull();
    expect(engine.landedHits).toHaveLength(1);
  });

  it('cancels a draw when paused', () => {
    const engine = new ArcheryEngine({ random: () => 0.5 });
    engine.start();
    engine.beginDraw();
    advance(engine, 300);
    expect(engine.power).toBeGreaterThan(0);
    engine.pause();
    expect(engine.drawing).toBe(false);
    expect(engine.power).toBe(0);
    engine.resume();
    expect(engine.status).toBe('aiming');
    expect(engine.release()).toBeNull();
  });

  it('can be reset back to the idle screen', () => {
    const engine = new ArcheryEngine({ random: () => 0.5 });
    engine.start();
    engine.setAim(0.4, 0.4);
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.landedHits).toHaveLength(0);
    expect(engine.totalScore).toBe(0);
    expect(engine.aim).toEqual({ x: 0, y: 0 });
    expect(engine.drainEvents()).toEqual([]);
  });
});
