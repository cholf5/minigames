import { getSymbol } from './symbols';

interface SymbolGlyphProps {
  symbol: string;
}

function snowflakeArms() {
  return [0, 60, 120].map((angle) => (
    <g key={angle} transform={`rotate(${angle} 32 32)`}>
      <path d="M32 6 V58" />
      <path d="M32 14 L26 8 M32 14 L38 8 M32 50 L26 56 M32 50 L38 56" />
    </g>
  ));
}

function shapesFor(symbol: string) {
  switch (symbol) {
    case 'planet':
      return (
        <>
          <circle cx="32" cy="30" r="15" />
          <ellipse
            cx="32"
            cy="30"
            rx="26"
            ry="8"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            transform="rotate(-20 32 30)"
          />
          <circle cx="26" cy="24" r="4" fill="#ffffff" opacity="0.35" />
        </>
      );
    case 'comet':
      return (
        <>
          <circle cx="43" cy="20" r="11" />
          <path
            d="M33 29 L10 56 M39 35 L20 57 M26 27 L8 44"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="40" cy="17" r="3.5" fill="#ffffff" opacity="0.45" />
        </>
      );
    case 'rocket':
      return (
        <>
          <path d="M25 47 L32 60 L39 47 Z" fill="#fbbf24" />
          <path d="M32 5 C40 12 43 22 43 33 L43 45 L21 45 L21 33 C21 22 24 12 32 5 Z" />
          <path d="M21 33 L10 45 L12 55 L21 47 Z" />
          <path d="M43 33 L54 45 L52 55 L43 47 Z" />
          <circle cx="32" cy="26" r="6" fill="#ffffff" opacity="0.9" />
        </>
      );
    case 'ufo':
      return (
        <>
          <path d="M20 33 C20 21 25 12 32 12 C39 12 44 21 44 33 Z" opacity="0.75" />
          <ellipse cx="32" cy="35" rx="27" ry="9" />
          <circle cx="20" cy="35" r="3" fill="#ffffff" opacity="0.85" />
          <circle cx="32" cy="37" r="3" fill="#ffffff" opacity="0.85" />
          <circle cx="44" cy="35" r="3" fill="#ffffff" opacity="0.85" />
        </>
      );
    case 'crystal':
      return (
        <>
          <polygon points="32,4 50,22 42,58 22,58 14,22" />
          <path
            d="M32 4 L32 58 M14 22 L50 22 M22 58 L26 22 M42 58 L38 22"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            opacity="0.45"
          />
        </>
      );
    case 'prism':
      return (
        <>
          <polygon points="32,7 58,53 6,53" />
          <polygon points="32,23 45,47 19,47" fill="#ffffff" opacity="0.35" />
        </>
      );
    case 'hexagon':
      return (
        <>
          <polygon points="32,5 56,18 56,46 32,59 8,46 8,18" />
          <polygon points="32,17 45,24 45,40 32,47 19,40 19,24" fill="#ffffff" opacity="0.34" />
        </>
      );
    case 'spiral':
      return (
        <path
          d="M32 32 C32 26 38 24 42 28 C48 33 46 43 39 47 C30 52 19 46 16 36 C13 24 21 12 34 10 C47 8 58 19 57 33"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
        />
      );
    case 'feather':
      return (
        <>
          <path d="M54 8 C34 10 16 26 12 54 L20 50 C40 44 54 28 54 8 Z" />
          <path
            d="M16 50 C26 38 36 28 48 16"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.55"
          />
        </>
      );
    case 'shell':
      return (
        <>
          <path d="M32 57 L9 24 C12 12 22 6 32 6 C42 6 52 12 55 24 Z" />
          <path
            d="M32 57 L32 8 M32 57 L18 14 M32 57 L46 14"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.4"
            opacity="0.45"
          />
          <rect x="27" y="52" width="10" height="7" rx="3" fill="currentColor" />
        </>
      );
    case 'coral':
      return (
        <path
          d="M32 58 L32 30 M32 38 C26 36 22 30 22 20 M22 26 C18 24 14 26 12 32 M32 30 C38 28 42 22 42 12 M42 20 C46 18 50 20 52 26 M32 46 C38 46 42 50 46 52"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'anchor':
      return (
        <>
          <circle cx="32" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="5" />
          <path
            d="M32 18 V54 M18 28 H46 M10 40 C12 52 22 58 32 58 C42 58 52 52 54 40"
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'compass':
      return (
        <>
          <circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" strokeWidth="5" />
          <polygon points="44,20 36,36 28,28" />
          <polygon points="20,44 28,28 36,36" fill="#ffffff" opacity="0.55" />
          <circle cx="32" cy="32" r="3" fill="#ffffff" />
        </>
      );
    case 'lantern':
      return (
        <>
          <rect x="24" y="5" width="16" height="7" rx="2.5" />
          <rect x="24" y="52" width="16" height="7" rx="2.5" />
          <ellipse cx="32" cy="32" rx="17" ry="20" />
          <path
            d="M32 12 V52 M22 16 C17 26 17 38 22 48 M42 16 C47 26 47 38 42 48"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.4"
            opacity="0.45"
          />
        </>
      );
    case 'kite':
      return (
        <>
          <polygon points="32,4 52,26 32,60 12,26" />
          <path
            d="M32 4 V60 M12 26 H52"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.6"
            opacity="0.5"
          />
        </>
      );
    case 'wave':
      return (
        <>
          <path d="M4 40 C12 26 20 26 28 40 C36 54 44 54 52 40 C56 34 60 34 62 37 L62 56 L4 56 Z" />
          <path
            d="M4 28 C12 16 20 16 28 28 C36 40 44 40 52 28 C56 22 60 22 62 25"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            opacity="0.55"
          />
        </>
      );
    case 'flame':
      return (
        <>
          <path d="M32 4 C40 16 52 24 52 40 C52 51 43 60 32 60 C21 60 12 51 12 40 C12 32 18 26 22 18 C24 24 27 26 30 24 C26 16 28 10 32 4 Z" />
          <path
            d="M32 36 C37 41 39 45 39 49 C39 54 36 57 32 57 C28 57 25 54 25 49 C25 45 28 41 32 36 Z"
            fill="#ffffff"
            opacity="0.42"
          />
        </>
      );
    case 'snowflake':
      return (
        <g fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round">
          {snowflakeArms()}
        </g>
      );
    case 'clover':
      return (
        <>
          <path
            d="M32 36 C32 46 34 52 40 58"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="22" cy="21" r="10" />
          <circle cx="42" cy="21" r="10" />
          <circle cx="22" cy="39" r="10" />
          <circle cx="42" cy="39" r="10" />
          <circle cx="32" cy="30" r="4" fill="#ffffff" opacity="0.55" />
        </>
      );
    case 'acorn':
      return (
        <>
          <path
            d="M32 10 C32 6 36 4 40 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <path d="M13 29 C13 18 22 9 32 9 C42 9 51 18 51 29 Z" />
          <path d="M17 32 H47 C47 45 40 55 32 59 C24 55 17 45 17 32 Z" opacity="0.85" />
          <path d="M20 31 H44" stroke="#ffffff" strokeWidth="2.4" opacity="0.55" fill="none" />
        </>
      );
    case 'candy':
      return (
        <>
          <path d="M20 26 L6 15 L9 32 L6 49 L20 38 Z" />
          <path d="M44 26 L58 15 L55 32 L58 49 L44 38 Z" />
          <circle cx="32" cy="32" r="13" />
          <path
            d="M27 21 L37 43 M37 21 L27 43"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            opacity="0.5"
          />
        </>
      );
    case 'dice':
      return (
        <>
          <rect x="10" y="10" width="44" height="44" rx="10" />
          <circle cx="22" cy="22" r="4" fill="#ffffff" />
          <circle cx="42" cy="22" r="4" fill="#ffffff" />
          <circle cx="32" cy="32" r="4" fill="#ffffff" />
          <circle cx="22" cy="42" r="4" fill="#ffffff" />
          <circle cx="42" cy="42" r="4" fill="#ffffff" />
        </>
      );
    case 'mountain':
      return (
        <>
          <path d="M4 54 L24 19 L36 37 L44 25 L60 54 Z" />
          <path d="M24 19 L16 33 L24 30 L29 36 L32 30 Z" fill="#ffffff" opacity="0.65" />
          <path d="M44 25 L39 34 L44 32 L48 36 L50 32 Z" fill="#ffffff" opacity="0.55" />
        </>
      );
    case 'rainbow':
      return (
        <>
          <g fill="none" stroke="currentColor" strokeLinecap="round">
            <path d="M10 50 A22 22 0 0 1 54 50" strokeWidth="7" />
            <path d="M19 50 A13 13 0 0 1 45 50" strokeWidth="7" opacity="0.55" />
          </g>
          <circle cx="11" cy="52" r="6" fill="currentColor" />
          <circle cx="53" cy="52" r="6" fill="currentColor" />
        </>
      );
    default:
      return <circle cx="32" cy="32" r="18" />;
  }
}

/** Inline original SVG glyph for a Link Match tile symbol. */
export function SymbolGlyph({ symbol }: SymbolGlyphProps) {
  const def = getSymbol(symbol);
  return (
    <svg
      viewBox="0 0 64 64"
      className="link-symbol"
      style={{ color: def?.color ?? '#475569' }}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {shapesFor(symbol)}
    </svg>
  );
}
