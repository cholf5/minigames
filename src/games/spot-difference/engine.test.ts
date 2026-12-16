import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROGRESS,
  LEVELS,
  LEVEL_IDS,
  PENALTY_MS,
  SpotDifferenceEngine,
  TOUCH_HIT_TOLERANCE,
  findFoundAt,
  findUnfoundAt,
  formatTime,
  getBest,
  getLevel,
  isLevelId,
  levelIndexById,
  markRadius,
  patchShapes,
  recordClear,
  sanitizeProgress,
  type DifferenceDef,
  type SceneShape,
  type SpotLevel,
} from './engine';

function engineFor(index = 0, options: { hintLimit?: number; penaltyMs?: number } = {}) {
  return new SpotDifferenceEngine({ levelId: LEVELS[index]!.id, ...options });
}

function tap(engine: SpotDifferenceEngine, difference: DifferenceDef, now: number, tolerance = 1) {
  return engine.tapScene(difference.x, difference.y, now, tolerance);
}

function collectKinds() {
  const kinds = new Set<string>();
  for (const level of LEVELS) {
    for (const difference of level.differences) kinds.add(difference.patch.kind);
  }
  return kinds;
}

describe('spot-difference level catalogue', () => {
  it('defines five original levels in order', () => {
    expect(LEVELS.map((level) => level.id)).toEqual([...LEVEL_IDS]);
    expect(LEVELS.map((level) => level.name)).toEqual([
      '森林小屋',
      '海底世界',
      '太空站',
      '城市夜景',
      '阳光农场',
    ]);
    expect(new Set(LEVELS.map((level) => level.name)).size).toBe(LEVELS.length);
  });

  it('unlocks through helpers', () => {
    expect(isLevelId('forest-cabin')).toBe(true);
    expect(isLevelId('undersea')).toBe(true);
    expect(isLevelId('lava-tube')).toBe(false);
    expect(isLevelId(null)).toBe(false);
    expect(isLevelId(3)).toBe(false);
    expect(levelIndexById('farm')).toBe(4);
    expect(levelIndexById('nope')).toBe(-1);
    expect(getLevel('space-station').name).toBe('太空站');
    expect(() => getLevel('nope' as never)).toThrow(/Unknown level/);
  });

  it('gives every level a scene, gradient, hints and 5–8 differences', () => {
    for (const level of LEVELS) {
      expect(level.tagline.trim().length).toBeGreaterThan(0);
      expect(level.hintLimit).toBeGreaterThanOrEqual(2);
      expect(level.hintLimit).toBeLessThanOrEqual(3);
      expect(level.background.length).toBeGreaterThanOrEqual(2);
      for (const stop of level.background) {
        expect(stop.offset).toBeGreaterThanOrEqual(0);
        expect(stop.offset).toBeLessThanOrEqual(1);
        expect(stop.color).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(level.objects.length).toBeGreaterThanOrEqual(10);
      expect(level.differences.length).toBeGreaterThanOrEqual(5);
      expect(level.differences.length).toBeLessThanOrEqual(8);
    }
  });

  it('keeps differences non-decreasing in count as levels progress', () => {
    const counts = LEVELS.map((level) => level.differences.length);
    expect(counts).toEqual([5, 6, 7, 7, 8]);
    expect(counts).toEqual([...counts].sort((left, right) => left - right));
  });

  it('uses all five difference kinds across the catalogue', () => {
    expect([...collectKinds()].sort()).toEqual(['add', 'hide', 'move', 'recolor', 'scale']);
  });

  it('has unique object ids and unique difference ids inside each level', () => {
    for (const level of LEVELS) {
      const objectIds = level.objects.map((object) => object.id);
      expect(new Set(objectIds).size).toBe(objectIds.length);
      const differenceIds = level.differences.map((difference) => difference.id);
      expect(new Set(differenceIds).size).toBe(differenceIds.length);
    }
  });

  it('points every difference at a real object (except additions)', () => {
    for (const level of LEVELS) {
      const objects = new Map(level.objects.map((object) => [object.id, object]));
      const targets = new Set<string>();
      for (const difference of level.differences) {
        expect(difference.label.trim().length).toBeGreaterThan(0);
        expect(difference.radius).toBeGreaterThan(0);
        expect(difference.x).toBeGreaterThanOrEqual(0);
        expect(difference.x).toBeLessThanOrEqual(800);
        expect(difference.y).toBeGreaterThanOrEqual(0);
        expect(difference.y).toBeLessThanOrEqual(600);

        if (difference.patch.kind === 'add') {
          expect(difference.targetId).toBe('');
          expect(difference.patch.shapes.length).toBeGreaterThan(0);
          continue;
        }

        expect(difference.targetId).not.toBe('');
        const target = objects.get(difference.targetId);
        expect(target).toBeDefined();
        expect(targets.has(difference.targetId)).toBe(false);
        targets.add(difference.targetId);

        if (difference.patch.kind === 'recolor') {
          const fills = Object.keys(difference.patch.fills ?? {});
          const strokes = Object.keys(difference.patch.strokes ?? {});
          expect(fills.length + strokes.length).toBeGreaterThan(0);
          for (const key of [...fills, ...strokes]) {
            const index = Number(key);
            expect(Number.isInteger(index)).toBe(true);
            expect(index).toBeGreaterThanOrEqual(0);
            expect(index).toBeLessThan(target!.shapes.length);
          }
        }
        if (difference.patch.kind === 'move') {
          expect(Number.isFinite(difference.patch.dx)).toBe(true);
          expect(Number.isFinite(difference.patch.dy)).toBe(true);
          expect(Math.hypot(difference.patch.dx, difference.patch.dy)).toBeGreaterThan(0);
        }
        if (difference.patch.kind === 'scale') {
          expect(difference.patch.factor).toBeGreaterThan(0);
          expect(difference.patch.factor).not.toBe(1);
        }
      }
    }
  });

  it('computes a positive, readable mark radius', () => {
    for (const level of LEVELS) {
      for (const difference of level.differences) {
        expect(markRadius(difference)).toBeGreaterThanOrEqual(20);
        expect(markRadius(difference)).toBeLessThanOrEqual(difference.radius);
      }
    }
  });
});

describe('recolor patches', () => {
  it('replaces only the selected fill and stroke indexes', () => {
    const level = LEVELS[0]!;
    const difference = level.differences.find((entry) => entry.id === 'forest-sun')!;
    const target = level.objects.find((object) => object.id === 'sun')!;
    const patched = patchShapes(target.shapes, difference.patch);
    expect(patched).not.toBe(target.shapes);
    expect(patched).toHaveLength(target.shapes.length);
    expect((patched[1] as SceneShape & { fill?: string }).fill).toBe('#ff9f43');
    expect((patched[0] as SceneShape & { fill?: string }).fill).toBe(
      (target.shapes[0] as SceneShape & { fill?: string }).fill,
    );
    expect((patched[0] as SceneShape & { fill?: string }).fill).not.toBe('#ff9f43');
  });

  it('leaves shapes untouched for non-recolor patches', () => {
    const shapes: readonly SceneShape[] = [{ kind: 'circle', cx: 1, cy: 2, r: 3, fill: '#fff' }];
    expect(patchShapes(shapes, { kind: 'hide' })).toBe(shapes);
    expect(patchShapes(shapes, undefined)).toBe(shapes);
  });
});

describe('hit testing', () => {
  it('hits the centre, the boundary, and misses just outside', () => {
    const level = LEVELS[0]!;
    const sun = level.differences.find((entry) => entry.id === 'forest-sun')!;
    const empty = new Set<string>();

    expect(findUnfoundAt(level, sun.x, sun.y, empty)).toBe(sun);
    expect(findUnfoundAt(level, sun.x + sun.radius, sun.y, empty)).toBe(sun);
    expect(findUnfoundAt(level, sun.x + sun.radius + 0.5, sun.y, empty)).toBeNull();
  });

  it('widens the hit area on touch with a tolerance scale', () => {
    const level = LEVELS[0]!;
    const sun = level.differences.find((entry) => entry.id === 'forest-sun')!;
    const empty = new Set<string>();
    const edge = sun.x + sun.radius * 1.2;

    expect(findUnfoundAt(level, edge, sun.y, empty, 1)).toBeNull();
    expect(findUnfoundAt(level, edge, sun.y, empty, TOUCH_HIT_TOLERANCE)).toBe(sun);
  });

  it('ignores already found differences and picks the nearest target', () => {
    const base = LEVELS[0]!;
    const first = base.differences[0]!;
    const second = base.differences[1]!;
    const custom: SpotLevel = {
      ...base,
      differences: [
        { ...first, id: 'a', x: 100, y: 100, radius: 50 },
        { ...second, id: 'b', x: 140, y: 100, radius: 50 },
      ],
    };

    expect(findUnfoundAt(custom, 125, 100, new Set())?.id).toBe('b');
    expect(findUnfoundAt(custom, 125, 100, new Set(['b']))?.id).toBe('a');
    expect(findUnfoundAt(custom, 125, 100, new Set(['a', 'b']))).toBeNull();
    expect(findFoundAt(custom, 125, 100, new Set(['b']))?.id).toBe('b');
    expect(findFoundAt(custom, 125, 100, new Set())).toBeNull();
  });
});

describe('SpotDifferenceEngine taps', () => {
  it('starts the clock on the first tap, hit or miss', () => {
    const engine = engineFor();
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(1000)).toBe(0);

    const result = tap(engine, engine.level.differences[0]!, 1000);
    expect(result.outcome).toBe('hit');
    expect(engine.startedAt).toBe(1000);
    expect(engine.elapsed(1500)).toBe(500);
  });

  it('marks a found difference once and does not penalise repeats', () => {
    const engine = engineFor();
    const first = engine.level.differences[0]!;

    expect(tap(engine, first, 1000).outcome).toBe('hit');
    const duplicate = tap(engine, first, 1200);
    expect(duplicate.outcome).toBe('duplicate');
    expect(duplicate.difference?.id).toBe(first.id);
    expect(engine.foundCount).toBe(1);
    expect(engine.mistakes).toBe(0);
    expect(engine.penaltyTotalMs).toBe(0);
    expect(engine.elapsed(1200)).toBe(200);
  });

  it('penalises wrong taps with extra added time and a mistake counter', () => {
    const engine = engineFor(0, { penaltyMs: 2500 });
    const hit = tap(engine, engine.level.differences[0]!, 1000);
    expect(hit.foundCount).toBe(1);

    const miss = engine.tapScene(10, 10, 1500);
    expect(miss.outcome).toBe('miss');
    expect(miss.mistakes).toBe(1);
    expect(miss.penaltyTotalMs).toBe(2500);
    expect(engine.elapsed(1500)).toBe(3000);

    engine.tapScene(20, 20, 2000);
    expect(engine.mistakes).toBe(2);
    expect(engine.penaltyTotalMs).toBe(5000);
    expect(engine.elapsed(2000)).toBe(6000);
  });

  it('uses the default penalty when no override is provided', () => {
    const engine = engineFor();
    tap(engine, engine.level.differences[0]!, 1000);
    engine.tapScene(5, 5, 1100);
    expect(engine.penaltyTotalMs).toBe(PENALTY_MS);
  });

  it('reports remaining differences and completes the level', () => {
    const engine = engineFor();
    const differences = engine.level.differences;
    let result = tap(engine, differences[0]!, 1000);
    expect(result.remaining).toBe(differences.length - 1);
    expect(result.won).toBe(false);

    differences.slice(1).forEach((difference, index) => {
      result = tap(engine, difference, 2000 + index * 100);
    });

    expect(result.outcome).toBe('hit');
    expect(result.won).toBe(true);
    expect(result.remaining).toBe(0);
    expect(engine.status).toBe('won');
    expect(engine.isComplete).toBe(true);
    expect(engine.progressRatio).toBe(1);
    expect(engine.endedAt).toBe(2000 + (differences.length - 2) * 100);
  });

  it('freezes the clock once complete and ignores later taps', () => {
    const engine = engineFor();
    const differences = engine.level.differences;
    differences.forEach((difference, index) => tap(engine, difference, 1000 + index * 100));
    const frozen = engine.elapsed(999999);
    expect(frozen).toBe((differences.length - 1) * 100);

    const late = engine.tapScene(10, 10, 1_000_000);
    expect(late.outcome).toBe('ignored');
    expect(engine.mistakes).toBe(0);
    expect(engine.elapsed(1_000_000)).toBe(frozen);
    expect(engine.pause(1_000_000)).toBe(false);
  });

  it('freezes on pause, ignores clicks and excludes paused time', () => {
    const engine = engineFor();
    tap(engine, engine.level.differences[0]!, 1000);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.isPaused).toBe(true);
    expect(engine.elapsed(5000)).toBe(1000);

    const whilePaused = engine.tapScene(10, 10, 5000);
    expect(whilePaused.outcome).toBe('ignored');
    expect(engine.mistakes).toBe(0);

    expect(engine.resume(9000)).toBe(true);
    expect(engine.elapsed(10_000)).toBe(2000);
    expect(engine.pause(10_000)).toBe(true);
    expect(engine.resume(12_000)).toBe(true);
    expect(engine.elapsed(13_000)).toBe(3000);
  });

  it('does not start the clock when paused before the first tap', () => {
    const engine = engineFor();
    engine.pause(1000);
    expect(engine.tapScene(10, 10, 2000).outcome).toBe('ignored');
    engine.resume(3000);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(4000)).toBe(0);
  });
});

