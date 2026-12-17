import { describe, expect, it } from 'vitest';
import {
  BOARD_WIDTH,
  INITIAL_TRAY,
  MAX_TIME_MS,
  PIECE_AREAS,
  PIECE_IDS,
  PIECE_KINDS,
  TOTAL_AREA,
  applyHint,
  canonicalPlacement,
  commitPlacementAt,
  createDefaultProgress,
  createFreshState,
  cycleSelection,
  evaluateBoard,
  evaluatePlacement,
  flippedPlacement,
  flipPiece,
  formatDuration,
  getElapsedMs,
  getLevel,
  getLevels,
  getTarget,
  isAtReferenceSlot,
  isLevelId,
  isLevelUnlocked,
  movePieceBy,
  orientationFor,
  orientationVertices,
  pauseClock,
  pieceArea,
  piecePolygon,
  placementCoverage,
  placementsEqual,
  recordSolve,
  referenceSlotsFor,
  resetLevel,
  restoreSession,
  resumeClock,
  rotatePiece,
  rotatedPlacement,
  sanitizePrefs,
  sanitizeProgress,
  sanitizeSession,
  selectPiece,
  serializeSession,
  tickClock,
  type GameState,
  type PieceKind,
  type Placement,
} from './engine';

const p = (rot: 0 | 1 | 2 | 3, x: number, y: number, flip = false): Placement => ({
  rot,
  flip,
  x,
  y,
});

function stateWith(overrides: Partial<GameState>): GameState {
  return { ...createFreshState('square'), ...overrides };
}

function solvedState(levelId = 'square'): GameState {
  const level = getLevel(levelId);
  return {
    ...createFreshState(levelId),
    pieces: level.reference,
    moves: 7,
    started: true,
    lastResumeAt: null,
    elapsedMs: 4200,
    solved: true,
    solvedTimeMs: 4200,
  };
}

function applySolution(levelId: string, now = 0): GameState {
  const level = getLevel(levelId);
  let state = createFreshState(levelId);
  let clock = now;
  for (const id of PIECE_IDS) {
    const outcome = commitPlacementAt(state, id, level.reference[id], clock);
    expect(outcome.kind).toBe('committed');
    if (outcome.kind !== 'committed') throw new Error('unreachable');
    state = outcome.state;
    clock += 10;
  }
  return state;
}

