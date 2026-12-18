import { describe, expect, it } from 'vitest';
import {
  INITIAL_STONES,
  NORTH,
  NORTH_PITS,
  NORTH_STORE,
  PITS_PER_SIDE,
  RING_SIZE,
  SOUTH,
  SOUTH_PITS,
  SOUTH_STORE,
  TOTAL_STONES,
  applyMove,
  countPitStones,
  createInitialState,
  createState,
  getOpponent,
  isLegalMove,
  legalMoves,
  oppositePit,
  pitColumn,
  pitOwner,
  pitRing,
  simulateMove,
  storeOf,
  totalStones,
  type BoardState,
} from './engine';

function snapshot(state: BoardState): BoardState {
  return { ...state, ring: [...state.ring] };
}

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('initial position and helpers', () => {
  it('starts with 4 stones in each of the 12 pits and empty stores', () => {
    const state = createInitialState();
    expect(state.ring).toHaveLength(RING_SIZE);
    expect(state.current).toBe(SOUTH);
    expect(state.status).toBe('playing');
    expect(state.winner).toBeNull();
    for (const pit of SOUTH_PITS) expect(state.ring[pit]).toBe(INITIAL_STONES);
    for (const pit of NORTH_PITS) expect(state.ring[pit]).toBe(INITIAL_STONES);
    expect(state.ring[SOUTH_STORE]).toBe(0);
    expect(state.ring[NORTH_STORE]).toBe(0);
    expect(totalStones(state)).toBe(TOTAL_STONES);
    expect(TOTAL_STONES).toBe(48);
  });

  it('maps players, stores and pits consistently', () => {
    expect(getOpponent(SOUTH)).toBe(NORTH);
    expect(getOpponent(NORTH)).toBe(SOUTH);
    expect(storeOf(SOUTH)).toBe(SOUTH_STORE);
    expect(storeOf(NORTH)).toBe(NORTH_STORE);
    expect(PITS_PER_SIDE).toBe(6);

    for (let column = 1; column <= PITS_PER_SIDE; column += 1) {
      const southRing = pitRing(SOUTH, column);
      const northRing = pitRing(NORTH, column);
      expect(pitColumn(southRing)).toBe(column);
      expect(pitColumn(northRing)).toBe(column);
      expect(pitOwner(southRing)).toBe(SOUTH);
      expect(pitOwner(northRing)).toBe(NORTH);
      // Opposite pits sit in the same screen column across the board.
      expect(pitColumn(oppositePit(southRing)!)).toBe(column);
      expect(oppositePit(oppositePit(southRing)!)).toBe(southRing);
      expect(oppositePit(northRing)).toBe(12 - northRing);
    }
    expect(pitOwner(SOUTH_STORE)).toBeNull();
    expect(pitOwner(NORTH_STORE)).toBeNull();
    expect(pitColumn(SOUTH_STORE)).toBeNull();
    expect(oppositePit(SOUTH_STORE)).toBeNull();
    expect(oppositePit(99)).toBeNull();
    expect(pitOwner(6)).toBeNull();
    expect(pitOwner(13)).toBeNull();
    expect(pitOwner(-1)).toBeNull();
    expect(pitOwner(1.5)).toBeNull();
  });

  it('builds custom positions from left-to-right rows', () => {
    const state = createState({
      south: [1, 2, 3, 4, 5, 6],
      north: [6, 5, 4, 3, 2, 1],
      southStore: 7,
      northStore: 8,
      current: NORTH,
    });
    expect(state.ring.slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(state.ring[12]).toBe(6);
    expect(state.ring[11]).toBe(5);
    expect(state.ring[7]).toBe(1);
    expect(state.ring[SOUTH_STORE]).toBe(7);
    expect(state.ring[NORTH_STORE]).toBe(8);
    expect(state.current).toBe(NORTH);
    expect(state.status).toBe('playing');
  });

  it('cleans invalid counts and finishes positions with an empty side', () => {
    const cleaned = createState({
      south: [Number.NaN, -3, 2.9, Number.POSITIVE_INFINITY, 0, 1],
      north: [1, 0, 0, 0, 0, 0],
    });
    expect(cleaned.ring[0]).toBe(0);
    expect(cleaned.ring[1]).toBe(0);
    expect(cleaned.ring[2]).toBe(2);
    expect(cleaned.ring[3]).toBe(0);
    expect(cleaned.ring[5]).toBe(1);
    expect(cleaned.status).toBe('playing');

    const finished = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [1, 1, 1, 0, 0, 0],
      southStore: 2,
      northStore: 5,
    });
    expect(finished.status).toBe('finished');
    expect(finished.winner).toBe(NORTH);
    expect(finished.ring[NORTH_STORE]).toBe(8);
    expect(finished.ring[SOUTH_STORE]).toBe(2);
    expect(countPitStones(finished.ring, NORTH)).toBe(0);
  });
});

