/**
 * 迷你填字（mini-crossword）纯规则引擎。
 *
 * 所有函数都是确定性的纯函数：不读取时钟、不访问 DOM / 存储 / 音效，
 * 时间一律由调用方以 `now`（毫秒时间戳）传入。UI 层只负责渲染与把事件转成状态。
 */

export type Direction = 'across' | 'down';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type GameStatus = 'playing' | 'won';
export type CheckScope = 'word' | 'board';

export const DIRECTIONS: readonly Direction[] = ['across', 'down'];
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
export const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  easy: '入门',
  medium: '进阶',
  hard: '挑战',
};
export const DIRECTION_LABELS: Readonly<Record<Direction, string>> = {
  across: '横向',
  down: '纵向',
};
export const MIN_WORD_LENGTH = 3;
export const MAX_GRID_SIZE = 9;
export const PROGRESS_KEY = 'progress';
export const PROGRESS_VERSION = 1;
/** 计时上限（99 小时），用于清洗被篡改的存档。 */
export const MAX_ELAPSED_MS = 99 * 60 * 60 * 1000;
const MAX_COUNTER = 1_000_000;

/* ------------------------------------------------------------------ */
/* 题库结构                                                            */
/* ------------------------------------------------------------------ */

export interface ClueEntry {
  /** 英文答案，大写字母。 */
  answer: string;
  /** 中文释义线索。 */
  clue: string;
}

export interface PuzzleDef {
  id: number;
  title: string;
  difficulty: Difficulty;
  /** 方格边长（行数 = 列数）。 */
  size: number;
  /** 每行一个字符串：`#` 为黑格，`.` 为白格。 */
  grid: readonly string[];
  /** 按编号/行优先顺序排列的横向词条。 */
  across: readonly ClueEntry[];
  /** 按编号/行优先顺序排列的纵向词条。 */
  down: readonly ClueEntry[];
}

export interface CellMeta {
  index: number;
  row: number;
  col: number;
  block: boolean;
  /** 标准填字编号：作为任意单词起点的白格才有编号。 */
  number: number | null;
  acrossSlot: number | null;
  downSlot: number | null;
}

export interface RawSlot {
  number: number;
  direction: Direction;
  row: number;
  col: number;
  length: number;
  cells: readonly number[];
}

export interface SlotInfo extends RawSlot {
  /** 在 CompiledPuzzle.slots 中的下标。 */
  index: number;
  answer: string;
  clue: string;
  /** 例如 `3A` / `5D`。 */
  key: string;
}

export interface CompiledPuzzle {
  def: PuzzleDef;
  size: number;
  cells: readonly CellMeta[];
  slots: readonly SlotInfo[];
  across: readonly SlotInfo[];
  down: readonly SlotInfo[];
  /** 每格答案字母，黑格为空字符串。 */
  solution: readonly string[];
  whiteCells: readonly number[];
}

export interface GridAnalysis {
  size: number;
  cells: readonly CellMeta[];
  slots: readonly RawSlot[];
}

/* ------------------------------------------------------------------ */
/* 网格分析：编号与词条槽位                                            */
/* ------------------------------------------------------------------ */

function isBlockAt(grid: readonly string[], row: number, col: number): boolean {
  if (row < 0 || row >= grid.length) return true;
  const line = grid[row];
  if (line === undefined) return true;
  if (col < 0 || col >= line.length) return true;
  return line[col] === '#';
}

/**
 * 扫描网格，得到每格元信息与原始词条（不含答案）。
 * 编号规则：按行优先扫描，白格若为横向词起点或纵向词起点，则取得下一个编号。
 */
export function analyzeGrid(grid: readonly string[]): GridAnalysis {
  const size = grid.length;
  const slots: RawSlot[] = [];
  const cellMeta: CellMeta[] = [];
  let nextNumber = 0;

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const index = row * size + col;
      const block = isBlockAt(grid, row, col);
      if (block) {
        cellMeta.push({
          index,
          row,
          col,
          block: true,
          number: null,
          acrossSlot: null,
          downSlot: null,
        });
        continue;
      }
      const startsAcross = isBlockAt(grid, row, col - 1) && !isBlockAt(grid, row, col + 1);
      const startsDown = isBlockAt(grid, row - 1, col) && !isBlockAt(grid, row + 1, col);
      let number: number | null = null;
      if (startsAcross || startsDown) {
        nextNumber += 1;
        number = nextNumber;
      }
      cellMeta.push({
        index,
        row,
        col,
        block: false,
        number,
        acrossSlot: null,
        downSlot: null,
      });
      if (startsAcross) {
        const cells: number[] = [];
        for (let c = col; !isBlockAt(grid, row, c); c += 1) cells.push(row * size + c);
        slots.push({
          number: number as number,
          direction: 'across',
          row,
          col,
          length: cells.length,
          cells,
        });
      }
      if (startsDown) {
        const cells: number[] = [];
        for (let r = row; !isBlockAt(grid, r, col); r += 1) cells.push(r * size + col);
        slots.push({
          number: number as number,
          direction: 'down',
          row,
          col,
          length: cells.length,
          cells,
        });
      }
    }
  }

  // 第二遍再回填槽位引用，确保所有格子的元信息都已建立。
  slots.forEach((slot, slotIndex) => {
    for (const cellIndex of slot.cells) {
      const meta = cellMeta[cellIndex];
      if (!meta) continue;
      cellMeta[cellIndex] =
        slot.direction === 'across'
          ? { ...meta, acrossSlot: slotIndex }
          : { ...meta, downSlot: slotIndex };
    }
  });

  return { size, cells: cellMeta, slots };
}

