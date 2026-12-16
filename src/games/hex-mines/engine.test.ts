import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  AXIAL_NEIGHBORS,
  DIFFICULTIES,
  axialCells,
  buildHexCells,
  cellCount,
  chordCell,
  computeAdjacency,
  createBoard,
  elapsedMs,
  formatDuration,
  getNeighbors,
  hexBoardLayout,
  isDifficultyId,
  pauseClock,
  recordBestTime,
  resumeClock,
  revealCell,
  sanitizeBestTimes,
  sanitizeDifficulty,
  toggleFlag,
  type BestTimes,
  type HexCell,
  type HexMinesState,
} from './engine';

const SQRT3 = Math.sqrt(3);

function findIndex(cells: readonly HexCell[], q: number, r: number): number {
  const index = cells.findIndex((cell) => cell.q === q && cell.r === r);
  if (index < 0) throw new Error(`missing cell ${q},${r}`);
  return index;
}

function centerIndex(cells: readonly HexCell[]): number {
  return findIndex(cells, 0, 0);
}

/** 用自定义地雷位置搭一个已开始的对局，便于测试和弦等局部规则。 */
function customState(radius: number, mineIndices: readonly number[]): HexMinesState {
  const base = buildHexCells(radius).map((cell, index) => ({
    ...cell,
    mine: mineIndices.includes(index),
  }));
  const cells = computeAdjacency(base);
  return {
    difficulty: 'small',
    radius,
    mines: mineIndices.length,
    cells,
    minesPlaced: true,
    status: 'playing',
    revealedCount: 0,
    flags: 0,
    startedAt: 0,
    endedAt: null,
    pausedAt: null,
    pausedTotalMs: 0,
  };
}

