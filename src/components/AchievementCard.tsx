import type { AchievementDefinition, AchievementProgress } from '../core/achievements/types';
import { AchievementIcon } from './AchievementIcon';
import { IconCheck, IconLock } from './icons';

export function formatUnlockTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

interface AchievementCardProps {
  achievement: AchievementDefinition;
  unlockedAt: number | undefined;
  progress: AchievementProgress | undefined;
  /** Registered game name for game milestones. */
  gameName?: string;
  /** Show countable progress bar (platform achievements). */
  showProgress: boolean;
}

export function AchievementCard({
  achievement,
  unlockedAt,
  progress,
  gameName,
  showProgress,
}: AchievementCardProps) {
  const unlocked = unlockedAt !== undefined;
  const target = progress?.target ?? achievement.target ?? 1;
  const current = unlocked ? target : Math.min(progress?.current ?? 0, target);
  const percent = target > 0 ? Math.round((current / target) * 100) : 0;

  return (
    <article
      className={`flex h-full flex-col rounded-2xl border p-4 transition-colors ${
        unlocked
          ? 'border-accent/45 bg-surface shadow-lg shadow-accent/10'
          : 'border-border bg-surface/60'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${
            unlocked
              ? 'bg-gradient-to-br from-accent to-accent-2 text-white shadow-md shadow-accent/30'
              : 'bg-surface-2 text-muted/70 ring-1 ring-border'
          }`}
        >
          <AchievementIcon icon={achievement.icon} className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h3
            className={`truncate text-sm font-bold sm:text-base ${
              unlocked ? 'text-fg' : 'text-muted'
            }`}
          >
            {achievement.name}
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted">
            {achievement.group === 'platform' ? '平台成就' : (gameName ?? '游戏里程碑')}
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${
            unlocked ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted ring-1 ring-border'
          }`}
        >
          {unlocked ? <IconCheck className="h-3 w-3" /> : <IconLock className="h-3 w-3" />}
          {unlocked ? '已解锁' : '未解锁'}
        </span>
      </div>

      <p
        className={`mt-3 flex-1 text-sm leading-relaxed ${unlocked ? 'text-fg/85' : 'text-muted'}`}
      >
        {achievement.description}
      </p>

      <div className="mt-4">
        {showProgress ? (
          <div>
            <div className="flex items-center justify-between text-xs text-muted">
              <span>进度</span>
              <span className="font-semibold tabular-nums text-fg/80">
                {current}/{target}
              </span>
            </div>
            <div
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2 ring-1 ring-border"
              role="progressbar"
              aria-label={`${achievement.name} 进度`}
              aria-valuemin={0}
              aria-valuemax={target}
              aria-valuenow={current}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${
                  unlocked ? 'bg-gradient-to-r from-accent to-accent-2' : 'bg-accent/70'
                }`}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted">
            {unlocked && unlockedAt !== undefined
              ? `解锁于 ${formatUnlockTime(unlockedAt)}`
              : '完成对应游戏里程碑即可解锁'}
          </p>
        )}
        {showProgress && unlocked && unlockedAt !== undefined && (
          <p className="mt-2 text-xs text-muted">解锁于 {formatUnlockTime(unlockedAt)}</p>
        )}
      </div>
    </article>
  );
}
