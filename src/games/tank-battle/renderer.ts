import {
  BASE_CENTER,
  BASE_MAX_HP,
  BASE_RECT,
  BULLET_RADIUS,
  FIELD_COLS,
  FIELD_ROWS,
  FIELD_SIZE,
  PLAYER_START_X,
  PLAYER_START_Y,
  TANK_SIZE,
  TILE_SIZE,
  WAVE_COUNT,
  type Direction,
  type EnemyKind,
  type RunSummary,
  type Tank,
  type TankBattleEngine,
  type TileKind,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const SAND_TOP = '#ecd9a6';
const SAND_BOTTOM = '#cba86b';
const PANEL_BG = 'rgba(20, 17, 12, 0.9)';
const PANEL_BORDER = 'rgba(255, 244, 214, 0.12)';
const LABEL_COLOR = '#a8a29e';
const VALUE_COLOR = '#fafaf9';
const TEAL = '#5eead4';
const AMBER = '#fbbf24';
const ROSE = '#fb7185';

interface TankPalette {
  body: string;
  light: string;
  dark: string;
  accent: string;
  outline: string;
}

const TANK_PALETTES: Readonly<Record<'player' | EnemyKind, TankPalette>> = {
  player: {
    body: '#0d9488',
    light: '#5eead4',
    dark: '#064e3b',
    accent: '#fef9c3',
    outline: '#042f2e',
  },
  scout: {
    body: '#d97706',
    light: '#fde68a',
    dark: '#78350f',
    accent: '#fff7ed',
    outline: '#451a03',
  },
  grunt: {
    body: '#b91c1c',
    light: '#fca5a5',
    dark: '#5b0d0d',
    accent: '#fee2e2',
    outline: '#3f0707',
  },
  heavy: {
    body: '#7f1d1d',
    light: '#f87171',
    dark: '#3f0a0a',
    accent: '#fca5a5',
    outline: '#2a0505',
  },
};

export interface FieldLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** True when the HUD sits in a side column (wide, short viewports). */
  sideHud: boolean;
  /** True when coarse-pointer controls reserve space below the field. */
  touch: boolean;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  fieldX: number;
  fieldY: number;
  fieldW: number;
  fieldH: number;
  /** Screen pixels per logical field unit (uniform on both axes). */
  scale: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'spark' | 'smoke' | 'dust';
}

export interface VisualState {
  particles: readonly Particle[];
  timeMs: number;
  reducedMotion: boolean;
  highScore: number;
  newRecord: boolean;
  summary: RunSummary | null;
  /** 0..1 red damage flash. */
  hitFlash: number;
  /** 0..1 core damage flash. */
  baseFlash: number;
  shakeX: number;
  shakeY: number;
  bannerText: string;
  /** 0..1 remaining banner time. */
  bannerTimer: number;
}

interface Point {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(Math.max(0, radius), Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  size: number,
  weight: number,
  color: string,
  align: CanvasTextAlign = 'center',
): void {
  let fontSize = size;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (ctx.measureText(text).width <= maxWidth || fontSize <= 8) break;
    fontSize -= 1;
    ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  }
  ctx.fillText(text, x, y);
}

/** Deterministic 0..1 noise for tile decoration, so sand and grass never flicker. */
function tileNoise(col: number, row: number, salt: number): number {
  let hash = (col * 374761393 + row * 668265263 + salt * 2147483647) | 0;
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
  touch: boolean,
): FieldLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 430;
  const pad = compact ? 6 : Math.max(8, Math.min(16, Math.round(Math.min(w, h) * 0.016)));
  const sideHud = w > h * 1.25 && h < 640;

  if (sideHud) {
    const hudW = Math.max(108, Math.min(168, Math.round(w * 0.17)));
    const hudX = pad;
    const hudY = top + pad;
    const availW = Math.max(80, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - pad * 2);
    const size = Math.max(80, Math.min(availW, availH));
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      sideHud: true,
      touch,
      hudX,
      hudY,
      hudW,
      hudH: size,
      fieldX: hudX + hudW + pad + Math.max(0, (availW - size) / 2),
      fieldY: top + pad + Math.max(0, (availH - size) / 2),
      fieldW: size,
      fieldH: size,
      scale: size / FIELD_SIZE,
    };
  }

  const hudH = compact ? 42 : 50;
  const controlH = touch ? (compact ? 112 : 128) : 0;
  const hudX = compact ? 6 : 10;
  const hudY = top + 2;
  const availW = Math.max(60, w - pad * 2);
  const availH = Math.max(80, h - top - hudH - pad * 2 - controlH);
  const size = Math.max(40, Math.min(availW, availH));
  return {
    w,
    h,
    dpr,
    toolbarH: top,
    sideHud: false,
    touch,
    hudX,
    hudY,
    hudW: w - hudX * 2,
    hudH: hudH - 4,
    fieldX: (w - size) / 2,
    fieldY: top + hudH + pad + Math.max(0, (availH - size) / 2),
    fieldW: size,
    fieldH: size,
    scale: size / FIELD_SIZE,
  };
}

