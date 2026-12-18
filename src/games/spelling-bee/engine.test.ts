import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_SETTINGS,
  GOAL_RATIO,
  HINTS_PER_LEVEL,
  LEVELS,
  MAX_ATTEMPT_LENGTH,
  MAX_WORD_LENGTH,
  MIN_WORD_LENGTH,
  TIMED_SECONDS,
  TIER_LABELS,
  SpellingBeeEngine,
  basePointsForLength,
  clearRunRecord,
  computeLevelTotals,
  countCompletedLevels,
  countPassedLevels,
  createEmptyProgress,
  emptyLevelRecord,
  getLevel,
  getLevelRecord,
  isLevelUnlocked,
  isModeId,
  isNewBest,
  isPangram,
  levelLetters,
  levelTierLabel,
  nextLevelId,
  normalizeLetter,
  normalizeWord,
  pangramBonusForLength,
  sanitizeLevelRecord,
  sanitizeProgress,
  sanitizeSettings,
  scoreFoundWords,
  scoreWord,
  settleTimedRun,
  shuffleLetters,
  syncFreeProgress,
  validateLevel,
  validateLevels,
  withLastLevelId,
  withLevelRecord,
  type LevelDef,
  type SpellingBeeEngineOptions,
} from './engine';

/**
 * 小型测试关卡：7 个字母 A(中心) C E L P N T，含 1 个全字母词 PLACENTA。
 * 总分 20，过关目标 10（PLACENTA 8 分 + 任一 5 字母词 2 分即可过关）。
 */
const TEST_LEVEL: LevelDef = {
  id: 1,
  title: '测试蜂巢',
  center: 'A',
  outer: ['C', 'E', 'L', 'P', 'N', 'T'],
  words: ['CANAL', 'CLEAN', 'PLACE', 'PLACENTA', 'PLAN', 'PLANET', 'PLATE'],
};

/**
 * 压轴全字母词关卡：非全字母词合计 5 分，低于过关目标 8 分；
 * 只有最后一个全字母词 PLACENTA（8 分）能同时触发过关与全部找齐。
 */
const LATE_PANGRAM_LEVEL: LevelDef = {
  id: 1,
  title: '压轴全字母词',
  center: 'A',
  outer: ['C', 'E', 'L', 'P', 'N', 'T'],
  words: ['CANAL', 'PLACE', 'PLAN', 'PLACENTA'],
};

function cloneLevel(overrides: Partial<LevelDef> = {}): LevelDef {
  return { ...TEST_LEVEL, ...overrides };
}

function makeHarness(options: Partial<SpellingBeeEngineOptions> = {}) {
  let time = 1000;
  const base = new SpellingBeeEngine({
    level: TEST_LEVEL,
    rng: mulberry32(7),
    now: () => time,
    ...options,
  });
  const helpers = {
    advance(ms: number) {
      time += ms;
    },
    now: () => time,
    typeWord(word: string) {
      const outcomes = [];
      for (const ch of word) outcomes.push(base.typeLetter(ch));
      return outcomes;
    },
    submitWord(word: string) {
      for (const ch of word) base.typeLetter(ch);
      return base.submit();
    },
  };
  const engine = Object.assign(base, helpers);
  return { engine, ...helpers };
}

describe('built-in levels', () => {
  it('ships 18 unique, structurally valid levels', () => {
    expect(LEVELS.length).toBe(18);
    expect(validateLevels(LEVELS)).toEqual([]);
    expect(LEVELS.map((level) => level.id)).toEqual(LEVELS.map((_, index) => index + 1));
    const signatures = new Set(LEVELS.map((level) => levelLetters(level).slice().sort().join('')));
    expect(signatures.size).toBe(LEVELS.length);
  });

  it('gives every level a rich, common-word word list and at least one pangram', () => {
    for (const level of LEVELS) {
      const totals = computeLevelTotals(level);
      expect(level.title.trim().length).toBeGreaterThan(0);
      expect(level.words.length).toBeGreaterThanOrEqual(15);
      expect(totals.totalWords).toBe(level.words.length);
      expect(totals.pangramCount).toBeGreaterThanOrEqual(1);
      expect(totals.firstPangram).not.toBeNull();
      expect(isPangram(totals.firstPangram!, level)).toBe(true);
      expect(totals.goalScore).toBeGreaterThan(0);
      expect(totals.goalScore).toBeLessThanOrEqual(totals.totalPoints);
      expect(totals.goalScore).toBe(
        Math.min(totals.totalPoints, Math.ceil(totals.totalPoints * GOAL_RATIO)),
      );
      for (const word of level.words) {
        expect(word).toMatch(/^[A-Z]+$/);
        expect(word.length).toBeGreaterThanOrEqual(MIN_WORD_LENGTH);
        expect(word.length).toBeLessThanOrEqual(MAX_WORD_LENGTH);
        expect(word.includes(level.center)).toBe(true);
        for (const letter of word) expect(levelLetters(level)).toContain(letter);
      }
    }
  });

  it('orders levels from shorter/easier words to longer ones and covers several center letters', () => {
    const centers = new Set(LEVELS.map((level) => level.center));
    expect(centers.size).toBeGreaterThanOrEqual(3);
    const firstAvg = averageWordLength(LEVELS[0]!);
    const lastAvg = averageWordLength(LEVELS[LEVELS.length - 1]!);
    expect(lastAvg).toBeGreaterThan(firstAvg);
    const totalPangrams = LEVELS.reduce(
      (sum, level) => sum + computeLevelTotals(level).pangramCount,
      0,
    );
    expect(totalPangrams).toBeGreaterThanOrEqual(LEVELS.length);
  });

  it('has stable stats for the first level', () => {
    expect(computeLevelTotals(LEVELS[0]!)).toEqual({
      totalWords: 28,
      totalPoints: 63,
      pangramCount: 2,
      goalScore: 32,
      firstPangram: 'APPLIANCE',
    });
    expect(computeLevelTotals(TEST_LEVEL)).toEqual({
      totalWords: 7,
      totalPoints: 20,
      pangramCount: 1,
      goalScore: 10,
      firstPangram: 'PLACENTA',
    });
  });

  it('looks up levels, neighbours and tiers', () => {
    expect(getLevel(1)?.title).toBe('蜂巢初鸣');
    expect(getLevel(LEVELS.length)?.title).toBe('蜜橘果园');
    expect(getLevel(999)).toBeUndefined();
    expect(nextLevelId(1)).toBe(2);
    expect(nextLevelId(LEVELS.length)).toBeNull();
    expect(nextLevelId(999)).toBeNull();
    expect(levelTierLabel(1)).toBe(TIER_LABELS[0]);
    expect(levelTierLabel(9)).toBe(TIER_LABELS[1]);
    expect(levelTierLabel(LEVELS.length)).toBe(TIER_LABELS[2]);
    expect(levelTierLabel(999)).toBe(TIER_LABELS[0]);
  });
});

