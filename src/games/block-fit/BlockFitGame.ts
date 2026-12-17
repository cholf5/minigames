import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { BlockFitApp } from './BlockFitApp';
import './styles.css';

export interface PauseController {
  isPaused(): boolean;
  subscribe(listener: (paused: boolean) => void): () => void;
}

/**
 * 非 Phaser 游戏：在共享游戏容器里挂载独立的 React root，
 * 并把平台的暂停 / 恢复状态传给 React 树，让计时和输入一起冻结。
 */
export class BlockFitGame implements GameModule {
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
    root.render(createElement(BlockFitApp, { controller: this.controller }));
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
