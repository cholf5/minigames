/**
 * 宝石三消（match-three）的纯规则引擎。
 *
 * 这里只允许纯 TypeScript：不访问 DOM、不播放音效、不读写存储，全部随机决策都通过
 * 可注入的 RNG，因此可以在 Node 环境里直接单测。平台能力（音效、持久化、动画）统一
 * 放在 MatchThreeApp / MatchThreeGame 层。
 *
 * 规则：
 * - 8×8 宝石网格，6 种宝石；相邻交换后必须形成至少 3 个同色连线才生效，否则回退。
 * - 横向 / 纵向连线分别检测，L / T 形会同时产生多条连线；一次消除后宝石下落、顶部补新，
 *   仍能形成连线就会继续连锁，连锁倍率随层数递增。
 * - 4 连生成"横排 / 竖列"特殊宝石，5 连生成炸弹；特殊宝石被消除时会清掉整行 / 整列 /
 *   周围 3×3，并可以引发新的特殊宝石，形成连续引爆。
 * - 每局 30 步，步数用尽结算；没有可行交换时自动洗牌并保证洗牌后仍有可行步。
 */

export const BOARD_SIZE = 8;
export const MIN_MATCH = 3;
export const STARTING_MOVES = 30;
export const TARGET_SCORE = 3000;
export const BASE_GEM_SCORE = 25;
export const FOUR_MATCH_BONUS = 60;
export const FIVE_MATCH_BONUS = 150;
export const SPECIAL_TRIGGER_BONUS = 40;
/** Safety valve: a pathological RNG must never keep one move resolving forever. */
export const MAX_CASCADE_STEPS = 40;

export const GEM_KINDS = ['ruby', 'amber', 'emerald', 'sapphire', 'amethyst', 'diamond'] as const;
export type GemKind = (typeof GEM_KINDS)[number];

/** `line-row` / `line-col` clear a full row / column; `bomb` clears its 3×3 neighbourhood. */
export type SpecialKind = 'line-row' | 'line-col' | 'bomb';
export type GameStatus = 'idle' | 'playing' | 'finished';

export interface Gem {
  /** Stable identity used by the renderer to animate swaps / falls. */
  id: number;
  kind: GemKind;
  special: SpecialKind | null;
}

export type Cell = Gem | null;
/** Row-major 8×8 grid: `board[row][col]`. */
export type Board = Cell[][];

export interface Pos {
  row: number;
  col: number;
}

export type Orientation = 'row' | 'col';

export interface MatchRun {
  orientation: Orientation;
  cells: Pos[];
}

export interface ClearedGem {
  pos: Pos;
  gem: Gem;
}

export interface CreatedSpecial {
  pos: Pos;
  gem: Gem;
}

export interface SpecialTrigger {
  pos: Pos;
  special: SpecialKind;
  gem: Gem;
}

export interface CascadeStep {
  /** 1-based cascade depth; also the score multiplier for this step's gem score. */
  chain: number;
  runs: MatchRun[];
  cleared: ClearedGem[];
  created: CreatedSpecial[];
  triggered: SpecialTrigger[];
  gained: number;
  /** Board after clearing this step, gravity and refill. */
  board: Board;
}

export type SwapFailureReason =
  'out-of-bounds' | 'not-adjacent' | 'empty-cell' | 'no-match' | 'not-playing' | 'no-moves-left';

export interface SwapResolution {
  valid: boolean;
  reason: SwapFailureReason | null;
  /** Board right after the swap, before any clearing (renderer swap animation). */
  swappedBoard: Board | null;
  board: Board;
  steps: CascadeStep[];
  gained: number;
  bestChain: number;
}

export interface SwapOutcome extends SwapResolution {
  score: number;
  movesLeft: number;
  /** Best cascade depth across the whole round, not just this move. */
  bestChain: number;
  status: GameStatus;
  /** True when the resolved board had no legal move and was automatically reshuffled. */
  shuffled: boolean;
}

export interface SwapMove {
  a: Pos;
  b: Pos;
}

export interface GemIdSource {
  next(kind: GemKind, special?: SpecialKind | null): Gem;
}

/** Monotonic id allocator; shared by the engine across a whole session. */
export function createGemIdSource(start = 1): GemIdSource {
  let nextId = Math.max(1, Math.floor(start));
  return {
    next: (kind, special = null) => ({ id: nextId++, kind, special }),
  };
}