function averageWordLength(level: LevelDef): number {
  return level.words.reduce((sum, word) => sum + word.length, 0) / level.words.length;
}

describe('level validation', () => {
  it('accepts the test level and rejects every kind of broken definition', () => {
    expect(validateLevel(TEST_LEVEL)).toEqual([]);
    expect(validateLevel(cloneLevel({ id: 0 }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ title: '  ' }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ center: 'AB' }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ outer: ['C', 'E', 'L', 'P', 'N'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ outer: ['C', 'E', 'L', 'P', 'N', 'N'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ outer: ['A', 'C', 'E', 'L', 'P', 'N'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ outer: ['C', 'E', 'L', 'P', 'N', 'x'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: [] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: ['PLAN', 'PLAN'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: ['PENT', 'PLACENTA'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: ['PLATE', 'CLEAN', 'PLANET'] }))).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: ['PLATE', 'CLEAN', 'PLACENTA', 'CAT'] }))).not.toEqual(
      [],
    );
    expect(
      validateLevel(cloneLevel({ words: ['PLATE', 'CLEAN', 'PLACENTA', 'XPLANE'] })),
    ).not.toEqual([]);
    expect(
      validateLevel(cloneLevel({ words: ['PLATE', 'CLEAN', 'PLACENTA', 'planets'] })),
    ).not.toEqual([]);
    expect(
      validateLevel(cloneLevel({ words: ['PLATE', 'CLEAN', 'PLACENTA', 'RATE'] })),
    ).not.toEqual([]);
    expect(validateLevel(cloneLevel({ words: ['CLEAN', 'PLACENTA', 'A'.repeat(13)] }))).not.toEqual(
      [],
    );
  });

  it('validates whole sets for sequential ids and duplicate letter groups', () => {
    expect(validateLevels([TEST_LEVEL])).toEqual([]);
    const second = { ...TEST_LEVEL, id: 3 };
    expect(validateLevels([TEST_LEVEL, second]).some((item) => item.includes('连续递增'))).toBe(
      true,
    );
    const duplicateLetters: LevelDef = {
      id: 2,
      title: '重复字母组',
      center: 'A',
      outer: ['C', 'E', 'L', 'P', 'N', 'T'],
      words: ['PLACENTA'],
    };
    expect(
      validateLevels([TEST_LEVEL, duplicateLetters]).some((item) => item.includes('字母组重复')),
    ).toBe(true);
  });

  it('refuses to construct an engine with an invalid level', () => {
    expect(() => new SpellingBeeEngine({ level: cloneLevel({ words: ['CAT'] }) })).toThrow(
      /Invalid spelling-bee level/,
    );
  });
});

describe('scoring', () => {
  it('awards 1/2/3/4 base points for 4/5/6/7+ letters and 0 below 4', () => {
    expect(basePointsForLength(0)).toBe(0);
    expect(basePointsForLength(3)).toBe(0);
    expect(basePointsForLength(4)).toBe(1);
    expect(basePointsForLength(5)).toBe(2);
    expect(basePointsForLength(6)).toBe(3);
    expect(basePointsForLength(7)).toBe(4);
    expect(basePointsForLength(8)).toBe(4);
    expect(basePointsForLength(12)).toBe(4);
    expect(basePointsForLength(Number.NaN)).toBe(0);
  });

  it('scales the pangram bonus from +3 (7 letters) up to +7 (11+ letters)', () => {
    expect(pangramBonusForLength(6)).toBe(0);
    expect(pangramBonusForLength(7)).toBe(3);
    expect(pangramBonusForLength(8)).toBe(4);
    expect(pangramBonusForLength(9)).toBe(5);
    expect(pangramBonusForLength(10)).toBe(6);
    expect(pangramBonusForLength(11)).toBe(7);
    expect(pangramBonusForLength(12)).toBe(7);
    expect(pangramBonusForLength(20)).toBe(7);
  });

  it('combines base points with the pangram bonus', () => {
    expect(scoreWord('PLAN', false)).toBe(1);
    expect(scoreWord('PLATE', false)).toBe(2);
    expect(scoreWord('PLANET', false)).toBe(3);
    expect(scoreWord('PLACENTA', false)).toBe(4);
    expect(scoreWord('PLACENTA', true)).toBe(8);
    expect(scoreWord('PELICAN', true)).toBe(7);
    expect(scoreWord('APPLIANCE', true)).toBe(9);
    expect(scoreWord('CAT', false)).toBe(0);
    expect(scoreWord('CAT', true)).toBe(0);
  });

  it('detects pangrams only when all seven letters appear', () => {
    expect(isPangram('PLACENTA', TEST_LEVEL)).toBe(true);
    expect(isPangram('placenta', TEST_LEVEL)).toBe(true);
    expect(isPangram('PLANET', TEST_LEVEL)).toBe(false);
    expect(isPangram('PLACE', TEST_LEVEL)).toBe(false);
    expect(isPangram('CHAPTER', LEVELS[2]!)).toBe(true);
    expect(isPangram('TEACHER', LEVELS[2]!)).toBe(false);
  });

  it('scores found word lists while ignoring unknown words and duplicates', () => {
    expect(scoreFoundWords(TEST_LEVEL, [])).toBe(0);
    expect(scoreFoundWords(TEST_LEVEL, ['PLACENTA', 'PLATE'])).toBe(10);
    expect(scoreFoundWords(TEST_LEVEL, ['PLACENTA', 'PLACENTA', 'plate', 'ZZZZ', 'PLANET'])).toBe(
      13,
    );
  });
});

