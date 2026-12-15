import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  LinkEngine,
  SYMBOL_IDS,
  createPaddedGrid,
  evaluateTimeBest,
  findPathOnGrid,
  formatCountdown,
  formatElapsed,
  generatePaddedGrid,
  getDifficulty,
  isDifficultyId,
  sanitizeBestTimes,
  type DifficultyId,
  type PaddedGrid,
  type PathPoint,
  type Pos,
} from './engine';
import { SYMBOLS, getSymbol, getSymbolLabel } from './symbols';

function seeded(seed = 42): () => number {
  return mulberry32(seed);
}

function samePoint(a: PathPoint, b: PathPoint): boolean {
  return a.row === b.row && a.col === b.col;
}

/** Verifies a padded-grid path: endpoints, straight segments, empty interior, ≤2 bends. */
function assertValidPath(
  grid: PaddedGrid,
  from: PathPoint,
  to: PathPoint,
  path: PathPoint[] | null,
): number {
  expect(path).not.toBeNull();
  const points = path!;
  expect(points.length).toBeGreaterThanOrEqual(2);
  expect(samePoint(points[0]!, from)).toBe(true);
  expect(samePoint(points[points.length - 1]!, to)).toBe(true);
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    expect(a.row === b.row || a.col === b.col).toBe(true);
    const stepRow = Math.sign(b.row - a.row);
    const stepCol = Math.sign(b.col - a.col);
    let row = a.row + stepRow;
    let col = a.col + stepCol;
    while (!(row === b.row && col === b.col)) {
      expect(grid[row]?.[col] ?? null).toBeNull();
      row += stepRow;
      col += stepCol;
    }
    if (!(b.row === to.row && b.col === to.col)) {
      expect(grid[b.row]?.[b.col] ?? null).toBeNull();
    }
  }
  const bends = points.length - 2;
  expect(bends).toBeLessThanOrEqual(2);
  return bends;
}

function emptyBoard(rows: number, cols: number): (string | null)[][] {
  return Array.from({ length: rows }, () => Array<string | null>(cols).fill(null));
}

function assertEngineMovePath(engine: LinkEngine, move: { a: Pos; b: Pos; path: PathPoint[] }) {
  expect(move.path[0]).toEqual({ row: move.a.row + 1, col: move.a.col + 1 });
  const last = move.path[move.path.length - 1]!;
  expect(last).toEqual({ row: move.b.row + 1, col: move.b.col + 1 });
  const grid = createPaddedGrid(
    engine.rows,
    engine.cols,
    Array.from({ length: engine.rows }, (_, row) =>
      Array.from({ length: engine.cols }, (_, col) => engine.symbolAt(row, col)),
    ),
  );
  // Endpoints hold tiles, so check emptiness only for interior path cells.
  for (let index = 0; index < move.path.length - 1; index += 1) {
    const a = move.path[index]!;
    const b = move.path[index + 1]!;
    const stepRow = Math.sign(b.row - a.row);
    const stepCol = Math.sign(b.col - a.col);
    let row = a.row + stepRow;
    let col = a.col + stepCol;
    while (!(row === b.row && col === b.col)) {
      expect(grid[row]?.[col] ?? null).toBeNull();
      row += stepRow;
      col += stepCol;
    }
  }
  expect(move.path.length - 2).toBeLessThanOrEqual(2);
}

/**
 * Full 6×8 board where each of 24 symbols has exactly one copy on the border and
 * one copy in the interior. Every interior tile is walled in by its neighbours and
 * border symbols are all distinct, so no pair can connect.
 */
function buildLockedBoard(): (string | null)[][] {
  const board = emptyBoard(6, 8);
  const border: Array<[number, number]> = [];
  for (let col = 0; col < 8; col += 1) border.push([0, col]);
  for (let row = 1; row <= 4; row += 1) border.push([row, 7]);
  for (let col = 7; col >= 0; col -= 1) border.push([5, col]);
  for (let row = 4; row >= 1; row -= 1) border.push([row, 0]);
  const symbols = Array.from({ length: 24 }, (_, index) => `s${index}`);
  border.forEach(([row, col], index) => {
    board[row]![col] = symbols[index]!;
  });
  const borderSymbolAt = new Map<string, string>();
  border.forEach(([row, col], index) => borderSymbolAt.set(`${row},${col}`, symbols[index]!));
  const remaining = [...symbols];
  for (let row = 1; row <= 4; row += 1) {
    for (let col = 1; col <= 6; col += 1) {
      const excluded = new Set<string>();
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const neighbor = borderSymbolAt.get(`${row + dr},${col + dc}`);
        if (neighbor) excluded.add(neighbor);
      }
      const pickIndex = remaining.findIndex((symbol) => !excluded.has(symbol));
      expect(pickIndex).toBeGreaterThanOrEqual(0);
      board[row]![col] = remaining.splice(pickIndex, 1)[0]!;
    }
  }
  return board;
}

