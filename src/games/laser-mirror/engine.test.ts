import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DIRECTIONS,
  FIRST_LEVEL_ID,
  LEVELS,
  LEVEL_COUNT,
  MAX_STEPS,
  MAX_TIME_MS,
  TIER_LABELS,
  cellAt,
  createDefaultProgress,
  createInitialOrientations,
  createLevelState,
  createSolutionOrientations,
  directionVector,
  effectiveOrientation,
  evaluateOrientations,
  flipOrientation,
  formatTime,
  getElapsedMs,
  getLevel,
  getLevelIndexById,
  getLevelTier,
  isDirection,
  isLevelId,
  isLevelUnlocked,
  isMirrorOrientation,
  maxTraceSteps,
  pauseClock,
  recordSolve,
  reflectDirection,
  restoreSession,
  resumeClock,
  rotateMirror,
  sanitizeOrientations,
  sanitizeProgress,
  sanitizeSession,
  sanitizeSettings,
  selectProgressLevel,
  serializeSession,
  toggleMirrorOrientation,
  traceBeam,
  validateLevelDefinition,
  type Direction,
  type GameState,
  type LevelDefinition,
  type MirrorOrientation,
  type Progress,
} from './engine';

function makeLevel(overrides: Partial<LevelDefinition> = {}): LevelDefinition {
  return {
    id: 'test-level',
    name: '测试关',
    cols: 5,
    rows: 5,
    par: 0,
    walls: [],
    emitters: [],
    mirrors: [],
    targets: [],
    hazards: [],
    solution: {},
    ...overrides,
  };
}

function freshState(levelId = FIRST_LEVEL_ID, now = 0): GameState {
  const level = getLevel(levelId);
  if (!level) throw new Error(`missing level ${levelId}`);
  return createLevelState(level, now, true);
}

function bruteForceSolutions(level: LevelDefinition): Record<string, MirrorOrientation>[] {
  const rotatable = level.mirrors.filter((mirror) => mirror.rotatable);
  const solutions: Record<string, MirrorOrientation>[] = [];
  for (let mask = 0; mask < 1 << rotatable.length; mask += 1) {
    const orientations: Record<string, MirrorOrientation> = {};
    rotatable.forEach((mirror, index) => {
      orientations[mirror.id] = mask & (1 << index) ? '\\' : '/';
    });
    if (evaluateOrientations(level, orientations).solved) solutions.push(orientations);
  }
  return solutions;
}

describe('reflection table', () => {
  const slash: Record<Direction, Direction> = {
    up: 'right',
    right: 'up',
    down: 'left',
    left: 'down',
  };
  const backslash: Record<Direction, Direction> = {
    up: 'left',
    right: 'down',
    down: 'right',
    left: 'up',
  };

  it('reflects all four directions correctly for both mirror orientations', () => {
    for (const direction of DIRECTIONS) {
      expect(reflectDirection(direction, '/')).toBe(slash[direction]);
      expect(reflectDirection(direction, '\\')).toBe(backslash[direction]);
    }
  });

  it('keeps every reflection reversible (involution) and never returns the incoming direction', () => {
    for (const orientation of ['/', '\\'] as const) {
      for (const direction of DIRECTIONS) {
        const once = reflectDirection(direction, orientation);
        expect(once).not.toBe(direction);
        expect(reflectDirection(once, orientation)).toBe(direction);
      }
    }
  });

  it('flips mirror orientation between / and backslash', () => {
    expect(flipOrientation('/')).toBe('\\');
    expect(flipOrientation('\\')).toBe('/');
    expect(flipOrientation(flipOrientation('/'))).toBe('/');
  });

  it('validates direction and orientation guards and vectors', () => {
    for (const direction of DIRECTIONS) expect(isDirection(direction)).toBe(true);
    expect(isDirection('north')).toBe(false);
    expect(isDirection(1)).toBe(false);
    expect(isMirrorOrientation('/')).toBe(true);
    expect(isMirrorOrientation('\\')).toBe(true);
    expect(isMirrorOrientation('|')).toBe(false);
    expect(isMirrorOrientation(null)).toBe(false);
    expect(directionVector('up')).toEqual({ x: 0, y: -1 });
    expect(directionVector('right')).toEqual({ x: 1, y: 0 });
    expect(directionVector('down')).toEqual({ x: 0, y: 1 });
    expect(directionVector('left')).toEqual({ x: -1, y: 0 });
  });
});

