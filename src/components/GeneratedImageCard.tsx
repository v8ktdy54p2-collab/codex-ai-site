import { memo, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Download,
  ImageOff,
  Loader2,
  Maximize2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatFileSize } from '../constants/models';
import type { GeneratedImageMetadata, ImageGenerationStatus } from '../types/chat';

export function buildImageViewUrl(image: GeneratedImageMetadata): string {
  const qs = image.downloadToken ? `?t=${encodeURIComponent(image.downloadToken)}` : '';
  return `/api/images/${encodeURIComponent(image.id)}/view${qs}`;
}

export function buildImageDownloadUrl(image: GeneratedImageMetadata): string {
  const qs = image.downloadToken ? `?t=${encodeURIComponent(image.downloadToken)}` : '';
  return `/api/images/${encodeURIComponent(image.id)}/download${qs}`;
}

async function saveGeneratedImageToDevice(image: GeneratedImageMetadata): Promise<void> {
  const downloadUrl = buildImageDownloadUrl(image);
  const res = await fetch(downloadUrl, { credentials: 'include' });
  if (!res.ok) {
    throw new Error('Не удалось загрузить изображение. Попробуйте обновить страницу.');
  }
  const blob = await res.blob();
  const safeName = image.filename || 'codex-image.png';

  // On iPhone/iPad Safari, Web Share with files opens the native sheet ("Save Image" to Photos)
  const nav = navigator as Navigator & {
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
    canShare?: (data: { files?: File[] }) => boolean;
  };
  const isTouchMobile =
    typeof window !== 'undefined' &&
    (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  if (isTouchMobile && typeof nav.share === 'function' && typeof File === 'function') {
    try {
      const file = new File([blob], safeName, { type: image.mimeType });
      if (!nav.canShare || nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: image.summary || safeName });
        return;
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      // Fall through to standard anchor download
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = safeName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export function ImageGenerationStatusCard({ status }: { status: ImageGenerationStatus }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="mb-3 w-full max-w-[340px] sm:max-w-[380px] overflow-hidden rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-surface)] shadow-sm"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--cx-card)]">
        <motion.div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(110deg, transparent 20%, var(--cx-accent-soft) 50%, transparent 80%)',
          }}
          animate={{ x: ['-100%', '100%'] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center">
          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]">
            <Sparkles className="h-5 w-5 text-[var(--cx-accent-text)] animate-pulse" />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-medium text-[var(--cx-text)]">
              {status.label || (status.stage === 'editing' ? 'Редактирую изображение…' : 'Создаю изображение…')}
            </div>
            <div className="text-xs text-[var(--cx-text-muted)]">
              Обычно это занимает несколько секунд
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

interface GeneratedImageCardProps {
  image: GeneratedImageMetadata;
  onOpen: (image: GeneratedImageMetadata) => void;
}

export const GeneratedImageCard = memo(function GeneratedImageCard({
  image,
  onOpen,
}: GeneratedImageCardProps) {
  const src = buildImageViewUrl(image);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const rawRatio =
    image.width > 0 && image.height > 0 ? image.width / image.height : 1;
  const clampedRatio = Math.max(0.65, Math.min(1.85, rawRatio));

  const handleSave = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (saving) return;
      setSaving(true);
      setSaveError(null);
      try {
        await saveGeneratedImageToDevice(image);
      } catch {
        setSaveError('Не удалось сохранить изображение. Попробуйте снова.');
      } finally {
        setSaving(false);
      }
    },
    [image, saving],
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="mt-2.5 w-full max-w-[340px] sm:max-w-[440px] overflow-hidden rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-surface)] shadow-sm transition-[border-color] duration-200 hover:border-[var(--cx-accent-border)]"
    >
      {failed ? (
        <div className="flex flex-col items-center justify-center gap-2 px-5 py-10 text-center bg-[var(--cx-card)]">
          <ImageOff className="h-6 w-6 text-[var(--cx-text-muted)]" />
          <p className="text-xs leading-relaxed text-[var(--cx-text-muted)]">
            Изображение больше недоступно на сервере. Попросите Codex AI создать его снова.
          </p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(image)}
          className="group/img relative block w-full overflow-hidden bg-[var(--cx-card)] text-left focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
          style={{ aspectRatio: String(clampedRatio) }}
          aria-label={`Открыть изображение: ${image.summary}`}
        >
          {!loaded && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[var(--cx-text-muted)]" />
            </div>
          )}
          <img
            src={src}
            alt={image.summary || 'Сгенерированное изображение'}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => {
              setLoaded(true);
              setFailed(true);
            }}
            className={`h-full w-full object-cover transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/img:scale-[1.015] ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/45 to-transparent opacity-0 transition-opacity duration-200 sm:group-hover/img:opacity-100" />
        </button>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cx-border)] px-3 py-2.5 bg-[var(--cx-surface)]">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-[var(--cx-text)]">
            {image.summary || 'Изображение'}
          </div>
          <div className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
            {image.width}×{image.height}
            {image.size > 0 ? ` · ${formatFileSize(image.size)}` : ''}
            {image.isEdit ? ' · Изменено' : ''}
          </div>
        </div>

        {!failed && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpen(image)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] px-2.5 text-xs font-medium text-[var(--cx-text-body)] transition-[background-color,color,transform] duration-150 hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
              aria-label="Открыть в полном размере"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Открыть</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2.5 text-xs font-medium text-[var(--cx-accent-text)] transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95 disabled:opacity-60"
              aria-label="Сохранить изображение"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Сохранить</span>
            </button>
          </div>
        )}
      </div>

      {saveError && (
        <div className="border-t border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-400">
          {saveError}
        </div>
      )}
    </motion.div>
  );
});

export function ImagePreviewModal({
  image,
  onClose,
}: {
  image: GeneratedImageMetadata | null;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, onClose]);

  const handleSave = async () => {
    if (!image || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveGeneratedImageToDevice(image);
    } catch {
      setSaveError('Не удалось сохранить изображение. Попробуйте снова.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {image && (
        <motion.div
          key="image-lightbox-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-black/88 p-3 sm:p-6 backdrop-blur-md"
          style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))', paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
          role="dialog"
          aria-modal="true"
          aria-label={image.summary || 'Просмотр изображения'}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-5xl items-center justify-between gap-3 pb-3"
          >
            <div className="min-w-0 flex-1 text-white">
              <div className="truncate text-sm font-medium">
                {image.summary || 'Сгенерированное изображение'}
              </div>
              <div className="text-xs text-white/65 tabular-nums">
                {image.width}×{image.height}
                {image.size > 0 ? ` · ${formatFileSize(image.size)}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/20 bg-white/12 px-3.5 text-xs font-medium text-white transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>Сохранить</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-white/20 bg-white/12 text-white transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95"
                aria-label="Закрыть просмотр"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex min-h-0 flex-1 w-full max-w-5xl items-center justify-center"
          >
            <img
              src={buildImageViewUrl(image)}
              alt={image.summary || 'Сгенерированное изображение'}
              className="max-h-[78dvh] max-w-full rounded-2xl object-contain shadow-2xl select-none"
            />
          </motion.div>

          {saveError && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mt-2 rounded-xl border border-rose-500/40 bg-rose-500/20 px-3.5 py-2 text-xs text-rose-100"
            >
              {saveError}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
