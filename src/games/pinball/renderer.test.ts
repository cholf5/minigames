import { describe, expect, it } from 'vitest';
import { TABLE_ASPECT, TABLE_HEIGHT, TABLE_WIDTH } from './engine';
import { computeLayout, formatScore, tableToScreen } from './renderer';

interface ViewportCase {
  label: string;
  width: number;
  height: number;
  dpr: number;
  toolbar: number;
  bottom: number;
  sideHud: boolean;
}

const VIEWPORTS: readonly ViewportCase[] = [
  {
    label: 'desktop 1280×900',
    width: 1280,
    height: 900,
    dpr: 1,
    toolbar: 40,
    bottom: 0,
    sideHud: false,
  },
  {
    label: 'phone 390×844',
    width: 390,
    height: 844,
    dpr: 2,
    toolbar: 44,
    bottom: 84,
    sideHud: false,
  },
  {
    label: 'small phone 320×568',
    width: 320,
    height: 568,
    dpr: 2,
    toolbar: 44,
    bottom: 84,
    sideHud: false,
  },
  {
    label: 'landscape 844×390',
    width: 844,
    height: 390,
    dpr: 2,
    toolbar: 44,
    bottom: 0,
    sideHud: true,
  },
  {
    label: 'landscape 640×320',
    width: 640,
    height: 320,
    dpr: 2,
    toolbar: 44,
    bottom: 0,
    sideHud: true,
  },
  {
    label: 'tablet 1024×500',
    width: 1024,
    height: 500,
    dpr: 1.5,
    toolbar: 44,
    bottom: 0,
    sideHud: true,
  },
];

describe('responsive layout', () => {
  for (const view of VIEWPORTS) {
    it(`fits the whole table inside ${view.label}`, () => {
      const layout = computeLayout(view.width, view.height, view.dpr, view.toolbar, view.bottom);
      expect(layout.sideHud).toBe(view.sideHud);
      expect(layout.tableW).toBeGreaterThan(60);
      expect(layout.tableH).toBeGreaterThan(60);
      expect(layout.tableH / layout.tableW).toBeCloseTo(1 / TABLE_ASPECT, 5);
      expect(layout.scale).toBeCloseTo(layout.tableW / TABLE_WIDTH, 6);
      expect(layout.tableX).toBeGreaterThanOrEqual(-0.001);
      expect(layout.tableY).toBeGreaterThanOrEqual(view.toolbar - 0.001);
      expect(layout.tableX + layout.tableW).toBeLessThanOrEqual(view.width + 0.001);
      expect(layout.tableY + layout.tableH).toBeLessThanOrEqual(view.height - view.bottom + 0.001);
      expect(layout.hudX).toBeGreaterThanOrEqual(0);
      expect(layout.hudY).toBeGreaterThanOrEqual(view.toolbar - 0.001);
      expect(layout.hudX + layout.hudW).toBeLessThanOrEqual(view.width + 0.001);
      expect(layout.hudY + layout.hudH).toBeLessThanOrEqual(view.height - view.bottom + 0.001);
    });
  }

  it('keeps the table aspect ratio on every viewport', () => {
    for (const view of VIEWPORTS) {
      const layout = computeLayout(view.width, view.height, view.dpr, view.toolbar, view.bottom);
      const ratio = layout.tableW / layout.tableH;
      expect(ratio).toBeCloseTo(TABLE_ASPECT, 6);
      expect(layout.tableH).toBeCloseTo(layout.tableW / TABLE_ASPECT, 6);
    }
  });

  it('places the HUD above the table in portrait', () => {
    const layout = computeLayout(390, 844, 2, 44, 84);
    expect(layout.sideHud).toBe(false);
    expect(layout.hudY + layout.hudH).toBeLessThanOrEqual(layout.tableY);
  });

  it('places the HUD beside the table in landscape', () => {
    const layout = computeLayout(844, 390, 2, 44, 0);
    expect(layout.sideHud).toBe(true);
    expect(layout.hudX + layout.hudW).toBeLessThanOrEqual(layout.tableX);
  });

  it('handles a degenerate canvas without producing invalid geometry', () => {
    const layout = computeLayout(1, 1, 1, 40, 0);
    for (const value of [
      layout.tableX,
      layout.tableY,
      layout.tableW,
      layout.tableH,
      layout.scale,
      layout.hudX,
      layout.hudY,
      layout.hudW,
      layout.hudH,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(layout.tableW).toBeGreaterThan(0);
    expect(layout.scale).toBeGreaterThan(0);
  });
});

describe('coordinate mapping', () => {
  it('maps logical corners onto the table rectangle', () => {
    const layout = computeLayout(390, 844, 2, 44, 84);
    const topLeft = tableToScreen(layout, 0, 0);
    const bottomRight = tableToScreen(layout, TABLE_WIDTH, TABLE_HEIGHT);
    expect(topLeft.x).toBeCloseTo(layout.tableX, 5);
    expect(topLeft.y).toBeCloseTo(layout.tableY, 5);
    expect(bottomRight.x).toBeCloseTo(layout.tableX + layout.tableW, 5);
    expect(bottomRight.y).toBeCloseTo(layout.tableY + layout.tableH, 5);
  });
});

describe('score formatting', () => {
  it('groups thousands and sanitizes invalid input', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(999)).toBe('999');
    expect(formatScore(1234)).toBe('1,234');
    expect(formatScore(12_345_678)).toBe('12,345,678');
    expect(formatScore(-10)).toBe('0');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(12.9)).toBe('12');
  });
});
