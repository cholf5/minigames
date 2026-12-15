import { DIRECTION_DELTAS, type Direction, type ParsedLevel } from './engine';

/**
 * Small A* + dead-square solver used by the level tests (and to verify the authored
 * level set is solvable). Pure, DOM-free, not imported by the game UI.
 */
export interface SolveResult {
  solvable: boolean;
  /** Optimal number of player steps (each walk or push costs one step). */
  minSteps: number | null;
  pushes: number | null;
  solution: Direction[] | null;
  /** True when the search hit the expansion limit before proving/disproving solvability. */
  exhausted: boolean;
}

export interface SolveOptions {
  maxExpansions?: number;
}

const DIRECTION_ORDER: readonly Direction[] = ['up', 'down', 'left', 'right'];

interface HeapEntry {
  key: string;
  f: number;
  g: number;
  player: number;
  boxes: number[];
}

class MinHeap {
  private readonly items: HeapEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: HeapEntry): void {
    const items = this.items;
    items.push(entry);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (compare(items[parent]!, items[index]!) <= 0) break;
      [items[parent], items[index]] = [items[index]!, items[parent]!];
      index = parent;
    }
  }

  pop(): HeapEntry | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && compare(items[left]!, items[smallest]!) < 0) smallest = left;
        if (right < items.length && compare(items[right]!, items[smallest]!) < 0) smallest = right;
        if (smallest === index) break;
        [items[smallest], items[index]] = [items[index]!, items[smallest]!];
        index = smallest;
      }
    }
    return top;
  }
}

function compare(a: HeapEntry, b: HeapEntry): number {
  if (a.f !== b.f) return a.f - b.f;
  // Prefer deeper nodes on ties to reach goals faster while keeping f optimal.
  return b.g - a.g;
}

interface LevelIndex {
  width: number;
  height: number;
  total: number;
  walls: boolean[];
  neighbors: number[][];
  live: boolean[];
  heuristic: number[];
  goals: number[];
}

function buildIndex(level: ParsedLevel): LevelIndex {
  const { width, height } = level;
  const total = width * height;
  const walls = level.walls.map(Boolean);
  const neighbors: number[][] = Array.from({ length: total }, () => [-1, -1, -1, -1]);
  const dirs = DIRECTION_ORDER.map((direction) => DIRECTION_DELTAS[direction]);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      for (let d = 0; d < 4; d += 1) {
        const nx = x + dirs[d]!.dx;
        const ny = y + dirs[d]!.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (!walls[next]) neighbors[index]![d] = next;
      }
    }
  }

  const goals: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (level.goals[index]) goals.push(index);
  }

  // Live cells: cells from which a box can be pushed (pulled in reverse) to some goal,
  // ignoring other boxes. Boxes on non-live cells are permanently stuck.
  const live = new Array<boolean>(total).fill(false);
  const pullQueue: number[] = [];
  for (const goal of goals) {
    live[goal] = true;
    pullQueue.push(goal);
  }
  for (let head = 0; head < pullQueue.length; head += 1) {
    const cell = pullQueue[head]!;
    const x = cell % width;
    const y = Math.floor(cell / width);
    for (let d = 0; d < 4; d += 1) {
      // Reverse of a push in direction d: box came from `from`, player stood at `stand`.
      const dx = dirs[d]!.dx;
      const dy = dirs[d]!.dy;
      const fromX = x - dx;
      const fromY = y - dy;
      const standX = x - 2 * dx;
      const standY = y - 2 * dy;
      if (fromX < 0 || fromY < 0 || fromX >= width || fromY >= height) continue;
      if (standX < 0 || standY < 0 || standX >= width || standY >= height) continue;
      const from = fromY * width + fromX;
      const stand = standY * width + standX;
      if (walls[from] || walls[stand] || live[from]) continue;
      live[from] = true;
      pullQueue.push(from);
    }
  }

  // Admissible lower bound on pushes: shortest wall-respecting distance to any goal.
  const heuristic = new Array<number>(total).fill(Number.POSITIVE_INFINITY);
  const bfs: number[] = [];
  for (const goal of goals) {
    heuristic[goal] = 0;
    bfs.push(goal);
  }
  for (let head = 0; head < bfs.length; head += 1) {
    const cell = bfs[head]!;
    const x = cell % width;
    const y = Math.floor(cell / width);
    const dist = heuristic[cell]!;
    for (const dir of dirs) {
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (walls[next] || heuristic[next]! <= dist + 1) continue;
      heuristic[next] = dist + 1;
      bfs.push(next);
    }
  }

  return { width, height, total, walls, neighbors, live, heuristic, goals };
}

