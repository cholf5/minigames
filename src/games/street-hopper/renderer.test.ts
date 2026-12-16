import { describe, expect, it } from 'vitest';
import { COLS } from './engine';
import { computeLayout, dpadRect, directionFromKey, directionFromVector } from './renderer';

describe('Street Hopper layout', () => {
  it('keeps the square field inside a desktop canvas without a virtual pad', () => {
    const layout = computeLayout(1280, 720, 2, false);
    expect(layout.fieldSize).toBeCloseTo(layout.cell * COLS, 6);
    expect(layout.fieldSize).toBeLessThanOrEqual(720);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldY).toBeGreaterThanOrEqual(layout.hudH);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(1280);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(720);
    expect(layout.dpadSize).toBe(0);
    expect(dpadRect(layout).width).toBe(0);
  });

  it('reserves a touch pad below the field on a 390 px phone', () => {
    const layout = computeLayout(390, 700, 3, true);
    expect(layout.coarse).toBe(true);
    expect(layout.dpadSize).toBeGreaterThanOrEqual(116);
    expect(layout.dpadOnSide).toBe(false);
    const pad = dpadRect(layout);
    expect(pad.left).toBeGreaterThanOrEqual(0);
    expect(pad.top).toBeGreaterThanOrEqual(layout.fieldY + layout.fieldSize);
    expect(pad.top + pad.height).toBeLessThanOrEqual(700);
  });

  it('fits both field and pad on a 320 px phone without horizontal overflow', () => {
    const layout = computeLayout(320, 568, 2, true);
    expect(layout.fieldSize).toBeGreaterThanOrEqual(COLS * 8);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(320);
    const pad = dpadRect(layout);
    expect(pad.left).toBeGreaterThanOrEqual(0);
    expect(pad.left + pad.width).toBeLessThanOrEqual(320);
    expect(pad.top).toBeGreaterThanOrEqual(layout.fieldY + layout.fieldSize);
  });

  it('moves the touch pad beside the field on a short landscape screen', () => {
    const layout = computeLayout(844, 390, 2, true);
    expect(layout.dpadOnSide).toBe(true);
    const pad = dpadRect(layout);
    expect(pad.left).toBeGreaterThanOrEqual(layout.fieldX + layout.fieldSize);
    expect(pad.left + pad.width).toBeLessThanOrEqual(844);
    expect(pad.top + pad.height).toBeLessThanOrEqual(390);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(390);
  });

  it('survives degenerate canvas sizes', () => {
    const layout = computeLayout(0, 0, 1, false);
    expect(layout.w).toBeGreaterThan(0);
    expect(layout.h).toBeGreaterThan(0);
    expect(layout.cell).toBeGreaterThan(0);
    expect(Number.isFinite(layout.fieldX)).toBe(true);
    expect(Number.isFinite(layout.fieldY)).toBe(true);
  });
});

describe('Street Hopper input helpers', () => {
  it('maps WASD and arrow keys, ignoring unrelated keys', () => {
    expect(directionFromKey('arrowup')).toBe('up');
    expect(directionFromKey('w')).toBe('up');
    expect(directionFromKey('s')).toBe('down');
    expect(directionFromKey('arrowleft')).toBe('left');
    expect(directionFromKey('d')).toBe('right');
    expect(directionFromKey('enter')).toBeNull();
    expect(directionFromKey('r')).toBeNull();
  });

  it('picks the dominant swipe axis and ignores tiny movement', () => {
    expect(directionFromVector(40, 8)).toBe('right');
    expect(directionFromVector(-40, 12)).toBe('left');
    expect(directionFromVector(6, 32)).toBe('down');
    expect(directionFromVector(3, -28)).toBe('up');
    expect(directionFromVector(0, 0)).toBeNull();
  });
});
