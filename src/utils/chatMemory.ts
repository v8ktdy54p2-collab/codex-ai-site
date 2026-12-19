import type { Conversation, MemoryCategory, MemoryItem } from '../types/chat';

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  profile: 'О вас',
  preference: 'Предпочтения',
  project: 'Работа и проекты',
  fact: 'Факты',
  other: 'Заметки',
};

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'profile',
  'preference',
  'project',
  'fact',
  'other',
]);

export function sanitizeMemoryCategory(raw: unknown): MemoryCategory {
  if (typeof raw === 'string' && VALID_CATEGORIES.has(raw as MemoryCategory)) {
    return raw as MemoryCategory;
  }
  return 'fact';
}

export function sanitizeMemoryContent(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 500);
}

export function shouldExtractMemories(userText: string): boolean {
  const clean = userText.trim();
  if (clean.length < 4 || clean.length > 2500) return false;

  // Явные команды запоминания/забывания или личные сведения
  return /(?:запомни|не\s+забудь|забудь|удали\s+из\s+памяти|учти\s+на\s+будущее|имей\s+в\s+виду|меня\s+зовут|мо[её]\s+имя|зови\s+меня|называй\s+меня|обращайся\s+ко\s+мне|я\s+из\s+|мне\s+\d{1,3}\s+(?:лет|год)|я\s+(?:работаю|учусь|живу|занимаюсь|увлекаюсь|пишу\s+на|разрабатываю|делаю|создаю|люблю|обожаю|ненавижу|предпочитаю|пользуюсь|использую|играю|смотрю|читаю|изучаю|хочу\s+чтобы\s+ты|всегда\s+отвечай)|у\s+меня\s+(?:есть|нет|проект|работа|задача|цель|бизнес|команда|собака|кот|кошка|машина|ноутбук|телефон|день\s+рождения)|мо[йяёи]\s+(?:имя|ник|профессия|работа|проект|город|страна|язык|стек|любим|цель|возраст|хобби|увлечен|сайт|канал|питомец|специальность)|\b(?:my name is|call me|i live in|i work as|i prefer|remember that|forget that)\b)/iu.test(
    clean,
  );
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export interface MemoryMutationPayload {
  add: Array<{ content: string; category: MemoryCategory }>;
  update: Array<{ id: string; content: string; category?: MemoryCategory }>;
  removeIds: string[];
}

export function extractDeterministicMemoryFallback(
  userText: string,
  existingMemories: MemoryItem[],
): MemoryMutationPayload {
  const result: MemoryMutationPayload = { add: [], update: [], removeIds: [] };
  const trimmed = userText.trim();
  if (!trimmed) return result;

  const ruNameMatch = trimmed.match(
    /(?:^|[\s,!.;—–-])(?:меня\s+зовут|мо[её]\s+имя(?:\s*(?:—|:|-|это))?|зови\s+меня|называй\s+меня|обращайся\s+ко\s+мне(?:\s+как)?)\s+([А-ЯЁA-Z][а-яёa-zA-Z-]{1,30})/iu,
  );
  const enNameMatch = !ruNameMatch
    ? trimmed.match(/\b(?:my name is|call me)\s+([A-ZА-ЯЁ][a-zA-Zа-яё-]{1,30})/i)
    : null;

  const rawName = (ruNameMatch?.[1] || enNameMatch?.[1] || '').trim();
  if (rawName && !/^(как|кто|что|где|когда|просто|никак|не|нет|да)$/i.test(rawName)) {
    const cleanName = capitalizeWord(rawName);
    const fact = `Пользователя зовут ${cleanName}`;
    const existingNameMem = existingMemories.find((m) =>
      /пользователя\s+зовут|имя\s+пользователя/i.test(m.content),
    );
    if (existingNameMem) {
      if (existingNameMem.content.toLowerCase() !== fact.toLowerCase()) {
        result.update.push({
          id: existingNameMem.id,
          content: fact,
          category: 'profile',
        });
      }
    } else {
      result.add.push({ content: fact, category: 'profile' });
    }
  }

  const rememberMatch = trimmed.match(
    /(?:запомни(?:,?\s+пожалуйста)?|учти\s+на\s+будущее)(?:\s*[:,—–-]|\s+что)?\s+([^.!?\n]{4,220})/iu,
  );
  if (rememberMatch?.[1]) {
    const note = sanitizeMemoryContent(rememberMatch[1]);
    if (
      note.length >= 4 &&
      !/(?:меня\s+зовут|мо[её]\s+имя|зови\s+меня)/i.test(note) &&
      !existingMemories.some((m) => m.content.toLowerCase() === note.toLowerCase())
    ) {
      result.add.push({ content: note, category: 'fact' });
    }
  }

  return result;
}

export function mergeMemoryChanges(
  current: MemoryItem[],
  changes: MemoryMutationPayload,
  createId: () => string,
): {
  nextList: MemoryItem[];
  upserted: MemoryItem[];
  removedIds: string[];
} {
  const now = Date.now();
  const removeSet = new Set(changes.removeIds.filter(Boolean));
  let working = current.filter((m) => !removeSet.has(m.id));
  const upsertedMap = new Map<string, MemoryItem>();

  for (const upd of changes.update) {
    const cleanContent = sanitizeMemoryContent(upd.content);
    if (!cleanContent) continue;
    const idx = working.findIndex((m) => m.id === upd.id);
    if (idx >= 0) {
      const updatedItem: MemoryItem = {
        ...working[idx],
        content: cleanContent,
        category: upd.category ? sanitizeMemoryCategory(upd.category) : working[idx].category,
        updatedAt: now,
      };
      working[idx] = updatedItem;
      upsertedMap.set(updatedItem.id, updatedItem);
    }
  }

  for (const added of changes.add) {
    const cleanContent = sanitizeMemoryContent(added.content);
    if (!cleanContent) continue;
    const category = sanitizeMemoryCategory(added.category);
    const norm = cleanContent.toLowerCase();

    // Если добавляется имя пользователя, обновляем старую запись об имени вместо дубля
    if (/^пользователя\s+зовут\s+/i.test(cleanContent)) {
      const prevNameIdx = working.findIndex((m) =>
        /^пользователя\s+зовут\s+/i.test(m.content),
      );
      if (prevNameIdx >= 0) {
        if (working[prevNameIdx].content.toLowerCase() === norm) {
          continue;
        }
        const updatedName: MemoryItem = {
          ...working[prevNameIdx],
          content: cleanContent,
          category: 'profile',
          updatedAt: now,
        };
        working[prevNameIdx] = updatedName;
        upsertedMap.set(updatedName.id, updatedName);
        continue;
      }
    }

    const exists = working.some((m) => m.content.toLowerCase() === norm);
    if (exists) continue;

    const item: MemoryItem = {
      id: createId(),
      content: cleanContent,
      category,
      createdAt: now,
      updatedAt: now,
    };
    working.unshift(item);
    upsertedMap.set(item.id, item);
  }

  // Ограничиваем память до 60 актуальных записей
  if (working.length > 60) {
    const sorted = [...working].sort((a, b) => b.updatedAt - a.updatedAt);
    const dropped = sorted.slice(60);
    for (const d of dropped) {
      removeSet.add(d.id);
      upsertedMap.delete(d.id);
    }
    working = sorted.slice(0, 60);
  } else {
    working = [...working].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  return {
    nextList: working,
    upserted: Array.from(upsertedMap.values()),
    removedIds: Array.from(removeSet),
  };
}

export function isPastChatRecallQuery(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 5) return false;
  return /(?:вспомни|напомни|помнишь|посмотри|проверь|глянь|найди|скажи).*(?:спрашивал|писал|говорил|просил|узнавал|искал|обсуждали|переписк|истори|прошл(?:ом|ых)\s+чат|другом\s+чат|вчера|позавчера|ранее)|(?:что|о\s+ч[её]м|про\s+что|какие|когда|как\s+именно)\s+(?:я|мы)\s+(?:тебя\s+|у\s+тебя\s+|тут\s+|ранее\s+|раньше\s+|вчера\s+|позавчера\s+|недавно\s+|в\s+прошл\w*\s+чат\w*\s+)?(?:спрашивал|писал|говорил|просил|узнавал|искал|обсуждал)|(?:прошл(?:ом|ых|ый)|предыдущ(?:ем|их|ий)|другом|других)\s+чат|истори[яюи]\s+(?:наших\s+)?чатов|о\s+ч[её]м\s+мы\s+(?:общались|говорили|переписывались)|когда\s+я\s+(?:впервые\s+)?(?:спрашивал|писал|представлялся|говорил)/iu.test(
    clean,
  );
}

const RECALL_STOP_WORDS = new Set([
  'вспомни', 'напомни', 'помнишь', 'посмотри', 'проверь', 'глянь', 'найди', 'скажи', 'подскажи',
  'расскажи', 'пожалуйста', 'можешь', 'взять', 'посмотреть', 'сказать', 'именно', 'когда',
  'что', 'где', 'почему', 'зачем', 'какой', 'какая', 'какие', 'какое', 'про', 'обо', 'для',
  'это', 'вот', 'тут', 'там', 'уже', 'еще', 'ещё', 'тебя', 'тебе', 'тобой', 'меня', 'мне',
  'мной', 'спрашивал', 'спрашивала', 'писал', 'писала', 'говорил', 'говорила', 'просил', 'просила',
  'узнавал', 'узнавала', 'искал', 'искала', 'обсуждали', 'обсуждал', 'говорили', 'общались',
  'чат', 'чате', 'чата', 'чатах', 'чатов', 'прошлом', 'прошлых', 'прошлый', 'предыдущем',
  'предыдущих', 'другом', 'других', 'ранее', 'раньше', 'недавно', 'вчера', 'позавчера',
  'сегодня', 'истории', 'историю', 'история', 'вопрос', 'вопросы', 'ответ', 'ответы',
  'или', 'как', 'так', 'все', 'всё', 'просто', 'нужно', 'надо', 'хочу', 'могу', 'было', 'были',
]);

function extractSearchTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !RECALL_STOP_WORDS.has(w));
  return Array.from(new Set(words)).slice(0, 12);
}

