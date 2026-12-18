// 独立钻石棋（peg-solitaire）纯规则引擎：三套棋盘变体、合法跳跃、撤销栈、评级、状态机、
// 持久化清洗，以及带逆向残局库的确定性求解器 / 提示。
// 只包含确定性纯逻辑与状态机，不触碰 DOM / 平台 API，可直接单测。

export type VariantId = 'english' | 'european' | 'french';
export type GameStatus = 'playing' | 'ended';
export type TerminalReason = 'par' | 'deadlock';
export type InvalidReason = 'no-move' | 'illegal-target' | 'empty';
export type GradeId = 'genius' | 'master' | 'expert' | 'skilled' | 'adept' | 'novice';

export interface HolePos {
  readonly row: number;
  readonly col: number;
}

export interface Move {
  readonly from: number;
  readonly over: number;
  readonly to: number;
}

/** 单步跳跃的位棋盘掩码（孔位 0–31 放在低 32 位，32–44 放在高 32 位）。 */
export interface BitMove {
  readonly move: Move;
  readonly fLo: number;
  readonly fHi: number;
  readonly oLo: number;
  readonly oHi: number;
  readonly tLo: number;
  readonly tHi: number;
  readonly maskLo: number;
  readonly maskHi: number;
}

export interface VariantDef {
  readonly id: VariantId;
  /** 棋盘名称，如「英式十字」。 */
  readonly name: string;
  /** 孔数徽标，如「33 孔」。 */
  readonly badge: string;
  /** 难度定位，如「标准」。 */
  readonly level: string;
  /** 一句话玩法说明。 */
  readonly blurb: string;
  /** 起始空孔说明，如「中心空」。 */
  readonly startLabel: string;
  readonly gridSize: number;
  readonly holes: number;
  /** 初始棋子数（= holes - 1）。 */
  readonly pegs: number;
  /** 该变体可达到的最少剩余棋子数（理论下界 + 参考解双重验证）。 */
  readonly par: number;
  /** 棋盘中心孔。 */
  readonly center: number;
  /** 初始唯一空孔。 */
  readonly startHole: number;
  /** 首选终局孔（英式为天元中心；其余为 null）。 */
  readonly preferredFinal: number | null;
  readonly positions: readonly HolePos[];
  /** row * gridSize + col → 孔位下标，非孔位为 -1。 */
  readonly cellToHole: readonly number[];
  /** 全部有向合法跳跃（行优先、方向固定顺序，保证确定性）。 */
  readonly moves: readonly Move[];
  /** 各孔位的位置类（4 位不变量）。 */
  readonly classes: readonly number[];
  readonly bitMoves: readonly BitMove[];
}

interface VariantSpec {
  id: VariantId;
  name: string;
  badge: string;
  level: string;
  blurb: string;
  startLabel: string;
  /** 每一行 [起始列, 结束列]（含端点）；null 表示整行为空（仅用于表示棋盘高度）。 */
  rowRanges: readonly (readonly [number, number] | null)[];
  start: readonly [number, number];
  par: number;
  preferredFinal: readonly [number, number] | null;
}

export const VARIANT_IDS: readonly VariantId[] = ['english', 'european', 'french'];
export const DEFAULT_VARIANT: VariantId = 'english';
export const MAX_ELAPSED_MS = 1_000_000_000;
export const MAX_HINTS = 1_000_000;
export const MAX_PLAYS = 1_000_000;
/** 逆向残局库覆盖的最大棋子数：≤ 8 枚时求解器查表即得精确结论。 */
export const ENDGAME_PEGS = 8;

function e1(v: number): number {
  const m = v % 3;
  return m === 0 || m === 1 ? 1 : 0;
}

function e2(v: number): number {
  const m = v % 3;
  return m === 0 || m === 2 ? 1 : 0;
}

/**
 * 位置类（4 位不变量）：任何一步跳跃「移除 from/over、加入 to」对下列四个权函数之和（模 2）的改变量恒为 0：
 * e1(r)e1(c)、e2(r)e1(c)、e1(r)e2(c)、e2(r)e2(c)，其中 e1 取值 1,1,0…（周期 3），e2 取值 1,0,1…。
 * 因此单子终局只能落在与当前局面位置类相同的孔位上。
 */
export function cellClassOf(row: number, col: number): number {
  const r1 = e1(row);
  const r2 = e2(row);
  const c1 = e1(col);
  const c2 = e2(col);
  return (r1 & c1) | ((r2 & c1) << 1) | ((r1 & c2) << 2) | ((r2 & c2) << 3);
}

function bitMasks(holes: readonly number[]): { lo: number; hi: number } {
  let lo = 0;
  let hi = 0;
  for (const hole of holes) {
    if (hole < 32) lo |= (1 << hole) >>> 0;
    else hi |= (1 << (hole - 32)) >>> 0;
  }
  return { lo: lo >>> 0, hi: hi >>> 0 };
}

function buildVariant(spec: VariantSpec): VariantDef {
  const gridSize = spec.rowRanges.length;
  const cellToHole: number[] = new Array<number>(gridSize * gridSize).fill(-1);
  const positions: HolePos[] = [];
  spec.rowRanges.forEach((range, row) => {
    if (!range) return;
    for (let col = range[0]; col <= range[1]; col += 1) {
      cellToHole[row * gridSize + col] = positions.length;
      positions.push({ row, col });
    }
  });
  const holes = positions.length;
  const holeAt = (row: number, col: number): number => {
    if (row < 0 || col < 0 || row >= gridSize || col >= gridSize) return -1;
    return cellToHole[row * gridSize + col] ?? -1;
  };
  const dirs: readonly (readonly [number, number])[] = [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ];
  const moves: Move[] = [];
  for (let from = 0; from < holes; from += 1) {
    const p = positions[from]!;
    for (const [dr, dc] of dirs) {
      const over = holeAt(p.row + dr, p.col + dc);
      const to = holeAt(p.row + 2 * dr, p.col + 2 * dc);
      if (over >= 0 && to >= 0) moves.push({ from, over, to });
    }
  }
  const mid = Math.floor(gridSize / 2);
  const center = holeAt(mid, mid);
  if (center < 0) throw new Error(`Variant ${spec.id} has no center hole`);
  const startHole = holeAt(spec.start[0], spec.start[1]);
  if (startHole < 0) throw new Error(`Variant ${spec.id} has invalid start hole`);
  const preferredFinal = spec.preferredFinal
    ? holeAt(spec.preferredFinal[0], spec.preferredFinal[1])
    : -1;
  const classes = positions.map((p) => cellClassOf(p.row, p.col));
  const bitMoves: BitMove[] = moves.map((move) => {
    const f = bitMasks([move.from]);
    const o = bitMasks([move.over]);
    const t = bitMasks([move.to]);
    return {
      move,
      fLo: f.lo,
      fHi: f.hi,
      oLo: o.lo,
      oHi: o.hi,
      tLo: t.lo,
      tHi: t.hi,
      maskLo: (f.lo | o.lo | t.lo) >>> 0,
      maskHi: (f.hi | o.hi | t.hi) >>> 0,
    };
  });
  return {
    id: spec.id,
    name: spec.name,
    badge: spec.badge,
    level: spec.level,
    blurb: spec.blurb,
    startLabel: spec.startLabel,
    gridSize,
    holes,
    pegs: holes - 1,
    par: spec.par,
    center,
    startHole,
    preferredFinal: preferredFinal >= 0 ? preferredFinal : null,
    positions,
    cellToHole,
    moves,
    classes,
    bitMoves,
  };
}