describe('SpotDifferenceEngine hints', () => {
  it('returns an unfound difference, starts the clock and counts usage', () => {
    const engine = engineFor(0, { hintLimit: 2 });
    expect(engine.hintsLeft).toBe(2);
    const hint = engine.hint(3000);
    expect(hint?.id).toBe(engine.level.differences[0]!.id);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintsLeft).toBe(1);
    expect(engine.startedAt).toBe(3000);
    expect(engine.elapsed(3500)).toBe(500);
  });

  it('skips found differences and stops at the limit', () => {
    const engine = engineFor(0, { hintLimit: 3 });
    const differences = engine.level.differences;
    tap(engine, differences[0]!, 1000);
    // 提示不会替玩家标记差异，重复提示同一个未找到的位置。
    expect(engine.hint(1000)?.id).toBe(differences[1]!.id);
    expect(engine.hint(1000)?.id).toBe(differences[1]!.id);
    tap(engine, differences[1]!, 1000);
    expect(engine.hint(1000)?.id).toBe(differences[2]!.id);
    expect(engine.hint(1000)).toBeNull();
    expect(engine.hintsLeft).toBe(0);
  });

  it('refuses hints while paused or after completing', () => {
    const paused = engineFor(0, { hintLimit: 1 });
    paused.pause(1000);
    expect(paused.hint(2000)).toBeNull();
    expect(paused.hintsUsed).toBe(0);

    const finished = engineFor();
    finished.level.differences.forEach((difference, index) =>
      tap(finished, difference, 1000 + index * 100),
    );
    expect(finished.hint(5000)).toBeNull();
  });

  it('defaults the hint limit from the level', () => {
    expect(engineFor(4).hintLimit).toBe(LEVELS[4]!.hintLimit);
  });
});

