import { describe, expect, it } from 'vitest';
import { WORLD_HEIGHT, WORLD_VIEW_BELOW_GROUND, WORLD_WIDTH } from './engine';
import { LEVELS } from './levels';
import {
  computeLayout,
  formatScore,
  hitOverlay,
  levelInfo,
  overlayButtons,
  screenToWorld,
  windLabel,
  worldToScreen,
  type OverlayButton,
  type SlingshotLayout,
  type SlingshotVisual,
} from './renderer';

const LEVEL_COUNT = LEVELS.length;

function makeVisual(overrides: Partial<SlingshotVisual> = {}): SlingshotVisual {
  return {
    status: 'aiming',
    levelIndex: 0,
    levelCount: LEVEL_COUNT,
    levelName: LEVELS[0].name,
    menuLevel: 0,
    unlocked: 0,
    levelBests: new Array<number>(LEVEL_COUNT).fill(0),
    bestScore: 0,
    result: null,
    score: 0,
    newBest: false,
    newLevelBest: false,
    ballsLeft: LEVELS[0].balls,
    ballsTotal: LEVELS[0].balls,
    targetsLeft: LEVELS[0].targets.length,
    targetsTotal: LEVELS[0].targets.length,
    wind: 0,
    pullX: 0,
    pullY: 0,
    ball: null,
    particles: [],
    floaters: [],
    rings: [],
    timeMs: 0,
    reducedMotion: false,
    bannerText: '',
    bannerMs: 0,
    flash: 0,
    isLastLevel: false,
    ...overrides,
  };
}

function centerOf(button: OverlayButton): { x: number; y: number } {
  return { x: button.x + button.w / 2, y: button.y + button.h / 2 };
}

function findButton(
  layout: SlingshotLayout,
  visual: SlingshotVisual,
  action: OverlayButton['action'],
): OverlayButton {
  const button = overlayButtons(layout, visual).find((candidate) => candidate.action === action);
  if (!button) throw new Error(`Missing ${action} button`);
  return button;
}

const CLEAR_RESULT = {
  levelIndex: 0,
  levelName: LEVELS[0].name,
  cleared: true,
  ballsUsed: 3,
  ballsTotal: 5,
  targetPoints: 300,
  bonus: 200,
  score: 500,
};

describe('responsive layout', () => {
  const sizes: Array<[number, number]> = [
    [320, 640],
    [390, 844],
    [500, 906],
    [844, 390],
    [1280, 800],
  ];

  it('keeps the whole playfield inside every target viewport', () => {
    for (const [w, h] of sizes) {
      const layout = computeLayout(w, h, 2, 40);
      expect(layout.scale).toBeGreaterThan(0);
      expect(layout.contentTop).toBeGreaterThan(0);
      expect(layout.originX).toBeGreaterThanOrEqual(0);
      expect(layout.originX + WORLD_WIDTH * layout.scale).toBeLessThanOrEqual(w + 0.5);
      expect(layout.viewTop).toBeLessThan(layout.groundY);
      expect(layout.groundY).toBeGreaterThan(layout.contentTop);
      expect(layout.groundY + WORLD_VIEW_BELOW_GROUND * layout.scale).toBeLessThanOrEqual(h + 0.5);
      expect(layout.compact).toBe(w < 430 || h < 520);
    }
  });

  it('maps world and screen coordinates both ways', () => {
    const layout = computeLayout(390, 844, 2, 40);
    const origin = worldToScreen(layout, 0, 0);
    expect(origin.x).toBeCloseTo(layout.originX, 8);
    expect(origin.y).toBeCloseTo(layout.groundY, 8);
    const points = [
      { x: 3, y: 3 },
      { x: 14.5, y: 0.5 },
      { x: 28, y: WORLD_HEIGHT },
    ];
    for (const point of points) {
      const screen = worldToScreen(layout, point.x, point.y);
      const roundTrip = screenToWorld(layout, screen.x, screen.y);
      expect(roundTrip.x).toBeCloseTo(point.x, 8);
      expect(roundTrip.y).toBeCloseTo(point.y, 8);
    }
  });

  it('reports every built-in level', () => {
    LEVELS.forEach((level, index) => {
      expect(levelInfo(index)).toEqual({
        name: level.name,
        targets: level.targets.length,
        balls: level.balls,
        wind: level.wind,
      });
    });
    expect(levelInfo(-4)).toEqual(levelInfo(0));
    expect(levelInfo(999)).toEqual(levelInfo(LEVEL_COUNT - 1));
  });
});

