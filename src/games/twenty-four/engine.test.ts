import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  OPERATORS,
  TARGET,
  TwentyFourEngine,
  addFractions,
  applyCompletion,
  applyOperator,
  divideFractions,
  equalsFraction,
  evaluateExpression,
  expressionLeaves,
  expressionToString,
  expressionUsesDivision,
  firstMergeOf,
  formatFraction,
  formatTime,
  fraction,
  generatePuzzle,
  getDifficulty,
  isDifficultyId,
  multiplyFractions,
  sanitizeStats,
  scoreCompletion,
  solveFractions,
  solveNumbers,
  subtractFractions,
  valueNode,
  type DifficultyId,
  type ExpressionNode,
  type Operator,
  type Solution,
} from './engine';

function sortedLeaves(solution: Solution): string[] {
  return expressionLeaves(solution.node)
    .map((value) => formatFraction(value))
    .sort();
}

function sortedNumbers(numbers: readonly number[]): string[] {
  return numbers.map((value) => formatFraction(fraction(value))).sort();
}

function node(op: Operator, left: ExpressionNode, right: ExpressionNode): ExpressionNode {
  return { kind: 'operator', op, left, right };
}

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

describe('fractions', () => {
  it('normalizes into lowest terms with a positive denominator', () => {
    expect(fraction(6, 8)).toEqual({ n: 3, d: 4 });
    expect(fraction(-6, 8)).toEqual({ n: -3, d: 4 });
    expect(fraction(6, -8)).toEqual({ n: -3, d: 4 });
    expect(fraction(0, 5)).toEqual({ n: 0, d: 1 });
    expect(fraction(10)).toEqual({ n: 10, d: 1 });
  });

  it('rejects zero denominators and non-integers', () => {
    expect(() => fraction(1, 0)).toThrow(/denominator/);
    expect(() => fraction(1.5, 2)).toThrow(/integers/);
    expect(() => fraction(1, 0.5)).toThrow(/integers/);
  });

  it('adds, subtracts and multiplies exactly', () => {
    expect(addFractions(fraction(1, 3), fraction(2, 3))).toEqual({ n: 1, d: 1 });
    expect(addFractions(fraction(1, 6), fraction(1, 3))).toEqual({ n: 1, d: 2 });
    expect(subtractFractions(fraction(1, 2), fraction(3, 4))).toEqual({ n: -1, d: 4 });
    expect(multiplyFractions(fraction(2, 3), fraction(3, 4))).toEqual({ n: 1, d: 2 });
  });

  it('divides exactly and refuses division by zero', () => {
    expect(divideFractions(fraction(2, 3), fraction(4, 9))).toEqual({ n: 3, d: 2 });
    expect(divideFractions(fraction(5), fraction(0, 7))).toBeNull();
  });

  it('formats integers and fractions for display', () => {
    expect(formatFraction(fraction(24))).toBe('24');
    expect(formatFraction(fraction(-3, 4))).toBe('-3/4');
    expect(formatFraction(fraction(8, 3))).toBe('8/3');
  });

  it('applies every operator through applyOperator', () => {
    expect(applyOperator('+', fraction(1), fraction(2))).toEqual({ n: 3, d: 1 });
    expect(applyOperator('-', fraction(1), fraction(2))).toEqual({ n: -1, d: 1 });
    expect(applyOperator('*', fraction(3), fraction(8))).toEqual({ n: 24, d: 1 });
    expect(applyOperator('/', fraction(8), fraction(4))).toEqual({ n: 2, d: 1 });
    expect(applyOperator('/', fraction(8), fraction(0))).toBeNull();
  });
});

