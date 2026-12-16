import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  COLUMN_COUNT,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  INITIAL_TABLEAU_CARDS,
  MAX_UNDO_STEPS,
  RANKS,
  SET_SIZE,
  SUITS,
  SpiderEngine,
  TOTAL_SETS,
  canStackOnColumn,
  createDeck,
  dealGame,
  evaluateBest,
  formatDuration,
  getDifficulty,
  isCompleteSet,
  isDifficultyId,
  packedRun,
  sanitizeBestRecords,
  sanitizeDifficulty,
  settleColumns,
  shuffleDeck,
  type Card,
  type DifficultyId,
  type Rank,
  type SpiderSnapshot,
  type Suit,
} from './engine';

let cardSerial = 0;

function card(suit: Suit, rank: Rank, faceUp = true): Card {
  cardSerial += 1;
  return { id: `${suit}-${rank}-${cardSerial}`, suit, rank, faceUp };
}

function run(suit: Suit, high: Rank, low: Rank, faceUp = true): Card[] {
  const cards: Card[] = [];
  for (let rank = high; rank >= low; rank -= 1) cards.push(card(suit, rank as Rank, faceUp));
  return cards;
}

function kingToAce(suit: Suit, faceUp = true): Card[] {
  return run(suit, 13, 1, faceUp);
}

interface StateOptions {
  columns?: readonly (readonly Card[])[];
  stock?: readonly Card[];
  completedSets?: number;
  moves?: number;
  won?: boolean;
}

function makeState(options: StateOptions = {}): SpiderSnapshot {
  return {
    columns: Array.from({ length: COLUMN_COUNT }, (_, index) =>
      (options.columns?.[index] ?? []).map((value) => ({ ...value })),
    ),
    stock: (options.stock ?? []).map((value) => ({ ...value })),
    completedSets: options.completedSets ?? 0,
    moves: options.moves ?? 0,
    won: options.won ?? false,
  };
}

function allCards(snapshot: SpiderSnapshot): Card[] {
  return [...snapshot.columns.flat(), ...snapshot.stock];
}

function tenDealStock(topCardForColumnZero: Card): Card[] {
  const stock: Card[] = [];
  for (let index = 0; index < 9; index += 1) {
    stock.push(card('hearts', ((index % 6) + 2) as Rank, false));
  }
  stock.push(topCardForColumnZero);
  return stock;
}

describe('deck construction', () => {
  it('builds 104 unique cards for every difficulty with the right suit mix', () => {
    for (const info of DIFFICULTIES) {
      const deck = createDeck(info.id);
      expect(deck).toHaveLength(104);
      expect(new Set(deck.map((value) => value.id)).size).toBe(104);
      const suits = new Set(deck.map((value) => value.suit));
      expect([...suits].sort()).toEqual([...info.suits].sort());
      for (const suit of info.suits) {
        const suitCards = deck.filter((value) => value.suit === suit);
        expect(suitCards).toHaveLength(info.copies * RANKS.length);
        for (const rank of RANKS) {
          expect(suitCards.filter((value) => value.rank === rank)).toHaveLength(info.copies);
        }
      }
      expect(deck.every((value) => value.faceUp === false)).toBe(true);
    }
  });

  it('ships the expected one/two/four-suit compositions', () => {
    expect(createDeck('one-suit').every((value) => value.suit === 'spades')).toBe(true);
    const two = createDeck('two-suit');
    expect(two.filter((value) => value.suit === 'spades')).toHaveLength(52);
    expect(two.filter((value) => value.suit === 'hearts')).toHaveLength(52);
    const four = createDeck('four-suit');
    for (const suit of SUITS) {
      expect(four.filter((value) => value.suit === suit)).toHaveLength(26);
    }
  });

  it('shuffles deterministically without mutating the input', () => {
    const deck = createDeck('four-suit');
    const before = deck.map((value) => value.id);
    const first = shuffleDeck(deck, mulberry32(7));
    const second = shuffleDeck(deck, mulberry32(7));
    expect(first.map((value) => value.id)).toEqual(second.map((value) => value.id));
    expect(deck.map((value) => value.id)).toEqual(before);
    expect(first.map((value) => value.id)).not.toEqual(before);
  });

  it('deals the standard 10-column opening position', () => {
    const snapshot = dealGame('four-suit', mulberry32(11));
    expect(snapshot.columns).toHaveLength(COLUMN_COUNT);
    expect(snapshot.columns.map((column) => column.length)).toEqual([6, 6, 6, 6, 5, 5, 5, 5, 5, 5]);
    for (const column of snapshot.columns) {
      expect(column[column.length - 1]!.faceUp).toBe(true);
      expect(column.slice(0, -1).every((value) => !value.faceUp)).toBe(true);
    }
    expect(snapshot.stock).toHaveLength(50);
    expect(snapshot.stock.every((value) => !value.faceUp)).toBe(true);
    expect(snapshot.completedSets).toBe(0);
    expect(snapshot.moves).toBe(0);
    expect(snapshot.won).toBe(false);
    expect(allCards(snapshot)).toHaveLength(104);
    expect(allCards(snapshot).length).toBe(INITIAL_TABLEAU_CARDS + 50);
  });

  it('is reproducible with an injected RNG', () => {
    const first = dealGame('two-suit', mulberry32(99));
    const second = dealGame('two-suit', mulberry32(99));
    expect(first.columns.map((column) => column.map((value) => value.id))).toEqual(
      second.columns.map((column) => column.map((value) => value.id)),
    );
    expect(first.stock.map((value) => value.id)).toEqual(second.stock.map((value) => value.id));
  });
});

