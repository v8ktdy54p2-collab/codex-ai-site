import type { ChatFontSize } from '../types/chat';

export interface InterfaceThemePreset {
  id: string;
  name: string;
  isLight: boolean;
  bg: string;
  sidebar: string;
  surface: string;
  card: string;
  input: string;
  active: string;
  border: string;
  borderStrong: string;
  text: string;
  textBody: string;
  textMuted: string;
  textDim: string;
  codeBg: string;
  hoverBg: string;
  headerBg: string;
}

export interface AccentColorPreset {
  id: string;
  name: string;
  hex: string;
  secondaryHex: string;
  darkTextHex: string;
  lightTextHex: string;
}

export interface ChatFontSizeOption {
  id: ChatFontSize;
  label: string;
  px: string;
  sampleLabel: string;
}

export const DEFAULT_INTERFACE_THEME = 'codex-dark';
export const DEFAULT_ACCENT_COLOR = 'cyan';
export const DEFAULT_CHAT_FONT_SIZE: ChatFontSize = 'md';

export const INTERFACE_THEMES: InterfaceThemePreset[] = [
  {
    id: 'codex-dark',
    name: 'Кодекс (классика)',
    isLight: false,
    bg: '#0B0F17',
    sidebar: '#070A10',
    surface: '#0E1420',
    card: '#101622',
    input: '#121826',
    active: '#162033',
    border: '#1E293B',
    borderStrong: '#334155',
    text: '#F8FAFC',
    textBody: '#E2E8F0',
    textMuted: '#94A3B8',
    textDim: '#64748B',
    codeBg: '#070A10',
    hoverBg: 'rgba(30, 41, 59, 0.65)',
    headerBg: 'rgba(11, 15, 23, 0.90)',
  },
  {
    id: 'obsidian',
    name: 'Обсидиан',
    isLight: false,
    bg: '#050608',
    sidebar: '#000000',
    surface: '#0B0D12',
    card: '#0E1117',
    input: '#11151D',
    active: '#191E2B',
    border: '#1E222D',
    borderStrong: '#2F3545',
    text: '#F8FAFC',
    textBody: '#E2E8F0',
    textMuted: '#94A3B8',
    textDim: '#64748B',
    codeBg: '#020305',
    hoverBg: 'rgba(39, 44, 58, 0.6)',
    headerBg: 'rgba(5, 6, 8, 0.92)',
  },
  {
    id: 'graphite',
    name: 'Графит',
    isLight: false,
    bg: '#16181D',
    sidebar: '#101216',
    surface: '#1D2027',
    card: '#20242C',
    input: '#232730',
    active: '#2A2F3A',
    border: '#2F3542',
    borderStrong: '#434B5C',
    text: '#F3F4F6',
    textBody: '#E5E7EB',
    textMuted: '#9CA3AF',
    textDim: '#6B7280',
    codeBg: '#101216',
    hoverBg: 'rgba(55, 65, 81, 0.55)',
    headerBg: 'rgba(22, 24, 29, 0.92)',
  },
  {
    id: 'midnight-ocean',
    name: 'Глубокий океан',
    isLight: false,
    bg: '#071320',
    sidebar: '#040C16',
    surface: '#0B1B2D',
    card: '#0E2035',
    input: '#10253E',
    active: '#163150',
    border: '#1B3654',
    borderStrong: '#294E75',
    text: '#F0F9FF',
    textBody: '#E0F2FE',
    textMuted: '#93C5FD',
    textDim: '#60A5FA',
    codeBg: '#040C16',
    hoverBg: 'rgba(29, 78, 137, 0.35)',
    headerBg: 'rgba(7, 19, 32, 0.92)',
  },
  {
    id: 'emerald-night',
    name: 'Хвойная ночь',
    isLight: false,
    bg: '#071410',
    sidebar: '#040D0A',
    surface: '#0B1D17',
    card: '#0E231C',
    input: '#112921',
    active: '#17362C',
    border: '#193B30',
    borderStrong: '#275948',
    text: '#ECFDF5',
    textBody: '#D1FAE5',
    textMuted: '#86EFAC',
    textDim: '#4ADE80',
    codeBg: '#040D0A',
    hoverBg: 'rgba(22, 101, 52, 0.32)',
    headerBg: 'rgba(7, 20, 16, 0.92)',
  },
  {
    id: 'velvet-plum',
    name: 'Ночной бархат',
    isLight: false,
    bg: '#120B1C',
    sidebar: '#0A0611',
    surface: '#191026',
    card: '#1E142E',
    input: '#221735',
    active: '#2C1E44',
    border: '#32224C',
    borderStrong: '#4A336E',
    text: '#FAF5FF',
    textBody: '#EDE9FE',
    textMuted: '#C4B5FD',
    textDim: '#8B5CF6',
    codeBg: '#0A0611',
    hoverBg: 'rgba(91, 33, 182, 0.28)',
    headerBg: 'rgba(18, 11, 28, 0.92)',
  },
  {
    id: 'warm-cocoa',
    name: 'Тёмный эспрессо',
    isLight: false,
    bg: '#16110E',
    sidebar: '#0F0B09',
    surface: '#1E1814',
    card: '#231C17',
    input: '#27201A',
    active: '#322820',
    border: '#382D24',
    borderStrong: '#524235',
    text: '#FAF7F5',
    textBody: '#EFE8E1',
    textMuted: '#C7B8AA',
    textDim: '#9A8878',
    codeBg: '#0F0B09',
    hoverBg: 'rgba(82, 66, 53, 0.45)',
    headerBg: 'rgba(22, 17, 14, 0.92)',
  },
  {
    id: 'arctic-light',
    name: 'Светлая классика',
    isLight: true,
    bg: '#F8FAFC',
    sidebar: '#EEF2F6',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    input: '#FFFFFF',
    active: '#E2E8F0',
    border: '#CBD5E1',
    borderStrong: '#94A3B8',
    text: '#0F172A',
    textBody: '#1E293B',
    textMuted: '#475569',
    textDim: '#64748B',
    codeBg: '#0F172A',
    hoverBg: 'rgba(226, 232, 240, 0.85)',
    headerBg: 'rgba(248, 250, 252, 0.92)',
  },
  {
    id: 'warm-paper',
    name: 'Тёплый пергамент',
    isLight: true,
    bg: '#F6F2EA',
    sidebar: '#ECE5D8',
    surface: '#FFFDF9',
    card: '#FFFDF9',
    input: '#FFFDF9',
    active: '#E5DDD0',
    border: '#D6CCBC',
    borderStrong: '#B5A894',
    text: '#1C1917',
    textBody: '#292524',
    textMuted: '#57534E',
    textDim: '#78716C',
    codeBg: '#1C1917',
    hoverBg: 'rgba(229, 221, 208, 0.85)',
    headerBg: 'rgba(246, 242, 234, 0.92)',
  },
  {
    id: 'soft-mint',
    name: 'Светлая мята',
    isLight: true,
    bg: '#F1F8F5',
    sidebar: '#E4F0EB',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    input: '#FFFFFF',
    active: '#D5E9E0',
    border: '#BFD9CD',
    borderStrong: '#8FB9A7',
    text: '#0B241B',
    textBody: '#14362A',
    textMuted: '#3B6354',
    textDim: '#5B8475',
    codeBg: '#0D2119',
    hoverBg: 'rgba(213, 233, 224, 0.85)',
    headerBg: 'rgba(241, 248, 245, 0.92)',
  },
];

