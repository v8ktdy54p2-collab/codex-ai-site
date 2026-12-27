import type { GoogleGenAI } from '@google/genai';
import { buildFileByFormat } from './fileBuilders.ts';
import {
  canAccessGeneratedFile,
  loadGeneratedFileMeta,
  saveGeneratedFile,
  toPublicMetadata,
} from './fileStore.ts';
import type {
  CellInput,
  ChartKind,
  DocumentSpec,
  FileBlueprint,
  FileThemeId,
  GeneratedFileFormat,
  GeneratedFileMetadata,
  PresentationBulletStyle,
  PresentationCoverStyle,
  PresentationDesignStyle,
  PresentationFontStyle,
  PresentationSpec,
  RawFileSpec,
  SlideAnimationStyle,
  SlideTransitionStyle,
  SpreadsheetSpec,
  StoredGeneratedFileRecord,
  VisualMotif,
} from './fileTypes.ts';
import { FILE_FORMAT_META, isValidFormat } from './fileTypes.ts';
import {
  ALL_THEME_IDS,
  PRESENTATION_BULLET_STYLES,
  PRESENTATION_COVER_STYLES,
  PRESENTATION_DESIGN_STYLES,
  PRESENTATION_FONT_STYLES,
  PRESENTATION_STYLE_COUNT,
  getPresentationStylePreset,
  inferMotifFromText,
} from './fileVisuals.ts';

export interface PreviousFileRef {
  id: string;
  filename?: string;
  format?: string;
  title?: string;
  downloadToken?: string;
}

export interface DetectedFileIntent {
  mode: 'create' | 'edit' | 'convert';
  formats: GeneratedFileFormat[];
  targetFileId?: string;
  targetFile?: StoredGeneratedFileRecord;
}

const VALID_THEMES: FileThemeId[] = ALL_THEME_IDS;

const NON_BLUE_ROTATION_THEMES: FileThemeId[] = ALL_THEME_IDS.filter(
  (id) => !['ocean', 'midnight', 'corporate', 'royal'].includes(id),
);

const VALID_TRANSITION_STYLES: SlideTransitionStyle[] = [
  'smooth',
  'dynamic',
  'editorial',
  'energetic',
  'minimal',
];

const VALID_ANIMATION_STYLES: SlideAnimationStyle[] = ['cascade', 'subtle', 'zoom', 'slide'];

const VALID_FONT_STYLES: PresentationFontStyle[] = PRESENTATION_FONT_STYLES;

const VALID_DESIGN_STYLES: PresentationDesignStyle[] = PRESENTATION_DESIGN_STYLES;

const VALID_COVER_STYLES: PresentationCoverStyle[] = PRESENTATION_COVER_STYLES;

const VALID_BULLET_STYLES: PresentationBulletStyle[] = PRESENTATION_BULLET_STYLES;

const VALID_MOTIFS: VisualMotif[] = [
  'abstract',
  'space',
  'tech',
  'ai',
  'business',
  'finance',
  'nature',
  'education',
  'health',
  'rocket',
  'analytics',
];

const VALID_CHART_KINDS: ChartKind[] = ['bar', 'column', 'line', 'pie'];

function uWord(pattern: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`, 'iu');
}

function uPrefix(pattern: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${pattern})`, 'iu');
}

