import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_GEM_SCORE,
  BOARD_SIZE,
  EMPTY_PROGRESS,
  FIVE_MATCH_BONUS,
  FOUR_MATCH_BONUS,
  GEM_KINDS,
  MatchThreeEngine,
  SPECIAL_TRIGGER_BONUS,
  TARGET_SCORE,
  createGemIdSource,
  findAvailableMove,
  findMatches,
  generateBoard,
  hasMatches,
  isAdjacent,
  mergeProgress,
  resolveSwap,
  sanitizeProgress,
  shuffleBoard,
  starsForScore,
  type Board,
  type Gem,
  type GemKind,
  type SpecialKind,
} from './engine';

const LETTERS: Record<string, GemKind> = {
  R: 'ruby',
  A: 'amber',
  E: 'emerald',
  S: 'sapphire',
  P: 'amethyst',
  D: 'diamond',
};

/** 8×8 filler with no run of three: kinds advance by 2 per column, 2 per row. */
function baseGrid(): string[][] {
  const letters = ['R', 'A', 'E', 'S', 'P', 'D'];
  return Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => letters[(row * 2 + col) % letters.length]!),
  );
}

function makeBoard(
  mutate?: (grid: string[][]) => void,
  specials: Record<string, SpecialKind> = {},
): Board {
  const grid = baseGrid();
  mutate?.(grid);
  const ids = createGemIdSource(1);
  return grid.map((row, rowIndex) =>
    row.map((letter, colIndex) => {
      if (letter === '.') return null;
      const kind = LETTERS[letter] ?? 'ruby';
      const gem: Gem = ids.next(kind);
      const special = specials[`${rowIndex}:${colIndex}`];
      return special ? { ...gem, special } : gem;
    }),
  );
}

/** 2×2 tiled board: no run of three and no swap can create one. */
function deadBoard(): Board {
  const ids = createGemIdSource(1);
  const pattern: GemKind[][] = [
    ['ruby', 'amber'],
    ['emerald', 'sapphire'],
  ];
  return Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => ids.next(pattern[row % 2]![col % 2]!)),
  );
}

describe('board matching', () => {
  it('finds horizontal, vertical and L-shaped runs', () => {
    const board = makeBoard((grid) => {
      grid[2]![1] = 'S';
      grid[2]![2] = 'S';
      grid[2]![3] = 'S';
      grid[1]![2] = 'S';
      grid[3]![2] = 'S';
    });

    const runs = findMatches(board);
    expect(runs).toHaveLength(2);
    expect(runs.map((run) => run.orientation)).toEqual(['row', 'col']);
    expect(runs[0]!.cells).toEqual([
      { row: 2, col: 1 },
      { row: 2, col: 2 },
      { row: 2, col: 3 },
    ]);
    expect(runs[1]!.cells).toEqual([
      { row: 1, col: 2 },
      { row: 2, col: 2 },
      { row: 3, col: 2 },
    ]);
  });

  it('treats runs of five as a single run', () => {
    const board = makeBoard((grid) => {
      for (let col = 0; col < 5; col += 1) grid[5]![col] = 'S';
      grid[5]![5] = 'R';
    });
    const runs = findMatches(board);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.cells).toHaveLength(5);
  });

  it('ignores runs of two and empty cells', () => {
    const board = makeBoard((grid) => {
      grid[0]![0] = 'S';
      grid[0]![1] = 'S';
      grid[7]![6] = '.';
      grid[7]![7] = 'S';
    });
    expect(findMatches(board)).toHaveLength(0);
  });

  it('finds no legal swap on a 2×2 tiled board', () => {
    const board = deadBoard();
    expect(findMatches(board)).toHaveLength(0);
    expect(findAvailableMove(board)).toBeNull();
  });
});

describe('generateBoard', () => {
  it.each([1, 7, 42, 2026, 90_210])(
    'builds a full, match-free, playable board for seed %i',
    (seed) => {
      const board = generateBoard(mulberry32(seed));
      expect(board).toHaveLength(BOARD_SIZE);
      expect(board.every((row) => row.length === BOARD_SIZE)).toBe(true);
      const gems = board.flat();
      expect(gems.every((gem) => gem !== null)).toBe(true);
      expect(gems.every((gem) => GEM_KINDS.includes(gem!.kind))).toBe(true);
      expect(new Set(gems.map((gem) => gem!.id)).size).toBe(BOARD_SIZE * BOARD_SIZE);
      expect(findMatches(board)).toHaveLength(0);
      expect(findAvailableMove(board)).not.toBeNull();
    },
  );

  it('repairs a hostile constant RNG into a playable board', () => {
    const board = generateBoard(() => 0.5);
    expect(board.flat().every((gem) => gem !== null)).toBe(true);
    expect(findMatches(board)).toHaveLength(0);
    expect(findAvailableMove(board)).not.toBeNull();
  });
});

