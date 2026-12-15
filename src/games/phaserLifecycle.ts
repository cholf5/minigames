/**
 * Lifecycle helpers for Phaser games.
 *
 * Phaser 3's internal `VisibilityHandler` registers a `visibilitychange` listener on `document`
 * and overwrites `window.onblur` / `window.onfocus`, but `Phaser.Game.destroy()` does not remove
 * them. Phaser installs those globals asynchronously from `Game.start()` (after boot and texture
 * loading), so this helper captures listeners added during construction *and* during `start()`.
 * Without cleanup every mounted/unmounted Phaser game would leave one listener behind and keep
 * the destroyed game's event emitter reachable through the global handlers.
 */

export interface PhaserLifecycle {
  cleanup(): void;
}

interface CapturedListener {
  listener: EventListenerOrEventListenerObject;
  capture: boolean;
}

/**
 * Runs `create` (which constructs a `Phaser.Game`) while capturing the document-level
 * `visibilitychange` listener and the window focus/blur handlers Phaser installs — both during
 * construction and when its deferred `start()` runs. The returned `cleanup()` releases them and
 * is safe to call multiple times.
 */
export function createPhaserGame<T extends object>(
  doc: Document,
  win: Window,
  create: () => T,
): { game: T; cleanup: () => void } {
  let captured: CapturedListener[] = [];

  const originalAdd = doc.addEventListener;
  const hadOwnAdd = Object.prototype.hasOwnProperty.call(doc, 'addEventListener');
  let capturing = false;
  const patchedAdd: typeof doc.addEventListener = function (
    this: Document,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (capturing && type === 'visibilitychange' && listener) {
      const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      captured.push({ listener, capture });
    }
    return originalAdd.call(this, type, listener as EventListenerOrEventListenerObject, options);
  };

  const beginCapture = () => {
    if (capturing) return;
    capturing = true;
    doc.addEventListener = patchedAdd;
  };
  const endCapture = () => {
    if (!capturing) return;
    capturing = false;
    if (hadOwnAdd) doc.addEventListener = originalAdd;
    else Reflect.deleteProperty(doc, 'addEventListener');
  };

  const previousOnBlur = win.onblur;
  const previousOnFocus = win.onfocus;
  let installedOnBlur = previousOnBlur;
  let installedOnFocus = previousOnFocus;
  const recordWindowHandlers = () => {
    if (win.onblur !== previousOnBlur) installedOnBlur = win.onblur;
    if (win.onfocus !== previousOnFocus) installedOnFocus = win.onfocus;
  };
  const removeCaptured = () => {
    for (const entry of captured) {
      doc.removeEventListener('visibilitychange', entry.listener, entry.capture);
    }
    captured = [];
  };
  const restoreWindowHandlers = () => {
    if (win.onblur === installedOnBlur) win.onblur = previousOnBlur;
    if (win.onfocus === installedOnFocus) win.onfocus = previousOnFocus;
  };

  const release = () => {
    removeCaptured();
    restoreWindowHandlers();
  };

  let game: T;
  let cleaned = false;
  beginCapture();
  try {
    game = create();
  } catch (error) {
    endCapture();
    recordWindowHandlers();
    release();
    throw error;
  }
  endCapture();
  recordWindowHandlers();

  // Phaser finishes booting and calls `start()` asynchronously (after textures are ready);
  // VisibilityHandler is invoked from there. Intercept that call so its listener is captured.
  const target = game as unknown as { start?: (...args: unknown[]) => unknown };
  let originalStart: ((...args: unknown[]) => unknown) | null = null;
  let wrappedStart: ((...args: unknown[]) => unknown) | null = null;
  if (typeof target.start === 'function') {
    originalStart = target.start;
    wrappedStart = function (this: unknown, ...args: unknown[]) {
      beginCapture();
      try {
        return originalStart!.apply(this, args);
      } finally {
        endCapture();
        recordWindowHandlers();
        if (cleaned) release();
      }
    };
    target.start = wrappedStart;
  }

  return {
    game,
    cleanup() {
      if (cleaned) return;
      cleaned = true;
      release();
    },
  };
}

export interface PhaserDestroyable {
  scale?: { stopListeners?: () => void } | null;
  destroy(removeCanvas: boolean): void;
}

/**
 * Tears down a Phaser game from a game module's `unmount()`.
 *
 * `Phaser.Game.destroy()` only marks the game for destruction on the next frame. While that
 * frame is pending the game's ScaleManager would still react to `window.resize` or a queued
 * `fullscreenchange` (e.g. the auto-exit when leaving the game page from fullscreen) and resize
 * the WebGL framebuffer to the detached container's 0×0 size. Stopping the scale listeners first
 * prevents that; the visibility/focus cleanup runs immediately as well.
 */
export function destroyPhaserGame(
  game: PhaserDestroyable,
  cleanup: (() => void) | null | undefined,
): void {
  try {
    game.scale?.stopListeners?.();
  } catch {
    // Best effort: still destroy the game and clean up globals.
  }
  game.destroy(true);
  cleanup?.();
}
