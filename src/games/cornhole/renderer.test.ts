import { describe, expect, it } from 'vitest';
import {
  BOARD_FAR_Y,
  BOARD_NEAR_Y,
  DIFFICULTY_IDS,
  HOLE_X,
  HOLE_Y,
  THROW_ORIGIN_X,
  THROW_ORIGIN_Y,
  WORLD_FAR_Y,
} from './engine';
import {
  GROUND_BOTTOM,
  GROUND_TOP,
  MIN_DRAG_POWER,
  STAGE_H,
  STAGE_W,
  computeLayout,
  dragToThrow,
  formatAimLabel,
  formatWindBadge,
  isPointInRect,
  projectWorld,
  type CornholeLayout,
  type Rect,
} from './renderer';

const TARGET_SIZES: readonly (readonly [number, number])[] = [
  [390, 844],
  [320, 568],
  [844, 390],
  [667, 375],
  [960, 600],
  [1280, 800],
];

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function expectRectInside(inner: Rect, outer: Rect): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.001);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 0.001);
  expect(inner.x + inner.w).toBeLessThanOrEqual(outer.x + outer.w + 0.001);
  expect(inner.y + inner.h).toBeLessThanOrEqual(outer.y + outer.h + 0.001);
}

function canvasRect(layout: CornholeLayout): Rect {
  return { x: 0, y: 0, w: layout.w, h: layout.h };
}

describe('responsive layout', () => {
  it('scales the logical stage proportionally, centered, inside the canvas', () => {
    for (const [w, h] of TARGET_SIZES) {
      const layout = computeLayout(w, h, 2);
      expect(layout.w).toBe(w);
      expect(layout.h).toBe(h);
      expect(layout.stage.w / layout.stage.h).toBeCloseTo(STAGE_W / STAGE_H, 5);
      expect(layout.stage.x + layout.stage.w / 2).toBeCloseTo(w / 2, 4);
      expect(layout.stage.x).toBeGreaterThanOrEqual(-0.001);
      expect(layout.stage.y).toBeGreaterThanOrEqual(layout.hudH - 0.001);
      expect(layout.stage.x + layout.stage.w).toBeLessThanOrEqual(w + 0.001);
      expect(layout.stage.y + layout.stage.h).toBeLessThanOrEqual(h + 0.001);
      // The stage consumes the limiting dimension of its area (no wasted slack).
      const availW = Math.max(40, layout.stageArea.w - layout.pad * 2);
      const availH = Math.max(40, layout.stageArea.h - layout.pad * 2);
      const usesWidth = Math.abs(layout.stage.w - availW) < 0.01;
      const usesHeight = Math.abs(layout.stage.h - availH) < 0.01;
      expect(usesWidth || usesHeight).toBe(true);
      expect(layout.horizonY).toBeGreaterThan(layout.stage.y);
      expect(layout.horizonY).toBeLessThan(layout.stage.y + layout.stage.h);
    }
  });

  it('keeps every interactive control inside the canvas and non-overlapping', () => {
    for (const [w, h] of TARGET_SIZES) {
      const layout = computeLayout(w, h, 1);
      const bounds = canvasRect(layout);
      const pills = DIFFICULTY_IDS.map((id) => layout.difficultyRects[id]);
      for (const pill of pills) expectRectInside(pill, bounds);
      for (let i = 0; i < pills.length; i += 1) {
        for (let j = i + 1; j < pills.length; j += 1) {
          expect(rectsOverlap(pills[i]!, pills[j]!)).toBe(false);
        }
      }
      expectRectInside(layout.powerBar, bounds);
      expectRectInside(layout.card, bounds);
      expectRectInside(layout.startRect, layout.card);
      expect(layout.startRect.w).toBeGreaterThan(80);
      expect(layout.startRect.h).toBeGreaterThanOrEqual(34);
      expect(layout.stage.y + layout.stage.h).toBeLessThanOrEqual(
        layout.controlsH > 0 ? layout.controls.y + 0.001 : h + 0.001,
      );
    }
  });

  it('uses a stacked control bar in portrait and floating corner controls on short landscape screens', () => {
    const portrait = computeLayout(390, 844, 2);
    expect(portrait.compact).toBe(true);
    expect(portrait.floating).toBe(false);
    expect(portrait.horizontal).toBe(false);
    expect(portrait.floatingPanel).toBeNull();
    expect(portrait.controlsH).toBeGreaterThan(60);

    const smallPortrait = computeLayout(320, 568, 2);
    expect(smallPortrait.compact).toBe(true);
    expect(smallPortrait.floating).toBe(false);
    expect(smallPortrait.stage.w).toBeGreaterThan(280);
    expect(smallPortrait.stage.x).toBeGreaterThanOrEqual(0);
    expect(smallPortrait.startRect.y + smallPortrait.startRect.h).toBeLessThanOrEqual(568);

    const landscape = computeLayout(844, 390, 2);
    expect(landscape.floating).toBe(true);
    expect(landscape.horizontal).toBe(true);
    expect(landscape.controlsH).toBe(0);
    expect(landscape.floatingPanel).not.toBeNull();
    const panel = landscape.floatingPanel!;
    for (const pill of DIFFICULTY_IDS.map((id) => landscape.difficultyRects[id])) {
      expect(rectsOverlap(pill, panel)).toBe(false);
      expect(pill.y).toBeLessThan(390);
    }
    expect(rectsOverlap(landscape.card, panel)).toBe(false);
    // The floating controls sit at the bottom corners, outside the stage.
    expect(landscape.difficultyRects.easy.x + landscape.difficultyRects.easy.w).toBeLessThan(
      landscape.stage.x + 1,
    );
    expect(panel.x).toBeGreaterThan(landscape.stage.x + landscape.stage.w - 1);
    expect(landscape.stage.h).toBeGreaterThan(300);

    const desktop = computeLayout(1280, 800, 1);
    expect(desktop.compact).toBe(false);
    expect(desktop.floating).toBe(false);
    expect(desktop.stage.h).toBeGreaterThan(600);
  });

  it('gives a generous drag span that stays bounded across viewports', () => {
    for (const [w, h] of TARGET_SIZES) {
      const layout = computeLayout(w, h, 1);
      expect(layout.dragSpan).toBeGreaterThanOrEqual(100);
      expect(layout.dragSpan).toBeLessThanOrEqual(150);
    }
  });
});

