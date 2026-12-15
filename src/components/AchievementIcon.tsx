import type { SVGProps } from 'react';
import type { AchievementIconKey } from '../core/achievements/types';

interface AchievementIconProps extends SVGProps<SVGSVGElement> {
  icon: AchievementIconKey;
}

function iconShape(icon: AchievementIconKey) {
  switch (icon) {
    case 'spark':
      return (
        <>
          <path d="M11 3.5 13.1 9l5.4 2-5.4 2L11 18.5 8.9 13l-5.4-2 5.4-2L11 3.5Z" />
          <path d="M18.5 3v3M17 4.5h3M19 17v3M17.5 18.5h3" strokeWidth="1.5" />
        </>
      );
    case 'heart':
      return (
        <>
          <path d="M12 20s-7.5-4.4-7.5-10A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7.5 3c0 5.6-7.5 10-7.5 10Z" />
          <path d="M9 4.5 10 3M15 4.5 14 3" strokeWidth="1.4" />
        </>
      );
    case 'books':
      return (
        <>
          <path d="M4 5.5c2.5-.8 5-.6 8 1 3-1.6 5.5-1.8 8-1v12.5c-2.5-.8-5-.6-8 1-3-1.6-5.5-1.8-8-1V5.5Z" />
          <path d="M12 6.5v12.5M7 9.5h2.5M14.5 9.5H17" strokeWidth="1.4" />
        </>
      );
    case 'crown':
      return (
        <>
          <path d="M4 17.5 3 8l4.8 3.2L12 5l4.2 6.2L21 8l-1 9.5H4Z" />
          <path d="M6 20h12" strokeWidth="1.4" />
          <circle cx="12" cy="12.5" r="1.2" fill="currentColor" stroke="none" />
        </>
      );
    case 'hexagon':
      return (
        <>
          <path d="M12 2.8 19.8 7.3v9.4L12 21.2 4.2 16.7V7.3L12 2.8Z" />
          <path d="M12 7.5 15.8 12 12 16.5 8.2 12 12 7.5Z" />
        </>
      );
    case 'calendar':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
          <path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
          <path d="m8.5 14.5 2.2 2.2 4.8-4.7" strokeWidth="1.6" />
        </>
      );
    case 'snake':
      return (
        <>
          <path d="M4 17.5c0-2.4 2-3.5 4.2-3.5h7.3c2.2 0 3.5-1.3 3.5-3s-1.5-3-3.5-3H8.5C6.6 8 5.5 6.8 5.5 5.5" />
          <circle cx="5.6" cy="4.8" r="1.3" fill="currentColor" stroke="none" />
          <path d="M4.5 4.8H2.8M19 11c0-2.7-1.7-4.5-4-4.5" strokeWidth="1.3" />
          <circle cx="15.5" cy="19.5" r="1.1" fill="currentColor" stroke="none" />
        </>
      );
    case 'mine':
      return (
        <>
          <circle cx="12" cy="12" r="5.2" />
          <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
          <circle cx="10.3" cy="10.2" r="1" fill="currentColor" stroke="none" />
        </>
      );
    case 'blocks':
      return (
        <>
          <rect
            x="4"
            y="12"
            width="5"
            height="5"
            rx="1"
            fill="currentColor"
            fillOpacity="0.85"
            stroke="none"
          />
          <rect
            x="9.5"
            y="12"
            width="5"
            height="5"
            rx="1"
            fill="currentColor"
            fillOpacity="0.85"
            stroke="none"
          />
          <rect
            x="15"
            y="12"
            width="5"
            height="5"
            rx="1"
            fill="currentColor"
            fillOpacity="0.85"
            stroke="none"
          />
          <rect x="15" y="6.5" width="5" height="5" rx="1" />
        </>
      );
    case 'tile2048':
      return (
        <>
          <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.8" />
          <rect x="13" y="3.5" width="7.5" height="7.5" rx="1.8" />
          <rect x="3.5" y="13" width="7.5" height="7.5" rx="1.8" />
          <rect
            x="13"
            y="13"
            width="7.5"
            height="7.5"
            rx="1.8"
            fill="currentColor"
            fillOpacity="0.85"
            stroke="none"
          />
          <path d="M15.5 16.7h2.2l-.9 2.8" strokeWidth="1.2" />
        </>
      );
    case 'brick':
      return (
        <>
          <rect x="3.5" y="5" width="7" height="4" rx="1" />
          <rect x="12.5" y="5" width="8" height="4" rx="1" />
          <rect x="3.5" y="10.5" width="4.5" height="4" rx="1" />
          <rect x="9.5" y="10.5" width="7" height="4" rx="1" />
          <rect x="18" y="10.5" width="2.5" height="4" rx="0.8" />
          <circle cx="12" cy="18.5" r="1.8" fill="currentColor" stroke="none" />
        </>
      );
    case 'gomoku':
      return (
        <>
          <path
            d="M4 4v16M9 4v16M14 4v16M19 4v16M4 4h16M4 9h16M4 14h16M4 19h16"
            strokeWidth="1"
            opacity="0.55"
          />
          <circle cx="9" cy="14" r="1.9" fill="currentColor" stroke="none" />
          <circle cx="14" cy="9" r="1.9" />
        </>
      );
    case 'cards':
      return (
        <>
          <rect x="4" y="5" width="9" height="13" rx="2" transform="rotate(-8 8.5 11.5)" />
          <rect x="10.5" y="6" width="9" height="13" rx="2" />
          <path d="m14.2 12.5 1.3-1.3 1.3 1.3M15.5 11.4v3.8" strokeWidth="1.3" />
        </>
      );
    case 'sudoku':
      return (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16" strokeWidth="1.1" />
          <circle cx="6.7" cy="6.7" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="17.3" cy="12" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="12" cy="17.3" r="0.9" fill="currentColor" stroke="none" />
        </>
      );
    case 'paddle':
      return (
        <>
          <circle cx="10" cy="10" r="5.5" />
          <path d="m13.8 13.8 5.2 5.2" strokeWidth="2.4" />
          <circle cx="18.2" cy="6" r="1.8" fill="currentColor" stroke="none" />
        </>
      );
    case 'rocket':
      return (
        <>
          <path d="M12 3c3 2 4.5 5.2 4.5 9L14 15.5h-4L7.5 12C7.5 8.2 9 5 12 3Z" />
          <circle cx="12" cy="9.5" r="1.6" />
          <path d="M7.8 13 5 15.2v3.3l3-1.4M16.2 13 19 15.2v3.3l-3-1.4M10.5 17.5 12 21l1.5-3.5" />
        </>
      );
    case 'link':
      return (
        <>
          <rect x="3.5" y="6.5" width="7" height="11" rx="2" />
          <rect x="13.5" y="6.5" width="7" height="11" rx="2" />
          <path d="M10.5 12h3" strokeWidth="1.8" />
          <path d="M6.8 12h.8M16.4 12h.8" strokeWidth="1.6" />
        </>
      );
    case 'sokoban':
      return (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2.2" />
          <path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" strokeWidth="1.1" opacity="0.55" />
          <path d="m8.2 12.4 2.5 2.5 5.1-5.3" strokeWidth="1.7" />
        </>
      );
    case 'mole':
      return (
        <>
          <path d="M4.2 15.8c0-4.5 3.5-8.1 7.8-8.1s7.8 3.6 7.8 8.1v1.4H4.2v-1.4Z" />
          <circle cx="9.1" cy="12.4" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="14.9" cy="12.4" r="1.15" fill="currentColor" stroke="none" />
          <path d="M12 13.6v1.5" strokeWidth="1.4" />
          <path d="M2.5 19.6h19" strokeWidth="1.6" />
          <path d="M7.2 19.6l-.7 1.8M16.8 19.6l.7 1.8" strokeWidth="1.2" />
        </>
      );
    case 'connect4':
      return (
        <>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
          <circle cx="7.2" cy="16.4" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="10.4" cy="13.2" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="13.6" cy="10" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="16.8" cy="6.8" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="7.2" cy="8.2" r="1.1" opacity="0.55" />
          <circle cx="16.8" cy="16.4" r="1.1" opacity="0.55" />
        </>
      );
    case 'neon':
      return (
        <>
          <path d="M3.2 19.4c3.6-.9 5.2-3.2 6.8-6.2 1.6-3 3.9-4.6 8.1-5.4" opacity="0.6" />
          <circle cx="15.9" cy="8.2" r="3.1" />
          <path
            d="M15.9 3.4v1.5M20.7 8.2h-1.5M19 5.1l-1.1 1.1M19 11.3l-1.1-1.1"
            strokeWidth="1.3"
          />
          <path d="M3.4 20.1 2 21.5" strokeWidth="1.3" />
        </>
      );
    case 'klondike':
      return (
        <>
          <rect
            x="4.5"
            y="3.8"
            width="10.5"
            height="15.5"
            rx="2.2"
            transform="rotate(-7 9.75 11.55)"
          />
          <rect
            x="9"
            y="4.8"
            width="10.5"
            height="15.5"
            rx="2.2"
            transform="rotate(6 14.25 12.55)"
          />
          <path d="M14.4 8.9c1.4 1.7 2.6 2.7 2.6 3.9a2.3 2.3 0 0 1-4.1 1.4c.6.9 1 1.4 1.5 1.9h-2.1c.5-.5.9-1 1.5-1.9a2.3 2.3 0 0 1-4.1-1.4c0-1.2 1.2-2.2 2.6-3.9Z" />
        </>
      );
    case 'nonogram':
      return (
        <>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2.2" />
          <path
            d="M7.3 3.5v17M10.7 3.5v17M14.1 3.5v17M17.5 3.5v17M3.5 7.3h17M3.5 10.7h17M3.5 14.1h17M3.5 17.5h17"
            strokeWidth="0.8"
            opacity="0.35"
          />
          <rect
            x="4.3"
            y="4.3"
            width="2.6"
            height="2.6"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="8.1"
            y="11.1"
            width="2.6"
            height="2.6"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="11.5"
            y="7.7"
            width="2.6"
            height="2.6"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="15"
            y="14.4"
            width="2.6"
            height="2.6"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect x="8.1" y="18" width="2.6" height="1.9" rx="0.4" fillOpacity="0.6" stroke="none" />
        </>
      );
    case 'tower':
      return (
        <>
          <path d="M12 2.8 19.5 6v6.2c0 4.4-3.1 7.4-7.5 9-4.4-1.6-7.5-4.6-7.5-9V6L12 2.8Z" />
          <path d="M12 7.1 14.5 12 12 16.9 9.5 12 12 7.1Z" fillOpacity="0.35" />
          <path d="M12 7.1v9.8M9.5 12h5" strokeWidth="1.1" opacity="0.75" />
        </>
      );
    case 'runner':
      return (
        <>
          <circle cx="15.8" cy="5.4" r="2.1" />
          <path d="m14.9 7.8-2.3 3.7 2.2 2.2-1.5 5.2" />
          <path d="m12.6 11.5-2.8 2.4-3 1.2M12.6 11.5l3.2-1.4M13.2 13.9l3.6 1.6" />
          <path d="M6.8 8.2h-3M6 12.2H3" strokeWidth="1.3" opacity="0.6" />
          <path d="M4.2 5.2v2M3.2 6.2h2" strokeWidth="1.2" />
        </>
      );
    default:
      return null;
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
      {iconShape(icon)}
    </svg>
  );
}