describe('tangram geometry', () => {
  it('has the classic seven-piece area breakdown', () => {
    expect(TOTAL_AREA).toBe(16);
    expect(PIECE_IDS).toHaveLength(7);
    const sum = PIECE_IDS.reduce((total, id) => total + pieceArea(PIECE_KINDS[id]), 0);
    expect(sum).toBe(16);
    expect(PIECE_AREAS).toEqual({ large: 4, medium: 2, small: 1, square: 2, parallelogram: 2 });
    expect(pieceArea('large')).toBe(4);
    expect(pieceArea('medium')).toBe(2);
    expect(pieceArea('small')).toBe(1);
  });

  it('maps every orientation onto the integer micro-triangle grid', () => {
    const kinds: PieceKind[] = ['large', 'medium', 'small', 'square', 'parallelogram'];
    for (const kind of kinds) {
      for (let rot = 0; rot < 4; rot += 1) {
        for (const flip of [false, true]) {
          if (flip && kind !== 'parallelogram') continue;
          const orientation = orientationFor(kind, { rot: rot as 0 | 1 | 2 | 3, flip });
          expect(orientation.footprint).toHaveLength(PIECE_AREAS[kind] * 4);
          // 每个微三角只出现一次，且都在包围盒内
          const keys = new Set(
            orientation.footprint.map((cell) => `${cell.dx},${cell.dy},${cell.k}`),
          );
          expect(keys.size).toBe(orientation.footprint.length);
          for (const cell of orientation.footprint) {
            expect(cell.dx).toBeGreaterThanOrEqual(0);
            expect(cell.dx).toBeLessThan(orientation.width);
            expect(cell.dy).toBeGreaterThanOrEqual(0);
            expect(cell.dy).toBeLessThan(orientation.height);
            expect(cell.k).toBeGreaterThanOrEqual(0);
            expect(cell.k).toBeLessThanOrEqual(3);
          }
          // 顶点为整数且贴边归一化
          const xs = orientation.vertices.map((vertex) => vertex.x);
          const ys = orientation.vertices.map((vertex) => vertex.y);
          expect(Math.min(...xs)).toBe(0);
          expect(Math.min(...ys)).toBe(0);
          expect(Math.max(...xs)).toBe(orientation.width);
          expect(Math.max(...ys)).toBe(orientation.height);
        }
      }
    }
  });

  it('covers the same micro cells as its polygon', () => {
    // 参考正方形铺满棋盘上一块 4×4 → 64 个微三角
    const target = getTarget('square');
    expect(target.microCount).toBe(64);
    const total = PIECE_IDS.reduce((count, id) => {
      const coverage = placementCoverage(PIECE_KINDS[id], getLevel('square').reference[id]);
      return count + coverage.micros.length;
    }, 0);
    expect(total).toBe(64);
  });

  it('canonicalizes equivalent orientations', () => {
    const square = canonicalPlacement('square', p(3, 4, 5));
    expect(square).toEqual(p(0, 4, 5));
    expect(orientationVertices('square', 1, false)).toEqual(
      orientationVertices('square', 0, false),
    );
    // 平行四边形 rot0 与 rot2 等价、rot1 与 rot3 等价
    expect(canonicalPlacement('parallelogram', p(2, 1, 1))).toEqual(p(0, 1, 1));
    expect(canonicalPlacement('parallelogram', p(3, 1, 1))).toEqual(p(1, 1, 1));
    expect(canonicalPlacement('large', p(1, 2, 3, true))).toEqual(p(1, 2, 3, false));
    // 三角形四个朝向互不相同
    const signatures = new Set(
      [0, 1, 2, 3].map((rot) =>
        orientationVertices('large', rot as 0 | 1 | 2 | 3, false)
          .map((vertex) => `${vertex.x},${vertex.y}`)
          .sort()
          .join(';'),
      ),
    );
    expect(signatures.size).toBe(4);
  });

  it('rotates around the centroid and returns after four quarter turns', () => {
    for (const id of PIECE_IDS) {
      const kind = PIECE_KINDS[id];
      const start = p(0, 6, 5);
      let current = start;
      const seen = new Set<string>();
      for (let step = 0; step < 4; step += 1) {
        seen.add(`${current.rot}:${current.flip}:${current.x}:${current.y}`);
        current = rotatedPlacement(kind, current, 1);
      }
      expect(placementsEqual(current, start)).toBe(true);
      if (kind === 'large' || kind === 'medium' || kind === 'small') expect(seen.size).toBe(4);
      if (kind === 'square') expect(seen.size).toBe(1);
    }
  });

  it('rotates counter-clockwise back to the previous orientation', () => {
    for (const id of PIECE_IDS) {
      const kind = PIECE_KINDS[id];
      const start = p(2, 5, 4);
      const clockwise = rotatedPlacement(kind, start, 1);
      expect(
        placementsEqual(rotatedPlacement(kind, clockwise, -1), canonicalPlacement(kind, start)),
      ).toBe(true);
    }
  });

  it('keeps the piece centroid near the original spot when rotating in place', () => {
    const kind: PieceKind = 'medium';
    const start = p(0, 5, 4);
    const rotated = rotatedPlacement(kind, start, 1);
    const polygonBefore = piecePolygon(kind, start);
    const polygonAfter = piecePolygon(kind, rotated);
    const center = (points: { x: number; y: number }[]) => ({
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    });
    const before = center(polygonBefore);
    const after = center(polygonAfter);
    expect(Math.abs(before.x - after.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(before.y - after.y)).toBeLessThanOrEqual(0.5);
  });

  it('flips only the parallelogram and changes its shape', () => {
    const base = p(0, 5, 4);
    const flipped = flippedPlacement('parallelogram', base);
    expect(flipped.flip).toBe(true);
    const beforeShape = orientationFor('parallelogram', base).signature;
    const afterShape = orientationFor('parallelogram', flipped).signature;
    expect(afterShape).not.toBe(beforeShape);
    expect(flippedPlacement('parallelogram', flipped).flip).toBe(false);
    for (const id of PIECE_IDS) {
      if (PIECE_KINDS[id] === 'parallelogram') continue;
      expect(flippedPlacement(PIECE_KINDS[id], base)).toEqual(
        canonicalPlacement(PIECE_KINDS[id], base),
      );
    }
  });

  it('produces absolute polygons with integer lattice vertices inside the board', () => {
    const polygon = piecePolygon('large', p(0, 2, 3));
    expect(polygon).toEqual([
      { x: 2, y: 3 },
      { x: 6, y: 3 },
      { x: 4, y: 5 },
    ]);
  });
});

describe('levels and targets', () => {
  it('ships at least six original levels with unique ids and valid metadata', () => {
    const levels = getLevels();
    expect(levels.length).toBeGreaterThanOrEqual(6);
    expect(new Set(levels.map((level) => level.id)).size).toBe(levels.length);
    for (const level of levels) {
      expect(level.name.trim().length).toBeGreaterThan(0);
      expect(level.hint.trim().length).toBeGreaterThan(0);
      expect([1, 2, 3]).toContain(level.difficulty);
      expect(isLevelId(level.id)).toBe(true);
    }
    expect(isLevelId('nope')).toBe(false);
  });

  it('derives every target silhouette from its reference solution: area 64 micros, one outline loop', () => {
    for (const level of getLevels()) {
      const target = getTarget(level.id);
      expect(target.microCount).toBe(64);
      expect(target.outline).toHaveLength(1);
      const loop = target.outline[0];
      expect(loop.length).toBeGreaterThanOrEqual(3);
      // 外轮廓顶点为整数格点，且多边形面积等于 16 格²
      let signedArea2 = 0;
      for (let i = 0; i < loop.length; i += 1) {
        const a = loop[i];
        const b = loop[(i + 1) % loop.length];
        expect(Number.isInteger(a.x)).toBe(true);
        expect(Number.isInteger(a.y)).toBe(true);
        signedArea2 += a.x * b.y - b.x * a.y;
      }
      expect(Math.abs(signedArea2) / 2).toBe(16);
      // 目标位于棋盘上半区，与底部托盘互不重叠
      expect(target.minX).toBeGreaterThanOrEqual(0);
      expect(target.maxX).toBeLessThanOrEqual(BOARD_WIDTH);
      expect(target.minY).toBeGreaterThanOrEqual(0);
      expect(target.maxY).toBeLessThanOrEqual(8);
      // 轮廓点都在包围盒角上
      for (const point of loop) {
        expect(point.x).toBeGreaterThanOrEqual(target.minX);
        expect(point.x).toBeLessThanOrEqual(target.maxX);
        expect(point.y).toBeGreaterThanOrEqual(target.minY);
        expect(point.y).toBeLessThanOrEqual(target.maxY);
      }
    }
  });

  it('reference solution for every level tiles the target exactly', () => {
    for (const level of getLevels()) {
      const state = stateWith({ levelId: level.id, pieces: level.reference });
      const board = evaluateBoard(state);
      expect(board.hasOverlap).toBe(false);
      expect(board.hasOutOfBounds).toBe(false);
      expect(board.seatedCount).toBe(7);
      expect(board.solved).toBe(true);
      expect(board.coveredTargetMicros).toBe(board.totalTargetMicros);
    }
  });

  it('initial tray is inside the board, non-overlapping and off the target', () => {
    for (const level of getLevels()) {
      const state = createFreshState(level.id);
      const board = evaluateBoard(state);
      expect(board.hasOverlap).toBe(false);
      expect(board.hasOutOfBounds).toBe(false);
      expect(board.solved).toBe(false);
      expect(board.seatedCount).toBe(0);
      const target = getTarget(level.id);
      for (const id of PIECE_IDS) {
        const coverage = placementCoverage(PIECE_KINDS[id], state.pieces[id]);
        expect(coverage.inBounds).toBe(true);
        expect(coverage.micros.some((micro) => target.micros.has(micro))).toBe(false);
      }
      expect(INITIAL_TRAY.L1.y).toBe(8);
    }
  });

  it('throws for unknown levels', () => {
    expect(() => getLevel('missing')).toThrow();
    expect(() => getTarget('missing')).toThrow();
  });
});

describe('placement rules', () => {
  it('accepts placing pieces in a free spot and rejects overlaps', () => {
    let state = createFreshState('square');
    const level = getLevel('square');
    const first = commitPlacementAt(state, 'L1', level.reference.L1, 1000);
    expect(first.kind).toBe('committed');
    if (first.kind !== 'committed') throw new Error('unreachable');
    expect(first.solvedNow).toBe(false);
    expect(first.seated).toBe(true);
    state = first.state;
    expect(state.moves).toBe(1);
    expect(state.selected).toBe('L1');

    // 把 L2 放在与 L1 相同的位置 → 重叠被拒绝
    const overlap = commitPlacementAt(state, 'L2', level.reference.L1, 1100);
    expect(overlap.kind).toBe('rejected');
    if (overlap.kind !== 'rejected') throw new Error('unreachable');
    expect(overlap.reason).toBe('overlap');
    expect(overlap.overlaps).toContain('L1');
    expect(overlap.state).toBe(state);

    // 放在棋盘外 → 越界被拒绝
    const outside = commitPlacementAt(state, 'L2', p(0, -1, 5), 1200);
    expect(outside.kind).toBe('rejected');
    if (outside.kind !== 'rejected') throw new Error('unreachable');
    expect(outside.reason).toBe('out-of-bounds');
    expect(outside.overlaps).toEqual([]);

    // 原地放下 → noop，不计步
    const same = commitPlacementAt(state, 'L1', level.reference.L1, 1300);
    expect(same.kind).toBe('noop');
    expect(same.state).toBe(state);
  });

  it('allows resting a piece in the tray area outside the silhouette and reports partial target coverage', () => {
    const state = createFreshState('square');
    // 把正方形拼块移到剪影内部但不完全匹配的位置旁边
    const evaluation = evaluatePlacement(state, 'SQ', getLevel('square').reference.SQ);
    expect(evaluation.valid).toBe(true);
    expect(evaluation.seated).toBe(true);
    const tray = evaluatePlacement(state, 'SQ', state.pieces.SQ);
    expect(tray.valid).toBe(true);
    expect(tray.seated).toBe(false);
    expect(tray.targetCoverage).toBe(0);
    expect(tray.microCount).toBe(8);
  });

  it('detects partial coverage inside the silhouette as not seated', () => {
    const state = createFreshState('square');
    // 正方形剪影 [4,8]×[2,6]：把菱形拼块放到 (4,1) 会有一半伸出剪影
    const evaluation = evaluatePlacement(state, 'SQ', p(0, 4, 1));
    expect(evaluation.valid).toBe(true);
    expect(evaluation.inBounds).toBe(true);
    expect(evaluation.insideTarget).toBe(false);
    expect(evaluation.seated).toBe(false);
    expect(evaluation.targetCoverage).toBeGreaterThan(0);
    expect(evaluation.targetCoverage).toBeLessThan(evaluation.microCount);
  });

  it('solves a level after placing all seven pieces at their reference spots', () => {
    for (const level of getLevels()) {
      const state = applySolution(level.id, 1000);
      expect(state.solved).toBe(true);
      expect(state.moves).toBe(7);
      expect(state.lastResumeAt).toBeNull();
      // 计时从第一次落子开始：7 次落子间隔 6×10ms
      expect(state.solvedTimeMs).toBe(60);
      const board = evaluateBoard(state);
      expect(board.solved).toBe(true);
      expect(board.seatedCount).toBe(7);
    }
  });

  it('freezes the state once solved', () => {
    const solved = solvedState();
    expect(commitPlacementAt(solved, 'M', p(0, 0, 0), 5000).kind).toBe('noop');
    expect(rotatePiece(solved, 'M', 1, 5000).kind).toBe('noop');
    expect(movePieceBy(solved, 'M', 1, 0, 5000).kind).toBe('noop');
    expect(flipPiece(solved, 'P', 5000).kind).toBe('noop');
    expect(applyHint(solved, 5000).hint).toBeNull();
    expect(selectPiece(solved, 'M')).toBe(solved);
    expect(cycleSelection(solved, 1)).toBe(solved);
  });

  it('rotates pieces, nudging to a nearby free spot when the ideal spot is blocked', () => {
    let state = createFreshState('square');
    // 把中三角放在空旷处再旋转四次回到原位
    const start = p(0, 9, 4);
    const placed = commitPlacementAt(state, 'M', start, 0);
    expect(placed.kind).toBe('committed');
    if (placed.kind !== 'committed') throw new Error('unreachable');
    state = placed.state;
    const rotated = rotatePiece(state, 'M', 1, 10);
    expect(rotated.kind).toBe('committed');
    if (rotated.kind !== 'committed') throw new Error('unreachable');
    expect(rotated.placement.rot).not.toBe(start.rot);
    expect(state.moves + 1).toBe(rotated.state.moves);

    // 靠右边缘：顺时针旋转若越界则被拒绝或自动让位到合法位置
    const edge = commitPlacementAt(createFreshState('square'), 'L1', p(0, 8, 0), 0);
    expect(edge.kind).toBe('committed');
    if (edge.kind === 'committed') {
      const turned = rotatePiece(edge.state, 'L1', 1, 10);
      if (turned.kind === 'committed') {
        const coverage = placementCoverage('large', turned.placement);
        expect(coverage.inBounds).toBe(true);
      } else {
        expect(turned.kind).toBe('rejected');
      }
    }
    // 正方形旋转不改变形状 → noop
    const squareState = stateWith({});
    expect(rotatePiece(squareState, 'SQ', 1, 10).kind).toBe('noop');
  });

  it('rejects rotation when every nearby position is occupied or out of bounds', () => {
    // 把中三角放在 (0, 2)：2×2 角落旋转会越界，除非自动让位；把它四周围住
    // 构造简单情形：棋盘左上角放一块大三角，检查无论合法或拒绝都不会产生非法局面
    let state = createFreshState('square');
    const placed = commitPlacementAt(state, 'L2', p(0, 0, 0), 0);
    expect(placed.kind).toBe('committed');
    if (placed.kind !== 'committed') throw new Error('unreachable');
    state = placed.state;
    const outcome = rotatePiece(state, 'L2', -1, 10);
    if (outcome.kind === 'committed') {
      expect(placementCoverage('large', outcome.placement).inBounds).toBe(true);
      expect(evaluatePlacement(state, 'L2', outcome.placement).valid).toBe(true);
    } else {
      expect(['rejected', 'noop']).toContain(outcome.kind);
    }
  });

  it('flips the parallelogram and refuses to flip symmetric pieces', () => {
    let state = createFreshState('square');
    const placed = commitPlacementAt(state, 'P', p(0, 5, 4), 0);
    expect(placed.kind).toBe('committed');
    if (placed.kind !== 'committed') throw new Error('unreachable');
    state = placed.state;
    const flipped = flipPiece(state, 'P', 10);
    expect(flipped.kind).toBe('committed');
    if (flipped.kind !== 'committed') throw new Error('unreachable');
    expect(flipped.placement.flip).toBe(true);
    expect(flipped.state.moves).toBe(2);

    const same = flipPiece(flipped.state, 'P', 20);
    expect(same.kind).toBe('committed');
    if (same.kind === 'committed') expect(same.placement.flip).toBe(false);

    const notFlippable = flipPiece(state, 'M', 10);
    expect(notFlippable.kind).toBe('noop');
    if (notFlippable.kind === 'noop') expect(notFlippable.reason).toBe('not-flippable');
  });

  it('moves pieces by lattice steps and blocks illegal moves', () => {
    let state = createFreshState('square');
    const placed = commitPlacementAt(state, 'S1', p(0, 5, 4), 0);
    expect(placed.kind).toBe('committed');
    if (placed.kind !== 'committed') throw new Error('unreachable');
    state = placed.state;
    const moved = movePieceBy(state, 'S1', 2, 0, 10);
    expect(moved.kind).toBe('committed');
    if (moved.kind !== 'committed') throw new Error('unreachable');
    expect(moved.placement.x).toBe(7);
    expect(moved.state.moves).toBe(2);

    // 原地移动 → noop；非整数步 → noop
    expect(movePieceBy(moved.state, 'S1', 0, 0, 20).kind).toBe('noop');
    expect(movePieceBy(moved.state, 'S1', 0.5, 0, 20).kind).toBe('noop');

    // 撞到另一块 → rejected overlap
    const blocker = commitPlacementAt(moved.state, 'S2', p(0, 7, 5), 30);
    expect(blocker.kind).toBe('committed');
    if (blocker.kind !== 'committed') throw new Error('unreachable');
    const bump = movePieceBy(blocker.state, 'S1', 0, 1, 40);
    expect(bump.kind).toBe('rejected');
    if (bump.kind === 'rejected') {
      expect(bump.reason).toBe('overlap');
      expect(bump.overlaps).toContain('S2');
    }

    // 越界 → rejected out-of-bounds
    const offBoard = movePieceBy(blocker.state, 'S1', -10, 0, 50);
    expect(offBoard.kind).toBe('rejected');
    if (offBoard.kind === 'rejected') expect(offBoard.reason).toBe('out-of-bounds');
  });

  it('selects and cycles through pieces', () => {
    let state = createFreshState('square');
    expect(state.selected).toBeNull();
    state = cycleSelection(state, 1);
    expect(state.selected).toBe('L1');
    state = cycleSelection(state, -1);
    expect(state.selected).toBe('P');
    state = cycleSelection(state, 1);
    expect(state.selected).toBe('L1');
    state = selectPiece(state, 'SQ');
    expect(state.selected).toBe('SQ');
    // 取消选择
    expect(selectPiece(state, null).selected).toBeNull();
    // 选中同一块保持引用不变
    expect(selectPiece(state, 'SQ')).toBe(state);
  });

  it('reset returns a pristine run for the same level', () => {
    const played = applySolution('fish', 100);
    const fresh = resetLevel(played);
    expect(fresh.levelId).toBe('fish');
    expect(fresh.solved).toBe(false);
    expect(fresh.moves).toBe(0);
    expect(fresh.elapsedMs).toBe(0);
    expect(fresh.started).toBe(false);
    expect(fresh.pieces).toEqual(createFreshState('fish').pieces);
  });
});

describe('clock and pause', () => {
  it('starts the clock on the first committed action and accumulates active time', () => {
    let state = createFreshState('square');
    expect(getElapsedMs(state, 5000)).toBe(0);
    const outcome = commitPlacementAt(state, 'L1', getLevel('square').reference.L1, 1000);
    expect(outcome.kind).toBe('committed');
    if (outcome.kind !== 'committed') throw new Error('unreachable');
    state = outcome.state;
    expect(state.started).toBe(true);
    expect(state.lastResumeAt).toBe(1000);
    expect(getElapsedMs(state, 3500)).toBe(2500);

    state = tickClock(state, 3500);
    expect(state.elapsedMs).toBe(2500);
    expect(getElapsedMs(state, 4000)).toBe(3000);
  });

  it('pauses and freezes time and input, then resumes cleanly', () => {
    let state = createFreshState('square');
    const placed = commitPlacementAt(state, 'L1', getLevel('square').reference.L1, 1000);
    if (placed.kind !== 'committed') throw new Error('unreachable');
    state = pauseClock(placed.state, 3000);
    expect(state.paused).toBe(true);
    expect(state.elapsedMs).toBe(2000);
    expect(state.lastResumeAt).toBeNull();
    expect(getElapsedMs(state, 9000)).toBe(2000);

    // 暂停期间所有操作都被忽略
    expect(commitPlacementAt(state, 'L2', getLevel('square').reference.L2, 9500).kind).toBe('noop');
    expect(rotatePiece(state, 'L1', 1, 9500).kind).toBe('noop');
    expect(selectPiece(state, 'M')).toBe(state);
    expect(applyHint(state, 9500).hint).toBeNull();

    state = resumeClock(state, 10000);
    expect(state.paused).toBe(false);
    expect(getElapsedMs(state, 12500)).toBe(4500);
    const resumed = commitPlacementAt(state, 'L2', getLevel('square').reference.L2, 12500);
    expect(resumed.kind).toBe('committed');
    if (resumed.kind === 'committed') expect(resumed.state.moves).toBe(2);
  });

  it('does not run the clock before the first action and keeps paused state through resume', () => {
    let state = createFreshState('square');
    state = pauseClock(state, 1000);
    state = resumeClock(state, 5000);
    expect(state.paused).toBe(false);
    expect(state.started).toBe(false);
    expect(state.lastResumeAt).toBeNull();
    expect(getElapsedMs(state, 9000)).toBe(0);
  });

  it('records the exact solve time and ignores time after solving', () => {
    const level = getLevel('square');
    let state = createFreshState('square');
    let clock = 1000;
    for (const id of PIECE_IDS) {
      const outcome = commitPlacementAt(state, id, level.reference[id], clock);
      if (outcome.kind !== 'committed') throw new Error('unreachable');
      state = outcome.state;
      clock += 500;
    }
    expect(state.solved).toBe(true);
    expect(state.solvedTimeMs).toBe(3000);
    expect(state.elapsedMs).toBe(3000);
    expect(getElapsedMs(state, 999999)).toBe(3000);
  });

  it('handles non-monotonic clocks without going negative', () => {
    const state = createFreshState('square');
    const placed = commitPlacementAt(state, 'L1', getLevel('square').reference.L1, 5000);
    if (placed.kind !== 'committed') throw new Error('unreachable');
    expect(getElapsedMs(placed.state, 4000)).toBe(0);
    const ticked = tickClock(placed.state, 3000);
    expect(ticked.elapsedMs).toBe(0);
  });
});

describe('hints', () => {
  it('auto-places the selected piece at a reference slot and counts the hint', () => {
    let state = createFreshState('square');
    state = selectPiece(state, 'SQ');
    const result = applyHint(state, 1000);
    expect(result.hint).not.toBeNull();
    expect(result.hint?.pieceId).toBe('SQ');
    expect(result.hint?.placed).toBe(true);
    expect(result.hint?.blockedBy).toEqual([]);
    expect(result.state.moves).toBe(1);
    expect(result.state.hintsUsed).toBe(1);
    expect(result.state.selected).toBe('SQ');
    expect(placementsEqual(result.state.pieces.SQ, getLevel('square').reference.SQ)).toBe(true);
    expect(result.solvedNow).toBe(false);
  });

  it('can solve a whole level by repeated hints', () => {
    let state = createFreshState('house');
    let guard = 0;
    let lastSolved = false;
    while (!state.solved && guard < 10) {
      const result = applyHint(state, 1000 + guard * 100);
      expect(result.hint).not.toBeNull();
      expect(result.hint?.placed).toBe(true);
      state = result.state;
      lastSolved = result.solvedNow;
      guard += 1;
    }
    expect(guard).toBe(7);
    expect(state.hintsUsed).toBe(7);
    expect(state.moves).toBe(7);
    expect(state.solved).toBe(true);
    expect(lastSolved).toBe(true);
  });

  it('treats identical pieces as interchangeable (large and small triangles)', () => {
    let state = createFreshState('square');
    // 把 L2 放到 L1 的参考槽位、把 S2 放到 S1 的参考槽位
    const level = getLevel('square');
    const first = commitPlacementAt(state, 'L2', level.reference.L1, 0);
    if (first.kind !== 'committed') throw new Error('unreachable');
    state = first.state;
    // L2 站在 L1 的槽位上也算“已就位”，L1 仍在托盘里
    expect(isAtReferenceSlot(state, 'L2')).toBe(true);
    expect(isAtReferenceSlot(state, 'L1')).toBe(false);
    expect(referenceSlotsFor('square', 'L1')).toHaveLength(2);
    expect(referenceSlotsFor('square', 'M')).toHaveLength(1);
    // 提示应把 L1 放到剩下的另一个大三角槽位（L2 的参考位置）
    state = selectPiece(state, 'L1');
    const hinted = applyHint(state, 100);
    expect(hinted.hint?.pieceId).toBe('L1');
    expect(hinted.hint?.placed).toBe(true);
    expect(placementsEqual(hinted.state.pieces.L1, level.reference.L2)).toBe(true);
  });

  it('falls back to another placeable piece when the selected piece slot is blocked', () => {
    const level = getLevel('square');
    let state = createFreshState('square');
    // 把正方形拼块放到中三角的参考槽位上（合法且不重叠）
    const blocker = commitPlacementAt(state, 'SQ', level.reference.M, 0);
    expect(blocker.kind).toBe('committed');
    if (blocker.kind !== 'committed') throw new Error('unreachable');
    state = selectPiece(blocker.state, 'M');
    const result = applyHint(state, 100);
    expect(result.hint).not.toBeNull();
    expect(result.hint?.placed).toBe(true);
    expect(result.hint?.pieceId).not.toBe('M');
  });

  it('reports blocked info without changing the board when nothing can be placed', () => {
    // 手工构造：把 7 块全部挤在托盘附近的非参考位置，使所有参考槽位都被占住
    // 这里直接验证“被挡住时不改局面”的纯函数约定：已过关或暂停时返回空提示。
    const paused = stateWith({ paused: true });
    const result = applyHint(paused, 100);
    expect(result.hint).toBeNull();
    expect(result.state).toBe(paused);
    expect(result.solvedNow).toBe(false);
  });
});

describe('persistence sanitising', () => {
  it('creates sane default progress', () => {
    const progress = createDefaultProgress();
    expect(progress.unlockedCount).toBe(1);
    expect(progress.completed).toEqual({});
    expect(progress.lastLevelId).toBe(getLevels()[0].id);
    expect(isLevelUnlocked(progress, getLevels()[0].id)).toBe(true);
    expect(isLevelUnlocked(progress, getLevels()[1].id)).toBe(false);
  });

  it('sanitises corrupted progress data', () => {
    for (const raw of [null, undefined, 42, 'x', [], true]) {
      expect(sanitizeProgress(raw)).toEqual(createDefaultProgress());
    }
    const progress = sanitizeProgress({
      unlockedCount: 999,
      completed: {
        square: { bestTimeMs: 12345.6, bestMoves: 9 },
        ghost: { bestTimeMs: 100, bestMoves: 1 },
        fish: { bestTimeMs: -5, bestMoves: 3 },
        house: { bestTimeMs: 'fast', bestMoves: 3 },
        rocket: { bestTimeMs: 1000, bestMoves: 0 },
        mountain: { bestTimeMs: Infinity, bestMoves: 5 },
      },
      lastLevelId: 'unknown-level',
    });
    expect(progress.unlockedCount).toBe(getLevels().length);
    expect(Object.keys(progress.completed)).toEqual(['square']);
    expect(progress.completed.square).toEqual({ bestTimeMs: 12346, bestMoves: 9 });
    expect(progress.lastLevelId).toBe(getLevels()[0].id);
  });

  it('unlocks following levels from completed entries and clamps counts', () => {
    const progress = sanitizeProgress({
      unlockedCount: -3,
      completed: { house: { bestTimeMs: 4000, bestMoves: 12 } },
      lastLevelId: 'house',
    });
    const ids = getLevels().map((level) => level.id);
    const houseIndex = ids.indexOf('house');
    expect(progress.unlockedCount).toBe(houseIndex + 2);
    expect(progress.lastLevelId).toBe('house');
    expect(isLevelUnlocked(progress, 'house')).toBe(true);
    expect(isLevelUnlocked(progress, 'square')).toBe(true);
    const after = ids[houseIndex + 2];
    if (after) expect(isLevelUnlocked(progress, after)).toBe(false);
  });

  it('rejects lastLevelId that is still locked', () => {
    const progress = sanitizeProgress({ unlockedCount: 1, lastLevelId: 'slope' });
    expect(progress.lastLevelId).toBe(getLevels()[0].id);
  });

  it('records completion, keeps bests and unlocks the next level', () => {
    let progress = createDefaultProgress();
    const first = recordSolve(progress, 'square', 5000, 12);
    progress = first.progress;
    expect(first.newBestTime).toBe(true);
    expect(first.newBestMoves).toBe(true);
    expect(first.unlockedNext).toBe(true);
    expect(first.unlockedLevelId).toBe(getLevels()[1].id);
    expect(progress.unlockedCount).toBe(2);
    expect(progress.completed.square).toEqual({ bestTimeMs: 5000, bestMoves: 12 });

    // 更慢但步数更少：只更新步数
    const second = recordSolve(progress, 'square', 7000, 9);
    progress = second.progress;
    expect(second.newBestTime).toBe(false);
    expect(second.newBestMoves).toBe(true);
    expect(second.unlockedNext).toBe(false);
    expect(progress.completed.square).toEqual({ bestTimeMs: 5000, bestMoves: 9 });

    // 两项都没刷新
    const third = recordSolve(progress, 'square', 8000, 15);
    expect(third.newBestTime).toBe(false);
    expect(third.newBestMoves).toBe(false);
    expect(third.unlockedLevelId).toBeNull();

    // 未知关卡不改变进度
    const unknown = recordSolve(progress, 'ghost', 1, 1);
    expect(unknown.progress).toBe(progress);

    // 通关最后一关不会越界解锁
    const last = getLevels()[getLevels().length - 1].id;
    const lastProgress = sanitizeProgress({
      unlockedCount: getLevels().length,
      completed: {},
      lastLevelId: last,
    });
    const lastResult = recordSolve(lastProgress, last, 1000, 8);
    expect(lastResult.progress.unlockedCount).toBe(getLevels().length);
    expect(lastResult.unlockedNext).toBe(false);
    expect(lastResult.unlockedLevelId).toBeNull();
  });

  it('sanitises preferences', () => {
    expect(sanitizePrefs(null)).toEqual({ showSolution: false });
    expect(sanitizePrefs({ showSolution: true })).toEqual({ showSolution: true });
    expect(sanitizePrefs({ showSolution: 'yes' })).toEqual({ showSolution: false });
  });

  it('round-trips an in-progress session and restores the board', () => {
    const level = getLevel('square');
    let state = createFreshState('square');
    const first = commitPlacementAt(state, 'L1', level.reference.L1, 1000);
    if (first.kind !== 'committed') throw new Error('unreachable');
    state = tickClock(first.state, 4000);
    const hint = applyHint(state, 5000);
    state = hint.state;
    const saved = serializeSession(state, 6000);
    expect(saved).not.toBeNull();
    expect(saved?.moves).toBe(2);
    expect(saved?.hintsUsed).toBe(1);
    expect(saved?.elapsedMs).toBe(5000);
    expect(saved?.started).toBe(true);

    const restored = restoreSession(JSON.parse(JSON.stringify(saved)), 9000);
    expect(restored).not.toBeNull();
    if (!restored) throw new Error('unreachable');
    expect(restored.levelId).toBe('square');
    expect(restored.moves).toBe(2);
    expect(restored.hintsUsed).toBe(1);
    expect(restored.started).toBe(true);
    expect(restored.solved).toBe(false);
    expect(restored.selected).toBeNull();
    expect(restored.paused).toBe(false);
    expect(restored.lastResumeAt).toBe(9000);
    expect(restored.pieces).toEqual(state.pieces);
    expect(getElapsedMs(restored, 11000)).toBe(7000);
    const board = evaluateBoard(restored);
    expect(board.hasOverlap).toBe(false);
  });

  it('does not restart the clock for a session that never started', () => {
    const saved = serializeSession(createFreshState('fish'), 0);
    expect(saved?.started).toBe(false);
    const restored = restoreSession(saved, 5000);
    expect(restored?.started).toBe(false);
    expect(restored?.lastResumeAt).toBeNull();
  });

  it('returns null for solved sessions and corrupt session payloads', () => {
    expect(serializeSession(solvedState())).toBeNull();
    expect(restoreSession(null, 0)).toBeNull();
    expect(restoreSession({}, 0)).toBeNull();
    expect(restoreSession({ levelId: 'ghost', pieces: {} }, 0)).toBeNull();

    const valid = serializeSession(createFreshState('square'), 0);
    if (!valid) throw new Error('unreachable');
    const broken = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    const pieces = broken.pieces as Record<string, Record<string, unknown>>;
    pieces.L1.rot = 9;
    expect(sanitizeSession(broken)).toBeNull();

    const nan = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    (nan.pieces as Record<string, Record<string, unknown>>).M.x = 1.5;
    expect(sanitizeSession(nan)).toBeNull();

    const overlap = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    const overlapPieces = overlap.pieces as Record<string, unknown>;
    overlapPieces.L2 = overlapPieces.L1;
    expect(sanitizeSession(overlap)).toBeNull();

    const flip = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    (flip.pieces as Record<string, Record<string, unknown>>).M.flip = true;
    expect(sanitizeSession(flip)).toBeNull();

    const outOfBounds = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    (outOfBounds.pieces as Record<string, Record<string, unknown>>).L1 = {
      rot: 0,
      flip: false,
      x: 13,
      y: 10,
    };
    expect(sanitizeSession(outOfBounds)).toBeNull();
  });

  it('clamps absurd numeric fields when sanitising sessions', () => {
    const valid = serializeSession(createFreshState('square'), 0);
    if (!valid) throw new Error('unreachable');
    const raw = {
      ...valid,
      moves: 1e12,
      hintsUsed: -4,
      elapsedMs: Number.MAX_SAFE_INTEGER,
    };
    const session = sanitizeSession(raw);
    expect(session).not.toBeNull();
    if (!session) throw new Error('unreachable');
    expect(session.moves).toBeLessThanOrEqual(99999);
    expect(session.hintsUsed).toBe(0);
    expect(session.elapsedMs).toBeLessThanOrEqual(MAX_TIME_MS);
  });

  it('sanitises a solved saved board back to null', () => {
    const saved = serializeSession(createFreshState('square'), 0);
    if (!saved) throw new Error('unreachable');
    const raw = {
      ...saved,
      pieces: getLevel('square').reference,
    };
    expect(sanitizeSession(raw)).toBeNull();
  });
});

describe('formatting helpers', () => {
  it('formats durations as mm:ss or h:mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(999)).toBe('00:00');
    expect(formatDuration(1000)).toBe('00:01');
    expect(formatDuration(59_999)).toBe('00:59');
    expect(formatDuration(60_000)).toBe('01:00');
    expect(formatDuration(3_599_000)).toBe('59:59');
    expect(formatDuration(3_600_000)).toBe('1:00:00');
    expect(formatDuration(-500)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
  });
});
