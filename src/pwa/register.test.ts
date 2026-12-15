import { describe, expect, it, vi } from 'vitest';
import { getServiceWorkerScope, getServiceWorkerUrl, registerServiceWorker } from './register';

interface RegisterCall {
  url: string;
  options?: RegistrationOptions;
}

class FakeContainer {
  controller: ServiceWorker | null = null;
  registerCalls: RegisterCall[] = [];
  updateCalls = 0;
  listeners = new Map<string, Set<() => void>>();
  shouldFail = false;

  register = async (url: string, options?: RegistrationOptions) => {
    this.registerCalls.push({ url, options });
    if (this.shouldFail) throw new Error('registration blocked');
    const registration = {
      update: async () => {
        this.updateCalls += 1;
      },
    };
    return registration as unknown as ServiceWorkerRegistration;
  };

  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  asContainer(): ServiceWorkerContainer {
    return this as unknown as ServiceWorkerContainer;
  }
}

describe('service worker registration', () => {
  it('resolves the script URL and scope under any base path', () => {
    expect(getServiceWorkerUrl('/mini-games/')).toBe('/mini-games/sw.js');
    expect(getServiceWorkerScope('/mini-games/')).toBe('/mini-games/');
    expect(getServiceWorkerUrl('/mini-games')).toBe('/mini-games/sw.js');
    expect(getServiceWorkerScope('/mini-games')).toBe('/mini-games/');
    expect(getServiceWorkerUrl('/')).toBe('/sw.js');
    expect(getServiceWorkerScope('/')).toBe('/');
  });

  it('does nothing when disabled (dev mode)', async () => {
    const container = new FakeContainer();
    const result = await registerServiceWorker({
      enabled: false,
      baseUrl: '/mini-games/',
      container: container.asContainer(),
    });
    expect(result).toBeNull();
    expect(container.registerCalls).toHaveLength(0);
  });

  it('degrades safely when service workers are unavailable or registration fails', async () => {
    await expect(registerServiceWorker({ enabled: true, container: null })).resolves.toBeNull();

    const container = new FakeContainer();
    container.shouldFail = true;
    const result = await registerServiceWorker({
      enabled: true,
      baseUrl: '/mini-games/',
      container: container.asContainer(),
    });
    expect(result).toBeNull();
    expect(container.registerCalls).toHaveLength(1);
  });

  it('registers sw.js with the base scope and triggers an update check', async () => {
    const container = new FakeContainer();
    const registration = await registerServiceWorker({
      enabled: true,
      baseUrl: '/mini-games/',
      container: container.asContainer(),
      reload: vi.fn(),
    });
    expect(registration).not.toBeNull();
    expect(container.registerCalls).toEqual([
      {
        url: '/mini-games/sw.js',
        options: { scope: '/mini-games/', updateViaCache: 'none' },
      },
    ]);
    await Promise.resolve();
    expect(container.updateCalls).toBe(1);
  });

  it('reloads once when a new worker takes over an already-controlled page', async () => {
    const container = new FakeContainer();
    container.controller = {} as ServiceWorker;
    const reload = vi.fn();
    await registerServiceWorker({
      enabled: true,
      baseUrl: '/mini-games/',
      container: container.asContainer(),
      reload,
    });

    container.emit('controllerchange');
    container.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(container.listeners.get('controllerchange')?.size ?? 0).toBe(0);
  });

  it('does not reload on first install (page was not previously controlled)', async () => {
    const container = new FakeContainer();
    const reload = vi.fn();
    await registerServiceWorker({
      enabled: true,
      baseUrl: '/mini-games/',
      container: container.asContainer(),
      reload,
    });

    container.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });
});
