import { describe, expect, it } from 'vitest';
import {
  ALPHABET,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  WORD_CATEGORY_IDS,
  WORD_CATEGORY_LABELS,
  WORDS,
  WordGuessEngine,
  applyRoundResult,
  findWord,
  getDifficulty,
  isDifficultyId,
  normalizeLetter,
  pickWord,
  poolForDifficulty,
  sanitizeStats,
  type WordEntry,
} from './engine';

const PANDA: WordEntry = { word: 'PANDA', meaning: '熊猫', category: 'animal' };

/** 固定随机源，便于断言选词与提示。 */
function seeded(values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index] ?? values[values.length - 1] ?? 0;
    index += 1;
    return value;
  };
}

describe('word list', () => {
  it('contains a broad, duplicate-free original vocabulary', () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(80);
    const spellings = new Set<string>();
    for (const entry of WORDS) {
      expect(entry.word).toMatch(/^[A-Z]{4,12}$/);
      expect(entry.meaning.trim().length).toBeGreaterThan(0);
      expect(WORD_CATEGORY_IDS).toContain(entry.category);
      expect(spellings.has(entry.word)).toBe(false);
      spellings.add(entry.word);
    }
  });

  it('has a label for every category', () => {
    for (const category of WORD_CATEGORY_IDS) {
      expect(WORD_CATEGORY_LABELS[category].trim().length).toBeGreaterThan(0);
    }
  });

  it('covers every category with several words', () => {
    for (const category of WORD_CATEGORY_IDS) {
      const count = WORDS.filter((entry) => entry.category === category).length;
      expect(count).toBeGreaterThanOrEqual(10);
    }
  });

  it('offers both short and long words', () => {
    const lengths = WORDS.map((entry) => entry.word.length);
    expect(Math.min(...lengths)).toBe(4);
    expect(Math.max(...lengths)).toBe(12);
  });

  it('builds a non-empty pool for each difficulty and respects its length range', () => {
    for (const difficulty of DIFFICULTIES) {
      const pool = poolForDifficulty(difficulty.id);
      expect(pool.length).toBeGreaterThanOrEqual(10);
      for (const entry of pool) {
        expect(entry.word.length).toBeGreaterThanOrEqual(difficulty.minLength);
        expect(entry.word.length).toBeLessThanOrEqual(difficulty.maxLength);
      }
    }
  });

  it('looks words up case-insensitively', () => {
    expect(findWord('panda')?.meaning).toBe('熊猫');
    expect(findWord('  Panda ')?.word).toBe('PANDA');
    expect(findWord('NOTAWORD')).toBeUndefined();
  });
});

describe('difficulty', () => {
  it('exposes the three expected tiers with sane limits', () => {
    expect(DIFFICULTIES.map((difficulty) => difficulty.id)).toEqual(['easy', 'normal', 'hard']);
    for (const difficulty of DIFFICULTIES) {
      expect(difficulty.lives).toBeGreaterThanOrEqual(6);
      expect(difficulty.lives).toBeLessThanOrEqual(8);
      expect(difficulty.hints).toBeGreaterThanOrEqual(1);
      expect(difficulty.minLength).toBeGreaterThanOrEqual(4);
      expect(difficulty.maxLength).toBeLessThanOrEqual(12);
      expect(difficulty.minLength).toBeLessThanOrEqual(difficulty.maxLength);
    }
  });

  it('validates and resolves ids', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('nightmare')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(getDifficulty('hard').lives).toBe(6);
    expect(() => getDifficulty('bogus' as never)).toThrow();
    expect(isDifficultyId(DEFAULT_DIFFICULTY)).toBe(true);
  });
});

