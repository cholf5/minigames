import { describe, expect, it } from 'vitest';
import {
  AI_MAX_DELAY_MS,
  AI_MIN_DELAY_MS,
  BINGO_MODES,
  BOARD_SIZE,
  CELL_COUNT,
  COLUMN_LETTERS,
  COLUMN_RANGES,
  DEFAULT_SETTINGS,
  DRAW_MAX_MS,
  DRAW_MIN_MS,
  FIRST_DRAW_DELAY_MS,
  FREE_CELL,
  LINES,
  LINE_COUNT,
  MAX_STORED_COUNT,
  MAX_STORED_TIME_MS,
  POOL_MAX,
  SPEEDS,
  callLabel,
  cardSignature,
  columnOfNumber,
  createEmptyMarked,
  createEmptyStats,
  createGame,
  createNumberPool,
  cycleSpeed,
  findCellForNumber,
  formatDuration,
  generateCard,
  getCompletedLineCells,
  getCompletedLineIds,
  getCompletedLines,
  getMarkedNumberCount,
  getModeDef,
  getProgress,
  getWinnerSide,
  isBingoMode,
  isGoalReached,
  letterForNumber,
  markCell,
  pauseGame,
  recordResult,
  resumeGame,
  sanitizeSettings,
  sanitizeStats,
  setAutoMark,
  setSpeed,
  shuffle,
  startGame,
  tick,
  togglePauseGame,
  type BingoCard,
  type BingoGameState,
  type BingoMode,
  type OpponentState,
  type Rng,
} from './engine';

function seededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const SAMPLE_NUMBERS = [
  1, 2, 3, 4, 5, 16, 17, 18, 19, 20, 31, 32, 33, 34, 35, 46, 47, 48, 49, 50, 61, 62, 63, 64, 65,
];

/** Builds a card from column-major lists (B, I, N, G, O ranges), free center at index 12. */
function makeCard(
  columns: readonly [
    readonly number[],
    readonly number[],
    readonly number[],
    readonly number[],
    readonly number[],
  ],
  id = 'player',
  name = '你',
): BingoCard {
  const cells: (number | null)[] = new Array<number | null>(CELL_COUNT).fill(null);
  for (let col = 0; col < BOARD_SIZE; col += 1) {
    const list = columns[col];
    let cursor = 0;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const index = row * BOARD_SIZE + col;
      if (index === FREE_CELL) continue;
      cells[index] = list[cursor];
      cursor += 1;
    }
  }
  return { id, name, cells };
}

const STANDARD_CARD = makeCard([
  [1, 2, 3, 4, 5],
  [16, 17, 18, 19, 20],
  [31, 32, 33, 34],
  [46, 47, 48, 49, 50],
  [61, 62, 63, 64, 65],
]);

const AI_CARD = makeCard(
  [
    [11, 12, 13, 14, 15],
    [26, 27, 28, 29, 30],
    [41, 42, 43, 44],
    [51, 52, 53, 54, 55],
    [66, 67, 68, 69, 70],
  ],
  'ai-1',
  '星仔',
);

function makeOpponent(card: BingoCard, id: 'ai-1' | 'ai-2' = 'ai-1', name = '星仔'): OpponentState {
  return { id, name, card, marked: createEmptyMarked(), pending: [] };
}

function markedAt(cells: readonly number[]): boolean[] {
  const marked = createEmptyMarked();
  for (const cell of cells) marked[cell] = true;
  return marked;
}

function withPlayer(
  state: BingoGameState,
  patch: Partial<Pick<BingoGameState, 'player' | 'called' | 'mode' | 'opponents' | 'autoMark'>>,
): BingoGameState {
  return { ...state, ...patch };
}

