import { Outlet } from 'react-router-dom';
import { AchievementToasts } from '../../components/AchievementToasts';
import { ThemeProvider } from '../theme';

/** Shared page shell: theme provider, background color and soft ambient glow behind every route. */
export function AppLayout() {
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
