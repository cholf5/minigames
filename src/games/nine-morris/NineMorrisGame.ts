import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { NineMorrisApp } from './NineMorrisApp';
import './styles.css';

/**
 * 九子棋：回合制棋类，没有计时器，不需要平台暂停。挂载独立的 React root，
 * 卸载时释放 root 与宿主节点；组件内的 AI 延迟、音效与闪烁定时器都由
 * React 生命周期回收。
 */
export class NineMorrisGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(NineMorrisApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
