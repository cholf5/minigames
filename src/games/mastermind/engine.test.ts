import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  EMPTY_STATS,
  MastermindEngine,
  computeFeedback,
  evaluateRun,
  formatTime,
  generateSecret,
  getDifficulty,
  getStatsFor,
  isDifficultyId,
  sanitizeDifficulty,
  sanitizeStats,
  type DifficultyId,
  type DifficultyStats,
} from './engine';

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

/** Returns rng values from the given script in order, then 0. */
function scripted(values: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    index += 1;
    return value ?? 0;
  };
}

/** Places a full guess into the engine draft using selectSlot + placeColor. */
function fillDraft(engine: MastermindEngine, guess: readonly number[]): void {
  for (let index = 0; index < guess.length; index += 1) {
    engine.selectSlot(index);
    engine.placeColor(guess[index]!);
  }
}

describe('difficulties', () => {
  it('exposes three balanced modes', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((def) => def.id)).toEqual([...DIFFICULTY_IDS]);
    expect(DEFAULT_DIFFICULTY).toBe('normal');

    const easy = getDifficulty('easy');
    expect(easy).toMatchObject({ slots: 4, colors: 5, maxGuesses: 10, hints: 2 });
    const normal = getDifficulty('normal');
    expect(normal).toMatchObject({ slots: 4, colors: 6, maxGuesses: 10, hints: 2 });
    const hard = getDifficulty('hard');
    expect(hard).toMatchObject({ slots: 5, colors: 8, maxGuesses: 12, hints: 1 });

    for (const def of DIFFICULTIES) {
      expect(def.label.trim().length).toBeGreaterThan(0);
      expect(def.blurb.trim().length).toBeGreaterThan(0);
      expect(def.colors).toBeGreaterThanOrEqual(def.slots);
      expect(def.maxGuesses).toBeGreaterThan(def.slots);
      expect(def.hints).toBeGreaterThan(0);
    }
  });

  it('validates difficulty ids strictly', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('normal')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('expert')).toBe(false);
    expect(isDifficultyId('EASY')).toBe(false);
    expect(isDifficultyId('')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(4)).toBe(false);
  });

  it('throws for an unknown difficulty', () => {
    expect(() => getDifficulty('nightmare' as DifficultyId)).toThrow();
  });

  it('sanitizes persisted difficulty values', () => {
    expect(sanitizeDifficulty('easy')).toBe('easy');
    expect(sanitizeDifficulty('hard')).toBe('hard');
    expect(sanitizeDifficulty('normal')).toBe('normal');
    expect(sanitizeDifficulty('expert')).toBe('normal');
    expect(sanitizeDifficulty(null)).toBe('normal');
    expect(sanitizeDifficulty(undefined)).toBe('normal');
    expect(sanitizeDifficulty(['easy'])).toBe('normal');
    expect(sanitizeDifficulty({ id: 'easy' })).toBe('normal');
  });
});

describe('generateSecret', () => {
  it('produces the requested number of colors inside the palette', () => {
    for (const def of DIFFICULTIES) {
      for (let seed = 1; seed <= 20; seed += 1) {
        const secret = generateSecret(def.slots, def.colors, seeded(seed));
        expect(secret).toHaveLength(def.slots);
        for (const color of secret) {
          expect(Number.isInteger(color)).toBe(true);
          expect(color).toBeGreaterThanOrEqual(0);
          expect(color).toBeLessThan(def.colors);
        }
      }
    }
  });

  it('is deterministic for a fixed random source', () => {
    expect(generateSecret(4, 6, seeded(42))).toEqual(generateSecret(4, 6, seeded(42)));
    expect(generateSecret(5, 8, seeded(7))).toEqual(generateSecret(5, 8, seeded(7)));
  });

  it('allows repeated colors when the random source is constant', () => {
    expect(generateSecret(4, 6, () => 0)).toEqual([0, 0, 0, 0]);
    expect(generateSecret(4, 6, () => 0.5)).toEqual([3, 3, 3, 3]);
    expect(generateSecret(5, 8, () => 0.9999999)).toEqual([7, 7, 7, 7, 7]);
  });

  it('clamps out-of-range or invalid random values', () => {
    expect(generateSecret(3, 5, () => 1)).toEqual([4, 4, 4]);
    expect(generateSecret(3, 5, () => 9)).toEqual([4, 4, 4]);
    expect(generateSecret(3, 5, () => -3)).toEqual([0, 0, 0]);
    expect(generateSecret(3, 5, () => Number.NaN)).toEqual([0, 0, 0]);
    expect(generateSecret(3, 5, () => Number.POSITIVE_INFINITY)).toEqual([0, 0, 0]);
  });

  it('rejects invalid slot and color counts', () => {
    for (const slots of [0, -1, 1.5, 13, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => generateSecret(slots, 6, seeded(1))).toThrow();
    }
    for (const colors of [0, -1, 2.5, 17, Number.NaN]) {
      expect(() => generateSecret(4, colors, seeded(1))).toThrow();
    }
  });
});

