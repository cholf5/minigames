import {
  BUBBLE_RADIUS,
  COLS,
  DANGER_Y,
  PLAY_TOP,
  SHOOTER_X,
  SHOOTER_Y,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  bubbleX,
  bubbleY,
  cellCenter,
  rowShiftAt,
  shotsPerDropForLevel,
  type BubbleShooterEngine,
  type Point,
} from './engine';

const TAU = Math.PI * 2;
export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** Centre of the "next bubble" preview, also the swap tap target. */
export const NEXT_BUBBLE_X = SHOOTER_X + 96;
export const NEXT_BUBBLE_Y = SHOOTER_Y;
export const SWAP_HIT_RADIUS = 30;

const FIELD_LEFT = 6;
const FIELD_RIGHT = VIEW_WIDTH - 6;
const FIELD_TOP = PLAY_TOP - 14;
const FIELD_BOTTOM = DANGER_Y + 26;

const SPRITE_SIZE = 128;
const SPRITE_BUBBLE_R = 52;
const SPRITE_PADDING = 12;
const SPRITE_DISPLAY = BUBBLE_RADIUS * 2 * (SPRITE_SIZE / (SPRITE_BUBBLE_R * 2));

export interface BubblePaint {
  base: string;
  light: string;
  dark: string;
  glow: string;
}

/** Six distinct, saturated hues that stay readable on the dark board. */
export const BUBBLE_PAINTS: readonly BubblePaint[] = [
  { base: '#ff5f8f', light: '#ffd4e1', dark: '#a3124a', glow: 'rgba(255, 95, 143, 0.52)' },
  { base: '#ffc247', light: '#fff0c4', dark: '#a86500', glow: 'rgba(255, 194, 71, 0.5)' },
  { base: '#4ade80', light: '#d6ffe4', dark: '#15803d', glow: 'rgba(74, 222, 128, 0.46)' },
  { base: '#38bdf8', light: '#d2efff', dark: '#075985', glow: 'rgba(56, 189, 248, 0.48)' },
  { base: '#a78bfa', light: '#e9e0ff', dark: '#5b21b6', glow: 'rgba(167, 139, 250, 0.48)' },
  { base: '#ff7a5c', light: '#ffdccf', dark: '#a3341e', glow: 'rgba(255, 122, 92, 0.48)' },
];

export function bubbleColorCss(color: number): string {
  return BUBBLE_PAINTS[color]?.base ?? BUBBLE_PAINTS[0].base;
}

const STAR_FIELD = Array.from({ length: 52 }, (_, index) => {
  const angle = index * 2.399963;
  return {
    x: Math.sin(angle * 1.7) * 0.5 + 0.5,
    y: Math.cos(angle * 2.31) * 0.5 + 0.5,
    radius: 0.6 + ((index * 37) % 13) / 16,
    phase: ((index * 7) % 11) / 11,
    warmth: index % 3,
  };
});

export interface SceneLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  /** Uniform logical-units-to-CSS-pixels scale. */
  scale: number;
  /** Logical origin offset in CSS pixels. */
  ox: number;
  oy: number;
}

export interface ViewportRect {
  left: number;
  top: number;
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

export interface FallingBubble {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  spin: number;
  color: number;
  life: number;
  maxLife: number;
}

export type OverlayKind = 'none' | 'start' | 'gameover';

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  started: boolean;
  best: number;
  newRecord: boolean;
  particles: readonly Particle[];
  falling: readonly FallingBubble[];
  shotTrail: readonly Point[];
  bannerText: string;
  /** 1 → just shown, 0 → gone. */
  bannerTimer: number;
  /** 1 → just swapped, 0 → idle. */
  swapPulse: number;
  overlay: OverlayKind;
}

/** Fits the fixed logical scene inside the stage without stretching. */
export function computeSceneLayout(width: number, height: number, dpr: number): SceneLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const padX = Math.max(2, w * 0.012);
  const padY = Math.max(2, h * 0.012);
  const scale = Math.max(0.05, Math.min((w - padX * 2) / VIEW_WIDTH, (h - padY * 2) / VIEW_HEIGHT));
  return {
    w,
    h,
    dpr: Math.max(1, dpr),
    scale,
    ox: (w - VIEW_WIDTH * scale) / 2,
    oy: (h - VIEW_HEIGHT * scale) / 2,
  };
}

