import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  onIdTokenChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_CHAT_FONT_SIZE,
  DEFAULT_INTERFACE_THEME,
  normalizeAccentColor,
  normalizeChatFontSize,
  normalizeThemeId,
} from './constants/themes';
import { normalizeVoiceName } from './constants/voices';
import type {
  ChatSettings,
  Conversation,
  GeneratedFileFormat,
  GeneratedFileMetadata,
  MemoryItem,
  Message,
  MessageSource,
} from './types/chat';
import { sanitizeMemoryCategory, sanitizeMemoryContent } from './utils/chatMemory';
import { backupFirebaseAuthSessionToIndexedDb } from './utils/localPersistence';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

let authInstance: Auth;
try {
  authInstance = initializeAuth(app, {
    persistence: [browserLocalPersistence, indexedDBLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

async function persistAuthUserSnapshot(user: User | null): Promise<void> {
  if (!user) return;
  try {
    const key = `firebase:authUser:${firebaseConfig.apiKey}:[DEFAULT]`;
    const value = JSON.stringify(user.toJSON());
    await backupFirebaseAuthSessionToIndexedDb({ key, value });
  } catch {
    await backupFirebaseAuthSessionToIndexedDb();
  }
}

onIdTokenChanged(auth, (u) => {
  if (u) {
    void persistAuthUserSnapshot(u);
  }
});

export async function refreshAndBackupAuthSession(): Promise<void> {
  const current = auth.currentUser;
  if (!current) return;
  try {
    await current.getIdToken(false);
  } catch {
    // ignore transient network failure while offline
  }
  await persistAuthUserSnapshot(auth.currentUser ?? current);
}

export async function signInWithGoogleOnce(): Promise<User> {
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, indexedDBLocalPersistence);
    } catch {
      // ignore fallback error
    }
  }
  const cred = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
  await persistAuthUserSnapshot(cred.user);
  return cred.user;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export { onAuthStateChanged, signInWithPopup, signOut, type User };

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function toMillis(ts: unknown, fallback: number): number {
  if (ts instanceof Timestamp) {
    return ts.toMillis();
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return ts;
  }
  return fallback;
}

function clampTitle(title: string): string {
  const clean = (title || '').trim().slice(0, 120);
  return clean || 'Новый чат';
}

function clampModel(model: string): string {
  return (model || 'gemini-3.1-flash-lite').trim().slice(0, 80) || 'gemini-3.1-flash-lite';
}

function clampContent(content: string): string {
  return (content || '').slice(0, 32000);
}

function sanitizeSourcesForCloud(sources?: unknown): MessageSource[] {
  if (!Array.isArray(sources)) return [];
  const cleaned: MessageSource[] = [];
  for (const item of sources) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl = typeof (item as { url?: unknown }).url === 'string' ? (item as { url: string }).url.trim() : '';
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    let domain = typeof (item as { domain?: unknown }).domain === 'string'
      ? (item as { domain: string }).domain.trim()
      : '';
    if (!domain) {
      try {
        domain = new URL(rawUrl).hostname.replace(/^www\./i, '');
      } catch {
        domain = 'web';
      }
    }
    const rawTitle = typeof (item as { title?: unknown }).title === 'string'
      ? (item as { title: string }).title.trim()
      : '';
    const title = (rawTitle || domain).slice(0, 200);
    cleaned.push({
      title,
      url: rawUrl.slice(0, 1000),
      domain: domain.slice(0, 120),
    });
    if (cleaned.length >= 8) break;
  }
  return cleaned;
}

function buildMessagePayload(
  uid: string,
  convId: string,
  msg: Message,
  isCreate: boolean,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: sanitizeFirestoreId(msg.id),
    userId: uid,
    conversationId: sanitizeFirestoreId(convId),
    role: msg.role,
    content: clampContent(msg.content),
    error: Boolean(msg.error),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }
  if (typeof msg.model === 'string' && msg.model.trim()) {
    payload.model = msg.model.trim().slice(0, 80);
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
    payload.attachmentNames = msg.attachments
      .slice(0, 5)
      .map((a) => (a.name || 'file').slice(0, 200));
  }
  const cleanSources = sanitizeSourcesForCloud(msg.sources);
  if (cleanSources.length > 0) {
    payload.sources = cleanSources;
  }
  const cleanGenFiles = sanitizeGeneratedFilesForCloud(msg.generatedFiles);
  if (cleanGenFiles.length > 0) {
    payload.generatedFiles = cleanGenFiles;
  }
  return payload;
}

