import { describe, expect, it } from 'vitest';
import {
  EMPTY,
  FIRST_PLAYER,
  HexEngine,
  SECOND_PLAYER,
  createBoard,
  findWinner,
  getEmptyCells,
  getNeighborTable,
  indexOf,
  isLegalMove,
  isWinningMove,
  type Board,
  type Cell,
  type Player,
} from './engine';
import {
  DIFFICULTIES,
  chooseMove,
  isDifficulty,
  shortestPathCost,
  type AiOptions,
  type Difficulty,
} from './ai';

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function boardWith(
  size: number,
  pieces: {
    first?: readonly (readonly [number, number])[];
    second?: readonly (readonly [number, number])[];
  },
): Board {
  const board = createBoard(size);
  for (const [q, r] of pieces.first ?? []) board[indexOf(q, r, size)] = FIRST_PLAYER;
  for (const [q, r] of pieces.second ?? []) board[indexOf(q, r, size)] = SECOND_PLAYER;
  return board;
}

function keyOf(board: readonly Cell[], size: number): string {
  return `${size}:${board.join('')}`;
}

function hasImmediateWin(board: readonly Cell[], size: number, player: Player): boolean {
  const neighbors = getNeighborTable(size);
  return getEmptyCells(board, size).some((cell) =>
    isWinningMove(board, size, cell, player, neighbors),
  );
}

const LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard'];

function playSeries(
  contender: Difficulty,
  baseline: Difficulty,
  games: number,
  size: 7 | 9,
  seedBase: number,
  hardOptions: AiOptions = {},
): { contenderWins: number; baselineWins: number } {
  let contenderWins = 0;
  let baselineWins = 0;
  for (let game = 0; game < games; game += 1) {
    const engine = new HexEngine(size);
    const randomA = seededRandom((seedBase + game) * 2 + 11);
    const randomB = seededRandom((seedBase + game) * 2 + 29);
    const contenderIsFirst = game % 2 === 0;
    while (engine.status === 'playing') {
      const contenderTurn = (engine.current === FIRST_PLAYER) === contenderIsFirst;
      const level = contenderTurn ? contender : baseline;
      const random = contenderTurn ? randomA : randomB;
      const options: AiOptions = {
        random,
        timeBudgetMs: 0,
        ...(contenderTurn && level === 'hard' ? hardOptions : {}),
      };
      const move = chooseMove(engine.board, size, engine.current, level, options);
      expect(move).not.toBeNull();
      expect(isLegalMove(engine.board, move!, size)).toBe(true);
      engine.place(move!);
    }
    const contenderWon = contenderIsFirst
      ? engine.winner === FIRST_PLAYER
      : engine.winner === SECOND_PLAYER;
    if (contenderWon) contenderWins += 1;
    else baselineWins += 1;
  }
  return { contenderWins, baselineWins };
}

describe('difficulty catalogue', () => {
  it('lists the three levels with labels and hints', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...LEVELS]);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('easy')).toBe(true);
    expect(isDifficulty('normal')).toBe(true);
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('insane')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
  });
});

describe('shortestPathCost', () => {
  it('returns 0 for an existing connection and counts empty cells to connect', () => {
    const size = 7;
    const emptyBoard = createBoard(size);
    expect(shortestPathCost(emptyBoard, size, FIRST_PLAYER)).toBe(7);
    expect(shortestPathCost(emptyBoard, size, SECOND_PLAYER)).toBe(7);
    // A stone on the left edge already covers the first step of player 1's path.
    const edgeStone = boardWith(size, { first: [[0, 2]] });
    expect(shortestPathCost(edgeStone, size, FIRST_PLAYER)).toBe(6);
    expect(shortestPathCost(edgeStone, size, SECOND_PLAYER)).toBe(7);

    const nearWin = boardWith(size, {
      first: Array.from({ length: 6 }, (_, q) => [q, 3] as const),
    });
    expect(shortestPathCost(nearWin, size, FIRST_PLAYER)).toBe(1);

    const win = boardWith(size, {
      first: Array.from({ length: 7 }, (_, q) => [q, 3] as const),
    });
    expect(shortestPathCost(win, size, FIRST_PLAYER)).toBe(0);

    const blocked = boardWith(size, {
      second: Array.from({ length: 7 }, (_, r) => [3, r] as const),
    });
    expect(shortestPathCost(blocked, size, SECOND_PLAYER)).toBe(0);
    // A completed top-bottom wall cuts every left-right path.
    expect(shortestPathCost(blocked, size, FIRST_PLAYER)).toBeGreaterThan(1000);
  });

  it('matches a brute-force BFS reference on random boards', () => {
    const random = seededRandom(4242);
    for (let round = 0; round < 25; round += 1) {
      const size = 5;
      const board = createBoard(size);
      for (let index = 0; index < board.length; index += 1) {
        const roll = random();
        board[index] = roll < 0.14 ? FIRST_PLAYER : roll < 0.28 ? SECOND_PLAYER : EMPTY;
      }
      for (const player of [FIRST_PLAYER, SECOND_PLAYER] as const) {
        expect(shortestPathCost(board, size, player)).toBe(referenceCost(board, size, player));
      }
    }
  });
});