export function screenToLogical(
  layout: SceneLayout,
  rect: ViewportRect,
  clientX: number,
  clientY: number,
): Point {
  return {
    x: (clientX - rect.left - layout.ox) / layout.scale,
    y: (clientY - rect.top - layout.oy) / layout.scale,
  };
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
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function formatScore(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const spriteCache = new Map<number, HTMLCanvasElement>();

function bubbleSprite(color: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = spriteCache.get(color);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintBubbleSprite(ctx, color);
  spriteCache.set(color, canvas);
  return canvas;
}

function paintBubbleSprite(ctx: CanvasRenderingContext2D, color: number): void {
  const paint = BUBBLE_PAINTS[color] ?? BUBBLE_PAINTS[0];
  const cx = SPRITE_SIZE / 2;
  const r = SPRITE_BUBBLE_R;
  ctx.clearRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);

  const glow = ctx.createRadialGradient(cx, cx, r * 0.5, cx, cx, r + SPRITE_PADDING);
  glow.addColorStop(0, paint.glow);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cx, r + SPRITE_PADDING, 0, TAU);
  ctx.fill();

  const body = ctx.createRadialGradient(cx - r * 0.38, cx - r * 0.42, r * 0.06, cx, cx, r);
  body.addColorStop(0, '#ffffff');
  body.addColorStop(0.16, paint.light);
  body.addColorStop(0.58, paint.base);
  body.addColorStop(1, paint.dark);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(cx, cx, r, 0, TAU);
  ctx.fill();

  const shade = ctx.createRadialGradient(cx + r * 0.3, cx + r * 0.42, r * 0.1, cx, cx, r * 1.02);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(0.66, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.34)');
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(cx, cx, r, 0, TAU);
  ctx.fill();

  ctx.lineWidth = 2.2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.beginPath();
  ctx.arc(cx, cx, r - 1.4, 0, TAU);
  ctx.stroke();

  ctx.save();
  ctx.translate(cx - r * 0.34, cx - r * 0.4);
  ctx.rotate(-0.55);
  ctx.scale(1, 0.64);
  const highlight = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.44);
  highlight.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
  highlight.addColorStop(0.55, 'rgba(255, 255, 255, 0.26)');
  highlight.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = highlight;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.44, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.arc(cx, cx, r * 0.74, Math.PI * 0.2, Math.PI * 0.6);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.32, cx - r * 0.46, 2.6, 0, TAU);
  ctx.fill();
}

interface BubbleDrawOptions {
  alpha?: number;
  scale?: number;
  rotation?: number;
}

function drawBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: number,
  options: BubbleDrawOptions = {},
): void {
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) return;
  const scale = options.scale ?? 1;
  const rotation = options.rotation ?? 0;
  const sprite = bubbleSprite(color);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  if (rotation !== 0) ctx.rotate(rotation);
  if (sprite) {
    const size = SPRITE_DISPLAY * scale;
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
  } else {
    const paint = BUBBLE_PAINTS[color] ?? BUBBLE_PAINTS[0];
    ctx.fillStyle = paint.base;
    ctx.beginPath();
    ctx.arc(0, 0, BUBBLE_RADIUS * scale, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: SceneLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const time = visual.timeMs;

  const base = ctx.createLinearGradient(0, 0, w * 0.35, h);
  base.addColorStop(0, '#070b1e');
  base.addColorStop(0.52, '#0b1230');
  base.addColorStop(1, '#120b2a');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const violet = ctx.createRadialGradient(
    w * 0.14,
    h * 0.04,
    0,
    w * 0.14,
    h * 0.04,
    Math.max(w, h) * 0.62,
  );
  violet.addColorStop(0, 'rgba(124, 58, 237, 0.3)');
  violet.addColorStop(1, 'rgba(124, 58, 237, 0)');
  ctx.fillStyle = violet;
  ctx.fillRect(0, 0, w, h);

  const cyan = ctx.createRadialGradient(
    w * 0.92,
    h * 0.96,
    0,
    w * 0.92,
    h * 0.96,
    Math.max(w, h) * 0.6,
  );
  cyan.addColorStop(0, 'rgba(14, 165, 233, 0.22)');
  cyan.addColorStop(1, 'rgba(14, 165, 233, 0)');
  ctx.fillStyle = cyan;
  ctx.fillRect(0, 0, w, h);

  for (const star of STAR_FIELD) {
    const twinkle = visual.reducedMotion
      ? 0.75
      : 0.45 + 0.45 * Math.sin(time * 0.0011 + star.phase * TAU);
    ctx.fillStyle =
      star.warmth === 0
        ? `rgba(196, 181, 253, ${0.34 * twinkle})`
        : star.warmth === 1
          ? `rgba(165, 243, 252, ${0.3 * twinkle})`
          : `rgba(255, 255, 255, ${0.22 * twinkle})`;
    ctx.beginPath();
    ctx.arc(star.x * w, star.y * h, star.radius, 0, TAU);
    ctx.fill();
  }

  const vignette = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.34,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.78,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.44)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

function drawField(
  ctx: CanvasRenderingContext2D,
  engine: BubbleShooterEngine,
  timeMs: number,
): void {
  roundRectPath(ctx, FIELD_LEFT, FIELD_TOP, FIELD_RIGHT - FIELD_LEFT, FIELD_BOTTOM - FIELD_TOP, 18);
  const panel = ctx.createLinearGradient(0, FIELD_TOP, 0, FIELD_BOTTOM);
  panel.addColorStop(0, 'rgba(10, 16, 38, 0.55)');
  panel.addColorStop(1, 'rgba(7, 11, 28, 0.42)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(129, 140, 248, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Faint guide dots mark every empty slot of the hex lattice.
  const maxGuideRow = Math.min(17, engine.rows.length + 1);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.07)';
  for (let row = 0; row <= maxGuideRow; row += 1) {
    const gridRow = row < engine.rows.length ? engine.rows[row] : null;
    const shift = gridRow ? gridRow.shift : rowShiftAt(engine.rows, row);
    for (let col = 0; col < COLS; col += 1) {
      if (gridRow && gridRow.cells[col] !== null) continue;
      ctx.beginPath();
      ctx.arc(bubbleX(shift, col), bubbleY(row), 1.2, 0, TAU);
      ctx.fill();
    }
  }

  // Side rails.
  const railLeft = ctx.createLinearGradient(0, PLAY_TOP, 0, DANGER_Y + 14);
  railLeft.addColorStop(0, 'rgba(167, 139, 250, 0.5)');
  railLeft.addColorStop(0.5, 'rgba(99, 102, 241, 0.25)');
  railLeft.addColorStop(1, 'rgba(56, 189, 248, 0.1)');
  ctx.fillStyle = railLeft;
  roundRectPath(ctx, FIELD_LEFT + 1, PLAY_TOP - 8, 3, DANGER_Y - PLAY_TOP + 24, 1.5);
  ctx.fill();
  roundRectPath(ctx, FIELD_RIGHT - 4, PLAY_TOP - 8, 3, DANGER_Y - PLAY_TOP + 24, 1.5);
  ctx.fill();

  // Ceiling rail.
  roundRectPath(ctx, FIELD_LEFT, PLAY_TOP - 10, FIELD_RIGHT - FIELD_LEFT, 10, 5);
  const ceiling = ctx.createLinearGradient(FIELD_LEFT, 0, FIELD_RIGHT, 0);
  ceiling.addColorStop(0, 'rgba(167, 139, 250, 0.5)');
  ceiling.addColorStop(0.5, 'rgba(129, 140, 248, 0.62)');
  ceiling.addColorStop(1, 'rgba(56, 189, 248, 0.46)');
  ctx.fillStyle = ceiling;
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  roundRectPath(ctx, FIELD_LEFT + 4, PLAY_TOP - 9, FIELD_RIGHT - FIELD_LEFT - 8, 2, 1);
  ctx.fill();

  // Danger line.
  const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.0019);
  ctx.save();
  ctx.setLineDash([7, 8]);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = `rgba(251, 113, 133, ${0.34 + pulse * 0.18})`;
  ctx.beginPath();
  ctx.moveTo(FIELD_LEFT + 6, DANGER_Y);
  ctx.lineTo(FIELD_RIGHT - 6, DANGER_Y);
  ctx.stroke();
  ctx.restore();
}

