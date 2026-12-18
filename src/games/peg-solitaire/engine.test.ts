import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BEAM_WIDTH,
  DEFAULT_SETTINGS,
  DEFAULT_VARIANT,
  ENDGAME_PEGS,
  PegSolitaireEngine,
  VARIANTS,
  VARIANT_IDS,
  applyMove,
  applyMoves,
  cellClassOf,
  countPegs,
  createInitialPegs,
  describeMove,
  evaluateRecord,
  finalCandidates,
  findHint,
  formatCoord,
  formatTime,
  getVariant,
  gradeFor,
  holeClass,
  isLegalMove,
  isValidPegs,
  isVariantId,
  legalMoves,
  movesFrom,
  movesTo,
  positionClass,
  sanitizeBestRecords,
  sanitizeProgress,
  sanitizeSettings,
  sanitizeVariant,
  simulateMoves,
  solveFrom,
  type BestRecords,
  type Move,
  type VariantDef,
  type VariantId,
} from './engine';

const at = (v: VariantDef, row: number, col: number): number =>
  v.cellToHole[row * v.gridSize + col]!;
const holePos = (v: VariantDef, hole: number) => v.positions[hole]!;
const mk = (from: number, over: number, to: number): Move => ({ from, over, to });

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const english = getVariant('english');
const european = getVariant('european');
const french = getVariant('french');

/** 计算一次各变体的参考解（求解器确定性，测试内复用）。 */
const referenceResults = new Map<VariantId, ReturnType<typeof solveFrom>>();
function reference(id: VariantId) {
  let res = referenceResults.get(id);
  if (!res) {
    const variant = getVariant(id);
    res = solveFrom(id, createInitialPegs(id), {
      targetRemaining: variant.par,
      width: DEFAULT_BEAM_WIDTH,
    });
    referenceResults.set(id, res);
  }
  return res;
}

/** 沿合法走法找一条在有限步内进入死局（仍有 > par 枚棋子却无路可走）的确定性路线。 */
function findDeadlockSequence(id: VariantId): Move[] {
  const variant = getVariant(id);
  for (let seed = 1; seed < 400; seed += 1) {
    const rnd = lcg(seed * 7919);
    let pegs = createInitialPegs(id);
    const seq: Move[] = [];
    for (let step = 0; step < variant.pegs; step += 1) {
      const moves = legalMoves(id, pegs);
      if (moves.length === 0) break;
      const move = moves[Math.floor(rnd() * moves.length) % moves.length]!;
      pegs = applyMove(id, pegs, move);
      seq.push(move);
    }
    const remaining = countPegs(pegs);
    if (legalMoves(id, pegs).length === 0 && remaining > variant.par) return seq;
  }
  throw new Error('No deadlock sequence found');
}

describe('棋盘定义与几何', () => {
  it('定义了英式 33 / 欧式 37 / 法式 45 三套变体', () => {
    expect(VARIANT_IDS).toEqual(['english', 'european', 'french']);
    expect(VARIANTS.map((v) => v.id)).toEqual([...VARIANT_IDS]);
    expect(DEFAULT_VARIANT).toBe('english');
    expect([english.holes, english.pegs, english.moves.length]).toEqual([33, 32, 76]);
    expect([european.holes, european.pegs, european.moves.length]).toEqual([37, 36, 92]);
    expect([french.holes, french.pegs, french.moves.length]).toEqual([45, 44, 108]);
    expect([english.par, european.par, french.par]).toEqual([1, 2, 1]);
  });

  it('各行孔位分布正确', () => {
    const rowLengths = (v: VariantDef) => {
      const lengths = new Array<number>(v.gridSize).fill(0);
      for (const pos of v.positions) lengths[pos.row] = (lengths[pos.row] ?? 0) + 1;
      return lengths;
    };
    expect(rowLengths(english)).toEqual([3, 3, 7, 7, 7, 3, 3]);
    expect(rowLengths(european)).toEqual([3, 5, 7, 7, 7, 5, 3]);
    expect(rowLengths(french)).toEqual([3, 3, 3, 9, 9, 9, 3, 3, 3]);
    expect(english.gridSize).toBe(7);
    expect(european.gridSize).toBe(7);
    expect(french.gridSize).toBe(9);
  });

  it('中心孔、起始孔与四角缺孔正确', () => {
    expect(holePos(english, english.center)).toEqual({ row: 3, col: 3 });
    expect(holePos(european, european.center)).toEqual({ row: 3, col: 3 });
    expect(holePos(french, french.center)).toEqual({ row: 4, col: 4 });
    expect(english.startHole).toBe(english.center);
    expect(european.startHole).toBe(european.center);
    expect(holePos(french, french.startHole)).toEqual({ row: 2, col: 4 });
    expect(english.preferredFinal).toBe(english.center);
    expect(european.preferredFinal).toBeNull();
    expect(french.preferredFinal).toBeNull();

    // 英式：四个 2×2 角全部缺孔
    for (const [r, c] of [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
      [0, 6],
      [6, 0],
      [6, 6],
      [5, 5],
    ]) {
      expect(at(english, r, c)).toBe(-1);
    }
    expect(at(english, 0, 2)).toBeGreaterThanOrEqual(0);
    expect(at(english, 0, 4)).toBeGreaterThanOrEqual(0);
    // 欧式：阶梯收角，(0,1) 缺孔而 (1,1) 有孔
    expect(at(european, 0, 1)).toBe(-1);
    expect(at(european, 1, 1)).toBeGreaterThanOrEqual(0);
    expect(at(european, 0, 2)).toBeGreaterThanOrEqual(0);
    // 法式：四角 3×3 缺孔
    for (const [r, c] of [
      [0, 0],
      [2, 2],
      [0, 8],
      [8, 0],
      [8, 8],
      [2, 2],
      [6, 2],
      [2, 0],
    ]) {
      expect(at(french, r, c)).toBe(-1);
    }
    expect(at(french, 3, 0)).toBeGreaterThanOrEqual(0);
    expect(at(french, 0, 3)).toBeGreaterThanOrEqual(0);
  });

  it('cellToHole 与 positions 一一对应', () => {
    for (const variant of VARIANTS) {
      expect(variant.positions.length).toBe(variant.holes);
      expect(variant.cellToHole.length).toBe(variant.gridSize * variant.gridSize);
      const seen = new Set<number>();
      for (let cell = 0; cell < variant.cellToHole.length; cell += 1) {
        const hole = variant.cellToHole[cell]!;
        if (hole < 0) continue;
        expect(Number.isInteger(hole)).toBe(true);
        expect(seen.has(hole)).toBe(false);
        seen.add(hole);
        const row = Math.floor(cell / variant.gridSize);
        const col = cell % variant.gridSize;
        expect(variant.positions[hole]).toEqual({ row, col });
      }
      expect(seen.size).toBe(variant.holes);
    }
  });

  it('所有静态跳跃都合法：同一直线、间隔 2 格、落点与中点均为孔位，且无重复', () => {
    for (const variant of VARIANTS) {
      const keys = new Set<string>();
      const byFromTo = new Map<string, Move>();
      for (const move of variant.moves) {
        const key = `${move.from}-${move.over}-${move.to}`;
        expect(keys.has(key)).toBe(false);
        keys.add(key);
        byFromTo.set(`${move.from}->${move.to}`, move);
        const a = holePos(variant, move.from);
        const b = holePos(variant, move.over);
        const c = holePos(variant, move.to);
        // 不允许斜跳：要么同行，要么同列
        expect(a.row === c.row || a.col === c.col).toBe(true);
        expect(Math.abs(a.row - c.row) + Math.abs(a.col - c.col)).toBe(2);
        expect(b.row).toBe((a.row + c.row) / 2);
        expect(b.col).toBe((a.col + c.col) / 2);
        expect(move.from).not.toBe(move.over);
        expect(move.over).not.toBe(move.to);
      }
      // 反向跳跃一一对应
      for (const move of variant.moves) {
        expect(byFromTo.has(`${move.to}->${move.from}`)).toBe(true);
      }
      // 静态 moves 数量与位掩码数量一致
      expect(variant.bitMoves.length).toBe(variant.moves.length);
      for (let i = 0; i < variant.moves.length; i += 1) {
        expect(variant.bitMoves[i]!.move).toEqual(variant.moves[i]);
      }
    }
  });

  it('初始盘面：除起始孔外全部插满', () => {
    for (const variant of VARIANTS) {
      const pegs = createInitialPegs(variant.id);
      expect(pegs.length).toBe(variant.holes);
      expect(countPegs(pegs)).toBe(variant.pegs);
      expect(pegs[variant.startHole]).toBe(false);
      for (let i = 0; i < variant.holes; i += 1) {
        if (i !== variant.startHole) expect(pegs[i]).toBe(true);
      }
      expect(isValidPegs(variant.id, pegs)).toBe(true);
      expect(isValidPegs(variant.id, pegs.slice(0, -1))).toBe(false);
      expect(isValidPegs(variant.id, null)).toBe(false);
    }
  });
});

