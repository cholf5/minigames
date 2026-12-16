import { useCallback, useEffect, useRef, useState } from 'react';
import { achievements } from '../core/Achievements';
import type { AchievementDefinition } from '../core/achievements/types';
import { AchievementIcon } from './AchievementIcon';
import { IconX } from './icons';

const TOAST_DURATION_MS = 4000;
const MAX_VISIBLE_TOASTS = 4;

interface ToastItem {
  key: number;
  achievement: AchievementDefinition;
}

/** Global overlay that shows a toast whenever an achievement unlocks. */
export function AchievementToasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef(new Map<number, number>());
  const nextKeyRef = useRef(1);
  const clearTimer = useCallback((key: number) => {
    const timer = timersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(key);
    }
  }, []);

  const dismiss = useCallback(
    (key: number) => {
      clearTimer(key);
      setItems((current) => current.filter((item) => item.key !== key));
    },
    [clearTimer],
  );

  useEffect(() => {
    const timers = timersRef.current;
    const unsubscribe = achievements.subscribeNotifications((notification) => {
      if (notification.type === 'cleared') {
        for (const timer of timers.values()) window.clearTimeout(timer);
        timers.clear();
        setItems([]);
        return;
      }
      const key = nextKeyRef.current;
      nextKeyRef.current += 1;
      setItems((current) => {
        const next = [...current, { key, achievement: notification.achievement }];
        while (next.length > MAX_VISIBLE_TOASTS) {
          const removed = next.shift();
          if (removed) {
            const timer = timers.get(removed.key);
            if (timer !== undefined) {
              window.clearTimeout(timer);
              timers.delete(removed.key);
            }
          }
        }
        return next;
      });
      const timer = window.setTimeout(() => {
        timers.delete(key);
        setItems((current) => current.filter((item) => item.key !== key));
      }, TOAST_DURATION_MS);
      timers.set(key, timer);
    });
    return () => {
      unsubscribe();
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      // Layout lives in .achievement-toasts: phones and touch tablets dock under the sticky
      // header, pointer devices use the bottom-right corner above the safe area.
      className="achievement-toasts"
    >
      {items.map((item) => (
        <div
          key={item.key}
          className="achievement-toast pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-accent/45 bg-bg-soft/95 p-3 text-fg shadow-2xl shadow-black/25 backdrop-blur-xl"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-md shadow-accent/30">
            <AchievementIcon icon={item.achievement.icon} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
              成就解锁
            </p>
            <p className="mt-0.5 truncate text-sm font-bold text-fg">{item.achievement.name}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {item.achievement.description}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismiss(item.key)}
            aria-label={`关闭成就提示：${item.achievement.name}`}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
