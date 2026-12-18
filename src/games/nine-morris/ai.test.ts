import { describe, expect, it } from 'vitest';
import {
  BLACK,
  EMPTY,
  POINT_COUNT,
  applyAction,
  createInitialState,
  createState,
  generateActions,
  type Action,
  type Cell,
  type GameState,
  type Player,
} from './engine';
import {
  DIFFICULTIES,
  chooseAction,
  evaluateState,
  generateTurnOptions,
  isDifficulty,
  type Difficulty,
} from './ai';

function boardOf(pieces: { black?: readonly number[]; white?: readonly number[] }): Cell[] {
  const board = Array<Cell>(POINT_COUNT).fill(EMPTY);
  for (const point of pieces.black ?? []) board[point] = BLACK;
  for (const point of pieces.white ?? []) board[point] = 2;
  return board;
}

function setup(
  pieces: { black?: readonly number[]; white?: readonly number[] },
  options: { turn?: Player; inHand?: Partial<Record<Player, number>> } = {},
): GameState {
  return createState({
    board: boardOf(pieces),
    turn: options.turn ?? 'black',
    inHand: options.inHand ?? { black: 0, white: 0 },
  });
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function actionKey(action: Action): string {
  if (action.type === 'place') return `place:${action.to}`;
  if (action.type === 'move') return `move:${action.from}-${action.to}`;
  return `capture:${action.at}`;
}

function playGame(blackLevel: Difficulty, whiteLevel: Difficulty, seed: number) {
  const random = seededRandom(seed);
  let state = createInitialState();
  let steps = 0;
  while (state.status === 'playing' && steps < 2000) {
    const level = state.turn === 'black' ? blackLevel : whiteLevel;
    const legal = generateActions(state);
    const action = chooseAction(state, level, { random });
    expect(action).not.toBeNull();
    expect(legal.map(actionKey)).toContain(actionKey(action!));
    const result = applyAction(state, action!);
    expect(result).not.toBeNull();
    state = result!.state;
    steps += 1;
  }
  return { state, steps };
}

const LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard'];

describe('difficulty catalogue', () => {
  it('lists the three levels with labels and hints', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...LEVELS]);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('normal')).toBe(true);
    expect(isDifficulty('insane')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
  });
});

describe('legality', () => {
  it('returns null once the game has finished', () => {
    const finished = setup({ black: [9, 11, 13, 15], white: [8, 10, 12, 14] }, { turn: 'white' });
    expect(finished.status).toBe('won');
    for (const level of LEVELS) {
      expect(chooseAction(finished, level)).toBeNull();
    }
  });

  it('always returns a legal action and never mutates the state', () => {
    const positions: GameState[] = [
      createInitialState(),
      setup(
        { black: [0, 1], white: [8, 12, 16, 20] },
        { turn: 'black', inHand: { black: 1, white: 0 } },
      ),
      setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' }),
      setup({ black: [0, 8, 16], white: [2, 4, 10, 12] }, { turn: 'black' }),
      setup({ black: [0, 8, 16, 20], white: [2, 4, 10] }, { turn: 'white' }),
    ];
    // A pending-capture position as well.
    const pending = applyAction(
      setup(
        { black: [0, 1], white: [8, 12, 16, 20] },
        { turn: 'black', inHand: { black: 1, white: 0 } },
      ),
      { type: 'place', to: 2 },
    )!.state;
    positions.push(pending);

    for (const state of positions) {
      const before = JSON.stringify(state);
      const legal = generateActions(state).map(actionKey);
      for (const level of LEVELS) {
        const action = chooseAction(state, level, { random: seededRandom(99) });
        expect(action).not.toBeNull();
        expect(legal).toContain(actionKey(action!));
        expect(JSON.stringify(state)).toBe(before);
      }
    }
  });

  it('returns a capture action while a capture is owed', () => {
    const pending = applyAction(
      setup(
        { black: [0, 1], white: [8, 12, 16, 20] },
        { turn: 'black', inHand: { black: 1, white: 0 } },
      ),
      { type: 'place', to: 2 },
    )!.state;
    expect(pending.pendingCapture).toBe(true);
    for (const level of LEVELS) {
      const action = chooseAction(pending, level, { random: () => 0.4 });
      expect(action?.type).toBe('capture');
    }
  });
});

describe('easy level', () => {
  it('picks uniformly among legal actions with the injected random source', () => {
    const state = createInitialState();
    const legal = generateActions(state);
    expect(actionKey(chooseAction(state, 'easy', { random: () => 0 })!)).toBe(actionKey(legal[0]!));
    expect(actionKey(chooseAction(state, 'easy', { random: () => 0.999 })!)).toBe(
      actionKey(legal[legal.length - 1]!),
    );
    expect(actionKey(chooseAction(state, 'easy', { random: () => 0.5 })!)).toBe(
      actionKey(legal[12]!),
    );
  });

  it('is deterministic for a given random sequence', () => {
    const state = setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    const first = chooseAction(state, 'easy', { random: seededRandom(7) });
    const second = chooseAction(state, 'easy', { random: seededRandom(7) });
    expect(first).toEqual(second);
  });
});

