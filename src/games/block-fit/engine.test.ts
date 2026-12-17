import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ORIENTATION,
  MAX_TIME_MS,
  applyHint,
  clearBoard,
  countSolutions,
  createDefaultProgress,
  createFreshState,
  cycleSelection,
  evaluateBoard,
  evaluatePlacement,
  findPiece,
  flipPiece,
  formatDuration,
  getElapsedMs,
  getLevel,
  getLevels,
  getOccupancy,
  isLevelId,
  isLevelUnlocked,
  isObstacleCell,
  isOrientationUnchanged,
  isTargetCell,
  levelIndex,
  liftPiece,
  orientationCells,
  pauseClock,
  pieceName,
  pieceTone,
  placementAtCell,
  placementAtPoint,
  placementCells,
  recordSolve,
  resetLevel,
  restoreSession,
  resumeClock,
  rotatePiece,
  sanitizePrefs,
  sanitizeProgress,
  sanitizeSession,
  selectPiece,
  serializeSession,
  shapeName,
  targetCells,
  tickClock,
  tryPlace,
  undo,
  validateLevel,
  type ActionOutcome,
  type Cell,
  type GameState,
  type Placement,
  type Rotation,
} from './engine';
import { LEVELS, LEVEL_BY_ID, type LevelDefinition } from './levels';
import { SHAPES, SHAPE_KEYS, isShapeKey, type ShapeKey } from './shapes';

function placeAt(state: GameState, pieceId: string, placement: Placement, now: number): GameState {
  const outcome = tryPlace(state, pieceId, placement, now);
  expect(outcome.kind).toBe('ok');
  return outcome.state;
}

function solveWithReference(level: LevelDefinition, now = 1000): GameState {
  let state = createFreshState(level.id);
  for (const piece of level.pieces) {
    state = placeAt(state, piece.id, level.reference[piece.id], now);
  }
  return state;
}

function outcomeReason(outcome: ActionOutcome): string {
  return outcome.kind === 'noop' ? outcome.reason : outcome.kind;
}

function sameCellSet(left: Cell[], right: Cell[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((cell) => right.some((other) => other.x === cell.x && other.y === cell.y));
}

/** 枚举某块方块在当前局面下所有合法摆放，按给定条件筛选。 */
function findValidPlacement(
  state: GameState,
  pieceId: string,
  filter: (evaluation: NonNullable<ReturnType<typeof evaluatePlacement>>) => boolean,
): Placement | null {
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId)!;
  for (let rot = 0; rot < 4; rot += 1) {
    for (const flip of [false, true]) {
      const oc = orientationCells(spec.shape, rot as Rotation, flip);
      for (let y = 0; y + oc.height <= level.height; y += 1) {
        for (let x = 0; x + oc.width <= level.width; x += 1) {
          const placement: Placement = { x, y, rot: rot as Rotation, flip };
          const evaluation = evaluatePlacement(state, pieceId, placement);
          if (evaluation && evaluation.valid && filter(evaluation)) return placement;
        }
      }
    }
  }
  return null;
}

function validRot(rot: unknown): rot is Rotation {
  return rot === 0 || rot === 1 || rot === 2 || rot === 3;
}

describe('block-fit shapes & orientations', () => {
  it('catalogues 21 distinct free polyominoes with normalized, connected cells', () => {
    expect(SHAPE_KEYS).toHaveLength(21);
    expect(new Set(SHAPE_KEYS).size).toBe(21);
    expect(Object.keys(SHAPES)).toHaveLength(21);
    for (const key of SHAPE_KEYS) {
      const shape = SHAPES[key];
      expect(isShapeKey(key)).toBe(true);
      expect(shape.key).toBe(key);
      expect(shape.name.trim().length).toBeGreaterThan(0);
      expect(shape.area).toBe(shape.cells.length);
      expect(new Set(shape.cells.map(([x, y]) => `${x},${y}`)).size).toBe(shape.cells.length);
      expect(Math.min(...shape.cells.map(([x]) => x))).toBe(0);
      expect(Math.min(...shape.cells.map(([, y]) => y))).toBe(0);
      // 四连通（多连方块的基本要求）
      const set = new Set(shape.cells.map(([x, y]) => `${x},${y}`));
      const seen = new Set<string>([`${shape.cells[0][0]},${shape.cells[0][1]}`]);
      const stack: [number, number][] = [[shape.cells[0][0], shape.cells[0][1]]];
      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const next = `${cx + dx},${cy + dy}`;
          if (set.has(next) && !seen.has(next)) {
            seen.add(next);
            stack.push([cx + dx, cy + dy]);
          }
        }
      }
      expect(seen.size).toBe(shape.cells.length);
    }
    expect(isShapeKey('unknown')).toBe(false);
    expect(isShapeKey(42)).toBe(false);
  });

  it('rotates clockwise 90 degrees consistently', () => {
    // L 四连块：竖条在左、脚在右下 → 顺时针逐次旋转
    expect(orientationCells('l4', 0, false).cells).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ]);
    expect(orientationCells('l4', 1, false).cells).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 0, y: 1 },
    ]);
    expect(orientationCells('l4', 2, false).cells).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ]);
    expect(orientationCells('l4', 3, false).cells).toEqual([
      { x: 2, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ]);
    expect(orientationCells('l4', 0, false)).toMatchObject({ width: 2, height: 3 });
    expect(orientationCells('l4', 1, false)).toMatchObject({ width: 3, height: 2 });

    for (const key of SHAPE_KEYS) {
      const base = orientationCells(key, 0, false);
      // 每种朝向都保持面积与归一化
      for (let rot = 0; rot < 4; rot += 1) {
        for (const flip of [false, true]) {
          const oc = orientationCells(key, rot as Rotation, flip);
          expect(oc.cells).toHaveLength(base.cells.length);
          expect(oc.cells).toHaveLength(SHAPES[key].area);
          expect(Math.min(...oc.cells.map((cell) => cell.x))).toBe(0);
          expect(Math.min(...oc.cells.map((cell) => cell.y))).toBe(0);
          expect(oc.width).toBe(Math.max(...oc.cells.map((cell) => cell.x)) + 1);
          expect(oc.height).toBe(Math.max(...oc.cells.map((cell) => cell.y)) + 1);
          expect(oc.signature).toBe(orientationCells(key, rot as Rotation, flip).signature);
        }
      }
    }
    // 对任意形状，rot 与 rot+2 的包围盒互换宽高
    for (const key of SHAPE_KEYS) {
      expect(orientationCells(key, 2, false).width).toBe(orientationCells(key, 0, false).width);
      expect(orientationCells(key, 2, false).height).toBe(orientationCells(key, 0, false).height);
      expect(orientationCells(key, 1, false).width).toBe(orientationCells(key, 3, false).width);
      expect(orientationCells(key, 3, false).width).toBe(orientationCells(key, 0, false).height);
    }
  });

  it('mirrors before rotating; flipping twice is identity and symmetric shapes are detected', () => {
    expect(orientationCells('s4', 0, true).cells).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ]);
    // 先左右镜像再顺时针转一次：翻转后的 L 四连块变成「上横 + 左下」
    expect(orientationCells('l4', 1, true).cells).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ]);
    // 翻转一次后的 L 四连块：竖条在右、脚在左上（左右镜像）
    const flipped = orientationCells('l4', 0, true);
    expect(flipped.cells).toEqual([
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ]);
    // 正方形和十字怎么转、怎么翻都一样
    expect(orientationCells('o4', 1, false).signature).toBe(
      orientationCells('o4', 0, false).signature,
    );
    expect(orientationCells('o4', 0, true).signature).toBe(
      orientationCells('o4', 0, false).signature,
    );
    expect(orientationCells('x5', 1, false).signature).toBe(
      orientationCells('x5', 0, false).signature,
    );
    expect(orientationCells('x5', 0, true).signature).toBe(
      orientationCells('x5', 0, false).signature,
    );

    expect(isOrientationUnchanged('o4', { rot: 0, flip: false }, { rot: 1, flip: false })).toBe(
      true,
    );
    expect(isOrientationUnchanged('o4', { rot: 0, flip: false }, { rot: 0, flip: true })).toBe(
      true,
    );
    expect(isOrientationUnchanged('domino', { rot: 0, flip: false }, { rot: 2, flip: false })).toBe(
      true,
    );
    expect(isOrientationUnchanged('domino', { rot: 0, flip: false }, { rot: 1, flip: false })).toBe(
      false,
    );
    expect(isOrientationUnchanged('l4', { rot: 0, flip: false }, { rot: 1, flip: false })).toBe(
      false,
    );
    expect(isOrientationUnchanged('x5', { rot: 0, flip: false }, { rot: 1, flip: false })).toBe(
      true,
    );
  });

  it('places shapes at anchors and converts pointer coordinates to centered anchors', () => {
    expect(placementCells('l4', { x: 2, y: 3, rot: 0, flip: false })).toEqual([
      { x: 2, y: 3 },
      { x: 2, y: 4 },
      { x: 2, y: 5 },
      { x: 3, y: 5 },
    ]);
    // 3 格宽的方块以连续坐标 (2.5, 1.5) 为中心 → 锚点 (1, 1)
    expect(placementAtPoint('i3', DEFAULT_ORIENTATION, 2.5, 1.5)).toEqual({
      x: 1,
      y: 1,
      rot: 0,
      flip: false,
    });
    // 点选格子等价于以格中心摆放
    expect(placementAtCell('t4', DEFAULT_ORIENTATION, { x: 3, y: 2 })).toEqual(
      placementAtPoint('t4', DEFAULT_ORIENTATION, 3.5, 2.5),
    );
    expect(placementAtCell('domino', { rot: 1, flip: false }, { x: 2, y: 3 })).toEqual({
      x: 2,
      y: 3,
      rot: 1,
      flip: false,
    });
    // 锚点可以为负（会由合法性检查拒绝），保证换算连续
    expect(placementAtPoint('i5', DEFAULT_ORIENTATION, 0.5, 0.5).x).toBe(-2);
  });
});