/** 把题面与词条表编译成可玩的谜题；题面不合法时会抛出错误（题库已由校验保证合法）。 */
export function compilePuzzle(def: PuzzleDef): CompiledPuzzle {
  const { size, cells, slots: rawSlots } = analyzeGrid(def.grid);
  const acrossRaw = rawSlots.filter((slot) => slot.direction === 'across');
  const downRaw = rawSlots.filter((slot) => slot.direction === 'down');
  if (def.across.length !== acrossRaw.length) {
    throw new Error(
      `Puzzle #${def.id}: expected ${acrossRaw.length} across entries, got ${def.across.length}`,
    );
  }
  if (def.down.length !== downRaw.length) {
    throw new Error(
      `Puzzle #${def.id}: expected ${downRaw.length} down entries, got ${def.down.length}`,
    );
  }

  const solution: string[] = new Array<string>(size * size).fill('');
  const slots: SlotInfo[] = rawSlots.map((raw) => {
    const entry =
      raw.direction === 'across'
        ? def.across[acrossRaw.indexOf(raw)]
        : def.down[downRaw.indexOf(raw)];
    if (!entry) throw new Error(`Puzzle #${def.id}: missing entry for slot ${raw.number}`);
    const answer = entry.answer.trim().toUpperCase();
    if (answer.length !== raw.length) {
      throw new Error(
        `Puzzle #${def.id}: answer ${answer} length ${answer.length} does not fit slot ${raw.number}${raw.direction === 'across' ? 'A' : 'D'} (${raw.length})`,
      );
    }
    raw.cells.forEach((cellIndex, position) => {
      const letter = answer[position] ?? '';
      const existing = solution[cellIndex];
      if (existing && existing !== letter) {
        throw new Error(
          `Puzzle #${def.id}: crossing mismatch at cell ${cellIndex} (${existing} vs ${letter})`,
        );
      }
      solution[cellIndex] = letter;
    });
    return {
      ...raw,
      index: rawSlots.indexOf(raw),
      answer,
      clue: entry.clue,
      key: `${raw.number}${raw.direction === 'across' ? 'A' : 'D'}`,
    };
  });

  for (const cell of cells) {
    if (cell.block) solution[cell.index] = '';
  }

  return {
    def,
    size,
    cells,
    slots,
    across: slots.filter((slot) => slot.direction === 'across'),
    down: slots.filter((slot) => slot.direction === 'down'),
    solution,
    whiteCells: cells.filter((cell) => !cell.block).map((cell) => cell.index),
  };
}

