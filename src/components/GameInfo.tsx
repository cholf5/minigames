import type { GameMetadata } from '../core/GameModule';
import { CategoryTags } from './CategoryTags';
import { FavoriteButton } from './FavoriteButton';
import { IconShare } from './icons';

interface GameInfoProps {
  metadata: GameMetadata;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  /** Opens the challenge share-card dialog for this game. */
  onShare?: () => void;
}

export function GameInfo({ metadata, favorite = false, onToggleFavorite, onShare }: GameInfoProps) {
  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-xl font-bold text-fg">{metadata.name}</h2>
          {onToggleFavorite && (
            <FavoriteButton
              gameName={metadata.name}
              active={favorite}
              onToggle={onToggleFavorite}
              variant="labeled"
            />
          )}
        </div>
        <CategoryTags categories={metadata.category} className="mt-2" />
        <p className="mt-3 text-sm leading-relaxed text-muted">{metadata.description}</p>
      </div>

      {onShare && (
        <div>
          <button
            type="button"
            onClick={onShare}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm font-semibold text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <IconShare className="h-4 w-4" />
            生成挑战卡
          </button>
          <p className="mt-2 text-center text-xs leading-relaxed text-muted">
            把游戏封面与专属成就保存为分享图。
          </p>
        </div>
      )}

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">操作说明</h3>
        <ul className="mt-3 space-y-2.5">
          {metadata.controls.map((control) => (
            <li key={control} className="flex gap-2.5 text-sm leading-relaxed text-fg/90">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span>{control}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-xl border border-border bg-surface/60 p-3.5 text-xs leading-relaxed text-muted">
        进度与最高分会保存在当前浏览器中。切换到其他标签页时，支持暂停的游戏会自动暂停。
      </div>
    </div>
  );
}
