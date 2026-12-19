export type VoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface VoiceOption {
  id: VoiceName;
  name: string;
  tone: string;
  description: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: 'Kore',
    name: 'Kore (Кора)',
    tone: 'Женский · Спокойный',
    description: 'Чёткий, мягкий и естественный голос по умолчанию для диалогов.',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr (Зефир)',
    tone: 'Женский · Живой',
    description: 'Светлый и энергичный тембр с выразительной интонацией.',
  },
  {
    id: 'Puck',
    name: 'Puck (Пак)',
    tone: 'Мужской · Дружелюбный',
    description: 'Лёгкий разговорный голос для повседневного общения.',
  },
  {
    id: 'Charon',
    name: 'Charon (Харон)',
    tone: 'Мужской · Глубокий',
    description: 'Уверенный, размеренный и основательный тембр.',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir (Фенрир)',
    tone: 'Мужской · Выразительный',
    description: 'Динамичный голос с яркой подачей и акцентами.',
  },
];

export const DEFAULT_VOICE_NAME: VoiceName = 'Kore';

const VALID_VOICE_NAMES = new Set<VoiceName>(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

export function normalizeVoiceName(raw: unknown): VoiceName {
  if (typeof raw === 'string' && VALID_VOICE_NAMES.has(raw as VoiceName)) {
    return raw as VoiceName;
  }
  return DEFAULT_VOICE_NAME;
}
