import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { BattleshipApp } from './BattleshipApp';
import './styles.css';

/**
 * 海战棋：回合制人机对战，在隔离的 React root 中挂载。
 * 回合制无需平台暂停；敌方还击的延迟定时器、键盘监听与 React 生命周期由组件管理，
 * 卸载时释放 React root 与宿主节点，组件 effect 清理全部定时器和 window 监听。
 */
export class BattleshipGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(BattleshipApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