describe('shuffle', () => {
  it('returns a deterministic permutation with a seeded RNG', () => {
    const a = shuffleLetters(['C', 'E', 'L', 'P', 'N', 'T'], mulberry32(42));
    const b = shuffleLetters(['C', 'E', 'L', 'P', 'N', 'T'], mulberry32(42));
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual(['C', 'E', 'L', 'N', 'P', 'T']);
    expect(shuffleLetters([], mulberry32(1))).toEqual([]);
    expect(shuffleLetters(['C'], mulberry32(1))).toEqual(['C']);
  });

  it('always visibly changes the order when the shuffle would be identical', () => {
    // rng() === 0 keeps every element in place in Fisher–Yates, so the helper rotates.
    const rotated = shuffleLetters(['C', 'E', 'L', 'P', 'N', 'T'], () => 0);
    expect(rotated).toEqual(['E', 'L', 'P', 'N', 'T', 'C']);
    const notRotated = shuffleLetters(['C', 'E', 'L', 'P', 'N', 'T'], () => 0.999999);
    expect(notRotated).not.toEqual(['C', 'E', 'L', 'P', 'N', 'T']);
    expect([...notRotated].sort()).toEqual(['C', 'E', 'L', 'N', 'P', 'T']);
  });

  it('shuffles the engine outer letters and respects injected RNG', () => {
    const { engine } = makeHarness({ rng: mulberry32(5) });
    const before = engine.outerOrderLetters;
    expect(before).toEqual(['C', 'E', 'L', 'P', 'N', 'T']);
    const after = engine.shuffle();
    expect(after).not.toEqual(before);
    expect(engine.outerOrderLetters).toEqual(after);
    expect([...after].sort()).toEqual([...before].sort());
    expect(engine.letters).toEqual(['A', 'C', 'E', 'L', 'P', 'N', 'T']);
  });
});

describe('typing input', () => {
  it('appends normalized letters and enforces the attempt length cap', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    expect(engine.typeLetter('p')).toEqual({ kind: 'appended', letter: 'P', attempt: 'P' });
    expect(engine.typeLetter('l')).toEqual({ kind: 'appended', letter: 'L', attempt: 'PL' });
    expect(engine.attempt).toBe('PL');
    expect(engine.attemptLetters).toEqual(['P', 'L']);
    expect(engine.typeLetter('1')).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.typeLetter('')).toEqual({ kind: 'ignored', reason: 'invalid' });
    expect(engine.typeLetter(null)).toEqual({ kind: 'ignored', reason: 'invalid' });

    for (let index = 2; index < MAX_ATTEMPT_LENGTH; index += 1) {
      expect(engine.typeLetter('A').kind).toBe('appended');
    }
    expect(engine.attempt.length).toBe(MAX_ATTEMPT_LENGTH);
    expect(engine.typeLetter('T')).toEqual({ kind: 'ignored', reason: 'full' });
  });

  it('accepts letters outside the hive while typing so submit can explain the problem', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    expect(engine.typeLetter('Z')).toEqual({ kind: 'appended', letter: 'Z', attempt: 'Z' });
  });

  it('removes the last letter, truncates from any index and clears everything', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    for (const ch of 'PLANET') engine.typeLetter(ch);
    expect(engine.backspace()).toBe('T');
    expect(engine.attempt).toBe('PLANE');
    expect(engine.removeFrom(2)).toBe(3);
    expect(engine.attempt).toBe('PL');
    expect(engine.removeFrom(5)).toBe(0);
    expect(engine.removeFrom(-1)).toBe(0);
    expect(engine.removeFrom(1.5)).toBe(0);
    expect(engine.attempt).toBe('PL');
    expect(engine.clearAttempt()).toBe(2);
    expect(engine.attempt).toBe('');
    expect(engine.backspace()).toBeNull();
    expect(engine.clearAttempt()).toBe(0);
  });

  it('ignores input while idle, paused or finished', () => {
    const { engine } = makeHarness({ mode: 'free' });
    expect(engine.typeLetter('P')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.backspace()).toBeNull();
    expect(engine.removeFrom(0)).toBe(0);
    expect(engine.clearAttempt()).toBe(0);
    engine.begin(1000);
    engine.typeLetter('P');
    engine.pause(1100);
    expect(engine.isPaused).toBe(true);
    expect(engine.typeLetter('L')).toEqual({ kind: 'ignored', reason: 'paused' });
    expect(engine.backspace()).toBeNull();
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'paused' });
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'paused' });
    expect(engine.attempt).toBe('P');
    engine.resume(1200);
    expect(engine.backspace()).toBe('P');
  });
});