const VARIANT_LIST: readonly VariantDef[] = [
  buildVariant({
    id: 'english',
    name: '英式十字',
    badge: '33 孔',
    level: '标准',
    blurb: '经典十字棋盘，中心空；可消到只剩 1 枚并居中完美收官。',
    startLabel: '中心空',
    rowRanges: [
      [2, 4],
      [2, 4],
      [0, 6],
      [0, 6],
      [0, 6],
      [2, 4],
      [2, 4],
    ],
    start: [3, 3],
    par: 1,
    preferredFinal: [3, 3],
  }),
  buildVariant({
    id: 'european',
    name: '欧式星阶',
    badge: '37 孔',
    level: '进阶',
    blurb: '四角阶梯收边的 37 孔棋盘；位置类不变量证明无法剩 1 枚，极限是 2 枚。',
    startLabel: '中心空',
    rowRanges: [
      [2, 4],
      [1, 5],
      [0, 6],
      [0, 6],
      [0, 6],
      [1, 5],
      [2, 4],
    ],
    start: [3, 3],
    par: 2,
    preferredFinal: null,
  }),
  buildVariant({
    id: 'french',
    name: '法式宽臂',
    badge: '45 孔',
    level: '大师',
    blurb: '9×9 削去四角 3×3 的宽臂大棋盘，44 枚棋子；上臂中孔起手，可消至 1 枚。',
    startLabel: '上臂中孔空',
    rowRanges: [
      [3, 5],
      [3, 5],
      [3, 5],
      [0, 8],
      [0, 8],
      [0, 8],
      [3, 5],
      [3, 5],
      [3, 5],
    ],
    start: [2, 4],
    par: 1,
    preferredFinal: null,
  }),
];

export const VARIANTS: readonly VariantDef[] = VARIANT_LIST;

const VARIANT_MAP: ReadonlyMap<VariantId, VariantDef> = new Map(
  VARIANT_LIST.map((variant) => [variant.id, variant]),
);

export function isVariantId(value: unknown): value is VariantId {
  return value === 'english' || value === 'european' || value === 'french';
}

export function sanitizeVariant(value: unknown): VariantId {
  return isVariantId(value) ? value : DEFAULT_VARIANT;
}

