import { describe, expect, it } from 'vitest';
import {
  AI,
  COLORS,
  DEFAULT_SETTINGS,
  HAND_SIZE,
  HUMAN,
  buildDeck,
  cardLabel,
  chooseAiColor,
  chooseAiMove,
  createGame,
  drawCard,
  isPlayableCard,
  passAfterDraw,
  playCard,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  shuffle,
  topCard,
  type Card,
  type CardColor,
  type CardKind,
  type GameState,
  type Player,
  type Rng,
} from './engine';

function seededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function numberCard(color: CardColor, value: number, copy = 'a'): Card {
  return { id: `${color}-${value}-${copy}`, kind: 'number', color, value };
}

function actionCard(color: CardColor, kind: CardKind, copy = 'a'): Card {
  return { id: `${color}-${kind}-${copy}`, kind, color, value: null };
}

function wildCard(kind: 'wild' | 'wild4', index = 0): Card {
  return { id: `${kind}-${index}`, kind, color: null, value: null };
}

interface StateOptions {
  hands: [Card[], Card[]];
  deck?: Card[];
  discard?: Card[];
  current?: Player;
  activeColor?: CardColor;
  drawUsed?: boolean;
  drawnCardId?: string | null;
  status?: 'playing' | 'finished';
  winner?: Player | null;
  turn?: number;
}

function makeState(options: StateOptions): GameState {
  return {
    deck: options.deck ?? [],
    discard: options.discard ?? [numberCard('red', 5)],
    hands: options.hands,
    current: options.current ?? HUMAN,
    activeColor: options.activeColor ?? 'red',
    status: options.status ?? 'playing',
    winner: options.winner ?? null,
    turn: options.turn ?? 1,
    drawUsed: options.drawUsed ?? false,
    drawnCardId: options.drawnCardId ?? null,
  };
}

describe('deck', () => {
  it('has 108 unique cards with the documented composition', () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(108);
    expect(new Set(deck.map((card) => card.id)).size).toBe(108);
    for (const color of COLORS) {
      expect(deck.filter((card) => card.color === color)).toHaveLength(25);
    }
    expect(deck.filter((card) => card.kind === 'wild')).toHaveLength(4);
    expect(deck.filter((card) => card.kind === 'wild4')).toHaveLength(4);
    expect(deck.filter((card) => card.kind === 'number')).toHaveLength(76);
    expect(deck.filter((card) => card.kind === 'number' && card.value === 0)).toHaveLength(4);
    for (let value = 1; value <= 9; value += 1) {
      expect(deck.filter((card) => card.kind === 'number' && card.value === value)).toHaveLength(8);
    }
    for (const kind of ['skip', 'reverse', 'draw2'] as const) {
      expect(deck.filter((card) => card.kind === kind)).toHaveLength(8);
    }
  });

  it('shuffles without mutating and is reproducible with an injected RNG', () => {
    const source = [1, 2, 3, 4, 5, 6];
    const first = shuffle(source, seededRng(7));
    const second = shuffle(source, seededRng(7));
    expect(source).toEqual([1, 2, 3, 4, 5, 6]);
    expect(first).toEqual(second);
    expect([...first].sort((a, b) => a - b)).toEqual(source);
  });
});

describe('createGame', () => {
  it('deals seven cards each and flips a coloured card', () => {
    const game = createGame(seededRng(11));
    expect(game.hands[HUMAN]).toHaveLength(HAND_SIZE);
    expect(game.hands[AI]).toHaveLength(HAND_SIZE);
    expect(game.deck).toHaveLength(108 - HAND_SIZE * 2 - 1);
    expect(game.discard).toHaveLength(1);
    const top = topCard(game);
    expect(top.kind).toBe('number');
    expect(top.color).not.toBeNull();
    expect(game.activeColor).toBe(top.color);
    expect(game.current).toBe(HUMAN);
    expect(game.status).toBe('playing');
    expect(game.winner).toBeNull();
    expect(game.turn).toBe(1);
    expect(game.drawUsed).toBe(false);
  });

  it('is deterministic with the same seed and always opens on a number card', () => {
    const first = createGame(seededRng(99));
    const second = createGame(seededRng(99));
    expect(first).toEqual(second);
    for (let seed = 1; seed <= 30; seed += 1) {
      const top = topCard(createGame(seededRng(seed)));
      expect(top.kind).toBe('number');
      expect(top.color).not.toBeNull();
    }
  });
});

