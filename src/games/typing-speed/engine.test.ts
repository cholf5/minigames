import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import { PASSAGES, PASSAGE_MIN_CHARS, buildPassage } from './passages';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  EMPTY_BEST_RECORD,
  ROUND_MS,
  TypingEngine,
  compareInput,
  evaluateRun,
  formatAccuracy,
  formatCountdown,
  getDifficulty,
  isDifficultyId,
  sanitizeBestRecords,
  type BestRecord,
  type TypingEngineOptions,
} from './engine';

const PASSAGE = 'hello world';
const LONG = 'the quick brown fox jumps over the lazy dog';

function makeEngine(overrides: Partial<TypingEngineOptions> = {}): TypingEngine {
  return new TypingEngine({ passage: PASSAGE, difficulty: 'easy', ...overrides });
}

/** Types `text` one character at a time at a fixed time, returning the engine. */
function typeAll(engine: TypingEngine, text: string, at: number): void {
  for (const char of text) engine.typeText(char, at);
}

describe('passage bank', () => {
  it('covers every difficulty with unique, printable ASCII passages', () => {
    for (const id of DIFFICULTY_IDS) {
      const bank = PASSAGES[id];
      expect(bank.length).toBeGreaterThanOrEqual(10);
      const seen = new Set<string>();
      for (const text of bank) {
        expect(text.length).toBeGreaterThan(15);
        expect(text).toMatch(/^[\x20-\x7e]+$/);
        expect(text).not.toMatch(/ {2,}/);
        expect(text.trim()).toBe(text);
        expect(seen.has(text)).toBe(false);
        seen.add(text);
      }
    }
  });

  it('orders tiers from short to long passages', () => {
    const average = (id: keyof typeof PASSAGES) =>
      PASSAGES[id].reduce((total, text) => total + text.length, 0) / PASSAGES[id].length;
    expect(average('easy')).toBeLessThan(average('normal'));
    expect(average('normal')).toBeLessThan(average('hard'));
    expect(PASSAGE_MIN_CHARS.easy).toBeLessThan(PASSAGE_MIN_CHARS.normal);
    expect(PASSAGE_MIN_CHARS.normal).toBeLessThan(PASSAGE_MIN_CHARS.hard);
  });

  it('builds a deterministic passage from an injected random source', () => {
    const first = buildPassage('normal', mulberry32(7));
    const second = buildPassage('normal', mulberry32(7));
    expect(first).toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(PASSAGE_MIN_CHARS.normal);
    expect(first).not.toMatch(/\n/);
    expect(first).not.toMatch(/ {2,}/);
    expect(first.trim()).toBe(first);
    // Sentences from the bank are appended whole (joined by single spaces).
    expect(first.split('. ').every((part) => part.length > 0)).toBe(true);
  });

  it('produces different passages for different seeds and tiers', () => {
    expect(buildPassage('normal', mulberry32(1))).not.toBe(buildPassage('normal', mulberry32(2)));
    expect(buildPassage('easy', mulberry32(1))).not.toBe(buildPassage('hard', mulberry32(1)));
  });
});

describe('difficulty catalogue', () => {
  it('exposes three valid tiers with labels and minimum lengths', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES).toHaveLength(3);
    for (const difficulty of DIFFICULTIES) {
      expect(difficulty.label.length).toBeGreaterThan(0);
      expect(difficulty.tag).toMatch(/^[A-Z]+$/);
      expect(difficulty.hint.length).toBeGreaterThan(0);
      expect(difficulty.minChars).toBe(PASSAGE_MIN_CHARS[difficulty.id]);
      expect(getDifficulty(difficulty.id)).toBe(difficulty);
    }
    expect(isDifficultyId('normal')).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
  });
});

describe('character comparison', () => {
  it('marks typed characters correct, wrong, and the rest pending', () => {
    expect(compareInput('hello', 'hel')).toEqual([
      'correct',
      'correct',
      'correct',
      'pending',
      'pending',
    ]);
    expect(compareInput('hello', 'heX')).toEqual([
      'correct',
      'correct',
      'wrong',
      'pending',
      'pending',
    ]);
    expect(compareInput('hello', '')).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    expect(compareInput('hi', 'hiii')).toEqual(['correct', 'correct']);
  });
});