describe('pickWord', () => {
  it('is deterministic for a given random source', () => {
    const pool = poolForDifficulty('easy');
    expect(pickWord('easy', () => 0)?.word).toBe(pool[0]!.word);
    expect(pickWord('easy', () => 0.999_999)?.word).toBe(pool[pool.length - 1]!.word);
    expect(pickWord('normal', seeded([0.42]))?.word).toBe(pickWord('normal', seeded([0.42]))?.word);
  });

  it('clamps out-of-range random values instead of throwing', () => {
    const pool = poolForDifficulty('hard');
    expect(pickWord('hard', () => Number.NaN).word).toBe(pool[0]!.word);
    expect(pickWord('hard', () => -3).word).toBe(pool[0]!.word);
    expect(pickWord('hard', () => 9).word).toBe(pool[pool.length - 1]!.word);
  });

  it('avoids repeating the previous word when it can', () => {
    const pool = poolForDifficulty('easy');
    expect(pickWord('easy', () => 0, pool[0]!.word)?.word).toBe(pool[1]!.word);
    expect(pickWord('easy', () => 0, 'not-in-pool')?.word).toBe(pool[0]!.word);
  });

  it('always returns a word inside the difficulty range', () => {
    for (const difficulty of DIFFICULTIES) {
      for (const value of [0, 0.25, 0.5, 0.75, 0.99]) {
        const entry = pickWord(difficulty.id, () => value);
        expect(entry.word.length).toBeGreaterThanOrEqual(difficulty.minLength);
        expect(entry.word.length).toBeLessThanOrEqual(difficulty.maxLength);
      }
    }
  });
});

describe('normalizeLetter', () => {
  it('accepts single letters in either case', () => {
    expect(normalizeLetter('a')).toBe('A');
    expect(normalizeLetter(' Z ')).toBe('Z');
  });

  it('rejects everything else', () => {
    expect(normalizeLetter('')).toBeNull();
    expect(normalizeLetter('ab')).toBeNull();
    expect(normalizeLetter('1')).toBeNull();
    expect(normalizeLetter('中')).toBeNull();
    expect(normalizeLetter(null)).toBeNull();
    expect(normalizeLetter(42)).toBeNull();
  });
});