describe('ray tracing', () => {
  it('traces a straight beam to the grid edge and records no reflections', () => {
    const level = makeLevel({
      emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
      targets: [{ id: 't1', x: 2, y: 1 }],
    });
    const trace = traceBeam(level, level.emitters[0], {});
    expect(trace.stop).toBe('edge');
    expect(trace.looped).toBe(false);
    expect(trace.litTargetIds).toEqual(['t1']);
    expect(trace.hitHazardIds).toEqual([]);
    expect(trace.reflections).toEqual([]);
    expect(trace.path).toEqual([
      { x: 0.5, y: 1.5 },
      { x: 1.5, y: 1.5 },
      { x: 2.5, y: 1.5 },
      { x: 3.5, y: 1.5 },
      { x: 4.5, y: 1.5 },
      { x: 5, y: 1.5 },
    ]);
  });

  it('stops at a wall and ends at the boundary midpoint without entering the wall cell', () => {
    const level = makeLevel({
      walls: [{ x: 3, y: 2 }],
      emitters: [{ id: 'e1', x: 0, y: 2, dir: 'right' }],
    });
    const trace = traceBeam(level, level.emitters[0], {});
    expect(trace.stop).toBe('wall');
    expect(trace.path.at(-1)).toEqual({ x: 3, y: 2.5 });
    expect(trace.path).toEqual([
      { x: 0.5, y: 2.5 },
      { x: 1.5, y: 2.5 },
      { x: 2.5, y: 2.5 },
      { x: 3, y: 2.5 },
    ]);
    expect(trace.steps).toBe(3);
  });

  it('stops at all four grid edges with the correct boundary midpoint', () => {
    const cases: Array<{ dir: Direction; x: number; y: number; end: { x: number; y: number } }> = [
      { dir: 'up', x: 2, y: 0, end: { x: 2.5, y: 0 } },
      { dir: 'right', x: 4, y: 2, end: { x: 5, y: 2.5 } },
      { dir: 'down', x: 2, y: 4, end: { x: 2.5, y: 5 } },
      { dir: 'left', x: 0, y: 2, end: { x: 0, y: 2.5 } },
    ];
    for (const item of cases) {
      const level = makeLevel({ emitters: [{ id: 'e1', x: item.x, y: item.y, dir: item.dir }] });
      const trace = traceBeam(level, level.emitters[0], {});
      expect(trace.stop).toBe('edge');
      expect(trace.path.at(-1)).toEqual(item.end);
    }
  });

  it('reflects off / and \\ mirrors and bends the path through each target', () => {
    const level = makeLevel({
      cols: 5,
      rows: 5,
      emitters: [{ id: 'e1', x: 0, y: 2, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 2, y: 2, rotatable: true, orientation: '/' }],
      targets: [{ id: 't1', x: 2, y: 0 }],
    });
    const up = traceBeam(level, level.emitters[0], { m1: '/' });
    expect(up.stop).toBe('edge');
    expect(up.litTargetIds).toEqual(['t1']);
    expect(up.reflections).toEqual([
      { x: 2, y: 2, mirrorId: 'm1', incoming: 'right', outgoing: 'up', fixed: false },
    ]);
    expect(up.path).toEqual([
      { x: 0.5, y: 2.5 },
      { x: 1.5, y: 2.5 },
      { x: 2.5, y: 2.5 },
      { x: 2.5, y: 1.5 },
      { x: 2.5, y: 0.5 },
      { x: 2.5, y: 0 },
    ]);

    const down = traceBeam(level, level.emitters[0], { m1: '\\' });
    expect(down.stop).toBe('edge');
    expect(down.litTargetIds).toEqual([]);
    expect(down.path.at(-1)).toEqual({ x: 2.5, y: 5 });
  });

  it('bends through a chain of mirrors in several directions', () => {
    const level = makeLevel({
      cols: 6,
      rows: 6,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [
        { id: 'm1', x: 3, y: 0, rotatable: true, orientation: '\\' },
        { id: 'm2', x: 3, y: 3, rotatable: true, orientation: '/' },
        { id: 'm3', x: 1, y: 3, rotatable: true, orientation: '\\' },
        { id: 'm4', x: 1, y: 1, rotatable: true, orientation: '/' },
      ],
      targets: [
        { id: 't1', x: 2, y: 0 },
        { id: 't2', x: 2, y: 3 },
        { id: 't3', x: 1, y: 2 },
      ],
    });
    const orientations = { m1: '\\', m2: '/', m3: '\\', m4: '/' } as const;
    const trace = traceBeam(level, level.emitters[0], orientations);
    expect(trace.stop).toBe('edge');
    expect(trace.reflections.map((r) => `${r.mirrorId}:${r.incoming}->${r.outgoing}`)).toEqual([
      'm1:right->down',
      'm2:down->left',
      'm3:left->up',
      'm4:up->right',
    ]);
    expect(trace.litTargetIds).toEqual(['t1', 't2', 't3']);
    expect(trace.path.at(-1)).toEqual({ x: 6, y: 1.5 });
  });

  it('ignores orientations for fixed mirrors and uses fixed orientation', () => {
    const level = makeLevel({
      cols: 5,
      rows: 5,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [{ id: 'f1', x: 2, y: 0, rotatable: false, orientation: '\\' }],
      targets: [{ id: 't1', x: 2, y: 2 }],
      hazards: [{ id: 'h1', x: 4, y: 4 }],
    });
    // A fixed mirror at (2,0) turns right->down; passing through the target at (2,2).
    const trace = traceBeam(level, level.emitters[0], { f1: '/' });
    expect(trace.reflections[0]).toMatchObject({
      mirrorId: 'f1',
      incoming: 'right',
      outgoing: 'down',
      fixed: true,
    });
    expect(trace.litTargetIds).toEqual(['t1']);
    expect(trace.stop).toBe('edge');
    expect(trace.path.at(-1)).toEqual({ x: 2.5, y: 5 });
  });

  it('falls back to the initial orientation when an orientation entry is missing or invalid', () => {
    const level = makeLevel({
      emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 2, y: 1, rotatable: true, orientation: '\\' }],
      targets: [{ id: 't1', x: 2, y: 3 }],
    });
    const cases: Record<string, MirrorOrientation>[] = [
      {},
      { m1: '|' as unknown as MirrorOrientation },
    ];
    for (const orientations of cases) {
      const evaluation = evaluateOrientations(level, orientations);
      expect(evaluation.litTargets).toEqual(['t1']);
      expect(evaluation.solved).toBe(true);
    }
  });

  it('absorbs the beam at a hazard and stops the trace there', () => {
    const level = makeLevel({
      emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
      targets: [{ id: 't1', x: 1, y: 1 }],
      hazards: [{ id: 'h1', x: 3, y: 1 }],
    });
    const trace = traceBeam(level, level.emitters[0], {});
    expect(trace.stop).toBe('hazard');
    expect(trace.hitHazardIds).toEqual(['h1']);
    expect(trace.litTargetIds).toEqual(['t1']);
    expect(trace.path.at(-1)).toEqual({ x: 3.5, y: 1.5 });
    const evaluation = evaluateOrientations(level, {});
    expect(evaluation.allTargetsLit).toBe(true);
    expect(evaluation.hazardFree).toBe(false);
    expect(evaluation.solved).toBe(false);
  });

  it('detects an endless mirror cycle via the loop guard instead of hanging', () => {
    // A 2x2 mirror loop around the emitter: the beam returns to the emitter cell with the
    // same outgoing direction and must terminate as a loop within the step cap.
    const level = makeLevel({
      cols: 4,
      rows: 4,
      emitters: [{ id: 'e1', x: 0, y: 2, dir: 'up' }],
      mirrors: [
        { id: 'm1', x: 0, y: 1, rotatable: true, orientation: '/' },
        { id: 'm2', x: 1, y: 1, rotatable: true, orientation: '\\' },
        { id: 'm3', x: 1, y: 3, rotatable: true, orientation: '/' },
        { id: 'm4', x: 0, y: 3, rotatable: true, orientation: '\\' },
      ],
      targets: [{ id: 't1', x: 3, y: 0 }],
    });
    const orientations = createInitialOrientations(level);
    const trace = traceBeam(level, level.emitters[0], orientations);
    expect(trace.stop).toBe('loop');
    expect(trace.looped).toBe(true);
    expect(trace.steps).toBeLessThanOrEqual(maxTraceSteps(level));
    expect(trace.path.length).toBe(trace.steps + 1);
    expect(trace.path[0]).toEqual({ x: 0.5, y: 2.5 });
    expect(trace.path.at(-1)).toEqual({ x: 0.5, y: 2.5 });
    expect(trace.path).toEqual([
      { x: 0.5, y: 2.5 },
      { x: 0.5, y: 1.5 },
      { x: 1.5, y: 1.5 },
      { x: 1.5, y: 2.5 },
      { x: 1.5, y: 3.5 },
      { x: 0.5, y: 3.5 },
      { x: 0.5, y: 2.5 },
    ]);
    expect(trace.litTargetIds).toEqual([]);
    const evaluation = evaluateOrientations(level, orientations);
    expect(evaluation.solved).toBe(false);
    expect(maxTraceSteps(level)).toBe(4 * 4 * 4 + 8);
  });

  it('lets a beam pass straight through emitter cells without absorbing it', () => {
    const level = makeLevel({
      emitters: [
        { id: 'e1', x: 0, y: 1, dir: 'right' },
        { id: 'e2', x: 2, y: 1, dir: 'down' },
      ],
      targets: [{ id: 't1', x: 4, y: 1 }],
    });
    const evaluation = evaluateOrientations(level, {});
    expect(evaluation.beams[0].stop).toBe('edge');
    expect(evaluation.beams[0].litTargetIds).toEqual(['t1']);
    expect(evaluation.beams[1].stop).toBe('edge');
    expect(evaluation.solved).toBe(true);
  });

  it('combines multiple emitters independently (union of lit targets and hazards)', () => {
    const level = makeLevel({
      cols: 6,
      rows: 6,
      emitters: [
        { id: 'e1', x: 0, y: 0, dir: 'right' },
        { id: 'e2', x: 5, y: 5, dir: 'left' },
      ],
      mirrors: [
        { id: 'm1', x: 3, y: 0, rotatable: true, orientation: '/' },
        { id: 'm2', x: 1, y: 5, rotatable: true, orientation: '/' },
      ],
      targets: [
        { id: 't1', x: 2, y: 0 },
        { id: 't2', x: 3, y: 3 },
        { id: 't3', x: 1, y: 2 },
      ],
      hazards: [{ id: 'h1', x: 5, y: 3 }],
    });
    const solved = evaluateOrientations(level, { m1: '\\', m2: '\\' });
    expect(solved.litTargets).toEqual(['t1', 't2', 't3']);
    expect(solved.hitHazards).toEqual([]);
    expect(solved.solved).toBe(true);
    expect(solved.beams[0].litTargetIds).toEqual(['t1', 't2']);
    expect(solved.beams[1].litTargetIds).toEqual(['t3']);

    // The left emitter turns upward with '\' and lights t3, but the right emitter's mirror
    // still faces '/' and sends e1 up off the board before it reaches t2.
    const mixed = evaluateOrientations(level, { m1: '/', m2: '\\' });
    expect(mixed.litTargets).toEqual(['t1', 't3']);
    expect(mixed.unlitTargets).toEqual(['t2']);
    expect(mixed.hitHazards).toEqual([]);
    expect(mixed.solved).toBe(false);

    const wrong = evaluateOrientations(level, { m1: '/', m2: '/' });
    // m2='/' sends e2 down off the board; only t1 remains lit.
    expect(wrong.litTargets).toEqual(['t1']);
    expect(wrong.unlitTargets).toEqual(['t2', 't3']);
    expect(wrong.solved).toBe(false);
  });

  it('fails a hazard hit even when a second level hazard check is needed', () => {
    const level = makeLevel({
      cols: 5,
      rows: 5,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 3, y: 0, rotatable: true, orientation: '\\' }],
      targets: [
        { id: 't1', x: 1, y: 0 },
        { id: 't2', x: 3, y: 3 },
      ],
      hazards: [{ id: 'h1', x: 3, y: 2 }],
    });
    // '\' sends the beam down through h1 at (3,2): target t2 at (3,3) is never reached.
    const down = evaluateOrientations(level, { m1: '\\' });
    expect(down.hitHazards).toEqual(['h1']);
    expect(down.litTargets).toEqual(['t1']);
    expect(down.solved).toBe(false);
    // Moving the hazard out of the way makes the same orientation solve the level.
    const clear = makeLevel({
      cols: 5,
      rows: 5,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 3, y: 0, rotatable: true, orientation: '\\' }],
      targets: [
        { id: 't1', x: 1, y: 0 },
        { id: 't2', x: 3, y: 3 },
      ],
      hazards: [{ id: 'h1', x: 4, y: 4 }],
    });
    expect(evaluateOrientations(clear, { m1: '\\' }).solved).toBe(true);
  });

  it('never treats a level with zero targets as solved', () => {
    const level = makeLevel({ emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }] });
    const evaluation = evaluateOrientations(level, {});
    expect(evaluation.allTargetsLit).toBe(false);
    expect(evaluation.solved).toBe(false);
  });
});

