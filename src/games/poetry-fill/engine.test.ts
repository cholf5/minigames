import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BLANK_CHAR,
  BASE_POINTS,
  EMPTY_RECORD,
  HINT_LIMIT,
  MAX_SPEED_BONUS,
  POETRY_BANK,
  PoetryFillEngine,
  QUESTIONS_PER_ROUND,
  QUESTION_TIME_MS,
  applyRunRecord,
  blankVerse,
  buildFragmentPool,
  buildRound,
  comboMultiplier,
  createRoundQuestion,
  findAnswerIndex,
  formatDuration,
  isValidPoem,
  rankFor,
  sanitizeRecord,
  scoreAnswer,
  shuffle,
  splitVerse,
  type PoemQuestion,
} from './engine';

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

function sampleQuestions(count = 10): PoemQuestion[] {
  return POETRY_BANK.slice(0, count);
}

function correctIndex(engine: PoetryFillEngine): number {
  return engine.current!.answerIndex;
}

function wrongIndex(engine: PoetryFillEngine): number {
  const round = engine.current!;
  return round.options.findIndex((_, index) => index !== round.answerIndex);
}

describe('poetry bank', () => {
  it('ships a substantial public-domain bank', () => {
    expect(POETRY_BANK.length).toBeGreaterThanOrEqual(100);
    expect(POETRY_BANK.length).toBeLessThanOrEqual(150);
  });

  it('has unique ids and unique verse/answer pairs', () => {
    const ids = POETRY_BANK.map((poem) => poem.id);
    const pairs = POETRY_BANK.map((poem) => `${poem.verse}|${poem.answer}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('keeps every answer inside its verse exactly once', () => {
    for (const poem of POETRY_BANK) {
      expect(findAnswerIndex(poem)).toBeGreaterThanOrEqual(0);
      expect(poem.verse.split(poem.answer)).toHaveLength(2);
      expect(poem.answer).not.toMatch(/[，。？！；：、]/);
      expect(poem.verse.length).toBeGreaterThan(poem.answer.length);
    }
  });

  it('fills every poem with author, dynasty, title and a valid mode', () => {
    expect(new Set(POETRY_BANK.map((poem) => poem.dynasty))).toEqual(
      new Set(['唐', '宋', '元', '明', '清', '五代']),
    );
    expect(new Set(POETRY_BANK.map((poem) => poem.mode))).toEqual(new Set(['line', 'word']));
    for (const poem of POETRY_BANK) {
      expect(isValidPoem(poem)).toBe(true);
      expect(poem.poet.trim().length).toBeGreaterThan(0);
      expect(poem.title.trim().length).toBeGreaterThan(0);
      expect(poem.id).toMatch(/^poem-\d{3}$/);
      const clauses = poem.verse.split(/[，。？！；：、]/).filter(Boolean);
      expect(poem.mode).toBe(clauses.includes(poem.answer) ? 'line' : 'word');
    }
    expect(POETRY_BANK.filter((poem) => poem.mode === 'line').length).toBeGreaterThan(30);
    expect(POETRY_BANK.filter((poem) => poem.mode === 'word').length).toBeGreaterThan(30);
  });

  it('rejects malformed poems', () => {
    const base: PoemQuestion = {
      id: 'bad',
      dynasty: '唐',
      poet: '佚名',
      title: '无题',
      verse: '春风又绿江南岸，',
      answer: '江南岸',
      mode: 'word',
    };
    expect(isValidPoem(base)).toBe(true);
    expect(findAnswerIndex({ verse: '春风又绿江南岸，', answer: '不存在' })).toBe(-1);
    expect(findAnswerIndex({ verse: '春春，', answer: '春' })).toBe(-1);
    expect(findAnswerIndex({ verse: '春风，', answer: '风，' })).toBe(-1);
    expect(findAnswerIndex({ verse: '春风，', answer: '' })).toBe(-1);
    expect(isValidPoem({ ...base, poet: ' ' })).toBe(false);
    expect(isValidPoem({ ...base, verse: '' })).toBe(false);
  });
});

describe('prompt building', () => {
  it('replaces a whole line with equal-length blanks', () => {
    const poem: PoemQuestion = {
      id: 'demo',
      dynasty: '唐',
      poet: '李白',
      title: '静夜思',
      verse: '床前明月光，疑是地上霜。',
      answer: '疑是地上霜',
      mode: 'line',
    };
    expect(blankVerse(poem)).toBe(`床前明月光，${BLANK_CHAR.repeat(5)}。`);
    expect(splitVerse(poem)).toEqual({
      before: '床前明月光，',
      answer: '疑是地上霜',
      after: '。',
    });
  });

  it('splits a word blank inside a clause without losing punctuation', () => {
    const poem: PoemQuestion = {
      id: 'demo-word',
      dynasty: '唐',
      poet: '李白',
      title: '秋浦歌',
      verse: '白发三千丈，缘愁似个长。',
      answer: '三千丈',
      mode: 'word',
    };
    const parts = splitVerse(poem);
    expect(parts).toEqual({ before: '白发', answer: '三千丈', after: '，缘愁似个长。' });
    expect(blankVerse(poem)).toBe(`白发${BLANK_CHAR.repeat(3)}，缘愁似个长。`);
  });

  it('never leaves the answer visible in the prompt', () => {
    for (const poem of POETRY_BANK) {
      const prompt = blankVerse(poem);
      expect(prompt).toContain(BLANK_CHAR.repeat(poem.answer.length));
      expect(prompt.includes(poem.answer)).toBe(false);
    }
  });
});

describe('shuffle and round building', () => {
  it('is a permutation and is deterministic with a seeded rng', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const first = shuffle(input, seeded(7));
    const second = shuffle(input, seeded(7));
    expect(first).toEqual(second);
    expect([...first].sort((a, b) => a - b)).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('gives every poem four distinct options with the answer attached', () => {
    for (const [index, poem] of POETRY_BANK.entries()) {
      const round = createRoundQuestion(poem, seeded(index + 1));
      expect(round.options).toHaveLength(4);
      expect(new Set(round.options).size).toBe(4);
      expect(round.options[round.answerIndex]).toBe(poem.answer);
      expect(round.answerIndex).toBeGreaterThanOrEqual(0);
      expect(round.answerIndex).toBeLessThan(4);
      for (const option of round.options) expect(option.trim().length).toBeGreaterThan(0);
      expect(round.prompt).toBe(blankVerse(poem));
    }
  });

  it('is deterministic for a seeded rng and does not mutate the bank', () => {
    const poem = POETRY_BANK[0]!;
    const first = createRoundQuestion(poem, seeded(99));
    const second = createRoundQuestion(poem, seeded(99));
    expect(first.options).toEqual(second.options);
    expect(first.answerIndex).toBe(second.answerIndex);
    expect(poem.answer).toBe('疑是地上霜');
  });

  it('draws ten non-repeating questions for a round', () => {
    const round = buildRound({ rng: seeded(42) });
    expect(round).toHaveLength(QUESTIONS_PER_ROUND);
    const ids = round.map((item) => item.poem.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of round) expect(item.options).toHaveLength(4);
  });

  it('never exceeds the bank size and honours explicit poems', () => {
    const all = buildRound({ count: 999, rng: seeded(11) });
    expect(all).toHaveLength(POETRY_BANK.length);
    expect(new Set(all.map((item) => item.poem.id)).size).toBe(POETRY_BANK.length);

    const explicit = buildRound({ poems: sampleQuestions(3), rng: seeded(5) });
    expect(explicit.map((item) => item.poem.id)).toEqual(sampleQuestions(3).map((poem) => poem.id));
    expect(buildRound({ count: 0 })).toHaveLength(0);
  });

  it('groups candidate fragments by character length', () => {
    const pool = buildFragmentPool();
    expect(pool.get(3)!.length).toBeGreaterThanOrEqual(40);
    expect(pool.get(4)!.length).toBeGreaterThanOrEqual(10);
    for (const [length, fragments] of pool) {
      for (const fragment of fragments) {
        expect(Array.from(fragment).length).toBe(length);
        expect(fragment).not.toMatch(/[，。？！；：、]/);
      }
    }
    const small = buildFragmentPool([POETRY_BANK[0]!]);
    expect(small.get(5)).toContain('床前明月光');
    expect(small.get(5)).toContain('疑是地上霜');
  });
});

describe('scoring', () => {
  it('adds a speed bonus capped at the question limit', () => {
    expect(scoreAnswer(0, 1)).toBe(BASE_POINTS);
    expect(scoreAnswer(QUESTION_TIME_MS, 1)).toBe(BASE_POINTS + MAX_SPEED_BONUS);
    expect(scoreAnswer(QUESTION_TIME_MS / 2, 1)).toBe(130);
    expect(scoreAnswer(-500, 1)).toBe(BASE_POINTS);
    expect(scoreAnswer(999_999, 1)).toBe(BASE_POINTS + MAX_SPEED_BONUS);
  });

  it('grows the combo multiplier up to two times', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBe(1.2);
    expect(comboMultiplier(3)).toBeCloseTo(1.4);
    expect(comboMultiplier(6)).toBe(2);
    expect(comboMultiplier(50)).toBe(2);
    expect(scoreAnswer(QUESTION_TIME_MS, 3)).toBe(224);
    expect(comboMultiplier(Number.NaN)).toBe(1);
  });
});

describe('PoetryFillEngine', () => {
  it('starts in a ready state and begins the round explicitly', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(1) });
    expect(engine.status).toBe('ready');
    expect(engine.total).toBe(10);
    expect(engine.summary()).toBeNull();
    expect(engine.questionRemainingMs(0)).toBe(QUESTION_TIME_MS);
    expect(engine.canUseHint).toBe(false);
    expect(engine.start(1000)).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.start(2000)).toBe(false);
  });

  it('scores a correct answer with speed bonus and combo', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(2) });
    engine.start(0);
    const outcome = engine.answer(correctIndex(engine), 3000);
    expect(outcome.kind).toBe('correct');
    if (outcome.kind === 'ignored') throw new Error('unexpected');
    expect(outcome.points).toBe(scoreAnswer(QUESTION_TIME_MS - 3000, 1));
    expect(outcome.combo).toBe(1);
    expect(outcome.score).toBe(outcome.points);
    expect(engine.score).toBe(outcome.points);
    expect(engine.correctCount).toBe(1);
    expect(engine.status).toBe('feedback');
    expect(engine.answers).toHaveLength(1);
    expect(engine.answers[0]!.timeLeftMs).toBe(QUESTION_TIME_MS - 3000);
    expect(engine.answers[0]!.poet).toBe(engine.current!.poem.poet);
    expect(engine.answers[0]!.verse).toBe(engine.current!.poem.verse);
    expect(engine.answers[0]!.correctAnswer).toBe(
      engine.current!.options[engine.current!.answerIndex],
    );

    expect(engine.next(3001)).toBe('next');
    expect(engine.status).toBe('playing');
    expect(engine.combo).toBe(1);
    expect(engine.questionRemainingMs(3001)).toBe(QUESTION_TIME_MS);
  });

  it('resets the combo on a wrong answer and never awards points', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(3) });
    engine.start(0);
    engine.answer(correctIndex(engine), 1000);
    engine.next(1001);
    const bad = wrongIndex(engine);
    const outcome = engine.answer(bad, 4000);
    expect(outcome.kind).toBe('wrong');
    if (outcome.kind === 'ignored') throw new Error('unexpected');
    expect(outcome.points).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.bestCombo).toBe(1);
    expect(engine.correctCount).toBe(1);
    expect(engine.answers[1]!.selectedAnswer).toBe(engine.current!.options[bad]);
  });

  it('treats an expired question as a timeout', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(4) });
    engine.start(0);
    expect(engine.expireIfNeeded(19_999)).toBeNull();
    const outcome = engine.expireIfNeeded(20_000);
    expect(outcome?.kind).toBe('timeout');
    expect(outcome?.points).toBe(0);
    expect(engine.status).toBe('feedback');
    expect(engine.answers[0]!.selectedIndex).toBeNull();
    expect(engine.answers[0]!.timeLeftMs).toBe(0);

    engine.next(20_001);
    expect(engine.answer(correctIndex(engine), 40_001)?.kind).toBe('timeout');
    expect(engine.combo).toBe(0);
  });

  it('freezes question and total timers while paused', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(5) });
    engine.start(0);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.questionRemainingMs(10_000)).toBe(18_000);
    expect(engine.elapsedMs(10_000)).toBe(2000);
    expect(engine.answer(correctIndex(engine), 10_000).kind).toBe('ignored');
    expect(engine.expireIfNeeded(99_999)).toBeNull();
    expect(engine.resume(10_000)).toBe(true);
    expect(engine.questionRemainingMs(11_000)).toBe(17_000);
    expect(engine.elapsedMs(11_000)).toBe(3000);
    expect(engine.pause(11_000)).toBe(true);
    expect(engine.resume(12_000)).toBe(true);
    expect(engine.elapsedMs(12_000)).toBe(3000);
  });

  it('blocks pause/resume in invalid states', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(6) });
    expect(engine.pause(0)).toBe(false);
    engine.start(0);
    expect(engine.resume(1)).toBe(false);
    expect(engine.pause(1)).toBe(true);
    expect(engine.pause(2)).toBe(false);
  });

  it('hints remove one wrong option, once per question and twice per round', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(7) });
    engine.start(0);
    const answer = correctIndex(engine);
    const outcome = engine.useHint();
    expect(outcome.kind).toBe('eliminated');
    if (outcome.kind !== 'eliminated') throw new Error('unexpected');
    expect(outcome.removed).toBeGreaterThanOrEqual(0);
    expect(outcome.removed).toBeLessThan(4);
    expect(outcome.removed).not.toBe(answer);
    expect(outcome.hintsLeft).toBe(HINT_LIMIT - 1);
    expect(engine.eliminated).toBe(outcome.removed);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'used' });
    expect(engine.answer(outcome.removed, 1000).kind).toBe('ignored');
    expect(engine.canUseHint).toBe(false);

    engine.answer(answer, 1100);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'not-playing' });
    engine.next(1200);
    expect(engine.useHint().kind).toBe('eliminated');
    expect(engine.hintsLeft).toBe(0);
    expect(engine.canUseHint).toBe(false);
    engine.answer(correctIndex(engine), 2000);
    engine.next(2001);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'exhausted' });
  });

  it('refuses hints while paused or before the round starts', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(8) });
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'not-playing' });
    engine.start(0);
    expect(engine.pause(100)).toBe(true);
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.hintsLeft).toBe(HINT_LIMIT);
    engine.resume(200);
    expect(engine.useHint().kind).toBe('eliminated');
  });

  it('finishes after the last question and returns a summary', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(9) });
    engine.start(0);
    let now = 0;
    for (let index = 0; index < engine.total; index += 1) {
      now += 1000;
      const outcome = engine.answer(correctIndex(engine), now);
      expect(outcome.kind).toBe('correct');
      now += 500;
      const next = engine.next(now);
      expect(next).toBe(index === engine.total - 1 ? 'finished' : 'next');
    }
    expect(engine.status).toBe('finished');
    const summary = engine.summary();
    expect(summary).not.toBeNull();
    expect(summary!.total).toBe(10);
    expect(summary!.correctCount).toBe(10);
    expect(summary!.accuracy).toBe(1);
    expect(summary!.bestCombo).toBe(10);
    expect(summary!.score).toBeGreaterThan(0);
    expect(summary!.totalTimeMs).toBeGreaterThan(0);
    expect(summary!.answers).toHaveLength(10);
    expect(new Set(summary!.answers.map((answer) => answer.poemId)).size).toBe(10);
    expect(engine.next(now + 10_000)).toBe('ignored');
    expect(engine.pause(now + 10_000)).toBe(false);
    expect(engine.summary()).toEqual(summary);
  });

  it('ignores invalid, repeated and out-of-order actions', () => {
    const engine = new PoetryFillEngine({ poems: sampleQuestions(), rng: seeded(10) });
    engine.start(0);
    expect(engine.next(1)).toBe('ignored');
    expect(engine.answer(-1, 1)).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.answer(4, 1)).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.answer(0.5, 1)).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.answer(correctIndex(engine), 1000).kind).toBe('correct');
    expect(engine.answer(correctIndex(engine), 1001)).toEqual({
      kind: 'ignored',
      reason: 'not-playing',
    });
    expect(engine.useHint()).toEqual({ kind: 'noop', reason: 'not-playing' });
  });

  it('handles an empty bank safely', () => {
    const engine = new PoetryFillEngine({ bank: [] });
    expect(engine.total).toBe(0);
    expect(engine.start(0)).toBe(true);
    expect(engine.status).toBe('finished');
    expect(engine.summary()?.total).toBe(0);
  });
});

describe('records and presentation helpers', () => {
  it('sanitizes corrupted records', () => {
    expect(sanitizeRecord(null)).toEqual(EMPTY_RECORD);
    expect(sanitizeRecord('broken')).toEqual(EMPTY_RECORD);
    expect(sanitizeRecord({ bestScore: -5, bestCombo: 3.9, rounds: 'x' })).toEqual({
      bestScore: 0,
      bestCombo: 3,
      rounds: 0,
    });
    expect(sanitizeRecord({ bestScore: 900, bestCombo: 7, rounds: 2 })).toEqual({
      bestScore: 900,
      bestCombo: 7,
      rounds: 2,
    });
    expect(sanitizeRecord({ bestScore: Number.POSITIVE_INFINITY })).toEqual(EMPTY_RECORD);
  });

  it('updates the record and reports new bests', () => {
    const first = applyRunRecord(EMPTY_RECORD, { score: 800, bestCombo: 4 });
    expect(first.record).toEqual({ bestScore: 800, bestCombo: 4, rounds: 1 });
    expect(first.newBestScore).toBe(true);
    expect(first.newBestCombo).toBe(true);

    const second = applyRunRecord(first.record, { score: 700, bestCombo: 5 });
    expect(second.record).toEqual({ bestScore: 800, bestCombo: 5, rounds: 2 });
    expect(second.newBestScore).toBe(false);
    expect(second.newBestCombo).toBe(true);

    const third = applyRunRecord('garbage', { score: 100, bestCombo: 1 });
    expect(third.record).toEqual({ bestScore: 100, bestCombo: 1, rounds: 1 });
  });

  it('formats durations and ranks results', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_665_000)).toBe('1:01:05');
    expect(formatDuration(Number.NaN)).toBe('0:00');

    expect(rankFor(10, 10).title).toBe('诗仙');
    expect(rankFor(8, 10).title).toBe('诗圣');
    expect(rankFor(6, 10).title).toBe('才子');
    expect(rankFor(4, 10).title).toBe('书生');
    expect(rankFor(1, 10).title).toBe('蒙童');
    expect(rankFor(99, 10).title).toBe('诗仙');
    expect(rankFor(0, 10).title).toBe('蒙童');
  });
});