describe('legal moves', () => {
  it('lists every non-empty own pit and nothing else', () => {
    const initial = createInitialState();
    expect(legalMoves(initial)).toEqual([0, 1, 2, 3, 4, 5]);

    const northTurn = createState({
      south: [1, 0, 0, 0, 0, 0],
      north: [1, 0, 2, 0, 3, 0],
      current: NORTH,
    });
    // North screen row [1,0,2,0,3,0] maps to ring 12=1, ring 10=2, ring 8=3.
    expect(legalMoves(northTurn)).toEqual([8, 10, 12]);
    expect(isLegalMove(northTurn, 8)).toBe(true);
    expect(isLegalMove(northTurn, 7)).toBe(false);
    expect(isLegalMove(northTurn, 0)).toBe(false);
    expect(isLegalMove(northTurn, NORTH_STORE)).toBe(false);
  });

  it('has no legal moves once the game is finished', () => {
    const finished = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 0],
      southStore: 20,
    });
    expect(finished.status).toBe('finished');
    expect(legalMoves(finished)).toEqual([]);
    expect(isLegalMove(finished, 7)).toBe(false);
  });
});

describe('sowing', () => {
  it('sows south stones counter-clockwise and skips nothing before the store', () => {
    const state = createState({
      south: [1, 0, 0, 0, 0, 4],
      north: [4, 4, 4, 4, 4, 4],
    });
    const result = simulateMove(state, 5)!;
    expect(result).not.toBeNull();
    expect(result.stones).toBe(4);
    expect(result.steps.map((step) => step.ringIndex)).toEqual([6, 7, 8, 9]);
    expect(result.steps[0]!.isStore).toBe(true);
    expect(result.steps.slice(1).every((step) => !step.isStore)).toBe(true);
    expect(result.landedInStore).toBe(false);
    expect(result.extraTurn).toBe(false);
    expect(result.capturedStones).toBe(0);
    expect(result.capturedOpponentPit).toBeNull();
    expect(result.state.ring[SOUTH_STORE]).toBe(1);
    expect(result.state.ring[7]).toBe(5);
    expect(result.state.ring[8]).toBe(5);
    expect(result.state.ring[9]).toBe(5);
    expect(result.state.ring[NORTH_STORE]).toBe(0);
    expect(result.state.current).toBe(NORTH);
    expect(result.state.status).toBe('playing');
    expect(totalStones(result.state)).toBe(totalStones(state));
  });

  it('skips the opponent store while sowing and keeps all stones', () => {
    const state = createState({
      south: [1, 0, 1, 0, 0, 10],
      north: [1, 1, 1, 1, 1, 1],
      northStore: 2,
    });
    const result = simulateMove(state, 5)!;
    // 6 (own store), 7..12, skip 13 (north store), 0, 1, 2
    expect(result.steps.map((step) => step.ringIndex)).toEqual([6, 7, 8, 9, 10, 11, 12, 0, 1, 2]);
    expect(result.steps.some((step) => step.ringIndex === NORTH_STORE)).toBe(false);
    expect(result.state.ring[NORTH_STORE]).toBe(2);
    expect(result.state.ring[SOUTH_STORE]).toBe(1);
    expect(result.state.ring[0]).toBe(2);
    expect(result.state.ring[1]).toBe(1);
    expect(result.state.ring[2]).toBe(2);
    expect(result.capturedStones).toBe(0);
    expect(result.state.current).toBe(NORTH);
    expect(totalStones(result.state)).toBe(totalStones(state));
  });

  it('sows north stones counter-clockwise and skips the south store', () => {
    const state = createState({
      south: [1, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 13],
      current: NORTH,
    });
    // North pit ring 7 (rightmost column, 13 stones) wraps around the ring and
    // skips the south store at ring 6.
    const result = simulateMove(state, 7)!;
    expect(result.steps).toHaveLength(13);
    expect(result.steps.map((step) => step.ringIndex)).toEqual([
      8, 9, 10, 11, 12, 13, 0, 1, 2, 3, 4, 5, 7,
    ]);
    expect(result.steps.some((step) => step.ringIndex === SOUTH_STORE)).toBe(false);
    expect(result.steps[5]!.ringIndex).toBe(NORTH_STORE);
    expect(result.steps[5]!.isStore).toBe(true);
    // The last stone returns to the emptied origin pit and captures the opposite
    // south pit, which received a stone earlier in this same sow.
    expect(result.capturedStones).toBe(2);
    expect(result.capturedOpponentPit).toBe(5);
    expect(result.state.ring[7]).toBe(0);
    expect(result.state.ring[5]).toBe(0);
    expect(result.state.ring[NORTH_STORE]).toBe(3);
    expect(result.state.ring[SOUTH_STORE]).toBe(0);
    expect(result.state.current).toBe(SOUTH);
  });

  it('moves first from the north leftmost pit into the north store', () => {
    const state = createState({
      south: [2, 0, 0, 0, 0, 0],
      north: [4, 0, 0, 0, 0, 1],
      current: NORTH,
    });
    const result = simulateMove(state, 12)!;
    expect(result.steps.map((step) => step.ringIndex)).toEqual([13, 0, 1, 2]);
    expect(result.state.ring[NORTH_STORE]).toBe(1);
    expect(result.state.ring[0]).toBe(3);
    expect(result.state.current).toBe(SOUTH);
    expect(result.extraTurn).toBe(false);
  });

  it('never mutates the input state', () => {
    const state = createState({
      south: [2, 0, 3, 0, 1, 4],
      north: [1, 2, 0, 3, 0, 2],
    });
    const before = snapshot(state);
    const result = simulateMove(state, 2)!;
    expect(state).toEqual(before);
    expect(result.state).not.toBe(state);
    expect(result.state.ring).not.toBe(state.ring);
    expect(applyMove(state, 2)).toEqual({
      player: result.player,
      pit: result.pit,
      stones: result.stones,
      extraTurn: result.extraTurn,
      capturedStones: result.capturedStones,
      capturedOpponentPit: result.capturedOpponentPit,
      landedInStore: result.landedInStore,
      state: result.state,
    });
  });

  it('is deterministic for the same state and pit', () => {
    const state = createState({
      south: [3, 0, 2, 1, 0, 5],
      north: [0, 2, 1, 0, 4, 0],
    });
    const first = simulateMove(state, 5)!;
    const second = simulateMove(state, 5)!;
    expect(second).toEqual(first);
  });
});

