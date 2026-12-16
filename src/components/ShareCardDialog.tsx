import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canShareFile,
  canvasToPngBlob,
  downloadBlob,
  getShareSize,
  loadCoverImage,
  renderShareCard,
  shareFile,
  type ShareCardData,
} from '../core';
import { sound } from '../core/Sound';
import { IconAlert, IconDownload, IconShare, IconX } from './icons';

type Status = 'loading' | 'ready' | 'error';

interface ShareCardDialogProps {
  data: ShareCardData;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ShareCardDialog({ data, onClose }: ShareCardDialogProps) {
  const [status, setStatus] = useState<Status>('loading');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [shareSupported, setShareSupported] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const size = getShareSize(data);
  const title = data.kind === 'achievements' ? '分享成就卡' : '分享挑战卡';

  // Escape, focus trap, focus restoration and background scroll lock.
  useEffect(() => {
    const previousActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActive?.focus();
    };
  }, [onClose]);

  // Generate the PNG once per data/attempt change and revoke its object URL on cleanup.
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    const generate = async () => {
      try {
        const canvas = document.createElement('canvas');
        const cover = data.kind === 'game' ? await loadCoverImage(data.coverUrl) : null;
        if (cancelled) return;
        renderShareCard(canvas, data, cover);
        const png = await canvasToPngBlob(canvas);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(png);
        setPreviewUrl(objectUrl);
        setBlob(png);
        const nextFile =
          typeof File === 'undefined'
            ? null
            : new File([png], data.filename, { type: 'image/png' });
        setFile(nextFile);
        setShareSupported(nextFile ? canShareFile(nextFile) : false);
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        console.error('[ShareCard] failed to generate card', error);
        setStatus('error');
      }
    };

    void generate();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [data, attempt]);

  const handleDownload = useCallback(() => {
    if (!blob) return;
    sound.play('select');
    const started = downloadBlob(blob, data.filename);
    setMessage(started ? '已开始下载 PNG 图片。' : '当前环境无法下载图片。');
  }, [blob, data.filename]);

  const handleShare = useCallback(async () => {
    if (!file) return;
    sound.play('click');
    setSharing(true);
    setMessage(null);
    const outcome = await shareFile(file, data.shareText);
    setSharing(false);
    if (outcome === 'shared') setMessage('已打开系统分享。');
    else if (outcome === 'unsupported') {
      setShareSupported(false);
      setMessage('当前浏览器不支持图片分享，请下载后分享。');
    } else if (outcome === 'failed') setMessage('分享失败，请下载图片后分享。');
  }, [file, data.shareText]);

  const handleClose = useCallback(() => {
    sound.play('click');
    onClose();
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭分享"
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={handleClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-dialog-title"
        tabIndex={-1}
        className="relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-bg-soft shadow-2xl outline-none sm:max-w-lg sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/15 text-accent">
              <IconShare className="h-4 w-4" />
            </span>
            <h2 id="share-dialog-title" className="text-base font-bold text-fg">
              {title}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={handleClose}
            aria-label="关闭分享"
            title="关闭"
            className="grid h-10 w-10 place-items-center rounded-xl text-muted transition-colors hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <IconX className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {status === 'error' ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-center">
              <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-rose-500/10 text-rose-500">
                <IconAlert className="h-5 w-5" />
              </span>
              <p className="mt-3 text-sm font-semibold text-fg">分享图生成失败</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                当前浏览器可能不支持 Canvas 导出。你仍可以继续游玩，稍后再试。
              </p>
              <button
                type="button"
                onClick={() => {
                  sound.play('click');
                  setStatus('loading');
                  setPreviewUrl(null);
                  setBlob(null);
                  setFile(null);
                  setShareSupported(false);
                  setMessage(null);
                  setAttempt((value) => value + 1);
                }}
                className="mt-3 inline-flex h-10 items-center rounded-xl border border-border bg-surface px-4 text-sm font-medium text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                重新生成
              </button>
            </div>
          ) : (
            <div
              className="relative mx-auto w-full overflow-hidden rounded-xl border border-border bg-surface"
              style={{
                aspectRatio:
                  data.kind === 'achievements' ? `${size.width} / ${size.height}` : '1 / 1',
                maxWidth:
                  data.kind === 'achievements'
                    ? 'min(100%, calc(52dvh * 0.8))'
                    : 'min(100%, 52dvh)',
              }}
            >
              {status === 'loading' || !previewUrl ? (
                <div
                  className="absolute inset-0 grid place-items-center bg-gradient-to-br from-surface to-surface-2"
                  role="status"
                  aria-live="polite"
                >
                  <div className="flex flex-col items-center gap-2 px-6 text-center">
                    <span className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-accent motion-reduce:animate-none" />
                    <span className="text-xs font-medium text-muted">正在生成分享图…</span>
                  </div>
                </div>
              ) : (
                <img
                  src={previewUrl}
                  alt={`${title}预览`}
                  width={size.width}
                  height={size.height}
                  className="block h-full w-full object-contain"
                  draggable={false}
                />
              )}
            </div>
          )}

          <p className="mt-3 text-center text-xs leading-relaxed text-muted">
            {data.kind === 'achievements'
              ? `PNG · ${size.width} × ${size.height} · 成就进度 ${data.percent}%`
              : `PNG · ${size.width} × ${size.height} · 专属成就 ${data.unlockedCount}/${data.totalCount}`}
            <br />
            图片完全在本地浏览器生成，不会上传到任何服务器。
          </p>
        </div>

        <div className="space-y-2 border-t border-border p-4 sm:p-5">
          <div className={shareSupported && status === 'ready' ? 'grid grid-cols-2 gap-2' : ''}>
            <button
              type="button"
              onClick={handleDownload}
              disabled={status !== 'ready' || !blob}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-md shadow-accent/25 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:hover:opacity-40"
            >
              <IconDownload className="h-4 w-4" />
              下载图片
            </button>
            {shareSupported && status === 'ready' && (
              <button
                type="button"
                onClick={() => void handleShare()}
                disabled={sharing}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
              >
                <IconShare className="h-4 w-4" />
                {sharing ? '分享中…' : '分享'}
              </button>
            )}
          </div>
          {message && (
            <p className="text-center text-xs font-medium text-muted" role="status">
              {message}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
