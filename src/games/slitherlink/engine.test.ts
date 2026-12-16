import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_PUZZLES,
  HINT_LIMIT,
  MARK_CROSS,
  MARK_EMPTY,
  MARK_LINE,
  SlitherlinkEngine,
  allCluesMatch,
  cellLineCount,
  clueCellCount,
  countSolutions,
  createLayout,
  createPuzzle,
  danglingVertices,
  emptyProgress,
  evaluateBest,
  formatTime,
  horizontalEdgeIndex,
  isPuzzleId,
  isSingleLoop,
  isSolvedBoard,
  lineCount,
  marksFromLoop,
  overClueCells,
  overDegreeVertices,
  rememberPuzzle,
  sanitizeProgress,
  satisfiedClueCells,
  solveBoard,
  verticalEdgeIndex,
  vertexIndex,
  type PuzzleSource,
} from './engine';

const BORDER_2X2: PuzzleSource = {
  id: 'test-border',
  name: '测试边框',
  clues: ['22', '22'],
  loop: [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 2],
    [2, 2],
    [2, 1],
    [2, 0],
    [1, 0],
    [0, 0],
  ],
};

function solutionEdges(marks: readonly number[]): number[] {
  const result: number[] = [];
  marks.forEach((mark, index) => {
    if (mark === MARK_LINE) result.push(index);
  });
  return result;
}

describe('edge layout', () => {
  it('indexes edges and vertices consistently', () => {
    const layout = createLayout(2, 3);
    expect(layout.rows).toBe(2);
    expect(layout.cols).toBe(3);
    expect(layout.vertexCount).toBe(12);
    expect(layout.horizontalCount).toBe(9);
    expect(layout.edgeCount).toBe(17);

    expect(horizontalEdgeIndex(3, 0, 0)).toBe(0);
    expect(horizontalEdgeIndex(3, 0, 2)).toBe(2);
    expect(horizontalEdgeIndex(3, 1, 0)).toBe(3);
    expect(verticalEdgeIndex(2, 3, 0, 0)).toBe(9);
    expect(verticalEdgeIndex(2, 3, 0, 3)).toBe(12);
    expect(verticalEdgeIndex(2, 3, 1, 0)).toBe(13);
    expect(vertexIndex(3, 1, 1)).toBe(5);
  });

  it('maps each cell to its four neighbouring edges', () => {
    const layout = createLayout(2, 3);
    expect(layout.cellEdges[0]).toEqual([0, 10, 3, 9]);
    expect(layout.cellEdges[2]).toEqual([2, 12, 5, 11]);
    expect(layout.edgeCells[0]).toEqual([0]);
    expect(layout.edgeCells[10]).toEqual([0, 1]);
    expect(layout.edgeStart[0]).toBe(0);
    expect(layout.edgeEnd[0]).toBe(1);
    expect(layout.edgeStart[9]).toBe(0);
    expect(layout.edgeEnd[9]).toBe(4);
  });

  it('rejects invalid sizes', () => {
    expect(() => createLayout(0, 3)).toThrow();
    expect(() => createLayout(3, -1)).toThrow();
    expect(() => createLayout(2.5, 3)).toThrow();
  });
});

