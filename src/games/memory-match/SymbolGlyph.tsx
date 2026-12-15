import type { ReactNode } from 'react';
import { getSymbol } from './symbols';

interface SymbolGlyphProps {
  symbol: string;
}

function shapesFor(symbol: string): ReactNode {
  switch (symbol) {
    case 'star':
      return (
        <polygon points="32,5 39.8,22.9 59.5,25.3 45,38.4 49.2,57.8 32,48 14.8,57.8 19,38.4 4.5,25.3 24.2,22.9" />
      );
    case 'heart':
      return (
        <path d="M32 55 C13 42 7 32 7 22.5 C7 14 13.8 8.5 21.5 8.5 C26.2 8.5 30.2 10.8 32 14.8 C33.8 10.8 37.8 8.5 42.5 8.5 C50.2 8.5 57 14 57 22.5 C57 32 51 42 32 55 Z" />
      );
    case 'moon':
      return (
        <>
          <path d="M46 8 C31 12 21 22 21 34 C21 46 31 55 45 56 C35 51 30 43 30 33 C30 23 36 14 46 8 Z" />
          <circle cx="47" cy="22" r="3" opacity="0.45" fill="#ffffff" />
        </>
      );
    case 'sun':
      return (
        <>
          <circle cx="32" cy="32" r="11" />
          <g stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" fill="none">
            <line x1="32" y1="6" x2="32" y2="13" />
            <line x1="32" y1="51" x2="32" y2="58" />
            <line x1="6" y1="32" x2="13" y2="32" />
            <line x1="51" y1="32" x2="58" y2="32" />
            <line x1="13.6" y1="13.6" x2="18.6" y2="18.6" />
            <line x1="45.4" y1="45.4" x2="50.4" y2="50.4" />
            <line x1="50.4" y1="13.6" x2="45.4" y2="18.6" />
            <line x1="18.6" y1="45.4" x2="13.6" y2="50.4" />
          </g>
        </>
      );
    case 'bolt':
      return <polygon points="37,4 12,36 28,36 25,60 52,26 35,26" />;
    case 'leaf':
      return (
        <>
          <path d="M11 53 C11 28 27 12 55 9 C55 37 39 53 15 53 Z" />
          <path
            d="M15 53 C23 39 32 29 46 18"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.55"
          />
        </>
      );
    case 'cloud':
      return (
        <path d="M19 49 C11 49 6 43.5 6 36.5 C6 29.5 11.5 24 18.5 24 C21.5 15 29.5 8.5 39 8.5 C49.5 8.5 58 17 58 27.5 C58 29.5 57.6 31.5 57 33.5 C59.4 35.5 61 38.2 61 41.5 C61 45.5 58 49 54 49 Z" />
      );
    case 'droplet':
      return (
        <>
          <path d="M32 6 C32 6 13 28 13 40 C13 50.5 21.5 58 32 58 C42.5 58 51 50.5 51 40 C51 28 32 6 32 6 Z" />
          <path
            d="M24 39 C24 45 27 49 31 51"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.55"
          />
        </>
      );
    case 'flower':
      return (
        <>
          <circle cx="32" cy="17" r="9.5" />
          <circle cx="46.3" cy="27.3" r="9.5" />
          <circle cx="40.8" cy="44.2" r="9.5" />
          <circle cx="23.2" cy="44.2" r="9.5" />
          <circle cx="17.7" cy="27.3" r="9.5" />
          <circle cx="32" cy="33" r="6.5" fill="#fef3c7" />
        </>
      );
    case 'diamond':
      return (
        <>
          <polygon points="32,5 56,24 32,59 8,24" />
          <polygon points="32,5 56,24 8,24" fill="#ffffff" opacity="0.28" />
          <path
            d="M32 5 L32 59 M20 24 L32 5 L44 24"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            opacity="0.5"
          />
        </>
      );
    case 'crown':
      return (
        <>
          <polygon points="8,48 5,17 19,29 32,8 45,29 59,17 56,48" />
          <rect x="9" y="51" width="46" height="6" rx="3" />
          <circle cx="19" cy="39" r="2.6" fill="#ffffff" opacity="0.6" />
          <circle cx="32" cy="37" r="2.6" fill="#ffffff" opacity="0.6" />
          <circle cx="45" cy="39" r="2.6" fill="#ffffff" opacity="0.6" />
        </>
      );
    case 'key':
      return (
        <>
          <path
            d="M32 6 A12 12 0 1 0 32 30 A12 12 0 1 0 32 6 Z M32 13.5 A4.5 4.5 0 1 1 32 22.5 A4.5 4.5 0 1 1 32 13.5 Z"
            fillRule="evenodd"
          />
          <rect x="28" y="29" width="8" height="28" rx="3" />
          <rect x="35" y="42" width="10" height="5" rx="2" />
          <rect x="35" y="50" width="8" height="4.5" rx="2" />
        </>
      );
    case 'bell':
      return (
        <>
          <circle cx="32" cy="7" r="3.6" />
          <path d="M32 9 C21 9 16 18 16 28 L16 37 L10 46 L54 46 L48 37 L48 28 C48 18 43 9 32 9 Z" />
          <circle cx="32" cy="51" r="5" />
          <path
            d="M22 36 C22 28 25 21 31 16"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.6"
            strokeLinecap="round"
            opacity="0.45"
          />
        </>
      );
    case 'fish':
      return (
        <>
          <path d="M8 32 C16 18 34 14 46 23 L59 11 L54 32 L59 53 L46 41 C34 50 16 46 8 32 Z" />
          <circle cx="22" cy="29" r="4" fill="#ffffff" />
          <circle cx="21.2" cy="29" r="1.9" fill="currentColor" />
        </>
      );
    case 'apple':
      return (
        <>
          <path d="M32 17 C24 9 9 14 9 30 C9 44 22 59 32 56 C42 59 55 44 55 30 C55 14 40 9 32 17 Z" />
          <path
            d="M32 17 C32 11 35 7 41 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.6"
            strokeLinecap="round"
          />
          <ellipse cx="43" cy="11" rx="6.5" ry="3.6" transform="rotate(-18 43 11)" />
          <path
            d="M19 27 C19 23 21 20 24 19"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.8"
            strokeLinecap="round"
            opacity="0.4"
          />
        </>
      );
    case 'tree':
      return (
        <>
          <rect x="28.5" y="40" width="7" height="17" rx="2.5" fill="#92400e" />
          <circle cx="32" cy="25" r="16" />
          <circle cx="20" cy="35" r="11" />
          <circle cx="44" cy="35" r="11" />
          <circle cx="27" cy="20" r="4" fill="#ffffff" opacity="0.22" />
        </>
      );
    case 'mushroom':
      return (
        <>
          <path d="M8 33 C8 19 18 8 32 8 C46 8 56 19 56 33 Z" />
          <path
            d="M25 33 L23 50 C23 55 27 57 32 57 C37 57 41 55 41 50 L39 33 Z"
            fill="#f6dcc0"
            stroke="currentColor"
            strokeWidth="2.4"
          />
          <circle cx="21" cy="24" r="4.5" fill="#ffffff" opacity="0.85" />
          <circle cx="36" cy="18" r="3.6" fill="#ffffff" opacity="0.85" />
          <circle cx="43" cy="27" r="4" fill="#ffffff" opacity="0.85" />
        </>
      );
    case 'music':
      return (
        <>
          <path
            d="M24 47 V17 L52 11 V41"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 17 L52 11"
            fill="none"
            stroke="currentColor"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <ellipse cx="17.5" cy="48" rx="8" ry="6.2" transform="rotate(-12 17.5 48)" />
          <ellipse cx="45.5" cy="42" rx="8" ry="6.2" transform="rotate(-12 45.5 42)" />
        </>
      );
    default:
      return <circle cx="32" cy="32" r="18" />;
  }
}

/** Inline original SVG glyph for a card symbol. Colours come from the symbol palette. */
export function SymbolGlyph({ symbol }: SymbolGlyphProps) {
  const def = getSymbol(symbol);
  return (
    <svg
      viewBox="0 0 64 64"
      className="memory-symbol"
      style={{ color: def?.color ?? '#475569' }}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {shapesFor(symbol)}
    </svg>
  );
}
