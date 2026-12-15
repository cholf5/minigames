import { describe, expect, it } from 'vitest';
import {
  SokobanEngine,
  highestUnlockedIndex,
  isLevelCompleted,
  isLevelUnlocked,
  nextLevelId,
  parseLevel,
  recordLevelClear,
  resolveStartLevelIndex,
  sanitizeProgress,
  validateLevel,
  type Direction,
} from './engine';
import { SOKOBAN_LEVELS, SOKOBAN_LEVEL_IDS } from './levels';
import { solveLevel } from './solver';

const map = (...rows: string[]): string => rows.join('\n');

const SIMPLE = map('#######', '#     #', '# .$@ #', '#     #', '#######');

describe('sokoban level parsing and validation', () => {
  it('parses walls, goals, boxes and the player position', () => {
    const level = parseLevel(map('#######', '#  $  #', '#  *# #', '#  +  #', '#######'));
    expect(level.width).toBe(7);
    expect(level.height).toBe(5);
    expect(level.player).toEqual({ x: 3, y: 3 });
    expect(level.boxes).toEqual([
      { x: 3, y: 1 },
      { x: 3, y: 2 },
    ]);
    expect(level.goals.filter(Boolean)).toHaveLength(2);
  });

  it('accepts box-on-goal and player-on-goal markers', () => {
    const boxOnGoal = parseLevel(map('#####', '#*@ #', '#####'));
    expect(boxOnGoal.player).toEqual({ x: 2, y: 1 });
    expect(boxOnGoal.boxes).toEqual([{ x: 1, y: 1 }]);
    expect(boxOnGoal.goals.filter(Boolean)).toHaveLength(1);

    const playerOnGoal = parseLevel(map('#####', '#+$ #', '#####'));
    expect(playerOnGoal.player).toEqual({ x: 1, y: 1 });
    expect(playerOnGoal.boxes).toEqual([{ x: 2, y: 1 }]);
    expect(playerOnGoal.goals.filter(Boolean)).toHaveLength(1);
  });

  it('reports readable validation errors', () => {
    expect(validateLevel('')).toContain('关卡为空');
    expect(validateLevel(map('#####', '# X #', '#####')).join('')).toContain('无法识别的字符');
    expect(validateLevel(map('#####', '# $ #', '#####')).join('')).toContain('缺少玩家');
    expect(validateLevel(map('#####', '#@$@#', '#####')).join('')).toContain('只能有一个玩家');
    expect(validateLevel(map('#####', '#@  #', '#####')).join('')).toContain('至少需要一个箱子');
    expect(validateLevel(map('#####', '#@. #', '#####')).join('')).toContain('至少需要一个箱子');
    expect(validateLevel(map('#####', '#@$$#', '# . #', '#####')).join('')).toContain('不一致');
    // Open border: player can walk out of the map.
    expect(validateLevel(map('#####', '#@$.', '#####')).join('')).toContain('围墙完全封闭');
    // Box sealed away from the player behind walls.
    expect(validateLevel(map('#######', '#@ .# #', '#   #$#', '#######')).join('')).toContain(
      '可到达',
    );
  });

  it('throws with details when parsing an invalid map', () => {
    expect(() => parseLevel(map('#####', '#@  #', '#####'))).toThrow('无效的推箱子关卡');
  });

  it('marks only the enclosed interior as playable', () => {
    const level = parseLevel(map('#######', '#     #', '#  #  #', '# @$ .#', '#######'));
    expect(level.interior[1 * 7 + 1]).toBe(true);
    expect(level.interior[2 * 7 + 3]).toBe(false);
  });
});

