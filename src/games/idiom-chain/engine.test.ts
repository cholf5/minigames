import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_POINTS,
  COMBO_POINTS,
  CORRECT_BONUS_MS,
  EMPTY_BEST,
  HINT_LIMIT,
  MAX_TIME_MS,
  OPTION_COUNT,
  START_TIME_MS,
  TARGET_LENGTH,
  WRONG_PENALTY_MS,
  IdiomChainEngine,
  applyRunResult,
  sanitizeBest,
  type IdiomChainBest,
} from './engine';
import {
  IDIOMS,
  IDIOM_BY_TEXT,
  START_IDIOMS,
  idiomsStartingWith,
  isChainable,
  type IdiomEntry,
} from './idioms';

function makeEngine(
  overrides: {
    seed?: number;
    startText?: string;
    targetLength?: number;
    hintLimit?: number;
  } = {},
) {
  let time = 1_000;
  const engine = new IdiomChainEngine({
    rng: mulberry32(overrides.seed ?? 7),
    now: () => time,
    startText: overrides.startText ?? '人山人海',
    targetLength: overrides.targetLength,
    hintLimit: overrides.hintLimit,
  });
  return {
    engine,
    advance(ms: number) {
      time += ms;
    },
    now: () => time,
  };
}

function legalIndex(engine: IdiomChainEngine): number {
  const index = engine.options.findIndex((_, position) => engine.isLegalOption(position));
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
}

function playOne(engine: IdiomChainEngine, now: () => number) {
  return engine.choose(legalIndex(engine), now());
}

