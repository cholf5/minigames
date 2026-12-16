/**
 * Board layouts for Mahjong Solitaire (麻将纸牌).
 *
 * Positions use half-tile units: every tile is 2 × 2 units wide and the table is a grid
 * of 1-unit steps. Two tiles on the same layer therefore overlap only when both their
 * horizontal and vertical offsets are below 2, and a half-unit offset creates the classic
 * staggered look of a stacked mahjong board. Layers start at `z = 0`.
 *
 * The three layouts are hand-built originals (not a copy of a commercial board):
 * a small two-layer pyramid, a medium three-layer board and a large four-layer turtle.
 */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export interface Slot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface LayoutRowDef {
  readonly y: number;
  readonly startX: number;
  readonly count: number;
}

export interface LayoutLayerDef {
  readonly z: number;
  readonly rows: readonly LayoutRowDef[];
}

export interface LayoutDef {
  readonly id: DifficultyId;
  readonly label: string;
  readonly blurb: string;
  readonly layers: readonly LayoutLayerDef[];
  readonly tileCount: number;
  readonly layerCount: number;
}

interface RowSpec {
  readonly y: number;
  readonly startX: number;
  readonly count: number;
}

function row(y: number, startX: number, count: number): RowSpec {
  return { y, startX, count };
}

/** Repeats one row shape at evenly spaced y positions. */
function rowsAt(ys: readonly number[], startX: number, count: number): RowSpec[] {
  return ys.map((y) => row(y, startX, count));
}

const EASY_LAYERS: readonly LayoutLayerDef[] = [
  {
    z: 0,
    rows: rowsAt([1, 3, 5, 7], 1, 6),
  },
  {
    z: 1,
    rows: rowsAt([2, 4, 6], 2, 4),
  },
];

const NORMAL_LAYERS: readonly LayoutLayerDef[] = [
  {
    z: 0,
    rows: rowsAt([1, 3, 5, 7, 9], 1, 8),
  },
  {
    z: 1,
    rows: rowsAt([2, 4, 6, 8], 2, 7),
  },
  {
    z: 2,
    rows: rowsAt([5, 7], 7, 2),
  },
];

/** Classic turtle silhouette: four full rows and a pinched waist, 84 tiles. */
const TURTLE_WIDTHS = [12, 8, 10, 12, 12, 10, 8, 12] as const;

const HARD_LAYERS: readonly LayoutLayerDef[] = [
  {
    z: 0,
    rows: TURTLE_WIDTHS.map((count, index) => row(1 + index * 2, 1 + (12 - count), count)),
  },
  {
    z: 1,
    rows: rowsAt([4, 6, 8, 10, 12, 14], 7, 6),
  },
  {
    z: 2,
    rows: rowsAt([5, 7, 9, 11], 8, 4),
  },
  {
    z: 3,
    rows: rowsAt([7, 9], 11, 2),
  },
];

function countTiles(layers: readonly LayoutLayerDef[]): number {
  return layers.reduce(
    (total, layer) => total + layer.rows.reduce((sum, item) => sum + item.count, 0),
    0,
  );
}

function defineLayout(
  id: DifficultyId,
  label: string,
  blurb: string,
  layers: readonly LayoutLayerDef[],
): LayoutDef {
  return {
    id,
    label,
    blurb,
    layers,
    tileCount: countTiles(layers),
    layerCount: layers.length,
  };
}

export const LAYOUTS: Readonly<Record<DifficultyId, LayoutDef>> = {
  easy: defineLayout('easy', '轻松', '36 张 · 两层小塔', EASY_LAYERS),
  normal: defineLayout('normal', '标准', '72 张 · 三层牌山', NORMAL_LAYERS),
  hard: defineLayout('hard', '大师', '140 张 · 四层龟背', HARD_LAYERS),
};

export const DIFFICULTIES: readonly LayoutDef[] = DIFFICULTY_IDS.map((id) => LAYOUTS[id]);

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && (DIFFICULTY_IDS as readonly string[]).includes(value);
}

export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

export function getLayout(id: DifficultyId): LayoutDef {
  return LAYOUTS[id];
}

const SLOT_CACHE = new Map<DifficultyId, readonly Slot[]>();

function buildSlotsUncached(layout: LayoutDef): readonly Slot[] {
  const slots: Slot[] = [];
  for (const layer of layout.layers) {
    for (const item of layer.rows) {
      for (let index = 0; index < item.count; index += 1) {
        slots.push({ x: item.startX + index * 2, y: item.y, z: layer.z });
      }
    }
  }
  return Object.freeze(slots);
}

/** Every tile position of a layout, ordered bottom layer first, then top to bottom. */
export function buildSlots(difficulty: DifficultyId): readonly Slot[] {
  const cached = SLOT_CACHE.get(difficulty);
  if (cached) return cached;
  const slots = buildSlotsUncached(LAYOUTS[difficulty]);
  SLOT_CACHE.set(difficulty, slots);
  return slots;
}

export interface LayoutBounds {
  readonly minX: number;
  readonly minY: number;
  /** Board extent in half-tile units, including the tile footprint. */
  readonly width: number;
  readonly height: number;
  /** Board extent in whole tile widths / heights. */
  readonly columns: number;
  readonly rows: number;
}

export function layoutBounds(slots: readonly Slot[]): LayoutBounds {
  if (slots.length === 0) {
    return { minX: 0, minY: 0, width: 0, height: 0, columns: 0, rows: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const slot of slots) {
    minX = Math.min(minX, slot.x);
    minY = Math.min(minY, slot.y);
    maxX = Math.max(maxX, slot.x);
    maxY = Math.max(maxY, slot.y);
  }
  const width = maxX + 2 - minX;
  const height = maxY + 2 - minY;
  return { minX, minY, width, height, columns: width / 2, rows: height / 2 };
}

/** Board bounds for a difficulty; the board is laid out bottom-left first. */
export function difficultyBounds(difficulty: DifficultyId): LayoutBounds {
  return layoutBounds(buildSlots(difficulty));
}
