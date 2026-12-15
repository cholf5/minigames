import { IconHeart } from './icons';

interface FavoriteButtonProps {
  gameName: string;
  active: boolean;
  onToggle: () => void;
  /** `icon` is an overlay button for cards; `labeled` shows text for the game info panel. */
  variant?: 'icon' | 'labeled';
  className?: string;
}

export function FavoriteButton({
  gameName,
  active,
  onToggle,
  variant = 'icon',
  className = '',
}: FavoriteButtonProps) {
  const label = active ? `取消收藏 ${gameName}` : `收藏 ${gameName}`;

  if (variant === 'labeled') {
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={active}
        aria-label={label}
        title={label}
        className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          active
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/15'
            : 'border-border bg-surface text-fg hover:bg-surface-2'
        } ${className}`}
      >
        <IconHeart filled={active} className="h-4 w-4" />
        {active ? '已收藏' : '收藏'}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`grid h-10 w-10 place-items-center rounded-full border backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        active
          ? 'border-rose-400/50 bg-black/60 text-rose-400 hover:bg-black/75'
          : 'border-white/25 bg-black/45 text-white hover:bg-black/70'
      } ${className}`}
    >
      <IconHeart filled={active} className="h-4.5 w-4.5" />
    </button>
  );
}