describe('expressions', () => {
  it('prints infix expressions with minimal parentheses', () => {
    const classic = node(
      '/',
      valueNode(fraction(6)),
      node('-', valueNode(fraction(1)), node('/', valueNode(fraction(3)), valueNode(fraction(4)))),
    );
    expect(expressionToString(classic)).toBe('6 ÷ (1 − 3 ÷ 4)');
    expect(evaluateExpression(classic)).toEqual(fraction(24));

    const chain = node(
      '/',
      node('*', valueNode(fraction(2)), valueNode(fraction(3))),
      valueNode(fraction(4)),
    );
    expect(expressionToString(chain)).toBe('2 × 3 ÷ 4');
    expect(
      expressionToString(
        node(
          '-',
          valueNode(fraction(1)),
          node('-', valueNode(fraction(2)), valueNode(fraction(3))),
        ),
      ),
    ).toBe('1 − (2 − 3)');
  });

  it('exposes leaves and whether division is used', () => {
    const withDivision = node('/', valueNode(fraction(8)), valueNode(fraction(2)));
    expect(expressionLeaves(withDivision).map(formatFraction)).toEqual(['8', '2']);
    expect(expressionUsesDivision(withDivision)).toBe(true);
    const withoutDivision = node('+', valueNode(fraction(8)), valueNode(fraction(2)));
    expect(expressionUsesDivision(withoutDivision)).toBe(false);
  });

  it('finds the first merge of a solution', () => {
    const solution = solveNumbers([1, 3, 4, 6])[0]!;
    const first = firstMergeOf(solution.node);
    expect(first).not.toBeNull();
    expect(formatFraction(first!.left)).toBe('3');
    expect(formatFraction(first!.right)).toBe('4');
    expect(first!.op).toBe('/');
    expect(first!.result).toEqual(fraction(3, 4));
  });
});

describe('solver', () => {
  it('solves a classic board and uses each number exactly once', () => {
    const solutions = solveNumbers([1, 2, 3, 4]);
    expect(solutions.length).toBeGreaterThan(0);
    for (const solution of solutions) {
      expect(solution.value).toEqual(fraction(TARGET));
      expect(evaluateExpression(solution.node)).toEqual(fraction(TARGET));
      expect(sortedLeaves(solution)).toEqual(sortedNumbers([1, 2, 3, 4]));
      expect(solution.expression.length).toBeGreaterThan(0);
    }
  });

  it('finds the only division solution for 3, 3, 8, 8', () => {
    const solutions = solveNumbers([3, 3, 8, 8]);
    expect(solutions).toHaveLength(1);
    expect(solutions[0]!.usesDivision).toBe(true);
    expect(solutions[0]!.expression).toBe('8 ÷ (3 − 8 ÷ 3)');
  });

  it('finds the hard solution for 1, 3, 4, 6', () => {
    const solutions = solveNumbers([1, 3, 4, 6]);
    expect(solutions).toHaveLength(1);
    expect(solutions[0]!.expression).toBe('6 ÷ (1 − 3 ÷ 4)');
    expect(solutions[0]!.usesDivision).toBe(true);
  });

  it('returns no solutions for unsolvable boards', () => {
    expect(solveNumbers([1, 1, 1, 1])).toEqual([]);
    expect(solveNumbers([6, 8, 8])).toEqual([]);
  });

  it('deduplicates commutative and associative variants', () => {
    const solutions = solveNumbers([6, 6, 6, 6]);
    const expressions = solutions.map((solution) => solution.expression);
    expect(expressions).toContain('6 + 6 + 6 + 6');
    expect(new Set(expressions).size).toBe(expressions.length);
  });

  it('solves fractional mid-game boards', () => {
    const solutions = solveFractions([fraction(3, 4), fraction(1), fraction(6)]);
    expect(solutions.length).toBeGreaterThan(0);
    expect(solutions[0]!.expression).toBe('6 ÷ (1 − 3/4)');
  });

  it('honours the solution limit', () => {
    expect(solveNumbers([1, 2, 3, 4], 1)).toHaveLength(1);
    expect(solveFractions([], 5)).toEqual([]);
    expect(solveNumbers([1, 2, 3, 4]).length).toBeGreaterThan(4);
  });

  it('rejects non-integer input', () => {
    expect(solveNumbers([1, 2.5, 3, 4])).toEqual([]);
  });
});

