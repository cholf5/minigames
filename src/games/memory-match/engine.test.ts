import { describe, expect, it } from 'vitest';
import { Storage } from '../../core/Storage';
import { MemoryStorage, mulberry32 } from '../../test/helpers';
import {
  DIFFICULTIES,
  MemoryEngine,
  SYMBOL_IDS,
  buildDeck,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  sanitizeBestScores,
  type DifficultyId,
} from './engine';
import { SYMBOLS } from './symbols';

function seeded(seed = 42): () => number {
  return mulberry32(seed);
}

/** Returns a pair of indices holding the same symbol among hidden cards. */
function findMatchPair(engine: MemoryEngine): [number, number] {
  const seen = new Map<string, number>();
  for (let index = 0; index < engine.cards.length; index += 1) {
    if (engine.isMatched(index) || engine.isFaceUp(index)) continue;
    const symbol = engine.cards[index]!.symbol;
    const other = seen.get(symbol);
    if (other !== undefined) return [other, index];
    seen.set(symbol, index);
  }
  throw new Error('No available pair found');
}

/** Returns two hidden indices with different symbols. */
function findMismatchPair(engine: MemoryEngine): [number, number] {
  const hidden: number[] = [];
  for (let index = 0; index < engine.cards.length; index += 1) {
    if (!engine.isMatched(index) && !engine.isFaceUp(index)) hidden.push(index);
  }
  for (let a = 0; a < hidden.length; a += 1) {
    for (let b = a + 1; b < hidden.length; b += 1) {
      if (engine.cards[hidden[a]!]!.symbol !== engine.cards[hidden[b]!]!.symbol) {
        return [hidden[a]!, hidden[b]!];
      }
    }
  }
  throw new Error('No mismatch pair available');
}

describe('memory-match configuration', () => {
  it('defines three difficulties with even card counts and enough symbols', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => [item.cols, item.rows])).toEqual([
      [4, 3],
      [4, 4],
      [6, 6],
    ]);
    for (const item of DIFFICULTIES) {
      expect(item.cols * item.rows).toBe(item.pairs * 2);
      expect(item.pairs % 2).toBe(0);
      expect(item.pairs).toBeLessThanOrEqual(SYMBOL_IDS.length);
    }
    expect(SYMBOL_IDS).toHaveLength(SYMBOLS.length);
    expect(new Set(SYMBOL_IDS).size).toBe(SYMBOL_IDS.length);
    expect(SYMBOLS.length).toBeGreaterThanOrEqual(18);
  });

  it('validates difficulty ids and falls back safely', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(getDifficulty('hard').cols).toBe(6);
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
  });
});

describe('buildDeck', () => {
  it('builds two of each symbol and preserves the multiset after shuffling', () => {
    const deck = buildDeck(8, seeded(7));
    expect(deck).toHaveLength(16);
    const counts = new Map<string, number>();
    for (const card of deck) counts.set(card.symbol, (counts.get(card.symbol) ?? 0) + 1);
    expect(counts.size).toBe(8);
    expect([...counts.values()].every((count) => count === 2)).toBe(true);
    expect(new Set(deck.map((card) => card.id)).size).toBe(16);
  });

  it('is deterministic for a fixed rng and actually shuffles', () => {
    const first = buildDeck(6, seeded(1));
    const second = buildDeck(6, seeded(1));
    expect(second).toEqual(first);
    const ordered = Array.from({ length: 6 }, (_, index) => SYMBOL_IDS[index]!);
    const unshuffled = ordered.flatMap((symbol) => [symbol, symbol]);
    expect(first.map((card) => card.symbol)).not.toEqual(unshuffled);
    const different = buildDeck(6, seeded(999));
    expect(different.map((card) => card.symbol)).not.toEqual(first.map((card) => card.symbol));
  });

  it('rejects invalid pair counts', () => {
    expect(() => buildDeck(0)).toThrow();
    expect(() => buildDeck(1.5)).toThrow();
    expect(() => buildDeck(30)).toThrow();
  });
});