/* ------------------------------------------------------------------ */
/* 题库校验                                                            */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** 校验单道谜题；返回空数组表示完全合法。 */
export function validatePuzzle(def: PuzzleDef): string[] {
  const errors: string[] = [];
  const label = isPositiveInteger(def.id) ? `#${def.id}` : '#?';
  if (!isPositiveInteger(def.id)) errors.push(`${label}: id 必须是正整数`);
  if (typeof def.title !== 'string' || def.title.trim().length === 0) {
    errors.push(`${label}: title 不能为空`);
  }
  if (!DIFFICULTIES.includes(def.difficulty)) {
    errors.push(`${label}: difficulty 必须是 easy / medium / hard`);
  }
  if (!Number.isInteger(def.size) || def.size < 3 || def.size > MAX_GRID_SIZE) {
    errors.push(`${label}: size 必须在 3–${MAX_GRID_SIZE} 之间`);
    return errors;
  }
  if (!Array.isArray(def.grid) || def.grid.length !== def.size) {
    errors.push(`${label}: grid 必须有 ${def.size} 行`);
    return errors;
  }
  def.grid.forEach((row, index) => {
    if (typeof row !== 'string' || row.length !== def.size) {
      errors.push(`${label}: 第 ${index + 1} 行长度必须为 ${def.size}`);
    } else if (!/^[.#]+$/.test(row)) {
      errors.push(`${label}: 第 ${index + 1} 行只能包含 . 与 #`);
    }
  });
  if (errors.length > 0) return errors;

  const { cells, slots } = analyzeGrid(def.grid);
  const whiteCells = cells.filter((cell) => !cell.block);
  if (whiteCells.length === 0) {
    errors.push(`${label}: 至少需要一个白格`);
    return errors;
  }

  for (const cell of whiteCells) {
    if (cell.acrossSlot === null || cell.downSlot === null) {
      errors.push(
        `${label}: 白格 (${cell.row + 1},${cell.col + 1}) 必须同时属于横向词与纵向词（不允许孤立格或单字母词）`,
      );
    }
  }
  for (const slot of slots) {
    if (slot.length < MIN_WORD_LENGTH) {
      errors.push(
        `${label}: ${slot.number}${slot.direction === 'across' ? 'A' : 'D'} 长度 ${slot.length} 小于 ${MIN_WORD_LENGTH}`,
      );
    }
  }

  const acrossRaw = slots.filter((slot) => slot.direction === 'across');
  const downRaw = slots.filter((slot) => slot.direction === 'down');
  if (def.across.length !== acrossRaw.length) {
    errors.push(`${label}: 横向词条数量应为 ${acrossRaw.length}，实际 ${def.across.length}`);
  }
  if (def.down.length !== downRaw.length) {
    errors.push(`${label}: 纵向词条数量应为 ${downRaw.length}，实际 ${def.down.length}`);
  }

  const answers = new Set<string>();
  const clues = new Set<string>();
  const letterGrid: Array<string | null> = new Array<string | null>(def.size * def.size).fill(null);

  const checkEntries = (
    entries: readonly ClueEntry[],
    rawSlots: readonly RawSlot[],
    dir: Direction,
  ) => {
    entries.forEach((entry, position) => {
      const slot = rawSlots[position];
      const tag = slot ? `${slot.number}${dir === 'across' ? 'A' : 'D'}` : `${dir}#${position + 1}`;
      if (!entry || typeof entry.answer !== 'string' || typeof entry.clue !== 'string') {
        errors.push(`${label}: ${tag} 词条格式无效`);
        return;
      }
      const answer = entry.answer;
      if (!/^[A-Z]+$/.test(answer)) {
        errors.push(`${label}: ${tag} 答案 "${answer}" 必须是大写英文字母`);
      }
      if (entry.clue.trim().length === 0) {
        errors.push(`${label}: ${tag} 缺少中文线索`);
      }
      if (answers.has(answer)) {
        errors.push(`${label}: 答案 ${answer} 重复`);
      } else if (answer.length > 0) {
        answers.add(answer);
      }
      const clueKey = entry.clue.trim();
      if (clueKey.length > 0) {
        if (clues.has(clueKey)) errors.push(`${label}: 线索 "${clueKey}" 重复`);
        else clues.add(clueKey);
      }
      if (!slot) return;
      if (answer.length !== slot.length) {
        errors.push(`${label}: ${tag} 答案 ${answer} 长度为 ${answer.length}，应为 ${slot.length}`);
        return;
      }
      slot.cells.forEach((cellIndex, index) => {
        const letter = answer[index] ?? '';
        const existing = letterGrid[cellIndex];
        if (existing !== null && existing !== letter) {
          errors.push(
            `${label}: ${tag} 在格 (${Math.floor(cellIndex / def.size) + 1},${(cellIndex % def.size) + 1}) 与交叉词不一致`,
          );
        } else {
          letterGrid[cellIndex] = letter;
        }
      });
    });
  };

  checkEntries(def.across, acrossRaw, 'across');
  checkEntries(def.down, downRaw, 'down');

  for (const cell of whiteCells) {
    if (letterGrid[cell.index] === null) {
      errors.push(`${label}: 白格 (${cell.row + 1},${cell.col + 1}) 没有被任何词条覆盖`);
    }
  }
  return errors;
}

/** 校验整个题库：单题合法、编号不重复、答案与线索全局唯一。 */
export function validatePuzzleBank(puzzles: readonly PuzzleDef[]): string[] {
  const errors: string[] = [];
  if (!Array.isArray(puzzles) || puzzles.length === 0) return ['题库为空'];
  const ids = new Set<number>();
  const answers = new Map<string, number>();
  const clues = new Map<string, number>();
  for (const puzzle of puzzles) {
    const single = validatePuzzle(puzzle);
    errors.push(...single);
    if (single.length > 0) continue;
    if (ids.has(puzzle.id)) {
      errors.push(`#${puzzle.id}: 题目编号重复`);
    } else {
      ids.add(puzzle.id);
    }
    for (const entry of [...puzzle.across, ...puzzle.down]) {
      const answer = entry.answer;
      const clue = entry.clue.trim();
      const answerOwner = answers.get(answer);
      if (answerOwner !== undefined) {
        errors.push(`#${puzzle.id}: 答案 ${answer} 与 #${answerOwner} 重复`);
      } else {
        answers.set(answer, puzzle.id);
      }
      const clueOwner = clues.get(clue);
      if (clueOwner !== undefined) {
        errors.push(`#${puzzle.id}: 线索 "${clue}" 与 #${clueOwner} 重复`);
      } else {
        clues.set(clue, puzzle.id);
      }
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* 对局状态                                                            */
/* ------------------------------------------------------------------ */

export interface CheckResult {
  scope: CheckScope;
  /** 本次检查过的已填格。 */
  checked: readonly number[];
  /** 其中填错的格。 */
  wrong: readonly number[];
  /** 检查范围内是否所有格都已填写。 */
  complete: boolean;
  /** 检查范围内已填字母是否全部正确。 */
  allCorrect: boolean;
}

export interface GameState {
  puzzleId: number;
  /** 每格内容：`''` 或大写字母；黑格恒为 `''`。 */
  entries: readonly string[];
  /** 由提示揭示并锁定的格（不可修改/擦除/清空）。 */
  revealed: readonly number[];
  cursor: number;
  direction: Direction;
  status: GameStatus;
  hintsUsed: number;
  checksUsed: number;
  lastCheck: CheckResult | null;
  /** 已累计的运行时间（不含正在进行的这一段）。 */
  elapsedMs: number;
  /** 计时开始时间戳；暂停或已过关时为 null。 */
  runningSince: number | null;
  paused: boolean;
}

export interface CreateGameOptions {
  now?: number;
  paused?: boolean;
}

function firstDirectionAt(compiled: CompiledPuzzle, cellIndex: number): Direction {
  const cell = compiled.cells[cellIndex];
  if (cell && cell.acrossSlot !== null) return 'across';
  if (cell && cell.downSlot !== null) return 'down';
  return 'across';
}

/** 新建一局空白对局。 */
export function createGameState(
  compiled: CompiledPuzzle,
  options: CreateGameOptions = {},
): GameState {
  const now = options.now ?? 0;
  const paused = options.paused === true;
  const cursor = compiled.whiteCells[0] ?? 0;
  return {
    puzzleId: compiled.def.id,
    entries: new Array<string>(compiled.size * compiled.size).fill(''),
    revealed: [],
    cursor,
    direction: firstDirectionAt(compiled, cursor),
    status: 'playing',
    hintsUsed: 0,
    checksUsed: 0,
    lastCheck: null,
    elapsedMs: 0,
    runningSince: paused ? null : now,
    paused,
  };
}

/* ------------------------------------------------------------------ */
/* 计时                                                                */
/* ------------------------------------------------------------------ */

/** 当前累计用时（毫秒）。 */
export function elapsedMs(state: GameState, now: number): number {
  const extra = state.runningSince === null ? 0 : Math.max(0, Math.floor(now - state.runningSince));
  return Math.max(0, Math.floor(state.elapsedMs) + extra);
}

/** 冻结计时（平台暂停、打开选关或确认弹窗时调用）。可重复调用。 */
export function pauseClock(state: GameState, now: number): GameState {
  if (state.status !== 'playing') return state;
  const elapsed = elapsedMs(state, now);
  if (state.paused && state.runningSince === null) return state;
  return { ...state, elapsedMs: elapsed, runningSince: null, paused: true };
}

/** 恢复计时。仅在暂停状态下生效。 */
export function resumeClock(state: GameState, now: number): GameState {
  if (state.status !== 'playing' || !state.paused) return state;
  return { ...state, runningSince: now, paused: false };
}

function finishClock(state: GameState, now: number): GameState {
  return {
    ...state,
    elapsedMs: elapsedMs(state, now),
    runningSince: null,
    paused: false,
    status: 'won',
  };
}

/** 把毫秒格式化为 `M:SS`（超过一小时继续累加分钟）。 */
export function formatTime(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatBestTime(ms: number | null): string {
  return ms === null ? '--:--' : formatTime(ms);
}

/* ------------------------------------------------------------------ */
/* 查询辅助                                                            */
/* ------------------------------------------------------------------ */

export function slotAtCell(
  compiled: CompiledPuzzle,
  cellIndex: number,
  direction: Direction,
): SlotInfo | null {
  const cell = compiled.cells[cellIndex];
  if (!cell || cell.block) return null;
  const slotIndex = direction === 'across' ? cell.acrossSlot : cell.downSlot;
  if (slotIndex === null) return null;
  return compiled.slots[slotIndex] ?? null;
}

/** 当前光标所在的词（优先当前方向，否则回退到另一方向）。 */
export function activeSlot(state: GameState, compiled: CompiledPuzzle): SlotInfo | null {
  const primary = slotAtCell(compiled, state.cursor, state.direction);
  if (primary) return primary;
  const fallback: Direction = state.direction === 'across' ? 'down' : 'across';
  return slotAtCell(compiled, state.cursor, fallback);
}

export function activeWordCells(state: GameState, compiled: CompiledPuzzle): readonly number[] {
  return activeSlot(state, compiled)?.cells ?? [];
}

/** 全盘是否已经全部填对。 */
export function isSolved(compiled: CompiledPuzzle, entries: readonly string[]): boolean {
  for (const cellIndex of compiled.whiteCells) {
    if ((entries[cellIndex] ?? '') !== compiled.solution[cellIndex]) return false;
  }
  return true;
}

/** 与当前格字母相同的其它格（用于同字母高亮）。 */
export function matchingLetterCells(state: GameState, compiled: CompiledPuzzle): number[] {
  const letter = state.entries[state.cursor] ?? '';
  if (!letter) return [];
  return compiled.whiteCells.filter(
    (cellIndex) => cellIndex !== state.cursor && state.entries[cellIndex] === letter,
  );
}

export function filledWhiteCount(state: GameState, compiled: CompiledPuzzle): number {
  return compiled.whiteCells.filter((cellIndex) => (state.entries[cellIndex] ?? '') !== '').length;
}

export function isSlotFilled(state: GameState, slot: SlotInfo): boolean {
  return slot.cells.every((cellIndex) => (state.entries[cellIndex] ?? '') !== '');
}

/** 该词是否在最近一次检查中被确认全部正确。 */
export function isSlotVerified(state: GameState, slot: SlotInfo): boolean {
  const check = state.lastCheck;
  if (!check || !check.allCorrect) return false;
  return slot.cells.every(
    (cellIndex) =>
      (state.entries[cellIndex] ?? '') !== '' &&
      check.checked.includes(cellIndex) &&
      !check.wrong.includes(cellIndex),
  );
}

export function isCellRevealed(state: GameState, cellIndex: number): boolean {
  return state.revealed.includes(cellIndex);
}

export function hasEditableProgress(state: GameState, compiled: CompiledPuzzle): boolean {
  return compiled.whiteCells.some(
    (cellIndex) => !state.revealed.includes(cellIndex) && (state.entries[cellIndex] ?? '') !== '',
  );
}

/** 把输入规范化为单个大写字母；不是 A–Z 时返回 null。 */
export function normalizeLetter(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length !== 1) return null;
  const upper = trimmed.toUpperCase();
  return /^[A-Z]$/.test(upper) ? upper : null;
}

/* ------------------------------------------------------------------ */
/* 光标与选词                                                          */
/* ------------------------------------------------------------------ */

export function setDirection(
  state: GameState,
  compiled: CompiledPuzzle,
  direction: Direction,
): GameState {
  if (state.direction === direction) return state;
  if (!slotAtCell(compiled, state.cursor, direction)) return state;
  return { ...state, direction };
}

export function toggleDirection(state: GameState, compiled: CompiledPuzzle): GameState {
  const other: Direction = state.direction === 'across' ? 'down' : 'across';
  return setDirection(state, compiled, other);
}

/**
 * 点击/触摸选格：点新格时尽量保持当前方向（该格没有当前方向的词则换向）；
 * 点当前格时切换横/纵方向。
 */
export function selectCell(
  state: GameState,
  compiled: CompiledPuzzle,
  cellIndex: number,
  toggleSame = true,
): GameState {
  const cell = compiled.cells[cellIndex];
  if (!cell || cell.block) return state;
  if (cellIndex === state.cursor && toggleSame) return toggleDirection(state, compiled);
  let direction = state.direction;
  if (!slotAtCell(compiled, cellIndex, direction)) {
    const other: Direction = direction === 'across' ? 'down' : 'across';
    if (slotAtCell(compiled, cellIndex, other)) direction = other;
  }
  if (cellIndex === state.cursor && direction === state.direction) return state;
  return { ...state, cursor: cellIndex, direction };
}

/** 点击线索：选中该词并把光标移到词首。 */
export function focusSlot(
  state: GameState,
  compiled: CompiledPuzzle,
  slotIndex: number,
): GameState {
  const slot = compiled.slots[slotIndex];
  if (!slot) return state;
  const firstCell = slot.cells[0];
  if (firstCell === undefined) return state;
  if (
    state.cursor === firstCell &&
    state.direction === slot.direction &&
    activeSlot(state, compiled)?.index === slot.index
  ) {
    return state;
  }
  return { ...state, cursor: firstCell, direction: slot.direction };
}

/** 按线索顺序切换到下一个 / 上一个词，并把光标移到词首。 */
export function cycleSlot(state: GameState, compiled: CompiledPuzzle, step = 1): GameState {
  const count = compiled.slots.length;
  if (count === 0) return state;
  const current = activeSlot(state, compiled);
  const base = current ? current.index : step > 0 ? -1 : 0;
  const nextIndex = (((base + step) % count) + count) % count;
  return focusSlot(state, compiled, nextIndex);
}

/** 方向键移动：沿方向跳过黑格找到下一个白格，并把作答方向切到移动轴。 */
export function moveCursor(
  state: GameState,
  compiled: CompiledPuzzle,
  dr: number,
  dc: number,
): GameState {
  if ((dr === 0 && dc === 0) || (dr !== 0 && dc !== 0)) return state;
  const axis: Direction = dr !== 0 ? 'down' : 'across';
  const size = compiled.size;
  let row = Math.floor(state.cursor / size) + Math.sign(dr);
  let col = (state.cursor % size) + Math.sign(dc);
  while (row >= 0 && row < size && col >= 0 && col < size) {
    const index = row * size + col;
    const cell = compiled.cells[index];
    if (cell && !cell.block) {
      let direction = state.direction;
      if (slotAtCell(compiled, index, axis)) direction = axis;
      else if (!slotAtCell(compiled, index, direction)) {
        direction = axis === 'across' ? 'down' : 'across';
      }
      return { ...state, cursor: index, direction };
    }
    row += Math.sign(dr);
    col += Math.sign(dc);
  }
  return state;
}

/* ------------------------------------------------------------------ */
/* 填格、擦除、清空                                                    */
/* ------------------------------------------------------------------ */

function nextCellInSlot(slot: SlotInfo, fromIndex: number): number | null {
  const position = slot.cells.indexOf(fromIndex);
  if (position < 0) return null;
  for (let i = position + 1; i < slot.cells.length; i += 1) {
    const cellIndex = slot.cells[i];
    if (cellIndex !== undefined) return cellIndex;
  }
  return null;
}

function nextEditableCell(state: GameState, slot: SlotInfo, fromIndex: number): number | null {
  const position = slot.cells.indexOf(fromIndex);
  if (position < 0) return null;
  for (let i = position + 1; i < slot.cells.length; i += 1) {
    const cellIndex = slot.cells[i];
    if (cellIndex !== undefined && !state.revealed.includes(cellIndex)) return cellIndex;
  }
  return null;
}

/** 光标移动到当前词内下一个可编辑格（跳过提示锁定的格）；没有则原地不动。 */
export function advanceCursor(state: GameState, compiled: CompiledPuzzle): GameState {
  if (state.status !== 'playing') return state;
  const slot = activeSlot(state, compiled);
  if (!slot) return state;
  const target = nextEditableCell(state, slot, state.cursor);
  if (target === null) return state;
  return { ...state, cursor: target };
}

/** 输入一个字母：写入当前格，自动前进到本词下一个可编辑格；填满即过关并冻结计时。 */
export function typeLetter(
  state: GameState,
  compiled: CompiledPuzzle,
  raw: string,
  now: number,
): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const letter = normalizeLetter(raw);
  if (!letter) return state;
  const index = state.cursor;
  const cell = compiled.cells[index];
  if (!cell || cell.block) return state;
  if (state.revealed.includes(index)) return state;
  const entries = state.entries.slice();
  entries[index] = letter;
  let next: GameState = { ...state, entries, lastCheck: null };
  if (isSolved(compiled, entries)) return finishClock(next, now);
  const slot = activeSlot(next, compiled);
  if (slot) {
    // 逐格前进（包含提示锁定的格）：用户继续敲该格字母时会自动跳过，不会覆盖前一格。
    const target = nextCellInSlot(slot, index);
    if (target !== null) next = { ...next, cursor: target };
  }
  return next;
}

/**
 * 退格：当前格有可擦除字母时清空当前格并留在原地；
 * 否则光标退回本词上一格，若上一格可编辑则同时擦除。
 */
export function backspace(state: GameState, compiled: CompiledPuzzle): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const cursor = state.cursor;
  const entries = state.entries.slice();
  if (!state.revealed.includes(cursor) && (entries[cursor] ?? '') !== '') {
    entries[cursor] = '';
    return { ...state, entries, lastCheck: null };
  }
  const slot = activeSlot(state, compiled);
  if (!slot) return state;
  const position = slot.cells.indexOf(cursor);
  if (position <= 0) return state;
  const previous = slot.cells[position - 1];
  if (previous === undefined) return state;
  if (!state.revealed.includes(previous) && (entries[previous] ?? '') !== '') {
    entries[previous] = '';
    return { ...state, entries, cursor: previous, lastCheck: null };
  }
  return { ...state, cursor: previous };
}

/** 清空当前词内所有可编辑格（提示揭示的格保留）。 */
export function clearWord(state: GameState, compiled: CompiledPuzzle): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const slot = activeSlot(state, compiled);
  if (!slot) return state;
  const entries = state.entries.slice();
  let changed = false;
  for (const cellIndex of slot.cells) {
    if (!state.revealed.includes(cellIndex) && (entries[cellIndex] ?? '') !== '') {
      entries[cellIndex] = '';
      changed = true;
    }
  }
  if (!changed) return state;
  return { ...state, entries, lastCheck: null };
}

/** 清空全盘所有可编辑格（提示揭示的格保留）。 */
export function clearBoard(state: GameState, compiled: CompiledPuzzle): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const entries = state.entries.slice();
  let changed = false;
  for (const cellIndex of compiled.whiteCells) {
    if (!state.revealed.includes(cellIndex) && (entries[cellIndex] ?? '') !== '') {
      entries[cellIndex] = '';
      changed = true;
    }
  }
  if (!changed) return state;
  return { ...state, entries, lastCheck: null };
}