export function getVariant(id: VariantId): VariantDef {
  const variant = VARIANT_MAP.get(id);
  if (!variant) throw new RangeError(`Unknown variant: ${String(id)}`);
  return variant;
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatCoord(variantId: VariantId, hole: number): string {
  const variant = getVariant(variantId);
  const pos = variant.positions[hole];
  if (!pos) return '?';
  return `(${pos.row + 1},${pos.col + 1})`;
}

export function describeMove(variantId: VariantId, move: Move): string {
  return `${formatCoord(variantId, move.from)}→${formatCoord(variantId, move.to)}`;
}

// ---------------------------------------------------------------------------
// 盘面与跳跃（纯函数）
// ---------------------------------------------------------------------------

export function countPegs(pegs: readonly boolean[]): number {
  let count = 0;
  for (const peg of pegs) if (peg) count += 1;
  return count;
}

export function createInitialPegs(variantId: VariantId): boolean[] {
  const variant = getVariant(variantId);
  const pegs = new Array<boolean>(variant.holes).fill(true);
  pegs[variant.startHole] = false;
  return pegs;
}

export function isValidPegs(variantId: VariantId, value: unknown): value is boolean[] {
  const variant = getVariant(variantId);
  if (!Array.isArray(value) || value.length !== variant.holes) return false;
  for (let i = 0; i < variant.holes; i += 1) {
    if (typeof value[i] !== 'boolean') return false;
  }
  return true;
}

function assertPegs(variant: VariantDef, pegs: readonly boolean[]): void {
  if (!Array.isArray(pegs) || pegs.length !== variant.holes) {
    throw new RangeError('Invalid pegs');
  }
  for (let i = 0; i < variant.holes; i += 1) {
    if (typeof pegs[i] !== 'boolean') throw new RangeError('Invalid pegs');
  }
}

export function isLegalMove(variantId: VariantId, pegs: readonly boolean[], move: Move): boolean {
  const variant = getVariant(variantId);
  if (!move || typeof move !== 'object') return false;
  const { from, over, to } = move;
  if (![from, over, to].every((v) => Number.isInteger(v) && v >= 0 && v < variant.holes)) {
    return false;
  }
  if (from === over || over === to || from === to) return false;
  const posF = variant.positions[from]!;
  const posO = variant.positions[over]!;
  const posT = variant.positions[to]!;
  const sameRow = posF.row === posT.row && posF.col === posT.col + 2;
  const sameCol = posF.col === posT.col && posF.row === posT.row + 2;
  const mirroredRow = posF.row === posT.row && posF.col + 2 === posT.col;
  const mirroredCol = posF.col === posT.col && posF.row + 2 === posT.row;
  if (!sameRow && !sameCol && !mirroredRow && !mirroredCol) return false;
  if (posO.row !== (posF.row + posT.row) / 2 || posO.col !== (posF.col + posT.col) / 2) {
    return false;
  }
  return pegs[from] === true && pegs[over] === true && pegs[to] === false;
}

export function legalMoves(variantId: VariantId, pegs: readonly boolean[]): Move[] {
  const variant = getVariant(variantId);
  assertPegs(variant, pegs);
  const out: Move[] = [];
  for (const move of variant.moves) {
    if (pegs[move.from] && pegs[move.over] && !pegs[move.to]) {
      out.push({ from: move.from, over: move.over, to: move.to });
    }
  }
  return out;
}

export function movesFrom(variantId: VariantId, pegs: readonly boolean[], hole: number): Move[] {
  return legalMoves(variantId, pegs).filter((move) => move.from === hole);
}

export function movesTo(variantId: VariantId, pegs: readonly boolean[], hole: number): Move[] {
  return legalMoves(variantId, pegs).filter((move) => move.to === hole);
}

/** 应用一步跳跃（纯函数，不修改入参）；非法时抛出 RangeError。 */
export function applyMove(variantId: VariantId, pegs: readonly boolean[], move: Move): boolean[] {
  const variant = getVariant(variantId);
  assertPegs(variant, pegs);
  if (!isLegalMove(variantId, pegs, move)) throw new RangeError('Illegal move');
  const next = pegs.slice();
  next[move.from] = false;
  next[move.over] = false;
  next[move.to] = true;
  return next;
}

/** 依次应用一串跳跃（纯函数）；任何一步非法都会抛出 RangeError。 */
export function applyMoves(
  variantId: VariantId,
  pegs: readonly boolean[],
  moves: readonly Move[],
): boolean[] {
  let current = pegs.slice();
  for (const move of moves) current = applyMove(variantId, current, move);
  return current;
}

export interface SimulationResult {
  pegs: boolean[];
  remaining: number;
  finalHole: number | null;
}

/** 模拟一串跳跃；任何一步非法或格式错误时返回 null（不抛错）。 */
export function simulateMoves(
  variantId: VariantId,
  pegs: readonly boolean[],
  moves: readonly unknown[],
): SimulationResult | null {
  if (!isValidPegs(variantId, pegs) || !Array.isArray(moves)) return null;
  let current = pegs.slice();
  for (const raw of moves) {
    if (!raw || typeof raw !== 'object') return null;
    const m = raw as Record<string, unknown>;
    const move: Move = { from: m.from as number, over: m.over as number, to: m.to as number };
    if (!isLegalMove(variantId, current, move)) return null;
    current = applyMove(variantId, current, move);
  }
  const remaining = countPegs(current);
  const finalHole = remaining === 1 ? current.indexOf(true) : null;
  return { pegs: current, remaining, finalHole };
}

/** 局面的位置类（4 位不变量）：所有占用孔位的位置类异或和。 */
export function positionClass(variantId: VariantId, pegs: readonly boolean[]): number {
  const variant = getVariant(variantId);
  assertPegs(variant, pegs);
  let bits = 0;
  for (let i = 0; i < variant.holes; i += 1) {
    if (pegs[i]) bits ^= variant.classes[i]!;
  }
  return bits;
}

export function holeClass(variantId: VariantId, hole: number): number {
  const variant = getVariant(variantId);
  if (!Number.isInteger(hole) || hole < 0 || hole >= variant.holes) return -1;
  return variant.classes[hole]!;
}

/** 只靠位置类不变量就能判定「可能作为最后一枚棋子」的孔位列表。为空即证明无法消到 1 枚。 */
export function finalCandidates(variantId: VariantId, pegs: readonly boolean[]): number[] {
  const variant = getVariant(variantId);
  const target = positionClass(variantId, pegs);
  const out: number[] = [];
  for (let i = 0; i < variant.holes; i += 1) {
    if (variant.classes[i] === target) out.push(i);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 求解器：位棋盘 + 逆向残局库（≤ 8 枚精确）+ 确定性定向束搜索
// ---------------------------------------------------------------------------

interface BitState {
  readonly lo: number;
  readonly hi: number;
}

const STATE_KEY_STRIDE = 8192;

function stateKey(lo: number, hi: number): number {
  return lo * STATE_KEY_STRIDE + hi;
}

function encodePegs(variant: VariantDef, pegs: readonly boolean[]): BitState {
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < variant.holes; i += 1) {
    if (!pegs[i]) continue;
    if (i < 32) lo |= (1 << i) >>> 0;
    else hi |= (1 << (i - 32)) >>> 0;
  }
  return { lo: lo >>> 0, hi: hi >>> 0 };
}

function popcount32(value: number): number {
  let x = value >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function popcountState(lo: number, hi: number): number {
  return popcount32(lo) + popcount32(hi);
}

function xorMove(lo: number, hi: number, move: Move): BitState {
  let nlo = lo;
  let nhi = hi;
  for (const hole of [move.from, move.over, move.to]) {
    if (hole < 32) nlo = (nlo ^ ((1 << hole) >>> 0)) >>> 0;
    else nhi = (nhi ^ ((1 << (hole - 32)) >>> 0)) >>> 0;
  }
  return { lo: nlo, hi: nhi };
}

/** 当前位状态的合法跳跃数（束搜索的启发式评分）。 */
function mobility(bitMoves: readonly BitMove[], lo: number, hi: number): number {
  let count = 0;
  for (let i = 0; i < bitMoves.length; i += 1) {
    const m = bitMoves[i]!;
    if (((lo & m.fLo) | (hi & m.fHi)) === 0) continue;
    if (((lo & m.oLo) | (hi & m.oHi)) === 0) continue;
    if (((lo & m.tLo) | (hi & m.tHi)) !== 0) continue;
    count += 1;
  }
  return count;
}

export type SolveReason = 'solved' | 'impossible' | 'exhausted' | 'budget';

export interface SolveOptions {
  /** 目标剩余棋子数，默认取变体的 par。 */
  targetRemaining?: number;
  /** 束搜索宽度（每层保留的局面数）。 */
  width?: number;
  /** 生成的合法后继局面数上限（确定性的工作量预算）。 */
  budget?: number;
  /** 逆向残局库覆盖的最大棋子数。 */
  maxEndgamePegs?: number;
}

export interface SolveResult {
  solved: boolean;
  targetRemaining: number;
  /** 求解成功时为完整走法序列；未成功时为「走到当前最佳局面」的合法前缀。 */
  moves: Move[];
  /** 走完 moves 后剩余的棋子数。 */
  remaining: number;
  /** 本次求解生成的合法后继局面数（工作量度量）。 */
  generated: number;
  reason: SolveReason;
}

export const DEFAULT_BEAM_WIDTH = 240;
export const DEFAULT_SOLVE_BUDGET = 320_000;
export const DEFAULT_HINT_WIDTHS: readonly number[] = [120, 240, 480];
const MAX_BEAM_WIDTH = 4000;
const MAX_SOLVE_BUDGET = 4_000_000;

interface EndgameEntry {
  readonly lo: number;
  readonly hi: number;
  readonly layer: number;
  readonly moveIndex: number;
  readonly prevKey: number;
}

interface EndgameStore {
  readonly table: Map<number, EndgameEntry>;
  readonly limit: number;
}

interface BeamNode {
  readonly lo: number;
  readonly hi: number;
  readonly parent: number;
  readonly moveIndex: number;
  score: number;
}

const endgameStores = new Map<string, EndgameStore>();
const hintCache = new Map<string, Move[]>();
const HINT_CACHE_LIMIT = 4096;

function sanitizeInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const v = Math.trunc(value);
  return Math.min(max, Math.max(min, v));
}

function encodeHole(hole: number): BitState {
  if (hole < 32) return { lo: (1 << hole) >>> 0, hi: 0 };
  return { lo: 0, hi: (1 << (hole - 32)) >>> 0 };
}

function buildEndgameStore(
  variant: VariantDef,
  finals: readonly number[],
  limit: number,
): EndgameStore {
  const storeKey = `${variant.id}|${limit}|${finals.join(',')}`;
  const existing = endgameStores.get(storeKey);
  if (existing) return existing;
  const table = new Map<number, EndgameEntry>();
  let currentKeys: number[] = [];
  for (const hole of finals) {
    const b = encodeHole(hole);
    const key = stateKey(b.lo, b.hi);
    if (table.has(key)) continue;
    table.set(key, { lo: b.lo, hi: b.hi, layer: 1, moveIndex: -1, prevKey: -1 });
    currentKeys.push(key);
  }
  const bitMoves = variant.bitMoves;
  for (let pegs = 1; pegs < limit; pegs += 1) {
    const nextKeys: number[] = [];
    for (const key of currentKeys) {
      const entry = table.get(key)!;
      const { lo, hi } = entry;
      for (let mi = 0; mi < bitMoves.length; mi += 1) {
        const m = bitMoves[mi]!;
        // 正向跳跃 from + over → to 的逆操作：to 有子、from 与 over 为空。
        if (((lo & m.tLo) | (hi & m.tHi)) === 0) continue;
        if (((lo & m.fLo) | (hi & m.fHi)) !== 0) continue;
        if (((lo & m.oLo) | (hi & m.oHi)) !== 0) continue;
        const nlo = (lo ^ m.maskLo) >>> 0;
        const nhi = (hi ^ m.maskHi) >>> 0;
        const nkey = stateKey(nlo, nhi);
        if (table.has(nkey)) continue;
        table.set(nkey, { lo: nlo, hi: nhi, layer: pegs + 1, moveIndex: mi, prevKey: key });
        nextKeys.push(nkey);
      }
    }
    currentKeys = nextKeys;
  }
  const store: EndgameStore = { table, limit };
  endgameStores.set(storeKey, store);
  return store;
}

function tailMoves(variant: VariantDef, store: EndgameStore, key: number): Move[] {
  const out: Move[] = [];
  let current = key;
  let guard = 0;
  while (guard <= variant.holes) {
    guard += 1;
    const entry = store.table.get(current);
    if (!entry || entry.moveIndex < 0) break;
    const m = variant.bitMoves[entry.moveIndex]!.move;
    out.push({ from: m.from, over: m.over, to: m.to });
    current = entry.prevKey;
  }
  return out;
}

function reconstructPath(
  layers: readonly (readonly BeamNode[])[],
  bitMoves: readonly BitMove[],
  layerIndex: number,
  nodeIndex: number,
): Move[] {
  const out: Move[] = [];
  let li = layerIndex;
  let ni = nodeIndex;
  while (li > 0) {
    const node = layers[li]![ni]!;
    const m = bitMoves[node.moveIndex]!.move;
    out.push({ from: m.from, over: m.over, to: m.to });
    ni = node.parent;
    li -= 1;
  }
  out.reverse();
  return out;
}

/**
 * 从给定局面求解到目标剩余棋子数（纯函数、确定性）：
 * - 目标 1 枚时优先使用逆向残局库（≤ maxEndgamePegs 枚时查表即精确结论；束搜索只需走到残局库入口）；
 * - 目标 ≥ 2 枚时直接以「下一步棋子数 === 目标」为终点；
 * - 找不到时返回已探索到的最佳前缀（合法走法），供提示降级使用。
 */
export function solveFrom(
  variantId: VariantId,
  pegs: readonly boolean[],
  options: SolveOptions = {},
): SolveResult {
  const variant = getVariant(variantId);
  assertPegs(variant, pegs);
  const startPegs = countPegs(pegs);
  const defaultTarget = variant.par;
  const target = sanitizeInt(
    options.targetRemaining ?? defaultTarget,
    defaultTarget,
    1,
    Math.max(1, startPegs),
  );
  if (startPegs <= target) {
    return {
      solved: true,
      targetRemaining: target,
      moves: [],
      remaining: startPegs,
      generated: 0,
      reason: 'solved',
    };
  }
  const width = sanitizeInt(options.width, DEFAULT_BEAM_WIDTH, 1, MAX_BEAM_WIDTH);
  const budget = sanitizeInt(options.budget, DEFAULT_SOLVE_BUDGET, 1, MAX_SOLVE_BUDGET);
  const limit = sanitizeInt(options.maxEndgamePegs, ENDGAME_PEGS, 2, ENDGAME_PEGS);
  const bitMoves = variant.bitMoves;
  const start = encodePegs(variant, pegs);

  let store: EndgameStore | null = null;
  if (target === 1) {
    const classBits = positionClass(variantId, pegs);
    let finals: number[] = [];
    for (let i = 0; i < variant.holes; i += 1) {
      if (variant.classes[i] === classBits) finals.push(i);
    }
    if (finals.length === 0) {
      return {
        solved: false,
        targetRemaining: 1,
        moves: [],
        remaining: startPegs,
        generated: 0,
        reason: 'impossible',
      };
    }
    if (variant.preferredFinal !== null && variant.classes[variant.preferredFinal] === classBits) {
      finals = [variant.preferredFinal];
    }
    store = buildEndgameStore(variant, finals, limit);
    if (startPegs <= limit) {
      // 残局库在 ≤ limit 枚以内是穷举的：查表结果精确（有解 / 无解）。
      const startKey = stateKey(start.lo, start.hi);
      if (store.table.has(startKey)) {
        return {
          solved: true,
          targetRemaining: 1,
          moves: tailMoves(variant, store, startKey),
          remaining: 1,
          generated: 0,
          reason: 'solved',
        };
      }
      return {
        solved: false,
        targetRemaining: 1,
        moves: [],
        remaining: startPegs,
        generated: 0,
        reason: 'impossible',
      };
    }
  }

  const layers: BeamNode[][] = [
    [{ lo: start.lo, hi: start.hi, parent: -1, moveIndex: -1, score: 0 }],
  ];
  let cur = layers[0]!;
  let pegCount = startPegs;
  let generated = 0;

  const fail = (reason: SolveReason, layerIndex: number): SolveResult => {
    const layer = layers[layerIndex]!;
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < layer.length; i += 1) {
      const node = layer[i]!;
      const score = mobility(bitMoves, node.lo, node.hi);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return {
      solved: false,
      targetRemaining: target,
      moves: reconstructPath(layers, bitMoves, layerIndex, bestIdx),
      remaining: startPegs - layerIndex,
      generated,
      reason,
    };
  };

  while (pegCount > target) {
    const nextPegs = pegCount - 1;
    const useTable = store !== null;
    const nextMap = new Map<number, BeamNode>();
    let found: { ci: number; mi: number; tailKey: number | null } | null = null;
    for (let ci = 0; ci < cur.length && !found; ci += 1) {
      if (generated >= budget) return fail('budget', layers.length - 1);
      const st = cur[ci]!;
      for (let mi = 0; mi < bitMoves.length; mi += 1) {
        const m = bitMoves[mi]!;
        if (((st.lo & m.fLo) | (st.hi & m.fHi)) === 0) continue;
        if (((st.lo & m.oLo) | (st.hi & m.oHi)) === 0) continue;
        if (((st.lo & m.tLo) | (st.hi & m.tHi)) !== 0) continue;
        generated += 1;
        if (generated > budget) return fail('budget', layers.length - 1);
        const nlo = (st.lo ^ m.maskLo) >>> 0;
        const nhi = (st.hi ^ m.maskHi) >>> 0;
        if (nextPegs === target) {
          found = { ci, mi, tailKey: null };
          break;
        }
        if (useTable && nextPegs <= limit) {
          const key = stateKey(nlo, nhi);
          const entry = store!.table.get(key);
          if (entry && entry.layer === nextPegs) {
            found = { ci, mi, tailKey: key };
            break;
          }
          continue;
        }
        const key = stateKey(nlo, nhi);
        if (!nextMap.has(key)) {
          nextMap.set(key, { lo: nlo, hi: nhi, parent: ci, moveIndex: mi, score: 0 });
        }
      }
    }
    if (found) {
      const moves = reconstructPath(layers, bitMoves, layers.length - 1, found.ci);
      const chosen = bitMoves[found.mi]!.move;
      moves.push({ from: chosen.from, over: chosen.over, to: chosen.to });
      if (found.tailKey !== null && store) {
        moves.push(...tailMoves(variant, store, found.tailKey));
      }
      return {
        solved: true,
        targetRemaining: target,
        moves,
        remaining: target,
        generated,
        reason: 'solved',
      };
    }
    if (nextPegs === target || (useTable && nextPegs <= limit) || nextMap.size === 0) {
      return fail('exhausted', layers.length - 1);
    }
    let nodes = Array.from(nextMap.values());
    if (nodes.length > width) {
      for (const node of nodes) node.score = mobility(bitMoves, node.lo, node.hi);
      nodes.sort((a, b) => b.score - a.score);
      nodes = nodes.slice(0, width);
    }
    layers.push(nodes);
    cur = nodes;
    pegCount = nextPegs;
  }
  return fail('exhausted', layers.length - 1);
}

// ---------------------------------------------------------------------------
// 提示：多档宽度递进求解 + 沿解缓存 + 无法求解时的最优前缀建议
// ---------------------------------------------------------------------------

export interface HintOptions {
  widths?: readonly number[];
  totalBudget?: number;
  maxEndgamePegs?: number;
}

export interface HintResult {
  /** solution = 走向目标解的完整路线；suggestion = 未找到完整解时的最佳前缀建议；none = 无棋可走。 */
  kind: 'solution' | 'suggestion' | 'none';
  /** 建议的第一步（高亮用）；none 时为 null。 */
  move: Move | null;
  targetRemaining: number;
  /** solution 为完整解；suggestion 为合法前缀。 */
  line: Move[];
  predictedRemaining: number;
  predictedFinalHole: number | null;
  /** 解是否恰好收束到棋盘中心。 */
  centerPerfect: boolean;
  generated: number;
  reason: SolveReason;
}

function setHintCache(key: string, line: Move[]): void {
  if (hintCache.has(key)) hintCache.delete(key);
  hintCache.set(key, line);
  while (hintCache.size > HINT_CACHE_LIMIT) {
    const first = hintCache.keys().next();
    if (first.done) break;
    hintCache.delete(first.value);
  }
}

function populateHintCache(
  variant: VariantDef,
  start: BitState,
  target: number,
  line: readonly Move[],
  limit: number,
): void {
  let lo = start.lo;
  let hi = start.hi;
  const baseKey = `${variant.id}|${target}|`;
  for (let i = 0; i < line.length; i += 1) {
    if (popcountState(lo, hi) <= limit) break;
    const key = baseKey + stateKey(lo, hi);
    if (!hintCache.has(key)) {
      setHintCache(
        key,
        line.slice(i).map((m) => ({ from: m.from, over: m.over, to: m.to })),
      );
    }
    const next = xorMove(lo, hi, line[i]!);
    lo = next.lo;
    hi = next.hi;
  }
}

function buildHintFromLine(
  variant: VariantDef,
  pegs: readonly boolean[],
  target: number,
  line: readonly Move[],
  generated: number,
  reason: SolveReason,
  forceSuggestion = false,
): HintResult {
  const copy = line.map((m) => ({ from: m.from, over: m.over, to: m.to }));
  const sim = simulateMoves(variant.id, pegs, copy);
  const predictedRemaining = sim ? sim.remaining : countPegs(pegs);
  const predictedFinalHole = sim ? sim.finalHole : null;
  const centerPerfect = sim !== null && sim.remaining === 1 && sim.finalHole === variant.center;
  const isSolution = !forceSuggestion && sim !== null && sim.remaining <= target;
  return {
    kind: copy.length === 0 ? 'none' : isSolution ? 'solution' : 'suggestion',
    move: copy[0] ?? null,
    targetRemaining: target,
    line: copy,
    predictedRemaining,
    predictedFinalHole,
    centerPerfect,
    generated,
    reason: isSolution ? 'solved' : reason,
  };
}

/**
 * 纯函数提示：优先从缓存取完整解；否则按宽度档位递进束搜索。
 * 目标为变体的 par；若位置类证明 1 枚不可能则给出走向 2 枚的建议。
 */
export function findHint(
  variantId: VariantId,
  pegs: readonly boolean[],
  options: HintOptions = {},
): HintResult {
  const variant = getVariant(variantId);
  assertPegs(variant, pegs);
  const remaining0 = countPegs(pegs);
  const target = variant.par;
  const none = (reason: SolveReason): HintResult => ({
    kind: 'none',
    move: null,
    targetRemaining: target,
    line: [],
    predictedRemaining: remaining0,
    predictedFinalHole: remaining0 === 1 ? pegs.indexOf(true) : null,
    centerPerfect: false,
    generated: 0,
    reason,
  });
  if (remaining0 <= 1) return none('exhausted');
  if (legalMoves(variantId, pegs).length === 0) return none('exhausted');

  const encoded = encodePegs(variant, pegs);
  const cacheBase = `${variant.id}|${target}|`;
  const cached = hintCache.get(cacheBase + stateKey(encoded.lo, encoded.hi));
  if (cached && cached.length > 0) {
    return buildHintFromLine(variant, pegs, target, cached, 0, 'solved');
  }

  const widths = options.widths && options.widths.length > 0 ? options.widths : DEFAULT_HINT_WIDTHS;
  const totalBudget = sanitizeInt(options.totalBudget, DEFAULT_SOLVE_BUDGET, 1, MAX_SOLVE_BUDGET);
  const limit = sanitizeInt(options.maxEndgamePegs, ENDGAME_PEGS, 2, ENDGAME_PEGS);
  let generated = 0;
  let bestFail: SolveResult | null = null;

  for (const rawWidth of widths) {
    const width = sanitizeInt(rawWidth, DEFAULT_BEAM_WIDTH, 1, MAX_BEAM_WIDTH);
    const remainingBudget = totalBudget - generated;
    if (remainingBudget <= 0) break;
    const result = solveFrom(variantId, pegs, {
      targetRemaining: target,
      width,
      budget: remainingBudget,
      maxEndgamePegs: limit,
    });
    generated += result.generated;
    if (result.solved) {
      populateHintCache(variant, encoded, target, result.moves, limit);
      return buildHintFromLine(variant, pegs, target, result.moves, generated, 'solved');
    }
    if (result.reason === 'impossible') {
      // 位置类 / 残局库已证明无法消到目标：退而求其次，搜索走向 2 枚的建议路线。
      if (target < 2) {
        const alt = solveFrom(variantId, pegs, {
          targetRemaining: 2,
          width,
          budget: Math.max(1, totalBudget - generated),
          maxEndgamePegs: limit,
        });
        generated += alt.generated;
        if (alt.moves.length > 0) {
          return buildHintFromLine(variant, pegs, target, alt.moves, generated, alt.reason, true);
        }
      }
      return none('impossible');
    }
    if (
      !bestFail ||
      result.remaining < bestFail.remaining ||
      (result.remaining === bestFail.remaining && result.moves.length > bestFail.moves.length)
    ) {
      bestFail = result;
    }
  }

  if (bestFail && bestFail.moves.length > 0) {
    return buildHintFromLine(
      variant,
      pegs,
      target,
      bestFail.moves,
      generated,
      bestFail.reason,
      true,
    );
  }
  return none(bestFail ? bestFail.reason : 'budget');
}

// ---------------------------------------------------------------------------
// 评级、设置、最佳纪录与进度清洗
// ---------------------------------------------------------------------------

export interface Grade {
  readonly id: GradeId;
  readonly label: string;
  readonly title: string;
  readonly blurb: string;
  /** 1（学徒）–5（天才），用于结算配色。 */
  readonly tier: number;
}

export function gradeFor(
  variantId: VariantId,
  remaining: number,
  finalHole: number | null = null,
): Grade {
  const variant = getVariant(variantId);
  const r = Math.max(1, Math.trunc(Number.isFinite(remaining) ? remaining : variant.pegs));
  const par = variant.par;
  if (r <= par) {
    if (par >= 2) {
      return {
        id: 'genius',
        label: '天才',
        title: '极限双星',
        blurb: `消到理论最少的 ${par} 枚，已无可超越`,
        tier: 5,
      };
    }
    if (variant.preferredFinal === null) {
      return {
        id: 'genius',
        label: '天才',
        title: '孤星独存',
        blurb: '只剩 1 枚，已达理论极限',
        tier: 5,
      };
    }
    if (finalHole === variant.preferredFinal) {
      return {
        id: 'genius',
        label: '天才',
        title: '居中完美',
        blurb: '一子独留天元，完美收官',
        tier: 5,
      };
    }
    return {
      id: 'master',
      label: '大师',
      title: '一子独存',
      blurb: '只剩 1 枚，距居中完美仅一步之遥',
      tier: 4,
    };
  }
  if (r === par + 1) {
    return {
      id: 'expert',
      label: '高手',
      title: r === 2 ? '双星留盘' : '只差一步',
      blurb: '离最少剩余只差一步',
      tier: 3,
    };
  }
  if (r === par + 2) {
    return {
      id: 'skilled',
      label: '熟练',
      title: r === 3 ? '三子成局' : '渐入佳境',
      blurb: '再精进一步就能跻身高手',
      tier: 3,
    };
  }
  if (r <= par + 4) {
    return {
      id: 'adept',
      label: '进阶',
      title: '稳步收束',
      blurb: '棋局已收束，还能更少',
      tier: 2,
    };
  }
  return {
    id: 'novice',
    label: '学徒',
    title: '继续磨练',
    blurb: '多留意边缘与角落的棋子，再来一局',
    tier: 1,
  };
}

export interface PegSolitaireSettings {
  readonly showMoves: boolean;
}

export const DEFAULT_SETTINGS: PegSolitaireSettings = { showMoves: true };

export function sanitizeSettings(value: unknown): PegSolitaireSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const raw = value as Record<string, unknown>;
  return {
    showMoves: typeof raw.showMoves === 'boolean' ? raw.showMoves : DEFAULT_SETTINGS.showMoves,
  };
}

export interface BestRecord {
  readonly bestRemaining: number;
  readonly bestTimeMs: number;
  readonly bestMoves: number;
  readonly plays: number;
  readonly perfects: number;
}

export type BestRecords = Partial<Record<VariantId, BestRecord>>;

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: BestRecords = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const raw = value as Record<string, unknown>;
  for (const id of VARIANT_IDS) {
    const variant = getVariant(id);
    const entry = raw[id];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const { bestRemaining, bestTimeMs, bestMoves, plays, perfects } = e;
    if (!isIntInRange(bestRemaining, 1, variant.pegs)) continue;
    if (
      typeof bestTimeMs !== 'number' ||
      !Number.isFinite(bestTimeMs) ||
      bestTimeMs < 0 ||
      bestTimeMs > MAX_ELAPSED_MS
    ) {
      continue;
    }
    if (!isIntInRange(bestMoves, 0, variant.pegs)) continue;
    if (bestMoves !== variant.pegs - bestRemaining) continue;
    if (!isIntInRange(plays, 1, MAX_PLAYS)) continue;
    if (!isIntInRange(perfects, 0, plays)) continue;
    result[id] = {
      bestRemaining,
      bestTimeMs: Math.floor(bestTimeMs),
      bestMoves,
      plays,
      perfects,
    };
  }
  return result;
}

