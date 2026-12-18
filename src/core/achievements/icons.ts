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
  compass: [
    { type: 'circle', cx: 12, cy: 12, r: 8.5 },
    { type: 'path', d: 'm15.8 8.2-2.4 5.2-5.2 2.4 2.4-5.2 5.2-2.4Z' },
    { type: 'circle', cx: 12, cy: 12, r: 1.2, fill: true },
    {
      type: 'path',
      d: 'M12 2.6v1.2M12 20.2v1.2M2.6 12h1.2M20.2 12h1.2',
      strokeWidth: 1.2,
      opacity: 0.7,
    },
  ],
  medal: [
    { type: 'path', d: 'M8.5 3.5 12 9.5l3.5-6M8.5 3.5h2.2M13.3 3.5h2.2', strokeWidth: 1.6 },
    { type: 'circle', cx: 12, cy: 15, r: 5.2 },
    {
      type: 'path',
      d: 'm12 12.2.9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.5 2.1-.3.9-1.9Z',
      strokeWidth: 1.1,
    },
  ],
  gem: [
    { type: 'path', d: 'M7 4.5h10l3.5 5L12 20.5 3.5 9.5 7 4.5Z' },
    {
      type: 'path',
      d: 'M3.5 9.5h17M9.3 4.5 8 9.5l4 11 4-11-1.3-5M8 9.5l4-5 4 5',
      strokeWidth: 1.1,
      opacity: 0.75,
    },
  ],
  trophy: [
    { type: 'path', d: 'M7 4h10v5.5a5 5 0 0 1-10 0V4Z' },
    { type: 'path', d: 'M7 5.8H4.2v1.7a3 3 0 0 0 3 3M17 5.8h2.8v1.7a3 3 0 0 1-3 3' },
    { type: 'path', d: 'M12 14.5V17M9.5 20.5h5M9.8 17.5h4.4l.8 3H9l.8-3Z', strokeWidth: 1.5 },
  ],
  flame: [
    {
      type: 'path',
      d: 'M12 3c1.2 2.6 4.5 4.4 4.5 8.6a4.5 4.5 0 0 1-9 0c0-1.8.8-3.1 1.8-4.2.2 1.3.8 2.2 1.6 2.6C10.6 7.9 11.2 5.4 12 3Z',
    },
    {
      type: 'path',
      d: 'M12 12.4c1.2 1.1 1.9 2 1.9 3.2a1.9 1.9 0 0 1-3.8 0c0-1.2.7-2.1 1.9-3.2Z',
      fill: true,
      fillOpacity: 0.45,
    },
  ],
  hourglass: [
    { type: 'path', d: 'M6 3.5h12M6 20.5h12' },
    {
      type: 'path',
      d: 'M7 3.5c0 3.6 2 5.2 5 8.5-3 3.3-5 4.9-5 8.5M17 3.5c0 3.6-2 5.2-5 8.5 3 3.3 5 4.9 5 8.5',
    },
    {
      type: 'path',
      d: 'M9.3 17.8h5.4c-.6-1.7-1.8-2.7-2.7-3.3-.9.6-2.1 1.6-2.7 3.3Z',
      fill: true,
      fillOpacity: 0.6,
    },
    { type: 'path', d: 'M9 6.2h6', strokeWidth: 1.3, opacity: 0.7 },
  ],
  star: [
    {
      type: 'path',
      d: 'M12 3.2 14.6 8.8l6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.5l6.1-.7L12 3.2Z',
      fill: true,
      fillOpacity: 0.25,
    },
    {
      type: 'path',
      d: 'M12 3.2 14.6 8.8l6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.5l6.1-.7L12 3.2Z',
    },
  ],
  infinity: [
    {
      type: 'path',
      d: 'M12 12c-1.5-2.3-2.4-3.4-4-3.4a3.4 3.4 0 0 0 0 6.8c1.6 0 2.5-1.1 4-3.4Zm0 0c1.5 2.3 2.4 3.4 4 3.4a3.4 3.4 0 0 0 0-6.8c-1.6 0-2.5 1.1-4 3.4Z',
    },
  ],
  bookmark: [
    { type: 'path', d: 'M7 3.5h10a1 1 0 0 1 1 1v16l-6-3.8-6 3.8v-16a1 1 0 0 1 1-1Z' },
    {
      type: 'path',
      d: 'm12 8.1.8 1.7 1.9.3-1.4 1.3.3 1.9-1.6-.9-1.6.9.3-1.9-1.4-1.3 1.9-.3.8-1.7Z',
      strokeWidth: 1.1,
      fill: true,
      fillOpacity: 0.35,
    },
  ],
  chest: [
    { type: 'rect', x: 4, y: 10.2, width: 16, height: 9.6, rx: 1.8 },
    { type: 'path', d: 'M4 10.2c0-3.3 2.3-5.7 8-5.7s8 2.4 8 5.7', strokeWidth: 1.8 },
    { type: 'path', d: 'M4 13.6h16', strokeWidth: 1.3, opacity: 0.75 },
    {
      type: 'rect',
      x: 10.2,
      y: 12.4,
      width: 3.6,
      height: 4.4,
      rx: 1,
      fill: true,
      fillOpacity: 0.8,
    },
  ],
  joystick: [
    { type: 'rect', x: 5, y: 16.6, width: 14, height: 3.6, rx: 1.7 },
    { type: 'path', d: 'M12 16.6V11', strokeWidth: 1.8 },
    { type: 'circle', cx: 12, cy: 7.9, r: 3.5 },
    { type: 'circle', cx: 8.4, cy: 18.4, r: 0.8, fill: true, opacity: 0.65 },
    { type: 'circle', cx: 15.6, cy: 18.4, r: 0.8, fill: true, opacity: 0.65 },
  ],
  puzzle: [
    {
      type: 'path',
      d: 'M5 5h5.2v1.5a2.1 2.1 0 1 0 4.2 0V5H19v5h-1.7a2.1 2.1 0 1 0 0 4.2H19V19h-4.8v-1.7a2.1 2.1 0 1 0-4.2 0V19H5v-4.8h1.7a2.1 2.1 0 1 0 0-4.2H5V5Z',
    },
  ],
  bolt: [
    {
      type: 'path',
      d: 'M13.2 3 5.8 13.2h5.1L10.8 21l7.4-10.2h-5.1L13.2 3Z',
      fill: true,
      fillOpacity: 0.25,
    },
    { type: 'path', d: 'M13.2 3 5.8 13.2h5.1L10.8 21l7.4-10.2h-5.1L13.2 3Z' },
  ],
  flag: [
    { type: 'path', d: 'M6 21V3.8', strokeWidth: 2 },
    { type: 'path', d: 'M6 5.2c3-1.8 6 1.8 9 0v7.4c-3 1.8-6-1.8-9 0V5.2Z' },
    { type: 'path', d: 'M4 21h5', strokeWidth: 1.5 },
  ],
  dice: [
    { type: 'rect', x: 4, y: 4, width: 16, height: 16, rx: 3.5 },
    { type: 'circle', cx: 8.5, cy: 8.5, r: 1.2, fill: true },
    { type: 'circle', cx: 15.5, cy: 8.5, r: 1.2, fill: true },
    { type: 'circle', cx: 12, cy: 12, r: 1.2, fill: true },
    { type: 'circle', cx: 8.5, cy: 15.5, r: 1.2, fill: true },
    { type: 'circle', cx: 15.5, cy: 15.5, r: 1.2, fill: true },
  ],
  laurel: [
    { type: 'path', d: 'M12 20.5c-4.4 0-7.5-3-7.5-7.2 0-3.3 2.2-5.8 5.2-7.2' },
    { type: 'path', d: 'M12 20.5c4.4 0 7.5-3 7.5-7.2 0-3.3-2.2-5.8-5.2-7.2' },
    {
      type: 'path',
      d: 'M5.4 15.2c-1.2-.7-1.9-1.8-2.1-3.1M7 11c-1.1-.5-1.9-1.4-2.3-2.6M9.8 8.1c-.9-.6-1.4-1.5-1.6-2.6M18.6 15.2c1.2-.7 1.9-1.8 2.1-3.1M17 11c1.1-.5 1.9-1.4 2.3-2.6M14.2 8.1c.9-.6 1.4-1.5 1.6-2.6',
      strokeWidth: 1.3,
      opacity: 0.8,
    },
    {
      type: 'path',
      d: 'm12 5.4.7 1.5 1.6.2-1.2 1.1.3 1.6-1.4-.8-1.4.8.3-1.6-1.2-1.1 1.6-.2.7-1.5Z',
      fill: true,
      fillOpacity: 0.45,
    },
  ],
};