/* ------------------------------------------------------------------ */
/* 提示与检查                                                          */
/* ------------------------------------------------------------------ */

/**
 * 选出本次提示要揭示的格：优先当前格（未填对且未揭示），
 * 其次当前词内第一个未填对的格，最后全盘第一个未填对的格。
 */
export function pickHintCell(state: GameState, compiled: CompiledPuzzle): number | null {
  if (state.status !== 'playing') return null;
  const needsHint = (cellIndex: number): boolean =>
    !state.revealed.includes(cellIndex) &&
    (state.entries[cellIndex] ?? '') !== compiled.solution[cellIndex];
  if (needsHint(state.cursor)) return state.cursor;
  const slot = activeSlot(state, compiled);
  if (slot) {
    for (const cellIndex of slot.cells) {
      if (needsHint(cellIndex)) return cellIndex;
    }
  }
  for (const cellIndex of compiled.whiteCells) {
    if (needsHint(cellIndex)) return cellIndex;
  }
  return null;
}

/** 揭示一格答案字母并锁定该格；若因此全部填对则过关并冻结计时。 */
export function revealHint(state: GameState, compiled: CompiledPuzzle, now: number): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const target = pickHintCell(state, compiled);
  if (target === null) return state;
  const entries = state.entries.slice();
  entries[target] = compiled.solution[target] ?? '';
  const revealed = state.revealed.includes(target)
    ? state.revealed
    : [...state.revealed, target].sort((a, b) => a - b);
  let next: GameState = {
    ...state,
    entries,
    revealed,
    hintsUsed: state.hintsUsed + 1,
    cursor: target,
    lastCheck: null,
  };
  if (isSolved(compiled, entries)) next = finishClock(next, now);
  return next;
}