/** Maps logical field coordinates to CSS pixels inside the canvas. */
export function fieldToScreen(layout: FieldLayout, x: number, y: number): Point {
  return {
    x: layout.fieldX + x * layout.scale,
    y: layout.fieldY + y * layout.scale,
  };
}

function directionAngle(direction: Direction): number {
  switch (direction) {
    case 'up':
      return 0;
    case 'right':
      return Math.PI / 2;
    case 'down':
      return Math.PI;
    case 'left':
      return -Math.PI / 2;
  }
}

function drawBackdrop(ctx: CanvasRenderingContext2D, layout: FieldLayout): void {
  const gradient = ctx.createLinearGradient(0, 0, layout.w, layout.h);
  gradient.addColorStop(0, '#0c0a08');
  gradient.addColorStop(0.5, '#16120c');
  gradient.addColorStop(1, '#0a0806');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.w, layout.h);

  const warm = ctx.createRadialGradient(
    layout.fieldX + layout.fieldW / 2,
    layout.fieldY + layout.fieldH / 2,
    layout.fieldW * 0.2,
    layout.fieldX + layout.fieldW / 2,
    layout.fieldY + layout.fieldH / 2,
    layout.fieldW * 0.85,
  );
  warm.addColorStop(0, 'rgba(251, 191, 36, 0.08)');
  warm.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, layout.w, layout.h);
}

