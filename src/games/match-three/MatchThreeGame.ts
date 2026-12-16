import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { MatchThreeApp } from './MatchThreeApp';
import './styles.css';

/**
 * 非 Phaser 游戏：在独立 React root 中挂载。
 * 回合是步数制而不是计时制，因此不实现 pause / resume，工具栏不会出现暂停按钮。
 */
export class MatchThreeGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(MatchThreeApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
