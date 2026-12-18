import { describe, expect, it } from 'vitest';
import {
  NORTH,
  SOUTH,
  createInitialState,
  createState,
  legalMoves,
  simulateMove,
  type BoardState,
  type Winner,
} from './engine';
import {
  DIFFICULTIES,
  chooseMove,
  evaluatePosition,
  isDifficulty,
  landingSlot,
  threatInfo,
  type AiOptions,
  type Difficulty,
} from './ai';

const LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard'];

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

/** Deterministic hard options for tests: node budget only, frozen clock. */
const FROZEN_HARD: AiOptions = {
  depth: 5,
  nodeLimit: 40_000,
  timeLimitMs: 10_000,
  now: () => 0,
};

describe('difficulty catalogue', () => {
  it('lists the three levels with labels and hints', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...LEVELS]);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('expert')).toBe(false);
    expect(isDifficulty(2)).toBe(false);
  });
});

describe('threat analysis helpers', () => {
  it('finds landing slots while skipping the opponent store', () => {
    const initial = createInitialState();
    // South pit 5 with 4 stones: 6 (store), 7, 8, 9.
    expect(landingSlot(initial.ring, 5, SOUTH)).toBe(9);
    // South pit 2 with 4 stones: 3, 4, 5, 6 (own store).
    expect(landingSlot(initial.ring, 2, SOUTH)).toBe(6);
    // North pit ring 12 with 4 stones: 13 (store), 0, 1, 2.
    expect(landingSlot(initial.ring, 12, NORTH)).toBe(2);
    // 13 stones from ring 7 wrap the ring, skip the south store and end on ring 7.
    const wrapped = createState({
      south: [1, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 13],
    });
    expect(landingSlot(wrapped.ring, 7, NORTH)).toBe(7);
  });

  it('detects captures and extra-turn pits', () => {
    const capture = createState({
      south: [0, 0, 1, 0, 0, 1],
      north: [1, 0, 0, 5, 0, 0],
    });
    expect(threatInfo(capture.ring, SOUTH)).toEqual({ bestCapture: 6, extraTurns: 1 });
    expect(threatInfo(capture.ring, NORTH)).toEqual({ bestCapture: 0, extraTurns: 1 });

    const longSow = createState({
      south: [14, 0, 0, 0, 0, 1],
      north: [3, 0, 0, 0, 0, 0],
    });
    // A sow longer than one lap cannot land on an empty pit, so no capture threat.
    expect(threatInfo(longSow.ring, SOUTH).bestCapture).toBe(0);
    expect(threatInfo(longSow.ring, SOUTH).extraTurns).toBe(1);

    const initial = createInitialState();
    expect(threatInfo(initial.ring, SOUTH)).toEqual({ bestCapture: 0, extraTurns: 1 });
    expect(threatInfo(initial.ring, NORTH)).toEqual({ bestCapture: 0, extraTurns: 1 });
  });
});

describe('position evaluation', () => {
  it('scores terminal positions by the winner', () => {
    const southWin = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [0, 0, 0, 0, 0, 0],
      southStore: 30,
      northStore: 18,
    });
    expect(evaluatePosition(southWin, SOUTH)).toBeGreaterThan(50_000);
    expect(evaluatePosition(southWin, NORTH)).toBeLessThan(-50_000);

    const draw = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [0, 0, 0, 0, 0, 0],
      southStore: 24,
      northStore: 24,
    });
    expect(evaluatePosition(draw, SOUTH)).toBe(0);
    expect(evaluatePosition(draw, NORTH)).toBe(0);
  });

  it('is zero-sum for the initial position', () => {
    const initial = createInitialState();
    const southScore = evaluatePosition(initial, SOUTH);
    const northScore = evaluatePosition(initial, NORTH);
    expect(southScore).toBeGreaterThanOrEqual(0);
    expect(northScore).toBe(-southScore);
    expect(Math.abs(southScore)).toBeLessThan(5);
  });

  it('prefers banked stones and flips sign with perspective', () => {
    const ahead = createState({
      south: [2, 2, 2, 2, 2, 2],
      north: [2, 2, 2, 2, 2, 2],
      southStore: 18,
      northStore: 6,
    });
    const southScore = evaluatePosition(ahead, SOUTH);
    const northScore = evaluatePosition(ahead, NORTH);
    expect(southScore).toBeGreaterThan(0);
    expect(northScore).toBeLessThan(0);
    expect(southScore).toBe(-northScore);
  });
});

