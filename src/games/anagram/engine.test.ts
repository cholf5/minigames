import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_BEST,
  HINT_PENALTY,
  RUN_SIZE,
  SOLVE_TIME_BONUS_MS,
  WORD_CATEGORY_IDS,
  WORDS,
  AnagramEngine,
  applyRunResult,
  basePointsForLength,
  getDifficulty,
  isDifficultyId,
  normalizeLetter,
  parSecondsForLength,
  pickWords,
  poolForDifficulty,
  sanitizeBest,
  scoreForWord,
  scrambleWord,
  type DifficultyId,
  type RunSummary,
  type WordEntry,
} from './engine';

const BREAD: WordEntry = { word: 'BREAD', meaning: '面包', category: 'food' };
const TOAST: WordEntry = { word: 'TOAST', meaning: '吐司', category: 'food' };

function makeEngine(entries: readonly WordEntry[], difficulty: DifficultyId = 'easy') {
  let time = 0;
  const engine = new AnagramEngine({
    difficulty,
    entries,
    rng: mulberry32(11),
    now: () => time,
  });
  return {
    engine,
    advance(ms: number) {
      time += ms;
    },
    now: () => time,
  };
}

function typeAll(engine: AnagramEngine, word: string, now?: () => number) {
  const outcomes = [];
  for (const letter of word) {
    outcomes.push(engine.typeLetter(letter, now?.()));
  }
  return outcomes;
}

describe('word bank', () => {
  it('holds a large set of unique, valid uppercase words', () => {
    expect(WORDS.length).toBeGreaterThan(100);
    const seen = new Set<string>();
    for (const entry of WORDS) {
      expect(entry.word).toMatch(/^[A-Z]{4,12}$/);
      expect(entry.meaning.trim().length).toBeGreaterThan(0);
      expect(WORD_CATEGORY_IDS).toContain(entry.category);
      expect(seen.has(entry.word)).toBe(false);
      seen.add(entry.word);
    }
  });

  it('covers every category', () => {
    for (const category of WORD_CATEGORY_IDS) {
      expect(WORDS.some((entry) => entry.category === category)).toBe(true);
    }
  });

  it('gives every difficulty enough words in its length range', () => {
    for (const difficulty of DIFFICULTIES) {
      const pool = poolForDifficulty(difficulty.id);
      expect(pool.length).toBeGreaterThanOrEqual(RUN_SIZE * 2);
      for (const entry of pool) {
        expect(entry.word.length).toBeGreaterThanOrEqual(difficulty.minLength);
        expect(entry.word.length).toBeLessThanOrEqual(difficulty.maxLength);
      }
    }
  });

  it('validates difficulty ids and defaults', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('extreme')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(getDifficulty('easy').minLength).toBe(4);
    expect(getDifficulty('hard').maxLength).toBe(12);
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
  });
});

describe('pickWords', () => {
  it('draws a full round of distinct words from the difficulty pool', () => {
    const words = pickWords('normal', mulberry32(3));
    expect(words).toHaveLength(RUN_SIZE);
    expect(new Set(words.map((entry) => entry.word)).size).toBe(RUN_SIZE);
    const pool = new Set(poolForDifficulty('normal').map((entry) => entry.word));
    for (const entry of words) expect(pool.has(entry.word)).toBe(true);
  });

  it('is deterministic for the same seed', () => {
    const first = pickWords('hard', mulberry32(42)).map((entry) => entry.word);
    const second = pickWords('hard', mulberry32(42)).map((entry) => entry.word);
    expect(second).toEqual(first);
    const other = pickWords('hard', mulberry32(43)).map((entry) => entry.word);
    expect(other).not.toEqual(first);
  });

  it('respects custom counts and empty requests', () => {
    expect(pickWords('easy', mulberry32(1), 3)).toHaveLength(3);
    expect(pickWords('easy', mulberry32(1), 0)).toEqual([]);
    expect(pickWords('easy', mulberry32(1), 9999).length).toBe(poolForDifficulty('easy').length);
  });
});