const VALID_GENERATED_FORMATS = new Set<GeneratedFileFormat>([
  'docx',
  'pdf',
  'pdf_presentation',
  'txt',
  'rtf',
  'md',
  'pptx',
  'xlsx',
  'csv',
  'ods',
  'html',
  'json',
  'xml',
]);

function sanitizeGeneratedFilesForCloud(raw?: unknown): GeneratedFileMetadata[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: GeneratedFileMetadata[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    const format = typeof obj.format === 'string' ? (obj.format as GeneratedFileFormat) : null;
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || !format || !VALID_GENERATED_FORMATS.has(format)) {
      continue;
    }
    const filename = (typeof obj.filename === 'string' ? obj.filename.trim() : 'file').slice(0, 180) || 'file';
    const mimeType =
      (typeof obj.mimeType === 'string' ? obj.mimeType.trim() : 'application/octet-stream').slice(0, 120) ||
      'application/octet-stream';
    const size = Math.max(0, Math.min(52428800, Math.round(Number(obj.size) || 0)));
    const title = (typeof obj.title === 'string' ? obj.title.trim() : filename).slice(0, 200) || filename;
    const summary = (typeof obj.summary === 'string' ? obj.summary.trim() : '').slice(0, 400);
    const version = Math.max(1, Math.min(999, Math.round(Number(obj.version) || 1)));
    const downloadToken = (typeof obj.downloadToken === 'string' ? obj.downloadToken.trim() : '').slice(0, 128);
    const pageCount = Math.max(0, Math.min(1000, Math.round(Number(obj.pageCount) || 0)));
    cleaned.push({
      id,
      filename,
      format,
      mimeType,
      size,
      title,
      summary,
      version,
      downloadToken,
      pageCount,
      hasCharts: Boolean(obj.hasCharts),
      hasImages: Boolean(obj.hasImages),
    });
    if (cleaned.length >= 5) break;
  }
  return cleaned;
}

