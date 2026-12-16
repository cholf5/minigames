import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  CATEGORY_IDS,
  CATEGORY_LABELS,
  DEFAULT_CATEGORY,
  EMPTY_RECORD,
  LIFELINE_LIMIT,
  MAX_SPEED_BONUS,
  QUESTION_BANK,
  QUESTIONS_PER_ROUND,
  QUESTION_TIME_MS,
  TriviaEngine,
  applyRunRecord,
  buildRound,
  comboMultiplier,
  createRoundQuestion,
  formatDuration,
  isCategoryFilter,
  rankFor,
  sanitizeRecord,
  scoreAnswer,
  shuffle,
  type TriviaQuestion,
} from './engine';

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

function sampleQuestions(count = 10): TriviaQuestion[] {
  return QUESTION_BANK.slice(0, count);
}

function correctIndex(engine: TriviaEngine): number {
  return engine.current!.answerIndex;
}

describe('question bank', () => {
  it('ships a substantial original bank across six categories', () => {
    expect(QUESTION_BANK.length).toBeGreaterThanOrEqual(120);
    expect(CATEGORY_IDS).toHaveLength(6);
    for (const category of CATEGORY_IDS) {
      const pool = QUESTION_BANK.filter((question) => question.category === category);
      expect(pool.length).toBeGreaterThanOrEqual(QUESTIONS_PER_ROUND);
      expect(CATEGORY_LABELS[category].trim().length).toBeGreaterThan(0);
    }
  });

  it('has unique ids and unique prompts', () => {
    const ids = QUESTION_BANK.map((question) => question.id);
    const prompts = QUESTION_BANK.map((question) => question.prompt);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(prompts).size).toBe(prompts.length);
  });

  it('gives every question four distinct, non-empty options and a valid answer', () => {
    for (const question of QUESTION_BANK) {
      expect(question.prompt.trim().length).toBeGreaterThan(0);
      expect(question.explanation.trim().length).toBeGreaterThan(0);
      expect(question.options).toHaveLength(4);
      for (const option of question.options) expect(option.trim().length).toBeGreaterThan(0);
      const normalized = question.options.map((option) => option.trim().toLowerCase());
      expect(new Set(normalized).size).toBe(4);
      expect(Number.isInteger(question.answer)).toBe(true);
      expect(question.answer).toBeGreaterThanOrEqual(0);
      expect(question.answer).toBeLessThan(4);
      expect(CATEGORY_IDS).toContain(question.category);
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

  it('keeps the correct answer attached to its option when shuffling', () => {
    for (const question of QUESTION_BANK) {
      const round = createRoundQuestion(question, seeded(question.id.length + question.answer));
      expect([...round.order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
      expect(round.options).toHaveLength(4);
      round.options.forEach((option, index) => {
        expect(option).toBe(question.options[round.order[index]!]);
      });
      expect(round.options[round.answerIndex]).toBe(question.options[question.answer]);
    }
  });

  it('draws ten non-repeating questions for a mixed round', () => {
    const round = buildRound({ rng: seeded(42) });
    expect(round).toHaveLength(QUESTIONS_PER_ROUND);
    const ids = round.map((item) => item.question.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('filters by category and never exceeds the pool size', () => {
    for (const category of CATEGORY_IDS) {
      const round = buildRound({ category, count: 999, rng: seeded(11) });
      expect(round.length).toBeGreaterThanOrEqual(QUESTIONS_PER_ROUND);
      expect(round.length).toBeLessThanOrEqual(
        QUESTION_BANK.filter((question) => question.category === category).length,
      );
      for (const item of round) expect(item.question.category).toBe(category);
      expect(new Set(round.map((item) => item.question.id)).size).toBe(round.length);
    }
    expect(buildRound({ category: 'mixed', count: 4, rng: seeded(5) })).toHaveLength(4);
  });

  it('accepts only known category filters', () => {
    expect(isCategoryFilter('mixed')).toBe(true);
    expect(isCategoryFilter('science')).toBe(true);
    expect(isCategoryFilter('space')).toBe(false);
    expect(isCategoryFilter(null)).toBe(false);
    expect(DEFAULT_CATEGORY).toBe('mixed');
  });
});

describe('scoring', () => {
  it('adds a speed bonus capped at the question limit', () => {
    expect(scoreAnswer(0, 1)).toBe(100);
    expect(scoreAnswer(QUESTION_TIME_MS, 1)).toBe(100 + MAX_SPEED_BONUS);
    expect(scoreAnswer(QUESTION_TIME_MS / 2, 1)).toBe(130);
    expect(scoreAnswer(-500, 1)).toBe(100);
    expect(scoreAnswer(999_999, 1)).toBe(100 + MAX_SPEED_BONUS);
  });

  it('grows the combo multiplier up to two times', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBe(1.25);
    expect(comboMultiplier(3)).toBe(1.5);
    expect(comboMultiplier(5)).toBe(2);
    expect(comboMultiplier(50)).toBe(2);
    expect(scoreAnswer(12_000, 2)).toBe(185);
  });
});

describe('TriviaEngine', () => {
  it('starts in a ready state and begins the round explicitly', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(1) });
    expect(engine.status).toBe('ready');
    expect(engine.total).toBe(10);
    expect(engine.summary()).toBeNull();
    expect(engine.questionRemainingMs(0)).toBe(QUESTION_TIME_MS);
    expect(engine.start(1000)).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.start(2000)).toBe(false);
  });

  it('scores a correct answer with speed bonus and combo', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(2) });
    engine.start(0);
    const outcome = engine.answer(correctIndex(engine), 3000);
    expect(outcome.kind).toBe('correct');
    if (outcome.kind === 'ignored') throw new Error('unexpected');
    expect(outcome.points).toBe(148);
    expect(outcome.combo).toBe(1);
    expect(outcome.score).toBe(148);
    expect(engine.score).toBe(148);
    expect(engine.correctCount).toBe(1);
    expect(engine.status).toBe('feedback');
    expect(engine.answers).toHaveLength(1);
    expect(engine.answers[0]!.timeLeftMs).toBe(12_000);
    expect(engine.answers[0]!.correctAnswer).toBe(
      engine.current!.options[engine.current!.answerIndex],
    );

    expect(engine.next(3001)).toBe('next');
    expect(engine.status).toBe('playing');
    expect(engine.combo).toBe(1);
    expect(engine.questionRemainingMs(3001)).toBe(QUESTION_TIME_MS);
  });

  it('resets the combo on a wrong answer and never awards points', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(3) });
    engine.start(0);
    engine.answer(correctIndex(engine), 1000);
    engine.next(1001);
    const wrongIndex = (correctIndex(engine) + 1) % 4;
    const outcome = engine.answer(wrongIndex, 4000);
    expect(outcome.kind).toBe('wrong');
    if (outcome.kind === 'ignored') throw new Error('unexpected');
    expect(outcome.points).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.bestCombo).toBe(1);
    expect(engine.correctCount).toBe(1);
    expect(engine.score).toBeGreaterThan(0);
    expect(engine.answers[1]!.selectedAnswer).toBe(engine.current!.options[wrongIndex]);
  });

  it('treats an expired question as a timeout', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(4) });
    engine.start(0);
    expect(engine.expireIfNeeded(14_999)).toBeNull();
    const outcome = engine.expireIfNeeded(15_000);
    expect(outcome?.kind).toBe('timeout');
    expect(outcome?.points).toBe(0);
    expect(engine.status).toBe('feedback');
    expect(engine.answers[0]!.selectedIndex).toBeNull();
    expect(engine.answers[0]!.timeLeftMs).toBe(0);

    engine.next(15_001);
    expect(engine.answer(correctIndex(engine), 30_001)?.kind).toBe('timeout');
    expect(engine.combo).toBe(0);
  });

  it('freezes question and total timers while paused', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(5) });
    engine.start(0);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.questionRemainingMs(10_000)).toBe(13_000);
    expect(engine.elapsedMs(10_000)).toBe(2000);
    expect(engine.answer(correctIndex(engine), 10_000).kind).toBe('ignored');
    expect(engine.expireIfNeeded(99_999)).toBeNull();
    expect(engine.resume(10_000)).toBe(true);
    expect(engine.questionRemainingMs(11_000)).toBe(12_000);
    expect(engine.elapsedMs(11_000)).toBe(3000);
    expect(engine.pause(11_000)).toBe(true);
    expect(engine.resume(12_000)).toBe(true);
    expect(engine.elapsedMs(12_000)).toBe(3000);
  });

  it('blocks pause/resume in invalid states', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(6) });
    expect(engine.pause(0)).toBe(false);
    engine.start(0);
    expect(engine.resume(1)).toBe(false);
    expect(engine.pause(1)).toBe(true);
    expect(engine.pause(2)).toBe(false);
  });

  it('removes exactly two wrong options with the 50/50 lifeline', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(7) });
    engine.start(0);
    const answer = correctIndex(engine);
    const outcome = engine.useLifeline();
    expect(outcome.kind).toBe('eliminated');
    if (outcome.kind !== 'eliminated') throw new Error('unexpected');
    expect(outcome.removed).toHaveLength(2);
    expect(outcome.removed).not.toContain(answer);
    expect(engine.eliminated).toEqual(outcome.removed);
    expect(engine.lifelinesLeft).toBe(LIFELINE_LIMIT - 1);
    expect(engine.useLifeline()).toEqual({ kind: 'noop', reason: 'used' });
    expect(engine.answer(outcome.removed[0]!, 1000).kind).toBe('ignored');
    expect(engine.lifelinesLeft).toBe(LIFELINE_LIMIT - 1);
    expect(engine.canUseLifeline).toBe(false);
  });

  it('allows one 50/50 per question until the round budget runs out', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(3), rng: seeded(8) });
    engine.start(0);
    expect(engine.useLifeline().kind).toBe('eliminated');
    engine.answer(correctIndex(engine), 1000);
    engine.next(1001);
    expect(engine.useLifeline().kind).toBe('eliminated');
    expect(engine.lifelinesLeft).toBe(0);
    engine.answer(correctIndex(engine), 2000);
    engine.next(2001);
    expect(engine.useLifeline()).toEqual({ kind: 'noop', reason: 'exhausted' });
    expect(engine.canUseLifeline).toBe(false);
  });

  it('finishes after the last question and returns a summary', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(9) });
    engine.start(0);
    let now = 0;
    for (let index = 0; index < engine.total; index += 1) {
      now += 1000;
      const answer = correctIndex(engine);
      const outcome = engine.answer(answer, now);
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
    expect(engine.next(now + 10_000)).toBe('ignored');
    expect(engine.pause(now + 10_000)).toBe(false);
  });

  it('ignores invalid, repeated and out-of-order actions', () => {
    const engine = new TriviaEngine({ questions: sampleQuestions(), rng: seeded(10) });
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

    expect(rankFor(10, 10).title).toBe('知识大师');
    expect(rankFor(8, 10).title).toBe('博学达人');
    expect(rankFor(6, 10).title).toBe('稳步前进');
    expect(rankFor(4, 10).title).toBe('初露锋芒');
    expect(rankFor(1, 10).title).toBe('再接再厉');
    expect(rankFor(99, 10).title).toBe('知识大师');
    expect(rankFor(0, 10).title).toBe('再接再厉');
  });
});