describe('computeFeedback', () => {
  it('counts exact positions as black pegs', () => {
    expect(computeFeedback([0, 1, 2, 3], [0, 1, 2, 3])).toEqual({ black: 4, white: 0 });
    expect(computeFeedback([4, 4, 4, 4, 4], [4, 4, 4, 4, 4])).toEqual({ black: 5, white: 0 });
  });

  it('counts right colors in wrong positions as white pegs', () => {
    expect(computeFeedback([0, 1, 2, 3], [3, 2, 1, 0])).toEqual({ black: 0, white: 4 });
    expect(computeFeedback([0, 1, 2, 3], [2, 3, 0, 1])).toEqual({ black: 0, white: 4 });
  });

  it('returns zero pegs when nothing matches', () => {
    expect(computeFeedback([0, 1, 2, 3], [4, 5, 4, 5])).toEqual({ black: 0, white: 0 });
    expect(computeFeedback([0, 0, 0, 0], [1, 1, 1, 1])).toEqual({ black: 0, white: 0 });
  });

  it('combines black and white pegs', () => {
    expect(computeFeedback([0, 1, 2, 3], [0, 2, 4, 5])).toEqual({ black: 1, white: 1 });
    expect(computeFeedback([0, 1, 2, 3], [0, 1, 3, 2])).toEqual({ black: 2, white: 2 });
    expect(computeFeedback([0, 0, 1], [1, 0, 0])).toEqual({ black: 1, white: 2 });
  });

  it('handles repeated colors without double counting', () => {
    // Secret has four 0s, guess has two 0s (two already exact) and two 1s.
    expect(computeFeedback([0, 0, 0, 0], [0, 1, 1, 0])).toEqual({ black: 2, white: 0 });
    // Secret has one 0, guess has four 0s: only one can match.
    expect(computeFeedback([0, 1, 2, 3], [0, 0, 0, 0])).toEqual({ black: 1, white: 0 });
    // Two 0s and two 1s swapped.
    expect(computeFeedback([0, 0, 1, 1], [1, 1, 0, 0])).toEqual({ black: 0, white: 4 });
    // Two 2s in the secret and two 2s in the guess.
    expect(computeFeedback([1, 2, 2, 3], [3, 2, 1, 2])).toEqual({ black: 1, white: 3 });
    expect(computeFeedback([1, 2, 2, 3], [2, 2, 1, 3])).toEqual({ black: 2, white: 2 });
    // Exact matches consume shared colors before whites are counted.
    expect(computeFeedback([0, 0, 1, 2], [0, 1, 0, 1])).toEqual({ black: 1, white: 2 });
    // Guess has more duplicates than the secret.
    expect(computeFeedback([0, 1, 2, 3], [0, 0, 1, 1])).toEqual({ black: 1, white: 1 });
    // Secret has more duplicates than the guess.
    expect(computeFeedback([0, 0, 1, 1], [0, 1, 1, 2])).toEqual({ black: 2, white: 1 });
    expect(computeFeedback([0, 0, 0, 1], [0, 1, 1, 1])).toEqual({ black: 2, white: 0 });
  });

  it('never reports more pegs than slots and respects multiset overlap', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const rng = seeded(seed);
      const slots = 4;
      const colors = 5;
      const secret = generateSecret(slots, colors, rng);
      const guess = generateSecret(slots, colors, rng);
      const feedback = computeFeedback(secret, guess, colors);
      expect(feedback.black).toBeGreaterThanOrEqual(0);
      expect(feedback.white).toBeGreaterThanOrEqual(0);
      expect(feedback.black + feedback.white).toBeLessThanOrEqual(slots);

      let common = 0;
      for (let color = 0; color < colors; color += 1) {
        const secretCount = secret.filter((value) => value === color).length;
        const guessCount = guess.filter((value) => value === color).length;
        common += Math.min(secretCount, guessCount);
      }
      expect(feedback.black + feedback.white).toBe(common);
      expect(feedback.black).toBe(
        secret.reduce((count, value, index) => count + (value === guess[index] ? 1 : 0), 0),
      );
    }
  });

  it('validates inputs', () => {
    expect(() => computeFeedback([0, 1, 2], [0, 1])).toThrow();
    expect(() => computeFeedback([], [])).toThrow();
    expect(() => computeFeedback([0, -1], [0, 1])).toThrow();
    expect(() => computeFeedback([0, 1.5], [0, 1])).toThrow();
    expect(() => computeFeedback([0, 1], [0, 2], 2)).toThrow();
    expect(() => computeFeedback([0, 2], [0, 1], 2)).toThrow();
    expect(() => computeFeedback([0, 1], [0, 1], 0)).toThrow();
    expect(() => computeFeedback([0, 1], [0, 1], 2.5)).toThrow();
    expect(() => computeFeedback(0 as unknown as number[], [0])).toThrow();
    expect(computeFeedback([0, 1], [1, 0], 2)).toEqual({ black: 0, white: 2 });
  });
});

