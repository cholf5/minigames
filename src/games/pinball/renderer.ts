import {
  BALL_RADIUS,
  BALLS_PER_GAME,
  BUMPERS,
  KICK_PADS,
  LANE_BOTTOM_Y,
  LANE_TOP_Y,
  LANE_WALL_X,
  LAUNCH_X,
  LAUNCH_Y,
  TABLE_ASPECT,
  TABLE_HEIGHT,
  TABLE_WALLS,
  TABLE_WIDTH,
  TARGETS,
  WALL_BOTTOM,
  WALL_LEFT,
  WALL_RIGHT,
  WALL_TOP,
  flipperTip,
  type PinballEngine,
  type PinballState,
  type Point,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export interface PinballLayout {
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** Tall, narrow viewport: HUD above the table. */
  sideHud: boolean;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  tableX: number;
  tableY: number;
  tableW: number;
  tableH: number;
  /** Screen pixels per logical table unit (uniform on both axes). */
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
}

export interface ScorePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  paused: boolean;
  best: number;
  newBest: boolean;
  trail: readonly Point[];
  particles: readonly Particle[];
  popups: readonly ScorePopup[];
  bumperFlash: readonly number[];
  targetFlash: readonly number[];
  padFlash: readonly number[];
  leftFlipperFlash: number;
  rightFlipperFlash: number;
  message: string | null;
}

const BUMPER_COLORS = [
  { main: '#a78bfa', light: '#ede9fe', glow: 'rgba(167, 139, 250, 0.55)' },
  { main: '#22d3ee', light: '#cffafe', glow: 'rgba(34, 211, 238, 0.5)' },
  { main: '#f472b6', light: '#fce7f3', glow: 'rgba(244, 114, 182, 0.5)' },
] as const;

const TARGET_COLORS = {
  lit: { main: '#fbbf24', light: '#fffbeb', glow: 'rgba(251, 191, 36, 0.65)' },
  dark: { main: '#475569', light: '#94a3b8', glow: 'rgba(100, 116, 139, 0.32)' },
} as const;

const NEON_CYAN = '#22d3ee';
const NEON_PINK = '#f472b6';
const NEON_GOLD = '#fbbf24';
const TABLE_BG_TOP = '#0a0818';
const TABLE_BG_BOTTOM = '#120a24';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatScore(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fontOf(size: number, weight: number | string = 700): string {
  return `${weight} ${Math.max(6, Math.round(size))}px ${FONT_FAMILY}`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Responsive layout: HUD on top in portrait, in a side column on wide stages. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
  bottomInset = 0,
): PinballLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = clamp(toolbarH, 0, h * 0.22);
  const bottom = clamp(bottomInset, 0, h * 0.38);
  const pad = clamp(Math.min(w, h) * 0.022, 5, 16);
  const compact = w < 430;
  const sideHud = w > h * 1.2 && h - top - bottom < 680;

  if (sideHud) {
    const hudW = clamp(Math.round(w * 0.15), 104, 158);
    const hudX = pad;
    const availW = Math.max(60, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - bottom - pad * 2);
    const tableW = Math.max(60, Math.min(availW, availH * TABLE_ASPECT));
    const tableH = tableW / TABLE_ASPECT;
    const tableX = hudX + hudW + pad + Math.max(0, (availW - tableW) / 2);
    const tableY = top + pad + Math.max(0, (availH - tableH) / 2);
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      sideHud: true,
      hudX,
      hudY: tableY,
      hudW,
      hudH: tableH,
      tableX,
      tableY,
      tableW,
      tableH,
      scale: tableW / TABLE_WIDTH,
    };
  }

  const hudH = compact ? 48 : 56;
  const hudX = pad;
  const hudY = top + pad * 0.4;
  const hudW = Math.max(60, w - pad * 2);
  const availTop = hudY + hudH + pad;
  const availW = Math.max(80, w - pad * 2);
  const availH = Math.max(80, h - bottom - pad - availTop);
  const tableW = Math.max(60, Math.min(availW, availH * TABLE_ASPECT));
  const tableH = tableW / TABLE_ASPECT;
  const tableX = (w - tableW) / 2;
  const tableY = availTop + Math.max(0, (availH - tableH) / 2);
  return {
    w,
    h,
    dpr,
    toolbarH: top,
    sideHud: false,
    hudX,
    hudY,
    hudW,
    hudH,
    tableX,
    tableY,
    tableW,
    tableH,
    scale: tableW / TABLE_WIDTH,
  };
}

/** Converts a logical table point into CSS pixels. */
export function tableToScreen(layout: PinballLayout, x: number, y: number): Point {
  return { x: layout.tableX + x * layout.scale, y: layout.tableY + y * layout.scale };
}