export interface RunSummary {
  remaining: number;
  timeMs: number;
  gradeId: GradeId;
}

export interface RecordEvaluation {
  records: BestRecords;
  record: BestRecord;
  /** 是否刷新了该变体的最佳纪录（首次完成也算）。 */
  isNew: boolean;
  newRemaining: boolean;
  newTime: boolean;
  first: boolean;
}

export function evaluateRecord(
  records: BestRecords,
  variantId: VariantId,
  outcome: RunSummary,
): RecordEvaluation {
  const variant = getVariant(variantId);
  const safeRemaining = Math.min(
    variant.pegs,
    Math.max(1, Math.trunc(Number.isFinite(outcome.remaining) ? outcome.remaining : variant.pegs)),
  );
  const safeTime = Number.isFinite(outcome.timeMs) ? Math.max(0, Math.floor(outcome.timeMs)) : 0;
  const safeMoves = variant.pegs - safeRemaining;
  const perfect = outcome.gradeId === 'genius' ? 1 : 0;
  const prev = records[variantId];
  let record: BestRecord;
  let newRemaining = false;
  let newTime = false;
  let first = false;
  if (!prev) {
    first = true;
    newRemaining = true;
    newTime = true;
    record = {
      bestRemaining: safeRemaining,
      bestTimeMs: safeTime,
      bestMoves: safeMoves,
      plays: 1,
      perfects: perfect,
    };
  } else if (safeRemaining < prev.bestRemaining) {
    newRemaining = true;
    newTime = true;
    record = {
      bestRemaining: safeRemaining,
      bestTimeMs: safeTime,
      bestMoves: safeMoves,
      plays: Math.min(MAX_PLAYS, prev.plays + 1),
      perfects: prev.perfects + perfect,
    };
  } else if (safeRemaining === prev.bestRemaining && safeTime < prev.bestTimeMs) {
    newTime = true;
    record = {
      ...prev,
      bestTimeMs: safeTime,
      bestMoves: safeMoves,
      plays: Math.min(MAX_PLAYS, prev.plays + 1),
      perfects: prev.perfects + perfect,
    };
  } else {
    record = {
      ...prev,
      plays: Math.min(MAX_PLAYS, prev.plays + 1),
      perfects: prev.perfects + perfect,
    };
  }
  const nextRecords: BestRecords = { ...records, [variantId]: record };
  return {
    records: nextRecords,
    record,
    isNew: first || newRemaining || newTime,
    newRemaining,
    newTime,
    first,
  };
}

