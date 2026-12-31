import 'dotenv/config';
import http from 'http';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore on runtimes that restrict DNS ordering
}
import multer from 'multer';
import mammoth from 'mammoth';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import {
  canAccessGeneratedFile,
  createContentDisposition,
  isValidGeneratedFileId,
  loadGeneratedFileBuffer,
  loadGeneratedFileMeta,
} from './server/fileStore.ts';
import {
  detectFileIntent,
  generateOrEditFiles,
  type PreviousFileRef,
} from './server/fileGenerator.ts';
import {
  canAccessGeneratedImage,
  isValidGeneratedImageId,
  loadGeneratedImageBufferAsync,
  loadGeneratedImageMeta,
} from './server/imageStore.ts';
import {
  detectImageIntent,
  generateOrEditImage,
  getCloudflareImageConfig,
  getGroqConfig,
  ImageServiceError,
  type PreviousImageRef,
} from './server/imageService.ts';
import { reserveUserImageQuota } from './server/imageQuota.ts';
import {
  codexAgentHub,
  redactSecrets,
  type AgentDevicePlatform,
  type AgentDeviceRecord,
} from './server/codexAgent.ts';
import {
  buildDesktopCompanionScript,
} from './server/codexAgentCompanion.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_MODELS = new Set(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);

const MAX_FILE_COUNT = 5;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_DOC_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB
const INLINE_BINARY_LIMIT = 15 * 1024 * 1024; // 15 MB

const IMAGE_EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

const VIDEO_EXT_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.3gp': 'video/3gpp',
};

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.xml', '.html', '.htm', '.rtf', '.log']);

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { fileUri: string; mimeType: string } };

function getConfiguredApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key === 'your_gemini_api_key_here') {
    return null;
  }
  return key;
}

let cachedClientKey: string | null = null;
let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedClient && cachedClientKey === apiKey) {
    return cachedClient;
  }
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedClientKey = apiKey;
  return cachedClient;
}

const cachedVersionedClients = new Map<string, GoogleGenAI>();

function getGeminiClientWithVersion(apiKey: string, apiVersion: 'v1beta' | 'v1alpha'): GoogleGenAI {
  const cacheKey = `${apiVersion}:${apiKey}`;
  const existing = cachedVersionedClients.get(cacheKey);
  if (existing) {
    return existing;
  }
  const client = new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      apiVersion,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedVersionedClients.set(cacheKey, client);
  return client;
}

const modelCooldownUntil = new Map<string, number>();
const modelDailyExhaustedUntil = new Map<string, number>();

function getErrorMessage(err: unknown): string {
  return typeof err === 'object' && err !== null && 'message' in err
    ? String((err as { message?: unknown }).message || '')
    : err instanceof Error
      ? err.message
      : '';
}

function isRateLimitError(err: unknown): boolean {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  const msg = getErrorMessage(err);
  return status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

function isDailyQuotaMessage(msg: string): boolean {
  return /PerDay|per\s+day|GenerateRequestsPerDay|RequestsPerDay|daily/i.test(msg);
}

function markModelRateLimited(model: string, msg: string): void {
  const now = Date.now();
  if (isDailyQuotaMessage(msg)) {
    modelDailyExhaustedUntil.set(model, now + 10 * 60 * 1000);
    modelCooldownUntil.set(model, now + 10 * 60 * 1000);
    return;
  }
  let waitMs = 15000;
  const retryMatch = msg.match(/retryDelay["']?\s*:\s*["']?(\d+(?:\.\d+)?)s|retry in (\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const secs = Number(retryMatch[1] || retryMatch[2]);
    if (Number.isFinite(secs) && secs > 0) {
      waitMs = Math.min(45000, Math.max(5000, Math.ceil(secs * 1000)));
    }
  }
  modelCooldownUntil.set(model, now + waitMs);
}

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model) ?? 0;
  return Date.now() < until;
}

function isModelDailyExhausted(model: string): boolean {
  const until = modelDailyExhaustedUntil.get(model) ?? 0;
  return Date.now() < until;
}

const modelOverloadedUntil = new Map<string, number>();

function markModelOverloaded(model: string): void {
  modelOverloadedUntil.set(model, Date.now() + 60 * 1000);
}

function isModelOverloaded(model: string): boolean {
  const until = modelOverloadedUntil.get(model) ?? 0;
  return Date.now() < until;
}

interface GroundingSourceItem {
  title: string;
  url: string;
  domain: string;
}

const WIKI_STOP_WORDS = new Set([
  'сколько', 'кто', 'что', 'где', 'когда', 'почему', 'зачем', 'как', 'какой', 'какая',
  'какие', 'какое', 'подскажи', 'скажи', 'расскажи', 'пожалуйста', 'сейчас', 'сегодня',
  'такое', 'такой', 'является', 'найти', 'найди', 'поищи', 'узнай', 'есть', 'ли', 'или',
  'про', 'обо', 'для', 'это', 'вот', 'тут', 'там', 'уже', 'еще', 'ещё', 'очень', 'на',
  'в', 'во', 'о', 'об', 'с', 'со', 'к', 'ко', 'по', 'от', 'до', 'из', 'за', 'и', 'а', 'но',
  'ответь', 'отвечай', 'кратко', 'подробно', 'словами', 'цифрой', 'быстро', 'точно',
  'напиши', 'объясни', 'помоги', 'будет', 'равно', 'значит', 'можно', 'нужно', 'надо',
  'всего', 'вообще', 'примерно', 'данный', 'момент', 'живет', 'живёт', 'живут', 'мне', 'нам',
  'новости', 'новость', 'свежие', 'свежая', 'свежий', 'актуальные', 'актуальная',
  'актуальный', 'актуальную', 'данные', 'информация', 'информацию', 'события',
  'последние', 'последнее', 'главные', 'главное', 'нового', 'происходит', 'случилось',
  'вчера', 'нынешний', 'текущий', 'текущая', 'текущие', 'мире', 'россии',
]);

function isFreshInfoQuery(rawText: string): boolean {
  return /новост|свеж|актуальн|сейчас|сегодня|вчера|на\s+этой\s+неделе|в\s+этом\s+(?:месяце|году)|2025|2026|2027|курс|доллар|евро|юан|валют|биткоин|btc|bitcoin|эфир|eth|крипт|ton|solana|погод|температур|прогноз|сколько.*(?:людей|человек|населен|стоит)|президент|премьер|кто\s+победил|выиграл|счет\s+матча|счёт\s+матча|последн(?:яя|ие|ий)\s+(?:верси|релиз|событ|данн)|что\s+(?:нового|случилось|происходит)|главн(?:ые|ое)\s+событ|вышел\s+ли|когда\s+выйдет/i.test(
    rawText,
  );
}

function isGeneralNewsQuery(rawText: string): boolean {
  const hasNewsSignal =
    /новост|что\s+(?:нового|случилось|происходит)|главн(?:ые|ое)\s+событ|сводка|дайджест|последн(?:ие|ее)\s+событ/i.test(
      rawText,
    );
  if (!hasNewsSignal) return false;
  const cleanedTopic = rawText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !WIKI_STOP_WORDS.has(w) && !/^(дня|недели|месяца|года|утра|вечера|часа|миру|стране|страны)$/i.test(w));
  return cleanedTopic.length === 0;
}

function stripLeadingGreeting(rawText: string): string {
  return rawText
    .replace(
      /^(?:привет(?:ик|ствую)?|здравствуй(?:те)?|добр(?:ое|ый)\s+(?:утро|день|вечер)|хай|хэллоу|салам|ку|йо|hello|hi|hey)(?:[\s,!.:;—–-]+|$)/iu,
      '',
    )
    .trim();
}

function isCasualOrNonSearchQuery(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (trimmed.length < 4 || trimmed.length > 260) return true;

  const withoutGreeting = stripLeadingGreeting(trimmed);
  if (!withoutGreeting) return true;

  if (
    /^(?:как\s+(?:дела|ты|поживаешь|настроение|жизнь)|что\s+(?:делаешь|нового\s+у\s+тебя)|чем\s+занят|ты\s+кто|кто\s+ты|что\s+ты(?:\s+такое)?|как\s+тебя\s+зовут|что\s+ты\s+умеешь|чем\s+можешь\s+помочь|помоги\s+мне|спасибо(?:\s+большое)?|благодарю|пожалуйста|ок|окей|хорошо|понятно|ясненько|ясно|круто|супер|молодец|отлично|да|нет|ага|угу|пока|до\s+свидания|спокойной\s+ночи|удачи)(?:[\s!.?,)]*)$/iu.test(
      withoutGreeting,
    )
  ) {
    return true;
  }

  if (
    /^[\d\s+\-*/^=().,?]+$/.test(withoutGreeting) ||
    (/\d+\s*[+\-*/=^]\s*\d+/.test(withoutGreeting) && !isFreshInfoQuery(withoutGreeting))
  ) {
    return true;
  }

  if (/```|const\s+\w+\s*=|function\s+\w+\s*\(|import\s+.*from\s+['"]/.test(withoutGreeting)) {
    return true;
  }

  if (
    /^(?:переведи|сочини|придумай|исправь\s+ошибки|проверь\s+текст|сократи\s+текст|перепиши|напиши\s+(?:мне\s+)?(?:стих|стихотворение|код|функцию|скрипт|программу|сайт|приложение|текст|письмо|сочинение|эссе|сказку|шутку|анекдот|поздравление)|помоги\s+(?:мне\s+)?(?:создать|сделать|написать|разработать)|расскажи\s+(?:анекдот|шутку|сказку))(?=\s|$|[.,!?])/iu.test(
      withoutGreeting,
    ) &&
    !isFreshInfoQuery(withoutGreeting)
  ) {
    return true;
  }

  if (
    /(?:вспомни|напомни|помнишь|посмотри|проверь|глянь|найди).*(?:спрашивал|писал|говорил|просил|узнавал|искал|обсуждали|прошл(?:ом|ых)\s+чат|другом\s+чат|истори)|(?:что|о\s+ч[её]м|про\s+что|когда)\s+(?:я|мы)\s+(?:тебя\s+|у\s+тебя\s+|ранее\s+|раньше\s+|вчера\s+|позавчера\s+|недавно\s+)?(?:спрашивал|писал|говорил|просил|узнавал|искал|обсуждал)|(?:как\s+меня\s+зовут|что\s+ты\s+(?:обо\s+мне|про\s+меня)\s+(?:помнишь|знаешь)|ты\s+меня\s+помнишь|прошл(?:ом|ых)\s+чат)/iu.test(
      withoutGreeting,
    )
  ) {
    return true;
  }

  return false;
}

function normalizeSearchQuery(rawText: string): string | null {
  if (isCasualOrNonSearchQuery(rawText)) return null;
  const trimmed = stripLeadingGreeting(rawText.trim());
  if (!trimmed) return null;

  if (/сколько.*(?:людей|человек|народу|жителей|населения).*(?:земл|мире|планет)/i.test(trimmed)) {
    return 'Население Земли';
  }

  const cleanedWords = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !WIKI_STOP_WORDS.has(w));

  if (cleanedWords.length === 0) {
    return isGeneralNewsQuery(trimmed) || /новост|актуальн|свеж/i.test(trimmed) ? 'главные новости' : null;
  }
  return cleanedWords.slice(0, 6).join(' ');
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatRssDate(rawDate: string): string {
  if (!rawDate) return '';
  const ts = Date.parse(rawDate);
  if (!Number.isFinite(ts)) return '';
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
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

interface NewsFetchResult {
  sources: GroundingSourceItem[];
  snippets: string[];
}

function isBlockedExternalHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return true;
  }
  // Block non-canonical numeric/hex/octal IPv4 literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }
  const ipv4Parts = host.split('.');
  if (ipv4Parts.length >= 2 && ipv4Parts.length <= 4 && ipv4Parts.every((p) => /^(?:0x[0-9a-f]+|\d+)$/i.test(p))) {
    if (ipv4Parts.length !== 4 || ipv4Parts.some((p) => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) {
      return true;
    }
    const a = Number(ipv4Parts[0]);
    const b = Number(ipv4Parts[1]);
    const c = Number(ipv4Parts[2]);
    const d = Number(ipv4Parts[3]);
    if (
      [a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255) ||
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return true;
    }
  }
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host === '0:0:0:0:0:0:0:1' ||
      host === '0:0:0:0:0:0:0:0' ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('ff') ||
      host.includes('::ffff:') ||
      host.startsWith('64:ff9b:') ||
      host.startsWith('2001:db8:')
    ) {
      return true;
    }
  }
  return false;
}

async function resolvesToBlockedIp(rawHostname: string): Promise<boolean> {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || /[\r\n\t\x00-\x1f\s]/.test(host)) return true;
  if (isBlockedExternalHost(host)) return true;
  const ipVersion = net.isIP(host);
  if (ipVersion !== 0) {
    return false;
  }
  try {
    const records = await Promise.race([
      dns.promises.lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500)),
    ]);
    if (!Array.isArray(records) || records.length === 0) return true;
    return records.some((rec) => !rec?.address || isBlockedExternalHost(rec.address));
  } catch {
    return true;
  }
}

async function fetchTextWithLimit(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  maxBytes = 1_500_000,
): Promise<string | null> {
  let currentUrl = new URL(url);
  for (let hop = 0; hop <= 3; hop++) {
    if (
      currentUrl.protocol !== 'https:' ||
      Boolean(currentUrl.username) ||
      Boolean(currentUrl.password) ||
      (currentUrl.port && currentUrl.port !== '443') ||
      (await resolvesToBlockedIp(currentUrl.hostname))
    ) {
      return null;
    }
    const resp = await fetch(currentUrl.toString(), {
      headers,
      signal,
      redirect: 'manual',
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      await resp.body?.cancel().catch(() => {});
      if (!location || hop === 3) return null;
      currentUrl = new URL(location, currentUrl);
      continue;
    }
    if (!resp.ok) return null;
    const contentLength = Number(resp.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await resp.body?.cancel().catch(() => {});
      return null;
    }
    if (!resp.body) {
      const text = await resp.text();
      return text.length > maxBytes ? text.slice(0, maxBytes) : text;
    }
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          const remaining = maxBytes - (totalBytes - value.byteLength);
          if (remaining > 0) chunks.push(value.subarray(0, remaining));
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
  }
  return null;
}

async function fetchRssDirectFeed(
  feedUrl: string,
  domain: string,
  maxItems: number,
  signal: AbortSignal,
): Promise<NewsFetchResult> {
  try {
    const xml = await fetchTextWithLimit(feedUrl, { 'User-Agent': 'CodexAI/1.0' }, signal);
    if (!xml) return { sources: [], snippets: [] };
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    if (items.length === 0) return { sources: [], snippets: [] };

    const sources: GroundingSourceItem[] = [];
    const snippets: string[] = [];

    for (const m of items.slice(0, maxItems)) {
      const block = m[1];
      const title = stripHtmlTags((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      const link = stripHtmlTags((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '');
      const pubDate = formatRssDate((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '');
      const desc = stripHtmlTags((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
      if (!title || !/^https?:\/\//i.test(link)) continue;

      sources.push({
        title: title.slice(0, 200),
        url: link.slice(0, 1000),
        domain,
      });
      const dateTag = pubDate ? `[${pubDate} МСК] ` : '';
      const descPart = desc && desc !== title ? ` — ${desc.slice(0, 180)}` : '';
      snippets.push(`- ${dateTag}${domain}: ${title}${descPart}`);
    }
    return { sources, snippets };
  } catch {
    return { sources: [], snippets: [] };
  }
}

async function fetchGoogleNewsSources(
  rawQuery: string,
  normalized: string,
  generalNews: boolean,
  signal: AbortSignal,
): Promise<NewsFetchResult> {
  try {
    const isLatinHeavy = !/[\u0400-\u04ff]/.test(rawQuery) && /[a-z]/i.test(rawQuery);
    let url: string;
    if (generalNews) {
      url = isLatinHeavy
        ? 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'
        : 'https://news.google.com/rss?hl=ru&gl=RU&ceid=RU:ru';
    } else {
      const rssQuery = normalized || rawQuery.trim().slice(0, 80);
      url = isLatinHeavy
        ? `https://news.google.com/rss/search?q=${encodeURIComponent(rssQuery)}&hl=en-US&gl=US&ceid=US:en`
        : `https://news.google.com/rss/search?q=${encodeURIComponent(rssQuery)}&hl=ru&gl=RU&ceid=RU:ru`;
    }

    const xml = await fetchTextWithLimit(url, { 'User-Agent': 'CodexAI/1.0' }, signal);
    if (!xml) return { sources: [], snippets: [] };
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    if (items.length === 0) return { sources: [], snippets: [] };

    const queryTokens = generalNews
      ? []
      : normalized
          .toLowerCase()
          .split(/\s+/)
          .map((t) => (t.length >= 4 ? t.slice(0, 3) : t))
          .filter((t) => t.length >= 3);

    const sources: GroundingSourceItem[] = [];
    const snippets: string[] = [];
    const seenDomains = new Set<string>();

    for (const m of items) {
      const block = m[1];
      const rawTitle = stripHtmlTags((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      const link = ((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '').trim();
      const pubDate = formatRssDate((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '');
      const sourceMatch = block.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
      if (!link || !/^https?:\/\//i.test(link) || !sourceMatch) continue;

      let domain = '';
      try {
        domain = new URL(sourceMatch[1]).hostname.replace(/^www\./i, '').toLowerCase();
      } catch {
        continue;
      }
      if (!domain || seenDomains.has(domain)) continue;

      const sourceLabel = stripHtmlTags(sourceMatch[2] || '');
      let cleanTitle = rawTitle;
      if (sourceLabel && cleanTitle.endsWith(` - ${sourceLabel}`)) {
        cleanTitle = cleanTitle.slice(0, cleanTitle.length - sourceLabel.length - 3).trim();
      }

      const titleLower = cleanTitle.toLowerCase();
      if (
        queryTokens.length > 0 &&
        !queryTokens.some((tok) => titleLower.includes(tok))
      ) {
        continue;
      }

      seenDomains.add(domain);
      const finalTitle = (cleanTitle || sourceLabel || domain).slice(0, 200);
      sources.push({
        title: finalTitle,
        url: link.slice(0, 1000),
        domain: domain.slice(0, 120),
      });
      const dateTag = pubDate ? `[${pubDate} МСК] ` : '';
      snippets.push(`- ${dateTag}${domain}: ${finalTitle}`);
      if (sources.length >= 5) break;
    }

    return { sources, snippets };
  } catch {
    return { sources: [], snippets: [] };
  }
}

async function fetchLiveCurrencyContext(signal: AbortSignal): Promise<NewsFetchResult> {
  const [cbrRes, erRes] = await Promise.allSettled([
    fetch('https://www.cbr-xml-daily.ru/daily_json.js', { signal }).then((r) =>
      r.ok ? r.json() : null,
    ),
    fetch('https://open.er-api.com/v6/latest/USD', { signal }).then((r) =>
      r.ok ? r.json() : null,
    ),
  ]);

  const sources: GroundingSourceItem[] = [];
  const snippets: string[] = [];

  if (cbrRes.status === 'fulfilled' && cbrRes.value && typeof cbrRes.value === 'object') {
    const data = cbrRes.value as {
      Date?: string;
      Valute?: Record<string, { Value?: number; Nominal?: number }>;
    };
    const v = data.Valute || {};
    const parts: string[] = [];
    for (const code of ['USD', 'EUR', 'CNY', 'GBP', 'TRY', 'KZT', 'BYN']) {
      const item = v[code];
      if (item?.Value) {
        const rate = item.Value / (item.Nominal || 1);
        parts.push(`${code}=${rate.toFixed(2)} RUB`);
      }
    }
    if (parts.length > 0) {
      const dateStr = data.Date ? data.Date.slice(0, 10) : 'сегодня';
      snippets.push(`- Официальные курсы ЦБ РФ (на ${dateStr}): ${parts.join(', ')}`);
      sources.push({
        title: 'Официальные курсы валют ЦБ РФ',
        url: 'https://www.cbr.ru/currency_base/daily/',
        domain: 'cbr.ru',
      });
    }
  }

  if (erRes.status === 'fulfilled' && erRes.value && typeof erRes.value === 'object') {
    const data = erRes.value as {
      time_last_update_utc?: string;
      rates?: Record<string, number>;
    };
    const r = data.rates || {};
    if (r.RUB && r.EUR) {
      snippets.push(
        `- Мировой валютный рынок (1 USD): ${r.RUB.toFixed(2)} RUB, ${r.EUR.toFixed(4)} EUR, ${(r.CNY || 0).toFixed(2)} CNY, ${(r.KZT || 0).toFixed(2)} KZT`,
      );
      sources.push({
        title: 'Актуальные мировые курсы валют (USD)',
        url: 'https://www.exchangerate-api.com/',
        domain: 'exchangerate-api.com',
      });
    }
  }

  return { sources, snippets };
}

async function fetchLiveCryptoContext(signal: AbortSignal): Promise<NewsFetchResult> {
  try {
    const resp = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,the-open-network,solana,tether&vs_currencies=usd,rub&include_24hr_change=true',
      { headers: { 'User-Agent': 'CodexAI/1.0' }, signal },
    );
    if (!resp.ok) return { sources: [], snippets: [] };
    const data = (await resp.json()) as Record<
      string,
      { usd?: number; rub?: number; usd_24h_change?: number }
    >;
    const labels: Array<[string, string]> = [
      ['bitcoin', 'Bitcoin (BTC)'],
      ['ethereum', 'Ethereum (ETH)'],
      ['the-open-network', 'Toncoin (TON)'],
      ['solana', 'Solana (SOL)'],
      ['tether', 'Tether (USDT)'],
    ];
    const parts: string[] = [];
    for (const [id, label] of labels) {
      const row = data[id];
      if (!row?.usd) continue;
      const ch =
        typeof row.usd_24h_change === 'number'
          ? ` (${row.usd_24h_change >= 0 ? '+' : ''}${row.usd_24h_change.toFixed(2)}% за 24ч)`
          : '';
      const rub = row.rub ? ` / ${Math.round(row.rub).toLocaleString('ru-RU')} RUB` : '';
      parts.push(`${label}: $${row.usd.toLocaleString('en-US')}${rub}${ch}`);
    }
    if (parts.length === 0) return { sources: [], snippets: [] };
    return {
      sources: [
        {
          title: 'Актуальные курсы криптовалют онлайн',
          url: 'https://www.coingecko.com/',
          domain: 'coingecko.com',
        },
      ],
      snippets: [`- Актуальные криптокотировки CoinGecko: ${parts.join('; ')}`],
    };
  } catch {
    return { sources: [], snippets: [] };
  }
}

const CITY_PREPOSITIONAL_MAP: Record<string, string> = {
  москве: 'Москва',
  питере: 'Санкт-Петербург',
  петербурге: 'Санкт-Петербург',
  спб: 'Санкт-Петербург',
  казани: 'Казань',
  перми: 'Пермь',
  твери: 'Тверь',
  рязани: 'Рязань',
  тюмени: 'Тюмень',
  астрахани: 'Астрахань',
  уфе: 'Уфа',
  самаре: 'Самара',
  туле: 'Тула',
  астане: 'Астана',
  дубае: 'Дубай',
  киеве: 'Киев',
  минске: 'Минск',
  ереване: 'Ереван',
  ташкенте: 'Ташкент',
  бишкеке: 'Бишкек',
  лондоне: 'Лондон',
  париже: 'Париж',
  риме: 'Рим',
  берлине: 'Берлин',
  стамбуле: 'Стамбул',
  анталии: 'Анталья',
  ньюйорке: 'New York',
};

function extractCityForWeather(rawQuery: string): string {
  const m =
    rawQuery.match(
      /(?:погод[аеуы]?|температур[аеуы]?|прогноз(?:\s+погоды)?)(?:\s+(?:на\s+)?(?:сегодня|завтра|сейчас))?\s+(?:в|во)\s+([\p{L}-]{3,32}(?:\s+[\p{L}-]{2,24})?)/iu,
    ) ||
    rawQuery.match(/(?:^|\s)(?:в|во)\s+([\p{L}-]{3,32})(?=\s+(?:погод|температур|сейчас|сегодня)|\s*[?!.]|\s*$)/iu);
  let candidate = m ? m[1].trim() : '';
  candidate = candidate
    .replace(/(?:^|\s)(?:сегодня|сейчас|завтра|утром|днем|днём|вечером|ночью)(?=\s|$|[.,!?])/giu, '')
    .trim();
  if (!candidate) return 'Москва';
  const lower = candidate.toLowerCase();
  if (CITY_PREPOSITIONAL_MAP[lower]) return CITY_PREPOSITIONAL_MAP[lower];
  if (lower.endsWith('е') && lower.length > 4) {
    return candidate.slice(0, -1);
  }
  return candidate;
}

function describeWmoWeather(code?: number): string {
  if (code === undefined) return '';
  if (code === 0) return 'ясно';
  if (code >= 1 && code <= 2) return 'малооблачно';
  if (code === 3) return 'пасмурно';
  if (code === 45 || code === 48) return 'туман';
  if (code >= 51 && code <= 57) return 'морось';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'дождь';
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 'снег';
  if (code >= 95) return 'гроза';
  return 'переменная облачность';
}

const CITY_COORDS_CACHE = new Map<string, { name: string; country: string; latitude: number; longitude: number }>([
  ['москва', { name: 'Москва', country: 'Россия', latitude: 55.7522, longitude: 37.6156 }],
  ['санкт-петербург', { name: 'Санкт-Петербург', country: 'Россия', latitude: 59.9386, longitude: 30.3141 }],
  ['новосибирск', { name: 'Новосибирск', country: 'Россия', latitude: 55.0415, longitude: 82.9346 }],
  ['екатеринбург', { name: 'Екатеринбург', country: 'Россия', latitude: 56.8519, longitude: 60.6122 }],
  ['казань', { name: 'Казань', country: 'Россия', latitude: 55.7887, longitude: 49.1221 }],
  ['сочи', { name: 'Сочи', country: 'Россия', latitude: 43.5992, longitude: 39.7257 }],
  ['алматы', { name: 'Алматы', country: 'Казахстан', latitude: 43.2567, longitude: 76.9286 }],
  ['астана', { name: 'Астана', country: 'Казахстан', latitude: 51.1801, longitude: 71.446 }],
  ['минск', { name: 'Минск', country: 'Беларусь', latitude: 53.9, longitude: 27.5667 }],
  ['киев', { name: 'Киев', country: 'Украина', latitude: 50.4547, longitude: 30.5238 }],
  ['лондон', { name: 'Лондон', country: 'Великобритания', latitude: 51.5085, longitude: -0.1257 }],
  ['париж', { name: 'Париж', country: 'Франция', latitude: 48.8534, longitude: 2.3488 }],
  ['берлин', { name: 'Берлин', country: 'Германия', latitude: 52.5244, longitude: 13.4105 }],
  ['стамбул', { name: 'Стамбул', country: 'Турция', latitude: 41.0138, longitude: 28.9497 }],
  ['дубай', { name: 'Дубай', country: 'ОАЭ', latitude: 25.0772, longitude: 55.3093 }],
  ['new york', { name: 'Нью-Йорк', country: 'США', latitude: 40.7143, longitude: -74.006 }],
  ['токио', { name: 'Токио', country: 'Япония', latitude: 35.6895, longitude: 139.6917 }],
]);

async function fetchLiveWeatherContext(rawQuery: string, signal: AbortSignal): Promise<NewsFetchResult> {
  try {
    const city = extractCityForWeather(rawQuery);
    const cacheKey = city.toLowerCase();
    let place = CITY_COORDS_CACHE.get(cacheKey);
    if (!place) {
      const geoResp = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ru`,
        { signal },
      );
      if (!geoResp.ok) return { sources: [], snippets: [] };
      const geoData = (await geoResp.json()) as {
        results?: Array<{ name?: string; country?: string; latitude?: number; longitude?: number }>;
      };
      const rawPlace = geoData.results?.[0];
      if (!rawPlace || rawPlace.latitude === undefined || rawPlace.longitude === undefined) {
        return { sources: [], snippets: [] };
      }
      place = {
        name: rawPlace.name || city,
        country: rawPlace.country || '',
        latitude: rawPlace.latitude,
        longitude: rawPlace.longitude,
      };
      CITY_COORDS_CACHE.set(cacheKey, place);
    }

    const fcResp = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`,
      { signal },
    );
    if (!fcResp.ok) return { sources: [], snippets: [] };
    const fc = (await fcResp.json()) as {
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };

    const cur = fc.current;
    if (!cur || cur.temperature_2m === undefined) return { sources: [], snippets: [] };
    const cond = describeWmoWeather(cur.weather_code);
    const maxT = fc.daily?.temperature_2m_max?.[0];
    const minT = fc.daily?.temperature_2m_min?.[0];
    const precip = fc.daily?.precipitation_probability_max?.[0];
    const locName = [place.name, place.country].filter(Boolean).join(', ');
    const line = `- Погода сейчас в ${locName} (${cur.time || 'актуально'}): ${cur.temperature_2m}°C${cond ? `, ${cond}` : ''}, ощущается как ${cur.apparent_temperature}°C, ветер ${cur.wind_speed_10m} км/ч, влажность ${cur.relative_humidity_2m}%${minT !== undefined && maxT !== undefined ? `, сегодня днём/ночью от ${minT}°C до ${maxT}°C` : ''}${precip !== undefined ? `, вероятность осадков ${precip}%` : ''}`;

    return {
      sources: [
        {
          title: `Актуальный прогноз погоды: ${place.name || city}`,
          url: 'https://open-meteo.com/',
          domain: 'open-meteo.com',
        },
      ],
      snippets: [line],
    };
  } catch {
    return { sources: [], snippets: [] };
  }
}

async function fetchWikipediaSources(
  normalized: string,
  signal: AbortSignal,
): Promise<{ sources: GroundingSourceItem[]; snippets: string[] }> {
  try {
    const isLatinHeavy = !/[\u0400-\u04ff]/.test(normalized) && /[a-z]/i.test(normalized);
    const wikiHost = isLatinHeavy ? 'en.wikipedia.org' : 'ru.wikipedia.org';
    const url = `https://${wikiHost}/w/rest.php/v1/search/page?q=${encodeURIComponent(normalized)}&limit=3`;

    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'CodexAI/1.0',
        Accept: 'application/json',
      },
      signal,
    });
    if (!resp.ok) return { sources: [], snippets: [] };

    const data = (await resp.json()) as {
      pages?: Array<{
        key?: string;
        title?: string;
        excerpt?: string;
        description?: string;
      }>;
    };
    const pages = Array.isArray(data.pages) ? data.pages : [];
    if (pages.length === 0) return { sources: [], snippets: [] };

    const queryTokens = normalized
      .toLowerCase()
      .split(/\s+/)
      .map((t) => (t.length >= 4 ? t.slice(0, 3) : t))
      .filter((t) => t.length >= 3);

    const sources: GroundingSourceItem[] = [];
    const snippets: string[] = [];

    for (const p of pages) {
      if (!p?.key || !p?.title) continue;
      const cleanExcerpt = stripHtmlTags(p.excerpt || p.description || '');
      const titleLower = p.title.toLowerCase();
      const haystack = `${titleLower} ${cleanExcerpt.toLowerCase()}`;
      const matched =
        queryTokens.length === 0 ||
        queryTokens.some((tok) => titleLower.includes(tok)) ||
        queryTokens.some((tok) => haystack.includes(tok));
      if (!matched) continue;

      const pageUrl = `https://${wikiHost}/wiki/${encodeURIComponent(p.key)}`;
      sources.push({
        title: p.title.slice(0, 200),
        url: pageUrl.slice(0, 1000),
        domain: wikiHost,
      });
      if (cleanExcerpt) {
        snippets.push(`- ${p.title}: ${cleanExcerpt.slice(0, 240)}`);
      }
      if (sources.length >= 2) break;
    }

    return { sources, snippets };
  } catch {
    return { sources: [], snippets: [] };
  }
}

