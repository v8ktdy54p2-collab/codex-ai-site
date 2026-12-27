import { memo, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Presentation,
  X,
} from 'lucide-react';
import { formatFileSize } from '../constants/models';
import type {
  FileGenerationStatus,
  GeneratedFileFormat,
  GeneratedFileMetadata,
} from '../types/chat';

const FORMAT_BADGE_MAP: Record<
  GeneratedFileFormat,
  { label: string; bg: string; text: string; border: string; kind: 'doc' | 'slides' | 'sheet' | 'code' }
> = {
  docx: {
    label: 'DOCX',
    bg: 'bg-blue-500/15',
    text: 'text-blue-400',
    border: 'border-blue-500/30',
    kind: 'doc',
  },
  pdf: {
    label: 'PDF',
    bg: 'bg-rose-500/15',
    text: 'text-rose-400',
    border: 'border-rose-500/30',
    kind: 'doc',
  },
  pdf_presentation: {
    label: 'PDF-слайды',
    bg: 'bg-rose-500/15',
    text: 'text-rose-300',
    border: 'border-rose-500/30',
    kind: 'slides',
  },
  txt: {
    label: 'TXT',
    bg: 'bg-slate-500/15',
    text: 'text-slate-300',
    border: 'border-slate-500/30',
    kind: 'doc',
  },
  rtf: {
    label: 'RTF',
    bg: 'bg-indigo-500/15',
    text: 'text-indigo-300',
    border: 'border-indigo-500/30',
    kind: 'doc',
  },
  md: {
    label: 'MD',
    bg: 'bg-sky-500/15',
    text: 'text-sky-300',
    border: 'border-sky-500/30',
    kind: 'doc',
  },
  pptx: {
    label: 'PPTX',
    bg: 'bg-orange-500/15',
    text: 'text-orange-400',
    border: 'border-orange-500/30',
    kind: 'slides',
  },
  xlsx: {
    label: 'XLSX',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-400',
    border: 'border-emerald-500/30',
    kind: 'sheet',
  },
  csv: {
    label: 'CSV',
    bg: 'bg-teal-500/15',
    text: 'text-teal-300',
    border: 'border-teal-500/30',
    kind: 'sheet',
  },
  ods: {
    label: 'ODS',
    bg: 'bg-green-500/15',
    text: 'text-green-400',
    border: 'border-green-500/30',
    kind: 'sheet',
  },
  html: {
    label: 'HTML',
    bg: 'bg-amber-500/15',
    text: 'text-amber-300',
    border: 'border-amber-500/30',
    kind: 'code',
  },
  json: {
    label: 'JSON',
    bg: 'bg-cyan-500/15',
    text: 'text-cyan-300',
    border: 'border-cyan-500/30',
    kind: 'code',
  },
  xml: {
    label: 'XML',
    bg: 'bg-violet-500/15',
    text: 'text-violet-300',
    border: 'border-violet-500/30',
    kind: 'code',
  },
};

function FormatIcon({ kind, className }: { kind: 'doc' | 'slides' | 'sheet' | 'code'; className?: string }) {
  switch (kind) {
    case 'slides':
      return <Presentation className={className} />;
    case 'sheet':
      return <FileSpreadsheet className={className} />;
    case 'code':
      return <FileCode2 className={className} />;
    default:
      return <FileText className={className} />;
  }
}

export function buildFileDownloadUrl(file: GeneratedFileMetadata): string {
  const qs = file.downloadToken ? `?t=${encodeURIComponent(file.downloadToken)}` : '';
  return `/api/files/${encodeURIComponent(file.id)}/download${qs}`;
}

export function buildFilePreviewUrl(file: GeneratedFileMetadata): string {
  const qs = file.downloadToken ? `?t=${encodeURIComponent(file.downloadToken)}` : '';
  return `/api/files/${encodeURIComponent(file.id)}/preview${qs}`;
}

function getUnitLabel(format: GeneratedFileFormat, pageCount: number): string | null {
  if (!pageCount || pageCount <= 0) return null;
  if (format === 'pptx' || format === 'pdf_presentation') {
    return `${pageCount} слайд.`;
  }
  if (format === 'xlsx' || format === 'ods' || format === 'csv') {
    return `${pageCount} лист.`;
  }
  if (format === 'pdf' || format === 'docx') {
    return `~${pageCount} стр.`;
  }
  return null;
}

