import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BOMB_PENALTY,
  COMBO_PER_TIER,
  COUNTDOWN_MS,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  GOLDEN_POINTS,
  HOLE_COUNT,
  MAX_MULTIPLIER,
  NORMAL_POINTS,
  ROUND_DURATION_MS,
  WhackEngine,
  comboMultiplier,
  evaluateBest,
  getDifficulty,
  isDifficultyId,
  pickMoleType,
  sanitizeBestScores,
  sanitizeDifficulty,
  type DifficultyId,
  type MoleType,
  type WhackEvent,
} from './engine';

const T0 = 1000;

/** rng that replays queued values then falls back to `fallback`. */
function queuedRng(queue: number[], fallback = 0.5): () => number {
  let index = 0;
  return () => (index < queue.length ? queue[index++]! : fallback);
}

/** Starts an engine (default difficulty) and runs past the countdown to playing. */
function startedEngine(difficulty: DifficultyId = 'normal', rng: () => number = () => 0.5) {
  const engine = new WhackEngine({ difficulty, rng });
  engine.start(T0);
  const events = engine.update(T0 + COUNTDOWN_MS);
  const playingAt = T0 + COUNTDOWN_MS;
  return { engine, events, playingAt };
}

/** Advances in small steps until a mole spawns (or the round ends). */
function advanceToSpawn(
  engine: WhackEngine,
  from: number,
  stepMs = 10,
  limitMs = ROUND_DURATION_MS,
): { at: number; mole: ReturnType<WhackEngine['moleAt']> } | null {
  for (let t = from + stepMs; t <= from + limitMs; t += stepMs) {
    const events = engine.update(t);
    for (const event of events) {
      if (event.type === 'mole-spawn') return { at: t, mole: event.mole };
    }
    if (engine.status === 'finished') return null;
  }
  return null;
}

describe('whack-a-mole configuration', () => {
  it('defines a 3x3 board and three difficulties with escalating pace', () => {
    expect(HOLE_COUNT).toBe(9);
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    const [easy, normal, hard] = DIFFICULTIES;
    expect(easy!.spawnIntervalMs).toBeGreaterThan(normal!.spawnIntervalMs);
    expect(normal!.spawnIntervalMs).toBeGreaterThan(hard!.spawnIntervalMs);
    expect(easy!.stayMs).toBeGreaterThan(normal!.stayMs);
    expect(normal!.stayMs).toBeGreaterThan(hard!.stayMs);
    expect(easy!.maxConcurrent).toBeLessThan(normal!.maxConcurrent);
    expect(normal!.maxConcurrent).toBeLessThan(hard!.maxConcurrent);
    expect(easy!.initialDelayMs).toBeGreaterThan(hard!.initialDelayMs);
    for (const item of DIFFICULTIES) {
      expect(item.weights.normal + item.weights.golden + item.weights.bomb).toBe(100);
      expect(item.maxConcurrent).toBeGreaterThanOrEqual(1);
      expect(item.maxConcurrent).toBeLessThanOrEqual(HOLE_COUNT);
      expect(item.speedUp).toBeGreaterThanOrEqual(0);
      expect(item.speedUp).toBeLessThan(1);
    }
  });

  it('validates difficulty ids and falls back safely', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(2)).toBe(false);
    expect(getDifficulty('hard').maxConcurrent).toBe(3);
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
    expect(sanitizeDifficulty('easy')).toBe('easy');
    expect(sanitizeDifficulty('invalid')).toBe(DEFAULT_DIFFICULTY);
    expect(sanitizeDifficulty(undefined)).toBe(DEFAULT_DIFFICULTY);
  });

  it('computes combo multipliers capped at x5', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBe(1);
    expect(comboMultiplier(COMBO_PER_TIER)).toBe(2);
    expect(comboMultiplier(5)).toBe(2);
    expect(comboMultiplier(6)).toBe(3);
    expect(comboMultiplier(9)).toBe(4);
    expect(comboMultiplier(12)).toBe(MAX_MULTIPLIER);
    expect(comboMultiplier(100)).toBe(MAX_MULTIPLIER);
    expect(comboMultiplier(-3)).toBe(1);
  });

  it('picks mole types according to weights', () => {
    const weights = { normal: 70, golden: 20, bomb: 10 };
    expect(pickMoleType(weights, () => 0)).toBe('normal');
    expect(pickMoleType(weights, () => 0.699)).toBe('normal');
    expect(pickMoleType(weights, () => 0.7)).toBe('golden');
    expect(pickMoleType(weights, () => 0.899)).toBe('golden');
    expect(pickMoleType(weights, () => 0.9)).toBe('bomb');
    expect(pickMoleType({ normal: 0, golden: 0, bomb: 0 }, () => 0.5)).toBe('normal');
  });
});

