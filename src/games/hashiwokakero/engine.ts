/**
 * Pure Hashiwokakero (数桥) rules engine — no DOM, no sound, no storage at module scope.
 *
 * Model:
 * - Islands sit on integer grid cells; each carries a number 1–8 (the required bridge count).
 * - A bridge may connect two islands in the same row/column when no other island sits between
 *   them. Each pair holds 0, 1 or 2 bridges, and bridges may not cross each other.
 * - A solved board has every island's bridge degree equal to its number and all islands connected.
 *
 * Includes a propagation solver (degree bounds + crossing elimination + connectivity pruning),
 * a random generator that verifies uniqueness, and the stateful game engine (selection, bridge
 * cycling, hints, undo, reset, timer, pause, win).
 */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Square grid side length (cells). */
  size: number;
  minIslands: number;
  maxIslands: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', size: 5, minIslands: 6, maxIslands: 8 },
  { id: 'normal', label: '普通', size: 7, minIslands: 10, maxIslands: 13 },
  { id: 'hard', label: '困难', size: 9, minIslands: 15, maxIslands: 19 },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

/** Persistence-safe difficulty (falls back to the default for unknown stored values). */
export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

// ---------------------------------------------------------------------------
// Board geometry
// ---------------------------------------------------------------------------

export interface IslandPosition {
  row: number;
  col: number;
  /** Required bridge degree, 1–8. Layout boards temporarily use 0. */
  value: number;
}

export interface BridgeEdge {
  a: number;
  b: number;
  orientation: 'h' | 'v';
}

export interface Board {
  width: number;
  height: number;
  islands: readonly IslandPosition[];
  edges: readonly BridgeEdge[];
  /** Edge ids touching each island. */
  incident: readonly (readonly number[])[];
  /** Pairs of edge ids that physically cross. */
  crossings: readonly (readonly [number, number])[];
  /** For each edge, the edge ids it crosses. */
  crossingsByEdge: readonly (readonly number[])[];
  /** Map from a normalized island pair key to edge id. */
  edgeByPair: ReadonlyMap<number, number>;
}

function pairKey(n: number, a: number, b: number): number {
  return a < b ? a * n + b : b * n + a;
}

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
];

/**
 * Builds the static board geometry from island positions.
 * Islands may not share a cell; values may be 0 (layout) or 1–8 (puzzle).
 */
export function buildBoard(
  islands: readonly IslandPosition[],
  width: number,
  height: number,
): Board {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Board dimensions must be positive integers');
  }
  const n = islands.length;
  const cellToIsland = new Map<number, number>();
  for (let index = 0; index < n; index += 1) {
    const island = islands[index]!;
    if (!Number.isInteger(island.row) || !Number.isInteger(island.col)) {
      throw new Error('Island coordinates must be integers');
    }
    if (island.row < 0 || island.row >= height || island.col < 0 || island.col >= width) {
      throw new Error('Island falls outside the board');
    }
    if (!Number.isInteger(island.value) || island.value < 0 || island.value > 8) {
      throw new Error('Island values must be integers between 0 and 8');
    }
    const key = island.row * width + island.col;
    if (cellToIsland.has(key)) throw new Error('Two islands share a cell');
    cellToIsland.set(key, index);
  }

  const edges: BridgeEdge[] = [];
  const edgeByPair = new Map<number, number>();
  for (let index = 0; index < n; index += 1) {
    const island = islands[index]!;
    for (const [dr, dc] of DIRECTIONS) {
      let row = island.row + dr;
      let col = island.col + dc;
      while (row >= 0 && row < height && col >= 0 && col < width) {
        const other = cellToIsland.get(row * width + col);
        if (other !== undefined) {
          const key = pairKey(n, index, other);
          if (!edgeByPair.has(key)) {
            edgeByPair.set(key, edges.length);
            edges.push({
              a: index,
              b: other,
              orientation: dr === 0 ? 'h' : 'v',
            });
          }
          break;
        }
        row += dr;
        col += dc;
      }
    }
  }

  const incident: number[][] = Array.from({ length: n }, () => []);
  for (let edge = 0; edge < edges.length; edge += 1) {
    const { a, b } = edges[edge]!;
    incident[a]!.push(edge);
    incident[b]!.push(edge);
  }

  const crossings: [number, number][] = [];
  const crossingsByEdge: number[][] = Array.from({ length: edges.length }, () => []);
  for (let horizontal = 0; horizontal < edges.length; horizontal += 1) {
    const h = edges[horizontal]!;
    if (h.orientation !== 'h') continue;
    const hRow = islands[h.a]!.row;
    const minCol = Math.min(islands[h.a]!.col, islands[h.b]!.col);
    const maxCol = Math.max(islands[h.a]!.col, islands[h.b]!.col);
    for (let vertical = 0; vertical < edges.length; vertical += 1) {
      const v = edges[vertical]!;
      if (v.orientation !== 'v') continue;
      const vCol = islands[v.a]!.col;
      const minRow = Math.min(islands[v.a]!.row, islands[v.b]!.row);
      const maxRow = Math.max(islands[v.a]!.row, islands[v.b]!.row);
      if (minCol < vCol && vCol < maxCol && minRow < hRow && hRow < maxRow) {
        crossings.push([horizontal, vertical]);
        crossingsByEdge[horizontal]!.push(vertical);
        crossingsByEdge[vertical]!.push(horizontal);
      }
    }
  }

  return {
    width,
    height,
    islands,
    edges,
    incident,
    crossings,
    crossingsByEdge,
    edgeByPair,
  };
}

