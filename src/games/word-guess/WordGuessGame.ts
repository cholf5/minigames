import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { WordGuessApp } from './WordGuessApp';
import './styles.css';

/**
 * 猜词挑战：回合制游戏，不需要平台暂停。
 * 在独立的 React root 中挂载，卸载时释放 root 与宿主节点；
 * 组件内所有监听器 / 动画都由 React 生命周期回收。
 */
export class WordGuessGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(WordGuessApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
