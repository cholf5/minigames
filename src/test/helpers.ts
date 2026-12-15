import type { GameMetadata, GameModule } from '../core/GameModule';
import type { StorageLike } from '../core/Storage';

export class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
}

export function makeMetadata(id: string, overrides: Partial<GameMetadata> = {}): GameMetadata {
  return {
    id,
    name: `Game ${id}`,
    description: `Description for ${id}`,
    category: ['arcade'],
    thumbnail: '/cover.svg',
    controls: ['Test control'],
    ...overrides,
  };
}

export interface FakeModuleOptions {
  pausable?: boolean;
  mountError?: Error;
  unmountError?: Error;
  asyncMount?: () => Promise<void>;
}

export function createFakeModule(
  name: string,
  log: string[],
  options: FakeModuleOptions = {},
): GameModule {
  const module: GameModule = {
    mount: async () => {
      log.push(`${name}:mount`);
      if (options.asyncMount) await options.asyncMount();
      if (options.mountError) throw options.mountError;
    },
    unmount: async () => {
      log.push(`${name}:unmount`);
      if (options.unmountError) throw options.unmountError;
    },
  };
  if (options.pausable !== false) {
    module.pause = () => {
      log.push(`${name}:pause`);
    };
    module.resume = () => {
      log.push(`${name}:resume`);
    };
  }
  return module;
}

export function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
