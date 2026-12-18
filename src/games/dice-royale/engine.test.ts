import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  CATEGORY_IDS,
  DIE_COUNT,
  FIVE_KIND_BONUS,
  LOWER_CATEGORY_IDS,
  MAX_ROLLS,
  MAX_TURNS,
  RATINGS,
  UPPER_BONUS,
  UPPER_BONUS_THRESHOLD,
  UPPER_CATEGORY_IDS,
  betterRating,
  canRoll,
  canSelectCategory,
  canToggleHold,
  computeTotals,
  countFaces,
  createGame,
  emptyScorecard,
  filledCount,
  getCategory,
  getTotals,
  hasRolled,
  isCategoryId,
  isFiveKindBonusUnlocked,
  isFiveOfAKind,
  isRatingId,
  pendingFiveKindBonus,
  previewScorecard,
  previewScores,
  ratingForScore,
  ratingRank,
  rollDice,
  rollDie,
  scoreForCategory,
  selectCategory,
  sumDice,
  toggleHold,
  totalScore,
  type CategoryId,
  type DieValue,
  type GameState,
  type Rng,
  type Scorecard,
} from './engine';

/** Small deterministic PRNG for tests (not used by the engine itself). */
function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sequenceRng(values: readonly number[]): { rng: Rng; calls: () => number } {
  let index = 0;
  let calls = 0;
  return {
    rng: () => {
      calls += 1;
      const value = values[Math.min(index, values.length - 1)] ?? 0;
      index += 1;
      return value;
    },
    calls: () => calls,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    dice: [3, 3, 3, 2, 2],
    held: [false, false, false, false, false],
    rollsLeft: 2,
    scorecard: emptyScorecard(),
    bonusFiveKinds: 0,
    turn: 1,
    phase: 'playing',
    ...overrides,
  };
}

function card(values: Partial<Record<CategoryId, number>>): Scorecard {
  return { ...emptyScorecard(), ...values };
}

describe('catalogue', () => {
  it('defines 13 unique categories split into 6 upper and 7 lower', () => {
    expect(CATEGORIES).toHaveLength(13);
    expect(new Set(CATEGORY_IDS).size).toBe(13);
    expect(UPPER_CATEGORY_IDS).toHaveLength(6);
    expect(LOWER_CATEGORY_IDS).toHaveLength(7);
    expect(UPPER_CATEGORY_IDS).toEqual(['ones', 'twos', 'threes', 'fours', 'fives', 'sixes']);
    for (const id of CATEGORY_IDS) {
      expect(isCategoryId(id)).toBe(true);
      expect(getCategory(id).id).toBe(id);
      expect(getCategory(id).label.length).toBeGreaterThan(0);
      expect(getCategory(id).hint.length).toBeGreaterThan(0);
    }
    expect(isCategoryId('yahtzee')).toBe(false);
    expect(isCategoryId(42)).toBe(false);
  });
});