describe('block-fit levels', () => {
  it('ships 12 original levels from 4x4 to 8x8 with non-decreasing difficulty', () => {
    expect(LEVELS.length).toBeGreaterThanOrEqual(10);
    expect(LEVELS.length).toBe(12);
    expect(new Set(LEVELS.map((level) => level.id)).size).toBe(LEVELS.length);
    expect(new Set(LEVELS.map((level) => level.name)).size).toBe(LEVELS.length);
    let previousDifficulty = 0;
    let previousMin = 0;
    let previousMax = 0;
    for (const level of LEVELS) {
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(level.hint.trim().length).toBeGreaterThan(0);
      expect([1, 2, 3]).toContain(level.difficulty);
      expect(level.difficulty).toBeGreaterThanOrEqual(previousDifficulty);
      const minDim = Math.min(level.width, level.height);
      const maxDim = Math.max(level.width, level.height);
      expect(minDim).toBeGreaterThanOrEqual(4);
      expect(maxDim).toBeLessThanOrEqual(8);
      expect(minDim).toBeGreaterThanOrEqual(previousMin);
      expect(maxDim).toBeGreaterThanOrEqual(previousMax);
      previousDifficulty = level.difficulty;
      previousMin = minDim;
      previousMax = maxDim;
      expect(level.pieces.length).toBeGreaterThanOrEqual(3);
      expect(level.pieces.length).toBeLessThanOrEqual(9);
    }
    expect(LEVELS[0].width).toBe(4);
    expect(LEVELS[0].difficulty).toBe(1);
    expect(LEVELS[LEVELS.length - 1].width).toBe(8);
    expect(LEVELS[LEVELS.length - 1].difficulty).toBe(3);
    expect(targetCells(LEVELS[0]).length).toBeLessThan(
      targetCells(LEVELS[LEVELS.length - 1]).length,
    );
    expect(levelIndex(LEVELS[0].id)).toBe(0);
    expect(levelIndex('missing')).toBe(-1);
    expect(isLevelId(LEVELS[0].id)).toBe(true);
    expect(isLevelId('missing')).toBe(false);
    expect(isLevelId(123)).toBe(false);
  });

  it('uses every catalogue shape somewhere and never repeats a shape within a level', () => {
    const used = new Set<ShapeKey>();
    for (const level of LEVELS) {
      const shapes = new Set<ShapeKey>();
      for (const piece of level.pieces) {
        expect(shapes.has(piece.shape)).toBe(false);
        shapes.add(piece.shape);
        used.add(piece.shape);
      }
    }
    for (const key of SHAPE_KEYS) expect(used.has(key)).toBe(true);
  });

  it('validates every level: board, piece ids, areas and exact reference tiling', () => {
    for (const level of LEVELS) {
      expect(validateLevel(level)).toEqual([]);
      expect(validateLevel(level, { skipReference: true })).toEqual([]);
      const targets = targetCells(level);
      const targetKeys = new Set(targets.map((cell) => `${cell.x},${cell.y}`));
      const covered = new Map<string, string>();
      let area = 0;
      for (const piece of level.pieces) {
        const placement = level.reference[piece.id];
        expect(placement).toBeDefined();
        expect(validRot(placement.rot)).toBe(true);
        expect(typeof placement.flip).toBe('boolean');
        const cells = placementCells(piece.shape, placement);
        area += SHAPES[piece.shape].area;
        for (const cell of cells) {
          const key = `${cell.x},${cell.y}`;
          expect(targetKeys.has(key)).toBe(true);
          expect(isTargetCell(level, cell.x, cell.y)).toBe(true);
          expect(isObstacleCell(level, cell.x, cell.y)).toBe(false);
          expect(covered.has(key)).toBe(false);
          covered.set(key, piece.id);
        }
      }
      expect(area).toBe(targets.length);
      expect(covered.size).toBe(targets.length);
    }
  });

  it('has exactly one solution per level according to the exact-cover solver', () => {
    for (const level of LEVELS) {
      const result = countSolutions(level, 2);
      expect(result.capped).toBe(false);
      expect(result.count).toBe(1);
    }
  });

  it('counts multiple solutions in a synthetic board', () => {
    const synthetic: LevelDefinition = {
      id: 'synthetic',
      name: '测试',
      hint: '测试',
      difficulty: 1,
      width: 2,
      height: 2,
      rows: ['oo', 'oo'],
      pieces: [
        { id: 'a', shape: 'domino' },
        { id: 'b', shape: 'domino' },
      ],
      reference: {
        a: { x: 0, y: 0, rot: 0, flip: false },
        b: { x: 0, y: 1, rot: 0, flip: false },
      },
    };
    const result = countSolutions(synthetic, 10);
    expect(result.capped).toBe(false);
    expect(result.count).toBe(4);
    expect(countSolutions(synthetic, 1).count).toBe(1);
  });

  it('reports concrete problems for malformed level definitions', () => {
    const base = LEVELS[0];
    expect(validateLevel({ ...base, rows: ['#ooo', 'ooo'] }).length).toBeGreaterThan(0);
    expect(
      validateLevel({ ...base, rows: ['#ooo', 'ooox', 'oooo', '#oo#'] }).length,
    ).toBeGreaterThan(0);
    expect(
      validateLevel({ ...base, pieces: [...base.pieces, { id: 'p9', shape: 'mono' }] }).length,
    ).toBeGreaterThan(0);
    expect(
      validateLevel({
        ...base,
        reference: { ...base.reference, p1: { x: 0, y: 0, rot: 0, flip: false } },
      }).length,
    ).toBeGreaterThan(0);
    expect(validateLevel({ ...base, pieces: [] }).length).toBeGreaterThan(0);
  });

  it('falls back to the first level for unknown ids and exposes metadata helpers', () => {
    expect(getLevel('missing').id).toBe(LEVELS[0].id);
    expect(getLevels()).toBe(LEVELS);
    const level = LEVEL_BY_ID.get('warmup')!;
    expect(pieceName(level, 'p1')).toBe(shapeName('l3'));
    expect(pieceName(level, 'nope')).toBe('方块');
    expect(pieceTone(level, 'p1')).toBe(0);
    expect(pieceTone(level, 'p3')).toBe(2);
    expect(pieceTone(level, 'nope')).toBe(0);
  });
});

