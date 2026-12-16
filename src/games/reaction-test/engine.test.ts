import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  FALSE_START_FEEDBACK_MS,
  HIT_FEEDBACK_MS,
  MAX_BEST_AVERAGE_MS,
  RATINGS,
  ROUND_COUNT,
  ReactionEngine,
  TARGET_STYLES,
  WAIT_MAX_MS,
  WAIT_MIN_MS,
  computeStats,
  evaluateBest,
  pickTargetStyle,
  randomDelay,
  rateAverage,
  sanitizeBestAverage,
  type ReactionEvent,
} from './engine';

const T0 = 1_000_000;

function queuedRng(values: number[], fallback = 0): () => number {
  let index = 0;
  return () => (index < values.length ? values[index++]! : fallback);
}

function fakeClock(start = T0) {
  let current = start;
  return {
    clock: () => current,
    get now(): number {
      return current;
    },
    advance(ms: number): number {
      current += ms;
      return current;
    },
    set(ms: number): number {
      current = ms;
      return current;
    },
  };
}

type FakeClock = ReturnType<typeof fakeClock>;

function makeEngine(rounds = 3, queue: number[] = []) {
  const clock = fakeClock();
  const engine = new ReactionEngine({
    rng: queuedRng(queue, 0),
    rounds,
    clock: clock.clock,
  });
  return { engine, clock };
}

/** Waits for the current round's minimum delay and returns the target-show event. */
function revealTarget(
  engine: ReactionEngine,
  clock: FakeClock,
  delay = WAIT_MIN_MS,
): Extract<ReactionEvent, { type: 'target-show' }> {
  clock.advance(delay);
  const events = engine.update();
  const event = events.find((item) => item.type === 'target-show');
  if (!event || event.type !== 'target-show') throw new Error('target did not appear');
  return event;
}

describe('reaction-test random sources', () => {
  it('keeps random delays inside the inclusive 900–2600 ms window', () => {
    expect(randomDelay(() => 0)).toBe(WAIT_MIN_MS);
    expect(randomDelay(() => 0.999999)).toBe(WAIT_MAX_MS);
    expect(randomDelay(() => 0.5)).toBe(
      WAIT_MIN_MS + Math.floor(0.5 * (WAIT_MAX_MS - WAIT_MIN_MS + 1)),
    );
    expect(randomDelay(() => -3)).toBe(WAIT_MIN_MS);
    expect(randomDelay(() => 2)).toBe(WAIT_MAX_MS);
    expect(randomDelay(() => Number.NaN)).toBe(WAIT_MIN_MS);

    const rng = mulberry32(11);
    for (let index = 0; index < 300; index += 1) {
      const delay = randomDelay(rng);
      expect(Number.isInteger(delay)).toBe(true);
      expect(delay).toBeGreaterThanOrEqual(WAIT_MIN_MS);
      expect(delay).toBeLessThanOrEqual(WAIT_MAX_MS);
    }
  });

  it('picks every target style and clamps the draw to the catalogue', () => {
    const seen = new Set<string>();
    const rng = mulberry32(5);
    for (let index = 0; index < 80; index += 1) seen.add(pickTargetStyle(rng).id);
    expect(seen.size).toBe(TARGET_STYLES.length);
    expect(pickTargetStyle(() => 0)).toBe(TARGET_STYLES[0]);
    expect(pickTargetStyle(() => 0.999999)).toBe(TARGET_STYLES[TARGET_STYLES.length - 1]);
    expect(pickTargetStyle(() => Number.NaN)).toBe(TARGET_STYLES[0]);
  });
});