export interface SavedProgress {
  version: 1;
  variant: VariantId;
  startHole: number;
  moves: [number, number, number][];
  elapsedMs: number;
  hintsUsed: number;
  started: boolean;
}

/** 清洗持久化进度：任何字段损坏、走法非法或已到终局都返回 null。 */
export function sanitizeProgress(value: unknown): SavedProgress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) return null;
  if (!isVariantId(raw.variant)) return null;
  const variant = getVariant(raw.variant);
  if (raw.startHole !== variant.startHole) return null;
  if (!Array.isArray(raw.moves)) return null;
  if (raw.moves.length > variant.pegs) return null;
  const moves: [number, number, number][] = [];
  let pegs = createInitialPegs(variant.id);
  for (const item of raw.moves) {
    if (!Array.isArray(item) || item.length !== 3) return null;
    const [from, over, to] = item as unknown[];
    if (
      typeof from !== 'number' ||
      typeof over !== 'number' ||
      typeof to !== 'number' ||
      !Number.isInteger(from) ||
      !Number.isInteger(over) ||
      !Number.isInteger(to)
    ) {
      return null;
    }
    const move: Move = { from, over, to };
    if (!isLegalMove(variant.id, pegs, move)) return null;
    pegs = applyMove(variant.id, pegs, move);
    moves.push([from, over, to]);
  }
  if (countPegs(pegs) <= 1 || legalMoves(variant.id, pegs).length === 0) return null;
  const { elapsedMs, hintsUsed, started } = raw;
  if (
    typeof elapsedMs !== 'number' ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs > MAX_ELAPSED_MS
  ) {
    return null;
  }
  if (!isIntInRange(hintsUsed, 0, MAX_HINTS)) return null;
  if (typeof started !== 'boolean') return null;
  return {
    version: 1,
    variant: variant.id,
    startHole: variant.startHole,
    moves,
    elapsedMs: Math.floor(elapsedMs),
    hintsUsed,
    started,
  };
}

