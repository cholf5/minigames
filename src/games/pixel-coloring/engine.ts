/**
 * 像素涂色 · 纯规则引擎。
 *
 * 作品模板、调色板校验、单格 / 区域涂色、完成度与行/列完成提示，
 * 以及进度、设置和完成状态的安全读写都在这里完成；此文件不接触 DOM、
 * 声音、存储或成就，便于在 Node 中直接单元测试。
 */

import { COLORING_SOURCES, type ColoringPalette, type ColoringSource } from './templates';

export type { ColoringPalette, ColoringSource } from './templates';

export type ColoringStatus = 'playing' | 'complete';
export type PaintOutcome = 'filled' | 'wrong' | 'already' | 'blank' | 'locked';
export type PictureState = 'locked' | 'new' | 'started' | 'complete';

export interface ColoringTemplate {
  id: string;
  name: string;
  caption: string;
  width: number;
  height: number;
  /** 网格边长（作品均为正方形，等于 width 与 height）。 */
  size: number;
  palette: readonly ColoringPalette[];
  /** 行优先的目标颜色下标；-1 表示留白，不属于作品。 */
  targets: readonly number[];
  /** 需要上色的格子总数（不含留白）。 */
  totalCells: number;
  /** 每种颜色的格子数量，与 palette 同序。 */
  colorCounts: readonly number[];
  /** 图库中的顺序。 */
  index: number;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** 将原始字符画校验并展开为可渲染的模板。 */
export function createTemplate(source: ColoringSource, index = 0): ColoringTemplate {
  if (!source.id.trim()) throw new Error('涂色作品缺少 id');
  if (!source.name.trim()) throw new Error(`涂色作品 ${source.id} 缺少名称`);
  if (source.rows.length === 0) throw new Error(`涂色作品 ${source.id} 没有行`);
  if (source.palette.length === 0) throw new Error(`涂色作品 ${source.id} 没有调色板`);

  const width = source.rows[0]!.length;
  if (width === 0) throw new Error(`涂色作品 ${source.id} 宽度为 0`);

  const keyToIndex = new Map<string, number>();
  source.palette.forEach((entry, paletteIndex) => {
    if (entry.key.length !== 1 || entry.key === '.') {
      throw new Error(`涂色作品 ${source.id} 的调色板 key 必须是单个非 . 字符`);
    }
    if (keyToIndex.has(entry.key)) {
      throw new Error(`涂色作品 ${source.id} 的调色板 key「${entry.key}」重复`);
    }
    if (!HEX_COLOR.test(entry.color)) {
      throw new Error(`涂色作品 ${source.id} 的颜色「${entry.color}」不是 #rrggbb`);
    }
    if (!entry.name.trim()) throw new Error(`涂色作品 ${source.id} 有未命名的颜色`);
    keyToIndex.set(entry.key, paletteIndex);
  });

  const targets: number[] = [];
  const colorCounts = new Array<number>(source.palette.length).fill(0);
  let totalCells = 0;

  source.rows.forEach((row, rowIndex) => {
    if (row.length !== width) {
      throw new Error(`涂色作品 ${source.id} 第 ${rowIndex + 1} 行宽度不一致`);
    }
    for (const char of row) {
      if (char === '.') {
        targets.push(-1);
        continue;
      }
      const colorIndex = keyToIndex.get(char);
      if (colorIndex === undefined) {
        throw new Error(`涂色作品 ${source.id} 使用了未定义的颜色「${char}」`);
      }
      targets.push(colorIndex);
      colorCounts[colorIndex] = (colorCounts[colorIndex] ?? 0) + 1;
      totalCells += 1;
    }
  });

  if (totalCells === 0) throw new Error(`涂色作品 ${source.id} 没有可涂的格子`);
  colorCounts.forEach((count, paletteIndex) => {
    if (count === 0) {
      throw new Error(
        `涂色作品 ${source.id} 的颜色「${source.palette[paletteIndex]!.name}」没有被使用`,
      );
    }
  });

  return {
    id: source.id,
    name: source.name,
    caption: source.caption,
    width,
    height: source.rows.length,
    size: width,
    palette: source.palette,
    targets,
    totalCells,
    colorCounts,
    index,
  };
}

export const COLORING_TEMPLATES: readonly ColoringTemplate[] = COLORING_SOURCES.map(
  (source, index) => createTemplate(source, index),
);

export const COLORING_TEMPLATE_IDS: readonly string[] = COLORING_TEMPLATES.map(
  (template) => template.id,
);

export function getTemplateById(id: string): ColoringTemplate | undefined {
  return COLORING_TEMPLATES.find((template) => template.id === id);
}

export function templateTierLabel(size: number): string {
  if (size <= 12) return '入门';
  if (size <= 16) return '进阶';
  return '沉浸';
}

export interface PaintOptions {
  /** 自动选色：点格子时直接把调色板切换到该格需要的颜色。 */
  autoPick?: boolean;
  /** 区域填充：一次涂完与点击格同色且相连的待涂格子。 */
  regionFill?: boolean;
}

export interface PaintResult {
  outcome: PaintOutcome;
  /** 本次真正上色的格子（区域填充可能有多格）。 */
  indices: readonly number[];
  /** 选错颜色时被点击的格子。 */
  wrongIndex: number | null;
  /** 自动选色是否改变了当前颜色。 */
  colorChanged: boolean;
  /** 本次操作后的当前颜色。 */
  selectedColor: number;
  filled: number;
  total: number;
  percent: number;
  completed: boolean;
  /** 因为本次操作而刚刚完成的行 / 列。 */
  completedRows: readonly number[];
  completedCols: readonly number[];
  /** 因为本次操作而刚刚涂满的颜色。 */
  completedColor: number | null;
}

/**
 * 单幅作品的涂色状态。
 * 所有格子只接受自己的目标颜色，因此不存在“涂错后留在画布上”的脏数据；
 * 选错颜色只会得到 `wrong` 反馈，不会破坏进度。
 */
export class ColoringEngine {
  readonly template: ColoringTemplate;
  /** 行优先：-1 未涂，否则为目标颜色下标。 */
  readonly fills: number[];
  status: ColoringStatus = 'playing';
  selected = 0;