describe('scrambleWord', () => {
  it('always produces a different permutation when one exists', () => {
    for (const entry of WORDS) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const scrambled = scrambleWord(entry.word, mulberry32(seed));
        expect([...scrambled].sort().join('')).toBe([...entry.word].sort().join(''));
        expect(scrambled).not.toBe(entry.word);
      }
    }
  });

  it('is deterministic for the same seed', () => {
    expect(scrambleWord('PLANET', mulberry32(5))).toBe(scrambleWord('PLANET', mulberry32(5)));
  });

  it('falls back safely for one-letter and uniform words', () => {
    expect(scrambleWord('A')).toBe('A');
    expect(scrambleWord('AAAA')).toBe('AAAA');
    expect(scrambleWord('')).toBe('');
  });
});

describe('normalizeLetter', () => {
  it('accepts a single letter in any case and trims spaces', () => {
    expect(normalizeLetter('a')).toBe('A');
    expect(normalizeLetter(' Z ')).toBe('Z');
    expect(normalizeLetter('q')).toBe('Q');
  });

  it('rejects everything else', () => {
    expect(normalizeLetter('ab')).toBeNull();
    expect(normalizeLetter('1')).toBeNull();
    expect(normalizeLetter('')).toBeNull();
    expect(normalizeLetter(null)).toBeNull();
    expect(normalizeLetter(42)).toBeNull();
  });
});

describe('scoring helpers', () => {
  it('rewards longer words with a higher base and par time', () => {
    expect(basePointsForLength(5)).toBe(80);
    expect(basePointsForLength(12)).toBe(136);
    expect(parSecondsForLength(5)).toBe(9.5);
    expect(parSecondsForLength(12)).toBe(20);
  });

  it('adds speed and combo bonuses on top of the base score', () => {
    const slow = scoreForWord(5, 30_000, 0);
    const fast = scoreForWord(5, 0, 0);
    const combo = scoreForWord(5, 0, 2);
    expect(slow).toBe(80);
    expect(fast).toBeGreaterThan(slow);
    expect(combo).toBeGreaterThan(fast);
  });

  it('never drops below the base score for a word', () => {
    expect(scoreForWord(4, 10_000_000, 0)).toBe(basePointsForLength(4));
    expect(scoreForWord(12, 10_000_000, 0)).toBe(basePointsForLength(12));
  });
});

