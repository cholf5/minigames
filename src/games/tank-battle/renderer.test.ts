import { describe, expect, it } from 'vitest';
import { FIELD_SIZE } from './engine';
import { computeLayout, fieldToScreen } from './renderer';

describe('responsive battlefield layout', () => {
  it('centres a square field below the HUD on desktop', () => {
    const layout = computeLayout(1280, 800, 1, 34, false);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldW).toBe(layout.fieldH);
    expect(layout.fieldW).toBeGreaterThan(400);
    expect(layout.fieldX + layout.fieldW / 2).toBeCloseTo(640, 6);
    expect(layout.fieldY).toBeGreaterThanOrEqual(34 + 42);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(800);
    expect(layout.scale * FIELD_SIZE).toBeCloseTo(layout.fieldW, 6);
  });

  it('uses a side HUD on wide, short landscape screens', () => {
    const layout = computeLayout(844, 390, 2, 34, true);
    expect(layout.sideHud).toBe(true);
    expect(layout.touch).toBe(true);
    expect(layout.hudX + layout.hudW).toBeLessThan(layout.fieldX);
    expect(layout.fieldW).toBe(layout.fieldH);
    expect(layout.fieldY).toBeGreaterThanOrEqual(34);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(390);
    expect(layout.fieldX + layout.fieldW).toBeLessThanOrEqual(844);
  });

  it('reserves room for touch controls on portrait phones', () => {
    for (const width of [390, 320]) {
      const touch = computeLayout(width, width === 390 ? 700 : 480, 2, 34, true);
      expect(touch.sideHud).toBe(false);
      expect(touch.fieldX).toBeGreaterThanOrEqual(0);
      expect(touch.fieldX + touch.fieldW).toBeLessThanOrEqual(width);
      expect(touch.fieldY + touch.fieldH).toBeLessThanOrEqual(width === 390 ? 700 : 480);
      expect(touch.fieldW).toBe(touch.fieldH);

      const plain = computeLayout(width, width === 390 ? 700 : 480, 2, 34, false);
      expect(plain.fieldW).toBeGreaterThanOrEqual(touch.fieldW);
      expect(plain.fieldY + plain.fieldH).toBeLessThanOrEqual(width === 390 ? 700 : 480);
    }
  });

  it('never lets the field overflow a small viewport', () => {
    const sizes: Array<[number, number]> = [
      [320, 480],
      [390, 844],
      [844, 390],
      [1024, 700],
      [1600, 1000],
    ];
    for (const [w, h] of sizes) {
      for (const touch of [true, false]) {
        const layout = computeLayout(w, h, 1, 34, touch);
        expect(layout.fieldX).toBeGreaterThanOrEqual(0);
        expect(layout.fieldY).toBeGreaterThanOrEqual(layout.toolbarH);
        expect(layout.fieldX + layout.fieldW).toBeLessThanOrEqual(w + 0.01);
        expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(h + 0.01);
        expect(layout.scale).toBeGreaterThan(0);
      }
    }
  });

  it('maps logical coordinates uniformly onto the field', () => {
    const layout = computeLayout(1024, 700, 2, 34, false);
    const topLeft = fieldToScreen(layout, 0, 0);
    const bottomRight = fieldToScreen(layout, FIELD_SIZE, FIELD_SIZE);
    expect(topLeft.x).toBeCloseTo(layout.fieldX, 6);
    expect(topLeft.y).toBeCloseTo(layout.fieldY, 6);
    expect(bottomRight.x).toBeCloseTo(layout.fieldX + layout.fieldW, 6);
    expect(bottomRight.y).toBeCloseTo(layout.fieldY + layout.fieldH, 6);
    const middle = fieldToScreen(layout, FIELD_SIZE / 2, FIELD_SIZE / 2);
    expect(middle.x).toBeCloseTo(layout.fieldX + layout.fieldW / 2, 6);
    expect(middle.y).toBeCloseTo(layout.fieldY + layout.fieldH / 2, 6);
  });
});