describe('number pool & columns', () => {
  it('maps columns to the classic 1–75 ranges', () => {
    expect(COLUMN_RANGES).toEqual([
      { index: 0, letter: 'B', min: 1, max: 15 },
      { index: 1, letter: 'I', min: 16, max: 30 },
      { index: 2, letter: 'N', min: 31, max: 45 },
      { index: 3, letter: 'G', min: 46, max: 60 },
      { index: 4, letter: 'O', min: 61, max: 75 },
    ]);
    expect(COLUMN_LETTERS).toEqual(['B', 'I', 'N', 'G', 'O']);
    expect(letterForNumber(1)).toBe('B');
    expect(letterForNumber(15)).toBe('B');
    expect(letterForNumber(16)).toBe('I');
    expect(letterForNumber(30)).toBe('I');
    expect(letterForNumber(31)).toBe('N');
    expect(letterForNumber(45)).toBe('N');
    expect(letterForNumber(46)).toBe('G');
    expect(letterForNumber(60)).toBe('G');
    expect(letterForNumber(61)).toBe('O');
    expect(letterForNumber(75)).toBe('O');
    expect(letterForNumber(0)).toBeNull();
    expect(letterForNumber(76)).toBeNull();
    expect(letterForNumber(12.5)).toBeNull();
    expect(columnOfNumber(75)).toBe(4);
    expect(columnOfNumber(76)).toBe(-1);
    expect(callLabel(12)).toBe('B12');
    expect(callLabel(75)).toBe('O75');
  });

  it('shuffles deterministically with an injected RNG and stays a permutation', () => {
    const a = createNumberPool(seededRng(7));
    const b = createNumberPool(seededRng(7));
    const c = createNumberPool(seededRng(8));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect([...a].sort((x, y) => x - y)).toEqual(
      Array.from({ length: POOL_MAX }, (_, index) => index + 1),
    );
    expect(new Set(a).size).toBe(POOL_MAX);
    expect(shuffle([1, 2, 3], () => 0)).toEqual([2, 3, 1]);
  });

  it('clamps degenerate RNG output safely', () => {
    const low = createNumberPool(() => -5);
    const high = createNumberPool(() => 5);
    expect([...low].sort((x, y) => x - y)).toHaveLength(POOL_MAX);
    expect([...high].sort((x, y) => x - y)).toHaveLength(POOL_MAX);
    expect(new Set(low).size).toBe(POOL_MAX);
    expect(new Set(high).size).toBe(POOL_MAX);
  });
});

describe('card generation', () => {
  it('fills each column from its range with no duplicates and a FREE center', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const card = generateCard(seededRng(seed), 'player', '你');
      expect(card.id).toBe('player');
      expect(card.cells).toHaveLength(CELL_COUNT);
      expect(card.cells[FREE_CELL]).toBeNull();
      const seen = new Set<number>();
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const range = COLUMN_RANGES[col];
        for (let row = 0; row < BOARD_SIZE; row += 1) {
          const index = row * BOARD_SIZE + col;
          if (index === FREE_CELL) continue;
          const value = card.cells[index];
          expect(typeof value).toBe('number');
          expect(value as number).toBeGreaterThanOrEqual(range.min);
          expect(value as number).toBeLessThanOrEqual(range.max);
          expect(seen.has(value as number)).toBe(false);
          seen.add(value as number);
        }
      }
      expect(seen.size).toBe(24);
      expect(findCellForNumber(card, 99)).toBe(-1);
      for (const value of seen) expect(findCellForNumber(card, value)).toBeGreaterThanOrEqual(0);
    }
  });

  it('createGame builds a ready state with shuffled pool, distinct cards and opponents', () => {
    const state = createGame(seededRng(42), { mode: 'double', autoMark: true, opponents: 2 });
    expect(state.mode).toBe('double');
    expect(state.status).toBe('ready');
    expect(state.paused).toBe(false);
    expect(state.autoMark).toBe(true);
    expect(state.speed).toBe(1);
    expect(state.clockMs).toBe(0);
    expect(state.called).toEqual([]);
    expect(state.lastCalled).toBeNull();
    expect(state.winner).toBeNull();
    expect(state.finishReason).toBeNull();
    expect(state.pool).toHaveLength(POOL_MAX);
    expect(state.opponents.map((opponent) => opponent.id)).toEqual(['ai-1', 'ai-2']);
    expect(state.opponents.map((opponent) => opponent.name)).toEqual(['星仔', '彩灯']);
    expect(state.player.marked[FREE_CELL]).toBe(true);
    expect(getMarkedNumberCount(state.player.marked)).toBe(0);
    const signatures = [state.player.card, ...state.opponents.map((o) => o.card)].map(
      cardSignature,
    );
    expect(new Set(signatures).size).toBe(3);
    for (const opponent of state.opponents) {
      expect(opponent.marked[FREE_CELL]).toBe(true);
      expect(opponent.pending).toEqual([]);
    }
  });

  it('defaults to single rival and supports zero opponents for simulation tests', () => {
    expect(createGame(seededRng(1)).opponents).toHaveLength(1);
    expect(createGame(seededRng(1), { opponents: 2 }).opponents).toHaveLength(2);
    expect(createGame(seededRng(1), { opponents: 0 }).opponents).toHaveLength(0);
    const fallback = createGame(seededRng(1), {
      mode: 'nope' as BingoMode,
      opponents: 9 as 1,
      speed: 3 as 1,
    });
    expect(fallback.mode).toBe('line');
    expect(fallback.opponents).toHaveLength(1);
    expect(fallback.speed).toBe(1);
  });
});