describe('orientations helpers', () => {
  const level = getLevel('level-02')!;

  it('creates initial and solution orientations for rotatable mirrors only', () => {
    expect(createInitialOrientations(level)).toEqual({ m1: '/', m2: '\\' });
    expect(createSolutionOrientations(level)).toEqual({ m1: '\\', m2: '/' });
    const withFixed = getLevel('level-05')!;
    expect(Object.keys(createInitialOrientations(withFixed))).toEqual(['m1', 'm2', 'm3']);
    expect('f1' in createSolutionOrientations(withFixed)).toBe(false);
  });

  it('sanitizes orientation records and falls back to initial orientations', () => {
    expect(sanitizeOrientations(level, null)).toEqual({ m1: '/', m2: '\\' });
    expect(sanitizeOrientations(level, 'oops')).toEqual({ m1: '/', m2: '\\' });
    expect(sanitizeOrientations(level, { m1: '\\', m2: 'x', ghost: '/' })).toEqual({
      m1: '\\',
      m2: '\\',
    });
    expect(sanitizeOrientations(level, { m1: '\\', m2: '/' })).toEqual({ m1: '\\', m2: '/' });
  });

  it('toggles rotatable mirrors and refuses fixed or unknown mirrors', () => {
    const initial = createInitialOrientations(level);
    const toggled = toggleMirrorOrientation(level, initial, 'm1');
    expect(toggled).toEqual({ m1: '\\', m2: '\\' });
    expect(initial).toEqual({ m1: '/', m2: '\\' });
    expect(toggleMirrorOrientation(level, toggled!, 'm1')).toEqual(initial);
    expect(toggleMirrorOrientation(level, initial, 'missing')).toBeNull();
    const withFixed = getLevel('level-05')!;
    expect(
      toggleMirrorOrientation(withFixed, createInitialOrientations(withFixed), 'f1'),
    ).toBeNull();
  });

  it('resolves effective orientation with fallback', () => {
    const mirror = level.mirrors[0];
    expect(effectiveOrientation(mirror, { m1: '\\' })).toBe('\\');
    expect(effectiveOrientation(mirror, {})).toBe('/');
    expect(effectiveOrientation(mirror, { m1: 'bad' as unknown as MirrorOrientation })).toBe('/');
    const fixed = getLevel('level-05')!.mirrors.find((item) => item.id === 'f1')!;
    expect(effectiveOrientation(fixed, { f1: '/' })).toBe('\\');
  });
});

