import type { GoogleGenAI } from '@google/genai';
import {
  canAccessGeneratedImage,
  detectImageMimeFromBytes,
  isValidGeneratedImageId,
  loadGeneratedImageBuffer,
  loadGeneratedImageMeta,
  saveGeneratedImage,
  toPublicImageMetadata,
  type GeneratedImageMetadata,
} from './imageStore.ts';

export type ImageAspectRatio = '1:1' | '16:9' | '9:16' | '4:3' | '3:4';

export interface PreviousImageRef {
  id: string;
  prompt?: string;
  summary?: string;
  downloadToken?: string;
}

export type ImageStyleMode = 'photo' | 'artistic' | 'logo';

export interface DetectedImageIntent {
  intent: 'generate' | 'edit';
  styleMode: ImageStyleMode;
  promptEn: string;
  summaryRu: string;
  replyRu: string;
  aspectRatio: ImageAspectRatio;
  targetImageId: string | null;
  classifierUsed: 'groq' | 'gemini';
}

export class ImageServiceError extends Error {
  code: string;
  userMessage: string;

  constructor(code: string, userMessage: string) {
    super(code);
    this.code = code;
    this.userMessage = userMessage;
  }
}

const DEFAULT_CF_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const FALLBACK_CF_IMAGE_MODELS = [
  '@cf/bytedance/stable-diffusion-xl-lightning',
  '@cf/lykon/dreamshaper-8-lcm',
  '@cf/stabilityai/stable-diffusion-xl-base-1.0',
  '@cf/leonardo/phoenix-1.0',
  '@cf/black-forest-labs/flux-2-klein-9b',
  '@cf/black-forest-labs/flux-2-dev',
];
const DEFAULT_CF_EDIT_MODEL = '@cf/black-forest-labs/flux-2-dev';
const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';
const CF_QUOTA_COOLDOWN_MS = 60_000;
const cfAccountRateLimitCooldown = new Map<string, number>();

const PHOTO_REALISM_NEGATIVE_PROMPT =
  'cartoon, anime, illustration, painting, drawing, sketch, 3d render, cgi, plastic skin, overly smoothed, airbrushed, waxy face, artificial lighting, oversaturated, neon glow, deformed hands, extra fingers, distorted face, bad anatomy, blurry, low quality, compression artifacts, watermark, signature';

const STYLIZED_USER_HINT_REGEX =
  /(?:логотип|иконк|эскиз|набросок|акварел|масл|аниме|манг|мультяш|мультфил|пиксар|гибли|комикс|вектор|флэт|плоск|стикер|пиксель|3d|3д|рендер|полигон|киберпанк-арт|цифров\w+\s+арт|рисун\w+\s+карандаш|logo|icon|vector|flat design|anime|manga|cartoon|pixar|ghibli|comic|watercolor|oil painting|sketch|pixel art|sticker|illustration)/i;

const LOGO_USER_HINT_REGEX =
  /(?:логотип|лого\b|эмблем|иконк|значок|бренд-знак|logo|emblem|brand mark|app icon)/i;

const SAFE_CF_MODEL_REGEX = /^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/i;
const SAFE_CF_ACCOUNT_REGEX = /^[a-f0-9]{16,64}$/i;

