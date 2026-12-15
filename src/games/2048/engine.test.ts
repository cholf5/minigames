import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  Game2048Engine,
  SIZE,
  SPAWN_FOUR_PROBABILITY,
  canMove,
  createEmptyBoard,
  hasWinningTile,
  moveBoard,
  slideLine,
  spawnRandomTile,
  type Board,
} from './engine';

/** RNG driven by an explicit queue; falls back to 0.5 (picks a 2). */
function createRngQueue(initial: number[] = []): {
  rng: () => number;
  push: (...values: number[]) => void;
} {
  const queue = [...initial];
  return {
    rng: () => queue.shift() ?? 0.5,
    push: (...values: number[]) => {
      queue.push(...values);
    },
  };
}

function countTiles(board: Board): number {
  return board.flat().filter((value) => value !== 0).length;
}

describe('2048 pure rules', () => {
  it('creates an empty 4×4 board', () => {
    const board = createEmptyBoard();
    expect(board).toHaveLength(SIZE);
    expect(board.every((row) => row.length === SIZE)).toBe(true);
    expect(board.flat().every((value) => value === 0)).toBe(true);
  });

  it('slides lines and merges each tile at most once', () => {
    expect(slideLine([2, 2, 2, 2])).toEqual({ line: [4, 4, 0, 0], gained: 8, mergedAt: [0, 1] });
    expect(slideLine([2, 2, 4, 0])).toEqual({ line: [4, 4, 0, 0], gained: 4, mergedAt: [0] });
    expect(slideLine([4, 4, 8, 8])).toEqual({
      line: [8, 16, 0, 0],
      gained: 24,
      mergedAt: [0, 1],
    });
    expect(slideLine([2, 0, 2, 2])).toEqual({ line: [4, 2, 0, 0], gained: 4, mergedAt: [0] });
    expect(slideLine([2, 4, 2, 4])).toEqual({ line: [2, 4, 2, 4], gained: 0, mergedAt: [] });
    expect(slideLine([0, 0, 0, 0])).toEqual({ line: [0, 0, 0, 0], gained: 0, mergedAt: [] });
  });

  it('moves the board left with merge positions and score', () => {
    const board: Board = [
      [2, 2, 4, 0],
      [0, 0, 0, 0],
      [2, 0, 2, 2],
      [4, 4, 8, 8],
    ];
    const result = moveBoard(board, 'left');
    expect(result.moved).toBe(true);
    expect(result.board).toEqual([
      [4, 4, 0, 0],
      [0, 0, 0, 0],
      [4, 2, 0, 0],
      [8, 16, 0, 0],
    ]);
    expect(result.gained).toBe(4 + 4 + 24);
    expect(result.merged).toEqual([
      { row: 0, col: 0, value: 4 },
      { row: 2, col: 0, value: 4 },
      { row: 3, col: 0, value: 8 },
      { row: 3, col: 1, value: 16 },
    ]);
    // Input board is not mutated.
    expect(board[0]).toEqual([2, 2, 4, 0]);
  });

  it('moves the board right', () => {
    const board: Board = [
      [2, 2, 4, 0],
      [0, 0, 0, 0],
      [2, 0, 2, 2],
      [4, 4, 8, 8],
    ];
    const result = moveBoard(board, 'right');
    expect(result.board).toEqual([
      [0, 0, 4, 4],
      [0, 0, 0, 0],
      [0, 0, 2, 4],
      [0, 0, 8, 16],
    ]);
    expect(result.gained).toBe(32);
    expect(result.merged).toContainEqual({ row: 0, col: 2, value: 4 });
    expect(result.merged).toContainEqual({ row: 3, col: 3, value: 16 });
  });

  it('moves the board up and down', () => {
    const board: Board = [
      [2, 0, 0, 0],
      [2, 0, 0, 0],
      [4, 0, 0, 0],
      [4, 0, 0, 0],
    ];
    const up = moveBoard(board, 'up');
    expect(up.moved).toBe(true);
    expect(up.board[0]).toEqual([4, 0, 0, 0]);
    expect(up.board[1]).toEqual([8, 0, 0, 0]);
    expect(up.board[2]).toEqual([0, 0, 0, 0]);
    expect(up.board[3]).toEqual([0, 0, 0, 0]);
    expect(up.gained).toBe(12);

    const down = moveBoard(board, 'down');
    expect(down.moved).toBe(true);
    expect(down.board[3]).toEqual([8, 0, 0, 0]);
    expect(down.board[2]).toEqual([4, 0, 0, 0]);
    expect(down.board[1]).toEqual([0, 0, 0, 0]);
    expect(down.board[0]).toEqual([0, 0, 0, 0]);
    expect(down.gained).toBe(12);
  });

  it('reports an unchanged board as not moved', () => {
    const board: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ];
    for (const direction of ['left', 'right', 'up', 'down'] as const) {
      const result = moveBoard(board, direction);
      expect(result.moved).toBe(false);
      expect(result.gained).toBe(0);
      expect(result.board).toEqual(board);
    }
  });

  it('detects whether any move is possible', () => {
    expect(canMove(createEmptyBoard())).toBe(true);
    const fullWithPair: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [8, 2, 4, 4],
    ];
    expect(canMove(fullWithPair)).toBe(true);
    const fullLocked: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ];
    expect(canMove(fullLocked)).toBe(false);
  });

  it('detects winning tiles', () => {
    expect(hasWinningTile(createEmptyBoard())).toBe(false);
    expect(
      hasWinningTile([
        [2, 4, 8, 16],
        [32, 64, 128, 256],
        [512, 1024, 2, 4],
        [8, 16, 32, 64],
      ]),
    ).toBe(false);
    expect(
      hasWinningTile([
        [2, 4, 8, 16],
        [32, 64, 128, 256],
        [512, 1024, 2048, 4],
        [8, 16, 32, 64],
      ]),
    ).toBe(true);
  });

  it('spawns a tile only on empty cells with 2 (90%) or 4 (10%)', () => {
    const oneEmpty: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 0],
    ];
    const expectedTwo: Board = oneEmpty.map((row) => [...row]);
    expectedTwo[3]![3] = 2;
    const two = spawnRandomTile(oneEmpty, createRngQueue([0, 0.5]).rng);
    expect(two).toEqual({ board: expectedTwo, tile: { row: 3, col: 3, value: 2 } });
    expect(two?.board[3]![3]).toBe(2);

    const four = spawnRandomTile(
      oneEmpty,
      createRngQueue([0.99, SPAWN_FOUR_PROBABILITY - 0.01]).rng,
    );
    expect(four?.tile).toEqual({ row: 3, col: 3, value: 4 });

    const boundary = spawnRandomTile(oneEmpty, createRngQueue([0, SPAWN_FOUR_PROBABILITY]).rng);
    expect(boundary?.tile.value).toBe(2);

    const full: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ];
    expect(spawnRandomTile(full, createRngQueue().rng)).toBeNull();
  });

  it('spawns 4s at roughly 10% over many draws', () => {
    const rng = mulberry32(2024);
    let fours = 0;
    const trials = 2000;
    for (let i = 0; i < trials; i += 1) {
      const spawn = spawnRandomTile(createEmptyBoard(), rng);
      expect(spawn).not.toBeNull();
      expect([2, 4]).toContain(spawn!.tile.value);
      if (spawn!.tile.value === 4) fours += 1;
    }
    expect(fours).toBeGreaterThan(trials * 0.06);
    expect(fours).toBeLessThan(trials * 0.14);
  });
});

