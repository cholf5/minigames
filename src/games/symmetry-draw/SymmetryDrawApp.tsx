import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  ARTWORK_KEY,
  BRUSH_SIZES,
  BRUSH_SIZE_IDS,
  EXPORT_SIZE,
  MAX_CANVAS_STROKES,
  PALETTE,
  SETTINGS_KEY,
  STATS_KEY,
  SYMMETRY_MODES,
  SYMMETRY_MODE_IDS,
  appendStrokePoint,
  artworkScore,
  clearDocument,
  clientToBoard,
  commitStroke,
  createStroke,
  exportFilename,
  isBrushSizeId,
  isPaletteColor,
  isSymmetryModeId,
  planPersistence,
  recordClear,
  recordStroke,
  redoDocument,
  sanitizeArtwork,
  sanitizeSettings,
  sanitizeStats,
  stepBrushSize,
  stepMode,
  undoDocument,
  type BrushSizeId,
  type Point,
  type Stroke,
  type SymmetryDocument,
  type SymmetryModeId,
  type SymmetrySettings,
  type SymmetryStats,
  type ToolId,
} from './engine';
import {
  drawBoardBackground,
  drawGuides,
  drawStroke,
  renderArtwork,
  type ThemeName,
} from './renderer';

const store = storage.game('symmetry-draw');
const TOAST_MS = 1800;
const REVOKE_DELAY_MS = 1000;
const MAX_BACKING_PX = 1440;

interface InitialState {
  settings: SymmetrySettings;
  stats: SymmetryStats;
  doc: SymmetryDocument;
}

/** 挂载时读取并清洗设置、统计与上一次的画作；损坏数据会被回退或丢弃。 */
function loadInitialState(): InitialState {
  const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
  const stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
  const artwork = sanitizeArtwork(store.get<unknown>(ARTWORK_KEY, null));
  return {
    settings,
    stats,
    doc: { strokes: artwork.strokes, redo: [] },
  };
}

function readTheme(): ThemeName {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function scrollModeIntoView(container: HTMLElement | null, mode: SymmetryModeId): void {
  if (!container) return;
  const button = container.querySelector<HTMLElement>(`[data-mode="${mode}"]`);
  if (!button) return;
  const containerRect = container.getBoundingClientRect();
  const buttonRect = button.getBoundingClientRect();
  if (container.scrollWidth <= container.clientWidth) return;
  const target =
    container.scrollLeft +
    (buttonRect.left - containerRect.left) -
    (container.clientWidth - buttonRect.width) / 2;
  const max = Math.max(0, container.scrollWidth - container.clientWidth);
  container.scrollLeft = Math.min(max, Math.max(0, target));
}

interface PaintState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  layer: HTMLCanvasElement;
  layerCtx: CanvasRenderingContext2D;
  layerDirty: boolean;
  live: Stroke | null;
  points: Point[];
  activePointerId: number | null;
  rafId: number | null;
  cssSize: number;
  sizePx: number;
  revokeTimer: number | null;
  revokeUrl: string | null;
}

function ModeIcon({ mode }: { mode: SymmetryModeId }) {
  return (
    <svg
      className="sd-mode-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {mode === 'mirror-x' ? (
        <>
          <path d="M12 3v18" strokeDasharray="2 2.4" />
          <path d="M9 7 4.5 12 9 17V7ZM15 7l4.5 5L15 17V7Z" />
        </>
      ) : null}
      {mode === 'mirror-y' ? (
        <>
          <path d="M3 12h18" strokeDasharray="2 2.4" />
          <path d="M7 9 12 4.5 17 9H7ZM7 15l5 4.5 5-4.5H7Z" />
        </>
      ) : null}
      {mode === 'quad' ? (
        <>
          <rect x="4" y="4" width="6" height="6" rx="1.2" />
          <rect x="14" y="4" width="6" height="6" rx="1.2" />
          <rect x="4" y="14" width="6" height="6" rx="1.2" />
          <rect x="14" y="14" width="6" height="6" rx="1.2" />
        </>
      ) : null}
      {mode === 'snowflake' ? (
        <>
          <path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8" />
          <path d="m9.6 4.2 2.4 1.8 2.4-1.8M9.6 19.8l2.4-1.8 2.4 1.8" />
        </>
      ) : null}
      {mode === 'kaleido' ? (
        <>
          <circle cx="12" cy="12" r="8.2" />
          <path d="M12 3.8v16.4M3.8 12h16.4M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8" />
        </>
      ) : null}
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" />
      <path d="M10 11v5M14 11v5" />
    </svg>
  );
}

function ExportIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 4v11" />
      <path d="m8 8 4-4 4 4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

function EraserIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m4 15 7-7a2.4 2.4 0 0 1 3.4 0l4.6 4.6a2.4 2.4 0 0 1 0 3.4l-2 2H8l-4-3Z" />
      <path d="m10 21 8.5-8.5" />
    </svg>
  );
}

/** 对称画板：Canvas 2D 实时镜像绘画，支持 5 种对称模式、撤销 / 重做、橡皮、导出与自动保存。 */
export function SymmetryDrawApp() {
  const [boot] = useState<InitialState>(loadInitialState);
  const modelRef = useRef<InitialState>(boot);
  const [settings, setSettings] = useState<SymmetrySettings>(boot.settings);
  const [doc, setDoc] = useState<SymmetryDocument>(boot.doc);
  const [stats, setStats] = useState<SymmetryStats>(boot.stats);
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogOpenRef = useRef(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const themeRef = useRef<ThemeName>('dark');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modesRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const clearBtnRef = useRef<HTMLButtonElement | null>(null);
  const paintRef = useRef<PaintState | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, TOAST_MS);
  }, []);

  // -------------------------------------------------------------------------------------
  // Canvas 绘制（命令式，挂在 ref 上，不参与 React 渲染循环）
  // -------------------------------------------------------------------------------------

  const rebuildLayer = useCallback((state: PaintState) => {
    if (state.sizePx <= 0) return;
    renderArtwork(state.layerCtx, modelRef.current.doc.strokes, state.sizePx);
    state.layerDirty = false;
  }, []);

  const paintState = useCallback(
    (state: PaintState) => {
      if (state.sizePx <= 0) return;
      const ctx = state.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, state.sizePx, state.sizePx);
      ctx.restore();
      // 参考线画在最底层，被笔迹覆盖；不参与导出。
      drawGuides(ctx, state.sizePx, modelRef.current.settings.mode, themeRef.current);
      if (state.layerDirty) rebuildLayer(state);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(state.layer, 0, 0);
      ctx.restore();
      if (state.live) drawStroke(ctx, state.live, state.sizePx);
    },
    [rebuildLayer],
  );

  const schedulePaint = useCallback(() => {
    const state = paintRef.current;
    if (!state || state.rafId !== null) return;
    state.rafId = window.requestAnimationFrame(() => {
      state.rafId = null;
      if (paintRef.current !== state) return;
      paintState(state);
    });
  }, [paintState]);

  const resizeCanvas = useCallback(() => {
    const state = paintRef.current;
    const stage = stageRef.current;
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!state || !stage || !frame || !canvas) return;
    const rect = stage.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const height = Math.floor(rect.height);
    if (width <= 0 || height <= 0) return;
    const minSide = Math.min(width, height);
    const padding = minSide < 380 ? 6 : minSide < 520 ? 10 : 14;
    const cssSize = Math.max(40, Math.floor(minSide - padding * 2));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const sizePx = Math.max(1, Math.min(MAX_BACKING_PX, Math.round(cssSize * dpr)));
    if (state.cssSize === cssSize && state.sizePx === sizePx) return;
    state.cssSize = cssSize;
    state.sizePx = sizePx;
    frame.style.width = `${cssSize}px`;
    frame.style.height = `${cssSize}px`;
    canvas.width = sizePx;
    canvas.height = sizePx;
    state.layer.width = sizePx;
    state.layer.height = sizePx;
    state.layerDirty = true;
    paintState(state);
  }, [paintState]);

  const finishStroke = useCallback(
    (state: PaintState, commit: boolean) => {
      const meta = modelRef.current.settings;
      const points = state.points;
      const pointerId = state.activePointerId;
      state.live = null;
      state.points = [];
      state.activePointerId = null;
      if (pointerId !== null) {
        try {
          if (state.canvas.hasPointerCapture(pointerId)) {
            state.canvas.releasePointerCapture(pointerId);
          }
        } catch {
          // 指针可能已被浏览器释放，忽略即可。
        }
      }
      if (!commit || points.length === 0) {
        schedulePaint();
        return;
      }
      const stroke = createStroke(
        { color: meta.color, size: meta.size, tool: meta.tool, mode: meta.mode },
        points,
      );
      if (stroke.points.length === 0) {
        schedulePaint();
        return;
      }
      const current = modelRef.current;
      const prevStrokeCount = current.doc.strokes.length;
      const nextDoc = commitStroke(current.doc, stroke);
      const nextStats = recordStroke(current.stats, stroke);
      modelRef.current = { ...current, doc: nextDoc, stats: nextStats };
      setDoc(nextDoc);
      setStats(nextStats);
      store.set(STATS_KEY, nextStats);
      store.set(ARTWORK_KEY, planPersistence(nextDoc.strokes).payload);

      // 超出画布上限时最旧的笔画被丢弃，必须整层重建；否则只需把新笔画叠到图层上。
      const droppedOldest = prevStrokeCount >= MAX_CANVAS_STROKES;
      if (state.layerDirty || droppedOldest) {
        rebuildLayer(state);
      } else {
        drawStroke(state.layerCtx, stroke, state.sizePx);
      }
      schedulePaint();
      sound.play(stroke.tool === 'eraser' ? 'move' : 'tick');
    },
    [rebuildLayer, schedulePaint],
  );

  // -------------------------------------------------------------------------------------
  // 设置与操作
  // -------------------------------------------------------------------------------------

  const updateSettings = useCallback((next: SymmetrySettings) => {
    modelRef.current = { ...modelRef.current, settings: next };
    setSettings(next);
    store.set(SETTINGS_KEY, next);
  }, []);

  const selectColor = useCallback(
    (hex: string) => {
      if (!isPaletteColor(hex)) return;
      const current = modelRef.current.settings;
      if (current.color === hex && current.tool === 'pen') {
        sound.play('click');
        return;
      }
      updateSettings({ ...current, color: hex, tool: 'pen' });
      sound.play('select');
    },
    [updateSettings],
  );

  const chooseBrushSize = useCallback(
    (id: BrushSizeId) => {
      if (!isBrushSizeId(id)) return;
      const current = modelRef.current.settings;
      if (current.size === id) return;
      updateSettings({ ...current, size: id });
      sound.play('tick');
    },
    [updateSettings],
  );

  const toggleEraser = useCallback(() => {
    const current = modelRef.current.settings;
    const tool: ToolId = current.tool === 'eraser' ? 'pen' : 'eraser';
    updateSettings({ ...current, tool });
    sound.play('flip');
    showToast(
      tool === 'eraser'
        ? `橡皮擦已开启（${BRUSH_SIZES[current.size].label}）· 按 E 返回画笔`
        : '已切换回画笔',
    );
  }, [showToast, updateSettings]);

  const chooseMode = useCallback(
    (mode: SymmetryModeId) => {
      if (!isSymmetryModeId(mode)) return;
      const current = modelRef.current.settings;
      if (current.mode !== mode) {
        updateSettings({ ...current, mode });
        schedulePaint();
      }
      const def = SYMMETRY_MODES[mode];
      sound.play('wave');
      showToast(`对称模式：${def.label} · ${def.copies} 重笔迹`);
      scrollModeIntoView(modesRef.current, mode);
    },
    [schedulePaint, showToast, updateSettings],
  );

  const cycleMode = useCallback(
    (direction: 1 | -1) => {
      chooseMode(stepMode(modelRef.current.settings.mode, direction));
    },
    [chooseMode],
  );

  const stepSize = useCallback(
    (direction: 1 | -1) => {
      const current = modelRef.current.settings.size;
      const next = stepBrushSize(current, direction);
      if (next === current) {
        sound.play('tick');
        showToast(current === 'thick' ? '已是最粗笔刷' : '已是最细笔刷');
        return;
      }
      chooseBrushSize(next);
      showToast(`笔刷粗细：${BRUSH_SIZES[next].label}`);
    },
    [chooseBrushSize, showToast],
  );

  const handleUndo = useCallback(() => {
    if (dialogOpenRef.current) return;
    const current = modelRef.current;
    if (current.doc.strokes.length === 0) return;
    const nextDoc = undoDocument(current.doc);
    modelRef.current = { ...current, doc: nextDoc };
    setDoc(nextDoc);
    store.set(ARTWORK_KEY, planPersistence(nextDoc.strokes).payload);
    const state = paintRef.current;
    if (state) {
      state.layerDirty = true;
      schedulePaint();
    }
    sound.play('click');
    showToast(`已撤销 · 画布剩余 ${nextDoc.strokes.length} 笔`);
  }, [schedulePaint, showToast]);

  const handleRedo = useCallback(() => {
    if (dialogOpenRef.current) return;
    const current = modelRef.current;
    if (current.doc.redo.length === 0) return;
    const nextDoc = redoDocument(current.doc);
    modelRef.current = { ...current, doc: nextDoc };
    setDoc(nextDoc);
    store.set(ARTWORK_KEY, planPersistence(nextDoc.strokes).payload);
    const state = paintRef.current;
    if (state) {
      state.layerDirty = true;
      schedulePaint();
    }
    sound.play('click');
    showToast('已重做');
  }, [schedulePaint, showToast]);

  const openClearDialog = useCallback(() => {
    if (dialogOpenRef.current) return;
    if (modelRef.current.doc.strokes.length === 0) return;
    dialogOpenRef.current = true;
    setDialogOpen(true);
    sound.play('click');
  }, []);

  const cancelClearDialog = useCallback(() => {
    if (!dialogOpenRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
    sound.play('click');
  }, []);

  const confirmClear = useCallback(() => {
    if (!dialogOpenRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
    const current = modelRef.current;
    const clearedScore = artworkScore(current.doc.strokes);
    const nextDoc = clearDocument();
    const nextStats = recordClear(current.stats, clearedScore);
    modelRef.current = { ...current, doc: nextDoc, stats: nextStats };
    setDoc(nextDoc);
    setStats(nextStats);
    store.set(STATS_KEY, nextStats);
    store.set(ARTWORK_KEY, planPersistence([]).payload);
    const state = paintRef.current;
    if (state) {
      if (state.activePointerId !== null) finishStroke(state, false);
      state.layerDirty = true;
      schedulePaint();
    }
    sound.play('clear');
    showToast(`画作已清空 · 本幅 ${clearedScore} 对称分已计入累计`);
  }, [finishStroke, schedulePaint, showToast]);

  const exportPng = useCallback(() => {
    if (dialogOpenRef.current) return;
    const current = modelRef.current;
    if (current.doc.strokes.length === 0) return;
    const state = paintRef.current;
    const fail = () => {
      sound.play('error');
      showToast('导出失败，请重试');
    };
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = EXPORT_SIZE;
    exportCanvas.height = EXPORT_SIZE;
    const ectx = exportCanvas.getContext('2d');
    const layerCanvas = document.createElement('canvas');
    layerCanvas.width = EXPORT_SIZE;
    layerCanvas.height = EXPORT_SIZE;
    const lctx = layerCanvas.getContext('2d');
    if (!ectx || !lctx || typeof exportCanvas.toBlob !== 'function') {
      fail();
      return;
    }
    try {
      renderArtwork(lctx, current.doc.strokes, EXPORT_SIZE);
      drawBoardBackground(ectx, EXPORT_SIZE, themeRef.current);
      ectx.drawImage(layerCanvas, 0, 0);
    } catch {
      fail();
      return;
    }
    const filename = exportFilename(new Date());
    try {
      exportCanvas.toBlob((blob) => {
        if (!blob) {
          fail();
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        if (state) {
          if (state.revokeUrl !== null) URL.revokeObjectURL(state.revokeUrl);
          if (state.revokeTimer !== null) window.clearTimeout(state.revokeTimer);
          state.revokeUrl = url;
          state.revokeTimer = window.setTimeout(() => {
            URL.revokeObjectURL(url);
            if (state.revokeUrl === url) state.revokeUrl = null;
            state.revokeTimer = null;
          }, REVOKE_DELAY_MS);
        } else {
          window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
        }
        sound.play('score');
        showToast('已导出 PNG 画作');
      }, 'image/png');
    } catch {
      fail();
    }
  }, [showToast]);

  // -------------------------------------------------------------------------------------
  // Effects：画布初始化 / 指针输入 / 主题与尺寸监听
  // -------------------------------------------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const layer = document.createElement('canvas');
    const layerCtx = layer.getContext('2d');
    if (!layerCtx) return undefined;

    const state: PaintState = {
      canvas,
      ctx,
      layer,
      layerCtx,
      layerDirty: true,
      live: null,
      points: [],
      activePointerId: null,
      rafId: null,
      cssSize: 0,
      sizePx: 0,
      revokeTimer: null,
      revokeUrl: null,
    };
    paintRef.current = state;
    themeRef.current = readTheme();

    // 把清洗后的数据写回存储：损坏的设置 / 统计 / 画作在这里被修正或清理。
    const current = modelRef.current;
    store.set(SETTINGS_KEY, current.settings);
    store.set(STATS_KEY, current.stats);
    store.set(ARTWORK_KEY, planPersistence(current.doc.strokes).payload);

    const handlePointerDown = (event: PointerEvent) => {
      if (dialogOpenRef.current) return;
      const active = paintRef.current;
      if (!active || active.activePointerId !== null) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      const meta = modelRef.current.settings;
      const point = clientToBoard(event.clientX, event.clientY, canvas.getBoundingClientRect());
      active.activePointerId = event.pointerId;
      active.points = [point];
      active.live = {
        color: meta.color,
        size: meta.size,
        tool: meta.tool,
        mode: meta.mode,
        points: active.points,
      };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // 某些环境不支持指针捕获，仍可在画布范围内继续绘制。
      }
      schedulePaint();
    };

    const handlePointerMove = (event: PointerEvent) => {
      const active = paintRef.current;
      if (!active || active.activePointerId !== event.pointerId || !active.live) return;
      if (event.cancelable) event.preventDefault();
      const point = clientToBoard(event.clientX, event.clientY, canvas.getBoundingClientRect());
      const nextPoints = appendStrokePoint(active.points, point);
      if (nextPoints.length === active.points.length) return;
      active.points = nextPoints;
      active.live = { ...active.live, points: nextPoints };
      schedulePaint();
    };

    const handlePointerUp = (event: PointerEvent) => {
      const active = paintRef.current;
      if (!active || active.activePointerId !== event.pointerId) return;
      const point = clientToBoard(event.clientX, event.clientY, canvas.getBoundingClientRect());
      const nextPoints = appendStrokePoint(active.points, point);
      if (nextPoints.length !== active.points.length) active.points = nextPoints;
      finishStroke(active, true);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      const active = paintRef.current;
      if (!active || active.activePointerId !== event.pointerId) return;
      finishStroke(active, false);
    };

    const handleLostPointerCapture = (event: PointerEvent) => {
      const active = paintRef.current;
      if (!active || active.activePointerId !== event.pointerId) return;
      finishStroke(active, true);
    };

    const handleContextMenu = (event: Event) => {
      event.preventDefault();
    };

    const preventTouchScroll = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };

    const handleWindowResize = () => resizeCanvas();

    canvas.addEventListener('pointerdown', handlePointerDown, { passive: false });
    canvas.addEventListener('pointermove', handlePointerMove, { passive: false });
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerCancel);
    canvas.addEventListener('lostpointercapture', handleLostPointerCapture);
    canvas.addEventListener('contextmenu', handleContextMenu);
    canvas.addEventListener('touchstart', preventTouchScroll, { passive: false });
    canvas.addEventListener('touchmove', preventTouchScroll, { passive: false });
    window.addEventListener('resize', handleWindowResize);

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        const next = readTheme();
        if (themeRef.current === next) return;
        themeRef.current = next;
        schedulePaint();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resizeCanvas());
      resizeObserver.observe(stage);
    }

    resizeCanvas();
    scrollModeIntoView(modesRef.current, modelRef.current.settings.mode);

    return () => {
      themeObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerCancel);
      canvas.removeEventListener('lostpointercapture', handleLostPointerCapture);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      canvas.removeEventListener('touchstart', preventTouchScroll);
      canvas.removeEventListener('touchmove', preventTouchScroll);
      if (state.rafId !== null) {
        window.cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
      if (state.revokeTimer !== null) {
        window.clearTimeout(state.revokeTimer);
        state.revokeTimer = null;
      }
      if (state.revokeUrl !== null) {
        URL.revokeObjectURL(state.revokeUrl);
        state.revokeUrl = null;
      }
      paintRef.current = null;
      state.live = null;
      state.points = [];
      state.activePointerId = null;
      canvas.width = 0;
      canvas.height = 0;
      layer.width = 0;
      layer.height = 0;
    };
  }, [finishStroke, paintState, rebuildLayer, resizeCanvas, schedulePaint]);

  // 键盘快捷键。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const state = paintRef.current;
      if (dialogOpenRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelClearDialog();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          confirmClear();
        }
        return;
      }
      if (state && state.activePointerId !== null) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      const key = event.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;
      const mod = event.ctrlKey || event.metaKey;
      if (mod) {
        if (event.altKey) return;
        // 带修饰键时只处理撤销 / 重做 / 导出，其余交还给浏览器。
        if (lower === 'z') {
          event.preventDefault();
          if (event.shiftKey) handleRedo();
          else handleUndo();
        } else if (lower === 'y') {
          event.preventDefault();
          handleRedo();
        } else if (lower === 's') {
          event.preventDefault();
          exportPng();
        }
        return;
      }
      if (event.altKey) return;
      if (lower === 'z') {
        event.preventDefault();
        if (!event.repeat) handleUndo();
        return;
      }
      if (lower === 'y') {
        event.preventDefault();
        if (!event.repeat) handleRedo();
        return;
      }
      if (key >= '1' && key <= '8') {
        event.preventDefault();
        const color = PALETTE[Number.parseInt(key, 10) - 1];
        if (color) selectColor(color.hex);
        return;
      }
      if (key === '[') {
        event.preventDefault();
        if (!event.repeat) stepSize(-1);
        return;
      }
      if (key === ']') {
        event.preventDefault();
        if (!event.repeat) stepSize(1);
        return;
      }
      if (key.length === 1 && lower === 'e') {
        event.preventDefault();
        if (!event.repeat) toggleEraser();
        return;
      }
      if (key.length === 1 && lower === 'm') {
        event.preventDefault();
        cycleMode(event.shiftKey ? -1 : 1);
        return;
      }
      if (key.length === 1 && lower === 'c') {
        event.preventDefault();
        if (!event.repeat) openClearDialog();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cancelClearDialog,
    confirmClear,
    cycleMode,
    exportPng,
    handleRedo,
    handleUndo,
    openClearDialog,
    selectColor,
    stepSize,
    toggleEraser,
  ]);

  // 清空确认框打开时把焦点移到“取消”，关闭后还给“清空”按钮。
  useEffect(() => {
    if (!dialogOpen) return undefined;
    const clearButton = clearBtnRef.current;
    cancelBtnRef.current?.focus();
    return () => {
      if (clearButton && clearButton.isConnected) clearButton.focus();
    };
  }, [dialogOpen]);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    },
    [],
  );

  const artScore = artworkScore(doc.strokes);
  const hasStrokes = doc.strokes.length > 0;
  const activeMode = SYMMETRY_MODES[settings.mode];

  return (
    <div className="sd-root">
      <header className="sd-head">
        <div className="sd-stats" aria-label="画作统计">
          <span className="sd-stat" title={`当前画布 ${doc.strokes.length} 笔`}>
            <span className="sd-stat-label">本幅</span>
            <strong>{artScore}</strong>
          </span>
          <span className="sd-stat" title={`累计对称分 · 已清空 ${stats.totalClears} 次`}>
            <span className="sd-stat-label">对称分</span>
            <strong>{stats.totalScore}</strong>
          </span>
          <span className="sd-stat" title="累计完成笔触数">
            <span className="sd-stat-label">笔触</span>
            <strong>{stats.totalStrokes}</strong>
          </span>
        </div>
        <div className="sd-modes" role="radiogroup" aria-label="对称模式（M 切换）" ref={modesRef}>
          {SYMMETRY_MODE_IDS.map((id) => {
            const def = SYMMETRY_MODES[id];
            const active = settings.mode === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`sd-mode${active ? ' is-active' : ''}`}
                data-mode={id}
                title={`${def.label}：${def.hint}（M 切换）`}
                onClick={() => chooseMode(id)}
              >
                <ModeIcon mode={id} />
                <span className="sd-mode-label">{def.label}</span>
                <span className="sd-mode-copies">×{def.copies}</span>
              </button>
            );
          })}
        </div>
      </header>
      <div className="sd-main">
        <div className="sd-stage" ref={stageRef}>
          <div className="sd-artboard" ref={frameRef}>
            <canvas
              ref={canvasRef}
              className="sd-canvas"
              role="img"
              aria-label={`对称画板，当前模式：${activeMode.label}（${activeMode.hint}）`}
            />
          </div>
          <div className={`sd-toast${toast ? ' is-visible' : ''}`} role="status" aria-live="polite">
            {toast ?? ''}
          </div>
        </div>
        <aside className="sd-dock" aria-label="画具">
          <section className="sd-group sd-group-colors">
            <span className="sd-group-label">颜色</span>
            <div className="sd-colors" role="group" aria-label="调色板（数字键 1–8）">
              {PALETTE.map((color, index) => {
                const active = settings.tool === 'pen' && settings.color === color.hex;
                return (
                  <button
                    key={color.hex}
                    type="button"
                    className={`sd-swatch${active ? ' is-active' : ''}`}
                    style={{ '--swatch': color.hex } as CSSProperties}
                    data-color={color.hex}
                    aria-label={`${color.name}（快捷键 ${index + 1}）`}
                    aria-pressed={active}
                    title={`${color.name} · 按 ${index + 1}`}
                    onClick={() => selectColor(color.hex)}
                  >
                    {active ? <CheckIcon /> : null}
                  </button>
                );
              })}
            </div>
          </section>
          <section className="sd-group sd-group-brushes">
            <span className="sd-group-label">笔刷</span>
            <div className="sd-row" role="group" aria-label="笔刷粗细（[ ] 调整）">
              {BRUSH_SIZE_IDS.map((id) => {
                const def = BRUSH_SIZES[id];
                const active = settings.size === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`sd-tool sd-size${active ? ' is-active' : ''}`}
                    data-size={id}
                    aria-pressed={active}
                    title={`${def.label}笔刷（[ / ] 调整粗细）`}
                    onClick={() => chooseBrushSize(id)}
                  >
                    <span className="sd-dot" data-size={id} aria-hidden="true" />
                    <span>{def.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                className={`sd-tool sd-eraser${settings.tool === 'eraser' ? ' is-active' : ''}`}
                aria-pressed={settings.tool === 'eraser'}
                title="橡皮擦（E）"
                onClick={toggleEraser}
              >
                <EraserIcon />
                <span>橡皮</span>
              </button>
            </div>
          </section>
          <section className="sd-group sd-group-actions">
            <span className="sd-group-label">操作</span>
            <div className="sd-row sd-actions" role="group" aria-label="画作操作">
              <button
                type="button"
                className="sd-tool"
                data-action="undo"
                disabled={!hasStrokes}
                title="撤销（Z / Ctrl+Z）"
                onClick={handleUndo}
              >
                <UndoIcon />
                <span>撤销</span>
              </button>
              <button
                type="button"
                className="sd-tool"
                data-action="redo"
                disabled={doc.redo.length === 0}
                title="重做（Y / Ctrl+Y）"
                onClick={handleRedo}
              >
                <RedoIcon />
                <span>重做</span>
              </button>
              <button
                ref={clearBtnRef}
                type="button"
                className="sd-tool"
                data-action="clear"
                disabled={!hasStrokes}
                title="清空画布（C）"
                onClick={openClearDialog}
              >
                <ClearIcon />
                <span>清空</span>
              </button>
              <button
                type="button"
                className="sd-tool"
                data-action="export"
                disabled={!hasStrokes}
                title="导出 PNG（Ctrl+S）"
                onClick={exportPng}
              >
                <ExportIcon />
                <span>导出</span>
              </button>
            </div>
          </section>
          <p className="sd-hint">1–8 选色 · [ ] 粗细 · E 橡皮 · M 模式 · Z / Y 撤销重做 · C 清空</p>
        </aside>
      </div>
      {dialogOpen ? (
        <div
          className="sd-modal"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) cancelClearDialog();
          }}
        >
          <div
            className="sd-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sd-clear-title"
            aria-describedby="sd-clear-desc"
          >
            <h2 id="sd-clear-title">清空当前画作？</h2>
            <p id="sd-clear-desc">
              当前画作共 {doc.strokes.length} 笔，本幅对称分 {artScore}
              。清空后无法撤销，累计对称分与笔触统计会保留。
            </p>
            <div className="sd-dialog-actions">
              <button
                ref={cancelBtnRef}
                type="button"
                className="sd-btn sd-btn-ghost"
                onClick={cancelClearDialog}
              >
                取消（Esc）
              </button>
              <button type="button" className="sd-btn sd-btn-danger" onClick={confirmClear}>
                确认清空（Enter）
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
