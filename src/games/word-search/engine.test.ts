import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_PREFERENCES,
  DEFAULT_THEME,
  DIFFICULTIES,
  DIRECTIONS,
  MAX_WORD_LENGTH,
  MIN_WORD_LENGTH,
  THEME_OPTIONS,
  WORD_THEMES,
  WordSearchEngine,
  buildBoard,
  describeLine,
  evaluateBest,
  formatTime,
  generateBoard,
  getDifficulty,
  getThemeLabel,
  isDifficultyId,
  isThemeId,
  pickWords,
  sanitizeBestTimes,
  sanitizePreferences,
  themePool,
  type Board,
} from './engine';

function seeded(seed: number): () => number {
  return mulberry32(seed);
}

function straight(board: Board, cells: number[]): boolean {
  if (cells.length < 2) return true;
  const size = board.size;
  const rows = cells.map((cell) => Math.floor(cell / size));
  const cols = cells.map((cell) => cell % size);
  const dr = rows[1]! - rows[0]!;
  const dc = cols[1]! - cols[0]!;
  for (let index = 1; index < cells.length; index += 1) {
    if (rows[index]! - rows[index - 1]! !== dr) return false;
    if (cols[index]! - cols[index - 1]! !== dc) return false;
  }
  return true;
}

function lineText(board: Board, cells: number[]): string {
  return cells.map((cell) => board.letters[cell]!).join('');
}

