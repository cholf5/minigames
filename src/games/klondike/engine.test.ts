import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KLONDIKE_SETTINGS,
  KlondikeEngine,
  RANKS,
  SUITS,
  createDeck,
  createEmptyStats,
  dealGame,
  formatDuration,
  isCompleteFoundations,
  isValidRun,
  recordWin,
  sanitizeSettings,
  sanitizeStats,
  shuffleDeck,
  statsForMode,
  type Card,
  type DrawMode,
  type KlondikeSnapshot,
  type Rank,
  type Suit,
} from './engine';

function makeCard(suit: Suit, rank: Rank, faceUp = true): Card {
  return { id: `${suit}-${rank}`, suit, rank, faceUp };
}

interface StateOptions {
  tableau?: Card[][];
  foundations?: Card[][];
  stock?: Card[];
  waste?: Card[];
  moves?: number;
  passes?: number;
}

function makeState(options: StateOptions = {}): KlondikeSnapshot {
  const tableau: Card[][] = options.tableau ?? SUITS.map((): Card[] => []);
  while (tableau.length < 7) tableau.push([]);
  return {
    tableau,
    foundations: options.foundations ?? SUITS.map(() => []),
    stock: options.stock ?? [],
    waste: options.waste ?? [],
    moves: options.moves ?? 0,
    passes: options.passes ?? 0,
    won: false,
  };
}

function foundationsThrough(rank: number): Card[][] {
  return SUITS.map((suit) =>
    RANKS.filter((value) => value <= rank).map((value) => makeCard(suit, value)),
  );
}

function allCards(snapshot: KlondikeSnapshot): Card[] {
  return [
    ...snapshot.tableau.flat(),
    ...snapshot.stock,
    ...snapshot.waste,
    ...snapshot.foundations.flat(),
  ];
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

describe('klondike deal and shuffle', () => {
  it('deals 52 unique cards into 7 tableau columns and a 24-card stock', () => {
    const snapshot = dealGame(mulberry32(7));
    expect(snapshot.tableau).toHaveLength(7);
    expect(snapshot.tableau.map((column) => column.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(snapshot.stock).toHaveLength(24);
    expect(snapshot.waste).toHaveLength(0);
    expect(snapshot.foundations).toHaveLength(4);
    expect(snapshot.foundations.every((pile) => pile.length === 0)).toBe(true);
    expect(snapshot.moves).toBe(0);
    expect(snapshot.passes).toBe(0);
    expect(snapshot.won).toBe(false);

    for (const column of snapshot.tableau) {
      column.forEach((card, index) => {
        expect(card.faceUp).toBe(index === column.length - 1);
      });
    }
    expect(snapshot.stock.every((card) => !card.faceUp)).toBe(true);

    const cards = allCards(snapshot);
    expect(cards).toHaveLength(52);
    expect(new Set(cards.map((card) => card.id)).size).toBe(52);
    expect(new Set(cards.map((card) => card.id))).toEqual(
      new Set(createDeck().map((card) => card.id)),
    );
  });

  it('shuffles with Fisher–Yates and is deterministic for an injected random source', () => {
    let calls = 0;
    const counted = () => {
      calls += 1;
      return 0.5;
    };
    const shuffled = shuffleDeck(createDeck(), counted);
    expect(calls).toBe(51);
    expect(new Set(shuffled.map((card) => card.id)).size).toBe(52);

    const first = dealGame(mulberry32(99));
    const second = dealGame(mulberry32(99));
    expect(allCards(first).map((card) => card.id)).toEqual(allCards(second).map((card) => card.id));

    const different = dealGame(mulberry32(100));
    expect(allCards(different).map((card) => card.id)).not.toEqual(
      allCards(first).map((card) => card.id),
    );
  });

  it('clamps out-of-range random values instead of dropping cards', () => {
    for (const value of [-3, 0, 1, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const snapshot = dealGame(() => value);
      const cards = allCards(snapshot);
      expect(cards).toHaveLength(52);
      expect(new Set(cards.map((card) => card.id)).size).toBe(52);
    }
  });
});

describe('klondike stacking rules', () => {
  it('stacks descending ranks with alternating colours and only Kings on empty columns', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        tableau: [[makeCard('spades', 8)], [makeCard('hearts', 9)], [makeCard('clubs', 9)], []],
      }),
    });

    expect(engine.canMove({ zone: 'tableau', column: 0, index: 0 }, 1)).toBe(true);
    expect(engine.canMove({ zone: 'tableau', column: 0, index: 0 }, 2)).toBe(false);
    expect(engine.canMove({ zone: 'tableau', column: 0, index: 0 }, 3)).toBe(false);

    const king = new KlondikeEngine({
      state: makeState({ tableau: [[makeCard('clubs', 13)], [makeCard('spades', 12)], []] }),
    });
    expect(king.canMove({ zone: 'tableau', column: 0, index: 0 }, 2)).toBe(true);
    expect(king.canMove({ zone: 'tableau', column: 1, index: 0 }, 2)).toBe(false);
  });

  it('only accepts ascending same-suit cards on foundations', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        tableau: [[makeCard('spades', 1)], [makeCard('spades', 2)], [makeCard('hearts', 2)]],
        foundations: [[makeCard('spades', 1)], [], [], []],
      }),
    });
    expect(engine.canSendToFoundation({ zone: 'tableau', column: 1, index: 0 })).toBe(true);
    expect(engine.canSendToFoundation({ zone: 'tableau', column: 2, index: 0 })).toBe(false);

    const empty = new KlondikeEngine({
      state: makeState({ tableau: [[makeCard('spades', 2)], [makeCard('hearts', 1)]] }),
    });
    expect(empty.canSendToFoundation({ zone: 'tableau', column: 0, index: 0 })).toBe(false);
    expect(empty.canSendToFoundation({ zone: 'tableau', column: 1, index: 0 })).toBe(true);
  });

  it('validates movable runs', () => {
    expect(
      isValidRun([makeCard('spades', 13), makeCard('hearts', 12), makeCard('clubs', 11)]),
    ).toBe(true);
    expect(
      isValidRun([makeCard('spades', 13), makeCard('hearts', 12), makeCard('diamonds', 11)]),
    ).toBe(false);
    expect(isValidRun([makeCard('spades', 13), makeCard('hearts', 12, false)])).toBe(false);
    expect(isValidRun([])).toBe(false);
  });
});

