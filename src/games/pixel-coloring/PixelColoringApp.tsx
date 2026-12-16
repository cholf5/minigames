import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  COLORING_TEMPLATES,
  ColoringEngine,
  getTemplateById,
  isTemplateUnlocked,
  nextTemplateId,
  parseFills,
  pictureState,
  recordCompletion,
  rememberPicture,
  sanitizeProgress,
  sanitizeSettings,
  summarizeFills,
  templateTierLabel,
  updatePictureFills,
  type ColoringProgress,
  type ColoringSettings,
  type ColoringTemplate,
} from './engine';

const store = storage.game('pixel-coloring');
const PROGRESS_KEY = 'progress';
const SETTINGS_KEY = 'settings';
const CLEAR_CONFIRM_MS = 3200;
const WRONG_FLASH_MS = 340;
const WRONG_SOUND_MS = 420;

const CONFETTI_COLORS = ['#ff6b81', '#ffd166', '#5eead4', '#a78bfa', '#7cc6fe', '#9bdc8f'];
const CONFETTI_PIECES = Array.from({ length: 24 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  delay: ((index * 7) % 11) * 0.08,
  duration: 1.7 + ((index * 3) % 5) * 0.22,
  width: 4 + ((index * 5) % 4),
  height: 7 + ((index * 7) % 6),
  rotate: (index * 47) % 360,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
}));

function loadProgress(): ColoringProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null), COLORING_TEMPLATES);
}

function loadSettings(): ColoringSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

/** 选择黑或白作为色块上的文字颜色，保证小数字可读。 */
function inkFor(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return '#0b1020';
  const value = Number.parseInt(match[1]!, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  return luminance > 0.62 ? '#1b1424' : '#ffffff';
}

type IconName = 'gallery' | 'numbers' | 'auto' | 'region' | 'clear' | 'close' | 'lock' | 'check';

function Icon({ name }: { name: IconName }) {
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
      {name === 'gallery' ? (
        <>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" />
        </>
      ) : null}
      {name === 'numbers' ? (
        <>
          <path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16" />
        </>
      ) : null}
      {name === 'auto' ? (
        <>
          <path d="m5 19 9.5-9.5" />
          <path d="m13 5 1-2 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z" />
          <path d="m18 13 .7-1.4L19.4 13l1.4.7-1.4.7-.7 1.4-.7-1.4-1.4-.7 1.4-.7Z" />
        </>
      ) : null}
      {name === 'region' ? (
        <>
          <path d="M5 11a7 7 0 0 1 14 0c0 4.4-5 9-7 9s-7-4.6-7-9Z" />
          <path d="M9 10.5c.8 1.3 2 2 3.5 2s2.7-.7 3.5-2" />
        </>
      ) : null}
      {name === 'clear' ? (
        <>
          <path d="m4 15 7-7a2.4 2.4 0 0 1 3.4 0l4.6 4.6a2.4 2.4 0 0 1 0 3.4l-2 2H8l-4-3Z" />
          <path d="m10 21 8.5-8.5" />
        </>
      ) : null}
      {name === 'close' ? <path d="m6 6 12 12M18 6 6 18" /> : null}
      {name === 'lock' ? (
        <>
          <rect x="5" y="10" width="14" height="10" rx="2.4" />
          <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
        </>
      ) : null}
      {name === 'check' ? <path d="m5 12.5 4.5 4.5L19 7" /> : null}
    </svg>
  );
}

function TemplatePreview({ template, fills }: { template: ColoringTemplate; fills: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    canvas.width = template.width;
    canvas.height = template.height;
    context.clearRect(0, 0, template.width, template.height);
    const parsed = parseFills(template, fills);
    for (let index = 0; index < parsed.length; index += 1) {
      const target = template.targets[index]!;
      if (target < 0) continue;
      const filled = parsed[index] === target;
      context.fillStyle = filled ? template.palette[target]!.color : 'rgba(148, 163, 184, 0.2)';
      context.fillRect(index % template.width, Math.floor(index / template.width), 1, 1);
    }
  }, [template, fills]);

  return <canvas ref={canvasRef} className="pc-mini" aria-hidden="true" />;
}

