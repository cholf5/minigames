import { describe, expect, it } from 'vitest';
import {
  BaseballEngine,
  FENCE_DISTANCE,
  LATE_GRACE_MS,
  MAX_UPDATE_MS,
  OUTS_PER_ROUND,
  PITCH_DISTANCE,
  PITCH_PROFILES,
  PITCHES_PER_ROUND,
  STRIKE_ZONE,
  TIMING_WINDOWS,
  classifyLanding,
  classifyTiming,
  computeContact,
  createPitch,
  hitVelocity,
  pitchPosition,
  playFromLanding,
  rateRun,
  rollWind,
  simulateBattedBall,
  stepBattedFlight,
  createBattedFlight,
  zoneQuality,
  type AimDirection,
  type Contact,
  type PitchSpec,
} from './engine';

/** Small deterministic PRNG (mulberry32) so every run is reproducible. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePitch(overrides: Partial<PitchSpec> = {}): PitchSpec {
  return {
    kind: 'fastball',
    name: '直球',
    release: { x: PITCH_DISTANCE, y: 1.85, z: 0.2 },
    plate: { x: 0, y: 0.78, z: 0 },
    breakVec: { x: 0, y: -0.02, z: 0 },
    flightMs: 900,
    speed: 20.4,
    speedKmh: 145,
    inZone: true,
    ...overrides,
  };
}

function advancePitch(engine: BaseballEngine, targetMs: number): void {
  let guard = 0;
  while (engine.pitchElapsedMs < targetMs && guard < 4000) {
    const step = Math.min(5, targetMs - engine.pitchElapsedMs);
    engine.update(step);
    guard += 1;
  }
}

/** Swings with the given error relative to the plate crossing (-= early). */
function swingWithError(engine: BaseballEngine, errorMs: number): void {
  const flightMs = engine.pitch?.flightMs ?? 0;
  advancePitch(engine, Math.max(0, flightMs + errorMs));
  engine.swing();
}

function settle(engine: BaseballEngine): void {
  let guard = 0;
  while (engine.status !== 'pitching' && engine.status !== 'finished' && guard < 3000) {
    engine.update(MAX_UPDATE_MS);
    guard += 1;
  }
}

/** Finds a deterministic seed whose first pitch is in (or out of) the strike zone. */
function engineWithFirstPitch(inZone: boolean): BaseballEngine {
  for (let seed = 1; seed < 500; seed += 1) {
    const engine = new BaseballEngine({ random: seeded(seed) });
    engine.start();
    if (engine.pitch?.inZone === inZone) return engine;
  }
  throw new Error('no matching pitch found');
}

describe('baseball timing', () => {
  it('classifies the swing window on both sides of the plate crossing', () => {
    expect(classifyTiming(0)).toBe('perfect');
    expect(classifyTiming(-TIMING_WINDOWS.perfect)).toBe('perfect');
    expect(classifyTiming(TIMING_WINDOWS.perfect + 1)).toBe('good');
    expect(classifyTiming(-TIMING_WINDOWS.good)).toBe('good');
    expect(classifyTiming(TIMING_WINDOWS.good + 1)).toBe('okay');
    expect(classifyTiming(-TIMING_WINDOWS.okay)).toBe('okay');
    expect(classifyTiming(TIMING_WINDOWS.okay + 1)).toBe('miss');
    expect(classifyTiming(Number.NaN)).toBe('miss');
  });
});