describe('reaction-test round flow', () => {
  it('starts with a random wait and records the target reveal exactly once', () => {
    const { engine, clock } = makeEngine(3, [0]);
    expect(engine.status).toBe('idle');
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'idle' });
    expect(engine.update()).toEqual([]);

    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('waiting');
    expect(engine.round).toBe(1);
    expect(engine.start()).toBe(false);

    clock.advance(WAIT_MIN_MS - 1);
    expect(engine.update()).toEqual([]);
    expect(engine.status).toBe('waiting');

    clock.advance(1);
    const events = engine.update();
    expect(events).toHaveLength(1);
    const event = events[0]!;
    if (event.type !== 'target-show') throw new Error('expected target-show');
    expect(event.round).toBe(1);
    expect(event.style).toEqual(TARGET_STYLES[0]);
    expect(engine.status).toBe('target');
    expect(engine.targetStyle).toEqual(TARGET_STYLES[0]);

    // A second update while the target is already up must not re-emit the reveal.
    expect(engine.update()).toEqual([]);
  });

  it('records a normal reaction and advances only after the hit feedback', () => {
    const { engine, clock } = makeEngine(3);
    expect(engine.start()).toBe(true);
    revealTarget(engine, clock);

    clock.advance(187);
    expect(engine.press()).toEqual({
      kind: 'hit',
      round: 1,
      reactionMs: 187,
      times: [187],
    });
    expect(engine.status).toBe('feedback');
    expect(engine.lastReactionMs).toBe(187);
    expect(engine.progress).toBe(1);
    expect(engine.result).toBeNull();
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'feedback' });

    clock.advance(HIT_FEEDBACK_MS - 1);
    expect(engine.update()).toEqual([]);
    expect(engine.status).toBe('feedback');

    clock.advance(1);
    expect(engine.update()).toEqual([{ type: 'waiting', round: 2 }]);
    expect(engine.status).toBe('waiting');
    expect(engine.round).toBe(2);
    expect(engine.times).toEqual([187]);
    expect(engine.lastReactionMs).toBeNull();
  });

  it('measures from the observed reveal, not from the scheduled deadline', () => {
    const { engine, clock } = makeEngine(1);
    engine.start();
    // The frame loop is late by 400 ms: the target only appears now.
    clock.advance(WAIT_MIN_MS + 400);
    const events = engine.update();
    expect(events.map((event) => event.type)).toEqual(['target-show']);
    clock.advance(120);
    expect(engine.press()).toMatchObject({ kind: 'hit', reactionMs: 120 });
  });
});

describe('reaction-test false starts', () => {
  it('voids the round on an early press and re-arms the same round', () => {
    const { engine, clock } = makeEngine(3);
    engine.start();

    expect(engine.press()).toEqual({ kind: 'false-start', round: 1, falseStarts: 1 });
    expect(engine.status).toBe('feedback');
    expect(engine.feedbackKind).toBe('false-start');
    expect(engine.falseStarts).toBe(1);
    expect(engine.times).toEqual([]);
    expect(engine.round).toBe(1);
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'feedback' });

    clock.advance(FALSE_START_FEEDBACK_MS - 1);
    expect(engine.update()).toEqual([]);
    clock.advance(1);
    expect(engine.update()).toEqual([{ type: 'waiting', round: 1 }]);
    expect(engine.status).toBe('waiting');

    // The retried round still starts from a fresh random wait.
    clock.advance(WAIT_MIN_MS - 1);
    expect(engine.update()).toEqual([]);
    revealTarget(engine, clock, 1);
    clock.advance(150);
    const hit = engine.press();
    expect(hit).toMatchObject({ kind: 'hit', round: 1, reactionMs: 150, times: [150] });
    expect(engine.falseStarts).toBe(1);
  });

  it('counts repeated false starts without touching the stats', () => {
    const { engine, clock } = makeEngine(2);
    engine.start();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(engine.press()).toMatchObject({ kind: 'false-start', falseStarts: attempt });
      clock.advance(FALSE_START_FEEDBACK_MS);
      expect(engine.update()).toEqual([{ type: 'waiting', round: 1 }]);
    }
    expect(engine.times).toEqual([]);
    expect(engine.round).toBe(1);
  });

  it('includes false starts in the final result', () => {
    const { engine, clock } = makeEngine(1);
    engine.start();
    expect(engine.press()).toMatchObject({ kind: 'false-start' });
    clock.advance(FALSE_START_FEEDBACK_MS);
    engine.update();
    revealTarget(engine, clock);
    clock.advance(230);
    engine.press();
    clock.advance(HIT_FEEDBACK_MS);
    const finish = engine.update()[0];
    if (finish?.type !== 'finish') throw new Error('expected finish');
    expect(finish.result.average).toBe(230);
    expect(finish.result.falseStarts).toBe(1);
    expect(engine.result?.falseStarts).toBe(1);
  });
});

