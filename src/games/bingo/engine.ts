/**
 * 幸运宾果（bingo）纯规则引擎：75 球宾果。
 *
 * 每张 5×5 卡片：B/I/N/G/O 五列分别对应 1–15 / 16–30 / 31–45 / 46–60 / 61–75，
 * 中心格（索引 12）为自由格（FREE），默认已标记。号池 1–75 用可注入随机源洗乱后依次摇出，
 * 玩家点击标记已摇出的号码；AI 对手在摇号后 0.8–1.8 秒内自动标记自己的卡片。
 * 三种模式：单线竞速（任意 1 条线）、双线挑战（2 条不同连线）、全满（24 个数字全部标记）。
 *
 * 本文件不触碰 DOM、计时器、音频或平台模块：所有函数都是纯函数，随机源可注入（默认
 * Math.random），时间由 tick(state, deltaMs, rng) 推进，因此规则完全确定、可单测。
 *
 * 时间规则：
 * - clockMs 为对局内时间；tick 的实时增量乘以速度倍率后累加到 clockMs，暂停时冻结。
 * - 首球在 1.6 秒后摇出，之后每次摇号间隔在 2.5–3.5 秒之间随机。
 * - AI 标记延迟在 0.8–1.8 秒之间随机（同样使用对局内时间）。
 */

export type Rng = () => number;

export const BOARD_SIZE = 5;
export const CELL_COUNT = 25;
export const FREE_CELL = 12;
export const POOL_MAX = 75;
export const DRAW_MIN_MS = 2500;
export const DRAW_MAX_MS = 3500;
export const FIRST_DRAW_DELAY_MS = 1600;
export const AI_MIN_DELAY_MS = 800;
export const AI_MAX_DELAY_MS = 1800;
export const SPEEDS = [1, 2, 4] as const;
export type GameSpeed = (typeof SPEEDS)[number];

export const COLUMN_LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;
export type ColumnLetter = (typeof COLUMN_LETTERS)[number];

export interface ColumnRange {
  readonly index: number;
  readonly letter: ColumnLetter;
  readonly min: number;
  readonly max: number;
}

export const COLUMN_RANGES: readonly ColumnRange[] = COLUMN_LETTERS.map((letter, index) => ({
  index,
  letter,
  min: index * 15 + 1,
  max: index * 15 + 15,
}));

export type BingoMode = 'line' | 'double' | 'full';

export interface BingoModeDef {
  readonly id: BingoMode;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  /** Lines required to win; null for full-card mode. */
  readonly targetLines: number | null;
  /** Number of marked number cells required to win (24 for full-card mode). */
  readonly targetMarks: number;
}

export const BINGO_MODES: readonly BingoModeDef[] = [
  {
    id: 'line',
    label: '单线竞速',
    shortLabel: '单线',
    description: '任意一行、一列或对角线连成 5 格（中心格 FREE 已点亮）即可获胜。',
    targetLines: 1,
    targetMarks: 0,
  },
  {
    id: 'double',
    label: '双线挑战',
    shortLabel: '双线',
    description: '同时完成任意两条不同的连线（行、列或对角线）即可获胜。',
    targetLines: 2,
    targetMarks: 0,
  },
  {
    id: 'full',
    label: '全满',
    shortLabel: '全满',
    description: '把卡片上全部 24 个数字格都标记（Blackout）即可获胜。',
    targetLines: null,
    targetMarks: 24,
  },
];

const MODE_MAP: ReadonlyMap<string, BingoModeDef> = new Map(
  BINGO_MODES.map((mode) => [mode.id, mode]),
);

export function isBingoMode(value: unknown): value is BingoMode {
  return typeof value === 'string' && MODE_MAP.has(value);
}

export function getModeDef(id: BingoMode): BingoModeDef {
  return MODE_MAP.get(id) ?? BINGO_MODES[0];
}

export type LineKind = 'row' | 'column' | 'diagonal';

