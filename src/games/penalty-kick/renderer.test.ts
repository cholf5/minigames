import { describe, expect, it } from 'vitest';
import { cellAt, cellCenter, cellRect, computeLayout, pointInRect, type Rect } from './renderer';

const SIZES: readonly { name: string; w: number; h: number }[] = [
  { name: 'desktop 904×712', w: 904, h: 712 },
  { name: 'desktop 1280×640', w: 1280, h: 640 },
  { name: 'portrait 372×778', w: 372, h: 778 },
  { name: 'portrait 302×502', w: 302, h: 502 },
  { name: 'landscape 818×308', w: 818, h: 308 },
  { name: 'small 614×254', w: 614, h: 254 },
  { name: 'tiny 240×320', w: 240, h: 320 },
];

function inside(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x - 0.001 &&
    inner.y >= outer.y - 0.001 &&
    inner.x + inner.w <= outer.x + outer.w + 0.001 &&
    inner.y + inner.h <= outer.y + outer.h + 0.001
  );
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

describe('penalty kick layout', () => {
  for (const size of SIZES) {
    describe(size.name, () => {
      const layout = computeLayout(size.w, size.h, 1);

      it('keeps the goal and HUD inside the canvas', () => {
        expect(layout.goal.x).toBeGreaterThanOrEqual(0);
        expect(layout.goal.x + layout.goal.w).toBeLessThanOrEqual(size.w);
        expect(layout.goal.y).toBeGreaterThan(layout.hud.y + layout.hud.h);
        expect(layout.goal.y + layout.goal.h).toBeLessThan(layout.controlBar.y);
        expect(layout.goal.w / layout.goal.h).toBeCloseTo(1.6, 5);
        expect(layout.goal.x + layout.goal.w / 2).toBeCloseTo(size.w / 2, 5);
        expect(layout.hud.y + layout.hud.h).toBeLessThan(size.h);
        expect(layout.controlBar.y + layout.controlBar.h).toBeCloseTo(size.h, 5);
      });

      it('tiles the goal with nine cells that can be hit', () => {
        expect(layout.cells).toHaveLength(9);
        for (let row = 0; row < 3; row += 1) {
          for (let col = 0; col < 3; col += 1) {
            const rect = cellRect(layout, { row, col });
            expect(inside(layout.goal, rect)).toBe(true);
            expect(rect.w).toBeGreaterThanOrEqual(size.h >= 300 ? 44 : 36);
            const center = cellCenter(layout, { row, col });
            expect(cellAt(layout, center.x, center.y)).toEqual({ row, col });
          }
        }
        expect(cellAt(layout, layout.goal.x - 5, layout.goal.y - 5)).toBeNull();
        expect(cellAt(layout, layout.goal.x + layout.goal.w + 5, layout.goal.y + 10)).toBeNull();
        expect(cellAt(layout, layout.goal.x + 10, layout.goal.y + layout.goal.h + 5)).toBeNull();
      });

      it('places the power buttons inside the control bar without overlap', () => {
        expect(layout.powerRects).toHaveLength(3);
        const sorted = [...layout.powerRects].sort((a, b) => a.x - b.x);
        for (const rect of layout.powerRects) {
          expect(inside(layout.controlBar, rect)).toBe(true);
          expect(rect.h).toBeGreaterThanOrEqual(32);
          expect(rect.w).toBeGreaterThanOrEqual(60);
        }
        expect(overlaps(sorted[0] as Rect, sorted[1] as Rect)).toBe(false);
        expect(overlaps(sorted[1] as Rect, sorted[2] as Rect)).toBe(false);
      });

      it('keeps every overlay button inside the panel and clear of each other', () => {
        expect(inside({ x: 0, y: 0, w: size.w, h: size.h }, layout.panel)).toBe(true);
        expect(inside(layout.panel, layout.startRect)).toBe(true);
        expect(inside(layout.panel, layout.againRect)).toBe(true);
        expect(inside(layout.panel, layout.changeDifficultyRect)).toBe(true);
        expect(layout.startRect.h).toBeGreaterThanOrEqual(38);
        expect(layout.againRect.h).toBeGreaterThanOrEqual(38);
        expect(layout.changeDifficultyRect.h).toBeGreaterThanOrEqual(36);
        expect(overlaps(layout.againRect, layout.changeDifficultyRect)).toBe(false);

        const diffs = [...layout.difficultyRects].sort((a, b) => a.x - b.x);
        expect(diffs).toHaveLength(3);
        for (const rect of diffs) {
          expect(inside(layout.panel, rect)).toBe(true);
          expect(rect.h).toBeGreaterThanOrEqual(40);
          expect(overlaps(rect, layout.startRect)).toBe(false);
          expect(overlaps(rect, layout.againRect)).toBe(false);
          expect(overlaps(rect, layout.changeDifficultyRect)).toBe(false);
        }
        expect(overlaps(diffs[0] as Rect, diffs[1] as Rect)).toBe(false);
        expect(overlaps(diffs[1] as Rect, diffs[2] as Rect)).toBe(false);
      });
    });
  }

  it('uses the compact panel only on short stages', () => {
    expect(computeLayout(1280, 712, 1).compactPanel).toBe(false);
    expect(computeLayout(372, 778, 2).compactPanel).toBe(false);
    expect(computeLayout(302, 502, 2).compactPanel).toBe(false);
    expect(computeLayout(818, 308, 2).compactPanel).toBe(true);
    expect(computeLayout(614, 254, 2).compactPanel).toBe(true);

    const short = computeLayout(818, 308, 2);
    // Start button sits below the difficulty row and hint text area.
    const diffBottom = Math.max(...short.difficultyRects.map((rect) => rect.y + rect.h));
    expect(short.startRect.y).toBeGreaterThan(diffBottom);
    expect(short.startRect.y - (short.panel.y + 201)).toBeGreaterThan(14);
  });

  it('never throws on degenerate sizes', () => {
    for (const [w, h] of [
      [1, 1],
      [10, 10],
      [320, 100],
      [100, 320],
    ]) {
      const layout = computeLayout(w, h, 1);
      expect(layout.cells).toHaveLength(9);
      expect(Number.isFinite(layout.goal.x)).toBe(true);
      expect(Number.isFinite(layout.ballSpot.y)).toBe(true);
      expect(layout.w).toBe(w);
      expect(layout.h).toBe(h);
    }
  });

  it('handles rect hit testing at the edges', () => {
    const rect = { x: 10, y: 20, w: 30, h: 40 };
    expect(pointInRect(rect, 10, 20)).toBe(true);
    expect(pointInRect(rect, 40, 60)).toBe(true);
    expect(pointInRect(rect, 9.9, 30)).toBe(false);
    expect(pointInRect(rect, 30, 60.1)).toBe(false);
  });

  it('marks the portrait layout on tall stages', () => {
    expect(computeLayout(390, 844, 2).portrait).toBe(true);
    expect(computeLayout(844, 390, 2).portrait).toBe(false);
  });
});
