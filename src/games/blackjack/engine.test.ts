import { describe, expect, it } from 'vitest';
import {
  CHIP_VALUES,
  DEFAULT_PROFILE,
  MAX_HISTORY,
  MIN_BET,
  RESHUFFLE_THRESHOLD,
  SHOE_DECKS,
  STARTING_BALANCE,
  addBet,
  applySettlement,
  buildShoe,
  canDeal,
  canDouble,
  canHit,
  clearBet,
  createGame,
  deal,
  dealerStep,
  double,
  formatChips,
  handValue,
  handValueLabel,
  hit,
  isBlackjack,
  nextRound,
  resetBankroll,
  sanitizeProfile,
  settleRound,
  shuffle,
  stand,
  withBalance,
  type Card,
  type GameState,
  type HandResult,
  type Rank,
  type Settlement,
  type Suit,
} from './engine';

function makeCard(rank: Rank, suit: Suit = 'spades', faceUp = true): Card {
  return { id: `${suit}-${rank}`, suit, rank, faceUp };
}

/** Builds a shoe whose deal order (popped from the end) is exactly `order`. */
function shoeFor(order: Card[]): Card[] {
  return [...order].reverse();
}

function riggedGame(order: Card[], bankroll = 1000, bet = 100): GameState {
  const game = createGame({ bankroll, shoe: shoeFor(order) });
  const staked = addBet(game, bet);
  expect(staked.ok).toBe(true);
  const result = deal(staked.state);
  expect(result.ok).toBe(true);
  return result.state;
}

