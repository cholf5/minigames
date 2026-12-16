import { describe, expect, it } from 'vitest';
import {
  AIM_MAX,
  AIM_MIN,
  BUBBLE_RADIUS,
  COLS,
  DANGER_Y,
  LEVEL_BONUS_POINTS,
  POP_POINTS,
  START_SHOTS_PER_DROP,
  VIEW_WIDTH,
  BubbleShooterEngine,
  bubbleX,
  bubbleY,
  cellCenter,
  colorCountForLevel,
  emptyRow,
  findColorGroup,
  findFloatingCells,
  initialRowsForLevel,
  levelClearBonus,
  neighborsOf,
  sanitizeBestScore,
  shotsPerDropForLevel,
  type BubbleEvent,
  type GridRow,
} from './engine';

/** Deterministic LCG so seeded engines stay reproducible across runs. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function blankRows(count: number): GridRow[] {
  return Array.from({ length: count }, (_, row) => emptyRow(row));
}

function occupiedCount(rows: readonly GridRow[]): number {
  return rows.reduce((total, row) => total + row.cells.filter((color) => color !== null).length, 0);
}

function runShot(engine: BubbleShooterEngine, target?: { x: number; y: number }): BubbleEvent[] {
  if (target) engine.setAimToward(target.x, target.y);
  const events: BubbleEvent[] = [];
  expect(engine.shoot()).toBe(true);
  for (let step = 0; step < 60 && engine.shot !== null; step += 1) {
    events.push(...engine.update(0.05));
  }
  return events;
}

describe('grid geometry', () => {
  it('alternates row stagger and keeps neighbours exactly one bubble apart', () => {
    const rows = blankRows(3);
    expect(rows[0].shift).toBe(0);
    expect(rows[1].shift).toBe(1);
    expect(bubbleX(0, 0)).toBe(BUBBLE_RADIUS);
    expect(bubbleX(1, 0)).toBe(BUBBLE_RADIUS * 2);
    expect(bubbleY(0)).toBe(62 + BUBBLE_RADIUS);
    expect(VIEW_WIDTH).toBe(BUBBLE_RADIUS * (COLS * 2 + 1));

    const neighbors = neighborsOf(rows, 0, 0);
    expect(neighbors).toEqual(
      expect.arrayContaining([
        { row: 0, col: 1 },
        { row: 1, col: 0 },
      ]),
    );
    expect(neighbors).toHaveLength(2);
    for (const neighbor of neighbors) {
      const a = cellCenter(rows, { row: 0, col: 0 });
      const b = cellCenter(rows, neighbor);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(BUBBLE_RADIUS * 2, 5);
    }
  });

  it('gives an interior cell six neighbours', () => {
    const rows = blankRows(3);
    const neighbors = neighborsOf(rows, 1, 5);
    expect(neighbors).toHaveLength(6);
    expect(new Set(neighbors.map((cell) => `${cell.row}:${cell.col}`)).size).toBe(6);
  });
});

describe('level setup', () => {
  it('fills the opening board with the level palette and playable colours', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(7) });
    expect(engine.level).toBe(1);
    expect(engine.rows).toHaveLength(initialRowsForLevel(1));
    expect(engine.shotsUntilDrop).toBe(START_SHOTS_PER_DROP);
    expect(engine.status).toBe('playing');

    const present = new Set<number>();
    for (const row of engine.rows) {
      expect(row.cells).toHaveLength(COLS);
      for (const color of row.cells) {
        expect(color).not.toBeNull();
        expect(color).toBeGreaterThanOrEqual(0);
        expect(color).toBeLessThan(colorCountForLevel(1));
        if (color !== null) present.add(color);
      }
    }
    expect(present.has(engine.currentColor)).toBe(true);
    expect(present.has(engine.nextColor)).toBe(true);
  });

  it('is reproducible with the same RNG seed', () => {
    const a = new BubbleShooterEngine({ rng: seeded(42) });
    const b = new BubbleShooterEngine({ rng: seeded(42) });
    expect(a.rows).toEqual(b.rows);
    expect(a.currentColor).toBe(b.currentColor);
    expect(a.nextColor).toBe(b.nextColor);
  });

  it('scales difficulty with the level', () => {
    expect(colorCountForLevel(1)).toBe(4);
    expect(colorCountForLevel(3)).toBe(5);
    expect(colorCountForLevel(5)).toBe(6);
    expect(colorCountForLevel(9)).toBe(6);
    expect(initialRowsForLevel(1)).toBe(5);
    expect(initialRowsForLevel(5)).toBe(6);
    expect(shotsPerDropForLevel(1)).toBe(9);
    expect(shotsPerDropForLevel(4)).toBe(6);
    expect(shotsPerDropForLevel(9)).toBe(5);
    expect(levelClearBonus(1)).toBe(LEVEL_BONUS_POINTS);
    expect(levelClearBonus(3)).toBe(LEVEL_BONUS_POINTS + 200);
  });
});

describe('aiming', () => {
  it('clamps the aim to the upward hemisphere and mirrors downward points', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(1) });
    engine.setAimToward(0, 760);
    expect(engine.aim).toBeCloseTo(AIM_MIN, 5);
    engine.setAimToward(VIEW_WIDTH, 760);
    expect(engine.aim).toBeCloseTo(AIM_MAX, 5);
    engine.setAimToward(230, 0);
    expect(engine.aim).toBeCloseTo(-Math.PI / 2, 5);
    engine.rotateAim(10);
    expect(engine.aim).toBeCloseTo(AIM_MAX, 5);
    engine.rotateAim(-10);
    expect(engine.aim).toBeCloseTo(AIM_MIN, 5);
  });

  it('swaps the current and next bubble while idle only', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(3) });
    const current = engine.currentColor;
    const next = engine.nextColor;
    expect(engine.swap()).toBe(true);
    expect(engine.currentColor).toBe(next);
    expect(engine.nextColor).toBe(current);

    engine.aim = -Math.PI / 2;
    engine.shoot();
    expect(engine.swap()).toBe(false);
  });
});

describe('shots and snapping', () => {
  it('flies upward and attaches to the ceiling when the board is empty', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(5) });
    engine.rows = [];
    engine.currentColor = 0;
    engine.nextColor = 1;
    engine.shotsUntilDrop = 9;

    const events = runShot(engine);
    const snap = events.find((event) => event.type === 'snap');
    expect(snap).toBeDefined();
    if (snap?.type === 'snap') expect(snap.cell).toEqual({ row: 0, col: 5 });
    expect(engine.rows[0]?.cells[5]).toBe(0);
    expect(engine.shotsUntilDrop).toBe(8);
    expect(engine.shotsFired).toBe(1);
  });

  it('attaches to the empty slot next to the bubble it hits', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(9) });
    const rows = blankRows(1);
    rows[0].cells[5] = 1;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.shotsUntilDrop = 9;

    const events = runShot(engine);
    expect(events.some((event) => event.type === 'snap')).toBe(true);
    expect(engine.rows[0].cells[5]).toBe(1);
    expect(engine.rows[1]?.cells[5]).toBe(0);
    expect(events.some((event) => event.type === 'pop')).toBe(false);
  });

  it('previews a path with wall bounces and a landing slot', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(11) });
    engine.rows = [];
    engine.aim = AIM_MIN + 0.1;
    const preview = engine.preview();
    expect(preview.points.length).toBeGreaterThan(2);
    expect(preview.cell).not.toBeNull();
    expect(preview.landing).not.toBeNull();
    expect(preview.points.some((point) => point.x <= BUBBLE_RADIUS + 0.001)).toBe(true);
  });

  it('previews the landing slot next to a blocking bubble', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(13) });
    const rows = blankRows(1);
    rows[0].cells[5] = 2;
    engine.rows = rows;
    engine.aim = -Math.PI / 2;
    const preview = engine.preview();
    expect(preview.cell).toEqual({ row: 1, col: 5 });
    expect(preview.landing?.x).toBeCloseTo(bubbleX(1, 5), 5);
  });
});

describe('clearing bubbles', () => {
  it('pops three connected same-coloured bubbles and clears the level', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(17) });
    const rows = blankRows(1);
    rows[0].cells[5] = 0;
    rows[0].cells[6] = 0;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.shotsUntilDrop = 9;

    const events = runShot(engine, { x: 240, y: 0 });
    const pop = events.find((event) => event.type === 'pop');
    expect(pop).toBeDefined();
    if (pop?.type === 'pop') {
      expect(pop.bubbles).toHaveLength(3);
      expect(pop.points).toBe(POP_POINTS * 3);
    }
    expect(events.some((event) => event.type === 'level-clear')).toBe(true);
    expect(engine.score).toBe(POP_POINTS * 3 + LEVEL_BONUS_POINTS);
    expect(engine.rows).toHaveLength(0);
    expect(engine.levelClearTimer).toBeGreaterThan(0);
  });

  it('drops bubbles that lose their connection to the ceiling', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(19) });
    const rows = blankRows(3);
    rows[0].cells[5] = 0;
    rows[0].cells[6] = 0;
    // Hangs from (0,6) before the shot and is only one slot next to the landing cell.
    rows[1].cells[6] = 2;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.shotsUntilDrop = 9;

    const events = runShot(engine, { x: 240, y: 0 });
    const drop = events.find((event) => event.type === 'drop');
    expect(drop).toBeDefined();
    if (drop?.type === 'drop') {
      expect(drop.bubbles).toHaveLength(1);
      expect(drop.bubbles[0].color).toBe(2);
      expect(drop.points).toBe(20);
    }
    expect(engine.droppedCount).toBe(1);
    expect(engine.score).toBe(3 * POP_POINTS + 20 + LEVEL_BONUS_POINTS);
  });

  it('finds only the same-coloured connected component', () => {
    const rows = blankRows(3);
    rows[0].cells[0] = 0;
    rows[0].cells[1] = 1;
    rows[1].cells[0] = 0;
    rows[2].cells[0] = 0;
    expect(findColorGroup(rows, { row: 0, col: 0 })).toHaveLength(3);
    expect(findColorGroup(rows, { row: 0, col: 1 })).toHaveLength(1);
    expect(findColorGroup(rows, { row: 0, col: 4 })).toHaveLength(0);
  });

  it('flags every bubble that is not anchored to the ceiling', () => {
    const rows = blankRows(3);
    rows[0].cells[0] = 0;
    rows[1].cells[0] = 0;
    rows[2].cells[0] = 0;
    rows[0].cells[4] = 1;

    expect(findFloatingCells(rows)).toHaveLength(0);
    rows[0].cells[0] = null;
    const floating = findFloatingCells(rows);
    expect(floating).toHaveLength(2);
    expect(floating).toEqual(
      expect.arrayContaining([
        { row: 1, col: 0 },
        { row: 2, col: 0 },
      ]),
    );

    rows[0].cells[4] = null;
    expect(findFloatingCells(rows)).toHaveLength(2);
  });
});

describe('descending rows and failure', () => {
  it('adds a staggered row after the shot budget is spent', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(23) });
    const rows = blankRows(1);
    rows[0].cells[0] = 1;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.shotsUntilDrop = 1;

    const events = runShot(engine);
    expect(events.some((event) => event.type === 'new-row')).toBe(true);
    expect(engine.rows).toHaveLength(2);
    expect(engine.rows[0].shift).toBe(1);
    expect(engine.rows[0].cells.some((color) => color !== null)).toBe(true);
    expect(engine.shotsUntilDrop).toBe(shotsPerDropForLevel(1));
    expect(engine.rows[1].cells[5]).toBe(0);
  });

  it('ends the run when a bubble crosses the danger line', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(29) });
    const rows = blankRows(17);
    for (let row = 0; row < rows.length; row += 1) rows[row].cells[10] = 1;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.shotsUntilDrop = 9;

    expect(engine.hasReachedDanger()).toBe(true);
    const events = runShot(engine);
    const over = events.find((event) => event.type === 'game-over');
    expect(over).toBeDefined();
    expect(engine.status).toBe('gameover');
    expect(engine.update(0.05)).toHaveLength(0);
  });

  it('keeps bubble row 15 safe and row 16 dangerous', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(31) });
    const rows = blankRows(17);
    rows[15].cells[0] = 1;
    engine.rows = rows;
    expect(engine.hasReachedDanger()).toBe(false);
    rows[16].cells[0] = 1;
    expect(engine.hasReachedDanger()).toBe(true);
    expect(bubbleY(16) + BUBBLE_RADIUS).toBeGreaterThan(DANGER_Y);
  });
});

describe('levels', () => {
  it('starts the next level after the short pause and keeps the score', () => {
    const engine = new BubbleShooterEngine({ rng: seeded(37) });
    const rows = blankRows(1);
    rows[0].cells[5] = 0;
    rows[0].cells[6] = 0;
    engine.rows = rows;
    engine.currentColor = 0;
    engine.nextColor = 0;
    engine.score = 120;

    runShot(engine, { x: 240, y: 0 });
    expect(engine.levelClearTimer).toBeGreaterThan(0);
    const scoreAfterClear = engine.score;

    for (let step = 0; step < 40; step += 1) engine.update(0.05);
    expect(engine.level).toBe(2);
    expect(engine.score).toBe(scoreAfterClear);
    expect(engine.rows).toHaveLength(initialRowsForLevel(2));
    expect(occupiedCount(engine.rows)).toBe(COLS * initialRowsForLevel(2));
    expect(engine.status).toBe('playing');
    expect(engine.levelClearTimer).toBe(0);
  });
});

describe('best score', () => {
  it('sanitises persisted values', () => {
    expect(sanitizeBestScore(1234)).toBe(1234);
    expect(sanitizeBestScore(12.9)).toBe(12);
    expect(sanitizeBestScore('340')).toBe(340);
    expect(sanitizeBestScore(-5)).toBe(0);
    expect(sanitizeBestScore(Number.NaN)).toBe(0);
    expect(sanitizeBestScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBestScore(null)).toBe(0);
    expect(sanitizeBestScore(true)).toBe(0);
    expect(sanitizeBestScore(undefined)).toBe(0);
    expect(sanitizeBestScore(1e12)).toBe(999_999_999);
  });
});