export function edgeBetween(board: Board, a: number, b: number): number | null {
  if (a === b) return null;
  const key = pairKey(board.islands.length, a, b);
  return board.edgeByPair.get(key) ?? null;
}

// ---------------------------------------------------------------------------
// Board state helpers
// ---------------------------------------------------------------------------

/** Bridge count per island. */
export function islandDegrees(board: Board, bridges: ArrayLike<number>): number[] {
  const degrees = new Array<number>(board.islands.length).fill(0);
  for (let edge = 0; edge < board.edges.length; edge += 1) {
    const count = bridges[edge] ?? 0;
    if (count <= 0) continue;
    const { a, b } = board.edges[edge]!;
    degrees[a]! += count;
    degrees[b]! += count;
  }
  return degrees;
}

/** Union-find over islands that have at least one bridge between them. */
export function isConnected(board: Board, bridges: ArrayLike<number>): boolean {
  const n = board.islands.length;
  if (n <= 1) return true;
  const parent = new Int32Array(n);
  for (let index = 0; index < n; index += 1) parent[index] = index;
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
  for (let edge = 0; edge < board.edges.length; edge += 1) {
    if ((bridges[edge] ?? 0) <= 0) continue;
    const { a, b } = board.edges[edge]!;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootA] = rootB;
  }
  const root = find(0);
  for (let index = 1; index < n; index += 1) {
    if (find(index) !== root) return false;
  }
  return true;
}

export function hasCrossing(board: Board, bridges: ArrayLike<number>): boolean {
  for (const [first, second] of board.crossings) {
    if ((bridges[first] ?? 0) > 0 && (bridges[second] ?? 0) > 0) return true;
  }
  return false;
}

/** True when all bridge counts lie in 0–2 and every island's degree matches its number. */
export function degreesMatch(board: Board, bridges: ArrayLike<number>): boolean {
  if (bridges.length !== board.edges.length) return false;
  for (let index = 0; index < bridges.length; index += 1) {
    const count = bridges[index]!;
    if (!Number.isInteger(count) || count < 0 || count > 2) return false;
  }
  const degrees = islandDegrees(board, bridges);
  for (let index = 0; index < board.islands.length; index += 1) {
    if (degrees[index] !== board.islands[index]!.value) return false;
  }
  return true;
}