/** Simple O(V²) Dijkstra reference used only by the test above. */
function referenceCost(board: readonly Cell[], size: number, player: Player): number {
  const total = size * size;
  const INF = 1_000_000;
  const dist = Array.from({ length: total }, () => INF);
  const done = Array.from({ length: total }, () => false);
  const weight = (index: number) => {
    if (board[index] === player) return 0;
    if (board[index] === EMPTY) return 1;
    return INF;
  };
  const onStart = (index: number) =>
    player === FIRST_PLAYER ? index % size === 0 : Math.floor(index / size) === 0;
  const onEnd = (index: number) =>
    player === FIRST_PLAYER ? index % size === size - 1 : Math.floor(index / size) === size - 1;
  for (let index = 0; index < total; index += 1) {
    if (onStart(index)) dist[index] = weight(index);
  }
  for (let step = 0; step < total; step += 1) {
    let current = -1;
    let best = INF;
    for (let index = 0; index < total; index += 1) {
      if (!done[index]! && dist[index]! < best) {
        best = dist[index]!;
        current = index;
      }
    }
    if (current === -1) break;
    done[current] = true;
    for (const next of getNeighborTable(size)[current] ?? []) {
      const w = weight(next);
      if (w >= INF) continue;
      if (!done[next] && dist[current]! + w < dist[next]!) {
        dist[next] = dist[current]! + w;
      }
    }
  }
  let result = INF;
  for (let index = 0; index < total; index += 1) {
    if (onEnd(index)) result = Math.min(result, dist[index]!);
  }
  return result;
}

describe('legality and purity', () => {
  it('returns null for full boards and finished positions', () => {
    const size = 7;
    const full = createBoard(size);
    for (let index = 0; index < full.length; index += 1) {
      full[index] = index % 2 === 0 ? FIRST_PLAYER : SECOND_PLAYER;
    }
    for (const level of LEVELS) {
      expect(chooseMove(full, size, FIRST_PLAYER, level)).toBeNull();
    }
    const won = boardWith(size, {
      first: Array.from({ length: 7 }, (_, q) => [q, 2] as const),
    });
    for (const level of LEVELS) {
      expect(chooseMove(won, size, SECOND_PLAYER, level)).toBeNull();
    }
    expect(chooseMove(createBoard(7), 0, FIRST_PLAYER, 'easy')).toBeNull();
    expect(chooseMove([], 7, FIRST_PLAYER, 'easy')).toBeNull();
  });

  it('always returns a legal empty cell and never mutates the board', () => {
    const positions: Array<{ size: 7 | 9; board: Board; player: Player }> = [
      { size: 7, board: createBoard(7), player: FIRST_PLAYER },
      { size: 9, board: createBoard(9), player: SECOND_PLAYER },
      {
        size: 7,
        board: boardWith(7, {
          first: [
            [3, 3],
            [4, 2],
          ],
          second: [
            [2, 3],
            [4, 4],
          ],
        }),
        player: FIRST_PLAYER,
      },
      {
        size: 9,
        board: boardWith(9, {
          first: [
            [0, 0],
            [1, 0],
            [2, 1],
            [3, 1],
            [4, 2],
          ],
          second: [
            [8, 8],
            [7, 8],
            [6, 7],
            [5, 7],
            [4, 6],
          ],
        }),
        player: SECOND_PLAYER,
      },
    ];

    for (const { size, board, player } of positions) {
      if (findWinner(board, size) !== null) continue;
      const before = keyOf(board, size);
      const empties = getEmptyCells(board, size);
      for (const level of LEVELS) {
        const move = chooseMove(board, size, player, level, {
          random: seededRandom(1234 + level.length),
          maxSimulations: 160,
          timeBudgetMs: 0,
        });
        expect(move).not.toBeNull();
        expect(Number.isInteger(move)).toBe(true);
        expect(empties).toContain(move);
        expect(keyOf(board, size)).toBe(before);
      }
    }
  });

  it('is deterministic for a given random source', () => {
    const size = 7;
    const board = boardWith(size, {
      first: [
        [3, 3],
        [4, 2],
      ],
      second: [
        [2, 3],
        [4, 4],
      ],
    });
    for (const level of LEVELS) {
      const options = () => ({ random: seededRandom(777), maxSimulations: 500, timeBudgetMs: 0 });
      const first = chooseMove(board, size, FIRST_PLAYER, level, options());
      const second = chooseMove(board, size, FIRST_PLAYER, level, options());
      expect(first).not.toBeNull();
      expect(second).toBe(first);
    }
  });

  it('hard respects the injected clock safety budget and simulation cap', () => {
    const size = 7;
    const board = createBoard(size);
    let calls = 0;
    let ticks = 0;
    const move = chooseMove(board, size, FIRST_PLAYER, 'hard', {
      random: seededRandom(31),
      maxSimulations: 50_000,
      timeBudgetMs: 200,
      now: () => {
        calls += 1;
        ticks += 60;
        return ticks;
      },
    });
    expect(move).not.toBeNull();
    expect(isLegalMove(board, move!, size)).toBe(true);
    // The deadline is read once and checked every 32 simulations, so the cap stops early.
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThan(12);

    // A tiny simulation cap still produces a legal move.
    const quick = chooseMove(board, size, FIRST_PLAYER, 'hard', {
      random: seededRandom(31),
      maxSimulations: 1,
      timeBudgetMs: 0,
    });
    expect(quick).not.toBeNull();
    expect(isLegalMove(board, quick!, size)).toBe(true);
  });
});

