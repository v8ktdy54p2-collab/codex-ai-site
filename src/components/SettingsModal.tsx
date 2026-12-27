import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Eye,
  Info,
  Monitor,
  Palette,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Server,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Type,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  ACCENT_COLORS,
  CHAT_FONT_SIZES,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_CHAT_FONT_SIZE,
  DEFAULT_INTERFACE_THEME,
  INTERFACE_THEMES,
  applyInterfaceAppearance,
  normalizeAccentColor,
  normalizeChatFontSize,
  normalizeThemeId,
} from '../constants/themes';
import { VOICE_OPTIONS, normalizeVoiceName } from '../constants/voices';
import {
  CHARACTER_PRESETS,
  CHARACTER_SLIDER_DEFS,
  ORIGINAL_STANDARD_CHARACTER,
  getCharacterProfileLabel,
  isMatchingStandardTraits,
} from '../constants/aiCharacter';
import {
  speakSingleText,
  stopAllTtsPlayback,
  subscribeTtsPlayback,
} from '../utils/voiceAudio';
import { MEMORY_CATEGORY_LABELS } from '../utils/chatMemory';
const CodexAgentPanel = lazy(() =>
  import('./CodexAgentPanel').then((mod) => ({ default: mod.CodexAgentPanel })),
);
import { getOrCreateVisitorId, getTabSessionId } from '../utils/localPersistence';
import {
  auth,
  loadDeveloperCloudCharacterConfig,
  saveDeveloperCloudCharacterConfig,
  syncDeveloperCloudUsageStats,
  touchUserAccountPresence,
} from '../firebase';
import type {
  AdminServerStatus,
  AdminUsersAnalytics,
  AiCharacterConfig,
  AiCharacterTraits,
  ChatFontSize,
  ChatSettings,
  MemoryCategory,
  MemoryItem,
  ThinkingMode,
  UserRole,
  VoiceName,
} from '../types/chat';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: ChatSettings;
  onSaveSettings: (next: ChatSettings) => void;
  onClearHistory: () => void;
  geminiConfigured: boolean | null;
  onRefreshHealth: () => Promise<void>;
  memories: MemoryItem[];
  onAddMemory: (content: string, category?: MemoryCategory) => void;
  onDeleteMemory: (id: string) => void;
  onClearMemories: () => void;
  userRole: UserRole;
  getAuthToken: () => Promise<string | null>;
}

type SettingsTab = 'general' | 'interface' | 'memory' | 'developer';

function formatUptime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) return `${hours} ч ${mins} мин`;
  if (mins > 0) return `${mins} мин ${secs} сек`;
  return `${secs} сек`;
}