describe('whack-a-mole round state machine', () => {
  it('runs idle → countdown → playing → finished with countdown ticks', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: () => 0.5 });
    expect(engine.status).toBe('idle');
    expect(engine.timeRemainingMs(T0)).toBe(ROUND_DURATION_MS);
    expect(engine.update(T0 + 100)).toEqual([]);

    expect(engine.start(T0)).toEqual([{ type: 'countdown-tick', value: 3 }]);
    expect(engine.status).toBe('countdown');
    expect(engine.countdownValue(T0)).toBe(3);
    expect(engine.countdownValue(T0 + 1000)).toBe(2);
    expect(engine.update(T0 + 500).map((event) => event.type)).toEqual([]);
    expect(engine.update(T0 + 1000)).toEqual([{ type: 'countdown-tick', value: 2 }]);
    expect(engine.update(T0 + 1500).map((event) => event.type)).toEqual([]);
    expect(engine.update(T0 + 2000)).toEqual([{ type: 'countdown-tick', value: 1 }]);
    expect(engine.update(T0 + 2999).map((event) => event.type)).toEqual([]);
    expect(engine.update(T0 + 3000)).toEqual([{ type: 'round-start' }]);
    expect(engine.status).toBe('playing');
    expect(engine.countdownValue(T0 + 3000)).toBe(0);
    expect(engine.timeRemainingMs(T0 + 3000)).toBe(ROUND_DURATION_MS);
    expect(engine.timeRemainingMs(T0 + 3000 + 12345)).toBe(ROUND_DURATION_MS - 12345);

    const endEvents = engine.update(T0 + COUNTDOWN_MS + ROUND_DURATION_MS);
    expect(endEvents.map((event) => event.type)).toEqual(['round-end']);
    expect(engine.status).toBe('finished');
    expect(engine.timeRemainingMs(T0 + COUNTDOWN_MS + ROUND_DURATION_MS + 5000)).toBe(0);
    expect(engine.result).toMatchObject({
      difficulty: 'normal',
      score: 0,
      hits: 0,
      missed: 0,
      mistakes: 0,
      maxCombo: 0,
      durationMs: ROUND_DURATION_MS,
    });
  });

  it('refuses to start while a round is active and restarts after finishing', () => {
    const { engine, playingAt } = startedEngine('easy', () => 0.5);
    expect(engine.start(playingAt)).toEqual([]);
    expect(engine.status).toBe('playing');
    engine.update(playingAt + ROUND_DURATION_MS);
    expect(engine.status).toBe('finished');
    const events = engine.start(playingAt + ROUND_DURATION_MS + 100);
    expect(events).toEqual([{ type: 'countdown-tick', value: 3 }]);
    expect(engine.status).toBe('countdown');
    expect(engine.score).toBe(0);
    expect(engine.round).toBe(2);
  });

  it('setDifficulty resets stats and returns to idle', () => {
    const { engine, playingAt } = startedEngine('normal', queuedRng([]));
    const first = advanceToSpawn(engine, playingAt)!;
    engine.hit(first.mole!.hole, first.at);
    expect(engine.score).toBeGreaterThan(0);
    engine.setDifficulty('hard');
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.activeMoles).toEqual([]);
  });
});

