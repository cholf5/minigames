import { useState } from 'react';
import defaultCover from '../assets/default-cover.svg';
import type { GameMetadata } from '../core/GameModule';

interface GameCoverProps {
  game: Pick<GameMetadata, 'name' | 'thumbnail'>;
  className?: string;
  eager?: boolean;
}

/** Cover image with a shared placeholder fallback for missing or broken thumbnails. */
export function GameCover({ game, className = '', eager = false }: GameCoverProps) {
  const initial = game.thumbnail || defaultCover;
  const [src, setSrc] = useState(initial);

  return (
    <img
      src={src}
      alt={`${game.name} 封面`}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onError={() => {
        if (src !== defaultCover) setSrc(defaultCover);
      }}
    />
  );
}