describe('puzzle generation', () => {
  it('defines three ordered difficulties and validates ids', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['简单', '普通', '困难']);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('extreme')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(getDifficulty('hard').max).toBe(13);
    expect(() => getDifficulty('extreme' as DifficultyId)).toThrow(/Unknown difficulty/);
  });

  it('generates solvable in-range puzzles matching each difficulty', () => {
    for (const def of DIFFICULTIES) {
      for (const seed of [1, 7, 42, 2024]) {
        const puzzle = generatePuzzle({ difficulty: def.id, rng: seeded(seed) });
        expect(puzzle.difficulty).toBe(def.id);
        expect(puzzle.numbers).toHaveLength(4);
        for (const value of puzzle.numbers) {
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(def.min);
          expect(value).toBeLessThanOrEqual(def.max);
        }
        expect(puzzle.solutions.length).toBeGreaterThan(0);
        if (def.divisionFree) {
          expect(puzzle.solutions.some((solution) => !solution.usesDivision)).toBe(true);
        }
        if (def.requireDivision) {
          expect(puzzle.solutions.every((solution) => solution.usesDivision)).toBe(true);
        }
        for (const solution of puzzle.solutions) {
          expect(sortedLeaves(solution)).toEqual(sortedNumbers(puzzle.numbers));
        }
      }
    }
  });

  it('is deterministic for a seeded RNG', () => {
    const first = generatePuzzle({ difficulty: 'normal', rng: seeded(99) });
    const second = generatePuzzle({ difficulty: 'normal', rng: seeded(99) });
    expect(second.numbers).toEqual(first.numbers);
    expect(second.solutions.map((solution) => solution.expression)).toEqual(
      first.solutions.map((solution) => solution.expression),
    );
  });

  it('falls back to verified presets when random sampling fails', () => {
    const easy = generatePuzzle({ difficulty: 'easy', rng: () => 0, attempts: 1 });
    expect(easy.numbers).toEqual([1, 2, 3, 4]);
    const hard = generatePuzzle({ difficulty: 'hard', rng: () => 0, attempts: 1 });
    expect(hard.numbers).toEqual([3, 3, 8, 8]);
    expect(hard.solutions.every((solution) => solution.usesDivision)).toBe(true);
  });
});

