import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISCS,
  DEFAULT_SETTINGS,
  DISC_OPTIONS,
  DISC_TIERS,
  GOAL_PEG,
  HanoiEngine,
  MAX_DISCS,
  MIN_DISCS,
  START_PEG,
  addCleared,
  applyMove,
  canMove,
  clonePegs,
  createInitialPegs,
  evaluateRecord,
  formatTime,
  isSolved,
  optimalMoves,
  optimalNextMove,
  optimalRemainingMoves,
  optimalSolution,
  pegOfDisc,
  rateRun,
  sanitizeBestRecords,
  sanitizeCleared,
  sanitizeDiscs,
  sanitizeSettings,
  tierForDiscs,
  type BestRecords,
  type Pegs,
} from './engine';

function playSolution(engine: HanoiEngine, now = 1000): number {
  const moves = optimalSolution(engine.discs);
  let clock = now;
  for (const move of moves) {
    const outcome = engine.move(move.from, move.to, clock);
    expect(outcome.kind).toBe('moved');
    clock += 100;
  }
  return clock;
}

describe('initial state and constants', () => {
  it('exposes the 3–8 disc range with three tiers', () => {
    expect(MIN_DISCS).toBe(3);
    expect(MAX_DISCS).toBe(8);
    expect(DISC_OPTIONS).toEqual([3, 4, 5, 6, 7, 8]);
    expect(DISC_TIERS.map((tier) => tier.id)).toEqual(['starter', 'standard', 'challenge']);
    expect(tierForDiscs(3).id).toBe('starter');
    expect(tierForDiscs(4).id).toBe('starter');
    expect(tierForDiscs(5).id).toBe('standard');
    expect(tierForDiscs(6).id).toBe('standard');
    expect(tierForDiscs(7).id).toBe('challenge');
    expect(tierForDiscs(8).id).toBe('challenge');
    // Invalid input degrades to the starter tier instead of throwing.
    expect(tierForDiscs(99).id).toBe('starter');
  });

  it('stacks every disc largest-first on the left peg', () => {
    expect(createInitialPegs(3)).toEqual([[3, 2, 1], [], []]);
    expect(createInitialPegs(5)).toEqual([[5, 4, 3, 2, 1], [], []]);
    expect(createInitialPegs(8)).toEqual([[8, 7, 6, 5, 4, 3, 2, 1], [], []]);
    expect(createInitialPegs(0)).toEqual(createInitialPegs(DEFAULT_DISCS));
  });

  it('new engine starts idle, playing and not solved', () => {
    const engine = new HanoiEngine();
    expect(engine.discs).toBe(3);
    expect(engine.pegs).toEqual([[3, 2, 1], [], []]);
    expect(engine.moves).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.selected).toBeNull();
    expect(engine.started).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(new HanoiEngine(99).discs).toBe(DEFAULT_DISCS);
  });

  it('clones pegs deeply', () => {
    const pegs = createInitialPegs(4);
    const copy = clonePegs(pegs);
    copy[0]!.pop();
    expect(pegs[0]).toEqual([4, 3, 2, 1]);
  });
});

describe('optimal move counts and solutions', () => {
  it('computes 2^n - 1 for 3–8 discs', () => {
    expect(optimalMoves(3)).toBe(7);
    expect(optimalMoves(4)).toBe(15);
    expect(optimalMoves(5)).toBe(31);
    expect(optimalMoves(6)).toBe(63);
    expect(optimalMoves(7)).toBe(127);
    expect(optimalMoves(8)).toBe(255);
    expect(optimalMoves(0)).toBe(0);
    expect(optimalMoves(-1)).toBe(0);
    expect(optimalMoves(1.5)).toBe(0);
  });

  it('optimalSolution has the optimal length and solves every 3–8 disc board', () => {
    for (const discs of DISC_OPTIONS) {
      const moves = optimalSolution(discs);
      expect(moves).toHaveLength(optimalMoves(discs));
      let pegs = createInitialPegs(discs);
      for (const move of moves) {
        expect(canMove(pegs, move.from, move.to).ok).toBe(true);
        const check = canMove(pegs, move.from, move.to);
        if (check.ok) expect(check.disc).toBe(move.disc);
        pegs = applyMove(pegs, move.from, move.to);
      }
      expect(isSolved(pegs, discs)).toBe(true);
    }
  });

  it('returns an empty solution for invalid disc counts', () => {
    expect(optimalSolution(2)).toEqual([]);
    expect(optimalSolution(9)).toEqual([]);
    expect(optimalSolution(Number.NaN)).toEqual([]);
  });
});