export function subscribeUserConversations(
  uid: string,
  onData: (conversations: Conversation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/conversations`;
  const q = query(collection(db, 'users', uid, 'conversations'), where('userId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      const list: Conversation[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: typeof d.id === 'string' ? d.id : docSnap.id,
          title: typeof d.title === 'string' && d.title ? d.title : 'Новый чат',
          model: typeof d.model === 'string' && d.model ? d.model : 'gemini-3.1-flash-lite',
          messages: [],
          createdAt: toMillis(d.createdAt, now),
          updatedAt: toMillis(d.updatedAt, now),
        };
      });
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeConversationMessages(
  uid: string,
  conversationId: string,
  onData: (messages: Message[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const safeConvId = sanitizeFirestoreId(conversationId);
  const path = `users/${uid}/conversations/${safeConvId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'conversations', safeConvId, 'messages'),
    where('userId', '==', uid),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      const msgs: Message[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const names = Array.isArray(d.attachmentNames)
          ? (d.attachmentNames as unknown[]).filter((n): n is string => typeof n === 'string')
          : [];
        const sources = sanitizeSourcesForCloud(d.sources);
        const generatedFiles = sanitizeGeneratedFilesForCloud(d.generatedFiles);
        return {
          id: typeof d.id === 'string' ? d.id : docSnap.id,
          role: d.role === 'assistant' ? 'assistant' : 'user',
          content: typeof d.content === 'string' ? d.content : '',
          createdAt: toMillis(d.createdAt, now),
          error: Boolean(d.error),
          model: typeof d.model === 'string' ? d.model : undefined,
          sources: sources.length > 0 ? sources : undefined,
          generatedFiles: generatedFiles.length > 0 ? generatedFiles : undefined,
          attachments:
            names.length > 0
              ? names.map((name, idx) => ({
                  id: `${docSnap.id}_att_${idx}`,
                  name,
                  size: 0,
                  mimeType: 'application/octet-stream',
                  kind: 'document' as const,
                }))
              : undefined,
        };
      });
      msgs.sort((a, b) => a.createdAt - b.createdAt);
      onData(msgs);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeUserSettings(
  uid: string,
  onData: (data: { settings: ChatSettings; activeConversationId: string } | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      const thinking =
        d.thinkingLevel === 'LOW' ||
        d.thinkingLevel === 'MEDIUM' ||
        d.thinkingLevel === 'HIGH' ||
        d.thinkingLevel === 'XHIGH'
          ? d.thinkingLevel
          : 'LOW';
      onData({
        settings: {
          systemPrompt: typeof d.systemPrompt === 'string' ? d.systemPrompt : '',
          thinkingLevel: thinking,
          interfaceTheme:
            typeof d.interfaceTheme === 'string'
              ? normalizeThemeId(d.interfaceTheme)
              : DEFAULT_INTERFACE_THEME,
          accentColor:
            typeof d.accentColor === 'string'
              ? normalizeAccentColor(d.accentColor)
              : DEFAULT_ACCENT_COLOR,
          chatFontSize:
            typeof d.chatFontSize === 'string'
              ? normalizeChatFontSize(d.chatFontSize)
              : DEFAULT_CHAT_FONT_SIZE,
          memoryEnabled: typeof d.memoryEnabled === 'boolean' ? d.memoryEnabled : true,
          voiceName: normalizeVoiceName(d.voiceName),
          voiceInputEnabled:
            typeof d.voiceInputEnabled === 'boolean' ? d.voiceInputEnabled : true,
          voiceOutputEnabled:
            typeof d.voiceOutputEnabled === 'boolean' ? d.voiceOutputEnabled : true,
          privacyAccepted: d.privacyAccepted === true ? true : undefined,
          cookieAccepted: d.cookieAccepted === true ? true : undefined,
        },
        activeConversationId:
          typeof d.activeConversationId === 'string' ? d.activeConversationId : '',
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createConversationWithMessageInCloud(
  uid: string,
  conv: Conversation,
  userMessage: Message,
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(conv.id);
  const safeMsgId = sanitizeFirestoreId(userMessage.id);
  const convPath = `users/${uid}/conversations/${safeConvId}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'conversations', safeConvId), {
      id: safeConvId,
      userId: uid,
      title: clampTitle(conv.title),
      model: clampModel(conv.model),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId),
      buildMessagePayload(uid, safeConvId, userMessage, true),
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }
}

export async function appendMessageInCloud(
  uid: string,
  convId: string,
  msg: Message,
  fallbackConv?: { title?: string; model?: string },
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const safeMsgId = sanitizeFirestoreId(msg.id);
  const msgPath = `users/${uid}/conversations/${safeConvId}/messages/${safeMsgId}`;
  const convRef = doc(db, 'users', uid, 'conversations', safeConvId);

  try {
    const convSnap = await getDoc(convRef);
    const batch = writeBatch(db);
    if (convSnap.exists()) {
      batch.update(convRef, {
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(convRef, {
        id: safeConvId,
        userId: uid,
        title: clampTitle(fallbackConv?.title || msg.content || 'Новый чат'),
        model: clampModel(fallbackConv?.model || 'gemini-3.1-flash-lite'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(
      doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId),
      buildMessagePayload(uid, safeConvId, msg, true),
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, msgPath);
  }
}

export async function saveAssistantMessageInCloud(
  uid: string,
  convId: string,
  msg: Message,
  fallbackConv?: { title?: string; model?: string },
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const safeMsgId = sanitizeFirestoreId(msg.id);
  const msgPath = `users/${uid}/conversations/${safeConvId}/messages/${safeMsgId}`;
  const convRef = doc(db, 'users', uid, 'conversations', safeConvId);
  const msgRef = doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId);

  try {
    const [convSnap, existingSnap] = await Promise.all([getDoc(convRef), getDoc(msgRef)]);
    if (existingSnap.exists()) {
      const updatePayload: Record<string, unknown> = {
        content: clampContent(msg.content),
        error: Boolean(msg.error),
        updatedAt: serverTimestamp(),
      };
      if (typeof msg.model === 'string' && msg.model.trim()) {
        updatePayload.model = msg.model.trim().slice(0, 80);
      }
      const cleanSources = sanitizeSourcesForCloud(msg.sources);
      if (cleanSources.length > 0) {
        updatePayload.sources = cleanSources;
      }
      const cleanGenFiles = sanitizeGeneratedFilesForCloud(msg.generatedFiles);
      if (cleanGenFiles.length > 0) {
        updatePayload.generatedFiles = cleanGenFiles;
      }
      await updateDoc(msgRef, updatePayload);
    } else {
      const batch = writeBatch(db);
      if (convSnap.exists()) {
        batch.update(convRef, {
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(convRef, {
          id: safeConvId,
          userId: uid,
          title: clampTitle(fallbackConv?.title || 'Новый чат'),
          model: clampModel(fallbackConv?.model || 'gemini-3.1-flash-lite'),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(msgRef, buildMessagePayload(uid, safeConvId, msg, true));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, msgPath);
  }
}

export async function updateMessageContentInCloud(
  uid: string,
  convId: string,
  msgId: string,
  content: string,
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const safeMsgId = sanitizeFirestoreId(msgId);
  const msgPath = `users/${uid}/conversations/${safeConvId}/messages/${safeMsgId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId), {
      content: clampContent(content),
      error: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, msgPath);
  }
}

export async function deleteMessagesInCloud(
  uid: string,
  convId: string,
  messageIds: string[],
): Promise<void> {
  if (messageIds.length === 0) return;
  const safeConvId = sanitizeFirestoreId(convId);
  const path = `users/${uid}/conversations/${safeConvId}/messages`;
  try {
    for (let i = 0; i < messageIds.length; i += 400) {
      const chunk = messageIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(
          doc(db, 'users', uid, 'conversations', safeConvId, 'messages', sanitizeFirestoreId(id)),
        );
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function renameConversationInCloud(
  uid: string,
  convId: string,
  title: string,
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const path = `users/${uid}/conversations/${safeConvId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', safeConvId), {
      title: clampTitle(title),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateConversationModelInCloud(
  uid: string,
  convId: string,
  model: string,
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const path = `users/${uid}/conversations/${safeConvId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', safeConvId), {
      model: clampModel(model),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteConversationInCloud(uid: string, convId: string): Promise<void> {
  const safeConvId = sanitizeFirestoreId(convId);
  const path = `users/${uid}/conversations/${safeConvId}`;
  try {
    const msgsQuery = query(
      collection(db, 'users', uid, 'conversations', safeConvId, 'messages'),
      where('userId', '==', uid),
    );
    const snap = await getDocs(msgsQuery);
    const ids = snap.docs.map((d) => d.id);
    await deleteMessagesInCloud(uid, safeConvId, ids);
    await deleteDoc(doc(db, 'users', uid, 'conversations', safeConvId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearAllConversationsInCloud(uid: string): Promise<void> {
  const path = `users/${uid}/conversations`;
  try {
    const convQuery = query(collection(db, 'users', uid, 'conversations'), where('userId', '==', uid));
    const snap = await getDocs(convQuery);
    for (const d of snap.docs) {
      await deleteConversationInCloud(uid, d.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveUserSettingsInCloud(
  uid: string,
  updates: {
    systemPrompt?: string;
    thinkingLevel?: ChatSettings['thinkingLevel'];
    interfaceTheme?: string;
    accentColor?: string;
    chatFontSize?: ChatSettings['chatFontSize'];
    memoryEnabled?: boolean;
    voiceName?: ChatSettings['voiceName'];
    voiceInputEnabled?: boolean;
    voiceOutputEnabled?: boolean;
    privacyAccepted?: boolean;
    cookieAccepted?: boolean;
    activeConversationId?: string;
  },
): Promise<void> {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const safeActive = updates.activeConversationId
        ? sanitizeFirestoreId(updates.activeConversationId)
        : '';
      const payload: Record<string, unknown> = {
        userId: uid,
        systemPrompt: (updates.systemPrompt ?? '').slice(0, 4000),
        thinkingLevel: updates.thinkingLevel ?? 'LOW',
        interfaceTheme: normalizeThemeId(updates.interfaceTheme),
        accentColor: normalizeAccentColor(updates.accentColor),
        chatFontSize: normalizeChatFontSize(updates.chatFontSize),
        memoryEnabled: updates.memoryEnabled !== false,
        voiceName: normalizeVoiceName(updates.voiceName),
        voiceInputEnabled: updates.voiceInputEnabled !== false,
        voiceOutputEnabled: updates.voiceOutputEnabled !== false,
        activeConversationId: safeActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (typeof updates.privacyAccepted === 'boolean') {
        payload.privacyAccepted = updates.privacyAccepted;
      }
      if (typeof updates.cookieAccepted === 'boolean') {
        payload.cookieAccepted = updates.cookieAccepted;
      }
      await setDoc(ref, payload);
      return;
    }

    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.systemPrompt !== undefined) {
      patch.systemPrompt = updates.systemPrompt.slice(0, 4000);
    }
    if (updates.thinkingLevel !== undefined) {
      patch.thinkingLevel = updates.thinkingLevel;
    }
    if (updates.interfaceTheme !== undefined) {
      patch.interfaceTheme = normalizeThemeId(updates.interfaceTheme);
    }
    if (updates.accentColor !== undefined) {
      patch.accentColor = normalizeAccentColor(updates.accentColor);
    }
    if (updates.chatFontSize !== undefined) {
      patch.chatFontSize = normalizeChatFontSize(updates.chatFontSize);
    }
    if (updates.memoryEnabled !== undefined) {
      patch.memoryEnabled = Boolean(updates.memoryEnabled);
    }
    if (updates.voiceName !== undefined) {
      patch.voiceName = normalizeVoiceName(updates.voiceName);
    }
    if (updates.voiceInputEnabled !== undefined) {
      patch.voiceInputEnabled = Boolean(updates.voiceInputEnabled);
    }
    if (updates.voiceOutputEnabled !== undefined) {
      patch.voiceOutputEnabled = Boolean(updates.voiceOutputEnabled);
    }
    if (updates.privacyAccepted !== undefined) {
      patch.privacyAccepted = Boolean(updates.privacyAccepted);
    }
    if (updates.cookieAccepted !== undefined) {
      patch.cookieAccepted = Boolean(updates.cookieAccepted);
    }
    if (updates.activeConversationId !== undefined) {
      patch.activeConversationId = updates.activeConversationId
        ? sanitizeFirestoreId(updates.activeConversationId)
        : '';
    }
    await updateDoc(ref, patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncLocalConversationsToCloud(
  uid: string,
  localConversations: Conversation[],
): Promise<void> {
  if (localConversations.length === 0) return;
  const path = `users/${uid}/conversations`;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'users', uid, 'conversations'), where('userId', '==', uid)),
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));

    for (const conv of localConversations) {
      const safeConvId = sanitizeFirestoreId(conv.id);
      if (existingIds.has(safeConvId)) continue;
      const validMessages = conv.messages.filter(
        (m) => !(m.role === 'assistant' && !m.error && !(m.content || '').trim()),
      );
      if (validMessages.length === 0) continue;

      // Batch create conversation + up to 400 messages atomically
      const firstChunk = validMessages.slice(0, 400);
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid, 'conversations', safeConvId), {
        id: safeConvId,
        userId: uid,
        title: clampTitle(conv.title),
        model: clampModel(conv.model),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (const msg of firstChunk) {
        const safeMsgId = sanitizeFirestoreId(msg.id);
        batch.set(
          doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId),
          buildMessagePayload(uid, safeConvId, msg, true),
        );
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchConversationMessagesInCloud(
  uid: string,
  conversationId: string,
): Promise<Message[]> {
  const safeConvId = sanitizeFirestoreId(conversationId);
  const path = `users/${uid}/conversations/${safeConvId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations', safeConvId, 'messages'),
      where('userId', '==', uid),
    );
    const snapshot = await getDocs(q);
    const now = Date.now();
    const msgs: Message[] = snapshot.docs.map((docSnap) => {
      const d = docSnap.data();
      const names = Array.isArray(d.attachmentNames)
        ? (d.attachmentNames as unknown[]).filter((n): n is string => typeof n === 'string')
        : [];
      const sources = sanitizeSourcesForCloud(d.sources);
      return {
        id: typeof d.id === 'string' ? d.id : docSnap.id,
        role: d.role === 'assistant' ? 'assistant' : 'user',
        content: typeof d.content === 'string' ? d.content : '',
        createdAt: toMillis(d.createdAt, now),
        error: Boolean(d.error),
        model: typeof d.model === 'string' ? d.model : undefined,
        sources: sources.length > 0 ? sources : undefined,
        attachments:
          names.length > 0
            ? names.map((name, idx) => ({
                id: `${docSnap.id}_att_${idx}`,
                name,
                size: 0,
                mimeType: 'application/octet-stream',
                kind: 'document' as const,
              }))
            : undefined,
      };
    });
    msgs.sort((a, b) => a.createdAt - b.createdAt);
    return msgs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeUserMemories(
  uid: string,
  onData: (memories: MemoryItem[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/memories`;
  const q = query(collection(db, 'users', uid, 'memories'), where('userId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      const list: MemoryItem[] = snapshot.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const content = sanitizeMemoryContent(d.content);
          if (!content) return null;
          return {
            id: typeof d.id === 'string' ? d.id : docSnap.id,
            content,
            category: sanitizeMemoryCategory(d.category),
            createdAt: toMillis(d.createdAt, now),
            updatedAt: toMillis(d.updatedAt, now),
          };
        })
        .filter((item): item is MemoryItem => item !== null);
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function upsertMemoryInCloud(uid: string, memory: MemoryItem): Promise<void> {
  const safeId = sanitizeFirestoreId(memory.id);
  const content = sanitizeMemoryContent(memory.content);
  if (!content) return;
  const category = sanitizeMemoryCategory(memory.category);
  const path = `users/${uid}/memories/${safeId}`;
  const ref = doc(db, 'users', uid, 'memories', safeId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        content,
        category,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: safeId,
        userId: uid,
        content,
        category,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteMemoryInCloud(uid: string, memoryId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(memoryId);
  const path = `users/${uid}/memories/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearAllMemoriesInCloud(uid: string): Promise<void> {
  const path = `users/${uid}/memories`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'memories'), where('userId', '==', uid)),
    );
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + 400)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncLocalMemoriesToCloud(
  uid: string,
  localMemories: MemoryItem[],
): Promise<void> {
  if (localMemories.length === 0) return;
  const path = `users/${uid}/memories`;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'users', uid, 'memories'), where('userId', '==', uid)),
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const existingNormalized = new Set(
      existingSnap.docs
        .map((d) => sanitizeMemoryContent(d.data().content).toLowerCase())
        .filter(Boolean),
    );

    const toInsert = localMemories.filter((m) => {
      const safeId = sanitizeFirestoreId(m.id);
      const clean = sanitizeMemoryContent(m.content);
      return (
        clean.length > 0 &&
        !existingIds.has(safeId) &&
        !existingNormalized.has(clean.toLowerCase())
      );
    });

    for (let i = 0; i < toInsert.length; i += 400) {
      const batch = writeBatch(db);
      for (const m of toInsert.slice(i, i + 400)) {
        const safeId = sanitizeFirestoreId(m.id);
        batch.set(doc(db, 'users', uid, 'memories', safeId), {
          id: safeId,
          userId: uid,
          content: sanitizeMemoryContent(m.content),
          category: sanitizeMemoryCategory(m.category),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function touchUserAccountPresence(uid: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = `accountPresence/${safeUid}`;
  const ref = doc(db, 'accountPresence', safeUid);
  const nowMs = Date.now();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        lastSeenMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: safeUid,
        lastSeenMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface DeveloperCloudUsageSnapshot {
  cloudRegisteredCount: number;
  cloudOnlineRegistered: number;
  cloudTotalAllTime: number;
  cloudTotalGuests: number;
  cloudPeakOnline: number;
  cloudPeakOnlineAtMs: number;
}

export async function syncDeveloperCloudUsageStats(currentTotals: {
  totalAllTime: number;
  totalRegistered: number;
  totalGuests: number;
  peakOnline: number;
  peakOnlineAtMs: number;
}): Promise<DeveloperCloudUsageSnapshot> {
  const presencePath = 'accountPresence';
  let cloudRegisteredCount = currentTotals.totalRegistered;
  let cloudOnlineRegistered = 0;

  try {
    const presenceSnap = await getDocs(collection(db, presencePath));
    cloudRegisteredCount = presenceSnap.size;
    const cutoff = Date.now() - 120_000;
    for (const d of presenceSnap.docs) {
      const data = d.data() as { lastSeenMs?: unknown };
      if (typeof data.lastSeenMs === 'number' && data.lastSeenMs >= cutoff) {
        cloudOnlineRegistered += 1;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, presencePath);
  }

  const metricPath = 'adminMetrics/usageSummary';
  const metricRef = doc(db, 'adminMetrics', 'usageSummary');
  try {
    const existingSnap = await getDoc(metricRef);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as {
          totalUniqueVisitors?: unknown;
          registeredAccountsCount?: unknown;
          guestVisitorsCount?: unknown;
          peakOnline?: unknown;
          peakOnlineAtMs?: unknown;
        })
      : null;

    const mergedRegistered = Math.max(
      cloudRegisteredCount,
      currentTotals.totalRegistered,
      typeof existingData?.registeredAccountsCount === 'number'
        ? existingData.registeredAccountsCount
        : 0,
    );
    const mergedGuests = Math.max(
      currentTotals.totalGuests,
      typeof existingData?.guestVisitorsCount === 'number'
        ? existingData.guestVisitorsCount
        : 0,
    );
    const mergedAllTime = Math.max(
      currentTotals.totalAllTime,
      mergedRegistered + mergedGuests,
      typeof existingData?.totalUniqueVisitors === 'number'
        ? existingData.totalUniqueVisitors
        : 0,
    );

    const existingPeak =
      typeof existingData?.peakOnline === 'number' ? existingData.peakOnline : 0;
    const existingPeakAt =
      typeof existingData?.peakOnlineAtMs === 'number' ? existingData.peakOnlineAtMs : 0;
    const useCurrentPeak = currentTotals.peakOnline >= existingPeak;
    const mergedPeak = Math.max(currentTotals.peakOnline, existingPeak);
    const mergedPeakAt = useCurrentPeak
      ? currentTotals.peakOnlineAtMs || existingPeakAt || Date.now()
      : existingPeakAt;

    if (existingSnap.exists()) {
      await updateDoc(metricRef, {
        totalUniqueVisitors: Math.max(0, Math.floor(mergedAllTime)),
        registeredAccountsCount: Math.max(0, Math.floor(mergedRegistered)),
        guestVisitorsCount: Math.max(0, Math.floor(mergedGuests)),
        peakOnline: Math.max(0, Math.floor(mergedPeak)),
        peakOnlineAtMs: Math.max(0, Math.floor(mergedPeakAt)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(metricRef, {
        id: 'usageSummary',
        totalUniqueVisitors: Math.max(0, Math.floor(mergedAllTime)),
        registeredAccountsCount: Math.max(0, Math.floor(mergedRegistered)),
        guestVisitorsCount: Math.max(0, Math.floor(mergedGuests)),
        peakOnline: Math.max(0, Math.floor(mergedPeak)),
        peakOnlineAtMs: Math.max(0, Math.floor(mergedPeakAt)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      cloudRegisteredCount: mergedRegistered,
      cloudOnlineRegistered,
      cloudTotalAllTime: mergedAllTime,
      cloudTotalGuests: mergedGuests,
      cloudPeakOnline: mergedPeak,
      cloudPeakOnlineAtMs: mergedPeakAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, metricPath);
  }
}

export async function loadDeveloperCloudCharacterConfig(): Promise<import('./types/chat').AiCharacterConfig | null> {
  const path = 'adminCharacter/global';
  const ref = doc(db, 'adminCharacter', 'global');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    const validProfiles = new Set([
      'standard',
      'friendly',
      'professional',
      'serious',
      'cheerful',
      'calm',
      'smart_companion',
      'concise_helper',
      'custom',
    ]);
    const rawProfile = typeof d.profileId === 'string' && validProfiles.has(d.profileId)
      ? (d.profileId as import('./types/chat').AiCharacterProfileId)
      : 'standard';
    const clamp = (v: unknown, fb: number) => {
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fb;
    };
    return {
      isDefault: Boolean(d.isDefault),
      profileId: rawProfile,
      traits: {
        friendliness: clamp(d.friendliness, 65),
        humor: clamp(d.humor, 25),
        seriousness: clamp(d.seriousness, 50),
        detail: clamp(d.detail, 55),
        brevity: clamp(d.brevity, 55),
        proactivity: clamp(d.proactivity, 50),
        expressiveness: clamp(d.expressiveness, 45),
      },
      customInstruction:
        typeof d.customInstruction === 'string' ? d.customInstruction.slice(0, 2000) : '',
      updatedAt: toMillis(d.updatedAt, Date.now()),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveDeveloperCloudCharacterConfig(
  config: import('./types/chat').AiCharacterConfig,
): Promise<void> {
  const path = 'adminCharacter/global';
  const ref = doc(db, 'adminCharacter', 'global');
  const clampInt = (n: number) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
  try {
    const snap = await getDoc(ref);
    const payload = {
      isDefault: Boolean(config.isDefault),
      profileId: config.profileId,
      friendliness: clampInt(config.traits.friendliness),
      humor: clampInt(config.traits.humor),
      seriousness: clampInt(config.traits.seriousness),
      detail: clampInt(config.traits.detail),
      brevity: clampInt(config.traits.brevity),
      proactivity: clampInt(config.traits.proactivity),
      expressiveness: clampInt(config.traits.expressiveness),
      customInstruction: (config.customInstruction || '').trim().slice(0, 2000),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        id: 'global',
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

const VALID_SANDBOX_CATEGORIES = new Set<import('./types/sandbox').SandboxCategory>([
  'space',
  'physics',
  'mechanics',
  'city',
  'lab',
  'nature',
  'custom',
]);

function parseSandboxParamsJson(raw: unknown): import('./types/sandbox').SandboxParam[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as import('./types/sandbox').SandboxParam[]) : [];
  } catch {
    return [];
  }
}

export function subscribeUserSandboxes(
  uid: string,
  onData: (simulations: import('./types/sandbox').SandboxSimulation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/sandboxes`;
  const q = query(collection(db, 'users', uid, 'sandboxes'), where('userId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      const list: import('./types/sandbox').SandboxSimulation[] = snapshot.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const code = typeof d.code === 'string' ? d.code : '';
          if (!code) return null;
          const catRaw = typeof d.category === 'string' ? d.category : 'custom';
          const category = VALID_SANDBOX_CATEGORIES.has(
            catRaw as import('./types/sandbox').SandboxCategory,
          )
            ? (catRaw as import('./types/sandbox').SandboxCategory)
            : 'custom';
          const engine: import('./types/sandbox').SandboxEngine =
            d.engine === 'canvas2d' ? 'canvas2d' : 'threejs';
          const tips = Array.isArray(d.tips)
            ? (d.tips as unknown[]).filter((t): t is string => typeof t === 'string').slice(0, 6)
            : [];
          const sim: import('./types/sandbox').SandboxSimulation = {
            id: typeof d.id === 'string' ? d.id : docSnap.id,
            title: typeof d.title === 'string' && d.title ? d.title : 'Симуляция',
            description: typeof d.description === 'string' ? d.description : '',
            category,
            engine,
            code,
            params: parseSandboxParamsJson(d.paramsJson),
            actionLabel: typeof d.actionLabel === 'string' && d.actionLabel ? d.actionLabel : undefined,
            tips,
            version: typeof d.version === 'number' && Number.isFinite(d.version) ? Math.max(1, Math.floor(d.version)) : 1,
            createdAt: toMillis(d.createdAt, now),
            updatedAt: toMillis(d.updatedAt, now),
          };
          return sim;
        })
        .filter((s): s is import('./types/sandbox').SandboxSimulation => s !== null);
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveSandboxInCloud(
  uid: string,
  sim: import('./types/sandbox').SandboxSimulation,
): Promise<void> {
  const safeId = sanitizeFirestoreId(sim.id);
  const path = `users/${uid}/sandboxes/${safeId}`;
  const ref = doc(db, 'users', uid, 'sandboxes', safeId);
  const paramsJson = JSON.stringify(sim.params || []).slice(0, 12000);
  const tips = (sim.tips || [])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim().slice(0, 160))
    .slice(0, 6);
  const payload: Record<string, unknown> = {
    id: safeId,
    userId: uid,
    title: (sim.title || 'Симуляция').trim().slice(0, 120) || 'Симуляция',
    description: (sim.description || '').trim().slice(0, 600),
    category: VALID_SANDBOX_CATEGORIES.has(sim.category) ? sim.category : 'custom',
    engine: sim.engine === 'canvas2d' ? 'canvas2d' : 'threejs',
    code: (sim.code || '').slice(0, 120000),
    paramsJson,
    tips,
    version: Math.max(1, Math.floor(Number(sim.version) || 1)),
    updatedAt: serverTimestamp(),
  };
  if (sim.actionLabel && sim.actionLabel.trim()) {
    payload.actionLabel = sim.actionLabel.trim().slice(0, 80);
  }
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const updatePayload = { ...payload };
      delete updatePayload.id;
      delete updatePayload.userId;
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSandboxInCloud(uid: string, sandboxId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(sandboxId);
  const path = `users/${uid}/sandboxes/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sandboxes', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