describe('game start, pause, resume & speed', () => {
  it('startGame only transitions from ready and schedules the first ball', () => {
    const ready = createGame(seededRng(3), { opponents: 0 });
    const started = startGame(ready);
    expect(started.status).toBe('playing');
    expect(started.nextDrawInMs).toBe(FIRST_DRAW_DELAY_MS);
    expect(started.drawIntervalMs).toBe(FIRST_DRAW_DELAY_MS);
    expect(startGame(started)).toBe(started);
  });

  it('pause freezes the clock, draw timer, AI and input until resumed', () => {
    let state = startGame(createGame(seededRng(5), { opponents: 1 }));
    state = { ...state, pool: [46, 1, ...state.pool.slice(2)] };
    state = tick(state, 100, seededRng(5));
    expect(state.clockMs).toBeCloseTo(100, 6);
    const paused = pauseGame(state);
    expect(paused.paused).toBe(true);
    expect(tick(paused, 60_000, seededRng(9))).toBe(paused);
    expect(markCell(paused, 0).outcome).toBe('inactive');
    expect(markCell(paused, 0).state).toBe(paused);
    expect(pauseGame(paused)).toBe(paused);
    expect(togglePauseGame(paused).paused).toBe(false);
    const resumed = resumeGame(paused);
    expect(resumed.paused).toBe(false);
    expect(resumed.clockMs).toBe(paused.clockMs);
    const advanced = tick(resumed, 50, seededRng(5));
    expect(advanced.clockMs).toBeCloseTo(150, 6);
    expect(pauseGame(startGame(createGame(seededRng(1), { opponents: 0 }))).status).toBe('playing');
  });

  it('scales real time by the speed multiplier and cycles 1×/2×/4×', () => {
    expect(SPEEDS).toEqual([1, 2, 4]);
    let state = startGame(createGame(seededRng(2), { opponents: 0 }));
    state = setSpeed(state, 2);
    expect(state.speed).toBe(2);
    state = tick(state, 500);
    expect(state.clockMs).toBeCloseTo(1000, 6);
    expect(state.nextDrawInMs).toBeCloseTo(FIRST_DRAW_DELAY_MS - 1000, 6);
    state = cycleSpeed(state);
    expect(state.speed).toBe(4);
    state = tick(state, 100);
    expect(state.clockMs).toBeCloseTo(1400, 6);
    expect(cycleSpeed(state).speed).toBe(1);
    expect(setSpeed(state, 4)).toBe(state);
    expect(setSpeed(state, 3 as 1)).toBe(state);
  });

  it('ignores zero and negative deltas', () => {
    const state = startGame(createGame(seededRng(2), { opponents: 0 }));
    expect(tick(state, 0)).toBe(state);
    expect(tick(state, -100)).toBe(state);
    expect(tick(state, Number.NaN)).toBe(state);
    expect(tick(createGame(seededRng(2), { opponents: 0 }), 5000)).toMatchObject({
      status: 'ready',
      clockMs: 0,
    });
  });
});

describe('drawing balls', () => {
  it('draws from the shuffled pool at 2.5–3.5 second intervals', () => {
    const rng = seededRng(11);
    const initial = createGame(rng, { opponents: 0 });
    const expectedOrder = initial.pool;
    let state = startGame(initial);
    const drawRng = seededRng(12);
    state = tick(state, FIRST_DRAW_DELAY_MS, drawRng);
    expect(state.called).toEqual([expectedOrder[0]]);
    expect(state.lastCalled).toBe(expectedOrder[0]);
    expect(state.pool).toHaveLength(POOL_MAX - 1);
    expect(state.drawIntervalMs).toBeGreaterThanOrEqual(DRAW_MIN_MS);
    expect(state.drawIntervalMs).toBeLessThanOrEqual(DRAW_MAX_MS);
    expect(state.nextDrawInMs).toBe(state.drawIntervalMs);
    const interval = state.drawIntervalMs;
    const before = tick(state, interval - 1, drawRng);
    expect(before.called).toHaveLength(1);
    state = tick(before, 1, drawRng);
    expect(state.called).toEqual(expectedOrder.slice(0, 2));
    expect(state.lastCalled).toBe(expectedOrder[1]);
  });

  it('handles large deltas across several draws in chronological order', () => {
    let state = startGame(createGame(seededRng(21), { opponents: 0 }));
    const order = state.pool;
    state = tick(state, 60_000, seededRng(22));
    expect(state.status).toBe('playing');
    expect(state.clockMs).toBeCloseTo(60_000, 4);
    expect(state.called.length).toBeGreaterThan(10);
    expect(state.called).toEqual(order.slice(0, state.called.length));
    expect(state.drawIntervalMs).toBeGreaterThanOrEqual(DRAW_MIN_MS);
    expect(state.drawIntervalMs).toBeLessThanOrEqual(DRAW_MAX_MS);
    const elapsed = state.clockMs;
    expect(elapsed).toBe(60_000);
    // Paused simulation is completely frozen.
    const paused = pauseGame(state);
    expect(tick(paused, 999_999, seededRng(22))).toBe(paused);
  });

  it('ends in a draw when the pool runs out without a winner (no opponents)', () => {
    let state = startGame(createGame(seededRng(21), { opponents: 0 }));
    state = tick(state, 10_000_000, seededRng(22));
    expect(state.status).toBe('finished');
    expect(state.called).toHaveLength(POOL_MAX);
    expect(state.pool).toHaveLength(0);
    expect(state.winner).toBeNull();
    expect(state.finishReason).toBe('exhausted');
    expect(getWinnerSide(state)).toBe('draw');
    const frozen = tick(state, 5000, seededRng(22));
    expect(frozen).toBe(state);
  });

  it('is deterministic for the same seed', () => {
    const run = (seed: number) => {
      let s = startGame(createGame(seededRng(seed), { opponents: 2 }));
      const r = seededRng(seed + 100);
      s = tick(s, 20_000, r);
      s = tick(s, 15_000, r);
      return s;
    };
    const a = run(77);
    const b = run(77);
    expect(a.called).toEqual(b.called);
    expect(a.clockMs).toBe(b.clockMs);
    expect(a.opponents.map((o) => o.marked)).toEqual(b.opponents.map((o) => o.marked));
    expect(a.player.card).toEqual(b.player.card);
    expect(a.opponents.map((o) => o.card)).toEqual(b.opponents.map((o) => o.card));
  });
});

