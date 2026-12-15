import {
  AI_PADDLE_ALONG,
  BALL_RADIUS,
  COURT_LENGTH,
  COURT_WIDTH,
  PADDLE_LENGTH,
  PADDLE_THICKNESS,
  PLAYER_PADDLE_ALONG,
  type TableTennisEngine,
} from './engine';
import type { GameStats } from './stats';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export interface ViewportLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  /** True when the court is drawn vertically (player at the bottom). */
  vertical: boolean;
  toolbarH: number;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  courtX: number;
  courtY: number;
  courtW: number;
  courtH: number;
  /** Screen pixels per logical court unit (uniform on both axes). */
  scale: number;
}

export interface TrailPoint {
  along: number;
  across: number;
}

export interface Particle {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface VisualState {
  trail: readonly TrailPoint[];
  particles: readonly Particle[];
  playerPaddleFlash: number;
  aiPaddleFlash: number;
  playerScoreFlash: number;
  aiScoreFlash: number;
  newRecord: boolean;
  stats: GameStats;
  timeMs: number;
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
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Computes the responsive layout: horizontal court in landscape, vertical court in portrait. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): ViewportLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const vertical = h > w * 1.02;
  const top = Math.max(0, toolbarH);
  const compact = w < 420;
  const hudH = compact ? 30 : 34;
  const pad = compact
    ? 4
    : h < 480
      ? 6
      : Math.max(8, Math.min(16, Math.round(Math.min(w, h) * 0.018)));
  const availW = Math.max(40, w - pad * 2);
  const availH = Math.max(40, h - top - hudH - pad * 2);
  const scale = vertical
    ? Math.min(availW / COURT_WIDTH, availH / COURT_LENGTH)
    : Math.min(availW / COURT_LENGTH, availH / COURT_WIDTH);
  const courtW = (vertical ? COURT_WIDTH : COURT_LENGTH) * scale;
  const courtH = (vertical ? COURT_LENGTH : COURT_WIDTH) * scale;
  const courtX = (w - courtW) / 2;
  const areaTop = top + hudH + pad;
  const courtY = areaTop + Math.max(0, (availH - courtH) / 2);

  return {
    w,
    h,
    dpr,
    vertical,
    toolbarH: top,
    hudX: 10,
    hudY: top + 2,
    hudW: w - 20,
    hudH: hudH - 4,
    courtX,
    courtY,
    courtW,
    courtH,
    scale,
  };
}

/** Maps logical court coordinates to CSS pixels inside the canvas. */
export function logicalToScreen(layout: ViewportLayout, along: number, across: number): Point {
  if (layout.vertical) {
    return {
      x: layout.courtX + across * layout.scale,
      y: layout.courtY + (COURT_LENGTH - along) * layout.scale,
    };
  }
  return {
    x: layout.courtX + along * layout.scale,
    y: layout.courtY + across * layout.scale,
  };
}

/** Converts a pointer position (client coordinates) into the logical across coordinate. */
export function pointerToAcross(
  layout: ViewportLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): number {
  if (layout.scale <= 0) return COURT_WIDTH / 2;
  if (layout.vertical) return (clientX - rect.left - layout.courtX) / layout.scale;
  return (clientY - rect.top - layout.courtY) / layout.scale;
}

function courtRadius(layout: ViewportLayout): number {
  return Math.max(8, Math.min(20, 16 * Math.max(0.72, layout.scale)));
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
  for (let i = 0; i < 8; i += 1) {
    if (ctx.measureText(text).width <= maxWidth || fontSize <= 8) break;
    fontSize -= 1;
    ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  }
  ctx.fillText(text, x, y);
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
  visual: VisualState,
): void {
  drawCourt(ctx, layout);

  ctx.save();
  roundRectPath(
    ctx,
    layout.courtX,
    layout.courtY,
    layout.courtW,
    layout.courtH,
    courtRadius(layout),
  );
  ctx.clip();
  drawParticles(ctx, layout, visual);
  drawTrail(ctx, layout, visual);
  drawPaddles(ctx, layout, engine, visual);
  drawBall(ctx, layout, engine);
  drawServeCountdown(ctx, layout, engine, visual);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);

  if (engine.status === 'gameover') {
    drawGameOver(ctx, layout, engine, visual);
  }
}

