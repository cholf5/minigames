import { describe, expect, it } from 'vitest';
import {
  DIFFICULTY_LABELS,
  MAX_ELAPSED_MS,
  PROGRESS_VERSION,
  activeSlot,
  activeWordCells,
  advanceCursor,
  analyzeGrid,
  backspace,
  checkBoard,
  checkWord,
  clearBoard,
  clearRunProgress,
  clearWord,
  compilePuzzle,
  createEmptyProgress,
  createGameState,
  cycleSlot,
  elapsedMs,
  emptyLevelRecord,
  filledWhiteCount,
  focusSlot,
  formatBestTime,
  formatTime,
  getLevelRecord,
  hasEditableProgress,
  isCellRevealed,
  isPuzzleSolved,
  isSlotFilled,
  isSlotVerified,
  isSolved,
  matchingLetterCells,
  moveCursor,
  nextPuzzleId,
  normalizeLetter,
  pauseClock,
  pickHintCell,
  restoreGameState,
  resumeClock,
  revealHint,
  sanitizeProgress,
  sanitizeRun,
  saveRunProgress,
  selectCell,
  setDirection,
  settleSolved,
  snapshotRun,
  startPuzzleProgress,
  toggleDirection,
  totalSolvedCount,
  typeLetter,
  validatePuzzle,
  validatePuzzleBank,
  withHintUsed,
  type CompiledPuzzle,
  type GameState,
  type PuzzleDef,
} from './engine';
import { PUZZLES, findPuzzle } from './puzzles';

const P1 = compilePuzzle(PUZZLES[0]!);
const P2 = compilePuzzle(PUZZLES[1]!);
const P12 = compilePuzzle(PUZZLES[11]!);

/** 合法的 3×3 小谜题：横向 CAT / ORE / DEN，纵向 COD / ARE / TEN。 */
const MINI_PUZZLE: PuzzleDef = {
  id: 98,
  title: '迷你测试',
  difficulty: 'easy',
  size: 3,
  grid: ['...', '...', '...'],
  across: [
    { answer: 'CAT', clue: '猫' },
    { answer: 'ORE', clue: '矿石' },
    { answer: 'DEN', clue: '兽穴' },
  ],
  down: [
    { answer: 'COD', clue: '鳕鱼' },
    { answer: 'ARE', clue: '是（复数）' },
    { answer: 'TEN', clue: '十' },
  ],
};

function clonePuzzle(overrides: Partial<PuzzleDef> = {}): PuzzleDef {
  const base = PUZZLES[0]!;
  return {
    ...base,
    across: base.across.map((entry) => ({ ...entry })),
    down: base.down.map((entry) => ({ ...entry })),
    ...overrides,
  };
}

/** 依次点选并输入每个横向词，用于整题通关测试。 */
function solveByAcross(compiled: CompiledPuzzle, state: GameState, now: number): GameState {
  let next = state;
  for (const slot of compiled.across) {
    next = focusSlot(next, compiled, slot.index);
    for (const letter of slot.answer) {
      next = typeLetter(next, compiled, letter, now);
    }
  }
  return next;
}