/** Complete validity: degrees match, no crossing bridges, all islands connected. */
export function isSolved(board: Board, bridges: ArrayLike<number>): boolean {
  return (
    degreesMatch(board, bridges) && !hasCrossing(board, bridges) && isConnected(board, bridges)
  );
}

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

const UNDECIDED = -1;

function buildInitialState(edgeCount: number): Int8Array {
  const state = new Int8Array(edgeCount);
  state.fill(UNDECIDED);
  return state;
}

/** Sound constraint propagation for a partially assigned bridge state. */
function propagate(board: Board, state: Int8Array): boolean {
  let changed = true;
  while (changed) {
    changed = false;
    for (let island = 0; island < board.islands.length; island += 1) {
      const target = board.islands[island]!.value;
      let degree = 0;
      let open = 0;
      for (const edge of board.incident[island]!) {
        const count = state[edge]!;
        if (count === UNDECIDED) open += 1;
        else degree += count;
      }
      if (degree > target) return false;
      const capacity = open * 2;
      if (degree + capacity < target) return false;
      if (open === 0) {
        if (degree !== target) return false;
        continue;
      }
      if (degree === target) {
        for (const edge of board.incident[island]!) {
          if (state[edge] === UNDECIDED) {
            state[edge] = 0;
            changed = true;
          }
        }
      } else if (degree + capacity === target) {
        for (const edge of board.incident[island]!) {
          if (state[edge] === UNDECIDED) {
            state[edge] = 2;
            changed = true;
          }
        }
      }
    }
    for (const [first, second] of board.crossings) {
      const firstCount = state[first]!;
      const secondCount = state[second]!;
      if (firstCount > 0 && secondCount > 0) return false;
      if (firstCount > 0 && secondCount === UNDECIDED) {
        state[second] = 0;
        changed = true;
      } else if (secondCount > 0 && firstCount === UNDECIDED) {
        state[first] = 0;
        changed = true;
      }
    }
  }
  return true;
}

/**
 * Connectivity relaxation: islands are joined through every edge that still carries a bridge
 * or is still undecided. If this relaxed graph is disconnected, no completion can connect it.
 */
function couldBeConnected(board: Board, state: Int8Array): boolean {
  const n = board.islands.length;
  if (n <= 1) return true;
  const parent = new Int32Array(n);
  for (let index = 0; index < n; index += 1) parent[index] = index;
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
  for (let edge = 0; edge < board.edges.length; edge += 1) {
    if (state[edge] === 0) continue;
    const { a, b } = board.edges[edge]!;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootA] = rootB;
  }
  const root = find(0);
  for (let index = 1; index < n; index += 1) {
    if (find(index) !== root) return false;
  }
  return true;
}

function decidedDegrees(board: Board, state: Int8Array): Uint8Array {
  const degrees = new Uint8Array(board.islands.length);
  for (let edge = 0; edge < board.edges.length; edge += 1) {
    const count = state[edge]!;
    if (count <= 0) continue;
    const { a, b } = board.edges[edge]!;
    degrees[a]! += count;
    degrees[b]! += count;
  }
  return degrees;
}

function edgeHasCrossingBridge(board: Board, state: Int8Array, edge: number): boolean {
  for (const other of board.crossingsByEdge[edge]!) {
    if (state[other]! > 0) return true;
  }
  return false;
}

function edgeOptions(board: Board, state: Int8Array, degrees: Uint8Array, edge: number): number[] {
  const { a, b } = board.edges[edge]!;
  const targetA = board.islands[a]!.value;
  const targetB = board.islands[b]!.value;
  const degreeA = degrees[a]!;
  const degreeB = degrees[b]!;
  const options: number[] = [0];
  if (degreeA + 2 <= targetA && degreeB + 2 <= targetB) {
    if (!edgeHasCrossingBridge(board, state, edge)) options.push(1, 2);
  } else if (degreeA + 1 <= targetA && degreeB + 1 <= targetB) {
    if (!edgeHasCrossingBridge(board, state, edge)) options.push(1);
  }
  return options;
}

