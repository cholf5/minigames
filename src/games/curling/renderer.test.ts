import { describe, expect, it } from 'vitest';
import { computeLayout, isPointInRect, logicalToScreen, screenToLogical } from './renderer';

const SIZES: readonly (readonly [number, number, number])[] = [
  [302, 502, 2],
  [320, 568, 2],
  [390, 844, 3],
  [844, 390, 2],
  [926, 710, 2],
  [1280, 800, 1],
  [1920, 1080, 1],
];

function rectInsideCanvas(
  rect: { x: number; y: number; w: number; h: number },
  w: number,
  h: number,
): boolean {
  return rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= w + 0.001 && rect.y + rect.h <= h + 0.001;
}

describe('computeLayout', () => {
  it('keeps the sheet, controls and overlay inside the canvas at every size', () => {
    for (const [w, h, dpr] of SIZES) {
      const layout = computeLayout(w, h, dpr);
      expect(layout.w).toBe(w);
      expect(layout.h).toBe(h);
      expect(layout.scale).toBeGreaterThan(0.02);
      expect(rectInsideCanvas(layout.sheet, w, h)).toBe(true);
      expect(layout.sheet.y).toBeGreaterThanOrEqual(layout.hudH);
      expect(layout.sheet.y + layout.sheet.h).toBeLessThanOrEqual(h - layout.controlsH + 0.001);
      for (const rect of [
        layout.startRect,
        layout.againRect,
        layout.spinLeftRect,
        layout.spinRightRect,
        layout.sweepRect,
      ]) {
        expect(rectInsideCanvas(rect, w, h)).toBe(true);
      }
      expect(rectInsideCanvas(layout.card, w, h)).toBe(true);
      expect(isPointInRect(layout.card, layout.startRect.x + 2, layout.startRect.y + 2)).toBe(true);
      expect(layout.startRect.x + layout.startRect.w).toBeLessThanOrEqual(
        layout.card.x + layout.card.w,
      );
      expect(layout.startRect.y + layout.startRect.h).toBeLessThanOrEqual(
        layout.card.y + layout.card.h,
      );
      expect(layout.spinLeftRect.x + layout.spinLeftRect.w).toBeLessThan(layout.spinRightRect.x);
      expect(layout.sweepRect.y + layout.sweepRect.h).toBeLessThanOrEqual(h);
    }
  });

  it('rotates the sheet on wide screens only', () => {
    expect(computeLayout(390, 844, 2).horizontal).toBe(false);
    expect(computeLayout(320, 568, 2).horizontal).toBe(false);
    expect(computeLayout(844, 390, 2).horizontal).toBe(true);
    expect(computeLayout(1280, 800, 1).horizontal).toBe(true);
  });

  it('marks short screens as compact', () => {
    expect(computeLayout(320, 568, 2).compact).toBe(true);
    expect(computeLayout(844, 390, 2).compact).toBe(true);
    expect(computeLayout(1280, 800, 1).compact).toBe(false);
  });
});

describe('coordinate mapping', () => {
  it('round-trips logical points in both orientations', () => {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
      [1280, 800],
    ] as const) {
      const layout = computeLayout(w, h, 1);
      for (const [x, y] of [
        [450, 330],
        [60, 60],
        [840, 1660],
      ] as const) {
        const screen = logicalToScreen(layout, x, y);
        const logical = screenToLogical(layout, screen.x, screen.y);
        expect(logical.x).toBeCloseTo(x, 6);
        expect(logical.y).toBeCloseTo(y, 6);
      }
    }
  });

  it('puts the house near the top in portrait and on the right in landscape', () => {
    const portrait = computeLayout(390, 844, 1);
    const portraitHouse = logicalToScreen(portrait, 450, 330);
    const portraitHack = logicalToScreen(portrait, 450, 1620);
    expect(portraitHouse.y).toBeLessThan(portraitHack.y);
    expect(Math.abs(portraitHouse.x - portraitHack.x)).toBeLessThan(1);

    const landscape = computeLayout(1280, 800, 1);
    const landscapeHouse = logicalToScreen(landscape, 450, 330);
    const landscapeHack = logicalToScreen(landscape, 450, 1620);
    expect(landscapeHouse.x).toBeGreaterThan(landscapeHack.x);
    expect(Math.abs(landscapeHouse.y - landscapeHack.y)).toBeLessThan(1);
  });

  it('maps the house and the hack onto the sheet centre', () => {
    const layout = computeLayout(390, 844, 1);
    const houseScreen = logicalToScreen(layout, 450, 330);
    const house = screenToLogical(layout, houseScreen.x, houseScreen.y);
    expect(house.x).toBeCloseTo(450, 6);
    expect(house.y).toBeCloseTo(330, 6);
    const hack = logicalToScreen(layout, 450, 1620);
    expect(hack.x).toBeGreaterThan(layout.sheet.x);
    expect(hack.x).toBeLessThan(layout.sheet.x + layout.sheet.w);
  });
});

describe('hit testing', () => {
  it('includes the boundary and excludes outside points', () => {
    const rect = { x: 10, y: 20, w: 100, h: 50 };
    expect(isPointInRect(rect, 10, 20)).toBe(true);
    expect(isPointInRect(rect, 110, 70)).toBe(true);
    expect(isPointInRect(rect, 9, 40)).toBe(false);
    expect(isPointInRect(rect, 60, 71)).toBe(false);
  });
});