export function positionKey(pos: Pos): string {
  return `${pos.row}:${pos.col}`;
}

export function samePos(a: Pos, b: Pos): boolean {
  return a.row === b.row && a.col === b.col;
}

export function inBounds(pos: Pos): boolean {
  return (
    Number.isInteger(pos.row) &&
    Number.isInteger(pos.col) &&
    pos.row >= 0 &&
    pos.row < BOARD_SIZE &&
    pos.col >= 0 &&
    pos.col < BOARD_SIZE
  );
}

export function isAdjacent(a: Pos, b: Pos): boolean {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
}

function parsePositionKey(key: string): Pos {
  const separator = key.indexOf(':');
  return { row: Number(key.slice(0, separator)), col: Number(key.slice(separator + 1)) };
}

function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_SIZE }, () => Array<Cell>(BOARD_SIZE).fill(null));
}

function swapCells(board: Board, a: Pos, b: Pos): Board {
  const next = cloneBoard(board);
  const first = next[a.row][a.col];
  next[a.row][a.col] = next[b.row][b.col];
  next[b.row][b.col] = first;
  return next;
}

function maxGemId(board: Board): number {
  let max = 0;
  for (const row of board) {
    for (const gem of row) {
      if (gem && gem.id > max) max = gem.id;
    }
  }
  return max;
}

function randomIndex(rng: () => number, length: number): number {
  if (length <= 1) return 0;
  const value = rng();
  const normalized = Number.isFinite(value) ? Math.min(0.999999, Math.max(0, value)) : 0;
  return Math.floor(normalized * length);
}

function randomKind(rng: () => number): GemKind {
  return GEM_KINDS[randomIndex(rng, GEM_KINDS.length)]!;
}

/** All horizontal / vertical runs of 3+ equal-kind gems. L / T shapes yield two runs. */
export function findMatches(board: Board): MatchRun[] {
  const runs: MatchRun[] = [];

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    let start = 0;
    while (start < BOARD_SIZE) {
      const gem = board[row][start];
      if (!gem) {
        start += 1;
        continue;
      }
      let end = start + 1;
      while (end < BOARD_SIZE && board[row][end]?.kind === gem.kind) end += 1;
      if (end - start >= MIN_MATCH) {
        const cells: Pos[] = [];
        for (let col = start; col < end; col += 1) cells.push({ row, col });
        runs.push({ orientation: 'row', cells });
      }
      start = end;
    }
  }

  for (let col = 0; col < BOARD_SIZE; col += 1) {
    let start = 0;
    while (start < BOARD_SIZE) {
      const gem = board[start][col];
      if (!gem) {
        start += 1;
        continue;
      }
      let end = start + 1;
      while (end < BOARD_SIZE && board[end][col]?.kind === gem.kind) end += 1;
      if (end - start >= MIN_MATCH) {
        const cells: Pos[] = [];
        for (let row = start; row < end; row += 1) cells.push({ row, col });
        runs.push({ orientation: 'col', cells });
      }
      start = end;
    }
  }

  return runs;
}

export function hasMatches(board: Board): boolean {
  return findMatches(board).length > 0;
}

/**
 * First adjacent swap that would produce a match, scanning row-major. The board is assumed
 * to be match-free (after generation / resolution); the check is deliberately simple.
 */
export function findAvailableMove(board: Board): SwapMove | null {
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const gem = board[row][col];
      if (!gem) continue;
      if (col + 1 < BOARD_SIZE) {
        const neighbour = board[row][col + 1];
        if (neighbour && neighbour.kind !== gem.kind) {
          const a = { row, col };
          const b = { row, col: col + 1 };
          if (hasMatches(swapCells(board, a, b))) return { a, b };
        }
      }
      if (row + 1 < BOARD_SIZE) {
        const neighbour = board[row + 1][col];
        if (neighbour && neighbour.kind !== gem.kind) {
          const a = { row, col };
          const b = { row: row + 1, col };
          if (hasMatches(swapCells(board, a, b))) return { a, b };
        }
      }
    }
  }
  return null;
}