describe('marking cells', () => {
  function playingState(mode: BingoMode = 'line', autoMark = false): BingoGameState {
    let state = startGame(createGame(seededRng(31), { mode, opponents: 0, autoMark }));
    state = withPlayer(state, { player: { card: STANDARD_CARD, marked: createEmptyMarked() } });
    return state;
  }

  it('rejects numbers that have not been called and invalid cells', () => {
    const state = playingState();
    const result = markCell(state, 0); // B1 not called
    expect(result.outcome).toBe('not-called');
    expect(result.state).toBe(state);
    expect(markCell(state, -1).outcome).toBe('invalid');
    expect(markCell(state, CELL_COUNT).outcome).toBe('invalid');
    expect(markCell(state, 1.5).outcome).toBe('invalid');
    expect(markCell(state, FREE_CELL).outcome).toBe('already');
    expect(markCell(createGame(seededRng(1)), 0).outcome).toBe('inactive');
  });

  it('marks called cells once and refuses duplicates', () => {
    let state = withPlayer(playingState(), { called: [1, 2] });
    const first = markCell(state, 0);
    expect(first.outcome).toBe('marked');
    expect(first.state.player.marked[0]).toBe(true);
    state = first.state;
    const again = markCell(state, 0);
    expect(again.outcome).toBe('already');
    expect(again.state.player.marked[0]).toBe(true);
  });

  it('detects a single row, column or diagonal completion with the FREE center', () => {
    // Middle row: B3, I3, N-free, G3, O3 (indices 10, 11, 12, 13, 14)
    let state = withPlayer(playingState('line'), { called: [3, 18, 48, 63] });
    for (const cell of [10, 11, 13]) {
      const result = markCell(state, cell);
      expect(result.outcome).toBe('marked');
      state = result.state;
      expect(state.status).toBe('playing');
    }
    const win = markCell(state, 14);
    expect(win.outcome).toBe('marked');
    expect(win.state.status).toBe('finished');
    expect(win.state.winner).toBe('player');
    expect(win.state.finishReason).toBe('line');
    expect(getWinnerSide(win.state)).toBe('player');
    expect(getCompletedLines(win.state.player.marked).map((line) => line.id)).toEqual(['row-2']);

    // Main diagonal: 0, 6, 12(free), 18, 24 → numbers 1,17,49,65
    const diag = withPlayer(playingState('line'), { called: [1, 17, 49, 65] });
    let d = diag;
    d = markCell(d, 0).state;
    d = markCell(d, 6).state;
    d = markCell(d, 18).state;
    expect(d.status).toBe('playing');
    d = markCell(d, 24).state;
    expect(d.status).toBe('finished');
    expect(d.winner).toBe('player');
    expect(getCompletedLines(d.player.marked).map((line) => line.id)).toEqual(['diag-main']);

    // Column 0: B1–B5 (indices 0, 5, 10, 15, 20)
    const col = withPlayer(playingState('line'), { called: [1, 2, 3, 4, 5] });
    let c = col;
    for (const cell of [0, 5, 10, 15]) c = markCell(c, cell).state;
    expect(c.status).toBe('playing');
    c = markCell(c, 20).state;
    expect(c.winner).toBe('player');
    expect(getCompletedLines(c.player.marked)[0].id).toBe('col-0');
  });

  it('requires two distinct lines in double mode', () => {
    // Row 0 needs 1,16,31,46,61; row 1 needs 2,17,32,47,62
    let state = withPlayer(playingState('double'), {
      called: [1, 16, 31, 46, 61, 2, 17, 32, 47, 62],
    });
    for (const cell of [0, 1, 2, 3]) state = markCell(state, cell).state;
    expect(state.status).toBe('playing');
    state = markCell(state, 4).state;
    expect(state.status).toBe('playing');
    expect(getCompletedLines(state.player.marked)).toHaveLength(1);
    for (const cell of [5, 6, 7, 8]) state = markCell(state, cell).state;
    expect(state.status).toBe('playing');
    const win = markCell(state, 9);
    expect(win.state.status).toBe('finished');
    expect(win.state.finishReason).toBe('double');
    expect(win.state.winner).toBe('player');
    expect(getCompletedLines(win.state.player.marked)).toHaveLength(2);
  });

  it('requires all 24 numbers in full mode and ignores the FREE center count', () => {
    let state = withPlayer(playingState('full'), { called: [...SAMPLE_NUMBERS] });
    // Mark 23 number cells (plus free center = 24 true cells)
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      if (cell === FREE_CELL || state.player.marked[cell]) continue;
      if (getMarkedNumberCount(state.player.marked) >= 23) break;
      state = markCell(state, cell).state;
    }
    expect(getMarkedNumberCount(state.player.marked)).toBe(23);
    expect(state.status).toBe('playing');
    expect(isGoalReached('full', state.player.marked)).toBe(false);
    const lastCell = state.player.marked.findIndex((marked, cell) => !marked && cell !== FREE_CELL);
    const result = markCell(state, lastCell);
    expect(result.outcome).toBe('marked');
    expect(result.state.status).toBe('finished');
    expect(result.state.finishReason).toBe('full');
    expect(result.state.winner).toBe('player');
    expect(getMarkedNumberCount(result.state.player.marked)).toBe(24);
  });

  it('highlights cells of completed lines only', () => {
    const marked = createEmptyMarked();
    expect(getCompletedLines(marked)).toEqual([]);
    for (const cell of [0, 1, 2, 3, 4]) marked[cell] = true;
    expect(getCompletedLineIds(marked)).toEqual(['row-0']);
    expect(getCompletedLineCells(marked)).toEqual([0, 1, 2, 3, 4]);
    // Adding col-4 creates two lines sharing index 4.
    for (const cell of [9, 14, 19, 24]) marked[cell] = true;
    expect(getCompletedLineIds(marked)).toEqual(['row-0', 'col-4']);
    expect(getCompletedLineCells(marked)).toEqual([0, 1, 2, 3, 4, 9, 14, 19, 24]);
  });

  it('reports progress per mode and mode metadata', () => {
    expect(LINE_COUNT).toBe(12);
    expect(LINES).toHaveLength(12);
    expect(BINGO_MODES.map((mode) => mode.id)).toEqual(['line', 'double', 'full']);
    expect(isBingoMode('line')).toBe(true);
    expect(isBingoMode('full')).toBe(true);
    expect(isBingoMode('other')).toBe(false);
    expect(getModeDef('double').targetLines).toBe(2);
    expect(getModeDef('full').targetMarks).toBe(24);
    expect(getModeDef('line').label).toBe('单线竞速');
    const marked = markedAt([0, 1, 2, 3, 4]);
    expect(getProgress('line', marked)).toEqual({ current: 1, target: 1, unit: 'lines' });
    expect(getProgress('double', marked)).toEqual({ current: 1, target: 2, unit: 'lines' });
    expect(getProgress('full', marked)).toEqual({ current: 5, target: 24, unit: 'marks' });
  });
});

