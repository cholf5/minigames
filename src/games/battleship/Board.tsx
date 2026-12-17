import { Fragment, type PointerEvent as ReactPointerEvent } from 'react';
import {
  BOARD_SIZE,
  COL_LETTERS,
  cellIndex,
  coordKey,
  coordLabel,
  isShipSunk,
  type Coord,
  type Orientation,
  type ShipPlacement,
  type ShotsGrid,
} from './engine';

export interface BoardPreview {
  cells: Coord[];
  valid: boolean;
  orientation: Orientation;
}

export interface BoardLastShot {
  row: number;
  col: number;
  kind: 'miss' | 'hit' | 'sunk';
}

type BoardVariant = 'place' | 'own' | 'enemy';

interface BoardProps {
  variant: BoardVariant;
  /** 棋盘的无障碍名称。 */
  label: string;
  /** 需要绘制船体的舰队（己方 / 布阵棋盘）；敌方棋盘传空数组，沉船只通过落点标记显示。 */
  fleet: readonly ShipPlacement[];
  /** 该棋盘上的落点标记。 */
  shots: ShotsGrid;
  /** 键盘光标 / 准星所在格。 */
  cursor: Coord | null;
  /** 布阵时的幽灵船预览。 */
  preview?: BoardPreview | null;
  /** 最近一炮的落点（用于弹出动画）。 */
  lastShot?: BoardLastShot | null;
  /** 是否可以点击（布阵棋盘为 true；敌方棋盘仅玩家回合为 true）。 */
  interactive?: boolean;
  dimmed?: boolean;
  onCellClick?: (row: number, col: number) => void;
  onCellHover?: (row: number, col: number) => void;
  onLeave?: () => void;
}

function MarkHit() {
  return (
    <svg className="bs-mark bs-mark--hit" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.4l2.6 5.9L21 9.5l-4.6 4.3 1.2 6.3L12 16.9 6.4 20.1l1.2-6.3L3 9.5l6.4-1.2z"
        fill="currentColor"
      />
      <circle cx="12" cy="11.5" r="2.2" fill="var(--bs-hit-core)" />
    </svg>
  );
}

