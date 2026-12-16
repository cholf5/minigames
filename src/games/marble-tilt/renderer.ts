import {
  BALL_RADIUS,
  FAIL_RETRY_DELAY,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  TRAP_CAPTURE_RATIO,
  type MarbleTiltEngine,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const PALETTE = {
  ink: '#130c07',
  inkSoft: '#1e130b',
  woodDeep: '#2a190f',
  wood: '#432a18',
  woodLight: '#644025',
  brass: '#c9a15a',
  brassLight: '#f6e0a6',
  brassDark: '#7c5b2a',
  cream: '#f6ecd8',
  parchment: '#d8c4a2',
  muted: '#b39c7d',
  teal: '#5fe3c8',
  tealDeep: '#145c52',
  amber: '#f2b45f',
  danger: '#ee6b57',
} as const;

export interface MarbleLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  compact: boolean;
  /** HUD panel (top strip, or left column on wide/short stages). */
  sideHud: boolean;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  /** Screen pixels per logical board unit (uniform on both axes). */
  scale: number;
  /** Fixed touch joystick, when the stage has room below the board. */
  joystick: { x: number; y: number; r: number } | null;
}

export interface MarbleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface JoystickVisual {
  /** CSS pixel centre of the joystick base. */
  x: number;
  y: number;
  radius: number;
  /** -1..1 tilt applied by the stick. */
  dx: number;
  dy: number;
  active: boolean;
}

export interface MarbleVisual {
  particles: readonly MarbleParticle[];
  shakeX: number;
  shakeY: number;
  /** 0..1 teal flash after reaching the goal. */
  clearFlash: number;
  /** 0..1 red flash after falling into a trap. */
  fallFlash: number;
  joystick: JoystickVisual | null;
  timeMs: number;
  reducedMotion: boolean;
  orientationActive: boolean;
}