/** Fills the grid while refusing the kind that would complete a run of three. */
function fillNoMatches(rng: () => number, ids: GemIdSource): Board {
  const board = createEmptyBoard();
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const banned = new Set<GemKind>();
      if (col >= 2) {
        const left = board[row][col - 1];
        const farLeft = board[row][col - 2];
        if (left && farLeft && left.kind === farLeft.kind) banned.add(left.kind);
      }
      if (row >= 2) {
        const above = board[row - 1][col];
        const farAbove = board[row - 2][col];
        if (above && farAbove && above.kind === farAbove.kind) banned.add(above.kind);
      }
      const options = GEM_KINDS.filter((kind) => !banned.has(kind));
      board[row][col] = ids.next(options[randomIndex(rng, options.length)]!);
    }
  }
  return board;
}

/**
 * Last-resort repair for a match-free board without a legal move: change one gem at a time
 * until a move appears. Falls back to a deterministic internal RNG, so a hostile injected
 * RNG cannot leave generation stuck.
 */
function repairPlayable(board: Board, ids: GemIdSource): Board {
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const current = board[row][col]?.kind;
      for (const kind of GEM_KINDS) {
        if (kind === current) continue;
        const candidate = cloneBoard(board);
        candidate[row][col] = ids.next(kind);
        if (!hasMatches(candidate) && findAvailableMove(candidate)) return candidate;
      }
    }
  }

  let state = 0x9e3779b9;
  const internalRng = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const candidate = fillNoMatches(internalRng, ids);
    if (findAvailableMove(candidate)) return candidate;
  }
  return fillNoMatches(internalRng, ids);
}

/** Generates a full 8×8 board with no ready-made matches and at least one legal move. */
export function generateBoard(
  rng: () => number = Math.random,
  ids: GemIdSource = createGemIdSource(),
): Board {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const board = fillNoMatches(rng, ids);
    if (findAvailableMove(board)) return board;
  }
  return repairPlayable(fillNoMatches(rng, ids), ids);
}

function shuffleArray<T>(items: readonly T[], rng: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapWith = randomIndex(rng, index + 1);
    const temp = result[index]!;
    result[index] = result[swapWith]!;
    result[swapWith] = temp;
  }
  return result;
}

function boardFromGems(gems: readonly Gem[]): Board {
  const board = createEmptyBoard();
  for (let index = 0; index < gems.length && index < BOARD_SIZE * BOARD_SIZE; index += 1) {
    board[Math.floor(index / BOARD_SIZE)][index % BOARD_SIZE] = gems[index] ?? null;
  }
  return board;
}

/**
 * Reshuffles the existing gems in place (same ids / colours / specials) until the board has
 * no immediate match and at least one legal move. Falls back to a fresh generated board.
 */
export function shuffleBoard(
  board: Board,
  rng: () => number = Math.random,
  ids?: GemIdSource,
): Board {
  const gems = board.flatMap((row) => row.filter((gem): gem is Gem => gem !== null));
  const source = ids ?? createGemIdSource(maxGemId(board) + 1);
  if (gems.length !== BOARD_SIZE * BOARD_SIZE) return generateBoard(rng, source);

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const next = boardFromGems(shuffleArray(gems, rng));
    if (!hasMatches(next) && findAvailableMove(next)) return next;
  }
  return generateBoard(rng, source);
}

function specialEffectCells(special: SpecialKind, pos: Pos): Pos[] {
  const cells: Pos[] = [];
  if (special === 'line-row') {
    for (let col = 0; col < BOARD_SIZE; col += 1) cells.push({ row: pos.row, col });
  } else if (special === 'line-col') {
    for (let row = 0; row < BOARD_SIZE; row += 1) cells.push({ row, col: pos.col });
  } else {
    for (let row = pos.row - 1; row <= pos.row + 1; row += 1) {
      for (let col = pos.col - 1; col <= pos.col + 1; col += 1) {
        const cell = { row, col };
        if (inBounds(cell)) cells.push(cell);
      }
    }
  }
  return cells;
}

interface ClearCollection {
  clearKeys: Set<string>;
  triggeredKeys: Set<string>;
  triggered: SpecialTrigger[];
}

/** Expands matched runs through any special gems they touch (chain-reaction clearing). */
function collectClears(board: Board, runs: MatchRun[]): ClearCollection {
  const clearKeys = new Set<string>();
  const triggeredKeys = new Set<string>();
  const triggered: SpecialTrigger[] = [];
  const queue: Pos[] = [];

  for (const run of runs) {
    for (const cell of run.cells) queue.push(cell);
  }

  while (queue.length > 0) {
    const pos = queue.shift()!;
    const key = positionKey(pos);
    if (clearKeys.has(key)) continue;
    const gem = board[pos.row][pos.col];
    if (!gem) continue;
    clearKeys.add(key);
    if (gem.special && !triggeredKeys.has(key)) {
      triggeredKeys.add(key);
      triggered.push({ pos: { ...pos }, special: gem.special, gem });
      for (const cell of specialEffectCells(gem.special, pos)) queue.push(cell);
    }
  }

  return { clearKeys, triggeredKeys, triggered };
}

