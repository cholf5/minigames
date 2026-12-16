/**
 * Pure Slitherlink (数回) rules engine — no DOM, sound, storage or achievements.
 *
 * Model:
 * - The board is a dot lattice: `rows + 1` by `cols + 1` vertices, with one edge between
 *   horizontally / vertically adjacent vertices.
 * - Every cell may carry a clue 0–3: the number of its four surrounding edges that belong
 *   to the loop.
 * - Every vertex must be touched by 0 or 2 loop edges (no branches, no open ends), and the
 *   selected edges must form exactly one closed loop.
 *
 * Includes a propagation solver that proves uniqueness, ten built-in original puzzles,
 * and the stateful round engine (edge cycling, hints, undo, reset, timer, pause, win,
 * best-time / progress persistence helpers).
 */

import { PUZZLE_SOURCES } from './puzzles';

export const MARK_EMPTY = 0;
export const MARK_LINE = 1;
export const MARK_CROSS = 2;
export type EdgeMark = typeof MARK_EMPTY | typeof MARK_LINE | typeof MARK_CROSS;

export type Clue = number | null;

export interface EdgeLayout {
  rows: number;
  cols: number;
  vertexCount: number;
  edgeCount: number;
  horizontalCount: number;
  /** Vertex id at each end of an edge. */
  edgeStart: readonly number[];
  edgeEnd: readonly number[];
  /** Edge ids touching each vertex. */
  vertexEdges: readonly (readonly number[])[];
  /** The four edge ids around each cell, top / right / bottom / left. */
  cellEdges: readonly (readonly number[])[];
  /** Cell ids sharing each edge (0, 1 or 2 of them — border edges touch one cell). */
  edgeCells: readonly (readonly number[])[];
}

export function vertexIndex(cols: number, row: number, col: number): number {
  return row * (cols + 1) + col;
}

export function horizontalEdgeIndex(cols: number, row: number, col: number): number {
  return row * cols + col;
}

export function verticalEdgeIndex(rows: number, cols: number, row: number, col: number): number {
  return (rows + 1) * cols + row * (cols + 1) + col;
}

/** Builds every static structure the board and solver need. */
export function createLayout(rows: number, cols: number): EdgeLayout {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows <= 0 || cols <= 0) {
    throw new Error('Board size must be positive integers');
  }
  if (rows > 16 || cols > 16) throw new Error('Board is too large');

  const horizontalCount = (rows + 1) * cols;
  const edgeCount = horizontalCount + rows * (cols + 1);
  const vertexCount = (rows + 1) * (cols + 1);
  const edgeStart: number[] = [];
  const edgeEnd: number[] = [];

  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      edgeStart.push(vertexIndex(cols, row, col));
      edgeEnd.push(vertexIndex(cols, row, col + 1));
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      edgeStart.push(vertexIndex(cols, row, col));
      edgeEnd.push(vertexIndex(cols, row + 1, col));
    }
  }

  const vertexEdges: number[][] = Array.from({ length: vertexCount }, () => []);
  const edgeCells: number[][] = Array.from({ length: edgeCount }, () => []);
  for (let edge = 0; edge < edgeCount; edge += 1) {
    vertexEdges[edgeStart[edge]!]!.push(edge);
    vertexEdges[edgeEnd[edge]!]!.push(edge);
  }

  const cellEdges: number[][] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      const edges = [
        horizontalEdgeIndex(cols, row, col),
        verticalEdgeIndex(rows, cols, row, col + 1),
        horizontalEdgeIndex(cols, row + 1, col),
        verticalEdgeIndex(rows, cols, row, col),
      ];
      cellEdges.push(edges);
      for (const edge of edges) edgeCells[edge]!.push(cell);
    }
  }

  return {
    rows,
    cols,
    vertexCount,
    edgeCount,
    horizontalCount,
    edgeStart,
    edgeEnd,
    vertexEdges,
    cellEdges,
    edgeCells,
  };
}

// ---------------------------------------------------------------------------
// Board-state queries
// ---------------------------------------------------------------------------

/** Number of line edges around one cell. */
export function cellLineCount(layout: EdgeLayout, marks: ArrayLike<number>, cell: number): number {
  const edges = layout.cellEdges[cell];
  if (!edges) return 0;
  let count = 0;
  for (const edge of edges) {
    if (marks[edge] === MARK_LINE) count += 1;
  }
  return count;
}

