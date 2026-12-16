import { describe, expect, it } from 'vitest';
import { VIEW_HEIGHT, VIEW_WIDTH } from './engine';
import {
  BUBBLE_PAINTS,
  bubbleColorCss,
  computeSceneLayout,
  formatScore,
  screenToLogical,
} from './renderer';

describe('scene layout', () => {
  it('fits the fixed logical scene without stretching and centres it', () => {
    const cases: Array<[number, number, number]> = [
      [1280, 720, 2],
      [390, 600, 3],
      [320, 380, 2],
      [844, 390, 2],
      [160, 200, 1],
    ];
    for (const [w, h, dpr] of cases) {
      const layout = computeSceneLayout(w, h, dpr);
      expect(layout.scale).toBeGreaterThan(0);
      expect(VIEW_WIDTH * layout.scale).toBeLessThanOrEqual(w + 1e-6);
      expect(VIEW_HEIGHT * layout.scale).toBeLessThanOrEqual(h + 1e-6);
      expect(layout.ox * 2 + VIEW_WIDTH * layout.scale).toBeCloseTo(w, 6);
      expect(layout.oy * 2 + VIEW_HEIGHT * layout.scale).toBeCloseTo(h, 6);
      expect(layout.dpr).toBe(dpr);
    }
  });

  it('limits by width on a tall phone and by height on a wide desktop', () => {
    const portrait = computeSceneLayout(390, 700, 2);
    const portraitPad = Math.max(2, 390 * 0.012);
    expect(VIEW_WIDTH * portrait.scale).toBeCloseTo(390 - portraitPad * 2, 5);

    const wide = computeSceneLayout(1400, 700, 2);
    const widePad = Math.max(2, 700 * 0.012);
    expect(VIEW_HEIGHT * wide.scale).toBeCloseTo(700 - widePad * 2, 5);
    expect(wide.ox).toBeGreaterThan(0);
  });

  it('maps pointer positions into logical coordinates', () => {
    const layout = computeSceneLayout(800, 600, 2);
    const rect = { left: 30, top: 20 };
    const centerX = 30 + layout.ox + (VIEW_WIDTH / 2) * layout.scale;
    const centerY = 20 + layout.oy + (VIEW_HEIGHT / 2) * layout.scale;
    const point = screenToLogical(layout, rect, centerX, centerY);
    expect(point.x).toBeCloseTo(VIEW_WIDTH / 2, 5);
    expect(point.y).toBeCloseTo(VIEW_HEIGHT / 2, 5);

    const corner = screenToLogical(layout, rect, 30, 20);
    expect(corner.x).toBeCloseTo((0 - layout.ox) / layout.scale, 5);
    expect(corner.y).toBeCloseTo((0 - layout.oy) / layout.scale, 5);
  });
});

describe('renderer helpers', () => {
  it('groups score digits for the HUD', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(7)).toBe('7');
    expect(formatScore(1234)).toBe('1,234');
    expect(formatScore(1234567)).toBe('1,234,567');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(-20)).toBe('0');
  });

  it('exposes six distinct bubble paints', () => {
    expect(BUBBLE_PAINTS).toHaveLength(6);
    const bases = new Set(BUBBLE_PAINTS.map((paint) => paint.base));
    expect(bases.size).toBe(6);
    for (const paint of BUBBLE_PAINTS) {
      expect(paint.base).toMatch(/^#[0-9a-f]{6}$/i);
      expect(paint.light).toMatch(/^#[0-9a-f]{6}$/i);
      expect(paint.dark).toMatch(/^#[0-9a-f]{6}$/i);
      expect(paint.glow).toContain('rgba');
    }
    expect(bubbleColorCss(0)).toBe(BUBBLE_PAINTS[0].base);
    expect(bubbleColorCss(99)).toBe(BUBBLE_PAINTS[0].base);
  });
});