describe('block-fit placement evaluation', () => {
  const level = LEVEL_BY_ID.get('warmup')!;

  it('accepts reference placements and reports out-of-bounds, obstacle and overlap cells', () => {
    const fresh = createFreshState(level.id);
    const p1 = level.reference.p1;
    const p3 = level.reference.p3;
    const eval1 = evaluatePlacement(fresh, 'p1', p1)!;
    expect(eval1.valid).toBe(true);
    expect(eval1.inBounds).toBe(true);
    expect(eval1.onTarget).toBe(true);
    expect(eval1.overlaps).toEqual([]);
    expect(eval1.cells).toHaveLength(3);
    expect(sameCellSet(eval1.cells, placementCells('l3', p1))).toBe(true);

    // 越界：把 p3 推到棋盘左边外
    const oob = evaluatePlacement(fresh, 'p3', { ...p3, x: -1 })!;
    expect(oob.valid).toBe(false);
    expect(oob.inBounds).toBe(false);
    expect(oob.outOfBoundsCells.length).toBeGreaterThan(0);
    expect(oob.outOfBoundsCells.every((cell) => cell.x < 0)).toBe(true);

    // 压障碍：warmup 左上角 (0,0) 是障碍
    const obstacle = evaluatePlacement(fresh, 'p1', { x: 0, y: 0, rot: 0, flip: false })!;
    expect(obstacle.valid).toBe(false);
    expect(obstacle.inBounds).toBe(true);
    expect(obstacle.onTarget).toBe(false);
    expect(obstacle.obstacleCells).toEqual([{ x: 0, y: 0 }]);

    // 重叠：先放好 p3，再把 p1 摆到会压到 p3 的目标格上
    const withP3 = placeAt(fresh, 'p3', p3, 100);
    const overlapping = findOverlappingPlacement(withP3, 'p1');
    expect(overlapping).not.toBeNull();
    const overlap = evaluatePlacement(withP3, 'p1', overlapping!)!;
    expect(overlap.valid).toBe(false);
    expect(overlap.inBounds).toBe(true);
    expect(overlap.onTarget).toBe(true);
    expect(overlap.overlaps).toEqual(['p3']);
    expect(overlap.overlapCells.length).toBeGreaterThan(0);
    for (const cell of overlap.overlapCells) {
      expect(overlap.cells.some((other) => other.x === cell.x && other.y === cell.y)).toBe(true);
      expect(
        placementCells('w5', p3).some((other) => other.x === cell.x && other.y === cell.y),
      ).toBe(true);
    }
  });

  it('ignores the moving piece itself when evaluating a new spot', () => {
    const state = placeAt(createFreshState(level.id), 'p3', level.reference.p3, 100);
    const shifted: Placement = { ...level.reference.p3, x: level.reference.p3.x + 1 };
    const evaluation = evaluatePlacement(state, 'p3', shifted)!;
    expect(evaluation.overlaps).toEqual([]);
    // 把 p1 放到与 p3 原位置部分重合的地方仍会被 p3 挡住（因为它还放在那里）
    const blocking = findOverlappingPlacement(state, 'p1');
    expect(blocking).not.toBeNull();
  });

  it('returns null for unknown pieces or malformed placements', () => {
    const fresh = createFreshState(level.id);
    expect(evaluatePlacement(fresh, 'ghost', level.reference.p1)).toBeNull();
    expect(evaluatePlacement(fresh, 'p1', { x: 0.5, y: 0, rot: 0, flip: false })).toBeNull();
    expect(
      evaluatePlacement(fresh, 'p1', { x: 0, y: 0, rot: 7 as Rotation, flip: false }),
    ).toBeNull();
    expect(
      evaluatePlacement(fresh, 'p1', { x: 0, y: 0, rot: 0, flip: 'no' as unknown as boolean }),
    ).toBeNull();
  });

  it('tracks occupancy and board coverage while solving', () => {
    const fresh = createFreshState(level.id);
    expect(evaluateBoard(fresh)).toMatchObject({
      targetCount: 13,
      coveredCount: 0,
      placedCount: 0,
      pieceCount: 3,
      conflictCount: 0,
      obstacleHits: 0,
      outOfBoundsHits: 0,
      solved: false,
    });
    const one = placeAt(fresh, 'p3', level.reference.p3, 100);
    const board = evaluateBoard(one);
    expect(board.coveredCount).toBe(5);
    expect(board.placedCount).toBe(1);
    expect(board.uncovered).toHaveLength(8);
    expect(board.solved).toBe(false);
    expect(Object.keys(getOccupancy(one))).toHaveLength(5);
    expect(new Set(Object.values(getOccupancy(one)))).toEqual(new Set(['p3']));
  });
});

