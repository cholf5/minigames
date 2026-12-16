import type { LevelSpec } from './engine';

/**
 * Ten hand-tuned levels, easy to hard.
 *
 * Target coordinates are world units: `x` grows to the right (the slingshot sits at
 * x = 3), `y` is height above the flat ground. The playfield is 30 wide and 12.5 high,
 * so every target stays comfortably inside the visible area. `wind` is a steady
 * horizontal acceleration; negative values blow toward the slingshot.
 */
export const LEVELS: LevelSpec[] = [
  {
    name: '初次试弓',
    balls: 5,
    wind: 0,
    targets: [
      { x: 14, y: 3.0, r: 1.0, kind: 'wood' },
      { x: 18.5, y: 4.6, r: 0.95, kind: 'wood' },
      { x: 23, y: 3.4, r: 1.0, kind: 'wood' },
    ],
  },
  {
    name: '阶梯靶',
    balls: 5,
    wind: 0,
    targets: [
      { x: 13.5, y: 2.2, r: 0.9, kind: 'wood' },
      { x: 16.5, y: 4.2, r: 0.9, kind: 'wood' },
      { x: 19.5, y: 6.2, r: 0.85, kind: 'wood' },
      { x: 23, y: 3.2, r: 0.95, kind: 'wood' },
    ],
  },
  {
    name: '铁皮登场',
    balls: 5,
    wind: 0.22,
    targets: [
      { x: 15, y: 3.0, r: 0.95, kind: 'wood' },
      { x: 19, y: 5.2, r: 1.0, kind: 'iron' },
      { x: 23, y: 3.6, r: 0.9, kind: 'bubble' },
      { x: 26.5, y: 6.4, r: 0.85, kind: 'wood' },
    ],
  },
  {
    name: '高塔',
    balls: 5,
    wind: -0.3,
    targets: [
      { x: 18, y: 2.0, r: 0.9, kind: 'wood' },
      { x: 18, y: 4.2, r: 0.85, kind: 'wood' },
      { x: 18, y: 6.4, r: 0.8, kind: 'wood' },
      { x: 18, y: 8.6, r: 0.75, kind: 'bubble' },
    ],
  },
  {
    name: '逆风靶场',
    balls: 4,
    wind: -0.55,
    targets: [
      { x: 14, y: 2.6, r: 0.9, kind: 'wood' },
      { x: 18, y: 4.6, r: 0.95, kind: 'iron' },
      { x: 22, y: 3.4, r: 0.85, kind: 'bubble' },
      { x: 25, y: 6.2, r: 0.8, kind: 'wood' },
      { x: 27.5, y: 2.8, r: 0.75, kind: 'wood' },
    ],
  },
  {
    name: '浮空泡泡',
    balls: 4,
    wind: 0.26,
    targets: [
      { x: 13, y: 5.0, r: 0.75, kind: 'bubble' },
      { x: 15.5, y: 7.6, r: 0.7, kind: 'bubble' },
      { x: 18.5, y: 4.2, r: 0.7, kind: 'bubble' },
      { x: 21, y: 8.4, r: 0.65, kind: 'bubble' },
      { x: 24, y: 6.2, r: 0.7, kind: 'bubble' },
      { x: 26.5, y: 3.2, r: 0.65, kind: 'bubble' },
    ],
  },
  {
    name: '铁壁',
    balls: 4,
    wind: 0.4,
    targets: [
      { x: 17, y: 3.2, r: 1.0, kind: 'iron' },
      { x: 20.5, y: 5.8, r: 0.95, kind: 'iron' },
      { x: 24, y: 3.4, r: 1.0, kind: 'iron' },
      { x: 22, y: 7.6, r: 0.8, kind: 'wood' },
      { x: 26.5, y: 6.4, r: 0.8, kind: 'wood' },
    ],
  },
  {
    name: '远射',
    balls: 3,
    wind: -0.45,
    targets: [
      { x: 23, y: 3.4, r: 0.85, kind: 'wood' },
      { x: 25.5, y: 5.8, r: 0.8, kind: 'iron' },
      { x: 28, y: 3.0, r: 0.8, kind: 'bubble' },
      { x: 26.8, y: 8.2, r: 0.75, kind: 'wood' },
    ],
  },
  {
    name: '乱风',
    balls: 4,
    wind: 0.68,
    targets: [
      { x: 13, y: 4.0, r: 0.8, kind: 'wood' },
      { x: 16, y: 6.6, r: 0.75, kind: 'bubble' },
      { x: 19.5, y: 3.2, r: 0.85, kind: 'iron' },
      { x: 22.5, y: 7.8, r: 0.75, kind: 'wood' },
      { x: 25.5, y: 4.6, r: 0.8, kind: 'bubble' },
      { x: 27.8, y: 6.6, r: 0.7, kind: 'wood' },
    ],
  },
  {
    name: '终局靶场',
    balls: 4,
    wind: -0.75,
    targets: [
      { x: 12.5, y: 3.4, r: 0.8, kind: 'wood' },
      { x: 15, y: 5.6, r: 0.8, kind: 'bubble' },
      { x: 18, y: 8.0, r: 0.75, kind: 'wood' },
      { x: 20.5, y: 3.0, r: 1.0, kind: 'iron' },
      { x: 23, y: 6.0, r: 0.85, kind: 'iron' },
      { x: 26, y: 4.0, r: 0.8, kind: 'bubble' },
      { x: 28, y: 7.8, r: 0.75, kind: 'wood' },
    ],
  },
];
