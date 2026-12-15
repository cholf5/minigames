import { Link } from 'react-router-dom';
import type { GameMetadata } from '../core/GameModule';
import { CategoryTags } from './CategoryTags';
import { FavoriteButton } from './FavoriteButton';
import { GameCover } from './GameCover';
import { IconArrowRight } from './icons';

interface GameCardProps {
  game: GameMetadata;
  variant?: 'default' | 'featured';
  favorite?: boolean;
  onToggleFavorite?: (gameId: string) => void;
}

export function GameCard({
  game,
  variant = 'default',
  favorite = false,
  onToggleFavorite,
}: GameCardProps) {
  const favoriteButton = onToggleFavorite ? (
    <FavoriteButton
      gameName={game.name}
      active={favorite}
      onToggle={() => onToggleFavorite(game.id)}
      className="absolute right-3 top-3 z-10"
    />
  ) : null;

  if (variant === 'featured') {
    return (
      <div className="group relative overflow-hidden rounded-2xl border border-border bg-surface shadow-lg transition-all duration-200 hover:-translate-y-1 hover:border-accent/60 hover:shadow-[0_24px_50px_-18px_rgba(139,92,246,0.55)]">
        <Link to={`/games/${game.id}`} className="block rounded-2xl outline-none">
          <div className="relative aspect-[16/9] overflow-hidden bg-[#0b1220]">
            <GameCover
              game={game}
              eager
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#050810] via-[#050810]/45 to-transparent" />
            <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-accent/90 px-3 py-1 text-xs font-semibold text-white shadow-lg">
              推荐
            </span>
            <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xl font-bold text-white sm:text-2xl">{game.name}</h3>
                <CategoryTags categories={game.category} tone="onImage" />
              </div>
              <p className="mt-1.5 line-clamp-2 text-sm text-slate-300">{game.description}</p>
              <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-white/90 transition-colors group-hover:text-emerald-300">
                立即开玩
                <IconArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </div>
        </Link>
        {favoriteButton}
      </div>
    );
  }

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_20px_40px_-18px_rgba(139,92,246,0.5)]">
      <Link
        to={`/games/${game.id}`}
        className="flex flex-1 flex-col rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <div className="relative aspect-video overflow-hidden bg-[#0b1220]">
          <GameCover
            game={game}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
          <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100">
            开始游戏 →
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <h3 className="text-lg font-bold text-fg transition-colors group-hover:text-accent">
            {game.name}
          </h3>
          <CategoryTags categories={game.category} />
          <p className="line-clamp-2 text-sm leading-relaxed text-muted">{game.description}</p>
        </div>
      </Link>
      {favoriteButton}
    </div>
  );
}
