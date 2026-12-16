import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  PLAYER_Y,
  ROAD_LEFT,
  ROAD_WIDTH,
  SPEED_MAX,
  SPEED_START,
  laneWidth,
  type LaneRacerEngine,
  type RunSummary,
  type Traffic,
  type TrafficKind,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const FIELD_ASPECT = FIELD_WIDTH / FIELD_HEIGHT;
const LANE_DASH_PERIOD = 92;
const LANE_DASH_LENGTH = 48;
const CITY_TILE = 148;
const POLE_PERIOD = 236;

const TRAFFIC_PALETTES: Record<
  TrafficKind,
  { body: string; bodyDark: string; light: string; accent: string; glow: string }
> = {
  sedan: {
    body: '#8b5cf6',
    bodyDark: '#3b0f77',
    light: '#ddd6fe',
    accent: '#f0abfc',
    glow: 'rgba(139, 92, 246, 0.55)',
  },
  coupe: {
    body: '#f59e0b',
    bodyDark: '#7c2d12',
    light: '#fde68a',
    accent: '#fb923c',
    glow: 'rgba(245, 158, 11, 0.55)',
  },
  van: {
    body: '#10b981',
    bodyDark: '#064e3b',
    light: '#a7f3d0',
    accent: '#34d399',
    glow: 'rgba(16, 185, 129, 0.5)',
  },
  truck: {
    body: '#64748b',
    bodyDark: '#0f172a',
    light: '#cbd5e1',
    accent: '#f59e0b',
    glow: 'rgba(148, 163, 184, 0.4)',
  },
};

const PLAYER_PALETTE = {
  body: '#22d3ee',
  bodyDark: '#0e7490',
  light: '#ecfeff',
  accent: '#f472b6',
  glow: 'rgba(34, 211, 238, 0.7)',
};

export interface TrackLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** True when the HUD sits in a side column (wide, short viewports). */
  sideHud: boolean;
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
}

export interface VisualState {
  particles: readonly Particle[];
  timeMs: number;
  reducedMotion: boolean;
  highScore: number;
  bestDistance: number;
  newRecord: boolean;
  summary: RunSummary | null;
  /** 0..1 damage flash. */
  hitFlash: number;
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
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function ellipsePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
}

