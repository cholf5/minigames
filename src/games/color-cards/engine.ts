/**
 * Pure rules for 色彩牌对战 (Color Cards).
 *
 * A two-player shedding game with a 108-card deck. The engine owns no timers and touches
 * no DOM: actions take the current state and return a new state plus a structured outcome,
 * so the React layer can animate freely and the rules stay fully unit-testable.
 *
 * House rules implemented here:
 * - The flip card is always a number card, so the opening turn has no surprise effect.
 * - Wild and Wild +4 may be played at any time (no "matching colour" restriction).
 * - Skip, Reverse, +2 and +4 all keep the turn with the player in a two-player game.
 * - After drawing, only the drawn card may be played; otherwise the player passes.
 */

export type Rng = () => number;

export const COLORS = ['red', 'yellow', 'green', 'blue'] as const;
export type CardColor = (typeof COLORS)[number];

export const COLOR_LABELS: Record<CardColor, string> = {
  red: '红',
  yellow: '黄',
  green: '绿',
  blue: '蓝',
};

export const COLOR_HEX: Record<CardColor, string> = {
  red: '#ef4b5f',
  yellow: '#f5c542',
  green: '#35c777',
  blue: '#4f8ef7',
};

export type CardKind = 'number' | 'skip' | 'reverse' | 'draw2' | 'wild' | 'wild4';

export interface Card {
  readonly id: string;
  readonly kind: CardKind;
  /** Wild cards have no colour until a colour is chosen. */
  readonly color: CardColor | null;
  /** 0–9 for number cards, otherwise null. */
  readonly value: number | null;
}

export type Player = 0 | 1;
export const HUMAN: Player = 0;
export const AI: Player = 1;
export const HAND_SIZE = 7;
export const DECK_SIZE = 108;

export type GameStatus = 'playing' | 'finished';

export interface GameState {
  readonly deck: readonly Card[];
  readonly discard: readonly Card[];
  readonly hands: readonly [readonly Card[], readonly Card[]];
  readonly current: Player;
  /** The colour that must currently be matched (chosen colour for wild cards). */
  readonly activeColor: CardColor;
  readonly status: GameStatus;
  readonly winner: Player | null;
  readonly turn: number;
  /** True once the current player has drawn this turn and may play only that card. */
  readonly drawUsed: boolean;
  readonly drawnCardId: string | null;
}

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  readonly id: Difficulty;
  readonly label: string;
  readonly hint: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', hint: '随手出牌，偶尔错过机会' },
  { id: 'normal', label: '普通', hint: '偏爱手牌多的颜色，适时进攻' },
  { id: 'hard', label: '困难', hint: '保留变色牌，对手手牌少时猛攻' },
];

const DIFFICULTY_SET: ReadonlySet<string> = new Set(DIFFICULTY_IDS);

export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && DIFFICULTY_SET.has(value);
}

export function isCardColor(value: unknown): value is CardColor {
  return typeof value === 'string' && (COLORS as readonly string[]).includes(value);
}

export function colorLabel(color: CardColor): string {
  return `${COLOR_LABELS[color]}色`;
}

export function cardLabel(card: Card): string {
  const prefix = card.color ? `${COLOR_LABELS[card.color]}色` : '';
  switch (card.kind) {
    case 'number':
      return `${prefix}${card.value ?? 0}`;
    case 'skip':
      return `${prefix}跳过`;
    case 'reverse':
      return `${prefix}反转`;
    case 'draw2':
      return `${prefix}+2`;
    case 'wild':
      return '变色牌';
    case 'wild4':
      return '变色 +4';
  }
}