describe('engine state machine', () => {
  function makeEngine(numbers: number[] = [1, 2, 3, 4]): TwentyFourEngine {
    return new TwentyFourEngine({ numbers, difficulty: 'normal', rng: seeded(5) });
  }

  it('starts with four cards, no selection and a stopped clock', () => {
    const engine = makeEngine();
    expect(engine.remaining).toBe(4);
    expect(engine.status).toBe('playing');
    expect(engine.moves).toBe(0);
    expect(engine.selectedCardId).toBeNull();
    expect(engine.selectedOp).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(new Set(engine.cards.map((card) => card.id)).size).toBe(4);
    expect(engine.cards.map((card) => formatFraction(card.value))).toEqual(['1', '2', '3', '4']);
  });

  it('selects, toggles and switches cards', () => {
    const engine = makeEngine();
    const [first, second] = engine.cards;
    expect(engine.tapCard(first!.id, 1)).toEqual({ kind: 'selected', cardId: first!.id });
    expect(engine.selectedCardId).toBe(first!.id);
    expect(engine.tapCard(first!.id, 1)).toEqual({ kind: 'deselected', cardId: first!.id });
    expect(engine.selectedCardId).toBeNull();
    engine.tapCard(first!.id, 1);
    expect(engine.tapCard(second!.id, 1)).toEqual({ kind: 'selected', cardId: second!.id });
    expect(engine.selectedCardId).toBe(second!.id);
  });

  it('requires a selected card before choosing an operator', () => {
    const engine = makeEngine();
    expect(engine.chooseOperator('+')).toEqual({ kind: 'noop', reason: 'no-card-selected' });
    engine.tapCard(engine.cards[0]!.id, 1);
    expect(engine.chooseOperator('+')).toEqual({ kind: 'selected', op: '+' });
    expect(engine.selectedOp).toBe('+');
    expect(engine.chooseOperator('+')).toEqual({ kind: 'deselected', op: '+' });
    expect(engine.selectedOp).toBeNull();
  });

  it('merges two cards with exact fraction arithmetic', () => {
    const engine = makeEngine([1, 3, 4, 6]);
    const [one, three, four] = engine.cards;
    engine.tapCard(three!.id, 1000);
    engine.chooseOperator('/');
    const outcome = engine.tapCard(four!.id, 1000);
    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') throw new Error('expected merge');
    expect(outcome.merge.card.value).toEqual(fraction(3, 4));
    expect(outcome.merge.card.expression).toBe('3 ÷ 4');
    expect(engine.remaining).toBe(3);
    expect(engine.moves).toBe(1);
    expect(engine.startedAt).toBe(1000);
    expect(engine.selectedCardId).toBeNull();
    expect(engine.selectedOp).toBeNull();
    expect(engine.cards.map((card) => formatFraction(card.value))).toEqual(['1', '3/4', '6']);
    expect(engine.cards.some((card) => card.id === one!.id)).toBe(true);
  });

  it('rejects invalid merges without changing state', () => {
    const engine = makeEngine([3, 3, 8, 8]);
    const [first, second] = engine.cards;
    expect(engine.merge(first!.id, '+', first!.id, 1)).toEqual({
      kind: 'noop',
      reason: 'same-card',
    });
    expect(engine.merge(first!.id, '+', 9999, 1)).toEqual({
      kind: 'noop',
      reason: 'invalid-card',
    });
    engine.merge(first!.id, '-', second!.id, 1);
    expect(engine.cards.map((card) => formatFraction(card.value))).toEqual(['0', '8', '8']);
    const zero = engine.cards[0]!;
    const eight = engine.cards[1]!;
    expect(engine.merge(eight!.id, '/', zero!.id, 2)).toEqual({
      kind: 'noop',
      reason: 'divide-by-zero',
    });
    expect(engine.moves).toBe(1);
  });

  it('undoes merges and restores the previous board', () => {
    const engine = makeEngine();
    const [a, b, c] = engine.cards;
    engine.merge(a!.id, '+', b!.id, 100);
    expect(engine.moves).toBe(1);
    expect(engine.canUndo).toBe(true);
    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(0);
    expect(engine.cards.map((card) => formatFraction(card.value))).toEqual(['1', '2', '3', '4']);
    expect(engine.undo()).toBe(false);
    expect(engine.cards.some((card) => card.id === c!.id)).toBe(true);
  });

  it('wins at exactly 24 and rejects further input', () => {
    const engine = makeEngine([1, 2, 3, 4]);
    const [one, two, three, four] = engine.cards;

    engine.tapCard(one!.id, 1000);
    engine.chooseOperator('+');
    const first = engine.tapCard(two!.id, 1000);
    if (first.kind !== 'merged') throw new Error('expected first merge');
    const sum = first.merge.card;

    engine.tapCard(sum.id, 1100);
    engine.chooseOperator('+');
    const second = engine.tapCard(three!.id, 1100);
    if (second.kind !== 'merged') throw new Error('expected second merge');
    const six = second.merge.card;

    engine.tapCard(six.id, 1200);
    engine.chooseOperator('*');
    const last = engine.tapCard(four!.id, 1200);
    if (last.kind !== 'merged') throw new Error('expected final merge');

    expect(last.merge.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.remaining).toBe(1);
    expect(engine.moves).toBe(3);
    expect(formatFraction(engine.cards[0]!.value)).toBe('24');
    expect(engine.elapsed(1500)).toBe(200);
    expect(engine.tapCard(engine.cards[0]!.id, 1300)).toEqual({
      kind: 'noop',
      reason: 'finished',
    });
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);
  });

  it('marks a dead end when the last card is not 24', () => {
    const engine = makeEngine([1, 2, 3, 4]);
    const [one, two, three, four] = engine.cards;
    engine.merge(one!.id, '+', two!.id, 100);
    const threeCard = engine.cards.find((card) => card.expression !== null)!;
    engine.merge(threeCard.id, '+', three!.id, 100);
    const sixCard = engine.cards.find((card) => card.expression === '1 + 2 + 3')!;
    const outcome = engine.merge(sixCard.id, '+', four!.id, 100);
    if (outcome.kind !== 'merged') throw new Error('expected merge');
    expect(outcome.won).toBe(false);
    expect(outcome.stuck).toBe(true);
    expect(engine.status).toBe('stuck');
    expect(formatFraction(engine.cards[0]!.value)).toBe('10');
    expect(engine.undo()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.remaining).toBe(2);
  });

  it('freezes the clock and blocks input while paused', () => {
    const engine = makeEngine();
    const [a, b] = engine.cards;
    engine.merge(a!.id, '+', b!.id, 1000);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.pause(2100)).toBe(false);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(9000)).toBe(1000);
    expect(engine.tapCard(engine.cards[0]!.id, 9000)).toEqual({
      kind: 'noop',
      reason: 'paused',
    });
    expect(engine.chooseOperator('+')).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.undo()).toBe(false);
    expect(engine.resume(9000)).toBe(true);
    expect(engine.elapsed(9500)).toBe(1500);
  });

  it('resets the same puzzle and starts a new one', () => {
    const engine = makeEngine([1, 2, 3, 4]);
    const original = engine.puzzle.numbers;
    engine.merge(engine.cards[0]!.id, '+', engine.cards[1]!.id, 500);
    engine.resetRound();
    expect(engine.moves).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.elapsed(1000)).toBe(0);
    expect(engine.cards.map((card) => formatFraction(card.value))).toEqual(['1', '2', '3', '4']);
    expect(engine.canUndo).toBe(false);
    expect(engine.puzzle.numbers).toEqual(original);
    expect(engine.round).toBe(1);

    engine.newPuzzle();
    expect(engine.round).toBe(2);
    expect(engine.cards).toHaveLength(4);
    expect(engine.cards.map((card) => formatFraction(card.value)).sort()).toEqual(
      [...engine.puzzle.numbers].map(String).sort(),
    );
  });

  it('switches difficulty and generates a matching puzzle', () => {
    const engine = makeEngine();
    engine.setDifficulty('hard');
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.puzzle.difficulty).toBe('hard');
    for (const value of engine.puzzle.numbers) {
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(13);
    }
    expect(engine.puzzle.solutions.every((solution) => solution.usesDivision)).toBe(true);
  });

  it('rejects invalid initial numbers', () => {
    expect(() => new TwentyFourEngine({ numbers: [1, 2, 3] })).toThrow(/exactly 4/);
    expect(() => new TwentyFourEngine({ numbers: [0, 1, 2, 3] })).toThrow(/invalid card/);
    expect(() => new TwentyFourEngine({ numbers: [1, 1, 1, 1] })).toThrow(/not solvable/);
  });

  it('offers a next-step hint that maps back to real cards', () => {
    const engine = makeEngine([1, 3, 4, 6]);
    const step = engine.hintStep();
    expect(step).not.toBeNull();
    expect(step!.text).toContain('=');
    expect(step!.result).toEqual(fraction(3, 4));
    const a = engine.cards.find((card) => card.id === step!.aId)!;
    const b = engine.cards.find((card) => card.id === step!.bId)!;
    const result = applyOperator(step!.op, a.value, b.value);
    expect(result).toEqual(step!.result);
    expect(engine.hintsUsed).toBe(1);
  });

  it('reveals a full solution and admits when the board is doomed', () => {
    const engine = makeEngine([1, 3, 4, 6]);
    expect(engine.revealSolution()).toBe('6 ÷ (1 − 3 ÷ 4) = 24');
    expect(engine.hintsUsed).toBe(1);

    const doomed = makeEngine([3, 3, 8, 8]);
    doomed.merge(doomed.cards[0]!.id, '+', doomed.cards[1]!.id, 1);
    expect(doomed.cards.map((card) => formatFraction(card.value))).toEqual(['6', '8', '8']);
    expect(doomed.hintStep()).toBeNull();
    expect(doomed.revealSolution()).toBeNull();
  });

  it('keeps operators and merge results exact through several steps', () => {
    const engine = makeEngine([3, 3, 8, 8]);
    const [a, b] = engine.cards;
    const minus = engine.merge(a!.id, '-', b!.id, 1);
    if (minus.kind !== 'merged') throw new Error('expected merge');
    expect(minus.card.value).toEqual(fraction(0));

    const eightA = engine.cards.find((card) => formatFraction(card.value) === '8')!;
    const eightB = engine.cards.filter((card) => formatFraction(card.value) === '8')[1]!;
    const division = engine.merge(eightA.id, '/', eightB.id, 2);
    if (division.kind !== 'merged') throw new Error('expected merge');
    expect(division.card.value).toEqual(fraction(1));

    const zero = engine.cards.find((card) => formatFraction(card.value) === '0')!;
    const one = engine.cards.find((card) => formatFraction(card.value) === '1')!;
    const sum = engine.merge(zero.id, '+', one.id, 3);
    if (sum.kind !== 'merged') throw new Error('expected merge');
    expect(sum.card.value).toEqual(fraction(1));
    expect(sum.stuck).toBe(true);
    expect(engine.status).toBe('stuck');
  });
});

