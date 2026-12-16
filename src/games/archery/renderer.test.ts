import { describe, expect, it } from 'vitest';
import { LAUNCH_HEIGHT, TARGET_CENTER_HEIGHT, TARGET_DISTANCE, TARGET_RADIUS } from './engine';
import {
  computeLayout,
  faceToScreen,
  pointerToTarget,
  worldToScreen,
  type ArcheryLayout,
} from './renderer';

function layoutFor(w: number, h: number, toolbarH = 44): ArcheryLayout {
  return computeLayout(w, h, 1, toolbarH);
}

describe('computeLayout', () => {
  it.each([
    { name: 'desktop', w: 926, h: 710, toolbarH: 40 },
    { name: 'portrait-390', w: 372, h: 778, toolbarH: 44 },
    { name: 'portrait-320', w: 302, h: 502, toolbarH: 44 },
    { name: 'landscape-844', w: 818, h: 308, toolbarH: 44 },
  ])('keeps the target and archer on screen: $name', ({ w, h, toolbarH }) => {
    const layout = layoutFor(w, h, toolbarH);
    expect(layout.targetR).toBeGreaterThan(40);
    expect(layout.targetCx - layout.targetR).toBeGreaterThanOrEqual(0);
    expect(layout.targetCx + layout.targetR).toBeLessThanOrEqual(w);
    expect(layout.targetCy - layout.targetR).toBeGreaterThanOrEqual(layout.contentTop);
    expect(layout.horizonY).toBeLessThan(h);
    expect(layout.targetGroundY).toBeLessThan(layout.archerFeetY);
    expect(layout.archerFeetY).toBeLessThanOrEqual(h);
    expect(layout.archerHeight).toBeGreaterThan(0);
    expect(layout.bowX).toBeGreaterThan(layout.archerX);
    expect(layout.bowY).toBeLessThan(layout.archerFeetY);
    expect(layout.powerY + layout.powerH).toBeLessThan(h);
  });

  it('uses the target centre as the projection anchor', () => {
    const layout = layoutFor(926, 710, 40);
    const centre = worldToScreen(layout, {
      x: TARGET_DISTANCE,
      y: TARGET_CENTER_HEIGHT,
      z: 0,
    });
    expect(centre.x).toBeCloseTo(layout.targetCx, 6);
    expect(centre.y).toBeCloseTo(layout.targetCy, 6);

    const launch = worldToScreen(layout, { x: 0, y: LAUNCH_HEIGHT, z: 0 });
    expect(launch.x).toBeCloseTo(layout.bowX, 6);
    expect(launch.y).toBeCloseTo(layout.bowY, 6);
  });

  it('agrees with the target-face mapping at the plane', () => {
    const layout = layoutFor(818, 308, 44);
    const face = { x: 0.35, y: -0.4 };
    const projected = worldToScreen(layout, {
      x: TARGET_DISTANCE,
      y: TARGET_CENTER_HEIGHT + face.y * TARGET_RADIUS,
      z: face.x * TARGET_RADIUS,
    });
    const expected = faceToScreen(layout, face.x, face.y);
    expect(projected.x).toBeCloseTo(expected.x, 6);
    expect(projected.y).toBeCloseTo(expected.y, 6);
  });
});

describe('pointer and face mapping', () => {
  it('round-trips a pointer position through face coordinates', () => {
    const layout = layoutFor(926, 710, 40);
    const face = { x: 0.45, y: -0.3 };
    const screen = faceToScreen(layout, face.x, face.y);
    const back = pointerToTarget(layout, { left: 0, top: 0 }, screen.x, screen.y);
    expect(back.x).toBeCloseTo(face.x, 6);
    expect(back.y).toBeCloseTo(face.y, 6);
  });

  it('accounts for the canvas offset', () => {
    const layout = layoutFor(372, 778, 44);
    const face = { x: 0, y: 0 };
    const screen = faceToScreen(layout, face.x, face.y);
    const back = pointerToTarget(layout, { left: 9, top: 57 }, screen.x + 9, screen.y + 57);
    expect(back.x).toBeCloseTo(0, 6);
    expect(back.y).toBeCloseTo(0, 6);
  });
});
