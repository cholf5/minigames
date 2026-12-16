import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BullsCowsEngine,
  DEFAULT_LENGTH,
  EMPTY_BEST,
  LENGTHS,
  MODES,
  computeFeedback,
  evaluateRun,
  formatTime,
  generateSecret,
  getMode,
  isLengthId,
  sanitizeBestRecords,
  validateGuessInput,
  type LengthId,
} from './engine';

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

/** Unique guesses over 0–9 that are guaranteed not to equal the secret. */
function nonWinningGuesses(secret: readonly number[], count: number): string[] {
  const secretText = secret.join('');
  const result: string[] = [];
  const used = new Set<number>();
  const walk = (prefix: string) => {
    if (result.length >= count) return;
    if (prefix.length === secret.length) {
      if (prefix !== secretText) result.push(prefix);
      return;
    }
    for (let digit = 0; digit <= 9 && result.length < count; digit += 1) {
      if (used.has(digit)) continue;
      used.add(digit);
      walk(prefix + String(digit));
      used.delete(digit);
    }
  };
  walk('');
  return result;
}

describe('modes', () => {
  it('exposes 3 / 4 / 5 digit modes with increasing attempts', () => {
    expect(LENGTHS).toEqual([3, 4, 5]);
    expect(MODES.map((mode) => mode.length)).toEqual([3, 4, 5]);
    expect(getMode(3).maxAttempts).toBe(8);
    expect(getMode(4).maxAttempts).toBe(10);
    expect(getMode(5).maxAttempts).toBe(12);
    expect(getMode(3).hints).toBe(2);
    expect(getMode(4).hints).toBe(2);
    expect(getMode(5).hints).toBe(1);
    expect(DEFAULT_LENGTH).toBe(4);
  });

  it('validates length ids strictly', () => {
    expect(isLengthId(3)).toBe(true);
    expect(isLengthId(4)).toBe(true);
    expect(isLengthId(5)).toBe(true);
    expect(isLengthId(2)).toBe(false);
    expect(isLengthId(6)).toBe(false);
    expect(isLengthId('4')).toBe(false);
    expect(isLengthId(4.5)).toBe(false);
    expect(isLengthId(null)).toBe(false);
  });

  it('throws for an unknown length', () => {
    expect(() => getMode(9 as LengthId)).toThrow();
    expect(() => generateSecret(9 as LengthId)).toThrow();
  });
});

describe('generateSecret', () => {
  it('produces the requested number of unique digits', () => {
    for (const length of LENGTHS) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const secret = generateSecret(length, seeded(seed));
        expect(secret).toHaveLength(length);
        expect(new Set(secret).size).toBe(length);
        for (const digit of secret) {
          expect(Number.isInteger(digit)).toBe(true);
          expect(digit).toBeGreaterThanOrEqual(0);
          expect(digit).toBeLessThanOrEqual(9);
        }
      }
    }
  });

  it('is deterministic for a fixed random source', () => {
    expect(generateSecret(4, seeded(42))).toEqual(generateSecret(4, seeded(42)));
  });

  it('clamps out-of-range random values instead of producing broken secrets', () => {
    const high = generateSecret(5, () => 1);
    const negative = generateSecret(5, () => -3);
    const nan = generateSecret(5, () => Number.NaN);
    for (const secret of [high, negative, nan]) {
      expect(secret).toHaveLength(5);
      expect(new Set(secret).size).toBe(5);
    }
  });
});

describe('computeFeedback', () => {
  it('counts exact and misplaced digits', () => {
    expect(computeFeedback([1, 2, 3, 4], [1, 2, 3, 4])).toEqual({ bulls: 4, cows: 0 });
    expect(computeFeedback([1, 2, 3, 4], [4, 3, 2, 1])).toEqual({ bulls: 0, cows: 4 });
    expect(computeFeedback([1, 2, 3, 4], [1, 9, 2, 8])).toEqual({ bulls: 1, cows: 1 });
    expect(computeFeedback([1, 2, 3, 4], [5, 6, 7, 8])).toEqual({ bulls: 0, cows: 0 });
  });

  it('never counts a correct position twice', () => {
    expect(computeFeedback([0, 1, 2], [0, 0, 2])).toEqual({ bulls: 2, cows: 0 });
  });

  it('handles repeated digits mathematically', () => {
    // Common digits: 1 (appears twice in both) and 2 (once) => 3; one of them is a bull.
    expect(computeFeedback([1, 1, 2], [1, 2, 1])).toEqual({ bulls: 1, cows: 2 });
    // Guess has four 2s, secret has two 2s; positions 1 and 2 are bulls.
    expect(computeFeedback([1, 2, 2, 3], [2, 2, 2, 2])).toEqual({ bulls: 2, cows: 0 });
    expect(computeFeedback([1, 2, 3, 4], [1, 1, 1, 1])).toEqual({ bulls: 1, cows: 0 });
    expect(computeFeedback([5, 5, 5], [5, 5, 5])).toEqual({ bulls: 3, cows: 0 });
  });

  it('rejects mismatched lengths and invalid digits', () => {
    expect(() => computeFeedback([1, 2, 3], [1, 2])).toThrow();
    expect(() => computeFeedback([1, 2, 3], [1, 2, 10])).toThrow();
    expect(() => computeFeedback([1, 2, 3], [1, 2, 2.5])).toThrow();
    expect(() => computeFeedback([1, 2, -1], [1, 2, 3])).toThrow();
  });
});