describe('scoring', () => {
  it('rewards fast, short, hint-free solves', () => {
    const breakdown = scoreCompletion({ timeMs: 3000, merges: 3, hintsUsed: 0, combo: 1 });
    expect(breakdown.base).toBe(100);
    expect(breakdown.timeBonus).toBe(114);
    expect(breakdown.moveBonus).toBe(45);
    expect(breakdown.hintPenalty).toBe(0);
    expect(breakdown.multiplier).toBe(1);
    expect(breakdown.total).toBe(259);
  });

  it('drops the time bonus after a minute and caps hint penalties', () => {
    const slow = scoreCompletion({ timeMs: 90_000, merges: 3, hintsUsed: 0, combo: 1 });
    expect(slow.timeBonus).toBe(0);
    expect(scoreCompletion({ timeMs: 0, merges: 3, hintsUsed: 9, combo: 1 }).hintPenalty).toBe(45);
  });

  it('reduces the move bonus for extra merges', () => {
    expect(scoreCompletion({ timeMs: 0, merges: 3, hintsUsed: 0, combo: 1 }).moveBonus).toBe(45);
    expect(scoreCompletion({ timeMs: 0, merges: 4, hintsUsed: 0, combo: 1 }).moveBonus).toBe(30);
    expect(scoreCompletion({ timeMs: 0, merges: 5, hintsUsed: 0, combo: 1 }).moveBonus).toBe(15);
    expect(scoreCompletion({ timeMs: 0, merges: 9, hintsUsed: 0, combo: 1 }).moveBonus).toBe(0);
  });

  it('applies the combo multiplier up to 2×', () => {
    const first = scoreCompletion({ timeMs: 10_000, merges: 3, hintsUsed: 0, combo: 1 });
    const third = scoreCompletion({ timeMs: 10_000, merges: 3, hintsUsed: 0, combo: 3 });
    const sixth = scoreCompletion({ timeMs: 10_000, merges: 3, hintsUsed: 0, combo: 6 });
    expect(third.multiplier).toBe(1.5);
    expect(sixth.multiplier).toBe(2);
    expect(third.total).toBeGreaterThan(first.total);
    expect(sixth.total).toBeGreaterThan(third.total);
  });

  it('never returns a negative or absurdly small score', () => {
    const worst = scoreCompletion({ timeMs: 999_000, merges: 40, hintsUsed: 3, combo: 1 });
    expect(worst.total).toBeGreaterThanOrEqual(10);
  });

  it('formats elapsed time', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65_000)).toBe('1:05');
    expect(formatTime(3_725_000)).toBe('1:02:05');
    expect(formatTime(Number.NaN)).toBe('0:00');
  });
});