export function FileGenerationStatusBar({ status }: { status: FileGenerationStatus }) {
  const badge = FORMAT_BADGE_MAP[status.format] ?? FORMAT_BADGE_MAP.docx;
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="mb-3 flex items-center gap-3 rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3.5 py-2.5 text-sm text-[var(--cx-text)]"
    >
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--cx-accent-text)]" />
      <span className="min-w-0 flex-1 truncate">{status.label}</span>
      <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${badge.bg} ${badge.text} ${badge.border}`}>
        {badge.label}
      </span>
    </motion.div>
  );
}

interface GeneratedFileCardProps {
  file: GeneratedFileMetadata;
  onPreview: (file: GeneratedFileMetadata) => void;
  onRequestEdit?: (file: GeneratedFileMetadata) => void;
}

export const GeneratedFileCard = memo(function GeneratedFileCard({
  file,
  onPreview,
  onRequestEdit,
}: GeneratedFileCardProps) {
  const badge = FORMAT_BADGE_MAP[file.format] ?? FORMAT_BADGE_MAP.docx;
  const unitLabel = getUnitLabel(file.format, file.pageCount);
  const downloadHref = buildFileDownloadUrl(file);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch(downloadHref, { credentials: 'include' });
      if (!res.ok) {
        let msg = 'Не удалось скачать файл. Попробуйте обновить страницу или запросить файл снова.';
        try {
          const errData = (await res.json()) as { error?: unknown };
          if (typeof errData?.error === 'string' && errData.error.trim()) {
            msg = errData.error.trim();
          }
        } catch {
          // keep default message
        }
        setDownloadError(msg);
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch {
      setDownloadError('Сбой соединения при скачивании файла. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="mt-3 rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-card)] p-3.5 shadow-sm transition-colors duration-200 hover:border-[var(--cx-accent-border)]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${badge.bg} ${badge.text} ${badge.border}`}
        >
          <FormatIcon kind={badge.kind} className="h-5 w-5" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-[var(--cx-text)]">
              {file.filename}
            </span>
            <span
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${badge.bg} ${badge.text} ${badge.border}`}
            >
              {badge.label}
            </span>
            {file.version > 1 && (
              <span className="rounded-md border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--cx-accent-text)]">
                v{file.version}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--cx-text-muted)]">
            {file.size > 0 && <span className="tabular-nums">{formatFileSize(file.size)}</span>}
            {unitLabel && <span>• {unitLabel}</span>}
            {file.hasCharts && (
              <span className="inline-flex items-center gap-1 text-[var(--cx-text-body)]">
                • <BarChart3 className="h-3 w-3 text-[var(--cx-accent-text)]" /> графики
              </span>
            )}
            {file.hasImages && (
              <span className="inline-flex items-center gap-1 text-[var(--cx-text-body)]">
                • <ImageIcon className="h-3 w-3 text-[var(--cx-accent-text)]" /> дизайн
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          <button
            type="button"
            onClick={() => onPreview(file)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 text-xs font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Просмотр</span>
          </button>

          {onRequestEdit && (
            <button
              type="button"
              onClick={() => onRequestEdit(file)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 text-xs font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Изменить</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-3.5 text-xs font-semibold text-[var(--cx-on-accent)] shadow-sm transition-[filter,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>Скачать</span>
          </button>
        </div>
      </div>
      {downloadError && (
        <p className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {downloadError}
        </p>
      )}
    </motion.div>
  );
});

interface PreviewPayload {
  id: string;
  filename: string;
  format: GeneratedFileFormat;
  title: string;
  summary: string;
  version: number;
  size: number;
  pageCount: number;
  previewKind: 'text' | 'html' | 'slides' | 'table' | 'document' | 'none';
  textContent?: string;
  slides?: Array<{
    layout: string;
    title: string;
    subtitle?: string;
    badge?: string;
    bullets?: string[];
    leftTitle?: string;
    leftBullets?: string[];
    rightTitle?: string;
    rightBullets?: string[];
    stats?: Array<{ value: string; label: string; detail?: string }>;
    timeline?: Array<{ step: string; title: string; description: string }>;
    table?: { headers: string[]; rows: Array<Array<string | number>> };
    quoteText?: string;
    quoteAuthor?: string;
  }>;
  sheets?: Array<{
    name: string;
    headers: string[];
    rows: string[][];
    summaryRow?: string[];
    chartsCount: number;
  }>;
  sections?: Array<{
    heading: string;
    paragraphs?: string[];
    bullets?: string[];
    numberedList?: string[];
    checklist?: Array<{ text: string; done?: boolean }>;
    callout?: { title?: string; text: string };
    table?: { headers: string[]; rows: Array<Array<string | number>> };
  }>;
}

export function FilePreviewModal({
  file,
  onClose,
}: {
  file: GeneratedFileMetadata | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PreviewPayload | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  useEffect(() => {
    if (!file) {
      setData(null);
      setError(null);
      setActiveSheetIdx(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setActiveSheetIdx(0);
    fetch(buildFilePreviewUrl(file), { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error || 'Не удалось загрузить предпросмотр файла.');
        }
        return (await res.json()) as PreviewPayload;
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Ошибка загрузки предпросмотра.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  const badge = file ? FORMAT_BADGE_MAP[file.format] ?? FORMAT_BADGE_MAP.docx : null;

  return (
    <AnimatePresence>
      {file && badge && (
        <motion.div
          key="file-preview-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-3 sm:p-6"
          onClick={onClose}
        >
          <motion.div
            key="file-preview-dialog"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] shadow-2xl will-change-transform"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-[var(--cx-border)] px-4 py-3 sm:px-5">
              <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${badge.bg} ${badge.text} ${badge.border}`}>
                <FormatIcon kind={badge.kind} className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="truncate text-sm font-semibold text-[var(--cx-text)]">
                    {file.filename}
                  </h3>
                  <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${badge.bg} ${badge.text} ${badge.border}`}>
                    {badge.label}
                  </span>
                </div>
                {file.summary && (
                  <p className="truncate text-xs text-[var(--cx-text-muted)]">{file.summary}</p>
                )}
              </div>
              <a
                href={buildFileDownloadUrl(file)}
                download={file.filename}
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-3 text-xs font-semibold text-[var(--cx-on-accent)] hover:brightness-110"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Скачать</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                aria-label="Закрыть предпросмотр"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto cx-scroll-area p-4 sm:p-5">
              {loading && (
                <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-[var(--cx-text-muted)]">
                  <Loader2 className="h-4.5 w-4.5 animate-spin text-[var(--cx-accent-text)]" />
                  <span>Загружаю содержимое файла…</span>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-[var(--cx-text)]">
                  {error}
                </div>
              )}

              {!loading && !error && data?.previewKind === 'html' && (
                <iframe
                  title={file.filename}
                  sandbox=""
                  srcDoc={data.textContent || ''}
                  className="h-[62vh] w-full rounded-xl border border-[var(--cx-border)] bg-white"
                />
              )}

              {!loading && !error && data?.previewKind === 'text' && (
                <pre className="max-h-[64vh] overflow-auto rounded-xl border border-[var(--cx-border)] bg-[var(--cx-code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--cx-text-body)] whitespace-pre-wrap break-words">
                  {data.textContent}
                </pre>
              )}

              {!loading && !error && data?.previewKind === 'slides' && data.slides && (
                <div className="space-y-4">
                  {data.slides.map((sl, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-card)] p-4 sm:p-5"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[var(--cx-text-muted)]">
                        <span className="font-semibold uppercase tracking-wide text-[var(--cx-accent-text)]">
                          Слайд {idx + 1} {sl.badge ? `· ${sl.badge}` : ''}
                        </span>
                        <span>{sl.layout}</span>
                      </div>
                      <h4 className="text-base font-bold text-[var(--cx-text)]">{sl.title}</h4>
                      {sl.subtitle && (
                        <p className="mt-1 text-sm text-[var(--cx-text-muted)]">{sl.subtitle}</p>
                      )}
                      {sl.bullets && sl.bullets.length > 0 && (
                        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-[var(--cx-text-body)]">
                          {sl.bullets.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      )}
                      {(sl.leftBullets?.length || sl.rightBullets?.length) && (
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3">
                            <div className="mb-1.5 text-xs font-semibold text-[var(--cx-text)]">
                              {sl.leftTitle || 'Колонка 1'}
                            </div>
                            <ul className="list-disc space-y-1 pl-4 text-xs text-[var(--cx-text-body)]">
                              {(sl.leftBullets || []).map((b, bi) => (
                                <li key={bi}>{b}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3">
                            <div className="mb-1.5 text-xs font-semibold text-[var(--cx-text)]">
                              {sl.rightTitle || 'Колонка 2'}
                            </div>
                            <ul className="list-disc space-y-1 pl-4 text-xs text-[var(--cx-text-body)]">
                              {(sl.rightBullets || []).map((b, bi) => (
                                <li key={bi}>{b}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}
                      {sl.stats && sl.stats.length > 0 && (
                        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          {sl.stats.map((st, si) => (
                            <div key={si} className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 text-center">
                              <div className="text-lg font-bold text-[var(--cx-accent-text)]">{st.value}</div>
                              <div className="text-xs font-medium text-[var(--cx-text)]">{st.label}</div>
                              {st.detail && <div className="mt-0.5 text-[11px] text-[var(--cx-text-muted)]">{st.detail}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                      {sl.quoteText && (
                        <blockquote className="mt-3 border-l-2 border-[var(--cx-accent)] pl-3 text-sm italic text-[var(--cx-text-body)]">
                          «{sl.quoteText}»{sl.quoteAuthor ? ` — ${sl.quoteAuthor}` : ''}
                        </blockquote>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!loading && !error && data?.previewKind === 'table' && data.sheets && data.sheets.length > 0 && (
                <div className="space-y-3">
                  {data.sheets.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {data.sheets.map((sh, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveSheetIdx(idx)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            activeSheetIdx === idx
                              ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]'
                              : 'border-[var(--cx-border)] bg-[var(--cx-card)] text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]'
                          }`}
                        >
                          {sh.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const sheet = data.sheets[Math.min(activeSheetIdx, data.sheets.length - 1)];
                    return (
                      <div className="overflow-x-auto rounded-xl border border-[var(--cx-border)]">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="bg-[var(--cx-active)] text-[var(--cx-text)]">
                              {sheet.headers.map((h, ci) => (
                                <th key={ci} className="border-b border-[var(--cx-border)] px-3 py-2 font-semibold whitespace-nowrap">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sheet.rows.map((row, ri) => (
                              <tr key={ri} className="odd:bg-[var(--cx-surface)] even:bg-[var(--cx-card)]">
                                {sheet.headers.map((_, ci) => (
                                  <td key={ci} className="border-b border-[var(--cx-border)] px-3 py-1.5 text-[var(--cx-text-body)] whitespace-nowrap">
                                    {row[ci] ?? ''}
                                  </td>
                                ))}
                              </tr>
                            ))}
                            {sheet.summaryRow && (
                              <tr className="bg-[var(--cx-accent-soft)] font-semibold text-[var(--cx-text)]">
                                {sheet.headers.map((_, ci) => (
                                  <td key={ci} className="px-3 py-2 whitespace-nowrap">
                                    {sheet.summaryRow![ci] ?? ''}
                                  </td>
                                ))}
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>
              )}

              {!loading && !error && data?.previewKind === 'document' && data.sections && (
                <div className="space-y-5">
                  {data.sections.map((sec, idx) => (
                    <div key={idx} className="space-y-2">
                      <h4 className="border-b border-[var(--cx-border)] pb-1 text-base font-semibold text-[var(--cx-text)]">
                        {sec.heading}
                      </h4>
                      {(sec.paragraphs || []).map((p, pi) => (
                        <p key={pi} className="text-sm leading-relaxed text-[var(--cx-text-body)]">
                          {p}
                        </p>
                      ))}
                      {sec.bullets && sec.bullets.length > 0 && (
                        <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--cx-text-body)]">
                          {sec.bullets.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      )}
                      {sec.numberedList && sec.numberedList.length > 0 && (
                        <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--cx-text-body)]">
                          {sec.numberedList.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ol>
                      )}
                      {sec.checklist && sec.checklist.length > 0 && (
                        <ul className="space-y-1 text-sm text-[var(--cx-text-body)]">
                          {sec.checklist.map((c, ci) => (
                            <li key={ci}>{c.done ? '☑' : '☐'} {c.text}</li>
                          ))}
                        </ul>
                      )}
                      {sec.callout && (
                        <div className="rounded-xl border-l-4 border-[var(--cx-accent)] bg-[var(--cx-accent-soft)] p-3 text-xs text-[var(--cx-text-body)]">
                          {sec.callout.title && (
                            <div className="mb-1 font-semibold text-[var(--cx-text)]">
                              {sec.callout.title}
                            </div>
                          )}
                          <div>{sec.callout.text}</div>
                        </div>
                      )}
                      {sec.table && sec.table.headers.length > 0 && (
                        <div className="overflow-x-auto rounded-xl border border-[var(--cx-border)]">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="bg-[var(--cx-active)] text-[var(--cx-text)]">
                                {sec.table.headers.map((h, hi) => (
                                  <th key={hi} className="border-b border-[var(--cx-border)] px-3 py-2 font-semibold">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {sec.table.rows.map((r, ri) => (
                                <tr key={ri} className="odd:bg-[var(--cx-surface)] even:bg-[var(--cx-card)]">
                                  {sec.table!.headers.map((_, ci) => (
                                    <td key={ci} className="border-b border-[var(--cx-border)] px-3 py-1.5 text-[var(--cx-text-body)]">
                                      {String(r[ci] ?? '')}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
