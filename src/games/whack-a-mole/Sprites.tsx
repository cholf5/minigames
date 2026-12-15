import type { MoleType } from './engine';

/** Shared gradient definitions rendered once per game root. */
export function WhackSpriteDefs() {
  return (
    <svg className="whack-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="whack-mole-fur" cx="42%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#c07a4d" />
          <stop offset="55%" stopColor="#9a5d36" />
          <stop offset="100%" stopColor="#6a3b1e" />
        </radialGradient>
        <radialGradient id="whack-gold-fur" cx="42%" cy="28%" r="82%">
          <stop offset="0%" stopColor="#fff7b0" />
          <stop offset="45%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
        <radialGradient id="whack-bomb-body" cx="36%" cy="30%" r="78%">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="45%" stopColor="#273244" />
          <stop offset="100%" stopColor="#0b1120" />
        </radialGradient>
      </defs>
    </svg>
  );
}

function Star({ x, y, size, fill }: { x: number; y: number; size: number; fill: string }) {
  return (
    <path
      d={`M${x} ${y - size} L${x + size * 0.28} ${y - size * 0.28} L${x + size} ${y} L${x + size * 0.28} ${y + size * 0.28} L${x} ${y + size} L${x - size * 0.28} ${y + size * 0.28} L${x - size} ${y} L${x - size * 0.28} ${y - size * 0.28} Z`}
      fill={fill}
    />
  );
}

