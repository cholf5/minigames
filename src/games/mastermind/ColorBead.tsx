import { paletteColor, type BeadGlyph } from './palette';

export type BeadSize = 'xs' | 'sm' | 'md' | 'lg' | 'slot' | 'result';

function Glyph({ glyph }: { glyph: BeadGlyph }) {
  switch (glyph) {
    case 'dot':
      return <circle cx="16" cy="16" r="5.2" fill="currentColor" />;
    case 'triangle':
      return <path d="M16 6.2 27 25.4H5z" fill="currentColor" strokeLinejoin="round" />;
    case 'square':
      return <rect x="7.6" y="7.6" width="16.8" height="16.8" rx="3.2" fill="currentColor" />;
    case 'diamond':
      return (
        <path d="M16 4.6 27.4 16 16 27.4 4.6 16z" fill="currentColor" strokeLinejoin="round" />
      );
    case 'star':
      return (
        <path
          d="M16 4.4 19.4 12l8.2 1-6.1 5.5 1.7 8.1L16 22.6l-7.2 4 1.7-8.1L4.4 13l8.2-1z"
          fill="currentColor"
          strokeLinejoin="round"
        />
      );
    case 'plus':
      return <path d="M12.8 5.8h6.4v7h7v6.4h-7v7h-6.4v-7h-7v-6.4h7z" fill="currentColor" />;
    case 'hexagon':
      return (
        <path
          d="M10.6 6h10.8L27.8 16l-6.4 10H10.6L4.2 16z"
          fill="currentColor"
          strokeLinejoin="round"
        />
      );
    case 'moon':
      return (
        <path
          d="M21.4 4.9a11.2 11.2 0 1 0 6 19.6 9.2 9.2 0 0 1-6-19.6z"
          fill="currentColor"
          strokeLinejoin="round"
        />
      );
    default:
      return null;
  }
}

interface ColorBeadProps {
  colorId: number;
  size?: BeadSize;
  muted?: boolean;
}

/** 原创造型色珠：底色 + 高光 + 区分色觉的图形记号；纯装饰，语义由外层 aria-label 提供。 */
export function ColorBead({ colorId, size = 'md', muted = false }: ColorBeadProps) {
  const color = paletteColor(colorId);
  if (!color) {
    return (
      <span
        className={`mm-bead mm-bead--${size} mm-bead--unknown${muted ? ' is-muted' : ''}`}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className={`mm-bead mm-bead--${size}${muted ? ' is-muted' : ''}`}
      style={{ backgroundColor: color.hex, color: color.ink }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" focusable="false">
        <Glyph glyph={color.glyph} />
      </svg>
    </span>
  );
}
