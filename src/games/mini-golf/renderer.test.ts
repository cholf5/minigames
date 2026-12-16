import { describe, expect, it } from 'vitest';
import { WORLD_HEIGHT, WORLD_WIDTH } from './engine';
import {
  computeLayout,
  isPointInRect,
  screenToWorld,
  worldToScreen,
  type MiniGolfLayout,
} from './renderer';

function layoutFor(w: number, h: number): MiniGolfLayout {
  return computeLayout(w, h, 1);
}

const SIZES = [
  { name: 'desktop-1280', w: 1280, h: 720, rotated: false },
  { name: 'desktop-stage', w: 926, h: 700, rotated: false },
  { name: 'portrait-390', w: 390, h: 600, rotated: true },
  { name: 'portrait-320', w: 320, h: 480, rotated: true },
  { name: 'landscape-844', w: 844, h: 390, rotated: false },
  { name: 'short-380', w: 380, h: 300, rotated: false },
];

describe('computeLayout', () => {
  it.each(SIZES)('keeps the whole course on screen: $name', ({ w, h, rotated }) => {
    const layout = layoutFor(w, h);
    expect(layout.scale).toBeGreaterThan(0);
    expect(layout.rotated).toBe(rotated);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldY).toBeGreaterThanOrEqual(layout.hudHeight);
    expect(layout.fieldX + layout.fieldW).toBeLessThanOrEqual(w + 0.001);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(h + 0.001);
    expect(layout.fieldW).toBeGreaterThan(100);
    expect(layout.fieldH).toBeGreaterThan(100);

    const expectedRatio = rotated ? WORLD_HEIGHT / WORLD_WIDTH : WORLD_WIDTH / WORLD_HEIGHT;
    expect(layout.fieldW / layout.fieldH).toBeCloseTo(expectedRatio, 6);
  });

  it.each(SIZES)('keeps overlay and button inside the stage: $name', ({ w, h }) => {
    const layout = layoutFor(w, h);
    expect(layout.overlayX).toBeGreaterThanOrEqual(0);
    expect(layout.overlayY).toBeGreaterThanOrEqual(layout.hudHeight);
    expect(layout.overlayX + layout.overlayW).toBeLessThanOrEqual(w + 0.001);
    expect(layout.overlayY + layout.overlayH).toBeLessThanOrEqual(h + 0.001);
    expect(layout.overlayW).toBeGreaterThan(200);
    expect(layout.overlayH).toBeGreaterThan(180);

    const button = layout.buttonRect;
    expect(button.x).toBeGreaterThan(layout.overlayX);
    expect(button.x + button.w).toBeLessThan(layout.overlayX + layout.overlayW);
    expect(button.y).toBeGreaterThan(layout.overlayY);
    expect(button.y + button.h).toBeLessThanOrEqual(layout.overlayY + layout.overlayH);
  });

  it('picks the orientation that makes the course larger', () => {
    const portrait = layoutFor(390, 600);
    const landscape = layoutFor(844, 390);
    expect(portrait.rotated).toBe(true);
    expect(landscape.rotated).toBe(false);
    expect(portrait.scale).toBeGreaterThan(0.45);
    expect(landscape.scale).toBeGreaterThan(0.4);
  });
});

describe('coordinate mapping', () => {
  it.each(SIZES)('round-trips world points through the screen: $name', ({ w, h }) => {
    const layout = layoutFor(w, h);
    const points = [
      { x: 0, y: 0 },
      { x: WORLD_WIDTH, y: 0 },
      { x: 0, y: WORLD_HEIGHT },
      { x: WORLD_WIDTH, y: WORLD_HEIGHT },
      { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2 },
      { x: 137, y: 481 },
    ];
    for (const point of points) {
      const screen = worldToScreen(layout, point.x, point.y);
      expect(screen.x).toBeGreaterThanOrEqual(layout.fieldX - 0.001);
      expect(screen.x).toBeLessThanOrEqual(layout.fieldX + layout.fieldW + 0.001);
      expect(screen.y).toBeGreaterThanOrEqual(layout.fieldY - 0.001);
      expect(screen.y).toBeLessThanOrEqual(layout.fieldY + layout.fieldH + 0.001);
      const back = screenToWorld(layout, screen.x, screen.y);
      expect(back.x).toBeCloseTo(point.x, 6);
      expect(back.y).toBeCloseTo(point.y, 6);
    }
  });

  it('maps the cup of every course point into the field box', () => {
    const layout = layoutFor(320, 480);
    const cup = worldToScreen(layout, 850, 310);
    expect(cup.x).toBeGreaterThan(layout.fieldX);
    expect(cup.x).toBeLessThan(layout.fieldX + layout.fieldW);
    expect(cup.y).toBeGreaterThan(layout.fieldY);
    expect(cup.y).toBeLessThan(layout.fieldY + layout.fieldH);
  });

  it('detects button taps with a screen rect', () => {
    const layout = layoutFor(390, 600);
    const button = layout.buttonRect;
    expect(isPointInRect(button, button.x + button.w / 2, button.y + button.h / 2)).toBe(true);
    expect(isPointInRect(button, button.x - 4, button.y - 4)).toBe(false);
    expect(isPointInRect(button, button.x + button.w + 2, button.y + button.h / 2)).toBe(false);
  });
});