/** Full 6×8 board with exactly one connectable pair ('x' at top-left) and the rest locked. */
function buildOneMoveBoard(): (string | null)[][] {
  const board = emptyBoard(6, 8);
  board[0]![0] = 'x';
  board[0]![1] = 'x';
  const border: Array<[number, number]> = [];
  for (let col = 2; col < 8; col += 1) border.push([0, col]);
  for (let row = 1; row <= 4; row += 1) border.push([row, 7]);
  for (let col = 7; col >= 0; col -= 1) border.push([5, col]);
  for (let row = 4; row >= 1; row -= 1) border.push([row, 0]);
  const borderSymbols = border.map((_, index) => `b${index}`);
  border.forEach(([row, col], index) => {
    board[row]![col] = borderSymbols[index]!;
  });
  const borderSymbolAt = new Map<string, string>();
  const borderCoordAt = new Map<string, [number, number]>();
  border.forEach(([row, col], index) => {
    borderSymbolAt.set(`${row},${col}`, borderSymbols[index]!);
    borderCoordAt.set(borderSymbols[index]!, [row, col]);
  });
  const yPositions = new Set(['2,2', '3,5']);
  board[2]![2] = 'y';
  board[3]![5] = 'y';
  const remaining = [...borderSymbols];
  for (let row = 1; row <= 4; row += 1) {
    for (let col = 1; col <= 6; col += 1) {
      if (yPositions.has(`${row},${col}`)) continue;
      const excluded = new Set<string>();
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const neighbor = borderSymbolAt.get(`${row + dr},${col + dc}`);
        if (neighbor) excluded.add(neighbor);
      }
      // Interior (1,1) is exposed once the 'x' pair at (0,0)/(0,1) is removed, and can then
      // reach any top-edge tile through the outer ring — keep its partner off the top row.
      const exposed = row === 1 && col === 1;
      const pickIndex = remaining.findIndex((symbol) => {
        if (excluded.has(symbol)) return false;
        if (exposed && borderCoordAt.get(symbol)![0] === 0) return false;
        return true;
      });
      expect(pickIndex).toBeGreaterThanOrEqual(0);
      board[row]![col] = remaining.splice(pickIndex, 1)[0]!;
    }
  }
  return board;
}

function countSymbols(board: PaddedGrid): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of board) {
    for (const cell of row) {
      if (cell === null || cell === '__occupied__') continue;
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
    }
  }
  return counts;
}

describe('link-match configuration', () => {
  it('defines three difficulties with even tile counts and valid kinds', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => [item.rows, item.cols])).toEqual([
      [6, 8],
      [8, 10],
      [10, 12],
    ]);
    for (const item of DIFFICULTIES) {
      expect((item.rows * item.cols) % 2).toBe(0);
      expect(item.pairs).toBe((item.rows * item.cols) / 2);
      expect(item.kinds).toBeLessThanOrEqual(SYMBOL_IDS.length);
      expect(item.kinds).toBeLessThanOrEqual(item.pairs);
      expect(item.timeLimitSec).toBeGreaterThan(0);
      expect(item.hintCount).toBeGreaterThan(0);
    }
    expect(DEFAULT_DIFFICULTY).toBe('normal');
  });

  it('validates difficulty ids and falls back safely', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(getDifficulty('hard').rows).toBe(10);
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
  });

  it('provides 24 distinct original symbols with accessible labels and colours', () => {
    expect(SYMBOLS).toHaveLength(24);
    expect(SYMBOL_IDS).toHaveLength(24);
    expect(new Set(SYMBOL_IDS).size).toBe(24);
    expect(new Set(SYMBOLS.map((symbol) => symbol.label)).size).toBe(24);
    for (const symbol of SYMBOLS) {
      expect(symbol.id).toMatch(/^[a-z]+$/);
      expect(symbol.label.length).toBeGreaterThan(0);
      expect(symbol.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(symbol.tint).toMatch(/^#[0-9a-f]{6}$/);
      expect(symbol.tint).not.toBe(symbol.color);
      expect(getSymbol(symbol.id)).toBe(symbol);
      expect(getSymbolLabel(symbol.id)).toBe(symbol.label);
    }
    expect(getSymbol('missing')).toBeUndefined();
    expect(getSymbolLabel('missing')).toBe('missing');
  });
});