function MarkSunk() {
  return (
    <svg className="bs-mark bs-mark--sunk" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M5.5 5.5l13 13M18.5 5.5l-13 13"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function describeCell(
  variant: BoardVariant,
  row: number,
  col: number,
  mark: ShotsGrid[number],
  ship: ShipPlacement | undefined,
  sunkShip: boolean,
): string {
  const coord = coordLabel({ row, col });
  if (variant === 'place') {
    return ship ? `${coord}，己方${ship.name}` : `${coord}，空海域`;
  }
  if (variant === 'enemy') {
    if (mark === 'miss') return `${coord}，落空`;
    if (mark === 'hit') return `${coord}，命中敌舰`;
    if (mark === 'sunk') return `${coord}，已击沉`;
    return `${coord}，未探测`;
  }
  // own
  if (ship) {
    if (mark === 'sunk' || sunkShip) return `${coord}，己方${ship.name}已击沉`;
    if (mark === 'hit') return `${coord}，己方${ship.name}被命中`;
    return `${coord}，己方${ship.name}`;
  }
  if (mark === 'miss') return `${coord}，敌方落空`;
  return `${coord}，空海域`;
}

/** 8×8 雷达风格棋盘：同一套网格用于布阵、己方海域与敌方海域。 */
export function Board({
  variant,
  label,
  fleet,
  shots,
  cursor,
  preview = null,
  lastShot = null,
  interactive = false,
  dimmed = false,
  onCellClick,
  onCellHover,
  onLeave,
}: BoardProps) {
  const shipByCell = new Map<string, { ship: ShipPlacement; index: number }>();
  for (const ship of fleet) {
    ship.cells.forEach((cell, index) => {
      shipByCell.set(coordKey(cell.row, cell.col), { ship, index });
    });
  }
  const previewIndex = new Map<string, number>();
  if (preview) {
    preview.cells.forEach((cell, index) => previewIndex.set(coordKey(cell.row, cell.col), index));
  }

  const handleEnter = (event: ReactPointerEvent<HTMLButtonElement>, row: number, col: number) => {
    if (event.pointerType !== 'mouse') return;
    onCellHover?.(row, col);
  };

  return (
    <div
      className={`bs-board bs-board--${variant}${dimmed ? ' is-dimmed' : ''}`}
      data-testid={`board-${variant}`}
      role="grid"
      aria-label={label}
      onPointerLeave={onLeave}
    >
      <span className="bs-axis bs-axis--corner" aria-hidden="true" />
      {COL_LETTERS.slice(0, BOARD_SIZE).map((letter) => (
        <span key={`col-${letter}`} className="bs-axis bs-axis--col" aria-hidden="true">
          {letter}
        </span>
      ))}
      {Array.from({ length: BOARD_SIZE }, (_, row) => (
        <Fragment key={`row-${row}`}>
          <span className="bs-axis bs-axis--row" aria-hidden="true">
            {row + 1}
          </span>
          {Array.from({ length: BOARD_SIZE }, (_, col) => {
            const key = coordKey(row, col);
            const mark: ShotsGrid[number] = shots[cellIndex(row, col)] ?? 'none';
            const shipInfo = shipByCell.get(key);
            const ship = shipInfo?.ship;
            const sunkShip = ship ? isShipSunk(ship, shots) : false;
            const isCursor = cursor !== null && cursor.row === row && cursor.col === col;
            const pIndex = previewIndex.get(key);
            const inPreview = pIndex !== undefined;
            const isFresh = lastShot !== null && lastShot.row === row && lastShot.col === col;
            const locked = mark !== 'none';
            const disabled = !interactive || locked;

            const classes = ['bs-cell'];
            if (ship && shipInfo) {
              classes.push('is-ship');
              if (sunkShip) classes.push('is-ship-sunk');
              else if (mark === 'hit') classes.push('is-ship-hit');
              if (shipInfo.index === 0) classes.push('is-hull-start');
              if (shipInfo.index === ship.size - 1) classes.push('is-hull-end');
              classes.push(`is-hull-${ship.orientation}`);
            }
            if (inPreview && preview) {
              classes.push('is-preview', preview.valid ? 'is-preview-ok' : 'is-preview-bad');
              classes.push(`is-hull-${preview.orientation}`);
              if (pIndex === 0) classes.push('is-hull-start');
              if (pIndex === preview.cells.length - 1) classes.push('is-hull-end');
            }
            if (mark === 'miss') classes.push('is-miss');
            if (mark === 'hit') classes.push('is-hit');
            if (mark === 'sunk') classes.push('is-sunk');
            if (isCursor) classes.push('is-cursor');
            if (isFresh) classes.push('is-fresh');

            const ariaLabel = describeCell(variant, row, col, mark, ship, sunkShip);

            return (
              <button
                key={key}
                type="button"
                className={classes.join(' ')}
                data-testid={`${variant}-${row}-${col}`}
                data-mark={mark}
                data-ship={ship ? ship.shipId : undefined}
                data-sunk={sunkShip ? 'true' : 'false'}
                data-cursor={isCursor ? 'true' : undefined}
                tabIndex={-1}
                disabled={disabled}
                aria-label={ariaLabel}
                onClick={(event) => {
                  // 落点由全局键盘逻辑统一处理，格子不保留焦点，避免之后的 Enter 再次触发旧格子。
                  event.currentTarget.blur();
                  onCellClick?.(row, col);
                }}
                onPointerEnter={(event) => handleEnter(event, row, col)}
              >
                {ship && <span className="bs-hull" aria-hidden="true" />}
                {inPreview && preview && (
                  <span className="bs-hull bs-hull--ghost" aria-hidden="true" />
                )}
                {mark === 'miss' && <span className="bs-mark bs-mark--miss" aria-hidden="true" />}
                {mark === 'hit' && <MarkHit />}
                {mark === 'sunk' && <MarkSunk />}
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