function getMoscowDayKey(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatMoscowDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString('ru-RU');
  }
}

function computeKeywordScore(haystack: string, terms: string[]): number {
  if (!haystack || terms.length === 0) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (lower.includes(term)) {
      score += 3;
    } else if (term.length >= 5) {
      const stem = term.slice(0, Math.max(4, term.length - 2));
      if (lower.includes(stem)) {
        score += 1.5;
      }
    }
  }
  return score;
}

function formatConversationSnippet(conv: Conversation, detailed: boolean): string {
  const validMsgs = conv.messages.filter((m) => !m.error && (m.content || '').trim().length > 0);
  const dateLabel = formatMoscowDateTime(conv.updatedAt || conv.createdAt);
  const createdLabel = formatMoscowDateTime(conv.createdAt);

  if (validMsgs.length === 0) {
    return `- [${dateLabel} МСК] Чат «${conv.title}» (сообщения загружаются)`;
  }

  const userMsgs = validMsgs.filter((m) => m.role === 'user');
  if (!detailed) {
    const questionsPreview = userMsgs
      .slice(0, 4)
      .map((m) => `«${m.content.replace(/\s+/g, ' ').trim().slice(0, 110)}»`)
      .join('; ');
    return `- [${dateLabel} МСК] Чат «${conv.title}»: ${questionsPreview || 'без текста'}`;
  }

  const lines: string[] = [
    `[Чат «${conv.title}» | создан: ${createdLabel} МСК, обновлён: ${dateLabel} МСК]`,
  ];

  // Берём первые вопросы и последние пары, чтобы не потерять суть даже в длинном чате
  const maxMsgs = 12;
  const selectedMsgs =
    validMsgs.length <= maxMsgs
      ? validMsgs
      : [...validMsgs.slice(0, 6), ...validMsgs.slice(-6)];

  for (const msg of selectedMsgs) {
    const who = msg.role === 'user' ? 'Пользователь' : 'Codex AI';
    const time = formatMoscowDateTime(msg.createdAt);
    const limit = msg.role === 'user' ? 280 : 200;
    const clean = msg.content.replace(/\s+/g, ' ').trim();
    const text = clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
    lines.push(`  • ${who} (${time}): ${text}`);
  }

  return lines.join('\n');
}