describe('findPathOnGrid', () => {
  it('connects tiles in a straight line (0 bends)', () => {
    const grid = createPaddedGrid(5, 7);
    grid[2]![2] = 'a';
    grid[2]![5] = 'a';
    const from = { row: 2, col: 2 };
    const to = { row: 2, col: 5 };
    const path = findPathOnGrid(grid, from, to);
    expect(assertValidPath(grid, from, to, path)).toBe(0);
    expect(path).toHaveLength(2);
    expect(findPathOnGrid(grid, to, from)).toEqual([
      { row: 2, col: 5 },
      { row: 2, col: 2 },
    ]);

    const verticalGrid = createPaddedGrid(5, 7);
    verticalGrid[1]![4] = 'a';
    verticalGrid[5]![4] = 'a';
    const verticalPath = findPathOnGrid(verticalGrid, { row: 1, col: 4 }, { row: 5, col: 4 });
    expect(
      assertValidPath(verticalGrid, { row: 1, col: 4 }, { row: 5, col: 4 }, verticalPath),
    ).toBe(0);
    expect(verticalPath).toEqual([
      { row: 1, col: 4 },
      { row: 5, col: 4 },
    ]);
  });

  it('finds a 1-turn path around a blocker', () => {
    const grid = createPaddedGrid(6, 7);
    grid[2]![2] = 'a';
    grid[2]![4] = 'x';
    grid[4]![5] = 'a';
    const from = { row: 2, col: 2 };
    const to = { row: 4, col: 5 };
    const path = findPathOnGrid(grid, from, to);
    const bends = assertValidPath(grid, from, to, path);
    expect(bends).toBe(1);
    expect(path).toHaveLength(3);
  });

  it('finds a 2-turn path when both 1-turn corners are blocked', () => {
    const grid = createPaddedGrid(7, 8);
    grid[2]![2] = 'a';
    grid[4]![5] = 'a';
    grid[2]![5] = 'x';
    grid[4]![2] = 'y';
    const from = { row: 2, col: 2 };
    const to = { row: 4, col: 5 };
    const path = findPathOnGrid(grid, from, to);
    const bends = assertValidPath(grid, from, to, path);
    expect(bends).toBe(2);
    expect(path).toHaveLength(4);
  });

  it('connects tiles through the outer ring when the interior is blocked', () => {
    const playable = emptyBoard(4, 6);
    playable[0]![0] = 'a';
    playable[0]![4] = 'a';
    for (let col = 1; col <= 3; col += 1) playable[0]![col] = `top${col}`;
    for (let col = 0; col <= 5; col += 1) playable[1]![col] = `wall${col}`;
    const grid = createPaddedGrid(4, 6, playable);
    const from = { row: 1, col: 1 };
    const to = { row: 1, col: 5 };
    const path = findPathOnGrid(grid, from, to);
    const bends = assertValidPath(grid, from, to, path);
    expect(bends).toBe(2);
    expect(path).toEqual([
      { row: 1, col: 1 },
      { row: 0, col: 1 },
      { row: 0, col: 5 },
      { row: 1, col: 5 },
    ]);
    // Ring cells are within the padded grid.
    expect(grid[0]![1]).toBeNull();
    expect(grid[0]![5]).toBeNull();
  });

  it('returns null when a route needs more than two turns', () => {
    const playable = emptyBoard(5, 5);
    playable[1]![1] = 'a';
    playable[3]![1] = 'a';
    playable[2]![1] = 'x';
    for (const row of [1, 2, 3]) {
      playable[row]![0] = `l${row}`;
      playable[row]![2] = `r${row}`;
    }
    const grid = createPaddedGrid(5, 5, playable);
    const from = { row: 2, col: 2 };
    const to = { row: 4, col: 2 };
    expect(findPathOnGrid(grid, from, to)).toBeNull();

    // Open the left wall: the same pair now connects with two turns.
    const openPlayable = playable.map((row) => [...row]);
    openPlayable[1]![0] = null;
    openPlayable[2]![0] = null;
    openPlayable[3]![0] = null;
    const openGrid = createPaddedGrid(5, 5, openPlayable);
    const path = findPathOnGrid(openGrid, from, to);
    expect(assertValidPath(openGrid, from, to, path)).toBe(2);
    expect(path).toEqual([
      { row: 2, col: 2 },
      { row: 2, col: 1 },
      { row: 4, col: 1 },
      { row: 4, col: 2 },
    ]);
  });

  it('rejects the same cell, out-of-bounds cells, and blocked straight lines', () => {
    const grid = createPaddedGrid(3, 3);
    expect(findPathOnGrid(grid, { row: 1, col: 1 }, { row: 1, col: 1 })).toBeNull();
    expect(findPathOnGrid(grid, { row: -1, col: 1 }, { row: 1, col: 2 })).toBeNull();
    expect(findPathOnGrid(grid, { row: 1, col: 1 }, { row: 99, col: 2 })).toBeNull();
    grid[1]![1] = 'a';
    grid[1]![2] = 'b';
    grid[1]![3] = 'a';
    grid[0]![1] = 'w';
    grid[0]![2] = 'w';
    grid[0]![3] = 'w';
    grid[2]![1] = 'w';
    grid[2]![2] = 'w';
    grid[2]![3] = 'w';
    expect(findPathOnGrid(grid, { row: 1, col: 1 }, { row: 1, col: 3 })).toBeNull();
  });
});