describe('shuffleBoard', () => {
  it('reshuffles the same gems into a match-free layout with a legal move', () => {
    const rng = mulberry32(11);
    const board = generateBoard(rng);
    const before = board.flat().map((gem) => gem!.id);
    const shuffled = shuffleBoard(board, rng);

    expect(findMatches(shuffled)).toHaveLength(0);
    expect(findAvailableMove(shuffled)).not.toBeNull();
    expect(
      shuffled
        .flat()
        .map((gem) => gem!.id)
        .sort((a, b) => a - b),
    ).toEqual(before.sort((a, b) => a - b));
  });

  it('always yields a playable board, even from a dead board', () => {
    const shuffled = shuffleBoard(deadBoard(), mulberry32(3));
    expect(findMatches(shuffled)).toHaveLength(0);
    expect(findAvailableMove(shuffled)).not.toBeNull();
  });
});

describe('resolveSwap', () => {
  it('rejects out-of-bounds, non-adjacent, empty, same-kind and non-matching swaps', () => {
    const board = makeBoard();
    const base = resolveSwap(board, { row: 0, col: 0 }, { row: 0, col: 1 }, mulberry32(1));
    expect(base.valid).toBe(false);
    expect(base.reason).toBe('no-match');
    expect(base.steps).toEqual([]);
    expect(base.board).toBe(board);

    expect(resolveSwap(board, { row: -1, col: 0 }, { row: 0, col: 0 }, mulberry32(1)).reason).toBe(
      'out-of-bounds',
    );
    expect(resolveSwap(board, { row: 0, col: 0 }, { row: 3, col: 3 }, mulberry32(1)).reason).toBe(
      'not-adjacent',
    );

    const sameKind = makeBoard((grid) => {
      grid[0]![1] = 'R';
    });
    expect(
      resolveSwap(sameKind, { row: 0, col: 0 }, { row: 0, col: 1 }, mulberry32(1)).reason,
    ).toBe('no-match');

    const withHole = makeBoard((grid) => {
      grid[0]![1] = '.';
    });
    expect(
      resolveSwap(withHole, { row: 0, col: 0 }, { row: 0, col: 1 }, mulberry32(1)).reason,
    ).toBe('empty-cell');
  });

  it('clears a 3-match, scores it and leaves a settled board', () => {
    const board = makeBoard((grid) => {
      grid[3]![2] = 'S';
      grid[3]![3] = 'S';
      grid[3]![4] = 'A';
      grid[4]![4] = 'S';
    });
    expect(findMatches(board)).toHaveLength(0);

    const result = resolveSwap(board, { row: 3, col: 4 }, { row: 4, col: 4 }, mulberry32(5));

    expect(result.valid).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.swappedBoard?.[3]?.[4]?.kind).toBe('sapphire');
    expect(result.swappedBoard?.[4]?.[4]?.kind).toBe('amber');
    expect(result.steps.length).toBeGreaterThanOrEqual(1);
    expect(result.steps[0]!.cleared.map((item) => item.pos)).toEqual([
      { row: 3, col: 2 },
      { row: 3, col: 3 },
      { row: 3, col: 4 },
    ]);
    expect(result.steps[0]!.created).toEqual([]);
    expect(result.steps[0]!.gained).toBe(3 * BASE_GEM_SCORE);
    expect(result.gained).toBeGreaterThanOrEqual(3 * BASE_GEM_SCORE);
    expect(result.bestChain).toBe(result.steps.length);
    expect(hasMatches(result.board)).toBe(false);
    expect(result.board.flat().every((gem) => gem !== null)).toBe(true);
  });

  it('creates a row special on a 4-match and a bomb on a 5-match', () => {
    const four = makeBoard((grid) => {
      grid[3]![0] = 'S';
      grid[3]![1] = 'S';
      grid[3]![2] = 'A';
      grid[3]![3] = 'S';
      grid[4]![2] = 'S';
    });
    expect(findMatches(four)).toHaveLength(0);
    const fourResult = resolveSwap(four, { row: 3, col: 2 }, { row: 4, col: 2 }, mulberry32(8));
    expect(fourResult.steps[0]!.cleared).toHaveLength(4);
    expect(fourResult.steps[0]!.gained).toBe(4 * BASE_GEM_SCORE + FOUR_MATCH_BONUS);
    const rowSpecial = fourResult.steps[0]!.created[0];
    expect(rowSpecial?.gem.special).toBe('line-row');
    expect(rowSpecial?.gem.kind).toBe('sapphire');
    expect(rowSpecial?.pos).toEqual({ row: 3, col: 1 });

    const five = makeBoard((grid) => {
      grid[3]![0] = 'S';
      grid[3]![1] = 'S';
      grid[3]![2] = 'A';
      grid[3]![3] = 'S';
      grid[3]![4] = 'S';
      grid[4]![2] = 'S';
    });
    expect(findMatches(five)).toHaveLength(0);
    const fiveResult = resolveSwap(five, { row: 3, col: 2 }, { row: 4, col: 2 }, mulberry32(9));
    expect(fiveResult.steps[0]!.cleared).toHaveLength(5);
    expect(fiveResult.steps[0]!.gained).toBe(5 * BASE_GEM_SCORE + FIVE_MATCH_BONUS);
    const bomb = fiveResult.steps[0]!.created[0];
    expect(bomb?.gem.special).toBe('bomb');
    expect(bomb?.pos).toEqual({ row: 3, col: 2 });
  });

  it('triggers a line special found inside a match and clears the whole row', () => {
    const board = makeBoard(
      (grid) => {
        grid[3]![2] = 'S';
        grid[3]![3] = 'S';
        grid[3]![4] = 'A';
        grid[4]![4] = 'S';
      },
      { '3:3': 'line-row' },
    );
    expect(findMatches(board)).toHaveLength(0);

    const result = resolveSwap(board, { row: 3, col: 4 }, { row: 4, col: 4 }, mulberry32(12));
    const step = result.steps[0]!;
    expect(step.triggered).toHaveLength(1);
    expect(step.triggered[0]!.special).toBe('line-row');
    expect(step.cleared).toHaveLength(BOARD_SIZE);
    expect(step.cleared.every((item) => item.pos.row === 3)).toBe(true);
    expect(step.gained).toBe(BOARD_SIZE * BASE_GEM_SCORE + SPECIAL_TRIGGER_BONUS);
  });

  it('falls, refills and chains a second match', () => {
    const board = makeBoard((grid) => {
      grid[5]![3] = 'S';
      grid[6]![3] = 'S';
      grid[7]![3] = 'A';
      grid[7]![2] = 'S';
      grid[1]![3] = 'A';
      grid[4]![2] = 'A';
      grid[4]![4] = 'A';
    });
    expect(findMatches(board)).toHaveLength(0);

    const result = resolveSwap(board, { row: 7, col: 2 }, { row: 7, col: 3 }, mulberry32(4));

    expect(result.valid).toBe(true);
    expect(result.steps.length).toBeGreaterThanOrEqual(2);
    expect(result.steps[0]!.cleared.map((item) => item.pos)).toEqual([
      { row: 5, col: 3 },
      { row: 6, col: 3 },
      { row: 7, col: 3 },
    ]);
    expect(result.steps[1]!.chain).toBe(2);
    expect(result.steps[1]!.cleared.map((item) => item.pos)).toEqual(
      expect.arrayContaining([
        { row: 4, col: 2 },
        { row: 4, col: 3 },
        { row: 4, col: 4 },
      ]),
    );
    expect(result.steps[1]!.gained).toBeGreaterThanOrEqual(3 * BASE_GEM_SCORE * 2);
    expect(findMatches(result.board)).toHaveLength(0);
  });

  it('does not mutate the source board', () => {
    const board = makeBoard((grid) => {
      grid[3]![2] = 'S';
      grid[3]![3] = 'S';
      grid[3]![4] = 'A';
      grid[4]![4] = 'S';
    });
    const before = board.map((row) => row.map((gem) => gem?.kind ?? null));
    resolveSwap(board, { row: 3, col: 4 }, { row: 4, col: 4 }, mulberry32(6));
    expect(board.map((row) => row.map((gem) => gem?.kind ?? null))).toEqual(before);
  });
});

