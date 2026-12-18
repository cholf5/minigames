/**
 * 瞄准训练 — Canvas 2D 场景绘制。
 *
 * 只读取引擎状态与界面层传入的视觉特效（粒子 / 飘字 / 准星），不修改引擎、不访问 DOM。
 * 逻辑坐标与 Canvas 的 CSS 像素一致，缩放由 Game 层通过 `ctx.setTransform(dpr, ...)` 处理。
 * 所有颜色与图形均为原创的霓虹靶场几何风格，不引用任何外部资源。
 */
import {
  COUNTDOWN_MS,
  COUNTDOWN_STEP_MS,
  MODE_LABELS,
  SIZE_SHORT_LABELS,
  type AimEngine,
  type FieldSize,
  type Target,
} from './engine';

export const PALETTE = {
  bgA: '#060a1c',
  bgB: '#0b1232',
  bgC: '#111b40',
  grid: 'rgba(126, 160, 255, 0.10)',
  decor: 'rgba(120, 160, 255, 0.085)',
  bracket: 'rgba(103, 232, 249, 0.30)',
  cyan: '#22d3ee',
  cyanBright: '#7ee8f7',
  gold: '#ffd166',
  hot: '#ff4d6d',
  hotSoft: '#ff8fa3',
  decoy: '#9fb0cc',
  decoyDark: '#6b7da3',
  coral: '#fb7185',
  danger: '#ff5d7a',
  white: '#f8fbff',
} as const;

export const GO_BANNER_MS = 520;

const FONT_STACK =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  shape: 'spark' | 'dot' | 'ring' | 'cross';
  gravity: number;
  rot: number;
  vrot: number;
  /** 半径每毫秒增长量（仅 ring 使用）。 */
  grow: number;
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
  vy: number;
}

export interface ReticleState {
  x: number;
  y: number;
  visible: boolean;
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  reticle: ReticleState;
  shakeX: number;
  shakeY: number;
  goBannerMs: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 把指针的视口坐标换算为场地逻辑坐标（纯函数，便于测试）。 */
export function mapPointerToField(
  rect: RectLike,
  clientX: number,
  clientY: number,
  field: FieldSize,
): { x: number; y: number } {
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : 1;
  return {
    x: ((clientX - rect.left) / width) * field.width,
    y: ((clientY - rect.top) / height) * field.height,
  };
}

function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) ** 3;
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  engine: AimEngine,
  visual: VisualState,
): void {
  const width = engine.field.width;
  const height = engine.field.height;

  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, width, height, visual);
  drawRangeDecor(ctx, width, height, engine);

  const shaking = !visual.reducedMotion && (visual.shakeX !== 0 || visual.shakeY !== 0);
  ctx.save();
  if (shaking) ctx.translate(visual.shakeX, visual.shakeY);

  if (engine.countdownStep === 0) {
    for (const target of engine.targets) {
      drawTarget(ctx, engine, target, visual);
    }
  }
  drawParticles(ctx, visual.particles);
  drawFloaters(ctx, visual.floaters);
  ctx.restore();

  if (engine.status === 'playing' && visual.reticle.visible) {
    drawReticle(ctx, visual.reticle.x, visual.reticle.y);
  }
  if (engine.countdownStep > 0) {
    drawCountdown(ctx, engine, width, height, visual);
  }
  if (visual.goBannerMs > 0) {
    drawGoBanner(ctx, width, height, visual);
  }
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  visual: VisualState,
): void {
  const base = ctx.createLinearGradient(0, 0, width * 0.35, height);
  base.addColorStop(0, PALETTE.bgA);
  base.addColorStop(0.55, PALETTE.bgB);
  base.addColorStop(1, PALETTE.bgC);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const reach = Math.max(width, height) * 0.6;
  const glowA = ctx.createRadialGradient(
    width * 0.1,
    height * 0.06,
    0,
    width * 0.1,
    height * 0.06,
    reach,
  );
  glowA.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
  glowA.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, width, height);

  const glowB = ctx.createRadialGradient(
    width * 0.92,
    height * 0.96,
    0,
    width * 0.92,
    height * 0.96,
    reach,
  );
  glowB.addColorStop(0, 'rgba(139, 92, 246, 0.16)');
  glowB.addColorStop(1, 'rgba(139, 92, 246, 0)');
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, width, height);

  // 缓慢下移的点阵网格；减少动态偏好时保持静止。
  const spacing = 26;
  const drift = visual.reducedMotion ? 0 : (visual.timeMs * 0.006) % spacing;
  ctx.fillStyle = PALETTE.grid;
  for (let y = -spacing + drift; y < height + spacing; y += spacing) {
    for (let x = -spacing; x < width + spacing; x += spacing) {
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }
  }
}