/** Builds the original 108-card deck: 25 cards per colour plus 8 wild cards. */
export function buildDeck(): Card[] {
  const cards: Card[] = [];
  for (const color of COLORS) {
    cards.push({ id: `${color}-0`, kind: 'number', color, value: 0 });
    for (let value = 1; value <= 9; value += 1) {
      for (const copy of ['a', 'b'] as const) {
        cards.push({ id: `${color}-${value}-${copy}`, kind: 'number', color, value });
      }
    }
    for (const kind of ['skip', 'reverse', 'draw2'] as const) {
      for (const copy of ['a', 'b'] as const) {
        cards.push({ id: `${color}-${kind}-${copy}`, kind, color, value: null });
      }
    }
  }
  for (let index = 0; index < 4; index += 1) {
    cards.push({ id: `wild-${index}`, kind: 'wild', color: null, value: null });
    cards.push({ id: `wild4-${index}`, kind: 'wild4', color: null, value: null });
  }
  return cards;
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

export function otherPlayer(player: Player): Player {
  return player === HUMAN ? AI : HUMAN;
}

export function topCard(state: GameState): Card {
  const card = state.discard[state.discard.length - 1];
  if (!card) throw new Error('Discard pile is empty');
  return card;
}

/** Whether `card` may be played against the current discard top. */
export function isPlayableCard(state: GameState, card: Card): boolean {
  if (state.status !== 'playing') return false;
  if (card.color === null) return true;
  if (card.color === state.activeColor) return true;
  const top = state.discard[state.discard.length - 1];
  if (!top) return false;
  if (card.kind === 'number' && top.kind === 'number') {
    return card.value === top.value;
  }
  if (card.kind === 'skip' || card.kind === 'reverse' || card.kind === 'draw2') {
    return top.kind === card.kind;
  }
  return false;
}

export function playableCards(state: GameState, player: Player): Card[] {
  return state.hands[player].filter((card) => isPlayableCard(state, card));
}

export function createGame(rng: Rng = Math.random): GameState {
  const deck = shuffle(buildDeck(), rng);
  const hands: [Card[], Card[]] = [[], []];
  for (let round = 0; round < HAND_SIZE; round += 1) {
    hands[HUMAN].push(deck.pop()!);
    hands[AI].push(deck.pop()!);
  }
  let flip = deck.pop()!;
  while (flip.kind !== 'number' && deck.length > 0) {
    deck.unshift(flip);
    flip = deck.pop()!;
  }
  return {
    deck,
    discard: [flip],
    hands,
    current: HUMAN,
    activeColor: flip.color ?? COLORS[0]!,
    status: 'playing',
    winner: null,
    turn: 1,
    drawUsed: false,
    drawnCardId: null,
  };
}

export type ActionFailure =
  | 'game-over'
  | 'not-your-turn'
  | 'card-not-found'
  | 'invalid-card'
  | 'must-play-drawn'
  | 'need-color'
  | 'cannot-draw'
  | 'no-draw';

export interface PlayOutcome {
  readonly ok: boolean;
  readonly reason: ActionFailure | null;
  readonly card: Card | null;
  readonly chosenColor: CardColor | null;
  /** Cards the opponent actually drew because of this play. */
  readonly opponentDraw: number;
  /** True when the opponent loses their next turn. */
  readonly skipped: boolean;
  /** True when the same player keeps the turn. */
  readonly extraTurn: boolean;
  readonly deckRecycled: boolean;
  readonly winner: Player | null;
}

export interface PlayResult {
  readonly state: GameState;
  readonly outcome: PlayOutcome;
}

export interface DrawOutcome {
  readonly ok: boolean;
  readonly reason: ActionFailure | null;
  readonly card: Card | null;
  readonly playable: boolean;
  readonly autoPassed: boolean;
  readonly recycled: boolean;
}

export interface DrawResult {
  readonly state: GameState;
  readonly outcome: DrawOutcome;
}

export interface PassResult {
  readonly state: GameState;
  readonly outcome: { readonly ok: boolean; readonly reason: ActionFailure | null };
}

interface PileDraw {
  deck: Card[];
  discard: Card[];
  cards: Card[];
  recycled: boolean;
}

/** Draws up to `count` cards, reshuffling the discard pile (keeping its top card) as needed. */
function drawFromPile(
  deckInput: readonly Card[],
  discardInput: readonly Card[],
  count: number,
  rng: Rng,
): PileDraw {
  let deck = [...deckInput];
  let discard = [...discardInput];
  const cards: Card[] = [];
  let recycled = false;
  for (let index = 0; index < count; index += 1) {
    if (deck.length === 0) {
      if (discard.length <= 1) break;
      const top = discard[discard.length - 1]!;
      deck = shuffle(discard.slice(0, -1), rng);
      discard = [top];
      recycled = true;
    }
    const card = deck.pop();
    if (!card) break;
    cards.push(card);
  }
  return { deck, discard, cards, recycled };
}

function failure(state: GameState, reason: ActionFailure): PlayResult {
  return {
    state,
    outcome: {
      ok: false,
      reason,
      card: null,
      chosenColor: null,
      opponentDraw: 0,
      skipped: false,
      extraTurn: false,
      deckRecycled: false,
      winner: null,
    },
  };
}

/**
 * Plays `cardId` for `player`. Wild cards require `chosenColor`.
 * Effects are applied immediately so the caller only has to render the returned state.
 */
export function playCard(
  state: GameState,
  player: Player,
  cardId: string,
  chosenColor?: CardColor,
  rng: Rng = Math.random,
): PlayResult {
  if (state.status !== 'playing') return failure(state, 'game-over');
  if (state.current !== player) return failure(state, 'not-your-turn');
  const hand = state.hands[player];
  const card = hand.find((candidate) => candidate.id === cardId);
  if (!card) return failure(state, 'card-not-found');
  if (state.drawUsed && card.id !== state.drawnCardId) return failure(state, 'must-play-drawn');
  if (!isPlayableCard(state, card)) return failure(state, 'invalid-card');
  if (card.color === null && !isCardColor(chosenColor)) return failure(state, 'need-color');

  const chosen = card.color === null ? chosenColor! : null;
  const nextHand = hand.filter((candidate) => candidate.id !== card.id);
  const activeColor = chosen ?? card.color!;
  const discard = [...state.discard, card];
  const hands: [Card[], Card[]] = [[...state.hands[HUMAN]], [...state.hands[AI]]];
  hands[player] = nextHand;

  if (nextHand.length === 0) {
    return {
      state: {
        ...state,
        discard,
        hands,
        current: player,
        activeColor,
        status: 'finished',
        winner: player,
        turn: state.turn + 1,
        drawUsed: false,
        drawnCardId: null,
      },
      outcome: {
        ok: true,
        reason: null,
        card,
        chosenColor: chosen,
        opponentDraw: 0,
        skipped: false,
        extraTurn: false,
        deckRecycled: false,
        winner: player,
      },
    };
  }

  const opponent = otherPlayer(player);
  let nextCurrent: Player = opponent;
  let requestedDraw = 0;
  let skipped = false;
  switch (card.kind) {
    case 'skip':
    case 'reverse':
      nextCurrent = player;
      skipped = true;
      break;
    case 'draw2':
      requestedDraw = 2;
      nextCurrent = player;
      skipped = true;
      break;
    case 'wild4':
      requestedDraw = 4;
      nextCurrent = player;
      skipped = true;
      break;
    default:
      break;
  }

  let deck = [...state.deck];
  let nextDiscard = discard;
  let recycled = false;
  let opponentDraw = 0;
  if (requestedDraw > 0) {
    const pile = drawFromPile(deck, nextDiscard, requestedDraw, rng);
    deck = pile.deck;
    nextDiscard = pile.discard;
    recycled = pile.recycled;
    opponentDraw = pile.cards.length;
    hands[opponent] = [...hands[opponent], ...pile.cards];
  }

  const extraTurn = nextCurrent === player;
  return {
    state: {
      ...state,
      deck,
      discard: nextDiscard,
      hands,
      current: nextCurrent,
      activeColor,
      status: 'playing',
      winner: null,
      turn: state.turn + 1,
      drawUsed: false,
      drawnCardId: null,
    },
    outcome: {
      ok: true,
      reason: null,
      card,
      chosenColor: chosen,
      opponentDraw,
      skipped,
      extraTurn,
      deckRecycled: recycled,
      winner: null,
    },
  };
}

export function canDraw(state: GameState, player: Player): boolean {
  return state.status === 'playing' && state.current === player && !state.drawUsed;
}

/**
 * Draws one card. A playable draw keeps the turn with `drawUsed = true` so the UI can ask
 * the player to play it or pass; an unplayable draw ends the turn automatically.
 */
export function drawCard(state: GameState, player: Player, rng: Rng = Math.random): DrawResult {
  if (state.status !== 'playing') {
    return {
      state,
      outcome: {
        ok: false,
        reason: 'game-over',
        card: null,
        playable: false,
        autoPassed: false,
        recycled: false,
      },
    };
  }
  if (state.current !== player) {
    return {
      state,
      outcome: {
        ok: false,
        reason: 'not-your-turn',
        card: null,
        playable: false,
        autoPassed: false,
        recycled: false,
      },
    };
  }
  if (state.drawUsed) {
    return {
      state,
      outcome: {
        ok: false,
        reason: 'cannot-draw',
        card: null,
        playable: false,
        autoPassed: false,
        recycled: false,
      },
    };
  }

  const pile = drawFromPile(state.deck, state.discard, 1, rng);
  const card = pile.cards[0];
  if (!card) {
    return {
      state: {
        ...state,
        current: otherPlayer(player),
        turn: state.turn + 1,
        drawUsed: false,
        drawnCardId: null,
      },
      outcome: {
        ok: true,
        reason: null,
        card: null,
        playable: false,
        autoPassed: true,
        recycled: false,
      },
    };
  }

  const hands: [Card[], Card[]] = [[...state.hands[HUMAN]], [...state.hands[AI]]];
  hands[player] = [...hands[player], card];
  const candidate: GameState = {
    ...state,
    deck: pile.deck,
    discard: pile.discard,
    hands,
  };
  const playable = isPlayableCard(candidate, card);

  if (playable) {
    return {
      state: {
        ...candidate,
        current: player,
        turn: state.turn + 1,
        drawUsed: true,
        drawnCardId: card.id,
      },
      outcome: {
        ok: true,
        reason: null,
        card,
        playable: true,
        autoPassed: false,
        recycled: pile.recycled,
      },
    };
  }

  return {
    state: {
      ...candidate,
      current: otherPlayer(player),
      turn: state.turn + 1,
      drawUsed: false,
      drawnCardId: null,
    },
    outcome: {
      ok: true,
      reason: null,
      card,
      playable: false,
      autoPassed: true,
      recycled: pile.recycled,
    },
  };
}

export function canPassAfterDraw(state: GameState, player: Player): boolean {
  return state.status === 'playing' && state.current === player && state.drawUsed;
}

/** Ends the turn after a draw, keeping the drawn card in hand. */
export function passAfterDraw(state: GameState, player: Player): PassResult {
  if (state.status !== 'playing') {
    return { state, outcome: { ok: false, reason: 'game-over' } };
  }
  if (state.current !== player) {
    return { state, outcome: { ok: false, reason: 'not-your-turn' } };
  }
  if (!state.drawUsed) {
    return { state, outcome: { ok: false, reason: 'no-draw' } };
  }
  return {
    state: {
      ...state,
      current: otherPlayer(player),
      turn: state.turn + 1,
      drawUsed: false,
      drawnCardId: null,
    },
    outcome: { ok: true, reason: null },
  };
}

export interface AiMove {
  readonly cardId: string;
  readonly chosenColor: CardColor | null;
}

function normalScore(card: Card, state: GameState, player: Player): number {
  const hand = state.hands[player];
  const opponentHand = state.hands[otherPlayer(player)].length;
  const colorCount = card.color ? hand.filter((item) => item.color === card.color).length : 0;
  let score = colorCount;
  switch (card.kind) {
    case 'number':
      score += 3;
      break;
    case 'skip':
    case 'reverse':
      score += opponentHand <= 3 ? 6 : 2;
      break;
    case 'draw2':
      score += opponentHand <= 3 ? 8 : 3;
      break;
    case 'wild':
      score -= 7;
      break;
    case 'wild4':
      score += opponentHand <= 2 ? 10 : -6;
      break;
  }
  return score;
}

function hardScore(card: Card, state: GameState, player: Player): number {
  const hand = state.hands[player];
  const opponentHand = state.hands[otherPlayer(player)].length;
  const colorCount = card.color ? hand.filter((item) => item.color === card.color).length : 0;
  let score = colorCount * 2;
  switch (card.kind) {
    case 'number':
      score += opponentHand <= 2 ? 3 : 2;
      break;
    case 'skip':
      score += opponentHand <= 2 ? 10 : 3;
      break;
    case 'reverse':
      score += opponentHand <= 2 ? 9 : 2;
      break;
    case 'draw2':
      score += opponentHand <= 2 ? 12 : 4;
      break;
    case 'wild':
      score -= 9;
      break;
    case 'wild4':
      score += opponentHand <= 2 ? 14 : -10;
      break;
  }
  if (hand.length === 1) score += 100;
  return score;
}

function pickAiCard(
  cards: readonly Card[],
  state: GameState,
  player: Player,
  difficulty: Difficulty,
  rng: Rng,
): Card {
  if (cards.length === 1) return cards[0]!;
  if (difficulty === 'easy' || state.drawUsed) return cards[randomIndex(cards.length, rng)]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  let best: Card[] = [];
  for (const card of cards) {
    const score =
      difficulty === 'hard' ? hardScore(card, state, player) : normalScore(card, state, player);
    if (score > bestScore) {
      bestScore = score;
      best = [card];
    } else if (score === bestScore) {
      best.push(card);
    }
  }
  return best[randomIndex(best.length, rng)]!;
}

/**
 * Chooses a colour for a wild card. Easy picks at random; normal and hard follow the
 * colours the hand is strongest in, with hard preferring colours that keep action cards.
 */
export function chooseAiColor(
  hand: readonly Card[],
  difficulty: Difficulty,
  rng: Rng = Math.random,
): CardColor {
  if (difficulty === 'easy') return COLORS[randomIndex(COLORS.length, rng)]!;
  const counts = COLORS.map((color) => {
    const cards = hand.filter((card) => card.color === color);
    return {
      color,
      count: cards.length,
      actions: cards.filter((card) => card.kind !== 'number').length,
    };
  });
  const maxCount = Math.max(...counts.map((entry) => entry.count));
  let best = counts.filter((entry) => entry.count === maxCount);
  if (difficulty === 'hard') {
    const maxActions = Math.max(...best.map((entry) => entry.actions));
    best = best.filter((entry) => entry.actions === maxActions);
  }
  return best[randomIndex(best.length, rng)]!.color;
}

/**
 * Picks a legal card (and colour for wilds) for the player whose turn it is.
 * Returns null when no legal card exists — the caller should draw instead.
 */
export function chooseAiMove(
  state: GameState,
  difficulty: Difficulty,
  rng: Rng = Math.random,
): AiMove | null {
  if (state.status !== 'playing') return null;
  const player = state.current;
  const hand = state.hands[player];
  let legal = hand.filter((card) => isPlayableCard(state, card));
  if (state.drawUsed) legal = legal.filter((card) => card.id === state.drawnCardId);
  if (legal.length === 0) return null;
  const card = pickAiCard(legal, state, player, difficulty, rng);
  const remaining = hand.filter((item) => item.id !== card.id);
  const chosenColor = card.color === null ? chooseAiColor(remaining, difficulty, rng) : null;
  return { cardId: card.id, chosenColor };
}

export interface ColorCardsStats {
  readonly wins: number;
  readonly losses: number;
}

export const DEFAULT_STATS: ColorCardsStats = { wins: 0, losses: 0 };

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): ColorCardsStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
  };
}

export type GameResult = 'win' | 'loss';

export function recordResult(stats: ColorCardsStats, result: GameResult): ColorCardsStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  return { ...stats, losses: stats.losses + 1 };
}

export interface ColorCardsSettings {
  readonly difficulty: Difficulty;
}

export const DEFAULT_SETTINGS: ColorCardsSettings = { difficulty: DEFAULT_DIFFICULTY };

export function sanitizeSettings(value: unknown): ColorCardsSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_DIFFICULTY,
  };
}