function formatMoscowDateTime(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

const THINKING_OPTIONS: Array<{ value: ThinkingMode; label: string }> = [
  { value: 'LOW', label: 'Быстро' },
  { value: 'MEDIUM', label: 'Баланс' },
  { value: 'HIGH', label: 'Глубоко' },
  { value: 'XHIGH', label: 'Максимум' },
];

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  onClearHistory,
  geminiConfigured,
  onRefreshHealth,
  memories,
  onAddMemory,
  onDeleteMemory,
  onClearMemories,
  userRole,
  getAuthToken,
}: SettingsModalProps) {
  const isDeveloper = userRole === 'developer';
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [systemPrompt, setSystemPrompt] = useState(settings.systemPrompt);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingMode>(settings.thinkingLevel);
  const [interfaceTheme, setInterfaceTheme] = useState<string>(
    normalizeThemeId(settings.interfaceTheme),
  );
  const [accentColor, setAccentColor] = useState<string>(
    normalizeAccentColor(settings.accentColor),
  );
  const [chatFontSize, setChatFontSize] = useState<ChatFontSize>(
    normalizeChatFontSize(settings.chatFontSize),
  );
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(settings.memoryEnabled !== false);
  const [voiceName, setVoiceName] = useState<VoiceName>(normalizeVoiceName(settings.voiceName));
  const [voiceInputEnabled, setVoiceInputEnabled] = useState<boolean>(
    settings.voiceInputEnabled !== false,
  );
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState<boolean>(
    settings.voiceOutputEnabled !== false,
  );
  const [previewPlayingId, setPreviewPlayingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [confirmClearMemories, setConfirmClearMemories] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [checking, setChecking] = useState(false);

  const [devView, setDevView] = useState<'overview' | 'servers' | 'users' | 'character' | 'agent'>('overview');
  const [serverStatus, setServerStatus] = useState<AdminServerStatus | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverActionBusy, setServerActionBusy] = useState<'start' | 'stop' | 'reload' | null>(null);
  const [confirmServerAction, setConfirmServerAction] = useState<'stop' | 'reload' | null>(null);
  const [serverFeedback, setServerFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [usersAnalytics, setUsersAnalytics] = useState<AdminUsersAnalytics | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [usersLastUpdatedAt, setUsersLastUpdatedAt] = useState<number | null>(null);

  const [savedCharacter, setSavedCharacter] = useState<AiCharacterConfig>(ORIGINAL_STANDARD_CHARACTER);
  const [draftCharacter, setDraftCharacter] = useState<AiCharacterConfig>(ORIGINAL_STANDARD_CHARACTER);
  const [characterLoading, setCharacterLoading] = useState(false);
  const [characterSaving, setCharacterSaving] = useState(false);
  const [characterResetting, setCharacterResetting] = useState(false);
  const [confirmCharacterReset, setConfirmCharacterReset] = useState(false);
  const [characterFeedback, setCharacterFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [previewPrompt, setPreviewPrompt] = useState(
    'Объясни, почему небо голубое, и предложи одну интересную идею.',
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewReply, setPreviewReply] = useState<string | null>(null);
  const [previewReplyError, setPreviewReplyError] = useState<string | null>(null);

  const loadUsersAnalytics = useCallback(
    async (silent = false) => {
      if (!isDeveloper) return;
      if (!silent) setUsersLoading(true);
      try {
        const token = await getAuthToken();
        if (!token) {
          if (!silent) {
            setUsersError('Не удалось подтвердить сессию Google. Выполните повторный вход.');
          }
          return;
        }

        // Сначала фиксируем активную сессию самого разработчика на сервере и в облаке
        try {
          await fetch('/api/presence', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              visitorId: getOrCreateVisitorId(),
              tabId: getTabSessionId(),
            }),
            cache: 'no-store',
          });
        } catch {
          // ignore transient heartbeat failure
        }

        const currentUser = auth.currentUser;
        if (currentUser && currentUser.emailVerified) {
          void touchUserAccountPresence(currentUser.uid).catch(() => {});
        }

        const res = await fetch('/api/admin/analytics/users', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        const data = (await res.json()) as AdminUsersAnalytics & { error?: string };
        if (!res.ok) {
          if (!silent) {
            setUsersError(data.error || 'Сервер отклонил запрос статистики.');
          }
          return;
        }

        // Сразу показываем актуальные данные сервера, не задерживая интерфейс на облачной синхронизации
        setUsersError(null);
        setUsersAnalytics((prev) => ({
          ...data,
          cloudRegisteredCount: prev?.cloudRegisteredCount,
          cloudOnlineRegistered: prev?.cloudOnlineRegistered,
          cloudSynced: prev?.cloudSynced,
        }));
        setUsersLastUpdatedAt(Date.now());
        if (!silent) setUsersLoading(false);

        try {
          const cloud = await Promise.race([
            syncDeveloperCloudUsageStats({
              totalAllTime: data.totalAllTime,
              totalRegistered: data.totalRegistered,
              totalGuests: data.totalGuests,
              peakOnline: data.peakOnline,
              peakOnlineAtMs: data.peakOnlineAt ?? 0,
            }),
            new Promise<never>((_, reject) => {
              window.setTimeout(() => reject(new Error('CLOUD_SYNC_TIMEOUT')), 4000);
            }),
          ]);
          const mergedOnlineNow = Math.max(data.onlineNow, cloud.cloudOnlineRegistered);
          const mergedPeakAt =
            cloud.cloudPeakOnline > data.peakOnline && cloud.cloudPeakOnlineAtMs > 0
              ? cloud.cloudPeakOnlineAtMs
              : data.peakOnlineAt;
          setUsersAnalytics({
            ...data,
            onlineNow: mergedOnlineNow,
            onlineAuthenticated: Math.max(data.onlineAuthenticated, cloud.cloudOnlineRegistered),
            activeLast5Min: Math.max(data.activeLast5Min, mergedOnlineNow),
            activeToday: Math.max(data.activeToday, mergedOnlineNow),
            activeLast7Days: Math.max(data.activeLast7Days, mergedOnlineNow),
            totalRegistered: Math.max(data.totalRegistered, cloud.cloudRegisteredCount),
            totalGuests: Math.max(data.totalGuests, cloud.cloudTotalGuests),
            totalAllTime: Math.max(data.totalAllTime, cloud.cloudTotalAllTime, mergedOnlineNow),
            peakOnline: Math.max(data.peakOnline, cloud.cloudPeakOnline, mergedOnlineNow),
            peakOnlineAt: mergedPeakAt,
            cloudRegisteredCount: cloud.cloudRegisteredCount,
            cloudOnlineRegistered: cloud.cloudOnlineRegistered,
            cloudSynced: true,
          });
        } catch {
          setUsersAnalytics((prev) => (prev ? { ...prev, cloudSynced: false } : data));
        }
      } catch {
        if (!silent) {
          setUsersError('Не удалось связаться с сервером для получения статистики.');
        }
      } finally {
        if (!silent) setUsersLoading(false);
      }
    },
    [isDeveloper, getAuthToken],
  );

  const loadServerStatus = useCallback(async () => {
    if (!isDeveloper) return;
    setServerLoading(true);
    try {
      const token = await getAuthToken();
      if (!token) {
        setServerFeedback({
          type: 'error',
          text: 'Не удалось подтвердить сессию Google. Выполните повторный вход.',
        });
        return;
      }
      const res = await fetch('/api/admin/server/status', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = (await res.json()) as AdminServerStatus & { error?: string };
      if (!res.ok) {
        setServerFeedback({
          type: 'error',
          text: data.error || 'Сервер отклонил запрос статуса.',
        });
        return;
      }
      setServerStatus(data);
    } catch {
      setServerFeedback({
        type: 'error',
        text: 'Не удалось связаться с сервером для получения статуса.',
      });
    } finally {
      setServerLoading(false);
    }
  }, [isDeveloper, getAuthToken]);

  const executeServerAction = useCallback(
    async (action: 'start' | 'stop' | 'reload') => {
      if (!isDeveloper) return;
      setServerActionBusy(action);
      setServerFeedback(null);
      setConfirmServerAction(null);
      try {
        const token = await getAuthToken();
        if (!token) {
          setServerFeedback({
            type: 'error',
            text: 'Сессия не подтверждена. Войдите через Google-аккаунт разработчика.',
          });
          return;
        }
        const res = await fetch('/api/admin/server/action', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          message?: string;
          error?: string;
          server?: AdminServerStatus;
        };
        if (!res.ok) {
          setServerFeedback({
            type: 'error',
            text: data.error || 'Не удалось выполнить действие на сервере.',
          });
          return;
        }
        if (data.server) {
          setServerStatus(data.server);
        }
        setServerFeedback({
          type: 'success',
          text: data.message || 'Операция успешно выполнена.',
        });
        await onRefreshHealth();
      } catch {
        setServerFeedback({
          type: 'error',
          text: 'Ошибка соединения при отправке команды на сервер.',
        });
      } finally {
        setServerActionBusy(null);
      }
    },
    [isDeveloper, getAuthToken, onRefreshHealth],
  );

  useEffect(() => {
    if (!isDeveloper && activeTab === 'developer') {
      setActiveTab('general');
      setDevView('overview');
    }
  }, [isDeveloper, activeTab]);

  useEffect(() => {
    if (!isOpen) return;
    return subscribeTtsPlayback((playingId) => {
      setPreviewPlayingId(playingId);
    });
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setSystemPrompt(settings.systemPrompt);
      setThinkingLevel(settings.thinkingLevel);
      setInterfaceTheme(normalizeThemeId(settings.interfaceTheme));
      setAccentColor(normalizeAccentColor(settings.accentColor));
      setChatFontSize(normalizeChatFontSize(settings.chatFontSize));
      setMemoryEnabled(settings.memoryEnabled !== false);
      setVoiceName(normalizeVoiceName(settings.voiceName));
      setVoiceInputEnabled(settings.voiceInputEnabled !== false);
      setVoiceOutputEnabled(settings.voiceOutputEnabled !== false);
      setPreviewError(null);
      setNewMemoryText('');
      setConfirmClearMemories(false);
      setConfirmClear(false);
      setConfirmServerAction(null);
      setServerFeedback(null);
      setUsersError(null);
      setConfirmCharacterReset(false);
      setCharacterFeedback(null);
      setPreviewReplyError(null);
      if (!isDeveloper) {
        setDevView('overview');
      }
    }
  }, [
    isOpen,
    isDeveloper,
    settings.systemPrompt,
    settings.thinkingLevel,
    settings.interfaceTheme,
    settings.accentColor,
    settings.chatFontSize,
    settings.memoryEnabled,
    settings.voiceName,
    settings.voiceInputEnabled,
    settings.voiceOutputEnabled,
  ]);

  const loadCharacterConfig = useCallback(async () => {
    if (!isDeveloper) return;
    setCharacterLoading(true);
    try {
      const token = await getAuthToken();
      if (!token) {
        setCharacterFeedback({
          type: 'error',
          text: 'Не удалось подтвердить сессию Google. Выполните повторный вход.',
        });
        return;
      }

      const res = await fetch('/api/admin/character', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = (await res.json()) as {
        character?: AiCharacterConfig;
        error?: string;
      };
      if (!res.ok || !data.character) {
        setCharacterFeedback({
          type: 'error',
          text: data.error || 'Не удалось загрузить настройки характера ИИ.',
        });
        return;
      }

      let resolved = data.character;
      // Если сервер стартовал с заводским профилем, а в Firestore сохранена настройка разработчика — восстанавливаем её
      try {
        const cloud = await loadDeveloperCloudCharacterConfig();
        if (cloud && resolved.isDefault && resolved.updatedAt === 0 && cloud.updatedAt > 0) {
          const syncRes = await fetch('/api/admin/character', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(cloud),
          });
          if (syncRes.ok) {
            const syncData = (await syncRes.json()) as { character?: AiCharacterConfig };
            if (syncData.character) {
              resolved = syncData.character;
            }
          }
        }
      } catch {
        // ignore transient cloud sync failure
      }

      setSavedCharacter(resolved);
      setDraftCharacter(resolved);
    } catch {
      setCharacterFeedback({
        type: 'error',
        text: 'Ошибка соединения при загрузке настроек характера ИИ.',
      });
    } finally {
      setCharacterLoading(false);
    }
  }, [isDeveloper, getAuthToken]);

  const handleSelectCharacterPreset = (
    preset: (typeof CHARACTER_PRESETS)[number],
  ) => {
    setCharacterFeedback(null);
    setConfirmCharacterReset(false);
    setDraftCharacter((prev) => ({
      ...prev,
      isDefault: false,
      profileId: preset.id,
      traits: { ...preset.traits },
    }));
  };

  const handleChangeCharacterTrait = (key: keyof AiCharacterTraits, value: number) => {
    setCharacterFeedback(null);
    setConfirmCharacterReset(false);
    setDraftCharacter((prev) => {
      const nextTraits = { ...prev.traits, [key]: value };
      const matchedPreset = CHARACTER_PRESETS.find(
        (p) =>
          p.traits.friendliness === nextTraits.friendliness &&
          p.traits.humor === nextTraits.humor &&
          p.traits.seriousness === nextTraits.seriousness &&
          p.traits.detail === nextTraits.detail &&
          p.traits.brevity === nextTraits.brevity &&
          p.traits.proactivity === nextTraits.proactivity &&
          p.traits.expressiveness === nextTraits.expressiveness,
      );
      const isStd = !prev.customInstruction.trim() && isMatchingStandardTraits(nextTraits);
      return {
        ...prev,
        isDefault: isStd,
        profileId: isStd ? 'standard' : matchedPreset ? matchedPreset.id : 'custom',
        traits: nextTraits,
      };
    });
  };

  const handleChangeCustomCharacterText = (text: string) => {
    setCharacterFeedback(null);
    setConfirmCharacterReset(false);
    setDraftCharacter((prev) => {
      const trimmed = text.trim();
      const isStd = !trimmed && isMatchingStandardTraits(prev.traits);
      return {
        ...prev,
        isDefault: isStd,
        profileId:
          isStd
            ? 'standard'
            : prev.profileId === 'standard' && trimmed
              ? 'custom'
              : prev.profileId,
        customInstruction: text,
      };
    });
  };

  const handleSaveCharacter = async () => {
    if (!isDeveloper) return;
    setCharacterSaving(true);
    setCharacterFeedback(null);
    setConfirmCharacterReset(false);
    try {
      const token = await getAuthToken();
      if (!token) {
        setCharacterFeedback({
          type: 'error',
          text: 'Сессия не подтверждена. Войдите через Google-аккаунт разработчика.',
        });
        return;
      }
      const res = await fetch('/api/admin/character', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(draftCharacter),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        character?: AiCharacterConfig;
        error?: string;
      };
      if (!res.ok || !data.character) {
        setCharacterFeedback({
          type: 'error',
          text: data.error || 'Не удалось сохранить характер ИИ.',
        });
        return;
      }

      setSavedCharacter(data.character);
      setDraftCharacter(data.character);

      try {
        await saveDeveloperCloudCharacterConfig(data.character);
      } catch {
        // Сервер уже применил изменения; облачное резервирование не блокирует работу
      }

      setCharacterFeedback({
        type: 'success',
        text: 'Характер ИИ сохранён и применяется ко всем новым ответам. Уже отправленные сообщения не изменены.',
      });
    } catch {
      setCharacterFeedback({
        type: 'error',
        text: 'Ошибка соединения при сохранении характера ИИ.',
      });
    } finally {
      setCharacterSaving(false);
    }
  };

  const handleResetCharacter = async () => {
    if (!isDeveloper) return;
    setCharacterResetting(true);
    setCharacterFeedback(null);
    setConfirmCharacterReset(false);
    try {
      const token = await getAuthToken();
      if (!token) {
        setCharacterFeedback({
          type: 'error',
          text: 'Сессия не подтверждена. Выполните повторный вход.',
        });
        return;
      }
      const res = await fetch('/api/admin/character/reset', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        character?: AiCharacterConfig;
        error?: string;
      };
      if (!res.ok || !data.character) {
        setCharacterFeedback({
          type: 'error',
          text:
            data.error ||
            'Не удалось восстановить исходный стандартный профиль. Текущие настройки оставлены без подмены.',
        });
        return;
      }

      setSavedCharacter(data.character);
      setDraftCharacter(data.character);
      setPreviewReply(null);

      try {
        await saveDeveloperCloudCharacterConfig(data.character);
      } catch {
        // ignore transient cloud error
      }

      setCharacterFeedback({
        type: 'success',
        text: 'Восстановлен исходный стандартный характер Codex AI (как до включения настройки характера). История чатов, память и настройки голоса не затронуты.',
      });
    } catch {
      setCharacterFeedback({
        type: 'error',
        text: 'Ошибка при восстановлении стандартного профиля. Подмена другим профилем не выполнена.',
      });
    } finally {
      setCharacterResetting(false);
    }
  };

  const handlePreviewCharacter = async () => {
    if (!isDeveloper) return;
    const cleanPrompt = previewPrompt.trim();
    if (!cleanPrompt) {
      setPreviewReplyError('Введите тестовый запрос для предварительного просмотра.');
      return;
    }
    setPreviewLoading(true);
    setPreviewReplyError(null);
    try {
      const token = await getAuthToken();
      if (!token) {
        setPreviewReplyError('Сессия не подтверждена. Выполните повторный вход.');
        return;
      }
      const res = await fetch('/api/admin/character/preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          character: draftCharacter,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        error?: string;
      };
      if (!res.ok || !data.reply) {
        setPreviewReplyError(data.error || 'Не удалось выполнить предварительный просмотр.');
        return;
      }
      setPreviewReply(data.reply);
    } catch {
      setPreviewReplyError('Ошибка соединения при проверке характера.');
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && isDeveloper && activeTab === 'developer' && devView === 'servers') {
      void loadServerStatus();
    }
  }, [isOpen, isDeveloper, activeTab, devView, loadServerStatus]);

  useEffect(() => {
    if (
      isOpen &&
      isDeveloper &&
      activeTab === 'developer' &&
      (devView === 'overview' || devView === 'character')
    ) {
      void loadCharacterConfig();
    }
  }, [isOpen, isDeveloper, activeTab, devView, loadCharacterConfig]);

  useEffect(() => {
    if (!isOpen || !isDeveloper || activeTab !== 'developer') return;
    if (devView === 'overview' || devView === 'users') {
      void loadUsersAnalytics(false);
    }
    if (devView === 'users') {
      const timer = window.setInterval(() => {
        void loadUsersAnalytics(true);
      }, 10_000);
      return () => window.clearInterval(timer);
    }
  }, [isOpen, isDeveloper, activeTab, devView, loadUsersAnalytics]);

  // Живой предпросмотр интерфейса при изменении настроек внутри модального окна
  useEffect(() => {
    if (!isOpen) return;
    applyInterfaceAppearance(interfaceTheme, accentColor, chatFontSize);
  }, [isOpen, interfaceTheme, accentColor, chatFontSize]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewPlayingId?.startsWith('settings_preview_')) {
          stopAllTtsPlayback();
        }
        applyInterfaceAppearance(
          settings.interfaceTheme,
          settings.accentColor,
          settings.chatFontSize,
        );
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isOpen,
    previewPlayingId,
    settings.interfaceTheme,
    settings.accentColor,
    settings.chatFontSize,
    onClose,
  ]);

  const stopPreviewIfRunning = () => {
    if (previewPlayingId?.startsWith('settings_preview_')) {
      stopAllTtsPlayback();
    }
  };

  const handleVoicePreview = async (targetVoice: VoiceName) => {
    const id = `settings_preview_${targetVoice}`;
    if (previewPlayingId === id) {
      stopAllTtsPlayback();
      return;
    }
    setPreviewError(null);
    try {
      await speakSingleText(
        id,
        'Привет! Я Codex AI. Буду рад пообщаться с вами голосом на любую тему.',
        targetVoice,
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setPreviewError(
        err instanceof Error ? err.message : 'Не удалось воспроизвести пример голоса.',
      );
    }
  };

  const handleCancel = () => {
    stopPreviewIfRunning();
    applyInterfaceAppearance(
      settings.interfaceTheme,
      settings.accentColor,
      settings.chatFontSize,
    );
    onClose();
  };

  const handleSave = () => {
    stopPreviewIfRunning();
    const nextSettings: ChatSettings = {
      systemPrompt: systemPrompt.trim(),
      thinkingLevel,
      interfaceTheme,
      accentColor,
      chatFontSize,
      memoryEnabled,
      voiceName,
      voiceInputEnabled,
      voiceOutputEnabled,
    };
    applyInterfaceAppearance(interfaceTheme, accentColor, chatFontSize);
    onSaveSettings(nextSettings);
    onClose();
  };

  const handleResetAppearance = () => {
    setInterfaceTheme(DEFAULT_INTERFACE_THEME);
    setAccentColor(DEFAULT_ACCENT_COLOR);
    setChatFontSize(DEFAULT_CHAT_FONT_SIZE);
  };

  const handleAddMemorySubmit = () => {
    const clean = newMemoryText.trim();
    if (!clean) return;
    onAddMemory(clean, 'fact');
    setNewMemoryText('');
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRefreshHealth();
    } finally {
      setChecking(false);
    }
  };

  const selectedAccentPreset = ACCENT_COLORS.find((a) => a.id === accentColor);
  const customHexValue = selectedAccentPreset
    ? selectedAccentPreset.hex
    : /^#[0-9a-fA-F]{6}$/.test(accentColor)
      ? accentColor
      : '#06b6d4';
  const activeAccentLabel = selectedAccentPreset
    ? selectedAccentPreset.name
    : `Свой цвет (${customHexValue.toUpperCase()})`;
  const activeFontSizeOption =
    CHAT_FONT_SIZES.find((f) => f.id === chatFontSize) ?? CHAT_FONT_SIZES[2];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="settings-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-hidden bg-black/70 pt-[max(0.75rem,env(safe-area-inset-top))] px-0 pb-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCancel();
          }}
        >
          <motion.div
            key="settings-modal-panel"
            initial={{ opacity: 0, y: 20, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.975 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className={`flex w-full ${
              activeTab === 'developer' && isDeveloper && devView === 'agent'
                ? 'max-w-5xl'
                : 'max-w-xl'
            } max-h-full sm:max-h-[90dvh] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-text)] shadow-2xl pb-safe will-change-transform transition-[max-width] duration-200`}
          >
            {/* Шапка */}
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--cx-border)] px-4 py-3 sm:px-5 sm:py-4">
              <h2
                id="settings-modal-title"
                className="font-[family-name:var(--font-display)] text-base sm:text-lg font-semibold text-[var(--cx-text)]"
              >
                Настройки Codex AI
              </h2>
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] items-center justify-center rounded-xl text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                aria-label="Закрыть настройки"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Переключатель вкладок */}
            <div className="shrink-0 border-b border-[var(--cx-border)] px-4 py-2.5 sm:px-5 sm:py-3">
              <div
                className={`grid gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-1 ${
                  isDeveloper ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                }`}
                role="tablist"
                aria-label="Разделы настроек"
              >
                {(
                  [
                    { id: 'general' as const, label: 'Основные', icon: SlidersHorizontal },
                    { id: 'interface' as const, label: 'Интерфейс', icon: Palette },
                    { id: 'memory' as const, label: 'Память', icon: Brain, badge: memories.length },
                    ...(isDeveloper
                      ? [{ id: 'developer' as const, label: 'Разработчик', icon: Shield }]
                      : []),
                  ] as Array<{
                    id: SettingsTab;
                    label: string;
                    icon: typeof SlidersHorizontal;
                    badge?: number;
                  }>
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab.id)}
                      className={`relative flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors duration-150 ${
                        active
                          ? 'text-[var(--cx-accent-text)]'
                          : 'text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="settings-active-tab"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-active)]"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{tab.label}</span>
                        {tab.badge !== undefined && tab.badge > 0 && (
                          <span className="rounded-md bg-[var(--cx-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--cx-accent-text)] tabular-nums">
                            {tab.badge}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Контент вкладок */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain cx-smooth-scroll px-4 py-4 sm:px-5 sm:py-5">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab === 'developer' ? `developer-${devView}` : activeTab}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-5 sm:space-y-6"
                >
                  {activeTab === 'general' ? (
            <>
              {/* Подключение к Google Gemini */}
              <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {geminiConfigured ? (
                      <CheckCircle2 className="h-5 w-5 text-[var(--cx-accent-text)] shrink-0" />
                    ) : (
                      <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" />
                    )}
                    <div>
                      <div className="text-sm font-medium text-[var(--cx-text)]">
                        Подключение Google Gemini API
                      </div>
                      <div className="text-xs text-[var(--cx-text-muted)]">
                        {geminiConfigured
                          ? 'Активно · Ключ GEMINI_API_KEY защищён на сервере'
                          : 'Не настроено · Добавьте GEMINI_API_KEY в Secrets'}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleCheck}
                    disabled={checking}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-card)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                    <span>Проверить</span>
                  </button>
                </div>

                {!geminiConfigured && (
                  <p className="text-xs leading-relaxed text-[var(--cx-text-muted)]">
                    Для работы с Google Gemini ключ{' '}
                    <span className="font-mono text-[var(--cx-accent-text)]">GEMINI_API_KEY</span>{' '}
                    используется только на серверной стороне. Откройте панель{' '}
                    <strong>Settings &gt; Secrets</strong>, добавьте{' '}
                    <span className="font-mono text-[var(--cx-accent-text)]">GEMINI_API_KEY</span>{' '}
                    и нажмите «Проверить».
                  </p>
                )}
              </div>

              {/* Системные инструкции */}
              <div className="space-y-2">
                <label
                  htmlFor="system-prompt-input"
                  className="block text-sm font-medium text-[var(--cx-text-body)]"
                >
                  Дополнительные инструкции для ИИ
                </label>
                <textarea
                  id="system-prompt-input"
                  rows={4}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="Например: стиль ответов, стек технологий, уровень детализации при анализе документов и кода."
                  className="w-full rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3.5 py-2.5 text-base md:text-sm text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:border-[var(--cx-accent-border)] focus:outline-none"
                />
              </div>

              {/* Уровень рассуждений */}
              <div className="space-y-2.5">
                <div className="text-sm font-medium text-[var(--cx-text-body)]">
                  Глубина рассуждений (Gemini 4 Flash)
                </div>
                <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-1">
                  {THINKING_OPTIONS.map((opt) => {
                    const active = thinkingLevel === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setThinkingLevel(opt.value)}
                        className={`min-h-[38px] rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[var(--cx-active)] text-[var(--cx-accent-text)] border border-[var(--cx-accent-border)]'
                            : 'text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-[var(--cx-text-dim)]">
                  «Быстро» даёт минимальную задержку, «Максимум» — более глубокий анализ сложных задач и документов.
                </p>
              </div>

              {/* Голос и аудио */}
              <div className="space-y-3.5 border-t border-[var(--cx-border)] pt-4">
                <div className="flex items-center gap-2">
                  <Volume2 className="h-4 w-4 text-[var(--cx-accent-text)]" />
                  <span className="text-sm font-medium text-[var(--cx-text)]">
                    Голос и аудио
                  </span>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-[var(--cx-text)]">
                      Голосовой ввод (микрофон)
                    </div>
                    <div className="text-xs text-[var(--cx-text-muted)]">
                      Диктовка в чат и речь в голосовом режиме
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={voiceInputEnabled}
                    onClick={() => setVoiceInputEnabled((v) => !v)}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      voiceInputEnabled
                        ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent)]'
                        : 'border-[var(--cx-border-strong)] bg-[var(--cx-card)]'
                    }`}
                    aria-label="Переключить голосовой ввод"
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        voiceInputEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-[var(--cx-text)]">
                      Озвучивание ответов Codex AI
                    </div>
                    <div className="text-xs text-[var(--cx-text-muted)]">
                      Голосовые ответы в диалоге и кнопка озвучки сообщений в чате
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={voiceOutputEnabled}
                    onClick={() => setVoiceOutputEnabled((v) => !v)}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      voiceOutputEnabled
                        ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent)]'
                        : 'border-[var(--cx-border-strong)] bg-[var(--cx-card)]'
                    }`}
                    aria-label="Переключить озвучивание ответов"
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        voiceOutputEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--cx-text-body)]">
                      Голос Codex AI (русский язык)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleVoicePreview(voiceName)}
                      className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-card)] px-2.5 text-xs font-medium text-[var(--cx-text-body)] transition-colors hover:border-[var(--cx-accent-border)] hover:text-[var(--cx-text)]"
                    >
                      {previewPlayingId === `settings_preview_${voiceName}` ? (
                        <>
                          <Square className="h-3 w-3 fill-current text-[var(--cx-accent-text)]" />
                          <span>Стоп</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5 text-[var(--cx-accent-text)]" />
                          <span>Прослушать</span>
                        </>
                      )}
                    </button>
                  </div>

                  {previewError && (
                    <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                      {previewError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {VOICE_OPTIONS.map((opt) => {
                      const active = voiceName === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setVoiceName(opt.id)}
                          className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors ${
                            active
                              ? 'border-[var(--cx-accent-border)] bg-[var(--cx-active)]'
                              : 'border-[var(--cx-border)] bg-[var(--cx-bg)] hover:border-[var(--cx-border-strong)]'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[var(--cx-text)]">
                              {opt.name}
                            </span>
                            {active && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                            )}
                          </div>
                          <span className="mt-0.5 text-[11px] font-medium text-[var(--cx-accent-text)]">
                            {opt.tone}
                          </span>
                          <span className="mt-0.5 text-[11px] leading-snug text-[var(--cx-text-muted)]">
                            {opt.description}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Очистка истории */}
              <div className="flex items-center justify-between border-t border-[var(--cx-border)] pt-4">
                <div>
                  <div className="text-sm font-medium text-[var(--cx-text-body)]">
                    Локальная история чатов
                  </div>
                  <div className="text-xs text-[var(--cx-text-muted)]">
                    Сохраняется в браузере на этом устройстве
                  </div>
                </div>

                {confirmClear ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClearHistory();
                        setConfirmClear(false);
                        onClose();
                      }}
                      className="min-h-[40px] rounded-xl bg-rose-600 px-3.5 text-xs font-medium text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
                    >
                      Подтвердить
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="min-h-[40px] rounded-xl border border-[var(--cx-border-strong)] px-3 text-xs text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] whitespace-nowrap shrink-0"
                    >
                      Отмена
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 text-xs font-medium text-rose-500 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Очистить всё</span>
                  </button>
                )}
              </div>
            </>
          ) : activeTab === 'interface' ? (
            <>
              {/* 1. Тема оформления (фон и поверхности) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-[var(--cx-text)]">
                      Цветовая тема интерфейса
                    </div>
                    <div className="text-xs text-[var(--cx-text-muted)]">
                      Тёмные и светлые палитры фона и панелей
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetAppearance}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-card)] px-2.5 text-xs font-medium text-[var(--cx-text-muted)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Сбросить стиль</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {INTERFACE_THEMES.map((theme) => {
                    const active = interfaceTheme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => setInterfaceTheme(theme.id)}
                        className={`group flex flex-col items-start gap-2 rounded-xl border p-2 text-left transition-all ${
                          active
                            ? 'border-[var(--cx-accent-raw)] bg-[var(--cx-active)] ring-1 ring-[var(--cx-accent-raw)]'
                            : 'border-[var(--cx-border)] bg-[var(--cx-bg)] hover:border-[var(--cx-border-strong)]'
                        }`}
                      >
                        {/* Мини-превью темы */}
                        <div
                          className="relative flex h-9 w-full overflow-hidden rounded-lg border"
                          style={{
                            backgroundColor: theme.bg,
                            borderColor: theme.border,
                          }}
                        >
                          <div
                            className="h-full w-1/3 border-r"
                            style={{
                              backgroundColor: theme.sidebar,
                              borderColor: theme.border,
                            }}
                          />
                          <div className="flex flex-1 flex-col justify-between p-1.5">
                            <span
                              className="h-1.5 w-8 rounded-full"
                              style={{ backgroundColor: theme.text }}
                            />
                            <span
                              className="ml-auto h-2 w-6 rounded-sm"
                              style={{ backgroundColor: theme.surface }}
                            />
                          </div>
                          {active && (
                            <span
                              className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full text-white shadow"
                              style={{ backgroundColor: 'var(--cx-accent)' }}
                            >
                              <Check className="h-2.5 w-2.5 stroke-[3]" />
                            </span>
                          )}
                        </div>
                        <span className="w-full truncate text-[11px] font-medium text-[var(--cx-text-body)]">
                          {theme.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Акцентные цвета */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-[var(--cx-text)]">
                      Акцентный цвет Codex AI
                    </div>
                    <div className="text-xs text-[var(--cx-text-muted)]">
                      Выбран: <span className="font-medium text-[var(--cx-accent-text)]">{activeAccentLabel}</span>
                    </div>
                  </div>

                  {/* Пользовательский выбор любого HEX-цвета */}
                  <label
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg)] px-2.5 text-xs font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)]"
                    title="Выбрать любой произвольный цвет"
                  >
                    <input
                      type="color"
                      value={customHexValue}
                      onChange={(e) => setAccentColor(e.target.value.toLowerCase())}
                      aria-label="Выбрать произвольный акцентный цвет"
                      className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span>Свой цвет</span>
                  </label>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3">
                  {ACCENT_COLORS.map((preset) => {
                    const active = accentColor === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setAccentColor(preset.id)}
                        title={preset.name}
                        aria-label={`Цвет: ${preset.name}`}
                        aria-pressed={active}
                        className={`relative flex h-9 w-full items-center justify-center rounded-xl transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] ${
                          active
                            ? 'ring-2 ring-[var(--cx-text)] ring-offset-2 ring-offset-[var(--cx-bg)] scale-105'
                            : ''
                        }`}
                        style={{
                          backgroundImage: `linear-gradient(135deg, ${preset.hex} 0%, ${preset.secondaryHex} 100%)`,
                        }}
                      >
                        {active && <Check className="h-4 w-4 text-white drop-shadow" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Размер текста в чате */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Type className="h-4 w-4 text-[var(--cx-accent-text)]" />
                    <span className="text-sm font-medium text-[var(--cx-text)]">
                      Размер текста в чате
                    </span>
                  </div>
                  <span className="font-mono text-xs font-medium text-[var(--cx-accent-text)]">
                    {activeFontSizeOption.sampleLabel}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-1">
                  {CHAT_FONT_SIZES.map((opt) => {
                    const active = chatFontSize === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setChatFontSize(opt.id)}
                        className={`flex min-h-[42px] flex-col items-center justify-center rounded-lg px-1.5 py-1 transition-colors ${
                          active
                            ? 'bg-[var(--cx-active)] text-[var(--cx-accent-text)] border border-[var(--cx-accent-border)]'
                            : 'text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent'
                        }`}
                      >
                        <span className="text-xs font-medium leading-tight">{opt.label}</span>
                        <span className="font-mono text-[10px] opacity-75">{opt.sampleLabel}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Предпросмотр диалога в реальном времени */}
                <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5 space-y-2.5">
                  <div className="text-[11px] font-medium text-[var(--cx-text-dim)]">
                    Предпросмотр сообщений в чате
                  </div>
                  <div className="flex justify-end">
                    <div className="codex-chat-text max-w-[85%] rounded-2xl border border-[var(--cx-user-bubble-border)] bg-[var(--cx-user-bubble)] px-3.5 py-2 text-[var(--cx-text)]">
                      Привет, Codex AI! Как смотрится этот шрифт?
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundImage:
                          'linear-gradient(135deg, var(--cx-accent) 0%, var(--cx-accent-2) 100%)',
                      }}
                    />
                    <p className="codex-chat-text text-[var(--cx-text-body)]">
                      Отлично читается — цвета и размер текста применяются ко всему чату сразу.
                    </p>
                  </div>
                </div>
              </div>
            </>
          ) : activeTab === 'memory' ? (
            <>
              {/* Переключатель долговременной памяти */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4">
                <div className="space-y-1">
                  <div className="text-sm font-medium text-[var(--cx-text)]">
                    Память между чатами
                  </div>
                  <div className="text-xs leading-relaxed text-[var(--cx-text-muted)]">
                    Запоминает ваше имя, интересы и важные факты в новых чатах и позволяет находить вопросы из прошлых переписок.
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={memoryEnabled}
                  onClick={() => setMemoryEnabled((v) => !v)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    memoryEnabled
                      ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent)]'
                      : 'border-[var(--cx-border-strong)] bg-[var(--cx-card)]'
                  }`}
                  aria-label="Переключить память между чатами"
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      memoryEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Быстрое добавление факта вручную */}
              <div className="space-y-2">
                <label
                  htmlFor="add-memory-input"
                  className="block text-sm font-medium text-[var(--cx-text-body)]"
                >
                  Добавить факт в память вручную
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="add-memory-input"
                    type="text"
                    value={newMemoryText}
                    maxLength={400}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddMemorySubmit();
                      }
                    }}
                    placeholder="Например: Меня зовут Александр, я фронтенд-разработчик"
                    className="min-w-0 flex-1 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3.5 py-2.5 text-base md:text-sm text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:border-[var(--cx-accent-border)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddMemorySubmit}
                    disabled={!newMemoryText.trim()}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-active)] px-3.5 text-xs font-medium text-[var(--cx-accent-text)] transition-colors hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Добавить</span>
                  </button>
                </div>
              </div>

              {/* Список сохранённых фактов */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-[var(--cx-text-body)]">
                    Что помнит Codex AI ({memories.length})
                  </span>
                  {memories.length > 0 && (
                    confirmClearMemories ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onClearMemories();
                            setConfirmClearMemories(false);
                          }}
                          className="min-h-[30px] rounded-lg bg-rose-600 px-2.5 text-xs font-medium text-white hover:bg-rose-500"
                        >
                          Удалить всё
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearMemories(false)}
                          className="min-h-[30px] rounded-lg border border-[var(--cx-border-strong)] px-2.5 text-xs text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearMemories(true)}
                        className="text-xs font-medium text-rose-500 hover:underline"
                      >
                        Очистить память
                      </button>
                    )
                  )}
                </div>

                {memories.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 text-xs leading-relaxed text-[var(--cx-text-muted)]">
                    Пока память пуста. Когда вы представитесь, расскажете о себе или напишете «Запомни...», важные сведения автоматически появятся здесь и будут доступны в следующих чатах.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {memories.map((mem) => (
                      <div
                        key={mem.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="inline-block rounded-md bg-[var(--cx-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cx-accent-text)]">
                            {MEMORY_CATEGORY_LABELS[mem.category] ?? 'Факты'}
                          </span>
                          <p className="text-xs leading-relaxed text-[var(--cx-text-body)] break-words">
                            {mem.content}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteMemory(mem.id)}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-dim)] transition-colors hover:bg-rose-500/15 hover:text-rose-500"
                          aria-label="Удалить факт из памяти"
                          title="Удалить"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : activeTab === 'developer' && isDeveloper ? (
            <div className="space-y-4">
              {devView === 'overview' ? (
                <>
                  <div className="rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] p-4 flex items-start gap-3">
                    <Shield className="h-5 w-5 shrink-0 text-[var(--cx-accent-text)] mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-[var(--cx-text)]">
                        Режим разработчика активен
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--cx-text-muted)]">
                        Роль <span className="font-mono text-[var(--cx-accent-text)]">developer</span> подтверждена на серверной стороне. Административные команды недоступны обычным пользователям.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setServerFeedback(null);
                      setConfirmServerAction(null);
                      setDevView('servers');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 text-left transition-all hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]">
                        <Server className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--cx-text)]">Серверы</div>
                        <div className="text-xs text-[var(--cx-text-muted)]">
                          Состояние сервера Codex AI, включение, остановка приёма запросов и перезагрузка сервисов
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4.5 w-4.5 shrink-0 text-[var(--cx-text-muted)]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setUsersError(null);
                      setDevView('users');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 text-left transition-all hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]">
                        <Users className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[var(--cx-text)]">
                            Пользователи и онлайн
                          </span>
                          {usersAnalytics && (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400 tabular-nums">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              Сейчас: {usersAnalytics.onlineNow} · Всего: {usersAnalytics.totalAllTime}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--cx-text-muted)]">
                          Сколько человек пользуются Codex AI прямо сейчас и за всё время
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4.5 w-4.5 shrink-0 text-[var(--cx-text-muted)]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCharacterFeedback(null);
                      setConfirmCharacterReset(false);
                      setPreviewReplyError(null);
                      setDevView('character');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 text-left transition-all hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]">
                        <Sparkles className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[var(--cx-text)]">
                            Характер ИИ
                          </span>
                          <span className="inline-flex items-center rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--cx-accent-text)]">
                            {getCharacterProfileLabel(savedCharacter.profileId, savedCharacter.isDefault)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--cx-text-muted)]">
                          Настройка манеры общения, готовых профилей и собственного характера Codex AI
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4.5 w-4.5 shrink-0 text-[var(--cx-text-muted)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDevView('agent');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-bg)] p-4 text-left transition-all hover:bg-[var(--cx-accent-soft)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]">
                        <Bot className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--cx-text)]">
                            CODEX AGENT
                          </span>
                          <span className="inline-flex items-center rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--cx-accent-text)]">
                            Только разработчик · ПК
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--cx-text-muted)]">
                          Автономное управление компьютером (macOS, Windows, Linux) с подтверждением опасных действий
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4.5 w-4.5 shrink-0 text-[var(--cx-text-muted)]" />
                  </button>
                </>
              ) : devView === 'agent' ? (
                <Suspense
                  fallback={
                    <div className="py-12 text-center text-xs text-[var(--cx-text-muted)]">
                      Загрузка CODEX AGENT...
                    </div>
                  }
                >
                  <CodexAgentPanel
                    getAuthToken={getAuthToken}
                    onBack={() => setDevView('overview')}
                  />
                </Suspense>
              ) : devView === 'character' ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmCharacterReset(false);
                        setDevView('overview');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Назад</span>
                    </button>

                    <div className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3 py-1.5 text-xs font-medium text-[var(--cx-accent-text)]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        Активный профиль:{' '}
                        {getCharacterProfileLabel(savedCharacter.profileId, savedCharacter.isDefault)}
                      </span>
                    </div>
                  </div>

                  {characterFeedback && (
                    <div
                      role="status"
                      className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                        characterFeedback.type === 'success'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {characterFeedback.text}
                    </div>
                  )}

                  {/* Готовые характеры */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[var(--cx-text)]">
                        Готовые характеры
                      </span>
                      <span className="text-[11px] text-[var(--cx-text-muted)]">
                        Выбрано в редакторе:{' '}
                        <strong className="text-[var(--cx-accent-text)]">
                          {getCharacterProfileLabel(draftCharacter.profileId, draftCharacter.isDefault)}
                        </strong>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {CHARACTER_PRESETS.map((preset) => {
                        const isSelected =
                          !draftCharacter.isDefault && draftCharacter.profileId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            disabled={characterLoading}
                            onClick={() => handleSelectCharacterPreset(preset)}
                            className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors ${
                              isSelected
                                ? 'border-[var(--cx-accent-border)] bg-[var(--cx-active)]'
                                : 'border-[var(--cx-border)] bg-[var(--cx-bg)] hover:border-[var(--cx-border-strong)]'
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[var(--cx-text)]">
                                {preset.name}
                              </span>
                              {isSelected && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                              )}
                            </div>
                            <span className="mt-0.5 text-[11px] leading-snug text-[var(--cx-text-muted)]">
                              {preset.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Ползунки параметров характера (0-100) */}
                  <div className="space-y-3 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4">
                    <div className="text-sm font-medium text-[var(--cx-text)]">
                      Настройка параметров характера
                    </div>
                    <div className="space-y-3.5">
                      {CHARACTER_SLIDER_DEFS.map((slider) => {
                        const value = draftCharacter.traits[slider.key];
                        return (
                          <div key={slider.key} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <label
                                  htmlFor={`char-slider-${slider.key}`}
                                  className="text-xs font-medium text-[var(--cx-text)]"
                                >
                                  {slider.label}
                                </label>
                                <div className="text-[11px] text-[var(--cx-text-muted)]">
                                  {slider.description}
                                </div>
                              </div>
                              <span className="rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--cx-accent-text)] tabular-nums">
                                {value}
                              </span>
                            </div>
                            <input
                              id={`char-slider-${slider.key}`}
                              type="range"
                              min={0}
                              max={100}
                              step={1}
                              value={value}
                              disabled={characterLoading}
                              onChange={(e) =>
                                handleChangeCharacterTrait(slider.key, Number(e.target.value))
                              }
                              className="w-full cursor-pointer accent-[var(--cx-accent)]"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Поле "Свой характер" */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="custom-ai-character-input"
                        className="text-sm font-medium text-[var(--cx-text)]"
                      >
                        Свой характер
                      </label>
                      <span className="font-mono text-[11px] text-[var(--cx-text-dim)] tabular-nums">
                        {draftCharacter.customInstruction.length}/2000
                      </span>
                    </div>
                    <textarea
                      id="custom-ai-character-input"
                      rows={3}
                      maxLength={2000}
                      disabled={characterLoading}
                      value={draftCharacter.customInstruction}
                      onChange={(e) => handleChangeCustomCharacterText(e.target.value)}
                      placeholder="Например: «Общайся дружелюбно, используй лёгкий юмор и объясняй сложные вещи простыми словами»."
                      className="w-full rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3.5 py-2.5 text-base md:text-sm text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:border-[var(--cx-accent-border)] focus:outline-none"
                    />
                  </div>

                  {/* Кнопки сохранения и сброса */}
                  {confirmCharacterReset && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="h-4.5 w-4.5 shrink-0 text-amber-500 mt-0.5" />
                        <div className="text-xs leading-relaxed text-[var(--cx-text)]">
                          Сбросить характер Codex AI до исходного стандартного профиля? Будут полностью восстановлены изначальные настройки поведения ИИ без удаления истории чатов, памяти, голоса и пользовательских настроек.
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmCharacterReset(false)}
                          className="min-h-[36px] rounded-lg border border-[var(--cx-border-strong)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          disabled={characterResetting}
                          onClick={() => void handleResetCharacter()}
                          className="min-h-[36px] rounded-lg bg-amber-600 px-3.5 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                        >
                          {characterResetting ? 'Восстановление...' : 'Подтвердить сброс'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={characterLoading || characterSaving || characterResetting}
                      onClick={() => void handleSaveCharacter()}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-4 text-xs font-semibold text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_14px_var(--cx-accent-glow)] transition-all hover:brightness-110 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Check className="h-4 w-4 shrink-0" />
                      <span>{characterSaving ? 'Сохранение...' : 'Сохранить характер'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={characterLoading || characterSaving || characterResetting}
                      onClick={() => setConfirmCharacterReset(true)}
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      <span>Сбросить до стандартного характера</span>
                    </button>
                  </div>

                  {/* Предварительный просмотр */}
                  <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Eye className="h-4 w-4 text-[var(--cx-accent-text)]" />
                        <span className="text-sm font-medium text-[var(--cx-text)]">
                          Предварительный просмотр
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--cx-text-muted)]">
                        Не меняет настройки для пользователей
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={previewPrompt}
                        maxLength={1000}
                        onChange={(e) => setPreviewPrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handlePreviewCharacter();
                          }
                        }}
                        placeholder="Введите тестовый запрос..."
                        className="min-w-0 flex-1 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2 text-base md:text-xs text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:border-[var(--cx-accent-border)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={previewLoading || !previewPrompt.trim()}
                        onClick={() => void handlePreviewCharacter()}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-active)] px-3.5 text-xs font-medium text-[var(--cx-accent-text)] transition-colors hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>{previewLoading ? 'Проверка...' : 'Предварительный просмотр'}</span>
                      </button>
                    </div>

                    {previewReplyError && (
                      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                        {previewReplyError}
                      </div>
                    )}

                    {previewReply && (
                      <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 space-y-1.5">
                        <div className="text-[11px] font-medium text-[var(--cx-accent-text)]">
                          Тестовый ответ ({getCharacterProfileLabel(draftCharacter.profileId, draftCharacter.isDefault)}):
                        </div>
                        <div className="text-xs leading-relaxed text-[var(--cx-text-body)] whitespace-pre-wrap">
                          {previewReply}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : devView === 'users' ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setDevView('overview')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Назад</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void loadUsersAnalytics(false)}
                      disabled={usersLoading}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${usersLoading ? 'animate-spin' : ''}`} />
                      <span>Обновить</span>
                    </button>
                  </div>

                  {usersError && (
                    <div
                      role="status"
                      className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-300"
                    >
                      {usersError}
                    </div>
                  )}

                  {/* Основные счётчики: Сейчас онлайн и Всего за всё время */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--cx-text-muted)]">
                          Сейчас пользуются
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Онлайн
                        </span>
                      </div>
                      <div className="text-3xl font-semibold tracking-tight text-[var(--cx-text)] tabular-nums">
                        {usersAnalytics ? usersAnalytics.onlineNow : usersLoading ? '...' : '—'}
                      </div>
                      <div className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
                        {usersAnalytics
                          ? `Аккаунты Google: ${usersAnalytics.onlineAuthenticated} · Гости: ${usersAnalytics.onlineGuests} · Вкладок: ${usersAnalytics.activeTabsNow}`
                          : 'Загрузка текущих сессий...'}
                      </div>
                      {usersAnalytics && (
                        <div className="text-[11px] font-medium text-emerald-400/90">
                          Ваша текущая сессия учтена в онлайне
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--cx-text-muted)]">
                          Всего пользователей
                        </span>
                        <Activity className="h-4 w-4 text-[var(--cx-accent-text)]" />
                      </div>
                      <div className="text-3xl font-semibold tracking-tight text-[var(--cx-text)] tabular-nums">
                        {usersAnalytics ? usersAnalytics.totalAllTime : usersLoading ? '...' : '—'}
                      </div>
                      <div className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
                        {usersAnalytics
                          ? `С аккаунтом Google: ${usersAnalytics.totalRegistered} · Гостей: ${usersAnalytics.totalGuests}`
                          : 'Подсчёт уникальных посетителей...'}
                      </div>
                    </div>
                  </div>

                  {/* Детализация по периодам и пиковой нагрузке */}
                  {usersAnalytics && (
                    <>
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3">
                          <div className="text-[var(--cx-text-dim)]">Активны за 5 минут</div>
                          <div className="mt-1 text-lg font-semibold text-[var(--cx-text)] tabular-nums">
                            {usersAnalytics.activeLast5Min}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3">
                          <div className="text-[var(--cx-text-dim)]">За сегодня (МСК)</div>
                          <div className="mt-1 text-lg font-semibold text-[var(--cx-text)] tabular-nums">
                            {usersAnalytics.activeToday}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3">
                          <div className="text-[var(--cx-text-dim)]">За последние 7 дней</div>
                          <div className="mt-1 text-lg font-semibold text-[var(--cx-text)] tabular-nums">
                            {usersAnalytics.activeLast7Days}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3">
                          <div className="text-[var(--cx-text-dim)]">Пик онлайна</div>
                          <div className="mt-1 flex items-baseline gap-2">
                            <span className="text-lg font-semibold text-[var(--cx-text)] tabular-nums">
                              {usersAnalytics.peakOnline}
                            </span>
                            {usersAnalytics.peakOnlineAt && (
                              <span className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
                                ({formatMoscowDateTime(usersAnalytics.peakOnlineAt)})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Устройства онлайн и облачная синхронизация */}
                      <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[var(--cx-text)]">
                            Устройства в сети сейчас
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cx-text-muted)]">
                            <Cloud className="h-3.5 w-3.5 text-[var(--cx-accent-text)]" />
                            {usersAnalytics.cloudSynced
                              ? `Облако: ${usersAnalytics.cloudRegisteredCount ?? usersAnalytics.totalRegistered} акк.`
                              : 'Локальный учёт'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                          <div className="flex items-center justify-between rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2.5">
                            <span className="inline-flex items-center gap-2 text-[var(--cx-text-muted)]">
                              <Smartphone className="h-4 w-4 text-[var(--cx-accent-text)]" />
                              Смартфоны
                            </span>
                            <span className="font-semibold text-[var(--cx-text)] tabular-nums">
                              {usersAnalytics.onlineMobile}
                            </span>
                          </div>
                          <div className="flex items-center justify-between rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2.5">
                            <span className="inline-flex items-center gap-2 text-[var(--cx-text-muted)]">
                              <Monitor className="h-4 w-4 text-[var(--cx-accent-text)]" />
                              Компьютеры
                            </span>
                            <span className="font-semibold text-[var(--cx-text)] tabular-nums">
                              {usersAnalytics.onlineDesktop}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--cx-text-muted)]">
                          <span>Автообновление каждые 10 сек</span>
                          {usersLastUpdatedAt && (
                            <span className="tabular-nums">
                              Обновлено: {formatMoscowDateTime(usersLastUpdatedAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5 flex items-start gap-2.5 text-xs leading-relaxed text-[var(--cx-text-muted)]">
                    <Info className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)] mt-0.5" />
                    <span>
                      Несколько открытых вкладок одного пользователя считаются как один человек онлайн. При входе в Google гостевая сессия объединяется с аккаунтом без задвоения, а общая статистика сохраняется в облаке Firestore.
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmServerAction(null);
                        setDevView('overview');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Назад</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void loadServerStatus()}
                      disabled={serverLoading || serverActionBusy !== null}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${serverLoading ? 'animate-spin' : ''}`} />
                      <span>Обновить статус</span>
                    </button>
                  </div>

                  {serverFeedback && (
                    <div
                      role="status"
                      className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                        serverFeedback.type === 'success'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {serverFeedback.text}
                    </div>
                  )}

                  {/* Карточка статуса сервера */}
                  <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Server className="h-5 w-5 text-[var(--cx-accent-text)] shrink-0" />
                        <div>
                          <div className="text-sm font-medium text-[var(--cx-text)]">
                            {serverStatus?.serverName || 'Codex AI API'}
                          </div>
                          <div className="text-xs text-[var(--cx-text-muted)]">
                            Текущее состояние серверной обработки
                          </div>
                        </div>
                      </div>

                      {serverStatus ? (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium ${
                            serverStatus.serviceEnabled
                              ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-400'
                              : 'border-rose-500/35 bg-rose-500/15 text-rose-400'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              serverStatus.serviceEnabled ? 'bg-emerald-400' : 'bg-rose-400'
                            }`}
                          />
                          {serverStatus.serviceEnabled ? 'Работает' : 'Остановлен'}
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--cx-text-muted)]">
                          {serverLoading ? 'Загрузка...' : 'Нет данных'}
                        </span>
                      )}
                    </div>

                    {serverStatus && (
                      <div className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-2.5">
                          <div className="text-[var(--cx-text-dim)]">Статус работы</div>
                          <div className="mt-0.5 font-medium text-[var(--cx-text)]">
                            {serverStatus.statusLabel}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-2.5">
                          <div className="text-[var(--cx-text-dim)]">Время работы</div>
                          <div className="mt-0.5 font-medium text-[var(--cx-text)] tabular-nums">
                            {formatUptime(serverStatus.uptimeSeconds)}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-2.5">
                          <div className="text-[var(--cx-text-dim)]">ИИ-модуль</div>
                          <div className="mt-0.5 font-medium text-[var(--cx-text)]">
                            {serverStatus.geminiReady ? 'Подключён' : 'Не настроен'}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-2.5">
                          <div className="text-[var(--cx-text-dim)]">Активные запросы / перезагрузки</div>
                          <div className="mt-0.5 font-medium text-[var(--cx-text)] tabular-nums">
                            {serverStatus.activeRequests} / {serverStatus.reloadCount}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Честное примечание об ограничениях облачной инфраструктуры */}
                  <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5 flex items-start gap-2.5 text-xs leading-relaxed text-[var(--cx-text-muted)]">
                    <Info className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)] mt-0.5" />
                    <span>
                      {serverStatus?.hostControlNote ||
                        'Полное выключение физического контейнера изнутри сайта недоступно на текущей платформе. Кнопки управления реально включают, останавливают приём запросов на сервере и перезагружают рабочие ИИ-сервисы.'}
                    </span>
                  </div>

                  {/* Подтверждение опасных действий */}
                  {confirmServerAction && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="h-4.5 w-4.5 shrink-0 text-amber-500 mt-0.5" />
                        <div className="text-xs leading-relaxed text-[var(--cx-text)]">
                          {confirmServerAction === 'stop'
                            ? 'Остановить обработку пользовательских запросов на сервере? Обычные пользователи не смогут получать ответы и распознавать голос до повторного включения (панель разработчика останется доступной).'
                            : 'Перезагрузить внутренние сервисы сервера? Будут сброшены кэш ИИ-клиента, лимиты ожидания моделей и обновлено соединение с Gemini.'}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmServerAction(null)}
                          className="min-h-[36px] rounded-lg border border-[var(--cx-border-strong)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          onClick={() => void executeServerAction(confirmServerAction)}
                          disabled={serverActionBusy !== null}
                          className={`min-h-[36px] rounded-lg px-3.5 text-xs font-medium text-white disabled:opacity-50 ${
                            confirmServerAction === 'stop'
                              ? 'bg-rose-600 hover:bg-rose-500'
                              : 'bg-amber-600 hover:bg-amber-500'
                          }`}
                        >
                          {confirmServerAction === 'stop'
                            ? 'Подтвердить выключение'
                            : 'Подтвердить перезагрузку'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Кнопки управления сервером */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      disabled={
                        serverActionBusy !== null ||
                        serverLoading ||
                        Boolean(serverStatus?.serviceEnabled)
                      }
                      onClick={() => void executeServerAction('start')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Power className="h-4 w-4 shrink-0" />
                      <span>
                        {serverActionBusy === 'start' ? 'Включение...' : 'Включить сервер'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={
                        serverActionBusy !== null ||
                        serverLoading ||
                        serverStatus?.serviceEnabled === false
                      }
                      onClick={() => setConfirmServerAction('stop')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <PowerOff className="h-4 w-4 shrink-0" />
                      <span>
                        {serverActionBusy === 'stop' ? 'Остановка...' : 'Выключить сервер'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={serverActionBusy !== null || serverLoading}
                      onClick={() => setConfirmServerAction('reload')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3 text-xs font-medium text-[var(--cx-accent-text)] transition-colors hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <RotateCw
                        className={`h-4 w-4 shrink-0 ${
                          serverActionBusy === 'reload' ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {serverActionBusy === 'reload' ? 'Перезагрузка...' : 'Перезагрузить'}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Подвал с кнопками */}
            <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[var(--cx-border)] px-4 py-3 sm:px-5 sm:py-4">
              <button
                type="button"
                onClick={handleCancel}
                className="min-h-[44px] rounded-xl border border-[var(--cx-border-strong)] px-4 text-sm font-medium text-[var(--cx-text-body)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="min-h-[44px] rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-5 text-sm font-medium text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_14px_var(--cx-accent-glow)] transition-[filter,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                Сохранить
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