function drawRangeDecor(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  engine: AimEngine,
): void {
  const cx = width / 2;
  const cy = height / 2 + 4;
  const side = Math.min(width, height);

  ctx.save();
  ctx.strokeStyle = PALETTE.decor;
  ctx.lineWidth = 1;
  for (const ratio of [0.42, 0.7, 1.0, 1.32, 1.66]) {
    ctx.beginPath();
    ctx.arc(cx, cy, side * 0.5 * ratio, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - side * 0.86, cy);
  ctx.lineTo(cx + side * 0.86, cy);
  ctx.moveTo(cx, cy - side * 0.86);
  ctx.lineTo(cx, cy + side * 0.86);
  ctx.stroke();

  // 四角取景标记
  ctx.strokeStyle = PALETTE.bracket;
  ctx.lineWidth = 2;
  const inset = 9;
  const arm = 15;
  const corners: Array<[number, number, number, number]> = [
    [inset, inset, 1, 1],
    [width - inset, inset, -1, 1],
    [inset, height - inset, 1, -1],
    [width - inset, height - inset, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + sx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * arm);
    ctx.stroke();
  }

  // 底部靶道刻度（让安全区看起来像训练靶道）
  if (engine.status === 'playing' || engine.status === 'countdown') {
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.16)';
    ctx.lineWidth = 1;
    const baseline = height - 58;
    const left = Math.max(28, width * 0.12);
    const right = width - left;
    ctx.beginPath();
    ctx.moveTo(left, baseline);
    ctx.lineTo(right, baseline);
    ctx.stroke();
    for (let x = left; x <= right + 0.5; x += 24) {
      const tall = Math.round((x - left) / 24) % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, baseline);
      ctx.lineTo(x, baseline - (tall ? 7 : 4));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawTarget(
  ctx: CanvasRenderingContext2D,
  engine: AimEngine,
  target: Target,
  visual: VisualState,
): void {
  const elapsed = engine.playElapsedMs - target.spawnedAt;

  ctx.save();
  ctx.translate(target.x, target.y);

  // 限时靶外圈的剩余时间弧
  if (target.ttlMs !== null && target.expiresAt !== null) {
    const guideRadius = target.baseRadius + 7;
    const remaining = Math.min(
      1,
      Math.max(0, (target.expiresAt - engine.playElapsedMs) / target.ttlMs),
    );
    ctx.lineWidth = 2;
    ctx.strokeStyle =
      target.kind === 'hot' ? 'rgba(255, 209, 102, 0.2)' : 'rgba(159, 176, 204, 0.16)';
    ctx.beginPath();
    ctx.arc(0, 0, guideRadius, 0, Math.PI * 2);
    ctx.stroke();
    if (remaining > 0) {
      ctx.strokeStyle =
        target.kind === 'hot' ? 'rgba(255, 209, 102, 0.88)' : 'rgba(159, 176, 204, 0.6)';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, guideRadius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
  }

  const spawn = visual.reducedMotion ? 1 : easeOutCubic(elapsed / 150);
  const scale = visual.reducedMotion ? 1 : 0.72 + 0.28 * spawn;
  const alpha = visual.reducedMotion ? 1 : 0.35 + 0.65 * spawn;
  ctx.globalAlpha = alpha;
  const radius = Math.max(1, target.radius * scale);

  if (target.kind === 'decoy') {
    drawDecoy(ctx, radius, visual);
  } else {
    drawHot(ctx, radius, target, visual);
  }
  ctx.restore();
}

function drawHot(
  ctx: CanvasRenderingContext2D,
  radius: number,
  target: Target,
  visual: VisualState,
): void {
  const r = radius;
  const pulse = visual.reducedMotion ? 0 : Math.sin(visual.timeMs * 0.006 + target.id) * 0.035;

  if (!visual.reducedMotion) {
    const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.05);
    glow.addColorStop(0, 'rgba(255, 77, 109, 0.34)');
    glow.addColorStop(0.6, 'rgba(255, 77, 109, 0.12)');
    glow.addColorStop(1, 'rgba(255, 77, 109, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2.05, 0, Math.PI * 2);
    ctx.fill();
  }

  // 玻璃质感底色
  const body = ctx.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.1, 0, 0, r);
  body.addColorStop(0, 'rgba(255, 138, 160, 0.26)');
  body.addColorStop(0.55, 'rgba(36, 16, 44, 0.82)');
  body.addColorStop(1, 'rgba(14, 10, 30, 0.9)');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // 外圈霓虹环
  const outerWidth = Math.max(2.4, r * 0.13);
  ctx.lineWidth = outerWidth;
  ctx.strokeStyle = PALETTE.hot;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, r - outerWidth / 2), 0, Math.PI * 2);
  ctx.stroke();

  // 金色中环
  ctx.lineWidth = Math.max(1.8, r * 0.085);
  ctx.strokeStyle = PALETTE.gold;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.stroke();

  // 靶心
  ctx.fillStyle = PALETTE.gold;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.5, r * 0.3 * (1 + pulse)), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff8e6';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, r * 0.13), 0, Math.PI * 2);
  ctx.fill();

  // 四个方位的瞄准刻度
  ctx.strokeStyle = PALETTE.hot;
  ctx.lineWidth = Math.max(1.6, r * 0.07);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let index = 0; index < 4; index += 1) {
    const angle = (Math.PI / 2) * index;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(cos * r * 0.8, sin * r * 0.8);
    ctx.lineTo(cos * r * 0.99, sin * r * 0.99);
  }
  ctx.stroke();
}

