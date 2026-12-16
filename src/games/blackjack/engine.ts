/**
 * Pure Blackjack rules engine (no DOM, no sound, no storage).
 *
 * House rules implemented here:
 * - A four-deck shoe is dealt from the end and reshuffled once fewer than
 *   `RESHUFFLE_THRESHOLD` cards remain before the next round.
 * - The player starts with 1,000 virtual chips. Chips are staked immediately and the
 *   settlement returns stake + winnings, so `bankroll` never includes the live bet.
 * - A natural 21 on the first two cards pays 3:2; odd half-chips are rounded down.
 * - The player may double on any first two cards when the balance covers a second stake
 *   and receives exactly one card.
 * - The dealer stands on every 17, including soft 17 (S17), and hits below 17.
 * - Dealer blackjack is revealed immediately after the deal; no insurance is offered.
 * - Ties push and return the stake. A busted player loses immediately without a dealer draw.
 */

export type Rng = () => number;

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
export type Rank = (typeof RANKS)[number];

export const SUIT_SYMBOLS: Record<Suit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export const SUIT_LABELS: Record<Suit, string> = {
  spades: '黑桃',
  hearts: '红桃',
  diamonds: '方块',
  clubs: '梅花',
};

const RANK_LABELS: Record<Rank, string> = {
  1: 'A',
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
};

export interface Card {
  readonly id: string;
  readonly suit: Suit;
  readonly rank: Rank;
  readonly faceUp: boolean;
}

export function rankLabel(rank: Rank): string {
  return RANK_LABELS[rank];
}

export function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export function cardLabel(card: Card): string {
  return `${SUIT_LABELS[card.suit]}${rankLabel(card.rank)}`;
}

/** Number of 52-card decks shuffled together. */
export const SHOE_DECKS = 4;
/** A fresh shoe is built when the next round would start with fewer cards than this. */
export const RESHUFFLE_THRESHOLD = 40;
export const STARTING_BALANCE = 1000;
export const MIN_BET = 10;
export const CHIP_VALUES = [10, 20, 50, 100, 500] as const;
export type ChipValue = (typeof CHIP_VALUES)[number];
/** The dealer hits while the hand total is below this value and stands on all 17s. */
export const DEALER_STAND = 17;
/** Recent outcomes kept in the persisted profile. */
export const MAX_HISTORY = 8;

export type Phase = 'betting' | 'player' | 'dealer' | 'settled';
export type HandResult = 'blackjack' | 'win' | 'push' | 'loss';

export interface HandValue {
  /** Best total not exceeding 21 when possible. */
  readonly total: number;
  /** True when at least one ace is still counted as 11. */
  readonly soft: boolean;
}

/** Best Blackjack total for a hand: aces count as 11 unless that would bust. */
export function handValue(cards: readonly Pick<Card, 'rank'>[]): HandValue {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === 1) {
      total += 11;
      aces += 1;
    } else {
      total += Math.min(card.rank, 10);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, soft: aces > 0 };
}

/** A natural: exactly two cards totalling 21. */
export function isBlackjack(cards: readonly Pick<Card, 'rank'>[]): boolean {
  return cards.length === 2 && handValue(cards).total === 21;
}

/** Human-readable total, e.g. `软 17`, `20`, `23 爆牌`. */
export function handValueLabel(cards: readonly Pick<Card, 'rank'>[]): string {
  const value = handValue(cards);
  if (value.total > 21) return `${value.total} 爆牌`;
  return value.soft ? `软 ${value.total}` : `${value.total}`;
}

function randomUnit(rng: Rng): number {
  const value = rng();
  if (!Number.isFinite(value)) return 0;
  return Math.min(0.999999, Math.max(0, value));
}

function randomIndex(length: number, rng: Rng): number {
  if (length <= 1) return 0;
  return Math.floor(randomUnit(rng) * length);
}