describe('move legality', () => {
  it('accepts a smaller disc on an empty peg or on a larger disc', () => {
    const pegs: Pegs = [[3, 1], [2], []];
    expect(canMove(pegs, 0, 2)).toEqual({ ok: true, disc: 1 });
    expect(canMove(pegs, 0, 1)).toEqual({ ok: true, disc: 1 });
    expect(canMove(pegs, 1, 0)).toEqual({ ok: false, reason: 'larger-on-smaller' });
    expect(canMove(pegs, 1, 2)).toEqual({ ok: true, disc: 2 });
  });

  it('rejects same peg, empty source and invalid pegs', () => {
    const pegs = createInitialPegs(3);
    expect(canMove(pegs, 0, 0)).toEqual({ ok: false, reason: 'same-peg' });
    expect(canMove(pegs, 1, 2)).toEqual({ ok: false, reason: 'empty-source' });
    expect(canMove(pegs, 1, 1)).toEqual({ ok: false, reason: 'same-peg' });
    expect(canMove(pegs, -1, 2)).toEqual({ ok: false, reason: 'invalid-peg' });
    expect(canMove(pegs, 0, 3)).toEqual({ ok: false, reason: 'invalid-peg' });
  });

  it('applyMove is pure and throws on illegal moves', () => {
    const pegs: Pegs = [[3, 2, 1], [], []];
    const next = applyMove(pegs, 0, 2);
    expect(pegs).toEqual([[3, 2, 1], [], []]);
    expect(next).toEqual([[3, 2], [], [1]]);
    expect(() => applyMove(pegs, 1, 2)).toThrow(/empty-source/);
    expect(() => applyMove([[2], [1], []], 0, 1)).toThrow(/larger-on-smaller/);
  });

  it('isSolved only accepts a complete legal stack on the goal peg', () => {
    expect(isSolved([[3, 2, 1], [], []], 3)).toBe(false);
    expect(isSolved([[], [], [3, 2, 1]], 3)).toBe(true);
    expect(isSolved([[], [1], [3, 2]], 3)).toBe(false);
    expect(isSolved([[], [], [3, 1, 2]], 3)).toBe(false);
    expect(isSolved([[], [], [3, 2]], 3)).toBe(false);
    expect(isSolved([[], [], [3, 2, 1]], 4)).toBe(false);
  });

  it('pegOfDisc locates each disc', () => {
    const pegs: Pegs = [[3], [2, 1], []];
    expect(pegOfDisc(pegs, 3)).toBe(0);
    expect(pegOfDisc(pegs, 2)).toBe(1);
    expect(pegOfDisc(pegs, 1)).toBe(1);
    expect(pegOfDisc(pegs, 4)).toBeNull();
  });
});