describe('legality and safety', () => {
  it('returns null when the game is finished', () => {
    const finished = createState({
      south: [0, 0, 0, 0, 0, 0],
      north: [1, 0, 0, 0, 0, 0],
      southStore: 30,
    });
    expect(finished.status).toBe('finished');
    for (const level of LEVELS) expect(chooseMove(finished, level)).toBeNull();
  });

  it('always returns a legal pit and never mutates the state', () => {
    const positions: BoardState[] = [
      createInitialState(),
      createState({ south: [2, 0, 5, 1, 0, 3], north: [1, 2, 0, 4, 0, 2] }),
      createState({ south: [0, 0, 1, 0, 2, 0], north: [3, 1, 0, 0, 2, 1], current: NORTH }),
      createState({ south: [0, 0, 0, 1, 0, 2], north: [1, 0, 0, 0, 0, 3] }),
    ];
    for (const state of positions) {
      const before = snapshot(state);
      const legal = legalMoves(state);
      for (const level of LEVELS) {
        const options: AiOptions =
          level === 'hard' ? { ...FROZEN_HARD, random: () => 0.3 } : { random: () => 0.3 };
        const pit = chooseMove(state, level, options);
        expect(pit).not.toBeNull();
        expect(legal).toContain(pit);
        expect(state).toEqual(before);
      }
    }
  });
});

describe('easy level', () => {
  it('picks uniformly at random when the roll is low', () => {
    const state = createInitialState();
    expect(chooseMove(state, 'easy', { random: () => 0 })).toBe(0);
    // 0.2 < 0.4 -> random pick using the same value -> floor(0.2 * 6) = 1.
    expect(chooseMove(state, 'easy', { random: () => 0.2 })).toBe(1);
    const sequence = [0.1, 0.9];
    let index = 0;
    const random = () => sequence[Math.min(index++, sequence.length - 1)]!;
    // 0.1 < 0.4 -> random pick using the next value 0.9 -> floor(0.9 * 6) = 5.
    expect(chooseMove(state, 'easy', { random })).toBe(5);
  });

  it('greedily takes an extra turn when the roll is high', () => {
    // Only pit 5 lands in the store with one stone each.
    const state = createState({
      south: [1, 1, 1, 1, 1, 1],
      north: [1, 1, 1, 1, 1, 1],
    });
    expect(chooseMove(state, 'easy', { random: () => 0.999 })).toBe(5);
  });

  it('greedily takes a big capture when the roll is high', () => {
    const state = createState({
      south: [0, 0, 1, 0, 0, 4],
      north: [1, 0, 0, 5, 0, 0],
    });
    expect(chooseMove(state, 'easy', { random: () => 0.999 })).toBe(2);
  });

  it('is deterministic for a given random source', () => {
    const state = createState({ south: [2, 0, 5, 1, 0, 3], north: [1, 2, 0, 4, 0, 2] });
    const first = chooseMove(state, 'easy', { random: seededRandom(7) });
    const second = chooseMove(state, 'easy', { random: seededRandom(7) });
    expect(second).toBe(first);
  });
});

describe('normal level', () => {
  it('prefers an extra-turn move over passing the turn', () => {
    const state = createState({
      south: [1, 0, 0, 0, 0, 1],
      north: [1, 0, 0, 0, 0, 1],
    });
    expect(chooseMove(state, 'normal')).toBe(5);
  });

  it('prefers a capture over a quiet extra turn', () => {
    const state = createState({
      south: [0, 0, 1, 0, 0, 1],
      north: [1, 0, 0, 5, 0, 0],
    });
    expect(chooseMove(state, 'normal')).toBe(2);
  });

  it('avoids gifting a big capture to the opponent', () => {
    // Moving pit 4 (column 5) fills the south pit opposite the north pit that holds
    // 8 stones, which lets north land on ring 7 and capture 6. Moving pit 5 (column 6)
    // drops a stone on ring 7 so north can no longer capture there.
    const state = createState({
      south: [1, 0, 0, 0, 1, 4],
      north: [8, 0, 0, 0, 0, 0],
    });
    expect(chooseMove(state, 'normal')).toBe(5);
  });

  it('is deterministic', () => {
    const state = createInitialState();
    const first = chooseMove(state, 'normal');
    expect(first).not.toBeNull();
    for (let run = 0; run < 5; run += 1) {
      expect(chooseMove(state, 'normal')).toBe(first);
    }
  });
});

