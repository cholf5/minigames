import { describe, expect, it } from 'vitest';
import {
  DIFFICULTIES,
  DIFFICULTY_IDS,
  chooseAction,
  chooseMove,
  difficultyLabel,
  isDifficulty,
  scoreHard,
  scoreNormal,
} from './ai';
import {
  TILE_COUNT,
  applyDraw,
  applyPass,
  applyPlay,
  createDeck,
  createGame,
  legalMoves,
  makeTile,
  setupGame,
  type GameState,
  type PlacedTile,
  type Tile,
} from './engine';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function tile(id: string): Tile {
  const [a, b] = id.split('-').map(Number);
  return makeTile(a!, b!);
}

function tiles(...ids: string[]): Tile[] {
  return ids.map(tile);
}

function placed(id: string, left: number, right: number): PlacedTile {
  return { tile: tile(id), left, right, side: 'start', by: 'player' };
}

describe('difficulty catalogue', () => {
  it('exposes three valid difficulty levels with labels and hints', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES).toHaveLength(3);
    for (const item of DIFFICULTIES) {
      expect(isDifficulty(item.id)).toBe(true);
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('insane')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
    expect(isDifficulty(1)).toBe(false);
    expect(difficultyLabel('easy')).toBe('简单');
    expect(difficultyLabel('hard')).toBe('困难');
  });
});