describe('packed runs and stacking', () => {
  it('accepts single face-up cards and packed same-suit runs', () => {
    expect(packedRun([card('spades', 5)], 0)).toEqual({
      run: [expect.objectContaining({ rank: 5 })],
    });
    const column = [...run('spades', 9, 6), card('spades', 5)];
    const result = packedRun(column, 1);
    expect('run' in result && result.run).toHaveLength(4);
    expect('run' in result && result.run.map((value) => value.rank)).toEqual([8, 7, 6, 5]);
  });

  it('rejects mixed-suit, gapped or face-down runs', () => {
    expect(packedRun([card('spades', 8), card('hearts', 7)], 0)).toEqual({
      error: 'not-packed',
    });
    expect(packedRun([card('spades', 8), card('spades', 6)], 0)).toEqual({
      error: 'not-packed',
    });
    expect(packedRun([card('spades', 8), card('spades', 7, false)], 0)).toEqual({
      error: 'face-down',
    });
    expect(packedRun([card('spades', 8)], 1)).toEqual({ error: 'out-of-range' });
    expect(packedRun([card('spades', 8)], -1)).toEqual({ error: 'out-of-range' });
  });

  it('stacks on any suit one rank higher but not lower, equal or face-down', () => {
    const seven = card('hearts', 7);
    expect(canStackOnColumn(seven, null)).toBe(true);
    expect(canStackOnColumn(seven, card('spades', 8))).toBe(true);
    expect(canStackOnColumn(seven, card('clubs', 8, false))).toBe(false);
    expect(canStackOnColumn(seven, card('spades', 7))).toBe(false);
    expect(canStackOnColumn(seven, card('spades', 6))).toBe(false);
  });

  it('does not let a face-down card be selected', () => {
    const engine = new SpiderEngine({
      state: makeState({ columns: [[card('spades', 9, false)]] }),
    });
    expect(engine.canSelect(0, 0)).toBe(false);
    expect(engine.getRun(0, 0)).toEqual({ error: 'face-down' });
  });
});

