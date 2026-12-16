/**
 * Original chess piece artwork. Six hand-built SVG silhouettes share one scored base and
 * two material finishes (ivory and onyx) with a restrained brass accent, so the set reads
 * clearly on both board colours without any external assets or fonts.
 */

import {
  BISHOP,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  pieceColor,
  pieceType,
  type Cell,
} from './engine';

/** Gradient definitions; render once per board. */
export function PieceDefs() {
  return (
    <svg className="chs-piece-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="chs-ivory" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#fffdf4" />
          <stop offset="0.55" stopColor="#f0e4c6" />
          <stop offset="1" stopColor="#c7b087" />
        </linearGradient>
        <linearGradient id="chs-onyx" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#5a617a" />
          <stop offset="0.5" stopColor="#282e40" />
          <stop offset="1" stopColor="#0b0e17" />
        </linearGradient>
        <linearGradient id="chs-brass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f8dfa2" />
          <stop offset="1" stopColor="#c1913c" />
        </linearGradient>
      </defs>
    </svg>
  );
}

interface PieceGlyphProps {
  cell: Cell;
  className?: string;
}

function Body({ type }: { type: number }) {
  switch (type) {
    case PAWN:
      return (
        <>
          <circle cx="50" cy="30" r="12" />
          <path d="M39 42 H61 L65 66 H35 Z" />
          <rect x="30" y="63" width="40" height="8" rx="4" />
          <path d="M25 71 H75 L80 87 H20 Z" />
        </>
      );
    case ROOK:
      return (
        <>
          <path d="M27 21 H37 V29 H44 V21 H56 V29 H63 V21 H73 V38 H67 V65 H73 V74 H27 V65 H33 V38 H27 Z" />
          <rect x="24" y="71" width="52" height="9" rx="3.5" />
          <path d="M21 80 H79 L83 90 H17 Z" />
        </>
      );
    case KNIGHT:
      return (
        <>
          <path d="M34 80 L32 62 C32 50 38 40 47 32 L43 20 L55 26 L61 14 L65 28 C76 34 82 48 76 59 L68 67 L67 80 Z" />
          <rect x="26" y="78" width="48" height="9" rx="4" />
          <path d="M22 87 H78 L82 94 H18 Z" />
        </>
      );
    case BISHOP:
      return (
        <>
          <path d="M50 12 C56 21 65 30 67 42 C69 55 61 64 50 67 C39 64 31 55 33 42 C35 30 44 21 50 12 Z" />
          <circle cx="50" cy="8" r="4.6" />
          <path d="M35 67 H65 L70 75 H30 Z" />
          <path d="M26 75 H74 L80 85 H20 Z" />
          <path d="M23 85 H77 L82 94 H18 Z" />
        </>
      );
    case QUEEN:
      return (
        <>
          <circle cx="25" cy="22" r="4.6" />
          <circle cx="50" cy="14" r="4.6" />
          <circle cx="75" cy="22" r="4.6" />
          <path d="M25 24 L27 47 H73 L75 24 L62 39 L56 21 L50 35 L44 21 L38 39 Z" />
          <rect x="31" y="45" width="38" height="7" rx="3.5" />
          <path d="M34 52 C34 62 40 67 50 67 C60 67 66 62 66 52 Z" />
          <rect x="28" y="65" width="44" height="9" rx="4" />
          <path d="M23 74 H77 L81 85 H19 Z" />
        </>
      );
    case KING:
      return (
        <>
          <rect x="47.2" y="7" width="5.6" height="17" rx="1.6" />
          <rect x="40.5" y="12.2" width="19" height="5.6" rx="1.6" />
          <path d="M30 46 L33 26 L42 37 L50 23 L58 37 L67 26 L70 46 Z" />
          <rect x="30" y="44" width="40" height="7" rx="3.5" />
          <path d="M33 51 C33 61 40 67 50 67 C60 67 67 61 67 51 Z" />
          <rect x="27" y="65" width="46" height="9" rx="4.5" />
          <path d="M22 74 H78 L82 86 H18 Z" />
        </>
      );
    default:
      return null;
  }
}

function Details({ type }: { type: number }) {
  switch (type) {
    case PAWN:
      return (
        <>
          <ellipse className="chs-g-line" cx="50" cy="45" rx="13" ry="3.2" />
          <path className="chs-g-line" d="M37 55 H63" />
        </>
      );
    case ROOK:
      return (
        <>
          <path className="chs-g-line" d="M33 45 H67" />
          <path className="chs-g-line" d="M35 57 H65" />
        </>
      );
    case KNIGHT:
      return (
        <>
          <path className="chs-g-line" d="M46 33 C40 44 41 57 47 69" />
          <path className="chs-g-line" d="M54 30 C51 42 53 53 60 63" />
          <circle className="chs-g-eye" cx="61" cy="38" r="2.6" />
          <circle className="chs-g-eye" cx="72" cy="51" r="1.7" />
        </>
      );
    case BISHOP:
      return (
        <>
          <path className="chs-g-line" d="M50 24 V40 M43 31 H57" />
          <path className="chs-g-line" d="M44 45 C46 52 48 56 50 60" />
          <path className="chs-g-line" d="M33 70 H67" />
        </>
      );
    case QUEEN:
      return (
        <>
          <path className="chs-g-line" d="M38 55 C43 60 57 60 62 55" />
          <path className="chs-g-line" d="M33 69 H67" />
        </>
      );
    case KING:
      return (
        <>
          <path className="chs-g-line" d="M38 55 C43 60 57 60 62 55" />
          <path className="chs-g-line" d="M32 69 H68" />
        </>
      );
    default:
      return null;
  }
}

/** One chess piece. Decorative: the board cell carries the accessible label. */
export function PieceGlyph({ cell, className }: PieceGlyphProps) {
  const color = pieceColor(cell);
  if (!color) return null;
  const type = pieceType(cell);
  const classes = ['chs-glyph', `chs-glyph-${color}`];
  if (className) classes.push(className);
  return (
    <svg
      className={classes.join(' ')}
      viewBox="0 0 100 100"
      role="presentation"
      aria-hidden="true"
      focusable="false"
    >
      <g className="chs-g-body">
        <Body type={type} />
      </g>
      <Details type={type} />
    </svg>
  );
}
