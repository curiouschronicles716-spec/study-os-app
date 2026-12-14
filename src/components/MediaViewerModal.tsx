import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { isNativeAndroid, openNativeCachedFile } from '../native/studyOsNative';
import {
  formatFileSize,
  getMediaBlobForDownload,
  resolveMediaUrl,
  type MediaAttachment,
} from '../utils/localBlobStore';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

let cachedWorkerBlobUrl: string | null = null;
let workerBlobPromise: Promise<string> | null = null;
let fakeWorkerLoaded = false;

async function ensureBlobWorkerSrc(): Promise<void> {
  if (fakeWorkerLoaded) return;
  if (cachedWorkerBlobUrl) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = cachedWorkerBlobUrl;
    return;
  }
  if (!workerBlobPromise) {
    workerBlobPromise = (async () => {
      try {
        const res = await fetch(pdfWorkerUrl);
        if (!res.ok) return pdfWorkerUrl;
        const code = await res.text();
        if (!code || code.trimStart().startsWith('<')) {
          return pdfWorkerUrl;
        }
        const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        cachedWorkerBlobUrl = blobUrl;
        return blobUrl;
      } catch {
        return pdfWorkerUrl;
      }
    })();
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = await workerBlobPromise;
}

async function ensureFakeWorkerReady(): Promise<void> {
  const g = globalThis as { pdfjsWorker?: { WorkerMessageHandler?: unknown } };
  if (g.pdfjsWorker?.WorkerMessageHandler) {
    fakeWorkerLoaded = true;
    return;
  }
  const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  if (!g.pdfjsWorker && workerMod?.WorkerMessageHandler) {
    g.pdfjsWorker = workerMod;
  }
  fakeWorkerLoaded = true;
}

interface MediaViewerModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  attachments: MediaAttachment[];
  initialIndex?: number;
  isBn: boolean;
}

