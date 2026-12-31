import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowDown,
  Check,
  Copy,
  FileText,
  Film,
  Pencil,
  RotateCcw,
  Settings,
  Square,
  Volume2,
} from 'lucide-react';
import { STARTER_PROMPTS, formatFileSize } from '../constants/models';
import { DEFAULT_VOICE_NAME } from '../constants/voices';
import {
  speakSingleText,
  stopAllTtsPlayback,
  subscribeTtsPlayback,
} from '../utils/voiceAudio';
import type {
  GeneratedFileMetadata,
  GeneratedImageMetadata,
  Message,
  VoiceName,
} from '../types/chat';
import { CodexLogo } from './CodexLogo';
import { ErrorBoundary } from './ErrorBoundary';
import {
  FileGenerationStatusBar,
  FilePreviewModal,
  GeneratedFileCard,
} from './GeneratedFileCard';
import {
  GeneratedImageCard,
  ImageGenerationStatusCard,
  ImagePreviewModal,
} from './GeneratedImageCard';

const loadMarkdownMessage = () =>
  import('./MarkdownMessage').then((mod) => ({ default: mod.MarkdownMessage }));
const MarkdownMessage = lazy(loadMarkdownMessage);

const SMOOTH_EASE = [0.22, 1, 0.36, 1] as const;

interface ChatThreadProps {
  conversationKey?: string;
  messages: Message[];
  isStreaming: boolean;
  geminiConfigured: boolean | null;
  activeModelName: string;
  isStandalone?: boolean;
  voiceName?: VoiceName;
  voiceOutputEnabled?: boolean;
  onSelectStarter: (prompt: string) => void;
  onRegenerate: () => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onOpenSettings: () => void;
  onRequestEditFile?: (file: GeneratedFileMetadata) => void;
}

interface UserMessageRowProps {
  msg: Message;
  isStandalone: boolean;
  isNewlyAdded: boolean;
  isStreaming: boolean;
  isCopied: boolean;
  isEditing: boolean;
  editDraft: string;
  onEditDraftChange: (value: string) => void;
  onStartEdit: (id: string, content: string) => void;
  onCancelEdit: () => void;
  onCommitEdit: (id: string) => void;
  onCopy: (id: string, text: string) => void;
}

const UserMessageRow = memo(function UserMessageRow({
  msg,
  isStandalone,
  isNewlyAdded,
  isStreaming,
  isCopied,
  isEditing,
  editDraft,
  onEditDraftChange,
  onStartEdit,
  onCancelEdit,
  onCommitEdit,
  onCopy,
}: UserMessageRowProps) {
  const hasAttachments = Boolean(msg.attachments && msg.attachments.length > 0);
  return (
    <motion.div
      initial={isNewlyAdded ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: SMOOTH_EASE }}
      className="group flex flex-col items-end"
    >
      {isEditing ? (
        <div className="w-full max-w-[90%] sm:max-w-[80%] rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-input)] p-3 space-y-2.5">
          <textarea
            rows={3}
            value={editDraft}
            onChange={(e) => onEditDraftChange(e.target.value)}
            className="codex-chat-text w-full resize-none bg-transparent text-[var(--cx-text)] focus:outline-none"
            autoFocus
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancelEdit}
              className="min-h-[36px] rounded-lg border border-[var(--cx-border-strong)] px-3 text-xs text-[var(--cx-text-body)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] active:scale-[0.98]"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => onCommitEdit(msg.id)}
              className="min-h-[36px] rounded-lg [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-3.5 text-xs font-medium text-[var(--cx-on-accent)] transition-[filter,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98]"
            >
              Сохранить и отправить
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            className={
              isStandalone
                ? 'max-w-[96%] sm:max-w-[88%] space-y-2'
                : 'max-w-[88%] sm:max-w-[78%] space-y-2'
            }
          >
            {hasAttachments && (
              <div className="flex flex-wrap justify-end gap-2">
                {msg.attachments!.map((att) =>
                  att.kind === 'image' && att.thumbnailUrl ? (
                    <div
                      key={att.id}
                      className="overflow-hidden rounded-2xl border border-[var(--cx-user-bubble-border)] bg-[var(--cx-card)]"
                    >
                      <img
                        src={att.thumbnailUrl}
                        alt={att.name}
                        className="max-h-48 max-w-[220px] object-cover"
                      />
                    </div>
                  ) : (
                    <div
                      key={att.id}
                      className="flex items-center gap-2.5 rounded-xl border border-[var(--cx-user-bubble-border)] bg-[var(--cx-user-bubble)] px-3 py-2 text-left"
                    >
                      {att.kind === 'video' ? (
                        <Film className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                      )}
                      <div className="min-w-0 max-w-[180px]">
                        <div className="truncate text-xs font-medium text-[var(--cx-text)]">
                          {att.name}
                        </div>
                        <div className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
                          {formatFileSize(att.size)}
                        </div>
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}

            {msg.content && (
              <div className="codex-chat-text rounded-2xl border border-[var(--cx-user-bubble-border)] bg-[var(--cx-user-bubble)] px-4 py-3 text-[var(--cx-text)] whitespace-pre-wrap break-words">
                {msg.content}
              </div>
            )}
          </div>

          <div className="mt-1.5 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]">
            {msg.content && (
              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                aria-label="Скопировать сообщение"
              >
                {isCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--cx-accent-text)]" />
                    <span className="text-[var(--cx-accent-text)]">Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Копировать</span>
                  </>
                )}
              </button>
            )}
            {!isStreaming && !hasAttachments && (
              <button
                type="button"
                onClick={() => onStartEdit(msg.id, msg.content)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                aria-label="Изменить сообщение"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Изменить</span>
              </button>
            )}
          </div>
        </>
      )}
    </motion.div>
  );
});