describe('题库校验', () => {
  it('内置题库完全合法且数量充足', () => {
    expect(PUZZLES.length).toBeGreaterThanOrEqual(12);
    expect(validatePuzzleBank(PUZZLES)).toEqual([]);
    expect(PUZZLES.map((puzzle) => puzzle.id)).toEqual(
      Array.from({ length: PUZZLES.length }, (_, index) => index + 1),
    );
  });

  it('每题都是 5×5，含至少 8 个词条，难度按易到难排列', () => {
    const rank = { easy: 0, medium: 1, hard: 2 } as const;
    let lastRank = -1;
    const seenDifficulties = new Set<string>();
    for (const puzzle of PUZZLES) {
      expect(puzzle.size).toBe(5);
      expect(puzzle.grid).toHaveLength(5);
      for (const row of puzzle.grid) expect(row).toHaveLength(5);
      expect(puzzle.across.length + puzzle.down.length).toBeGreaterThanOrEqual(8);
      expect(puzzle.title.trim().length).toBeGreaterThan(0);
      expect(Object.keys(DIFFICULTY_LABELS)).toContain(puzzle.difficulty);
      const currentRank = rank[puzzle.difficulty];
      expect(currentRank).toBeGreaterThanOrEqual(lastRank);
      lastRank = currentRank;
      seenDifficulties.add(puzzle.difficulty);
    }
    expect([...seenDifficulties]).toEqual(['easy', 'medium', 'hard']);
  });

  it('所有答案与线索全局唯一，且都是大写英文 + 非空中文线索', () => {
    const answers = new Set<string>();
    const clues = new Set<string>();
    for (const puzzle of PUZZLES) {
      for (const entry of [...puzzle.across, ...puzzle.down]) {
        expect(entry.answer).toMatch(/^[A-Z]{3,5}$/);
        expect(entry.clue.trim().length).toBeGreaterThan(0);
        expect(answers.has(entry.answer)).toBe(false);
        expect(clues.has(entry.clue.trim())).toBe(false);
        answers.add(entry.answer);
        clues.add(entry.clue.trim());
      }
    }
    expect(answers.size).toBe(120);
  });

  it('每题所有白格同时属于横向词与纵向词，编号连续无遗漏', () => {
    for (const puzzle of PUZZLES) {
      const { cells, slots } = analyzeGrid(puzzle.grid);
      const white = cells.filter((cell) => !cell.block);
      expect(white.length).toBeGreaterThan(0);
      for (const cell of white) {
        expect(cell.acrossSlot).not.toBeNull();
        expect(cell.downSlot).not.toBeNull();
      }
      for (const slot of slots) expect(slot.length).toBeGreaterThanOrEqual(3);
      const numbers = [...new Set(slots.map((slot) => slot.number))].sort((a, b) => a - b);
      expect(numbers).toEqual(numbers.map((_, index) => index + 1));
      expect(slots.filter((slot) => slot.direction === 'across')).toHaveLength(
        puzzle.across.length,
      );
      expect(slots.filter((slot) => slot.direction === 'down')).toHaveLength(puzzle.down.length);
    }
  });

  it('编译后每个词条与答案逐格一致，交叉格字母一致', () => {
    for (const puzzle of PUZZLES) {
      const compiled = compilePuzzle(puzzle);
      for (const slot of compiled.slots) {
        expect(slot.answer).toHaveLength(slot.length);
        slot.cells.forEach((cellIndex, index) => {
          expect(compiled.solution[cellIndex]).toBe(slot.answer[index]);
          expect(compiled.cells[cellIndex]?.block).toBe(false);
        });
      }
      for (const cell of compiled.cells) {
        if (cell.block) expect(compiled.solution[cell.index]).toBe('');
      }
    }
  });

  it('编号规则符合标准填字：起点格才有编号，黑格不编号', () => {
    const first = analyzeGrid(PUZZLES[0]!.grid);
    const numbers = first.cells.map((cell) => cell.number);
    // #CUB# / SUPER / APPLE / YIELD / #DRY#
    expect(numbers).toEqual([
      null,
      1,
      2,
      3,
      null,
      4,
      null,
      null,
      null,
      5,
      6,
      null,
      null,
      null,
      null,
      7,
      null,
      null,
      null,
      null,
      null,
      8,
      null,
      null,
      null,
    ]);
    const last = analyzeGrid(PUZZLES[11]!.grid);
    // CAGE# / ALERT / LINER / MERCY / #NET#
    expect(last.cells.map((cell) => cell.number)).toEqual([
      1,
      2,
      3,
      4,
      null,
      5,
      null,
      null,
      null,
      6,
      7,
      null,
      null,
      null,
      null,
      8,
      null,
      null,
      null,
      null,
      null,
      9,
      null,
      null,
      null,
    ]);
  });

  it('编译后的 P1 槽位顺序、答案、线索与词首坐标正确', () => {
    expect(P1.slots.map((slot) => `${slot.key}:${slot.answer}`)).toEqual([
      '1A:CUB',
      '1D:CUPID',
      '2D:UPPER',
      '3D:BELLY',
      '4A:SUPER',
      '4D:SAY',
      '5D:RED',
      '6A:APPLE',
      '7A:YIELD',
      '8A:DRY',
    ]);
    expect(P1.across.map((slot) => slot.number)).toEqual([1, 4, 6, 7, 8]);
    expect(P1.down.map((slot) => slot.number)).toEqual([1, 2, 3, 4, 5]);
    expect(P1.slots[0]?.cells).toEqual([1, 2, 3]);
    expect(P1.slots[1]?.cells).toEqual([1, 6, 11, 16, 21]);
    expect(P1.slots[0]?.clue).toBe('幼兽；小熊或小狮');
    expect(P1.whiteCells).toHaveLength(21);
    expect(P12.whiteCells).toHaveLength(22);
    expect(findPuzzle(1)?.title).toBe('初次见面');
    expect(findPuzzle(999)).toBeUndefined();
  });

  it('validatePuzzle 能发现各类非法题面', () => {
    expect(validatePuzzle(MINI_PUZZLE)).toEqual([]);

    // 答案长度不匹配
    const wrongLength = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 0 ? { ...entry, answer: 'CUBS' } : { ...entry },
      ),
    });
    expect(validatePuzzle(wrongLength).join('\n')).toContain('长度');

    // 交叉格字母不一致
    const mismatch = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 0 ? { ...entry, answer: 'CAB' } : { ...entry },
      ),
    });
    expect(validatePuzzle(mismatch).join('\n')).toContain('不一致');

    // 答案重复
    const duplicateAnswer = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 4 ? { ...entry, answer: 'CUB', clue: '重复' } : { ...entry },
      ),
    });
    expect(validatePuzzle(duplicateAnswer).join('\n')).toContain('重复');

    // 线索重复
    const duplicateClue = clonePuzzle({
      down: PUZZLES[0]!.down.map((entry, index) =>
        index === 0 ? { ...entry, clue: PUZZLES[0]!.across[0]!.clue } : { ...entry },
      ),
    });
    expect(validatePuzzle(duplicateClue).join('\n')).toContain('线索');

    // 空线索
    const emptyClue = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 0 ? { ...entry, clue: '   ' } : { ...entry },
      ),
    });
    expect(validatePuzzle(emptyClue).join('\n')).toContain('缺少中文线索');

    // 小写答案
    const lower = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 0 ? { ...entry, answer: 'cub' } : { ...entry },
      ),
    });
    expect(validatePuzzle(lower).join('\n')).toContain('大写');

    // 孤立格（黑格切出单格白格）
    const isolated = clonePuzzle({
      id: 77,
      grid: ['#.#.#', '.....', '.....', '.....', '.....'],
      across: [],
      down: [],
    });
    expect(validatePuzzle(isolated).length).toBeGreaterThan(0);

    // 过短的 2 字母词：中间黑格导致行被切成 2+2
    const shortWord = clonePuzzle({
      id: 78,
      grid: ['..#..', '.....', '.....', '.....', '.....'],
      across: [],
      down: [],
    });
    expect(validatePuzzle(shortWord).join('\n')).toContain('长度');

    // 行长度错误 / 非法字符
    expect(
      validatePuzzle(clonePuzzle({ grid: ['#...#', '....', '.....', '.....', '#...#'] })).length,
    ).toBeGreaterThan(0);
    expect(
      validatePuzzle(clonePuzzle({ grid: ['#..x#', '.....', '.....', '.....', '#...#'] })).length,
    ).toBeGreaterThan(0);
    expect(validatePuzzle(clonePuzzle({ size: 2, grid: ['..', '..'] })).length).toBeGreaterThan(0);
    expect(validatePuzzle(clonePuzzle({ title: '  ' })).length).toBeGreaterThan(0);
    expect(
      validatePuzzle(clonePuzzle({ difficulty: 'insane' as PuzzleDef['difficulty'] })).length,
    ).toBeGreaterThan(0);
    expect(validatePuzzle(clonePuzzle({ id: 0 })).length).toBeGreaterThan(0);

    // 词条数量不匹配
    expect(
      validatePuzzle(clonePuzzle({ across: PUZZLES[0]!.across.slice(0, 2) })).length,
    ).toBeGreaterThan(0);

    // 全黑格
    expect(
      validatePuzzle(
        clonePuzzle({ grid: ['#####', '#####', '#####', '#####', '#####'], across: [], down: [] }),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('validatePuzzleBank 能发现重复编号与跨题重复答案/线索', () => {
    expect(validatePuzzleBank([])).toEqual(['题库为空']);
    expect(validatePuzzleBank([PUZZLES[0]!])).toEqual([]);
    const dupId = [PUZZLES[0]!, { ...PUZZLES[1]!, id: PUZZLES[0]!.id }];
    expect(validatePuzzleBank(dupId).join('\n')).toContain('编号重复');
    const dupAcross = [PUZZLES[0]!, { ...PUZZLES[0]!, id: 100 }];
    expect(validatePuzzleBank(dupAcross).join('\n')).toContain('答案 CUB 与 #1 重复');
    const dupClue = [
      PUZZLES[0]!,
      {
        ...PUZZLES[1]!,
        down: PUZZLES[1]!.down.map((entry, index) =>
          index === 0 ? { ...entry, clue: '苹果' } : entry,
        ),
      },
    ];
    expect(validatePuzzleBank(dupClue).join('\n')).toContain('线索 "苹果"');
  });

  it('compilePuzzle 对不合法的词条数量会抛出错误', () => {
    expect(() => compilePuzzle(clonePuzzle({ across: [] }))).toThrow();
    expect(() => compilePuzzle(clonePuzzle({ down: [] }))).toThrow();
    const mismatch = clonePuzzle({
      across: PUZZLES[0]!.across.map((entry, index) =>
        index === 0 ? { ...entry, answer: 'CAB' } : entry,
      ),
    });
    expect(() => compilePuzzle(mismatch)).toThrow();
  });
});