const MAX_STREAK_SPEED = 560;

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
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Deterministic 0..1 pseudo-random used for the wood grain (no Math.random needed). */
function grain(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const tenths = Math.floor(safe * 10);
  const totalSeconds = Math.floor(tenths / 10);
  const minutes = Math.floor(totalSeconds / 60);
  const rest = totalSeconds % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}.${tenths % 10}`;
}

export function formatBest(seconds: number | null): string {
  return seconds === null ? '--:--' : formatClock(seconds);
}

/** Uniform layout: board keeps its 1000×720 aspect on every screen. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
  coarse = false,
): MarbleLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 460;
  const pad = compact ? 6 : Math.max(8, Math.min(16, Math.round(Math.min(w, h) * 0.016)));
  const ratio = FIELD_WIDTH / FIELD_HEIGHT;
  const sideHud = w >= 640 && w > h * 1.32 && h < 620;

  if (sideHud) {
    const hudW = Math.max(112, Math.min(184, Math.round(w * 0.18)));
    const hudX = pad;
    const hudY = top + pad;
    const hudH = Math.max(120, h - top - pad * 2);
    const availW = Math.max(80, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - pad * 2);
    const boardW = Math.max(80, Math.min(availW, availH * ratio));
    const boardH = boardW / ratio;
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      compact,
      sideHud: true,
      hudX,
      hudY,
      hudW,
      hudH,
      boardX: hudX + hudW + pad + Math.max(0, (availW - boardW) / 2),
      boardY: top + pad + Math.max(0, (availH - boardH) / 2),
      boardW,
      boardH,
      scale: boardW / FIELD_WIDTH,
      joystick: null,
    };
  }

  const hudH = compact ? 44 : 52;
  const hudX = pad;
  const hudY = top + 2;
  const hudW = Math.max(80, w - pad * 2);
  const portraitTouch = coarse && h > w * 1.08 && h > 500;
  const availW = Math.max(80, w - pad * 2);
  const availH = Math.max(80, h - top - hudH - pad * 2);
  const boardW = Math.max(80, Math.min(availW, availH * ratio));
  const boardH = boardW / ratio;
  // Touch phones keep the board near the top so the thumb joystick can sit below it.
  const boardY =
    top +
    hudH +
    pad +
    (portraitTouch ? Math.min(16, (availH - boardH) / 2) : Math.max(0, (availH - boardH) / 2));

  let joystick: MarbleLayout['joystick'] = null;
  if (portraitTouch) {
    const radius = clamp(Math.round(Math.min(w, h) * 0.13), 40, 62);
    const gap = Math.max(26, radius * 0.85);
    const centreY = Math.min(h - radius - 22, boardY + boardH + gap + radius);
    if (centreY - radius >= boardY + boardH + 12) {
      joystick = { x: w / 2, y: centreY, r: radius };
    }
  }

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    compact,
    sideHud: false,
    hudX,
    hudY,
    hudW,
    hudH: hudH - 4,
    boardX: (w - boardW) / 2,
    boardY,
    boardW,
    boardH,
    scale: boardW / FIELD_WIDTH,
    joystick,
  };
}

export function pointInBoard(layout: MarbleLayout, x: number, y: number): boolean {
  return (
    x >= layout.boardX &&
    x <= layout.boardX + layout.boardW &&
    y >= layout.boardY &&
    y <= layout.boardY + layout.boardH
  );
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout, visual);

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawBoard(ctx, layout, engine, visual);
  ctx.restore();

  drawOverlays(ctx, layout, engine, visual);
  drawHud(ctx, layout, engine, visual);
  drawJoystick(ctx, layout, engine, visual);
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  visual: MarbleVisual,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#100b07');
  base.addColorStop(0.55, '#150e09');
  base.addColorStop(1, '#0b0705');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 5200) * 14;
  const lamp = ctx.createRadialGradient(
    w * 0.5 + drift,
    h * 0.16,
    0,
    w * 0.5,
    h * 0.16,
    Math.max(w, h) * 0.75,
  );
  lamp.addColorStop(0, 'rgba(201, 161, 90, 0.13)');
  lamp.addColorStop(0.5, 'rgba(201, 161, 90, 0.04)');
  lamp.addColorStop(1, 'rgba(201, 161, 90, 0)');
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, w, h);

  // Leather-ish grain in the surrounding desk.
  ctx.save();
  ctx.strokeStyle = 'rgba(201, 161, 90, 0.035)';
  ctx.lineWidth = 1;
  for (let index = 0; index < 14; index += 1) {
    const y = ((index + 0.5) / 14) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + (index % 2 === 0 ? 1.5 : -1.5));
    ctx.stroke();
  }
  ctx.restore();
}

function boardRadius(layout: MarbleLayout): number {
  return Math.max(8, Math.min(24, layout.boardW * 0.028));
}

function drawBoard(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  const { boardX: x, boardY: y, boardW: w, boardH: h, scale } = layout;
  const radius = boardRadius(layout);

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  const wood = ctx.createLinearGradient(x, y, x + w, y + h);
  wood.addColorStop(0, '#57351f');
  wood.addColorStop(0.45, '#432a18');
  wood.addColorStop(1, '#2b1a0f');
  ctx.fillStyle = wood;
  ctx.fillRect(x, y, w, h);

  // Wood grain: deterministic wavy lines in board-local space.
  ctx.save();
  for (let index = 0; index < 30; index += 1) {
    const ratio = (index + 0.5) / 30;
    const baseY = y + ratio * h;
    const amplitude = (4 + grain(index) * 9) * Math.max(0.4, scale);
    const phase = grain(index + 91) * Math.PI * 2;
    const alpha = 0.05 + grain(index + 17) * 0.07;
    ctx.strokeStyle = `rgba(18, 9, 4, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, (0.8 + grain(index + 33) * 1.6) * scale);
    ctx.beginPath();
    for (let step = 0; step <= 10; step += 1) {
      const px = x + (step / 10) * w;
      const py = baseY + Math.sin(phase + step * 0.9 + ratio * 4) * amplitude;
      if (step === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  // A couple of lighter reflection streaks.
  for (let index = 0; index < 5; index += 1) {
    const ratio = 0.12 + index * 0.19 + grain(index + 55) * 0.05;
    const baseY = y + ratio * h;
    ctx.strokeStyle = 'rgba(246, 224, 166, 0.045)';
    ctx.lineWidth = Math.max(1, 2.6 * scale);
    ctx.beginPath();
    for (let step = 0; step <= 10; step += 1) {
      const px = x + (step / 10) * w;
      const py = baseY + Math.sin(step * 0.7 + index * 2.1) * 10 * scale;
      if (step === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Inner vignette.
  const vignette = ctx.createRadialGradient(
    x + w / 2,
    y + h * 0.45,
    Math.min(w, h) * 0.2,
    x + w / 2,
    y + h * 0.5,
    Math.max(w, h) * 0.72,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y, w, h);

  drawInlay(ctx, layout);
  drawTraps(ctx, layout, engine, visual);
  drawGoal(ctx, layout, engine, visual);
  drawWalls(ctx, layout, engine);
  drawPegs(ctx, layout, engine);
  drawParticles(ctx, layout, visual);
  drawBall(ctx, layout, engine, visual);
  drawBoardFlash(ctx, layout, visual);
  ctx.restore();

  // Brass frame around the table.
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(201, 161, 90, 0.78)';
  ctx.lineWidth = Math.max(1.5, 2.4 * Math.max(0.5, scale));
  ctx.shadowColor = 'rgba(201, 161, 90, 0.45)';
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.shadowBlur = 0;
  roundRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(3, radius - 3));
  ctx.strokeStyle = 'rgba(246, 224, 166, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  drawScrews(ctx, layout);
}

function drawInlay(ctx: CanvasRenderingContext2D, layout: MarbleLayout): void {
  const { boardX: x, boardY: y, boardW: w, boardH: h, scale } = layout;
  const inset = Math.max(10, 18 * Math.max(0.55, scale));
  ctx.save();
  roundRectPath(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(4, 10 * scale));
  ctx.strokeStyle = 'rgba(201, 161, 90, 0.2)';
  ctx.lineWidth = Math.max(1, 1.6 * scale);
  ctx.stroke();
  ctx.setLineDash([Math.max(4, 8 * scale), Math.max(6, 14 * scale)]);
  ctx.strokeStyle = 'rgba(246, 224, 166, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawScrews(ctx: CanvasRenderingContext2D, layout: MarbleLayout): void {
  const { boardX: x, boardY: y, boardW: w, boardH: h, scale } = layout;
  const inset = Math.max(9, 16 * Math.max(0.55, scale));
  const r = Math.max(2, 4.6 * Math.max(0.55, scale));
  const points = [
    [x + inset, y + inset],
    [x + w - inset, y + inset],
    [x + inset, y + h - inset],
    [x + w - inset, y + h - inset],
  ] as const;
  for (const [px, py] of points) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.arc(px + r * 0.35, py + r * 0.45, r, 0, Math.PI * 2);
    ctx.fill();
    const metal = ctx.createRadialGradient(px - r * 0.4, py - r * 0.4, 0, px, py, r * 1.2);
    metal.addColorStop(0, '#f8e6b8');
    metal.addColorStop(0.6, '#b78f4d');
    metal.addColorStop(1, '#5d431f');
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30, 18, 8, 0.7)';
    ctx.lineWidth = Math.max(0.6, r * 0.22);
    ctx.beginPath();
    ctx.moveTo(px - r * 0.55, py);
    ctx.lineTo(px + r * 0.55, py);
    ctx.stroke();
    ctx.restore();
  }
}

function drawWalls(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
): void {
  const { scale, boardX, boardY } = layout;
  for (const wall of engine.level.walls) {
    const x = boardX + wall.x * scale;
    const y = boardY + wall.y * scale;
    const w = wall.w * scale;
    const h = wall.h * scale;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.max(4, 8 * scale);
    ctx.shadowOffsetY = Math.max(1, 3 * scale);
    const body = ctx.createLinearGradient(x, y, x, y + h);
    body.addColorStop(0, '#3a2414');
    body.addColorStop(0.5, '#26160c');
    body.addColorStop(1, '#180e07');
    ctx.fillStyle = body;
    roundRectPath(ctx, x, y, w, h, Math.max(2, 4 * scale));
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.strokeStyle = 'rgba(201, 161, 90, 0.3)';
    ctx.lineWidth = Math.max(0.7, 1.2 * scale);
    ctx.stroke();

    // Brass top edge catches the lamp light.
    ctx.strokeStyle = 'rgba(246, 224, 166, 0.34)';
    ctx.lineWidth = Math.max(0.8, 1.4 * scale);
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 1);
    ctx.lineTo(x + w - 2, y + 1);
    ctx.stroke();
    ctx.restore();
  }
}