function cleanEnv(raw: string | undefined): string {
  return (raw || '')
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

function normalizeCloudflareAccountId(raw: string | undefined): string {
  const cleaned = cleanEnv(raw);
  if (!cleaned) return '';
  if (SAFE_CF_ACCOUNT_REGEX.test(cleaned)) return cleaned.toLowerCase();
  const hexMatch = cleaned.match(/[a-f0-9]{32}/i);
  return hexMatch ? hexMatch[0].toLowerCase() : '';
}

function normalizeCloudflareToken(raw: string | undefined): string {
  return cleanEnv(raw).replace(/^bearer\s+/i, '').trim();
}

export function getGroqConfig(): { configured: boolean; apiKey: string; model: string } {
  const apiKey = cleanEnv(process.env.GROQ_API_KEY);
  const rawModel = cleanEnv(process.env.GROQ_MODEL) || DEFAULT_GROQ_MODEL;
  const model = /^[a-z0-9._/-]{3,80}$/i.test(rawModel) ? rawModel : DEFAULT_GROQ_MODEL;
  return {
    configured: apiKey.length >= 12,
    apiKey,
    model,
  };
}

export interface CloudflareAccountCred {
  accountId: string;
  apiToken: string;
}

export function getCloudflareAccountPool(): CloudflareAccountCred[] {
  const pool: CloudflareAccountCred[] = [];
  const seen = new Set<string>();
  const tryPush = (rawId: string | undefined, rawToken: string | undefined) => {
    const accountId = normalizeCloudflareAccountId(rawId);
    const apiToken = normalizeCloudflareToken(rawToken);
    if (!SAFE_CF_ACCOUNT_REGEX.test(accountId) || apiToken.length < 16) return;
    if (seen.has(accountId)) return;
    seen.add(accountId);
    pool.push({ accountId, apiToken });
  };
  tryPush(
    process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT,
    process.env.CLOUDFLARE_API_TOKEN ||
      process.env.CF_API_TOKEN ||
      process.env.CLOUDFLARE_AI_TOKEN ||
      process.env.CLOUDFLARE_API_KEY,
  );
  for (let i = 2; i <= 10; i++) {
    tryPush(
      process.env[`CLOUDFLARE_ACCOUNT_ID_${i}`] || process.env[`CF_ACCOUNT_ID_${i}`],
      process.env[`CLOUDFLARE_API_TOKEN_${i}`] || process.env[`CF_API_TOKEN_${i}`],
    );
  }
  return pool;
}

export function getCloudflareImageConfig(): {
  configured: boolean;
  accountId: string;
  apiToken: string;
  model: string;
  editModel: string;
  accountCount: number;
} {
  const pool = getCloudflareAccountPool();
  const primary = pool[0] ?? { accountId: '', apiToken: '' };
  const rawModel = cleanEnv(process.env.CLOUDFLARE_IMAGE_MODEL) || DEFAULT_CF_IMAGE_MODEL;
  const rawEditModel = cleanEnv(process.env.CLOUDFLARE_IMAGE_EDIT_MODEL) || DEFAULT_CF_EDIT_MODEL;
  const model = SAFE_CF_MODEL_REGEX.test(rawModel) ? rawModel : DEFAULT_CF_IMAGE_MODEL;
  const editModel = SAFE_CF_MODEL_REGEX.test(rawEditModel) ? rawEditModel : DEFAULT_CF_EDIT_MODEL;
  return {
    configured: pool.length > 0,
    accountId: primary.accountId,
    apiToken: primary.apiToken,
    model,
    editModel,
    accountCount: pool.length,
  };
}

const IMAGE_CREATE_HINT_REGEX =
  /(?:нарисуй|сгенерируй|сгенеруй|сфотографируй|сфоткай|создай|сделай|изобрази|покажи\s+(?:мне\s+)?(?:как\s+выглядит|картинк|фото|изображени|рисун)|нарисовать|сгенерировать|создать\s+(?:картинк|изображени|фото|арт|логотип|постер|обложк|обои|аватар|иллюстрац|баннер|эскиз|открытк|иконк|стикер)|сделать\s+(?:картинк|изображени|фото|арт|логотип|постер|обложк|обои|аватар|иллюстрац|баннер|эскиз|открытк|иконк|стикер)|хочу\s+(?:картинк|изображени|фото|арт|рисун|логотип|обои|аватар|постер)|придумай\s+(?:и\s+нарисуй|логотип|картинк|обложк|постер)|\b(?:draw|sketch|paint|illustrate|render)\b|\b(?:generate|create|make|design)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|illustration|artwork|art|logo|wallpaper|poster|avatar|icon|sticker|banner|cover|portrait|drawing|sketch)\b)/i;

const IMAGE_SUBJECT_NOUN_REGEX =
  /(?:картинк|изображен|фото|рисун|арт|логотип|постер|аватар|обложк|обои|иллюстрац|баннер|эскиз|открытк|иконк|стикер|портрет|пейзаж|коллаж|мем|сцен|персонаж|image|picture|photo|illustration|artwork|logo|wallpaper|poster|avatar|icon|sticker|banner|cover|portrait|scene)/i;

const IMAGE_EDIT_HINT_REGEX =
  /(?:измени|поменяй|перекрась|переделай|отредактируй|убери|удали|добавь|замени|дорисуй|раскрась|сделай\s+(?:её|ее|его|фон|небо|цвет|свет|стиль|более|менее|ярче|темнее|светлее|реалистичн|мультяшн|аниме|черно-бел|чёрно-бел|ночн|дневн|зимн|летн)|в\s+стиле\s+(?:аниме|пиксар|гибли|киберпанк|акварел|масл|комикс|реализм|фото|неон|3d|3д)|\b(?:edit|modify|change|replace|recolor|remove|add\s+to|make\s+(?:it|the\s+background|this)|turn\s+(?:it|this)\s+into|in\s+the\s+style\s+of)\b)/i;

const PURE_META_QUESTION_REGEX =
  /^\s*(?:как\s+(?:работа(?:ет|ют)|созда(?:ют|ются)|генерир(?:ует|уют|уются)|сделать\s+(?:сам|в\s+фотошоп|в\s+figma|в\s+canva|в\s+css|на\s+python|на\s+js|код))|что\s+(?:такое|значит)|зачем|почему|чем\s+отличается|какая\s+(?:модель|программа|нейросет)|какие\s+(?:есть\s+)?(?:модели|программы|нейросет|инструменты)|расскажи\s+(?:о|об|про)|объясни\s+(?:как|что|почему)|сколько\s+стоит|how\s+(?:does|do|to\s+code|to\s+build)|what\s+(?:is|are)|why\s+(?:does|do)|explain\s+)/i;