describe('persisted stats', () => {
  it('sanitizes corrupt storage values', () => {
    expect(sanitizeStats(null)).toEqual(EMPTY_STATS);
    expect(sanitizeStats('nope')).toEqual(EMPTY_STATS);
    expect(sanitizeStats({ highScore: -5, bestCombo: 2.9, solved: 'x', bestTimeMs: -1 })).toEqual({
      highScore: 0,
      bestCombo: 2,
      solved: 0,
      bestTimeMs: null,
    });
    expect(
      sanitizeStats({ highScore: 1234.7, bestCombo: 7, solved: 9, bestTimeMs: 4321.9 }),
    ).toEqual({ highScore: 1234, bestCombo: 7, solved: 9, bestTimeMs: 4321 });
  });

  it('merges a completion into the stats', () => {
    const first = applyCompletion(EMPTY_STATS, { score: 300, combo: 2, timeMs: 8000 });
    expect(first).toEqual({ highScore: 300, bestCombo: 2, solved: 1, bestTimeMs: 8000 });
    const second = applyCompletion(first, { score: 250, combo: 4, timeMs: 12_000 });
    expect(second).toEqual({ highScore: 300, bestCombo: 4, solved: 2, bestTimeMs: 8000 });
    const third = applyCompletion(second, { score: 500, combo: 1, timeMs: 4000 });
    expect(third).toEqual({ highScore: 500, bestCombo: 4, solved: 3, bestTimeMs: 4000 });
  });
});

describe('operator catalogue', () => {
  it('keeps the four arithmetic operators in display order', () => {
    expect(OPERATORS).toEqual(['+', '-', '*', '/']);
    expect([...new Set(OPERATORS)].length).toBe(4);
    expect(equalsFraction(fraction(1, 2), fraction(2, 4))).toBe(true);
  });
});