describe('计时与格式化', () => {
  it('formatTime 处理边界值', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(-500)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(999)).toBe('0:00');
    expect(formatTime(1000)).toBe('0:01');
    expect(formatTime(59_999)).toBe('0:59');
    expect(formatTime(60_000)).toBe('1:00');
    expect(formatTime(3_661_000)).toBe('61:01');
    expect(formatBestTime(null)).toBe('--:--');
    expect(formatBestTime(65_000)).toBe('1:05');
  });

  it('elapsedMs / pauseClock / resumeClock 冻结与累计计时', () => {
    let state = createGameState(P1, { now: 1000 });
    expect(state.runningSince).toBe(1000);
    expect(elapsedMs(state, 1000)).toBe(0);
    expect(elapsedMs(state, 4500)).toBe(3500);
    expect(elapsedMs(state, 500)).toBe(0);

    state = pauseClock(state, 4500);
    expect(state.paused).toBe(true);
    expect(state.runningSince).toBeNull();
    expect(elapsedMs(state, 10_000)).toBe(3500);
    // 重复暂停不会重复累计
    expect(pauseClock(state, 20_000)).toBe(state);

    state = resumeClock(state, 20_000);
    expect(state.paused).toBe(false);
    expect(elapsedMs(state, 22_250)).toBe(5750);
    state = pauseClock(state, 22_250);
    expect(state.elapsedMs).toBe(5750);
    state = resumeClock(state, 30_000);
    expect(elapsedMs(state, 31_000)).toBe(6750);
    // 非暂停时 resume 无效
    expect(resumeClock(state, 40_000)).toBe(state);
  });

  it('暂停时所有输入操作都被冻结', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'c', 100);
    const beforePause = state;
    state = pauseClock(state, 200);
    expect(typeLetter(state, P1, 'x', 300)).toBe(state);
    expect(backspace(state, P1)).toBe(state);
    expect(clearWord(state, P1)).toBe(state);
    expect(clearBoard(state, P1)).toBe(state);
    expect(revealHint(state, P1, 300)).toBe(state);
    expect(checkWord(state, P1)).toBe(state);
    expect(checkBoard(state, P1)).toBe(state);
    expect(pickHintCell(state, P1)).toBe(2);
    expect(state.entries).toEqual(beforePause.entries);
    // 选格与移动属于光标操作，暂停期间不改变答案
    const moved = moveCursor(state, P1, 0, 1);
    expect(moved.entries).toEqual(state.entries);
  });
});

describe('选格、方向与光标移动', () => {
  it('初始光标在第一个白格，默认横向', () => {
    const state = createGameState(P1, { now: 0 });
    expect(state.cursor).toBe(1);
    expect(state.direction).toBe('across');
    expect(state.status).toBe('playing');
    expect(state.paused).toBe(false);
    expect(state.hintsUsed).toBe(0);
    expect(state.checksUsed).toBe(0);
    expect(state.lastCheck).toBeNull();
    expect(activeSlot(state, P1)?.key).toBe('1A');
    expect(activeWordCells(state, P1)).toEqual([1, 2, 3]);
  });

  it('点击新格保持当前方向，点击同一格切换横/纵', () => {
    let state = createGameState(P1, { now: 0 });
    state = selectCell(state, P1, 6);
    expect(state.cursor).toBe(6);
    expect(state.direction).toBe('across');
    expect(activeSlot(state, P1)?.key).toBe('4A');
    // 再点同一格 → 纵向
    state = selectCell(state, P1, 6);
    expect(state.cursor).toBe(6);
    expect(state.direction).toBe('down');
    expect(activeSlot(state, P1)?.key).toBe('1D');
    // 点另一格保持纵向
    state = selectCell(state, P1, 12);
    expect(state.cursor).toBe(12);
    expect(state.direction).toBe('down');
    expect(activeSlot(state, P1)?.key).toBe('2D');
    // 黑格被忽略
    expect(selectCell(state, P1, 0)).toBe(state);
    expect(selectCell(state, P1, 4)).toBe(state);
  });

  it('setDirection / toggleDirection 尊重该格可用方向', () => {
    let state = createGameState(P1, { now: 0 });
    state = setDirection(state, P1, 'down');
    expect(state.direction).toBe('down');
    expect(setDirection(state, P1, 'down')).toBe(state);
    state = toggleDirection(state, P1);
    expect(state.direction).toBe('across');
    // 没有纵向/横向词的格子：构造一个单方向格子测试
    const edgePuzzle: PuzzleDef = {
      id: 55,
      title: '边缘',
      difficulty: 'easy',
      size: 5,
      grid: ['.....', '#####', '#####', '#####', '#####'],
      across: [{ answer: 'ABCDE', clue: '字母表前五个字母' }],
      down: [],
    };
    const compiled = compilePuzzle(edgePuzzle);
    const custom = createGameState(compiled, { now: 0 });
    expect(custom.direction).toBe('across');
    expect(setDirection(custom, compiled, 'down')).toBe(custom);
    expect(toggleDirection(custom, compiled)).toBe(custom);
  });

  it('点击线索把光标移到词首并切换方向', () => {
    let state = createGameState(P1, { now: 0 });
    const downSlot = P1.slots.find((slot) => slot.key === '3D')!;
    state = focusSlot(state, P1, downSlot.index);
    expect(state.cursor).toBe(3);
    expect(state.direction).toBe('down');
    expect(activeSlot(state, P1)?.key).toBe('3D');
    // 同一线索重复点击不产生新对象
    expect(focusSlot(state, P1, downSlot.index)).toBe(state);
    const acrossSlot = P1.slots.find((slot) => slot.key === '7A')!;
    state = focusSlot(state, P1, acrossSlot.index);
    expect(state.cursor).toBe(15);
    expect(state.direction).toBe('across');
    // 无效槽位下标被忽略
    expect(focusSlot(state, P1, 999)).toBe(state);
  });

  it('cycleSlot 按线索顺序循环切换（含反向与回绕）', () => {
    let state = createGameState(P1, { now: 0 });
    expect(activeSlot(state, P1)?.key).toBe('1A');
    state = cycleSlot(state, P1, 1);
    expect(activeSlot(state, P1)?.key).toBe('1D');
    expect(state.cursor).toBe(1);
    state = cycleSlot(state, P1, 1);
    expect(activeSlot(state, P1)?.key).toBe('2D');
    state = cycleSlot(state, P1, -1);
    expect(activeSlot(state, P1)?.key).toBe('1D');
    state = cycleSlot(state, P1, -1);
    expect(activeSlot(state, P1)?.key).toBe('1A');
    state = cycleSlot(state, P1, -1);
    expect(activeSlot(state, P1)?.key).toBe('8A');
    state = cycleSlot(state, P1, 1);
    expect(activeSlot(state, P1)?.key).toBe('1A');
  });

  it('方向键跳过黑格移动并切换作答方向', () => {
    let state = createGameState(P1, { now: 0 });
    // 从 (0,1) 向下 → (1,1) 并切到纵向
    state = moveCursor(state, P1, 1, 0);
    expect(state.cursor).toBe(6);
    expect(state.direction).toBe('down');
    // 向上回到 (0,1)，方向仍为纵向（该格纵向有词）
    state = moveCursor(state, P1, -1, 0);
    expect(state.cursor).toBe(1);
    expect(state.direction).toBe('down');
    // 向右 → (0,2)，切回横向
    state = moveCursor(state, P1, 0, 1);
    expect(state.cursor).toBe(2);
    expect(state.direction).toBe('across');
    // 向左回到 (0,1)
    state = moveCursor(state, P1, 0, -1);
    expect(state.cursor).toBe(1);
    expect(state.direction).toBe('across');
    // 再向左遇到黑格 (0,0) 后越界 → 原地不动
    expect(moveCursor(state, P1, 0, -1)).toBe(state);
    // 从 (1,0) 向上遇到黑格 (0,0) 后越界 → 原地不动
    const leftEdge = selectCell(createGameState(P1, { now: 0 }), P1, 5);
    expect(leftEdge.cursor).toBe(5);
    expect(moveCursor(leftEdge, P1, -1, 0)).toBe(leftEdge);
    // 从 (4,1) 向左遇到黑格 (4,0) 后越界 → 原地不动
    const bottom = selectCell(createGameState(P1, { now: 0 }), P1, 21);
    expect(moveCursor(bottom, P1, 0, -1)).toBe(bottom);
    // 从 (4,1) 向上 → (3,1)，方向切到纵向
    const up = moveCursor(bottom, P1, -1, 0);
    expect(up.cursor).toBe(16);
    expect(up.direction).toBe('down');
    // 非法向量被忽略
    expect(moveCursor(state, P1, 1, 1)).toBe(state);
    expect(moveCursor(state, P1, 0, 0)).toBe(state);
  });
});