describe('rollDie', () => {
  it('maps injected random units deterministically to 1–6', () => {
    expect(rollDie(() => 0)).toBe(1);
    expect(rollDie(() => 0.5)).toBe(5);
    // bytes 255,251 -> 65531, which is below the rejection limit: 65531 % 6 = 5 -> 6
    const boundary = sequenceRng([0.9999999, 251.5 / 256]);
    expect(rollDie(boundary.rng)).toBe(6);
    expect(boundary.calls()).toBe(2);
  });

  it('rejects the biased tail values and draws again', () => {
    // bytes 255,255 -> 65535 >= 65532 rejected; next pair 0,0 -> 0 -> face 1
    const rejected = sequenceRng([0.9999999, 0.9999999, 0, 0]);
    expect(rollDie(rejected.rng)).toBe(1);
    expect(rejected.calls()).toBe(4);
  });

  it('consumes exactly two random numbers per accepted roll', () => {
    const source = sequenceRng([0.1, 0.2, 0.3, 0.4]);
    expect(rollDie(source.rng)).toBeGreaterThanOrEqual(1);
    expect(source.calls()).toBe(2);
  });

  it('clamps bad or out-of-range random values instead of throwing', () => {
    expect(rollDie(() => Number.NaN)).toBe(1);
    expect(rollDie(() => -3)).toBe(1);
    expect(rollDie(() => 2)).toBe(rollDie(() => 0.9999999));
    for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const value = rollDie(() => bad);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(6);
    }
  });

  it('never hangs on an adversarial stuck random source', () => {
    const value = rollDie(() => 0.9999999);
    expect(value).toBeGreaterThanOrEqual(1);
    expect(value).toBeLessThanOrEqual(6);
    expect(Number.isInteger(value)).toBe(true);
  });

  it('is deterministic for the same seed and reasonably uniform across faces', () => {
    const first = mulberry32(20261218);
    const second = mulberry32(20261218);
    const counts = [0, 0, 0, 0, 0, 0, 0];
    const total = 12000;
    for (let index = 0; index < total; index += 1) {
      const a = rollDie(first);
      const b = rollDie(second);
      expect(a).toBe(b);
      expect(Number.isInteger(a)).toBe(true);
      expect(a).toBeGreaterThanOrEqual(1);
      expect(a).toBeLessThanOrEqual(6);
      counts[a] += 1;
    }
    for (let face = 1; face <= 6; face += 1) {
      expect(counts[face]).toBeGreaterThan(1750);
      expect(counts[face]).toBeLessThan(2250);
    }
  });
});

describe('createGame & turn flow', () => {
  it('starts a fresh 13-turn game that must be rolled before scoring', () => {
    const state = createGame();
    expect(state.dice).toHaveLength(DIE_COUNT);
    expect(state.held).toEqual([false, false, false, false, false]);
    expect(state.rollsLeft).toBe(MAX_ROLLS);
    expect(state.turn).toBe(1);
    expect(state.phase).toBe('playing');
    expect(state.bonusFiveKinds).toBe(0);
    expect(filledCount(state.scorecard)).toBe(0);
    expect(hasRolled(state)).toBe(false);
    expect(canRoll(state)).toBe(true);
    expect(canToggleHold(state, 0)).toBe(false);
    for (const id of CATEGORY_IDS) expect(canSelectCategory(state, id)).toBe(false);
    expect(toggleHold(state, 0)).toBe(state);
    expect(selectCategory(state, 'ones')).toBeNull();
  });

  it('rolls all five dice on the first roll and decrements the roll counter', () => {
    const next = rollDice(createGame(), () => 0);
    expect(next.dice).toEqual([1, 1, 1, 1, 1]);
    expect(next.rollsLeft).toBe(2);
    expect(next.held).toEqual([false, false, false, false, false]);
    expect(hasRolled(next)).toBe(true);
    expect(canRoll(next)).toBe(true);
  });

  it('allows holding dice, rerolls only unheld dice and keeps held values', () => {
    const rolled = rollDice(createGame(), () => 0.5);
    expect(rolled.dice).toEqual([5, 5, 5, 5, 5]);
    const held = toggleHold(toggleHold(rolled, 1), 3);
    expect(held.held).toEqual([false, true, false, true, false]);
    expect(canToggleHold(held, 2)).toBe(true);

    const source = sequenceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const rerolled = rollDice(held, source.rng);
    // three unheld dice rolled (2 randoms each = 6 calls); held dice untouched
    expect(source.calls()).toBe(6);
    expect(rerolled.dice).toEqual([1, 5, 1, 5, 1]);
    expect(rerolled.held).toEqual([false, true, false, true, false]);
    expect(rerolled.rollsLeft).toBe(1);
  });

  it('can unlock a held die again before the next roll', () => {
    const rolled = rollDice(createGame(), () => 0);
    const held = toggleHold(rolled, 0);
    expect(held.held[0]).toBe(true);
    const unlocked = toggleHold(held, 0);
    expect(unlocked.held[0]).toBe(false);
  });

  it('stops rolling and holding after the third roll and requires a category', () => {
    let state = createGame();
    state = rollDice(state, () => 0);
    expect(state.rollsLeft).toBe(2);
    state = rollDice(state, () => 0);
    expect(state.rollsLeft).toBe(1);
    state = toggleHold(state, 0);
    state = rollDice(state, () => 0);
    expect(state.rollsLeft).toBe(0);
    expect(canRoll(state)).toBe(false);
    expect(canToggleHold(state, 0)).toBe(false);
    expect(canToggleHold(state, 4)).toBe(false);

    let rngCalls = 0;
    const blocked = rollDice(state, () => {
      rngCalls += 1;
      return 0;
    });
    expect(blocked).toBe(state);
    expect(rngCalls).toBe(0);
    expect(toggleHold(state, 1)).toBe(state);
    for (const id of CATEGORY_IDS) expect(canSelectCategory(state, id)).toBe(true);
  });

  it('ignores invalid die indices and non-integer indices', () => {
    const rolled = rollDice(createGame(), () => 0);
    for (const index of [-1, 5, 1.5, Number.NaN]) {
      expect(toggleHold(rolled, index)).toBe(rolled);
      expect(canToggleHold(rolled, index)).toBe(false);
    }
  });

  it('does not mutate the input state', () => {
    const initial = createGame();
    const snapshot = JSON.stringify(initial);
    const rolled = rollDice(initial, mulberry32(7));
    expect(JSON.stringify(initial)).toBe(snapshot);
    const held = toggleHold(rolled, 2);
    expect(rolled.held).toEqual([false, false, false, false, false]);
    expect(held.held[2]).toBe(true);
    const outcome = selectCategory(held, 'chance');
    expect(outcome).not.toBeNull();
    expect(held.scorecard.chance).toBeNull();
  });
});

