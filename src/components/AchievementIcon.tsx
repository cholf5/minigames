import type { SVGProps } from 'react';
import { ACHIEVEMENT_ICON_SHAPES, type AchievementIconShape } from '../core/achievements/icons';
import type { AchievementIconKey } from '../core/achievements/types';

interface AchievementIconProps extends SVGProps<SVGSVGElement> {
  icon: AchievementIconKey;
}

function shapeElement(shape: AchievementIconShape, key: number) {
  const transform = shape.rotate
    ? `rotate(${shape.rotate[0]} ${shape.rotate[1]} ${shape.rotate[2]})`
    : undefined;
  const fill = shape.fill ? 'currentColor' : undefined;
  const stroke = shape.fill ? 'none' : undefined;

  switch (shape.type) {
    case 'path':
      return (
        <path
          key={key}
          d={shape.d}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
          fill={fill}
          fillOpacity={shape.fillOpacity}
          stroke={stroke}
          transform={transform}
        />
      );
    case 'circle':
      return (
        <circle
          key={key}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
          fill={fill}
          stroke={stroke}
        />
      );
    case 'rect':
      return (
        <rect
          key={key}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
          fill={fill}
          fillOpacity={shape.fillOpacity}
          stroke={stroke}
          transform={transform}
        />
      );
  }
}

/** Original inline SVG artwork for each achievement icon key. */
export function AchievementIcon({ icon, ...props }: AchievementIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {ACHIEVEMENT_ICON_SHAPES[icon].map((shape, index) => shapeElement(shape, index))}
    </svg>
  );
}