describe('word themes', () => {
  it('defines several original themes with valid, unique words', () => {
    expect(WORD_THEMES.length).toBeGreaterThanOrEqual(4);
    const ids = new Set<string>();
    for (const theme of WORD_THEMES) {
      expect(ids.has(theme.id)).toBe(false);
      ids.add(theme.id);
      expect(theme.label.trim().length).toBeGreaterThan(0);
      expect(theme.words.length).toBeGreaterThanOrEqual(15);
      const seen = new Set<string>();
      for (const word of theme.words) {
        expect(word).toMatch(/^[a-z]+$/);
        expect(word.length).toBeGreaterThanOrEqual(MIN_WORD_LENGTH);
        expect(word.length).toBeLessThanOrEqual(MAX_WORD_LENGTH);
        expect(seen.has(word)).toBe(false);
        seen.add(word);
      }
    }
  });

  it('every theme can supply the hardest round', () => {
    const hard = getDifficulty('hard');
    for (const theme of WORD_THEMES) {
      const usable = theme.words.filter((word) => word.length <= hard.size);
      expect(usable.length).toBeGreaterThanOrEqual(hard.wordCount);
    }
    const mixed = themePool('mixed');
    expect(mixed.length).toBeGreaterThanOrEqual(100);
    expect(new Set(mixed).size).toBe(mixed.length);
    expect(mixed.length).toBeGreaterThanOrEqual(hard.wordCount);
  });

  it('exposes theme options and labels', () => {
    expect(THEME_OPTIONS[0]).toEqual({ id: 'mixed', label: '混合' });
    expect(THEME_OPTIONS.map((option) => option.id)).toEqual([
      'mixed',
      ...WORD_THEMES.map((theme) => theme.id),
    ]);
    expect(isThemeId('mixed')).toBe(true);
    expect(isThemeId('animals')).toBe(true);
    expect(isThemeId('space')).toBe(false);
    expect(isThemeId(42)).toBe(false);
    expect(getThemeLabel('animals')).toBe('动物');
    expect(getThemeLabel('mixed')).toBe('混合');
    expect(themePool('nope' as never)).toEqual([]);
  });

  it('defines three difficulties with increasing boards', () => {
    expect(DIFFICULTIES.map((entry) => entry.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((entry) => entry.size)).toEqual([8, 10, 12]);
    expect(DIFFICULTIES.map((entry) => entry.wordCount)).toEqual([6, 8, 10]);
    expect(isDifficultyId(DEFAULT_DIFFICULTY)).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(getDifficulty('easy').size).toBe(8);
    expect(() => getDifficulty('insane' as never)).toThrow();
  });
});

describe('pickWords', () => {
  it('picks deterministic, unique words from the theme pool', () => {
    const first = pickWords('animals', 10, 12, seeded(7));
    const second = pickWords('animals', 10, 12, seeded(7));
    expect(first).toEqual(second);
    expect(first).toHaveLength(10);
    expect(new Set(first).size).toBe(10);
    const pool = new Set(themePool('animals'));
    for (const word of first) {
      expect(pool.has(word)).toBe(true);
      expect(word.length).toBeLessThanOrEqual(12);
    }
    const other = pickWords('animals', 10, 12, seeded(8));
    expect(other).not.toEqual(first);
  });

  it('filters words longer than the board', () => {
    const words = pickWords('fruits', 20, 8, seeded(3));
    expect(words).toHaveLength(20);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(8);
    expect(words.some((word) => word.length === 9)).toBe(false);
  });

  it('rejects impossible requests', () => {
    expect(() => pickWords('animals', 0, 8, seeded(1))).toThrow();
    expect(() => pickWords('animals', 1000, 8, seeded(1))).toThrow();
    expect(() => pickWords('unknown' as never, 1, 8, seeded(1))).toThrow();
  });
});

describe('buildBoard / generateBoard', () => {
  it('places every word straight in one of eight directions', () => {
    for (const difficulty of DIFFICULTIES) {
      for (const theme of WORD_THEMES) {
        for (const seed of [1, 2, 3]) {
          const board = generateBoard({
            difficulty: difficulty.id,
            theme: theme.id,
            rng: seeded(seed),
          });
          expect(board.size).toBe(difficulty.size);
          expect(board.letters).toHaveLength(difficulty.size * difficulty.size);
          expect(board.words).toHaveLength(difficulty.wordCount);
          expect(board.placements).toHaveLength(difficulty.wordCount);
          expect(new Set(board.words).size).toBe(difficulty.wordCount);
          for (const letter of board.letters) expect(letter).toMatch(/^[a-z]$/);
          for (const placement of board.placements) {
            expect(board.words).toContain(placement.word);
            expect(placement.cells).toHaveLength(placement.word.length);
            expect(new Set(placement.cells).size).toBe(placement.cells.length);
            expect(straight(board, placement.cells)).toBe(true);
            expect(lineText(board, placement.cells)).toBe(placement.word);
            expect(DIRECTIONS).toContainEqual(placement.direction);
            for (const cell of placement.cells) {
              expect(cell).toBeGreaterThanOrEqual(0);
              expect(cell).toBeLessThan(board.size * board.size);
            }
            const first = placement.cells[0]!;
            const second = placement.cells[1]!;
            expect(Math.floor(second / board.size) - Math.floor(first / board.size)).toBe(
              placement.direction.dr,
            );
            expect((second % board.size) - (first % board.size)).toBe(placement.direction.dc);
          }
        }
      }
    }
  });

  it('can produce all eight placements across many boards', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed += 1) {
      const board = generateBoard({ difficulty: 'hard', theme: 'mixed', rng: seeded(seed) });
      for (const placement of board.placements) {
        seen.add(`${placement.direction.dr},${placement.direction.dc}`);
      }
    }
    expect(seen.size).toBe(8);
  });

  it('is deterministic for a seeded random source', () => {
    const first = buildBoard(10, ['tiger', 'apple', 'robot', 'river'], seeded(11));
    const second = buildBoard(10, ['tiger', 'apple', 'robot', 'river'], seeded(11));
    expect(first.letters).toEqual(second.letters);
    expect(first.placements).toEqual(second.placements);
  });

  it('keeps every crossing letter consistent with both words', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const board = buildBoard(8, ['cat', 'car', 'map', 'tiger'], seeded(seed));
      const owners = new Map<number, string[]>();
      for (const placement of board.placements) {
        for (const cell of placement.cells) {
          const letters = owners.get(cell) ?? [];
          letters.push(board.letters[cell]!);
          owners.set(cell, letters);
        }
      }
      for (const letters of owners.values()) {
        expect(new Set(letters).size).toBe(1);
      }
    }
  });

  it('validates words and board size', () => {
    expect(() => buildBoard(8, [])).toThrow();
    expect(() => buildBoard(8, ['ab'])).toThrow();
    expect(() => buildBoard(8, ['UPPER'])).toThrow();
    expect(() => buildBoard(8, ['has space'])).toThrow();
    expect(() => buildBoard(8, ['abcdefghij'])).toThrow();
    expect(() => buildBoard(4, ['tiger'])).toThrow();
    expect(() => buildBoard(2, ['cat'])).toThrow();
    expect(() => buildBoard(8, ['cat', 'cat'])).toThrow();
    expect(() => buildBoard(2.5, ['cat'])).toThrow();
  });

  it('throws when words cannot be placed', () => {
    // 3×3 网格上一行只容得下一个 3 字母词；四个词无法全部放下。
    expect(() => buildBoard(3, ['cat', 'dog', 'pig', 'rat'], seeded(1), 4)).toThrow();
  });

  it('includes a throwaway random letter source in the board', () => {
    const board = buildBoard(8, ['cat'], () => 0);
    expect(board.letters.every((letter) => letter >= 'a' && letter <= 'z')).toBe(true);
    expect(board.letters).toHaveLength(64);
  });
});