describe('idiom bank', () => {
  it('contains 200–400 unique four-character idioms with meanings', () => {
    expect(IDIOMS.length).toBeGreaterThanOrEqual(200);
    expect(IDIOMS.length).toBeLessThanOrEqual(400);
    const seen = new Set<string>();
    for (const entry of IDIOMS) {
      expect([...entry.text]).toHaveLength(4);
      expect(entry.meaning.length).toBeGreaterThan(0);
      expect(entry.firstPinyin).toMatch(/^[a-z]+$/);
      expect(entry.lastPinyin).toMatch(/^[a-z]+$/);
      expect(seen.has(entry.text)).toBe(false);
      seen.add(entry.text);
      expect(IDIOM_BY_TEXT.get(entry.text)).toBe(entry);
    }
  });

  it('keeps pinyin consistent for the same character', () => {
    const byChar = new Map<string, string>();
    for (const entry of IDIOMS) {
      const first = entry.text[0]!;
      const last = entry.text[3]!;
      // 「重」是多音字，按成语覆盖，不参与同字同音的检查。
      if (first !== '重') {
        if (!byChar.has(first)) byChar.set(first, entry.firstPinyin);
        else expect(entry.firstPinyin).toBe(byChar.get(first));
      }
      if (last !== '重') {
        if (!byChar.has(last)) byChar.set(last, entry.lastPinyin);
        else expect(entry.lastPinyin).toBe(byChar.get(last));
      }
    }
    // 多音字「重」的两个常见读音都在词库里，且按成语分别标注。
    expect(IDIOM_BY_TEXT.get('重见天日')?.firstPinyin).toBe('chong');
    expect(IDIOM_BY_TEXT.get('举足轻重')?.lastPinyin).toBe('zhong');
  });

  it('indexes idioms by their first character', () => {
    const start = IDIOM_BY_TEXT.get('人山人海')!;
    const bucket = idiomsStartingWith('人');
    expect(bucket).toContain(start);
    for (const entry of bucket) expect(entry.text[0]).toBe('人');
    expect(idiomsStartingWith('〇')).toEqual([]);
  });

  it('chains only when the tail character equals the next head character', () => {
    const first = IDIOM_BY_TEXT.get('一心一意')!;
    const good = IDIOM_BY_TEXT.get('意气风发')!;
    const bad = IDIOM_BY_TEXT.get('人山人海')!;
    expect(isChainable(first, good)).toBe(true);
    expect(isChainable(first, bad)).toBe(false);
    expect(first.text[3]).toBe(good.text[0]);
  });

  it('offers start idioms that can always continue', () => {
    expect(START_IDIOMS.length).toBeGreaterThanOrEqual(6);
    for (const entry of START_IDIOMS) {
      expect(IDIOM_BY_TEXT.get(entry.text)).toBe(entry);
      const followers = idiomsStartingWith(entry.text[3]!).filter(
        (next) => next.text !== entry.text,
      );
      expect(followers.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('option generation', () => {
  it('deals four unique options with exactly one legal chain', () => {
    const { engine } = makeEngine();
    expect(engine.begin()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.options).toHaveLength(OPTION_COUNT);
    expect(new Set(engine.options.map((option) => option.entry.text)).size).toBe(OPTION_COUNT);
    const target = engine.targetChar;
    expect(target).toBe('海');
    const legal = engine.options.filter((_, index) => engine.isLegalOption(index));
    expect(legal).toHaveLength(1);
    expect(legal[0]!.entry.text[0]).toBe(target);
    expect(legal[0]!.entry.text).not.toBe(engine.chain[0]!.text);
    for (const [index, option] of engine.options.entries()) {
      if (index === legalIndex(engine)) continue;
      expect(option.entry.text[0]).not.toBe(target);
    }
  });

  it('is deterministic for the same seed and changes with another seed', () => {
    const first = makeEngine({ seed: 12 }).engine;
    const second = makeEngine({ seed: 12 }).engine;
    const other = makeEngine({ seed: 13 }).engine;
    first.begin();
    second.begin();
    other.begin();
    expect(second.options.map((option) => option.entry.text)).toEqual(
      first.options.map((option) => option.entry.text),
    );
    expect(other.options.map((option) => option.entry.text)).not.toEqual(
      first.options.map((option) => option.entry.text),
    );
  });

  it('never offers an idiom that was already used', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    for (let round = 0; round < 8 && engine.status === 'playing'; round += 1) {
      const used = new Set(engine.chain.map((entry) => entry.text));
      for (const option of engine.options) expect(used.has(option.entry.text)).toBe(false);
      playOne(engine, now);
    }
    expect(engine.length).toBeGreaterThanOrEqual(8);
  });
});

describe('choosing idioms', () => {
  it('grows the chain, scores combo points and awards extra time', () => {
    const { engine, now } = makeEngine({ startText: '一心一意' });
    engine.begin();
    const first = engine.choose(legalIndex(engine), now());
    expect(first.kind).toBe('correct');
    if (first.kind !== 'correct') return;
    expect(first.points).toBe(BASE_POINTS);
    expect(first.combo).toBe(1);
    expect(first.length).toBe(2);
    expect(first.entry.text[0]).toBe('意');
    expect(first.timeBonusMs).toBe(CORRECT_BONUS_MS);

    const second = engine.choose(legalIndex(engine), now());
    expect(second.kind).toBe('correct');
    if (second.kind !== 'correct') return;
    expect(second.points).toBe(BASE_POINTS + COMBO_POINTS);
    expect(second.combo).toBe(2);
    expect(engine.score).toBe(BASE_POINTS * 2 + COMBO_POINTS);
    expect(engine.bestCombo).toBe(2);
    expect(engine.chain[1]!.text[3]).toBe(engine.chain[2]!.text[0]);
  });

  it('resets the combo and costs time on a wrong option', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    playOne(engine, now);
    expect(engine.combo).toBe(1);
    const wrongIndex = engine.options.findIndex((_, index) => !engine.isLegalOption(index));
    expect(wrongIndex).toBeGreaterThanOrEqual(0);
    const before = engine.remainingMs;
    const outcome = engine.choose(wrongIndex, now());
    expect(outcome.kind).toBe('wrong');
    if (outcome.kind !== 'wrong') return;
    expect(outcome.combo).toBe(0);
    expect(outcome.penaltyMs).toBe(WRONG_PENALTY_MS);
    expect(engine.remainingMs).toBe(before - WRONG_PENALTY_MS);
    expect(engine.combo).toBe(0);
    expect(engine.mistakes).toBe(1);
    expect(engine.options[wrongIndex]!.eliminated).toBe(true);
    expect(engine.choose(wrongIndex, now()).kind).toBe('ignored');
  });

  it('ignores selection while paused or after the run ended', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    engine.pause(now());
    expect(engine.choose(legalIndex(engine), now())).toEqual({
      kind: 'ignored',
      reason: 'paused',
    });
    engine.resume(now());
    engine.update(now() + START_TIME_MS);
    expect(engine.status).toBe('lost');
    expect(engine.choose(legalIndex(engine), now())).toEqual({
      kind: 'ignored',
      reason: 'inactive',
    });
  });

  it('finishes as a win when the chain reaches the target length', () => {
    const { engine, now } = makeEngine({ targetLength: 3 });
    engine.begin();
    const first = playOne(engine, now);
    expect(first.kind).toBe('correct');
    if (first.kind !== 'correct') return;
    expect(first.finished).toBe(false);
    const second = playOne(engine, now);
    expect(second.kind).toBe('correct');
    if (second.kind !== 'correct') return;
    expect(second.finished).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.length).toBe(3);
    expect(engine.targetChar).not.toBe('');
  });

  it('ends cleanly when a start idiom has no continuation', () => {
    const { engine } = makeEngine({ startText: '顺理成章' });
    expect(engine.begin()).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.options).toEqual([]);
    expect(engine.length).toBe(1);
  });

  it('keeps the clock at the cap after repeated correct answers', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    for (let round = 0; round < TARGET_LENGTH; round += 1) {
      if (engine.status !== 'playing') break;
      playOne(engine, now);
    }
    expect(engine.remainingMs).toBeLessThanOrEqual(MAX_TIME_MS);
  });
});