// ---------------------------------------------------------------------------
// 状态机
// ---------------------------------------------------------------------------

export interface JumpInfo {
  move: Move;
  remaining: number;
  status: GameStatus;
  terminalReason: TerminalReason | null;
  finalHole: number | null;
  grade: Grade | null;
  steps: number;
}

export type ClickOutcome =
  | { kind: 'ignored' }
  | { kind: 'deselected' }
  | { kind: 'selected'; hole: number; targets: number[]; auto: boolean }
  | ({ kind: 'jumped'; direct: boolean } & JumpInfo)
  | { kind: 'invalid'; reason: InvalidReason; hole: number };

/**
 * 独立钻石棋状态机：单步计步；点击选中 / 跳跃、光标键盘、提示、撤销、重置、暂停计时、
 * 终局评级与进度恢复。所有时间相关方法接收调用方传入的 now（毫秒），便于确定性与暂停冻结。
 */
export class PegSolitaireEngine {
  readonly variant: VariantDef;
  readonly variantId: VariantId;
  pegs: boolean[];
  steps = 0;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  selected: number | null = null;
  cursor: number;
  hintMove: Move | null = null;

  private history: Move[] = [];
  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private hasStarted = false;
  private pausedFlag = false;

  constructor(variantId: VariantId = DEFAULT_VARIANT) {
    const safeId = sanitizeVariant(variantId);
    this.variant = getVariant(safeId);
    this.variantId = this.variant.id;
    this.pegs = createInitialPegs(this.variantId);
    this.cursor = this.variant.center;
  }