describe('输入、擦除与清空', () => {
  it('normalizeLetter 只接受单个 A–Z 字母', () => {
    expect(normalizeLetter('a')).toBe('A');
    expect(normalizeLetter(' Z ')).toBe('Z');
    expect(normalizeLetter('ab')).toBeNull();
    expect(normalizeLetter('1')).toBeNull();
    expect(normalizeLetter('')).toBeNull();
    expect(normalizeLetter('中')).toBeNull();
    expect(normalizeLetter('é')).toBeNull();
  });

  it('输入字母写入当前格并自动前进到本词下一格', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'c', 100);
    expect(state.entries[1]).toBe('C');
    expect(state.cursor).toBe(2);
    state = typeLetter(state, P1, 'u', 100);
    state = typeLetter(state, P1, 'b', 100);
    expect(state.entries.slice(1, 4)).toEqual(['C', 'U', 'B']);
    // 已是本词最后一格：光标停在原地
    expect(state.cursor).toBe(3);
    // 无效输入不改变状态
    expect(typeLetter(state, P1, '1', 100)).toBe(state);
    expect(typeLetter(state, P1, 'ab', 100)).toBe(state);
    // 覆盖当前格
    state = typeLetter(state, P1, 'z', 100);
    expect(state.entries[3]).toBe('Z');
    expect(state.cursor).toBe(3);
  });

  it('横纵交叉格共用同一份字母', () => {
    let state = createGameState(P1, { now: 0 });
    // 1A 第一格 (0,1) 同时是 1D CUPID 的第一格
    state = typeLetter(state, P1, 'c', 0);
    expect(state.entries[1]).toBe('C');
    state = focusSlot(state, P1, P1.slots.find((slot) => slot.key === '1D')!.index);
    expect(state.entries[1]).toBe('C');
    // 1D 词首是 (0,1)，向下移动到交叉格 (1,1) 再输入 U
    expect(state.cursor).toBe(1);
    state = moveCursor(state, P1, 1, 0);
    expect(state.cursor).toBe(6);
    expect(state.direction).toBe('down');
    state = typeLetter(state, P1, 'u', 0);
    expect(state.entries[6]).toBe('U');
    // 回到横向 4A 查看交叉格 (1,1)
    state = focusSlot(state, P1, P1.slots.find((slot) => slot.key === '4A')!.index);
    expect(state.entries[6]).toBe('U');
  });

  it('退格：当前格有字母先清当前格，否则回退并擦除上一格', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'c', 0); // cursor 2
    state = typeLetter(state, P1, 'u', 0); // cursor 3
    expect(state.cursor).toBe(3);
    // 当前格为空 → 光标退回 2 并擦除 U
    state = backspace(state, P1);
    expect(state.cursor).toBe(2);
    expect(state.entries[2]).toBe('');
    expect(state.entries[1]).toBe('C');
    // 当前格 (2) 为空 → 回退到 1 并擦除 C
    state = backspace(state, P1);
    expect(state.cursor).toBe(1);
    expect(state.entries[1]).toBe('');
    // 已到词首且为空 → 保持不变
    expect(backspace(state, P1)).toBe(state);
    // 当前格有字母时先清当前格并留在原地
    state = selectCell(state, P1, 1);
    state = typeLetter(state, P1, 'x', 0);
    state = selectCell(state, P1, 1);
    const before = state.entries[1];
    expect(before).toBe('X');
    state = backspace(state, P1);
    expect(state.cursor).toBe(1);
    expect(state.entries[1]).toBe('');
  });

  it('输入字母自动前进时保留提示锁定格的位置，避免覆盖前一格', () => {
    let state = createGameState(P1, { now: 0 });
    state = selectCell(state, P1, 3, false); // (0,3) 1A 最后一格
    state = revealHint(state, P1, 0); // 揭示 B 并锁定
    expect(state.entries[3]).toBe('B');
    expect(state.revealed).toEqual([3]);
    state = selectCell(state, P1, 1, false); // 回到词首
    state = typeLetter(state, P1, 'c', 0);
    expect(state.cursor).toBe(2);
    state = typeLetter(state, P1, 'u', 0);
    expect(state.entries[2]).toBe('U');
    // 下一格是锁定的 (0,3)，光标仍前进到该格，而不是停在 (0,2)
    expect(state.cursor).toBe(3);
    // 再输入错误字母不会覆盖已填的 U
    const blocked = typeLetter(state, P1, 'z', 0);
    expect(blocked.entries[2]).toBe('U');
    expect(blocked.entries[3]).toBe('B');
    // 输入提示字母时由 advanceCursor 跳过锁定格；1A 已到词尾，保持原地
    expect(advanceCursor(state, P1)).toBe(state);
  });

  it('advanceCursor 跳过当前词内提示锁定的格', () => {
    let state = createGameState(P1, { now: 0 });
    state = focusSlot(state, P1, P1.slots.find((slot) => slot.key === '1A')!.index);
    state = revealHint(state, P1, 0); // (0,1)=C 锁定，光标在 1
    state = advanceCursor(state, P1);
    expect(state.cursor).toBe(2);
    state = advanceCursor(state, P1);
    expect(state.cursor).toBe(3);
    // 已在词尾：保持不动
    expect(advanceCursor(state, P1)).toBe(state);
    // 提示格在中间时同样跳过
    let mid = createGameState(P1, { now: 0 });
    mid = focusSlot(mid, P1, P1.slots.find((slot) => slot.key === '4A')!.index);
    mid = selectCell(mid, P1, 6, false);
    mid = revealHint(mid, P1, 0); // (1,1)=U 锁定，光标在 6
    mid = selectCell(mid, P1, 5, false); // 回到 (1,0)
    expect(advanceCursor(mid, P1).cursor).toBe(7);
  });

  it('退格遇到提示锁定的格不会擦除它', () => {
    let state = createGameState(P1, { now: 0 });
    state = revealHint(state, P1, 0); // 揭示 (0,1)=C，锁定，hintsUsed=1
    expect(state.revealed).toEqual([1]);
    expect(state.entries[1]).toBe('C');
    // 光标在锁定格，退格不能清空它
    expect(backspace(state, P1).entries[1]).toBe('C');
    // 移动到下一格输入再退格
    state = selectCell(state, P1, 2, false);
    state = typeLetter(state, P1, 'u', 0);
    expect(state.entries[2]).toBe('U');
    state = backspace(state, P1); // 清当前格
    expect(state.entries[2]).toBe('');
    state = backspace(state, P1); // 回退到锁定格
    expect(state.cursor).toBe(1);
    expect(state.entries[1]).toBe('C');
    // 锁定格无法被覆盖
    expect(typeLetter(state, P1, 'z', 0).entries[1]).toBe('C');
  });

  it('清空当前词与清空全盘只清可编辑格，提示格保留', () => {
    let state = createGameState(P1, { now: 0 });
    state = focusSlot(state, P1, P1.slots.find((slot) => slot.key === '4A')!.index);
    state = revealHint(state, P1, 0); // 揭示 (1,0)=S，4A 第一格
    state = selectCell(state, P1, 7, false);
    state = typeLetter(state, P1, 'x', 0);
    state = selectCell(state, P1, 8, false);
    state = typeLetter(state, P1, 'y', 0);
    // 清空 4A：S 保留，X/Y 清掉
    const cleared = clearWord(state, P1);
    expect(cleared.entries[5]).toBe('S');
    expect(cleared.entries[7]).toBe('');
    expect(cleared.entries[8]).toBe('');
    expect(isCellRevealed(cleared, 5)).toBe(true);
    expect(hasEditableProgress(cleared, P1)).toBe(false);
    // 再清一次无变化
    expect(clearWord(cleared, P1)).toBe(cleared);

    // 全盘清空
    let board = createGameState(P1, { now: 0 });
    board = focusSlot(board, P1, P1.slots.find((slot) => slot.key === '1D')!.index);
    board = revealHint(board, P1, 0); // (0,1)=C
    board = selectCell(board, P1, 6, false);
    board = typeLetter(board, P1, 'u', 0);
    board = selectCell(board, P1, 11, false);
    board = typeLetter(board, P1, 'p', 0);
    expect(hasEditableProgress(board, P1)).toBe(true);
    const wiped = clearBoard(board, P1);
    expect(wiped.entries[1]).toBe('C');
    expect(wiped.revealed).toEqual([1]);
    expect(wiped.entries[6]).toBe('');
    expect(wiped.entries[11]).toBe('');
    expect(hasEditableProgress(wiped, P1)).toBe(false);
    expect(clearBoard(wiped, P1)).toBe(wiped);
  });

  it('编辑会清除上一次检查结果', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'z', 0); // (0,1)=Z 错误
    state = checkWord(state, P1);
    expect(state.lastCheck?.wrong).toEqual([1]);
    state = typeLetter(state, P1, 'c', 0); // 光标在 2，输入 C
    expect(state.lastCheck).toBeNull();
  });
});