describe('whack-a-mole spawning', () => {
  it('spawns deterministically with injected rng and respects stay duration', () => {
    // easy: initialDelay 500, stay 1800, interval 900; jitter 0.5 -> 1.0
    const { engine, playingAt } = startedEngine('easy', queuedRng([0, 0.5, 0.5]));
    expect(engine.update(playingAt + 499)).toEqual([]);
    const events = engine.update(playingAt + 500);
    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.type).toBe('mole-spawn');
    if (event.type !== 'mole-spawn') throw new Error('expected spawn');
    expect(event.mole.hole).toBe(0);
    expect(event.mole.type).toBe('normal');
    expect(event.mole.spawnedAt).toBe(playingAt + 500);
    const progress = 500 / ROUND_DURATION_MS;
    expect(event.mole.hideAt).toBeCloseTo(playingAt + 500 + 1800 * (1 - 0.25 * 0.5 * progress), 5);
    expect(engine.moleAt(0)).toEqual(event.mole);
    expect(engine.activeMoles).toHaveLength(1);

    // Not due yet and still active.
    expect(engine.update(playingAt + 1200)).toEqual([]);
    // Just before expiry the mole is still there.
    expect(engine.update(event.mole.hideAt - 1).filter((e) => e.type === 'mole-escape')).toEqual(
      [],
    );
    expect(engine.moleAt(0)).not.toBeNull();
  });

  it('expires moles after their stay and counts missed normal/golden moles', () => {
    const { engine, playingAt } = startedEngine('easy', queuedRng([0, 0.5, 0.5]));
    const spawn = engine.update(playingAt + 500)[0]!;
    if (spawn.type !== 'mole-spawn') throw new Error('expected spawn');
    const hideAt = spawn.mole.hideAt;

    // Give the player a combo first so we can verify a miss resets it.
    engine.combo = 2;
    const escapeEvents = engine.update(hideAt).filter((e) => e.type === 'mole-escape');
    expect(escapeEvents).toEqual([{ type: 'mole-escape', mole: spawn.mole, missed: true }]);
    expect(engine.moleAt(0)).toBeNull();
    expect(engine.missed).toBe(1);
    expect(engine.combo).toBe(0);
    expect(engine.score).toBe(0);
  });

  it('does not count escaped bombs as missed and keeps the combo', () => {
    const { engine, playingAt } = startedEngine('easy', queuedRng([0, 0.99, 0.5]));
    const spawn = engine.update(playingAt + 500)[0]!;
    if (spawn.type !== 'mole-spawn') throw new Error('expected spawn');
    expect(spawn.mole.type).toBe('bomb');
    engine.combo = 3;
    const events = engine.update(spawn.mole.hideAt).filter((e) => e.type === 'mole-escape');
    expect(events).toEqual([{ type: 'mole-escape', mole: spawn.mole, missed: false }]);
    expect(engine.missed).toBe(0);
    expect(engine.combo).toBe(3);
  });

  it('never exceeds maxConcurrent and never spawns into an occupied hole', () => {
    for (const difficulty of DIFFICULTIES) {
      const engine = new WhackEngine({ difficulty: difficulty.id, rng: mulberry32(7) });
      let now = T0;
      const events: WhackEvent[] = [...engine.start(now)];
      let peak = 0;
      const occupiedEver = new Set<string>();
      for (let step = 0; step < 900; step += 1) {
        now += 16;
        const stepEvents = engine.update(now);
        events.push(...stepEvents);
        const active = engine.activeMoles;
        peak = Math.max(peak, active.length);
        expect(active.length).toBeLessThanOrEqual(difficulty.maxConcurrent);
        const holes = active.map((mole) => mole.hole);
        expect(new Set(holes).size).toBe(holes.length);
        for (const hole of holes) {
          occupiedEver.add(`${difficulty.id}-${hole}`);
          expect(hole).toBeGreaterThanOrEqual(0);
          expect(hole).toBeLessThan(HOLE_COUNT);
        }
      }
      const spawns = events.filter((event) => event.type === 'mole-spawn');
      expect(spawns.length).toBeGreaterThan(0);
      if (difficulty.id === 'easy') expect(peak).toBeLessThanOrEqual(1);
      if (difficulty.id === 'hard') expect(peak).toBeGreaterThanOrEqual(2);
    }
  });

  it('hard difficulty spawns noticeably faster than normal and easy', () => {
    const spawnCount = (difficulty: DifficultyId): number => {
      const engine = new WhackEngine({ difficulty, rng: mulberry32(123) });
      let now = T0;
      engine.start(now);
      let count = 0;
      for (let step = 0; step < 1000; step += 1) {
        now += 16;
        for (const event of engine.update(now)) {
          if (event.type === 'mole-spawn') count += 1;
        }
      }
      return count;
    };
    const easy = spawnCount('easy');
    const normal = spawnCount('normal');
    const hard = spawnCount('hard');
    expect(normal).toBeGreaterThan(easy);
    expect(hard).toBeGreaterThan(normal);
  });

  it('can spawn golden and bomb moles via weights', () => {
    const types = new Set<MoleType>();
    const engine = new WhackEngine({ difficulty: 'hard', rng: mulberry32(99) });
    let now = T0;
    engine.start(now);
    for (let step = 0; step < 2500; step += 1) {
      now += 16;
      for (const event of engine.update(now)) {
        if (event.type === 'mole-spawn') types.add(event.mole.type);
        if (event.type === 'mole-escape') {
          // Keep going; we just want to observe all types appearing.
        }
      }
      // Whack everything so new spawns keep coming.
      for (const mole of engine.activeMoles) engine.hit(mole.hole, now);
      if (engine.status === 'finished') break;
    }
    expect(types.has('normal')).toBe(true);
    expect(types.has('golden')).toBe(true);
    expect(types.has('bomb')).toBe(true);
  });
});