  private readonly rowDone: boolean[];
  private readonly colDone: boolean[];

  constructor(template: ColoringTemplate, fills: readonly number[] = []) {
    this.template = template;
    this.fills = new Array<number>(template.targets.length).fill(-1);
    this.loadFills(fills);
    this.rowDone = new Array<boolean>(template.height).fill(false);
    this.colDone = new Array<boolean>(template.width).fill(false);
    for (let row = 0; row < template.height; row += 1) {
      this.rowDone[row] = this.computeRowComplete(row);
    }
    for (let col = 0; col < template.width; col += 1) {
      this.colDone[col] = this.computeColComplete(col);
    }
    this.status = this.filledCount === template.totalCells ? 'complete' : 'playing';
    this.selected = this.firstRemainingColor();
  }

  get filledCount(): number {
    let count = 0;
    for (const fill of this.fills) if (fill >= 0) count += 1;
    return count;
  }

  get percent(): number {
    const { totalCells } = this.template;
    if (totalCells === 0) return 100;
    return Math.min(100, Math.floor((this.filledCount * 100) / totalCells));
  }

  get complete(): boolean {
    return this.status === 'complete';
  }

  remainingByColor(): number[] {
    const remaining = this.template.colorCounts.slice();
    this.fills.forEach((fill, index) => {
      if (fill >= 0) {
        const color = this.template.targets[index]!;
        if (color >= 0) remaining[color] = Math.max(0, (remaining[color] ?? 0) - 1);
      }
    });
    return remaining;
  }

  selectColor(color: number): boolean {
    if (!Number.isInteger(color) || color < 0 || color >= this.template.palette.length) {
      return false;
    }
    this.selected = color;
    return true;
  }

  rowComplete(row: number): boolean {
    return this.rowDone[row] === true;
  }

  columnComplete(col: number): boolean {
    return this.colDone[col] === true;
  }

