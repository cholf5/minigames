import type { ReactNode } from 'react';
import { getSymbol } from './symbols';

interface DotSpec {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

const DOT_PATTERNS: Readonly<Record<number, readonly DotSpec[]>> = {
  1: [{ x: 50, y: 74, radius: 29 }],
  2: [
    { x: 50, y: 44, radius: 17 },
    { x: 50, y: 104, radius: 17 },
  ],
  3: [
    { x: 30, y: 36, radius: 15 },
    { x: 50, y: 74, radius: 15 },
    { x: 70, y: 112, radius: 15 },
  ],
  4: [
    { x: 32, y: 44, radius: 15 },
    { x: 68, y: 44, radius: 15 },
    { x: 32, y: 106, radius: 15 },
    { x: 68, y: 106, radius: 15 },
  ],
  5: [
    { x: 30, y: 38, radius: 13 },
    { x: 70, y: 38, radius: 13 },
    { x: 50, y: 74, radius: 13 },
    { x: 30, y: 110, radius: 13 },
    { x: 70, y: 110, radius: 13 },
  ],
  6: [
    { x: 32, y: 32, radius: 12 },
    { x: 68, y: 32, radius: 12 },
    { x: 32, y: 70, radius: 12 },
    { x: 68, y: 70, radius: 12 },
    { x: 32, y: 108, radius: 12 },
    { x: 68, y: 108, radius: 12 },
  ],
  7: [
    { x: 28, y: 28, radius: 10 },
    { x: 50, y: 28, radius: 10 },
    { x: 72, y: 28, radius: 10 },
    { x: 32, y: 70, radius: 13 },
    { x: 68, y: 70, radius: 13 },
    { x: 32, y: 112, radius: 13 },
    { x: 68, y: 112, radius: 13 },
  ],
  8: [
    { x: 32, y: 26, radius: 10 },
    { x: 68, y: 26, radius: 10 },
    { x: 32, y: 58, radius: 10 },
    { x: 68, y: 58, radius: 10 },
    { x: 32, y: 90, radius: 10 },
    { x: 68, y: 90, radius: 10 },
    { x: 32, y: 122, radius: 10 },
    { x: 68, y: 122, radius: 10 },
  ],
  9: [
    { x: 27, y: 30, radius: 10 },
    { x: 50, y: 30, radius: 10 },
    { x: 73, y: 30, radius: 10 },
    { x: 27, y: 72, radius: 10 },
    { x: 50, y: 72, radius: 10 },
    { x: 73, y: 72, radius: 10 },
    { x: 27, y: 114, radius: 10 },
    { x: 50, y: 114, radius: 10 },
    { x: 73, y: 114, radius: 10 },
  ],
};

const BAMBOO_PATTERNS: Readonly<Record<number, readonly number[]>> = {
  1: [1],
  2: [2],
  3: [3],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [4, 3],
  8: [4, 4],
  9: [3, 3, 3],
};

function DotsFace({ value }: { value: number }) {
  const dots = DOT_PATTERNS[value] ?? DOT_PATTERNS[1]!;
  return (
    <g>
      {dots.map((dot, index) => (
        <g key={index}>
          <circle
            cx={dot.x}
            cy={dot.y}
            r={dot.radius}
            fill="var(--mj-dot-fill)"
            stroke="var(--mj-dot-ring)"
            strokeWidth={Math.max(2, dot.radius * 0.24)}
          />
          <circle cx={dot.x} cy={dot.y} r={dot.radius * 0.4} fill="var(--mj-dot-core)" />
        </g>
      ))}
    </g>
  );
}

function BambooFace({ value }: { value: number }) {
  const rows = BAMBOO_PATTERNS[value] ?? [1];
  const regionTop = 20;
  const regionBottom = 120;
  const regionHeight = regionBottom - regionTop;
  const rowHeight = regionHeight / rows.length;
  const sticks: { x: number; y: number; width: number; height: number }[] = [];
  rows.forEach((count, rowIndex) => {
    const spacing = 64 / count;
    const stickWidth = Math.min(12, spacing * 0.42);
    const stickHeight = Math.min(rows.length === 1 ? 78 : 38, rowHeight - 10);
    const centerY = regionTop + rowHeight * (rowIndex + 0.5);
    for (let index = 0; index < count; index += 1) {
      sticks.push({
        x: 18 + spacing * (index + 0.5),
        y: centerY - stickHeight / 2,
        width: stickWidth,
        height: stickHeight,
      });
    }
  });
  return (
    <g>
      {value === 1 && (
        <>
          <path
            d="M50 22 C 38 12, 26 14, 22 22 C 32 28, 41 27, 50 22 Z"
            fill="var(--mj-bamboo)"
            opacity="0.85"
          />
          <path
            d="M50 22 C 62 12, 74 14, 78 22 C 68 28, 59 27, 50 22 Z"
            fill="var(--mj-bamboo)"
            opacity="0.7"
          />
        </>
      )}
      {sticks.map((stick, index) => (
        <g key={index}>
          <rect
            x={stick.x - stick.width / 2}
            y={stick.y}
            width={stick.width}
            height={stick.height}
            rx={stick.width / 2}
            fill="var(--mj-bamboo)"
          />
          <line
            x1={stick.x - stick.width / 2}
            x2={stick.x + stick.width / 2}
            y1={stick.y + stick.height * 0.34}
            y2={stick.y + stick.height * 0.34}
            stroke="var(--mj-bamboo-dark)"
            strokeWidth={1.4}
            opacity="0.7"
          />
          <line
            x1={stick.x - stick.width / 2}
            x2={stick.x + stick.width / 2}
            y1={stick.y + stick.height * 0.66}
            y2={stick.y + stick.height * 0.66}
            stroke="var(--mj-bamboo-dark)"
            strokeWidth={1.4}
            opacity="0.7"
          />
          <line
            x1={stick.x}
            x2={stick.x}
            y1={stick.y + 3}
            y2={stick.y + stick.height - 3}
            stroke="var(--mj-bamboo-light)"
            strokeWidth={1.2}
            opacity="0.5"
          />
        </g>
      ))}
    </g>
  );
}

function TextFace({
  glyph,
  sub,
  className,
  subClassName,
  size,
  subSize,
}: {
  glyph: string;
  sub?: string;
  className: string;
  subClassName?: string;
  size: number;
  subSize?: number;
}) {
  return (
    <g className={className}>
      <text
        x="50"
        y={sub ? 68 : 84}
        textAnchor="middle"
        fontSize={size}
        fontWeight="700"
        fill="currentColor"
      >
        {glyph}
      </text>
      {sub && (
        <text
          x="50"
          y="122"
          textAnchor="middle"
          fontSize={subSize ?? size * 0.78}
          fontWeight="700"
          fill="currentColor"
          className={subClassName}
        >
          {sub}
        </text>
      )}
    </g>
  );
}

/** Original SVG artwork for one mahjong face. Decorative — the tile button carries the label. */
export function MahjongGlyph({ symbol }: { symbol: string }) {
  const def = getSymbol(symbol);
  if (!def) return null;

  let content: ReactNode;
  switch (def.kind) {
    case 'dots':
      content = <DotsFace value={def.value} />;
      break;
    case 'bamboo':
      content = <BambooFace value={def.value} />;
      break;
    case 'characters':
      content = (
        <TextFace
          glyph={def.glyph}
          sub={def.sub}
          className="mj-glyph-characters"
          subClassName="mj-glyph-mark"
          size={48}
        />
      );
      break;
    case 'wind':
      content = <TextFace glyph={def.glyph} className="mj-glyph-wind" size={64} />;
      break;
    case 'dragon':
      content = (
        <TextFace
          glyph={def.glyph}
          className={`mj-glyph-dragon mj-glyph-dragon--${def.value}`}
          size={62}
        />
      );
      break;
    case 'flower':
      content = (
        <g>
          <TextFace glyph={def.glyph} className="mj-glyph-flower" size={54} />
          <text x="82" y="128" textAnchor="middle" fontSize="13" className="mj-glyph-tag">
            花
          </text>
        </g>
      );
      break;
    case 'season':
      content = (
        <g>
          <TextFace glyph={def.glyph} className="mj-glyph-season" size={54} />
          <text x="82" y="128" textAnchor="middle" fontSize="13" className="mj-glyph-tag">
            季
          </text>
        </g>
      );
      break;
  }

  return (
    <svg
      className="mj-glyph"
      viewBox="0 0 100 140"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      {content}
    </svg>
  );
}