describe('whack-a-mole scoring and combos', () => {
  it('scores normal and golden hits with a combo multiplier that resets when broken', () => {
    const engine = new WhackEngine({
      difficulty: 'normal',
      rng: queuedRng([
        0,
        0.5,
        0.5, // spawn 1: normal
        0,
        0.8,
        0.5, // spawn 2: golden
        0,
        0.5,
        0.5, // spawn 3: normal (combo 3 -> x2)
        0,
        0.5,
        0.5, // spawn 4: normal
        0,
        0.5,
        0.5, // spawn 5: normal
        0,
        0.5,
        0.5, // spawn 6: normal (combo 6 -> x3)
      ]),
    });
    engine.start(T0);
    let now = T0;
    const whackNext = () => {
      const found = advanceToSpawn(engine, now);
      if (!found || !found.mole) throw new Error('no spawn');
      now = found.at;
      const outcome = engine.hit(found.mole.hole, now);
      now += 1;
      return outcome;
    };

    const first = whackNext();
    expect(first).toMatchObject({
      kind: 'hit',
      basePoints: NORMAL_POINTS,
      points: 10,
      combo: 1,
      multiplier: 1,
      multiplierUp: false,
      score: 10,
    });
    const second = whackNext();
    expect(second).toMatchObject({
      kind: 'hit',
      basePoints: GOLDEN_POINTS,
      points: 30,
      combo: 2,
      multiplier: 1,
      multiplierUp: false,
      score: 40,
    });
    const third = whackNext();
    expect(third).toMatchObject({
      kind: 'hit',
      points: 20,
      combo: 3,
      multiplier: 2,
      multiplierUp: true,
      score: 60,
    });
    const fourth = whackNext();
    expect(fourth).toMatchObject({ kind: 'hit', points: 20, combo: 4, multiplier: 2 });
    const fifth = whackNext();
    expect(fifth).toMatchObject({ kind: 'hit', points: 20, combo: 5, multiplier: 2 });
    const sixth = whackNext();
    expect(sixth).toMatchObject({
      kind: 'hit',
      points: 30,
      combo: 6,
      multiplier: 3,
      multiplierUp: true,
      score: 130,
    });
    expect(engine.hits).toBe(6);
    expect(engine.normalHits).toBe(5);
    expect(engine.goldenHits).toBe(1);
    expect(engine.maxCombo).toBe(6);

    // Let the next spawned mole escape: no point loss, combo resets.
    const found = advanceToSpawn(engine, now);
    if (!found || !found.mole) throw new Error('no spawn');
    const scoreBefore = engine.score;
    const escapeAt = found.mole.hideAt;
    const events = engine.update(escapeAt);
    expect(events.some((event) => event.type === 'mole-escape' && event.missed)).toBe(true);
    expect(engine.score).toBe(scoreBefore);
    expect(engine.combo).toBe(0);
    expect(engine.missed).toBeGreaterThanOrEqual(1);

    // Next hit starts back at combo 1 / x1.
    now = escapeAt;
    const next = advanceToSpawn(engine, now, 10, 5000);
    if (!next || !next.mole) throw new Error('no spawn after miss');
    const afterMiss = engine.hit(next.mole.hole, next.at);
    expect(afterMiss).toMatchObject({ kind: 'hit', combo: 1, multiplier: 1, points: 10 });
  });

  it('caps the combo multiplier at x5 on long streaks', () => {
    const engine = new WhackEngine({ difficulty: 'hard', rng: () => 0.5 });
    engine.start(T0);
    let now = T0;
    let lastMultiplier = 1;
    for (let i = 0; i < 15; i += 1) {
      const found = advanceToSpawn(engine, now);
      if (!found || !found.mole) throw new Error('no spawn');
      now = found.at;
      const outcome = engine.hit(found.mole.hole, now);
      if (outcome.kind !== 'hit') throw new Error('expected hit');
      lastMultiplier = outcome.multiplier;
      now += 1;
      if (engine.status === 'finished') break;
    }
    expect(engine.combo).toBeGreaterThanOrEqual(12);
    expect(lastMultiplier).toBe(MAX_MULTIPLIER);
  });

  it('bomb hits deduct points, never go below zero, count mistakes and reset the combo', () => {
    const engine = new WhackEngine({
      difficulty: 'easy',
      rng: queuedRng([
        0,
        0.5,
        0.5, // normal
        0,
        0.99,
        0.5, // bomb
        0,
        0.99,
        0.5, // bomb
      ]),
    });
    engine.start(T0);
    let now = T0;
    const hitNext = () => {
      const found = advanceToSpawn(engine, now);
      if (!found || !found.mole) throw new Error('no spawn');
      now = found.at + 1;
      return engine.hit(found.mole.hole, found.at);
    };

    const normal = hitNext();
    if (normal.kind !== 'hit') throw new Error('expected hit');
    expect(normal.score).toBe(10);
    const bomb = hitNext();
    expect(bomb).toMatchObject({
      kind: 'bomb',
      penalty: BOMB_PENALTY,
      lostCombo: 1,
      score: 0,
    });
    expect(engine.combo).toBe(0);
    expect(engine.mistakes).toBe(1);
    expect(engine.hits).toBe(1);
    expect(engine.score).toBe(0);

    // Another bomb at zero score stays at zero but still counts as a mistake.
    const bombAtZero = hitNext();
    expect(bombAtZero).toMatchObject({ kind: 'bomb', score: 0 });
    expect(engine.mistakes).toBe(2);
    expect(engine.score).toBe(0);
  });

  it('deducts exactly 15 points when the score is high enough', () => {
    const engine = new WhackEngine({
      difficulty: 'easy',
      rng: queuedRng([
        0,
        0.88,
        0.5, // golden: 30
        0,
        0.88,
        0.5, // golden: 30
        0,
        0.88,
        0.5, // golden: 60 (combo 3 x2)
        0,
        0.99,
        0.5, // bomb
      ]),
    });
    engine.start(T0);
    let now = T0;
    for (let i = 0; i < 3; i += 1) {
      const found = advanceToSpawn(engine, now);
      if (!found || !found.mole) throw new Error('no spawn');
      now = found.at + 1;
      engine.hit(found.mole.hole, found.at);
    }
    expect(engine.score).toBe(120);
    const found = advanceToSpawn(engine, now);
    if (!found || !found.mole) throw new Error('no spawn');
    const outcome = engine.hit(found.mole.hole, found.at);
    expect(outcome).toMatchObject({ kind: 'bomb', score: 105, lostCombo: 3 });
  });

  it('ignores empty holes, invalid indices and hits outside the playing state', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: () => 0.5 });
    expect(engine.hit(0, T0)).toEqual({ kind: 'noop', reason: 'idle' });
    engine.start(T0);
    expect(engine.hit(0, T0 + 100)).toEqual({ kind: 'noop', reason: 'countdown' });
    engine.update(T0 + COUNTDOWN_MS);
    expect(engine.hit(0, T0 + COUNTDOWN_MS + 10)).toEqual({ kind: 'noop', reason: 'empty' });
    expect(engine.hit(-1, T0 + COUNTDOWN_MS + 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.hit(HOLE_COUNT, T0 + COUNTDOWN_MS + 10)).toEqual({
      kind: 'noop',
      reason: 'invalid',
    });
    expect(engine.hit(1.5, T0 + COUNTDOWN_MS + 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.score).toBe(0);
    expect(engine.hits).toBe(0);
    expect(engine.missed).toBe(0);
    expect(engine.mistakes).toBe(0);
  });

  it('rejects hits once the round clock has expired even before update finalizes', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: queuedRng([0, 0.5, 0.5]) });
    engine.start(T0);
    const playingAt = T0 + COUNTDOWN_MS;
    engine.update(playingAt);
    const spawn = engine.update(playingAt + 400).find((e) => e.type === 'mole-spawn');
    expect(spawn?.type).toBe('mole-spawn');
    if (spawn?.type !== 'mole-spawn') throw new Error('expected spawn');
    const end = playingAt + ROUND_DURATION_MS;
    expect(engine.hit(spawn.mole.hole, end)).toEqual({ kind: 'noop', reason: 'finished' });
    const events = engine.update(end);
    expect(events.map((event) => event.type)).toEqual(['round-end']);
    expect(engine.hit(spawn.mole.hole, end + 1)).toEqual({ kind: 'noop', reason: 'finished' });
    expect(engine.missed).toBe(0);
  });
});

