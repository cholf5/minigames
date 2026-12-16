import { describe, expect, it } from 'vitest';
import { FIELD_HEIGHT, FIELD_WIDTH } from './engine';
import { computeLayout, formatBest, formatClock, pointInBoard } from './renderer';

const ASPECT = FIELD_WIDTH / FIELD_HEIGHT;

function expectInside(
  layout: ReturnType<typeof computeLayout>,
  width: number,
  height: number,
): void {
  expect(layout.boardX).toBeGreaterThanOrEqual(-0.001);
  expect(layout.boardY).toBeGreaterThanOrEqual(-0.001);
  expect(layout.boardX + layout.boardW).toBeLessThanOrEqual(width + 0.001);
  expect(layout.boardY + layout.boardH).toBeLessThanOrEqual(height + 0.001);
  expect(layout.boardW / layout.boardH).toBeCloseTo(ASPECT, 5);
}

describe('marble tilt renderer helpers', () => {
  it('formats the clock as m:ss.t', () => {
    expect(formatClock(0)).toBe('0:00.0');
    expect(formatClock(9.87)).toBe('0:09.8');
    expect(formatClock(61.24)).toBe('1:01.2');
    expect(formatClock(600)).toBe('10:00.0');
    expect(formatClock(Number.NaN)).toBe('0:00.0');
    expect(formatClock(-4)).toBe('0:00.0');
    expect(formatBest(null)).toBe('--:--');
    expect(formatBest(8.5)).toBe('0:08.5');
  });

  it('lays out a desktop stage with a centred board above the toolbar', () => {
    const layout = computeLayout(1280, 800, 2, 40, false);
    expect(layout.sideHud).toBe(false);
    expect(layout.joystick).toBeNull();
    expectInside(layout, 1280, 800);
    expect(layout.boardY).toBeGreaterThan(layout.hudY + layout.hudH);
    expect(layout.boardX + layout.boardW / 2).toBeCloseTo(640, 1);
    expect(layout.scale).toBeCloseTo(layout.boardW / FIELD_WIDTH, 6);
  });

  it('adds a fixed thumb joystick below the board on portrait touch screens', () => {
    const layout = computeLayout(390, 844, 2, 40, true);
    expectInside(layout, 390, 844);
    expect(layout.joystick).not.toBeNull();
    const joystick = layout.joystick!;
    expect(joystick.y).toBeGreaterThan(layout.boardY + layout.boardH);
    expect(joystick.y + joystick.r).toBeLessThanOrEqual(844);
    expect(joystick.x - joystick.r).toBeGreaterThanOrEqual(0);
  });

  it('moves the HUD into a side column on wide, short stages', () => {
    const layout = computeLayout(844, 390, 2, 40, true);
    expect(layout.sideHud).toBe(true);
    expect(layout.joystick).toBeNull();
    expectInside(layout, 844, 390);
    expect(layout.boardX).toBeGreaterThanOrEqual(layout.hudX + layout.hudW);
  });

  it('keeps narrow portrait phones playable without overflow', () => {
    const layout = computeLayout(320, 568, 2, 40, true);
    expectInside(layout, 320, 568);
    expect(layout.boardW).toBeGreaterThan(200);
    expect(layout.hudW).toBeGreaterThan(0);
    if (layout.joystick) {
      expect(layout.joystick.y + layout.joystick.r).toBeLessThanOrEqual(568);
    }
  });

  it('detects pointer positions inside the board', () => {
    const layout = computeLayout(800, 600, 1, 40, false);
    expect(pointInBoard(layout, layout.boardX + 5, layout.boardY + 5)).toBe(true);
    expect(pointInBoard(layout, layout.boardX - 5, layout.boardY + 5)).toBe(false);
    expect(pointInBoard(layout, layout.boardX + 5, layout.boardY + layout.boardH + 5)).toBe(false);
  });
});
