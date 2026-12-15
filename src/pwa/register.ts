import { SERVICE_WORKER_FILE } from './precache';

function normalizeBase(baseUrl: string): string {
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

/** URL of the generated service worker, resolved under the Vite base path. */
export function getServiceWorkerUrl(baseUrl: string): string {
  return `${normalizeBase(baseUrl)}${SERVICE_WORKER_FILE}`;
}

/** Scope covering the whole app under the Vite base path. */
export function getServiceWorkerScope(baseUrl: string): string {
  return normalizeBase(baseUrl);
}

export interface RegisterServiceWorkerOptions {
  /** Defaults to `import.meta.env.PROD` (never registers during `vite dev`). */
  enabled?: boolean;
  /** Defaults to `import.meta.env.BASE_URL`. */
  baseUrl?: string;
  /** Defaults to `navigator.serviceWorker` when available. */
  container?: ServiceWorkerContainer | null;
  /** Defaults to reloading the page (only used when a new worker replaces an existing one). */
  reload?: () => void;
}

/**
 * Registers the PWA service worker in production builds. All failures degrade silently so the
 * app keeps working even in browsers or contexts without service worker support.
 * When an already-controlled page is taken over by a new worker version, the page is reloaded
 * once so it runs the freshly deployed bundles; first-time installs are not reloaded.
 */
export async function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): Promise<ServiceWorkerRegistration | null> {
  const enabled = options.enabled ?? import.meta.env.PROD;
  if (!enabled) return null;

  const container =
    options.container !== undefined
      ? options.container
      : typeof navigator !== 'undefined'
        ? navigator.serviceWorker
        : undefined;
  if (!container || typeof container.register !== 'function') return null;

  const baseUrl = options.baseUrl ?? import.meta.env.BASE_URL;
  const hadController = Boolean(container.controller);

  if (hadController && typeof container.addEventListener === 'function') {
    let reloaded = false;
    const onControllerChange = () => {
      if (reloaded) return;
      reloaded = true;
      container.removeEventListener?.('controllerchange', onControllerChange);
      if (options.reload) {
        options.reload();
      } else if (typeof window !== 'undefined') {
        window.location.reload();
      }
    };
    container.addEventListener('controllerchange', onControllerChange);
  }

  try {
    const registration = await container.register(getServiceWorkerUrl(baseUrl), {
      scope: getServiceWorkerScope(baseUrl),
      updateViaCache: 'none',
    });
    // Check for a new deployment on every load so long-lived installs update promptly.
    registration?.update?.().catch(() => undefined);
    return registration;
  } catch {
    return null;
  }
}