describe('reaction-test multi-round stats and rating', () => {
  it('summarizes average, fastest, slowest and rating after the last round', () => {
    const { engine, clock } = makeEngine(3);
    engine.start();
    const reactions = [180, 250, 320];

    reactions.forEach((reaction, index) => {
      revealTarget(engine, clock);
      clock.advance(reaction);
      expect(engine.press()).toMatchObject({ kind: 'hit', round: index + 1, reactionMs: reaction });
      if (index < reactions.length - 1) {
        clock.advance(HIT_FEEDBACK_MS);
        expect(engine.update()).toEqual([{ type: 'waiting', round: index + 2 }]);
      } else {
        clock.advance(HIT_FEEDBACK_MS);
        const events = engine.update();
        expect(events).toHaveLength(1);
        const finish = events[0]!;
        if (finish.type !== 'finish') throw new Error('expected finish');
        expect(finish.result).toEqual({
          average: 250,
          fastest: 180,
          slowest: 320,
          count: 3,
          times: [180, 250, 320],
          falseStarts: 0,
          rating: RATINGS[1],
        });
        expect(engine.result).toEqual(finish.result);
        expect(engine.status).toBe('finished');
        expect(engine.progress).toBe(3);
      }
    });

    expect(engine.press()).toEqual({ kind: 'noop', reason: 'finished' });
    expect(engine.pause()).toBe(false);
    expect(engine.rounds).toBe(3);

    // A finished run can be restarted with a clean slate.
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('waiting');
    expect(engine.times).toEqual([]);
    expect(engine.result).toBeNull();
  });

  it('defaults to five rounds and clamps custom round counts', () => {
    expect(new ReactionEngine().rounds).toBe(ROUND_COUNT);
    expect(new ReactionEngine({ rounds: 0 }).rounds).toBe(1);
    expect(new ReactionEngine({ rounds: 99 }).rounds).toBe(20);
    expect(new ReactionEngine({ rounds: Number.NaN }).rounds).toBe(ROUND_COUNT);
    expect(new ReactionEngine({ rounds: 5.9 }).rounds).toBe(5);
  });

  it('resets every counter back to idle', () => {
    const { engine, clock } = makeEngine(2);
    engine.start();
    revealTarget(engine, clock);
    clock.advance(190);
    engine.press();
    expect(engine.times).toHaveLength(1);
    expect(engine.falseStarts).toBe(0);

    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.round).toBe(0);
    expect(engine.times).toEqual([]);
    expect(engine.falseStarts).toBe(0);
    expect(engine.lastReactionMs).toBeNull();
    expect(engine.feedbackKind).toBeNull();
    expect(engine.targetStyle).toBeNull();
    expect(engine.result).toBeNull();
  });
});

describe('reaction-test pause and resume', () => {
  it('freezes the waiting phase, locks input, and restarts the round on resume', () => {
    const { engine, clock } = makeEngine(3);
    engine.start();
    clock.advance(300);

    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.pause()).toBe(false);

    const resumeAt = clock.advance(30_000);
    expect(engine.update()).toEqual([]);
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.status).toBe('paused');
    expect(engine.times).toEqual([]);

    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('waiting');
    expect(engine.round).toBe(1);
    expect(engine.resume()).toBe(false);

    // The fresh wait is anchored at the resume time, not at the original start.
    clock.set(resumeAt + WAIT_MIN_MS - 1);
    expect(engine.update()).toEqual([]);
    clock.set(resumeAt + WAIT_MIN_MS);
    const events = engine.update();
    expect(events.map((event) => event.type)).toEqual(['target-show']);
  });

  it('voids a visible target on resume instead of letting the pause leak into timing', () => {
    const { engine, clock } = makeEngine(3);
    engine.start();
    revealTarget(engine, clock);
    clock.advance(120);
    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');

    clock.advance(5_000);
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('waiting');
    expect(engine.round).toBe(1);
    expect(engine.targetStyle).toBeNull();
    expect(engine.times).toEqual([]);

    // A new delay is required before the target can appear again.
    clock.advance(WAIT_MIN_MS - 1);
    expect(engine.update()).toEqual([]);
    revealTarget(engine, clock, 1);
    clock.advance(205);
    expect(engine.press()).toMatchObject({ kind: 'hit', reactionMs: 205 });
  });

  it('freezes the hit feedback and shifts its deadline by the paused time', () => {
    const { engine, clock } = makeEngine(2);
    engine.start();
    revealTarget(engine, clock);
    clock.advance(210);
    const hit = engine.press();
    expect(hit.kind).toBe('hit');
    const feedbackEnd = clock.now + HIT_FEEDBACK_MS;

    expect(engine.pause()).toBe(true);
    clock.advance(4_000);
    expect(engine.update()).toEqual([]);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('feedback');

    clock.set(feedbackEnd + 4_000 - 1);
    expect(engine.update()).toEqual([]);
    clock.set(feedbackEnd + 4_000);
    expect(engine.update()).toEqual([{ type: 'waiting', round: 2 }]);
    expect(engine.times).toEqual([210]);
  });

  it('refuses to pause when idle or finished', () => {
    const { engine, clock } = makeEngine(1);
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
    engine.start();
    revealTarget(engine, clock);
    clock.advance(180);
    engine.press();
    clock.advance(HIT_FEEDBACK_MS);
    expect(engine.update().map((event) => event.type)).toEqual(['finish']);
    expect(engine.status).toBe('finished');
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
    expect(engine.press()).toEqual({ kind: 'noop', reason: 'finished' });
  });
});