/** Line degree of every vertex. */
export function vertexDegrees(layout: EdgeLayout, marks: ArrayLike<number>): number[] {
  const degrees = new Array<number>(layout.vertexCount).fill(0);
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (marks[edge] !== MARK_LINE) continue;
    degrees[layout.edgeStart[edge]!]! += 1;
    degrees[layout.edgeEnd[edge]!]! += 1;
  }
  return degrees;
}

/** Vertices touched by more than two lines (branches) — the only illegal degree. */
export function overDegreeVertices(layout: EdgeLayout, marks: ArrayLike<number>): number[] {
  const degrees = vertexDegrees(layout, marks);
  const result: number[] = [];
  for (let vertex = 0; vertex < degrees.length; vertex += 1) {
    if (degrees[vertex]! > 2) result.push(vertex);
  }
  return result;
}

/** Dangling ends (degree 1) — allowed while solving, illegal in a finished loop. */
export function danglingVertices(layout: EdgeLayout, marks: ArrayLike<number>): number[] {
  const degrees = vertexDegrees(layout, marks);
  const result: number[] = [];
  for (let vertex = 0; vertex < degrees.length; vertex += 1) {
    if (degrees[vertex] === 1) result.push(vertex);
  }
  return result;
}

/** Cells whose line count exceeds their clue. */
export function overClueCells(
  layout: EdgeLayout,
  clues: readonly Clue[],
  marks: ArrayLike<number>,
): number[] {
  const result: number[] = [];
  for (let cell = 0; cell < clues.length; cell += 1) {
    const clue = clues[cell];
    if (clue === null || clue === undefined) continue;
    if (cellLineCount(layout, marks, cell) > clue) result.push(cell);
  }
  return result;
}

/** Cells whose line count equals their clue. */
export function satisfiedClueCells(
  layout: EdgeLayout,
  clues: readonly Clue[],
  marks: ArrayLike<number>,
): number {
  let total = 0;
  for (let cell = 0; cell < clues.length; cell += 1) {
    const clue = clues[cell];
    if (clue === null || clue === undefined) continue;
    if (cellLineCount(layout, marks, cell) === clue) total += 1;
  }
  return total;
}

export function clueCellCount(clues: readonly Clue[]): number {
  let total = 0;
  for (const clue of clues) {
    if (clue !== null && clue !== undefined) total += 1;
  }
  return total;
}

export function lineCount(layout: EdgeLayout, marks: ArrayLike<number>): number {
  let total = 0;
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (marks[edge] === MARK_LINE) total += 1;
  }
  return total;
}

export function allCluesMatch(
  layout: EdgeLayout,
  clues: readonly Clue[],
  marks: ArrayLike<number>,
): boolean {
  for (let cell = 0; cell < clues.length; cell += 1) {
    const clue = clues[cell];
    if (clue === null || clue === undefined) continue;
    if (cellLineCount(layout, marks, cell) !== clue) return false;
  }
  return true;
}

/**
 * True when the line edges form exactly one closed loop: every touched vertex has degree 2
 * and all touched vertices belong to the same component.
 */
export function isSingleLoop(layout: EdgeLayout, marks: ArrayLike<number>): boolean {
  const parent = new Int32Array(layout.vertexCount);
  for (let vertex = 0; vertex < layout.vertexCount; vertex += 1) parent[vertex] = vertex;
  const find = (start: number): number => {
    let root = start;
    while (parent[root] !== root) root = parent[root]!;
    let current = start;
    while (parent[current] !== current) {
      const next = parent[current]!;
      parent[current] = root;
      current = next;
    }
    return root;
  };

  const degrees = new Array<number>(layout.vertexCount).fill(0);
  let lines = 0;
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (marks[edge] !== MARK_LINE) continue;
    lines += 1;
    const a = layout.edgeStart[edge]!;
    const b = layout.edgeEnd[edge]!;
    degrees[a]! += 1;
    degrees[b]! += 1;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootA] = rootB;
  }
  if (lines === 0) return false;

  let root = -1;
  for (let vertex = 0; vertex < layout.vertexCount; vertex += 1) {
    const degree = degrees[vertex]!;
    if (degree !== 0 && degree !== 2) return false;
    if (degree === 2) {
      const current = find(vertex);
      if (root === -1) root = current;
      else if (root !== current) return false;
    }
  }
  return root !== -1;
}