describe('klondike moves', () => {
  it('moves a whole run and returns an isolated snapshot', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        tableau: [
          [makeCard('spades', 13), makeCard('hearts', 12), makeCard('spades', 11)],
          [makeCard('clubs', 13)],
          [],
        ],
      }),
    });
    const before = engine.snapshot;
    const outcome = engine.move({ zone: 'tableau', column: 0, index: 1 }, 1);
    expect(outcome).toEqual({
      kind: 'move',
      from: 'tableau',
      toColumn: 1,
      count: 2,
      flipped: false,
      won: false,
    });
    expect(engine.tableau[0]!.map((card) => card.id)).toEqual(['spades-13']);
    expect(engine.tableau[1]!.map((card) => card.id)).toEqual([
      'clubs-13',
      'hearts-12',
      'spades-11',
    ]);
    expect(engine.moves).toBe(1);
    expect(before.tableau[0]).toHaveLength(3);
    expect(before.moves).toBe(0);
  });

  it('flips the exposed tableau card and undo restores it', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        tableau: [
          [makeCard('diamonds', 12, false), makeCard('spades', 5)],
          [makeCard('hearts', 6)],
          [],
        ],
      }),
    });
    const outcome = engine.move({ zone: 'tableau', column: 0, index: 1 }, 1);
    expect(outcome.kind).toBe('move');
    if (outcome.kind === 'move') expect(outcome.flipped).toBe(true);
    expect(engine.tableau[0]![0]!.faceUp).toBe(true);
    expect(engine.moves).toBe(1);

    expect(engine.undo()).toBe(true);
    expect(engine.tableau[0]![0]!.faceUp).toBe(false);
    expect(engine.tableau[0]).toHaveLength(2);
    expect(engine.tableau[1]!.map((card) => card.id)).toEqual(['hearts-6']);
    expect(engine.moves).toBe(0);
  });

  it('moves the waste top card and removes it from the waste', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        waste: [makeCard('hearts', 1), makeCard('spades', 9)],
        tableau: [[makeCard('hearts', 10)], []],
      }),
    });
    expect(engine.canSelect({ zone: 'waste' })).toBe(true);
    const outcome = engine.move({ zone: 'waste' }, 0);
    expect(outcome.kind).toBe('move');
    expect(engine.waste.map((card) => card.id)).toEqual(['hearts-1']);
    expect(engine.tableau[0]!.map((card) => card.id)).toEqual(['hearts-10', 'spades-9']);
  });

  it('rejects invalid sources and targets', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        waste: [],
        tableau: [
          [makeCard('spades', 5, false), makeCard('hearts', 4)],
          [makeCard('hearts', 5), makeCard('hearts', 4)],
          [makeCard('clubs', 10)],
          [],
        ],
      }),
    });
    expect(engine.move({ zone: 'waste' }, 3)).toEqual({ kind: 'invalid', reason: 'empty-source' });
    expect(engine.move({ zone: 'tableau', column: 0, index: 0 }, 3)).toEqual({
      kind: 'invalid',
      reason: 'face-down',
    });
    expect(engine.move({ zone: 'tableau', column: 1, index: 0 }, 3)).toEqual({
      kind: 'invalid',
      reason: 'not-a-run',
    });
    expect(engine.move({ zone: 'tableau', column: 2, index: 0 }, 0)).toEqual({
      kind: 'invalid',
      reason: 'no-fit',
    });
    expect(engine.move({ zone: 'tableau', column: 2, index: 0 }, 2)).toEqual({
      kind: 'invalid',
      reason: 'same-column',
    });
    expect(engine.move({ zone: 'tableau', column: 2, index: 0 }, 9)).toEqual({
      kind: 'invalid',
      reason: 'out-of-range',
    });
    expect(engine.move({ zone: 'tableau', column: 9, index: 0 }, 0)).toEqual({
      kind: 'invalid',
      reason: 'out-of-range',
    });
    expect(engine.canSelect({ zone: 'tableau', column: 0, index: 0 })).toBe(false);
    expect(engine.canSelect({ zone: 'tableau', column: 2, index: 0 })).toBe(true);
  });
});