describe('MatchThreeEngine', () => {
  it('starts idle with a playable board and begins a 30-move round', () => {
    const engine = new MatchThreeEngine({ rng: mulberry32(21) });
    expect(engine.status).toBe('idle');
    expect(findMatches(engine.board)).toHaveLength(0);

    engine.start();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.movesLeft).toBe(30);
    expect(engine.getHint()).not.toBeNull();
  });

  it('accepts a hinted swap, consumes one move and blocks illegal swaps', () => {
    const engine = new MatchThreeEngine({ rng: mulberry32(22) });
    engine.start();
    const hint = engine.getHint();
    expect(hint).not.toBeNull();

    const scoreBefore = engine.score;
    const result = engine.swap(hint!.a, hint!.b);
    expect(result.valid).toBe(true);
    expect(engine.movesLeft).toBe(29);
    expect(engine.score).toBeGreaterThan(scoreBefore);
    expect(engine.status).toBe('playing');
    expect(findMatches(engine.board)).toHaveLength(0);

    const movesBefore = engine.movesLeft;
    const rejected = engine.swap({ row: 0, col: 0 }, { row: 7, col: 7 });
    expect(rejected.valid).toBe(false);
    expect(rejected.reason).toBe('not-adjacent');
    expect(engine.movesLeft).toBe(movesBefore);
    expect(engine.score).toBe(result.score);
  });

  it('finishes when moves run out and rejects further swaps', () => {
    const engine = new MatchThreeEngine({ rng: mulberry32(23), moves: 2 });
    engine.start();

    const first = engine.getHint();
    expect(first).not.toBeNull();
    const firstResult = engine.swap(first!.a, first!.b);
    expect(firstResult.valid).toBe(true);
    expect(engine.movesLeft).toBe(1);
    expect(engine.status).toBe('playing');

    const second = engine.getHint();
    expect(second).not.toBeNull();
    engine.swap(second!.a, second!.b);
    expect(engine.movesLeft).toBe(0);
    expect(engine.status).toBe('finished');
    expect(engine.getHint()).toBeNull();

    const third = engine.swap(second!.a, second!.b);
    expect(third.valid).toBe(false);
    expect(third.reason).toBe('not-playing');

    engine.start();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.movesLeft).toBe(2);
  });

  it('keeps a playable board and never leaves matches after every move of a full round', () => {
    const engine = new MatchThreeEngine({ rng: mulberry32(2026) });
    engine.start();
    let played = 0;

    while (engine.status === 'playing' && played < 40) {
      const hint = engine.getHint();
      expect(hint).not.toBeNull();
      expect(isAdjacent(hint!.a, hint!.b)).toBe(true);

      const outcome = engine.swap(hint!.a, hint!.b);
      expect(outcome.valid).toBe(true);
      expect(outcome.board).toBe(engine.board);
      expect(findMatches(engine.board)).toHaveLength(0);
      if (engine.status === 'playing') {
        expect(findAvailableMove(engine.board)).not.toBeNull();
      }
      played += 1;
    }

    expect(played).toBe(30);
    expect(engine.status).toBe('finished');
    expect(engine.movesLeft).toBe(0);
    expect(engine.score).toBeGreaterThan(0);
  });

  it('honours custom move and target settings', () => {
    const engine = new MatchThreeEngine({ rng: mulberry32(24), moves: 5, targetScore: 900 });
    expect(engine.startingMoves).toBe(5);
    expect(engine.targetScore).toBe(900);
    engine.start();
    expect(engine.movesLeft).toBe(5);
  });
});