/** Fisher–Yates shuffle. Returns a new array; the input is never mutated. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = randomIndex(index + 1, rng);
    const current = result[index]!;
    result[index] = result[swap]!;
    result[swap] = current;
  }
  return result;
}

/** Builds an unshuffled multi-deck shoe. Card ids are unique per deck/suit/rank. */
export function buildShoe(decks: number = SHOE_DECKS): Card[] {
  const count = Math.max(1, Math.floor(Number.isFinite(decks) ? decks : SHOE_DECKS));
  const cards: Card[] = [];
  for (let deck = 0; deck < count; deck += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        cards.push({ id: `${deck}-${suit}-${rank}`, suit, rank, faceUp: true });
      }
    }
  }
  return cards;
}

export interface Settlement {
  readonly result: HandResult;
  /** Final stake after any double. */
  readonly bet: number;
  /** Chips returned to the balance (stake included). */
  readonly payout: number;
  /** `payout - bet`; the profit or loss for the round. */
  readonly net: number;
  readonly playerTotal: number;
  readonly dealerTotal: number;
  readonly playerBust: boolean;
  readonly dealerBust: boolean;
  readonly playerBlackjack: boolean;
  readonly dealerBlackjack: boolean;
}

export interface GameState {
  /** Cards left in the shoe, dealt from the end. */
  readonly shoe: readonly Card[];
  /** Cards collected from finished rounds. */
  readonly discard: readonly Card[];
  readonly player: readonly Card[];
  readonly dealer: readonly Card[];
  readonly phase: Phase;
  readonly bet: number;
  /** Chips not currently staked. */
  readonly bankroll: number;
  readonly bestBalance: number;
  readonly doubled: boolean;
  readonly settlement: Settlement | null;
  /** True when the current deal started with a freshly shuffled shoe. */
  readonly shoeReshuffled: boolean;
  /** Set after a round when the next deal should reshuffle. */
  readonly needsReshuffle: boolean;
}

export type ActionFailure =
  | 'wrong-phase'
  | 'invalid-amount'
  | 'insufficient-chips'
  | 'bet-too-small'
  | 'no-bet'
  | 'cannot-hit'
  | 'cannot-double'
  | 'shoe-empty'
  | 'not-broke';

export interface ActionResult {
  readonly state: GameState;
  readonly ok: boolean;
  readonly reason: ActionFailure | null;
}

function failure(state: GameState, reason: ActionFailure): ActionResult {
  return { state, ok: false, reason };
}

function success(state: GameState): ActionResult {
  return { state, ok: true, reason: null };
}

