import type { AttachmentKind, ModelOption } from '../types/chat';

export const GEMINI_MODELS: ModelOption[] = [
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini Flash Lite',
    description: 'Рекомендуется для быстрого общения: мгновенные ответы, фото, PDF и видео.',
    supportsThinkingLevel: false,
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Flash',
    description: 'Продвинутое рассуждение для сложного анализа, кода, документов и видео.',
    supportsThinkingLevel: true,
  },
];

export interface StarterPrompt {
  title: string;
  subtitle: string;
  prompt: string;
}

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    title: 'Спроектировать архитектуру',
    subtitle: 'Сервисы, база данных и масштабирование',
    prompt:
      'Спроектируй масштабируемую архитектуру веб-сервиса для совместной работы в реальном времени: база данных, кэширование и WebSocket.',
  },
  {
    title: 'Написать код на TypeScript',
    subtitle: 'Надёжная функция с обработкой ошибок',
    prompt:
      'Напиши аккуратную функцию на TypeScript для повторных HTTP-запросов с экспоненциальной задержкой и поддержкой AbortSignal.',
  },
  {
    title: 'Объяснить сложную тему',
    subtitle: 'Простым языком с понятными примерами',
    prompt:
      'Объясни простыми словами, как работает протокол TLS 1.3 и почему HTTPS защищает данные при передаче.',
  },
  {
    title: 'Составить план запуска проекта',
    subtitle: 'Этапы, чек-лист и подготовка к публикации',
    prompt:
      'Составь пошаговый чек-лист запуска веб-приложения в продакшн: домен, безопасность, аналитика и проверка на мобильных устройствах.',
  },
];

export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const MAX_IMAGE_DOC_BYTES = 20 * 1024 * 1024; // 20 МБ
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 МБ

export const ACCEPTED_FILE_INPUT =
  'image/*,video/*,.pdf,.txt,.md,.csv,.json,.xml,.html,.htm,.rtf,.log,.docx,application/pdf,text/plain,text/xml,application/xml,text/html,application/rtf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'heif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'avi', 'mpeg', 'mpg', '3gp']);
const DOC_EXTS = new Set(['pdf', 'txt', 'md', 'csv', 'json', 'xml', 'html', 'htm', 'rtf', 'log', 'docx']);

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function validateAttachmentFile(
  file: File,
): { ok: true; kind: AttachmentKind } | { ok: false; error: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = (file.type || '').toLowerCase();

  let kind: AttachmentKind | null = null;
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    kind = 'image';
  } else if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    kind = 'video';
  } else if (
    mime === 'application/pdf' ||
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    mime === 'text/csv' ||
    mime === 'application/json' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    DOC_EXTS.has(ext)
  ) {
    kind = 'document';
  }

  if (!kind) {
    return {
      ok: false,
      error: `Формат файла «${file.name}» не поддерживается. Можно загружать фото, видео, PDF, TXT и DOCX.`,
    };
  }

  const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_DOC_BYTES;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      error: `Файл «${file.name}» слишком большой (${formatFileSize(file.size)}). Максимум для этого типа — ${maxMb} МБ.`,
    };
  }

  return { ok: true, kind };
}