describe('overlay buttons', () => {
  const sizes: Array<[number, number]> = [
    [320, 640],
    [390, 844],
    [844, 390],
    [1280, 800],
  ];

  it('places idle, paused and result buttons inside the canvas without overlap', () => {
    for (const [w, h] of sizes) {
      const layout = computeLayout(w, h, 1, 40);
      const states = [
        makeVisual({ status: 'idle', menuLevel: 1, unlocked: 3 }),
        makeVisual({ status: 'paused' }),
        makeVisual({ status: 'finished', result: CLEAR_RESULT, score: 500 }),
        makeVisual({
          status: 'finished',
          result: { ...CLEAR_RESULT, cleared: false, bonus: 0, score: 300 },
        }),
      ];
      for (const visual of states) {
        const buttons = overlayButtons(layout, visual);
        expect(buttons.length).toBeGreaterThan(0);
        for (const button of buttons) {
          expect(button.x).toBeGreaterThanOrEqual(0);
          expect(button.y).toBeGreaterThanOrEqual(0);
          expect(button.x + button.w).toBeLessThanOrEqual(layout.w + 0.01);
          expect(button.y + button.h).toBeLessThanOrEqual(layout.h + 0.01);
        }
        for (let a = 0; a < buttons.length; a += 1) {
          for (let b = a + 1; b < buttons.length; b += 1) {
            const one = buttons[a];
            const two = buttons[b];
            const overlaps =
              one.x < two.x + two.w &&
              two.x < one.x + one.w &&
              one.y < two.y + two.h &&
              two.y < one.y + one.h;
            expect(overlaps).toBe(false);
          }
        }
      }
    }
  });

  it('starts the selected level and walks unlocked levels only', () => {
    const layout = computeLayout(390, 844, 2, 40);
    const visual = makeVisual({ status: 'idle', menuLevel: 1, unlocked: 2 });
    const start = findButton(layout, visual, 'start');
    expect(hitOverlay(layout, visual, centerOf(start).x, centerOf(start).y)).toBe('start');

    const prev = findButton(layout, visual, 'prev-level');
    expect(prev.disabled).toBe(false);
    expect(hitOverlay(layout, visual, centerOf(prev).x, centerOf(prev).y)).toBe('prev-level');
    const next = findButton(layout, visual, 'next-level');
    expect(next.disabled).toBe(false);
    expect(hitOverlay(layout, visual, centerOf(next).x, centerOf(next).y)).toBe('next-level');

    const topLevel = makeVisual({ status: 'idle', menuLevel: 2, unlocked: 2 });
    const disabledNext = findButton(layout, topLevel, 'next-level');
    expect(disabledNext.disabled).toBe(true);
    expect(
      hitOverlay(layout, topLevel, centerOf(disabledNext).x, centerOf(disabledNext).y),
    ).toBeNull();
  });

  it('offers next, retry and menu after a clear, and retry/menu after a failure', () => {
    const layout = computeLayout(390, 844, 2, 40);
    const cleared = makeVisual({ status: 'finished', result: CLEAR_RESULT, score: 500 });
    const clearActions = overlayButtons(layout, cleared).map((button) => button.action);
    expect(clearActions).toEqual(expect.arrayContaining(['next', 'retry', 'menu']));
    const next = findButton(layout, cleared, 'next');
    expect(hitOverlay(layout, cleared, centerOf(next).x, centerOf(next).y)).toBe('next');

    const last = makeVisual({
      status: 'finished',
      result: CLEAR_RESULT,
      score: 500,
      isLastLevel: true,
    });
    const lastActions = overlayButtons(layout, last).map((button) => button.action);
    expect(lastActions).not.toContain('next');
    expect(lastActions).toEqual(expect.arrayContaining(['retry', 'menu']));

    const failed = makeVisual({
      status: 'finished',
      result: { ...CLEAR_RESULT, cleared: false, bonus: 0, score: 300 },
      score: 300,
    });
    const failActions = overlayButtons(layout, failed).map((button) => button.action);
    expect(failActions).toEqual(expect.arrayContaining(['retry', 'menu']));
    expect(failActions).not.toContain('next');
  });

  it('pauses with resume, retry and menu, and ignores clicks while aiming', () => {
    const layout = computeLayout(844, 390, 1, 40);
    const paused = makeVisual({ status: 'paused' });
    const resume = findButton(layout, paused, 'resume');
    expect(hitOverlay(layout, paused, centerOf(resume).x, centerOf(resume).y)).toBe('resume');
    const pausedActions = overlayButtons(layout, paused).map((button) => button.action);
    expect(pausedActions).toEqual(expect.arrayContaining(['retry', 'menu']));

    for (const status of ['aiming', 'shooting'] as const) {
      const visual = makeVisual({ status });
      expect(overlayButtons(layout, visual)).toHaveLength(0);
      expect(hitOverlay(layout, visual, layout.w / 2, layout.h / 2)).toBeNull();
    }
  });
});

describe('HUD formatting', () => {
  it('formats scores with thousands separators and clamps invalid input', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(950)).toBe('950');
    expect(formatScore(1234567)).toBe('1,234,567');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(-40)).toBe('0');
  });

  it('labels calm and windy conditions', () => {
    expect(windLabel(0)).toBe('无风');
    expect(windLabel(Number.NaN)).toBe('无风');
    expect(windLabel(0.4)).toBe('风 → 0.4');
    expect(windLabel(-0.8)).toBe('风 ← 0.8');
  });
});