function drawDecoy(ctx: CanvasRenderingContext2D, radius: number, visual: VisualState): void {
  const outer = radius * 0.94;

  if (!visual.reducedMotion) {
    const glow = ctx.createRadialGradient(0, 0, radius * 0.3, 0, 0, radius * 1.9);
    glow.addColorStop(0, 'rgba(159, 176, 204, 0.2)');
    glow.addColorStop(1, 'rgba(159, 176, 204, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.moveTo(0, -outer);
  ctx.lineTo(outer, 0);
  ctx.lineTo(0, outer);
  ctx.lineTo(-outer, 0);
  ctx.closePath();
  ctx.fillStyle = 'rgba(20, 27, 52, 0.86)';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2.2, radius * 0.12);
  ctx.strokeStyle = PALETTE.decoy;
  ctx.stroke();

  const inner = outer * 0.55;
  ctx.beginPath();
  ctx.moveTo(0, -inner);
  ctx.lineTo(inner, 0);
  ctx.lineTo(0, inner);
  ctx.lineTo(-inner, 0);
  ctx.closePath();
  ctx.lineWidth = Math.max(1.5, radius * 0.07);
  ctx.strokeStyle = PALETTE.decoyDark;
  ctx.stroke();

  const arm = outer * 0.33;
  ctx.lineWidth = Math.max(2, radius * 0.09);
  ctx.strokeStyle = PALETTE.decoy;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-arm, -arm);
  ctx.lineTo(arm, arm);
  ctx.moveTo(arm, -arm);
  ctx.lineTo(-arm, arm);
  ctx.stroke();
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: readonly Particle[]): void {
  for (const particle of particles) {
    const ratio = Math.max(0, Math.min(1, particle.life / particle.maxLife));
    ctx.save();
    ctx.globalAlpha = ratio;
    if (particle.shape === 'ring') {
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(1.5, particle.size * 0.09);
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, Math.max(0.5, particle.size), 0, Math.PI * 2);
      ctx.stroke();
    } else if (particle.shape === 'cross') {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(2.5, particle.size * 0.26);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-particle.size, -particle.size);
      ctx.lineTo(particle.size, particle.size);
      ctx.moveTo(particle.size, -particle.size);
      ctx.lineTo(-particle.size, particle.size);
      ctx.stroke();
    } else if (particle.shape === 'spark') {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.fillStyle = particle.color;
      ctx.fillRect(
        -particle.size * 1.4,
        -particle.size * 0.42,
        particle.size * 2.8,
        particle.size * 0.84,
      );
    } else {
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(
        particle.x,
        particle.y,
        Math.max(0.5, particle.size * (0.5 + 0.5 * ratio)),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawFloaters(ctx: CanvasRenderingContext2D, floaters: readonly Floater[]): void {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const floater of floaters) {
    const ratio = Math.max(0, Math.min(1, floater.life / floater.maxLife));
    const alpha = Math.min(1, ratio * 2.4);
    const y = floater.y - (1 - ratio) * 6;
    ctx.globalAlpha = alpha;
    ctx.font = `800 ${floater.size}px ${FONT_STACK}`;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(4, 8, 20, 0.72)';
    ctx.strokeText(floater.text, floater.x, y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, floater.x, y);
  }
  ctx.restore();
}

function drawReticle(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = 'rgba(126, 232, 247, 0.95)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (let index = 0; index < 4; index += 1) {
    const angle = (Math.PI / 2) * index;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(cos * 13, sin * 13);
    ctx.lineTo(cos * 19, sin * 19);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCountdown(
  ctx: CanvasRenderingContext2D,
  engine: AimEngine,
  width: number,
  height: number,
  visual: VisualState,
): void {
  const cx = width / 2;
  const cy = height / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(4, 8, 20, 0.56)';
  ctx.fillRect(0, 0, width, height);

  const radius = Math.max(44, Math.min(84, Math.min(width, height) * 0.17));
  const lineWidth = Math.max(5, radius * 0.09);
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = 'rgba(125, 170, 255, 0.22)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  const progress = Math.max(0, Math.min(1, engine.countdownRemaining / COUNTDOWN_MS));
  ctx.strokeStyle = PALETTE.cyan;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  ctx.stroke();

  const step = engine.countdownStep;
  const remainInStep = engine.countdownRemaining - (step - 1) * COUNTDOWN_STEP_MS;
  const elapsedInStep = Math.max(0, COUNTDOWN_STEP_MS - remainInStep);
  const scale = visual.reducedMotion ? 1 : 1 + 0.22 * Math.max(0, 1 - elapsedInStep / 140);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(radius * 0.86)}px ${FONT_STACK}`;
  if (!visual.reducedMotion) {
    ctx.shadowColor = 'rgba(34, 211, 238, 0.75)';
    ctx.shadowBlur = 22;
  }
  ctx.fillStyle = PALETTE.white;
  ctx.fillText(String(step), 0, 2);
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillStyle = 'rgba(190, 208, 245, 0.88)';
  ctx.fillText(
    `${MODE_LABELS[engine.mode]} · ${SIZE_SHORT_LABELS[engine.size]}靶 · 准备瞄准`,
    cx,
    cy - radius - 22,
  );
  ctx.restore();
}

function drawGoBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  visual: VisualState,
): void {
  const ratio = Math.max(0, Math.min(1, visual.goBannerMs / GO_BANNER_MS));
  const appear = 1 - ratio;
  const scale = visual.reducedMotion ? 1 : 0.82 + 0.32 * Math.min(1, appear * 4);
  ctx.save();
  ctx.globalAlpha = Math.min(1, ratio * 3);
  ctx.translate(width / 2, height * 0.4);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 38px ${FONT_STACK}`;
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(4, 8, 20, 0.72)';
  ctx.strokeText('开始!', 0, 0);
  ctx.fillStyle = PALETTE.gold;
  ctx.fillText('开始!', 0, 0);
  ctx.restore();
}