describe('normal level (greedy)', () => {
  it('takes an immediate mill and then a capture', () => {
    const state = setup(
      { black: [0, 1], white: [8, 12, 16, 20] },
      { turn: 'black', inHand: { black: 1, white: 0 } },
    );
    const action = chooseAction(state, 'normal');
    expect(action).toEqual({ type: 'place', to: 2 });
    const pending = applyAction(state, action!)!.state;
    const capture = chooseAction(pending, 'normal');
    expect(capture?.type).toBe('capture');
    expect(applyAction(pending, capture!)).not.toBeNull();
  });

  it('blocks an opponent mill that is about to be completed', () => {
    // Black threatens to place at 2 and complete [0,1,2]; white cannot create a bigger
    // threat in one placement, so the greedy opponent must block at 2.
    const state = setup(
      { black: [0, 1], white: [] },
      { turn: 'white', inHand: { black: 7, white: 9 } },
    );
    expect(chooseAction(state, 'normal')).toEqual({ type: 'place', to: 2 });
  });

  it('is deterministic', () => {
    const state = setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(chooseAction(state, 'normal')).toEqual(chooseAction(state, 'normal'));
  });
});

describe('hard level (alpha-beta)', () => {
  it('finds an immediate winning mill', () => {
    const state = setup(
      { black: [0, 1], white: [8, 9, 16] },
      { turn: 'black', inHand: { black: 1, white: 0 } },
    );
    const action = chooseAction(state, 'hard');
    expect(action).toEqual({ type: 'place', to: 2 });
    const pending = applyAction(state, action!)!.state;
    const capture = chooseAction(pending, 'hard');
    expect(capture?.type).toBe('capture');
    const result = applyAction(pending, capture!)!;
    expect(result.state.status).toBe('won');
    expect(result.state.winner).toBe('black');
  });

  it('blocks an opponent mill that is about to be completed', () => {
    const state = setup(
      { black: [0, 1], white: [] },
      { turn: 'white', inHand: { black: 7, white: 9 } },
    );
    expect(chooseAction(state, 'hard')).toEqual({ type: 'place', to: 2 });
  });

  it('is deterministic for the same position', () => {
    const state = setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(chooseAction(state, 'hard')).toEqual(chooseAction(state, 'hard'));
  });

  it('stays within a bounded time budget on a busy midgame', () => {
    const state = setup(
      { black: [0, 1, 4, 5, 16, 18], white: [8, 9, 12, 14, 20, 22] },
      { turn: 'black' },
    );
    const start = performance.now();
    const action = chooseAction(state, 'hard');
    const elapsed = performance.now() - start;
    expect(action).not.toBeNull();
    expect(elapsed).toBeLessThan(3000);
  });

  it('beats the easy level from both sides in seeded games', () => {
    const asBlack = playGame('hard', 'easy', 1);
    expect(asBlack.state.status).toBe('won');
    expect(asBlack.state.winner).toBe('black');
    const asWhite = playGame('easy', 'hard', 1);
    expect(asWhite.state.status).toBe('won');
    expect(asWhite.state.winner).toBe('white');
  }, 30000);

  it('beats the greedy level in a seeded game', () => {
    const result = playGame('hard', 'normal', 2);
    expect(result.state.status).toBe('won');
    expect(result.state.winner).toBe('black');
  }, 30000);
});

describe('turn options and evaluation', () => {
  it('generates complete turns including every capture choice', () => {
    const state = setup(
      { black: [0, 1], white: [8, 12, 16, 20] },
      { turn: 'black', inHand: { black: 1, white: 0 } },
    );
    const options = generateTurnOptions(state);
    // 18 empty points: 17 plain placements + 4 capture variants for placing at 2.
    expect(options).toHaveLength(17 + 4);
    for (const option of options) {
      if (option.actions[0]?.type === 'place' && option.actions[0].to === 2) {
        expect(option.actions).toHaveLength(2);
        expect(option.actions[1]?.type).toBe('capture');
      } else {
        expect(option.actions).toHaveLength(1);
      }
      expect(option.state.turn).toBe('white');
    }
  });

  it('returns single-action options while a capture is owed', () => {
    const pending = applyAction(
      setup(
        { black: [0, 1], white: [8, 12, 16, 20] },
        { turn: 'black', inHand: { black: 1, white: 0 } },
      ),
      { type: 'place', to: 2 },
    )!.state;
    const options = generateTurnOptions(pending);
    expect(options).toHaveLength(4);
    for (const option of options) {
      expect(option.actions).toHaveLength(1);
      expect(option.actions[0]?.type).toBe('capture');
    }
  });

  it('evaluates positions symmetrically for both sides', () => {
    const state = setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(evaluateState(state, 'black')).toBe(-evaluateState(state, 'white'));
    // White owns more open-mill threats in this position.
    expect(evaluateState(state, 'black')).toBeLessThan(0);
    const ahead = setup({ black: [0, 1, 2], white: [8, 12] }, { turn: 'black' });
    expect(evaluateState(ahead, 'black')).toBeGreaterThan(0);
    expect(evaluateState(ahead, 'black')).toBe(-evaluateState(ahead, 'white'));
  });

  it('scores terminal positions as decisive wins or draws', () => {
    const won = setup({ black: [9, 11, 13, 15], white: [8, 10, 12, 14] }, { turn: 'white' });
    expect(won.status).toBe('won');
    expect(evaluateState(won, 'black')).toBeGreaterThan(100_000);
    expect(evaluateState(won, 'white')).toBeLessThan(-100_000);
    const drawn = createState({ inHand: { black: 0, white: 0 } });
    drawn.status = 'draw';
    expect(evaluateState(drawn, 'black')).toBe(0);
  });
});