function findOverlappingPlacement(state: GameState, pieceId: string): Placement | null {
  const level = getLevel(state.levelId);
  const spec = findPiece(level, pieceId)!;
  for (let rot = 0; rot < 4; rot += 1) {
    for (const flip of [false, true]) {
      const oc = orientationCells(spec.shape, rot as Rotation, flip);
      for (let y = 0; y + oc.height <= level.height; y += 1) {
        for (let x = 0; x + oc.width <= level.width; x += 1) {
          const placement: Placement = { x, y, rot: rot as Rotation, flip };
          const evaluation = evaluatePlacement(state, pieceId, placement);
          if (
            evaluation &&
            evaluation.inBounds &&
            evaluation.onTarget &&
            evaluation.overlaps.length > 0
          ) {
            return placement;
          }
        }
      }
    }
  }
  return null;
}

describe('block-fit actions, undo and clock', () => {
  const level = LEVEL_BY_ID.get('warmup')!;

  it('creates a fresh state with all pieces in the tray', () => {
    const state = createFreshState(level.id);
    expect(state.levelId).toBe(level.id);
    expect(state.placed).toEqual({});
    expect(state.selected).toBeNull();
    expect(state.moves).toBe(0);
    expect(state.hintsUsed).toBe(0);
    expect(state.history).toEqual([]);
    expect(state.started).toBe(false);
    expect(state.paused).toBe(false);
    expect(state.solved).toBe(false);
    expect(state.orient.p1).toEqual({ rot: 0, flip: false });
    const reset = resetLevel(state);
    expect(reset).not.toBe(state);
    expect(reset.placed).toEqual({});
    expect(reset.orient.p1).toEqual({ rot: 0, flip: false });
  });

  it('places pieces, starts the clock on first board action and rejects illegal drops', () => {
    let state = createFreshState(level.id);
    expect(getElapsedMs(state, 5000)).toBe(0);

    const rejectedObstacle = tryPlace(state, 'p1', { x: 0, y: 0, rot: 0, flip: false }, 1000);
    expect(rejectedObstacle.kind).toBe('rejected');
    if (rejectedObstacle.kind === 'rejected') {
      expect(rejectedObstacle.reason).toBe('obstacle');
      expect(rejectedObstacle.evaluation.obstacleCells.length).toBeGreaterThan(0);
    }
    expect(rejectedObstacle.state).toBe(state);
    expect(state.started).toBe(false);

    const outcome = tryPlace(state, 'p1', level.reference.p1, 1000);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    state = outcome.state;
    expect(outcome.action).toBe('place');
    expect(outcome.solvedNow).toBe(false);
    expect(state.placed.p1).toEqual({ x: 1, y: 1 });
    expect(state.orient.p1).toEqual({ rot: 0, flip: true });
    expect(state.moves).toBe(1);
    expect(state.started).toBe(true);
    expect(state.lastResumeAt).toBe(1000);
    expect(state.selected).toBe('p1');
    expect(state.history).toHaveLength(1);
    expect(getElapsedMs(state, 4000)).toBe(3000);

    const same = tryPlace(state, 'p1', level.reference.p1, 4000);
    expect(outcomeReason(same)).toBe('unchanged');

    const overlapping = findOverlappingPlacement(state, 'p3');
    expect(overlapping).not.toBeNull();
    const overlap = tryPlace(state, 'p3', overlapping!, 4000);
    expect(overlap.kind).toBe('rejected');
    if (overlap.kind === 'rejected') {
      expect(overlap.reason).toBe('overlap');
      expect(overlap.overlaps).toEqual(['p1']);
    }
    expect(overlap.state).toBe(state);

    const oob = tryPlace(state, 'p2', { ...level.reference.p2, x: 40 }, 4000);
    expect(oob.kind).toBe('rejected');
    if (oob.kind === 'rejected') {
      expect(oob.reason).toBe('out-of-bounds');
      expect(oob.evaluation.outOfBoundsCells.length).toBeGreaterThan(0);
    }
    expect(outcomeReason(tryPlace(state, 'ghost', level.reference.p1, 4000))).toBe('unknown-piece');
  });

  it('moves an already placed piece to another valid spot as a single step', () => {
    const original = level.reference.p3;
    const originalCells = placementCells('w5', original);
    const state = placeAt(createFreshState(level.id), 'p3', original, 1000);
    const alt = findValidPlacement(
      state,
      'p3',
      (evaluation) => !sameCellSet(evaluation.cells, originalCells),
    );
    expect(alt).not.toBeNull();
    const moved = tryPlace(state, 'p3', alt!, 2000);
    expect(moved.kind).toBe('ok');
    if (moved.kind !== 'ok') return;
    expect(moved.state.moves).toBe(2);
    expect(moved.state.placed.p3).toEqual({ x: alt!.x, y: alt!.y });
    expect(moved.state.history).toHaveLength(2);
    expect(moved.state.orient.p3).toEqual({ rot: alt!.rot, flip: alt!.flip });
    expect(evaluateBoard(moved.state).placedCount).toBe(1);
    // 移到原地 = 无事发生
    expect(outcomeReason(tryPlace(moved.state, 'p3', alt!, 2500))).toBe('unchanged');
  });

  it('lifts, clears and undoes board changes with history intact', () => {
    let state = createFreshState(level.id);
    state = placeAt(state, 'p3', level.reference.p3, 1000);

    const lifted = liftPiece(state, 'p3', 2000);
    expect(lifted.kind).toBe('ok');
    if (lifted.kind !== 'ok') return;
    expect(lifted.action).toBe('lift');
    expect(lifted.state.placed).toEqual({});
    expect(lifted.state.selected).toBe('p3');
    expect(lifted.state.moves).toBe(2);
    expect(lifted.state.orient.p3).toEqual(state.orient.p3);
    expect(outcomeReason(liftPiece(lifted.state, 'p3', 2500))).toBe('not-placed');
    expect(outcomeReason(liftPiece(lifted.state, 'ghost', 2500))).toBe('unknown-piece');

    const undone = undo(lifted.state, 3000);
    expect(undone.kind).toBe('ok');
    if (undone.kind !== 'ok') return;
    expect(undone.state.placed).toEqual({ p3: { x: 0, y: 1 } });
    expect(undone.state.moves).toBe(1);
    expect(undone.state.history).toHaveLength(1);

    expect(outcomeReason(clearBoard(createFreshState(level.id), 100))).toBe('empty');
    const cleared = clearBoard(undone.state, 3500);
    expect(cleared.kind).toBe('ok');
    if (cleared.kind !== 'ok') return;
    expect(cleared.state.placed).toEqual({});
    expect(cleared.state.moves).toBe(2);
    expect(cleared.state.history).toHaveLength(2);

    const afterUndo = undo(cleared.state, 4000);
    expect(afterUndo.kind).toBe('ok');
    if (afterUndo.kind !== 'ok') return;
    expect(afterUndo.state.placed).toEqual({ p3: { x: 0, y: 1 } });
    expect(afterUndo.state.moves).toBe(1);
  });

  it('undo exhausts to a noop and reverts moves & hints together', () => {
    const state = createFreshState(level.id);
    expect(outcomeReason(undo(state, 100))).toBe('no-history');
    const first = undo(placeAt(state, 'p3', level.reference.p3, 100), 200);
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.state.placed).toEqual({});
    expect(first.state.moves).toBe(0);
    expect(first.state.started).toBe(true);
    expect(outcomeReason(undo(first.state, 300))).toBe('no-history');

    const hinted = applyHint(state, 500);
    expect(hinted.kind).toBe('placed');
    if (hinted.kind !== 'placed') return;
    expect(hinted.state.hintsUsed).toBe(1);
    expect(hinted.state.moves).toBe(1);
    const back = undo(hinted.state, 600);
    expect(back.kind).toBe('ok');
    if (back.kind !== 'ok') return;
    expect(back.state.hintsUsed).toBe(0);
    expect(back.state.moves).toBe(0);
    expect(back.state.placed).toEqual({});
  });

  it('solves the level when the last piece lands, freezing the clock and all actions', () => {
    let state = createFreshState(level.id);
    state = placeAt(state, 'p1', level.reference.p1, 1000);
    state = placeAt(state, 'p2', level.reference.p2, 2000);
    expect(state.solved).toBe(false);
    const outcome = tryPlace(state, 'p3', level.reference.p3, 5000);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.solvedNow).toBe(true);
    const solved = outcome.state;
    expect(solved.solved).toBe(true);
    expect(solved.solvedTimeMs).toBe(4000);
    expect(solved.elapsedMs).toBe(4000);
    expect(solved.lastResumeAt).toBeNull();
    expect(solved.moves).toBe(3);
    expect(getElapsedMs(solved, 999999)).toBe(4000);
    expect(evaluateBoard(solved).solved).toBe(true);
    expect(serializeSession(solved, 999999)).toBeNull();

    expect(outcomeReason(tryPlace(solved, 'p3', { ...level.reference.p3, rot: 2 }, 6000))).toBe(
      'solved',
    );
    expect(outcomeReason(liftPiece(solved, 'p3', 6000))).toBe('solved');
    expect(outcomeReason(undo(solved, 6000))).toBe('solved');
    expect(outcomeReason(clearBoard(solved, 6000))).toBe('solved');
    expect(outcomeReason(rotatePiece(solved, 'p3', 1, 6000))).toBe('solved');
    expect(applyHint(solved, 6000)).toMatchObject({ kind: 'none', reason: 'solved' });
  });

  it('pauses and resumes: clock freezes and actions are locked while paused', () => {
    let state = placeAt(createFreshState(level.id), 'p1', level.reference.p1, 1000);
    expect(getElapsedMs(state, 4000)).toBe(3000);
    state = pauseClock(state, 4000, true);
    expect(state.paused).toBe(true);
    expect(state.lastResumeAt).toBeNull();
    expect(state.elapsedMs).toBe(3000);
    expect(getElapsedMs(state, 9000)).toBe(3000);
    expect(outcomeReason(tryPlace(state, 'p2', level.reference.p2, 5000))).toBe('paused');
    expect(outcomeReason(liftPiece(state, 'p1', 5000))).toBe('paused');
    expect(outcomeReason(rotatePiece(state, 'p1', 1, 5000))).toBe('paused');
    expect(outcomeReason(flipPiece(state, 'p1', 5000))).toBe('paused');
    expect(outcomeReason(undo(state, 5000))).toBe('paused');
    expect(outcomeReason(clearBoard(state, 5000))).toBe('paused');
    expect(applyHint(state, 5000)).toMatchObject({ kind: 'none', reason: 'paused' });

    state = resumeClock(state, 9000);
    expect(state.paused).toBe(false);
    expect(state.lastResumeAt).toBe(9000);
    expect(getElapsedMs(state, 11000)).toBe(5000);
    const resumed = tryPlace(state, 'p2', level.reference.p2, 11000);
    expect(resumed.kind).toBe('ok');
    if (resumed.kind !== 'ok') return;
    expect(getElapsedMs(resumed.state, 12000)).toBe(6000);
  });

  it('pausing before the clock starts keeps it idle until the first action', () => {
    let state = pauseClock(createFreshState(level.id), 1000, true);
    expect(state.paused).toBe(true);
    expect(state.started).toBe(false);
    expect(outcomeReason(tryPlace(state, 'p1', level.reference.p1, 2000))).toBe('paused');
    state = resumeClock(state, 3000);
    expect(state.started).toBe(false);
    expect(state.lastResumeAt).toBeNull();
    expect(getElapsedMs(state, 9000)).toBe(0);
    const placed = tryPlace(state, 'p1', level.reference.p1, 4000);
    expect(placed.kind).toBe('ok');
    if (placed.kind !== 'ok') return;
    expect(placed.state.lastResumeAt).toBe(4000);
    expect(tickClock(placed.state, 6000).elapsedMs).toBe(2000);
    expect(tickClock(placed.state, 6000).lastResumeAt).toBe(6000);
    // 未暂停时 resumeClock 是恒等变换
    expect(resumeClock(placed.state, 7000)).toBe(placed.state);
    // 求解后再暂停不再重新计时
    expect(pauseClock(placed.state, 5000, false).paused).toBe(false);
  });

  it('rotates and flips unplaced pieces for free without touching history or moves', () => {
    const state = selectPiece(createFreshState(level.id), 'p1');
    const rotated = rotatePiece(state, 'p1', 1, 1000);
    expect(rotated.kind).toBe('ok');
    if (rotated.kind !== 'ok') return;
    expect(rotated.action).toBe('rotate');
    expect(rotated.state.orient.p1).toEqual({ rot: 1, flip: false });
    expect(rotated.state.moves).toBe(0);
    expect(rotated.state.started).toBe(false);
    expect(rotated.state.history).toHaveLength(0);

    const back = rotatePiece(rotated.state, 'p1', -1, 1100);
    expect(back.kind).toBe('ok');
    if (back.kind !== 'ok') return;
    expect(back.state.orient.p1).toEqual({ rot: 0, flip: false });

    const flipped = flipPiece(state, 'p1', 1200);
    expect(flipped.kind).toBe('ok');
    if (flipped.kind !== 'ok') return;
    expect(flipped.state.orient.p1).toEqual({ rot: 0, flip: true });
    expect(flipped.state.moves).toBe(0);

    // 连续旋转四次回到原点（不产生任何历史）
    let spin = state;
    for (let i = 0; i < 4; i += 1) {
      const outcome = rotatePiece(spin, 'p1', 1, 1300 + i);
      expect(outcome.kind).toBe('ok');
      if (outcome.kind !== 'ok') return;
      spin = outcome.state;
    }
    expect(spin.orient.p1).toEqual({ rot: 0, flip: false });
    expect(spin.history).toHaveLength(0);
    expect(rotatePiece(state, 'ghost', 1, 1400).kind).toBe('noop');
    expect(flipPiece(state, 'ghost', 1400).kind).toBe('noop');
  });

  it('refuses no-op rotations/flips on symmetric orientations', () => {
    const lane = LEVEL_BY_ID.get('lane')!;
    const state = createFreshState(lane.id);
    // p1 是 2×2 方块，怎么转、怎么翻都一样
    expect(outcomeReason(rotatePiece(state, 'p1', 1, 100))).toBe('unchanged');
    expect(outcomeReason(flipPiece(state, 'p1', 100))).toBe('unchanged');
    // p2 是 T 形：rot=0 左右对称所以翻转无变化，旋转会改变
    expect(outcomeReason(flipPiece(state, 'p2', 100))).toBe('unchanged');
    const once = rotatePiece(state, 'p2', 1, 100);
    expect(once.kind).toBe('ok');
    if (once.kind !== 'ok') return;
    expect(once.state.orient.p2).toEqual({ rot: 1, flip: false });
    const twice = rotatePiece(once.state, 'p2', 1, 100);
    expect(twice.kind).toBe('ok');
  });

  it('rotates placed pieces in place only when the result stays legal', () => {
    const lane = LEVEL_BY_ID.get('lane')!;
    // T 形放在参考位置 (0,1) rot=3：在 (0,1) 原地顺时针旋转一次仍然合法
    const state = placeAt(createFreshState(lane.id), 'p2', lane.reference.p2, 1000);
    const anchor = state.placed.p2;
    const rotated = rotatePiece(state, 'p2', 1, 2000);
    expect(rotated.kind).toBe('ok');
    if (rotated.kind !== 'ok') return;
    expect(rotated.action).toBe('rotate');
    expect(rotated.state.placed.p2).toEqual(anchor);
    expect(rotated.state.orient.p2).toEqual({ rot: 0, flip: false });
    expect(rotated.state.moves).toBe(2);
    expect(rotated.state.history).toHaveLength(2);
    // 撤销可以退回旋转前的朝向与步数
    const undone = undo(rotated.state, 2500);
    expect(undone.kind).toBe('ok');
    if (undone.kind !== 'ok') return;
    expect(undone.state.orient.p2).toEqual({ rot: 3, flip: false });
    expect(undone.state.moves).toBe(1);

    // Y 形（p4）贴在右侧边界上：旋转成横向会越界被拒绝，局面不变
    const tight = placeAt(createFreshState(lane.id), 'p4', lane.reference.p4, 1000);
    const rejected = rotatePiece(tight, 'p4', 1, 2000);
    expect(rejected.kind).toBe('rejected');
    if (rejected.kind === 'rejected') {
      expect(rejected.pieceId).toBe('p4');
      expect(rejected.reason).toBe('out-of-bounds');
      expect(rejected.evaluation.valid).toBe(false);
      expect(rejected.state).toBe(tight);
    }
    expect(outcomeReason(rotatePiece(tight, 'p4', -1, 2000))).toBe('rejected');
    // 已放置方块的翻转同样走合法性检查：合法则计步，非法则原样拒绝
    const flipped = flipPiece(tight, 'p4', 2000);
    if (flipped.kind === 'ok') {
      expect(flipped.state.placed.p4).toEqual(tight.placed.p4);
      expect(flipped.state.moves).toBe(2);
    } else {
      expect(flipped.kind).toBe('rejected');
      expect(flipped.state).toBe(tight);
    }
  });

  it('selects pieces, cycles selection and ignores unknown ids', () => {
    const freshState = createFreshState(level.id);
    let state = freshState;
    expect(selectPiece(state, 'ghost')).toBe(state);
    expect(selectPiece(state, null)).toBe(state);
    state = selectPiece(state, 'p2');
    expect(state.selected).toBe('p2');
    expect(selectPiece(state, 'p2')).toBe(state);
    expect(cycleSelection(state, 1).selected).toBe('p3');
    expect(cycleSelection(state, -1).selected).toBe('p1');
    expect(cycleSelection(cycleSelection(state, 1), 1).selected).toBe('p1');
    expect(cycleSelection(selectPiece(state, null), 1).selected).toBe('p1');
    expect(cycleSelection(selectPiece(state, null), -1).selected).toBe('p3');
    expect(selectPiece(state, null).selected).toBeNull();
  });

  it('applyHint auto-places reference pieces in order and counts steps & hints', () => {
    let state = createFreshState(level.id);
    const first = applyHint(state, 1000);
    expect(first.kind).toBe('placed');
    if (first.kind !== 'placed') return;
    expect(first.pieceId).toBe('p1');
    expect(first.placement).toEqual(level.reference.p1);
    expect(first.solvedNow).toBe(false);
    state = first.state;
    expect(state.moves).toBe(1);
    expect(state.hintsUsed).toBe(1);
    expect(state.started).toBe(true);
    expect(state.placed.p1).toEqual({ x: 1, y: 1 });

    const second = applyHint(state, 2000);
    expect(second.kind).toBe('placed');
    if (second.kind !== 'placed') return;
    expect(second.pieceId).toBe('p2');
    state = second.state;
    expect(state.hintsUsed).toBe(2);
    expect(state.moves).toBe(2);

    const third = applyHint(state, 3000);
    expect(third.kind).toBe('placed');
    if (third.kind !== 'placed') return;
    expect(third.pieceId).toBe('p3');
    expect(third.solvedNow).toBe(true);
    expect(third.state.solved).toBe(true);
    expect(third.state.hintsUsed).toBe(3);
    expect(third.state.moves).toBe(3);
    // 计时从 1000ms 首次落子开始，到 3000ms 完成 → 2000ms
    expect(third.state.solvedTimeMs).toBe(2000);
  });

  it('applyHint reports blockers when the remaining reference spot is occupied', () => {
    const refP1Cells = placementCells('l3', level.reference.p1);
    let state = placeAt(createFreshState(level.id), 'p2', level.reference.p2, 1000);
    const altP3 = findValidPlacement(state, 'p3', (evaluation) =>
      evaluation.cells.some((cell) =>
        refP1Cells.some((ref) => ref.x === cell.x && ref.y === cell.y),
      ),
    );
    expect(altP3).not.toBeNull();
    state = placeAt(state, 'p3', altP3!, 2000);
    const hint = applyHint(state, 3000);
    expect(hint.kind).toBe('blocked');
    if (hint.kind !== 'blocked') return;
    expect(hint.pieceId).toBe('p1');
    expect(hint.placement).toEqual(level.reference.p1);
    expect(hint.reason).toBe('overlap');
    expect(hint.blockedBy).toContain('p3');
    expect(hint.state).toBe(state);
  });

  it('applyHint skips a blocked first piece when a later piece can still be placed', () => {
    const refP1Cells = placementCells('l3', level.reference.p1);
    let state = createFreshState(level.id);
    const altP3 = findValidPlacement(state, 'p3', (evaluation) =>
      evaluation.cells.some((cell) =>
        refP1Cells.some((ref) => ref.x === cell.x && ref.y === cell.y),
      ),
    );
    expect(altP3).not.toBeNull();
    state = placeAt(state, 'p3', altP3!, 1000);
    const p1Blocked = !evaluatePlacement(state, 'p1', level.reference.p1)!.valid;
    expect(p1Blocked).toBe(true);
    const p2Fits = evaluatePlacement(state, 'p2', level.reference.p2)!.valid;
    const hint = applyHint(state, 2000);
    if (p2Fits) {
      expect(hint.kind).toBe('placed');
      if (hint.kind === 'placed') {
        expect(hint.pieceId).toBe('p2');
        expect(hint.state.hintsUsed).toBe(1);
      }
    } else {
      expect(hint.kind).toBe('blocked');
    }
  });
});

