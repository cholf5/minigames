import { describe, expect, it } from 'vitest';
import {
  COLUMN_COUNT,
  EMPTY_STATS,
  FREE_CELL_COUNT,
  FreeCellEngine,
  RANKS,
  SUITS,
  canPlaceOnFoundation,
  canStackOnColumn,
  cardLabel,
  createDeck,
  dealGame,
  formatDuration,
  isCompleteFoundations,
  isSafeFoundationCard,
  isValidRun,
  maxMoveCount,
  recordWin,
  sanitizeStats,
  shuffleDeck,
  type Card,
  type FreeCellSnapshot,
  type Rank,
  type Suit,
} from './engine';

function makeCard(suit: Suit, rank: Rank): Card {
  return { id: `${suit}-${rank}`, suit, rank };
}

function run(suit: Suit, high: Rank, low: Rank): Card[] {
  const cards: Card[] = [];
  for (let rank = high; rank >= low; rank -= 1) cards.push(makeCard(suit, rank as Rank));
  return cards;
}

interface StateOptions {
  columns?: (readonly Card[])[];
  freeCells?: (Card | null)[];
  foundations?: (readonly Card[])[];
  moves?: number;
  won?: boolean;
}

function makeState(options: StateOptions = {}): FreeCellSnapshot {
  return {
    columns: Array.from({ length: COLUMN_COUNT }, (_, index) =>
      (options.columns?.[index] ?? []).slice(),
    ),
    freeCells: Array.from({ length: FREE_CELL_COUNT }, (_, index) => {
      const card = options.freeCells?.[index];
      return card ? { ...card } : null;
    }),
    foundations: SUITS.map((_, index) =>
      (options.foundations?.[index] ?? []).map((c) => ({ ...c })),
    ),
    moves: options.moves ?? 0,
    won: options.won ?? false,
  };
}

function foundationsThrough(rank: number): Card[][] {
  return SUITS.map((suit) =>
    RANKS.filter((value) => value <= rank).map((value) => makeCard(suit, value)),
  );
}

function allCards(snapshot: FreeCellSnapshot): Card[] {
  return [
    ...snapshot.columns.flat(),
    ...snapshot.freeCells.filter((card): card is Card => card !== null),
    ...snapshot.foundations.flat(),
  ];
}

function nearWinColumns(): Card[][] {
  return [
    [
      makeCard('spades', 13),
      makeCard('hearts', 12),
      makeCard('spades', 11),
      makeCard('hearts', 10),
      makeCard('spades', 9),
      makeCard('hearts', 8),
      makeCard('spades', 7),
    ],
    [
      makeCard('hearts', 13),
      makeCard('spades', 12),
      makeCard('hearts', 11),
      makeCard('spades', 10),
      makeCard('hearts', 9),
      makeCard('spades', 8),
      makeCard('hearts', 7),
    ],
    [
      makeCard('diamonds', 13),
      makeCard('clubs', 12),
      makeCard('diamonds', 11),
      makeCard('clubs', 10),
      makeCard('diamonds', 9),
      makeCard('clubs', 8),
      makeCard('diamonds', 7),
    ],
    [
      makeCard('clubs', 13),
      makeCard('diamonds', 12),
      makeCard('clubs', 11),
      makeCard('diamonds', 10),
      makeCard('clubs', 9),
      makeCard('diamonds', 8),
      makeCard('clubs', 7),
    ],
    run('spades', 6, 1),
    run('hearts', 6, 1),
    run('diamonds', 6, 1),
    run('clubs', 6, 1),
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

describe('deck, shuffle and deal', () => {
  it('creates 52 unique cards, thirteen per suit', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((card) => card.id)).size).toBe(52);
    for (const suit of SUITS) {
      expect(deck.filter((card) => card.suit === suit)).toHaveLength(13);
    }
  });

  it('shuffles without losing cards and honours a seeded random source', () => {
    const deck = createDeck();
    const first = shuffleDeck(deck, mulberry32(11));
    const second = shuffleDeck(deck, mulberry32(11));
    expect(first.map((card) => card.id)).toEqual(second.map((card) => card.id));
    expect(new Set(first.map((card) => card.id)).size).toBe(52);
    expect(first.map((card) => card.id).sort()).toEqual(deck.map((card) => card.id).sort());
  });

  it('deals 7 cards to four columns and 6 to the rest', () => {
    const snapshot = dealGame(mulberry32(3));
    expect(snapshot.columns.map((column) => column.length)).toEqual([7, 7, 7, 7, 6, 6, 6, 6]);
    expect(snapshot.freeCells).toEqual([null, null, null, null]);
    expect(snapshot.foundations.every((pile) => pile.length === 0)).toBe(true);
    expect(snapshot.moves).toBe(0);
    expect(snapshot.won).toBe(false);
    expect(new Set(allCards(snapshot).map((card) => card.id)).size).toBe(52);
  });

  it('is deterministic for the same random source', () => {
    const first = dealGame(mulberry32(42));
    const second = dealGame(mulberry32(42));
    expect(first.columns.map((column) => column.map((card) => card.id))).toEqual(
      second.columns.map((column) => column.map((card) => card.id)),
    );
  });

  it('labels cards in Chinese for the UI', () => {
    expect(cardLabel(makeCard('spades', 1))).toBe('黑桃A');
    expect(cardLabel(makeCard('diamonds', 12))).toBe('方块Q');
  });
});