describe('generatePaddedGrid', () => {
  it('generates solvable boards whose stored solution replays cleanly', () => {
    for (const def of DIFFICULTIES) {
      for (const seed of [1, 2]) {
        const kinds = SYMBOL_IDS.slice(0, def.kinds);
        const generated = generatePaddedGrid(def.rows, def.cols, kinds, seeded(seed));
        expect(generated.grid).toHaveLength(def.rows + 2);
        expect(generated.grid[0]).toHaveLength(def.cols + 2);
        expect(generated.solution).toHaveLength(def.pairs);

        const counts = countSymbols(generated.grid);
        expect(counts.size).toBe(def.kinds);
        let total = 0;
        for (const kind of kinds) {
          const count = counts.get(kind) ?? 0;
          expect(count).toBeGreaterThanOrEqual(2);
          expect(count % 2).toBe(0);
          total += count;
        }
        expect(total).toBe(def.rows * def.cols);

        const work = generated.grid.map((row) => [...row]);
        for (const [a, b] of generated.solution) {
          expect(work[a.row]![a.col]).not.toBeNull();
          expect(work[a.row]![a.col]).toBe(work[b.row]![b.col]);
          const path = findPathOnGrid(work, a, b);
          expect(assertValidPath(work, a, b, path)).toBeLessThanOrEqual(2);
          work[a.row]![a.col] = null;
          work[b.row]![b.col] = null;
        }
        for (let row = 1; row <= def.rows; row += 1) {
          for (let col = 1; col <= def.cols; col += 1) {
            expect(work[row]![col]).toBeNull();
          }
        }
      }
    }
  });

  it('uses the full symbol set on the hardest board and every kind on every board', () => {
    const hard = generatePaddedGrid(10, 12, SYMBOL_IDS, seeded(5));
    const counts = countSymbols(hard.grid);
    expect(counts.size).toBe(24);
    for (const id of SYMBOL_IDS) expect(counts.get(id)).toBeGreaterThanOrEqual(4);

    const easy = generatePaddedGrid(6, 8, SYMBOL_IDS.slice(0, 12), seeded(5));
    const easyCounts = countSymbols(easy.grid);
    expect(easyCounts.size).toBe(12);
    for (const count of easyCounts.values()) expect(count).toBe(4);
  });

  it('is deterministic for a fixed seed and rejects invalid boards', () => {
    const a = generatePaddedGrid(6, 8, SYMBOL_IDS.slice(0, 12), seeded(9));
    const b = generatePaddedGrid(6, 8, SYMBOL_IDS.slice(0, 12), seeded(9));
    expect(a.grid).toEqual(b.grid);
    expect(() => generatePaddedGrid(3, 3, ['a'], seeded(1))).toThrow();
    expect(() => generatePaddedGrid(2, 2, [], seeded(1))).toThrow();
    expect(() => generatePaddedGrid(2, 2, ['a', 'a'], seeded(1))).toThrow();
    expect(() => generatePaddedGrid(2, 2, ['a', 'b', 'c'], seeded(1))).toThrow();
  });
});