export interface LineDef {
  readonly id: string;
  readonly kind: LineKind;
  readonly cells: readonly number[];
}

/** All 12 winning lines: 5 rows, 5 columns and 2 diagonals. */
export const LINES: readonly LineDef[] = (() => {
  const lines: LineDef[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    lines.push({
      id: `row-${row}`,
      kind: 'row',
      cells: Array.from({ length: BOARD_SIZE }, (_, col) => row * BOARD_SIZE + col),
    });
  }
  for (let col = 0; col < BOARD_SIZE; col += 1) {
    lines.push({
      id: `col-${col}`,
      kind: 'column',
      cells: Array.from({ length: BOARD_SIZE }, (_, row) => row * BOARD_SIZE + col),
    });
  }
  lines.push({ id: 'diag-main', kind: 'diagonal', cells: [0, 6, 12, 18, 24] });
  lines.push({ id: 'diag-anti', kind: 'diagonal', cells: [4, 8, 12, 16, 20] });
  return lines;
})();

export const LINE_COUNT = LINES.length;

/* ------------------------------------------------------------------ */
/* Number helpers                                                      */
/* ------------------------------------------------------------------ */

export function columnOfNumber(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > POOL_MAX) return -1;
  return Math.floor((value - 1) / 15);
}

export function letterForNumber(value: number): ColumnLetter | null {
  const column = columnOfNumber(value);
  return column >= 0 ? COLUMN_LETTERS[column] : null;
}

/** Short call label such as "B12" or "O75". */
export function callLabel(value: number): string {
  const letter = letterForNumber(value);
  return letter ? `${letter}${value}` : String(value);
}

function randomInt(rng: Rng, min: number, max: number): number {
  const raw = rng();
  const value = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;
  const span = max - min + 1;
  return Math.min(max, min + Math.floor(value * span));
}

export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(rng, 0, i);
    const temp = copy[i];
    copy[i] = copy[j];
    copy[j] = temp;
  }
  return copy;
}

/** Returns a freshly shuffled 1–75 draw order. */
export function createNumberPool(rng: Rng = Math.random): number[] {
  return shuffle(
    Array.from({ length: POOL_MAX }, (_, index) => index + 1),
    rng,
  );
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

export interface BingoCard {
  readonly id: string;
  readonly name: string;
  /** 25 cells in row-major order; index 12 (center) is the FREE cell (null). */
  readonly cells: readonly (number | null)[];
}

function pickColumnNumbers(rng: Rng, column: number, count: number): number[] {
  const range = COLUMN_RANGES[column];
  const numbers: number[] = [];
  for (let n = range.min; n <= range.max; n += 1) numbers.push(n);
  for (let i = 0; i < count; i += 1) {
    const j = randomInt(rng, i, numbers.length - 1);
    const temp = numbers[i];
    numbers[i] = numbers[j];
    numbers[j] = temp;
  }
  return numbers.slice(0, count);
}

/** Generates one valid 5×5 bingo card (column ranges respected, no duplicates, FREE center). */
export function generateCard(rng: Rng = Math.random, id = 'player', name = '你'): BingoCard {
  const cells: (number | null)[] = new Array<number | null>(CELL_COUNT).fill(null);
  for (let col = 0; col < BOARD_SIZE; col += 1) {
    const isFreeColumn = col === 2;
    const picks = pickColumnNumbers(rng, col, isFreeColumn ? BOARD_SIZE - 1 : BOARD_SIZE);
    let pickIndex = 0;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      if (isFreeColumn && row === 2) {
        cells[row * BOARD_SIZE + col] = null;
      } else {
        cells[row * BOARD_SIZE + col] = picks[pickIndex];
        pickIndex += 1;
      }
    }
  }
  return { id, name, cells };
}

export function createEmptyMarked(): boolean[] {
  const marked = new Array<boolean>(CELL_COUNT).fill(false);
  marked[FREE_CELL] = true;
  return marked;
}