describe('whack-a-mole pause and resume', () => {
  it('freezes the round clock, active moles and spawning while paused', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: queuedRng([0, 0.5, 0.5]) });
    engine.start(T0);
    const playingAt = T0 + COUNTDOWN_MS;
    engine.update(playingAt);
    const spawn = engine.update(playingAt + 400).find((e) => e.type === 'mole-spawn');
    if (spawn?.type !== 'mole-spawn') throw new Error('expected spawn');
    const hideAt = spawn.mole.hideAt;
    expect(hideAt).toBeGreaterThan(playingAt + 400 + 1200);
    expect(hideAt).toBeLessThanOrEqual(playingAt + 400 + 1300);

    const pauseAt = playingAt + 500;
    expect(engine.pause(pauseAt)).toBe(true);
    expect(engine.pause(pauseAt + 10)).toBe(false);
    expect(engine.status).toBe('paused');
    expect(engine.hit(spawn.mole.hole, pauseAt + 100)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.timeRemainingMs(pauseAt + 100)).toBe(engine.timeRemainingMs(pauseAt));

    // Time passes while paused: nothing expires, spawns or ends.
    expect(engine.update(pauseAt + 30_000)).toEqual([]);
    expect(engine.status).toBe('paused');
    expect(engine.moleAt(spawn.mole.hole)).not.toBeNull();
    expect(engine.timeRemainingMs(pauseAt + 30_000)).toBe(
      ROUND_DURATION_MS - (pauseAt - playingAt),
    );

    const resumeAt = pauseAt + 30_000;
    expect(engine.resume(resumeAt)).toBe(true);
    expect(engine.resume(resumeAt + 1)).toBe(false);
    expect(engine.status).toBe('playing');
    expect(engine.moleAt(spawn.mole.hole)?.hideAt).toBe(hideAt + 30_000);
    expect(engine.timeRemainingMs(resumeAt)).toBe(ROUND_DURATION_MS - (pauseAt - playingAt));

    // The mole can still be hit right after resuming.
    const outcome = engine.hit(spawn.mole.hole, resumeAt + 10);
    expect(outcome.kind).toBe('hit');
  });

  it('freezes the countdown while paused and resumes with the remaining time', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: () => 0.5 });
    engine.start(T0);
    engine.update(T0 + 1000); // tick 2
    expect(engine.pause(T0 + 1500)).toBe(true);
    expect(engine.countdownValue(T0 + 20_000)).toBe(2);
    expect(engine.update(T0 + 20_000)).toEqual([]);
    expect(engine.status).toBe('paused');
    expect(engine.hit(0, T0 + 20_000)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.resume(T0 + 6000)).toBe(true);
    expect(engine.status).toBe('countdown');
    // 1500ms of countdown remained, so it ends at T0 + 6000 + 1500.
    expect(engine.update(T0 + 7000).map((event) => event.type)).toEqual(['countdown-tick']);
    expect(engine.update(T0 + 7499).map((event) => event.type)).toEqual([]);
    expect(engine.update(T0 + 7500)).toEqual([{ type: 'round-start' }]);
    expect(engine.status).toBe('playing');
  });

  it('cannot pause when idle or finished', () => {
    const engine = new WhackEngine({ difficulty: 'normal', rng: () => 0.5 });
    expect(engine.pause(T0)).toBe(false);
    expect(engine.resume(T0)).toBe(false);
    engine.start(T0);
    const playingAt = T0 + COUNTDOWN_MS;
    engine.update(playingAt);
    engine.update(playingAt + ROUND_DURATION_MS);
    expect(engine.status).toBe('finished');
    expect(engine.pause(playingAt + ROUND_DURATION_MS + 1)).toBe(false);
    expect(engine.status).toBe('finished');
  });
});