  get holes(): number {
    return this.variant.holes;
  }

  get remaining(): number {
    return countPegs(this.pegs);
  }

  get finalHole(): number | null {
    return this.remaining === 1 ? this.pegs.indexOf(true) : null;
  }

  get terminalReason(): TerminalReason | null {
    if (this.status !== 'ended') return null;
    return this.remaining <= this.variant.par ? 'par' : 'deadlock';
  }

  get grade(): Grade | null {
    if (this.status !== 'ended') return null;
    return gradeFor(this.variantId, this.remaining, this.finalHole);
  }

  get canUndo(): boolean {
    return !this.pausedFlag && this.history.length > 0;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get started(): boolean {
    return this.hasStarted;
  }

  get historyLength(): number {
    return this.history.length;
  }

  legalMoves(): Move[] {
    return legalMoves(this.variantId, this.pegs);
  }

  legalMovesFrom(hole: number): Move[] {
    return legalMoves(this.variantId, this.pegs).filter((move) => move.from === hole);
  }

  legalMovesTo(hole: number): Move[] {
    return legalMoves(this.variantId, this.pegs).filter((move) => move.to === hole);
  }

  reset(): void {
    this.pegs = createInitialPegs(this.variantId);
    this.history = [];
    this.steps = 0;
    this.hintsUsed = 0;
    this.status = 'playing';
    this.selected = null;
    this.hintMove = null;
    this.cursor = this.variant.center;
    this.accumulatedMs = 0;
    this.runningSince = null;
    this.hasStarted = false;
  }

  elapsed(now: number): number {
    const safeNow = Number.isFinite(now) ? now : 0;
    let ms = this.accumulatedMs;
    if (this.runningSince !== null) ms += Math.max(0, safeNow - this.runningSince);
    return Math.max(0, Math.floor(ms));
  }

  pause(now: number): void {
    if (this.pausedFlag) return;
    if (this.runningSince !== null) {
      const safeNow = Number.isFinite(now) ? now : 0;
      this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
      this.runningSince = null;
    }
    this.pausedFlag = true;
  }

  resume(now: number): void {
    if (!this.pausedFlag) return;
    this.pausedFlag = false;
    if (this.status === 'playing' && this.hasStarted && this.runningSince === null) {
      this.runningSince = Number.isFinite(now) ? now : 0;
    }
  }

  setCursor(hole: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (!Number.isInteger(hole) || hole < 0 || hole >= this.variant.holes) return false;
    if (this.cursor === hole) return false;
    this.cursor = hole;
    return true;
  }

  /** 沿网格方向移动到该方向上最近的一个孔位；没有孔位时返回 false。 */
  moveCursor(dRow: number, dCol: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (!Number.isFinite(dRow) || !Number.isFinite(dCol)) return false;
    const stepRow = Math.sign(Math.trunc(dRow));
    const stepCol = Math.sign(Math.trunc(dCol));
    if ((stepRow === 0 && stepCol === 0) || (stepRow !== 0 && stepCol !== 0)) return false;
    const pos = this.variant.positions[this.cursor]!;
    let row = pos.row + stepRow;
    let col = pos.col + stepCol;
    const size = this.variant.gridSize;
    while (row >= 0 && col >= 0 && row < size && col < size) {
      const hole = this.variant.cellToHole[row * size + col] ?? -1;
      if (hole >= 0) {
        this.cursor = hole;
        return true;
      }
      row += stepRow;
      col += stepCol;
    }
    return false;
  }

  activateCursor(now: number): ClickOutcome {
    return this.clickHole(this.cursor, now);
  }

  clearSelection(): boolean {
    if (this.selected === null) return false;
    this.selected = null;
    return true;
  }

  /** Esc：取消选中与提示高亮。 */
  cancel(): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    const changed = this.selected !== null || this.hintMove !== null;
    this.selected = null;
    this.hintMove = null;
    return changed;
  }