describe('clock, rotation and win state', () => {
  const level04 = getLevel('level-04')!;

  it('tracks elapsed time, pauses, resumes and freezes after solving', () => {
    let state = createLevelState(level04, 1000, true);
    expect(getElapsedMs(state, 1000)).toBe(0);
    expect(getElapsedMs(state, 3500)).toBe(2500);

    const paused = pauseClock(state, 3500);
    expect(paused.elapsedMs).toBe(2500);
    expect(paused.runningSince).toBeNull();
    expect(getElapsedMs(paused, 99999)).toBe(2500);
    expect(pauseClock(paused, 99999)).toBe(paused);

    state = resumeClock(paused, 10_000);
    expect(state.runningSince).toBe(10_000);
    expect(getElapsedMs(state, 10_400)).toBe(2900);
    expect(resumeClock(state, 12_000)).toBe(state);

    state = pauseClock(state, 10_400);
    state = resumeClock(state, 20_000);
    expect(getElapsedMs(state, 21_000)).toBe(3900);
  });

  it('starts paused when created with running=false', () => {
    const state = createLevelState(level04, 500, false);
    expect(state.runningSince).toBeNull();
    expect(getElapsedMs(state, 9000)).toBe(0);
    const resumed = resumeClock(state, 9000);
    expect(getElapsedMs(resumed, 9750)).toBe(750);
  });

  it('clamps elapsed time to the maximum and ignores backwards time', () => {
    const state = createLevelState(level04, 5000, true);
    expect(getElapsedMs(state, 1000)).toBe(0);
    expect(getElapsedMs(state, 5000 + MAX_TIME_MS * 2)).toBe(MAX_TIME_MS);
    const paused = pauseClock(state, 5000 + MAX_TIME_MS * 2);
    expect(paused.elapsedMs).toBe(MAX_TIME_MS);
  });

  it('rotates a mirror, counts steps, lights targets and solves the level', () => {
    let state = freshState('level-02', 1000);
    const first = rotateMirror(level02(), state, 'm1', 2000);
    expect(first.changed).toBe(true);
    expect(first.reason).toBeNull();
    expect(first.state.steps).toBe(1);
    expect(first.state.solved).toBe(false);
    expect(first.solvedNow).toBe(false);
    expect(first.newlyLitTargetIds).toEqual([]);
    expect(first.state.orientations).toEqual({ m1: '\\', m2: '\\' });
    expect(state.steps).toBe(0);
    expect(first.evaluation.litTargets).toEqual([]);

    state = first.state;
    const second = rotateMirror(level02(), state, 'm2', 4500);
    expect(second.changed).toBe(true);
    expect(second.solvedNow).toBe(true);
    expect(second.state.solved).toBe(true);
    expect(second.state.steps).toBe(2);
    expect(second.state.solvedTimeMs).toBe(3500);
    expect(second.state.runningSince).toBeNull();
    expect(second.state.elapsedMs).toBe(3500);
    expect(second.newlyLitTargetIds).toEqual(['t1']);
    expect(second.evaluation.solved).toBe(true);
    expect(second.evaluation.litTargets).toEqual(['t1']);
    expect(getElapsedMs(second.state, 999_999)).toBe(3500);

    const afterWin = rotateMirror(level02(), second.state, 'm1', 999_999);
    expect(afterWin.changed).toBe(false);
    expect(afterWin.reason).toBe('already-solved');
    expect(afterWin.state).toBe(second.state);
    expect(afterWin.state.steps).toBe(2);
    expect(afterWin.solvedNow).toBe(false);
  });

  it('rejects unknown, fixed, mismatched and already solved rotations without changing state', () => {
    const state = freshState('level-02', 0);
    const unknown = rotateMirror(level02(), state, 'nope', 100);
    expect(unknown.changed).toBe(false);
    expect(unknown.reason).toBe('unknown-mirror');
    expect(unknown.state).toBe(state);

    const fixedLevel = getLevel('level-05')!;
    const fixedState = createLevelState(fixedLevel, 0, true);
    const fixed = rotateMirror(fixedLevel, fixedState, 'f1', 100);
    expect(fixed.changed).toBe(false);
    expect(fixed.reason).toBe('fixed-mirror');
    expect(fixed.state.steps).toBe(0);

    const mismatch = rotateMirror(fixedLevel, state, 'm1', 100);
    expect(mismatch.changed).toBe(false);
    expect(mismatch.reason).toBe('level-mismatch');
  });

  it('first completion lights all targets for the solved flags', () => {
    let state = freshState('level-01', 0);
    const first = rotateMirror(getLevel('level-01')!, state, 'm1', 1500);
    expect(first.solvedNow).toBe(true);
    expect(first.newlyLitTargetIds).toEqual(['t1']);
    expect(first.evaluation.hitHazards).toEqual([]);
    state = first.state;
    expect(getElapsedMs(state, 50_000)).toBe(1500);
  });

  it('supports a full solution sequence by toggling mirrors to their solution orientations', () => {
    for (const level of LEVELS) {
      let state = createLevelState(level, 0, true);
      let solvedAt = -1;
      const solution = level.solution;
      for (const mirror of level.mirrors) {
        if (!mirror.rotatable) continue;
        const wanted = solution[mirror.id];
        if (state.orientations[mirror.id] !== wanted) {
          const outcome = rotateMirror(level, state, mirror.id, 1000);
          expect(outcome.changed).toBe(true);
          state = outcome.state;
          if (outcome.solvedNow) {
            expect(solvedAt).toBe(-1);
            solvedAt = state.steps;
          }
        }
      }
      expect(state.solved).toBe(true);
      expect(state.solvedTimeMs).toBe(1000);
      expect(solvedAt).toBeGreaterThanOrEqual(1);
    }
  });
});