describe('extra turn', () => {
  it('grants another turn when the last stone lands in the own store', () => {
    const south = createState({
      south: [0, 0, 0, 0, 1, 1],
      north: [1, 0, 0, 0, 0, 0],
    });
    const southResult = simulateMove(south, 5)!;
    expect(southResult.landedInStore).toBe(true);
    expect(southResult.extraTurn).toBe(true);
    expect(southResult.state.current).toBe(SOUTH);
    expect(southResult.state.status).toBe('playing');
    expect(southResult.state.ring[SOUTH_STORE]).toBe(1);

    const north = createState({
      south: [1, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 1],
      current: NORTH,
    });
    const northResult = simulateMove(north, 12)!;
    expect(northResult.landedInStore).toBe(true);
    expect(northResult.extraTurn).toBe(true);
    expect(northResult.state.current).toBe(NORTH);
    expect(northResult.state.ring[NORTH_STORE]).toBe(1);
  });

  it('does not grant an extra turn when the last stone lands in an opponent pit', () => {
    const state = createState({
      south: [0, 0, 0, 0, 1, 2],
      north: [1, 0, 0, 0, 0, 1],
    });
    const result = simulateMove(state, 5)!;
    expect(result.steps.map((step) => step.ringIndex)).toEqual([6, 7]);
    expect(result.landedInStore).toBe(false);
    expect(result.extraTurn).toBe(false);
    expect(result.state.current).toBe(NORTH);
    expect(result.state.ring[7]).toBe(2);
    expect(result.state.ring[SOUTH_STORE]).toBe(1);
  });

  it('passes the turn when the last stone lands in another own pit', () => {
    const state = createState({
      south: [4, 4, 4, 4, 4, 4],
      north: [4, 4, 4, 4, 4, 4],
    });
    const result = simulateMove(state, 0)!;
    expect(result.steps.map((step) => step.ringIndex)).toEqual([1, 2, 3, 4]);
    expect(result.extraTurn).toBe(false);
    expect(result.state.current).toBe(NORTH);
    expect(result.state.ring[4]).toBe(5);
  });
});