export function mightBeImageRequest(
  userText: string,
  hasPreviousImages: boolean,
  hasAttachedImage: boolean,
): boolean {
  const clean = (userText || '').trim();
  if (clean.length < 4) return false;
  // Don't waste an LLM call on code-only prompts
  if (clean.startsWith('```') && !IMAGE_CREATE_HINT_REGEX.test(clean)) return false;
  if (/(?:напиши\s+код|исправь\s+код|напиши\s+функц|на\s+python|на\s+javascript|на\s+typescript|html\s+и\s+css|sql\s+запрос|regex|регулярн)/i.test(clean) && !/(?:нарисуй|сгенерируй\s+картин|сгенерируй\s+изображ|сгенерируй\s+фото)/i.test(clean)) {
    return false;
  }

  const hasCreateVerb = IMAGE_CREATE_HINT_REGEX.test(clean);
  const hasSubjectNoun = IMAGE_SUBJECT_NOUN_REGEX.test(clean);
  const hasEditHint = IMAGE_EDIT_HINT_REGEX.test(clean);
  const isMetaQuestion = PURE_META_QUESTION_REGEX.test(clean);

  if (isMetaQuestion && !/(?:нарисуй|сгенерируй\s+(?:мне\s+)?(?:картин|фото|изображ|логотип))/i.test(clean)) {
    return false;
  }

  if (hasCreateVerb) {
    // Broad verbs like "создай/сделай" should also mention a visual subject or "нарисуй"
    if (/^(?:нарисуй|изобрази|сгенерируй|сгенеруй|сфотографируй|сфоткай|\bdraw\b|\bpaint\b|\billustrate\b)/i.test(clean)) {
      return true;
    }
    if (hasSubjectNoun) {
      return true;
    }
    // Check explicit generate/create photo/art verbs even inside longer sentences
    if (/(?:нарисуй|изобрази|сгенерируй|сгенеруй|нарисовать|сгенерировать|создай\s+(?:картин|изображ|фото|арт|логотип|постер|обложк|обои|аватар|иллюстрац|баннер|эскиз|открытк|иконк|стикер)|сделай\s+(?:картин|изображ|фото|арт|логотип|постер|обложк|обои|аватар|иллюстрац|баннер|эскиз|открытк|иконк|стикер)|generate\s+(?:an?\s+)?(?:image|picture|photo|art|logo|wallpaper|poster|avatar|icon|sticker))/i.test(clean)) {
      return true;
    }
  }

  if ((hasPreviousImages || hasAttachedImage) && hasEditHint) {
    return true;
  }

  return false;
}

const EXPLICIT_IMAGE_COMMAND_REGEX =
  /(?:^\s*(?:нарисуй|изобрази|сгенерируй|сгенеруй|сфотографируй|сфоткай|\bdraw\b|\bpaint\b|\billustrate\b)|(?:сделай|создай|сгенерируй|сгенеруй|нарисуй|покажи)\s+(?:мне\s+)?(?:нов\w+\s+|реалистичн\w+\s+|красив\w+\s+|крут\w+\s+|больш\w+\s+|прост\w+\s+|смешн\w+\s+|прикольн\w+\s+|мил\w+\s+|классн\w+\s+){0,3}(?:картинк|изображен|фото|фотк|рисун|арт|логотип|постер|обложк|обои|аватар|иллюстрац|баннер|эскиз|открытк|иконк|стикер|портрет|мем)|\b(?:generate|create|make|draw)\s+(?:me\s+)?(?:a|an|some)\s+(?:\w+\s+){0,2}(?:image|picture|photo|illustration|artwork|logo|wallpaper|poster|avatar|icon|sticker|portrait)\b)/i;

function isExplicitImageGenerationCommand(userText: string): boolean {
  const clean = (userText || '').trim();
  if (clean.length < 5) return false;
  if (PURE_META_QUESTION_REGEX.test(clean)) return false;
  if (/(?:напиши\s+код|html\s+и\s+css|word\s+документ|docx|pdf|excel|pptx|презентаци|таблиц)/i.test(clean)) {
    return false;
  }
  return EXPLICIT_IMAGE_COMMAND_REGEX.test(clean);
}

function buildDeterministicImageIntent(userText: string): DetectedImageIntent {
  const clean = (userText || '').trim();
  const stripped = clean
    .replace(
      /^(?:пожалуйста[,\s]+)?(?:сделай|создай|сгенерируй|сгенеруй|нарисуй|изобрази|сфотографируй|сфоткай|покажи|draw|paint|generate|create|make)\s+(?:мне\s+)?(?:(?:картинк\w*|изображени\w*|фото\w*|фотк\w*|рисун\w*|арт|логотип|постер|обложк\w*|обои|аватар|иллюстраци\w*|баннер|эскиз|открытк\w*|иконк\w*|стикер|портрет|мем|an?\s+image|a\s+picture|a\s+photo)\s*(?:с|со|из|про|для|of|with)?\s*)?/i,
      '',
    )
    .trim();
  const coreSubject = (stripped.length >= 2 ? stripped : clean).slice(0, 320);
  const styleMode = inferStyleModeFromText(clean);
  const summaryBase = coreSubject.slice(0, 48).trim();
  return {
    intent: 'generate',
    styleMode,
    promptEn: coreSubject,
    summaryRu: summaryBase ? summaryBase[0].toUpperCase() + summaryBase.slice(1) : 'Изображение по запросу',
    replyRu: 'Готово! Вот ваше изображение.',
    aspectRatio: '1:1',
    targetImageId: null,
    classifierUsed: 'gemini',
  };
}

const VALID_ASPECT_RATIOS = new Set<ImageAspectRatio>(['1:1', '16:9', '9:16', '4:3', '3:4']);
const VALID_STYLE_MODES = new Set<ImageStyleMode>(['photo', 'artistic', 'logo']);

function inferStyleModeFromText(userText: string): ImageStyleMode {
  if (LOGO_USER_HINT_REGEX.test(userText)) return 'logo';
  if (STYLIZED_USER_HINT_REGEX.test(userText)) return 'artistic';
  return 'photo';
}