describe('MastermindEngine draft editing', () => {
  it('starts with an empty draft and default difficulty', () => {
    const engine = new MastermindEngine({ rng: seeded(1) });
    expect(engine.difficulty).toBe('normal');
    expect(engine.slots).toBe(4);
    expect(engine.colors).toBe(6);
    expect(engine.maxGuesses).toBe(10);
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.filled).toBe(0);
    expect(engine.complete).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.status).toBe('playing');
    expect(engine.attempts).toBe(0);
    expect(engine.attemptsLeft).toBe(10);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hintsLeft).toBe(2);
    expect(engine.secret).toHaveLength(4);
    expect(engine.paused).toBe(false);
    expect(engine.finished).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
  });

  it('falls back to default difficulty for invalid constructor options', () => {
    const engine = new MastermindEngine({
      difficulty: 'nightmare' as DifficultyId,
      rng: seeded(2),
    });
    expect(engine.difficulty).toBe('normal');
  });

  it('fills slots left to right and moves the cursor', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    expect(engine.placeColor(2)).toBe(true);
    expect(engine.draft).toEqual([2, null, null, null]);
    expect(engine.cursor).toBe(1);
    expect(engine.filled).toBe(1);
    expect(engine.placeColor(1)).toBe(true);
    expect(engine.placeColor(4)).toBe(true);
    expect(engine.placeColor(5)).toBe(true);
    expect(engine.draft).toEqual([2, 1, 4, 5]);
    expect(engine.cursor).toBe(3);
    expect(engine.filled).toBe(4);
    expect(engine.complete).toBe(true);
  });

  it('overwrites the selected slot and advances from there', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    expect(engine.placeColor(2)).toBe(true);
    expect(engine.selectSlot(0)).toBe(true);
    expect(engine.placeColor(4)).toBe(true);
    expect(engine.draft).toEqual([4, null, null, null]);
    expect(engine.cursor).toBe(1);

    fillDraft(engine, [0, 1, 2, 3]);
    expect(engine.selectSlot(1)).toBe(true);
    expect(engine.placeColor(5)).toBe(true);
    expect(engine.draft).toEqual([0, 5, 2, 3]);
    expect(engine.cursor).toBe(2);
  });

  it('rejects invalid colors and slots without changing state', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    for (const bad of [-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(engine.placeColor(bad)).toBe(false);
    }
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.canUndo).toBe(false);

    for (const bad of [-1, 4, 1.5, Number.NaN]) {
      expect(engine.selectSlot(bad)).toBe(false);
    }
    expect(engine.cursor).toBe(0);

    expect(engine.moveCursor(Number.NaN)).toBe(false);
    expect(engine.moveCursor(1.5)).toBe(false);
    expect(engine.cursor).toBe(0);
  });

  it('moves the cursor with clamping', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    expect(engine.moveCursor(1)).toBe(true);
    expect(engine.cursor).toBe(1);
    expect(engine.moveCursor(10)).toBe(true);
    expect(engine.cursor).toBe(3);
    expect(engine.moveCursor(-10)).toBe(true);
    expect(engine.cursor).toBe(0);
  });

  it('clears a single slot and moves the cursor there', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    fillDraft(engine, [0, 1, 2, 3]);
    expect(engine.clearSlot(2)).toBe(true);
    expect(engine.draft).toEqual([0, 1, null, 3]);
    expect(engine.cursor).toBe(2);
    // Clearing the same empty slot is a no-op.
    expect(engine.clearSlot()).toBe(false);
    expect(engine.clearSlot(-1)).toBe(false);
    expect(engine.clearSlot(9)).toBe(false);
    expect(engine.clearSlot(1.5)).toBe(false);
    // Default clears the cursor slot.
    expect(engine.clearSlot()).toBe(false);
    expect(engine.selectSlot(0)).toBe(true);
    expect(engine.clearSlot()).toBe(true);
    expect(engine.draft).toEqual([null, 1, null, 3]);
  });

  it('clears the whole draft and can undo it', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    expect(engine.clearDraft()).toBe(false);
    fillDraft(engine, [0, 1, 2, 3]);
    expect(engine.cursor).toBe(3);
    expect(engine.clearDraft()).toBe(true);
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.filled).toBe(0);
    expect(engine.clearDraft()).toBe(false);
    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([0, 1, 2, 3]);
    expect(engine.cursor).toBe(3);
  });

  it('undoes every kind of edit step by step', () => {
    const engine = new MastermindEngine({ rng: seeded(3) });
    expect(engine.undo()).toBe(false);
    engine.placeColor(0);
    engine.placeColor(1);
    engine.selectSlot(0);
    engine.placeColor(4);
    engine.clearSlot(1);
    expect(engine.draft).toEqual([4, null, null, null]);
    expect(engine.cursor).toBe(1);

    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([4, 1, null, null]);
    expect(engine.cursor).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([0, 1, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([0, null, null, null]);
    expect(engine.cursor).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);
  });

  it('keeps undo history after clearing and overwriting', () => {
    const engine = new MastermindEngine({ rng: seeded(5) });
    fillDraft(engine, [0, 1, 2, 3]);
    engine.selectSlot(3);
    engine.placeColor(5);
    expect(engine.draft).toEqual([0, 1, 2, 5]);
    expect(engine.undo()).toBe(true);
    expect(engine.draft).toEqual([0, 1, 2, 3]);
  });
});