describe('word submission', () => {
  it('rejects empty, too-short, missing-center, bad-letters, unknown and duplicate words', () => {
    const { engine } = makeHarness();
    engine.begin(1000);

    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'empty' });

    expect(engine.submitWord('CAT')).toEqual({
      kind: 'rejected',
      reason: 'too-short',
      word: 'CAT',
      length: 3,
      minLength: 4,
    });
    expect(engine.attempt).toBe('');

    expect(engine.submitWord('CLIP')).toEqual({
      kind: 'rejected',
      reason: 'missing-center',
      word: 'CLIP',
      center: 'A',
    });

    expect(engine.submitWord('CRATE')).toEqual({
      kind: 'rejected',
      reason: 'bad-letters',
      word: 'CRATE',
      letters: ['R'],
    });

    expect(engine.submitWord('PEAT')).toEqual({
      kind: 'rejected',
      reason: 'not-in-list',
      word: 'PEAT',
    });

    expect(engine.submitWord('PLATE')).toMatchObject({
      kind: 'accepted',
      word: 'PLATE',
      base: 2,
      pangramBonus: 0,
      points: 2,
      pangram: false,
      score: 2,
      foundCount: 1,
      totalWords: 7,
      allFound: false,
      goalReached: false,
      goalJustReached: false,
      status: 'playing',
    });

    expect(engine.submitWord('PLATE')).toEqual({
      kind: 'rejected',
      reason: 'duplicate',
      word: 'PLATE',
      points: 2,
    });
    expect(engine.score).toBe(2);
    expect(engine.foundWords).toEqual(['PLATE']);
    expect(engine.attempt).toBe('');
  });

  it('prioritizes missing-center over bad letters and accepts lowercase input', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    expect(engine.submitWord('clip')).toEqual({
      kind: 'rejected',
      reason: 'missing-center',
      word: 'CLIP',
      center: 'A',
    });
    expect(engine.submitWord('zzzz')).toEqual({
      kind: 'rejected',
      reason: 'missing-center',
      word: 'ZZZZ',
      center: 'A',
    });
  });

  it('awards the pangram bonus for words that use all seven letters', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    const outcome = engine.submitWord('placenta');
    expect(outcome).toEqual({
      kind: 'accepted',
      word: 'PLACENTA',
      pangram: true,
      base: 4,
      pangramBonus: 4,
      points: 8,
      score: 8,
      foundCount: 1,
      totalWords: 7,
      allFound: false,
      goalReached: false,
      goalJustReached: false,
      status: 'playing',
    });
    expect(engine.pangramsFound).toBe(1);
  });

  it('reaches the goal to win, then lets free mode continue until every word is found', () => {
    const { engine } = makeHarness({ mode: 'free' });
    engine.begin(1000);

    const first = engine.submitWord('PLACENTA');
    expect(first.kind === 'accepted' && first.goalReached).toBe(false);

    const second = engine.submitWord('PLATE');
    expect(second).toMatchObject({
      kind: 'accepted',
      score: 10,
      goalReached: true,
      goalJustReached: true,
      allFound: false,
      status: 'won',
    });
    expect(engine.status).toBe('won');
    expect(engine.passed).toBe(true);
    expect(engine.goalRatio).toBe(1);

    // Inputs are frozen while the pass result is shown.
    expect(engine.typeLetter('P')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'inactive' });

    expect(engine.continueAfterWin()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.continueAfterWin()).toBe(false);

    const third = engine.submitWord('PLANET');
    expect(third).toMatchObject({
      kind: 'accepted',
      score: 13,
      goalJustReached: false,
      status: 'playing',
    });

    // Find the remaining four words.
    engine.submitWord('CANAL');
    engine.submitWord('CLEAN');
    engine.submitWord('PLACE');
    expect(engine.status).toBe('playing');
    const final = engine.submitWord('PLAN');
    expect(final).toMatchObject({
      kind: 'accepted',
      word: 'PLAN',
      score: 20,
      foundCount: 7,
      totalWords: 7,
      allFound: true,
      goalReached: true,
      goalJustReached: false,
      status: 'complete',
    });
    expect(engine.status).toBe('complete');
    expect(engine.allFound).toBe(true);
    expect(engine.passed).toBe(true);
    expect(engine.continueAfterWin()).toBe(false);
    expect(engine.typeLetter('P')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.snapshot()).toMatchObject({
      levelId: 1,
      mode: 'free',
      status: 'complete',
      score: 20,
      foundCount: 7,
      totalWords: 7,
      pangramCount: 1,
      passed: true,
      completed: true,
      durationMs: 0,
    });
  });

  it('completes directly when the goal-reaching word is also the last remaining word', () => {
    const { engine } = makeHarness({ mode: 'free', level: LATE_PANGRAM_LEVEL });
    engine.begin(1000);
    expect(engine.goalScore).toBe(8);
    expect(engine.submitWord('CANAL')).toMatchObject({
      kind: 'accepted',
      score: 2,
      status: 'playing',
    });
    expect(engine.submitWord('PLACE')).toMatchObject({
      kind: 'accepted',
      score: 4,
      status: 'playing',
    });
    expect(engine.submitWord('PLAN')).toMatchObject({
      kind: 'accepted',
      score: 5,
      status: 'playing',
    });
    const outcome = engine.submitWord('PLACENTA');
    expect(outcome).toMatchObject({
      kind: 'accepted',
      score: 13,
      foundCount: 4,
      totalWords: 4,
      allFound: true,
      goalReached: true,
      goalJustReached: true,
      status: 'complete',
    });
    expect(engine.status).toBe('complete');
    expect(engine.passed).toBe(true);
  });

  it('ends a timed round as soon as the goal is reached and never allows continuing', () => {
    const { engine, advance } = makeHarness({ mode: 'timed' });
    engine.begin(1000);
    advance(5000);
    engine.submitWord('PLACENTA');
    advance(4000);
    const outcome = engine.submitWord('PLATE');
    expect(outcome).toMatchObject({
      kind: 'accepted',
      score: 10,
      goalJustReached: true,
      status: 'won',
    });
    expect(engine.status).toBe('won');
    expect(engine.continueAfterWin()).toBe(false);
    expect(engine.remainingMs).toBe(171_000);
    advance(60_000);
    expect(engine.update()).toBe(171_000);
    expect(engine.status).toBe('won');
    expect(engine.snapshot().durationMs).toBe(9000);
  });

  it('finishes a timed round as complete when the final word also crosses the goal', () => {
    const { engine, advance } = makeHarness({ mode: 'timed', level: LATE_PANGRAM_LEVEL });
    engine.begin(1000);
    for (const word of ['CANAL', 'PLACE', 'PLAN']) engine.submitWord(word);
    expect(engine.score).toBe(5);
    expect(engine.status).toBe('playing');
    advance(20_000);
    const final = engine.submitWord('PLACENTA');
    expect(final).toMatchObject({
      kind: 'accepted',
      word: 'PLACENTA',
      score: 13,
      allFound: true,
      goalReached: true,
      goalJustReached: true,
      status: 'complete',
    });
    expect(engine.status).toBe('complete');
    expect(engine.continueAfterWin()).toBe(false);
    advance(50_000);
    expect(engine.update()).toBe(160_000);
  });

  it('keeps playing a timed round when the goal has not been reached yet', () => {
    const { engine, advance } = makeHarness({ mode: 'timed' });
    engine.begin(1000);
    const outcome = engine.submitWord('PLATE');
    expect(outcome).toMatchObject({
      kind: 'accepted',
      score: 2,
      goalReached: false,
      goalJustReached: false,
      status: 'playing',
    });
    advance(179_500);
    expect(engine.update()).toBe(500);
    expect(engine.status).toBe('playing');
    advance(600);
    expect(engine.update()).toBe(0);
    expect(engine.status).toBe('timeout');
    expect(engine.score).toBe(2);
  });
});

