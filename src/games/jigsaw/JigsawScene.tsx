/**
 * 拼图大师的原创场景插画「星夜山湖」。
 *
 * 纯本地 SVG 矢量绘制：夜空、极光、月亮、雪山、松林、木屋与湖面倒影，
 * 统一使用 0–100 的方形坐标系，便于按 N×N 裁切成拼图块。
 * 场景只在 `<symbol>` 里定义一次，各个拼图块通过 `<use>` 引用对应视窗。
 */

interface Star {
  x: number;
  y: number;
  r: number;
  o: number;
}

const STARS: readonly Star[] = [
  { x: 4, y: 6, r: 0.55, o: 0.85 },
  { x: 9, y: 17, r: 0.4, o: 0.6 },
  { x: 14, y: 9, r: 0.75, o: 0.95 },
  { x: 19, y: 24, r: 0.45, o: 0.7 },
  { x: 23, y: 5, r: 0.5, o: 0.8 },
  { x: 28, y: 16, r: 0.35, o: 0.55 },
  { x: 33, y: 8, r: 0.6, o: 0.9 },
  { x: 37, y: 28, r: 0.4, o: 0.5 },
  { x: 41, y: 13, r: 0.5, o: 0.75 },
  { x: 46, y: 22, r: 0.35, o: 0.5 },
  { x: 50, y: 6, r: 0.65, o: 0.85 },
  { x: 54, y: 17, r: 0.4, o: 0.6 },
  { x: 58, y: 30, r: 0.45, o: 0.55 },
  { x: 61, y: 10, r: 0.5, o: 0.7 },
  { x: 66, y: 26, r: 0.35, o: 0.45 },
  { x: 84, y: 8, r: 0.6, o: 0.85 },
  { x: 89, y: 18, r: 0.4, o: 0.6 },
  { x: 93, y: 11, r: 0.5, o: 0.75 },
  { x: 97, y: 24, r: 0.35, o: 0.5 },
  { x: 87, y: 31, r: 0.4, o: 0.5 },
  { x: 6, y: 33, r: 0.35, o: 0.45 },
  { x: 16, y: 41, r: 0.4, o: 0.4 },
  { x: 44, y: 38, r: 0.35, o: 0.4 },
  { x: 72, y: 38, r: 0.4, o: 0.45 },
  { x: 94, y: 40, r: 0.35, o: 0.4 },
  { x: 25, y: 48, r: 0.3, o: 0.35 },
  { x: 57, y: 45, r: 0.3, o: 0.35 },
  { x: 82, y: 50, r: 0.3, o: 0.3 },
];

function Pine({ x, y, h }: { x: number; y: number; h: number }) {
  const w = h * 0.62;
  return (
    <g fill="#070a1e">
      <path d={`M${x} ${y - h} L${x + w / 2} ${y - h * 0.42} L${x - w / 2} ${y - h * 0.42} Z`} />
      <path
        d={`M${x} ${y - h * 0.72} L${x + w * 0.66} ${y - h * 0.1} L${x - w * 0.66} ${y - h * 0.1} Z`}
      />
      <rect x={x - 0.4} y={y - h * 0.14} width="0.8" height={h * 0.16} />
    </g>
  );
}

