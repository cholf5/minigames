import type { AchievementIconKey } from './types';

/**
 * Original achievement icon geometry shared by the React icon component and the
 * canvas share-card renderer. Every shape lives in the 24×24 viewBox used by the UI.
 *
 * `fill` draws the shape with the current colour and without a stroke; shapes
 * without it are stroked only (matching the inline SVG component).
 */
export type AchievementIconShape =
  | {
      type: 'path';
      d: string;
      strokeWidth?: number;
      opacity?: number;
      fill?: boolean;
      fillOpacity?: number;
      rotate?: readonly [angle: number, cx: number, cy: number];
    }
  | {
      type: 'circle';
      cx: number;
      cy: number;
      r: number;
      strokeWidth?: number;
      opacity?: number;
      fill?: boolean;
      rotate?: readonly [angle: number, cx: number, cy: number];
    }
  | {
      type: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      strokeWidth?: number;
      opacity?: number;
      fill?: boolean;
      fillOpacity?: number;
      rotate?: readonly [angle: number, cx: number, cy: number];
    };

/** Default stroke width of the icon set (24×24 viewBox). */
export const ACHIEVEMENT_ICON_STROKE_WIDTH = 1.8;

export const ACHIEVEMENT_ICON_SHAPES: Readonly<
  Record<AchievementIconKey, readonly AchievementIconShape[]>