describe('easy level', () => {
  it('picks uniformly among empty cells with the injected random source', () => {
    const board = createBoard(7);
    const empties = getEmptyCells(board, 7);
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => 0 })).toBe(empties[0]);
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => 0.999 })).toBe(
      empties[empties.length - 1],
    );
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => 0.5 })).toBe(
      empties[Math.floor(0.5 * empties.length)],
    );
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => -3 })).toBe(empties[0]);
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => 7 })).toBe(
      empties[empties.length - 1],
    );
    expect(chooseMove(board, 7, FIRST_PLAYER, 'easy', { random: () => Number.NaN })).toBe(
      empties[0],
    );
  });

  it('takes an immediate win when one is available', () => {
    const size = 7;
    const board = boardWith(size, {
      first: Array.from({ length: 6 }, (_, q) => [q, 3] as const),
      second: [
        [6, 2],
        [6, 4],
      ],
    });
    const winning = indexOf(6, 3, size);
    expect(
      getEmptyCells(board, size).filter((cell) => isWinningMove(board, size, cell, FIRST_PLAYER)),
    ).toEqual([winning]);
    const move = chooseMove(board, size, FIRST_PLAYER, 'easy', { random: () => 0.3 });
    expect(move).toBe(winning);
  });

  it('blocks the opponent immediate win when it cannot win itself', () => {
    const size = 7;
    const board = boardWith(size, {
      second: Array.from({ length: 6 }, (_, r) => [3, r] as const),
      first: [
        [0, 0],
        [1, 1],
        [2, 6],
      ],
    });
    const threat = indexOf(3, 6, size);
    expect(
      getEmptyCells(board, size).filter((cell) => isWinningMove(board, size, cell, SECOND_PLAYER)),
    ).toEqual([threat]);
    expect(hasImmediateWin(board, size, FIRST_PLAYER)).toBe(false);
    expect(chooseMove(board, size, FIRST_PLAYER, 'easy', { random: () => 0.4 })).toBe(threat);
  });
});

describe('normal level', () => {
  const size = 7;

  it('completes its own immediate win', () => {
    const board = boardWith(size, {
      first: Array.from({ length: 6 }, (_, q) => [q, 3] as const),
      second: [
        [6, 2],
        [6, 4],
      ],
    });
    const winning = getEmptyCells(board, size).filter((cell) =>
      isWinningMove(board, size, cell, FIRST_PLAYER),
    );
    expect(winning).toEqual([indexOf(6, 3, size)]);
    expect(chooseMove(board, size, FIRST_PLAYER, 'normal', { random: seededRandom(1) })).toBe(
      winning[0],
    );
  });

  it('occupies a unique immediate threat', () => {
    const board = boardWith(size, {
      second: Array.from({ length: 6 }, (_, r) => [3, r] as const),
      first: [
        [0, 0],
        [1, 1],
        [2, 6],
      ],
    });
    const threat = indexOf(3, 6, size);
    expect(
      getEmptyCells(board, size).filter((cell) => isWinningMove(board, size, cell, SECOND_PLAYER)),
    ).toEqual([threat]);
    expect(chooseMove(board, size, FIRST_PLAYER, 'normal', { random: seededRandom(2) })).toBe(
      threat,
    );
  });

  it('fills the gap in its almost complete shortest path', () => {
    const board = boardWith(size, {
      first: [
        [0, 3],
        [1, 3],
        [6, 3],
      ],
      second: [
        [3, 0],
        [3, 1],
      ],
    });
    // The cheapest connection runs across row 3 through empty cells 2,3,4,5; any of those
    // is a reasonable shortest-path reply and the corner-ish tiles should be avoided.
    const move = chooseMove(board, size, FIRST_PLAYER, 'normal', { random: seededRandom(3) });
    expect(move).not.toBeNull();
    const r = Math.floor(move! / size);
    expect(r).toBe(3);
    expect(isLegalMove(board, move!, size)).toBe(true);
  });

  it('produces deterministic choices for a seeded random source', () => {
    const board = createBoard(size);
    const a = chooseMove(board, size, FIRST_PLAYER, 'normal', { random: seededRandom(99) });
    const b = chooseMove(board, size, FIRST_PLAYER, 'normal', { random: seededRandom(99) });
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    // On an empty board every move reduces the path by one; the central cell has the best
    // centrality tie-breaker and wins regardless of the jitter.
    const center = indexOf(3, 3, size);
    expect(chooseMove(board, size, FIRST_PLAYER, 'normal', { random: () => 0 })).toBe(center);
    expect(chooseMove(board, size, FIRST_PLAYER, 'normal', { random: () => 0.999 })).toBe(center);
  });
});

