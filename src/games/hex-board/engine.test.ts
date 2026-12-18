import { describe, expect, it } from 'vitest';
import {
  BOARD_SIZES,
  DEFAULT_BOARD_SIZE,
  EMPTY,
  FIRST_PLAYER,
  HexEngine,
  NEIGHBOR_OFFSETS,
  PLAYER_GOALS,
  SECOND_PLAYER,
  buildNeighborTable,
  cellName,
  coordsOf,
  countStones,
  createBoard,
  emptyCellCount,
  findWinner,
  findWinningPath,
  getEmptyCells,
  getNeighborTable,
  getNeighbors,
  indexOf,
  isBoardFull,
  isBoardSize,
  isLegalMove,
  isOnEdge,
  isWinningMove,
  oppositePlayer,
  playerForTurn,
  undoStepsForPlayer,
  type Board,
  type BoardSize,
  type Player,
} from './engine';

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

function assertValidPath(board: Board, size: number, player: Player, path: number[]) {
  expect(path.length).toBeGreaterThan(0);
  const goal = PLAYER_GOALS[player];
  expect(isOnEdge(path[0]!, size, goal.start)).toBe(true);
  expect(isOnEdge(path[path.length - 1]!, size, goal.end)).toBe(true);
  expect(new Set(path).size).toBe(path.length);
  for (let index = 0; index < path.length; index += 1) {
    expect(board[path[index]!]).toBe(player);
    if (index > 0) {
      expect(getNeighbors(path[index - 1]!, size)).toContain(path[index]!);
    }
  }
}

function randomFullBoard(size: number, random: () => number): Board {
  const total = size * size;
  const order = Array.from({ length: total }, (_, index) => index);
  for (let i = total - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = order[i]!;
    order[i] = order[j]!;
    order[j] = swap;
  }
  const board = createBoard(size);
  const firstCount = Math.ceil(total / 2);
  order.forEach((cell, position) => {
    board[cell] = position < firstCount ? FIRST_PLAYER : SECOND_PLAYER;
  });
  return board;
}

