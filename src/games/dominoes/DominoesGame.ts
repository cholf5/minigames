import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { DominoesApp } from './DominoesApp';
import './styles.css';

/**
 * 多米诺接龙：回合制人机对战，不需要平台暂停。挂载独立的 React root，
 * 卸载时释放 root 与宿主节点；组件内的 AI 定时器与提示定时器都由 React 生命周期回收。
 */
export class DominoesGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(DominoesApp));
  }

  unmount(): void {
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