interface GalleryDialogProps {
  progress: ColoringProgress;
  activeId: string;
  activeFills: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

function GalleryDialog({ progress, activeId, activeFills, onSelect, onClose }: GalleryDialogProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  return (
    <div
      className="pc-modal"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="pc-gallery"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pc-gallery-title"
      >
        <header className="pc-gallery-head">
          <div>
            <span className="pc-kicker">GALLERY</span>
            <h2 id="pc-gallery-title">选择像素画</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="pc-icon-btn"
            onClick={onClose}
            aria-label="关闭图库"
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="pc-gallery-grid">
          {COLORING_TEMPLATES.map((item) => {
            const state = pictureState(COLORING_TEMPLATES, progress, item.id);
            const locked = state === 'locked';
            const fills = item.id === activeId ? activeFills : (progress.pictures[item.id] ?? '');
            const summary = summarizeFills(item, fills);
            const stateLabel =
              state === 'locked'
                ? '未解锁'
                : state === 'complete'
                  ? '已完成'
                  : state === 'started'
                    ? '进行中'
                    : '未开始';
            return (
              <button
                key={item.id}
                type="button"
                className={`pc-gallery-card${item.id === activeId ? ' is-active' : ''}`}
                disabled={locked}
                onClick={() => onSelect(item.id)}
                aria-label={`${item.name}，${item.width}×${item.height}，${stateLabel}`}
              >
                <span className="pc-gallery-thumb">
                  {locked ? (
                    <span className="pc-lock">
                      <Icon name="lock" />
                    </span>
                  ) : (
                    <TemplatePreview template={item} fills={fills} />
                  )}
                  {state === 'complete' ? (
                    <span className="pc-gallery-done">
                      <Icon name="check" />
                      完成
                    </span>
                  ) : null}
                </span>
                <span className="pc-gallery-meta">
                  <strong>{item.name}</strong>
                  <span>
                    {item.width}×{item.height} · {stateLabel}
                    {state === 'started' ? ` · ${summary.percent}%` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="pc-gallery-tip">完成一幅作品后解锁下一幅。进度会自动保存。</p>
      </div>
    </div>
  );
}

interface CelebrationProps {
  template: ColoringTemplate;
  nextId: string | null;
  onNext: () => void;
  onClose: () => void;
  onGallery: () => void;
}

function Celebration({ template, nextId, onNext, onClose, onGallery }: CelebrationProps) {
  const firstRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const completeFills = template.targets
    .map((target) => (target >= 0 ? String(target + 1) : '.'))
    .join('');

  return (
    <div className="pc-modal pc-modal--celebrate" role="presentation">
      <div
        className="pc-celebrate-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pc-celebrate-title"
      >
        <div className="pc-confetti" aria-hidden="true">
          {CONFETTI_PIECES.map((piece, index) => (
            <span
              key={index}
              style={
                {
                  left: `${piece.left}%`,
                  width: `${piece.width}px`,
                  height: `${piece.height}px`,
                  background: piece.color,
                  '--pc-rotate': `${piece.rotate}deg`,
                  '--pc-duration': `${piece.duration}s`,
                  '--pc-delay': `${piece.delay}s`,
                } as CSSProperties
              }
            />
          ))}
        </div>
        <span className="pc-celebrate-kicker">作品完成</span>
        <h2 id="pc-celebrate-title">{template.name}</h2>
        <div className="pc-celebrate-art">
          <TemplatePreview template={template} fills={completeFills} />
        </div>
        <p className="pc-celebrate-caption">{template.caption}</p>
        <p className="pc-celebrate-stat">
          {template.totalCells} 个像素 · {template.width}×{template.height}
        </p>
        <div className="pc-celebrate-actions">
          {nextId ? (
            <button
              ref={firstRef}
              type="button"
              className="pc-btn pc-btn--primary"
              onClick={onNext}
            >
              下一幅
            </button>
          ) : (
            <span className="pc-all-done">全部作品完成！</span>
          )}
          <button
            ref={nextId ? undefined : firstRef}
            type="button"
            className="pc-btn"
            onClick={onClose}
          >
            欣赏一下
          </button>
          <button type="button" className="pc-btn" onClick={onGallery}>
            图库
          </button>
        </div>
      </div>
    </div>
  );
}

interface ColoringSession {
  id: string;
  engine: ColoringEngine;
}

function createSession(id: string | null, progress: ColoringProgress): ColoringSession {
  const template = getTemplateById(id ?? '') ?? COLORING_TEMPLATES[0]!;
  const fills = parseFills(template, progress.pictures[template.id] ?? '');
  return { id: template.id, engine: new ColoringEngine(template, fills) };
}

export function PixelColoringApp() {
  const [progress, setProgress] = useState<ColoringProgress>(loadProgress);
  const [settings, setSettings] = useState<ColoringSettings>(loadSettings);
  const [session, setSession] = useState<ColoringSession>(() =>
    createSession(progress.selectedId, progress),
  );
  const engine = session.engine;
  const template = engine.template;

  const [selected, setSelected] = useState(engine.selected);
  const [showGallery, setShowGallery] = useState(false);
  const [celebration, setCelebration] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [wrong, setWrong] = useState<{ index: number; token: number } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [boardPx, setBoardPx] = useState(0);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; last: number } | null>(null);
  const wrongTimerRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const lastWrongSoundRef = useRef(0);

  useEffect(() => {
    const element = boardRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      const size = Math.floor(Math.min(rect.width, rect.height));
      setBoardPx(size > 0 ? size : 0);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    store.set(PROGRESS_KEY, progress);
  }, [progress]);

  useEffect(() => {
    store.set(SETTINGS_KEY, settings);
  }, [settings]);

  useEffect(() => {
    const stopDrag = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    return () => {
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
    };
  }, []);

  useEffect(
    () => () => {
      if (wrongTimerRef.current !== null) window.clearTimeout(wrongTimerRef.current);
      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
    },
    [],
  );

  const flashWrong = useCallback(
    (index: number, target: number) => {
      const expected = engine.template.palette[target]?.name ?? '';
      setWrong({ index, token: Date.now() });
      setFeedback(`这个格子要用「${expected}」，先选对颜色再涂。`);
      if (wrongTimerRef.current !== null) window.clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = window.setTimeout(() => setWrong(null), WRONG_FLASH_MS);
      const now = Date.now();
      if (now - lastWrongSoundRef.current > WRONG_SOUND_MS) {
        lastWrongSoundRef.current = now;
        sound.play('error');
      }
    },
    [engine],
  );

  const paintAt = useCallback(
    (index: number) => {
      const result = engine.paint(index, {
        autoPick: settings.autoPick,
        regionFill: settings.regionFill,
      });
      if (result.outcome === 'wrong' && result.wrongIndex !== null) {
        flashWrong(result.wrongIndex, engine.template.targets[result.wrongIndex] ?? -1);
        return;
      }
      if (result.outcome !== 'filled') return;

      if (result.colorChanged) setSelected(result.selectedColor);
      const encoded = engine.serializeFills();
      setProgress((current) => {
        let next = updatePictureFills(current, engine.template.id, encoded);
        if (result.completed) next = recordCompletion(next, engine.template.id);
        return next;
      });

      if (result.completed) {
        setCelebration(true);
        sound.play('win');
      } else if (result.completedColor !== null) {
        sound.play('match');
      } else if (
        result.completedRows.length > 0 ||
        result.completedCols.length > 0 ||
        result.indices.length >= 12
      ) {
        sound.play('score');
      } else {
        sound.play('tick');
      }
    },
    [engine, flashWrong, settings.autoPick, settings.regionFill],
  );

  const openPicture = useCallback(
    (id: string) => {
      const nextTemplate = getTemplateById(id);
      if (!nextTemplate) return;
      if (session.id === id) {
        setShowGallery(false);
        return;
      }
      if (!isTemplateUnlocked(COLORING_TEMPLATES, progress, id)) {
        sound.play('error');
        setFeedback('先完成上一幅作品，才能解锁这一幅。');
        return;
      }

      const nextEngine = new ColoringEngine(
        nextTemplate,
        parseFills(nextTemplate, progress.pictures[id] ?? ''),
      );
      setSession({ id, engine: nextEngine });
      setSelected(nextEngine.selected);
      setWrong(null);
      setCelebration(false);
      setClearArmed(false);
      setShowGallery(false);
      setFeedback(`打开《${nextTemplate.name}》`);
      setProgress((previous) => rememberPicture(previous, id));
      sound.play(pictureState(COLORING_TEMPLATES, progress, id) === 'complete' ? 'select' : 'flip');
    },
    [progress, session.id],
  );

  const chooseColor = useCallback(
    (index: number) => {
      if (!engine.selectColor(index)) return;
      setSelected(index);
      sound.play('select');
    },
    [engine],
  );

  const toggleNumbers = useCallback(() => {
    setSettings((current) => ({ ...current, showNumbers: !current.showNumbers }));
    sound.play('click');
  }, []);

  const toggleAuto = useCallback(() => {
    setSettings((current) => ({ ...current, autoPick: !current.autoPick }));
    sound.play('click');
  }, []);

  const toggleRegion = useCallback(() => {
    setSettings((current) => ({ ...current, regionFill: !current.regionFill }));
    sound.play('click');
  }, []);

  const openGallery = useCallback(() => {
    setShowGallery(true);
    sound.play('click');
  }, []);

  const closeGallery = useCallback(() => setShowGallery(false), []);

  const handleClear = useCallback(() => {
    if (!clearArmed) {
      setClearArmed(true);
      setFeedback('再点一次「确认清除」会清空当前画布。');
      sound.play('click');
      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = window.setTimeout(() => setClearArmed(false), CLEAR_CONFIRM_MS);
      return;
    }
    if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
    clearTimerRef.current = null;
    engine.clearAll();
    setSelected(engine.selected);
    setWrong(null);
    setCelebration(false);
    setClearArmed(false);
    setProgress((current) => updatePictureFills(current, engine.template.id, ''));
    setFeedback('当前画布已清空。');
    sound.play('clear');
  }, [clearArmed, engine]);

  const handleNext = useCallback(() => {
    const nextId = nextTemplateId(COLORING_TEMPLATES, engine.template.id);
    if (nextId) openPicture(nextId);
  }, [engine, openPicture]);

  const closeCelebration = useCallback(() => setCelebration(false), []);

  const celebrationGallery = useCallback(() => {
    setCelebration(false);
    setShowGallery(true);
    sound.play('click');
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (showGallery || celebration) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement) {
        const tag = event.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      }

      const key = event.key;
      if (/^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        if (index < template.palette.length) {
          event.preventDefault();
          chooseColor(index);
        }
        return;
      }

      switch (key.toLowerCase()) {
        case 'n':
          event.preventDefault();
          toggleNumbers();
          break;
        case 'a':
          event.preventDefault();
          toggleAuto();
          break;
        case 'f':
          event.preventDefault();
          toggleRegion();
          break;
        case 'g':
          event.preventDefault();
          openGallery();
          break;
        case 'c':
          event.preventDefault();
          handleClear();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    celebration,
    chooseColor,
    handleClear,
    openGallery,
    showGallery,
    template.palette.length,
    toggleAuto,
    toggleNumbers,
    toggleRegion,
  ]);

  const handleCellDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    dragRef.current = { pointerId: event.pointerId, last: index };
    paintAt(index);
  };

  const handleCellClick = (event: ReactMouseEvent<HTMLButtonElement>, index: number) => {
    // 指针点击已在 pointerdown 时处理；这里只响应键盘 / 读屏软件触发的 click。
    if (event.detail === 0) paintAt(index);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const cell = hit instanceof HTMLElement ? hit.closest<HTMLElement>('[data-pc-index]') : null;
    if (!cell) return;
    const index = Number(cell.dataset.pcIndex);
    if (!Number.isInteger(index) || index === drag.last) return;
    drag.last = index;
    paintAt(index);
  };

  const remaining = engine.remainingByColor();
  const percent = engine.percent;
  const filledCount = engine.filledCount;
  const completed = engine.complete;
  const selectedName = template.palette[selected]?.name ?? '';
  const cellPx = boardPx > 0 ? boardPx / template.width : 18;
  const fontPx = Math.max(6, Math.min(13, Math.floor(cellPx * 0.46)));
  const frameStyle: CSSProperties = boardPx > 0 ? { width: boardPx, height: boardPx } : {};
  const nextId = nextTemplateId(COLORING_TEMPLATES, template.id);

  return (
    <div className="pc-root">
      <header className="pc-header">
        <div className="pc-heading">
          <span className="pc-kicker">
            PIXEL COLORING · 作品 {template.index + 1}/{COLORING_TEMPLATES.length}
          </span>
          <div className="pc-title-row">
            <h2 className="pc-title">{template.name}</h2>
            <span className="pc-chip">
              {template.width}×{template.height}
            </span>
            <span className="pc-chip pc-chip--tier">{templateTierLabel(template.size)}</span>
            {completed ? (
              <span className="pc-chip pc-chip--done">
                <Icon name="check" />
                已完成
              </span>
            ) : null}
          </div>
          <div className="pc-progress-line">
            <div
              className="pc-bar"
              role="progressbar"
              aria-label="涂色进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <span style={{ width: `${percent}%` }} />
            </div>
            <strong className="pc-percent">{percent}%</strong>
            <span className="pc-count">
              {filledCount}/{template.totalCells} 格
            </span>
          </div>
        </div>

        <div className="pc-actions" role="group" aria-label="游戏选项">
          <button type="button" className="pc-btn" onClick={openGallery}>
            <Icon name="gallery" />
            图库
          </button>
          <button
            type="button"
            className={`pc-btn${settings.showNumbers ? ' is-on' : ''}`}
            aria-pressed={settings.showNumbers}
            onClick={toggleNumbers}
          >
            <Icon name="numbers" />
            数字
          </button>
          <button
            type="button"
            className={`pc-btn${settings.autoPick ? ' is-on' : ''}`}
            aria-pressed={settings.autoPick}
            onClick={toggleAuto}
          >
            <Icon name="auto" />
            自动选色
          </button>
          <button
            type="button"
            className={`pc-btn${settings.regionFill ? ' is-on' : ''}`}
            aria-pressed={settings.regionFill}
            onClick={toggleRegion}
          >
            <Icon name="region" />
            区域填充
          </button>
          <button
            type="button"
            className={`pc-btn pc-btn--danger${clearArmed ? ' is-armed' : ''}`}
            onClick={handleClear}
          >
            <Icon name="clear" />
            {clearArmed ? '确认清除' : '清除'}
          </button>
        </div>
      </header>

      <div className="pc-main">
        <div className="pc-stage">
          <div className="pc-board" ref={boardRef}>
            <div className={`pc-frame${completed ? ' is-complete' : ''}`} style={frameStyle}>
              <div
                className={`pc-grid${completed ? ' is-complete' : ''}${
                  settings.regionFill ? ' is-region' : ''
                }`}
                style={
                  {
                    '--pc-cols': template.width,
                    '--pc-font': `${fontPx}px`,
                  } as CSSProperties
                }
                role="group"
                aria-label={`${template.name} 涂色画板`}
                onPointerMove={handlePointerMove}
              >
                {template.targets.map((target, index) => {
                  if (target < 0) {
                    return (
                      <span key={index} className="pc-cell pc-cell--blank" aria-hidden="true" />
                    );
                  }
                  const fill = engine.fills[index]!;
                  const isFilled = fill === target;
                  const isTarget = !isFilled && target === selected;
                  const isWrong = wrong?.index === index;
                  const paletteEntry = template.palette[target]!;
                  const rowLabel = Math.floor(index / template.width) + 1;
                  const colLabel = (index % template.width) + 1;
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`pc-cell${isFilled ? ' is-filled' : ''}${
                        isTarget ? ' is-target' : ''
                      }${isWrong ? ' is-wrong' : ''}`}
                      style={{ '--pc-art': paletteEntry.color } as CSSProperties}
                      data-pc-index={index}
                      aria-label={
                        isFilled
                          ? `第 ${rowLabel} 行第 ${colLabel} 列，已涂${paletteEntry.name}`
                          : `第 ${rowLabel} 行第 ${colLabel} 列，需要${paletteEntry.name}`
                      }
                      onPointerDown={(event) => handleCellDown(event, index)}
                      onClick={(event) => handleCellClick(event, index)}
                    >
                      {!isFilled && settings.showNumbers ? (
                        <span className="pc-num">{target + 1}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <aside className="pc-palette" aria-label="调色板">
          <div className="pc-palette-head">
            <span>调色板</span>
            <span className="pc-palette-mode">
              {settings.autoPick ? '自动选色' : `已选 ${selected + 1} 号`}
            </span>
          </div>
          <div className="pc-swatches" role="group" aria-label="选择颜色">
            {template.palette.map((entry, index) => {
              const left = remaining[index] ?? 0;
              return (
                <button
                  key={entry.key}
                  type="button"
                  className={`pc-swatch${selected === index ? ' is-selected' : ''}${
                    left === 0 ? ' is-done' : ''
                  }`}
                  style={
                    {
                      '--pc-swatch': entry.color,
                      '--pc-swatch-ink': inkFor(entry.color),
                    } as CSSProperties
                  }
                  onClick={() => chooseColor(index)}
                  aria-pressed={selected === index}
                  aria-label={`${index + 1} 号 ${entry.name}，${
                    left === 0 ? '已涂完' : `还剩 ${left} 格`
                  }`}
                >
                  <span className="pc-swatch-dot" aria-hidden="true">
                    {left === 0 ? '✓' : index + 1}
                  </span>
                  <span className="pc-swatch-name">{entry.name}</span>
                  <span className="pc-swatch-left">{left === 0 ? '完成' : left}</span>
                </button>
              );
            })}
          </div>
          <p className="pc-hint">
            {settings.autoPick
              ? '点任意格子会自动切换到正确颜色。'
              : `先选颜色，再点或拖动格子。当前：${selected + 1} 号 ${selectedName}`}
          </p>
        </aside>
      </div>

      <p className="pc-sr-only" role="status" aria-live="polite">
        {feedback}
      </p>

      {showGallery ? (
        <GalleryDialog
          progress={progress}
          activeId={template.id}
          activeFills={engine.serializeFills()}
          onSelect={openPicture}
          onClose={closeGallery}
        />
      ) : null}

      {celebration ? (
        <Celebration
          template={template}
          nextId={nextId}
          onNext={handleNext}
          onClose={closeCelebration}
          onGallery={celebrationGallery}
        />
      ) : null}
    </div>
  );
}