function NormalMole() {
  return (
    <svg viewBox="0 0 100 100" className="whack-sprite" aria-hidden="true">
      <circle cx="23" cy="27" r="11" fill="#7a4a2c" stroke="#4a2a16" strokeWidth="2.5" />
      <circle cx="23" cy="27" r="5.5" fill="#e8a287" />
      <circle cx="77" cy="27" r="11" fill="#7a4a2c" stroke="#4a2a16" strokeWidth="2.5" />
      <circle cx="77" cy="27" r="5.5" fill="#e8a287" />
      <path
        d="M50 12 C73 12 87 31 87 56 C87 79 71 93 50 93 C29 93 13 79 13 56 C13 31 27 12 50 12 Z"
        fill="url(#whack-mole-fur)"
        stroke="#42240f"
        strokeWidth="3"
      />
      <ellipse cx="50" cy="65" rx="24" ry="20" fill="#f3d2ae" />
      <circle cx="35" cy="45" r="6.2" fill="#23140b" />
      <circle cx="65" cy="45" r="6.2" fill="#23140b" />
      <circle cx="37" cy="42.8" r="2" fill="#ffffff" />
      <circle cx="67" cy="42.8" r="2" fill="#ffffff" />
      <ellipse cx="27" cy="59" rx="5.5" ry="3.6" fill="#f4a3a3" opacity="0.8" />
      <ellipse cx="73" cy="59" rx="5.5" ry="3.6" fill="#f4a3a3" opacity="0.8" />
      <path
        d="M50 58 v4 M50 63 q-6 5 -11 0 M50 63 q6 5 11 0"
        fill="none"
        stroke="#4a2a16"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect
        x="45.5"
        y="63"
        width="9"
        height="7.5"
        rx="2.2"
        fill="#fffdf7"
        stroke="#4a2a16"
        strokeWidth="1.6"
      />
      <ellipse cx="50" cy="54" rx="7.4" ry="5.2" fill="#f472a6" stroke="#9d3b66" strokeWidth="2" />
      <ellipse cx="47.8" cy="52.3" rx="2" ry="1.2" fill="#ffe4f0" />
      <ellipse cx="19" cy="85" rx="11" ry="8" fill="#8a5633" stroke="#42240f" strokeWidth="2.5" />
      <ellipse cx="81" cy="85" rx="11" ry="8" fill="#8a5633" stroke="#42240f" strokeWidth="2.5" />
      <path
        d="M15 85 v4 M20 85 v4 M80 85 v4 M85 85 v4"
        stroke="#42240f"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GoldenMole() {
  return (
    <svg viewBox="0 0 100 100" className="whack-sprite" aria-hidden="true">
      <g className="whack-sparkle">
        <Star x={11} y={26} size={7} fill="#fff7c2" />
        <Star x={90} y={40} size={6} fill="#fde68a" />
        <Star x={85} y={73} size={5} fill="#fff7c2" />
      </g>
      <circle cx="23" cy="28" r="11" fill="#e0a314" stroke="#8a4b06" strokeWidth="2.5" />
      <circle cx="23" cy="28" r="5.5" fill="#ffe08a" />
      <circle cx="77" cy="28" r="11" fill="#e0a314" stroke="#8a4b06" strokeWidth="2.5" />
      <circle cx="77" cy="28" r="5.5" fill="#ffe08a" />
      <path
        d="M50 13 C73 13 87 32 87 57 C87 80 71 93 50 93 C29 93 13 80 13 57 C13 32 27 13 50 13 Z"
        fill="url(#whack-gold-fur)"
        stroke="#8a4b06"
        strokeWidth="3"
      />
      <path
        d="M33 14 L40 23 L50 8 L60 23 L67 14 L65 30 L35 30 Z"
        fill="#fef08a"
        stroke="#a16207"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <ellipse cx="50" cy="66" rx="24" ry="19" fill="#fff7cc" />
      <circle cx="35" cy="47" r="6" fill="#6b3a06" />
      <circle cx="65" cy="47" r="6" fill="#6b3a06" />
      <circle cx="37" cy="45" r="2.1" fill="#ffffff" />
      <circle cx="67" cy="45" r="2.1" fill="#ffffff" />
      <ellipse cx="27" cy="60" rx="5.5" ry="3.4" fill="#fb923c" opacity="0.75" />
      <ellipse cx="73" cy="60" rx="5.5" ry="3.4" fill="#fb923c" opacity="0.75" />
      <path
        d="M50 59 v3 M50 62 q-6 6 -11 1 M50 62 q6 6 11 1"
        fill="none"
        stroke="#8a4b06"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <ellipse cx="50" cy="55" rx="7.2" ry="5" fill="#fb7185" stroke="#9f1239" strokeWidth="2" />
      <ellipse cx="47.8" cy="53.4" rx="2" ry="1.2" fill="#ffe4e6" />
      <ellipse cx="19" cy="85" rx="11" ry="8" fill="#f59e0b" stroke="#8a4b06" strokeWidth="2.5" />
      <ellipse cx="81" cy="85" rx="11" ry="8" fill="#f59e0b" stroke="#8a4b06" strokeWidth="2.5" />
      <path
        d="M15 85 v4 M20 85 v4 M80 85 v4 M85 85 v4"
        stroke="#8a4b06"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Bomb() {
  return (
    <svg viewBox="0 0 100 100" className="whack-sprite" aria-hidden="true">
      <path
        d="M56 28 C63 15 74 15 79 21"
        fill="none"
        stroke="#b45309"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <g className="whack-bomb-spark">
        <Star x={80} y={19} size={11} fill="#fb923c" />
        <Star x={80} y={19} size={6} fill="#fef08a" />
      </g>
      <rect
        x="41"
        y="23"
        width="18"
        height="11"
        rx="4.5"
        fill="#475569"
        stroke="#0b1120"
        strokeWidth="2.5"
      />
      <circle
        cx="50"
        cy="61"
        r="32"
        fill="url(#whack-bomb-body)"
        stroke="#0b1120"
        strokeWidth="3"
      />
      <ellipse
        cx="36"
        cy="46"
        rx="10"
        ry="5.5"
        fill="#ffffff"
        opacity="0.26"
        transform="rotate(-28 36 46)"
      />
      <path
        d="M50 46 L50 63"
        stroke="#fda4af"
        strokeWidth="7"
        strokeLinecap="round"
        className="whack-bomb-mark"
      />
      <circle cx="50" cy="74" r="4.4" fill="#fda4af" className="whack-bomb-mark" />
    </svg>
  );
}

export function MoleSprite({ type }: { type: MoleType }) {
  if (type === 'golden') return <GoldenMole />;
  if (type === 'bomb') return <Bomb />;
  return <NormalMole />;
}

export function MoleEmblem() {
  return (
    <svg viewBox="0 0 120 120" className="whack-emblem" aria-hidden="true">
      <ellipse cx="60" cy="108" rx="44" ry="9" fill="#1b1206" opacity="0.35" />
      <ellipse cx="60" cy="96" rx="46" ry="16" fill="#3f2a12" />
      <ellipse cx="60" cy="94" rx="38" ry="12" fill="#1a0f06" />
      <g transform="translate(20 6) scale(0.8)">
        <NormalMole />
      </g>
      <ellipse cx="60" cy="100" rx="44" ry="11" fill="#4a3116" />
      <ellipse cx="60" cy="97" rx="34" ry="8" fill="#23150a" />
    </svg>
  );
}