const InAppPdfViewer: React.FC<{
  attachment: MediaAttachment;
  resolvedUrl: string;
  zoom: number;
  isBn: boolean;
  openingNative: boolean;
  onOpenNative: () => void;
  onDownload: () => void;
}> = ({ attachment, resolvedUrl, zoom, isBn, openingNative, onOpenNative, onDownload }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const destroyChainRef = useRef<Promise<void>>(Promise.resolve());
  const resolvedUrlRef = useRef(resolvedUrl);
  resolvedUrlRef.current = resolvedUrl;
  const isBnRef = useRef(isBn);
  isBnRef.current = isBn;

  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [renderingPage, setRenderingPage] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [containerWidth, setContainerWidth] = useState(720);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(280, el.clientWidth - 24);
      setContainerWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const cleanupDoc = async (doc: pdfjsLib.PDFDocumentProxy | null) => {
      if (!doc) return;
      try {
        await doc.cleanup();
      } catch {
        // ignore
      }
      try {
        await doc.loadingTask.destroy();
      } catch {
        // ignore
      }
    };

    const loadDoc = async () => {
      setLoadingPdf(true);
      setPdfError('');
      setNumPages(0);
      setPageNum(1);
      setPageInput('1');

      // Wait for any previous PDF cleanup/destroy to finish before creating a new document/worker
      await destroyChainRef.current.catch(() => {});
      if (pdfDocRef.current) {
        const oldDoc = pdfDocRef.current;
        pdfDocRef.current = null;
        await cleanupDoc(oldDoc);
      }

      if (cancelled) return;

      try {
        let bytes: Uint8Array | null = null;
        const downloaded = await getMediaBlobForDownload(
          attachment.url,
          attachment.name,
          attachment.mimeType
        );
        if (downloaded?.blob) {
          bytes = new Uint8Array(await downloaded.blob.arrayBuffer());
        } else {
          const fallbackUrl = resolvedUrlRef.current || (!attachment.url.startsWith('idb://') ? attachment.url : '');
          if (fallbackUrl) {
            const resp = await fetch(fallbackUrl);
            if (resp.ok) {
              bytes = new Uint8Array(await resp.arrayBuffer());
            }
          }
        }

        if (!bytes || bytes.byteLength === 0) {
          throw new Error(
            isBnRef.current
              ? 'PDF ফাইলটি এই ডিভাইসে লোড করা যায়নি।'
              : 'Could not load PDF bytes on this device.'
          );
        }

        if (cancelled) return;

        let doc: pdfjsLib.PDFDocumentProxy;
        try {
          await ensureBlobWorkerSrc();
          if (cancelled) return;
          loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
          doc = await loadingTask.promise;
        } catch (primaryErr) {
          if (cancelled) return;
          if (loadingTask) {
            await loadingTask.destroy().catch(() => {});
            loadingTask = null;
          }
          // Fallback: run PDF.js worker in main-thread LoopbackPort mode when WebView blocks workers or .mjs MIME
          const errName = (primaryErr as { name?: string })?.name || '';
          if (errName === 'PasswordException' || errName === 'InvalidPDFException') {
            throw primaryErr;
          }
          await ensureFakeWorkerReady();
          if (cancelled) return;
          loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
          doc = await loadingTask.promise;
        }

        if (cancelled) {
          await cleanupDoc(doc);
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setPageNum(1);
        setPageInput('1');
      } catch (err) {
        if (!cancelled) {
          const errName = (err as { name?: string })?.name || '';
          if (errName === 'PasswordException') {
            setPdfError(
              isBnRef.current
                ? 'এই PDF ফাইলটি পাসওয়ার্ড সুরক্ষিত — অনুগ্রহ করে বাইরের অ্যাপে খুলুন।'
                : 'This PDF is password-protected — please open it in an external PDF app.'
            );
          } else {
            setPdfError(
              (err as Error)?.message ||
                (isBnRef.current ? 'PDF প্রিভিউ লোড করা যায়নি।' : 'Failed to load PDF preview.')
            );
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingPdf(false);
        }
      }
    };

    void loadDoc();

    return () => {
      cancelled = true;
      const oldDoc = pdfDocRef.current;
      pdfDocRef.current = null;
      const taskToDestroy = loadingTask;
      destroyChainRef.current = destroyChainRef.current
        .catch(() => {})
        .then(async () => {
          if (oldDoc) {
            await cleanupDoc(oldDoc);
          } else if (taskToDestroy) {
            await taskToDestroy.destroy().catch(() => {});
          }
        });
    };
  }, [attachment.url, attachment.name, attachment.mimeType]);

  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || numPages === 0 || loadingPdf || pdfError) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const renderPage = async () => {
      setRenderingPage(true);
      try {
        const safePage = Math.max(1, Math.min(numPages, pageNum));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const targetCssWidth = Math.min(containerWidth, 860);
        const fitScale = targetCssWidth / Math.max(1, baseViewport.width);
        const effectiveScale = Math.max(0.4, fitScale * zoom);
        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled) {
          const name = (err as { name?: string })?.name;
          if (name !== 'RenderingCancelledException') {
            setPdfError(
              isBn ? 'PDF পৃষ্ঠা রেন্ডার করা যায়নি।' : 'Could not render PDF page.'
            );
          }
        }
      } finally {
        if (!cancelled) {
          setRenderingPage(false);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [numPages, pageNum, zoom, containerWidth, loadingPdf, pdfError, isBn]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(Math.max(1, numPages), nextPage));
    setPageNum(clamped);
    setPageInput(String(clamped));
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  };

  return (
    <div className="w-full max-w-5xl h-full flex flex-col gap-2.5 min-h-0">
      {/* PDF Toolbar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/95 px-3 py-2 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loadingPdf || pageNum <= 1}
            onClick={() => goToPage(pageNum - 1)}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">{isBn ? 'আগের পাতা' : 'Prev'}</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number(pageInput);
              if (Number.isFinite(parsed) && parsed >= 1) {
                goToPage(Math.round(parsed));
              }
            }}
            className="flex items-center gap-1.5 px-2"
          >
            <span className="text-slate-400">{isBn ? 'পৃষ্ঠা' : 'Page'}</span>
            <input
              type="number"
              min={1}
              max={Math.max(1, numPages)}
              value={pageInput}
              disabled={loadingPdf || numPages === 0}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = Number(pageInput);
                if (Number.isFinite(parsed) && parsed >= 1) {
                  goToPage(Math.round(parsed));
                } else {
                  setPageInput(String(pageNum));
                }
              }}
              className="w-14 min-h-[30px] px-2 rounded-md border border-slate-700 bg-slate-950 text-center font-mono tabular-nums text-white"
            />
            <span className="font-mono tabular-nums text-slate-400">
              / {numPages || '—'}
            </span>
          </form>

          <button
            type="button"
            disabled={loadingPdf || pageNum >= numPages}
            onClick={() => goToPage(pageNum + 1)}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <span className="hidden sm:inline">{isBn ? 'পরের পাতা' : 'Next'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {renderingPage && !loadingPdf && (
            <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
          )}
          {isNativeAndroid() && (
            <button
              type="button"
              disabled={openingNative}
              onClick={onOpenNative}
              className="min-h-[34px] px-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{isBn ? 'বাইরের অ্যাপে খুলুন' : 'External App'}</span>
            </button>
          )}
        </div>
      </div>

      {/* PDF Canvas Viewport */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 rounded-xl border border-slate-800 bg-slate-900/80 overflow-auto p-3 flex justify-center items-start"
      >
        {loadingPdf ? (
          <div className="my-auto flex flex-col items-center gap-2.5 text-slate-300 text-sm py-12">
            <Loader2 className="w-7 h-7 animate-spin text-teal-400" />
            <span>{isBn ? 'PDF অ্যাপের ভেতরে লোড হচ্ছে...' : 'Loading PDF inside app...'}</span>
          </div>
        ) : pdfError ? (
          <div className="my-auto rounded-2xl border border-slate-800 bg-slate-950 p-6 text-center text-white space-y-3 max-w-sm">
            <FileText className="w-9 h-9 text-amber-400 mx-auto" />
            <p className="text-xs text-slate-300">{pdfError}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {isNativeAndroid() && (
                <button
                  type="button"
                  disabled={openingNative}
                  onClick={onOpenNative}
                  className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{isBn ? 'অ্যাপে খুলুন' : 'Open App'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onDownload}
                className="min-h-[38px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isBn ? 'ডাউনলোড' : 'Download'}</span>
              </button>
            </div>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className="rounded-lg shadow-2xl bg-white block mx-auto"
          />
        )}
      </div>
    </div>
  );
};

export const MediaViewerModal: React.FC<MediaViewerModalProps> = ({
  open,
  onClose,
  title,
  attachments,
  initialIndex = 0,
  isBn,
}) => {
  const [idx, setIdx] = useState(initialIndex);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState<number>(1);
  const [openingNative, setOpeningNative] = useState(false);
  const [actionHint, setActionHint] = useState('');

  useEffect(() => {
    if (open) {
      setIdx(Math.max(0, Math.min(attachments.length - 1, initialIndex)));
      setZoom(1);
      setActionHint('');
    }
  }, [open, initialIndex, attachments.length]);

  useEffect(() => {
    if (!open || attachments.length === 0) return;
    let cancelled = false;
    (async () => {
      const entries: Record<string, string> = {};
      for (const att of attachments) {
        const u = await resolveMediaUrl(att.url);
        if (u) entries[att.url] = u;
      }
      if (!cancelled) setResolvedUrls(entries);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, attachments]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && attachments.length > 1) {
        setIdx((i) => (i + 1) % attachments.length);
        setZoom(1);
      } else if (e.key === 'ArrowLeft' && attachments.length > 1) {
        setIdx((i) => (i - 1 + attachments.length) % attachments.length);
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, attachments.length]);

  if (!open || attachments.length === 0) return null;

  const current = attachments[idx] || attachments[0];
  const src = resolvedUrls[current.url] || (current.url.startsWith('idb://') ? '' : current.url);

  const handleDownloadOrOpen = async (preferNativeView: boolean) => {
    setActionHint('');
    const data = await getMediaBlobForDownload(current.url, current.name, current.mimeType);
    if (!data) {
      if (src) {
        window.open(src, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    if (preferNativeView && isNativeAndroid()) {
      setOpeningNative(true);
      try {
        const ok = await openNativeCachedFile(data.blob, data.name, data.mimeType);
        if (ok) {
          setOpeningNative(false);
          return;
        }
      } catch {
        // fallback below
      } finally {
        setOpeningNative(false);
      }
    }

    const blobUrl = URL.createObjectURL(data.blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = data.name || (current.kind === 'pdf' ? 'document.pdf' : 'attachment');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
    setActionHint(isBn ? 'ফাইল ডাউনলোড শুরু হয়েছে।' : 'Download started.');
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/90 backdrop-blur-xs flex flex-col"
      role="dialog"
      aria-modal="true"
    >
      {/* Top Bar */}
      <div className="px-3 sm:px-5 py-3 border-b border-slate-800 bg-slate-950/90 text-white flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold truncate">{title || current.name}</h3>
          <p className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
            {current.name}
            {current.size > 0 ? ` · ${formatFileSize(current.size)}` : ''}
            {attachments.length > 1 ? ` · ${idx + 1}/${attachments.length}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(current.kind === 'image' || current.kind === 'pdf') && (
            <button
              type="button"
              onClick={() => setZoom((z) => (z >= 2 ? 1 : z === 1 ? 1.5 : 2.2))}
              className="min-h-[38px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title={isBn ? 'জুম পরিবর্তন' : 'Toggle zoom'}
            >
              {zoom > 1 ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
              <span className="font-mono">{zoom}x</span>
            </button>
          )}

          {isNativeAndroid() && (
            <button
              type="button"
              disabled={openingNative}
              onClick={() => void handleDownloadOrOpen(true)}
              className="min-h-[38px] px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{openingNative ? '...' : isBn ? 'অ্যাপে খুলুন' : 'Open App'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleDownloadOrOpen(false)}
            className="min-h-[38px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isBn ? 'ডাউনলোড' : 'Download'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
            className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-800 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {actionHint && (
        <div className="px-4 py-1.5 bg-teal-900/60 text-teal-100 text-xs text-center shrink-0">
          {actionHint}
        </div>
      )}

      {/* Main Content Stage */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 overflow-auto">
        {attachments.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setIdx((i) => (i - 1 + attachments.length) % attachments.length);
              setZoom(1);
            }}
            aria-label="Previous"
            className="fixed left-2 sm:left-4 top-1/2 -translate-y-1/2 z-10 min-h-[44px] min-w-[44px] rounded-full bg-slate-900/85 border border-slate-700 text-white flex items-center justify-center hover:bg-teal-600 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {current.kind === 'pdf' ? (
          <InAppPdfViewer
            attachment={current}
            resolvedUrl={src}
            zoom={zoom}
            isBn={isBn}
            openingNative={openingNative}
            onOpenNative={() => void handleDownloadOrOpen(true)}
            onDownload={() => void handleDownloadOrOpen(false)}
          />
        ) : !src ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-slate-300 text-sm text-center max-w-sm space-y-2">
            <p className="font-semibold text-white">{current.name}</p>
            <p className="text-xs leading-relaxed text-slate-300">
              {current.url.startsWith('idb://')
                ? isBn
                  ? 'এই ফাইলটি আগে অন্য ব্রাউজার বা অ্যাপের লোকাল স্টোরেজে সেভ হয়েছিল (ফায়ারবেসে সিঙ্ক হয়নি)। যে ডিভাইস/অ্যাপ থেকে এটি সেভ করেছিলেন সেখান থেকে খুলতে পারবেন; নতুন ছবি আপলোড করলে তা সরাসরি ফায়ারবেসে সংরক্ষিত হবে।'
                  : 'This file was saved in local IndexedDB storage on another browser or device. Open it on that original device, or re-upload the image so it syncs via Firebase.'
                : isBn
                ? 'ফাইল লোড হচ্ছে অথবা এই ডিভাইসে সংরক্ষিত নেই।'
                : 'Loading attachment or unavailable on this device.'}
            </p>
          </div>
        ) : current.kind === 'image' ? (
          <div className="max-w-full max-h-full overflow-auto flex items-center justify-center">
            <img
              src={src}
              alt={current.name}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-h-[76vh] max-w-full object-contain rounded-xl transition-transform duration-150 select-none"
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center text-white space-y-3 max-w-sm">
            <FileText className="w-10 h-10 text-teal-400 mx-auto" />
            <p className="text-sm font-semibold break-all">{current.name}</p>
            <button
              type="button"
              onClick={() => void handleDownloadOrOpen(true)}
              className="min-h-[42px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{isBn ? 'ফাইল ডাউনলোড / খুলুন' : 'Download / Open File'}</span>
            </button>
          </div>
        )}

        {attachments.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setIdx((i) => (i + 1) % attachments.length);
              setZoom(1);
            }}
            aria-label="Next"
            className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 z-10 min-h-[44px] min-w-[44px] rounded-full bg-slate-900/85 border border-slate-700 text-white flex items-center justify-center hover:bg-teal-600 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip for Multi-Attachment Items */}
      {attachments.length > 1 && (
        <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-950/95 flex items-center gap-2 overflow-x-auto shrink-0">
          {attachments.map((att, i) => {
            const thumbSrc = resolvedUrls[att.url] || (att.url.startsWith('idb://') ? '' : att.url);
            const active = i === idx;
            return (
              <button
                key={att.id + i}
                type="button"
                onClick={() => {
                  setIdx(i);
                  setZoom(1);
                }}
                className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 flex items-center justify-center bg-slate-900 cursor-pointer ${
                  active ? 'border-teal-400' : 'border-slate-700 opacity-70 hover:opacity-100'
                }`}
              >
                {att.kind === 'image' && thumbSrc ? (
                  <img src={thumbSrc} alt={att.name} className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center text-[10px] text-slate-300 px-1">
                    <FileText className="w-4 h-4 text-teal-400" />
                    <span className="truncate max-w-[46px] mt-0.5">PDF</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
