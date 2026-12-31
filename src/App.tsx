import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Cloud,
  ExternalLink,
  LogIn,
  Menu,
  PanelLeftOpen,
  SquarePen,
  X,
} from 'lucide-react';
import { ChatComposer } from './components/ChatComposer';
import { ChatThread } from './components/ChatThread';
import type { ConsentStep } from './components/ConsentModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';

const ConsentModal = lazy(() =>
  import('./components/ConsentModal').then((mod) => ({ default: mod.ConsentModal })),
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((mod) => ({ default: mod.SettingsModal })),
);
const VoiceModeOverlay = lazy(() =>
  import('./components/VoiceModeOverlay').then((mod) => ({ default: mod.VoiceModeOverlay })),
);
import {
  GEMINI_MODELS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  validateAttachmentFile,
} from './constants/models';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_CHAT_FONT_SIZE,
  DEFAULT_INTERFACE_THEME,
  applyInterfaceAppearance,
  normalizeAccentColor,
  normalizeChatFontSize,
  normalizeThemeId,
} from './constants/themes';
import { DEFAULT_VOICE_NAME, normalizeVoiceName } from './constants/voices';
import { stopAllTtsPlayback, unlockVoiceAudioOutput } from './utils/voiceAudio';
import { sanitizeAiCharacterConfig } from './constants/aiCharacter';
import {
  appendMessageInCloud,
  auth,
  clearAllConversationsInCloud,
  clearAllMemoriesInCloud,
  createConversationWithMessageInCloud,
  deleteConversationInCloud,
  deleteMemoryInCloud,
  deleteMessagesInCloud,
  fetchConversationMessagesInCloud,
  onAuthStateChanged,
  refreshAndBackupAuthSession,
  renameConversationInCloud,
  sanitizeFirestoreId,
  saveAssistantMessageInCloud,
  saveUserSettingsInCloud,
  signInWithGoogleOnce,
  signOut,
  subscribeConversationMessages,
  subscribeUserConversations,
  subscribeUserMemories,
  subscribeUserSettings,
  syncLocalConversationsToCloud,
  syncLocalMemoriesToCloud,
  touchUserAccountPresence,
  updateConversationModelInCloud,
  updateMessageContentInCloud,
  upsertMemoryInCloud,
  type User,
} from './firebase';
import {
  buildPastChatsContext,
  extractDeterministicMemoryFallback,
  isPastChatRecallQuery,
  mergeMemoryChanges,
  sanitizeMemoryCategory,
  sanitizeMemoryContent,
  shouldExtractMemories,
  type MemoryMutationPayload,
} from './utils/chatMemory';
import {
  backupFirebaseAuthSessionToIndexedDb,
  clearFirebaseAuthMirrorFromIndexedDb,
  getOrCreateVisitorId,
  getTabSessionId,
  hasFirebaseAuthSessionInLocalStorage,
  loadActiveIdFromIndexedDb,
  loadConsentFromSyncStorage,
  loadConsentStatePersistent,
  loadConversationsFromIndexedDb,
  loadMemoriesFromIndexedDb,
  restoreFirebaseAuthSessionFromIndexedDb,
  saveActiveIdToIndexedDb,
  saveConsentStatePersistent,
  saveConversationsToIndexedDb,
  saveMemoriesToIndexedDb,
} from './utils/localPersistence';
import type {
  ChatSettings,
  Conversation,
  FileGenerationStatus,
  GeneratedFileMetadata,
  GeneratedImageMetadata,
  ImageGenerationStatus,
  MemoryCategory,
  MemoryItem,
  Message,
  MessageAttachment,
  PendingAttachment,
  ServerHealth,
  UserRole,
} from './types/chat';

const STORAGE_CHATS_KEY = 'codex_ai_conversations_v1';
const STORAGE_ACTIVE_KEY = 'codex_ai_active_id_v1';
const STORAGE_SETTINGS_KEY = 'codex_ai_settings_v2';
const STORAGE_MODEL_KEY = 'codex_ai_model_v3';
const STORAGE_MEMORIES_KEY = 'codex_ai_memories_v1';
const SESSION_ROLE_CACHE_KEY = 'codex_ai_role_hint_v1';

const DEFAULT_SETTINGS: ChatSettings = {
  systemPrompt: '',
  thinkingLevel: 'LOW',
  interfaceTheme: DEFAULT_INTERFACE_THEME,
  accentColor: DEFAULT_ACCENT_COLOR,
  chatFontSize: DEFAULT_CHAT_FONT_SIZE,
  memoryEnabled: true,
  voiceName: DEFAULT_VOICE_NAME,
  voiceInputEnabled: true,
  voiceOutputEnabled: true,
};

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeModelId(modelId: string | undefined): string {
  if (modelId && GEMINI_MODELS.some((m) => m.id === modelId)) {
    return modelId;
  }
  return 'gemini-3.1-flash-lite';
}

const STORAGE_MIGRATED_KEY = 'codex_ai_model_migrated_v3';

function sanitizeConversationsList(parsed: unknown): Conversation[] {
  if (!Array.isArray(parsed)) return [];
  const needsMigration = !localStorage.getItem(STORAGE_MIGRATED_KEY);
  const list = parsed
    .filter(
      (conv): conv is Conversation =>
        Boolean(conv) &&
        typeof conv === 'object' &&
        typeof conv.id === 'string' &&
        Array.isArray(conv.messages),
    )
    .map((conv) => {
      const safeCreatedAt =
        typeof conv.createdAt === 'number' && Number.isFinite(conv.createdAt)
          ? conv.createdAt
          : Date.now();
      const safeUpdatedAt =
        typeof conv.updatedAt === 'number' && Number.isFinite(conv.updatedAt)
          ? conv.updatedAt
          : safeCreatedAt;

      const safeMessages: Message[] = conv.messages
        .filter(
          (m): m is Message =>
            Boolean(m) &&
            typeof m === 'object' &&
            (m.role === 'user' || m.role === 'assistant'),
        )
        .map((m) => {
          const safeContent = typeof m.content === 'string' ? m.content : '';
          const safeMsgTime =
            typeof m.createdAt === 'number' && Number.isFinite(m.createdAt)
              ? m.createdAt
              : safeUpdatedAt;
          const safeGeneratedFiles =
            Array.isArray(m.generatedFiles) && m.generatedFiles.length > 0
              ? m.generatedFiles
              : undefined;
          const safeGeneratedImages =
            Array.isArray(m.generatedImages) && m.generatedImages.length > 0
              ? m.generatedImages
              : undefined;
          if (
            m.role === 'assistant' &&
            !m.error &&
            !safeContent.trim() &&
            !safeGeneratedFiles &&
            !safeGeneratedImages
          ) {
            return {
              ...m,
              id: sanitizeFirestoreId(typeof m.id === 'string' && m.id ? m.id : createId()),
              createdAt: safeMsgTime,
              error: true,
              content: 'Запрос не завершился. Нажмите «Повторить».',
            };
          }
          return {
            ...m,
            id: sanitizeFirestoreId(typeof m.id === 'string' && m.id ? m.id : createId()),
            content: safeContent,
            createdAt: safeMsgTime,
            attachments: Array.isArray(m.attachments) ? m.attachments : undefined,
            sources: Array.isArray(m.sources) && m.sources.length > 0 ? m.sources : undefined,
            generatedFiles: safeGeneratedFiles,
            generatedImages: safeGeneratedImages,
          };
        });

      return {
        ...conv,
        id: sanitizeFirestoreId(conv.id),
        title: typeof conv.title === 'string' && conv.title ? conv.title : 'Новый чат',
        model: needsMigration ? 'gemini-3.1-flash-lite' : normalizeModelId(conv.model),
        createdAt: safeCreatedAt,
        updatedAt: safeUpdatedAt,
        messages: safeMessages,
      };
    });
  if (needsMigration) {
    try {
      localStorage.setItem(STORAGE_MIGRATED_KEY, '1');
    } catch {
      // ignore
    }
  }
  return list;
}

function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_CHATS_KEY);
    if (!raw) return [];
    return sanitizeConversationsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

function loadSettings(): ChatSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ChatSettings>;
    const validThinking =
      parsed.thinkingLevel === 'LOW' ||
      parsed.thinkingLevel === 'MEDIUM' ||
      parsed.thinkingLevel === 'HIGH' ||
      parsed.thinkingLevel === 'XHIGH';
    return {
      systemPrompt: typeof parsed.systemPrompt === 'string' ? parsed.systemPrompt : '',
      thinkingLevel: validThinking ? parsed.thinkingLevel! : 'LOW',
      interfaceTheme: normalizeThemeId(parsed.interfaceTheme),
      accentColor: normalizeAccentColor(parsed.accentColor),
      chatFontSize: normalizeChatFontSize(parsed.chatFontSize),
      memoryEnabled: typeof parsed.memoryEnabled === 'boolean' ? parsed.memoryEnabled : true,
      voiceName: normalizeVoiceName(parsed.voiceName),
      voiceInputEnabled:
        typeof parsed.voiceInputEnabled === 'boolean' ? parsed.voiceInputEnabled : true,
      voiceOutputEnabled:
        typeof parsed.voiceOutputEnabled === 'boolean' ? parsed.voiceOutputEnabled : true,
      aiCharacter: parsed.aiCharacter ? sanitizeAiCharacterConfig(parsed.aiCharacter) : undefined,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function sanitizeMemoriesList(parsed: unknown): MemoryItem[] {
  if (!Array.isArray(parsed)) return [];
  const now = Date.now();
  const seen = new Set<string>();
  const cleaned: MemoryItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const content = sanitizeMemoryContent((item as { content?: unknown }).content);
    if (!content) continue;
    const norm = content.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const rawId = (item as { id?: unknown }).id;
    const rawCreated = (item as { createdAt?: unknown }).createdAt;
    const rawUpdated = (item as { updatedAt?: unknown }).updatedAt;
    const createdAt =
      typeof rawCreated === 'number' && Number.isFinite(rawCreated) ? rawCreated : now;
    const updatedAt =
      typeof rawUpdated === 'number' && Number.isFinite(rawUpdated) ? rawUpdated : createdAt;
    cleaned.push({
      id: sanitizeFirestoreId(typeof rawId === 'string' && rawId ? rawId : createId()),
      content,
      category: sanitizeMemoryCategory((item as { category?: unknown }).category),
      createdAt,
      updatedAt,
    });
    if (cleaned.length >= 60) break;
  }
  cleaned.sort((a, b) => b.updatedAt - a.updatedAt);
  return cleaned;
}