function enhancePromptForPhotorealism(
  promptEn: string,
  styleMode: ImageStyleMode,
  aspectRatio: ImageAspectRatio,
): string {
  const cleaned = promptEn
    .replace(
      /\b(?:hyper-?realistic|ultra-?realistic|photorealistic|photo-?realistic|8k|16k|4k uhd|masterpiece|best quality|award-?winning|unreal engine|octane render|trending on artstation|volumetric(?: god)? rays?|dramatic rim light(?:ing)?|studio perfection|flawless skin|glossy|ethereal glow|cinematic lighting|hdr|bokeh balls|editorial perfection)\b/gi,
      '',
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .trim();

  if (styleMode !== 'photo') {
    const orient =
      aspectRatio === '16:9'
        ? ', widescreen 16:9 composition'
        : aspectRatio === '9:16'
          ? ', vertical 9:16 composition'
          : '';
    return `${cleaned}${orient}`.slice(0, 1400);
  }

  const lower = cleaned.toLowerCase();
  const hasRealLifeCue =
    /\b(?:unedited|raw photo|documentary photo|candid real-life|shot on 35mm|natural imperfect|everyday photograph)\b/i.test(
      lower,
    );
  const photoSuffix = hasRealLifeCue
    ? ', natural skin pores and fine imperfections, accurate white balance, unedited real-world colors, faint optical sensor grain in shadows'
    : ', raw unedited real-life documentary photograph, shot on a 35mm full-frame camera, natural unposed candid moment, physically accurate everyday lighting and dynamic range, realistic skin pores with subtle asymmetry and natural fine hairs, genuine fabric creases and wear, authentic lived-in environment with minor ordinary imperfections, true-to-life white balance and unpolished natural colors, crisp optical focus with gentle natural depth of field, faint film grain in shadows, indistinguishable from a real photograph';

  const orient =
    aspectRatio === '16:9'
      ? ', wide horizontal 16:9 framing'
      : aspectRatio === '9:16'
        ? ', vertical 9:16 portrait framing'
        : aspectRatio === '4:3'
          ? ', 4:3 landscape framing'
          : aspectRatio === '3:4'
            ? ', 3:4 portrait framing'
            : '';

  return `${cleaned}${photoSuffix}${orient}`.slice(0, 1400);
}

function parseClassifierJson(
  rawText: string,
  userText: string,
  previousImages: PreviousImageRef[],
  hasAttachedImage: boolean,
  classifierUsed: 'groq' | 'gemini',
): DetectedImageIntent | null {
  if (!rawText) return null;
  let cleaned = rawText.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    return null;
  }

  const intentRaw = typeof parsed.intent === 'string' ? parsed.intent.trim().toLowerCase() : 'none';
  if (intentRaw !== 'generate' && intentRaw !== 'edit') {
    return null;
  }

  const promptEn = (typeof parsed.promptEn === 'string' ? parsed.promptEn : '').trim().slice(0, 950);
  if (promptEn.length < 4) {
    return null;
  }

  const rawStyle = typeof parsed.styleMode === 'string' ? parsed.styleMode.trim().toLowerCase() : '';
  const styleMode: ImageStyleMode = VALID_STYLE_MODES.has(rawStyle as ImageStyleMode)
    ? (rawStyle as ImageStyleMode)
    : inferStyleModeFromText(userText);

  const summaryRu =
    (typeof parsed.summaryRu === 'string' ? parsed.summaryRu : '').trim().slice(0, 140) ||
    'Изображение по вашему запросу';
  const replyRu =
    (typeof parsed.replyRu === 'string' ? parsed.replyRu : '').trim().slice(0, 260) ||
    (intentRaw === 'edit' ? 'Готово! Изменил изображение по вашему запросу.' : 'Готово! Вот ваше изображение.');
  const rawRatio = typeof parsed.aspectRatio === 'string' ? parsed.aspectRatio.trim() : '1:1';
  const aspectRatio: ImageAspectRatio = VALID_ASPECT_RATIOS.has(rawRatio as ImageAspectRatio)
    ? (rawRatio as ImageAspectRatio)
    : '1:1';

  let targetImageId: string | null = null;
  if (intentRaw === 'edit' && previousImages.length > 0 && !hasAttachedImage) {
    const requestedId =
      typeof parsed.targetImageId === 'string' ? parsed.targetImageId.trim() : '';
    const match = previousImages.find((img) => img.id === requestedId);
    targetImageId = match ? match.id : previousImages[previousImages.length - 1].id;
  }

  return {
    intent: intentRaw === 'edit' && (previousImages.length > 0 || hasAttachedImage) ? 'edit' : 'generate',
    styleMode,
    promptEn,
    summaryRu,
    replyRu,
    aspectRatio,
    targetImageId,
    classifierUsed,
  };
}

