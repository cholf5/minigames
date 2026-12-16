import { describe, expect, it } from 'vitest';
import { computeLayout, isPointInRect, pointerToAim } from './renderer';

const SIZES: readonly (readonly [number, number, number])[] = [
  [302, 502, 2],
  [926, 710, 2],
  [372, 778, 2],
  [818, 308, 2],
  [1280, 800, 1],
];

describe('computeLayout', () => {
  it('keeps the lane, pin deck and controls inside the canvas at every size', () => {
    for (const [w, h, dpr] of SIZES) {
      const layout = computeLayout(w, h, dpr);
      expect(layout.w).toBe(w);
      expect(layout.h).toBe(h);
      expect(layout.nearHalf).toBeGreaterThan(layout.farHalf);
      expect(layout.farHalf).toBeGreaterThan(20);
      expect(layout.deckY).toBeGreaterThan(layout.laneTop);
      expect(layout.deckY).toBeLessThan(layout.laneBottom);
      expect(layout.laneBottom).toBeLessThanOrEqual(h);
      expect(layout.controlY + 22).toBeLessThanOrEqual(h);
      expect(layout.controlW).toBeGreaterThan(100);
      expect(layout.panel.x).toBeGreaterThanOrEqual(0);
      expect(layout.panel.y).toBeGreaterThanOrEqual(0);
      expect(layout.panel.x + layout.panel.w).toBeLessThanOrEqual(w);
      expect(layout.panel.y + layout.panel.h).toBeLessThanOrEqual(h);
      expect(isPointInRect(layout.panel, layout.againRect.x, layout.againRect.y)).toBe(true);
      expect(layout.againRect.x + layout.againRect.w).toBeLessThanOrEqual(
        layout.panel.x + layout.panel.w,
      );
      expect(layout.againRect.y + layout.againRect.h).toBeLessThanOrEqual(
        layout.panel.y + layout.panel.h,
      );
    }
  });

  it('uses a compact overlay on short screens', () => {
    expect(computeLayout(302, 502, 2).compact).toBe(true);
    expect(computeLayout(818, 308, 2).compact).toBe(true);
    expect(computeLayout(926, 710, 2).compact).toBe(false);
    expect(computeLayout(372, 778, 2).compact).toBe(false);
  });
});

describe('pointerToAim', () => {
  const layout = computeLayout(320, 480, 1);
  const rect = { left: 0, width: 320, top: 0, height: 480 } as DOMRect;

  it('maps the lane centre and edges onto the aim range', () => {
    expect(pointerToAim(layout, rect, 160)).toBeCloseTo(0, 6);
    expect(pointerToAim(layout, rect, 160 + layout.nearHalf)).toBe(1);
    expect(pointerToAim(layout, rect, 160 - layout.nearHalf)).toBe(-1);
    expect(pointerToAim(layout, rect, -100)).toBe(-1);
    expect(pointerToAim(layout, rect, 9999)).toBe(1);
  });

  it('accounts for the canvas left offset', () => {
    const shifted = { left: 40, width: 320, top: 0, height: 480 } as DOMRect;
    expect(pointerToAim(layout, shifted, 200)).toBeCloseTo(0, 6);
  });
});

describe('isPointInRect', () => {
  it('includes the boundary and excludes outside points', () => {
    const rect = { x: 10, y: 20, w: 100, h: 50 };
    expect(isPointInRect(rect, 10, 20)).toBe(true);
    expect(isPointInRect(rect, 110, 70)).toBe(true);
    expect(isPointInRect(rect, 9, 40)).toBe(false);
    expect(isPointInRect(rect, 60, 71)).toBe(false);
  });
});