describe('moves', () => {
  it('moves a single card onto any suit one rank higher', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 8)], [card('hearts', 7)], [card('clubs', 9)]],
      }),
    });
    const outcome = engine.move(1, 0, 0);
    expect(outcome.kind).toBe('move');
    if (outcome.kind !== 'move') return;
    expect(outcome.count).toBe(1);
    expect(outcome.toColumn).toBe(0);
    expect(outcome.won).toBe(false);
    expect(engine.snapshot.columns[0]!.map((value) => value.rank)).toEqual([8, 7]);
    expect(engine.snapshot.columns[1]).toEqual([]);
    expect(engine.moves).toBe(1);
  });

  it('moves a packed same-suit run as one group', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('hearts', 9)], run('spades', 8, 6), []],
      }),
    });
    const outcome = engine.move(1, 0, 0);
    expect(outcome.kind).toBe('move');
    if (outcome.kind !== 'move') return;
    expect(outcome.count).toBe(3);
    expect(engine.snapshot.columns[0]!.map((value) => value.rank)).toEqual([9, 8, 7, 6]);
  });

  it('rejects mixed-suit groups, bad fits, same-column moves and face-down sources', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [
          [card('spades', 8), card('hearts', 7)],
          [card('clubs', 9)],
          [card('diamonds', 6)],
          [card('spades', 4, false)],
        ],
      }),
    });
    expect(engine.move(0, 0, 1)).toEqual({ kind: 'invalid', reason: 'not-packed' });
    expect(engine.move(1, 0, 2)).toEqual({ kind: 'invalid', reason: 'no-fit' });
    expect(engine.move(1, 0, 1)).toEqual({ kind: 'invalid', reason: 'same-column' });
    expect(engine.move(3, 0, 0)).toEqual({ kind: 'invalid', reason: 'face-down' });
    expect(engine.move(0, 0, 99)).toEqual({ kind: 'invalid', reason: 'out-of-range' });
    expect(engine.moves).toBe(0);
  });

  it('accepts any card into an empty column', () => {
    const engine = new SpiderEngine({
      state: makeState({ columns: [[card('diamonds', 12)], []] }),
    });
    expect(engine.canMove(0, 0, 1)).toBe(true);
    expect(engine.move(0, 0, 1).kind).toBe('move');
    expect(engine.snapshot.columns[1]!.map((value) => value.rank)).toEqual([12]);
  });

  it('flips the newly exposed top card after a move', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 10, false), card('hearts', 7)], [card('clubs', 8)]],
      }),
    });
    const outcome = engine.move(0, 1, 1);
    expect(outcome.kind).toBe('move');
    if (outcome.kind !== 'move') return;
    expect(outcome.flipped).toBe(true);
    expect(engine.snapshot.columns[0]![0]!.faceUp).toBe(true);
  });

  it('leaves the position untouched on an invalid move', () => {
    const engine = new SpiderEngine({
      state: makeState({ columns: [[card('spades', 8)], [card('hearts', 7)]] }),
    });
    const before = engine.snapshot;
    expect(engine.move(0, 0, 1)).toEqual({ kind: 'invalid', reason: 'no-fit' });
    expect(engine.snapshot).toEqual(before);
    expect(engine.canUndo).toBe(false);
  });
});

describe('completed sets', () => {
  it('recognises only a face-up K→A single-suit tail', () => {
    expect(isCompleteSet(kingToAce('spades'))).toBe(true);
    expect(isCompleteSet(kingToAce('spades', false))).toBe(false);
    expect(isCompleteSet(run('spades', 13, 2))).toBe(false);
    const mixed = kingToAce('spades');
    mixed[6] = card('hearts', 7);
    expect(isCompleteSet(mixed)).toBe(false);
  });

  it('removes a K→A run completed by a move and counts the set', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [run('spades', 13, 2), [card('spades', 1)], []],
      }),
    });
    const outcome = engine.move(1, 0, 0);
    expect(outcome.kind).toBe('move');
    if (outcome.kind !== 'move') return;
    expect(outcome.removed).toHaveLength(1);
    expect(outcome.removed[0]!.column).toBe(0);
    expect(outcome.removed[0]!.cards).toHaveLength(SET_SIZE);
    expect(outcome.completedSets).toBe(1);
    expect(engine.completedSets).toBe(1);
    expect(engine.snapshot.columns[0]).toEqual([]);
  });

  it('does not remove an almost-complete mixed-suit sequence', () => {
    const columns = [kingToAce('spades')];
    columns[0]![6] = card('hearts', 7);
    expect(settleColumns(columns).sets).toBe(0);
    expect(columns[0]).toHaveLength(SET_SIZE);
  });

  it('can clear more than one set from a column', () => {
    const columns = [[...kingToAce('spades'), ...kingToAce('spades')], kingToAce('hearts')];
    const settled = settleColumns(columns);
    expect(settled.sets).toBe(3);
    expect(columns[0]).toEqual([]);
    expect(columns[1]).toEqual([]);
  });

  it('also removes a set completed by a stock deal', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [
          run('spades', 13, 2),
          [card('hearts', 13)],
          [card('hearts', 12)],
          [card('hearts', 11)],
          [card('hearts', 10)],
          [card('hearts', 9)],
          [card('hearts', 8)],
          [card('hearts', 7)],
          [card('hearts', 6)],
          [card('hearts', 5)],
        ],
        stock: tenDealStock(card('spades', 1, false)),
      }),
    });
    const outcome = engine.deal();
    expect(outcome.kind).toBe('deal');
    if (outcome.kind !== 'deal') return;
    expect(outcome.removed).toHaveLength(1);
    expect(outcome.completedSets).toBe(1);
    expect(engine.snapshot.columns[0]).toEqual([]);
    expect(engine.stock).toHaveLength(0);
  });
});