describe('run lifecycle', () => {
  it('starts idle with a fresh passage and empty metrics', () => {
    const engine = makeEngine();
    expect(engine.status).toBe('idle');
    expect(engine.prompt).toBe(PASSAGE);
    expect(engine.input).toBe('');
    expect(engine.startedAt).toBeNull();
    const snapshot = engine.snapshot(0);
    expect(snapshot.status).toBe('idle');
    expect(snapshot.cursor).toBe(0);
    expect(snapshot.wpm).toBe(0);
    expect(snapshot.cpm).toBe(0);
    expect(snapshot.accuracy).toBeNull();
    expect(snapshot.elapsedMs).toBe(0);
    expect(snapshot.remainingMs).toBe(ROUND_MS);
    expect(snapshot.progress).toBe(0);
  });

  it('ignores typing, pauses, and backspaces before the run starts', () => {
    const engine = makeEngine();
    expect(engine.typeText('h', 100).accepted).toBe(false);
    expect(engine.backspace()).toBe(false);
    expect(engine.pause(100)).toBe(false);
    expect(engine.input).toBe('');
  });

  it('starts the clock and accepts correct characters', () => {
    const engine = makeEngine();
    expect(engine.start(1_000)).toBe(true);
    expect(engine.start(1_100)).toBe(false);
    expect(engine.status).toBe('typing');

    const result = engine.typeText('he', 2_000);
    expect(result.accepted).toBe(true);
    expect(result.applied).toBe(2);
    expect(result.allCorrect).toBe(true);
    expect(result.correct).toBe(true);
    expect(engine.input).toBe('he');
    expect(engine.correctChars()).toBe(2);
    expect(engine.elapsed(2_000)).toBe(1_000);
    expect(engine.wpm(2_000)).toBe(24);
    expect(engine.cpm(2_000)).toBe(120);
    expect(engine.remaining(2_000)).toBe(59_000);
    expect(engine.snapshot(2_000).accuracy).toBe(100);
  });

  it('appends wrong characters and reports them per position', () => {
    const engine = makeEngine();
    engine.start(0);
    const result = engine.typeText('hx', 1_000);
    expect(result.accepted).toBe(true);
    expect(result.allCorrect).toBe(false);
    expect(result.correct).toBe(false);
    expect(engine.input).toBe('hx');
    expect(engine.correctChars()).toBe(1);
    expect(engine.wrongChars()).toBe(1);
    expect(engine.mistakes).toBe(1);
    expect(engine.keystrokes).toBe(2);
    expect(engine.accuracy()).toBe(50);
    expect(compareInput(engine.prompt, engine.input).slice(0, 3)).toEqual([
      'correct',
      'wrong',
      'pending',
    ]);
  });

  it('counts a mistake once even when the character is deleted and retyped', () => {
    const engine = makeEngine();
    engine.start(0);
    engine.typeText('he', 100);
    engine.typeText('X', 200);
    expect(engine.backspace()).toBe(true);
    expect(engine.input).toBe('he');
    expect(engine.wrongChars()).toBe(0);
    expect(engine.mistakes).toBe(1);
    engine.typeText('l', 300);
    expect(engine.input).toBe('hel');
    expect(engine.keystrokes).toBe(4);
    expect(engine.accuracy()).toBe(75);
    expect(engine.correctChars()).toBe(3);
  });

  it('caps input at the passage length and completes only when everything matches', () => {
    const engine = makeEngine({ passage: 'hi' });
    engine.start(0);
    engine.typeText('hx', 10);
    engine.typeText('extra', 20);
    expect(engine.input).toBe('hx');
    expect(engine.status).toBe('typing');

    expect(engine.backspace()).toBe(true);
    expect(engine.backspace()).toBe(true);
    expect(engine.input).toBe('');

    const result = engine.typeText('hi', 30);
    expect(result.finished).toBe(true);
    expect(result.finishReason).toBe('complete');
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('complete');
    expect(engine.elapsed(30)).toBe(30);
    expect(engine.typeText('!', 40).accepted).toBe(false);
    expect(engine.backspace()).toBe(false);
  });

  it('completes a full passage typed correctly and freezes elapsed time', () => {
    const engine = makeEngine({ passage: LONG });
    engine.start(0);
    typeAll(engine, LONG, 30_000);
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('complete');
    expect(engine.correctChars()).toBe(LONG.length);
    expect(engine.elapsed(30_000)).toBe(30_000);
    // 43 chars / 5 = 8.6 words in 0.5 minutes -> 17.2 WPM
    expect(engine.wpm(30_000)).toBe(17.2);
    expect(engine.snapshot(99_999).elapsedMs).toBe(30_000);
  });

  it('does not finish a passage whose final character is wrong', () => {
    const engine = makeEngine({ passage: 'abc' });
    engine.start(0);
    engine.typeText('abX', 100);
    expect(engine.status).toBe('typing');
    expect(engine.input.length).toBe(3);
    expect(engine.snapshot(100).progress).toBe(1);
    engine.backspace();
    engine.typeText('c', 200);
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('complete');
  });

  it('ignores non-printable and multi-byte characters', () => {
    const engine = makeEngine({ passage: 'ab' });
    engine.start(0);
    const result = engine.typeText('\n\t😀', 10);
    expect(result.accepted).toBe(false);
    expect(engine.input).toBe('');
    expect(engine.keystrokes).toBe(0);
  });
});

