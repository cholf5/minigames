import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_MODE,
  DIFFICULTIES,
  MODES,
  PAD_COUNT,
  PAD_KEY_HINTS,
  PAD_NAMES,
  SimonEngine,
  evaluateRun,
  getBest,
  getDifficulty,
  isDifficultyId,
  isModeId,
  sanitizeBestTable,
  withBest,
  type ModeId,
} from './engine';

/** rng that replays queued values, then keeps returning `fallback`. */
function queuedRng(queue: number[], fallback = 0.5): () => number {
  let index = 0;
  return () => (index < queue.length ? queue[index++]! : fallback);
}

/** Runs the engine from `startRun()` through playback to the input phase without timers. */
function toInput(engine: SimonEngine): void {
  engine.startRun();
  engine.startPlayback();
  for (let index = 0; index < engine.length; index += 1) {
    engine.showStep(index);
    engine.endStep();
  }
  engine.startInput();
}

/** Presses every expected pad of the current sequence once. */
function completeRound(engine: SimonEngine): void {
  while (engine.phase === 'input') {
    const expected = engine.expected;
    if (expected === null) throw new Error('No expected pad');
    engine.press(expected);
  }
}

describe('simon-sequence configuration', () => {
  it('defines four pads with names and key hints', () => {
    expect(PAD_COUNT).toBe(4);
    expect(PAD_NAMES).toHaveLength(4);
    expect(PAD_KEY_HINTS).toHaveLength(4);
    expect(new Set(PAD_NAMES).size).toBe(4);
  });

  it('defines three difficulties ordered from slowest to fastest', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    for (const item of DIFFICULTIES) {
      expect(item.startLength).toBeGreaterThanOrEqual(2);
      expect(item.baseStepMs).toBeGreaterThan(item.minStepMs);
      expect(item.minStepMs).toBeGreaterThan(100);
      expect(item.speedUpMs).toBeGreaterThan(0);
      expect(item.scoreFactor).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(DIFFICULTIES[0]!.baseStepMs).toBeGreaterThan(DIFFICULTIES[1]!.baseStepMs);
    expect(DIFFICULTIES[1]!.baseStepMs).toBeGreaterThan(DIFFICULTIES[2]!.baseStepMs);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(getDifficulty('hard').startLength).toBe(4);
  });

  it('validates difficulty and mode ids', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('nope')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(MODES.map((mode) => mode.id)).toEqual(['forward', 'reverse']);
    expect(DEFAULT_MODE).toBe('forward');
    expect(isModeId('reverse')).toBe(true);
    expect(isModeId('sideways')).toBe(false);
    expect(() => getDifficulty('impossible' as never)).toThrow();
  });
});

describe('simon-sequence generation', () => {
  it('builds a start sequence from the injected rng', () => {
    const engine = new SimonEngine({ difficulty: 'normal', rng: queuedRng([0, 0, 0]) });
    engine.startRun();
    expect(engine.length).toBe(3);
    expect(engine.sequence).toEqual([0, 1, 0]);
    expect(engine.sequence.every((pad) => pad >= 0 && pad < PAD_COUNT)).toBe(true);
  });

  it('never lights the same pad twice in a row', () => {
    const engine = new SimonEngine({ difficulty: 'hard', rng: () => 0.72 });
    engine.startRun();
    for (let index = 1; index < engine.length; index += 1) {
      expect(engine.sequence[index]).not.toBe(engine.sequence[index - 1]);
    }
  });

  it('clamps out-of-range rng values into valid pads', () => {
    const high = new SimonEngine({ difficulty: 'normal', rng: () => 1 });
    high.startRun();
    expect(high.sequence).toEqual([3, 0, 3]);

    const low = new SimonEngine({ difficulty: 'normal', rng: () => -5 });
    low.startRun();
    expect(low.sequence).toEqual([0, 1, 0]);

    const broken = new SimonEngine({ difficulty: 'normal', rng: () => Number.NaN });
    broken.startRun();
    expect(broken.sequence).toEqual([0, 1, 0]);
  });

  it('produces a valid sequence for every difficulty and seeded rng', () => {
    for (const difficulty of DIFFICULTIES) {
      const engine = new SimonEngine({
        difficulty: difficulty.id,
        rng: mulberry32(difficulty.startLength * 17),
      });
      engine.startRun();
      expect(engine.length).toBe(difficulty.startLength);
      expect(engine.sequence.every((pad) => Number.isInteger(pad) && pad >= 0)).toBe(true);
    }
  });
});