function drawSand(ctx: CanvasRenderingContext2D, layout: FieldLayout): void {
  const { fieldX: x, fieldY: y, fieldW: w, fieldH: h, scale } = layout;
  const radius = Math.max(8, Math.min(18, 14 * scale * 2));
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  const sand = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
  sand.addColorStop(0, SAND_TOP);
  sand.addColorStop(0.55, '#dfc58f');
  sand.addColorStop(1, SAND_BOTTOM);
  ctx.fillStyle = sand;
  ctx.fillRect(x, y, w, h);

  const tile = TILE_SIZE * scale;
  ctx.strokeStyle = 'rgba(122, 90, 50, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let col = 1; col < FIELD_COLS; col += 1) {
    const px = x + col * tile;
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + h);
  }
  for (let row = 1; row < FIELD_ROWS; row += 1) {
    const py = y + row * tile;
    ctx.moveTo(x, py);
    ctx.lineTo(x + w, py);
  }
  ctx.stroke();

  for (let row = 0; row < FIELD_ROWS; row += 1) {
    for (let col = 0; col < FIELD_COLS; col += 1) {
      for (let speck = 0; speck < 2; speck += 1) {
        const sx = x + (col + tileNoise(col, row, speck * 3 + 1)) * tile;
        const sy = y + (row + tileNoise(col, row, speck * 3 + 2)) * tile;
        const radiusDot = Math.max(0.6, (0.7 + tileNoise(col, row, speck + 9)) * scale * 1.6);
        ctx.fillStyle = speck === 0 ? 'rgba(122, 90, 50, 0.16)' : 'rgba(255, 250, 235, 0.22)';
        ctx.beginPath();
        ctx.arc(sx, sy, radiusDot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const shade = ctx.createRadialGradient(
    x + w / 2,
    y + h / 2,
    w * 0.3,
    x + w / 2,
    y + h / 2,
    w * 0.78,
  );
  shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, 'rgba(43, 26, 9, 0.16)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawBrick(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  col: number,
  row: number,
): void {
  const variation = tileNoise(col, row, 5);
  ctx.save();
  roundRectPath(ctx, x, y, size, size, Math.max(1.5, size * 0.07));
  ctx.fillStyle = '#7c3323';
  ctx.fill();
  ctx.clip();

  const brickW = size / 2;
  const brickH = size / 2;
  for (let brickRow = 0; brickRow < 2; brickRow += 1) {
    const offset = brickRow === 0 ? 0 : -brickW / 2;
    for (let index = -1; index < 3; index += 1) {
      const bx = x + offset + index * brickW + size * 0.035;
      const by = y + brickRow * brickH + size * 0.035;
      const bw = brickW - size * 0.07;
      const bh = brickH - size * 0.07;
      const shade = 0.82 + variation * 0.22 + (brickRow === 0 ? 0.04 : 0);
      ctx.fillStyle = `rgb(${Math.round(178 * shade)}, ${Math.round(88 * shade)}, ${Math.round(
        58 * shade,
      )})`;
      roundRectPath(ctx, bx, by, bw, bh, Math.max(1, size * 0.045));
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 214, 170, 0.18)';
      ctx.fillRect(bx + bw * 0.12, by + bh * 0.12, bw * 0.76, Math.max(1, bh * 0.14));
    }
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(70, 24, 14, 0.6)';
  ctx.lineWidth = Math.max(1, size * 0.035);
  roundRectPath(ctx, x, y, size, size, Math.max(1.5, size * 0.07));
  ctx.stroke();
}

function drawSteel(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.save();
  const plate = ctx.createLinearGradient(x, y, x + size, y + size);
  plate.addColorStop(0, '#8291a8');
  plate.addColorStop(0.45, '#566375');
  plate.addColorStop(1, '#333c49');
  roundRectPath(ctx, x, y, size, size, Math.max(1.5, size * 0.06));
  ctx.fillStyle = plate;
  ctx.fill();

  ctx.strokeStyle = 'rgba(19, 24, 31, 0.8)';
  ctx.lineWidth = Math.max(1, size * 0.045);
  roundRectPath(ctx, x, y, size, size, Math.max(1.5, size * 0.06));
  ctx.stroke();

  const inset = size * 0.18;
  roundRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, size * 0.05);
  ctx.fillStyle = 'rgba(173, 190, 210, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(214, 229, 245, 0.28)';
  ctx.lineWidth = Math.max(1, size * 0.025);
  ctx.stroke();

  ctx.fillStyle = 'rgba(15, 20, 28, 0.75)';
  const rivet = Math.max(1, size * 0.055);
  const corners: Array<[number, number]> = [
    [x + size * 0.12, y + size * 0.12],
    [x + size * 0.88, y + size * 0.12],
    [x + size * 0.12, y + size * 0.88],
    [x + size * 0.88, y + size * 0.88],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, rivet, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(x + size * 0.06, y + size * 0.06, size * 0.88, Math.max(1, size * 0.05));
  ctx.restore();
}

function drawTiles(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  field: readonly TileKind[][],
): void {
  const tile = TILE_SIZE * layout.scale;
  for (let row = 0; row < FIELD_ROWS; row += 1) {
    for (let col = 0; col < FIELD_COLS; col += 1) {
      const kind = field[row]![col]!;
      if (kind !== 'brick' && kind !== 'steel') continue;
      const x = layout.fieldX + col * tile;
      const y = layout.fieldY + row * tile;
      if (kind === 'brick') drawBrick(ctx, x, y, tile, col, row);
      else drawSteel(ctx, x, y, tile);
    }
  }
}

function drawGrassBase(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  field: readonly TileKind[][],
): void {
  const tile = TILE_SIZE * layout.scale;
  for (let row = 0; row < FIELD_ROWS; row += 1) {
    for (let col = 0; col < FIELD_COLS; col += 1) {
      if (field[row]![col] !== 'grass') continue;
      const x = layout.fieldX + col * tile;
      const y = layout.fieldY + row * tile;
      roundRectPath(ctx, x + tile * 0.04, y + tile * 0.04, tile * 0.92, tile * 0.92, tile * 0.16);
      ctx.fillStyle = 'rgba(74, 101, 45, 0.48)';
      ctx.fill();
      for (let blob = 0; blob < 3; blob += 1) {
        const bx = x + (0.2 + tileNoise(col, row, blob + 2) * 0.6) * tile;
        const by = y + (0.2 + tileNoise(col, row, blob + 6) * 0.6) * tile;
        ctx.fillStyle = blob % 2 === 0 ? 'rgba(55, 78, 33, 0.4)' : 'rgba(103, 133, 63, 0.32)';
        ctx.beginPath();
        ctx.ellipse(
          bx,
          by,
          tile * 0.24,
          tile * 0.16,
          tileNoise(col, row, blob) * 2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  }
}

function drawGrassCover(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  field: readonly TileKind[][],
): void {
  const tile = TILE_SIZE * layout.scale;
  ctx.save();
  ctx.lineCap = 'round';
  for (let row = 0; row < FIELD_ROWS; row += 1) {
    for (let col = 0; col < FIELD_COLS; col += 1) {
      if (field[row]![col] !== 'grass') continue;
      const x = layout.fieldX + col * tile;
      const y = layout.fieldY + row * tile;
      for (let blade = 0; blade < 7; blade += 1) {
        const bx = x + (0.1 + tileNoise(col, row, blade + 11) * 0.8) * tile;
        const by = y + (0.22 + tileNoise(col, row, blade + 21) * 0.7) * tile;
        const height = (0.2 + tileNoise(col, row, blade + 31) * 0.24) * tile;
        const lean = (tileNoise(col, row, blade + 41) - 0.5) * tile * 0.22;
        ctx.strokeStyle = blade % 3 === 0 ? 'rgba(52, 74, 31, 0.9)' : 'rgba(104, 140, 61, 0.86)';
        ctx.lineWidth = Math.max(1, tile * 0.035);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + lean * 0.4, by - height * 0.6, bx + lean, by - height);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawCore(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const center = fieldToScreen(layout, BASE_CENTER.x, BASE_CENTER.y);
  const scale = layout.scale;
  const baseSize = BASE_RECT.w * scale;
  const x = layout.fieldX + BASE_RECT.x * scale;
  const y = layout.fieldY + BASE_RECT.y * scale;
  const radius = baseSize / 2;
  const health = state.baseHp / BASE_MAX_HP;
  const destroyed = state.baseHp <= 0;
  const color = destroyed ? '#64748b' : health > 0.66 ? TEAL : health > 0.33 ? AMBER : ROSE;

  ctx.save();
  roundRectPath(
    ctx,
    x - baseSize * 0.04,
    y - baseSize * 0.04,
    baseSize * 1.08,
    baseSize * 1.08,
    baseSize * 0.16,
  );
  ctx.fillStyle = 'rgba(38, 30, 20, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 240, 210, 0.16)';
  ctx.lineWidth = Math.max(1, scale * 2);
  ctx.stroke();

  const inner = ctx.createRadialGradient(
    center.x - radius * 0.2,
    center.y - radius * 0.24,
    radius * 0.1,
    center.x,
    center.y,
    radius * 0.9,
  );
  inner.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
  inner.addColorStop(1, 'rgba(9, 8, 6, 0.35)');
  roundRectPath(
    ctx,
    x + baseSize * 0.08,
    y + baseSize * 0.08,
    baseSize * 0.84,
    baseSize * 0.84,
    baseSize * 0.1,
  );
  ctx.fillStyle = inner;
  ctx.fill();

  const hexRadius = radius * 0.54;
  const pulse = destroyed || visual.reducedMotion ? 1 : 0.9 + Math.sin(visual.timeMs / 320) * 0.1;
  ctx.save();
  if (!destroyed) {
    ctx.shadowColor = color;
    ctx.shadowBlur = radius * (0.35 + (pulse - 0.9) * 1.6);
  }
  ctx.beginPath();
  for (let corner = 0; corner < 6; corner += 1) {
    const angle = -Math.PI / 2 + (corner * Math.PI) / 3;
    const px = center.x + Math.cos(angle) * hexRadius;
    const py = center.y + Math.sin(angle) * hexRadius;
    if (corner === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = destroyed ? 'rgba(51, 65, 85, 0.9)' : 'rgba(8, 47, 46, 0.92)';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, scale * 2.4);
  ctx.stroke();
  ctx.restore();

  const coreRadius = hexRadius * 0.5;
  if (destroyed) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.8)';
    ctx.lineWidth = Math.max(1, scale * 2);
    ctx.beginPath();
    ctx.moveTo(center.x - coreRadius, center.y - coreRadius);
    ctx.lineTo(center.x + coreRadius, center.y + coreRadius);
    ctx.moveTo(center.x + coreRadius, center.y - coreRadius);
    ctx.lineTo(center.x - coreRadius, center.y + coreRadius);
    ctx.stroke();
  } else {
    const core = ctx.createRadialGradient(
      center.x - coreRadius * 0.3,
      center.y - coreRadius * 0.35,
      coreRadius * 0.1,
      center.x,
      center.y,
      coreRadius,
    );
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.4, color);
    core.addColorStop(1, 'rgba(14, 116, 144, 0.9)');
    ctx.beginPath();
    ctx.arc(center.x, center.y, coreRadius * pulse, 0, Math.PI * 2);
    ctx.fillStyle = core;
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(
      center.x - coreRadius * 0.24,
      center.y - coreRadius * 0.26,
      coreRadius * 0.16,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  const pipW = baseSize * 0.16;
  const pipH = Math.max(3, baseSize * 0.06);
  const pipGap = baseSize * 0.06;
  const totalW = pipW * BASE_MAX_HP + pipGap * (BASE_MAX_HP - 1);
  let pipX = center.x - totalW / 2;
  for (let index = 0; index < BASE_MAX_HP; index += 1) {
    roundRectPath(ctx, pipX, y + baseSize * 0.88, pipW, pipH, pipH / 2);
    ctx.fillStyle = index < state.baseHp ? color : 'rgba(120, 113, 108, 0.4)';
    ctx.fill();
    pipX += pipW + pipGap;
  }

  if (visual.baseFlash > 0.02) {
    roundRectPath(ctx, x, y, baseSize, baseSize, baseSize * 0.14);
    ctx.fillStyle = `rgba(248, 113, 113, ${Math.min(0.55, visual.baseFlash * 0.55)})`;
    ctx.fill();
  }
  ctx.restore();
}

function drawTank(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  tank: Tank,
  visual: VisualState,
): void {
  const palette = TANK_PALETTES[tank.kind];
  const center = fieldToScreen(layout, tank.x, tank.y);
  const size = TANK_SIZE * layout.scale;
  const angle = directionAngle(tank.dir);

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(angle);

  if (tank.shield > 0) {
    const pulse = visual.reducedMotion ? 0.5 : 0.42 + Math.sin(visual.timeMs / 120) * 0.16;
    ctx.save();
    ctx.strokeStyle =
      tank.side === 'player'
        ? `rgba(165, 243, 252, ${pulse + 0.2})`
        : `rgba(254, 202, 202, ${pulse})`;
    ctx.lineWidth = Math.max(1.2, size * 0.055);
    ctx.setLineDash([size * 0.16, size * 0.1]);
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.fillStyle = tank.side === 'player' ? '#1f2b28' : '#2a1411';
  roundRectPath(ctx, -size * 0.48, -size * 0.46, size * 0.2, size * 0.92, size * 0.08);
  ctx.fill();
  roundRectPath(ctx, size * 0.28, -size * 0.46, size * 0.2, size * 0.92, size * 0.08);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = Math.max(0.8, size * 0.02);
  ctx.beginPath();
  for (let tread = -2; tread <= 2; tread += 1) {
    const ty = tread * size * 0.16;
    ctx.moveTo(-size * 0.45, ty);
    ctx.lineTo(-size * 0.31, ty);
    ctx.moveTo(size * 0.31, ty);
    ctx.lineTo(size * 0.45, ty);
  }
  ctx.stroke();

  const body = ctx.createLinearGradient(0, -size * 0.42, 0, size * 0.42);
  body.addColorStop(0, palette.light);
  body.addColorStop(0.42, palette.body);
  body.addColorStop(1, palette.dark);
  roundRectPath(ctx, -size * 0.34, -size * 0.4, size * 0.68, size * 0.8, size * 0.12);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = Math.max(1, size * 0.045);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  roundRectPath(ctx, -size * 0.26, -size * 0.34, size * 0.52, size * 0.14, size * 0.05);
  ctx.fill();

  ctx.save();
  ctx.translate(0, -size * 0.02);
  ctx.fillStyle = palette.body;
  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = Math.max(1, size * 0.04);
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.075, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = palette.dark;
  roundRectPath(ctx, -size * 0.075, -size * 0.62, size * 0.15, size * 0.44, size * 0.05);
  ctx.fill();
  ctx.strokeStyle = palette.light;
  ctx.lineWidth = Math.max(0.8, size * 0.025);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
  roundRectPath(ctx, -size * 0.05, -size * 0.6, size * 0.045, size * 0.34, size * 0.03);
  ctx.fill();
  ctx.restore();

  if (tank.kind === 'heavy') {
    const pips = tank.maxHp;
    for (let index = 0; index < pips; index += 1) {
      const px = -size * 0.18 + index * size * 0.16;
      roundRectPath(ctx, px, size * 0.3, size * 0.11, size * 0.09, size * 0.03);
      ctx.fillStyle = index < tank.hp ? palette.light : 'rgba(0, 0, 0, 0.35)';
      ctx.fill();
    }
  }

  if (tank.side === 'player') {
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.3);
    ctx.lineTo(size * 0.06, -size * 0.16);
    ctx.lineTo(size * 0.16, -size * 0.16);
    ctx.lineTo(size * 0.08, -size * 0.07);
    ctx.lineTo(size * 0.11, size * 0.04);
    ctx.lineTo(0, -size * 0.02);
    ctx.lineTo(-size * 0.11, size * 0.04);
    ctx.lineTo(-size * 0.08, -size * 0.07);
    ctx.lineTo(-size * 0.16, -size * 0.16);
    ctx.lineTo(-size * 0.06, -size * 0.16);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawBullets(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
): void {
  const scale = layout.scale;
  for (const bullet of engine.state.bullets) {
    const point = fieldToScreen(layout, bullet.x, bullet.y);
    const speed = Math.hypot(bullet.vx, bullet.vy) || 1;
    const dirX = bullet.vx / speed;
    const dirY = bullet.vy / speed;
    const trail = Math.max(6, TILE_SIZE * scale * 0.36);
    const color =
      bullet.side === 'player' ? 'rgba(204, 251, 241, 0.6)' : 'rgba(254, 202, 202, 0.6)';
    const core = bullet.side === 'player' ? '#ecfeff' : '#fff1f2';

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.4, BULLET_RADIUS * scale * 0.9);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(point.x - dirX * trail, point.y - dirY * trail);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();

    ctx.shadowColor =
      bullet.side === 'player' ? 'rgba(94, 234, 212, 0.9)' : 'rgba(251, 113, 133, 0.9)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(2, BULLET_RADIUS * scale * 1.5), 0, Math.PI * 2);
    ctx.fillStyle = core;
    ctx.fill();
    ctx.restore();
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const point = fieldToScreen(layout, particle.x, particle.y);
    const radius = Math.max(
      0.8,
      particle.size * layout.scale * (particle.kind === 'smoke' ? 1.9 : 0.8),
    );
    ctx.globalAlpha = particle.kind === 'smoke' ? alpha * 0.34 : alpha * 0.92;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFieldFrame(ctx: CanvasRenderingContext2D, layout: FieldLayout): void {
  const { fieldX: x, fieldY: y, fieldW: w, fieldH: h } = layout;
  const radius = Math.max(8, Math.min(18, 14 * layout.scale * 2));
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(64, 42, 18, 0.9)';
  ctx.lineWidth = Math.max(2, layout.scale * 3);
  ctx.stroke();
  roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, Math.max(5, radius - 2));
  ctx.strokeStyle = 'rgba(255, 246, 221, 0.32)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawHearts(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  lives: number,
  maxLives: number,
): void {
  for (let index = 0; index < maxLives; index += 1) {
    const cx = x + index * size * 1.32;
    const filled = index < lives;
    ctx.save();
    ctx.translate(cx, y);
    ctx.beginPath();
    ctx.moveTo(0, size * 0.32);
    ctx.bezierCurveTo(-size * 0.62, -size * 0.16, -size * 0.36, -size * 0.58, 0, -size * 0.28);
    ctx.bezierCurveTo(size * 0.36, -size * 0.58, size * 0.62, -size * 0.16, 0, size * 0.32);
    ctx.closePath();
    ctx.fillStyle = filled ? ROSE : 'rgba(120, 113, 108, 0.35)';
    ctx.fill();
    if (!filled) {
      ctx.strokeStyle = 'rgba(214, 211, 209, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(-size * 0.16, -size * 0.2, size * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawCorePips(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  hp: number,
): void {
  const gap = Math.max(2, width * 0.1);
  const pipW = (width - gap * (BASE_MAX_HP - 1)) / BASE_MAX_HP;
  for (let index = 0; index < BASE_MAX_HP; index += 1) {
    const px = x + index * (pipW + gap);
    roundRectPath(ctx, px, y, pipW, height, height / 2);
    ctx.fillStyle = index < hp ? TEAL : 'rgba(120, 113, 108, 0.35)';
    ctx.fill();
  }
}

function drawTopHud(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const x = layout.hudX;
  const y = layout.hudY;
  const w = layout.hudW;
  const h = layout.hudH;
  const compact = layout.w < 430;
  const line1 = y + h * 0.34;
  const line2 = y + h * 0.76;

  roundRectPath(ctx, x, y, w, h, 12);
  ctx.fillStyle = PANEL_BG;
  ctx.fill();
  ctx.strokeStyle = PANEL_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  const heartSize = compact ? 10 : 11;
  drawHearts(ctx, x + 14, line1, heartSize, state.lives, 3);

  ctx.save();
  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    `第 ${state.wave} / ${WAVE_COUNT} 波`,
    x + w * 0.5,
    line1 - 1,
    w * 0.32,
    compact ? 11 : 12,
    800,
    '#fef3c7',
  );

  const baseWidth = compact ? 48 : 58;
  const baseX = x + w - (compact ? 12 : 16) - baseWidth;
  fitText(ctx, '基地', baseX - 6, line1 - 1, 28, compact ? 9.5 : 10.5, 700, LABEL_COLOR, 'right');
  drawCorePips(ctx, baseX, line1 - 4, baseWidth, 7, state.baseHp);
  ctx.restore();

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('得分', x + 14, line2);
  const labelWidth = ctx.measureText('得分').width;
  ctx.font = `800 ${compact ? 13 : 15}px ${FONT_FAMILY}`;
  ctx.fillStyle = VALUE_COLOR;
  ctx.fillText(String(state.score), x + 14 + labelWidth + 6, line2);

  ctx.textAlign = 'right';
  const bestX = x + w - 14;
  ctx.font = `800 ${compact ? 11 : 12.5}px ${FONT_FAMILY}`;
  const bestWidth = ctx.measureText(String(visual.highScore)).width;
  ctx.font = `700 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('最高', bestX - bestWidth - 6, line2);
  ctx.font = `800 ${compact ? 11 : 12.5}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fcd34d';
  ctx.fillText(String(visual.highScore), bestX, line2);
  ctx.restore();
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const x = layout.hudX;
  const y = layout.hudY;
  const w = layout.hudW;
  const h = layout.hudH;
  const pad = 12;

  roundRectPath(ctx, x, y, w, h, 14);
  ctx.fillStyle = PANEL_BG;
  ctx.fill();
  ctx.strokeStyle = PANEL_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  const innerW = w - pad * 2;
  let cy = y + pad + 4;

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.font = `800 10px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('生命', x + pad, cy);
  cy += 16;
  drawHearts(ctx, x + pad + 5, cy + 6, 11, state.lives, 3);
  cy += 26;

  ctx.font = `800 10px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('波次', x + pad, cy);
  cy += 15;
  fitText(ctx, `${state.wave} / ${WAVE_COUNT}`, x + pad, cy, innerW, 22, 900, '#fef3c7', 'left');
  cy += 30;

  ctx.font = `800 10px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('基地', x + pad, cy);
  cy += 16;
  drawCorePips(ctx, x + pad, cy, innerW, 8, state.baseHp);
  cy += 24;

  ctx.strokeStyle = 'rgba(255, 244, 214, 0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + pad, cy);
  ctx.lineTo(x + w - pad, cy);
  ctx.stroke();
  cy += 14;

  ctx.font = `800 10px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('得分', x + pad, cy);
  cy += 15;
  fitText(ctx, String(state.score), x + pad, cy, innerW, 24, 900, VALUE_COLOR, 'left');
  cy += 32;

  ctx.font = `800 10px ${FONT_FAMILY}`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText('最高', x + pad, cy);
  cy += 15;
  fitText(ctx, String(visual.highScore), x + pad, cy, innerW, 18, 800, '#fcd34d', 'left');
  cy += 26;

  if (h >= 300) {
    const remaining = state.enemiesLeftToSpawn + state.enemies.length;
    ctx.font = `700 10px ${FONT_FAMILY}`;
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(`剩余敌军 ${remaining}`, x + pad, cy);
    cy += 20;
  }

  if (layout.w >= 720 && !layout.touch && h >= 320) {
    ctx.font = `600 9.5px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(168, 162, 158, 0.8)';
    ctx.fillText('WASD 移动 · 空格射击', x + pad, cy);
    cy += 14;
    ctx.fillText('R 重开', x + pad, cy);
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
  visual: VisualState,
): void {
  if (layout.sideHud) drawSideHud(ctx, layout, engine, visual);
  else drawTopHud(ctx, layout, engine, visual);
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: FieldLayout, visual: VisualState): void {
  if (!visual.bannerText || visual.bannerTimer <= 0) return;
  const alpha = clamp(visual.bannerTimer * 2.4, 0, 1);
  const compact = layout.w < 430;
  const size = compact ? 12 : 13.5;
  const padX = compact ? 12 : 16;
  const height = compact ? 26 : 30;
  const centerX = layout.fieldX + layout.fieldW / 2;
  const top = layout.fieldY + Math.max(10, layout.fieldH * 0.045);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${size}px ${FONT_FAMILY}`;
  const width = Math.min(layout.fieldW - 20, ctx.measureText(visual.bannerText).width + padX * 2);
  roundRectPath(ctx, centerX - width / 2, top, width, height, height / 2);
  ctx.fillStyle = 'rgba(14, 12, 9, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  fitText(ctx, visual.bannerText, centerX, top + height / 2 + 1, width - padX * 2, size, 800, TEAL);
  ctx.restore();
}

function drawRespawnHint(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
): void {
  const state = engine.state;
  if (state.player || state.status !== 'playing' || state.respawnTimer <= 0) return;
  const point = fieldToScreen(layout, PLAYER_START_X, PLAYER_START_Y - 40);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    `重生 ${Math.max(0, state.respawnTimer).toFixed(1)}s`,
    point.x,
    point.y,
    layout.fieldW * 0.5,
    12,
    800,
    '#fef3c7',
  );
  ctx.restore();
}

function drawIdleOverlay(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  const compact = layout.w < 430;
  ctx.save();
  ctx.fillStyle = 'rgba(7, 6, 4, 0.58)';
  ctx.fillRect(0, 0, layout.w, layout.h);

  const cardW = Math.min(layout.w - 24, compact ? 310 : 392);
  const cardH = compact ? 216 : 232;
  const cardX = (layout.w - cardW) / 2;
  const cardY = Math.max(layout.toolbarH + 8, (layout.h - cardH) / 2);

  const background = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
  background.addColorStop(0, 'rgba(28, 23, 16, 0.97)');
  background.addColorStop(1, 'rgba(16, 14, 10, 0.97)');
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.fillStyle = background;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const centreX = layout.w / 2;
  let cy = cardY + (compact ? 34 : 40);
  const titleGradient = ctx.createLinearGradient(centreX - 80, cy, centreX + 80, cy);
  titleGradient.addColorStop(0, '#5eead4');
  titleGradient.addColorStop(0.6, '#fef3c7');
  titleGradient.addColorStop(1, '#fbbf24');
  ctx.font = `900 ${compact ? 28 : 32}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = titleGradient;
  ctx.fillText('坦克对战', centreX, cy);
  cy += compact ? 26 : 30;
  fitText(ctx, 'TANK BATTLE · 守住能量核心', centreX, cy, cardW - 32, 10, 800, '#a8a29e');
  cy += compact ? 26 : 30;

  const lines = layout.touch
    ? ['左下方向键移动 · 右下按钮开火', '砖墙可击穿 · 钢墙与核心不可摧毁']
    : ['WASD / 方向键移动 · 空格 / J 射击', '砖墙可击穿 · 钢墙与核心不可摧毁'];
  for (const line of lines) {
    fitText(ctx, line, centreX, cy, cardW - 36, compact ? 11 : 12, 600, '#d6d3d1');
    cy += compact ? 18 : 20;
  }
  cy += compact ? 8 : 10;

  const pillW = Math.min(cardW - 36, compact ? 232 : 264);
  const pillH = compact ? 32 : 35;
  roundRectPath(ctx, centreX - pillW / 2, cy - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(20, 184, 166, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.6)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  fitText(
    ctx,
    layout.touch ? '点击屏幕开始' : '按 Enter 或点击开始',
    centreX,
    cy + 1,
    pillW - 18,
    compact ? 11.5 : 12.5,
    800,
    TEAL,
  );
  cy += pillH / 2 + (compact ? 16 : 18);

  const bestText = visual.highScore > 0 ? `最高分 ${visual.highScore}` : '还没有纪录，打出第一局吧';
  fitText(ctx, bestText, centreX, cy, cardW - 32, compact ? 10 : 11, 600, '#a8a29e');
  ctx.restore();
}

function drawFinishedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
  engine: TankBattleEngine,
): void {
  const compact = layout.w < 430;
  const state = engine.state;
  const victory = state.outcome === 'victory';
  ctx.save();
  ctx.fillStyle = 'rgba(7, 6, 4, 0.68)';
  ctx.fillRect(0, 0, layout.w, layout.h);

  const cardW = Math.min(layout.w - 24, compact ? 310 : 386);
  const cardH = compact ? 244 : 264;
  const cardX = (layout.w - cardW) / 2;
  const cardY = Math.max(layout.toolbarH + 8, (layout.h - cardH) / 2);
  const accent = victory ? TEAL : ROSE;

  const background = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
  background.addColorStop(0, 'rgba(28, 23, 16, 0.97)');
  background.addColorStop(1, 'rgba(14, 12, 9, 0.97)');
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.fillStyle = background;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = victory ? 'rgba(94, 234, 212, 0.55)' : 'rgba(251, 113, 133, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const centreX = layout.w / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let cy = cardY + (compact ? 36 : 42);
  fitText(
    ctx,
    victory ? '防线守住了！' : '基地失守',
    centreX,
    cy,
    cardW - 32,
    compact ? 26 : 30,
    900,
    accent,
  );
  cy += compact ? 42 : 48;

  fitText(ctx, String(state.score), centreX, cy, cardW - 40, compact ? 34 : 40, 900, VALUE_COLOR);
  cy += compact ? 26 : 30;
  fitText(
    ctx,
    `抵达第 ${state.wave} 波 · 击毁 ${state.kills} 辆`,
    centreX,
    cy,
    cardW - 36,
    compact ? 12 : 13,
    600,
    '#d6d3d1',
  );
  cy += compact ? 24 : 27;

  const best = visual.newRecord ? `新纪录！最高分 ${state.score}` : `最高分 ${visual.highScore}`;
  fitText(
    ctx,
    best,
    centreX,
    cy,
    cardW - 36,
    compact ? 12 : 13,
    700,
    visual.newRecord ? AMBER : '#a8a29e',
  );
  cy += compact ? 34 : 38;

  const pillW = Math.min(cardW - 36, compact ? 232 : 264);
  const pillH = compact ? 32 : 35;
  roundRectPath(ctx, centreX - pillW / 2, cy - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = victory ? 'rgba(20, 184, 166, 0.16)' : 'rgba(251, 113, 133, 0.14)';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  fitText(
    ctx,
    layout.touch ? '点击屏幕再来一局' : '点击或按 Enter 再来一局',
    centreX,
    cy + 1,
    pillW - 18,
    compact ? 11.5 : 12.5,
    800,
    '#f5f5f4',
  );
  ctx.restore();
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: TankBattleEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  drawBackdrop(ctx, layout);

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawSand(ctx, layout);
  ctx.save();
  const radius = Math.max(8, Math.min(18, 14 * layout.scale * 2));
  roundRectPath(ctx, layout.fieldX, layout.fieldY, layout.fieldW, layout.fieldH, radius);
  ctx.clip();
  drawGrassBase(ctx, layout, state.field);
  drawTiles(ctx, layout, state.field);
  drawCore(ctx, layout, engine, visual);
  if (state.player) drawTank(ctx, layout, state.player, visual);
  for (const enemy of state.enemies) drawTank(ctx, layout, enemy, visual);
  drawBullets(ctx, layout, engine);
  drawGrassCover(ctx, layout, state.field);
  drawParticles(ctx, layout, visual);
  drawRespawnHint(ctx, layout, engine);
  if (visual.hitFlash > 0.02) {
    ctx.fillStyle = `rgba(248, 113, 113, ${Math.min(0.3, visual.hitFlash * 0.3)})`;
    ctx.fillRect(layout.fieldX, layout.fieldY, layout.fieldW, layout.fieldH);
  }
  ctx.restore();
  drawFieldFrame(ctx, layout);
  drawBanner(ctx, layout, visual);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);

  if (state.status === 'idle') drawIdleOverlay(ctx, layout, visual);
  else if (state.status === 'finished') drawFinishedOverlay(ctx, layout, visual, engine);
}