describe('whack-a-mole results and best scores', () => {
  it('returns complete run statistics at round end', () => {
    const engine = new WhackEngine({
      difficulty: 'easy',
      rng: queuedRng([
        0,
        0.5,
        0.5, // normal hit
        0,
        0.88,
        0.5, // golden hit
        0,
        0.99,
        0.5, // bomb hit
        0,
        0.5,
        0.5, // escaped normal
      ]),
    });
    engine.start(T0);
    let now = T0;
    for (let i = 0; i < 3; i += 1) {
      const found = advanceToSpawn(engine, now);
      if (!found || !found.mole) throw new Error('no spawn');
      now = found.at;
      engine.hit(found.mole.hole, now);
      now += 1;
    }
    const escaped = advanceToSpawn(engine, now);
    if (!escaped || !escaped.mole) throw new Error('no spawn');
    now = escaped.mole.hideAt + 1;
    engine.update(now);

    const playingAt = T0 + COUNTDOWN_MS;
    const endEvents = engine.update(playingAt + ROUND_DURATION_MS);
    const end = endEvents.find((event) => event.type === 'round-end');
    expect(end).toBeDefined();
    if (end?.type !== 'round-end') throw new Error('expected round-end');
    // 10 + 30 = 40; bomb takes 15 → 25.
    expect(end.result).toEqual({
      difficulty: 'easy',
      score: 25,
      hits: 2,
      normalHits: 1,
      goldenHits: 1,
      missed: 1,
      mistakes: 1,
      maxCombo: 2,
      durationMs: ROUND_DURATION_MS,
    });
    expect(engine.result).toEqual(end.result);
    expect(engine.activeMoles).toEqual([]);
  });

  it('sanitizes stored best scores from corrupt data', () => {
    expect(sanitizeBestScores(null)).toEqual({});
    expect(sanitizeBestScores('oops')).toEqual({});
    expect(sanitizeBestScores([1, 2, 3])).toEqual({});
    expect(
      sanitizeBestScores({
        easy: 120,
        normal: 99.9,
        hard: -5,
        unknown: 100,
      }),
    ).toEqual({ easy: 120, normal: 99 });
    expect(sanitizeBestScores({ easy: 'lots', normal: NaN, hard: Infinity })).toEqual({});
    expect(sanitizeBestScores({ easy: 0 })).toEqual({ easy: 0 });
  });

  it('evaluates new best scores per difficulty', () => {
    expect(evaluateBest(undefined, 0)).toEqual({ best: 0, isNewBest: false });
    expect(evaluateBest(undefined, 40)).toEqual({ best: 40, isNewBest: true });
    expect(evaluateBest(0, 10)).toEqual({ best: 10, isNewBest: true });
    expect(evaluateBest(50, 50)).toEqual({ best: 50, isNewBest: false });
    expect(evaluateBest(50, 30)).toEqual({ best: 50, isNewBest: false });
    expect(evaluateBest(50, 80)).toEqual({ best: 80, isNewBest: true });
    expect(evaluateBest(-1, 5)).toEqual({ best: 5, isNewBest: true });
    expect(evaluateBest(20.9, 20.2)).toEqual({ best: 20, isNewBest: false });
  });
});