describe('board queries', () => {
  const layout = createLayout(2, 2);
  const puzzle = createPuzzle(BORDER_2X2);
  const marks = puzzle.solution;

  it('counts clue edges around cells', () => {
    expect(cellLineCount(layout, marks, 0)).toBe(2);
    expect(cellLineCount(layout, marks, 1)).toBe(2);
    expect(cellLineCount(layout, marks, 2)).toBe(2);
    expect(cellLineCount(layout, marks, 3)).toBe(2);
    expect(satisfiedClueCells(layout, puzzle.clues, marks)).toBe(4);
    expect(overClueCells(layout, puzzle.clues, marks)).toEqual([]);
    expect(allCluesMatch(layout, puzzle.clues, marks)).toBe(true);
    expect(clueCellCount(puzzle.clues)).toBe(4);
    expect(clueCellCount([null, 0, 1, null])).toBe(2);
  });

  it('finds over-counted clues', () => {
    const bad = marks.slice();
    bad[horizontalEdgeIndex(2, 1, 0)] = MARK_LINE;
    expect(overClueCells(layout, puzzle.clues, bad)).toEqual([0, 2]);
    expect(allCluesMatch(layout, puzzle.clues, bad)).toBe(false);
  });

  it('flags branches and dangling ends', () => {
    const branch = new Array<number>(layout.edgeCount).fill(MARK_EMPTY);
    branch[horizontalEdgeIndex(2, 1, 0)] = MARK_LINE;
    branch[verticalEdgeIndex(2, 2, 0, 0)] = MARK_LINE;
    branch[verticalEdgeIndex(2, 2, 1, 0)] = MARK_LINE;
    expect(overDegreeVertices(layout, branch)).toEqual([vertexIndex(2, 1, 0)]);
    expect(danglingVertices(layout, branch)).toEqual([
      vertexIndex(2, 0, 0),
      vertexIndex(2, 1, 1),
      vertexIndex(2, 2, 0),
    ]);

    const path = new Array<number>(layout.edgeCount).fill(MARK_EMPTY);
    path[horizontalEdgeIndex(2, 0, 0)] = MARK_LINE;
    path[horizontalEdgeIndex(2, 0, 1)] = MARK_LINE;
    expect(danglingVertices(layout, path)).toEqual([vertexIndex(2, 0, 0), vertexIndex(2, 0, 2)]);
    expect(isSingleLoop(layout, path)).toBe(false);
  });

  it('accepts only a single closed loop', () => {
    expect(isSingleLoop(layout, marks)).toBe(true);
    expect(lineCount(layout, marks)).toBe(8);

    // Two separate 2×2 loops on a 5×5 board, with clue counts that still match.
    const wide = createLayout(5, 5);
    const first = marksFromLoop(wide, [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
      [2, 1],
      [2, 0],
      [1, 0],
      [0, 0],
    ]);
    const second = marksFromLoop(wide, [
      [3, 3],
      [3, 4],
      [3, 5],
      [4, 5],
      [5, 5],
      [5, 4],
      [5, 3],
      [4, 3],
      [3, 3],
    ]);
    const combined = first.slice();
    for (let edge = 0; edge < wide.edgeCount; edge += 1) {
      if (second[edge] === MARK_LINE) combined[edge] = MARK_LINE;
    }
    expect(isSingleLoop(wide, combined)).toBe(false);

    // Clues are derived from the combined board so every clue matches while two loops remain.
    const clues: (number | null)[] = [];
    for (let cell = 0; cell < 25; cell += 1) {
      clues.push(cellLineCount(wide, combined, cell));
    }
    expect(allCluesMatch(wide, clues, combined)).toBe(true);
    expect(isSolvedBoard(wide, clues, combined)).toBe(false);
    expect(isSolvedBoard(wide, clues, first)).toBe(false);
  });

  it('validates solved boards against clues', () => {
    expect(isSolvedBoard(layout, puzzle.clues, marks)).toBe(true);
    expect(isSolvedBoard(layout, [3, 2, 2, 2], marks)).toBe(false);
  });
});