describe('baseball pitches', () => {
  it('builds a deterministic sequence from a seeded random source', () => {
    const left = new BaseballEngine({ random: seeded(42) });
    const right = new BaseballEngine({ random: seeded(42) });
    left.start();
    right.start();
    expect(left.pitch).toEqual(right.pitch);
    expect(left.wind).toBe(right.wind);
  });

  it('keeps every pitch inside its profile speed envelope', () => {
    const random = seeded(7);
    for (let index = 0; index < 250; index += 1) {
      const pitch = createPitch(random);
      const profile = PITCH_PROFILES.find((entry) => entry.kind === pitch.kind);
      expect(profile).toBeDefined();
      expect(pitch.speed).toBeGreaterThanOrEqual(profile!.minSpeed - 1e-9);
      expect(pitch.speed).toBeLessThanOrEqual(profile!.maxSpeed + 1e-9);
      expect(pitch.flightMs).toBeCloseTo((PITCH_DISTANCE / pitch.speed) * 1000, 6);
      expect(pitch.flightMs).toBeGreaterThan(700);
      expect(pitch.flightMs).toBeLessThan(1300);
    }
  });

  it('reports inZone exactly from the plate crossing', () => {
    const random = seeded(99);
    let inside = 0;
    for (let index = 0; index < 400; index += 1) {
      const pitch = createPitch(random);
      const insideZone =
        Math.abs(pitch.plate.z) <= STRIKE_ZONE.halfWidth &&
        pitch.plate.y >= STRIKE_ZONE.bottom &&
        pitch.plate.y <= STRIKE_ZONE.top;
      expect(pitch.inZone).toBe(insideZone);
      if (pitch.inZone) inside += 1;
    }
    expect(inside).toBeGreaterThan(200);
  });

  it('starts the ball at the release point and crosses at the plate target', () => {
    const pitch = makePitch();
    const release = pitchPosition(pitch, 0);
    const plate = pitchPosition(pitch, 1);
    expect(release.x).toBeCloseTo(pitch.release.x, 6);
    expect(release.y).toBeCloseTo(pitch.release.y, 6);
    expect(release.z).toBeCloseTo(pitch.release.z, 6);
    expect(plate.x).toBeCloseTo(pitch.plate.x, 6);
    expect(plate.y).toBeCloseTo(pitch.plate.y, 6);
    expect(plate.z).toBeCloseTo(pitch.plate.z, 6);
    // The ball keeps closing in on the batter every frame.
    let previous = pitchPosition(pitch, 0).x;
    for (let step = 1; step <= 20; step += 1) {
      const x = pitchPosition(pitch, step / 20).x;
      expect(x).toBeLessThan(previous);
      previous = x;
    }
  });

  it('makes a curve ride above the straight line before diving to the plate', () => {
    const curve = makePitch({ breakVec: { x: 0, y: -0.35, z: 0 } });
    const middle = pitchPosition(curve, 0.5).y;
    const straight = (curve.release.y + curve.plate.y) / 2;
    expect(middle).toBeGreaterThan(straight);
  });

  it('scores the plate location through the zone quality', () => {
    const centre = makePitch();
    const edge = makePitch({ plate: { x: 0, y: 0.78, z: 0.23 } });
    const wild = makePitch({ plate: { x: 0, y: 1.4, z: 0.5 } });
    expect(zoneQuality(centre)).toBe(1);
    expect(zoneQuality(edge)).toBeLessThan(1);
    expect(zoneQuality(wild)).toBeLessThan(zoneQuality(edge));
    expect(zoneQuality(wild)).toBeGreaterThanOrEqual(0.35);
  });

  it('rolls a wind inside the gentle range', () => {
    const random = seeded(3);
    for (let index = 0; index < 200; index += 1) {
      const wind = rollWind(random);
      expect(Math.abs(wind)).toBeLessThanOrEqual(1.6);
    }
  });
});

describe('baseball contact', () => {
  it('orders exit speed by timing quality', () => {
    const pitch = makePitch();
    const random = () => 0.5;
    const perfect = computeContact(pitch, 0, 0, random);
    const good = computeContact(pitch, 120, 0, random);
    const okay = computeContact(pitch, 220, 0, random);
    expect(perfect.tier).toBe('perfect');
    expect(good.tier).toBe('good');
    expect(okay.tier).toBe('okay');
    expect(perfect.exitSpeed).toBeGreaterThan(good.exitSpeed);
    expect(good.exitSpeed).toBeGreaterThan(okay.exitSpeed);
  });

  it('lofts early swings and chops late swings', () => {
    const pitch = makePitch();
    const early = computeContact(pitch, -200, 0, () => 0.5);
    const onTime = computeContact(pitch, 0, 0, () => 0.5);
    const late = computeContact(pitch, 200, 0, () => 0.5);
    expect(early.launchAngleDeg).toBeGreaterThan(onTime.launchAngleDeg);
    expect(onTime.launchAngleDeg).toBeGreaterThan(late.launchAngleDeg);
  });

  it('sprays the ball toward the chosen field', () => {
    const pitch = makePitch();
    const left = computeContact(pitch, 0, -1 as AimDirection, () => 0.5);
    const centre = computeContact(pitch, 0, 0, () => 0.5);
    const right = computeContact(pitch, 0, 1 as AimDirection, () => 0.5);
    expect(left.sprayDeg).toBeLessThan(centre.sprayDeg);
    expect(centre.sprayDeg).toBeLessThan(right.sprayDeg);
    expect(right.sprayDeg - left.sprayDeg).toBeGreaterThan(40);
  });

  it('is deterministic for a given random source', () => {
    const pitch = makePitch();
    const a = computeContact(pitch, 40, 0, seeded(5));
    const b = computeContact(pitch, 40, 0, seeded(5));
    expect(a).toEqual(b);
  });
});