describe('MastermindEngine submit and outcomes', () => {
  it('rejects incomplete guesses without consuming attempts or starting the clock', () => {
    const engine = new MastermindEngine({ rng: scripted([0.1, 0.3, 0.5, 0.9]) });
    engine.placeColor(0);
    engine.placeColor(1);
    const outcome = engine.submit(1000);
    expect(outcome).toEqual({ kind: 'invalid', reason: 'incomplete' });
    expect(engine.attempts).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(9000)).toBe(0);
    expect(engine.draft).toEqual([0, 1, null, null]);
  });

  it('scores a guess, clears the draft and starts the timer', () => {
    // easy: 4 slots / 5 colors; secret = [0, 1, 2, 4]
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    expect(engine.secret).toEqual([0, 1, 2, 4]);
    fillDraft(engine, [0, 2, 1, 3]);
    const outcome = engine.submit(1000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.record).toEqual({
      index: 1,
      guess: [0, 2, 1, 3],
      feedback: { black: 1, white: 2 },
    });
    expect(outcome.attemptsLeft).toBe(9);
    expect(outcome.won).toBe(false);
    expect(outcome.lost).toBe(false);
    expect(outcome.elapsedMs).toBe(0);
    expect(engine.history).toHaveLength(1);
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.startedAt).toBe(1000);
    expect(engine.status).toBe('playing');

    // Second guess at 5000: elapsed from first submit.
    fillDraft(engine, [4, 4, 4, 3]);
    const second = engine.submit(5000);
    expect(second.kind).toBe('guess');
    if (second.kind !== 'guess') return;
    expect(second.record).toEqual({
      index: 2,
      guess: [4, 4, 4, 3],
      feedback: { black: 0, white: 1 },
    });
    expect(second.elapsedMs).toBe(4000);
    expect(second.attemptsLeft).toBe(8);
  });

  it('allows repeated identical guesses', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [4, 4, 4, 4]);
    const first = engine.submit(100);
    fillDraft(engine, [4, 4, 4, 4]);
    const second = engine.submit(200);
    expect(first.kind).toBe('guess');
    expect(second.kind).toBe('guess');
    if (first.kind !== 'guess' || second.kind !== 'guess') return;
    expect(second.record.index).toBe(2);
    expect(second.record.feedback).toEqual(first.record.feedback);
    expect(engine.attempts).toBe(2);
  });

  it('wins when every slot is exact', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [0, 1, 2, 3]);
    engine.submit(2000);
    fillDraft(engine, [0, 1, 2, 4]);
    const outcome = engine.submit(6500);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.record.feedback).toEqual({ black: 4, white: 0 });
    expect(outcome.won).toBe(true);
    expect(outcome.lost).toBe(false);
    expect(outcome.attemptsLeft).toBe(8);
    expect(outcome.elapsedMs).toBe(4500);
    expect(engine.status).toBe('won');
    expect(engine.finished).toBe(true);
    expect(engine.endedAt).toBe(6500);
    expect(engine.history).toHaveLength(2);

    // Further submissions are rejected and do not change the history.
    fillDraft(engine, [0, 1, 2, 4]);
    expect(engine.submit(9000)).toEqual({ kind: 'invalid', reason: 'finished' });
    expect(engine.history).toHaveLength(2);
    expect(engine.elapsed(99999)).toBe(4500);
  });

  it('wins when the final allowed guess is correct', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    const wrong = [4, 4, 4, 4];
    for (let index = 0; index < 9; index += 1) {
      fillDraft(engine, wrong);
      const outcome = engine.submit(index * 1000);
      expect(outcome.kind).toBe('guess');
      if (outcome.kind === 'guess') expect(outcome.lost).toBe(false);
    }
    expect(engine.attemptsLeft).toBe(1);
    fillDraft(engine, [0, 1, 2, 4]);
    const outcome = engine.submit(10000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.won).toBe(true);
    expect(outcome.lost).toBe(false);
    expect(outcome.attemptsLeft).toBe(0);
    expect(engine.status).toBe('won');
  });

  it('loses when guesses are exhausted and keeps the secret revealed', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    const wrong = [3, 3, 3, 3];
    for (let index = 1; index <= 10; index += 1) {
      fillDraft(engine, wrong);
      const outcome = engine.submit(index * 1000);
      expect(outcome.kind).toBe('guess');
      if (outcome.kind !== 'guess') return;
      expect(outcome.won).toBe(false);
      expect(outcome.record.index).toBe(index);
      expect(outcome.record.feedback).toEqual({ black: 0, white: 0 });
      expect(outcome.attemptsLeft).toBe(10 - index);
      expect(outcome.lost).toBe(index === 10);
      expect(engine.status).toBe(index === 10 ? 'lost' : 'playing');
    }
    expect(engine.finished).toBe(true);
    expect(engine.status).toBe('lost');
    expect(engine.attempts).toBe(10);
    expect(engine.attemptsLeft).toBe(0);
    expect(engine.secret).toEqual([0, 1, 2, 4]);
    expect(engine.endedAt).toBe(10000);
    expect(engine.submit(11000)).toEqual({ kind: 'invalid', reason: 'finished' });
  });

  it('rejects submissions while paused', () => {
    const engine = new MastermindEngine({ rng: seeded(9) });
    fillDraft(engine, [0, 1, 2, 3]);
    expect(engine.pause(1000)).toBe(true);
    expect(engine.submit(2000)).toEqual({ kind: 'invalid', reason: 'paused' });
    expect(engine.attempts).toBe(0);
    expect(engine.startedAt).toBeNull();
  });
});