/** A finished board: every clue matches and the lines form one closed loop. */
export function isSolvedBoard(
  layout: EdgeLayout,
  clues: readonly Clue[],
  marks: ArrayLike<number>,
): boolean {
  return allCluesMatch(layout, clues, marks) && isSingleLoop(layout, marks);
}

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

const UNDECIDED = -1;

interface SolverContext {
  layout: EdgeLayout;
  clues: readonly Clue[];
  count: number;
  limit: number;
  first: Int8Array | null;
}

function lineDegreesFromState(layout: EdgeLayout, state: Int8Array): number[] {
  const degrees = new Array<number>(layout.vertexCount).fill(0);
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (state[edge] !== MARK_LINE) continue;
    degrees[layout.edgeStart[edge]!]! += 1;
    degrees[layout.edgeEnd[edge]!]! += 1;
  }
  return degrees;
}

/**
 * Looks at the current line components.
 * - "closed": exactly one component exists and every vertex in it has degree 2.
 * - "invalid": a closed loop already coexists with other line edges.
 * - "none": still open / no lines yet.
 */
function closedLoopState(
  layout: EdgeLayout,
  state: Int8Array,
  degrees: readonly number[],
): 'none' | 'closed' | 'invalid' {
  const parent = new Int32Array(layout.vertexCount);
  for (let vertex = 0; vertex < layout.vertexCount; vertex += 1) parent[vertex] = vertex;
  const find = (start: number): number => {
    let root = start;
    while (parent[root] !== root) root = parent[root]!;
    let current = start;
    while (parent[current] !== current) {
      const next = parent[current]!;
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const touched: number[] = [];
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (state[edge] !== MARK_LINE) continue;
    const a = layout.edgeStart[edge]!;
    const b = layout.edgeEnd[edge]!;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootA] = rootB;
  }
  for (let vertex = 0; vertex < layout.vertexCount; vertex += 1) {
    if (degrees[vertex]! > 0) touched.push(vertex);
  }
  if (touched.length === 0) return 'none';

  const roots = new Map<number, { vertices: number; allFull: boolean }>();
  for (const vertex of touched) {
    const root = find(vertex);
    const entry = roots.get(root) ?? { vertices: 0, allFull: true };
    entry.vertices += 1;
    if (degrees[vertex] !== 2) entry.allFull = false;
    roots.set(root, entry);
  }
  const closedRoots = [...roots.values()].filter((entry) => entry.allFull);
  if (closedRoots.length === 0) return 'none';
  if (roots.size > 1) return 'invalid';
  return 'closed';
}

/**
 * Constraint propagation. Returns false as soon as the partial state cannot be completed.
 * Also applies the "a closed loop cannot grow" rule, which prunes the search hard.
 */
function propagate(layout: EdgeLayout, clues: readonly Clue[], state: Int8Array): boolean {
  let changed = true;
  while (changed) {
    changed = false;

    for (let cell = 0; cell < clues.length; cell += 1) {
      const clue = clues[cell];
      if (clue === null || clue === undefined) continue;
      const edges = layout.cellEdges[cell]!;
      let lines = 0;
      let undecided = 0;
      for (const edge of edges) {
        const value = state[edge]!;
        if (value === MARK_LINE) lines += 1;
        else if (value === UNDECIDED) undecided += 1;
      }
      if (lines > clue || lines + undecided < clue) return false;
      if (undecided === 0) continue;
      if (lines === clue) {
        for (const edge of edges) {
          if (state[edge] === UNDECIDED) {
            state[edge] = MARK_EMPTY;
            changed = true;
          }
        }
      } else if (lines + undecided === clue) {
        for (const edge of edges) {
          if (state[edge] === UNDECIDED) {
            state[edge] = MARK_LINE;
            changed = true;
          }
        }
      }
    }

    for (let vertex = 0; vertex < layout.vertexCount; vertex += 1) {
      const edges = layout.vertexEdges[vertex]!;
      let degree = 0;
      let undecided = 0;
      for (const edge of edges) {
        const value = state[edge]!;
        if (value === MARK_LINE) degree += 1;
        else if (value === UNDECIDED) undecided += 1;
      }
      if (degree > 2) return false;
      if (undecided === 0) {
        if (degree === 1) return false;
        continue;
      }
      if (degree === 2) {
        for (const edge of edges) {
          if (state[edge] === UNDECIDED) {
            state[edge] = MARK_EMPTY;
            changed = true;
          }
        }
      } else if (degree === 1) {
        if (undecided === 1) {
          for (const edge of edges) {
            if (state[edge] === UNDECIDED) {
              state[edge] = MARK_LINE;
              changed = true;
            }
          }
        }
      } else if (undecided === 1) {
        // A single free edge at a degree-0 vertex must stay empty, otherwise it dangles.
        for (const edge of edges) {
          if (state[edge] === UNDECIDED) {
            state[edge] = MARK_EMPTY;
            changed = true;
          }
        }
      }
    }

    // A closed loop leaves no room for any other line: force all remaining edges empty.
    const degrees = lineDegreesFromState(layout, state);
    const loopState = closedLoopState(layout, state, degrees);
    if (loopState === 'invalid') return false;
    if (loopState === 'closed') {
      for (let edge = 0; edge < layout.edgeCount; edge += 1) {
        if (state[edge] === UNDECIDED) {
          state[edge] = MARK_EMPTY;
          changed = true;
        }
      }
    }
  }
  return true;
}