describe('world projection', () => {
  const layout = computeLayout(390, 844, 1);
  const k = layout.stage.w / STAGE_W;

  it('maps the throw origin to the stage centre bottom and the hole to the centre line', () => {
    const origin = projectWorld(layout, THROW_ORIGIN_X, THROW_ORIGIN_Y, 0);
    expect(origin.x).toBeCloseTo(layout.stage.x + layout.stage.w / 2, 5);
    expect(origin.y).toBeCloseTo(layout.stage.y + (GROUND_BOTTOM / STAGE_H) * layout.stage.h, 5);

    const hole = projectWorld(layout, HOLE_X, HOLE_Y, 0);
    expect(hole.x).toBeCloseTo(origin.x, 5);
    expect(hole.y).toBeLessThan(origin.y);
    expect(hole.y).toBeGreaterThan(layout.horizonY);
    expect(hole.unit).toBeGreaterThan(0);
    expect(hole.unit).toBeLessThan(origin.unit);
  });

  it('orders depth from bottom to top and shrinks with distance', () => {
    const near = projectWorld(layout, 0, BOARD_NEAR_Y, 0);
    const far = projectWorld(layout, 0, BOARD_FAR_Y, 0);
    expect(near.y).toBeGreaterThan(far.y);
    expect(near.unit).toBeGreaterThan(far.unit);
    const farEdge = projectWorld(layout, 0, WORLD_FAR_Y, 0);
    expect(farEdge.y).toBeCloseTo(layout.stage.y + (GROUND_TOP / STAGE_H) * layout.stage.h, 5);
    // y is clamped outside [0, WORLD_FAR_Y].
    expect(projectWorld(layout, 0, -200, 0).y).toBeCloseTo(origin_y(layout), 5);
    expect(projectWorld(layout, 0, WORLD_FAR_Y * 2, 0).y).toBeCloseTo(farEdge.y, 5);
  });

  it('mirrors lateral world x and lifts with height', () => {
    const left = projectWorld(layout, -120, 600, 0);
    const right = projectWorld(layout, 120, 600, 0);
    const center = projectWorld(layout, 0, 600, 0);
    expect(right.x - center.x).toBeCloseTo(center.x - left.x, 5);
    expect(right.x).toBeGreaterThan(center.x);

    const lifted = projectWorld(layout, 0, 600, 150);
    expect(lifted.y).toBeLessThan(center.y);
    expect(lifted.x).toBeCloseTo(center.x, 5);
    expect(projectWorld(layout, 0, 600, -40).y).toBeGreaterThan(center.y);
    // The stage scale is applied uniformly.
    expect(center.unit).toBeGreaterThan(0);
    expect(Math.abs(center.unit - center.perspective * 1.25 * k)).toBeLessThan(1e-9);
  });

  it('keeps the board inside the stage horizontally on phones', () => {
    for (const [w, h] of TARGET_SIZES) {
      const l = computeLayout(w, h, 2);
      for (const worldX of [-180, 180]) {
        for (const worldY of [BOARD_NEAR_Y, BOARD_FAR_Y]) {
          const p = projectWorld(l, worldX, worldY, 0);
          expect(p.x).toBeGreaterThanOrEqual(l.stage.x);
          expect(p.x).toBeLessThanOrEqual(l.stage.x + l.stage.w);
        }
      }
      const origin = projectWorld(l, 0, 0, 0);
      expect(origin.y).toBeLessThan(l.stage.y + l.stage.h);
    }
  });
});