/** Deterministic pseudo-random value in [0, 1) for decorative geometry. */
function hash01(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

/** Shortens large distances for the HUD. */
export function formatDistance(meters: number): string {
  const safe = Number.isFinite(meters) ? Math.max(0, Math.floor(meters)) : 0;
  if (safe >= 10_000) {
    const thousands = safe / 1000;
    return `${thousands >= 100 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return String(safe);
}

/** Computes the responsive layout: top HUD in portrait, side HUD in wide / short windows. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): TrackLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 430;
  const pad = compact ? 6 : Math.max(8, Math.min(18, Math.round(Math.min(w, h) * 0.018)));

  const sideHud = w > h * 1.25 && h < 640;
  if (sideHud) {
    const hudW = Math.max(112, Math.min(172, Math.round(w * 0.18)));
    const hudX = pad;
    const hudY = top + pad;
    const availW = Math.max(80, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - pad * 2);
    let fieldH = availH;
    let fieldW = fieldH * FIELD_ASPECT;
    if (fieldW > availW) {
      fieldW = availW;
      fieldH = fieldW / FIELD_ASPECT;
    }
    const fieldX = hudX + hudW + pad + (availW - fieldW) / 2;
    const fieldY = top + pad + (availH - fieldH) / 2;
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      sideHud: true,
      hudX,
      hudY,
      hudW,
      hudH: fieldH,
      fieldX,
      fieldY,
      fieldW,
      fieldH,
      scale: fieldH / FIELD_HEIGHT,
    };
  }

  const hudH = compact ? 46 : 52;
  const hudX = compact ? 8 : 12;
  const hudY = top + 2;
  const hudW = w - hudX * 2;
  const availW = Math.max(80, w - pad * 2);
  const availH = Math.max(80, h - top - hudH - pad * 2);
  const fieldH = Math.min(availH, availW / FIELD_ASPECT);
  const fieldW = fieldH * FIELD_ASPECT;
  const fieldX = (w - fieldW) / 2;
  const fieldY = top + hudH + pad + Math.max(0, (availH - fieldH) / 2);

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    sideHud: false,
    hudX,
    hudY,
    hudW,
    hudH: hudH - 4,
    fieldX,
    fieldY,
    fieldW,
    fieldH,
    scale: fieldH / FIELD_HEIGHT,
  };
}

/** Maps logical field coordinates to CSS pixels. */
export function fieldToScreen(layout: TrackLayout, x: number, y: number): Point {
  return {
    x: layout.fieldX + x * layout.scale,
    y: layout.fieldY + y * layout.scale,
  };
}

/** Converts a client pointer position into logical field coordinates (unclamped). */
export function pointerToField(
  layout: TrackLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  if (layout.scale <= 0) return { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };
  return {
    x: (clientX - rect.left - layout.fieldX) / layout.scale,
    y: (clientY - rect.top - layout.fieldY) / layout.scale,
  };
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout, visual);

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawField(ctx, layout, engine, visual);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);
  drawHitFlash(ctx, layout, visual);
  drawBanner(ctx, layout, visual);

  if (engine.status === 'idle') {
    drawStartOverlay(ctx, layout, engine, visual);
  } else if (engine.status === 'finished') {
    drawGameOverOverlay(ctx, layout, engine, visual);
  }
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#03040c');
  base.addColorStop(0.55, '#070a18');
  base.addColorStop(1, '#0b0617');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 5200) * 16;
  const cyan = ctx.createRadialGradient(w * 0.5 + drift, h * 0.1, 0, w * 0.5, h * 0.1, h * 0.7);
  cyan.addColorStop(0, 'rgba(34, 211, 238, 0.12)');
  cyan.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = cyan;
  ctx.fillRect(0, 0, w, h);

  const magenta = ctx.createRadialGradient(w * 0.5 - drift, h * 0.98, 0, w * 0.5, h, h * 0.6);
  magenta.addColorStop(0, 'rgba(244, 114, 182, 0.12)');
  magenta.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = magenta;
  ctx.fillRect(0, 0, w, h);

  // Stars stay off the road so they never compete with traffic.
  for (let index = 0; index < 42; index += 1) {
    const x = hash01(index * 3.7 + 1) * w;
    const y = hash01(index * 7.1 + 2) * h;
    if (x > layout.fieldX - 6 && x < layout.fieldX + layout.fieldW + 6) continue;
    const twinkle = visual.reducedMotion
      ? 0.55
      : 0.35 + 0.45 * Math.abs(Math.sin(visual.timeMs / 1900 + index));
    ctx.fillStyle = `rgba(203, 213, 225, ${0.05 + twinkle * 0.16})`;
    ctx.beginPath();
    ctx.arc(x, y, index % 5 === 0 ? 1.5 : 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function fieldUi(layout: TrackLayout): number {
  return clamp(layout.fieldW / 540, 0.44, 1.15);
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const w = layout.fieldW;
  const h = layout.fieldH;
  const radius = Math.max(12, Math.min(26, w * 0.06));

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.translate(x, y);
  ctx.scale(layout.scale, layout.scale);

  drawNightCity(ctx, engine, visual);
  drawRoad(ctx, engine, visual);
  drawLightPools(ctx, engine, visual);
  drawSpeedStreaks(ctx, engine, visual);
  drawHeadlights(ctx, engine);
  drawTraffic(ctx, engine);
  drawPlayer(ctx, engine, visual);
  drawParticles(ctx, visual);
  drawVignette(ctx);

  ctx.restore();

  // Neon frame.
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.5)';
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.65)';
  ctx.shadowBlur = 16;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(6, radius - 3));
  ctx.strokeStyle = 'rgba(244, 114, 182, 0.3)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  const arm = Math.max(10, Math.min(26, w * 0.07));
  ctx.save();
  ctx.strokeStyle = 'rgba(244, 114, 182, 0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 9, y + arm);
  ctx.lineTo(x + 9, y + 9);
  ctx.lineTo(x + arm, y + 9);
  ctx.moveTo(x + w - arm, y + 9);
  ctx.lineTo(x + w - 9, y + 9);
  ctx.lineTo(x + w - 9, y + arm);
  ctx.moveTo(x + 9, y + h - arm);
  ctx.lineTo(x + 9, y + h - 9);
  ctx.lineTo(x + arm, y + h - 9);
  ctx.moveTo(x + w - arm, y + h - 9);
  ctx.lineTo(x + w - 9, y + h - 9);
  ctx.lineTo(x + w - 9, y + h - arm);
  ctx.stroke();
  ctx.restore();
}

function drawNightCity(
  ctx: CanvasRenderingContext2D,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const distance = engine.state.distance;

  const sky = ctx.createLinearGradient(0, 0, 0, FIELD_HEIGHT);
  sky.addColorStop(0, '#070b1f');
  sky.addColorStop(0.45, '#0a1026');
  sky.addColorStop(1, '#120a24');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);

  const topGlow = ctx.createRadialGradient(
    FIELD_WIDTH * 0.5,
    -60,
    0,
    FIELD_WIDTH * 0.5,
    -60,
    FIELD_HEIGHT * 0.6,
  );
  topGlow.addColorStop(0, 'rgba(34, 211, 238, 0.18)');
  topGlow.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT * 0.7);

  // Sidewalk strips.
  const left = 0;
  const right = ROAD_LEFT + ROAD_WIDTH;
  const stripW = ROAD_LEFT;
  for (const side of [0, 1] as const) {
    const baseX = side === 0 ? left : right;
    const strip = ctx.createLinearGradient(baseX, 0, baseX + stripW, 0);
    if (side === 0) {
      strip.addColorStop(0, 'rgba(6, 8, 18, 0.95)');
      strip.addColorStop(1, 'rgba(12, 18, 40, 0.95)');
    } else {
      strip.addColorStop(0, 'rgba(12, 18, 40, 0.95)');
      strip.addColorStop(1, 'rgba(6, 8, 18, 0.95)');
    }
    ctx.fillStyle = strip;
    ctx.fillRect(baseX, 0, stripW, FIELD_HEIGHT);

    const scroll = (distance * 0.3) % CITY_TILE;
    const neon = side === 0 ? 'rgba(34, 211, 238, 0.4)' : 'rgba(244, 114, 182, 0.4)';
    const neonSoft = side === 0 ? 'rgba(34, 211, 238, 0.12)' : 'rgba(244, 114, 182, 0.12)';
    for (let tile = -1; tile <= FIELD_HEIGHT / CITY_TILE + 1; tile += 1) {
      const seed = tile * 1.93 + side * 17.7;
      const blockY = tile * CITY_TILE + scroll;
      const blockH = 74 + hash01(seed) * 64;
      const inset = 5 + hash01(seed + 1.1) * 5;
      const blockW = stripW - inset * 2;
      const blockX = baseX + inset;
      const roof = ctx.createLinearGradient(0, blockY, 0, blockY + blockH);
      roof.addColorStop(0, 'rgba(16, 23, 46, 0.98)');
      roof.addColorStop(1, 'rgba(7, 10, 24, 0.98)');
      ctx.fillStyle = roof;
      roundRectPath(ctx, blockX, blockY, blockW, blockH, 5);
      ctx.fill();
      ctx.strokeStyle = neonSoft;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Lit windows facing the road.
      const columns = 2;
      const rows = Math.max(2, Math.floor((blockH - 16) / 14));
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const lit = hash01(seed + row * 2.7 + column * 9.1);
          if (lit < 0.42) continue;
          const cellW = (blockW - 12) / columns - 3;
          const wx = blockX + 6 + column * (cellW + 3);
          const wy = blockY + 9 + row * 14;
          ctx.fillStyle =
            lit > 0.82
              ? side === 0
                ? 'rgba(103, 232, 249, 0.55)'
                : 'rgba(249, 168, 212, 0.55)'
              : 'rgba(148, 163, 184, 0.22)';
          ctx.fillRect(wx, wy, Math.max(3, cellW), 4);
        }
      }

      // Occasional roadside neon sign.
      if (hash01(seed + 4.4) > 0.62) {
        const signX = side === 0 ? blockX + blockW - 3 : blockX - 1;
        ctx.save();
        ctx.shadowColor = neon;
        ctx.shadowBlur = 10;
        ctx.fillStyle = side === 0 ? 'rgba(103, 232, 249, 0.75)' : 'rgba(244, 114, 182, 0.7)';
        ctx.fillRect(signX, blockY + 10, 3, blockH * 0.5);
        ctx.restore();
      }

      // Rooftop antenna.
      if (hash01(seed + 8.2) > 0.55) {
        const antennaX = blockX + blockW * 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(antennaX, blockY);
        ctx.lineTo(antennaX, blockY - 12);
        ctx.stroke();
        ctx.fillStyle = visual.reducedMotion
          ? 'rgba(248, 113, 113, 0.7)'
          : `rgba(248, 113, 113, ${0.45 + 0.4 * Math.abs(Math.sin(visual.timeMs / 700 + seed))})`;
        ctx.beginPath();
        ctx.arc(antennaX, blockY - 12, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function drawRoad(
  ctx: CanvasRenderingContext2D,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const roadRight = ROAD_LEFT + ROAD_WIDTH;

  const asphalt = ctx.createLinearGradient(ROAD_LEFT, 0, roadRight, 0);
  asphalt.addColorStop(0, '#0a0d1c');
  asphalt.addColorStop(0.5, '#0d1226');
  asphalt.addColorStop(1, '#0a0d1c');
  ctx.fillStyle = asphalt;
  ctx.fillRect(ROAD_LEFT, 0, ROAD_WIDTH, FIELD_HEIGHT);

  // Travelling asphalt bands.
  const bandPeriod = 132;
  const bandOffset = (state.distance * 0.55) % bandPeriod;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.03)';
  for (let y = -bandPeriod + bandOffset; y < FIELD_HEIGHT; y += bandPeriod) {
    ctx.fillRect(ROAD_LEFT, y, ROAD_WIDTH, 34);
  }

  // Edge glow rails.
  ctx.save();
  ctx.shadowColor = 'rgba(34, 211, 238, 0.85)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#22d3ee';
  ctx.fillRect(ROAD_LEFT - 2, 0, 4, FIELD_HEIGHT);
  ctx.shadowColor = 'rgba(244, 114, 182, 0.85)';
  ctx.fillStyle = '#f472b6';
  ctx.fillRect(roadRight - 2, 0, 4, FIELD_HEIGHT);
  ctx.restore();

  ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
  ctx.fillRect(ROAD_LEFT + 4, 0, 1, FIELD_HEIGHT);
  ctx.fillRect(roadRight - 5, 0, 1, FIELD_HEIGHT);

  // Rumble strips against the rails.
  const rumblePeriod = 56;
  const rumbleOffset = (state.distance * 0.9) % rumblePeriod;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
  for (let y = -rumblePeriod + rumbleOffset; y < FIELD_HEIGHT; y += rumblePeriod) {
    ctx.fillRect(ROAD_LEFT + 6, y, 3, 24);
    ctx.fillRect(roadRight - 9, y, 3, 24);
  }

  // Lane dashes.
  const lanes = state.lanes;
  const width = laneWidth(lanes);
  const dashOffset = state.distance % LANE_DASH_PERIOD;
  const speedFactor = clamp(
    (state.speed - SPEED_START) / Math.max(1, SPEED_MAX - SPEED_START),
    0,
    1,
  );
  ctx.save();
  for (let lane = 1; lane < lanes; lane += 1) {
    const laneX = ROAD_LEFT + width * lane;
    for (let y = -LANE_DASH_PERIOD + dashOffset; y < FIELD_HEIGHT; y += LANE_DASH_PERIOD) {
      ctx.fillStyle = `rgba(226, 232, 240, ${0.42 + speedFactor * 0.16})`;
      roundRectPath(ctx, laneX - 2, y, 4, LANE_DASH_LENGTH, 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // A soft magenta sheen on the far end of the road.
  const sheen = ctx.createLinearGradient(0, 0, 0, 280);
  sheen.addColorStop(0, `rgba(244, 114, 182, ${0.1 + speedFactor * 0.06})`);
  sheen.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(ROAD_LEFT, 0, ROAD_WIDTH, 280);

  if (visual.reducedMotion) {
    ctx.fillStyle = 'rgba(103, 232, 249, 0.04)';
    ctx.fillRect(ROAD_LEFT, 0, ROAD_WIDTH, 2);
  }
}

function drawLightPools(
  ctx: CanvasRenderingContext2D,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const distance = engine.state.distance;
  const offset = (distance * 0.9) % POLE_PERIOD;
  for (let y = -POLE_PERIOD + offset; y < FIELD_HEIGHT + POLE_PERIOD; y += POLE_PERIOD) {
    for (const side of [0, 1] as const) {
      const anchorX = side === 0 ? ROAD_LEFT - 7 : ROAD_LEFT + ROAD_WIDTH + 7;
      const poolX = side === 0 ? ROAD_LEFT + 52 : ROAD_LEFT + ROAD_WIDTH - 52;
      const glow = ctx.createRadialGradient(poolX, y, 0, poolX, y, 90);
      glow.addColorStop(0, side === 0 ? 'rgba(103, 232, 249, 0.1)' : 'rgba(244, 114, 182, 0.09)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ellipsePath(ctx, poolX, y, 96, 70);
      ctx.fill();

      ctx.save();
      ctx.shadowColor = side === 0 ? 'rgba(103, 232, 249, 0.9)' : 'rgba(244, 114, 182, 0.9)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = side === 0 ? '#a5f3fc' : '#f9a8d4';
      ctx.beginPath();
      ctx.arc(anchorX, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!visual.reducedMotion) {
        const blink = 0.25 + 0.2 * Math.abs(Math.sin(visual.timeMs / 900 + y));
        ctx.strokeStyle = `rgba(226, 232, 240, ${blink * 0.25})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(anchorX, y + 4);
        ctx.lineTo(poolX, y + 26);
        ctx.stroke();
      }
    }
  }
}