describe('hints', () => {
  it('reveals the first letter and length of an unfound word and consumes a hint', () => {
    const { engine } = makeHarness({ rng: mulberry32(1) });
    engine.begin(1000);
    expect(engine.hintsLeft).toBe(HINTS_PER_LEVEL);
    expect(engine.canHint).toBe(true);
    const outcome = engine.useHint();
    expect(outcome.kind).toBe('revealed');
    if (outcome.kind !== 'revealed') return;
    expect(TEST_LEVEL.words).toContain(outcome.clue.word);
    expect(outcome.clue.firstLetter).toBe(outcome.clue.word[0]);
    expect(outcome.clue.length).toBe(outcome.clue.word.length);
    expect(outcome.hintsLeft).toBe(HINTS_PER_LEVEL - 1);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintsLeft).toBe(HINTS_PER_LEVEL - 1);
    expect(engine.hintClues).toEqual([outcome.clue]);
    expect(engine.score).toBe(0);
  });

  it('is deterministic for a given RNG and never repeats a hinted word', () => {
    const a = makeHarness({ rng: mulberry32(99) });
    const b = makeHarness({ rng: mulberry32(99) });
    a.engine.begin(1000);
    b.engine.begin(1000);
    const firstA = a.engine.useHint();
    const firstB = b.engine.useHint();
    expect(firstA).toEqual(firstB);
    const second = a.engine.useHint();
    const third = a.engine.useHint();
    expect(second.kind).toBe('revealed');
    expect(third.kind).toBe('revealed');
    const words = [firstA, second, third].map((item) =>
      item.kind === 'revealed' ? item.clue.word : '',
    );
    expect(new Set(words).size).toBe(3);
    expect(a.engine.hintsLeft).toBe(0);
    expect(a.engine.canHint).toBe(false);
    expect(a.engine.useHint()).toEqual({ kind: 'none', reason: 'exhausted' });
  });

  it('drops the clue of a hinted word once that word is found but keeps the used hint', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    const outcome = engine.useHint();
    expect(outcome.kind).toBe('revealed');
    if (outcome.kind !== 'revealed') return;
    const word = outcome.clue.word;
    engine.submitWord(word);
    expect(engine.foundWords).toContain(word);
    expect(engine.hintClues).toEqual([]);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintsLeft).toBe(HINTS_PER_LEVEL - 1);
  });

  it('reports no-candidates without consuming a hint when every remaining word is already hinted', () => {
    const tiny: LevelDef = {
      id: 1,
      title: '迷你',
      center: 'A',
      outer: ['C', 'E', 'L', 'P', 'N', 'T'],
      words: ['PLAN', 'PLACENTA'],
    };
    const { engine } = makeHarness({ level: tiny });
    engine.begin(1000);
    expect(engine.useHint().kind).toBe('revealed');
    expect(engine.useHint().kind).toBe('revealed');
    expect(engine.hintsLeft).toBe(1);
    expect(engine.canHint).toBe(false);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'no-candidates' });
    expect(engine.hintsLeft).toBe(1);
    expect(engine.hintsUsed).toBe(2);
  });

  it('cannot hint once the round is over', () => {
    const { engine } = makeHarness();
    engine.begin(1000);
    engine.submitWord('PLACENTA');
    engine.submitWord('PLATE');
    expect(engine.status).toBe('won');
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'inactive' });
  });

  it('honours a restored hint usage count and clue list', () => {
    const { engine } = makeHarness({
      hintsUsed: 2,
      hintClues: [
        { word: 'PLANET', firstLetter: 'P', length: 6 },
        { word: 'PLATE', firstLetter: 'P', length: 5 },
        { word: 'PLATE', firstLetter: 'P', length: 5 },
        { word: 'NOT-A-WORD', firstLetter: 'N', length: 10 },
      ],
      found: [],
    });
    expect(engine.hintsUsed).toBe(2);
    expect(engine.hintsLeft).toBe(1);
    expect(engine.hintClues).toEqual([
      { word: 'PLANET', firstLetter: 'P', length: 6 },
      { word: 'PLATE', firstLetter: 'P', length: 5 },
    ]);
    engine.begin(1000);
    const outcome = engine.useHint();
    expect(outcome.kind).toBe('revealed');
    if (outcome.kind === 'revealed') {
      expect(['CANAL', 'CLEAN', 'PLACE', 'PLACENTA', 'PLAN']).toContain(outcome.clue.word);
    }
    expect(engine.hintsUsed).toBe(3);
    expect(engine.hintsLeft).toBe(0);
  });
});