describe('WordGuessEngine', () => {
  it('starts a fresh round from the selected difficulty', () => {
    const engine = new WordGuessEngine({ difficulty: 'hard', rng: () => 0 });
    expect(engine.status).toBe('playing');
    expect(engine.lives).toBe(getDifficulty('hard').lives);
    expect(engine.hintsLeft).toBe(getDifficulty('hard').hints);
    expect(engine.round).toBe(1);
    expect(engine.wordLength).toBe(engine.answer.length);
    expect(engine.guessed.size).toBe(0);
    expect(engine.hiddenLetters.length).toBeGreaterThan(0);
  });

  it('reveals every occurrence of a correct letter', () => {
    const engine = new WordGuessEngine({ entry: findWord('BANANA')!, difficulty: 'easy' });
    const outcome = engine.guessLetter('a');
    expect(outcome.kind).toBe('correct');
    if (outcome.kind !== 'correct') return;
    expect(outcome.positions).toEqual([1, 3, 5]);
    expect(outcome.won).toBe(false);
    expect(outcome.lives).toBe(engine.maxLives);
    expect(engine.letters.map((letter) => letter.revealed)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    expect(engine.letterState('a')).toBe('correct');
  });

  it('spends a life on a wrong letter', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    const outcome = engine.guessLetter('z');
    expect(outcome).toEqual({
      kind: 'wrong',
      letter: 'Z',
      lives: engine.maxLives - 1,
      lost: false,
    });
    expect(engine.status).toBe('playing');
    expect(engine.letterState('Z')).toBe('wrong');
    expect(engine.wrongLetters).toEqual(['Z']);
  });

  it('does not spend a life when the same letter is guessed twice', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    engine.guessLetter('P');
    const livesBefore = engine.lives;
    expect(engine.guessLetter('p')).toEqual({ kind: 'repeat', letter: 'P', correct: true });
    engine.guessLetter('X');
    const afterWrong = engine.lives;
    expect(engine.guessLetter('x')).toEqual({ kind: 'repeat', letter: 'X', correct: false });
    expect(engine.lives).toBe(afterWrong);
    expect(engine.lives).toBe(livesBefore - 1);
  });

  it('ignores invalid input and input after the round is over', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    expect(engine.guessLetter('')).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.guessLetter('ab')).toEqual({ kind: 'ignored', reason: 'invalid' });
    for (const letter of ['P', 'A', 'N', 'D']) engine.guessLetter(letter);
    expect(engine.status).toBe('won');
    expect(engine.guessLetter('E')).toEqual({ kind: 'ignored', reason: 'finished' });
  });

  it('wins once every letter is revealed', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    engine.guessLetter('p');
    engine.guessLetter('a');
    engine.guessLetter('n');
    const outcome = engine.guessLetter('d');
    expect(outcome.kind).toBe('correct');
    if (outcome.kind !== 'correct') return;
    expect(outcome.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.finished).toBe(true);
    expect(engine.letters.every((letter) => letter.revealed)).toBe(true);
    expect(engine.hiddenLetters).toEqual([]);
  });

  it('loses when every life is spent and still exposes the answer', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'easy' });
    const wrong = [...ALPHABET].filter((letter) => !PANDA.word.includes(letter)).slice(0, 8);
    let last: ReturnType<WordGuessEngine['guessLetter']> | null = null;
    for (const letter of wrong) last = engine.guessLetter(letter);
    expect(last).toMatchObject({ kind: 'wrong', lost: true, lives: 0 });
    expect(engine.status).toBe('lost');
    expect(engine.lives).toBe(0);
    expect(engine.answer).toBe('PANDA');
    expect(engine.meaning).toBe('熊猫');
    expect(engine.categoryLabel).toBe('动物');
    expect(engine.canHint).toBe(false);
  });

  it('stops counting wrong guesses at zero lives', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'easy' });
    for (const letter of [...ALPHABET].filter((value) => !PANDA.word.includes(value))) {
      engine.guessLetter(letter);
    }
    expect(engine.lives).toBe(0);
    expect(engine.status).toBe('lost');
  });

  it('reveals a hidden letter with a hint and marks it as hinted', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    const outcome = engine.useHint();
    expect(outcome.kind).toBe('revealed');
    if (outcome.kind !== 'revealed') return;
    expect(PANDA.word).toContain(outcome.letter);
    expect(engine.hintsLeft).toBe(engine.maxHints - 1);
    expect(engine.letterState(outcome.letter)).toBe('hinted');
    expect(engine.isRevealed(outcome.letter)).toBe(true);
    expect(engine.letters.some((letter) => letter.revealed && letter.fromHint)).toBe(true);
  });

  it('exhausts the hint budget', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    expect(engine.useHint().kind).toBe('revealed');
    expect(engine.useHint().kind).toBe('revealed');
    expect(engine.hintsLeft).toBe(0);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'exhausted' });
    expect(engine.canHint).toBe(false);
  });

  it('can win through hints', () => {
    const entry = findWord('LION')!;
    const engine = new WordGuessEngine({ entry, difficulty: 'easy', rng: () => 0 });
    engine.guessLetter('L');
    const first = engine.useHint();
    const second = engine.useHint();
    const third = engine.useHint();
    expect(first.kind).toBe('revealed');
    expect(second.kind).toBe('revealed');
    expect(third.kind).toBe('revealed');
    if (third.kind !== 'revealed') return;
    expect(third.won).toBe(true);
    expect(engine.status).toBe('won');
  });

  it('refuses hints after the round finishes', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    for (const letter of ['P', 'A', 'N', 'D']) engine.guessLetter(letter);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'finished' });
  });

  it('starts a new word with reset state and the same difficulty', () => {
    const engine = new WordGuessEngine({
      entry: PANDA,
      difficulty: 'hard',
      rng: seeded([0.3, 0.7]),
    });
    engine.guessLetter('P');
    engine.guessLetter('Z');
    engine.useHint();
    const previous = engine.answer;
    engine.nextWord();
    expect(engine.answer).not.toBe(previous);
    expect(engine.status).toBe('playing');
    expect(engine.lives).toBe(engine.maxLives);
    expect(engine.hintsLeft).toBe(engine.maxHints);
    expect(engine.guessed.size).toBe(0);
    expect(engine.hinted.size).toBe(0);
    expect(engine.round).toBe(2);
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.answer.length).toBeGreaterThanOrEqual(getDifficulty('hard').minLength);
    expect(engine.answer.length).toBeLessThanOrEqual(getDifficulty('hard').maxLength);
  });

  it('switches difficulty with fresh lives and hints', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'easy', rng: () => 0 });
    engine.guessLetter('Z');
    engine.setDifficulty('hard');
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.lives).toBe(getDifficulty('hard').lives);
    expect(engine.hintsLeft).toBe(getDifficulty('hard').hints);
    expect(engine.status).toBe('playing');
    expect(engine.guessed.size).toBe(0);
    expect(engine.answer.length).toBeGreaterThanOrEqual(7);
  });

  it('reports per-letter states for the on-screen keyboard', () => {
    const engine = new WordGuessEngine({ entry: PANDA, difficulty: 'normal' });
    expect(engine.letterState('P')).toBe('unused');
    engine.guessLetter('P');
    expect(engine.letterState('P')).toBe('correct');
    engine.guessLetter('Q');
    expect(engine.letterState('Q')).toBe('wrong');
    engine.useHint();
    const hinted = [...engine.hinted][0]!;
    expect(engine.letterState(hinted)).toBe('hinted');
    expect(engine.correctLetters).toContain('P');
  });
});