export function cardSignature(card: BingoCard): string {
  return card.cells.map((value) => (value === null ? 'F' : String(value))).join(',');
}

/** Index of the cell holding `value` on a card, or -1 if the card does not contain it. */
export function findCellForNumber(card: BingoCard, value: number): number {
  return card.cells.indexOf(value);
}

/* ------------------------------------------------------------------ */
/* Lines, progress & goals                                             */
/* ------------------------------------------------------------------ */

export function getCompletedLines(marked: readonly boolean[]): LineDef[] {
  return LINES.filter((line) => line.cells.every((cell) => marked[cell] === true));
}

export function getCompletedLineIds(marked: readonly boolean[]): string[] {
  return getCompletedLines(marked).map((line) => line.id);
}

/** Counts marked number cells (the FREE center is not counted; max 24). */
export function getMarkedNumberCount(marked: readonly boolean[]): number {
  let count = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (i !== FREE_CELL && marked[i] === true) count += 1;
  }
  return count;
}

/** Cells that belong to at least one completed line (for line highlighting). */
export function getCompletedLineCells(marked: readonly boolean[]): number[] {
  const cells = new Set<number>();
  for (const line of getCompletedLines(marked)) {
    for (const cell of line.cells) cells.add(cell);
  }
  return [...cells].sort((a, b) => a - b);
}

export interface GoalProgress {
  readonly current: number;
  readonly target: number;
  readonly unit: 'lines' | 'marks';
}

export function getProgress(mode: BingoMode, marked: readonly boolean[]): GoalProgress {
  const def = getModeDef(mode);
  if (def.targetLines === null) {
    return {
      current: Math.min(getMarkedNumberCount(marked), def.targetMarks),
      target: def.targetMarks,
      unit: 'marks',
    };
  }
  return {
    current: Math.min(getCompletedLines(marked).length, def.targetLines),
    target: def.targetLines,
    unit: 'lines',
  };
}

export function isGoalReached(mode: BingoMode, marked: readonly boolean[]): boolean {
  const def = getModeDef(mode);
  if (def.targetLines === null) return getMarkedNumberCount(marked) >= def.targetMarks;
  return getCompletedLines(marked).length >= def.targetLines;
}

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */

export const AI_NAMES = ['星仔', '彩灯'] as const;

export type OpponentId = 'ai-1' | 'ai-2';
export type WinnerId = 'player' | OpponentId;
export type GameStatus = 'ready' | 'playing' | 'finished';
export type FinishReason = BingoMode | 'exhausted';

export interface PlayerState {
  readonly card: BingoCard;
  readonly marked: readonly boolean[];
}

export interface PendingAiMark {
  readonly cell: number;
  readonly number: number;
  /** Absolute game clock (ms) at which this mark resolves. */
  readonly dueAt: number;
}

export interface OpponentState {
  readonly id: OpponentId;
  readonly name: string;
  readonly card: BingoCard;
  readonly marked: readonly boolean[];
  readonly pending: readonly PendingAiMark[];
}

export interface BingoGameState {
  readonly mode: BingoMode;
  readonly status: GameStatus;
  readonly paused: boolean;
  readonly speed: GameSpeed;
  readonly autoMark: boolean;
  /** Active game time in ms (scaled by speed, frozen while paused/finished). */
  readonly clockMs: number;
  /** Remaining game time until the next ball is drawn. */
  readonly nextDrawInMs: number;
  /** Full interval used for the current draw countdown (for progress display). */
  readonly drawIntervalMs: number;
  /** Remaining numbers in draw order. */
  readonly pool: readonly number[];
  /** Drawn numbers in call order. */
  readonly called: readonly number[];
  readonly lastCalled: number | null;
  readonly player: PlayerState;
  readonly opponents: readonly OpponentState[];
  /** Winner id once finished; null while playing or when the pool runs out. */
  readonly winner: WinnerId | null;
  readonly finishReason: FinishReason | null;
}