describe('timed mode clock', () => {
  it('counts down, pauses, resumes and times out exactly at zero', () => {
    const { engine, advance } = makeHarness({ mode: 'timed' });
    expect(engine.isTimed).toBe(true);
    expect(engine.remainingMs).toBe(TIMED_SECONDS * 1000);
    expect(engine.begin(1000)).toBe(true);
    expect(engine.begin(1000)).toBe(false);

    advance(60_000);
    expect(engine.update()).toBe(120_000);
    expect(engine.elapsedMs).toBe(60_000);

    engine.pause();
    expect(engine.isPaused).toBe(true);
    expect(engine.typeLetter('P')).toEqual({ kind: 'ignored', reason: 'paused' });
    advance(500_000);
    expect(engine.update()).toBe(120_000);
    expect(engine.status).toBe('playing');

    engine.resume();
    expect(engine.isPaused).toBe(false);
    advance(30_000);
    expect(engine.update()).toBe(90_000);

    // Moving the clock backwards never adds time.
    advance(-10_000);
    expect(engine.update()).toBe(90_000);
    advance(10_000);
    expect(engine.update()).toBe(80_000);
    expect(engine.remainingMs).toBe(80_000);
    expect(engine.elapsedMs).toBe(100_000);
    expect(engine.snapshot().durationMs).toBe(100_000);

    advance(80_000);
    expect(engine.update()).toBe(0);
    expect(engine.status).toBe('timeout');
    expect(engine.isPaused).toBe(false);
    expect(engine.typeLetter('P')).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.submit()).toEqual({ kind: 'ignored', reason: 'inactive' });
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'inactive' });
    expect(engine.update()).toBe(0);
    expect(engine.score).toBe(0);
  });

  it('transitions to timeout when pausing at the exact deadline', () => {
    const { engine, advance } = makeHarness({ mode: 'timed' });
    engine.begin(1000);
    advance(TIMED_SECONDS * 1000);
    engine.pause();
    expect(engine.status).toBe('timeout');
    expect(engine.isPaused).toBe(false);
  });

  it('resumes without consuming paused time', () => {
    const { engine, advance } = makeHarness({ mode: 'timed' });
    engine.begin(1000);
    advance(10_000);
    engine.pause();
    advance(40_000);
    engine.resume();
    advance(5_000);
    expect(engine.update()).toBe(165_000);
    expect(engine.status).toBe('playing');
  });

  it('does not run a clock in free mode', () => {
    const { engine, advance } = makeHarness({ mode: 'free' });
    expect(engine.isTimed).toBe(false);
    engine.begin(1000);
    advance(999_999);
    expect(engine.update()).toBe(TIMED_SECONDS * 1000);
    expect(engine.status).toBe('playing');
    engine.pause();
    expect(engine.isPaused).toBe(true);
    engine.resume();
    expect(engine.isPaused).toBe(false);
    expect(engine.snapshot().durationMs).toBe(0);
  });

  it('supports a custom timed budget', () => {
    const { engine, advance } = makeHarness({ mode: 'timed', timedSeconds: 30 });
    expect(engine.budgetMs).toBe(30_000);
    engine.begin(0);
    advance(30_000);
    expect(engine.update()).toBe(0);
    expect(engine.status).toBe('timeout');
  });
});

describe('restoring a run', () => {
  it('restores found words, score, hints and pass flag from saved progress', () => {
    const { engine } = makeHarness({
      found: ['PLATE', 'plate', 'UNKNOWN', 'PLACENTA'],
      hintsUsed: 1,
      hintClues: [{ word: 'PLANET', firstLetter: 'P', length: 6 }],
      alreadyPassed: true,
    });
    engine.begin(1000);
    expect(engine.foundWords).toEqual(['PLATE', 'PLACENTA']);
    expect(engine.score).toBe(10);
    expect(engine.foundCount).toBe(2);
    expect(engine.pangramsFound).toBe(1);
    expect(engine.passed).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintClues).toEqual([{ word: 'PLANET', firstLetter: 'P', length: 6 }]);

    // Re-submitting a restored word is a duplicate.
    expect(engine.submitWord('PLATE')).toMatchObject({ kind: 'rejected', reason: 'duplicate' });
  });

  it('marks restored passed runs as passed when the score already meets the goal', () => {
    const { engine } = makeHarness({ found: ['PLACENTA', 'PLATE'] });
    expect(engine.passed).toBe(true);
    expect(engine.score).toBe(10);
    expect(engine.begin(1000)).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.submitWord('PLANET')).toMatchObject({
      kind: 'accepted',
      goalJustReached: false,
      status: 'playing',
    });
  });

  it('starts in complete state when every word was already found', () => {
    const { engine } = makeHarness({ found: TEST_LEVEL.words });
    expect(engine.status).toBe('idle');
    expect(engine.allFound).toBe(true);
    expect(engine.begin(1000)).toBe(true);
    expect(engine.status).toBe('complete');
    expect(engine.passed).toBe(true);
    expect(engine.score).toBe(20);
    expect(engine.snapshot().completed).toBe(true);
  });

  it('deduplicates restored clues and drops clues for already-found words', () => {
    const { engine } = makeHarness({
      found: ['PLATE'],
      hintsUsed: 3,
      hintClues: [
        { word: 'PLATE', firstLetter: 'P', length: 5 },
        { word: 'PLANET', firstLetter: 'P', length: 6 },
        { word: 'PLANET', firstLetter: 'P', length: 6 },
        { word: 'NOPE', firstLetter: 'N', length: 4 },
      ],
    });
    expect(engine.hintClues).toEqual([{ word: 'PLANET', firstLetter: 'P', length: 6 }]);
    expect(engine.hintsUsed).toBe(3);
    expect(engine.hintsLeft).toBe(0);
  });
});