describe('progress persistence', () => {
  it('falls back to defaults for corrupt values', () => {
    for (const value of [null, undefined, 42, 'nope', [], true]) {
      expect(sanitizeProgress(value)).toEqual({ unlocked: 1, best: {} });
    }
  });

  it('keeps valid best times and drops unknown or invalid levels', () => {
    const progress = sanitizeProgress({
      unlocked: 2.9,
      best: {
        'forest-cabin': { timeMs: 12_345.9, mistakes: 2.7 },
        undersea: { timeMs: -5, mistakes: 1 },
        'space-station': { timeMs: Number.NaN },
        'city-night': 'broken',
        'not-a-level': { timeMs: 1000, mistakes: 0 },
      },
    });
    expect(progress.unlocked).toBe(2);
    expect(progress.best).toEqual({
      'forest-cabin': { timeMs: 12_345, mistakes: 2 },
    });
  });

  it('sanitises missing or invalid mistake counters to zero', () => {
    const progress = sanitizeProgress({
      unlocked: 1,
      best: {
        'forest-cabin': { timeMs: 9000 },
        undersea: { timeMs: 8000, mistakes: -3 },
      },
    });
    expect(progress.best['forest-cabin']).toEqual({ timeMs: 9000, mistakes: 0 });
    expect(progress.best.undersea).toEqual({ timeMs: 8000, mistakes: 0 });
  });

  it('clamps the unlocked level and derives it from completed bests', () => {
    expect(sanitizeProgress({ unlocked: 99 }).unlocked).toBe(LEVELS.length);
    expect(sanitizeProgress({ unlocked: -4 }).unlocked).toBe(1);
    expect(sanitizeProgress({ unlocked: 'x' }).unlocked).toBe(1);
    expect(
      sanitizeProgress({ unlocked: 1, best: { 'space-station': { timeMs: 10, mistakes: 0 } } })
        .unlocked,
    ).toBe(4);
    expect(
      sanitizeProgress({ unlocked: 5, best: { farm: { timeMs: 10, mistakes: 0 } } }).unlocked,
    ).toBe(5);
  });

  it('records a first clear, a new record and a slower run', () => {
    const first = recordClear(DEFAULT_PROGRESS, 'forest-cabin', 30_000, 2);
    expect(first.cleared).toBe(true);
    expect(first.newBest).toBe(true);
    expect(first.previousMs).toBeNull();
    expect(first.bestMs).toBe(30_000);
    expect(first.nextLevelId).toBe('undersea');
    expect(first.progress.unlocked).toBe(2);
    expect(first.progress.best['forest-cabin']).toEqual({ timeMs: 30_000, mistakes: 2 });

    const slower = recordClear(first.progress, 'forest-cabin', 42_000, 5);
    expect(slower.newBest).toBe(false);
    expect(slower.previousMs).toBe(30_000);
    expect(slower.bestMs).toBe(30_000);
    expect(slower.progress.best['forest-cabin']).toEqual({ timeMs: 30_000, mistakes: 2 });

    const faster = recordClear(slower.progress, 'forest-cabin', 21_500, 1);
    expect(faster.newBest).toBe(true);
    expect(faster.bestMs).toBe(21_500);
    expect(faster.progress.best['forest-cabin']).toEqual({ timeMs: 21_500, mistakes: 1 });
  });

  it('unlocks the next level progressively and stops at the last', () => {
    const afterLast = recordClear({ unlocked: 4, best: {} }, 'city-night', 10_000, 0);
    expect(afterLast.progress.unlocked).toBe(5);
    expect(afterLast.nextLevelId).toBe('farm');

    const finished = recordClear(afterLast.progress, 'farm', 10_000, 0);
    expect(finished.nextLevelId).toBeNull();
    expect(finished.progress.unlocked).toBe(5);
  });

  it('ignores unknown levels and clamps negative times', () => {
    const unchanged = recordClear(DEFAULT_PROGRESS, 'lava-tube', 1000, 0);
    expect(unchanged.cleared).toBe(false);
    expect(unchanged.progress).toBe(DEFAULT_PROGRESS);

    const clamped = recordClear(DEFAULT_PROGRESS, 'forest-cabin', -500, -2);
    expect(clamped.progress.best['forest-cabin']).toEqual({ timeMs: 0, mistakes: 0 });
  });

  it('never unlocks beyond the catalogue', () => {
    const progress = recordClear({ unlocked: 5, best: {} }, 'forest-cabin', 10_000, 0);
    expect(progress.progress.unlocked).toBe(5);
  });

  it('returns a defensive copy of the best entry', () => {
    const progress = sanitizeProgress({
      unlocked: 1,
      best: { 'forest-cabin': { timeMs: 1234, mistakes: 1 } },
    });
    const best = getBest(progress, 'forest-cabin')!;
    best.timeMs = 0;
    expect(progress.best['forest-cabin']!.timeMs).toBe(1234);
    expect(getBest(progress, 'undersea')).toBeNull();
  });
});

describe('formatTime', () => {
  it('formats minutes, seconds and tenths', () => {
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(999)).toBe('0:00.9');
    expect(formatTime(1000)).toBe('0:01.0');
    expect(formatTime(62_340)).toBe('1:02.3');
    expect(formatTime(600_000)).toBe('10:00.0');
    expect(formatTime(-500)).toBe('0:00.0');
    expect(formatTime(Number.NaN)).toBe('0:00.0');
  });
});