/** 检查当前词或全盘：标记已填格中的错误，并累计检查次数。没有可检查的字母时不计数。 */
export function checkCells(
  state: GameState,
  compiled: CompiledPuzzle,
  scope: CheckScope,
): GameState {
  if (state.status !== 'playing' || state.paused) return state;
  const slot = scope === 'word' ? activeSlot(state, compiled) : null;
  const targets = scope === 'word' ? (slot?.cells ?? []) : compiled.whiteCells;
  if (targets.length === 0) return state;
  const checked = targets.filter((cellIndex) => (state.entries[cellIndex] ?? '') !== '');
  if (checked.length === 0) return state;
  const wrong = checked.filter(
    (cellIndex) => state.entries[cellIndex] !== compiled.solution[cellIndex],
  );
  const complete = targets.every((cellIndex) => (state.entries[cellIndex] ?? '') !== '');
  const lastCheck: CheckResult = {
    scope,
    checked,
    wrong,
    complete,
    allCorrect: wrong.length === 0,
  };
  return { ...state, checksUsed: state.checksUsed + 1, lastCheck };
}

export function checkWord(state: GameState, compiled: CompiledPuzzle): GameState {
  return checkCells(state, compiled, 'word');
}

export function checkBoard(state: GameState, compiled: CompiledPuzzle): GameState {
  return checkCells(state, compiled, 'board');
}