describe('stacking rules', () => {
  it('allows opposite colours one rank apart on a column', () => {
    expect(canStackOnColumn(makeCard('hearts', 12), makeCard('spades', 13))).toBe(true);
    expect(canStackOnColumn(makeCard('clubs', 12), makeCard('diamonds', 13))).toBe(true);
    expect(canStackOnColumn(makeCard('spades', 12), makeCard('clubs', 13))).toBe(false);
    expect(canStackOnColumn(makeCard('hearts', 12), makeCard('diamonds', 13))).toBe(false);
    expect(canStackOnColumn(makeCard('hearts', 11), makeCard('spades', 13))).toBe(false);
  });

  it('accepts any card on an empty column', () => {
    for (const rank of [1, 7, 13] as Rank[]) {
      expect(canStackOnColumn(makeCard('hearts', rank), null)).toBe(true);
    }
  });

  it('builds foundations from ace to king in one suit', () => {
    expect(canPlaceOnFoundation(makeCard('spades', 1), [])).toBe(true);
    expect(canPlaceOnFoundation(makeCard('spades', 2), [])).toBe(false);
    expect(canPlaceOnFoundation(makeCard('spades', 2), [makeCard('spades', 1)])).toBe(true);
    expect(canPlaceOnFoundation(makeCard('spades', 3), [makeCard('spades', 1)])).toBe(false);
    expect(canPlaceOnFoundation(makeCard('hearts', 2), [makeCard('spades', 1)])).toBe(false);
  });

  it('validates descending alternating runs', () => {
    expect(isValidRun([makeCard('spades', 9), makeCard('hearts', 8), makeCard('clubs', 7)])).toBe(
      true,
    );
    expect(isValidRun([makeCard('spades', 9), makeCard('clubs', 8)])).toBe(false);
    expect(isValidRun([makeCard('spades', 9), makeCard('hearts', 7)])).toBe(false);
    expect(isValidRun([makeCard('spades', 9)])).toBe(true);
    expect(isValidRun([])).toBe(false);
  });

  it('detects complete foundations', () => {
    expect(isCompleteFoundations(foundationsThrough(13))).toBe(true);
    expect(isCompleteFoundations(foundationsThrough(12))).toBe(false);
    expect(isCompleteFoundations([])).toBe(false);
  });
});