describe('提示与检查', () => {
  it('提示优先揭示当前格，其次当前词，再其次全盘', () => {
    let state = createGameState(P1, { now: 0 });
    // 当前格 (0,1) 为空 → 揭示 C
    expect(pickHintCell(state, P1)).toBe(1);
    state = revealHint(state, P1, 1000);
    expect(state.entries[1]).toBe('C');
    expect(state.revealed).toEqual([1]);
    expect(state.hintsUsed).toBe(1);
    expect(state.cursor).toBe(1);
    // 当前格已正确 → 选当前词 1A 内下一个未填对的格 (0,2)
    expect(pickHintCell(state, P1)).toBe(2);
    state = revealHint(state, P1, 2000);
    expect(state.entries[2]).toBe('U');
    expect(state.hintsUsed).toBe(2);
    state = revealHint(state, P1, 3000);
    expect(state.entries[3]).toBe('B');
    expect(state.hintsUsed).toBe(3);
    // 1A 已完成，光标在 (0,3)（1D 的一部分）→ 当前格已正确，当前词 1A 无缺，跳到全盘第一个未填对格 (1,0) = 4A 的 S
    expect(pickHintCell(state, P1)).toBe(5);
    state = revealHint(state, P1, 4000);
    expect(state.entries[5]).toBe('S');
    expect(state.revealed).toEqual([1, 2, 3, 5]);
  });

  it('提示可以覆盖已填错的字母并锁定该格', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'z', 0); // (0,1)=Z 错
    state = selectCell(state, P1, 1);
    expect(state.entries[1]).toBe('Z');
    state = revealHint(state, P1, 500);
    expect(state.entries[1]).toBe('C');
    expect(state.revealed).toContain(1);
    expect(state.hintsUsed).toBe(1);
    // 已正确格不会浪费提示
    expect(pickHintCell(state, P1)).toBe(2);
  });

  it('提示填上最后一格时直接过关并冻结计时', () => {
    let state = createGameState(P1, { now: 0 });
    for (const slot of P1.across) {
      state = focusSlot(state, P1, slot.index);
      for (const letter of slot.answer) {
        if (state.status === 'won') break;
        const remainingBefore = P1.whiteCells.filter(
          (index) => state.entries[index] !== P1.solution[index],
        );
        if (remainingBefore.length === 1) {
          // 故意把最后一格填错，再用提示纠正
          const target = remainingBefore[0]!;
          const wrong = P1.solution[target] === 'Z' ? 'Y' : 'Z';
          state = selectCell(state, P1, target, false);
          state = typeLetter(state, P1, wrong, 0);
          expect(state.status).toBe('playing');
          state = revealHint(state, P1, 12_345);
          expect(state.status).toBe('won');
          expect(state.runningSince).toBeNull();
          expect(elapsedMs(state, 99_999)).toBe(12_345);
          break;
        }
        state = typeLetter(state, P1, letter, 0);
      }
      if (state.status === 'won') break;
    }
    expect(state.status).toBe('won');
    expect(state.hintsUsed).toBe(1);
    expect(isSolved(P1, state.entries)).toBe(true);
  });

  it('检查当前词：标记错误格、计数并识别正确/未填满', () => {
    let state = createGameState(P1, { now: 0 });
    // 没有字母时检查不计数
    expect(checkWord(state, P1)).toBe(state);
    expect(checkBoard(state, P1)).toBe(state);
    expect(state.checksUsed).toBe(0);

    state = typeLetter(state, P1, 'c', 0); // (0,1)=C 正确
    state = typeLetter(state, P1, 'x', 0); // (0,2)=X 错误
    state = checkWord(state, P1);
    expect(state.checksUsed).toBe(1);
    expect(state.lastCheck).toEqual({
      scope: 'word',
      checked: [1, 2],
      wrong: [2],
      complete: false,
      allCorrect: false,
    });
    expect(isSlotVerified(state, P1.slots[0]!)).toBe(false);

    // 修正后检查当前词：已填部分全部正确但未填满
    state = selectCell(state, P1, 2, false);
    state = typeLetter(state, P1, 'u', 0);
    state = checkWord(state, P1);
    expect(state.checksUsed).toBe(2);
    expect(state.lastCheck).toEqual({
      scope: 'word',
      checked: [1, 2],
      wrong: [],
      complete: false,
      allCorrect: true,
    });
    expect(isSlotVerified(state, P1.slots[0]!)).toBe(false);

    // 填满 1A 后检查：全部正确
    state = selectCell(state, P1, 3, false);
    state = typeLetter(state, P1, 'b', 0);
    state = checkWord(state, P1);
    expect(state.checksUsed).toBe(3);
    expect(state.lastCheck?.complete).toBe(true);
    expect(state.lastCheck?.allCorrect).toBe(true);
    expect(isSlotVerified(state, P1.slots[0]!)).toBe(true);
    expect(isSlotFilled(state, P1.slots[0]!)).toBe(true);
    expect(isSlotFilled(state, P1.slots[4]!)).toBe(false);
    // 其它未检查的词不算已验证
    expect(isSlotVerified(state, P1.slots[4]!)).toBe(false);
  });

  it('全盘检查统计所有已填格并标出错误', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'c', 0); // (0,1) 正确
    state = selectCell(state, P1, 6, false); // (1,1) 应为 U
    state = typeLetter(state, P1, 'a', 0); // 错误
    state = selectCell(state, P1, 21, false); // (4,1) 应为 D
    state = typeLetter(state, P1, 'd', 0); // 正确
    state = checkBoard(state, P1);
    expect(state.checksUsed).toBe(1);
    expect(state.lastCheck?.scope).toBe('board');
    expect(state.lastCheck?.checked).toEqual([1, 6, 21]);
    expect(state.lastCheck?.wrong).toEqual([6]);
    expect(state.lastCheck?.complete).toBe(false);
    expect(state.lastCheck?.allCorrect).toBe(false);
    expect(filledWhiteCount(state, P1)).toBe(3);
  });
});