function origin_y(layout: CornholeLayout): number {
  return layout.stage.y + (GROUND_BOTTOM / STAGE_H) * layout.stage.h;
}

describe('drag gesture decoding', () => {
  it('maps an upward drag to power and a lateral drag to aim', () => {
    const straight = dragToThrow(0, -100, 150);
    expect(straight.active).toBe(true);
    expect(straight.aim).toBe(0);
    expect(straight.power).toBeCloseTo(100 / 150, 6);

    const rightUp = dragToThrow(75, -110, 150);
    expect(rightUp.active).toBe(true);
    expect(rightUp.aim).toBeCloseTo(0.5, 6);
    expect(rightUp.power).toBeCloseTo(110 / 150, 6);

    const leftUp = dragToThrow(-60, -60, 120);
    expect(leftUp.active).toBe(true);
    expect(leftUp.aim).toBe(-0.5);
    expect(leftUp.power).toBe(0.5);
  });

  it('clamps overshoot to [-1, 1] aim and [0, 1] power', () => {
    expect(dragToThrow(500, -900, 150)).toEqual({ active: true, aim: 1, power: 1 });
    expect(dragToThrow(-500, -900, 150)).toEqual({ active: true, aim: -1, power: 1 });
  });

  it('rejects taps, horizontal or downward-only drags and feeds non-finite values safely', () => {
    expect(dragToThrow(0, 0, 150).active).toBe(false);
    expect(dragToThrow(4, -3, 150).active).toBe(false);
    expect(dragToThrow(80, 0, 150).active).toBe(false);
    expect(dragToThrow(0, 90, 150).active).toBe(false);
    expect(dragToThrow(0, -7, 150).active).toBe(false); // power below MIN_DRAG_POWER
    expect(MIN_DRAG_POWER).toBeGreaterThan(0);
    expect(dragToThrow(10, -7.5, 150).active).toBe(true); // reaches both thresholds

    const dirty = dragToThrow(Number.NaN, -60, 150);
    expect(dirty.aim).toBe(0);
    expect(dirty.power).toBe(0.4);
    expect(dirty.active).toBe(true);
    const badSpan = dragToThrow(0, -60, Number.NaN);
    expect(Number.isFinite(badSpan.power)).toBe(true);
    expect(badSpan.power).toBe(1);
    expect(Number.isFinite(dragToThrow(0, Number.POSITIVE_INFINITY, 150).power)).toBe(true);
  });
});

describe('label & hit-test helpers', () => {
  it('formats aim labels', () => {
    expect(formatAimLabel(0)).toBe('居中');
    expect(formatAimLabel(0.03)).toBe('居中');
    expect(formatAimLabel(0.5)).toBe('偏右 50%');
    expect(formatAimLabel(-0.256)).toBe('偏左 26%');
    expect(formatAimLabel(4)).toBe('偏右 100%');
    expect(formatAimLabel(Number.NaN)).toBe('居中');
  });

  it('formats wind badges with direction and level', () => {
    expect(formatWindBadge(0)).toBe('无风');
    expect(formatWindBadge(0.02)).toBe('无风');
    expect(formatWindBadge(Number.NaN)).toBe('无风');
    expect(formatWindBadge(0.1)).toBe('风 → 1级');
    expect(formatWindBadge(0.38)).toBe('风 → 2级');
    expect(formatWindBadge(-0.38)).toBe('风 ← 2级');
    expect(formatWindBadge(0.85)).toBe('风 → 5级');
    expect(formatWindBadge(-0.04)).toBe('风 ← 1级');
  });

  it('hit-tests rectangles inclusively on their edges', () => {
    const rect: Rect = { x: 10, y: 20, w: 50, h: 30 };
    expect(isPointInRect(rect, 10, 20)).toBe(true);
    expect(isPointInRect(rect, 60, 50)).toBe(true);
    expect(isPointInRect(rect, 35, 35)).toBe(true);
    expect(isPointInRect(rect, 9.9, 35)).toBe(false);
    expect(isPointInRect(rect, 35, 50.1)).toBe(false);
  });
});
