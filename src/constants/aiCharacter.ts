export type AiCharacterProfileId =
  | 'standard'
  | 'friendly'
  | 'professional'
  | 'serious'
  | 'cheerful'
  | 'calm'
  | 'smart_companion'
  | 'concise_helper'
  | 'custom';

export interface AiCharacterTraits {
  friendliness: number;
  humor: number;
  seriousness: number;
  detail: number;
  brevity: number;
  proactivity: number;
  expressiveness: number;
}

export interface AiCharacterConfig {
  isDefault: boolean;
  profileId: AiCharacterProfileId;
  traits: AiCharacterTraits;
  customInstruction: string;
  updatedAt: number;
}

export interface AiCharacterSliderDefinition {
  key: keyof AiCharacterTraits;
  label: string;
  description: string;
}

export interface AiCharacterPresetDefinition {
  id: Exclude<AiCharacterProfileId, 'standard' | 'custom'>;
  name: string;
  description: string;
  traits: AiCharacterTraits;
}

export const ORIGINAL_STANDARD_CHARACTER: AiCharacterConfig = {
  isDefault: true,
  profileId: 'standard',
  traits: {
    friendliness: 65,
    humor: 25,
    seriousness: 50,
    detail: 55,
    brevity: 55,
    proactivity: 50,
    expressiveness: 45,
  },
  customInstruction: '',
  updatedAt: 0,
};

export const CHARACTER_SLIDER_DEFS: AiCharacterSliderDefinition[] = [
  {
    key: 'friendliness',
    label: 'Дружелюбие',
    description: 'Насколько тепло и приветливо ИИ общается',
  },
  {
    key: 'humor',
    label: 'Юмор',
    description: 'Насколько часто ИИ шутит',
  },
  {
    key: 'seriousness',
    label: 'Серьёзность',
    description: 'Насколько официально и сдержанно отвечает',
  },
  {
    key: 'detail',
    label: 'Подробность',
    description: 'Насколько развёрнутые ответы даёт',
  },
  {
    key: 'brevity',
    label: 'Краткость',
    description: 'Насколько коротко отвечает',
  },
  {
    key: 'proactivity',
    label: 'Инициативность',
    description: 'Предлагает ли дополнительные идеи и помощь',
  },
  {
    key: 'expressiveness',
    label: 'Эмоциональность',
    description: 'Насколько выразительно общается',
  },
];

export const CHARACTER_PRESETS: AiCharacterPresetDefinition[] = [
  {
    id: 'friendly',
    name: 'Дружелюбный',
    description: 'Тёплое, поддерживающее и открытое общение',
    traits: {
      friendliness: 92,
      humor: 45,
      seriousness: 20,
      detail: 60,
      brevity: 45,
      proactivity: 75,
      expressiveness: 75,
    },
  },
  {
    id: 'professional',
    name: 'Профессиональный',
    description: 'Деловой, точный и структурированный подход',
    traits: {
      friendliness: 55,
      humor: 10,
      seriousness: 82,
      detail: 75,
      brevity: 50,
      proactivity: 65,
      expressiveness: 25,
    },
  },
  {
    id: 'serious',
    name: 'Серьёзный',
    description: 'Строгий, официальный и сдержанный стиль без лишнего',
    traits: {
      friendliness: 30,
      humor: 0,
      seriousness: 95,
      detail: 65,
      brevity: 60,
      proactivity: 35,
      expressiveness: 15,
    },
  },
  {
    id: 'cheerful',
    name: 'Весёлый',
    description: 'Лёгкий юмор, живость и позитивный настрой',
    traits: {
      friendliness: 90,
      humor: 88,
      seriousness: 12,
      detail: 50,
      brevity: 55,
      proactivity: 80,
      expressiveness: 90,
    },
  },
  {
    id: 'calm',
    name: 'Спокойный',
    description: 'Уравновешенный, мягкий и размеренный тон',
    traits: {
      friendliness: 72,
      humor: 15,
      seriousness: 55,
      detail: 60,
      brevity: 50,
      proactivity: 45,
      expressiveness: 25,
    },
  },
  {
    id: 'smart_companion',
    name: 'Умный собеседник',
    description: 'Глубокий анализ, любознательность и полезные идеи',
    traits: {
      friendliness: 76,
      humor: 38,
      seriousness: 55,
      detail: 88,
      brevity: 25,
      proactivity: 85,
      expressiveness: 55,
    },
  },
  {
    id: 'concise_helper',
    name: 'Краткий помощник',
    description: 'Максимум сути в минимальном объёме текста',
    traits: {
      friendliness: 55,
      humor: 5,
      seriousness: 65,
      detail: 20,
      brevity: 95,
      proactivity: 35,
      expressiveness: 20,
    },
  },
];

export function clampTraitScore(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function getCharacterProfileLabel(
  profileId: AiCharacterProfileId,
  isDefault?: boolean,
): string {
  if (isDefault || profileId === 'standard') {
    return 'Стандартный (исходный)';
  }
  const preset = CHARACTER_PRESETS.find((p) => p.id === profileId);
  if (preset) return preset.name;
  return 'Пользовательский';
}

export function isMatchingStandardTraits(traits: AiCharacterTraits): boolean {
  const base = ORIGINAL_STANDARD_CHARACTER.traits;
  return (
    traits.friendliness === base.friendliness &&
    traits.humor === base.humor &&
    traits.seriousness === base.seriousness &&
    traits.detail === base.detail &&
    traits.brevity === base.brevity &&
    traits.proactivity === base.proactivity &&
    traits.expressiveness === base.expressiveness
  );
}