describe('MastermindEngine pause and timer', () => {
  it('freezes elapsed time while paused and excludes paused intervals', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [4, 4, 4, 4]);
    engine.submit(1000);
    expect(engine.elapsed(3000)).toBe(2000);

    expect(engine.pause(3000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.pause(3500)).toBe(false);
    expect(engine.elapsed(4000)).toBe(2000);
    expect(engine.elapsed(9000)).toBe(2000);

    // Input is locked while paused.
    expect(engine.placeColor(0)).toBe(false);
    expect(engine.selectSlot(2)).toBe(false);
    expect(engine.moveCursor(1)).toBe(false);
    expect(engine.clearSlot()).toBe(false);
    expect(engine.clearDraft()).toBe(false);
    expect(engine.undo()).toBe(false);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.draft).toEqual([null, null, null, null]);

    expect(engine.resume(9000)).toBe(true);
    expect(engine.resume(9500)).toBe(false);
    expect(engine.paused).toBe(false);
    // 6 seconds of pause were excluded.
    expect(engine.elapsed(12000)).toBe(5000);

    fillDraft(engine, [0, 1, 2, 4]);
    const outcome = engine.submit(12000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.elapsedMs).toBe(5000);
    expect(outcome.won).toBe(true);
  });

  it('handles pausing before the first submit', () => {
    const engine = new MastermindEngine({ rng: seeded(11) });
    expect(engine.pause(500)).toBe(true);
    expect(engine.resume(5000)).toBe(true);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(6000)).toBe(0);
    fillDraft(engine, [0, 1, 2, 3]);
    const outcome = engine.submit(6000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.elapsedMs).toBe(0);
    expect(engine.elapsed(8000)).toBe(2000);
  });

  it('cannot pause a finished game', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [0, 1, 2, 4]);
    engine.submit(1000);
    expect(engine.pause(2000)).toBe(false);
    expect(engine.paused).toBe(false);
    expect(engine.resume(2000)).toBe(false);
  });

  it('clamps negative pause intervals', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [4, 4, 4, 4]);
    engine.submit(1000);
    expect(engine.pause(3000)).toBe(true);
    expect(engine.resume(2000)).toBe(true);
    expect(engine.elapsed(5000)).toBe(4000);
  });
});

