export type DifficultyId = 'beginner' | 'intermediate' | 'expert';

export interface Difficulty {
  id: DifficultyId;
  name: string;
  rows: number;
  cols: number;
  mines: number;
}

export const DIFFICULTIES: readonly Difficulty[] = [
  { id: 'beginner', name: '初级', rows: 9, cols: 9, mines: 10 },
  { id: 'intermediate', name: '中级', rows: 16, cols: 16, mines: 40 },
  { id: 'expert', name: '高级', rows: 16, cols: 30, mines: 99 },
];

export function getDifficulty(id: DifficultyId): Difficulty {
  return DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[0]!;
}

export function isDifficultyId(value: unknown): value is DifficultyId {
  return value === 'beginner' || value === 'intermediate' || value === 'expert';
}

export type CellState = 'hidden' | 'revealed' | 'flagged';

export interface Cell {
  mine: boolean;
  adjacent: number;
  state: CellState;
  exploded: boolean;
  wrongFlag: boolean;
}

export type GameStatus = 'ready' | 'playing' | 'won' | 'lost';

export interface MinesweeperState {
  difficulty: DifficultyId;
  rows: number;
  cols: number;
  mines: number;
  cells: Cell[];
  minesPlaced: boolean;
  status: GameStatus;
  revealedCount: number;
  flags: number;
  startedAt: number | null;
  endedAt: number | null;
}

function emptyCell(): Cell {
  return { mine: false, adjacent: 0, state: 'hidden', exploded: false, wrongFlag: false };
}

export function createBoard(difficultyId: DifficultyId): MinesweeperState {
  const difficulty = getDifficulty(difficultyId);
  const total = difficulty.rows * difficulty.cols;
  return {
    difficulty: difficulty.id,
    rows: difficulty.rows,
    cols: difficulty.cols,
    mines: difficulty.mines,
    cells: Array.from({ length: total }, emptyCell),
    minesPlaced: false,
    status: 'ready',
    revealedCount: 0,
    flags: 0,
    startedAt: null,
    endedAt: null,
  };
}

function cloneState(state: MinesweeperState): MinesweeperState {
  return { ...state, cells: state.cells.map((cell) => ({ ...cell })) };
}

export function getNeighbors(state: MinesweeperState, index: number): number[] {
  const row = Math.floor(index / state.cols);
  const col = index % state.cols;
  const result: number[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < state.rows && c >= 0 && c < state.cols) result.push(r * state.cols + c);
    }
  }
  return result;
}

function placeMines(draft: MinesweeperState, safeIndex: number, rng: () => number): void {
  const forbidden = new Set<number>([safeIndex, ...getNeighbors(draft, safeIndex)]);
  let candidates: number[] = [];
  for (let i = 0; i < draft.cells.length; i += 1) {
    if (!forbidden.has(i)) candidates.push(i);
  }
  // Tiny custom boards may not have enough cells outside the safe zone.
  if (candidates.length < draft.mines) {
    candidates = [];
    for (let i = 0; i < draft.cells.length; i += 1) {
      if (i !== safeIndex) candidates.push(i);
    }
  }
  for (let i = 0; i < draft.mines && i < candidates.length; i += 1) {
    const j = i + Math.floor(rng() * (candidates.length - i));
    const tmp = candidates[i]!;
    candidates[i] = candidates[j]!;
    candidates[j] = tmp;
    draft.cells[candidates[i]!]!.mine = true;
  }
  for (let i = 0; i < draft.cells.length; i += 1) {
    const cell = draft.cells[i]!;
    if (cell.mine) continue;
    cell.adjacent = getNeighbors(draft, i).filter((n) => draft.cells[n]!.mine).length;
  }
  draft.minesPlaced = true;
  draft.status = 'playing';
}

function revealFlood(draft: MinesweeperState, startIndex: number): void {
  const stack = [startIndex];
  while (stack.length > 0) {
    const index = stack.pop()!;
    const cell = draft.cells[index]!;
    if (cell.state !== 'hidden' || cell.mine) continue;
    cell.state = 'revealed';
    draft.revealedCount += 1;
    if (cell.adjacent === 0) {
      for (const neighbor of getNeighbors(draft, index)) {
        const next = draft.cells[neighbor]!;
        if (next.state === 'hidden' && !next.mine) stack.push(neighbor);
      }
    }
  }
}

function lose(draft: MinesweeperState, explodedIndex: number, now: number): void {
  draft.status = 'lost';
  draft.endedAt = now;
  draft.cells[explodedIndex]!.exploded = true;
  for (const cell of draft.cells) {
    if (cell.mine && cell.state !== 'flagged') cell.state = 'revealed';
    if (!cell.mine && cell.state === 'flagged') cell.wrongFlag = true;
  }
}

function checkWin(draft: MinesweeperState, now: number): void {
  if (draft.status !== 'playing') return;
  if (draft.revealedCount !== draft.rows * draft.cols - draft.mines) return;
  draft.status = 'won';
  draft.endedAt = now;
  for (const cell of draft.cells) {
    if (cell.mine && cell.state === 'hidden') cell.state = 'flagged';
  }
  draft.flags = draft.mines;
}

/** Left click / tap: reveal a cell. The first reveal is always safe. */
export function revealCell(
  state: MinesweeperState,
  index: number,
  now: number = Date.now(),
  rng: () => number = Math.random,
): MinesweeperState {
  if (state.status === 'won' || state.status === 'lost') return state;
  const target = state.cells[index];
  if (!target || target.state !== 'hidden') return state;

  const draft = cloneState(state);
  if (!draft.minesPlaced) {
    placeMines(draft, index, rng);
    draft.startedAt = now;
    draft.endedAt = null;
  }
  if (draft.cells[index]!.mine) {
    draft.cells[index]!.state = 'revealed';
    lose(draft, index, now);
    return draft;
  }
  revealFlood(draft, index);
  checkWin(draft, now);
  return draft;
}

/** Right click / flag button: toggle a flag on a hidden cell. */
export function toggleFlag(state: MinesweeperState, index: number): MinesweeperState {
  if (state.status === 'won' || state.status === 'lost') return state;
  const target = state.cells[index];
  if (!target || target.state === 'revealed') return state;
  const draft = cloneState(state);
  const cell = draft.cells[index]!;
  if (cell.state === 'flagged') {
    cell.state = 'hidden';
    draft.flags -= 1;
  } else {
    cell.state = 'flagged';
    draft.flags += 1;
  }
  return draft;
}

/** Click on a revealed number whose adjacent flags match: reveal remaining neighbors. */
export function chordCell(
  state: MinesweeperState,
  index: number,
  now: number = Date.now(),
): MinesweeperState {
  if (state.status !== 'playing') return state;
  const target = state.cells[index];
  if (!target || target.state !== 'revealed' || target.adjacent <= 0) return state;

  const neighbors = getNeighbors(state, index);
  const flagged = neighbors.filter((n) => state.cells[n]!.state === 'flagged').length;
  if (flagged !== target.adjacent) return state;

  const hidden = neighbors.filter((n) => state.cells[n]!.state === 'hidden');
  if (hidden.length === 0) return state;

  const draft = cloneState(state);
  const mineIndex = hidden.find((n) => draft.cells[n]!.mine);
  if (mineIndex !== undefined) {
    draft.cells[mineIndex]!.state = 'revealed';
    lose(draft, mineIndex, now);
    return draft;
  }
  for (const n of hidden) revealFlood(draft, n);
  checkWin(draft, now);
  return draft;
}
