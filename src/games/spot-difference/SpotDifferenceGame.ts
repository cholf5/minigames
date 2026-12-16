import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { SpotDifferenceApp } from './SpotDifferenceApp';
import './styles.css';

/** 把平台暂停状态传给 React 树，让计时、标记与点击一起冻结。 */
export interface PauseController {
  isPaused(): boolean;
  subscribe(listener: (paused: boolean) => void): () => void;
}

/**
 * 非 Phaser 游戏：在共享 game 容器里挂一个独立的 React root。
 * 暂停时冻结计时、锁定场景点击，并显示遮罩。
 */
export class SpotDifferenceGame implements GameModule {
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
    root.render(createElement(SpotDifferenceApp, { controller: this.controller }));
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