describe('loop parsing', () => {
  it('converts a closed walk into edges', () => {
    const layout = createLayout(2, 2);
    const marks = marksFromLoop(layout, BORDER_2X2.loop);
    expect(lineCount(layout, marks)).toBe(8);
    expect(isSingleLoop(layout, marks)).toBe(true);
  });

  it('rejects malformed walks', () => {
    const layout = createLayout(2, 2);
    expect(() =>
      marksFromLoop(layout, [
        [0, 0],
        [0, 1],
        [0, 2],
        [1, 2],
      ]),
    ).toThrow();
    expect(() =>
      marksFromLoop(layout, [
        [0, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ]),
    ).toThrow();
    expect(() =>
      marksFromLoop(layout, [
        [0, 0],
        [0, 1],
        [0, 0],
        [0, 1],
        [0, 0],
      ]),
    ).toThrow();
    expect(() =>
      marksFromLoop(layout, [
        [0, 0],
        [0, 1],
        [0, 2],
        [0, 3],
        [0, 0],
      ]),
    ).toThrow();
  });
});

describe('solver', () => {
  it('proves the border puzzle unique and recovers its loop', () => {
    const layout = createLayout(2, 2);
    const puzzle = createPuzzle(BORDER_2X2);
    expect(countSolutions(layout, puzzle.clues, 2)).toBe(1);
    const solved = solveBoard(layout, puzzle.clues);
    expect(solved).not.toBeNull();
    expect(solutionEdges(solved!)).toEqual(solutionEdges(puzzle.solution));
  });

  it('counts multiple solutions and unsolvable boards', () => {
    const layout = createLayout(2, 2);
    expect(countSolutions(layout, [null, null, null, null], 2)).toBe(2);

    const tiny = createLayout(1, 1);
    expect(countSolutions(tiny, [0], 2)).toBe(0);
    expect(solveBoard(tiny, [0])).toBeNull();
    expect(countSolutions(createLayout(1, 1), [3], 2)).toBe(0);
  });

  it('rejects clue grids that do not fit the layout', () => {
    const layout = createLayout(2, 2);
    expect(() => countSolutions(layout, [1, 2, 3], 2)).toThrow();
  });
});

describe('built-in puzzles', () => {
  it('ships ten original puzzles across 5×5 – 7×7 boards', () => {
    expect(BUILT_IN_PUZZLES.length).toBe(10);
    const ids = new Set(BUILT_IN_PUZZLES.map((puzzle) => puzzle.id));
    expect(ids.size).toBe(10);
    const sizes = new Set(BUILT_IN_PUZZLES.map((puzzle) => `${puzzle.rows}x${puzzle.cols}`));
    expect(sizes.has('5x5')).toBe(true);
    expect(sizes.has('6x6')).toBe(true);
    expect(sizes.has('7x7')).toBe(true);

    for (const puzzle of BUILT_IN_PUZZLES) {
      expect(puzzle.rows).toBeGreaterThanOrEqual(5);
      expect(puzzle.rows).toBeLessThanOrEqual(7);
      expect(puzzle.cols).toBe(puzzle.rows);
      expect(puzzle.clues.length).toBe(puzzle.rows * puzzle.cols);
      expect(puzzle.name.length).toBeGreaterThan(0);
      expect(isPuzzleId(puzzle.id)).toBe(true);
      expect(puzzle.loopLength).toBeGreaterThanOrEqual(8);
      for (const clue of puzzle.clues) {
        if (clue !== null) {
          expect(clue).toBeGreaterThanOrEqual(0);
          expect(clue).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it('stores a valid, unique solution for every puzzle', () => {
    for (const puzzle of BUILT_IN_PUZZLES) {
      expect(isSolvedBoard(puzzle.layout, puzzle.clues, puzzle.solution)).toBe(true);
      expect(lineCount(puzzle.layout, puzzle.solution)).toBe(puzzle.loopLength);
      expect(countSolutions(puzzle.layout, puzzle.clues, 2)).toBe(1);
      const solved = solveBoard(puzzle.layout, puzzle.clues);
      expect(solved).not.toBeNull();
      expect(solutionEdges(solved!)).toEqual(solutionEdges(puzzle.solution));
    }
  });
});

describe('game engine', () => {
  const puzzle = createPuzzle(BORDER_2X2);
  const edges = solutionEdges(puzzle.solution);
  const wrongEdge = horizontalEdgeIndex(2, 1, 0);

  it('cycles an edge empty → line → cross → empty', () => {
    const engine = new SlitherlinkEngine(puzzle);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(5000)).toBe(0);

    const first = engine.cycle(edges[0]!, 1000);
    expect(first).toEqual({
      edge: edges[0],
      mark: MARK_LINE,
      overDegree: false,
      overClue: false,
      won: false,
    });
    expect(engine.elapsed(3000)).toBe(2000);
    expect(engine.markAt(edges[0]!)).toBe(MARK_LINE);

    const second = engine.cycle(edges[0]!, 4000);
    expect(second?.mark).toBe(MARK_CROSS);
    const third = engine.cycle(edges[0]!, 5000);
    expect(third?.mark).toBe(MARK_EMPTY);

    expect(engine.cycle(-1, 6000)).toBeNull();
    expect(engine.cycle(9999, 6000)).toBeNull();
  });

  it('flags branch vertices and over-counted clues without blocking', () => {
    const engine = new SlitherlinkEngine(puzzle);
    engine.cycle(wrongEdge, 1000);
    engine.cycle(verticalEdgeIndex(2, 2, 0, 0), 2000);
    const result = engine.cycle(verticalEdgeIndex(2, 2, 1, 0), 3000);
    expect(result?.overDegree).toBe(true);
    expect(engine.overDegree()).toEqual([vertexIndex(2, 1, 0)]);
    expect(engine.status).toBe('playing');

    const clueEngine = new SlitherlinkEngine(puzzle);
    const cellEdges = [
      horizontalEdgeIndex(2, 0, 0),
      verticalEdgeIndex(2, 2, 0, 1),
      horizontalEdgeIndex(2, 1, 0),
      verticalEdgeIndex(2, 2, 0, 0),
    ];
    for (const edge of cellEdges) clueEngine.cycle(edge, 1000);
    expect(clueEngine.overClues()).toEqual([0]);
    expect(clueEngine.overDegree()).toEqual([]);
  });

  it('wins when the unique loop is completed and freezes the clock', () => {
    const engine = new SlitherlinkEngine(puzzle);
    let now = 1000;
    for (const edge of edges.slice(0, -1)) {
      const result = engine.cycle(edge, now);
      expect(result?.won).toBe(false);
      now += 1000;
    }
    const final = engine.cycle(edges[edges.length - 1]!, now);
    expect(final?.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.isComplete()).toBe(true);
    expect(engine.endedAt).toBe(now);
    expect(engine.elapsed(now + 60_000)).toBe(now - 1000);
    expect(engine.cycle(edges[0]!, now + 1000)).toBeNull();
    expect(engine.undo()).toBe(false);
  });

  it('freezes the clock and locks input while paused', () => {
    const engine = new SlitherlinkEngine(puzzle);
    engine.cycle(edges[0]!, 1000);
    expect(engine.pause(3000)).toBe(true);
    expect(engine.pause(4000)).toBe(false);
    expect(engine.elapsed(20_000)).toBe(2000);
    expect(engine.cycle(edges[1]!, 5000)).toBeNull();
    expect(engine.hint(5000)).toBeNull();
    expect(engine.undo()).toBe(false);

    expect(engine.resume(6000)).toBe(true);
    expect(engine.resume(7000)).toBe(false);
    expect(engine.elapsed(7000)).toBe(3000);
    engine.cycle(edges[1]!, 8000);
    expect(engine.elapsed(9000)).toBe(5000);
  });

  it('undoes cycles and restores hint counters', () => {
    const engine = new SlitherlinkEngine(puzzle);
    expect(engine.canUndo).toBe(false);
    engine.cycle(edges[0]!, 1000);
    expect(engine.canUndo).toBe(true);
    expect(engine.undo()).toBe(true);
    expect(engine.markAt(edges[0]!)).toBe(MARK_EMPTY);
    expect(engine.undo()).toBe(false);

    engine.hint(2000);
    expect(engine.hintsUsed).toBe(1);
    engine.undo();
    expect(engine.hintsUsed).toBe(0);
  });

  it('reveals correct edges, removing wrong lines first', () => {
    const engine = new SlitherlinkEngine(puzzle);
    engine.cycle(wrongEdge, 1000);
    const remove = engine.hint(2000);
    expect(remove).toEqual({
      edge: wrongEdge,
      mark: MARK_EMPTY,
      action: 'remove',
      hintsUsed: 1,
      won: false,
    });
    expect(engine.markAt(wrongEdge)).toBe(MARK_EMPTY);
    expect(engine.hinted[wrongEdge]).toBe(true);

    const place = engine.hint(3000);
    expect(place?.action).toBe('place');
    expect(place?.mark).toBe(MARK_LINE);
    expect(puzzle.solution[place!.edge]).toBe(MARK_LINE);
    expect(engine.hintsUsed).toBe(2);
  });

  it('limits hints and can win with a hint', () => {
    const engine = new SlitherlinkEngine(puzzle);
    for (let index = 0; index < HINT_LIMIT; index += 1) {
      expect(engine.hint(1000 + index)).not.toBeNull();
    }
    expect(engine.hintsUsed).toBe(HINT_LIMIT);
    expect(engine.hint(9000)).toBeNull();
    expect(engine.hintsLeft).toBe(0);

    const near = new SlitherlinkEngine(puzzle);
    const missing = edges[edges.length - 1]!;
    for (const edge of edges) {
      if (edge !== missing) near.marks[edge] = MARK_LINE;
    }
    const result = near.hint(5000);
    expect(result?.won).toBe(true);
    expect(near.status).toBe('won');
    expect(near.isComplete()).toBe(true);
  });

  it('resets progress, hints and clock', () => {
    const engine = new SlitherlinkEngine(puzzle);
    engine.cycle(edges[0]!, 1000);
    engine.hint(2000);
    engine.pause(3000);
    engine.reset();
    expect(engine.status).toBe('playing');
    expect(engine.hintsUsed).toBe(0);
    expect(engine.paused).toBe(false);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.lineTotal()).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.satisfiedClues()).toBe(0);
    expect(engine.clueTotal()).toBe(4);
  });

  it('rejects a puzzle whose layout does not match', () => {
    const bad = { ...puzzle, rows: 3 };
    expect(() => new SlitherlinkEngine(bad)).toThrow();
  });
});

describe('progress helpers', () => {
  it('sanitizes stored progress', () => {
    const clean = sanitizeProgress({
      lastPuzzleId: 'dawn',
      best: { dawn: 1234.9, tide: 60_000, nope: 10, 'moon-ring': -5, aurora: 'fast' },
    });
    expect(clean.lastPuzzleId).toBe('dawn');
    expect(clean.best).toEqual({ dawn: 1234, tide: 60_000 });

    expect(sanitizeProgress(null)).toEqual({ lastPuzzleId: null, best: {} });
    expect(sanitizeProgress('nope')).toEqual({ lastPuzzleId: null, best: {} });
    expect(sanitizeProgress({ lastPuzzleId: 'missing', best: [] })).toEqual({
      lastPuzzleId: null,
      best: {},
    });
  });

  it('evaluates best times and progress', () => {
    const first = evaluateBest(emptyProgress(), 'dawn', 5000);
    expect(first.newBest).toBe(true);
    expect(first.previousMs).toBeNull();
    expect(first.bestMs).toBe(5000);
    expect(first.progress.lastPuzzleId).toBe('dawn');
    expect(first.progress.best.dawn).toBe(5000);

    const faster = evaluateBest(first.progress, 'dawn', 4000);
    expect(faster.newBest).toBe(true);
    expect(faster.bestMs).toBe(4000);
    expect(faster.progress.best.dawn).toBe(4000);

    const slower = evaluateBest(faster.progress, 'dawn', 9000);
    expect(slower.newBest).toBe(false);
    expect(slower.previousMs).toBe(4000);
    expect(slower.bestMs).toBe(4000);
    expect(slower.progress.best.dawn).toBe(4000);
    expect(slower.progress.lastPuzzleId).toBe('dawn');

    const remembered = rememberPuzzle(slower.progress, 'tide');
    expect(remembered.lastPuzzleId).toBe('tide');
    expect(remembered.best).toEqual(slower.progress.best);
    expect(rememberPuzzle(remembered, 'missing')).toBe(remembered);
  });

  it('formats elapsed time', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(61_000)).toBe('01:01');
    expect(formatTime(3_600_000)).toBe('60:00');
    expect(formatTime(-5)).toBe('00:00');
  });
});