describe('optimal hint', () => {
  it('follows the optimal solution from the initial state for 3–5 discs', () => {
    for (const discs of [3, 4, 5]) {
      const engine = new HanoiEngine(discs);
      const optimal = optimalMoves(discs);
      let steps = 0;
      while (engine.status === 'playing' && steps <= optimal + 1) {
        const hint = engine.hint();
        expect(hint).not.toBeNull();
        if (!hint) break;
        expect(canMove(engine.pegs, hint.from, hint.to)).toEqual({ ok: true, disc: hint.disc });
        const outcome = engine.move(hint.from, hint.to, 1000 + steps * 50);
        expect(outcome.kind).toBe('moved');
        steps += 1;
      }
      expect(engine.status).toBe('won');
      expect(engine.moves).toBe(optimal);
      expect(steps).toBe(optimal);
      expect(engine.hintsUsed).toBe(optimal);
      expect(engine.hint()).toBeNull();
    }
  });

  it('reduces the true shortest distance by one from every 3-disc state', () => {
    // Enumerate all 27 valid 3-disc states and compute BFS distance to the goal.
    const discs = 3;
    const keyOf = (pegs: Pegs) => pegs.map((peg) => peg.join('')).join('|');
    const goal: Pegs = [[], [], [3, 2, 1]];
    const distance = new Map<string, number>();
    const queue: Pegs[] = [goal];
    distance.set(keyOf(goal), 0);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const base = distance.get(keyOf(current))!;
      for (let from = 0; from < 3; from += 1) {
        for (let to = 0; to < 3; to += 1) {
          if (!canMove(current, from, to).ok) continue;
          const next = applyMove(current, from, to);
          const key = keyOf(next);
          if (distance.has(key)) continue;
          distance.set(key, base + 1);
          queue.push(next);
        }
      }
    }
    expect(distance.size).toBe(27);
    for (const [key, dist] of distance) {
      const pegs: Pegs = key.split('|').map((part) => [...part].map(Number));
      expect(optimalRemainingMoves(pegs, discs)).toBe(dist);
      if (dist === 0) {
        expect(optimalNextMove(pegs, discs)).toBeNull();
        continue;
      }
      const hint = optimalNextMove(pegs, discs);
      expect(hint).not.toBeNull();
      if (!hint) continue;
      expect(canMove(pegs, hint.from, hint.to).ok).toBe(true);
      const next = applyMove(pegs, hint.from, hint.to);
      expect(distance.get(keyOf(next))).toBe(dist - 1);
    }
  });

  it('recovers optimal play after suboptimal detours', () => {
    const engine = new HanoiEngine(4);
    // Detour: move disc 1 back and forth, then a suboptimal sequence.
    expect(engine.move(0, 1, 1000).kind).toBe('moved');
    expect(engine.move(1, 0, 1100).kind).toBe('moved');
    expect(engine.move(0, 2, 1200).kind).toBe('moved');
    expect(engine.moves).toBe(3);
    expect(engine.remainingOptimal()).toBe(15);
    // 3 wasted moves, then 15 optimal ones.
    let now = 1300;
    let guard = 0;
    while (engine.status === 'playing' && guard < 40) {
      const hint = engine.hint();
      expect(hint).not.toBeNull();
      if (!hint) break;
      engine.move(hint.from, hint.to, now);
      now += 50;
      guard += 1;
    }
    expect(engine.status).toBe('won');
    expect(engine.moves).toBe(18);
    expect(guard).toBe(15);
  });

  it('optimalRemainingMoves matches 2^n - 1 at the start', () => {
    for (const discs of DISC_OPTIONS) {
      expect(optimalRemainingMoves(createInitialPegs(discs), discs)).toBe(optimalMoves(discs));
    }
  });

  it('rejects invalid input', () => {
    expect(optimalNextMove(createInitialPegs(3), 9)).toBeNull();
    expect(optimalNextMove([[1]], 3)).toBeNull();
    expect(optimalRemainingMoves(createInitialPegs(3), 2)).toBe(0);
  });
});