describe('simon-sequence run state', () => {
  it('starts a run in the showing phase with clean counters', () => {
    const engine = new SimonEngine({ rng: queuedRng([0]) });
    expect(engine.phase).toBe('idle');
    engine.startRun();
    expect(engine.phase).toBe('showing');
    expect(engine.round).toBe(1);
    expect(engine.score).toBe(0);
    expect(engine.completedRounds).toBe(0);
    expect(engine.bestLength).toBe(0);
    expect(engine.inputIndex).toBe(0);
    expect(engine.paused).toBe(false);
    expect(engine.litPad).toBeNull();
  });

  it('lights pads one at a time only during playback', () => {
    const engine = new SimonEngine({ rng: queuedRng([0, 0.5, 0.9]) });
    engine.startRun();
    expect(engine.startPlayback()).toBe(3);

    expect(engine.showStep(0)).toBe(engine.sequence[0]);
    expect(engine.litPad).toBe(engine.sequence[0]);
    engine.endStep();
    expect(engine.litPad).toBeNull();
    expect(engine.showStep(-1)).toBeNull();
    expect(engine.showStep(3)).toBeNull();

    for (let index = 0; index < engine.length; index += 1) engine.showStep(index);
    expect(engine.startInput()).toBe(true);
    expect(engine.phase).toBe('input');
    expect(engine.inputIndex).toBe(0);
    expect(engine.showStep(0)).toBeNull();
    expect(engine.startInput()).toBe(false);
  });

  it('accepts input only after playback finished', () => {
    const engine = new SimonEngine({ rng: queuedRng([0]) });
    const pad = engine.sequence[0] ?? 0;
    expect(engine.press(pad)).toEqual({ kind: 'ignored', reason: 'idle' });

    engine.startRun();
    expect(engine.press(pad)).toEqual({ kind: 'ignored', reason: 'showing' });

    engine.startPlayback();
    expect(engine.startInput()).toBe(true);
    expect(engine.press(-1)).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.press(9)).toEqual({ kind: 'ignored', reason: 'invalid' });
  });

  it('resets the run back to the start screen', () => {
    const engine = new SimonEngine({ rng: queuedRng([0]) });
    toInput(engine);
    completeRound(engine);
    engine.reset();
    expect(engine.phase).toBe('idle');
    expect(engine.sequence).toEqual([]);
    expect(engine.round).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.bestLength).toBe(0);
    expect(engine.completedRounds).toBe(0);
    expect(engine.paused).toBe(false);
  });

  it('switches difficulty and mode by resetting the run', () => {
    const engine = new SimonEngine({ rng: queuedRng([0]) });
    engine.startRun();
    expect(engine.setDifficulty('easy')).toBe(true);
    expect(engine.phase).toBe('idle');
    expect(engine.difficulty.id).toBe('easy');
    expect(engine.setDifficulty('easy')).toBe(false);
    expect(engine.setMode('reverse')).toBe(true);
    expect(engine.mode).toBe('reverse');
    expect(engine.phase).toBe('idle');
    expect(engine.setMode('reverse')).toBe(false);
  });
});