function drawSpeedStreaks(
  ctx: CanvasRenderingContext2D,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  if (visual.reducedMotion) return;
  const state = engine.state;
  const intensity = clamp((state.speed - SPEED_START) / Math.max(1, SPEED_MAX - SPEED_START), 0, 1);
  if (intensity <= 0.04 || state.status === 'idle') return;
  const travel = FIELD_HEIGHT + 260;
  const count = 16;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let index = 0; index < count; index += 1) {
    const x = ROAD_LEFT + 26 + hash01(index * 3.13) * (ROAD_WIDTH - 52);
    const y =
      ((visual.timeMs * (0.55 + intensity * 1.35) + hash01(index * 7.71) * travel * 3) % travel) -
      130;
    const length = 46 + hash01(index * 11.3) * 130 * (0.4 + intensity);
    const alpha = 0.04 + intensity * 0.11;
    const streak = ctx.createLinearGradient(0, y, 0, y + length);
    streak.addColorStop(0, 'rgba(165, 243, 252, 0)');
    streak.addColorStop(0.4, `rgba(165, 243, 252, ${alpha})`);
    streak.addColorStop(1, 'rgba(165, 243, 252, 0)');
    ctx.fillStyle = streak;
    ctx.fillRect(x, y, 1.6, length);
  }
  ctx.restore();
}