describe('pause and time limit', () => {
  it('freezes input and elapsed time while paused, then resumes seamlessly', () => {
    const engine = makeEngine();
    engine.start(0);
    engine.typeText('h', 500);
    expect(engine.pause(500)).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.typeText('e', 5_000).accepted).toBe(false);
    expect(engine.backspace()).toBe(false);
    expect(engine.elapsed(9_000)).toBe(500);
    expect(engine.pause(9_100)).toBe(false);

    expect(engine.resume(9_000)).toBe(true);
    expect(engine.status).toBe('typing');
    expect(engine.elapsed(10_000)).toBe(1_500);
    engine.typeText('e', 10_000);
    expect(engine.input).toBe('he');
    expect(engine.correctChars()).toBe(2);
    expect(engine.update(58_500)).toBe(false);
    expect(engine.update(68_500)).toBe(true);
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('time');
    expect(engine.elapsed(99_999)).toBe(ROUND_MS);
  });

  it('ends the run at 60 seconds of active typing', () => {
    const engine = makeEngine();
    engine.start(0);
    engine.typeText('h', 1_000);
    expect(engine.update(59_999)).toBe(false);
    expect(engine.status).toBe('typing');
    expect(engine.update(60_000)).toBe(true);
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('time');
    expect(engine.remaining(60_000)).toBe(0);
    expect(engine.elapsed(999_999)).toBe(ROUND_MS);
    expect(engine.snapshot(999_999).remainingMs).toBe(0);
  });

  it('rejects input that arrives after the limit even without update()', () => {
    const engine = makeEngine();
    engine.start(0);
    const result = engine.typeText('h', ROUND_MS);
    expect(result.accepted).toBe(false);
    expect(result.finished).toBe(true);
    expect(result.finishReason).toBe('time');
    expect(engine.input).toBe('');
    expect(engine.status).toBe('finished');
  });

  it('finishes instead of pausing once the limit has passed', () => {
    const engine = makeEngine();
    engine.start(0);
    expect(engine.pause(ROUND_MS + 10)).toBe(false);
    expect(engine.status).toBe('finished');
    expect(engine.finishReason).toBe('time');
  });

  it('supports a custom limit for faster rounds', () => {
    const engine = makeEngine({ limitMs: 1_000 });
    engine.start(0);
    expect(engine.update(999)).toBe(false);
    expect(engine.update(1_000)).toBe(true);
  });
});