describe('位置类不变量', () => {
  it('单元位置的局面类等于该孔位的位置类', () => {
    for (const variant of VARIANTS) {
      for (let hole = 0; hole < variant.holes; hole += 1) {
        const pegs = new Array<boolean>(variant.holes).fill(false);
        pegs[hole] = true;
        expect(positionClass(variant.id, pegs)).toBe(holeClass(variant.id, hole));
        expect(pegs[hole]).toBe(true);
      }
      expect(holeClass(variant.id, -1)).toBe(-1);
      expect(holeClass(variant.id, variant.holes)).toBe(-1);
    }
    expect(cellClassOf(0, 0)).toBe(15);
    expect(cellClassOf(1, 0)).toBe(5);
  });

  it('任意合法跳跃都保持位置类不变', () => {
    for (const variant of VARIANTS) {
      for (let seed = 1; seed <= 30; seed += 1) {
        const rnd = lcg(seed * 104729 + variant.holes);
        let pegs = createInitialPegs(variant.id);
        const initialClass = positionClass(variant.id, pegs);
        for (let step = 0; step < 80; step += 1) {
          const moves = legalMoves(variant.id, pegs);
          if (moves.length === 0) break;
          const move = moves[Math.floor(rnd() * moves.length) % moves.length]!;
          pegs = applyMove(variant.id, pegs, move);
          expect(positionClass(variant.id, pegs)).toBe(initialClass);
        }
      }
    }
  });

  it('英式中心空：单子终局只能落在 5 个星位（天元 + 四臂端）', () => {
    const pegs = createInitialPegs('english');
    const finals = finalCandidates('english', pegs).sort((a, b) => a - b);
    const expected = [
      at(english, 0, 3),
      at(english, 3, 0),
      at(english, 3, 3),
      at(english, 3, 6),
      at(english, 6, 3),
    ].sort((a, b) => a - b);
    expect(finals).toEqual(expected);
    expect(finals).toContain(english.center);
  });

  it('欧式中心空：没有任何孔位与局面位置类相同 → 证明无法消到 1 枚', () => {
    const pegs = createInitialPegs('european');
    expect(finalCandidates('european', pegs)).toEqual([]);
    expect(positionClass('european', pegs)).toBe(0);
  });

  it('法式上臂中孔空：终局候选 5 个且不包含中心孔', () => {
    const pegs = createInitialPegs('french');
    const finals = finalCandidates('french', pegs);
    expect(finals).toHaveLength(5);
    expect(finals).not.toContain(french.center);
    expect(finals).toContain(french.startHole);
    expect(finals).toContain(at(french, 8, 4));
  });
});

describe('合法跳跃与纯函数', () => {
  it('初始局面的合法跳全部落入唯一空孔（英 / 欧 4 步跳入中心，法式 2 步跳入上臂中孔）', () => {
    const expectedCounts: Record<VariantId, number> = { english: 4, european: 4, french: 2 };
    for (const variant of VARIANTS) {
      const pegs = createInitialPegs(variant.id);
      const moves = legalMoves(variant.id, pegs);
      const intoStart = movesTo(variant.id, pegs, variant.startHole);
      expect(moves).toHaveLength(expectedCounts[variant.id]);
      expect(intoStart).toEqual(moves);
      expect(movesFrom(variant.id, pegs, variant.startHole)).toEqual([]);
      for (const move of moves) {
        expect(move.to).toBe(variant.startHole);
        expect(pegs[move.from] && pegs[move.over] && !pegs[move.to]).toBe(true);
      }
    }
    // 法式：上臂中孔空，既可被上方棋子跳过，也可被天元棋子向上跳过
    const frenchPegs = createInitialPegs('french');
    expect(
      movesTo('french', frenchPegs, french.startHole)
        .map((m) => m.from)
        .sort((a, b) => a - b),
    ).toEqual([at(french, 0, 4), french.center].sort((a, b) => a - b));
  });

  it('applyMove 不改动原盘面并正确移除被跳棋子', () => {
    const pegs = createInitialPegs('english');
    const snapshot = pegs.slice();
    const move = movesTo('english', pegs, english.center)[0]!;
    const next = applyMove('english', pegs, move);
    expect(pegs).toEqual(snapshot);
    expect(next).not.toBe(pegs);
    expect(next[move.from]).toBe(false);
    expect(next[move.over]).toBe(false);
    expect(next[move.to]).toBe(true);
    expect(countPegs(next)).toBe(31);
    // 被跳棋子对应的原位（from 与 over）都为空，且落点与起点距离为 2
    const a = holePos(english, move.from);
    const c = holePos(english, move.to);
    expect(Math.abs(a.row - c.row) + Math.abs(a.col - c.col)).toBe(2);
  });

  it('applyMoves 与逐步 applyMove 等价，且 simulateMoves 校验整串走法', () => {
    const pegs = createInitialPegs('english');
    const first = movesTo('english', pegs, english.center)[0]!;
    const after = applyMove('english', pegs, first);
    const legalNow = legalMoves('english', after);
    expect(legalNow.length).toBeGreaterThan(0);
    const second = legalNow[0]!;
    const seq = [first, second];
    const viaMoves = applyMoves('english', pegs, seq);
    expect(viaMoves).toEqual(applyMove('english', after, second));
    expect(countPegs(viaMoves)).toBe(30);
    const sim = simulateMoves('english', pegs, seq);
    expect(sim).not.toBeNull();
    expect(sim!.pegs).toEqual(viaMoves);
    expect(sim!.remaining).toBe(30);
    expect(sim!.finalHole).toBeNull();
    // 非法序列返回 null
    expect(simulateMoves('english', pegs, [second])).toBeNull();
    expect(simulateMoves('english', pegs, [first, first])).toBeNull();
    expect(simulateMoves('english', pegs, [null])).toBeNull();
    expect(simulateMoves('english', pegs.slice(1), [])).toBeNull();
    expect(() => applyMoves('english', pegs, [second])).toThrow(RangeError);
  });

  it('非法跳跃：空起点 / 中间无子 / 落点被占 / 斜向 / 越界 / 非法参数', () => {
    const pegs = createInitialPegs('english');
    const center = english.center;
    // 起点为空（中心）
    expect(isLegalMove('english', pegs, mk(center, at(english, 3, 2), at(english, 3, 1)))).toBe(
      false,
    );
    // 中间为空：从 (3,0) 跳过中心空孔到 (3,2)? (3,2) 有子；构造跳过中心的两格
    expect(isLegalMove('english', pegs, mk(at(english, 3, 1), center, at(english, 3, 4)))).toBe(
      false,
    );
    // 落点被占：从 (0,2) 跳过 (0,3) 到 (0,4)
    expect(
      isLegalMove('english', pegs, mk(at(english, 0, 2), at(english, 0, 3), at(english, 0, 4))),
    ).toBe(false);
    // 斜向：从 (3,1) 到 (1,3)（中点为中心）
    expect(isLegalMove('english', pegs, mk(at(english, 3, 1), center, at(english, 1, 3)))).toBe(
      false,
    );
    // 越界 / 非整数 / 相同点
    expect(isLegalMove('english', pegs, mk(-1, 0, 1))).toBe(false);
    expect(isLegalMove('english', pegs, mk(0, 1, 999))).toBe(false);
    expect(isLegalMove('english', pegs, mk(1.5, 2, 3))).toBe(false);
    expect(isLegalMove('english', pegs, mk(center, center, center))).toBe(false);
    expect(isLegalMove('english', pegs, null as unknown as Move)).toBe(false);
    const legal = movesTo('english', pegs, center)[0]!;
    expect(() =>
      applyMove('english', pegs, mk(center, at(english, 3, 2), at(english, 3, 1))),
    ).toThrow(RangeError);
    expect(() => applyMove('english', pegs, legal)).not.toThrow();
    expect(() => legalMoves('english', pegs.slice(2))).toThrow(RangeError);
  });

  it('movesFrom / movesTo 返回的走法都满足 isLegalMove', () => {
    const pegs = createInitialPegs('french');
    for (const move of legalMoves('french', pegs)) {
      expect(isLegalMove('french', pegs, move)).toBe(true);
    }
    for (const move of movesTo('french', pegs, french.startHole)) {
      expect(isLegalMove('french', pegs, move)).toBe(true);
    }
    expect(movesTo('french', pegs, french.startHole)).toHaveLength(2);
    expect(movesFrom('french', pegs, french.center)).toHaveLength(1);
    for (const move of movesFrom('french', pegs, french.center)) {
      expect(isLegalMove('french', pegs, move)).toBe(true);
    }
  });
});