describe('easy level', () => {
  const state = setupGame({
    playerHand: tiles('0-0'),
    aiHand: tiles('5-4', '3-1', '2-2'),
    chain: [placed('3-5', 3, 5)],
    current: 'ai',
  });

  it('picks legal moves by the injected random source', () => {
    const moves = legalMoves(state, 'ai');
    expect(moves).toEqual([
      { tileId: '4-5', side: 'right' },
      { tileId: '1-3', side: 'left' },
    ]);
    expect(chooseMove(state, 'ai', 'easy', { random: () => 0 })).toEqual({
      tileId: '4-5',
      side: 'right',
    });
    expect(chooseMove(state, 'ai', 'easy', { random: () => 0.99 })).toEqual({
      tileId: '1-3',
      side: 'left',
    });
    expect(chooseMove(state, 'ai', 'easy', { random: () => 1 })).toEqual({
      tileId: '1-3',
      side: 'left',
    });
  });

  it('is deterministic for the same random source and varies across values', () => {
    const rngA = seededRng(123);
    const rngB = seededRng(123);
    for (let round = 0; round < 5; round += 1) {
      expect(chooseMove(state, 'ai', 'easy', { random: rngA })).toEqual(
        chooseMove(state, 'ai', 'easy', { random: rngB }),
      );
    }
    const seen = new Set<string>();
    for (let step = 0; step < 20; step += 1) {
      const move = chooseMove(state, 'ai', 'easy', { random: () => step / 20 });
      expect(move).not.toBeNull();
      seen.add(`${move!.tileId}:${move!.side}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('returns null when there is no legal play or the round is over', () => {
    const stuck = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('2-2'),
      boneyard: tiles('3-3'),
      chain: [placed('1-6', 1, 6)],
      current: 'ai',
    });
    expect(chooseMove(stuck, 'ai', 'easy')).toBeNull();
    expect(chooseAction(stuck, 'ai', 'easy')).toEqual({ type: 'draw' });
    const finished: GameState = { ...state, status: 'finished', winner: 'ai' };
    expect(chooseMove(finished, 'ai', 'easy')).toBeNull();
    expect(chooseAction(finished, 'ai', 'easy')).toBeNull();
  });
});

describe('normal level heuristics', () => {
  it('prefers shedding the higher pip tile', () => {
    const state = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('3-1', '5-4', '2-2'),
      chain: [placed('3-5', 3, 5)],
      current: 'ai',
    });
    expect(chooseMove(state, 'ai', 'normal')).toEqual({ tileId: '4-5', side: 'right' });
  });

  it('keeps a double for later when an equal-pip alternative exists', () => {
    const state = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('2-2', '3-1'),
      chain: [placed('2-3', 2, 3)],
      current: 'ai',
    });
    // 2-2 and 3-1 both carry 4 pips and leave one follow-up tile; the double penalty decides.
    expect(chooseMove(state, 'ai', 'normal')).toEqual({ tileId: '1-3', side: 'right' });
    expect(scoreNormal(state, 'ai', { tileId: '1-3', side: 'right' })).toBeGreaterThan(
      scoreNormal(state, 'ai', { tileId: '2-2', side: 'left' }),
    );
  });

  it('prefers the play that leaves more follow-up tiles in hand', () => {
    const state = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('5-0', '4-1', '1-1'),
      chain: [placed('4-5', 4, 5)],
      current: 'ai',
    });
    // 5-0 -> ends 4,0 leaves only 4-1 playable; 4-1 -> ends 1,5 leaves 5-0 and 1-1 playable.
    expect(chooseMove(state, 'ai', 'normal')).toEqual({ tileId: '1-4', side: 'left' });
  });

  it('takes an immediate winning play', () => {
    const state = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('6-2'),
      chain: [placed('3-6', 3, 6)],
      current: 'ai',
    });
    for (const difficulty of ['normal', 'hard'] as const) {
      const action = chooseAction(state, 'ai', difficulty);
      expect(action).toEqual({ type: 'play', move: { tileId: '2-6', side: 'right' } });
      if (action?.type === 'play') {
        const result = applyPlay(state, 'ai', action.move);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.state.status).toBe('finished');
          expect(result.state.winner).toBe('ai');
        }
      }
    }
  });
});

describe('hard level card counting and blocking', () => {
  /**
   * A late-game position with an empty boneyard:
   * - chain open ends are 6 and 3
   * - AI holds 6-0, 3-1, 2-2
   * - the human holds 0-0 and 0-2 (the only unseen tiles)
   * Playing 6-0 on the left opens 0 and 3, giving the human two replies.
   * Playing 3-1 on the right opens 6 and 1, leaving the human with no legal move.
   */
  function blockingState(
    boneyardIds: string[] = [],
    playerIds: string[] = ['0-0', '0-2'],
  ): GameState {
    const aiHand = tiles('6-0', '3-1', '2-2');
    const playerHand = tiles(...playerIds);
    const boneyard = tiles(...boneyardIds);
    const used = new Set([...aiHand, ...playerHand, ...boneyard].map((item) => item.id));
    const middle = createDeck().filter(
      (item) => !used.has(item.id) && item.id !== '6-6' && item.id !== '3-3',
    );
    const chain: PlacedTile[] = [
      placed('6-6', 6, 6),
      ...middle.map((item) => placed(item.id, item.a, item.b)),
      placed('3-3', 3, 3),
    ];
    expect(used.size + chain.length).toBe(TILE_COUNT);
    return setupGame({
      playerHand,
      aiHand,
      boneyard,
      chain,
      current: 'ai',
    });
  }

  it('blocks the opponent when the boneyard is empty while normal sheds 6-0', () => {
    const state = blockingState();
    expect(legalMoves(state, 'ai')).toEqual([
      { tileId: '0-6', side: 'left' },
      { tileId: '1-3', side: 'right' },
    ]);
    const normalMove = chooseMove(state, 'ai', 'normal');
    const hardMove = chooseMove(state, 'ai', 'hard');
    expect(normalMove).toEqual({ tileId: '0-6', side: 'left' });
    expect(hardMove).toEqual({ tileId: '1-3', side: 'right' });
    expect(hardMove).not.toEqual(normalMove);
    expect(scoreHard(state, 'ai', hardMove!)).toBeGreaterThan(scoreHard(state, 'ai', normalMove!));
    // The hard move leaves the human with no legal reply.
    const result = applyPlay(state, 'ai', hardMove!);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(legalMoves(result.state, 'player')).toEqual([]);
      expect(applyPass(result.state, 'player').ok).toBe(true);
    }
  });

  it('still avoids opening easy pips while the boneyard is not empty', () => {
    const state = blockingState(['0-0'], ['0-2']);
    const move = chooseMove(state, 'ai', 'hard');
    expect(move).toEqual({ tileId: '1-3', side: 'right' });
    expect(scoreHard(state, 'ai', move!)).toBeGreaterThan(
      scoreHard(state, 'ai', { tileId: '0-6', side: 'left' }),
    );
  });
});

describe('AI action selection across full rounds', () => {
  it('never returns an illegal action and always finishes the round', () => {
    for (let seed = 1; seed <= 18; seed += 1) {
      const rng = seededRng(seed * 104729);
      let state = createGame(rng);
      let steps = 0;
      while (state.status === 'playing' && steps < 400) {
        steps += 1;
        const player = state.current;
        const difficulty = DIFFICULTY_IDS[(steps + seed) % DIFFICULTY_IDS.length]!;
        const moves = legalMoves(state, player);
        const action = chooseAction(state, player, difficulty, { random: rng });
        expect(action).not.toBeNull();
        if (!action) break;
        if (moves.length > 0) {
          expect(action.type).toBe('play');
          if (action.type !== 'play') break;
          expect(moves).toContainEqual(action.move);
          const result = applyPlay(state, player, action.move);
          expect(result.ok).toBe(true);
          if (!result.ok) break;
          state = result.state;
        } else if (state.boneyard.length > 0) {
          expect(action).toEqual({ type: 'draw' });
          const result = applyDraw(state, player);
          expect(result.ok).toBe(true);
          if (!result.ok) break;
          state = result.state;
        } else {
          expect(action).toEqual({ type: 'pass' });
          const result = applyPass(state, player);
          expect(result.ok).toBe(true);
          if (!result.ok) break;
          state = result.state;
        }
      }
      expect(state.status).toBe('finished');
    }
  });

  it('returns null for chooseAction when it is not the requested side turn', () => {
    const state = setupGame({
      playerHand: tiles('3-1', '2-2'),
      aiHand: tiles('6-0', '5-5'),
      chain: [placed('3-6', 3, 6)],
      current: 'player',
    });
    expect(chooseAction(state, 'ai', 'hard')).toBeNull();
    expect(chooseAction(state, 'player', 'normal')).not.toBeNull();
    const drawState = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('2-2'),
      boneyard: tiles('3-3'),
      chain: [placed('1-6', 1, 6)],
      current: 'ai',
    });
    expect(chooseAction(drawState, 'ai', 'hard')).toEqual({ type: 'draw' });
    const passState = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('2-2'),
      chain: [placed('1-6', 1, 6)],
      current: 'ai',
    });
    expect(chooseAction(passState, 'ai', 'normal')).toEqual({ type: 'pass' });
  });
});