function buildClassifierPrompt(
  userText: string,
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  previousImages: PreviousImageRef[],
  hasAttachedImage: boolean,
): { system: string; user: string } {
  const recentHistory = historyMessages
    .slice(-4)
    .filter((m) => !/dalle\.text2im|"action_input"/i.test(m.content))
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 180)}`)
    .join('\n');

  const prevImgSummary =
    previousImages.length > 0
      ? previousImages
          .slice(-4)
          .map(
            (img, i) =>
              `[${i + 1}] id=${img.id} | summary="${(img.summary || '').slice(0, 100)}" | prompt="${(img.prompt || '').slice(0, 160)}"`,
          )
          .join('\n')
      : 'None';

  const system = [
    'You are an accurate intent router for Codex AI chat.',
    'Decide whether the user wants to:',
    '- "generate": create/draw/render a NEW image/photo/logo/poster/illustration/avatar/wallpaper right now.',
    '- "edit": modify/recolor/restyle/add-to/remove-from a PREVIOUSLY generated image in this chat OR an image attached to THIS message.',
    '- "none": ordinary text chat, questions ABOUT images/AI models/design theory, coding (HTML/CSS/SVG/JS/Python), or creating documents (DOCX/PDF/PPTX/XLSX).',
    '',
    'Clear Russian/English examples:',
    '- "Нарисуй кота" -> "generate"',
    '- "Сгенерируй логотип кофейни" -> "generate"',
    '- "Перекрась его в синий цвет и добавь светящиеся детали" (when previous images exist) -> "edit"',
    '- "Измени фон на ночной" / "Добавь радугу" / "Сделай в стиле аниме" (when previous or attached image exists) -> "edit"',
    '- "Как работают модели генерации изображений?" -> "none"',
    '- "Чем отличается FLUX от Stable Diffusion?" -> "none"',
    '- "Создай Word документ про космос" -> "none"',
    '- "Какой цвет лучше подойдёт для логотипа кофейни?" -> "none"',
    '',
    'Important:',
    '- When previous generated images exist in this chat and the user gives an imperative visual edit command (перекрась, измени, поменяй, добавь, убери, сделай темнее/светлее/ярче, в стиле, recolor, change, add, remove), choose "edit" and set targetImageId to the matching previous image id.',
    '- Set "styleMode" to:',
    '  * "photo": for photos, portraits, people, animals, cars, nature, interiors, food, street scenes, product photography, or any realistic scene (DEFAULT if style is not explicitly artistic/logo).',
    '  * "logo": for logos, emblems, app icons, brand marks.',
    '  * "artistic": ONLY when the user explicitly requests anime, cartoon, watercolor, oil painting, sketch, comic, vector, pixel art, or 3D render.',
    '- For "promptEn": concise 25–55 word English prompt:',
    '  * When styleMode is "photo", describe a real unedited everyday photograph: concrete subject, natural unposed look, real textures and lighting. NEVER use buzzwords like "hyperrealistic", "8k", "masterpiece", "cinematic", "octane render", or "unreal engine".',
    '  * When styleMode is "logo" or "artistic", cleanly describe the exact requested visual style.',
    '  * For "edit", preserve the exact subject, face, clothing, pose, and framing of the previous image and clearly describe only the requested change.',
    '- For "summaryRu": short natural Russian title (2–6 words).',
    '- For "replyRu": 1 short, natural Russian sentence introducing the result.',
    '- For "aspectRatio": one of "1:1", "16:9", "9:16", "4:3", "3:4".',
    '- Respond ONLY with a valid JSON object matching:',
    '{"intent":"none"|"generate"|"edit","styleMode":"photo"|"artistic"|"logo","promptEn":"...","summaryRu":"...","replyRu":"...","aspectRatio":"1:1","targetImageId":null|"gi_..."}',
  ].join('\n');

  const user = [
    recentHistory ? `Recent conversation:\n${recentHistory}` : '',
    `Previous generated images in this chat:\n${prevImgSummary}`,
    `User attached an image in THIS message: ${hasAttachedImage ? 'YES' : 'NO'}`,
    `Latest user message:\n"${userText.slice(0, 1200)}"`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}

export async function detectImageIntent(params: {
  ai: GoogleGenAI;
  userText: string;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  previousImages: PreviousImageRef[];
  hasAttachedImage: boolean;
  signal?: AbortSignal;
}): Promise<DetectedImageIntent | null> {
  if (
    !mightBeImageRequest(
      params.userText,
      params.previousImages.length > 0,
      params.hasAttachedImage,
    )
  ) {
    return null;
  }

  const { system, user } = buildClassifierPrompt(
    params.userText,
    params.historyMessages,
    params.previousImages,
    params.hasAttachedImage,
  );

  const isExplicit = isExplicitImageGenerationCommand(params.userText);

  // 1) Try connected Groq API first when configured
  const groq = getGroqConfig();
  if (groq.configured) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const onParentAbort = () => controller.abort();
      params.signal?.addEventListener('abort', onParentAbort, { once: true });

      try {
        const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${groq.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: groq.model,
            temperature: 0,
            max_tokens: 360,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
          }),
          signal: controller.signal,
        });

        if (resp.ok) {
          const data = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = data.choices?.[0]?.message?.content || '';
          const parsed = parseClassifierJson(
            text,
            params.userText,
            params.previousImages,
            params.hasAttachedImage,
            'groq',
          );
          if (parsed) {
            return parsed;
          }
          // Only trust intent:"none" from Groq when the message is NOT an unmistakable explicit command
          if (!isExplicit) {
            try {
              const rawJson = JSON.parse(text.trim()) as { intent?: unknown };
              if (typeof rawJson?.intent === 'string' && rawJson.intent.trim().toLowerCase() === 'none') {
                return null;
              }
            } catch {
              // Invalid/truncated JSON — fall through to Gemini fast classifier
            }
          }
        }
      } finally {
        clearTimeout(timeout);
        params.signal?.removeEventListener('abort', onParentAbort);
      }
    } catch {
      if (params.signal?.aborted) return null;
      // Fall through cleanly to Gemini fast classifier
    }
  }

  // 2) Seamless fast Gemini classifier fallback when Groq isn't configured, failed, or missed an explicit command
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2800);
    const onParentAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const response = await params.ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: [{ role: 'user', parts: [{ text: `${system}\n\n${user}` }] }],
        config: {
          temperature: 0,
          maxOutputTokens: 360,
          responseMimeType: 'application/json',
          abortSignal: controller.signal,
        },
      });
      const text = response.text || '';
      const parsedGemini = parseClassifierJson(
        text,
        params.userText,
        params.previousImages,
        params.hasAttachedImage,
        'gemini',
      );
      if (parsedGemini) {
        return parsedGemini;
      }
    } finally {
      clearTimeout(timeout);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  } catch {
    // Fall through to deterministic safety net for explicit commands
  }

  return isExplicit ? buildDeterministicImageIntent(params.userText) : null;
}

function getDimensionsForAspect(ratio: ImageAspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '4:3':
      return { width: 1152, height: 896 };
    case '3:4':
      return { width: 896, height: 1152 };
    default:
      return { width: 1024, height: 1024 };
  }
}

function friendlyCloudflareError(status: number, rawBody: string): ImageServiceError {
  const lower = rawBody.toLowerCase();
  if (status === 401 || status === 403) {
    return new ImageServiceError(
      'CF_AUTH_ERROR',
      'Не удалось авторизоваться в сервисе генерации изображений. Проверьте правильность ключей Cloudflare Workers AI на сервере.',
    );
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    return new ImageServiceError(
      'CF_RATE_LIMIT',
      'Дневной бесплатный лимит Cloudflare Workers AI (10 000 нейронов) на сегодня исчерпан — он обновится в 00:00 UTC (03:00 МСК). Чтобы создавать фото прямо сейчас, повысьте тариф Workers AI или замените ключи Cloudflare в настройках.',
    );
  }
  if (
    lower.includes('nsfw') ||
    lower.includes('safety') ||
    lower.includes('blocked') ||
    lower.includes('inappropriate') ||
    lower.includes('policy')
  ) {
    return new ImageServiceError(
      'CF_SAFETY',
      'Не удалось создать такое изображение из-за ограничений безопасности. Попробуйте переформулировать запрос.',
    );
  }
  if (status === 408 || status === 504 || lower.includes('timeout')) {
    return new ImageServiceError(
      'CF_TIMEOUT',
      'Генерация изображения заняла слишком много времени. Попробуйте ещё раз или немного упростите описание.',
    );
  }
  return new ImageServiceError(
    'CF_FAILED',
    'Не удалось создать изображение прямо сейчас. Попробуйте ещё раз через несколько секунд.',
  );
}

async function runCloudflareModel(params: {
  accountId: string;
  apiToken: string;
  model: string;
  body?: Record<string, unknown>;
  formData?: FormData;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' }> {
  if (!SAFE_CF_ACCOUNT_REGEX.test(params.accountId) || !SAFE_CF_MODEL_REGEX.test(params.model)) {
    throw new ImageServiceError(
      'CF_CONFIG_INVALID',
      'Некорректная конфигурация модели генерации изображений на сервере.',
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${params.accountId}/ai/run/${params.model}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 40_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${params.apiToken}`,
    };
    let fetchBody: BodyInit;
    if (params.formData) {
      fetchBody = params.formData;
    } else {
      headers['Content-Type'] = 'application/json';
      fetchBody = JSON.stringify(params.body ?? {});
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: fetchBody,
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      let errCode = '';
      try {
        const parsedErr = JSON.parse(errText) as { errors?: Array<{ code?: unknown }> };
        if (parsedErr.errors?.[0]?.code !== undefined) {
          errCode = ` code=${String(parsedErr.errors[0].code).replace(/[^0-9a-z_-]/gi, '').slice(0, 16)}`;
        }
      } catch {
        // ignore non-JSON error body
      }
      console.warn(`[cf-image] model=${params.model} status=${resp.status}${errCode}`);
      throw friendlyCloudflareError(resp.status, errText);
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const data = (await resp.json()) as {
        success?: boolean;
        result?: { image?: string };
        errors?: Array<{ message?: string }>;
      };
      if (data.success === false || !data.result?.image || typeof data.result.image !== 'string') {
        const msg = data.errors?.[0]?.message || '';
        throw friendlyCloudflareError(resp.status, msg);
      }
      const b64 = data.result.image.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
      const buffer = Buffer.from(b64, 'base64');
      const mimeType = detectImageMimeFromBytes(buffer);
      if (!mimeType) {
        throw new ImageServiceError(
          'CF_INVALID_IMAGE',
          'Модель вернула некорректный формат изображения. Попробуйте повторить запрос.',
        );
      }
      return { buffer, mimeType };
    }

    const arrayBuf = await resp.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const mimeType = detectImageMimeFromBytes(buffer);
    if (!mimeType) {
      throw new ImageServiceError(
        'CF_INVALID_IMAGE',
        'Не удалось прочитать полученное изображение. Попробуйте повторить запрос.',
      );
    }
    return { buffer, mimeType };
  } catch (err: unknown) {
    if (err instanceof ImageServiceError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ImageServiceError(
        'CF_TIMEOUT',
        'Генерация изображения заняла слишком много времени. Попробуйте ещё раз.',
      );
    }
    throw new ImageServiceError(
      'CF_NETWORK',
      'Не удалось связаться с сервисом генерации изображений. Проверьте соединение и попробуйте снова.',
    );
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function generateOrEditImage(params: {
  intent: DetectedImageIntent;
  previousImages: PreviousImageRef[];
  attachedImageBuffer?: Buffer | null;
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey: string | null;
  signal?: AbortSignal;
  onStatus?: (stage: 'generating' | 'editing', label: string) => void;
}): Promise<{ image: GeneratedImageMetadata; replyText: string }> {
  const cf = getCloudflareImageConfig();
  if (!cf.configured) {
    throw new ImageServiceError(
      'CF_NOT_CONFIGURED',
      'На этом сервере ещё не видны ключи Cloudflare Workers AI (CLOUDFLARE_ACCOUNT_ID и CLOUDFLARE_API_TOKEN). Проверьте их в Secrets и обновите опубликованную версию приложения (Publish), если вы открыли публичную ссылку.',
    );
  }

  let sourceBuffer: Buffer | null = null;
  let parentImageId: string | undefined;
  let parentPrompt = '';
  let parentDims: { width: number; height: number } | null = null;

  if (params.intent.intent === 'edit') {
    params.onStatus?.('editing', 'Редактирую изображение…');
    if (params.attachedImageBuffer && params.attachedImageBuffer.length > 0) {
      sourceBuffer = params.attachedImageBuffer;
    } else if (params.intent.targetImageId && isValidGeneratedImageId(params.intent.targetImageId)) {
      const ref = params.previousImages.find((p) => p.id === params.intent.targetImageId);
      const meta = loadGeneratedImageMeta(params.intent.targetImageId);
      if (
        meta &&
        canAccessGeneratedImage(meta, {
          token: ref?.downloadToken ?? null,
          verifiedUid: params.ownerUid,
          visitorSid: params.visitorSid,
        })
      ) {
        sourceBuffer = loadGeneratedImageBuffer(meta);
        parentImageId = meta.id;
        parentPrompt = meta.prompt;
        if (meta.width >= 256 && meta.height >= 256) {
          parentDims = {
            width: Math.min(1280, Math.max(512, Math.round(meta.width / 16) * 16)),
            height: Math.min(1280, Math.max(512, Math.round(meta.height / 16) * 16)),
          };
        }
      }
    }
  } else {
    params.onStatus?.('generating', 'Создаю изображение…');
  }

  const dims = parentDims ?? getDimensionsForAspect(params.intent.aspectRatio);
  const basePrompt =
    params.intent.intent === 'edit' &&
    parentPrompt &&
    !params.intent.promptEn.toLowerCase().includes(parentPrompt.slice(0, 24).toLowerCase())
      ? `${parentPrompt}. Modification: ${params.intent.promptEn}`
      : params.intent.promptEn;
  const enhancedPrompt = enhancePromptForPhotorealism(
    basePrompt,
    params.intent.styleMode,
    params.intent.aspectRatio,
  );

  let result: { buffer: Buffer; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' } | null = null;
  let usedModel = cf.model;
  let lastErr: ImageServiceError | null = null;

  const buildModelOrder = (): string[] => {
    const ordered: string[] = [];
    if (params.intent.intent === 'edit' && sourceBuffer) {
      // Reference-image edits require flux-2 models first
      ordered.push(cf.editModel, '@cf/black-forest-labs/flux-2-klein-9b');
    } else if (params.intent.styleMode === 'logo' && !process.env.CLOUDFLARE_IMAGE_MODEL) {
      // Logos with crisp text shine on Phoenix 1.0 first when default model is active
      ordered.push('@cf/leonardo/phoenix-1.0', cf.model);
    } else {
      ordered.push(cf.model);
    }
    for (const fb of FALLBACK_CF_IMAGE_MODELS) {
      if (!ordered.includes(fb)) ordered.push(fb);
    }
    return ordered;
  };

  const invokeCandidate = async (
    candidateModel: string,
    cred: CloudflareAccountCred,
  ) => {
    const lowerModel = candidateModel.toLowerCase();
    if (lowerModel.includes('flux-2-dev') || lowerModel.includes('flux-2-klein')) {
      const form = new FormData();
      form.append('prompt', enhancedPrompt);
      if (lowerModel.includes('flux-2-dev')) {
        form.append('steps', '10');
      }
      form.append('width', String(dims.width));
      form.append('height', String(dims.height));
      if (
        params.intent.intent === 'edit' &&
        sourceBuffer &&
        sourceBuffer.length <= 4 * 1024 * 1024
      ) {
        const refMime =
          sourceBuffer[0] === 0x89 && sourceBuffer[1] === 0x50 ? 'image/png' : 'image/jpeg';
        form.append(
          'input_image_0',
          new Blob([new Uint8Array(sourceBuffer)], { type: refMime }),
          refMime === 'image/png' ? 'reference.png' : 'reference.jpg',
        );
      }
      return runCloudflareModel({
        accountId: cred.accountId,
        apiToken: cred.apiToken,
        model: candidateModel,
        formData: form,
        timeoutMs: 48_000,
        signal: params.signal,
      });
    }
    if (lowerModel.includes('phoenix')) {
      return runCloudflareModel({
        accountId: cred.accountId,
        apiToken: cred.apiToken,
        model: candidateModel,
        body: {
          prompt: enhancedPrompt,
          width: dims.width,
          height: dims.height,
          num_steps: 12,
          guidance: params.intent.styleMode === 'photo' ? 3.2 : 4.2,
          ...(params.intent.styleMode === 'photo'
            ? { negative_prompt: PHOTO_REALISM_NEGATIVE_PROMPT }
            : {}),
        },
        timeoutMs: 38_000,
        signal: params.signal,
      });
    }
    if (lowerModel.includes('flux')) {
      return runCloudflareModel({
        accountId: cred.accountId,
        apiToken: cred.apiToken,
        model: candidateModel,
        body: {
          prompt: enhancedPrompt,
          steps: 4,
        },
        timeoutMs: 30_000,
        signal: params.signal,
      });
    }
    if (lowerModel.includes('dreamshaper')) {
      return runCloudflareModel({
        accountId: cred.accountId,
        apiToken: cred.apiToken,
        model: candidateModel,
        body: {
          prompt: enhancedPrompt,
          width: Math.min(dims.width, 1024),
          height: Math.min(dims.height, 1024),
          num_steps: 6,
          ...(params.intent.styleMode === 'photo'
            ? { negative_prompt: PHOTO_REALISM_NEGATIVE_PROMPT }
            : {}),
        },
        timeoutMs: 28_000,
        signal: params.signal,
      });
    }
    return runCloudflareModel({
      accountId: cred.accountId,
      apiToken: cred.apiToken,
      model: candidateModel,
      body: {
        prompt: enhancedPrompt,
        width: dims.width,
        height: dims.height,
        num_steps: candidateModel.includes('lightning') ? 4 : 12,
        ...(params.intent.styleMode === 'photo'
          ? { negative_prompt: PHOTO_REALISM_NEGATIVE_PROMPT }
          : {}),
      },
      timeoutMs: 30_000,
      signal: params.signal,
    });
  };

  const waitBriefly = (ms: number) =>
    new Promise<void>((resolve) => {
      if (params.signal?.aborted) {
        resolve();
        return;
      }
      const t = setTimeout(resolve, ms);
      params.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
    });

  const accountPool = getCloudflareAccountPool();
  const candidates = buildModelOrder();
  const nowMs = Date.now();
  let sawRateLimit = false;
  let sawAuthError = false;
  outerLoop: for (let acctIdx = 0; acctIdx < accountPool.length; acctIdx++) {
    const cred = accountPool[acctIdx];
    const cooldownUntil = cfAccountRateLimitCooldown.get(cred.accountId) ?? 0;
    if (cooldownUntil > nowMs) {
      sawRateLimit = true;
      continue;
    }
    let rateLimitsOnAccount = 0;
    for (let i = 0; i < candidates.length; i++) {
      const candidateModel = candidates[i];
      if (params.signal?.aborted) break outerLoop;
      try {
        result = await invokeCandidate(candidateModel, cred);
        usedModel = candidateModel;
        cfAccountRateLimitCooldown.delete(cred.accountId);
        break outerLoop;
      } catch (err) {
        lastErr = err instanceof ImageServiceError ? err : null;
        if (lastErr?.code === 'CF_SAFETY') {
          throw lastErr;
        }
        if (lastErr?.code === 'CF_AUTH_ERROR') {
          sawAuthError = true;
          // Bad token/account — skip straight to next Cloudflare account in pool
          break;
        }
        if (lastErr?.code === 'CF_RATE_LIMIT') {
          sawRateLimit = true;
          rateLimitsOnAccount++;
          // On transient 429 for the primary model on the first account, retry once briefly
          if (acctIdx === 0 && i === 0 && !params.signal?.aborted) {
            await waitBriefly(450);
            if (!params.signal?.aborted) {
              try {
                result = await invokeCandidate(candidateModel, cred);
                usedModel = candidateModel;
                cfAccountRateLimitCooldown.delete(cred.accountId);
                break outerLoop;
              } catch (retryErr) {
                lastErr = retryErr instanceof ImageServiceError ? retryErr : lastErr;
                if (lastErr?.code === 'CF_SAFETY') throw lastErr;
                if (lastErr?.code === 'CF_RATE_LIMIT') {
                  sawRateLimit = true;
                  rateLimitsOnAccount++;
                }
              }
            }
          }
          // After 2 consecutive 429s on the same account, trip a 60s circuit breaker so follow-up calls stay fast
          if (rateLimitsOnAccount >= 2) {
            cfAccountRateLimitCooldown.set(cred.accountId, Date.now() + CF_QUOTA_COOLDOWN_MS);
            break;
          }
        }
      }
    }
  }

  if (!result) {
    if (sawRateLimit) {
      throw new ImageServiceError(
        'CF_RATE_LIMIT',
        'Дневной бесплатный лимит Cloudflare Workers AI (10 000 нейронов) на сегодня исчерпан — он обновится в 00:00 UTC (03:00 МСК). Чтобы создавать фото прямо сейчас, повысьте тариф Workers AI или замените ключи Cloudflare в настройках.',
      );
    }
    if (sawAuthError && !lastErr) {
      throw new ImageServiceError(
        'CF_AUTH_ERROR',
        'Не удалось авторизоваться в сервисе генерации изображений. Проверьте правильность ключей Cloudflare Workers AI на сервере.',
      );
    }
    throw (
      lastErr ??
      new ImageServiceError(
        'CF_FAILED',
        'Не удалось создать изображение прямо сейчас. Попробуйте ещё раз чуть позже.',
      )
    );
  }

  const saved = saveGeneratedImage({
    buffer: result.buffer,
    mimeType: result.mimeType,
    prompt: params.intent.promptEn,
    summary: params.intent.summaryRu,
    model: usedModel,
    ownerUid: params.ownerUid,
    visitorSid: params.visitorSid,
    conversationKey: params.conversationKey,
    isEdit: params.intent.intent === 'edit',
    parentImageId,
  });

  return {
    image: toPublicImageMetadata(saved),
    replyText: params.intent.replyRu,
  };
}