export const ACCENT_COLORS: AccentColorPreset[] = [
  { id: 'cyan', name: 'Циан', hex: '#06B6D4', secondaryHex: '#2563EB', darkTextHex: '#38BDF8', lightTextHex: '#0E7490' },
  { id: 'sky', name: 'Лазурный', hex: '#0EA5E9', secondaryHex: '#0284C7', darkTextHex: '#38BDF8', lightTextHex: '#0369A1' },
  { id: 'blue', name: 'Синий', hex: '#3B82F6', secondaryHex: '#1D4ED8', darkTextHex: '#60A5FA', lightTextHex: '#1D4ED8' },
  { id: 'indigo', name: 'Индиго', hex: '#6366F1', secondaryHex: '#4338CA', darkTextHex: '#818CF8', lightTextHex: '#4338CA' },
  { id: 'violet', name: 'Фиолетовый', hex: '#8B5CF6', secondaryHex: '#6D28D9', darkTextHex: '#A78BFA', lightTextHex: '#6D28D9' },
  { id: 'purple', name: 'Аметист', hex: '#A855F7', secondaryHex: '#7E22CE', darkTextHex: '#C084FC', lightTextHex: '#7E22CE' },
  { id: 'fuchsia', name: 'Фуксия', hex: '#D946EF', secondaryHex: '#A21CAF', darkTextHex: '#E879F9', lightTextHex: '#A21CAF' },
  { id: 'pink', name: 'Сакура', hex: '#EC4899', secondaryHex: '#BE185D', darkTextHex: '#F472B6', lightTextHex: '#BE185D' },
  { id: 'rose', name: 'Малиновый', hex: '#F43F5E', secondaryHex: '#BE123C', darkTextHex: '#FB7185', lightTextHex: '#BE123C' },
  { id: 'crimson', name: 'Бордо', hex: '#E11D48', secondaryHex: '#9F1239', darkTextHex: '#FDA4AF', lightTextHex: '#9F1239' },
  { id: 'red', name: 'Рубин', hex: '#EF4444', secondaryHex: '#B91C1C', darkTextHex: '#F87171', lightTextHex: '#B91C1C' },
  { id: 'orange', name: 'Закат', hex: '#F97316', secondaryHex: '#C2410C', darkTextHex: '#FB923C', lightTextHex: '#C2410C' },
  { id: 'amber', name: 'Янтарь', hex: '#F59E0B', secondaryHex: '#B45309', darkTextHex: '#FBBF24', lightTextHex: '#B45309' },
  { id: 'gold', name: 'Золото', hex: '#EAB308', secondaryHex: '#A16207', darkTextHex: '#FACC15', lightTextHex: '#854D0E' },
  { id: 'lime', name: 'Лайм', hex: '#84CC16', secondaryHex: '#4D7C0F', darkTextHex: '#A3E635', lightTextHex: '#3F6212' },
  { id: 'green', name: 'Зелёный', hex: '#22C55E', secondaryHex: '#15803D', darkTextHex: '#4ADE80', lightTextHex: '#15803D' },
  { id: 'emerald', name: 'Изумруд', hex: '#10B981', secondaryHex: '#047857', darkTextHex: '#34D399', lightTextHex: '#047857' },
  { id: 'teal', name: 'Бирюза', hex: '#14B8A6', secondaryHex: '#0F766E', darkTextHex: '#2DD4BF', lightTextHex: '#0F766E' },
  { id: 'mint', name: 'Мята', hex: '#06D6A0', secondaryHex: '#059669', darkTextHex: '#5EEAD4', lightTextHex: '#047857' },
  { id: 'slate', name: 'Монохром', hex: '#64748B', secondaryHex: '#334155', darkTextHex: '#CBD5E1', lightTextHex: '#334155' },
];