describe('LinkEngine selection and removal', () => {
  it('selects, deselects, and matches a straight pair', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![3] = 'a';
    board[1]![0] = 'b';
    board[1]![1] = 'c';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 1000 });
    expect(engine.totalTiles).toBe(4);
    expect(engine.remainingCount).toBe(4);

    const first = engine.select({ row: 0, col: 0 }, 1000);
    expect(first).toEqual({ kind: 'first', pos: { row: 0, col: 0 }, symbol: 'a' });
    expect(engine.selected).toEqual({ row: 0, col: 0 });

    const deselect = engine.select({ row: 0, col: 0 }, 1200);
    expect(deselect).toEqual({ kind: 'deselect', pos: { row: 0, col: 0 } });
    expect(engine.selected).toBeNull();

    expect(engine.select({ row: 0, col: 0 }, 1300).kind).toBe('first');
    const match = engine.select({ row: 0, col: 3 }, 5000);
    expect(match.kind).toBe('match');
    if (match.kind !== 'match') throw new Error('expected match');
    expect(match.a).toEqual({ row: 0, col: 0 });
    expect(match.b).toEqual({ row: 0, col: 3 });
    expect(match.symbol).toBe('a');
    expect(match.won).toBe(false);
    expect(match.remaining).toBe(2);
    expect(match.elapsedMs).toBe(4000);
    expect(match.path).toEqual([
      { row: 1, col: 1 },
      { row: 1, col: 4 },
    ]);
    expect(engine.symbolAt(0, 0)).toBeNull();
    expect(engine.symbolAt(0, 3)).toBeNull();
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.remainingCount).toBe(2);
  });

  it('reports mismatch and clears the selection', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![3] = 'a';
    board[1]![0] = 'b';
    board[1]![1] = 'c';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(engine.select({ row: 1, col: 0 }, 100).kind).toBe('first');
    const result = engine.select({ row: 1, col: 1 }, 200);
    expect(result).toEqual({
      kind: 'invalid',
      reason: 'mismatch',
      first: { row: 1, col: 0 },
      second: { row: 1, col: 1 },
    });
    expect(engine.selected).toBeNull();
    expect(engine.symbolAt(1, 0)).toBe('b');
    expect(engine.symbolAt(1, 1)).toBe('c');
    // Selection was cleared, so the next click starts a new pair.
    expect(engine.select({ row: 0, col: 0 }, 300).kind).toBe('first');
  });

  it('reports blocked when matching tiles exceed two turns', () => {
    const board = emptyBoard(6, 8);
    board[2]![3] = 'a';
    board[4]![5] = 'a';
    board[1]![3] = 'b';
    board[3]![3] = 'c';
    board[2]![2] = 'd';
    board[2]![4] = 'e';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(engine.findPath({ row: 2, col: 3 }, { row: 4, col: 5 })).toBeNull();
    expect(engine.select({ row: 2, col: 3 }, 100).kind).toBe('first');
    const result = engine.select({ row: 4, col: 5 }, 200);
    expect(result).toEqual({
      kind: 'invalid',
      reason: 'blocked',
      first: { row: 2, col: 3 },
      second: { row: 4, col: 5 },
    });
    expect(engine.selected).toBeNull();
    expect(engine.remainingCount).toBe(6);
  });

  it('ignores empty, out-of-bounds, paused and finished selections', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![1] = 'a';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(engine.select({ row: 5, col: 7 }, 10)).toEqual({ kind: 'noop', reason: 'empty' });
    expect(engine.select({ row: -1, col: 0 }, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.select({ row: 0, col: 8 }, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.pause(20)).toBe(true);
    expect(engine.select({ row: 0, col: 0 }, 30)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.selected).toBeNull();
    expect(engine.resume(40)).toBe(true);
    expect(engine.select({ row: 0, col: 0 }, 50).kind).toBe('first');
    const win = engine.select({ row: 0, col: 1 }, 60);
    expect(win.kind).toBe('match');
    if (win.kind !== 'match') throw new Error('expected match');
    expect(win.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.remainingCount).toBe(0);
    expect(engine.select({ row: 0, col: 1 }, 70)).toEqual({ kind: 'noop', reason: 'ended' });
  });

  it('supports remove() with validation and win state', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![1] = 'a';
    board[2]![2] = 'b';
    board[2]![3] = 'b';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(engine.remove({ row: 0, col: 0 }, { row: 2, col: 2 })).toBeNull();
    expect(engine.remove({ row: 0, col: 0 }, { row: 0, col: 0 })).toBeNull();
    expect(engine.remove({ row: 5, col: 0 }, { row: 5, col: 1 })).toBeNull();
    const first = engine.remove({ row: 0, col: 0 }, { row: 0, col: 1 });
    expect(first).not.toBeNull();
    expect(first!.won).toBe(false);
    expect(first!.remaining).toBe(2);
    expect(first!.autoShuffled).toBe(false);
    expect(engine.remove({ row: 0, col: 0 }, { row: 0, col: 1 })).toBeNull();
    const second = engine.remove({ row: 2, col: 2 }, { row: 2, col: 3 });
    expect(second!.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.remove({ row: 2, col: 2 }, { row: 2, col: 3 })).toBeNull();
  });
});