describe('求解器与参考解', () => {
  it('英式 33 孔中心空：31 步参考解，最终恰好剩 1 枚在天元（par = 1）', () => {
    const pegs = createInitialPegs('english');
    const res = reference('english');
    expect(res.solved).toBe(true);
    expect(res.reason).toBe('solved');
    expect(res.targetRemaining).toBe(1);
    expect(res.moves).toHaveLength(31);
    expect(res.remaining).toBe(1);
    const sim = simulateMoves('english', pegs, res.moves);
    expect(sim).not.toBeNull();
    expect(sim!.remaining).toBe(1);
    expect(sim!.finalHole).toBe(english.center);
    expect(countPegs(applyMoves('english', pegs, res.moves))).toBe(1);
    // 1 已是理论下界：走完 31 步后无任何合法跳，因而 par = 1 得到证明
    expect(legalMoves('english', sim!.pegs)).toEqual([]);
    expect(english.par).toBe(1);
  });

  it('欧式 37 孔中心空：位置类证明 1 枚不可能；34 步参考解可到 2 枚（par = 2）', () => {
    const pegs = createInitialPegs('european');
    expect(finalCandidates('european', pegs)).toEqual([]);
    const impossible = solveFrom('european', pegs, { targetRemaining: 1 });
    expect(impossible.solved).toBe(false);
    expect(impossible.reason).toBe('impossible');
    expect(impossible.moves).toEqual([]);
    const res = reference('european');
    expect(res.solved).toBe(true);
    expect(res.moves).toHaveLength(34);
    const sim = simulateMoves('european', pegs, res.moves);
    expect(sim).not.toBeNull();
    expect(sim!.remaining).toBe(2);
    expect(sim!.finalHole).toBeNull();
    expect(legalMoves('european', sim!.pegs)).toEqual([]);
    expect(european.pegs - res.moves.length).toBe(2);
  });

  it('法式 45 孔上臂中孔空：43 步参考解，最终剩 1 枚（par = 1）', () => {
    const pegs = createInitialPegs('french');
    const res = reference('french');
    expect(res.solved).toBe(true);
    expect(res.moves).toHaveLength(43);
    const sim = simulateMoves('french', pegs, res.moves);
    expect(sim).not.toBeNull();
    expect(sim!.remaining).toBe(1);
    expect(sim!.finalHole).not.toBeNull();
    expect(sim!.finalHole).not.toBe(french.center);
    expect(finalCandidates('french', pegs)).toContain(sim!.finalHole);
    expect(legalMoves('french', sim!.pegs)).toEqual([]);
  });

  it('求解器确定性：相同输入两次结果完全一致', () => {
    const pegs = createInitialPegs('english');
    const a = solveFrom('english', pegs, { width: 60, budget: 40_000 });
    const b = solveFrom('english', pegs, { width: 60, budget: 40_000 });
    expect(b).toEqual(a);
    expect(a.generated).toBe(b.generated);
  });

  it('目标不高于当前棋子数时直接返回空序列', () => {
    const one = new Array<boolean>(english.holes).fill(false);
    one[english.center] = true;
    const solved = solveFrom('english', one, { targetRemaining: 1 });
    expect(solved.solved).toBe(true);
    expect(solved.moves).toEqual([]);
    expect(solved.remaining).toBe(1);
    expect(solved.generated).toBe(0);
    const higher = solveFrom('english', createInitialPegs('english'), { targetRemaining: 32 });
    expect(higher.solved).toBe(true);
    expect(higher.moves).toEqual([]);
  });

  it('受限预算下未求解时返回合法的最佳前缀', () => {
    const pegs = createInitialPegs('english');
    const res = solveFrom('english', pegs, { width: 16, budget: 400 });
    expect(res.solved).toBe(false);
    expect(['budget', 'exhausted']).toContain(res.reason);
    expect(res.moves.length).toBeGreaterThan(0);
    expect(res.remaining).toBe(32 - res.moves.length);
    const sim = simulateMoves('english', pegs, res.moves);
    expect(sim).not.toBeNull();
    expect(sim!.remaining).toBe(res.remaining);
  });

  it('残局库 ≤ 8 枚时查表即得精确结论（有解 / 无解）', () => {
    const pegs = createInitialPegs('english');
    const sol = reference('english').moves;
    const prefix = sol.slice(0, 32 - ENDGAME_PEGS);
    const mid = applyMoves('english', pegs, prefix);
    expect(countPegs(mid)).toBe(ENDGAME_PEGS);
    const tail = solveFrom('english', mid, { targetRemaining: 1 });
    expect(tail.solved).toBe(true);
    expect(tail.generated).toBe(0);
    expect(tail.moves).toHaveLength(ENDGAME_PEGS - 1);
    const sim = simulateMoves('english', mid, tail.moves);
    expect(sim!.remaining).toBe(1);
    expect(sim!.finalHole).toBe(english.center);

    // 两步跳成 1 枚的残局
    const two = new Array<boolean>(english.holes).fill(false);
    two[at(english, 3, 1)] = true;
    two[at(english, 3, 2)] = true;
    const one = solveFrom('english', two, { targetRemaining: 1 });
    expect(one.solved).toBe(true);
    expect(one.generated).toBe(0);
    expect(one.moves).toEqual([mk(at(english, 3, 1), at(english, 3, 2), english.center)]);
    expect(simulateMoves('english', two, one.moves)!.finalHole).toBe(english.center);

    // 无解残局：2 枚棋子、位置类允许某个单子终局孔，但彼此无法相跳 → 查表精确判定不可能
    let stuck: boolean[] | null = null;
    for (let i = 0; i < english.holes && !stuck; i += 1) {
      for (let j = i + 1; j < english.holes && !stuck; j += 1) {
        if ((english.classes[i]! ^ english.classes[j]!) !== holeClass('english', english.center)) {
          continue;
        }
        const candidate = new Array<boolean>(english.holes).fill(false);
        candidate[i] = true;
        candidate[j] = true;
        if (legalMoves('english', candidate).length === 0) stuck = candidate;
      }
    }
    expect(stuck).not.toBeNull();
    expect(finalCandidates('english', stuck!).length).toBeGreaterThan(0);
    const dead = solveFrom('english', stuck!, { targetRemaining: 1 });
    expect(dead.solved).toBe(false);
    expect(dead.reason).toBe('impossible');
    expect(dead.generated).toBe(0);
    expect(dead.moves).toEqual([]);
  });

  it('英式其他起始孔也能给出 1 枚解；星位起手可完美居中', () => {
    for (const [r, c, perfect] of [
      [0, 3, true],
      [2, 0, false],
      [1, 2, false],
    ] as const) {
      const hole = at(english, r, c);
      const pegs = new Array<boolean>(english.holes).fill(true);
      pegs[hole] = false;
      const res = solveFrom('english', pegs, { targetRemaining: 1, width: 240 });
      expect(res.solved).toBe(true);
      expect(res.moves).toHaveLength(31);
      const sim = simulateMoves('english', pegs, res.moves);
      expect(sim!.remaining).toBe(1);
      expect(sim!.finalHole).toBe(perfect ? english.center : sim!.finalHole);
      if (perfect) expect(sim!.finalHole).toBe(english.center);
    }
  });
});