describe('scoreForCategory', () => {
  const cases: Array<[DieValue[], Partial<Record<CategoryId, number>>]> = [
    [
      [1, 1, 2, 3, 4],
      {
        ones: 2,
        twos: 2,
        threes: 3,
        fours: 4,
        fives: 0,
        sixes: 0,
        'three-of-a-kind': 0,
        'four-of-a-kind': 0,
        'full-house': 0,
        'small-straight': 30,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 11,
      },
    ],
    [
      [6, 6, 6, 2, 1],
      {
        ones: 1,
        twos: 2,
        threes: 0,
        fours: 0,
        fives: 0,
        sixes: 18,
        'three-of-a-kind': 21,
        'four-of-a-kind': 0,
        'full-house': 0,
        'small-straight': 0,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 21,
      },
    ],
    [
      [5, 5, 5, 5, 1],
      {
        ones: 1,
        fives: 20,
        'three-of-a-kind': 21,
        'four-of-a-kind': 21,
        'full-house': 0,
        'small-straight': 0,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 21,
      },
    ],
    [
      [3, 3, 3, 5, 5],
      {
        threes: 9,
        fives: 10,
        'three-of-a-kind': 19,
        'four-of-a-kind': 0,
        'full-house': 25,
        'small-straight': 0,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 19,
      },
    ],
    [
      [3, 3, 3, 3, 5],
      {
        threes: 12,
        fives: 5,
        'three-of-a-kind': 17,
        'four-of-a-kind': 17,
        'full-house': 0,
        'five-of-a-kind': 0,
        chance: 17,
      },
    ],
    [
      [1, 2, 3, 4, 5],
      {
        'small-straight': 30,
        'large-straight': 40,
        'three-of-a-kind': 0,
        'full-house': 0,
        'five-of-a-kind': 0,
        chance: 15,
      },
    ],
    [
      [2, 3, 4, 5, 6],
      {
        'small-straight': 30,
        'large-straight': 40,
        'five-of-a-kind': 0,
        chance: 20,
      },
    ],
    [
      [1, 2, 3, 4, 6],
      {
        'small-straight': 30,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 16,
      },
    ],
    [
      [1, 2, 3, 5, 6],
      {
        'small-straight': 0,
        'large-straight': 0,
        'three-of-a-kind': 0,
        chance: 17,
      },
    ],
    [
      [2, 3, 4, 5, 5],
      {
        'small-straight': 30,
        'large-straight': 0,
        'full-house': 0,
        chance: 19,
      },
    ],
    [
      [3, 4, 5, 6, 6],
      {
        'small-straight': 30,
        'large-straight': 0,
        'five-of-a-kind': 0,
        chance: 24,
      },
    ],
    [
      [4, 4, 4, 4, 4],
      {
        fours: 20,
        'three-of-a-kind': 20,
        'four-of-a-kind': 20,
        'full-house': 0,
        'small-straight': 0,
        'large-straight': 0,
        'five-of-a-kind': 50,
        chance: 20,
      },
    ],
    [
      [2, 2, 2, 2, 3],
      {
        twos: 8,
        threes: 3,
        'three-of-a-kind': 11,
        'four-of-a-kind': 11,
        'full-house': 0,
        'five-of-a-kind': 0,
        chance: 11,
      },
    ],
  ];

  it.each(cases)('scores %j correctly', (dice, expected) => {
    for (const id of CATEGORY_IDS) {
      if (id in expected) {
        expect(scoreForCategory(dice, id), `${id} for ${dice.join(',')}`).toBe(expected[id]);
      }
    }
    const preview = previewScores(dice);
    for (const id of CATEGORY_IDS) expect(preview[id]).toBe(scoreForCategory(dice, id));
  });

  it('rejects five-of-a-kind as a full house and scores invalid combinations as 0', () => {
    expect(scoreForCategory([6, 6, 6, 6, 6], 'full-house')).toBe(0);
    expect(scoreForCategory([6, 6, 6, 6, 6], 'small-straight')).toBe(0);
    expect(scoreForCategory([6, 6, 6, 6, 6], 'large-straight')).toBe(0);
    expect(scoreForCategory([1, 1, 2, 2, 3], 'full-house')).toBe(0);
    expect(scoreForCategory([1, 1, 2, 3, 4], 'large-straight')).toBe(0);
    expect(scoreForCategory([1, 2, 4, 5, 6], 'small-straight')).toBe(0);
  });

  it('scores small straights that contain duplicates of the sequence', () => {
    expect(scoreForCategory([2, 2, 3, 4, 5], 'small-straight')).toBe(30);
    expect(scoreForCategory([3, 4, 5, 6, 6], 'small-straight')).toBe(30);
    expect(scoreForCategory([1, 2, 3, 4, 4], 'small-straight')).toBe(30);
  });

  it('exposes counting helpers', () => {
    expect(countFaces([1, 1, 3, 6, 6])).toEqual([0, 2, 0, 1, 0, 0, 2]);
    expect(sumDice([1, 2, 3, 4, 5])).toBe(15);
    expect(isFiveOfAKind([4, 4, 4, 4, 4])).toBe(true);
    expect(isFiveOfAKind([4, 4, 4, 4, 5])).toBe(false);
  });
});