function level02(): LevelDefinition {
  return getLevel('level-02')!;
}

describe('progress, unlocking and best records', () => {
  it('creates a default progress with only the first level unlocked', () => {
    const progress = createDefaultProgress();
    expect(progress).toEqual({ completed: [], best: {}, lastLevelId: FIRST_LEVEL_ID });
    expect(isLevelUnlocked(progress, 'level-01')).toBe(true);
    expect(isLevelUnlocked(progress, 'level-02')).toBe(false);
    expect(isLevelUnlocked(progress, 'unknown')).toBe(false);
  });

  it('unlocks the next level after completing the previous one', () => {
    const progress: Progress = { completed: ['level-01'], best: {}, lastLevelId: 'level-02' };
    expect(isLevelUnlocked(progress, 'level-01')).toBe(true);
    expect(isLevelUnlocked(progress, 'level-02')).toBe(true);
    expect(isLevelUnlocked(progress, 'level-03')).toBe(false);
    expect(isLevelUnlocked({ ...progress, completed: ['level-01', 'level-02'] }, 'level-03')).toBe(
      true,
    );
    expect(isLevelUnlocked(progress, 'level-12')).toBe(false);
  });

  it('selects only unlocked levels as lastLevelId', () => {
    const progress = createDefaultProgress();
    expect(selectProgressLevel(progress, 'level-02')).toBe(progress);
    const next = selectProgressLevel(progress, 'level-01');
    expect(next).toBe(progress);
    const unlocked = selectProgressLevel(
      { completed: ['level-01'], best: {}, lastLevelId: 'level-02' },
      'level-01',
    );
    expect(unlocked.lastLevelId).toBe('level-01');
  });

  it('records the first solve, sets bests and points lastLevelId at the next level', () => {
    const start = createDefaultProgress();
    const result = recordSolve(start, 'level-01', 1, 2500);
    expect(result.newBestSteps).toBe(true);
    expect(result.newBestTime).toBe(true);
    expect(result.unlockedLevelId).toBe('level-02');
    expect(result.nextLevelId).toBe('level-02');
    expect(result.progress.completed).toEqual(['level-01']);
    expect(result.progress.best).toEqual({ 'level-01': { bestSteps: 1, bestTimeMs: 2500 } });
    expect(result.progress.lastLevelId).toBe('level-02');
    expect(start.completed).toEqual([]);
    expect(isLevelUnlocked(result.progress, 'level-02')).toBe(true);
  });

  it('keeps existing bests when replaying worse and updates independently when better', () => {
    let progress = recordSolve(createDefaultProgress(), 'level-01', 1, 2500).progress;
    const worse = recordSolve(progress, 'level-01', 3, 9000);
    expect(worse.newBestSteps).toBe(false);
    expect(worse.newBestTime).toBe(false);
    expect(worse.unlockedLevelId).toBeNull();
    expect(worse.nextLevelId).toBe('level-02');
    expect(worse.progress.best['level-01']).toEqual({ bestSteps: 1, bestTimeMs: 2500 });
    expect(worse.progress.lastLevelId).toBe('level-02');

    progress = recordSolve(progress, 'level-02', 5, 8000).progress;
    expect(progress.completed).toEqual(['level-01', 'level-02']);
    expect(progress.best['level-02']).toEqual({ bestSteps: 5, bestTimeMs: 8000 });
    const mixed = recordSolve(progress, 'level-02', 4, 9000);
    expect(mixed.newBestSteps).toBe(true);
    expect(mixed.newBestTime).toBe(false);
    expect(mixed.progress.best['level-02']).toEqual({ bestSteps: 4, bestTimeMs: 8000 });
    expect(mixed.unlockedLevelId).toBeNull();
    expect(mixed.nextLevelId).toBe('level-03');
  });

  it('handles the final level and clamps degenerate inputs', () => {
    const allCompleted = LEVELS.slice(0, -1).map((level) => level.id);
    const beforeFinal: Progress = {
      completed: allCompleted,
      best: {},
      lastLevelId: LEVELS[LEVELS.length - 1].id,
    };
    const final = recordSolve(beforeFinal, 'level-12', 99, 1000);
    expect(final.unlockedLevelId).toBeNull();
    expect(final.nextLevelId).toBeNull();
    expect(final.progress.completed).toEqual(LEVELS.map((level) => level.id));
    expect(final.progress.lastLevelId).toBe('level-12');

    const clamped = recordSolve(createDefaultProgress(), 'level-01', 0, -50);
    expect(clamped.progress.best['level-01']).toEqual({ bestSteps: 1, bestTimeMs: 0 });
    const huge = recordSolve(createDefaultProgress(), 'level-01', 1e9, 1e15);
    expect(huge.progress.best['level-01']).toEqual({
      bestSteps: MAX_STEPS,
      bestTimeMs: MAX_TIME_MS,
    });

    const unchanged = recordSolve(createDefaultProgress(), 'missing', 1, 100);
    expect(unchanged.unlockedLevelId).toBeNull();
    expect(unchanged.progress.completed).toEqual([]);
  });

  it('sanitizes corrupt progress data', () => {
    expect(sanitizeProgress(null)).toEqual(createDefaultProgress());
    expect(sanitizeProgress('bad')).toEqual(createDefaultProgress());
    expect(sanitizeProgress(42)).toEqual(createDefaultProgress());

    const cleaned = sanitizeProgress({
      completed: ['level-02', 'level-01', 'ghost', 7],
      best: {
        'level-01': { bestSteps: 3, bestTimeMs: 5000 },
        'level-02': { bestSteps: 0, bestTimeMs: 1000 },
        'level-03': { bestSteps: 2, bestTimeMs: 1000 },
      },
      lastLevelId: 'level-05',
    });
    expect(cleaned.completed).toEqual(['level-01', 'level-02']);
    expect(cleaned.best).toEqual({ 'level-01': { bestSteps: 3, bestTimeMs: 5000 } });
    // level-05 is locked, so it falls back to the next unfinished level.
    expect(cleaned.lastLevelId).toBe('level-03');
  });

  it('drops skip-ahead completion entries and invalid best records', () => {
    const skipped = sanitizeProgress({
      completed: ['level-02', 'level-03'],
      best: {},
      lastLevelId: 'level-02',
    });
    expect(skipped.completed).toEqual([]);
    expect(skipped.lastLevelId).toBe('level-01');

    const invalidBest = sanitizeProgress({
      completed: ['level-01'],
      best: {
        'level-01': { bestSteps: 1.5, bestTimeMs: 1000 },
      },
      lastLevelId: 'level-01',
    });
    expect(invalidBest.best).toEqual({});
    expect(invalidBest.lastLevelId).toBe('level-01');

    for (const bad of [
      { bestSteps: -1, bestTimeMs: 10 },
      { bestSteps: 0, bestTimeMs: 10 },
      { bestSteps: 1, bestTimeMs: -5 },
      { bestSteps: 1, bestTimeMs: Number.NaN },
      { bestSteps: 1, bestTimeMs: '10' },
      { bestSteps: MAX_STEPS + 1, bestTimeMs: 10 },
      null,
    ]) {
      const result = sanitizeProgress({
        completed: ['level-01'],
        best: { 'level-01': bad },
        lastLevelId: 'level-02',
      });
      expect(result.best['level-01']).toBeUndefined();
    }

    const hugeTime = sanitizeProgress({
      completed: ['level-01'],
      best: { 'level-01': { bestSteps: 2, bestTimeMs: 1e15 } },
      lastLevelId: 'level-02',
    });
    expect(hugeTime.best['level-01']).toEqual({ bestSteps: 2, bestTimeMs: MAX_TIME_MS });
    expect(hugeTime.lastLevelId).toBe('level-02');
  });

  it('keeps all-completed progress and falls back to the last level when lastLevelId is invalid', () => {
    const allIds = LEVELS.map((level) => level.id);
    const cleaned = sanitizeProgress({
      completed: [...allIds].reverse(),
      best: {},
      lastLevelId: 'nope',
    });
    expect(cleaned.completed).toEqual(allIds);
    expect(cleaned.lastLevelId).toBe(LEVELS[LEVELS.length - 1].id);
  });

  it('preserves valid progress unchanged in meaning', () => {
    const progress: Progress = {
      completed: ['level-01', 'level-02'],
      best: {
        'level-01': { bestSteps: 1, bestTimeMs: 1500 },
        'level-02': { bestSteps: 2, bestTimeMs: 4200 },
      },
      lastLevelId: 'level-02',
    };
    expect(sanitizeProgress(progress)).toEqual(progress);
  });
});