describe('speed and accuracy metrics', () => {
  it('returns zero speed and unknown accuracy before any input', () => {
    const engine = makeEngine();
    engine.start(0);
    const snapshot = engine.snapshot(1_000);
    expect(snapshot.wpm).toBe(0);
    expect(snapshot.cpm).toBe(0);
    expect(snapshot.accuracy).toBeNull();
    expect(engine.wpm(0)).toBe(0);
  });

  it('computes WPM and CPM from correct characters and elapsed time', () => {
    const engine = makeEngine({ passage: 'abcdefghij' });
    engine.start(1_000);
    typeAll(engine, 'abcdefghij', 3_000);
    // 10 correct chars -> 2 words in 2 seconds -> 60 WPM, 300 CPM
    expect(engine.wpm(3_000)).toBe(60);
    expect(engine.cpm(3_000)).toBe(300);
    expect(engine.accuracy()).toBe(100);
  });

  it('scores an all-wrong run at zero WPM and zero accuracy', () => {
    const engine = makeEngine({ passage: 'hello' });
    engine.start(0);
    engine.typeText('xxxxx', 2_000);
    expect(engine.correctChars()).toBe(0);
    expect(engine.wrongChars()).toBe(5);
    expect(engine.mistakes).toBe(5);
    expect(engine.accuracy()).toBe(0);
    expect(engine.wpm(2_000)).toBe(0);
    expect(engine.cpm(2_000)).toBe(0);
  });

  it('computes accuracy from keystrokes, including corrected errors', () => {
    const engine = makeEngine({ passage: 'hello' });
    engine.start(0);
    engine.typeText('heXlo', 1_000);
    expect(engine.correctChars()).toBe(4);
    expect(engine.accuracy()).toBe(80);
    expect(engine.snapshot(1_000).wrongChars).toBe(1);
    engine.backspace();
    expect(engine.accuracy()).toBe(80);
  });

  it('tracks progress through the passage', () => {
    const engine = makeEngine({ passage: 'abcdefghij' });
    engine.start(0);
    engine.typeText('abcde', 100);
    expect(engine.progress()).toBe(0.5);
    expect(engine.snapshot(100).progress).toBe(0.5);
  });
});

describe('reset and difficulty switching', () => {
  it('clears the run and keeps the injected passage', () => {
    const engine = makeEngine();
    engine.start(0);
    engine.typeText('hel', 500);
    engine.pause(600);
    engine.reset('normal');
    expect(engine.status).toBe('idle');
    expect(engine.input).toBe('');
    expect(engine.prompt).toBe(PASSAGE);
    expect(engine.startedAt).toBeNull();
    expect(engine.endedAt).toBeNull();
    expect(engine.finishReason).toBeNull();
    expect(engine.mistakes).toBe(0);
    expect(engine.keystrokes).toBe(0);
    expect(engine.paused).toBe(false);
    expect(engine.difficulty.id).toBe('normal');
  });

  it('generates a passage with at least the tier minimum when none is injected', () => {
    const engine = new TypingEngine({ difficulty: 'easy', rng: mulberry32(3) });
    expect(engine.prompt.length).toBeGreaterThanOrEqual(PASSAGE_MIN_CHARS.easy);
    engine.setDifficulty('hard');
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.prompt.length).toBeGreaterThanOrEqual(PASSAGE_MIN_CHARS.hard);
  });

  it('increments the round counter on every reset', () => {
    const engine = makeEngine();
    const before = engine.round;
    engine.reset();
    expect(engine.round).toBe(before + 1);
    engine.setDifficulty('hard');
    expect(engine.round).toBe(before + 2);
  });
});