describe('supermove capacity', () => {
  it('follows (free cells + 1) × 2 ^ empty columns', () => {
    expect(maxMoveCount(0, 0)).toBe(1);
    expect(maxMoveCount(1, 0)).toBe(2);
    expect(maxMoveCount(0, 1)).toBe(2);
    expect(maxMoveCount(2, 2)).toBe(12);
    expect(maxMoveCount(4, 3)).toBe(40);
    expect(maxMoveCount(-2, -1)).toBe(1);
  });

  it('excludes an empty destination column from the staging count', () => {
    const state = makeState({
      columns: [
        [makeCard('spades', 10), makeCard('hearts', 9), makeCard('spades', 8)],
        [],
        [],
        [makeCard('spades', 7)],
        [makeCard('hearts', 7)],
        [makeCard('diamonds', 7)],
        [makeCard('clubs', 7)],
        [makeCard('spades', 6)],
      ],
      freeCells: [makeCard('clubs', 13), makeCard('diamonds', 13), null, null],
    });
    const engine = new FreeCellEngine({ state });
    // Two empty columns exist, but the destination is one of them → (2 + 1) × 2 ^ 1 = 6.
    expect(engine.moveCapacity({ zone: 'column', column: 1 })).toBe(6);
    // A non-empty destination may count every empty column → (2 + 1) × 2 ^ 2 = 12.
    expect(engine.moveCapacity({ zone: 'column', column: 0 })).toBe(12);
  });
});