describe('klondike foundations', () => {
  it('sends an ace from the waste and then ascending cards from tableau tops', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        waste: [makeCard('spades', 1)],
        tableau: [[makeCard('spades', 2)], [makeCard('spades', 3), makeCard('hearts', 2)]],
      }),
    });
    const first = engine.sendToFoundation({ zone: 'waste' });
    expect(first).toMatchObject({
      kind: 'foundation',
      suit: 'spades',
      rank: 1,
      completedSuit: false,
      flipped: false,
      won: false,
    });
    expect(engine.foundations[0]!.map((card) => card.rank)).toEqual([1]);

    const second = engine.sendToFoundation({ zone: 'tableau', column: 0, index: 0 });
    expect(second).toMatchObject({ kind: 'foundation', rank: 2, source: 'tableau' });
    expect(engine.foundations[0]!.map((card) => card.rank)).toEqual([1, 2]);
    expect(engine.moves).toBe(2);

    expect(engine.sendToFoundation({ zone: 'tableau', column: 1, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'not-top',
    });
  });

  it('rejects wrong ranks, wrong suits, empty sources and face-down cards', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        waste: [],
        tableau: [[makeCard('hearts', 2)], [makeCard('spades', 3)], [makeCard('spades', 4, false)]],
        foundations: [[makeCard('spades', 1)], [], [], []],
      }),
    });
    expect(engine.sendToFoundation({ zone: 'waste' })).toEqual({
      kind: 'invalid',
      reason: 'empty-source',
    });
    expect(engine.sendToFoundation({ zone: 'tableau', column: 0, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'bad-fit',
    });
    expect(engine.sendToFoundation({ zone: 'tableau', column: 1, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'bad-fit',
    });
    expect(engine.sendToFoundation({ zone: 'tableau', column: 2, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'face-down',
    });
    expect(engine.sendToFoundation({ zone: 'tableau', column: 8, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'out-of-range',
    });
  });

  it('marks a completed suit and flips the exposed tableau card', () => {
    const foundations = foundationsThrough(12);
    const engine = new KlondikeEngine({
      state: makeState({
        foundations,
        tableau: [[makeCard('diamonds', 12, false), makeCard('hearts', 13)], []],
      }),
    });
    const outcome = engine.sendToFoundation({ zone: 'tableau', column: 0, index: 1 });
    expect(outcome).toMatchObject({ kind: 'foundation', completedSuit: true, flipped: true });
    expect(engine.foundations[1]!).toHaveLength(13);
    expect(engine.tableau[0]![0]!.faceUp).toBe(true);
  });
});