describe('best records', () => {
  it('sanitizes arbitrary stored JSON', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords('nope')).toEqual({});
    expect(sanitizeBestRecords([])).toEqual({});
    expect(sanitizeBestRecords({ easy: 'bad', normal: null })).toEqual({});

    const cleaned = sanitizeBestRecords({
      easy: { bestWpm: 62.34, bestAccuracy: 98.2, runs: 4.9, extra: 'ignored' },
      normal: { bestWpm: -5, bestAccuracy: 140, runs: -2 },
      hard: { bestWpm: 'fast', bestAccuracy: 80, runs: 1 },
      unknown: { bestWpm: 999, bestAccuracy: 100 },
    });
    expect(cleaned).toEqual({
      easy: { bestWpm: 62.3, bestAccuracy: 98.2, runs: 4 },
      normal: { bestWpm: null, bestAccuracy: 100, runs: 0 },
      hard: { bestWpm: null, bestAccuracy: 80, runs: 1 },
    });
  });

  it('evaluates speed and accuracy records independently', () => {
    const first = evaluateRun(undefined, { wpm: 60, accuracy: 95 });
    expect(first.record).toEqual({ bestWpm: 60, bestAccuracy: 95, runs: 1 });
    expect(first.newBestWpm).toBe(true);
    expect(first.newBestAccuracy).toBe(true);

    const slower = evaluateRun(first.record, { wpm: 50, accuracy: 98 });
    expect(slower.newBestWpm).toBe(false);
    expect(slower.newBestAccuracy).toBe(true);
    expect(slower.record).toEqual({ bestWpm: 60, bestAccuracy: 98, runs: 2 });

    const equal = evaluateRun(slower.record, { wpm: 60, accuracy: 98 });
    expect(equal.newBestWpm).toBe(false);
    expect(equal.newBestAccuracy).toBe(false);
    expect(equal.record.runs).toBe(3);
  });

  it('never records an empty run as a best', () => {
    const previous: BestRecord = { bestWpm: 70, bestAccuracy: 97, runs: 2 };
    const empty = evaluateRun(previous, { wpm: 0, accuracy: null });
    expect(empty.newBestWpm).toBe(false);
    expect(empty.newBestAccuracy).toBe(false);
    expect(empty.record).toEqual({ bestWpm: 70, bestAccuracy: 97, runs: 3 });
  });

  it('starts from a frozen empty record', () => {
    expect(EMPTY_BEST_RECORD).toEqual({ bestWpm: null, bestAccuracy: null, runs: 0 });
    expect(Object.isFrozen(EMPTY_BEST_RECORD)).toBe(true);
  });

  it('uses the engine snapshot to update a record', () => {
    const engine = makeEngine({ passage: 'hello' });
    engine.start(0);
    engine.typeText('hello', 2_000);
    const snapshot = engine.snapshot(2_000);
    const evaluation = evaluateRun(undefined, {
      wpm: snapshot.wpm,
      accuracy: snapshot.accuracy,
    });
    expect(snapshot.wpm).toBe(30);
    expect(evaluation.record).toEqual({ bestWpm: 30, bestAccuracy: 100, runs: 1 });
  });
});

describe('formatting helpers', () => {
  it('formats countdowns without overflow at 60 seconds', () => {
    expect(formatCountdown(60_000)).toBe('1:00.0');
    expect(formatCountdown(59_999)).toBe('0:59.9');
    expect(formatCountdown(12_340)).toBe('0:12.3');
    expect(formatCountdown(0)).toBe('0:00.0');
    expect(formatCountdown(-5)).toBe('0:00.0');
    expect(formatCountdown(Number.NaN)).toBe('0:00.0');
    expect(formatCountdown(125_000)).toBe('2:05.0');
  });

  it('formats accuracy with trimmed decimals', () => {
    expect(formatAccuracy(null)).toBe('—');
    expect(formatAccuracy(100)).toBe('100%');
    expect(formatAccuracy(98.25)).toBe('98.3%');
    expect(formatAccuracy(0)).toBe('0%');
    expect(formatAccuracy(Number.NaN)).toBe('—');
  });
});

describe('engine snapshot', () => {
  it('exposes a complete read model without mutating the run', () => {
    const engine = makeEngine();
    engine.start(1_000);
    engine.typeText('hX', 2_000);
    const before = { status: engine.status, input: engine.input, mistakes: engine.mistakes };
    const snapshot = engine.snapshot(3_000);
    expect(snapshot).toMatchObject({
      status: 'typing',
      difficultyId: 'easy',
      prompt: PASSAGE,
      input: 'hX',
      cursor: 2,
      correctChars: 1,
      wrongChars: 1,
      mistakes: 1,
      keystrokes: 2,
      elapsedMs: 2_000,
      remainingMs: 58_000,
      limitMs: ROUND_MS,
      finishReason: null,
    });
    expect(snapshot.accuracy).toBe(50);
    expect(snapshot.progress).toBeCloseTo(2 / PASSAGE.length, 5);
    expect(engine.status).toBe(before.status);
    expect(engine.input).toBe(before.input);
    expect(engine.mistakes).toBe(before.mistakes);
  });
});