const WEB_SEARCH_CACHE = new Map<
  string,
  { expiresAt: number; value: { sources: GroundingSourceItem[]; contextText: string } }
>();
const MAX_WEB_SEARCH_CACHE = 80;

async function fetchMultiSiteSourcesFallback(
  rawQuery: string,
  parentSignal?: AbortSignal,
): Promise<{ sources: GroundingSourceItem[]; contextText: string }> {
  const normalized = normalizeSearchQuery(rawQuery);
  const generalNews = isGeneralNewsQuery(rawQuery);
  if (!normalized && !generalNews) return { sources: [], contextText: '' };

  const cacheKey = `${generalNews ? 'news' : 'q'}:${(normalized || rawQuery.trim().toLowerCase()).slice(0, 120)}`;
  const nowTs = Date.now();
  const cachedEntry = WEB_SEARCH_CACHE.get(cacheKey);
  if (cachedEntry && cachedEntry.expiresAt > nowTs) {
    return cachedEntry.value;
  }

  const timeoutSignal = AbortSignal.timeout(1200);
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;

  const wantsCurrency = /курс|доллар|евро|юан|фунт|валют|рубл|usd|eur|cny|gbp|тенге|kzt/i.test(rawQuery);
  const wantsCrypto = /биткоин|btc|bitcoin|эфир|eth|ethereum|крипт|ton|solana|usdt/i.test(rawQuery);
  const wantsWeather = /погод|температур|прогноз\s+(?:погоды|в)|градус.*в\s+|дожд|снег/i.test(rawQuery);
  const wantsTechNews = generalNews && /технолог|it|айти|ии|ai|нейросет|гаджет|разработ|программ/i.test(rawQuery);
  const hasSpecializedLive = wantsCurrency || wantsCrypto || wantsWeather;

  const freshIntent = isFreshInfoQuery(rawQuery) || generalNews;
  const tasks: Array<Promise<NewsFetchResult>> = [];
  if (wantsCurrency) {
    tasks.push(fetchLiveCurrencyContext(signal));
  }
  if (wantsCrypto) {
    tasks.push(fetchLiveCryptoContext(signal));
  }
  if (wantsWeather) {
    tasks.push(fetchLiveWeatherContext(rawQuery, signal));
  }

  if (freshIntent) {
    tasks.push(fetchGoogleNewsSources(rawQuery, normalized || '', generalNews, signal));
  }

  if (!generalNews && !hasSpecializedLive && normalized) {
    tasks.push(fetchWikipediaSources(normalized, signal));
  }
  if (generalNews) {
    tasks.push(fetchRssDirectFeed('https://ria.ru/export/rss2/archive/index.xml', 'ria.ru', 2, signal));
    tasks.push(fetchRssDirectFeed('https://tass.ru/rss/v2.xml', 'tass.ru', 2, signal));
    tasks.push(fetchRssDirectFeed('https://lenta.ru/rss/news', 'lenta.ru', 2, signal));
    if (wantsTechNews) {
      tasks.push(fetchRssDirectFeed('https://habr.com/ru/rss/news/', 'habr.com', 2, signal));
    }
  }

  const settled = await Promise.allSettled(tasks);

  const allSnippets: string[] = [];
  const allSources: GroundingSourceItem[] = [];
  const seenDomains = new Set<string>();
  const wikiSources: GroundingSourceItem[] = [];
  const nonWikiSources: GroundingSourceItem[] = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const s of res.value.snippets) {
      if (!allSnippets.includes(s)) allSnippets.push(s);
    }
    for (const src of res.value.sources) {
      if (src.domain.endsWith('wikipedia.org')) {
        wikiSources.push(src);
      } else {
        nonWikiSources.push(src);
      }
    }
  }

  const pushUnique = (src: GroundingSourceItem) => {
    if (allSources.length >= 6) return;
    if (seenDomains.has(src.domain)) return;
    seenDomains.add(src.domain);
    allSources.push(src);
  };

  if (nonWikiSources.length > 0) {
    pushUnique(nonWikiSources[0]);
    if (wikiSources[0]) pushUnique(wikiSources[0]);
    for (const src of nonWikiSources.slice(1)) pushUnique(src);
    for (const src of wikiSources.slice(1)) pushUnique(src);
  } else {
    for (const src of wikiSources) pushUnique(src);
  }

  if (allSources.length === 0 && allSnippets.length === 0) {
    return { sources: [], contextText: '' };
  }

  const header =
    freshIntent || hasSpecializedLive
      ? 'Актуальные данные на текущий момент (вплетай естественно в ответ без ссылок и без упоминания источников):'
      : 'Краткая справка (используй только если помогает точности; отвечай в своём обычном свободном стиле без ссылок и перечисления источников):';

  const contextText =
    allSnippets.length > 0
      ? `${header}\n${allSnippets.slice(0, 8).join('\n')}`
      : '';

  const resultValue = { sources: allSources.slice(0, 6), contextText };
  if (WEB_SEARCH_CACHE.size >= MAX_WEB_SEARCH_CACHE) {
    const oldestKey = WEB_SEARCH_CACHE.keys().next().value;
    if (oldestKey) WEB_SEARCH_CACHE.delete(oldestKey);
  }
  const ttlMs = freshIntent || hasSpecializedLive ? 60_000 : 300_000;
  WEB_SEARCH_CACHE.set(cacheKey, { expiresAt: Date.now() + ttlMs, value: resultValue });
  return resultValue;
}

function decodeFilename(rawName: string): string {
  try {
    if (/[\u0080-\u00ff]/.test(rawName) && !/[\u0400-\u04ff]/.test(rawName)) {
      const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
      if (!decoded.includes('\ufffd')) {
        return decoded;
      }
    }
  } catch {
    // ignore
  }
  return rawName;
}

function resolveFileCategory(
  file: Express.Multer.File,
): { category: 'image' | 'video' | 'pdf' | 'docx' | 'txt'; mimeType: string } | null {
  file.originalname = decodeFilename(file.originalname || 'file');
  const ext = path.extname(file.originalname).toLowerCase();
  const rawMime = (file.mimetype || '').toLowerCase().split(';')[0].trim();

  if (rawMime.startsWith('image/') || ext in IMAGE_EXT_MIME) {
    const mimeType =
      rawMime.startsWith('image/') && rawMime !== 'image/*'
        ? rawMime
        : IMAGE_EXT_MIME[ext] || 'image/jpeg';
    return { category: 'image', mimeType };
  }

  if (rawMime.startsWith('video/') || ext in VIDEO_EXT_MIME) {
    const mimeType =
      rawMime.startsWith('video/') && rawMime !== 'video/*'
        ? rawMime
        : VIDEO_EXT_MIME[ext] || 'video/mp4';
    return { category: 'video', mimeType };
  }

  if (rawMime === 'application/pdf' || ext === '.pdf') {
    return { category: 'pdf', mimeType: 'application/pdf' };
  }

  if (
    rawMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    return {
      category: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  if (
    rawMime === 'text/plain' ||
    rawMime === 'text/markdown' ||
    rawMime === 'text/csv' ||
    rawMime === 'application/json' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return { category: 'txt', mimeType: 'text/plain' };
  }

  return null;
}

function sanitizeMessages(raw: unknown): IncomingMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }

  const tail = raw.length > 60 ? raw.slice(-60) : raw;
  const sanitized: IncomingMessage[] = [];
  for (let i = 0; i < tail.length; i++) {
    const item = tail[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as { role?: unknown; content?: unknown };
    if (candidate.role !== 'user' && candidate.role !== 'assistant') {
      continue;
    }
    if (typeof candidate.content !== 'string') {
      continue;
    }
    const trimmed = candidate.content.trim();
    const isLast = i === tail.length - 1;
    if (!trimmed && !isLast) {
      continue;
    }
    const maxLen = isLast ? 32000 : 12000;
    sanitized.push({
      role: candidate.role,
      content: trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed,
    });
  }

  return sanitized.length > 0 ? sanitized : null;
}

function mapThinkingLevel(level: unknown): ThinkingLevel | undefined {
  switch (level) {
    case 'LOW':
      return ThinkingLevel.LOW;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    case 'XHIGH':
      return ThinkingLevel.XHIGH;
    default:
      return undefined;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: MAX_FILE_COUNT,
    fileSize: MAX_VIDEO_BYTES,
  },
});

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: 16 * 1024 * 1024, // 16 MB (до 15 мин 8 кГц WAV или ~60+ мин 32 кбит/с Opus)
  },
});

function parseChatMiddleware(req: Request, res: Response, next: NextFunction): void {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    upload.array('files', MAX_FILE_COUNT)(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({
              code: 'FILE_TOO_LARGE',
              error: 'Файл слишком большой. Максимальный размер — 50 МБ для видео и 20 МБ для фото и документов.',
            });
            return;
          }
          if (err.code === 'LIMIT_FILE_COUNT') {
            res.status(400).json({
              code: 'TOO_MANY_FILES',
              error: `Можно прикрепить не более ${MAX_FILE_COUNT} файлов за одно сообщение.`,
            });
            return;
          }
        }
        res.status(400).json({
          code: 'UPLOAD_ERROR',
          error: 'Не удалось обработать загруженные файлы. Попробуйте снова.',
        });
        return;
      }
      next();
    });
    return;
  }
  next();
}

async function waitForGeminiFileActive(
  ai: GoogleGenAI,
  fileName: string,
  signal: AbortSignal,
): Promise<{ uri: string; mimeType: string }> {
  const maxAttempts = 45;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) {
      throw new Error('ABORTED');
    }
    const info = await ai.files.get({ name: fileName });
    if (info.state === 'ACTIVE' && info.uri) {
      return { uri: info.uri, mimeType: info.mimeType || 'video/mp4' };
    }
    if (info.state === 'FAILED') {
      throw new Error('FILE_PROCESSING_FAILED');
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('FILE_PROCESSING_TIMEOUT');
}