describe('engine state machine', () => {
  it('tapPeg selects, deselects and reports empty pegs', () => {
    const engine = new HanoiEngine(3);
    expect(engine.tapPeg(1, 100)).toEqual({ kind: 'empty', peg: 1 });
    expect(engine.selected).toBeNull();
    expect(engine.tapPeg(0, 100)).toEqual({ kind: 'selected', peg: 0, disc: 1 });
    expect(engine.selected).toBe(0);
    expect(engine.tapPeg(0, 100)).toEqual({ kind: 'deselected', peg: 0 });
    expect(engine.selected).toBeNull();
    expect(engine.tapPeg(7, 100)).toEqual({ kind: 'ignored' });
  });

  it('tapPeg moves the selected top disc and keeps selection on illegal targets', () => {
    const engine = new HanoiEngine(3);
    engine.tapPeg(0, 100);
    const moved = engine.tapPeg(2, 200);
    expect(moved).toEqual({ kind: 'moved', from: 0, to: 2, disc: 1, won: false });
    expect(engine.pegs).toEqual([[3, 2], [], [1]]);
    expect(engine.moves).toBe(1);
    expect(engine.selected).toBeNull();

    // Select disc 2 on peg 0 and try to drop it on smaller disc 1 on peg 2.
    expect(engine.tapPeg(0, 300)).toEqual({ kind: 'selected', peg: 0, disc: 2 });
    expect(engine.tapPeg(2, 400)).toEqual({
      kind: 'illegal',
      from: 0,
      to: 2,
      reason: 'larger-on-smaller',
    });
    expect(engine.pegs).toEqual([[3, 2], [], [1]]);
    expect(engine.moves).toBe(1);
    expect(engine.selected).toBe(0);
    // The still-selected disc can be moved to a legal peg instead.
    expect(engine.tapPeg(1, 500)).toEqual({ kind: 'moved', from: 0, to: 1, disc: 2, won: false });
    expect(engine.pegs).toEqual([[3], [2], [1]]);
  });

  it('undo restores pegs, move count and hint count; empty stack returns false', () => {
    const engine = new HanoiEngine(3);
    expect(engine.undo()).toBe(false);
    engine.tapPeg(0, 100);
    engine.tapPeg(2, 200);
    engine.hint();
    engine.move(0, 1, 300);
    expect(engine.moves).toBe(2);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.pegs).toEqual([[3], [2], [1]]);
    expect(engine.canUndo).toBe(true);

    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(1);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.pegs).toEqual([[3, 2], [], [1]]);
    expect(engine.selected).toBeNull();

    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(0);
    expect(engine.pegs).toEqual([[3, 2, 1], [], []]);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
  });

  it('reset returns to the initial board and clears clock and counters', () => {
    const engine = new HanoiEngine(4);
    engine.move(0, 2, 1000);
    engine.hint();
    engine.pause(1500);
    engine.reset();
    // reset restores the initial stack, not the pre-move snapshot
    expect(engine.pegs).toEqual(createInitialPegs(4));
    expect(engine.moves).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.selected).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect(engine.started).toBe(false);
    expect(engine.elapsed(9999)).toBe(0);
  });

  it('timer starts on the first move and freezes on pause/resume', () => {
    const engine = new HanoiEngine(3);
    engine.tapPeg(0, 500); // selecting does not start the clock
    expect(engine.started).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);

    engine.tapPeg(2, 1000); // first move at t=1000
    expect(engine.started).toBe(true);
    expect(engine.elapsed(1500)).toBe(500);
    expect(engine.elapsed(4000)).toBe(3000);

    engine.pause(4000);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(9000)).toBe(3000);
    // Paused engine ignores all input.
    expect(engine.tapPeg(0, 5000)).toEqual({ kind: 'ignored' });
    expect(engine.move(0, 1, 5000)).toEqual({ kind: 'ignored' });
    expect(engine.hint()).toBeNull();
    expect(engine.undo()).toBe(false);

    engine.resume(10000);
    expect(engine.paused).toBe(false);
    expect(engine.elapsed(10500)).toBe(3500);
    expect(engine.move(0, 1, 11000).kind).toBe('moved');
    expect(engine.elapsed(11000)).toBe(4000);
  });

  it('pause before the first move does not start the timer on resume', () => {
    const engine = new HanoiEngine(3);
    engine.pause(100);
    engine.resume(200);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.started).toBe(false);
  });

  it('winning freezes the clock and locks further play', () => {
    const engine = new HanoiEngine(3);
    const clock = playSolution(engine, 2000);
    expect(engine.status).toBe('won');
    expect(engine.moves).toBe(7);
    expect(engine.pegs).toEqual([[], [], [3, 2, 1]]);
    const frozen = engine.elapsed(clock + 60_000);
    expect(frozen).toBe(engine.elapsed(clock));
    expect(frozen).toBe(6 * 100);
    expect(engine.tapPeg(2, clock + 100)).toEqual({ kind: 'ignored' });
    expect(engine.move(2, 0, clock + 100)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);
    expect(engine.hint()).toBeNull();
    expect(engine.canUndo).toBe(false);
    // Pause/resume after winning must not restart the clock.
    engine.pause(clock + 200);
    engine.resume(clock + 300);
    expect(engine.elapsed(clock + 5000)).toBe(frozen);
  });

  it('deselect clears the current selection', () => {
    const engine = new HanoiEngine(3);
    expect(engine.deselect()).toBe(false);
    engine.tapPeg(0, 100);
    expect(engine.deselect()).toBe(true);
    expect(engine.selected).toBeNull();
  });
});