function drawHeadlights(ctx: CanvasRenderingContext2D, engine: LaneRacerEngine): void {
  const state = engine.state;
  if (state.status === 'idle') return;
  const noseY = PLAYER_Y - PLAYER_HEIGHT / 2;
  const px = state.player.x;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const side of [-1, 1] as const) {
    const inner = px + side * PLAYER_WIDTH * 0.2;
    const outer = px + side * PLAYER_WIDTH * 1.5;
    const beam = ctx.createLinearGradient(0, noseY, 0, noseY - 390);
    beam.addColorStop(0, 'rgba(165, 243, 252, 0.16)');
    beam.addColorStop(0.45, 'rgba(103, 232, 249, 0.06)');
    beam.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(inner - 5, noseY);
    ctx.lineTo(inner + 5, noseY);
    ctx.lineTo(outer, noseY - 390);
    ctx.lineTo(outer - side * 46, noseY - 390);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function vehiclePath(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  ctx.beginPath();
  ctx.moveTo(-hw * 0.72, -hh);
  ctx.quadraticCurveTo(0, -hh * 1.06, hw * 0.72, -hh);
  ctx.quadraticCurveTo(hw * 0.98, -hh * 0.84, hw, -hh * 0.36);
  ctx.quadraticCurveTo(hw, hh * 0.4, hw * 0.9, hh * 0.78);
  ctx.quadraticCurveTo(hw * 0.62, hh, 0, hh);
  ctx.quadraticCurveTo(-hw * 0.62, hh, -hw * 0.9, hh * 0.78);
  ctx.quadraticCurveTo(-hw, hh * 0.4, -hw, -hh * 0.36);
  ctx.quadraticCurveTo(-hw * 0.98, -hh * 0.84, -hw * 0.72, -hh);
  ctx.closePath();
}

function drawWheels(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#05060d';
  const wheelW = Math.max(3, w * 0.12);
  const wheelH = Math.max(9, h * 0.17);
  for (const side of [-1, 1] as const) {
    for (const front of [-1, 1] as const) {
      roundRectPath(
        ctx,
        side * (w / 2) - wheelW / 2 + side * 1.5,
        front * h * 0.27 - wheelH / 2,
        wheelW,
        wheelH,
        2,
      );
      ctx.fill();
    }
  }
}

function drawCarBody(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: { body: string; bodyDark: string; light: string; accent: string; glow: string },
  glowing: boolean,
): void {
  drawWheels(ctx, w, h);

  ctx.save();
  if (glowing) {
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = 16;
  }
  const body = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  body.addColorStop(0, palette.light);
  body.addColorStop(0.38, palette.body);
  body.addColorStop(1, palette.bodyDark);
  vehiclePath(ctx, w, h);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();

  // Cabin glass.
  const glass = ctx.createLinearGradient(0, -h * 0.24, 0, h * 0.16);
  glass.addColorStop(0, 'rgba(226, 252, 255, 0.85)');
  glass.addColorStop(0.55, 'rgba(12, 22, 42, 0.95)');
  glass.addColorStop(1, 'rgba(8, 14, 28, 0.98)');
  roundRectPath(ctx, -w * 0.33, -h * 0.24, w * 0.66, h * 0.4, Math.max(2, w * 0.08));
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Windshield highlight.
  ctx.fillStyle = 'rgba(248, 250, 252, 0.22)';
  ctx.beginPath();
  ctx.moveTo(-w * 0.27, -h * 0.18);
  ctx.lineTo(w * 0.27, -h * 0.18);
  ctx.lineTo(w * 0.2, -h * 0.1);
  ctx.lineTo(-w * 0.2, -h * 0.1);
  ctx.closePath();
  ctx.fill();

  // Rear window.
  ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
  roundRectPath(ctx, -w * 0.25, h * 0.2, w * 0.5, h * 0.09, 2);
  ctx.fill();

  // Headlights (front faces up).
  ctx.save();
  ctx.shadowColor = 'rgba(254, 243, 199, 0.9)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#fef9c3';
  for (const side of [-1, 1] as const) {
    roundRectPath(ctx, side * w * 0.3 - w * 0.08, -h * 0.46, w * 0.16, h * 0.05, 2);
    ctx.fill();
  }
  ctx.restore();

  // Taillights.
  ctx.save();
  ctx.shadowColor = 'rgba(248, 113, 113, 0.85)';
  ctx.shadowBlur = 9;
  ctx.fillStyle = palette.accent;
  for (const side of [-1, 1] as const) {
    roundRectPath(ctx, side * w * 0.31 - w * 0.08, h * 0.43, w * 0.16, h * 0.045, 2);
    ctx.fill();
  }
  ctx.restore();

  // Side mirrors.
  ctx.fillStyle = palette.bodyDark;
  for (const side of [-1, 1] as const) {
    roundRectPath(ctx, side * w * 0.5 - (side < 0 ? 5 : 0), -h * 0.14, 5, h * 0.05, 2);
    ctx.fill();
  }

  // Taillight pool on the asphalt.
  const pool = ctx.createLinearGradient(0, h * 0.4, 0, h * 0.4 + 34);
  pool.addColorStop(0, 'rgba(248, 113, 113, 0.18)');
  pool.addColorStop(1, 'rgba(248, 113, 113, 0)');
  ctx.fillStyle = pool;
  ctx.fillRect(-w * 0.34, h * 0.4, w * 0.68, 34);
}

function drawTruck(
  ctx: CanvasRenderingContext2D,
  traffic: Traffic,
  palette: { body: string; bodyDark: string; light: string; accent: string; glow: string },
): void {
  const w = traffic.width;
  const h = traffic.length;
  drawWheels(ctx, w, h);

  // Trailer.
  const trailerTop = -h * 0.13;
  const trailer = ctx.createLinearGradient(0, trailerTop, 0, h / 2);
  trailer.addColorStop(0, palette.body);
  trailer.addColorStop(1, palette.bodyDark);
  roundRectPath(ctx, -w / 2, trailerTop, w, h / 2 - trailerTop, 4);
  ctx.fillStyle = trailer;
  ctx.fill();
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.45)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Hazard stripes.
  ctx.save();
  roundRectPath(ctx, -w / 2, trailerTop, w, h / 2 - trailerTop, 4);
  ctx.clip();
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
  ctx.lineWidth = 6;
  for (let offset = -h; offset < h; offset += 38) {
    ctx.beginPath();
    ctx.moveTo(-w / 2, trailerTop + offset);
    ctx.lineTo(w / 2, trailerTop + offset + 40);
    ctx.stroke();
  }
  ctx.restore();

  // Cab.
  const cabTop = -h / 2;
  const cabHeight = h * 0.36;
  const cab = ctx.createLinearGradient(0, cabTop, 0, cabTop + cabHeight);
  cab.addColorStop(0, palette.light);
  cab.addColorStop(0.5, palette.body);
  cab.addColorStop(1, palette.bodyDark);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-w * 0.42, cabTop + 4);
  ctx.quadraticCurveTo(-w * 0.5, cabTop, -w * 0.44, cabTop + cabHeight * 0.3);
  ctx.lineTo(-w * 0.44, cabTop + cabHeight);
  ctx.lineTo(w * 0.44, cabTop + cabHeight);
  ctx.lineTo(w * 0.44, cabTop + cabHeight * 0.3);
  ctx.quadraticCurveTo(w * 0.5, cabTop, w * 0.42, cabTop + 4);
  ctx.closePath();
  ctx.fillStyle = cab;
  ctx.fill();
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.5)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();

  // Cab windshield.
  const glass = ctx.createLinearGradient(0, cabTop + 6, 0, cabTop + cabHeight * 0.6);
  glass.addColorStop(0, 'rgba(226, 252, 255, 0.8)');
  glass.addColorStop(1, 'rgba(10, 18, 34, 0.95)');
  roundRectPath(ctx, -w * 0.3, cabTop + 8, w * 0.6, cabHeight * 0.38, 2);
  ctx.fillStyle = glass;
  ctx.fill();

  // Headlights and wide taillights.
  ctx.save();
  ctx.shadowColor = 'rgba(254, 243, 199, 0.85)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fef9c3';
  for (const side of [-1, 1] as const) {
    roundRectPath(ctx, side * w * 0.3 - w * 0.07, cabTop + 3, w * 0.14, h * 0.035, 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(248, 113, 113, 0.9)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ef4444';
  for (const side of [-1, 1] as const) {
    roundRectPath(ctx, side * w * 0.3 - w * 0.08, h / 2 - 12, w * 0.16, 6, 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawTraffic(ctx: CanvasRenderingContext2D, engine: LaneRacerEngine): void {
  const sorted = [...engine.state.traffic].sort((a, b) => a.y - b.y);
  for (const traffic of sorted) {
    const palette = TRAFFIC_PALETTES[traffic.kind];
    ctx.save();
    ctx.translate(traffic.x, traffic.y);

    // Ground shadow.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ellipsePath(ctx, 0, traffic.length * 0.05, traffic.width * 0.56, traffic.length * 0.52);
    ctx.fill();

    // Coloured underglow.
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, traffic.width * 0.95);
    glow.addColorStop(0, palette.glow);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ellipsePath(ctx, 0, 0, traffic.width * 0.95, traffic.length * 0.72);
    ctx.fill();

    if (traffic.kind === 'truck') {
      drawTruck(ctx, traffic, palette);
    } else {
      drawCarBody(ctx, traffic.width, traffic.length, palette, false);
    }
    ctx.restore();
  }
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const x = state.player.x;
  const y = PLAYER_Y;
  const w = PLAYER_WIDTH;
  const h = PLAYER_HEIGHT;

  ctx.save();
  ctx.translate(x, y);

  // Ground shadow + underglow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ellipsePath(ctx, 0, h * 0.06, w * 0.62, h * 0.54);
  ctx.fill();
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 1.15);
  glow.addColorStop(0, 'rgba(34, 211, 238, 0.5)');
  glow.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = glow;
  ellipsePath(ctx, 0, 0, w * 1.15, h * 0.8);
  ctx.fill();

  drawCarBody(ctx, w, h, PLAYER_PALETTE, true);

  // Racing stripe.
  const stripe = ctx.createLinearGradient(0, -h * 0.4, 0, h * 0.4);
  stripe.addColorStop(0, 'rgba(236, 254, 255, 0.9)');
  stripe.addColorStop(1, 'rgba(34, 211, 238, 0.25)');
  ctx.fillStyle = stripe;
  roundRectPath(ctx, -w * 0.045, -h * 0.44, w * 0.09, h * 0.8, 2);
  ctx.fill();

  // Rear spoiler.
  ctx.fillStyle = '#0f172a';
  roundRectPath(ctx, -w * 0.52, h * 0.34, w * 1.04, h * 0.045, 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.55)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Twin exhaust glow.
  if (!visual.reducedMotion && state.status === 'playing') {
    const flicker = 0.6 + 0.4 * Math.abs(Math.sin(visual.timeMs / 90));
    for (const side of [-1, 1] as const) {
      const flame = ctx.createLinearGradient(0, h * 0.48, 0, h * 0.48 + 26);
      flame.addColorStop(0, `rgba(165, 243, 252, ${0.6 * flicker})`);
      flame.addColorStop(0.55, `rgba(244, 114, 182, ${0.28 * flicker})`);
      flame.addColorStop(1, 'rgba(244, 114, 182, 0)');
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(side * w * 0.2 - 4, h * 0.46);
      ctx.lineTo(side * w * 0.2 + 4, h * 0.46);
      ctx.lineTo(side * w * 0.2, h * 0.46 + 24 * flicker);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const radius = Math.max(0.6, particle.size * (0.35 + 0.65 * alpha));
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawVignette(ctx: CanvasRenderingContext2D): void {
  const vignette = ctx.createRadialGradient(
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.55,
    FIELD_HEIGHT * 0.25,
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.55,
    FIELD_HEIGHT * 0.75,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  if (layout.sideHud) {
    drawSideHud(ctx, layout, engine, visual);
    return;
  }

  const compact = layout.w < 430;
  const x = layout.hudX;
  const y = layout.hudY;
  const width = layout.hudW;
  const chipH = layout.hudH;
  const gap = compact ? 5 : 7;
  const chipW = (width - gap * 3) / 4;
  const highScore = Math.max(visual.highScore, engine.score);
  const chips = [
    { label: '速度', value: String(engine.speedKmh), unit: 'km/h', color: '#67e8f9' },
    { label: '距离', value: formatDistance(engine.distanceMeters), unit: 'm', color: '#cbd5e1' },
    { label: '得分', value: String(engine.score), unit: '', color: '#f8fafc' },
    { label: '最高', value: String(highScore), unit: '', color: '#fcd34d' },
  ];

  ctx.save();
  for (let index = 0; index < chips.length; index += 1) {
    const chip = chips[index]!;
    const cx = x + index * (chipW + gap);
    roundRectPath(ctx, cx, y, chipW, chipH, 10);
    ctx.fillStyle = 'rgba(8, 12, 26, 0.72)';
    ctx.fill();
    ctx.strokeStyle = `${chip.color}30`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.fillText(chip.label, cx + 8, y + chipH * 0.3);

    const unitWidth = chip.unit ? (compact ? 15 : 18) : 0;
    ctx.font = `900 ${compact ? 15 : 18}px ${FONT_FAMILY}`;
    const valueSize = fitFontSize(
      ctx,
      chip.value,
      chipW - 14 - unitWidth,
      compact ? 12 : 14,
      compact ? 15 : 18,
    );
    ctx.font = `900 ${valueSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = chip.color;
    ctx.fillText(chip.value, cx + 8, y + chipH * 0.65);
    if (chip.unit) {
      ctx.font = `700 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
      ctx.fillText(chip.unit, cx + chipW - 8 - ctx.measureText(chip.unit).width, y + chipH * 0.68);
    }
  }
  ctx.restore();
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  minSize: number,
  size: number,
): number {
  let current = size;
  while (current > minSize) {
    ctx.font = `900 ${current}px ${FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    current -= 1;
  }
  return current;
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const panelX = layout.hudX;
  const panelY = layout.hudY;
  const panelW = layout.hudW;
  const panelH = layout.hudH;
  const x = panelX + 12;
  const innerW = panelW - 24;
  const offset = Math.max(0, (panelH - 268) / 2);
  const top = panelY + offset;
  const highScore = Math.max(visual.highScore, engine.score);

  ctx.save();
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 14);
  ctx.fillStyle = 'rgba(7, 11, 24, 0.68)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('速度 km/h', x, top + 14);
  ctx.font = `900 28px ${FONT_FAMILY}`;
  ctx.fillStyle = '#67e8f9';
  ctx.fillText(String(engine.speedKmh), x, top + 42);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(x, top + 60);
  ctx.lineTo(x + innerW, top + 60);
  ctx.stroke();

  const rows: readonly { label: string; value: string; color: string }[] = [
    { label: '距离', value: `${formatDistance(engine.distanceMeters)} m`, color: '#cbd5e1' },
    { label: '得分', value: String(engine.score), color: '#f8fafc' },
    { label: '最高', value: String(highScore), color: '#fcd34d' },
  ];
  let rowY = top + 78;
  for (const row of rows) {
    ctx.font = `700 9px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.fillText(row.label, x, rowY);
    ctx.font = `800 14px ${FONT_FAMILY}`;
    ctx.fillStyle = row.color;
    ctx.fillText(row.value, x, rowY + 18);
    rowY += 42;
  }

  // Lane pips.
  const panelBottom = panelY + panelH;
  if (rowY + 28 <= panelBottom) {
    ctx.font = `700 9px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.fillText('车道', x, rowY);
    const pipY = rowY + 18;
    const pipGap = Math.min(18, innerW / 5);
    for (let lane = 0; lane < engine.state.lanes; lane += 1) {
      const active = lane === engine.player.lane;
      ctx.beginPath();
      ctx.arc(x + 4 + lane * pipGap, pipY, active ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#22d3ee' : 'rgba(148, 163, 184, 0.35)';
      ctx.fill();
    }
    if (pipY + 18 <= panelBottom) {
      ctx.font = `700 9px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(196, 181, 253, 0.85)';
      ctx.fillText(`第 ${engine.state.stage} 段`, x, pipY + 20);
    }
  }
  ctx.restore();
}

function drawHitFlash(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  visual: VisualState,
): void {
  if (visual.hitFlash <= 0.01) return;
  const alpha = clamp(visual.hitFlash, 0, 1);
  const gradient = ctx.createRadialGradient(
    layout.w / 2,
    layout.h / 2,
    Math.min(layout.w, layout.h) * 0.2,
    layout.w / 2,
    layout.h / 2,
    Math.max(layout.w, layout.h) * 0.7,
  );
  gradient.addColorStop(0, 'rgba(244, 63, 94, 0)');
  gradient.addColorStop(1, `rgba(244, 63, 94, ${0.45 * alpha})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.w, layout.h);
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: TrackLayout, visual: VisualState): void {
  if (visual.bannerTimer <= 0 || visual.bannerText === '') return;
  const ui = fieldUi(layout);
  const alpha = clamp(visual.bannerTimer / 0.28, 0, 1);
  const x = layout.fieldX + layout.fieldW / 2;
  const y = layout.fieldY + layout.fieldH * 0.19;
  const size = Math.max(13, Math.min(30, 26 * ui));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f0fdff';
  ctx.shadowColor = 'rgba(34, 211, 238, 0.9)';
  ctx.shadowBlur = 18;
  ctx.fillText(visual.bannerText, x, y);
  ctx.shadowBlur = 0;
  ctx.font = `700 ${Math.max(8, size * 0.36)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(249, 168, 212, 0.9)';
  ctx.fillText('车流更密 · 速度更快', x, y + size * 0.95);
  ctx.restore();
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  accent: string,
): { px: number; py: number; pw: number; ph: number } {
  const ui = fieldUi(layout);
  const x = layout.fieldX;
  const y = layout.fieldY;
  const w = layout.fieldW;
  const h = layout.fieldH;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, Math.max(12, Math.min(26, w * 0.06)));
  ctx.clip();
  ctx.fillStyle = 'rgba(3, 5, 14, 0.8)';
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  const pw = Math.min(w * 0.9, 420);
  const ph = Math.min(h * 0.72, 380);
  const px = x + (w - pw) / 2;
  const py = y + (h - ph) / 2;

  ctx.save();
  roundRectPath(ctx, px, py, pw, ph, Math.max(12, 18 * ui));
  const fill = ctx.createLinearGradient(px, py, px, py + ph);
  fill.addColorStop(0, 'rgba(9, 14, 32, 0.95)');
  fill.addColorStop(1, 'rgba(12, 8, 26, 0.95)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.4;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;
  return { px, py, pw, ph };
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const panel = drawPanel(ctx, layout, 'rgba(103, 232, 249, 0.55)');
  const { px, py, pw, ph } = panel;
  const cx = px + pw / 2;
  const ui = fieldUi(layout);
  const compact = layout.fieldW < 300;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleSize = Math.max(19, 42 * ui);
  const title = ctx.createLinearGradient(cx - pw * 0.4, py, cx + pw * 0.4, py + 60);
  title.addColorStop(0, '#67e8f9');
  title.addColorStop(0.52, '#f5f3ff');
  title.addColorStop(1, '#f472b6');
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = title;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.55)';
  ctx.shadowBlur = 20;
  ctx.fillText('霓虹车道', cx, py + ph * 0.17);
  ctx.shadowBlur = 0;

  ctx.font = `800 ${Math.max(8, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(249, 168, 212, 0.9)';
  ctx.fillText('L A N E   R A C E R', cx, py + ph * 0.27);

  if (!compact) {
    ctx.font = `600 ${Math.max(9, 11.5 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
    ctx.fillText('自动加速，左右变道，穿过霓虹夜城的车流', cx, py + ph * 0.36);
  }

  const hintSize = Math.max(8.5, 10 * ui);
  ctx.font = `700 ${hintSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('← → / A D 变道', cx, py + ph * 0.46);
  if (!compact) {
    ctx.fillText('左右半屏点击 · 滑动 · 底部按键', cx, py + ph * 0.53);
  }

  const ctaW = Math.min(pw * 0.74, 240);
  const ctaH = Math.max(30, 42 * ui);
  const ctaY = py + ph * (compact ? 0.64 : 0.7);
  const pulse = visual.reducedMotion ? 0.65 : 0.5 + 0.28 * Math.sin(visual.timeMs / 260);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  const cta = ctx.createLinearGradient(cx - ctaW / 2, 0, cx + ctaW / 2, 0);
  cta.addColorStop(0, `rgba(34, 211, 238, ${0.2 + pulse * 0.18})`);
  cta.addColorStop(1, `rgba(244, 114, 182, ${0.2 + pulse * 0.18})`);
  ctx.fillStyle = cta;
  ctx.fill();
  ctx.strokeStyle = `rgba(165, 243, 252, ${0.5 + pulse * 0.35})`;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.font = `800 ${Math.max(10, 12.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f0fdff';
  ctx.fillText('点击 / 空格 发车', cx, ctaY);

  ctx.font = `700 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(252, 211, 77, 0.95)';
  const bestScore = Math.max(visual.highScore, engine.score);
  const bestLine =
    visual.bestDistance > 0
      ? `最高分 ${bestScore} · 最远 ${visual.bestDistance} m`
      : `最高分 ${bestScore}`;
  ctx.fillText(bestLine, cx, py + ph * 0.87);

  ctx.restore();
}

function drawGameOverOverlay(
  ctx: CanvasRenderingContext2D,
  layout: TrackLayout,
  engine: LaneRacerEngine,
  visual: VisualState,
): void {
  const accent = visual.newRecord ? 'rgba(252, 211, 77, 0.7)' : 'rgba(244, 114, 182, 0.55)';
  const panel = drawPanel(ctx, layout, accent);
  const { px, py, pw, ph } = panel;
  const cx = px + pw / 2;
  const ui = fieldUi(layout);
  const compact = layout.fieldW < 300;
  const summary = visual.summary;
  const score = summary?.score ?? engine.score;
  const distance = summary?.distance ?? engine.distanceMeters;
  const grazes = summary?.grazes ?? engine.state.grazes;
  const topSpeed = summary?.topSpeedKmh ?? engine.speedKmh;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${Math.max(17, 30 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fecdd3';
  ctx.shadowColor = 'rgba(244, 63, 94, 0.55)';
  ctx.shadowBlur = 14;
  ctx.fillText('撞车了', cx, py + ph * 0.12);
  ctx.shadowBlur = 0;

  ctx.font = `700 ${Math.max(8, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('本局得分', cx, py + ph * 0.24);
  ctx.font = `900 ${Math.max(26, 46 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(String(score), cx, py + ph * 0.35);

  ctx.font = `700 ${Math.max(9, 11 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.95)';
  ctx.fillText(
    `行驶 ${distance} m · 擦车 ${grazes} 次${compact ? '' : ` · 最高 ${topSpeed} km/h`}`,
    cx,
    py + ph * 0.46,
  );

  if (!compact) {
    const laneLine = engine.state.lanes >= 5 ? '五车道疾驰' : `${engine.state.lanes} 车道`;
    ctx.font = `600 ${Math.max(8.5, 9.5 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.fillText(`${laneLine} · 第 ${engine.state.stage} 段`, cx, py + ph * 0.53);
  }

  ctx.font = `800 ${Math.max(9.5, 11 * ui)}px ${FONT_FAMILY}`;
  if (visual.newRecord) {
    ctx.fillStyle = '#fcd34d';
    ctx.fillText(`新纪录！最高分 ${Math.max(visual.highScore, score)}`, cx, py + ph * 0.62);
  } else {
    ctx.fillStyle = 'rgba(196, 181, 253, 0.95)';
    ctx.fillText(
      `最高分 ${Math.max(visual.highScore, score)} · 最远 ${Math.max(visual.bestDistance, distance)} m`,
      cx,
      py + ph * 0.62,
    );
  }

  const ctaW = Math.min(pw * 0.74, 250);
  const ctaH = Math.max(28, 40 * ui);
  const ctaY = py + ph * 0.76;
  const pulse = visual.reducedMotion ? 0.65 : 0.5 + 0.28 * Math.sin(visual.timeMs / 250);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  ctx.fillStyle = visual.newRecord
    ? `rgba(250, 204, 21, ${0.16 + pulse * 0.16})`
    : `rgba(34, 211, 238, ${0.16 + pulse * 0.16})`;
  ctx.fill();
  ctx.strokeStyle = visual.newRecord
    ? `rgba(253, 230, 138, ${0.5 + pulse * 0.35})`
    : `rgba(165, 243, 252, ${0.5 + pulse * 0.35})`;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.font = `800 ${Math.max(9.5, 11.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('点击 / 空格 再来一局', cx, ctaY);

  if (!compact) {
    ctx.font = `600 ${Math.max(7.5, 8.5 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
    ctx.fillText('按 R 或 ↻ 重开', cx, py + ph * 0.9);
  }
  ctx.restore();
}