describe('playability', () => {
  const state = makeState({
    hands: [[], []],
    discard: [numberCard('red', 5)],
    activeColor: 'red',
  });

  it('accepts the same colour, the same number, the same action or a wild', () => {
    expect(isPlayableCard(state, numberCard('red', 9))).toBe(true);
    expect(isPlayableCard(state, numberCard('blue', 5))).toBe(true);
    expect(isPlayableCard(state, actionCard('red', 'skip'))).toBe(true);
    expect(isPlayableCard(state, wildCard('wild'))).toBe(true);
    expect(isPlayableCard(state, wildCard('wild4'))).toBe(true);
  });

  it('rejects a card with neither matching colour nor value', () => {
    expect(isPlayableCard(state, numberCard('blue', 9))).toBe(false);
    expect(isPlayableCard(state, actionCard('blue', 'skip'))).toBe(false);
  });

  it('matches action cards by function regardless of colour', () => {
    const skipTop = makeState({
      hands: [[], []],
      discard: [actionCard('red', 'skip')],
      activeColor: 'red',
    });
    expect(isPlayableCard(skipTop, actionCard('green', 'skip'))).toBe(true);
    expect(isPlayableCard(skipTop, actionCard('green', 'reverse'))).toBe(false);
    expect(isPlayableCard(skipTop, numberCard('green', 2))).toBe(false);
  });

  it('matches a wild top card only by the chosen colour', () => {
    const wildTop = makeState({
      hands: [[], []],
      discard: [wildCard('wild')],
      activeColor: 'green',
    });
    expect(isPlayableCard(wildTop, numberCard('green', 3))).toBe(true);
    expect(isPlayableCard(wildTop, numberCard('red', 3))).toBe(false);
    expect(isPlayableCard(wildTop, actionCard('green', 'skip'))).toBe(true);
  });
});

