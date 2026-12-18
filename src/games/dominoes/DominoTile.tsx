import type { CSSProperties } from 'react';

/** Standard domino pip layouts on a 3×3 grid, as `[row, column]` pairs. */
const PIP_LAYOUT: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  0: [],
  1: [[2, 2]],
  2: [
    [1, 1],
    [3, 3],
  ],
  3: [
    [1, 1],
    [2, 2],
    [3, 3],
  ],
  4: [
    [1, 1],
    [1, 3],
    [3, 1],
    [3, 3],
  ],
  5: [
    [1, 1],
    [1, 3],
    [2, 2],
    [3, 1],
    [3, 3],
  ],
  6: [
    [1, 1],
    [2, 1],
    [3, 1],
    [1, 3],
    [2, 3],
    [3, 3],
  ],
};

export function pipPositions(value: number): ReadonlyArray<readonly [number, number]> {
  return PIP_LAYOUT[value] ?? [];
}

interface PipHalfProps {
  value: number;
  open?: boolean;
  ready?: boolean;
  className?: string;
}

/** One square half of a domino showing 0–6 pips. */
export function PipHalf({ value, open = false, ready = false, className }: PipHalfProps) {
  const pips = pipPositions(value);
  const classes = [
    'dom-half',
    open ? 'dom-half-open' : '',
    ready ? 'dom-half-ready' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} data-pip={value}>
      {pips.map(([row, col], index) => (
        <i
          key={`${row}-${col}-${index}`}
          className="dom-pip"
          style={{ gridRow: row, gridColumn: col } as CSSProperties}
        />
      ))}
    </span>
  );
}

export interface DominoTileProps {
  first: number;
  second: number;
  orientation?: 'vertical' | 'horizontal';
  size?: 'hand' | 'chain' | 'mini';
  openFirst?: boolean;
  openSecond?: boolean;
  readyFirst?: boolean;
  readySecond?: boolean;
  className?: string;
}

/** A face-up domino tile: two pip halves joined by a divider. */
export function DominoTile({
  first,
  second,
  orientation = 'vertical',
  size = 'hand',
  openFirst = false,
  openSecond = false,
  readyFirst = false,
  readySecond = false,
  className,
}: DominoTileProps) {
  const classes = ['dom-tile', `dom-tile-${orientation}`, `dom-tile-${size}`, className]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} aria-hidden="true">
      <PipHalf value={first} open={openFirst} ready={readyFirst} className="dom-half-first" />
      <span className="dom-divider" />
      <PipHalf value={second} open={openSecond} ready={readySecond} className="dom-half-second" />
    </span>
  );
}

/** Face-down tile back shown for the computer's hand and the boneyard. */
export function DominoBack({
  size = 'mini',
  className,
}: {
  size?: 'hand' | 'mini';
  className?: string;
}) {
  const classes = ['dom-back', `dom-back-${size}`, className].filter(Boolean).join(' ');
  return (
    <span className={classes} aria-hidden="true">
      <span className="dom-back-inner">
        <i className="dom-back-dot" />
        <i className="dom-back-dot" />
      </span>
    </span>
  );
}