describe('board metadata and coordinates', () => {
  it('offers 7×7, 9×9 and 11×11 sizes with 9×9 as default', () => {
    expect([...BOARD_SIZES]).toEqual([7, 9, 11]);
    expect(DEFAULT_BOARD_SIZE).toBe(9);
    expect(isBoardSize(7)).toBe(true);
    expect(isBoardSize(9)).toBe(true);
    expect(isBoardSize(11)).toBe(true);
    expect(isBoardSize(8)).toBe(false);
    expect(isBoardSize('9')).toBe(false);
    expect(isBoardSize(null)).toBe(false);
  });

  it('maps axial coordinates to indices and back', () => {
    const size = 9;
    for (let r = 0; r < size; r += 1) {
      for (let q = 0; q < size; q += 1) {
        const index = indexOf(q, r, size);
        expect(index).toBe(r * size + q);
        expect(coordsOf(index, size)).toEqual({ q, r });
      }
    }
    expect(indexOf(-1, 0, size)).toBe(-1);
    expect(indexOf(0, 9, size)).toBe(-1);
    expect(coordsOf(-1, size)).toEqual({ q: -1, r: -1 });
    expect(coordsOf(81, size)).toEqual({ q: -1, r: -1 });
  });

  it('names cells by column letter and row number', () => {
    expect(cellName(0, 9)).toBe('A1');
    expect(cellName(8, 9)).toBe('I1');
    expect(cellName(80, 9)).toBe('I9');
    expect(cellName(indexOf(4, 4, 9), 9)).toBe('E5');
    expect(cellName(indexOf(10, 10, 11), 11)).toBe('K11');
    expect(cellName(-1, 9)).toBe('—');
  });

  it('exposes the six axial neighbour offsets and symmetric adjacency', () => {
    expect(NEIGHBOR_OFFSETS).toEqual([
      [1, 0],
      [1, -1],
      [0, -1],
      [-1, 0],
      [-1, 1],
      [0, 1],
    ]);
    const size = 9;
    const table = buildNeighborTable(size);
    const cached = getNeighborTable(size);
    expect(table).toHaveLength(81);
    expect(cached).toBe(getNeighborTable(size));
    for (let index = 0; index < size * size; index += 1) {
      const neighbors = table[index]!;
      expect(cached[index]).toEqual(neighbors);
      expect(getNeighbors(index, size)).toBe(cached[index]);
      expect(neighbors).not.toContain(index);
      for (const next of neighbors) {
        expect(table[next]).toContain(index);
        expect(neighbors.length).toBeLessThanOrEqual(6);
      }
    }
    // Interior cell has six neighbours; acute rhombus corners have two, obtuse corners three.
    expect(table[indexOf(4, 4, size)]).toHaveLength(6);
    expect(table[indexOf(0, 0, size)]).toHaveLength(2);
    expect(table[indexOf(8, 8, size)]).toHaveLength(2);
    expect(table[indexOf(8, 0, size)]).toHaveLength(3);
    expect(table[indexOf(0, 8, size)]).toHaveLength(3);
    // Edge cells (not corners) have four neighbours.
    expect(table[indexOf(4, 0, size)]).toHaveLength(4);
    expect(table[indexOf(8, 4, size)]).toHaveLength(4);
    expect(getNeighbors(-1, size)).toEqual([]);
    expect(getNeighbors(81, size)).toEqual([]);
  });

  it('does not treat non-neighbouring diagonal cells as adjacent', () => {
    const size = 7;
    // (q, r) and (q + 1, r + 1) are two rows apart diagonally, not neighbours.
    expect(getNeighbors(indexOf(2, 2, size), size)).not.toContain(indexOf(3, 3, size));
    // (q, r) and (q + 1, r - 1) are proper axial neighbours.
    expect(getNeighbors(indexOf(2, 2, size), size)).toContain(indexOf(3, 1, size));
  });

  it('recognises the four board edges', () => {
    const size = 9;
    expect(isOnEdge(indexOf(0, 4, size), size, 'left')).toBe(true);
    expect(isOnEdge(indexOf(8, 4, size), size, 'right')).toBe(true);
    expect(isOnEdge(indexOf(4, 0, size), size, 'top')).toBe(true);
    expect(isOnEdge(indexOf(4, 8, size), size, 'bottom')).toBe(true);
    expect(isOnEdge(indexOf(4, 4, size), size, 'left')).toBe(false);
    expect(isOnEdge(indexOf(0, 0, size), size, 'left')).toBe(true);
    expect(isOnEdge(indexOf(0, 0, size), size, 'top')).toBe(true);
    expect(isOnEdge(indexOf(0, 0, size), size, 'right')).toBe(false);
    expect(isOnEdge(-1, size, 'left')).toBe(false);
    expect(isOnEdge(81, size, 'bottom')).toBe(false);
  });
});