describe('captures', () => {
  it('captures the landing stone and the opposite pit when landing in an empty own pit', () => {
    const state = createState({
      south: [0, 0, 1, 0, 0, 1],
      north: [1, 0, 0, 5, 0, 0],
    });
    const result = simulateMove(state, 2)!;
    expect(result.steps.map((step) => step.ringIndex)).toEqual([3]);
    expect(result.capturedStones).toBe(6);
    expect(result.capturedOpponentPit).toBe(9);
    expect(result.state.ring[2]).toBe(0);
    expect(result.state.ring[3]).toBe(0);
    expect(result.state.ring[9]).toBe(0);
    expect(result.state.ring[SOUTH_STORE]).toBe(6);
    expect(result.state.ring[5]).toBe(1);
    expect(result.state.status).toBe('playing');
    expect(result.state.current).toBe(NORTH);
    expect(result.extraTurn).toBe(false);
    expect(totalStones(result.state)).toBe(totalStones(state));
  });

  it('captures for the north side across the board', () => {
    // North ring 10 (screen column 3) has 1 stone -> lands on ring 11 (column 2),
    // which is empty; the opposite south pit ring 1 (column 2) holds 4 stones.
    const state = createState({
      south: [0, 4, 0, 0, 0, 1],
      north: [0, 0, 1, 0, 0, 1],
      current: NORTH,
    });
    expect(oppositePit(11)).toBe(1);
    const result = simulateMove(state, 10)!;
    expect(result.steps.map((step) => step.ringIndex)).toEqual([11]);
    expect(result.capturedStones).toBe(5);
    expect(result.capturedOpponentPit).toBe(1);
    expect(result.state.ring[NORTH_STORE]).toBe(5);
    expect(result.state.ring[1]).toBe(0);
    expect(result.state.ring[11]).toBe(0);
    expect(result.state.status).toBe('playing');
    expect(result.state.current).toBe(SOUTH);
  });

  it('does not capture when the opposite pit is empty', () => {
    const state = createState({
      south: [0, 0, 1, 0, 0, 1],
      north: [1, 0, 0, 0, 0, 0],
    });
    const result = simulateMove(state, 2)!;
    expect(result.capturedStones).toBe(0);
    expect(result.capturedOpponentPit).toBeNull();
    expect(result.state.ring[3]).toBe(1);
    expect(result.state.ring[SOUTH_STORE]).toBe(0);
  });

  it('does not capture when the landing pit was not empty', () => {
    const state = createState({
      south: [0, 0, 1, 2, 0, 1],
      north: [0, 0, 0, 5, 0, 0],
    });
    const result = simulateMove(state, 2)!;
    expect(result.capturedStones).toBe(0);
    expect(result.state.ring[3]).toBe(3);
    expect(result.state.ring[9]).toBe(5);
    expect(result.state.ring[SOUTH_STORE]).toBe(0);
  });

  it('does not capture when the last stone lands in an opponent pit', () => {
    const state = createState({
      south: [0, 0, 0, 0, 1, 2],
      north: [1, 0, 0, 0, 0, 1],
    });
    const result = simulateMove(state, 5)!;
    expect(result.capturedStones).toBe(0);
    expect(result.state.ring[7]).toBe(2);
    expect(result.state.ring[SOUTH_STORE]).toBe(1);
  });

  it('captures when a full lap lands back in the emptied origin pit', () => {
    const state = createState({
      south: [13, 0, 0, 0, 0, 1],
      north: [3, 0, 0, 0, 0, 0],
    });
    const result = simulateMove(state, 0)!;
    expect(result.steps).toHaveLength(13);
    expect(result.steps[12]!.ringIndex).toBe(0);
    expect(result.steps.some((step) => step.ringIndex === NORTH_STORE)).toBe(false);
    // The 12th stone lands in north ring 12, so the capture is 1 + (3 + 1) = 5.
    expect(result.capturedStones).toBe(5);
    expect(result.capturedOpponentPit).toBe(12);
    expect(result.state.ring[0]).toBe(0);
    expect(result.state.ring[12]).toBe(0);
    // One stone was banked on the way around, plus the capture of 1 + 4 stones.
    expect(result.state.ring[SOUTH_STORE]).toBe(6);
    // Pit 5 started with one stone and received another on the way around.
    expect(result.state.ring[5]).toBe(2);
    expect(result.state.status).toBe('playing');
  });

  it('does not capture after more than one full lap leaves the landing pit occupied', () => {
    const state = createState({
      south: [14, 0, 0, 0, 0, 1],
      north: [3, 0, 0, 0, 0, 0],
    });
    const result = simulateMove(state, 0)!;
    // 14 stones: the second lap lands on ring 1 which already received a stone.
    expect(result.steps[13]!.ringIndex).toBe(1);
    expect(result.capturedStones).toBe(0);
    expect(result.state.ring[1]).toBeGreaterThan(1);
    expect(result.state.ring[12]).toBe(4);
  });
});