describe('Game2048Engine', () => {
  it('reset starts with two tiles and zero score', () => {
    const engine = new Game2048Engine({ rng: mulberry32(7) });
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.reachedWin).toBe(false);
    expect(engine.moveCount).toBe(0);
    expect(countTiles(engine.board)).toBe(2);
    for (const value of engine.board.flat()) {
      if (value !== 0) expect([2, 4]).toContain(value);
    }
  });

  it('ignores moves that do not change the board and does not spawn', () => {
    const queue = createRngQueue();
    const engine = new Game2048Engine({ rng: queue.rng });
    engine.board = [
      [2, 4, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    const before = engine.board.map((row) => [...row]);
    expect(engine.move('left')).toBeNull();
    expect(engine.board).toEqual(before);
    expect(engine.score).toBe(0);
    expect(engine.moveCount).toBe(0);
    expect(engine.status).toBe('playing');
  });

  it('merges, scores and spawns exactly one new tile per valid move', () => {
    const queue = createRngQueue();
    const engine = new Game2048Engine({ rng: queue.rng });
    engine.board = [
      [2, 2, 2, 2],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    queue.push(0, 0.5);
    const outcome = engine.move('left');
    expect(outcome).not.toBeNull();
    expect(outcome?.moved).toBe(true);
    expect(outcome?.gained).toBe(8);
    expect(outcome?.merged).toEqual([
      { row: 0, col: 0, value: 4 },
      { row: 0, col: 1, value: 4 },
    ]);
    expect(outcome?.spawned).toEqual({ row: 0, col: 2, value: 2 });
    expect(engine.board[0]).toEqual([4, 4, 2, 0]);
    expect(engine.score).toBe(8);
    expect(engine.moveCount).toBe(1);
    expect(countTiles(engine.board)).toBe(3);
    expect(engine.status).toBe('playing');
  });

  it('only merges each tile once per move ([2,2,4] → [4,4], not [8])', () => {
    const queue = createRngQueue();
    const engine = new Game2048Engine({ rng: queue.rng });
    engine.board = [
      [2, 2, 4, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    queue.push(0, 0.5);
    const outcome = engine.move('left');
    expect(outcome?.gained).toBe(4);
    expect(engine.board[0]!.slice(0, 2)).toEqual([4, 4]);
    expect(engine.score).toBe(4);
  });

  it('wins when a 2048 tile appears, pauses input, then continues', () => {
    const queue = createRngQueue();
    const engine = new Game2048Engine({ rng: queue.rng });
    engine.board = [
      [1024, 1024, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    queue.push(0, 0.5);
    const outcome = engine.move('left');
    expect(outcome?.status).toBe('won');
    expect(engine.status).toBe('won');
    expect(engine.reachedWin).toBe(true);
    expect(engine.score).toBe(2048);
    expect(engine.board[0]).toEqual([2048, 2, 0, 0]);

    // Input is ignored while the win prompt is open.
    expect(engine.move('right')).toBeNull();
    expect(engine.score).toBe(2048);
    expect(engine.moveCount).toBe(1);

    engine.continueGame();
    expect(engine.status).toBe('playing');

    // Another move still works and does not trigger the win prompt again.
    queue.push(0, 0.5);
    const next = engine.move('right');
    expect(next).not.toBeNull();
    expect(next?.status).toBe('playing');
    expect(engine.status).toBe('playing');
    expect(engine.reachedWin).toBe(true);
  });

  it('loses when the board fills with no possible moves', () => {
    const queue = createRngQueue();
    const engine = new Game2048Engine({ rng: queue.rng });
    engine.board = [
      [0, 2, 4, 2],
      [4, 8, 16, 32],
      [2, 16, 32, 64],
      [4, 32, 64, 128],
    ];
    queue.push(0, 0.05);
    const outcome = engine.move('left');
    expect(outcome).not.toBeNull();
    expect(engine.board).toEqual([
      [2, 4, 2, 4],
      [4, 8, 16, 32],
      [2, 16, 32, 64],
      [4, 32, 64, 128],
    ]);
    expect(canMove(engine.board)).toBe(false);
    expect(outcome?.status).toBe('lost');
    expect(engine.status).toBe('lost');
    expect(engine.move('right')).toBeNull();
    expect(engine.moveCount).toBe(1);

    engine.reset();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(countTiles(engine.board)).toBe(2);
  });

  it('continuing after a win on a locked board ends the game', () => {
    const engine = new Game2048Engine({ rng: mulberry32(3) });
    engine.board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ];
    engine.reachedWin = true;
    engine.status = 'won';
    engine.continueGame();
    expect(engine.status).toBe('lost');
  });

  it('continueGame is a no-op while playing', () => {
    const engine = new Game2048Engine({ rng: mulberry32(5) });
    engine.continueGame();
    expect(engine.status).toBe('playing');
  });
});
