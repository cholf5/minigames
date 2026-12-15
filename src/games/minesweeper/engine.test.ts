import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DIFFICULTIES,
  chordCell,
  createBoard,
  getNeighbors,
  revealCell,
  toggleFlag,
  type Cell,
  type MinesweeperState,
} from './engine';

function hiddenCell(overrides: Partial<Cell> = {}): Cell {
  return {
    mine: false,
    adjacent: 0,
    state: 'hidden',
    exploded: false,
    wrongFlag: false,
    ...overrides,
  };
}

describe('Minesweeper engine', () => {
  it('creates boards for every difficulty', () => {
    expect(DIFFICULTIES.map((d) => d.id)).toEqual(['beginner', 'intermediate', 'expert']);
    const board = createBoard('beginner');
    expect(board).toMatchObject({
      rows: 9,
      cols: 9,
      mines: 10,
      status: 'ready',
      minesPlaced: false,
    });
    expect(board.cells).toHaveLength(81);
    expect(board.cells.every((cell) => cell.state === 'hidden')).toBe(true);
    expect(createBoard('intermediate').cells).toHaveLength(256);
    expect(createBoard('expert').cells).toHaveLength(480);
  });

  it('never places a mine on the first clicked cell or its neighbors', () => {
    const rng = mulberry32(7);
    for (const index of [0, 40, 80, 12]) {
      const board = createBoard('beginner');
      const next = revealCell(board, index, 1000, rng);
      expect(next.status).toBe('playing');
      expect(next.minesPlaced).toBe(true);
      expect(next.startedAt).toBe(1000);
      const clicked = next.cells[index]!;
      expect(clicked.mine).toBe(false);
      expect(clicked.state).toBe('revealed');
      expect(clicked.adjacent).toBe(0);
      for (const neighbor of getNeighbors(next, index)) {
        expect(next.cells[neighbor]!.mine).toBe(false);
      }
      expect(next.cells.filter((cell) => cell.mine)).toHaveLength(10);
    }
  });

  it('does not mutate the previous state', () => {
    const board = createBoard('beginner');
    const next = revealCell(board, 40, 1000, mulberry32(3));
    expect(board.status).toBe('ready');
    expect(board.cells.every((cell) => cell.state === 'hidden')).toBe(true);
    expect(next).not.toBe(board);
  });

  it('toggles flags and counts them', () => {
    const board = createBoard('beginner');
    const flagged = toggleFlag(board, 5);
    expect(flagged.cells[5]!.state).toBe('flagged');
    expect(flagged.flags).toBe(1);
    const unflagged = toggleFlag(flagged, 5);
    expect(unflagged.cells[5]!.state).toBe('hidden');
    expect(unflagged.flags).toBe(0);
  });

  it('cannot flag revealed cells or act after game over', () => {
    const rng = mulberry32(11);
    let board = revealCell(createBoard('beginner'), 40, 0, rng);
    board = toggleFlag(board, 40);
    expect(board.cells[40]!.state).toBe('revealed');
    const mineIndex = board.cells.findIndex((cell) => cell.mine);
    const lost = revealCell(board, mineIndex, 5000, rng);
    expect(lost.status).toBe('lost');
    expect(toggleFlag(lost, 0)).toBe(lost);
    expect(revealCell(lost, 0, 6000, rng)).toBe(lost);
  });

  it('loses when a mine is revealed and exposes the board', () => {
    const rng = mulberry32(5);
    let board = revealCell(createBoard('beginner'), 40, 0, rng);
    board = toggleFlag(board, 0);
    const mineIndex = board.cells.findIndex((cell, i) => cell.mine && i !== 0);
    const lost = revealCell(board, mineIndex, 4200, rng);
    expect(lost.status).toBe('lost');
    expect(lost.endedAt).toBe(4200);
    expect(lost.cells[mineIndex]!.exploded).toBe(true);
    for (const cell of lost.cells) {
      if (cell.mine && cell.state !== 'flagged') expect(cell.state).toBe('revealed');
    }
    if (!lost.cells[0]!.mine) expect(lost.cells[0]!.wrongFlag).toBe(true);
  });

  it('wins after revealing every safe cell and auto-flags remaining mines', () => {
    const rng = mulberry32(21);
    let board = createBoard('beginner');
    board = revealCell(board, 40, 1000, rng);
    for (let i = 0; i < board.cells.length; i += 1) {
      if (!board.cells[i]!.mine) board = revealCell(board, i, 1000, rng);
    }
    expect(board.status).toBe('won');
    expect(board.endedAt).toBe(1000);
    expect(board.revealedCount).toBe(81 - 10);
    expect(board.flags).toBe(10);
    for (const cell of board.cells) {
      if (cell.mine) expect(cell.state).toBe('flagged');
    }
  });

  it('chord reveals hidden neighbors when adjacent flags match', () => {
    const cells: Cell[] = Array.from({ length: 9 }, () => hiddenCell({ state: 'revealed' }));
    cells[0] = hiddenCell({ mine: true, state: 'flagged' });
    cells[1] = hiddenCell({ adjacent: 1, state: 'revealed' });
    cells[2] = hiddenCell({ state: 'hidden' });
    const state: MinesweeperState = {
      difficulty: 'beginner',
      rows: 3,
      cols: 3,
      mines: 1,
      cells,
      minesPlaced: true,
      status: 'playing',
      revealedCount: 7,
      flags: 1,
      startedAt: 100,
      endedAt: null,
    };

    // Wrong flag count: no-op
    const noFlags = chordCell(
      {
        ...state,
        cells: cells.map((c) => ({ ...c, state: c.state === 'flagged' ? 'hidden' : c.state })),
        flags: 0,
      },
      1,
      200,
    );
    expect(noFlags.status).toBe('playing');

    const result = chordCell(state, 1, 200);
    expect(result.status).toBe('won');
    expect(result.cells[2]!.state).toBe('revealed');
    expect(result.revealedCount).toBe(8);
    expect(result.endedAt).toBe(200);
  });

  it('chord can trigger a loss when a hidden neighbor is a mine', () => {
    const cells: Cell[] = Array.from({ length: 9 }, () => hiddenCell({ state: 'revealed' }));
    cells[0] = hiddenCell({ mine: true, state: 'flagged' });
    cells[2] = hiddenCell({ mine: true, state: 'hidden' });
    cells[1] = hiddenCell({ adjacent: 1, state: 'revealed' });
    const state: MinesweeperState = {
      difficulty: 'beginner',
      rows: 3,
      cols: 3,
      mines: 2,
      cells,
      minesPlaced: true,
      status: 'playing',
      revealedCount: 7,
      flags: 1,
      startedAt: 100,
      endedAt: null,
    };
    const result = chordCell(state, 1, 300);
    expect(result.status).toBe('lost');
    expect(result.cells[2]!.exploded).toBe(true);
    expect(result.endedAt).toBe(300);
  });
});