function extractMentionedFormats(lower: string): GeneratedFileFormat[] {
  const found: GeneratedFileFormat[] = [];
  const add = (fmt: GeneratedFileFormat) => {
    if (!found.includes(fmt)) found.push(fmt);
  };

  // Check PDF presentation explicitly before plain PDF
  const mentionsPresentation =
    /презентац|слайд|пич[- ]?дек|pitch[- ]?deck|deck|slides?/iu.test(lower);

  if (
    uPrefix('pdf[- ]?(?:презентац|слайд)|презентац\\p{L}*\\s+(?:в|как|формат\\p{L}*)\\s+(?:pdf|пдф)').test(lower) ||
    (mentionsPresentation && uWord('pdf|пдф').test(lower))
  ) {
    add('pdf_presentation');
  }
  if (uWord('pptx|ppt|powerpoint|пауэрпоинт|поверпоинт').test(lower)) {
    add('pptx');
  }
  if (uWord('xlsx|xls|excel|эксель|экселе|экселя').test(lower)) {
    add('xlsx');
  }
  if (uWord('csv').test(lower)) {
    add('csv');
  }
  if (uWord('ods|openoffice|libreoffice|calc').test(lower)) {
    add('ods');
  }
  if (uWord('docx|doc|word|ворд|ворде|вордовск\\p{L}*').test(lower)) {
    add('docx');
  }
  if (uWord('pdf|пдф').test(lower) && !found.includes('pdf_presentation')) {
    add('pdf');
  }
  if (uWord('rtf').test(lower)) {
    add('rtf');
  }
  if (uWord('markdown|\\.md|маркдаун').test(lower) || /(?:^|[\s"'«(])\.md(?![\p{L}\p{N}_])/iu.test(lower)) {
    add('md');
  }
  if (uPrefix('txt|текстов\\p{L}*\\s+файл|блокнот').test(lower)) {
    add('txt');
  }
  if (uPrefix('html|htm|веб[- ]?страниц|html[- ]?страниц|html[- ]?файл|html[- ]?документ').test(lower)) {
    add('html');
  }
  if (uWord('json').test(lower)) {
    add('json');
  }
  if (uWord('xml').test(lower)) {
    add('xml');
  }

  return found;
}

function resolveAccessiblePreviousFiles(
  refs: PreviousFileRef[] | undefined,
  access: { verifiedUid: string | null; visitorSid: string | null },
): StoredGeneratedFileRecord[] {
  if (!Array.isArray(refs) || refs.length === 0) return [];
  const valid: StoredGeneratedFileRecord[] = [];
  for (const ref of refs.slice(-10)) {
    if (!ref || typeof ref.id !== 'string') continue;
    const rec = loadGeneratedFileMeta(ref.id);
    if (!rec) continue;
    const allowed = canAccessGeneratedFile(rec, {
      token: typeof ref.downloadToken === 'string' ? ref.downloadToken : null,
      verifiedUid: access.verifiedUid,
      visitorSid: access.visitorSid,
    });
    if (allowed) valid.push(rec);
  }
  return valid;
}

export function detectFileIntent(
  userText: string,
  previousRefs: PreviousFileRef[] | undefined,
  access: { verifiedUid: string | null; visitorSid: string | null },
): DetectedFileIntent | null {
  const text = (userText || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // Ignore purely informational/explanatory questions about formats
  const isPureExplanation =
    /^(?:что такое|чем отличается|какая разница|объясни(?:те)?(?: мне)?(?: про| что)?|расскажи(?:те)? про формат|зачем нужен|как открыть|можно ли открыть|какие бывают|перечисли форматы|какие форматы|какие файлы ты умеешь|what is|explain|difference between)(?![\p{L}\p{N}_])/iu.test(
      lower,
    );
  const hasStrongCreateVerb = uWord(
    'создай(?:те)?|сделай(?:те)?|сгенерируй(?:те)?|подготовь(?:те)?|составь(?:те)?|оформи(?:те)?|сохрани(?:те)?|экспортируй(?:те)?|выгрузи(?:те)?|переделай(?:те)?|сконвертируй(?:те)?|преобразуй(?:те)?|сверстай(?:те)?|напиши(?:те)?\\s+файл|дай(?:те)?\\s+файл|прикрепи(?:те)?\\s+файл|пришли(?:те)?\\s+файл|сформируй(?:те)?|create|generate|make|build|export|convert|save\\s+as',
  ).test(lower);
  const hasEditVerb = uWord(
    'измени(?:те)?|отредактируй(?:те)?|редактируй|обнови(?:те)?|дополни(?:те)?|добавь(?:те)?|удали(?:те)?|убери(?:те)?|поменяй(?:те)?|исправь(?:те)?|перепиши(?:те)?|перекрась(?:те)?|переименуй(?:те)?|смени(?:те)?\\s+тему|замени(?:те)?|улучши(?:те)?|увеличь(?:те)?|сократи(?:те)?|edit|update|modify|change|add\\s+to|remove\\s+from|fix',
  ).test(lower);

  if (isPureExplanation && !hasStrongCreateVerb) {
    return null;
  }

  const accessiblePrev = resolveAccessiblePreviousFiles(previousRefs, access);
  const latestPrev = accessiblePrev.length > 0 ? accessiblePrev[accessiblePrev.length - 1] : undefined;

  // Match explicit mention of a previous filename or title for editing
  let matchedPrev = latestPrev;
  if (accessiblePrev.length > 1) {
    for (let i = accessiblePrev.length - 1; i >= 0; i--) {
      const f = accessiblePrev[i];
      const fNameLower = f.filename.toLowerCase();
      const baseLower = fNameLower.replace(/\.[^.]+$/, '');
      const titleLower = f.title.toLowerCase();
      if (
        (fNameLower.length >= 4 && lower.includes(fNameLower)) ||
        (baseLower.length >= 4 && lower.includes(baseLower)) ||
        (titleLower.length >= 4 && lower.includes(titleLower))
      ) {
        matchedPrev = f;
        break;
      }
      if (
        (/презентац|слайд|pptx/i.test(lower) && (f.format === 'pptx' || f.format === 'pdf_presentation')) ||
        (/таблиц|xlsx|excel|csv|ods/i.test(lower) && (f.format === 'xlsx' || f.format === 'csv' || f.format === 'ods')) ||
        (/документ|отчёт|отчет|docx|word|pdf|rtf|md|txt/i.test(lower) &&
          ['docx', 'pdf', 'rtf', 'md', 'txt'].includes(f.format))
      ) {
        matchedPrev = f;
        break;
      }
    }
  }

  const mentionedFormats = extractMentionedFormats(lower);

  // Check if user wants to edit the previous file
  const referencesExistingFile = uPrefix(
    'эт(?:у|о|ой|от|ом)|текущ\\p{L}*|предыдущ\\p{L}*|созданн\\p{L}*|готов\\p{L}*|прошл\\p{L}*|файл\\p{L}*|слайд\\p{L}*|презентац\\p{L}*|таблиц\\p{L}*|документ\\p{L}*|график\\p{L}*|формул\\p{L}*|строк\\p{L}*|столб\\p{L}*|колонк\\p{L}*|заголов\\p{L}*|тему|дизайн|цвет|раздел\\p{L}*|пункт\\p{L}*|лист\\p{L}*|страниц\\p{L}*',
  ).test(lower);

  // Explicit format conversion of the existing file
  if (
    matchedPrev &&
    mentionedFormats.length > 0 &&
    !mentionedFormats.includes(matchedPrev.format) &&
    uPrefix(
      'сохрани|экспортируй|переделай|сконвертируй|преобразуй|выгрузи|переведи|в\\s+формате|как\\s+(?:pdf|docx|pptx|xlsx|csv|ods|html|json|xml|txt|rtf|md)|в\\s+(?:pdf|docx|pptx|xlsx|csv|ods|html|json|xml|txt|rtf|md)|convert|export',
    ).test(lower) &&
    uPrefix(
      'эт(?:у|о|ой|от|ом)|предыдущ|него|неё|нее|его|её|ее|тот\\s+же|такой\\s+же|этот\\s+файл|эту\\s+презентац|эту\\s+таблиц|этот\\s+документ',
    ).test(lower)
  ) {
    return {
      mode: 'convert',
      formats: mentionedFormats.slice(0, 3),
      targetFileId: matchedPrev.id,
      targetFile: matchedPrev,
    };
  }

  // Editing an existing generated file
  if (
    matchedPrev &&
    hasEditVerb &&
    referencesExistingFile &&
    !uPrefix('создай\\s+нов|сделай\\s+нов|с\\s+нуля|ещё\\s+один\\s+файл|еще\\s+один\\s+файл').test(lower)
  ) {
    const outFormats =
      mentionedFormats.length > 0 &&
      (mentionedFormats.includes(matchedPrev.format) ||
        uPrefix('и\\s+сохрани|в\\s+формате|переделай\\s+в|и\\s+pdf|и\\s+csv').test(lower))
        ? Array.from(new Set([matchedPrev.format, ...mentionedFormats])).slice(0, 3)
        : [matchedPrev.format];
    return {
      mode: 'edit',
      formats: outFormats,
      targetFileId: matchedPrev.id,
      targetFile: matchedPrev,
    };
  }

  // Explicit creation intent with explicit format(s)
  if (mentionedFormats.length > 0) {
    const wantsFileAction =
      hasStrongCreateVerb ||
      uWord('нужн[аоы]|хочу|сделай|можешь\\s+сделать|подготовь|напиши|прикрепи|дай').test(lower) ||
      /\.(?:docx|pdf|txt|rtf|md|pptx|xlsx|csv|ods|html|json|xml)(?![\p{L}\p{N}_])/iu.test(lower);
    if (wantsFileAction) {
      return {
        mode: 'create',
        formats: mentionedFormats.slice(0, 3),
      };
    }
  }

  // Artifact-based creation without naming exact extension -> pick best real file format!
  if (hasStrongCreateVerb) {
    if (uPrefix('презентац\\p{L}*|слайд[- ]?шоу|слайды|пич[- ]?дек|pitch[- ]?deck').test(lower)) {
      return { mode: 'create', formats: ['pptx'] };
    }
    if (
      uPrefix(
        'таблиц\\p{L}*|смет[уаы]|бюджет|прайс[- ]?лист|ведомост\\p{L}*|расписани\\p{L}*\\s+в\\s+табл|трекер|финансов\\p{L}*\\s+модел|калькулятор',
      ).test(lower)
    ) {
      return { mode: 'create', formats: ['xlsx'] };
    }
    if (
      uPrefix(
        'отчёт\\p{L}*|отчет\\p{L}*|инструкци\\p{L}*|руководств\\p{L}*|методичк\\p{L}*|учебн\\p{L}*\\s+материал\\p{L}*|конспект\\p{L}*|реферат\\p{L}*|договор\\p{L}*|резюме|коммерческ\\p{L}*\\s+предложени\\p{L}*|чек[- ]?лист\\p{L}*|документ\\p{L}*|бриф|тз|техническ\\p{L}*\\s+задани\\p{L}*|регламент\\p{L}*',
      ).test(lower)
    ) {
      if (
        uPrefix(
          'файл|документ|скачать|прикрепи|оформи|отчёт|отчет|реферат|договор|резюме|коммерческ\\p{L}*\\s+предложени\\p{L}*|методичк\\p{L}*|учебн\\p{L}*\\s+материал\\p{L}*|тз',
        ).test(lower)
      ) {
        return { mode: 'create', formats: ['docx'] };
      }
    }
    if (uWord('файл|фаил').test(lower)) {
      return { mode: 'create', formats: ['docx'] };
    }
    if (
      uPrefix('план\\p{L}*').test(lower) &&
      uPrefix('файл|документ|оформи|скачать|подготовь|сделай|создай').test(lower) &&
      uPrefix('проект|запуск|маркетинг|обучени|трениров|работ|развити|питани|месяц|квартал|год').test(lower)
    ) {
      if (uPrefix('файл|документ|скачать|оформи|отчёт|отчет|pptx|pdf|docx|xlsx|word|ворд').test(lower)) {
        return { mode: 'create', formats: ['docx'] };
      }
    }
  }

  return null;
}

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Strip markdown code fences if present
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      const parsed = JSON.parse(unfenced) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      const start = unfenced.indexOf('{');
      const end = unfenced.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          const parsed = JSON.parse(unfenced.slice(start, end + 1)) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function hashThemeSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function extractExplicitStyleId(text: string): number | undefined {
  const m = /(?:стиль|style)\s*#?\s*(\d{1,4})/iu.exec(text || '');
  if (!m) return undefined;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 1) return undefined;
  return Math.max(1, Math.min(PRESENTATION_STYLE_COUNT, Math.round(num)));
}

function inferExplicitThemeFromText(text: string): FileThemeId | null {
  const lower = (text || '').toLowerCase();
  if (/кориц|cinnamon/.test(lower)) return 'cinnamon';
  if (/ржав|rust/.test(lower)) return 'rust';
  if (/песоч|песок|дюна|беж|\bsand\b|beige/.test(lower)) return 'sand';
  if (/эспрессо|латте|кофейн|кофе|espresso|coffee/.test(lower)) return 'espresso';
  if (/красн\S*\s+дерев|махагон|mahogany/.test(lower)) return 'mahogany';
  if (/рубин|ruby/.test(lower)) return 'ruby';
  if (/пыльн\S*\s+роз|розовое?\s+дерев|rosewood/.test(lower)) return 'rosewood';
  if (/бордо|вишн|винн|burgundy|merlot/.test(lower)) return 'burgundy';
  if (/алый|алы[йе]|красн(?:ая|ый|ое|ые|ой|ом|ым|ую|ых)|crimson|\bred\b/.test(lower)) return 'crimson';
  if (/терракот|глинян|кирпич|охр|terracotta/.test(lower)) return 'terracotta';
  if (/пудр|нежно-?роз|blush/.test(lower)) return 'blush';
  if (/фукси|маджент|малин|fuchsia|magenta/.test(lower)) return 'fuchsia';
  if (/корал|розов|coral|pink/.test(lower)) return 'coral';
  if (/абрикос|персик|apricot|peach/.test(lower)) return 'apricot';
  if (/оранж|закат|апельсин|мандарин|sunset|orange/.test(lower)) return 'sunset';
  if (/шафран|saffron/.test(lower)) return 'saffron';
  if (/медов|мёд|\bмед\b|honey/.test(lower)) return 'honey';
  if (/медн|медь|copper|bronze|бронз/.test(lower)) return 'copper';
  if (/жёлт|желт|янтар|горчич|amber|yellow/.test(lower)) return 'amber';
  if (/шампан|кремов|champagne/.test(lower)) return 'champagne';
  if (/золот|премиум|люкс|лакшер|роскош|gold|luxury/.test(lower)) return 'gold';
  if (/оливк|хаки|olive/.test(lower)) return 'olive';
  if (/хвойн|лесн|forest/.test(lower)) return 'forest';
  if (/мятн|мята|\bmint\b/.test(lower)) return 'mint';
  if (/матч|matcha/.test(lower)) return 'matcha';
  if (/нефрит|jade/.test(lower)) return 'jade';
  if (/шалф|пастельн\S*\s+зел|sage/.test(lower)) return 'sage';
  if (/зелен|зелён|изумруд|эколог|emerald|green/.test(lower)) return 'emerald';
  if (/лагун|lagoon/.test(lower)) return 'lagoon';
  if (/петрол|petrol/.test(lower)) return 'petrol';
  if (/бирюз|тиффани|аква|арктик|морск\S*\s+волн|teal|turquoise|arctic/.test(lower)) return 'arctic';
  if (/сливов|слива|plum/.test(lower)) return 'plum';
  if (/аметист|amethyst/.test(lower)) return 'amethyst';
  if (/орхиде|orchid/.test(lower)) return 'orchid';
  if (/ультрафиолет|фиолет|пурпур|violet|purple/.test(lower)) return 'violet';
  if (/лаванд|сирен|лилов|lavender/.test(lower)) return 'lavender';
  if (/индиго|королевск|royal|indigo/.test(lower)) return 'royal';
  if (/обсидиан|obsidian/.test(lower)) return 'obsidian';
  if (/графит|лайм|graphite/.test(lower)) return 'graphite';
  if (/чёрн|черн|тёмн|темн|неон|дарк|нуар|noir|dark\s*mode/.test(lower)) return 'noir';
  if (/миним|чб|ч\/б|монохром|черно-?бел|чёрно-?бел|бел(?:ая|ый|ое|ые)|minimal|monochrome/.test(lower)) return 'minimal';
  if (/син(?:яя|ий|ее|ие|ей|ем|им|юю|их)|голуб|небес|океан|\bblue\b|ocean/.test(lower)) {
    return /бизнес|корпорат|отчет|отчёт|corporate/.test(lower) ? 'corporate' : 'ocean';
  }
  return null;
}

function inferThemeFromContext(text: string, motif: VisualMotif): FileThemeId {
  const explicit = inferExplicitThemeFromText(text);
  if (explicit) return explicit;

  const lower = (text || '').toLowerCase();
  const seed = hashThemeSeed(`${motif}:${text}`);
  if (/кулинар|еда|кофе|ресторан|кафе|интерьер|архитект|керам|дизайн|путешеств|туризм/.test(lower)) {
    const picks: FileThemeId[] = ['terracotta', 'cinnamon', 'espresso', 'sand', 'apricot', 'rust'];
    return picks[seed % picks.length];
  }
  if (/мода|красот|бьюти|космет/.test(lower)) {
    const picks: FileThemeId[] = ['coral', 'blush', 'rosewood', 'fuchsia', 'orchid'];
    return picks[seed % picks.length];
  }
  if (/люкс|ювелир|премиум|истори|искусств|музей|вино|театр|литератур|классик/.test(lower)) {
    const picks: FileThemeId[] = ['gold', 'champagne', 'crimson', 'burgundy', 'ruby', 'mahogany'];
    return picks[seed % picks.length];
  }
  if (/психолог|медитац|сон|креатив|творчеств|музык|подкаст|бренд/.test(lower)) {
    const picks: FileThemeId[] = ['lavender', 'plum', 'amethyst', 'orchid', 'violet'];
    return picks[seed % picks.length];
  }
  if (/стартап|маркетинг|продаж|реклам|продвижен|smm|запуск/.test(lower)) {
    const picks: FileThemeId[] = ['coral', 'sunset', 'amber', 'saffron', 'fuchsia', 'honey'];
    return picks[seed % picks.length];
  }

  switch (motif) {
    case 'nature':
    case 'health':
      return (['emerald', 'sage', 'olive', 'forest', 'mint', 'matcha', 'jade', 'arctic'] as FileThemeId[])[seed % 8];
    case 'education':
      return (['amber', 'terracotta', 'sage', 'cinnamon', 'honey', 'sand', 'jade'] as FileThemeId[])[seed % 7];
    case 'finance':
    case 'analytics':
      return (['gold', 'emerald', 'amber', 'crimson', 'petrol', 'burgundy', 'copper'] as FileThemeId[])[seed % 7];
    case 'space':
    case 'ai':
    case 'tech':
      return (['noir', 'obsidian', 'graphite', 'violet', 'arctic', 'lagoon', 'amethyst', 'petrol'] as FileThemeId[])[seed % 8];
    case 'rocket':
      return (['coral', 'sunset', 'fuchsia', 'rust', 'noir', 'emerald', 'saffron'] as FileThemeId[])[seed % 7];
    case 'business':
      return (['amber', 'crimson', 'emerald', 'terracotta', 'mahogany', 'petrol', 'copper', 'champagne'] as FileThemeId[])[seed % 8];
    default:
      return NON_BLUE_ROTATION_THEMES[seed % NON_BLUE_ROTATION_THEMES.length];
  }
}

function normalizeTheme(raw: unknown, fallbackTheme: FileThemeId = 'terracotta'): FileThemeId {
  if (typeof raw === 'string' && VALID_THEMES.includes(raw as FileThemeId)) {
    return raw as FileThemeId;
  }
  return fallbackTheme;
}

function normalizeTransitionStyle(raw: unknown): SlideTransitionStyle | undefined {
  if (typeof raw === 'string' && VALID_TRANSITION_STYLES.includes(raw as SlideTransitionStyle)) {
    return raw as SlideTransitionStyle;
  }
  return undefined;
}

function normalizeAnimationStyle(raw: unknown): SlideAnimationStyle | undefined {
  if (typeof raw === 'string' && VALID_ANIMATION_STYLES.includes(raw as SlideAnimationStyle)) {
    return raw as SlideAnimationStyle;
  }
  return undefined;
}

function normalizeFontStyle(raw: unknown): PresentationFontStyle | undefined {
  if (typeof raw === 'string' && VALID_FONT_STYLES.includes(raw as PresentationFontStyle)) {
    return raw as PresentationFontStyle;
  }
  return undefined;
}

function normalizeDesignStyle(raw: unknown): PresentationDesignStyle | undefined {
  if (typeof raw === 'string' && VALID_DESIGN_STYLES.includes(raw as PresentationDesignStyle)) {
    return raw as PresentationDesignStyle;
  }
  return undefined;
}

function normalizeCoverStyle(raw: unknown): PresentationCoverStyle | undefined {
  if (typeof raw === 'string' && VALID_COVER_STYLES.includes(raw as PresentationCoverStyle)) {
    return raw as PresentationCoverStyle;
  }
  return undefined;
}

function normalizeBulletStyle(raw: unknown): PresentationBulletStyle | undefined {
  if (typeof raw === 'string' && VALID_BULLET_STYLES.includes(raw as PresentationBulletStyle)) {
    return raw as PresentationBulletStyle;
  }
  return undefined;
}

function normalizeMotif(raw: unknown, title: string): VisualMotif {
  if (typeof raw === 'string' && VALID_MOTIFS.includes(raw as VisualMotif)) {
    return raw as VisualMotif;
  }
  return inferMotifFromText(title);
}

function normalizeChartKind(raw: unknown): ChartKind {
  if (typeof raw === 'string' && VALID_CHART_KINDS.includes(raw as ChartKind)) {
    return raw as ChartKind;
  }
  return 'column';
}

function colLetterToIndex(letter: string): number {
  let idx = 0;
  const upper = letter.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function evaluateSimpleFormula(
  formula: string,
  allRowsByExcelRow: Map<number, CellInput[]>,
): number | undefined {
  const f = formula.trim().replace(/^=+/, '').toUpperCase();
  const rangeFn = /^(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(\s*\$?([A-Z]+)\$?(\d+)\s*:\s*\$?([A-Z]+)\$?(\d+)\s*\)$/.exec(
    f,
  );
  if (rangeFn) {
    const fn = rangeFn[1];
    const c1 = Math.min(200, Math.max(0, colLetterToIndex(rangeFn[2])));
    const r1 = Number(rangeFn[3]);
    const c2 = Math.min(200, Math.max(0, colLetterToIndex(rangeFn[4])));
    const r2 = Number(rangeFn[5]);
    if (!Number.isFinite(r1) || !Number.isFinite(r2)) return undefined;
    const minCol = Math.min(c1, c2);
    const maxCol = Math.max(c1, c2);
    const minRow = Math.max(1, Math.min(r1, r2));
    const maxRow = Math.min(10000, Math.max(r1, r2));
    const vals: number[] = [];
    let visited = 0;
    const MAX_VISITED_CELLS = 5000;
    for (let r = minRow; r <= maxRow && visited < MAX_VISITED_CELLS; r++) {
      const row = allRowsByExcelRow.get(r);
      if (!row) continue;
      const effectiveMaxCol = Math.min(maxCol, row.length - 1);
      for (let c = minCol; c <= effectiveMaxCol && visited < MAX_VISITED_CELLS; c++) {
        visited += 1;
        const cell = row[c];
        if (typeof cell === 'number' && Number.isFinite(cell)) vals.push(cell);
        else if (cell && typeof cell === 'object' && 'cached' in cell && typeof cell.cached === 'number') {
          vals.push(cell.cached);
        }
      }
    }
    if (fn === 'COUNT') return vals.length;
    if (vals.length === 0) return 0;
    if (fn === 'SUM') return Number(vals.reduce((a, b) => a + b, 0).toFixed(4));
    if (fn === 'AVERAGE' || fn === 'AVG') {
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4));
    }
    if (fn === 'MIN') return Math.min(...vals);
    if (fn === 'MAX') return Math.max(...vals);
  }

  const binOp = /^\$?([A-Z]+)\$?(\d+)\s*([+\-*/])\s*\$?([A-Z]+)\$?(\d+)$/.exec(f);
  if (binOp) {
    const getNum = (colL: string, rowNum: number): number | null => {
      const row = allRowsByExcelRow.get(rowNum);
      if (!row) return null;
      const cell = row[colLetterToIndex(colL)];
      if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
      if (cell && typeof cell === 'object' && 'cached' in cell && typeof cell.cached === 'number') {
        return cell.cached;
      }
      return null;
    };
    const a = getNum(binOp[1], Number(binOp[2]));
    const b = getNum(binOp[4], Number(binOp[5]));
    if (a !== null && b !== null) {
      if (binOp[3] === '+') return Number((a + b).toFixed(4));
      if (binOp[3] === '-') return Number((a - b).toFixed(4));
      if (binOp[3] === '*') return Number((a * b).toFixed(4));
      if (binOp[3] === '/' && b !== 0) return Number((a / b).toFixed(4));
    }
  }
  return undefined;
}

const UNSAFE_FORMULA_RE =
  /(?:\b(?:WEBSERVICE|HYPERLINK|IMPORTXML|IMPORTHTML|IMPORTDATA|IMPORTRANGE|IMPORTFEED|FILTERXML|RTD|CALL|REGISTER|REGISTER\.ID|EXEC|CMD|SHELL|DDE|DDEAUTO|SQL\.REQUEST|INFO|CELL)\s*\(|[|`]|(?:https?|ftp|file|javascript|data)\s*:)/i;

function isSafeSpreadsheetFormula(formula: string): boolean {
  const f = formula.trim();
  if (!f || f.length > 240) return false;
  if (UNSAFE_FORMULA_RE.test(f)) return false;
  return /^[A-Za-z0-9_$\s:.,;()+\-*/^%<>="'&!]+$/.test(f);
}

function normalizeCellInput(raw: unknown): CellInput {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'object' && 'formula' in (raw as Record<string, unknown>)) {
    const obj = raw as { formula?: unknown; cached?: unknown };
    const formula = String(obj.formula ?? '').trim().replace(/^=+/, '');
    if (!formula) return '';
    if (!isSafeSpreadsheetFormula(formula)) {
      return typeof obj.cached === 'number' || typeof obj.cached === 'string'
        ? obj.cached
        : '';
    }
    return {
      formula,
      ...(typeof obj.cached === 'number' || typeof obj.cached === 'string'
        ? { cached: obj.cached }
        : {}),
    };
  }
  const s = String(raw).trim();
  if (s.startsWith('=') && s.length > 1) {
    const inner = s.slice(1).trim();
    if (!isSafeSpreadsheetFormula(inner)) {
      return `'${s}`;
    }
    return { formula: inner };
  }
  return s;
}

function normalizeSpreadsheetBlueprint(raw: Record<string, unknown>, fallbackTitle: string): SpreadsheetSpec {
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallbackTitle;
  const subtitle = typeof raw.subtitle === 'string' && raw.subtitle.trim() ? raw.subtitle.trim() : undefined;
  const rawSheets = Array.isArray(raw.sheets) ? raw.sheets : [];

  const sheets = rawSheets.slice(0, 6).map((shRaw, sIdx) => {
    const sh = (shRaw && typeof shRaw === 'object' ? shRaw : {}) as Record<string, unknown>;
    const name = typeof sh.name === 'string' && sh.name.trim() ? sh.name.trim().slice(0, 31) : `Лист ${sIdx + 1}`;
    const rawCols = Array.isArray(sh.columns) ? sh.columns : [];
    const columns: SpreadsheetSpec['sheets'][number]['columns'] = (
      rawCols.length > 0 ? rawCols : [{ header: 'Параметр' }, { header: 'Значение' }]
    )
      .slice(0, 14)
      .map((c) => {
        if (typeof c === 'string') return { header: c };
        const obj = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        const fmt = typeof obj.format === 'string' ? obj.format : undefined;
        const validFormat: SpreadsheetSpec['sheets'][number]['columns'][number]['format'] =
          fmt === 'currency' ||
          fmt === 'percent' ||
          fmt === 'integer' ||
          fmt === 'decimal' ||
          fmt === 'date' ||
          fmt === 'text'
            ? fmt
            : undefined;
        return {
          header: String(obj.header || 'Колонка').slice(0, 60),
          width: typeof obj.width === 'number' ? obj.width : undefined,
          format: validFormat,
        };
      });

    const rawRows = Array.isArray(sh.rows) ? sh.rows : [];
    const rows: CellInput[][] = rawRows.slice(0, 200).map((r) => {
      if (!Array.isArray(r)) return columns.map(() => '');
      return columns.map((_, cIdx) => normalizeCellInput(r[cIdx]));
    });

    // Compute exact Excel row index mapping (matches buildXlsx & buildOds)
    const hasSub = Boolean((typeof sh.subtitle === 'string' && sh.subtitle.trim()) || subtitle);
    const headerRowExcel = hasSub ? 4 : 3;
    const firstDataRowExcel = headerRowExcel + 1;
    const rowMap = new Map<number, CellInput[]>();
    rows.forEach((row, idx) => rowMap.set(firstDataRowExcel + idx, row));

    // Populate cached values for formulas in data rows
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      for (let cIdx = 0; cIdx < rows[rIdx].length; cIdx++) {
        const cell = rows[rIdx][cIdx];
        if (cell && typeof cell === 'object' && 'formula' in cell && cell.cached === undefined) {
          const val = evaluateSimpleFormula(cell.formula, rowMap);
          if (val !== undefined) cell.cached = val;
        }
      }
    }

    // Ensure summary row with real SUM formulas if numeric columns exist
    let summaryRow: SpreadsheetSpec['sheets'][number]['summaryRow'] | undefined;
    if (sh.summaryRow && typeof sh.summaryRow === 'object') {
      const sr = sh.summaryRow as { label?: unknown; cells?: unknown };
      const rawCells = Array.isArray(sr.cells) ? sr.cells : [];
      const cells = columns.map((_, cIdx) => normalizeCellInput(rawCells[cIdx]));
      for (let cIdx = 0; cIdx < cells.length; cIdx++) {
        const cell = cells[cIdx];
        if (cell && typeof cell === 'object' && 'formula' in cell && cell.cached === undefined) {
          const val = evaluateSimpleFormula(cell.formula, rowMap);
          if (val !== undefined) cell.cached = val;
        }
      }
      summaryRow = {
        label: typeof sr.label === 'string' ? sr.label : 'Итого',
        cells,
      };
    } else if (rows.length >= 2) {
      const numericCols: number[] = [];
      for (let cIdx = 1; cIdx < columns.length; cIdx++) {
        const fmt = columns[cIdx].format;
        if (fmt === 'percent' || fmt === 'date' || fmt === 'text') continue;
        const numCount = rows.filter((r) => typeof r[cIdx] === 'number' || (r[cIdx] && typeof r[cIdx] === 'object' && 'formula' in (r[cIdx] as object))).length;
        if (numCount >= Math.max(2, Math.floor(rows.length * 0.6))) {
          numericCols.push(cIdx);
        }
      }
      if (numericCols.length > 0) {
        const lastDataRowExcel = firstDataRowExcel + rows.length - 1;
        const cells: CellInput[] = columns.map((_, cIdx) => {
          if (cIdx === 0) return 'Итого';
          if (numericCols.includes(cIdx)) {
            const colL = String.fromCharCode(65 + cIdx);
            const f = `SUM(${colL}${firstDataRowExcel}:${colL}${lastDataRowExcel})`;
            return { formula: f, cached: evaluateSimpleFormula(f, rowMap) };
          }
          return '';
        });
        summaryRow = { label: 'Итого', cells };
      }
    }

    // Charts
    const rawCharts = Array.isArray(sh.charts) ? sh.charts : [];
    const charts = rawCharts
      .slice(0, 3)
      .map((chRaw) => {
        if (!chRaw || typeof chRaw !== 'object') return null;
        const ch = chRaw as Record<string, unknown>;
        const catCol = typeof ch.categoryCol === 'number' ? Math.max(0, Math.min(columns.length - 1, Math.round(ch.categoryCol))) : 0;
        const valueCols = Array.isArray(ch.valueCols)
          ? ch.valueCols
              .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
              .map((v) => Math.max(0, Math.min(columns.length - 1, Math.round(v))))
              .filter((v) => v !== catCol)
          : [];
        if (valueCols.length === 0) return null;
        return {
          title: typeof ch.title === 'string' && ch.title.trim() ? ch.title.trim() : name,
          type: normalizeChartKind(ch.type),
          categoryCol: catCol,
          valueCols: valueCols.slice(0, 4),
        };
      })
      .filter((c): c is NonNullable<typeof c> => Boolean(c));

    // Auto-add a helpful native Excel chart if the sheet has numeric data and AI forgot one
    if (charts.length === 0 && rows.length >= 2 && columns.length >= 2) {
      const firstNumCol = columns.findIndex((c, idx) => {
        if (idx === 0) return false;
        return rows.filter((r) => typeof r[idx] === 'number').length >= 2;
      });
      if (firstNumCol > 0) {
        charts.push({
          title: `${columns[firstNumCol].header} — ${name}`,
          type: rows.length <= 6 && /дол|распред|бюджет|расход|структур/i.test(`${name} ${title}`) ? 'pie' : 'column',
          categoryCol: 0,
          valueCols: [firstNumCol],
        });
      }
    }

    return {
      name,
      title: typeof sh.title === 'string' && sh.title.trim() ? sh.title.trim() : undefined,
      subtitle: typeof sh.subtitle === 'string' && sh.subtitle.trim() ? sh.subtitle.trim() : undefined,
      columns,
      rows,
      summaryRow,
      freezeHeader: true,
      charts,
      notes: typeof sh.notes === 'string' && sh.notes.trim() ? sh.notes.trim() : undefined,
    };
  });

  if (sheets.length === 0) {
    sheets.push({
      name: 'Данные',
      title: undefined,
      subtitle: undefined,
      columns: [{ header: 'Параметр', format: 'text' }, { header: 'Значение', format: 'text' }],
      rows: [['Заголовок', title]],
      summaryRow: undefined,
      freezeHeader: true,
      charts: [],
      notes: undefined,
    });
  }

  return {
    kind: 'spreadsheet',
    title,
    subtitle,
    theme: normalizeTheme(raw.theme),
    currencySymbol: typeof raw.currencySymbol === 'string' ? raw.currencySymbol.slice(0, 5) : '₽',
    sheets,
  };
}

function normalizePresentationBlueprint(
  raw: Record<string, unknown>,
  fallbackTitle: string,
  userText = '',
): PresentationSpec {
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallbackTitle;
  const rawSlides = Array.isArray(raw.slides) ? raw.slides : [];
  const validLayouts = new Set([
    'title',
    'bullets',
    'two_column',
    'stats',
    'timeline',
    'table',
    'chart',
    'comparison',
    'quote',
    'closing',
  ]);
  const slides = rawSlides.slice(0, 20).map((slRaw, idx) => {
    const sl = (slRaw && typeof slRaw === 'object' ? slRaw : {}) as Record<string, unknown>;
    const rawLayout = typeof sl.layout === 'string' ? sl.layout : idx === 0 ? 'title' : 'bullets';
    const layout = (validLayouts.has(rawLayout) ? rawLayout : 'bullets') as PresentationSpec['slides'][number]['layout'];
    return {
      layout,
      title: typeof sl.title === 'string' && sl.title.trim() ? sl.title.trim() : `Слайд ${idx + 1}`,
      subtitle: typeof sl.subtitle === 'string' && sl.subtitle.trim() ? sl.subtitle.trim() : undefined,
      badge: typeof sl.badge === 'string' && sl.badge.trim() ? sl.badge.trim().slice(0, 32) : undefined,
      bullets: Array.isArray(sl.bullets) ? sl.bullets.map(String).filter(Boolean).slice(0, 8) : undefined,
      leftTitle: typeof sl.leftTitle === 'string' ? sl.leftTitle : undefined,
      leftBullets: Array.isArray(sl.leftBullets) ? sl.leftBullets.map(String).filter(Boolean).slice(0, 7) : undefined,
      rightTitle: typeof sl.rightTitle === 'string' ? sl.rightTitle : undefined,
      rightBullets: Array.isArray(sl.rightBullets) ? sl.rightBullets.map(String).filter(Boolean).slice(0, 7) : undefined,
      stats: Array.isArray(sl.stats)
        ? sl.stats
            .filter((s) => s && typeof s === 'object')
            .slice(0, 4)
            .map((s) => {
              const st = s as Record<string, unknown>;
              return {
                value: String(st.value ?? ''),
                label: String(st.label ?? ''),
                detail: typeof st.detail === 'string' ? st.detail : undefined,
              };
            })
        : undefined,
      timeline: Array.isArray(sl.timeline)
        ? sl.timeline
            .filter((t) => t && typeof t === 'object')
            .slice(0, 5)
            .map((t, i) => {
              const it = t as Record<string, unknown>;
              return {
                step: String(it.step ?? i + 1),
                title: String(it.title ?? ''),
                description: String(it.description ?? ''),
              };
            })
        : undefined,
      table:
        sl.table && typeof sl.table === 'object' && Array.isArray((sl.table as Record<string, unknown>).headers)
          ? {
              caption:
                typeof (sl.table as Record<string, unknown>).caption === 'string'
                  ? String((sl.table as Record<string, unknown>).caption)
                  : undefined,
              headers: ((sl.table as Record<string, unknown>).headers as unknown[]).map(String).slice(0, 8),
              rows: Array.isArray((sl.table as Record<string, unknown>).rows)
                ? ((sl.table as Record<string, unknown>).rows as unknown[])
                    .filter(Array.isArray)
                    .slice(0, 12)
                    .map((r) => (r as unknown[]).map((v) => (typeof v === 'number' ? v : String(v ?? ''))))
                : [],
              highlightLastRow: Boolean((sl.table as Record<string, unknown>).highlightLastRow),
            }
          : undefined,
      chart:
        sl.chart && typeof sl.chart === 'object'
          ? {
              title: String((sl.chart as Record<string, unknown>).title ?? sl.title ?? 'Диаграмма'),
              type: normalizeChartKind((sl.chart as Record<string, unknown>).type),
              labels: Array.isArray((sl.chart as Record<string, unknown>).labels)
                ? ((sl.chart as Record<string, unknown>).labels as unknown[]).map(String).slice(0, 12)
                : [],
              series: Array.isArray((sl.chart as Record<string, unknown>).series)
                ? ((sl.chart as Record<string, unknown>).series as unknown[])
                    .filter((sr) => sr && typeof sr === 'object')
                    .slice(0, 4)
                    .map((sr) => {
                      const sObj = sr as Record<string, unknown>;
                      return {
                        name: String(sObj.name ?? 'Серия'),
                        values: Array.isArray(sObj.values)
                          ? sObj.values.map((v) => Number(v) || 0).slice(0, 12)
                          : [],
                      };
                    })
                : [],
              unit:
                typeof (sl.chart as Record<string, unknown>).unit === 'string'
                  ? String((sl.chart as Record<string, unknown>).unit)
                  : undefined,
            }
          : undefined,
      quoteText: typeof sl.quoteText === 'string' ? sl.quoteText : undefined,
      quoteAuthor: typeof sl.quoteAuthor === 'string' ? sl.quoteAuthor : undefined,
      notes: typeof sl.notes === 'string' ? sl.notes : undefined,
      visualMotif: typeof sl.visualMotif === 'string' ? normalizeMotif(sl.visualMotif, title) : undefined,
      accentStyle: (sl.accentStyle === 'dark' ? 'dark' : sl.accentStyle === 'light' ? 'light' : undefined) as
        | 'dark'
        | 'light'
        | undefined,
    };
  });

  if (slides.length === 0) {
    slides.push({
      layout: 'title',
      title,
      subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : undefined,
      badge: 'Презентация',
      bullets: undefined,
      leftTitle: undefined,
      leftBullets: undefined,
      rightTitle: undefined,
      rightBullets: undefined,
      stats: undefined,
      timeline: undefined,
      table: undefined,
      chart: undefined,
      quoteText: undefined,
      quoteAuthor: undefined,
      notes: undefined,
      visualMotif: undefined,
      accentStyle: undefined,
    });
  }

  const subtitle = typeof raw.subtitle === 'string' ? raw.subtitle : undefined;
  const visualMotif = normalizeMotif(raw.visualMotif, `${title} ${subtitle ?? ''} ${userText}`);
  const explicitStyleId = extractExplicitStyleId(userText);
  const rawStyleId =
    typeof raw.styleId === 'number' && Number.isFinite(raw.styleId) && raw.styleId >= 1
      ? Math.max(1, Math.min(PRESENTATION_STYLE_COUNT, Math.round(raw.styleId)))
      : undefined;
  const styleId =
    explicitStyleId ??
    rawStyleId ??
    1 + (hashThemeSeed(`${userText}:${title}:${subtitle ?? ''}`) % PRESENTATION_STYLE_COUNT);
  const preset = getPresentationStylePreset(styleId);

  const explicitUserTheme = inferExplicitThemeFromText(userText);
  const rawTheme =
    typeof raw.theme === 'string' && VALID_THEMES.includes(raw.theme as FileThemeId)
      ? (raw.theme as FileThemeId)
      : undefined;
  const rawIsBlue = rawTheme ? ['ocean', 'midnight', 'corporate', 'royal'].includes(rawTheme) : false;
  const theme: FileThemeId = explicitUserTheme
    ? explicitUserTheme
    : explicitStyleId
      ? preset.themeId
      : rawTheme && !rawIsBlue
        ? rawTheme
        : preset.themeId;

  const rawHueShift =
    typeof raw.accentHueShift === 'number' && Number.isFinite(raw.accentHueShift)
      ? Math.max(-24, Math.min(24, Math.round(raw.accentHueShift)))
      : undefined;

  return {
    kind: 'presentation',
    title,
    subtitle,
    author: typeof raw.author === 'string' ? raw.author : 'Codex AI',
    date:
      typeof raw.date === 'string'
        ? raw.date
        : new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' }).format(new Date()),
    theme,
    visualMotif,
    styleId,
    designStyle: normalizeDesignStyle(raw.designStyle) ?? preset.designStyle,
    coverStyle: normalizeCoverStyle(raw.coverStyle) ?? preset.coverStyle,
    bulletStyle: normalizeBulletStyle(raw.bulletStyle) ?? preset.bulletStyle,
    accentHueShift: rawHueShift ?? (explicitUserTheme ? 0 : preset.hueShift),
    transitionStyle: normalizeTransitionStyle(raw.transitionStyle) ?? preset.transitionStyle,
    animationStyle: normalizeAnimationStyle(raw.animationStyle) ?? preset.animationStyle,
    fontStyle: normalizeFontStyle(raw.fontStyle) ?? preset.fontStyle,
    slides,
    footer: typeof raw.footer === 'string' ? raw.footer : title.slice(0, 60),
  };
}

function normalizeDocumentBlueprint(raw: Record<string, unknown>, fallbackTitle: string): DocumentSpec {
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallbackTitle;
  const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
  const sections = rawSections.slice(0, 25).map((sRaw, idx) => {
    const s = (sRaw && typeof sRaw === 'object' ? sRaw : {}) as Record<string, unknown>;
    return {
      heading: typeof s.heading === 'string' && s.heading.trim() ? s.heading.trim() : `Раздел ${idx + 1}`,
      level: (s.level === 2 || s.level === 3 ? s.level : 1) as 1 | 2 | 3,
      paragraphs: Array.isArray(s.paragraphs) ? s.paragraphs.map(String).filter(Boolean) : undefined,
      bullets: Array.isArray(s.bullets) ? s.bullets.map(String).filter(Boolean) : undefined,
      numberedList: Array.isArray(s.numberedList) ? s.numberedList.map(String).filter(Boolean) : undefined,
      checklist: Array.isArray(s.checklist)
        ? s.checklist
            .filter((c) => c && typeof c === 'object')
            .map((c) => ({
              text: String((c as Record<string, unknown>).text ?? ''),
              done: Boolean((c as Record<string, unknown>).done),
            }))
        : undefined,
      callout:
        s.callout && typeof s.callout === 'object'
          ? {
              title:
                typeof (s.callout as Record<string, unknown>).title === 'string'
                  ? String((s.callout as Record<string, unknown>).title)
                  : undefined,
              text: String((s.callout as Record<string, unknown>).text ?? ''),
              tone: (['info', 'tip', 'warning', 'success'].includes(
                String((s.callout as Record<string, unknown>).tone),
              )
                ? String((s.callout as Record<string, unknown>).tone)
                : 'info') as 'info' | 'tip' | 'warning' | 'success',
            }
          : undefined,
      quote:
        s.quote && typeof s.quote === 'object'
          ? {
              text: String((s.quote as Record<string, unknown>).text ?? ''),
              author:
                typeof (s.quote as Record<string, unknown>).author === 'string'
                  ? String((s.quote as Record<string, unknown>).author)
                  : undefined,
            }
          : undefined,
      codeBlock:
        s.codeBlock && typeof s.codeBlock === 'object'
          ? {
              language:
                typeof (s.codeBlock as Record<string, unknown>).language === 'string'
                  ? String((s.codeBlock as Record<string, unknown>).language)
                  : undefined,
              code: String((s.codeBlock as Record<string, unknown>).code ?? ''),
            }
          : undefined,
      table:
        s.table && typeof s.table === 'object' && Array.isArray((s.table as Record<string, unknown>).headers)
          ? {
              caption:
                typeof (s.table as Record<string, unknown>).caption === 'string'
                  ? String((s.table as Record<string, unknown>).caption)
                  : undefined,
              headers: ((s.table as Record<string, unknown>).headers as unknown[]).map(String).slice(0, 10),
              rows: Array.isArray((s.table as Record<string, unknown>).rows)
                ? ((s.table as Record<string, unknown>).rows as unknown[])
                    .filter(Array.isArray)
                    .slice(0, 60)
                    .map((r) => (r as unknown[]).map((v) => (typeof v === 'number' ? v : String(v ?? ''))))
                : [],
              highlightLastRow: Boolean((s.table as Record<string, unknown>).highlightLastRow),
            }
          : undefined,
      chart:
        s.chart && typeof s.chart === 'object'
          ? {
              title: String((s.chart as Record<string, unknown>).title ?? s.heading ?? 'Диаграмма'),
              type: normalizeChartKind((s.chart as Record<string, unknown>).type),
              labels: Array.isArray((s.chart as Record<string, unknown>).labels)
                ? ((s.chart as Record<string, unknown>).labels as unknown[]).map(String).slice(0, 12)
                : [],
              series: Array.isArray((s.chart as Record<string, unknown>).series)
                ? ((s.chart as Record<string, unknown>).series as unknown[])
                    .filter((sr) => sr && typeof sr === 'object')
                    .slice(0, 4)
                    .map((sr) => {
                      const sObj = sr as Record<string, unknown>;
                      return {
                        name: String(sObj.name ?? 'Серия'),
                        values: Array.isArray(sObj.values)
                          ? sObj.values.map((v) => Number(v) || 0).slice(0, 12)
                          : [],
                      };
                    })
                : [],
              unit:
                typeof (s.chart as Record<string, unknown>).unit === 'string'
                  ? String((s.chart as Record<string, unknown>).unit)
                  : undefined,
            }
          : undefined,
      pageBreakBefore: Boolean(s.pageBreakBefore),
    };
  });

  if (sections.length === 0) {
    sections.push({
      heading: title,
      level: 1,
      paragraphs: [typeof raw.subtitle === 'string' ? raw.subtitle : fallbackTitle],
      bullets: undefined,
      numberedList: undefined,
      checklist: undefined,
      callout: undefined,
      quote: undefined,
      codeBlock: undefined,
      table: undefined,
      chart: undefined,
      pageBreakBefore: false,
    });
  }

  return {
    kind: 'document',
    title,
    subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : undefined,
    author: typeof raw.author === 'string' ? raw.author : 'Codex AI',
    date:
      typeof raw.date === 'string'
        ? raw.date
        : new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' }).format(new Date()),
    theme: normalizeTheme(raw.theme),
    visualMotif: normalizeMotif(raw.visualMotif, `${title} ${String(raw.subtitle ?? '')}`),
    includeHeroImage: raw.includeHeroImage !== false,
    sections,
    footer: typeof raw.footer === 'string' ? raw.footer : 'Создано в Codex AI',
  };
}

function buildBlueprintPrompt(
  intent: DetectedFileIntent,
  primaryFormat: GeneratedFileFormat,
  userText: string,
  historyText: string,
): { system: string; prompt: string } {
  const category = FILE_FORMAT_META[primaryFormat].category;

  const themeListStr = ALL_THEME_IDS.join(' | ');
  let schemaGuide = '';
  if (category === 'presentation') {
    schemaGuide = `Верни СТРОГО валидный JSON-объект следующей структуры:
{
  "filename": "короткое_понятное_имя_на_русском_без_расширения",
  "summary": "1-2 предложения на русском: выбранный стиль/номер, палитра, макет обложки, шрифты и что внутри презентации",
  "blueprint": {
    "kind": "presentation",
    "title": "Сильный короткий заголовок презентации",
    "subtitle": "Ёмкий подзаголовок",
    "author": "Codex AI",
    "styleId": 1,
    "theme": "${themeListStr}",
    "designStyle": "editorial | modern_clean | bold_geometric | executive | minimalist | gradient_aurora | ribbon_classic | dark_studio",
    "coverStyle": "left_fade | split_right | editorial_bottom | centered_minimal | diagonal_sweep | corner_accent",
    "bulletStyle": "dot | bar | square | number | pill",
    "fontStyle": "modern | editorial | geometric | executive | classic | clean_sans | humanist | refined",
    "transitionStyle": "smooth | dynamic | editorial | energetic | minimal",
    "animationStyle": "cascade | subtle | zoom | slide",
    "visualMotif": "abstract | space | tech | ai | business | finance | nature | education | health | rocket | analytics",
    "slides": [
      { "layout": "title", "badge": "ПРЕЗЕНТАЦИЯ", "title": "...", "subtitle": "...", "notes": "Заметки докладчика" },
      { "layout": "bullets", "badge": "ОБЗОР", "title": "...", "bullets": ["Короткий тезис 10–14 слов"], "notes": "..." },
      { "layout": "stats", "badge": "ЦИФРЫ", "title": "...", "stats": [{ "value": "42%", "label": "Рост", "detail": "к прошлому году" }], "accentStyle": "light", "notes": "..." },
      { "layout": "two_column", "title": "...", "leftTitle": "...", "leftBullets": ["..."], "rightTitle": "...", "rightBullets": ["..."], "notes": "..." },
      { "layout": "timeline", "title": "...", "timeline": [{ "step": "1", "title": "Этап 1", "description": "Кратко" }], "notes": "..." },
      { "layout": "chart", "title": "...", "chart": { "title": "...", "type": "column | bar | line | pie", "labels": ["Q1","Q2","Q3","Q4"], "series": [{ "name": "Показатель", "values": [10,20,30,45] }], "unit": "" }, "notes": "..." },
      { "layout": "table", "title": "...", "table": { "headers": ["..."], "rows": [["..."]], "highlightLastRow": true }, "notes": "..." },
      { "layout": "quote", "title": "Ключевая мысль", "quoteText": "...", "quoteAuthor": "...", "accentStyle": "dark", "notes": "..." },
      { "layout": "closing", "badge": "ИТОГИ", "title": "Спасибо за внимание", "subtitle": "Основные выводы или контакт", "notes": "..." }
    ]
  }
}
Требования профессионального дизайна (1 200 уникальных стилей!):
- НЕ повторяй одни и те же синие темы (ocean/midnight/corporate/royal) или скучный чёрно-белый minimal! Если пользователь явно не назвал цвет, выбирай свежую, богатую палитру из 44 вариантов:
  • Тёплые/землистые/архитектура/еда: terracotta, cinnamon, rust, sand, espresso, mahogany
  • Красные/винные/люкс: crimson, ruby, rosewood, burgundy
  • Розовые/коралл/стартапы/креатив: coral, blush, fuchsia, sunset, apricot
  • Янтарные/медные/бизнес: amber, saffron, honey, copper, gold, champagne
  • Зелёные/экология/здоровье/наука: emerald, sage, olive, forest, mint, matcha, jade
  • Фиолетовые/бренд/психология/ИИ: lavender, plum, violet, amethyst, orchid
  • Бирюзовые/технологии: arctic, lagoon, petrol
  • Тёмные студии: noir, obsidian, graphite
- styleId: задай уникальное целое число от 1 до 1200 (если пользователь указал «стиль #N», используй именно N). Это комбинирует палитру с тонким сдвигом оттенка, дизайн-стиль, обложку, маркеры и шрифты.
- РАЗНООБРАЗИЕ МАКЕТОВ И ОФОРМЛЕНИЯ: выбирай разные designStyle (editorial, modern_clean, bold_geometric, executive, minimalist, gradient_aurora, ribbon_classic, dark_studio), coverStyle (left_fade, split_right, editorial_bottom, centered_minimal, diagonal_sweep, corner_accent), bulletStyle (dot, bar, square, number, pill) и fontStyle (8 шрифтовых пар с полной кириллицей).
- НЕ добавляй никаких тёмных наложенных квадратов или рамок — все градиенты и декоративные акценты встроены прямо в чистую графику слайда.
- СТРУКТУРА: создай 7–10 слайдов (если пользователь не указал другое число). Чередуй макеты и добавь 1 акцентный тёмный слайд ("accentStyle": "dark") для цитаты, ключевых цифр или контраста (кроме тем noir/obsidian/graphite/gold и стиля dark_studio, где все слайды уже тёмные).
- ЛАКОНИЧНОСТЬ: каждый пункт — 10–14 слов, не больше 5–6 пунктов на слайд. Обязательно добавляй реалистичные графики (chart), таблицы и заметки докладчика (notes). Пиши на русском языке.`;
  } else if (category === 'spreadsheet') {
    schemaGuide = `Верни СТРОГО валидный JSON-объект следующей структуры:
{
  "filename": "короткое_понятное_имя_на_русском_без_расширения",
  "summary": "1-2 предложения на русском: какие листы, формулы и графики созданы (или что изменено)",
  "blueprint": {
    "kind": "spreadsheet",
    "title": "Название таблицы",
    "subtitle": "Краткое описание",
    "theme": "${themeListStr}",
    "currencySymbol": "₽",
    "sheets": [
      {
        "name": "Название листа (до 28 симв.)",
        "columns": [
          { "header": "Категория", "width": 26, "format": "text" },
          { "header": "Количество", "width": 14, "format": "integer" },
          { "header": "Цена", "width": 16, "format": "currency" },
          { "header": "Сумма", "width": 18, "format": "currency" }
        ],
        "rows": [
          ["Позиция 1", 3, 1500, { "formula": "=B5*C5", "cached": 4500 }],
          ["Позиция 2", 5, 2200, { "formula": "=B6*C6", "cached": 11000 }]
        ],
        "summaryRow": {
          "label": "Итого",
          "cells": ["Итого", { "formula": "=SUM(B5:B6)" }, "", { "formula": "=SUM(D5:D6)" }]
        },
        "charts": [
          { "title": "Сравнение сумм", "type": "column | bar | line | pie", "categoryCol": 0, "valueCols": [3] }
        ],
        "notes": "Краткое пояснение к расчётам"
      }
    ]
  }
}
ВАЖНО про координаты формул:
- Строка 1 = title, строка 2 = subtitle (если задан), строка 3 = пустая строка-отступ, строка 4 = headers (если subtitle задан; иначе headers в строке 3!).
- Данные (rows[0]) ВСЕГДА начинаются со строки 5 (если subtitle указан — всегда указывай subtitle, тогда первая строка данных гарантированно 5!).
- Используй НАСТОЯЩИЕ формулы Excel на английском языке: SUM, AVERAGE, MIN, MAX, COUNT, IF, ROUND (например "=B5*C5", "=SUM(D5:D12)", "=D5/$D$13").
- Обязательно включай summaryRow с формулами Итого/Среднее и 1–2 нативных графика в charts!
- Все числа передавай как JSON-числа (не строки с ₽).`;
  } else if (primaryFormat === 'html' || primaryFormat === 'json' || primaryFormat === 'xml') {
    const langHint =
      primaryFormat === 'html'
        ? 'Полный валидный автономный HTML5-документ с аккуратным современным встроенным CSS (<!DOCTYPE html>...).'
        : primaryFormat === 'json'
          ? 'Валидный, логично структурированный JSON-текст.'
          : 'Корректный, хорошо отформатированный XML с декларацией <?xml version="1.0" encoding="UTF-8"?>.';
    schemaGuide = `Верни СТРОГО валидный JSON-объект следующей структуры:
{
  "filename": "короткое_имя_файла_без_расширения",
  "summary": "1-2 предложения на русском: что внутри файла (или что изменено)",
  "blueprint": {
    "kind": "raw",
    "title": "Название файла",
    "description": "Краткое описание",
    "content": "СТРОКА с полным содержимым файла: ${langHint}"
  }
}
Обязательно корректно экранируй кавычки и переносы строк внутри JSON-строки content.`;
  } else {
    schemaGuide = `Верни СТРОГО валидный JSON-объект следующей структуры:
{
  "filename": "короткое_понятное_имя_на_русском_без_расширения",
  "summary": "1-2 предложения на русском: что внутри документа (или что изменено)",
  "blueprint": {
    "kind": "document",
    "title": "Заголовок документа",
    "subtitle": "Подзаголовок",
    "author": "Codex AI",
    "theme": "${themeListStr}",
    "visualMotif": "abstract | space | tech | ai | business | finance | nature | education | health | rocket | analytics",
    "includeHeroImage": true,
    "sections": [
      {
        "heading": "Название раздела",
        "level": 1,
        "paragraphs": ["Абзац 1...", "Абзац 2..."],
        "bullets": ["Пункт списка..."],
        "numberedList": ["Шаг 1..."],
        "checklist": [{ "text": "Задача...", "done": false }],
        "callout": { "title": "Важно", "text": "...", "tone": "info | tip | warning | success" },
        "quote": { "text": "...", "author": "..." },
        "codeBlock": { "language": "ts", "code": "..." },
        "table": { "caption": "...", "headers": ["..."], "rows": [["..."]], "highlightLastRow": false },
        "chart": { "title": "...", "type": "column | bar | line | pie", "labels": ["..."], "series": [{ "name": "...", "values": [1,2,3] }], "unit": "" }
      }
    ],
    "footer": "Создано в Codex AI"
  }
}
Требования:
- Подготовь глубокий, содержательный, хорошо структурированный документ (отчёт, инструкцию, план или учебный материал) на 4–7 разделов.
- Используй таблицы, callout-блоки, чек-листы, нумерованные шаги и графики там, где они реально усиливают документ.
- Пиши на качественном русском языке (если пользователь не попросил другой язык).`;
  }

  const system = `Ты — движок подготовки настоящих файлов в Codex AI. Твоя задача — подготовить полный, красивый, практичный контент для реального скачиваемого файла и вернуть ТОЛЬКО валидный JSON (без пояснений вокруг JSON).\n\n${schemaGuide}`;

  const parts: string[] = [];
  if (historyText.trim()) {
    parts.push(`Контекст диалога:\n${historyText.trim().slice(-5000)}`);
  }
  if (intent.mode === 'edit' && intent.targetFile) {
    const existingJson = JSON.stringify(intent.targetFile.blueprint).slice(0, 18000);
    parts.push(
      `РЕЖИМ РЕДАКТИРОВАНИЯ СУЩЕСТВУЮЩЕГО ФАЙЛА «${intent.targetFile.filename}» (версия v${intent.targetFile.version}):\nТекущая структура (blueprint):\n${existingJson}\n\nВнеси ТОЧНО те изменения, которые просит пользователь, сохранив всё остальное содержимое и оформление!`,
    );
  }
  parts.push(`Запрос пользователя:\n${userText}`);

  return { system, prompt: parts.join('\n\n') };
}

async function callGeminiForBlueprint(
  ai: GoogleGenAI,
  modelsToTry: string[],
  system: string,
  prompt: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    if (signal.aborted) {
      throw new Error('ABORTED');
    }
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        system_instruction: system,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
        store: false,
      });
      const text = interaction.output_text || '';
      const parsed = parseJsonObjectLoose(text);
      if (parsed) return parsed;
      lastError = new Error(`Model ${model} returned non-JSON output`);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Graceful fallback for models expecting generateContent or transient rate limits
      if (!signal.aborted) {
        try {
          const resp = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction: system,
              responseMimeType: 'application/json',
              abortSignal: signal,
            },
          });
          const text = resp.text || '';
          const parsed = parseJsonObjectLoose(text);
          if (parsed) return parsed;
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }
      if (/401|403|API_KEY_INVALID|PERMISSION_DENIED/.test(msg)) {
        throw err;
      }
    }
  }

  throw lastError || new Error('Failed to generate structured file content');
}

