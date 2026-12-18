import { describe, expect, it } from 'vitest';
import {
  ARTWORK_KEY,
  ARTWORK_VERSION,
  BOARD_LIMIT,
  BRUSH_SIZES,
  BRUSH_SIZE_IDS,
  DEFAULT_COLOR,
  DEFAULT_SETTINGS,
  EXPORT_SIZE,
  GAME_ID,
  MAX_CANVAS_STROKES,
  MAX_PERSISTED_CHARS,
  MAX_STAT_VALUE,
  MAX_STROKE_POINTS,
  MAX_STROKE_STEP,
  MIN_POINT_DISTANCE,
  PALETTE,
  SETTINGS_KEY,
  STATS_KEY,
  STROKE_BASE_SCORE,
  STROKE_LENGTH_BONUS_CAP,
  SYMMETRY_MODES,
  SYMMETRY_MODE_IDS,
  SYMMETRY_TRANSFORMS,
  appendStrokePoint,
  artworkScore,
  canRedo,
  canUndo,
  clampBoardValue,
  clampPoint,
  clearDocument,
  clientToBoard,
  commitStroke,
  createDefaultSettings,
  createDefaultStats,
  createDocument,
  createStroke,
  densifyStroke,
  encodeStroke,
  exportFilename,
  isBrushSizeId,
  isPaletteColor,
  isSymmetryModeId,
  isToolId,
  lerpPoint,
  paletteColorByHex,
  planPersistence,
  pointDistance,
  recordClear,
  recordStroke,
  redoDocument,
  roundBoardCoord,
  sanitizeArtwork,
  sanitizeSettings,
  sanitizeStats,
  serializeArtwork,
  simplifyStroke,
  stepBrushSize,
  stepMode,
  strokeLength,
  strokeScore,
  symmetryPoints,
  transformPoint,
  undoDocument,
  type Point,
  type Stroke,
  type SymmetryDocument,
  type Transform,
} from './engine';

function makeStroke(overrides: Partial<Stroke> = {}): Stroke {
  return {
    color: DEFAULT_COLOR,
    size: 'medium',
    tool: 'pen',
    mode: 'mirror-x',
    points: [
      { x: 0.1, y: 0.2 },
      { x: 0.4, y: 0.5 },
    ],
    ...overrides,
  };
}

function flatStroke(hex = DEFAULT_COLOR, length = 0.5): Stroke {
  return {
    color: hex,
    size: 'medium',
    tool: 'pen',
    mode: 'mirror-x',
    points: [
      { x: 0, y: 0 },
      { x: length, y: 0 },
    ],
  };
}

describe('symmetry-draw constants', () => {
  it('uses a stable game id and namespaced keys', () => {
    expect(GAME_ID).toBe('symmetry-draw');
    expect(SETTINGS_KEY).toBe('settings');
    expect(STATS_KEY).toBe('stats');
    expect(ARTWORK_KEY).toBe('artwork');
    expect(ARTWORK_VERSION).toBe(1);
    expect(EXPORT_SIZE).toBe(1080);
    expect(MAX_PERSISTED_CHARS).toBeGreaterThan(50_000);
    expect(MAX_CANVAS_STROKES).toBeGreaterThanOrEqual(50);
    expect(MAX_STROKE_POINTS).toBeGreaterThanOrEqual(100);
    expect(MAX_STROKE_STEP).toBeGreaterThan(MIN_POINT_DISTANCE);
    expect(BOARD_LIMIT).toBe(1);
  });

  it('defines the five symmetry modes in display order', () => {
    expect(SYMMETRY_MODE_IDS).toEqual(['mirror-x', 'mirror-y', 'quad', 'snowflake', 'kaleido']);
    for (const id of SYMMETRY_MODE_IDS) {
      const def = SYMMETRY_MODES[id];
      expect(def.id).toBe(id);
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.hint.length).toBeGreaterThan(0);
      expect(def.copies).toBe(SYMMETRY_TRANSFORMS[id].length);
      expect(def.copies).toBeGreaterThanOrEqual(2);
      expect(Object.isFrozen(SYMMETRY_TRANSFORMS[id])).toBe(true);
    }
    expect(SYMMETRY_MODES['mirror-x'].copies).toBe(2);
    expect(SYMMETRY_MODES['mirror-y'].copies).toBe(2);
    expect(SYMMETRY_MODES.quad.copies).toBe(4);
    expect(SYMMETRY_MODES.snowflake.rotationFold).toBe(6);
    expect(SYMMETRY_MODES.snowflake.copies).toBe(12);
    expect(SYMMETRY_MODES.kaleido.rotationFold).toBe(8);
    expect(SYMMETRY_MODES.kaleido.copies).toBe(16);
  });

  it('validates ids with type guards', () => {
    for (const id of SYMMETRY_MODE_IDS) expect(isSymmetryModeId(id)).toBe(true);
    expect(isSymmetryModeId('spiral')).toBe(false);
    expect(isSymmetryModeId(null)).toBe(false);
    expect(isSymmetryModeId(3)).toBe(false);
    for (const id of BRUSH_SIZE_IDS) expect(isBrushSizeId(id)).toBe(true);
    expect(isBrushSizeId('huge')).toBe(false);
    expect(isBrushSizeId(undefined)).toBe(false);
    expect(isToolId('pen')).toBe(true);
    expect(isToolId('eraser')).toBe(true);
    expect(isToolId('spray')).toBe(false);
    expect(isToolId(null)).toBe(false);
  });
});

