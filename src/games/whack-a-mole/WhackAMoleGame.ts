import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { WhackAMoleApp } from './WhackAMoleApp';

export interface PauseController {
  isPaused(): boolean;
  subscribe(listener: (paused: boolean) => void): () => void;
}

/**
 * Non-Phaser game: mounts an isolated React root inside the shared game container and
 * exposes pause/resume state to the React tree so the round clock, scheduled spawns and
 * active moles freeze together while input is locked.
 */
export class WhackAMoleGame implements GameModule {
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
    root.render(createElement(WhackAMoleApp, { controller: this.controller }));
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