function pickUndecided(layout: EdgeLayout, clues: readonly Clue[], state: Int8Array): number {
  let best = -1;
  let bestScore = -1;
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (state[edge] !== UNDECIDED) continue;
    let score = 0;
    for (const cell of layout.edgeCells[edge]!) {
      const clue = clues[cell];
      if (clue === null || clue === undefined) continue;
      let lines = 0;
      let undecided = 0;
      for (const other of layout.cellEdges[cell]!) {
        const value = state[other]!;
        if (value === MARK_LINE) lines += 1;
        else if (value === UNDECIDED) undecided += 1;
      }
      const slack = undecided - (clue - lines);
      if (slack <= 1) score += 3;
      else if (slack === 2) score += 1;
    }
    for (const vertex of [layout.edgeStart[edge]!, layout.edgeEnd[edge]!]) {
      let degree = 0;
      let undecided = 0;
      for (const other of layout.vertexEdges[vertex]!) {
        const value = state[other]!;
        if (value === MARK_LINE) degree += 1;
        else if (value === UNDECIDED) undecided += 1;
      }
      if (degree === 1) score += 4;
      else if (degree === 0 && undecided === 2) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = edge;
    }
  }
  return best;
}

function completeStateIsValid(
  layout: EdgeLayout,
  clues: readonly Clue[],
  state: Int8Array,
): boolean {
  const marks = new Array<number>(layout.edgeCount).fill(MARK_EMPTY);
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    if (state[edge] === UNDECIDED) return false;
    marks[edge] = state[edge] === MARK_LINE ? MARK_LINE : MARK_EMPTY;
  }
  return isSolvedBoard(layout, clues, marks);
}

function search(ctx: SolverContext, state: Int8Array): boolean {
  if (ctx.count >= ctx.limit) return true;
  if (!propagate(ctx.layout, ctx.clues, state)) return false;

  const edge = pickUndecided(ctx.layout, ctx.clues, state);
  if (edge === -1) {
    if (completeStateIsValid(ctx.layout, ctx.clues, state)) {
      ctx.count += 1;
      if (!ctx.first) ctx.first = state.slice();
    }
    return ctx.count >= ctx.limit;
  }

  for (const value of [MARK_LINE, MARK_EMPTY] as const) {
    const next = state.slice();
    next[edge] = value;
    if (search(ctx, next)) return true;
  }
  return false;
}

function runSolver(
  layout: EdgeLayout,
  clues: readonly Clue[],
  limit: number,
): { count: number; first: Int8Array | null } {
  if (clues.length !== layout.rows * layout.cols) {
    throw new Error('Clue grid does not match the layout');
  }
  const ctx: SolverContext = { layout, clues, count: 0, limit, first: null };
  const state = new Int8Array(layout.edgeCount);
  state.fill(UNDECIDED);
  search(ctx, state);
  return { count: ctx.count, first: ctx.first };
}

/** Counts solutions up to `limit` (use 2 to prove uniqueness). */
export function countSolutions(layout: EdgeLayout, clues: readonly Clue[], limit = 2): number {
  return runSolver(layout, clues, limit).count;
}