describe('selectCategory & turn progression', () => {
  it('records the score, resets dice and advances to the next turn', () => {
    const state = rollDice(createGame(), () => 0.5); // [5,5,5,5,5]
    const outcome = selectCategory(state, 'fives');
    expect(outcome).not.toBeNull();
    expect(outcome!.base).toBe(25);
    expect(outcome!.bonus).toBe(0);
    expect(outcome!.gained).toBe(25);
    expect(outcome!.finished).toBe(false);
    expect(outcome!.state.turn).toBe(2);
    expect(outcome!.state.rollsLeft).toBe(MAX_ROLLS);
    expect(outcome!.state.phase).toBe('playing');
    expect(outcome!.state.scorecard.fives).toBe(25);
    expect(outcome!.state.dice).toEqual([1, 1, 1, 1, 1]);
    expect(outcome!.state.held).toEqual([false, false, false, false, false]);
    expect(hasRolled(outcome!.state)).toBe(false);
    expect(filledCount(outcome!.state.scorecard)).toBe(1);
    expect(outcome!.totals.grandTotal).toBe(25);
  });

  it('allows recording a zero score in a mismatched category', () => {
    const state = makeState({ dice: [1, 1, 2, 2, 3] });
    const outcome = selectCategory(state, 'sixes');
    expect(outcome).not.toBeNull();
    expect(outcome!.base).toBe(0);
    expect(outcome!.gained).toBe(0);
    expect(outcome!.state.scorecard.sixes).toBe(0);
    expect(outcome!.finished).toBe(false);
  });

  it('rejects used categories, unknown ids and calls before rolling', () => {
    const state = makeState({ dice: [2, 2, 2, 2, 2] });
    expect(selectCategory(state, 'chance')).not.toBeNull();
    const used = { ...state, scorecard: card({ chance: 10 }) };
    expect(canSelectCategory(used, 'chance')).toBe(false);
    expect(selectCategory(used, 'chance')).toBeNull();
    expect(selectCategory(state, 'bogus' as CategoryId)).toBeNull();
    const beforeRoll = { ...state, rollsLeft: MAX_ROLLS };
    expect(selectCategory(beforeRoll, 'ones')).toBeNull();
  });

  it('ends the game after all 13 categories are filled and blocks further actions', () => {
    const almost: Scorecard = card({
      ones: 3,
      twos: 6,
      threes: 9,
      fours: 12,
      fives: 15,
      sixes: 18,
      'three-of-a-kind': 20,
      'four-of-a-kind': 0,
      'full-house': 25,
      'small-straight': 30,
      'large-straight': 0,
      'five-of-a-kind': 0,
    });
    const state = makeState({
      dice: [1, 2, 3, 4, 5],
      rollsLeft: 1,
      turn: 13,
      scorecard: almost,
    });
    const outcome = selectCategory(state, 'chance');
    expect(outcome).not.toBeNull();
    expect(outcome!.base).toBe(15);
    expect(outcome!.finished).toBe(true);
    expect(outcome!.state.phase).toBe('finished');
    expect(outcome!.state.turn).toBe(MAX_TURNS);
    expect(filledCount(outcome!.state.scorecard)).toBe(13);
    expect(outcome!.state.rollsLeft).toBe(0);
    // upper subtotal = 3+6+9+12+15+18 = 63 -> +35 bonus
    expect(outcome!.totals.upperSubtotal).toBe(63);
    expect(outcome!.totals.upperBonus).toBe(35);
    expect(outcome!.totals.lowerSubtotal).toBe(20 + 0 + 25 + 30 + 0 + 0 + 15);
    expect(outcome!.totals.grandTotal).toBe(63 + 35 + 90);
    // the upper bonus was already active before this final selection
    expect(outcome!.upperBonusUnlocked).toBe(false);
    expect(totalScore(outcome!.state)).toBe(outcome!.totals.grandTotal);

    expect(canRoll(outcome!.state)).toBe(false);
    expect(canSelectCategory(outcome!.state, 'chance')).toBe(false);
    expect(rollDice(outcome!.state)).toBe(outcome!.state);
    expect(selectCategory(outcome!.state, 'chance')).toBeNull();
  });

  it('plays a complete 13-turn game deterministically with a seeded rng', () => {
    const rng = mulberry32(99);
    let state = createGame();
    const chosen: CategoryId[] = [];
    let recordedSum = 0;
    for (let turn = 1; turn <= MAX_TURNS; turn += 1) {
      expect(state.turn).toBe(turn);
      expect(state.phase).toBe('playing');
      expect(hasRolled(state)).toBe(false);
      state = rollDice(state, rng);
      if (turn % 2 === 0) {
        state = toggleHold(state, 0);
        state = toggleHold(state, 2);
        state = rollDice(state, rng);
      }
      if (turn % 3 === 0) state = rollDice(state, rng);
      expect(state.rollsLeft).toBeGreaterThanOrEqual(0);
      expect(state.rollsLeft).toBeLessThanOrEqual(2);
      const unused = CATEGORY_IDS.filter((id) => state.scorecard[id] === null);
      expect(unused.length).toBe(MAX_TURNS - turn + 1);
      // pick the highest base preview among remaining categories
      const previews = previewScores(state.dice);
      let best = unused[0]!;
      for (const id of unused) if (previews[id] > previews[best]) best = id;
      const outcome = selectCategory(state, best);
      expect(outcome).not.toBeNull();
      chosen.push(best);
      recordedSum += outcome!.base + outcome!.bonus;
      state = outcome!.state;
      if (turn < MAX_TURNS) {
        expect(outcome!.finished).toBe(false);
        expect(state.turn).toBe(turn + 1);
      }
    }
    expect(new Set(chosen).size).toBe(13);
    expect(state.phase).toBe('finished');
    expect(state.turn).toBe(MAX_TURNS);
    const totals = getTotals(state);
    expect(totals.filled).toBe(13);
    expect(totals.grandTotal).toBe(recordedSum + totals.upperBonus);
    expect(totals.grandTotal).toBe(totalScore(state));
    expect(totals.grandTotal).toBeGreaterThan(0);
  });
});