function searchSolutions(
  board: Board,
  state: Int8Array,
  limit: number,
  solutions: number[][] | null,
): number {
  if (limit <= 0) return 0;
  if (!propagate(board, state)) return 0;
  if (!couldBeConnected(board, state)) return 0;

  let chosen = -1;
  let chosenOptions: number[] | null = null;
  const degrees = decidedDegrees(board, state);
  for (let edge = 0; edge < board.edges.length; edge += 1) {
    if (state[edge] !== UNDECIDED) continue;
    const options = edgeOptions(board, state, degrees, edge);
    if (options.length === 1) {
      chosen = edge;
      chosenOptions = options;
      break;
    }
    if (!chosenOptions || options.length < chosenOptions.length) {
      chosen = edge;
      chosenOptions = options;
    }
  }

  if (chosen === -1) {
    if (!isConnected(board, state)) return 0;
    if (solutions) solutions.push(Array.from(state));
    return 1;
  }

  // Try positive bridge counts first: they constrain the most and speed up discovery.
  const ordered = (chosenOptions ?? []).slice().reverse();
  let total = 0;
  for (const value of ordered) {
    const next = state.slice();
    next[chosen] = value;
    total += searchSolutions(board, next, limit - total, solutions);
    if (total >= limit) return total;
  }
  return total;
}

/** Counts solutions of a board, stopping once `limit` is reached. */
export function countBoardSolutions(board: Board, limit = 2): number {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`limit must be >= 1, got ${limit}`);
  return searchSolutions(board, buildInitialState(board.edges.length), limit, null);
}

/** Returns the first solution found for a board, or null when none exists. */
export function findBoardSolution(board: Board): number[] | null {
  const solutions: number[][] = [];
  searchSolutions(board, buildInitialState(board.edges.length), 1, solutions);
  return solutions[0] ?? null;
}

export interface HashiwokakeroPuzzle {
  difficulty: DifficultyId;
  width: number;
  height: number;
  /** Islands with their required numbers. */
  islands: readonly IslandPosition[];
  /** A valid bridge assignment (one count per `buildBoard` edge). */
  solution: readonly number[];
  /** True when the solver proved this is the only solution. */
  unique: boolean;
}

export function countSolutions(puzzle: HashiwokakeroPuzzle, limit = 2): number {
  return countBoardSolutions(buildBoard(puzzle.islands, puzzle.width, puzzle.height), limit);
}

export function hasUniqueSolution(puzzle: HashiwokakeroPuzzle): boolean {
  return countSolutions(puzzle, 2) === 1;
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.max(0, Math.min(index, Math.floor(rng() * (index + 1))));
    const current = result[index]!;
    result[index] = result[swap]!;
    result[swap] = current;
  }
  return result;
}

interface LayoutDraft {
  board: Board;
  bridges: number[];
}

function edgeCrossesPlaced(board: Board, bridges: ArrayLike<number>, edge: number): boolean {
  for (const other of board.crossingsByEdge[edge]!) {
    if ((bridges[other] ?? 0) > 0) return true;
  }
  return false;
}

/** True when an axis-aligned segment's interior crosses the other segment. */
function segmentsCross(
  a: { row: number; col: number },
  b: { row: number; col: number },
  c: { row: number; col: number },
  d: { row: number; col: number },
): boolean {
  const aHorizontal = a.row === b.row;
  const cHorizontal = c.row === d.row;
  if (aHorizontal === cHorizontal) return false;
  const hStart = aHorizontal ? a : c;
  const hEnd = aHorizontal ? b : d;
  const vStart = aHorizontal ? c : a;
  const vEnd = aHorizontal ? d : b;
  const minCol = Math.min(hStart.col, hEnd.col);
  const maxCol = Math.max(hStart.col, hEnd.col);
  const minRow = Math.min(vStart.row, vEnd.row);
  const maxRow = Math.max(vStart.row, vEnd.row);
  return minCol < vStart.col && vStart.col < maxCol && minRow < hStart.row && hStart.row < maxRow;
}

