import { Link } from 'react-router-dom';
import { IconArrowLeft } from '../components/icons';

export function NotFoundPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center shadow-xl">
        <p className="text-5xl font-extrabold tracking-tight text-accent">404</p>
        <h1 className="mt-3 text-xl font-bold text-fg">页面不存在</h1>
        <p className="mt-2 text-sm text-muted">你访问的页面可能已被移除，或者链接有误。</p>
        <Link
          to="/"
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          <IconArrowLeft className="h-4 w-4" />
          返回游戏大厅
        </Link>
      </div>
    </div>
  );
}