function sanitizeAmount(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

export interface CreateGameOptions {
  readonly bankroll?: number;
  readonly bestBalance?: number;
  readonly decks?: number;
  readonly rng?: Rng;
  /** Rigged shoe used by tests; the last card is dealt first. */
  readonly shoe?: readonly Card[];
}

export function createGame(options: CreateGameOptions = {}): GameState {
  const bankroll = sanitizeAmount(options.bankroll, STARTING_BALANCE);
  const bestBalance = Math.max(sanitizeAmount(options.bestBalance, bankroll), bankroll);
  const shoe = options.shoe
    ? options.shoe.map((card) => ({ ...card }))
    : shuffle(buildShoe(options.decks ?? SHOE_DECKS), options.rng ?? Math.random);
  return {
    shoe,
    discard: [],
    player: [],
    dealer: [],
    phase: 'betting',
    bet: 0,
    bankroll,
    bestBalance,
    doubled: false,
    settlement: null,
    shoeReshuffled: false,
    needsReshuffle: false,
  };
}

/** Adds one chip (or any positive amount) to the pending bet during the betting phase. */
export function addBet(state: GameState, amount: number): ActionResult {
  if (state.phase !== 'betting') return failure(state, 'wrong-phase');
  if (!Number.isInteger(amount) || amount <= 0) return failure(state, 'invalid-amount');
  if (amount > state.bankroll) return failure(state, 'insufficient-chips');
  return success({
    ...state,
    bet: state.bet + amount,
    bankroll: state.bankroll - amount,
  });
}

/** Takes the pending bet back into the balance. */
export function clearBet(state: GameState): ActionResult {
  if (state.phase !== 'betting') return failure(state, 'wrong-phase');
  if (state.bet === 0) return success(state);
  return success({
    ...state,
    bet: 0,
    bankroll: state.bankroll + state.bet,
  });
}

export function canDeal(state: GameState): boolean {
  return state.phase === 'betting' && state.bet >= MIN_BET;
}

/** Collects the previous round and deals a new one. The player acts first. */
export function deal(state: GameState, rng: Rng = Math.random): ActionResult {
  if (state.phase !== 'betting') return failure(state, 'wrong-phase');
  if (state.bet < MIN_BET) return failure(state, state.bet === 0 ? 'no-bet' : 'bet-too-small');

  const previous = [...state.player, ...state.dealer].map((card) => ({ ...card, faceUp: true }));
  const pool = [...state.shoe, ...state.discard, ...previous];
  const mustShuffle = state.needsReshuffle || state.shoe.length < 4;
  if (pool.length < 4) return failure(state, 'shoe-empty');

  let shoe: Card[];
  let discard: Card[];
  let shoeReshuffled = false;
  if (mustShuffle) {
    shoe = shuffle(pool, rng);
    discard = [];
    shoeReshuffled = true;
  } else {
    shoe = [...state.shoe];
    discard = [...state.discard, ...previous];
  }

  const player: Card[] = [];
  const dealer: Card[] = [];
  const take = (faceUp: boolean): Card => {
    const card = shoe.pop()!;
    return { ...card, faceUp };
  };
  player.push(take(true));
  dealer.push(take(true));
  player.push(take(true));
  dealer.push(take(false));

  const next: GameState = {
    ...state,
    shoe,
    discard,
    player,
    dealer,
    phase: 'player',
    doubled: false,
    settlement: null,
    shoeReshuffled,
    needsReshuffle: false,
  };

  if (isBlackjack(player) || isBlackjack(dealer)) return success(settleRound(next));
  return success(next);
}

export function playerValue(state: GameState): HandValue {
  return handValue(state.player);
}

export function dealerValue(state: GameState): HandValue {
  return handValue(state.dealer);
}

export function canHit(state: GameState): boolean {
  return state.phase === 'player' && playerValue(state).total < 21;
}

export function canStand(state: GameState): boolean {
  return state.phase === 'player';
}

/** Doubling is legal on the first two cards when the balance covers a matching stake. */
export function canDouble(state: GameState): boolean {
  return (
    state.phase === 'player' &&
    state.player.length === 2 &&
    state.bet > 0 &&
    state.bankroll >= state.bet
  );
}

/** Draws one card for the player. A bust settles immediately. */
export function hit(state: GameState): ActionResult {
  if (state.phase !== 'player') return failure(state, 'wrong-phase');
  if (!canHit(state)) return failure(state, 'cannot-hit');
  if (state.shoe.length === 0) return failure(state, 'shoe-empty');

  const shoe = [...state.shoe];
  const card = { ...shoe.pop()!, faceUp: true };
  const next: GameState = { ...state, shoe, player: [...state.player, card] };
  if (handValue(next.player).total > 21) return success(settleRound(next));
  return success(next);
}

/** Ends the player's turn and turns over the dealer's hole card. */
export function stand(state: GameState): ActionResult {
  if (state.phase !== 'player') return failure(state, 'wrong-phase');
  return success({
    ...state,
    dealer: state.dealer.map((card) => ({ ...card, faceUp: true })),
    phase: 'dealer',
  });
}

/** Doubles the stake, draws exactly one card, then hands the turn to the dealer. */
export function double(state: GameState): ActionResult {
  if (state.phase !== 'player') return failure(state, 'wrong-phase');
  if (!canDouble(state)) return failure(state, 'cannot-double');
  if (state.shoe.length === 0) return failure(state, 'shoe-empty');

  const bet = state.bet * 2;
  const bankroll = state.bankroll - state.bet;
  const shoe = [...state.shoe];
  const card = { ...shoe.pop()!, faceUp: true };
  const dealer = state.dealer.map((entry) => ({ ...entry, faceUp: true }));
  const next: GameState = {
    ...state,
    shoe,
    player: [...state.player, card],
    dealer,
    bet,
    bankroll,
    doubled: true,
  };
  if (handValue(next.player).total > 21) return success(settleRound(next));
  return success({ ...next, phase: 'dealer' });
}

/**
 * Advances the dealer by one visible step: draw while under 17, otherwise settle.
 * Repeated calls let the UI animate one card at a time.
 */
export function dealerStep(state: GameState): ActionResult {
  if (state.phase !== 'dealer') return failure(state, 'wrong-phase');
  const dealer = state.dealer.map((card) => ({ ...card, faceUp: true }));
  if (handValue(dealer).total >= DEALER_STAND) return success(settleRound({ ...state, dealer }));
  if (state.shoe.length === 0) return failure(state, 'shoe-empty');

  const shoe = [...state.shoe];
  const card = { ...shoe.pop()!, faceUp: true };
  const nextDealer = [...dealer, card];
  const next: GameState = { ...state, shoe, dealer: nextDealer };
  if (handValue(nextDealer).total >= DEALER_STAND) return success(settleRound(next));
  return success(next);
}

function resolveResult(
  player: readonly Card[],
  dealer: readonly Card[],
): { result: HandResult; playerBust: boolean; dealerBust: boolean } {
  const playerTotal = handValue(player).total;
  const dealerTotal = handValue(dealer).total;
  const playerBlackjack = isBlackjack(player);
  const dealerBlackjack = isBlackjack(dealer);
  const playerBust = playerTotal > 21;
  const dealerBust = dealerTotal > 21;

  if (playerBust) return { result: 'loss', playerBust, dealerBust };
  if (dealerBust) return { result: 'win', playerBust, dealerBust };
  if (playerBlackjack && !dealerBlackjack) return { result: 'blackjack', playerBust, dealerBust };
  if (dealerBlackjack && !playerBlackjack) return { result: 'loss', playerBust, dealerBust };
  if (playerTotal > dealerTotal) return { result: 'win', playerBust, dealerBust };
  if (playerTotal < dealerTotal) return { result: 'loss', playerBust, dealerBust };
  return { result: 'push', playerBust, dealerBust };
}

/** Turns the dealer's hole card and pays the round. */
export function settleRound(state: GameState): GameState {
  const dealer = state.dealer.map((card) => ({ ...card, faceUp: true }));
  const resolved = resolveResult(state.player, dealer);
  const playerTotal = handValue(state.player).total;
  const dealerTotal = handValue(dealer).total;
  const bet = state.bet;
  let payout: number;
  if (resolved.result === 'blackjack') payout = bet + Math.floor((bet * 3) / 2);
  else if (resolved.result === 'win') payout = bet * 2;
  else if (resolved.result === 'push') payout = bet;
  else payout = 0;
  const bankroll = state.bankroll + payout;
  const settlement: Settlement = {
    result: resolved.result,
    bet,
    payout,
    net: payout - bet,
    playerTotal,
    dealerTotal,
    playerBust: resolved.playerBust,
    dealerBust: resolved.dealerBust,
    playerBlackjack: isBlackjack(state.player),
    dealerBlackjack: isBlackjack(dealer),
  };
  return {
    ...state,
    dealer,
    phase: 'settled',
    bankroll,
    bestBalance: Math.max(state.bestBalance, bankroll),
    settlement,
    needsReshuffle: state.shoe.length < RESHUFFLE_THRESHOLD,
  };
}

/** Returns to the betting phase after a settled round. Cards stay on the table until dealt. */
export function nextRound(state: GameState): ActionResult {
  if (state.phase !== 'settled') return failure(state, 'wrong-phase');
  return success({
    ...state,
    phase: 'betting',
    bet: 0,
    doubled: false,
    settlement: null,
    shoeReshuffled: false,
  });
}

/** Refills a broke balance back to the starting chips. Only legal below the minimum bet. */
export function resetBankroll(state: GameState): ActionResult {
  if (state.phase !== 'betting') return failure(state, 'wrong-phase');
  if (state.bankroll >= MIN_BET) return failure(state, 'not-broke');
  return success({
    ...state,
    bankroll: STARTING_BALANCE,
    bestBalance: Math.max(state.bestBalance, STARTING_BALANCE),
    bet: 0,
  });
}

export function formatChips(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface BlackjackProfile {
  readonly bankroll: number;
  readonly bestBalance: number;
  readonly rounds: number;
  readonly wins: number;
  readonly losses: number;
  readonly pushes: number;
  readonly blackjacks: number;
  readonly history: readonly HandResult[];
}

export const DEFAULT_PROFILE: BlackjackProfile = {
  bankroll: STARTING_BALANCE,
  bestBalance: STARTING_BALANCE,
  rounds: 0,
  wins: 0,
  losses: 0,
  pushes: 0,
  blackjacks: 0,
  history: [],
};

const HAND_RESULTS: ReadonlySet<string> = new Set<HandResult>(['blackjack', 'win', 'push', 'loss']);

function isHandResult(value: unknown): value is HandResult {
  return typeof value === 'string' && HAND_RESULTS.has(value);
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/** Cleans persisted profile data; corrupt or partial data falls back to safe defaults. */
export function sanitizeProfile(value: unknown): BlackjackProfile {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PROFILE };
  const record = value as Record<string, unknown>;
  const bankroll = sanitizeAmount(record.bankroll, STARTING_BALANCE);
  const bestBalance = Math.max(sanitizeAmount(record.bestBalance, bankroll), bankroll);
  const history = Array.isArray(record.history)
    ? record.history.filter(isHandResult).slice(-MAX_HISTORY)
    : [];
  return {
    bankroll,
    bestBalance,
    rounds: sanitizeCount(record.rounds),
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    pushes: sanitizeCount(record.pushes),
    blackjacks: sanitizeCount(record.blackjacks),
    history,
  };
}

/** Keeps the persisted balance in sync after betting or a refill. */
export function withBalance(
  profile: BlackjackProfile,
  bankroll: number,
  bestBalance: number,
): BlackjackProfile {
  const nextBankroll = sanitizeAmount(bankroll, profile.bankroll);
  const nextBest = Math.max(sanitizeAmount(bestBalance, profile.bestBalance), nextBankroll);
  return { ...profile, bankroll: nextBankroll, bestBalance: nextBest };
}

/**
 * Records one settled hand. `wins` counts every winning hand, blackjack included;
 * `blackjacks` is the natural-21 subset.
 */
export function applySettlement(
  profile: BlackjackProfile,
  settlement: Settlement,
  bankroll: number,
): BlackjackProfile {
  const nextBankroll = sanitizeAmount(bankroll, profile.bankroll);
  const history = [...profile.history, settlement.result].slice(-MAX_HISTORY);
  return {
    ...profile,
    bankroll: nextBankroll,
    bestBalance: Math.max(profile.bestBalance, nextBankroll),
    rounds: profile.rounds + 1,
    wins: profile.wins + (settlement.result === 'win' || settlement.result === 'blackjack' ? 1 : 0),
    losses: profile.losses + (settlement.result === 'loss' ? 1 : 0),
    pushes: profile.pushes + (settlement.result === 'push' ? 1 : 0),
    blackjacks:
      profile.blackjacks +
      (settlement.result === 'blackjack' && settlement.playerBlackjack ? 1 : 0),
    history,
  };
}