describe('upper section bonus', () => {
  it('awards +35 once the upper subtotal reaches 63, including exactly 63', () => {
    const atThreshold = computeTotals(
      card({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 }),
    );
    expect(atThreshold.upperSubtotal).toBe(63);
    expect(atThreshold.upperBonus).toBe(35);
    expect(atThreshold.upperTotal).toBe(98);
    expect(atThreshold.upperBonusReached).toBe(true);
    expect(atThreshold.upperBonusProgress).toBe(1);

    const below = computeTotals(
      card({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 17 }),
    );
    expect(below.upperSubtotal).toBe(62);
    expect(below.upperBonus).toBe(0);
    expect(below.upperTotal).toBe(62);
    expect(below.upperBonusReached).toBe(false);
    expect(below.upperBonusProgress).toBeCloseTo(62 / 63);
  });

  it('awards the bonus without needing all upper cells to be filled', () => {
    const partial = computeTotals(card({ ones: 5, twos: 10, threes: 15, fours: 20, fives: 15 }));
    expect(partial.upperSubtotal).toBe(65);
    expect(partial.upperBonus).toBe(35);
    expect(partial.upperFilled).toBe(5);
  });

  it('reports upperBonusUnlocked exactly once when a selection crosses the threshold', () => {
    const state = makeState({
      dice: [6, 6, 6, 1, 1],
      scorecard: card({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15 }),
    });
    const crossing = selectCategory(state, 'sixes');
    expect(crossing).not.toBeNull();
    expect(crossing!.base).toBe(18);
    expect(crossing!.upperBonusUnlocked).toBe(true);
    expect(crossing!.totals.upperBonus).toBe(35);

    const already = selectCategory(
      makeState({
        dice: [6, 6, 6, 1, 1],
        scorecard: card({ ones: 5, twos: 10, threes: 15, fours: 20, fives: 15 }),
      }),
      'sixes',
    );
    expect(already!.upperBonusUnlocked).toBe(false);
    expect(already!.totals.upperBonus).toBe(35);

    const notEnough = selectCategory(
      makeState({
        dice: [6, 5, 1, 1, 1],
        scorecard: card({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15 }),
      }),
      'sixes',
    );
    expect(notEnough!.base).toBe(6);
    expect(notEnough!.totals.upperSubtotal).toBe(51);
    expect(notEnough!.upperBonusUnlocked).toBe(false);
  });
});

