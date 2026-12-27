import fs from 'fs';
import { Resvg } from '@resvg/resvg-js';
import type {
  ChartSpec,
  FileThemeId,
  PresentationBulletStyle,
  PresentationCoverStyle,
  PresentationDesignStyle,
  PresentationFontStyle,
  SlideAnimationStyle,
  SlideTransitionStyle,
  VisualMotif,
} from './fileTypes.ts';

export interface ThemePalette {
  id: FileThemeId;
  nameRu: string;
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
  displayFont: string;
  bodyFont: string;
  fontStyle: PresentationFontStyle;
  defaultTransition: SlideTransitionStyle;
  defaultAnimation: SlideAnimationStyle;
  isDarkSlides?: boolean;
}

export const THEME_PALETTES: Record<FileThemeId, ThemePalette> = {
  terracotta: {
    id: 'terracotta',
    nameRu: 'Терракота',
    primary: '9A3F2B',
    primaryDark: '4A1D14',
    secondary: 'C85A3B',
    accent: 'E09F3E',
    accentSoft: 'FBECE6',
    bgLight: 'FBF6F1',
    bgDark: '2B1410',
    surface: 'FFFFFF',
    surfaceAlt: 'F6EDE4',
    border: 'E7D5C6',
    textDark: '2B1E1A',
    textMuted: '6E584F',
    textLight: 'FBF6F1',
    chartColors: ['C85A3B', 'E09F3E', '9A3F2B', '6A7B5A', 'B06C59', '3D5A5B'],
    displayFont: 'Georgia',
    bodyFont: 'Segoe UI',
    fontStyle: 'editorial',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  crimson: {
    id: 'crimson',
    nameRu: 'Бордо и золото',
    primary: '7F1D32',
    primaryDark: '3B0D18',
    secondary: 'A82843',
    accent: 'D4A359',
    accentSoft: 'F9ECEF',
    bgLight: 'FAF7F6',
    bgDark: '260A12',
    surface: 'FFFFFF',
    surfaceAlt: 'F4ECEE',
    border: 'E3CED3',
    textDark: '271318',
    textMuted: '6B535A',
    textLight: 'FDF7F8',
    chartColors: ['A82843', 'D4A359', '7F1D32', '6D4C41', 'C96F63', '2F4858'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Calibri',
    fontStyle: 'classic',
    defaultTransition: 'editorial',
    defaultAnimation: 'cascade',
  },
  emerald: {
    id: 'emerald',
    nameRu: 'Изумруд',
    primary: '065F46',
    primaryDark: '022C22',
    secondary: '059669',
    accent: '34D399',
    accentSoft: 'D1FAE5',
    bgLight: 'F6FAF8',
    bgDark: '05261C',
    surface: 'FFFFFF',
    surfaceAlt: 'ECFDF5',
    border: 'BFEAD5',
    textDark: '063B2C',
    textMuted: '4B635B',
    textLight: 'F0FDF4',
    chartColors: ['059669', '10B981', '0F766E', 'D97706', '34D399', '065F46'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Calibri',
    fontStyle: 'geometric',
    defaultTransition: 'smooth',
    defaultAnimation: 'cascade',
  },
  sage: {
    id: 'sage',
    nameRu: 'Олива и камень',
    primary: '3F513A',
    primaryDark: '232E20',
    secondary: '62795A',
    accent: 'C68B59',
    accentSoft: 'EDF2EB',
    bgLight: 'F7F6F2',
    bgDark: '1C241A',
    surface: 'FFFFFF',
    surfaceAlt: 'EFEFE9',
    border: 'D4D9CE',
    textDark: '252C23',
    textMuted: '5D6659',
    textLight: 'F7F6F2',
    chartColors: ['62795A', 'C68B59', '3F513A', '8FA086', '9E6B43', '4A6064'],
    displayFont: 'Georgia',
    bodyFont: 'Verdana',
    fontStyle: 'editorial',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  sunset: {
    id: 'sunset',
    nameRu: 'Закат',
    primary: '9A3412',
    primaryDark: '431407',
    secondary: 'EA580C',
    accent: 'F59E0B',
    accentSoft: 'FFEDD5',
    bgLight: 'FFFCF7',
    bgDark: '241008',
    surface: 'FFFFFF',
    surfaceAlt: 'FFF4E8',
    border: 'F7D4AE',
    textDark: '261914',
    textMuted: '6E5549',
    textLight: 'FFF7ED',
    chartColors: ['EA580C', 'F59E0B', 'DC2626', 'FB923C', '0F766E', '7C2D12'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'energetic',
    defaultAnimation: 'slide',
  },
  coral: {
    id: 'coral',
    nameRu: 'Коралл и слива',
    primary: '5B2145',
    primaryDark: '2F1024',
    secondary: 'E14F67',
    accent: 'F59E7B',
    accentSoft: 'FDECEF',
    bgLight: 'FFF9F8',
    bgDark: '291020',
    surface: 'FFFFFF',
    surfaceAlt: 'FCEEF1',
    border: 'F2CFD6',
    textDark: '2D1423',
    textMuted: '6E5262',
    textLight: 'FFF7F8',
    chartColors: ['E14F67', 'F59E7B', '5B2145', 'C084FC', 'F59E0B', '14B8A6'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'modern',
    defaultTransition: 'energetic',
    defaultAnimation: 'zoom',
  },
  amber: {
    id: 'amber',
    nameRu: 'Янтарь и графит',
    primary: '292524',
    primaryDark: '141211',
    secondary: 'D97706',
    accent: 'F59E0B',
    accentSoft: 'FEF3C7',
    bgLight: 'FAF8F5',
    bgDark: '181614',
    surface: 'FFFFFF',
    surfaceAlt: 'F3EFEA',
    border: 'E4DACB',
    textDark: '1C1917',
    textMuted: '645C54',
    textLight: 'FAFAF9',
    chartColors: ['D97706', '292524', 'F59E0B', 'B45309', '78716C', '0F766E'],
    displayFont: 'Segoe UI',
    bodyFont: 'Tahoma',
    fontStyle: 'executive',
    defaultTransition: 'dynamic',
    defaultAnimation: 'cascade',
  },
  gold: {
    id: 'gold',
    nameRu: 'Премиум золото',
    primary: '2B2118',
    primaryDark: '140F0B',
    secondary: 'B68D40',
    accent: 'D6AD60',
    accentSoft: 'F7F0DF',
    bgLight: 'FAF7F0',
    bgDark: '14100C',
    surface: 'FFFFFF',
    surfaceAlt: 'F3ECE0',
    border: 'E1D4BE',
    textDark: '231B13',
    textMuted: '6B5F52',
    textLight: 'FBF8F2',
    chartColors: ['B68D40', '2B2118', 'D6AD60', '8C6D3F', '6E473B', '4A5D5E'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Georgia',
    fontStyle: 'classic',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
    isDarkSlides: true,
  },
  noir: {
    id: 'noir',
    nameRu: 'Чёрный неон',
    primary: '141416',
    primaryDark: '09090B',
    secondary: 'E4572E',
    accent: 'F3A712',
    accentSoft: '27242A',
    bgLight: '111113',
    bgDark: '09090B',
    surface: '1C1C21',
    surfaceAlt: '232329',
    border: '33333C',
    textDark: 'F4F4F5',
    textMuted: 'A1A1AA',
    textLight: 'FAFAFA',
    chartColors: ['F3A712', 'E4572E', '29BF89', 'A78BFA', '38BDF8', 'FB7185'],
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'zoom',
    isDarkSlides: true,
  },
  lavender: {
    id: 'lavender',
    nameRu: 'Лаванда и пурпур',
    primary: '5B2D6E',
    primaryDark: '2E123B',
    secondary: '8E44AD',
    accent: 'E07A9A',
    accentSoft: 'F4ECF8',
    bgLight: 'FAF7FC',
    bgDark: '241030',
    surface: 'FFFFFF',
    surfaceAlt: 'F3ECF7',
    border: 'DFCEE8',
    textDark: '2A1436',
    textMuted: '6A5675',
    textLight: 'FBF8FD',
    chartColors: ['8E44AD', 'E07A9A', '5B2D6E', 'F59E0B', '14B8A6', 'B565D9'],
    displayFont: 'Georgia',
    bodyFont: 'Calibri',
    fontStyle: 'editorial',
    defaultTransition: 'smooth',
    defaultAnimation: 'cascade',
  },
  arctic: {
    id: 'arctic',
    nameRu: 'Бирюза и графит',
    primary: '115E59',
    primaryDark: '083330',
    secondary: '0D9488',
    accent: 'F97316',
    accentSoft: 'CCFBF1',
    bgLight: 'F5FAFA',
    bgDark: '072726',
    surface: 'FFFFFF',
    surfaceAlt: 'EBF5F4',
    border: 'BCE0DC',
    textDark: '122E2D',
    textMuted: '4E6B69',
    textLight: 'F0FDFA',
    chartColors: ['0D9488', 'F97316', '115E59', '14B8A6', 'EAB308', '475569'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'slide',
  },
  minimal: {
    id: 'minimal',
    nameRu: 'Минимализм',
    primary: '18181B',
    primaryDark: '09090B',
    secondary: '52525B',
    accent: 'DC2626',
    accentSoft: 'F4F4F5',
    bgLight: 'FFFFFF',
    bgDark: '141416',
    surface: 'FFFFFF',
    surfaceAlt: 'F4F4F5',
    border: 'E4E4E7',
    textDark: '18181B',
    textMuted: '52525B',
    textLight: 'FAFAFA',
    chartColors: ['18181B', 'DC2626', '52525B', 'D97706', 'A1A1AA', '0F766E'],
    displayFont: 'Verdana',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'minimal',
    defaultAnimation: 'subtle',
  },
  cinnamon: {
    id: 'cinnamon',
    nameRu: 'Корица и крем',
    primary: '7A3E2D',
    primaryDark: '3A1B12',
    secondary: 'B56143',
    accent: 'E2A86C',
    accentSoft: 'F7ECE3',
    bgLight: 'FCF8F3',
    bgDark: '28140E',
    surface: 'FFFFFF',
    surfaceAlt: 'F5ECE2',
    border: 'E4D1BF',
    textDark: '2E1B15',
    textMuted: '6E544B',
    textLight: 'FCF8F3',
    chartColors: ['B56143', 'E2A86C', '7A3E2D', '8B6F5C', 'C87D55', '4A635D'],
    displayFont: 'Georgia',
    bodyFont: 'Calibri',
    fontStyle: 'editorial',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  rust: {
    id: 'rust',
    nameRu: 'Ржавый медный',
    primary: '8F341E',
    primaryDark: '40150A',
    secondary: 'C84B31',
    accent: 'EC8F5E',
    accentSoft: 'FDEAE3',
    bgLight: 'FBF5F2',
    bgDark: '240E08',
    surface: 'FFFFFF',
    surfaceAlt: 'F4E9E3',
    border: 'E3CEC3',
    textDark: '2A1713',
    textMuted: '6D5048',
    textLight: 'FDF6F3',
    chartColors: ['C84B31', 'EC8F5E', '8F341E', '2D4263', 'D97706', '64748B'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'dynamic',
    defaultAnimation: 'slide',
  },
  sand: {
    id: 'sand',
    nameRu: 'Песок и дюна',
    primary: '6E563B',
    primaryDark: '36291B',
    secondary: 'A8875E',
    accent: 'D9A05B',
    accentSoft: 'F4EEE4',
    bgLight: 'FAF7F1',
    bgDark: '221B13',
    surface: 'FFFFFF',
    surfaceAlt: 'F1EAE0',
    border: 'DED3C2',
    textDark: '2B231A',
    textMuted: '6E6151',
    textLight: 'FAF7F1',
    chartColors: ['A8875E', 'D9A05B', '6E563B', '7C9070', 'B87333', '5C6B73'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Segoe UI',
    fontStyle: 'classic',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  espresso: {
    id: 'espresso',
    nameRu: 'Эспрессо и латте',
    primary: '4A3228',
    primaryDark: '241611',
    secondary: '8C5E46',
    accent: 'D4A373',
    accentSoft: 'F3EAE1',
    bgLight: 'FAF5EE',
    bgDark: '1D130F',
    surface: 'FFFFFF',
    surfaceAlt: 'F1E7DC',
    border: 'DDD0C2',
    textDark: '2B1C16',
    textMuted: '6E584F',
    textLight: 'FAF5EE',
    chartColors: ['8C5E46', 'D4A373', '4A3228', '606C38', 'BC6C25', '7F5539'],
    displayFont: 'Book Antiqua',
    bodyFont: 'Calibri',
    fontStyle: 'refined',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  mahogany: {
    id: 'mahogany',
    nameRu: 'Красное дерево',
    primary: '6B2723',
    primaryDark: '33110F',
    secondary: 'A23E37',
    accent: 'DE9E5D',
    accentSoft: 'F7EAE8',
    bgLight: 'FAF5F4',
    bgDark: '240C0B',
    surface: 'FFFFFF',
    surfaceAlt: 'F2E8E6',
    border: 'E0CAC6',
    textDark: '2B1614',
    textMuted: '6D504D',
    textLight: 'FAF5F4',
    chartColors: ['A23E37', 'DE9E5D', '6B2723', '5A7D7C', 'C06C52', '8D6E63'],
    displayFont: 'Cambria',
    bodyFont: 'Tahoma',
    fontStyle: 'executive',
    defaultTransition: 'editorial',
    defaultAnimation: 'cascade',
  },
  ruby: {
    id: 'ruby',
    nameRu: 'Рубин',
    primary: '9B1B30',
    primaryDark: '4A0A16',
    secondary: 'D12C48',
    accent: 'F48B94',
    accentSoft: 'FDECEF',
    bgLight: 'FFF8F9',
    bgDark: '290810',
    surface: 'FFFFFF',
    surfaceAlt: 'FCEEF0',
    border: 'F0CCD2',
    textDark: '2D1016',
    textMuted: '704B53',
    textLight: 'FFF8F9',
    chartColors: ['D12C48', 'F48B94', '9B1B30', 'E09F3E', '4A4E69', '2A9D8F'],
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'energetic',
    defaultAnimation: 'zoom',
  },
  rosewood: {
    id: 'rosewood',
    nameRu: 'Пыльная роза',
    primary: '7B4B5A',
    primaryDark: '3D222B',
    secondary: 'B56E82',
    accent: 'E2B19C',
    accentSoft: 'F8EEF1',
    bgLight: 'FCF8F9',
    bgDark: '2A171E',
    surface: 'FFFFFF',
    surfaceAlt: 'F5EBEE',
    border: 'E4CFD6',
    textDark: '311C23',
    textMuted: '735862',
    textLight: 'FCF8F9',
    chartColors: ['B56E82', 'E2B19C', '7B4B5A', '8FA086', 'C896A6', '5C6B73'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Segoe UI',
    fontStyle: 'classic',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  burgundy: {
    id: 'burgundy',
    nameRu: 'Винный бархат',
    primary: '561C24',
    primaryDark: '2B0D11',
    secondary: '8C2F39',
    accent: 'E8D8C4',
    accentSoft: 'F5EDEE',
    bgLight: 'FAF6F3',
    bgDark: '210A0E',
    surface: 'FFFFFF',
    surfaceAlt: 'F2ECEA',
    border: 'DECBC7',
    textDark: '261114',
    textMuted: '6B5154',
    textLight: 'FAF6F3',
    chartColors: ['8C2F39', 'C7A27C', '561C24', 'B56576', '6D597A', '355070'],
    displayFont: 'Book Antiqua',
    bodyFont: 'Calibri',
    fontStyle: 'refined',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  blush: {
    id: 'blush',
    nameRu: 'Пудра и персик',
    primary: '8E4A5D',
    primaryDark: '4A222E',
    secondary: 'D97B8D',
    accent: 'F6B092',
    accentSoft: 'FDF0F3',
    bgLight: 'FFFAFA',
    bgDark: '2B141B',
    surface: 'FFFFFF',
    surfaceAlt: 'FAEEF0',
    border: 'EFD1D7',
    textDark: '361B23',
    textMuted: '7A5B64',
    textLight: 'FFFAFA',
    chartColors: ['D97B8D', 'F6B092', '8E4A5D', 'C084FC', 'F59E0B', '52B788'],
    displayFont: 'Georgia',
    bodyFont: 'Segoe UI',
    fontStyle: 'editorial',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  fuchsia: {
    id: 'fuchsia',
    nameRu: 'Яркая фуксия',
    primary: '86198F',
    primaryDark: '440A4A',
    secondary: 'D946EF',
    accent: 'FB7185',
    accentSoft: 'FAE8FF',
    bgLight: 'FDF7FF',
    bgDark: '240829',
    surface: 'FFFFFF',
    surfaceAlt: 'F8ECFC',
    border: 'E8C7F0',
    textDark: '2D0C33',
    textMuted: '6E4D75',
    textLight: 'FDF7FF',
    chartColors: ['D946EF', 'FB7185', '86198F', 'F59E0B', '14B8A6', '6366F1'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'energetic',
    defaultAnimation: 'zoom',
  },
  apricot: {
    id: 'apricot',
    nameRu: 'Абрикос',
    primary: 'B45309',
    primaryDark: '572604',
    secondary: 'F97316',
    accent: 'FBBF24',
    accentSoft: 'FFF0E5',
    bgLight: 'FFFAF5',
    bgDark: '291506',
    surface: 'FFFFFF',
    surfaceAlt: 'FEF1E5',
    border: 'F6D3B3',
    textDark: '2D1A0B',
    textMuted: '735945',
    textLight: 'FFFAF5',
    chartColors: ['F97316', 'FBBF24', 'B45309', 'EF4444', '10B981', '64748B'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Calibri',
    fontStyle: 'geometric',
    defaultTransition: 'smooth',
    defaultAnimation: 'slide',
  },
  saffron: {
    id: 'saffron',
    nameRu: 'Шафран и уголь',
    primary: '9C6B00',
    primaryDark: '3D2A00',
    secondary: 'EAB308',
    accent: 'F97316',
    accentSoft: 'FEF9C3',
    bgLight: 'FCFBF5',
    bgDark: '1F1B12',
    surface: 'FFFFFF',
    surfaceAlt: 'F6F2E4',
    border: 'E6DCBC',
    textDark: '241F13',
    textMuted: '6B6148',
    textLight: 'FCFBF5',
    chartColors: ['EAB308', 'F97316', '9C6B00', '292524', '0F766E', 'DC2626'],
    displayFont: 'Verdana',
    bodyFont: 'Segoe UI',
    fontStyle: 'humanist',
    defaultTransition: 'dynamic',
    defaultAnimation: 'cascade',
  },
  honey: {
    id: 'honey',
    nameRu: 'Мёд и шалфей',
    primary: '8A5A1E',
    primaryDark: '3E280B',
    secondary: 'D49A3A',
    accent: '6B8E67',
    accentSoft: 'FBF3E2',
    bgLight: 'FDF9F0',
    bgDark: '241A0B',
    surface: 'FFFFFF',
    surfaceAlt: 'F5EEE0',
    border: 'E3D6BE',
    textDark: '2C2012',
    textMuted: '6E5E49',
    textLight: 'FDF9F0',
    chartColors: ['D49A3A', '6B8E67', '8A5A1E', 'C87D55', '3D5A5B', 'B56E82'],
    displayFont: 'Georgia',
    bodyFont: 'Calibri',
    fontStyle: 'editorial',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  copper: {
    id: 'copper',
    nameRu: 'Медь и сланец',
    primary: '3B3E45',
    primaryDark: '1B1D21',
    secondary: 'B86B43',
    accent: 'E09F70',
    accentSoft: 'F5ECE6',
    bgLight: 'F7F5F3',
    bgDark: '181A1E',
    surface: 'FFFFFF',
    surfaceAlt: 'EDE9E5',
    border: 'D8D1CB',
    textDark: '23252A',
    textMuted: '5D616A',
    textLight: 'F7F5F3',
    chartColors: ['B86B43', '3B3E45', 'E09F70', '5B8A8A', '8C5E46', '9CA3AF'],
    displayFont: 'Cambria',
    bodyFont: 'Segoe UI',
    fontStyle: 'executive',
    defaultTransition: 'editorial',
    defaultAnimation: 'cascade',
  },
  olive: {
    id: 'olive',
    nameRu: 'Оливковый сад',
    primary: '4A5D23',
    primaryDark: '232D0F',
    secondary: '718C3A',
    accent: 'DDA15E',
    accentSoft: 'F0F4E6',
    bgLight: 'F8FAF4',
    bgDark: '19200D',
    surface: 'FFFFFF',
    surfaceAlt: 'EFF3E6',
    border: 'D4DDC2',
    textDark: '212912',
    textMuted: '5D6949',
    textLight: 'F8FAF4',
    chartColors: ['718C3A', 'DDA15E', '4A5D23', 'BC6C25', '606C38', '8FA086'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Calibri',
    fontStyle: 'classic',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  forest: {
    id: 'forest',
    nameRu: 'Хвойный лес',
    primary: '1B4332',
    primaryDark: '0B1F16',
    secondary: '2D6A4F',
    accent: '95D5B2',
    accentSoft: 'E6F4EC',
    bgLight: 'F4F9F6',
    bgDark: '0D2118',
    surface: 'FFFFFF',
    surfaceAlt: 'E9F3ED',
    border: 'C3DACD',
    textDark: '122B20',
    textMuted: '4B665A',
    textLight: 'F4F9F6',
    chartColors: ['2D6A4F', '74C69D', '1B4332', 'D4A373', '52B788', '40916C'],
    displayFont: 'Georgia',
    bodyFont: 'Segoe UI',
    fontStyle: 'editorial',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  mint: {
    id: 'mint',
    nameRu: 'Свежая мята',
    primary: '0F766E',
    primaryDark: '063B37',
    secondary: '14B8A6',
    accent: 'F59E0B',
    accentSoft: 'E6FBF7',
    bgLight: 'F4FDFB',
    bgDark: '062926',
    surface: 'FFFFFF',
    surfaceAlt: 'E7F7F4',
    border: 'BCE7DF',
    textDark: '0C3330',
    textMuted: '496E6B',
    textLight: 'F4FDFB',
    chartColors: ['14B8A6', 'F59E0B', '0F766E', '2DD4BF', 'FB7185', '3B82F6'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Calibri',
    fontStyle: 'geometric',
    defaultTransition: 'smooth',
    defaultAnimation: 'slide',
  },
  matcha: {
    id: 'matcha',
    nameRu: 'Матча и молоко',
    primary: '556B2F',
    primaryDark: '293516',
    secondary: '809A52',
    accent: 'E2C799',
    accentSoft: 'F2F5EC',
    bgLight: 'F9FAF6',
    bgDark: '1D2610',
    surface: 'FFFFFF',
    surfaceAlt: 'F0F3E9',
    border: 'D5DEC7',
    textDark: '242D16',
    textMuted: '616C4E',
    textLight: 'F9FAF6',
    chartColors: ['809A52', 'D9A05B', '556B2F', 'A3B18A', 'C68B59', '6C757D'],
    displayFont: 'Book Antiqua',
    bodyFont: 'Segoe UI',
    fontStyle: 'refined',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  jade: {
    id: 'jade',
    nameRu: 'Нефрит',
    primary: '146C60',
    primaryDark: '083630',
    secondary: '219E89',
    accent: 'E76F51',
    accentSoft: 'E6F5F2',
    bgLight: 'F5FAF9',
    bgDark: '082622',
    surface: 'FFFFFF',
    surfaceAlt: 'E8F3F1',
    border: 'C0DDD8',
    textDark: '10302B',
    textMuted: '4C6B66',
    textLight: 'F5FAF9',
    chartColors: ['219E89', 'E76F51', '146C60', 'F4A261', '264653', 'E9C46A'],
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'cascade',
  },
  plum: {
    id: 'plum',
    nameRu: 'Спелая слива',
    primary: '4E2448',
    primaryDark: '261023',
    secondary: '873D7C',
    accent: 'E9967A',
    accentSoft: 'F4EBF3',
    bgLight: 'FAF6F9',
    bgDark: '210F1F',
    surface: 'FFFFFF',
    surfaceAlt: 'F2E9F1',
    border: 'DEC9DB',
    textDark: '291426',
    textMuted: '6A5167',
    textLight: 'FAF6F9',
    chartColors: ['873D7C', 'E9967A', '4E2448', 'F4A261', '2A9D8F', 'B56576'],
    displayFont: 'Palatino Linotype',
    bodyFont: 'Segoe UI',
    fontStyle: 'classic',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  violet: {
    id: 'violet',
    nameRu: 'Ультрафиолет',
    primary: '4C1D95',
    primaryDark: '230C47',
    secondary: '7C3AED',
    accent: 'F472B6',
    accentSoft: 'F3E8FF',
    bgLight: 'FAF7FF',
    bgDark: '1B0B36',
    surface: 'FFFFFF',
    surfaceAlt: 'F2ECFE',
    border: 'DACBF7',
    textDark: '231040',
    textMuted: '614E7D',
    textLight: 'FAF7FF',
    chartColors: ['7C3AED', 'F472B6', '4C1D95', '22D3EE', 'F59E0B', '10B981'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'energetic',
    defaultAnimation: 'zoom',
  },
  amethyst: {
    id: 'amethyst',
    nameRu: 'Аметист',
    primary: '6D28D9',
    primaryDark: '2E1065',
    secondary: '9333EA',
    accent: 'FBBF24',
    accentSoft: 'F5F0FF',
    bgLight: 'FBF9FF',
    bgDark: '1E0C40',
    surface: 'FFFFFF',
    surfaceAlt: 'F3EDFE',
    border: 'DFD0FA',
    textDark: '251347',
    textMuted: '635085',
    textLight: 'FBF9FF',
    chartColors: ['9333EA', 'FBBF24', '6D28D9', 'EC4899', '14B8A6', '38BDF8'],
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'slide',
  },
  orchid: {
    id: 'orchid',
    nameRu: 'Орхидея',
    primary: '7E225E',
    primaryDark: '3D0E2D',
    secondary: 'C0267D',
    accent: 'F9A8D4',
    accentSoft: 'FCECF5',
    bgLight: 'FFF8FC',
    bgDark: '26091D',
    surface: 'FFFFFF',
    surfaceAlt: 'F9EAF3',
    border: 'EBC7DC',
    textDark: '2E1023',
    textMuted: '704B62',
    textLight: 'FFF8FC',
    chartColors: ['C0267D', 'F9A8D4', '7E225E', 'A855F7', 'F59E0B', '14B8A6'],
    displayFont: 'Georgia',
    bodyFont: 'Segoe UI',
    fontStyle: 'editorial',
    defaultTransition: 'smooth',
    defaultAnimation: 'cascade',
  },
  lagoon: {
    id: 'lagoon',
    nameRu: 'Тропическая лагуна',
    primary: '0E5F6E',
    primaryDark: '063038',
    secondary: '06A7B5',
    accent: 'FF8C61',
    accentSoft: 'E6F7F9',
    bgLight: 'F4FBFD',
    bgDark: '07272E',
    surface: 'FFFFFF',
    surfaceAlt: 'E8F4F7',
    border: 'BCE0E6',
    textDark: '0E2C33',
    textMuted: '4A6970',
    textLight: 'F4FBFD',
    chartColors: ['06A7B5', 'FF8C61', '0E5F6E', 'F4A261', '2EC4B6', 'E76F51'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Calibri',
    fontStyle: 'geometric',
    defaultTransition: 'energetic',
    defaultAnimation: 'slide',
  },
  petrol: {
    id: 'petrol',
    nameRu: 'Петрол и латунь',
    primary: '1B4965',
    primaryDark: '0D2636',
    secondary: '2E738E',
    accent: 'D4A359',
    accentSoft: 'E8F1F5',
    bgLight: 'F5F8FA',
    bgDark: '0C222E',
    surface: 'FFFFFF',
    surfaceAlt: 'EBF1F5',
    border: 'C7D6DF',
    textDark: '122B3B',
    textMuted: '4D6675',
    textLight: 'F5F8FA',
    chartColors: ['2E738E', 'D4A359', '1B4965', '5FA8D3', 'B56576', '62B6CB'],
    displayFont: 'Cambria',
    bodyFont: 'Tahoma',
    fontStyle: 'executive',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  champagne: {
    id: 'champagne',
    nameRu: 'Шампань и бронза',
    primary: '5C4A38',
    primaryDark: '2B2219',
    secondary: 'A88B63',
    accent: 'D8BA8E',
    accentSoft: 'F6F1E8',
    bgLight: 'FCFAF6',
    bgDark: '1F1912',
    surface: 'FFFFFF',
    surfaceAlt: 'F3EDE2',
    border: 'E2D6C3',
    textDark: '2B221A',
    textMuted: '6E6051',
    textLight: 'FCFAF6',
    chartColors: ['A88B63', '5C4A38', 'D8BA8E', '8C6D46', '6E584F', '7C9070'],
    displayFont: 'Book Antiqua',
    bodyFont: 'Calibri',
    fontStyle: 'refined',
    defaultTransition: 'editorial',
    defaultAnimation: 'subtle',
  },
  obsidian: {
    id: 'obsidian',
    nameRu: 'Обсидиан и мята',
    primary: '101417',
    primaryDark: '080A0C',
    secondary: '10B981',
    accent: '34D399',
    accentSoft: '1B2826',
    bgLight: '0F1417',
    bgDark: '080A0C',
    surface: '171F24',
    surfaceAlt: '1D272D',
    border: '2C3B44',
    textDark: 'F1F5F9',
    textMuted: '94A3B8',
    textLight: 'F8FAFC',
    chartColors: ['34D399', '10B981', 'F59E0B', '38BDF8', 'A78BFA', 'FB7185'],
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'zoom',
    isDarkSlides: true,
  },
  graphite: {
    id: 'graphite',
    nameRu: 'Графит и лайм',
    primary: '27272A',
    primaryDark: '121214',
    secondary: '84CC16',
    accent: 'A3E635',
    accentSoft: '252B1D',
    bgLight: '141416',
    bgDark: '0C0C0E',
    surface: '1E1E22',
    surfaceAlt: '25252B',
    border: '36363E',
    textDark: 'F4F4F5',
    textMuted: 'A1A1AA',
    textLight: 'FAFAFA',
    chartColors: ['A3E635', '84CC16', 'FBBF24', '22D3EE', 'F472B6', 'A78BFA'],
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'geometric',
    defaultTransition: 'energetic',
    defaultAnimation: 'slide',
    isDarkSlides: true,
  },
  ocean: {
    id: 'ocean',
    nameRu: 'Океан',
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
    displayFont: 'Segoe UI',
    bodyFont: 'Calibri',
    fontStyle: 'modern',
    defaultTransition: 'smooth',
    defaultAnimation: 'cascade',
  },
  midnight: {
    id: 'midnight',
    nameRu: 'Полночь',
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
    displayFont: 'Trebuchet MS',
    bodyFont: 'Segoe UI',
    fontStyle: 'modern',
    defaultTransition: 'dynamic',
    defaultAnimation: 'slide',
  },
  corporate: {
    id: 'corporate',
    nameRu: 'Бизнес',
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
    displayFont: 'Cambria',
    bodyFont: 'Tahoma',
    fontStyle: 'executive',
    defaultTransition: 'smooth',
    defaultAnimation: 'subtle',
  },
  royal: {
    id: 'royal',
    nameRu: 'Индиго',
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
    chartColors: ['4F46E5', '7C3AED', 'EC4899', 'F59E0B', '06B6D4', '10B981'],
    displayFont: 'Cambria',
    bodyFont: 'Calibri',
    fontStyle: 'classic',
    defaultTransition: 'editorial',
    defaultAnimation: 'zoom',
  },
};

export const ALL_THEME_IDS = Object.keys(THEME_PALETTES) as FileThemeId[];

export const PRESENTATION_DESIGN_STYLES: PresentationDesignStyle[] = [
  'editorial',
  'modern_clean',
  'bold_geometric',
  'executive',
  'minimalist',
  'gradient_aurora',
  'ribbon_classic',
  'dark_studio',
];

export const PRESENTATION_COVER_STYLES: PresentationCoverStyle[] = [
  'left_fade',
  'split_right',
  'editorial_bottom',
  'centered_minimal',
  'diagonal_sweep',
  'corner_accent',
];

export const PRESENTATION_BULLET_STYLES: PresentationBulletStyle[] = [
  'dot',
  'bar',
  'square',
  'number',
  'pill',
];

export const PRESENTATION_FONT_STYLES: PresentationFontStyle[] = [
  'modern',
  'editorial',
  'geometric',
  'executive',
  'classic',
  'clean_sans',
  'humanist',
  'refined',
];

export const PRESENTATION_STYLE_COUNT = 1200;

export interface PresentationStylePreset {
  styleId: number;
  themeId: FileThemeId;
  palette: ThemePalette;
  designStyle: PresentationDesignStyle;
  coverStyle: PresentationCoverStyle;
  bulletStyle: PresentationBulletStyle;
  fontStyle: PresentationFontStyle;
  transitionStyle: SlideTransitionStyle;
  animationStyle: SlideAnimationStyle;
  hueShift: number;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return { h: h * 360, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360 / 360;
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, hh + 1 / 3);
    g = hue2rgb(p, q, hh);
    b = hue2rgb(p, q, hh - 1 / 3);
  }
  const toByte = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

function shiftHexHue(hex: string, degrees: number): string {
  if (!degrees || !/^[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const { h, s, l } = hexToHsl(hex);
  if (s < 0.08) return hex; // Preserve neutrals (grays, blacks, whites)
  return hslToHex(h + degrees, s, l);
}

export function shiftPaletteHue(palette: ThemePalette, degrees: number): ThemePalette {
  const d = Math.max(-24, Math.min(24, Math.round(degrees || 0)));
  if (d === 0) return palette;
  return {
    ...palette,
    primary: shiftHexHue(palette.primary, d),
    primaryDark: shiftHexHue(palette.primaryDark, d),
    secondary: shiftHexHue(palette.secondary, d),
    accent: shiftHexHue(palette.accent, d * 1.15),
    accentSoft: shiftHexHue(palette.accentSoft, d),
    chartColors: palette.chartColors.map((c, idx) => shiftHexHue(c, d + (idx % 2 === 0 ? 0 : Math.round(d * 0.4)))),
  };
}

export function getPresentationStylePreset(rawStyleId: number): PresentationStylePreset {
  const styleId = ((Math.abs(Math.floor(rawStyleId || 1)) - 1) % PRESENTATION_STYLE_COUNT) + 1;
  // Deterministic LCG permutation across all 44 palettes × 8 designStyles × 6 coverStyles × 5 bullets × 8 fonts
  const rng = seededRandom(hashSeed(`codex-style-v2:${styleId}`));
  const nonBlue = ALL_THEME_IDS.filter((id) => !['ocean', 'midnight', 'corporate', 'royal'].includes(id));
  const themeId = nonBlue[Math.floor(rng() * nonBlue.length)];
  const basePalette = THEME_PALETTES[themeId];
  const hueShift = Math.round((rng() - 0.5) * 28); // -14..+14 degrees tasteful hue tweak
  const designStyle = PRESENTATION_DESIGN_STYLES[Math.floor(rng() * PRESENTATION_DESIGN_STYLES.length)];
  const coverStyle = PRESENTATION_COVER_STYLES[Math.floor(rng() * PRESENTATION_COVER_STYLES.length)];
  const bulletStyle = PRESENTATION_BULLET_STYLES[Math.floor(rng() * PRESENTATION_BULLET_STYLES.length)];
  const fontStyle = PRESENTATION_FONT_STYLES[Math.floor(rng() * PRESENTATION_FONT_STYLES.length)];
  const transitions: SlideTransitionStyle[] = ['smooth', 'dynamic', 'editorial', 'energetic', 'minimal'];
  const animations: SlideAnimationStyle[] = ['cascade', 'subtle', 'zoom', 'slide'];
  const palette = shiftPaletteHue(basePalette, hueShift);
  const darkPalette: ThemePalette =
    designStyle === 'dark_studio' && !palette.isDarkSlides
      ? {
          ...palette,
          bgLight: palette.bgDark,
          surface: shiftHexHue('1D1E26', hueShift),
          surfaceAlt: shiftHexHue('252630', hueShift),
          border: shiftHexHue('343644', hueShift),
          textDark: 'F4F4F5',
          textMuted: 'A1A1AA',
          textLight: 'FAFAFA',
          isDarkSlides: true,
        }
      : palette;

  return {
    styleId,
    themeId,
    palette: darkPalette,
    designStyle,
    coverStyle,
    bulletStyle,
    fontStyle,
    transitionStyle: transitions[Math.floor(rng() * transitions.length)],
    animationStyle: animations[Math.floor(rng() * animations.length)],
    hueShift,
  };
}

export function getThemePalette(theme?: string): ThemePalette {
  if (theme && theme in THEME_PALETTES) {
    return THEME_PALETTES[theme as FileThemeId];
  }
  return THEME_PALETTES.terracotta;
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

export type HeroFadeMode = 'left' | 'bottom' | 'center' | 'diagonal' | 'none';

export function renderHeroVisualPng(
  theme: ThemePalette,
  motif: VisualMotif,
  seedText: string,
  width = 960,
  height = 540,
  fadeMode: HeroFadeMode = 'none',
): Buffer {
  const rand = seededRandom(hashSeed(`${motif}:${seedText}`));
  const p = `#${theme.primary}`;
  const pd = `#${theme.primaryDark}`;
  const s = `#${theme.secondary}`;
  const a = `#${theme.accent}`;
  const variant = hashSeed(`variant:${seedText}`) % 4;

  let artwork = '';

  if (motif === 'space') {
    const stars = Array.from({ length: 70 }, () => {
      const cx = (rand() * width).toFixed(1);
      const cy = (rand() * height).toFixed(1);
      const r = (rand() * 2.2 + 0.5).toFixed(1);
      const op = (rand() * 0.75 + 0.2).toFixed(2);
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFFFFF" opacity="${op}" />`;
    }).join('');
    const px = Math.round(width * 0.76);
    const py = Math.round(height * 0.44);
    const pr = Math.round(Math.min(width, height) * 0.22);
    artwork = `
      <defs>
        <radialGradient id="nebula" cx="76%" cy="42%" r="60%">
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
      <circle cx="${px - Math.round(pr * 1.45)}" cy="${py - Math.round(pr * 0.6)}" r="${Math.round(pr * 0.2)}" fill="#FFFFFF" opacity="0.82"/>
    `;
  } else if (motif === 'ai' || motif === 'tech') {
    const nodes: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 20; i++) {
      nodes.push({
        x: Math.round(width * 0.52 + rand() * width * 0.44),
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
    artwork = `
      <circle cx="${Math.round(width * 0.8)}" cy="${Math.round(height * 0.5)}" r="${Math.round(height * 0.44)}" fill="${s}" opacity="0.18"/>
      <circle cx="${Math.round(width * 0.72)}" cy="${Math.round(height * 0.34)}" r="${Math.round(height * 0.26)}" fill="${a}" opacity="0.16"/>
      ${edges.join('')}
      ${circles}
    `;
  } else if (motif === 'finance' || motif === 'analytics') {
    const bars = Array.from({ length: 8 }, (_, i) => {
      const bw = Math.round(width * 0.04);
      const bx = Math.round(width * 0.54 + i * (bw + width * 0.015));
      const bh = Math.round(height * (0.16 + i * 0.065 + rand() * 0.06));
      const by = Math.round(height * 0.86 - bh);
      return `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="${i >= 5 ? a : s}" opacity="${(0.35 + i * 0.075).toFixed(2)}"/>`;
    }).join('');
    const pts = Array.from({ length: 8 }, (_, i) => {
      const px = Math.round(width * 0.56 + i * width * 0.055);
      const py = Math.round(height * (0.76 - i * 0.068 - rand() * 0.05));
      return `${px},${py}`;
    });
    artwork = `
      <circle cx="${Math.round(width * 0.82)}" cy="${Math.round(height * 0.22)}" r="${Math.round(height * 0.35)}" fill="${a}" opacity="0.16"/>
      <line x1="${Math.round(width * 0.52)}" y1="${Math.round(height * 0.86)}" x2="${Math.round(width * 0.96)}" y2="${Math.round(height * 0.86)}" stroke="#FFFFFF" stroke-width="1.5" opacity="0.22"/>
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
    const cx = Math.round(width * 0.78);
    const cy = Math.round(height * 0.48);
    artwork = `
      <circle cx="${cx}" cy="${cy}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.22"/>
      <path d="M ${Math.round(width * 0.48)} ${Math.round(height * 0.92)} Q ${Math.round(width * 0.7)} ${Math.round(height * 0.56)} ${Math.round(width * 0.9)} ${Math.round(height * 0.16)}" fill="none" stroke="${a}" stroke-width="5" stroke-dasharray="10 10" opacity="0.72"/>
      <polygon points="${Math.round(width * 0.92)},${Math.round(height * 0.13)} ${Math.round(width * 0.86)},${Math.round(height * 0.23)} ${Math.round(width * 0.93)},${Math.round(height * 0.24)}" fill="#FFFFFF" opacity="0.95"/>
      <circle cx="${Math.round(width * 0.56)}" cy="${Math.round(height * 0.8)}" r="10" fill="#FFFFFF" opacity="0.8"/>
      <circle cx="${Math.round(width * 0.7)}" cy="${Math.round(height * 0.55)}" r="12" fill="${a}" opacity="0.9"/>
      <circle cx="${Math.round(width * 0.83)}" cy="${Math.round(height * 0.3)}" r="8" fill="#FFFFFF" opacity="0.8"/>
    `;
  } else if (variant === 0) {
    // Flowing aurora waves
    artwork = `
      <circle cx="${Math.round(width * 0.84)}" cy="${Math.round(height * 0.22)}" r="${Math.round(height * 0.46)}" fill="${a}" opacity="0.24"/>
      <circle cx="${Math.round(width * 0.62)}" cy="${Math.round(height * 0.88)}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.3"/>
      <path d="M ${Math.round(width * 0.4)} ${height} C ${Math.round(width * 0.56)} ${Math.round(height * 0.52)}, ${Math.round(width * 0.76)} ${Math.round(height * 0.64)}, ${width} ${Math.round(height * 0.18)} L ${width} ${height} Z" fill="${a}" opacity="0.22"/>
      <path d="M ${Math.round(width * 0.52)} ${height} C ${Math.round(width * 0.68)} ${Math.round(height * 0.68)}, ${Math.round(width * 0.86)} ${Math.round(height * 0.42)}, ${width} ${Math.round(height * 0.55)} L ${width} ${height} Z" fill="#FFFFFF" opacity="0.09"/>
    `;
  } else if (variant === 1) {
    // Concentric sculptural rings
    const rx = Math.round(width * 0.78);
    const ry = Math.round(height * 0.48);
    artwork = `
      <circle cx="${rx}" cy="${ry}" r="${Math.round(height * 0.56)}" fill="none" stroke="${a}" stroke-width="2" opacity="0.22"/>
      <circle cx="${rx}" cy="${ry}" r="${Math.round(height * 0.42)}" fill="${s}" opacity="0.22"/>
      <circle cx="${rx}" cy="${ry}" r="${Math.round(height * 0.3)}" fill="none" stroke="#FFFFFF" stroke-width="2" opacity="0.25"/>
      <circle cx="${rx}" cy="${ry}" r="${Math.round(height * 0.18)}" fill="${a}" opacity="0.34"/>
      <circle cx="${rx - Math.round(width * 0.18)}" cy="${ry - Math.round(height * 0.24)}" r="9" fill="${a}" opacity="0.88"/>
      <circle cx="${rx + Math.round(width * 0.12)}" cy="${ry + Math.round(height * 0.28)}" r="12" fill="#FFFFFF" opacity="0.3"/>
    `;
  } else if (variant === 2) {
    // Clean modern architectural planes
    artwork = `
      <rect x="${Math.round(width * 0.62)}" y="${Math.round(height * 0.1)}" width="${Math.round(width * 0.28)}" height="${Math.round(height * 0.72)}" rx="32" transform="rotate(-14 ${Math.round(width * 0.76)} ${Math.round(height * 0.46)})" fill="#FFFFFF" opacity="0.09"/>
      <rect x="${Math.round(width * 0.7)}" y="${Math.round(height * 0.22)}" width="${Math.round(width * 0.2)}" height="${Math.round(height * 0.52)}" rx="26" transform="rotate(10 ${Math.round(width * 0.8)} ${Math.round(height * 0.48)})" fill="${a}" opacity="0.26"/>
      <circle cx="${Math.round(width * 0.6)}" cy="${Math.round(height * 0.24)}" r="11" fill="${a}" opacity="0.9"/>
      <circle cx="${Math.round(width * 0.88)}" cy="${Math.round(height * 0.74)}" r="15" fill="#FFFFFF" opacity="0.24"/>
    `;
  } else {
    // Swiss geometric composition
    artwork = `
      <polygon points="${Math.round(width * 0.62)},0 ${width},0 ${width},${height} ${Math.round(width * 0.46)},${height}" fill="${s}" opacity="0.28"/>
      <circle cx="${Math.round(width * 0.82)}" cy="${Math.round(height * 0.34)}" r="${Math.round(height * 0.26)}" fill="${a}" opacity="0.32"/>
      <rect x="${Math.round(width * 0.66)}" y="${Math.round(height * 0.58)}" width="${Math.round(width * 0.22)}" height="${Math.round(height * 0.22)}" rx="18" fill="#FFFFFF" opacity="0.14"/>
      <line x1="${Math.round(width * 0.56)}" y1="${Math.round(height * 0.88)}" x2="${Math.round(width * 0.94)}" y2="${Math.round(height * 0.14)}" stroke="${a}" stroke-width="3" opacity="0.45"/>
    `;
  }

  // Smooth baked readability fade (ZERO hard rectangular seam on any slide viewer!)
  let fadeOverlay = '';
  if (fadeMode === 'left') {
    fadeOverlay = `
      <defs>
        <linearGradient id="readFade" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${pd}" stop-opacity="0.72"/>
          <stop offset="48%" stop-color="${pd}" stop-opacity="0.5"/>
          <stop offset="82%" stop-color="${pd}" stop-opacity="0.12"/>
          <stop offset="100%" stop-color="${pd}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#readFade)"/>
    `;
  } else if (fadeMode === 'bottom') {
    fadeOverlay = `
      <defs>
        <linearGradient id="readFade" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="${pd}" stop-opacity="0.08"/>
          <stop offset="48%" stop-color="${pd}" stop-opacity="0.42"/>
          <stop offset="100%" stop-color="${pd}" stop-opacity="0.86"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#readFade)"/>
    `;
  } else if (fadeMode === 'center') {
    fadeOverlay = `
      <defs>
        <radialGradient id="readFade" cx="50%" cy="50%" r="65%">
          <stop offset="0%" stop-color="${pd}" stop-opacity="0.62"/>
          <stop offset="100%" stop-color="${pd}" stop-opacity="0.2"/>
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#readFade)"/>
    `;
  } else if (fadeMode === 'diagonal') {
    fadeOverlay = `
      <path d="M 0 0 L ${Math.round(width * 0.64)} 0 Q ${Math.round(width * 0.52)} ${Math.round(height * 0.5)} ${Math.round(width * 0.6)} ${height} L 0 ${height} Z" fill="${pd}" opacity="0.88"/>
      <path d="M ${Math.round(width * 0.64)} 0 Q ${Math.round(width * 0.52)} ${Math.round(height * 0.5)} ${Math.round(width * 0.6)} ${height}" fill="none" stroke="${a}" stroke-width="5" opacity="0.9"/>
    `;
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${pd}"/>
          <stop offset="56%" stop-color="${p}"/>
          <stop offset="100%" stop-color="${s}"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      ${artwork}
      ${fadeOverlay}
      <rect x="0" y="${height - 8}" width="${width}" height="8" fill="${a}"/>
    </svg>
  `;

  return renderSvgToPng(svg, width);
}

export function renderCornerAccentCoverPng(
  theme: ThemePalette,
  seedText: string,
  isDarkCanvas: boolean,
  width = 960,
  height = 540,
): Buffer {
  const rand = seededRandom(hashSeed(`corner:${seedText}`));
  const bg = isDarkCanvas ? `#${theme.bgDark}` : `#${theme.bgLight}`;
  const p = `#${theme.primary}`;
  const s = `#${theme.secondary}`;
  const a = `#${theme.accent}`;
  const cx = Math.round(width * (0.86 + rand() * 0.08));
  const cy = Math.round(height * (0.14 + rand() * 0.14));

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" fill="${bg}"/>
      <circle cx="${cx}" cy="${cy}" r="${Math.round(height * 0.52)}" fill="${s}" opacity="${isDarkCanvas ? '0.28' : '0.18'}"/>
      <circle cx="${cx - 40}" cy="${cy + 36}" r="${Math.round(height * 0.32)}" fill="${a}" opacity="${isDarkCanvas ? '0.24' : '0.28'}"/>
      <circle cx="${Math.round(width * 0.92)}" cy="${Math.round(height * 0.88)}" r="${Math.round(height * 0.24)}" fill="${p}" opacity="${isDarkCanvas ? '0.35' : '0.12'}"/>
      <path d="M 0 ${height - 10} L ${width} ${height - 10} L ${width} ${height} L 0 ${height} Z" fill="${a}"/>
      <circle cx="${Math.round(width * 0.78)}" cy="${Math.round(height * 0.62)}" r="10" fill="${a}" opacity="0.88"/>
      <circle cx="${Math.round(width * 0.72)}" cy="${Math.round(height * 0.38)}" r="6" fill="${s}" opacity="0.72"/>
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
  darkMode = false,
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

  const bg = darkMode ? `#${theme.surface}` : '#FFFFFF';
  const titleColor = darkMode ? `#${theme.textLight}` : `#${theme.textDark}`;
  const mutedColor = darkMode ? '#B4B4BD' : `#${theme.textMuted}`;
  const borderColor = darkMode ? `#${theme.border}` : `#${theme.border}`;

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
          `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${ix1.toFixed(1)} ${iy1.toFixed(1)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2.toFixed(1)} ${iy2.toFixed(1)} Z" fill="${sliceColor}" stroke="${bg}" stroke-width="2"/>`,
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
            `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="5" fill="${bg}" stroke="${colors[sIdx]}" stroke-width="2.5"/>`,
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