export function buildPastChatsContext(
  conversations: Conversation[],
  activeConversationId: string | null,
  queryText: string,
  maxChars = 6500,
): string {
  const otherConvs = conversations.filter((c) => {
    if (c.id === activeConversationId) return false;
    return c.messages.some((m) => !m.error && (m.content || '').trim().length > 0);
  });

  if (otherConvs.length === 0) return '';

  const recallMode = isPastChatRecallQuery(queryText);
  const terms = extractSearchTerms(queryText);

  const now = Date.now();
  const todayKey = getMoscowDayKey(now);
  const yesterdayKey = getMoscowDayKey(now - 24 * 60 * 60 * 1000);
  const dayBeforeKey = getMoscowDayKey(now - 2 * 24 * 60 * 60 * 1000);
  const wantsToday = /сегодня/i.test(queryText);
  const wantsYesterday = /вчера/i.test(queryText);
  const wantsDayBefore = /позавчера/i.test(queryText);

  const scored = otherConvs.map((conv, index) => {
    const fullText = [
      conv.title,
      ...conv.messages.filter((m) => !m.error).map((m) => m.content),
    ].join('\n');

    let score = computeKeywordScore(fullText, terms);
    const dayKey = getMoscowDayKey(conv.updatedAt || conv.createdAt);
    if (wantsToday && dayKey === todayKey) score += 4;
    if (wantsYesterday && dayKey === yesterdayKey) score += 5;
    if (wantsDayBefore && dayKey === dayBeforeKey) score += 5;

    return {
      conv,
      score,
      recencyBoost: Math.max(0, 1 - index * 0.05),
    };
  });

  if (!recallMode) {
    // В обычном диалоге подмешиваем только действительно релевантные прошлые чаты
    const relevant = scored
      .filter((item) => item.score >= 3)
      .sort((a, b) => b.score - a.score || b.conv.updatedAt - a.conv.updatedAt)
      .slice(0, 3);

    if (relevant.length === 0) return '';

    const chunks: string[] = [];
    let used = 0;
    for (const item of relevant) {
      const snippet = formatConversationSnippet(item.conv, true);
      if (used + snippet.length + 2 > Math.min(maxChars, 2200)) break;
      chunks.push(snippet);
      used += snippet.length + 2;
    }
    return chunks.join('\n\n');
  }

  // В режиме воспоминания ранжируем по релевантности + свежести и показываем подробности + индекс
  const ranked = [...scored].sort((a, b) => {
    const totalA = a.score + a.recencyBoost;
    const totalB = b.score + b.recencyBoost;
    if (totalB !== totalA) return totalB - totalA;
    return b.conv.updatedAt - a.conv.updatedAt;
  });

  const chunks: string[] = [];
  let used = 0;
  const detailedCount = Math.min(8, ranked.length);

  for (let i = 0; i < ranked.length; i++) {
    const isDetailed = i < detailedCount;
    const snippet = formatConversationSnippet(ranked[i].conv, isDetailed);
    if (used + snippet.length + 2 > maxChars) {
      if (isDetailed) {
        const compact = formatConversationSnippet(ranked[i].conv, false);
        if (used + compact.length + 2 <= maxChars) {
          chunks.push(compact);
          used += compact.length + 2;
        }
      }
      continue;
    }
    chunks.push(snippet);
    used += snippet.length + 2;
  }

  return chunks.join('\n\n');
}