describe('five-of-a-kind repeat bonus', () => {
  it('unlocks only after the five-of-a-kind category has been scored for 50', () => {
    const notYet = makeState({ dice: [4, 4, 4, 4, 4] });
    expect(isFiveKindBonusUnlocked(notYet.scorecard)).toBe(false);
    expect(pendingFiveKindBonus(notYet)).toBe(0);
    const first = selectCategory(notYet, 'five-of-a-kind');
    expect(first!.base).toBe(50);
    expect(first!.bonus).toBe(0);
    expect(first!.state.scorecard['five-of-a-kind']).toBe(50);
    expect(isFiveKindBonusUnlocked(first!.state.scorecard)).toBe(true);
    expect(first!.state.bonusFiveKinds).toBe(0);

    const zeroed = makeState({
      dice: [2, 3, 4, 5, 6],
      scorecard: card({ 'five-of-a-kind': 0 }),
    });
    expect(isFiveKindBonusUnlocked(zeroed.scorecard)).toBe(false);
    expect(pendingFiveKindBonus({ ...zeroed, dice: [1, 1, 1, 1, 1] })).toBe(0);
  });

  it('adds +100 to any later five-of-a-kind selection and tracks the count', () => {
    const unlocked = makeState({
      dice: [4, 4, 4, 4, 4],
      scorecard: card({ 'five-of-a-kind': 50 }),
      turn: 4,
    });
    expect(pendingFiveKindBonus(unlocked)).toBe(FIVE_KIND_BONUS);
    const previews = previewScorecard(unlocked);
    for (const id of CATEGORY_IDS) {
      expect(previews[id].bonus).toBe(100);
      expect(previews[id].total).toBe(previews[id].base + 100);
    }
    expect(previews.chance.total).toBe(20 + 100);
    expect(previews['four-of-a-kind'].total).toBe(20 + 100);
    expect(previews['full-house'].total).toBe(0 + 100);

    const outcome = selectCategory(unlocked, 'chance');
    expect(outcome!.base).toBe(20);
    expect(outcome!.bonus).toBe(100);
    expect(outcome!.gained).toBe(120);
    expect(outcome!.state.scorecard.chance).toBe(20);
    expect(outcome!.state.bonusFiveKinds).toBe(1);
    expect(outcome!.totals.fiveKindBonus).toBe(100);
    expect(outcome!.totals.grandTotal).toBe(50 + 20 + 100);
  });

  it('applies the bonus even when the chosen category itself scores 0', () => {
    const unlocked = makeState({
      dice: [6, 6, 6, 6, 6],
      scorecard: card({ 'five-of-a-kind': 50 }),
    });
    const outcome = selectCategory(unlocked, 'full-house');
    expect(outcome!.base).toBe(0);
    expect(outcome!.bonus).toBe(100);
    expect(outcome!.gained).toBe(100);
    expect(outcome!.state.scorecard['full-house']).toBe(0);
    expect(outcome!.state.bonusFiveKinds).toBe(1);
  });

  it('does not apply the bonus when the dice are not five-of-a-kind', () => {
    const unlocked = makeState({
      dice: [6, 6, 6, 6, 5],
      scorecard: card({ 'five-of-a-kind': 50 }),
    });
    expect(pendingFiveKindBonus(unlocked)).toBe(0);
    const outcome = selectCategory(unlocked, 'chance');
    expect(outcome!.base).toBe(29);
    expect(outcome!.bonus).toBe(0);
    expect(outcome!.state.bonusFiveKinds).toBe(0);
  });

  it('accumulates multiple repeat bonuses', () => {
    const state = makeState({
      dice: [2, 2, 2, 2, 2],
      scorecard: card({ 'five-of-a-kind': 50, chance: 12 }),
      bonusFiveKinds: 1,
      turn: 5,
    });
    const outcome = selectCategory(state, 'threes');
    expect(outcome!.base).toBe(0);
    expect(outcome!.bonus).toBe(100);
    expect(outcome!.state.bonusFiveKinds).toBe(2);
    expect(outcome!.totals.fiveKindBonus).toBe(200);
    expect(outcome!.totals.grandTotal).toBe(50 + 12 + 0 + 200);
  });

  it('does not pay a bonus after the game has finished', () => {
    const finished = makeState({
      dice: [1, 1, 1, 1, 1],
      scorecard: card({ 'five-of-a-kind': 50 }),
      phase: 'finished',
      rollsLeft: 0,
    });
    expect(pendingFiveKindBonus(finished)).toBe(0);
    expect(previewScorecard(finished).chance.bonus).toBe(0);
  });
});

