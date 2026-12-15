import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import packageJson from '../../package.json';
import { useTheme, type ThemePreference } from '../app/theme';
import { achievements } from '../core/Achievements';
import { favorites } from '../core/Favorites';
import { recentPlays } from '../core/RecentPlays';
import { settings } from '../core/Settings';
import { sound } from '../core/Sound';
import { storage } from '../core/Storage';
import {
  IconAlert,
  IconCheck,
  IconMonitor,
  IconMoon,
  IconSettings,
  IconSun,
  IconTrash,
  IconVolume,
  IconVolumeOff,
  IconX,
} from './icons';

interface SettingsDialogProps {
  onClose: () => void;
  /** Called after all local data has been cleared so pages can refresh their state. */
  onDataCleared?: () => void;
}

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  icon: typeof IconSun;
}[] = [
  { value: 'system', label: '跟随系统', icon: IconMonitor },
  { value: 'light', label: '浅色', icon: IconSun },
  { value: 'dark', label: '深色', icon: IconMoon },
];

function SectionTitle({ id, children }: { id: string; children: string }) {
  return (
    <h3 id={id} className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
      {children}
    </h3>
  );
}

export function SettingsDialog({ onClose, onDataCleared }: SettingsDialogProps) {
  const { preference, theme, setPreference, resetTheme } = useTheme();
  const appSettings = useSyncExternalStore(settings.subscribe, settings.getSnapshot);
  const soundEnabled = appSettings.soundEnabled;
  const volumePercent = Math.round(Math.min(1, Math.max(0, appSettings.volume)) * 100);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearMessage, setClearMessage] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActive?.focus();
    };
  }, [onClose]);

  const handleClearData = () => {
    const removed = storage.clearAll();
    favorites.clear();
    recentPlays.clear();
    achievements.reset();
    settings.reset();
    resetTheme();
    setConfirmingClear(false);
    setClearMessage(
      removed > 0
        ? `已清除本地数据（共 ${removed} 项），设置已恢复默认。`
        : '已清除本地数据，设置已恢复默认。',
    );
    onDataCleared?.();
  };

  const handleToggleSound = () => {
    const next = settings.setSoundEnabled(!soundEnabled);
    if (next.soundEnabled) sound.play('select');
  };

  const handleVolumeChange = (percent: number) => {
    if (!Number.isFinite(percent)) return;
    const next = settings.setVolume(percent / 100);
    if (next.soundEnabled && next.volume > 0) sound.play('select');
  };

  const themeHint =
    preference === 'system' ? `跟随系统，当前为${theme === 'dark' ? '深色' : '浅色'}` : null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭设置"
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-bg-soft shadow-2xl outline-none sm:max-w-lg sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/15 text-accent">
              <IconSettings className="h-4 w-4" />
            </span>
            <h2 id="settings-title" className="text-base font-bold text-fg">
              设置
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            title="关闭"
            className="grid h-10 w-10 place-items-center rounded-xl text-muted transition-colors hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <IconX className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="space-y-6 overflow-y-auto p-4 sm:p-5">
          {/* Theme */}
          <section aria-labelledby="settings-theme-title">
            <SectionTitle id="settings-theme-title">外观</SectionTitle>
            <div className="mt-3" role="group" aria-label="主题">
              <div className="grid grid-cols-3 gap-2">
                {THEME_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const active = preference === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPreference(option.value)}
                      className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active
                          ? 'border-accent bg-accent/15 text-accent'
                          : 'border-border bg-surface text-muted hover:border-accent/40 hover:text-fg'
                      }`}
                    >
                      <Icon className="h-4.5 w-4.5" />
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-muted" role="status">
                {themeHint ?? `当前主题：${theme === 'dark' ? '深色' : '浅色'}`}
              </p>
            </div>
          </section>

          {/* Sound */}
          <section aria-labelledby="settings-sound-title">
            <SectionTitle id="settings-sound-title">音效</SectionTitle>
            <div className="mt-3 space-y-4 rounded-xl border border-border bg-surface/60 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors ${
                      soundEnabled ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted'
                    }`}
                  >
                    {soundEnabled ? (
                      <IconVolume className="h-4 w-4" />
                    ) : (
                      <IconVolumeOff className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p id="settings-sound-toggle-label" className="text-sm font-medium text-fg">
                      游戏音效
                    </p>
                    <p id="settings-sound-toggle-hint" className="text-xs text-muted">
                      游戏与界面提示音
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={soundEnabled}
                  aria-labelledby="settings-sound-toggle-label"
                  aria-describedby="settings-sound-toggle-hint"
                  onClick={handleToggleSound}
                  className={`inline-flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-soft ${
                    soundEnabled ? 'border-accent bg-accent' : 'border-border bg-surface-2'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                      soundEnabled ? 'translate-x-5 bg-white' : 'translate-x-0 bg-muted'
                    }`}
                  />
                </button>
              </div>

              <div className={soundEnabled ? '' : 'opacity-60'}>
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="settings-volume"
                    className={`text-sm font-medium ${soundEnabled ? 'text-fg' : 'text-muted'}`}
                  >
                    音量
                  </label>
                  <span className="text-xs font-medium tabular-nums text-muted" aria-hidden="true">
                    {volumePercent}%
                  </span>
                </div>
                <input
                  id="settings-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={volumePercent}
                  disabled={!soundEnabled}
                  aria-label="音量"
                  aria-valuetext={`${volumePercent}%`}
                  onChange={(event) => handleVolumeChange(Number(event.target.value))}
                  className="mt-2 h-6 w-full cursor-pointer accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-soft disabled:cursor-not-allowed"
                />
                <p className="mt-1 text-xs text-muted" role="status">
                  {soundEnabled
                    ? '拖动滑条可试听当前音量。'
                    : '音效已关闭，开启后可调节音量并试听。'}
                </p>
              </div>
            </div>
          </section>

          {/* Local data */}
          <section aria-labelledby="settings-data-title">
            <SectionTitle id="settings-data-title">本地数据</SectionTitle>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              收藏、设置、最近游玩、成就以及各游戏的最高分与进度都只保存在当前浏览器中。
            </p>

            {confirmingClear ? (
              <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <p className="flex items-start gap-2 text-sm font-medium text-fg">
                  <IconAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                  确定要清除本地数据吗？
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  将删除收藏、最近游玩、设置、成就进度以及所有游戏的最高分和进度，且无法恢复。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleClearData}
                    className="inline-flex h-10 items-center rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                  >
                    确认清除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(false)}
                    className="inline-flex h-10 items-center rounded-xl border border-border bg-surface px-4 text-sm font-medium text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmingClear(true);
                  setClearMessage(null);
                }}
                className="mt-3 inline-flex h-10 items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/5 px-4 text-sm font-medium text-rose-500 transition-colors hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <IconTrash className="h-4 w-4" />
                清除本地数据
              </button>
            )}

            {clearMessage && (
              <p
                className="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
                role="status"
              >
                <IconCheck className="h-4 w-4 shrink-0" />
                {clearMessage}
              </p>
            )}
          </section>

          {/* About */}
          <section aria-labelledby="settings-about-title">
            <SectionTitle id="settings-about-title">关于</SectionTitle>
            <dl className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface/60 px-3.5 text-sm">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">项目</dt>
                <dd className="font-medium text-fg">Mini Games Collection</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">版本</dt>
                <dd className="font-medium text-fg">v{packageJson.version}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">许可证</dt>
                <dd className="font-medium text-fg">MIT</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted">仓库</dt>
                <dd>
                  <a
                    href="https://github.com/cholf5/minigames"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-accent underline-offset-2 hover:underline"
                  >
                    cholf5/minigames
                  </a>
                </dd>
              </div>
            </dl>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              开源 HTML5 小游戏合集，纯静态前端、无需登录与安装，不依赖远程服务。源码托管于 GitHub
              仓库 cholf5/minigames（当前为私有仓库，仅项目成员可见）。
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