describe('stock deals', () => {
  function freshStock(): Card[] {
    return Array.from({ length: 20 }, (_, index) =>
      card('diamonds', ((index % 13) + 1) as Rank, false),
    );
  }

  it('deals one face-up card to every column and counts one move', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [
          [card('spades', 5)],
          [card('spades', 6)],
          [card('spades', 7)],
          [card('spades', 8)],
          [card('spades', 9)],
          [card('spades', 10)],
          [card('spades', 11)],
          [card('spades', 12)],
          [card('spades', 13)],
          [card('spades', 4)],
        ],
        stock: freshStock(),
      }),
    });
    const outcome = engine.deal();
    expect(outcome.kind).toBe('deal');
    if (outcome.kind !== 'deal') return;
    expect(outcome.count).toBe(10);
    expect(outcome.remaining).toBe(10);
    expect(outcome.dealt.every((value) => value.card.faceUp)).toBe(true);
    expect(engine.snapshot.columns.every((column) => column.length === 2)).toBe(true);
    expect(engine.stock).toHaveLength(10);
    expect(engine.moves).toBe(1);
  });

  it('refuses to deal while a column is empty', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 5)], [], [card('spades', 6)], [card('spades', 7)]],
        stock: freshStock(),
      }),
    });
    const before = engine.snapshot;
    expect(engine.deal()).toEqual({ kind: 'invalid', reason: 'empty-column' });
    expect(engine.snapshot).toEqual(before);
    expect(engine.dealBlockedByEmptyColumn).toBe(true);
  });

  it('reports an empty stock and allows exactly five deals in a real game', () => {
    const engine = new SpiderEngine({ difficulty: 'one-suit', random: mulberry32(5) });
    expect(engine.stockDealsRemaining).toBe(5);
    for (let index = 0; index < 5; index += 1) {
      const outcome = engine.deal();
      expect(outcome.kind).toBe('deal');
      if (outcome.kind === 'deal') expect(outcome.remaining).toBe(50 - (index + 1) * 10);
    }
    expect(engine.stock).toHaveLength(0);
    expect(engine.deal()).toEqual({ kind: 'invalid', reason: 'empty-stock' });
    expect(engine.stockDealsRemaining).toBe(0);
  });
});