describe('rating', () => {
  it('awards 3 stars for optimal, 2 within 1.25x and 1 otherwise', () => {
    expect(rateRun(3, 7)).toBe(3);
    expect(rateRun(3, 8)).toBe(2);
    expect(rateRun(3, 9)).toBe(2);
    expect(rateRun(3, 10)).toBe(1);
    expect(rateRun(4, 15)).toBe(3);
    expect(rateRun(4, 16)).toBe(2);
    expect(rateRun(4, 19)).toBe(2);
    expect(rateRun(4, 20)).toBe(1);
    expect(rateRun(5, 31)).toBe(3);
    expect(rateRun(5, 39)).toBe(2);
    expect(rateRun(5, 40)).toBe(1);
    expect(rateRun(8, 255)).toBe(3);
    expect(rateRun(8, 319)).toBe(2);
    expect(rateRun(8, 320)).toBe(1);
  });

  it('handles non-finite or fractional input defensively', () => {
    expect(rateRun(3, Number.NaN)).toBe(1);
    expect(rateRun(3, 7.9)).toBe(3);
    expect(rateRun(3, -5)).toBe(3);
  });
});

describe('records and sanitizers', () => {
  it('evaluateRecord tracks best moves and best time independently', () => {
    const first = evaluateRecord({}, 3, 9, 12_000);
    expect(first.isNew).toBe(true);
    expect(first.newMoves).toBe(true);
    expect(first.newTime).toBe(true);
    expect(first.previous).toBeNull();
    expect(first.record).toEqual({ bestMoves: 9, bestTimeMs: 12_000 });
    expect(first.records[3]).toEqual({ bestMoves: 9, bestTimeMs: 12_000 });

    const fewer = evaluateRecord(first.records, 3, 7, 20_000);
    expect(fewer.isNew).toBe(true);
    expect(fewer.newMoves).toBe(true);
    expect(fewer.newTime).toBe(false);
    expect(fewer.record).toEqual({ bestMoves: 7, bestTimeMs: 12_000 });

    const faster = evaluateRecord(fewer.records, 3, 11, 8_500);
    expect(faster.newMoves).toBe(false);
    expect(faster.newTime).toBe(true);
    expect(faster.record).toEqual({ bestMoves: 7, bestTimeMs: 8_500 });

    const worse = evaluateRecord(faster.records, 3, 12, 30_000);
    expect(worse.isNew).toBe(false);
    expect(worse.newMoves).toBe(false);
    expect(worse.newTime).toBe(false);
    expect(worse.record).toEqual({ bestMoves: 7, bestTimeMs: 8_500 });
    expect(worse.records).toEqual(faster.records);

    // Other disc counts stay independent.
    const other = evaluateRecord(worse.records, 5, 31, 45_000);
    expect(other.isNew).toBe(true);
    expect(other.records[3]).toEqual({ bestMoves: 7, bestTimeMs: 8_500 });
    expect(other.records[5]).toEqual({ bestMoves: 31, bestTimeMs: 45_000 });
  });

  it('evaluateRecord clamps impossible moves and dirty numbers', () => {
    const clamped = evaluateRecord({}, 3, 2, Number.NaN);
    expect(clamped.record).toEqual({ bestMoves: 7, bestTimeMs: 0 });
    const dirty = evaluateRecord({ 3: { bestMoves: 1, bestTimeMs: -4 } }, 3, 8, 3000.7);
    expect(dirty.previous).toBeNull();
    expect(dirty.record).toEqual({ bestMoves: 8, bestTimeMs: 3000 });
    const invalidDiscs = evaluateRecord({}, 99, 10, 1000);
    expect(invalidDiscs.records[3]).toEqual({ bestMoves: 7 + 3, bestTimeMs: 1000 });
  });

  it('sanitizeBestRecords drops corrupt entries', () => {
    const dirty: unknown = {
      3: { bestMoves: 7, bestTimeMs: 5000 },
      4: { bestMoves: 14, bestTimeMs: 5000 }, // below optimal 15
      5: { bestMoves: 31, bestTimeMs: -1 }, // negative time
      6: { bestMoves: 63.5, bestTimeMs: 1000 }, // non-integer moves
      7: { bestMoves: '127', bestTimeMs: 1000 },
      8: { bestMoves: 255, bestTimeMs: Number.POSITIVE_INFINITY },
      9: { bestMoves: 511, bestTimeMs: 1000 }, // unsupported disc count
      foo: { bestMoves: 7, bestTimeMs: 1 },
      bar: 42,
    };
    expect(sanitizeBestRecords(dirty)).toEqual({ 3: { bestMoves: 7, bestTimeMs: 5000 } });
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords('garbage')).toEqual({});
    expect(sanitizeBestRecords([1, 2, 3])).toEqual({});
    const fractional = sanitizeBestRecords({ 3: { bestMoves: 9, bestTimeMs: 1234.9 } });
    expect(fractional).toEqual({ 3: { bestMoves: 9, bestTimeMs: 1234 } });
  });

  it('sanitizeCleared and addCleared keep only valid sorted unique disc counts', () => {
    expect(sanitizeCleared(null)).toEqual([]);
    expect(sanitizeCleared('3,4')).toEqual([]);
    expect(sanitizeCleared([5, 3, 5, 2, 9, 4.5, '6', null, 8])).toEqual([3, 5, 8]);
    expect(addCleared([5, 3], 4)).toEqual([3, 4, 5]);
    expect(addCleared([3], 3)).toEqual([3]);
    expect(addCleared([3], 99)).toEqual([3]);
    expect(addCleared([3, 'x' as unknown as number], 5)).toEqual([3, 5]);
  });

  it('sanitizeSettings backfills defaults and respects valid booleans', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('bad')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ showNumbers: false })).toEqual({
      showNumbers: false,
      highlightLegal: true,
    });
    expect(sanitizeSettings({ showNumbers: 'no', highlightLegal: false })).toEqual({
      showNumbers: true,
      highlightLegal: false,
    });
  });

  it('sanitizeDiscs falls back to the default for invalid values', () => {
    expect(sanitizeDiscs(3)).toBe(3);
    expect(sanitizeDiscs(8)).toBe(8);
    expect(sanitizeDiscs(2)).toBe(DEFAULT_DISCS);
    expect(sanitizeDiscs(9)).toBe(DEFAULT_DISCS);
    expect(sanitizeDiscs(4.5)).toBe(DEFAULT_DISCS);
    expect(sanitizeDiscs('5')).toBe(DEFAULT_DISCS);
    expect(sanitizeDiscs(null)).toBe(DEFAULT_DISCS);
  });

  it('evaluateRecord round-trips through sanitizeBestRecords', () => {
    let records: BestRecords = {};
    records = evaluateRecord(records, 4, 17, 20_000).records;
    records = evaluateRecord(records, 4, 15, 25_000).records;
    records = evaluateRecord(records, 6, 70, 60_000).records;
    const stored = JSON.parse(JSON.stringify(records)) as unknown;
    expect(sanitizeBestRecords(stored)).toEqual(records);
    expect(records[4]).toEqual({ bestMoves: 15, bestTimeMs: 20_000 });
  });
});

describe('formatTime', () => {
  it('formats milliseconds as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(1000)).toBe('00:01');
    expect(formatTime(59_999)).toBe('00:59');
    expect(formatTime(60_000)).toBe('01:00');
    expect(formatTime(125_400)).toBe('02:05');
    expect(formatTime(-10)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});

describe('start/goal constants', () => {
  it('moves from the left peg to the right peg', () => {
    expect(START_PEG).toBe(0);
    expect(GOAL_PEG).toBe(2);
  });
});