describe('validateGuessInput', () => {
  it('accepts exactly the right number of unique digits, including leading zero', () => {
    expect(validateGuessInput('0123', 4)).toEqual({ ok: true, digits: [0, 1, 2, 3] });
    expect(validateGuessInput('987', 3)).toEqual({ ok: true, digits: [9, 8, 7] });
  });

  it('rejects wrong length, non-digits and repeated digits', () => {
    expect(validateGuessInput('123', 4)).toEqual({ ok: false, reason: 'length' });
    expect(validateGuessInput('12345', 4)).toEqual({ ok: false, reason: 'length' });
    expect(validateGuessInput('12a4', 4)).toEqual({ ok: false, reason: 'digits' });
    expect(validateGuessInput('12 4', 4)).toEqual({ ok: false, reason: 'digits' });
    expect(validateGuessInput('1123', 4)).toEqual({ ok: false, reason: 'repeat' });
  });

  it('rejects a guess already present in history', () => {
    const history = [[1, 2, 3, 4]];
    expect(validateGuessInput('1234', 4, history)).toEqual({ ok: false, reason: 'duplicate' });
    expect(validateGuessInput('4321', 4, history)).toEqual({ ok: true, digits: [4, 3, 2, 1] });
  });
});

describe('BullsCowsEngine', () => {
  it('seeds a valid secret and starts idle', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(7) });
    expect(engine.secret).toHaveLength(4);
    expect(new Set(engine.secret).size).toBe(4);
    expect(engine.status).toBe('playing');
    expect(engine.attempts).toBe(0);
    expect(engine.attemptsLeft).toBe(engine.maxAttempts);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(50_000)).toBe(0);
    expect(engine.hintsLeft).toBe(2);
  });

  it('records feedback and starts the clock on the first valid guess', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(11) });
    const nonWinning = nonWinningGuesses(engine.secret, 1)[0]!;
    const outcome = engine.submit(nonWinning, 1_000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.record.index).toBe(1);
    expect(outcome.record.digits).toEqual(nonWinning.split('').map(Number));
    expect(outcome.record.feedback).toEqual(
      computeFeedback(engine.secret, nonWinning.split('').map(Number)),
    );
    expect(outcome.won).toBe(false);
    expect(outcome.lost).toBe(false);
    expect(engine.startedAt).toBe(1_000);
    expect(engine.history).toHaveLength(1);
    expect(engine.elapsed(3_500)).toBe(2_500);
  });

  it('wins when every position is correct and freezes the clock', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(3) });
    const secret = engine.secret.join('');
    const outcome = engine.submit(secret, 2_000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.record.feedback).toEqual({ bulls: 4, cows: 0 });
    expect(outcome.won).toBe(true);
    expect(outcome.lost).toBe(false);
    expect(outcome.attemptsLeft).toBe(engine.maxAttempts - 1);
    expect(engine.status).toBe('won');
    expect(engine.endedAt).toBe(2_000);
    expect(engine.elapsed(99_000)).toBe(0);
    expect(engine.pause(99_000)).toBe(false);
    expect(engine.submit(secret, 99_000)).toEqual({ kind: 'invalid', reason: 'finished' });
  });

  it('loses after the attempt limit and keeps the last guess in history', () => {
    const engine = new BullsCowsEngine({ length: 3, rng: seeded(5) });
    const guesses = nonWinningGuesses(engine.secret, engine.maxAttempts);
    expect(guesses).toHaveLength(engine.maxAttempts);

    for (let index = 0; index < engine.maxAttempts; index += 1) {
      const outcome = engine.submit(guesses[index]!, 1_000 + index * 100);
      expect(outcome.kind).toBe('guess');
      if (outcome.kind !== 'guess') return;
      expect(outcome.won).toBe(false);
      expect(outcome.lost).toBe(index === engine.maxAttempts - 1);
    }

    expect(engine.status).toBe('lost');
    expect(engine.history).toHaveLength(engine.maxAttempts);
    expect(engine.attemptsLeft).toBe(0);
    expect(engine.elapsed(999_999)).toBe(engine.maxAttempts * 100 - 100);
    expect(engine.submit(engine.secret.join(''), 999_999)).toEqual({
      kind: 'invalid',
      reason: 'finished',
    });
  });

  it('wins on the final attempt when the last guess is correct', () => {
    const engine = new BullsCowsEngine({ length: 3, rng: seeded(8) });
    const guesses = nonWinningGuesses(engine.secret, engine.maxAttempts - 1);
    for (const guess of guesses) engine.submit(guess, 1_000);
    const outcome = engine.submit(engine.secret.join(''), 2_000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind !== 'guess') return;
    expect(outcome.won).toBe(true);
    expect(outcome.lost).toBe(false);
    expect(engine.status).toBe('won');
  });

  it('rejects invalid guesses without consuming attempts or starting the clock', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(9) });
    expect(engine.submit('123', 1_000)).toEqual({ kind: 'invalid', reason: 'length' });
    expect(engine.submit('12a4', 1_000)).toEqual({ kind: 'invalid', reason: 'digits' });
    expect(engine.submit('1123', 1_000)).toEqual({ kind: 'invalid', reason: 'repeat' });
    expect(engine.attempts).toBe(0);
    expect(engine.startedAt).toBeNull();
  });

  it('rejects a duplicate guess without consuming an attempt', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(13) });
    const guess = nonWinningGuesses(engine.secret, 1)[0]!;
    expect(engine.submit(guess, 1_000).kind).toBe('guess');
    expect(engine.submit(guess, 2_000)).toEqual({ kind: 'invalid', reason: 'duplicate' });
    expect(engine.attempts).toBe(1);
    expect(engine.startedAt).toBe(1_000);
  });

  it('accepts a leading zero guess', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(21) });
    const outcome = engine.submit('0123', 1_000);
    expect(outcome.kind).toBe('guess');
    if (outcome.kind === 'guess') {
      expect(outcome.record.digits[0]).toBe(0);
    }
  });

  it('freezes guessing and the clock while paused, then resumes', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(17) });
    const first = nonWinningGuesses(engine.secret, 2);
    engine.submit(first[0]!, 1_000);
    expect(engine.elapsed(2_000)).toBe(1_000);

    expect(engine.pause(2_000)).toBe(true);
    expect(engine.pause(2_500)).toBe(false);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(80_000)).toBe(1_000);
    expect(engine.submit(first[1]!, 80_000)).toEqual({ kind: 'invalid', reason: 'paused' });
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'paused' });

    expect(engine.resume(80_000)).toBe(true);
    expect(engine.resume(81_000)).toBe(false);
    expect(engine.paused).toBe(false);
    expect(engine.elapsed(80_000)).toBe(1_000);
    expect(engine.elapsed(82_000)).toBe(3_000);
    expect(engine.submit(first[1]!, 83_000).kind).toBe('guess');
  });

  it('does not count time paused before the first guess', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(19) });
    expect(engine.pause(1_000)).toBe(true);
    expect(engine.resume(50_000)).toBe(true);
    expect(engine.startedAt).toBeNull();
    const guess = nonWinningGuesses(engine.secret, 1)[0]!;
    engine.submit(guess, 60_000);
    expect(engine.elapsed(62_000)).toBe(2_000);
  });

  it('reveals one fresh position per hint and enforces the hint limit', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(31) });
    const seen = new Set<number>();
    const first = engine.useHint();
    expect(first.kind).toBe('hint');
    if (first.kind !== 'hint') return;
    expect(first.position).toBeGreaterThanOrEqual(0);
    expect(first.position).toBeLessThan(4);
    expect(first.digit).toBe(engine.secret[first.position]);
    expect(engine.revealedDigit(first.position)).toBe(first.digit);
    expect(first.hintsLeft).toBe(1);
    seen.add(first.position);

    const second = engine.useHint();
    expect(second.kind).toBe('hint');
    if (second.kind !== 'hint') return;
    expect(seen.has(second.position)).toBe(false);
    expect(second.digit).toBe(engine.secret[second.position]);
    expect(second.hintsLeft).toBe(0);

    expect(engine.useHint()).toEqual({ kind: 'exhausted' });
    expect(engine.attempts).toBe(0);
    expect(engine.startedAt).toBeNull();
  });

  it('clamps a degenerate hint random source to a valid position', () => {
    const engine = new BullsCowsEngine({ length: 5, rng: () => 1 });
    const first = engine.useHint();
    expect(first.kind).toBe('hint');
    if (first.kind === 'hint') {
      expect(first.position).toBeGreaterThanOrEqual(0);
      expect(first.position).toBeLessThan(5);
      expect(first.digit).toBe(engine.secret[first.position]);
    }
  });

  it('refuses hints after the round is finished', () => {
    const engine = new BullsCowsEngine({ length: 3, rng: seeded(23) });
    engine.submit(engine.secret.join(''), 1_000);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'finished' });
  });

  it('resets the whole round and regenerates the secret', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(27) });
    const before = engine.secret.slice();
    engine.submit(nonWinningGuesses(engine.secret, 1)[0]!, 1_000);
    engine.useHint();
    engine.reset();
    expect(engine.secret).toHaveLength(4);
    expect(engine.secret).not.toEqual(before);
    expect(engine.history).toEqual([]);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.endedAt).toBeNull();
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hintsLeft).toBe(2);
    expect(engine.revealedDigit(0)).toBeNull();
  });

  it('switches digit length and starts a fresh round', () => {
    const engine = new BullsCowsEngine({ length: 4, rng: seeded(29) });
    engine.submit(nonWinningGuesses(engine.secret, 1)[0]!, 1_000);
    engine.setLength(5);
    expect(engine.length).toBe(5);
    expect(engine.maxAttempts).toBe(12);
    expect(engine.hintsTotal).toBe(1);
    expect(engine.secret).toHaveLength(5);
    expect(new Set(engine.secret).size).toBe(5);
    expect(engine.history).toEqual([]);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
  });
});