export const CHAT_FONT_SIZES: ChatFontSizeOption[] = [
  { id: 'xs', label: 'Мелкий', px: '13px', sampleLabel: '13 px' },
  { id: 'sm', label: 'Компактный', px: '14px', sampleLabel: '14 px' },
  { id: 'md', label: 'Обычный', px: '15px', sampleLabel: '15 px' },
  { id: 'lg', label: 'Крупный', px: '17px', sampleLabel: '17 px' },
  { id: 'xl', label: 'Максимум', px: '19px', sampleLabel: '19 px' },
];

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  ratio: number,
): string {
  return rgbToHex(
    a.r + (b.r - a.r) * ratio,
    a.g + (b.g - a.g) * ratio,
    a.b + (b.b - a.b) * ratio,
  );
}

function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function normalizeThemeId(id?: string): string {
  return INTERFACE_THEMES.some((t) => t.id === id) ? id! : DEFAULT_INTERFACE_THEME;
}

export function normalizeAccentColor(val?: string): string {
  if (!val) return DEFAULT_ACCENT_COLOR;
  if (ACCENT_COLORS.some((a) => a.id === val)) return val;
  if (/^#[0-9a-fA-F]{6}$/.test(val)) return val.toLowerCase();
  return DEFAULT_ACCENT_COLOR;
}

export function normalizeChatFontSize(size?: string): ChatFontSize {
  if (size === 'xs' || size === 'sm' || size === 'md' || size === 'lg' || size === 'xl') {
    return size;
  }
  return DEFAULT_CHAT_FONT_SIZE;
}

export function resolveAppearanceTokens(
  themeId?: string,
  accentIdOrHex?: string,
  fontSizeId?: ChatFontSize,
): Record<string, string> {
  const theme =
    INTERFACE_THEMES.find((t) => t.id === normalizeThemeId(themeId)) ?? INTERFACE_THEMES[0];
  const normalizedAccent = normalizeAccentColor(accentIdOrHex);
  const presetAccent = ACCENT_COLORS.find((a) => a.id === normalizedAccent);
  const fontSize =
    CHAT_FONT_SIZES.find((f) => f.id === normalizeChatFontSize(fontSizeId)) ??
    CHAT_FONT_SIZES[2];

  let accentHex = '#06B6D4';
  let secondaryHex = '#2563EB';
  let darkTextHex = '#38BDF8';
  let lightTextHex = '#0E7490';

  if (presetAccent) {
    accentHex = presetAccent.hex;
    secondaryHex = presetAccent.secondaryHex;
    darkTextHex = presetAccent.darkTextHex;
    lightTextHex = presetAccent.lightTextHex;
  } else if (/^#[0-9a-fA-F]{6}$/.test(normalizedAccent)) {
    accentHex = normalizedAccent;
    const baseRgb = hexToRgb(accentHex);
    secondaryHex = mixRgb(baseRgb, { r: 15, g: 23, b: 42 }, 0.35);
    const lum = getRelativeLuminance(accentHex);
    darkTextHex = lum < 0.25 ? mixRgb(baseRgb, { r: 255, g: 255, b: 255 }, 0.45) : accentHex;
    lightTextHex = lum > 0.35 ? mixRgb(baseRgb, { r: 0, g: 0, b: 0 }, 0.48) : accentHex;
  }

  const accentRgb = hexToRgb(accentHex);
  const secondaryRgb = hexToRgb(secondaryHex);
  const surfaceRgb = hexToRgb(theme.surface);
  const userBubble = mixRgb(
    surfaceRgb,
    accentRgb,
    theme.isLight ? 0.13 : 0.18,
  );
  const userBubbleBorder = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${theme.isLight ? 0.30 : 0.26})`;
  const activeBg = mixRgb(
    surfaceRgb,
    accentRgb,
    theme.isLight ? 0.14 : 0.16,
  );
  const accentSoft = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${theme.isLight ? 0.12 : 0.14})`;
  const accentSoftHover = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${theme.isLight ? 0.20 : 0.22})`;
  const accentBorder = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${theme.isLight ? 0.36 : 0.34})`;
  const accentGlow = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`;

  // Button fill uses deeper shade on bright accents so white label keeps crisp contrast
  const primaryLum = getRelativeLuminance(accentHex);
  const btnStart = primaryLum > 0.48 ? mixRgb(accentRgb, { r: 15, g: 23, b: 42 }, 0.34) : accentHex;
  const btnEnd =
    getRelativeLuminance(secondaryHex) > 0.48
      ? mixRgb(secondaryRgb, { r: 15, g: 23, b: 42 }, 0.35)
      : secondaryHex;

  return {
    '--cx-scheme': theme.isLight ? 'light' : 'dark',
    '--cx-bg': theme.bg,
    '--cx-sidebar': theme.sidebar,
    '--cx-surface': theme.surface,
    '--cx-card': theme.card,
    '--cx-input': theme.input,
    '--cx-active': activeBg,
    '--cx-user-bubble': userBubble,
    '--cx-user-bubble-border': userBubbleBorder,
    '--cx-border': theme.border,
    '--cx-border-strong': theme.borderStrong,
    '--cx-text': theme.text,
    '--cx-text-body': theme.textBody,
    '--cx-text-muted': theme.textMuted,
    '--cx-text-dim': theme.textDim,
    '--cx-code-bg': theme.codeBg,
    '--cx-hover': theme.hoverBg,
    '--cx-header-bg': theme.headerBg,
    '--cx-accent': btnStart,
    '--cx-accent-2': btnEnd,
    '--cx-accent-raw': accentHex,
    '--cx-accent-text': theme.isLight ? lightTextHex : darkTextHex,
    '--cx-accent-soft': accentSoft,
    '--cx-accent-soft-hover': accentSoftHover,
    '--cx-accent-border': accentBorder,
    '--cx-accent-glow': accentGlow,
    '--cx-on-accent': '#FFFFFF',
    '--cx-chat-size': fontSize.px,
  };
}

export function applyInterfaceAppearance(
  themeId?: string,
  accentIdOrHex?: string,
  fontSizeId?: ChatFontSize,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const tokens = resolveAppearanceTokens(themeId, accentIdOrHex, fontSizeId);
  for (const [key, val] of Object.entries(tokens)) {
    if (key === '--cx-scheme') {
      root.style.colorScheme = val;
    } else {
      root.style.setProperty(key, val);
    }
  }
}
