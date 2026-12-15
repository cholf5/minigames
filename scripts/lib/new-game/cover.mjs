/**
 * Deterministic original cover art for a generated game.
 * Everything is drawn from the id hash: no external fonts, images or URLs are referenced,
 * so the SVG also works offline and passes the doctor's asset scan.
 */

export function hashString(input) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hslToHex(hue, saturation, lightness) {
  const h = ((hue % 360) + 360) % 360;
  const s = Math.min(100, Math.max(0, saturation)) / 100;
  const l = Math.min(100, Math.max(0, lightness)) / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - chroma / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [chroma, x, 0];
  else if (h < 120) [r, g, b] = [x, chroma, 0];
  else if (h < 180) [r, g, b] = [0, chroma, x];
  else if (h < 240) [r, g, b] = [0, x, chroma];
  else if (h < 300) [r, g, b] = [x, 0, chroma];
  else [r, g, b] = [chroma, 0, x];
  const channel = (value) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** Five-point star centered at (cx, cy). */
function starPath(cx, cy, outer, inner) {
  const points = [];
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    points.push(
      `${(cx + Math.cos(angle) * radius).toFixed(2)},${(cy + Math.sin(angle) * radius).toFixed(2)}`,
    );
  }
  return `M${points.join('L')}Z`;
}

/** Hexagon centered at (cx, cy), flat-topped. */
function hexPath(cx, cy, radius) {
  const points = [];
  for (let index = 0; index < 6; index += 1) {
    const angle = (index * Math.PI) / 3;
    points.push(
      `${(cx + Math.cos(angle) * radius).toFixed(2)},${(cy + Math.sin(angle) * radius).toFixed(2)}`,
    );
  }
  return `M${points.join('L')}Z`;
}

function orbitArt(hash, colors) {
  const x = 60 + (hash % 90);
  const y = 70 + ((hash >> 5) % 70);
  return [
    `<circle cx="${x}" cy="${y}" r="70" fill="none" stroke="${colors.accent2}" stroke-opacity="0.22" stroke-width="2"/>`,
    `<circle cx="${x}" cy="${y}" r="42" fill="none" stroke="${colors.accent}" stroke-opacity="0.3" stroke-dasharray="6 10" stroke-width="3"/>`,
    `<circle cx="${x}" cy="${y}" r="6" fill="${colors.accent2}" opacity="0.8"/>`,
    `<circle cx="${x + 70}" cy="${y}" r="5" fill="${colors.accent}" opacity="0.7"/>`,
  ].join('\n  ');
}

function prismArt(hash, colors) {
  const offset = hash % 40;
  const shapes = [];
  for (let index = 0; index < 3; index += 1) {
    const x = 60 + index * 54;
    const y = 80 + ((hash >> (index + 2)) % 36);
    shapes.push(
      `<rect x="${x}" y="${y}" width="84" height="120" rx="18" fill="none" stroke="${
        index % 2 === 0 ? colors.accent : colors.accent2
      }" stroke-opacity="${0.22 + index * 0.08}" stroke-width="2" transform="rotate(${
        -10 + index * 9 + offset * 0.05
      } ${x + 42} ${y + 60})"/>`,
    );
  }
  return shapes.join('\n  ');
}

function gridArt(hash, colors) {
  const rows = [];
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const x = 56 + col * 34;
      const y = 66 + row * 34;
      const lit = (hash >> ((row * 4 + col) % 24)) & 1;
      rows.push(
        `<rect x="${x}" y="${y}" width="22" height="22" rx="6" fill="${
          lit ? colors.accent : colors.accent2
        }" opacity="${lit ? 0.5 : 0.14}"/>`,
      );
    }
  }
  return rows.join('\n  ');
}

/**
 * Builds a 640×360 cover with a hashed gradient background, geometric decoration and an
 * id-derived wordmark.
 */
export function createCoverSvg({ id }) {
  const hash = hashString(id);
  const hue = hash % 360;
  const hue2 = (hue + 120 + ((hash >> 7) % 80)) % 360;
  const colors = {
    bgTop: hslToHex(hue, 46, 10),
    bgBottom: hslToHex((hue + 24) % 360, 52, 6),
    accent: hslToHex(hue2, 82, 62),
    accent2: hslToHex((hue2 + 74) % 360, 86, 58),
    ink: hslToHex(hue, 30, 96),
    muted: hslToHex(hue, 24, 70),
  };

  const artKind = hash % 3;
  const art =
    artKind === 0
      ? orbitArt(hash, colors)
      : artKind === 1
        ? prismArt(hash, colors)
        : gridArt(hash, colors);

  const title = id.replaceAll('-', ' ').toUpperCase();
  const titleSize = Math.max(26, Math.min(52, Math.floor(520 / Math.max(title.length * 0.62, 1))));
  const emblemX = 506;
  const emblemY = 150;
  const emblemShape =
    hash % 2 === 0
      ? `<path d="${starPath(emblemX, emblemY, 62, 26)}" fill="url(#emblem)" filter="url(#glow)"/>`
      : `<path d="${hexPath(emblemX, emblemY, 58)}" fill="url(#emblem)" filter="url(#glow)"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${colors.bgTop}"/>
      <stop offset="0.6" stop-color="${colors.bgBottom}"/>
      <stop offset="1" stop-color="${colors.bgTop}"/>
    </linearGradient>
    <linearGradient id="emblem" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${colors.accent2}"/>
      <stop offset="1" stop-color="${colors.accent}"/>
    </linearGradient>
    <radialGradient id="halo" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${colors.accent}" stop-opacity="0.35"/>
      <stop offset="1" stop-color="${colors.accent}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M32 0H0V32" fill="none" stroke="${colors.ink}" stroke-opacity="0.05"/>
    </pattern>
    <filter id="glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="10" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="640" height="360" fill="url(#bg)"/>
  <rect width="640" height="360" fill="url(#grid)"/>
  <circle cx="${emblemX}" cy="${emblemY}" r="150" fill="url(#halo)"/>
  <circle cx="70" cy="290" r="120" fill="${colors.accent2}" opacity="0.08"/>
  <g>
  ${art}
  </g>
  <circle cx="${emblemX}" cy="${emblemY}" r="92" fill="none" stroke="${colors.ink}" stroke-opacity="0.12" stroke-width="2"/>
  <circle cx="${emblemX}" cy="${emblemY}" r="78" fill="none" stroke="${colors.accent2}" stroke-opacity="0.28" stroke-width="1.5" stroke-dasharray="3 9"/>
  ${emblemShape}
  <g>
    <rect x="44" y="42" width="${Math.max(118, title.length * 9 + 36)}" height="30" rx="15" fill="${colors.ink}" opacity="0.07"/>
    <text x="62" y="62" fill="${colors.muted}" font-family="system-ui, 'Segoe UI', sans-serif" font-size="12" letter-spacing="3">MINI GAMES</text>
  </g>
  <text x="46" y="286" fill="${colors.ink}" font-family="system-ui, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="${titleSize}" font-weight="800" letter-spacing="2">${escapeXml(title)}</text>
  <text x="48" y="316" fill="${colors.muted}" font-family="system-ui, 'Segoe UI', sans-serif" font-size="13" letter-spacing="5">${escapeXml(id)}</text>
  <rect x="46" y="332" width="70" height="4" rx="2" fill="url(#emblem)"/>
</svg>
`;
}