export interface CreateGameOptions {
  readonly mode?: BingoMode;
  readonly autoMark?: boolean;
  /** Number of AI rivals (UI offers 1–2; 0 is useful for tests). */
  readonly opponents?: 0 | 1 | 2;
  readonly speed?: GameSpeed;
}

export function isGameSpeed(value: unknown): value is GameSpeed {
  return value === 1 || value === 2 || value === 4;
}

export function createGame(
  rng: Rng = Math.random,
  options: CreateGameOptions = {},
): BingoGameState {
  const mode: BingoMode = isBingoMode(options.mode) ? options.mode : 'line';
  const opponentsCount = options.opponents === 0 || options.opponents === 2 ? options.opponents : 1;
  const speed: GameSpeed = isGameSpeed(options.speed) ? options.speed : 1;
  const autoMark = options.autoMark === true;

  const pool = createNumberPool(rng);
  const playerCard = generateCard(rng, 'player', '你');
  const usedSignatures = new Set<string>([cardSignature(playerCard)]);
  const opponents: OpponentState[] = [];

  for (let index = 0; index < opponentsCount; index += 1) {
    const id = (index === 0 ? 'ai-1' : 'ai-2') as OpponentId;
    const name = AI_NAMES[index] ?? `对手 ${index + 1}`;
    let card = generateCard(rng, id, name);
    for (let attempt = 0; attempt < 8 && usedSignatures.has(cardSignature(card)); attempt += 1) {
      card = generateCard(rng, id, name);
    }
    usedSignatures.add(cardSignature(card));
    opponents.push({
      id,
      name,
      card,
      marked: createEmptyMarked(),
      pending: [],
    });
  }

  return {
    mode,
    status: 'ready',
    paused: false,
    speed,
    autoMark,
    clockMs: 0,
    nextDrawInMs: 0,
    drawIntervalMs: 0,
    pool,
    called: [],
    lastCalled: null,
    player: { card: playerCard, marked: createEmptyMarked() },
    opponents,
    winner: null,
    finishReason: null,
  };
}

function finish(
  state: BingoGameState,
  winner: WinnerId | null,
  reason: FinishReason,
): BingoGameState {
  return {
    ...state,
    status: 'finished',
    paused: false,
    winner,
    finishReason: reason,
  };
}

export type WinnerSide = 'player' | 'ai' | 'draw' | null;