describe('hard level', () => {
  const size = 7;
  const hardOptions = (seed: number): AiOptions => ({
    random: seededRandom(seed),
    maxSimulations: 300,
    timeBudgetMs: 0,
  });

  it('takes an immediate win and blocks a unique immediate threat', () => {
    const winBoard = boardWith(size, {
      first: Array.from({ length: 6 }, (_, q) => [q, 3] as const),
      second: [
        [6, 2],
        [6, 4],
      ],
    });
    expect(chooseMove(winBoard, size, FIRST_PLAYER, 'hard', hardOptions(5))).toBe(
      indexOf(6, 3, size),
    );

    const threatBoard = boardWith(size, {
      second: Array.from({ length: 6 }, (_, r) => [3, r] as const),
      first: [
        [0, 0],
        [1, 1],
        [2, 6],
      ],
    });
    expect(chooseMove(threatBoard, size, FIRST_PLAYER, 'hard', hardOptions(6))).toBe(
      indexOf(3, 6, size),
    );
  });

  it('blocks when two immediate threats exist (even though both cannot be stopped)', () => {
    const threatBoard = boardWith(size, {
      second: [
        ...Array.from({ length: 6 }, (_, r) => [1, r] as const),
        ...Array.from({ length: 6 }, (_, r) => [5, r] as const),
      ],
      first: [
        [0, 3],
        [2, 4],
        [3, 3],
        [4, 2],
        [6, 3],
      ],
    });
    expect(findWinner(threatBoard, size)).toBeNull();
    expect(hasImmediateWin(threatBoard, size, FIRST_PLAYER)).toBe(false);
    const blocks = getEmptyCells(threatBoard, size).filter((cell) =>
      isWinningMove(threatBoard, size, cell, SECOND_PLAYER),
    );
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks.every((cell) => Math.floor(cell / size) === size - 1)).toBe(true);
    const move = chooseMove(threatBoard, size, FIRST_PLAYER, 'hard', hardOptions(7));
    expect(move).not.toBeNull();
    expect(blocks).toContain(move);
  });

  it('is deterministic with the same seed and simulation cap', () => {
    const board = createBoard(size);
    board[indexOf(3, 3, size)] = FIRST_PLAYER;
    const a = chooseMove(board, size, SECOND_PLAYER, 'hard', {
      random: seededRandom(2025),
      maxSimulations: 400,
      timeBudgetMs: 0,
    });
    const b = chooseMove(board, size, SECOND_PLAYER, 'hard', {
      random: seededRandom(2025),
      maxSimulations: 400,
      timeBudgetMs: 0,
    });
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(isLegalMove(board, a!, size)).toBe(true);
  });
});

describe('relative strength', () => {
  it('normal clearly beats easy on seeded 7×7 matches', () => {
    const result = playSeries('normal', 'easy', 12, 7, 100);
    expect(result.contenderWins).toBeGreaterThan(result.baselineWins);
    expect(result.contenderWins).toBeGreaterThanOrEqual(9);
  });

  it('hard beats normal on seeded 7×7 matches', () => {
    const result = playSeries('hard', 'normal', 14, 7, 300);
    expect(result.contenderWins).toBeGreaterThan(result.baselineWins);
    expect(result.contenderWins).toBeGreaterThanOrEqual(8);
  }, 60_000);

  it('hard beats easy on seeded 7×7 matches', () => {
    const result = playSeries('hard', 'easy', 8, 7, 500, { maxSimulations: 300 });
    expect(result.contenderWins).toBe(8);
  }, 60_000);
});
