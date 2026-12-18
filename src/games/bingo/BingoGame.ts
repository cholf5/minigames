import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { BingoApp, type BingoPauseHandlers } from './BingoApp';
import './styles.css';

/**
 * 幸运宾果：React + 纯规则引擎。实现 pause/resume 以便平台工具栏与切后台自动暂停：
 * 暂停会冻结摇号倒计时、AI 标记、计时与玩家输入。卸载时释放 React root、宿主节点与全部定时器。
 */
export class BingoGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;
  private handlers: BingoPauseHandlers | null = null;
  private readonly registerHandlers = (handlers: BingoPauseHandlers): (() => void) => {
    this.handlers = handlers;
    return () => {
      if (this.handlers === handlers) this.handlers = null;
    };
  };

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(BingoApp, { registerPauseHandlers: this.registerHandlers }));
  }

  pause(): void {
    this.handlers?.pause();
  }

  resume(): void {
    this.handlers?.resume();
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    this.handlers = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