describe('session persistence, settings and formatting', () => {
  it('serializes unsolved sessions and refuses solved ones', () => {
    const level = level02();
    const running = freshState('level-02', 1000);
    const stored = serializeSession(running, 3000);
    expect(stored).toEqual({
      levelId: 'level-02',
      orientations: { m1: '/', m2: '\\' },
      steps: 0,
      elapsedMs: 2000,
    });
    const paused = pauseClock(running, 3000);
    expect(serializeSession(paused, 90_000)?.elapsedMs).toBe(2000);

    const solved: GameState = { ...running, solved: true, solvedTimeMs: 1200, runningSince: null };
    expect(serializeSession(solved, 9000)).toBeNull();
    expect(level.id).toBe('level-02');
  });

  it('restores sessions with running or paused clocks', () => {
    const raw = {
      levelId: 'level-02',
      orientations: { m1: '\\', m2: '/' },
      steps: 2,
      elapsedMs: 4200,
    };
    const restored = restoreSession(raw, 10_000, true);
    expect(restored).toEqual({
      levelId: 'level-02',
      orientations: { m1: '\\', m2: '/' },
      steps: 2,
      elapsedMs: 4200,
      runningSince: 10_000,
      solved: false,
      solvedTimeMs: null,
    });
    expect(getElapsedMs(restored!, 10_500)).toBe(4700);

    const paused = restoreSession(raw, 10_000, false);
    expect(paused?.runningSince).toBeNull();
    expect(getElapsedMs(paused!, 99_999)).toBe(4200);
  });

  it('sanitizes corrupt sessions', () => {
    expect(sanitizeSession(null)).toBeNull();
    expect(sanitizeSession({})).toBeNull();
    expect(sanitizeSession({ levelId: 'nope', steps: 0, elapsedMs: 0 })).toBeNull();
    expect(sanitizeSession({ levelId: 'level-01', steps: -1, elapsedMs: 0 })).toBeNull();
    expect(sanitizeSession({ levelId: 'level-01', steps: 1.5, elapsedMs: 0 })).toBeNull();
    expect(sanitizeSession({ levelId: 'level-01', steps: 0, elapsedMs: -10 })).toBeNull();
    expect(
      sanitizeSession({ levelId: 'level-01', steps: 0, elapsedMs: Number.POSITIVE_INFINITY }),
    ).toBeNull();
    expect(
      restoreSession({ levelId: 'level-01', steps: 0, elapsedMs: 0 }, 0, true)?.orientations,
    ).toEqual({
      m1: '/',
    });
    const fixed = sanitizeSession({
      levelId: 'level-02',
      orientations: { m1: 42, m2: '/' },
      steps: '3',
      elapsedMs: 100,
    });
    expect(fixed).toBeNull();
    const cleaned = sanitizeSession({
      levelId: 'level-02',
      orientations: { m1: 42, m2: '/', extra: '\\' },
      steps: 3,
      elapsedMs: 1e15,
    });
    expect(cleaned).toEqual({
      levelId: 'level-02',
      orientations: { m1: '/', m2: '/' },
      steps: 3,
      elapsedMs: MAX_TIME_MS,
    });
  });

  it('sanitizes local settings', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ beamFlow: false })).toEqual({ beamFlow: false });
    expect(sanitizeSettings({ beamFlow: 'no' })).toEqual({ beamFlow: true });
    expect(sanitizeSettings([])).toEqual({ beamFlow: true });
  });

  it('formats times as mm:ss or h:mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(1000)).toBe('00:01');
    expect(formatTime(59_999)).toBe('00:59');
    expect(formatTime(60_000)).toBe('01:00');
    expect(formatTime(3_599_000)).toBe('59:59');
    expect(formatTime(3_600_000)).toBe('1:00:00');
    expect(formatTime(MAX_TIME_MS)).toBe('99:59:59');
    expect(formatTime(-500)).toBe('00:00');
    expect(formatTime(1e15)).toBe('99:59:59');
  });
});