/** Finds one solution; returns line marks or null when the clue set is unsolvable. */
export function solveBoard(layout: EdgeLayout, clues: readonly Clue[]): EdgeMark[] | null {
  const result = runSolver(layout, clues, 1);
  if (!result.first) return null;
  const marks: EdgeMark[] = [];
  for (let edge = 0; edge < layout.edgeCount; edge += 1) {
    marks.push(result.first[edge] === MARK_LINE ? MARK_LINE : MARK_EMPTY);
  }
  return marks;
}

// ---------------------------------------------------------------------------
// Built-in puzzles
// ---------------------------------------------------------------------------

export interface PuzzleSource {
  id: string;
  name: string;
  /** One string per cell row: digits 0–3 for clues, `.` for a blank cell. */
  clues: readonly string[];
  /** Closed loop as vertex coordinates [row, col], first point repeated at the end. */
  loop: readonly (readonly [number, number])[];
}

export interface SlitherlinkPuzzle {
  id: string;
  name: string;
  rows: number;
  cols: number;
  clues: readonly Clue[];
  layout: EdgeLayout;
  /** One mark per edge describing the unique solution. */
  solution: readonly EdgeMark[];
  /** Number of line edges in the solution loop. */
  loopLength: number;
}

/** Converts a closed vertex walk into the equivalent set of line edges. */
export function marksFromLoop(
  layout: EdgeLayout,
  loop: readonly (readonly [number, number])[],
): EdgeMark[] {
  const marks = new Array<EdgeMark>(layout.edgeCount).fill(MARK_EMPTY);
  if (loop.length < 5) throw new Error('Loop needs at least four edges');
  const seen = new Set<number>();
  for (let index = 0; index < loop.length - 1; index += 1) {
    const [row, col] = loop[index]!;
    const [nextRow, nextCol] = loop[index + 1]!;
    if (
      row < 0 ||
      row > layout.rows ||
      col < 0 ||
      col > layout.cols ||
      nextRow < 0 ||
      nextRow > layout.rows ||
      nextCol < 0 ||
      nextCol > layout.cols
    ) {
      throw new Error('Loop leaves the board');
    }
    const vertex = vertexIndex(layout.cols, row, col);
    if (seen.has(vertex)) throw new Error('Loop visits a vertex twice');
    seen.add(vertex);
    let edge = -1;
    if (row === nextRow && Math.abs(col - nextCol) === 1) {
      edge = horizontalEdgeIndex(layout.cols, row, Math.min(col, nextCol));
    } else if (col === nextCol && Math.abs(row - nextRow) === 1) {
      edge = verticalEdgeIndex(layout.rows, layout.cols, Math.min(row, nextRow), col);
    } else {
      throw new Error('Loop steps between non-adjacent vertices');
    }
    if (marks[edge] === MARK_LINE) throw new Error('Loop reuses an edge');
    marks[edge] = MARK_LINE;
  }
  const [firstRow, firstCol] = loop[0]!;
  const [lastRow, lastCol] = loop[loop.length - 1]!;
  if (firstRow !== lastRow || firstCol !== lastCol) {
    throw new Error('Loop is not closed');
  }
  return marks;
}

function clueRowsToGrid(rows: readonly string[], cols: number, id: string): Clue[] {
  const clues: Clue[] = [];
  rows.forEach((row, rowIndex) => {
    if (row.length !== cols) {
      throw new Error(`Puzzle ${id} row ${rowIndex + 1} has the wrong width`);
    }
    for (const char of row) {
      if (char === '.') {
        clues.push(null);
      } else if (char >= '0' && char <= '3') {
        clues.push(Number(char));
      } else {
        throw new Error(`Puzzle ${id} has an invalid clue character "${char}"`);
      }
    }
  });
  return clues;
}

/** Validates one raw puzzle and derives its clue grid, layout and solution. */
export function createPuzzle(source: PuzzleSource): SlitherlinkPuzzle {
  if (!source.id.trim()) throw new Error('Puzzle is missing an id');
  if (!source.name.trim()) throw new Error(`Puzzle ${source.id} is missing a name`);
  if (source.clues.length === 0) throw new Error(`Puzzle ${source.id} has no rows`);
  const rows = source.clues.length;
  const cols = source.clues[0]!.length;
  if (cols === 0) throw new Error(`Puzzle ${source.id} has an empty row`);
  const layout = createLayout(rows, cols);
  const clues = clueRowsToGrid(source.clues, cols, source.id);
  const solution = marksFromLoop(layout, source.loop);
  if (!isSolvedBoard(layout, clues, solution)) {
    throw new Error(`Puzzle ${source.id} solution does not match its clues`);
  }
  const loopLength = lineCount(layout, solution);
  return {
    id: source.id,
    name: source.name,
    rows,
    cols,
    clues,
    layout,
    solution,
    loopLength,
  };
}