describe('LinkEngine countdown, pause and timeout', () => {
  it('elapses, pauses, resumes, and times out', () => {
    const engine = new LinkEngine({ difficulty: 'easy', rng: seeded(3), now: 0 });
    expect(engine.timeLimitMs).toBe(180000);
    expect(engine.remainingMs(0)).toBe(180000);
    expect(engine.tick(179999)).toBe(false);
    expect(engine.remainingMs(179999)).toBe(1);
    expect(engine.tick(180000)).toBe(true);
    expect(engine.status).toBe('lost');
    expect(engine.remainingMs(500000)).toBe(0);
    expect(engine.status).toBe('lost');

    const tile = engine.tiles()[0]!;
    expect(engine.select({ row: tile.row, col: tile.col }, 180001)).toEqual({
      kind: 'noop',
      reason: 'ended',
    });
    expect(engine.tick(180002)).toBe(false);
  });

  it('freezes the countdown and selection while paused', () => {
    const engine = new LinkEngine({ difficulty: 'easy', rng: seeded(4), now: 0 });
    expect(engine.pause(10000)).toBe(true);
    expect(engine.pause(11000)).toBe(false);
    expect(engine.elapsed(900000)).toBe(10000);
    expect(engine.remainingMs(900000)).toBe(170000);
    expect(engine.tick(900000)).toBe(false);
    const tile = engine.tiles()[0]!;
    expect(engine.select({ row: tile.row, col: tile.col }, 900000)).toEqual({
      kind: 'noop',
      reason: 'paused',
    });
    expect(engine.resume(60000)).toBe(true);
    expect(engine.resume(60001)).toBe(false);
    expect(engine.remainingMs(60000)).toBe(170000);
    expect(engine.tick(229999)).toBe(false);
    expect(engine.tick(230000)).toBe(true);
    expect(engine.status).toBe('lost');
    expect(engine.remainingMs(300000)).toBe(0);
  });

  it('starts on first selection when constructed without now', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![1] = 'a';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board });
    expect(engine.elapsed(999999)).toBe(0);
    expect(engine.select({ row: 0, col: 0 }, 2000).kind).toBe('first');
    expect(engine.elapsed(5000)).toBe(3000);
    expect(engine.remainingMs(5000)).toBe(177000);
  });

  it('rejects selection and wins with paused time excluded from elapsed time', () => {
    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![1] = 'a';
    const engine = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 1000 });
    engine.pause(2000);
    engine.resume(5000);
    expect(engine.elapsed(6000)).toBe(2000);
    const win = engine.select({ row: 0, col: 0 }, 7000);
    expect(win.kind).toBe('first');
    const done = engine.select({ row: 0, col: 1 }, 8000);
    expect(done.kind).toBe('match');
    if (done.kind !== 'match') throw new Error('expected match');
    expect(done.won).toBe(true);
    expect(done.elapsedMs).toBe(4000);
    expect(engine.elapsed(999999)).toBe(4000);
  });
});

