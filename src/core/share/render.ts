import { ACHIEVEMENT_ICON_SHAPES, ACHIEVEMENT_ICON_STROKE_WIDTH } from '../achievements/icons';
import { PROGRESS_RING_START, formatShareDate, getShareSize, progressRingSweep } from './data';
import type {
  AchievementsShareData,
  GameShareData,
  ShareAchievementItem,
  ShareCardData,
  ShareCardTheme,
} from './types';

/**
 * Canvas renderer for the share cards. Everything is drawn with browser primitives
 * (Canvas 2D + Path2D); importing this module does not touch the DOM, so it is safe
 * to import from Node-based unit tests.
 */

interface SharePalette {
  background: string;
  backgroundAlt: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  fg: string;
  muted: string;
  accent: string;
  accent2: string;
  accentSoft: string;
  accentBorder: string;
  lockedTile: string;
  lockedBorder: string;
  glowA: string;
  glowB: string;
  onAccent: string;
}

const PALETTES: Readonly<Record<ShareCardTheme, SharePalette>> = {
  dark: {
    background: '#070a12',
    backgroundAlt: '#0c1120',
    surface: '#101728',
    surfaceAlt: '#162036',
    border: 'rgba(148,163,184,0.18)',
    fg: '#f1f5f9',
    muted: '#8fa0bd',
    accent: '#8b5cf6',
    accent2: '#22d3ee',
    accentSoft: 'rgba(139,92,246,0.16)',
    accentBorder: 'rgba(139,92,246,0.45)',
    lockedTile: 'rgba(148,163,184,0.07)',
    lockedBorder: 'rgba(148,163,184,0.14)',
    glowA: 'rgba(139,92,246,0.32)',
    glowB: 'rgba(34,211,238,0.18)',
    onAccent: '#ffffff',
  },
  light: {
    background: '#f4f6fb',
    backgroundAlt: '#e9eef8',
    surface: '#ffffff',
    surfaceAlt: '#f1f4fb',
    border: 'rgba(15,23,42,0.10)',
    fg: '#0f172a',
    muted: '#5a6a84',
    accent: '#7c3aed',
    accent2: '#0891b2',
    accentSoft: 'rgba(124,58,237,0.10)',
    accentBorder: 'rgba(124,58,237,0.38)',
    lockedTile: 'rgba(15,23,42,0.035)',
    lockedBorder: 'rgba(15,23,42,0.08)',
    glowA: 'rgba(124,58,237,0.16)',
    glowB: 'rgba(8,145,178,0.14)',
    onAccent: '#ffffff',
  },
};

const FONT_STACK =
  "'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans SC',system-ui,-apple-system,'Segoe UI',sans-serif";
const PAGE_PADDING = 72;
const CONTENT_WIDTH = 1008 - PAGE_PADDING;
const HEADER_DIVIDER = 152;

const font = (weight: number, size: number): string => `${weight} ${size}px ${FONT_STACK}`;