  paint(index: number, options: PaintOptions = {}): PaintResult {
    const { template } = this;
    const base = {
      indices: [] as number[],
      wrongIndex: null as number | null,
      colorChanged: false,
      selectedColor: this.selected,
      filled: this.filledCount,
      total: template.totalCells,
      percent: this.percent,
      completed: this.status === 'complete',
      completedRows: [] as number[],
      completedCols: [] as number[],
      completedColor: null as number | null,
    };

    if (this.status === 'complete') return { ...base, outcome: 'locked' };
    if (!Number.isInteger(index) || index < 0 || index >= template.targets.length) {
      return { ...base, outcome: 'blank' };
    }

    const target = template.targets[index]!;
    if (target < 0) return { ...base, outcome: 'blank' };
    if (this.fills[index] === target) return { ...base, outcome: 'already' };

    let colorChanged = false;
    if (options.autoPick) {
      if (this.selected !== target) {
        this.selected = target;
        colorChanged = true;
      }
    } else if (this.selected !== target) {
      return {
        ...base,
        outcome: 'wrong',
        wrongIndex: index,
        selectedColor: this.selected,
      };
    }

    const remainingBefore = this.remainingByColor()[target] ?? 0;
    const indices = options.regionFill ? this.collectRegion(index, target) : [index];
    if (indices.length === 0) {
      return { ...base, outcome: 'already', selectedColor: this.selected, colorChanged };
    }

    const touchedRows = new Set<number>();
    const touchedCols = new Set<number>();
    for (const cell of indices) {
      this.fills[cell] = target;
      touchedRows.add(Math.floor(cell / template.width));
      touchedCols.add(cell % template.width);
    }

    const completedRows: number[] = [];
    for (const row of touchedRows) {
      const done = this.computeRowComplete(row);
      if (done && !this.rowDone[row]) completedRows.push(row);
      this.rowDone[row] = done;
    }
    const completedCols: number[] = [];
    for (const col of touchedCols) {
      const done = this.computeColComplete(col);
      if (done && !this.colDone[col]) completedCols.push(col);
      this.colDone[col] = done;
    }
    completedRows.sort((a, b) => a - b);
    completedCols.sort((a, b) => a - b);

    const remainingAfter = this.remainingByColor()[target] ?? 0;
    const completedColor = remainingBefore > 0 && remainingAfter === 0 ? target : null;

    if (this.filledCount === template.totalCells) this.status = 'complete';

    return {
      outcome: 'filled',
      indices,
      wrongIndex: null,
      colorChanged,
      selectedColor: this.selected,
      filled: this.filledCount,
      total: template.totalCells,
      percent: this.percent,
      completed: this.status === 'complete',
      completedRows,
      completedCols,
      completedColor,
    };
  }

  /** 清空当前作品，保留已完成记录（重涂不会重新锁定后续作品）。 */
  clearAll(): void {
    this.fills.fill(-1);
    this.status = 'playing';
    this.rowDone.fill(false);
    this.colDone.fill(false);
  }

