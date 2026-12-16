import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { PixelColoringApp } from './PixelColoringApp';
import './styles.css';

/**
 * 非 Phaser 游戏：在共享的游戏容器里挂载独立的 React root。
 * 像素涂色是放松向的一笔画画，没有计时与失败，因此不实现 pause / resume，
 * 工具栏也不会显示暂停按钮。
 */
export class PixelColoringGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(PixelColoringApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