describe('AnagramEngine lifecycle', () => {
  it('starts idle with a scrambled first word and a full clock', () => {
    const { engine } = makeEngine([BREAD, TOAST]);
    expect(engine.status).toBe('idle');
    expect(engine.attempt).toBe('');
    expect(engine.remainingMs).toBe(engine.budgetMs);
    expect(engine.totalWords).toBe(2);
    expect(engine.currentWord).toBe('BREAD');
    expect(engine.currentMeaning).toBe('面包');
    expect(engine.currentCategoryLabel).toBe('食物');
    expect([...engine.scramble].sort().join('')).toBe('ABDER');
    expect(engine.scramble.join('')).not.toBe('BREAD');
    expect(engine.canHint).toBe(false);
  });

  it('only starts once and ignores input before begin', () => {
    const { engine } = makeEngine([BREAD]);
    expect(engine.typeLetter('B')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.begin()).toBe(true);
    expect(engine.begin()).toBe(false);
    expect(engine.status).toBe('playing');
  });

  it('advances through words on correct answers and wins at the end', () => {
    const { engine } = makeEngine([BREAD, TOAST]);
    engine.begin();
    const outcomes = typeAll(engine, 'BREAD');
    const last = outcomes.at(-1)!;
    expect(last.kind).toBe('solved');
    if (last.kind !== 'solved') return;
    expect(last.word).toBe('BREAD');
    expect(last.finished).toBe(false);
    expect(last.solvedCount).toBe(1);
    expect(engine.solvedCount).toBe(1);
    expect(engine.combo).toBe(1);
    expect(engine.score).toBeGreaterThan(0);
    expect(engine.currentWord).toBe('TOAST');
    expect(engine.attempt).toBe('');

    const final = typeAll(engine, 'TOAST').at(-1)!;
    expect(final.kind).toBe('solved');
    if (final.kind !== 'solved') return;
    expect(final.finished).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.solvedCount).toBe(2);
    expect(engine.bestCombo).toBe(2);
    expect(engine.typeLetter('T')).toEqual({ kind: 'ignored', reason: 'inactive' });
  });

  it('rejects wrong words, resets combo and allows a retry', () => {
    const { engine } = makeEngine([BREAD, TOAST]);
    engine.begin();
    const wrong = typeAll(engine, 'DAERB').at(-1)!;
    expect(wrong.kind).toBe('wrong');
    if (wrong.kind === 'wrong') {
      expect(wrong.attempt).toBe('DAERB');
      expect(wrong.mistakes).toBe(1);
    }
    expect(engine.attempt).toBe('');
    expect(engine.mistakes).toBe(1);
    expect(engine.combo).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.currentWord).toBe('BREAD');

    const retry = typeAll(engine, 'BREAD').at(-1)!;
    expect(retry.kind).toBe('solved');
    expect(engine.combo).toBe(1);
  });

  it('rejects letters the word cannot supply', () => {
    const { engine } = makeEngine([BREAD]);
    engine.begin();
    expect(engine.typeLetter('Z')).toEqual({ kind: 'ignored', reason: 'unavailable' });
    expect(engine.attempt).toBe('');
    engine.typeLetter('B');
    engine.typeLetter('B');
    expect(engine.attempt).toBe('B');
  });

  it('rejects malformed input', () => {
    const { engine } = makeEngine([BREAD]);
    engine.begin();
    for (const bad of ['1', '', 'AB', null, 7]) {
      expect(engine.typeLetter(bad)).toEqual({ kind: 'ignored', reason: 'invalid' });
    }
    expect(engine.attempt).toBe('');
  });

  it('supports backspace and clearing the attempt', () => {
    const { engine } = makeEngine([BREAD]);
    engine.begin();
    engine.typeLetter('B');
    engine.typeLetter('R');
    expect(engine.attempt).toBe('BR');
    expect(engine.backspace()).toBe('R');
    expect(engine.attempt).toBe('B');
    expect(engine.clearAttempt()).toBe(1);
    expect(engine.attempt).toBe('');
    expect(engine.backspace()).toBeNull();
  });

  it('requires a complete word for manual submit', () => {
    const { engine } = makeEngine([BREAD]);
    engine.begin();
    engine.typeLetter('B');
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'incomplete' });
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'incomplete' });
  });
});

