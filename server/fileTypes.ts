export type GeneratedFileFormat =
  | 'docx'
  | 'pdf'
  | 'pdf_presentation'
  | 'txt'
  | 'rtf'
  | 'md'
  | 'pptx'
  | 'xlsx'
  | 'csv'
  | 'ods'
  | 'html'
  | 'json'
  | 'xml';

export type GeneratedFileCategory = 'document' | 'presentation' | 'spreadsheet' | 'other';

export interface FormatMeta {
  format: GeneratedFileFormat;
  ext: string;
  mimeType: string;
  label: string;
  category: GeneratedFileCategory;
}

export const FILE_FORMAT_META: Record<GeneratedFileFormat, FormatMeta> = {
  docx: {
    format: 'docx',
    ext: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'DOCX',
    category: 'document',
  },
  pdf: {
    format: 'pdf',
    ext: '.pdf',
    mimeType: 'application/pdf',
    label: 'PDF',
    category: 'document',
  },
  pdf_presentation: {
    format: 'pdf_presentation',
    ext: '.pdf',
    mimeType: 'application/pdf',
    label: 'PDF-слайды',
    category: 'presentation',
  },
  txt: {
    format: 'txt',
    ext: '.txt',
    mimeType: 'text/plain; charset=utf-8',
    label: 'TXT',
    category: 'document',
  },
  rtf: {
    format: 'rtf',
    ext: '.rtf',
    mimeType: 'application/rtf',
    label: 'RTF',
    category: 'document',
  },
  md: {
    format: 'md',
    ext: '.md',
    mimeType: 'text/markdown; charset=utf-8',
    label: 'MD',
    category: 'document',
  },
  pptx: {
    format: 'pptx',
    ext: '.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    label: 'PPTX',
    category: 'presentation',
  },
  xlsx: {
    format: 'xlsx',
    ext: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    label: 'XLSX',
    category: 'spreadsheet',
  },
  csv: {
    format: 'csv',
    ext: '.csv',
    mimeType: 'text/csv; charset=utf-8',
    label: 'CSV',
    category: 'spreadsheet',
  },
  ods: {
    format: 'ods',
    ext: '.ods',
    mimeType: 'application/vnd.oasis.opendocument.spreadsheet',
    label: 'ODS',
    category: 'spreadsheet',
  },
  html: {
    format: 'html',
    ext: '.html',
    mimeType: 'text/html; charset=utf-8',
    label: 'HTML',
    category: 'other',
  },
  json: {
    format: 'json',
    ext: '.json',
    mimeType: 'application/json; charset=utf-8',
    label: 'JSON',
    category: 'other',
  },
  xml: {
    format: 'xml',
    ext: '.xml',
    mimeType: 'application/xml; charset=utf-8',
    label: 'XML',
    category: 'other',
  },
};

export const ALL_GENERATED_FORMATS = Object.keys(FILE_FORMAT_META) as GeneratedFileFormat[];

export type FileThemeId =
  | 'terracotta'
  | 'cinnamon'
  | 'rust'
  | 'sand'
  | 'espresso'
  | 'mahogany'
  | 'crimson'
  | 'ruby'
  | 'rosewood'
  | 'burgundy'
  | 'coral'
  | 'blush'
  | 'fuchsia'
  | 'sunset'
  | 'apricot'
  | 'amber'
  | 'saffron'
  | 'honey'
  | 'copper'
  | 'emerald'
  | 'sage'
  | 'olive'
  | 'forest'
  | 'mint'
  | 'matcha'
  | 'jade'
  | 'lavender'
  | 'plum'
  | 'violet'
  | 'amethyst'
  | 'orchid'
  | 'arctic'
  | 'lagoon'
  | 'petrol'
  | 'gold'
  | 'champagne'
  | 'noir'
  | 'obsidian'
  | 'graphite'
  | 'minimal'
  | 'ocean'
  | 'midnight'
  | 'corporate'
  | 'royal';

export type SlideTransitionStyle = 'smooth' | 'dynamic' | 'editorial' | 'energetic' | 'minimal';

export type SlideAnimationStyle = 'cascade' | 'subtle' | 'zoom' | 'slide';

export type PresentationFontStyle =
  | 'modern'
  | 'editorial'
  | 'geometric'
  | 'executive'
  | 'classic'
  | 'clean_sans'
  | 'humanist'
  | 'refined';

export type PresentationDesignStyle =
  | 'editorial'
  | 'modern_clean'
  | 'bold_geometric'
  | 'executive'
  | 'minimalist'
  | 'gradient_aurora'
  | 'ribbon_classic'
  | 'dark_studio';

export type PresentationCoverStyle =
  | 'left_fade'
  | 'split_right'
  | 'editorial_bottom'
  | 'centered_minimal'
  | 'diagonal_sweep'
  | 'corner_accent';

export type PresentationBulletStyle = 'dot' | 'bar' | 'square' | 'number' | 'pill';

export type VisualMotif =
  | 'abstract'
  | 'space'
  | 'tech'
  | 'ai'
  | 'business'
  | 'finance'
  | 'nature'
  | 'education'
  | 'health'
  | 'rocket'
  | 'analytics';

export type ChartKind = 'bar' | 'column' | 'line' | 'pie';

export interface ChartSeries {
  name: string;
  values: number[];
  color?: string;
}

export interface ChartSpec {
  title: string;
  type: ChartKind;
  labels: string[];
  series: ChartSeries[];
  unit?: string;
}

export interface TableBlock {
  caption?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  highlightLastRow?: boolean;
}