describe('level helpers', () => {
  it('exposes catalogue metadata and tiers', () => {
    expect(LEVEL_COUNT).toBeGreaterThanOrEqual(12);
    expect(LEVEL_COUNT).toBe(LEVELS.length);
    expect(isLevelId('level-01')).toBe(true);
    expect(isLevelId('level-99')).toBe(false);
    expect(isLevelId(1)).toBe(false);
    expect(getLevel('level-01')?.name).toBe('初光');
    expect(getLevel('missing')).toBeUndefined();
    expect(getLevelIndexById('level-01')).toBe(0);
    expect(getLevelIndexById('level-12')).toBe(11);
    expect(getLevelIndexById('missing')).toBe(-1);
    expect(getLevelTier('level-01')).toBe('starter');
    expect(getLevelTier('level-04')).toBe('starter');
    expect(getLevelTier('level-05')).toBe('advanced');
    expect(getLevelTier('level-08')).toBe('advanced');
    expect(getLevelTier('level-09')).toBe('expert');
    expect(getLevelTier('level-12')).toBe('expert');
    expect(getLevelTier('missing')).toBe('starter');
    expect(TIER_LABELS).toEqual({ starter: '入门', advanced: '进阶', expert: '挑战' });
  });

  it('looks up cells with bounds checks', () => {
    const level = getLevel('level-06')!;
    expect(cellAt(level, 0, 1)).toMatchObject({ kind: 'emitter' });
    expect(cellAt(level, 4, 0)).toMatchObject({ kind: 'hazard' });
    expect(cellAt(level, 1, 4)).toMatchObject({ kind: 'mirror' });
    expect(cellAt(level, 2, 1)).toMatchObject({ kind: 'target' });
    expect(cellAt(level, 0, 0)).toBeUndefined();
    expect(cellAt(level, -1, 0)).toBeUndefined();
    expect(cellAt(level, level.cols, 0)).toBeUndefined();
  });
});