interface AssistantMessageRowProps {
  msg: Message;
  isLastAssistant: boolean;
  isStreaming: boolean;
  isNewlyAdded: boolean;
  isCopied: boolean;
  isSpeaking: boolean;
  ttsErrorText: string | null;
  geminiConfigured: boolean | null;
  voiceOutputEnabled: boolean;
  onCopy: (id: string, text: string) => void;
  onToggleSpeak: (id: string, content: string) => void;
  onRegenerate: () => void;
  onOpenSettings: () => void;
  onPreviewFile: (file: GeneratedFileMetadata) => void;
  onPreviewImage: (image: GeneratedImageMetadata) => void;
  onRequestEditFile?: (file: GeneratedFileMetadata) => void;
}

const AssistantMessageRow = memo(function AssistantMessageRow({
  msg,
  isLastAssistant,
  isStreaming,
  isNewlyAdded,
  isCopied,
  isSpeaking,
  ttsErrorText,
  geminiConfigured,
  voiceOutputEnabled,
  onCopy,
  onToggleSpeak,
  onRegenerate,
  onOpenSettings,
  onPreviewFile,
  onPreviewImage,
  onRequestEditFile,
}: AssistantMessageRowProps) {
  const currentlyStreaming = isStreaming && isLastAssistant;

  return (
    <motion.div
      initial={isNewlyAdded ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, ease: SMOOTH_EASE }}
      className="group flex items-start gap-3 sm:gap-4"
    >
      <div
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-[border-color,background-color,box-shadow] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          currentlyStreaming
            ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] shadow-sm [box-shadow:0_2px_10px_var(--cx-accent-glow)]'
            : 'border-[var(--cx-border)] bg-[var(--cx-surface)]'
        }`}
      >
        <CodexLogo size={20} />
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-xs text-[var(--cx-text-muted)]">
          <span className="font-[family-name:var(--font-display)] font-semibold text-[var(--cx-text)]">
            Codex AI
          </span>
          {msg.model && (
            <>
              <span aria-hidden="true">·</span>
              <span>{msg.model}</span>
            </>
          )}
          {currentlyStreaming && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--cx-accent-text)]">Отвечает</span>
            </>
          )}
        </div>

        {msg.error ||
        (!currentlyStreaming &&
          !(msg.content || '').trim() &&
          !(msg.generatedFiles && msg.generatedFiles.length > 0) &&
          !(msg.generatedImages && msg.generatedImages.length > 0)) ? (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-[var(--cx-text)] space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <p className="leading-relaxed">
                {(msg.content || '').trim() ||
                  'Не удалось получить ответ от сервера. Нажмите «Повторить».'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 text-xs font-medium text-[var(--cx-text)] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-rose-500/25 active:scale-[0.98]"
              >
                <RotateCcw className="h-3.5 w-3.5 text-rose-500" />
                <span>Повторить</span>
              </button>
              {geminiConfigured === false && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-card)] px-3 text-xs font-medium text-[var(--cx-text-body)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] active:scale-[0.98]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>Настройки API</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {currentlyStreaming && msg.fileStatus && msg.fileStatus.stage !== 'done' && (
              <FileGenerationStatusBar status={msg.fileStatus} />
            )}

            {currentlyStreaming && msg.imageStatus && msg.imageStatus.stage !== 'done' && (
              <ImageGenerationStatusCard status={msg.imageStatus} />
            )}

            {((msg.content || '').length > 0 || (currentlyStreaming && !msg.fileStatus && !msg.imageStatus)) && (
              <ErrorBoundary
                fallback={() => (
                  <div className="codex-chat-text whitespace-pre-wrap text-[var(--cx-text)] break-words">
                    {msg.content}
                  </div>
                )}
              >
                <Suspense
                  fallback={
                    <div className="codex-chat-text whitespace-pre-wrap text-[var(--cx-text)] break-words">
                      {msg.content}
                    </div>
                  }
                >
                  <MarkdownMessage
                    content={msg.content}
                    isStreaming={currentlyStreaming && !msg.fileStatus && !msg.imageStatus}
                  />
                </Suspense>
              </ErrorBoundary>
            )}

            {msg.generatedImages && msg.generatedImages.length > 0 && (
              <div className="space-y-2.5">
                {msg.generatedImages.map((img) => (
                  <GeneratedImageCard
                    key={img.id}
                    image={img}
                    onOpen={onPreviewImage}
                  />
                ))}
              </div>
            )}

            {msg.generatedFiles && msg.generatedFiles.length > 0 && (
              <div className="space-y-2">
                {msg.generatedFiles.map((file) => (
                  <GeneratedFileCard
                    key={file.id}
                    file={file}
                    onPreview={onPreviewFile}
                    onRequestEdit={onRequestEditFile}
                  />
                ))}
              </div>
            )}

            {!currentlyStreaming && (msg.content || '').length > 0 && (
              <>
                <div className="mt-2.5 flex flex-wrap items-center gap-1 opacity-100 sm:opacity-75 sm:group-hover:opacity-100 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]">
                  <button
                    type="button"
                    onClick={() => onCopy(msg.id, msg.content)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                    aria-label="Скопировать ответ"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--cx-accent-text)]" />
                        <span className="text-[var(--cx-accent-text)]">Скопировано</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Копировать</span>
                      </>
                    )}
                  </button>

                  {voiceOutputEnabled && (
                    <button
                      type="button"
                      onClick={() => onToggleSpeak(msg.id, msg.content)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 ${
                        isSpeaking
                          ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]'
                          : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]'
                      }`}
                      aria-label={
                        isSpeaking
                          ? 'Остановить озвучивание'
                          : 'Озвучить ответ'
                      }
                    >
                      {isSpeaking ? (
                        <>
                          <Square className="h-3 w-3 fill-current" />
                          <span>Остановить</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Озвучить</span>
                        </>
                      )}
                    </button>
                  )}

                  {isLastAssistant && !isStreaming && (
                    <button
                      type="button"
                      onClick={onRegenerate}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                      aria-label="Сгенерировать заново"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Заново</span>
                    </button>
                  )}
                </div>

                {ttsErrorText && (
                  <div className="mt-1.5 text-xs text-rose-400">
                    {ttsErrorText}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
});