describe('card movement', () => {
  it('moves a single top card onto a matching column', () => {
    const state = makeState({
      columns: [[makeCard('clubs', 13), makeCard('hearts', 8)], [makeCard('spades', 9)]],
    });
    const engine = new FreeCellEngine({ state });
    const source = { zone: 'column', column: 0, index: 1 } as const;
    expect(engine.canSelect(source)).toBe(true);
    expect(engine.canMove(source, { zone: 'column', column: 1 })).toBe(true);
    const outcome = engine.move(source, { zone: 'column', column: 1 });
    expect(outcome.kind).toBe('move');
    if (outcome.kind === 'move') {
      expect(outcome.count).toBe(1);
      expect(outcome.completedSuit).toBe(false);
    }
    expect(engine.columns[0]!.map((card) => card.id)).toEqual(['clubs-13']);
    expect(engine.columns[1]!.map((card) => card.id)).toEqual(['spades-9', 'hearts-8']);
    expect(engine.moves).toBe(1);
  });

  it('moves a whole valid run when capacity allows', () => {
    const state = makeState({
      columns: [
        [makeCard('spades', 9), makeCard('hearts', 8), makeCard('clubs', 7)],
        [makeCard('diamonds', 10)],
      ],
    });
    const engine = new FreeCellEngine({ state });
    const outcome = engine.move(
      { zone: 'column', column: 0, index: 0 },
      { zone: 'column', column: 1 },
    );
    expect(outcome.kind).toBe('move');
    if (outcome.kind === 'move') expect(outcome.count).toBe(3);
    expect(engine.columns[0]).toHaveLength(0);
    expect(engine.columns[1]!.map((card) => card.id)).toEqual([
      'diamonds-10',
      'spades-9',
      'hearts-8',
      'clubs-7',
    ]);
  });

  it('rejects a run that needs more temporary space than available', () => {
    const state = makeState({
      columns: [
        [makeCard('spades', 9), makeCard('hearts', 8)],
        [makeCard('diamonds', 10)],
        [makeCard('spades', 7)],
        [makeCard('hearts', 7)],
        [makeCard('diamonds', 7)],
        [makeCard('clubs', 7)],
        [makeCard('spades', 6)],
        [makeCard('hearts', 6)],
      ],
      freeCells: [
        makeCard('clubs', 13),
        makeCard('diamonds', 13),
        makeCard('hearts', 13),
        makeCard('spades', 13),
      ],
    });
    const engine = new FreeCellEngine({ state });
    const before = engine.snapshot;
    const outcome = engine.move(
      { zone: 'column', column: 0, index: 0 },
      { zone: 'column', column: 1 },
    );
    expect(outcome).toEqual({ kind: 'invalid', reason: 'sequence-too-long' });
    expect(engine.snapshot).toEqual(before);
    expect(engine.moves).toBe(0);
  });

  it('counts an empty destination column against sequence moves', () => {
    const state = makeState({
      columns: [
        [makeCard('spades', 9), makeCard('hearts', 8)],
        [],
        [makeCard('spades', 7)],
        [makeCard('hearts', 7)],
        [makeCard('diamonds', 7)],
        [makeCard('clubs', 7)],
        [makeCard('spades', 6)],
        [makeCard('hearts', 6)],
      ],
      freeCells: [
        makeCard('clubs', 13),
        makeCard('diamonds', 13),
        makeCard('hearts', 13),
        makeCard('spades', 13),
      ],
    });
    const engine = new FreeCellEngine({ state });
    expect(
      engine.move({ zone: 'column', column: 0, index: 0 }, { zone: 'column', column: 1 }),
    ).toEqual({ kind: 'invalid', reason: 'sequence-too-long' });
    expect(
      engine.move({ zone: 'column', column: 0, index: 1 }, { zone: 'column', column: 1 }).kind,
    ).toBe('move');
  });

  it('allows any card into an empty column', () => {
    const engine = new FreeCellEngine({
      state: makeState({ columns: [[makeCard('hearts', 7)], []] }),
    });
    const outcome = engine.move(
      { zone: 'column', column: 0, index: 0 },
      { zone: 'column', column: 1 },
    );
    expect(outcome.kind).toBe('move');
    expect(engine.columns[1]![0]!.id).toBe('hearts-7');
  });

  it('rejects illegal sources and destinations', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 9), makeCard('hearts', 7)], [makeCard('diamonds', 13)]],
      }),
    });
    expect(
      engine.move({ zone: 'column', column: 0, index: -1 }, { zone: 'column', column: 1 }),
    ).toEqual({ kind: 'invalid', reason: 'out-of-range' });
    expect(
      engine.move({ zone: 'column', column: 6, index: 0 }, { zone: 'column', column: 1 }),
    ).toEqual({ kind: 'invalid', reason: 'out-of-range' });
    expect(
      engine.move({ zone: 'column', column: 0, index: 0 }, { zone: 'column', column: 1 }),
    ).toEqual({ kind: 'invalid', reason: 'not-a-run' });
    expect(
      engine.move({ zone: 'column', column: 0, index: 1 }, { zone: 'column', column: 0 }),
    ).toEqual({ kind: 'invalid', reason: 'same-column' });
    expect(engine.canSelect({ zone: 'column', column: 0, index: 0 })).toBe(false);
    expect(engine.canSelect({ zone: 'column', column: 0, index: 1 })).toBe(true);
    expect(engine.canSelect({ zone: 'freecell', cell: 0 })).toBe(false);
  });
});