describe('提示 findHint', () => {
  it('英式标准局提示：给出走向居中完美的完整解与第一步', () => {
    const pegs = createInitialPegs('english');
    const hint = findHint('english', pegs);
    expect(hint.kind).toBe('solution');
    expect(hint.targetRemaining).toBe(1);
    expect(hint.line).toHaveLength(31);
    expect(hint.move).toEqual(hint.line[0]);
    expect(isLegalMove('english', pegs, hint.move!)).toBe(true);
    expect(hint.predictedRemaining).toBe(1);
    expect(hint.predictedFinalHole).toBe(english.center);
    expect(hint.centerPerfect).toBe(true);
    expect(hint.reason).toBe('solved');
    const sim = simulateMoves('english', pegs, hint.line);
    expect(sim!.remaining).toBe(1);
    expect(sim!.finalHole).toBe(english.center);

    // 第二次命中缓存：结果一致且不再消耗搜索量
    const again = findHint('english', pegs);
    expect(again.line).toEqual(hint.line);
    expect(again.move).toEqual(hint.move);
    expect(again.kind).toBe('solution');
    expect(again.generated).toBe(0);
  });

  it('欧式标准局提示：走向 2 枚极限双星，并标记非居中', () => {
    const pegs = createInitialPegs('european');
    const hint = findHint('european', pegs);
    expect(hint.kind).toBe('solution');
    expect(hint.targetRemaining).toBe(2);
    expect(hint.line).toHaveLength(34);
    expect(hint.predictedRemaining).toBe(2);
    expect(hint.predictedFinalHole).toBeNull();
    expect(hint.centerPerfect).toBe(false);
    expect(simulateMoves('european', pegs, hint.line)!.remaining).toBe(2);
  });

  it('法式提示：走向 1 枚（非中心）', () => {
    const pegs = createInitialPegs('french');
    const hint = findHint('french', pegs);
    expect(hint.kind).toBe('solution');
    expect(hint.targetRemaining).toBe(1);
    expect(hint.line).toHaveLength(43);
    expect(hint.predictedRemaining).toBe(1);
    expect(hint.predictedFinalHole).not.toBeNull();
    expect(hint.predictedFinalHole).not.toBe(french.center);
    expect(hint.centerPerfect).toBe(false);
  });

  it('沿参考解中途求提示：给出剩余解（缓存命中时零搜索）', () => {
    const pegs = createInitialPegs('english');
    const sol = reference('english').moves;
    const after = applyMoves('english', pegs, sol.slice(0, 5));
    const hint = findHint('english', after);
    expect(hint.kind).toBe('solution');
    expect(hint.line).toHaveLength(26);
    expect(hint.move).toEqual(sol[5]);
    const sim = simulateMoves('english', after, hint.line);
    expect(sim!.remaining).toBe(1);
    expect(sim!.finalHole).toBe(english.center);
  });

  it('无棋可走 / 残局已无解时返回 none', () => {
    const one = new Array<boolean>(english.holes).fill(false);
    one[english.center] = true;
    const none = findHint('english', one);
    expect(none.kind).toBe('none');
    expect(none.move).toBeNull();
    expect(none.line).toEqual([]);
    expect(none.generated).toBe(0);

    const blocked = new Array<boolean>(english.holes).fill(false);
    blocked[at(english, 0, 2)] = true;
    blocked[at(english, 6, 4)] = true;
    const stuck = findHint('english', blocked);
    expect(legalMoves('english', blocked)).toEqual([]);
    expect(stuck.kind).toBe('none');
    expect(stuck.move).toBeNull();
  });

  it('极小预算下退化为建议前缀，但第一步仍合法', () => {
    const pegs0 = createInitialPegs('english');
    // 选一个不在参考解路径上的局面，避免命中前面测试写入的沿解缓存
    const offPath = movesTo('english', pegs0, english.center).find(
      (m) => m.from === at(english, 3, 1),
    )!;
    const pegs = applyMove('english', pegs0, offPath);
    const hint = findHint('english', pegs, { widths: [6], totalBudget: 200 });
    expect(hint.kind).toBe('suggestion');
    expect(hint.move).not.toBeNull();
    expect(isLegalMove('english', pegs, hint.move!)).toBe(true);
    expect(hint.line.length).toBeGreaterThan(0);
    const sim = simulateMoves('english', pegs, hint.line);
    expect(sim).not.toBeNull();
    expect(sim!.remaining).toBe(hint.predictedRemaining);
    expect(hint.predictedRemaining).toBeGreaterThan(1);
    expect(hint.centerPerfect).toBe(false);
    expect(hint.predictedFinalHole).toBeNull();
  });

  it('ε 枚残局无解时提示返回 none（位置类 / 残局库证明）', () => {
    const two = new Array<boolean>(english.holes).fill(false);
    two[english.center] = true;
    two[at(english, 0, 3)] = true;
    // 两枚都在类 15 的孔位上：异或为 0，没有任何单子终局孔类为 0
    expect(finalCandidates('english', two)).toEqual([]);
    const hint = findHint('english', two);
    expect(hint.kind).toBe('none');
    expect(hint.move).toBeNull();
  });

  it('提示不会修改传入盘面', () => {
    const pegs = createInitialPegs('english');
    const snapshot = pegs.slice();
    findHint('english', pegs);
    expect(pegs).toEqual(snapshot);
  });
});