describe('AnagramEngine timing', () => {
  it('counts down and loses at zero', () => {
    const { engine, advance } = makeEngine([BREAD]);
    engine.begin();
    advance(1_000);
    expect(engine.update()).toBe(engine.budgetMs - 1_000);
    advance(engine.remainingMs);
    expect(engine.update()).toBe(0);
    expect(engine.status).toBe('lost');
    expect(engine.typeLetter('B')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.backspace()).toBeNull();
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'finished' });
  });

  it('freezes while paused and resumes from the same point', () => {
    const { engine, advance } = makeEngine([BREAD]);
    engine.begin();
    advance(5_000);
    expect(engine.update()).toBe(engine.budgetMs - 5_000);
    engine.pause();
    expect(engine.paused).toBe(true);
    advance(30_000);
    expect(engine.update()).toBe(engine.budgetMs - 5_000);
    expect(engine.typeLetter('B')).toEqual({ kind: 'ignored', reason: 'paused' });
    expect(engine.backspace()).toBeNull();
    expect(engine.clearAttempt()).toBe(0);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'paused' });
    engine.resume();
    expect(engine.paused).toBe(false);
    advance(5_000);
    expect(engine.update()).toBe(engine.budgetMs - 10_000);
  });

  it('ignores pause/resume in the wrong state and update before begin', () => {
    const { engine, advance } = makeEngine([BREAD]);
    engine.pause();
    expect(engine.paused).toBe(false);
    advance(2_000);
    expect(engine.update()).toBe(engine.budgetMs);
    engine.begin();
    engine.resume();
    expect(engine.paused).toBe(false);
    advance(3_000);
    expect(engine.update()).toBe(engine.budgetMs - 3_000);
  });

  it('grants a capped time bonus for each solved word', () => {
    const { engine, advance } = makeEngine([BREAD, TOAST]);
    engine.begin();
    advance(10_000);
    const outcome = typeAll(engine, 'BREAD', () => 10_000).at(-1)!;
    expect(outcome.kind).toBe('solved');
    if (outcome.kind !== 'solved') return;
    expect(outcome.timeBonusMs).toBe(SOLVE_TIME_BONUS_MS);
    expect(engine.remainingMs).toBe(engine.budgetMs - 10_000 + SOLVE_TIME_BONUS_MS);

    const { engine: fast } = makeEngine([BREAD, TOAST]);
    fast.begin();
    const instant = typeAll(fast, 'BREAD', () => 0).at(-1)!;
    if (instant.kind !== 'solved') throw new Error('expected solved');
    expect(instant.timeBonusMs).toBe(0);
    expect(fast.remainingMs).toBe(fast.budgetMs);
  });

  it('scores faster solves higher and applies the combo bonus', () => {
    const fast = makeEngine([BREAD, TOAST]);
    fast.engine.begin();
    const fastPoints = typeAll(fast.engine, 'BREAD').at(-1)!;
    if (fastPoints.kind !== 'solved') throw new Error('expected solved');

    const slow = makeEngine([BREAD, TOAST]);
    slow.engine.begin();
    slow.advance(25_000);
    const slowPoints = typeAll(slow.engine, 'BREAD', slow.now).at(-1)!;
    if (slowPoints.kind !== 'solved') throw new Error('expected solved');
    expect(fastPoints.points).toBeGreaterThan(slowPoints.points);

    const combo = typeAll(fast.engine, 'TOAST').at(-1)!;
    if (combo.kind !== 'solved') throw new Error('expected solved');
    expect(combo.points).toBe(fastPoints.points + 12);
  });
});

describe('AnagramEngine hints', () => {
  it('reveals positions from left to right and costs points', () => {
    const { engine } = makeEngine([BREAD, TOAST]);
    engine.begin();
    const first = engine.useHint();
    expect(first.kind).toBe('revealed');
    if (first.kind !== 'revealed') return;
    expect(first.position).toBe(0);
    expect(first.letter).toBe('B');
    expect(first.penalty).toBe(0);
    expect(first.hintsLeft).toBe(2);

    typeAll(engine, 'BREAD');
    const scoreBefore = engine.score;
    const second = engine.useHint();
    expect(second.kind).toBe('revealed');
    if (second.kind !== 'revealed') return;
    expect(second.position).toBe(0);
    expect(second.letter).toBe('T');
    expect(second.penalty).toBe(HINT_PENALTY);
    expect(engine.score).toBe(scoreBefore - HINT_PENALTY);
    expect(engine.hintsUsed).toBe(2);
  });

  it('marks hinted positions in the mask and never reveals a letter twice', () => {
    const { engine } = makeEngine([BREAD]);
    engine.begin();
    engine.useHint();
    engine.useHint();
    expect(engine.hintMask).toEqual(['B', 'R', null, null, null]);
    expect(engine.revealedPositions).toEqual([0, 1]);
    engine.useHint();
    expect(engine.hintMask).toEqual(['B', 'R', 'E', null, null]);
    expect(engine.hintsLeft).toBe(0);
    expect(engine.canHint).toBe(false);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'exhausted' });
  });

  it('reports when every position is already revealed', () => {
    const { engine } = makeEngine([{ word: 'OX', meaning: '公牛', category: 'nature' }]);
    engine.begin();
    engine.useHint();
    engine.useHint();
    expect(engine.revealedPositions).toEqual([0, 1]);
    expect(engine.hintsLeft).toBe(1);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'complete' });
  });

  it('is unavailable while idle or paused', () => {
    const { engine } = makeEngine([BREAD]);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'finished' });
    engine.begin();
    engine.pause();
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'paused' });
  });
});

