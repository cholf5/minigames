import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { WaterSortApp } from './WaterSortApp';
import './styles.css';

/**
 * 非 Phaser 游戏：在共享的 game 容器里挂一个独立的 React root。
 * 玩法是回合制的，没有计时器，因此不实现 pause / resume（工具栏不显示暂停）。
 */
export class WaterSortGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(WaterSortApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