function matchBonus(run: MatchRun): number {
  if (run.cells.length >= 5) return FIVE_MATCH_BONUS;
  if (run.cells.length === 4) return FOUR_MATCH_BONUS;
  return 0;
}

function specialForRun(run: MatchRun): SpecialKind {
  if (run.cells.length >= 5) return 'bomb';
  return run.orientation === 'row' ? 'line-row' : 'line-col';
}

/**
 * Picks where a 4/5-match special gem should be born: the swapped destination when it is
 * part of the run, otherwise the run centre, then outward. Never reuses a triggered or
 * already-replaced gem.
 */
function pickAnchor(
  run: MatchRun,
  preferred: Pos,
  board: Board,
  clearKeys: Set<string>,
  triggeredKeys: Set<string>,
  usedAnchors: Set<string>,
): Pos | null {
  const candidates: Pos[] = [];
  if (run.cells.some((cell) => samePos(cell, preferred))) candidates.push(preferred);

  const center = Math.floor((run.cells.length - 1) / 2);
  candidates.push(run.cells[center]!);
  for (let offset = 1; offset < run.cells.length; offset += 1) {
    const before = center - offset;
    const after = center + offset;
    if (before >= 0) candidates.push(run.cells[before]!);
    if (after < run.cells.length) candidates.push(run.cells[after]!);
  }

  for (const cell of candidates) {
    const key = positionKey(cell);
    if (usedAnchors.has(key) || triggeredKeys.has(key) || !clearKeys.has(key)) continue;
    const gem = board[cell.row][cell.col];
    if (!gem || gem.special) continue;
    return cell;
  }
  return null;
}

function collapseBoard(
  board: Board,
  clearKeys: Set<string>,
  created: CreatedSpecial[],
  rng: () => number,
  ids: GemIdSource,
): Board {
  const next = cloneBoard(board);
  for (const key of clearKeys) {
    const pos = parsePositionKey(key);
    next[pos.row][pos.col] = null;
  }
  for (const item of created) {
    next[item.pos.row][item.pos.col] = item.gem;
  }

  for (let col = 0; col < BOARD_SIZE; col += 1) {
    const survivors: Gem[] = [];
    for (let row = BOARD_SIZE - 1; row >= 0; row -= 1) {
      const gem = next[row][col];
      if (gem) survivors.push(gem);
    }
    let writeRow = BOARD_SIZE - 1;
    for (const gem of survivors) {
      next[writeRow][col] = gem;
      writeRow -= 1;
    }
    for (; writeRow >= 0; writeRow -= 1) {
      next[writeRow][col] = ids.next(randomKind(rng));
    }
  }
  return next;
}

interface StepResolution {
  board: Board;
  cleared: ClearedGem[];
  created: CreatedSpecial[];
  triggered: SpecialTrigger[];
  gained: number;
  runs: MatchRun[];
}

function resolveStep(
  board: Board,
  runs: MatchRun[],
  preferred: Pos,
  rng: () => number,
  ids: GemIdSource,
  chain: number,
): StepResolution {
  const { clearKeys, triggeredKeys, triggered } = collectClears(board, runs);

  const created: CreatedSpecial[] = [];
  const usedAnchors = new Set<string>();
  for (const run of runs) {
    if (run.cells.length < 4) continue;
    const anchor = pickAnchor(run, preferred, board, clearKeys, triggeredKeys, usedAnchors);
    if (!anchor) continue;
    usedAnchors.add(positionKey(anchor));
    const base = board[anchor.row][anchor.col];
    if (!base) continue;
    created.push({ pos: { ...anchor }, gem: ids.next(base.kind, specialForRun(run)) });
  }

  const cleared: ClearedGem[] = [];
  for (const key of clearKeys) {
    const pos = parsePositionKey(key);
    const gem = board[pos.row][pos.col];
    if (gem) cleared.push({ pos, gem });
  }
  cleared.sort((a, b) => a.pos.row - b.pos.row || a.pos.col - b.pos.col);

  const runScore = runs.reduce((sum, run) => sum + matchBonus(run), 0);
  const gained =
    clearKeys.size * BASE_GEM_SCORE * chain + runScore + triggered.length * SPECIAL_TRIGGER_BONUS;

  return {
    board: collapseBoard(board, clearKeys, created, rng, ids),
    cleared,
    created,
    triggered,
    gained,
    runs,
  };
}