describe('simon-sequence input', () => {
  it('reports progress until the whole sequence is reproduced', () => {
    const engine = new SimonEngine({ difficulty: 'hard', rng: queuedRng([0, 0.5, 0.75, 1]) });
    toInput(engine);
    const total = engine.length;

    const results = [];
    for (let step = 0; step < total; step += 1) {
      const expected = engine.expected;
      if (expected === null) throw new Error('missing expected pad');
      results.push(engine.press(expected));
    }

    for (let step = 0; step < total - 1; step += 1) {
      expect(results[step]).toEqual({
        kind: 'progress',
        index: step,
        total,
        remaining: total - step - 1,
      });
    }
    expect(results[total - 1]).toEqual({
      kind: 'round-complete',
      completedRound: 1,
      completedLength: total,
      nextLength: total + 1,
      gained: total * 10 * getDifficulty('hard').scoreFactor,
      score: total * 10 * getDifficulty('hard').scoreFactor,
    });
  });

  it('grows the sequence and returns to playback after a completed round', () => {
    const engine = new SimonEngine({ difficulty: 'easy', rng: mulberry32(7) });
    toInput(engine);
    const firstSequence = [...engine.sequence];
    const firstLength = engine.length;

    completeRound(engine);

    expect(engine.phase).toBe('showing');
    expect(engine.round).toBe(2);
    expect(engine.length).toBe(firstLength + 1);
    expect(engine.sequence.slice(0, firstLength)).toEqual(firstSequence);
    expect(engine.sequence[firstLength]).not.toBe(firstSequence[firstLength - 1]);
    expect(engine.completedRounds).toBe(1);
    expect(engine.bestLength).toBe(firstLength);
    expect(engine.score).toBe(firstLength * 10 * getDifficulty('easy').scoreFactor);
    expect(engine.inputIndex).toBe(0);
  });

  it('ends the run on a wrong pad and locks further input', () => {
    const engine = new SimonEngine({ difficulty: 'normal', rng: mulberry32(3) });
    toInput(engine);
    const expected = engine.expected;
    if (expected === null) throw new Error('missing expected pad');
    const wrong = (expected + 1) % PAD_COUNT;

    const result = engine.press(wrong);
    expect(result).toEqual({
      kind: 'wrong',
      expected,
      actual: wrong,
      correctSteps: 0,
      sequenceLength: engine.length,
      score: 0,
    });
    expect(engine.phase).toBe('over');
    expect(engine.press(expected)).toEqual({ kind: 'ignored', reason: 'over' });
    expect(engine.litPad).toBeNull();
  });

  it('records how many steps were correct before a mid-sequence mistake', () => {
    const engine = new SimonEngine({ difficulty: 'hard', rng: mulberry32(11) });
    toInput(engine);
    const first = engine.expected;
    if (first === null) throw new Error('missing expected pad');
    engine.press(first);
    const second = engine.expected;
    if (second === null) throw new Error('missing expected pad');
    const wrong = (second + 2) % PAD_COUNT;

    const result = engine.press(wrong);
    expect(result.kind).toBe('wrong');
    if (result.kind !== 'wrong') return;
    expect(result.correctSteps).toBe(1);
    expect(result.expected).toBe(second);
    expect(engine.bestLength).toBe(0);
  });

  it('keeps the best completed length separate from the failed sequence', () => {
    const engine = new SimonEngine({ difficulty: 'easy', rng: mulberry32(5) });
    toInput(engine);
    completeRound(engine);
    expect(engine.bestLength).toBe(getDifficulty('easy').startLength);

    // Play the next (longer) round but fail on its first pad.
    engine.startPlayback();
    engine.startInput();
    const expected = engine.expected;
    if (expected === null) throw new Error('missing expected pad');
    engine.press((expected + 1) % PAD_COUNT);
    expect(engine.phase).toBe('over');
    expect(engine.bestLength).toBe(getDifficulty('easy').startLength);
  });

  it('requires reversed input in reverse mode', () => {
    const engine = new SimonEngine({
      difficulty: 'normal',
      mode: 'reverse',
      rng: queuedRng([0, 0.5, 0.75]),
    });
    toInput(engine);
    expect(engine.sequence).toEqual([0, 2, 3]);
    expect(engine.expectedAt(0)).toBe(3);
    expect(engine.expectedAt(2)).toBe(0);
    expect(engine.expected).toBe(3);

    // Playing the sequence forwards fails immediately.
    const forward = new SimonEngine({
      difficulty: 'normal',
      mode: 'reverse',
      rng: queuedRng([0, 0.5, 0.75]),
    });
    toInput(forward);
    expect(forward.press(0).kind).toBe('wrong');

    for (const pad of [3, 2, 0]) {
      const result = engine.press(pad);
      expect(result.kind === 'progress' || result.kind === 'round-complete').toBe(true);
    }
    expect(engine.score).toBe(3 * 10 * getDifficulty('normal').scoreFactor);
  });

  it('replays the sequence from the input phase only', () => {
    const engine = new SimonEngine({ rng: mulberry32(9) });
    toInput(engine);
    const expected = engine.expected;
    if (expected === null) throw new Error('missing expected pad');
    engine.press(expected);
    expect(engine.inputIndex).toBe(1);

    expect(engine.replay()).toBe(true);
    expect(engine.phase).toBe('showing');
    expect(engine.inputIndex).toBe(0);
    expect(engine.replay()).toBe(false);

    engine.startInput();
    expect(engine.phase).toBe('input');
  });
});