describe('win detection and winning paths', () => {
  const size = 9;

  it('detects player 1 connecting left to right on every row', () => {
    for (let r = 0; r < size; r += 1) {
      const first = Array.from({ length: size }, (_, q) => [q, r] as const);
      const board = boardWith(size, { first });
      const path = findWinningPath(board, size, FIRST_PLAYER);
      expect(path).not.toBeNull();
      assertValidPath(board, size, FIRST_PLAYER, path!);
      expect(path).toHaveLength(size);
      expect(findWinningPath(board, size, SECOND_PLAYER)).toBeNull();
      expect(findWinner(board, size)).toEqual({ winner: FIRST_PLAYER, path });
    }
  });

  it('detects player 2 connecting top to bottom on every column', () => {
    for (let q = 0; q < size; q += 1) {
      const second = Array.from({ length: size }, (_, r) => [q, r] as const);
      const board = boardWith(size, { second });
      const path = findWinningPath(board, size, SECOND_PLAYER);
      expect(path).not.toBeNull();
      assertValidPath(board, size, SECOND_PLAYER, path!);
      expect(path).toHaveLength(size);
      expect(findWinningPath(board, size, FIRST_PLAYER)).toBeNull();
      expect(findWinner(board, size)).toEqual({ winner: SECOND_PLAYER, path });
    }
  });

  it('lets corner cells participate in both adjacent sides', () => {
    // Corner cells belong to both adjacent sides.
    const topLeftFirst = boardWith(size, {
      first: Array.from({ length: size }, (_, q) => [q, 0] as const),
    });
    expect(findWinningPath(topLeftFirst, size, FIRST_PLAYER)).not.toBeNull();
    const topLeftSecond = boardWith(size, {
      second: Array.from({ length: size }, (_, r) => [0, r] as const),
    });
    expect(findWinningPath(topLeftSecond, size, SECOND_PLAYER)).not.toBeNull();
    const bottomRightFirst = boardWith(size, {
      first: Array.from({ length: size }, (_, q) => [q, size - 1] as const),
    });
    expect(findWinningPath(bottomRightFirst, size, FIRST_PLAYER)).not.toBeNull();
    const bottomRightSecond = boardWith(size, {
      second: Array.from({ length: size }, (_, r) => [size - 1, r] as const),
    });
    expect(findWinningPath(bottomRightSecond, size, SECOND_PLAYER)).not.toBeNull();
  });

  it('follows zig-zag connections through all six neighbour directions', () => {
    // Path visits middle cells winding left→right using E, SE, NE, E steps.
    const first: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
      [3, 1],
      [3, 0],
      [4, 0],
      [5, 0],
      [5, 1],
      [6, 1],
      [7, 1],
      [7, 0],
      [8, 0],
    ];
    const board = boardWith(size, { first });
    const path = findWinningPath(board, size, FIRST_PLAYER);
    expect(path).not.toBeNull();
    assertValidPath(board, size, FIRST_PLAYER, path!);
    // A vertical column of first-player stones does not connect left to right.
    const column = boardWith(size, {
      first: Array.from({ length: size }, (_, r) => [4, r] as const),
    });
    expect(findWinningPath(column, size, FIRST_PLAYER)).toBeNull();
    expect(findWinningPath(column, size, SECOND_PLAYER)).toBeNull();
  });

  it('does not connect through gaps or opponent stones', () => {
    const gap = boardWith(size, {
      first: Array.from({ length: size }, (_, q) => [q, 3] as const).filter(([q]) => q !== 4),
    });
    expect(findWinningPath(gap, size, FIRST_PLAYER)).toBeNull();
    const blocked = boardWith(size, {
      first: Array.from({ length: size }, (_, q) => [q, 3] as const),
      second: [[4, 3]],
    });
    expect(findWinningPath(blocked, size, FIRST_PLAYER)).toBeNull();
    expect(findWinningPath(blocked, size, SECOND_PLAYER)).toBeNull();
  });

  it('never treats diagonal (q+1, r+1) stones as connected', () => {
    const board = boardWith(size, {
      // Two stones touching only at a vertex: (0,0) and (1,1) are not neighbours.
      first: [
        [0, 0],
        [1, 1],
      ],
    });
    expect(getNeighbors(indexOf(0, 0, size), size)).not.toContain(indexOf(1, 1, size));
    expect(getNeighbors(indexOf(1, 1, size), size)).not.toContain(indexOf(0, 0, size));
    expect(findWinningPath(board, size, FIRST_PLAYER)).toBeNull();
    // Extending a diagonal chain (0,0), (1,1), ..., (8,8) never connects left to right.
    const diagonal = boardWith(size, {
      first: Array.from({ length: size }, (_, q) => [q, q] as const),
    });
    expect(findWinningPath(diagonal, size, FIRST_PLAYER)).toBeNull();
    // Connecting the diagonal with proper axial neighbours does complete the path.
    const bridged = diagonal.slice();
    for (let q = 0; q < size - 1; q += 1) {
      bridged[indexOf(q + 1, q, size)] = FIRST_PLAYER;
    }
    expect(findWinningPath(bridged, size, FIRST_PLAYER)).not.toBeNull();
  });

  it('agrees with isWinningMove for every empty cell on random positions', () => {
    const random = seededRandom(2024);
    for (let round = 0; round < 6; round += 1) {
      const testSize: BoardSize = round % 2 === 0 ? 7 : 9;
      const board = createBoard(testSize);
      const total = testSize * testSize;
      const stones = Math.floor(total * (0.25 + 0.1 * round));
      for (let placed = 0; placed < stones; placed += 1) {
        let cell = Math.floor(random() * total);
        while (board[cell] !== EMPTY) cell = (cell + 1) % total;
        board[cell] = placed % 2 === 0 ? FIRST_PLAYER : SECOND_PLAYER;
      }
      if (findWinner(board, testSize) !== null) continue;
      for (const [position, cell] of getEmptyCells(board, testSize).entries()) {
        // Only probe a subset on larger boards to keep the test quick.
        if (position % 3 !== 0) continue;
        const target: Player = (cell + position) % 2 === 0 ? FIRST_PLAYER : SECOND_PLAYER;
        const trial = board.slice();
        trial[cell] = target;
        const expected = findWinningPath(trial, testSize, target) !== null;
        expect(isWinningMove(board, testSize, cell, target)).toBe(expected);
      }
      // Occupied and invalid cells are never winning moves.
      expect(isWinningMove(board, testSize, -1, FIRST_PLAYER)).toBe(false);
      expect(isWinningMove(board, testSize, total, FIRST_PLAYER)).toBe(false);
      const occupied = board.findIndex((value) => value !== EMPTY);
      if (occupied >= 0) expect(isWinningMove(board, testSize, occupied, FIRST_PLAYER)).toBe(false);
    }
  });

  it('always finds exactly one winner on a full board (no draws in Hex)', () => {
    const random = seededRandom(77);
    for (const testSize of [7, 9, 11] as const) {
      const rounds = testSize === 7 ? 40 : testSize === 9 ? 16 : 6;
      for (let round = 0; round < rounds; round += 1) {
        const board = randomFullBoard(testSize, random);
        expect(isBoardFull(board, testSize)).toBe(true);
        expect(emptyCellCount(board, testSize)).toBe(0);
        const first = findWinningPath(board, testSize, FIRST_PLAYER);
        const second = findWinningPath(board, testSize, SECOND_PLAYER);
        expect(first !== null || second !== null).toBe(true);
        expect(first !== null && second !== null).toBe(false);
        const winner = findWinner(board, testSize);
        expect(winner).not.toBeNull();
        assertValidPath(board, testSize, winner!.winner, winner!.path);
      }
    }
  });
});