describe('playing cards', () => {
  it('moves the card to the discard pile and passes the turn', () => {
    const state = makeState({
      hands: [[numberCard('red', 7), numberCard('blue', 2)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
    });
    const result = playCard(state, HUMAN, 'red-7-a');
    expect(result.outcome.ok).toBe(true);
    expect(topCard(result.state).id).toBe('red-7-a');
    expect(result.state.activeColor).toBe('red');
    expect(result.state.hands[HUMAN].map((card) => card.id)).toEqual(['blue-2-a']);
    expect(result.state.current).toBe(AI);
    expect(result.state.turn).toBe(2);
    expect(result.outcome.extraTurn).toBe(false);
    expect(result.outcome.winner).toBeNull();
  });

  it('lets the same player continue after skip and reverse', () => {
    for (const kind of ['skip', 'reverse'] as const) {
      const state = makeState({
        hands: [[actionCard('red', kind), numberCard('blue', 2)], [numberCard('blue', 3)]],
        discard: [numberCard('red', 5)],
      });
      const result = playCard(state, HUMAN, `red-${kind}-a`);
      expect(result.outcome.ok).toBe(true);
      expect(result.state.current).toBe(HUMAN);
      expect(result.outcome.extraTurn).toBe(true);
      expect(result.outcome.skipped).toBe(true);
      expect(result.outcome.opponentDraw).toBe(0);
    }
  });

  it('makes the opponent draw two and skip after +2', () => {
    const state = makeState({
      hands: [[actionCard('red', 'draw2'), numberCard('blue', 2)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
      deck: [numberCard('green', 1), numberCard('green', 2), numberCard('green', 3)],
    });
    const result = playCard(state, HUMAN, 'red-draw2-a');
    expect(result.state.hands[AI]).toHaveLength(3);
    expect(result.state.deck).toHaveLength(1);
    expect(result.state.current).toBe(HUMAN);
    expect(result.outcome.opponentDraw).toBe(2);
    expect(result.outcome.extraTurn).toBe(true);
  });

  it('requires a colour for wild cards and updates the active colour', () => {
    const state = makeState({
      hands: [[wildCard('wild'), numberCard('blue', 2)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
    });
    const rejected = playCard(state, HUMAN, 'wild-0');
    expect(rejected.outcome.ok).toBe(false);
    expect(rejected.outcome.reason).toBe('need-color');
    expect(rejected.state).toBe(state);

    const result = playCard(state, HUMAN, 'wild-0', 'green');
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.chosenColor).toBe('green');
    expect(result.state.activeColor).toBe('green');
    expect(result.state.current).toBe(AI);
    expect(topCard(result.state).id).toBe('wild-0');
  });

  it('makes the opponent draw four and skip after wild +4', () => {
    const state = makeState({
      hands: [[wildCard('wild4'), numberCard('blue', 2)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
      deck: [
        numberCard('green', 1),
        numberCard('green', 2),
        numberCard('green', 3),
        numberCard('green', 4),
        numberCard('green', 5),
      ],
    });
    const result = playCard(state, HUMAN, 'wild4-0', 'yellow');
    expect(result.outcome.ok).toBe(true);
    expect(result.state.activeColor).toBe('yellow');
    expect(result.state.current).toBe(HUMAN);
    expect(result.state.hands[AI]).toHaveLength(5);
    expect(result.outcome.opponentDraw).toBe(4);
    expect(result.outcome.extraTurn).toBe(true);
  });

  it('finishes the game when the last card is played', () => {
    const state = makeState({
      hands: [[numberCard('red', 7)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
    });
    const result = playCard(state, HUMAN, 'red-7-a');
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.winner).toBe(HUMAN);
    expect(result.state.status).toBe('finished');
    expect(result.state.winner).toBe(HUMAN);
    expect(result.state.hands[HUMAN]).toHaveLength(0);

    const after = playCard(result.state, AI, 'blue-3-a');
    expect(after.outcome.ok).toBe(false);
    expect(after.outcome.reason).toBe('game-over');
  });

  it('rejects illegal cards, wrong turns and unknown ids', () => {
    const state = makeState({
      hands: [[numberCard('red', 7)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
    });
    expect(playCard(state, HUMAN, 'blue-3-a').outcome.reason).toBe('card-not-found');
    expect(playCard(state, HUMAN, 'red-8-a').outcome.reason).toBe('card-not-found');
    expect(playCard(state, AI, 'blue-3-a').outcome.reason).toBe('not-your-turn');

    const illegal = makeState({
      hands: [[numberCard('blue', 9)], [numberCard('green', 1)]],
      discard: [numberCard('red', 5)],
    });
    const result = playCard(illegal, HUMAN, 'blue-9-a');
    expect(result.outcome.reason).toBe('invalid-card');
    expect(result.state).toBe(illegal);
  });
});

describe('drawing', () => {
  it('keeps the turn when the drawn card is playable', () => {
    const state = makeState({
      hands: [[numberCard('blue', 2)], [numberCard('blue', 3)]],
      deck: [numberCard('red', 9)],
      discard: [numberCard('red', 5)],
    });
    const result = drawCard(state, HUMAN, seededRng(1));
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.card?.id).toBe('red-9-a');
    expect(result.outcome.playable).toBe(true);
    expect(result.outcome.autoPassed).toBe(false);
    expect(result.state.current).toBe(HUMAN);
    expect(result.state.drawUsed).toBe(true);
    expect(result.state.drawnCardId).toBe('red-9-a');
    expect(result.state.hands[HUMAN]).toHaveLength(2);
    expect(result.state.deck).toHaveLength(0);

    const secondDraw = drawCard(result.state, HUMAN);
    expect(secondDraw.outcome.ok).toBe(false);
    expect(secondDraw.outcome.reason).toBe('cannot-draw');

    const otherCard = playCard(result.state, HUMAN, 'blue-2-a');
    expect(otherCard.outcome.reason).toBe('must-play-drawn');

    const played = playCard(result.state, HUMAN, 'red-9-a');
    expect(played.outcome.ok).toBe(true);
    expect(played.state.hands[HUMAN].map((card) => card.id)).toEqual(['blue-2-a']);
    expect(played.state.current).toBe(AI);
    expect(played.state.drawUsed).toBe(false);
    expect(played.state.drawnCardId).toBeNull();
  });

  it('ends the turn automatically when the drawn card cannot be played', () => {
    const state = makeState({
      hands: [[numberCard('blue', 3)], [numberCard('green', 4)]],
      deck: [numberCard('blue', 2)],
      discard: [numberCard('red', 5)],
    });
    const result = drawCard(state, HUMAN);
    expect(result.outcome.playable).toBe(false);
    expect(result.outcome.autoPassed).toBe(true);
    expect(result.state.current).toBe(AI);
    expect(result.state.drawUsed).toBe(false);
    expect(result.state.hands[HUMAN]).toHaveLength(2);
  });

  it('lets the player pass after a playable draw, keeping the card', () => {
    const state = makeState({
      hands: [[numberCard('blue', 2)], [numberCard('blue', 3)]],
      deck: [numberCard('red', 9)],
      discard: [numberCard('red', 5)],
    });
    const drawn = drawCard(state, HUMAN);
    const passed = passAfterDraw(drawn.state, HUMAN);
    expect(passed.outcome.ok).toBe(true);
    expect(passed.state.current).toBe(AI);
    expect(passed.state.drawUsed).toBe(false);
    expect(passed.state.hands[HUMAN]).toHaveLength(2);

    const invalid = passAfterDraw(state, HUMAN);
    expect(invalid.outcome.ok).toBe(false);
    expect(invalid.outcome.reason).toBe('no-draw');
  });

  it('reshuffles the discard pile when the draw pile is empty', () => {
    const state = makeState({
      hands: [[numberCard('blue', 2)], [numberCard('blue', 3)]],
      deck: [],
      discard: [numberCard('red', 3), numberCard('red', 5)],
    });
    const result = drawCard(state, HUMAN, seededRng(4));
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.card?.id).toBe('red-3-a');
    expect(result.outcome.recycled).toBe(true);
    expect(result.state.deck).toHaveLength(0);
    expect(result.state.discard.map((card) => card.id)).toEqual(['red-5-a']);
  });

  it('handles a completely empty draw pile', () => {
    const state = makeState({
      hands: [[numberCard('blue', 2)], [numberCard('blue', 3)]],
      deck: [],
      discard: [numberCard('red', 5)],
    });
    const result = drawCard(state, HUMAN);
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.card).toBeNull();
    expect(result.outcome.autoPassed).toBe(true);
    expect(result.state.current).toBe(AI);
    expect(result.state.hands[HUMAN]).toHaveLength(1);
  });

  it('recycles during a +2 so the opponent still draws two cards', () => {
    const state = makeState({
      hands: [[actionCard('red', 'draw2'), numberCard('blue', 2)], [numberCard('blue', 3)]],
      discard: [numberCard('red', 5)],
      deck: [numberCard('green', 1)],
    });
    const result = playCard(state, HUMAN, 'red-draw2-a', undefined, seededRng(2));
    expect(result.outcome.ok).toBe(true);
    expect(result.outcome.opponentDraw).toBe(2);
    expect(result.outcome.deckRecycled).toBe(true);
    expect(result.state.hands[AI]).toHaveLength(3);
  });
});

describe('AI', () => {
  it('always returns a legal move for every difficulty and seed', () => {
    const base = makeState({
      hands: [
        [numberCard('red', 3), actionCard('green', 'skip')],
        [
          numberCard('red', 7),
          numberCard('blue', 5),
          actionCard('red', 'draw2'),
          wildCard('wild'),
          wildCard('wild4', 1),
        ],
      ],
      current: AI,
      discard: [numberCard('red', 5)],
      deck: [numberCard('green', 1), numberCard('green', 2)],
    });
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const move = chooseAiMove(base, difficulty, seededRng(seed));
        expect(move).not.toBeNull();
        const hand = base.hands[AI];
        const card = hand.find((item) => item.id === move?.cardId);
        expect(card).toBeDefined();
        expect(isPlayableCard(base, card!)).toBe(true);
        if (card!.color === null) {
          expect(COLORS).toContain(move!.chosenColor);
        } else {
          expect(move!.chosenColor).toBeNull();
        }
        const played = playCard(base, AI, move!.cardId, move!.chosenColor ?? undefined);
        expect(played.outcome.ok).toBe(true);
      }
    }
  });

  it('returns null when no legal card exists', () => {
    const state = makeState({
      hands: [[numberCard('red', 3)], [numberCard('blue', 9)]],
      current: AI,
      discard: [numberCard('red', 5)],
    });
    expect(chooseAiMove(state, 'hard', seededRng(5))).toBeNull();
  });

  it('only uses the drawn card after drawing', () => {
    const state = makeState({
      hands: [[numberCard('blue', 1)], [numberCard('red', 7), numberCard('red', 9)]],
      current: AI,
      discard: [numberCard('red', 5)],
      drawUsed: true,
      drawnCardId: 'red-9-a',
    });
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      const move = chooseAiMove(state, difficulty, seededRng(3));
      expect(move?.cardId).toBe('red-9-a');
    }
  });

  it('hard difficulty keeps wild cards while coloured cards remain', () => {
    const state = makeState({
      hands: [
        [
          numberCard('blue', 1),
          numberCard('green', 1),
          numberCard('blue', 2),
          numberCard('green', 2),
        ],
        [wildCard('wild'), numberCard('red', 3), numberCard('red', 7)],
      ],
      current: AI,
      discard: [numberCard('red', 5)],
    });
    for (let seed = 1; seed <= 20; seed += 1) {
      const move = chooseAiMove(state, 'hard', seededRng(seed));
      expect(move?.cardId).not.toBe('wild-0');
    }
  });

  it('hard difficulty attacks with wild +4 when the opponent is close to winning', () => {
    const state = makeState({
      hands: [[numberCard('blue', 1)], [wildCard('wild4'), numberCard('red', 3)]],
      current: AI,
      discard: [numberCard('red', 5)],
      deck: [
        numberCard('green', 1),
        numberCard('green', 2),
        numberCard('green', 3),
        numberCard('green', 4),
      ],
    });
    for (let seed = 1; seed <= 10; seed += 1) {
      const move = chooseAiMove(state, 'hard', seededRng(seed));
      expect(move?.cardId).toBe('wild4-0');
      expect(move?.chosenColor).not.toBeNull();
    }
  });

  it('chooses the strongest colour from the remaining hand', () => {
    const hand = [
      numberCard('red', 1),
      numberCard('red', 2),
      actionCard('red', 'skip'),
      numberCard('blue', 3),
    ];
    expect(chooseAiColor(hand, 'normal', seededRng(1))).toBe('red');
    expect(chooseAiColor(hand, 'hard', seededRng(1))).toBe('red');
    for (let seed = 1; seed <= 10; seed += 1) {
      expect(COLORS).toContain(chooseAiColor(hand, 'easy', seededRng(seed)));
    }
  });
});

describe('persistence helpers', () => {
  it('sanitises stored stats and records results', () => {
    expect(sanitizeStats(null)).toEqual({ wins: 0, losses: 0 });
    expect(sanitizeStats({ wins: 4.9, losses: -2 })).toEqual({ wins: 4, losses: 0 });
    expect(sanitizeStats({ wins: '3', losses: Number.NaN })).toEqual({ wins: 0, losses: 0 });
    expect(recordResult({ wins: 1, losses: 2 }, 'win')).toEqual({ wins: 2, losses: 2 });
    expect(recordResult({ wins: 1, losses: 2 }, 'loss')).toEqual({ wins: 1, losses: 3 });
  });

  it('sanitises settings and falls back to normal difficulty', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ difficulty: 'hard' })).toEqual({ difficulty: 'hard' });
    expect(sanitizeSettings({ difficulty: 'impossible' })).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings('nonsense')).toEqual({ difficulty: 'normal' });
  });

  it('labels cards for messages', () => {
    expect(cardLabel(numberCard('red', 7))).toBe('红色7');
    expect(cardLabel(actionCard('blue', 'skip'))).toBe('蓝色跳过');
    expect(cardLabel(actionCard('green', 'draw2'))).toBe('绿色+2');
    expect(cardLabel(wildCard('wild4'))).toBe('变色 +4');
  });
});