function drawBackdrop(ctx: CanvasRenderingContext2D, layout: PinballLayout): void {
  const { w, h } = layout;
  const background = ctx.createLinearGradient(0, 0, w, h);
  background.addColorStop(0, '#05030e');
  background.addColorStop(0.5, '#090616');
  background.addColorStop(1, '#04020b');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, h);

  const glowCyan = ctx.createRadialGradient(w * 0.15, h * 0.1, 0, w * 0.15, h * 0.1, h * 0.7);
  glowCyan.addColorStop(0, 'rgba(34, 211, 238, 0.12)');
  glowCyan.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = glowCyan;
  ctx.fillRect(0, 0, w, h);

  const glowPink = ctx.createRadialGradient(w * 0.88, h * 0.95, 0, w * 0.88, h * 0.95, h * 0.65);
  glowPink.addColorStop(0, 'rgba(244, 114, 182, 0.12)');
  glowPink.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = glowPink;
  ctx.fillRect(0, 0, w, h);

  // Faint diagonal grid.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = 'rgba(99, 102, 241, 0.5)';
  ctx.lineWidth = 1;
  const step = Math.max(26, Math.round(Math.min(w, h) * 0.085));
  for (let x = -h; x < w + h; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + h, h);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHudPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  roundRectPath(ctx, x, y, w, h, Math.min(14, h * 0.28));
  const panel = ctx.createLinearGradient(0, y, 0, y + h);
  panel.addColorStop(0, 'rgba(23, 18, 46, 0.9)');
  panel.addColorStop(1, 'rgba(12, 9, 26, 0.9)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  roundRectPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.min(12, h * 0.24));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawBallIcons(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  ballsLeft: number,
  gap: number,
): void {
  for (let index = 0; index < BALLS_PER_GAME; index += 1) {
    const cx = x + index * (radius * 2 + gap);
    const alive = index < ballsLeft;
    ctx.beginPath();
    ctx.arc(cx, y, radius, 0, Math.PI * 2);
    if (alive) {
      const body = ctx.createRadialGradient(
        cx - radius * 0.3,
        y - radius * 0.35,
        radius * 0.1,
        cx,
        y,
        radius,
      );
      body.addColorStop(0, '#fffdf5');
      body.addColorStop(0.55, '#fde68a');
      body.addColorStop(1, '#f59e0b');
      ctx.fillStyle = body;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 251, 235, 0.85)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(100, 116, 139, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

function drawTopHud(
  ctx: CanvasRenderingContext2D,
  layout: PinballLayout,
  state: PinballState,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  drawHudPanel(ctx, x, y, w, h);

  const compact = w < 320;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = fontOf(compact ? 9 : 10, 700);
  ctx.fillText('得分', x + 12, y + 14);

  ctx.fillStyle = '#f8fafc';
  ctx.font = fontOf(compact ? 18 : 22, 900);
  ctx.shadowColor = 'rgba(34, 211, 238, 0.4)';
  ctx.shadowBlur = 10;
  ctx.fillText(formatScore(state.score), x + 12, y + h * 0.62);
  ctx.shadowBlur = 0;

  const rightX = x + w - 12;
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = fontOf(compact ? 9 : 10, 700);
  ctx.fillText(`最高 ${formatScore(visual.best)}`, rightX, y + 14);

  const lit = state.litTargets.filter(Boolean).length;
  ctx.fillStyle = lit === state.litTargets.length ? NEON_GOLD : 'rgba(226, 232, 240, 0.8)';
  ctx.font = fontOf(compact ? 9 : 10, 700);
  ctx.fillText(`灯 ${lit}/${state.litTargets.length}`, rightX, y + h * 0.62);

  const dotRadius = compact ? 3.4 : 4;
  const ballsWidth = BALLS_PER_GAME * (dotRadius * 2 + 4) - 4;
  const ballsX = rightX - ballsWidth + dotRadius;
  drawBallIcons(ctx, ballsX, y + h - 12, dotRadius, state.ballsLeft, 4);

  if (visual.message) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
    ctx.font = fontOf(compact ? 9 : 10, 700);
    ctx.fillText(visual.message, x + w / 2, y + 14);
  }
  ctx.restore();
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: PinballLayout,
  state: PinballState,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  drawHudPanel(ctx, x, y, w, h);

  const centerX = x + w / 2;
  const small = w < 128;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = fontOf(small ? 9 : 10, 700);
  ctx.fillText('得分', centerX, y + 18);

  ctx.fillStyle = '#f8fafc';
  ctx.font = fontOf(clamp(w * 0.18, 20, 30), 900);
  ctx.shadowColor = 'rgba(34, 211, 238, 0.4)';
  ctx.shadowBlur = 12;
  ctx.fillText(formatScore(state.score), centerX, y + 42);
  ctx.shadowBlur = 0;

  const row = Math.max(26, h * 0.16);
  let rowY = y + 88;
  ctx.font = fontOf(small ? 9 : 10, 700);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText('最高', centerX, rowY);
  ctx.fillStyle = '#fde68a';
  ctx.font = fontOf(small ? 12 : 14, 800);
  ctx.fillText(formatScore(visual.best), centerX, rowY + 17);

  rowY += row;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = fontOf(small ? 9 : 10, 700);
  ctx.fillText('剩余球', centerX, rowY);
  drawBallIcons(ctx, centerX - (BALLS_PER_GAME * 12 - 4) / 2 + 4, rowY + 20, 4, state.ballsLeft, 4);

  if (h >= 240) {
    rowY += row;
    const lit = state.litTargets.filter(Boolean).length;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = fontOf(small ? 9 : 10, 700);
    ctx.fillText('目标灯', centerX, rowY);
    ctx.fillStyle = lit === state.litTargets.length ? NEON_GOLD : '#e2e8f0';
    ctx.font = fontOf(small ? 12 : 14, 800);
    ctx.fillText(`${lit}/${state.litTargets.length}`, centerX, rowY + 17);
  }

  if (h >= 220) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.font = fontOf(small ? 8 : 9, 600);
    ctx.textAlign = 'left';
    const hints = ['A / D', '← / →', '空格发射'];
    hints.forEach((hint, index) => {
      ctx.fillText(hint, x + 10, y + h - 58 + index * 13);
    });
    ctx.textAlign = 'center';
  }
  if (visual.message && h >= 200) {
    ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
    ctx.font = fontOf(small ? 8 : 9, 700);
    ctx.fillText(visual.message, centerX, y + h - 16);
  }
  ctx.restore();
}

function drawPlayfieldInterior(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  const time = visual.timeMs / 1000;
  const interior = ctx.createLinearGradient(0, WALL_TOP, 0, WALL_BOTTOM);
  interior.addColorStop(0, TABLE_BG_TOP);
  interior.addColorStop(0.55, '#0d081c');
  interior.addColorStop(1, TABLE_BG_BOTTOM);
  roundRectPath(ctx, WALL_LEFT - 6, WALL_TOP - 6, WALL_RIGHT - WALL_LEFT + 12, 760, 24);
  ctx.fillStyle = interior;
  ctx.fill();

  // Soft light pools behind the scoring cluster.
  const centerGlow = ctx.createRadialGradient(230, 300, 0, 230, 300, 240);
  centerGlow.addColorStop(0, 'rgba(124, 58, 237, 0.16)');
  centerGlow.addColorStop(1, 'rgba(124, 58, 237, 0)');
  ctx.fillStyle = centerGlow;
  ctx.fillRect(WALL_LEFT, WALL_TOP, WALL_RIGHT - WALL_LEFT, 500);

  // Decorative arcs at the top of the playfield.
  ctx.save();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
  ctx.lineWidth = 1.2;
  for (let index = 0; index < 3; index += 1) {
    ctx.beginPath();
    ctx.arc(230, 330, 150 + index * 26, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
  }

  // Faint lane guides running down the table.
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.1)';
  ctx.lineWidth = 1;
  for (let index = 0; index < 4; index += 1) {
    const offset = 70 + index * 26;
    ctx.beginPath();
    ctx.moveTo(WALL_LEFT + 18, 300 + offset);
    ctx.quadraticCurveTo(230, 380 + offset, WALL_RIGHT - 18, 300 + offset);
    ctx.stroke();
  }
  ctx.restore();

  // Drain glow between the flippers.
  const drain = ctx.createRadialGradient(230, 778, 0, 230, 778, 90);
  drain.addColorStop(0, 'rgba(244, 63, 94, 0.2)');
  drain.addColorStop(1, 'rgba(244, 63, 94, 0)');
  ctx.fillStyle = drain;
  ctx.fillRect(120, 700, 220, 92);

  // Tiny stars that do not animate when reduced motion is requested.
  ctx.save();
  const shimmer = visual.reducedMotion ? 0 : Math.sin(time * 1.7) * 0.06;
  for (let index = 0; index < 26; index += 1) {
    const sx = WALL_LEFT + 12 + ((index * 83) % (WALL_RIGHT - WALL_LEFT - 24));
    const sy = 120 + ((index * 137) % 560);
    const alpha = 0.1 + ((index * 37) % 10) / 40 + shimmer;
    ctx.fillStyle = `rgba(196, 181, 253, ${clamp(alpha, 0.05, 0.3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, index % 3 === 0 ? 1.4 : 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Launch lane shading.
  const lane = ctx.createLinearGradient(LANE_WALL_X, 0, WALL_RIGHT, 0);
  lane.addColorStop(0, 'rgba(251, 191, 36, 0.03)');
  lane.addColorStop(0.55, 'rgba(251, 191, 36, 0.08)');
  lane.addColorStop(1, 'rgba(251, 191, 36, 0.02)');
  ctx.fillStyle = lane;
  ctx.fillRect(LANE_WALL_X, LANE_TOP_Y, WALL_RIGHT - LANE_WALL_X, LANE_BOTTOM_Y - LANE_TOP_Y);

  // Lit-target progress strip under the top arch.
  const lit = state.litTargets.filter(Boolean).length;
  if (lit > 0) {
    ctx.fillStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.fillRect(WALL_LEFT + 40, 104, ((WALL_RIGHT - WALL_LEFT - 80) * lit) / 3, 2);
  }
}

function drawWalls(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const wall of TABLE_WALLS) {
    const isLane = wall.x1 === LANE_WALL_X && wall.x2 === LANE_WALL_X;
    const isLaneBottom = wall.y1 === LANE_BOTTOM_Y && wall.y2 === LANE_BOTTOM_Y;
    const color = isLane || isLaneBottom ? NEON_GOLD : NEON_CYAN;
    const glow = isLane || isLaneBottom ? 'rgba(251, 191, 36, 0.45)' : 'rgba(34, 211, 238, 0.42)';

    ctx.strokeStyle = glow;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPlunger(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  if (state.status !== 'launch') return;
  const time = visual.timeMs / 1000;
  const power = state.launchPower;
  const baseY = LANE_BOTTOM_Y - 4;
  const ballY = LAUNCH_Y + BALL_RADIUS;
  const rodTop = ballY + 1;
  const springTop = rodTop + 7;
  const compressed = springTop + (baseY - springTop) * (1 - power * 0.55);

  ctx.save();
  // Power meter along the inside of the lane wall.
  const meterX = LANE_WALL_X + 7;
  const meterTop = 640;
  const meterBottom = 760;
  roundRectPath(ctx, meterX, meterTop, 7, meterBottom - meterTop, 3.5);
  ctx.fillStyle = 'rgba(7, 5, 16, 0.8)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (power > 0.01) {
    const fillHeight = (meterBottom - meterTop - 4) * power;
    const meter = ctx.createLinearGradient(0, meterBottom, 0, meterTop);
    meter.addColorStop(0, NEON_CYAN);
    meter.addColorStop(0.65, NEON_GOLD);
    meter.addColorStop(1, '#fb7185');
    ctx.fillStyle = meter;
    roundRectPath(ctx, meterX + 2, meterBottom - 2 - fillHeight, 3, fillHeight, 1.5);
    ctx.fill();
  }

  // Spring coil.
  const coils = 5;
  const amplitude = 8;
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let index = 0; index <= coils * 2; index += 1) {
    const t = index / (coils * 2);
    const sy = compressed + (baseY - compressed) * t;
    const sx = LAUNCH_X + (index % 2 === 0 ? -amplitude : amplitude);
    if (index === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();

  // Plunger rod and cap.
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(LAUNCH_X, rodTop);
  ctx.lineTo(LAUNCH_X, compressed);
  ctx.stroke();

  ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
  ctx.beginPath();
  ctx.arc(LAUNCH_X, compressed, 4, 0, Math.PI * 2);
  ctx.fill();

  if (power > 0.02) {
    ctx.fillStyle = `rgba(253, 230, 138, ${0.55 + Math.sin(time * 14) * 0.2})`;
    ctx.font = fontOf(11, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(power * 100)}%`, meterX + 3, meterTop - 12);
  }
  ctx.restore();
}