function drawCourt(ctx: CanvasRenderingContext2D, layout: ViewportLayout): void {
  const { courtX: x, courtY: y, courtW: w, courtH: h, vertical, scale } = layout;
  const radius = courtRadius(layout);

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  const base = ctx.createLinearGradient(x, y, x + w, y + h);
  base.addColorStop(0, '#071326');
  base.addColorStop(0.5, '#0a1c36');
  base.addColorStop(1, '#0b1430');
  ctx.fillStyle = base;
  ctx.fillRect(x, y, w, h);

  // Goal-end colour washes: cyan for the player, rose for the AI.
  if (vertical) {
    const topGrad = ctx.createLinearGradient(0, y, 0, y + h * 0.24);
    topGrad.addColorStop(0, 'rgba(244, 114, 182, 0.2)');
    topGrad.addColorStop(1, 'rgba(244, 114, 182, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(x, y, w, h * 0.24);

    const bottomGrad = ctx.createLinearGradient(0, y + h, 0, y + h * 0.76);
    bottomGrad.addColorStop(0, 'rgba(34, 211, 238, 0.2)');
    bottomGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(x, y + h * 0.76, w, h * 0.24);
  } else {
    const leftGrad = ctx.createLinearGradient(x, 0, x + w * 0.24, 0);
    leftGrad.addColorStop(0, 'rgba(34, 211, 238, 0.2)');
    leftGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(x, y, w * 0.24, h);

    const rightGrad = ctx.createLinearGradient(x + w, 0, x + w * 0.76, 0);
    rightGrad.addColorStop(0, 'rgba(244, 114, 182, 0.2)');
    rightGrad.addColorStop(1, 'rgba(244, 114, 182, 0)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(x + w * 0.76, y, w * 0.24, h);
  }

  // Faint tactical grid.
  ctx.strokeStyle = 'rgba(148, 197, 255, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (vertical) {
    for (let a = 100; a < COURT_WIDTH; a += 100) {
      const px = x + a * scale;
      ctx.moveTo(px, y);
      ctx.lineTo(px, y + h);
    }
    for (let l = 100; l < COURT_LENGTH; l += 100) {
      const py = y + (COURT_LENGTH - l) * scale;
      ctx.moveTo(x, py);
      ctx.lineTo(x + w, py);
    }
  } else {
    for (let a = 100; a < COURT_WIDTH; a += 100) {
      const py = y + a * scale;
      ctx.moveTo(x, py);
      ctx.lineTo(x + w, py);
    }
    for (let l = 100; l < COURT_LENGTH; l += 100) {
      const px = x + l * scale;
      ctx.moveTo(px, y);
      ctx.lineTo(px, y + h);
    }
  }
  ctx.stroke();

  // Dashed centre line.
  ctx.strokeStyle = 'rgba(148, 197, 255, 0.3)';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.setLineDash([Math.max(6, 14 * scale), Math.max(6, 12 * scale)]);
  ctx.beginPath();
  if (vertical) {
    ctx.moveTo(x, y + h / 2);
    ctx.lineTo(x + w, y + h / 2);
  } else {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Centre emblem.
  const centre = logicalToScreen(layout, COURT_LENGTH / 2, COURT_WIDTH / 2);
  const ringR = 44 * scale;
  ctx.strokeStyle = 'rgba(148, 197, 255, 0.2)';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, ringR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, ringR * 0.44, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(125, 211, 252, 0.08)';
  ctx.fill();
  ctx.restore();

  // Glowing frame.
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.52)';
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(56, 189, 248, 0.65)';
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(4, radius - 3));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  visual: VisualState,
): void {
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const point = logicalToScreen(layout, particle.along, particle.across);
    const radius = Math.max(0.8, particle.size * layout.scale * (0.4 + 0.6 * alpha));
    ctx.globalAlpha = alpha * 0.92;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawTrail(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  visual: VisualState,
): void {
  const baseRadius = BALL_RADIUS * layout.scale;
  const trail = visual.trail;
  for (let index = 0; index < trail.length; index += 1) {
    const point = trail[index]!;
    const ratio = (index + 1) / trail.length;
    const screen = logicalToScreen(layout, point.along, point.across);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, baseRadius * (0.25 + ratio * 0.6), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(253, 224, 71, ${0.04 + ratio * 0.22})`;
    ctx.fill();
  }
}

function drawPaddles(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
  visual: VisualState,
): void {
  drawPaddle(
    ctx,
    layout,
    PLAYER_PADDLE_ALONG,
    engine.playerAcross,
    'player',
    visual.playerPaddleFlash,
  );
  drawPaddle(ctx, layout, AI_PADDLE_ALONG, engine.aiAcross, 'ai', visual.aiPaddleFlash);
}

function drawPaddle(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  along: number,
  across: number,
  side: 'player' | 'ai',
  flash: number,
): void {
  const thicknessPx = PADDLE_THICKNESS * layout.scale;
  const lengthPx = PADDLE_LENGTH * layout.scale;
  const centre = logicalToScreen(layout, along, across);
  const w = layout.vertical ? lengthPx : thicknessPx;
  const h = layout.vertical ? thicknessPx : lengthPx;
  const x = centre.x - w / 2;
  const y = centre.y - h / 2;
  const radius = Math.min(thicknessPx / 2, Math.max(2, 5 * layout.scale));

  const light = side === 'player' ? '#a5f3fc' : '#fbcfe8';
  const base = side === 'player' ? '#22d3ee' : '#f472b6';
  const dark = side === 'player' ? '#0e7490' : '#be185d';
  const glow = side === 'player' ? 'rgba(34, 211, 238, 0.85)' : 'rgba(244, 114, 182, 0.85)';

  const gradient = layout.vertical
    ? ctx.createLinearGradient(x, y, x, y + h)
    : ctx.createLinearGradient(x, y, x + w, y);
  gradient.addColorStop(0, light);
  gradient.addColorStop(0.48, base);
  gradient.addColorStop(1, dark);

  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = 10 + clamp(flash, 0, 1) * 14;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x + w * 0.18, y + h * 0.18, w * 0.64, h * 0.64, Math.max(1, radius * 0.6));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.fill();
  if (flash > 0.02) {
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, flash * 0.85)})`;
    ctx.fill();
  }
  ctx.restore();
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
): void {
  const ball = engine.ball;
  const screen = logicalToScreen(layout, ball.along, ball.across);
  const r = BALL_RADIUS * layout.scale;

  ctx.save();
  ctx.shadowColor = 'rgba(250, 204, 21, 0.9)';
  ctx.shadowBlur = 16;
  const gradient = ctx.createRadialGradient(
    screen.x - r * 0.35,
    screen.y - r * 0.35,
    r * 0.12,
    screen.x,
    screen.y,
    r,
  );
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.45, '#fef08a');
  gradient.addColorStop(1, '#f59e0b');
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(screen.x - r * 0.32, screen.y - r * 0.32, r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fill();
}

function drawServeCountdown(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
  visual: VisualState,
): void {
  if (engine.status !== 'serve') return;
  const centre = logicalToScreen(layout, COURT_LENGTH / 2, COURT_WIDTH / 2);
  const compact = layout.w < 420;
  const pulse = 0.5 + 0.5 * Math.sin(visual.timeMs / 190);
  const ringR = BALL_RADIUS * layout.scale + (10 + pulse * 8) * Math.max(0.7, layout.scale);

  ctx.save();
  ctx.strokeStyle = `rgba(253, 224, 71, ${0.28 + pulse * 0.34})`;
  ctx.lineWidth = Math.max(1.5, 2 * layout.scale);
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, ringR, 0, Math.PI * 2);
  ctx.stroke();

  const count = Math.max(1, Math.ceil(engine.serveTimerMs / 500));
  const fraction = (engine.serveTimerMs % 500) / 500;
  const size = (compact ? 34 : 44) * (0.86 + 0.22 * fraction);
  const offset = Math.max(40, 60 * layout.scale);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.8)';
  ctx.shadowBlur = 18;
  ctx.fillText(String(count), centre.x, centre.y - offset);

  ctx.shadowBlur = 0;
  ctx.font = `600 ${compact ? 11 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
  ctx.fillText('准备发球', centre.x, centre.y + offset * 0.85);
  ctx.restore();
}

function drawHudScore(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  side: 'player' | 'ai',
  score: number,
  flash: number,
  compact: boolean,
  y: number,
): void {
  const color = side === 'player' ? '#67e8f9' : '#f9a8d4';
  const glow = side === 'player' ? 'rgba(34, 211, 238, 0.9)' : 'rgba(244, 114, 182, 0.9)';
  const label = side === 'player' ? '你' : '电脑';
  const labelSize = compact ? 11 : 13;
  const numSize = (compact ? 22 : 27) * (1 + clamp(flash, 0, 1) * 0.25);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.shadowColor = glow;
  ctx.shadowBlur = 6 + clamp(flash, 0, 1) * 16;
  if (side === 'player') {
    const x = layout.hudX + (compact ? 0 : 4);
    ctx.textAlign = 'left';
    ctx.font = `700 ${labelSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.fillText(label, x, y + 1);
    const labelWidth = ctx.measureText(label).width;
    ctx.font = `900 ${numSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = flash > 0.05 ? '#ffffff' : color;
    ctx.fillText(String(score), x + labelWidth + 5, y);
  } else {
    const x = layout.w - layout.hudX - (compact ? 0 : 4);
    ctx.textAlign = 'right';
    ctx.font = `700 ${labelSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.fillText(label, x, y + 1);
    const labelWidth = ctx.measureText(label).width;
    ctx.font = `900 ${numSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = flash > 0.05 ? '#ffffff' : color;
    ctx.fillText(String(score), x - labelWidth - 5, y);
  }
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
  visual: VisualState,
): void {
  const compact = layout.w < 420;
  const y = layout.hudY;
  const h = layout.hudH;
  const scoreY = y + h * 0.5;

  drawHudScore(
    ctx,
    layout,
    'player',
    engine.score.player,
    visual.playerScoreFlash,
    compact,
    scoreY,
  );
  drawHudScore(ctx, layout, 'ai', engine.score.ai, visual.aiScoreFlash, compact, scoreY);

  const centreMax = Math.max(70, layout.w - (compact ? 156 : 240));
  ctx.save();
  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    `回合 ${engine.rally}`,
    layout.w / 2,
    y + h * 0.34,
    centreMax,
    compact ? 12 : 13,
    700,
    '#e2e8f0',
  );
  fitText(
    ctx,
    `战绩 ${visual.stats.wins} 胜 ${visual.stats.losses} 负 · 最长 ${visual.stats.longestRally}`,
    layout.w / 2,
    y + h * 0.76,
    centreMax,
    compact ? 9.5 : 11,
    500,
    '#94a3b8',
  );
  ctx.restore();
}

function drawGameOver(
  ctx: CanvasRenderingContext2D,
  layout: ViewportLayout,
  engine: TableTennisEngine,
  visual: VisualState,
): void {
  const compact = layout.w < 420;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 7, 18, 0.72)';
  ctx.fillRect(0, 0, layout.w, layout.h);

  const cardW = Math.min(layout.w - 24, 372);
  const cardH = compact ? 204 : 232;
  const cardX = (layout.w - cardW) / 2;
  const areaTop = layout.toolbarH;
  const cardY = Math.max(areaTop + 6, areaTop + (layout.h - areaTop - cardH) / 2);
  const won = engine.winner === 'player';
  const accentSoft = won ? 'rgba(34, 211, 238, 0.5)' : 'rgba(244, 114, 182, 0.5)';

  const background = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
  background.addColorStop(0, '#0d1c38');
  background.addColorStop(1, '#111530');
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.fillStyle = background;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 12;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = accentSoft;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const centreX = layout.w / 2;
  ctx.textBaseline = 'middle';
  let y = cardY + (compact ? 34 : 40);
  fitText(
    ctx,
    won ? '你赢了！' : '电脑获胜',
    centreX,
    y,
    cardW - 32,
    compact ? 26 : 30,
    900,
    won ? '#67e8f9' : '#f9a8d4',
  );
  y += compact ? 40 : 46;
  fitText(
    ctx,
    `${engine.score.player}  :  ${engine.score.ai}`,
    centreX,
    y,
    cardW - 40,
    compact ? 24 : 28,
    800,
    '#f8fafc',
  );
  y += compact ? 30 : 36;
  const recordText = visual.newRecord
    ? `最长回合 ${engine.matchLongestRally} · 新纪录！`
    : `最长回合 ${engine.matchLongestRally}`;
  fitText(
    ctx,
    recordText,
    centreX,
    y,
    cardW - 36,
    compact ? 13 : 14,
    600,
    visual.newRecord ? '#fbbf24' : '#cbd5e1',
  );
  y += compact ? 22 : 26;
  fitText(
    ctx,
    `战绩 ${visual.stats.wins} 胜 ${visual.stats.losses} 负`,
    centreX,
    y,
    cardW - 36,
    compact ? 12 : 13,
    500,
    '#94a3b8',
  );
  y += compact ? 32 : 38;

  const pillW = Math.min(cardW - 36, compact ? 230 : 260);
  const pillH = compact ? 32 : 36;
  roundRectPath(ctx, centreX - pillW / 2, y - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = won ? 'rgba(34, 211, 238, 0.16)' : 'rgba(244, 114, 182, 0.16)';
  ctx.fill();
  ctx.strokeStyle = accentSoft;
  ctx.lineWidth = 1;
  ctx.stroke();
  fitText(
    ctx,
    '点击屏幕 / 按 Enter 再来一局',
    centreX,
    y + 1,
    pillW - 20,
    compact ? 11.5 : 13,
    600,
    '#e2e8f0',
  );
  ctx.restore();
}