describe('MemoryEngine flipping rules', () => {
  it('starts with all cards face down and the clock idle', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded() });
    expect(engine.cards).toHaveLength(12);
    expect(engine.totalPairs).toBe(6);
    expect(engine.moves).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.matchedCount).toBe(0);
    expect(engine.faceUpIndices()).toEqual([]);
    expect(engine.elapsed(5000)).toBe(0);
  });

  it('flips a first card, starts the clock, and does not count a move yet', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded(3) });
    const outcome = engine.flip(0, 1000);
    expect(outcome.kind).toBe('first');
    expect(engine.isFaceUp(0)).toBe(true);
    expect(engine.moves).toBe(0);
    expect(engine.startedAt).toBe(1000);
    expect(engine.elapsed(4000)).toBe(3000);
    // Flipping the same card again is ignored.
    expect(engine.flip(0, 4100)).toEqual({ kind: 'noop', reason: 'already' });
  });

  it('keeps a matched pair face up, counts one move, and blocks re-flips', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded(5) });
    const [a, b] = findMatchPair(engine);
    engine.flip(a, 1000);
    const outcome = engine.flip(b, 3000);
    expect(outcome).toMatchObject({
      kind: 'match',
      symbol: engine.cards[a]!.symbol,
      matchedPairs: 1,
      totalPairs: 6,
      won: false,
      elapsedMs: 2000,
    });
    expect(engine.moves).toBe(1);
    expect(engine.matchedCount).toBe(2);
    expect(engine.isMatched(a)).toBe(true);
    expect(engine.isMatched(b)).toBe(true);
    expect(engine.isFaceUp(a)).toBe(true);
    expect(engine.isFaceUp(b)).toBe(true);
    expect(engine.flip(a, 3500)).toEqual({ kind: 'noop', reason: 'already' });
    expect(engine.flip(b, 3500)).toEqual({ kind: 'noop', reason: 'already' });
  });

  it('shows a mismatched pair, locks the board, then hides it', () => {
    const engine = new MemoryEngine({ difficulty: 'normal', rng: seeded(11) });
    const [a, b] = findMismatchPair(engine);
    engine.flip(a, 1000);
    const outcome = engine.flip(b, 2000);
    expect(outcome).toMatchObject({ kind: 'mismatch', indices: [a, b] });
    expect(engine.moves).toBe(1);
    expect(engine.matchedCount).toBe(0);
    expect(engine.isMismatch(a)).toBe(true);
    expect(engine.isMismatch(b)).toBe(true);
    expect(engine.isFaceUp(a)).toBe(true);
    expect(engine.isFaceUp(b)).toBe(true);
    expect(engine.busy).toBe(true);
    // Board is locked while the mismatch is displayed.
    expect(engine.flip(0, 2500)).toEqual({ kind: 'noop', reason: 'locked' });
    expect(engine.hideMismatch()).toEqual([a, b]);
    expect(engine.busy).toBe(false);
    expect(engine.isFaceUp(a)).toBe(false);
    expect(engine.isFaceUp(b)).toBe(false);
    expect(engine.hideMismatch()).toBeNull();
    // Board unlocks after hiding.
    const next = engine.flip(0, 3000);
    expect(next.kind).toBe('first');
  });

  it('rejects invalid indices', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded() });
    expect(engine.flip(-1, 1000)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.flip(99, 1000)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.flip(1.5, 1000)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.startedAt).toBeNull();
  });

  it('pauses and resumes the clock without counting paused time', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded(9) });
    expect(engine.pause(1000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.pause(1500)).toBe(false);
    // Flips are rejected while paused.
    expect(engine.flip(0, 1200)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.flip(0, 2000)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.resume(3000)).toBe(true);
    expect(engine.resume(3500)).toBe(false);
    expect(engine.paused).toBe(false);

    engine.flip(0, 4000);
    expect(engine.elapsed(6000)).toBe(2000);
    expect(engine.pause(6000)).toBe(true);
    expect(engine.elapsed(7000)).toBe(2000);
    expect(engine.elapsed(999999)).toBe(2000);
    expect(engine.flip(1, 7000)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.resume(10000)).toBe(true);
    expect(engine.elapsed(10000)).toBe(2000);
    expect(engine.elapsed(11000)).toBe(3000);
  });

  it('wins after matching every pair and freezes the clock', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded(21) });
    let now = 1000;
    let lastOutcome: ReturnType<MemoryEngine['flip']> | null = null;
    for (let pair = 0; pair < 6; pair += 1) {
      const [a, b] = findMatchPair(engine);
      engine.flip(a, now);
      now += 500;
      lastOutcome = engine.flip(b, now);
      now += 500;
    }
    expect(lastOutcome).toMatchObject({
      kind: 'match',
      won: true,
      matchedPairs: 6,
      totalPairs: 6,
      elapsedMs: 5500,
    });
    expect(engine.status).toBe('won');
    expect(engine.moves).toBe(6);
    expect(engine.matchedPairs).toBe(6);
    expect(engine.endedAt).toBe(6500);
    expect(engine.elapsed(999999)).toBe(5500);
    expect(engine.flip(0, 999999)).toEqual({ kind: 'noop', reason: 'won' });
    expect(engine.pause(999999)).toBe(false);
  });

  it('resets the board and moves with a fresh shuffle and round counter', () => {
    const engine = new MemoryEngine({ difficulty: 'normal', rng: seeded(4) });
    const [a, b] = findMatchPair(engine);
    engine.flip(a, 1000);
    engine.flip(b, 2000);
    const before = engine.cards.map((card) => card.symbol).join(',');
    const roundBefore = engine.round;
    engine.reset();
    expect(engine.round).toBe(roundBefore + 1);
    expect(engine.moves).toBe(0);
    expect(engine.matchedCount).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.endedAt).toBeNull();
    expect(engine.faceUpIndices()).toEqual([]);
    expect(engine.cards).toHaveLength(16);
    expect(engine.cards.map((card) => card.symbol).join(',')).not.toBe(before);
  });

  it('switches difficulty with the matching grid size', () => {
    const engine = new MemoryEngine({ difficulty: 'easy', rng: seeded(6) });
    engine.flip(0, 1000);
    engine.setDifficulty('hard');
    expect(engine.difficulty.id).toBe('hard');
    expect(engine.difficulty.cols).toBe(6);
    expect(engine.cards).toHaveLength(36);
    expect(engine.totalPairs).toBe(18);
    expect(engine.moves).toBe(0);
    expect(engine.startedAt).toBeNull();
    const counts = new Map<string, number>();
    for (const card of engine.cards) counts.set(card.symbol, (counts.get(card.symbol) ?? 0) + 1);
    expect(counts.size).toBe(18);
    expect([...counts.values()].every((count) => count === 2)).toBe(true);
  });

  it('handles a deck whose rng returns out-of-range values defensively', () => {
    const high = buildDeck(4, () => 1.5);
    const low = buildDeck(4, () => -0.5);
    expect(high).toHaveLength(8);
    expect(low).toHaveLength(8);
  });
});