describe('hard level', () => {
  it('finds the winning capture that the easy random pick misses', () => {
    // South pit 4 (ring 4) drops into empty ring 5 and captures north ring 7 (5 stones),
    // emptying north's pits and winning the game.
    const state = createState({
      south: [1, 1, 0, 0, 1, 0],
      north: [0, 0, 0, 0, 0, 5],
    });
    const easy = chooseMove(state, 'easy', { random: () => 0 });
    expect(easy).toBe(0);
    expect(chooseMove(state, 'hard', FROZEN_HARD)).toBe(4);
    expect(chooseMove(state, 'normal')).toBe(4);
  });

  it('is deterministic with a frozen clock', () => {
    const state = createInitialState();
    const first = chooseMove(state, 'hard', { ...FROZEN_HARD, depth: 4 });
    expect(first).not.toBeNull();
    expect(legalMoves(state)).toContain(first);
    for (let run = 0; run < 2; run += 1) {
      expect(chooseMove(state, 'hard', { ...FROZEN_HARD, depth: 4 })).toBe(first);
    }
  });

  it('falls back to a legal move when the budget is exhausted', () => {
    const state = createInitialState();
    expect(legalMoves(state)).toContain(chooseMove(state, 'hard', { nodeLimit: 1 }));
    expect(legalMoves(state)).toContain(
      chooseMove(state, 'hard', { nodeLimit: 1, timeLimitMs: 0, depth: 1 }),
    );
    expect(legalMoves(state)).toContain(
      chooseMove(state, 'hard', { nodeLimit: 5, timeLimitMs: 10_000, now: () => 0 }),
    );
  });

  it('stops early when the clock runs past the deadline', () => {
    let clock = 0;
    const now = () => {
      clock += 25;
      return clock;
    };
    const state = createState({
      south: [2, 0, 5, 1, 0, 3],
      north: [1, 2, 0, 4, 0, 2],
    });
    const before = snapshot(state);
    const pit = chooseMove(state, 'hard', { depth: 8, timeLimitMs: 100, now });
    expect(legalMoves(state)).toContain(pit);
    expect(state).toEqual(before);
    expect(clock).toBeLessThan(2_000);
  });

  it('beats the easy level in a full self-play game', () => {
    let state = createInitialState();
    const random = seededRandom(20261218);
    let plies = 0;
    while (state.status === 'playing') {
      const difficulty: Difficulty = state.current === SOUTH ? 'hard' : 'easy';
      const options: AiOptions =
        difficulty === 'hard' ? { ...FROZEN_HARD, depth: 4, nodeLimit: 20_000 } : { random };
      const pit = chooseMove(state, difficulty, options);
      expect(pit).not.toBeNull();
      const result = simulateMove(state, pit!);
      expect(result).not.toBeNull();
      state = result!.state;
      plies += 1;
      expect(plies).toBeLessThan(300);
    }
    const winner: Winner = state.winner!;
    expect(winner).toBe(SOUTH);
  });

  it('beats the normal level as first player in a full self-play game', () => {
    let state = createInitialState();
    let plies = 0;
    while (state.status === 'playing') {
      const difficulty: Difficulty = state.current === SOUTH ? 'hard' : 'normal';
      const options: AiOptions =
        difficulty === 'hard'
          ? { depth: 6, nodeLimit: 30_000, timeLimitMs: 10_000, now: () => 0 }
          : {};
      const pit = chooseMove(state, difficulty, options);
      expect(pit).not.toBeNull();
      const result = simulateMove(state, pit!);
      expect(result).not.toBeNull();
      state = result!.state;
      plies += 1;
      expect(plies).toBeLessThan(300);
    }
    expect(state.winner).toBe(SOUTH);
  });
});