describe('progress sanitisation', () => {
  it('returns an empty record for malformed persisted values', () => {
    expect(sanitizeLevelRecord(TEST_LEVEL, null)).toEqual(emptyLevelRecord());
    expect(sanitizeLevelRecord(TEST_LEVEL, 'nope')).toEqual(emptyLevelRecord());
    expect(sanitizeLevelRecord(TEST_LEVEL, [])).toEqual(emptyLevelRecord());
    expect(sanitizeLevelRecord(TEST_LEVEL, {})).toEqual(emptyLevelRecord());
  });

  it('cleans corrupt level records instead of throwing', () => {
    const record = sanitizeLevelRecord(TEST_LEVEL, {
      found: ['plate', 'PLATE', 'UNKNOWN', 42, null, 'PLANET', 'PLACENTA'],
      hintsUsed: 99,
      hintClues: [
        { word: 'CLEAN', firstLetter: 'C', length: 5 },
        { word: 'CLEAN', firstLetter: 'C', length: 5 },
        { word: 'PLATE', firstLetter: 'P', length: 5 },
        'junk',
        { word: 'BAD', firstLetter: 'B', length: 3 },
        { word: 'PLAN', firstLetter: 'X', length: 4 },
      ],
      passed: 'yes',
      completed: 0,
      bestFree: -50,
      bestTimed: '100',
    });
    expect(record.found).toEqual(['PLATE', 'PLANET', 'PLACENTA']);
    expect(record.hintsUsed).toBe(HINTS_PER_LEVEL);
    expect(record.hintClues).toEqual([
      { word: 'CLEAN', firstLetter: 'C', length: 5 },
      { word: 'PLAN', firstLetter: 'P', length: 4 },
    ]);
    // 2 + 3 + 8 = 13 >= 10 → passed is derived; bestFree is floored at the score.
    expect(record.passed).toBe(true);
    expect(record.completed).toBe(false);
    expect(record.bestFree).toBe(13);
    expect(record.bestTimed).toBe(0);
  });

  it('derives completed, passed and hint usage from inconsistent data', () => {
    const completed = sanitizeLevelRecord(TEST_LEVEL, {
      found: TEST_LEVEL.words,
      hintsUsed: 1,
      hintClues: [{ word: 'PLAN', firstLetter: 'P', length: 4 }],
      bestFree: 5,
      bestTimed: 12.9,
    });
    expect(completed.completed).toBe(true);
    expect(completed.passed).toBe(true);
    expect(completed.bestFree).toBe(20);
    expect(completed.bestTimed).toBe(12);
    expect(completed.hintsUsed).toBe(1);
    // A clue for an already-found word is dropped.
    expect(completed.hintClues).toEqual([]);
  });

  it('keeps valid best scores and caps absurd values', () => {
    const record = sanitizeLevelRecord(TEST_LEVEL, {
      found: [],
      bestFree: 77,
      bestTimed: 1e12,
      hintsUsed: 2.9,
    });
    expect(record.bestFree).toBe(77);
    expect(record.bestTimed).toBe(999_999);
    expect(record.hintsUsed).toBe(2);
    expect(record.passed).toBe(false);
    expect(record.completed).toBe(false);
  });

  it('sanitises whole progress maps and drops unknown levels', () => {
    expect(sanitizeProgress(null)).toEqual(createEmptyProgress());
    expect(sanitizeProgress('oops')).toEqual(createEmptyProgress());
    expect(sanitizeProgress([])).toEqual(createEmptyProgress());

    const progress = sanitizeProgress({
      version: 999,
      lastLevelId: 2,
      levels: {
        '1': { found: ['PELICAN', 'pelican', 'BOGUS'], hintsUsed: 1, passed: true, bestFree: 12 },
        '2': { found: ['BLANKET'], bestFree: 7 },
        '3': { found: ['CHAPTER'] },
        '999': { found: ['WHATEVER'] },
        nope: { found: [] },
      },
    });
    expect(progress.version).toBe(1);
    expect(Object.keys(progress.levels).sort()).toEqual(['1', '2', '3']);
    // Level 2 is unlocked because level 1 passed, so lastLevelId is kept.
    expect(progress.lastLevelId).toBe(2);
    expect(progress.levels['1']!.found).toEqual(['PELICAN']);
    expect(progress.levels['1']!.bestFree).toBe(12);
    expect(progress.levels['2']!.bestFree).toBe(7);
    expect(progress.levels['2']!.found).toEqual(['BLANKET']);
    expect(progress.levels['3']!.found).toEqual(['CHAPTER']);
    expect(progress.levels['999']).toBeUndefined();
    expect(progress.levels.nope).toBeUndefined();
  });

  it('drops lastLevelId when it points at a locked or unknown level', () => {
    expect(sanitizeProgress({ lastLevelId: 5, levels: {} }).lastLevelId).toBeNull();
    expect(sanitizeProgress({ lastLevelId: 999, levels: {} }).lastLevelId).toBeNull();
    expect(sanitizeProgress({ lastLevelId: '1', levels: {} }).lastLevelId).toBeNull();
    expect(sanitizeProgress({ lastLevelId: 2.5, levels: {} }).lastLevelId).toBeNull();
    expect(sanitizeProgress({ lastLevelId: 1, levels: {} }).lastLevelId).toBe(1);
    // Passing level 1 unlocks level 2; level 3 stays locked.
    const unlocked = sanitizeProgress({
      lastLevelId: 3,
      levels: { '1': { passed: true }, '2': { passed: false } },
    });
    expect(unlocked.lastLevelId).toBeNull();
    expect(
      sanitizeProgress({ lastLevelId: 2, levels: { '1': { passed: true } } }).lastLevelId,
    ).toBe(2);
  });
});