export function getWinnerSide(state: BingoGameState): WinnerSide {
  if (state.status !== 'finished') return null;
  if (state.winner === 'player') return 'player';
  if (state.winner === null) return 'draw';
  return 'ai';
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

export function startGame(state: BingoGameState): BingoGameState {
  if (state.status !== 'ready') return state;
  return {
    ...state,
    status: 'playing',
    paused: false,
    nextDrawInMs: FIRST_DRAW_DELAY_MS,
    drawIntervalMs: FIRST_DRAW_DELAY_MS,
  };
}

export function pauseGame(state: BingoGameState): BingoGameState {
  if (state.status !== 'playing' || state.paused) return state;
  return { ...state, paused: true };
}

export function resumeGame(state: BingoGameState): BingoGameState {
  if (state.status !== 'playing' || !state.paused) return state;
  const resumed: BingoGameState = { ...state, paused: false };
  if (resumed.autoMark) return applyAutoMarks(resumed);
  return resumed;
}

export function togglePauseGame(state: BingoGameState): BingoGameState {
  return state.paused ? resumeGame(state) : pauseGame(state);
}

export function setSpeed(state: BingoGameState, speed: GameSpeed): BingoGameState {
  if (!isGameSpeed(speed) || state.speed === speed) return state;
  return { ...state, speed };
}

export function cycleSpeed(state: BingoGameState): BingoGameState {
  const index = SPEEDS.indexOf(state.speed);
  const next = SPEEDS[(index + 1) % SPEEDS.length];
  return setSpeed(state, next);
}

/** Marks every called number still unmarked on the player's card; ends the game on goal. */
function applyAutoMarks(state: BingoGameState): BingoGameState {
  if (state.status === 'finished') return state;
  if (state.called.length === 0) return state;
  const calledSet = new Set(state.called);
  const marked = [...state.player.marked];
  let changed = false;
  for (let cell = 0; cell < CELL_COUNT; cell += 1) {
    if (marked[cell]) continue;
    const value = state.player.card.cells[cell];
    if (value !== null && calledSet.has(value)) {
      marked[cell] = true;
      changed = true;
    }
  }
  if (!changed) return state;
  const next: BingoGameState = { ...state, player: { ...state.player, marked } };
  if (next.status === 'playing' && isGoalReached(next.mode, marked)) {
    return finish(next, 'player', next.mode);
  }
  return next;
}

/**
 * Enables/disables auto-mark. Enabling during a game immediately marks every already-called
 * number on the player's card (and can finish the game). While paused the flag is stored but
 * marks are deferred until resume, so pause still freezes all board changes.
 */
export function setAutoMark(state: BingoGameState, enabled: boolean): BingoGameState {
  if (state.autoMark === enabled) return state;
  const next: BingoGameState = { ...state, autoMark: enabled };
  if (!enabled || state.status === 'finished' || state.paused) return next;
  return applyAutoMarks(next);
}

export type MarkOutcome = 'marked' | 'already' | 'not-called' | 'inactive' | 'invalid';

export interface MarkResult {
  readonly state: BingoGameState;
  readonly outcome: MarkOutcome;
}

export function markCell(state: BingoGameState, cellIndex: number): MarkResult {
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= CELL_COUNT) {
    return { state, outcome: 'invalid' };
  }
  if (state.status !== 'playing' || state.paused) {
    return { state, outcome: 'inactive' };
  }
  if (state.player.marked[cellIndex]) {
    return { state, outcome: 'already' };
  }
  const value = state.player.card.cells[cellIndex];
  if (value === null) {
    return { state, outcome: 'already' };
  }
  if (!state.called.includes(value)) {
    return { state, outcome: 'not-called' };
  }
  const marked = [...state.player.marked];
  marked[cellIndex] = true;
  let next: BingoGameState = { ...state, player: { ...state.player, marked } };
  if (isGoalReached(next.mode, marked)) {
    next = finish(next, 'player', next.mode);
  }
  return { state: next, outcome: 'marked' };
}

/* ------------------------------------------------------------------ */
/* Time-driven simulation                                              */
/* ------------------------------------------------------------------ */

const TIME_EPSILON = 1e-6;

function processDueAiMarks(state: BingoGameState, clock: number): BingoGameState {
  let current = state;
  for (let index = 0; index < current.opponents.length; index += 1) {
    const opponent = current.opponents[index];
    if (opponent.pending.length === 0) continue;
    const due = opponent.pending.filter((mark) => mark.dueAt <= clock + TIME_EPSILON);
    if (due.length === 0) continue;

    const marked = [...opponent.marked];
    let changed = false;
    for (const mark of due) {
      if (!marked[mark.cell]) {
        marked[mark.cell] = true;
        changed = true;
      }
    }
    const pending = opponent.pending.filter((mark) => mark.dueAt > clock + TIME_EPSILON);
    const updatedOpponent: OpponentState = {
      ...opponent,
      marked: changed ? marked : opponent.marked,
      pending,
    };
    const opponents = current.opponents.map((item, i) => (i === index ? updatedOpponent : item));
    current = { ...current, opponents };

    if (changed && isGoalReached(current.mode, updatedOpponent.marked)) {
      return finish(current, updatedOpponent.id, current.mode);
    }
  }
  return current;
}