describe('MastermindEngine hints', () => {
  it('reveals one unrevealed position per hint deterministically', () => {
    // secret consumes [0.1, 0.3, 0.5, 0.9] => [0, 1, 2, 4]
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, 0.0, 0.6, 0.9]),
    });
    expect(engine.hintsLeft).toBe(2);
    expect(engine.revealedColor(0)).toBeNull();
    expect(engine.revealedColor(-1)).toBeNull();
    expect(engine.revealedColor(9)).toBeNull();

    const first = engine.useHint();
    expect(first).toEqual({ kind: 'hint', position: 0, color: 0, hintsLeft: 1 });
    expect(engine.revealedColor(0)).toBe(0);
    expect(engine.revealedColor(1)).toBeNull();
    expect(engine.hintsUsed).toBe(1);

    // Candidates are [1, 2, 3]; 0.6 * 3 = 1.8 => index 1 => position 2.
    const second = engine.useHint();
    expect(second).toEqual({ kind: 'hint', position: 2, color: 2, hintsLeft: 0 });
    expect(engine.revealedColor(2)).toBe(2);
    expect(engine.revealedColor(1)).toBeNull();
    expect(engine.revealedColor(3)).toBeNull();
    expect(engine.hintsUsed).toBe(2);
    expect(engine.hintsLeft).toBe(0);

    expect(engine.useHint()).toEqual({ kind: 'exhausted' });
    expect(engine.hintsUsed).toBe(2);
    // Hints do not consume guesses or start the clock.
    expect(engine.attempts).toBe(0);
    expect(engine.startedAt).toBeNull();
    expect(engine.draft).toEqual([null, null, null, null]);
  });

  it('uses the mode hint limit', () => {
    const engine = new MastermindEngine({ difficulty: 'hard', rng: seeded(5) });
    expect(engine.slots).toBe(5);
    expect(engine.hintsTotal).toBe(1);
    expect(engine.useHint().kind).toBe('hint');
    expect(engine.useHint()).toEqual({ kind: 'exhausted' });
    const revealedPositions = engine.revealed.filter(Boolean);
    expect(revealedPositions).toHaveLength(1);
  });

  it('never reveals the same position twice', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const engine = new MastermindEngine({ difficulty: 'easy', rng: seeded(seed) });
      const positions: number[] = [];
      for (let count = 0; count < 4; count += 1) {
        const outcome = engine.useHint();
        if (outcome.kind !== 'hint') break;
        positions.push(outcome.position);
        expect(outcome.color).toBe(engine.secret[outcome.position]);
        expect(engine.revealedColor(outcome.position)).toBe(outcome.color);
      }
      expect(new Set(positions).size).toBe(positions.length);
    }
  });

  it('is deterministic for a fixed random source', () => {
    const run = (seed: number) => {
      const engine = new MastermindEngine({ difficulty: 'easy', rng: seeded(seed) });
      return [engine.secret, engine.useHint(), engine.useHint()];
    };
    expect(run(77)).toEqual(run(77));
  });

  it('clamps out-of-range random values when choosing a hint position', () => {
    const high = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, 5]),
    });
    expect(high.useHint()).toEqual({ kind: 'hint', position: 3, color: 4, hintsLeft: 1 });

    const negative = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, -2]),
    });
    expect(negative.useHint()).toEqual({ kind: 'hint', position: 0, color: 0, hintsLeft: 1 });

    const nan = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, Number.NaN]),
    });
    expect(nan.useHint()).toEqual({ kind: 'hint', position: 0, color: 0, hintsLeft: 1 });
  });

  it('returns finished noop after the game ends', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9]),
    });
    fillDraft(engine, [0, 1, 2, 4]);
    engine.submit(1000);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'finished' });
    expect(engine.hintsUsed).toBe(0);
  });
});

describe('MastermindEngine reset and difficulty switching', () => {
  it('resets draft, history, hints, timer and status with a fresh secret', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, 0.9, 0.7, 0.5, 0.1, 0.0]),
    });
    fillDraft(engine, [4, 4, 4, 4]);
    engine.submit(1000);
    engine.useHint();
    engine.placeColor(2);
    engine.pause(2000);
    expect(engine.paused).toBe(true);

    engine.reset();
    expect(engine.secret).toEqual([3, 2, 0, 0]);
    expect(engine.history).toEqual([]);
    expect(engine.status).toBe('playing');
    expect(engine.draft).toEqual([null, null, null, null]);
    expect(engine.cursor).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.revealed).toEqual([false, false, false, false]);
    expect(engine.startedAt).toBeNull();
    expect(engine.endedAt).toBeNull();
    expect(engine.paused).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(9000)).toBe(0);
    expect(engine.placeColor(0)).toBe(true);
  });

  it('switches difficulty and applies the new rules', () => {
    const engine = new MastermindEngine({
      difficulty: 'easy',
      rng: scripted([0.1, 0.3, 0.5, 0.9, 0.99]),
    });
    fillDraft(engine, [0, 1, 2, 3]);
    engine.submit(1000);
    engine.setDifficulty('hard');
    expect(engine.difficulty).toBe('hard');
    expect(engine.slots).toBe(5);
    expect(engine.colors).toBe(8);
    expect(engine.maxGuesses).toBe(12);
    expect(engine.hintsTotal).toBe(1);
    expect(engine.secret).toEqual([7, 0, 0, 0, 0]);
    expect(engine.draft).toEqual([null, null, null, null, null]);
    expect(engine.history).toEqual([]);
    expect(engine.status).toBe('playing');
    expect(engine.attemptsLeft).toBe(12);
    expect(engine.startedAt).toBeNull();
    expect(engine.secret.every((color) => color >= 0 && color < 8)).toBe(true);
  });

  it('rejects an unknown difficulty when switching', () => {
    const engine = new MastermindEngine({ difficulty: 'easy', rng: seeded(3) });
    const before = engine.difficulty;
    expect(() => engine.setDifficulty('mega' as DifficultyId)).toThrow();
    expect(engine.difficulty).toBe(before);
  });
});