describe('baseball batted balls', () => {
  it('clears the fence on a perfect swing at a middle-middle pitch', () => {
    const contact = computeContact(makePitch(), 0, 0, () => 0.5);
    const { landing } = simulateBattedBall(contact, 0, 0.78);
    expect(landing.distance).toBeGreaterThan(FENCE_DISTANCE);
    expect(classifyLanding(landing.distance, landing.angleDeg)).toBe('homerun');
  });

  it('lands shorter for worse timing', () => {
    const pitch = makePitch();
    const perfect = simulateBattedBall(
      computeContact(pitch, 0, 0, () => 0.5),
      0,
      0.78,
    );
    const okay = simulateBattedBall(
      computeContact(pitch, 220, 0, () => 0.5),
      0,
      0.78,
    );
    expect(okay.landing.distance).toBeLessThan(perfect.landing.distance);
  });

  it('grades landing distances and foul angles', () => {
    expect(classifyLanding(10, 0)).toBe('out');
    expect(classifyLanding(30, 0)).toBe('single');
    expect(classifyLanding(60, 10)).toBe('double');
    expect(classifyLanding(80, -20)).toBe('triple');
    expect(classifyLanding(95, 0)).toBe('homerun');
    expect(classifyLanding(95, 50)).toBe('foul');
    expect(classifyLanding(60, -60)).toBe('foul');
  });

  it('scores the same batted ball from the play builder', () => {
    const homer = playFromLanding({ x: 95, z: 0, distance: 95, angleDeg: 0, timeMs: 4000 }, 1);
    expect(homer.kind).toBe('homerun');
    expect(homer.points).toBe(4);
    expect(homer.detail).toContain('95');
    const caught = playFromLanding({ x: 12, z: 2, distance: 12.2, angleDeg: 9, timeMs: 2000 }, 0.3);
    expect(caught.kind).toBe('out');
    expect(caught.out).toBe(true);
    expect(caught.points).toBe(0);
    const foul = playFromLanding({ x: 50, z: 70, distance: 86, angleDeg: 54, timeMs: 3000 }, 0.8);
    expect(foul.kind).toBe('foul');
    expect(foul.fair).toBe(false);
  });

  it('uses gravity and wind while the ball is in the air', () => {
    const contact = computeContact(makePitch(), 0, 0, () => 0.5);
    const noWind = createBattedFlight(contact, 0, 0.9);
    const windy = createBattedFlight(contact, 1.5, 0.9);
    stepBattedFlight(noWind, 1000);
    stepBattedFlight(windy, 1000);
    expect(windy.position.z).toBeGreaterThan(noWind.position.z);
    expect(noWind.velocity.y).toBeLessThan(hitVelocity(contact).y);
  });

  it('stops a flight at the ground with a landing', () => {
    const contact: Contact = {
      tier: 'good',
      deltaMs: 0,
      zoneQuality: 1,
      exitSpeed: 25,
      launchAngleDeg: 30,
      sprayDeg: 0,
      quality: 0.6,
    };
    const flight = createBattedFlight(contact, 0, 0.9);
    let landing = null;
    for (let index = 0; index < 500 && !landing; index += 1) {
      landing = stepBattedFlight(flight, 16.7);
    }
    expect(landing).not.toBeNull();
    expect(landing!.distance).toBeGreaterThan(0);
    expect(flight.position.y).toBeCloseTo(0, 6);
    expect(flight.landing).toBe(landing);
  });
});

