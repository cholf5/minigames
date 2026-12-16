/**
 * Browser-only export helpers: canvas → PNG blob, file download, cover loading and the
 * Web Share API. None of these run at import time, so importing the module in Node is safe.
 */

interface ShareCapableNavigator {
  canShare?: (data?: { files?: File[] }) => boolean;
  share?: (data?: { files?: File[]; text?: string; title?: string }) => Promise<void>;
}

function shareNavigator(): (Navigator & ShareCapableNavigator) | null {
  if (typeof navigator === 'undefined') return null;
  return navigator as Navigator & ShareCapableNavigator;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== 'function') {
      reject(new Error('当前浏览器不支持导出图片'));
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('图片生成失败'));
      }, 'image/png');
    } catch (error) {
      reject(error instanceof Error ? error : new Error('图片生成失败'));
    }
  });
}

/** Triggers a browser download for a blob. Returns false when no DOM is available. */
export function downloadBlob(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke after the download has been handed to the browser to avoid leaking blob URLs.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** True when the browser's Web Share API accepts PNG files. */
export function canShareFile(file: File): boolean {
  const nav = shareNavigator();
  if (!nav || typeof nav.canShare !== 'function' || typeof nav.share !== 'function') return false;
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'failed';

function isCancel(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || error.name === 'NotAllowedError';
}

/** Opens the system share sheet with a PNG file. Cancelling is treated as a normal outcome. */
export async function shareFile(file: File, text: string): Promise<ShareOutcome> {
  const nav = shareNavigator();
  if (!nav || typeof nav.share !== 'function' || !canShareFile(file)) return 'unsupported';
  try {
    await nav.share({ files: [file], text, title: 'Mini Games Collection' });
    return 'shared';
  } catch (error) {
    return isCancel(error) ? 'cancelled' : 'failed';
  }
}

/**
 * Loads a cover image (original SVG) for canvas drawing. Resolves `null` on failure or
 * timeout so the renderer can fall back to the original brand placeholder.
 */
export function loadCoverImage(src: string, timeoutMs = 4000): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || typeof src !== 'string' || src.length === 0) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    image.decoding = 'async';
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = src;
  });
}