describe('persistence helpers', () => {
  it('sanitizes corrupt saved progress', () => {
    expect(sanitizeProgress(null)).toEqual(EMPTY_PROGRESS);
    expect(sanitizeProgress('oops')).toEqual(EMPTY_PROGRESS);
    expect(sanitizeProgress([])).toEqual(EMPTY_PROGRESS);
    expect(
      sanitizeProgress({
        bestScore: 1234.9,
        bestChain: -3,
        bestWinScore: '900',
        wins: Number.NaN,
        games: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ bestScore: 1234, bestChain: 0, bestWinScore: 0, wins: 0, games: 0 });
  });

  it('merges a finished round into the profile', () => {
    const progress = { bestScore: 1000, bestChain: 3, bestWinScore: 800, wins: 1, games: 2 };
    expect(mergeProgress(progress, { score: 1200, bestChain: 5, won: true })).toEqual({
      bestScore: 1200,
      bestChain: 5,
      bestWinScore: 1200,
      wins: 2,
      games: 3,
    });
    expect(mergeProgress(progress, { score: 900, bestChain: 2, won: false })).toEqual({
      bestScore: 1000,
      bestChain: 3,
      bestWinScore: 800,
      wins: 1,
      games: 3,
    });
  });

  it('maps score to 0–3 stars', () => {
    expect(starsForScore(0)).toBe(0);
    expect(starsForScore(TARGET_SCORE * 0.59)).toBe(0);
    expect(starsForScore(TARGET_SCORE * 0.6)).toBe(1);
    expect(starsForScore(TARGET_SCORE)).toBe(2);
    expect(starsForScore(TARGET_SCORE * 1.5)).toBe(3);
    expect(starsForScore(100, 100)).toBe(2);
    expect(starsForScore(150, 0)).toBe(0);
    expect(starsForScore(Number.NaN, TARGET_SCORE)).toBe(0);
  });
});