describe('game end and settlement', () => {
  it('sweeps remaining stones and ends when the mover empties their pits', () => {
    const state = createState({
      south: [0, 0, 0, 0, 0, 1],
      north: [2, 1, 1, 1, 1, 1],
      southStore: 10,
      northStore: 5,
    });
    const result = simulateMove(state, 5)!;
    expect(result.landedInStore).toBe(true);
    expect(result.extraTurn).toBe(false);
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe(NORTH);
    expect(result.state.current).toBe(SOUTH);
    expect(result.state.ring[SOUTH_STORE]).toBe(11);
    expect(result.state.ring[NORTH_STORE]).toBe(12);
    expect(countPitStones(result.state.ring, SOUTH)).toBe(0);
    expect(countPitStones(result.state.ring, NORTH)).toBe(0);
    expect(totalStones(result.state)).toBe(totalStones(state));
    expect(legalMoves(result.state)).toEqual([]);
    expect(simulateMove(result.state, 5)).toBeNull();
  });

  it('declares a draw when both stores end equal', () => {
    const state = createState({
      south: [0, 0, 0, 0, 0, 1],
      north: [1, 1, 1, 1, 1, 1],
      southStore: 10,
      northStore: 5,
    });
    const result = simulateMove(state, 5)!;
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe('draw');
    expect(result.state.ring[SOUTH_STORE]).toBe(11);
    expect(result.state.ring[NORTH_STORE]).toBe(11);
  });

  it('declares the south player the winner when their store is larger', () => {
    const state = createState({
      south: [0, 0, 0, 0, 0, 1],
      north: [1, 1, 1, 1, 1, 1],
      southStore: 20,
      northStore: 5,
    });
    const result = simulateMove(state, 5)!;
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe(SOUTH);
    expect(result.state.ring[SOUTH_STORE]).toBe(21);
    expect(result.state.ring[NORTH_STORE]).toBe(11);
  });

  it('ends immediately when a capture empties the opponent pits', () => {
    const state = createState({
      south: [0, 0, 1, 0, 0, 5],
      north: [0, 0, 0, 3, 0, 0],
    });
    const result = simulateMove(state, 2)!;
    expect(result.capturedStones).toBe(4);
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe(SOUTH);
    expect(result.state.ring[SOUTH_STORE]).toBe(9);
    expect(result.state.ring[NORTH_STORE]).toBe(0);
    expect(result.state.ring[5]).toBe(0);
  });
});

