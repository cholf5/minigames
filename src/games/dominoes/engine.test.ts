import { describe, expect, it } from 'vitest';
import {
  HAND_SIZE,
  MAX_PIP,
  PLAYERS,
  TILE_COUNT,
  applyDraw,
  applyPass,
  applyPlay,
  canDraw,
  canPass,
  classifyResult,
  createDeck,
  createGame,
  deal,
  findStarter,
  handPips,
  hasLegalMove,
  isDouble,
  legalMoves,
  makeTile,
  openEnds,
  otherPip,
  setupGame,
  shuffle,
  sortHand,
  tileLabel,
  tileMatches,
  tilePips,
  unseenTiles,
  type ActionResult,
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

function chainTile(
  id: string,
  left: number,
  right: number,
  by: 'player' | 'ai' = 'player',
): PlacedTile {
  return { tile: tile(id), left, right, side: 'start', by };
}

function allIds(state: GameState): string[] {
  return [
    ...state.hands.player,
    ...state.hands.ai,
    ...state.boneyard,
    ...state.chain.map((placed) => placed.tile),
  ].map((item) => item.id);
}

function assertChainValid(state: GameState): void {
  for (let index = 0; index < state.chain.length; index += 1) {
    const placed = state.chain[index]!;
    expect(placed.left).toBeGreaterThanOrEqual(0);
    expect(placed.left).toBeLessThanOrEqual(MAX_PIP);
    expect(placed.right).toBeGreaterThanOrEqual(0);
    expect(placed.right).toBeLessThanOrEqual(MAX_PIP);
    expect(tileMatches(placed.tile, placed.left)).toBe(true);
    expect(tileMatches(placed.tile, placed.right)).toBe(true);
    if (index > 0) {
      expect(state.chain[index - 1]!.right).toBe(placed.left);
    }
  }
}

describe('tiles and deck', () => {
  it('builds 28 unique Double-Six tiles in canonical order', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(TILE_COUNT);
    expect(new Set(deck.map((item) => item.id)).size).toBe(TILE_COUNT);
    expect(deck.filter(isDouble)).toHaveLength(MAX_PIP + 1);
    for (let a = 0; a <= MAX_PIP; a += 1) {
      for (let b = a; b <= MAX_PIP; b += 1) {
        const found = deck.find((item) => item.a === a && item.b === b);
        expect(found).toBeDefined();
        expect(found!.id).toBe(`${a}-${b}`);
      }
    }
  });

  it('normalizes tile pips, labels and matches', () => {
    const flipped = makeTile(6, 2);
    expect(flipped).toEqual({ id: '2-6', a: 2, b: 6 });
    expect(tileLabel(flipped)).toBe('2|6');
    expect(tilePips(flipped)).toBe(8);
    expect(isDouble(flipped)).toBe(false);
    expect(isDouble(makeTile(4, 4))).toBe(true);
    expect(tileMatches(flipped, 2)).toBe(true);
    expect(tileMatches(flipped, 6)).toBe(true);
    expect(tileMatches(flipped, 4)).toBe(false);
    expect(otherPip(flipped, 2)).toBe(6);
    expect(otherPip(flipped, 6)).toBe(2);
    expect(otherPip(makeTile(3, 3), 3)).toBe(3);
    expect(() => otherPip(flipped, 5)).toThrow();
  });

  it('sorts hands from heavy tiles to light tiles', () => {
    const sorted = sortHand(tiles('0-1', '6-2', '6-6', '5-5', '6-4', '0-0'));
    expect(sorted.map((item) => item.id)).toEqual(['6-6', '4-6', '2-6', '5-5', '0-1', '0-0']);
  });
});

