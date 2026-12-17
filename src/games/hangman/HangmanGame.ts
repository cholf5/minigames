import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { HangmanApp } from './HangmanApp';
import './styles.css';

/**
 * 猜词救援：回合制猜词，没有计时与实时循环，因此不实现 pause / resume，
 * 工具栏也不会显示暂停按钮。在独立的 React root 中挂载，卸载时释放 root 与宿主节点；
 * 组件内的键盘监听器与样式动画都由 React 生命周期回收。
 */
export class HangmanGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(HangmanApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
