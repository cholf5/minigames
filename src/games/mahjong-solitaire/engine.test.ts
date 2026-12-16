import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  HINTS_PER_ROUND,
  MANUAL_SHUFFLES_PER_ROUND,
  MahjongEngine,
  buildPairUnits,
  buildSlots,
  difficultyBounds,
  evaluateBestResult,
  findAvailablePair,
  formatDuration,
  freeTiles,
  generateBoard,
  getLayout,
  isDifficultyId,
  isTileFree,
  layoutBounds,
  sanitizeBestRecords,
  sanitizeDifficulty,
  shuffleRemainingSymbols,
  type BestRecords,
  type DifficultyId,
  type Tile,
} from './engine';
import {
  BONUS_SYMBOL_IDS,
  MAIN_SYMBOL_IDS,
  SYMBOL_IDS,
  describeSymbol,
  getSymbol,
} from './symbols';

/** Small deterministic PRNG so generated boards are reproducible in tests. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function tile(id: number, x: number, y: number, symbol = 'dots-1', z = 0): Tile {
  return { id, x, y, z, symbol };
}

function symbolCounts(tiles: readonly Tile[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of tiles) counts.set(item.symbol, (counts.get(item.symbol) ?? 0) + 1);
  return counts;
}

function replaySolution(tiles: readonly Tile[], solution: readonly (readonly [number, number])[]) {
  let remaining = [...tiles];
  for (const [firstId, secondId] of solution) {
    const first = remaining.find((item) => item.id === firstId);
    const second = remaining.find((item) => item.id === secondId);
    if (!first || !second)
      throw new Error(`solution references missing tile ${firstId}/${secondId}`);
    expect(first.symbol).toBe(second.symbol);
    expect(isTileFree(first, remaining)).toBe(true);
    expect(isTileFree(second, remaining)).toBe(true);
    remaining = remaining.filter((item) => item.id !== firstId && item.id !== secondId);
  }
  expect(remaining).toHaveLength(0);
}

describe('symbol catalogue', () => {
  it('has 34 standard kinds and 8 bonus kinds with unique ids', () => {
    expect(MAIN_SYMBOL_IDS).toHaveLength(34);
    expect(BONUS_SYMBOL_IDS).toHaveLength(8);
    expect(SYMBOL_IDS).toHaveLength(42);
    expect(new Set(SYMBOL_IDS).size).toBe(SYMBOL_IDS.length);
  });

  it('describes faces with readable Chinese labels', () => {
    expect(getSymbol('dots-3')?.label).toBe('三筒');
    expect(getSymbol('bamboo-7')?.label).toBe('七条');
    expect(getSymbol('characters-1')?.label).toBe('一万');
    expect(getSymbol('characters-1')?.sub).toBe('萬');
    expect(getSymbol('wind-east')?.label).toBe('东风');
    expect(getSymbol('dragon-red')?.label).toBe('红中');
    expect(getSymbol('flower-plum')?.label).toBe('梅花');
    expect(getSymbol('season-winter')?.label).toBe('冬季');
    expect(getSymbol('missing')).toBeUndefined();
    expect(describeSymbol('dragon-green')).toBe('发财，箭牌');
  });

  it('marks only flowers and seasons as bonus tiles', () => {
    for (const id of MAIN_SYMBOL_IDS) expect(getSymbol(id)?.bonus).toBe(false);
    for (const id of BONUS_SYMBOL_IDS) expect(getSymbol(id)?.bonus).toBe(true);
  });
});

describe('layouts', () => {
  it('uses the documented tile counts', () => {
    expect(buildSlots('easy')).toHaveLength(36);
    expect(buildSlots('normal')).toHaveLength(72);
    expect(buildSlots('hard')).toHaveLength(140);
    expect(getLayout('hard').tileCount).toBe(140);
    expect(getLayout('hard').layerCount).toBe(4);
    expect(DIFFICULTIES.map((layout) => layout.id)).toEqual(['easy', 'normal', 'hard']);
  });

  it('keeps tile positions unique and free of same-layer overlaps', () => {
    for (const layout of DIFFICULTIES) {
      const slots = buildSlots(layout.id);
      const keys = new Set(slots.map((slot) => `${slot.x},${slot.y},${slot.z}`));
      expect(keys.size).toBe(slots.length);
      for (let a = 0; a < slots.length; a += 1) {
        for (let b = a + 1; b < slots.length; b += 1) {
          const left = slots[a]!;
          const right = slots[b]!;
          if (left.z !== right.z) continue;
          const overlapX = Math.abs(left.x - right.x) < 2;
          const overlapY = Math.abs(left.y - right.y) < 2;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }
  });

  it('supports every upper layer with at least two lower tiles', () => {
    for (const layout of DIFFICULTIES) {
      const slots = buildSlots(layout.id);
      for (const slot of slots) {
        if (slot.z === 0) continue;
        const supporters = slots.filter(
          (other) =>
            other.z === slot.z - 1 &&
            Math.abs(other.x - slot.x) < 2 &&
            Math.abs(other.y - slot.y) < 2,
        );
        expect(supporters.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('computes board bounds in tile units', () => {
    expect(difficultyBounds('easy')).toMatchObject({ columns: 6, rows: 4 });
    expect(difficultyBounds('normal')).toMatchObject({ columns: 8, rows: 5 });
    expect(difficultyBounds('hard')).toMatchObject({ columns: 12, rows: 8 });
    const slots = buildSlots('easy');
    expect(layoutBounds(slots).width).toBe(12);
    expect(layoutBounds([])).toMatchObject({ columns: 0, rows: 0 });
  });

  it('sanitizes difficulty ids', () => {
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('impossible')).toBe(false);
    expect(sanitizeDifficulty('easy')).toBe('easy');
    expect(sanitizeDifficulty('nope')).toBe(DEFAULT_DIFFICULTY);
    expect(sanitizeDifficulty(null)).toBe(DEFAULT_DIFFICULTY);
  });
});

describe('free tile rule', () => {
  it('frees both ends of a row and blocks the middle', () => {
    const tiles = [tile(1, 1, 1), tile(2, 3, 1), tile(3, 5, 1)];
    expect(isTileFree(tiles[0]!, tiles)).toBe(true);
    expect(isTileFree(tiles[1]!, tiles)).toBe(false);
    expect(isTileFree(tiles[2]!, tiles)).toBe(true);
    expect(freeTiles(tiles).map((item) => item.id)).toEqual([1, 3]);
  });

  it('treats a vertically touching neighbour as a side blocker', () => {
    const tiles = [tile(1, 1, 1), tile(2, 3, 2)];
    expect(isTileFree(tiles[0]!, tiles)).toBe(true);
    expect(isTileFree(tiles[1]!, tiles)).toBe(true);
    const stacked = [tile(1, 1, 1), tile(2, 3, 1), tile(3, 3, 2, 'dots-1', 1)];
    expect(isTileFree(stacked[1]!, stacked)).toBe(false);
  });

  it('blocks a tile covered from above, even on a half-tile offset', () => {
    const lower = tile(1, 1, 1);
    const upper = tile(2, 2, 2, 'dots-1', 1);
    expect(isTileFree(lower, [lower, upper])).toBe(false);
    expect(isTileFree(upper, [lower, upper])).toBe(true);
    const farUpper = tile(3, 7, 7, 'dots-1', 1);
    expect(isTileFree(lower, [lower, farUpper])).toBe(true);
  });

  it('lets a single isolated tile be free', () => {
    const solo = tile(1, 4, 4);
    expect(isTileFree(solo, [solo])).toBe(true);
  });
});

describe('board generation', () => {
  it('builds the full layout with paired symbols', () => {
    for (const layout of DIFFICULTIES) {
      for (const seed of [1, 2, 3, 11, 99]) {
        const board = generateBoard(layout.id, seeded(seed));
        expect(board.tiles).toHaveLength(layout.tileCount);
        expect(new Set(board.tiles.map((item) => item.id)).size).toBe(layout.tileCount);
        for (const count of symbolCounts(board.tiles).values()) {
          expect(count % 2).toBe(0);
          expect([2, 4]).toContain(count);
        }
        expect(board.solution).toHaveLength(layout.tileCount / 2);
      }
    }
  });

  it('records a winning removal order for every deal', () => {
    for (const layout of DIFFICULTIES) {
      for (const seed of [4, 17, 42]) {
        const board = generateBoard(layout.id, seeded(seed));
        replaySolution(board.tiles, board.solution);
      }
    }
  });

  it('is deterministic for the same seed and varies across seeds', () => {
    const first = generateBoard('normal', seeded(5));
    const second = generateBoard('normal', seeded(5));
    const third = generateBoard('normal', seeded(6));
    expect(first.tiles).toEqual(second.tiles);
    expect(first.tiles).not.toEqual(third.tiles);
  });

  it('pairs every standard kind at most twice and adds bonus pairs for big boards', () => {
    const easy = symbolCounts(generateBoard('easy', seeded(3)).tiles);
    expect(easy.size).toBeGreaterThanOrEqual(9);
    for (const count of easy.values()) expect([2, 4]).toContain(count);

    const hard = generateBoard('hard', seeded(3));
    const counts = symbolCounts(hard.tiles);
    expect(counts.size).toBeGreaterThanOrEqual(35);
    for (const count of counts.values()) expect([2, 4]).toContain(count);
    const bonus = [...counts.keys()].filter((id) => BONUS_SYMBOL_IDS.includes(id));
    expect(bonus.length).toBeGreaterThan(0);
    for (const id of bonus) expect(counts.get(id)).toBe(2);
  });

  it('builds pair units without duplicates beyond two per standard kind', () => {
    const units = buildPairUnits(12, seeded(8));
    expect(units).toHaveLength(12);
    for (const id of MAIN_SYMBOL_IDS) {
      expect(units.filter((unit) => unit === id).length).toBeLessThanOrEqual(2);
    }
  });
});

describe('shuffle', () => {
  it('keeps positions and the symbol multiset while restoring a pair', () => {
    const board = generateBoard('easy', seeded(12));
    const before = symbolCounts(board.tiles);
    const positions = board.tiles.map(({ id, x, y, z }) => ({ id, x, y, z }));
    const shuffled = shuffleRemainingSymbols(board.tiles, seeded(21));
    expect(shuffled).not.toBeNull();
    const next = shuffled ?? [];
    expect(next.map(({ id, x, y, z }) => ({ id, x, y, z }))).toEqual(positions);
    expect(symbolCounts(next)).toEqual(before);
    expect(findAvailablePair(next, seeded(1))).not.toBeNull();
  });

  it('refuses odd symbol counts', () => {
    const tiles = [tile(1, 1, 1, 'dots-1'), tile(2, 5, 1, 'dots-2'), tile(3, 9, 1, 'dots-1')];
    expect(shuffleRemainingSymbols(tiles)).toBeNull();
  });
});

describe('engine selection and timing', () => {
  it('selects, deselects and matches a free pair', () => {
    const engine = new MahjongEngine({
      tiles: [tile(1, 1, 1, 'dots-1'), tile(2, 5, 1, 'dots-1'), tile(3, 9, 1, 'dots-2')],
    });
    const first = engine.select(1, 1000);
    expect(first.kind).toBe('first');
    expect(engine.selected?.id).toBe(1);
    expect(engine.elapsed(3000)).toBe(2000);

    const deselect = engine.select(1, 3500);
    expect(deselect.kind).toBe('deselect');
    expect(engine.selected).toBeNull();

    engine.select(1, 4000);
    const match = engine.select(2, 9000);
    expect(match.kind).toBe('match');
    if (match.kind !== 'match') throw new Error('expected match');
    expect(match.remaining).toBe(1);
    expect(match.won).toBe(false);
    expect(match.symbol).toBe('dots-1');
    expect(match.elapsedMs).toBe(8000);
    expect(engine.remainingCount).toBe(1);
    expect(engine.movesMade).toBe(1);
    expect(engine.selected).toBeNull();
  });

  it('rejects two different free tiles without removing anything', () => {
    const engine = new MahjongEngine({
      tiles: [tile(1, 1, 1, 'dots-1'), tile(2, 5, 1, 'dots-2')],
    });
    engine.select(1, 100);
    const outcome = engine.select(2, 200);
    expect(outcome.kind).toBe('mismatch');
    expect(engine.remainingCount).toBe(2);
    expect(engine.selected).toBeNull();
  });

  it('blocks covered and walled-in tiles', () => {
    const engine = new MahjongEngine({
      tiles: [
        tile(1, 1, 1, 'dots-1'),
        tile(2, 3, 1, 'dots-1'),
        tile(3, 5, 1, 'dots-1'),
        tile(4, 5, 1, 'dots-2', 1),
      ],
    });
    const blocked = engine.select(2, 100);
    expect(blocked.kind).toBe('blocked');
    expect(engine.selected).toBeNull();
    engine.select(1, 200);
    expect(engine.selected?.id).toBe(1);
    const blockedAgain = engine.select(2, 300);
    expect(blockedAgain.kind).toBe('blocked');
    expect(engine.selected?.id).toBe(1);
  });

  it('freezes elapsed time while paused and on the winning pair', () => {
    const engine = new MahjongEngine({
      tiles: [tile(1, 1, 1, 'dots-1'), tile(2, 5, 1, 'dots-1')],
    });
    engine.select(1, 1000);
    engine.pause(2000);
    expect(engine.elapsed(5000)).toBe(1000);
    engine.resume(5000);
    const match = engine.select(2, 6000);
    expect(match.kind).toBe('match');
    if (match.kind !== 'match') throw new Error('expected match');
    expect(match.won).toBe(true);
    expect(match.elapsedMs).toBe(2000);
    expect(engine.status).toBe('won');
    expect(engine.elapsed(999_999)).toBe(2000);
    expect(engine.select(1, 999_999).kind).toBe('ignored');
  });

  it('does not start the clock before the first action', () => {
    const engine = new MahjongEngine({ tiles: [tile(1, 1, 1), tile(2, 5, 1)] });
    expect(engine.elapsed(50_000)).toBe(0);
    engine.begin(10_000);
    expect(engine.elapsed(12_000)).toBe(2000);
  });

  it('auto-shuffles when the remaining free tiles share no face', () => {
    const row = Array.from({ length: 8 }, (_, index) =>
      tile(3 + index, 1 + index * 2, 1, index % 2 === 0 ? 'dots-1' : 'dots-2'),
    );
    const engine = new MahjongEngine({
      tiles: [tile(1, 1, 5, 'bamboo-1'), tile(2, 5, 5, 'bamboo-1'), ...row],
    });
    expect(findAvailablePair(row)).toBeNull();
    engine.select(1, 100);
    const outcome = engine.select(2, 4000);
    expect(outcome.kind).toBe('match');
    if (outcome.kind !== 'match') throw new Error('expected match');
    expect(outcome.remaining).toBe(8);
    expect(outcome.autoShuffled).toBe(true);
    expect(engine.hasAvailablePair()).toBe(true);
    expect(engine.hintsRemaining).toBe(HINTS_PER_ROUND);
  });
});

describe('hints', () => {
  it('returns a free matching pair and spends a hint', () => {
    const engine = new MahjongEngine({ difficulty: 'easy', random: seeded(7) });
    for (let left = HINTS_PER_ROUND; left > 0; left -= 1) {
      const pair = engine.hint(1000);
      expect(pair).not.toBeNull();
      if (!pair) throw new Error('expected pair');
      expect(pair.a.symbol).toBe(pair.b.symbol);
      expect(isTileFree(pair.a, engine.tiles)).toBe(true);
      expect(isTileFree(pair.b, engine.tiles)).toBe(true);
      expect(engine.hintsRemaining).toBe(left - 1);
    }
    expect(engine.hint(2000)).toBeNull();
    expect(engine.hintsRemaining).toBe(0);
  });

  it('starts the timer from a hint', () => {
    const engine = new MahjongEngine({ difficulty: 'easy', random: seeded(9) });
    engine.hint(5000);
    expect(engine.elapsed(7000)).toBe(2000);
  });
});

describe('manual shuffle', () => {
  it('re-deals the same tiles and is limited per round', () => {
    const engine = new MahjongEngine({ difficulty: 'normal', random: seeded(31) });
    const ids = engine.tiles.map((item) => item.id).sort((a, b) => a - b);
    const before = symbolCounts(engine.tiles);
    const selected = engine.tiles.find((item) => isTileFree(item, engine.tiles));
    if (!selected) throw new Error('expected a free tile');
    engine.select(selected.id, 1000);
    expect(engine.selected?.id).toBe(selected.id);

    for (let left = MANUAL_SHUFFLES_PER_ROUND; left > 0; left -= 1) {
      expect(engine.shuffle(2000)).toBe(true);
      expect(engine.shufflesRemaining).toBe(left - 1);
      expect(engine.selected).toBeNull();
      expect(symbolCounts(engine.tiles)).toEqual(before);
      expect(engine.tiles.map((item) => item.id).sort((a, b) => a - b)).toEqual(ids);
      expect(engine.hasAvailablePair()).toBe(true);
    }
    expect(engine.shuffle(3000)).toBe(false);
  });
});

describe('restart and difficulty', () => {
  it('deals a fresh board and resets counters and clock', () => {
    const engine = new MahjongEngine({ difficulty: 'easy', random: seeded(2) });
    engine.hint(1000);
    engine.shuffle(2000);
    const tileId = engine.tiles[0]!.id;
    engine.select(tileId, 3000);
    engine.restart();
    expect(engine.remainingCount).toBe(36);
    expect(engine.hintsRemaining).toBe(HINTS_PER_ROUND);
    expect(engine.shufflesRemaining).toBe(MANUAL_SHUFFLES_PER_ROUND);
    expect(engine.selected).toBeNull();
    expect(engine.elapsed(10_000)).toBe(0);
    expect(engine.status).toBe('playing');
  });

  it('switches difficulty and keeps the even tile count', () => {
    const engine = new MahjongEngine({ difficulty: 'easy', random: seeded(4) });
    engine.setDifficulty('hard');
    expect(engine.difficulty).toBe('hard');
    expect(engine.remainingCount).toBe(140);
    expect(engine.totalTiles).toBe(140);
    engine.restart('normal');
    expect(engine.difficulty).toBe('normal');
    expect(engine.remainingCount).toBe(72);
  });

  it('wins on a generated easy board via its own solution', () => {
    const random = seeded(88);
    const board = generateBoard('easy', random);
    const engine = new MahjongEngine({ difficulty: 'easy', tiles: board.tiles });
    let now = 0;
    for (let index = 0; index < board.solution.length; index += 1) {
      const [firstId, secondId] = board.solution[index]!;
      now += 1000;
      const first = engine.select(firstId, now);
      expect(first.kind).toBe('first');
      now += 1000;
      const second = engine.select(secondId, now);
      expect(second.kind).toBe('match');
      if (second.kind !== 'match') throw new Error('expected match');
      if (index === board.solution.length - 1) {
        expect(second.won).toBe(true);
      }
    }
    expect(engine.status).toBe('won');
    expect(engine.remainingCount).toBe(0);
    expect(engine.totalTiles).toBe(36);
    expect(engine.elapsed(now + 5000)).toBe(now - 1000);
  });
});

describe('best records', () => {
  it('drops corrupt saved payloads', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords('nope')).toEqual({});
    expect(
      sanitizeBestRecords({
        easy: { bestMs: 12_345.4, wins: 2.6 },
        normal: { bestMs: -1, wins: 3 },
        hard: { bestMs: 9000, wins: 'many' },
        unknown: { bestMs: 1, wins: 1 },
      }),
    ).toEqual({ easy: { bestMs: 12_345, wins: 3 } });
  });

  it('keeps the fastest time and counts wins', () => {
    const initial: BestRecords = { easy: { bestMs: 60_000, wins: 2 } };
    const faster = evaluateBestResult(initial, 'easy', 42_000);
    expect(faster.isNewBest).toBe(true);
    expect(faster.record).toEqual({ bestMs: 42_000, wins: 3 });
    expect(faster.records.easy).toEqual({ bestMs: 42_000, wins: 3 });

    const slower = evaluateBestResult(faster.records, 'easy', 80_000);
    expect(slower.isNewBest).toBe(false);
    expect(slower.record).toEqual({ bestMs: 42_000, wins: 4 });

    const firstWin = evaluateBestResult({}, 'hard', 123_000);
    expect(firstWin.isNewBest).toBe(true);
    expect(firstWin.record).toEqual({ bestMs: 123_000, wins: 1 });
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65_000)).toBe('01:05');
    expect(formatDuration(3_600_000)).toBe('1:00:00');
    expect(formatDuration(-5)).toBe('00:00');
  });
});

describe('difficulty labels', () => {
  it('exposes a label and blurb for every layout', () => {
    for (const layout of DIFFICULTIES) {
      expect(layout.label.length).toBeGreaterThan(0);
      expect(layout.blurb.length).toBeGreaterThan(0);
      expect(layout.tileCount % 2).toBe(0);
      const id: DifficultyId = layout.id;
      expect(buildSlots(id)).toHaveLength(layout.tileCount);
    }
  });
});