describe('klondike stock and waste', () => {
  it('draws one card by default and counts each draw as a move', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        stock: [
          makeCard('spades', 1, false),
          makeCard('hearts', 2, false),
          makeCard('clubs', 3, false),
        ],
      }),
    });
    const outcome = engine.draw();
    expect(outcome).toEqual({ kind: 'draw', count: 1, remaining: 2 });
    expect(engine.waste.map((card) => card.id)).toEqual(['clubs-3']);
    expect(engine.waste[0]!.faceUp).toBe(true);
    expect(engine.moves).toBe(1);
  });

  it('draws three cards when configured and orders the waste by draw order', () => {
    const engine = new KlondikeEngine({
      drawMode: 3,
      state: makeState({
        stock: [
          makeCard('spades', 1, false),
          makeCard('hearts', 2, false),
          makeCard('diamonds', 3, false),
          makeCard('clubs', 4, false),
        ],
      }),
    });
    expect(engine.draw()).toEqual({ kind: 'draw', count: 3, remaining: 1 });
    expect(engine.waste.map((card) => card.id)).toEqual(['clubs-4', 'diamonds-3', 'hearts-2']);
    expect(engine.draw()).toEqual({ kind: 'draw', count: 1, remaining: 0 });
    expect(engine.waste).toHaveLength(4);
  });

  it('recycles the waste in the correct order and tracks passes', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        stock: [
          makeCard('spades', 1, false),
          makeCard('hearts', 2, false),
          makeCard('clubs', 3, false),
        ],
      }),
    });
    engine.draw();
    engine.draw();
    engine.draw();
    expect(engine.stock).toHaveLength(0);
    const recycled = engine.draw();
    expect(recycled).toEqual({ kind: 'recycle', count: 3 });
    expect(engine.stock.map((card) => card.id)).toEqual(['spades-1', 'hearts-2', 'clubs-3']);
    expect(engine.stock.every((card) => !card.faceUp)).toBe(true);
    expect(engine.waste).toHaveLength(0);
    expect(engine.passes).toBe(1);
    expect(engine.draw()).toEqual({ kind: 'draw', count: 1, remaining: 2 });
    expect(engine.waste.map((card) => card.id)).toEqual(['clubs-3']);
  });

  it('reports an empty stock and waste without counting a move', () => {
    const engine = new KlondikeEngine({ state: makeState() });
    expect(engine.draw()).toEqual({ kind: 'empty' });
    expect(engine.moves).toBe(0);
  });

  it('undoes draws and recycles', () => {
    const engine = new KlondikeEngine({
      state: makeState({ stock: [makeCard('spades', 1, false), makeCard('hearts', 2, false)] }),
    });
    engine.draw();
    engine.draw();
    engine.draw();
    expect(engine.passes).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.passes).toBe(0);
    expect(engine.stock).toHaveLength(0);
    expect(engine.waste).toHaveLength(2);
  });
});

describe('klondike undo', () => {
  it('walks back multiple moves and reports availability', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        tableau: [[makeCard('spades', 13), makeCard('hearts', 12)], [makeCard('clubs', 13)], []],
      }),
    });
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);

    engine.move({ zone: 'tableau', column: 0, index: 1 }, 1);
    engine.move({ zone: 'tableau', column: 0, index: 0 }, 2);
    expect(engine.moves).toBe(2);
    expect(engine.canUndo).toBe(true);
    expect(engine.undoDepth).toBe(2);

    expect(engine.undo()).toBe(true);
    expect(engine.tableau[0]!.map((card) => card.id)).toEqual(['spades-13']);
    expect(engine.tableau[1]!.map((card) => card.id)).toEqual(['clubs-13', 'hearts-12']);
    expect(engine.moves).toBe(1);

    expect(engine.undo()).toBe(true);
    expect(engine.tableau[0]!.map((card) => card.id)).toEqual(['spades-13', 'hearts-12']);
    expect(engine.tableau[1]!.map((card) => card.id)).toEqual(['clubs-13']);
    expect(engine.moves).toBe(0);
    expect(engine.canUndo).toBe(false);
  });
});

