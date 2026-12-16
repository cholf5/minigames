/**
 * Pure rules for Bubble Shooter (彩泡消消).
 *
 * The board is a fixed logical 460×760 area: a staggered hex grid of bubbles, a
 * shooter near the bottom and a danger line above it. All positions are logical
 * units — the canvas renderer scales and centres the whole scene uniformly, so the
 * rules never depend on the viewport.
 *
 * The module is intentionally free of DOM, timers and storage: it advances by
 * clamped delta time with fixed sub-steps, and every random decision goes through
 * an injectable RNG, so every rule stays unit-testable in Node.
 *
 * Rules:
 * - Aim with any upward angle, shoot a bubble; it bounces off the side walls and
 *   attaches to the first bubble or the ceiling it touches.
 * - Three or more same-coloured connected bubbles pop. Any bubble no longer connected
 *   to the ceiling falls down as a bonus.
 * - After every few shots a fresh row is pushed in from the top. If any bubble crosses
 *   the danger line the run ends.
 * - Clearing the board completes the level: a bonus is awarded and the next level
 *   starts with more colours and faster descents.
 */

export const BUBBLE_RADIUS = 20;
/** Bubble slots per row. Rows alternate between the two stagger offsets. */
export const COLS = 11;
export const ROW_HEIGHT = BUBBLE_RADIUS * Math.sqrt(3);
/** Top edge of the bubble grid (the ceiling rail). */
export const PLAY_TOP = 62;
/** Logical view width: even rows span 0…440, shifted rows 20…460. */
export const VIEW_WIDTH = BUBBLE_RADIUS * (COLS * 2 + 1);
export const VIEW_HEIGHT = 760;
export const DANGER_Y = 646;
export const SHOOTER_X = VIEW_WIDTH / 2;
export const SHOOTER_Y = 700;

export const SHOT_SPEED = 960;
export const MAX_SHOT_TIME = 5;
export const MAX_FRAME_DT = 0.05;
export const MAX_SUBSTEP = 0.004;
/** Collision reach between two bubble centres (slightly under the 2R touch point). */
export const COLLISION_REACH = BUBBLE_RADIUS * 2 - 1.2;

export const AIM_MARGIN = 0.16;
export const AIM_MIN = -Math.PI + AIM_MARGIN;
export const AIM_MAX = -AIM_MARGIN;

export const BASE_COLORS = 4;
export const MAX_COLORS = 6;
export const INITIAL_ROWS = 5;
export const MIN_MATCH = 3;
export const START_SHOTS_PER_DROP = 9;
export const MIN_SHOTS_PER_DROP = 5;
export const LEVEL_CLEAR_DELAY = 1.6;

export const POP_POINTS = 10;
export const EXTRA_POP_POINTS = 5;
export const DROP_POINTS = 20;
export const LEVEL_BONUS_POINTS = 500;
export const LEVEL_BONUS_STEP = 100;

export const PREVIEW_STEP = 6;
export const PREVIEW_MAX_DISTANCE = 4400;
export const PREVIEW_MAX_BOUNCES = 12;

export type BubbleStatus = 'playing' | 'gameover';
export type RowShift = 0 | 1;

export interface Cell {
  row: number;
  col: number;
}

export interface GridRow {
  /** 0 = flush with the left edge, 1 = shifted right by one radius. */
  shift: RowShift;
  cells: (number | null)[];
}

export interface Point {
  x: number;
  y: number;
}

export interface BubbleRef extends Cell {
  color: number;
  x: number;
  y: number;
}

export interface DroppedBubble {
  color: number;
  x: number;
  y: number;
}

export interface Shot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  age: number;
}

export interface Trajectory {
  points: Point[];
  landing: Point | null;
  cell: Cell | null;
}

export type BubbleEvent =
  | { type: 'bounce' }
  | { type: 'snap'; cell: Cell }
  | { type: 'pop'; bubbles: BubbleRef[]; points: number }
  | { type: 'drop'; bubbles: DroppedBubble[]; points: number }
  | { type: 'new-row' }
  | { type: 'level-clear'; level: number; bonus: number }
  | { type: 'game-over'; score: number; level: number; shots: number };