function stateKey(player: number, boxes: readonly number[]): string {
  return `${player}|${boxes.join(',')}`;
}

export function solveLevel(level: ParsedLevel, options: SolveOptions = {}): SolveResult {
  const maxExpansions = options.maxExpansions ?? 400_000;
  const index = buildIndex(level);
  const width = level.width;
  const startPlayer = level.player.y * width + level.player.x;
  const startBoxes = level.boxes.map((box) => box.y * width + box.x).sort((a, b) => a - b);

  if (startBoxes.some((cell) => !index.live[cell]!)) {
    return { solvable: false, minSteps: null, pushes: null, solution: null, exhausted: false };
  }

  const isGoal = (cell: number): boolean => Boolean(level.goals[cell]);
  const goalBoxes = (boxes: readonly number[]): boolean => boxes.every(isGoal);
  const heuristicOf = (boxes: readonly number[]): number => {
    let sum = 0;
    for (const cell of boxes) {
      const d = index.heuristic[cell]!;
      if (!Number.isFinite(d)) return Number.POSITIVE_INFINITY;
      sum += d;
    }
    return sum;
  };

  const startKey = stateKey(startPlayer, startBoxes);
  if (goalBoxes(startBoxes)) {
    return { solvable: true, minSteps: 0, pushes: 0, solution: [], exhausted: false };
  }

  const bestG = new Map<string, number>();
  const parents = new Map<string, { prev: string; direction: Direction }>();
  const heap = new MinHeap();
  bestG.set(startKey, 0);
  heap.push({
    key: startKey,
    f: heuristicOf(startBoxes),
    g: 0,
    player: startPlayer,
    boxes: startBoxes,
  });

  let expansions = 0;
  let exhausted = false;

  while (heap.size > 0) {
    const current = heap.pop()!;
    if (bestG.get(current.key) !== current.g) continue;
    if (expansions >= maxExpansions) {
      exhausted = true;
      break;
    }
    expansions += 1;

    if (goalBoxes(current.boxes)) {
      const solution: Direction[] = [];
      let cursor = current.key;
      while (cursor !== startKey) {
        const parent = parents.get(cursor);
        if (!parent) break;
        solution.push(parent.direction);
        cursor = parent.prev;
      }
      solution.reverse();
      let pushes = 0;
      const boxSet = new Set(startBoxes);
      let playerCell = startPlayer;
      for (const direction of solution) {
        const delta = DIRECTION_DELTAS[direction];
        const dx = delta.dx;
        const dy = delta.dy;
        const x = playerCell % width;
        const y = Math.floor(playerCell / width);
        const target = (y + dy) * width + (x + dx);
        if (boxSet.has(target)) {
          pushes += 1;
          boxSet.delete(target);
          boxSet.add((y + 2 * dy) * width + (x + 2 * dx));
        }
        playerCell = target;
      }
      return {
        solvable: true,
        minSteps: solution.length,
        pushes,
        solution,
        exhausted: false,
      };
    }

    const nextG = current.g + 1;
    for (let d = 0; d < 4; d += 1) {
      const direction = DIRECTION_ORDER[d]!;
      const nextPlayer = index.neighbors[current.player]![d]!;
      if (nextPlayer === -1) continue;

      let nextBoxes = current.boxes;
      const boxPos = current.boxes.indexOf(nextPlayer);
      if (boxPos !== -1) {
        const beyond = index.neighbors[nextPlayer]![d]!;
        if (beyond === -1) continue;
        if (current.boxes.includes(beyond)) continue;
        if (!index.live[beyond]!) continue;
        nextBoxes = current.boxes.slice();
        nextBoxes[boxPos] = beyond;
        nextBoxes.sort((a, b) => a - b);
      }

      const key = stateKey(nextPlayer, nextBoxes);
      const known = bestG.get(key);
      if (known !== undefined && known <= nextG) continue;
      bestG.set(key, nextG);
      parents.set(key, { prev: current.key, direction });
      const h = heuristicOf(nextBoxes);
      if (!Number.isFinite(h)) continue;
      heap.push({
        key,
        f: nextG + h,
        g: nextG,
        player: nextPlayer,
        boxes: nextBoxes,
      });
    }
  }

  return {
    solvable: false,
    minSteps: null,
    pushes: null,
    solution: null,
    exhausted,
  };
}
