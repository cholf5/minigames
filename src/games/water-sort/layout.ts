/**
 * 彩液分类的试管排布计算（纯函数，方便单测）。
 *
 * 目标：无论横屏/竖屏、手机 320px 还是桌面宽屏，都挑选「试管最大」且
 * 不超出一屏的网格。试管默认高宽比 2.35，数量固定为 1~count。
 */

export interface TubeLayout {
  columns: number;
  rows: number;
  tubeWidth: number;
  tubeHeight: number;
  gapX: number;
  gapY: number;
  totalWidth: number;
  totalHeight: number;
}

export interface TubeLayoutOptions {
  /** 单管最大宽度，默认 66。 */
  maxTubeWidth?: number;
  /** 单管最小宽度，默认 18。 */
  minTubeWidth?: number;
  /** 高度 / 宽度，默认 2.35。 */
  aspectRatio?: number;
  /** 单管最大高度，默认 168。 */
  maxTubeHeight?: number;
}

const DEFAULT_OPTIONS: Required<TubeLayoutOptions> = {
  maxTubeWidth: 66,
  minTubeWidth: 18,
  aspectRatio: 2.35,
  maxTubeHeight: 168,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildLayout(
  columns: number,
  rows: number,
  tubeWidth: number,
  gapX: number,
  gapY: number,
  aspectRatio: number,
): TubeLayout {
  const width = Math.floor(tubeWidth);
  const height = Math.floor(tubeWidth * aspectRatio);
  return {
    columns,
    rows,
    tubeWidth: width,
    tubeHeight: height,
    gapX,
    gapY,
    totalWidth: width * columns + gapX * (columns - 1),
    totalHeight: height * rows + gapY * (rows - 1),
  };
}

export function computeTubeLayout(
  width: number,
  height: number,
  count: number,
  options: TubeLayoutOptions = {},
): TubeLayout {
  const config = { ...DEFAULT_OPTIONS, ...options };
  const total = Math.max(1, Math.floor(count));
  if (!(width > 0) || !(height > 0)) {
    return buildLayout(1, total, config.minTubeWidth, 0, 0, config.aspectRatio);
  }

  let best: TubeLayout | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let columns = 1; columns <= total; columns += 1) {
    const rows = Math.ceil(total / columns);
    const gapX = clamp(Math.round((width / columns) * 0.14), 5, 20);
    const gapY = clamp(Math.round((height / rows) * 0.16), 6, 26);
    const slotWidth = (width - gapX * (columns - 1)) / columns;
    const slotHeight = (height - gapY * (rows - 1)) / rows;
    let tubeWidth = Math.min(
      slotWidth * 0.9,
      (slotHeight * 0.92) / config.aspectRatio,
      config.maxTubeWidth,
    );
    let tubeHeight = tubeWidth * config.aspectRatio;
    if (tubeHeight > config.maxTubeHeight) {
      tubeHeight = config.maxTubeHeight;
      tubeWidth = tubeHeight / config.aspectRatio;
    }
    if (tubeWidth <= 0 || tubeHeight <= 0) continue;

    const isReadable = tubeWidth >= config.minTubeWidth;
    const unused = columns * rows - total;
    // 优先保证尺寸；尺寸接近时，方格更紧凑（空位少）的排布胜出。
    const score = (isReadable ? 1000 : 0) + tubeWidth - unused * 0.6 - rows * 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = buildLayout(columns, rows, tubeWidth, gapX, gapY, config.aspectRatio);
    }
  }

  return best ?? buildLayout(1, total, config.minTubeWidth, 0, 0, config.aspectRatio);
}