  clickHole(hole: number, now: number): ClickOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!Number.isInteger(hole) || hole < 0 || hole >= this.variant.holes) {
      return { kind: 'ignored' };
    }
    if (this.pegs[hole]) {
      if (this.selected === hole) {
        this.selected = null;
        return { kind: 'deselected' };
      }
      const options = this.legalMovesFrom(hole);
      if (options.length === 0) return { kind: 'invalid', reason: 'no-move', hole };
      this.selected = hole;
      this.cursor = hole;
      return {
        kind: 'selected',
        hole,
        targets: options.map((move) => move.to),
        auto: false,
      };
    }
    if (this.selected !== null) {
      const move = this.legalMovesFrom(this.selected).find((item) => item.to === hole);
      if (!move) return { kind: 'invalid', reason: 'illegal-target', hole };
      return this.applyJump(move, now, false);
    }
    const incoming = this.legalMovesTo(hole);
    if (incoming.length === 0) return { kind: 'invalid', reason: 'empty', hole };
    if (incoming.length === 1) return this.applyJump(incoming[0]!, now, true);
    const first = incoming[0]!;
    this.selected = first.from;
    this.cursor = first.from;
    return {
      kind: 'selected',
      hole: first.from,
      targets: this.legalMovesFrom(first.from).map((move) => move.to),
      auto: true,
    };
  }

  /** 直接执行一步合法跳跃（供测试 / 自动演示使用）；非法时返回 ignored。 */
  jump(move: Move, now: number): ClickOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!isLegalMove(this.variantId, this.pegs, move)) return { kind: 'ignored' };
    return this.applyJump(move, now, false);
  }

  private applyJump(move: Move, now: number, direct: boolean): ClickOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!isLegalMove(this.variantId, this.pegs, move)) return { kind: 'ignored' };
    const safeNow = Number.isFinite(now) ? now : 0;
    const canonical: Move = { from: move.from, over: move.over, to: move.to };
    const next = this.pegs.slice();
    next[canonical.from] = false;
    next[canonical.over] = false;
    next[canonical.to] = true;
    this.pegs = next;
    this.history.push(canonical);
    this.steps = this.history.length;
    this.selected = null;
    this.hintMove = null;
    this.cursor = canonical.to;
    if (!this.hasStarted) {
      this.hasStarted = true;
      this.accumulatedMs = 0;
      this.runningSince = safeNow;
    } else if (this.runningSince === null) {
      this.runningSince = safeNow;
    }
    const remaining = countPegs(next);
    const terminal = remaining <= 1 || legalMoves(this.variantId, next).length === 0;
    if (terminal) {
      if (this.runningSince !== null) {
        this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
        this.runningSince = null;
      }
      this.status = 'ended';
    }
    const terminalReason: TerminalReason | null = terminal
      ? remaining <= this.variant.par
        ? 'par'
        : 'deadlock'
      : null;
    const finalHole = remaining === 1 ? next.indexOf(true) : null;
    const grade = terminal ? gradeFor(this.variantId, remaining, finalHole) : null;
    return {
      kind: 'jumped',
      direct,
      move: canonical,
      remaining,
      status: this.status,
      terminalReason,
      finalHole,
      grade,
      steps: this.steps,
    };
  }

  undo(now: number): boolean {
    if (this.pausedFlag) return false;
    const entry = this.history.pop();
    if (!entry) return false;
    const next = this.pegs.slice();
    next[entry.from] = true;
    next[entry.over] = true;
    next[entry.to] = false;
    this.pegs = next;
    this.steps = this.history.length;
    this.status = 'playing';
    this.selected = null;
    this.hintMove = null;
    this.cursor = entry.from;
    if (this.hasStarted && this.runningSince === null) {
      this.runningSince = Number.isFinite(now) ? now : 0;
    }
    return true;
  }

  requestHint(options: HintOptions = {}): HintResult | null {
    if (this.status !== 'playing' || this.pausedFlag) return null;
    const result = findHint(this.variantId, this.pegs, options);
    if (result.kind === 'none' || !result.move) return result;
    this.hintsUsed += 1;
    this.hintMove = { from: result.move.from, over: result.move.over, to: result.move.to };
    return result;
  }

  progress(now: number): SavedProgress {
    return {
      version: 1,
      variant: this.variantId,
      startHole: this.variant.startHole,
      moves: this.history.map((m) => [m.from, m.over, m.to] as [number, number, number]),
      elapsedMs: this.elapsed(now),
      hintsUsed: this.hintsUsed,
      started: this.hasStarted,
    };
  }

  /** 从持久化进度恢复；数据损坏、变体不符或已终局时返回 false 且不修改状态。 */
  restore(value: unknown, now: number): boolean {
    const saved = sanitizeProgress(value);
    if (!saved) return false;
    if (saved.variant !== this.variantId || saved.startHole !== this.variant.startHole)
      return false;
    let pegs = createInitialPegs(this.variantId);
    const history: Move[] = [];
    for (const [from, over, to] of saved.moves) {
      const move: Move = { from, over, to };
      if (!isLegalMove(this.variantId, pegs, move)) return false;
      pegs = applyMove(this.variantId, pegs, move);
      history.push(move);
    }
    if (countPegs(pegs) <= 1 || legalMoves(this.variantId, pegs).length === 0) return false;
    this.pegs = pegs;
    this.history = history;
    this.steps = history.length;
    this.hintsUsed = saved.hintsUsed;
    this.status = 'playing';
    this.selected = null;
    this.hintMove = null;
    this.cursor = history.length > 0 ? history[history.length - 1]!.to : this.variant.center;
    this.accumulatedMs = saved.elapsedMs;
    this.hasStarted = saved.started;
    this.runningSince = saved.started ? (Number.isFinite(now) ? now : 0) : null;
    this.pausedFlag = false;
    return true;
  }
}