function drawNext(state: BingoGameState, rng: Rng): BingoGameState {
  if (state.pool.length === 0) {
    return finish(state, null, 'exhausted');
  }
  const number = state.pool[0];
  const pool = state.pool.slice(1);
  const called = [...state.called, number];
  const interval = randomInt(rng, DRAW_MIN_MS, DRAW_MAX_MS);

  let next: BingoGameState = {
    ...state,
    pool,
    called,
    lastCalled: number,
    nextDrawInMs: interval,
    drawIntervalMs: interval,
  };

  if (next.opponents.length > 0) {
    const now = next.clockMs;
    const opponents = next.opponents.map((opponent) => {
      const cell = findCellForNumber(opponent.card, number);
      if (cell < 0 || opponent.marked[cell]) return opponent;
      if (opponent.pending.some((mark) => mark.cell === cell)) return opponent;
      const delay = randomInt(rng, AI_MIN_DELAY_MS, AI_MAX_DELAY_MS);
      return {
        ...opponent,
        pending: [...opponent.pending, { cell, number, dueAt: now + delay }],
      };
    });
    next = { ...next, opponents };
  }

  if (next.autoMark) {
    const cell = findCellForNumber(next.player.card, number);
    if (cell >= 0 && !next.player.marked[cell]) {
      const marked = [...next.player.marked];
      marked[cell] = true;
      next = { ...next, player: { ...next.player, marked } };
      if (isGoalReached(next.mode, marked)) {
        next = finish(next, 'player', next.mode);
      }
    }
  }

  return next;
}

/**
 * Advances the simulation by `deltaMs` of real time (scaled by state.speed). Handles draws and
 * AI marks in chronological order even across large deltas. No-op while paused/finished/ready.
 */
export function tick(
  state: BingoGameState,
  deltaMs: number,
  rng: Rng = Math.random,
): BingoGameState {
  if (state.status !== 'playing' || state.paused) return state;
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return state;

  let remaining = deltaMs * state.speed;
  let clock = state.clockMs;
  let nextDrawIn = state.nextDrawInMs;
  let current = state;
  let guard = 0;

  while (remaining > TIME_EPSILON && current.status === 'playing' && guard < 100_000) {
    guard += 1;
    let dueIn = Infinity;
    for (const opponent of current.opponents) {
      for (const mark of opponent.pending) {
        const wait = mark.dueAt - clock;
        if (wait < dueIn) dueIn = wait > 0 ? wait : 0;
      }
    }
    const drawIn = nextDrawIn > 0 ? nextDrawIn : 0;
    const nextEvent = Math.min(drawIn, dueIn);

    if (nextEvent > remaining + TIME_EPSILON) {
      clock += remaining;
      nextDrawIn -= remaining;
      remaining = 0;
      current = { ...current, clockMs: clock, nextDrawInMs: Math.max(0, nextDrawIn) };
      break;
    }

    const step = Math.min(nextEvent, remaining);
    clock += step;
    nextDrawIn -= step;
    remaining -= step;
    current = { ...current, clockMs: clock, nextDrawInMs: Math.max(0, nextDrawIn) };

    current = processDueAiMarks(current, clock);
    if (current.status !== 'playing') break;

    if (current.nextDrawInMs <= TIME_EPSILON) {
      current = drawNext(current, rng);
      nextDrawIn = current.nextDrawInMs;
    }
  }

  return current;
}

/* ------------------------------------------------------------------ */
/* Persistence helpers (pure): settings, per-mode stats, formatting    */
/* ------------------------------------------------------------------ */

export interface BingoSettings {
  readonly mode: BingoMode;
  readonly autoMark: boolean;
  readonly opponents: 1 | 2;
}

export interface ModeStats {
  readonly plays: number;
  readonly wins: number;
  /** Fastest winning game-clock time in ms, or null when there is no win yet. */
  readonly bestTimeMs: number | null;
}

export interface BingoStats {
  readonly modes: Readonly<Record<BingoMode, ModeStats>>;
}