describe('stats', () => {
  it('sanitizes corrupt persisted data', () => {
    expect(sanitizeStats(null)).toEqual(EMPTY_STATS);
    expect(sanitizeStats('nope')).toEqual(EMPTY_STATS);
    expect(
      sanitizeStats({ streak: -2, bestStreak: 'x', rounds: 1.9, wins: 3, losses: -1 }),
    ).toEqual({
      streak: 0,
      bestStreak: 0,
      rounds: 3,
      wins: 3,
      losses: 0,
    });
  });

  it('keeps best streak at least the current streak and rounds at least wins + losses', () => {
    expect(sanitizeStats({ streak: 4, bestStreak: 2, rounds: 1, wins: 2, losses: 1 })).toEqual({
      streak: 4,
      bestStreak: 4,
      rounds: 3,
      wins: 2,
      losses: 1,
    });
  });

  it('caps absurd values instead of overflowing the UI', () => {
    const stats = sanitizeStats({ streak: 1e12, bestStreak: Number.POSITIVE_INFINITY });
    expect(stats.streak).toBe(999_999);
    expect(stats.bestStreak).toBe(999_999);
  });

  it('advances the streak on a win', () => {
    const stats = applyRoundResult({ ...EMPTY_STATS, streak: 2, bestStreak: 2 }, true);
    expect(stats).toEqual({ streak: 3, bestStreak: 3, rounds: 1, wins: 1, losses: 0 });
  });

  it('resets the streak on a loss but keeps the record', () => {
    const before = { streak: 5, bestStreak: 5, rounds: 9, wins: 7, losses: 2 };
    const stats = applyRoundResult(before, false);
    expect(stats).toEqual({ streak: 0, bestStreak: 5, rounds: 10, wins: 7, losses: 3 });
    expect(applyRoundResult(stats, true).bestStreak).toBe(5);
  });

  it('never mutates the input stats', () => {
    const before = { ...EMPTY_STATS };
    const next = applyRoundResult(before, true);
    expect(before).toEqual(EMPTY_STATS);
    expect(next).not.toBe(before);
  });
});