describe('PegSolitaireEngine 状态机', () => {
  it('初始状态：进行中、无选中、不可撤销、计时未开始', () => {
    const engine = new PegSolitaireEngine();
    expect(engine.variantId).toBe('english');
    expect(engine.status).toBe('playing');
    expect(engine.remaining).toBe(32);
    expect(engine.steps).toBe(0);
    expect(engine.selected).toBeNull();
    expect(engine.hintMove).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect(engine.started).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.cursor).toBe(english.center);
    expect(engine.terminalReason).toBeNull();
    expect(engine.grade).toBeNull();
    expect(engine.legalMoves()).toHaveLength(4);
    expect(new PegSolitaireEngine('european').variantId).toBe('european');
    expect(new PegSolitaireEngine('french').remaining).toBe(44);
  });

  it('点击选中棋子 → 高亮合法落点 → 点击空孔跳跃并移除被跳棋子', () => {
    const engine = new PegSolitaireEngine('english');
    const from = at(english, 3, 1);
    const over = at(english, 3, 2);
    const to = english.center;
    const selected = engine.clickHole(from, 1000);
    expect(selected).toEqual({ kind: 'selected', hole: from, targets: [to], auto: false });
    expect(engine.selected).toBe(from);
    expect(engine.cursor).toBe(from);

    const jumped = engine.clickHole(to, 1000);
    expect(jumped.kind).toBe('jumped');
    if (jumped.kind !== 'jumped') throw new Error('expected jumped');
    expect(jumped.direct).toBe(false);
    expect(jumped.move).toEqual(mk(from, over, to));
    expect(jumped.remaining).toBe(31);
    expect(jumped.status).toBe('playing');
    expect(jumped.terminalReason).toBeNull();
    expect(jumped.grade).toBeNull();
    expect(jumped.steps).toBe(1);
    expect(engine.pegs[from]).toBe(false);
    expect(engine.pegs[over]).toBe(false);
    expect(engine.pegs[to]).toBe(true);
    expect(engine.selected).toBeNull();
    expect(engine.cursor).toBe(to);
    expect(engine.steps).toBe(1);
    expect(engine.canUndo).toBe(true);
    expect(engine.started).toBe(true);
    expect(engine.elapsed(4000)).toBe(3000);
  });

  it('再次点击已选棋子取消选中；点击不可跳的棋子报 no-move；点击非法落点报 illegal-target', () => {
    const engine = new PegSolitaireEngine('english');
    // 初始时角落方向的棋子没有可跳方向
    const stuckPeg = at(english, 0, 2);
    expect(engine.clickHole(stuckPeg, 0)).toEqual({
      kind: 'invalid',
      reason: 'no-move',
      hole: stuckPeg,
    });
    expect(engine.selected).toBeNull();

    const from = at(english, 3, 1);
    engine.clickHole(from, 0);
    expect(engine.clickHole(from, 0)).toEqual({ kind: 'deselected' });
    expect(engine.selected).toBeNull();

    // 选中 (3,4)：它可跳过中心落到 (3,2)
    engine.clickHole(from, 0);
    expect(engine.clickHole(english.center, 0).kind).toBe('jumped');
    const mover = at(english, 3, 4);
    const pick = engine.clickHole(mover, 0);
    expect(pick.kind).toBe('selected');
    if (pick.kind === 'selected') expect(pick.targets).toEqual([at(english, 3, 2)]);
    // 点击一个不是合法落点的空孔 → illegal-target，选中保持
    const emptyIllegal = at(english, 3, 1);
    expect(engine.clickHole(emptyIllegal, 0)).toEqual({
      kind: 'invalid',
      reason: 'illegal-target',
      hole: emptyIllegal,
    });
    expect(engine.selected).toBe(mover);
    expect(engine.clickHole(at(english, 3, 2), 100).kind).toBe('jumped');
  });

  it('未选中时点击空孔：唯一来路直接跳；多条来路自动选中第一枚可跳棋子', () => {
    const engine = new PegSolitaireEngine('english');
    const first = engine.clickHole(english.center, 0);
    expect(first.kind).toBe('selected');
    if (first.kind !== 'selected') throw new Error('expected selected');
    expect(first.auto).toBe(true);
    expect(first.targets).toContain(english.center);
    expect(engine.selected).toBe(first.hole);
    // 再点一次中心空孔完成跳跃
    const jumped = engine.clickHole(english.center, 100);
    expect(jumped.kind).toBe('jumped');
    if (jumped.kind !== 'jumped') throw new Error('expected jumped');
    expect(jumped.direct).toBe(false);

    // 点击一个没有任何来路的空孔
    const after = new PegSolitaireEngine('english');
    after.clickHole(at(english, 3, 1), 0);
    after.clickHole(english.center, 0);
    expect(after.clickHole(at(english, 3, 1), 0)).toEqual({
      kind: 'invalid',
      reason: 'empty',
      hole: at(english, 3, 1),
    });

    // 纯函数枚举：找到一个存在「唯一来路」空孔的局面，并用引擎复现后直接点击空孔起跳
    let found: { seq: Move[]; target: number } | null = null;
    const frontier: Move[][] = [[]];
    for (let depth = 0; depth < 4 && !found; depth += 1) {
      const next: Move[][] = [];
      for (const seq of frontier) {
        const pegs = applyMoves('english', createInitialPegs('english'), seq);
        for (let hole = 0; hole < english.holes; hole += 1) {
          if (pegs[hole]) continue;
          const incoming = movesTo('english', pegs, hole);
          if (incoming.length === 1) {
            found = { seq, target: hole };
            break;
          }
        }
        if (found) break;
        if (depth < 3) {
          for (const move of legalMoves('english', pegs)) next.push([...seq, move]);
        }
      }
      frontier.push(...next);
    }
    expect(found).not.toBeNull();
    const direct = new PegSolitaireEngine('english');
    for (const move of found!.seq) {
      expect(direct.jump(move, 0).kind).toBe('jumped');
    }
    const directOutcome = direct.clickHole(found!.target, 0);
    expect(directOutcome.kind).toBe('jumped');
    if (directOutcome.kind === 'jumped') {
      expect(directOutcome.direct).toBe(true);
      expect(directOutcome.move!.to).toBe(found!.target);
    }
  });

  it('键盘光标移动与 Enter 激活：方向键沿网格找最近孔位', () => {
    const engine = new PegSolitaireEngine('english');
    expect(engine.moveCursor(1, 1)).toBe(false);
    expect(engine.moveCursor(0, 0)).toBe(false);
    expect(engine.moveCursor(Number.NaN, 0)).toBe(false);
    expect(engine.moveCursor(0, 1)).toBe(true);
    expect(engine.cursor).toBe(at(english, 3, 4));
    expect(engine.setCursor(at(english, 0, 2))).toBe(true);
    expect(engine.setCursor(at(english, 0, 2))).toBe(false);
    expect(engine.setCursor(-1)).toBe(false);
    expect(engine.moveCursor(-1, 0)).toBe(false);
    expect(engine.cursor).toBe(at(english, 0, 2));
    expect(engine.moveCursor(1, 0)).toBe(true);
    expect(engine.cursor).toBe(at(english, 1, 2));
    expect(engine.moveCursor(1, 0)).toBe(true);
    expect(engine.cursor).toBe(at(english, 2, 2));

    // 从中心向左两次到 (3,1)，Enter 选中，再向右两次到中心，Enter 跳跃
    engine.setCursor(english.center);
    expect(engine.moveCursor(0, -1)).toBe(true);
    expect(engine.cursor).toBe(at(english, 3, 2));
    expect(engine.moveCursor(0, -1)).toBe(true);
    const source = engine.cursor;
    expect(source).toBe(at(english, 3, 1));
    const pick = engine.activateCursor(0);
    expect(pick.kind).toBe('selected');
    expect(engine.moveCursor(0, 1)).toBe(true);
    expect(engine.moveCursor(0, 1)).toBe(true);
    expect(engine.cursor).toBe(english.center);
    const jump = engine.activateCursor(50);
    expect(jump.kind).toBe('jumped');
    expect(engine.steps).toBe(1);
    // Esc / cancel 清空选中与提示
    engine.clickHole(at(english, 3, 4), 100);
    expect(engine.selected).toBe(at(english, 3, 4));
    expect(engine.cancel()).toBe(true);
    expect(engine.selected).toBeNull();
    expect(engine.cancel()).toBe(false);
    expect(engine.clearSelection()).toBe(false);
  });

  it('撤销栈：多步撤销恢复盘面、步数与状态；暂停或空栈时不可撤销', () => {
    const engine = new PegSolitaireEngine('english');
    const initial = engine.pegs.slice();
    const m1 = movesTo('english', initial, english.center)[0]!;
    engine.jump(m1, 1000);
    const after1 = engine.pegs.slice();
    const m2 = engine.legalMoves()[0]!;
    engine.jump(m2, 2000);
    expect(engine.steps).toBe(2);
    expect(engine.remaining).toBe(30);

    expect(engine.undo(3000)).toBe(true);
    expect(engine.pegs).toEqual(after1);
    expect(engine.steps).toBe(1);
    expect(engine.remaining).toBe(31);
    expect(engine.status).toBe('playing');
    expect(engine.cursor).toBe(m2.from);
    // 撤销不回退计时
    expect(engine.elapsed(3500)).toBe(2500);

    engine.pause(4000);
    expect(engine.undo(5000)).toBe(false);
    engine.resume(5000);

    expect(engine.undo(6000)).toBe(true);
    expect(engine.pegs).toEqual(initial);
    expect(engine.steps).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo(7000)).toBe(false);
    // 计时在首次跳跃后持续运行（撤销清空后仍已开始）
    expect(engine.started).toBe(true);
    // 1000–4000 计时 3000，暂停 4000–5000 冻结，5000–6000 计时 1000，之后继续 → 累计 6000
    expect(engine.elapsed(8000)).toBe(6000);
  });

  it('重置：恢复初始盘面并清零步数 / 提示 / 计时', () => {
    const engine = new PegSolitaireEngine('french');
    const initial = createInitialPegs('french');
    engine.jump(engine.legalMoves()[0]!, 1000);
    engine.jump(engine.legalMoves()[0]!, 2000);
    engine.requestHint();
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintMove).not.toBeNull();
    engine.reset();
    expect(engine.pegs).toEqual(initial);
    expect(engine.steps).toBe(0);
    expect(engine.remaining).toBe(44);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hintMove).toBeNull();
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.cursor).toBe(french.center);
    expect(engine.started).toBe(false);
    expect(engine.elapsed(999_999)).toBe(0);
    expect(engine.canUndo).toBe(false);
  });

  it('暂停冻结计时与所有输入；恢复后计时继续', () => {
    const engine = new PegSolitaireEngine('english');
    const move = movesTo('english', engine.pegs, english.center)[0]!;
    engine.jump(move, 1000);
    expect(engine.elapsed(2000)).toBe(1000);
    engine.pause(2500);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(5000)).toBe(1500);
    expect(engine.clickHole(at(english, 3, 4), 5000)).toEqual({ kind: 'ignored' });
    expect(engine.activateCursor(5000)).toEqual({ kind: 'ignored' });
    expect(engine.moveCursor(0, 1)).toBe(false);
    expect(engine.setCursor(0)).toBe(false);
    expect(engine.jump(engine.legalMoves()[0]!, 5000)).toEqual({ kind: 'ignored' });
    expect(engine.requestHint()).toBeNull();
    expect(engine.cancel()).toBe(false);
    expect(engine.elapsed(8000)).toBe(1500);
    engine.resume(8000);
    expect(engine.paused).toBe(false);
    expect(engine.elapsed(9000)).toBe(2500);
    expect(engine.jump(engine.legalMoves()[0]!, 9000).kind).toBe('jumped');
    // 暂停幂等
    engine.pause(9500);
    engine.pause(9600);
    engine.resume(10_000);
    engine.resume(10_500);
    // 1500（首次暂停前）+ 1500（8000–9500，含 9000 的一跳）+ 1000（10000–11000）= 4000
    expect(engine.elapsed(11_000)).toBe(4000);
  });

  it('按提示一路点击到终局：英式 1 枚居中 → 天才评级，计时冻结，终局锁定输入', () => {
    const engine = new PegSolitaireEngine('english');
    let now = 1000;
    let hints = 0;
    for (let guard = 0; guard < 80 && engine.status === 'playing'; guard += 1) {
      const hint = engine.requestHint();
      expect(hint).not.toBeNull();
      expect(hint!.kind).toBe('solution');
      expect(hint!.move).not.toBeNull();
      hints += 1;
      expect(engine.hintMove).toEqual(hint!.move);
      const move = hint!.move!;
      const pick = engine.clickHole(move.from, now);
      expect(pick.kind).toBe('selected');
      const jumped = engine.clickHole(move.to, now + 500);
      expect(jumped.kind).toBe('jumped');
      now += 1000;
    }
    expect(engine.status).toBe('ended');
    expect(engine.terminalReason).toBe('par');
    expect(engine.remaining).toBe(1);
    expect(engine.finalHole).toBe(english.center);
    expect(engine.steps).toBe(31);
    expect(engine.steps).toBe(engine.historyLength);
    expect(hints).toBe(31);
    expect(engine.hintsUsed).toBe(31);
    expect(engine.hintMove).toBeNull();
    const grade = engine.grade!;
    expect(grade.id).toBe('genius');
    expect(grade.label).toBe('天才');
    expect(grade.title).toBe('居中完美');
    expect(grade.tier).toBe(5);
    // 终局后时间冻结
    const frozen = engine.elapsed(now + 10_000);
    expect(frozen).toBe(engine.elapsed(now + 5000));
    // 终局后输入被忽略，但可撤销找回
    expect(engine.clickHole(english.center, now + 1000)).toEqual({ kind: 'ignored' });
    expect(engine.requestHint()).toBeNull();
    expect(engine.jump(mk(0, 0, 0), now + 1000)).toEqual({ kind: 'ignored' });
    expect(engine.canUndo).toBe(true);
    expect(engine.undo(now + 20_000)).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.remaining).toBe(2);
    expect(engine.grade).toBeNull();
    expect(engine.terminalReason).toBeNull();
    expect(engine.elapsed(now + 21_000)).toBe(frozen + 1000);
    // 可再次走回终局
    const hint = engine.requestHint()!;
    expect(hint.kind).toBe('solution');
    expect(engine.jump(hint.move!, now + 22_000).kind).toBe('jumped');
    expect(engine.status).toBe('ended');
    expect(engine.remaining).toBe(1);
  });

  it('欧式按提示走完 34 步：最终 2 枚，天才 · 极限双星', () => {
    const engine = new PegSolitaireEngine('european');
    let now = 0;
    for (let guard = 0; guard < 80 && engine.status === 'playing'; guard += 1) {
      const hint = engine.requestHint();
      expect(hint!.kind).toBe('solution');
      const move = hint!.move!;
      expect(engine.clickHole(move.from, now).kind).toBe('selected');
      expect(engine.clickHole(move.to, now + 100).kind).toBe('jumped');
      now += 200;
    }
    expect(engine.status).toBe('ended');
    expect(engine.remaining).toBe(2);
    expect(engine.terminalReason).toBe('par');
    expect(engine.steps).toBe(34);
    expect(engine.finalHole).toBeNull();
    const grade = engine.grade!;
    expect(grade.id).toBe('genius');
    expect(grade.title).toBe('极限双星');
    expect(grade.label).toBe('天才');
  });

  it('无路可走且棋子 > 1 → 死局终局，评级非天才，可撤销', () => {
    const seq = findDeadlockSequence('english');
    expect(seq.length).toBeLessThan(31);
    const engine = new PegSolitaireEngine('english');
    let now = 0;
    let lastOutcome: ReturnType<PegSolitaireEngine['jump']> | null = null;
    for (const move of seq) {
      lastOutcome = engine.jump(move, now);
      expect(lastOutcome.kind).toBe('jumped');
      now += 100;
    }
    expect(lastOutcome!.kind).toBe('jumped');
    if (lastOutcome!.kind === 'jumped') {
      expect(lastOutcome!.status).toBe('ended');
      expect(lastOutcome!.terminalReason).toBe('deadlock');
      expect(lastOutcome!.grade).not.toBeNull();
      expect(lastOutcome!.grade!.id).not.toBe('genius');
    }
    expect(engine.status).toBe('ended');
    expect(engine.remaining).toBe(32 - seq.length);
    expect(engine.remaining).toBeGreaterThan(1);
    expect(engine.terminalReason).toBe('deadlock');
    expect(engine.legalMoves()).toEqual([]);
    expect(engine.grade!.id).not.toBe('genius');
    expect(engine.undo(now + 1000)).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.remaining).toBe(32 - seq.length + 1);
    expect(engine.grade).toBeNull();
  });

  it('提示计数与高亮：requestHint 累计次数并设置 hintMove，跳跃 / 撤销 / 重置后清除', () => {
    const engine = new PegSolitaireEngine('english');
    const hint = engine.requestHint();
    expect(hint!.kind).toBe('solution');
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hintMove).toEqual(hint!.move);
    engine.undo(0);
    expect(engine.hintsUsed).toBe(1);
    // 选中再取消不清除提示，真正跳跃才清除
    engine.clickHole(at(english, 3, 1), 0);
    engine.clickHole(at(english, 3, 1), 0);
    expect(engine.hintMove).toEqual(hint!.move);
    engine.jump(hint!.move!, 100);
    expect(engine.hintMove).toBeNull();
    expect(engine.hintsUsed).toBe(1);
    const again = engine.requestHint();
    expect(again!.kind).toBe('solution');
    expect(engine.hintsUsed).toBe(2);
    engine.undo(200);
    expect(engine.hintMove).toBeNull();
    engine.requestHint();
    engine.reset();
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hintMove).toBeNull();
  });

  it('进度保存与恢复：盘面、历史、步数、提示数、用时与计时状态一致', () => {
    const engine = new PegSolitaireEngine('french');
    engine.requestHint();
    let now = 1000;
    for (let i = 0; i < 4; i += 1) {
      const hint = engine.requestHint()!;
      engine.jump(hint.move!, now);
      now += 500;
    }
    expect(engine.steps).toBe(4);
    const saved = engine.progress(now);
    expect(saved.version).toBe(1);
    expect(saved.variant).toBe('french');
    expect(saved.startHole).toBe(french.startHole);
    expect(saved.moves).toHaveLength(4);
    expect(saved.hintsUsed).toBe(5);
    expect(saved.started).toBe(true);
    expect(saved.elapsedMs).toBe(engine.elapsed(now));

    const restored = new PegSolitaireEngine('french');
    expect(restored.restore(saved, now + 10_000)).toBe(true);
    expect(restored.pegs).toEqual(engine.pegs);
    expect(restored.steps).toBe(4);
    expect(restored.historyLength).toBe(4);
    expect(restored.hintsUsed).toBe(5);
    expect(restored.status).toBe('playing');
    expect(restored.selected).toBeNull();
    expect(restored.hintMove).toBeNull();
    expect(restored.cursor).toBe(saved.moves[3]![2]);
    expect(restored.elapsed(now + 12_000)).toBe(saved.elapsedMs + 2000);
    expect(restored.undo(now + 13_000)).toBe(true);
    expect(restored.steps).toBe(3);
    expect(restored.pegs).toEqual(
      applyMoves(
        'french',
        createInitialPegs('french'),
        saved.moves.slice(0, 3).map(([from, over, to]) => ({ from, over, to })),
      ),
    );

    // 变体不符 / 损坏数据 → 拒绝且不修改当前状态
    const wrong = new PegSolitaireEngine('english');
    const before = wrong.pegs.slice();
    expect(wrong.restore(saved, 0)).toBe(false);
    expect(wrong.pegs).toEqual(before);
    expect(wrong.steps).toBe(0);
    expect(restored.restore(null, 0)).toBe(false);
    expect(restored.restore({ ...saved, version: 2 }, 0)).toBe(false);
    expect(restored.pegs).not.toBe(before);
    expect(restored.steps).toBe(3);
  });

  it('恢复空历史进度：计时未开始', () => {
    const engine = new PegSolitaireEngine('english');
    const saved = engine.progress(1000);
    expect(saved.moves).toEqual([]);
    expect(saved.started).toBe(false);
    const restored = new PegSolitaireEngine('english');
    expect(restored.restore(saved, 5000)).toBe(true);
    expect(restored.started).toBe(false);
    expect(restored.elapsed(9000)).toBe(0);
    expect(restored.steps).toBe(0);
  });

  it('cancel / clearSelection 与越界输入', () => {
    const engine = new PegSolitaireEngine('english');
    expect(engine.clickHole(-1, 0)).toEqual({ kind: 'ignored' });
    expect(engine.clickHole(99, 0)).toEqual({ kind: 'ignored' });
    expect(engine.clickHole(1.5, 0)).toEqual({ kind: 'ignored' });
    expect(engine.jump(mk(-1, 0, 1), 0)).toEqual({ kind: 'ignored' });
    const hint = engine.requestHint()!;
    expect(engine.hintMove).toEqual(hint.move);
    expect(engine.cancel()).toBe(true);
    expect(engine.hintMove).toBeNull();
    expect(engine.selected).toBeNull();
  });
});