describe('totals', () => {
  it('sums upper, bonuses, lower and repeat bonuses', () => {
    const totals = computeTotals(
      card({
        ones: 5,
        twos: 10,
        threes: 15,
        fours: 20,
        fives: 25,
        sixes: 30,
        'three-of-a-kind': 30,
        'four-of-a-kind': 30,
        'full-house': 25,
        'small-straight': 30,
        'large-straight': 40,
        'five-of-a-kind': 50,
        chance: 30,
      }),
      2,
    );
    expect(totals.upperSubtotal).toBe(105);
    expect(totals.upperBonus).toBe(35);
    expect(totals.upperTotal).toBe(140);
    expect(totals.lowerSubtotal).toBe(235);
    expect(totals.fiveKindBonus).toBe(200);
    expect(totals.grandTotal).toBe(575);
    expect(totals.filled).toBe(13);
    expect(totals.upperFilled).toBe(6);
  });

  it('treats an empty scorecard as zero and sanitizes negative bonus counts', () => {
    const totals = computeTotals(emptyScorecard(), -3);
    expect(totals.grandTotal).toBe(0);
    expect(totals.filled).toBe(0);
    expect(totals.upperBonusProgress).toBe(0);
    expect(computeTotals(emptyScorecard(), Number.NaN).fiveKindBonus).toBe(0);
    expect(computeTotals(emptyScorecard(), 1.9).fiveKindBonus).toBe(100);
  });

  it('keeps zero scores as filled cells', () => {
    const totals = computeTotals(card({ ones: 0, 'three-of-a-kind': 0 }));
    expect(totals.filled).toBe(2);
    expect(totals.upperFilled).toBe(1);
    expect(totals.upperSubtotal).toBe(0);
    expect(totals.grandTotal).toBe(0);
  });
});