function drawBumpers(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const time = visual.timeMs / 1000;
  for (const bumper of BUMPERS) {
    const flash = clamp(visual.bumperFlash[bumper.id] ?? 0, 0, 1);
    const palette = BUMPER_COLORS[bumper.id % BUMPER_COLORS.length] ?? BUMPER_COLORS[0];
    const pulse = visual.reducedMotion ? 0.5 : 0.5 + Math.sin(time * 2.4 + bumper.id) * 0.5;
    const radius = bumper.radius * (1 + flash * 0.1);

    const halo = ctx.createRadialGradient(
      bumper.x,
      bumper.y,
      radius * 0.4,
      bumper.x,
      bumper.y,
      radius * (2.6 + pulse * 0.5 + flash * 1.2),
    );
    halo.addColorStop(0, palette.glow);
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(bumper.x, bumper.y, radius * (2.6 + pulse * 0.5 + flash * 1.2), 0, Math.PI * 2);
    ctx.fill();

    const body = ctx.createRadialGradient(
      bumper.x - radius * 0.35,
      bumper.y - radius * 0.4,
      radius * 0.15,
      bumper.x,
      bumper.y,
      radius,
    );
    body.addColorStop(0, flash > 0.2 ? '#ffffff' : palette.light);
    body.addColorStop(0.55, palette.main);
    body.addColorStop(1, '#1e1038');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(bumper.x, bumper.y, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = flash > 0.2 ? '#fffdf5' : palette.light;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bumper.x, bumper.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 255, 255, ${0.2 + pulse * 0.35 + flash * 0.4})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(bumper.x, bumper.y, radius * (1.32 + pulse * 0.22), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(9, 6, 20, 0.55)';
    ctx.beginPath();
    ctx.arc(bumper.x, bumper.y, radius * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = flash > 0.2 ? '#fffdf5' : 'rgba(237, 233, 254, 0.9)';
    ctx.font = fontOf(11, 900);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('100', bumper.x, bumper.y + 0.5);
  }
}

function drawTargets(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  const time = visual.timeMs / 1000;
  for (let index = 0; index < TARGETS.length; index += 1) {
    const target = TARGETS[index];
    if (!target) continue;
    const lit = state.litTargets[index] ?? false;
    const flash = clamp(visual.targetFlash[index] ?? 0, 0, 1);
    const palette = lit ? TARGET_COLORS.lit : TARGET_COLORS.dark;
    const pulse = visual.reducedMotion ? 0.6 : 0.6 + Math.sin(time * 3 + index * 1.7) * 0.4;
    const radius = target.radius;

    if (lit || flash > 0) {
      const halo = ctx.createRadialGradient(
        target.x,
        target.y,
        0,
        target.x,
        target.y,
        radius * (3 + flash),
      );
      halo.addColorStop(0, lit ? 'rgba(251, 191, 36, 0.55)' : palette.glow);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(target.x, target.y, radius * (3 + flash), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(target.x, target.y);
    if (lit) ctx.rotate(Math.PI / 4);
    roundRectPath(ctx, -radius * 0.72, -radius * 0.72, radius * 1.44, radius * 1.44, 4);
    const body = ctx.createLinearGradient(0, -radius, 0, radius);
    body.addColorStop(0, lit ? '#fff7ed' : '#64748b');
    body.addColorStop(0.6, lit ? NEON_GOLD : '#334155');
    body.addColorStop(1, lit ? '#b45309' : '#1e293b');
    ctx.fillStyle = body;
    ctx.fill();
    ctx.strokeStyle = lit
      ? `rgba(255, 251, 235, ${0.7 + pulse * 0.3})`
      : 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = lit ? 'rgba(255, 251, 235, 0.95)' : 'rgba(148, 163, 184, 0.55)';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPads(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const pad of KICK_PADS) {
    const flash = clamp(visual.padFlash[pad.id] ?? 0, 0, 1);
    const left = pad.x < TABLE_WIDTH / 2;
    const direction = left ? 1 : -1;

    const halo = ctx.createRadialGradient(pad.x, pad.y, 0, pad.x, pad.y, pad.radius * 3);
    halo.addColorStop(0, `rgba(251, 113, 133, ${0.28 + flash * 0.4})`);
    halo.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(pad.x, pad.y, pad.radius * 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(pad.x, pad.y);
    ctx.rotate(left ? -0.5 : 0.5);
    roundRectPath(ctx, -pad.radius * 0.45, -pad.radius * 1.5, pad.radius * 0.9, pad.radius * 3, 8);
    const body = ctx.createLinearGradient(0, -pad.radius * 1.5, 0, pad.radius * 1.5);
    body.addColorStop(0, flash > 0.2 ? '#fff1f2' : '#fb7185');
    body.addColorStop(0.55, flash > 0.2 ? '#fda4af' : '#be123c');
    body.addColorStop(1, '#4c0519');
    ctx.fillStyle = body;
    ctx.fill();
    ctx.strokeStyle = flash > 0.2 ? '#fff1f2' : 'rgba(253, 164, 175, 0.75)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = `rgba(255, 241, 242, ${0.55 + flash * 0.4})`;
    for (let index = -1; index <= 1; index += 1) {
      ctx.beginPath();
      const y = index * pad.radius * 0.62;
      ctx.moveTo((-5 * direction) | 0, y - 4);
      ctx.lineTo((5 * direction) | 0, y);
      ctx.lineTo((-5 * direction) | 0, y + 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawFlippers(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  const flippers = [state.flippers.left, state.flippers.right];
  for (const flipper of flippers) {
    const flash =
      flipper.side === 'left'
        ? clamp(visual.leftFlipperFlash, 0, 1)
        : clamp(visual.rightFlipperFlash, 0, 1);
    const color = flipper.side === 'left' ? NEON_CYAN : NEON_PINK;
    const tip = flipperTip(flipper);

    ctx.save();
    // Pivot hub.
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(flipper.pivotX, flipper.pivotY, 13, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.12 + flash * 0.25})`;
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.moveTo(flipper.pivotX, flipper.pivotY);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.restore();

    // Glow along the flipper.
    ctx.save();
    ctx.lineCap = 'round';
    const gradient = ctx.createLinearGradient(flipper.pivotX, flipper.pivotY, tip.x, tip.y);
    gradient.addColorStop(0, '#f8fafc');
    gradient.addColorStop(0.35, color);
    gradient.addColorStop(1, flipper.side === 'left' ? '#0e7490' : '#9d174d');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 20;
    ctx.shadowColor = flash > 0.05 ? '#ffffff' : color;
    ctx.shadowBlur = 14 + flash * 16;
    ctx.beginPath();
    ctx.moveTo(flipper.pivotX, flipper.pivotY);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(flipper.pivotX + 4, flipper.pivotY - 4);
    ctx.lineTo(tip.x - 3, tip.y - 3);
    ctx.stroke();

    // Rubber tip.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 8.5, 0, Math.PI * 2);
    ctx.fill();

    // Pivot cap.
    const hub = ctx.createRadialGradient(
      flipper.pivotX - 3,
      flipper.pivotY - 4,
      1,
      flipper.pivotX,
      flipper.pivotY,
      9,
    );
    hub.addColorStop(0, '#f8fafc');
    hub.addColorStop(0.6, '#94a3b8');
    hub.addColorStop(1, '#334155');
    ctx.fillStyle = hub;
    ctx.beginPath();
    ctx.arc(flipper.pivotX, flipper.pivotY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}

function drawTrailAndBall(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  const ball = state.ball;
  if (!ball) return;

  if (!visual.reducedMotion && visual.trail.length > 0) {
    for (let index = 0; index < visual.trail.length; index += 1) {
      const point = visual.trail[index];
      if (!point) continue;
      const ratio = (index + 1) / visual.trail.length;
      ctx.globalAlpha = ratio * 0.3;
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(point.x, point.y, BALL_RADIUS * (0.2 + ratio * 0.65), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const halo = ctx.createRadialGradient(ball.x, ball.y, 0, ball.x, ball.y, BALL_RADIUS * 3.2);
  halo.addColorStop(0, 'rgba(253, 230, 138, 0.55)');
  halo.addColorStop(1, 'rgba(253, 230, 138, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, BALL_RADIUS * 3.2, 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createRadialGradient(
    ball.x - BALL_RADIUS * 0.35,
    ball.y - BALL_RADIUS * 0.4,
    BALL_RADIUS * 0.12,
    ball.x,
    ball.y,
    BALL_RADIUS,
  );
  body.addColorStop(0, '#ffffff');
  body.addColorStop(0.45, '#fef3c7');
  body.addColorStop(0.8, '#fbbf24');
  body.addColorStop(1, '#b45309');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 251, 235, 0.9)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(
    ball.x - BALL_RADIUS * 0.33,
    ball.y - BALL_RADIUS * 0.36,
    BALL_RADIUS * 0.26,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

function drawParticles(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const particle of visual.particles) {
    const ratio = clamp(particle.life / particle.maxLife, 0, 1);
    if (ratio <= 0) continue;
    ctx.globalAlpha = ratio * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(
      particle.x,
      particle.y,
      Math.max(0.6, particle.size * (0.35 + ratio * 0.65)),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPopups(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const popup of visual.popups) {
    const ratio = clamp(popup.life / popup.maxLife, 0, 1);
    if (ratio <= 0) continue;
    const rise = (1 - ratio) * 34;
    ctx.globalAlpha = Math.min(1, ratio * 1.6);
    ctx.fillStyle = popup.color;
    ctx.font = fontOf(18, 900);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 6;
    ctx.fillText(popup.text, popup.x, popup.y - rise);
    ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = 1;
}

function drawOverlayPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  roundRectPath(ctx, x, y, w, h, 18);
  const fill = ctx.createLinearGradient(0, y, 0, y + h);
  fill.addColorStop(0, 'rgba(15, 10, 32, 0.94)');
  fill.addColorStop(1, 'rgba(8, 5, 20, 0.94)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.shadowColor = 'rgba(124, 58, 237, 0.45)';
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;

  roundRectPath(ctx, x + 3, y + 3, w - 6, h - 6, 16);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawStartOverlay(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  ctx.fillStyle = 'rgba(3, 2, 8, 0.6)';
  ctx.fillRect(WALL_LEFT, WALL_TOP, WALL_RIGHT - WALL_LEFT, WALL_BOTTOM - WALL_TOP);

  const panelW = 360;
  const panelH = 300;
  const x = (TABLE_WIDTH - panelW) / 2;
  const y = 200;
  drawOverlayPanel(ctx, x, y, panelW, panelH);

  const centerX = TABLE_WIDTH / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(34, 211, 238, 0.85)';
  ctx.font = fontOf(10, 800);
  ctx.fillText('NEON PINBALL', centerX, y + 36);

  ctx.fillStyle = '#f8fafc';
  ctx.font = fontOf(42, 900);
  ctx.shadowColor = 'rgba(34, 211, 238, 0.55)';
  ctx.shadowBlur = 18;
  ctx.fillText('弹珠台', centerX, y + 82);
  ctx.shadowBlur = 0;

  ctx.fillStyle = 'rgba(226, 232, 240, 0.86)';
  ctx.font = fontOf(13, 600);
  const lines = [
    '按住空格 / 发射按钮蓄力，松开发射弹珠',
    'A / D 或 ← / → 控制左右挡板',
    '点亮 3 盏目标灯，获得 2000 分奖励',
    '每局 3 颗球，别让球从底部漏掉',
  ];
  lines.forEach((line, index) => {
    ctx.fillText(line, centerX, y + 124 + index * 24);
  });

  const pulse = visual.reducedMotion ? 1 : 0.65 + Math.sin(visual.timeMs / 260) * 0.35;
  ctx.fillStyle = `rgba(253, 230, 138, ${pulse})`;
  ctx.font = fontOf(15, 800);
  ctx.fillText('按空格 / 点击屏幕开始', centerX, y + panelH - 42);
}

function drawGameOverOverlay(
  ctx: CanvasRenderingContext2D,
  state: PinballState,
  visual: VisualState,
): void {
  ctx.fillStyle = 'rgba(3, 2, 8, 0.66)';
  ctx.fillRect(WALL_LEFT, WALL_TOP, WALL_RIGHT - WALL_LEFT, WALL_BOTTOM - WALL_TOP);

  const panelW = 360;
  const panelH = 300;
  const x = (TABLE_WIDTH - panelW) / 2;
  const y = 200;
  drawOverlayPanel(ctx, x, y, panelW, panelH);

  const centerX = TABLE_WIDTH / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(244, 114, 182, 0.9)';
  ctx.font = fontOf(10, 800);
  ctx.fillText('GAME OVER', centerX, y + 34);

  ctx.fillStyle = '#f8fafc';
  ctx.font = fontOf(30, 900);
  ctx.fillText('游戏结束', centerX, y + 72);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
  ctx.font = fontOf(12, 700);
  ctx.fillText('本局得分', centerX, y + 112);

  ctx.fillStyle = NEON_GOLD;
  ctx.font = fontOf(44, 900);
  ctx.shadowColor = 'rgba(251, 191, 36, 0.5)';
  ctx.shadowBlur = 16;
  ctx.fillText(formatScore(state.score), centerX, y + 152);
  ctx.shadowBlur = 0;

  if (visual.newBest) {
    const badgeW = 132;
    const badgeH = 26;
    roundRectPath(ctx, centerX - badgeW / 2, y + 172, badgeW, badgeH, 13);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(253, 230, 138, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#fef3c7';
    ctx.font = fontOf(12, 800);
    ctx.fillText('★ 新纪录 ★', centerX, y + 185);
  } else {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
    ctx.font = fontOf(12, 700);
    ctx.fillText(`最高分 ${formatScore(visual.best)}`, centerX, y + 185);
  }

  const pulse = visual.reducedMotion ? 1 : 0.65 + Math.sin(visual.timeMs / 260) * 0.35;
  ctx.fillStyle = `rgba(253, 230, 138, ${pulse})`;
  ctx.font = fontOf(15, 800);
  ctx.fillText('按空格 / 点击屏幕再来一局', centerX, y + panelH - 34);
}

function drawPausedOverlay(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = 'rgba(3, 2, 8, 0.62)';
  ctx.fillRect(WALL_LEFT, WALL_TOP, WALL_RIGHT - WALL_LEFT, WALL_BOTTOM - WALL_TOP);

  const panelW = 240;
  const panelH = 108;
  const x = (TABLE_WIDTH - panelW) / 2;
  const y = 330;
  drawOverlayPanel(ctx, x, y, panelW, panelH);

  const centerX = TABLE_WIDTH / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = fontOf(26, 900);
  ctx.fillText('已暂停', centerX, y + 42);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
  ctx.font = fontOf(11, 600);
  ctx.fillText('点击顶部工具栏继续', centerX, y + 76);
}

function drawCabinetFrame(
  ctx: CanvasRenderingContext2D,
  layout: PinballLayout,
  visual: VisualState,
): void {
  const { tableX: x, tableY: y, tableW: w, tableH: h } = layout;
  const pad = clamp(Math.min(w, h) * 0.018, 5, 12);
  const outerX = x - pad;
  const outerY = y - pad;
  const outerW = w + pad * 2;
  const outerH = h + pad * 2;
  const time = visual.timeMs / 1000;

  // Cabinet body.
  ctx.save();
  roundRectPath(ctx, outerX, outerY, outerW, outerH, Math.max(10, w * 0.03));
  const body = ctx.createLinearGradient(outerX, outerY, outerX + outerW, outerY + outerH);
  body.addColorStop(0, '#251a4d');
  body.addColorStop(0.35, '#161033');
  body.addColorStop(1, '#0c0719');
  ctx.fillStyle = body;
  ctx.fill();

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.45)';
  ctx.shadowBlur = 16;
  ctx.stroke();
  ctx.shadowBlur = 0;

  roundRectPath(ctx, outerX + 3, outerY + 3, outerW - 6, outerH - 6, Math.max(8, w * 0.026));
  ctx.strokeStyle = 'rgba(244, 114, 182, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Bezel bulbs down both sides.
  const bulbCount = Math.max(4, Math.floor(h / 64));
  for (let index = 0; index < bulbCount; index += 1) {
    const ratio = bulbCount === 1 ? 0.5 : index / (bulbCount - 1);
    const bulbY = outerY + 20 + ratio * (outerH - 40);
    const pulse = visual.reducedMotion ? 0.7 : 0.45 + Math.sin(time * 2.2 + index * 0.8) * 0.35;
    const color = index % 2 === 0 ? NEON_CYAN : NEON_PINK;
    ctx.globalAlpha = clamp(pulse, 0.1, 1);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(outerX + pad * 0.5, bulbY, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(outerX + outerW - pad * 0.5, bulbY, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Top marquee lights.
  const marquee = Math.max(5, Math.floor(w / 40));
  for (let index = 0; index < marquee; index += 1) {
    const ratio = marquee === 1 ? 0.5 : index / (marquee - 1);
    const bulbX = outerX + 18 + ratio * (outerW - 36);
    const pulse = visual.reducedMotion ? 0.7 : 0.45 + Math.sin(time * 2.6 + index) * 0.35;
    ctx.globalAlpha = clamp(pulse, 0.1, 1);
    ctx.fillStyle = index % 2 === 0 ? NEON_GOLD : NEON_CYAN;
    ctx.beginPath();
    ctx.arc(bulbX, outerY + pad * 0.5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawInnerVignette(ctx: CanvasRenderingContext2D, layout: PinballLayout): void {
  const { tableX: x, tableY: y, tableW: w, tableH: h } = layout;
  const vignette = ctx.createLinearGradient(0, y, 0, y + h);
  vignette.addColorStop(0, 'rgba(4, 2, 10, 0.32)');
  vignette.addColorStop(0.18, 'rgba(4, 2, 10, 0)');
  vignette.addColorStop(0.85, 'rgba(4, 2, 10, 0)');
  vignette.addColorStop(1, 'rgba(4, 2, 10, 0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y, w, h);
}

/** Renders one frame of the pinball cabinet. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: PinballLayout,
  engine: PinballEngine,
  visual: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout);

  const state = engine.state;
  if (layout.sideHud) drawSideHud(ctx, layout, state, visual);
  else drawTopHud(ctx, layout, state, visual);

  drawCabinetFrame(ctx, layout, visual);

  const { tableX, tableY, tableW, tableH, scale } = layout;

  ctx.save();
  ctx.translate(tableX, tableY);
  ctx.scale(scale, scale);
  roundRectPath(ctx, 0, 0, TABLE_WIDTH, TABLE_HEIGHT, 22);
  ctx.clip();

  drawPlayfieldInterior(ctx, state, visual);
  drawPlunger(ctx, state, visual);
  drawTargets(ctx, state, visual);
  drawPads(ctx, visual);
  drawWalls(ctx);
  drawBumpers(ctx, visual);
  drawFlippers(ctx, state, visual);
  drawTrailAndBall(ctx, state, visual);
  drawParticles(ctx, visual);
  drawPopups(ctx, visual);

  if (visual.paused) {
    drawPausedOverlay(ctx);
  } else if (state.status === 'ready') {
    drawStartOverlay(ctx, visual);
  } else if (state.status === 'gameover') {
    drawGameOverOverlay(ctx, state, visual);
  }
  ctx.restore();

  drawInnerVignette(ctx, layout);
  if (!layout.sideHud) {
    const centerX = tableX + tableW / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.font = fontOf(10, 600);
    ctx.fillText('A / D 挡板 · 空格发射', centerX, tableY + tableH + 6);
  }
}
