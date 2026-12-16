import { describe, expect, it } from 'vitest';
import { computeTubeLayout } from './layout';

describe('computeTubeLayout', () => {
  const sizes = [
    { width: 320, height: 360 },
    { width: 320, height: 460 },
    { width: 390, height: 420 },
    { width: 390, height: 700 },
    { width: 640, height: 360 },
    { width: 768, height: 520 },
    { width: 1280, height: 720 },
  ];
  const counts = [3, 5, 6, 8, 10, 12];

  it('never overflows the measured area', () => {
    for (const size of sizes) {
      for (const count of counts) {
        const layout = computeTubeLayout(size.width, size.height, count);
        expect(layout.columns * layout.rows).toBeGreaterThanOrEqual(count);
        expect(layout.totalWidth).toBeLessThanOrEqual(size.width);
        expect(layout.totalHeight).toBeLessThanOrEqual(size.height);
        expect(layout.tubeWidth).toBeGreaterThan(0);
        expect(layout.tubeHeight).toBeGreaterThan(0);
      }
    }
  });

  it('keeps tubes tappable on small portrait screens', () => {
    const layout = computeTubeLayout(320, 460, 12);
    expect(layout.tubeWidth).toBeGreaterThanOrEqual(30);
    expect(layout.tubeHeight).toBeGreaterThanOrEqual(70);
    expect(layout.columns).toBeLessThanOrEqual(5);
    expect(layout.rows).toBeGreaterThanOrEqual(3);
  });

  it('caps tube size on wide screens', () => {
    for (const count of [3, 8, 12]) {
      const layout = computeTubeLayout(1280, 720, count);
      expect(layout.tubeWidth).toBeLessThanOrEqual(66);
      expect(layout.tubeHeight).toBeLessThanOrEqual(168);
    }
  });

  it('prefers a compact grid with fewer empty slots', () => {
    const five = computeTubeLayout(520, 520, 5);
    expect(five.columns * five.rows - 5).toBe(0);
    const six = computeTubeLayout(520, 520, 6);
    expect(six.columns * six.rows - 6).toBe(0);
  });

  it('falls back to a sane single column before the first measurement', () => {
    const layout = computeTubeLayout(0, 0, 7);
    expect(layout.columns).toBe(1);
    expect(layout.rows).toBe(7);
    expect(layout.tubeWidth).toBeGreaterThan(0);
    expect(layout.tubeHeight).toBeGreaterThan(0);
    expect(computeTubeLayout(300, 300, 0).rows).toBe(1);
  });
});