function drawPegs(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
): void {
  const { scale, boardX, boardY } = layout;
  for (const peg of engine.level.pegs) {
    const cx = boardX + peg.x * scale;
    const cy = boardY + peg.y * scale;
    const r = peg.r * scale;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.22, cy + r * 0.32, r * 1.04, r * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();

    const metal = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r * 1.05);
    metal.addColorStop(0, '#fbe9b9');
    metal.addColorStop(0.42, '#d0a75f');
    metal.addColorStop(0.82, '#8a642e');
    metal.addColorStop(1, '#4b3416');
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30, 18, 8, 0.75)';
    ctx.lineWidth = Math.max(0.7, 1.1 * scale);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 244, 210, 0.55)';
    ctx.lineWidth = Math.max(0.7, 1.1 * scale);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.62, Math.PI * 1.08, Math.PI * 1.72);
    ctx.stroke();

    ctx.fillStyle = 'rgba(58, 38, 16, 0.65)';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1, r * 0.2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawTraps(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  const { scale, boardX, boardY } = layout;
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 620);
  for (const trap of engine.level.traps) {
    const cx = boardX + trap.x * scale;
    const cy = boardY + trap.y * scale;
    const r = trap.r * scale;
    const capture = r * TRAP_CAPTURE_RATIO;

    const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 2.2);
    halo.addColorStop(0, 'rgba(238, 107, 87, 0.16)');
    halo.addColorStop(1, 'rgba(238, 107, 87, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.16, 0, Math.PI * 2);
    ctx.fill();

    const pit = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.25, 0, cx, cy, r);
    pit.addColorStop(0, '#000000');
    pit.addColorStop(0.65, '#0b0603');
    pit.addColorStop(1, '#241109');
    ctx.fillStyle = pit;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(238, 107, 87, ${0.32 + pulse * 0.22})`;
    ctx.lineWidth = Math.max(0.8, 1.6 * scale);
    ctx.setLineDash([Math.max(2, 4 * scale), Math.max(2, 3.6 * scale)]);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.98, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(201, 161, 90, 0.4)';
    ctx.lineWidth = Math.max(0.8, 1.5 * scale);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
    ctx.stroke();

    // Capture ring hint (subtle).
    ctx.strokeStyle = 'rgba(238, 107, 87, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, capture, 0, Math.PI * 2);
    ctx.stroke();

    // Three pit teeth.
    ctx.fillStyle = `rgba(238, 107, 87, ${0.25 + pulse * 0.2})`;
    for (let index = 0; index < 3; index += 1) {
      const angle = (index / 3) * Math.PI * 2 + (visual.reducedMotion ? 0 : visual.timeMs / 3400);
      ctx.beginPath();
      ctx.arc(
        cx + Math.cos(angle) * r * 1.32,
        cy + Math.sin(angle) * r * 1.32,
        r * 0.1,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
}

function drawGoal(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  const { scale, boardX, boardY } = layout;
  const goal = engine.level.goal;
  const cx = boardX + goal.x * scale;
  const cy = boardY + goal.y * scale;
  const r = goal.r * scale;
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 780);
  const cleared = engine.phase === 'cleared';

  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 2.6);
  halo.addColorStop(0, `rgba(95, 227, 200, ${0.24 + pulse * 0.14 + (cleared ? 0.3 : 0)})`);
  halo.addColorStop(0.6, 'rgba(95, 227, 200, 0.06)');
  halo.addColorStop(1, 'rgba(95, 227, 200, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 2.6, 0, Math.PI * 2);
  ctx.fill();

  const pit = ctx.createRadialGradient(cx - r * 0.15, cy - r * 0.2, 0, cx, cy, r);
  pit.addColorStop(0, '#04201b');
  pit.addColorStop(0.7, '#061410');
  pit.addColorStop(1, '#0f3d35');
  ctx.fillStyle = pit;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(201, 161, 90, 0.65)';
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.02, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = `rgba(95, 227, 200, ${0.55 + pulse * 0.3})`;
  ctx.lineWidth = Math.max(1, 1.8 * scale);
  ctx.setLineDash([Math.max(2, 4.5 * scale), Math.max(2, 4 * scale)]);
  ctx.lineDashOffset = visual.reducedMotion ? 0 : -visual.timeMs / 26;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;

  // Inward chevrons.
  ctx.strokeStyle = `rgba(223, 255, 246, ${0.4 + pulse * 0.35})`;
  ctx.lineWidth = Math.max(1, 1.7 * scale);
  for (let index = 0; index < 4; index += 1) {
    const angle = (index / 4) * Math.PI * 2 + Math.PI / 4;
    const ex = cx + Math.cos(angle) * r * 0.55;
    const ey = cy + Math.sin(angle) * r * 0.55;
    const tx = cx + Math.cos(angle) * r * 0.26;
    const ty = cy + Math.sin(angle) * r * 0.26;
    const normalX = -Math.sin(angle) * r * 0.16;
    const normalY = Math.cos(angle) * r * 0.16;
    ctx.beginPath();
    ctx.moveTo(ex + normalX, ey + normalY);
    ctx.lineTo(tx, ty);
    ctx.lineTo(ex - normalX, ey - normalY);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  visual: MarbleVisual,
): void {
  const { scale, boardX, boardY } = layout;
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(
      boardX + particle.x * scale,
      boardY + particle.y * scale,
      Math.max(0.6, particle.size * scale * (0.35 + 0.65 * alpha)),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  const { scale, boardX, boardY } = layout;
  const state = engine.state;
  const ball = state.ball;
  let scaleFactor = 1;
  if (state.phase === 'cleared') scaleFactor = 0.6;
  if (state.phase === 'failed') {
    scaleFactor = clamp(state.retryTimer / FAIL_RETRY_DELAY, 0, 1) * 0.9 + 0.05;
  }
  if (state.status === 'idle') scaleFactor = 1;
  if (scaleFactor <= 0.02) return;

  const cx = boardX + ball.x * scale;
  const cy = boardY + ball.y * scale;
  const r = BALL_RADIUS * scale * scaleFactor;
  const speed = Math.hypot(ball.vx, ball.vy);

  ctx.save();
  if (state.phase === 'failed') {
    ctx.globalAlpha = clamp(state.retryTimer / FAIL_RETRY_DELAY, 0.15, 1);
  }

  // Shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.4, cy + r * 0.62, r * 1.02, r * 0.78, 0, 0, Math.PI * 2);
  ctx.fill();

  // Motion streak.
  if (speed > 40 && state.phase === 'rolling' && !visual.reducedMotion) {
    const tail = Math.min(0.045, 19 / Math.max(speed, 1));
    ctx.strokeStyle = `rgba(246, 236, 216, ${clamp(speed / MAX_STREAK_SPEED, 0.05, 0.3)})`;
    ctx.lineWidth = r * 1.25;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - ball.vx * tail * scale, cy - ball.vy * tail * scale);
    ctx.lineTo(cx, cy);
    ctx.stroke();
  }

  const chrome = ctx.createRadialGradient(cx - r * 0.38, cy - r * 0.42, r * 0.05, cx, cy, r * 1.08);
  chrome.addColorStop(0, '#ffffff');
  chrome.addColorStop(0.28, '#f7efdd');
  chrome.addColorStop(0.55, '#cdbda1');
  chrome.addColorStop(0.8, '#8b7556');
  chrome.addColorStop(1, '#3f3121');
  ctx.fillStyle = chrome;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 250, 236, 0.5)';
  ctx.lineWidth = Math.max(0.6, r * 0.12);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.97, 0, Math.PI * 2);
  ctx.stroke();

  // Rotating chrome reflection.
  const spin = (ball.x + ball.y) * 0.012;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = Math.max(0.7, r * 0.16);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.62, spin, spin + Math.PI * 0.7);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(90, 70, 45, 0.3)';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.6, spin + Math.PI, spin + Math.PI * 1.5);
  ctx.stroke();

  // Specular dot.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.36, cy - r * 0.42, Math.max(0.8, r * 0.24), 0, Math.PI * 2);
  ctx.fill();

  if (state.phase === 'cleared') {
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 4);
    glow.addColorStop(0, 'rgba(95, 227, 200, 0.55)');
    glow.addColorStop(1, 'rgba(95, 227, 200, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBoardFlash(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  visual: MarbleVisual,
): void {
  const { boardX: x, boardY: y, boardW: w, boardH: h } = layout;
  if (visual.clearFlash > 0.01) {
    const alpha = clamp(visual.clearFlash, 0, 1);
    const gradient = ctx.createRadialGradient(
      x + w / 2,
      y + h / 2,
      Math.min(w, h) * 0.1,
      x + w / 2,
      y + h / 2,
      Math.max(w, h) * 0.7,
    );
    gradient.addColorStop(0, `rgba(95, 227, 200, ${0.18 * alpha})`);
    gradient.addColorStop(1, 'rgba(95, 227, 200, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, w, h);
  }
  if (visual.fallFlash > 0.01) {
    const alpha = clamp(visual.fallFlash, 0, 1);
    const gradient = ctx.createRadialGradient(
      x + w / 2,
      y + h / 2,
      Math.min(w, h) * 0.2,
      x + w / 2,
      y + h / 2,
      Math.max(w, h) * 0.72,
    );
    gradient.addColorStop(0, 'rgba(238, 107, 87, 0)');
    gradient.addColorStop(1, `rgba(238, 107, 87, ${0.32 * alpha})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, w, h);
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  if (layout.sideHud) drawSideHud(ctx, layout, engine);
  else drawTopHud(ctx, layout, engine, visual);
}

function hudPanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, Math.min(14, h / 2));
  ctx.fillStyle = 'rgba(18, 11, 6, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(201, 161, 90, 0.26)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawTopHud(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h, compact } = layout;
  const state = engine.state;
  const level = engine.level;
  hudPanel(ctx, x, y, w, h);
  const left = x + (compact ? 9 : 13);
  const right = x + w - (compact ? 9 : 13);
  const row1 = y + (compact ? 14 : 17);
  const row2 = y + h - (compact ? 12 : 15);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `800 ${compact ? 11 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  const counter = `第 ${state.levelIndex + 1}/${engine.levelCount} 关`;
  ctx.fillText(counter, left, row1);
  const counterWidth = ctx.measureText(counter).width;
  ctx.font = `700 ${compact ? 10 : 11}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(216, 196, 162, 0.82)';
  ctx.fillText(level.name, left + counterWidth + 8, row1);

  ctx.textAlign = 'right';
  ctx.font = `900 ${compact ? 14 : 16}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText(formatClock(state.levelTime), right, row1);

  ctx.textAlign = 'left';
  ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText(`最佳 ${formatBest(state.bestTime)}`, left, row2);

  ctx.textAlign = 'right';
  const cleared = state.progress.clears;
  ctx.fillStyle = visual.orientationActive ? PALETTE.teal : 'rgba(179, 156, 125, 0.95)';
  ctx.fillText(visual.orientationActive ? '重力感应中' : `已通关 ${cleared} 次`, right, row2);
  ctx.restore();
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  const state = engine.state;
  const level = engine.level;
  hudPanel(ctx, x, y, w, h);
  const left = x + 12;
  const inner = w - 24;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `800 11px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.brass;
  ctx.fillText(`${state.levelIndex + 1} / ${engine.levelCount}`, left, y + 20);
  ctx.font = `900 18px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText(level.name, left, y + 42);

  ctx.strokeStyle = 'rgba(201, 161, 90, 0.22)';
  ctx.beginPath();
  ctx.moveTo(left, y + 60);
  ctx.lineTo(left + inner, y + 60);
  ctx.stroke();

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('用时', left, y + 76);
  ctx.font = `900 22px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText(formatClock(state.levelTime), left, y + 98);

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('最佳', left, y + 120);
  ctx.font = `800 14px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.amber;
  ctx.fillText(formatBest(state.bestTime), left, y + 138);

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('进度', left, y + 162);
  drawProgressDots(ctx, left, y + 180, inner, engine, 7);
  ctx.restore();
}

function drawProgressDots(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  engine: MarbleTiltEngine,
  radius: number,
): void {
  const total = engine.levelCount;
  const gap = total > 1 ? width / (total - 1) : 0;
  const unlocked = engine.progress.unlocked;
  for (let index = 0; index < total; index += 1) {
    const cx = x + index * gap;
    const current = index === engine.state.levelIndex;
    const open = index <= unlocked;
    ctx.beginPath();
    ctx.arc(cx, y, current ? radius * 1.25 : radius * 0.8, 0, Math.PI * 2);
    if (current) {
      ctx.fillStyle = PALETTE.teal;
      ctx.fill();
    } else if (open) {
      ctx.fillStyle = PALETTE.brass;
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(179, 156, 125, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

function drawJoystick(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  if (engine.status !== 'playing' || engine.phase !== 'rolling') return;
  const active = visual.joystick?.active ? visual.joystick : null;
  const fixed = layout.joystick;
  const base =
    active ??
    (fixed ? { x: fixed.x, y: fixed.y, radius: fixed.r, dx: 0, dy: 0, active: false } : null);
  if (!base) return;

  ctx.save();
  ctx.globalAlpha = active ? 0.95 : 0.6;
  const baseGradient = ctx.createRadialGradient(
    base.x,
    base.y,
    base.radius * 0.2,
    base.x,
    base.y,
    base.radius,
  );
  baseGradient.addColorStop(0, 'rgba(30, 19, 10, 0.55)');
  baseGradient.addColorStop(1, 'rgba(12, 8, 4, 0.75)');
  ctx.fillStyle = baseGradient;
  ctx.beginPath();
  ctx.arc(base.x, base.y, base.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(201, 161, 90, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(201, 161, 90, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(base.x, base.y, base.radius * 0.62, 0, Math.PI * 2);
  ctx.stroke();

  const knobX = base.x + base.dx * base.radius * 0.52;
  const knobY = base.y + base.dy * base.radius * 0.52;
  const knob = ctx.createRadialGradient(
    knobX - base.radius * 0.14,
    knobY - base.radius * 0.16,
    0,
    knobX,
    knobY,
    base.radius * 0.34,
  );
  knob.addColorStop(0, '#fdf2d2');
  knob.addColorStop(0.55, '#d2ac69');
  knob.addColorStop(1, '#7a5828');
  ctx.fillStyle = knob;
  ctx.beginPath();
  ctx.arc(knobX, knobY, Math.max(10, base.radius * 0.32), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30, 18, 8, 0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (!active && fixed) {
    ctx.globalAlpha = 0.8;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 10px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(216, 196, 162, 0.85)';
    ctx.fillText('拖动倾斜桌面', fixed.x, fixed.y - fixed.r - 16);
  }
  ctx.restore();
}

interface OverlayMetrics {
  width: number;
  height: number;
  x: number;
  y: number;
  ui: number;
}

function overlayMetrics(layout: MarbleLayout): OverlayMetrics {
  const width = Math.min(layout.boardW * 0.88, 620);
  const height = Math.min(layout.boardH * 0.8, 440);
  const ui = clamp(layout.boardW / 1000, 0.5, 1.25);
  return {
    width,
    height,
    x: layout.boardX + (layout.boardW - width) / 2,
    y: layout.boardY + (layout.boardH - height) / 2,
    ui,
  };
}

function dimBoard(ctx: CanvasRenderingContext2D, layout: MarbleLayout, alpha: number): void {
  ctx.save();
  roundRectPath(
    ctx,
    layout.boardX,
    layout.boardY,
    layout.boardW,
    layout.boardH,
    boardRadius(layout),
  );
  ctx.clip();
  ctx.fillStyle = `rgba(8, 5, 3, ${alpha})`;
  ctx.fillRect(layout.boardX, layout.boardY, layout.boardW, layout.boardH);
  ctx.restore();
}

function overlayPanel(
  ctx: CanvasRenderingContext2D,
  metrics: OverlayMetrics,
  accent: string,
): void {
  ctx.save();
  roundRectPath(ctx, metrics.x, metrics.y, metrics.width, metrics.height, 16);
  ctx.fillStyle = 'rgba(22, 14, 8, 0.92)';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.4;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number,
  label: string,
  ui: number,
  pulse: number,
  accent: string,
): void {
  ctx.save();
  roundRectPath(ctx, cx - width / 2, cy - height / 2, width, height, height / 2);
  ctx.fillStyle = `rgba(201, 161, 90, ${0.12 + pulse * 0.12})`;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.max(10, 12.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText(label, cx, cy);
  ctx.restore();
}

function drawOverlays(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  if (engine.status === 'idle') {
    drawIdleOverlay(ctx, layout, engine, visual);
    return;
  }
  if (engine.status === 'paused') {
    drawPausedOverlay(ctx, layout);
    return;
  }
  if (engine.phase === 'failed') {
    drawFailedOverlay(ctx, layout, engine);
    return;
  }
  if (engine.phase === 'cleared') {
    drawClearedOverlay(ctx, layout, engine, visual);
  }
}

function drawIdleOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  dimBoard(ctx, layout, 0.62);
  const metrics = overlayMetrics(layout);
  const { x, y, width, height, ui } = metrics;
  overlayPanel(ctx, metrics, 'rgba(201, 161, 90, 0.5)');
  const cx = x + width / 2;
  const pulse = visual.reducedMotion ? 0.6 : 0.5 + 0.35 * Math.sin(visual.timeMs / 420);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleSize = Math.max(20, 38 * ui);
  const title = ctx.createLinearGradient(cx - width * 0.3, y, cx + width * 0.3, y + 60);
  title.addColorStop(0, PALETTE.brassLight);
  title.addColorStop(0.55, PALETTE.cream);
  title.addColorStop(1, PALETTE.amber);
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = title;
  ctx.shadowColor = 'rgba(201, 161, 90, 0.55)';
  ctx.shadowBlur = 18;
  ctx.fillText('滚珠平衡', cx, y + height * 0.17);
  ctx.shadowBlur = 0;

  ctx.font = `800 ${Math.max(7, 8.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(201, 161, 90, 0.85)';
  ctx.fillText('M A R B L E   T I L T', cx, y + height * 0.26);

  ctx.font = `600 ${Math.max(9, 11 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(232, 216, 190, 0.92)';
  ctx.fillText('倾斜桌面，让滚珠滑向翡翠目标洞', cx, y + height * 0.35);

  ctx.font = `600 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('方向键 ↑↓←→ / WASD 倾斜 · 触屏拖动虚拟摇杆', cx, y + height * 0.45);
  ctx.fillText('避开深色陷阱洞，落入则本关重试', cx, y + height * 0.52);

  const ctaWidth = Math.min(width * 0.7, 260);
  const ctaHeight = Math.max(28, 38 * ui);
  drawButton(
    ctx,
    cx,
    y + height * 0.68,
    ctaWidth,
    ctaHeight,
    '点击 / 空格开始',
    ui,
    pulse,
    `rgba(246, 224, 166, ${0.55 + pulse * 0.3})`,
  );

  ctx.font = `700 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.amber;
  ctx.fillText(
    `已解锁 ${engine.progress.unlocked + 1} / ${engine.levelCount} 关`,
    cx,
    y + height * 0.82,
  );
  ctx.font = `600 ${Math.max(7.5, 8.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.85)';
  ctx.fillText('每关最佳用时自动保存', cx, y + height * 0.9);
  ctx.restore();
}

function drawPausedOverlay(ctx: CanvasRenderingContext2D, layout: MarbleLayout): void {
  dimBoard(ctx, layout, 0.58);
  const metrics = overlayMetrics(layout);
  const { x, y, width, height, ui } = metrics;
  overlayPanel(ctx, metrics, 'rgba(216, 196, 162, 0.4)');
  const cx = x + width / 2;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.max(18, 28 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText('已暂停', cx, y + height * 0.38);
  ctx.font = `600 ${Math.max(9, 11 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('在顶部工具栏点「继续」回到桌面', cx, y + height * 0.55);
  ctx.font = `600 ${Math.max(8, 9 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.7)';
  ctx.fillText('计时已冻结', cx, y + height * 0.65);
  ctx.restore();
}

function drawFailedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
): void {
  dimBoard(ctx, layout, 0.32);
  const metrics = overlayMetrics(layout);
  const { x, y, width, height, ui } = metrics;
  const cx = x + width / 2;
  const remaining = clamp(engine.state.retryTimer / FAIL_RETRY_DELAY, 0, 1);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const panelH = Math.min(height * 0.42, 150);
  const panelY = y + height * 0.3;
  roundRectPath(ctx, x + width * 0.08, panelY, width * 0.84, panelH, 14);
  ctx.fillStyle = 'rgba(30, 12, 8, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(238, 107, 87, 0.5)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.font = `900 ${Math.max(16, 24 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#ffc4b6';
  ctx.fillText('掉进陷阱洞', cx, panelY + panelH * 0.3);
  ctx.font = `600 ${Math.max(8.5, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(240, 214, 200, 0.88)';
  ctx.fillText('本关重试中…', cx, panelY + panelH * 0.53);

  // Countdown arc.
  const arcRadius = Math.max(10, 14 * ui);
  const arcY = panelY + panelH * 0.76;
  ctx.strokeStyle = 'rgba(238, 107, 87, 0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, arcY, arcRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(238, 107, 87, 0.9)';
  ctx.beginPath();
  ctx.arc(cx, arcY, arcRadius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - remaining));
  ctx.stroke();
  ctx.restore();
}

function drawClearedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MarbleLayout,
  engine: MarbleTiltEngine,
  visual: MarbleVisual,
): void {
  dimBoard(ctx, layout, 0.6);
  const metrics = overlayMetrics(layout);
  const { x, y, width, height, ui } = metrics;
  const cx = x + width / 2;
  const state = engine.state;
  const clear = state.lastClear;
  const final = state.status === 'finished';
  const accent = final ? 'rgba(95, 227, 200, 0.65)' : 'rgba(201, 161, 90, 0.55)';
  overlayPanel(ctx, metrics, accent);
  const pulse = visual.reducedMotion ? 0.6 : 0.5 + 0.3 * Math.sin(visual.timeMs / 400);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${Math.max(18, 30 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = final ? PALETTE.teal : PALETTE.brassLight;
  ctx.shadowColor = final ? 'rgba(95, 227, 200, 0.5)' : 'rgba(201, 161, 90, 0.45)';
  ctx.shadowBlur = 16;
  ctx.fillText(final ? '全部通关！' : '过关！', cx, y + height * 0.13);
  ctx.shadowBlur = 0;

  ctx.font = `700 ${Math.max(8.5, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(216, 196, 162, 0.9)';
  ctx.fillText(engine.level.name, cx, y + height * 0.23);

  ctx.font = `700 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(179, 156, 125, 0.95)';
  ctx.fillText('本关用时', cx, y + height * 0.34);
  ctx.font = `900 ${Math.max(24, 38 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = PALETTE.cream;
  ctx.fillText(formatClock(clear?.time ?? state.levelTime), cx, y + height * 0.45);

  ctx.font = `700 ${Math.max(9, 10.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = clear?.newRecord ? PALETTE.amber : 'rgba(216, 196, 162, 0.9)';
  ctx.fillText(
    clear?.newRecord
      ? `新纪录！最佳 ${formatClock(clear.best)}`
      : `最佳 ${formatClock(clear?.best ?? state.bestTime ?? 0)}`,
    cx,
    y + height * 0.56,
  );

  if (final) {
    ctx.font = `700 ${Math.max(8.5, 10 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(216, 196, 162, 0.9)';
    ctx.fillText(`本次总用时 ${formatClock(state.runTime)}`, cx, y + height * 0.65);
  } else {
    ctx.font = `600 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(179, 156, 125, 0.85)';
    ctx.fillText('每关最佳用时已保存', cx, y + height * 0.65);
  }

  const ctaWidth = Math.min(width * 0.72, 280);
  const ctaHeight = Math.max(28, 38 * ui);
  drawButton(
    ctx,
    cx,
    y + height * 0.8,
    ctaWidth,
    ctaHeight,
    final ? '点击 / 空格重新开始' : '点击 / 空格下一关',
    ui,
    pulse,
    accent,
  );
  ctx.restore();
}