export interface CalloutBlock {
  title?: string;
  text: string;
  tone?: 'info' | 'tip' | 'warning' | 'success';
}

export interface DocSection {
  heading: string;
  level?: 1 | 2 | 3;
  paragraphs?: string[];
  bullets?: string[];
  numberedList?: string[];
  checklist?: Array<{ text: string; done?: boolean }>;
  callout?: CalloutBlock;
  quote?: { text: string; author?: string };
  codeBlock?: { language?: string; code: string };
  table?: TableBlock;
  chart?: ChartSpec;
  visualMotif?: VisualMotif;
  pageBreakBefore?: boolean;
}

export interface DocumentSpec {
  kind: 'document';
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  theme?: FileThemeId;
  visualMotif?: VisualMotif;
  coverPage?: boolean;
  includeHeroImage?: boolean;
  sections: DocSection[];
  footer?: string;
}

export type SlideLayout =
  | 'title'
  | 'bullets'
  | 'two_column'
  | 'stats'
  | 'timeline'
  | 'table'
  | 'chart'
  | 'comparison'
  | 'quote'
  | 'closing';

export interface SlideStat {
  value: string;
  label: string;
  detail?: string;
}

export interface SlideTimelineItem {
  step: string;
  title: string;
  description: string;
}

export interface SlideItem {
  layout: SlideLayout;
  title: string;
  subtitle?: string;
  badge?: string;
  bullets?: string[];
  leftTitle?: string;
  leftBullets?: string[];
  rightTitle?: string;
  rightBullets?: string[];
  stats?: SlideStat[];
  timeline?: SlideTimelineItem[];
  table?: TableBlock;
  chart?: ChartSpec;
  quoteText?: string;
  quoteAuthor?: string;
  notes?: string;
  visualMotif?: VisualMotif;
  accentStyle?: 'dark' | 'light';
}

export interface PresentationSpec {
  kind: 'presentation';
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  theme?: FileThemeId;
  visualMotif?: VisualMotif;
  styleId?: number; // 1..1200 procedural style preset
  designStyle?: PresentationDesignStyle;
  coverStyle?: PresentationCoverStyle;
  bulletStyle?: PresentationBulletStyle;
  accentHueShift?: number;
  transitionStyle?: SlideTransitionStyle;
  animationStyle?: SlideAnimationStyle;
  fontStyle?: PresentationFontStyle;
  slides: SlideItem[];
  footer?: string;
}

export type CellFormatKind = 'text' | 'integer' | 'decimal' | 'currency' | 'percent' | 'date';

export interface SpreadsheetColumn {
  header: string;
  width?: number;
  format?: CellFormatKind;
}

export type CellInput =
  | string
  | number
  | boolean
  | null
  | { formula: string; cached?: number | string };

export interface SpreadsheetChartSpec {
  title: string;
  type: ChartKind;
  categoryCol: number; // 0-based column index
  valueCols: number[]; // 0-based column indices
  startDataRow?: number; // 0-based index into sheet.rows (default 0)
  endDataRow?: number; // 0-based inclusive index into sheet.rows (default last non-summary row)
  anchorCol?: number; // 0-based col where chart starts
  anchorRow?: number; // 0-based row where chart starts
  widthCols?: number;
  heightRows?: number;
}

export interface SpreadsheetSheet {
  name: string;
  title?: string;
  subtitle?: string;
  columns: SpreadsheetColumn[];
  rows: CellInput[][];
  summaryRow?: {
    label?: string;
    cells: CellInput[];
  };
  freezeHeader?: boolean;
  charts?: SpreadsheetChartSpec[];
  notes?: string;
}

export interface SpreadsheetSpec {
  kind: 'spreadsheet';
  title: string;
  subtitle?: string;
  theme?: FileThemeId;
  currencySymbol?: string;
  sheets: SpreadsheetSheet[];
}

export interface RawFileSpec {
  kind: 'raw';
  title: string;
  description?: string;
  content: string;
}

export type FileBlueprint = DocumentSpec | PresentationSpec | SpreadsheetSpec | RawFileSpec;

export interface GeneratedFileMetadata {
  id: string;
  filename: string;
  format: GeneratedFileFormat;
  mimeType: string;
  size: number;
  title: string;
  summary: string;
  version: number;
  downloadToken: string;
  pageCount: number;
  hasCharts: boolean;
  hasImages: boolean;
  createdAt?: number;
  parentFileId?: string;
}

export interface StoredGeneratedFileRecord extends GeneratedFileMetadata {
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey: string | null;
  createdAt: number;
  blueprint: FileBlueprint;
  binaryFileName: string;
}

export function isValidFormat(value: unknown): value is GeneratedFileFormat {
  return typeof value === 'string' && value in FILE_FORMAT_META;
}

export function sanitizeDownloadFilename(rawName: string, format: GeneratedFileFormat): string {
  const meta = FILE_FORMAT_META[format];
  let cleaned = (rawName || 'codex-file')
    .replace(/[\r\n\t<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  if (!cleaned) cleaned = 'codex-file';

  // Remove any conflicting trailing extension
  const knownExt = /\.(docx|pdf|txt|rtf|md|markdown|pptx|ppt|xlsx|xls|csv|ods|html|htm|json|xml)$/i;
  cleaned = cleaned.replace(knownExt, '').trim();
  if (!cleaned) cleaned = 'codex-file';

  if (format === 'pdf_presentation' && !/слайд|презент|deck|slides|presentation/i.test(cleaned)) {
    cleaned = `${cleaned} (презентация)`.slice(0, 140);
  }

  return `${cleaned}${meta.ext}`;
}