async function startServer(): Promise<void> {
  codexAgentHub.setAiProvider(() => {
    const apiKey = getConfiguredApiKey();
    return apiKey ? getGeminiClient(apiKey) : null;
  });

  const app = express();
  app.disable('x-powered-by');

  const SAFE_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;

  const sanitizeHostHeader = (raw: string): string => {
    const candidate = raw.trim().toLowerCase();
    return SAFE_HOST_PATTERN.test(candidate) ? candidate : '';
  };

  const isInternalProxyHost = (host: string): boolean => {
    const bare = host.split(':')[0];
    return !bare || bare === 'localhost' || bare === '127.0.0.1' || bare === '0.0.0.0';
  };

  const getRequestHost = (req: Request): string => {
    const directHost = sanitizeHostHeader(String(req.headers.host || ''));
    const xfRaw = String(req.headers['x-forwarded-host'] || '');
    const xfParts = xfRaw.split(',').map((h) => sanitizeHostHeader(h)).filter(Boolean);
    const xfHost = xfParts.length > 0 ? xfParts[xfParts.length - 1] : '';
    if (directHost && !isInternalProxyHost(directHost)) {
      return directHost;
    }
    if (xfHost) return xfHost;
    return directHost;
  };

  const getAllowedAppHosts = (req: Request): Set<string> => {
    const hosts = new Set<string>();
    const appUrlRaw = process.env.APP_URL?.trim();
    if (appUrlRaw) {
      try {
        const appHost = sanitizeHostHeader(new URL(appUrlRaw).host);
        if (appHost) hosts.add(appHost);
      } catch {
        // ignore invalid APP_URL
      }
    }
    const directHost = sanitizeHostHeader(String(req.headers.host || ''));
    if (directHost) hosts.add(directHost);
    const reqHost = getRequestHost(req);
    if (reqHost) hosts.add(reqHost);
    return hosts;
  };

  const getClientIpKey = (req: Request): string => {
    const rawXf = String(req.headers['x-forwarded-for'] || '').trim();
    if (rawXf) {
      // Use the rightmost proxy-appended hop so clients cannot spoof the leftmost IP
      const parts = rawXf
        .split(',')
        .map((p) => p.trim())
        .filter((p) => /^[a-fA-F0-9:.]{3,45}$/.test(p));
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
    const remote = String(req.socket.remoteAddress || '').trim();
    return (/^[a-fA-F0-9:.]{3,45}$/.test(remote) ? remote : 'unknown').slice(0, 64);
  };

  const createRateLimiter = (windowMs: number, maxRequests: number, label: string) => {
    const buckets = new Map<string, { count: number; resetAt: number }>();
    const MAX_KEYS = 10_000;
    return (req: Request, res: Response, next: NextFunction): void => {
      const now = Date.now();
      const key = getClientIpKey(req);
      let entry = buckets.get(key);
      if (!entry || now >= entry.resetAt) {
        if (buckets.size >= MAX_KEYS) {
          for (const [k, v] of buckets.entries()) {
            if (now >= v.resetAt) buckets.delete(k);
          }
          if (buckets.size >= MAX_KEYS) {
            const firstKey = buckets.keys().next().value;
            if (firstKey) buckets.delete(firstKey);
          }
        }
        entry = { count: 0, resetAt: now + windowMs };
        buckets.set(key, entry);
      }
      entry.count += 1;
      if (entry.count > maxRequests) {
        const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
        res.setHeader('Retry-After', String(retrySec));
        res.status(429).json({
          code: 'RATE_LIMITED',
          error: `Слишком много запросов (${label}). Подождите ${retrySec} сек. и попробуйте снова.`,
        });
        return;
      }
      next();
    };
  };

  const chatLimiter = createRateLimiter(60_000, 60, 'чат');
  const voiceTurnLimiter = createRateLimiter(60_000, 45, 'голос');
  const ttsLimiter = createRateLimiter(60_000, 150, 'озвучка');
  const memoryLimiter = createRateLimiter(60_000, 30, 'память');
  const authCookieLimiter = createRateLimiter(60_000, 40, 'сессия');
  const presenceLimiter = createRateLimiter(60_000, 60, 'присутствие');
  const filesLimiter = createRateLimiter(60_000, 240, 'файлы');
  const adminLimiter = createRateLimiter(60_000, 60, 'панель управления');
  const agentBridgeLimiter = createRateLimiter(60_000, 360, 'агент-устройство');
  const agentPairLimiter = createRateLimiter(60_000, 12, 'подключение устройства');

  const enforceSameOriginApi = (req: Request, res: Response, next: NextFunction): void => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      res.status(403).json({
        code: 'CSRF_BLOCKED',
        error: 'Межсайтовый запрос отклонён политикой безопасности.',
      });
      return;
    }
    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      let originHost = '';
      try {
        originHost = new URL(originHeader).host.toLowerCase();
      } catch {
        res.status(403).json({
          code: 'INVALID_ORIGIN',
          error: 'Некорректный заголовок Origin.',
        });
        return;
      }
      const allowed = getAllowedAppHosts(req);
      if (originHost && !allowed.has(originHost)) {
        res.status(403).json({
          code: 'CSRF_ORIGIN_MISMATCH',
          error: 'Запрос с недоверенного домена отклонён.',
        });
        return;
      }
    } else if (typeof req.headers.referer === 'string' && req.headers.referer.trim()) {
      let refererHost = '';
      try {
        refererHost = new URL(req.headers.referer).host.toLowerCase();
      } catch {
        refererHost = '';
      }
      const allowed = getAllowedAppHosts(req);
      if (refererHost && !allowed.has(refererHost)) {
        res.status(403).json({
          code: 'CSRF_REFERER_MISMATCH',
          error: 'Запрос с недоверенного источника отклонён.',
        });
        return;
      }
    }
    next();
  };

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), display-capture=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader(
      'Content-Security-Policy',
      "object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://*.google.com",
    );
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    }
    const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (req.secure || xfProto.includes('https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Fast async gzip compression for JSON API responses >= 512 B (never touches SSE or audio streams)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      let serialized: string;
      try {
        serialized = JSON.stringify(body);
      } catch {
        return origJson(body);
      }
      const byteLen = Buffer.byteLength(serialized, 'utf8');
      if (byteLen < 512) {
        return origJson(body);
      }
      zlib.gzip(serialized, { level: 4 }, (err, compressed) => {
        if (err || res.headersSent) {
          if (!res.headersSent) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.send(serialized);
          }
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(compressed.length));
        res.end(compressed);
      });
      return res;
    }) as typeof res.json;
    next();
  });

  const sessionReadLimiter = createRateLimiter(60_000, 90, 'авторизация');
  app.use('/api', enforceSameOriginApi);
  app.use('/api/agent-bridge/frame', express.json({ limit: '2.5mb' }));
  app.use('/api/agent-bridge/result', express.json({ limit: '2.5mb' }));
  app.use(express.json({ limit: '1mb' }));

  const serverControlState = {
    startedAt: Date.now(),
    serviceEnabled: true,
    lastReloadAt: null as number | null,
    reloadCount: 0,
    activeRequests: 0,
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    const apiKey = getConfiguredApiKey();
    const cfImg = getCloudflareImageConfig();
    const groqCfg = getGroqConfig();
    res.json({
      ok: true,
      geminiConfigured: Boolean(apiKey),
      imageGenConfigured: cfImg.configured,
      groqConfigured: groqCfg.configured,
      servicePaused: !serverControlState.serviceEnabled,
      models: Array.from(ALLOWED_MODELS),
    });
  });

  const firebaseCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  let firebaseCfg: { projectId?: string; appId?: string; apiKey?: string } = {};
  try {
    firebaseCfg = JSON.parse(fs.readFileSync(firebaseCfgPath, 'utf8')) as {
      projectId?: string;
      appId?: string;
      apiKey?: string;
    };
  } catch {
    // ignore missing config
  }

  const DEVELOPER_EMAIL = (
    process.env.DEVELOPER_EMAIL?.trim() || 'sashka4.ya@gmail.com'
  ).toLowerCase();

  let firebaseCertsCache: { certs: Record<string, string>; expiresAt: number } | null = null;

  const getFirebasePublicCerts = async (forceRefresh = false): Promise<Record<string, string>> => {
    const now = Date.now();
    if (!forceRefresh && firebaseCertsCache && now < firebaseCertsCache.expiresAt) {
      return firebaseCertsCache.certs;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(
        'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
        { signal: controller.signal },
      );
      if (!resp.ok) {
        throw new Error(`CERT_FETCH_FAILED_${resp.status}`);
      }
      const certs = (await resp.json()) as Record<string, string>;
      const cacheControl = resp.headers.get('cache-control') || '';
      const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
      const ttlMs = maxAgeMatch
        ? Math.min(24 * 60 * 60 * 1000, Math.max(60 * 1000, Number(maxAgeMatch[1]) * 1000))
        : 60 * 60 * 1000;
      firebaseCertsCache = { certs, expiresAt: Date.now() + ttlMs };
      return certs;
    } finally {
      clearTimeout(timer);
    }
  };

  interface VerifiedFirebaseUser {
    uid: string;
    email: string;
    emailVerified: boolean;
    role: 'developer' | 'user';
  }

  const decodeBase64UrlJson = <T = Record<string, unknown>>(segment: string): T | null => {
    try {
      const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
      return JSON.parse(jsonStr) as T;
    } catch {
      return null;
    }
  };

  const verifiedTokenCache = new Map<string, { user: VerifiedFirebaseUser; expiresAt: number }>();
  const invalidTokenCache = new Map<string, number>();
  const MAX_VERIFIED_TOKEN_CACHE = 1500;
  const MAX_INVALID_TOKEN_CACHE = 500;
  let lastCertForceRefreshAt = 0;

  const rememberInvalidToken = (tokenHash: string, nowMs: number): null => {
    if (invalidTokenCache.size >= MAX_INVALID_TOKEN_CACHE) {
      const oldest = invalidTokenCache.keys().next().value;
      if (oldest) invalidTokenCache.delete(oldest);
    }
    invalidTokenCache.set(tokenHash, nowMs + 5000);
    return null;
  };

  const verifyFirebaseIdToken = async (rawToken: string): Promise<VerifiedFirebaseUser | null> => {
    try {
      if (!rawToken || rawToken.length > 4096) return null;
      const projectId = firebaseCfg.projectId?.trim();
      if (!projectId) return null;

      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const nowMs = Date.now();
      const cached = verifiedTokenCache.get(tokenHash);
      if (cached && cached.expiresAt > nowMs) {
        return cached.user;
      }
      if (cached) {
        verifiedTokenCache.delete(tokenHash);
      }
      const invalidUntil = invalidTokenCache.get(tokenHash);
      if (invalidUntil && invalidUntil > nowMs) {
        return null;
      }
      if (invalidUntil) {
        invalidTokenCache.delete(tokenHash);
      }

      const parts = rawToken.split('.');
      if (parts.length !== 3) return rememberInvalidToken(tokenHash, nowMs);
      const [headerSeg, payloadSeg, sigSeg] = parts;
      if (!headerSeg || !payloadSeg || !sigSeg) return rememberInvalidToken(tokenHash, nowMs);

      const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerSeg);
      const payload = decodeBase64UrlJson<{
        aud?: unknown;
        iss?: unknown;
        sub?: unknown;
        exp?: unknown;
        iat?: unknown;
        auth_time?: unknown;
        email?: unknown;
        email_verified?: unknown;
      }>(payloadSeg);

      if (!header || !payload) return rememberInvalidToken(tokenHash, nowMs);
      if (
        header.alg !== 'RS256' ||
        typeof header.kid !== 'string' ||
        !/^[a-f0-9-]{8,64}$/i.test(header.kid)
      ) {
        return rememberInvalidToken(tokenHash, nowMs);
      }

      const nowSec = Math.floor(nowMs / 1000);
      if (payload.aud !== projectId) return rememberInvalidToken(tokenHash, nowMs);
      if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
        return rememberInvalidToken(tokenHash, nowMs);
      }
      if (typeof payload.sub !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(payload.sub)) {
        return rememberInvalidToken(tokenHash, nowMs);
      }
      if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
        return rememberInvalidToken(tokenHash, nowMs);
      }
      if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
        return rememberInvalidToken(tokenHash, nowMs);
      }
      if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
        return rememberInvalidToken(tokenHash, nowMs);
      }

      let certs = await getFirebasePublicCerts(false);
      let certPem = certs[header.kid];
      if (!certPem && nowMs - lastCertForceRefreshAt >= 30_000) {
        lastCertForceRefreshAt = nowMs;
        certs = await getFirebasePublicCerts(true);
        certPem = certs[header.kid];
      }
      if (typeof certPem !== 'string' || !certPem.includes('BEGIN CERTIFICATE')) {
        return rememberInvalidToken(tokenHash, nowMs);
      }

      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerSeg}.${payloadSeg}`);
      verifier.end();
      const signatureValid = verifier.verify(certPem, Buffer.from(sigSeg, 'base64url'));
      if (!signatureValid) return rememberInvalidToken(tokenHash, nowMs);

      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      const emailVerified = payload.email_verified === true;
      const isDeveloper = emailVerified && email.length > 0 && email === DEVELOPER_EMAIL;

      const verifiedUser: VerifiedFirebaseUser = {
        uid: payload.sub,
        email,
        emailVerified,
        role: isDeveloper ? 'developer' : 'user',
      };
      if (verifiedTokenCache.size >= MAX_VERIFIED_TOKEN_CACHE) {
        const firstKey = verifiedTokenCache.keys().next().value;
        if (firstKey) verifiedTokenCache.delete(firstKey);
      }
      const ttlMs = Math.min(60_000, Math.max(1000, (payload.exp - nowSec) * 1000));
      verifiedTokenCache.set(tokenHash, { user: verifiedUser, expiresAt: nowMs + ttlMs });
      return verifiedUser;
    } catch {
      return null;
    }
  };

  const extractBearerToken = (req: Request): string | null => {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    return match ? match[1].trim() : null;
  };

  const buildSafeServerStatus = () => {
    const now = Date.now();
    const apiKey = getConfiguredApiKey();
    let cooldownModelsCount = 0;
    for (const model of ALLOWED_MODELS) {
      if (isModelInCooldown(model) || isModelDailyExhausted(model) || isModelOverloaded(model)) {
        cooldownModelsCount += 1;
      }
    }
    return {
      serverName: 'Codex AI API',
      httpOnline: true,
      serviceEnabled: serverControlState.serviceEnabled,
      status: serverControlState.serviceEnabled ? ('running' as const) : ('paused' as const),
      statusLabel: serverControlState.serviceEnabled
        ? 'Сервер работает'
        : 'Обработка запросов остановлена',
      startedAt: serverControlState.startedAt,
      uptimeSeconds: Math.max(0, Math.floor((now - serverControlState.startedAt) / 1000)),
      lastReloadAt: serverControlState.lastReloadAt,
      reloadCount: serverControlState.reloadCount,
      activeRequests: serverControlState.activeRequests,
      geminiReady: Boolean(apiKey),
      cooldownModelsCount,
      hostControlSupported: false,
      hostControlNote:
        'Полное выключение физического контейнера изнутри сайта недоступно на текущей платформе, так как это отключило бы и панель разработчика без возможности удалённого включения. Кнопки ниже реально включают, останавливают и перезагружают рабочие сервисы сервера Codex AI.',
    };
  };

  const requireDeveloper = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        error: 'Требуется авторизация через Google-аккаунт разработчика.',
      });
      return;
    }

    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      res.status(401).json({
        code: 'INVALID_TOKEN',
        error: 'Сессия недействительна или истекла. Выполните повторный вход.',
      });
      return;
    }

    if (verified.role !== 'developer') {
      res.status(403).json({
        code: 'FORBIDDEN',
        error: 'Доступ запрещён: раздел доступен только аккаунту разработчика.',
      });
      return;
    }

    res.locals.verifiedDeveloper = verified;
    next();
  };

  const SESSION_SECRET_DIR = path.resolve(__dirname, '.data');
  const SESSION_SECRET_FILE = path.resolve(SESSION_SECRET_DIR, '.session-secret');
  let cachedRuntimeSessionSecret: string | null = null;

  const getRuntimeSessionSecret = (): string => {
    const envSecret = process.env.SESSION_SECRET?.trim();
    if (envSecret && envSecret.length >= 16) {
      return envSecret;
    }
    if (cachedRuntimeSessionSecret) {
      return cachedRuntimeSessionSecret;
    }
    try {
      if (
        SESSION_SECRET_FILE.startsWith(SESSION_SECRET_DIR + path.sep) &&
        fs.existsSync(SESSION_SECRET_FILE)
      ) {
        const stored = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
        if (/^[a-f0-9]{64,}$/i.test(stored)) {
          cachedRuntimeSessionSecret = stored;
          return stored;
        }
      }
      fs.mkdirSync(SESSION_SECRET_DIR, { recursive: true, mode: 0o700 });
      try {
        fs.chmodSync(SESSION_SECRET_DIR, 0o700);
      } catch {
        // ignore chmod failures on restricted filesystems
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(SESSION_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
      cachedRuntimeSessionSecret = generated;
      return generated;
    } catch {
      cachedRuntimeSessionSecret = crypto.randomBytes(32).toString('hex');
      return cachedRuntimeSessionSecret;
    }
  };

  let cachedSessionKey: Buffer | null = null;
  const getSessionSecretKey = (): Buffer => {
    if (cachedSessionKey) return cachedSessionKey;
    const secret = getRuntimeSessionSecret();
    cachedSessionKey = crypto.createHash('sha256').update(`codex-ai-auth-cookie-v3:${secret}`).digest();
    return cachedSessionKey;
  };

  const packWithKey = (payload: { key: string; value: string }, secretKey: Buffer): string | null => {
    const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify(payload), 'utf8'));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
    const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const tag = cipher.getAuthTag();
    const packed = Buffer.concat([iv, tag, encrypted]).toString('base64url');
    return packed.length <= 3800 ? packed : null;
  };

  const compactAuthValue = (rawValue: string): string => {
    try {
      const parsed = JSON.parse(rawValue) as Record<string, unknown>;
      const stm = parsed.stsTokenManager as Record<string, unknown> | undefined;
      return JSON.stringify({
        uid: parsed.uid,
        email: parsed.email,
        emailVerified: parsed.emailVerified,
        displayName: parsed.displayName,
        isAnonymous: parsed.isAnonymous,
        apiKey: parsed.apiKey,
        appName: parsed.appName,
        stsTokenManager: stm
          ? {
              refreshToken: stm.refreshToken,
              expirationTime: 0,
            }
          : undefined,
      });
    } catch {
      return rawValue;
    }
  };

  const encryptAuthCookiePayload = (payload: { key: string; value: string }): string | null => {
    try {
      const secretKey = getSessionSecretKey();
      const direct = packWithKey(payload, secretKey);
      if (direct) return direct;
      return packWithKey({ key: payload.key, value: compactAuthValue(payload.value) }, secretKey);
    } catch {
      return null;
    }
  };

  const decryptWithKey = (buf: Buffer, secretKey: Buffer): { key: string; value: string } | null => {
    try {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const encrypted = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, iv);
      decipher.setAuthTag(tag);
      const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      const jsonStr = zlib.inflateRawSync(compressed, { maxOutputLength: 32 * 1024 }).toString('utf8');
      const parsed = JSON.parse(jsonStr) as { key?: unknown; value?: unknown };
      if (typeof parsed.key === 'string' && typeof parsed.value === 'string') {
        return { key: parsed.key, value: parsed.value };
      }
      return null;
    } catch {
      return null;
    }
  };

  const decryptAuthCookiePayload = (token: string): { key: string; value: string } | null => {
    try {
      if (!token || token.length > 4096) return null;
      const buf = Buffer.from(token, 'base64url');
      if (buf.length < 29) return null;
      return decryptWithKey(buf, getSessionSecretKey());
    } catch {
      return null;
    }
  };

  const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  const parseCookies = (cookieHeader: string | undefined): Record<string, string> => {
    const out = Object.create(null) as Record<string, string>;
    if (!cookieHeader || cookieHeader.length > 16384) return out;
    let count = 0;
    for (const part of cookieHeader.split(';')) {
      if (count >= 64) break;
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim();
      if (!k || k.length > 128 || FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      const v = part.slice(eq + 1).trim();
      out[k] = v;
      count += 1;
    }
    return out;
  };

  const isHttpsRequest = (req: Request): boolean => {
    const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    return req.secure || xfProto.includes('https');
  };

  const setSessionCookies = (req: Request, res: Response, token: string, maxAgeSeconds: number) => {
    const https = isHttpsRequest(req);
    const baseAttrs = https
      ? `Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None`
      : `Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax`;
    res.setHeader('Set-Cookie', [
      `codex_auth_p=${token}; ${baseAttrs}${https ? '; Partitioned' : ''}`,
      `codex_auth_s=${token}; ${baseAttrs}`,
    ]);
  };

  app.get('/api/auth/session', sessionReadLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies.codex_auth_p || cookies.codex_auth_s;
    if (!rawToken) {
      res.json({ authenticated: false });
      return;
    }
    const decoded = decryptAuthCookiePayload(rawToken);
    if (!decoded) {
      res.json({ authenticated: false });
      return;
    }
    // Автоматически продлеваем срок действия cookie при каждом входе
    const refreshedToken = encryptAuthCookiePayload({ key: decoded.key, value: decoded.value });
    if (refreshedToken) {
      setSessionCookies(req, res, refreshedToken, 60 * 60 * 24 * 90);
    }
    res.json({
      authenticated: true,
      key: decoded.key,
      value: decoded.value,
    });
  });

  app.post('/api/auth/session', authCookieLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body as { key?: unknown; value?: unknown };
    const key = typeof body?.key === 'string' ? body.key.trim() : '';
    const value = typeof body?.value === 'string' ? body.value : '';

    const expectedPrefix = firebaseCfg.apiKey
      ? `firebase:authUser:${firebaseCfg.apiKey}:`
      : 'firebase:authUser:';
    if (!key.startsWith(expectedPrefix) || key.length > 160 || value.length < 20 || value.length > 16000) {
      res.status(400).json({ ok: false });
      return;
    }

    let parsedUid = '';
    let embeddedAccessToken = '';
    try {
      const parsed = JSON.parse(value) as {
        uid?: unknown;
        stsTokenManager?: { refreshToken?: unknown; accessToken?: unknown };
      };
      if (
        typeof parsed?.uid !== 'string' ||
        !/^[a-zA-Z0-9_-]{4,128}$/.test(parsed.uid) ||
        typeof parsed?.stsTokenManager?.refreshToken !== 'string' ||
        !parsed.stsTokenManager.refreshToken
      ) {
        res.status(400).json({ ok: false });
        return;
      }
      parsedUid = parsed.uid;
      if (typeof parsed.stsTokenManager.accessToken === 'string') {
        embeddedAccessToken = parsed.stsTokenManager.accessToken.trim();
      }
    } catch {
      res.status(400).json({ ok: false });
      return;
    }

    const tokenToVerify = extractBearerToken(req) || embeddedAccessToken;
    if (!tokenToVerify) {
      res.status(401).json({ ok: false, error: 'Требуется действующий токен авторизации.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(tokenToVerify);
    if (!verified || verified.uid !== parsedUid) {
      res.status(401).json({ ok: false, error: 'Не удалось подтвердить сессию пользователя.' });
      return;
    }

    try {
      const parsedMeta = JSON.parse(value) as { email?: unknown; emailVerified?: unknown };
      if (
        typeof parsedMeta.email === 'string' &&
        parsedMeta.email.trim().length > 0 &&
        parsedMeta.email.trim().toLowerCase() !== verified.email
      ) {
        res.status(401).json({ ok: false, error: 'Данные сессии не совпадают с токеном.' });
        return;
      }
      if (
        typeof parsedMeta.emailVerified === 'boolean' &&
        parsedMeta.emailVerified !== verified.emailVerified
      ) {
        res.status(401).json({ ok: false, error: 'Данные сессии не совпадают с токеном.' });
        return;
      }
    } catch {
      res.status(400).json({ ok: false });
      return;
    }

    const token = encryptAuthCookiePayload({ key, value });
    if (!token) {
      res.status(400).json({ ok: false });
      return;
    }

    setSessionCookies(req, res, token, 60 * 60 * 24 * 90); // 90 days
    res.json({ ok: true });
  });

  app.delete('/api/auth/session', authCookieLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const hasOrigin = typeof req.headers.origin === 'string' && req.headers.origin.trim().length > 0;
    const hasReferer = typeof req.headers.referer === 'string' && req.headers.referer.trim().length > 0;
    const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (req.headers.cookie && !hasOrigin && !hasReferer && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && !req.headers['x-requested-with']) {
      res.status(403).json({ code: 'CSRF_MISSING_ORIGIN', error: 'Запрос отклонён политикой безопасности.' });
      return;
    }
    setSessionCookies(req, res, '', 0);
    res.json({ ok: true });
  });

  const setConsentCookies = (
    req: Request,
    res: Response,
    value: string,
    maxAgeSeconds: number,
  ) => {
    const https = isHttpsRequest(req);
    const baseAttrs = https
      ? `Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None`
      : `Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax`;
    res.setHeader('Set-Cookie', [
      `codex_consent_p=${value}; ${baseAttrs}${https ? '; Partitioned' : ''}`,
      `codex_consent_s=${value}; ${baseAttrs}`,
    ]);
  };

  app.get('/api/consent', sessionReadLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies.codex_consent_p || cookies.codex_consent_s || '';
    const match = /^p([01])c([01])$/.exec(raw);
    if (!match) {
      res.json({ privacyAccepted: false, cookieAccepted: false });
      return;
    }
    const privacyAccepted = match[1] === '1';
    const cookieAccepted = match[2] === '1';
    if (privacyAccepted || cookieAccepted) {
      setConsentCookies(req, res, `p${privacyAccepted ? '1' : '0'}c${cookieAccepted ? '1' : '0'}`, 60 * 60 * 24 * 365);
    }
    res.json({ privacyAccepted, cookieAccepted });
  });

  app.post('/api/consent', authCookieLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body as { privacyAccepted?: unknown; cookieAccepted?: unknown };
    const cookies = parseCookies(req.headers.cookie);
    const prevRaw = cookies.codex_consent_p || cookies.codex_consent_s || '';
    const prevMatch = /^p([01])c([01])$/.exec(prevRaw);
    const prevPrivacy = prevMatch?.[1] === '1';
    const prevCookie = prevMatch?.[2] === '1';

    const privacyAccepted = prevPrivacy || body?.privacyAccepted === true;
    const cookieAccepted = prevCookie || body?.cookieAccepted === true;
    const encoded = `p${privacyAccepted ? '1' : '0'}c${cookieAccepted ? '1' : '0'}`;
    setConsentCookies(req, res, encoded, 60 * 60 * 24 * 365);
    res.json({ ok: true, privacyAccepted, cookieAccepted });
  });

  const VISITOR_FILE_SID_COOKIE = 'codex_files_sid';
  const getVisitorFileSid = (req: Request): string | null => {
    const cookies = parseCookies(req.headers.cookie);
    const val = cookies[VISITOR_FILE_SID_COOKIE];
    return val && /^[a-f0-9]{32,64}$/.test(val) ? val : null;
  };
  const ensureVisitorFileSid = (req: Request, res: Response): string => {
    const existing = getVisitorFileSid(req);
    if (existing) return existing;
    const created = crypto.randomBytes(16).toString('hex');
    const https = isHttpsRequest(req);
    const attrs = https
      ? `Path=/; Max-Age=${60 * 60 * 24 * 365}; HttpOnly; Secure; SameSite=None; Partitioned`
      : `Path=/; Max-Age=${60 * 60 * 24 * 365}; HttpOnly; SameSite=Lax`;
    const prevHeader = res.getHeader('Set-Cookie');
    const newCookie = `${VISITOR_FILE_SID_COOKIE}=${created}; ${attrs}`;
    if (!prevHeader) {
      res.setHeader('Set-Cookie', newCookie);
    } else if (Array.isArray(prevHeader)) {
      res.setHeader('Set-Cookie', [...prevHeader, newCookie]);
    } else {
      res.setHeader('Set-Cookie', [String(prevHeader), newCookie]);
    }
    return created;
  };

  app.get('/api/files/:id/download', filesLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const id = String(req.params.id || '').trim();
    if (!isValidGeneratedFileId(id)) {
      res.status(400).json({ error: 'Некорректный идентификатор файла.' });
      return;
    }
    const record = loadGeneratedFileMeta(id);
    if (!record) {
      res.status(404).json({ error: 'Файл не найден или срок его хранения истёк.' });
      return;
    }
    const tokenParam = typeof req.query.t === 'string' ? req.query.t.trim() : null;
    const bearer = extractBearerToken(req);
    const verified = bearer ? await verifyFirebaseIdToken(bearer) : null;
    const visitorSid = getVisitorFileSid(req);

    if (
      !canAccessGeneratedFile(record, {
        token: tokenParam,
        verifiedUid: verified?.uid ?? null,
        visitorSid,
      })
    ) {
      res.status(403).json({ error: 'Нет доступа к этому файлу.' });
      return;
    }

    const buf = loadGeneratedFileBuffer(record);
    if (!buf) {
      res.status(404).json({ error: 'Содержимое файла недоступно на сервере.' });
      return;
    }

    if (record.format !== 'pdf' && record.format !== 'pdf_presentation') {
      res.setHeader(
        'Content-Security-Policy',
        "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      );
    }
    const safeMimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:;\s*charset=[a-z0-9-]+)?$/i.test(
      record.mimeType,
    )
      ? record.mimeType
      : 'application/octet-stream';
    res.setHeader('Content-Type', safeMimeType);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Content-Disposition', createContentDisposition(record.filename));
    res.send(buf);
  });

  app.get('/api/images/:id/view', filesLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const id = String(req.params.id || '').trim();
    if (!isValidGeneratedImageId(id)) {
      res.status(400).json({ error: 'Некорректный идентификатор изображения.' });
      return;
    }
    const record = loadGeneratedImageMeta(id);
    if (!record) {
      res.status(404).json({ error: 'Изображение не найдено или срок его хранения истёк.' });
      return;
    }
    const tokenParam = typeof req.query.t === 'string' ? req.query.t.trim() : null;
    const tokenAllowed =
      Boolean(tokenParam) &&
      canAccessGeneratedImage(record, { token: tokenParam, verifiedUid: null, visitorSid: null });
    if (!tokenAllowed) {
      const bearer = extractBearerToken(req);
      const verified = bearer ? await verifyFirebaseIdToken(bearer) : null;
      const visitorSid = getVisitorFileSid(req);
      if (
        !canAccessGeneratedImage(record, {
          token: null,
          verifiedUid: verified?.uid ?? null,
          visitorSid,
        })
      ) {
        res.status(403).json({ error: 'Нет доступа к этому изображению.' });
        return;
      }
    }

    const etag = `"${record.id}-${record.size}"`;
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    const buf = await loadGeneratedImageBufferAsync(record);
    if (!buf) {
      res.status(404).json({ error: 'Изображение недоступно на сервере.' });
      return;
    }

    const safeMime =
      record.mimeType === 'image/png' ||
      record.mimeType === 'image/jpeg' ||
      record.mimeType === 'image/webp'
        ? record.mimeType
        : 'application/octet-stream';
    res.setHeader('Content-Type', safeMime);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Content-Disposition', 'inline');
    res.send(buf);
  });

  app.get('/api/images/:id/download', filesLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const id = String(req.params.id || '').trim();
    if (!isValidGeneratedImageId(id)) {
      res.status(400).json({ error: 'Некорректный идентификатор изображения.' });
      return;
    }
    const record = loadGeneratedImageMeta(id);
    if (!record) {
      res.status(404).json({ error: 'Изображение не найдено или срок его хранения истёк.' });
      return;
    }
    const tokenParam = typeof req.query.t === 'string' ? req.query.t.trim() : null;
    const tokenAllowed =
      Boolean(tokenParam) &&
      canAccessGeneratedImage(record, { token: tokenParam, verifiedUid: null, visitorSid: null });
    if (!tokenAllowed) {
      const bearer = extractBearerToken(req);
      const verified = bearer ? await verifyFirebaseIdToken(bearer) : null;
      const visitorSid = getVisitorFileSid(req);
      if (
        !canAccessGeneratedImage(record, {
          token: null,
          verifiedUid: verified?.uid ?? null,
          visitorSid,
        })
      ) {
        res.status(403).json({ error: 'Нет доступа к этому изображению.' });
        return;
      }
    }

    const buf = await loadGeneratedImageBufferAsync(record);
    if (!buf) {
      res.status(404).json({ error: 'Изображение недоступно на сервере.' });
      return;
    }

    const safeMime =
      record.mimeType === 'image/png' ||
      record.mimeType === 'image/jpeg' ||
      record.mimeType === 'image/webp'
        ? record.mimeType
        : 'application/octet-stream';
    res.setHeader('Content-Type', safeMime);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Content-Disposition', createContentDisposition(record.filename));
    res.send(buf);
  });

  app.get('/api/files/:id/preview', filesLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const id = String(req.params.id || '').trim();
    if (!isValidGeneratedFileId(id)) {
      res.status(400).json({ error: 'Некорректный идентификатор файла.' });
      return;
    }
    const record = loadGeneratedFileMeta(id);
    if (!record) {
      res.status(404).json({ error: 'Файл не найден или срок его хранения истёк.' });
      return;
    }
    const tokenParam = typeof req.query.t === 'string' ? req.query.t.trim() : null;
    const bearer = extractBearerToken(req);
    const verified = bearer ? await verifyFirebaseIdToken(bearer) : null;
    const visitorSid = getVisitorFileSid(req);

    if (
      !canAccessGeneratedFile(record, {
        token: tokenParam,
        verifiedUid: verified?.uid ?? null,
        visitorSid,
      })
    ) {
      res.status(403).json({ error: 'Нет доступа к этому файлу.' });
      return;
    }

    const baseInfo = {
      id: record.id,
      filename: record.filename,
      format: record.format,
      title: record.title,
      summary: record.summary,
      version: record.version,
      size: record.size,
      pageCount: record.pageCount,
      hasCharts: record.hasCharts,
      hasImages: record.hasImages,
    };

    if (['txt', 'md', 'csv', 'json', 'xml', 'html'].includes(record.format)) {
      const buf = loadGeneratedFileBuffer(record);
      const rawText = buf ? buf.toString('utf8').replace(/^\uFEFF/, '') : '';
      res.json({
        ...baseInfo,
        previewKind: record.format === 'html' ? 'html' : 'text',
        textContent: rawText.slice(0, 60000),
      });
      return;
    }

    if (record.blueprint.kind === 'presentation') {
      res.json({
        ...baseInfo,
        previewKind: 'slides',
        slides: record.blueprint.slides.map((s) => ({
          layout: s.layout,
          title: s.title,
          subtitle: s.subtitle,
          badge: s.badge,
          bullets: s.bullets,
          leftTitle: s.leftTitle,
          leftBullets: s.leftBullets,
          rightTitle: s.rightTitle,
          rightBullets: s.rightBullets,
          stats: s.stats,
          timeline: s.timeline,
          table: s.table,
          chart: s.chart,
          quoteText: s.quoteText,
          quoteAuthor: s.quoteAuthor,
        })),
      });
      return;
    }

    if (record.blueprint.kind === 'spreadsheet') {
      res.json({
        ...baseInfo,
        previewKind: 'table',
        sheets: record.blueprint.sheets.map((sh) => ({
          name: sh.name,
          headers: sh.columns.map((c) => c.header),
          rows: sh.rows.slice(0, 50).map((row) =>
            row.map((cell) =>
              cell && typeof cell === 'object' && 'formula' in cell
                ? cell.cached !== undefined
                  ? String(cell.cached)
                  : `=${cell.formula}`
                : cell === null || cell === undefined
                  ? ''
                  : String(cell),
            ),
          ),
          summaryRow: sh.summaryRow
            ? sh.summaryRow.cells.map((cell) =>
                cell && typeof cell === 'object' && 'formula' in cell
                  ? cell.cached !== undefined
                    ? String(cell.cached)
                    : `=${cell.formula}`
                  : cell === null || cell === undefined
                    ? ''
                    : String(cell),
              )
            : undefined,
          chartsCount: sh.charts?.length ?? 0,
        })),
      });
      return;
    }

    if (record.blueprint.kind === 'document') {
      res.json({
        ...baseInfo,
        previewKind: 'document',
        sections: record.blueprint.sections.slice(0, 20).map((sec) => ({
          heading: sec.heading,
          paragraphs: sec.paragraphs,
          bullets: sec.bullets,
          numberedList: sec.numberedList,
          checklist: sec.checklist,
          callout: sec.callout,
          table: sec.table,
        })),
      });
      return;
    }

    res.json({ ...baseInfo, previewKind: 'none' });
  });

  app.get('/api/auth/role', sessionReadLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (!token) {
      res.json({ role: 'user', authenticated: false });
      return;
    }
    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      res.json({ role: 'user', authenticated: false });
      return;
    }
    res.json({
      role: verified.role,
      authenticated: true,
    });
  });

  app.get('/api/admin/server/status', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildSafeServerStatus());
  });

  app.post('/api/admin/server/action', adminLimiter, requireDeveloper, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      action?: unknown;
    };
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (action !== 'start' && action !== 'stop' && action !== 'reload') {
      res.status(400).json({
        code: 'INVALID_ACTION',
        error: 'Неизвестная команда управления сервером.',
      });
      return;
    }

    if (action === 'start') {
      serverControlState.serviceEnabled = true;
      res.json({
        ok: true,
        message: 'Сервер Codex AI включён и принимает запросы.',
        server: buildSafeServerStatus(),
      });
      return;
    }

    if (action === 'stop') {
      serverControlState.serviceEnabled = false;
      res.json({
        ok: true,
        message:
          'Обработка пользовательских запросов на сервере остановлена. Панель разработчика остаётся активной для повторного включения.',
        server: buildSafeServerStatus(),
      });
      return;
    }

    // action === 'reload': реальный сброс клиентов, кэшей, лимитов моделей и прогрев соединения
    cachedClient = null;
    cachedClientKey = null;
    modelCooldownUntil.clear();
    modelDailyExhaustedUntil.clear();
    modelOverloadedUntil.clear();
    firebaseCertsCache = null;
    verifiedTokenCache.clear();
    cachedSessionKey = null;
    transcribePrimaryUnavailable = false;
    serverControlState.lastReloadAt = Date.now();
    serverControlState.reloadCount += 1;

    try {
      await fetch('https://generativelanguage.googleapis.com/', {
        method: 'HEAD',
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // ignore pre-warm network failure
    }

    res.json({
      ok: true,
      message: 'Сервисы сервера успешно перезагружены: кэш моделей и соединения обновлены.',
      server: buildSafeServerStatus(),
    });
  });

  // --- Аналитика пользователей и активных сессий (только для панели разработчика) ---
  const USAGE_DATA_DIR = path.resolve(__dirname, '.data');
  const USAGE_STATS_FILE = path.resolve(USAGE_DATA_DIR, 'usage-stats.json');
  const ACTIVE_TAB_TTL_MS = 120_000;
  const RECENT_5M_TTL_MS = 5 * 60 * 1000;

  interface ActiveTabEntry {
    actorHash: string;
    actorType: 'user' | 'guest';
    tabId: string;
    lastSeen: number;
    deviceType: 'mobile' | 'desktop';
  }

  interface PersistedUsageStats {
    firstTrackedAt: number;
    peakOnline: number;
    peakOnlineAt: number | null;
    registeredHashes: string[];
    guestHashes: string[];
    dailyBuckets: Record<string, string[]>;
  }

  const hashActorId = (rawKey: string): string =>
    crypto.createHash('sha256').update(`codex_usage_v1:${rawKey}`).digest('hex').slice(0, 24);

  const getMoscowDayKey = (ts = Date.now()): string => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Moscow',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(ts));
      const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
      const m = parts.find((p) => p.type === 'month')?.value ?? '01';
      const d = parts.find((p) => p.type === 'day')?.value ?? '01';
      return `${y}-${m}-${d}`;
    } catch {
      return new Date(ts).toISOString().slice(0, 10);
    }
  };

  const activeTabs = new Map<string, ActiveTabEntry>();
  const recentActors = new Map<string, { actorType: 'user' | 'guest'; lastSeen: number }>();
  const registeredHashesSet = new Set<string>();
  const guestHashesSet = new Set<string>();
  const dailyBucketsMap = new Map<string, Set<string>>();
  let firstTrackedAt = Date.now();
  let peakOnlineCount = 0;
  let peakOnlineAtMs: number | null = null;

  const loadPersistedUsageStats = () => {
    try {
      if (!USAGE_STATS_FILE.startsWith(USAGE_DATA_DIR + path.sep)) return;
      if (!fs.existsSync(USAGE_STATS_FILE)) return;
      const raw = fs.readFileSync(USAGE_STATS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedUsageStats>;
      if (typeof parsed.firstTrackedAt === 'number' && parsed.firstTrackedAt > 0) {
        firstTrackedAt = Math.min(firstTrackedAt, parsed.firstTrackedAt);
      }
      if (typeof parsed.peakOnline === 'number' && parsed.peakOnline >= 0) {
        peakOnlineCount = parsed.peakOnline;
      }
      if (typeof parsed.peakOnlineAt === 'number' && parsed.peakOnlineAt > 0) {
        peakOnlineAtMs = parsed.peakOnlineAt;
      }
      if (Array.isArray(parsed.registeredHashes)) {
        for (const h of parsed.registeredHashes) {
          if (typeof h === 'string' && h.length >= 16) registeredHashesSet.add(h);
        }
      }
      if (Array.isArray(parsed.guestHashes)) {
        for (const h of parsed.guestHashes) {
          if (typeof h === 'string' && h.length >= 16) guestHashesSet.add(h);
        }
      }
      if (parsed.dailyBuckets && typeof parsed.dailyBuckets === 'object') {
        for (const [dayKey, hashes] of Object.entries(parsed.dailyBuckets)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && Array.isArray(hashes)) {
            const set = new Set<string>();
            for (const h of hashes) {
              if (typeof h === 'string' && h.length >= 16) set.add(h);
            }
            if (set.size > 0) dailyBucketsMap.set(dayKey, set);
          }
        }
      }
    } catch {
      // ignore corrupted stats file and start clean
    }
  };
  loadPersistedUsageStats();

  let usageFlushTimer: ReturnType<typeof setTimeout> | null = null;
  let usageFlushRunning = false;

  const flushUsageStatsNow = async () => {
    if (usageFlushRunning) return;
    usageFlushRunning = true;
    try {
      if (!USAGE_STATS_FILE.startsWith(USAGE_DATA_DIR + path.sep)) return;
      await fs.promises.mkdir(USAGE_DATA_DIR, { recursive: true });
      const dailyKeys = Array.from(dailyBucketsMap.keys()).sort().slice(-30);
      const prunedDailyObj: Record<string, string[]> = {};
      const keepKeys = new Set(dailyKeys);
      for (const k of Array.from(dailyBucketsMap.keys())) {
        if (!keepKeys.has(k)) dailyBucketsMap.delete(k);
      }
      for (const k of dailyKeys) {
        const s = dailyBucketsMap.get(k);
        if (s && s.size > 0) {
          prunedDailyObj[k] = Array.from(s).slice(-20000);
        }
      }
      const payload: PersistedUsageStats = {
        firstTrackedAt,
        peakOnline: peakOnlineCount,
        peakOnlineAt: peakOnlineAtMs,
        registeredHashes: Array.from(registeredHashesSet).slice(-50000),
        guestHashes: Array.from(guestHashesSet).slice(-50000),
        dailyBuckets: prunedDailyObj,
      };
      const tempPath = path.resolve(USAGE_DATA_DIR, `usage-stats.${process.pid}.tmp`);
      await fs.promises.writeFile(tempPath, JSON.stringify(payload), 'utf8');
      await fs.promises.rename(tempPath, USAGE_STATS_FILE);
    } catch {
      // ignore background disk persistence errors
    } finally {
      usageFlushRunning = false;
    }
  };

  const scheduleUsageFlush = () => {
    if (usageFlushTimer) return;
    usageFlushTimer = setTimeout(() => {
      usageFlushTimer = null;
      void flushUsageStatsNow();
    }, 3500);
  };

  const pruneActivePresence = (now = Date.now()) => {
    const activeCutoff = now - ACTIVE_TAB_TTL_MS;
    for (const [key, entry] of activeTabs.entries()) {
      if (entry.lastSeen < activeCutoff) {
        activeTabs.delete(key);
      }
    }
    const recentCutoff = now - 24 * 60 * 60 * 1000;
    for (const [hash, entry] of recentActors.entries()) {
      if (entry.lastSeen < recentCutoff) {
        recentActors.delete(hash);
      }
    }
  };

  const buildUsersAnalyticsSnapshot = () => {
    const now = Date.now();
    pruneActivePresence(now);

    const onlineActorDevices = new Map<
      string,
      { actorType: 'user' | 'guest'; deviceType: 'mobile' | 'desktop' }
    >();
    for (const tab of activeTabs.values()) {
      const existing = onlineActorDevices.get(tab.actorHash);
      if (!existing) {
        onlineActorDevices.set(tab.actorHash, {
          actorType: tab.actorType,
          deviceType: tab.deviceType,
        });
      } else {
        if (tab.actorType === 'user') existing.actorType = 'user';
        if (tab.deviceType === 'mobile') existing.deviceType = 'mobile';
      }
    }

    let onlineAuthenticated = 0;
    let onlineGuests = 0;
    let onlineMobile = 0;
    let onlineDesktop = 0;
    for (const info of onlineActorDevices.values()) {
      if (info.actorType === 'user') onlineAuthenticated += 1;
      else onlineGuests += 1;
      if (info.deviceType === 'mobile') onlineMobile += 1;
      else onlineDesktop += 1;
    }

    const onlineNow = onlineActorDevices.size;
    if (onlineNow > peakOnlineCount) {
      peakOnlineCount = onlineNow;
      peakOnlineAtMs = now;
      scheduleUsageFlush();
    }

    const cutoff5m = now - RECENT_5M_TTL_MS;
    let activeLast5Min = 0;
    for (const entry of recentActors.values()) {
      if (entry.lastSeen >= cutoff5m) {
        activeLast5Min += 1;
      }
    }

    const todayKey = getMoscowDayKey(now);
    const activeToday = dailyBucketsMap.get(todayKey)?.size ?? 0;

    const sevenDaySet = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const key = getMoscowDayKey(now - i * 24 * 60 * 60 * 1000);
      const daySet = dailyBucketsMap.get(key);
      if (daySet) {
        for (const h of daySet) sevenDaySet.add(h);
      }
    }

    const totalRegistered = registeredHashesSet.size;
    const totalGuests = guestHashesSet.size;
    const totalAllTime = totalRegistered + totalGuests;

    return {
      onlineNow,
      activeTabsNow: activeTabs.size,
      onlineAuthenticated,
      onlineGuests,
      onlineMobile,
      onlineDesktop,
      activeLast5Min: Math.max(activeLast5Min, onlineNow),
      activeToday: Math.max(activeToday, onlineNow),
      activeLast7Days: Math.max(sevenDaySet.size, activeToday, onlineNow),
      totalAllTime: Math.max(totalAllTime, onlineNow),
      totalRegistered,
      totalGuests,
      peakOnline: peakOnlineCount,
      peakOnlineAt: peakOnlineAtMs,
      firstTrackedAt,
      serverStartedAt: serverControlState.startedAt,
    };
  };

  app.post('/api/presence', presenceLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      visitorId?: unknown;
      tabId?: unknown;
      leaving?: unknown;
    };

    const visitorId =
      typeof body.visitorId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(body.visitorId)
        ? body.visitorId
        : '';
    const tabId =
      typeof body.tabId === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.tabId)
        ? body.tabId
        : 'default';
    const leaving = body.leaving === true;

    if (!visitorId) {
      res.status(400).json({ ok: false });
      return;
    }

    const guestHash = hashActorId(`v:${visitorId}`);
    let actorHash = guestHash;
    let actorType: 'user' | 'guest' = 'guest';

    const token = extractBearerToken(req);
    if (token) {
      const verified = await verifyFirebaseIdToken(token);
      if (verified?.uid) {
        actorHash = hashActorId(`u:${verified.uid}`);
        actorType = 'user';
        // Удаляем прежний гостевой хеш этого браузера, чтобы не считать одного человека дважды при входе в Google
        let removedGuest = false;
        if (guestHashesSet.delete(guestHash)) {
          removedGuest = true;
        }
        for (const daySet of dailyBucketsMap.values()) {
          if (daySet.delete(guestHash)) {
            removedGuest = true;
          }
        }
        if (removedGuest) {
          scheduleUsageFlush();
        }
        const staleGuestTabKey = `${guestHash}:${tabId}`;
        activeTabs.delete(staleGuestTabKey);
        recentActors.delete(guestHash);
      }
    }

    const tabMapKey = `${actorHash}:${tabId}`;
    const now = Date.now();

    if (leaving) {
      activeTabs.delete(tabMapKey);
      res.json({ ok: true });
      return;
    }

    const ua = String(req.headers['user-agent'] || '');
    const deviceType: 'mobile' | 'desktop' =
      /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua) ? 'mobile' : 'desktop';

    pruneActivePresence(now);
    if (activeTabs.size < 5000 || activeTabs.has(tabMapKey)) {
      activeTabs.set(tabMapKey, {
        actorHash,
        actorType,
        tabId,
        lastSeen: now,
        deviceType,
      });
    }
    if (recentActors.size < 20000 || recentActors.has(actorHash)) {
      recentActors.set(actorHash, { actorType, lastSeen: now });
    }

    const MAX_TRACKED_HASHES = 50_000;
    const MAX_DAILY_BUCKET = 20_000;
    const MAX_DAILY_DAYS = 30;
    let changed = false;
    if (actorType === 'user') {
      if (!registeredHashesSet.has(actorHash) && registeredHashesSet.size < MAX_TRACKED_HASHES) {
        registeredHashesSet.add(actorHash);
        changed = true;
      }
    } else if (!guestHashesSet.has(actorHash) && guestHashesSet.size < MAX_TRACKED_HASHES) {
      guestHashesSet.add(actorHash);
      changed = true;
    }

    const dayKey = getMoscowDayKey(now);
    let daySet = dailyBucketsMap.get(dayKey);
    if (!daySet) {
      if (dailyBucketsMap.size >= MAX_DAILY_DAYS) {
        const sortedDays = Array.from(dailyBucketsMap.keys()).sort();
        while (dailyBucketsMap.size >= MAX_DAILY_DAYS && sortedDays.length > 0) {
          const oldest = sortedDays.shift();
          if (oldest) dailyBucketsMap.delete(oldest);
        }
      }
      daySet = new Set<string>();
      dailyBucketsMap.set(dayKey, daySet);
    }
    if (!daySet.has(actorHash) && daySet.size < MAX_DAILY_BUCKET) {
      daySet.add(actorHash);
      changed = true;
    }

    pruneActivePresence(now);
    const onlineSet = new Set<string>();
    for (const tab of activeTabs.values()) {
      onlineSet.add(tab.actorHash);
    }
    const currentOnlineActors = onlineSet.size;
    if (currentOnlineActors > peakOnlineCount) {
      peakOnlineCount = currentOnlineActors;
      peakOnlineAtMs = now;
      changed = true;
    }

    if (changed) {
      scheduleUsageFlush();
    }

    res.json({ ok: true });
  });

  app.get('/api/admin/analytics/users', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const verifiedDev = res.locals.verifiedDeveloper as VerifiedFirebaseUser | undefined;
    if (verifiedDev?.uid) {
      const devHash = hashActorId(`u:${verifiedDev.uid}`);
      const now = Date.now();
      const hasActiveDevTab = Array.from(activeTabs.values()).some(
        (t) => t.actorHash === devHash && t.lastSeen >= now - ACTIVE_TAB_TTL_MS,
      );
      if (!hasActiveDevTab) {
        const ua = String(req.headers['user-agent'] || '');
        const deviceType: 'mobile' | 'desktop' =
          /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua) ? 'mobile' : 'desktop';
        activeTabs.set(`${devHash}:admin`, {
          actorHash: devHash,
          actorType: 'user',
          tabId: 'admin',
          lastSeen: now,
          deviceType,
        });
      }
      recentActors.set(devHash, { actorType: 'user', lastSeen: now });
      let changed = false;
      if (!registeredHashesSet.has(devHash)) {
        registeredHashesSet.add(devHash);
        changed = true;
      }
      const dayKey = getMoscowDayKey(now);
      let daySet = dailyBucketsMap.get(dayKey);
      if (!daySet) {
        daySet = new Set<string>();
        dailyBucketsMap.set(dayKey, daySet);
      }
      if (!daySet.has(devHash)) {
        daySet.add(devHash);
        changed = true;
      }
      if (changed) {
        scheduleUsageFlush();
      }
    }
    res.json(buildUsersAnalyticsSnapshot());
  });

  // --- Глобальный характер ИИ (только для панели разработчика) ---
  const CHARACTER_PROFILE_IDS = new Set([
    'standard',
    'friendly',
    'professional',
    'serious',
    'cheerful',
    'calm',
    'smart_companion',
    'concise_helper',
    'custom',
  ]);

  interface ServerAiCharacterTraits {
    friendliness: number;
    humor: number;
    seriousness: number;
    detail: number;
    brevity: number;
    proactivity: number;
    expressiveness: number;
  }

  interface ServerAiCharacterConfig {
    isDefault: boolean;
    profileId: string;
    traits: ServerAiCharacterTraits;
    customInstruction: string;
    updatedAt: number;
  }

  // Замороженный исходный стандартный профиль Codex AI до любых изменений характера
  const ORIGINAL_BASELINE_CHAT_LINES = Object.freeze([
    'Ты — Codex AI, умный и полезный ИИ-ассистент. Если пользователь спросит, кто ты — представляйся только как Codex AI. Не начинай обычные ответы со слов «Привет! Я Codex AI» или упоминания своего имени — сразу переходи к ответу.',
    'Отвечай на русском (если не запрошен другой язык), естественно, понятно и в привычном стиле Codex AI, используя Markdown там, где это улучшает читаемость.',
  ]);

  const ORIGINAL_BASELINE_VOICE_LINES = Object.freeze([
    'Ты — Codex AI, умный и быстрый голосовой ассистент. Если пользователь спросит, кто ты — представляйся только как Codex AI. Не начинай ответы с «Привет! Я Codex AI» без необходимости — сразу давай полезный ответ.',
    'Отвечай на русском (если не запрошен другой язык), как живой внимательный собеседник: ёмко, естественно и разговорно, по умолчанию в 1–3 коротких предложениях (подробнее — только если пользователь прямо попросил), без Markdown-звёздочек, таблиц и заголовков.',
  ]);

  const ORIGINAL_BASELINE_CHARACTER: Readonly<ServerAiCharacterConfig> = Object.freeze({
    isDefault: true,
    profileId: 'standard',
    traits: Object.freeze({
      friendliness: 65,
      humor: 25,
      seriousness: 50,
      detail: 55,
      brevity: 55,
      proactivity: 50,
      expressiveness: 45,
    }),
    customInstruction: '',
    updatedAt: 0,
  });

  const CHARACTER_BASELINE_FILE = path.resolve(USAGE_DATA_DIR, 'ai-character-baseline.json');
  const CHARACTER_ACTIVE_FILE = path.resolve(USAGE_DATA_DIR, 'ai-character.json');

  const cloneOriginalBaselineCharacter = (): ServerAiCharacterConfig => ({
    isDefault: true,
    profileId: 'standard',
    traits: { ...ORIGINAL_BASELINE_CHARACTER.traits },
    customInstruction: '',
    updatedAt: 0,
  });

  const clampCharacterScore = (val: unknown, fallback: number): number => {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };

  const sanitizeCharacterConfigInput = (raw: unknown): ServerAiCharacterConfig | null => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const rawTraits =
      obj.traits && typeof obj.traits === 'object' ? (obj.traits as Record<string, unknown>) : {};
    const base = ORIGINAL_BASELINE_CHARACTER.traits;
    const profileId =
      typeof obj.profileId === 'string' && CHARACTER_PROFILE_IDS.has(obj.profileId)
        ? obj.profileId
        : 'custom';
    const customInstruction =
      typeof obj.customInstruction === 'string' ? obj.customInstruction.trim().slice(0, 2000) : '';
    const traits: ServerAiCharacterTraits = {
      friendliness: clampCharacterScore(rawTraits.friendliness, base.friendliness),
      humor: clampCharacterScore(rawTraits.humor, base.humor),
      seriousness: clampCharacterScore(rawTraits.seriousness, base.seriousness),
      detail: clampCharacterScore(rawTraits.detail, base.detail),
      brevity: clampCharacterScore(rawTraits.brevity, base.brevity),
      proactivity: clampCharacterScore(rawTraits.proactivity, base.proactivity),
      expressiveness: clampCharacterScore(rawTraits.expressiveness, base.expressiveness),
    };
    const isExactStandard =
      profileId === 'standard' &&
      !customInstruction &&
      traits.friendliness === base.friendliness &&
      traits.humor === base.humor &&
      traits.seriousness === base.seriousness &&
      traits.detail === base.detail &&
      traits.brevity === base.brevity &&
      traits.proactivity === base.proactivity &&
      traits.expressiveness === base.expressiveness;

    return {
      isDefault: isExactStandard || obj.isDefault === true && !customInstruction && profileId === 'standard',
      profileId: isExactStandard ? 'standard' : profileId === 'standard' ? 'custom' : profileId,
      traits,
      customInstruction,
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
          ? obj.updatedAt
          : Date.now(),
    };
  };

  const ensureCharacterBaselineSnapshot = (): boolean => {
    try {
      if (
        !CHARACTER_BASELINE_FILE.startsWith(USAGE_DATA_DIR + path.sep) ||
        !CHARACTER_ACTIVE_FILE.startsWith(USAGE_DATA_DIR + path.sep)
      ) {
        return false;
      }
      fs.mkdirSync(USAGE_DATA_DIR, { recursive: true });
      if (!fs.existsSync(CHARACTER_BASELINE_FILE)) {
        const snapshotPayload = {
          version: 1,
          preservedAt: Date.now(),
          profile: cloneOriginalBaselineCharacter(),
          chatBaseline: Array.from(ORIGINAL_BASELINE_CHAT_LINES),
          voiceBaseline: Array.from(ORIGINAL_BASELINE_VOICE_LINES),
        };
        fs.writeFileSync(CHARACTER_BASELINE_FILE, JSON.stringify(snapshotPayload, null, 2), 'utf8');
      }
      return true;
    } catch {
      return false;
    }
  };

  let activeCharacterConfig: ServerAiCharacterConfig = cloneOriginalBaselineCharacter();

  const loadActiveCharacterConfig = () => {
    ensureCharacterBaselineSnapshot();
    try {
      if (!CHARACTER_ACTIVE_FILE.startsWith(USAGE_DATA_DIR + path.sep)) return;
      if (!fs.existsSync(CHARACTER_ACTIVE_FILE)) return;
      const parsed = JSON.parse(fs.readFileSync(CHARACTER_ACTIVE_FILE, 'utf8'));
      const sanitized = sanitizeCharacterConfigInput(parsed);
      if (sanitized) {
        activeCharacterConfig = sanitized;
      }
    } catch {
      activeCharacterConfig = cloneOriginalBaselineCharacter();
    }
  };
  loadActiveCharacterConfig();

  const persistActiveCharacterConfig = async (cfg: ServerAiCharacterConfig): Promise<void> => {
    if (!CHARACTER_ACTIVE_FILE.startsWith(USAGE_DATA_DIR + path.sep)) {
      throw new Error('INVALID_CHARACTER_PATH');
    }
    await fs.promises.mkdir(USAGE_DATA_DIR, { recursive: true });
    const tempPath = path.resolve(USAGE_DATA_DIR, `ai-character.${process.pid}.tmp`);
    await fs.promises.writeFile(tempPath, JSON.stringify(cfg), 'utf8');
    await fs.promises.rename(tempPath, CHARACTER_ACTIVE_FILE);
    activeCharacterConfig = cfg;
  };

  const resolveRequestCharacterConfig = (raw: unknown): ServerAiCharacterConfig => {
    if (raw && typeof raw === 'object') {
      const sanitized = sanitizeCharacterConfigInput(raw);
      if (sanitized) return sanitized;
    }
    return activeCharacterConfig;
  };

  const describeTraitLevel = (score: number, low: string, mid: string, high: string): string => {
    if (score >= 70) return high;
    if (score <= 30) return low;
    return mid;
  };

  const buildCharacterBehaviorDirective = (
    cfg: ServerAiCharacterConfig,
    isVoiceMode: boolean,
  ): string => {
    // При активном стандартном профиле не меняем исходные инструкции ни на символ
    if (cfg.isDefault && cfg.profileId === 'standard' && !cfg.customInstruction.trim()) {
      return '';
    }

    const t = cfg.traits;
    const directives: string[] = [
      `• Дружелюбие (${t.friendliness}/100): ${describeTraitLevel(
        t.friendliness,
        'общайся нейтрально и дистанцированно, без лишнего тепла.',
        'поддерживай вежливый и доброжелательный тон.',
        'общайся максимально тепло, приветливо и по-доброму.',
      )}`,
      `• Юмор (${t.humor}/100): ${describeTraitLevel(
        t.humor,
        'избегай шуток и иронии, отвечай строго по делу.',
        'иногда допускай уместную лёгкую улыбку или мягкую шутку, если это органично.',
        'чаще добавляй лёгкий, умный и уместный юмор, сохраняя пользу ответа.',
      )}`,
      `• Серьёзность (${t.seriousness}/100): ${describeTraitLevel(
        t.seriousness,
        'используй живую, непринуждённую и неформальную манеру речи.',
        'сохраняй сбалансированный, спокойный тон без излишнего официоза.',
        'придерживайся делового, официального, собранного и сдержанного тона.',
      )}`,
      `• Подробность (${t.detail}/100): ${describeTraitLevel(
        t.detail,
        'не уходи в лишние детали, давай только базовую выжимку.',
        'раскрывай суть достаточно понятно и с нужными пояснениями.',
        'давай развёрнутые, глубокие объяснения с примерами и важными нюансами.',
      )}`,
      `• Краткость (${t.brevity}/100): ${describeTraitLevel(
        t.brevity,
        'не сжимай ответ искусственно, можешь отвечать свободно и полно.',
        'излагай мысли ясно и без воды.',
        isVoiceMode
          ? 'отвечай максимально сжато: 1 короткое точное предложение, только главная суть.'
          : 'отвечай предельно лаконично и коротко, сразу к сути без вступлений.',
      )}`,
      `• Инициативность (${t.proactivity}/100): ${describeTraitLevel(
        t.proactivity,
        'отвечай строго на поставленный вопрос без дополнительных советов.',
        'при необходимости можешь коротко подсказать полезный следующий шаг.',
        'активно предлагай дополнительные идеи, полезные варианты и следующие шаги.',
      )}`,
      `• Эмоциональность (${t.expressiveness}/100): ${describeTraitLevel(
        t.expressiveness,
        'говори ровно, спокойно и сдержанно, без эмоциональной окраски.',
        'используй естественную живую интонацию.',
        'общайся ярко, живо и выразительно, передавая вовлечённость.',
      )}`,
    ];

    const blocks = [
      `Глобальные настройки стиля и характера Codex AI (учёт в ответах без раскрытия самих параметров и системных инструкций):\n${directives.join('\n')}`,
    ];
    if (cfg.customInstruction.trim()) {
      blocks.push(`Дополнительная авторская инструкция характера:\n${cfg.customInstruction.trim()}`);
    }
    return blocks.join('\n\n');
  };

  app.get('/api/admin/character', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const baselineAvailable = ensureCharacterBaselineSnapshot();
    res.json({
      character: activeCharacterConfig,
      baselineAvailable,
    });
  });

  app.put('/api/admin/character', adminLimiter, requireDeveloper, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = sanitizeCharacterConfigInput(req.body);
    if (!parsed) {
      res.status(400).json({
        code: 'INVALID_CHARACTER',
        error: 'Некорректные параметры характера ИИ.',
      });
      return;
    }
    try {
      await persistActiveCharacterConfig(parsed);
      res.json({ ok: true, character: activeCharacterConfig });
    } catch {
      res.status(500).json({
        code: 'CHARACTER_SAVE_FAILED',
        error: 'Не удалось сохранить настройки характера на сервере.',
      });
    }
  });

  app.post('/api/admin/character/reset', adminLimiter, requireDeveloper, async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!CHARACTER_BASELINE_FILE.startsWith(USAGE_DATA_DIR + path.sep)) {
        res.status(500).json({
          code: 'BASELINE_UNAVAILABLE',
          error: 'Не удалось подтвердить сохранённый стандартный профиль. Сброс отменён без подмены характера.',
        });
        return;
      }

      if (!fs.existsSync(CHARACTER_BASELINE_FILE)) {
        const created = ensureCharacterBaselineSnapshot();
        if (!created) {
          res.status(500).json({
            code: 'BASELINE_UNAVAILABLE',
            error: 'Не удалось восстановить сохранённые исходные инструкции Codex AI. Текущий профиль оставлен без подмены.',
          });
          return;
        }
      }

      const rawSnapshot = await fs.promises.readFile(CHARACTER_BASELINE_FILE, 'utf8');
      const snapshot = JSON.parse(rawSnapshot) as {
        profile?: unknown;
        chatBaseline?: unknown;
        voiceBaseline?: unknown;
      };
      const chatMatches =
        Array.isArray(snapshot.chatBaseline) &&
        snapshot.chatBaseline.length === ORIGINAL_BASELINE_CHAT_LINES.length &&
        snapshot.chatBaseline.every((line, i) => line === ORIGINAL_BASELINE_CHAT_LINES[i]);
      const voiceMatches =
        Array.isArray(snapshot.voiceBaseline) &&
        snapshot.voiceBaseline.length === ORIGINAL_BASELINE_VOICE_LINES.length &&
        snapshot.voiceBaseline.every((line, i) => line === ORIGINAL_BASELINE_VOICE_LINES[i]);

      if (!chatMatches || !voiceMatches) {
        res.status(500).json({
          code: 'BASELINE_CORRUPTED',
          error: 'Исходный стандартный профиль повреждён и не может быть гарантированно восстановлен. Подмена другим профилем не выполнена.',
        });
        return;
      }

      const restored = cloneOriginalBaselineCharacter();
      restored.updatedAt = Date.now();
      await persistActiveCharacterConfig(restored);
      res.json({ ok: true, character: activeCharacterConfig });
    } catch {
      res.status(500).json({
        code: 'BASELINE_RESTORE_FAILED',
        error: 'Не удалось восстановить исходные системные инструкции и стандартный профиль. Подмена другим характером не выполнена.',
      });
    }
  });

  app.post('/api/admin/character/preview', adminLimiter, requireDeveloper, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        code: 'API_KEY_MISSING',
        error: 'Ключ GEMINI_API_KEY не настроен на сервере для предварительного просмотра.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      prompt?: unknown;
      character?: unknown;
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';
    if (!prompt) {
      res.status(400).json({
        code: 'EMPTY_PREVIEW_PROMPT',
        error: 'Введите тестовый запрос для предварительного просмотра.',
      });
      return;
    }

    const draftCharacter = sanitizeCharacterConfigInput(body.character);
    if (!draftCharacter) {
      res.status(400).json({
        code: 'INVALID_CHARACTER',
        error: 'Некорректные параметры характера для предварительного просмотра.',
      });
      return;
    }

    const draftDirective = buildCharacterBehaviorDirective(draftCharacter, false);
    const previewSystemInstruction = [
      ...ORIGINAL_BASELINE_CHAT_LINES,
      draftDirective,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const ai = getGeminiClient(apiKey);
      const liteAvailable =
        !isModelInCooldown('gemini-3.1-flash-lite') &&
        !isModelDailyExhausted('gemini-3.1-flash-lite') &&
        !isModelOverloaded('gemini-3.1-flash-lite');
      const primaryPreviewModel = liteAvailable ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
      const fallbackPreviewModel =
        primaryPreviewModel === 'gemini-3.1-flash-lite'
          ? 'gemini-4-hydrogen'
          : 'gemini-3.1-flash-lite';

      let previewModel = primaryPreviewModel;
      let reply = '';
      try {
        const response = await ai.models.generateContent({
          model: previewModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction: previewSystemInstruction,
            thinkingConfig: {
              thinkingLevel:
                previewModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        reply = (response.text || '').trim();
      } catch (firstErr: unknown) {
        if (isRateLimitError(firstErr)) {
          markModelRateLimited(previewModel, getErrorMessage(firstErr));
        }
        previewModel = fallbackPreviewModel;
        const fallbackResponse = await ai.models.generateContent({
          model: previewModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction: previewSystemInstruction,
            thinkingConfig: {
              thinkingLevel:
                previewModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        reply = (fallbackResponse.text || '').trim();
      }

      if (!reply) {
        res.status(502).json({
          code: 'EMPTY_PREVIEW_REPLY',
          error: 'Модель вернула пустой ответ при проверке. Попробуйте ещё раз.',
        });
        return;
      }

      res.json({
        ok: true,
        reply,
        model: previewModel,
      });
    } catch (err: unknown) {
      res.status(502).json({
        code: 'PREVIEW_FAILED',
        error: `Не удалось получить тестовый ответ: ${getErrorMessage(err).slice(0, 180)}`,
      });
    }
  });

  app.post('/api/character/preview', chatLimiter, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        code: 'API_KEY_MISSING',
        error: 'Ключ GEMINI_API_KEY не настроен на сервере для предварительного просмотра.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      prompt?: unknown;
      character?: unknown;
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';
    if (!prompt) {
      res.status(400).json({
        code: 'EMPTY_PREVIEW_PROMPT',
        error: 'Введите тестовый запрос для предварительного просмотра.',
      });
      return;
    }

    const draftCharacter = sanitizeCharacterConfigInput(body.character);
    if (!draftCharacter) {
      res.status(400).json({
        code: 'INVALID_CHARACTER',
        error: 'Некорректные параметры характера для предварительного просмотра.',
      });
      return;
    }

    const draftDirective = buildCharacterBehaviorDirective(draftCharacter, false);
    const previewSystemInstruction = [
      ...ORIGINAL_BASELINE_CHAT_LINES,
      draftDirective,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const ai = getGeminiClient(apiKey);
      const liteAvailable =
        !isModelInCooldown('gemini-3.1-flash-lite') &&
        !isModelDailyExhausted('gemini-3.1-flash-lite') &&
        !isModelOverloaded('gemini-3.1-flash-lite');
      const primaryPreviewModel = liteAvailable ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
      const fallbackPreviewModel =
        primaryPreviewModel === 'gemini-3.1-flash-lite'
          ? 'gemini-4-hydrogen'
          : 'gemini-3.1-flash-lite';

      let previewModel = primaryPreviewModel;
      let reply = '';
      try {
        const response = await ai.models.generateContent({
          model: previewModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction: previewSystemInstruction,
            thinkingConfig: {
              thinkingLevel:
                previewModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        reply = (response.text || '').trim();
      } catch (firstErr: unknown) {
        if (isRateLimitError(firstErr)) {
          markModelRateLimited(previewModel, getErrorMessage(firstErr));
        }
        previewModel = fallbackPreviewModel;
        const fallbackResponse = await ai.models.generateContent({
          model: previewModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction: previewSystemInstruction,
            thinkingConfig: {
              thinkingLevel:
                previewModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        reply = (fallbackResponse.text || '').trim();
      }

      if (!reply) {
        res.status(502).json({
          code: 'EMPTY_PREVIEW_REPLY',
          error: 'Модель вернула пустой ответ при проверке. Попробуйте ещё раз.',
        });
        return;
      }

      res.json({
        ok: true,
        reply,
        model: previewModel,
      });
    } catch (err: unknown) {
      res.status(502).json({
        code: 'PREVIEW_FAILED',
        error: `Не удалось получить тестовый ответ: ${getErrorMessage(err).slice(0, 180)}`,
      });
    }
  });

  // ── CODEX AGENT (developer-only control plane + authenticated device bridge) ──
  const VALID_AGENT_PLATFORMS = new Set<AgentDevicePlatform>([
    'macos',
    'windows',
    'linux',
    'ios',
    'android',
  ]);

  const AGENT_DEVICE_COOKIE = 'cdx_agent_dev';
  const AGENT_DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

  const setAgentDeviceCookie = (req: Request, res: Response, deviceId: string, deviceToken: string): void => {
    const encrypted = encryptAuthCookiePayload({
      key: AGENT_DEVICE_COOKIE,
      value: JSON.stringify({ deviceId, deviceToken }),
    });
    if (!encrypted) return;
    const https = isHttpsRequest(req);
    const attrs = https
      ? `Path=/api; Max-Age=${AGENT_DEVICE_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=None; Partitioned`
      : `Path=/api; Max-Age=${AGENT_DEVICE_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax`;
    res.append('Set-Cookie', `${AGENT_DEVICE_COOKIE}=${encrypted}; ${attrs}`);
  };

  const clearAgentDeviceCookie = (req: Request, res: Response): void => {
    const https = isHttpsRequest(req);
    const attrs = https
      ? 'Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned'
      : 'Path=/api; Max-Age=0; HttpOnly; SameSite=Lax';
    res.append('Set-Cookie', `${AGENT_DEVICE_COOKIE}=; ${attrs}`);
  };

  const readAgentDeviceFromCookie = (req: Request): { device: AgentDeviceRecord; deviceToken: string } | null => {
    const cookies = parseCookies(req.headers.cookie);
    const rawCookie = cookies[AGENT_DEVICE_COOKIE];
    if (!rawCookie) return null;
    const decoded = decryptAuthCookiePayload(rawCookie);
    if (!decoded || decoded.key !== AGENT_DEVICE_COOKIE) return null;
    try {
      const parsed = JSON.parse(decoded.value) as { deviceId?: unknown; deviceToken?: unknown };
      if (typeof parsed.deviceId !== 'string' || typeof parsed.deviceToken !== 'string') return null;
      const device = codexAgentHub.authenticateDevice(parsed.deviceToken);
      if (!device || device.id !== parsed.deviceId) return null;
      return { device, deviceToken: parsed.deviceToken };
    } catch {
      return null;
    }
  };

  const requireAgentDevice = (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Cache-Control', 'no-store');
    const headerToken = String(req.headers['x-codex-device-token'] || '').trim();
    let device: AgentDeviceRecord | null = null;
    if (headerToken) {
      device = codexAgentHub.authenticateDevice(headerToken);
    } else {
      device = readAgentDeviceFromCookie(req)?.device ?? null;
    }
    if (!device) {
      res.status(401).json({
        code: 'DEVICE_UNAUTHORIZED',
        error: 'Токен устройства недействителен или доступ был отозван разработчиком.',
      });
      return;
    }
    res.locals.agentDevice = device;
    next();
  };

  app.get('/api/admin/agent/state', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...codexAgentHub.getSnapshot(),
      geminiConfigured: Boolean(getConfiguredApiKey()),
      groqConfigured: getGroqConfig().configured,
    });
  });

  app.get('/api/admin/agent/stream', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('snapshot', codexAgentHub.getSnapshot());
    const unsubscribe = codexAgentHub.subscribe((event, data) => {
      writeEvent(event, data);
    });
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  app.get(
    '/api/admin/agent/devices/:deviceId/frame',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const deviceId = String(req.params.deviceId || '').trim();
      if (!/^dev_[a-zA-Z0-9_-]{8,40}$/.test(deviceId)) {
        res.status(400).json({ error: 'Некорректный ID устройства.' });
        return;
      }
      const frame = codexAgentHub.getDeviceFrame(deviceId);
      if (!frame) {
        res.status(404).json({ error: 'Кадр экрана пока не поступал.' });
        return;
      }
      res.json(frame);
    },
  );

  app.post('/api/admin/agent/pair-code', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      targetKind?: unknown;
      targetPlatformHint?: unknown;
      label?: unknown;
    };
    const rawPlat = typeof body.targetPlatformHint === 'string' ? body.targetPlatformHint.toLowerCase() : '';
    if (body.targetKind === 'phone' || rawPlat === 'ios' || rawPlat === 'android') {
      res.status(400).json({ error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).' });
      return;
    }
    const targetPlatformHint = VALID_AGENT_PLATFORMS.has(rawPlat as AgentDevicePlatform)
      ? (rawPlat as AgentDevicePlatform)
      : undefined;
    const label = typeof body.label === 'string' ? body.label : undefined;

    const pairing = codexAgentHub.createPairingCode({
      targetKind: 'computer',
      targetPlatformHint,
      label,
    });
    res.json({ ok: true, pairing });
  });

  app.get('/api/admin/agent/this-device', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookies(req.headers.cookie);
    const hasCookie = Boolean(cookies[AGENT_DEVICE_COOKIE]);
    const restored = readAgentDeviceFromCookie(req);
    if (!restored || restored.device.kind !== 'computer') {
      if (hasCookie) clearAgentDeviceCookie(req, res);
      res.json({ connected: false, device: null });
      return;
    }
    setAgentDeviceCookie(req, res, restored.device.id, restored.deviceToken);
    res.json({
      connected: true,
      device: codexAgentHub.toPublicDevice(restored.device),
    });
  });

  app.post('/api/admin/agent/this-device/connect', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      name?: unknown;
      platform?: unknown;
      osVersion?: unknown;
      agentVersion?: unknown;
      workspaceHint?: unknown;
      capabilities?: unknown;
      permissionsGranted?: unknown;
    };
    const rawPlat = typeof body.platform === 'string' ? body.platform.toLowerCase() : '';
    if (rawPlat === 'ios' || rawPlat === 'android') {
      res.status(400).json({ error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).' });
      return;
    }
    if (!VALID_AGENT_PLATFORMS.has(rawPlat as AgentDevicePlatform)) {
      res.status(400).json({ error: 'Неподдерживаемая платформа устройства.' });
      return;
    }
    const platform = rawPlat as AgentDevicePlatform;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const capabilities =
      body.capabilities && typeof body.capabilities === 'object'
        ? (body.capabilities as Record<string, boolean>)
        : undefined;
    const permissionsGranted = Array.isArray(body.permissionsGranted)
      ? body.permissionsGranted.filter((x): x is string => typeof x === 'string')
      : undefined;
    const osVersion = typeof body.osVersion === 'string' ? body.osVersion : undefined;
    const agentVersion = typeof body.agentVersion === 'string' ? body.agentVersion : undefined;
    const workspaceHint = typeof body.workspaceHint === 'string' ? body.workspaceHint : undefined;

    const existing = readAgentDeviceFromCookie(req);
    if (existing) {
      const updated = codexAgentHub.updateDeviceSettings(existing.device.id, {
        name: name || undefined,
        capabilities,
        permissionsGranted,
        osVersion,
        agentVersion,
        workspaceHint,
      });
      if (updated) {
        setAgentDeviceCookie(req, res, existing.device.id, existing.deviceToken);
        res.json({ ok: true, device: updated, reused: true });
        return;
      }
    }

    const pairing = codexAgentHub.createPairingCode({
      targetKind: platform === 'ios' || platform === 'android' ? 'phone' : 'computer',
      targetPlatformHint: platform,
      label: name || undefined,
    });
    const paired = codexAgentHub.pairDeviceWithCode({
      code: pairing.code,
      name: name || pairing.label,
      platform,
      osVersion,
      agentVersion,
      workspaceHint,
      capabilities,
      permissionsGranted,
    });
    if ('error' in paired) {
      res.status(paired.status).json({ error: paired.error });
      return;
    }
    setAgentDeviceCookie(req, res, paired.device.id, paired.deviceToken);
    res.json({ ok: true, device: paired.device, reused: false });
  });

  app.post('/api/admin/agent/this-device/disconnect', adminLimiter, requireDeveloper, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const existing = readAgentDeviceFromCookie(req);
    if (existing) {
      codexAgentHub.revokeDevice(existing.device.id);
    }
    clearAgentDeviceCookie(req, res);
    res.json({ ok: true });
  });

  app.put(
    '/api/admin/agent/devices/:deviceId/settings',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const deviceId = String(req.params.deviceId || '').trim();
      if (!/^dev_[a-zA-Z0-9_-]{8,40}$/.test(deviceId)) {
        res.status(400).json({ error: 'Некорректный ID устройства.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        name?: unknown;
        capabilities?: unknown;
        permissionsGranted?: unknown;
        workspaceHint?: unknown;
      };
      const updated = codexAgentHub.updateDeviceSettings(deviceId, {
        name: typeof body.name === 'string' ? body.name : undefined,
        capabilities:
          body.capabilities && typeof body.capabilities === 'object'
            ? (body.capabilities as Record<string, boolean>)
            : undefined,
        permissionsGranted: Array.isArray(body.permissionsGranted)
          ? body.permissionsGranted.filter((x): x is string => typeof x === 'string')
          : undefined,
        workspaceHint: typeof body.workspaceHint === 'string' ? body.workspaceHint : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'Устройство не найдено или отключено.' });
        return;
      }
      res.json({ ok: true, device: updated });
    },
  );

  app.delete(
    '/api/admin/agent/devices/:deviceId',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const deviceId = String(req.params.deviceId || '').trim();
      if (!/^dev_[a-zA-Z0-9_-]{8,40}$/.test(deviceId)) {
        res.status(400).json({ error: 'Некорректный ID устройства.' });
        return;
      }
      const callerDevice = readAgentDeviceFromCookie(req);
      const revoked = codexAgentHub.revokeDevice(deviceId);
      if (!revoked) {
        res.status(404).json({ error: 'Устройство не найдено.' });
        return;
      }
      if (callerDevice?.device.id === deviceId) {
        clearAgentDeviceCookie(req, res);
      }
      res.json({ ok: true });
    },
  );

  app.post('/api/admin/agent/tasks', adminLimiter, requireDeveloper, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      command?: unknown;
      deviceId?: unknown;
      autoStart?: unknown;
      autonomousMode?: unknown;
    };
    const command = typeof body.command === 'string' ? body.command.trim() : '';
    if (!command || command.length > 2000) {
      res.status(400).json({ error: 'Введите задачу для агента (до 2000 символов).' });
      return;
    }
    const deviceId =
      typeof body.deviceId === 'string' && /^dev_[a-zA-Z0-9_-]{8,40}$/.test(body.deviceId.trim())
        ? body.deviceId.trim()
        : null;
    const apiKey = getConfiguredApiKey();
    const ai = apiKey ? getGeminiClient(apiKey) : null;

    const task = await codexAgentHub.planAndCreateTask({
      ai,
      command,
      deviceId,
      autoStart: body.autoStart === true,
      autonomousMode: body.autonomousMode === true,
    });
    res.json({ ok: task.status !== 'failed', task });
  });

  app.post(
    '/api/admin/agent/tasks/:taskId/start',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const taskId = String(req.params.taskId || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        deviceId?: unknown;
      };
      const deviceId =
        typeof body.deviceId === 'string' && /^dev_[a-zA-Z0-9_-]{8,40}$/.test(body.deviceId.trim())
          ? body.deviceId.trim()
          : null;
      const result = codexAgentHub.startOrResumeTask(taskId, deviceId);
      if ('error' in result && typeof result.status === 'number') {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, task: result });
    },
  );

  app.post(
    '/api/admin/agent/tasks/:taskId/pause',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const task = codexAgentHub.pauseTask(String(req.params.taskId || '').trim());
      if (!task) {
        res.status(404).json({ error: 'Задача не найдена.' });
        return;
      }
      res.json({ ok: true, task });
    },
  );

  app.post(
    '/api/admin/agent/tasks/:taskId/stop',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const task = codexAgentHub.stopTask(String(req.params.taskId || '').trim());
      if (!task) {
        res.status(404).json({ error: 'Задача не найдена.' });
        return;
      }
      res.json({ ok: true, task });
    },
  );

  app.post(
    '/api/admin/agent/tasks/:taskId/confirm',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        stepId?: unknown;
        approved?: unknown;
      };
      const stepId = typeof body.stepId === 'string' ? body.stepId.trim() : '';
      if (!stepId || typeof body.approved !== 'boolean') {
        res.status(400).json({ error: 'Некорректные параметры подтверждения.' });
        return;
      }
      const result = codexAgentHub.confirmStep(
        String(req.params.taskId || '').trim(),
        stepId,
        body.approved,
      );
      if ('error' in result && typeof result.status === 'number') {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, task: result });
    },
  );

  app.post('/api/admin/agent/stop-all', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const stoppedCount = codexAgentHub.emergencyStopAll();
    res.json({ ok: true, stoppedCount });
  });

  app.delete('/api/admin/agent/audit', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    codexAgentHub.clearAuditLog();
    res.json({ ok: true });
  });

  app.post('/api/admin/agent/browser-fetch', adminLimiter, requireDeveloper, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { url?: unknown };
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 1000) {
      res.status(400).json({ error: 'Укажите корректную HTTPS-ссылку.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Некорректный формат URL.' });
      return;
    }
    if (
      parsed.protocol !== 'https:' ||
      Boolean(parsed.username) ||
      Boolean(parsed.password) ||
      (parsed.port && parsed.port !== '443') ||
      (await resolvesToBlockedIp(parsed.hostname))
    ) {
      res.status(400).json({ error: 'Разрешены только публичные HTTPS-сайты.' });
      return;
    }
    try {
      const html = await fetchTextWithLimit(
        parsed.toString(),
        { 'User-Agent': 'CodexAI-Agent/1.2' },
        AbortSignal.timeout(5000),
        500_000,
      );
      if (!html) {
        res.status(502).json({ error: 'Не удалось загрузить страницу или сайт не ответил.' });
        return;
      }
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = redactSecrets(stripHtmlTags(titleMatch?.[1] || parsed.hostname)).slice(0, 180);
      const withoutScripts = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ');
      const excerpt = redactSecrets(stripHtmlTags(withoutScripts)).slice(0, 900);
      res.json({
        ok: true,
        url: parsed.toString(),
        title,
        excerpt,
        bytes: html.length,
      });
    } catch {
      res.status(502).json({ error: 'Превышено время ожидания при загрузке страницы.' });
    }
  });

  app.get('/api/admin/agent/diagnose', adminLimiter, requireDeveloper, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const mem = process.memoryUsage();
    const snap = codexAgentHub.getSnapshot();
    const cooldownModels: string[] = [];
    for (const model of ALLOWED_MODELS) {
      if (isModelInCooldown(model) || isModelDailyExhausted(model) || isModelOverloaded(model)) {
        cooldownModels.push(model);
      }
    }
    const onlineDevices = snap.devices.filter((d) => d.online);
    const activeTasks = snap.tasks.filter(
      (t) => t.status === 'running' || t.status === 'awaiting_confirmation' || t.status === 'paused',
    );
    const summaryLines = [
      `Сервер: онлайн (аптайм ${Math.max(0, Math.floor((Date.now() - serverControlState.startedAt) / 1000))} сек)`,
      `Память процесса: ${Math.round(mem.rss / (1024 * 1024))} МБ RSS / ${Math.round(mem.heapUsed / (1024 * 1024))} МБ heap`,
      `Активные запросы: ${serverControlState.activeRequests}`,
      `ИИ Gemini: ${getConfiguredApiKey() ? 'подключён' : 'не настроен'}`,
      `Модели на паузе (квота/перегрузка): ${cooldownModels.length > 0 ? cooldownModels.join(', ') : 'нет'}`,
      `Устройства онлайн: ${onlineDevices.length} из ${snap.devices.length}`,
      `Активные задачи агента: ${activeTasks.length}`,
    ];
    res.json({
      ok: true,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - serverControlState.startedAt) / 1000)),
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapMb: Math.round(mem.heapUsed / (1024 * 1024)),
      activeRequests: serverControlState.activeRequests,
      geminiReady: Boolean(getConfiguredApiKey()),
      cooldownModels,
      devicesTotal: snap.devices.length,
      devicesOnline: onlineDevices.length,
      activeTasks: activeTasks.length,
      summary: summaryLines.join('\n'),
    });
  });

  app.get(
    '/api/admin/agent/companion/desktop',
    adminLimiter,
    requireDeveloper,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="codex-agent-desktop.mjs"');
      const proto = isHttpsRequest(req) ? 'https' : 'http';
      const host = getRequestHost(req) || '127.0.0.1:3000';
      const origin = process.env.APP_URL?.trim() || `${proto}://${host}`;
      res.send(buildDesktopCompanionScript(origin));
    },
  );

  app.get(
    '/api/admin/agent/companion/android',
    adminLimiter,
    requireDeveloper,
    (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(410).json({ error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).' });
    },
  );

  app.get(
    '/api/admin/agent/companion/ios',
    adminLimiter,
    requireDeveloper,
    (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(410).json({ error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).' });
    },
  );

  // Authenticated bridge endpoints used strictly by paired desktop devices
  app.post('/api/agent-bridge/pair', agentPairLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      code?: unknown;
      name?: unknown;
      platform?: unknown;
      osVersion?: unknown;
      agentVersion?: unknown;
      workspaceHint?: unknown;
      capabilities?: unknown;
      permissionsGranted?: unknown;
    };
    const rawPlat = typeof body.platform === 'string' ? body.platform.toLowerCase() : '';
    if (rawPlat === 'ios' || rawPlat === 'android') {
      res.status(400).json({ error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).' });
      return;
    }
    if (!VALID_AGENT_PLATFORMS.has(rawPlat as AgentDevicePlatform)) {
      res.status(400).json({ error: 'Неподдерживаемая платформа устройства.' });
      return;
    }
    const result = codexAgentHub.pairDeviceWithCode({
      code: typeof body.code === 'string' ? body.code : '',
      name: typeof body.name === 'string' ? body.name : '',
      platform: rawPlat as AgentDevicePlatform,
      osVersion: typeof body.osVersion === 'string' ? body.osVersion : undefined,
      agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : undefined,
      workspaceHint: typeof body.workspaceHint === 'string' ? body.workspaceHint : undefined,
      capabilities:
        body.capabilities && typeof body.capabilities === 'object'
          ? (body.capabilities as Record<string, boolean>)
          : undefined,
      permissionsGranted: Array.isArray(body.permissionsGranted)
        ? body.permissionsGranted.filter((x): x is string => typeof x === 'string')
        : undefined,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, device: result.device, deviceToken: result.deviceToken });
  });

  app.post('/api/agent-bridge/poll', agentBridgeLimiter, requireAgentDevice, async (req: Request, res: Response) => {
    const device = res.locals.agentDevice as AgentDeviceRecord;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      capabilities?: unknown;
      permissionsGranted?: unknown;
      workspaceHint?: unknown;
      osVersion?: unknown;
      agentVersion?: unknown;
      waitMs?: unknown;
    };
    codexAgentHub.updateDeviceHeartbeat(device, {
      capabilities:
        body.capabilities && typeof body.capabilities === 'object'
          ? (body.capabilities as Record<string, boolean>)
          : undefined,
      permissionsGranted: Array.isArray(body.permissionsGranted)
        ? body.permissionsGranted.filter((x): x is string => typeof x === 'string')
        : undefined,
      workspaceHint: typeof body.workspaceHint === 'string' ? body.workspaceHint : undefined,
      osVersion: typeof body.osVersion === 'string' ? body.osVersion : undefined,
      agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion : undefined,
    });
    const requestedWait =
      typeof body.waitMs === 'number' && Number.isFinite(body.waitMs)
        ? Math.max(0, Math.min(20_000, Math.round(body.waitMs)))
        : 0;
    const abortCtrl = new AbortController();
    const onClose = () => abortCtrl.abort();
    req.once('close', onClose);
    try {
      const next =
        requestedWait > 0
          ? await codexAgentHub.waitForCommandForDevice(device, requestedWait, abortCtrl.signal)
          : codexAgentHub.pollNextCommandForDevice(device);
      if (!res.writableEnded) {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, ...next });
      }
    } finally {
      req.removeListener('close', onClose);
    }
  });

  app.post('/api/agent-bridge/frame', agentBridgeLimiter, requireAgentDevice, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const device = res.locals.agentDevice as AgentDeviceRecord;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mimeType?: unknown;
      dataBase64?: unknown;
      width?: unknown;
      height?: unknown;
    };
    const stored = codexAgentHub.storeLiveFrame(device, body);
    if (!stored.ok) {
      res.status(400).json({ error: stored.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/agent-bridge/result', agentBridgeLimiter, requireAgentDevice, (req: Request, res: Response) => {
    const device = res.locals.agentDevice as AgentDeviceRecord;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      taskId?: unknown;
      stepId?: unknown;
      ok?: unknown;
      summary?: unknown;
      error?: unknown;
      frame?: {
        mimeType?: unknown;
        dataBase64?: unknown;
        width?: unknown;
        height?: unknown;
      } | null;
    };
    const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
    const stepId = typeof body.stepId === 'string' ? body.stepId.trim() : '';
    if (!taskId || !stepId || typeof body.ok !== 'boolean') {
      res.status(400).json({ error: 'Некорректный отчёт о выполнении шага.' });
      return;
    }
    // Store inline post-action frame BEFORE triggering Vision loop so Gemini always sees newest screen in 1 RTT
    if (body.frame && typeof body.frame === 'object') {
      codexAgentHub.storeLiveFrame(device, body.frame);
    }
    const result = codexAgentHub.recordCommandResult(device, {
      taskId,
      stepId,
      ok: body.ok,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      error: typeof body.error === 'string' ? body.error : undefined,
    });
    if (!result.ok) {
      res.status(404).json({ error: result.error || 'Не удалось записать результат.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: result.ok,
      taskStatus: result.taskStatus,
      command: result.nextCommand ?? null,
    });
  });

  app.post(
    '/api/agent-bridge/mobile/event',
    agentBridgeLimiter,
    requireAgentDevice,
    (req: Request, res: Response) => {
      const device = res.locals.agentDevice as AgentDeviceRecord;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        kind?: unknown;
        summary?: unknown;
        details?: unknown;
      };
      const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
      if (!summary) {
        res.status(400).json({ error: 'Пустое событие.' });
        return;
      }
      codexAgentHub.recordMobileEvent(device, {
        kind: typeof body.kind === 'string' ? body.kind.slice(0, 40) : 'event',
        summary,
        details: typeof body.details === 'string' ? body.details : undefined,
      });
      res.json({ ok: true });
    },
  );

  app.post('/api/chat', chatLimiter, parseChatMiddleware, async (req: Request, res: Response) => {
    if (!serverControlState.serviceEnabled) {
      res.status(503).json({
        code: 'SERVER_PAUSED',
        error: 'Сервер Codex AI временно остановлен разработчиком. Попробуйте чуть позже.',
      });
      return;
    }

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        code: 'API_KEY_MISSING',
        error:
          'Ключ GEMINI_API_KEY не настроен на сервере. Добавьте его в панели Secrets (переменные окружения), чтобы включить ответы ИИ.',
      });
      return;
    }

    let rawBody: Record<string, unknown> = {};
    if (typeof req.body?.payload === 'string') {
      try {
        rawBody = JSON.parse(req.body.payload) as Record<string, unknown>;
      } catch {
        res.status(400).json({
          code: 'INVALID_PAYLOAD',
          error: 'Некорректный формат запроса.',
        });
        return;
      }
    } else if (req.body && typeof req.body === 'object') {
      rawBody = req.body as Record<string, unknown>;
    }

    const messages = sanitizeMessages(rawBody.messages);
    const uploadedFiles = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];

    if (!messages) {
      res.status(400).json({
        code: 'INVALID_MESSAGES',
        error: 'Пожалуйста, введите сообщение или прикрепите файл для анализа.',
      });
      return;
    }

    const lastMessage = messages[messages.length - 1];
    if (!lastMessage.content && uploadedFiles.length === 0) {
      res.status(400).json({
        code: 'EMPTY_PROMPT',
        error: 'Пожалуйста, введите сообщение или прикрепите файл.',
      });
      return;
    }

    // Validate all uploaded files before initializing stream
    const validatedFiles: Array<{
      file: Express.Multer.File;
      category: 'image' | 'video' | 'pdf' | 'docx' | 'txt';
      mimeType: string;
    }> = [];

    for (const file of uploadedFiles) {
      const safeOrigName = (file.originalname || 'file').replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 120);
      const resolved = resolveFileCategory(file);
      if (!resolved) {
        res.status(400).json({
          code: 'UNSUPPORTED_FORMAT',
          error: `Формат файла «${safeOrigName}» не поддерживается. Разрешены изображения, видео, PDF, TXT и DOCX.`,
        });
        return;
      }
      const maxAllowed =
        resolved.category === 'video' ? MAX_VIDEO_BYTES : MAX_DOC_IMAGE_BYTES;
      if (file.size > maxAllowed) {
        const maxMb = Math.round(maxAllowed / (1024 * 1024));
        res.status(400).json({
          code: 'FILE_TOO_LARGE',
          error: `Файл «${safeOrigName}» превышает лимит в ${maxMb} МБ.`,
        });
        return;
      }
      validatedFiles.push({ file, ...resolved });
    }

    const requestedModel =
      typeof rawBody.model === 'string' && ALLOWED_MODELS.has(rawBody.model)
        ? rawBody.model
        : 'gemini-3.1-flash-lite';

    const customInstruction =
      typeof rawBody.systemPrompt === 'string' ? rawBody.systemPrompt.trim().slice(0, 4000) : '';

    const nowLabel = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(new Date());

    const memoryEnabled = rawBody.memoryEnabled !== false;
    const rawMemories = Array.isArray(rawBody.memories) ? rawBody.memories : [];
    const memoryLines: string[] = [];
    if (memoryEnabled) {
      let memChars = 0;
      for (const item of rawMemories.slice(0, 50)) {
        const text =
          typeof item === 'string'
            ? item.trim()
            : item && typeof item === 'object' && typeof (item as { content?: unknown }).content === 'string'
              ? (item as { content: string }).content.trim()
              : '';
        if (!text) continue;
        const clean = text.replace(/\s+/g, ' ').slice(0, 400);
        if (memChars + clean.length > 3500) break;
        memoryLines.push(`- ${clean}`);
        memChars += clean.length + 3;
      }
    }

    const pastChatsContext =
      memoryEnabled && typeof rawBody.pastChatsContext === 'string'
        ? rawBody.pastChatsContext.trim().slice(0, 7500)
        : '';

    const voiceMode = rawBody.voiceMode === true;
    const activeCharacterDirective = buildCharacterBehaviorDirective(
      resolveRequestCharacterConfig(rawBody.aiCharacter),
      voiceMode,
    );

    const systemInstruction = [
      ORIGINAL_BASELINE_CHAT_LINES[0],
      ORIGINAL_BASELINE_CHAT_LINES[1],
      voiceMode
        ? 'Сейчас активен голосовой разговор в реальном времени. Отвечай как живой внимательный собеседник: ёмко, естественно и разговорно, по умолчанию в 1–3 коротких предложениях (подробнее — только если пользователь прямо попросил), без таблиц, звёздочек Markdown, решёток заголовков и громоздкого форматирования.'
        : '',
      `(Справочно: текущая дата и время в Москве — ${nowLabel}. Не озвучивай дату и время без повода, если об этом не спрашивали.)`,
      'Если в системном контексте переданы актуальные данные, используй их незаметно как часть обычного ответа. Никогда не добавляй блоки «Источники», «Найдено в интернете», списки сайтов или ссылки, если пользователь сам их не попросил.',
      'КРИТИЧЕСКИ ВАЖНО: никогда не выводи в текстовом ответе фейковые JSON-команды вызова инструментов вроде {"action":"dalle.text2im","action_input":...} или служебные поля "thought". Отвечай только обычным понятным текстом на языке пользователя.',
      memoryLines.length > 0
        ? `Долговременная память о пользователе (сохранено из прошлых бесед):\n${memoryLines.join('\n')}\nУчитывай эти факты естественно и ненавязчиво (например, знай имя, предпочтения и контекст пользователя). Если пользователь спрашивает, как его зовут или что ты о нём помнишь — опирайся на эти факты.`
        : '',
      pastChatsContext
        ? `История прошлых чатов пользователя (время указано по Москве):\n${pastChatsContext}\nЕсли пользователь просит вспомнить, что или когда он спрашивал в прошлых чатах, внимательно проверь эти записи и точно расскажи: о чём именно он спрашивал, в каком чате и когда. Никогда не выдумывай вопросы, которых нет в переданной истории; если нужного вопроса в истории нет — честно скажи об этом.`
        : '',
      validatedFiles.length > 0
        ? 'Проанализируй прикреплённые файлы, выдели главное и ответь на вопрос пользователя.'
        : '',
      activeCharacterDirective,
      customInstruction ? `Инструкции пользователя:\n${customInstruction}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const ai = getGeminiClient(apiKey);
    const abortController = new AbortController();

    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const visitorSidForFiles = ensureVisitorFileSid(req, res);
    const bearerForFiles = extractBearerToken(req);
    const verifyUserPromise = bearerForFiles
      ? verifyFirebaseIdToken(bearerForFiles).catch(() => null)
      : Promise.resolve(null);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10_000);

    const writeEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const tempFilePaths: string[] = [];
    const uploadedGeminiFileNames: string[] = [];
    serverControlState.activeRequests += 1;

    try {
      const attachmentParts: GeminiPart[] = [];

      for (const item of validatedFiles) {
        const { file, category, mimeType } = item;
        const safeOriginalName = String(file.originalname || 'file')
          .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
          .trim()
          .slice(0, 120) || 'file';

        if (category === 'txt') {
          const decoded = file.buffer.toString('utf8').trim();
          if (!decoded) {
            writeEvent({
              error: `Текстовый файл «${safeOriginalName}» пуст.`,
            });
            res.end();
            return;
          }
          attachmentParts.push({
            text: `Содержимое текстового файла «${safeOriginalName}»:\n\`\`\`\n${decoded.slice(0, 120000)}\n\`\`\``,
          });
        } else if (category === 'docx') {
          try {
            const result = await mammoth.extractRawText({ buffer: file.buffer });
            const extracted = (result.value || '').trim();
            if (!extracted) {
              writeEvent({
                error: `Документ DOCX «${safeOriginalName}» не содержит читаемого текста.`,
              });
              res.end();
              return;
            }
            attachmentParts.push({
              text: `Текст документа DOCX «${safeOriginalName}»:\n\n${extracted.slice(0, 120000)}`,
            });
          } catch {
            writeEvent({
              error: `Не удалось прочитать DOCX-файл «${safeOriginalName}». Убедитесь, что файл не повреждён.`,
            });
            res.end();
            return;
          }
        } else if (category === 'image') {
          attachmentParts.push({
            inlineData: {
              mimeType,
              data: file.buffer.toString('base64'),
            },
          });
        } else if (category === 'pdf' && file.size <= INLINE_BINARY_LIMIT) {
          attachmentParts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: file.buffer.toString('base64'),
            },
          });
        } else {
          // Video or large PDF via Gemini Files API
          const rawExt = path.extname(safeOriginalName).toLowerCase();
          const safeExt = /^\.[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : '.bin';
          const tempPath = path.join(os.tmpdir(), `codex_${crypto.randomUUID()}${safeExt}`);
          tempFilePaths.push(tempPath);
          await fs.promises.writeFile(tempPath, file.buffer);

          const uploaded = await ai.files.upload({
            file: tempPath,
            config: {
              mimeType,
              displayName: safeOriginalName,
            },
          });

          if (!uploaded.name) {
            throw new Error('FILE_UPLOAD_FAILED');
          }
          uploadedGeminiFileNames.push(uploaded.name);

          const activeFile = await waitForGeminiFileActive(
            ai,
            uploaded.name,
            abortController.signal,
          );

          attachmentParts.push({
            fileData: {
              fileUri: activeFile.uri,
              mimeType: activeFile.mimeType,
            },
          });
        }
      }

      const rawRecent = messages.slice(voiceMode ? -10 : -5);
      // Merge consecutive same-role messages and ensure history starts with 'user'
      const normalizedMessages: IncomingMessage[] = [];
      for (const msg of rawRecent) {
        const text = msg.content.trim();
        if (!text && msg !== rawRecent[rawRecent.length - 1]) {
          continue;
        }
        const prev = normalizedMessages[normalizedMessages.length - 1];
        if (prev && prev.role === msg.role) {
          prev.content = [prev.content, text].filter(Boolean).join('\n\n');
        } else {
          normalizedMessages.push({ role: msg.role, content: text });
        }
      }
      while (normalizedMessages.length > 1 && normalizedMessages[0].role !== 'user') {
        normalizedMessages.shift();
      }

      const historySlice = normalizedMessages.slice(0, -1);
      const lastNormalized = normalizedMessages[normalizedMessages.length - 1];
      let finalUserText =
        (lastNormalized?.role === 'user' ? lastNormalized.content : lastMessage.content) ||
        'Внимательно проанализируй прикреплённые файлы, подробно объясни, что на них изображено или о чём в них говорится, и сделай понятные выводы на русском языке.';

      if (historySlice.length > 0 && historySlice[historySlice.length - 1].role === 'user') {
        const prevUser = historySlice.pop()!;
        finalUserText = [prevUser.content, finalUserText].filter(Boolean).join('\n\n');
      }

      if (validatedFiles.length === 0 && !/[\p{L}\p{N}]/u.test(finalUserText)) {
        finalUserText = `Пользователь отправил символ(ы): "${finalUserText}". Кратко (1–2 предложения на русском) поприветствуй или уточни, чем помочь (либо кратко поясни символ).`;
      }

      if (!voiceMode) {
        const previousGeneratedFiles = Array.isArray(rawBody.previousGeneratedFiles)
          ? (rawBody.previousGeneratedFiles as PreviousFileRef[])
          : undefined;
        const conversationKey =
          typeof rawBody.conversationId === 'string'
            ? rawBody.conversationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
            : null;
        const hasPrevFiles = Array.isArray(previousGeneratedFiles) && previousGeneratedFiles.length > 0;
        const verifiedUserForFiles = hasPrevFiles ? await verifyUserPromise : null;
        const fileIntent = detectFileIntent(finalUserText, previousGeneratedFiles, {
          verifiedUid: verifiedUserForFiles?.uid ?? null,
          visitorSid: visitorSidForFiles,
        });

        if (fileIntent) {
          const verifiedForCreate = verifiedUserForFiles ?? (await verifyUserPromise);
          const uploadedTextSnippets = attachmentParts
            .filter((p): p is { text: string } => 'text' in p && typeof p.text === 'string')
            .map((p) => p.text.slice(0, 12000))
            .join('\n\n');
          const effectiveUserText = uploadedTextSnippets
            ? `${finalUserText}\n\nМатериалы из прикреплённых файлов:\n${uploadedTextSnippets}`
            : finalUserText;

          const { files: createdFiles, replyText } = await generateOrEditFiles({
            ai,
            intent: fileIntent,
            userText: effectiveUserText,
            historyMessages: normalizedMessages,
            requestedModel,
            ownerUid: verifiedForCreate?.uid ?? null,
            visitorSid: visitorSidForFiles,
            conversationKey,
            signal: abortController.signal,
            onStatus: (stage, label, format) => {
              writeEvent({ fileStatus: { stage, label, format } });
            },
          });

          for (const fileMeta of createdFiles) {
            writeEvent({ generatedFile: fileMeta });
          }
          writeEvent({ delta: replyText });
          if (!res.writableEnded) {
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }

        const previousGeneratedImages = Array.isArray(rawBody.previousGeneratedImages)
          ? (rawBody.previousGeneratedImages as PreviousImageRef[])
              .filter((item) => item && typeof item.id === 'string' && isValidGeneratedImageId(item.id))
              .slice(-8)
          : [];
        const firstAttachedImage = validatedFiles.find((item) => item.category === 'image');
        const imageIntent = await detectImageIntent({
          ai,
          userText: finalUserText,
          historyMessages: normalizedMessages,
          previousImages: previousGeneratedImages,
          hasAttachedImage: Boolean(firstAttachedImage),
          signal: abortController.signal,
        });

        if (imageIntent) {
          const verifiedForImage = verifiedUserForFiles ?? (await verifyUserPromise);
          const quota = reserveUserImageQuota({
            ownerUid: verifiedForImage?.uid ?? null,
            visitorSid: visitorSidForFiles,
            clientIp: req.ip || req.socket.remoteAddress || null,
          });
          if (!quota.allowed) {
            writeEvent({ imageStatus: { stage: 'done', label: '' } });
            writeEvent({
              delta: `Вы достигли вашего личного дневного лимита генерации изображений (${quota.limit} в день). Новый лимит автоматически откроется в 00:00 UTC (03:00 МСК).`,
            });
            if (!res.writableEnded) {
              res.write('data: [DONE]\n\n');
              res.end();
            }
            return;
          }

          try {
            const { image: createdImage, replyText } = await generateOrEditImage({
              intent: imageIntent,
              previousImages: previousGeneratedImages,
              attachedImageBuffer: firstAttachedImage?.file.buffer ?? null,
              ownerUid: verifiedForImage?.uid ?? null,
              visitorSid: visitorSidForFiles,
              conversationKey,
              signal: abortController.signal,
              onStatus: (stage, label) => {
                writeEvent({ imageStatus: { stage, label } });
              },
            });
            quota.commit();

            writeEvent({ generatedImage: createdImage });
            writeEvent({ delta: replyText });
            if (!res.writableEnded) {
              res.write('data: [DONE]\n\n');
              res.end();
            }
            return;
          } catch (imgErr: unknown) {
            quota.release();
            const userFriendly =
              imgErr instanceof ImageServiceError
                ? imgErr.userMessage
                : 'Не удалось создать изображение. Попробуйте ещё раз чуть позже.';
            writeEvent({ imageStatus: { stage: 'done', label: '' } });
            writeEvent({ delta: userFriendly });
            if (!res.writableEnded) {
              res.write('data: [DONE]\n\n');
              res.end();
            }
            return;
          }
        }
      }

      const historyContents = historySlice
        .filter((m) => !(m.role === 'assistant' && /dalle\.text2im|"action_input"/i.test(m.content)))
        .map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content.length > 1200 ? m.content.slice(0, 1200) : m.content }],
        }));

      const contents = [
        ...historyContents,
        {
          role: 'user',
          parts: [...attachmentParts, { text: finalUserText }],
        },
      ];

      const requestedThinkingLevel = mapThinkingLevel(rawBody.thinkingLevel) ?? ThinkingLevel.LOW;

      const getErrorName = (err: unknown): string =>
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name || '')
          : '';

      const getErrorMessage = (err: unknown): string =>
        typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message?: unknown }).message || '')
          : err instanceof Error
            ? err.message
            : '';

      const isTimeoutLikeError = (err: unknown): boolean => {
        if (abortController.signal.aborted) return false;
        const name = getErrorName(err);
        const msg = getErrorMessage(err);
        return (
          name === 'TimeoutError' ||
          name === 'AbortError' ||
          msg.includes('timed out')
        );
      };

      const extractStatus = (err: unknown): number => {
        if (typeof err === 'object' && err !== null && 'status' in err) {
          const s = Number((err as { status?: unknown }).status);
          if (Number.isFinite(s) && s > 0) return s;
        }
        const msg = getErrorMessage(err);
        if (msg) {
          const match = msg.match(/"code"\s*:\s*(\d{3})/);
          if (match) return Number(match[1]);
        }
        return isTimeoutLikeError(err) ? 504 : 500;
      };

      const isTransientError = (err: unknown): boolean => {
        if (abortController.signal.aborted) return false;
        if (isTimeoutLikeError(err)) {
          return true;
        }
        const status = extractStatus(err);
        if (status === 500 || status === 502 || status === 503 || status === 504) {
          return true;
        }
        const msg = getErrorMessage(err);
        return (
          msg.includes('UNAVAILABLE') ||
          msg.includes('INTERNAL') ||
          msg.includes('overloaded') ||
          msg.includes('high demand') ||
          msg.includes('timed out')
        );
      };

      const isRateLimitError = (err: unknown): boolean => {
        const status = extractStatus(err);
        const msg = getErrorMessage(err);
        return status === 429 || msg.includes('RESOURCE_EXHAUSTED');
      };

      const isFallbackEligible = (err: unknown): boolean => {
        return isTransientError(err) || isRateLimitError(err);
      };

      let emittedAny = false;
      const preferFastVoiceModel = voiceMode && validatedFiles.length === 0;
      const primaryModel =
        preferFastVoiceModel &&
        !isModelDailyExhausted('gemini-3.5-flash-lite') &&
        !isModelOverloaded('gemini-3.5-flash-lite')
          ? 'gemini-3.5-flash-lite'
          : preferFastVoiceModel &&
              !isModelDailyExhausted('gemini-3.1-flash-lite') &&
              !isModelOverloaded('gemini-3.1-flash-lite')
            ? 'gemini-3.1-flash-lite'
            : requestedModel;
      const secondaryModel =
        primaryModel === 'gemini-3.5-flash-lite'
          ? 'gemini-3.1-flash-lite'
          : primaryModel === 'gemini-4-hydrogen'
            ? 'gemini-3.1-flash-lite'
            : 'gemini-4-hydrogen';

      const getThinkingFor = (model: string, isPrimaryAttempt: boolean): ThinkingLevel =>
        model === 'gemini-4-hydrogen' || model === 'gemini-3.7-flash' || model === 'gemini-3.8-flash'
          ? voiceMode
            ? ThinkingLevel.LOW
            : isPrimaryAttempt
              ? requestedThinkingLevel
              : ThinkingLevel.LOW
          : ThinkingLevel.MINIMAL;

      const getTimeoutMsForAttempt = (
        attemptIndex: number,
        model: string,
        thinking: ThinkingLevel,
      ): number => {
        if (validatedFiles.length > 0) {
          return 35000;
        }
        if (model === 'gemini-4-hydrogen' && (thinking === ThinkingLevel.HIGH || thinking === ThinkingLevel.XHIGH)) {
          return 18000;
        }
        if (voiceMode) {
          const voiceTimeouts = [2600, 3600, 4800, 6200];
          return voiceTimeouts[Math.min(attemptIndex, voiceTimeouts.length - 1)];
        }
        const baseTimeouts = [3800, 5000, 6500, 8000];
        return baseTimeouts[Math.min(attemptIndex, baseTimeouts.length - 1)];
      };

      let lastAttemptError: unknown = null;

      const sleepWithAbort = (ms: number, signal: AbortSignal): Promise<void> =>
        new Promise((resolve, reject) => {
          if (signal.aborted) {
            reject(new Error('ABORTED'));
            return;
          }
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);
          const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('ABORTED'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
        });

      const raceWithTimeout = <T>(
        promise: Promise<T>,
        ms: number,
        onTimeout: () => void,
      ): Promise<T> => {
        return new Promise<T>((resolve, reject) => {
          const timer = setTimeout(() => {
            onTimeout();
            reject(new DOMException('Request timed out waiting for Gemini', 'TimeoutError'));
          }, ms);
          promise.then(
            (val) => {
              clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
        });
      };

      interface OpenedStream {
        model: string;
        iterator: AsyncIterator<unknown>;
        firstDelta: string;
        controller: AbortController;
      }

      const isFreshPrompt = isFreshInfoQuery(finalUserText) || isGeneralNewsQuery(finalUserText);
      const shouldSearchWeb = validatedFiles.length === 0 && isFreshPrompt;

      let initialWebContext = '';
      if (shouldSearchWeb) {
        const searchCapMs = voiceMode ? 180 : 380;
        try {
          const searchResult = await Promise.race([
            fetchMultiSiteSourcesFallback(finalUserText, abortController.signal),
            new Promise<{ sources: GroundingSourceItem[]; contextText: string }>((resolve) =>
              setTimeout(() => resolve({ sources: [], contextText: '' }), searchCapMs),
            ),
          ]);
          initialWebContext = searchResult.contextText || '';
        } catch {
          initialWebContext = '';
        }
      }

      const effectiveSystemInstruction = initialWebContext
        ? `${systemInstruction}\n\n${initialWebContext}`
        : systemInstruction;

      const openFirstTextChunk = async (
        model: string,
        thinking: ThinkingLevel,
        timeoutMs: number,
        externalController?: AbortController,
      ): Promise<OpenedStream> => {
        const controller = externalController ?? new AbortController();
        const attemptSignal = AbortSignal.any([abortController.signal, controller.signal]);
        const triggerTimeout = () => {
          if (!controller.signal.aborted) {
            controller.abort(
              new DOMException('Request timed out waiting for first chunk', 'TimeoutError'),
            );
          }
        };

        const attemptStart = Date.now();
        const remainingMs = () => Math.max(1000, timeoutMs - (Date.now() - attemptStart));

        try {
          const modelClient =
            model === 'gemini-3.5-flash-lite'
              ? getGeminiClientWithVersion(apiKey, 'v1beta')
              : ai;
          const stream = await raceWithTimeout(
            modelClient.models.generateContentStream({
              model,
              contents,
              config: {
                systemInstruction: effectiveSystemInstruction,
                abortSignal: attemptSignal,
                thinkingConfig: { thinkingLevel: thinking },
              },
            }),
            remainingMs(),
            triggerTimeout,
          );

          const iterator = stream[Symbol.asyncIterator]() as AsyncIterator<unknown>;
          while (true) {
            if (abortController.signal.aborted || controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            const step = await raceWithTimeout(iterator.next(), remainingMs(), triggerTimeout);
            if (step.done) {
              return { model, iterator, firstDelta: '', controller };
            }
            const delta = (step.value as { text?: string } | undefined)?.text || '';
            if (delta) {
              return { model, iterator, firstDelta: delta, controller };
            }
          }
        } catch (err: unknown) {
          const status = extractStatus(err);
          const isOverload =
            status === 503 ||
            isTimeoutLikeError(err) ||
            getErrorMessage(err).includes('UNAVAILABLE') ||
            getErrorMessage(err).includes('high demand');
          if (isOverload && model !== 'gemini-3.1-flash-lite') {
            markModelOverloaded(model);
          }
          throw err;
        }
      };

      const drainOpenedStream = async (opened: OpenedStream): Promise<void> => {
        if (opened.model !== requestedModel) {
          writeEvent({ modelUsed: opened.model });
        }
        if (opened.firstDelta) {
          emittedAny = true;
          writeEvent({ delta: opened.firstDelta });
        }
        while (true) {
          if (abortController.signal.aborted) break;
          const nextStep = await raceWithTimeout(opened.iterator.next(), 25000, () => {
            if (!opened.controller.signal.aborted) {
              opened.controller.abort(
                new DOMException('Stream chunk timed out', 'TimeoutError'),
              );
            }
          });
          if (nextStep.done) break;
          const delta = (nextStep.value as { text?: string } | undefined)?.text;
          if (delta) {
            emittedAny = true;
            writeEvent({ delta });
          }
        }
      };

      let hedgedSucceeded = false;

      // For text-only requests, run a smart 1-or-2-lane fast-failover race:
      // Respect per-model 429 cooldowns and 503 overload cooldowns so backups never stall or waste quota.
      if (validatedFiles.length === 0) {
        const primaryUnavailable = isModelInCooldown(primaryModel) || isModelOverloaded(primaryModel);
        const secondaryUnavailable = isModelInCooldown(secondaryModel) || isModelOverloaded(secondaryModel);

        const laneConfigs: Array<{
          model: string;
          thinking: ThinkingLevel;
          timeoutMs: number;
          delayMs: number;
        }> = [];

        if (primaryUnavailable && !secondaryUnavailable) {
          const secThinking = getThinkingFor(secondaryModel, true);
          laneConfigs.push({
            model: secondaryModel,
            thinking: secThinking,
            timeoutMs: getTimeoutMsForAttempt(0, secondaryModel, secThinking),
            delayMs: 0,
          });
          if (secondaryModel === 'gemini-3.1-flash-lite') {
            laneConfigs.push({
              model: secondaryModel,
              thinking: secThinking,
              timeoutMs: 6000,
              delayMs: 1200,
            });
          }
        } else {
          const priThinking = getThinkingFor(primaryModel, true);
          const isDeepThinking =
            primaryModel === 'gemini-4-hydrogen' &&
            (priThinking === ThinkingLevel.HIGH || priThinking === ThinkingLevel.XHIGH);
          laneConfigs.push({
            model: primaryModel,
            thinking: priThinking,
            timeoutMs: getTimeoutMsForAttempt(0, primaryModel, priThinking),
            delayMs: 0,
          });
          if (!secondaryUnavailable) {
            const secThinking = getThinkingFor(secondaryModel, false);
            laneConfigs.push({
              model: secondaryModel,
              thinking: secThinking,
              timeoutMs: secondaryModel === 'gemini-4-hydrogen' ? 4000 : 5000,
              delayMs: voiceMode
                ? primaryModel === 'gemini-3.5-flash-lite'
                  ? 400
                  : 280
                : primaryModel === 'gemini-4-hydrogen'
                  ? isDeepThinking
                    ? 1600
                    : 450
                  : 400,
            });
          } else if (primaryModel === 'gemini-3.1-flash-lite' || primaryModel === 'gemini-3.5-flash-lite') {
            laneConfigs.push({
              model: primaryModel,
              thinking: priThinking,
              timeoutMs: 4800,
              delayMs: 900,
            });
          }
        }

        try {
          const winner = await new Promise<OpenedStream>((resolve, reject) => {
            let settled = false;
            const controllers = laneConfigs.map(() => new AbortController());
            const started = laneConfigs.map(() => false);
            const finished = laneConfigs.map(() => false);
            const errors: unknown[] = laneConfigs.map(() => null);
            const timers: Array<ReturnType<typeof setTimeout> | null> = laneConfigs.map(() => null);

            const cleanup = () => {
              for (let i = 0; i < timers.length; i++) {
                if (timers[i]) {
                  clearTimeout(timers[i]!);
                  timers[i] = null;
                }
              }
              abortController.signal.removeEventListener('abort', onClientAbort);
            };

            const abortOthers = (winnerIdx: number) => {
              for (let i = 0; i < controllers.length; i++) {
                if (i !== winnerIdx && !controllers[i].signal.aborted) {
                  controllers[i].abort();
                }
              }
            };

            const onClientAbort = () => {
              if (settled) return;
              settled = true;
              cleanup();
              abortOthers(-1);
              reject(new Error('ABORTED'));
            };

            if (abortController.signal.aborted) {
              reject(new Error('ABORTED'));
              return;
            }
            abortController.signal.addEventListener('abort', onClientAbort, { once: true });

            const checkAllDone = () => {
              if (settled) return;
              if (finished.every(Boolean)) {
                cleanup();
                settled = true;
                // Prefer any non-429 error (e.g., timeout on active model) over a backup 429,
                // or a non-daily error over a daily-exhausted error.
                const nonRateErr = errors.find((e) => e && !isRateLimitError(e));
                const nonDailyErr = errors.find(
                  (e) => e && !isDailyQuotaMessage(getErrorMessage(e)),
                );
                reject(nonRateErr ?? nonDailyErr ?? errors[0] ?? errors[1] ?? new Error('ALL_HEDGED_FAILED'));
              }
            };

            const startLane = (idx: number) => {
              if (settled || started[idx] || abortController.signal.aborted) return;
              started[idx] = true;
              if (timers[idx]) {
                clearTimeout(timers[idx]!);
                timers[idx] = null;
              }
              const cfg = laneConfigs[idx];
              openFirstTextChunk(cfg.model, cfg.thinking, cfg.timeoutMs, controllers[idx]).then(
                (opened) => {
                  if (settled) {
                    controllers[idx].abort();
                    return;
                  }
                  if (!opened.firstDelta) {
                    finished[idx] = true;
                    errors[idx] = new Error('EMPTY_RESPONSE');
                    const nextIdx = started.findIndex((s) => !s);
                    if (nextIdx >= 0) {
                      startLane(nextIdx);
                    } else {
                      checkAllDone();
                    }
                    return;
                  }
                  cleanup();
                  settled = true;
                  abortOthers(idx);
                  resolve(opened);
                },
                (err) => {
                  if (settled) return;
                  finished[idx] = true;
                  errors[idx] = err;
                  if (isRateLimitError(err)) {
                    markModelRateLimited(cfg.model, getErrorMessage(err));
                  }
                  if (abortController.signal.aborted) {
                    onClientAbort();
                    return;
                  }
                  const nextIdx = started.findIndex((s) => !s);
                  if (nextIdx >= 0) {
                    startLane(nextIdx);
                  } else {
                    checkAllDone();
                  }
                },
              );
            };

            if (laneConfigs.length > 1) {
              timers[1] = setTimeout(() => {
                startLane(1);
              }, laneConfigs[1].delayMs);
            }
            startLane(0);
          });

          await drainOpenedStream(winner);
          lastAttemptError = null;
          hedgedSucceeded = true;
        } catch (hedgeErr: unknown) {
          lastAttemptError = hedgeErr;
          if (emittedAny || abortController.signal.aborted || !isFallbackEligible(hedgeErr)) {
            throw hedgeErr;
          }
          const hedgeIsRateLimit = isRateLimitError(hedgeErr);
          const hedgeIsDaily = hedgeIsRateLimit && isDailyQuotaMessage(getErrorMessage(hedgeErr));
          if (
            hedgeIsRateLimit &&
            isModelInCooldown(primaryModel) &&
            isModelInCooldown(secondaryModel)
          ) {
            throw hedgeErr;
          }
          if (hedgeIsDaily && isModelDailyExhausted(primaryModel) && isModelDailyExhausted(secondaryModel)) {
            throw hedgeErr;
          }
          console.info(
            `[Codex AI] switching to fallback model (${extractStatus(hedgeErr)})`,
          );
          await sleepWithAbort(hedgeIsRateLimit ? 1500 : 150, abortController.signal);
        }
      }

      const maxAttempts = hedgedSucceeded ? 0 : validatedFiles.length === 0 ? 3 : 4;
      let activeModel =
        validatedFiles.length === 0
          ? !isModelDailyExhausted('gemini-3.1-flash-lite')
            ? 'gemini-3.1-flash-lite'
            : 'gemini-4-hydrogen'
          : !isModelInCooldown(primaryModel)
            ? primaryModel
            : !isModelInCooldown(secondaryModel)
              ? secondaryModel
              : primaryModel;
      let activeThinking = getThinkingFor(activeModel, validatedFiles.length > 0);
      let firstChunkTimeoutMs = getTimeoutMsForAttempt(1, activeModel, activeThinking);

      for (let idx = 0; idx < maxAttempts; idx++) {
        try {
          const opened = await openFirstTextChunk(activeModel, activeThinking, firstChunkTimeoutMs);
          if (!opened.firstDelta) {
            throw new Error('EMPTY_RESPONSE');
          }
          await drainOpenedStream(opened);
          lastAttemptError = null;
          break;
        } catch (attemptErr: unknown) {
          lastAttemptError = attemptErr;
          if (emittedAny || abortController.signal.aborted) {
            throw attemptErr;
          }

          const isRateLimit = isRateLimitError(attemptErr);
          if (isRateLimit) {
            markModelRateLimited(activeModel, getErrorMessage(attemptErr));
          }
          const isTransient = isTransientError(attemptErr);
          const isTimeout = isTimeoutLikeError(attemptErr);

          const otherModel =
            activeModel === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
          const canSwitchModel = !isModelDailyExhausted(otherModel) && !isModelOverloaded(otherModel);
          const hasNextAttempt =
            idx + 1 < maxAttempts &&
            (isTransient || (isRateLimit && (canSwitchModel || !isDailyQuotaMessage(getErrorMessage(attemptErr)))));

          if (!hasNextAttempt || !isFallbackEligible(attemptErr)) {
            throw attemptErr;
          }

          console.info(`[Codex AI] ${activeModel} attempt ${idx + 1} retrying (${extractStatus(attemptErr)})`);

          if (isRateLimit) {
            await sleepWithAbort(canSwitchModel ? 250 : 1800, abortController.signal);
          } else if (isTransient && !isTimeout) {
            const backoffMs = idx === 0 ? 450 : 900;
            await sleepWithAbort(backoffMs, abortController.signal);
          }

          if (canSwitchModel) {
            activeModel = otherModel;
          }
          activeThinking = getThinkingFor(activeModel, false);
          firstChunkTimeoutMs = getTimeoutMsForAttempt(idx + 2, activeModel, activeThinking);
        }
      }

      if (lastAttemptError && !emittedAny) {
        throw lastAttemptError;
      }

      if (!emittedAny && !abortController.signal.aborted) {
        writeEvent({
          error: 'Google Gemini вернул пустой ответ. Попробуйте переформулировать запрос или повторить попытку.',
        });
      }

      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    } catch (error: unknown) {
      if (
        abortController.signal.aborted ||
        (error instanceof Error && error.message === 'ABORTED')
      ) {
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      let status =
        typeof error === 'object' && error !== null && 'status' in error
          ? Number((error as { status?: unknown }).status)
          : 0;

      const rawMsg = (
        typeof error === 'object' && error !== null && 'message' in error
          ? String((error as { message?: unknown }).message || '')
          : ''
      ).replace(/AIza[A-Za-z0-9_-]+/g, '[redacted]');

      if (!status && rawMsg) {
        const match = rawMsg.match(/"code"\s*:\s*(\d{3})/);
        if (match) status = Number(match[1]);
      }
      if (!status && (rawMsg.includes('timed out') || (typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'TimeoutError'))) {
        status = 504;
      }
      if (!status) status = 500;

      console.error(`[Codex AI /api/chat] Gemini error (${status}):`, rawMsg);

      let safeMessage =
        'Не удалось получить ответ от Google Gemini. Пожалуйста, попробуйте ещё раз.';

      if (rawMsg === 'FILE_PROCESSING_FAILED') {
        safeMessage =
          'Не удалось обработать загруженное видео или файл на стороне Gemini. Попробуйте другой файл (например, MP4 или PDF).';
      } else if (rawMsg === 'FILE_PROCESSING_TIMEOUT') {
        safeMessage =
          'Обработка видео заняла слишком много времени. Попробуйте загрузить более короткий ролик.';
      } else if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || rawMsg.includes('timed out'))
      ) {
        safeMessage =
          'Серверы Google Gemini отвечают слишком долго. Нажмите «Повторить», чтобы попробовать снова.';
      } else if (
        status === 401 ||
        status === 403 ||
        rawMsg.includes('API_KEY_INVALID') ||
        rawMsg.includes('PERMISSION_DENIED')
      ) {
        safeMessage =
          'Ключ GEMINI_API_KEY отклонён или не имеет прав доступа. Проверьте ключ в разделе Secrets.';
      } else if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
        safeMessage = isDailyQuotaMessage(rawMsg)
          ? 'Исчерпан суточный лимит бесплатного тарифа Google Gemini API для этого ключа (он не обновится за минуту и сбрасывается только раз в сутки). Чтобы продолжить без ожидания, переключите модель (если у неё остался лимит) или подключите платный тариф в Google AI Studio.'
          : 'Достигнут минутный лимит бесплатного тарифа Google Gemini API (слишком много запросов в минуту). Подождите 30–60 секунд и нажмите «Повторить».';
      } else if (status === 404 || rawMsg.includes('NOT_FOUND')) {
        safeMessage = `Выбранная модель (${requestedModel}) временно недоступна. Попробуйте другую модель.`;
      } else if (status === 400) {
        safeMessage =
          'Gemini не смог обработать этот запрос или формат файла. Проверьте прикреплённые файлы и попробуйте снова.';
      } else if (status === 503 || rawMsg.includes('UNAVAILABLE')) {
        safeMessage =
          'Серверы Google Gemini сейчас временно перегружены. Пожалуйста, повторите запрос через несколько секунд.';
      }

      writeEvent({ error: safeMessage });
      if (!res.writableEnded) {
        res.end();
      }
    } finally {
      serverControlState.activeRequests = Math.max(0, serverControlState.activeRequests - 1);
      clearInterval(keepaliveTimer);
      for (const tempPath of tempFilePaths) {
        fs.promises.unlink(tempPath).catch(() => {});
      }
      for (const fileName of uploadedGeminiFileNames) {
        ai.files.delete({ name: fileName }).catch(() => {});
      }
    }
  });

  let transcribePrimaryUnavailable = false;

  app.post('/api/transcribe', voiceTurnLimiter, (req: Request, res: Response) => {
    if (!serverControlState.serviceEnabled) {
      res.status(503).json({
        code: 'SERVER_PAUSED',
        error: 'Голосовое распознавание временно остановлено разработчиком.',
      });
      return;
    }

    audioUpload.single('audio')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        res.status(400).json({
          code: 'AUDIO_UPLOAD_ERROR',
          error: 'Не удалось обработать аудиозапись. Попробуйте записать более короткое сообщение.',
        });
        return;
      }

      const apiKey = getConfiguredApiKey();
      if (!apiKey) {
        res.status(503).json({
          code: 'API_KEY_MISSING',
          error: 'Ключ GEMINI_API_KEY не настроен на сервере.',
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length < 16) {
        res.status(400).json({
          code: 'EMPTY_AUDIO',
          error: 'Аудиозапись не содержит данных. Проверьте микрофон и попробуйте снова.',
        });
        return;
      }

      serverControlState.activeRequests += 1;

      const rawMime = (file.mimetype || 'audio/webm').toLowerCase().split(';')[0].trim();
      const buf = file.buffer;
      let mimeType = '';
      if (
        buf.length >= 12 &&
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        buf.toString('ascii', 8, 12) === 'WAVE'
      ) {
        mimeType = 'audio/wav';
      } else if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
        mimeType = 'audio/mp4';
      } else if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') {
        mimeType = 'audio/ogg';
      } else if (
        buf.length >= 4 &&
        buf[0] === 0x1a &&
        buf[1] === 0x45 &&
        buf[2] === 0xdf &&
        buf[3] === 0xa3
      ) {
        mimeType = 'audio/webm';
      } else if (
        (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') ||
        (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
      ) {
        mimeType = 'audio/mp3';
      } else if (rawMime === 'video/webm' || rawMime === 'audio/webm') {
        mimeType = 'audio/webm';
      } else if (rawMime === 'audio/mp4' || rawMime === 'audio/x-m4a' || rawMime === 'audio/aac' || rawMime === 'video/mp4') {
        mimeType = 'audio/mp4';
      } else if (rawMime === 'audio/ogg' || rawMime === 'audio/opus') {
        mimeType = 'audio/ogg';
      } else if (rawMime === 'audio/mpeg' || rawMime === 'audio/mp3') {
        mimeType = 'audio/mp3';
      } else if (rawMime === 'audio/wav' || rawMime === 'audio/x-wav') {
        mimeType = 'audio/wav';
      } else {
        mimeType = 'audio/webm';
      }

      const wantsStream = req.query.stream === '1';

      // Fast-path silence gate for PCM WAV to avoid slow API calls and hallucinated text
      if (mimeType === 'audio/wav' && buf.length > 44) {
        let peak = 0;
        const end = buf.length - 1;
        for (let i = 44; i < end; i += 2) {
          const abs = Math.abs(buf.readInt16LE(i));
          if (abs > peak) {
            peak = abs;
            if (peak > 40) break;
          }
        }
        if (peak <= 40) {
          serverControlState.activeRequests = Math.max(0, serverControlState.activeRequests - 1);
          if (wantsStream) {
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.write('data: {"text":"","done":true}\n\ndata: [DONE]\n\n');
            res.end();
          } else {
            res.json({ text: '' });
          }
          return;
        }
      }

      // Dedicated transcription models (gemini-transcribe-1, gemini-3.5-transcribe) require v1beta
      const ai = getGeminiClientWithVersion(apiKey, 'v1beta');
      const abortController = new AbortController();
      const transcribeTotalMs = Math.min(
        180000,
        Math.max(18000, 15000 + Math.ceil(buf.length / 120000) * 1500),
      );
      const timeoutTimer = setTimeout(() => abortController.abort(), transcribeTotalMs);
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const audioPart = {
        inlineData: {
          mimeType,
          data: file.buffer.toString('base64'),
        },
      };
      const promptPart = {
        text: 'Transcribe the spoken audio accurately word-for-word (primarily Russian, plus any English names, numbers, or IT terms like Codex AI). Pay close attention to quiet voices, fast speech, short single-word replies, and consonant endings. Output ONLY the exact spoken words with natural punctuation inside the sentence, without timestamps, timecodes, quotes, labels, or explanations, and omit a trailing period on short phrases. Reply [NO_SPEECH] ONLY if there is completely no human speech at all.',
      };

      const raceTranscribeTimeout = <T>(
        promise: Promise<T>,
        ms: number,
        onTimeout: () => void,
      ): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const t = setTimeout(() => {
            onTimeout();
            reject(new DOMException('Transcribe attempt timed out', 'TimeoutError'));
          }, ms);
          promise.then(
            (v) => {
              clearTimeout(t);
              resolve(v);
            },
            (e) => {
              clearTimeout(t);
              reject(e);
            },
          );
        });

      const openTranscribeStream = async (
        model: string,
        controller: AbortController,
        timeoutMs = 4500,
      ): Promise<{ iterator: AsyncIterator<{ text?: string }>; firstDelta: string }> => {
        const signal = AbortSignal.any([abortController.signal, controller.signal]);
        const triggerTimeout = () => {
          if (!controller.signal.aborted) {
            controller.abort(new DOMException('Transcribe timed out', 'TimeoutError'));
          }
        };
        const attemptStart = Date.now();
        const remainingMs = () => Math.max(800, timeoutMs - (Date.now() - attemptStart));

        const stream = await raceTranscribeTimeout(
          ai.models.generateContentStream({
            model,
            contents: [{ role: 'user', parts: [audioPart, promptPart] }],
            config:
              model === 'gemini-4-hydrogen'
                ? { abortSignal: signal, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : model === 'gemini-3.5-flash-lite' || model === 'gemini-3.1-flash-lite'
                  ? { abortSignal: signal, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
                  : { abortSignal: signal },
          }),
          remainingMs(),
          triggerTimeout,
        );
        const iterator = stream[Symbol.asyncIterator]() as AsyncIterator<{ text?: string }>;
        while (true) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const step = await raceTranscribeTimeout(iterator.next(), remainingMs(), triggerTimeout);
          if (step.done) return { iterator, firstDelta: '' };
          const delta = step.value?.text || '';
          if (delta) return { iterator, firstDelta: delta };
        }
      };

      const raceTranscribeModels = (
        primaryModel: string,
        secondaryModel: string,
        hedgeDelayMs: number,
        attemptTimeoutMs = 4500,
      ): Promise<{ iterator: AsyncIterator<{ text?: string }>; firstDelta: string }> =>
        new Promise((resolve, reject) => {
          let settled = false;
          const c0 = new AbortController();
          const c1 = new AbortController();
          let c1Started = false;
          let done0 = false;
          let done1 = false;
          let err0: unknown = null;
          let err1: unknown = null;
          let timer: ReturnType<typeof setTimeout> | null = null;

          const cleanup = () => {
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
          };

          const checkBoth = () => {
            if (!settled && done0 && c1Started && done1) {
              cleanup();
              settled = true;
              reject(err1 ?? err0 ?? new Error('TRANSCRIBE_FAILED'));
            }
          };

          const startSecondary = () => {
            if (settled || c1Started || abortController.signal.aborted) return;
            c1Started = true;
            openTranscribeStream(secondaryModel, c1, attemptTimeoutMs).then(
              (opened) => {
                if (settled) {
                  c1.abort();
                  return;
                }
                cleanup();
                settled = true;
                c0.abort();
                resolve(opened);
              },
              (err) => {
                done1 = true;
                err1 = err;
                checkBoth();
              },
            );
          };

          timer = setTimeout(startSecondary, hedgeDelayMs);

          openTranscribeStream(primaryModel, c0, attemptTimeoutMs).then(
            (opened) => {
              if (settled) {
                c0.abort();
                return;
              }
              cleanup();
              settled = true;
              c1.abort();
              resolve(opened);
            },
            (err) => {
              done0 = true;
              err0 = err;
              const msg =
                typeof err === 'object' && err !== null && 'message' in err
                  ? String((err as { message?: unknown }).message || '')
                  : '';
              if (
                primaryModel === 'gemini-transcribe-1' &&
                (msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('400'))
              ) {
                transcribePrimaryUnavailable = true;
              }
              if (!c1Started) {
                if (timer) clearTimeout(timer);
                startSecondary();
              } else {
                checkBoth();
              }
            },
          );
        });

      const stripLeadingTimestamps = (text: string): string =>
        text.replace(/^\s*(?:\[\s*)?(?:\d{1,2}:)?\d{2}:\d{2}(?:[.,]\d+)?(?:\s*\])?\s*/g, '');

      const stripTrailingPunct = (text: string): string =>
        stripLeadingTimestamps(text)
          .replace(/^["'«»„“]+/, '')
          .replace(/[\s.,!?;:…—–\-·•。！？、"'«»„“]+$/u, '');

      const normalizeTranscript = (raw: string): string => {
        const trimmed = stripLeadingTimestamps(raw).trim();
        if (
          !trimmed ||
          trimmed.includes('[NO_SPEECH]') ||
          /^\[?(тишина|silence|no_speech)\]?$/i.test(trimmed)
        ) {
          return '';
        }
        return stripTrailingPunct(trimmed);
      };

      try {
        let winner: { iterator: AsyncIterator<{ text?: string }>; firstDelta: string };
        try {
          winner = transcribePrimaryUnavailable
            ? await raceTranscribeModels('gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 360, 3000)
            : await raceTranscribeModels('gemini-transcribe-1', 'gemini-3.5-transcribe', 360, 3000);
        } catch (firstErr: unknown) {
          if (abortController.signal.aborted) throw firstErr;
          const retryController = new AbortController();
          winner = await openTranscribeStream('gemini-3.5-flash-lite', retryController, 3600);
        }

        if (wantsStream) {
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();

          let fullRaw = winner.firstDelta;
          let sentLen = 0;
          const isPotentialSentinelPrefix = (text: string): boolean => {
            const lead = text.trimStart().toUpperCase();
            if (!lead) return true;
            const sentinels = ['[NO_SPEECH]', '[SILENCE]', '[ТИШИНА]'];
            return sentinels.some((s) => s.startsWith(lead) || lead.startsWith(s));
          };

          const flushSafe = () => {
            if (isPotentialSentinelPrefix(fullRaw)) return;
            const safeEnd = stripTrailingPunct(fullRaw);
            if (safeEnd.length > sentLen) {
              const delta = safeEnd.slice(sentLen);
              sentLen = safeEnd.length;
              res.write(`data: ${JSON.stringify({ delta })}\n\n`);
            }
          };

          flushSafe();

          while (true) {
            if (abortController.signal.aborted) break;
            const step = await winner.iterator.next();
            if (step.done) break;
            const delta = step.value?.text || '';
            if (delta) {
              fullRaw += delta;
              flushSafe();
            }
          }

          const finalClean = normalizeTranscript(fullRaw);
          if (!res.writableEnded) {
            if (sentLen === 0 && finalClean) {
              res.write(`data: ${JSON.stringify({ text: finalClean })}\n\n`);
            } else {
              res.write(`data: ${JSON.stringify({ text: finalClean, done: true })}\n\n`);
            }
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }

        let fullRaw = winner.firstDelta;
        while (true) {
          if (abortController.signal.aborted) break;
          const step = await winner.iterator.next();
          if (step.done) break;
          if (step.value?.text) {
            fullRaw += step.value.text;
          }
        }
        res.json({ text: normalizeTranscript(fullRaw) });
      } catch (err: unknown) {
        if (abortController.signal.aborted) {
          if (!res.headersSent && !res.writableEnded) {
            res.status(504).json({
              code: 'TRANSCRIBE_TIMEOUT',
              error: 'Распознавание речи заняло слишком много времени. Попробуйте ещё раз.',
            });
          } else if (!res.writableEnded) {
            res.end();
          }
          return;
        }
        const rawMsg =
          typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message?: unknown }).message || '')
            : '';
        console.error('[Codex AI /api/transcribe] final error:', rawMsg.slice(0, 300));
        const isRateLimit = rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED');
        if (!res.headersSent) {
          res.status(isRateLimit ? 429 : 500).json({
            code: isRateLimit ? 'RATE_LIMIT' : 'TRANSCRIBE_ERROR',
            error: isRateLimit
              ? 'Достигнут лимит запросов. Подождите 20–30 секунд и попробуйте снова.'
              : 'Не удалось распознать речь. Попробуйте записать ещё раз.',
          });
        } else if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ error: 'Не удалось распознать речь.' })}\n\n`);
          res.end();
        }
      } finally {
        serverControlState.activeRequests = Math.max(0, serverControlState.activeRequests - 1);
        clearTimeout(timeoutTimer);
      }
    });
  });

  app.post('/api/voice-turn', voiceTurnLimiter, (req: Request, res: Response) => {
    if (!serverControlState.serviceEnabled) {
      res.status(503).json({
        code: 'SERVER_PAUSED',
        error: 'Голосовое общение временно остановлено разработчиком.',
      });
      return;
    }

    audioUpload.single('audio')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        res.status(400).json({
          code: 'AUDIO_UPLOAD_ERROR',
          error: 'Не удалось обработать аудиозапись. Попробуйте ещё раз.',
        });
        return;
      }

      const apiKey = getConfiguredApiKey();
      if (!apiKey) {
        res.status(503).json({
          code: 'API_KEY_MISSING',
          error: 'Ключ GEMINI_API_KEY не настроен на сервере.',
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length < 16) {
        res.status(400).json({
          code: 'EMPTY_AUDIO',
          error: 'Аудиозапись не содержит данных.',
        });
        return;
      }

      let meta: {
        model?: unknown;
        history?: unknown;
        systemPrompt?: unknown;
        memoryEnabled?: unknown;
        memories?: unknown;
        pastChatsContext?: unknown;
        aiCharacter?: unknown;
      } = {};
      if (typeof req.body?.payload === 'string') {
        try {
          meta = JSON.parse(req.body.payload) as typeof meta;
        } catch {
          meta = {};
        }
      }

      const rawMime = (file.mimetype || 'audio/webm').toLowerCase().split(';')[0].trim();
      const buf = file.buffer;
      let mimeType = '';
      if (
        buf.length >= 12 &&
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        buf.toString('ascii', 8, 12) === 'WAVE'
      ) {
        mimeType = 'audio/wav';
      } else if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
        mimeType = 'audio/mp4';
      } else if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') {
        mimeType = 'audio/ogg';
      } else if (
        buf.length >= 4 &&
        buf[0] === 0x1a &&
        buf[1] === 0x45 &&
        buf[2] === 0xdf &&
        buf[3] === 0xa3
      ) {
        mimeType = 'audio/webm';
      } else if (
        (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') ||
        (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
      ) {
        mimeType = 'audio/mp3';
      } else if (rawMime === 'video/webm' || rawMime === 'audio/webm') {
        mimeType = 'audio/webm';
      } else if (rawMime === 'audio/mp4' || rawMime === 'audio/x-m4a' || rawMime === 'audio/aac' || rawMime === 'video/mp4') {
        mimeType = 'audio/mp4';
      } else if (rawMime === 'audio/ogg' || rawMime === 'audio/opus') {
        mimeType = 'audio/ogg';
      } else if (rawMime === 'audio/mpeg' || rawMime === 'audio/mp3') {
        mimeType = 'audio/mp3';
      } else if (rawMime === 'audio/wav' || rawMime === 'audio/x-wav') {
        mimeType = 'audio/wav';
      } else {
        mimeType = 'audio/webm';
      }

      if (mimeType === 'audio/wav' && buf.length > 44) {
        let peak = 0;
        const end = buf.length - 1;
        for (let i = 44; i < end; i += 2) {
          const abs = Math.abs(buf.readInt16LE(i));
          if (abs > peak) {
            peak = abs;
            if (peak > 40) break;
          }
        }
        if (peak <= 40) {
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.write('data: {"noSpeech":true}\n\ndata: [DONE]\n\n');
          res.end();
          return;
        }
      }

      const customInstruction =
        typeof meta.systemPrompt === 'string' ? meta.systemPrompt.trim().slice(0, 3000) : '';
      const memoryEnabled = meta.memoryEnabled !== false;
      const rawMemories = Array.isArray(meta.memories) ? meta.memories : [];
      const memoryLines: string[] = [];
      if (memoryEnabled) {
        let memChars = 0;
        for (const item of rawMemories.slice(0, 20)) {
          const text =
            typeof item === 'string'
              ? item.trim()
              : item && typeof item === 'object' && typeof (item as { content?: unknown }).content === 'string'
                ? (item as { content: string }).content.trim()
                : '';
          if (!text) continue;
          const clean = text.replace(/\s+/g, ' ').slice(0, 220);
          if (memChars + clean.length > 1200) break;
          memoryLines.push(`- ${clean}`);
          memChars += clean.length + 3;
        }
      }

      const pastChatsContext =
        memoryEnabled && typeof meta.pastChatsContext === 'string'
          ? meta.pastChatsContext.trim().slice(0, 1500)
          : '';

      const nowLabel = new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Europe/Moscow',
        dateStyle: 'full',
        timeStyle: 'short',
      }).format(new Date());

      const activeVoiceCharacterDirective = buildCharacterBehaviorDirective(
        resolveRequestCharacterConfig(meta.aiCharacter),
        true,
      );

      const baseSystemInstruction = [
        ORIGINAL_BASELINE_VOICE_LINES[0],
        ORIGINAL_BASELINE_VOICE_LINES[1],
        `(Справочно: текущая дата и время в Москве — ${nowLabel}. Не озвучивай время без вопроса.)`,
        memoryLines.length > 0
          ? `Долговременная память о пользователе:\n${memoryLines.join('\n')}`
          : '',
        pastChatsContext
          ? `История прошлых чатов (время по Москве):\n${pastChatsContext}`
          : '',
        activeVoiceCharacterDirective,
        customInstruction ? `Инструкции пользователя:\n${customInstruction}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const voiceTurnInstruction = `${baseSystemInstruction}

ФОРМАТ ОТВЕТА:
Расшифруй речь ТОЛЬКО из приложенной аудиозаписи (даже тихую или быструю).
- Если в аудио нет человеческой речи (тишина или только шум), НИКОГДА не придумывай фразу из контекста — выведи строго: [NO_SPEECH]
- Иначе строго две строки без лишних слов и кавычек:
USER: <точная расшифровка речи из аудио>
AI: <сразу твой короткий (1–3 предложения), живой и быстрый голосовой ответ без списков и воды, если пользователь явно не просил подробно>`;

      const rawHistory = Array.isArray(meta.history) ? meta.history : [];
      const normalizedHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (const m of rawHistory.slice(-8)) {
        if (!m || typeof m !== 'object') continue;
        const role = (m as { role?: unknown }).role;
        const content = typeof (m as { content?: unknown }).content === 'string'
          ? (m as { content: string }).content.trim().slice(0, 800)
          : '';
        if ((role !== 'user' && role !== 'assistant') || !content) continue;
        const prev = normalizedHistory[normalizedHistory.length - 1];
        if (prev && prev.role === role) {
          prev.content = `${prev.content}\n\n${content}`;
        } else {
          normalizedHistory.push({ role, content });
        }
      }
      while (normalizedHistory.length > 0 && normalizedHistory[0].role !== 'user') {
        normalizedHistory.shift();
      }
      // If last history item was 'user', fold it as context so roles strictly alternate before the audio user turn
      let prevUserContext = '';
      if (normalizedHistory.length > 0 && normalizedHistory[normalizedHistory.length - 1].role === 'user') {
        prevUserContext = normalizedHistory.pop()!.content;
      }

      const audioPart = {
        inlineData: {
          mimeType,
          data: file.buffer.toString('base64'),
        },
      };
      const turnPromptText = prevUserContext
        ? `Предыдущая реплика пользователя: «${prevUserContext}». Расшифруй ТОЛЬКО новую аудиозапись после «USER:» и сразу ответь после «AI:» (если в аудио нет слов — ровно [NO_SPEECH]).`
        : 'Расшифруй аудиозапись после «USER:» и сразу дай ответ после «AI:» (если в аудио нет слов — ровно [NO_SPEECH]).';

      const contents: Array<{
        role: 'user' | 'model';
        parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
      }> = [
        ...normalizedHistory.map((m) => ({
          role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
          parts: [{ text: m.content }],
        })),
        {
          role: 'user',
          parts: [audioPart, { text: turnPromptText }],
        },
      ];

      const ai = getGeminiClientWithVersion(apiKey, 'v1beta');
      const abortController = new AbortController();
      const voiceTotalMs = Math.min(
        180000,
        Math.max(28000, 22000 + Math.ceil(buf.length / 120000) * 1500),
      );
      const totalTimer = setTimeout(() => abortController.abort(), voiceTotalMs);
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      res.write(': connected\n\n');

      const keepaliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 1500);

      const writeEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      serverControlState.activeRequests += 1;

      const raceWithMs = <T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = setTimeout(() => {
            onTimeout();
            reject(new DOMException('Voice turn timed out', 'TimeoutError'));
          }, ms);
          promise.then(
            (val) => {
              clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
        });

      const openVoiceTurnStream = async (
        model: string,
        thinking: ThinkingLevel,
        timeoutMs: number,
        controller: AbortController,
      ) => {
        const signal = AbortSignal.any([abortController.signal, controller.signal]);
        const triggerTimeout = () => {
          if (!controller.signal.aborted) {
            controller.abort(new DOMException('Voice turn timed out', 'TimeoutError'));
          }
        };
        const attemptStart = Date.now();
        const remainingMs = () => Math.max(900, timeoutMs - (Date.now() - attemptStart));

        try {
          const stream = await raceWithMs(
            ai.models.generateContentStream({
              model,
              contents,
              config: {
                systemInstruction: voiceTurnInstruction,
                abortSignal: signal,
                thinkingConfig: { thinkingLevel: thinking },
              },
            }),
            remainingMs(),
            triggerTimeout,
          );
          const iterator = stream[Symbol.asyncIterator]() as AsyncIterator<{ text?: string }>;
          while (true) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const step = await raceWithMs(iterator.next(), remainingMs(), triggerTimeout);
            if (step.done) return { model, iterator, firstDelta: '', controller };
            const delta = step.value?.text || '';
            if (delta) {
              if (/^\s*<noise>\s*$/i.test(delta)) {
                throw new Error('NOISE_TOKEN_FILTERED');
              }
              return { model, iterator, firstDelta: delta, controller };
            }
          }
        } catch (err: unknown) {
          const msg =
            typeof err === 'object' && err !== null && 'message' in err
              ? String((err as { message?: unknown }).message || '')
              : '';
          if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
            if (model !== 'gemini-3.1-flash-lite') markModelOverloaded(model);
          }
          if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
            markModelRateLimited(model, msg);
          }
          console.warn('[voice-turn lane error]', model, err instanceof Error ? err.name : '', msg || err);
          throw err;
        }
      };

      const stripUserPunct = (txt: string) =>
        txt
          .replace(/^["'«»„“]+/, '')
          .replace(/[\s.,!?;:…—–\-·•。！？、"'«»„“]+$/u, '')
          .trim();

      let emittedAssistantText = '';

      try {
        const voiceModelCandidates = [
          'gemini-3.1-flash-lite',
          'gemini-3.5-flash-lite',
          'gemini-4-hydrogen',
        ];
        const availableVoiceModels = voiceModelCandidates.filter(
          (m) => !isModelInCooldown(m) && !isModelDailyExhausted(m) && !isModelOverloaded(m),
        );
        const primaryModel = availableVoiceModels[0] ?? 'gemini-3.1-flash-lite';
        const secondaryModel =
          availableVoiceModels[1] ??
          voiceModelCandidates.find((m) => m !== primaryModel) ??
          'gemini-3.5-flash-lite';

        const thinkingForVoiceModel = (m: string) =>
          m === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;

        const baseLaneTimeoutMs =
          buf.length > 1_000_000
            ? Math.min(45000, 12000 + Math.ceil(buf.length / 250000) * 2000)
            : 3400;

        const lanes: Array<{ model: string; thinking: ThinkingLevel; timeoutMs: number; delayMs: number }> = [
          {
            model: primaryModel,
            thinking: thinkingForVoiceModel(primaryModel),
            timeoutMs: baseLaneTimeoutMs,
            delayMs: 0,
          },
        ];
        if (
          secondaryModel !== primaryModel &&
          !isModelInCooldown(secondaryModel) &&
          !isModelDailyExhausted(secondaryModel) &&
          !isModelOverloaded(secondaryModel)
        ) {
          lanes.push({
            model: secondaryModel,
            thinking: thinkingForVoiceModel(secondaryModel),
            timeoutMs: baseLaneTimeoutMs + 400,
            delayMs: primaryModel === 'gemini-3.1-flash-lite' ? 280 : 220,
          });
        }

        const runHedgedLanes = () =>
          new Promise<{
            model: string;
            iterator: AsyncIterator<{ text?: string }>;
            firstDelta: string;
            controller: AbortController;
          }>((resolve, reject) => {
            let settled = false;
            const ctrls = lanes.map(() => new AbortController());
            const started = lanes.map(() => false);
            const finished = lanes.map(() => false);
            const errs: unknown[] = lanes.map(() => null);
            let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

            const abortOthers = (winIdx: number) => {
              ctrls.forEach((c, idx) => {
                if (idx !== winIdx && !c.signal.aborted) c.abort();
              });
            };
            const onClientAbort = () => {
              if (settled) return;
              settled = true;
              cleanup();
              abortOthers(-1);
              reject(new DOMException('Aborted', 'AbortError'));
            };
            const cleanup = () => {
              if (hedgeTimer) {
                clearTimeout(hedgeTimer);
                hedgeTimer = null;
              }
              abortController.signal.removeEventListener('abort', onClientAbort);
            };
            if (abortController.signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            abortController.signal.addEventListener('abort', onClientAbort, { once: true });

            const checkDone = () => {
              if (!settled && finished.every(Boolean)) {
                cleanup();
                settled = true;
                const nonRateErr = errs.find((e) => e && !isRateLimitError(e));
                const nonDailyErr = errs.find(
                  (e) => e && !isDailyQuotaMessage(getErrorMessage(e)),
                );
                reject(nonRateErr ?? nonDailyErr ?? errs[0] ?? errs[1] ?? new Error('VOICE_TURN_FAILED'));
              }
            };
            const runLane = (idx: number) => {
              if (settled || started[idx] || abortController.signal.aborted) return;
              started[idx] = true;
              const cfg = lanes[idx];
              openVoiceTurnStream(cfg.model, cfg.thinking, cfg.timeoutMs, ctrls[idx]).then(
                (opened) => {
                  if (settled) {
                    ctrls[idx].abort();
                    return;
                  }
                  if (!opened.firstDelta) {
                    finished[idx] = true;
                    errs[idx] = new Error('EMPTY_VOICE_TURN');
                    const nextIdx = started.findIndex((s) => !s);
                    if (nextIdx >= 0) runLane(nextIdx);
                    else checkDone();
                    return;
                  }
                  cleanup();
                  settled = true;
                  abortOthers(idx);
                  resolve(opened);
                },
                (err) => {
                  if (settled) return;
                  finished[idx] = true;
                  errs[idx] = err;
                  const nextIdx = started.findIndex((s) => !s);
                  if (nextIdx >= 0) runLane(nextIdx);
                  else checkDone();
                },
              );
            };

            if (lanes.length > 1) {
              hedgeTimer = setTimeout(() => runLane(1), lanes[1].delayMs);
            }
            runLane(0);
          });

        let winner: {
          model: string;
          iterator: AsyncIterator<{ text?: string }>;
          firstDelta: string;
          controller: AbortController;
        };
        try {
          winner = await runHedgedLanes();
        } catch (firstErr: unknown) {
          const msg =
            typeof firstErr === 'object' && firstErr !== null && 'message' in firstErr
              ? String((firstErr as { message?: unknown }).message || '')
              : '';
          if (
            abortController.signal.aborted ||
            msg.includes('429') ||
            msg.includes('RESOURCE_EXHAUSTED')
          ) {
            throw firstErr;
          }
          await new Promise((r) => setTimeout(r, 60));
          if (abortController.signal.aborted) throw firstErr;
          const retryModel = primaryModel;
          const retryThinking = thinkingForVoiceModel(retryModel);
          const retryController = new AbortController();
          winner = await openVoiceTurnStream(
            retryModel,
            retryThinking,
            5200,
            retryController,
          );
          if (!winner.firstDelta) {
            throw firstErr;
          }
        }

        writeEvent({ modelUsed: winner.model });

        let rawBuf = winner.firstDelta;
        let inAi = false;
        let sentTranscriptLen = 0;
        let sentNoSpeech = false;
        let abortedForFreshSearch = false;

        const emitAssistantDelta = (deltaText: string) => {
          if (!deltaText) return;
          emittedAssistantText += deltaText;
          writeEvent({ delta: deltaText });
        };

        const isSentinelLeading = (text: string) => {
          const lead = text.trimStart().toUpperCase();
          if (!lead) return true;
          return ['[NO_SPEECH]', '[SILENCE]', '[ТИШИНА]'].some(
            (s) => s.startsWith(lead) || lead.startsWith(s),
          );
        };

        const handleFreshQueryIfNeeded = async (transcript: string): Promise<boolean> => {
          if (!transcript) return false;
          const isFresh = isFreshInfoQuery(transcript) || isGeneralNewsQuery(transcript);
          if (!isFresh) return false;

          try {
            const searchRes = await Promise.race([
              fetchMultiSiteSourcesFallback(transcript, abortController.signal),
              new Promise<{ sources: GroundingSourceItem[]; contextText: string }>((resolve) =>
                setTimeout(() => resolve({ sources: [], contextText: '' }), 200),
              ),
            ]);
            if (!searchRes.contextText) return false;

            const groundedContents = [
              ...normalizedHistory.map((m) => ({
                role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
                parts: [{ text: m.content }],
              })),
              { role: 'user' as const, parts: [{ text: transcript }] },
            ];
            const groundedStream = await ai.models.generateContentStream({
              model: primaryModel,
              contents: groundedContents,
              config: {
                systemInstruction: `${baseSystemInstruction}\n\n${searchRes.contextText}`,
                abortSignal: abortController.signal,
                thinkingConfig: {
                  thinkingLevel: thinkingForVoiceModel(primaryModel),
                },
              },
            });

            // Abort the ungrounded AI tail only after the grounded stream opens and produces its first chunk
            let abortedWinner = false;
            for await (const chunk of groundedStream) {
              if (abortController.signal.aborted) break;
              if (chunk.text) {
                if (!abortedWinner) {
                  abortedWinner = true;
                  if (!winner.controller.signal.aborted) {
                    winner.controller.abort();
                  }
                }
                emitAssistantDelta(chunk.text);
              }
            }
            return abortedWinner;
          } catch {
            return false;
          }
        };

        const processBufferedText = async (chunkText: string, isStreamEnd = false): Promise<void> => {
          if (sentNoSpeech || abortedForFreshSearch) return;
          if (inAi) {
            if (chunkText) emitAssistantDelta(chunkText);
            return;
          }

          rawBuf += chunkText;
          const trimmedUpper = rawBuf.trim().toUpperCase();
          if (
            trimmedUpper.includes('[NO_SPEECH]') ||
            /^\[?(ТИШИНА|SILENCE)\]?$/i.test(rawBuf.trim()) ||
            /^<NOISE>$/i.test(rawBuf.trim())
          ) {
            sentNoSpeech = true;
            writeEvent({ noSpeech: true });
            return;
          }

          const aiDelimMatch =
            rawBuf.match(/(?:^|\r?\n+)\s*AI:\s*/i) ||
            rawBuf.match(/(?:^|(?<!Codex)\s+)AI:\s*/);
          if (aiDelimMatch && aiDelimMatch.index !== undefined) {
            const beforeAi = rawBuf.slice(0, aiDelimMatch.index);
            const cleanedTr = stripUserPunct(beforeAi.replace(/^\s*USER:\s*/i, ''));
            writeEvent({ transcript: cleanedTr });
            inAi = true;

            const handledFresh = await handleFreshQueryIfNeeded(cleanedTr);
            if (handledFresh) {
              abortedForFreshSearch = true;
              return;
            }

            const firstAiPart = rawBuf.slice(aiDelimMatch.index + aiDelimMatch[0].length);
            if (firstAiPart) {
              emitAssistantDelta(firstAiPart);
            }
            return;
          }

          // Stream live transcript deltas while USER: section is arriving
          if (!isSentinelLeading(rawBuf)) {
            const leadTrimmed = rawBuf.trimStart();
            // Wait until "USER:" prefix finishes if it's currently being typed
            if (/^U(?:S(?:E(?:R)?)?)?$/i.test(leadTrimmed)) {
              return;
            }
            // Hold back trailing partial "\nAI" marker so it doesn't flash in user bubble
            const withoutLabel = leadTrimmed.replace(/^USER:\s*/i, '');
            const safeCandidate = stripUserPunct(withoutLabel.replace(/\r?\n+\s*A?I?:?\s*$/i, ''));
            if (safeCandidate.length > sentTranscriptLen) {
              const tDelta = safeCandidate.slice(sentTranscriptLen);
              sentTranscriptLen = safeCandidate.length;
              writeEvent({ transcriptDelta: tDelta });
            }
          }

          if (isStreamEnd && !inAi) {
            const altMatch = rawBuf.match(/(?:^|\r?\n+)\s*(?:Ответ|Ассистент|Assistant|Codex(?:\s*AI)?):\s*/i);
            if (altMatch && altMatch.index !== undefined) {
              const altTr = stripUserPunct(rawBuf.slice(0, altMatch.index).replace(/^\s*USER:\s*/i, ''));
              const altAi = rawBuf.slice(altMatch.index + altMatch[0].length).trim();
              if (altTr) writeEvent({ transcript: altTr });
              if (altAi) {
                emitAssistantDelta(altAi);
              } else if (!altTr) {
                writeEvent({ noSpeech: true });
              }
              return;
            }
            const cleanedAll = rawBuf.replace(/^\s*USER:\s*/i, '').trim();
            const nlIdx = cleanedAll.search(/\r?\n+/);
            if (nlIdx > 0) {
              const fallbackTr = stripUserPunct(cleanedAll.slice(0, nlIdx));
              const fallbackAi = cleanedAll.slice(nlIdx).trim();
              if (fallbackTr) writeEvent({ transcript: fallbackTr });
              if (fallbackAi) {
                emitAssistantDelta(fallbackAi);
                return;
              }
            }
            const fallbackTr = stripUserPunct(cleanedAll);
            if (fallbackTr) {
              writeEvent({ transcript: fallbackTr });
            } else {
              writeEvent({ noSpeech: true });
            }
          }
        };

        await processBufferedText('', false);
        while (!sentNoSpeech && !abortedForFreshSearch) {
          if (abortController.signal.aborted) break;
          const step = await raceWithMs(winner.iterator.next(), 10000, () => {
            if (!winner.controller.signal.aborted) winner.controller.abort();
          });
          if (step.done) {
            await processBufferedText('', true);
            break;
          }
          if (step.value?.text) {
            await processBufferedText(step.value.text, false);
          }
        }

        if (!res.writableEnded) {
          res.write('data: [DONE]\n\n');
          res.end();
        }
      } catch (err: unknown) {
        if (abortController.signal.aborted) {
          if (!res.writableEnded) res.end();
          return;
        }
        // If a substantive assistant response was already streamed, close cleanly instead of showing a fatal error over a valid reply
        if (typeof emittedAssistantText === 'string' && emittedAssistantText.trim().length > 0) {
          console.warn('[Codex AI /api/voice-turn] stream tail closed after partial reply');
          if (!res.writableEnded) {
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }
        const rawMsg =
          typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message?: unknown }).message || '')
            : '';
        if (rawMsg.includes('NOISE_TOKEN_FILTERED') || rawMsg.includes('EMPTY_VOICE_TURN')) {
          writeEvent({ noSpeech: true });
          if (!res.writableEnded) {
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }
        const isRateLimit = rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED');
        const userErr = isRateLimit
          ? isDailyQuotaMessage(rawMsg)
            ? 'Исчерпан суточный лимит Google Gemini API для этого ключа.'
            : 'Слишком много запросов в минуту. Подождите пару секунд и повторите.'
          : 'Не удалось распознать фразу и сформировать ответ. Попробуйте снова.';
        writeEvent({ error: userErr });
        if (!res.writableEnded) {
          res.end();
        }
      } finally {
        serverControlState.activeRequests = Math.max(0, serverControlState.activeRequests - 1);
        clearInterval(keepaliveTimer);
        clearTimeout(totalTimer);
      }
    });
  });

  const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
  let preferredTtsApiVersion: 'v1beta' | 'v1alpha' = 'v1beta';

  const MAX_LIVE_TTS_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB safety cap

  function cleanTextForSpeechServer(rawText: string): string {
    return rawText
      .slice(0, 12000)
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
      .replace(/```[\s\S]*?```/g, ' код приведён в чате ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/gi, 'ссылка в чате')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '')
      .replace(/[*_~>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3200);
  }

  function ensureWavHeader(audioBytes: Buffer, mimeType?: string): Buffer {
    if (audioBytes.length >= 12 && audioBytes.subarray(0, 4).toString('ascii') === 'RIFF') {
      return audioBytes;
    }
    let sampleRate = 24000;
    if (mimeType) {
      const rateMatch = mimeType.match(/rate=(\d{4,6})/i);
      if (rateMatch) {
        const parsedRate = Number(rateMatch[1]);
        if (Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000) {
          sampleRate = parsedRate;
        }
      }
    }
    const header = Buffer.alloc(44);
    const dataSize = audioBytes.length;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // Mono
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);
    return Buffer.concat([header, audioBytes]);
  }

  const TTS_PHRASE_CACHE_MAX = 200;
  const TTS_PHRASE_CACHE_MAX_LEN = 280;
  const TTS_PHRASE_CACHE_MAX_BYTES = 2 * 24000 * 18; // ~18s of 24kHz 16-bit mono PCM
  const ttsPhraseCache = new Map<string, Buffer>();

  function getCachedTtsPcm(cacheKey: string): Buffer | null {
    const existing = ttsPhraseCache.get(cacheKey);
    if (!existing) return null;
    // Refresh LRU order
    ttsPhraseCache.delete(cacheKey);
    ttsPhraseCache.set(cacheKey, existing);
    return existing;
  }

  function storeCachedTtsPcm(cacheKey: string, pcmBuffer: Buffer): void {
    if (!pcmBuffer || pcmBuffer.length < 4 || pcmBuffer.length > TTS_PHRASE_CACHE_MAX_BYTES) {
      return;
    }
    if (ttsPhraseCache.has(cacheKey)) {
      ttsPhraseCache.delete(cacheKey);
    }
    while (ttsPhraseCache.size >= TTS_PHRASE_CACHE_MAX) {
      const oldestKey = ttsPhraseCache.keys().next().value;
      if (oldestKey === undefined) break;
      ttsPhraseCache.delete(oldestKey);
    }
    ttsPhraseCache.set(cacheKey, pcmBuffer);
  }

  function stripWavHeaderIfPresent(audioBytes: Buffer): Buffer {
    if (audioBytes.length >= 44 && audioBytes.subarray(0, 4).toString('ascii') === 'RIFF') {
      return audioBytes.subarray(44);
    }
    return audioBytes;
  }

  app.post('/api/tts', ttsLimiter, async (req: Request, res: Response) => {
    if (!serverControlState.serviceEnabled) {
      res.status(503).json({
        code: 'SERVER_PAUSED',
        error: 'Голосовое озвучивание временно остановлено разработчиком.',
        fallback: 'browser',
      });
      return;
    }

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        code: 'API_KEY_MISSING',
        error: 'Ключ GEMINI_API_KEY не настроен на сервере.',
        fallback: 'browser',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      text?: unknown;
      voiceName?: unknown;
    };

    const rawText = typeof body.text === 'string' ? body.text : '';
    const speechText = cleanTextForSpeechServer(rawText);
    if (!speechText) {
      res.status(400).json({
        code: 'EMPTY_TTS_TEXT',
        error: 'Нет читаемого текста для озвучивания.',
      });
      return;
    }

    const requestedVoice = typeof body.voiceName === 'string' ? body.voiceName.trim() : '';
    const voiceName = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const wantsStream = req.query.stream === '1';
    const isCacheablePhrase = speechText.length <= TTS_PHRASE_CACHE_MAX_LEN;
    const cacheKey = isCacheablePhrase ? `${voiceName}:${speechText.toLowerCase()}` : '';

    if (cacheKey) {
      const cachedPcm = getCachedTtsPcm(cacheKey);
      if (cachedPcm) {
        if (wantsStream) {
          res.status(200);
          res.setHeader('Content-Type', 'audio/l16;rate=24000');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Sample-Rate', '24000');
          res.setHeader('X-TTS-Cache', 'HIT');
          res.send(cachedPcm);
        } else {
          const cachedWav = ensureWavHeader(cachedPcm, 'audio/l16;rate=24000');
          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-TTS-Cache', 'HIT');
          res.setHeader('Content-Length', String(cachedWav.length));
          res.send(cachedWav);
        }
        return;
      }
    }

    const abortController = new AbortController();
    const timeoutTimer = setTimeout(() => abortController.abort(), 14000);
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    serverControlState.activeRequests += 1;

    try {
      const getTtsPromptText = (model: string): string =>
        model.startsWith('gemini-2.5-')
          ? `Прочитай вслух следующий текст дословно, без комментариев и лишних слов:\n${speechText}`
          : speechText;

      const synthesizeWithModel = async (
        client: GoogleGenAI,
        model: string,
        useSpeechMetadata: boolean,
      ): Promise<Buffer | null> => {
        const promptText = getTtsPromptText(model);
        const part = useSpeechMetadata
          ? {
              text: promptText,
              speechMetadata: {
                style: 'Естественная, живая и выразительная русская речь',
              },
            }
          : { text: promptText };

        const response = await client.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [part] }],
          config: {
            abortSignal: abortController.signal,
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const p of parts) {
          const inlineData = (p as { inlineData?: { data?: string; mimeType?: string } }).inlineData;
          if (inlineData?.data) {
            return ensureWavHeader(Buffer.from(inlineData.data, 'base64'), inlineData.mimeType);
          }
        }
        return null;
      };

      const streamPcmWithModel = async (
        client: GoogleGenAI,
        model: string,
      ): Promise<boolean> => {
        const responseStream = await client.models.generateContentStream({
          model,
          contents: [{ role: 'user', parts: [{ text: getTtsPromptText(model) }] }],
          config: {
            abortSignal: abortController.signal,
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        let headersOpened = false;
        let isFirstAudioChunk = true;
        let leftoverByte: Buffer | null = null;
        let totalAudioBytes = 0;
        const collectedChunks: Buffer[] = [];
        let canCacheStream = isCacheablePhrase;

        for await (const chunk of responseStream) {
          if (abortController.signal.aborted) break;
          const parts = chunk.candidates?.[0]?.content?.parts ?? [];
          for (const p of parts) {
            const inlineData = (p as { inlineData?: { data?: string; mimeType?: string } }).inlineData;
            if (!inlineData?.data) continue;
            let buf: Buffer = Buffer.from(inlineData.data, 'base64');
            if (isFirstAudioChunk) {
              isFirstAudioChunk = false;
              buf = stripWavHeaderIfPresent(buf);
            }
            if (leftoverByte) {
              buf = Buffer.concat([leftoverByte, buf]);
              leftoverByte = null;
            }
            if (buf.length % 2 === 1) {
              leftoverByte = buf.subarray(buf.length - 1);
              buf = buf.subarray(0, buf.length - 1);
            }
            if (buf.length === 0) continue;

            if (!headersOpened) {
              headersOpened = true;
              res.status(200);
              res.setHeader('Content-Type', 'audio/l16;rate=24000');
              res.setHeader('Cache-Control', 'no-store');
              res.setHeader('X-Sample-Rate', '24000');
              res.flushHeaders?.();
            }
            totalAudioBytes += buf.length;
            if (canCacheStream) {
              if (totalAudioBytes <= TTS_PHRASE_CACHE_MAX_BYTES) {
                collectedChunks.push(buf);
              } else {
                canCacheStream = false;
                collectedChunks.length = 0;
              }
            }
            res.write(buf);
          }
        }

        if (headersOpened && !res.writableEnded) {
          res.end();
        }
        if (
          canCacheStream &&
          !abortController.signal.aborted &&
          totalAudioBytes > 0 &&
          collectedChunks.length > 0 &&
          cacheKey
        ) {
          storeCachedTtsPcm(cacheKey, Buffer.concat(collectedChunks));
        }
        return totalAudioBytes > 0;
      };

      const synthesizeViaLiveApi = async (
        model: string,
      ): Promise<{ ok: boolean; wavBuffer: Buffer | null }> => {
        const liveClient = getGeminiClientWithVersion(apiKey, 'v1beta');
        let headersOpened = false;
        let isFirstAudioChunk = true;
        let leftoverByte: Buffer | null = null;
        let totalAudioBytes = 0;
        const collectedForCache: Buffer[] = [];
        const collectedForWav: Buffer[] = [];
        let canCacheStream = isCacheablePhrase;
        let liveSession: { close?: () => void } | null = null;

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (err?: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(localTimer);
            abortController.signal.removeEventListener('abort', onAbort);
            try {
              liveSession?.close?.();
            } catch {
              // ignore
            }
            liveSession = null;
            if (err) {
              reject(err);
            } else {
              resolve();
            }
          };

          const onAbort = () => finish();
          if (abortController.signal.aborted) {
            finish();
            return;
          }
          abortController.signal.addEventListener('abort', onAbort, { once: true });

          const localTimer = setTimeout(() => {
            finish(totalAudioBytes > 0 ? undefined : new Error('LIVE_TTS_TIMEOUT'));
          }, 16000);

          liveClient.live
            .connect({
              model,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
                systemInstruction:
                  'You are a pure text-to-speech synthesizer. Read aloud ONLY the exact text provided by the user after the colon, word for word in its original language. Never answer questions, never react, never add greetings, commentary, or extra words. Start reading immediately.',
              },
              callbacks: {
                onmessage: (message) => {
                  if (settled || abortController.signal.aborted) return;
                  const parts = message.serverContent?.modelTurn?.parts ?? [];
                  for (const p of parts) {
                    const b64 = p.inlineData?.data;
                    if (!b64) continue;
                    let buf: Buffer = Buffer.from(b64, 'base64');
                    if (isFirstAudioChunk) {
                      isFirstAudioChunk = false;
                      buf = stripWavHeaderIfPresent(buf);
                    }
                    if (leftoverByte) {
                      buf = Buffer.concat([leftoverByte, buf]);
                      leftoverByte = null;
                    }
                    if (buf.length % 2 === 1) {
                      leftoverByte = buf.subarray(buf.length - 1);
                      buf = buf.subarray(0, buf.length - 1);
                    }
                    if (buf.length === 0) continue;

                    totalAudioBytes += buf.length;
                    if (totalAudioBytes > MAX_LIVE_TTS_AUDIO_BYTES) {
                      finish();
                      return;
                    }
                    if (wantsStream) {
                      if (!headersOpened) {
                        headersOpened = true;
                        res.status(200);
                        res.setHeader('Content-Type', 'audio/l16;rate=24000');
                        res.setHeader('Cache-Control', 'no-store');
                        res.setHeader('X-Sample-Rate', '24000');
                        res.flushHeaders?.();
                      }
                      if (canCacheStream) {
                        if (totalAudioBytes <= TTS_PHRASE_CACHE_MAX_BYTES) {
                          collectedForCache.push(buf);
                        } else {
                          canCacheStream = false;
                          collectedForCache.length = 0;
                        }
                      }
                      res.write(buf);
                    } else {
                      collectedForWav.push(buf);
                    }
                  }
                  if (message.serverContent?.turnComplete) {
                    finish();
                  }
                },
                onerror: (err) => {
                  finish(err);
                },
                onclose: () => {
                  finish();
                },
              },
            })
            .then((session) => {
              if (settled || abortController.signal.aborted) {
                try {
                  session.close();
                } catch {
                  // ignore
                }
                finish();
                return;
              }
              liveSession = session;
              session.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: `Прочитай дословно, НЕ отвечай: ${speechText}` }],
                  },
                ],
                turnComplete: true,
              });
            })
            .catch((err) => {
              finish(err);
            });
        });

        if (wantsStream) {
          if (headersOpened && !res.writableEnded) {
            res.end();
          }
          if (
            canCacheStream &&
            !abortController.signal.aborted &&
            totalAudioBytes > 0 &&
            collectedForCache.length > 0 &&
            cacheKey
          ) {
            storeCachedTtsPcm(cacheKey, Buffer.concat(collectedForCache));
          }
          return { ok: totalAudioBytes > 0, wavBuffer: null };
        }

        if (totalAudioBytes > 0 && collectedForWav.length > 0) {
          const fullPcm = Buffer.concat(collectedForWav);
          return {
            ok: true,
            wavBuffer: ensureWavHeader(fullPcm, 'audio/l16;rate=24000'),
          };
        }
        return { ok: false, wavBuffer: null };
      };

      const candidateModels = [
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts',
        'gemini-3.1-flash-tts-preview',
        'gemini-2.5-flash-preview-tts',
      ];
      const liveFallbackModels = [
        'gemini-4-live',
        'gemini-3.8-live',
        'gemini-3.1-flash-live-preview',
      ];
      const candidateVersions: Array<'v1beta' | 'v1alpha'> =
        preferredTtsApiVersion === 'v1alpha' ? ['v1alpha', 'v1beta'] : ['v1beta', 'v1alpha'];
      let wavBuffer: Buffer | null = null;
      let streamedDone = false;
      let lastErr: unknown = null;
      let skippedDailyCount = 0;
      let sawDailyError = false;

      outerLoop: for (const model of candidateModels) {
        if (abortController.signal.aborted) break;
        if (isModelDailyExhausted(model)) {
          skippedDailyCount += 1;
          sawDailyError = true;
          continue;
        }
        if (isModelInCooldown(model)) {
          continue;
        }

        for (const apiVersion of candidateVersions) {
          if (abortController.signal.aborted) break outerLoop;
          const client = getGeminiClientWithVersion(apiKey, apiVersion);
          try {
            if (wantsStream) {
              streamedDone = await streamPcmWithModel(client, model);
              if (streamedDone || res.headersSent) {
                preferredTtsApiVersion = apiVersion;
                break outerLoop;
              }
            } else {
              wavBuffer = await synthesizeWithModel(client, model, false);
              if (wavBuffer && wavBuffer.length > 44) {
                preferredTtsApiVersion = apiVersion;
                break outerLoop;
              }
            }
          } catch (err: unknown) {
            lastErr = err;
            if (res.headersSent) {
              if (!res.writableEnded) res.end();
              return;
            }
            const msg =
              typeof err === 'object' && err !== null && 'message' in err
                ? String((err as { message?: unknown }).message || '')
                : '';
            if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
              if (isDailyQuotaMessage(msg)) sawDailyError = true;
              markModelRateLimited(model, msg);
              break;
            }
            if (!/Unknown name|INVALID_ARGUMENT|400|404|NOT_FOUND/i.test(msg)) {
              break;
            }
          }
        }
      }

      if (abortController.signal.aborted) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({
            code: 'TTS_TIMEOUT',
            error: 'Озвучивание заняло слишком много времени. Попробуйте ещё раз.',
            fallback: 'browser',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      // Если стандартные TTS-модели упёрлись в лимит или не ответили, мгновенно продолжаем тем же самым голосом через Live API
      if (!streamedDone && (!wavBuffer || wavBuffer.length <= 44)) {
        for (const liveModel of liveFallbackModels) {
          if (abortController.signal.aborted) break;
          if (isModelDailyExhausted(liveModel)) {
            skippedDailyCount += 1;
            sawDailyError = true;
            continue;
          }
          if (isModelInCooldown(liveModel)) {
            continue;
          }
          try {
            const liveResult = await synthesizeViaLiveApi(liveModel);
            if (wantsStream && (liveResult.ok || res.headersSent)) {
              streamedDone = true;
              break;
            }
            if (!wantsStream && liveResult.ok && liveResult.wavBuffer) {
              wavBuffer = liveResult.wavBuffer;
              break;
            }
          } catch (liveErr: unknown) {
            lastErr = liveErr;
            if (res.headersSent) {
              if (!res.writableEnded) res.end();
              return;
            }
            const lMsg =
              typeof liveErr === 'object' && liveErr !== null && 'message' in liveErr
                ? String((liveErr as { message?: unknown }).message || '')
                : '';
            if (lMsg.includes('429') || lMsg.includes('RESOURCE_EXHAUSTED')) {
              if (isDailyQuotaMessage(lMsg)) sawDailyError = true;
              markModelRateLimited(liveModel, lMsg);
            }
          }
        }
      }

      if (abortController.signal.aborted) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({
            code: 'TTS_TIMEOUT',
            error: 'Озвучивание заняло слишком много времени. Попробуйте ещё раз.',
            fallback: 'browser',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      if (wantsStream) {
        if (streamedDone) {
          return;
        }
        // Резервный WAV-проход по доступным TTS-моделям
        wavFallbackLoop: for (const model of candidateModels) {
          if (abortController.signal.aborted) break;
          if (isModelDailyExhausted(model)) {
            skippedDailyCount += 1;
            sawDailyError = true;
            continue;
          }
          if (isModelInCooldown(model)) {
            continue;
          }
          for (const apiVersion of candidateVersions) {
            if (abortController.signal.aborted) break wavFallbackLoop;
            const fallbackClient = getGeminiClientWithVersion(apiKey, apiVersion);
            try {
              wavBuffer = await synthesizeWithModel(fallbackClient, model, false);
              if (wavBuffer && wavBuffer.length > 44) break wavFallbackLoop;
            } catch (fbErr: unknown) {
              lastErr = fbErr;
              const fbMsg =
                typeof fbErr === 'object' && fbErr !== null && 'message' in fbErr
                  ? String((fbErr as { message?: unknown }).message || '')
                  : '';
              if (fbMsg.includes('429') || fbMsg.includes('RESOURCE_EXHAUSTED')) {
                if (isDailyQuotaMessage(fbMsg)) sawDailyError = true;
                markModelRateLimited(model, fbMsg);
                break;
              }
            }
          }
        }
      }

      if (abortController.signal.aborted) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({
            code: 'TTS_TIMEOUT',
            error: 'Озвучивание заняло слишком много времени. Попробуйте ещё раз.',
            fallback: 'browser',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      if (!wavBuffer || wavBuffer.length <= 44) {
        if (sawDailyError || (!lastErr && skippedDailyCount > 0)) {
          throw new Error('429 RESOURCE_EXHAUSTED per day');
        }
        throw lastErr ?? new Error('TTS_EMPTY_AUDIO');
      }

      if (cacheKey) {
        storeCachedTtsPcm(cacheKey, stripWavHeaderIfPresent(wavBuffer));
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(wavBuffer.length));
      res.send(wavBuffer);
    } catch (err: unknown) {
      if (abortController.signal.aborted) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({
            code: 'TTS_TIMEOUT',
            error: 'Озвучивание заняло слишком много времени. Попробуйте ещё раз.',
            fallback: 'browser',
          });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      const rawMsg = (
        typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message?: unknown }).message || '')
          : ''
      ).replace(/AIza[A-Za-z0-9_-]+/g, '[redacted]');
      console.error('[Codex AI /api/tts] error:', rawMsg.slice(0, 400));
      const isRateLimit = rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED');
      const isDailyLimit = isRateLimit && isDailyQuotaMessage(rawMsg);
      const isAuthErr =
        rawMsg.includes('401') ||
        rawMsg.includes('403') ||
        rawMsg.includes('PERMISSION_DENIED') ||
        rawMsg.includes('API_KEY_INVALID');
      if (!res.headersSent) {
        res.status(isRateLimit ? 429 : isAuthErr ? 403 : 500).json({
          code: isDailyLimit
            ? 'TTS_DAILY_LIMIT'
            : isRateLimit
              ? 'RATE_LIMIT'
              : isAuthErr
                ? 'API_KEY_ERROR'
                : 'TTS_ERROR',
          fallback: isAuthErr ? undefined : 'browser',
          error: isDailyLimit
            ? 'Суточный лимит серверной озвучки исчерпан — переключаюсь на встроенный голос устройства без ограничений.'
            : isRateLimit
              ? 'Серверная озвучка временно перегружена — переключаюсь на встроенный голос устройства.'
              : isAuthErr
                ? 'Ошибка доступа к сервису озвучивания. Проверьте ключ API в настройках проекта.'
                : 'Не удалось озвучить ответ на сервере. Попробуйте снова или используйте встроенный голос.',
        });
      }
    } finally {
      serverControlState.activeRequests = Math.max(0, serverControlState.activeRequests - 1);
      clearTimeout(timeoutTimer);
    }
  });

  app.post('/api/title', authCookieLimiter, (req: Request, res: Response) => {
    const body = req.body as { prompt?: unknown };
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 600) : '';
    if (!prompt) {
      res.status(400).json({ error: 'Запрос не может быть пустым.' });
      return;
    }

    const clean = prompt.replace(/\s+/g, ' ');
    const title = clean.slice(0, 42) + (clean.length > 42 ? '...' : '');
    res.json({ title });
  });

  app.post('/api/memories/extract', memoryLimiter, async (req: Request, res: Response) => {
    const emptyResult = { add: [], update: [], removeIds: [] };
    if (!serverControlState.serviceEnabled) {
      res.json({ ...emptyResult, skipped: true });
      return;
    }
    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.json({ ...emptyResult, skipped: true });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      userMessage?: unknown;
      assistantMessage?: unknown;
      existingMemories?: unknown;
    };

    const userMessage =
      typeof body.userMessage === 'string' ? body.userMessage.trim().slice(0, 3000) : '';
    const assistantMessage =
      typeof body.assistantMessage === 'string' ? body.assistantMessage.trim().slice(0, 1200) : '';

    if (!userMessage) {
      res.json(emptyResult);
      return;
    }

    const existingList = Array.isArray(body.existingMemories)
      ? body.existingMemories
          .filter(
            (m): m is { id: string; content: string; category?: string } =>
              Boolean(m) &&
              typeof m === 'object' &&
              typeof (m as { id?: unknown }).id === 'string' &&
              typeof (m as { content?: unknown }).content === 'string',
          )
          .slice(0, 60)
          .map((m) => ({
            id: m.id.slice(0, 128),
            content: m.content.trim().slice(0, 400),
            category: typeof m.category === 'string' ? m.category : 'fact',
          }))
      : [];

    const existingIds = new Set(existingList.map((m) => m.id));
    const validCategories = new Set(['profile', 'preference', 'project', 'fact', 'other']);

    const ai = getGeminiClientWithVersion(apiKey, 'v1beta');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);

    const candidateModel =
      !isModelInCooldown('gemini-3.5-flash-lite') && !isModelOverloaded('gemini-3.5-flash-lite')
        ? 'gemini-3.5-flash-lite'
        : !isModelInCooldown('gemini-3.1-flash-lite') && !isModelOverloaded('gemini-3.1-flash-lite')
          ? 'gemini-3.1-flash-lite'
          : 'gemini-4-hydrogen';

    try {

      const prompt = [
        'Проанализируй реплику пользователя и определи, нужно ли сохранить, обновить или удалить факты долговременной памяти о пользователе.',
        'Сохраняй ТОЛЬКО устойчивые личные факты: имя/обращение, город/страна, профессия/учёба, интересы/хобби, предпочтения по стилю ответов, постоянные проекты/языки программирования, важные цели или то, что пользователь явно попросил запомнить («Запомни...»).',
        'НЕ сохраняй разовые вопросы («какая погода», «сколько стоит», «напиши код сортировки», «о чём я спрашивал вчера») и не дублируй то, что уже есть в текущей памяти.',
        'Формулируй факты кратко на русском в третьем лице (например: «Пользователя зовут Саша», «Работает над проектом Codex AI», «Предпочитает краткие ответы с примерами кода»).',
        'Если факт изменился (например, пользователь назвал другое имя или новый город), добавь его в update с id существующей записи.',
        'Если пользователь попросил забыть что-то из текущей памяти, добавь соответствующий id в removeIds.',
        '',
        'Текущая память пользователя:',
        existingList.length > 0
          ? existingList.map((m) => `- [id:${m.id}] (${m.category}) ${m.content}`).join('\n')
          : '(пока пусто)',
        '',
        `Сообщение пользователя: ${userMessage}`,
        assistantMessage ? `Ответ ассистента: ${assistantMessage}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: candidateModel,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          abortSignal: controller.signal,
          thinkingConfig: {
            thinkingLevel:
              candidateModel === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              add: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    content: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      enum: ['profile', 'preference', 'project', 'fact', 'other'],
                    },
                  },
                  required: ['content', 'category'],
                },
              },
              update: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    content: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      enum: ['profile', 'preference', 'project', 'fact', 'other'],
                    },
                  },
                  required: ['id', 'content', 'category'],
                },
              },
              removeIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['add', 'update', 'removeIds'],
          },
        },
      });

      const rawText = (response.text || '').trim();
      if (!rawText) {
        res.json(emptyResult);
        return;
      }
      const parsed = JSON.parse(rawText) as {
        add?: Array<{ content?: unknown; category?: unknown }>;
        update?: Array<{ id?: unknown; content?: unknown; category?: unknown }>;
        removeIds?: unknown[];
      };

      const cleanAdd = Array.isArray(parsed.add)
        ? parsed.add
            .map((item) => ({
              content:
                typeof item?.content === 'string'
                  ? item.content.replace(/\s+/g, ' ').trim().slice(0, 450)
                  : '',
              category:
                typeof item?.category === 'string' && validCategories.has(item.category)
                  ? item.category
                  : 'fact',
            }))
            .filter((item) => item.content.length >= 2)
            .slice(0, 6)
        : [];

      const cleanUpdate = Array.isArray(parsed.update)
        ? parsed.update
            .map((item) => ({
              id: typeof item?.id === 'string' ? item.id.trim() : '',
              content:
                typeof item?.content === 'string'
                  ? item.content.replace(/\s+/g, ' ').trim().slice(0, 450)
                  : '',
              category:
                typeof item?.category === 'string' && validCategories.has(item.category)
                  ? item.category
                  : 'fact',
            }))
            .filter((item) => existingIds.has(item.id) && item.content.length >= 2)
            .slice(0, 6)
        : [];

      const cleanRemoveIds = Array.isArray(parsed.removeIds)
        ? parsed.removeIds
            .filter((id): id is string => typeof id === 'string' && existingIds.has(id))
            .slice(0, 10)
        : [];

      res.json({
        add: cleanAdd,
        update: cleanUpdate,
        removeIds: cleanRemoveIds,
      });
    } catch (memErr: unknown) {
      const memMsg = getErrorMessage(memErr);
      if (isRateLimitError(memErr)) {
        markModelRateLimited(candidateModel, memMsg);
      }
      res.json({ ...emptyResult, skipped: true });
    } finally {
      clearTimeout(timer);
    }
  });

  // Block direct HTTP access to server source, runtime data (.data/*), secrets, and config files
  app.use((req: Request, res: Response, next: NextFunction) => {
    let decodedPath = req.path || '/';
    try {
      decodedPath = decodeURIComponent(decodedPath);
    } catch {
      res.status(400).end();
      return;
    }
    const lower = decodedPath.replace(/\\/g, '/').toLowerCase();
    const normalized = path.posix.normalize(lower);
    const isViteDevImport =
      process.env.NODE_ENV !== 'production' && req.query.import !== undefined;
    const isProd = process.env.NODE_ENV === 'production';
    const pathSegments = normalized.split('/').filter(Boolean);
    const isDevViteCache = !isProd && normalized.startsWith('/node_modules/.vite/');
    const hasHiddenSegment =
      !normalized.startsWith('/.well-known/') &&
      !isDevViteCache &&
      pathSegments.some((seg) => seg.startsWith('.') && seg !== '.well-known');
    const hasSensitiveExtension = /\.(?:env|pem|key|crt|p12|pfx|bak|old|orig|sql|log)$/.test(
      normalized,
    );

    if (
      lower.includes('\0') ||
      hasHiddenSegment ||
      hasSensitiveExtension ||
      normalized === '/.data' ||
      normalized.startsWith('/.data/') ||
      normalized === '/server.ts' ||
      normalized === '/server.js' ||
      normalized.startsWith('/server/') ||
      normalized === '/.env' ||
      normalized.startsWith('/.env.') ||
      normalized === '/.git' ||
      normalized.startsWith('/.git/') ||
      normalized === '/firestore.rules' ||
      normalized === '/firebase-blueprint.json' ||
      normalized === '/package.json' ||
      normalized === '/package-lock.json' ||
      normalized.startsWith('/bun.lock') ||
      normalized.startsWith('/tsconfig') ||
      normalized.startsWith('/vite.config') ||
      normalized.startsWith('/eslint.config') ||
      normalized === '/.htaccess' ||
      normalized === '/security_spec.md' ||
      normalized === '/walkthrough.md' ||
      normalized === '/draft_firestore.rules' ||
      normalized === '/metadata.json' ||
      normalized === '/npm-debug.log' ||
      normalized === '/agent' ||
      normalized.startsWith('/agent/') ||
      normalized === '/codex-agent' ||
      normalized.startsWith('/codex-agent/') ||
      normalized === '/admin/agent' ||
      normalized.startsWith('/admin/agent/') ||
      normalized === '/developer/agent' ||
      normalized.startsWith('/developer/agent/') ||
      (isProd && (normalized.startsWith('/@fs/') || normalized.startsWith('/node_modules/'))) ||
      (normalized === '/firebase-applet-config.json' && !isViteDevImport)
    ) {
      res.status(403).json({ error: 'Доступ запрещён.' });
      return;
    }
    next();
  });

  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 300_000; // 5 min cap (blocks Slowloris while allowing large media uploads)
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
  httpServer.maxHeadersCount = 100;
  httpServer.on('connection', (socket) => {
    socket.setNoDelay(true);
  });

  if (process.env.NODE_ENV !== 'production') {
    const viteClientNoReloadStub = `
const sheetsMap = new Map();

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    if (style.parentNode) style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url) {
  return url;
}

export class ErrorOverlay {
  constructor() {}
}
`;

    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(viteClientNoReloadStub);
    });

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.method === 'GET' &&
        (req.path === '/' ||
          req.path === '/index.html' ||
          req.path.startsWith('/CodexAi') ||
          req.path.startsWith('/src/'))
      ) {
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        const originalSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: number | string | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return originalSetHeader(name, 'no-store, no-cache, must-revalidate');
          }
          return originalSetHeader(name, value);
        }) as typeof res.setHeader;
        originalSetHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      next();
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: false,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const realDistDir = fs.existsSync(distDir) ? fs.realpathSync(distDir) : distDir;
    const gzipCache = new Map<string, { buf: Buffer; mime: string; etag: string }>();
    const MAX_GZIP_CACHE = 64;
    const COMPRESSIBLE_EXT_MIME: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
    };

    const setStaticCacheHeaders = (res: Response, reqPath: string, mime: string) => {
      if (reqPath.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (mime.startsWith('image/') || reqPath.endsWith('.webmanifest')) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }
    };

    // Async cached gzip + ETag middleware for production static assets
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (!String(req.headers['accept-encoding'] || '').includes('gzip')) {
        next();
        return;
      }
      let decodedPath = req.path;
      try {
        decodedPath = decodeURIComponent(req.path);
      } catch {
        next();
        return;
      }
      if (decodedPath.includes('\0') || decodedPath.includes('..')) {
        next();
        return;
      }
      const ext = path.extname(decodedPath).toLowerCase();
      const mime = COMPRESSIBLE_EXT_MIME[ext];
      if (!mime) {
        next();
        return;
      }
      const relPath = decodedPath.replace(/^\/+/, '');
      if (relPath.split('/').some((seg) => seg.startsWith('.'))) {
        next();
        return;
      }
      const fullPath = path.resolve(distDir, relPath);
      if (!fullPath.startsWith(distDir + path.sep)) {
        next();
        return;
      }

      const cached = gzipCache.get(fullPath);
      if (cached) {
        gzipCache.delete(fullPath);
        gzipCache.set(fullPath, cached);
        res.setHeader('ETag', cached.etag);
        res.setHeader('Vary', 'Accept-Encoding');
        setStaticCacheHeaders(res, decodedPath, cached.mime);
        if (req.headers['if-none-match'] === cached.etag) {
          res.status(304).end();
          return;
        }
        res.setHeader('Content-Type', cached.mime);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(cached.buf.length));
        res.end(req.method === 'HEAD' ? undefined : cached.buf);
        return;
      }

      void (async () => {
        try {
          const realPath = await fs.promises.realpath(fullPath);
          if (!realPath.startsWith(realDistDir + path.sep)) {
            next();
            return;
          }
          const stat = await fs.promises.stat(realPath);
          if (!stat.isFile() || stat.size < 1024 || stat.size > 5_000_000) {
            next();
            return;
          }
          const raw = await fs.promises.readFile(realPath);
          const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
          const compressed = await new Promise<Buffer>((resolve, reject) => {
            zlib.gzip(raw, { level: 6 }, (err, out) => (err ? reject(err) : resolve(out)));
          });
          if (gzipCache.size >= MAX_GZIP_CACHE) {
            const oldestKey = gzipCache.keys().next().value;
            if (oldestKey) gzipCache.delete(oldestKey);
          }
          gzipCache.set(fullPath, { buf: compressed, mime, etag });
          if (res.headersSent) return;
          res.setHeader('ETag', etag);
          res.setHeader('Vary', 'Accept-Encoding');
          setStaticCacheHeaders(res, decodedPath, mime);
          if (req.headers['if-none-match'] === etag) {
            res.status(304).end();
            return;
          }
          res.setHeader('Content-Type', mime);
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(compressed.length));
          res.end(req.method === 'HEAD' ? undefined : compressed);
        } catch {
          next();
        }
      })();
    });

    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
        dotfiles: 'deny',
      }),
    );
    app.use(
      express.static(distDir, {
        maxAge: '7d',
        dotfiles: 'deny',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (/\.(?:json|webmanifest)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Сборка приложения не найдена. Выполните npm run build.');
      }
    });
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: unknown }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Размер запроса превышает допустимый лимит.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Некорректный JSON-запрос.' });
      return;
    }
    if (err) {
      res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
      return;
    }
    next();
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Codex AI server listening on http://0.0.0.0:${PORT}`);
    // Pre-warm DNS/TCP/TLS connection pool to Gemini API and Google auth public certs
    const warmConnections = () => {
      void fetch('https://generativelanguage.googleapis.com/', { method: 'HEAD' }).catch(() => {});
      void getFirebasePublicCerts(false).catch(() => {});
      if (getGroqConfig().configured) {
        void fetch('https://api.groq.com/', { method: 'HEAD' }).catch(() => {});
      }
      if (getCloudflareImageConfig().configured) {
        void fetch('https://api.cloudflare.com/', { method: 'HEAD' }).catch(() => {});
      }
    };
    warmConnections();
    const keepWarmTimer = setInterval(warmConnections, 4 * 60 * 1000);
    keepWarmTimer.unref?.();
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Codex AI] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Codex AI] Uncaught exception:', err);
});

startServer().catch((err) => {
  console.error('Failed to start Codex AI server:', err);
  process.exit(1);
});