describe('baseball round flow', () => {
  it('throws a pitch and resolves a perfect swing into a hit result', () => {
    const engine = new BaseballEngine({ random: seeded(11) });
    engine.start();
    expect(engine.status).toBe('pitching');
    expect(engine.pitch).not.toBeNull();
    const pitchNumber = engine.pitchesSeen;
    engine.drainEvents();
    swingWithError(engine, 0);
    expect(engine.status).toBe('flying');
    expect(engine.lastSwing?.tier).toBe('perfect');
    expect(engine.swings).toBe(1);

    let result = null;
    let guard = 0;
    while (!result && guard < 800) {
      engine.update(MAX_UPDATE_MS);
      for (const event of engine.drainEvents()) {
        if (event.type === 'result') result = event.play;
      }
      guard += 1;
    }
    expect(result).not.toBeNull();
    expect(['single', 'double', 'triple', 'homerun', 'out', 'foul']).toContain(result!.kind);
    expect(result!.timing).toBe('perfect');
    expect(engine.pitchesSeen).toBeGreaterThanOrEqual(pitchNumber);
  });

  it('counts a swinging strike and a strikeout at three strikes', () => {
    const engine = new BaseballEngine({ random: seeded(13) });
    engine.start();
    swingWithError(engine, -1000);
    expect(engine.strikes).toBe(1);
    expect(engine.lastPlay?.kind).toBe('miss');
    expect(engine.lastPlay?.timing).toBe('miss');
    settle(engine);
    swingWithError(engine, -1000);
    expect(engine.strikes).toBe(2);
    settle(engine);
    swingWithError(engine, -1000);
    expect(engine.strikeouts).toBe(1);
    expect(engine.outs).toBe(1);
    expect(engine.strikes).toBe(0);
    expect(engine.lastPlay?.kind).toBe('strikeout');
  });

  it('calls a strike on a taken pitch in the zone', () => {
    const engine = engineWithFirstPitch(true);
    expect(engine.pitch!.inZone).toBe(true);
    engine.update(engine.pitch!.flightMs + LATE_GRACE_MS + 60);
    // The engine clamps each update to MAX_UPDATE_MS, so run the clock properly.
    let guard = 0;
    while (engine.status === 'pitching' && guard < 400) {
      engine.update(MAX_UPDATE_MS);
      guard += 1;
    }
    expect(engine.lastPlay?.kind).toBe('strike');
    expect(engine.strikes).toBe(1);
  });

  it('calls a ball on a taken pitch outside the zone', () => {
    const engine = engineWithFirstPitch(false);
    expect(engine.pitch!.inZone).toBe(false);
    let guard = 0;
    while (engine.status === 'pitching' && guard < 400) {
      engine.update(MAX_UPDATE_MS);
      guard += 1;
    }
    expect(engine.lastPlay?.kind).toBe('ball');
    expect(engine.strikes).toBe(0);
  });

  it('finishes after ten pitches when nobody gets out', () => {
    const engine = new BaseballEngine({ random: seeded(21) });
    engine.start();
    let guard = 0;
    while (engine.status !== 'finished' && guard < 4000) {
      guard += 1;
      if (engine.status === 'pitching') {
        swingWithError(engine, 0);
      } else {
        engine.update(MAX_UPDATE_MS);
      }
    }
    expect(engine.status).toBe('finished');
    expect(engine.pitchesSeen).toBe(PITCHES_PER_ROUND);
    expect(engine.getSummary().pitches).toBe(PITCHES_PER_ROUND);
    const summary = engine.getSummary();
    expect(summary.swings).toBe(PITCHES_PER_ROUND);
    expect(summary.perfects).toBe(PITCHES_PER_ROUND);
    expect(summary.hits + summary.outs).toBeGreaterThan(0);
  });

  it('ends the round early after three strikeouts', () => {
    const engine = new BaseballEngine({ random: seeded(31) });
    engine.start();
    let guard = 0;
    while (engine.status !== 'finished' && guard < 2000) {
      guard += 1;
      if (engine.status === 'pitching') {
        swingWithError(engine, -1000);
      } else {
        engine.update(MAX_UPDATE_MS);
      }
    }
    expect(engine.status).toBe('finished');
    expect(engine.outs).toBe(OUTS_PER_ROUND);
    expect(engine.pitchesSeen).toBe(9);
    expect(engine.score).toBe(0);
  });

  it('freezes the clock while paused', () => {
    const engine = new BaseballEngine({ random: seeded(41) });
    engine.start();
    const before = engine.pitchElapsedMs;
    engine.pause();
    engine.update(500);
    expect(engine.pitchElapsedMs).toBe(before);
    engine.resume();
    engine.update(30);
    expect(engine.pitchElapsedMs).toBe(before + 30);
  });

  it('clamps silly frame deltas and ignores input before the first pitch', () => {
    const engine = new BaseballEngine({ random: seeded(43) });
    expect(engine.swing()).toBeNull();
    engine.update(10_000);
    engine.start();
    engine.update(10_000);
    expect(engine.pitchElapsedMs).toBeLessThanOrEqual(MAX_UPDATE_MS);
    expect(engine.getSummary()).toMatchObject({ score: 0, pitches: 1 });
  });

  it('moves the aim between the three lanes', () => {
    const engine = new BaseballEngine({ random: seeded(45) });
    engine.start();
    expect(engine.aim).toBe(0);
    engine.moveAim(-1);
    expect(engine.aim).toBe(-1);
    engine.moveAim(-1);
    expect(engine.aim).toBe(-1);
    engine.moveAim(1);
    engine.moveAim(1);
    expect(engine.aim).toBe(1);
    engine.setAim(0);
    expect(engine.aim).toBe(0);
  });

  it('rates runs with rising labels', () => {
    expect(rateRun(0).stars).toBe(1);
    expect(rateRun(5).stars).toBe(2);
    expect(rateRun(10).stars).toBe(3);
    expect(rateRun(18).stars).toBe(4);
    expect(rateRun(30).stars).toBe(5);
  });
});