> = {
  spark: [
    {
      type: 'path',
      d: 'M11 3.5 13.1 9l5.4 2-5.4 2L11 18.5 8.9 13l-5.4-2 5.4-2L11 3.5Z',
    },
    {
      type: 'path',
      d: 'M18.5 3v3M17 4.5h3M19 17v3M17.5 18.5h3',
      strokeWidth: 1.5,
    },
  ],
  heart: [
    {
      type: 'path',
      d: 'M12 20s-7.5-4.4-7.5-10A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7.5 3c0 5.6-7.5 10-7.5 10Z',
    },
    { type: 'path', d: 'M9 4.5 10 3M15 4.5 14 3', strokeWidth: 1.4 },
  ],
  books: [
    {
      type: 'path',
      d: 'M4 5.5c2.5-.8 5-.6 8 1 3-1.6 5.5-1.8 8-1v12.5c-2.5-.8-5-.6-8 1-3-1.6-5.5-1.8-8-1V5.5Z',
    },
    { type: 'path', d: 'M12 6.5v12.5M7 9.5h2.5M14.5 9.5H17', strokeWidth: 1.4 },
  ],
  crown: [
    { type: 'path', d: 'M4 17.5 3 8l4.8 3.2L12 5l4.2 6.2L21 8l-1 9.5H4Z' },
    { type: 'path', d: 'M6 20h12', strokeWidth: 1.4 },
    { type: 'circle', cx: 12, cy: 12.5, r: 1.2, fill: true },
  ],
  hexagon: [
    { type: 'path', d: 'M12 2.8 19.8 7.3v9.4L12 21.2 4.2 16.7V7.3L12 2.8Z' },
    { type: 'path', d: 'M12 7.5 15.8 12 12 16.5 8.2 12 12 7.5Z' },
  ],
  calendar: [
    { type: 'rect', x: 3.5, y: 5, width: 17, height: 15, rx: 2.5 },
    { type: 'path', d: 'M3.5 9.5h17M8 3.5v3M16 3.5v3' },
    { type: 'path', d: 'm8.5 14.5 2.2 2.2 4.8-4.7', strokeWidth: 1.6 },
  ],
  snake: [
    {
      type: 'path',
      d: 'M4 17.5c0-2.4 2-3.5 4.2-3.5h7.3c2.2 0 3.5-1.3 3.5-3s-1.5-3-3.5-3H8.5C6.6 8 5.5 6.8 5.5 5.5',
    },
    { type: 'circle', cx: 5.6, cy: 4.8, r: 1.3, fill: true },
    { type: 'path', d: 'M4.5 4.8H2.8M19 11c0-2.7-1.7-4.5-4-4.5', strokeWidth: 1.3 },
    { type: 'circle', cx: 15.5, cy: 19.5, r: 1.1, fill: true },
  ],
  mine: [
    { type: 'circle', cx: 12, cy: 12, r: 5.2 },
    {
      type: 'path',
      d: 'M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1',
    },
    { type: 'circle', cx: 10.3, cy: 10.2, r: 1, fill: true },
  ],
  blocks: [
    { type: 'rect', x: 4, y: 12, width: 5, height: 5, rx: 1, fill: true, fillOpacity: 0.85 },
    {
      type: 'rect',
      x: 9.5,
      y: 12,
      width: 5,
      height: 5,
      rx: 1,
      fill: true,
      fillOpacity: 0.85,
    },
    { type: 'rect', x: 15, y: 12, width: 5, height: 5, rx: 1, fill: true, fillOpacity: 0.85 },
    { type: 'rect', x: 15, y: 6.5, width: 5, height: 5, rx: 1 },
  ],
  tile2048: [
    { type: 'rect', x: 3.5, y: 3.5, width: 7.5, height: 7.5, rx: 1.8 },
    { type: 'rect', x: 13, y: 3.5, width: 7.5, height: 7.5, rx: 1.8 },
    { type: 'rect', x: 3.5, y: 13, width: 7.5, height: 7.5, rx: 1.8 },
    { type: 'rect', x: 13, y: 13, width: 7.5, height: 7.5, rx: 1.8, fill: true, fillOpacity: 0.85 },
    { type: 'path', d: 'M15.5 16.7h2.2l-.9 2.8', strokeWidth: 1.2 },
  ],
  brick: [
    { type: 'rect', x: 3.5, y: 5, width: 7, height: 4, rx: 1 },
    { type: 'rect', x: 12.5, y: 5, width: 8, height: 4, rx: 1 },
    { type: 'rect', x: 3.5, y: 10.5, width: 4.5, height: 4, rx: 1 },
    { type: 'rect', x: 9.5, y: 10.5, width: 7, height: 4, rx: 1 },
    { type: 'rect', x: 18, y: 10.5, width: 2.5, height: 4, rx: 0.8 },
    { type: 'circle', cx: 12, cy: 18.5, r: 1.8, fill: true },
  ],
  gomoku: [
    {
      type: 'path',
      d: 'M4 4v16M9 4v16M14 4v16M19 4v16M4 4h16M4 9h16M4 14h16M4 19h16',
      strokeWidth: 1,
      opacity: 0.55,
    },
    { type: 'circle', cx: 9, cy: 14, r: 1.9, fill: true },
    { type: 'circle', cx: 14, cy: 9, r: 1.9 },
  ],
  cards: [
    {
      type: 'rect',
      x: 4,
      y: 5,
      width: 9,
      height: 13,
      rx: 2,
      rotate: [-8, 8.5, 11.5],
    },
    { type: 'rect', x: 10.5, y: 6, width: 9, height: 13, rx: 2 },
    { type: 'path', d: 'm14.2 12.5 1.3-1.3 1.3 1.3M15.5 11.4v3.8', strokeWidth: 1.3 },
  ],
  sudoku: [
    { type: 'rect', x: 4, y: 4, width: 16, height: 16, rx: 2 },
    { type: 'path', d: 'M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16', strokeWidth: 1.1 },
    { type: 'circle', cx: 6.7, cy: 6.7, r: 0.9, fill: true },
    { type: 'circle', cx: 17.3, cy: 12, r: 0.9, fill: true },
    { type: 'circle', cx: 12, cy: 17.3, r: 0.9, fill: true },
  ],
  paddle: [
    { type: 'circle', cx: 10, cy: 10, r: 5.5 },
    { type: 'path', d: 'm13.8 13.8 5.2 5.2', strokeWidth: 2.4 },
    { type: 'circle', cx: 18.2, cy: 6, r: 1.8, fill: true },
  ],
  rocket: [
    { type: 'path', d: 'M12 3c3 2 4.5 5.2 4.5 9L14 15.5h-4L7.5 12C7.5 8.2 9 5 12 3Z' },
    { type: 'circle', cx: 12, cy: 9.5, r: 1.6 },
    {
      type: 'path',
      d: 'M7.8 13 5 15.2v3.3l3-1.4M16.2 13 19 15.2v3.3l-3-1.4M10.5 17.5 12 21l1.5-3.5',
    },
  ],
  link: [
    { type: 'rect', x: 3.5, y: 6.5, width: 7, height: 11, rx: 2 },
    { type: 'rect', x: 13.5, y: 6.5, width: 7, height: 11, rx: 2 },
    { type: 'path', d: 'M10.5 12h3', strokeWidth: 1.8 },
    { type: 'path', d: 'M6.8 12h.8M16.4 12h.8', strokeWidth: 1.6 },
  ],
  sokoban: [
    { type: 'rect', x: 4, y: 4, width: 16, height: 16, rx: 2.2 },
    {
      type: 'path',
      d: 'M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
      strokeWidth: 1.1,
      opacity: 0.55,
    },
    { type: 'path', d: 'm8.2 12.4 2.5 2.5 5.1-5.3', strokeWidth: 1.7 },
  ],
  mole: [
    { type: 'path', d: 'M4.2 15.8c0-4.5 3.5-8.1 7.8-8.1s7.8 3.6 7.8 8.1v1.4H4.2v-1.4Z' },
    { type: 'circle', cx: 9.1, cy: 12.4, r: 1.15, fill: true },
    { type: 'circle', cx: 14.9, cy: 12.4, r: 1.15, fill: true },
    { type: 'path', d: 'M12 13.6v1.5', strokeWidth: 1.4 },
    { type: 'path', d: 'M2.5 19.6h19', strokeWidth: 1.6 },
    { type: 'path', d: 'M7.2 19.6l-.7 1.8M16.8 19.6l.7 1.8', strokeWidth: 1.2 },
  ],
  connect4: [
    { type: 'rect', x: 3.5, y: 3.5, width: 17, height: 17, rx: 2.5 },
    { type: 'circle', cx: 7.2, cy: 16.4, r: 1.7, fill: true },
    { type: 'circle', cx: 10.4, cy: 13.2, r: 1.7, fill: true },
    { type: 'circle', cx: 13.6, cy: 10, r: 1.7, fill: true },
    { type: 'circle', cx: 16.8, cy: 6.8, r: 1.7, fill: true },
    { type: 'circle', cx: 7.2, cy: 8.2, r: 1.1, opacity: 0.55 },
    { type: 'circle', cx: 16.8, cy: 16.4, r: 1.1, opacity: 0.55 },
  ],
  neon: [
    {
      type: 'path',
      d: 'M3.2 19.4c3.6-.9 5.2-3.2 6.8-6.2 1.6-3 3.9-4.6 8.1-5.4',
      opacity: 0.6,
    },
    { type: 'circle', cx: 15.9, cy: 8.2, r: 3.1 },
    {
      type: 'path',
      d: 'M15.9 3.4v1.5M20.7 8.2h-1.5M19 5.1l-1.1 1.1M19 11.3l-1.1-1.1',
      strokeWidth: 1.3,
    },
    { type: 'path', d: 'M3.4 20.1 2 21.5', strokeWidth: 1.3 },
  ],
  klondike: [
    {
      type: 'rect',
      x: 4.5,
      y: 3.8,
      width: 10.5,
      height: 15.5,
      rx: 2.2,
      rotate: [-7, 9.75, 11.55],
    },
    {
      type: 'rect',
      x: 9,
      y: 4.8,
      width: 10.5,
      height: 15.5,
      rx: 2.2,
      rotate: [6, 14.25, 12.55],
    },
    {
      type: 'path',
      d: 'M14.4 8.9c1.4 1.7 2.6 2.7 2.6 3.9a2.3 2.3 0 0 1-4.1 1.4c.6.9 1 1.4 1.5 1.9h-2.1c.5-.5.9-1 1.5-1.9a2.3 2.3 0 0 1-4.1-1.4c0-1.2 1.2-2.2 2.6-3.9Z',
    },
  ],
  nonogram: [
    { type: 'rect', x: 3.5, y: 3.5, width: 17, height: 17, rx: 2.2 },
    {
      type: 'path',
      d: 'M7.3 3.5v17M10.7 3.5v17M14.1 3.5v17M17.5 3.5v17M3.5 7.3h17M3.5 10.7h17M3.5 14.1h17M3.5 17.5h17',
      strokeWidth: 0.8,
      opacity: 0.35,
    },
    { type: 'rect', x: 4.3, y: 4.3, width: 2.6, height: 2.6, rx: 0.5, fill: true },
    { type: 'rect', x: 8.1, y: 11.1, width: 2.6, height: 2.6, rx: 0.5, fill: true },
    { type: 'rect', x: 11.5, y: 7.7, width: 2.6, height: 2.6, rx: 0.5, fill: true },
    { type: 'rect', x: 15, y: 14.4, width: 2.6, height: 2.6, rx: 0.5, fill: true },
    {
      type: 'rect',
      x: 8.1,
      y: 18,
      width: 2.6,
      height: 1.9,
      rx: 0.4,
      fill: true,
      fillOpacity: 0.6,
    },
  ],
  tower: [
    {
      type: 'path',
      d: 'M12 2.8 19.5 6v6.2c0 4.4-3.1 7.4-7.5 9-4.4-1.6-7.5-4.6-7.5-9V6L12 2.8Z',
    },
    {
      type: 'path',
      d: 'M12 7.1 14.5 12 12 16.9 9.5 12 12 7.1Z',
      fill: true,
      fillOpacity: 0.35,
    },
    { type: 'path', d: 'M12 7.1v9.8M9.5 12h5', strokeWidth: 1.1, opacity: 0.75 },
  ],
  runner: [
    { type: 'circle', cx: 15.8, cy: 5.4, r: 2.1 },
    { type: 'path', d: 'm14.9 7.8-2.3 3.7 2.2 2.2-1.5 5.2' },
    { type: 'path', d: 'm12.6 11.5-2.8 2.4-3 1.2M12.6 11.5l3.2-1.4M13.2 13.9l3.6 1.6' },
    { type: 'path', d: 'M6.8 8.2h-3M6 12.2H3', strokeWidth: 1.3, opacity: 0.6 },
    { type: 'path', d: 'M4.2 5.2v2M3.2 6.2h2', strokeWidth: 1.2 },
  ],
};