describe('klondike auto-collect and victory', () => {
  it('only offers auto-collect when every tableau card is face up and the stock is empty', () => {
    const hidden = new KlondikeEngine({
      state: makeState({
        tableau: [[makeCard('spades', 13, false)]],
        stock: [makeCard('hearts', 1, false)],
      }),
    });
    expect(hidden.canAutoCollect).toBe(false);
    expect(hidden.autoCollectStep()).toBeNull();

    const ready = new KlondikeEngine({
      state: makeState({
        foundations: foundationsThrough(12),
        tableau: [
          [makeCard('spades', 13)],
          [makeCard('hearts', 13)],
          [makeCard('diamonds', 13)],
          [makeCard('clubs', 13)],
        ],
      }),
    });
    expect(ready.canAutoCollect).toBe(true);
  });

  it('finishes an endgame through auto-collect and locks the board', () => {
    const foundations = foundationsThrough(8);
    const tableau = [
      [
        makeCard('spades', 13),
        makeCard('hearts', 12),
        makeCard('spades', 11),
        makeCard('hearts', 10),
        makeCard('spades', 9),
      ],
      [
        makeCard('hearts', 13),
        makeCard('spades', 12),
        makeCard('hearts', 11),
        makeCard('spades', 10),
        makeCard('hearts', 9),
      ],
      [
        makeCard('diamonds', 13),
        makeCard('clubs', 12),
        makeCard('diamonds', 11),
        makeCard('clubs', 10),
        makeCard('diamonds', 9),
      ],
      [
        makeCard('clubs', 13),
        makeCard('diamonds', 12),
        makeCard('clubs', 11),
        makeCard('diamonds', 10),
        makeCard('clubs', 9),
      ],
      [],
      [],
      [],
    ];
    const engine = new KlondikeEngine({ state: makeState({ foundations, tableau }) });
    expect(engine.canAutoCollect).toBe(true);

    let steps = 0;
    let completedSuits = 0;
    while (!engine.won) {
      const step = engine.autoCollectStep();
      expect(step).not.toBeNull();
      if (!step) break;
      if (step.completedSuit) completedSuits += 1;
      steps += 1;
      expect(steps).toBeLessThanOrEqual(20);
    }
    expect(steps).toBe(20);
    expect(completedSuits).toBe(4);
    expect(engine.moves).toBe(20);
    expect(engine.won).toBe(true);
    expect(isCompleteFoundations(engine.foundations)).toBe(true);
    expect(engine.canAutoCollect).toBe(false);
    expect(engine.autoCollectStep()).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
    expect(engine.draw()).toEqual({ kind: 'ignored' });
    expect(engine.move({ zone: 'tableau', column: 0, index: 0 }, 1)).toEqual({ kind: 'ignored' });
    expect(engine.sendToFoundation({ zone: 'tableau', column: 0, index: 0 })).toEqual({
      kind: 'ignored',
    });
  });

  it('wins from a scripted endgame by sending the four kings', () => {
    const engine = new KlondikeEngine({
      state: makeState({
        foundations: foundationsThrough(12),
        tableau: [
          [makeCard('spades', 13)],
          [makeCard('hearts', 13)],
          [makeCard('diamonds', 13)],
          [makeCard('clubs', 13)],
          [],
          [],
          [],
        ],
      }),
    });
    const outcomes = [
      engine.sendToFoundation({ zone: 'tableau', column: 0, index: 0 }),
      engine.sendToFoundation({ zone: 'tableau', column: 1, index: 0 }),
      engine.sendToFoundation({ zone: 'tableau', column: 2, index: 0 }),
      engine.sendToFoundation({ zone: 'tableau', column: 3, index: 0 }),
    ];
    expect(outcomes.every((outcome) => outcome.kind === 'foundation')).toBe(true);
    outcomes.forEach((outcome) => {
      if (outcome.kind === 'foundation') expect(outcome.completedSuit).toBe(true);
      else throw new Error('expected a foundation move');
    });
    expect(engine.won).toBe(true);
    expect(engine.moves).toBe(4);
    expect(engine.foundations.map((pile) => pile.length)).toEqual([13, 13, 13, 13]);
  });

  it('marks a saved position as won when the foundations are complete', () => {
    const foundations = SUITS.map((suit) => RANKS.map((rank) => makeCard(suit, rank)));
    const engine = new KlondikeEngine({ state: makeState({ foundations }) });
    expect(engine.won).toBe(true);
  });
});