function pointInsideSegment(
  point: { row: number; col: number },
  start: { row: number; col: number },
  end: { row: number; col: number },
): boolean {
  if (start.row === end.row) {
    return (
      point.row === start.row &&
      point.col > Math.min(start.col, end.col) &&
      point.col < Math.max(start.col, end.col)
    );
  }
  return (
    point.col === start.col &&
    point.row > Math.min(start.row, end.row) &&
    point.row < Math.max(start.row, end.row)
  );
}

const LAYOUT_DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
];

/**
 * Builds a random non-crossing island layout together with a spanning tree of single bridges,
 * then thickens some bridges and adds non-crossing shortcuts. The result is always a valid
 * bridge assignment, so every puzzle this produces is solvable; uniqueness is checked later.
 */
function generateLayoutDraft(def: DifficultyDef, rng: () => number): LayoutDraft | null {
  const size = def.size;
  const target = def.minIslands + Math.floor(rng() * (def.maxIslands - def.minIslands + 1));
  const islands: { row: number; col: number }[] = [
    {
      row: Math.floor(rng() * size),
      col: Math.floor(rng() * size),
    },
  ];
  const tree: [number, number][] = [];
  const maxDistance = Math.max(2, Math.min(4, size - 1));
  const placementAttempts = target * 220;

  for (let attempt = 0; attempt < placementAttempts && islands.length < target; attempt += 1) {
    const parentIndex = Math.floor(rng() * islands.length);
    const parent = islands[parentIndex]!;
    const [dr, dc] = LAYOUT_DIRECTIONS[Math.floor(rng() * LAYOUT_DIRECTIONS.length)]!;
    const distance = 2 + Math.floor(rng() * (maxDistance - 1));
    const next = { row: parent.row + dr * distance, col: parent.col + dc * distance };
    if (next.row < 0 || next.row >= size || next.col < 0 || next.col >= size) continue;

    let clear = true;
    for (const island of islands) {
      if (island.row === next.row && island.col === next.col) {
        clear = false;
        break;
      }
      // Keep at least one empty cell between islands so every bridge has visible length.
      if (Math.abs(island.row - next.row) + Math.abs(island.col - next.col) < 2) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    // The new segment may not pass through an existing island.
    const stepCount = Math.abs(dr * distance) + Math.abs(dc * distance);
    for (let step = 1; step < stepCount; step += 1) {
      const row = parent.row + dr * step;
      const col = parent.col + dc * step;
      if (islands.some((island) => island.row === row && island.col === col)) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    // The new island may not sit inside an existing bridge.
    for (const [startIndex, endIndex] of tree) {
      if (pointInsideSegment(next, islands[startIndex]!, islands[endIndex]!)) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    // The new segment may not cross an existing bridge.
    for (const [startIndex, endIndex] of tree) {
      if (segmentsCross(parent, next, islands[startIndex]!, islands[endIndex]!)) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    islands.push(next);
    tree.push([parentIndex, islands.length - 1]);
  }

  if (islands.length < def.minIslands) return null;

  const board = buildBoard(
    islands.map((island) => ({ ...island, value: 0 })),
    size,
    size,
  );
  const bridges = new Array<number>(board.edges.length).fill(0);
  const degrees = new Array<number>(board.islands.length).fill(0);
  for (const [a, b] of tree) {
    const key = a < b ? a * board.islands.length + b : b * board.islands.length + a;
    const edge = board.edgeByPair.get(key);
    if (edge === undefined) return null;
    bridges[edge] = 1;
    degrees[a]! += 1;
    degrees[b]! += 1;
  }

  const order = shuffled(
    Array.from({ length: board.edges.length }, (_, index) => index),
    rng,
  );

  // Thicken existing bridges; does not introduce crossings.
  for (const edge of order) {
    if (bridges[edge] === 0 || rng() >= 0.32) continue;
    const { a, b } = board.edges[edge]!;
    if (degrees[a]! >= 8 || degrees[b]! >= 8) continue;
    bridges[edge] = 2;
    degrees[a]! += 1;
    degrees[b]! += 1;
  }

  // Add occasional shortcuts that do not cross an existing bridge.
  for (const edge of order) {
    if (bridges[edge] !== 0 || rng() >= 0.42) continue;
    if (edgeCrossesPlaced(board, bridges, edge)) continue;
    const { a, b } = board.edges[edge]!;
    if (degrees[a]! >= 8 || degrees[b]! >= 8) continue;
    bridges[edge] = 1;
    degrees[a]! += 1;
    degrees[b]! += 1;
  }

  return { board, bridges };
}

function makePuzzle(
  def: DifficultyDef,
  layout: Board,
  bridges: readonly number[],
): HashiwokakeroPuzzle | null {
  const degrees = islandDegrees(layout, bridges);
  for (const degree of degrees) {
    if (degree < 1 || degree > 8) return null;
  }
  const islands = layout.islands.map((island, index) => ({
    row: island.row,
    col: island.col,
    value: degrees[index]!,
  }));
  return {
    difficulty: def.id,
    width: layout.width,
    height: layout.height,
    islands,
    solution: bridges.slice(),
    unique: false,
  };
}

const MAX_LAYOUT_ATTEMPTS = 80;

/**
 * Generator that yields once per attempt so callers can drain it synchronously
 * (`generatePuzzle`) or slice it across event-loop turns (`generatePuzzleAsync`).
 * Prefers a proven-unique puzzle; the bounded fallback is always solvable.
 */
export function* generatePuzzleSteps(
  difficulty: DifficultyId,
  rng: () => number = Math.random,
): Generator<void, HashiwokakeroPuzzle, void> {
  const def = getDifficulty(difficulty);
  let fallback: HashiwokakeroPuzzle | null = null;

  for (let attempt = 0; attempt < MAX_LAYOUT_ATTEMPTS; attempt += 1) {
    yield;
    const draft = generateLayoutDraft(def, rng);
    if (!draft) continue;
    const candidate = makePuzzle(def, draft.board, draft.bridges);
    if (!candidate) continue;
    const board = buildBoard(candidate.islands, candidate.width, candidate.height);
    const count = countBoardSolutions(board, 2);
    if (count === 1) return { ...candidate, unique: true };
    if (count === 0) continue;
    if (!fallback) fallback = candidate;
  }

  if (fallback) return fallback;
  throw new Error('Failed to generate a Hashiwokakero puzzle');
}

/** Generates a puzzle synchronously (tests and simple callers). */
export function generatePuzzle(
  difficulty: DifficultyId = DEFAULT_DIFFICULTY,
  rng: () => number = Math.random,
): HashiwokakeroPuzzle {
  const iterator = generatePuzzleSteps(difficulty, rng);
  let next = iterator.next();
  while (!next.done) next = iterator.next();
  return next.value;
}

export class GenerationAbortedError extends Error {
  constructor() {
    super('Hashiwokakero generation aborted');
    this.name = 'GenerationAbortedError';
  }
}

export interface AsyncGenerateOptions {
  signal?: AbortSignal;
  rng?: () => number;
  /** Milliseconds of uninterrupted work before yielding to the event loop. */
  sliceMs?: number;
  /** Override the yield primitive (mainly for tests). */
  yieldToMain?: () => Promise<void>;
}

function defaultYieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Generates a puzzle without blocking the main thread for long. */
export async function generatePuzzleAsync(
  difficulty: DifficultyId,
  options: AsyncGenerateOptions = {},
): Promise<HashiwokakeroPuzzle> {
  const { signal, rng = Math.random, sliceMs = 8, yieldToMain = defaultYieldToMain } = options;
  if (signal?.aborted) throw new GenerationAbortedError();

  const iterator = generatePuzzleSteps(difficulty, rng);
  let sliceStart = Date.now();
  for (;;) {
    if (signal?.aborted) throw new GenerationAbortedError();
    const next = iterator.next();
    if (next.done) return next.value;
    if (Date.now() - sliceStart >= sliceMs) {
      await yieldToMain();
      if (signal?.aborted) throw new GenerationAbortedError();
      sliceStart = Date.now();
    }
  }
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

export type GameStatus = 'playing' | 'won';

export type BridgeError = 'not-adjacent' | 'crossing';

export type ToggleResult =
  | { kind: 'ignored' }
  | { kind: 'error'; reason: BridgeError }
  | {
      kind: 'changed';
      edge: number;
      value: number;
      overDegree: boolean;
      won: boolean;
    };

export interface HintResult {
  edge: number;
  a: number;
  b: number;
  value: number;
  won: boolean;
}

interface UndoEntry {
  bridges: number[];
  hinted: boolean[];
  hintsUsed: number;
  selected: number | null;
}

const MAX_UNDO = 400;

export interface HashiwokakeroEngineOptions {
  puzzle: HashiwokakeroPuzzle;
}

/**
 * State machine for one Hashiwokakero round.
 *
 * - Bridge values cycle 0 → 1 → 2 → 0; structure errors (no direct line, crossing) are rejected.
 * - Temporarily exceeding an island's number is allowed (so a 2-bridge edge can still cycle back
 *   to 0); over-degree islands are flagged and the win check still requires an exact match.
 * - The clock starts on the first successful bridge change, freezes while paused, stops on win.
 */
export class HashiwokakeroEngine {
  readonly puzzle: HashiwokakeroPuzzle;
  readonly board: Board;

  bridges: number[];
  hinted: boolean[];
  selected: number | null = null;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;

  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private undoStack: UndoEntry[] = [];

  constructor(options: HashiwokakeroEngineOptions) {
    const puzzle = options.puzzle;
    this.puzzle = puzzle;
    this.board = buildBoard(puzzle.islands, puzzle.width, puzzle.height);
    if (puzzle.solution.length !== this.board.edges.length) {
      throw new Error('Puzzle solution does not match its bridges');
    }
    if (!isSolved(this.board, puzzle.solution)) {
      throw new Error('Puzzle solution is not a valid bridge assignment');
    }
    this.bridges = new Array<number>(this.board.edges.length).fill(0);
    this.hinted = new Array<boolean>(this.board.edges.length).fill(false);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get canUndo(): boolean {
    return this.status === 'playing' && this.pausedAt === null && this.undoStack.length > 0;
  }

  get islandCount(): number {
    return this.board.islands.length;
  }

  edgeBetween(a: number, b: number): number | null {
    return edgeBetween(this.board, a, b);
  }

  /** True when the edge would cross a bridge that is already placed. */
  edgeCrosses(edge: number): boolean {
    for (const other of this.board.crossingsByEdge[edge]!) {
      if (this.bridges[other]! > 0) return true;
    }
    return false;
  }

  degrees(): number[] {
    return islandDegrees(this.board, this.bridges);
  }

  degreeOf(island: number): number {
    if (!Number.isInteger(island) || island < 0 || island >= this.board.islands.length) return 0;
    let total = 0;
    for (const edge of this.board.incident[island]!) total += this.bridges[edge]!;
    return total;
  }

  bridgeCount(): number {
    let total = 0;
    for (const count of this.bridges) total += count;
    return total;
  }

  overDegreeIslands(): number[] {
    const degrees = this.degrees();
    const result: number[] = [];
    for (let index = 0; index < degrees.length; index += 1) {
      if (degrees[index]! > this.board.islands[index]!.value) result.push(index);
    }
    return result;
  }

  allDegreesMatch(): boolean {
    const degrees = this.degrees();
    for (let index = 0; index < degrees.length; index += 1) {
      if (degrees[index] !== this.board.islands[index]!.value) return false;
    }
    return true;
  }

  isConnected(): boolean {
    return isConnected(this.board, this.bridges);
  }

  select(index: number | null): void {
    if (index === null) {
      this.selected = null;
      return;
    }
    if (!Number.isInteger(index) || index < 0 || index >= this.board.islands.length) return;
    this.selected = index;
  }

  /** Cycles the bridge between two islands: 0 → 1 → 2 → 0. */
  toggleBridge(a: number, b: number, now: number): ToggleResult {
    if (this.status !== 'playing' || this.pausedAt !== null) return { kind: 'ignored' };
    const edge = edgeBetween(this.board, a, b);
    if (edge === null) return { kind: 'error', reason: 'not-adjacent' };
    const current = this.bridges[edge]!;
    const next = (current + 1) % 3;
    if (next > 0 && this.edgeCrosses(edge)) return { kind: 'error', reason: 'crossing' };

    this.ensureClock(now);
    this.pushUndo();
    this.bridges[edge] = next;
    const overDegree = this.overDegreeIslands().length > 0;
    const won = this.checkWin(now);
    return { kind: 'changed', edge, value: next, overDegree, won };
  }

  /** Places the next correct bridge from the puzzle solution (undoable, counted). */
  hint(now: number): HintResult | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    const solution = this.puzzle.solution;
    let target = -1;
    // Remove a wrong bridge first; removals can never create a crossing.
    for (let edge = 0; edge < this.bridges.length; edge += 1) {
      if (this.bridges[edge]! > solution[edge]!) {
        target = edge;
        break;
      }
    }
    if (target === -1) {
      for (let edge = 0; edge < this.bridges.length; edge += 1) {
        if (this.bridges[edge]! !== solution[edge]!) {
          target = edge;
          break;
        }
      }
    }
    if (target === -1) return null;

    this.ensureClock(now);
    this.pushUndo();
    const value = solution[target]!;
    this.bridges[target] = value;
    this.hinted[target] = true;
    this.hintsUsed += 1;
    const { a, b } = this.board.edges[target]!;
    this.selected = a;
    const won = this.checkWin(now);
    return { edge: target, a, b, value, won };
  }

  /** Clears every bridge and restarts the round's clock (selection and hints reset too). */
  reset(): void {
    this.bridges = new Array<number>(this.board.edges.length).fill(0);
    this.hinted = new Array<boolean>(this.board.edges.length).fill(false);
    this.undoStack = [];
    this.hintsUsed = 0;
    this.selected = null;
    this.status = 'playing';
    this.startedAt = null;
    this.endedAt = null;
    this.pausedTotalMs = 0;
  }

  undo(): boolean {
    if (this.status !== 'playing' || this.pausedAt !== null) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.bridges = entry.bridges;
    this.hinted = entry.hinted;
    this.hintsUsed = entry.hintsUsed;
    this.selected = entry.selected;
    return true;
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

  /** Elapsed play time in milliseconds, excluding paused intervals. */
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
      bridges: this.bridges.slice(),
      hinted: this.hinted.slice(),
      hintsUsed: this.hintsUsed,
      selected: this.selected,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  private checkWin(now: number): boolean {
    if (!isSolved(this.board, this.bridges)) return false;
    this.status = 'won';
    this.endedAt = now;
    this.pausedAt = null;
    return true;
  }
}

// ---------------------------------------------------------------------------
// Best-time persistence helpers & formatting
// ---------------------------------------------------------------------------

export type BestTimes = Partial<Record<DifficultyId, number>>;

/** Validates arbitrary stored JSON into a clean BestTimes map (non-negative ms integers). */
export function sanitizeBestTimes(value: unknown): BestTimes {
  const result: BestTimes = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      result[difficulty.id] = Math.floor(raw);
    }
  }
  return result;
}

export interface BestEvaluation {
  best: BestTimes;
  newBest: boolean;
  previousMs: number | null;
  bestMs: number;
}

/** Compares a finished run against the stored best for its difficulty. */
export function evaluateBest(
  previous: BestTimes,
  difficulty: DifficultyId,
  timeMs: number,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const previousMs = previous[difficulty] ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const best: BestTimes = newBest ? { ...previous, [difficulty]: safeTime } : { ...previous };
  return {
    best,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