describe('simon-sequence timing', () => {
  it('speeds up every round down to the difficulty floor', () => {
    const easy = new SimonEngine({ difficulty: 'easy', rng: () => 0.1 });
    easy.startRun();
    const first = easy.stepMs;
    expect(first).toBe(getDifficulty('easy').baseStepMs);
    easy.round = 2;
    expect(easy.stepMs).toBe(getDifficulty('easy').baseStepMs - getDifficulty('easy').speedUpMs);
    easy.round = 500;
    expect(easy.stepMs).toBe(getDifficulty('easy').minStepMs);
    expect(easy.litMs).toBeGreaterThan(0);
    expect(easy.litMs).toBeLessThan(easy.stepMs);
  });

  it('uses round 1 timing before a run starts', () => {
    const engine = new SimonEngine({ difficulty: 'hard' });
    expect(engine.stepMs).toBe(getDifficulty('hard').baseStepMs);
    expect(engine.litMs).toBeLessThan(getDifficulty('hard').baseStepMs);
  });

  it('is slower on easy than hard at the same round', () => {
    const easy = new SimonEngine({ difficulty: 'easy' });
    const hard = new SimonEngine({ difficulty: 'hard' });
    easy.round = 5;
    hard.round = 5;
    expect(easy.stepMs).toBeGreaterThan(hard.stepMs);
  });
});

describe('simon-sequence pause', () => {
  it('freezes playback and input while paused', () => {
    const engine = new SimonEngine({ rng: mulberry32(4) });
    engine.startRun();
    engine.startPlayback();
    expect(engine.showStep(0)).not.toBeNull();
    expect(engine.pause()).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.litPad).toBeNull();
    expect(engine.showStep(1)).toBeNull();

    expect(engine.resume()).toBe(true);
    expect(engine.paused).toBe(false);
    expect(engine.showStep(0)).not.toBeNull();
  });

  it('keeps input progress across pause/resume and rejects presses while paused', () => {
    const engine = new SimonEngine({ difficulty: 'hard', rng: mulberry32(12) });
    toInput(engine);
    const first = engine.expected;
    if (first === null) throw new Error('missing expected pad');
    engine.press(first);

    expect(engine.pause()).toBe(true);
    expect(engine.press(first)).toEqual({ kind: 'ignored', reason: 'paused' });
    expect(engine.startPlayback()).toBe(0);
    expect(engine.replay()).toBe(false);
    expect(engine.startInput()).toBe(false);

    expect(engine.resume()).toBe(true);
    expect(engine.inputIndex).toBe(1);
    expect(engine.phase).toBe('input');
  });

  it('does not pause before a run or after it ends', () => {
    const engine = new SimonEngine({ rng: mulberry32(2) });
    expect(engine.pause()).toBe(false);
    toInput(engine);
    const expected = engine.expected;
    if (expected === null) throw new Error('missing expected pad');
    engine.press((expected + 1) % PAD_COUNT);
    expect(engine.phase).toBe('over');
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
  });

  it('starts a run unpaused after a paused idle state cannot occur', () => {
    const engine = new SimonEngine({ rng: mulberry32(1) });
    engine.startRun();
    engine.pause();
    engine.startRun();
    expect(engine.paused).toBe(false);
    expect(engine.phase).toBe('showing');
  });
});