export const BUILT_IN_PUZZLES: readonly SlitherlinkPuzzle[] = PUZZLE_SOURCES.map(createPuzzle);

export function getPuzzle(id: string): SlitherlinkPuzzle | undefined {
  return BUILT_IN_PUZZLES.find((puzzle) => puzzle.id === id);
}

export function isPuzzleId(value: unknown): value is string {
  return typeof value === 'string' && BUILT_IN_PUZZLES.some((puzzle) => puzzle.id === value);
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

export const HINT_LIMIT = 5;

export type GameStatus = 'playing' | 'won';

export interface CycleResult {
  edge: number;
  mark: EdgeMark;
  overDegree: boolean;
  overClue: boolean;
  won: boolean;
}

export interface HintResult {
  edge: number;
  mark: EdgeMark;
  action: 'place' | 'remove';
  hintsUsed: number;
  won: boolean;
}

interface UndoEntry {
  marks: EdgeMark[];
  hinted: boolean[];
  hintsUsed: number;
  status: GameStatus;
}

const MAX_UNDO = 500;

/**
 * One Slitherlink round.
 *
 * - Each click cycles an edge: empty → line → cross → empty.
 * - Illegal branches / over-counted clues are allowed but flagged, so a misplaced line can
 *   always be cycled back or undone.
 * - The clock starts on the first edge change, freezes while paused, stops on a win.
 */
export class SlitherlinkEngine {
  readonly puzzle: SlitherlinkPuzzle;
  readonly layout: EdgeLayout;

  marks: EdgeMark[];
  hinted: boolean[];
  hintsUsed = 0;
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;

  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private undoStack: UndoEntry[] = [];

  constructor(puzzle: SlitherlinkPuzzle) {
    if (puzzle.layout.rows !== puzzle.rows || puzzle.layout.cols !== puzzle.cols) {
      throw new Error('Puzzle layout does not match its size');
    }
    this.puzzle = puzzle;
    this.layout = puzzle.layout;
    this.marks = new Array<EdgeMark>(this.layout.edgeCount).fill(MARK_EMPTY);
    this.hinted = new Array<boolean>(this.layout.edgeCount).fill(false);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get canUndo(): boolean {
    return this.status === 'playing' && this.pausedAt === null && this.undoStack.length > 0;
  }

  get hintsLeft(): number {
    return Math.max(0, HINT_LIMIT - this.hintsUsed);
  }

  degrees(): number[] {
    return vertexDegrees(this.layout, this.marks);
  }

  overDegree(): number[] {
    return overDegreeVertices(this.layout, this.marks);
  }

  overClues(): number[] {
    return overClueCells(this.layout, this.puzzle.clues, this.marks);
  }

  satisfiedClues(): number {
    return satisfiedClueCells(this.layout, this.puzzle.clues, this.marks);
  }

  clueTotal(): number {
    return clueCellCount(this.puzzle.clues);
  }

  lineTotal(): number {
    return lineCount(this.layout, this.marks);
  }

  /** Current mark for an edge (0 empty, 1 line, 2 cross). */
  markAt(edge: number): EdgeMark {
    if (!Number.isInteger(edge) || edge < 0 || edge >= this.layout.edgeCount) return MARK_EMPTY;
    return this.marks[edge]!;
  }

  /** True when every clue matches and the lines already form one loop. */
  isComplete(): boolean {
    return isSolvedBoard(this.layout, this.puzzle.clues, this.marks);
  }

  /** Cycles one edge; returns null while paused / finished. */
  cycle(edge: number, now: number): CycleResult | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    if (!Number.isInteger(edge) || edge < 0 || edge >= this.layout.edgeCount) return null;
    this.ensureClock(now);
    this.pushUndo();
    const next = ((this.marks[edge]! + 1) % 3) as EdgeMark;
    this.marks[edge] = next;
    this.hinted[edge] = false;
    const overDegree = this.overDegree().length > 0;
    const overClue = this.overClues().length > 0;
    const won = this.checkWin(now);
    return { edge, mark: next, overDegree, overClue, won };
  }

  /**
   * Reveals one correct edge. Removes a wrong line first, otherwise places a missing line.
   * Returns null when the hint budget is spent or the board already matches the solution.
   */
  hint(now: number): HintResult | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    if (this.hintsUsed >= HINT_LIMIT) return null;
    const solution = this.puzzle.solution;

    let target = -1;
    let action: 'place' | 'remove' = 'place';
    for (let edge = 0; edge < this.layout.edgeCount; edge += 1) {
      if (this.marks[edge] === MARK_LINE && solution[edge] !== MARK_LINE) {
        target = edge;
        action = 'remove';
        break;
      }
    }
    if (target === -1) {
      for (let edge = 0; edge < this.layout.edgeCount; edge += 1) {
        if (solution[edge] === MARK_LINE && this.marks[edge] !== MARK_LINE) {
          target = edge;
          action = 'place';
          break;
        }
      }
    }
    if (target === -1) return null;

    this.ensureClock(now);
    this.pushUndo();
    this.marks[target] = action === 'place' ? MARK_LINE : MARK_EMPTY;
    this.hinted[target] = true;
    this.hintsUsed += 1;
    const won = this.checkWin(now);
    return {
      edge: target,
      mark: this.marks[target]!,
      action,
      hintsUsed: this.hintsUsed,
      won,
    };
  }

  undo(): boolean {
    if (this.status !== 'playing' || this.pausedAt !== null) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.marks = entry.marks;
    this.hinted = entry.hinted;
    this.hintsUsed = entry.hintsUsed;
    this.status = entry.status;
    return true;
  }

  /** Clears the board, hint count and clock. */
  reset(): void {
    this.marks = new Array<EdgeMark>(this.layout.edgeCount).fill(MARK_EMPTY);
    this.hinted = new Array<boolean>(this.layout.edgeCount).fill(false);
    this.undoStack = [];
    this.hintsUsed = 0;
    this.status = 'playing';
    this.startedAt = null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
  }

  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  private ensureClock(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }

  private pushUndo(): void {
    this.undoStack.push({
      marks: this.marks.slice(),
      hinted: this.hinted.slice(),
      hintsUsed: this.hintsUsed,
      status: this.status,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  private checkWin(now: number): boolean {
    if (!this.isComplete()) return false;
    this.status = 'won';
    this.endedAt = now;
    this.pausedAt = null;
    return true;
  }
}

// ---------------------------------------------------------------------------
// Progress & best-time persistence helpers
// ---------------------------------------------------------------------------

export interface BestTimes {
  [puzzleId: string]: number;
}

export interface ProgressState {
  lastPuzzleId: string | null;
  best: BestTimes;
}

export function emptyProgress(): ProgressState {
  return { lastPuzzleId: null, best: {} };
}

/** Cleans arbitrary stored JSON into a valid progress record. */
export function sanitizeProgress(value: unknown): ProgressState {
  const result = emptyProgress();
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  const last = record.lastPuzzleId;
  if (typeof last === 'string' && isPuzzleId(last)) result.lastPuzzleId = last;

  const best = record.best;
  if (best && typeof best === 'object') {
    for (const [id, raw] of Object.entries(best as Record<string, unknown>)) {
      if (!isPuzzleId(id)) continue;
      if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        result.best[id] = Math.floor(raw);
      }
    }
  }
  return result;
}

export interface BestEvaluation {
  progress: ProgressState;
  newBest: boolean;
  previousMs: number | null;
  bestMs: number;
}

/** Compares a finished run against the stored best time for its puzzle. */
export function evaluateBest(
  previous: ProgressState,
  puzzleId: string,
  timeMs: number,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const previousMs = previous.best[puzzleId] ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const progress: ProgressState = {
    lastPuzzleId: puzzleId,
    best: newBest ? { ...previous.best, [puzzleId]: safeTime } : { ...previous.best },
  };
  return {
    progress,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

/** Records the puzzle the player last opened, keeping best times. */
export function rememberPuzzle(previous: ProgressState, puzzleId: string): ProgressState {
  if (!isPuzzleId(puzzleId)) return previous;
  return { lastPuzzleId: puzzleId, best: { ...previous.best } };
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