export function JigsawSceneArt() {
  return (
    <g>
      <defs>
        <linearGradient id="jg-sky" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#060a24" />
          <stop offset="0.42" stopColor="#141a4a" />
          <stop offset="0.74" stopColor="#3a2a5e" />
          <stop offset="1" stopColor="#6b3f66" />
        </linearGradient>
        <linearGradient id="jg-lake" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a3f70" />
          <stop offset="0.5" stopColor="#14234b" />
          <stop offset="1" stopColor="#070c22" />
        </linearGradient>
        <radialGradient id="jg-moon" cx="0.38" cy="0.32" r="0.78">
          <stop offset="0" stopColor="#fffdf0" />
          <stop offset="0.62" stopColor="#fdeeb4" />
          <stop offset="1" stopColor="#f2cc6d" />
        </radialGradient>
        <linearGradient id="jg-aurora" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#5eead4" stopOpacity="0" />
          <stop offset="0.45" stopColor="#5eead4" stopOpacity="0.55" />
          <stop offset="0.78" stopColor="#a78bfa" stopOpacity="0.4" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="100" height="100" fill="url(#jg-sky)" />

      {/* 极光 */}
      <path
        d="M-4 36 C 16 24, 34 33, 52 21 C 68 11, 88 16, 104 26 L104 34 C 86 25, 68 22, 52 31 C 34 41, 16 33, -4 46 Z"
        fill="url(#jg-aurora)"
        opacity="0.5"
      />
      <path
        d="M-4 48 C 20 36, 38 45, 58 33 C 74 24, 92 29, 104 38 L104 44 C 90 36, 74 33, 58 41 C 38 51, 20 44, -4 57 Z"
        fill="url(#jg-aurora)"
        opacity="0.26"
      />

      {/* 星空 */}
      {STARS.map((star, index) => (
        <circle key={index} cx={star.x} cy={star.y} r={star.r} fill="#eef2ff" opacity={star.o} />
      ))}
      <path
        d="M13 27 L13.7 29.3 L16 30 L13.7 30.7 L13 33 L12.3 30.7 L10 30 L12.3 29.3 Z"
        fill="#fef3c7"
        opacity="0.85"
      />
      <path
        d="M47 8 L47.45 9.55 L49 10 L47.45 10.45 L47 12 L46.55 10.45 L45 10 L46.55 9.55 Z"
        fill="#e0e7ff"
        opacity="0.7"
      />

      {/* 流星 */}
      <path
        d="M6 21 L16 15.4"
        stroke="#fde68a"
        strokeWidth="0.5"
        strokeLinecap="round"
        opacity="0.7"
      />
      <circle cx="16" cy="15.4" r="0.8" fill="#fef3c7" />

      {/* 月亮 */}
      <circle cx="73" cy="21" r="14" fill="#fde68a" opacity="0.12" />
      <circle cx="73" cy="21" r="10.5" fill="#fde68a" opacity="0.08" />
      <circle cx="73" cy="21" r="8.4" fill="url(#jg-moon)" />
      <circle cx="70.4" cy="18.6" r="1.5" fill="#e6c66a" opacity="0.32" />
      <circle cx="75.6" cy="23.4" r="1.1" fill="#e6c66a" opacity="0.26" />
      <circle cx="76.2" cy="18.1" r="0.7" fill="#e6c66a" opacity="0.3" />

      {/* 夜鸟 */}
      <path
        d="M33 31 q1.4 -1.2 2.8 0 q1.4 -1.2 2.8 0"
        fill="none"
        stroke="#b9c4f2"
        strokeWidth="0.45"
        strokeLinecap="round"
        opacity="0.55"
      />
      <path
        d="M42.5 26.5 q1.1 -1 2.2 0 q1.1 -1 2.2 0"
        fill="none"
        stroke="#b9c4f2"
        strokeWidth="0.4"
        strokeLinecap="round"
        opacity="0.45"
      />

      {/* 远山与雪顶 */}
      <path
        d="M0 58 L10 50 L18 55 L29 44 L40 55 L50 48 L60 56 L70 51 L80 57 L90 48 L100 56 L100 67 L0 67 Z"
        fill="#2b2f68"
      />
      <path
        d="M26.4 47.2 L29 44 L31.8 47 L30.3 46.6 L29 48 L27.7 46.7 Z"
        fill="#c7d2fe"
        opacity="0.55"
      />
      <path
        d="M87.6 51.2 L90 48 L92.6 51 L91.2 50.6 L90 52 L88.8 50.7 Z"
        fill="#c7d2fe"
        opacity="0.45"
      />

      {/* 中景山脊 */}
      <path
        d="M0 66 L12 59 L22 64 L35 53 L47 63 L59 56 L71 65 L83 58 L94 64 L100 61 L100 73 L0 73 Z"
        fill="#1b1e4b"
      />

      {/* 近景岸线与小木屋 */}
      <path
        d="M0 73 L14 67 L28 72 L42 64 L55 73 L69 67 L82 74 L94 68 L100 71 L100 79 L0 79 Z"
        fill="#0f1230"
      />
      <g>
        <circle cx="27.8" cy="65.4" r="2.4" fill="#fbbf24" opacity="0.14" />
        <path d="M23.4 63 L28 59.2 L32.6 63 Z" fill="#171b3f" />
        <rect x="24.6" y="62.8" width="6.8" height="5" rx="0.6" fill="#0b0e27" />
        <rect x="26.3" y="64.4" width="2.4" height="2" rx="0.3" fill="#fbbf24" />
        <rect x="29.7" y="64.4" width="1.1" height="2" rx="0.2" fill="#f59e0b" opacity="0.8" />
      </g>

      {/* 湖面 */}
      <rect x="0" y="74" width="100" height="26" fill="url(#jg-lake)" />

      {/* 月光倒影 */}
      <g>
        <rect x="69" y="75.4" width="3" height="1.2" rx="0.6" fill="#fde68a" opacity="0.55" />
        <rect x="71.4" y="78.4" width="4.4" height="1.1" rx="0.55" fill="#fde68a" opacity="0.42" />
        <rect x="68.4" y="81.4" width="5.6" height="1" rx="0.5" fill="#fde68a" opacity="0.32" />
        <rect x="71" y="84.6" width="3.4" height="0.9" rx="0.45" fill="#fde68a" opacity="0.26" />
        <rect x="69.2" y="87.8" width="4.6" height="0.8" rx="0.4" fill="#fde68a" opacity="0.2" />
        <rect x="70.6" y="91" width="2.6" height="0.7" rx="0.35" fill="#fde68a" opacity="0.16" />
      </g>

      {/* 水纹 */}
      <g stroke="#7dd3fc" strokeWidth="0.32" strokeLinecap="round" opacity="0.22">
        <line x1="10" y1="79" x2="30" y2="79" />
        <line x1="36" y1="82" x2="52" y2="82" />
        <line x1="6" y1="85" x2="22" y2="85" />
        <line x1="42" y1="89" x2="58" y2="89" />
        <line x1="24" y1="92" x2="36" y2="92" />
        <line x1="62" y1="94" x2="78" y2="94" />
        <line x1="12" y1="96" x2="20" y2="96" />
      </g>

      {/* 松林剪影 */}
      <Pine x={8} y={75.4} h={8} />
      <Pine x={15.5} y={74.6} h={6} />
      <Pine x={38} y={74.2} h={7} />
      <Pine x={62} y={75} h={6.4} />
      <Pine x={86} y={75.4} h={8} />
      <Pine x={94} y={74.4} h={5.4} />

      {/* 小船与倒影 */}
      <g>
        <line x1="55.5" y1="86.6" x2="55.5" y2="82" stroke="#0a0d24" strokeWidth="0.5" />
        <path d="M55.7 82.2 L58.4 85.7 L55.7 85.7 Z" fill="#12173a" />
        <path d="M55.3 83.2 L53 85.7 L55.3 85.7 Z" fill="#0d1130" />
        <path d="M52 86.6 h7 l-1.2 2 h-4.6 Z" fill="#0a0d24" />
        <rect x="53" y="89.6" width="5.2" height="0.35" rx="0.17" fill="#0a0d24" opacity="0.5" />
      </g>

      {/* 前景岩石 */}
      <path d="M0 100 L0 94 C 7 92, 13 96, 19 100 Z" fill="#05071a" />
      <path d="M100 100 L100 93 C 92 91, 86 96, 80 100 Z" fill="#05071a" />
    </g>
  );
}