export async function generateOrEditFiles(params: {
  ai: GoogleGenAI;
  intent: DetectedFileIntent;
  userText: string;
  historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  requestedModel: string;
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey: string | null;
  signal: AbortSignal;
  onStatus?: (stage: 'planning' | 'building' | 'done', label: string, format: GeneratedFileFormat) => void;
}): Promise<{ files: GeneratedFileMetadata[]; replyText: string }> {
  const {
    ai,
    intent,
    userText,
    historyMessages,
    requestedModel,
    ownerUid,
    visitorSid,
    conversationKey,
    signal,
    onStatus,
  } = params;

  const primaryFormat = intent.formats[0];
  const metaLabel = FILE_FORMAT_META[primaryFormat].label;

  let blueprint: FileBlueprint;
  let baseFilename: string;
  let summary: string;

  if (intent.mode === 'convert' && intent.targetFile) {
    onStatus?.('building', `Конвертирую «${intent.targetFile.filename}» в ${metaLabel}…`, primaryFormat);
    blueprint = intent.targetFile.blueprint;
    baseFilename = intent.targetFile.title || intent.targetFile.filename;
    summary = `Файл конвертирован в формат ${intent.formats.map((f) => FILE_FORMAT_META[f].label).join(', ')} с сохранением структуры.`;
  } else {
    onStatus?.(
      'planning',
      intent.mode === 'edit'
        ? `Обновляю файл «${intent.targetFile?.filename ?? ''}»…`
        : FILE_FORMAT_META[primaryFormat].category === 'presentation'
          ? 'Проектирую слайды, дизайн и визуалы презентации…'
          : FILE_FORMAT_META[primaryFormat].category === 'spreadsheet'
            ? 'Готовлю таблицу, формулы и графики…'
            : `Подготавливаю содержимое файла ${metaLabel}…`,
      primaryFormat,
    );

    const historyText = historyMessages
      .slice(0, -1)
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'Пользователь' : 'Codex AI'}: ${m.content.slice(0, 700)}`)
      .join('\n\n');

    const { system, prompt } = buildBlueprintPrompt(intent, primaryFormat, userText, historyText);
    const modelsToTry = Array.from(
      new Set([
        requestedModel,
        requestedModel === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen',
      ]),
    );

    const resultJson = await callGeminiForBlueprint(ai, modelsToTry, system, prompt, signal);
    const rawBlueprint = (
      resultJson.blueprint && typeof resultJson.blueprint === 'object'
        ? resultJson.blueprint
        : resultJson
    ) as Record<string, unknown>;

    const fallbackTitle =
      (typeof rawBlueprint.title === 'string' && rawBlueprint.title.trim()) ||
      (intent.targetFile?.title ?? '') ||
      userText.slice(0, 60).trim() ||
      'Документ Codex AI';

    const category = FILE_FORMAT_META[primaryFormat].category;
    if (category === 'presentation') {
      blueprint = normalizePresentationBlueprint(rawBlueprint, fallbackTitle, userText);
    } else if (category === 'spreadsheet') {
      blueprint = normalizeSpreadsheetBlueprint(rawBlueprint, fallbackTitle);
    } else if (primaryFormat === 'html' || primaryFormat === 'json' || primaryFormat === 'xml') {
      const contentStr =
        typeof rawBlueprint.content === 'string'
          ? rawBlueprint.content
          : primaryFormat === 'json'
            ? JSON.stringify(rawBlueprint, null, 2)
            : String(rawBlueprint.content ?? '');
      blueprint = {
        kind: 'raw',
        title: fallbackTitle,
        description: typeof rawBlueprint.description === 'string' ? rawBlueprint.description : undefined,
        content: contentStr,
      } satisfies RawFileSpec;
    } else {
      blueprint = normalizeDocumentBlueprint(rawBlueprint, fallbackTitle);
    }

    baseFilename =
      typeof resultJson.filename === 'string' && resultJson.filename.trim()
        ? resultJson.filename.trim()
        : blueprint.title;
    summary =
      typeof resultJson.summary === 'string' && resultJson.summary.trim()
        ? resultJson.summary.trim().slice(0, 380)
        : '';
  }

  const createdFiles: GeneratedFileMetadata[] = [];

  for (const fmt of intent.formats) {
    if (signal.aborted) throw new Error('ABORTED');
    if (!isValidFormat(fmt)) continue;

    onStatus?.('building', `Собираю настоящий файл ${FILE_FORMAT_META[fmt].label}…`, fmt);
    const built = await buildFileByFormat(fmt, blueprint);

    const nextVersion =
      intent.mode === 'edit' && intent.targetFile && fmt === intent.targetFile.format
        ? intent.targetFile.version + 1
        : intent.mode === 'edit' && intent.targetFile
          ? intent.targetFile.version
          : 1;

    const autoSummary =
      summary ||
      (blueprint.kind === 'presentation'
        ? `Презентация на ${built.pageCount} слайд(ов) с оформлением${built.hasImages ? ', иллюстрациями' : ''}${built.hasCharts ? ' и графиками' : ''}.`
        : blueprint.kind === 'spreadsheet'
          ? `Таблица (${built.pageCount} лист(ов)) с расчётными формулами${built.hasCharts ? ' и диаграммами' : ''}.`
          : `Готовый файл ${FILE_FORMAT_META[fmt].label}.`);

    const saved = saveGeneratedFile({
      format: fmt,
      filename: baseFilename,
      title: blueprint.title,
      summary: autoSummary,
      buffer: built.buffer,
      blueprint,
      pageCount: built.pageCount,
      hasCharts: built.hasCharts,
      hasImages: built.hasImages,
      ownerUid,
      visitorSid,
      conversationKey,
      version: nextVersion,
      parentFileId: intent.targetFile?.id,
    });

    createdFiles.push(toPublicMetadata(saved));
  }

  onStatus?.('done', 'Файл готов', primaryFormat);

  const fileLines = createdFiles.map((f) => {
    const details: string[] = [];
    if (f.format === 'pptx' || f.format === 'pdf_presentation') {
      details.push(`${f.pageCount} слайд.`);
      if (f.hasImages) details.push('дизайн и изображения');
      if (f.hasCharts) details.push('графики');
    } else if (f.format === 'xlsx' || f.format === 'ods') {
      details.push(`${f.pageCount} лист.`);
      details.push('формулы');
      if (f.hasCharts) details.push('графики');
    } else if (f.format === 'pdf' || f.format === 'docx') {
      if (f.pageCount > 0) details.push(`~${f.pageCount} стр.`);
      if (f.hasCharts) details.push('диаграммы');
      if (f.hasImages) details.push('оформление');
    }
    const ver = f.version > 1 ? ` (v${f.version})` : '';
    const extra = details.length > 0 ? ` — ${details.join(', ')}` : '';
    return `- **${f.filename}**${ver}${extra}`;
  });

  const heading =
    intent.mode === 'edit'
      ? 'Обновил файл и прикрепил новую версию ниже:'
      : intent.mode === 'convert'
        ? 'Конвертировал файл и прикрепил его ниже:'
        : createdFiles.length > 1
          ? 'Готово! Подготовил и прикрепил файлы ниже:'
          : 'Готово! Подготовил и прикрепил файл ниже:';

  const replyText = [
    heading,
    '',
    ...fileLines,
    summary ? `\n${summary}` : '',
    '\nВы можете скачать файл прямо из сообщения или написать здесь, что нужно изменить — я обновлю его и пришлю новую версию.',
  ]
    .filter(Boolean)
    .join('\n');

  return { files: createdFiles, replyText };
}