interface TextOptions {
  size: number;
  weight?: number;
  color: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  maxWidth?: number;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let fitted = text;
  while (fitted.length > 0 && ctx.measureText(`${fitted}${ellipsis}`).width > maxWidth) {
    fitted = fitted.slice(0, -1);
  }
  return fitted.length > 0 ? `${fitted}${ellipsis}` : '';
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TextOptions,
): number {
  ctx.font = font(options.weight ?? 600, options.size);
  ctx.fillStyle = options.color;
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  const rendered = options.maxWidth ? fitText(ctx, text, options.maxWidth) : text;
  ctx.fillText(rendered, x, y);
  return ctx.measureText(rendered).width;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const char of text) {
    const next = current + char;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
      continue;
    }
    if (lines.length === maxLines - 1) {
      lines.push(fitText(ctx, next, maxWidth));
      return lines;
    }
    lines.push(current);
    current = char;
  }
  if (current.length > 0) lines.push(current);
  return lines.slice(0, maxLines);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  stroke: string,
  lineWidth = 1.5,
): void {
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function radialGlow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
): void {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  height: number,
): void {
  const gradient = ctx.createLinearGradient(0, 0, 1080, height);
  gradient.addColorStop(0, palette.backgroundAlt);
  gradient.addColorStop(1, palette.background);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1080, height);

  // Subtle dot grid.
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = palette.border;
  for (let y = 24; y < height; y += 48) {
    for (let x = 24; x < 1080; x += 48) {
      ctx.beginPath();
      ctx.arc(x, y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  radialGlow(ctx, 1010, 40, 460, palette.glowA);
  radialGlow(ctx, 60, height - 30, 430, palette.glowB);

  ctx.save();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  for (const [cx, cy, radius] of [
    [960, -40, 220],
    [960, -40, 300],
    [-20, height + 20, 260],
  ] as const) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const scale = size / 32;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const gradient = ctx.createLinearGradient(0, 0, 32, 32);
  gradient.addColorStop(0, '#a78bfa');
  gradient.addColorStop(1, '#22d3ee');
  fillRoundRect(ctx, 0, 0, 32, 32, 9, gradient);
  ctx.fillStyle = '#ffffff';
  fillRoundRect(ctx, 8, 13, 2.4, 6, 1, '#ffffff');
  fillRoundRect(ctx, 6, 14.8, 6.4, 2.4, 1, '#ffffff');
  drawCircle(ctx, 21, 14.5, 1.8, '#ffffff');
  ctx.save();
  ctx.globalAlpha = 0.85;
  drawCircle(ctx, 24.4, 17.8, 1.8, '#ffffff');
  ctx.restore();
  ctx.restore();
}

function drawHeader(ctx: CanvasRenderingContext2D, palette: SharePalette, dateLabel: string): void {
  drawBrandMark(ctx, PAGE_PADDING, 60, 64);
  drawText(ctx, 'MINI GAMES COLLECTION', PAGE_PADDING + 80, 86, {
    size: 22,
    weight: 800,
    color: palette.fg,
  });
  drawText(ctx, 'PLAY · COLLECT · SHARE', PAGE_PADDING + 80, 114, {
    size: 14,
    weight: 600,
    color: palette.muted,
  });
  drawText(ctx, dateLabel, PAGE_PADDING + CONTENT_WIDTH, 98, {
    size: 18,
    weight: 600,
    color: palette.muted,
    align: 'right',
  });

  ctx.beginPath();
  ctx.moveTo(PAGE_PADDING, HEADER_DIVIDER);
  ctx.lineTo(PAGE_PADDING + CONTENT_WIDTH, HEADER_DIVIDER);
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  dateLabel: string,
  dividerY: number,
  textBaseline: number,
): void {
  ctx.beginPath();
  ctx.moveTo(PAGE_PADDING, dividerY);
  ctx.lineTo(PAGE_PADDING + CONTENT_WIDTH, dividerY);
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawText(ctx, 'Mini Games Collection · 即点即玩，无需安装', PAGE_PADDING, textBaseline, {
    size: 17,
    weight: 500,
    color: palette.muted,
  });
  drawText(ctx, `生成于 ${dateLabel}`, PAGE_PADDING + CONTENT_WIDTH, textBaseline, {
    size: 17,
    weight: 500,
    color: palette.muted,
    align: 'right',
  });
}

interface IconTransform {
  rotate?: readonly [angle: number, cx: number, cy: number];
}

function applyRotation(ctx: CanvasRenderingContext2D, rotate: IconTransform['rotate']): void {
  if (!rotate) return;
  const [angle, cx, cy] = rotate;
  ctx.translate(cx, cy);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.translate(-cx, -cy);
}

/** Draws an achievement icon (24×24 geometry) at `size` px into the canvas. */
export function drawAchievementIcon(
  ctx: CanvasRenderingContext2D,
  icon: ShareAchievementItem['icon'],
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  const scale = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;

  for (const shape of ACHIEVEMENT_ICON_SHAPES[icon]) {
    ctx.save();
    ctx.globalAlpha = shape.opacity ?? 1;
    applyRotation(ctx, shape.rotate);
    ctx.lineWidth = shape.strokeWidth ?? ACHIEVEMENT_ICON_STROKE_WIDTH;
    const fill = shape.fill ? color : null;
    if (shape.type === 'path') {
      const path = new Path2D(shape.d);
      if (fill) {
        ctx.globalAlpha *= shape.fillOpacity ?? 1;
        ctx.fillStyle = fill;
        ctx.fill(path);
      } else {
        ctx.stroke(path);
      }
    } else if (shape.type === 'circle') {
      ctx.beginPath();
      ctx.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      } else {
        ctx.stroke();
      }
    } else {
      roundRectPath(ctx, shape.x, shape.y, shape.width, shape.height, shape.rx ?? 0);
      if (fill) {
        ctx.globalAlpha *= shape.fillOpacity ?? 1;
        ctx.fillStyle = fill;
        ctx.fill();
      } else {
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawCheck(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 4.5, cy);
  ctx.lineTo(cx - 1, cy + 3.5);
  ctx.lineTo(cx + 4.5, cy - 3.5);
  ctx.stroke();
  ctx.restore();
}

function accentGradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  palette: SharePalette,
): CanvasGradient {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  gradient.addColorStop(0, palette.accent);
  gradient.addColorStop(1, palette.accent2);
  return gradient;
}

function drawProgressRing(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  percent: number,
): void {
  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = palette.surfaceAlt;
  ctx.stroke();

  const sweep = progressRingSweep(percent);
  if (sweep > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, PROGRESS_RING_START, PROGRESS_RING_START + sweep);
    ctx.strokeStyle = accentGradient(
      ctx,
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
      palette,
    );
    ctx.stroke();
  }
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(800, 44);
  ctx.fillStyle = palette.fg;
  ctx.fillText(`${percent}%`, cx, cy - 8);
  ctx.font = font(600, 16);
  ctx.fillStyle = palette.muted;
  ctx.fillText('完成度', cx, cy + 32);
}

function drawPlatformTile(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  item: ShareAchievementItem,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  fillRoundRect(ctx, x, y, width, height, 18, item.unlocked ? palette.surface : palette.lockedTile);
  strokeRoundRect(
    ctx,
    x,
    y,
    width,
    height,
    18,
    item.unlocked ? palette.accentBorder : palette.lockedBorder,
    item.unlocked ? 1.8 : 1.2,
  );

  const iconRadius = Math.max(14, Math.min(20, height * 0.26));
  const iconSize = iconRadius * 1.1;
  const iconCx = x + width / 2;
  const iconCy = y + Math.min(32, height * 0.38);
  if (item.unlocked) {
    drawCircle(
      ctx,
      iconCx,
      iconCy,
      iconRadius,
      accentGradient(
        ctx,
        iconCx - iconRadius,
        iconCy - iconRadius,
        iconCx + iconRadius,
        iconCy + iconRadius,
        palette,
      ),
    );
    drawAchievementIcon(
      ctx,
      item.icon,
      iconCx - iconSize / 2,
      iconCy - iconSize / 2,
      iconSize,
      palette.onAccent,
    );
    drawCircle(ctx, x + width - 13, y + 13, 8.5, palette.accent);
    drawCheck(ctx, x + width - 13, y + 13, palette.onAccent);
  } else {
    drawCircle(ctx, iconCx, iconCy, iconRadius, palette.surfaceAlt);
    ctx.save();
    ctx.globalAlpha = 0.5;
    drawAchievementIcon(
      ctx,
      item.icon,
      iconCx - iconSize / 2,
      iconCy - iconSize / 2,
      iconSize,
      palette.muted,
    );
    ctx.restore();
  }

  drawText(ctx, item.name, iconCx, y + height - 11, {
    size: height >= 76 ? 15 : 13,
    weight: item.unlocked ? 700 : 500,
    color: item.unlocked ? palette.fg : palette.muted,
    align: 'center',
    maxWidth: width - 12,
  });
}

function drawMilestoneTile(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  item: ShareAchievementItem,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  fillRoundRect(ctx, x, y, width, height, 18, item.unlocked ? palette.surface : palette.lockedTile);
  strokeRoundRect(
    ctx,
    x,
    y,
    width,
    height,
    18,
    item.unlocked ? palette.accentBorder : palette.lockedBorder,
    item.unlocked ? 1.8 : 1.2,
  );

  const iconRadius = Math.max(12, Math.min(17, height * 0.26));
  const iconSize = iconRadius * 1.15;
  const iconCx = x + Math.max(24, iconRadius + 9);
  const iconCy = y + height / 2;
  if (item.unlocked) {
    drawCircle(
      ctx,
      iconCx,
      iconCy,
      iconRadius,
      accentGradient(
        ctx,
        iconCx - iconRadius,
        iconCy - iconRadius,
        iconCx + iconRadius,
        iconCy + iconRadius,
        palette,
      ),
    );
    drawAchievementIcon(
      ctx,
      item.icon,
      iconCx - iconSize / 2,
      iconCy - iconSize / 2,
      iconSize,
      palette.onAccent,
    );
    drawCircle(ctx, x + width - 12, y + 12, 8, palette.accent);
    drawCheck(ctx, x + width - 12, y + 12, palette.onAccent);
  } else {
    drawCircle(ctx, iconCx, iconCy, iconRadius, palette.surfaceAlt);
    ctx.save();
    ctx.globalAlpha = 0.45;
    drawAchievementIcon(
      ctx,
      item.icon,
      iconCx - iconSize / 2,
      iconCy - iconSize / 2,
      iconSize,
      palette.muted,
    );
    ctx.restore();
  }

  const textX = iconCx + iconRadius + 8;
  drawText(ctx, item.name, textX, y + height * 0.44, {
    size: 15,
    weight: item.unlocked ? 700 : 500,
    color: item.unlocked ? palette.fg : palette.muted,
    maxWidth: width - (textX - x) - 16,
  });
  drawText(ctx, item.gameName ?? '游戏里程碑', textX, y + height * 0.74, {
    size: 11,
    weight: 500,
    color: palette.muted,
    maxWidth: width - (textX - x) - 10,
  });
}

function drawSectionLabel(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  label: string,
  detail: string,
  baseline: number,
): void {
  drawText(ctx, label, PAGE_PADDING, baseline, {
    size: 24,
    weight: 800,
    color: palette.fg,
  });
  drawText(ctx, detail, PAGE_PADDING + CONTENT_WIDTH, baseline, {
    size: 17,
    weight: 500,
    color: palette.muted,
    align: 'right',
  });
}

function drawAchievementsCard(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  data: AchievementsShareData,
): void {
  drawHeader(ctx, palette, data.dateLabel);

  drawText(ctx, '我的成就战绩', PAGE_PADDING, 232, {
    size: 58,
    weight: 800,
    color: palette.fg,
  });
  drawText(ctx, '把每一次挑战，变成值得分享的荣誉', PAGE_PADDING, 272, {
    size: 24,
    weight: 500,
    color: palette.muted,
  });

  // Hero panel: progress ring + stats.
  const heroY = 296;
  const heroH = 200;
  fillRoundRect(ctx, PAGE_PADDING, heroY, CONTENT_WIDTH, heroH, 28, palette.surface);
  strokeRoundRect(ctx, PAGE_PADDING, heroY, CONTENT_WIDTH, heroH, 28, palette.border);

  const ringCx = PAGE_PADDING + 170;
  const ringCy = heroY + heroH / 2;
  drawProgressRing(ctx, palette, ringCx, ringCy, 72, 16, data.percent);

  const statsX = PAGE_PADDING + 300;
  drawText(ctx, '已解锁成就', statsX, heroY + 46, {
    size: 17,
    weight: 600,
    color: palette.muted,
  });
  const unlockedWidth = drawText(ctx, `${data.unlockedCount}`, statsX, heroY + 110, {
    size: 52,
    weight: 800,
    color: palette.accent,
  });
  drawText(ctx, ` / ${data.totalCount}`, statsX + unlockedWidth + 6, heroY + 108, {
    size: 28,
    weight: 600,
    color: palette.muted,
  });

  const stats: readonly (readonly [string, string])[] = [
    ['累计游玩', `${data.totalPlays} 次`],
    ['玩过游戏', `${data.playedGameCount} 款`],
    ['收藏游戏', `${data.favoriteCount} 款`],
  ];
  stats.forEach(([label, value], index) => {
    const x = statsX + index * 190;
    drawText(ctx, label, x, heroY + 148, {
      size: 15,
      weight: 500,
      color: palette.muted,
    });
    drawText(ctx, value, x, heroY + 184, {
      size: 26,
      weight: 700,
      color: palette.fg,
    });
  });

  // Platform achievements: adaptive six-column grid (fits four rows inside the region).
  const platformUnlocked = data.platform.filter((item) => item.unlocked).length;
  drawSectionLabel(
    ctx,
    palette,
    '平台成就',
    `已解锁 ${platformUnlocked} / ${data.platform.length}`,
    540,
  );
  const platformColumns = 6;
  const platformGapX = 10;
  const platformGapY = 8;
  const platformStartY = 554;
  const platformRegionHeight = 352;
  const platformRows = Math.max(1, Math.ceil(data.platform.length / platformColumns));
  const platformWidth = (CONTENT_WIDTH - platformGapX * (platformColumns - 1)) / platformColumns;
  const platformHeight = Math.min(
    82,
    (platformRegionHeight - platformGapY * (platformRows - 1)) / platformRows,
  );
  data.platform.forEach((item, index) => {
    const column = index % platformColumns;
    const row = Math.floor(index / platformColumns);
    drawPlatformTile(
      ctx,
      palette,
      item,
      PAGE_PADDING + column * (platformWidth + platformGapX),
      platformStartY + row * (platformHeight + platformGapY),
      platformWidth,
      platformHeight,
    );
  });

  // Game milestones: adaptive five-column grid (fits four rows inside the region).
  const gameUnlocked = data.game.filter((item) => item.unlocked).length;
  drawSectionLabel(ctx, palette, '游戏里程碑', `已解锁 ${gameUnlocked} / ${data.game.length}`, 944);
  const columns = 5;
  const gameGapX = 10;
  const gameGapY = 6;
  const gameStartY = 958;
  const gameRegionHeight = 290;
  const gameRows = Math.max(1, Math.ceil(data.game.length / columns));
  const milestoneWidth = (CONTENT_WIDTH - gameGapX * (columns - 1)) / columns;
  const milestoneHeight = Math.min(68, (gameRegionHeight - gameGapY * (gameRows - 1)) / gameRows);
  data.game.forEach((item, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    drawMilestoneTile(
      ctx,
      palette,
      item,
      PAGE_PADDING + column * (milestoneWidth + gameGapX),
      gameStartY + row * (milestoneHeight + gameGapY),
      milestoneWidth,
      milestoneHeight,
    );
  });

  drawFooter(ctx, palette, data.dateLabel, 1280, 1314);
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  image: HTMLImageElement | null,
  gameName: string,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  ctx.save();
  roundRectPath(ctx, x, y, width, height, 24);
  ctx.clip();

  const sourceWidth = image?.naturalWidth || image?.width || 0;
  const sourceHeight = image?.naturalHeight || image?.height || 0;
  if (image && sourceWidth > 0 && sourceHeight > 0) {
    const scale = Math.max(width / sourceWidth, height / sourceHeight);
    const drawWidth = sourceWidth * scale;
    const drawHeight = sourceHeight * scale;
    ctx.drawImage(
      image,
      x + (width - drawWidth) / 2,
      y + (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
    const sheen = ctx.createLinearGradient(0, y, 0, y + height);
    sheen.addColorStop(0, 'rgba(7,10,18,0)');
    sheen.addColorStop(1, 'rgba(7,10,18,0.24)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, width, height);
  } else {
    const fallback = ctx.createLinearGradient(x, y, x + width, y + height);
    fallback.addColorStop(0, palette.surfaceAlt);
    fallback.addColorStop(1, palette.surface);
    ctx.fillStyle = fallback;
    ctx.fillRect(x, y, width, height);

    ctx.save();
    ctx.strokeStyle = palette.accentBorder;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x + width - 90, y + 90, 150, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(x + 80, y + height - 40, 110, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawText(ctx, gameName, x + width / 2, y + height / 2 - 10, {
      size: 46,
      weight: 800,
      color: palette.muted,
      align: 'center',
      baseline: 'middle',
      maxWidth: width - 120,
    });
    drawText(ctx, '原创封面', x + width / 2, y + height / 2 + 46, {
      size: 18,
      weight: 500,
      color: palette.muted,
      align: 'center',
      baseline: 'middle',
    });
  }
  ctx.restore();

  strokeRoundRect(ctx, x, y, width, height, 24, palette.border, 1.5);
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  label: string,
  x: number,
  y: number,
  options: { accent?: boolean } = {},
): number {
  ctx.font = font(600, 17);
  const width = Math.max(64, ctx.measureText(label).width + 32);
  fillRoundRect(ctx, x, y, width, 34, 17, options.accent ? palette.accentSoft : palette.surfaceAlt);
  strokeRoundRect(ctx, x, y, width, 34, 17, options.accent ? palette.accentBorder : palette.border);
  drawText(ctx, label, x + width / 2, y + 23, {
    size: 17,
    weight: 600,
    color: options.accent ? palette.accent : palette.muted,
    align: 'center',
  });
  return width;
}

function drawGameCard(
  ctx: CanvasRenderingContext2D,
  palette: SharePalette,
  data: GameShareData,
  cover: HTMLImageElement | null,
): void {
  drawHeader(ctx, palette, data.dateLabel);

  drawText(ctx, data.name, PAGE_PADDING, 230, {
    size: 58,
    weight: 800,
    color: palette.fg,
    maxWidth: CONTENT_WIDTH,
  });

  let chipX = PAGE_PADDING;
  const chipY = 254;
  for (const category of data.categories) {
    chipX += drawChip(ctx, palette, category, chipX, chipY) + 10;
  }
  if (data.favorite) {
    drawChip(ctx, palette, '已收藏', chipX, chipY, { accent: true });
  }

  drawCover(ctx, palette, cover, data.name, PAGE_PADDING, 312, CONTENT_WIDTH, 352);

  ctx.font = font(500, 23);
  const descriptionLines = wrapText(ctx, data.description, CONTENT_WIDTH, 2);
  descriptionLines.forEach((line, index) => {
    drawText(ctx, line, PAGE_PADDING, 704 + index * 34, {
      size: 23,
      weight: 500,
      color: palette.muted,
    });
  });

  // Game-specific achievement status.
  const panelY = 786;
  const panelH = 112;
  fillRoundRect(ctx, PAGE_PADDING, panelY, CONTENT_WIDTH, panelH, 22, palette.surface);
  strokeRoundRect(ctx, PAGE_PADDING, panelY, CONTENT_WIDTH, panelH, 22, palette.border);

  const achievement = data.achievements[0];
  const iconCx = PAGE_PADDING + 42;
  const iconCy = panelY + panelH / 2;
  if (achievement && achievement.unlocked) {
    drawCircle(
      ctx,
      iconCx,
      iconCy,
      27,
      accentGradient(ctx, iconCx - 27, iconCy - 27, iconCx + 27, iconCy + 27, palette),
    );
    drawAchievementIcon(ctx, achievement.icon, iconCx - 13, iconCy - 13, 26, palette.onAccent);
  } else if (achievement) {
    drawCircle(ctx, iconCx, iconCy, 27, palette.surfaceAlt);
    ctx.save();
    ctx.globalAlpha = 0.5;
    drawAchievementIcon(ctx, achievement.icon, iconCx - 13, iconCy - 13, 26, palette.muted);
    ctx.restore();
  } else {
    drawCircle(ctx, iconCx, iconCy, 27, palette.surfaceAlt);
    drawAchievementIcon(ctx, 'spark', iconCx - 13, iconCy - 13, 26, palette.muted);
  }

  const textX = PAGE_PADDING + 84;
  drawText(ctx, achievement?.name ?? '暂无专属成就', textX, panelY + 50, {
    size: 26,
    weight: 700,
    color: achievement?.unlocked ? palette.fg : palette.muted,
    maxWidth: 520,
  });
  const subtitle = achievement
    ? achievement.unlocked && achievement.unlockedAt !== undefined
      ? `专属成就 · 已解锁于 ${formatShareDate(achievement.unlockedAt)}`
      : '专属成就 · 完成游戏里程碑即可解锁'
    : '完成游戏内里程碑即可解锁';
  drawText(ctx, subtitle, textX, panelY + 82, {
    size: 17,
    weight: 500,
    color: palette.muted,
    maxWidth: 560,
  });

  const badgeLabel = achievement?.unlocked ? '已解锁' : '待挑战';
  const badgeWidth = 96;
  const badgeX = PAGE_PADDING + CONTENT_WIDTH - badgeWidth;
  fillRoundRect(
    ctx,
    badgeX,
    panelY + 39,
    badgeWidth,
    34,
    17,
    achievement?.unlocked ? palette.accentSoft : palette.surfaceAlt,
  );
  strokeRoundRect(
    ctx,
    badgeX,
    panelY + 39,
    badgeWidth,
    34,
    17,
    achievement?.unlocked ? palette.accentBorder : palette.border,
  );
  drawText(ctx, badgeLabel, badgeX + badgeWidth / 2, panelY + 62, {
    size: 17,
    weight: 700,
    color: achievement?.unlocked ? palette.accent : palette.muted,
    align: 'center',
  });

  // Call to action.
  const ctaWidth = 320;
  const ctaHeight = 64;
  const ctaX = (1080 - ctaWidth) / 2;
  const ctaY = 930;
  fillRoundRect(
    ctx,
    ctaX,
    ctaY,
    ctaWidth,
    ctaHeight,
    ctaHeight / 2,
    accentGradient(ctx, ctaX, ctaY, ctaX + ctaWidth, ctaY + ctaHeight, palette),
  );
  drawText(ctx, '来挑战我', 1080 / 2, ctaY + 42, {
    size: 27,
    weight: 800,
    color: palette.onAccent,
    align: 'center',
  });

  drawFooter(ctx, palette, data.dateLabel, 1024, 1062);
}

/**
 * Renders a share card into an existing canvas. The canvas is resized to the card's
 * pixel size (1080 wide). `cover` is optional; a brand fallback is drawn when the
 * cover image is missing or failed to load.
 */
export function renderShareCard(
  canvas: HTMLCanvasElement,
  data: ShareCardData,
  cover: HTMLImageElement | null = null,
): void {
  const size = getShareSize(data);
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');

  ctx.clearRect(0, 0, size.width, size.height);
  const palette = PALETTES[data.theme];
  drawBackground(ctx, palette, size.height);

  if (data.kind === 'achievements') {
    drawAchievementsCard(ctx, palette, data);
  } else {
    drawGameCard(ctx, palette, data, cover);
  }
}