/* ------------------------------------------------------------------ */
/* 持久化                                                              */
/* ------------------------------------------------------------------ */

export interface LevelRecord {
  bestTimeMs: number | null;
  fewestHints: number | null;
  solvedCount: number;
}

export interface RunSnapshot {
  puzzleId: number;
  /** 行优先的方格字符串：`.` 表示空格或黑格，大写字母表示已填。 */
  entries: string;
  revealed: number[];
  hintsUsed: number;
  checksUsed: number;
  elapsedMs: number;
  cursor: number;
  direction: Direction;
}

export interface CrosswordProgress {
  version: 1;
  lastPuzzleId: number;
  records: Record<string, LevelRecord>;
  currentRun: RunSnapshot | null;
  /** 累计使用提示次数（含未完成的尝试）。 */
  totalHints: number;
}

export function emptyLevelRecord(): LevelRecord {
  return { bestTimeMs: null, fewestHints: null, solvedCount: 0 };
}

export function createEmptyProgress(puzzles: readonly PuzzleDef[]): CrosswordProgress {
  return {
    version: PROGRESS_VERSION,
    lastPuzzleId: puzzles[0]?.id ?? 1,
    records: {},
    currentRun: null,
    totalHints: 0,
  };
}

export function getLevelRecord(progress: CrosswordProgress, puzzleId: number): LevelRecord {
  return progress.records[String(puzzleId)] ?? emptyLevelRecord();
}

