import type { Move } from './engine';

/**
 * 原创手势图标（石头 / 剪刀 / 布）：圆润胶囊 + 粗描边的可爱线面风格。
 * 填充色固定为深色 `--rps-hand-fill`，在深色圆形底座上让后画的形状自然盖住先画的接缝；
 * 描边与高光使用 `currentColor`，由外层按出拳类型着色。
 */
export function HandIcon({ move }: { move: Move }) {
  if (move === 'rock') {
    return (
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <g
          fill="var(--rps-hand-fill, #0b1226)"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* 四个蜷起的指节 */}
          <rect x="26" y="27" width="12" height="24" rx="6" />
          <rect x="39" y="22" width="12" height="29" rx="6" />
          <rect x="52" y="22" width="12" height="29" rx="6" />
          <rect x="65" y="27" width="12" height="24" rx="6" />
          {/* 拳头主体盖住指节下端 */}
          <rect x="23" y="38" width="55" height="46" rx="18" />
          {/* 搭在前面的拇指 */}
          <rect x="31" y="56" width="30" height="16" rx="8" transform="rotate(-6 46 64)" />
        </g>
      </svg>
    );
  }

  if (move === 'scissors') {
    return (
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <g
          fill="var(--rps-hand-fill, #0b1226)"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* V 字手指 */}
          <rect x="35" y="7" width="15" height="54" rx="7.5" transform="rotate(-17 42.5 58)" />
          <rect x="50" y="5" width="15" height="56" rx="7.5" transform="rotate(15 57.5 58)" />
          {/* 手掌盖住手指根部 */}
          <rect x="30" y="48" width="40" height="38" rx="16" />
          {/* 折在前面的拇指 */}
          <rect x="27" y="63" width="24" height="13" rx="6.5" transform="rotate(-14 39 69)" />
        </g>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <g
        fill="var(--rps-hand-fill, #0b1226)"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* 四根伸直的手指 */}
        <rect x="27" y="28" width="11" height="34" rx="5.5" />
        <rect x="39" y="18" width="11" height="44" rx="5.5" />
        <rect x="51" y="14" width="11" height="48" rx="5.5" />
        <rect x="63" y="22" width="11" height="40" rx="5.5" />
        {/* 张开的拇指 */}
        <rect x="16" y="46" width="12" height="32" rx="6" transform="rotate(55 22 62)" />
        {/* 手掌盖住手指和拇指根部 */}
        <rect x="26" y="46" width="48" height="42" rx="17" />
      </g>
    </svg>
  );
}

/** 「看穿」道具的眼睛图标。 */
export function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2.5 12C5.5 6.8 9 4.8 12 4.8s6.5 2 9.5 7.2c-3 5.2-6.5 7.2-9.5 7.2S5.5 17.2 2.5 12Z" />
        <circle cx="12" cy="12" r="3.1" />
      </g>
    </svg>
  );
}