function drawBubbles(ctx: CanvasRenderingContext2D, engine: BubbleShooterEngine): void {
  for (let row = 0; row < engine.rows.length; row += 1) {
    const gridRow = engine.rows[row];
    for (let col = 0; col < COLS; col += 1) {
      const color = gridRow.cells[col];
      if (color === null) continue;
      drawBubble(ctx, bubbleX(gridRow.shift, col), bubbleY(row), color);
    }
  }
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  if (!engine.canControl() || !visual.started) return;
  const preview = engine.preview();
  if (preview.points.length < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([9, 9]);
  ctx.lineDashOffset = visual.reducedMotion ? 0 : -visual.timeMs * 0.02;
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
  ctx.shadowColor = 'rgba(56, 189, 248, 0.7)';
  ctx.shadowBlur = 9;
  ctx.beginPath();
  ctx.moveTo(preview.points[0].x, preview.points[0].y);
  for (let index = 1; index < preview.points.length; index += 1) {
    ctx.lineTo(preview.points[index].x, preview.points[index].y);
  }
  ctx.stroke();
  ctx.restore();

  if (preview.cell) {
    const center = cellCenter(engine.rows, preview.cell);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.arc(center.x, center.y, BUBBLE_RADIUS * 0.92, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.5)';
    ctx.beginPath();
    ctx.arc(center.x, center.y, 2.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function drawShot(
  ctx: CanvasRenderingContext2D,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  const shot = engine.shot;
  if (visual.shotTrail.length > 0) {
    for (let index = 0; index < visual.shotTrail.length; index += 1) {
      const point = visual.shotTrail[index];
      const ratio = (index + 1) / visual.shotTrail.length;
      ctx.fillStyle = `rgba(186, 230, 253, ${0.05 + ratio * 0.14})`;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 2 + ratio * 3.5, 0, TAU);
      ctx.fill();
    }
  }
  if (!shot) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(shot.x, shot.y, BUBBLE_RADIUS + 4, 0, TAU);
  ctx.stroke();
  ctx.restore();
  drawBubble(ctx, shot.x, shot.y, shot.color);
}

function drawShooter(
  ctx: CanvasRenderingContext2D,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  const glow = ctx.createRadialGradient(SHOOTER_X, SHOOTER_Y + 4, 6, SHOOTER_X, SHOOTER_Y + 4, 96);
  glow.addColorStop(0, 'rgba(124, 140, 255, 0.28)');
  glow.addColorStop(1, 'rgba(124, 140, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(SHOOTER_X, SHOOTER_Y, 96, 0, TAU);
  ctx.fill();

  roundRectPath(ctx, SHOOTER_X - 66, SHOOTER_Y + 12, 132, 30, 15);
  const platform = ctx.createLinearGradient(
    SHOOTER_X - 66,
    SHOOTER_Y + 12,
    SHOOTER_X + 66,
    SHOOTER_Y + 42,
  );
  platform.addColorStop(0, 'rgba(30, 40, 82, 0.94)');
  platform.addColorStop(0.5, 'rgba(48, 60, 118, 0.94)');
  platform.addColorStop(1, 'rgba(20, 28, 62, 0.94)');
  ctx.fillStyle = platform;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 255, 0.34)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = 'rgba(186, 230, 253, 0.75)';
  ctx.beginPath();
  ctx.arc(
    SHOOTER_X + Math.cos(engine.aim) * (BUBBLE_RADIUS + 13),
    SHOOTER_Y + Math.sin(engine.aim) * (BUBBLE_RADIUS + 13),
    2.8,
    0,
    TAU,
  );
  ctx.fill();

  ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(SHOOTER_X, SHOOTER_Y, BUBBLE_RADIUS + 7, 0, TAU);
  ctx.stroke();

  drawBubble(ctx, SHOOTER_X, SHOOTER_Y, engine.currentColor);

  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.32)';
  ctx.beginPath();
  ctx.arc(NEXT_BUBBLE_X, NEXT_BUBBLE_Y, BUBBLE_RADIUS - 4, 0, TAU);
  ctx.stroke();
  ctx.restore();

  drawBubble(ctx, NEXT_BUBBLE_X, NEXT_BUBBLE_Y, engine.nextColor, { scale: 0.72 });

  if (visual.swapPulse > 0) {
    const progress = 1 - visual.swapPulse;
    ctx.strokeStyle = `rgba(125, 211, 252, ${visual.swapPulse * 0.6})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(NEXT_BUBBLE_X, NEXT_BUBBLE_Y, BUBBLE_RADIUS + progress * 16, 0, TAU);
    ctx.stroke();
  }
}

function sceneX(layout: SceneLayout, x: number): number {
  return layout.ox + x * layout.scale;
}

function sceneY(layout: SceneLayout, y: number): number {
  return layout.oy + y * layout.scale;
}

/**
 * HUD, labels and menus are drawn in CSS pixels (not logical units) so they stay
 * legible on a 320 px phone instead of shrinking with the board.
 */
function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: SceneLayout,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  const hudW = Math.min(560, layout.w - 20, Math.max(300, VIEW_WIDTH * layout.scale));
  const x = (layout.w - hudW) / 2;
  const y = Math.max(6, layout.oy + 4);
  const bubbleTop = sceneY(layout, PLAY_TOP);
  const h = Math.min(38, Math.max(18, bubbleTop - y - 4));
  const gap = 4;
  const chipW = (hudW - gap * 3) / 4;
  const chips = [
    { label: '得分', value: formatScore(engine.score), accent: '#f5f3ff' },
    { label: '关卡', value: String(engine.level), accent: '#e9d5ff' },
    { label: '最高', value: formatScore(visual.best), accent: '#bae6fd' },
    { label: '距下降', value: `${engine.shotsUntilDrop} 发`, accent: '#fde68a' },
  ];
  const labelSize = Math.max(8, Math.min(10, h * 0.27));
  const bigSize = Math.max(10, Math.min(16, h * 0.42));
  const radius = Math.min(11, h * 0.32);

  for (let index = 0; index < chips.length; index += 1) {
    const chip = chips[index];
    const chipX = x + index * (chipW + gap);
    roundRectPath(ctx, chipX, y, chipW, h, radius);
    ctx.fillStyle = 'rgba(10, 16, 36, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${labelSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.92)';
    ctx.fillText(chip.label, chipX + 7, y + h * 0.3);

    const available = chipW - 14;
    let valueSize = bigSize;
    ctx.font = `800 ${valueSize}px ${FONT_FAMILY}`;
    const measured = ctx.measureText(chip.value).width;
    if (measured > available) {
      valueSize = Math.max(8, (valueSize * available) / measured);
    }
    ctx.font = `800 ${valueSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = chip.accent;
    ctx.fillText(chip.value, chipX + chipW - 7, y + h * 0.7);
  }

  const interval = shotsPerDropForLevel(engine.level);
  const fraction = engine.levelClearTimer > 0 ? 0 : clamp(engine.shotsUntilDrop / interval, 0, 1);
  const barX = x + 8;
  const barY = y + h - 4;
  const barW = hudW - 16;
  roundRectPath(ctx, barX, barY, barW, 2.5, 1.25);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.fill();
  if (fraction > 0) {
    roundRectPath(ctx, barX, barY, Math.max(4, barW * fraction), 2.5, 1.25);
    const bar = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    bar.addColorStop(0, 'rgba(251, 191, 36, 0.9)');
    bar.addColorStop(1, 'rgba(251, 113, 133, 0.92)');
    ctx.fillStyle = bar;
    ctx.fill();
  }
}

function drawDangerLabel(ctx: CanvasRenderingContext2D, layout: SceneLayout): void {
  ctx.font = `600 10px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(251, 113, 133, 0.68)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('危险线', sceneX(layout, FIELD_RIGHT - 8), sceneY(layout, DANGER_Y - 7));
}

function drawShooterHints(ctx: CanvasRenderingContext2D, layout: SceneLayout): void {
  ctx.font = `600 10px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('交换', sceneX(layout, NEXT_BUBBLE_X), sceneY(layout, NEXT_BUBBLE_Y + 34));

  ctx.font = `500 10px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
  ctx.fillText('拖动瞄准 · 松手发射', layout.w / 2, Math.min(layout.h - 5, sceneY(layout, 750)));
}

function drawEffects(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const bubble of visual.falling) {
    const alpha = clamp(bubble.life / bubble.maxLife, 0, 1);
    drawBubble(ctx, bubble.x, bubble.y, bubble.color, {
      alpha: alpha * 0.95,
      rotation: bubble.rotation,
      scale: 0.94 + (1 - alpha) * 0.1,
    });
  }

  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: SceneLayout, visual: VisualState): void {
  if (visual.bannerTimer <= 0 || visual.bannerText.length === 0) return;
  const progress = 1 - visual.bannerTimer;
  const alpha = clamp(Math.min(visual.bannerTimer * 4, progress * 6 + 0.15), 0, 1);
  const y = sceneY(layout, PLAY_TOP + 54) - progress * 8;
  const fontSize = Math.max(11, Math.min(14, layout.scale * 14));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
  const width = Math.min(layout.w - 24, ctx.measureText(visual.bannerText).width + 34);
  roundRectPath(ctx, layout.w / 2 - width / 2, y - 14, width, 28, 14);
  ctx.fillStyle = 'rgba(8, 13, 32, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.fillText(visual.bannerText, layout.w / 2, y + 0.5);
  ctx.restore();
}

function drawTextGradient(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  from: string,
  to: string,
): void {
  const gradient = ctx.createLinearGradient(x - 130, y, x + 130, y);
  gradient.addColorStop(0, from);
  gradient.addColorStop(0.55, to);
  gradient.addColorStop(1, '#f8fafc');
  ctx.fillStyle = gradient;
  ctx.fillText(text, x, y);
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  visual: VisualState,
): void {
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs * 0.004);
  ctx.save();
  ctx.shadowColor = 'rgba(99, 102, 241, 0.55)';
  ctx.shadowBlur = 18;
  roundRectPath(ctx, x, y, w, h, h / 2);
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  gradient.addColorStop(0, '#7c3aed');
  gradient.addColorStop(0.55, '#4f46e5');
  gradient.addColorStop(1, '#0ea5e9');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.22 + pulse * 0.2})`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.font = `800 ${Math.max(13, Math.min(16, h * 0.38))}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, x, y, w, h, 24);
  const panel = ctx.createLinearGradient(x, y, x, y + h);
  panel.addColorStop(0, 'rgba(20, 28, 58, 0.96)');
  panel.addColorStop(1, 'rgba(8, 12, 28, 0.97)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.38)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: SceneLayout,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  if (visual.overlay === 'none') return;
  const { w, h } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(4, 7, 18, 0.58)';
  ctx.fillRect(0, 0, w, h);

  const panelW = Math.min(360, w - 28);
  const panelH = Math.min(318, h - 24);
  const panelX = (w - panelW) / 2;
  const panelY = (h - panelH) / 2 - Math.min(10, panelH * 0.03);
  drawPanel(ctx, panelX, panelY, panelW, panelH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (visual.overlay === 'start') {
    const clusterY = panelY + panelH * 0.14;
    const spread = Math.min(46, panelW * 0.14);
    drawBubble(ctx, w / 2 - spread, clusterY, 0, { scale: 0.62 });
    drawBubble(ctx, w / 2, clusterY - 10, 3, { scale: 0.62 });
    drawBubble(ctx, w / 2 + spread, clusterY, 4, { scale: 0.62 });

    const titleSize = Math.max(22, Math.min(32, panelW * 0.095));
    ctx.font = `800 ${titleSize}px ${FONT_FAMILY}`;
    drawTextGradient(ctx, '彩泡消消', w / 2, panelY + panelH * 0.36, '#fda4af', '#c4b5fd');

    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.fillText('BUBBLE  SHOOTER', w / 2, panelY + panelH * 0.44);

    const hintSize = Math.max(11, Math.min(13, panelW * 0.038));
    ctx.font = `500 ${hintSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.88)';
    ctx.fillText('同色 3 颗以上连成一线即可消除', w / 2, panelY + panelH * 0.56);
    ctx.fillText('打掉悬空的泡泡串，会整串掉落', w / 2, panelY + panelH * 0.63);
    ctx.fillText('别让泡泡越过危险线', w / 2, panelY + panelH * 0.7);

    const buttonH = Math.min(46, panelH * 0.15);
    drawButton(
      ctx,
      w / 2 - Math.min(84, panelW * 0.3),
      panelY + panelH * 0.74,
      Math.min(168, panelW * 0.6),
      buttonH,
      '开始游戏',
      visual,
    );

    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.fillText('点击任意位置开始', w / 2, panelY + panelH * 0.93);
  } else {
    ctx.font = `800 ${Math.max(22, Math.min(28, panelW * 0.085))}px ${FONT_FAMILY}`;
    ctx.fillStyle = '#fda4af';
    ctx.fillText('泡泡触底', w / 2, panelY + panelH * 0.17);

    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.fillText(`抵达第 ${engine.level} 关`, w / 2, panelY + panelH * 0.26);

    ctx.font = `800 ${Math.max(28, Math.min(40, panelW * 0.11))}px ${FONT_FAMILY}`;
    ctx.fillStyle = '#fef3c7';
    ctx.fillText(formatScore(engine.score), w / 2, panelY + panelH * 0.4);

    ctx.font = `600 11px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.fillText(
      `最高分 ${formatScore(Math.max(visual.best, engine.score))}`,
      w / 2,
      panelY + panelH * 0.5,
    );

    if (visual.newRecord) {
      ctx.font = `800 11px ${FONT_FAMILY}`;
      ctx.fillStyle = '#86efac';
      ctx.fillText('新纪录！', w / 2, panelY + panelH * 0.57);
    }

    const buttonH = Math.min(46, panelH * 0.15);
    drawButton(
      ctx,
      w / 2 - Math.min(82, panelW * 0.29),
      panelY + panelH * 0.66,
      Math.min(164, panelW * 0.58),
      buttonH,
      '再来一局',
      visual,
    );

    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.fillText('按 R 或点击任意位置重开', w / 2, panelY + panelH * 0.9);
  }
  ctx.restore();
}

/**
 * Draws one complete frame. `layout` is measured in CSS pixels; the board and bubbles
 * are drawn in fixed logical units and scaled uniformly, while all text UI is drawn in
 * CSS pixels so it stays readable on small phones.
 */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: SceneLayout,
  engine: BubbleShooterEngine,
  visual: VisualState,
): void {
  const { dpr } = layout;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBackdrop(ctx, layout, visual);

  ctx.save();
  ctx.translate(layout.ox, layout.oy);
  ctx.scale(layout.scale, layout.scale);
  drawField(ctx, engine, visual.timeMs);
  drawBubbles(ctx, engine);
  drawAim(ctx, engine, visual);
  drawEffects(ctx, visual);
  drawShot(ctx, engine, visual);
  drawShooter(ctx, engine, visual);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);
  drawDangerLabel(ctx, layout);
  drawShooterHints(ctx, layout);
  drawBanner(ctx, layout, visual);
  drawOverlay(ctx, layout, engine, visual);

  ctx.restore();
}