export function isPuzzleSolved(progress: CrosswordProgress, puzzleId: number): boolean {
  return getLevelRecord(progress, puzzleId).solvedCount > 0;
}

export function totalSolvedCount(progress: CrosswordProgress): number {
  return Object.values(progress.records).filter((record) => record.solvedCount > 0).length;
}

export function nextPuzzleId(puzzles: readonly PuzzleDef[], currentId: number): number | null {
  const index = puzzles.findIndex((puzzle) => puzzle.id === currentId);
  if (index < 0 || index + 1 >= puzzles.length) return null;
  return puzzles[index + 1]?.id ?? null;
}

/** 把当前对局整理成可写入存储的快照。 */
export function snapshotRun(state: GameState, compiled: CompiledPuzzle, now: number): RunSnapshot {
  let entries = '';
  for (let index = 0; index < compiled.size * compiled.size; index += 1) {
    const cell = compiled.cells[index];
    if (!cell || cell.block) {
      entries += '.';
      continue;
    }
    const letter = state.entries[index] ?? '';
    entries += /^[A-Z]$/.test(letter) ? letter : '.';
  }
  return {
    puzzleId: state.puzzleId,
    entries,
    revealed: [...state.revealed].sort((a, b) => a - b),
    hintsUsed: state.hintsUsed,
    checksUsed: state.checksUsed,
    elapsedMs: Math.min(MAX_ELAPSED_MS, elapsedMs(state, now)),
    cursor: state.cursor,
    direction: state.direction,
  };
}

function sanitizeCounter(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(MAX_COUNTER, Math.floor(value));
}

function sanitizeElapsed(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(MAX_ELAPSED_MS, Math.floor(value));
}

function sanitizeDirection(value: unknown): Direction | null {
  return value === 'across' || value === 'down' ? value : null;
}

/** 清洗单条对局快照；结构损坏或已填满正确（过期）时返回 null。 */
export function sanitizeRun(raw: unknown, compiled: CompiledPuzzle): RunSnapshot | null {
  if (!isRecord(raw)) return null;
  if (raw.puzzleId !== compiled.def.id) return null;
  if (typeof raw.entries !== 'string') return null;
  const size = compiled.size;
  if (raw.entries.length !== size * size) return null;

  const letters: string[] = new Array<string>(size * size).fill('.');
  for (let index = 0; index < size * size; index += 1) {
    const cell = compiled.cells[index];
    if (!cell || cell.block) {
      letters[index] = '.';
      continue;
    }
    const char = raw.entries[index] ?? '.';
    if (/^[A-Z]$/.test(char)) letters[index] = char;
    else if (/^[a-z]$/.test(char)) letters[index] = char.toUpperCase();
    else letters[index] = '.';
  }

  const revealed: number[] = [];
  if (Array.isArray(raw.revealed)) {
    const seen = new Set<number>();
    for (const item of raw.revealed) {
      if (typeof item !== 'number' || !Number.isInteger(item)) continue;
      const cell = compiled.cells[item];
      if (!cell || cell.block || seen.has(item)) continue;
      seen.add(item);
      revealed.push(item);
      letters[item] = compiled.solution[item] ?? '.';
    }
  }
  revealed.sort((a, b) => a - b);

  const cursorRaw = raw.cursor;
  const cursor =
    typeof cursorRaw === 'number' &&
    Number.isInteger(cursorRaw) &&
    compiled.cells[cursorRaw] &&
    !compiled.cells[cursorRaw]?.block
      ? cursorRaw
      : (compiled.whiteCells[0] ?? 0);

  let direction = sanitizeDirection(raw.direction) ?? 'across';
  if (!slotAtCell(compiled, cursor, direction)) {
    const other: Direction = direction === 'across' ? 'down' : 'across';
    if (slotAtCell(compiled, cursor, other)) direction = other;
    else direction = firstDirectionAt(compiled, cursor);
  }

  const entries = letters.join('');
  if (isSolved(compiled, letters)) return null;

  return {
    puzzleId: compiled.def.id,
    entries,
    revealed,
    hintsUsed: sanitizeCounter(raw.hintsUsed),
    checksUsed: sanitizeCounter(raw.checksUsed),
    elapsedMs: sanitizeElapsed(raw.elapsedMs),
    cursor,
    direction,
  };
}