describe('winning and undo', () => {
  it('wins when the eighth set is cleared', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [run('spades', 13, 2), [card('spades', 1)]],
        completedSets: TOTAL_SETS - 1,
        moves: 41,
      }),
    });
    const outcome = engine.move(1, 0, 0);
    expect(outcome.kind).toBe('move');
    if (outcome.kind !== 'move') return;
    expect(outcome.won).toBe(true);
    expect(engine.won).toBe(true);
    expect(engine.completedSets).toBe(TOTAL_SETS);
    expect(engine.moves).toBe(42);
    expect(engine.canUndo).toBe(false);
    expect(engine.move(0, 0, 1)).toEqual({ kind: 'ignored' });
    expect(engine.deal()).toEqual({ kind: 'ignored' });
  });

  it('can undo a move, restoring the exposed card and counters', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 10, false), card('hearts', 7)], [card('clubs', 8)]],
        moves: 3,
      }),
    });
    engine.move(0, 1, 1);
    expect(engine.moves).toBe(4);
    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(3);
    expect(engine.snapshot.columns[0]!.map((value) => value.rank)).toEqual([10, 7]);
    expect(engine.snapshot.columns[0]![0]!.faceUp).toBe(false);
    expect(engine.snapshot.columns[1]!.map((value) => value.rank)).toEqual([8]);
    expect(engine.canUndo).toBe(false);
  });

  it('can undo a stock deal and a set removal', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [run('spades', 13, 2), [card('spades', 1)], [card('hearts', 13)]],
      }),
    });
    const before = engine.snapshot;
    engine.move(1, 0, 0);
    expect(engine.completedSets).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.snapshot).toEqual(before);

    const dealEngine = new SpiderEngine({
      state: makeState({
        columns: Array.from({ length: COLUMN_COUNT }, (_, index) => [
          card('hearts', ((index % 9) + 5) as Rank),
        ]),
        stock: Array.from({ length: 10 }, (_, index) =>
          card('clubs', ((index % 9) + 4) as Rank, false),
        ),
      }),
    });
    const dealBefore = dealEngine.snapshot;
    dealEngine.deal();
    expect(dealEngine.stock).toHaveLength(0);
    expect(dealEngine.undo()).toBe(true);
    expect(dealEngine.snapshot).toEqual(dealBefore);
  });

  it('ignores undo at the start and before any action', () => {
    const engine = new SpiderEngine({ difficulty: 'one-suit', random: mulberry32(1) });
    expect(engine.undo()).toBe(false);
    expect(engine.undoDepth).toBe(0);
  });

  it('caps the undo history', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 2)], [card('hearts', 1)], []],
      }),
    });
    for (let index = 0; index < MAX_UNDO_STEPS + 5; index += 1) {
      const outcome = index % 2 === 0 ? engine.move(1, 0, 0) : engine.move(0, 1, 1);
      expect(outcome.kind).toBe('move');
    }
    expect(engine.moves).toBe(MAX_UNDO_STEPS + 5);
    expect(engine.undoDepth).toBe(MAX_UNDO_STEPS);
  });

  it('restarts with a clean state and clock', () => {
    const engine = new SpiderEngine({
      state: makeState({ columns: [[card('spades', 2)]], moves: 9, completedSets: 2 }),
    });
    engine.begin(1000);
    engine.pause(2000);
    engine.resume(3000);
    expect(engine.elapsed(4000)).toBe(2000);
    engine.restart('four-suit', mulberry32(21));
    expect(engine.difficulty).toBe('four-suit');
    expect(engine.moves).toBe(0);
    expect(engine.completedSets).toBe(0);
    expect(engine.stock).toHaveLength(50);
    expect(engine.started).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.canUndo).toBe(false);
  });
});

describe('timer', () => {
  it('freezes while paused and resumes without counting the pause', () => {
    const engine = new SpiderEngine({ difficulty: 'one-suit', random: mulberry32(3) });
    expect(engine.elapsed(900)).toBe(0);
    engine.begin(1000);
    expect(engine.elapsed(1500)).toBe(500);
    engine.pause(2000);
    expect(engine.elapsed(5000)).toBe(1000);
    engine.pause(6000);
    engine.resume(3000);
    expect(engine.elapsed(4000)).toBe(2000);
    engine.finish(5000);
    expect(engine.elapsed(9000)).toBe(3000);
    engine.finish(10000);
    expect(engine.elapsed(10000)).toBe(3000);
  });
});