function settlementOf(state: GameState): Settlement {
  expect(state.settlement).not.toBeNull();
  return state.settlement!;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

describe('shoe construction and shuffle', () => {
  it('builds four complete decks with unique card ids', () => {
    const shoe = buildShoe();
    expect(shoe).toHaveLength(52 * SHOE_DECKS);
    expect(new Set(shoe.map((card) => card.id)).size).toBe(52 * SHOE_DECKS);
    for (const suit of ['spades', 'hearts', 'diamonds', 'clubs'] as const) {
      expect(shoe.filter((card) => card.suit === suit)).toHaveLength(52);
    }
    for (const rank of [1, 2, 10, 11, 12, 13] as const) {
      expect(shoe.filter((card) => card.rank === rank)).toHaveLength(16);
    }
  });

  it('supports a single deck and clamps invalid deck counts', () => {
    expect(buildShoe(1)).toHaveLength(52);
    expect(buildShoe(0)).toHaveLength(52);
    expect(buildShoe(Number.NaN)).toHaveLength(52 * SHOE_DECKS);
  });

  it('shuffles deterministically with a seeded rng without mutating the input', () => {
    const input = buildShoe(1);
    const snapshot = input.map((card) => card.id);
    const first = shuffle(input, mulberry32(11));
    const second = shuffle(input, mulberry32(11));
    expect(first.map((card) => card.id)).toEqual(second.map((card) => card.id));
    expect(input.map((card) => card.id)).toEqual(snapshot);
    expect(first.map((card) => card.id).sort()).toEqual([...snapshot].sort());
  });
});

describe('hand values and natural blackjack', () => {
  it('counts aces as 11 while that does not bust', () => {
    expect(handValue([])).toEqual({ total: 0, soft: false });
    expect(handValue([makeCard(1)])).toEqual({ total: 11, soft: true });
    expect(handValue([makeCard(1), makeCard(9)])).toEqual({ total: 20, soft: true });
    expect(handValue([makeCard(1), makeCard(9), makeCard(5)])).toEqual({
      total: 15,
      soft: false,
    });
    expect(handValue([makeCard(1), makeCard(1)])).toEqual({ total: 12, soft: true });
    expect(handValue([makeCard(1), makeCard(1), makeCard(9)])).toEqual({
      total: 21,
      soft: true,
    });
    expect(handValue([makeCard(1), makeCard(1), makeCard(1)])).toEqual({
      total: 13,
      soft: true,
    });
    expect(handValue([makeCard(13), makeCard(12), makeCard(11)])).toEqual({
      total: 30,
      soft: false,
    });
  });

  it('recognises a natural only on the first two cards', () => {
    expect(isBlackjack([makeCard(1), makeCard(13)])).toBe(true);
    expect(isBlackjack([makeCard(1), makeCard(5), makeCard(5)])).toBe(false);
    expect(
      isBlackjack([makeCard(1, 'hearts'), makeCard(10, 'clubs'), makeCard(10, 'spades')]),
    ).toBe(false);
  });

  it('labels soft, hard and busted totals', () => {
    expect(handValueLabel([makeCard(1), makeCard(6)])).toBe('软 17');
    expect(handValueLabel([makeCard(10), makeCard(8)])).toBe('18');
    expect(handValueLabel([makeCard(10), makeCard(9), makeCard(5)])).toBe('24 爆牌');
  });
});

describe('betting and dealing', () => {
  it('stakes chips immediately and refunds a cleared bet', () => {
    const game = createGame();
    expect(game.bankroll).toBe(STARTING_BALANCE);
    expect(game.bestBalance).toBe(STARTING_BALANCE);
    expect(game.phase).toBe('betting');

    const staked = addBet(game, 20);
    expect(staked.ok).toBe(true);
    expect(staked.state.bet).toBe(20);
    expect(staked.state.bankroll).toBe(980);
    const stakedAgain = addBet(staked.state, 50);
    expect(stakedAgain.state.bet).toBe(70);
    expect(stakedAgain.state.bankroll).toBe(930);

    const cleared = clearBet(stakedAgain.state);
    expect(cleared.ok).toBe(true);
    expect(cleared.state.bet).toBe(0);
    expect(cleared.state.bankroll).toBe(1000);
  });

  it('rejects invalid or unaffordable stakes and clears a zero bet as a no-op', () => {
    const game = createGame({ bankroll: 100 });
    expect(addBet(game, 0).reason).toBe('invalid-amount');
    expect(addBet(game, -10).reason).toBe('invalid-amount');
    expect(addBet(game, 10.5).reason).toBe('invalid-amount');
    expect(addBet(game, 150).reason).toBe('insufficient-chips');
    expect(addBet(game, 150).state).toBe(game);
    expect(clearBet(game).state).toBe(game);
    expect(clearBet(game).ok).toBe(true);
  });

  it('requires the minimum bet and the betting phase', () => {
    const game = createGame();
    expect(canDeal(game)).toBe(false);
    expect(deal(game).reason).toBe('no-bet');
    const small = addBet(game, MIN_BET - 1).state;
    expect(deal(small).reason).toBe('bet-too-small');
    expect(deal(small).state).toBe(small);
    const ready = addBet(game, MIN_BET).state;
    expect(canDeal(ready)).toBe(true);
  });

  it('deals two player cards face up and one dealer card face down', () => {
    const order = [
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(7, 'clubs'),
    ];
    const state = riggedGame(order);
    expect(state.phase).toBe('player');
    expect(state.player.map((card) => card.rank)).toEqual([10, 8]);
    expect(state.player.every((card) => card.faceUp)).toBe(true);
    expect(state.dealer.map((card) => card.rank)).toEqual([9, 7]);
    expect(state.dealer[0]!.faceUp).toBe(true);
    expect(state.dealer[1]!.faceUp).toBe(false);
    expect(state.bet).toBe(100);
    expect(state.bankroll).toBe(900);
    expect(state.shoeReshuffled).toBe(false);
    expect(state.settlement).toBeNull();
    expect(state.shoe).toHaveLength(0);
  });

  it('rejects bets and deals outside the betting phase', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(7, 'clubs'),
    ]);
    expect(addBet(state, 10).reason).toBe('wrong-phase');
    expect(clearBet(state).reason).toBe('wrong-phase');
    expect(deal(state).reason).toBe('wrong-phase');
  });
});