describe('built-in levels', () => {
  it('defines 12 uniquely named levels in order, level-01 to level-12', () => {
    expect(LEVEL_COUNT).toBeGreaterThanOrEqual(12);
    expect(LEVELS.map((level) => level.id)).toEqual(
      Array.from(
        { length: LEVEL_COUNT },
        (_, index) => `level-${String(index + 1).padStart(2, '0')}`,
      ),
    );
    expect(new Set(LEVELS.map((level) => level.name)).size).toBe(LEVEL_COUNT);
    expect(LEVELS[0].cols).toBe(5);
    expect(LEVELS[0].rows).toBe(5);
    const last = LEVELS[LEVELS.length - 1];
    expect(last.cols).toBe(9);
    expect(last.rows).toBe(9);
  });

  it('passes structural validation for every level', () => {
    for (const level of LEVELS) {
      expect(validateLevelDefinition(level), level.id).toEqual([]);
      expect(level.cols).toBeGreaterThanOrEqual(5);
      expect(level.cols).toBeLessThanOrEqual(9);
      expect(level.rows).toBeGreaterThanOrEqual(5);
      expect(level.rows).toBeLessThanOrEqual(9);
      expect(level.targets.length).toBeGreaterThanOrEqual(1);
      expect(level.targets.length).toBeLessThanOrEqual(3);
      expect(level.emitters.length).toBeGreaterThanOrEqual(1);
      expect(level.mirrors.some((mirror) => mirror.rotatable)).toBe(true);
      expect(level.par).toBeGreaterThanOrEqual(1);
    }
  });

  it('does not solve the initial orientation of any level', () => {
    for (const level of LEVELS) {
      const initial = evaluateOrientations(level, createInitialOrientations(level));
      expect(initial.solved, level.id).toBe(false);
    }
  });

  it('solves every level with its reference solution and par step count', () => {
    for (const level of LEVELS) {
      const solution = createSolutionOrientations(level);
      const evaluation = evaluateOrientations(level, solution);
      expect(evaluation.solved, level.id).toBe(true);
      expect(evaluation.litTargets, level.id).toEqual(level.targets.map((target) => target.id));
      expect(evaluation.hitHazards, level.id).toEqual([]);
      const differing = level.mirrors.filter(
        (mirror) => mirror.rotatable && solution[mirror.id] !== mirror.orientation,
      );
      expect(differing.length, level.id).toBe(level.par);
    }
  });

  it('has exactly one solution per level (verified by brute force)', () => {
    for (const level of LEVELS) {
      const solutions = bruteForceSolutions(level);
      expect(solutions.length, level.id).toBe(1);
      expect(solutions[0], level.id).toEqual(createSolutionOrientations(level));
    }
  });

  it('includes the intended mechanics variety across the catalogue', () => {
    const withFixed = LEVELS.filter((level) => level.mirrors.some((mirror) => !mirror.rotatable));
    const withHazards = LEVELS.filter((level) => level.hazards.length > 0);
    const withMultipleEmitters = LEVELS.filter((level) => level.emitters.length > 1);
    const withWalls = LEVELS.filter((level) => level.walls.length > 0);
    const withUnchangedMirror = LEVELS.filter((level) =>
      level.mirrors.some(
        (mirror) => mirror.rotatable && level.solution[mirror.id] === mirror.orientation,
      ),
    );
    expect(withFixed.length).toBeGreaterThanOrEqual(4);
    expect(withHazards.length).toBeGreaterThanOrEqual(4);
    expect(withMultipleEmitters.length).toBeGreaterThanOrEqual(1);
    expect(withWalls.length).toBeGreaterThanOrEqual(2);
    expect(withUnchangedMirror.length).toBeGreaterThanOrEqual(1);
    expect(LEVELS.some((level) => level.targets.length === 3)).toBe(true);
    expect(LEVELS.some((level) => level.emitters.some((emitter) => emitter.dir !== 'right'))).toBe(
      true,
    );
  });

  it('finds hazards and dead-end feedback in the reference paths of hazard levels', () => {
    for (const level of LEVELS) {
      if (level.hazards.length === 0) continue;
      const evaluation = evaluateOrientations(level, createSolutionOrientations(level));
      const litHazards = evaluation.beams.flatMap((beam) => beam.hitHazardIds);
      expect(litHazards, level.id).toEqual([]);
      for (const beam of evaluation.beams) {
        expect(beam.stop, level.id).not.toBe('limit');
        expect(beam.looped, level.id).toBe(false);
      }
    }
  });

  it('validates a correct synthetic level and reports structural problems', () => {
    const valid = makeLevel({
      id: 'synthetic-ok',
      cols: 4,
      rows: 4,
      par: 1,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 2, y: 0, rotatable: true, orientation: '/' }],
      targets: [{ id: 't1', x: 2, y: 2 }],
      solution: { m1: '\\' },
    });
    expect(validateLevelDefinition(valid)).toEqual([]);

    const report = (overrides: Partial<LevelDefinition>) =>
      validateLevelDefinition({ ...valid, ...overrides });

    expect(report({ targets: [] })).toContain('至少需要一个靶点');
    expect(report({ emitters: [] })).toContain('至少需要一台发射器');
    expect(report({ cols: 1 })).toContain('cols 必须是 2–12 的整数');
    expect(report({ par: 2 })).toContain('par 应为 1，实际为 2');
    expect(report({ solution: {} })).toContain('参考解缺少可旋转镜 m1 的朝向');
    expect(report({ solution: { m1: '\\', ghost: '/' } })).toContain(
      '参考解包含非可旋转镜的键：ghost',
    );
    expect(report({ walls: [{ x: 0, y: 0 }] }).join('|')).toContain('格子 (0, 0) 冲突');
    expect(report({ walls: [{ x: 9, y: 0 }] }).join('|')).toContain('墙壁坐标越界');
    expect(report({ targets: [{ id: 't1', x: 9, y: 0 }] }).join('|')).toContain('坐标越界');
    expect(report({ targets: [{ id: 'e1', x: 3, y: 3 }] }).join('|')).toContain('id 重复：e1');
    // Unsolved reference solution (m1 '/' sends the beam up, missing the target).
    expect(report({ solution: { m1: '/' }, par: 0 }).join('|')).toContain('参考解未能点亮全部靶点');
    // Initial orientation already solves the level (the target sits before the mirror).
    const alreadySolved = makeLevel({
      id: 'synthetic-solved',
      cols: 4,
      rows: 4,
      par: 1,
      emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
      mirrors: [{ id: 'm1', x: 2, y: 0, rotatable: true, orientation: '\\' }],
      targets: [{ id: 't1', x: 1, y: 0 }],
      solution: { m1: '/' },
    });
    expect(validateLevelDefinition(alreadySolved)).toContain('初始朝向已经过关');
  });
});