  /** 将当前涂色状态编码为适合存入 Storage 的字符串。 */
  serializeFills(): string {
    const { targets } = this.template;
    let out = '';
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index]!;
      out += target >= 0 && this.fills[index] === target ? String(target + 1) : '.';
    }
    return out;
  }

  /** 从已校验的数组恢复涂色状态（构造时也使用）。 */
  loadFills(fills: readonly number[]): void {
    this.fills.fill(-1);
    const length = Math.min(fills.length, this.template.targets.length);
    for (let index = 0; index < length; index += 1) {
      const target = this.template.targets[index]!;
      if (target >= 0 && fills[index] === target) this.fills[index] = target;
    }
  }

  private firstRemainingColor(): number {
    const remaining = this.remainingByColor();
    const found = remaining.findIndex((count) => count > 0);
    return found >= 0 ? found : 0;
  }

  private computeRowComplete(row: number): boolean {
    const { width, targets } = this.template;
    let hasTarget = false;
    for (let col = 0; col < width; col += 1) {
      const index = row * width + col;
      if (targets[index]! < 0) continue;
      hasTarget = true;
      if (this.fills[index]! < 0) return false;
    }
    return hasTarget;
  }

  private computeColComplete(col: number): boolean {
    const { width, height, targets } = this.template;
    let hasTarget = false;
    for (let row = 0; row < height; row += 1) {
      const index = row * width + col;
      if (targets[index]! < 0) continue;
      hasTarget = true;
      if (this.fills[index]! < 0) return false;
    }
    return hasTarget;
  }

  private collectRegion(start: number, target: number): number[] {
    const { width, height, targets } = this.template;
    const pending = [start];
    const seen = new Set<number>([start]);
    const out: number[] = [];

    while (pending.length > 0) {
      const index = pending.pop()!;
      if (targets[index] !== target) continue;
      if (this.fills[index]! < 0) out.push(index);

      const row = Math.floor(index / width);
      const col = index % width;
      const neighbours = [
        col + 1 < width ? index + 1 : -1,
        col > 0 ? index - 1 : -1,
        row + 1 < height ? index + width : -1,
        row > 0 ? index - width : -1,
      ];
      for (const neighbour of neighbours) {
        if (neighbour < 0 || seen.has(neighbour)) continue;
        if (targets[neighbour] !== target) continue;
        seen.add(neighbour);
        pending.push(neighbour);
      }
    }

    out.sort((a, b) => a - b);
    return out;
  }
}

// ---------------------------------------------------------------------------
// 持久化与解锁
// ---------------------------------------------------------------------------

export interface ColoringProgress {
  /** 上次打开的作品；未知或未解锁时回落到第一幅。 */
  selectedId: string | null;
  /** 作品 id → 涂色字符串（与模板格子等长）。 */
  pictures: Record<string, string>;
  /** 已完成过的作品 id。 */
  completed: string[];
}

export interface ColoringSettings {
  showNumbers: boolean;
  autoPick: boolean;
  regionFill: boolean;
}

export const DEFAULT_SETTINGS: ColoringSettings = {
  showNumbers: true,
  autoPick: false,
  regionFill: false,
};

export function sanitizeSettings(value: unknown): ColoringSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    showNumbers:
      typeof record.showNumbers === 'boolean' ? record.showNumbers : DEFAULT_SETTINGS.showNumbers,
    autoPick: typeof record.autoPick === 'boolean' ? record.autoPick : DEFAULT_SETTINGS.autoPick,
    regionFill:
      typeof record.regionFill === 'boolean' ? record.regionFill : DEFAULT_SETTINGS.regionFill,
  };
}

export function emptyProgress(templates: readonly ColoringTemplate[]): ColoringProgress {
  return {
    selectedId: templates[0]?.id ?? null,
    pictures: {},
    completed: [],
  };
}

/** 将已存储字符串清洗成等长、且每格只保留正确颜色的编码。 */
export function sanitizeFills(template: ColoringTemplate, value: unknown): string | null {
  if (typeof value !== 'string' || value.length !== template.targets.length) return null;
  let out = '';
  for (let index = 0; index < template.targets.length; index += 1) {
    const target = template.targets[index]!;
    const expected = target >= 0 ? String(target + 1) : '.';
    out += expected !== '.' && value[index] === expected ? expected : '.';
  }
  return out;
}

/** 从存储字符串恢复涂色数组；损坏或长度不符时返回空进度。 */
export function parseFills(template: ColoringTemplate, value: unknown): number[] {
  const parseable = sanitizeFills(template, value);
  const fills = new Array<number>(template.targets.length).fill(-1);
  if (parseable === null) return fills;
  for (let index = 0; index < template.targets.length; index += 1) {
    const target = template.targets[index]!;
    if (target >= 0 && parseable[index] === String(target + 1)) fills[index] = target;
  }
  return fills;
}

export interface FillSummary {
  filled: number;
  total: number;
  percent: number;
  complete: boolean;
}