describe('评级、最佳纪录与持久化清洗', () => {
  it('gradeFor：按剩余棋子与是否居中区分等级', () => {
    const center = english.center;
    const tip = at(english, 0, 3);
    const g = (id: VariantId, r: number, hole: number | null = null) => gradeFor(id, r, hole);

    const genius = g('english', 1, center);
    expect(genius.id).toBe('genius');
    expect(genius.label).toBe('天才');
    expect(genius.title).toBe('居中完美');
    expect(genius.tier).toBe(5);

    const master = g('english', 1, tip);
    expect(master.id).toBe('master');
    expect(master.label).toBe('大师');
    expect(master.title).toBe('一子独存');
    expect(master.tier).toBe(4);

    expect(g('english', 2, null).id).toBe('expert');
    expect(g('english', 3, null).id).toBe('skilled');
    expect(g('english', 4, null).id).toBe('adept');
    expect(g('english', 5, null).id).toBe('adept');
    expect(g('english', 6, null).id).toBe('novice');
    expect(g('english', 20, null).id).toBe('novice');

    const euBest = g('european', 2, null);
    expect(euBest.id).toBe('genius');
    expect(euBest.title).toBe('极限双星');
    expect(euBest.label).toBe('天才');
    expect(g('european', 3, null).id).toBe('expert');
    expect(g('european', 4, null).id).toBe('skilled');
    expect(g('european', 6, null).id).toBe('adept');
    expect(g('european', 7, null).id).toBe('novice');

    const frBest = g('french', 1, french.startHole);
    expect(frBest.id).toBe('genius');
    expect(frBest.label).toBe('天才');
    expect(frBest.title).toBe('孤星独存');
    expect(g('french', 2, null).id).toBe('expert');
    // 非法剩余数被钳制到合理范围
    expect(g('english', 0, center).id).toBe('genius');
    expect(g('english', Number.NaN, null).id).toBe('novice');
  });

  it('sanitizeSettings / sanitizeVariant', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(undefined)).toEqual({ showMoves: true });
    expect(sanitizeSettings({ showMoves: false })).toEqual({ showMoves: false });
    expect(sanitizeSettings({ showMoves: 'no' })).toEqual({ showMoves: true });
    expect(sanitizeSettings([1, 2])).toEqual({ showMoves: true });
    expect(DEFAULT_SETTINGS.showMoves).toBe(true);
    expect(isVariantId('english')).toBe(true);
    expect(isVariantId('go')).toBe(false);
    expect(sanitizeVariant('french')).toBe('french');
    expect(sanitizeVariant('nope')).toBe('english');
    expect(sanitizeVariant(null)).toBe('english');
    expect(() => getVariant('go' as VariantId)).toThrow(RangeError);
  });

  it('evaluateRecord：首次 / 剩余更少 / 剩余相同更快 / 其他情况', () => {
    const r0: BestRecords = {};
    const first = evaluateRecord(r0, 'english', {
      remaining: 3,
      timeMs: 50_000,
      gradeId: 'skilled',
    });
    expect(first.first).toBe(true);
    expect(first.isNew).toBe(true);
    expect(first.newRemaining).toBe(true);
    expect(first.newTime).toBe(true);
    expect(first.record).toEqual({
      bestRemaining: 3,
      bestTimeMs: 50_000,
      bestMoves: 29,
      plays: 1,
      perfects: 0,
    });
    expect(r0).toEqual({});

    const better = evaluateRecord(first.records, 'english', {
      remaining: 1,
      timeMs: 80_000,
      gradeId: 'genius',
    });
    expect(better.newRemaining).toBe(true);
    expect(better.newTime).toBe(true);
    expect(better.isNew).toBe(true);
    expect(better.record).toEqual({
      bestRemaining: 1,
      bestTimeMs: 80_000,
      bestMoves: 31,
      plays: 2,
      perfects: 1,
    });

    const slowerSame = evaluateRecord(better.records, 'english', {
      remaining: 1,
      timeMs: 90_000,
      gradeId: 'master',
    });
    expect(slowerSame.isNew).toBe(false);
    expect(slowerSame.record.plays).toBe(3);
    expect(slowerSame.record.perfects).toBe(1);
    expect(slowerSame.record.bestTimeMs).toBe(80_000);

    const fasterSame = evaluateRecord(slowerSame.records, 'english', {
      remaining: 1,
      timeMs: 40_000,
      gradeId: 'genius',
    });
    expect(fasterSame.isNew).toBe(true);
    expect(fasterSame.newRemaining).toBe(false);
    expect(fasterSame.newTime).toBe(true);
    expect(fasterSame.record.bestTimeMs).toBe(40_000);
    expect(fasterSame.record.plays).toBe(4);
    expect(fasterSame.record.perfects).toBe(2);

    const worse = evaluateRecord(fasterSame.records, 'english', {
      remaining: 4,
      timeMs: 10_000,
      gradeId: 'adept',
    });
    expect(worse.isNew).toBe(false);
    expect(worse.record).toEqual({ ...fasterSame.record, plays: 5 });

    // 变体彼此独立
    const other = evaluateRecord(worse.records, 'european', {
      remaining: 2,
      timeMs: 60_000,
      gradeId: 'genius',
    });
    expect(other.isNew).toBe(true);
    expect(other.records.european!.bestRemaining).toBe(2);
    expect(other.records.english!.bestRemaining).toBe(1);
    // 非有限输入被安全处理
    const weird = evaluateRecord({}, 'english', {
      remaining: Number.NaN,
      timeMs: Number.NaN,
      gradeId: 'novice',
    });
    expect(Number.isFinite(weird.record.bestTimeMs)).toBe(true);
    expect(weird.record.bestMoves).toBe(english.pegs - weird.record.bestRemaining);
  });

  it('sanitizeBestRecords：逐条校验，损坏条目被丢弃', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords([])).toEqual({});
    expect(sanitizeBestRecords('bad')).toEqual({});
    const good = {
      english: { bestRemaining: 1, bestTimeMs: 42_000.7, bestMoves: 31, plays: 3, perfects: 1 },
      european: { bestRemaining: 2, bestTimeMs: 66_000, bestMoves: 34, plays: 1, perfects: 1 },
      unknown: { bestRemaining: 1, bestTimeMs: 1, bestMoves: 1, plays: 1, perfects: 0 },
    };
    const clean = sanitizeBestRecords(good);
    expect(clean).toEqual({
      english: { bestRemaining: 1, bestTimeMs: 42_000, bestMoves: 31, plays: 3, perfects: 1 },
      european: { bestRemaining: 2, bestTimeMs: 66_000, bestMoves: 34, plays: 1, perfects: 1 },
    });
    // bestMoves 与 bestRemaining 不一致 → 丢弃
    expect(
      sanitizeBestRecords({
        english: { bestRemaining: 1, bestTimeMs: 1000, bestMoves: 10, plays: 1, perfects: 0 },
      }),
    ).toEqual({});
    // perfects > plays / 负用时 / 非整数 / 缺字段 → 丢弃
    const bad = {
      english: { bestRemaining: 1, bestTimeMs: 1000, bestMoves: 31, plays: 1, perfects: 2 },
      european: { bestRemaining: 2, bestTimeMs: -5, bestMoves: 34, plays: 1, perfects: 0 },
      french: { bestRemaining: 1.5, bestTimeMs: 1000, bestMoves: 43, plays: 1, perfects: 0 },
    };
    expect(sanitizeBestRecords(bad)).toEqual({});
    expect(
      sanitizeBestRecords({
        french: { bestRemaining: 1, bestTimeMs: 1000, bestMoves: 43, plays: 0, perfects: 0 },
      }),
    ).toEqual({});
    expect(
      sanitizeBestRecords({
        english: { bestRemaining: 0, bestTimeMs: 1000, bestMoves: 32, plays: 1, perfects: 0 },
      }),
    ).toEqual({});
  });

  it('sanitizeProgress：合法进度往返；各种损坏数据被拒绝', () => {
    const engine = new PegSolitaireEngine('english');
    const firstMove = movesTo('english', engine.pegs, english.center)[0]!;
    engine.jump(firstMove, 1000);
    const valid = engine.progress(3000);
    expect(sanitizeProgress(valid)).toEqual(valid);
    expect(sanitizeProgress({ ...valid, elapsedMs: 12.9 })).toEqual({ ...valid, elapsedMs: 12 });
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress([])).toBeNull();
    expect(sanitizeProgress('progress')).toBeNull();
    expect(sanitizeProgress({ ...valid, version: 2 })).toBeNull();
    expect(sanitizeProgress({ ...valid, variant: 'go' })).toBeNull();
    expect(sanitizeProgress({ ...valid, startHole: english.startHole + 1 })).toBeNull();
    expect(sanitizeProgress({ ...valid, moves: 'nope' })).toBeNull();
    expect(
      sanitizeProgress({ ...valid, moves: [[firstMove.from, firstMove.over, firstMove.to, 1]] }),
    ).toBeNull();
    expect(
      sanitizeProgress({ ...valid, moves: [[firstMove.from, firstMove.over, 'x']] }),
    ).toBeNull();
    expect(
      sanitizeProgress({ ...valid, moves: [[firstMove.from, firstMove.over, 1.5]] }),
    ).toBeNull();
    // 非法走法（第一步就跳到被占孔）
    expect(
      sanitizeProgress({
        ...valid,
        moves: [[at(english, 0, 2), at(english, 0, 3), at(english, 0, 4)]],
      }),
    ).toBeNull();
    // 两步走法序列中第二步非法
    expect(
      sanitizeProgress({
        ...valid,
        moves: [
          [firstMove.from, firstMove.over, firstMove.to],
          [firstMove.from, firstMove.over, firstMove.to],
        ],
      }),
    ).toBeNull();
    // 步数超过初始棋子数
    const tooMany = Array.from({ length: 33 }, () => [
      firstMove.from,
      firstMove.over,
      firstMove.to,
    ]);
    expect(sanitizeProgress({ ...valid, moves: tooMany })).toBeNull();
    expect(sanitizeProgress({ ...valid, elapsedMs: -1 })).toBeNull();
    expect(sanitizeProgress({ ...valid, elapsedMs: Number.NaN })).toBeNull();
    expect(sanitizeProgress({ ...valid, elapsedMs: Number.POSITIVE_INFINITY })).toBeNull();
    expect(sanitizeProgress({ ...valid, elapsedMs: 1e12 })).toBeNull();
    expect(sanitizeProgress({ ...valid, hintsUsed: -1 })).toBeNull();
    expect(sanitizeProgress({ ...valid, hintsUsed: 1.5 })).toBeNull();
    expect(sanitizeProgress({ ...valid, hintsUsed: 1e9 })).toBeNull();
    expect(sanitizeProgress({ ...valid, started: 'yes' })).toBeNull();

    // 已到终局（1 枚居中）的进度被拒绝
    const sol = reference('english').moves;
    const terminal = {
      version: 1,
      variant: 'english',
      startHole: english.startHole,
      moves: sol.map((m) => [m.from, m.over, m.to]),
      elapsedMs: 1000,
      hintsUsed: 0,
      started: true,
    };
    expect(sanitizeProgress(terminal)).toBeNull();
    const restored = new PegSolitaireEngine('english');
    expect(restored.restore(terminal, 2000)).toBe(false);
    expect(restored.steps).toBe(0);
    // 死局进度同样被拒绝
    const deadSeq = findDeadlockSequence('english');
    expect(
      sanitizeProgress({
        version: 1,
        variant: 'english',
        startHole: english.startHole,
        moves: deadSeq.map((m) => [m.from, m.over, m.to]),
        elapsedMs: 1000,
        hintsUsed: 0,
        started: true,
      }),
    ).toBeNull();
  });

  it('formatTime / formatCoord / describeMove', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(1000)).toBe('00:01');
    expect(formatTime(65_000)).toBe('01:05');
    expect(formatTime(3_600_000)).toBe('60:00');
    expect(formatTime(-5)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatCoord('english', english.center)).toBe('(4,4)');
    expect(formatCoord('english', at(english, 0, 2))).toBe('(1,3)');
    expect(formatCoord('french', french.startHole)).toBe('(3,5)');
    expect(formatCoord('english', 999)).toBe('?');
    const move = mk(at(english, 3, 1), at(english, 3, 2), english.center);
    expect(describeMove('english', move)).toBe('(4,2)→(4,4)');
  });
});
