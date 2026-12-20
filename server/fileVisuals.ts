import fs from 'fs';
import { Resvg } from '@resvg/resvg-js';
import type { ChartSpec, FileThemeId, VisualMotif } from './fileTypes.ts';

export interface ThemePalette {
  id: FileThemeId;
  primary: string; // hex without #
  primaryDark: string;
  secondary: string;
  accent: string;
  accentSoft: string;
  bgLight: string;
  bgDark: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  textDark: string;
  textMuted: string;
  textLight: string;
  chartColors: string[];
}

export const THEME_PALETTES: Record<FileThemeId, ThemePalette> = {
  ocean: {
    id: 'ocean',
    primary: '0F4C81',
    primaryDark: '0A2540',
    secondary: '0284C7',
    accent: '06B6D4',
    accentSoft: 'E0F2FE',
    bgLight: 'F8FAFC',
    bgDark: '0A192F',
    surface: 'FFFFFF',
    surfaceAlt: 'F1F5F9',
    border: 'CBD5E1',
    textDark: '0F172A',
    textMuted: '475569',
    textLight: 'F8FAFC',
    chartColors: ['0284C7', '06B6D4', '0F4C81', '38BDF8', '6366F1', '14B8A6'],
  },
  midnight: {
    id: 'midnight',
    primary: '1E293B',
    primaryDark: '0B0F19',
    secondary: '3B82F6',
    accent: '22D3EE',
    accentSoft: 'DBEAFE',
    bgLight: 'F8FAFC',
    bgDark: '0B0F19',
    surface: 'FFFFFF',
    surfaceAlt: 'F1F5F9',
    border: 'CBD5E1',
    textDark: '0F172A',
    textMuted: '475569',
    textLight: 'F8FAFC',
    chartColors: ['3B82F6', '22D3EE', '6366F1', '10B981', 'F59E0B', '8B5CF6'],
  },
  emerald: {
    id: 'emerald',
    primary: '065F46',
    primaryDark: '022C22',
    secondary: '059669',
    accent: '34D399',
    accentSoft: 'D1FAE5',
    bgLight: 'F8FAF9',
    bgDark: '06281E',
    surface: 'FFFFFF',
    surfaceAlt: 'ECFDF5',
    border: 'A7F3D0',
    textDark: '064E3B',
    textMuted: '475569',
    textLight: 'F0FDF4',
    chartColors: ['059669', '10B981', '0F766E', '34D399', '0284C7', 'F59E0B'],
  },
  sunset: {
    id: 'sunset',
    primary: '9A3412',
    primaryDark: '431407',
    secondary: 'EA580C',
    accent: 'F59E0B',
    accentSoft: 'FFEDD5',
    bgLight: 'FFFCF7',
    bgDark: '1F120D',
    surface: 'FFFFFF',
    surfaceAlt: 'FFF7ED',
    border: 'FED7AA',
    textDark: '1C1917',
    textMuted: '57534E',
    textLight: 'FFF7ED',
    chartColors: ['EA580C', 'F59E0B', 'DC2626', 'FB923C', '0F766E', '6366F1'],
  },
  corporate: {
    id: 'corporate',
    primary: '1E3A5F',
    primaryDark: '0F2137',
    secondary: '2563EB',
    accent: '0EA5E9',
    accentSoft: 'E0E7FF',
    bgLight: 'F8FAFC',
    bgDark: '0F2137',
    surface: 'FFFFFF',
    surfaceAlt: 'F1F5F9',
    border: 'CBD5E1',
    textDark: '0F172A',
    textMuted: '475569',
    textLight: 'F8FAFC',
    chartColors: ['1E3A5F', '2563EB', '0EA5E9', '64748B', '14B8A6', 'F59E0B'],
  },
  minimal: {
    id: 'minimal',
    primary: '18181B',
    primaryDark: '09090B',
    secondary: '3F3F46',
    accent: '2563EB',
    accentSoft: 'F4F4F5',
    bgLight: 'FFFFFF',
    bgDark: '18181B',
    surface: 'FFFFFF',
    surfaceAlt: 'F4F4F5',
    border: 'E4E4E7',
    textDark: '18181B',
    textMuted: '52525B',
    textLight: 'FAFAFA',
    chartColors: ['18181B', '2563EB', '52525B', '0EA5E9', 'A1A1AA', '10B981'],
  },
  royal: {
    id: 'royal',
    primary: '3730A3',
    primaryDark: '1E1B4B',
    secondary: '4F46E5',
    accent: 'A78BFA',
    accentSoft: 'EDE9FE',
    bgLight: 'FAFAFF',
    bgDark: '131032',
    surface: 'FFFFFF',
    surfaceAlt: 'F5F3FF',
    border: 'DDD6FE',
    textDark: '1E1B4B',
    textMuted: '475569',
    textLight: 'F5F3FF',
    chartColors: ['4F46E5', '7C3AED', '06B6D4', 'EC4899', 'F59E0B', '10B981'],
  },
};