export interface BubbleShooterOptions {
  rng?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cellKey(row: number, col: number): number {
  return row * COLS + col;
}

/** X centre of a bubble slot for an explicit row stagger. */
export function bubbleX(shift: RowShift, col: number): number {
  return BUBBLE_RADIUS + col * BUBBLE_RADIUS * 2 + shift * BUBBLE_RADIUS;
}

/** Y centre of a row, measured from the ceiling. */
export function bubbleY(row: number): number {
  return PLAY_TOP + BUBBLE_RADIUS + row * ROW_HEIGHT;
}

/** Row stagger, falling back to the alternating pattern for a row below the stack. */
export function rowShiftAt(rows: readonly GridRow[], row: number): RowShift {
  if (row >= 0 && row < rows.length) return rows[row].shift;
  const last = rows.length > 0 ? rows[rows.length - 1].shift : 0;
  return (1 - last) as RowShift;
}

export function cellCenter(rows: readonly GridRow[], cell: Cell): Point {
  return {
    x: bubbleX(rowShiftAt(rows, cell.row), cell.col),
    y: bubbleY(cell.row),
  };
}

/** All in-bounds neighbour slots in the staggered grid. */
export function neighborsOf(rows: readonly GridRow[], row: number, col: number): Cell[] {
  const shift = rowShiftAt(rows, row);
  const diagonal = shift === 0 ? [col - 1, col] : [col, col + 1];
  const result: Cell[] = [];
  for (const c of [col - 1, col + 1]) {
    if (c >= 0 && c < COLS) result.push({ row, col: c });
  }
  for (const r of [row - 1, row + 1]) {
    if (r < 0) continue;
    for (const c of diagonal) {
      if (c >= 0 && c < COLS) result.push({ row: r, col: c });
    }
  }
  return result;
}

/** Same-coloured connected component that contains `start` (empty for empty cells). */
export function findColorGroup(rows: readonly GridRow[], start: Cell): Cell[] {
  const color = rows[start.row]?.cells[start.col];
  if (color === null || color === undefined) return [];

  const seen = new Set<number>([cellKey(start.row, start.col)]);
  const queue: Cell[] = [start];
  const group: Cell[] = [];

  while (queue.length > 0) {
    const cell = queue.shift() as Cell;
    group.push(cell);
    for (const neighbor of neighborsOf(rows, cell.row, cell.col)) {
      const row = rows[neighbor.row];
      if (!row) continue;
      if (row.cells[neighbor.col] !== color) continue;
      const key = cellKey(neighbor.row, neighbor.col);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(neighbor);
    }
  }

  return group;
}

/** Occupied cells that are not connected to the ceiling through other bubbles. */
export function findFloatingCells(rows: readonly GridRow[]): Cell[] {
  const anchored = new Set<number>();
  const queue: Cell[] = [];

  const firstRow = rows[0];
  if (firstRow) {
    for (let col = 0; col < COLS; col += 1) {
      if (firstRow.cells[col] === null) continue;
      anchored.add(cellKey(0, col));
      queue.push({ row: 0, col });
    }
  }

  while (queue.length > 0) {
    const cell = queue.shift() as Cell;
    for (const neighbor of neighborsOf(rows, cell.row, cell.col)) {
      const row = rows[neighbor.row];
      if (!row || row.cells[neighbor.col] === null) continue;
      const key = cellKey(neighbor.row, neighbor.col);
      if (anchored.has(key)) continue;
      anchored.add(key);
      queue.push(neighbor);
    }
  }

  const floating: Cell[] = [];
  for (let row = 0; row < rows.length; row += 1) {
    const cells = rows[row].cells;
    for (let col = 0; col < COLS; col += 1) {
      if (cells[col] === null) continue;
      if (!anchored.has(cellKey(row, col))) floating.push({ row, col });
    }
  }
  return floating;
}

/** Colours available on a level: 4 at first, then one more every two levels, up to 6. */
export function colorCountForLevel(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  return Math.min(MAX_COLORS, BASE_COLORS + Math.floor((safe - 1) / 2));
}

/** Starting rows for a level, nudged up slowly on later levels. */
export function initialRowsForLevel(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  return Math.min(9, INITIAL_ROWS + Math.floor((safe - 1) / 4));
}

/** Shots fired before a new row is pushed in; later levels descend faster. */
export function shotsPerDropForLevel(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  return Math.max(MIN_SHOTS_PER_DROP, START_SHOTS_PER_DROP - (safe - 1));
}

export function levelClearBonus(level: number): number {
  return LEVEL_BONUS_POINTS + Math.max(0, Math.floor(level) - 1) * LEVEL_BONUS_STEP;
}

/** Normalises untrusted persisted best scores. */
export function sanitizeBestScore(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const numeric = typeof value === 'number' ? value : Number(value.trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(999_999_999, Math.floor(numeric));
}

/** Creates an empty row with the alternating stagger for its index. */
export function emptyRow(row: number): GridRow {
  return {
    shift: (row % 2 === 0 ? 0 : 1) as RowShift,
    cells: new Array<number | null>(COLS).fill(null),
  };
}

export class BubbleShooterEngine {
  rows: GridRow[] = [];
  score = 0;
  level = 1;
  shotsUntilDrop = START_SHOTS_PER_DROP;
  shotsFired = 0;
  poppedCount = 0;
  droppedCount = 0;
  currentColor = 0;
  nextColor = 1;
  /** Aim angle in radians; negative points up (screen space). */
  aim = -Math.PI / 2;
  shot: Shot | null = null;
  status: BubbleStatus = 'playing';
  /** Seconds left in the level-complete pause before the next level begins. */
  levelClearTimer = 0;

  private readonly rng: () => number;

  constructor(options: BubbleShooterOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.startRun();
  }

  /** Full reset: score, level and board. */
  startRun(): void {
    this.score = 0;
    this.shotsFired = 0;
    this.poppedCount = 0;
    this.droppedCount = 0;
    this.aim = -Math.PI / 2;
    this.shot = null;
    this.status = 'playing';
    this.levelClearTimer = 0;
    this.startLevel(1);
  }

  /** Builds the board for a level while keeping the running score. */
  startLevel(level: number): void {
    this.level = Math.max(1, Math.floor(level));
    this.levelClearTimer = 0;
    this.shot = null;
    this.status = 'playing';
    const colorCount = colorCountForLevel(this.level);
    const rowCount = initialRowsForLevel(this.level);
    const palette = this.paletteForCount(colorCount);
    this.rows = Array.from({ length: rowCount }, (_, row) => {
      const shift: RowShift = row % 2 === 0 ? 0 : 1;
      const cells = Array.from(
        { length: COLS },
        () => palette[this.randomInt(palette.length)] ?? 0,
      );
      return { shift, cells };
    });
    this.shotsUntilDrop = shotsPerDropForLevel(this.level);
    this.refreshShooterColors(true);
  }

  /** Points the aim at a logical position, clamped to the upward hemisphere. */
  setAimToward(x: number, y: number): void {
    let angle = Math.atan2(y - SHOOTER_Y, x - SHOOTER_X);
    if (angle > 0) {
      angle = angle > Math.PI / 2 ? -Math.PI + AIM_MARGIN : -AIM_MARGIN;
    }
    this.aim = clamp(angle, AIM_MIN, AIM_MAX);
  }

  /** Keyboard aiming; positive deltas rotate to the right. */
  rotateAim(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this.aim = clamp(this.aim + delta, AIM_MIN, AIM_MAX);
  }

  canControl(): boolean {
    return this.status === 'playing' && this.shot === null && this.levelClearTimer === 0;
  }

  swap(): boolean {
    if (!this.canControl()) return false;
    const current = this.currentColor;
    this.currentColor = this.nextColor;
    this.nextColor = current;
    return true;
  }

  shoot(): boolean {
    if (!this.canControl()) return false;
    const angle = this.aim;
    this.shot = {
      x: SHOOTER_X,
      y: SHOOTER_Y,
      vx: Math.cos(angle) * SHOT_SPEED,
      vy: Math.sin(angle) * SHOT_SPEED,
      color: this.currentColor,
      age: 0,
    };
    this.currentColor = this.nextColor;
    this.nextColor = this.pickShotColor();
    this.shotsFired += 1;
    this.shotsUntilDrop = Math.max(0, this.shotsUntilDrop - 1);
    return true;
  }

  /** Advances the flying bubble. Returns everything that happened this frame. */
  update(dtSeconds: number): BubbleEvent[] {
    const events: BubbleEvent[] = [];
    if (this.status !== 'playing') return events;
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return events;

    let remaining = Math.min(dtSeconds, MAX_FRAME_DT);

    if (this.levelClearTimer > 0) {
      this.levelClearTimer = Math.max(0, this.levelClearTimer - remaining);
      if (this.levelClearTimer === 0) this.startLevel(this.level + 1);
      return events;
    }

    let guard = 0;
    while (remaining > 0 && this.shot !== null && this.status === 'playing' && guard < 64) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      remaining -= step;
      guard += 1;
      this.advanceShot(step, events);
    }
    return events;
  }

  hasReachedDanger(): boolean {
    for (let row = 0; row < this.rows.length; row += 1) {
      if (!this.rows[row].cells.some((color) => color !== null)) continue;
      if (bubbleY(row) + BUBBLE_RADIUS > DANGER_Y) return true;
    }
    return false;
  }

  /** Simulated trajectory used by the aiming guide. */
  preview(): Trajectory {
    const points: Point[] = [{ x: SHOOTER_X, y: SHOOTER_Y }];
    let x = SHOOTER_X;
    let y = SHOOTER_Y;
    let vx = Math.cos(this.aim);
    const vy = Math.sin(this.aim);
    let travelled = 0;
    let bounces = 0;

    // Flatten the occupied cells once; the preview samples hundreds of positions per
    // frame, so it should not walk the staggered grid each time.
    const occupied: BubbleRef[] = [];
    for (let row = 0; row < this.rows.length; row += 1) {
      const gridRow = this.rows[row];
      for (let col = 0; col < COLS; col += 1) {
        const color = gridRow.cells[col];
        if (color === null) continue;
        occupied.push({
          row,
          col,
          color,
          x: bubbleX(gridRow.shift, col),
          y: bubbleY(row),
        });
      }
    }
    const reachSq = COLLISION_REACH * COLLISION_REACH;

    while (travelled < PREVIEW_MAX_DISTANCE) {
      x += vx * PREVIEW_STEP;
      y += vy * PREVIEW_STEP;
      travelled += PREVIEW_STEP;

      let bounced = false;
      if (x - BUBBLE_RADIUS < 0) {
        x = BUBBLE_RADIUS;
        vx = Math.abs(vx);
        bounced = true;
      } else if (x + BUBBLE_RADIUS > VIEW_WIDTH) {
        x = VIEW_WIDTH - BUBBLE_RADIUS;
        vx = -Math.abs(vx);
        bounced = true;
      }
      if (bounced) {
        bounces += 1;
        points.push({ x, y });
        if (bounces > PREVIEW_MAX_BOUNCES) break;
      }

      if (y - BUBBLE_RADIUS <= PLAY_TOP) {
        const cell = this.findRoofCell(x);
        points.push({ x, y });
        return {
          points,
          landing: cell ? cellCenter(this.rows, cell) : null,
          cell,
        };
      }

      let hit: Cell | null = null;
      for (const bubble of occupied) {
        const dx = bubble.x - x;
        const dy = bubble.y - y;
        if (dx * dx + dy * dy < reachSq) {
          hit = { row: bubble.row, col: bubble.col };
          break;
        }
      }
      if (hit) {
        const cell = this.landingCellFor(hit, x, y);
        points.push({ x, y });
        return {
          points,
          landing: cell ? cellCenter(this.rows, cell) : null,
          cell,
        };
      }
    }

    points.push({ x, y });
    return { points, landing: null, cell: null };
  }

  private clearShot(): void {
    this.shot = null;
  }

  private advanceShot(dt: number, events: BubbleEvent[]): void {
    const shot = this.shot;
    if (!shot) return;
    shot.age += dt;
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;

    if (shot.x - BUBBLE_RADIUS < 0) {
      shot.x = BUBBLE_RADIUS;
      shot.vx = Math.abs(shot.vx);
      events.push({ type: 'bounce' });
    } else if (shot.x + BUBBLE_RADIUS > VIEW_WIDTH) {
      shot.x = VIEW_WIDTH - BUBBLE_RADIUS;
      shot.vx = -Math.abs(shot.vx);
      events.push({ type: 'bounce' });
    }

    if (shot.y - BUBBLE_RADIUS <= PLAY_TOP) {
      this.land(shot, this.findRoofCell(shot.x), events);
      return;
    }

    const hit = this.findCollision(shot.x, shot.y);
    if (hit) {
      this.land(shot, this.landingCellFor(hit, shot.x, shot.y), events);
      return;
    }

    if (shot.age > MAX_SHOT_TIME) {
      this.land(shot, this.nearestEmptyCell({ x: shot.x, y: shot.y }), events);
    }
  }

  private land(shot: Shot, cell: Cell | null, events: BubbleEvent[]): void {
    this.clearShot();
    if (!cell) {
      this.endGame(events);
      return;
    }

    this.placeBubble(cell.row, cell.col, shot.color);
    events.push({ type: 'snap', cell });

    const group = findColorGroup(this.rows, cell);
    if (group.length >= MIN_MATCH) {
      const bubbles = this.removeBubbles(group);
      const points =
        group.length * POP_POINTS + Math.max(0, group.length - MIN_MATCH) * EXTRA_POP_POINTS;
      this.score += points;
      this.poppedCount += group.length;
      events.push({ type: 'pop', bubbles, points });
      this.trimEmptyRows();
    }

    const floating = findFloatingCells(this.rows);
    if (floating.length > 0) {
      const bubbles = this.removeBubbles(floating);
      const points = floating.length * DROP_POINTS;
      this.score += points;
      this.droppedCount += floating.length;
      events.push({ type: 'drop', bubbles, points });
      this.trimEmptyRows();
    }

    if (this.isEmpty()) {
      this.clearLevel(events);
      return;
    }

    this.refreshShooterColors();

    if (this.shotsUntilDrop <= 0) {
      this.addRow();
      this.shotsUntilDrop = shotsPerDropForLevel(this.level);
      events.push({ type: 'new-row' });
    }

    if (this.hasReachedDanger()) this.endGame(events);
  }

  private clearLevel(events: BubbleEvent[]): void {
    const bonus = levelClearBonus(this.level);
    this.score += bonus;
    this.levelClearTimer = LEVEL_CLEAR_DELAY;
    this.shot = null;
    events.push({ type: 'level-clear', level: this.level, bonus });
  }

  private endGame(events: BubbleEvent[]): void {
    if (this.status === 'gameover') return;
    this.status = 'gameover';
    this.shot = null;
    this.levelClearTimer = 0;
    events.push({
      type: 'game-over',
      score: this.score,
      level: this.level,
      shots: this.shotsFired,
    });
  }

  private addRow(): void {
    const topShift: RowShift = this.rows.length > 0 ? this.rows[0].shift : 0;
    const shift: RowShift = topShift === 0 ? 1 : 0;
    const pool = this.shooterPool();
    const cells = Array.from({ length: COLS }, () => pool[this.randomInt(pool.length)] ?? 0);
    this.rows.unshift({ shift, cells });
  }

  private placeBubble(row: number, col: number, color: number): void {
    while (this.rows.length <= row) {
      const shift: RowShift = rowShiftAt(this.rows, this.rows.length);
      this.rows.push({ shift, cells: new Array<number | null>(COLS).fill(null) });
    }
    this.rows[row].cells[col] = color;
  }

  private removeBubbles(cells: readonly Cell[]): BubbleRef[] {
    const bubbles: BubbleRef[] = [];
    for (const cell of cells) {
      const row = this.rows[cell.row];
      if (!row) continue;
      const color = row.cells[cell.col];
      if (color === null) continue;
      bubbles.push({
        row: cell.row,
        col: cell.col,
        color,
        x: bubbleX(row.shift, cell.col),
        y: bubbleY(cell.row),
      });
      row.cells[cell.col] = null;
    }
    return bubbles;
  }

  private isEmpty(): boolean {
    return !this.rows.some((row) => row.cells.some((color) => color !== null));
  }

  private trimEmptyRows(): void {
    while (this.rows.length > 0) {
      const last = this.rows[this.rows.length - 1];
      if (last.cells.some((color) => color !== null)) break;
      this.rows.pop();
    }
  }

  private findCollision(x: number, y: number): Cell | null {
    const reachSq = COLLISION_REACH * COLLISION_REACH;
    for (let row = 0; row < this.rows.length; row += 1) {
      const gridRow = this.rows[row];
      const dy = bubbleY(row) - y;
      if (dy > COLLISION_REACH || dy < -COLLISION_REACH) continue;
      for (let col = 0; col < COLS; col += 1) {
        if (gridRow.cells[col] === null) continue;
        const dx = bubbleX(gridRow.shift, col) - x;
        if (dx > COLLISION_REACH || dx < -COLLISION_REACH) continue;
        if (dx * dx + dy * dy < reachSq) return { row, col };
      }
    }
    return null;
  }

  private isPlaceable(cell: Cell): boolean {
    if (cell.row < 0 || cell.col < 0 || cell.col >= COLS) return false;
    if (cell.row >= this.rows.length) return cell.row === this.rows.length;
    return this.rows[cell.row].cells[cell.col] === null;
  }

  /** Empty neighbour of the hit bubble closest to the flight position. */
  private landingCellFor(hit: Cell, x: number, y: number): Cell | null {
    const candidates = neighborsOf(this.rows, hit.row, hit.col).filter((cell) =>
      this.isPlaceable(cell),
    );
    if (candidates.length > 0) return this.nearestOf(candidates, x, y);

    const maxRow = Math.min(this.rows.length, hit.row + 2);
    for (let row = 0; row <= maxRow; row += 1) {
      const gridRow = this.rows[row];
      if (!gridRow) continue;
      for (let col = 0; col < COLS; col += 1) {
        if (gridRow.cells[col] === null) candidates.push({ row, col });
      }
    }
    if (candidates.length > 0) return this.nearestOf(candidates, x, y);
    return this.nearestEmptyCell({ x, y });
  }

  private nearestOf(cells: readonly Cell[], x: number, y: number): Cell | null {
    let best: Cell | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const cell of cells) {
      const point = cellCenter(this.rows, cell);
      const dx = point.x - x;
      const dy = point.y - y;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = cell;
      }
    }
    return best;
  }

  private findRoofCell(x: number): Cell | null {
    const firstRow = this.rows[0];
    if (firstRow) {
      let best: Cell | null = null;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let col = 0; col < COLS; col += 1) {
        if (firstRow.cells[col] !== null) continue;
        const distance = Math.abs(bubbleX(firstRow.shift, col) - x);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { row: 0, col };
        }
      }
      if (best) return best;
    }
    return this.nearestEmptyCell({ x, y: PLAY_TOP });
  }

  private nearestEmptyCell(point: Point, maxRow = this.rows.length): Cell | null {
    let best: Cell | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let row = 0; row <= maxRow; row += 1) {
      const gridRow = row < this.rows.length ? this.rows[row] : null;
      const shift = gridRow ? gridRow.shift : rowShiftAt(this.rows, row);
      for (let col = 0; col < COLS; col += 1) {
        if (gridRow && gridRow.cells[col] !== null) continue;
        const dx = bubbleX(shift, col) - point.x;
        const dy = bubbleY(row) - point.y;
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { row, col };
        }
      }
    }
    return best;
  }

  private presentColors(): number[] {
    const colors = new Set<number>();
    for (const row of this.rows) {
      for (const color of row.cells) {
        if (color !== null) colors.add(color);
      }
    }
    return [...colors].sort((a, b) => a - b);
  }

  private levelPalette(): number[] {
    return this.paletteForCount(colorCountForLevel(this.level));
  }

  private paletteForCount(count: number): number[] {
    const safe = Math.max(1, Math.min(MAX_COLORS, Math.floor(count)));
    return Array.from({ length: safe }, (_, index) => index);
  }

  private shooterPool(): number[] {
    const present = this.presentColors();
    return present.length > 0 ? present : this.levelPalette();
  }

  private pickShotColor(): number {
    const pool = this.shooterPool();
    return pool[this.randomInt(pool.length)] ?? 0;
  }

  private refreshShooterColors(force = false): void {
    if (this.shot) return;
    const present = this.presentColors();
    const pool = present.length > 0 ? present : this.levelPalette();
    if (force || !pool.includes(this.currentColor)) {
      this.currentColor = pool[this.randomInt(pool.length)] ?? 0;
    }
    if (force || !pool.includes(this.nextColor)) {
      this.nextColor = pool[this.randomInt(pool.length)] ?? 0;
    }
  }

  private randomInt(max: number): number {
    if (max <= 1) return 0;
    const value = this.rng();
    if (!Number.isFinite(value)) return 0;
    return Math.min(max - 1, Math.max(0, Math.floor(value * max)));
  }
}