describe('auto-mark', () => {
  it('marks drawn numbers automatically and wins when the goal completes', () => {
    const playerCard = makeCard([
      [1, 2, 3, 4, 5],
      [16, 17, 18, 19, 20],
      [31, 32, 33, 34],
      [46, 47, 48, 49, 50],
      [61, 62, 63, 64, 65],
    ]);
    let state = startGame(createGame(seededRng(4), { autoMark: true, opponents: 0 }));
    state = {
      ...state,
      pool: [1, 16, 31, 46, 61, 2, 17],
      player: { card: playerCard, marked: createEmptyMarked() },
    };
    const rng = seededRng(44);
    state = tick(state, FIRST_DRAW_DELAY_MS, rng);
    expect(state.called).toEqual([1]);
    expect(state.player.marked[findCellForNumber(playerCard, 1)]).toBe(true);
    state = tick(state, 20_000, rng);
    // All five numbers of row 0 are drawn → automatic win on the 5th ball.
    expect(state.called).toEqual([1, 16, 31, 46, 61]);
    expect(state.status).toBe('finished');
    expect(state.winner).toBe('player');
    expect(state.finishReason).toBe('line');
    expect(getCompletedLines(state.player.marked).map((line) => line.id)).toContain('row-0');
  });

  it('does not mark anything while auto-mark is off', () => {
    let state = startGame(createGame(seededRng(4), { autoMark: false, opponents: 0 }));
    state = tick(state, FIRST_DRAW_DELAY_MS, seededRng(45));
    expect(state.called).toHaveLength(1);
    expect(getMarkedNumberCount(state.player.marked)).toBe(0);
  });

  it('setAutoMark can be toggled mid-game and backfills called numbers', () => {
    let base = startGame(createGame(seededRng(6), { opponents: 0 }));
    base = {
      ...base,
      called: [1, 2, 50],
      player: { card: STANDARD_CARD, marked: createEmptyMarked() },
    };
    const enabled = setAutoMark(base, true);
    expect(enabled.autoMark).toBe(true);
    const markedCells = enabled.player.marked
      .map((marked, cell) => (marked ? cell : -1))
      .filter((cell) => cell >= 0);
    expect(markedCells.sort((a, b) => a - b)).toEqual([0, 5, 12, 23]);
    expect(enabled.status).toBe('playing');
    const disabled = setAutoMark(enabled, false);
    expect(disabled.autoMark).toBe(false);
    expect(disabled.player.marked).toEqual(enabled.player.marked);
    expect(setAutoMark(disabled, false)).toBe(disabled);
  });

  it('enabling auto-mark can complete the goal immediately and freeze the game', () => {
    let base = startGame(createGame(seededRng(6), { mode: 'line', opponents: 0 }));
    base = {
      ...base,
      called: [1, 16, 31, 46, 61],
      player: { card: STANDARD_CARD, marked: createEmptyMarked() },
    };
    const done = setAutoMark(base, true);
    expect(done.status).toBe('finished');
    expect(done.winner).toBe('player');
    expect(done.finishReason).toBe('line');
  });

  it('defers backfill while paused and applies it on resume', () => {
    let base = startGame(createGame(seededRng(6), { opponents: 0 }));
    base = {
      ...base,
      called: [1],
      player: { card: STANDARD_CARD, marked: createEmptyMarked() },
    };
    const paused = pauseGame(base);
    const flagged = setAutoMark(paused, true);
    expect(flagged.autoMark).toBe(true);
    expect(flagged.player.marked[0]).toBe(false);
    const resumed = resumeGame(flagged);
    expect(resumed.paused).toBe(false);
    expect(resumed.player.marked[0]).toBe(true);
  });
});