export const DEFAULT_SETTINGS: BingoSettings = {
  mode: 'line',
  autoMark: false,
  opponents: 1,
};

export const MAX_STORED_COUNT = 1_000_000;
/** Upper bound for a stored best time (75 balls × 3.5s ≈ 4.4 minutes; allow generous headroom). */
export const MAX_STORED_TIME_MS = 3_600_000;

const EMPTY_MODE_STATS: ModeStats = { plays: 0, wins: 0, bestTimeMs: null };

export function createEmptyStats(): BingoStats {
  return {
    modes: {
      line: { ...EMPTY_MODE_STATS },
      double: { ...EMPTY_MODE_STATS },
      full: { ...EMPTY_MODE_STATS },
    },
  };
}

function sanitizeCount(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), max);
}

function sanitizeBestTime(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const rounded = Math.floor(value);
  if (rounded <= 0 || rounded > MAX_STORED_TIME_MS) return null;
  return rounded;
}

function sanitizeModeStats(value: unknown): ModeStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...EMPTY_MODE_STATS };
  const record = value as Record<string, unknown>;
  const plays = sanitizeCount(record.plays, MAX_STORED_COUNT);
  const wins = Math.min(sanitizeCount(record.wins, MAX_STORED_COUNT), plays);
  return { plays, wins, bestTimeMs: sanitizeBestTime(record.bestTimeMs) };
}

/** Cleans unknown stored stats; missing or malformed fields fall back to empty records. */
export function sanitizeStats(value: unknown): BingoStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return createEmptyStats();
  const record = value as Record<string, unknown>;
  const modesValue =
    record.modes && typeof record.modes === 'object' && !Array.isArray(record.modes)
      ? (record.modes as Record<string, unknown>)
      : {};
  return {
    modes: {
      line: sanitizeModeStats(modesValue.line),
      double: sanitizeModeStats(modesValue.double),
      full: sanitizeModeStats(modesValue.full),
    },
  };
}

export function sanitizeSettings(value: unknown): BingoSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: isBingoMode(record.mode) ? record.mode : DEFAULT_SETTINGS.mode,
    autoMark: typeof record.autoMark === 'boolean' ? record.autoMark : DEFAULT_SETTINGS.autoMark,
    opponents:
      record.opponents === 1 || record.opponents === 2
        ? record.opponents
        : DEFAULT_SETTINGS.opponents,
  };
}

export interface RoundResult {
  readonly won: boolean;
  readonly timeMs: number;
}

export interface RecordedStats {
  readonly stats: BingoStats;
  readonly newRecord: boolean;
}

/**
 * Records one finished round for a mode without mutating the input.
 * Best time only improves on a faster valid win; plays always increments.
 */
export function recordResult(
  stats: BingoStats,
  mode: BingoMode,
  result: RoundResult,
): RecordedStats {
  const safeMode: BingoMode = isBingoMode(mode) ? mode : 'line';
  const current = sanitizeStats(stats);
  const previous = current.modes[safeMode];
  const plays = Math.min(previous.plays + 1, MAX_STORED_COUNT);
  if (!result.won) {
    return {
      stats: { ...current, modes: { ...current.modes, [safeMode]: { ...previous, plays } } },
      newRecord: false,
    };
  }
  const wins = Math.min(previous.wins + 1, plays);
  const time = sanitizeBestTime(result.timeMs);
  let bestTimeMs = previous.bestTimeMs;
  let newRecord = false;
  if (time !== null && (bestTimeMs === null || time < bestTimeMs)) {
    bestTimeMs = time;
    newRecord = true;
  }
  return {
    stats: {
      ...current,
      modes: { ...current.modes, [safeMode]: { plays, wins, bestTimeMs } },
    },
    newRecord,
  };
}

/** Formats milliseconds as m:ss.d (e.g. 75400 → "1:15.4"). */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}