describe('natural blackjack outcomes', () => {
  it('pays a player natural 3:2 immediately and reveals the dealer hand', () => {
    const state = riggedGame(
      [
        makeCard(1, 'spades'),
        makeCard(9, 'diamonds'),
        makeCard(13, 'hearts'),
        makeCard(7, 'clubs'),
      ],
      1000,
      100,
    );
    expect(state.phase).toBe('settled');
    expect(state.dealer.every((card) => card.faceUp)).toBe(true);
    const settlement = settlementOf(state);
    expect(settlement.result).toBe('blackjack');
    expect(settlement.playerBlackjack).toBe(true);
    expect(settlement.payout).toBe(250);
    expect(settlement.net).toBe(150);
    expect(state.bankroll).toBe(1150);
    expect(state.bestBalance).toBe(1150);
  });

  it('pushes when both sides have a natural 21', () => {
    const state = riggedGame(
      [
        makeCard(1, 'spades'),
        makeCard(1, 'diamonds'),
        makeCard(12, 'hearts'),
        makeCard(13, 'clubs'),
      ],
      1000,
      100,
    );
    const settlement = settlementOf(state);
    expect(settlement.result).toBe('push');
    expect(settlement.playerBlackjack).toBe(true);
    expect(settlement.dealerBlackjack).toBe(true);
    expect(settlement.payout).toBe(100);
    expect(state.bankroll).toBe(1000);
  });

  it('loses immediately to a dealer natural', () => {
    const state = riggedGame(
      [
        makeCard(10, 'spades'),
        makeCard(1, 'diamonds'),
        makeCard(9, 'hearts'),
        makeCard(13, 'clubs'),
      ],
      1000,
      100,
    );
    const settlement = settlementOf(state);
    expect(settlement.result).toBe('loss');
    expect(settlement.dealerBlackjack).toBe(true);
    expect(settlement.payout).toBe(0);
    expect(state.bankroll).toBe(900);
  });

  it('rounds down an odd half-chip blackjack payout', () => {
    const game = createGame({ bankroll: 1000 });
    const staked = addBet(game, 25).state;
    const state = settleRound({
      ...staked,
      phase: 'settled',
      player: [makeCard(1, 'spades'), makeCard(13, 'hearts')],
      dealer: [makeCard(9, 'clubs'), makeCard(7, 'clubs')],
    });
    const settlement = settlementOf(state);
    expect(settlement.payout).toBe(25 + 37);
    expect(settlement.net).toBe(37);
  });
});

describe('player actions', () => {
  it('can hit, then bust, losing the stake immediately', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(6, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(13, 'spades'),
    ]);
    expect(canHit(state)).toBe(true);
    const result = hit(state);
    expect(result.ok).toBe(true);
    expect(result.state.player.map((card) => card.rank)).toEqual([10, 6, 13]);
    expect(result.state.phase).toBe('settled');
    expect(result.state.dealer.every((card) => card.faceUp)).toBe(true);
    const settlement = settlementOf(result.state);
    expect(settlement.result).toBe('loss');
    expect(settlement.playerBust).toBe(true);
    expect(settlement.payout).toBe(0);
    expect(result.state.bankroll).toBe(900);
    expect(canHit(result.state)).toBe(false);
  });

  it('does not allow hitting on 21', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(6, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(5, 'spades'),
    ]);
    const reached = hit(state).state;
    expect(handValue(reached.player).total).toBe(21);
    expect(isBlackjack(reached.player)).toBe(false);
    expect(reached.phase).toBe('player');
    expect(canHit(reached)).toBe(false);
    expect(hit(reached).reason).toBe('cannot-hit');
    expect(stand(reached).ok).toBe(true);
  });

  it('turns over the hole card on stand and moves to the dealer phase', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(7, 'clubs'),
    ]);
    const result = stand(state);
    expect(result.ok).toBe(true);
    expect(result.state.phase).toBe('dealer');
    expect(result.state.dealer.every((card) => card.faceUp)).toBe(true);
    expect(result.state.settlement).toBeNull();
    expect(stand(result.state).reason).toBe('wrong-phase');
  });

  it('rejects player actions during other phases', () => {
    const game = createGame();
    expect(hit(game).reason).toBe('wrong-phase');
    expect(stand(game).reason).toBe('wrong-phase');
    expect(double(game).reason).toBe('wrong-phase');
    expect(dealerStep(game).reason).toBe('wrong-phase');
  });
});

