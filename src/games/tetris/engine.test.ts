import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BOARD_COLS,
  BOARD_ROWS,
  LOCK_DELAY_MS,
  PIECE_TYPES,
  TetrisEngine,
  getPieceCells,
} from './engine';

function stepGravity(engine: TetrisEngine, totalMs: number, step = 50): void {
  let remaining = totalMs;
  while (remaining > 0) {
    const chunk = Math.min(step, remaining);
    engine.update(chunk);
    remaining -= chunk;
  }
}

describe('TetrisEngine', () => {
  it('starts with an active piece and a preview queue', () => {
    const engine = new TetrisEngine({ rng: mulberry32(1) });
    expect(engine.status).toBe('playing');
    expect(engine.active).not.toBeNull();
    expect(engine.queue.length).toBeGreaterThanOrEqual(3);
    expect(engine.score).toBe(0);
    expect(engine.lines).toBe(0);
    expect(engine.level).toBe(1);
  });

  it('uses a 7-bag randomizer', () => {
    const engine = new TetrisEngine({ rng: mulberry32(99) });
    const firstSix = [engine.active!.type, ...engine.queue.slice(0, 5)];
    expect(new Set(firstSix).size).toBe(6);
    const missing = PIECE_TYPES.find((type) => !firstSix.includes(type))!;
    const drawn: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      expect(engine.status).toBe('playing');
      drawn.push(engine.active!.type);
      engine.moveLeft();
      engine.hardDrop();
    }
    expect(drawn).toEqual(firstSix);
    expect(engine.active!.type).toBe(missing);
  });

  it('moves left and right within board bounds', () => {
    const engine = new TetrisEngine({ rng: mulberry32(2) });
    const startX = engine.active!.x;
    expect(engine.moveLeft()).toBe(true);
    expect(engine.active!.x).toBe(startX - 1);
    expect(engine.moveRight()).toBe(true);
    expect(engine.active!.x).toBe(startX);

    let guard = 0;
    while (engine.moveLeft() && guard < 20) guard += 1;
    const cells = getPieceCells(engine.active!);
    expect(Math.min(...cells.map((c) => c.x))).toBe(0);
    expect(engine.moveLeft()).toBe(false);
  });

  it('rotates pieces and applies wall kicks near the wall', () => {
    const engine = new TetrisEngine({ rng: mulberry32(3) });
    engine.active = { type: 'T', rotation: 0, x: 0, y: 5 };
    // Spawn T occupies cols 1..3 within its 3x3 box; at x=0 rotating CW wants to kick.
    expect(engine.rotate(1)).toBe(true);
    expect(engine.active!.rotation).toBe(1);
    const cells = getPieceCells(engine.active!);
    expect(Math.min(...cells.map((c) => c.x))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...cells.map((c) => c.x))).toBeLessThan(BOARD_COLS);
  });

  it('rotates four times back to the original shape', () => {
    const engine = new TetrisEngine({ rng: mulberry32(4) });
    engine.active = { type: 'I', rotation: 0, x: 3, y: 4 };
    const original = getPieceCells(engine.active);
    expect(engine.rotate(1)).toBe(true);
    expect(engine.rotate(1)).toBe(true);
    expect(engine.rotate(1)).toBe(true);
    expect(engine.rotate(1)).toBe(true);
    expect(engine.active!.rotation).toBe(0);
    expect(getPieceCells(engine.active)).toEqual(original);
  });

  it('soft drop moves down one row and awards one point', () => {
    const engine = new TetrisEngine({ rng: mulberry32(5) });
    const startY = engine.active!.y;
    expect(engine.softDrop()).toBe(true);
    expect(engine.active!.y).toBe(startY + 1);
    expect(engine.score).toBe(1);
  });

  it('hard drop lands on the floor, locks and awards points', () => {
    const engine = new TetrisEngine({ rng: mulberry32(6) });
    engine.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    const distance = engine.hardDrop();
    expect(distance).toBe(BOARD_ROWS - 2);
    expect(engine.score).toBe((BOARD_ROWS - 2) * 2);
    expect(engine.board[18]![4]).toBe('O');
    expect(engine.board[19]![5]).toBe('O');
    expect(engine.active).not.toBeNull();
    expect(engine.active!.type).not.toBe('O');
  });

  it('clears full rows and scores a double', () => {
    const engine = new TetrisEngine({ rng: mulberry32(7) });
    for (const row of [18, 19]) {
      for (let c = 0; c < BOARD_COLS; c += 1) {
        if (c !== 4 && c !== 5) engine.board[row]![c] = 'I';
      }
    }
    engine.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    engine.hardDrop();
    expect(engine.lines).toBe(2);
    expect(engine.score).toBe(18 * 2 + 300);
    expect(engine.board[18]!.every((cell) => cell === null)).toBe(true);
    expect(engine.board[19]!.every((cell) => cell === null)).toBe(true);
    expect(engine.level).toBe(1);
  });

  it('levels up every 10 cleared lines and speeds up gravity', () => {
    const engine = new TetrisEngine({ rng: mulberry32(8) });
    const levelOneInterval = engine.dropInterval();
    for (let i = 0; i < 10; i += 1) {
      const col = i;
      for (let c = 0; c < BOARD_COLS; c += 1) engine.board[19]![c] = c === col ? null : 'I';
      // Vertical I: rotation 1 occupies matrix column 3, so x = col - 3 lands it in column 'col'.
      engine.active = { type: 'I', rotation: 1, x: col - 3, y: 0 };
      engine.hardDrop();
      expect(engine.lines).toBe(i + 1);
    }
    expect(engine.level).toBe(2);
    expect(engine.dropInterval()).toBeLessThan(levelOneInterval);
  });

  it('applies gravity at the level drop interval', () => {
    const engine = new TetrisEngine({ rng: mulberry32(9) });
    engine.active = { type: 'T', rotation: 0, x: 3, y: 0 };
    const startY = engine.active.y;
    stepGravity(engine, 700);
    expect(engine.active!.y).toBe(startY);
    stepGravity(engine, 100);
    expect(engine.active!.y).toBe(startY + 1);
  });

  it('locks a resting piece after the lock delay', () => {
    const engine = new TetrisEngine({ rng: mulberry32(10) });
    engine.active = { type: 'O', rotation: 0, x: 4, y: 18 };
    stepGravity(engine, LOCK_DELAY_MS - 50);
    expect(engine.board[18]![4]).toBeNull();
    stepGravity(engine, 100);
    expect(engine.board[18]![4]).toBe('O');
    expect(engine.board[19]![5]).toBe('O');
  });

  it('ends the game when the next piece cannot spawn', () => {
    const engine = new TetrisEngine({ rng: mulberry32(12) });
    // Block only the spawn columns (3-6) so the rows are not full and cannot be cleared.
    for (const row of [0, 1]) {
      for (const col of [3, 4, 5, 6]) engine.board[row]![col] = 'I';
    }
    engine.active = { type: 'O', rotation: 0, x: 4, y: 18 };
    stepGravity(engine, LOCK_DELAY_MS + 50);
    expect(engine.status).toBe('over');
    expect(engine.softDrop()).toBe(false);
    expect(engine.rotate(1)).toBe(false);
  });

  it('reset starts a fresh game', () => {
    const engine = new TetrisEngine({ rng: mulberry32(13) });
    engine.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    engine.hardDrop();
    engine.reset();
    expect(engine.score).toBe(0);
    expect(engine.lines).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.board.every((row) => row.every((cell) => cell === null))).toBe(true);
  });

  it('ghostY predicts the landing row', () => {
    const engine = new TetrisEngine({ rng: mulberry32(14) });
    engine.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    expect(engine.ghostY()).toBe(18);
  });
});