function loadMemories(): MemoryItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_MEMORIES_KEY);
    if (!raw) return [];
    return sanitizeMemoriesList(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function createImageThumbnail(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 320;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      } catch {
        resolve(undefined);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(undefined);
    };
    img.src = url;
  });
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(loadConversations);
  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      const savedId = localStorage.getItem(STORAGE_ACTIVE_KEY);
      if (!savedId) return null;
      return conversations.some((c) => c.id === savedId) ? savedId : null;
    } catch {
      return null;
    }
  });
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MODEL_KEY);
      return normalizeModelId(saved ?? undefined);
    } catch {
      return 'gemini-3.1-flash-lite';
    }
  });
  const [settings, setSettings] = useState<ChatSettings>(loadSettings);
  const [memories, setMemories] = useState<MemoryItem[]>(loadMemories);
  const [composerValue, setComposerValue] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarDesktopOpen, setSidebarDesktopOpen] = useState(true);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const voiceModeOpenRef = useRef(false);
  voiceModeOpenRef.current = voiceModeOpen;
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);

  const initialSyncConsent = useMemo(() => loadConsentFromSyncStorage(), []);
  const [privacyAccepted, setPrivacyAccepted] = useState<boolean>(
    initialSyncConsent.privacyAccepted,
  );
  const [cookieAccepted, setCookieAccepted] = useState<boolean>(
    initialSyncConsent.cookieAccepted,
  );
  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [consentStep, setConsentStep] = useState<ConsentStep>('privacy');
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const privacyAcceptedRef = useRef(privacyAccepted);
  privacyAcceptedRef.current = privacyAccepted;
  const cookieAcceptedRef = useRef(cookieAccepted);
  cookieAcceptedRef.current = cookieAccepted;
  const pendingConsentActionRef = useRef<(() => void) | null>(null);
  const consentHydratedRef = useRef(
    initialSyncConsent.privacyAccepted && initialSyncConsent.cookieAccepted,
  );
  const consentHydrationPromiseRef = useRef<Promise<{
    privacyAccepted: boolean;
    cookieAccepted: boolean;
  }> | null>(null);
  const cloudConsentPushKeyRef = useRef<string>('');
  const cloudConsentStateRef = useRef<{
    uid: string;
    privacyAccepted: boolean;
    cookieAccepted: boolean;
  } | null>(null);

  const consentAccepted = privacyAccepted && cookieAccepted;

  const pushConsentToCloudIfNeeded = useCallback(
    (uid: string, privacy: boolean, cookie: boolean, force = false) => {
      if (!uid || (!privacy && !cookie)) return;
      const cloudKnown =
        cloudConsentStateRef.current?.uid === uid ? cloudConsentStateRef.current : null;
      const mergedPrivacy = privacy || Boolean(cloudKnown?.privacyAccepted);
      const mergedCookie = cookie || Boolean(cloudKnown?.cookieAccepted);
      if (
        !force &&
        cloudKnown &&
        cloudKnown.privacyAccepted === mergedPrivacy &&
        cloudKnown.cookieAccepted === mergedCookie
      ) {
        return;
      }
      const key = `${uid}:${mergedPrivacy ? '1' : '0'}${mergedCookie ? '1' : '0'}`;
      if (!force && cloudConsentPushKeyRef.current === key) return;
      cloudConsentPushKeyRef.current = key;
      cloudConsentStateRef.current = {
        uid,
        privacyAccepted: mergedPrivacy,
        cookieAccepted: mergedCookie,
      };
      void saveUserSettingsInCloud(uid, {
        privacyAccepted: mergedPrivacy,
        cookieAccepted: mergedCookie,
      }).catch(() => {
        if (cloudConsentPushKeyRef.current === key) {
          cloudConsentPushKeyRef.current = '';
        }
      });
    },
    [],
  );

  const applyMergedConsent = useCallback(
    (nextPrivacy: boolean, nextCookie: boolean, syncCloud = true) => {
      const mergedPrivacy = privacyAcceptedRef.current || nextPrivacy;
      const mergedCookie = cookieAcceptedRef.current || nextCookie;
      const changed =
        mergedPrivacy !== privacyAcceptedRef.current ||
        mergedCookie !== cookieAcceptedRef.current;

      privacyAcceptedRef.current = mergedPrivacy;
      cookieAcceptedRef.current = mergedCookie;

      if (changed) {
        setPrivacyAccepted(mergedPrivacy);
        setCookieAccepted(mergedCookie);
      }

      if (mergedPrivacy && mergedCookie) {
        consentHydratedRef.current = true;
      }

      if (mergedPrivacy || mergedCookie) {
        void saveConsentStatePersistent({
          privacyAccepted: mergedPrivacy,
          cookieAccepted: mergedCookie,
        });
        if (syncCloud) {
          const uid = auth.currentUser?.uid;
          if (uid) {
            pushConsentToCloudIfNeeded(uid, mergedPrivacy, mergedCookie, true);
          }
        }
      }
    },
    [pushConsentToCloudIfNeeded],
  );

  useEffect(() => {
    let active = true;
    const promise = loadConsentStatePersistent(2000).then((loaded) => {
      if (!active) return loaded;
      consentHydratedRef.current = true;
      const mergedPrivacy = privacyAcceptedRef.current || loaded.privacyAccepted;
      const mergedCookie = cookieAcceptedRef.current || loaded.cookieAccepted;
      if (mergedPrivacy || mergedCookie) {
        applyMergedConsent(mergedPrivacy, mergedCookie, false);
        const uid = auth.currentUser?.uid;
        if (uid && cloudConsentStateRef.current?.uid === uid) {
          pushConsentToCloudIfNeeded(uid, mergedPrivacy, mergedCookie, false);
        }
      }
      return { privacyAccepted: mergedPrivacy, cookieAccepted: mergedCookie };
    });
    consentHydrationPromiseRef.current = promise;
    return () => {
      active = false;
    };
  }, [applyMergedConsent, pushConsentToCloudIfNeeded]);

  const ensureUserConsent = useCallback((deferredAction?: () => void): boolean => {
    if (privacyAcceptedRef.current && cookieAcceptedRef.current) {
      return true;
    }
    if (deferredAction) {
      pendingConsentActionRef.current = deferredAction;
    }
    if (!consentHydratedRef.current && consentHydrationPromiseRef.current) {
      void consentHydrationPromiseRef.current.then((resolved) => {
        if (
          (privacyAcceptedRef.current && cookieAcceptedRef.current) ||
          (resolved.privacyAccepted && resolved.cookieAccepted)
        ) {
          const pending = pendingConsentActionRef.current;
          pendingConsentActionRef.current = null;
          pending?.();
          return;
        }
        setConsentStep(privacyAcceptedRef.current ? 'cookies' : 'privacy');
        setConsentModalOpen(true);
      });
      return false;
    }
    setConsentStep(privacyAcceptedRef.current ? 'cookies' : 'privacy');
    setConsentModalOpen(true);
    return false;
  }, []);

  const handleAcceptPrivacy = useCallback(() => {
    applyMergedConsent(true, cookieAcceptedRef.current, true);
    setConsentStep('cookies');
  }, [applyMergedConsent]);

  const handleAcceptCookies = useCallback(() => {
    applyMergedConsent(true, true, true);
    setConsentModalOpen(false);
    const pending = pendingConsentActionRef.current;
    pendingConsentActionRef.current = null;
    if (pending) {
      pending();
    } else {
      setComposerFocusSignal((n) => n + 1);
    }
  }, [applyMergedConsent]);

  const handleCloseConsentModal = useCallback(() => {
    pendingConsentActionRef.current = null;
    setConsentModalOpen(false);
  }, []);

  const handleOpenConsentInfo = useCallback(() => {
    setConsentStep('privacy');
    setConsentModalOpen(true);
  }, []);

  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('user');
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const isEmbeddedIframe = useMemo(() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const isStandaloneFullScreen = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('preview') === '1') return false;
      if (params.get('standalone') === '1') return true;
    } catch {
      // ignore URL parsing issues
    }
    return !isEmbeddedIframe;
  }, [isEmbeddedIframe]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('codex-standalone', isStandaloneFullScreen);
    return () => {
      document.documentElement.classList.remove('codex-standalone');
    };
  }, [isStandaloneFullScreen]);

  const [standaloneViewportHeight, setStandaloneViewportHeight] = useState<string | null>(null);

  useEffect(() => {
    if (!isStandaloneFullScreen || typeof window === 'undefined') {
      setStandaloneViewportHeight(null);
      return;
    }

    const updateHeight = () => {
      const vv = window.visualViewport;
      if (!vv) {
        setStandaloneViewportHeight(null);
        return;
      }
      // Когда на iPhone/Android открыта экранная клавиатура, подстраиваем высоту под видимую область
      const keyboardOpen = window.innerHeight - vv.height > 80;
      setStandaloneViewportHeight(keyboardOpen ? `${Math.round(vv.height)}px` : null);
    };

    updateHeight();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateHeight);
    vv?.addEventListener('scroll', updateHeight);
    window.addEventListener('resize', updateHeight);

    return () => {
      vv?.removeEventListener('resize', updateHeight);
      vv?.removeEventListener('scroll', updateHeight);
      window.removeEventListener('resize', updateHeight);
    };
  }, [isStandaloneFullScreen]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const userAbortedRef = useRef<boolean>(false);
  const isStreamingRef = useRef<boolean>(false);
  const streamingAssistantIdRef = useRef<string | null>(null);
  const modelDropdownRef = useRef<HTMLDivElement | null>(null);
  const modelPopoverRef = useRef<HTMLDivElement | null>(null);
  const modelMenuDraggedRef = useRef(false);
  const messageFilesRef = useRef<Map<string, File[]>>(new Map());
  const conversationsRef = useRef<Conversation[]>(conversations);
  const memoriesRef = useRef<MemoryItem[]>(memories);
  const memoryEnabledRef = useRef<boolean>(settings.memoryEnabled !== false);
  const activeIdRef = useRef<string | null>(activeId);
  const userExplicitlyStartedNewChatRef = useRef<boolean>(false);
  const initialCloudActiveAppliedRef = useRef<boolean>(false);
  const cloudSettingsHydratedRef = useRef<boolean>(false);
  const locallyDeletedIdsRef = useRef<Set<string>>(new Set());
  const locallyDeletedMsgIdsRef = useRef<Set<string>>(new Set());
  const locallyDeletedMemoryIdsRef = useRef<Set<string>>(new Set());
  const cloudConvIdsRef = useRef<Set<string>>(new Set());
  const pendingConvCreatesRef = useRef<Map<string, Promise<void>>>(new Map());
  const pendingCloudMsgIdsRef = useRef<Set<string>>(new Set());
  const hasActiveChatInteractionRef = useRef<boolean>(false);
  const composerValueRef = useRef<string>(composerValue);
  const pendingAttachmentsRef = useRef<PendingAttachment[]>(pendingAttachments);

  conversationsRef.current = conversations;
  memoriesRef.current = memories;
  memoryEnabledRef.current = settings.memoryEnabled !== false;
  activeIdRef.current = activeId;
  isStreamingRef.current = isStreaming;
  composerValueRef.current = composerValue;
  pendingAttachmentsRef.current = pendingAttachments;

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const currentModelId = normalizeModelId(activeConversation?.model ?? selectedModel);
  const currentModelOption =
    GEMINI_MODELS.find((m) => m.id === currentModelId) ?? GEMINI_MODELS[0];

  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithGoogleOnce();
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-blocked') {
        setAuthError(
          'Браузер заблокировал окно входа Google. Разрешите всплывающие окна в настройках сайта и нажмите «Войти» ещё раз.',
        );
      } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setAuthError('Не удалось войти через Google. Попробуйте ещё раз.');
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    try {
      await clearFirebaseAuthMirrorFromIndexedDb();
      await signOut(auth);
      setUserRole('user');
      try {
        sessionStorage.removeItem(SESSION_ROLE_CACHE_KEY);
      } catch {
        // ignore
      }
      initialCloudActiveAppliedRef.current = false;
      cloudSettingsHydratedRef.current = false;
    } catch {
      // ignore
    }
  }, []);

  const userRef = useRef<User | null>(user);
  userRef.current = user;

  const getAuthToken = useCallback(async (): Promise<string | null> => {
    const current = auth.currentUser ?? userRef.current;
    if (!current) return null;
    try {
      return await current.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const verifyUserRoleFromServer = useCallback(async (targetUser: User | null) => {
    if (!targetUser) {
      setUserRole('user');
      try {
        sessionStorage.removeItem(SESSION_ROLE_CACHE_KEY);
      } catch {
        // ignore
      }
      return;
    }

    try {
      const cachedRaw = sessionStorage.getItem(SESSION_ROLE_CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { uid?: unknown; role?: unknown };
        if (parsed.uid === targetUser.uid && (parsed.role === 'developer' || parsed.role === 'user')) {
          setUserRole(parsed.role);
        }
      }
    } catch {
      // ignore cache parse errors
    }

    try {
      const token = await targetUser.getIdToken();
      const res = await fetch('/api/auth/role', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        setUserRole('user');
        return;
      }
      const data = (await res.json()) as { role?: unknown; authenticated?: unknown };
      const verifiedRole: UserRole =
        data.authenticated === true && data.role === 'developer' ? 'developer' : 'user';
      setUserRole(verifiedRole);
      try {
        sessionStorage.setItem(
          SESSION_ROLE_CACHE_KEY,
          JSON.stringify({ uid: targetUser.uid, role: verifiedRole }),
        );
      } catch {
        // ignore storage errors
      }
    } catch {
      setUserRole('user');
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as ServerHealth;
          setGeminiConfigured(Boolean(data.geminiConfigured));
          return;
        }
      } catch {
        // Повторяем один раз, если сервер ещё просыпается
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    setGeminiConfigured(false);
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    if (settingsOpen && user) {
      void verifyUserRoleFromServer(user);
    }
  }, [settingsOpen, user, verifyUserRoleFromServer]);

  // Восстановление локальных чатов и памяти из IndexedDB, если localStorage был очищен браузером
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [idbConvs, idbActive, idbMemories] = await Promise.all([
        conversationsRef.current.length > 0 ? Promise.resolve(null) : loadConversationsFromIndexedDb(),
        conversationsRef.current.length > 0 ? Promise.resolve(null) : loadActiveIdFromIndexedDb(),
        memoriesRef.current.length > 0 ? Promise.resolve(null) : loadMemoriesFromIndexedDb(),
      ]);
      if (cancelled) return;

      if (idbMemories && idbMemories.length > 0 && memoriesRef.current.length === 0) {
        const cleanedMems = sanitizeMemoriesList(idbMemories);
        if (cleanedMems.length > 0) {
          memoriesRef.current = cleanedMems;
          setMemories(cleanedMems);
          if (auth.currentUser) {
            void syncLocalMemoriesToCloud(auth.currentUser.uid, cleanedMems).catch(() => {});
          }
        }
      }

      if (!idbConvs || idbConvs.length === 0 || conversationsRef.current.length > 0) return;
      const cleaned = sanitizeConversationsList(idbConvs);
      if (cleaned.length === 0) return;
      setConversations((prev) => (prev.length > 0 ? prev : cleaned));
      if (
        !activeIdRef.current &&
        !isStreamingRef.current &&
        !userExplicitlyStartedNewChatRef.current
      ) {
        const target =
          idbActive && cleaned.some((c) => c.id === idbActive) ? idbActive : cleaned[0].id;
        activeIdRef.current = target;
        setActiveId(target);
      }
      if (auth.currentUser) {
        void syncLocalConversationsToCloud(auth.currentUser.uid, cleaned).catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Подписка на авторизацию Firebase и синхронизация чатов и памяти в облако Firestore
  useEffect(() => {
    let active = true;
    void auth
      .authStateReady()
      .then(() => {
        if (active) setAuthReady(true);
      })
      .catch(() => {
        if (active) setAuthReady(true);
      });

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      void verifyUserRoleFromServer(nextUser);
      if (!nextUser) {
        initialCloudActiveAppliedRef.current = false;
        cloudSettingsHydratedRef.current = false;
        return;
      }
      setAuthError(null);
      cloudSettingsHydratedRef.current = false;
      void backupFirebaseAuthSessionToIndexedDb();
      void syncLocalConversationsToCloud(nextUser.uid, conversationsRef.current).catch(() => {});
      void syncLocalMemoriesToCloud(nextUser.uid, memoriesRef.current).catch(() => {});
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [verifyUserRoleFromServer]);

  // Отправка сигнала присутствия на сервер (онлайн сейчас и всего пользователей) и фиксация активности аккаунта в Firestore
  useEffect(() => {
    if (!authReady) return;
    const visitorId = getOrCreateVisitorId();
    const tabId = getTabSessionId();
    let cancelled = false;
    let lastHeartbeatSentMs = 0;
    let lastCloudTouchMs = 0;

    const sendHeartbeat = async (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      if (!force && now - lastHeartbeatSentMs < 5_000) return;
      lastHeartbeatSentMs = now;

      const currentUser = auth.currentUser ?? user;
      let token: string | null = null;
      if (currentUser) {
        try {
          token = await currentUser.getIdToken();
        } catch {
          token = null;
        }
      }

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        await fetch('/api/presence', {
          method: 'POST',
          headers,
          body: JSON.stringify({ visitorId, tabId }),
          cache: 'no-store',
        });
      } catch {
        // ignore transient network errors
      }

      if (currentUser && currentUser.emailVerified && Date.now() - lastCloudTouchMs >= 45_000) {
        lastCloudTouchMs = Date.now();
        void touchUserAccountPresence(currentUser.uid).catch(() => {});
      }
    };

    void sendHeartbeat(true);

    const intervalId = window.setInterval(() => {
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      const elapsed = Date.now() - lastHeartbeatSentMs;
      if (isVisible || elapsed >= 50_000) {
        void sendHeartbeat(false);
      }
    }, 25_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void sendHeartbeat(true);
      }
    };
    const onPageShow = () => {
      void sendHeartbeat(true);
    };
    const onFocus = () => {
      void sendHeartbeat(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onFocus);
    };
  }, [authReady, user, settingsOpen]);

  const hydrateUnloadedCloudConversations = useCallback(
    async (uid: string, maxToFetch = 15, excludeConvId?: string | null) => {
      const candidates = conversationsRef.current
        .filter((c) => c.id !== excludeConvId && c.messages.length === 0)
        .slice(0, maxToFetch);
      if (candidates.length === 0) return;

      const loadedMap = new Map<string, Message[]>();
      for (let i = 0; i < candidates.length; i += 5) {
        const batch = candidates.slice(i, i + 5);
        await Promise.all(
          batch.map(async (conv) => {
            try {
              const msgs = await fetchConversationMessagesInCloud(uid, conv.id);
              if (msgs.length > 0) {
                loadedMap.set(conv.id, msgs);
              }
            } catch {
              // ignore individual conversation fetch failure
            }
          }),
        );
      }

      if (loadedMap.size === 0) return;
      const updated = conversationsRef.current.map((conv) => {
        if (conv.messages.length > 0) return conv;
        const msgs = loadedMap.get(conv.id);
        return msgs ? { ...conv, messages: msgs } : conv;
      });
      conversationsRef.current = updated;
      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.messages.length > 0) return conv;
          const msgs = loadedMap.get(conv.id);
          return msgs ? { ...conv, messages: msgs } : conv;
        }),
      );
    },
    [],
  );

  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    let backgroundHydrated = false;

    const unsubConvs = subscribeUserConversations(
      uid,
      (cloudConvs) => {
        const cloudIds = new Set(cloudConvs.map((c) => c.id));
        cloudConvIdsRef.current = cloudIds;
        setConversations((prev) => {
          const prevById = new Map(prev.map((c) => [c.id, c]));
          const merged = cloudConvs.map((cloud) => {
            const local = prevById.get(cloud.id);
            return {
              ...cloud,
              messages: local ? local.messages : [],
            };
          });
          // Сохраняем локальные несинхронизированные чаты (чтобы не выкидывало из текущего чата)
          for (const local of prev) {
            if (
              !cloudIds.has(local.id) &&
              !locallyDeletedIdsRef.current.has(local.id) &&
              (local.messages.length > 0 || local.id === activeIdRef.current)
            ) {
              merged.push(local);
            }
          }
          merged.sort((a, b) => b.updatedAt - a.updatedAt);
          return merged;
        });

        // Фоново подгружаем сообщения недавних облачных чатов для быстрого поиска по прошлым беседам
        if (!backgroundHydrated) {
          backgroundHydrated = true;
          window.setTimeout(() => {
            void hydrateUnloadedCloudConversations(uid, 10, activeIdRef.current);
          }, 1200);
        }
      },
      () => {},
    );

    const unsubMemories = subscribeUserMemories(
      uid,
      (cloudMems) => {
        setMemories((prev) => {
          const filteredCloud = cloudMems.filter(
            (m) => !locallyDeletedMemoryIdsRef.current.has(m.id),
          );
          const cloudIds = new Set(filteredCloud.map((m) => m.id));
          const cloudNormalized = new Set(filteredCloud.map((m) => m.content.toLowerCase()));
          const merged = [...filteredCloud];
          for (const local of prev) {
            if (
              !cloudIds.has(local.id) &&
              !cloudNormalized.has(local.content.toLowerCase()) &&
              !locallyDeletedMemoryIdsRef.current.has(local.id) &&
              Date.now() - local.updatedAt < 60000
            ) {
              merged.push(local);
            }
          }
          merged.sort((a, b) => b.updatedAt - a.updatedAt);
          return merged;
        });
      },
      () => {},
    );

    const unsubSettings = subscribeUserSettings(
      uid,
      (cloudData) => {
        cloudSettingsHydratedRef.current = true;
        const cloudPrivacy = cloudData?.settings.privacyAccepted === true;
        const cloudCookie = cloudData?.settings.cookieAccepted === true;
        cloudConsentStateRef.current = {
          uid,
          privacyAccepted: cloudPrivacy,
          cookieAccepted: cloudCookie,
        };
        if (cloudPrivacy || cloudCookie) {
          applyMergedConsent(cloudPrivacy, cloudCookie, false);
        }
        const localPrivacy = privacyAcceptedRef.current;
        const localCookie = cookieAcceptedRef.current;
        if (
          (localPrivacy && !cloudPrivacy) ||
          (localCookie && !cloudCookie)
        ) {
          pushConsentToCloudIfNeeded(uid, localPrivacy, localCookie, false);
        }
        if (!cloudData) return;
        setSettings(cloudData.settings);
        if (
          !initialCloudActiveAppliedRef.current &&
          !activeIdRef.current &&
          !isStreamingRef.current &&
          !hasActiveChatInteractionRef.current &&
          !userExplicitlyStartedNewChatRef.current &&
          cloudData.activeConversationId
        ) {
          initialCloudActiveAppliedRef.current = true;
          activeIdRef.current = cloudData.activeConversationId;
          setActiveId(cloudData.activeConversationId);
        }
      },
      () => {
        cloudSettingsHydratedRef.current = true;
      },
    );

    return () => {
      unsubConvs();
      unsubMemories();
      unsubSettings();
    };
  }, [user, hydrateUnloadedCloudConversations, applyMergedConsent, pushConsentToCloudIfNeeded]);

  useEffect(() => {
    if (!user || !activeId) return;
    const uid = user.uid;
    const convId = activeId;

    const unsubMsgs = subscribeConversationMessages(
      uid,
      convId,
      (cloudMsgs) => {
        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== convId) return conv;
            // Сохраняем миниатюры локальных вложений, свежие несинхронизированные сообщения и текущий ответ ассистента
            const localById = new Map(conv.messages.map((m) => [m.id, m]));
            const cloudIds = new Set(cloudMsgs.map((cm) => cm.id));
            const mergedMsgs: Message[] = cloudMsgs
              .filter((cm) => !locallyDeletedMsgIdsRef.current.has(cm.id))
              .map((cm) => {
                const local = localById.get(cm.id);
                return {
                  ...cm,
                  attachments: local?.attachments ?? cm.attachments,
                  sources: cm.sources && cm.sources.length > 0 ? cm.sources : local?.sources,
                  generatedFiles:
                    cm.generatedFiles && cm.generatedFiles.length > 0
                      ? cm.generatedFiles
                      : local?.generatedFiles,
                  generatedImages:
                    cm.generatedImages && cm.generatedImages.length > 0
                      ? cm.generatedImages
                      : local?.generatedImages,
                };
              });
            const now = Date.now();
            const isActivelyStreamingThisConv =
              isStreamingRef.current && convId === activeIdRef.current;
            const preserveAllLocal =
              cloudMsgs.length === 0 ||
              !cloudConvIdsRef.current.has(convId) ||
              isActivelyStreamingThisConv;
            for (const localMsg of conv.messages) {
              if (
                !cloudIds.has(localMsg.id) &&
                !locallyDeletedMsgIdsRef.current.has(localMsg.id) &&
                (preserveAllLocal ||
                  localMsg.id === streamingAssistantIdRef.current ||
                  pendingCloudMsgIdsRef.current.has(localMsg.id) ||
                  now - localMsg.createdAt < 60000)
              ) {
                mergedMsgs.push(localMsg);
              }
            }
            mergedMsgs.sort((a, b) => a.createdAt - b.createdAt);
            return {
              ...conv,
              messages: mergedMsgs,
            };
          }),
        );
      },
      () => {},
    );

    return () => unsubMsgs();
  }, [user, activeId]);

  const flushLocalStorage = useCallback((list: Conversation[], currentActive: string | null) => {
    const persistable = list.map((conv) => ({
      ...conv,
      messages: conv.messages.filter(
        (m) =>
          !(
            m.role === 'assistant' &&
            !m.error &&
            !(m.content || '').trim() &&
            !(m.generatedFiles && m.generatedFiles.length > 0) &&
            !(m.generatedImages && m.generatedImages.length > 0)
          ),
      ),
    }));
    try {
      localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(persistable));
    } catch {
      try {
        const compact = persistable.map((conv, idx) =>
          idx > 2
            ? {
                ...conv,
                messages: conv.messages.map((m) =>
                  m.attachments
                    ? {
                        ...m,
                        attachments: m.attachments.map(({ thumbnailUrl: _t, ...rest }) => rest),
                      }
                    : m,
                ),
              }
            : conv,
        );
        localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(compact));
      } catch {
        // Игнорируем переполнение localStorage
      }
    }
    try {
      if (currentActive) {
        localStorage.setItem(STORAGE_ACTIVE_KEY, currentActive);
      } else {
        localStorage.removeItem(STORAGE_ACTIVE_KEY);
      }
    } catch {
      // ignore
    }
    void saveConversationsToIndexedDb(persistable);
    void saveActiveIdToIndexedDb(currentActive);
    if (auth.currentUser) {
      void backupFirebaseAuthSessionToIndexedDb();
    }
  }, []);

  useEffect(() => {
    if (isStreaming) {
      return;
    }
    const timer = window.setTimeout(() => {
      flushLocalStorage(conversations, activeId);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [conversations, activeId, isStreaming, flushLocalStorage]);

  const isUnsafeToReloadPage = useCallback(() => {
    return (
      isStreamingRef.current ||
      voiceModeOpenRef.current ||
      activeIdRef.current !== null ||
      hasActiveChatInteractionRef.current ||
      composerValueRef.current.trim().length > 0 ||
      pendingAttachmentsRef.current.length > 0
    );
  }, []);

  const tryRecoverAuthSessionAndReload = useCallback(
    async (timeoutMs: number) => {
      try {
        if (auth.currentUser || isUnsafeToReloadPage()) return;
        const lastTryRaw = sessionStorage.getItem('codex_auth_recover_ts');
        const lastTry = lastTryRaw ? Number(lastTryRaw) : 0;
        if (Number.isFinite(lastTry) && Date.now() - lastTry < 30000) {
          return;
        }
        const restored = await restoreFirebaseAuthSessionFromIndexedDb(timeoutMs);
        if (isUnsafeToReloadPage()) {
          return;
        }
        if (restored && (await hasFirebaseAuthSessionInLocalStorage()) && !auth.currentUser) {
          flushLocalStorage(conversationsRef.current, activeIdRef.current);
          sessionStorage.setItem('codex_auth_recover_ts', String(Date.now()));
          window.location.reload();
        }
      } catch {
        // ignore storage/reload errors
      }
    },
    [flushLocalStorage, isUnsafeToReloadPage],
  );

  // Если сервер просыпался дольше 4.5с на холодном старте, пробуем восстановить сессию ещё раз (только если пользователь ещё не начал чат)
  useEffect(() => {
    if (!authReady || user || isUnsafeToReloadPage()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled && !auth.currentUser && !isUnsafeToReloadPage()) {
        void tryRecoverAuthSessionAndReload(8000);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authReady, user, tryRecoverAuthSessionAndReload, isUnsafeToReloadPage]);

  useEffect(() => {
    const handlePageHide = () => {
      flushLocalStorage(conversationsRef.current, activeIdRef.current);
    };
    const handleResume = () => {
      if (auth.currentUser) {
        void refreshAndBackupAuthSession().catch(() => {});
      } else if (!isUnsafeToReloadPage()) {
        void tryRecoverAuthSessionAndReload(6000);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushLocalStorage(conversationsRef.current, activeIdRef.current);
      } else if (document.visibilityState === 'visible') {
        handleResume();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    window.addEventListener('pageshow', handleResume);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      window.removeEventListener('pageshow', handleResume);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushLocalStorage, tryRecoverAuthSessionAndReload, isUnsafeToReloadPage]);

  useEffect(() => {
    if (!user || !cloudSettingsHydratedRef.current) return;
    void saveUserSettingsInCloud(user.uid, {
      activeConversationId: activeId ?? '',
    }).catch(() => {});
  }, [user, activeId]);

  useEffect(() => {
    applyInterfaceAppearance(
      settings.interfaceTheme,
      settings.accentColor,
      settings.chatFontSize,
    );
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MEMORIES_KEY, JSON.stringify(memories));
    } catch {
      // ignore
    }
    void saveMemoriesToIndexedDb(memories);
  }, [memories]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MODEL_KEY, selectedModel);
    } catch {
      // ignore
    }
  }, [selectedModel]);

  useEffect(() => {
    if (!modelMenuOpen) return;

    let startX = 0;
    let startY = 0;
    let startedOutside = false;
    let moved = false;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (modelDropdownRef.current?.contains(target)) {
        startedOutside = false;
        return;
      }
      startedOutside = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!startedOutside) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        moved = true;
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!startedOutside) return;
      startedOutside = false;
      const target = e.target as Node | null;
      if (
        !moved &&
        target &&
        modelDropdownRef.current &&
        !modelDropdownRef.current.contains(target)
      ) {
        setModelMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelMenuOpen(false);
      }
    };

    const handleClickCapture = (e: MouseEvent) => {
      // Fallback for synthetic clicks without prior pointerup
      const target = e.target as Node | null;
      if (
        target &&
        modelDropdownRef.current &&
        !modelDropdownRef.current.contains(target)
      ) {
        if (!moved) {
          setModelMenuOpen(false);
        }
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerup', handlePointerUp, { passive: true });
    document.addEventListener('click', handleClickCapture, { passive: true });
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('click', handleClickCapture);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const popover = modelPopoverRef.current;
    if (!popover) return;

    let touchStartY = 0;
    let lastTouchY = 0;
    let dragging = false;

    const getChatScroller = () =>
      document.querySelector('[data-chat-scroll="true"]') as HTMLElement | null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      touchStartY = e.touches[0].clientY;
      lastTouchY = touchStartY;
      dragging = false;
      modelMenuDraggedRef.current = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      if (!dragging && Math.abs(y - touchStartY) > 8) {
        dragging = true;
        modelMenuDraggedRef.current = true;
      }
      if (dragging) {
        const scroller = getChatScroller();
        if (scroller) {
          const deltaY = lastTouchY - y;
          scroller.scrollTop += deltaY;
          e.preventDefault();
        }
      }
      lastTouchY = y;
    };

    const onTouchEnd = () => {
      if (dragging) {
        window.setTimeout(() => {
          modelMenuDraggedRef.current = false;
        }, 80);
      }
      dragging = false;
    };

    const onWheel = (e: WheelEvent) => {
      const scroller = getChatScroller();
      if (scroller) {
        scroller.scrollTop += e.deltaY;
        e.preventDefault();
      }
    };

    popover.addEventListener('touchstart', onTouchStart, { passive: true });
    popover.addEventListener('touchmove', onTouchMove, { passive: false });
    popover.addEventListener('touchend', onTouchEnd, { passive: true });
    popover.addEventListener('touchcancel', onTouchEnd, { passive: true });
    popover.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      popover.removeEventListener('touchstart', onTouchStart);
      popover.removeEventListener('touchmove', onTouchMove);
      popover.removeEventListener('touchend', onTouchEnd);
      popover.removeEventListener('touchcancel', onTouchEnd);
      popover.removeEventListener('wheel', onWheel);
    };
  }, [modelMenuOpen]);

  const handleAddFiles = useCallback(
    (fileList: FileList | File[]) => {
      if (!ensureUserConsent()) return;
      setAttachmentError(null);
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const availableSlots = MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length;
      if (availableSlots <= 0) {
        setAttachmentError(
          `Можно прикрепить не более ${MAX_ATTACHMENTS_PER_MESSAGE} файлов за одно сообщение.`,
        );
        return;
      }

      const nextToAdd: PendingAttachment[] = [];
      let firstError: string | null = null;

      for (const file of incoming.slice(0, availableSlots)) {
        const result = validateAttachmentFile(file);
        if (!result.ok) {
          if (!firstError) firstError = result.error;
          continue;
        }
        const previewUrl =
          result.kind === 'image' || result.kind === 'video'
            ? URL.createObjectURL(file)
            : undefined;
        nextToAdd.push({
          id: createId(),
          file,
          name: file.name,
          size: file.size,
          mimeType: file.type,
          kind: result.kind,
          previewUrl,
        });
      }

      if (incoming.length > availableSlots && !firstError) {
        firstError = `Добавлены первые ${availableSlots} файла(ов). Максимум — ${MAX_ATTACHMENTS_PER_MESSAGE} вложений.`;
      }

      if (firstError) {
        setAttachmentError(firstError);
      }
      if (nextToAdd.length > 0) {
        setPendingAttachments((prev) => [...prev, ...nextToAdd]);
      }
    },
    [pendingAttachments.length, ensureUserConsent],
  );

  const handleRemoveAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
    setAttachmentError(null);
  }, []);

  const handleStopStreaming = useCallback(() => {
    userAbortedRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
  }, []);

  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      handleStopStreaming();
    }
    hasActiveChatInteractionRef.current = true;
    userExplicitlyStartedNewChatRef.current = true;
    setPendingAttachments((prev) => {
      for (const att of prev) {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      }
      return [];
    });
    setAttachmentError(null);
    activeIdRef.current = null;
    setActiveId(null);
    setComposerValue('');
  }, [isStreaming, handleStopStreaming]);

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [handleNewChat]);

      const applyMemoryChanges = useCallback(
        (changes: MemoryMutationPayload) => {
          if (
            changes.add.length === 0 &&
            changes.update.length === 0 &&
            changes.removeIds.length === 0
          ) {
            return;
          }
          const { nextList, upserted, removedIds } = mergeMemoryChanges(
            memoriesRef.current,
            changes,
            createId,
          );
          memoriesRef.current = nextList;
          setMemories(nextList);

          const cloudUser = user ?? auth.currentUser;
          if (cloudUser) {
            for (const delId of removedIds) {
              locallyDeletedMemoryIdsRef.current.add(delId);
              void deleteMemoryInCloud(cloudUser.uid, delId).catch(() => {});
            }
            for (const item of upserted) {
              locallyDeletedMemoryIdsRef.current.delete(item.id);
              void upsertMemoryInCloud(cloudUser.uid, item).catch(() => {});
            }
          }
        },
        [user],
      );

      const streamAssistantReply = useCallback(
    async (
      conversationId: string,
      historyForApi: Array<{ role: 'user' | 'assistant'; content: string }>,
      modelId: string,
      filesToUpload: File[] = [],
    ) => {
      const assistantMessageId = createId();
      const modelLabel =
        GEMINI_MODELS.find((m) => m.id === modelId)?.name ?? modelId;

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId
            ? {
                ...conv,
                updatedAt: Date.now(),
                messages: [
                  ...conv.messages,
                  {
                    id: assistantMessageId,
                    role: 'assistant',
                    content: '',
                    createdAt: Date.now(),
                    model: modelLabel,
                  },
                ],
              }
            : conv,
        ),
      );

      const controller = new AbortController();
      userAbortedRef.current = false;
      abortControllerRef.current = controller;
      streamingAssistantIdRef.current = assistantMessageId;
      isStreamingRef.current = true;
      setIsStreaming(true);

      let latestModelLabel = modelLabel;
      let latestContent = '';
      let latestError = false;
      let latestGeneratedFiles: GeneratedFileMetadata[] = [];
      let latestGeneratedImages: GeneratedImageMetadata[] = [];
      let rafId: number | null = null;
      let pendingPatch: Partial<Message> | null = null;

      const applyAssistantPatch = (patch: Partial<Message>, bumpUpdatedAt = false) => {
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === conversationId
              ? {
                  ...conv,
                  ...(bumpUpdatedAt ? { updatedAt: Date.now() } : null),
                  messages: conv.messages.map((m) =>
                    m.id === assistantMessageId ? { ...m, ...patch } : m,
                  ),
                }
              : conv,
          ),
        );
      };

      const updateAssistantMessage = (patch: Partial<Message>, immediate = false) => {
        if (patch.model !== undefined) latestModelLabel = patch.model;
        if (patch.content !== undefined) latestContent = patch.content;
        if (patch.error !== undefined) latestError = patch.error;
        if (patch.generatedFiles !== undefined) latestGeneratedFiles = patch.generatedFiles;
        if (patch.generatedImages !== undefined) latestGeneratedImages = patch.generatedImages;

        if (immediate || typeof requestAnimationFrame === 'undefined') {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          const combined = pendingPatch ? { ...pendingPatch, ...patch } : patch;
          pendingPatch = null;
          applyAssistantPatch(combined, true);
          return;
        }

        pendingPatch = pendingPatch ? { ...pendingPatch, ...patch } : { ...patch };
        if (rafId === null) {
          rafId = requestAnimationFrame(() => {
            rafId = null;
            if (pendingPatch) {
              const flush = pendingPatch;
              pendingPatch = null;
              applyAssistantPatch(flush);
            }
          });
        }
      };

      let accumulated = '';
      let skippedCloudSave = false;
      const lastUserTurnText =
        [...historyForApi].reverse().find((m) => m.role === 'user')?.content ?? '';

      try {
        const isMemoryOn = memoryEnabledRef.current;
        const pastChatsContext = isMemoryOn
          ? buildPastChatsContext(conversationsRef.current, conversationId, lastUserTurnText)
          : '';
        const currentConv = conversationsRef.current.find((c) => c.id === conversationId);
        const previousGeneratedFiles = (currentConv?.messages ?? [])
          .flatMap((m) => (Array.isArray(m.generatedFiles) ? m.generatedFiles : []))
          .slice(-10)
          .map((f) => ({
            id: f.id,
            filename: f.filename,
            format: f.format,
            title: f.title,
            downloadToken: f.downloadToken,
          }));

        const previousGeneratedImages = (currentConv?.messages ?? [])
          .flatMap((m) => (Array.isArray(m.generatedImages) ? m.generatedImages : []))
          .slice(-8)
          .map((img) => ({
            id: img.id,
            prompt: img.prompt,
            summary: img.summary,
            downloadToken: img.downloadToken,
          }));

        const payload = {
          conversationId,
          model: modelId,
          messages: historyForApi,
          systemPrompt: settings.systemPrompt,
          thinkingLevel: settings.thinkingLevel,
          memoryEnabled: isMemoryOn,
          memories: isMemoryOn
            ? memoriesRef.current.slice(0, 50).map((m) => ({
                content: m.content,
                category: m.category,
              }))
            : [],
          pastChatsContext,
          previousGeneratedFiles,
          previousGeneratedImages,
          ...(settings.aiCharacter ? { aiCharacter: settings.aiCharacter } : {}),
        };

        const authToken = auth.currentUser
          ? await auth.currentUser.getIdToken(false).catch(() => null)
          : null;

        const executeFetch = async (): Promise<Response> => {
          const authHeader: Record<string, string> = authToken
            ? { Authorization: `Bearer ${authToken}` }
            : {};
          if (filesToUpload.length > 0) {
            const formData = new FormData();
            formData.append('payload', JSON.stringify(payload));
            for (const file of filesToUpload) {
              formData.append('files', file);
            }
            return fetch('/api/chat', {
              method: 'POST',
              headers: authHeader,
              signal: controller.signal,
              body: formData,
            });
          }
          return fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeader },
            signal: controller.signal,
            body: JSON.stringify(payload),
          });
        };

        const runStreamAttempt = async (): Promise<void> => {
          let res: Response;
          try {
            res = await executeFetch();
          } catch (fetchErr: unknown) {
            if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
              throw fetchErr;
            }
            await new Promise((resolve) => setTimeout(resolve, 180));
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            res = await executeFetch();
          }

          if (!res.ok) {
            let errorText = 'Не удалось получить ответ от Google Gemini.';
            try {
              const errJson = (await res.json()) as { error?: string; code?: string };
              if (errJson.error) errorText = errJson.error;
              if (errJson.code === 'API_KEY_MISSING') {
                setGeminiConfigured(false);
              }
            } catch {
              // Оставляем текст ошибки по умолчанию
            }
            updateAssistantMessage({ content: errorText, error: true });
            return;
          }

          setGeminiConfigured(true);

          let receivedError = false;
          let streamDone = false;

          const processLine = (rawLine: string): boolean => {
            const trimmed = rawLine.trim();
            if (!trimmed.startsWith('data:')) return false;
            const dataPayload = trimmed.slice(5).trim();
            if (dataPayload === '[DONE]') {
              streamDone = true;
              return false;
            }
            try {
              const parsed = JSON.parse(dataPayload) as {
                delta?: string;
                error?: string;
                modelUsed?: string;
                fileStatus?: FileGenerationStatus;
                generatedFile?: GeneratedFileMetadata;
                imageStatus?: ImageGenerationStatus;
                generatedImage?: GeneratedImageMetadata;
              };
              if (parsed.modelUsed) {
                const usedLabel =
                  GEMINI_MODELS.find((m) => m.id === parsed.modelUsed)?.name ??
                  parsed.modelUsed;
                updateAssistantMessage({ model: usedLabel });
              }
              if (parsed.fileStatus) {
                updateAssistantMessage({ fileStatus: parsed.fileStatus }, true);
              }
              if (parsed.imageStatus) {
                updateAssistantMessage(
                  {
                    imageStatus:
                      parsed.imageStatus.stage === 'done' ? undefined : parsed.imageStatus,
                  },
                  true,
                );
              }
              if (parsed.generatedFile && parsed.generatedFile.id) {
                const exists = latestGeneratedFiles.some(
                  (f) => f.id === parsed.generatedFile!.id,
                );
                if (!exists) {
                  latestGeneratedFiles = [...latestGeneratedFiles, parsed.generatedFile];
                }
                updateAssistantMessage(
                  { generatedFiles: [...latestGeneratedFiles], fileStatus: undefined },
                  true,
                );
              }
              if (parsed.generatedImage && parsed.generatedImage.id) {
                const exists = latestGeneratedImages.some(
                  (img) => img.id === parsed.generatedImage!.id,
                );
                if (!exists) {
                  latestGeneratedImages = [...latestGeneratedImages, parsed.generatedImage];
                }
                updateAssistantMessage(
                  { generatedImages: [...latestGeneratedImages], imageStatus: undefined },
                  true,
                );
              }
              if (parsed.error) {
                receivedError = true;
                updateAssistantMessage(
                  {
                    content: parsed.error,
                    error: true,
                    fileStatus: undefined,
                    imageStatus: undefined,
                  },
                  true,
                );
                return true;
              }
              if (parsed.delta) {
                const isFirstDelta = accumulated.length === 0;
                accumulated += parsed.delta;
                updateAssistantMessage(
                  { content: accumulated, error: false, imageStatus: undefined },
                  isFirstDelta,
                );
              }
            } catch {
              // Игнорируем неполную строку SSE
            }
            return false;
          };

          if (!res.body) {
            const fullText = await res.text();
            for (const line of fullText.split('\n')) {
              if (processLine(line)) {
                return;
              }
            }
          } else {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (!streamDone) {
              const { done, value } = await reader.read();
              if (done) {
                buffer += decoder.decode();
                if (buffer.trim()) {
                  processLine(buffer);
                }
                break;
              }

              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';

              for (const line of lines) {
                if (processLine(line)) {
                  return;
                }
              }
            }
          }

          if (
            (accumulated.length > 0 ||
              latestGeneratedFiles.length > 0 ||
              latestGeneratedImages.length > 0) &&
            !receivedError
          ) {
            updateAssistantMessage(
              {
                content: accumulated,
                error: false,
                fileStatus: undefined,
                imageStatus: undefined,
              },
              true,
            );
          }

          if (
            !accumulated.trim() &&
            latestGeneratedFiles.length === 0 &&
            latestGeneratedImages.length === 0 &&
            !receivedError
          ) {
            throw new Error('EMPTY_SSE_STREAM');
          }
        };

        try {
          await runStreamAttempt();
        } catch (streamErr: unknown) {
          // Если соединение сбросилось мобильным браузером, сетью или закрылось пустым до первого токена — мягко повторяем один раз
          if (
            !userAbortedRef.current &&
            !controller.signal.aborted &&
            accumulated.length === 0
          ) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            if (controller.signal.aborted || userAbortedRef.current) {
              throw streamErr;
            }
            try {
              await runStreamAttempt();
            } catch (retryErr: unknown) {
              if (retryErr instanceof Error && retryErr.message === 'EMPTY_SSE_STREAM') {
                updateAssistantMessage(
                  {
                    content: 'Не удалось получить текст ответа. Нажмите «Повторить».',
                    error: true,
                    fileStatus: undefined,
                  },
                  true,
                );
                return;
              }
              throw retryErr;
            }
          } else {
            if (streamErr instanceof Error && streamErr.message === 'EMPTY_SSE_STREAM') {
              updateAssistantMessage(
                {
                  content: 'Не удалось получить текст ответа. Нажмите «Повторить».',
                  error: true,
                  fileStatus: undefined,
                },
                true,
              );
              return;
            }
            throw streamErr;
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError' && userAbortedRef.current) {
          if (!accumulated.trim()) {
            skippedCloudSave = true;
          }
          setConversations((prev) =>
            prev.map((conv) => {
              if (conv.id !== conversationId) return conv;
              const target = conv.messages.find((m) => m.id === assistantMessageId);
              if (target && !target.content.trim()) {
                return {
                  ...conv,
                  messages: conv.messages.filter((m) => m.id !== assistantMessageId),
                };
              }
              return conv;
            }),
          );
          return;
        }
        if (
          accumulated.trim().length > 0 ||
          latestGeneratedFiles.length > 0 ||
          latestGeneratedImages.length > 0
        ) {
          updateAssistantMessage(
            {
              content:
                latestGeneratedFiles.length > 0 || latestGeneratedImages.length > 0
                  ? accumulated
                  : `${accumulated}\n\n*Соединение прервалось до окончания ответа. Нажмите «Заново», чтобы повторить.*`,
              error: false,
              fileStatus: undefined,
              imageStatus: undefined,
            },
            true,
          );
        } else {
          updateAssistantMessage(
            {
              content: 'Соединение с сервером Codex AI прервалось. Нажмите «Повторить».',
              error: true,
              fileStatus: undefined,
              imageStatus: undefined,
            },
            true,
          );
        }
      } finally {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (pendingPatch) {
          const flush = pendingPatch;
          pendingPatch = null;
          applyAssistantPatch(flush);
        }
        if (!latestError && messageFilesRef.current.size > 1) {
          const entries = Array.from(messageFilesRef.current.keys());
          for (let i = 0; i < entries.length - 1; i++) {
            messageFilesRef.current.delete(entries[i]);
          }
        }
        const cloudUser = user ?? auth.currentUser;
        if (
          cloudUser &&
          !skippedCloudSave &&
          (latestContent.trim() ||
            latestGeneratedFiles.length > 0 ||
            latestGeneratedImages.length > 0)
        ) {
          const convMeta = conversationsRef.current.find((c) => c.id === conversationId);
          pendingCloudMsgIdsRef.current.add(assistantMessageId);
          void (async () => {
            try {
              const pendingCreate = pendingConvCreatesRef.current.get(conversationId);
              if (pendingCreate) {
                await pendingCreate.catch(() => {});
              }
              await saveAssistantMessageInCloud(
                cloudUser.uid,
                conversationId,
                {
                  id: assistantMessageId,
                  role: 'assistant',
                  content: latestContent,
                  createdAt: Date.now(),
                  error: latestError,
                  model: latestModelLabel,
                  generatedFiles:
                    latestGeneratedFiles.length > 0 ? latestGeneratedFiles : undefined,
                  generatedImages:
                    latestGeneratedImages.length > 0 ? latestGeneratedImages : undefined,
                },
                convMeta ? { title: convMeta.title, model: convMeta.model } : undefined,
              );
            } finally {
              pendingCloudMsgIdsRef.current.delete(assistantMessageId);
            }
          })().catch(() => {});
        }
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        streamingAssistantIdRef.current = null;
        isStreamingRef.current = false;
        setIsStreaming(false);

        // Фоновое извлечение фактов долговременной памяти после реплики пользователя
        if (
          !latestError &&
          !userAbortedRef.current &&
          memoryEnabledRef.current &&
          lastUserTurnText &&
          shouldExtractMemories(lastUserTurnText)
        ) {
          const instantChanges = extractDeterministicMemoryFallback(
            lastUserTurnText,
            memoriesRef.current,
          );
          applyMemoryChanges(instantChanges);

          void fetch('/api/memories/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: lastUserTurnText,
              assistantMessage: latestContent.slice(0, 800),
              existingMemories: memoriesRef.current.slice(0, 60).map((m) => ({
                id: m.id,
                content: m.content,
                category: m.category,
              })),
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: MemoryMutationPayload | null) => {
              if (!data) return;
              applyMemoryChanges({
                add: Array.isArray(data.add) ? data.add : [],
                update: Array.isArray(data.update) ? data.update : [],
                removeIds: Array.isArray(data.removeIds) ? data.removeIds : [],
              });
            })
            .catch(() => {});
        }
      }
    },
    [settings.systemPrompt, settings.thinkingLevel, settings.aiCharacter, user, applyMemoryChanges],
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      if (!ensureUserConsent()) return;
      const text = rawText.trim();
      const currentPending = [...pendingAttachments];
      if ((!text && currentPending.length === 0) || isStreaming) return;

      setComposerValue('');
      setAttachmentError(null);
      setPendingAttachments([]);

      const storedAttachments: MessageAttachment[] = await Promise.all(
        currentPending.map(async (att) => {
          let thumbnailUrl: string | undefined;
          if (att.kind === 'image') {
            thumbnailUrl = await createImageThumbnail(att.file);
          }
          if (att.previewUrl) {
            URL.revokeObjectURL(att.previewUrl);
          }
          return {
            id: att.id,
            name: att.name,
            size: att.size,
            mimeType: att.mimeType,
            kind: att.kind,
            thumbnailUrl,
          };
        }),
      );

      const filesToUpload = currentPending.map((a) => a.file);
      const userMessageId = createId();
      if (filesToUpload.length > 0) {
        messageFilesRef.current.set(userMessageId, filesToUpload);
      }

      const userMessage: Message = {
        id: userMessageId,
        role: 'user',
        content: text,
        createdAt: Date.now(),
        attachments: storedAttachments.length > 0 ? storedAttachments : undefined,
      };

      const titleSeed =
        text ||
        (storedAttachments.length === 1
          ? `Анализ: ${storedAttachments[0].name}`
          : `Анализ файлов (${storedAttachments.length})`);

      const promptForApi =
        text ||
        `Проанализируй прикреплённые файлы: ${storedAttachments.map((a) => a.name).join(', ')}.`;

      if (!activeConversation) {
        const newId = createId();
        const fallbackTitle =
          titleSeed.replace(/\s+/g, ' ').slice(0, 42) + (titleSeed.length > 42 ? '...' : '');
        const newConv: Conversation = {
          id: newId,
          title: fallbackTitle,
          model: selectedModel,
          messages: [userMessage],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        hasActiveChatInteractionRef.current = true;
        initialCloudActiveAppliedRef.current = true;
        userExplicitlyStartedNewChatRef.current = false;
        activeIdRef.current = newId;
        const nextList = [newConv, ...conversationsRef.current];
        conversationsRef.current = nextList;
        flushLocalStorage(nextList, newId);
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(newId);

        const cloudUser = user ?? auth.currentUser;
        if (cloudUser) {
          pendingCloudMsgIdsRef.current.add(userMessage.id);
          const createPromise = createConversationWithMessageInCloud(
            cloudUser.uid,
            newConv,
            userMessage,
          )
            .catch(() => {})
            .finally(() => {
              pendingCloudMsgIdsRef.current.delete(userMessage.id);
              pendingConvCreatesRef.current.delete(newId);
            });
          pendingConvCreatesRef.current.set(newId, createPromise);
        }

        if (
          cloudUser &&
          memoryEnabledRef.current &&
          isPastChatRecallQuery(promptForApi) &&
          conversationsRef.current.some(
            (c) => c.id !== newId && c.messages.length === 0,
          )
        ) {
          await hydrateUnloadedCloudConversations(cloudUser.uid, 20, newId).catch(() => {});
        }

        await streamAssistantReply(
          newId,
          [{ role: 'user', content: text }],
          selectedModel,
          filesToUpload,
        );
      } else {
        const nextHistory = [...activeConversation.messages, userMessage];
        hasActiveChatInteractionRef.current = true;
        const nextList = conversationsRef.current.map((c) =>
          c.id === activeConversation.id
            ? { ...c, messages: nextHistory, updatedAt: Date.now() }
            : c,
        );
        conversationsRef.current = nextList;
        flushLocalStorage(nextList, activeConversation.id);
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversation.id
              ? { ...c, messages: nextHistory, updatedAt: Date.now() }
              : c,
          ),
        );

        const cloudUser = user ?? auth.currentUser;
        if (cloudUser) {
          const convIdToAppend = activeConversation.id;
          const convMeta = {
            title: activeConversation.title,
            model: activeConversation.model,
          };
          const wasInCloud = cloudConvIdsRef.current.has(convIdToAppend);
          pendingCloudMsgIdsRef.current.add(userMessage.id);
          const syncPromise = (async () => {
            const pendingCreate = pendingConvCreatesRef.current.get(convIdToAppend);
            if (pendingCreate) {
              await pendingCreate.catch(() => {});
            }
            if (!wasInCloud && activeConversation.messages.length > 0) {
              await syncLocalConversationsToCloud(cloudUser.uid, [
                { ...activeConversation, messages: nextHistory, updatedAt: Date.now() },
              ]);
            } else {
              await appendMessageInCloud(cloudUser.uid, convIdToAppend, userMessage, convMeta);
            }
          })()
            .catch(() => {})
            .finally(() => {
              pendingCloudMsgIdsRef.current.delete(userMessage.id);
              pendingConvCreatesRef.current.delete(convIdToAppend);
            });
          pendingConvCreatesRef.current.set(convIdToAppend, syncPromise);
        }

        if (
          cloudUser &&
          memoryEnabledRef.current &&
          isPastChatRecallQuery(promptForApi) &&
          conversationsRef.current.some(
            (c) => c.id !== activeConversation.id && c.messages.length === 0,
          )
        ) {
          await hydrateUnloadedCloudConversations(cloudUser.uid, 20, activeConversation.id).catch(
            () => {},
          );
        }

        const validMsgs = nextHistory.filter((m) => !m.error).slice(-8);
        const apiHistory = validMsgs
          .map((m, idx, arr) => {
            const trimmed = (m.content || '').trim();
            const content =
              idx === arr.length - 1
                ? trimmed
                : trimmed ||
                  (m.attachments?.length
                    ? `[Прикреплённые файлы: ${m.attachments.map((a) => a.name).join(', ')}]`
                    : '');
            return { role: m.role, content };
          })
          .filter((m, idx, arr) => m.content.length > 0 || idx === arr.length - 1);

        await streamAssistantReply(
          activeConversation.id,
          apiHistory,
          normalizeModelId(activeConversation.model),
          filesToUpload,
        );
      }
    },
    [
      pendingAttachments,
      isStreaming,
      activeConversation,
      selectedModel,
      streamAssistantReply,
      flushLocalStorage,
      user,
      hydrateUnloadedCloudConversations,
      ensureUserConsent,
    ],
  );

  const handleRegenerate = useCallback(async () => {
    if (!activeConversation || isStreaming) return;
    const msgs = [...activeConversation.messages];
    if (msgs.length === 0) return;

    let removedAssistantId: string | null = null;
    if (msgs[msgs.length - 1].role === 'assistant') {
      const removed = msgs.pop();
      if (removed) removedAssistantId = removed.id;
    }

    const lastUserMsg = [...msgs].reverse().find((m) => m.role === 'user');
    if (!lastUserMsg) return;

    const retryFiles = messageFilesRef.current.get(lastUserMsg.id) ?? [];

    hasActiveChatInteractionRef.current = true;
    const nextList = conversationsRef.current.map((c) =>
      c.id === activeConversation.id
        ? { ...c, messages: msgs, updatedAt: Date.now() }
        : c,
    );
    conversationsRef.current = nextList;
    flushLocalStorage(nextList, activeConversation.id);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? { ...c, messages: msgs, updatedAt: Date.now() }
          : c,
      ),
    );

    if (user && removedAssistantId) {
      locallyDeletedMsgIdsRef.current.add(removedAssistantId);
      void deleteMessagesInCloud(user.uid, activeConversation.id, [removedAssistantId]).catch(
        () => {},
      );
    }

    const apiHistory = msgs
      .filter((m) => !m.error)
      .slice(-8)
      .map((m, idx, arr) => ({
        role: m.role,
        content:
          idx === arr.length - 1 && retryFiles.length > 0
            ? m.content
            : m.content ||
              (m.attachments?.length
                ? `Проанализируй прикреплённые файлы: ${m.attachments.map((a) => a.name).join(', ')}`
                : ''),
      }))
      .filter((m, idx, arr) => m.content.length > 0 || (idx === arr.length - 1 && retryFiles.length > 0));

    if (apiHistory.length === 0) return;

    await streamAssistantReply(
      activeConversation.id,
      apiHistory,
      normalizeModelId(activeConversation.model),
      retryFiles,
    );
  }, [activeConversation, isStreaming, streamAssistantReply, flushLocalStorage, user]);

  const handleEditMessage = useCallback(
    async (messageId: string, newContent: string) => {
      if (!ensureUserConsent()) return;
      if (!activeConversation || isStreaming) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      const deletedIds = activeConversation.messages.slice(idx + 1).map((m) => m.id);
      const truncated = activeConversation.messages.slice(0, idx + 1).map((m, i) =>
        i === idx ? { ...m, content: newContent, createdAt: Date.now() } : m,
      );

      hasActiveChatInteractionRef.current = true;
      const nextList = conversationsRef.current.map((c) =>
        c.id === activeConversation.id
          ? { ...c, messages: truncated, updatedAt: Date.now() }
          : c,
      );
      conversationsRef.current = nextList;
      flushLocalStorage(nextList, activeConversation.id);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? { ...c, messages: truncated, updatedAt: Date.now() }
            : c,
        ),
      );

      if (user) {
        for (const delId of deletedIds) {
          locallyDeletedMsgIdsRef.current.add(delId);
        }
        void updateMessageContentInCloud(
          user.uid,
          activeConversation.id,
          messageId,
          newContent,
        ).catch(() => {});
        if (deletedIds.length > 0) {
          void deleteMessagesInCloud(user.uid, activeConversation.id, deletedIds).catch(
            () => {},
          );
        }
      }

      await streamAssistantReply(
        activeConversation.id,
        truncated
          .filter((m) => !m.error)
          .slice(-8)
          .map((m) => ({ role: m.role, content: m.content.trim() }))
          .filter((m) => m.content.length > 0),
        normalizeModelId(activeConversation.model),
      );
    },
    [activeConversation, isStreaming, streamAssistantReply, flushLocalStorage, user, ensureUserConsent],
  );

  const handleOpenVoiceMode = useCallback(() => {
    if (!ensureUserConsent(() => {
      if (isStreamingRef.current) {
        handleStopStreaming();
      }
      stopAllTtsPlayback();
      void unlockVoiceAudioOutput(true);
      setVoiceModeOpen(true);
    })) {
      return;
    }
    if (isStreamingRef.current) {
      handleStopStreaming();
    }
    stopAllTtsPlayback();
    void unlockVoiceAudioOutput(true);
    setVoiceModeOpen(true);
  }, [handleStopStreaming, ensureUserConsent]);

  const executeVoiceTurn = useCallback(
    async ({
      userText,
      signal,
      onDelta,
    }: {
      userText: string;
      signal: AbortSignal;
      onDelta: (accumulatedText: string) => void;
    }): Promise<{ assistantText: string; error?: string }> => {
      const cleanUserText = userText.trim();
      if (!cleanUserText) {
        return { assistantText: '', error: 'Пустой голосовой запрос.' };
      }

      const currentActiveId = activeIdRef.current;
      const existingConv = currentActiveId
        ? conversationsRef.current.find((c) => c.id === currentActiveId) ?? null
        : null;

      const userMessageId = createId();
      const userMessage: Message = {
        id: userMessageId,
        role: 'user',
        content: cleanUserText,
        createdAt: Date.now(),
      };

      const cloudUser = user ?? auth.currentUser;
      let conversationId: string;
      let modelId: string;
      let apiHistory: Array<{ role: 'user' | 'assistant'; content: string }>;

      if (!existingConv) {
        conversationId = createId();
        modelId = normalizeModelId(selectedModel);
        const fallbackTitle =
          cleanUserText.replace(/\s+/g, ' ').slice(0, 42) +
          (cleanUserText.length > 42 ? '...' : '');
        const newConv: Conversation = {
          id: conversationId,
          title: fallbackTitle,
          model: modelId,
          messages: [userMessage],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        hasActiveChatInteractionRef.current = true;
        initialCloudActiveAppliedRef.current = true;
        userExplicitlyStartedNewChatRef.current = false;
        activeIdRef.current = conversationId;
        const nextList = [newConv, ...conversationsRef.current];
        conversationsRef.current = nextList;
        flushLocalStorage(nextList, conversationId);
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(conversationId);

        if (cloudUser) {
          pendingCloudMsgIdsRef.current.add(userMessage.id);
          const createPromise = createConversationWithMessageInCloud(
            cloudUser.uid,
            newConv,
            userMessage,
          )
            .catch(() => {})
            .finally(() => {
              pendingCloudMsgIdsRef.current.delete(userMessage.id);
              pendingConvCreatesRef.current.delete(conversationId);
            });
          pendingConvCreatesRef.current.set(conversationId, createPromise);
        }

        if (
          cloudUser &&
          memoryEnabledRef.current &&
          isPastChatRecallQuery(cleanUserText) &&
          conversationsRef.current.some(
            (c) => c.id !== conversationId && c.messages.length === 0,
          )
        ) {
          await hydrateUnloadedCloudConversations(cloudUser.uid, 20, conversationId).catch(() => {});
        }

        apiHistory = [{ role: 'user', content: cleanUserText }];
      } else {
        conversationId = existingConv.id;
        modelId = normalizeModelId(existingConv.model);
        const nextHistory = [...existingConv.messages, userMessage];
        hasActiveChatInteractionRef.current = true;
        const nextList = conversationsRef.current.map((c) =>
          c.id === conversationId ? { ...c, messages: nextHistory, updatedAt: Date.now() } : c,
        );
        conversationsRef.current = nextList;
        flushLocalStorage(nextList, conversationId);
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId ? { ...c, messages: nextHistory, updatedAt: Date.now() } : c,
          ),
        );

        if (cloudUser) {
          const convMeta = { title: existingConv.title, model: existingConv.model };
          const wasInCloud = cloudConvIdsRef.current.has(conversationId);
          pendingCloudMsgIdsRef.current.add(userMessage.id);
          const syncPromise = (async () => {
            const pendingCreate = pendingConvCreatesRef.current.get(conversationId);
            if (pendingCreate) {
              await pendingCreate.catch(() => {});
            }
            if (!wasInCloud && existingConv.messages.length > 0) {
              await syncLocalConversationsToCloud(cloudUser.uid, [
                { ...existingConv, messages: nextHistory, updatedAt: Date.now() },
              ]);
            } else {
              await appendMessageInCloud(cloudUser.uid, conversationId, userMessage, convMeta);
            }
          })()
            .catch(() => {})
            .finally(() => {
              pendingCloudMsgIdsRef.current.delete(userMessage.id);
              pendingConvCreatesRef.current.delete(conversationId);
            });
          pendingConvCreatesRef.current.set(conversationId, syncPromise);
        }

        if (
          cloudUser &&
          memoryEnabledRef.current &&
          isPastChatRecallQuery(cleanUserText) &&
          conversationsRef.current.some(
            (c) => c.id !== conversationId && c.messages.length === 0,
          )
        ) {
          await hydrateUnloadedCloudConversations(cloudUser.uid, 20, conversationId).catch(() => {});
        }

        apiHistory = nextHistory
          .filter((m) => !m.error)
          .slice(-10)
          .map((m) => ({
            role: m.role,
            content:
              (m.content || '').trim() ||
              (m.attachments?.length
                ? `[Прикреплённые файлы: ${m.attachments.map((a) => a.name).join(', ')}]`
                : ''),
          }))
          .filter((m) => m.content.length > 0);
      }

      const assistantMessageId = createId();
      let latestModelLabel =
        GEMINI_MODELS.find((m) => m.id === modelId)?.name ?? modelId;

      const addPlaceholderToList = (list: Conversation[]): Conversation[] =>
        list.map((conv) =>
          conv.id === conversationId
            ? {
                ...conv,
                updatedAt: Date.now(),
                messages: [
                  ...conv.messages,
                  {
                    id: assistantMessageId,
                    role: 'assistant',
                    content: '',
                    createdAt: Date.now(),
                    model: latestModelLabel,
                  },
                ],
              }
            : conv,
        );

      conversationsRef.current = addPlaceholderToList(conversationsRef.current);
      setConversations(addPlaceholderToList);
      streamingAssistantIdRef.current = assistantMessageId;

      const applyVoiceAssistantPatch = (patch: Partial<Message>) => {
        const updateList = (list: Conversation[]): Conversation[] =>
          list.map((conv) =>
            conv.id === conversationId
              ? {
                  ...conv,
                  updatedAt: Date.now(),
                  messages: conv.messages.map((m) =>
                    m.id === assistantMessageId ? { ...m, ...patch } : m,
                  ),
                }
              : conv,
          );
        conversationsRef.current = updateList(conversationsRef.current);
        setConversations(updateList);
      };

      let accumulated = '';
      let receivedError: string | null = null;

      try {
        const isMemoryOn = memoryEnabledRef.current;
        const pastChatsContext = isMemoryOn
          ? buildPastChatsContext(conversationsRef.current, conversationId, cleanUserText)
          : '';
        const payload = {
          model: modelId,
          messages: apiHistory,
          systemPrompt: settings.systemPrompt,
          thinkingLevel: settings.thinkingLevel,
          memoryEnabled: isMemoryOn,
          memories: isMemoryOn
            ? memoriesRef.current.slice(0, 50).map((m) => ({
                content: m.content,
                category: m.category,
              }))
            : [],
          pastChatsContext,
          voiceMode: true,
          ...(settings.aiCharacter ? { aiCharacter: settings.aiCharacter } : {}),
        };

        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          let errorText = 'Не удалось получить ответ от Google Gemini.';
          try {
            const errJson = (await res.json()) as { error?: string; code?: string };
            if (errJson.error) errorText = errJson.error;
            if (errJson.code === 'API_KEY_MISSING') {
              setGeminiConfigured(false);
            }
          } catch {
            // ignore
          }
          receivedError = errorText;
          applyVoiceAssistantPatch({ content: errorText, error: true });
          return { assistantText: '', error: errorText };
        }

        setGeminiConfigured(true);

        const processLine = (rawLine: string): boolean => {
          const trimmed = rawLine.trim();
          if (!trimmed.startsWith('data:')) return false;
          const dataPayload = trimmed.slice(5).trim();
          if (dataPayload === '[DONE]') return true;
          try {
            const parsed = JSON.parse(dataPayload) as {
              delta?: string;
              error?: string;
              modelUsed?: string;
            };
            if (parsed.modelUsed) {
              latestModelLabel =
                GEMINI_MODELS.find((m) => m.id === parsed.modelUsed)?.name ??
                (parsed.modelUsed === 'gemini-3.5-flash-lite'
                  ? 'Gemini 3.5 Flash Lite'
                  : parsed.modelUsed === 'gemini-3.1-flash-lite'
                    ? 'Gemini Flash Lite'
                    : parsed.modelUsed);
              applyVoiceAssistantPatch({ model: latestModelLabel });
            }
            if (parsed.error) {
              receivedError = parsed.error;
              applyVoiceAssistantPatch({ content: parsed.error, error: true });
              return true;
            }
            if (parsed.delta) {
              accumulated += parsed.delta;
              applyVoiceAssistantPatch({ content: accumulated, error: false });
              onDelta(accumulated);
            }
          } catch {
            // ignore partial SSE line
          }
          return false;
        };

        if (!res.body) {
          const fullText = await res.text();
          for (const line of fullText.split('\n')) {
            if (processLine(line)) break;
          }
        } else {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let doneFlag = false;
          while (!doneFlag) {
            const { done, value } = await reader.read();
            if (done) {
              buffer += decoder.decode();
              if (buffer.trim()) processLine(buffer);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (processLine(line)) {
                doneFlag = true;
                break;
              }
            }
          }
        }

        if (receivedError) {
          return { assistantText: '', error: receivedError };
        }

        if (!accumulated.trim()) {
          const fallbackErr = 'Не удалось получить текст ответа. Попробуйте сказать фразу ещё раз.';
          applyVoiceAssistantPatch({ content: fallbackErr, error: true });
          return { assistantText: '', error: fallbackErr };
        }

        return { assistantText: accumulated };
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          if (!accumulated.trim()) {
            const removeEmpty = (list: Conversation[]): Conversation[] =>
              list.map((conv) =>
                conv.id === conversationId
                  ? {
                      ...conv,
                      messages: conv.messages.filter((m) => m.id !== assistantMessageId),
                    }
                  : conv,
              );
            conversationsRef.current = removeEmpty(conversationsRef.current);
            setConversations(removeEmpty);
          }
          return { assistantText: accumulated };
        }
        const errMsg = 'Соединение с сервером Codex AI прервалось. Попробуйте повторить.';
        receivedError = errMsg;
        applyVoiceAssistantPatch({ content: errMsg, error: true });
        return { assistantText: '', error: errMsg };
      } finally {
        streamingAssistantIdRef.current = null;
        flushLocalStorage(conversationsRef.current, activeIdRef.current);

        const finalContent = receivedError ? receivedError : accumulated;
        if (cloudUser && finalContent.trim()) {
          const convMeta = conversationsRef.current.find((c) => c.id === conversationId);
          pendingCloudMsgIdsRef.current.add(assistantMessageId);
          void (async () => {
            try {
              const pendingCreate = pendingConvCreatesRef.current.get(conversationId);
              if (pendingCreate) {
                await pendingCreate.catch(() => {});
              }
              await saveAssistantMessageInCloud(
                cloudUser.uid,
                conversationId,
                {
                  id: assistantMessageId,
                  role: 'assistant',
                  content: finalContent,
                  createdAt: Date.now(),
                  error: Boolean(receivedError),
                  model: latestModelLabel,
                },
                convMeta ? { title: convMeta.title, model: convMeta.model } : undefined,
              );
            } finally {
              pendingCloudMsgIdsRef.current.delete(assistantMessageId);
            }
          })().catch(() => {});
        }

        if (
          !receivedError &&
          accumulated.trim() &&
          memoryEnabledRef.current &&
          shouldExtractMemories(cleanUserText)
        ) {
          const instantChanges = extractDeterministicMemoryFallback(
            cleanUserText,
            memoriesRef.current,
          );
          applyMemoryChanges(instantChanges);

          void fetch('/api/memories/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: cleanUserText,
              assistantMessage: accumulated.slice(0, 800),
              existingMemories: memoriesRef.current.slice(0, 60).map((m) => ({
                id: m.id,
                content: m.content,
                category: m.category,
              })),
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: MemoryMutationPayload | null) => {
              if (!data) return;
              applyMemoryChanges({
                add: Array.isArray(data.add) ? data.add : [],
                update: Array.isArray(data.update) ? data.update : [],
                removeIds: Array.isArray(data.removeIds) ? data.removeIds : [],
              });
            })
            .catch(() => {});
        }
      }
    },
    [
      user,
      selectedModel,
      flushLocalStorage,
      hydrateUnloadedCloudConversations,
      settings.systemPrompt,
      settings.thinkingLevel,
      settings.aiCharacter,
      applyMemoryChanges,
    ],
  );

  const executeVoiceAudioTurn = useCallback(
    async ({
      audioBlob,
      signal,
      onUserTranscriptDelta,
      onUserTranscriptFinal,
      onAssistantDelta,
    }: {
      audioBlob: Blob;
      signal: AbortSignal;
      onUserTranscriptDelta: (accumulatedText: string) => void;
      onUserTranscriptFinal: (finalText: string) => void;
      onAssistantDelta: (accumulatedText: string) => void;
    }): Promise<{ noSpeech?: boolean; userText: string; assistantText: string; error?: string }> => {
      const currentActiveId = activeIdRef.current;
      const existingConv = currentActiveId
        ? conversationsRef.current.find((c) => c.id === currentActiveId) ?? null
        : null;

      const modelId = existingConv
        ? normalizeModelId(existingConv.model)
        : normalizeModelId(selectedModel);
      const isMemoryOn = memoryEnabledRef.current;

      const apiHistory = existingConv
        ? existingConv.messages
            .filter((m) => !m.error)
            .slice(-12)
            .map((m) => ({
              role: m.role,
              content:
                (m.content || '').trim() ||
                (m.attachments?.length
                  ? `[Прикреплённые файлы: ${m.attachments.map((a) => a.name).join(', ')}]`
                  : ''),
            }))
            .filter((m) => m.content.length > 0)
        : [];

      const pastChatsContext =
        isMemoryOn && conversationsRef.current.length > 1
          ? buildPastChatsContext(conversationsRef.current, existingConv?.id ?? '', '').slice(0, 1500)
          : '';

      const formData = new FormData();
      const bType = (audioBlob.type || '').toLowerCase();
      const ext = bType.includes('wav')
        ? 'wav'
        : bType.includes('mp4') || bType.includes('m4a') || bType.includes('aac')
          ? 'm4a'
          : bType.includes('ogg')
            ? 'ogg'
            : bType.includes('mpeg') || bType.includes('mp3')
              ? 'mp3'
              : 'webm';
      formData.append('audio', audioBlob, `voice_turn.${ext}`);
      formData.append(
        'payload',
        JSON.stringify({
          model: modelId,
          history: apiHistory,
          systemPrompt: settings.systemPrompt,
          memoryEnabled: isMemoryOn,
          memories: isMemoryOn
            ? memoriesRef.current.slice(0, 40).map((m) => ({
                content: m.content,
                category: m.category,
              }))
            : [],
          pastChatsContext,
          ...(settings.aiCharacter ? { aiCharacter: settings.aiCharacter } : {}),
        }),
      );

      const cloudUser = user ?? auth.currentUser;
      let conversationId = existingConv?.id ?? '';
      let messagesInserted = false;
      let userMessageId = '';
      let assistantMessageId = '';
      let latestModelLabel =
        GEMINI_MODELS.find((m) => m.id === modelId)?.name ?? modelId;

      const ensureConversationMessages = (userContent: string) => {
        if (messagesInserted) return;
        messagesInserted = true;
        const cleanUser = userContent.trim() || 'Голосовое сообщение';
        userMessageId = createId();
        assistantMessageId = createId();
        const now = Date.now();

        const userMsg: Message = {
          id: userMessageId,
          role: 'user',
          content: cleanUser,
          createdAt: now,
        };
        const assistantPlaceholder: Message = {
          id: assistantMessageId,
          role: 'assistant',
          content: '',
          createdAt: now + 1,
          model: latestModelLabel,
        };

        if (!existingConv) {
          conversationId = createId();
          const fallbackTitle =
            cleanUser.replace(/\s+/g, ' ').slice(0, 42) + (cleanUser.length > 42 ? '...' : '');
          const newConv: Conversation = {
            id: conversationId,
            title: fallbackTitle,
            model: modelId,
            messages: [userMsg, assistantPlaceholder],
            createdAt: now,
            updatedAt: now + 1,
          };

          hasActiveChatInteractionRef.current = true;
          initialCloudActiveAppliedRef.current = true;
          userExplicitlyStartedNewChatRef.current = false;
          activeIdRef.current = conversationId;
          const nextList = [newConv, ...conversationsRef.current];
          conversationsRef.current = nextList;
          flushLocalStorage(nextList, conversationId);
          setConversations((prev) => [newConv, ...prev]);
          setActiveId(conversationId);

          if (cloudUser) {
            pendingCloudMsgIdsRef.current.add(userMsg.id);
            const createPromise = createConversationWithMessageInCloud(
              cloudUser.uid,
              newConv,
              userMsg,
            )
              .catch(() => {})
              .finally(() => {
                pendingCloudMsgIdsRef.current.delete(userMsg.id);
                pendingConvCreatesRef.current.delete(conversationId);
              });
            pendingConvCreatesRef.current.set(conversationId, createPromise);
          }
        } else {
          conversationId = existingConv.id;
          const nextHistory = [...existingConv.messages, userMsg, assistantPlaceholder];
          hasActiveChatInteractionRef.current = true;
          const nextList = conversationsRef.current.map((c) =>
            c.id === conversationId ? { ...c, messages: nextHistory, updatedAt: now + 1 } : c,
          );
          conversationsRef.current = nextList;
          flushLocalStorage(nextList, conversationId);
          setConversations((prev) =>
            prev.map((c) =>
              c.id === conversationId ? { ...c, messages: nextHistory, updatedAt: now + 1 } : c,
            ),
          );

          if (cloudUser) {
            const convMeta = { title: existingConv.title, model: existingConv.model };
            const wasInCloud = cloudConvIdsRef.current.has(conversationId);
            pendingCloudMsgIdsRef.current.add(userMsg.id);
            const syncPromise = (async () => {
              const pendingCreate = pendingConvCreatesRef.current.get(conversationId);
              if (pendingCreate) {
                await pendingCreate.catch(() => {});
              }
              if (!wasInCloud && existingConv.messages.length > 0) {
                await syncLocalConversationsToCloud(cloudUser.uid, [
                  { ...existingConv, messages: [...existingConv.messages, userMsg], updatedAt: now },
                ]);
              } else {
                await appendMessageInCloud(cloudUser.uid, conversationId, userMsg, convMeta);
              }
            })()
              .catch(() => {})
              .finally(() => {
                pendingCloudMsgIdsRef.current.delete(userMsg.id);
                pendingConvCreatesRef.current.delete(conversationId);
              });
            pendingConvCreatesRef.current.set(conversationId, syncPromise);
          }
        }

        streamingAssistantIdRef.current = assistantMessageId;
      };

      const applyAssistantPatch = (patch: Partial<Message>) => {
        if (!messagesInserted || !conversationId || !assistantMessageId) return;
        const updateList = (list: Conversation[]): Conversation[] =>
          list.map((conv) =>
            conv.id === conversationId
              ? {
                  ...conv,
                  updatedAt: Date.now(),
                  messages: conv.messages.map((m) =>
                    m.id === assistantMessageId ? { ...m, ...patch } : m,
                  ),
                }
              : conv,
          );
        conversationsRef.current = updateList(conversationsRef.current);
        setConversations(updateList);
      };

      let liveTranscript = '';
      let finalUserText = '';
      let accumulatedAssistant = '';
      let receivedError: string | null = null;
      let isNoSpeech = false;

      try {
        const res = await fetch('/api/voice-turn', {
          method: 'POST',
          signal,
          body: formData,
        });

        if (!res.ok) {
          let errText = 'Не удалось обработать голосовой запрос.';
          try {
            const errJson = (await res.json()) as { error?: string; code?: string };
            if (errJson.error) errText = errJson.error;
            if (errJson.code === 'API_KEY_MISSING') setGeminiConfigured(false);
          } catch {
            // ignore
          }
          return { noSpeech: false, userText: '', assistantText: '', error: errText };
        }

        setGeminiConfigured(true);

        const processLine = (rawLine: string): boolean => {
          const trimmed = rawLine.trim();
          if (!trimmed.startsWith('data:')) return false;
          const dataPayload = trimmed.slice(5).trim();
          if (dataPayload === '[DONE]') return true;

          try {
            const parsed = JSON.parse(dataPayload) as {
              modelUsed?: string;
              noSpeech?: boolean;
              transcriptDelta?: string;
              transcript?: string;
              delta?: string;
              error?: string;
            };
            if (parsed.modelUsed) {
              latestModelLabel =
                GEMINI_MODELS.find((m) => m.id === parsed.modelUsed)?.name ??
                (parsed.modelUsed === 'gemini-3.5-flash-lite'
                  ? 'Gemini 3.5 Flash Lite'
                  : parsed.modelUsed === 'gemini-3.1-flash-lite'
                    ? 'Gemini Flash Lite'
                    : parsed.modelUsed);
              applyAssistantPatch({ model: latestModelLabel });
            }
            if (parsed.noSpeech) {
              isNoSpeech = true;
              return true;
            }
            if (parsed.transcriptDelta) {
              liveTranscript += parsed.transcriptDelta;
              onUserTranscriptDelta(liveTranscript.trim());
            }
            if (typeof parsed.transcript === 'string') {
              const cleanTr = parsed.transcript.trim();
              if (cleanTr) {
                finalUserText = cleanTr;
                onUserTranscriptFinal(cleanTr);
                ensureConversationMessages(cleanTr);
              }
            }
            if (parsed.error) {
              if (!accumulatedAssistant.trim()) {
                receivedError = parsed.error;
                applyAssistantPatch({ content: parsed.error, error: true });
              }
              return true;
            }
            if (parsed.delta) {
              if (!messagesInserted) {
                const resolvedUser = (finalUserText || liveTranscript || 'Голосовое сообщение').trim();
                finalUserText = resolvedUser;
                onUserTranscriptFinal(resolvedUser);
                ensureConversationMessages(resolvedUser);
              }
              accumulatedAssistant += parsed.delta;
              applyAssistantPatch({ content: accumulatedAssistant, error: false });
              onAssistantDelta(accumulatedAssistant);
            }
          } catch {
            // ignore partial SSE line
          }
          return false;
        };

        if (!res.body) {
          const textBody = await res.text();
          for (const line of textBody.split('\n')) {
            if (processLine(line)) break;
          }
        } else {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let doneFlag = false;
          while (!doneFlag) {
            const { done, value } = await reader.read();
            if (done) {
              buffer += decoder.decode();
              if (buffer.trim()) processLine(buffer);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (processLine(line)) {
                doneFlag = true;
                break;
              }
            }
          }
        }

        if (isNoSpeech && !messagesInserted) {
          return { noSpeech: true, userText: '', assistantText: '' };
        }
        if (receivedError) {
          return { noSpeech: false, userText: finalUserText, assistantText: '', error: receivedError };
        }
        if (!accumulatedAssistant.trim()) {
          if (!finalUserText.trim()) {
            return { noSpeech: true, userText: '', assistantText: '' };
          }
          const fallbackErr = 'Не удалось получить текст ответа. Попробуйте сказать фразу ещё раз.';
          applyAssistantPatch({ content: fallbackErr, error: true });
          return { noSpeech: false, userText: finalUserText, assistantText: '', error: fallbackErr };
        }

        return {
          noSpeech: false,
          userText: finalUserText || liveTranscript.trim(),
          assistantText: accumulatedAssistant,
        };
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          if (messagesInserted && !accumulatedAssistant.trim() && conversationId && assistantMessageId) {
            const removeEmpty = (list: Conversation[]): Conversation[] =>
              list.map((conv) =>
                conv.id === conversationId
                  ? {
                      ...conv,
                      messages: conv.messages.filter((m) => m.id !== assistantMessageId),
                    }
                  : conv,
              );
            conversationsRef.current = removeEmpty(conversationsRef.current);
            setConversations(removeEmpty);
          }
          return { noSpeech: false, userText: finalUserText, assistantText: accumulatedAssistant };
        }
        const errMsg = 'Соединение с сервером Codex AI прервалось. Попробуйте повторить.';
        receivedError = errMsg;
        applyAssistantPatch({ content: errMsg, error: true });
        return { noSpeech: false, userText: finalUserText, assistantText: '', error: errMsg };
      } finally {
        streamingAssistantIdRef.current = null;
        if (messagesInserted) {
          flushLocalStorage(conversationsRef.current, activeIdRef.current);
          const finalContent = receivedError ? receivedError : accumulatedAssistant;
          if (cloudUser && finalContent.trim() && conversationId && assistantMessageId) {
            const convMeta = conversationsRef.current.find((c) => c.id === conversationId);
            pendingCloudMsgIdsRef.current.add(assistantMessageId);
            void (async () => {
              try {
                const pendingCreate = pendingConvCreatesRef.current.get(conversationId);
                if (pendingCreate) {
                  await pendingCreate.catch(() => {});
                }
                await saveAssistantMessageInCloud(
                  cloudUser.uid,
                  conversationId,
                  {
                    id: assistantMessageId,
                    role: 'assistant',
                    content: finalContent,
                    createdAt: Date.now(),
                    error: Boolean(receivedError),
                    model: latestModelLabel,
                  },
                  convMeta ? { title: convMeta.title, model: convMeta.model } : undefined,
                );
              } finally {
                pendingCloudMsgIdsRef.current.delete(assistantMessageId);
              }
            })().catch(() => {});
          }

          if (
            !receivedError &&
            finalUserText.trim() &&
            accumulatedAssistant.trim() &&
            isMemoryOn &&
            shouldExtractMemories(finalUserText)
          ) {
            const instantChanges = extractDeterministicMemoryFallback(
              finalUserText,
              memoriesRef.current,
            );
            applyMemoryChanges(instantChanges);
            void fetch('/api/memories/extract', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userMessage: finalUserText,
                assistantMessage: accumulatedAssistant.slice(0, 800),
                existingMemories: memoriesRef.current.slice(0, 60).map((m) => ({
                  id: m.id,
                  content: m.content,
                  category: m.category,
                })),
              }),
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((data: MemoryMutationPayload | null) => {
                if (!data) return;
                applyMemoryChanges({
                  add: Array.isArray(data.add) ? data.add : [],
                  update: Array.isArray(data.update) ? data.update : [],
                  removeIds: Array.isArray(data.removeIds) ? data.removeIds : [],
                });
              })
              .catch(() => {});
          }
        }
      }
    },
    [
      user,
      selectedModel,
      flushLocalStorage,
      settings.systemPrompt,
      settings.aiCharacter,
      applyMemoryChanges,
    ],
  );

  const handleModelChange = (modelId: string) => {
    setSelectedModel(modelId);
    if (activeConversation) {
      const nextList = conversationsRef.current.map((c) =>
        c.id === activeConversation.id ? { ...c, model: modelId } : c,
      );
      conversationsRef.current = nextList;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id ? { ...c, model: modelId } : c,
        ),
      );
      const cloudUser = user ?? auth.currentUser;
      if (cloudUser) {
        void updateConversationModelInCloud(cloudUser.uid, activeConversation.id, modelId).catch(
          () => {},
        );
      }
    }
    setModelMenuOpen(false);
  };

  const handleRenameConversation = (id: string, title: string) => {
    const nextList = conversationsRef.current.map((c) =>
      c.id === id ? { ...c, title } : c,
    );
    conversationsRef.current = nextList;
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title } : c)),
    );
    const cloudUser = user ?? auth.currentUser;
    if (cloudUser) {
      void renameConversationInCloud(cloudUser.uid, id, title).catch(() => {});
    }
  };

  const handleDeleteConversation = (id: string) => {
    locallyDeletedIdsRef.current.add(id);
    const targetConv = conversationsRef.current.find((c) => c.id === id);
    if (targetConv) {
      for (const m of targetConv.messages) {
        messageFilesRef.current.delete(m.id);
      }
    }
    const nextList = conversationsRef.current.filter((c) => c.id !== id);
    conversationsRef.current = nextList;
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeIdRef.current === id || activeId === id) {
      activeIdRef.current = null;
      setActiveId(null);
    }
    const cloudUser = user ?? auth.currentUser;
    if (cloudUser) {
      void deleteConversationInCloud(cloudUser.uid, id).catch(() => {});
    }
  };

  const handleExportActive = () => {
    if (!activeConversation) return;
    const lines = [
      `# ${activeConversation.title}`,
      `Модель: ${activeConversation.model}`,
      '',
      ...activeConversation.messages.map((m) => {
        const who = m.role === 'user' ? 'Вы' : 'Codex AI';
        const filesNote = m.attachments?.length
          ? `\n*Вложения: ${m.attachments.map((a) => a.name).join(', ')}*\n`
          : '';
        return `## ${who}${filesNote}\n\n${m.content}\n`;
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeConversation.title.replace(/[^a-zа-я0-9-_]+/gi, '_').toLowerCase() || 'codex-chat'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearHistory = () => {
    for (const c of conversationsRef.current) {
      locallyDeletedIdsRef.current.add(c.id);
    }
    messageFilesRef.current.clear();
    conversationsRef.current = [];
    activeIdRef.current = null;
    setConversations([]);
    setActiveId(null);
    const cloudUser = user ?? auth.currentUser;
    if (cloudUser) {
      void clearAllConversationsInCloud(cloudUser.uid).catch(() => {});
    }
  };

  const handleSaveSettings = (next: ChatSettings) => {
    setSettings(next);
    if (next.voiceOutputEnabled === false) {
      stopAllTtsPlayback();
    }
    const cloudUser = user ?? auth.currentUser;
    if (cloudUser) {
      void saveUserSettingsInCloud(cloudUser.uid, {
        systemPrompt: next.systemPrompt,
        thinkingLevel: next.thinkingLevel,
        interfaceTheme: normalizeThemeId(next.interfaceTheme),
        accentColor: normalizeAccentColor(next.accentColor),
        chatFontSize: normalizeChatFontSize(next.chatFontSize),
        memoryEnabled: next.memoryEnabled !== false,
        voiceName: normalizeVoiceName(next.voiceName),
        voiceInputEnabled: next.voiceInputEnabled !== false,
        voiceOutputEnabled: next.voiceOutputEnabled !== false,
        ...(next.aiCharacter
          ? { aiCharacter: sanitizeAiCharacterConfig(next.aiCharacter) }
          : {}),
      }).catch(() => {});
    }
  };

  const handleAddMemory = useCallback(
    (content: string, category: MemoryCategory = 'fact') => {
      applyMemoryChanges({
        add: [{ content, category }],
        update: [],
        removeIds: [],
      });
    },
    [applyMemoryChanges],
  );

  const handleDeleteMemory = useCallback(
    (id: string) => {
      locallyDeletedMemoryIdsRef.current.add(id);
      const next = memoriesRef.current.filter((m) => m.id !== id);
      memoriesRef.current = next;
      setMemories(next);
      if (user) {
        void deleteMemoryInCloud(user.uid, id).catch(() => {});
      }
    },
    [user],
  );

  const handleClearMemories = useCallback(() => {
    for (const m of memoriesRef.current) {
      locallyDeletedMemoryIdsRef.current.add(m.id);
    }
    memoriesRef.current = [];
    setMemories([]);
    if (user) {
      void clearAllMemoriesInCloud(user.uid).catch(() => {});
    }
  }, [user]);

  const handleRequestEditFile = useCallback((file: GeneratedFileMetadata) => {
    setComposerValue(`Измени файл «${file.filename}»: `);
    setComposerFocusSignal((n) => n + 1);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={
          isStandaloneFullScreen
            ? 'fixed inset-0 flex h-full min-h-[100dvh] w-full overflow-hidden overscroll-none bg-[var(--cx-bg)] text-[var(--cx-text)]'
            : 'flex h-[100dvh] w-full overflow-hidden overscroll-none bg-[var(--cx-bg)] text-[var(--cx-text)]'
        }
        style={
          isStandaloneFullScreen && standaloneViewportHeight
            ? { height: standaloneViewportHeight, minHeight: standaloneViewportHeight }
            : undefined
        }
      >
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        isOpenDesktop={sidebarDesktopOpen}
        isOpenMobile={sidebarMobileOpen}
        geminiConfigured={geminiConfigured}
        user={user}
        authReady={authReady}
        authLoading={authLoading}
        authError={authError}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        onCloseMobile={() => setSidebarMobileOpen(false)}
        onToggleDesktop={() => setSidebarDesktopOpen((v) => !v)}
        onSelectConversation={(id) => {
          if (isStreaming) handleStopStreaming();
          hasActiveChatInteractionRef.current = true;
          userExplicitlyStartedNewChatRef.current = false;
          activeIdRef.current = id;
          setActiveId(id);
        }}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onExportActive={handleExportActive}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main
        className={
          isStandaloneFullScreen
            ? 'flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--cx-bg)]'
            : 'flex min-w-0 flex-1 flex-col bg-[var(--cx-bg)]'
        }
      >
        <div className="flex min-h-0 flex-1 flex-col">
        <header
          className={
            isStandaloneFullScreen
              ? 'relative z-30 flex min-h-[calc(54px+env(safe-area-inset-top))] shrink-0 items-center justify-between gap-2 border-b border-[var(--cx-border)] bg-[var(--cx-header-bg)] pt-[max(0px,env(safe-area-inset-top))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] backdrop-blur-md sm:gap-3 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))]'
              : 'relative z-30 flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-[var(--cx-border)] bg-[var(--cx-header-bg)] px-2.5 backdrop-blur-md pt-safe sm:gap-3 sm:px-4'
          }
        >
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => setSidebarMobileOpen(true)}
              className="md:hidden inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
              aria-label="Открыть историю чатов"
            >
              <Menu className="h-5 w-5" />
            </button>

            {!sidebarDesktopOpen && (
              <button
                type="button"
                onClick={() => setSidebarDesktopOpen(true)}
                className="hidden md:inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
                aria-label="Открыть боковую панель"
                title="Открыть панель"
              >
                <PanelLeftOpen className="h-4.5 w-4.5" />
              </button>
            )}

            <div ref={modelDropdownRef} className="relative min-w-0 flex-1 sm:flex-initial">
              <button
                type="button"
                onClick={() => setModelMenuOpen((v) => !v)}
                className="inline-flex min-h-[40px] max-w-full items-center gap-1 sm:gap-1.5 rounded-xl px-1.5 sm:px-2.5 text-[13px] sm:text-sm font-medium text-[var(--cx-text)] transition-colors hover:bg-[var(--cx-hover)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
                aria-expanded={modelMenuOpen}
                aria-haspopup="listbox"
              >
                <span className="shrink-0 font-[family-name:var(--font-display)] font-semibold">
                  CodexAi
                </span>
                <span className="shrink-0 text-[var(--cx-text-dim)]" aria-hidden="true">
                  /
                </span>
                <span className="min-w-0 truncate text-[var(--cx-accent-text)]">{currentModelOption.name}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-[var(--cx-text-muted)] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    modelMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {modelMenuOpen && (
                  <motion.div
                    ref={modelPopoverRef}
                    key="model-menu-popover"
                    initial={{ opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1, pointerEvents: 'auto' }}
                    exit={{ opacity: 0, y: -6, scale: 0.97, pointerEvents: 'none' }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    role="listbox"
                    aria-label="Выберите модель Google Gemini"
                    className="absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] sm:w-80 origin-top-left rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-1.5 shadow-2xl will-change-transform"
                  >
                    {GEMINI_MODELS.map((model) => {
                      const active = model.id === currentModelId;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            if (modelMenuDraggedRef.current) return;
                            handleModelChange(model.id);
                          }}
                          className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.985] ${
                            active
                              ? 'bg-[var(--cx-active)] text-[var(--cx-text)]'
                              : 'text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium">{model.name}</div>
                            <div className="mt-0.5 text-xs leading-snug text-[var(--cx-text-muted)]">
                              {model.description}
                            </div>
                          </div>
                          {active && (
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {user ? (
              <span
                className="inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] sm:px-2.5 text-xs font-medium text-[var(--cx-accent-text)]"
                title="Вход выполнен — чаты сохраняются автоматически"
              >
                <Cloud className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Сохранение вкл.</span>
              </span>
            ) : !authReady ? (
              <span className="inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] sm:px-2.5 text-xs text-[var(--cx-text-muted)]">
                <Cloud className="h-3.5 w-3.5 shrink-0 animate-pulse text-[var(--cx-accent-text)]" />
                <span className="hidden sm:inline">Проверка входа...</span>
              </span>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  disabled={authLoading}
                  className="inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] sm:px-3 text-xs font-medium text-[var(--cx-accent-text)] transition-colors hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-60 whitespace-nowrap"
                  title="Войти один раз через Google, чтобы чаты сохранялись всегда"
                  aria-label="Войти через Google для сохранения чатов"
                >
                  <LogIn className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">
                    {authLoading ? 'Вход...' : 'Сохранять чаты'}
                  </span>
                </button>
                {isEmbeddedIframe && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-1 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] sm:px-2.5 text-xs text-[var(--cx-text-body)] transition-colors hover:border-[var(--cx-accent-border)] hover:text-[var(--cx-text)] whitespace-nowrap"
                    title="Открыть в отдельной вкладке браузера — вход сохраняется навсегда"
                    aria-label="Открыть в отдельном окне"
                  >
                    <ExternalLink className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                    <span className="hidden sm:inline">В отдельном окне</span>
                  </a>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex h-9 w-9 sm:w-auto sm:px-3 items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] text-[var(--cx-text)] transition-colors hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap"
              aria-label="Начать новый чат"
              title="Новый чат"
            >
              <SquarePen className="h-4 w-4 text-[var(--cx-accent-text)]" />
              <span className="hidden sm:inline text-xs font-medium">Новый чат</span>
            </button>
          </div>
        </header>

        <AnimatePresence>
          {authError && (
            <motion.div
              key="auth-error-banner"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              role="alert"
              className="flex items-center justify-between gap-2 border-b border-rose-500/35 bg-rose-500/10 px-4 py-2 text-xs text-[var(--cx-text)]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                <span className="leading-snug">{authError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-500 transition-colors hover:bg-rose-500/20 active:scale-95"
                aria-label="Закрыть уведомление"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <ChatThread
          conversationKey={activeConversation?.id ?? 'new-chat'}
          messages={activeConversation?.messages ?? []}
          isStreaming={isStreaming}
          geminiConfigured={geminiConfigured}
          activeModelName={currentModelOption.name}
          isStandalone={isStandaloneFullScreen}
          voiceName={normalizeVoiceName(settings.voiceName)}
          voiceOutputEnabled={settings.voiceOutputEnabled !== false}
          onSelectStarter={(prompt) => {
            if (!ensureUserConsent(() => void sendMessage(prompt))) return;
            void sendMessage(prompt);
          }}
          onRegenerate={() => void handleRegenerate()}
          onEditMessage={(id, content) => void handleEditMessage(id, content)}
          onOpenSettings={() => setSettingsOpen(true)}
          onRequestEditFile={handleRequestEditFile}
        />

        <ChatComposer
          value={composerValue}
          onChange={setComposerValue}
          onSend={() => void sendMessage(composerValue)}
          onStop={handleStopStreaming}
          isStreaming={isStreaming}
          modelName={currentModelOption.name}
          attachments={pendingAttachments}
          onAddFiles={handleAddFiles}
          onRemoveAttachment={handleRemoveAttachment}
          attachmentError={attachmentError}
          onClearAttachmentError={() => setAttachmentError(null)}
          voiceInputEnabled={settings.voiceInputEnabled !== false}
          voiceOutputEnabled={settings.voiceOutputEnabled !== false}
          onOpenVoiceMode={handleOpenVoiceMode}
          isStandalone={isStandaloneFullScreen}
          consentAccepted={consentAccepted}
          onRequireConsent={() => ensureUserConsent()}
          onOpenConsentInfo={handleOpenConsentInfo}
          focusSignal={composerFocusSignal}
        />
        </div>
      </main>

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            settings={settings}
            onSaveSettings={handleSaveSettings}
            onClearHistory={handleClearHistory}
            geminiConfigured={geminiConfigured}
            onRefreshHealth={refreshHealth}
            memories={memories}
            onAddMemory={handleAddMemory}
            onDeleteMemory={handleDeleteMemory}
            onClearMemories={handleClearMemories}
            userRole={userRole}
            getAuthToken={getAuthToken}
          />
        </Suspense>
      )}

      {voiceModeOpen && (
        <ErrorBoundary
          fallback={(reset) => (
            <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[var(--cx-bg)] p-6 text-center text-[var(--cx-text)]">
              <div className="max-w-sm space-y-4 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-card)] p-6 shadow-2xl">
                <p className="text-sm text-[var(--cx-text-body)]">
                  Голосовой режим столкнулся с ошибкой отображения. Ваши сообщения сохранены.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={reset}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[var(--cx-accent)] px-4 text-sm font-medium text-white hover:brightness-110"
                  >
                    Продолжить разговор
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      reset();
                      setVoiceModeOpen(false);
                    }}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--cx-border)] px-4 text-sm font-medium text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)]"
                  >
                    В чат
                  </button>
                </div>
              </div>
            </div>
          )}
        >
          <Suspense fallback={null}>
            <VoiceModeOverlay
              isOpen={voiceModeOpen}
              onClose={() => setVoiceModeOpen(false)}
              voiceName={normalizeVoiceName(settings.voiceName)}
              voiceInputEnabled={settings.voiceInputEnabled !== false}
              voiceOutputEnabled={settings.voiceOutputEnabled !== false}
              messages={activeConversation?.messages ?? []}
              activeModelName={currentModelOption.name}
              onExecuteVoiceTurn={executeVoiceTurn}
              onExecuteVoiceAudioTurn={executeVoiceAudioTurn}
              onOpenVoiceSettings={() => setSettingsOpen(true)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {consentModalOpen && (
        <Suspense fallback={null}>
          <ConsentModal
            isOpen={consentModalOpen}
            step={consentStep}
            alreadyAccepted={consentAccepted}
            onAcceptPrivacy={handleAcceptPrivacy}
            onAcceptCookies={handleAcceptCookies}
            onBackToPrivacy={() => setConsentStep('privacy')}
            onClose={handleCloseConsentModal}
          />
        </Suspense>
      )}
      </div>
    </MotionConfig>
  );
}