describe('dealer rules (S17)', () => {
  it('stands on a hard 17', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(10, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(13, 'clubs'),
    ]);
    const afterStand = stand(state).state;
    const result = dealerStep(afterStand);
    expect(result.ok).toBe(true);
    expect(result.state.phase).toBe('settled');
    expect(result.state.dealer).toHaveLength(2);
    const settlement = settlementOf(result.state);
    expect(settlement.dealerTotal).toBe(17);
    expect(settlement.result).toBe('win');
  });

  it('stands on a soft 17', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(1, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(6, 'clubs'),
      makeCard(2, 'diamonds'),
    ]);
    const afterStand = stand(state).state;
    expect(handValue(afterStand.dealer).total).toBe(17);
    expect(handValue(afterStand.dealer).soft).toBe(true);
    const result = dealerStep(afterStand);
    expect(result.state.dealer).toHaveLength(2);
    expect(result.state.phase).toBe('settled');
    expect(settlementOf(result.state).result).toBe('win');
  });

  it('hits below 17 and settles when the total reaches 17', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(4, 'hearts'),
    ]);
    const first = dealerStep(stand(state).state);
    expect(first.ok).toBe(true);
    expect(first.state.dealer).toHaveLength(3);
    expect(first.state.phase).toBe('settled');
    const settlement = settlementOf(first.state);
    expect(settlement.dealerTotal).toBe(20);
    expect(settlement.result).toBe('loss');
  });

  it('keeps drawing one step at a time until 17 or more', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(2, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(2, 'clubs'),
      makeCard(3, 'hearts'),
      makeCard(4, 'diamonds'),
      makeCard(5, 'clubs'),
      makeCard(6, 'spades'),
    ]);
    const stepOne = dealerStep(stand(state).state);
    expect(stepOne.state.phase).toBe('dealer');
    expect(stepOne.state.dealer.map((card) => card.rank)).toEqual([2, 2, 3]);
    const stepTwo = dealerStep(stepOne.state);
    expect(stepTwo.state.phase).toBe('dealer');
    expect(stepTwo.state.dealer.map((card) => card.rank)).toEqual([2, 2, 3, 4]);
    const stepThree = dealerStep(stepTwo.state);
    expect(stepThree.state.phase).toBe('dealer');
    expect(stepThree.state.dealer.map((card) => card.rank)).toEqual([2, 2, 3, 4, 5]);
    const stepFour = dealerStep(stepThree.state);
    expect(stepFour.state.phase).toBe('settled');
    expect(stepFour.state.dealer.map((card) => card.rank)).toEqual([2, 2, 3, 4, 5, 6]);
    expect(settlementOf(stepFour.state).dealerBust).toBe(true);
  });

  it('wins when the dealer busts', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(10, 'diamonds'),
      makeCard(7, 'hearts'),
      makeCard(6, 'clubs'),
      makeCard(13, 'hearts'),
    ]);
    const result = dealerStep(stand(state).state);
    const settlement = settlementOf(result.state);
    expect(settlement.dealerBust).toBe(true);
    expect(settlement.result).toBe('win');
    expect(result.state.bankroll).toBe(1100);
  });

  it('pushes equal totals', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(10, 'diamonds'),
      makeCard(8, 'hearts'),
      makeCard(8, 'clubs'),
    ]);
    const settled = settleRound(state);
    const settlement = settlementOf(settled);
    expect(settlement.result).toBe('push');
    expect(settlement.net).toBe(0);
    expect(settled.bankroll).toBe(1000);
  });
});