describe('AI opponents and race state machine', () => {
  function raceState(options: {
    mode?: BingoMode;
    pool: number[];
    opponents: OpponentState[];
    called?: number[];
    playerMarked?: boolean[];
  }): BingoGameState {
    const base = startGame(
      createGame(seededRng(50), { mode: options.mode ?? 'line', opponents: 0 }),
    );
    return {
      ...base,
      pool: options.pool,
      opponents: options.opponents,
      called: options.called ?? [],
      player: {
        card: STANDARD_CARD,
        marked: options.playerMarked ?? createEmptyMarked(),
      },
    };
  }

  it('schedules AI marks 0.8–1.8s after a draw and resolves them on time', () => {
    const rng = seededRng(60);
    let state = raceState({ pool: [51, 1, 2], opponents: [makeOpponent(AI_CARD)] });
    state = tick(state, FIRST_DRAW_DELAY_MS, rng);
    expect(state.called).toEqual([51]);
    const opponent = state.opponents[0];
    expect(opponent.pending).toHaveLength(1);
    expect(opponent.pending[0].cell).toBe(3); // G column row 0
    const dueAt = opponent.pending[0].dueAt;
    expect(dueAt).toBeGreaterThanOrEqual(FIRST_DRAW_DELAY_MS + AI_MIN_DELAY_MS);
    expect(dueAt).toBeLessThanOrEqual(FIRST_DRAW_DELAY_MS + AI_MAX_DELAY_MS);
    const before = tick(state, dueAt - state.clockMs - 1, rng);
    expect(before.opponents[0].marked[3]).toBe(false);
    expect(before.opponents[0].pending).toHaveLength(1);
    const after = tick(before, 1, rng);
    expect(after.opponents[0].marked[3]).toBe(true);
    expect(after.opponents[0].pending).toHaveLength(0);
  });

  it('ignores drawn numbers that are not on an AI card', () => {
    let state = raceState({ pool: [1, 2], opponents: [makeOpponent(AI_CARD)] });
    state = tick(state, FIRST_DRAW_DELAY_MS, seededRng(61));
    expect(state.called).toEqual([1]);
    expect(state.opponents[0].pending).toHaveLength(0);
  });

  it('AI winning ends the game immediately and freezes the clock', () => {
    // AI_CARD main diagonal: 11, 27, FREE, 54, 70 (cells 0, 6, 12, 18, 24).
    const aiMarked = markedAt([0, 6, 18]); // needs 70 at index 24 to complete diag-main
    const opponent: OpponentState = {
      ...makeOpponent(AI_CARD),
      marked: aiMarked,
    };
    let state = raceState({ pool: [70, 1, 2], opponents: [opponent] });
    const rng = seededRng(62);
    state = tick(state, FIRST_DRAW_DELAY_MS, rng);
    expect(state.called).toEqual([70]);
    expect(state.status).toBe('playing');
    const pending = state.opponents[0].pending;
    expect(pending).toHaveLength(1);
    expect(pending[0].cell).toBe(24);
    const dueAt = pending[0].dueAt;
    state = tick(state, dueAt - state.clockMs + 5, rng);
    expect(state.status).toBe('finished');
    expect(state.winner).toBe('ai-1');
    expect(state.finishReason).toBe('line');
    expect(getWinnerSide(state)).toBe('ai');
    expect(state.opponents[0].marked[24]).toBe(true);
    expect(state.clockMs).toBeCloseTo(dueAt, 4);
    const finishedClock = state.clockMs;
    const after = tick(state, 10_000, rng);
    expect(after).toBe(state);
    expect(after.clockMs).toBe(finishedClock);
    expect(markCell(after, 1).outcome).toBe('inactive');
  });

  it('player can win the race before a pending AI mark resolves', () => {
    const opponent: OpponentState = {
      ...makeOpponent(AI_CARD),
      marked: markedAt([0, 6, 18]),
    };
    let state = raceState({ pool: [70, 1, 2], opponents: [opponent] });
    state = tick(state, FIRST_DRAW_DELAY_MS, seededRng(63));
    // Make the player one cell away on row 0 and let the final number be called.
    state = {
      ...state,
      called: [...state.called, 1, 16, 31, 46, 61],
      player: { card: STANDARD_CARD, marked: markedAt([0, 1, 2, 3]) },
    };
    // Player marks O61 (cell 4) before the AI's pending mark is due.
    const playerWin = markCell(state, 4);
    expect(playerWin.outcome).toBe('marked');
    expect(playerWin.state.status).toBe('finished');
    expect(playerWin.state.winner).toBe('player');
    expect(playerWin.state.opponents[0].marked[24]).toBe(false);
    expect(playerWin.state.opponents[0].pending).toHaveLength(1);
    const frozen = tick(playerWin.state, 5000, seededRng(63));
    expect(frozen).toBe(playerWin.state);
  });

  it('with two rivals, either one can win the race', () => {
    const secondCard = makeCard(
      [
        [6, 7, 8, 9, 10],
        [21, 22, 23, 24, 25],
        [36, 37, 38, 39],
        [56, 57, 58, 59, 60],
        [71, 72, 73, 74, 75],
      ],
      'ai-2',
      '彩灯',
    );
    const first: OpponentState = makeOpponent(AI_CARD, 'ai-1', '星仔');
    const second: OpponentState = {
      ...makeOpponent(secondCard, 'ai-2', '彩灯'),
      // Column O completed except 75 on second card? Row 0: 6,21,36,56,71.
      marked: markedAt([0, 1, 2, 3]),
    };
    let state = raceState({
      pool: [71, 1],
      opponents: [first, second],
    });
    const rng = seededRng(64);
    state = tick(state, FIRST_DRAW_DELAY_MS, rng);
    const pending2 = state.opponents[1].pending[0];
    expect(pending2.number).toBe(71);
    state = tick(state, pending2.dueAt - state.clockMs + 1, rng);
    expect(state.status).toBe('finished');
    expect(state.winner).toBe('ai-2');
    expect(getWinnerSide(state)).toBe('ai');
  });

  it('AI delays stay within bounds across many seeded draws', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const rng = seededRng(seed * 13);
      let state = startGame(createGame(seededRng(seed), { opponents: 2 }));
      const calledSeen = new Set<number>();
      let guard = 0;
      while (state.status === 'playing' && guard < 200) {
        guard += 1;
        const beforeCalled = state.called.length;
        const beforeClock = state.clockMs;
        state = tick(state, 100, rng);
        for (const opponent of state.opponents) {
          for (const mark of opponent.pending) {
            const key = `${opponent.id}:${mark.number}`;
            if (!calledSeen.has(mark.number * 10 + (opponent.id === 'ai-1' ? 1 : 2))) {
              calledSeen.add(mark.number * 10 + (opponent.id === 'ai-1' ? 1 : 2));
              expect(key.length).toBeGreaterThan(0);
              expect(mark.dueAt).toBeGreaterThanOrEqual(beforeClock + AI_MIN_DELAY_MS - 1);
              expect(mark.dueAt).toBeLessThanOrEqual(state.clockMs + AI_MAX_DELAY_MS + 1);
            }
          }
        }
        expect(state.called.length >= beforeCalled).toBe(true);
      }
    }
  });
});

