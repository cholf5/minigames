import { describe, expect, it } from 'vitest';
import { GO_BANNER_MS, PALETTE, mapPointerToField } from './renderer';

describe('aim-trainer renderer helpers', () => {
  it('maps pointer coordinates from the viewport into field space', () => {
    const rect = { left: 10, top: 20, width: 300, height: 500 };
    const field = { width: 300, height: 500 };
    expect(mapPointerToField(rect, 10, 20, field)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToField(rect, 160, 270, field)).toEqual({ x: 150, y: 250 });
    expect(mapPointerToField(rect, 310, 520, field)).toEqual({ x: 300, y: 500 });
  });

  it('scales pointer coordinates when the canvas CSS size differs from the field', () => {
    const rect = { left: 0, top: 0, width: 600, height: 400 };
    const field = { width: 300, height: 200 };
    expect(mapPointerToField(rect, 300, 200, field)).toEqual({ x: 150, y: 100 });
    const offset = { left: 50, top: 30, width: 600, height: 400 };
    expect(mapPointerToField(offset, 650, 430, field)).toEqual({ x: 300, y: 200 });
  });

  it('never divides by zero for a zero-sized rect', () => {
    const result = mapPointerToField({ left: 0, top: 0, width: 0, height: 0 }, 12, 34, {
      width: 304,
      height: 504,
    });
    expect(Number.isFinite(result.x)).toBe(true);
    expect(Number.isFinite(result.y)).toBe(true);
    expect(result).toEqual({ x: 12 * 304, y: 34 * 504 });
  });

  it('exposes distinct hot/decoy palette colours and a positive banner duration', () => {
    expect(PALETTE.hot).not.toBe(PALETTE.decoy);
    expect(PALETTE.gold).not.toBe(PALETTE.hot);
    expect(GO_BANNER_MS).toBeGreaterThan(0);
  });
});
