import type { DifficultyId, Puzzle } from './engine';

/**
 * 内置题库：每档 8 道固定题目（4×4 / 5×5 / 6×6），加载即时且完全确定。
 * 每道题都由 engine 的求解器在单元测试中校验：恰有唯一解，且与存储的 solution 一致。
 * 题目由 generatePuzzle(difficulty, seed) 离线挑选后固化，注释中的 seed 仅供追溯。
 */

export const PUZZLES: Readonly<Record<DifficultyId, readonly Puzzle[]>> = {
  easy: [
    {
      id: 'easy-1',
      difficulty: 'easy',
      // seed 3
      size: 4,
      clues: { top: [1, 2, 0, 0], bottom: [2, 1, 0, 0], left: [0, 2, 0, 0], right: [3, 2, 0, 0] },
      solution: [4, 3, 1, 2, 2, 1, 4, 3, 1, 2, 3, 4, 3, 4, 2, 1],
    },
    {
      id: 'easy-2',
      difficulty: 'easy',
      // seed 4
      size: 4,
      clues: { top: [3, 0, 1, 0], bottom: [0, 1, 2, 0], left: [2, 2, 0, 0], right: [0, 1, 0, 0] },
      solution: [2, 1, 4, 3, 3, 2, 1, 4, 4, 3, 2, 1, 1, 4, 3, 2],
    },
    {
      id: 'easy-3',
      difficulty: 'easy',
      // seed 5
      size: 4,
      clues: { top: [0, 3, 0, 1], bottom: [2, 0, 2, 0], left: [0, 0, 3, 2], right: [0, 4, 0, 0] },
      solution: [2, 1, 3, 4, 4, 3, 2, 1, 1, 2, 4, 3, 3, 4, 1, 2],
    },
    {
      id: 'easy-4',
      difficulty: 'easy',
      // seed 8
      size: 4,
      clues: { top: [2, 0, 0, 3], bottom: [1, 0, 3, 0], left: [0, 3, 0, 0], right: [2, 2, 0, 0] },
      solution: [3, 4, 1, 2, 1, 2, 4, 3, 2, 1, 3, 4, 4, 3, 2, 1],
    },
    {
      id: 'easy-5',
      difficulty: 'easy',
      // seed 9
      size: 4,
      clues: { top: [3, 0, 0, 1], bottom: [1, 3, 0, 0], left: [0, 0, 3, 0], right: [0, 2, 2, 0] },
      solution: [1, 2, 3, 4, 3, 4, 1, 2, 2, 3, 4, 1, 4, 1, 2, 3],
    },
    {
      id: 'easy-6',
      difficulty: 'easy',
      // seed 14
      size: 4,
      clues: { top: [0, 2, 3, 0], bottom: [0, 0, 1, 2], left: [3, 2, 0, 0], right: [0, 0, 0, 2] },
      solution: [1, 3, 2, 4, 3, 4, 1, 2, 4, 2, 3, 1, 2, 1, 4, 3],
    },
    {
      id: 'easy-7',
      difficulty: 'easy',
      // seed 16
      size: 4,
      clues: { top: [0, 1, 0, 0], bottom: [0, 4, 0, 3], left: [0, 3, 1, 0], right: [3, 0, 2, 0] },
      solution: [2, 4, 3, 1, 1, 3, 2, 4, 4, 2, 1, 3, 3, 1, 4, 2],
    },
    {
      id: 'easy-8',
      difficulty: 'easy',
      // seed 22
      size: 4,
      clues: { top: [2, 3, 0, 0], bottom: [0, 2, 2, 0], left: [2, 0, 0, 0], right: [0, 3, 2, 0] },
      solution: [3, 2, 4, 1, 4, 3, 1, 2, 1, 4, 2, 3, 2, 1, 3, 4],
    },
  ],
  standard: [
    {
      id: 'standard-1',
      difficulty: 'standard',
      // seed 2
      size: 5,
      clues: {
        top: [0, 0, 4, 0, 3],
        bottom: [4, 3, 0, 2, 0],
        left: [0, 2, 0, 3, 0],
        right: [0, 0, 4, 2, 0],
      },
      solution: [5, 3, 1, 4, 2, 3, 1, 2, 5, 4, 4, 5, 3, 2, 1, 2, 4, 5, 1, 3, 1, 2, 4, 3, 5],
    },
    {
      id: 'standard-2',
      difficulty: 'standard',
      // seed 6
      size: 5,
      clues: {
        top: [2, 0, 0, 2, 0],
        bottom: [0, 2, 3, 0, 0],
        left: [2, 3, 4, 0, 0],
        right: [0, 0, 2, 1, 0],
      },
      solution: [4, 5, 1, 3, 2, 2, 3, 5, 1, 4, 1, 2, 4, 5, 3, 3, 1, 2, 4, 5, 5, 4, 3, 2, 1],
    },
    {
      id: 'standard-3',
      difficulty: 'standard',
      // seed 8
      size: 5,
      clues: {
        top: [5, 2, 0, 0, 0],
        bottom: [0, 2, 0, 2, 2],
        left: [0, 4, 0, 0, 1],
        right: [0, 0, 2, 1, 0],
      },
      solution: [1, 4, 5, 3, 2, 2, 3, 4, 5, 1, 3, 5, 2, 1, 4, 4, 1, 3, 2, 5, 5, 2, 1, 4, 3],
    },
    {
      id: 'standard-4',
      difficulty: 'standard',
      // seed 11
      size: 5,
      clues: {
        top: [0, 0, 3, 3, 0],
        bottom: [0, 3, 1, 2, 0],
        left: [3, 0, 4, 0, 0],
        right: [0, 2, 2, 0, 0],
      },
      solution: [2, 4, 3, 1, 5, 4, 5, 1, 2, 3, 1, 3, 4, 5, 2, 5, 1, 2, 3, 4, 3, 2, 5, 4, 1],
    },
    {
      id: 'standard-5',
      difficulty: 'standard',
      // seed 21
      size: 5,
      clues: {
        top: [2, 0, 0, 0, 5],
        bottom: [0, 3, 2, 2, 0],
        left: [0, 0, 3, 1, 0],
        right: [0, 2, 0, 2, 0],
      },
      solution: [4, 5, 3, 2, 1, 3, 1, 4, 5, 2, 2, 4, 5, 1, 3, 5, 2, 1, 3, 4, 1, 3, 2, 4, 5],
    },
    {
      id: 'standard-6',
      difficulty: 'standard',
      // seed 26
      size: 5,
      clues: {
        top: [0, 0, 3, 3, 1],
        bottom: [0, 0, 3, 1, 0],
        left: [0, 0, 2, 0, 4],
        right: [0, 2, 3, 0, 0],
      },
      solution: [2, 4, 1, 3, 5, 4, 5, 2, 1, 3, 3, 1, 5, 4, 2, 5, 3, 4, 2, 1, 1, 2, 3, 5, 4],
    },
    {
      id: 'standard-7',
      difficulty: 'standard',
      // seed 27
      size: 5,
      clues: {
        top: [0, 3, 0, 3, 3],
        bottom: [4, 0, 3, 0, 0],
        left: [0, 0, 0, 4, 3],
        right: [0, 3, 0, 1, 0],
      },
      solution: [4, 1, 5, 3, 2, 5, 2, 3, 4, 1, 3, 5, 1, 2, 4, 2, 3, 4, 1, 5, 1, 4, 2, 5, 3],
    },
    {
      id: 'standard-8',
      difficulty: 'standard',
      // seed 31
      size: 5,
      clues: {
        top: [0, 0, 0, 1, 4],
        bottom: [0, 1, 0, 4, 0],
        left: [4, 1, 0, 3, 0],
        right: [2, 0, 0, 0, 3],
      },
      solution: [2, 3, 4, 5, 1, 5, 2, 1, 4, 3, 3, 1, 5, 2, 4, 1, 4, 2, 3, 5, 4, 5, 3, 1, 2],
    },
  ],
  hard: [
    {
      id: 'hard-1',
      difficulty: 'hard',
      // seed 1
      size: 6,
      clues: {
        top: [0, 0, 2, 0, 3, 0],
        bottom: [0, 5, 2, 3, 0, 0],
        left: [0, 3, 3, 3, 0, 0],
        right: [4, 0, 4, 0, 1, 3],
      },
      solution: [
        5, 6, 3, 4, 2, 1, 2, 5, 1, 6, 4, 3, 1, 4, 6, 5, 3, 2, 3, 1, 4, 2, 6, 5, 4, 3, 2, 1, 5, 6, 6,
        2, 5, 3, 1, 4,
      ],
    },
    {
      id: 'hard-2',
      difficulty: 'hard',
      // seed 3
      size: 6,
      clues: {
        top: [0, 3, 0, 4, 0, 4],
        bottom: [0, 3, 5, 0, 0, 0],
        left: [0, 0, 2, 2, 0, 4],
        right: [0, 3, 4, 3, 0, 0],
      },
      solution: [
        4, 1, 6, 2, 5, 3, 6, 5, 1, 3, 2, 4, 3, 6, 5, 4, 1, 2, 5, 2, 4, 6, 3, 1, 2, 4, 3, 1, 6, 5, 1,
        3, 2, 5, 4, 6,
      ],
    },
    {
      id: 'hard-3',
      difficulty: 'hard',
      // seed 6
      size: 6,
      clues: {
        top: [0, 3, 4, 3, 0, 0],
        bottom: [2, 2, 0, 3, 0, 0],
        left: [4, 0, 3, 0, 0, 0],
        right: [0, 4, 3, 0, 1, 3],
      },
      solution: [
        1, 3, 2, 4, 6, 5, 6, 2, 1, 5, 4, 3, 4, 5, 3, 6, 2, 1, 3, 6, 5, 2, 1, 4, 2, 1, 4, 3, 5, 6, 5,
        4, 6, 1, 3, 2,
      ],
    },
    {
      id: 'hard-4',
      difficulty: 'hard',
      // seed 7
      size: 6,
      clues: {
        top: [2, 0, 2, 0, 4, 0],
        bottom: [3, 3, 3, 0, 0, 0],
        left: [0, 2, 4, 0, 0, 2],
        right: [4, 3, 0, 0, 3, 0],
      },
      solution: [
        3, 6, 5, 4, 1, 2, 2, 1, 6, 5, 3, 4, 1, 4, 3, 2, 5, 6, 6, 5, 4, 3, 2, 1, 5, 2, 1, 6, 4, 3, 4,
        3, 2, 1, 6, 5,
      ],
    },
    {
      id: 'hard-5',
      difficulty: 'hard',
      // seed 8
      size: 6,
      clues: {
        top: [0, 2, 0, 3, 0, 0],
        bottom: [0, 3, 0, 4, 0, 0],
        left: [0, 0, 2, 0, 3, 4],
        right: [6, 0, 3, 3, 1, 0],
      },
      solution: [
        6, 5, 4, 3, 2, 1, 1, 6, 2, 4, 3, 5, 5, 2, 1, 6, 4, 3, 3, 4, 6, 5, 1, 2, 4, 1, 3, 2, 5, 6, 2,
        3, 5, 1, 6, 4,
      ],
    },
    {
      id: 'hard-6',
      difficulty: 'hard',
      // seed 10
      size: 6,
      clues: {
        top: [0, 0, 0, 3, 3, 0],
        bottom: [0, 0, 4, 1, 0, 0],
        left: [0, 4, 0, 1, 3, 4],
        right: [2, 0, 5, 2, 0, 0],
      },
      solution: [
        5, 4, 6, 2, 1, 3, 2, 3, 1, 5, 4, 6, 4, 6, 5, 3, 2, 1, 6, 1, 2, 4, 3, 5, 3, 5, 4, 1, 6, 2, 1,
        2, 3, 6, 5, 4,
      ],
    },
    {
      id: 'hard-7',
      difficulty: 'hard',
      // seed 11
      size: 6,
      clues: {
        top: [0, 2, 4, 0, 0, 0],
        bottom: [2, 0, 0, 2, 0, 3],
        left: [0, 3, 0, 0, 2, 0],
        right: [1, 0, 2, 0, 3, 4],
      },
      solution: [
        2, 5, 1, 4, 3, 6, 3, 1, 2, 5, 6, 4, 1, 4, 5, 6, 2, 3, 6, 2, 3, 1, 4, 5, 4, 3, 6, 2, 5, 1, 5,
        6, 4, 3, 1, 2,
      ],
    },
    {
      id: 'hard-8',
      difficulty: 'hard',
      // seed 12
      size: 6,
      clues: {
        top: [3, 2, 0, 0, 2, 0],
        bottom: [0, 0, 3, 3, 4, 0],
        left: [0, 0, 0, 4, 4, 0],
        right: [2, 4, 0, 0, 0, 3],
      },
      solution: [
        3, 2, 6, 1, 4, 5, 5, 6, 1, 4, 3, 2, 4, 1, 2, 5, 6, 3, 2, 3, 4, 6, 5, 1, 1, 4, 5, 3, 2, 6, 6,
        5, 3, 2, 1, 4,
      ],
    },
  ],
};

export const PUZZLE_COUNTS: Readonly<Record<DifficultyId, number>> = {
  easy: PUZZLES.easy.length,
  standard: PUZZLES.standard.length,
  hard: PUZZLES.hard.length,
};

export function getPuzzlePool(difficulty: DifficultyId): readonly Puzzle[] {
  return PUZZLES[difficulty];
}

export function getPuzzleAt(difficulty: DifficultyId, index: number): Puzzle {
  const pool = PUZZLES[difficulty];
  const safe = Number.isInteger(index) && index >= 0 && index < pool.length ? index : 0;
  return pool[safe]!;
}

/** Finds a stored puzzle by id; returns its pool index too, or null when unknown. */
export function findPuzzle(
  difficulty: DifficultyId,
  id: string,
): { puzzle: Puzzle; index: number } | null {
  const pool = PUZZLES[difficulty];
  const index = pool.findIndex((puzzle) => puzzle.id === id);
  if (index < 0) return null;
  return { puzzle: pool[index]!, index };
}