describe('best records', () => {
  it('sanitizes stored data and drops malformed entries', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords('x')).toEqual({});
    expect(sanitizeBestRecords([1, 2, 3])).toEqual({});
    expect(sanitizeBestRecords({ 2: { bestAttempts: 3 } })).toEqual({});
    expect(
      sanitizeBestRecords({
        3: { bestAttempts: 5.9, bestTimeMs: 12_345.8 },
        4: { bestAttempts: -1, bestTimeMs: 'fast' },
        5: { bestAttempts: 0, bestTimeMs: Number.NaN },
        6: { bestAttempts: 2, bestTimeMs: 1_000 },
      }),
    ).toEqual({ 3: { bestAttempts: 5, bestTimeMs: 12_345 } });
  });

  it('keeps a partially valid record', () => {
    expect(sanitizeBestRecords({ 4: { bestAttempts: 6, bestTimeMs: null } })).toEqual({
      4: { bestAttempts: 6, bestTimeMs: null },
    });
    expect(sanitizeBestRecords({ 4: { bestAttempts: null, bestTimeMs: 0 } })).toEqual({
      4: { bestAttempts: null, bestTimeMs: 0 },
    });
  });

  it('evaluates new records independently per metric', () => {
    expect(evaluateRun(undefined, { attempts: 5, timeMs: 30_000 })).toEqual({
      record: { bestAttempts: 5, bestTimeMs: 30_000 },
      newBestAttempts: true,
      newBestTime: true,
    });

    const improved = evaluateRun(
      { bestAttempts: 6, bestTimeMs: 40_000 },
      { attempts: 4, timeMs: 35_000 },
    );
    expect(improved.record).toEqual({ bestAttempts: 4, bestTimeMs: 35_000 });
    expect(improved.newBestAttempts).toBe(true);
    expect(improved.newBestTime).toBe(true);

    const worse = evaluateRun(
      { bestAttempts: 4, bestTimeMs: 20_000 },
      { attempts: 7, timeMs: 50_000 },
    );
    expect(worse.record).toEqual({ bestAttempts: 4, bestTimeMs: 20_000 });
    expect(worse.newBestAttempts).toBe(false);
    expect(worse.newBestTime).toBe(false);

    const mixed = evaluateRun(
      { bestAttempts: 4, bestTimeMs: 20_000 },
      { attempts: 3, timeMs: 25_000 },
    );
    expect(mixed.record).toEqual({ bestAttempts: 3, bestTimeMs: 20_000 });
    expect(mixed.newBestAttempts).toBe(true);
    expect(mixed.newBestTime).toBe(false);

    const equal = evaluateRun(
      { bestAttempts: 4, bestTimeMs: 20_000 },
      { attempts: 4, timeMs: 20_000 },
    );
    expect(equal.newBestAttempts).toBe(false);
    expect(equal.newBestTime).toBe(false);
    expect(EMPTY_BEST).toEqual({ bestAttempts: null, bestTimeMs: null });
  });
});

describe('formatTime', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(9_000)).toBe('0:09');
    expect(formatTime(65_000)).toBe('1:05');
    expect(formatTime(3_600_000)).toBe('1:00:00');
    expect(formatTime(3_725_000)).toBe('1:02:05');
  });

  it('treats invalid input as zero', () => {
    expect(formatTime(-5)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});