export function getThemePalette(theme?: string): ThemePalette {
  if (theme && theme in THEME_PALETTES) {
    return THEME_PALETTES[theme as FileThemeId];
  }
  return THEME_PALETTES.ocean;
}

const FONT_REGULAR_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
];

const FONT_BOLD_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
];

const FONT_MONO_CANDIDATES = [
  '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
];

function findExistingFont(candidates: string[]): string | null {
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

export const PDF_FONT_REGULAR = findExistingFont(FONT_REGULAR_CANDIDATES);
export const PDF_FONT_BOLD = findExistingFont(FONT_BOLD_CANDIDATES);
export const PDF_FONT_MONO = findExistingFont(FONT_MONO_CANDIDATES);

const RESVG_FONT_FILES = [PDF_FONT_REGULAR, PDF_FONT_BOLD].filter(
  (p): p is string => Boolean(p),
);

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderSvgToPng(svg: string, width?: number): Buffer {
  const resvg = new Resvg(svg, {
    fitTo: width ? { mode: 'width', value: Math.max(120, Math.min(width, 2400)) } : { mode: 'original' },
    font: {
      fontFiles: RESVG_FONT_FILES,
      loadSystemFonts: false,
      defaultFontFamily: 'DejaVu Sans',
    },
  });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function inferMotifFromText(text: string): VisualMotif {
  const lower = (text || '').toLowerCase();
  if (/косм|планет|звезд|ракет|галакт|лун|марс|орбит|space|planet|mars/.test(lower)) return 'space';
  if (/ии|ai|нейросет|машинн|gpt|llm|алгоритм|робот|автомат/.test(lower)) return 'ai';
  if (/финанс|бюджет|доход|расход|инвест|банк|прибыл|марж|налог|продаж|kpi|метрик|аналитик|growth/.test(lower)) return 'finance';
  if (/эколог|природ|зелён|зелен|климат|растен|лес|вод|энерг|солнеч/.test(lower)) return 'nature';
  if (/медиц|здоров|клиник|врач|спорт|фитнес|питан|биол/.test(lower)) return 'health';
  if (/обуч|курс|урок|школ|универ|лекц|учеб|образован|наук|книг/.test(lower)) return 'education';
  if (/стартап|запуск|рост|roadmap|стратег|продукт|релиз/.test(lower)) return 'rocket';
  if (/технолог|код|сервер|облак|программ|приложен|разработ|api|web|it|saas|software/.test(lower)) return 'tech';
  if (/бизнес|компан|команд|менедж|управлен|маркетинг|отчет|отчёт/.test(lower)) return 'business';
  return 'abstract';
}

export function renderHeroVisualPng(
  theme: ThemePalette,
  motif: VisualMotif,
  seedText: string,
  width = 960,
  height = 540,
): Buffer {
  const rand = seededRandom(hashSeed(`${motif}:${seedText}`));
  const p = `#${theme.primary}`;
  const pd = `#${theme.primaryDark}`;
  const s = `#${theme.secondary}`;
  const a = `#${theme.accent}`;

  let artwork = '';

  if (motif === 'space') {
    const stars = Array.from({ length: 70 }, () => {
      const cx = (rand() * width).toFixed(1);
      const cy = (rand() * height).toFixed(1);
      const r = (rand() * 2.2 + 0.5).toFixed(1);
      const op = (rand() * 0.75 + 0.2).toFixed(2);
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFFFFF" opacity="${op}" />`;
    }).join('');
    const px = Math.round(width * 0.74);
    const py = Math.round(height * 0.44);
    const pr = Math.round(Math.min(width, height) * 0.22);
    artwork = `
      <defs>
        <radialGradient id="nebula" cx="72%" cy="42%" r="60%">
          <stop offset="0%" stop-color="${a}" stop-opacity="0.45"/>
          <stop offset="45%" stop-color="${s}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${pd}" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="planet" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${a}"/>
          <stop offset="55%" stop-color="${s}"/>
          <stop offset="100%" stop-color="${pd}"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#nebula)"/>
      ${stars}
      <ellipse cx="${px}" cy="${py}" rx="${Math.round(pr * 1.9)}" ry="${Math.round(pr * 0.48)}" transform="rotate(-18 ${px} ${py})" fill="none" stroke="${a}" stroke-width="3" opacity="0.45"/>
      <ellipse cx="${px}" cy="${py}" rx="${Math.round(pr * 2.4)}" ry="${Math.round(pr * 0.62)}" transform="rotate(-18 ${px} ${py})" fill="none" stroke="#FFFFFF" stroke-width="1.2" opacity="0.2"/>
      <circle cx="${px}" cy="${py}" r="${pr}" fill="url(#planet)"/>
      <circle cx="${px - Math.round(pr * 1.45)}" cy="${py - Math.round(pr * 0.6)}" r="${Math.round(pr * 0.2)}" fill="#E0F2FE" opacity="0.88"/>
      <circle cx="${Math.round(width * 0.14)}" cy="${Math.round(height * 0.78)}" r="${Math.round(pr * 0.35)}" fill="${s}" opacity="0.25"/>
    `;
  } else if (motif === 'ai' || motif === 'tech') {
    const nodes: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 20; i++) {
      nodes.push({
        x: Math.round(width * 0.48 + rand() * width * 0.46),
        y: Math.round(height * 0.1 + rand() * height * 0.8),
      });
    }
    const edges: string[] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dist = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
        if (dist < width * 0.24) {
          edges.push(
            `<line x1="${nodes[i].x}" y1="${nodes[i].y}" x2="${nodes[j].x}" y2="${nodes[j].y}" stroke="${a}" stroke-width="1.5" opacity="${(0.45 - dist / (width * 0.55)).toFixed(2)}"/>`,
          );
        }
      }
    }
    const circles = nodes
      .map(
        (n, idx) =>
          `<circle cx="${n.x}" cy="${n.y}" r="${idx % 4 === 0 ? 7 : 4}" fill="${idx % 3 === 0 ? a : '#FFFFFF'}" opacity="${idx % 4 === 0 ? 0.95 : 0.65}"/>`,
      )
      .join('');
    const gridLines = Array.from({ length: 9 }, (_, i) => {
      const y = Math.round((height / 8) * i);
      return `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#FFFFFF" stroke-width="0.6" opacity="0.06"/>`;
    }).join('');
    artwork = `
      ${gridLines}
      <circle cx="${Math.round(width * 0.78)}" cy="${Math.round(height * 0.5)}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.18"/>
      <circle cx="${Math.round(width * 0.68)}" cy="${Math.round(height * 0.35)}" r="${Math.round(height * 0.26)}" fill="${a}" opacity="0.16"/>
      ${edges.join('')}
      ${circles}
    `;
  } else if (motif === 'finance' || motif === 'analytics') {
    const bars = Array.from({ length: 8 }, (_, i) => {
      const bw = Math.round(width * 0.042);
      const bx = Math.round(width * 0.52 + i * (bw + width * 0.015));
      const bh = Math.round(height * (0.16 + i * 0.065 + rand() * 0.06));
      const by = Math.round(height * 0.86 - bh);
      return `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="${i >= 5 ? a : s}" opacity="${(0.35 + i * 0.075).toFixed(2)}"/>`;
    }).join('');
    const pts = Array.from({ length: 8 }, (_, i) => {
      const px = Math.round(width * 0.54 + i * width * 0.057);
      const py = Math.round(height * (0.76 - i * 0.068 - rand() * 0.05));
      return `${px},${py}`;
    });
    artwork = `
      <circle cx="${Math.round(width * 0.8)}" cy="${Math.round(height * 0.22)}" r="${Math.round(height * 0.35)}" fill="${a}" opacity="0.16"/>
      <line x1="${Math.round(width * 0.48)}" y1="${Math.round(height * 0.86)}" x2="${Math.round(width * 0.96)}" y2="${Math.round(height * 0.86)}" stroke="#FFFFFF" stroke-width="1.5" opacity="0.22"/>
      ${bars}
      <polyline points="${pts.join(' ')}" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>
      ${pts.map((pt) => {
        const [x, y] = pt.split(',');
        return `<circle cx="${x}" cy="${y}" r="5.5" fill="${a}" stroke="#FFFFFF" stroke-width="2"/>`;
      }).join('')}
    `;
  } else if (motif === 'nature') {
    artwork = `
      <circle cx="${Math.round(width * 0.82)}" cy="${Math.round(height * 0.22)}" r="${Math.round(height * 0.28)}" fill="${a}" opacity="0.28"/>
      <path d="M 0 ${Math.round(height * 0.72)} Q ${Math.round(width * 0.3)} ${Math.round(height * 0.48)} ${Math.round(width * 0.6)} ${Math.round(height * 0.68)} T ${width} ${Math.round(height * 0.48)} L ${width} ${height} L 0 ${height} Z" fill="${s}" opacity="0.35"/>
      <path d="M 0 ${Math.round(height * 0.82)} Q ${Math.round(width * 0.35)} ${Math.round(height * 0.62)} ${Math.round(width * 0.72)} ${Math.round(height * 0.78)} T ${width} ${Math.round(height * 0.62)} L ${width} ${height} L 0 ${height} Z" fill="${a}" opacity="0.25"/>
      <circle cx="${Math.round(width * 0.75)}" cy="${Math.round(height * 0.4)}" r="${Math.round(height * 0.14)}" fill="#FFFFFF" opacity="0.1"/>
    `;
  } else if (motif === 'rocket') {
    const cx = Math.round(width * 0.76);
    const cy = Math.round(height * 0.48);
    artwork = `
      <circle cx="${cx}" cy="${cy}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.2"/>
      <path d="M ${Math.round(width * 0.44)} ${Math.round(height * 0.92)} Q ${Math.round(width * 0.68)} ${Math.round(height * 0.56)} ${Math.round(width * 0.88)} ${Math.round(height * 0.16)}" fill="none" stroke="${a}" stroke-width="5" stroke-dasharray="10 10" opacity="0.72"/>
      <polygon points="${Math.round(width * 0.90)},${Math.round(height * 0.13)} ${Math.round(width * 0.84)},${Math.round(height * 0.23)} ${Math.round(width * 0.91)},${Math.round(height * 0.24)}" fill="#FFFFFF" opacity="0.95"/>
      <circle cx="${Math.round(width * 0.52)}" cy="${Math.round(height * 0.80)}" r="10" fill="#FFFFFF" opacity="0.8"/>
      <circle cx="${Math.round(width * 0.68)}" cy="${Math.round(height * 0.55)}" r="12" fill="${a}" opacity="0.9"/>
      <circle cx="${Math.round(width * 0.81)}" cy="${Math.round(height * 0.30)}" r="8" fill="#FFFFFF" opacity="0.8"/>
    `;
  } else {
    // Clean modern architectural/business/education/abstract geometric layers
    artwork = `
      <circle cx="${Math.round(width * 0.84)}" cy="${Math.round(height * 0.24)}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.28"/>
      <circle cx="${Math.round(width * 0.68)}" cy="${Math.round(height * 0.84)}" r="${Math.round(height * 0.34)}" fill="${a}" opacity="0.22"/>
      <rect x="${Math.round(width * 0.62)}" y="${Math.round(height * 0.18)}" width="${Math.round(width * 0.26)}" height="${Math.round(height * 0.56)}" rx="28" transform="rotate(-14 ${Math.round(width * 0.75)} ${Math.round(height * 0.46)})" fill="#FFFFFF" opacity="0.09" stroke="#FFFFFF" stroke-width="1.5" stroke-opacity="0.2"/>
      <rect x="${Math.round(width * 0.68)}" y="${Math.round(height * 0.26)}" width="${Math.round(width * 0.2)}" height="${Math.round(height * 0.42)}" rx="24" transform="rotate(10 ${Math.round(width * 0.78)} ${Math.round(height * 0.47)})" fill="${a}" opacity="0.2"/>
      <circle cx="${Math.round(width * 0.58)}" cy="${Math.round(height * 0.28)}" r="10" fill="${a}" opacity="0.85"/>
      <circle cx="${Math.round(width * 0.90)}" cy="${Math.round(height * 0.68)}" r="14" fill="#FFFFFF" opacity="0.25"/>
    `;
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${pd}"/>
          <stop offset="58%" stop-color="${p}"/>
          <stop offset="100%" stop-color="${s}"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      ${artwork}
      <rect x="0" y="${height - 8}" width="${width}" height="8" fill="${a}"/>
    </svg>
  `;

  return renderSvgToPng(svg, width);
}

export function renderAccentPanelPng(
  theme: ThemePalette,
  motif: VisualMotif,
  seedText: string,
  width = 320,
  height = 540,
): Buffer {
  return renderHeroVisualPng(theme, motif, seedText, width, height);
}

function formatCompactNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)} млрд`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} млн`;
  if (abs >= 10_000) return `${(val / 1_000).toFixed(0)} тыс`;
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(1);
}

function truncateLabel(text: string, maxLen: number): string {
  const s = String(text ?? '').trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export function renderChartPng(
  chart: ChartSpec,
  theme: ThemePalette,
  width = 900,
  height = 460,
): Buffer {
  const labels = (chart.labels || []).slice(0, 16);
  const series = (chart.series || []).slice(0, 5);
  if (labels.length === 0 || series.length === 0) {
    return renderHeroVisualPng(theme, 'analytics', chart.title || 'chart', width, height);
  }

  const colors = series.map((s, idx) =>
    s.color && /^#?[0-9a-fA-F]{6}$/.test(s.color)
      ? `#${s.color.replace('#', '')}`
      : `#${theme.chartColors[idx % theme.chartColors.length]}`,
  );

  const bg = '#FFFFFF';
  const titleColor = `#${theme.textDark}`;
  const mutedColor = `#${theme.textMuted}`;
  const borderColor = `#${theme.border}`;

  let innerSvg = '';
  const unitSuffix = chart.unit ? ` ${chart.unit}` : '';

  if (chart.type === 'pie') {
    const vals = labels.map((_, i) => Math.max(0, Number(series[0].values[i]) || 0));
    const total = vals.reduce((acc, v) => acc + v, 0) || 1;
    const cx = Math.round(width * 0.31);
    const cy = Math.round(height * 0.56);
    const outerR = Math.round(Math.min(width * 0.22, height * 0.34));
    const innerR = Math.round(outerR * 0.52);

    let angle = -Math.PI / 2;
    const slices: string[] = [];
    const legendItems: string[] = [];

    for (let i = 0; i < labels.length; i++) {
      const val = vals[i];
      const frac = val / total;
      const sweep = Math.max(0.001, frac * Math.PI * 2);
      const endAngle = angle + sweep;
      const x1 = cx + outerR * Math.cos(angle);
      const y1 = cy + outerR * Math.sin(angle);
      const x2 = cx + outerR * Math.cos(endAngle);
      const y2 = cy + outerR * Math.sin(endAngle);
      const ix1 = cx + innerR * Math.cos(endAngle);
      const iy1 = cy + innerR * Math.sin(endAngle);
      const ix2 = cx + innerR * Math.cos(angle);
      const iy2 = cy + innerR * Math.sin(angle);
      const largeArc = sweep > Math.PI ? 1 : 0;
      const sliceColor = `#${theme.chartColors[i % theme.chartColors.length]}`;

      if (frac >= 0.999) {
        slices.push(
          `<circle cx="${cx}" cy="${cy}" r="${outerR}" fill="${sliceColor}"/>`,
          `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="${bg}"/>`,
        );
      } else {
        slices.push(
          `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${ix1.toFixed(1)} ${iy1.toFixed(1)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2.toFixed(1)} ${iy2.toFixed(1)} Z" fill="${sliceColor}" stroke="#FFFFFF" stroke-width="2"/>`,
        );
      }

      const ly = Math.round(height * 0.24 + i * 28);
      if (ly < height - 24) {
        const pct = Math.round(frac * 100);
        legendItems.push(`
          <rect x="${Math.round(width * 0.56)}" y="${ly - 11}" width="14" height="14" rx="4" fill="${sliceColor}"/>
          <text x="${Math.round(width * 0.56) + 22}" y="${ly}" font-family="DejaVu Sans" font-size="14" fill="${titleColor}">${escapeXml(truncateLabel(labels[i], 24))}</text>
          <text x="${width - 36}" y="${ly}" text-anchor="end" font-family="DejaVu Sans" font-size="14" font-weight="bold" fill="${mutedColor}">${escapeXml(formatCompactNumber(val) + unitSuffix)} (${pct}%)</text>
        `);
      }

      angle = endAngle;
    }

    innerSvg = `
      ${slices.join('')}
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-family="DejaVu Sans" font-size="12" fill="${mutedColor}">Всего</text>
      <text x="${cx}" y="${cy + 18}" text-anchor="middle" font-family="DejaVu Sans" font-size="18" font-weight="bold" fill="${titleColor}">${escapeXml(formatCompactNumber(total))}</text>
      ${legendItems.join('')}
    `;
  } else if (chart.type === 'bar') {
    // Horizontal bar chart
    const padL = 190;
    const padR = 72;
    const padT = series.length > 1 ? 92 : 70;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxVal = Math.max(
      1,
      ...series.flatMap((s) => labels.map((_, i) => Number(s.values[i]) || 0)),
    );
    const groupH = plotH / labels.length;
    const barH = Math.max(8, Math.min(28, (groupH * 0.72) / series.length));

    const parts: string[] = [];
    for (let g = 0; g <= 4; g++) {
      const gx = padL + (plotW / 4) * g;
      const gVal = (maxVal / 4) * g;
      parts.push(
        `<line x1="${gx.toFixed(1)}" y1="${padT}" x2="${gx.toFixed(1)}" y2="${padT + plotH}" stroke="${borderColor}" stroke-dasharray="${g === 0 ? '' : '4 4'}"/>`,
        `<text x="${gx.toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" font-family="DejaVu Sans" font-size="11" fill="${mutedColor}">${escapeXml(formatCompactNumber(gVal))}</text>`,
      );
    }

    for (let i = 0; i < labels.length; i++) {
      const groupCenter = padT + i * groupH + groupH / 2;
      parts.push(
        `<text x="${padL - 12}" y="${(groupCenter + 4).toFixed(1)}" text-anchor="end" font-family="DejaVu Sans" font-size="12" fill="${titleColor}">${escapeXml(truncateLabel(labels[i], 24))}</text>`,
      );
      for (let sIdx = 0; sIdx < series.length; sIdx++) {
        const val = Math.max(0, Number(series[sIdx].values[i]) || 0);
        const bw = (val / maxVal) * plotW;
        const by = groupCenter - (series.length * barH) / 2 + sIdx * barH;
        parts.push(
          `<rect x="${padL}" y="${by.toFixed(1)}" width="${Math.max(2, bw).toFixed(1)}" height="${(barH - 2).toFixed(1)}" rx="4" fill="${colors[sIdx]}"/>`,
          `<text x="${(padL + bw + 6).toFixed(1)}" y="${(by + barH * 0.65).toFixed(1)}" font-family="DejaVu Sans" font-size="11" font-weight="bold" fill="${mutedColor}">${escapeXml(formatCompactNumber(val) + unitSuffix)}</text>`,
        );
      }
    }
    innerSvg = parts.join('');
  } else {
    // Column or Line chart
    const padL = 68;
    const padR = 32;
    const padT = series.length > 1 ? 94 : 72;
    const padB = 64;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxVal = Math.max(
      1,
      ...series.flatMap((s) => labels.map((_, i) => Number(s.values[i]) || 0)),
    );
    const niceMax = maxVal * 1.15;

    const parts: string[] = [];
    for (let g = 0; g <= 4; g++) {
      const gy = padT + plotH - (plotH / 4) * g;
      const gVal = (niceMax / 4) * g;
      parts.push(
        `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${padL + plotW}" y2="${gy.toFixed(1)}" stroke="${borderColor}" stroke-dasharray="${g === 0 ? '' : '4 4'}"/>`,
        `<text x="${padL - 10}" y="${(gy + 4).toFixed(1)}" text-anchor="end" font-family="DejaVu Sans" font-size="11" fill="${mutedColor}">${escapeXml(formatCompactNumber(gVal))}</text>`,
      );
    }

    const slotW = plotW / labels.length;
    for (let i = 0; i < labels.length; i++) {
      const lx = padL + i * slotW + slotW / 2;
      parts.push(
        `<text x="${lx.toFixed(1)}" y="${padT + plotH + 22}" text-anchor="middle" font-family="DejaVu Sans" font-size="11" fill="${titleColor}">${escapeXml(truncateLabel(labels[i], labels.length > 8 ? 10 : 14))}</text>`,
      );
    }

    if (chart.type === 'line') {
      for (let sIdx = 0; sIdx < series.length; sIdx++) {
        const pts = labels.map((_, i) => {
          const val = Math.max(0, Number(series[sIdx].values[i]) || 0);
          const x = padL + i * slotW + slotW / 2;
          const y = padT + plotH - (val / niceMax) * plotH;
          return { x, y, val };
        });
        const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        if (sIdx === 0) {
          const area = `${padL + slotW / 2},${padT + plotH} ${poly} ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH}`;
          parts.push(`<polygon points="${area}" fill="${colors[sIdx]}" opacity="0.12"/>`);
        }
        parts.push(
          `<polyline points="${poly}" fill="none" stroke="${colors[sIdx]}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`,
        );
        for (const pt of pts) {
          parts.push(
            `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="5" fill="#FFFFFF" stroke="${colors[sIdx]}" stroke-width="2.5"/>`,
          );
          if (labels.length <= 10 && series.length <= 2) {
            parts.push(
              `<text x="${pt.x.toFixed(1)}" y="${(pt.y - 10).toFixed(1)}" text-anchor="middle" font-family="DejaVu Sans" font-size="11" font-weight="bold" fill="${colors[sIdx]}">${escapeXml(formatCompactNumber(pt.val))}</text>`,
            );
          }
        }
      }
    } else {
      const barGroupW = slotW * 0.72;
      const bw = Math.max(8, Math.min(48, barGroupW / series.length));
      for (let i = 0; i < labels.length; i++) {
        const cx = padL + i * slotW + slotW / 2;
        for (let sIdx = 0; sIdx < series.length; sIdx++) {
          const val = Math.max(0, Number(series[sIdx].values[i]) || 0);
          const bh = (val / niceMax) * plotH;
          const bx = cx - (series.length * bw) / 2 + sIdx * bw;
          const by = padT + plotH - bh;
          parts.push(
            `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(4, bw - 3).toFixed(1)}" height="${Math.max(2, bh).toFixed(1)}" rx="5" fill="${colors[sIdx]}"/>`,
          );
          if (labels.length <= 10 && series.length <= 2) {
            parts.push(
              `<text x="${(bx + bw / 2 - 1.5).toFixed(1)}" y="${(by - 6).toFixed(1)}" text-anchor="middle" font-family="DejaVu Sans" font-size="11" font-weight="bold" fill="${mutedColor}">${escapeXml(formatCompactNumber(val))}</text>`,
            );
          }
        }
      }
    }

    innerSvg = parts.join('');
  }

  let legendTopSvg = '';
  if (chart.type !== 'pie' && series.length > 1) {
    let lx = 32;
    legendTopSvg = series
      .map((s, idx) => {
        const label = truncateLabel(s.name || `Серия ${idx + 1}`, 22);
        const item = `
          <rect x="${lx}" y="47" width="12" height="12" rx="3" fill="${colors[idx]}"/>
          <text x="${lx + 18}" y="58" font-family="DejaVu Sans" font-size="12" fill="${mutedColor}">${escapeXml(label)}</text>
        `;
        lx += 36 + label.length * 7.2;
        return item;
      })
      .join('');
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect x="0" y="0" width="${width}" height="${height}" rx="16" fill="${bg}" stroke="${borderColor}" stroke-width="1.5"/>
      <rect x="0" y="0" width="${width}" height="6" fill="#${theme.secondary}"/>
      <text x="32" y="36" font-family="DejaVu Sans" font-size="18" font-weight="bold" fill="${titleColor}">${escapeXml(truncateLabel(chart.title || 'Диаграмма', 64))}</text>
      ${legendTopSvg}
      ${innerSvg}
    </svg>
  `;

  return renderSvgToPng(svg, width);
}