/**
 * Pure swap resolution: validates adjacency / match, then resolves every cascade step.
 * Does not consume moves or score — `MatchThreeEngine` owns the round state.
 */
export function resolveSwap(
  board: Board,
  a: Pos,
  b: Pos,
  rng: () => number = Math.random,
  ids?: GemIdSource,
): SwapResolution {
  if (!inBounds(a) || !inBounds(b)) {
    return {
      valid: false,
      reason: 'out-of-bounds',
      swappedBoard: null,
      board,
      steps: [],
      gained: 0,
      bestChain: 0,
    };
  }
  if (!isAdjacent(a, b)) {
    return {
      valid: false,
      reason: 'not-adjacent',
      swappedBoard: null,
      board,
      steps: [],
      gained: 0,
      bestChain: 0,
    };
  }
  const first = board[a.row][a.col];
  const second = board[b.row][b.col];
  if (!first || !second) {
    return {
      valid: false,
      reason: 'empty-cell',
      swappedBoard: null,
      board,
      steps: [],
      gained: 0,
      bestChain: 0,
    };
  }
  // Swapping two gems of the same kind cannot change the colour layout.
  if (first.kind === second.kind) {
    return {
      valid: false,
      reason: 'no-match',
      swappedBoard: null,
      board,
      steps: [],
      gained: 0,
      bestChain: 0,
    };
  }

  const swapped = swapCells(board, a, b);
  if (!hasMatches(swapped)) {
    return {
      valid: false,
      reason: 'no-match',
      swappedBoard: null,
      board,
      steps: [],
      gained: 0,
      bestChain: 0,
    };
  }

  const source = ids ?? createGemIdSource(maxGemId(board) + 1);
  let current = swapped;
  const steps: CascadeStep[] = [];
  let gained = 0;

  for (let chain = 1; chain <= MAX_CASCADE_STEPS; chain += 1) {
    const runs = findMatches(current);
    if (runs.length === 0) break;
    const step = resolveStep(current, runs, b, rng, source, chain);
    current = step.board;
    gained += step.gained;
    steps.push({
      chain,
      runs: step.runs,
      cleared: step.cleared,
      created: step.created,
      triggered: step.triggered,
      gained: step.gained,
      board: step.board,
    });
  }

  return {
    valid: true,
    reason: null,
    swappedBoard: swapped,
    board: current,
    steps,
    gained,
    bestChain: steps.length,
  };
}

export interface MatchThreeEngineOptions {
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
  /** Moves per round, defaults to STARTING_MOVES. */
  moves?: number;
  /** Score needed for a "win", defaults to TARGET_SCORE. */
  targetScore?: number;
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback;
}

/**
 * Round state machine: idle → playing → finished. Move-based, so there is no timer and no
 * pause state; the platform pause button stays hidden (GameModule.pause is not implemented).
 */
export class MatchThreeEngine {
  private readonly rng: () => number;
  private readonly ids = createGemIdSource();
  private currentBoard: Board;
  private currentScore = 0;
  private currentMoves: number;
  private currentStatus: GameStatus = 'idle';
  private currentBestChain = 0;

  readonly startingMoves: number;
  readonly targetScore: number;

  constructor(options: MatchThreeEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.startingMoves = positiveInteger(options.moves, STARTING_MOVES);
    this.targetScore = positiveInteger(options.targetScore, TARGET_SCORE);
    this.currentMoves = this.startingMoves;
    this.currentBoard = generateBoard(this.rng, this.ids);
  }

  get board(): Board {
    return this.currentBoard;
  }

  get score(): number {
    return this.currentScore;
  }

  get movesLeft(): number {
    return this.currentMoves;
  }

  get status(): GameStatus {
    return this.currentStatus;
  }

  get bestChain(): number {
    return this.currentBestChain;
  }

  /** Starts (or restarts) a fresh round with a newly generated board. */
  start(): void {
    this.currentBoard = generateBoard(this.rng, this.ids);
    this.currentScore = 0;
    this.currentMoves = this.startingMoves;
    this.currentBestChain = 0;
    this.currentStatus = 'playing';
  }

