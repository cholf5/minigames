import type { CSSProperties } from 'react';
import type { RoundStatus } from './engine';

interface RescueSceneProps {
  /** 已猜错的次数，对应热气球下降的层数（0–6）。 */
  mistakes: number;
  /** 剩余机会数。 */
  lives: number;
  maxLives: number;
  status: RoundStatus;
}

/** 热气球在场景中的垂直位置（百分比）：0 次失误在天空上方，全部失误降到谷地附近着陆。 */
export function balloonTopPercent(mistakes: number, maxLives: number): number {
  const safeMax = maxLives > 0 ? maxLives : 1;
  const ratio = Math.min(1, Math.max(0, mistakes / safeMax));
  return 23 + ratio * 44;
}

/**
 * 原创「山谷热气球救援」场景：晨昏天空、层叠山峦、谷地营地与悬崖上的被困者。
 * 全部由内联 SVG + CSS 变量绘制，不引用任何外部资源；视觉元素为装饰性，对读屏隐藏。
 */
export function RescueScene({ mistakes, lives, maxLives, status }: RescueSceneProps) {
  const top = balloonTopPercent(mistakes, maxLives);
  const style = { '--hm-top': `${top}%` } as CSSProperties;

  return (
    <div
      className={`hm-scene hm-scene--${status}`}
      style={style}
      data-mistakes={mistakes}
      data-testid="scene"
      aria-hidden="true"
    >
      <svg
        className="hm-backdrop"
        viewBox="0 0 320 180"
        preserveAspectRatio="xMidYMax slice"
        focusable="false"
      >
        <defs>
          <radialGradient id="hmSunGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="var(--hm-sun)" stopOpacity="0.62" />
            <stop offset="1" stopColor="var(--hm-sun)" stopOpacity="0" />
          </radialGradient>
        </defs>

        <g className="hm-stars" fill="var(--hm-star)">
          <circle cx="24" cy="20" r="1.3" />
          <circle cx="52" cy="36" r="1" />
          <circle cx="86" cy="16" r="1.2" />
          <circle cx="118" cy="30" r="0.9" />
          <circle cx="148" cy="18" r="1.2" />
          <circle cx="178" cy="34" r="1" />
          <circle cx="252" cy="22" r="1.3" />
          <circle cx="280" cy="14" r="1" />
          <circle cx="302" cy="32" r="1.1" />
          <circle cx="136" cy="50" r="0.9" />
        </g>

        <circle cx="214" cy="46" r="36" fill="url(#hmSunGlow)" />
        <circle cx="214" cy="46" r="13" fill="var(--hm-sun)" opacity="0.9" />

        <g className="hm-cloud hm-cloud-a" fill="var(--hm-cloud)">
          <ellipse cx="64" cy="60" rx="24" ry="6.5" />
          <ellipse cx="78" cy="54" rx="14" ry="6.5" />
          <ellipse cx="52" cy="56" rx="10" ry="5" />
        </g>
        <g className="hm-cloud hm-cloud-b" fill="var(--hm-cloud)">
          <ellipse cx="188" cy="76" rx="22" ry="5.5" />
          <ellipse cx="200" cy="71" rx="12" ry="5" />
        </g>

        <path
          d="M0 136 L32 108 L62 126 L98 96 L136 128 L172 110 L206 132 L246 114 L284 130 L320 112 L320 180 L0 180 Z"
          fill="var(--hm-mtn-far)"
        />
        <path
          d="M0 152 L26 134 L58 148 L94 128 L132 152 L170 138 L204 154 L242 140 L280 156 L320 142 L320 180 L0 180 Z"
          fill="var(--hm-mtn-mid)"
        />
        <path
          d="M0 160 C 52 152 112 164 176 158 S 268 154 320 161 L320 180 L0 180 Z"
          fill="var(--hm-ground)"
        />

        <g fill="var(--hm-tree)">
          <path d="M36 160 l5-11 5 11Z" />
          <path d="M40 162 v-3 h2 v3Z" />
          <path d="M58 157 l6-13 6 13Z" />
          <path d="M64 159 v-3 h3 v3Z" />
          <path d="M126 160 l5-10 5 10Z" />
          <path d="M136 158 l5-10 5 10Z" />
          <path d="M158 160 l6-12 6 12Z" />
          <path d="M168 163 l5-10 5 10Z" />
          <path d="M228 157 l6-12 6 12Z" />
          <path d="M246 160 l5-10 5 10Z" />
        </g>

        <g className="hm-camp">
          <ellipse cx="192" cy="167" rx="22" ry="4.5" fill="var(--hm-sun)" opacity="0.16" />
          <path d="M174 168 L182 156 L190 168 Z" fill="var(--hm-tent)" />
          <path d="M182 168 L186 160.5 L190.5 168 Z" fill="var(--hm-tent-2)" />
          <ellipse cx="199" cy="164" rx="7" ry="7" fill="var(--hm-sun)" opacity="0.14" />
          <circle cx="199" cy="164" r="2" fill="var(--hm-sun)" />
        </g>
      </svg>

      {/* 悬崖上与求救旗帜相伴的被困者 */}
      <div className="hm-cliff">
        <svg viewBox="0 0 84 92" focusable="false">
          <path
            d="M84 36 L78 44 L44 44 L32 50 L22 60 L14 74 L8 92 L84 92 Z"
            fill="var(--hm-cliff)"
          />
          <path
            d="M44 44 L32 50 L24 59 L28 66 L42 56 L52 48 Z"
            fill="var(--hm-cliff-light)"
            opacity="0.45"
          />
          <path
            d="M78 44 L44 44"
            stroke="var(--hm-cliff-light)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <ellipse cx="51" cy="44.5" rx="7" ry="1.4" fill="rgba(0,0,0,0.22)" />
          <rect x="41.5" y="26.5" width="5.5" height="9.5" rx="2.4" fill="var(--hm-backpack)" />
          <path
            d="M49.2 35.5 L47.2 44 M51.2 35.5 L53.4 44"
            stroke="var(--hm-hiker-ink)"
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
          <rect x="45.2" y="25" width="9" height="12" rx="4" fill="var(--hm-jacket)" />
          <rect
            x="45.8"
            y="24.1"
            width="8"
            height="2.6"
            rx="1.3"
            fill="var(--hm-hat)"
            opacity="0.85"
          />
          <circle cx="50" cy="20.4" r="4.3" fill="var(--hm-skin)" />
          <path d="M45.4 19.8 Q50 13.6 54.6 19.8 Z" fill="var(--hm-hat)" />
          <circle cx="50" cy="14.6" r="1.5" fill="var(--hm-env-light)" />
          <path
            d="M54.4 27.6 Q59.2 24.4 60.6 18.4"
            stroke="var(--hm-jacket)"
            strokeWidth="2.8"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="60.8" cy="17.4" r="1.6" fill="var(--hm-skin)" />
          <path
            d="M74 44 V11"
            stroke="var(--hm-cliff-light)"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path d="M74 13 L65 16.4 L74 19.8 Z" fill="var(--hm-flag)" />
        </svg>
      </div>

      {/* 救援热气球：随失误次数下降 */}
      <div className="hm-balloon">
        <div className="hm-balloon-bob">
          <svg viewBox="0 0 100 122" focusable="false">
            <defs>
              <clipPath id="hmEnvClip">
                <path d="M50 5 C 27 5 13 21 13 40 C 13 57 30 70 42 79 L58 79 C 70 70 87 57 87 40 C 87 21 73 5 50 5 Z" />
              </clipPath>
              <linearGradient id="hmEnvGrad" x1="0" y1="0" x2="0.8" y2="1">
                <stop offset="0" stopColor="var(--hm-env-1)" />
                <stop offset="0.55" stopColor="var(--hm-env-2)" />
                <stop offset="1" stopColor="var(--hm-env-3)" />
              </linearGradient>
            </defs>
            <g clipPath="url(#hmEnvClip)">
              <rect x="0" y="0" width="100" height="90" fill="url(#hmEnvGrad)" />
              <rect x="24" y="0" width="8" height="90" fill="var(--hm-env-light)" opacity="0.9" />
              <rect x="68" y="0" width="8" height="90" fill="var(--hm-env-light)" opacity="0.9" />
              <rect x="42" y="0" width="16" height="90" fill="var(--hm-env-coral)" opacity="0.95" />
              <ellipse cx="34" cy="18" rx="16" ry="10" fill="#ffffff" opacity="0.16" />
            </g>
            <path
              d="M50 5 C 27 5 13 21 13 40 C 13 57 30 70 42 79 L58 79 C 70 70 87 57 87 40 C 87 21 73 5 50 5 Z"
              fill="none"
              stroke="#ffffff"
              strokeOpacity="0.28"
              strokeWidth="1.2"
            />
            <rect x="44" y="2.6" width="12" height="5" rx="2.5" fill="var(--hm-env-light)" />
            <rect x="41" y="76.5" width="18" height="5.5" rx="2.75" fill="var(--hm-env-3)" />

            <path
              d="M42 81 L38 96 M58 81 L62 96 M45 81 L45 95 M55 81 L55 95"
              stroke="var(--hm-rope)"
              strokeWidth="1.3"
              strokeLinecap="round"
              fill="none"
              opacity="0.85"
            />

            <g className="hm-burner">
              <circle cx="50" cy="89" r="6.5" fill="var(--hm-flame)" opacity="0.18" />
              <path
                className="hm-flame"
                d="M50 82.5 q-4.6 5.6 0 10.4 q4.6 -4.8 0 -10.4 Z"
                fill="var(--hm-flame)"
              />
            </g>

            <rect x="35" y="96" width="30" height="22" rx="6" fill="var(--hm-basket)" />
            <path
              d="M38.5 104 H61.5 M38.5 110 H61.5"
              stroke="rgba(0,0,0,0.24)"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <rect x="32" y="93" width="36" height="7" rx="3.5" fill="var(--hm-basket-rim)" />
          </svg>
        </div>
      </div>

      <span className="hm-scene-chip">
        高度 {lives}/{maxLives}
      </span>
    </div>
  );
}