describe('Hex Mines engine', () => {
  it('defines three honeycomb difficulties with correct cell counts', () => {
    expect(DIFFICULTIES.map((difficulty) => difficulty.id)).toEqual(['small', 'medium', 'large']);
    expect(DIFFICULTIES.map((difficulty) => difficulty.radius)).toEqual([2, 3, 4]);
    expect(DIFFICULTIES.map((difficulty) => difficulty.mines)).toEqual([3, 7, 13]);
    for (const difficulty of DIFFICULTIES) {
      expect(cellCount(difficulty.radius)).toBe(
        3 * difficulty.radius * (difficulty.radius + 1) + 1,
      );
      const board = createBoard(difficulty.id);
      expect(board.cells).toHaveLength(cellCount(difficulty.radius));
      expect(board).toMatchObject({
        difficulty: difficulty.id,
        radius: difficulty.radius,
        mines: difficulty.mines,
        status: 'ready',
        minesPlaced: false,
        revealedCount: 0,
        flags: 0,
        startedAt: null,
        endedAt: null,
        pausedAt: null,
        pausedTotalMs: 0,
      });
      expect(board.cells.every((cell) => cell.state === 'hidden' && !cell.mine)).toBe(true);
    }
    expect(isDifficultyId('medium')).toBe(true);
    expect(isDifficultyId('huge')).toBe(false);
    expect(sanitizeDifficulty('large')).toBe('large');
    expect(sanitizeDifficulty('nope')).toBe('small');
    expect(sanitizeDifficulty(42)).toBe('small');
  });

  it('builds a hexagonal board with unique axial coordinates', () => {
    for (const radius of [2, 3, 4]) {
      const cells = axialCells(radius);
      expect(cells).toHaveLength(cellCount(radius));
      const keys = new Set(cells.map((cell) => `${cell.q},${cell.r}`));
      expect(keys.size).toBe(cells.length);
      for (const cell of cells) {
        expect(Math.abs(cell.q)).toBeLessThanOrEqual(radius);
        expect(Math.abs(cell.r)).toBeLessThanOrEqual(radius);
        expect(Math.abs(cell.q + cell.r)).toBeLessThanOrEqual(radius);
      }
    }
    expect(buildHexCells(2).map((cell) => cell.index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    ]);
  });

  it('connects each cell to its six axial directions and handles the edges', () => {
    const cells = buildHexCells(2);
    const center = centerIndex(cells);
    expect(getNeighbors(cells, center)).toHaveLength(6);
    expect(getNeighbors(cells, -1)).toEqual([]);
    expect(getNeighbors(cells, cells.length)).toEqual([]);

    for (const cell of cells) {
      const neighbors = getNeighbors(cells, cell.index);
      expect(neighbors).not.toContain(cell.index);
      expect(neighbors.length).toBeGreaterThanOrEqual(3);
      expect(neighbors.length).toBeLessThanOrEqual(6);
      for (const neighbor of neighbors) {
        const other = cells[neighbor]!;
        const dq = other.q - cell.q;
        const dr = other.r - cell.r;
        const distance = (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
        expect(distance).toBe(1);
        expect(AXIAL_NEIGHBORS.some(([dq0, dr0]) => dq0 === dq && dr0 === dr)).toBe(true);
        expect(getNeighbors(cells, neighbor)).toContain(cell.index);
      }
    }
    expect(getNeighbors(cells, findIndex(cells, 2, 0))).toHaveLength(3);
  });

  it('lays out flat-top hexagons inside the reported board bounds', () => {
    for (const radius of [1, 2, 3, 4]) {
      const layout = hexBoardLayout(radius);
      expect(layout.cells).toHaveLength(cellCount(radius));
      expect(layout.width).toBeCloseTo(3 * radius + 2, 6);
      expect(layout.height).toBeCloseTo(SQRT3 * (2 * radius + 1), 6);
      const positions = new Set<string>();
      for (const cell of layout.cells) {
        expect(cell.left).toBeGreaterThanOrEqual(0);
        expect(cell.top).toBeGreaterThanOrEqual(0);
        expect(cell.left).toBeLessThanOrEqual(layout.width - 2);
        expect(cell.top).toBeLessThanOrEqual(layout.height - SQRT3);
        positions.add(`${cell.left.toFixed(4)},${cell.top.toFixed(4)}`);
      }
      expect(positions.size).toBe(layout.cells.length);
    }
  });

  it('places mines only after the first reveal and keeps the first cell and its neighbors safe', () => {
    for (const difficulty of DIFFICULTIES) {
      const rng = mulberry32(difficulty.radius * 101 + 7);
      for (const pick of [0, Math.floor(cellCount(difficulty.radius) / 2)]) {
        const board = createBoard(difficulty.id);
        const next = revealCell(board, pick, 1000, rng);
        expect(board.status).toBe('ready');
        expect(board.cells.every((cell) => cell.state === 'hidden')).toBe(true);
        expect(next.status).toBe('playing');
        expect(next.minesPlaced).toBe(true);
        expect(next.startedAt).toBe(1000);
        expect(next.cells.filter((cell) => cell.mine)).toHaveLength(difficulty.mines);

        const clicked = next.cells[pick]!;
        expect(clicked.mine).toBe(false);
        expect(clicked.state).toBe('revealed');
        expect(clicked.adjacent).toBe(0);
        for (const neighbor of getNeighbors(next.cells, pick)) {
          expect(next.cells[neighbor]!.mine).toBe(false);
        }
        expect(next.revealedCount).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('floods open connected zero regions and keeps numbers consistent with mines', () => {
    const rng = mulberry32(31);
    const board = createBoard('medium');
    const next = revealCell(board, centerIndex(board.cells), 500, rng);
    expect(next.revealedCount).toBeGreaterThan(7);
    for (const cell of next.cells) {
      if (cell.state !== 'revealed' || cell.mine) continue;
      const expected = getNeighbors(next.cells, cell.index).filter(
        (neighbor) => next.cells[neighbor]!.mine,
      ).length;
      expect(cell.adjacent).toBe(expected);
    }
    const zeroCells = next.cells.filter((cell) => cell.state === 'revealed' && cell.adjacent === 0);
    expect(zeroCells.length).toBeGreaterThan(0);
    for (const zero of zeroCells) {
      for (const neighbor of getNeighbors(next.cells, zero.index)) {
        expect(next.cells[neighbor]!.state).toBe('revealed');
      }
    }
  });

  it('toggles flags, counts them, and ignores revealed cells', () => {
    const board = createBoard('small');
    const flagged = toggleFlag(board, 3);
    expect(flagged.cells[3]!.state).toBe('flagged');
    expect(flagged.flags).toBe(1);
    const unflagged = toggleFlag(flagged, 3);
    expect(unflagged.cells[3]!.state).toBe('hidden');
    expect(unflagged.flags).toBe(0);

    const rng = mulberry32(9);
    let playing = revealCell(board, 9, 100, rng);
    const revealedIndex = playing.cells.findIndex((cell) => cell.state === 'revealed');
    playing = toggleFlag(playing, revealedIndex);
    expect(playing.cells[revealedIndex]!.state).toBe('revealed');
    expect(playing.flags).toBe(0);
  });

  it('loses on a mine, reveals every mine and marks wrong flags', () => {
    const rng = mulberry32(12);
    let board = revealCell(createBoard('small'), 9, 0, rng);
    const mineIndices = board.cells.filter((cell) => cell.mine).map((cell) => cell.index);
    const flaggedMine = mineIndices[0]!;
    const hitMine = mineIndices[1]!;
    const hiddenSafe = board.cells.find((cell) => !cell.mine && cell.state === 'hidden')!.index;
    board = toggleFlag(board, flaggedMine);
    board = toggleFlag(board, hiddenSafe);
    const lost = revealCell(board, hitMine, 4200, rng);

    expect(lost.status).toBe('lost');
    expect(lost.endedAt).toBe(4200);
    expect(lost.cells[hitMine]!.exploded).toBe(true);
    expect(lost.cells[flaggedMine]!.state).toBe('revealed');
    expect(lost.cells[hiddenSafe]!.wrongFlag).toBe(true);
    for (const cell of lost.cells) {
      if (cell.mine) expect(cell.state).toBe('revealed');
    }
    expect(revealCell(lost, hiddenSafe, 5000, rng)).toBe(lost);
    expect(toggleFlag(lost, hiddenSafe)).toBe(lost);
  });

  it('wins after every safe cell is revealed and auto-flags the remaining mines', () => {
    const rng = mulberry32(44);
    let board = createBoard('small');
    board = revealCell(board, 9, 100, rng);
    for (let i = 0; i < board.cells.length; i += 1) {
      if (!board.cells[i]!.mine) board = revealCell(board, i, 100, rng);
    }
    expect(board.status).toBe('won');
    expect(board.endedAt).toBe(100);
    expect(board.revealedCount).toBe(board.cells.length - board.mines);
    expect(board.flags).toBe(board.mines);
    for (const cell of board.cells) {
      if (cell.mine) expect(cell.state).toBe('flagged');
    }
  });

  it('chords an opened number to reveal safe neighbors once flags match', () => {
    const base = customState(1, [5]);
    const center = 3;
    const cells = base.cells.map((cell) =>
      cell.index === center ? { ...cell, state: 'revealed' as const } : cell,
    );
    const state: HexMinesState = { ...base, cells, revealedCount: 1 };
    expect(cells[center]!.adjacent).toBe(1);

    const partial = chordCell(state, center, 100);
    expect(partial.status).toBe('playing');

    const flagged = toggleFlag(state, 5);
    expect(flagged.flags).toBe(1);
    const result = chordCell(flagged, center, 200);
    expect(result.status).toBe('won');
    expect(result.endedAt).toBe(200);
    expect(result.revealedCount).toBe(6);
    expect(result.cells[5]!.state).toBe('flagged');
  });

  it('loses when a chord is triggered with a wrong flag', () => {
    const base = customState(1, [5]);
    const center = 3;
    const cells = base.cells.map((cell) =>
      cell.index === center ? { ...cell, state: 'revealed' as const } : cell,
    );
    const state: HexMinesState = { ...base, cells, revealedCount: 1 };
    const flagged = toggleFlag(state, 0);
    expect(flagged.flags).toBe(1);
    const result = chordCell(flagged, center, 300);
    expect(result.status).toBe('lost');
    expect(result.cells[5]!.exploded).toBe(true);
    expect(result.cells[0]!.wrongFlag).toBe(true);
    expect(result.endedAt).toBe(300);
  });

  it('freezes the elapsed clock while paused and locks every action', () => {
    const rng = mulberry32(5);
    const board = revealCell(createBoard('small'), 9, 1000, rng);
    expect(pauseClock(createBoard('small'), 2000)).toEqual(createBoard('small'));

    const paused = pauseClock(board, 5000);
    expect(paused.pausedAt).toBe(5000);
    expect(elapsedMs(paused, 9000)).toBe(4000);
    expect(elapsedMs(board, 5000)).toBe(4000);

    const hidden = board.cells.find((cell) => cell.state === 'hidden')!.index;
    expect(revealCell(paused, hidden, 6000, rng)).toBe(paused);
    expect(toggleFlag(paused, hidden)).toBe(paused);
    expect(chordCell(paused, 0, 6000)).toBe(paused);

    const resumed = resumeClock(paused, 9000);
    expect(resumed.pausedAt).toBeNull();
    expect(resumed.pausedTotalMs).toBe(4000);
    expect(elapsedMs(resumed, 12000)).toBe(7000);
    expect(resumeClock(resumed, 13000)).toBe(resumed);
  });

  it('formats durations and sanitizes stored best times', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(59_999)).toBe('0:59');
    expect(formatDuration(60_000)).toBe('1:00');
    expect(formatDuration(125_400)).toBe('2:05');

    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('x')).toEqual({});
    expect(
      sanitizeBestTimes({ small: 12.9, medium: -1, large: 'fast', extra: 3, unknown: 9 }),
    ).toEqual({ small: 12 });
    expect(sanitizeBestTimes({ small: Number.NaN })).toEqual({});

    const best: BestTimes = { small: 30 };
    expect(recordBestTime(best, 'small', 40)).toBe(best);
    expect(recordBestTime(best, 'small', Number.NaN)).toBe(best);
    expect(recordBestTime(best, 'small', 21.8)).toEqual({ small: 21 });
    expect(recordBestTime(best, 'large', 55)).toEqual({ small: 30, large: 55 });
  });
});