describe('free cells', () => {
  it('moves one card into an empty cell and back out', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 5)], [makeCard('hearts', 6)]],
      }),
    });
    const source = { zone: 'column', column: 0, index: 0 } as const;
    expect(engine.move(source, { zone: 'freecell', cell: 2 }).kind).toBe('move');
    expect(engine.freeCells[2]?.id).toBe('spades-5');
    expect(engine.columns[0]).toHaveLength(0);

    const fromCell = { zone: 'freecell', cell: 2 } as const;
    expect(engine.canSelect(fromCell)).toBe(true);
    expect(engine.move(fromCell, { zone: 'column', column: 1 }).kind).toBe('move');
    expect(engine.columns[1]!.map((card) => card.id)).toEqual(['hearts-6', 'spades-5']);
    expect(engine.freeCells[2]).toBeNull();
  });

  it('rejects occupied cells and multi-card moves into a cell', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 9), makeCard('hearts', 8)], [makeCard('clubs', 4)]],
        freeCells: [makeCard('diamonds', 3), null, null, null],
      }),
    });
    expect(
      engine.move({ zone: 'column', column: 1, index: 0 }, { zone: 'freecell', cell: 0 }),
    ).toEqual({ kind: 'invalid', reason: 'cell-occupied' });
    expect(
      engine.move({ zone: 'column', column: 0, index: 0 }, { zone: 'freecell', cell: 1 }),
    ).toEqual({ kind: 'invalid', reason: 'not-single' });
    expect(
      engine.canMove({ zone: 'column', column: 0, index: 1 }, { zone: 'freecell', cell: 1 }),
    ).toBe(true);
  });

  it('moves a free-cell card straight to its foundation', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        freeCells: [makeCard('hearts', 1), null, null, null],
        foundations: [
          RANKS.filter((rank) => rank < 13).map((rank) => makeCard('spades', rank)),
          [],
          [],
          [],
        ],
      }),
    });
    const source = { zone: 'freecell', cell: 0 } as const;
    expect(engine.canSendToFoundation(source)).toBe(true);
    const outcome = engine.sendToFoundation(source);
    expect(outcome.kind).toBe('move');
    if (outcome.kind === 'move') expect(outcome.to.zone).toBe('foundation');
    expect(engine.foundations[1]!.map((card) => card.rank)).toEqual([1]);
    expect(engine.freeCells[0]).toBeNull();
  });
});

describe('foundations', () => {
  it('sends only the matching next card', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 1)], [makeCard('spades', 3)], [makeCard('hearts', 2)]],
      }),
    });
    const ace = { zone: 'column', column: 0, index: 0 } as const;
    expect(engine.canSendToFoundation(ace)).toBe(true);
    expect(engine.sendToFoundation(ace).kind).toBe('move');
    expect(engine.move(ace, { zone: 'foundation', index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'out-of-range',
    });
    const two = { zone: 'column', column: 2, index: 0 } as const;
    expect(engine.move(two, { zone: 'foundation', index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'bad-foundation',
    });
    const three = { zone: 'column', column: 1, index: 0 } as const;
    expect(engine.move(three, { zone: 'foundation', index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'bad-foundation',
    });
  });

  it('requires column sends to use the top card', () => {
    const engine = new FreeCellEngine({
      state: makeState({ columns: [[makeCard('spades', 1), makeCard('hearts', 13)]] }),
    });
    expect(engine.sendToFoundation({ zone: 'column', column: 0, index: 0 })).toEqual({
      kind: 'invalid',
      reason: 'not-top',
    });
    expect(engine.canSendToFoundation({ zone: 'column', column: 0, index: 0 })).toBe(false);
  });

  it('reports a completed suit and detects the win', () => {
    const foundations = foundationsThrough(13);
    foundations[0] = RANKS.filter((rank) => rank <= 12).map((rank) => makeCard('spades', rank));
    const engine = new FreeCellEngine({
      state: makeState({
        foundations,
        columns: [[makeCard('spades', 13)]],
      }),
    });
    expect(engine.won).toBe(false);
    const outcome = engine.sendToFoundation({ zone: 'column', column: 0, index: 0 });
    expect(outcome.kind).toBe('move');
    if (outcome.kind === 'move') {
      expect(outcome.completedSuit).toBe(true);
      expect(outcome.won).toBe(true);
    }
    expect(engine.won).toBe(true);
    expect(isCompleteFoundations(engine.foundations)).toBe(true);
    expect(engine.canAutoCollect).toBe(false);
    expect(engine.autoCollectStep()).toBeNull();
  });

  it('marks a pre-completed state as won on construction', () => {
    const engine = new FreeCellEngine({
      state: makeState({ foundations: foundationsThrough(13) }),
    });
    expect(engine.won).toBe(true);
    expect(engine.canSelect({ zone: 'freecell', cell: 0 })).toBe(false);
    expect(engine.move({ zone: 'freecell', cell: 0 }, { zone: 'column', column: 0 })).toEqual({
      kind: 'ignored',
    });
  });
});