describe('hints', () => {
  it('eliminates one wrong option and is limited per run', () => {
    const { engine, now } = makeEngine({ hintLimit: 2 });
    engine.begin();
    const first = engine.useHint(now());
    expect(first.kind).toBe('eliminated');
    if (first.kind !== 'eliminated') return;
    expect(engine.isLegalOption(first.index)).toBe(false);
    expect(engine.options[first.index]!.eliminated).toBe(true);
    expect(first.hintsLeft).toBe(1);

    const second = engine.useHint(now());
    expect(second.kind).toBe('eliminated');
    if (second.kind !== 'eliminated') return;
    expect(second.index).not.toBe(first.index);
    expect(engine.hintsLeft).toBe(0);
    expect(engine.useHint(now())).toEqual({ kind: 'none', reason: 'exhausted' });
    expect(engine.canHint).toBe(false);
  });

  it('never removes the legal option', () => {
    const { engine, now } = makeEngine({ hintLimit: HINT_LIMIT });
    engine.begin();
    for (let round = 0; round < HINT_LIMIT; round += 1) {
      const outcome = engine.useHint(now());
      if (outcome.kind === 'eliminated') expect(engine.isLegalOption(outcome.index)).toBe(false);
    }
    expect(engine.options.filter((option) => option.eliminated).length).toBe(HINT_LIMIT);
  });

  it('cannot be used while paused or after finishing', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    engine.pause(now());
    expect(engine.useHint(now()).kind).toBe('none');
    engine.resume(now());
    engine.update(now() + START_TIME_MS);
    expect(engine.useHint(now())).toEqual({ kind: 'none', reason: 'finished' });
  });
});

describe('clock and pause', () => {
  it('loses the run when the countdown reaches zero', () => {
    const { engine, now } = makeEngine();
    engine.begin();
    engine.update(now() + START_TIME_MS);
    expect(engine.status).toBe('lost');
    expect(engine.remainingMs).toBe(0);
    expect(engine.paused).toBe(false);
  });

  it('freezes the clock while paused and resumes from the same remaining time', () => {
    const { engine, advance } = makeEngine();
    engine.begin();
    advance(5_000);
    engine.update();
    const afterTick = engine.remainingMs;
    engine.pause();
    advance(30_000);
    engine.update();
    expect(engine.remainingMs).toBe(afterTick);
    expect(engine.paused).toBe(true);
    engine.resume();
    advance(1_000);
    engine.update();
    expect(engine.remainingMs).toBe(afterTick - 1_000);
  });
});

describe('best record', () => {
  it('starts from clean defaults', () => {
    expect(EMPTY_BEST).toEqual({ bestLength: 0, bestScore: 0, bestCombo: 0, runs: 0 });
  });

  it('sanitizes corrupted persisted data', () => {
    expect(sanitizeBest(null)).toEqual(EMPTY_BEST);
    expect(sanitizeBest('nope')).toEqual(EMPTY_BEST);
    expect(
      sanitizeBest({
        bestLength: 8.9,
        bestScore: -4,
        bestCombo: Number.NaN,
        runs: '12',
      }),
    ).toEqual({ bestLength: 8, bestScore: 0, bestCombo: 0, runs: 0 });
    expect(sanitizeBest({ bestLength: 6, bestScore: 120, bestCombo: 4, runs: 3 })).toEqual({
      bestLength: 6,
      bestScore: 120,
      bestCombo: 4,
      runs: 3,
    });
  });

  it('merges a finished run and reports new records', () => {
    const best: IdiomChainBest = { bestLength: 5, bestScore: 90, bestCombo: 3, runs: 2 };
    const outcome = applyRunResult(best, { length: 9, score: 80, bestCombo: 4, cleared: true });
    expect(outcome.lengthRecord).toBe(true);
    expect(outcome.scoreRecord).toBe(false);
    expect(outcome.best).toEqual({ bestLength: 9, bestScore: 90, bestCombo: 4, runs: 3 });
  });

  it('does not report records for an empty or weaker run', () => {
    const best: IdiomChainBest = { bestLength: 9, bestScore: 200, bestCombo: 6, runs: 4 };
    const outcome = applyRunResult(best, { length: 2, score: 20, bestCombo: 1, cleared: false });
    expect(outcome.lengthRecord).toBe(false);
    expect(outcome.scoreRecord).toBe(false);
    expect(outcome.best).toEqual({ ...best, runs: best.runs + 1 });
  });
});

// 编译期检查：词条结构在测试里也保持完整。
const sample: IdiomEntry = IDIOMS[0]!;
void sample;
