/** Fullscreen helpers with fallbacks for browsers that only expose the webkit-prefixed API. */

export type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};

export type WebkitElement = Element & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

/** Returns the element currently in fullscreen mode, if any. */
export function getFullscreenElement(doc: Document): Element | null {
  const d = doc as WebkitDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}

/** True when the document supports entering fullscreen (standard or webkit-prefixed). */
export function isFullscreenAvailable(doc: Document): boolean {
  const d = doc as WebkitDocument;
  return Boolean(d.fullscreenEnabled ?? d.webkitFullscreenEnabled);
}

/** Enters fullscreen on `element`, preferring the standard API and falling back to webkit. */
export async function enterFullscreen(element: Element): Promise<void> {
  const el = element as WebkitElement;
  if (typeof el.requestFullscreen === 'function') {
    await el.requestFullscreen();
    return;
  }
  if (typeof el.webkitRequestFullscreen === 'function') {
    await el.webkitRequestFullscreen();
    return;
  }
  throw new Error('Fullscreen API is not available');
}

/** Exits fullscreen using the standard API, falling back to webkit. */
export async function exitFullscreen(doc: Document): Promise<void> {
  const d = doc as WebkitDocument;
  if (typeof d.exitFullscreen === 'function') {
    await d.exitFullscreen();
    return;
  }
  if (typeof d.webkitExitFullscreen === 'function') {
    await d.webkitExitFullscreen();
  }
}

/**
 * Best-effort cleanup used when navigating away from a fullscreen page. Synchronous throws and
 * rejected promises are both swallowed.
 */
export function exitFullscreenIfNeeded(page: Element | null, doc: Document): void {
  if (!page || getFullscreenElement(doc) !== page) return;
  try {
    const result = exitFullscreen(doc);
    if (result && typeof result.catch === 'function') result.catch(() => undefined);
  } catch {
    // Leaving fullscreen is best effort during page teardown.
  }
}