describe('klondike settings and stats', () => {
  it('sanitizes draw-mode settings', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_KLONDIKE_SETTINGS);
    expect(sanitizeSettings({ drawMode: 3 })).toEqual({ drawMode: 3 });
    expect(sanitizeSettings({ drawMode: 1 })).toEqual({ drawMode: 1 });
    expect(sanitizeSettings({ drawMode: 2 })).toEqual(DEFAULT_KLONDIKE_SETTINGS);
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_KLONDIKE_SETTINGS);
  });

  it('sanitizes corrupt stats', () => {
    expect(sanitizeStats(null)).toEqual(createEmptyStats());
    const cleaned = sanitizeStats({
      draw1: { wins: 2.9, bestMoves: -4, bestTimeSeconds: 12.7 },
      draw3: { wins: 'x', bestMoves: Number.NaN, bestTimeSeconds: Number.POSITIVE_INFINITY },
    });
    expect(cleaned.draw1).toEqual({ wins: 2, bestMoves: null, bestTimeSeconds: 12 });
    expect(cleaned.draw3).toEqual({ wins: 0, bestMoves: null, bestTimeSeconds: null });
  });

  it('records per-mode wins and only improves the best values', () => {
    const first = recordWin(createEmptyStats(), 1, 88, 120.4);
    expect(first.firstWin).toBe(true);
    expect(first.newBestMoves).toBe(true);
    expect(first.newBestTime).toBe(true);
    expect(statsForMode(first.stats, 1)).toEqual({
      wins: 1,
      bestMoves: 88,
      bestTimeSeconds: 120,
    });
    expect(statsForMode(first.stats, 3)).toEqual({
      wins: 0,
      bestMoves: null,
      bestTimeSeconds: null,
    });

    const worse = recordWin(first.stats, 1, 120, 300);
    expect(worse.firstWin).toBe(false);
    expect(worse.newBestMoves).toBe(false);
    expect(worse.newBestTime).toBe(false);
    expect(statsForMode(worse.stats, 1)).toEqual({
      wins: 2,
      bestMoves: 88,
      bestTimeSeconds: 120,
    });

    const better = recordWin(worse.stats, 1, 70, 90);
    expect(better.newBestMoves).toBe(true);
    expect(better.newBestTime).toBe(true);
    expect(statsForMode(better.stats, 1)).toEqual({
      wins: 3,
      bestMoves: 70,
      bestTimeSeconds: 90,
    });

    const draw3: DrawMode = 3;
    const third = recordWin(better.stats, draw3, 140, 240);
    expect(statsForMode(third.stats, 3)).toEqual({
      wins: 1,
      bestMoves: 140,
      bestTimeSeconds: 240,
    });
    expect(statsForMode(third.stats, 1).wins).toBe(3);
  });

  it('formats durations and degrades invalid values', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(-3)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(9.9)).toBe('0:09');
    expect(formatDuration(61)).toBe('1:01');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('restarts with a fresh deal and keeps the configured draw mode', () => {
    const engine = new KlondikeEngine({ drawMode: 3, random: mulberry32(5) });
    engine.draw();
    expect(engine.moves).toBe(1);
    engine.restart(mulberry32(5));
    expect(engine.drawMode).toBe(3);
    expect(engine.moves).toBe(0);
    expect(engine.tableau.map((column) => column.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(engine.stock).toHaveLength(24);
    expect(engine.canUndo).toBe(false);
  });
});