describe('hints', () => {
  it('suggests the move that exposes a face-down card', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 5, false), card('hearts', 4)], [card('clubs', 5)]],
      }),
    });
    expect(engine.hint()).toEqual({ kind: 'move', fromColumn: 0, index: 1, toColumn: 1 });
  });

  it('falls back to dealing when no move exists and the stock is usable', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: Array.from({ length: COLUMN_COUNT }, () => [card('spades', 13)]),
        stock: Array.from({ length: 10 }, (_, index) =>
          card('hearts', ((index % 9) + 2) as Rank, false),
        ),
      }),
    });
    expect(engine.hint()).toEqual({ kind: 'deal' });
  });

  it('returns null when the position is stuck and the stock is empty', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: Array.from({ length: COLUMN_COUNT }, (_, index) => [
          card(SUITS[index % SUITS.length]!, 13),
        ]),
      }),
    });
    expect(engine.hint()).toBeNull();
  });

  it('does not hint after a win', () => {
    const engine = new SpiderEngine({
      state: makeState({
        columns: [[card('spades', 5)]],
        completedSets: TOTAL_SETS,
      }),
    });
    expect(engine.won).toBe(true);
    expect(engine.hint()).toBeNull();
  });
});

describe('persistence helpers', () => {
  it('sanitizes best records, dropping corrupt entries', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords('nope')).toEqual({});
    expect(
      sanitizeBestRecords({
        'one-suit': { timeMs: 125000, moves: 88 },
        'two-suit': { timeMs: -1, moves: 10 },
        'four-suit': { timeMs: 'fast', moves: 10 },
        unknown: { timeMs: 1000, moves: 1 },
      }),
    ).toEqual({ 'one-suit': { timeMs: 125000, moves: 88 } });
    expect(
      sanitizeBestRecords({
        'two-suit': { timeMs: 12.9, moves: 7.8 },
      }),
    ).toEqual({ 'two-suit': { timeMs: 12, moves: 7 } });
  });

  it('evaluates first records and independent time/move improvements', () => {
    const first = evaluateBest({}, 'one-suit', 200000, 100);
    expect(first.record).toEqual({ timeMs: 200000, moves: 100 });
    expect(first.newBestTime).toBe(true);
    expect(first.newBestMoves).toBe(true);

    const faster = evaluateBest(first.best, 'one-suit', 150000, 120);
    expect(faster.record).toEqual({ timeMs: 150000, moves: 100 });
    expect(faster.newBestTime).toBe(true);
    expect(faster.newBestMoves).toBe(false);

    const fewer = evaluateBest(faster.best, 'one-suit', 180000, 80);
    expect(fewer.record).toEqual({ timeMs: 150000, moves: 80 });
    expect(fewer.newBestTime).toBe(false);
    expect(fewer.newBestMoves).toBe(true);

    const worse = evaluateBest(fewer.best, 'one-suit', 400000, 300);
    expect(worse.record).toEqual({ timeMs: 150000, moves: 80 });
    expect(worse.newBestTime).toBe(false);
    expect(worse.newBestMoves).toBe(false);
    expect(worse.best['two-suit']).toBeUndefined();
  });

  it('sanitizes difficulty selections', () => {
    expect(sanitizeDifficulty('two-suit')).toBe('two-suit');
    expect(sanitizeDifficulty('four-suit')).toBe('four-suit');
    expect(sanitizeDifficulty('nope')).toBe(DEFAULT_DIFFICULTY);
    expect(sanitizeDifficulty(null)).toBe(DEFAULT_DIFFICULTY);
    expect(isDifficultyId('one-suit')).toBe(true);
    expect(isDifficultyId('five-suit')).toBe(false);
    expect(getDifficulty('four-suit').copies).toBe(2);
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65_000)).toBe('01:05');
    expect(formatDuration(3_661_000)).toBe('1:01:01');
  });
});

describe('difficulty', () => {
  it('creates a reproducible engine for each difficulty', () => {
    for (const info of DIFFICULTIES) {
      const engine = new SpiderEngine({ difficulty: info.id, random: mulberry32(17) });
      expect(engine.difficulty).toBe(info.id);
      expect(allCards(engine.snapshot)).toHaveLength(104);
      expect(engine.columns).toHaveLength(COLUMN_COUNT);
      const suits = new Set(allCards(engine.snapshot).map((value) => value.suit));
      expect([...suits].sort()).toEqual([...info.suits].sort());
    }
  });

  it('exposes the engine difficulty id type', () => {
    const id: DifficultyId = 'one-suit';
    expect(getDifficulty(id).label).toBe('1 花色');
  });
});