describe('sokoban movement rules', () => {
  it('walks without pushing and counts steps only', () => {
    const engine = new SokobanEngine(map('#######', '#   @ #', '# .$  #', '#     #', '#######'));
    const outcome = engine.move('down');
    expect(outcome).toEqual({ kind: 'move' });
    expect(engine.player).toEqual({ x: 4, y: 2 });
    expect(engine.steps).toBe(1);
    expect(engine.pushes).toBe(0);
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
  });

  it('pushes a box into free space and counts both steps and pushes', () => {
    const engine = new SokobanEngine(map('#######', '#     #', '# . $@#', '#     #', '#######'));
    const outcome = engine.move('left');
    expect(outcome).toEqual({ kind: 'push', placed: false, won: false });
    expect(engine.player).toEqual({ x: 4, y: 2 });
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
    expect(engine.steps).toBe(1);
    expect(engine.pushes).toBe(1);
    expect(engine.status).toBe('playing');
  });

  it('never pulls a box when walking away', () => {
    const engine = new SokobanEngine(SIMPLE);
    expect(engine.move('right')).toEqual({ kind: 'move' });
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
    expect(engine.pushes).toBe(0);
  });

  it('blocks walking into walls and pushing into walls or other boxes', () => {
    const engine = new SokobanEngine(map('#######', '#@$$  #', '#  .  #', '#  .  #', '#######'));
    // Wall behind the player.
    expect(engine.move('left')).toEqual({ kind: 'blocked', reason: 'wall' });
    // Two boxes in a row: pushing the first would push the second.
    expect(engine.move('right')).toEqual({ kind: 'blocked', reason: 'box' });
    expect(engine.steps).toBe(0);
    expect(engine.pushes).toBe(0);
    expect(engine.boxes).toEqual([
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ]);
  });

  it('blocks a box pushed against the outer wall', () => {
    const engine = new SokobanEngine(map('#####', '#@$ #', '# . #', '#####'));
    expect(engine.move('right')).toEqual({ kind: 'push', placed: false, won: false });
    expect(engine.move('right')).toEqual({ kind: 'blocked', reason: 'wall' });
    expect(engine.boxes).toEqual([{ x: 3, y: 1 }]);
    expect(engine.steps).toBe(1);
    expect(engine.pushes).toBe(1);
  });

  it('wins when every box rests on a goal and then ignores further moves', () => {
    const engine = new SokobanEngine(SIMPLE);
    const outcome = engine.move('left');
    expect(outcome).toEqual({ kind: 'push', placed: true, won: true });
    expect(engine.status).toBe('won');
    expect(engine.boxesOnGoals).toBe(1);
    expect(engine.move('up')).toEqual({ kind: 'ignored' });
    expect(engine.steps).toBe(1);
  });

  it('recognizes an already solved start position', () => {
    const engine = new SokobanEngine(map('#####', '#*@ #', '#####'));
    expect(engine.status).toBe('won');
  });
});