describe('AnagramEngine tiles', () => {
  it('marks used letter tiles without consuming hinted letters', () => {
    const { engine } = makeEngine([TOAST]);
    engine.begin();
    expect(engine.tileStates().every((tile) => !tile.used)).toBe(true);
    engine.useHint();
    expect(engine.tileStates().every((tile) => !tile.used)).toBe(true);

    engine.typeLetter('T');
    const used = engine.tileStates().filter((tile) => tile.used);
    expect(used).toHaveLength(1);
    expect(used[0]!.letter).toBe('T');

    engine.typeLetter('T');
    expect(engine.tileStates().filter((tile) => tile.used)).toHaveLength(2);
    expect(engine.typeLetter('T')).toEqual({ kind: 'ignored', reason: 'unavailable' });
  });
});

describe('best scores', () => {
  it('sanitizes corrupt persisted values', () => {
    expect(sanitizeBest(null)).toEqual(EMPTY_BEST);
    expect(sanitizeBest('nope')).toEqual(EMPTY_BEST);
    expect(
      sanitizeBest({
        bestScore: -5,
        bestSolved: Number.NaN,
        bestCombo: 'x',
        bestClearMs: 0,
        runs: 3.7,
      }),
    ).toEqual({ bestScore: 0, bestSolved: 0, bestCombo: 0, bestClearMs: null, runs: 3 });
    expect(
      sanitizeBest({
        bestScore: 12.9,
        bestSolved: 6,
        bestCombo: 4,
        bestClearMs: 55_500.4,
        runs: 2,
      }),
    ).toEqual({ bestScore: 12, bestSolved: 6, bestCombo: 4, bestClearMs: 55_500, runs: 2 });
  });

  it('merges a run into the best record and reports new records', () => {
    const summary: RunSummary = {
      score: 320,
      solved: 8,
      bestCombo: 5,
      durationMs: 60_000,
      cleared: true,
    };
    const first = applyRunResult(EMPTY_BEST, summary);
    expect(first.best).toEqual({
      bestScore: 320,
      bestSolved: 8,
      bestCombo: 5,
      bestClearMs: 60_000,
      runs: 1,
    });
    expect(first.scoreRecord).toBe(true);
    expect(first.clearRecord).toBe(true);

    const worse = applyRunResult(first.best, {
      score: 300,
      solved: 6,
      bestCombo: 3,
      durationMs: 80_000,
      cleared: false,
    });
    expect(worse.best.bestScore).toBe(320);
    expect(worse.best.bestSolved).toBe(8);
    expect(worse.best.bestCombo).toBe(5);
    expect(worse.best.bestClearMs).toBe(60_000);
    expect(worse.best.runs).toBe(2);
    expect(worse.scoreRecord).toBe(false);
    expect(worse.clearRecord).toBe(false);
  });

  it('updates the fastest clear even when the score does not improve', () => {
    const best = {
      bestScore: 500,
      bestSolved: 8,
      bestCombo: 7,
      bestClearMs: 70_000,
      runs: 3,
    };
    const result = applyRunResult(best, {
      score: 420,
      solved: 8,
      bestCombo: 6,
      durationMs: 55_000,
      cleared: true,
    });
    expect(result.scoreRecord).toBe(false);
    expect(result.clearRecord).toBe(true);
    expect(result.best.bestClearMs).toBe(55_000);
    expect(result.best.bestScore).toBe(500);
    expect(result.best.runs).toBe(4);
  });

  it('does not report a record for equal scores or unfinished runs', () => {
    const best = {
      bestScore: 300,
      bestSolved: 8,
      bestCombo: 4,
      bestClearMs: 50_000,
      runs: 1,
    };
    const result = applyRunResult(best, {
      score: 300,
      solved: 7,
      bestCombo: 4,
      durationMs: 40_000,
      cleared: false,
    });
    expect(result.scoreRecord).toBe(false);
    expect(result.clearRecord).toBe(false);
    expect(result.best.bestClearMs).toBe(50_000);
  });
});
