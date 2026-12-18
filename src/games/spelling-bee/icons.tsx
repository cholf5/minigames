import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function baseProps(props: IconProps): IconProps {
  return {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: false,
    ...props,
  };
}

/** 原始蜜蜂与蜂巢徽标：六边形巢房 + 一只简笔小蜜蜂。 */
export function IconBeeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <path
        d="M24 3.5 41.3 13.5v21L24 44.5 6.7 34.5v-21z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M24 9.4 36.6 16.7v14.6L24 38.6 11.4 31.3V16.7z"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <ellipse
        cx="18.6"
        cy="18.4"
        rx="4.2"
        ry="6"
        transform="rotate(-32 18.6 18.4)"
        fill="currentColor"
        fillOpacity="0.45"
      />
      <ellipse
        cx="29.4"
        cy="18.4"
        rx="4.2"
        ry="6"
        transform="rotate(32 29.4 18.4)"
        fill="currentColor"
        fillOpacity="0.45"
      />
      <ellipse cx="24" cy="25.6" rx="5.6" ry="8.4" fill="currentColor" />
      <path
        d="M19.6 23.6h8.8M19.4 27.6h9.2M21 31.2h6"
        stroke="var(--sb-mark-stripe, #2a1806)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="24" cy="15.4" r="3.5" fill="currentColor" />
      <path
        d="M22.6 12.2 21.4 9.4M25.4 12.2l1.2-2.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconChevron(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function IconBackspace(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M20 6H9.5L4 12l5.5 6H20a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1Z" />
      <path d="m12.5 9.5 5 5m0-5-5 5" />
    </svg>
  );
}

export function IconClear(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m9 9 6 6m0-6-6 6" />
    </svg>
  );
}

export function IconShuffle(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4 7h2.8c4.6 0 5.8 10 10.6 10H20" />
      <path d="M4 17h2.8c1.7 0 2.9-1.4 4-3.2M20 7h-2.6c-1.7 0-2.9 1.4-4 3.2" />
      <path d="m17.6 4.2 2.6 2.8-2.6 2.8M17.6 14.2l2.6 2.8-2.6 2.8" />
    </svg>
  );
}

export function IconHint(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.8 10.6c.5.4.8 1 .8 1.6V16h6v-.8c0-.6.3-1.2.8-1.6A6 6 0 0 0 12 3Z" />
    </svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function IconLock(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

export function IconNext(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5 12h13M13 6.5 18.5 12 13 17.5" />
    </svg>
  );
}

export function IconClose(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export function IconTrophy(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5.5a2 2 0 0 0 0 4H8M16 6h2.5a2 2 0 0 1 0 4H16M12 13v4M8.5 20h7M10 17h4" />
    </svg>
  );
}