export function ChatThread({
  conversationKey = 'default',
  messages,
  isStreaming,
  geminiConfigured,
  activeModelName,
  isStandalone = false,
  voiceName = DEFAULT_VOICE_NAME,
  voiceOutputEnabled = true,
  onSelectStarter,
  onRegenerate,
  onEditMessage,
  onOpenSettings,
  onRequestEditFile,
}: ChatThreadProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const contentWrapperRef = useRef<HTMLDivElement | null>(null);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const autoScrollRef = useRef<boolean>(true);
  const programmaticScrollUntilRef = useRef<number>(0);
  const copyTimerRef = useRef<number | null>(null);
  const prevConvKeyRef = useRef<string>(conversationKey);
  const seenIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));

  if (prevConvKeyRef.current !== conversationKey) {
    prevConvKeyRef.current = conversationKey;
    seenIdsRef.current = new Set(messages.map((m) => m.id));
  }

  const [autoScroll, setAutoScroll] = useState(true);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [ttsErrorMsgId, setTtsErrorMsgId] = useState<string | null>(null);

  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(() => {
        void loadMarkdownMessage();
      }, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => {
      void loadMarkdownMessage();
    }, 600);
    return () => window.clearTimeout(timer);
  }, []);
  const [ttsErrorText, setTtsErrorText] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<GeneratedFileMetadata | null>(null);
  const [previewImage, setPreviewImage] = useState<GeneratedImageMetadata | null>(null);

  autoScrollRef.current = autoScroll;

  const stopScrollLoop = useCallback(() => {
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    lastFrameTimeRef.current = 0;
  }, []);

  const scheduleSmoothFollow = useCallback(() => {
    if (!autoScrollRef.current) return;
    if (scrollRafRef.current !== null) return;

    const animateStep = (now: number) => {
      const el = scrollContainerRef.current;
      if (!el || !autoScrollRef.current) {
        scrollRafRef.current = null;
        lastFrameTimeRef.current = 0;
        return;
      }

      const dt = lastFrameTimeRef.current
        ? Math.min(0.05, Math.max(0.004, (now - lastFrameTimeRef.current) / 1000))
        : 1 / 60;
      lastFrameTimeRef.current = now;

      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      const diff = target - el.scrollTop;

      if (diff <= 0.75) {
        el.scrollTop = target;
        scrollRafRef.current = null;
        lastFrameTimeRef.current = 0;
        return;
      }

      // Snap only on very large initial jumps; otherwise glide with frame-rate-independent damping
      if (diff > 900 && !isStreaming) {
        el.scrollTop = target;
        scrollRafRef.current = null;
        lastFrameTimeRef.current = 0;
        return;
      }

      const factor = 1 - Math.exp(-15 * dt);
      el.scrollTop += Math.max(0.8, diff * factor);
      scrollRafRef.current = window.requestAnimationFrame(animateStep);
    };

    scrollRafRef.current = window.requestAnimationFrame(animateStep);
  }, [isStreaming]);

  useEffect(() => {
    return () => {
      stopScrollLoop();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [stopScrollLoop]);

  useEffect(() => {
    for (const m of messages) {
      seenIdsRef.current.add(m.id);
    }
  }, [messages]);

  useEffect(() => {
    return subscribeTtsPlayback((playingId) => {
      setSpeakingMsgId(playingId);
    });
  }, []);

  const handleToggleSpeakMessage = useCallback(
    async (msgId: string, content: string) => {
      const key = `msg_${msgId}`;
      if (speakingMsgId === key) {
        stopAllTtsPlayback();
        return;
      }
      setTtsErrorMsgId(null);
      setTtsErrorText(null);
      try {
        await speakSingleText(key, content, voiceName);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setTtsErrorMsgId(msgId);
        setTtsErrorText(
          err instanceof Error ? err.message : 'Не удалось озвучить сообщение.',
        );
      }
    },
    [speakingMsgId, voiceName],
  );

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    if (Date.now() < programmaticScrollUntilRef.current && !nearBottom) {
      return;
    }
    if (nearBottom) {
      programmaticScrollUntilRef.current = 0;
    } else if (scrollRafRef.current !== null) {
      stopScrollLoop();
    }
    autoScrollRef.current = nearBottom;
    setAutoScroll((prev) => (prev === nearBottom ? prev : nearBottom));
    const shouldShowBtn = !nearBottom && messages.length > 0;
    setShowScrollButton((prev) => (prev === shouldShowBtn ? prev : shouldShowBtn));
  }, [messages.length, stopScrollLoop]);

  useEffect(() => {
    programmaticScrollUntilRef.current = 0;
    autoScrollRef.current = true;
    setAutoScroll(true);
    setShowScrollButton(false);
    stopScrollLoop();
  }, [conversationKey, stopScrollLoop]);

  // Smoothly follow growing content (streaming tokens, expanded file cards, loaded images)
  useEffect(() => {
    if (!autoScroll) return;
    scheduleSmoothFollow();
  }, [messages, isStreaming, autoScroll, scheduleSmoothFollow]);

  useEffect(() => {
    const contentEl = contentWrapperRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (autoScrollRef.current) {
        scheduleSmoothFollow();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [conversationKey, messages.length > 0, scheduleSmoothFollow]);

  const scrollToBottom = useCallback(() => {
    programmaticScrollUntilRef.current = Date.now() + 750;
    autoScrollRef.current = true;
    setAutoScroll(true);
    setShowScrollButton(false);
    stopScrollLoop();
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [stopScrollLoop]);

  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedId(id);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId(null);
      }, 1800);
    } catch {
      // Буфер обмена недоступен
    }
  }, []);

  const handleStartEdit = useCallback((id: string, content: string) => {
    setEditingId(id);
    setEditDraft(content);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const editDraftRef = useRef(editDraft);
  editDraftRef.current = editDraft;

  const handleCommitEdit = useCallback(
    (id: string) => {
      const trimmed = editDraftRef.current.trim();
      if (trimmed) {
        onEditMessage(id, trimmed);
      }
      setEditingId(null);
    },
    [onEditMessage],
  );

  const handleToggleSpeakStable = useCallback(
    (msgId: string, content: string) => {
      void handleToggleSpeakMessage(msgId, content);
    },
    [handleToggleSpeakMessage],
  );

  if (messages.length === 0) {
    return (
      <div
        className={
          isStandalone
            ? 'flex-1 min-h-0 overflow-y-auto cx-smooth-scroll px-1.5 pt-3 pb-2 sm:px-5 sm:py-5'
            : 'flex-1 overflow-y-auto cx-smooth-scroll px-4 py-6 sm:px-6'
        }
      >
        <div
          className={
            isStandalone
              ? 'flex min-h-full w-full flex-col items-center justify-between gap-3 py-1 sm:justify-center sm:gap-0 sm:py-4'
              : 'mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center py-6'
          }
        >
          <motion.div
            key={`hero-${conversationKey}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: SMOOTH_EASE }}
            className={isStandalone ? 'my-auto flex w-full flex-col items-center pt-2 pb-1' : 'flex flex-col items-center'}
          >
            <div className="mb-3.5 sm:mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] shadow-lg [box-shadow:0_8px_24px_var(--cx-accent-glow)]">
              <CodexLogo size={32} />
            </div>

            <h1
              className="text-center font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-bold tracking-tight text-[var(--cx-text)]"
              style={{ textWrap: 'balance' }}
            >
              CodexAi
            </h1>
            <p
              className="mt-1.5 text-center font-[family-name:var(--font-display)] text-lg sm:text-xl font-medium text-[var(--cx-text-body)]"
              style={{ textWrap: 'balance' }}
            >
              Чем помочь сегодня?
            </p>
            <p
              className={`mt-2 text-center text-sm text-[var(--cx-text-muted)] ${
                isStandalone ? 'max-w-xl px-1' : 'max-w-md'
              }`}
            >
              Ассистент CodexAi ({activeModelName}). Создаю настоящие файлы (PPTX, XLSX, DOCX, PDF, ODS, CSV, HTML, JSON, XML), разбираю документы, фото и видео.
            </p>

            {geminiConfigured === false && (
              <div
                className={`mt-5 sm:mt-6 w-full rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3.5 text-left ${
                  isStandalone ? '' : 'max-w-xl'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-500" />
                    <div className="text-xs leading-relaxed text-[var(--cx-text-body)]">
                      <span className="font-semibold text-[var(--cx-text)]">Для живых ответов нужен ключ Gemini API.</span>{' '}
                      Добавьте <span className="font-mono text-[var(--cx-accent-text)]">GEMINI_API_KEY</span> в разделе Secrets или переменных окружения.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 text-xs font-medium text-[var(--cx-text)] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-amber-500/25 active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <Settings className="h-3.5 w-3.5 text-amber-500" />
                    <span>Подробнее</span>
                  </button>
                </div>
              </div>
            )}
          </motion.div>

          <div
            className={
              isStandalone
                ? 'mt-1 sm:mt-8 grid w-full flex-1 sm:flex-initial grid-cols-1 auto-rows-fr gap-2 sm:gap-3 sm:grid-cols-2 lg:grid-cols-4'
                : 'mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2'
            }
          >
            {STARTER_PROMPTS.map((item, idx) => (
              <motion.button
                key={item.title}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.28,
                  delay: 0.04 + idx * 0.04,
                  ease: SMOOTH_EASE,
                }}
                onClick={() => onSelectStarter(item.prompt)}
                className={
                  isStandalone
                    ? 'group flex min-h-[76px] sm:min-h-[96px] h-full w-full flex-col justify-between rounded-xl sm:rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-card)] px-3.5 py-3 sm:p-4 text-left transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] hover:-translate-y-0.5 active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]'
                    : 'group flex min-h-[76px] flex-col justify-between rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-card)] p-4 text-left transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] hover:-translate-y-0.5 active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]'
                }
              >
                <div className="text-sm font-medium text-[var(--cx-text)] group-hover:text-[var(--cx-accent-text)] transition-colors duration-150">
                  {item.title}
                </div>
                <div className="mt-1 text-xs leading-relaxed text-[var(--cx-text-muted)]">
                  {item.subtitle}
                </div>
              </motion.button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  let lastAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') {
      lastAssistantId = messages[i].id;
      break;
    }
  }

  return (
    <div className={isStandalone ? 'relative flex-1 min-h-0 overflow-hidden' : 'relative flex-1 overflow-hidden'}>
      <div
        ref={scrollContainerRef}
        data-chat-scroll="true"
        onScroll={handleScroll}
        className={
          isStandalone
            ? 'h-full overflow-y-auto cx-scroll-area px-2 py-3 sm:px-5 lg:px-6 sm:py-4'
            : 'h-full overflow-y-auto cx-scroll-area px-3 py-5 sm:px-6'
        }
      >
        <motion.div
          ref={contentWrapperRef}
          key={conversationKey}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: SMOOTH_EASE }}
          className={
            isStandalone
              ? 'w-full space-y-4 sm:space-y-5 pb-3'
              : 'mx-auto max-w-3xl space-y-6 pb-6'
          }
        >
          {messages.map((msg) => {
            const isNewlyAdded = !seenIdsRef.current.has(msg.id);

            if (msg.role === 'user') {
              return (
                <UserMessageRow
                  key={msg.id}
                  msg={msg}
                  isStandalone={isStandalone}
                  isNewlyAdded={isNewlyAdded}
                  isStreaming={isStreaming}
                  isCopied={copiedId === msg.id}
                  isEditing={editingId === msg.id}
                  editDraft={editingId === msg.id ? editDraft : ''}
                  onEditDraftChange={setEditDraft}
                  onStartEdit={handleStartEdit}
                  onCancelEdit={handleCancelEdit}
                  onCommitEdit={handleCommitEdit}
                  onCopy={handleCopy}
                />
              );
            }

            return (
              <AssistantMessageRow
                key={msg.id}
                msg={msg}
                isLastAssistant={msg.id === lastAssistantId}
                isStreaming={isStreaming}
                isNewlyAdded={isNewlyAdded}
                isCopied={copiedId === msg.id}
                isSpeaking={speakingMsgId === `msg_${msg.id}`}
                ttsErrorText={ttsErrorMsgId === msg.id ? ttsErrorText : null}
                geminiConfigured={geminiConfigured}
                voiceOutputEnabled={voiceOutputEnabled}
                onCopy={handleCopy}
                onToggleSpeak={handleToggleSpeakStable}
                onRegenerate={onRegenerate}
                onOpenSettings={onOpenSettings}
                onPreviewFile={setPreviewFile}
                onPreviewImage={setPreviewImage}
                onRequestEditFile={onRequestEditFile}
              />
            );
          })}
          <div ref={bottomAnchorRef} className="h-1" />
        </motion.div>
      </div>

      <AnimatePresence>
        {showScrollButton && (
          <motion.button
            key="scroll-bottom-btn"
            type="button"
            initial={{ opacity: 0, y: 10, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.9 }}
            transition={{ duration: 0.2, ease: SMOOTH_EASE }}
            onClick={scrollToBottom}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--cx-border-strong)] bg-[var(--cx-input)]/95 text-[var(--cx-text)] shadow-lg will-change-transform transition-[transform,border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-105 hover:border-[var(--cx-accent-border)] active:scale-95"
            aria-label="Прокрутить вниз"
          >
            <ArrowDown className="h-4.5 w-4.5" />
          </motion.button>
        )}
      </AnimatePresence>
      {previewFile && (
        <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      )}
      <ImagePreviewModal image={previewImage} onClose={() => setPreviewImage(null)} />
    </div>
  );
}