describe('doubling down', () => {
  it('doubles the stake, draws exactly one card, then lets the dealer act', () => {
    const state = riggedGame(
      [
        makeCard(5, 'spades'),
        makeCard(9, 'diamonds'),
        makeCard(6, 'hearts'),
        makeCard(7, 'clubs'),
        makeCard(10, 'clubs'),
        makeCard(5, 'diamonds'),
      ],
      1000,
      100,
    );
    expect(canDouble(state)).toBe(true);
    const result = double(state);
    expect(result.ok).toBe(true);
    expect(result.state.bet).toBe(200);
    expect(result.state.bankroll).toBe(800);
    expect(result.state.doubled).toBe(true);
    expect(result.state.player.map((card) => card.rank)).toEqual([5, 6, 10]);
    expect(result.state.phase).toBe('dealer');
    expect(result.state.dealer.every((card) => card.faceUp)).toBe(true);

    const dealer = dealerStep(result.state);
    expect(dealer.state.phase).toBe('settled');
    const settlement = settlementOf(dealer.state);
    expect(settlement.bet).toBe(200);
    expect(settlement.result).toBe('push');
    expect(dealer.state.bankroll).toBe(1000);
  });

  it('settles a doubled bust as a loss on the doubled stake', () => {
    const state = riggedGame([
      makeCard(10, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(6, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(13, 'clubs'),
    ]);
    const result = double(state);
    expect(result.ok).toBe(true);
    expect(result.state.phase).toBe('settled');
    const settlement = settlementOf(result.state);
    expect(settlement.playerBust).toBe(true);
    expect(settlement.bet).toBe(200);
    expect(settlement.payout).toBe(0);
    expect(result.state.bankroll).toBe(800);
  });

  it('only allows doubling on the first two cards', () => {
    const state = riggedGame([
      makeCard(5, 'spades'),
      makeCard(9, 'diamonds'),
      makeCard(6, 'hearts'),
      makeCard(7, 'clubs'),
      makeCard(2, 'clubs'),
    ]);
    const afterHit = hit(state).state;
    expect(afterHit.phase).toBe('player');
    expect(canDouble(afterHit)).toBe(false);
    expect(double(afterHit).reason).toBe('cannot-double');
  });

  it('requires the balance to cover a second stake', () => {
    const state = riggedGame(
      [makeCard(5, 'spades'), makeCard(9, 'diamonds'), makeCard(6, 'hearts'), makeCard(7, 'clubs')],
      100,
      100,
    );
    expect(state.bankroll).toBe(0);
    expect(canDouble(state)).toBe(false);
    expect(double(state).reason).toBe('cannot-double');
  });
});

describe('reshuffling and round flow', () => {
  it('collects the previous round into the discard on the next deal', () => {
    const first = riggedGame(
      [
        makeCard(10, 'spades'),
        makeCard(9, 'diamonds'),
        makeCard(8, 'hearts'),
        makeCard(7, 'clubs'),
      ],
      1000,
      100,
    );
    const settled = settleRound(first);
    expect(settled.needsReshuffle).toBe(true);
    const betting = nextRound(settled);
    expect(betting.ok).toBe(true);
    expect(betting.state.phase).toBe('betting');
    expect(betting.state.bet).toBe(0);
    expect(betting.state.settlement).toBeNull();
    expect(betting.state.player).toHaveLength(2);

    const staked = addBet(betting.state, 100);
    // The tiny test shoe is below the threshold, so the next deal reshuffles every
    // collected card back into the shoe.
    const next = deal(staked.state, mulberry32(3));
    expect(next.ok).toBe(true);
    expect(next.state.shoeReshuffled).toBe(true);
    expect(next.state.discard).toHaveLength(0);
    expect(next.state.player).toHaveLength(2);
    expect(next.state.dealer).toHaveLength(2);
  });

  it('reshuffles a short shoe from the discard before dealing', () => {
    const cards = buildShoe(1);
    const game = createGame({ bankroll: 1000 });
    const staked = addBet(game, 100).state;
    const short: GameState = {
      ...staked,
      shoe: cards.slice(0, RESHUFFLE_THRESHOLD - 1),
      discard: cards.slice(RESHUFFLE_THRESHOLD - 1),
      needsReshuffle: true,
    };
    const result = deal(short, mulberry32(5));
    expect(result.ok).toBe(true);
    expect(result.state.shoeReshuffled).toBe(true);
    expect(result.state.discard).toHaveLength(0);
    const totalRemaining =
      result.state.shoe.length + result.state.player.length + result.state.dealer.length;
    expect(totalRemaining).toBe(52);
    expect(result.state.shoe.length).toBe(52 - 4);
  });

  it('does not reshuffle a fresh shoe', () => {
    const game = createGame({ bankroll: 1000, rng: mulberry32(9) });
    const staked = addBet(game, 100).state;
    const result = deal(staked, mulberry32(9));
    expect(result.state.shoeReshuffled).toBe(false);
    expect(result.state.shoe.length).toBe(52 * SHOE_DECKS - 4);
    expect(result.state.discard).toHaveLength(0);
  });

  it('fails when no cards are available', () => {
    const game = createGame({ bankroll: 1000, shoe: [] });
    const staked = addBet(game, 100).state;
    const result = deal(staked);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('shoe-empty');
    expect(result.state).toBe(staked);
  });

  it('flags a reshuffle only once the shoe is short at settlement', () => {
    const cards = buildShoe(1);
    const state = createGame({ bankroll: 1000 });
    const settled = settleRound({
      ...state,
      phase: 'settled',
      bet: 100,
      shoe: cards.slice(0, RESHUFFLE_THRESHOLD),
      player: [makeCard(10, 'spades'), makeCard(8, 'hearts')],
      dealer: [makeCard(9, 'clubs'), makeCard(7, 'clubs')],
      bankroll: 900,
    });
    expect(settled.needsReshuffle).toBe(false);

    const short = settleRound({
      ...settled,
      shoe: cards.slice(0, RESHUFFLE_THRESHOLD - 1),
      player: [makeCard(10, 'spades'), makeCard(8, 'hearts')],
      dealer: [makeCard(9, 'clubs'), makeCard(7, 'clubs')],
    });
    expect(short.needsReshuffle).toBe(true);
  });
});

describe('balance refill', () => {
  it('refills a broke balance to the starting chips', () => {
    const game = createGame({ bankroll: 0 });
    const result = resetBankroll(game);
    expect(result.ok).toBe(true);
    expect(result.state.bankroll).toBe(STARTING_BALANCE);
    expect(result.state.bestBalance).toBeGreaterThanOrEqual(STARTING_BALANCE);
    expect(result.state.bet).toBe(0);
  });

  it('allows a refill when the balance is below the minimum bet', () => {
    const game = createGame({ bankroll: MIN_BET - 1 });
    expect(resetBankroll(game).state.bankroll).toBe(STARTING_BALANCE);
  });

  it('refuses when the balance can still cover the minimum bet', () => {
    const game = createGame({ bankroll: MIN_BET });
    const result = resetBankroll(game);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('not-broke');
    expect(result.state).toBe(game);
  });

  it('refuses outside the betting phase', () => {
    const game = createGame({ bankroll: 0 });
    const settled: GameState = { ...game, phase: 'settled' };
    expect(resetBankroll(settled).reason).toBe('wrong-phase');
  });
});

describe('profile sanitation and recording', () => {
  it('falls back to defaults for missing or corrupt data', () => {
    expect(sanitizeProfile(null)).toEqual(DEFAULT_PROFILE);
    expect(sanitizeProfile('nope')).toEqual(DEFAULT_PROFILE);
    expect(sanitizeProfile([])).toEqual(DEFAULT_PROFILE);
  });

  it('clamps invalid money and counts, keeping the best balance above the balance', () => {
    const profile = sanitizeProfile({
      bankroll: -50,
      bestBalance: 200,
      rounds: -3,
      wins: 2.9,
      losses: Number.NaN,
      pushes: '4',
      blackjacks: Infinity,
      history: ['win', 'nope', 'loss', 42],
    });
    expect(profile.bankroll).toBe(STARTING_BALANCE);
    expect(profile.bestBalance).toBe(STARTING_BALANCE);
    expect(profile.rounds).toBe(0);
    expect(profile.wins).toBe(2);
    expect(profile.losses).toBe(0);
    expect(profile.pushes).toBe(0);
    expect(profile.blackjacks).toBe(0);
    expect(profile.history).toEqual(['win', 'loss']);
  });

  it('keeps only the newest history entries', () => {
    const history = Array.from({ length: 12 }, (_, index) => (index % 2 ? 'win' : 'loss'));
    const profile = sanitizeProfile({ history });
    expect(profile.history).toHaveLength(MAX_HISTORY);
    expect(profile.history).toEqual(history.slice(-MAX_HISTORY));
  });

  it('tracks the balance and best balance after betting or refilling', () => {
    const profile = sanitizeProfile({ bankroll: 500, bestBalance: 800 });
    const afterBet = withBalance(profile, 400, 800);
    expect(afterBet.bankroll).toBe(400);
    expect(afterBet.bestBalance).toBe(800);
    const afterWin = withBalance(afterBet, 950, 950);
    expect(afterWin.bestBalance).toBe(950);
    const fallback = withBalance(afterBet, Number.NaN, Number.NaN);
    expect(fallback.bankroll).toBe(400);
    expect(fallback.bestBalance).toBe(800);
  });

  it('counts wins, losses, pushes, blackjacks and history once per settlement', () => {
    const settlement = (result: HandResult, playerBlackjack = false): Settlement => ({
      result,
      bet: 100,
      payout: result === 'loss' ? 0 : result === 'blackjack' ? 250 : 200,
      net: 100,
      playerTotal: 21,
      dealerTotal: 18,
      playerBust: result === 'loss',
      dealerBust: false,
      playerBlackjack,
      dealerBlackjack: false,
    });

    let profile = DEFAULT_PROFILE;
    profile = applySettlement(profile, settlement('win'), 1100);
    expect(profile).toMatchObject({
      rounds: 1,
      wins: 1,
      losses: 0,
      pushes: 0,
      blackjacks: 0,
      bankroll: 1100,
      bestBalance: 1100,
    });
    expect(profile.history).toEqual(['win']);

    profile = applySettlement(profile, settlement('blackjack', true), 1350);
    expect(profile.wins).toBe(2);
    expect(profile.blackjacks).toBe(1);
    expect(profile.bankroll).toBe(1350);

    profile = applySettlement(profile, settlement('loss'), 1250);
    profile = applySettlement(profile, settlement('push'), 1250);
    expect(profile.rounds).toBe(4);
    expect(profile.losses).toBe(1);
    expect(profile.pushes).toBe(1);
    expect(profile.history).toEqual(['win', 'blackjack', 'loss', 'push']);
  });

  it('caps the recorded history at the newest entries', () => {
    let profile = DEFAULT_PROFILE;
    const settlement: Settlement = {
      result: 'win',
      bet: 10,
      payout: 20,
      net: 10,
      playerTotal: 20,
      dealerTotal: 18,
      playerBust: false,
      dealerBust: false,
      playerBlackjack: false,
      dealerBlackjack: false,
    };
    for (let index = 0; index < MAX_HISTORY + 3; index += 1) {
      profile = applySettlement(profile, settlement, profile.bankroll + 10);
    }
    expect(profile.history).toHaveLength(MAX_HISTORY);
    expect(profile.history.every((result) => result === 'win')).toBe(true);
    expect(profile.rounds).toBe(MAX_HISTORY + 3);
  });
});

describe('chip formatting', () => {
  it('formats integer balances with thousands separators', () => {
    expect(formatChips(1000)).toBe('1,000');
    expect(formatChips(0)).toBe('0');
    expect(formatChips(1234567)).toBe('1,234,567');
    expect(formatChips(99.9)).toBe('99');
    expect(formatChips(-5)).toBe('0');
    expect(formatChips(Number.NaN)).toBe('0');
  });

  it('exposes the chip denominations', () => {
    expect(CHIP_VALUES).toEqual([10, 20, 50, 100, 500]);
  });
});