describe('LinkEngine hints, shuffle and auto-shuffle', () => {
  it('hints a valid pair, decrements the counter, and stops at zero', () => {
    const engine = new LinkEngine({ difficulty: 'easy', rng: seeded(11), now: 0 });
    const initialHints = engine.hintsRemaining;
    expect(initialHints).toBe(getDifficulty('easy').hintCount);
    for (let i = 0; i < initialHints; i += 1) {
      const move = engine.hint(100 + i);
      expect(move).not.toBeNull();
      expect(engine.symbolAt(move!.a.row, move!.a.col)).toBe(move!.symbol);
      expect(engine.symbolAt(move!.b.row, move!.b.col)).toBe(move!.symbol);
      assertEngineMovePath(engine, move!);
      expect(engine.hintsRemaining).toBe(initialHints - i - 1);
    }
    expect(engine.hint(999)).toBeNull();
    expect(engine.hintsRemaining).toBe(0);
  });

  it('does not spend hints while paused, timed out, or without a move', () => {
    const board = emptyBoard(6, 8);
    board[2]![3] = 'a';
    board[4]![5] = 'a';
    board[1]![3] = 'b';
    board[3]![3] = 'c';
    board[2]![2] = 'd';
    board[2]![4] = 'e';
    const blocked = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(blocked.hasMove()).toBe(false);
    expect(blocked.hint(100)).toBeNull();
    expect(blocked.hintsRemaining).toBe(getDifficulty('easy').hintCount);

    const engine = new LinkEngine({ difficulty: 'easy', rng: seeded(12), now: 0 });
    engine.pause(10);
    expect(engine.hint(20)).toBeNull();
    expect(engine.hintsRemaining).toBe(getDifficulty('easy').hintCount);
    engine.resume(30);
    expect(engine.hint(40)).not.toBeNull();
    engine.tick(engine.timeLimitMs + 1000);
    expect(engine.status).toBe('lost');
    const hintsLeft = engine.hintsRemaining;
    expect(engine.hint(engine.timeLimitMs + 2000)).toBeNull();
    expect(engine.hintsRemaining).toBe(hintsLeft);
  });

  it('finds a valid move on generated boards', () => {
    for (const def of DIFFICULTIES) {
      const engine = new LinkEngine({ difficulty: def.id, rng: seeded(21), now: 0 });
      expect(engine.totalTiles).toBe(def.rows * def.cols);
      expect(engine.totalPairs).toBe(def.pairs);
      expect(engine.remainingCount).toBe(def.rows * def.cols);
      expect(engine.hasMove()).toBe(true);
      const move = engine.findAnyMove();
      expect(move).not.toBeNull();
      expect(move!.path.length).toBeGreaterThanOrEqual(2);
      assertEngineMovePath(engine, move!);
    }
  });

  it('shuffles a locked board into a solvable, multiset-preserving layout', () => {
    const board = buildLockedBoard();
    const engine = new LinkEngine({
      difficulty: 'easy',
      initialBoard: board,
      now: 0,
      rng: seeded(31),
    });
    expect(engine.remainingCount).toBe(48);
    expect(engine.hasMove()).toBe(false);
    const before = engine.tiles().map((tile) => tile.symbol);
    const countsBefore = new Map<string, number>();
    for (const sym of before) countsBefore.set(sym, (countsBefore.get(sym) ?? 0) + 1);

    expect(engine.shuffle(100)).toBe(true);
    expect(engine.shuffleCount).toBe(1);
    expect(engine.shuffleSeq).toBe(1);
    expect(engine.hasMove()).toBe(true);
    expect(engine.remainingCount).toBe(48);
    expect(engine.selected).toBeNull();
    const countsAfter = new Map<string, number>();
    for (const tile of engine.tiles()) {
      countsAfter.set(tile.symbol, (countsAfter.get(tile.symbol) ?? 0) + 1);
    }
    expect(countsAfter).toEqual(countsBefore);
    expect(engine.tiles().map((tile) => tile.symbol)).not.toEqual(before);

    // The shuffled board can be played to completion (auto-shuffling on dead ends).
    let guard = 0;
    while (engine.status === 'playing' && guard < 100) {
      guard += 1;
      const move = engine.findAnyMove();
      expect(move).not.toBeNull();
      const outcome = engine.remove(move!.a, move!.b);
      expect(outcome).not.toBeNull();
    }
    expect(engine.status).toBe('won');
    expect(engine.remainingCount).toBe(0);
  });

  it('rejects shuffle while paused, ended, or with fewer than two tiles', () => {
    const engine = new LinkEngine({ difficulty: 'easy', rng: seeded(32), now: 0 });
    engine.pause(10);
    expect(engine.shuffle(20)).toBe(false);
    expect(engine.shuffleSeq).toBe(0);
    engine.resume(30);
    expect(engine.shuffle(40)).toBe(true);
    expect(engine.shuffleSeq).toBe(1);
    const timedOut = new LinkEngine({ difficulty: 'easy', rng: seeded(33), now: 0 });
    expect(timedOut.shuffle(timedOut.timeLimitMs)).toBe(false);
    expect(timedOut.status).toBe('lost');

    const board = emptyBoard(6, 8);
    board[0]![0] = 'a';
    board[0]![1] = 'a';
    const twoTiles = new LinkEngine({ difficulty: 'easy', initialBoard: board, now: 0 });
    expect(twoTiles.shuffle(100)).toBe(true);
    twoTiles.remove({ row: 0, col: 0 }, { row: 0, col: 1 });
    expect(twoTiles.shuffle(200)).toBe(false);
  });

  it('auto-shuffles after a removal leaves no moves and reports it', () => {
    const board = buildOneMoveBoard();
    const engine = new LinkEngine({
      difficulty: 'easy',
      initialBoard: board,
      rng: seeded(41),
      now: 0,
    });
    expect(engine.hasMove()).toBe(true);
    const move = engine.findAnyMove();
    expect(move).not.toBeNull();
    expect(move!.symbol).toBe('x');
    expect(move!.a).toEqual({ row: 0, col: 0 });
    expect(move!.b).toEqual({ row: 0, col: 1 });

    expect(engine.select({ row: 0, col: 0 }, 100).kind).toBe('first');
    const result = engine.select({ row: 0, col: 1 }, 200);
    expect(result.kind).toBe('match');
    if (result.kind !== 'match') throw new Error('expected match');
    expect(result.won).toBe(false);
    expect(result.autoShuffled).toBe(true);
    expect(result.remaining).toBe(46);
    expect(engine.shuffleCount).toBe(1);
    expect(engine.shuffleSeq).toBe(1);
    expect(engine.hasMove()).toBe(true);
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');

    const counts = new Map<string, number>();
    for (const tile of engine.tiles()) counts.set(tile.symbol, (counts.get(tile.symbol) ?? 0) + 1);
    for (const count of counts.values()) expect(count % 2).toBe(0);
    expect(counts.has('x')).toBe(false);
    expect(counts.get('y')).toBe(2);
  });
});