function sanitizeRecord(raw: unknown): LevelRecord | null {
  if (!isRecord(raw)) return null;
  const bestTimeMs =
    typeof raw.bestTimeMs === 'number' && Number.isFinite(raw.bestTimeMs) && raw.bestTimeMs >= 0
      ? Math.min(MAX_ELAPSED_MS, Math.floor(raw.bestTimeMs))
      : null;
  const fewestHints =
    typeof raw.fewestHints === 'number' && Number.isFinite(raw.fewestHints) && raw.fewestHints >= 0
      ? Math.min(MAX_COUNTER, Math.floor(raw.fewestHints))
      : null;
  let solvedCount = sanitizeCounter(raw.solvedCount);
  if ((bestTimeMs !== null || fewestHints !== null) && solvedCount === 0) solvedCount = 1;
  if (solvedCount === 0 && bestTimeMs === null && fewestHints === null) return null;
  return { bestTimeMs, fewestHints, solvedCount };
}

/** 清洗存档：未知题目、非法字段、损坏的对局都会被丢弃或修复。 */
export function sanitizeProgress(raw: unknown, puzzles: readonly PuzzleDef[]): CrosswordProgress {
  const base = createEmptyProgress(puzzles);
  if (!isRecord(raw) || puzzles.length === 0) return base;
  const byId = new Map<number, PuzzleDef>();
  for (const puzzle of puzzles) byId.set(puzzle.id, puzzle);

  let lastPuzzleId =
    typeof raw.lastPuzzleId === 'number' && byId.has(raw.lastPuzzleId)
      ? raw.lastPuzzleId
      : base.lastPuzzleId;

  const records: Record<string, LevelRecord> = {};
  if (isRecord(raw.records)) {
    for (const [key, value] of Object.entries(raw.records)) {
      const id = Number(key);
      if (!Number.isInteger(id) || !byId.has(id)) continue;
      const record = sanitizeRecord(value);
      if (record) records[String(id)] = record;
    }
  }

  let currentRun: RunSnapshot | null = null;
  if (isRecord(raw.currentRun)) {
    const runId = raw.currentRun.puzzleId;
    if (typeof runId === 'number' && Number.isInteger(runId)) {
      const puzzle = byId.get(runId);
      if (puzzle) {
        try {
          currentRun = sanitizeRun(raw.currentRun, compilePuzzle(puzzle));
        } catch {
          currentRun = null;
        }
        if (currentRun) lastPuzzleId = currentRun.puzzleId;
      }
    }
  }

  return {
    version: PROGRESS_VERSION,
    lastPuzzleId,
    records,
    currentRun,
    totalHints: sanitizeCounter(raw.totalHints),
  };
}

/** 用对局快照还原引擎状态；计时按传入的 `now` / `paused` 重新开始或冻结。 */
export function restoreGameState(
  compiled: CompiledPuzzle,
  run: RunSnapshot,
  now: number,
  paused = false,
): GameState {
  const entries: string[] = new Array<string>(compiled.size * compiled.size).fill('');
  for (const cell of compiled.cells) {
    if (cell.block) continue;
    const char = run.entries[cell.index] ?? '.';
    entries[cell.index] = char === '.' ? '' : char;
  }
  const solved = isSolved(compiled, entries);
  return {
    puzzleId: compiled.def.id,
    entries,
    revealed: [...run.revealed],
    cursor: run.cursor,
    direction: run.direction,
    status: solved ? 'won' : 'playing',
    hintsUsed: run.hintsUsed,
    checksUsed: run.checksUsed,
    lastCheck: null,
    elapsedMs: run.elapsedMs,
    runningSince: solved || paused ? null : now,
    paused: paused && !solved,
  };
}

export function startPuzzleProgress(
  progress: CrosswordProgress,
  puzzleId: number,
): CrosswordProgress {
  return { ...progress, lastPuzzleId: puzzleId, currentRun: null };
}

export function saveRunProgress(progress: CrosswordProgress, run: RunSnapshot): CrosswordProgress {
  return { ...progress, lastPuzzleId: run.puzzleId, currentRun: run };
}

export function clearRunProgress(progress: CrosswordProgress): CrosswordProgress {
  return progress.currentRun === null ? progress : { ...progress, currentRun: null };
}

export function withHintUsed(progress: CrosswordProgress): CrosswordProgress {
  return { ...progress, totalHints: progress.totalHints + 1 };
}

export interface SettleResult {
  progress: CrosswordProgress;
  timeMs: number;
  hintsUsed: number;
  checksUsed: number;
  newBestTime: boolean;
  newFewestHints: boolean;
  record: LevelRecord;
}

/** 过关结算：更新最佳用时 / 最少提示 / 通关次数，并清除当前对局快照。 */
export function settleSolved(
  progress: CrosswordProgress,
  compiled: CompiledPuzzle,
  state: GameState,
  now: number,
): SettleResult {
  const puzzleId = compiled.def.id;
  const timeMs = Math.min(MAX_ELAPSED_MS, elapsedMs(state, now));
  const hintsUsed = state.hintsUsed;
  const previous = getLevelRecord(progress, puzzleId);
  const newBestTime = previous.bestTimeMs === null || timeMs < previous.bestTimeMs;
  const newFewestHints = previous.fewestHints === null || hintsUsed < previous.fewestHints;
  const record: LevelRecord = {
    bestTimeMs: newBestTime ? timeMs : previous.bestTimeMs,
    fewestHints: newFewestHints ? hintsUsed : previous.fewestHints,
    solvedCount: previous.solvedCount + 1,
  };
  return {
    progress: {
      ...progress,
      version: PROGRESS_VERSION,
      lastPuzzleId: puzzleId,
      records: { ...progress.records, [String(puzzleId)]: record },
      currentRun: null,
    },
    timeMs,
    hintsUsed,
    checksUsed: state.checksUsed,
    newBestTime,
    newFewestHints,
    record,
  };
}