describe('best score helpers', () => {
  it('tracks fewest moves and shortest time independently', () => {
    const first = evaluateRun(undefined, { moves: 12, timeMs: 30000 });
    expect(first).toEqual({
      record: { bestMoves: 12, bestTimeMs: 30000 },
      newBestMoves: true,
      newBestTime: true,
    });

    const faster = evaluateRun(first.record, { moves: 14, timeMs: 22000 });
    expect(faster).toEqual({
      record: { bestMoves: 12, bestTimeMs: 22000 },
      newBestMoves: false,
      newBestTime: true,
    });

    const leaner = evaluateRun(faster.record, { moves: 10, timeMs: 45000 });
    expect(leaner).toEqual({
      record: { bestMoves: 10, bestTimeMs: 22000 },
      newBestMoves: true,
      newBestTime: false,
    });

    const worse = evaluateRun(leaner.record, { moves: 11, timeMs: 45000 });
    expect(worse.record).toEqual({ bestMoves: 10, bestTimeMs: 22000 });
    expect(worse.newBestMoves).toBe(false);
    expect(worse.newBestTime).toBe(false);

    const tied = evaluateRun(leaner.record, { moves: 10, timeMs: 22000 });
    expect(tied.newBestMoves).toBe(false);
    expect(tied.newBestTime).toBe(false);
  });

  it('sanitizes stored best scores and ignores corrupt entries', () => {
    expect(sanitizeBestScores(null)).toEqual({});
    expect(sanitizeBestScores('broken')).toEqual({});
    expect(sanitizeBestScores([1, 2, 3])).toEqual({});
    expect(
      sanitizeBestScores({
        easy: { bestMoves: 8.9, bestTimeMs: 12345.7 },
        normal: { bestMoves: -1, bestTimeMs: 'x' },
        hard: { bestMoves: 40, bestTimeMs: Number.POSITIVE_INFINITY },
        unknown: { bestMoves: 5, bestTimeMs: 1000 },
      }),
    ).toEqual({
      easy: { bestMoves: 8, bestTimeMs: 12345 },
      hard: { bestMoves: 40, bestTimeMs: null },
    });
  });

  it('persists best scores under the game-specific storage key', () => {
    const backend = new MemoryStorage();
    const scoped = new Storage(backend);
    const store = scoped.game('memory-match');
    const score = evaluateRun(undefined, { moves: 10, timeMs: 12000 }).record;
    expect(store.set('best', { easy: score })).toBe(true);
    expect([...backend.map.keys()]).toEqual(['mini-games:memory-match:best']);
    const reloaded = sanitizeBestScores(store.get<unknown>('best', {}));
    expect(reloaded).toEqual({ easy: { bestMoves: 10, bestTimeMs: 12000 } });
    // Corrupt payload falls back to an empty map instead of throwing.
    backend.setItem('mini-games:memory-match:best', '{oops');
    expect(sanitizeBestScores(store.get<unknown>('best', {}))).toEqual({});
  });

  it('formats elapsed times as m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(999)).toBe('0:00');
    expect(formatTime(1000)).toBe('0:01');
    expect(formatTime(59000)).toBe('0:59');
    expect(formatTime(60000)).toBe('1:00');
    expect(formatTime(75400)).toBe('1:15');
    expect(formatTime(3_600_000)).toBe('1:00:00');
    expect(formatTime(3_725_000)).toBe('1:02:05');
    expect(formatTime(-500)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
  });
});
