import { describe, expect, it } from 'vitest';
import {
  AIM_CENTER,
  AIM_MAX,
  AIM_MIN,
  BOARD_ASPECT,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  BUCKET_COUNT,
} from './engine';
import {
  BUCKET_COLORS,
  boardToScreen,
  computeLayout,
  pointerToAim,
  pointerToBoard,
} from './renderer';

const SIZES: readonly [number, number, number][] = [
  [390, 760, 40],
  [320, 520, 40],
  [360, 640, 40],
  [768, 900, 40],
  [1280, 720, 40],
  [1280, 560, 40],
  [844, 326, 44],
  [568, 320, 44],
];

function expectInside(layout: ReturnType<typeof computeLayout>): void {
  expect(layout.scale).toBeGreaterThan(0);
  expect(layout.boardW).toBeGreaterThan(0);
  expect(layout.boardH).toBeGreaterThan(0);
  expect(layout.boardX).toBeGreaterThanOrEqual(0);
  expect(layout.boardY).toBeGreaterThanOrEqual(0);
  expect(layout.boardX + layout.boardW).toBeLessThanOrEqual(layout.w + 0.001);
  expect(layout.boardY + layout.boardH).toBeLessThanOrEqual(layout.h + 0.001);
  expect(layout.boardW / layout.boardH).toBeCloseTo(BOARD_ASPECT, 6);
  expect(layout.hudX).toBeGreaterThanOrEqual(0);
  expect(layout.hudY).toBeGreaterThanOrEqual(0);
  expect(layout.hudX + layout.hudW).toBeLessThanOrEqual(layout.w + 0.001);
  expect(layout.hudY + layout.hudH).toBeLessThanOrEqual(layout.h + 0.001);
}

describe('responsive layout', () => {
  it('keeps the board inside the canvas at portrait and desktop sizes', () => {
    for (const [width, height, toolbar] of SIZES) {
      const layout = computeLayout(width, height, 2, toolbar);
      expectInside(layout);
      expect(layout.w).toBe(width);
      expect(layout.h).toBe(height);
      expect(layout.dpr).toBe(2);
      expect(layout.toolbarH).toBe(toolbar);
    }
  });

  it('moves the HUD to a side column on wide, short stages', () => {
    const landscape = computeLayout(844, 326, 1, 44);
    expect(landscape.sideHud).toBe(true);
    expect(landscape.hudH).toBeCloseTo(landscape.boardH, 6);
    expect(landscape.hudX + landscape.hudW).toBeLessThan(landscape.boardX);

    const desktopShort = computeLayout(1280, 560, 1, 40);
    expect(desktopShort.sideHud).toBe(true);

    const portrait = computeLayout(390, 760, 1, 40);
    expect(portrait.sideHud).toBe(false);
    expect(portrait.hudW).toBeGreaterThan(portrait.boardW - 1);
  });

  it('survives degenerate sizes without NaN', () => {
    const tiny = computeLayout(1, 1, 1, 0);
    expect(Number.isFinite(tiny.boardW)).toBe(true);
    expect(Number.isFinite(tiny.boardH)).toBe(true);
    expect(tiny.scale).toBeGreaterThan(0);

    const odd = computeLayout(200, 214, 3, 60);
    expectInside(odd);
  });
});

describe('coordinate mapping', () => {
  it('round-trips board coordinates through screen space', () => {
    const layout = computeLayout(390, 760, 2, 40);
    const centre = boardToScreen(layout, BOARD_WIDTH / 2, BOARD_HEIGHT / 2);
    expect(centre.x).toBeCloseTo(layout.boardX + layout.boardW / 2, 6);
    expect(centre.y).toBeCloseTo(layout.boardY + layout.boardH / 2, 6);

    const logical = pointerToBoard(
      layout,
      { left: 0, top: 0 },
      layout.boardX + layout.boardW * 0.25,
      layout.boardY + layout.boardH * 0.75,
    );
    expect(logical.x).toBeCloseTo(BOARD_WIDTH * 0.25, 6);
    expect(logical.y).toBeCloseTo(BOARD_HEIGHT * 0.75, 6);
  });

  it('clamps the aim lane to the drop window', () => {
    const layout = computeLayout(320, 520, 1, 40);
    const rect = { left: 10, top: 20 };
    expect(pointerToAim(layout, rect, rect.left - 500)).toBe(AIM_MIN);
    expect(pointerToAim(layout, rect, rect.left + layout.w + 500)).toBe(AIM_MAX);
    const inside = boardToScreen(layout, AIM_CENTER, 0).x + rect.left;
    expect(pointerToAim(layout, rect, inside)).toBeCloseTo(AIM_CENTER, 6);
  });

  it('falls back safely when the scale collapses', () => {
    const layout = computeLayout(390, 760, 1, 40);
    const broken = { ...layout, scale: 0 };
    expect(pointerToBoard(broken, { left: 0, top: 0 }, 10, 10)).toEqual({
      x: BOARD_WIDTH / 2,
      y: BOARD_HEIGHT / 2,
    });
    expect(pointerToAim(broken, { left: 0, top: 0 }, 10)).toBe(AIM_CENTER);
  });
});

describe('bucket palette', () => {
  it('matches the seven buckets with symmetric colours', () => {
    expect(BUCKET_COLORS).toHaveLength(BUCKET_COUNT);
    for (let index = 0; index < BUCKET_COUNT; index += 1) {
      const mirror = BUCKET_COLORS[BUCKET_COUNT - 1 - index];
      expect(BUCKET_COLORS[index]?.main).toBe(mirror?.main);
      expect(BUCKET_COLORS[index]?.light).toBe(mirror?.light);
    }
  });
});