describe('illegal moves', () => {
  it('rejects opponent pits, empty pits, stores and finished games', () => {
    const state = createState({
      south: [0, 2, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 0],
    });
    expect(simulateMove(state, 0)).toBeNull(); // empty own pit
    expect(simulateMove(state, 7)).toBeNull(); // opponent pit
    expect(simulateMove(state, 12)).toBeNull(); // opponent pit
    expect(simulateMove(state, SOUTH_STORE)).toBeNull();
    expect(simulateMove(state, NORTH_STORE)).toBeNull();
    expect(simulateMove(state, -1)).toBeNull();
    expect(simulateMove(state, 14)).toBeNull();
    expect(simulateMove(state, 1.5)).toBeNull();
    expect(applyMove(state, 0)).toBeNull();
    expect(applyMove(state, 7)).toBeNull();

    const finished = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 0],
      southStore: 30,
    });
    expect(simulateMove(finished, 7)).toBeNull();
    expect(applyMove(finished, 7)).toBeNull();
  });
});

describe('random playouts', () => {
  it('conserves stones, only fills stores and always finishes', () => {
    const random = seededRandom(20261218);
    for (let game = 0; game < 40; game += 1) {
      let state = createInitialState();
      let moves = 0;
      while (state.status === 'playing') {
        const legal = legalMoves(state);
        expect(legal.length).toBeGreaterThan(0);
        const pit = legal[Math.floor(random() * legal.length)]!;
        const result = simulateMove(state, pit);
        expect(result).not.toBeNull();
        const storeBeforeSouth = state.ring[SOUTH_STORE]!;
        const storeBeforeNorth = state.ring[NORTH_STORE]!;
        const next = result!.state;
        expect(totalStones(next)).toBe(TOTAL_STONES);
        expect(next.ring[SOUTH_STORE]!).toBeGreaterThanOrEqual(storeBeforeSouth);
        expect(next.ring[NORTH_STORE]!).toBeGreaterThanOrEqual(storeBeforeNorth);
        if (next.status === 'playing') {
          expect(result!.extraTurn).toBe(next.current === result!.player);
          if (result!.extraTurn) expect(next.current).toBe(result!.player);
        }
        state = next;
        moves += 1;
        expect(moves).toBeLessThan(400);
      }
      expect(state.status).toBe('finished');
      expect(state.ring[SOUTH_STORE]! + state.ring[NORTH_STORE]!).toBe(TOTAL_STONES);
      expect(countPitStones(state.ring, SOUTH)).toBe(0);
      expect(countPitStones(state.ring, NORTH)).toBe(0);
      const expected =
        state.ring[SOUTH_STORE] === state.ring[NORTH_STORE]
          ? 'draw'
          : state.ring[SOUTH_STORE]! > state.ring[NORTH_STORE]!
            ? SOUTH
            : NORTH;
      expect(state.winner).toBe(expected);
      expect(legalMoves(state)).toEqual([]);
    }
  });
});