describe('HexEngine state machine', () => {
  it('places alternating stones and rejects illegal moves without mutating state', () => {
    const engine = new HexEngine();
    expect(engine.size).toBe(9);
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.status).toBe('playing');
    expect(engine.lastMove).toBeNull();
    expect(engine.history).toEqual([]);

    const first = engine.place(indexOf(4, 4, 9));
    expect(first).not.toBeNull();
    expect(first!.move).toEqual({ index: indexOf(4, 4, 9), player: FIRST_PLAYER });
    expect(first!.status).toBe('playing');
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.board[indexOf(4, 4, 9)]).toBe(FIRST_PLAYER);

    const before = JSON.stringify({ board: engine.board, history: engine.history });
    expect(engine.place(indexOf(4, 4, 9))).toBeNull();
    expect(engine.place(-1)).toBeNull();
    expect(engine.place(81)).toBeNull();
    expect(engine.place(1.5)).toBeNull();
    expect(engine.place(Number.NaN)).toBeNull();
    expect(JSON.stringify({ board: engine.board, history: engine.history })).toBe(before);
    expect(engine.current).toBe(SECOND_PLAYER);

    const second = engine.place(indexOf(4, 5, 9));
    expect(second!.move.player).toBe(SECOND_PLAYER);
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.history).toHaveLength(2);
    expect(isLegalMove(engine.board, indexOf(4, 4, 9), 9)).toBe(false);
    expect(isLegalMove(engine.board, indexOf(4, 5, 9), 9)).toBe(false);
    expect(isLegalMove(engine.board, indexOf(0, 0, 9), 9)).toBe(true);
    expect(isLegalMove(engine.board, 81, 9)).toBe(false);
  });

  it('ends immediately when player 1 completes left-right and reports the path', () => {
    const engine = new HexEngine(7);
    let outcome = null;
    for (let q = 0; q < 7; q += 1) {
      outcome = engine.place(indexOf(q, 3, 7));
      expect(outcome).not.toBeNull();
      if (q < 6) {
        expect(outcome!.status).toBe('playing');
        const reply = engine.place(indexOf(q, 0, 7));
        expect(reply!.status).toBe('playing');
      }
    }
    expect(outcome!.status).toBe('won');
    expect(outcome!.winner).toBe(FIRST_PLAYER);
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(FIRST_PLAYER);
    expect(engine.winPath).toHaveLength(7);
    assertValidPath(engine.board, 7, FIRST_PLAYER, engine.winPath);
    expect(outcome!.winPath).toEqual(engine.winPath);
    // Further moves and undos are rejected after the game ended.
    expect(engine.place(indexOf(0, 6, 7))).toBeNull();
    expect(engine.canUndoFor(FIRST_PLAYER)).toBe(false);
    expect(engine.undoToBeforeLastMoveOf(FIRST_PLAYER)).toBe(0);
  });

  it('ends when player 2 completes top-bottom', () => {
    const engine = new HexEngine(7);
    // Player 1 builds a column on the left edge (top-bottom, not their left-right goal)
    // while player 2 builds a column on the right edge and connects top to bottom.
    let outcome = engine.place(indexOf(0, 0, 7));
    expect(outcome!.status).toBe('playing');
    for (let r = 0; r < 7; r += 1) {
      outcome = engine.place(indexOf(6, r, 7));
      if (r < 6) {
        expect(outcome!.status).toBe('playing');
        const filler = engine.place(indexOf(0, r + 1, 7));
        expect(filler!.status).toBe('playing');
      }
    }
    expect(outcome!.status).toBe('won');
    expect(outcome!.winner).toBe(SECOND_PLAYER);
    expect(engine.winner).toBe(SECOND_PLAYER);
    expect(engine.winPath).toHaveLength(7);
    assertValidPath(engine.board, 7, SECOND_PLAYER, engine.winPath);
  });

  it('never draws in random games on 7×7 and 9×9 boards', () => {
    const random = seededRandom(31415);
    for (const testSize of [7, 9] as const) {
      for (let game = 0; game < 12; game += 1) {
        const engine = new HexEngine(testSize);
        const total = testSize * testSize;
        let moves = 0;
        while (engine.status === 'playing' && moves < total) {
          const empties = getEmptyCells(engine.board, testSize);
          const move = empties[Math.floor(random() * empties.length)]!;
          const outcome = engine.place(move);
          expect(outcome).not.toBeNull();
          moves += 1;
        }
        expect(engine.status).toBe('won');
        expect(engine.winner === FIRST_PLAYER || engine.winner === SECOND_PLAYER).toBe(true);
        expect(engine.winPath.length).toBeGreaterThan(0);
        assertValidPath(engine.board, testSize, engine.winner!, engine.winPath);
        expect(countStones(engine.board, testSize)).toBe(moves);
        expect(engine.history).toHaveLength(moves);
        // Alternation: P1 has the same number of stones as P2 or one more.
        const firstStones = engine.history.filter((move) => move.player === FIRST_PLAYER).length;
        const secondStones = engine.history.filter((move) => move.player === SECOND_PLAYER).length;
        expect(firstStones === secondStones || firstStones === secondStones + 1).toBe(true);
      }
    }
  });

  it('undoes back to before the human last move, including during the AI turn', () => {
    const engine = new HexEngine(7);
    const human = SECOND_PLAYER;
    const aiOpening = indexOf(3, 3, 7);
    engine.place(aiOpening);
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.canUndoFor(human)).toBe(false);
    expect(engine.undoToBeforeLastMoveOf(human)).toBe(0);

    const humanMove = indexOf(3, 4, 7);
    engine.place(humanMove);
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.canUndoFor(human)).toBe(true);
    // Undo while the AI has not replied yet: only the human stone is removed.
    expect(engine.undoToBeforeLastMoveOf(human)).toBe(1);
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.board[humanMove]).toBe(EMPTY);
    expect(engine.board[aiOpening]).toBe(FIRST_PLAYER);
    expect(engine.lastMove?.index).toBe(aiOpening);
    expect(engine.canUndoFor(human)).toBe(false);

    engine.place(humanMove);
    const aiReply = indexOf(4, 3, 7);
    engine.place(aiReply);
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.history).toHaveLength(3);
    const snapshotBoard = engine.board.slice();
    // Undo after the AI replied: removes the AI reply and the human stone.
    expect(engine.undoToBeforeLastMoveOf(human)).toBe(2);
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.board[humanMove]).toBe(EMPTY);
    expect(engine.board[aiReply]).toBe(EMPTY);
    expect(engine.board[aiOpening]).toBe(FIRST_PLAYER);
    expect(engine.board).toEqual(
      snapshotBoard.map((_, index) => (index === aiOpening ? FIRST_PLAYER : EMPTY)),
    );
    expect(engine.lastMove?.index).toBe(aiOpening);
    expect(engine.status).toBe('playing');
    expect(engine.winPath).toEqual([]);
    expect(engine.winner).toBeNull();
  });

  it('undoes only the human stone when the human moves first and the AI is thinking', () => {
    const engine = new HexEngine(9);
    const human = FIRST_PLAYER;
    expect(engine.canUndoFor(human)).toBe(false);
    const move = indexOf(4, 4, 9);
    engine.place(move);
    expect(engine.current).toBe(SECOND_PLAYER);
    expect(engine.canUndoFor(human)).toBe(true);
    expect(engine.undoToBeforeLastMoveOf(human)).toBe(1);
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.board.every((value) => value === EMPTY)).toBe(true);
    expect(engine.history).toEqual([]);
    expect(engine.lastMove).toBeNull();
    expect(engine.canUndoFor(human)).toBe(false);
  });

  it('can undo multiple rounds of alternating play without corrupting the board', () => {
    const engine = new HexEngine(7);
    const moves = [0, 1, 8, 9, 16, 17];
    moves.forEach((index) => engine.place(index));
    expect(engine.current).toBe(FIRST_PLAYER);
    // Last P1 move was 16 (history index 4); undo removes 16 and 17.
    expect(engine.undoToBeforeLastMoveOf(FIRST_PLAYER)).toBe(2);
    expect(engine.history.map((move) => move.index)).toEqual([0, 1, 8, 9]);
    expect(engine.board[16]).toBe(EMPTY);
    expect(engine.board[17]).toBe(EMPTY);
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.lastMove?.index).toBe(9);
  });

  it('reset switches the board size and clears every field', () => {
    const engine = new HexEngine(7);
    engine.place(0);
    engine.place(1);
    engine.reset(11);
    expect(engine.size).toBe(11);
    expect(engine.board).toHaveLength(121);
    expect(engine.board.every((value) => value === EMPTY)).toBe(true);
    expect(engine.history).toEqual([]);
    expect(engine.lastMove).toBeNull();
    expect(engine.current).toBe(FIRST_PLAYER);
    expect(engine.status).toBe('playing');
    expect(engine.winner).toBeNull();
    expect(engine.winPath).toEqual([]);
    engine.place(indexOf(10, 10, 11));
    expect(engine.board[indexOf(10, 10, 11)]).toBe(FIRST_PLAYER);
  });

  it('exposes helper functions for turn order and undo planning', () => {
    expect(oppositePlayer(FIRST_PLAYER)).toBe(SECOND_PLAYER);
    expect(oppositePlayer(SECOND_PLAYER)).toBe(FIRST_PLAYER);
    expect(playerForTurn(0)).toBe(FIRST_PLAYER);
    expect(playerForTurn(1)).toBe(SECOND_PLAYER);
    expect(playerForTurn(2)).toBe(FIRST_PLAYER);
    expect(
      undoStepsForPlayer(
        [
          { index: 0, player: FIRST_PLAYER },
          { index: 1, player: SECOND_PLAYER },
          { index: 2, player: FIRST_PLAYER },
          { index: 3, player: SECOND_PLAYER },
        ],
        FIRST_PLAYER,
      ),
    ).toBe(2);
    expect(undoStepsForPlayer([{ index: 0, player: FIRST_PLAYER }], SECOND_PLAYER)).toBe(0);
    expect(undoStepsForPlayer([], FIRST_PLAYER)).toBe(0);
  });
});