describe('ratings', () => {
  it('defines the four tiers in ascending order', () => {
    expect(RATINGS.map((rating) => rating.label)).toEqual(['新手', '好手', '高手', '骰王']);
    expect(RATINGS.map((rating) => rating.id)).toEqual(['novice', 'adept', 'master', 'king']);
    for (let index = 1; index < RATINGS.length; index += 1) {
      expect(RATINGS[index]!.minScore).toBeGreaterThan(RATINGS[index - 1]!.minScore);
    }
    for (const rating of RATINGS) expect(isRatingId(rating.id)).toBe(true);
    expect(isRatingId('legend')).toBe(false);
  });

  it('maps scores to tiers at the exact boundaries', () => {
    expect(ratingForScore(0).id).toBe('novice');
    expect(ratingForScore(149).id).toBe('novice');
    expect(ratingForScore(150).id).toBe('adept');
    expect(ratingForScore(219).id).toBe('adept');
    expect(ratingForScore(220).id).toBe('master');
    expect(ratingForScore(299).id).toBe('master');
    expect(ratingForScore(300).id).toBe('king');
    expect(ratingForScore(999).id).toBe('king');
  });

  it('treats negative, NaN and infinite scores as the lowest tier', () => {
    expect(ratingForScore(-50).id).toBe('novice');
    expect(ratingForScore(Number.NaN).id).toBe('novice');
    expect(ratingForScore(Number.POSITIVE_INFINITY).id).toBe('novice');
  });

  it('ranks and compares ratings safely', () => {
    expect(ratingRank('novice')).toBe(0);
    expect(ratingRank('king')).toBe(3);
    expect(ratingRank(null)).toBe(-1);
    expect(ratingRank('bogus' as never)).toBe(-1);
    expect(betterRating(null, null)).toBeNull();
    expect(betterRating('novice', null)).toBe('novice');
    expect(betterRating(null, 'master')).toBe('master');
    expect(betterRating('adept', 'master')).toBe('master');
    expect(betterRating('king', 'master')).toBe('king');
    expect(betterRating('master', 'master')).toBe('master');
  });
});

describe('constants', () => {
  it('keeps the documented rule values', () => {
    expect(MAX_ROLLS).toBe(3);
    expect(MAX_TURNS).toBe(13);
    expect(DIE_COUNT).toBe(5);
    expect(UPPER_BONUS_THRESHOLD).toBe(63);
    expect(UPPER_BONUS).toBe(35);
    expect(FIVE_KIND_BONUS).toBe(100);
  });
});