describe('stats and persistence sanitizing', () => {
  it('returns empty stats for missing difficulties', () => {
    expect(getStatsFor({}, 'normal')).toBe(EMPTY_STATS);
    expect(getStatsFor({ easy: undefined }, 'easy')).toBe(EMPTY_STATS);
    expect(getStatsFor({}, 'hard')).toEqual({
      wins: 0,
      losses: 0,
      bestGuesses: null,
      bestTimeMs: null,
      currentStreak: 0,
      bestStreak: 0,
    });
  });

  it('returns an empty map for non-object or array stats', () => {
    for (const bad of [null, undefined, 'stats', 42, true, [], [1, 2]]) {
      expect(sanitizeStats(bad)).toEqual({});
    }
  });

  it('keeps valid stats and ignores unknown difficulties', () => {
    const input = {
      easy: {
        wins: 3,
        losses: 2,
        bestGuesses: 4,
        bestTimeMs: 12000,
        currentStreak: 2,
        bestStreak: 3,
      },
      hard: {
        wins: 1,
        losses: 0,
        bestGuesses: 12,
        bestTimeMs: 0,
        currentStreak: 1,
        bestStreak: 1,
      },
      expert: {
        wins: 99,
        losses: 0,
        bestGuesses: 1,
        bestTimeMs: 1,
        currentStreak: 99,
        bestStreak: 99,
      },
    };
    const clean = sanitizeStats(input);
    expect(clean).toEqual({
      easy: {
        wins: 3,
        losses: 2,
        bestGuesses: 4,
        bestTimeMs: 12000,
        currentStreak: 2,
        bestStreak: 3,
      },
      hard: {
        wins: 1,
        losses: 0,
        bestGuesses: 12,
        bestTimeMs: 0,
        currentStreak: 1,
        bestStreak: 1,
      },
    });
    expect('expert' in clean).toBe(false);
  });

  it('repairs corrupt counters, streaks and best records', () => {
    const clean = sanitizeStats({
      easy: {
        wins: -5,
        losses: 2.5,
        bestGuesses: 0,
        bestTimeMs: -100,
        currentStreak: Number.NaN,
        bestStreak: Number.POSITIVE_INFINITY,
      },
      normal: {
        wins: '7',
        losses: null,
        bestGuesses: 11,
        bestTimeMs: 12.5,
        currentStreak: 4,
        bestStreak: 9,
      },
      hard: {
        wins: 3,
        losses: 1,
        bestGuesses: 13,
        bestTimeMs: 65000,
        currentStreak: 5,
        bestStreak: 2,
      },
    });
    expect(clean.easy).toEqual({
      wins: 0,
      losses: 0,
      bestGuesses: null,
      bestTimeMs: null,
      currentStreak: 0,
      bestStreak: 0,
    });
    // 11 guesses is outside the normal mode limit (10) => dropped; float time => null.
    expect(clean.normal).toEqual({
      wins: 0,
      losses: 0,
      bestGuesses: null,
      bestTimeMs: null,
      currentStreak: 0,
      bestStreak: 0,
    });
    // 13 guesses is outside the hard mode limit (12) => dropped; streak clamped to wins.
    expect(clean.hard).toEqual({
      wins: 3,
      losses: 1,
      bestGuesses: null,
      bestTimeMs: 65000,
      currentStreak: 3,
      bestStreak: 3,
    });
  });

  it('skips corrupt entries entirely', () => {
    const clean = sanitizeStats({
      easy: 'broken',
      normal: null,
      hard: [1, 2, 3],
    });
    expect(clean).toEqual({});
  });

  it('keeps a valid minimum best streak consistent with current streak', () => {
    const clean = sanitizeStats({
      easy: {
        wins: 4,
        losses: 1,
        bestGuesses: 5,
        bestTimeMs: 9000,
        currentStreak: 3,
        bestStreak: 1,
      },
    });
    expect(clean.easy).toMatchObject({ currentStreak: 3, bestStreak: 3 });
  });

  it('evaluates the first win', () => {
    const result = evaluateRun(undefined, { won: true, guesses: 4, timeMs: 12000 });
    expect(result).toEqual({
      stats: {
        wins: 1,
        losses: 0,
        bestGuesses: 4,
        bestTimeMs: 12000,
        currentStreak: 1,
        bestStreak: 1,
      },
      newBestGuesses: true,
      newBestTime: true,
      newBestStreak: true,
    });
  });

  it('tracks streaks and only replaces records when improved', () => {
    const first: DifficultyStats = {
      wins: 1,
      losses: 0,
      bestGuesses: 4,
      bestTimeMs: 12000,
      currentStreak: 1,
      bestStreak: 1,
    };
    const worse = evaluateRun(first, { won: true, guesses: 6, timeMs: 30000 });
    expect(worse.stats).toEqual({
      wins: 2,
      losses: 0,
      bestGuesses: 4,
      bestTimeMs: 12000,
      currentStreak: 2,
      bestStreak: 2,
    });
    expect(worse.newBestGuesses).toBe(false);
    expect(worse.newBestTime).toBe(false);
    expect(worse.newBestStreak).toBe(true);

    const better = evaluateRun(worse.stats, { won: true, guesses: 3, timeMs: 8000 });
    expect(better.stats).toEqual({
      wins: 3,
      losses: 0,
      bestGuesses: 3,
      bestTimeMs: 8000,
      currentStreak: 3,
      bestStreak: 3,
    });
    expect(better.newBestGuesses).toBe(true);
    expect(better.newBestTime).toBe(true);
    expect(better.newBestStreak).toBe(true);

    const tie = evaluateRun(better.stats, { won: true, guesses: 3, timeMs: 8000 });
    expect(tie.newBestGuesses).toBe(false);
    expect(tie.newBestTime).toBe(false);
    expect(tie.newBestStreak).toBe(true);
    expect(tie.stats.currentStreak).toBe(4);
    expect(tie.stats.bestStreak).toBe(4);
  });

  it('resets the current streak on a loss without touching records', () => {
    const previous: DifficultyStats = {
      wins: 3,
      losses: 1,
      bestGuesses: 3,
      bestTimeMs: 8000,
      currentStreak: 4,
      bestStreak: 4,
    };
    const loss = evaluateRun(previous, { won: false, guesses: 10, timeMs: 50000 });
    expect(loss).toEqual({
      stats: {
        wins: 3,
        losses: 2,
        bestGuesses: 3,
        bestTimeMs: 8000,
        currentStreak: 0,
        bestStreak: 4,
      },
      newBestGuesses: false,
      newBestTime: false,
      newBestStreak: false,
    });

    const nextWin = evaluateRun(loss.stats, { won: true, guesses: 5, timeMs: 20000 });
    expect(nextWin.stats.currentStreak).toBe(1);
    expect(nextWin.stats.bestStreak).toBe(4);
    expect(nextWin.newBestStreak).toBe(false);
  });

  it('handles a loss with no previous stats', () => {
    const loss = evaluateRun(undefined, { won: false, guesses: 10, timeMs: 1000 });
    expect(loss.stats).toEqual({
      wins: 0,
      losses: 1,
      bestGuesses: null,
      bestTimeMs: null,
      currentStreak: 0,
      bestStreak: 0,
    });
  });

  it('normalizes invalid run numbers and does not mutate previous stats', () => {
    const previous: DifficultyStats = {
      wins: 1,
      losses: 0,
      bestGuesses: 5,
      bestTimeMs: 10000,
      currentStreak: 1,
      bestStreak: 1,
    };
    const snapshot = { ...previous };
    const result = evaluateRun(previous, { won: true, guesses: 0, timeMs: -50 });
    expect(result.stats.bestGuesses).toBe(1);
    expect(result.stats.bestTimeMs).toBe(0);
    expect(previous).toEqual(snapshot);

    const weird = evaluateRun(previous, {
      won: true,
      guesses: Number.NaN,
      timeMs: Number.POSITIVE_INFINITY,
    });
    expect(weird.stats.bestGuesses).toBe(1);
    expect(weird.stats.bestTimeMs).toBe(0);

    const whole = evaluateRun(undefined, { won: true, guesses: 4.9, timeMs: 999.9 });
    expect(whole.stats.bestGuesses).toBe(4);
    expect(whole.stats.bestTimeMs).toBe(999);
  });
});

describe('formatTime', () => {
  it('formats milliseconds as m:ss or h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(999)).toBe('0:00');
    expect(formatTime(59999)).toBe('0:59');
    expect(formatTime(60000)).toBe('1:00');
    expect(formatTime(61000)).toBe('1:01');
    expect(formatTime(3599000)).toBe('59:59');
    expect(formatTime(3600000)).toBe('1:00:00');
    expect(formatTime(3661000)).toBe('1:01:01');
  });

  it('clamps negative and non-finite values', () => {
    expect(formatTime(-500)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});