describe('simon-sequence best records', () => {
  it('sanitizes stored best tables', () => {
    expect(sanitizeBestTable(null)).toEqual({});
    expect(sanitizeBestTable('nope')).toEqual({});
    expect(sanitizeBestTable([1, 2])).toEqual({});

    const table = sanitizeBestTable({
      normal: {
        forward: { bestLength: 7, bestScore: 456 },
        reverse: { bestLength: 3.9, bestScore: -2 },
        sideways: { bestLength: 99, bestScore: 99 },
      },
      hard: { forward: { bestLength: '9', bestScore: 100 } },
      impossible: { forward: { bestLength: 5, bestScore: 5 } },
    });

    expect(table).toEqual({
      normal: { forward: { bestLength: 7, bestScore: 456 } },
    });
  });

  it('reads and immutably writes one best entry', () => {
    const empty = sanitizeBestTable({});
    const next = withBest(empty, 'easy', 'reverse', { bestLength: 5, bestScore: 120 });
    expect(getBest(empty, 'easy', 'reverse')).toBeUndefined();
    expect(getBest(next, 'easy', 'reverse')).toEqual({ bestLength: 5, bestScore: 120 });
    expect(getBest(next, 'easy', 'forward')).toBeUndefined();
    expect(getBest(next, 'hard', 'reverse')).toBeUndefined();

    const twice = withBest(next, 'easy', 'reverse', { bestLength: 6, bestScore: 150 });
    expect(getBest(twice, 'easy', 'reverse')).toEqual({ bestLength: 6, bestScore: 150 });
    expect(getBest(next, 'easy', 'reverse')).toEqual({ bestLength: 5, bestScore: 120 });
  });

  it('evaluates runs against the previous record', () => {
    const first = evaluateRun(undefined, { length: 4, score: 160 });
    expect(first).toEqual({
      record: { bestLength: 4, bestScore: 160 },
      newBestLength: true,
      newBestScore: true,
    });

    const tie = evaluateRun(first.record, { length: 4, score: 160 });
    expect(tie.newBestLength).toBe(false);
    expect(tie.newBestScore).toBe(false);
    expect(tie.record).toEqual({ bestLength: 4, bestScore: 160 });

    const mixed = evaluateRun(first.record, { length: 6, score: 100 });
    expect(mixed.newBestLength).toBe(true);
    expect(mixed.newBestScore).toBe(false);
    expect(mixed.record).toEqual({ bestLength: 6, bestScore: 160 });
  });

  it('never records an empty run', () => {
    const result = evaluateRun(undefined, { length: 0, score: 0 });
    expect(result.newBestLength).toBe(false);
    expect(result.newBestScore).toBe(false);
    expect(result.record).toEqual({ bestLength: 0, bestScore: 0 });
  });

  it('floors fractional and guards non-finite run values', () => {
    const result = evaluateRun(undefined, {
      length: Number.NaN,
      score: Number.POSITIVE_INFINITY,
    });
    expect(result.record).toEqual({ bestLength: 0, bestScore: 0 });
    expect(result.newBestLength).toBe(false);

    const floored = evaluateRun(undefined, { length: 5.9, score: 88.2 });
    expect(floored.record).toEqual({ bestLength: 5, bestScore: 88 });
  });

  it('stores scores per difficulty and per mode', () => {
    let table = sanitizeBestTable({});
    table = withBest(table, 'easy', 'forward', { bestLength: 4, bestScore: 40 });
    table = withBest(table, 'hard', 'forward', { bestLength: 6, bestScore: 360 });
    table = withBest(table, 'hard', 'reverse', { bestLength: 5, bestScore: 300 });

    expect(getBest(table, 'easy', 'forward')?.bestLength).toBe(4);
    expect(getBest(table, 'hard', 'forward')?.bestScore).toBe(360);
    expect(getBest(table, 'hard', 'reverse')?.bestLength).toBe(5);
    expect(getBest(table, 'normal', 'reverse')).toBeUndefined();
  });
});

describe('simon-sequence scoring', () => {
  it('scales the gain with length and difficulty factor', () => {
    for (const difficulty of DIFFICULTIES) {
      const engine = new SimonEngine({ difficulty: difficulty.id, rng: mulberry32(21) });
      toInput(engine);
      const length = engine.length;
      const gained = length * 10 * difficulty.scoreFactor;
      const result = engine.press(engine.expected!);
      if (length === 1) {
        expect(result).toMatchObject({ kind: 'round-complete', gained, score: gained });
      } else {
        expect(engine.score).toBe(0);
        while (engine.phase === 'input') engine.press(engine.expected!);
        expect(engine.phase).toBe('showing');
      }
      expect(engine.score).toBe(length * 10 * difficulty.scoreFactor);
    }
  });

  it('accumulates score across completed rounds', () => {
    const engine = new SimonEngine({ difficulty: 'normal', rng: mulberry32(33) });
    toInput(engine);
    completeRound(engine);
    const firstGain = 3 * 10 * 2;
    expect(engine.score).toBe(firstGain);

    engine.startPlayback();
    engine.startInput();
    completeRound(engine);
    const secondGain = 4 * 10 * 2;
    expect(engine.score).toBe(firstGain + secondGain);
    expect(engine.completedRounds).toBe(2);
    expect(engine.bestLength).toBe(4);
    expect(engine.round).toBe(3);
    expect(engine.length).toBe(5);
  });
});

describe('simon-sequence mode typing', () => {
  it('exposes only the supported mode ids', () => {
    const ids: ModeId[] = MODES.map((mode) => mode.id);
    expect(ids).toEqual(['forward', 'reverse']);
    expect(isModeId(ids[0])).toBe(true);
  });
});