describe('block-fit progress, prefs and session sanitising', () => {
  it('starts with only the first level unlocked and unlocks the next on solve', () => {
    const progress = createDefaultProgress();
    expect(progress.unlockedCount).toBe(1);
    expect(progress.lastLevelId).toBe(LEVELS[0].id);
    expect(isLevelUnlocked(progress, LEVELS[0].id)).toBe(true);
    expect(isLevelUnlocked(progress, LEVELS[1].id)).toBe(false);
    expect(isLevelUnlocked(progress, 'missing')).toBe(false);

    const first = recordSolve(progress, LEVELS[0].id, 12000, 4);
    expect(first.newBestTime).toBe(true);
    expect(first.newBestMoves).toBe(true);
    expect(first.unlockedNext).toBe(true);
    expect(first.unlockedLevelId).toBe(LEVELS[1].id);
    expect(first.progress.unlockedCount).toBe(2);
    expect(first.progress.completed[LEVELS[0].id]).toEqual({ bestTimeMs: 12000, bestMoves: 4 });
    expect(first.progress.lastLevelId).toBe(LEVELS[0].id);
    expect(isLevelUnlocked(first.progress, LEVELS[1].id)).toBe(true);

    const worse = recordSolve(first.progress, LEVELS[0].id, 20000, 9);
    expect(worse.newBestTime).toBe(false);
    expect(worse.newBestMoves).toBe(false);
    expect(worse.unlockedNext).toBe(false);
    expect(worse.progress.completed[LEVELS[0].id]).toEqual({ bestTimeMs: 12000, bestMoves: 4 });

    const better = recordSolve(first.progress, LEVELS[0].id, 8000, 10);
    expect(better.newBestTime).toBe(true);
    expect(better.newBestMoves).toBe(false);
    expect(better.progress.completed[LEVELS[0].id]).toEqual({ bestTimeMs: 8000, bestMoves: 4 });

    const lastLevel = LEVELS[LEVELS.length - 1].id;
    const unlockedAll = { ...progress, unlockedCount: LEVELS.length };
    const last = recordSolve(unlockedAll, lastLevel, 5000, 3);
    expect(last.unlockedNext).toBe(false);
    expect(last.unlockedLevelId).toBeNull();
    expect(last.progress.unlockedCount).toBe(LEVELS.length);

    const unknown = recordSolve(progress, 'missing', 1000, 1);
    expect(unknown.progress).toBe(progress);
    expect(unknown.unlockedLevelId).toBeNull();
  });

  it('sanitises corrupt progress data', () => {
    expect(sanitizeProgress(null)).toEqual(createDefaultProgress());
    expect(sanitizeProgress('broken')).toEqual(createDefaultProgress());
    expect(sanitizeProgress([1, 2, 3])).toEqual(createDefaultProgress());
    expect(sanitizeProgress({ unlockedCount: -5, completed: 'nope' })).toEqual(
      createDefaultProgress(),
    );
    expect(sanitizeProgress({ unlockedCount: 999 }).unlockedCount).toBe(LEVELS.length);
    expect(sanitizeProgress({ unlockedCount: 2.9 }).unlockedCount).toBe(2);
    expect(sanitizeProgress({ unlockedCount: '3' }).unlockedCount).toBe(1);

    const completed = sanitizeProgress({
      unlockedCount: 1,
      lastLevelId: LEVELS[2].id,
      completed: {
        [LEVELS[0].id]: { bestTimeMs: 9000, bestMoves: 5 },
        [LEVELS[1].id]: { bestTimeMs: -1, bestMoves: 5 },
        [LEVELS[2].id]: { bestTimeMs: 5000, bestMoves: 0 },
        [LEVELS[3].id]: { bestTimeMs: 'fast', bestMoves: 4 },
        ghost: { bestTimeMs: 1000, bestMoves: 2 },
        [LEVELS[4].id]: null,
      },
    });
    expect(Object.keys(completed.completed)).toEqual([LEVELS[0].id]);
    // 第一关已通关 → 至少解锁第二关；lastLevelId 不在解锁范围内则回到默认
    expect(completed.unlockedCount).toBe(2);
    expect(completed.lastLevelId).toBe(LEVELS[0].id);

    const withLast = sanitizeProgress({
      unlockedCount: 4,
      lastLevelId: LEVELS[2].id,
      completed: {},
    });
    expect(withLast.lastLevelId).toBe(LEVELS[2].id);
    expect(withLast.unlockedCount).toBe(4);

    const clamped = sanitizeProgress({
      unlockedCount: 2,
      lastLevelId: LEVELS[0].id,
      completed: { [LEVELS[0].id]: { bestTimeMs: MAX_TIME_MS, bestMoves: 1e9 } },
    });
    expect(clamped.completed[LEVELS[0].id]).toEqual({ bestTimeMs: MAX_TIME_MS, bestMoves: 99999 });
    expect(
      sanitizeProgress({
        completed: { [LEVELS[0].id]: { bestTimeMs: MAX_TIME_MS + 1, bestMoves: 2 } },
      }).completed,
    ).toEqual({});
  });

  it('sanitises prefs', () => {
    expect(sanitizePrefs(null)).toEqual({ showReference: false });
    expect(sanitizePrefs({ showReference: true })).toEqual({ showReference: true });
    expect(sanitizePrefs({ showReference: 'yes' })).toEqual({ showReference: false });
    expect(sanitizePrefs([])).toEqual({ showReference: false });
  });

  it('round-trips a session through serialize / sanitize / restore', () => {
    const level = LEVEL_BY_ID.get('warmup')!;
    let state = createFreshState(level.id);
    state = placeAt(state, 'p1', level.reference.p1, 1000);
    const rotated = rotatePiece(state, 'p2', 1, 1500);
    expect(rotated.kind).toBe('ok');
    if (rotated.kind !== 'ok') return;
    state = pauseClock(rotated.state, 4000, true);
    const saved = serializeSession(state, 99999);
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({
      levelId: level.id,
      moves: 1,
      hintsUsed: 0,
      elapsedMs: 3000,
      started: true,
    });
    expect(saved!.placed.p1).toEqual({ ...level.reference.p1 });
    expect(saved!.placed.p2).toBeUndefined();
    expect(saved!.orient.p2).toEqual({ rot: 1, flip: false });

    const restored = restoreSession(JSON.parse(JSON.stringify(saved)), 50000);
    expect(restored).not.toBeNull();
    expect(restored!.levelId).toBe(level.id);
    expect(restored!.placed).toEqual({ p1: { x: 1, y: 1 } });
    expect(restored!.orient.p1).toEqual({ rot: 0, flip: true });
    expect(restored!.orient.p2).toEqual({ rot: 1, flip: false });
    expect(restored!.moves).toBe(1);
    expect(restored!.elapsedMs).toBe(3000);
    expect(restored!.started).toBe(true);
    expect(restored!.lastResumeAt).toBe(50000);
    expect(restored!.paused).toBe(false);
    expect(restored!.history).toEqual([]);
    expect(getElapsedMs(restored!, 52000)).toBe(5000);
    // 恢复后的局面可以继续玩：把剩下的两块放好即可过关
    let continued = restored!;
    for (const id of ['p2', 'p3']) {
      const outcome = tryPlace(continued, id, level.reference[id], 52000);
      expect(outcome.kind).toBe('ok');
      if (outcome.kind !== 'ok') return;
      continued = outcome.state;
    }
    expect(continued.solved).toBe(true);
  });

  it('restores an untouched session without starting its clock', () => {
    const fresh = createFreshState(LEVELS[0].id);
    const saved = serializeSession(fresh, 1000)!;
    expect(saved.started).toBe(false);
    expect(saved.placed).toEqual({});
    const restored = restoreSession(saved, 5000)!;
    expect(restored.started).toBe(false);
    expect(restored.lastResumeAt).toBeNull();
    expect(getElapsedMs(restored, 9000)).toBe(0);
  });

  it('discards broken, completed or partially invalid sessions', () => {
    expect(sanitizeSession(null)).toBeNull();
    expect(sanitizeSession('nope')).toBeNull();
    expect(sanitizeSession({ levelId: 'missing' })).toBeNull();
    expect(sanitizeSession({ levelId: LEVELS[0].id, placed: 'junk' })).toMatchObject({
      levelId: LEVELS[0].id,
      placed: {},
      moves: 0,
      hintsUsed: 0,
      elapsedMs: 0,
      started: false,
    });

    const solved = solveWithReference(LEVEL_BY_ID.get('warmup')!, 1000);
    expect(serializeSession(solved, 2000)).toBeNull();
    // 手动构造一份「恰好铺满」的存档 → 应被视为已完成而不恢复
    const completedRaw = {
      levelId: 'warmup',
      placed: {
        p1: { ...solved.orient.p1, ...solved.placed.p1 },
        p2: { ...solved.orient.p2, ...solved.placed.p2 },
        p3: { ...solved.orient.p3, ...solved.placed.p3 },
      },
      orient: solved.orient,
      moves: 3,
      hintsUsed: 0,
      elapsedMs: 500,
      started: true,
    };
    expect(sanitizeSession(completedRaw)).toBeNull();
  });

  it('drops individually corrupted placements and clamps counters in a saved session', () => {
    const level = LEVEL_BY_ID.get('warmup')!;
    const raw = {
      levelId: 'warmup',
      orient: { p1: { rot: 9, flip: 'yes' }, p2: { rot: 2, flip: false }, p3: 'bad' },
      placed: {
        // p1：合法参考位置
        p1: { ...level.reference.p1 },
        // p2：{x:1,y:0,rot:0} 在目标格内但与 p1 重叠 → 被丢弃
        p2: { x: 1, y: 0, rot: 0, flip: false },
        // p3：压障碍 → 被丢弃
        p3: { x: 0, y: 0, rot: 0, flip: false },
      },
      moves: -4,
      hintsUsed: 99,
      elapsedMs: 1e12,
      started: 'yes',
    };
    const session = sanitizeSession(raw)!;
    expect(session).not.toBeNull();
    expect(session.placed).toEqual({ p1: { ...level.reference.p1 } });
    expect(session.orient.p1).toEqual({ rot: 0, flip: true });
    expect(session.orient.p2).toEqual({ rot: 2, flip: false });
    expect(session.orient.p3).toEqual({ rot: 0, flip: false });
    expect(session.hintsUsed).toBeLessThanOrEqual(session.moves);
    expect(session.moves).toBe(1);
    expect(session.elapsedMs).toBe(MAX_TIME_MS);
    expect(session.started).toBe(true);
    // 恢复后的状态自洽
    const restored = restoreSession(raw, 1000)!;
    expect(evaluateBoard(restored)).toMatchObject({
      placedCount: 1,
      conflictCount: 0,
      obstacleHits: 0,
      outOfBoundsHits: 0,
      coveredCount: 3,
    });
  });

  it('formats durations and clamps elapsed time against backwards clocks', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(61000)).toBe('01:01');
    expect(formatDuration(3661000)).toBe('1:01:01');
    expect(formatDuration(-5)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
    const state = placeAt(createFreshState(LEVELS[0].id), 'p1', LEVELS[0].reference.p1, 5000);
    expect(getElapsedMs(state, 3000)).toBe(0);
    expect(tickClock(state, 4000)).toBe(state);
    expect(tickClock(state, 5000)).toBe(state);
  });
});