describe('auto collect', () => {
  it('only considers cards that are safe against opposite-colour foundations', () => {
    const twoOfSpades = makeCard('spades', 2);
    expect(isSafeFoundationCard(twoOfSpades, [[], [], [], []])).toBe(false);
    expect(isSafeFoundationCard(makeCard('spades', 1), [[], [], [], []])).toBe(true);
    const oneRedAce = [[], [makeCard('hearts', 1)], [], []];
    expect(isSafeFoundationCard(twoOfSpades, oneRedAce)).toBe(false);
    const bothRedAces = [[], [makeCard('hearts', 1)], [makeCard('diamonds', 1)], []];
    expect(isSafeFoundationCard(twoOfSpades, bothRedAces)).toBe(true);
    expect(isSafeFoundationCard(makeCard('spades', 3), bothRedAces)).toBe(false);
    expect(
      isSafeFoundationCard(makeCard('spades', 3), [
        [],
        [makeCard('hearts', 2)],
        [makeCard('diamonds', 2)],
        [],
      ]),
    ).toBe(true);
  });

  it('sends a safe ace from the tableau and reports it', () => {
    const engine = new FreeCellEngine({
      state: makeState({ columns: [[makeCard('spades', 1)], [makeCard('hearts', 2)]] }),
    });
    expect(engine.canAutoCollect).toBe(true);
    const step = engine.autoCollectStep();
    expect(step?.card.id).toBe('spades-1');
    expect(step?.source.zone).toBe('column');
    expect(step?.won).toBe(false);
    expect(engine.foundations[0]!.map((card) => card.rank)).toEqual([1]);
    expect(engine.canAutoCollect).toBe(false);
  });

  it('holds a two back until the opposite foundations are ready', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 2)], [makeCard('hearts', 1)], [makeCard('diamonds', 1)]],
        foundations: [[makeCard('spades', 1)], [], [], []],
      }),
    });
    expect(engine.canAutoCollect).toBe(true);
    engine.autoCollectStep();
    engine.autoCollectStep();
    expect(engine.foundations[1]!.map((card) => card.rank)).toEqual([1]);
    expect(engine.foundations[2]!.map((card) => card.rank)).toEqual([1]);
    const step = engine.autoCollectStep();
    expect(step?.card.id).toBe('spades-2');
    expect(engine.foundations[0]!.map((card) => card.rank)).toEqual([1, 2]);
  });

  it('finishes a fully ordered near-win position in 52 safe steps', () => {
    const engine = new FreeCellEngine({ state: makeState({ columns: nearWinColumns() }) });
    expect(engine.won).toBe(false);
    let steps = 0;
    while (!engine.won) {
      const step = engine.autoCollectStep();
      if (!step) break;
      steps += 1;
    }
    expect(steps).toBe(52);
    expect(engine.won).toBe(true);
    expect(engine.foundations.map((pile) => pile.length)).toEqual([13, 13, 13, 13]);
    expect(engine.columns.every((column) => column.length === 0)).toBe(true);
    expect(engine.freeCells.every((card) => card === null)).toBe(true);
  });
});