describe('describeLine', () => {
  const board: Board = {
    size: 4,
    letters: 'abcdefghijklmnop'.split(''),
    words: [],
    placements: [],
  };

  it('reads horizontal lines in both directions', () => {
    expect(describeLine(board, 0, 2)).toEqual({ cells: [0, 1, 2], text: 'abc', dr: 0, dc: 1 });
    expect(describeLine(board, 5, 4)).toEqual({ cells: [5, 4], text: 'fe', dr: 0, dc: -1 });
  });

  it('reads vertical lines in both directions', () => {
    expect(describeLine(board, 0, 12)?.text).toBe('aeim');
    expect(describeLine(board, 13, 1)?.cells).toEqual([13, 9, 5, 1]);
  });

  it('reads both diagonal directions', () => {
    expect(describeLine(board, 0, 15)).toEqual({
      cells: [0, 5, 10, 15],
      text: 'afkp',
      dr: 1,
      dc: 1,
    });
    expect(describeLine(board, 3, 12)).toEqual({
      cells: [3, 6, 9, 12],
      text: 'dgjm',
      dr: 1,
      dc: -1,
    });
    expect(describeLine(board, 12, 3)?.text).toBe('mjgd');
  });

  it('rejects non-straight, out-of-bounds and non-integer selections', () => {
    expect(describeLine(board, 0, 6)).toBeNull();
    expect(describeLine(board, 1, 7)).toBeNull();
    expect(describeLine(board, 0, 16)).toBeNull();
    expect(describeLine(board, -1, 2)).toBeNull();
    expect(describeLine(board, 1.5, 3)).toBeNull();
    expect(describeLine(board, Number.NaN, 3)).toBeNull();
  });

  it('accepts a single cell (useful while dragging)', () => {
    expect(describeLine(board, 5, 5)).toEqual({ cells: [5], text: 'f', dr: 0, dc: 0 });
  });
});

describe('WordSearchEngine', () => {
  const board = generateBoard({ difficulty: 'normal', theme: 'animals', rng: seeded(21) });
  const cellOf = (word: string): number[] =>
    board.placements.find((placement) => placement.word === word)!.cells;

  function findAllLineNotAWord(): number[] {
    const size = board.size;
    for (let start = 0; start < size * size; start += 1) {
      for (let end = 0; end < size * size; end += 1) {
        const line = describeLine(board, start, end);
        if (!line || line.cells.length < 3) continue;
        if (!board.words.includes(line.text)) return line.cells;
      }
    }
    throw new Error('No non-word line found');
  }

  it('counts a found word once, even when selected again', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    const word = board.words[0]!;
    const cells = cellOf(word);
    const first = engine.select(cells[0]!, cells[cells.length - 1]!, 1_000);
    expect(first.outcome).toBe('found');
    expect(first.word).toBe(word);
    expect(engine.foundCount).toBe(1);
    expect(engine.foundCells.size).toBe(cells.length);
    expect(engine.isFound(word)).toBe(true);

    const again = engine.select(cells[0]!, cells[cells.length - 1]!, 2_000);
    expect(again.outcome).toBe('duplicate');
    expect(engine.foundCount).toBe(1);
  });

  it('accepts reversed selections', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    const word = board.words[1]!;
    const cells = cellOf(word);
    const reversed = [...cells].reverse();
    const result = engine.select(reversed[0]!, reversed[reversed.length - 1]!, 500);
    expect(result.outcome).toBe('found');
    expect(result.word).toBe(word);
  });

  it('rejects short, non-straight and unknown selections without scoring', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    const short = engine.select(0, 1, 100);
    expect(short.outcome).toBe('invalid');
    const diagonalish = engine.select(0, board.size + 2, 100);
    expect(diagonalish.outcome).toBe('invalid');
    const line = findAllLineNotAWord();
    const miss = engine.select(line[0]!, line[line.length - 1]!, 200);
    expect(miss.outcome).toBe('miss');
    expect(engine.foundCount).toBe(0);
  });

  it('starts the clock on the first selection and freezes while paused', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    expect(engine.elapsed(9_999)).toBe(0);
    const word = board.words[0]!;
    const cells = cellOf(word);
    engine.select(cells[0]!, cells[cells.length - 1]!, 1_000);
    expect(engine.elapsed(4_000)).toBe(3_000);
    expect(engine.pause(4_000)).toBe(true);
    expect(engine.isPaused).toBe(true);
    expect(engine.elapsed(9_000)).toBe(3_000);
    const ignored = engine.select(0, 2, 9_500);
    expect(ignored.outcome).toBe('ignored');
    expect(engine.resume(10_000)).toBe(true);
    expect(engine.elapsed(12_000)).toBe(5_000);
    expect(engine.pause(12_000)).toBe(true);
    expect(engine.pause(12_100)).toBe(false);
    expect(engine.resume(12_200)).toBe(true);
    expect(engine.resume(12_300)).toBe(false);
  });

  it('wins when every word is found and freezes the clock', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    let now = 1_000;
    for (const word of board.words) {
      const cells = cellOf(word);
      now += 1_000;
      const result = engine.select(cells[0]!, cells[cells.length - 1]!, now);
      expect(result.outcome).toBe('found');
    }
    expect(engine.status).toBe('won');
    expect(engine.foundCount).toBe(board.words.length);
    expect(engine.endedAt).toBe(now);
    const frozen = engine.elapsed(now + 60_000);
    expect(frozen).toBe(now - 2_000);
    expect(engine.select(0, 2, now + 1_000).outcome).toBe('ignored');
    expect(engine.pause(now + 2_000)).toBe(false);
    expect(engine.hint()).toBeNull();
  });

  it('hints the next unfound word and runs out', () => {
    const engine = new WordSearchEngine({
      board,
      difficulty: 'normal',
      theme: 'animals',
      hintLimit: 2,
    });
    expect(engine.hintsLeft).toBe(2);
    const first = engine.hint();
    expect(first).not.toBeNull();
    expect(first!.word).toBe(board.words[0]);
    expect(first!.cell).toBe(cellOf(board.words[0]!)[0]);
    expect(first!.cells).toEqual(cellOf(board.words[0]!));
    expect(DIRECTIONS).toContainEqual(first!.direction);
    expect(first!.directionLabel).toBe(first!.direction.label);
    expect(engine.elapsed(5_000)).toBe(0);

    const word = board.words[0]!;
    const cells = cellOf(word);
    engine.select(cells[0]!, cells[cells.length - 1]!, 1_000);
    const second = engine.hint();
    expect(second!.word).toBe(board.words[1]);
    expect(engine.hintsLeft).toBe(0);
    expect(engine.hint()).toBeNull();
  });

  it('blocks hints while paused', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    engine.pause(1_000);
    expect(engine.hint()).toBeNull();
    expect(engine.hintsUsed).toBe(0);
  });

  it('returns no hint when every word is found', () => {
    const engine = new WordSearchEngine({ board, difficulty: 'normal', theme: 'animals' });
    for (const word of board.words) {
      const cells = cellOf(word);
      engine.select(cells[0]!, cells[cells.length - 1]!, 1_000);
    }
    expect(engine.remainingWords).toEqual([]);
    expect(engine.hint()).toBeNull();
  });
});