describe('symmetry transforms', () => {
  const point: Point = { x: 0.3, y: -0.6 };

  it('mirrors left/right across the vertical axis', () => {
    const copies = symmetryPoints('mirror-x', [point]);
    expect(copies).toHaveLength(2);
    expect(copies[0]).toEqual([point]);
    expect(copies[1][0].x).toBeCloseTo(-0.3, 10);
    expect(copies[1][0].y).toBeCloseTo(-0.6, 10);
  });

  it('mirrors up/down across the horizontal axis', () => {
    const copies = symmetryPoints('mirror-y', [point]);
    expect(copies).toHaveLength(2);
    expect(copies[1][0].x).toBeCloseTo(0.3, 10);
    expect(copies[1][0].y).toBeCloseTo(0.6, 10);
  });

  it('produces four quadrant copies for quad mode', () => {
    const copies = symmetryPoints('quad', [point]).map((copy) => copy[0]);
    expect(copies).toHaveLength(4);
    const seen = new Set(copies.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`));
    expect(seen.size).toBe(4);
    expect(seen.has('0.300000,-0.600000')).toBe(true);
    expect(seen.has('-0.300000,-0.600000')).toBe(true);
    expect(seen.has('0.300000,0.600000')).toBe(true);
    expect(seen.has('-0.300000,0.600000')).toBe(true);
  });

  it('keeps the identity transform first and all transforms unique', () => {
    for (const id of SYMMETRY_MODE_IDS) {
      const transforms = SYMMETRY_TRANSFORMS[id];
      expect(transforms[0]).toEqual({ a: 1, b: 0, c: 0, d: 1 });
      const keys = new Set(
        transforms.map(
          (t) => `${t.a.toFixed(9)},${t.b.toFixed(9)},${t.c.toFixed(9)},${t.d.toFixed(9)}`,
        ),
      );
      expect(keys.size).toBe(transforms.length);
    }
  });

  it('preserves distance from the center for every rotation and mirror copy', () => {
    for (const id of SYMMETRY_MODE_IDS) {
      const copies = symmetryPoints(id, [point, { x: -0.25, y: 0.4 }]);
      for (const copy of copies) {
        expect(copy).toHaveLength(2);
        for (let i = 0; i < copy.length; i += 1) {
          const source = i === 0 ? point : { x: -0.25, y: 0.4 };
          expect(Math.hypot(copy[i].x, copy[i].y)).toBeCloseTo(Math.hypot(source.x, source.y), 9);
        }
      }
    }
  });

  it('gives rotation-only copies their k-fold angular periodicity', () => {
    for (const [id, fold] of [
      ['snowflake', 6],
      ['kaleido', 8],
    ] as const) {
      const transforms = SYMMETRY_TRANSFORMS[id];
      const rotations = transforms.slice(0, fold);
      let current: Point = { x: 0.5, y: 0 };
      for (let i = 0; i < fold; i += 1) {
        const angle = Math.atan2(current.y, current.x);
        const expected = (Math.PI * 2 * i) / fold;
        // 归一化角度差
        const delta = Math.atan2(Math.sin(angle - expected), Math.cos(angle - expected));
        expect(Math.abs(delta)).toBeLessThan(1e-9);
        expect(Math.hypot(current.x, current.y)).toBeCloseTo(0.5, 9);
        current = transformPoint(rotations[1], current);
      }
      // k 次旋转后回到原点
      expect(current.x).toBeCloseTo(0.5, 9);
      expect(current.y).toBeCloseTo(0, 9);
    }
  });

  it('unit circle is invariant: diagonal of every transform is 1', () => {
    for (const id of SYMMETRY_MODE_IDS) {
      for (const t of SYMMETRY_TRANSFORMS[id]) {
        expect(t.a * t.a + t.b * t.b).toBeCloseTo(1, 9);
        expect(t.c * t.c + t.d * t.d).toBeCloseTo(1, 9);
        expect(t.a * t.b + t.c * t.d).toBeCloseTo(0, 9);
      }
    }
  });

  it('every reflection transform is an involution (square equals identity)', () => {
    const square = (t: Transform): Transform => ({
      a: t.a * t.a + t.b * t.c,
      b: t.a * t.b + t.b * t.d,
      c: t.c * t.a + t.d * t.c,
      d: t.c * t.b + t.d * t.d,
    });
    for (const id of SYMMETRY_MODE_IDS) {
      for (const t of SYMMETRY_TRANSFORMS[id]) {
        expect(Math.abs(t.a * t.d - t.b * t.c)).toBeCloseTo(1, 9);
      }
      if (id === 'mirror-x' || id === 'mirror-y' || id === 'quad') {
        for (const t of SYMMETRY_TRANSFORMS[id]) {
          const s = square(t);
          expect(s.a).toBeCloseTo(1, 12);
          expect(s.b).toBeCloseTo(0, 12);
          expect(s.c).toBeCloseTo(0, 12);
          expect(s.d).toBeCloseTo(1, 12);
        }
      }
    }
  });

  it('dihedral modes include both rotations and reflections', () => {
    // 8 重万花筒的反射副本中应包含关于 x 轴（0°）与 45° 轴的镜像
    const copies = symmetryPoints('kaleido', [{ x: 0.4, y: 0.2 }]).map((c) => c[0]);
    const has = (x: number, y: number) =>
      copies.some((p) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9);
    expect(has(0.4, 0.2)).toBe(true);
    expect(has(0.4, -0.2)).toBe(true);
    expect(has(0.2, 0.4)).toBe(true);
    expect(has(-0.4, -0.2)).toBe(true);
  });

  it('leaves the origin fixed for every transform', () => {
    for (const id of SYMMETRY_MODE_IDS) {
      for (const copy of symmetryPoints(id, [{ x: 0, y: 0 }])) {
        expect(copy[0]).toEqual({ x: 0, y: 0 });
      }
    }
  });

  it('symmetryPoints maps every point of every copy and handles empty input', () => {
    const points = [
      { x: 0.1, y: 0.2 },
      { x: 0.3, y: 0.4 },
      { x: -0.5, y: 0.6 },
    ];
    const copies = symmetryPoints('quad', points);
    expect(copies).toHaveLength(4);
    for (const copy of copies) {
      expect(copy).toHaveLength(points.length);
    }
    expect(symmetryPoints('kaleido', [])).toHaveLength(16);
    for (const copy of symmetryPoints('kaleido', [])) expect(copy).toEqual([]);
  });

  it('transformPoint is deterministic and snaps floating noise', () => {
    const t = SYMMETRY_TRANSFORMS.snowflake[1];
    const a = transformPoint(t, { x: 0.5, y: 0 });
    const b = transformPoint(t, { x: 0.5, y: 0 });
    expect(a).toEqual(b);
    expect(a.x).toBeCloseTo(0.25, 12);
    expect(a.y).toBeCloseTo(0.433012701892, 9);
    expect(transformPoint({ a: 1, b: 0, c: 0, d: 1 }, { x: 1, y: -1 })).toEqual({ x: 1, y: -1 });
    expect(transformPoint({ a: 2, b: 0, c: 0, d: 1 }, { x: 0.5, y: 0 })).toEqual({ x: 1, y: 0 });
  });

  it('cycles modes forward, backward and wraps around', () => {
    expect(stepMode('mirror-x', 1)).toBe('mirror-y');
    expect(stepMode('mirror-y', 1)).toBe('quad');
    expect(stepMode('kaleido', 1)).toBe('mirror-x');
    expect(stepMode('mirror-x', -1)).toBe('kaleido');
    expect(stepMode('quad', -1)).toBe('mirror-y');
    expect(stepMode('snowflake', 0)).toBe('snowflake');
    expect(stepMode('mirror-x', SYMMETRY_MODE_IDS.length)).toBe('mirror-x');
    expect(stepMode('kaleido', -SYMMETRY_MODE_IDS.length)).toBe('kaleido');
    expect(stepMode('quad', 2)).toBe('kaleido');
    expect(stepMode('snowflake', 2)).toBe('mirror-x');
    expect(stepMode('mirror-x', -2)).toBe('snowflake');
    expect(stepMode('quad', Number.NaN)).toBe('quad');
  });
});

describe('palette, brush sizes and settings', () => {
  it('offers at least 8 unique original colors with valid hex codes', () => {
    expect(PALETTE.length).toBeGreaterThanOrEqual(8);
    const hexes = new Set(PALETTE.map((color) => color.hex));
    const ids = new Set(PALETTE.map((color) => color.id));
    const names = new Set(PALETTE.map((color) => color.name));
    expect(hexes.size).toBe(PALETTE.length);
    expect(ids.size).toBe(PALETTE.length);
    expect(names.size).toBe(PALETTE.length);
    for (const color of PALETTE) {
      expect(color.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(isPaletteColor(color.hex)).toBe(true);
      expect(paletteColorByHex(color.hex)).toEqual(color);
    }
    expect(isPaletteColor('#ffffff')).toBe(false);
    expect(isPaletteColor(123)).toBe(false);
    expect(paletteColorByHex('#000000')).toBeUndefined();
    expect(isPaletteColor(DEFAULT_COLOR)).toBe(true);
  });

  it('has three ascending brush widths', () => {
    expect(BRUSH_SIZE_IDS).toEqual(['thin', 'medium', 'thick']);
    expect(BRUSH_SIZES.thin.width).toBeLessThan(BRUSH_SIZES.medium.width);
    expect(BRUSH_SIZES.medium.width).toBeLessThan(BRUSH_SIZES.thick.width);
    for (const id of BRUSH_SIZE_IDS) {
      expect(BRUSH_SIZES[id].id).toBe(id);
      expect(BRUSH_SIZES[id].label.length).toBeGreaterThan(0);
      expect(BRUSH_SIZES[id].width).toBeGreaterThan(0);
      expect(BRUSH_SIZES[id].width).toBeLessThan(0.2);
    }
  });

  it('steps brush sizes with clamping at both ends', () => {
    expect(stepBrushSize('thin', 1)).toBe('medium');
    expect(stepBrushSize('medium', 1)).toBe('thick');
    expect(stepBrushSize('thick', 1)).toBe('thick');
    expect(stepBrushSize('thick', -1)).toBe('medium');
    expect(stepBrushSize('medium', -1)).toBe('thin');
    expect(stepBrushSize('thin', -1)).toBe('thin');
    expect(stepBrushSize('thin', 0)).toBe('thin');
    expect(stepBrushSize('thin', 5)).toBe('thick');
    expect(stepBrushSize('thick', Number.NaN)).toBe('thick');
  });

  it('sanitizes settings and falls back to defaults for malformed input', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('mirror-x');
    expect(isPaletteColor(DEFAULT_SETTINGS.color)).toBe(true);
    expect(DEFAULT_SETTINGS.size).toBe('medium');
    expect(DEFAULT_SETTINGS.tool).toBe('pen');
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('oops')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(42)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(
      sanitizeSettings({ mode: 'nope', color: '#123456', size: 'huge', tool: 'spray' }),
    ).toEqual(DEFAULT_SETTINGS);

    const valid = { mode: 'kaleido', color: PALETTE[3].hex, size: 'thick', tool: 'eraser' };
    expect(sanitizeSettings(valid)).toEqual(valid);
    // 返回新对象，不共享引用
    const cleaned = sanitizeSettings(valid);
    expect(cleaned).not.toBe(valid);
    expect(cleaned).not.toBe(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'quad', extra: true })).toEqual({
      ...DEFAULT_SETTINGS,
      mode: 'quad',
    });
    const defaults = createDefaultSettings();
    defaults.color = PALETTE[1].hex;
    expect(DEFAULT_SETTINGS.color).toBe(DEFAULT_COLOR);
  });
});

describe('board geometry and point helpers', () => {
  it('clamps coordinates to the board range and neutralises non-finite values', () => {
    expect(clampBoardValue(0.25)).toBe(0.25);
    expect(clampBoardValue(3)).toBe(1);
    expect(clampBoardValue(-9)).toBe(-1);
    expect(clampBoardValue(Number.NaN)).toBe(0);
    expect(clampBoardValue(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampPoint({ x: 4, y: -4 })).toEqual({ x: 1, y: -1 });
    expect(clampPoint({ x: Number.NaN, y: 0.2 })).toEqual({ x: 0, y: 0.2 });
  });

  it('computes distance and linear interpolation', () => {
    expect(pointDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(pointDistance({ x: 1, y: 1 }, { x: 1, y: 1 })).toBe(0);
    expect(lerpPoint({ x: 0, y: 0 }, { x: 1, y: 2 }, 0)).toEqual({ x: 0, y: 0 });
    expect(lerpPoint({ x: 0, y: 0 }, { x: 1, y: 2 }, 1)).toEqual({ x: 1, y: 2 });
    expect(lerpPoint({ x: 0, y: 0 }, { x: 1, y: 2 }, 0.5)).toEqual({ x: 0.5, y: 1 });
  });

  it('converts client coordinates to normalized board coordinates', () => {
    const rect = { left: 100, top: 50, width: 200, height: 200 };
    const center = clientToBoard(200, 150, rect);
    expect(center.x).toBeCloseTo(0, 12);
    expect(center.y).toBeCloseTo(0, 12);
    expect(clientToBoard(100, 50, rect)).toEqual({ x: -1, y: -1 });
    expect(clientToBoard(300, 250, rect)).toEqual({ x: 1, y: 1 });
    expect(clientToBoard(150, 100, rect)).toEqual({ x: -0.5, y: -0.5 });
    // 超出画布时钳制到边缘
    expect(clientToBoard(0, 999, rect)).toEqual({ x: -1, y: 1 });
  });

  it('returns the origin for degenerate or non-finite rects', () => {
    expect(clientToBoard(10, 10, { left: 0, top: 0, width: 0, height: 100 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(clientToBoard(10, 10, { left: 0, top: 0, width: 100, height: -5 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(
      clientToBoard(Number.NaN, Number.NaN, { left: 0, top: 0, width: 100, height: 100 }),
    ).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('appendStrokePoint', () => {
  it('starts a stroke with a clamped first point', () => {
    expect(appendStrokePoint([], { x: 2, y: -3 })).toEqual([{ x: 1, y: -1 }]);
  });

  it('ignores non-finite and too-close points without mutating the input', () => {
    const points = [{ x: 0, y: 0 }];
    expect(appendStrokePoint(points, { x: Number.NaN, y: 0 })).toEqual(points);
    expect(appendStrokePoint(points, { x: 0, y: Number.POSITIVE_INFINITY })).toEqual(points);
    expect(appendStrokePoint(points, { x: 0.001, y: 0 })).toEqual(points);
    expect(appendStrokePoint(points, { x: 0, y: 0 })).toEqual(points);
    expect(points).toEqual([{ x: 0, y: 0 }]);
    const result = appendStrokePoint(points, { x: 0.001, y: 0 });
    expect(result).not.toBe(points);
  });

  it('appends points at or beyond the minimum distance', () => {
    const result = appendStrokePoint([{ x: 0, y: 0 }], { x: MIN_POINT_DISTANCE, y: 0 });
    expect(result).toHaveLength(2);
    expect(result[1].x).toBeCloseTo(MIN_POINT_DISTANCE, 12);
    const custom = appendStrokePoint([{ x: 0, y: 0 }], { x: 0.05, y: 0 }, { minDistance: 0.05 });
    expect(custom).toHaveLength(2);
  });

  it('interpolates big jumps so each inserted step is within maxStep', () => {
    const result = appendStrokePoint([{ x: 0, y: 0 }], { x: 0.5, y: 0 }, { maxStep: 0.1 });
    // 0.5 / 0.1 = 5 段 → 共 6 个点
    expect(result).toHaveLength(6);
    expect(result[0]).toEqual({ x: 0, y: 0 });
    expect(result[5].x).toBeCloseTo(0.5, 12);
    for (let i = 1; i < result.length; i += 1) {
      expect(pointDistance(result[i - 1], result[i])).toBeLessThanOrEqual(0.1 + 1e-12);
      expect(result[i].x).toBeGreaterThan(result[i - 1].x);
    }
    // 小于 maxStep 的跳变不插值
    const diagonal = appendStrokePoint([{ x: 0, y: 0 }], { x: 0.3, y: 0.4 }, { maxStep: 20 });
    expect(diagonal).toHaveLength(2);
    expect(diagonal[1]).toEqual({ x: 0.3, y: 0.4 });
  });

  it('clamps appended and interpolated points to the board', () => {
    const result = appendStrokePoint([{ x: 0.9, y: 0 }], { x: 5, y: 0 }, { maxStep: 0.05 });
    expect(result[result.length - 1]).toEqual({ x: 1, y: 0 });
    for (const p of result) expect(p.x).toBeLessThanOrEqual(1);
  });

  it('stops growing once maxPoints is reached', () => {
    let points: Point[] = [];
    for (let i = 0; i < 20; i += 1) {
      points = appendStrokePoint(points, { x: i * 0.05, y: 0 }, { maxPoints: 5, maxStep: 10 });
    }
    expect(points).toHaveLength(5);
    const copy = appendStrokePoint(points, { x: -0.8, y: 0.8 }, { maxPoints: 5 });
    expect(copy).toEqual(points);
    expect(copy).not.toBe(points);
  });

  it('falls back to appending the endpoint when interpolation would overflow capacity', () => {
    const start = [
      { x: 0, y: 0 },
      { x: 0.05, y: 0 },
    ];
    const result = appendStrokePoint(start, { x: 0.95, y: 0 }, { maxStep: 0.1, maxPoints: 4 });
    expect(result).toHaveLength(3);
    expect(result[2]).toEqual({ x: 0.95, y: 0 });
  });
});

describe('densifyStroke', () => {
  it('returns empty and single-point inputs unchanged in shape', () => {
    expect(densifyStroke([])).toEqual([]);
    expect(densifyStroke([{ x: 0.2, y: 0.3 }])).toEqual([{ x: 0.2, y: 0.3 }]);
  });

  it('leaves already-short segments untouched', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.05, y: 0 },
      { x: 0.05, y: 0.05 },
    ];
    expect(densifyStroke(points, 0.1)).toEqual(points);
  });

  it('inserts evenly spaced points on long segments', () => {
    const result = densifyStroke(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0 },
      ],
      0.1,
    );
    expect(result).toHaveLength(6);
    for (let i = 1; i < result.length; i += 1) {
      expect(pointDistance(result[i - 1], result[i])).toBeCloseTo(0.1, 10);
    }
  });

  it('keeps both endpoints when under the point cap', () => {
    const result = densifyStroke(
      [
        { x: 0, y: 0 },
        { x: 0.3, y: 0 },
        { x: 0.3, y: 0.3 },
      ],
      0.1,
    );
    expect(result[0]).toEqual({ x: 0, y: 0 });
    expect(result[result.length - 1]).toEqual({ x: 0.3, y: 0.3 });
    for (let i = 1; i < result.length; i += 1) {
      expect(pointDistance(result[i - 1], result[i])).toBeLessThanOrEqual(0.1 + 1e-12);
    }
  });

  it('never exceeds maxPoints', () => {
    const result = densifyStroke(
      [
        { x: -1, y: -1 },
        { x: 1, y: -1 },
        { x: 1, y: 1 },
      ],
      0.01,
      25,
    );
    expect(result.length).toBeLessThanOrEqual(25);
    expect(result.length).toBeGreaterThan(1);
  });

  it('does not interpolate when maxStep is zero or negative', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.9, y: 0 },
    ];
    expect(densifyStroke(points, 0)).toEqual(points);
    expect(densifyStroke(points, -1)).toEqual(points);
  });
});

describe('simplifyStroke and strokeLength', () => {
  it('handles empty, single and two-point inputs', () => {
    expect(simplifyStroke([])).toEqual([]);
    expect(simplifyStroke([{ x: 0.1, y: 0.1 }])).toEqual([{ x: 0.1, y: 0.1 }]);
    expect(
      simplifyStroke(
        [
          { x: 0.1, y: 0.1 },
          { x: 0.2, y: 0.2 },
        ],
        0.5,
      ),
    ).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ]);
  });

  it('drops interior points closer than minDistance while keeping endpoints', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.02, y: 0 },
      { x: 0.04, y: 0 },
      { x: 0.3, y: 0 },
      { x: 0.6, y: 0 },
    ];
    const result = simplifyStroke(points, 0.1);
    expect(result).toEqual([
      { x: 0, y: 0 },
      { x: 0.3, y: 0 },
      { x: 0.6, y: 0 },
    ]);
  });

  it('replaces the last interior point with the endpoint when they are too close', () => {
    const result = simplifyStroke(
      [
        { x: 0, y: 0 },
        { x: 0.2, y: 0 },
        { x: 0.23, y: 0 },
      ],
      0.1,
    );
    expect(result).toEqual([
      { x: 0, y: 0 },
      { x: 0.23, y: 0 },
    ]);
  });

  it('keeps every point when threshold is zero', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.01, y: 0 },
      { x: 0.02, y: 0 },
    ];
    expect(simplifyStroke(points, 0)).toEqual(points);
    expect(simplifyStroke(points, -1)).toEqual(points);
  });

  it('returns fresh point objects and is deterministic', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 },
      { x: 0.2, y: 0 },
    ];
    const a = simplifyStroke(points, 0.05);
    const b = simplifyStroke(points, 0.05);
    expect(a).toEqual(b);
    expect(a[0]).not.toBe(points[0]);
    expect(a).not.toBe(b);
  });

  it('measures polyline length', () => {
    expect(strokeLength([])).toBe(0);
    expect(strokeLength([{ x: 0.2, y: 0.2 }])).toBe(0);
    expect(
      strokeLength([
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ]),
    ).toBeCloseTo(5, 12);
    expect(
      strokeLength([
        { x: 0, y: 0 },
        { x: 0.3, y: 0.4 },
        { x: 0.6, y: 0.8 },
      ]),
    ).toBeCloseTo(1, 12);
  });
});

describe('strokes and document stack', () => {
  it('creates a clamped, simplified and capped stroke', () => {
    const points: Point[] = [];
    for (let i = 0; i < MAX_STROKE_POINTS + 50; i += 1) {
      points.push({ x: i * 0.001, y: 0 });
    }
    points.push({ x: 9, y: -9 });
    const stroke = createStroke(
      { color: PALETTE[2].hex, size: 'thick', tool: 'pen', mode: 'kaleido' },
      [{ x: -5, y: 0 }, ...points],
    );
    expect(stroke.color).toBe(PALETTE[2].hex);
    expect(stroke.size).toBe('thick');
    expect(stroke.tool).toBe('pen');
    expect(stroke.mode).toBe('kaleido');
    expect(stroke.points.length).toBeLessThanOrEqual(MAX_STROKE_POINTS);
    for (const p of stroke.points) {
      expect(p.x).toBeGreaterThanOrEqual(-1);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(-1);
      expect(p.y).toBeLessThanOrEqual(1);
    }
    expect(stroke.points[0].x).toBe(-1);
  });

  it('keeps a single point (dot) and tolerates empty input', () => {
    const dot = createStroke({ color: DEFAULT_COLOR, size: 'thin', tool: 'pen', mode: 'quad' }, [
      { x: 0.25, y: -0.5 },
    ]);
    expect(dot.points).toEqual([{ x: 0.25, y: -0.5 }]);
    const empty = createStroke(
      { color: DEFAULT_COLOR, size: 'thin', tool: 'pen', mode: 'quad' },
      [],
    );
    expect(empty.points).toEqual([]);
  });

  it('creates a bounded document and reports undo/redo availability', () => {
    const many = Array.from({ length: MAX_CANVAS_STROKES + 10 }, (_, i) =>
      flatStroke(DEFAULT_COLOR, (i % 10) * 0.05),
    );
    const doc = createDocument(many);
    expect(doc.strokes).toHaveLength(MAX_CANVAS_STROKES);
    expect(doc.strokes[0]).toBe(many[10]);
    expect(doc.redo).toEqual([]);
    expect(canUndo(doc)).toBe(true);
    expect(canRedo(doc)).toBe(false);
    expect(canUndo(createDocument())).toBe(false);
  });

  it('commits strokes, clears redo and drops the oldest when full', () => {
    const a = flatStroke();
    const b = flatStroke();
    const doc = commitStroke(createDocument(), a);
    expect(doc.strokes).toEqual([a]);
    const undone = undoDocument(doc);
    expect(canRedo(undone)).toBe(true);
    const redoCleared = commitStroke(undone, b);
    expect(redoCleared.strokes).toEqual([b]);
    expect(redoCleared.redo).toEqual([]);

    let full = createDocument();
    for (let i = 0; i < MAX_CANVAS_STROKES; i += 1) full = commitStroke(full, flatStroke());
    expect(full.strokes).toHaveLength(MAX_CANVAS_STROKES);
    const newest = flatStroke(PALETTE[4].hex, 0.9);
    const overflowed = commitStroke(full, newest);
    expect(overflowed.strokes).toHaveLength(MAX_CANVAS_STROKES);
    expect(overflowed.strokes[overflowed.strokes.length - 1]).toBe(newest);
    expect(overflowed.strokes[0]).toBe(full.strokes[1]);
  });

  it('ignores empty strokes when committing', () => {
    const doc = createDocument([flatStroke()]);
    const undone = undoDocument(doc);
    const result = commitStroke(undone, makeStroke({ points: [] }));
    expect(result).toBe(undone);
    expect(result.redo).toHaveLength(1);
    expect(result.strokes).toHaveLength(0);
  });

  it('undoes and redoes multiple steps in LIFO order without mutating inputs', () => {
    const strokes = [
      flatStroke(DEFAULT_COLOR, 0.1),
      flatStroke(DEFAULT_COLOR, 0.2),
      flatStroke(DEFAULT_COLOR, 0.3),
    ];
    let doc: SymmetryDocument = createDocument(strokes);
    const snapshot = doc.strokes.slice();

    doc = undoDocument(doc);
    expect(doc.strokes).toHaveLength(2);
    expect(doc.redo).toEqual([strokes[2]]);
    doc = undoDocument(doc);
    expect(doc.strokes).toHaveLength(1);
    expect(doc.redo).toEqual([strokes[2], strokes[1]]);
    doc = undoDocument(doc);
    expect(doc.strokes).toEqual([]);
    expect(doc.redo).toEqual([strokes[2], strokes[1], strokes[0]]);
    const empty = doc;
    expect(undoDocument(doc)).toBe(empty);

    doc = redoDocument(doc);
    expect(doc.strokes).toEqual([strokes[0]]);
    expect(doc.redo).toEqual([strokes[2], strokes[1]]);
    doc = redoDocument(doc);
    expect(doc.strokes).toEqual([strokes[0], strokes[1]]);
    expect(doc.redo).toEqual([strokes[2]]);
    doc = redoDocument(doc);
    expect(doc.strokes).toEqual(strokes);
    expect(doc.redo).toEqual([]);
    const atEnd = doc;
    expect(redoDocument(doc)).toBe(atEnd);
    expect(snapshot).toEqual(strokes);
  });

  it('clears strokes and history', () => {
    const cleared = clearDocument();
    expect(cleared).toEqual({ strokes: [], redo: [] });
    expect(canUndo(cleared)).toBe(false);
    expect(canRedo(cleared)).toBe(false);
    const other = clearDocument();
    expect(other).not.toBe(cleared);
  });
});

describe('scores and stats', () => {
  it('scores ink strokes by copies and length while erasers score zero', () => {
    const dot = makeStroke({ mode: 'mirror-x', points: [{ x: 0, y: 0 }] });
    expect(strokeScore(dot)).toBe(2 * STROKE_BASE_SCORE);
    const line = flatStroke(DEFAULT_COLOR, 0.6);
    expect(strokeScore(line)).toBe(2 * STROKE_BASE_SCORE + 3);
    const long = flatStroke(DEFAULT_COLOR, 10);
    expect(strokeScore(long)).toBe(2 * STROKE_BASE_SCORE + STROKE_LENGTH_BONUS_CAP);
    const kaleido = makeStroke({ mode: 'kaleido', points: [{ x: 0, y: 0 }] });
    expect(strokeScore(kaleido)).toBe(16 * STROKE_BASE_SCORE);
    const snowflake = makeStroke({ mode: 'snowflake', points: [{ x: 0, y: 0 }] });
    expect(strokeScore(snowflake)).toBe(12 * STROKE_BASE_SCORE);
    const eraser = makeStroke({
      tool: 'eraser',
      mode: 'kaleido',
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    expect(strokeScore(eraser)).toBe(0);
  });

  it('sums artwork score deterministically', () => {
    const strokes = [
      flatStroke(DEFAULT_COLOR, 0.4),
      makeStroke({ mode: 'kaleido', points: [{ x: 0, y: 0 }] }),
      makeStroke({
        tool: 'eraser',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
      }),
    ];
    expect(artworkScore(strokes)).toBe(strokeScore(strokes[0]) + strokeScore(strokes[1]));
    expect(artworkScore([])).toBe(0);
  });

  it('accumulates stroke stats immutably', () => {
    const base = createDefaultStats();
    expect(base).toEqual({
      totalScore: 0,
      totalStrokes: 0,
      totalClears: 0,
      bestArtScore: 0,
      modeStrokes: { 'mirror-x': 0, 'mirror-y': 0, quad: 0, snowflake: 0, kaleido: 0 },
    });
    const stroke = flatStroke(DEFAULT_COLOR, 0.4);
    const once = recordStroke(base, stroke);
    expect(once.totalScore).toBe(strokeScore(stroke));
    expect(once.totalStrokes).toBe(1);
    expect(once.modeStrokes['mirror-x']).toBe(1);
    expect(base.totalStrokes).toBe(0);
    const twice = recordStroke(once, makeStroke({ mode: 'kaleido', points: [{ x: 0, y: 0 }] }));
    expect(twice.totalStrokes).toBe(2);
    expect(twice.totalScore).toBe(strokeScore(stroke) + 160);
    expect(twice.modeStrokes.kaleido).toBe(1);
    expect(twice.modeStrokes['mirror-x']).toBe(1);
    expect(once.modeStrokes.kaleido).toBe(0);
    const withEraser = recordStroke(
      twice,
      makeStroke({ tool: 'eraser', points: [{ x: 0, y: 0 }] }),
    );
    expect(withEraser.totalStrokes).toBe(3);
    expect(withEraser.totalScore).toBe(twice.totalScore);
    expect(withEraser.modeStrokes['mirror-x']).toBe(2);
  });

  it('records clears and keeps the best artwork score', () => {
    const base = createDefaultStats();
    const first = recordClear(base, 120);
    expect(first.totalClears).toBe(1);
    expect(first.bestArtScore).toBe(120);
    expect(base.totalClears).toBe(0);
    const second = recordClear(first, 80);
    expect(second.totalClears).toBe(2);
    expect(second.bestArtScore).toBe(120);
    const third = recordClear(second, 300);
    expect(third.bestArtScore).toBe(300);
    expect(recordClear(first, -50).bestArtScore).toBe(120);
    expect(recordClear(first, Number.NaN).bestArtScore).toBe(120);
    expect(recordClear(first, 99.9).bestArtScore).toBe(120);
    expect(recordClear(base, 99.9).bestArtScore).toBe(99);
  });

  it('sanitizes stats from corrupt or partial data', () => {
    const zero = createDefaultStats();
    expect(sanitizeStats(null)).toEqual(zero);
    expect(sanitizeStats('bad')).toEqual(zero);
    expect(sanitizeStats([])).toEqual(zero);
    expect(sanitizeStats({ totalScore: 'x', totalStrokes: null })).toEqual(zero);
    expect(
      sanitizeStats({
        totalScore: -100,
        totalStrokes: 12.9,
        totalClears: Number.POSITIVE_INFINITY,
        bestArtScore: Number.NaN,
        modeStrokes: { quad: 3.8, kaleido: -2, snowflake: 'x' },
      }),
    ).toEqual({
      totalScore: 0,
      totalStrokes: 12,
      totalClears: 0,
      bestArtScore: 0,
      modeStrokes: { 'mirror-x': 0, 'mirror-y': 0, quad: 3, snowflake: 0, kaleido: 0 },
    });
    expect(sanitizeStats({ totalScore: 1e300 }).totalScore).toBe(MAX_STAT_VALUE);
    expect(sanitizeStats({ modeStrokes: 'oops' }).modeStrokes).toEqual(zero.modeStrokes);
    const cleaned = sanitizeStats({
      totalScore: 500,
      bestArtScore: 200,
      modeStrokes: { kaleido: 4 },
    });
    expect(cleaned).toEqual({
      totalScore: 500,
      totalStrokes: 0,
      totalClears: 0,
      bestArtScore: 200,
      modeStrokes: { 'mirror-x': 0, 'mirror-y': 0, quad: 0, snowflake: 0, kaleido: 4 },
    });
  });

  it('caps accumulated stats at the maximum value', () => {
    const nearMax = {
      ...createDefaultStats(),
      totalScore: MAX_STAT_VALUE - 1,
      totalStrokes: MAX_STAT_VALUE - 1,
    };
    const next = recordStroke(nearMax, flatStroke(DEFAULT_COLOR, 0.5));
    expect(next.totalScore).toBe(MAX_STAT_VALUE);
    expect(next.totalStrokes).toBe(MAX_STAT_VALUE);
    const cleared = recordClear({ ...createDefaultStats(), totalClears: MAX_STAT_VALUE }, 10);
    expect(cleared.totalClears).toBe(MAX_STAT_VALUE);
  });
});

describe('persistence encoding and budget planning', () => {
  it('rounds and clamps persisted coordinates', () => {
    expect(roundBoardCoord(0.12345)).toBe(0.123);
    expect(roundBoardCoord(0.98765)).toBe(0.988);
    expect(roundBoardCoord(5)).toBe(1);
    expect(roundBoardCoord(-5)).toBe(-1);
    expect(roundBoardCoord(Number.NaN)).toBe(0);
    expect(Object.is(roundBoardCoord(-0.0001), 0)).toBe(true);
  });

  it('encodes a stroke into a compact structure with flat rounded points', () => {
    const stroke = makeStroke({
      color: PALETTE[1].hex,
      size: 'thin',
      tool: 'eraser',
      mode: 'snowflake',
      points: [
        { x: 0.12345, y: -0.98765 },
        { x: 0.5, y: 0.5 },
      ],
    });
    const encoded = encodeStroke(stroke);
    expect(encoded).toEqual({
      c: PALETTE[1].hex,
      s: 'thin',
      t: 'eraser',
      m: 'snowflake',
      p: [0.123, -0.988, 0.5, 0.5],
    });
    expect(encoded.p.every((value) => typeof value === 'number')).toBe(true);
  });

  it('serializes artwork with version and skips empty strokes', () => {
    const payload = serializeArtwork([flatStroke(PALETTE[2].hex, 0.2), makeStroke({ points: [] })]);
    expect(payload.v).toBe(ARTWORK_VERSION);
    expect(payload.strokes).toHaveLength(1);
    expect(payload.strokes[0].c).toBe(PALETTE[2].hex);
  });

  it('keeps every stroke when the budget is sufficient', () => {
    const strokes = [
      flatStroke(PALETTE[0].hex, 0.1),
      flatStroke(PALETTE[1].hex, 0.2),
      flatStroke(PALETTE[2].hex, 0.3),
    ];
    const plan = planPersistence(strokes);
    expect(plan.dropped).toBe(0);
    expect(plan.strokes).toEqual(strokes);
    expect(plan.payload.v).toBe(ARTWORK_VERSION);
    expect(plan.payload.strokes).toHaveLength(3);
    expect(JSON.stringify(plan.payload).length).toBeLessThanOrEqual(MAX_PERSISTED_CHARS);
  });

  it('drops the oldest strokes to stay within a tight budget', () => {
    const strokes = Array.from({ length: 10 }, (_, i) =>
      flatStroke(PALETTE[i % PALETTE.length].hex, 0.1 + i * 0.05),
    );
    const singleSizes = strokes.map((stroke) => JSON.stringify(encodeStroke(stroke)).length);
    const budget = 40 + singleSizes[9] + singleSizes[8] + singleSizes[7] + 3;
    const plan = planPersistence(strokes, budget);
    expect(plan.dropped).toBeGreaterThan(0);
    expect(plan.strokes.length).toBeLessThan(10);
    const serialized = JSON.stringify(plan.payload);
    expect(serialized.length).toBeLessThanOrEqual(budget);
    // 保留的是最新的若干笔，且顺序不变
    expect(plan.strokes).toEqual(strokes.slice(strokes.length - plan.strokes.length));
    expect(plan.payload.strokes.map((s) => s.c)).toEqual(plan.strokes.map((s) => s.color));
    expect(plan.dropped).toBe(10 - plan.strokes.length);
  });

  it('never exceeds the default budget even with huge dense strokes', () => {
    const densePoints: Point[] = [];
    for (let i = 0; i < MAX_STROKE_POINTS; i += 1) {
      densePoints.push({ x: (i % 7) * 0.13 - 0.5, y: ((i * 3) % 11) * 0.08 - 0.4 });
    }
    const strokes = Array.from({ length: MAX_CANVAS_STROKES }, () =>
      makeStroke({ mode: 'kaleido', points: densePoints }),
    );
    const plan = planPersistence(strokes);
    expect(plan.dropped).toBeGreaterThan(0);
    expect(plan.strokes.length).toBeGreaterThan(0);
    expect(JSON.stringify(plan.payload).length).toBeLessThanOrEqual(MAX_PERSISTED_CHARS);
    expect(plan.strokes.length + plan.dropped).toBe(MAX_CANVAS_STROKES);
  });

  it('returns an empty payload for tiny budgets, empty input, or all-empty strokes', () => {
    const strokes = [flatStroke(), flatStroke()];
    expect(planPersistence(strokes, 10).strokes).toEqual([]);
    expect(planPersistence(strokes, 10).dropped).toBe(2);
    expect(planPersistence([], 1000)).toEqual({
      strokes: [],
      payload: { v: 1, strokes: [] },
      dropped: 0,
    });
    expect(planPersistence([makeStroke({ points: [] })], 1000).dropped).toBe(0);
    expect(planPersistence([makeStroke({ points: [] })], 1000).strokes).toEqual([]);
  });

  it('does not mutate the input strokes', () => {
    const strokes = [flatStroke()];
    const snapshot = JSON.stringify(strokes);
    planPersistence(strokes, 10);
    serializeArtwork(strokes);
    expect(JSON.stringify(strokes)).toBe(snapshot);
  });

  it('round-trips artwork through serialize + sanitize', () => {
    const strokes = [
      flatStroke(PALETTE[0].hex, 0.25),
      makeStroke({ color: PALETTE[3].hex, size: 'thick', mode: 'quad' }),
      makeStroke({ tool: 'eraser', mode: 'kaleido', color: PALETTE[7].hex }),
    ];
    const payload = JSON.parse(JSON.stringify(serializeArtwork(strokes)));
    const result = sanitizeArtwork(payload);
    expect(result.dropped).toBe(0);
    expect(result.trimmed).toBe(false);
    expect(result.strokes).toHaveLength(3);
    expect(result.strokes[0].color).toBe(PALETTE[0].hex);
    expect(result.strokes[0].points).toEqual([
      { x: 0, y: 0 },
      { x: 0.25, y: 0 },
    ]);
    expect(result.strokes[1].mode).toBe('quad');
    expect(result.strokes[1].size).toBe('thick');
    expect(result.strokes[2].tool).toBe('eraser');
    expect(result.strokes[2].mode).toBe('kaleido');
  });
});

describe('sanitizeArtwork', () => {
  it('returns an empty artwork for invalid top-level shapes or wrong versions', () => {
    expect(sanitizeArtwork(null)).toEqual({ strokes: [], dropped: 0, trimmed: false });
    expect(sanitizeArtwork('garbage')).toEqual({ strokes: [], dropped: 0, trimmed: false });
    expect(sanitizeArtwork(42)).toEqual({ strokes: [], dropped: 0, trimmed: false });
    expect(sanitizeArtwork([])).toEqual({ strokes: [], dropped: 0, trimmed: false });
    expect(sanitizeArtwork({})).toEqual({ strokes: [], dropped: 0, trimmed: false });
    expect(sanitizeArtwork({ v: 2, strokes: [] })).toEqual({
      strokes: [],
      dropped: 0,
      trimmed: false,
    });
    expect(sanitizeArtwork({ v: 1, strokes: 'nope' })).toEqual({
      strokes: [],
      dropped: 0,
      trimmed: false,
    });
  });

  it('drops malformed strokes and counts them while keeping valid ones', () => {
    const valid = encodeStroke(flatStroke(PALETTE[2].hex, 0.3));
    const raw = {
      v: 1,
      strokes: [
        valid,
        null,
        'stroke',
        [],
        { ...valid, c: '#ffffff' },
        { ...valid, c: 'red' },
        { ...valid, s: 'huge' },
        { ...valid, t: 'spray' },
        { ...valid, m: 'spiral' },
        { ...valid, p: [] },
        { ...valid, p: [0.1] },
        { ...valid, p: [0.1, 0.2, 0.3] },
        { ...valid, p: [0.1, 'x'] },
        { ...valid, p: [0.1, Number.NaN] },
        { ...valid, p: [0.1, null] },
        { ...valid, p: 'flat' },
      ],
    };
    const result = sanitizeArtwork(raw);
    expect(result.strokes).toHaveLength(1);
    expect(result.dropped).toBe(15);
    expect(result.trimmed).toBe(false);
    expect(result.strokes[0].points).toEqual([
      { x: 0, y: 0 },
      { x: 0.3, y: 0 },
    ]);
  });

  it('clamps out-of-range coordinates and truncates excess points', () => {
    const points: number[] = [];
    for (let i = 0; i < MAX_STROKE_POINTS + 20; i += 1) {
      points.push(5, -5);
    }
    const result = sanitizeArtwork({
      v: 1,
      strokes: [{ c: PALETTE[0].hex, s: 'medium', t: 'pen', m: 'mirror-y', p: points }],
    });
    expect(result.strokes).toHaveLength(1);
    expect(result.strokes[0].points).toHaveLength(MAX_STROKE_POINTS);
    expect(result.strokes[0].points[0]).toEqual({ x: 1, y: -1 });
  });

  it('trims the oldest strokes beyond the canvas cap', () => {
    const strokes: unknown[] = [];
    for (let i = 0; i < MAX_CANVAS_STROKES + 5; i += 1) {
      strokes.push({
        c: PALETTE[i % PALETTE.length].hex,
        s: 'medium',
        t: 'pen',
        m: 'mirror-x',
        p: [0, 0, 0.005 * (i + 1), 0],
      });
    }
    const result = sanitizeArtwork({ v: 1, strokes });
    expect(result.dropped).toBe(0);
    expect(result.trimmed).toBe(true);
    expect(result.strokes).toHaveLength(MAX_CANVAS_STROKES);
    // 保留最新的 MAX_CANVAS_STROKES 笔：第一笔来自原数组下标 5
    expect(result.strokes[0].points[1].x).toBeCloseTo(0.03, 5);
    expect(result.strokes[result.strokes.length - 1].points[1].x).toBeCloseTo(
      0.005 * (MAX_CANVAS_STROKES + 5),
      5,
    );
  });

  it('marks trimmed when budget trimming removed strokes', () => {
    const strokes: unknown[] = [];
    for (let i = 0; i < 120; i += 1) {
      const p: number[] = [];
      for (let j = 0; j < 250; j += 1) {
        p.push(j % 2 === 0 ? 0.123 : 0.456, j % 2 === 0 ? 0.456 : 0.123);
      }
      strokes.push({ c: PALETTE[i % PALETTE.length].hex, s: 'thick', t: 'pen', m: 'kaleido', p });
    }
    const result = sanitizeArtwork({ v: 1, strokes });
    expect(result.dropped).toBe(0);
    expect(result.trimmed).toBe(true);
    expect(result.strokes.length).toBeLessThan(120);
    expect(JSON.stringify(serializeArtwork(result.strokes)).length).toBeLessThanOrEqual(
      MAX_PERSISTED_CHARS,
    );
  });
});

describe('exportFilename', () => {
  it('formats a local timestamp down to the second', () => {
    expect(exportFilename(new Date(2026, 11, 18, 9, 5, 7))).toBe(
      'symmetry-draw-20261218-090507.png',
    );
    expect(exportFilename(new Date(2030, 0, 2, 23, 59, 59))).toBe(
      'symmetry-draw-20300102-235959.png',
    );
  });

  it('falls back for invalid dates', () => {
    expect(exportFilename(new Date(Number.NaN))).toBe('symmetry-draw.png');
  });
});