/** 统计一段已存储涂色的完成度（不需要创建引擎）。 */
export function summarizeFills(template: ColoringTemplate, value: unknown): FillSummary {
  const fills = parseFills(template, value);
  let filled = 0;
  for (const fill of fills) if (fill >= 0) filled += 1;
  return {
    filled,
    total: template.totalCells,
    percent:
      template.totalCells === 0
        ? 100
        : Math.min(100, Math.floor((filled * 100) / template.totalCells)),
    complete: filled === template.totalCells,
  };
}

function hasFilledCells(value: string): boolean {
  return [...value].some((char) => char !== '.');
}

function isUnlockedIn(
  progress: Pick<ColoringProgress, 'completed'>,
  templates: readonly ColoringTemplate[],
  id: string,
): boolean {
  const index = templates.findIndex((template) => template.id === id);
  if (index < 0) return false;
  if (index === 0) return true;
  if (progress.completed.includes(id)) return true;
  const previous = templates[index - 1];
  return previous ? progress.completed.includes(previous.id) : false;
}

export function isTemplateUnlocked(
  templates: readonly ColoringTemplate[],
  progress: ColoringProgress,
  id: string,
): boolean {
  return isUnlockedIn(progress, templates, id);
}

/** 校验任意存储 JSON，丢弃未知作品、损坏涂色和非法完成记录。 */
export function sanitizeProgress(
  value: unknown,
  templates: readonly ColoringTemplate[],
): ColoringProgress {
  const base = emptyProgress(templates);
  if (!value || typeof value !== 'object') return base;

  const record = value as Record<string, unknown>;
  const validIds = new Set(templates.map((template) => template.id));
  const pictures: Record<string, string> = {};
  const completed = new Set<string>();

  const rawPictures =
    record.pictures && typeof record.pictures === 'object'
      ? (record.pictures as Record<string, unknown>)
      : {};
  for (const template of templates) {
    const cleaned = sanitizeFills(template, rawPictures[template.id]);
    if (cleaned === null || !hasFilledCells(cleaned)) continue;
    pictures[template.id] = cleaned;
    if (
      parseFills(template, cleaned).every((fill, index) => {
        const target = template.targets[index]!;
        return target < 0 || fill === target;
      })
    ) {
      completed.add(template.id);
    }
  }

  if (Array.isArray(record.completed)) {
    for (const raw of record.completed) {
      if (typeof raw === 'string' && validIds.has(raw)) completed.add(raw);
    }
  }

  const completedIds = templates.map((template) => template.id).filter((id) => completed.has(id));

  const selectedRaw = record.selectedId;
  const selectedId =
    typeof selectedRaw === 'string' &&
    validIds.has(selectedRaw) &&
    isUnlockedIn({ completed: completedIds }, templates, selectedRaw)
      ? selectedRaw
      : (templates[0]?.id ?? null);

  return { selectedId, pictures, completed: completedIds };
}

/** 记录某幅作品的当前涂色；空字符串会移除该作品的进度。 */
export function updatePictureFills(
  progress: ColoringProgress,
  id: string,
  fills: string,
): ColoringProgress {
  const pictures = { ...progress.pictures };
  if (fills.length > 0 && hasFilledCells(fills)) {
    pictures[id] = fills;
  } else {
    delete pictures[id];
  }
  return { ...progress, pictures };
}

export function rememberPicture(progress: ColoringProgress, id: string): ColoringProgress {
  return { ...progress, selectedId: id };
}

export function recordCompletion(progress: ColoringProgress, id: string): ColoringProgress {
  if (progress.completed.includes(id)) return progress;
  return { ...progress, completed: [...progress.completed, id] };
}

export function nextTemplateId(templates: readonly ColoringTemplate[], id: string): string | null {
  const index = templates.findIndex((template) => template.id === id);
  if (index < 0 || index + 1 >= templates.length) return null;
  return templates[index + 1]!.id;
}

export function pictureState(
  templates: readonly ColoringTemplate[],
  progress: ColoringProgress,
  id: string,
): PictureState {
  if (!isTemplateUnlocked(templates, progress, id)) return 'locked';
  if (progress.completed.includes(id)) return 'complete';
  const fills = progress.pictures[id];
  if (fills && hasFilledCells(fills)) return 'started';
  return 'new';
}
