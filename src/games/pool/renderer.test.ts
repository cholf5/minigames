import { describe, expect, it } from 'vitest';
import { TABLE_HEIGHT, TABLE_WIDTH } from './engine';
import { computeLayout, logicalToScreen, screenToLogical } from './renderer';

describe('responsive layout', () => {
  it('uses a horizontal table on wide stages', () => {
    const layout = computeLayout(1100, 620, 2);
    expect(layout.vertical).toBe(false);
    expect(layout.feltW).toBeGreaterThan(layout.feltH);
    expect(layout.outerX).toBeGreaterThanOrEqual(0);
    expect(layout.outerY).toBeGreaterThanOrEqual(layout.hudH);
    expect(layout.outerX + layout.outerW).toBeLessThanOrEqual(1100);
    expect(layout.outerY + layout.outerH).toBeLessThanOrEqual(620);
  });

  it('rotates the table on portrait phones', () => {
    const layout = computeLayout(390, 700, 2);
    expect(layout.vertical).toBe(true);
    expect(layout.feltH).toBeGreaterThan(layout.feltW);
    expect(layout.outerW).toBeLessThanOrEqual(390);
    expect(layout.outerH).toBeLessThanOrEqual(700);
  });

  it('fits the smallest supported width', () => {
    const layout = computeLayout(320, 560, 3);
    expect(layout.outerX).toBeGreaterThanOrEqual(0);
    expect(layout.outerW).toBeLessThanOrEqual(320);
    expect(layout.scale).toBeGreaterThan(0.2);
  });

  it('handles landscape phones with a very short stage', () => {
    const layout = computeLayout(844, 300, 2);
    expect(layout.vertical).toBe(false);
    expect(layout.outerH).toBeLessThanOrEqual(300);
    expect(layout.outerW).toBeLessThanOrEqual(844);
  });

  it('never produces a non-positive size', () => {
    const layout = computeLayout(0, 0, 1);
    expect(layout.scale).toBeGreaterThan(0);
    expect(layout.outerW).toBeGreaterThan(0);
    expect(layout.outerH).toBeGreaterThan(0);
  });
});

describe('coordinate mapping', () => {
  it('round-trips logical points in landscape', () => {
    const layout = computeLayout(1000, 560, 1);
    const point = logicalToScreen(layout, 123, 456);
    const back = screenToLogical(layout, point.x, point.y);
    expect(back.x).toBeCloseTo(123, 6);
    expect(back.y).toBeCloseTo(456, 6);
  });

  it('round-trips logical points in portrait', () => {
    const layout = computeLayout(390, 720, 1);
    expect(layout.vertical).toBe(true);
    for (const [x, y] of [
      [0, 0],
      [TABLE_WIDTH, TABLE_HEIGHT],
      [250, 250],
      [999, 12],
    ]) {
      const point = logicalToScreen(layout, x!, y!);
      const back = screenToLogical(layout, point.x, point.y);
      expect(back.x).toBeCloseTo(x!, 6);
      expect(back.y).toBeCloseTo(y!, 6);
    }
  });

  it('puts the cue break spot near the bottom on portrait screens', () => {
    const layout = computeLayout(390, 720, 1);
    const cue = logicalToScreen(layout, 250, 250);
    const rack = logicalToScreen(layout, 690, 250);
    expect(cue.y).toBeGreaterThan(rack.y);
    expect(cue.x).toBeCloseTo(rack.x, 6);
  });
});