describe('sokoban undo and reset', () => {
  const undoMap = map('#######', '#  .  #', '#     #', '# $   #', '#  @  #', '#######');

  it('undoes multiple moves and pushes step by step', () => {
    const engine = new SokobanEngine(undoMap);
    engine.move('up');
    engine.move('up');
    engine.move('left');
    engine.move('down');
    expect(engine.steps).toBe(4);
    expect(engine.pushes).toBe(1);
    expect(engine.boxes).toEqual([{ x: 2, y: 4 }]);
    expect(engine.canUndo).toBe(true);

    expect(engine.undo()).toBe(true);
    expect(engine.player).toEqual({ x: 2, y: 2 });
    expect(engine.boxes).toEqual([{ x: 2, y: 3 }]);
    expect(engine.steps).toBe(3);
    expect(engine.pushes).toBe(0);

    engine.undo();
    engine.undo();
    engine.undo();
    expect(engine.undo()).toBe(false);
    expect(engine.player).toEqual({ x: 3, y: 4 });
    expect(engine.steps).toBe(0);
    expect(engine.canUndo).toBe(false);
  });

  it('can undo the winning push back into play', () => {
    const engine = new SokobanEngine(SIMPLE);
    engine.move('left');
    expect(engine.status).toBe('won');
    expect(engine.undo()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
  });

  it('reset restores the initial position, counters and history', () => {
    const engine = new SokobanEngine(SIMPLE);
    engine.move('up');
    engine.move('left');
    expect(engine.steps).toBe(2);
    engine.reset();
    expect(engine.player).toEqual({ x: 4, y: 2 });
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
    expect(engine.steps).toBe(0);
    expect(engine.pushes).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
  });

  it('does not mutate earlier snapshots when boxes move again after undo', () => {
    const engine = new SokobanEngine(SIMPLE);
    engine.move('left');
    engine.undo();
    engine.move('up');
    engine.move('down');
    engine.move('left');
    expect(engine.boxes).toEqual([{ x: 2, y: 2 }]);
    engine.undo();
    expect(engine.boxes).toEqual([{ x: 3, y: 2 }]);
  });
});

describe('sokoban level set', () => {
  it('ships 12 uniquely identified levels with metadata', () => {
    expect(SOKOBAN_LEVELS).toHaveLength(12);
    expect(new Set(SOKOBAN_LEVEL_IDS).size).toBe(12);
    for (const level of SOKOBAN_LEVELS) {
      expect(level.id).toMatch(/^[a-z0-9-]+$/);
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(level.par).toBeGreaterThan(0);
    }
  });

  it('validates every level and solves it within the declared par', () => {
    let previousPar = 0;
    for (const definition of SOKOBAN_LEVELS) {
      expect(validateLevel(definition.map), definition.id).toEqual([]);
      const level = parseLevel(definition.map);
      expect(level.boxes.length, definition.id).toBeGreaterThan(0);
      const result = solveLevel(level, { maxExpansions: 500_000 });
      expect(result.exhausted, `${definition.id} search exhausted`).toBe(false);
      expect(result.solvable, `${definition.id} solvable`).toBe(true);
      expect(result.minSteps, definition.id).toBe(definition.par);
      expect(definition.par).toBeGreaterThanOrEqual(previousPar);
      previousPar = definition.par;

      // Replay the optimal solution through the engine to confirm the rules agree.
      const engine = new SokobanEngine(level);
      for (const direction of result.solution as Direction[]) {
        const outcome = engine.move(direction);
        expect(outcome.kind === 'move' || outcome.kind === 'push').toBe(true);
      }
      expect(engine.status, definition.id).toBe('won');
      expect(engine.steps, definition.id).toBe(definition.par);
      expect(engine.pushes, definition.id).toBe(result.pushes);
      expect(engine.boxesOnGoals, definition.id).toBe(level.boxes.length);
    }
  });

  it('reports unsolvable boards quickly', () => {
    // The box sits in the top-left interior corner, which is not a goal.
    const corner = parseLevel(map('#######', '#$ .  #', '#     #', '#  @  #', '#######'));
    const result = solveLevel(corner);
    expect(result.solvable).toBe(false);
    expect(result.exhausted).toBe(false);
    expect(result.solution).toBeNull();
  });
});

describe('sokoban progress helpers', () => {
  it('sanitizes corrupt or unknown progress data', () => {
    expect(sanitizeProgress(null, SOKOBAN_LEVEL_IDS)).toEqual({
      bestSteps: {},
      lastLevelId: 'level-1',
    });
    const cleaned = sanitizeProgress(
      {
        bestSteps: {
          'level-1': 12,
          'level-2': 0,
          'level-3': 5.5,
          'level-4': 'x',
          unknown: 7,
        },
        lastLevelId: 'level-9',
      },
      SOKOBAN_LEVEL_IDS,
    );
    expect(cleaned).toEqual({ bestSteps: { 'level-1': 12 }, lastLevelId: 'level-9' });
  });

  it('records first clears and only improves best steps', () => {
    const empty = sanitizeProgress(undefined, SOKOBAN_LEVEL_IDS);
    const first = recordLevelClear(empty, 'level-1', 10);
    expect(first.firstClear).toBe(true);
    expect(first.newBest).toBe(true);
    expect(first.progress.bestSteps['level-1']).toBe(10);
    expect(isLevelCompleted(first.progress, 'level-1')).toBe(true);

    const worse = recordLevelClear(first.progress, 'level-1', 12);
    expect(worse.newBest).toBe(false);
    expect(worse.firstClear).toBe(false);
    expect(worse.progress.bestSteps['level-1']).toBe(10);

    const better = recordLevelClear(worse.progress, 'level-1', 8);
    expect(better.newBest).toBe(true);
    expect(better.firstClear).toBe(false);
    expect(better.progress.bestSteps['level-1']).toBe(8);
  });

  it('unlocks levels sequentially', () => {
    const ids = SOKOBAN_LEVEL_IDS;
    let progress = sanitizeProgress(undefined, ids);
    expect(isLevelUnlocked(progress, ids, 0)).toBe(true);
    expect(isLevelUnlocked(progress, ids, 1)).toBe(false);
    expect(highestUnlockedIndex(progress, ids)).toBe(0);

    progress = recordLevelClear(progress, 'level-1', 4).progress;
    expect(isLevelUnlocked(progress, ids, 1)).toBe(true);
    expect(isLevelUnlocked(progress, ids, 2)).toBe(false);
    expect(highestUnlockedIndex(progress, ids)).toBe(1);

    progress = recordLevelClear(progress, 'level-2', 8).progress;
    expect(highestUnlockedIndex(progress, ids)).toBe(2);
    expect(isLevelUnlocked(progress, ids, 2)).toBe(true);
    expect(isLevelUnlocked(progress, ids, 99)).toBe(false);
  });

  it('resolves the start level and next level id', () => {
    const ids = SOKOBAN_LEVEL_IDS;
    let progress = sanitizeProgress({ lastLevelId: 'level-12' }, ids);
    // Locked saved level falls back to the first unlocked one.
    expect(resolveStartLevelIndex(progress, ids)).toBe(0);

    progress = recordLevelClear(progress, 'level-1', 5).progress;
    progress = { ...progress, lastLevelId: 'level-1' };
    expect(resolveStartLevelIndex(progress, ids)).toBe(0);
    progress = { ...progress, lastLevelId: 'level-2' };
    expect(resolveStartLevelIndex(progress, ids)).toBe(1);

    expect(nextLevelId(ids, 'level-1')).toBe('level-2');
    expect(nextLevelId(ids, 'level-12')).toBeNull();
    expect(nextLevelId(ids, 'missing')).toBeNull();
  });
});