  /** A legal adjacent swap hint for the current board, or null outside play. */
  getHint(): SwapMove | null {
    if (this.currentStatus !== 'playing' || this.currentMoves <= 0) return null;
    return findAvailableMove(this.currentBoard);
  }

  swap(a: Pos, b: Pos): SwapOutcome {
    if (this.currentStatus !== 'playing') return this.rejected('not-playing');
    if (this.currentMoves <= 0) return this.rejected('no-moves-left');

    const resolution = resolveSwap(this.currentBoard, a, b, this.rng, this.ids);
    if (!resolution.valid) {
      return {
        ...resolution,
        score: this.currentScore,
        movesLeft: this.currentMoves,
        bestChain: this.currentBestChain,
        status: this.currentStatus,
        shuffled: false,
      };
    }

    this.currentBoard = resolution.board;
    this.currentMoves -= 1;
    this.currentScore += resolution.gained;
    if (resolution.bestChain > this.currentBestChain) this.currentBestChain = resolution.bestChain;

    let shuffled = false;
    if (this.currentMoves > 0 && !findAvailableMove(this.currentBoard)) {
      this.currentBoard = shuffleBoard(this.currentBoard, this.rng, this.ids);
      shuffled = true;
    }

    this.currentStatus = this.currentMoves <= 0 ? 'finished' : 'playing';

    return {
      ...resolution,
      // The auto-shuffle (if any) replaced the board after resolution; the renderer must
      // show the shuffled board, not the pre-shuffle snapshot.
      board: this.currentBoard,
      score: this.currentScore,
      movesLeft: this.currentMoves,
      bestChain: this.currentBestChain,
      status: this.currentStatus,
      shuffled,
    };
  }

  private rejected(reason: SwapFailureReason): SwapOutcome {
    return {
      valid: false,
      reason,
      swappedBoard: null,
      board: this.currentBoard,
      steps: [],
      gained: 0,
      bestChain: this.currentBestChain,
      score: this.currentScore,
      movesLeft: this.currentMoves,
      status: this.currentStatus,
      shuffled: false,
    };
  }
}

/** Persisted profile: only completed rounds count toward wins / games. */
export interface MatchThreeProgress {
  bestScore: number;
  bestChain: number;
  bestWinScore: number;
  wins: number;
  games: number;
}

export const EMPTY_PROGRESS: MatchThreeProgress = {
  bestScore: 0,
  bestChain: 0,
  bestWinScore: 0,
  wins: 0,
  games: 0,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** Storage can contain anything (old versions, hand-edited values); never trust it. */
export function sanitizeProgress(raw: unknown): MatchThreeProgress {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_PROGRESS };
  const record = raw as Record<string, unknown>;
  return {
    bestScore: sanitizeCount(record.bestScore),
    bestChain: sanitizeCount(record.bestChain),
    bestWinScore: sanitizeCount(record.bestWinScore),
    wins: sanitizeCount(record.wins),
    games: sanitizeCount(record.games),
  };
}

export interface MatchThreeRunResult {
  score: number;
  bestChain: number;
  won: boolean;
}

/** Folds a finished round into the persisted profile. */
export function mergeProgress(
  progress: MatchThreeProgress,
  result: MatchThreeRunResult,
): MatchThreeProgress {
  const score = Math.max(0, Math.floor(result.score));
  const chain = Math.max(0, Math.floor(result.bestChain));
  return {
    bestScore: Math.max(progress.bestScore, score),
    bestChain: Math.max(progress.bestChain, chain),
    bestWinScore: result.won ? Math.max(progress.bestWinScore, score) : progress.bestWinScore,
    wins: progress.wins + (result.won ? 1 : 0),
    games: progress.games + 1,
  };
}

/** 0–3 stars for the result screen: 60% / 100% / 150% of the target. */
export function starsForScore(score: number, target: number = TARGET_SCORE): number {
  const safeTarget = Number.isFinite(target) && target > 0 ? target : TARGET_SCORE;
  const safeScore = Number.isFinite(score) ? Math.max(0, score) : 0;
  if (safeScore >= safeTarget * 1.5) return 3;
  if (safeScore >= safeTarget) return 2;
  if (safeScore >= safeTarget * 0.6) return 1;
  return 0;
}