describe('unlocking and records', () => {
  it('unlocks level 1 by default and later levels only after the previous one is passed', () => {
    const empty = createEmptyProgress();
    expect(isLevelUnlocked(empty, 1)).toBe(true);
    expect(isLevelUnlocked(empty, 2)).toBe(false);
    expect(isLevelUnlocked(empty, 999)).toBe(false);

    const afterFirst = withLevelRecord(empty, 1, {
      ...emptyLevelRecord(),
      passed: true,
      bestFree: 32,
    });
    expect(isLevelUnlocked(afterFirst, 1)).toBe(true);
    expect(isLevelUnlocked(afterFirst, 2)).toBe(true);
    expect(isLevelUnlocked(afterFirst, 3)).toBe(false);
    // Unlock is sequential: passing a later level does not unlock its successor,
    // but the game itself only ever passes levels the player can open.
    expect(countPassedLevels(afterFirst)).toBe(1);
    expect(countCompletedLevels(afterFirst)).toBe(0);

    const completed = withLevelRecord(afterFirst, 2, {
      ...emptyLevelRecord(),
      passed: true,
      completed: true,
    });
    expect(countPassedLevels(completed)).toBe(2);
    expect(countCompletedLevels(completed)).toBe(1);
    expect(isLevelUnlocked(completed, 3)).toBe(true);
    expect(isLevelUnlocked(completed, 4)).toBe(false);
  });

  it('reads and writes level records immutably', () => {
    const empty = createEmptyProgress();
    expect(getLevelRecord(empty, 1)).toEqual(emptyLevelRecord());
    const next = withLevelRecord(empty, 1, { ...emptyLevelRecord(), bestFree: 20 });
    expect(empty.levels['1']).toBeUndefined();
    expect(next).not.toBe(empty);
    expect(next.levels['1']!.bestFree).toBe(20);
    expect(withLastLevelId(next, 1)).toMatchObject({ lastLevelId: 1 });
    expect(withLastLevelId(next, null).lastLevelId).toBeNull();
  });

  it('syncs free-mode snapshots, preserving previous flags and raising bestFree', () => {
    const base = { ...emptyLevelRecord(), bestTimed: 42 };
    const synced = syncFreeProgress(base, TEST_LEVEL, {
      found: ['PLATE', 'PLACENTA'],
      hintsUsed: 1,
      hintClues: [{ word: 'PLANET', firstLetter: 'P', length: 6 }],
      passed: false,
      completed: false,
    });
    expect(synced.found).toEqual(['PLATE', 'PLACENTA']);
    expect(synced.hintsUsed).toBe(1);
    expect(synced.hintClues).toEqual([{ word: 'PLANET', firstLetter: 'P', length: 6 }]);
    expect(synced.bestFree).toBe(10);
    expect(synced.bestTimed).toBe(42);
    // The score reached 10, so sanitisation also marks it as passed.
    expect(synced.passed).toBe(true);
    expect(synced.completed).toBe(false);

    const kept = syncFreeProgress(synced, TEST_LEVEL, {
      found: [],
      hintsUsed: 0,
      hintClues: [],
      passed: false,
      completed: false,
    });
    expect(kept.found).toEqual([]);
    expect(kept.bestFree).toBe(10);
    expect(kept.passed).toBe(true);
  });

  it('clears a run while keeping best scores and badges', () => {
    const record = {
      found: ['PLATE'],
      hintsUsed: 2,
      hintClues: [{ word: 'PLANET', firstLetter: 'P', length: 6 }],
      passed: true,
      completed: true,
      bestFree: 31,
      bestTimed: 22,
    };
    const cleared = clearRunRecord(record);
    expect(cleared).toEqual({
      found: [],
      hintsUsed: 0,
      hintClues: [],
      passed: true,
      completed: true,
      bestFree: 31,
      bestTimed: 22,
    });
    expect(record.found).toEqual(['PLATE']);
  });

  it('settles timed runs, tracks records and preserves free-mode progress', () => {
    const record = {
      found: ['PLATE'],
      hintsUsed: 1,
      hintClues: [{ word: 'PLANET', firstLetter: 'P', length: 6 }],
      passed: false,
      completed: false,
      bestFree: 2,
      bestTimed: 0,
    };
    const first = settleTimedRun(record, { score: 0, passed: false, completed: false });
    expect(first.newRecord).toBe(false);
    expect(first.record.bestTimed).toBe(0);
    expect(first.record.passed).toBe(false);

    const second = settleTimedRun(record, { score: 18, passed: true, completed: false });
    expect(second.newRecord).toBe(true);
    expect(second.record.bestTimed).toBe(18);
    expect(second.record.passed).toBe(true);
    expect(second.record.completed).toBe(false);
    expect(second.record.found).toEqual(['PLATE']);
    expect(second.record.hintClues).toEqual([{ word: 'PLANET', firstLetter: 'P', length: 6 }]);
    expect(second.record.bestFree).toBe(2);
    // Original record is untouched.
    expect(record.bestTimed).toBe(0);

    const tie = settleTimedRun(second.record, { score: 18, passed: false, completed: false });
    expect(tie.newRecord).toBe(false);
    expect(tie.record.bestTimed).toBe(18);

    const completed = settleTimedRun(second.record, { score: 20, passed: true, completed: true });
    expect(completed.newRecord).toBe(true);
    expect(completed.record.completed).toBe(true);
    expect(completed.record.passed).toBe(true);

    const corrupt = settleTimedRun(second.record, { score: -12, passed: false, completed: false });
    expect(corrupt.newRecord).toBe(false);
    expect(corrupt.record.bestTimed).toBe(18);
  });

  it('detects new bests only for strictly greater positive scores', () => {
    expect(isNewBest(10, 0)).toBe(true);
    expect(isNewBest(10, 10)).toBe(false);
    expect(isNewBest(9, 10)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest(-5, 0)).toBe(false);
  });
});

describe('settings sanitisation', () => {
  it('accepts free/timed and falls back to free for anything else', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('free');
    expect(sanitizeSettings(null)).toEqual({ mode: 'free' });
    expect(sanitizeSettings({ mode: 'timed' })).toEqual({ mode: 'timed' });
    expect(sanitizeSettings({ mode: 'free' })).toEqual({ mode: 'free' });
    expect(sanitizeSettings({ mode: 'speedrun' })).toEqual({ mode: 'free' });
    expect(sanitizeSettings([])).toEqual({ mode: 'free' });
    expect(isModeId('free')).toBe(true);
    expect(isModeId('timed')).toBe(true);
    expect(isModeId('nope')).toBe(false);
    expect(isModeId(null)).toBe(false);
  });
});

describe('helpers', () => {
  it('normalizes words and letters', () => {
    expect(normalizeWord('  plan ')).toBe('PLAN');
    expect(normalizeWord(12)).toBe('');
    expect(normalizeLetter('a')).toBe('A');
    expect(normalizeLetter('Z')).toBe('Z');
    expect(normalizeLetter('AB')).toBeNull();
    expect(normalizeLetter('1')).toBeNull();
    expect(normalizeLetter(undefined)).toBeNull();
  });
});