describe('best times and preferences', () => {
  it('sanitizes stored best times', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('nope')).toEqual({});
    expect(sanitizeBestTimes([])).toEqual({});
    expect(sanitizeBestTimes({ easy: 12_345.9, normal: -1, hard: 'fast', unknown: 3 })).toEqual({
      easy: 12_345,
    });
    expect(sanitizeBestTimes({ easy: Number.POSITIVE_INFINITY })).toEqual({});
    expect(sanitizeBestTimes({ normal: 0 })).toEqual({ normal: 0 });
  });

  it('evaluates new and existing best times', () => {
    const empty = evaluateBest({}, 'easy', 30_000);
    expect(empty.newBest).toBe(true);
    expect(empty.bestMs).toBe(30_000);
    expect(empty.previousMs).toBeNull();
    expect(empty.best).toEqual({ easy: 30_000 });

    const slower = evaluateBest({ easy: 20_000 }, 'easy', 30_000);
    expect(slower.newBest).toBe(false);
    expect(slower.bestMs).toBe(20_000);
    expect(slower.best).toEqual({ easy: 20_000 });

    const faster = evaluateBest({ easy: 20_000, normal: 50_000 }, 'easy', 10_000);
    expect(faster.newBest).toBe(true);
    expect(faster.previousMs).toBe(20_000);
    expect(faster.best).toEqual({ easy: 10_000, normal: 50_000 });

    const broken = evaluateBest({}, 'hard', Number.NaN);
    expect(broken.bestMs).toBe(0);
    const negative = evaluateBest({}, 'hard', -500);
    expect(negative.bestMs).toBe(0);
  });

  it('formats durations as minutes:seconds', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(65_000)).toBe('01:05');
    expect(formatTime(3_600_000)).toBe('60:00');
    expect(formatTime(-1)).toBe('00:00');
  });

  it('sanitizes difficulty and theme preferences', () => {
    expect(sanitizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences('x')).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences({})).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences({ difficulty: 'hard', theme: 'tech' })).toEqual({
      difficulty: 'hard',
      theme: 'tech',
    });
    expect(sanitizePreferences({ difficulty: 'insane', theme: 'space' })).toEqual(
      DEFAULT_PREFERENCES,
    );
    expect(sanitizePreferences({ difficulty: 'easy' })).toEqual({
      difficulty: 'easy',
      theme: DEFAULT_THEME,
    });
  });
});