describe('shuffle and deal', () => {
  it('shuffles deterministically with an injected RNG and leaves input intact', () => {
    const input = createDeck();
    const snapshot = input.map((item) => item.id);
    const first = shuffle(input, seededRng(7));
    const second = shuffle(input, seededRng(7));
    const third = shuffle(input, seededRng(99));
    expect(first.map((item) => item.id)).toEqual(second.map((item) => item.id));
    expect(first.map((item) => item.id)).not.toEqual(third.map((item) => item.id));
    expect(input.map((item) => item.id)).toEqual(snapshot);
    expect(first).toHaveLength(TILE_COUNT);
    expect(new Set(first.map((item) => item.id)).size).toBe(TILE_COUNT);
  });

  it('clamps out-of-range RNG values', () => {
    const zero = shuffle([1, 2, 3, 4], () => 0);
    const one = shuffle([1, 2, 3, 4], () => 1);
    const broken = shuffle([1, 2, 3, 4], () => Number.NaN);
    expect(zero).toEqual([2, 3, 4, 1]);
    expect(one).toEqual([1, 2, 3, 4]);
    expect(broken).toEqual([2, 3, 4, 1]);
  });

  it('deals 7 tiles per side and 14 to the boneyard with every tile accounted for', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const result = deal(seededRng(seed));
      expect(result.hands.player).toHaveLength(HAND_SIZE);
      expect(result.hands.ai).toHaveLength(HAND_SIZE);
      expect(result.boneyard).toHaveLength(TILE_COUNT - HAND_SIZE * 2);
      const ids = [...result.hands.player, ...result.hands.ai, ...result.boneyard].map(
        (item) => item.id,
      );
      expect(new Set(ids).size).toBe(TILE_COUNT);
      expect(result.starter).toBe(findStarter(result.hands));
    }
  });

  it('produces identical deals for identical seeds', () => {
    const left = deal(seededRng(2024));
    const right = deal(seededRng(2024));
    expect(left.hands.player.map((item) => item.id)).toEqual(
      right.hands.player.map((item) => item.id),
    );
    expect(left.hands.ai.map((item) => item.id)).toEqual(right.hands.ai.map((item) => item.id));
    expect(left.boneyard.map((item) => item.id)).toEqual(right.boneyard.map((item) => item.id));
    expect(left.starter).toBe(right.starter);
  });
});

describe('starter selection', () => {
  it('lets the holder of the highest double open', () => {
    expect(findStarter({ player: tiles('6-6', '1-2'), ai: tiles('5-5', '4-4') })).toBe('player');
    expect(findStarter({ player: tiles('3-3', '6-5'), ai: tiles('5-5', '0-1') })).toBe('ai');
    expect(findStarter({ player: tiles('1-2', '3-4'), ai: tiles('2-2', '0-6') })).toBe('ai');
  });

  it('falls back to the highest tile when neither side holds a double', () => {
    expect(findStarter({ player: tiles('6-2', '5-4'), ai: tiles('6-5', '0-1') })).toBe('ai');
    expect(findStarter({ player: tiles('5-4', '2-1'), ai: tiles('4-3', '3-2') })).toBe('player');
    expect(findStarter({ player: [], ai: [] })).toBe('player');
  });
});

describe('setupGame', () => {
  it('builds a custom state without mutating the inputs', () => {
    const playerHand = tiles('2-2', '6-4');
    const aiHand = tiles('5-5');
    const boneyard = tiles('0-0');
    const chain = [chainTile('3-6', 3, 6)];
    const state = setupGame({
      playerHand,
      aiHand,
      boneyard,
      chain,
      current: 'ai',
    });
    expect(state.hands.player.map((item) => item.id)).toEqual(['4-6', '2-2']);
    expect(state.hands.ai.map((item) => item.id)).toEqual(['5-5']);
    expect(state.boneyard).toEqual(boneyard);
    expect(state.chain).toEqual(chain);
    expect(state.current).toBe('ai');
    expect(state.starter).toBe('ai');
    expect(state.lastPlaced).toEqual(chain[0]);
    expect(state.moves).toBe(1);
    expect(state.status).toBe('playing');
    expect(playerHand.map((item) => item.id)).toEqual(['2-2', '4-6']);
  });
});