describe('通关判定与整题可解', () => {
  it('12 道题都能按横向词条依次输入完整通关', () => {
    for (const puzzle of PUZZLES) {
      const compiled = compilePuzzle(puzzle);
      let state = createGameState(compiled, { now: 500 });
      state = solveByAcross(compiled, state, 500 + puzzle.id * 1000);
      expect(state.status).toBe('won');
      expect(state.runningSince).toBeNull();
      expect(isSolved(compiled, state.entries)).toBe(true);
      expect(state.hintsUsed).toBe(0);
      expect(elapsedMs(state, 999_999)).toBe(puzzle.id * 1000);
      // 过关后不再接受输入
      expect(typeLetter(state, compiled, 'A', 2_000_000)).toBe(state);
      expect(backspace(state, compiled)).toBe(state);
      expect(revealHint(state, compiled, 2_000_000)).toBe(state);
      expect(checkWord(state, compiled)).toBe(state);
      expect(pickHintCell(state, compiled)).toBeNull();
      expect(clearWord(state, compiled)).toBe(state);
    }
  });

  it('填对最后一格立即过关并冻结用时', () => {
    const compiled = compilePuzzle(MINI_PUZZLE);
    let state = createGameState(compiled, { now: 1000 });
    const lastCell = compiled.whiteCells[compiled.whiteCells.length - 1]!;
    for (const index of compiled.whiteCells) {
      if (index === lastCell) continue;
      state = selectCell(state, compiled, index, false);
      state = typeLetter(state, compiled, compiled.solution[index] ?? 'A', 1500);
    }
    expect(state.status).toBe('playing');
    state = selectCell(state, compiled, lastCell, false);
    state = typeLetter(state, compiled, compiled.solution[lastCell] ?? 'N', 3500);
    expect(state.status).toBe('won');
    expect(elapsedMs(state, 100_000)).toBe(2500);
  });

  it('同字母高亮与已填计数辅助函数', () => {
    let state = createGameState(P1, { now: 0 });
    state = typeLetter(state, P1, 'c', 0); // (0,1)=C
    state = selectCell(state, P1, 1);
    // 此时没有其它 C
    expect(matchingLetterCells(state, P1)).toEqual([]);
    // 在 (1,1) 输入 c → 该格变成 C，然后选中 (0,1)
    state = selectCell(state, P1, 6, false);
    state = typeLetter(state, P1, 'c', 0);
    state = selectCell(state, P1, 1);
    expect(matchingLetterCells(state, P1)).toEqual([6]);
    expect(filledWhiteCount(state, P1)).toBe(2);
    // 空格子没有同字母高亮
    const empty = createGameState(P1, { now: 0 });
    expect(matchingLetterCells(empty, P1)).toEqual([]);
  });
});

