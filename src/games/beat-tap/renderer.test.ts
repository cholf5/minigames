import { describe, expect, it } from 'vitest';
import {
  GO_BANNER_MS,
  HIT_FLASH_MS,
  LANE_ARROWS,
  LANE_KEYS,
  STAGE_PALETTES,
  computeFieldLayout,
  getStagePalette,
  hexToRgba,
  hitTestLane,
  judgmentColor,
  judgmentLabel,
  laneCenterX,
  mapPointerToCanvas,
  mixHex,
} from './renderer';

const STAGE_SIZES = [
  { name: '390x844 portrait stage', width: 374, height: 676 },
  { name: '320x568 portrait stage', width: 304, height: 406 },
  { name: '844x390 landscape stage', width: 828, height: 238 },
  { name: 'desktop stage', width: 1180, height: 660 },
  { name: 'tiny stage', width: 200, height: 160 },
];

describe('beat-tap renderer layout helpers', () => {
  it('fits a centered four-lane field inside every stage size', () => {
    for (const stage of STAGE_SIZES) {
      const layout = computeFieldLayout(stage.width, stage.height);
      expect(layout.viewWidth).toBe(stage.width);
      expect(layout.viewHeight).toBe(stage.height);
      expect(layout.width).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
      expect(layout.x).toBeGreaterThanOrEqual(0);
      expect(layout.y).toBeGreaterThanOrEqual(0);
      expect(layout.x + layout.width).toBeLessThanOrEqual(stage.width + 1e-6);
      expect(layout.y + layout.height).toBeLessThanOrEqual(stage.height + 1e-6);
      expect(layout.laneWidth).toBeCloseTo(layout.width / 4, 6);
      expect(layout.width).toBeLessThanOrEqual(432);
      expect(layout.topY).toBeGreaterThan(layout.y);
      expect(layout.judgeY).toBeGreaterThan(layout.topY);
      expect(layout.padTop).toBeGreaterThan(layout.judgeY);
      expect(layout.padBottom).toBeGreaterThan(layout.padTop);
      expect(layout.padBottom).toBeLessThanOrEqual(layout.y + layout.height);
      expect(layout.padHeight).toBeGreaterThanOrEqual(44);
      expect(layout.travelDistance).toBeGreaterThan(40);
    }
  });

  it('keeps touch pads usable on narrow phones and short landscape screens', () => {
    const portrait = computeFieldLayout(304, 406);
    expect(portrait.laneWidth).toBeGreaterThanOrEqual(64);
    expect(portrait.padHeight).toBeGreaterThanOrEqual(70);

    const landscape = computeFieldLayout(828, 238);
    expect(landscape.laneWidth).toBeGreaterThanOrEqual(80);
    expect(landscape.padHeight).toBeGreaterThanOrEqual(44);
    // Centered horizontally with room for ambient visuals on both sides.
    expect(landscape.x).toBeGreaterThan(100);
    expect(Math.abs(landscape.x * 2 + landscape.width - 828)).toBeLessThan(1e-6);
  });

  it('handles zero and invalid stage sizes without NaN', () => {
    const zero = computeFieldLayout(0, 0);
    expect(zero.width).toBe(0);
    expect(zero.height).toBe(0);
    expect(Number.isFinite(zero.judgeY)).toBe(true);
    expect(Number.isFinite(zero.laneWidth)).toBe(true);
    const invalid = computeFieldLayout(Number.NaN, -50);
    expect(invalid.width).toBe(0);
    expect(invalid.viewWidth).toBe(0);
    expect(hitTestLane(zero, 0, 0)).toBeNull();
  });

  it('maps pad coordinates to lanes and ignores taps above the pad zone', () => {
    const layout = computeFieldLayout(374, 676);
    const y = layout.padTop + layout.padHeight / 2;
    for (let lane = 0; lane < 4; lane += 1) {
      expect(hitTestLane(layout, laneCenterX(layout, lane), y)).toBe(lane);
      expect(hitTestLane(layout, layout.x + lane * layout.laneWidth + 1, layout.judgeY)).toBe(lane);
    }
    expect(hitTestLane(layout, layout.x - 2, y)).toBeNull();
    expect(hitTestLane(layout, layout.x + layout.width + 2, y)).toBeNull();
    expect(hitTestLane(layout, laneCenterX(layout, 1), layout.topY + 10)).toBeNull();
    expect(hitTestLane(layout, laneCenterX(layout, 1), layout.judgeY - 40)).toBeNull();
    // Generous hit area just above the line.
    expect(hitTestLane(layout, laneCenterX(layout, 2), layout.judgeY - 10)).toBe(2);
  });

  it('maps pointer client coordinates into canvas pixels', () => {
    const rect = { left: 10, top: 20, width: 300, height: 500 };
    expect(mapPointerToCanvas(rect, 10, 20)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToCanvas(rect, 160, 270)).toEqual({ x: 150, y: 250 });
    const zero = mapPointerToCanvas({ left: 0, top: 0, width: 0, height: 0 }, 12, 34);
    expect(zero).toEqual({ x: 12, y: 34 });
    expect(Number.isFinite(zero.x)).toBe(true);
    expect(Number.isFinite(zero.y)).toBe(true);
  });

  it('exposes four distinct lane colours, keys and arrows in both themes', () => {
    expect(LANE_KEYS).toEqual(['D', 'F', 'J', 'K']);
    expect(LANE_ARROWS).toEqual(['←', '↓', '↑', '→']);
    expect(GO_BANNER_MS).toBeGreaterThan(0);
    expect(HIT_FLASH_MS).toBeGreaterThan(0);
    for (const theme of ['dark', 'light'] as const) {
      const palette = getStagePalette(theme);
      expect(palette).toBe(STAGE_PALETTES[theme]);
      expect(new Set(palette.laneColors).size).toBe(4);
      expect(new Set(palette.laneInk).size).toBe(4);
      expect(palette.fieldBg).not.toBe(palette.bgTop);
      expect(palette.perfect).not.toBe(palette.miss);
    }
    expect(STAGE_PALETTES.dark.fieldBg).not.toBe(STAGE_PALETTES.light.fieldBg);
    expect(getStagePalette('dark')).toBe(STAGE_PALETTES.dark);
  });

  it('converts and blends colours safely', () => {
    expect(hexToRgba('#22d3ee', 0.5)).toBe('rgba(34, 211, 238, 0.5)');
    expect(hexToRgba('#22d3ee', 5)).toBe('rgba(34, 211, 238, 1)');
    expect(hexToRgba('#22d3ee', -1)).toBe('rgba(34, 211, 238, 0)');
    expect(hexToRgba('#22d3ee', Number.NaN)).toBe('rgba(34, 211, 238, 1)');
    expect(hexToRgba('rgba(0,0,0,0.5)', 0.2)).toBe('rgba(0,0,0,0.5)');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixHex('#000000', '#ffffff', 9)).toBe('#ffffff');
    expect(mixHex('bad', '#ffffff', 0.5)).toBe('bad');
  });

  it('maps judgments to labels and palette colours', () => {
    const palette = getStagePalette('dark');
    expect(judgmentLabel('perfect')).toBe('PERFECT');
    expect(judgmentLabel('good')).toBe('GOOD');
    expect(judgmentLabel('miss')).toBe('MISS');
    expect(judgmentColor('perfect', palette)).toBe(palette.perfect);
    expect(judgmentColor('good', palette)).toBe(palette.good);
    expect(judgmentColor('miss', palette)).toBe(palette.miss);
  });
});