describe('undo and restart', () => {
  it('restores the exact previous position and move count', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [[makeCard('spades', 9), makeCard('hearts', 8)], [makeCard('clubs', 9)]],
        moves: 4,
      }),
    });
    const before = engine.snapshot;
    expect(engine.canUndo).toBe(false);
    engine.move({ zone: 'column', column: 0, index: 1 }, { zone: 'column', column: 1 });
    expect(engine.moves).toBe(5);
    expect(engine.canUndo).toBe(true);
    expect(engine.undo()).toBe(true);
    expect(engine.snapshot).toEqual(before);
    expect(engine.moves).toBe(4);
    expect(engine.undo()).toBe(false);
  });

  it('undoes multi-card moves and free-cell moves', () => {
    const engine = new FreeCellEngine({
      state: makeState({
        columns: [
          [makeCard('spades', 9), makeCard('hearts', 8)],
          [makeCard('diamonds', 10)],
          [makeCard('clubs', 13)],
        ],
      }),
    });
    engine.move({ zone: 'column', column: 0, index: 0 }, { zone: 'column', column: 1 });
    engine.move({ zone: 'column', column: 2, index: 0 }, { zone: 'freecell', cell: 0 });
    expect(engine.moves).toBe(2);
    expect(engine.undo()).toBe(true);
    expect(engine.freeCells[0]).toBeNull();
    expect(engine.moves).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.columns[0]!.map((card) => card.id)).toEqual(['spades-9', 'hearts-8']);
    expect(engine.columns[1]!.map((card) => card.id)).toEqual(['diamonds-10']);
  });

  it('cannot undo after winning', () => {
    const foundations = foundationsThrough(13);
    foundations[0] = RANKS.filter((rank) => rank <= 12).map((rank) => makeCard('spades', rank));
    const engine = new FreeCellEngine({
      state: makeState({ foundations, columns: [[makeCard('spades', 13)]] }),
    });
    engine.sendToFoundation({ zone: 'column', column: 0, index: 0 });
    expect(engine.won).toBe(true);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
  });

  it('restarts with a fresh deal and clears undo history', () => {
    const engine = new FreeCellEngine({
      state: makeState({ moves: 9, columns: [[makeCard('spades', 1)]] }),
    });
    engine.move({ zone: 'column', column: 0, index: 0 }, { zone: 'freecell', cell: 1 });
    engine.restart(mulberry32(5));
    expect(engine.moves).toBe(0);
    expect(engine.won).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.columns.map((column) => column.length)).toEqual([7, 7, 7, 7, 6, 6, 6, 6]);
    expect(engine.freeCells.every((card) => card === null)).toBe(true);
  });
});

describe('persistence helpers', () => {
  it('sanitizes corrupt or legacy stats', () => {
    expect(sanitizeStats(null)).toEqual(EMPTY_STATS);
    expect(sanitizeStats('nope')).toEqual(EMPTY_STATS);
    expect(sanitizeStats({})).toEqual(EMPTY_STATS);
    expect(sanitizeStats({ wins: 3.9, bestMoves: 41.2, bestTimeSeconds: 12.8 })).toEqual({
      wins: 3,
      bestMoves: 41,
      bestTimeSeconds: 12,
    });
    expect(sanitizeStats({ wins: -2, bestMoves: 0, bestTimeSeconds: Number.NaN })).toEqual(
      EMPTY_STATS,
    );
  });

  it('records wins and keeps the best move count and time', () => {
    const first = recordWin(EMPTY_STATS, 120, 300);
    expect(first.firstWin).toBe(true);
    expect(first.newBestMoves).toBe(true);
    expect(first.newBestTime).toBe(true);
    expect(first.stats).toEqual({ wins: 1, bestMoves: 120, bestTimeSeconds: 300 });

    const faster = recordWin(first.stats, 140, 200);
    expect(faster.firstWin).toBe(false);
    expect(faster.newBestMoves).toBe(false);
    expect(faster.newBestTime).toBe(true);
    expect(faster.stats).toEqual({ wins: 2, bestMoves: 120, bestTimeSeconds: 200 });

    const fewer = recordWin(faster.stats, 90, 400);
    expect(fewer.newBestMoves).toBe(true);
    expect(fewer.newBestTime).toBe(false);
    expect(fewer.stats).toEqual({ wins: 3, bestMoves: 90, bestTimeSeconds: 200 });

    const clamped = recordWin(fewer.stats, 0, 0);
    expect(clamped.stats.wins).toBe(4);
    expect(clamped.stats.bestMoves).toBe(1);
    expect(clamped.stats.bestTimeSeconds).toBe(1);
  });

  it('formats durations', () => {
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(-4)).toBe('0:00');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
  });
});
