import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { PegSolitaireApp } from './PegSolitaireApp';
import './styles.css';

export interface PauseController {
  isPaused(): boolean;
  subscribe(listener: (paused: boolean) => void): () => void;
}

/**
 * 独立钻石棋：非 Phaser 益智游戏，在隔离的 React root 中挂载，并把平台的暂停状态传给组件，
 * 让计时器、输入与跳子动画一起冻结。卸载时 React root 清理全部定时器、监听器与宿主节点。
 */
export class PegSolitaireGame implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;
  private paused = false;
  private readonly listeners = new Set<(paused: boolean) => void>();
  private readonly controller: PauseController = {
    isPaused: () => this.paused,
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    },
  };

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(PegSolitaireApp, { controller: this.controller }));
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    for (const listener of this.listeners) listener(true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    for (const listener of this.listeners) listener(false);
  }

  unmount(): void {
    this.listeners.clear();
    this.paused = false;
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