describe('legal moves', () => {
  it('allows every hand tile as an opening move', () => {
    const state = setupGame({
      playerHand: tiles('6-4', '3-1', '2-2'),
      aiHand: tiles('0-0'),
    });
    const moves = legalMoves(state, 'player');
    expect(moves).toEqual([
      { tileId: '4-6', side: 'start' },
      { tileId: '1-3', side: 'start' },
      { tileId: '2-2', side: 'start' },
    ]);
  });

  it('matches both open ends and lists a tile twice when it fits both', () => {
    const state = setupGame({
      playerHand: tiles('6-4', '3-1', '2-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(legalMoves(state, 'player')).toEqual([
      { tileId: '4-6', side: 'right' },
      { tileId: '1-3', side: 'left' },
    ]);

    const bridge = setupGame({
      playerHand: tiles('3-6', '2-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(legalMoves(bridge, 'player')).toEqual([
      { tileId: '3-6', side: 'left' },
      { tileId: '3-6', side: 'right' },
    ]);
  });

  it('returns no moves when the round is finished', () => {
    const state = setupGame({
      playerHand: tiles('6-4'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const finished: GameState = { ...state, status: 'finished', winner: 'player' };
    expect(legalMoves(finished, 'player')).toEqual([]);
  });

  it('reports open ends and hand helpers', () => {
    const empty = setupGame({ playerHand: tiles('6-4'), aiHand: tiles('0-0') });
    expect(openEnds(empty)).toBeNull();
    expect(handPips(tiles('6-4', '2-2'))).toBe(14);
    const state = setupGame({
      playerHand: tiles('6-4'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6), chainTile('6-4', 6, 4)],
    });
    expect(openEnds(state)).toEqual({ left: 3, right: 4 });
    expect(hasLegalMove(state, 'ai')).toBe(false);
    expect(hasLegalMove(state, 'player')).toBe(true);
  });
});

describe('applyPlay', () => {
  it('opens the chain with the chosen tile', () => {
    const state = setupGame({
      playerHand: tiles('4-1', '2-2'),
      aiHand: tiles('0-0'),
    });
    const result = applyPlay(state, 'player', { tileId: '1-4', side: 'start' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placed).toEqual({
      tile: tile('1-4'),
      left: 1,
      right: 4,
      side: 'start',
      by: 'player',
    });
    expect(result.state.chain).toEqual([result.placed]);
    expect(result.state.hands.player.map((item) => item.id)).toEqual(['2-2']);
    expect(result.state.current).toBe('ai');
    expect(result.state.lastPlaced).toEqual(result.placed);
    expect(result.state.moves).toBe(1);
    expect(openEnds(result.state)).toEqual({ left: 1, right: 4 });
    // Input state stays untouched.
    expect(state.chain).toHaveLength(0);
    expect(state.hands.player).toHaveLength(2);
  });

  it('rejects non-opening sides on an empty chain and opening on a started chain', () => {
    const empty = setupGame({ playerHand: tiles('4-1'), aiHand: tiles('0-0') });
    expect(applyPlay(empty, 'player', { tileId: '1-4', side: 'left' })).toEqual({
      ok: false,
      error: 'must-start',
    });
    expect(applyPlay(empty, 'player', { tileId: '1-4', side: 'right' })).toEqual({
      ok: false,
      error: 'must-start',
    });
    const started = setupGame({
      playerHand: tiles('4-1'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(applyPlay(started, 'player', { tileId: '1-4', side: 'start' })).toEqual({
      ok: false,
      error: 'already-started',
    });
  });

  it('attaches to the left end with the matching pip facing the chain', () => {
    const state = setupGame({
      playerHand: tiles('3-5', '2-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const result = applyPlay(state, 'player', { tileId: '3-5', side: 'left' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placed).toEqual({
      tile: tile('3-5'),
      left: 5,
      right: 3,
      side: 'left',
      by: 'player',
    });
    expect(result.state.chain[0]).toEqual(result.placed);
    expect(result.state.chain).toHaveLength(2);
    expect(openEnds(result.state)).toEqual({ left: 5, right: 6 });
    assertChainValid(result.state);
  });

  it('attaches to the right end and updates the open pip', () => {
    const state = setupGame({
      playerHand: tiles('6-2', '2-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const result = applyPlay(state, 'player', { tileId: '2-6', side: 'right' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placed).toEqual({
      tile: tile('2-6'),
      left: 6,
      right: 2,
      side: 'right',
      by: 'player',
    });
    expect(result.state.chain[1]).toEqual(result.placed);
    expect(openEnds(result.state)).toEqual({ left: 3, right: 2 });
    assertChainValid(result.state);
  });

  it('handles doubles on either end', () => {
    const state = setupGame({
      playerHand: tiles('3-3', '6-6', '2-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const left = applyPlay(state, 'player', { tileId: '3-3', side: 'left' });
    expect(left.ok).toBe(true);
    if (left.ok) {
      expect(left.placed).toEqual({
        tile: tile('3-3'),
        left: 3,
        right: 3,
        side: 'left',
        by: 'player',
      });
      expect(openEnds(left.state)).toEqual({ left: 3, right: 6 });
    }
    const right = applyPlay(state, 'player', { tileId: '6-6', side: 'right' });
    expect(right.ok).toBe(true);
    if (right.ok) {
      expect(right.placed?.left).toBe(6);
      expect(right.placed?.right).toBe(6);
      expect(openEnds(right.state)).toEqual({ left: 3, right: 6 });
    }
  });

  it('rejects mismatches, missing tiles, wrong turns and finished rounds', () => {
    const state = setupGame({
      playerHand: tiles('3-5', '2-2'),
      aiHand: tiles('6-4', '0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(applyPlay(state, 'player', { tileId: '2-2', side: 'left' })).toEqual({
      ok: false,
      error: 'no-match',
    });
    expect(applyPlay(state, 'player', { tileId: '3-5', side: 'right' })).toEqual({
      ok: false,
      error: 'no-match',
    });
    expect(applyPlay(state, 'player', { tileId: '4-4', side: 'left' })).toEqual({
      ok: false,
      error: 'tile-not-in-hand',
    });
    expect(applyPlay(state, 'ai', { tileId: '4-6', side: 'right' })).toEqual({
      ok: false,
      error: 'not-your-turn',
    });
    const finished: GameState = { ...state, status: 'finished', winner: 'player' };
    expect(applyPlay(finished, 'player', { tileId: '3-5', side: 'left' })).toEqual({
      ok: false,
      error: 'not-playing',
    });
  });

  it('finishes the round immediately when the last tile is played', () => {
    const state = setupGame({
      playerHand: tiles('6-2'),
      aiHand: tiles('0-0', '1-1'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const result = applyPlay(state, 'player', { tileId: '2-6', side: 'right' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.hands.player).toHaveLength(0);
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe('player');
    expect(result.state.endReason).toBe('empty-hand');
    expect(classifyResult(result.state, 'player')).toBe('win');
    expect(classifyResult(result.state, 'ai')).toBe('loss');
  });

  it('resets the consecutive pass counter after a play', () => {
    const base = setupGame({
      playerHand: tiles('6-2', '0-0'),
      aiHand: tiles('1-1'),
      chain: [chainTile('3-6', 3, 6)],
    });
    const state: GameState = { ...base, passes: 1 };
    const result = applyPlay(state, 'player', { tileId: '2-6', side: 'right' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state.passes).toBe(0);
  });
});

describe('applyDraw', () => {
  it('draws the top tile when the side cannot play and keeps the turn', () => {
    const state = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('3-3', '4-4'),
      chain: [chainTile('1-6', 1, 6)],
    });
    expect(canDraw(state, 'player')).toBe(true);
    expect(canPass(state, 'player')).toBe(false);
    const result = applyDraw(state, 'player');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.drawn).toEqual(tile('3-3'));
    expect(result.state.hands.player.map((item) => item.id)).toEqual(['3-3', '2-2']);
    expect(result.state.boneyard.map((item) => item.id)).toEqual(['4-4']);
    expect(result.state.current).toBe('player');
    expect(result.state.boneyard).toHaveLength(1);
    expect(state.boneyard).toHaveLength(2);
  });

  it('lets a side keep drawing until the boneyard is empty', () => {
    let state = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('3-3', '4-4'),
      chain: [chainTile('1-6', 1, 6)],
    });
    const first = applyDraw(state, 'player');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.state;
    expect(hasLegalMove(state, 'player')).toBe(false);
    const second = applyDraw(state, 'player');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    state = second.state;
    expect(state.boneyard).toHaveLength(0);
    expect(state.hands.player.map((item) => item.id)).toEqual(['4-4', '3-3', '2-2']);
    expect(canDraw(state, 'player')).toBe(false);
    expect(canPass(state, 'player')).toBe(true);
    expect(applyDraw(state, 'player')).toEqual({ ok: false, error: 'boneyard-empty' });
  });

  it('stops drawing as soon as the drawn tile becomes playable', () => {
    const state = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('6-5', '3-3'),
      chain: [chainTile('1-6', 1, 6)],
    });
    const result = applyDraw(state, 'player');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.drawn).toEqual(tile('5-6'));
    expect(hasLegalMove(result.state, 'player')).toBe(true);
    expect(legalMoves(result.state, 'player')).toEqual([{ tileId: '5-6', side: 'right' }]);
    expect(applyDraw(result.state, 'player')).toEqual({ ok: false, error: 'must-play' });
  });

  it('rejects draws out of turn or when a play is available', () => {
    const playable = setupGame({
      playerHand: tiles('6-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('3-3'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(applyDraw(playable, 'player')).toEqual({ ok: false, error: 'must-play' });
    expect(applyDraw(playable, 'ai')).toEqual({ ok: false, error: 'not-your-turn' });
    const stuck = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('3-3'),
      chain: [chainTile('1-6', 1, 6)],
    });
    expect(applyDraw(stuck, 'ai')).toEqual({ ok: false, error: 'not-your-turn' });
    const finished: GameState = { ...stuck, status: 'finished' };
    expect(applyDraw(finished, 'player')).toEqual({ ok: false, error: 'not-playing' });
  });
});

describe('applyPass and blocked rounds', () => {
  it('passes the turn when only the opponent can play', () => {
    const state = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('6-5'),
      chain: [chainTile('1-6', 1, 6)],
    });
    expect(canPass(state, 'player')).toBe(true);
    const result = applyPass(state, 'player');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe('playing');
    expect(result.state.current).toBe('ai');
    expect(result.state.passes).toBe(1);
  });

  it('ends the round blocked when neither side can play and the boneyard is empty', () => {
    const state = setupGame({
      playerHand: tiles('2-2', '3-3'),
      aiHand: tiles('4-4', '5-5'),
      chain: [chainTile('1-6', 1, 6)],
    });
    const result = applyPass(state, 'player');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe('finished');
    expect(result.state.endReason).toBe('blocked');
    // Player: 4 + 6 = 10 pips; AI: 8 + 10 = 18 pips.
    expect(result.state.winner).toBe('player');
    expect(handPips(result.state.hands.player)).toBe(10);
    expect(handPips(result.state.hands.ai)).toBe(18);
    expect(classifyResult(result.state, 'player')).toBe('win');
    expect(legalMoves(result.state, 'player')).toEqual([]);
  });

  it('awards the blocked round to the AI when its hand is lighter', () => {
    const state = setupGame({
      playerHand: tiles('2-2', '3-3'),
      aiHand: tiles('0-1'),
      chain: [chainTile('4-6', 4, 6)],
      current: 'ai',
    });
    const result = applyPass(state, 'ai');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe('ai');
    expect(result.state.endReason).toBe('blocked');
    expect(classifyResult(result.state, 'player')).toBe('loss');
  });

  it('declares a draw when both hands have the same pip total', () => {
    const state = setupGame({
      playerHand: tiles('1-1', '0-0'),
      aiHand: tiles('0-2'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(handPips(state.hands.player)).toBe(2);
    expect(handPips(state.hands.ai)).toBe(2);
    const result = applyPass(state, 'player');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBeNull();
    expect(result.state.endReason).toBe('blocked');
    expect(classifyResult(result.state, 'player')).toBe('draw');
  });

  it('rejects illegal passes', () => {
    const hasPlay = setupGame({
      playerHand: tiles('6-2'),
      aiHand: tiles('0-0'),
      chain: [chainTile('3-6', 3, 6)],
    });
    expect(applyPass(hasPlay, 'player')).toEqual({ ok: false, error: 'must-play' });
    const hasBoneyard = setupGame({
      playerHand: tiles('2-2'),
      aiHand: tiles('0-0'),
      boneyard: tiles('3-3'),
      chain: [chainTile('1-6', 1, 6)],
    });
    expect(applyPass(hasBoneyard, 'player')).toEqual({ ok: false, error: 'must-draw' });
    expect(applyPass(hasBoneyard, 'ai')).toEqual({ ok: false, error: 'not-your-turn' });
    const finished: GameState = { ...hasBoneyard, status: 'finished' };
    expect(applyPass(finished, 'player')).toEqual({ ok: false, error: 'not-playing' });
  });
});

describe('unseen tiles and classification', () => {
  it('returns every tile outside the side hand and the chain', () => {
    const state = setupGame({
      playerHand: tiles('0-0'),
      aiHand: tiles('6-6', '5-5'),
      boneyard: tiles('1-2'),
      chain: [chainTile('3-4', 3, 4)],
    });
    const unseen = unseenTiles(state, 'ai');
    expect(unseen).toHaveLength(TILE_COUNT - 3);
    const ids = new Set(unseen.map((item) => item.id));
    expect(ids.has('6-6')).toBe(false);
    expect(ids.has('5-5')).toBe(false);
    expect(ids.has('3-4')).toBe(false);
    expect(ids.has('0-0')).toBe(true);
    expect(ids.has('1-2')).toBe(true);
  });

  it('classifies unfinished rounds as null', () => {
    const state = setupGame({ playerHand: tiles('0-0'), aiHand: tiles('1-1') });
    expect(classifyResult(state)).toBeNull();
    expect(classifyResult(state, 'ai')).toBeNull();
  });
});

describe('full random rounds', () => {
  it('keeps every tile conserved and always reaches a legal conclusion', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const rng = seededRng(seed * 7919);
      let state = createGame(rng);
      expect(allIds(state)).toHaveLength(TILE_COUNT);
      expect(new Set(allIds(state)).size).toBe(TILE_COUNT);
      let steps = 0;
      while (state.status === 'playing' && steps < 400) {
        steps += 1;
        const ids = allIds(state);
        expect(ids).toHaveLength(TILE_COUNT);
        expect(new Set(ids).size).toBe(TILE_COUNT);
        assertChainValid(state);

        const player = state.current;
        const moves = legalMoves(state, player);
        let result: ActionResult;
        if (moves.length > 0) {
          const move = moves[Math.floor(rng() * moves.length)]!;
          result = applyPlay(state, player, move);
        } else if (state.boneyard.length > 0) {
          result = applyDraw(state, player);
        } else {
          result = applyPass(state, player);
        }
        expect(result.ok).toBe(true);
        if (!result.ok) break;
        state = result.state;
        for (const other of PLAYERS) {
          expect(state.hands[other].length).toBeGreaterThanOrEqual(0);
        }
      }
      expect(state.status).toBe('finished');
      expect(steps).toBeLessThan(400);
      if (state.endReason === 'empty-hand') {
        expect(state.winner).not.toBeNull();
        expect(state.hands[state.winner!]).toHaveLength(0);
      } else {
        expect(state.endReason).toBe('blocked');
        const playerPips = handPips(state.hands.player);
        const aiPips = handPips(state.hands.ai);
        if (playerPips < aiPips) expect(state.winner).toBe('player');
        else if (aiPips < playerPips) expect(state.winner).toBe('ai');
        else expect(state.winner).toBeNull();
      }
    }
  });
});