describe('best times and formatting', () => {
  it('sanitizes stored best times per difficulty', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('nope')).toEqual({});
    expect(sanitizeBestTimes(42)).toEqual({});
    expect(
      sanitizeBestTimes({
        easy: 65432.9,
        normal: -5,
        hard: 'fast',
        other: 10,
      }),
    ).toEqual({ easy: 65432 });
    expect(sanitizeBestTimes({ normal: Number.POSITIVE_INFINITY, hard: 0 })).toEqual({ hard: 0 });
  });

  it('evaluates a new best only when a run is strictly faster', () => {
    expect(evaluateTimeBest(undefined, 50000)).toEqual({ bestTimeMs: 50000, isNewBest: true });
    expect(evaluateTimeBest(null, 50000.7)).toEqual({ bestTimeMs: 50000, isNewBest: true });
    expect(evaluateTimeBest(50000, 49999)).toEqual({ bestTimeMs: 49999, isNewBest: true });
    expect(evaluateTimeBest(50000, 50000)).toEqual({ bestTimeMs: 50000, isNewBest: false });
    expect(evaluateTimeBest(50000, 60000)).toEqual({ bestTimeMs: 50000, isNewBest: false });
    expect(evaluateTimeBest(50000, Number.NaN)).toEqual({ bestTimeMs: 50000, isNewBest: false });
  });

  it('formats countdowns upward and elapsed times downward', () => {
    expect(formatCountdown(180000)).toBe('3:00');
    expect(formatCountdown(179999)).toBe('3:00');
    expect(formatCountdown(179000)).toBe('2:59');
    expect(formatCountdown(61000)).toBe('1:01');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-100)).toBe('0:00');
    expect(formatCountdown(Number.NaN)).toBe('0:00');
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(999)).toBe('0:00');
    expect(formatElapsed(1000)).toBe('0:01');
    expect(formatElapsed(61000)).toBe('1:01');
    expect(formatElapsed(-10)).toBe('0:00');
  });
});