describe('persistence helpers', () => {
  it('sanitizes corrupt or partial stats safely', () => {
    expect(sanitizeStats(null)).toEqual(createEmptyStats());
    expect(sanitizeStats('oops')).toEqual(createEmptyStats());
    expect(sanitizeStats([1, 2, 3])).toEqual(createEmptyStats());
    expect(sanitizeStats({ modes: 'bad' })).toEqual(createEmptyStats());
    const cleaned = sanitizeStats({
      modes: {
        line: { plays: 5.9, wins: 9, bestTimeMs: 1234.7 },
        double: { plays: -3, wins: 'x', bestTimeMs: Number.NaN },
        full: { plays: 2, wins: 1, bestTimeMs: MAX_STORED_TIME_MS + 1 },
      },
    });
    expect(cleaned.modes.line).toEqual({ plays: 5, wins: 5, bestTimeMs: 1234 });
    expect(cleaned.modes.double).toEqual({ plays: 0, wins: 0, bestTimeMs: null });
    expect(cleaned.modes.full).toEqual({ plays: 2, wins: 1, bestTimeMs: null });
    expect(
      sanitizeStats({ modes: { line: { plays: 1e12, wins: 1e12, bestTimeMs: 0 } } }).modes.line,
    ).toEqual({ plays: MAX_STORED_COUNT, wins: MAX_STORED_COUNT, bestTimeMs: null });
    expect(sanitizeStats({ modes: { full: null } }).modes.full).toEqual({
      plays: 0,
      wins: 0,
      bestTimeMs: null,
    });
  });

  it('sanitizes settings with safe defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'double', autoMark: true, opponents: 2 })).toEqual({
      mode: 'double',
      autoMark: true,
      opponents: 2,
    });
    expect(sanitizeSettings({ mode: 'bogus', autoMark: 'yes', opponents: 5 })).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('records plays, wins and best times per mode without mutating input', () => {
    const empty = createEmptyStats();
    const firstWin = recordResult(empty, 'line', { won: true, timeMs: 45_678.9 });
    expect(firstWin.newRecord).toBe(true);
    expect(firstWin.stats.modes.line).toEqual({ plays: 1, wins: 1, bestTimeMs: 45_678 });
    expect(firstWin.stats.modes.double).toEqual({ plays: 0, wins: 0, bestTimeMs: null });
    expect(empty.modes.line.plays).toBe(0);

    const slower = recordResult(firstWin.stats, 'line', { won: true, timeMs: 60_000 });
    expect(slower.newRecord).toBe(false);
    expect(slower.stats.modes.line).toEqual({ plays: 2, wins: 2, bestTimeMs: 45_678 });

    const loss = recordResult(slower.stats, 'line', { won: false, timeMs: 10_000 });
    expect(loss.newRecord).toBe(false);
    expect(loss.stats.modes.line).toEqual({ plays: 3, wins: 2, bestTimeMs: 45_678 });

    const faster = recordResult(loss.stats, 'line', { won: true, timeMs: 30_000 });
    expect(faster.newRecord).toBe(true);
    expect(faster.stats.modes.line).toEqual({ plays: 4, wins: 3, bestTimeMs: 30_000 });

    const doubleWin = recordResult(faster.stats, 'double', { won: true, timeMs: 80_000 });
    expect(doubleWin.newRecord).toBe(true);
    expect(doubleWin.stats.modes.double).toEqual({ plays: 1, wins: 1, bestTimeMs: 80_000 });
    expect(doubleWin.stats.modes.line).toEqual({ plays: 4, wins: 3, bestTimeMs: 30_000 });
  });

  it('ignores invalid win times and cleans corrupted stats before recording', () => {
    const invalid = recordResult(sanitizeStats('corrupt'), 'full', {
      won: true,
      timeMs: Number.NaN,
    });
    expect(invalid.newRecord).toBe(false);
    expect(invalid.stats.modes.full).toEqual({ plays: 1, wins: 1, bestTimeMs: null });
    const recovered = recordResult(
      { modes: { line: { plays: 'bad', wins: 99, bestTimeMs: -1 } } } as never,
      'line',
      { won: true, timeMs: 1000 },
    );
    expect(recovered.stats.modes.line).toEqual({ plays: 1, wins: 1, bestTimeMs: 1000 });
    expect(recovered.newRecord).toBe(true);
  });

  it('formats durations as m:ss.d', () => {
    expect(formatDuration(0)).toBe('0:00.0');
    expect(formatDuration(-50)).toBe('0:00.0');
    expect(formatDuration(1234)).toBe('0:01.2');
    expect(formatDuration(65_400)).toBe('1:05.4');
    expect(formatDuration(Number.NaN)).toBe('0:00.0');
  });
});