describe('存档、快照与清洗', () => {
  it('snapshotRun / restoreGameState 往返保留字母、锁定格、光标与用时', () => {
    let state = createGameState(P1, { now: 1000 });
    state = typeLetter(state, P1, 'c', 1000);
    state = focusSlot(state, P1, P1.slots.find((slot) => slot.key === '4A')!.index);
    state = revealHint(state, P1, 2000); // 4A 首格 (1,0)=S（下标 5）
    state = selectCell(state, P1, 8, false);
    state = typeLetter(state, P1, 'x', 3000);
    state = selectCell(state, P1, 8, false);
    state = checkWord(state, P1);
    state = pauseClock(state, 5000);
    const run = snapshotRun(state, P1, 9000);
    expect(run.puzzleId).toBe(1);
    expect(run.entries).toHaveLength(25);
    expect(run.entries[1]).toBe('C');
    expect(run.entries[5]).toBe('S');
    expect(run.entries[8]).toBe('X');
    expect(run.entries[0]).toBe('.');
    expect(run.revealed).toEqual([5]);
    expect(run.hintsUsed).toBe(1);
    expect(run.checksUsed).toBe(1);
    expect(run.elapsedMs).toBe(4000);
    expect(run.cursor).toBe(8);
    expect(run.direction).toBe('across');

    const restored = restoreGameState(P1, run, 20_000, false);
    expect(restored.entries).toEqual(state.entries);
    expect(restored.revealed).toEqual([5]);
    expect(restored.cursor).toBe(8);
    expect(restored.direction).toBe('across');
    expect(restored.hintsUsed).toBe(1);
    expect(restored.checksUsed).toBe(1);
    expect(restored.lastCheck).toBeNull();
    expect(restored.status).toBe('playing');
    expect(restored.paused).toBe(false);
    expect(elapsedMs(restored, 23_000)).toBe(7000);

    const restoredPaused = restoreGameState(P1, run, 20_000, true);
    expect(restoredPaused.paused).toBe(true);
    expect(elapsedMs(restoredPaused, 99_000)).toBe(4000);
  });

  it('sanitizeRun 修复大小写、非法字符、锁定格字母、光标与方向', () => {
    const valid = sanitizeRun(
      {
        puzzleId: 1,
        entries: '.xub.superappleyiel..dry.',
        revealed: [1, 1, 0, 99, 'x', 5],
        hintsUsed: 2,
        checksUsed: 3,
        elapsedMs: 4500.9,
        cursor: 999,
        direction: 'down',
      },
      P1,
    );
    expect(valid).not.toBeNull();
    expect(valid?.entries).toHaveLength(25);
    // 第 0 格是黑格被强制为 .；第 1 格被揭示为 C；第 5 格被揭示为 S
    expect(valid?.entries[0]).toBe('.');
    expect(valid?.entries[1]).toBe('C');
    expect(valid?.entries[2]).toBe('U');
    expect(valid?.entries[3]).toBe('B');
    expect(valid?.entries[5]).toBe('S');
    expect(valid?.revealed).toEqual([1, 5]);
    expect(valid?.hintsUsed).toBe(2);
    expect(valid?.checksUsed).toBe(3);
    expect(valid?.elapsedMs).toBe(4500);
    // 非法光标回退到第一个白格 (1)，方向保留（该格纵向可用）
    expect(valid?.cursor).toBe(1);
    expect(valid?.direction).toBe('down');

    // 被揭示格强制为答案字母（即使原字母错误）
    const forced = sanitizeRun(
      {
        puzzleId: 1,
        entries: 'X'.repeat(25),
        revealed: [1],
        hintsUsed: -5,
        checksUsed: Number.NaN,
        elapsedMs: -100,
        cursor: 0,
        direction: 'sideways',
      },
      P1,
    );
    expect(forced?.entries[1]).toBe('C');
    expect(forced?.hintsUsed).toBe(0);
    expect(forced?.checksUsed).toBe(0);
    expect(forced?.elapsedMs).toBe(0);
    expect(forced?.cursor).toBe(1);
    expect(forced?.direction).toBe('across');
    // 黑格 (0) 被规范化为 .
    expect(forced?.entries[0]).toBe('.');
    // 未揭示的白格保留任意大写字母
    expect(forced?.entries[2]).toBe('X');
  });

  it('sanitizeRun 拒绝损坏、错题号、错误长度和已解出的过期快照', () => {
    expect(sanitizeRun(null, P1)).toBeNull();
    expect(sanitizeRun('oops', P1)).toBeNull();
    expect(sanitizeRun([], P1)).toBeNull();
    expect(sanitizeRun({ puzzleId: 2, entries: '.'.repeat(25) }, P1)).toBeNull();
    expect(sanitizeRun({ puzzleId: 1, entries: 'too short' }, P1)).toBeNull();
    expect(sanitizeRun({ puzzleId: 1, entries: 123 }, P1)).toBeNull();
    const solved = snapshotRun(solveByAcross(P1, createGameState(P1, { now: 0 }), 1000), P1, 1000);
    expect(sanitizeRun(solved, P1)).toBeNull();
    // 非法 revealed 字段不导致失败，只清空
    const noRevealed = sanitizeRun({ puzzleId: 1, entries: '.'.repeat(25), revealed: 'bad' }, P1);
    expect(noRevealed?.revealed).toEqual([]);
    expect(noRevealed?.hintsUsed).toBe(0);
    expect(noRevealed?.cursor).toBe(1);
  });

  it('sanitizeProgress 处理空值、损坏数据与未知字段', () => {
    expect(sanitizeProgress(null, PUZZLES)).toEqual(createEmptyProgress(PUZZLES));
    expect(sanitizeProgress('garbage', PUZZLES)).toEqual(createEmptyProgress(PUZZLES));
    expect(sanitizeProgress([1, 2, 3], PUZZLES)).toEqual(createEmptyProgress(PUZZLES));
    expect(sanitizeProgress({}, [])).toEqual(createEmptyProgress([]));

    const cleaned = sanitizeProgress(
      {
        version: 999,
        lastPuzzleId: 999,
        records: {
          '1': { bestTimeMs: 12_000, fewestHints: 2, solvedCount: 3 },
          '2': { bestTimeMs: -5, fewestHints: 1.9, solvedCount: 'x' },
          '3': { bestTimeMs: Number.POSITIVE_INFINITY, fewestHints: Number.NaN, solvedCount: -1 },
          '4': 'broken',
          '999': { bestTimeMs: 1000, fewestHints: 0, solvedCount: 1 },
          junk: { bestTimeMs: 1000, fewestHints: 0, solvedCount: 1 },
        },
        currentRun: {
          puzzleId: 1,
          entries: '.CUB..UPERAPPLEYIELD.DRY.',
          revealed: [1],
          hintsUsed: 1,
          checksUsed: 0,
          elapsedMs: 2500,
          cursor: 2,
          direction: 'across',
        },
        totalHints: 5.8,
      },
      PUZZLES,
    );
    expect(cleaned.version).toBe(PROGRESS_VERSION);
    // 有效的当前对局决定当前题目
    expect(cleaned.lastPuzzleId).toBe(1);
    expect(cleaned.currentRun?.entries[2]).toBe('U');
    expect(cleaned.currentRun?.cursor).toBe(2);
    expect(cleaned.totalHints).toBe(5);
    expect(cleaned.records['1']).toEqual({ bestTimeMs: 12_000, fewestHints: 2, solvedCount: 3 });
    // 只保留有效字段并修正 solvedCount
    expect(cleaned.records['2']).toEqual({ bestTimeMs: null, fewestHints: 1, solvedCount: 1 });
    expect(cleaned.records['3']).toBeUndefined();
    expect(cleaned.records['4']).toBeUndefined();
    expect(cleaned.records['999']).toBeUndefined();
    expect(cleaned.records['junk']).toBeUndefined();
  });

  it('sanitizeProgress 丢弃损坏的 currentRun 并回退 lastPuzzleId', () => {
    const fallback = sanitizeProgress(
      { lastPuzzleId: 4, records: {}, currentRun: { puzzleId: 1, entries: 'bad' } },
      PUZZLES,
    );
    expect(fallback.lastPuzzleId).toBe(4);
    expect(fallback.currentRun).toBeNull();

    const unknownRun = sanitizeProgress(
      { lastPuzzleId: 2, records: {}, currentRun: { puzzleId: 999, entries: '.' } },
      PUZZLES,
    );
    expect(unknownRun.lastPuzzleId).toBe(2);
    expect(unknownRun.currentRun).toBeNull();

    const noRun = sanitizeProgress(
      { lastPuzzleId: 'nope', records: 'nope', totalHints: -3, currentRun: null },
      PUZZLES,
    );
    expect(noRun).toEqual(createEmptyProgress(PUZZLES));
  });

  it('进度辅助函数：开始/保存/清除/累计提示/查询', () => {
    let progress = createEmptyProgress(PUZZLES);
    expect(progress.lastPuzzleId).toBe(1);
    expect(progress.totalHints).toBe(0);
    expect(getLevelRecord(progress, 1)).toEqual(emptyLevelRecord());
    expect(isPuzzleSolved(progress, 1)).toBe(false);
    expect(totalSolvedCount(progress)).toBe(0);

    const run = snapshotRun(createGameState(P1, { now: 0 }), P1, 1000);
    progress = saveRunProgress(progress, run);
    expect(progress.currentRun?.puzzleId).toBe(1);
    expect(progress.lastPuzzleId).toBe(1);
    progress = withHintUsed(progress);
    expect(progress.totalHints).toBe(1);
    progress = startPuzzleProgress(progress, 5);
    expect(progress.lastPuzzleId).toBe(5);
    expect(progress.currentRun).toBeNull();
    expect(clearRunProgress(progress)).toBe(progress);
    expect(startPuzzleProgress(progress, 5)).toEqual(progress);
    expect(nextPuzzleId(PUZZLES, 1)).toBe(2);
    expect(nextPuzzleId(PUZZLES, 12)).toBeNull();
    expect(nextPuzzleId(PUZZLES, 999)).toBeNull();
  });

  it('settleSolved 记录最佳用时、最少提示与通关次数', () => {
    const progress0 = createEmptyProgress(PUZZLES);
    const state = solveByAcross(P1, createGameState(P1, { now: 1000 }), 11_000);
    const first = settleSolved(progress0, P1, state, 11_000);
    expect(first.timeMs).toBe(10_000);
    expect(first.hintsUsed).toBe(0);
    expect(first.newBestTime).toBe(true);
    expect(first.newFewestHints).toBe(true);
    expect(first.record).toEqual({ bestTimeMs: 10_000, fewestHints: 0, solvedCount: 1 });
    expect(first.progress.currentRun).toBeNull();
    expect(first.progress.lastPuzzleId).toBe(1);
    expect(isPuzzleSolved(first.progress, 1)).toBe(true);
    expect(totalSolvedCount(first.progress)).toBe(1);
    // 原进度对象未被修改
    expect(progress0.records).toEqual({});

    // 第二次更慢且用了提示：不刷新纪录，但通关次数 +1
    let slow = createGameState(P1, { now: 0 });
    slow = revealHint(slow, P1, 1000);
    slow = solveByAcross(P1, slow, 20_000);
    const second = settleSolved(first.progress, P1, slow, 20_000);
    expect(second.timeMs).toBe(20_000);
    expect(second.hintsUsed).toBe(1);
    expect(second.newBestTime).toBe(false);
    expect(second.newFewestHints).toBe(false);
    expect(second.record).toEqual({ bestTimeMs: 10_000, fewestHints: 0, solvedCount: 2 });

    // 第三次更快但用了 2 次提示：刷新用时但不刷新最少提示
    let fastHinted = createGameState(P1, { now: 0 });
    fastHinted = revealHint(fastHinted, P1, 100);
    fastHinted = revealHint(fastHinted, P1, 200);
    fastHinted = solveByAcross(P1, fastHinted, 5000);
    const third = settleSolved(second.progress, P1, fastHinted, 5000);
    expect(third.newBestTime).toBe(true);
    expect(third.newFewestHints).toBe(false);
    expect(third.record).toEqual({ bestTimeMs: 5000, fewestHints: 0, solvedCount: 3 });

    // 第四局 0 提示但更慢：不刷新提示，仍保留 0
    const fourth = settleSolved(
      third.progress,
      P1,
      solveByAcross(P1, createGameState(P1, { now: 0 }), 9000),
      9000,
    );
    expect(fourth.record).toEqual({ bestTimeMs: 5000, fewestHints: 0, solvedCount: 4 });

    // 结算其它题目不会影响已有纪录
    const other = settleSolved(
      third.progress,
      P2,
      solveByAcross(P2, createGameState(P2, { now: 0 }), 3000),
      3000,
    );
    expect(other.record).toEqual({ bestTimeMs: 3000, fewestHints: 0, solvedCount: 1 });
    expect(other.progress.records['1']).toEqual(third.record);
    expect(totalSolvedCount(other.progress)).toBe(2);
    // 结算时上限截断
    const huge = settleSolved(
      other.progress,
      P12,
      { ...createGameState(P12, { now: 0 }), elapsedMs: MAX_ELAPSED_MS + 999, runningSince: null },
      0,
    );
    expect(huge.timeMs).toBe(MAX_ELAPSED_MS);
  });
});
