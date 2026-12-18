import { describe, expect, it } from 'vitest';
import { BLOCK_HEIGHT, DIFFICULTY_IDS, FALL_DISTANCE, FIELD_WIDTH } from './engine';
import {
  blockScreenRect,
  cameraTargetFor,
  computeLayout,
  isPointInRect,
  layerPalette,
  mixColor,
  skyPaletteAt,
  skyProgressFor,
  worldToScreenX,
  worldToScreenY,
  type Rect,
  type StackingLayout,
} from './renderer';

const TARGET_SIZES: readonly (readonly [number, number])[] = [
  [390, 844],
  [320, 568],
  [844, 390],
  [667, 375],
  [960, 600],
  [1280, 800],
];

const HOST_SIZES: readonly (readonly [number, number])[] = [
  [374, 780],
  [304, 504],
  [828, 326],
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

function canvasRect(layout: StackingLayout): Rect {
  return { x: 0, y: 0, w: layout.w, h: layout.h };
}

describe('responsive layout', () => {
  it('scales the field proportionally, centered, with HUD and controls around the play area', () => {
    for (const [w, h] of [...TARGET_SIZES, ...HOST_SIZES]) {
      const layout = computeLayout(w, h, 2);
      expect(layout.w).toBe(w);
      expect(layout.h).toBe(h);
      expect(layout.dpr).toBe(2);
      expect(layout.pxPerUnit).toBeGreaterThanOrEqual(0.5);
      expect(layout.pxPerUnit).toBeLessThanOrEqual(1.3);

      // Field fits horizontally and is centred.
      expect(layout.fieldWidthPx).toBeCloseTo(FIELD_WIDTH * layout.pxPerUnit, 6);
      expect(layout.fieldLeft).toBeGreaterThanOrEqual(-0.001);
      expect(layout.fieldLeft).toBeCloseTo((w - layout.fieldWidthPx) / 2, 6);
      expect(layout.fieldRight).toBeCloseTo(layout.fieldLeft + layout.fieldWidthPx, 6);
      expect(layout.fieldRight).toBeLessThanOrEqual(w + 0.001);

      // Play area sits between the HUD and the bottom controls.
      expect(layout.hudH).toBeGreaterThanOrEqual(44);
      expect(layout.controlsH).toBeGreaterThanOrEqual(38);
      expect(layout.playArea.x).toBe(0);
      expect(layout.playArea.w).toBe(w);
      expect(layout.playArea.y).toBe(layout.hudH);
      expect(layout.playArea.y + layout.playArea.h).toBeLessThanOrEqual(layout.controls.y + 0.001);
      expect(layout.controls.y).toBeCloseTo(h - layout.controlsH, 6);
      expect(layout.controls.x + layout.controls.w).toBe(w);
      expect(layout.controls.y + layout.controls.h).toBeCloseTo(h, 6);
      expect(layout.playArea.h).toBeGreaterThan(150);

      // Ground & anchor stay inside the play area when the camera is at rest.
      expect(layout.groundBaseY).toBeGreaterThan(layout.playArea.y);
      expect(layout.groundBaseY).toBeLessThanOrEqual(layout.playArea.y + layout.playArea.h + 0.001);
      expect(layout.anchorY).toBeGreaterThan(layout.playArea.y);
      expect(layout.anchorY).toBeLessThan(layout.groundBaseY);
    }
  });

  it('keeps difficulty pills inside the bottom bar without overlapping', () => {
    for (const [w, h] of [...TARGET_SIZES, ...HOST_SIZES]) {
      const layout = computeLayout(w, h, 1);
      const bounds = canvasRect(layout);
      const pills = DIFFICULTY_IDS.map((id) => layout.difficultyRects[id]);
      for (const pill of pills) {
        expectRectInside(pill, bounds);
        expectRectInside(pill, layout.controls);
        expect(pill.w).toBeGreaterThanOrEqual(80);
        expect(pill.h).toBeGreaterThanOrEqual(26);
      }
      for (let i = 0; i < pills.length; i += 1) {
        for (let j = i + 1; j < pills.length; j += 1) {
          expect(rectsOverlap(pills[i], pills[j])).toBe(false);
        }
      }
      expect(pills[0].x).toBeLessThan(pills[1].x);
      expect(pills[1].x).toBeLessThan(pills[2].x);
      // Centred group.
      const groupLeft = pills[0].x;
      const groupRight = pills[2].x + pills[2].w;
      expect(groupLeft).toBeCloseTo(w - groupRight, 4);
    }
  });

  it('keeps the overlay card and primary button inside the play area and clear of the pills', () => {
    for (const [w, h] of [...TARGET_SIZES, ...HOST_SIZES]) {
      const layout = computeLayout(w, h, 1);
      const bounds = canvasRect(layout);
      expectRectInside(layout.card, bounds);
      expectRectInside(layout.card, layout.playArea);
      expect(layout.card.w).toBeGreaterThanOrEqual(260);
      expect(layout.card.h).toBeGreaterThanOrEqual(200);
      expect(layout.card.x + layout.card.w / 2).toBeCloseTo(w / 2, 4);
      expectRectInside(layout.primaryButton, layout.card);
      expect(layout.primaryButton.w).toBeGreaterThanOrEqual(150);
      expect(layout.primaryButton.h).toBeGreaterThanOrEqual(34);
      for (const id of DIFFICULTY_IDS) {
        expect(rectsOverlap(layout.card, layout.difficultyRects[id])).toBe(false);
      }
    }
  });

  it('adapts flags and tiny-card mode to portrait, small portrait and short landscape', () => {
    const portrait = computeLayout(390, 844, 2);
    expect(portrait.compact).toBe(true);
    expect(portrait.horizontal).toBe(false);
    expect(portrait.short).toBe(false);
    expect(portrait.cardTiny).toBe(false);

    const small = computeLayout(320, 568, 2);
    expect(small.compact).toBe(true);
    expect(small.horizontal).toBe(false);
    expect(small.cardTiny).toBe(false);
    expect(small.primaryButton.h).toBeGreaterThanOrEqual(38);

    const landscape = computeLayout(844, 390, 2);
    expect(landscape.horizontal).toBe(true);
    expect(landscape.short).toBe(true);
    expect(landscape.cardTiny).toBe(true);
    expect(landscape.playArea.h).toBeLessThan(320);
    expect(landscape.pxPerUnit).toBeGreaterThan(0.6);
    expect(landscape.primaryButton.h).toBeGreaterThanOrEqual(34);

    const desktop = computeLayout(1280, 800, 1);
    expect(desktop.compact).toBe(false);
    expect(desktop.short).toBe(false);
    expect(desktop.horizontal).toBe(true);
    expect(desktop.cardTiny).toBe(false);
    expect(desktop.pxPerUnit).toBe(1.3);
  });

  it('handles degenerate tiny sizes without negative rectangles', () => {
    const layout = computeLayout(1, 1, 1);
    expect(layout.w).toBe(1);
    expect(layout.h).toBe(1);
    expect(layout.pxPerUnit).toBeGreaterThanOrEqual(0.5);
    expect(layout.card.w).toBeGreaterThan(0);
    expect(layout.card.h).toBeGreaterThan(0);
    expect(layout.primaryButton.w).toBeGreaterThanOrEqual(0);
    expect(layout.primaryButton.h).toBeGreaterThan(0);
    for (const id of DIFFICULTY_IDS) {
      expect(layout.difficultyRects[id].w).toBeGreaterThan(0);
      expect(layout.difficultyRects[id].h).toBeGreaterThan(0);
    }
  });
});

describe('world-to-screen mapping and camera', () => {
  const sizes: readonly (readonly [number, number])[] = [
    [374, 780],
    [304, 504],
    [828, 326],
    [900, 700],
  ];

  it('maps the field edges to the centered field bounds', () => {
    for (const [w, h] of sizes) {
      const layout = computeLayout(w, h, 2);
      expect(worldToScreenX(layout, 0)).toBeCloseTo(layout.fieldLeft, 6);
      expect(worldToScreenX(layout, FIELD_WIDTH)).toBeCloseTo(layout.fieldRight, 6);
      expect(worldToScreenX(layout, FIELD_WIDTH / 2)).toBeCloseTo(w / 2, 4);
      expect(worldToScreenY(layout, 0, 0)).toBeCloseTo(layout.groundBaseY, 6);
      expect(worldToScreenY(layout, 40, 0)).toBeCloseTo(layout.groundBaseY + 40, 6);
      expect(worldToScreenY(layout, 0, 100)).toBeCloseTo(
        layout.groundBaseY - 100 * layout.pxPerUnit,
        6,
      );
    }
  });

  it('stacks block rectangles so each layer rests exactly on the one below', () => {
    const layout = computeLayout(374, 780, 2);
    const foundation = blockScreenRect(layout, 0, 90, 120, 0);
    const layer1 = blockScreenRect(layout, 0, 90, 120, 1);
    const layer2 = blockScreenRect(layout, 0, 110, 80, 2);
    expect(foundation.h).toBeCloseTo(BLOCK_HEIGHT * layout.pxPerUnit, 6);
    expect(layer1.h).toBeCloseTo(foundation.h, 6);
    expect(foundation.y + foundation.h).toBeCloseTo(layout.groundBaseY, 6);
    expect(layer1.y + layer1.h).toBeCloseTo(foundation.y, 6);
    expect(layer2.y + layer2.h).toBeCloseTo(layer1.y, 6);
    expect(layer2.x).toBeCloseTo(layout.fieldLeft + 110 * layout.pxPerUnit, 6);
    expect(layer2.w).toBeCloseTo(80 * layout.pxPerUnit, 6);
  });

  it('keeps the camera at rest while the tower is short, then anchors the active block', () => {
    for (const [w, h] of sizes) {
      const layout = computeLayout(w, h, 2);
      expect(cameraTargetFor(layout, 0)).toBe(0);
      expect(cameraTargetFor(layout, -3)).toBe(0);
      expect(cameraTargetFor(layout, Number.NaN)).toBe(0);

      let previous = cameraTargetFor(layout, 0);
      for (let height = 1; height <= 60; height += 1) {
        const target = cameraTargetFor(layout, height);
        expect(target).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = target;
      }

      // Once the tower is tall enough, the active moving block's bottom is pinned to anchorY.
      const height = 30;
      const latched = cameraTargetFor(layout, height);
      expect(latched).toBeGreaterThan(0);
      const activeBottomWorld = (height + 1) * BLOCK_HEIGHT + FALL_DISTANCE;
      const anchoredBottom = worldToScreenY(layout, latched, activeBottomWorld);
      expect(anchoredBottom).toBeCloseTo(layout.anchorY, 4);
      expect(layout.anchorY).toBeGreaterThanOrEqual(layout.playArea.y);
      expect(layout.anchorY).toBeLessThan(layout.playArea.y + layout.playArea.h);

      // At rest, the first moving block is still inside the play area.
      const firstBottom = worldToScreenY(
        layout,
        cameraTargetFor(layout, 0),
        BLOCK_HEIGHT + FALL_DISTANCE,
      );
      expect(firstBottom).toBeLessThanOrEqual(layout.groundBaseY);
      expect(firstBottom).toBeGreaterThan(layout.playArea.y);
    }
  });
});

describe('hit testing', () => {
  it('treats rectangle edges as inclusive', () => {
    const rect: Rect = { x: 10, y: 20, w: 100, h: 40 };
    expect(isPointInRect(rect, 10, 20)).toBe(true);
    expect(isPointInRect(rect, 110, 60)).toBe(true);
    expect(isPointInRect(rect, 60, 40)).toBe(true);
    expect(isPointInRect(rect, 9.99, 40)).toBe(false);
    expect(isPointInRect(rect, 60, 19.99)).toBe(false);
    expect(isPointInRect(rect, 110.01, 40)).toBe(false);
    expect(isPointInRect(rect, 60, 60.01)).toBe(false);
  });

  it('maps a pointer to the pill it lands on', () => {
    const layout = computeLayout(374, 780, 2);
    for (const id of DIFFICULTY_IDS) {
      const rect = layout.difficultyRects[id];
      const inside = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
      const hits = DIFFICULTY_IDS.filter((other) =>
        isPointInRect(layout.difficultyRects[other], inside.x, inside.y),
      );
      expect(hits).toEqual([id]);
    }
  });
});

describe('sky palette, block palettes and color mixing', () => {
  it('progresses the sky from dusk at height 0 to full aurora at 40 layers', () => {
    expect(skyProgressFor(0)).toBe(0);
    expect(skyProgressFor(-10)).toBe(0);
    expect(skyProgressFor(20)).toBeCloseTo(0.5, 6);
    expect(skyProgressFor(40)).toBe(1);
    expect(skyProgressFor(200)).toBe(1);
    expect(skyProgressFor(Number.NaN)).toBe(0);
  });

  it('interpolates sky palettes monotonically between keyframes', () => {
    const dusk = skyPaletteAt(0);
    expect(dusk.top).toEqual({ r: 28, g: 23, b: 71 });
    expect(dusk.star).toBe(0);
    expect(dusk.aurora).toBe(0);
    const full = skyPaletteAt(1);
    expect(full.top).toEqual({ r: 3, g: 7, b: 22 });
    expect(full.star).toBe(1);
    expect(full.aurora).toBe(0.95);

    let lastStar = -1;
    let lastAurora = -1;
    for (const t of [0, 0.1, 0.35, 0.5, 0.7, 0.85, 1]) {
      const palette = skyPaletteAt(t);
      expect(palette.star).toBeGreaterThanOrEqual(lastStar);
      expect(palette.aurora).toBeGreaterThanOrEqual(lastAurora);
      lastStar = palette.star;
      lastAurora = palette.aurora;
      for (const channel of ['top', 'mid', 'low', 'glow', 'hillFar', 'hillNear', 'ground', 'sun']) {
        const color = palette[channel as 'top'];
        for (const value of [color.r, color.g, color.b]) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(255);
        }
      }
    }

    // Clamps out-of-range and invalid progress values.
    expect(skyPaletteAt(-2)).toEqual(dusk);
    expect(skyPaletteAt(9)).toEqual(full);
    expect(skyPaletteAt(Number.NaN)).toEqual(dusk);

    // Midway between the twilight and night keys interpolates channels.
    const mid = skyPaletteAt(0.525);
    expect(mid.star).toBeGreaterThan(skyPaletteAt(0.35).star);
    expect(mid.star).toBeLessThan(skyPaletteAt(0.7).star);
  });

  it('mixes hex colors and clamps the blend factor', () => {
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
    expect(mixColor('#000', '#fff', 0.5)).toBe('rgb(128, 128, 128)');
    expect(mixColor('#ff0000', '#0000ff', 0)).toBe('rgb(255, 0, 0)');
    expect(mixColor('#ff0000', '#0000ff', 1)).toBe('rgb(0, 0, 255)');
    expect(mixColor('#ff0000', '#0000ff', 0.25)).toBe('rgb(191, 0, 64)');
    expect(mixColor('#ff0000', '#0000ff', -3)).toBe('rgb(255, 0, 0)');
    expect(mixColor('#ff0000', '#0000ff', 12)).toBe('rgb(0, 0, 255)');
    expect(mixColor('#ff0000', '#0000ff', Number.NaN)).toBe('rgb(255, 0, 0)');
  });

  it('cycles eight block palettes above the foundation', () => {
    const foundation = layerPalette(0);
    expect(layerPalette(-3)).toEqual(foundation);
    expect(layerPalette(Number.NaN)).toEqual(foundation);
    expect(layerPalette(1)).not.toEqual(foundation);
    expect(layerPalette(1)).toEqual(layerPalette(9));
    expect(layerPalette(8)).toEqual(layerPalette(16));
    expect(layerPalette(2)).toEqual(layerPalette(10));
    expect(layerPalette(3)).toEqual(layerPalette(11));
    expect(layerPalette(1)).not.toEqual(layerPalette(2));
    const mains = new Set(Array.from({ length: 8 }, (_, index) => layerPalette(index + 1).main));
    expect(mains.size).toBe(8);
    for (let layer = 1; layer <= 8; layer += 1) {
      const palette = layerPalette(layer);
      for (const value of [palette.light, palette.main, palette.dark, palette.glow]) {
        expect(value).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });
});
