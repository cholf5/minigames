import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { AchievementToasts } from '../../components/AchievementToasts';
import { sound } from '../../core/Sound';
import { ThemeProvider } from '../theme';

/**
 * Unlocks Web Audio on the first user gesture (pointerdown / keydown) so the AudioContext is
 * created/resumed inside a valid activation and respects browser autoplay policies. The
 * listeners are removed right after the first gesture and again on unmount.
 */
function useSoundUnlock(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    const unlock = () => {
      if (!active) return;
      active = false;
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      sound.unlock();
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
    return () => {
      active = false;
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, []);
}

/** Shared page shell: theme provider, background color and soft ambient glow behind every route. */
export function AppLayout() {
  useSoundUnlock();
  return (
    <ThemeProvider>
      <div className="relative isolate min-h-dvh overflow-x-clip bg-bg text-fg">
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <div className="absolute -top-36 left-1/2 h-[440px] w-[760px] -translate-x-1/2 rounded-full bg-accent/20 blur-[120px]" />
          <div className="absolute left-[-6rem] top-1/3 h-72 w-72 rounded-full bg-accent-2/10 blur-[100px]" />
          <div className="absolute bottom-0 right-0 h-80 w-80 rounded-full bg-fuchsia-500/10 blur-[110px]" />
        </div>
        <Outlet />
        <AchievementToasts />
      </div>
    </ThemeProvider>
  );
}