describe('reaction-test statistics helpers', () => {
  it('computes rounded stats and ignores invalid samples', () => {
    expect(computeStats([])).toBeNull();
    expect(computeStats([Number.NaN, -5, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeStats([180, 220, 250])).toEqual({
      average: 217,
      fastest: 180,
      slowest: 250,
      count: 3,
    });
    expect(computeStats([200.4, 199.6])).toEqual({
      average: 200,
      fastest: 200,
      slowest: 200,
      count: 2,
    });
    expect(computeStats([300, Number.NaN, 100])).toEqual({
      average: 200,
      fastest: 100,
      slowest: 300,
      count: 2,
    });
  });

  it('rates averages at every threshold boundary', () => {
    expect(rateAverage(0).id).toBe('lightning');
    expect(rateAverage(199).id).toBe('lightning');
    expect(rateAverage(200).id).toBe('excellent');
    expect(rateAverage(250).id).toBe('excellent');
    expect(rateAverage(251).id).toBe('good');
    expect(rateAverage(320).id).toBe('good');
    expect(rateAverage(321).id).toBe('steady');
    expect(rateAverage(450).id).toBe('steady');
    expect(rateAverage(451).id).toBe('slow');
    expect(rateAverage(Number.NaN).id).toBe('slow');
    expect(rateAverage(-1).id).toBe('slow');
    for (const rating of RATINGS) {
      expect(rating.label.length).toBeGreaterThan(0);
      expect(rating.blurb.length).toBeGreaterThan(0);
    }
  });

  it('sanitizes persisted best averages from corrupt data', () => {
    expect(sanitizeBestAverage(null)).toBeNull();
    expect(sanitizeBestAverage(undefined)).toBeNull();
    expect(sanitizeBestAverage('oops')).toBeNull();
    expect(sanitizeBestAverage(Number.NaN)).toBeNull();
    expect(sanitizeBestAverage(Number.POSITIVE_INFINITY)).toBeNull();
    expect(sanitizeBestAverage(-20)).toBeNull();
    expect(sanitizeBestAverage(0)).toBeNull();
    expect(sanitizeBestAverage(MAX_BEST_AVERAGE_MS + 1)).toBeNull();
    expect(sanitizeBestAverage(231.6)).toBe(232);
    expect(sanitizeBestAverage(MAX_BEST_AVERAGE_MS)).toBe(MAX_BEST_AVERAGE_MS);
    expect(sanitizeBestAverage({ average: 244.4 })).toBe(244);
    expect(sanitizeBestAverage({ average: 'x' })).toBeNull();
    expect(sanitizeBestAverage([200])).toBeNull();
  });

  it('evaluates new bests without treating equal results as records', () => {
    expect(evaluateBest(null, 230)).toEqual({ best: 230, isNewBest: true });
    expect(evaluateBest(undefined, 230)).toEqual({ best: 230, isNewBest: true });
    expect(evaluateBest(230, 229)).toEqual({ best: 229, isNewBest: true });
    expect(evaluateBest(230, 230)).toEqual({ best: 230, isNewBest: false });
    expect(evaluateBest(230, 260)).toEqual({ best: 230, isNewBest: false });
    expect(evaluateBest('bad', 200)).toEqual({ best: 200, isNewBest: true });
    expect(evaluateBest(200, 0)).toEqual({ best: 200, isNewBest: false });
    expect(evaluateBest(200, Number.NaN)).toEqual({ best: 200, isNewBest: false });
    expect(evaluateBest(null, 0)).toEqual({ best: null, isNewBest: false });
  });
});
