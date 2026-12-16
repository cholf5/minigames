import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { ChessApp } from './ChessApp';
import './styles.css';

/**
 * 国际象棋：回合制游戏，不需要平台暂停。挂载独立的 React root，
 * 卸载时释放 root、AI worker 与宿主节点；组件内的定时器均由 React 生命周期回收。
 */
export class ChessGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(ChessApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
