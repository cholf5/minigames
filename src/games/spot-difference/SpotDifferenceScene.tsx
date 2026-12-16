import type { MouseEvent } from 'react';
import {
  VIEW_HEIGHT,
  VIEW_WIDTH,
  markRadius,
  patchShapes,
  type DifferenceDef,
  type SceneObject,
  type SceneShape,
  type ShapePatch,
  type SpotLevel,
} from './engine';

export interface WrongMark {
  side: 'left' | 'right';
  x: number;
  y: number;
  /** 每次点错自增，用于重新播放红叉动画。 */
  id: number;
}

interface SceneProps {
  level: SpotLevel;
  side: 'left' | 'right';
  foundIds: ReadonlySet<string>;
  hintId: string | null;
  wrongMark: WrongMark | null;
  onTap?: (x: number, y: number) => void;
}

function ShapeView({ shape }: { shape: SceneShape }) {
  const shared = {
    fill: shape.fill ?? 'none',
    opacity: shape.opacity,
    stroke: shape.stroke,
    strokeWidth: shape.strokeWidth,
    strokeLinecap: shape.linecap,
    fillRule: shape.fillRule,
    transform: shape.transform,
  };
  switch (shape.kind) {
    case 'rect':
      return (
        <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.rx} {...shared} />
      );
    case 'circle':
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...shared} />;
    case 'ellipse':
      return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...shared} />;
    case 'polygon':
      return <polygon points={shape.points} {...shared} />;
    case 'path':
      return <path d={shape.d} {...shared} />;
    case 'line':
      return (
        <line
          x1={shape.x1}
          y1={shape.y1}
          x2={shape.x2}
          y2={shape.y2}
          stroke={shape.stroke ?? 'none'}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.linecap}
          opacity={shape.opacity}
        />
      );
  }
}

function patchFor(
  level: SpotLevel,
  object: SceneObject,
  side: 'left' | 'right',
): ShapePatch | null {
  if (side === 'left') return null;
  for (const difference of level.differences) {
    if (difference.targetId === object.id) return difference.patch;
  }
  return null;
}

function ObjectView({
  object,
  patch,
  side,
}: {
  object: SceneObject;
  patch: ShapePatch | null;
  side: 'left' | 'right';
}) {
  if (side === 'right' && patch?.kind === 'hide') return null;
  const shapes = side === 'right' ? patchShapes(object.shapes, patch ?? undefined) : object.shapes;
  const body = shapes.map((shape, index) => <ShapeView key={index} shape={shape} />);
  const wrap = (transform: string | undefined) => (
    <g transform={transform} data-object={object.id}>
      {body}
    </g>
  );
  if (side === 'right' && patch?.kind === 'move') {
    return wrap(`translate(${patch.dx} ${patch.dy})`);
  }
  if (side === 'right' && patch?.kind === 'scale') {
    return wrap(
      `translate(${patch.cx} ${patch.cy}) scale(${patch.factor}) translate(${-patch.cx} ${-patch.cy})`,
    );
  }
  return wrap(undefined);
}

function AddedView({ difference }: { difference: DifferenceDef }) {
  if (difference.patch.kind !== 'add') return null;
  return (
    <g data-added={difference.id}>
      {difference.patch.shapes.map((shape, index) => (
        <ShapeView key={index} shape={shape} />
      ))}
    </g>
  );
}

/**
 * 原创 SVG 场景。左右两幅共享同一份关卡数据：
 * 左侧原样绘制，右侧按差异补丁（换色 / 隐藏 / 位移 / 缩放 / 新增）绘制。
 * 点击坐标会被换算回 0–800 × 0–600 的场景空间，交给引擎判定。
 */
export function SpotDifferenceScene({
  level,
  side,
  foundIds,
  hintId,
  wrongMark,
  onTap,
}: SceneProps) {
  const gradientId = `sd-bg-${level.id}-${side}`;
  const hintDifference = hintId
    ? level.differences.find((difference) => difference.id === hintId)
    : undefined;
  const showWrong = wrongMark !== null && wrongMark.side === side;

  const handleClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!onTap) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
    onTap(x, y);
  };

  return (
    <svg
      className="sd-scene"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={`${level.name}${side === 'left' ? '原图' : '对比图'}，点击差异位置`}
      data-testid={`sd-scene-${side}`}
      data-level={level.id}
      data-side={side}
      onClick={handleClick}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          {level.background.map((stop, index) => (
            <stop key={index} offset={`${stop.offset * 100}%`} stopColor={stop.color} />
          ))}
        </linearGradient>
      </defs>

      <rect x={0} y={0} width={VIEW_WIDTH} height={VIEW_HEIGHT} fill={`url(#${gradientId})`} />

      {level.objects.map((object) => (
        <ObjectView
          key={object.id}
          object={object}
          side={side}
          patch={patchFor(level, object, side)}
        />
      ))}

      {side === 'right' &&
        level.differences.map((difference) => (
          <AddedView key={difference.id} difference={difference} />
        ))}

      {/* 不可见的命中锚点：供端到端验证读取坐标，也方便排查关卡布局。 */}
      <g className="sd-spots" aria-hidden="true">
        {level.differences.map((difference) => (
          <circle
            key={difference.id}
            data-spot={difference.id}
            data-x={difference.x}
            data-y={difference.y}
            cx={difference.x}
            cy={difference.y}
            r={difference.radius}
            fill="transparent"
            pointerEvents="none"
          />
        ))}
      </g>

      <g className="sd-marks" aria-hidden="true">
        {level.differences.map((difference) =>
          foundIds.has(difference.id) ? (
            <g
              key={difference.id}
              className="sd-mark sd-mark--found"
              data-found={difference.id}
              data-testid={`sd-found-${difference.id}`}
            >
              <circle
                cx={difference.x}
                cy={difference.y}
                r={markRadius(difference)}
                className="sd-found-halo"
              />
              <circle
                cx={difference.x}
                cy={difference.y}
                r={markRadius(difference)}
                className="sd-found-ring"
              />
              <circle
                cx={difference.x}
                cy={difference.y}
                r={markRadius(difference) - 6}
                className="sd-found-ring-inner"
              />
            </g>
          ) : null,
        )}

        {hintDifference && (
          <g className="sd-mark sd-mark--hint" data-testid="sd-hint-mark">
            <circle
              cx={hintDifference.x}
              cy={hintDifference.y}
              r={Math.max(22, hintDifference.radius * 0.72)}
              className="sd-hint-ring"
            />
            <circle
              cx={hintDifference.x}
              cy={hintDifference.y}
              r={Math.max(22, hintDifference.radius * 0.72)}
              className="sd-hint-ping"
            />
          </g>
        )}

        {showWrong && (
          <g
            key={wrongMark.id}
            className="sd-mark sd-mark--wrong"
            transform={`translate(${wrongMark.x} ${wrongMark.y})`}
            data-testid="sd-wrong-mark"
          >
            <circle r={18} className="sd-wrong-ring" />
            <line x1={-8} y1={-8} x2={8} y2={8} className="sd-wrong-cross" />
            <line x1={8} y1={-8} x2={-8} y2={8} className="sd-wrong-cross" />
          </g>
        )}
      </g>
    </svg>
  );
}
